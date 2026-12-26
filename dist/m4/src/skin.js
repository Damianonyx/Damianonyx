import * as THREE from 'three';
import { mirrorZ } from './geo.js';
import { simplifyLoop, meshRegion } from './panelmesh.js';

// Scratch vectors for parameter-space probes (module is single-threaded).
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _p3 = new THREE.Vector3();

const EDGE_N = 1 << 21;            // stride for integer edge keys i * EDGE_N + j
const ROUND_R = 0.002;             // flange roll radius (m)
const SKIN_T = 0.0022;             // panel skin thickness (m)
const HARD_ANGLE = (40 * Math.PI) / 180;

function emptyGeo() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(0), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(0), 2));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(0), 1));
  return g;
}

function makeGeo(pos, nor, uv, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * Turn 2D outlines in the parameter space of a surface into a body panel with
 * real thickness.  outer/holes are arrays of [a,b]; point(a,b,target) and
 * normal(a,b,target) evaluate the surface.  Returns { front, back } geometries.
 */
export function skinPanel({
  outer, holes = [], point, normal,
  maxEdge = 0.035, gap = 0.0015, flange = 0.014,
  back = true, uvScale = 1, flip = false
}) {
  const limit = maxEdge * 0.6;
  const limit2 = limit * limit;

  // ------------------------------------------------------------------
  // Step 1: simplify each loop, then densify every boundary loop in
  // parameter space
  // ------------------------------------------------------------------
  function densifySeg(a0, b0, a1, b1, out, depth) {
    const p0 = point(a0, b0, _p0);
    const p1 = point(a1, b1, _p1);
    const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
    if (depth >= 16 || dx * dx + dy * dy + dz * dz <= limit2) {
      out.push(a1, b1);
      return;
    }
    const am = (a0 + a1) * 0.5, bm = (b0 + b1) * 0.5;
    densifySeg(a0, b0, am, bm, out, depth + 1);
    densifySeg(am, bm, a1, b1, out, depth + 1);
  }

  function densifyLoop(loop) {
    const n = loop.length;
    if (n < 3) return [];
    const raw = [loop[0][0], loop[0][1]];
    for (let i = 0; i < n; i++) {
      const p0 = loop[i], p1 = loop[(i + 1) % n];
      densifySeg(p0[0], p0[1], p1[0], p1[1], raw, 0);
    }
    // drop duplicates (3D distance < 1e-5)
    const out = [];
    let lx = 0, ly = 0, lz = 0, has = false;
    for (let i = 0; i < raw.length; i += 2) {
      const p = point(raw[i], raw[i + 1], _p0);
      const dx = p.x - lx, dy = p.y - ly, dz = p.z - lz;
      if (!has || dx * dx + dy * dy + dz * dz >= 1e-10) {
        out.push([raw[i], raw[i + 1]]);
        lx = p.x; ly = p.y; lz = p.z; has = true;
      }
    }
    if (out.length > 1) {
      const a = point(out[0][0], out[0][1], _p0);
      const b = point(out[out.length - 1][0], out[out.length - 1][1], _p1);
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      if (dx * dx + dy * dy + dz * dz < 1e-10) out.pop();
    }
    return out;
  }

  const op = densifyLoop(simplifyLoop(outer, point, 0.00025));
  if (op.length < 3) return { front: emptyGeo(), back: back ? emptyGeo() : null };
  const loops = [{ pts: op, outer: true }];
  for (let i = 0; i < holes.length; i++) {
    const hp = densifyLoop(simplifyLoop(holes[i], point, 0.00025));
    if (hp.length >= 3) loops.push({ pts: hp, outer: false });
  }

  // ------------------------------------------------------------------
  // Steps 2-3: clean triangulation of the region on the surface
  // ------------------------------------------------------------------
  const { a: va, b: vb, tris: T, loopIdx } = meshRegion({
    loops: loops.map(L => L.pts), point, maxEdge
  });

  if (T.length === 0) return { front: emptyGeo(), back: back ? emptyGeo() : null };

  // 3D positions of every vertex
  const nv0 = va.length;
  const px = new Array(nv0), py = new Array(nv0), pz = new Array(nv0);
  for (let i = 0; i < nv0; i++) {
    const p = point(va[i], vb[i], _p0);
    px[i] = p.x; py[i] = p.y; pz[i] = p.z;
  }

  // ------------------------------------------------------------------
  // Step 4: positions, normals and the even shut-line gap
  // ------------------------------------------------------------------
  const nv = va.length;
  const nrm = new Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    const n = normal(va[i], vb[i], _p0);
    let nx = n.x, ny = n.y, nz = n.z;
    const l = Math.hypot(nx, ny, nz) || 1;
    nrm[3 * i] = nx / l; nrm[3 * i + 1] = ny / l; nrm[3 * i + 2] = nz / l;
  }

  const loopData = [];
  for (let li = 0; li < loops.length; li++) {
    const idx = loopIdx[li];
    const n = idx.length;
    if (n < 3) continue;
    // Newell normal of the 3D loop
    let nnx = 0, nny = 0, nnz = 0;
    for (let k = 0; k < n; k++) {
      const a = idx[k], b = idx[(k + 1) % n];
      nnx += (py[a] - py[b]) * (pz[a] + pz[b]);
      nny += (pz[a] - pz[b]) * (px[a] + px[b]);
      nnz += (px[a] - px[b]) * (py[a] + py[b]);
    }
    let anx = 0, any = 0, anz = 0;
    for (const v of idx) { anx += nrm[3 * v]; any += nrm[3 * v + 1]; anz += nrm[3 * v + 2]; }
    const loopDir = (nnx * anx + nny * any + nnz * anz) >= 0 ? 1 : -1;
    const sgn = (loops[li].outer ? 1 : -1) * loopDir;
    const dir = new Float64Array(n * 3);
    for (let k = 0; k < n; k++) {
      const iPrev = idx[(k - 1 + n) % n], iK = idx[k], iNext = idx[(k + 1) % n];
      let t1x = px[iK] - px[iPrev], t1y = py[iK] - py[iPrev], t1z = pz[iK] - pz[iPrev];
      let t2x = px[iNext] - px[iK], t2y = py[iNext] - py[iK], t2z = pz[iNext] - pz[iK];
      const l1 = Math.hypot(t1x, t1y, t1z) || 1, l2 = Math.hypot(t2x, t2y, t2z) || 1;
      t1x /= l1; t1y /= l1; t1z /= l1; t2x /= l2; t2y /= l2; t2z /= l2;
      let tx = t1x + t2x, ty = t1y + t2y, tz = t1z + t2z;
      const lt = Math.hypot(tx, ty, tz);
      if (lt > 1e-9) { tx /= lt; ty /= lt; tz /= lt; } else { tx = t1x; ty = t1y; tz = t1z; }
      const Nx = nrm[3 * iK], Ny = nrm[3 * iK + 1], Nz = nrm[3 * iK + 2];
      let ix = sgn * (Ny * tz - Nz * ty);
      let iy = sgn * (Nz * tx - Nx * tz);
      let iz = sgn * (Nx * ty - Ny * tx);
      const li2 = Math.hypot(ix, iy, iz);
      if (li2 > 1e-9) { ix /= li2; iy /= li2; iz /= li2; }
      dir[3 * k] = ix; dir[3 * k + 1] = iy; dir[3 * k + 2] = iz;
    }
    for (let k = 0; k < n; k++) {
      const v = idx[k];
      px[v] += gap * dir[3 * k];
      py[v] += gap * dir[3 * k + 1];
      pz[v] += gap * dir[3 * k + 2];
    }
    loopData.push({ idx, dir });
  }

  // ------------------------------------------------------------------
  // Step 5: winding so the geometric normal agrees with the vertex normal
  // ------------------------------------------------------------------
  let posD = 0, negD = 0;
  for (let t = 0; t < T.length; t += 3) {
    const i0 = T[t], i1 = T[t + 1], i2 = T[t + 2];
    const ax = px[i1] - px[i0], ay = py[i1] - py[i0], az = pz[i1] - pz[i0];
    const bx = px[i2] - px[i0], by = py[i2] - py[i0], bz = pz[i2] - pz[i0];
    const gx = ay * bz - az * by, gy = az * bx - ax * bz, gz = ax * by - ay * bx;
    const nx = nrm[3 * i0] + nrm[3 * i1] + nrm[3 * i2];
    const ny = nrm[3 * i0 + 1] + nrm[3 * i1 + 1] + nrm[3 * i2 + 1];
    const nz = nrm[3 * i0 + 2] + nrm[3 * i1 + 2] + nrm[3 * i2 + 2];
    const d = gx * nx + gy * ny + gz * nz;
    if (d > 0) posD++; else if (d < 0) negD++;
  }
  if (negD > posD) reverseTris(T);
  if (flip) reverseTris(T);

  function reverseTris(arr) {
    for (let t = 0; t < arr.length; t += 3) {
      const tmp = arr[t + 1]; arr[t + 1] = arr[t + 2]; arr[t + 2] = tmp;
    }
  }

  // ------------------------------------------------------------------
  // flange: rounded edge then straight inwards along -normal
  // ------------------------------------------------------------------
  const flangeTris = [];
  const c45 = Math.SQRT1_2, k1 = 1 - Math.SQRT1_2;
  function addVert(x, y, z, nx, ny, nz) {
    const i = px.length;
    px.push(x); py.push(y); pz.push(z);
    nrm.push(nx, ny, nz);
    return i;
  }
  for (const LD of loopData) {
    const idx = LD.idx, dir = LD.dir, n = idx.length;
    const R = [[], [], [], []];
    for (let k = 0; k < n; k++) {
      const v = idx[k];
      const Px = px[v], Py = py[v], Pz = pz[v];
      const Nx = nrm[3 * v], Ny = nrm[3 * v + 1], Nz = nrm[3 * v + 2];
      const ex = -dir[3 * k], ey = -dir[3 * k + 1], ez = -dir[3 * k + 2];
      R[0].push(v);
      R[1].push(addVert(
        Px + c45 * ROUND_R * ex - k1 * ROUND_R * Nx,
        Py + c45 * ROUND_R * ey - k1 * ROUND_R * Ny,
        Pz + c45 * ROUND_R * ez - k1 * ROUND_R * Nz,
        c45 * (ex + Nx), c45 * (ey + Ny), c45 * (ez + Nz)));
      R[2].push(addVert(
        Px + ROUND_R * ex - ROUND_R * Nx,
        Py + ROUND_R * ey - ROUND_R * Ny,
        Pz + ROUND_R * ez - ROUND_R * Nz, ex, ey, ez));
      R[3].push(addVert(
        Px + ROUND_R * ex - (ROUND_R + flange) * Nx,
        Py + ROUND_R * ey - (ROUND_R + flange) * Ny,
        Pz + ROUND_R * ez - (ROUND_R + flange) * Nz, ex, ey, ez));
    }
    const start = flangeTris.length;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      for (let r = 0; r < 3; r++) {
        const A = R[r][k], B = R[r][k2], C = R[r + 1][k2], D = R[r + 1][k];
        flangeTris.push(A, D, C, A, C, B);
      }
    }
    // verify the flange winding the same way as step 5
    let fp = 0, fn = 0;
    for (let t = start; t < flangeTris.length; t += 3) {
      const i0 = flangeTris[t], i1 = flangeTris[t + 1], i2 = flangeTris[t + 2];
      const ax = px[i1] - px[i0], ay = py[i1] - py[i0], az = pz[i1] - pz[i0];
      const bx = px[i2] - px[i0], by = py[i2] - py[i0], bz = pz[i2] - pz[i0];
      const gx = ay * bz - az * by, gy = az * bx - ax * bz, gz = ax * by - ay * bx;
      const nx = nrm[3 * i0] + nrm[3 * i1] + nrm[3 * i2];
      const ny = nrm[3 * i0 + 1] + nrm[3 * i1 + 1] + nrm[3 * i2 + 1];
      const nz = nrm[3 * i0 + 2] + nrm[3 * i1 + 2] + nrm[3 * i2 + 2];
      const d = gx * nx + gy * ny + gz * nz;
      if (d > 0) fp++; else if (d < 0) fn++;
    }
    if (fn > fp) {
      for (let t = start; t < flangeTris.length; t += 3) {
        const tmp = flangeTris[t + 1]; flangeTris[t + 1] = flangeTris[t + 2]; flangeTris[t + 2] = tmp;
      }
    }
  }

  // ------------------------------------------------------------------
  // uv: metres on the dominant projection plane, decided once per panel
  // ------------------------------------------------------------------
  let anx = 0, any = 0, anz = 0;
  for (let i = 0; i < nrm.length; i += 3) { anx += nrm[i]; any += nrm[i + 1]; anz += nrm[i + 2]; }
  const aax = Math.abs(anx), aay = Math.abs(any), aaz = Math.abs(anz);
  let uc, vc;
  if (aaz >= aax && aaz >= aay) { uc = 0; vc = 1; }
  else if (aay >= aax && aay >= aaz) { uc = 0; vc = 2; }
  else { uc = 2; vc = 1; }
  const nv2 = px.length;
  const uv = new Float64Array(nv2 * 2);
  for (let v = 0; v < nv2; v++) {
    const X = px[v], Y = py[v], Z = pz[v];
    uv[2 * v] = (uc === 0 ? X : uc === 1 ? Y : Z) * uvScale;
    uv[2 * v + 1] = (vc === 0 ? X : vc === 1 ? Y : Z) * uvScale;
  }

  // ------------------------------------------------------------------
  // assemble typed arrays
  // ------------------------------------------------------------------
  const pos = new Float32Array(nv2 * 3);
  const nor = new Float32Array(nv2 * 3);
  for (let v = 0; v < nv2; v++) {
    pos[3 * v] = px[v]; pos[3 * v + 1] = py[v]; pos[3 * v + 2] = pz[v];
    nor[3 * v] = nrm[3 * v]; nor[3 * v + 1] = nrm[3 * v + 1]; nor[3 * v + 2] = nrm[3 * v + 2];
  }
  const allTris = T.concat(flangeTris);
  const IdxType = nv2 > 65535 ? Uint32Array : Uint16Array;
  const front = makeGeo(pos, nor, new Float32Array(uv), new IdxType(allTris));

  let backGeo = null;
  if (back) {
    const bp = new Float32Array(pos.length);
    const bn = new Float32Array(nor.length);
    for (let i = 0; i < pos.length; i += 3) {
      bp[i] = pos[i] - SKIN_T * nor[i];
      bp[i + 1] = pos[i + 1] - SKIN_T * nor[i + 1];
      bp[i + 2] = pos[i + 2] - SKIN_T * nor[i + 2];
      bn[i] = -nor[i]; bn[i + 1] = -nor[i + 1]; bn[i + 2] = -nor[i + 2];
    }
    const bi = new IdxType(allTris.length);
    for (let t = 0; t < allTris.length; t += 3) {
      bi[t] = allTris[t]; bi[t + 1] = allTris[t + 2]; bi[t + 2] = allTris[t + 1];
    }
    backGeo = makeGeo(bp, bn, new Float32Array(uv), bi);
  }
  return { front, back: backGeo };
}

/** Mirrored pair of a panel geometry. */
export function both(geo) {
  return { right: geo, left: mirrorZ(geo) };
}

/** Sutherland-Hodgman clip of an [a,b] polygon by an axis-aligned line. */
export function clipHalf(poly, axis, value, keepGreater) {
  const out = [];
  const n = poly.length;
  if (n === 0) return out;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const pin = keepGreater ? p[axis] >= value : p[axis] <= value;
    const qin = keepGreater ? q[axis] >= value : q[axis] <= value;
    if (pin) out.push(p);
    if (pin !== qin) {
      const t = (value - p[axis]) / (q[axis] - p[axis]);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/** Map view coordinates to parameters, densifying every segment into 10 steps. */
export function mapLoop(points, fn) {
  const out = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p0 = points[i], p1 = points[(i + 1) % n];
    for (let s = 0; s < 10; s++) {
      const t = s / 10;
      out.push(fn(p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t));
    }
  }
  return out;
}

/** Points on a circular arc, both ends included. */
export function arcLoop(cx, cy, r, a0, a1, n) {
  n = Math.max(1, n | 0);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/**
 * Sweep a small 2D profile [[outward, up], ...] along a 3D polyline.
 * Smooth along the path, hard edges across profile corners sharper than 40
 * degrees, end caps on closed profiles.  Winding is corrected per triangle
 * against the expected outward normal.
 */
export function sweepStrip(points3, normals3, profile) {
  const nP = points3.length;
  if (nP < 2 || profile.length < 2) return emptyGeo();

  // frames along the path
  const T = [], O = [], U = [];
  for (let i = 0; i < nP; i++) {
    const a = points3[i > 0 ? i - 1 : 0];
    const b = points3[i < nP - 1 ? i + 1 : nP - 1];
    const t = new THREE.Vector3().subVectors(b, a);
    if (t.lengthSq() < 1e-12) t.set(1, 0, 0); else t.normalize();
    T.push(t);
  }
  for (let i = 0; i < nP; i++) {
    const o = normals3[i].clone();
    o.addScaledVector(T[i], -o.dot(T[i]));
    if (o.lengthSq() < 1e-10) {
      o.set(0, 1, 0).addScaledVector(T[i], -T[i].y);
      if (o.lengthSq() < 1e-10) o.set(1, 0, 0).addScaledVector(T[i], -T[i].x);
    }
    o.normalize();
    O.push(o);
    U.push(new THREE.Vector3().crossVectors(T[i], o));
  }
  let uy = 0;
  for (const u of U) uy += u.y;
  if (uy < 0) for (const u of U) u.negate();

  // closed profile? (last point repeats the first)
  let closed = false;
  let prof = profile;
  if (profile.length > 3) {
    const d0 = profile[0][0] - profile[profile.length - 1][0];
    const d1 = profile[0][1] - profile[profile.length - 1][1];
    if (d0 * d0 + d1 * d1 < 1e-18) { closed = true; prof = profile.slice(0, -1); }
  }
  const m = prof.length;
  if (m < 2) return emptyGeo();
  const nSeg = closed ? m : m - 1;

  // 2D segment normals (left of the travel direction)
  const segN = [];
  for (let j = 0; j < nSeg; j++) {
    const p0 = prof[j], p1 = prof[(j + 1) % m];
    let dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    segN.push([-dy, dx]);
  }
  // orient the normals: outward for closed profiles, away from the car for open
  let gsign = 1;
  if (closed) {
    let A = 0;
    for (let j = 0; j < m; j++) {
      const p0 = prof[j], p1 = prof[(j + 1) % m];
      A += p0[0] * p1[1] - p1[0] * p0[1];
    }
    if (A > 0) gsign = -1;
  } else {
    let acc = 0;
    const iMid = nP >> 1;
    const o = O[iMid], u = U[iMid];
    for (let j = 0; j < nSeg; j++) {
      const no = segN[j][0], nu = segN[j][1];
      acc += (no * o.x + nu * u.x) * o.x + (no * o.y + nu * u.y) * o.y + (no * o.z + nu * u.z) * o.z;
    }
    if (acc < 0) gsign = -1;
  }
  if (gsign < 0) for (const n of segN) { n[0] = -n[0]; n[1] = -n[1]; }

  // profile columns, duplicating sharp corners
  const cols = [];
  for (let j = 0; j < m; j++) {
    const p = prof[j];
    const inSeg = closed ? (j - 1 + m) % m : (j > 0 ? j - 1 : -1);
    const outSeg = closed ? j : (j < m - 1 ? j : -1);
    const nIn = inSeg >= 0 ? segN[inSeg] : null;
    const nOut = outSeg >= 0 ? segN[outSeg] : null;
    if (nIn && nOut) {
      const d = nIn[0] * nOut[0] + nIn[1] * nOut[1];
      const turn = Math.acos(Math.min(1, Math.max(-1, d)));
      if (turn > HARD_ANGLE) {
        cols.push({ o: p[0], u: p[1], no: nIn[0], nu: nIn[1] });
        cols.push({ o: p[0], u: p[1], no: nOut[0], nu: nOut[1] });
      } else {
        let no = nIn[0] + nOut[0], nu = nIn[1] + nOut[1];
        const l = Math.hypot(no, nu) || 1;
        cols.push({ o: p[0], u: p[1], no: no / l, nu: nu / l });
      }
    } else {
      const n = nIn || nOut;
      cols.push({ o: p[0], u: p[1], no: n[0], nu: n[1] });
    }
  }
  const C = cols.length;

  // side vertices
  const pos = [], nrm = [], uv = [];
  for (let i = 0; i < nP; i++) {
    const P = points3[i], o = O[i], u = U[i];
    for (let c = 0; c < C; c++) {
      const col = cols[c];
      pos.push(P.x + col.o * o.x + col.u * u.x,
               P.y + col.o * o.y + col.u * u.y,
               P.z + col.o * o.z + col.u * u.z);
      let nx = col.no * o.x + col.nu * u.x;
      let ny = col.no * o.y + col.nu * u.y;
      let nz = col.no * o.z + col.nu * u.z;
      const l = Math.hypot(nx, ny, nz) || 1;
      nrm.push(nx / l, ny / l, nz / l);
      uv.push(col.o, col.u);
    }
  }

  // side triangles + expected normals
  const tris = [], expN = [];
  for (let i = 0; i < nP - 1; i++) {
    const o = O[i], u = U[i];
    for (let c = 0; c < C; c++) {
      if (!closed && c === C - 1) break;
      const c2 = closed ? (c + 1) % C : c + 1;
      const colA = cols[c], colB = cols[c2];
      const ddo = colB.o - colA.o, ddu = colB.u - colA.u;
      if (ddo * ddo + ddu * ddu < 1e-18) continue;   // hard-corner seam
      const a = i * C + c, b = i * C + c2, cc = (i + 1) * C + c2, d = (i + 1) * C + c;
      tris.push(a, d, cc, a, cc, b);
      const no = colA.no + colB.no, nu = colA.nu + colB.nu;
      const nx = no * o.x + nu * u.x, ny = no * o.y + nu * u.y, nz = no * o.z + nu * u.z;
      expN.push(nx, ny, nz, nx, ny, nz);
    }
  }

  // end caps for closed profiles
  if (closed && m >= 3) {
    const contour = prof.map(p => new THREE.Vector2(p[0], p[1]));
    const capFaces = THREE.ShapeUtils.triangulateShape(contour, []);
    let base = pos.length / 3;
    const P0 = points3[0], o0 = O[0], u0 = U[0], t0 = T[0];
    for (const p of prof) {
      pos.push(P0.x + p[0] * o0.x + p[1] * u0.x,
               P0.y + p[0] * o0.y + p[1] * u0.y,
               P0.z + p[0] * o0.z + p[1] * u0.z);
      nrm.push(-t0.x, -t0.y, -t0.z);
      uv.push(p[0], p[1]);
    }
    for (const f of capFaces) {
      tris.push(base + f[0], base + f[1], base + f[2]);
      expN.push(-t0.x, -t0.y, -t0.z);
    }
    base = pos.length / 3;
    const P1 = points3[nP - 1], o1 = O[nP - 1], u1 = U[nP - 1], t1 = T[nP - 1];
    for (const p of prof) {
      pos.push(P1.x + p[0] * o1.x + p[1] * u1.x,
               P1.y + p[0] * o1.y + p[1] * u1.y,
               P1.z + p[0] * o1.z + p[1] * u1.z);
      nrm.push(t1.x, t1.y, t1.z);
      uv.push(p[0], p[1]);
    }
    for (const f of capFaces) {
      tris.push(base + f[0], base + f[1], base + f[2]);
      expN.push(t1.x, t1.y, t1.z);
    }
  }

  // per-triangle winding correction against the expected normal
  for (let t = 0; t < tris.length; t += 3) {
    const i0 = tris[t], i1 = tris[t + 1], i2 = tris[t + 2];
    const ax = pos[3 * i1] - pos[3 * i0], ay = pos[3 * i1 + 1] - pos[3 * i0 + 1], az = pos[3 * i1 + 2] - pos[3 * i0 + 2];
    const bx = pos[3 * i2] - pos[3 * i0], by = pos[3 * i2 + 1] - pos[3 * i0 + 1], bz = pos[3 * i2 + 2] - pos[3 * i0 + 2];
    const gx = ay * bz - az * by, gy = az * bx - ax * bz, gz = ax * by - ay * bx;
    if (gx * expN[t] + gy * expN[t + 1] + gz * expN[t + 2] < 0) {
      const tmp = tris[t + 1]; tris[t + 1] = tris[t + 2]; tris[t + 2] = tmp;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  const IdxType = pos.length / 3 > 65535 ? Uint32Array : Uint16Array;
  geo.setIndex(new THREE.BufferAttribute(new IdxType(tris), 1));
  geo.computeBoundingSphere();
  return geo;
}
