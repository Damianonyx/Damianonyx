// A growing pile of triangles: position, normal, uv, colour and how each vertex
// gives way to the wind. Kept allocation-free in the hot paths so a million
// vertices can be built at load without choking.
import * as THREE from 'three';

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N3 = new THREE.Matrix3();

export class Geo {
  constructor() {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.c = [];
    this.w = [];
    this.i = [];
  }
  get count() {
    return this.p.length / 3;
  }
  /** wind: x bends with the leaf, y is its rhythm, z bends with the trunk.
   *  Points and normals may be vectors or arrays, uv a pair or two numbers,
   *  and colour a list or three loose numbers. */
  vert(p, n, u = 0, v = 0, c = [1, 1, 1, 1], w = [0, 0, 0], ...rest) {
    if (Array.isArray(u)) [u, v, c, w] = [u[0], u[1], v || [1, 1, 1, 1], Array.isArray(c) && arguments.length > 4 ? c : [0, 0, 0]];
    if (typeof c === 'number') {
      c = [c, w, rest[0] ?? 0, typeof rest[1] === 'number' ? rest[1] : 1];
      w = [0, 0, 0];
    }
    if (Array.isArray(p)) this.p.push(p[0], p[1], p[2]);
    else this.p.push(p.x, p.y, p.z);
    if (Array.isArray(n)) this.n.push(n[0], n[1], n[2]);
    else this.n.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.c.push(c[0], c[1], c[2], c[3] ?? 1);
    this.w.push(w[0], w[1], w[2]);
    return this.count - 1;
  }
  tri(a, b, c) {
    this.i.push(a, b, c);
  }
  quad(a, b, c, d) {
    this.i.push(a, b, c, a, c, d);
  }
  /** Adds another pile, moved by a matrix; `tint` multiplies its colour. */
  add(g, m, tint, wind) {
    const base = this.count;
    N3.getNormalMatrix(m);
    for (let k = 0; k < g.count; k++) {
      A.fromArray(g.p, k * 3).applyMatrix4(m);
      B.fromArray(g.n, k * 3).applyMatrix3(N3).normalize();
      const c = [g.c[k * 4], g.c[k * 4 + 1], g.c[k * 4 + 2], g.c[k * 4 + 3]];
      if (tint) for (let j = 0; j < 3; j++) c[j] *= tint[j];
      const w = wind ? wind([g.w[k * 3], g.w[k * 3 + 1], g.w[k * 3 + 2]], A) : [g.w[k * 3], g.w[k * 3 + 1], g.w[k * 3 + 2]];
      this.vert(A, B, g.uv[k * 2], g.uv[k * 2 + 1], c, w);
    }
    for (let k = 0; k < g.i.length; k++) this.i.push(g.i[k] + base);
    return this;
  }
  /** Timber: uv runs in metres, u along the longest side. */
  box(w, h, d, m, c = [1, 1, 1, 0.5]) {
    const s = [w / 2, h / 2, d / 2], len = [w, h, d], long = len.indexOf(Math.max(...len));
    const shift = this.count * 0.173;
    N3.getNormalMatrix(m);
    for (let ax = 0; ax < 3; ax++)
      for (const sg of [-1, 1]) {
        let a = (ax + 1) % 3, b = (ax + 2) % 3;
        const n = B.set(0, 0, 0).setComponent(ax, sg).applyMatrix3(N3).normalize().clone(), id = [];
        for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          A.setComponent(ax, sg * s[ax]).setComponent(a, x * s[a]).setComponent(b, y * s[b]);
          const u = a === long ? x * s[a] : y * s[b], v = a === long ? y * s[b] : x * s[a];
          id.push(this.vert(A.applyMatrix4(m), n, u + shift, v + shift * 0.37, c));
        }
        if (sg > 0) this.quad(id[0], id[1], id[2], id[3]);
        else this.quad(id[3], id[2], id[1], id[0]);
      }
    return this;
  }
  /** A tube along points with a radius at each; uv in metres. Colour may be a
   *  function of the parameter 0..1 so a stem can darken towards its tip. */
  tube(pts, radius, seg, c = [1, 1, 1, 0.5], wind) {
    if (Array.isArray(pts[0])) pts = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    if (wind && typeof wind !== 'function') {
      const w = Array.isArray(wind) ? wind : [0, 0, 0];
      wind = () => w;
    }
    const rows = [], up = new THREE.Vector3();
    let along = 0;
    const T = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3();
    pts.forEach((p, k) => {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
      T.subVectors(b, a).normalize();
      if (k === 0) up.set(Math.abs(T.y) > 0.9 ? 1 : 0, Math.abs(T.y) > 0.9 ? 0 : 1, 0);
      else along += p.distanceTo(a);
      X.crossVectors(T, up).normalize();
      Y.crossVectors(X, T);
      up.copy(Y);
      const t = k / (pts.length - 1);
      const r = typeof radius === 'function' ? radius(t) : radius;
      const col = typeof c === 'function' ? c(t) : c;
      const row = [];
      for (let s = 0; s <= seg; s++) {
        const q = (s / seg) * Math.PI * 2;
        C.copy(X).multiplyScalar(Math.cos(q)).addScaledVector(Y, Math.sin(q));
        A.copy(p).addScaledVector(C, r);
        row.push(this.vert(A, C, along, (s / seg) * Math.PI * 2 * r, col, wind ? wind(t, p) : undefined));
      }
      rows.push(row);
    });
    for (let k = 1; k < rows.length; k++) for (let s = 0; s < seg; s++) this.quad(rows[k - 1][s], rows[k - 1][s + 1], rows[k][s + 1], rows[k][s]);
    return this;
  }
  /** A smooth blob: an ellipsoid with per-vertex colour from a function of the
   *  unit normal, so a leaf or a stone can be shaded by its orientation. */
  ellipsoid(cx, cy, cz, rx, ry, rz, seg, rings, c = [1, 1, 1, 1]) {
    const rows = [];
    for (let j = 0; j <= rings; j++) {
      const v = j / rings, phi = v * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const row = [];
      for (let i = 0; i <= seg; i++) {
        const u = i / seg, th = u * Math.PI * 2;
        const st = Math.sin(th), ct = Math.cos(th);
        const nx = sp * ct, ny = cp, nz = sp * st;
        A.set(cx + rx * nx, cy + ry * ny, cz + rz * nz);
        B.set(nx / rx, ny / ry, nz / rz).normalize();
        const col = typeof c === 'function' ? c(B) : c;
        row.push(this.vert(A, B, u, v, col));
      }
      rows.push(row);
    }
    for (let j = 1; j <= rings; j++)
      for (let i = 0; i < seg; i++)
        this.quad(rows[j - 1][i], rows[j - 1][i + 1], rows[j][i + 1], rows[j][i]);
    return this;
  }
  /** An open sheet: fn(u, v) places it and its own slope gives the normals.
   *  `side` (a direction, or a function of the point) says which way is out. */
  sheet(cols, rows, fn, col, side) {
    const base = this.count, e = 1e-3, P = [0, 0, 0];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const u = i / cols, v = j / rows, uu = Math.min(u, 1 - e), vv = Math.min(v, 1 - e);
        const p = fn(uu, vv), a = fn(uu + e, vv), b = fn(uu, vv + e);
        A.set(b[0] - p[0], b[1] - p[1], b[2] - p[2]);
        B.set(a[0] - p[0], a[1] - p[1], a[2] - p[2]);
        A.cross(B);
        const at = u > uu || v > vv ? fn(u, v) : p;             // closed shapes meet exactly
        P[0] = at[0]; P[1] = at[1]; P[2] = at[2];
        const d = typeof side === 'function' ? side(P) : side;
        if (A.lengthSq() < 1e-22) A.set(...(d ?? [0, 1, 0]));
        A.normalize();
        if (d && A.x * d[0] + A.y * d[1] + A.z * d[2] < 0) A.negate();
        this.vert(P, A, u, v, typeof col === 'function' ? col(u, v) : col);
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const a = base + j * (cols + 1) + i, c = a + cols + 1;
        this.tri(a, c, a + 1);
        this.tri(a + 1, c, c + 1);
      }
    return this;
  }
  /** Turns every triangle to face the way its corners' normals point. */
  _wind() {
    const { p, n, i } = this;
    for (let k = 0; k + 2 < i.length; k += 3) {
      const a = i[k] * 3, b = i[k + 1] * 3, c = i[k + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const d = (uy * vz - uz * vy) * (n[a] + n[b] + n[c]) + (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1]) + (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]);
      if (d < 0) [i[k + 1], i[k + 2]] = [i[k + 2], i[k + 1]];
    }
  }
  /** Adds a ready-made three.js geometry (sphere, icosahedron) in one colour. */
  from(geo, c = [1, 1, 1, 1]) {
    const base = this.count, { position: p, normal: n, uv } = geo.attributes;
    for (let k = 0; k < p.count; k++) this.vert([p.getX(k), p.getY(k), p.getZ(k)], [n.getX(k), n.getY(k), n.getZ(k)], uv?.getX(k) ?? 0, uv?.getY(k) ?? 0, c);
    const total = geo.index ? geo.index.count : p.count;
    for (let k = 0; k < total; k++) this.i.push(base + (geo.index ? geo.index.getX(k) : k));
    return this;
  }
  build() {
    this._wind();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 4));
    g.setAttribute('aWind', new THREE.BufferAttribute(new Float32Array(this.w), 3));
    g.setIndex(this.count > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.i), 1) : new THREE.BufferAttribute(new Uint16Array(this.i), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

const q = new THREE.Quaternion(), e = new THREE.Euler();
/** Position, rotation (radians, YXZ) and scale as a matrix. */
export const at = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
/** A bar from a to b: a matrix for a box of length 1 along x. */
export function between(a, b) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const m = new THREE.Matrix4(), X = d.clone().normalize(), Y = new THREE.Vector3(0, 1, 0);
  if (Math.abs(X.y) > 0.95) Y.set(0, 0, 1);
  const Z = new THREE.Vector3().crossVectors(X, Y).normalize();
  Y.crossVectors(Z, X);
  m.makeBasis(X, Y, Z).setPosition(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5));
  return { m, len };
}
export const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Many copies of one geometry. items: { m: Matrix4, seed: [4] } */
export function instances(geometry, material, items) {
  const g = geometry instanceof Geo ? geometry.build() : geometry.clone();
  const mesh = new THREE.InstancedMesh(g, material, Math.max(1, items.length)), seed = new Float32Array(Math.max(1, items.length) * 4);
  items.forEach((it, k) => {
    mesh.setMatrixAt(k, it.m);
    seed.set(it.seed ?? [0.5, 0.5, 0.5, 0.5], k * 4);
  });
  mesh.count = items.length;
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  if (items.length) mesh.computeBoundingSphere();
  return mesh;
}

/**
 * Keeps only the copies a camera can see, nearest first, so the graphics card
 * neither transforms what is out of view nor paints what will be covered.
 * Each entry is { near, far, swap, max, tiny }: near and far hold the same
 * instances, far being a cheaper mesh. Copies are bucket-sorted by distance.
 */
export class Culler {
  constructor(entries, sway = 1.12) {
    this.sway = sway;
    this.sets = entries.filter((entry) => entry.near.isInstancedMesh).map((entry) => {
      const near = entry.near, far = entry.far;
      const n = near.count;
      if (!near.geometry.boundingSphere) near.geometry.computeBoundingSphere();
      const s = near.geometry.boundingSphere;
      const ball = new Float32Array(n * 4);
      const m = new THREE.Matrix4();
      for (let i = 0; i < n; i++) {
        near.getMatrixAt(i, m);
        A.fromArray(s.center.toArray()).applyMatrix4(m).toArray(ball, i * 4);
        ball[i * 4 + 3] = s.radius * m.getMaxScaleOnAxis() * sway;
      }
      const seed = near.geometry.attributes.aSeed;
      for (const mesh of far ? [near, far] : [near]) {
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.geometry.attributes.aSeed?.setUsage(THREE.DynamicDrawUsage);
      }
      return {
        near, far, swap: entry.swap ?? 1e9, max: entry.max ?? 1e9, tiny: entry.tiny ?? 0,
        n, ball,
        m0: near.instanceMatrix.array.slice(),
        s0: seed.array.slice(),
        farM0: far ? far.instanceMatrix.array.slice() : null,
        farS0: far ? far.geometry.attributes.aSeed.array.slice() : null,
        order: [],
        nearCount: 0,
      };
    });
    this.frustum = new THREE.Frustum();
    this.pv = new THREE.Matrix4();
    this._bucket = [];
  }

  /** Frustum-test and sort every set for a camera. `opts.from` replaces the
   *  camera position (for shadow cameras); `opts.tiny` overrides the floor. */
  see(camera, opts = {}) {
    const tiny0 = opts.tiny ?? 0;
    const from = opts.from ?? null;
    const ortho = camera.isOrthographicCamera === true;
    this.frustum.setFromProjectionMatrix(this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const planes = this.frustum.planes;
    const e = camera.matrixWorld.elements;
    const px = from ? from.x : e[12], py = from ? from.y : e[13], pz = from ? from.z : e[14];
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const zoom = camera.projectionMatrix.elements[5] * 0.5;
    for (const set of this.sets) {
      if (!set.near.parent || !set.near.parent.visible) continue;
      const { ball, order } = set;
      order.length = 0;
      const tiny = tiny0 || set.tiny;
      next: for (let i = 0, k = 0; i < set.n; i++, k += 4) {
        const x = ball[k], y = ball[k + 1], z = ball[k + 2], r = ball[k + 3];
        for (let j = 0; j < 6; j++) {
          const pl = planes[j];
          if (pl.normal.x * x + pl.normal.y * y + pl.normal.z * z + pl.constant < -r) continue next;
        }
        const d = (x - px) * fx + (y - py) * fy + (z - pz) * fz;
        if (!ortho) {
          if (d > set.max) continue;
          if (tiny && r * zoom < tiny * d) continue;
        }
        order.push(i);
        ball[k + 3] = r; // keep radius; distance is stored separately below
        // Stash the distance in a parallel array via a property on the set.
        (set.dist || (set.dist = new Float32Array(set.n)))[i] = d;
      }
      // Bucket sort by distance: 64 buckets over the visible range is plenty and
      // avoids the allocation of a comparator sort every frame.
      const dist = set.dist;
      if (order.length > 1) {
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < order.length; k++) {
          const d = dist[order[k]];
          if (d < lo) lo = d;
          if (d > hi) hi = d;
        }
        const nb = 64, span = Math.max(1e-6, hi - lo);
        const buckets = this._bucket;
        buckets.length = 0;
        for (let b = 0; b < nb; b++) buckets.push(null);
        for (let k = 0; k < order.length; k++) {
          const idx = order[k];
          const b = Math.min(nb - 1, ((dist[idx] - lo) / span) * nb) | 0;
          let list = buckets[b];
          if (!list) buckets[b] = list = [];
          list.push(idx);
        }
        let w = 0;
        for (let b = 0; b < nb; b++) {
          const list = buckets[b];
          if (!list) continue;
          for (let k = 0; k < list.length; k++) order[w++] = list[k];
        }
      }
      this.put(set, order, px, py, pz, ortho);
    }
  }

  /** Every copy again, far mesh when there is one. */
  all() {
    for (const set of this.sets) {
      const order = set.order;
      order.length = 0;
      for (let i = 0; i < set.n; i++) order.push(i);
      this.put(set, order, 0, 0, 0, true);
    }
  }

  put(set, order, px, py, pz, ortho) {
    const { near, far, swap, n } = set;
    const dist = set.dist || (set.dist = new Float32Array(n));
    const nearList = [], farList = [];
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      // Per-instance jitter of the swap distance, from the index, so the LOD
      // change does not draw a visible ring around the camera.
      const j = ((i * 2654435761) >>> 0) / 4294967296;
      const sw = swap * (0.88 + 0.24 * j);
      const d = ortho ? 0 : dist[i];
      if (far && d > sw) farList.push(i);
      else nearList.push(i);
    }
    this.write(near, set.m0, set.s0, nearList);
    if (far) this.write(far, set.farM0, set.farS0, farList);
  }

  write(mesh, m0, s0, order) {
    const M = mesh.instanceMatrix, m = M.array, s = mesh.geometry.attributes.aSeed, sa = s.array, n = order.length;
    for (let i = 0; i < n; i++) {
      const a = order[i] * 16, b = i * 16, c = order[i] * 4, d = i * 4;
      for (let k = 0; k < 16; k++) m[b + k] = m0[a + k];
      for (let k = 0; k < 4; k++) sa[d + k] = s0[c + k];
    }
    mesh.count = n;
    M.clearUpdateRanges();
    s.clearUpdateRanges();
    M.addUpdateRange(0, n * 16);
    s.addUpdateRange(0, n * 4);
    M.needsUpdate = s.needsUpdate = n > 0;
    mesh.visible = n > 0;
  }
}
