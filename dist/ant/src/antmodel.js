// antmodel.js - Formica rufa worker anatomy, SDF-sculpted + lathed.
import * as THREE from 'three';
import { meshSDF } from './mesher.js';
import { litMaterial } from './light.js';
import { TRIPLANAR_GLSL } from './textures.js';
import { rng } from './core.js';

// ---------- small SDF helpers ----------
const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x, smooth01 = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
let LOD = 1; // coarser cells for ants farther away
const smin = (a, b, k) => { const h = Math.max(0, Math.min(1, 0.5 + 0.5 * (b - a) / k)); return b + (a - b) * h - k * h * (1 - h); };
const smax = (a, b, k) => -smin(-a, -b, k);
const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);

function sdSphere(px, py, pz, cx, cy, cz, r) { return len3(px - cx, py - cy, pz - cz) - r; }
function sdEllipsoid(px, py, pz, cx, cy, cz, rx, ry, rz) {
  const x = (px - cx) / rx, y = (py - cy) / ry, z = (pz - cz) / rz;
  const k0 = len3(x, y, z), k1 = len3(x / rx, y / ry, z / rz);
  return k0 * (k0 - 1) / (k1 || 1e-9);
}
// tapered capsule along segment a->b, radius ra->rb
function sdCapsule(px, py, pz, ax, ay, az, bx, by, bz, ra, rb) {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz || 1e-9)));
  const dx = pax - bax * h, dy = pay - bay * h, dz = paz - baz * h;
  return len3(dx, dy, dz) - (ra + (rb - ra) * h);
}
// box (rounded)
function sdBox(px, py, pz, cx, cy, cz, hx, hy, hz, r) {
  const x = Math.abs(px - cx) - hx + r, y = Math.abs(py - cy) - hy + r, z = Math.abs(pz - cz) - hz + r;
  const mx = Math.max(x, 0), my = Math.max(y, 0), mz = Math.max(z, 0);
  return len3(mx, my, mz) + Math.min(Math.max(x, y, z), 0) - r;
}
// torus in plane; axis = 'y' means ring lies in XZ
function sdTorus(px, py, pz, cx, cy, cz, R, r, axis) {
  let q0, q1;
  if (axis === 'y') { q0 = len3(px - cx, 0, pz - cz) - R; q1 = py - cy; }
  else if (axis === 'x') { q0 = len3(0, py - cy, pz - cz) - R; q1 = px - cx; }
  else { q0 = len3(px - cx, py - cy, 0) - R; q1 = pz - cz; }
  return len3(q0, q1, 0) - r;
}

// ---------- geometry -> BufferGeometry with mask ----------
function toBufferGeometry(pos, nrm, mask, uv, index) {
  const g = new THREE.BufferGeometry(); g.setIndex(new THREE.BufferAttribute(index, 1));
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  if (mask) g.setAttribute('mask', new THREE.BufferAttribute(mask, 4));
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// Build mask array from SDF sample: x blackness, y hairiness, z translucency, w cavity AO.
function buildMask(pos, n, fn) {
  const m = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const r = fn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], i);
    m[i * 4] = r[0]; m[i * 4 + 1] = r[1]; m[i * 4 + 2] = r[2]; m[i * 4 + 3] = r[3];
  }
  return m;
}

// ---------- HEAD ----------
function headSDF(x, y, z) {
  // trapezoid/heart: wider behind (z near 0), narrow at mouth (z ~ -2.2)
  // base ellipsoid
  let d = sdEllipsoid(x, y, z, 0, -0.05, -1.1, 0.98, 0.62, 1.1);
  // taper front: squash x at the front
  const front = Math.max(0, (-z - 1.1) / 1.1);
  d = smax(d, sdBox(x, y, z, 0, -0.05, -1.1, 1.0 - front * 0.35, 0.62, 1.1, 0.2), 0.15);
  // flatten top slightly
  d = smax(d, y - 0.52, 0.12);
  // bulging cheeks (lateral)
  d = smin(d, sdEllipsoid(x, y, z, 0.72, -0.15, -1.15, 0.35, 0.42, 0.62), 0.15);
  d = smin(d, sdEllipsoid(x, y, z, -0.72, -0.15, -1.15, 0.35, 0.42, 0.62), 0.15);
  // clypeus plate (front, above mandibles)
  d = smin(d, sdEllipsoid(x, y, z, 0, -0.05, -2.05, 0.42, 0.28, 0.28), 0.12);
  // central keel on clypeus
  d = smin(d, sdBox(x, y, z, 0, -0.05, -2.18, 0.06, 0.16, 0.1, 0.03), 0.05);
  // frontal carinae ridges (beside antenna sockets)
  d = smin(d, sdCapsule(x, y, z, 0.32, 0.28, -1.55, 0.5, 0.35, -1.1, 0.05, 0.04), 0.06);
  d = smin(d, sdCapsule(x, y, z, -0.32, 0.28, -1.55, -0.5, 0.35, -1.1, 0.05, 0.04), 0.06);
  // sunken antenna sockets
  d = smax(d, -(sdSphere(x, y, z, 0.42, 0.12, -1.75, 0.16) + 0.05), 0.06);
  d = smax(d, -(sdSphere(x, y, z, -0.42, 0.12, -1.75, 0.16) + 0.05), 0.06);
  // eye sockets (slight recess so eyes sit in)
  d = smax(d, -(sdEllipsoid(x, y, z, 0.84, 0.22, -0.98, 0.27, 0.35, 0.25) + 0.06), 0.08);
  d = smax(d, -(sdEllipsoid(x, y, z, -0.84, 0.22, -0.98, 0.27, 0.35, 0.25) + 0.06), 0.08);
  // mouth recess underside
  d = smax(d, -(sdBox(x, y, z, 0, -0.55, -1.9, 0.45, 0.2, 0.4, 0.05) + 0.05), 0.08);
  // ocelli (3 tiny bumps on forehead)
  d = smin(d, sdSphere(x, y, z, 0, 0.5, -1.4, 0.05), 0.02);
  d = smin(d, sdSphere(x, y, z, 0.16, 0.48, -1.45, 0.04), 0.02);
  d = smin(d, sdSphere(x, y, z, -0.16, 0.48, -1.45, 0.04), 0.02);
  // back edge slightly concave
  d = smax(d, -(sdBox(x, y, z, 0, 0, -0.05, 0.6, 0.6, 0.08, 0.05) + 0.1), 0.1);
  return d;
}

function buildHead() {
  const cell = 0.06 * LOD;
  const g = meshSDF(headSDF, [-1.3, -0.9, -2.5], [1.3, 0.9, 0.2], cell, { blockSize: 8, lipschitz: 1.3, project: true });
  const mask = buildMask(g.position, g.position.length / 3, (x, y, z) => {
    // black-brown top & back, red-brown cheeks
    const top = Math.max(0, Math.min(1, (y + 0.1) / 0.5));
    const back = Math.max(0, Math.min(1, (z + 0.6) / 1.2));
    const black = top * 0.6 + back * 0.5;
    // cavity ao: deeper (more negative sdf) darker
    const d = headSDF(x, y, z);
    const ao = Math.max(0.35, Math.min(1, 1 + d * 1.2));
    const hair = 0.15 + 0.35 * Math.max(0, 1 - Math.abs(y) * 1.2);
    return [Math.min(1, black), hair, 0.05, ao];
  });
  // uv: spherical
  const uv = sphericalUV(g.position);
  return toBufferGeometry(g.position, g.normal, mask, uv, g.index);
}

function sphericalUV(pos) {
  const n = pos.length / 3;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    uv[i * 2] = 0.5 + Math.atan2(x, -z) / (2 * Math.PI);
    uv[i * 2 + 1] = 0.5 + Math.asin(Math.max(-1, Math.min(1, y / (len3(x, y, z) || 1)))) / Math.PI;
  }
  return uv;
}

// ---------- EYE (both eyes, one geometry) ----------
function buildEye() {
  // oval dome on each side; SDF
  const f = (x, y, z) => {
    let d = sdEllipsoid(x, y, z, 0.84, 0.22, -0.98, 0.27, 0.35, 0.25);
    d = smin(d, sdEllipsoid(x, y, z, -0.84, 0.22, -0.98, 0.27, 0.35, 0.25), 0.02);
    return d;
  };
  const g = meshSDF(f, [-1.3, -0.2, -1.4], [1.3, 0.8, -0.6], 0.04 * LOD, { project: true });
  const mask = buildMask(g.position, g.position.length / 3, () => [0.95, 0, 0.2, 1]);
  return toBufferGeometry(g.position, g.normal, mask, sphericalUV(g.position), g.index);
}

// ---------- MANDIBLE (right; hinge at origin; reaches -Z, curves to -X) ----------
const MTEETH = 8;
function mandibleSDF(x, y, z) {
  const t = clamp01(-z / 1.9), out = 0.06 + 0.24 * Math.sin(Math.min(1, t * 1.02) * 2.4) - 0.62 * t * t * t, w = 0.15 + 0.27 * smooth01(0.12, 0.62, t) * (1 - smooth01(0.72, 1, t) * 0.72); // outer edge and width of the blade
  const cx = out - w, thick = 0.15 - 0.085 * t; let d = Math.hypot(Math.max(Math.abs(x - cx) - w + 0.05, 0), Math.max(Math.abs(y + 0.05 * t) - thick * (1 - 0.55 * clamp01((out - x) / (2 * w))) + 0.045, 0)) - 0.05; d = smax(d, z - 0.1, 0.08); d = smax(d, -z - 1.93, 0.05);
  for (let i = 0; i < MTEETH; i++) { const q = i / (MTEETH - 1), tz = -0.86 - q * 1.02, tt = clamp01(-tz / 1.9), o = 0.06 + 0.24 * Math.sin(Math.min(1, tt * 1.02) * 2.4) - 0.62 * tt * tt * tt, ww = 0.15 + 0.27 * smooth01(0.12, 0.62, tt) * (1 - smooth01(0.72, 1, tt) * 0.72), ex = o - 2 * ww, l = i === MTEETH - 1 ? 0.24 : 0.12 + 0.05 * (i % 2); d = smin(d, sdCapsule(x, y, z, ex + 0.05, -0.05 * tt, tz, ex - l, -0.05 * tt - 0.01, tz - 0.06, 0.062, 0.012), 0.03); }
  d = smax(d, -(sdCapsule(x, y, z, out - 0.12, 0.13, -0.25, out - 0.14, 0.1, -1.2, 0.012, 0.01)), 0.05); return smin(d, sdSphere(x, y, z, 0, 0, 0, 0.2), 0.1);
}
function buildMandible() {
  const g = meshSDF(mandibleSDF, [-0.8, -0.4, -2.1], [0.4, 0.3, 0.2], 0.04 * Math.min(LOD, 1.9), { project: true });
  const mask = buildMask(g.position, g.position.length / 3, (x, y, z) => {
    const zt = Math.max(0, Math.min(1, (-z - 0.5) / 1.5)); // more translucent at tip
    const d = mandibleSDF(x, y, z);
    const ao = Math.max(0.4, Math.min(1, 1 + d * 1.5));
    const t = clamp01(-z / 1.9), out = 0.06 + 0.24 * Math.sin(Math.min(1, t * 1.02) * 2.4) - 0.62 * t * t * t, w = 0.15 + 0.27 * smooth01(0.12, 0.62, t) * (1 - smooth01(0.72, 1, t) * 0.72), k = smooth01(0.30, -0.04, x - (out - 2 * w)) * smooth01(0.4, 0.5, t); return [Math.max(0.12 + 0.35 * smooth01(0.75, 1, t), 0.97 * k), 0.1, (0.2 + 0.3 * zt) * (1 - k), ao * (1 - 0.25 * k)];
  });
  return toBufferGeometry(g.position, g.normal, mask, sphericalUV(g.position), g.index);
}

// ---------- THORAX ----------
function thoraxSDF(x, y, z) {
  // domed pronotum (front, z<0), mesonotum (mid), propodeum (rear, z>0)
  let d = sdEllipsoid(x, y, z, 0, 0.1, -0.55, 0.62, 0.5, 0.6); // pronotum
  d = smin(d, sdEllipsoid(x, y, z, 0, 0.12, 0.2, 0.55, 0.48, 0.6), 0.2); // mesonotum
  d = smin(d, sdEllipsoid(x, y, z, 0, 0.05, 0.85, 0.5, 0.42, 0.5), 0.2); // propodeum
  // neck collar (front)
  d = smin(d, sdTorus(x, y, z, 0, 0.1, -1.05, 0.35, 0.08, 'z'), 0.1);
  // deep metanotal groove at z=0.35 (dorsal notch)
  d = smax(d, -(sdBox(x, y, z, 0, 0.55, 0.35, 0.4, 0.15, 0.06, 0.02) + 0.05), 0.06);
  // side plates with sutures (thin engraved grooves)
  d = smax(d, -(sdBox(x, y, z, 0.55, 0.0, 0.1, 0.04, 0.4, 0.7, 0.02) + 0.03), 0.03);
  d = smax(d, -(sdBox(x, y, z, -0.55, 0.0, 0.1, 0.04, 0.4, 0.7, 0.02) + 0.03), 0.03);
  // coxa sockets (3 pairs)
  const cox = [[0.5, -0.25, -0.5], [0.55, -0.3, 0.1], [0.5, -0.3, 0.6]];
  for (const c of cox) {
    d = smax(d, -(sdSphere(x, y, z, c[0], c[1], c[2], 0.18) + 0.05), 0.06);
    d = smax(d, -(sdSphere(x, y, z, -c[0], c[1], c[2], 0.18) + 0.05), 0.06);
  }
  // spiracle dimples (small pairs on sides)
  d = smax(d, -(sdSphere(x, y, z, 0.5, 0.15, 0.0, 0.05) + 0.02), 0.03);
  d = smax(d, -(sdSphere(x, y, z, -0.5, 0.15, 0.0, 0.05) + 0.02), 0.03);
  // flatten bottom a bit
  d = smax(d, -(y + 0.35), 0.1);
  return d;
}

function buildThorax() {
  const g = meshSDF(thoraxSDF, [-0.9, -0.5, -1.3], [0.9, 0.7, 1.4], 0.06 * LOD, { project: true });
  const mask = buildMask(g.position, g.position.length / 3, (x, y, z) => {
    const top = Math.max(0, Math.min(1, (y + 0.1) / 0.5));
    const black = 0.3 + 0.4 * top;
    const d = thoraxSDF(x, y, z);
    const ao = Math.max(0.4, Math.min(1, 1 + d * 1.1));
    return [Math.min(1, black), 0.25, 0.08, ao];
  });
  return toBufferGeometry(g.position, g.normal, mask, sphericalUV(g.position), g.index);
}

// ---------- PETIOLE ----------
function petioleSDF(x, y, z) {
  // narrow stalk + upright thin scale
  let d = sdCapsule(x, y, z, 0, 0, -0.3, 0, 0, 0.3, 0.18, 0.18);
  // upright scale (thin plate)
  d = smin(d, sdBox(x, y, z, 0, 0.25, 0.0, 0.08, 0.35, 0.22, 0.04), 0.08);
  // flatten front/back of scale
  d = smax(d, -(sdBox(x, y, z, 0, 0.25, 0.0, 0.2, 0.4, 0.1, 0.05) + 0.05), 0.05);
  return d;
}
function buildPetiole() {
  const g = meshSDF(petioleSDF, [-0.3, -0.3, -0.4], [0.3, 0.7, 0.4], 0.04 * LOD, { project: true });
  const mask = buildMask(g.position, g.position.length / 3, (x, y, z) => {
    const d = petioleSDF(x, y, z);
    return [0.3, 0.2, 0.1, Math.max(0.4, Math.min(1, 1 + d * 1.2))];
  });
  return toBufferGeometry(g.position, g.normal, mask, sphericalUV(g.position), g.index);
}

// ---------- GASTER ----------
const gplate = (z) => { const q = (z + 0.18) / 0.78, i = Math.floor(q); return [i, q - i]; };
function gasterSDF(x, y, z) {
  // egg, wide in front, pointed behind; every plate swells backwards and ends in a step
  const t = clamp01((z - 0.1) / 3.7), r = 1 - 0.36 * smooth01(0.45, 1, t); let d = sdEllipsoid(x, y + 0.05 * z * 0.2, z, 0, 0, 1.92, 1.24 * r, 1.13 * r, 1.92);
  const [i, q] = gplate(z); if (i >= 0 && i < 5) d -= 0.075 * (q * q - 0.45) * smooth01(0, 0.06, 1 - q) - 0.02;
  return smin(d, sdCapsule(x, y, z, 0, -0.02, 3.5, 0, -0.06, 3.92, 0.17, 0.06), 0.1);
}
function buildGaster() {
  const g = meshSDF(gasterSDF, [-1.5, -1.3, -0.3], [1.5, 1.4, 4.2], 0.065 * LOD, { project: true });
  const mask = buildMask(g.position, g.position.length / 3, (x, y, z) => { const [i, q] = gplate(z), edge = i > 0 && i < 5 ? 1 - smooth01(0.02, 0.13, q) : 0; return [0.92 - 0.5 * edge, 0.45, 0.25 * edge, 1 - 0.5 * edge]; });
  return toBufferGeometry(g.position, g.normal, mask, sphericalUV(g.position), g.index);
}

// ---------- lathe builder for legs/antennae ----------
// profile: array of {y, r, ox, oz, m:[x,y,z,w]}; rings interpolated linearly.
export function lathe(profile, radial) {
  const n = profile.length, P = profile.map((p) => [p.ox || 0, p.y, p.oz || 0, p.r]), pos = [], nor = [], mask = [], uv = [], idx = [];
  for (let i = 0; i < n; i++) {
    const p = P[i], a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], dy = b[1] - a[1] || 1e-6, slope = -(b[3] - a[3]) / dy, bx = -(b[0] - a[0]) / dy, bz = -(b[2] - a[2]) / dy, m = profile[i].m || [0.3, 0.2, 0.1, 1];
    for (let j = 0; j <= radial; j++) { const w = j / radial * 6.283185307, c = Math.cos(w), q = Math.sin(w), ny = slope + bx * c + bz * q, l = Math.hypot(1, ny); pos.push(p[0] + c * p[3], p[1], p[2] + q * p[3]); nor.push(c / l, ny / l, q / l); mask.push(...m); uv.push(j / radial, i / (n - 1)); }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, c = a + radial + 1; idx.push(a, c, a + 1, a + 1, c, c + 1); }
  // closed ends
  for (const [i, d] of [[0, -1], [n - 1, 1]]) { const o = pos.length / 3, p = P[i], m = profile[i].m || [0.3, 0.2, 0.1, 1]; pos.push(p[0], p[1] + d * p[3] * 0.12, p[2]); nor.push(0, d, 0); mask.push(...m); uv.push(0.5, i ? 1 : 0); for (let j = 0; j <= radial; j++) { const w = j / radial * 6.283185307; pos.push(p[0] + Math.cos(w) * p[3], p[1], p[2] + Math.sin(w) * p[3]); nor.push(Math.cos(w) * 0.5, d * 0.87, Math.sin(w) * 0.5); mask.push(...m); uv.push(j / radial, i ? 1 : 0); } for (let j = 0; j < radial; j++) d > 0 ? idx.push(o, o + j + 2, o + j + 1) : idx.push(o, o + j + 1, o + j + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('mask', new THREE.Float32BufferAttribute(mask, 4)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
}

// limb parts, unit length along Y; m = blackness, hairiness, translucency, cavity
const row = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n)), sides = () => LOD > 3 ? 5 : LOD > 1.4 ? 8 : 14, dense = (n) => LOD > 3 ? Math.ceil(n / 5) : LOD > 1.4 ? Math.ceil(n / 2.4) : Math.ceil(n * 0.75);
function join(list) { // merge small geometries
  const g = new THREE.BufferGeometry(), at = { position: 3, normal: 3, mask: 4, uv: 2 }; let o = 0; const idx = []; for (const x of list) { for (const i of x.index.array) idx.push(i + o); o += x.attributes.position.count; }
  for (const k in at) { const l = list.map((x) => x.attributes[k].array), out = new Float32Array(l.reduce((q, x) => q + x.length, 0)); let p = 0; for (const x of l) { out.set(x, p); p += x.length; } g.setAttribute(k, new THREE.BufferAttribute(out, at[k])); } g.setIndex(idx); return g;
}
// a curved thorn: from p, direction d, bending towards e; y is squeezed because the part is stretched later
function thorn(p, d, e, len, r, sy, m) { const N = 7, S = 6, pos = [], nor = [], mask = [], uv = [], idx = []; for (let i = 0; i <= N; i++) { const t = i / N, c = [0, 1, 2].map((k) => p[k] + (d[k] * t + e[k] * t * t) * len * (k === 1 ? sy : 1)), w = r * (1 - t) ** 0.8 + 0.001, T = [0, 1, 2].map((k) => d[k] + 2 * e[k] * t), l = Math.hypot(...T), a = Math.abs(T[1] / l) > 0.8 ? [1, 0, 0] : [0, 1, 0]; let u = [T[1] * a[2] - T[2] * a[1], T[2] * a[0] - T[0] * a[2], T[0] * a[1] - T[1] * a[0]]; const ul = Math.hypot(...u); u = u.map((x) => x / ul); const v = [T[1] * u[2] - T[2] * u[1], T[2] * u[0] - T[0] * u[2], T[0] * u[1] - T[1] * u[0]].map((x) => x / l); for (let j = 0; j <= S; j++) { const h = j / S * 6.2832, q = [0, 1, 2].map((k) => u[k] * Math.cos(h) + v[k] * Math.sin(h)); pos.push(c[0] + q[0] * w, c[1] + q[1] * w * sy, c[2] + q[2] * w); nor.push(...q); mask.push(...m); uv.push(j / S, t); if (i < N && j < S) { const z = i * (S + 1) + j; idx.push(z, z + 1, z + S + 1, z + 1, z + S + 2, z + S + 1); } } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('mask', new THREE.Float32BufferAttribute(mask, 4)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g; }
const buildCoxa = () => lathe(row(dense(12), (t) => ({ y: t, r: 0.25 * Math.pow(Math.sin(Math.PI * (0.14 + 0.72 * t)), 0.7) * (1 - 0.28 * t), m: [0.25, 0.25, 0.1, 0.6 + 0.4 * Math.sin(Math.PI * t)] })), sides());
const buildFemur = () => lathe(row(dense(26), (t) => ({ y: t, r: (0.095 + 0.105 * Math.sin(Math.PI * Math.pow(t, 0.72)) ** 1.2 + 0.035 * smooth01(0.86, 0.96, t)) * (t < 0.04 ? 0.7 : 1), ox: 0.05 * Math.sin(Math.PI * t), m: [0.42 - 0.22 * smooth01(0.7, 1, t) - 0.15 * smooth01(0.2, 0, t), 0.25, 0.1, 0.62 + 0.38 * smooth01(0, 0.1, t) * smooth01(1, 0.93, t)] })), sides());
const buildTibia = () => join([lathe(row(dense(22), (t) => ({ y: t, r: (0.075 + 0.045 * smooth01(0.02, 0.4, t) + 0.02 * smooth01(0.6, 1, t)) * (t > 0.97 ? 0.8 : 1), m: [0.32, 0.3, 0.14, 0.6 + 0.4 * smooth01(0, 0.08, t) * smooth01(1, 0.94, t)] })), sides()), thorn([0.05, 0.965, 0.07], [0.25, 0.9, 0.55], [-0.1, 0.1, -0.35], 0.34, 0.028, 0.33, [0.1, 0, 0.4, 1]), thorn([-0.05, 0.965, 0.07], [-0.25, 0.9, 0.55], [0.1, 0.1, -0.35], 0.28, 0.024, 0.33, [0.1, 0, 0.4, 1])]);
const TARSUS = [0, 0.44, 0.60, 0.72, 0.81, 0.95];
const buildTarsus = () => join([lathe(TARSUS.slice(0, 5).flatMap((a, i) => { const b = TARSUS[i + 1], n = LOD > 3 ? 1 : LOD > 1.4 ? 2 : 5, w = 0.066 - 0.004 * i; return row(n, (t) => ({ y: a + (b - a) * (0.02 + 0.96 * t), r: w * (t === 0 ? 0.55 : t === 1 ? 0.7 : 0.78 + 0.32 * t), m: [0.22, 0.4, 0.2, t === 0 || t === 1 ? 0.5 : 1] })); }), LOD > 3 ? 4 : LOD > 1.4 ? 6 : 11), ...[1, -1].map((g) => thorn([0.022 * g, 0.94, 0], [0.62 * g, 0.62, 0.25], [-0.05 * g, 0.42, -0.55], 0.19, 0.023, 0.67, [0.35, 0, 0.35, 1])), thorn([0, 0.93, 0], [0, 1, -0.1], [0, 0, 0], 0.075, 0.035, 0.67, [0, 0, 0.6, 1])]);
const buildScape = () => lathe(row(dense(26), (t) => ({ y: t, r: t < 0.05 ? 0.115 * Math.sqrt(Math.max(0.1, 1 - (1 - t / 0.05) ** 2)) : 0.066 + 0.042 * smooth01(0.06, 0.95, t) + 0.012 * smooth01(0.92, 0.98, t), oz: -0.05 * Math.sin(Math.PI * t), m: [0.2 + 0.25 * t, 0.3, 0.12, 0.75 + 0.25 * smooth01(0, 0.1, t)] })), sides());
const buildFuniculus = () => lathe(Array.from({ length: 11 }, (_, i) => row(LOD > 3 ? 1 : LOD > 1.4 ? 2 : 5, (t) => ({ y: (i + 0.03 + 0.94 * t) / 11, r: (0.066 + 0.036 * smooth01(0, 8, i)) * (t === 0 ? 0.6 : 0.72 + 0.33 * Math.sin(Math.PI * Math.min(0.92, 0.15 + 0.8 * t))) * (i === 10 ? 1 - 0.7 * t ** 3 : 1), m: [0.45 + 0.03 * i, 0.9, 0.3, t === 0 ? 0.45 : 1] }))).flat(), LOD > 3 ? 4 : LOD > 1.4 ? 6 : 11);

// ---------- hairs: thin three-sided spikes, spread by area and hairiness, leaning towards the tail ----------
export function buildHairs(geometry, count, seed, minLen, maxLen, rad = 0.011, lean = 0.55) {
  const P = geometry.attributes.position.array, M = geometry.attributes.mask.array, I = geometry.index.array, nt = I.length / 3, cum = new Float32Array(nt), R = rng(seed); let total = 0;
  const cr = (i) => { const a = I[i * 3] * 3, b = I[i * 3 + 1] * 3, c = I[i * 3 + 2] * 3, u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]; return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; };
  for (let i = 0; i < nt; i++) cum[i] = total += len3(...cr(i)) * Math.max(0, M[I[i * 3] * 4 + 1] - 0.08);
  const pos = new Float32Array(count * 27), nor = new Float32Array(count * 27), mask = new Float32Array(count * 36), uv = new Float32Array(count * 18);
  for (let h = 0; h < count; h++) {
    const q = R() * total; let lo = 0, hi = nt - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < q) lo = m + 1; else hi = m; }
    let u = R(), v = R(); if (u + v > 1) { u = 1 - u; v = 1 - v; } const a = I[lo * 3] * 3, b = I[lo * 3 + 1] * 3, c = I[lo * 3 + 2] * 3, p = [0, 1, 2].map((k) => P[a + k] * (1 - u - v) + P[b + k] * u + P[c + k] * v), n = cr(lo), nl = len3(...n) || 1; n[0] /= nl; n[1] /= nl; n[2] /= nl;
    const l = minLen + (maxLen - minLen) * R(), d = [n[0] + (R() - 0.5) * 0.5, n[1] + (R() - 0.5) * 0.5, n[2] + lean + (R() - 0.5) * 0.4], dl = len3(...d); const e1 = Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [0, -n[2], n[1]], el = len3(...e1) || 1; e1[0] /= el; e1[1] /= el; e1[2] /= el; const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
    const ring = [0, 1, 2].map((j) => { const w = j * 2.0944, x = Math.cos(w) * rad, y = Math.sin(w) * rad; return [p[0] + e1[0] * x + e2[0] * y, p[1] + e1[1] * x + e2[1] * y, p[2] + e1[2] * x + e2[2] * y]; }), tip = [0, 1, 2].map((k) => p[k] + d[k] / dl * l);
    for (let j = 0; j < 3; j++) { const t = [ring[j], ring[(j + 1) % 3], tip], w = (j + 0.5) * 2.0944, nn = [0, 1, 2].map((k) => e1[k] * Math.cos(w) + e2[k] * Math.sin(w)); for (let k = 0; k < 3; k++) { const o = h * 9 + j * 3 + k; pos.set(t[k], o * 3); nor.set(nn, o * 3); mask.set([0.1, 0, 1, 1], o * 4); uv.set([j / 3, k === 2 ? 1 : 0], o * 2); } }
  }
  const g = toBufferGeometry(pos, nor, mask, uv, new Uint32Array(count * 9).map((_, i) => i)); return g;
}
export function hairMaterial(tint = true) { // pale golden bristles that light up against the sun
  return litMaterial({ name: 'bristle', tint, fragment: `s.albedo = vec3(0.21, 0.125, 0.055); s.rough = 0.4; s.spec = 0.045; s.trans = vec3(0.38, 0.23, 0.095); s.wrap = 0.5;` });
}

// ---------- material ----------
const CHITIN_TILE = 1.6;

export function antMaterial(T, extra = {}) {
  const isEye = !!extra.eye;
  const firstPerson = !!extra.firstPerson;
  const instanced = !firstPerson;
  const uniforms = Object.assign({}, extra.uniforms || {});

  const vertexDecl = `in vec4 mask; out vec4 vMask; out vec3 vObj, vON;`, vertex = `vMask = mask; vObj = position; vON = normal;`;
  Object.assign(uniforms, { tChi: { value: T.chitin.map }, tChiN: { value: T.chitin.nrm } });
  const fragmentDecl = `in vec4 vMask; in vec3 vObj, vON; uniform sampler2D tChi, tChiN;\n${TRIPLANAR_GLSL}\nvec3 hexN(vec2 p, out float e){ p.x *= 1.1547; p.y += 0.5*p.x; vec2 i = floor(p), f = fract(p); float v = mod(i.x + i.y, 3.0); vec2 c = v < 0.5 ? vec2(0.0) : v < 1.5 ? vec2(1.0) : (f.x > f.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0)); vec2 d = f - c; e = length(d); return vec3(d, 0.0); }`;
  const fragment = isEye ? `
    float e; vec2 h = vUv*vec2(210.0, 105.0); vec3 hn = hexN(h, e); float k = sat(1.0 - fwidth(h.y)*1.1);
    s.albedo = vec3(0.012, 0.008, 0.006); s.rough = mix(0.32, 0.16, k); s.clear = 0.7; s.normal = normalize(Ng + (dFdx(vWorld)*hn.x + dFdy(vWorld)*hn.y)*0.0 + k*0.35*(vec3(hn.x, hn.y, -hn.x)*0.8));
  ` : `
    vec3 al, wn; float h, ro, cav; triplanar(tChi, tChiN, vObj, normalize(vON), ${CHITIN_TILE.toFixed(1)}, al, h, wn, ro, cav);
    vec3 base = mix(${firstPerson ? 'vec3(0.082, 0.027, 0.0125)' : 'vec3(0.142, 0.037, 0.0145)'}, vec3(0.0135, 0.0088, 0.0072), sat(vMask.x)) ${instanced ? '* vTint' : ''};
    s.albedo = base*mix(0.75, 1.3, h); s.normal = normalize(Ng + (wn - normalize(vON))*0.55); s.rough = clamp(0.30 + 0.28*(ro - 0.4) + 0.10*(1.0 - vMask.x), 0.2, 0.65);
    s.spec = 0.045; s.clear = ${firstPerson ? '0.12' : '0.20'}; s.ao = vMask.w*mix(0.7, 1.0, cav); s.trans = vec3(0.22, 0.06, 0.016)*vMask.z*0.5; s.sheen = vMask.y*1.1; s.wrap = 0.08;
  `;

  const mat = litMaterial({
    name: isEye ? 'antEye' : (firstPerson ? 'antFirstPerson' : 'antChitin'),
    uniforms,
    defines: {},
    side: THREE.FrontSide,
    transparent: false,
    depthWrite: true,
    vertexDecl, vertex, fragmentDecl, fragment, tint: instanced,
  });
  return mat;
}

// ---------- public ----------
export function buildAntGeometry(lod = 1) {
  LOD = lod; const all = {
    head: buildHead(),
    thorax: buildThorax(),
    petiole: buildPetiole(),
    gaster: buildGaster(),
    mandible: buildMandible(),
    femur: buildFemur(),
    tibia: buildTibia(),
    tarsus: buildTarsus(),
    scape: buildScape(),
    funiculus: buildFuniculus(),
    eye: buildEye(),
    coxa: buildCoxa(),
  }; LOD = 1; return all;
}
