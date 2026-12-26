import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Quality / random / math helpers
// ---------------------------------------------------------------------------
let quality = 1;

export function setQuality(q) {
  quality = q;
}

export function seg(n, min = 6) {
  return Math.max(min, Math.round(n * quality));
}

export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(x, a, b) {
  return Math.max(a, Math.min(b, x));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smooth(a, b, x) {
  if (a === b) return x < a ? 0 : 1;
  let t = (x - a) / (b - a);
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}

export function pchip(xs, ys) {
  const n = xs.length;
  if (n === 0) return () => 0;
  if (n === 1) return () => ys[0];

  const order = [];
  for (let i = 0; i < n; i++) order.push(i);
  if (xs[0] > xs[n - 1]) order.reverse();
  const x = order.map((i) => xs[i]);
  const y = order.map((i) => ys[i]);

  const h = new Array(n - 1);
  const delta = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = x[i + 1] - x[i];
    delta[i] = (y[i + 1] - y[i]) / h[i];
  }

  const m = new Array(n);
  m[0] = delta[0];
  m[n - 1] = delta[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
    }
  }

  return function (xx) {
    if (xx <= x[0]) return y[0];
    if (xx >= x[n - 1]) return y[n - 1];
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (x[mid] <= xx) lo = mid;
      else hi = mid;
    }
    const i = lo;
    const t = (xx - x[i]) / h[i];
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * y[i] + h10 * h[i] * m[i] + h01 * y[i + 1] + h11 * h[i] * m[i + 1];
  };
}

// ---------------------------------------------------------------------------
// Geometry transforms
// ---------------------------------------------------------------------------
export function at(geo, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
  geo.applyMatrix4(m);

  const det = sx * sy * sz;
  if (det < 0) {
    const index = geo.index;
    if (index) {
      const arr = index.array;
      for (let i = 0; i < arr.length; i += 3) {
        const tmp = arr[i + 1];
        arr[i + 1] = arr[i + 2];
        arr[i + 2] = tmp;
      }
      index.needsUpdate = true;
    } else {
      const pos = geo.attributes.position;
      const nor = geo.attributes.normal;
      const uv = geo.attributes.uv;
      const count = pos.count;
      for (let i = 0; i < count; i += 3) {
        for (let c = 0; c < 3; c++) {
          let tmp = pos.array[(i + 1) * 3 + c];
          pos.array[(i + 1) * 3 + c] = pos.array[(i + 2) * 3 + c];
          pos.array[(i + 2) * 3 + c] = tmp;
        }
        if (nor) {
          for (let c = 0; c < 3; c++) {
            let tmp = nor.array[(i + 1) * 3 + c];
            nor.array[(i + 1) * 3 + c] = nor.array[(i + 2) * 3 + c];
            nor.array[(i + 2) * 3 + c] = tmp;
          }
        }
        if (uv) {
          for (let c = 0; c < 2; c++) {
            let tmp = uv.array[(i + 1) * 2 + c];
            uv.array[(i + 1) * 2 + c] = uv.array[(i + 2) * 2 + c];
            uv.array[(i + 2) * 2 + c] = tmp;
          }
        }
      }
      pos.needsUpdate = true;
      if (nor) nor.needsUpdate = true;
      if (uv) uv.needsUpdate = true;
    }
  }
  return geo;
}

export function mirrorZ(geo) {
  const g = geo.clone();
  return at(g, { sz: -1 });
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------
export function mergeGeos(list) {
  const geos = [];
  for (const g of list) {
    if (g == null) continue;
    const geo = g.clone();

    if (!geo.index) {
      const count = geo.attributes.position.count;
      const idx = new Array(count);
      for (let i = 0; i < count; i++) idx[i] = i;
      geo.setIndex(idx);
    }
    if (!geo.attributes.normal) {
      geo.computeVertexNormals();
    }
    if (!geo.attributes.uv) {
      const count = geo.attributes.position.count;
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') {
        geo.deleteAttribute(name);
      }
    }
    geo.morphAttributes = {};
    geo.clearGroups();
    geos.push(geo);
  }
  if (geos.length === 0) {
    throw new Error('mergeGeos: no geometry to merge');
  }
  return mergeGeometries(geos, false);
}

// ---------------------------------------------------------------------------
// Lathe
// ---------------------------------------------------------------------------
export function lathe(profile, { axis = 'x', segs = 48, crease = 0.5, closed = false, arc = [0, Math.PI * 2] } = {}) {
  segs = seg(segs, 3);

  let pts = profile.map((p) => [p[0], p[1]]);
  if (closed && pts.length > 1) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) pts.pop();
  }
  const n = pts.length;
  if (n < 2) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    g.setIndex([]);
    return g;
  }

  const clean = [pts[0]];
  for (let i = 1; i < n; i++) {
    const p = pts[i];
    const q = clean[clean.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9) clean.push(p);
  }
  if (closed && clean.length > 1) {
    const a = clean[0];
    const b = clean[clean.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) clean.pop();
  }
  const m = clean.length;
  if (m < 2) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    g.setIndex([]);
    return g;
  }

  const segCount = closed ? m : m - 1;
  if (segCount < 1) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    g.setIndex([]);
    return g;
  }

  const segData = [];
  let totalLen = 0;
  for (let j = 0; j < segCount; j++) {
    const a = clean[j];
    const b = clean[(j + 1) % m];
    const da = b[0] - a[0];
    const dr = b[1] - a[1];
    const len = Math.hypot(da, dr);
    if (len < 1e-12) continue;
    const na = -dr / len;
    const nr = da / len;
    segData.push({ j, a, b, da, dr, len, na, nr });
    totalLen += len;
  }
  if (segData.length === 0) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    g.setIndex([]);
    return g;
  }

  let flip = false;
  if (closed) {
    let area = 0;
    for (let j = 0; j < m; j++) {
      const p1 = clean[j];
      const p2 = clean[(j + 1) % m];
      area += p1[0] * p2[1] - p2[0] * p1[1];
    }
    flip = area > 0;
  }

  const cum = new Array(m + 1);
  cum[0] = 0;
  for (const sd of segData) {
    cum[sd.j + 1] = cum[sd.j] + sd.len;
  }

  const inN = new Array(m);
  const outN = new Array(m);
  for (let j = 0; j < m; j++) {
    let segIn = null;
    let segOut = null;
    for (const sd of segData) {
      if (sd.j === j) segOut = sd;
      if ((sd.j + 1) % m === j) segIn = sd;
    }
    if (!segIn && !segOut) {
      inN[j] = [0, 0];
      outN[j] = [0, 0];
      continue;
    }
    if (!segIn) {
      const r = clean[j][1];
      const na = segOut.na;
      const nr = segOut.nr;
      const adj = r <= 1e-7 ? [na, 0] : [na, nr];
      const l = Math.hypot(adj[0], adj[1]) || 1;
      inN[j] = outN[j] = [adj[0] / l, adj[1] / l];
    } else if (!segOut) {
      const r = clean[j][1];
      const na = segIn.na;
      const nr = segIn.nr;
      const adj = r <= 1e-7 ? [na, 0] : [na, nr];
      const l = Math.hypot(adj[0], adj[1]) || 1;
      inN[j] = outN[j] = [adj[0] / l, adj[1] / l];
    } else {
      const r = clean[j][1];
      const naIn = segIn.na;
      const nrIn = segIn.nr;
      const naOut = segOut.na;
      const nrOut = segOut.nr;
      const adjIn = r <= 1e-7 ? [naIn, 0] : [naIn, nrIn];
      const adjOut = r <= 1e-7 ? [naOut, 0] : [naOut, nrOut];
      const dot = naIn * naOut + nrIn * nrOut;
      const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
      if (ang > crease) {
        const lIn = Math.hypot(adjIn[0], adjIn[1]) || 1;
        const lOut = Math.hypot(adjOut[0], adjOut[1]) || 1;
        inN[j] = [adjIn[0] / lIn, adjIn[1] / lIn];
        outN[j] = [adjOut[0] / lOut, adjOut[1] / lOut];
      } else {
        let ax = adjIn[0] + adjOut[0];
        let ay = adjIn[1] + adjOut[1];
        const al = Math.hypot(ax, ay) || 1;
        inN[j] = outN[j] = [ax / al, ay / al];
      }
    }
  }

  let e, e1, e2;
  if (axis === 'x') {
    e = [1, 0, 0];
    e1 = [0, 1, 0];
    e2 = [0, 0, 1];
  } else if (axis === 'y') {
    e = [0, 1, 0];
    e1 = [1, 0, 0];
    e2 = [0, 0, -1];
  } else {
    e = [0, 0, 1];
    e1 = [1, 0, 0];
    e2 = [0, 1, 0];
  }

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const arc0 = arc[0];
  const arc1 = arc[1];
  const segs1 = segs + 1;

  const addRow = (j, na, nr, v) => {
    const a = clean[j][0];
    const r = clean[j][1];
    const start = positions.length / 3;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const th = arc0 + (arc1 - arc0) * t;
      const cos = Math.cos(th);
      const sin = Math.sin(th);
      const ux = e1[0] * cos + e2[0] * sin;
      const uy = e1[1] * cos + e2[1] * sin;
      const uz = e1[2] * cos + e2[2] * sin;
      const px = e[0] * a + ux * r;
      const py = e[1] * a + uy * r;
      const pz = e[2] * a + uz * r;
      positions.push(px, py, pz);
      let nx = na * e[0] + nr * ux;
      let ny = na * e[1] + nr * uy;
      let nz = na * e[2] + nr * uz;
      if (flip) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      normals.push(nx, ny, nz);
      uvs.push(t, v);
    }
    return start;
  };

  const outRow = new Array(m);
  const inRow = new Array(m);
  const vStart = new Array(m);
  for (let j = 0; j < m; j++) {
    vStart[j] = cum[j] / totalLen;
  }

  for (let j = 0; j < m; j++) {
    const nIn = inN[j];
    const nOut = outN[j];
    const same = Math.hypot(nIn[0] - nOut[0], nIn[1] - nOut[1]) < 1e-9;
    if (same) {
      const row = addRow(j, nIn[0], nIn[1], vStart[j]);
      inRow[j] = outRow[j] = row;
    } else {
      const rowIn = addRow(j, nIn[0], nIn[1], vStart[j]);
      const rowOut = addRow(j, nOut[0], nOut[1], vStart[j]);
      inRow[j] = rowIn;
      outRow[j] = rowOut;
    }
  }

  let vSeamRow = null;
  if (closed) {
    const nIn = inN[0];
    vSeamRow = addRow(0, nIn[0], nIn[1], 1);
  }

  for (const sd of segData) {
    const j = sd.j;
    const startRow = outRow[j];
    let endRow;
    if (closed) {
      endRow = j < m - 1 ? inRow[j + 1] : vSeamRow;
    } else {
      endRow = inRow[j + 1];
    }
    const rStart = clean[j][1];
    const rEnd = clean[(j + 1) % m][1];
    for (let i = 0; i < segs; i++) {
      const a = startRow + i;
      const b = startRow + i + 1;
      const c = endRow + i;
      const d = endRow + i + 1;
      if (!flip) {
        if (rStart > 1e-7) indices.push(a, b, d);
        if (rEnd > 1e-7) indices.push(a, d, c);
      } else {
        if (rStart > 1e-7) indices.push(a, d, b);
        if (rEnd > 1e-7) indices.push(a, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// ---------------------------------------------------------------------------
// Cylinder / ring
// ---------------------------------------------------------------------------
export function cyl(r, len, { axis = 'x', segs = 32, bevel = 0, rIn = 0, r2 = r } = {}) {
  segs = seg(segs, 3);
  const L = len;
  const a0 = -L / 2;
  const a1 = L / 2;
  let b = Math.max(0, bevel);
  const maxB = Math.min(r, r2, L / 2) * 0.9;
  if (b > maxB) b = maxB;

  if (rIn > 0) {
    const wall = Math.min(r - rIn, r2 - rIn);
    if (wall <= 0) {
      rIn = 0;
    } else {
      const maxB2 = wall * 0.45;
      if (b > maxB2) b = maxB2;
    }
  }

  if (rIn <= 0) {
    const pts = [];
    pts.push([a0, 0]);
    if (b > 1e-9) {
      pts.push([a0, r - b]);
      pts.push([a0 + b, r]);
      pts.push([a1 - b, r2]);
      pts.push([a1, r2 - b]);
    } else {
      pts.push([a0, r]);
      pts.push([a1, r2]);
    }
    pts.push([a1, 0]);
    return lathe(pts, { axis, segs, closed: false });
  }

  const pts = [];
  if (b <= 1e-9) {
    pts.push([a0, rIn]);
    pts.push([a0, r]);
    pts.push([a1, r2]);
    pts.push([a1, rIn]);
  } else {
    pts.push([a0, rIn + b]);
    pts.push([a0, r - b]);
    pts.push([a0 + b, r]);
    pts.push([a1 - b, r2]);
    pts.push([a1, r2 - b]);
    pts.push([a1, rIn + b]);
    pts.push([a1 - b, rIn]);
    pts.push([a0 + b, rIn]);
  }
  return lathe(pts, { axis, segs, closed: true });
}

export function ring(rIn, rOut, len, { axis = 'x', segs = 32, bevel = 0 } = {}) {
  return cyl(rOut, len, { axis, segs, bevel, rIn });
}

// ---------------------------------------------------------------------------
// Box
// ---------------------------------------------------------------------------
export function box(sx, sy, sz, r = 0, segs = 2) {
  if (r <= 0) {
    return new THREE.BoxGeometry(sx, sy, sz);
  }
  segs = seg(segs, 1);
  const minSide = Math.min(sx, sy, sz);
  r = Math.min(r, minSide * 0.49);
  const half = [sx / 2, sy / 2, sz / 2];
  const inner = [half[0] - r, half[1] - r, half[2] - r];

  // Per-axis grid coordinates: the outer ends plus the rounding angles,
  // mirrored about zero, so 2 * segs + 2 strictly increasing values per axis.
  const coords = [];
  for (let a = 0; a < 3; a++) {
    const h = half[a];
    const list = [];
    for (let i = 0; i <= segs; i++) {
      const t = (i / segs) * Math.PI * 0.5;
      list.push(-h + r * (1 - Math.cos(t)));
    }
    for (let i = segs; i >= 0; i--) {
      const t = (i / segs) * Math.PI * 0.5;
      list.push(h - r * (1 - Math.cos(t)));
    }
    coords.push(list);
  }
  const n = coords[0].length;

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const p0 = [0, 0, 0];
  const q = [0, 0, 0];
  const d = [0, 0, 0];
  // Tangent axes (u, v) per face, chosen so that e_u x e_v is the outward
  // normal; the grid winding then agrees with the vertex normals everywhere.
  const tangents = [
    [1, 2], [2, 1],
    [2, 0], [0, 2],
    [0, 1], [1, 0],
  ];

  let face = 0;
  for (let f = 0; f < 3; f++) {
    for (let s = 1; s >= -1; s -= 2) {
      const u = tangents[face][0];
      const v = tangents[face][1];
      face++;
      const cu = coords[u];
      const cv = coords[v];
      const base = positions.length / 3;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          p0[0] = 0;
          p0[1] = 0;
          p0[2] = 0;
          p0[f] = s * half[f];
          p0[u] = cu[i];
          p0[v] = cv[j];
          // Clamp to the inner box, then push out along the corner normal.
          let len2 = 0;
          for (let a = 0; a < 3; a++) {
            const c = clamp(p0[a], -inner[a], inner[a]);
            q[a] = c;
            d[a] = p0[a] - c;
            len2 += d[a] * d[a];
          }
          const inv = 1 / Math.sqrt(len2);
          const nx = d[0] * inv;
          const ny = d[1] * inv;
          const nz = d[2] * inv;
          positions.push(q[0] + nx * r, q[1] + ny * r, q[2] + nz * r);
          normals.push(nx, ny, nz);
          uvs.push(i / (n - 1), j / (n - 1));
        }
      }
      for (let i = 0; i < n - 1; i++) {
        for (let j = 0; j < n - 1; j++) {
          const a = base + i * n + j;
          const b = base + (i + 1) * n + j;
          const c = base + (i + 1) * n + j + 1;
          const e = base + i * n + j + 1;
          indices.push(a, b, c, a, c, e);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// ---------------------------------------------------------------------------
// Tube
// ---------------------------------------------------------------------------
export function tube(points, radius, { segs, radial = 12, closed = false, caps = true, tension = 0.5 } = {}) {
  const pts = points.map((p) =>
    Array.isArray(p) ? new THREE.Vector3(p[0], p[1], p[2]) : p.clone()
  );
  if (pts.length < 2) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    g.setIndex([]);
    return g;
  }

  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal', tension);
  const length = curve.getLength();
  const rFn = typeof radius === 'function' ? radius : () => radius;

  if (segs === undefined) {
    if (pts.length === 2 && typeof radius === 'number' && !closed) {
      // A straight tube of constant radius is exact with a single segment.
      segs = 1;
    } else {
      let rSum = 0;
      for (let k = 0; k <= 4; k++) rSum += Math.max(1e-6, rFn(k / 4));
      const rAvg = rSum / 5;
      let raw = Math.round(length / (1.8 * rAvg));
      raw = clamp(raw, 6 * (pts.length - 1), 64 + 6 * pts.length);
      raw = Math.min(96, raw);
      segs = seg(raw);
    }
  } else {
    segs = seg(segs, 8);
  }
  radial = seg(radial, 3);

  const frames = curve.computeFrenetFrames(segs, closed);
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const radial1 = radial + 1;

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const P = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r = rFn(t);
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2;
      const cx = Math.cos(v);
      const sx = Math.sin(v);
      const nx = N.x * cx + B.x * sx;
      const ny = N.y * cx + B.y * sx;
      const nz = N.z * cx + B.z * sx;
      positions.push(P.x + r * nx, P.y + r * ny, P.z + r * nz);
      normals.push(nx, ny, nz);
      uvs.push(t, j / radial);
    }
  }

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial1 + j;
      const b = (i + 1) * radial1 + j;
      const c = i * radial1 + j + 1;
      const d = (i + 1) * radial1 + j + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  if (caps && !closed) {
    const P0 = curve.getPointAt(0);
    const T0 = frames.tangents[0];
    const N0 = frames.normals[0];
    const B0 = frames.binormals[0];
    const r0 = rFn(0);
    const center0 = positions.length / 3;
    positions.push(P0.x, P0.y, P0.z);
    normals.push(-T0.x, -T0.y, -T0.z);
    uvs.push(0.5, 0.5);
    const base0 = positions.length / 3;
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2;
      const cx = Math.cos(v);
      const sx = Math.sin(v);
      const nx = N0.x * cx + B0.x * sx;
      const ny = N0.y * cx + B0.y * sx;
      const nz = N0.z * cx + B0.z * sx;
      positions.push(P0.x + r0 * nx, P0.y + r0 * ny, P0.z + r0 * nz);
      normals.push(-T0.x, -T0.y, -T0.z);
      uvs.push(0.5 + 0.5 * cx, 0.5 + 0.5 * sx);
    }
    for (let j = 0; j < radial; j++) {
      indices.push(center0, base0 + j + 1, base0 + j);
    }

    const P1 = curve.getPointAt(1);
    const T1 = frames.tangents[segs];
    const N1 = frames.normals[segs];
    const B1 = frames.binormals[segs];
    const r1 = rFn(1);
    const center1 = positions.length / 3;
    positions.push(P1.x, P1.y, P1.z);
    normals.push(T1.x, T1.y, T1.z);
    uvs.push(0.5, 0.5);
    const base1 = positions.length / 3;
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2;
      const cx = Math.cos(v);
      const sx = Math.sin(v);
      const nx = N1.x * cx + B1.x * sx;
      const ny = N1.y * cx + B1.y * sx;
      const nz = N1.z * cx + B1.z * sx;
      positions.push(P1.x + r1 * nx, P1.y + r1 * ny, P1.z + r1 * nz);
      normals.push(T1.x, T1.y, T1.z);
      uvs.push(0.5 + 0.5 * cx, 0.5 + 0.5 * sx);
    }
    for (let j = 0; j < radial; j++) {
      indices.push(center1, base1 + j, base1 + j + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// ---------------------------------------------------------------------------
// Plate
// ---------------------------------------------------------------------------
function offsetPolygon(points, d) {
  const n = points.length;
  if (n < 3) return points.map((p) => [p[0], p[1]]);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    area += p1[0] * p2[1] - p2[0] * p1[1];
  }
  const ccw = area > 0;
  const s = ccw ? 1 : -1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    let e1x = p1[0] - p0[0];
    let e1y = p1[1] - p0[1];
    let e2x = p2[0] - p1[0];
    let e2y = p2[1] - p1[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    const l2 = Math.hypot(e2x, e2y) || 1;
    e1x /= l1;
    e1y /= l1;
    e2x /= l2;
    e2y /= l2;
    const n1x = s * e1y;
    const n1y = -s * e1x;
    const n2x = s * e2y;
    const n2y = -s * e2x;
    const bx = n1x + n2x;
    const by = n1y + n2y;
    const dot = n1x * n2x + n1y * n2y;
    let denom = 1 + dot;
    if (denom < 1e-6) denom = 1e-6;
    const scale = d / denom;
    out.push([p1[0] + bx * scale, p1[1] + by * scale]);
  }
  return out;
}

export function plate(outline, thickness, { axis = 'z', bevel = 0.0015, holes = [], curveSegments } = {}) {
  let outer = outline.map((p) => [p[0], p[1]]);
  let area = 0;
  for (let i = 0; i < outer.length; i++) {
    const p1 = outer[i];
    const p2 = outer[(i + 1) % outer.length];
    area += p1[0] * p2[1] - p2[0] * p1[1];
  }
  if (area < 0) outer.reverse();

  const holePolys = holes.map((h) => h.map((p) => [p[0], p[1]]));
  for (const h of holePolys) {
    let a = 0;
    for (let i = 0; i < h.length; i++) {
      const p1 = h[i];
      const p2 = h[(i + 1) % h.length];
      a += p1[0] * p2[1] - p2[0] * p1[1];
    }
    if (a > 0) h.reverse();
  }

  const T = thickness;
  const d = Math.min(bevel, T * 0.45);
  const outerInset = offsetPolygon(outer, -d);
  const holeOutset = holePolys.map((h) => offsetPolygon(h, d));

  const map3 = (a, b, z) => {
    if (axis === 'z') return [a, b, z];
    if (axis === 'x') return [z, b, a];
    return [a, z, b];
  };
  const mapN = (na, nb) => {
    if (axis === 'z') return [na, nb, 0];
    if (axis === 'x') return [0, nb, na];
    return [na, 0, nb];
  };

  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];

  const addV = (a, b, z, nx, ny, nz, u, v) => {
    const p = map3(a, b, z);
    pos.push(p[0], p[1], p[2]);
    nor.push(nx, ny, nz);
    uv.push(u, v);
    return pos.length / 3 - 1;
  };

  const buildFace = (axial, normalSign) => {
    const combined = [];
    combined.push(...outerInset);
    for (const h of holeOutset) combined.push(...h);
    const contour = outerInset.map((p) => new THREE.Vector2(p[0], p[1]));
    const holePaths = holeOutset.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
    const tris = THREE.ShapeUtils.triangulateShape(contour, holePaths);
    let nx = 0;
    let ny = 0;
    let nz = 0;
    if (axis === 'z') nz = normalSign;
    else if (axis === 'x') nx = normalSign;
    else ny = normalSign;
    const base = pos.length / 3;
    for (const p of combined) {
      addV(p[0], p[1], axial, nx, ny, nz, p[0], p[1]);
    }
    for (const t of tris) {
      let i0 = base + t[0];
      let i1 = base + t[1];
      let i2 = base + t[2];
      const p0 = [pos[i0 * 3], pos[i0 * 3 + 1], pos[i0 * 3 + 2]];
      const p1 = [pos[i1 * 3], pos[i1 * 3 + 1], pos[i1 * 3 + 2]];
      const p2 = [pos[i2 * 3], pos[i2 * 3 + 1], pos[i2 * 3 + 2]];
      const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
      const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      const cr = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ];
      const dot = cr[0] * nx + cr[1] * ny + cr[2] * nz;
      if (dot < 0) {
        const tmp = i1;
        i1 = i2;
        i2 = tmp;
      }
      idx.push(i0, i1, i2);
    }
  };

  buildFace(T / 2, 1);
  buildFace(-T / 2, -1);

  const crease = (30 * Math.PI) / 180;
  const computeRim = (points) => {
    const n = points.length;
    const inN = [];
    const outN = [];
    for (let i = 0; i < n; i++) {
      const p0 = points[(i - 1 + n) % n];
      const p1 = points[i];
      const p2 = points[(i + 1) % n];
      let e1x = p1[0] - p0[0];
      let e1y = p1[1] - p0[1];
      let e2x = p2[0] - p1[0];
      let e2y = p2[1] - p1[1];
      const l1 = Math.hypot(e1x, e1y) || 1;
      const l2 = Math.hypot(e2x, e2y) || 1;
      e1x /= l1;
      e1y /= l1;
      e2x /= l2;
      e2y /= l2;
      const n1x = e1y;
      const n1y = -e1x;
      const n2x = e2y;
      const n2y = -e2x;
      const dot = n1x * n2x + n1y * n2y;
      const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
      if (ang > crease) {
        inN.push([n1x, n1y]);
        outN.push([n2x, n2y]);
      } else {
        let ax = n1x + n2x;
        let ay = n1y + n2y;
        const al = Math.hypot(ax, ay) || 1;
        ax /= al;
        ay /= al;
        inN.push([ax, ay]);
        outN.push([ax, ay]);
      }
    }
    return { inN, outN };
  };

  const addWall = (points, rim, z0, z1, offsetPoints, isBevel, top) => {
    const n = points.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p0 = points[i];
      const p1 = points[j];
      const n0 = rim.outN[i];
      const n1 = rim.inN[j];
      let N0 = mapN(n0[0], n0[1]);
      let N1 = mapN(n1[0], n1[1]);
      if (isBevel) {
        const ax = top ? 1 : -1;
        let Ax = 0;
        let Ay = 0;
        let Az = 0;
        if (axis === 'z') Az = ax;
        else if (axis === 'x') Ax = ax;
        else Ay = ax;
        let nx0 = N0[0] + Ax;
        let ny0 = N0[1] + Ay;
        let nz0 = N0[2] + Az;
        let nx1 = N1[0] + Ax;
        let ny1 = N1[1] + Ay;
        let nz1 = N1[2] + Az;
        const l0 = Math.hypot(nx0, ny0, nz0) || 1;
        const l1 = Math.hypot(nx1, ny1, nz1) || 1;
        N0 = [nx0 / l0, ny0 / l0, nz0 / l0];
        N1 = [nx1 / l1, ny1 / l1, nz1 / l1];
      }
      const q0 = isBevel ? offsetPoints[i] : p0;
      const q1 = isBevel ? offsetPoints[j] : p1;
      const v0 = addV(p0[0], p0[1], z0, N0[0], N0[1], N0[2], p0[0], p0[1]);
      const v1 = addV(p1[0], p1[1], z0, N1[0], N1[1], N1[2], p1[0], p1[1]);
      const v2 = addV(q1[0], q1[1], z1, N1[0], N1[1], N1[2], q1[0], q1[1]);
      const v3 = addV(q0[0], q0[1], z1, N0[0], N0[1], N0[2], q0[0], q0[1]);
      // The x and y axis maps are left-handed, so their wall triangles wind
      // the opposite way; the normals already point outward through the map.
      if (axis === 'z') {
        idx.push(v0, v1, v2, v0, v2, v3);
      } else {
        idx.push(v0, v2, v1, v0, v3, v2);
      }
    }
  };

  const outerRim = computeRim(outer);
  addWall(outer, outerRim, -T / 2 + d, T / 2 - d, null, false, false);
  addWall(outer, outerRim, T / 2 - d, T / 2, outerInset, true, true);
  addWall(outerInset, outerRim, -T / 2, -T / 2 + d, outer, true, false);

  for (let h = 0; h < holePolys.length; h++) {
    const hp = holePolys[h];
    const hInset = holeOutset[h];
    const hRim = computeRim(hp);
    addWall(hp, hRim, -T / 2 + d, T / 2 - d, null, false, false);
    addWall(hp, hRim, T / 2 - d, T / 2, hInset, true, true);
    addWall(hInset, hRim, -T / 2, -T / 2 + d, hp, true, false);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

// ---------------------------------------------------------------------------
// 2D helpers
// ---------------------------------------------------------------------------
export function circle2(cx, cy, r, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

export function roundPoly(points, r, n = 5) {
  const m = points.length;
  if (m < 3) return points.map((p) => [p[0], p[1]]);
  const out = [];
  for (let i = 0; i < m; i++) {
    const p0 = points[(i - 1 + m) % m];
    const p1 = points[i];
    const p2 = points[(i + 1) % m];
    let ux = p0[0] - p1[0];
    let uy = p0[1] - p1[1];
    let vx = p2[0] - p1[0];
    let vy = p2[1] - p1[1];
    const lu = Math.hypot(ux, uy) || 1;
    const lv = Math.hypot(vx, vy) || 1;
    ux /= lu;
    uy /= lu;
    vx /= lv;
    vy /= lv;
    const dot = Math.max(-1, Math.min(1, ux * vx + uy * vy));
    const theta = Math.acos(dot);
    if (theta < 1e-6 || theta > Math.PI - 1e-6) {
      out.push([p1[0], p1[1]]);
      continue;
    }
    const dmax = Math.min(0.45 * lu, 0.45 * lv);
    const tanHalf = Math.tan(theta / 2);
    let d = r / tanHalf;
    if (d > dmax) d = dmax;
    const reff = d * tanHalf;
    if (reff < 1e-6) {
      out.push([p1[0], p1[1]]);
      continue;
    }
    const ax = p1[0] + ux * d;
    const ay = p1[1] + uy * d;
    const bx = p1[0] + vx * d;
    const by = p1[1] + vy * d;
    let bx1 = ux + vx;
    let by1 = uy + vy;
    const lb = Math.hypot(bx1, by1) || 1;
    bx1 /= lb;
    by1 /= lb;
    const cx = p1[0] + bx1 * (reff / Math.sin(theta / 2));
    const cy = p1[1] + by1 * (reff / Math.sin(theta / 2));
    const a1 = Math.atan2(ay - cy, ax - cx);
    const a2 = Math.atan2(by - cy, bx - cx);
    let da = a2 - a1;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    for (let k = 0; k <= n; k++) {
      const a = a1 + da * (k / n);
      out.push([cx + reff * Math.cos(a), cy + reff * Math.sin(a)]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Mesh helper
// ---------------------------------------------------------------------------
export function mesh(geo, mat, name) {
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
