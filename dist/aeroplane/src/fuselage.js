import * as THREE from 'three';
import { loft, merge, cyl } from './geom.js';
import { toon } from './materials.js';
import { ink } from './materials.js';

const DEG = Math.PI / 180;

const STATIONS = [
  { x: 17.00, w: 0.020, t: -0.52, b: -0.56 },
  { x: 16.85, w: 0.420, t: -0.14, b: -0.97 },
  { x: 16.50, w: 0.780, t: 0.16, b: -1.27 },
  { x: 16.00, w: 1.080, t: 0.45, b: -1.50 },
  { x: 15.30, w: 1.380, t: 0.86, b: -1.72 },
  { x: 14.60, w: 1.600, t: 1.36, b: -1.86 },
  { x: 13.80, w: 1.780, t: 1.76, b: -1.96 },
  { x: 12.80, w: 1.910, t: 1.98, b: -2.03 },
  { x: 11.50, w: 1.970, t: 2.06, b: -2.07 },
  { x: 10.00, w: 1.975, t: 2.07, b: -2.07 },
  { x: -7.50, w: 1.975, t: 2.07, b: -2.07 },
  { x: -9.50, w: 1.960, t: 2.07, b: -1.95 },
  { x: -12.00, w: 1.800, t: 2.05, b: -1.45 },
  { x: -14.50, w: 1.480, t: 1.98, b: -0.80 },
  { x: -17.00, w: 1.020, t: 1.84, b: -0.05 },
  { x: -19.00, w: 0.580, t: 1.62, b: 0.52 },
  { x: -20.20, w: 0.300, t: 1.40, b: 0.86 },
  { x: -20.60, w: 0.200, t: 1.30, b: 0.95 },
];

function intervalFor(xs, x) {
  const n = xs.length;
  if (x <= xs[0]) return 0;
  if (x >= xs[n - 1]) return n - 2;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}

// Fritsch-Butland slopes keep the station interpolation monotone.
function makeSpline(xs, values) {
  const n = xs.length;
  const d = new Float64Array(n - 1);
  const m = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) {
    d[i] = (values[i + 1] - values[i]) / (xs[i + 1] - xs[i]);
  }
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      const h0 = xs[i] - xs[i - 1];
      const h1 = xs[i + 1] - xs[i];
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return { vals: values, m };
}

function evalSpline(sp, x, i, derivative) {
  const xs = sp.xs;
  const h = xs[i + 1] - xs[i];
  const u = Math.max(0, Math.min(1, (x - xs[i]) / h));
  const u2 = u * u;
  const u3 = u2 * u;
  if (derivative) {
    return (6 * u2 - 6 * u) / h * sp.vals[i]
      + (3 * u2 - 4 * u + 1) * sp.m[i]
      + (-6 * u2 + 6 * u) / h * sp.vals[i + 1]
      + (3 * u2 - 2 * u) * sp.m[i + 1];
  }
  return (2 * u3 - 3 * u2 + 1) * sp.vals[i]
    + (u3 - 2 * u2 + u) * h * sp.m[i]
    + (-2 * u3 + 3 * u2) * sp.vals[i + 1]
    + (u3 - u2) * h * sp.m[i + 1];
}

function geometryFrom(pos, norm, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  return g;
}

function orientTriangles(pos, idx, norm) {
  let flip = false;
  let found = false;
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k] * 3;
    const b = idx[k + 1] * 3;
    const c = idx[k + 2] * 3;
    const abx = pos[b] - pos[a];
    const aby = pos[b + 1] - pos[a + 1];
    const abz = pos[b + 2] - pos[a + 2];
    const acx = pos[c] - pos[a];
    const acy = pos[c + 1] - pos[a + 1];
    const acz = pos[c + 2] - pos[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const dot = nx * norm[a] + ny * norm[a + 1] + nz * norm[a + 2];
    if (dot > 1e-12) { found = true; break; }
    if (dot < -1e-12) { flip = true; found = true; break; }
  }
  if (found && flip) {
    for (let k = 0; k < idx.length; k += 3) {
      const tmp = idx[k + 1];
      idx[k + 1] = idx[k + 2];
      idx[k + 2] = tmp;
    }
  }
}

function makeGridPatch(nu, nv, map, lift) {
  const pos = [];
  const norm = [];
  const idx = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      map(u, v, p, n);
      pos.push(p.x + n.x * lift, p.y + n.y * lift, p.z + n.z * lift);
      norm.push(n.x, n.y, n.z);
    }
  }
  const row = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * row + i;
      const b = a + 1;
      const d = a + row;
      const c = d + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  orientTriangles(pos, idx, norm);
  return geometryFrom(pos, norm, idx);
}

function roundedRect2D(w, h, r, seg) {
  const corners = [
    [w / 2 - r, h / 2 - r, 0],
    [-w / 2 + r, h / 2 - r, Math.PI / 2],
    [-w / 2 + r, -h / 2 + r, Math.PI],
    [w / 2 - r, -h / 2 + r, Math.PI * 1.5],
  ];
  const arcs = [];
  for (const c of corners) {
    const arc = [];
    for (let k = 0; k <= seg; k++) {
      const a = c[2] + (k / seg) * Math.PI / 2;
      arc.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
    }
    arcs.push(arc);
  }
  const pts = [];
  const maxStep = 0.10;
  for (let i = 0; i < 4; i++) {
    const arc = arcs[i];
    const next = arcs[(i + 1) % 4];
    for (let k = 0; k < arc.length; k++) pts.push(arc[k]);
    const a = arc[arc.length - 1];
    const b = next[0];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / maxStep));
    for (let k = 1; k < n; k++) {
      const t = k / n;
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return pts;
}

function triangleDot(pos, a, b, c, hint) {
  const ai = a * 3;
  const bi = b * 3;
  const ci = c * 3;
  const abx = pos[bi] - pos[ai];
  const aby = pos[bi + 1] - pos[ai + 1];
  const abz = pos[bi + 2] - pos[ai + 2];
  const acx = pos[ci] - pos[ai];
  const acy = pos[ci + 1] - pos[ai + 1];
  const acz = pos[ci + 2] - pos[ai + 2];
  return (aby * acz - abz * acy) * hint.x
    + (abz * acx - abx * acz) * hint.y
    + (abx * acy - aby * acx) * hint.z;
}

function makeSkinPolygon(poly, projector, lift, options = {}) {
  const radial = options.rings || 1;
  const thickness = options.thickness || 0;
  const n = poly.length;
  let cx = 0;
  let cy = 0;
  for (const p of poly) {
    cx += p[0];
    cy += p[1];
  }
  cx /= n;
  cy /= n;

  const pos = [];
  const norm = [];
  const idx = [];
  const p = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  projector(cx, cy, p, nrm);
  pos.push(p.x + nrm.x * lift, p.y + nrm.y * lift, p.z + nrm.z * lift);
  norm.push(nrm.x, nrm.y, nrm.z);

  for (let r = 1; r <= radial; r++) {
    const scale = r / radial;
    for (let i = 0; i < n; i++) {
      const u = cx + (poly[i][0] - cx) * scale;
      const v = cy + (poly[i][1] - cy) * scale;
      projector(u, v, p, nrm);
      pos.push(p.x + nrm.x * lift, p.y + nrm.y * lift, p.z + nrm.z * lift);
      norm.push(nrm.x, nrm.y, nrm.z);
    }
  }

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(0, 1 + i, 1 + j);
  }
  for (let r = 2; r <= radial; r++) {
    const inner = 1 + (r - 2) * n;
    const outer = 1 + (r - 1) * n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = inner + i;
      const b = inner + j;
      const c = outer + j;
      const d = outer + i;
      idx.push(a, b, c, a, c, d);
    }
  }
  orientTriangles(pos, idx, norm);
  const top = geometryFrom(pos, norm, idx);
  if (!thickness) return top;

  const sidePos = [];
  const sideIdx = [];
  const outerStart = 1 + (radial - 1) * n;
  const centre = new THREE.Vector3(pos[0], pos[1], pos[2]);
  const bottomLift = Math.max(0.0005, lift - thickness);
  const bp = new THREE.Vector3();
  const bn = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ti = (outerStart + i) * 3;
    const tj = (outerStart + j) * 3;
    const pi = new THREE.Vector3(pos[ti], pos[ti + 1], pos[ti + 2]);
    const pj = new THREE.Vector3(pos[tj], pos[tj + 1], pos[tj + 2]);
    projector(poly[i][0], poly[i][1], bp, bn);
    const bi = bp.clone().addScaledVector(bn, bottomLift);
    projector(poly[j][0], poly[j][1], bp, bn);
    const bj = bp.clone().addScaledVector(bn, bottomLift);

    const base = sidePos.length / 3;
    sidePos.push(
      pi.x, pi.y, pi.z,
      pj.x, pj.y, pj.z,
      bj.x, bj.y, bj.z,
      bi.x, bi.y, bi.z,
    );
    const hint = pi.clone().add(pj).multiplyScalar(0.5).sub(centre);
    const ids = [base, base + 3, base + 2, base, base + 2, base + 1];
    if (triangleDot(sidePos, ids[0], ids[1], ids[2], hint) < 0) {
      const tmp = ids[1]; ids[1] = ids[2]; ids[2] = tmp;
      const tmp2 = ids[4]; ids[4] = ids[5]; ids[5] = tmp2;
    }
    sideIdx.push(ids[0], ids[1], ids[2], ids[3], ids[4], ids[5]);
  }

  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  sides.setIndex(sideIdx);
  sides.computeVertexNormals();
  return merge([top, sides]);
}

function roundedPanel(x, y, w, h, r, projector, lift, rings, thickness) {
  const local = roundedRect2D(w, h, r, 3);
  const poly = new Array(local.length);
  for (let i = 0; i < local.length; i++) {
    poly[i] = [x + local[i][0], y + local[i][1]];
  }
  return makeSkinPolygon(poly, projector, lift, { rings, thickness });
}

function bezier(p0, p1, p2, p3, t) {
  const a = 1 - t;
  return a * a * a * p0 + 3 * a * a * t * p1 + 3 * a * t * t * p2 + t * t * t * p3;
}

function triangleNormalHint() {
  return new THREE.Vector3();
}

export function buildFuselage() {
  const group = new THREE.Group();
  group.name = 'Fuselage';

  const asc = STATIONS.slice().reverse();
  const xs = Float64Array.from(asc, s => s.x);
  const wSpline = makeSpline(xs, Float64Array.from(asc, s => s.w));
  const tSpline = makeSpline(xs, Float64Array.from(asc, s => s.t));
  const bSpline = makeSpline(xs, Float64Array.from(asc, s => s.b));
  wSpline.xs = xs;
  tSpline.xs = xs;
  bSpline.xs = xs;

  const st = { w: 0, t: 0, b: 0, wp: 0, tp: 0, bp: 0 };
  const angleSt = { w: 0, t: 0, b: 0, wp: 0, tp: 0, bp: 0 };

  function sampleStation(x, out) {
    const i = intervalFor(xs, x);
    out.w = evalSpline(wSpline, x, i, false);
    out.t = evalSpline(tSpline, x, i, false);
    out.b = evalSpline(bSpline, x, i, false);
    out.wp = evalSpline(wSpline, x, i, true);
    out.tp = evalSpline(tSpline, x, i, true);
    out.bp = evalSpline(bSpline, x, i, true);
    return out;
  }

  function surfacePoint(x, angle, out, normalOut) {
    sampleStation(x, st);
    const s = Math.sin(angle);
    const c = Math.cos(angle);
    const cy = (st.t + st.b) * 0.5;
    const hy = (st.t - st.b) * 0.5;
    out.set(x, cy + hy * s, st.w * c);
    if (normalOut) {
      const cyp = (st.tp + st.bp) * 0.5;
      const hyp = (st.tp - st.bp) * 0.5;
      let nx = -st.w * s * cyp - st.w * hyp * s * s - st.wp * hy * c * c;
      let ny = st.w * s;
      let nz = hy * c;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      normalOut.set(nx, ny, nz);
    }
    return out;
  }

  function angleForY(x, y, side) {
    sampleStation(x, angleSt);
    const cy = (angleSt.t + angleSt.b) * 0.5;
    const hy = Math.max(1e-6, (angleSt.t - angleSt.b) * 0.5);
    const r = Math.max(-1, Math.min(1, (y - cy) / hy));
    const a = Math.asin(r);
    return side > 0 ? a : Math.PI - a;
  }

  function projectStarboard(u, v, p, n) {
    const a = angleForY(u, v, 1);
    surfacePoint(u, a, p, n);
  }

  function projectPort(u, v, p, n) {
    const a = angleForY(u, v, -1);
    surfacePoint(u, a, p, n);
  }

  const bodyMaterial = toon({ color: '#eceef0' });
  const ringXs = [];
  const ringScale = [];
  // Nose rings: radius grows like sqrt of the distance from the tip. The station
  // spline pinches near the tip, so the first rings are scaled up to follow it.
  const NOSE_LEN = 3.2;
  const NOSE_RINGS = 24;
  const NOSE_BLEND = 1.0;
  sampleStation(17.0 - NOSE_BLEND, st);
  const noseK = st.w / Math.sqrt(NOSE_BLEND);
  for (let i = 0; i <= NOSE_RINGS; i++) {
    const u = i / NOSE_RINGS;
    const d = NOSE_LEN * u * u;
    ringXs.push(17.0 - d);
    let f = 1;
    if (i === 0) {
      f = 0.001;
    } else if (d < NOSE_BLEND) {
      sampleStation(17.0 - d, st);
      f = Math.max(1, noseK * Math.sqrt(d) / st.w);
    }
    ringScale.push(f);
  }
  for (let i = 1; i <= 38; i++) {
    ringXs.push(13.8 + (-20.6 - 13.8) * (i / 38));
    ringScale.push(1);
  }
  const rings = [];
  for (let i = 0; i < ringXs.length; i++) {
    const x = ringXs[i];
    sampleStation(x, st);
    const f = ringScale[i];
    const cy = (st.t + st.b) * 0.5;
    const hy = (st.t - st.b) * 0.5 * f;
    const w = st.w * f;
    const ring = [];
    for (let j = 0; j < 48; j++) {
      const a = (j / 48) * Math.PI * 2;
      ring.push([x, cy + hy * Math.sin(a), w * Math.cos(a)]);
    }
    rings.push(ring);
  }
  const bodyGeo = loft(rings, { closed: true, capStart: true, capEnd: true, smooth: true });
  group.add(ink(new THREE.Mesh(bodyGeo, bodyMaterial)));

  // Belly fairing: the upper chord stays inside the fuselage.
  const fairRaw = [
    { x: -5.6, maxW: 1.80, bottom: -2.00, attach: 1.40, top: -1.10 },
    { x: -4.0, maxW: 2.15, bottom: -2.42, attach: 1.45, top: -1.12 },
    { x: 0.0, maxW: 2.15, bottom: -2.42, attach: 1.45, top: -1.12 },
    { x: 4.0, maxW: 2.15, bottom: -2.42, attach: 1.45, top: -1.12 },
    { x: 5.6, maxW: 2.02, bottom: -2.20, attach: 1.43, top: -1.11 },
    { x: 6.4, maxW: 1.80, bottom: -2.00, attach: 1.40, top: -1.10 },
  ];
  const fairX = Float64Array.from(fairRaw, s => s.x);
  const fairMax = makeSpline(fairX, Float64Array.from(fairRaw, s => s.maxW)); fairMax.xs = fairX;
  const fairBottom = makeSpline(fairX, Float64Array.from(fairRaw, s => s.bottom)); fairBottom.xs = fairX;
  const fairAttach = makeSpline(fairX, Float64Array.from(fairRaw, s => s.attach)); fairAttach.xs = fairX;
  const fairTop = makeSpline(fairX, Float64Array.from(fairRaw, s => s.top)); fairTop.xs = fairX;
  const fs = { maxW: 0, bottom: 0, attach: 0, top: 0 };
  function fairAt(x, out) {
    const i = intervalFor(fairX, x);
    out.maxW = evalSpline(fairMax, x, i, false);
    out.bottom = evalSpline(fairBottom, x, i, false);
    out.attach = evalSpline(fairAttach, x, i, false);
    out.top = evalSpline(fairTop, x, i, false);
  }
  const fairRings = [];
  for (let k = 0; k <= 20; k++) {
    const x = 6.4 + (-5.6 - 6.4) * (k / 20);
    fairAt(x, fs);
    const ring = [];
    for (let i = 0; i < 12; i++) {
      const t = i / 12;
      ring.push([
        x,
        bezier(fs.top, fs.top - 0.10, fs.bottom, fs.bottom, t),
        bezier(fs.attach, fs.maxW, fs.maxW * 0.58, 0, t),
      ]);
    }
    for (let i = 0; i < 12; i++) {
      const t = i / 12;
      ring.push([
        x,
        bezier(fs.bottom, fs.bottom, fs.top - 0.10, fs.top, t),
        bezier(0, -fs.maxW * 0.58, -fs.maxW, -fs.attach, t),
      ]);
    }
    for (let i = 0; i < 8; i++) {
      const t = i / 8;
      ring.push([x, fs.top, -fs.attach + 2 * fs.attach * t]);
    }
    fairRings.push(ring);
  }
  const fairGeo = loft(fairRings, { closed: true, capStart: true, capEnd: true, smooth: true });
  group.add(ink(new THREE.Mesh(fairGeo, toon({ color: '#e2e5e8' }))));

  const cockpitGeos = [];
  const glassMaterial = toon({ color: '#2b3138', shade: '#1d2228' });
  function addPane(c00, c10, c11, c01) {
    for (const side of [1, -1]) {
      cockpitGeos.push(makeGridPatch(10, 6, (u, v, p, n) => {
        const x = (1 - v) * ((1 - u) * c00[0] + u * c10[0]) + v * ((1 - u) * c01[0] + u * c11[0]);
        const a = (1 - v) * ((1 - u) * c00[1] + u * c10[1]) + v * ((1 - u) * c01[1] + u * c11[1]);
        surfacePoint(x, side > 0 ? a : Math.PI - a, p, n);
      }, 0.010));
    }
  }
  addPane([15.62, 88.4 * DEG], [15.06, 40 * DEG], [14.42, 52 * DEG], [14.80, 88.4 * DEG]);
  addPane([14.97, 37.5 * DEG], [14.27, 24 * DEG], [13.98, 44 * DEG], [14.35, 50 * DEG]);
  addPane([14.18, 22.8 * DEG], [13.56, 19 * DEG], [13.52, 35 * DEG], [13.89, 42.5 * DEG]);
  group.add(ink(new THREE.Mesh(merge(cockpitGeos), glassMaterial)));

  const windowGeos = [];
  for (const side of [-1, 1]) {
    const projector = side > 0 ? projectStarboard : projectPort;
    for (let x = 11.6; x >= -12.6001; x -= 0.533) {
      if (Math.abs(x - 12.75) < 0.55 || Math.abs(x + 13.7) < 0.55) continue;
      if (Math.abs(x - 0.7) < 0.45 || Math.abs(x + 0.35) < 0.45) continue;
      windowGeos.push(roundedPanel(x, 0.46, 0.23, 0.33, 0.065, projector, 0.007, 2, 0));
    }
  }
  group.add(ink(new THREE.Mesh(merge(windowGeos), toon({ color: '#3a4149' }))));

  const doorGeos = [];
  for (const side of [-1, 1]) {
    const projector = side > 0 ? projectStarboard : projectPort;
    for (const x of [12.75, -13.7]) {
      doorGeos.push(roundedPanel(x, 0.305, 0.82, 1.85, 0.075, projector, 0.012, 9, 0.007));
    }
    for (const x of [0.7, -0.35]) {
      doorGeos.push(roundedPanel(x, -0.11, 0.51, 1.02, 0.055, projector, 0.012, 5, 0.007));
    }
  }
  for (const x of [7.8, -8.2]) {
    sampleStation(x, st);
    const cy = (st.t + st.b) * 0.5;
    const hy = (st.t - st.b) * 0.5;
    const y = cy + hy * Math.sin(-40 * DEG);
    doorGeos.push(roundedPanel(x, y, 1.8, 1.2, 0.06, projectStarboard, 0.012, 5, 0.007));
  }
  group.add(ink(new THREE.Mesh(merge(doorGeos), bodyMaterial)));

  function makeBlade(x, angle, height) {
    const base = new THREE.Vector3();
    const normal = new THREE.Vector3();
    surfacePoint(x, angle, base, normal);
    base.addScaledVector(normal, -0.012);
    const xDir = new THREE.Vector3(1, 0, 0);
    xDir.addScaledVector(normal, -xDir.dot(normal)).normalize();
    const zDir = new THREE.Vector3().crossVectors(xDir, normal).normalize();
    const poly = [[-0.16, 0], [0.12, 0], [-0.08, height], [-0.22, height]];
    const pos = [];
    const thick = 0.035;
    for (const side of [-1, 1]) {
      for (const q of poly) {
        const px = base.x + xDir.x * q[0] + normal.x * q[1] + zDir.x * side * thick * 0.5;
        const py = base.y + xDir.y * q[0] + normal.y * q[1] + zDir.y * side * thick * 0.5;
        const pz = base.z + xDir.z * q[0] + normal.z * q[1] + zDir.z * side * thick * 0.5;
        pos.push(px, py, pz);
      }
    }
    const idx = [4, 5, 6, 4, 6, 7, 0, 2, 1, 0, 3, 2];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const a = i;
      const b = j;
      const c = 4 + j;
      const d = 4 + i;
      idx.push(a, b, c, a, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  const bladeGeos = [
    makeBlade(6.5, Math.PI / 2, 0.35),
    makeBlade(-4.0, Math.PI / 2, 0.35),
    makeBlade(3.0, Math.PI * 1.5, 0.35),
  ];
  group.add(ink(new THREE.Mesh(merge(bladeGeos), toon({ color: '#dfe3e6' }))));

  const pitotGeos = [];
  for (const side of [-1, 1]) {
    for (const x of [15.2, 14.86]) {
      const a = angleForY(x, -0.45, side);
      const base = new THREE.Vector3();
      const normal = new THREE.Vector3();
      surfacePoint(x, a, base, normal);
      const p0 = base.clone().addScaledVector(normal, -0.018);
      const p1 = base.clone().add(new THREE.Vector3(0.22, 0, 0)).addScaledVector(normal, 0.025);
      pitotGeos.push(cyl(p0, p1, 0.018, 0.012, 8));
    }
  }
  group.add(ink(new THREE.Mesh(merge(pitotGeos), toon({ color: '#7b838a' }))));

  const beaconGeo = new THREE.SphereGeometry(0.075, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  const beaconMaterial = toon({ color: '#c8321f' });
  const beacons = [];
  const up = new THREE.Vector3(0, 1, 0);
  function addBeacon(x, angle) {
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    surfacePoint(x, angle, p, n);
    const mesh = new THREE.Mesh(beaconGeo, beaconMaterial);
    mesh.position.copy(p).addScaledVector(n, 0.004);
    mesh.quaternion.setFromUnitVectors(up, n);
    group.add(ink(mesh));
    beacons.push(mesh);
  }
  addBeacon(-1.0, Math.PI / 2);
  addBeacon(-1.0, Math.PI * 1.5);

  const apuGeo = cyl(
    new THREE.Vector3(-20.64, 1.125, 0),
    new THREE.Vector3(-20.46, 1.125, 0),
    0.115, 0.115, 20,
  );
  group.add(ink(new THREE.Mesh(apuGeo, toon({ color: '#2b3138' }))));

  const crown = new THREE.Vector3();
  const crownNormal = new THREE.Vector3();
  surfacePoint(8.0, Math.PI / 2, crown, crownNormal);
  const cockpit = new THREE.Vector3();
  const cockpitNormal = new THREE.Vector3();
  surfacePoint(15.075, 105.75 * DEG, cockpit, cockpitNormal);
  cockpit.addScaledVector(cockpitNormal, 0.02);
  const anchors = {
    fuselage: crown,
    cockpit,
    nose: new THREE.Vector3(17.0, -0.5, 0),
    tailcone: new THREE.Vector3(-19.6, 1.1, 0),
  };

  function update(S) {
    const cycle = (S.time % 1.1) / 1.1;
    const flash = cycle < 0.14 ? Math.sin((cycle / 0.14) * Math.PI) : 0;
    const sxz = 1 + 0.18 * flash;
    const sy = 1 + 0.70 * flash;
    for (let i = 0; i < beacons.length; i++) {
      beacons[i].scale.set(sxz, sy, sxz);
    }
  }

  return { group, update, anchors };
}
