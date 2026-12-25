import * as THREE from 'three';

const CELL = 260;
const MIN_CHUNK_VERTS = 400;
const _warnedMatKeys = new Set();
const WHITE = new THREE.Color(1, 1, 1);
const COS30 = Math.cos(Math.PI / 6);

// module-level temporaries (never allocate in hot paths)
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _mat = new THREE.Matrix4();
const _center = new THREE.Vector3();
const _color = new THREE.Color();
const _trackOut = {};

/**
 * Overwrite a geometry's UVs with world-metre planar projection
 * (1 uv unit = 1 m). Picks the projection axis from the vertex normal.
 */
function applyMetreUVs(geo) {
	const pos = geo.attributes.position;
	const nor = geo.attributes.normal;
	if (!pos || !nor) return geo;
	let uv = geo.attributes.uv;
	if (!uv) {
		uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
		geo.setAttribute('uv', uv);
	}
	for (let i = 0; i < pos.count; i++) {
		const nx = Math.abs(nor.getX(i));
		const ny = Math.abs(nor.getY(i));
		const nz = Math.abs(nor.getZ(i));
		const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
		let u, v;
		if (nx >= ny && nx >= nz) { u = z; v = y; }
		else if (ny >= nx && ny >= nz) { u = x; v = z; }
		else { u = x; v = y; }
		uv.setXY(i, u, v);
	}
	uv.needsUpdate = true;
	return geo;
}

/**
 * Return a Float32Array view of an attribute's data for the requested
 * itemSize. Handles interleaved attributes and itemSize mismatches by
 * extracting; otherwise returns the underlying array directly (zero copy).
 */
function attrArray(attr, itemSize) {
	if (!attr) return null;
	if (attr.isInterleavedBufferAttribute || attr.itemSize !== itemSize) {
		const count = attr.count;
		const out = new Float32Array(count * itemSize);
		for (let i = 0; i < count; i++) {
			out[i * itemSize] = attr.getX(i);
			out[i * itemSize + 1] = attr.getY(i);
			if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
		}
		return out;
	}
	return attr.array;
}

/**
 * Accumulates transformed geometry into per-material / per-130m-cell
 * buckets, then merges typed arrays by hand into a small number of
 * frustum-culled meshes.
 */
export class Batch {
	constructor() {
		this.buckets = new Map();
	}

	add(matKey, geometry, opts) {
		opts = opts || {};
		if (!geometry || !geometry.attributes || !geometry.attributes.position) return;
		const vertCount = geometry.attributes.position.count;
		if (vertCount === 0) return;

		// ---- build transform matrix ----
		let matrix;
		if (opts.matrix) {
			matrix = opts.matrix;
		} else {
			_pos.set(opts.x || 0, opts.y || 0, opts.z || 0);
			_euler.set(opts.rx || 0, opts.ry || 0, opts.rz || 0, 'YXZ');
			_quat.setFromEuler(_euler);
			const s = opts.s;
			if (s !== undefined) _scale.set(s, s, s);
			else _scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
			matrix = _mat.compose(_pos, _quat, _scale);
		}

		// ---- clone + transform (applyMatrix4 uses the normal matrix, so
		//      non-uniform scale is handled correctly) ----
		const g = geometry.clone();
		g.applyMatrix4(matrix);
		if (!g.attributes.normal) g.computeVertexNormals();

		// ---- extract typed arrays ----
		const pos = attrArray(g.attributes.position, 3);
		const nor = attrArray(g.attributes.normal, 3);
		const uv = g.attributes.uv ? attrArray(g.attributes.uv, 2) : new Float32Array(vertCount * 2);

		// ---- vertex colours (multiply existing by opts.color, else fill) ----
		const base = opts.color != null ? _color.set(opts.color) : WHITE;
		const col = new Float32Array(vertCount * 3);
		const srcCol = g.attributes.color;
		if (srcCol) {
			const itemSize = srcCol.itemSize;
			if (srcCol.isInterleavedBufferAttribute) {
				for (let i = 0; i < vertCount; i++) {
					col[i * 3] = srcCol.getX(i) * base.r;
					col[i * 3 + 1] = srcCol.getY(i) * base.g;
					col[i * 3 + 2] = srcCol.getZ(i) * base.b;
				}
			} else {
				const arr = srcCol.array;
				if (itemSize === 3) {
					for (let i = 0; i < vertCount; i++) {
						col[i * 3] = arr[i * 3] * base.r;
						col[i * 3 + 1] = arr[i * 3 + 1] * base.g;
						col[i * 3 + 2] = arr[i * 3 + 2] * base.b;
					}
				} else {
					for (let i = 0; i < vertCount; i++) {
						col[i * 3] = arr[i * itemSize] * base.r;
						col[i * 3 + 1] = arr[i * itemSize + 1] * base.g;
						col[i * 3 + 2] = arr[i * itemSize + 2] * base.b;
					}
				}
			}
		} else {
			const r = base.r, gg = base.g, b = base.b;
			for (let i = 0; i < vertCount; i++) {
				col[i * 3] = r; col[i * 3 + 1] = gg; col[i * 3 + 2] = b;
			}
		}

		// ---- index buffer (always Uint32) ----
		let idx;
		if (g.index) {
			const ia = g.index.array;
			const ic = g.index.count;
			idx = new Uint32Array(ic);
			for (let i = 0; i < ic; i++) idx[i] = ia[i];
		} else {
			idx = new Uint32Array(vertCount);
			for (let i = 0; i < vertCount; i++) idx[i] = i;
		}

		// ---- world cell from transformed bounding-box centre ----
		g.computeBoundingBox();
		g.boundingBox.getCenter(_center);
		const cell = opts.cell > 0 ? opts.cell : CELL;
		const cx = Math.floor(_center.x / cell);
		const cz = Math.floor(_center.z / cell);

		const cast = opts.cast !== false;
		const receive = opts.receive !== false;
		const layer = opts.layer;
		const key = matKey + '|' + cell + '|' + cx + '|' + cz + '|' + (cast ? 1 : 0) + '|' +
			(receive ? 1 : 0) + '|' + (layer === undefined ? -1 : layer);

		let bucket = this.buckets.get(key);
		if (!bucket) {
			bucket = { matKey, cx, cz, cell, cast, receive, layer, key, parts: [], vertexCount: 0, indexCount: 0, sumX: 0, sumZ: 0 };
			this.buckets.set(key, bucket);
		}
		bucket.parts.push({ pos, nor, uv, col, idx, vertexCount: vertCount, indexCount: idx.length });
		bucket.vertexCount += vertCount;
		bucket.indexCount += idx.length;
		bucket.sumX += _center.x * vertCount;
		bucket.sumZ += _center.z * vertCount;
	}

	/**
	 * Merge chunks holding fewer than MIN_CHUNK_VERTS vertices into the
	 * nearest compatible chunk of the same material (same cast/receive/
	 * layer) to reduce draw calls. Parts are concatenated; the merged
	 * geometry's bounding sphere is recomputed when the chunk is built.
	 */
	mergeSmallChunks() {
		if (this.buckets.size < 2) return;
		const groups = new Map();
		for (const bucket of this.buckets.values()) {
			const gk = bucket.matKey + '|' + (bucket.cast ? 1 : 0) + '|' +
				(bucket.receive ? 1 : 0) + '|' + (bucket.layer === undefined ? -1 : bucket.layer);
			let g = groups.get(gk);
			if (!g) { g = []; groups.set(gk, g); }
			g.push(bucket);
		}
		for (const g of groups.values()) {
			if (g.length < 2) continue;
			const small = [];
			for (const b of g) if (b.vertexCount < MIN_CHUNK_VERTS) small.push(b);
			for (const b of small) {
				if (!this.buckets.has(b.key) || b.vertexCount >= MIN_CHUNK_VERTS) continue;
				const bx = b.sumX / b.vertexCount;
				const bz = b.sumZ / b.vertexCount;
				let best = null, bestDist = Infinity;
				for (const c of g) {
					if (c === b || !this.buckets.has(c.key)) continue;
					const dx = bx - c.sumX / c.vertexCount;
					const dz = bz - c.sumZ / c.vertexCount;
					const dist = dx * dx + dz * dz;
					if (dist < bestDist) { bestDist = dist; best = c; }
				}
				if (best) {
					for (const p of b.parts) best.parts.push(p);
					best.vertexCount += b.vertexCount;
					best.indexCount += b.indexCount;
					best.sumX += b.sumX;
					best.sumZ += b.sumZ;
					this.buckets.delete(b.key);
				}
			}
		}
	}

	flush(scene, materials) {
		this.mergeSmallChunks();
		let count = 0;
		for (const bucket of this.buckets.values()) {
			let mat = materials[bucket.matKey];
			if (!mat) {
				if (!_warnedMatKeys.has(bucket.matKey)) {
					_warnedMatKeys.add(bucket.matKey);
					console.warn('[Batch] unknown material "' + bucket.matKey + '", falling back to "paint"');
				}
				mat = materials.paint;
				if (!mat) continue;
			}
			const totalVerts = bucket.vertexCount;
			const totalIdx = bucket.indexCount;
			if (totalVerts === 0 || totalIdx === 0) continue;

			const pos = new Float32Array(totalVerts * 3);
			const nor = new Float32Array(totalVerts * 3);
			const uv = new Float32Array(totalVerts * 2);
			const col = new Float32Array(totalVerts * 3);
			const idx = new Uint32Array(totalIdx);

			let vOff = 0, iOff = 0;
			for (const part of bucket.parts) {
				const vc = part.vertexCount;
				pos.set(part.pos, vOff * 3);
				nor.set(part.nor, vOff * 3);
				uv.set(part.uv, vOff * 2);
				col.set(part.col, vOff * 3);
				const ic = part.indexCount;
				if (vOff === 0) {
					idx.set(part.idx, iOff);
				} else {
					const src = part.idx;
					for (let i = 0; i < ic; i++) idx[iOff + i] = src[i] + vOff;
				}
				vOff += vc;
				iOff += ic;
			}

			const geo = new THREE.BufferGeometry();
			geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
			geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
			geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
			geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
			geo.setIndex(new THREE.BufferAttribute(idx, 1));
			geo.computeBoundingSphere();

			const mesh = new THREE.Mesh(geo, mat);
			mesh.name = 'batch_' + bucket.matKey;
			mesh.castShadow = bucket.cast;
			mesh.receiveShadow = bucket.receive;
			mesh.frustumCulled = true;
			mesh.matrixAutoUpdate = false;
			mesh.updateMatrix();
			if (bucket.layer !== undefined) mesh.layers.set(bucket.layer);
			scene.add(mesh);
			count++;
		}
		this.buckets.clear();
		return count;
	}
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/** Box centred on the origin, UVs in metres. */
export function box(w, h, d) {
	return applyMetreUVs(new THREE.BoxGeometry(w, h, d));
}

/** Box sitting on y = 0, UVs in metres. */
export function boxB(w, h, d) {
	const geo = new THREE.BoxGeometry(w, h, d);
	geo.translate(0, h / 2, 0);
	return applyMetreUVs(geo);
}

/** Cylinder sitting on y = 0, UVs in metres. */
export function cyl(rTop, rBottom, h, seg) {
	const geo = new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, false);
	geo.translate(0, h / 2, 0);
	return applyMetreUVs(geo);
}

/** Plane facing +Z, UVs in metres. */
export function plane(w, h) {
	return applyMetreUVs(new THREE.PlaneGeometry(w, h));
}

/** Tube along a Catmull-Rom path; UVs scaled to metres. */
export function tubePath(points, radius, seg, radial) {
	const pts = points.map((p) => (p.isVector3 ? p : new THREE.Vector3(p.x, p.y, p.z)));
	const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
	const geo = new THREE.TubeGeometry(curve, seg, radius, radial, false);
	const uv = geo.attributes.uv;
	const len = curve.getLength();
	const circ = 2 * Math.PI * radius;
	for (let i = 0; i < uv.count; i++) {
		uv.setXY(i, uv.getX(i) * len, uv.getY(i) * circ);
	}
	uv.needsUpdate = true;
	return geo;
}

/** Surface of revolution; UVs scaled to metres. */
export function latheProfile(points, seg) {
	const pts = points.map((p) => (p.isVector2 ? p : new THREE.Vector2(p[0], p[1])));
	const geo = new THREE.LatheGeometry(pts, seg);
	let avgR = 0, profLen = 0;
	for (let i = 0; i < pts.length; i++) {
		avgR += pts[i].x;
		if (i > 0) profLen += pts[i].distanceTo(pts[i - 1]);
	}
	avgR /= pts.length;
	const uv = geo.attributes.uv;
	const uScale = 2 * Math.PI * avgR;
	const vScale = profLen || 1;
	for (let i = 0; i < uv.count; i++) {
		uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
	}
	uv.needsUpdate = true;
	return geo;
}

/**
 * Rounded box centred on the origin, UVs in metres.
 * A subdivided box is projected onto the Minkowski sum of an inner box
 * and a sphere of radius r, with analytic normals. seg = 2 gives
 * 6 * 6 * 6 = 216 vertices (<= ~220).
 */
export function roundedBox(w, h, d, r, seg) {
	seg = seg === undefined ? 2 : Math.max(1, Math.floor(seg));
	if (r === undefined) r = 0.1;
	r = Math.max(0, Math.min(r, Math.min(w, h, d) * 0.5));
	const s = seg * 2 + 1;
	const geo = new THREE.BoxGeometry(w, h, d, s, s, s);
	const pos = geo.attributes.position;
	const nor = geo.attributes.normal;
	const ix = w * 0.5 - r, iy = h * 0.5 - r, iz = d * 0.5 - r;
	for (let i = 0; i < pos.count; i++) {
		const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
		const cx = Math.min(ix, Math.max(-ix, x));
		const cy = Math.min(iy, Math.max(-iy, y));
		const cz = Math.min(iz, Math.max(-iz, z));
		let dx = x - cx, dy = y - cy, dz = z - cz;
		const len = Math.hypot(dx, dy, dz);
		if (len > 1e-6) {
			dx /= len; dy /= len; dz /= len;
			pos.setXYZ(i, cx + dx * r, cy + dy * r, cz + dz * r);
			nor.setXYZ(i, dx, dy, dz);
		}
		// else: vertex lies on a flat face, keep the box normal
	}
	pos.needsUpdate = true;
	nor.needsUpdate = true;
	return applyMetreUVs(geo);
}

/**
 * Sweep a cross-section profile [[d, y], ...] along the track.
 *  - u = d * uvScaleD (across, metres), v = s * uvScaleS (along, metres)
 *  - handles s1 < s0 wrap and closed:true full-lap sweeps
 *  - duplicates profile vertices at sharp corners (> 30 deg) for crisp kerbs
 *  - triangles face up/outwards for left-to-right ordered profiles
 */
export function ribbon(track, s0, s1, stepM, profile, opts) {
	opts = opts || {};
	const uvScaleS = opts.uvScaleS ?? 1;
	const uvScaleD = opts.uvScaleD ?? 1;
	const closed = !!opts.closed;
	const L = track.length;

	let total;
	if (closed) total = L;
	else if (s1 >= s0) total = s1 - s0;
	else total = (L - s0) + s1;

	if (total <= 1e-6) return new THREE.BufferGeometry();
	const step = stepM > 0 ? stepM : 2;
	const steps = Math.max(1, Math.ceil(total / step));
	const ds = total / steps;
	const rows = steps + 1;

	const n = profile.length;
	if (n < 2) return new THREE.BufferGeometry();

	// ---- profile segments + 2D normals in the (right, up) plane ----
	const segs = [];
	for (let j = 0; j < n - 1; j++) {
		const dd = profile[j + 1][0] - profile[j][0];
		const dy = profile[j + 1][1] - profile[j][1];
		const len = Math.hypot(dd, dy);
		const inv = len > 1e-9 ? 1 / len : 0;
		segs.push({
			dd, dy, len,
			nR: len > 1e-9 ? -dy * inv : 0,
			nU: len > 1e-9 ? dd * inv : 1,
		});
	}

	// ---- build column list, duplicating at sharp corners ----
	const cols = [];
	const segStart = new Array(n - 1);
	const segEnd = new Array(n - 1);
	const pushCol = (d, y, nR, nU) => {
		cols.push({ d, y, nR, nU, u: d * uvScaleD });
		return cols.length - 1;
	};

	segStart[0] = pushCol(profile[0][0], profile[0][1], segs[0].nR, segs[0].nU);
	for (let j = 1; j < n - 1; j++) {
		const a = segs[j - 1], b = segs[j];
		const l0 = a.len || 1, l1 = b.len || 1;
		const cosAng = (a.dd * b.dd + a.dy * b.dy) / (l0 * l1);
		if (cosAng < COS30) {
			const left = pushCol(profile[j][0], profile[j][1], a.nR, a.nU);
			const right = pushCol(profile[j][0], profile[j][1], b.nR, b.nU);
			segEnd[j - 1] = left;
			segStart[j] = right;
		} else {
			let nR = (a.nR * l0 + b.nR * l1) / (l0 + l1);
			let nU = (a.nU * l0 + b.nU * l1) / (l0 + l1);
			const nl = Math.hypot(nR, nU) || 1;
			nR /= nl; nU /= nl;
			const c = pushCol(profile[j][0], profile[j][1], nR, nU);
			segEnd[j - 1] = c;
			segStart[j] = c;
		}
	}
	segEnd[n - 2] = pushCol(profile[n - 1][0], profile[n - 1][1], segs[n - 2].nR, segs[n - 2].nU);

	const nCols = cols.length;
	const vertCount = rows * nCols;
	const positions = new Float32Array(vertCount * 3);
	const normals = new Float32Array(vertCount * 3);
	const uvs = new Float32Array(vertCount * 2);
	const colors = new Float32Array(vertCount * 3);
	const indices = new Uint32Array((rows - 1) * (n - 1) * 6);

	let vi = 0;
	for (let i = 0; i < rows; i++) {
		const s = s0 + i * ds;
		const t = track.at(s, _trackOut);
		const px = t.x, pz = t.z;
		const rx = t.rx, rz = t.rz;
		const v = s * uvScaleS;
		for (let j = 0; j < nCols; j++) {
			const c = cols[j];
			positions[vi * 3] = px + rx * c.d;
			positions[vi * 3 + 1] = c.y;
			positions[vi * 3 + 2] = pz + rz * c.d;
			// normal = nR * right + nU * up
			const nX = c.nR * rx, nY = c.nU, nZ = c.nR * rz;
			const nl = Math.hypot(nX, nY, nZ) || 1;
			normals[vi * 3] = nX / nl;
			normals[vi * 3 + 1] = nY / nl;
			normals[vi * 3 + 2] = nZ / nl;
			uvs[vi * 2] = c.u;
			uvs[vi * 2 + 1] = v;
			colors[vi * 3] = 1;
			colors[vi * 3 + 1] = 1;
			colors[vi * 3 + 2] = 1;
			vi++;
		}
	}

	let ii = 0;
	for (let j = 0; j < n - 1; j++) {
		const a = segStart[j], b = segEnd[j];
		for (let i = 0; i < rows - 1; i++) {
			const r0 = i * nCols, r1 = (i + 1) * nCols;
			const A = r0 + a, B = r0 + b, C = r1 + a, D = r1 + b;
			indices[ii++] = A; indices[ii++] = B; indices[ii++] = C;
			indices[ii++] = B; indices[ii++] = D; indices[ii++] = C;
		}
	}

	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
	geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
	geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	geo.setIndex(new THREE.BufferAttribute(indices, 1));
	geo.computeBoundingSphere();
	return geo;
}
