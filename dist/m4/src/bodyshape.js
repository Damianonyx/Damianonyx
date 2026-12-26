import * as THREE from 'three';
import { pchip, clamp, lerp, smooth } from './geo.js';

// ---------------------------------------------------------------------------
// Mathematical body surface, right half only (z >= 0); callers mirror.
// Pure functions / lookup tables — no meshes, no materials, no clock, no rng.
// ---------------------------------------------------------------------------

export const XF = 1.45;
export const XR = -1.55;
export const U_NOSE = XF + 1.38;   // 2.83
export const U_TAIL = XR - 1.50;   // -3.05

export const ARCH = {
  front: { x: 1.4285, y: 0.345, r: 0.385 },
  rear:  { x: -1.4285, y: 0.347, r: 0.388 },
};

const JXS = [0, 1, 2, 3, 4, 5, 6, 7];
const NU = 600;                          // fine u-grid samples (cache)
const DU = (U_NOSE - U_TAIL) / (NU - 1);
const INV_DU = 1 / DU;
const EPS = 1e-3;
const GH_X0 = -1.87, GH_X1 = 0.86;       // greenhouse x range

// pchip is fed ascending nodes only (tables below are authored descending).
function mk(xs, ys) {
  if (xs[0] > xs[xs.length - 1]) return pchip(xs.slice().reverse(), ys.slice().reverse());
  return pchip(xs, ys);
}

// --- section tables over the u stations US (descending) -------------------
const US = [2.83, 2.45, 2.10, 1.85, 1.43, 1.00, 0.50, 0.00, -0.50, -1.00, -1.43, -1.85, -2.35, -3.05];
const YROWS = [
  [0.150, 0.150, 0.155, 0.165, 0.175, 0.175, 0.175, 0.175, 0.175, 0.180, 0.190, 0.205, 0.230, 0.240],
  [0.235, 0.235, 0.240, 0.250, 0.260, 0.260, 0.260, 0.260, 0.260, 0.265, 0.275, 0.290, 0.310, 0.320],
  [0.400, 0.400, 0.405, 0.410, 0.420, 0.420, 0.420, 0.420, 0.425, 0.430, 0.435, 0.445, 0.450, 0.455],
  [0.540, 0.540, 0.550, 0.570, 0.600, 0.610, 0.615, 0.620, 0.625, 0.635, 0.640, 0.640, 0.620, 0.620],
  [0.690, 0.700, 0.725, 0.755, 0.790, 0.800, 0.805, 0.810, 0.818, 0.828, 0.835, 0.835, 0.820, 0.810],
  [0.730, 0.742, 0.765, 0.795, 0.832, 0.842, 0.848, 0.853, 0.862, 0.872, 0.880, 0.880, 0.880, 0.880],
  [0.755, 0.775, 0.800, 0.840, 0.890, 0.908, 0.915, 0.922, 0.935, 0.950, 0.965, 0.985, 1.000, 1.005],
  [0.765, 0.790, 0.818, 0.862, 0.915, 0.942, 0.950, 0.957, 0.968, 0.985, 1.005, 1.030, 1.045, 1.050],
];
const DROWS = [
  [0.055, 0.050, 0.045, 0.050, 0.055, 0.060, 0.060, 0.060, 0.060, 0.058, 0.055, 0.050, 0.040, 0.040],
  [0.020, 0.018, 0.016, 0.020, 0.025, 0.030, 0.030, 0.030, 0.030, 0.028, 0.025, 0.022, 0.018, 0.018],
  [0.006, 0.005, 0.005, 0.008, 0.010, 0.014, 0.014, 0.014, 0.014, 0.012, 0.010, 0.008, 0.005, 0.005],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0.016, 0.014, 0.012, 0.012, 0.006, 0.004, 0.004, 0.004, 0.004, 0.003, 0.002, 0.006, 0.008, 0.010],
  [0.050, 0.048, 0.045, 0.040, 0.028, 0.022, 0.020, 0.020, 0.020, 0.019, 0.018, 0.025, 0.025, 0.030],
  [0.135, 0.132, 0.130, 0.130, 0.110, 0.072, 0.062, 0.062, 0.062, 0.066, 0.075, 0.110, 0.075, 0.080],
  [0.240, 0.235, 0.230, 0.270, 0.245, 0.115, 0.098, 0.098, 0.098, 0.112, 0.160, 0.235, 0.145, 0.150],
];
const NOSE_X = [2.215, 2.262, 2.290, 2.294, 2.262, 2.235, 2.205, 2.175];
const TAIL_X = [-2.360, -2.420, -2.475, -2.500, -2.470, -2.445, -2.425, -2.405];

// --- cache: j-curves on a fine u grid, linear in u, pchip in v ------------
const usA = US.slice().reverse();
const Yfun = YROWS.map(r => pchip(usA, r.slice().reverse()));
const Dfun = DROWS.map(r => pchip(usA, r.slice().reverse()));
const uGrid = new Float64Array(NU);
const Yv = new Array(NU);
const Dv = new Array(NU);
for (let i = 0; i < NU; i++) {
  const u = U_TAIL + i * DU;
  uGrid[i] = u;
  const yr = new Array(8), dr = new Array(8);
  for (let j = 0; j < 8; j++) { yr[j] = Yfun[j](u); dr[j] = Dfun[j](u); }
  Yv[i] = pchip(JXS, yr);
  Dv[i] = pchip(JXS, dr);
}

// --- scalar interpolants --------------------------------------------------
const W0fun   = mk([1.45, 1.00, 0.50, 0.00, -0.50, -1.00, -1.55], [0.898, 0.893, 0.888, 0.886, 0.889, 0.900, 0.912]);
const noseXfun = mk(JXS, NOSE_X);
const tailXfun = mk(JXS, TAIL_X);
const YcBfun  = mk([2.175, 2.12, 2.00, 1.80, 1.50, 1.20, 1.00, 0.85, 0.70], [0.766, 0.800, 0.838, 0.876, 0.919, 0.953, 0.973, 0.987, 0.998]);
const YcDfun  = mk([-1.80, -2.10, -2.33, -2.405], [1.066, 1.066, 1.066, 1.054]);
const yGfun   = mk([0.90, 0.80, 0.60, 0.40, 0.20, 0.06, -0.15, -0.35, -0.55, -0.75, -1.00, -1.20, -1.50, -1.75, -1.87],
                  [0.985, 1.000, 1.093, 1.186, 1.274, 1.329, 1.374, 1.391, 1.392, 1.381, 1.345, 1.294, 1.193, 1.104, 1.068]);
const railQfun = mk([0.86, 0.45, 0.10, -0.30, -1.00, -1.40, -1.87], [0.50, 0.555, 0.60, 0.61, 0.61, 0.56, 0.50]);
const W0F = W0fun(XF), W0R = W0fun(XR);

// --- corner plan curves: quarter superellipse parameterised by arc length --
function makeCorner(n, a, b) {
  const N = 400;
  const cx = new Float64Array(N), cz = new Float64Array(N), s = new Float64Array(N);
  let px = 0, pz = 0;
  for (let i = 0; i < N; i++) {
    const th = (i / (N - 1)) * (Math.PI / 2);
    const ux = Math.pow(Math.cos(th), 2 / n);
    const uz = Math.pow(Math.sin(th), 2 / n);
    cx[i] = ux; cz[i] = uz;
    const X = a * ux, Z = b * uz;
    if (i > 0) s[i] = s[i - 1] + Math.hypot(X - px, Z - pz);
    px = X; pz = Z;
  }
  const S = s[N - 1];
  // ascending normalised arc length: t = 0 at the side, t = 1 at the centreline
  const Ta = new Float64Array(N), Ca = new Float64Array(N), Za = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const k = N - 1 - i;
    Ta[k] = 1 - s[i] / S; Ca[k] = cx[i]; Za[k] = cz[i];
  }
  const CU = new Float64Array(N), ZU = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    const t = k / (N - 1);
    let lo = 0, hi = N - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Ta[m] <= t) lo = m; else hi = m; }
    const f = (t - Ta[lo]) / (Ta[hi] - Ta[lo] || 1);
    CU[k] = lerp(Ca[lo], Ca[hi], f);
    ZU[k] = lerp(Za[lo], Za[hi], f);
  }
  return { cx: CU, cz: ZU, N };
}
const frontTab = makeCorner(2.7, 0.845, 0.90);
const rearTab  = makeCorner(3.2, 0.95, 0.91);
const _ct = { cx: 0, cz: 0 };
function cornerAt(tab, t) {
  t = clamp(t, 0, 1);
  const f = t * (tab.N - 1);
  let i = Math.floor(f);
  if (i >= tab.N - 1) { _ct.cx = tab.cx[tab.N - 1]; _ct.cz = tab.cz[tab.N - 1]; return _ct; }
  const fr = f - i;
  _ct.cx = lerp(tab.cx[i], tab.cx[i + 1], fr);
  _ct.cz = lerp(tab.cz[i], tab.cz[i + 1], fr);
  return _ct;
}

// --- undisplaced lower skin ----------------------------------------------
function basePoint(u, v, target) {
  u = clamp(u, U_TAIL, U_NOSE);
  let f = (u - U_TAIL) * INV_DU; f = clamp(f, 0, NU - 1);
  let i = Math.floor(f); if (i > NU - 2) i = NU - 2; if (i < 0) i = 0;
  const fr = f - i;
  const y = lerp(Yv[i](v), Yv[i + 1](v), fr);
  const d = lerp(Dv[i](v), Dv[i + 1](v), fr);
  let x, z;
  if (u >= XR && u <= XF) {            // straight side
    x = u; z = W0fun(x) - d;
  } else if (u > XF) {                 // front corner
    const t = (u - XF) / 1.38;
    cornerAt(frontTab, t);
    x = XF + (noseXfun(v) - XF) * _ct.cx;
    z = (W0F - d) * _ct.cz;
  } else {                             // rear corner
    const t = (XR - u) / 1.50;
    cornerAt(rearTab, t);
    x = XR - (XR - tailXfun(v)) * _ct.cx;
    z = (W0R - d) * _ct.cz;
  }
  target.set(x, y, z);
}
function yuv(u, v) {                   // Y(u, v) alone (used by the shoulder crease)
  let f = (clamp(u, U_TAIL, U_NOSE) - U_TAIL) * INV_DU; f = clamp(f, 0, NU - 1);
  let i = Math.floor(f); if (i > NU - 2) i = NU - 2; if (i < 0) i = 0;
  return lerp(Yv[i](v), Yv[i + 1](v), f - i);
}

// --- displaced lower skin -------------------------------------------------
const _b0 = new THREE.Vector3(), _bP = new THREE.Vector3(), _bM = new THREE.Vector3();
export function skinPoint(u, v, target) {
  if (!target) target = new THREE.Vector3();
  u = clamp(u, U_TAIL, U_NOSE);
  basePoint(u, v, _b0);
  const fade = 1 - smooth(6.5, 7, v);  // keep the top inner edge (v = 7) clean
  if (fade <= 0) { target.copy(_b0); return target; }
  const up = Math.min(U_NOSE, u + EPS), um = Math.max(U_TAIL, u - EPS);
  basePoint(up, v, _bP); basePoint(um, v, _bM);
  const tx = _bP.x - _bM.x, tz = _bP.z - _bM.z;
  const len = Math.hypot(tx, tz);
  const nx = len > 1e-9 ? -tz / len : 0;   // outward plan normal (right half -> +z)
  const nz = len > 1e-9 ? tx / len : 1;
  const x = _b0.x, y = _b0.y, z = _b0.z;
  const rF = Math.hypot(x - 1.4285, y - 0.3375);
  const rR = Math.hypot(x + 1.4285, y - 0.3395);
  const sLow = smooth(0.16, 0.34, y);
  const gF = 0.046 * Math.exp(-Math.pow(Math.max(rF - 0.385, 0) / 0.15, 2)) * sLow;
  const gR = 0.032 * Math.exp(-Math.pow(Math.max(rR - 0.388, 0) / 0.20, 2)) * sLow;
  const haunch = 0.020 * Math.exp(-Math.pow((x + 1.40) / 0.55, 2) - Math.pow((y - 0.84) / 0.09, 2));
  const lipGate = smooth(0.20, 0.30, y);
  const lips = 0.004 * lipGate * (Math.exp(-Math.pow((rF - 0.386) / 0.030, 2)) + Math.exp(-Math.pow((rR - 0.386) / 0.030, 2)));
  const scoop = -0.018 * Math.exp(-Math.pow((y - 0.40) / 0.09, 2)) * smooth(-0.95, -0.65, x) * smooth(1.00, 0.70, x);
  const yc = yuv(u, 4.45);
  const crease = 0.0035 * Math.exp(-Math.abs(y - yc) / 0.012) * smooth(1.75, 1.35, x) * smooth(-2.25, -1.9, x);
  const disp = (gF + gR + haunch + lips + scoop + crease) * fade;
  target.set(x + nx * disp, y, z + nz * disp);
  return target;
}

const _nA = new THREE.Vector3(), _nB = new THREE.Vector3(), _nC = new THREE.Vector3(), _nD = new THREE.Vector3();
const _du = new THREE.Vector3(), _dv = new THREE.Vector3();
export function skinNormal(u, v, target) {
  if (!target) target = new THREE.Vector3();
  u = clamp(u, U_TAIL, U_NOSE); v = clamp(v, 0, 7);
  const u0 = Math.max(U_TAIL, u - EPS), u1 = Math.min(U_NOSE, u + EPS);
  skinPoint(u0, v, _nA); skinPoint(u1, v, _nB);
  _du.subVectors(_nB, _nA).divideScalar(Math.max(u1 - u0, 1e-9));
  const v0 = Math.max(0, v - EPS), v1 = Math.min(7, v + EPS);
  skinPoint(u, v0, _nC); skinPoint(u, v1, _nD);
  _dv.subVectors(_nD, _nC).divideScalar(Math.max(v1 - v0, 1e-9));
  target.crossVectors(_du, _dv).normalize();   // cross(dPdu, dPdv) points outward
  return target;
}

// --- common top edge E = skinPoint(u, 7), cached for fast edgeAtX ---------
const EX = new Float64Array(NU), EY = new Float64Array(NU), EZ = new Float64Array(NU);
const _eP = new THREE.Vector3();
for (let i = 0; i < NU; i++) {
  skinPoint(uGrid[i], 7, _eP);
  EX[i] = _eP.x; EY[i] = _eP.y; EZ[i] = _eP.z;
}
export function edge(u, target) { return skinPoint(u, 7, target || new THREE.Vector3()); }
export function edgeAtX(x, out) {
  x = clamp(x, EX[0], EX[NU - 1]);      // EX is strictly increasing in u
  let lo = 0, hi = NU - 1;
  for (let k = 0; k < 40; k++) { const m = (lo + hi) >> 1; if (EX[m] < x) lo = m; else hi = m; }
  const span = EX[hi] - EX[lo];
  const f = span > 1e-12 ? (x - EX[lo]) / span : 0;
  const o = out || { y: 0, z: 0, u: 0 };
  o.u = lerp(uGrid[lo], uGrid[hi], f);
  o.y = lerp(EY[lo], EY[hi], f);
  o.z = lerp(EZ[lo], EZ[hi], f);
  return o;
}

// --- inverse helpers ------------------------------------------------------
const _su = new THREE.Vector3();
function solveV(u, y) {                 // Y(u, v) = y, Y increasing in v
  if (y <= yuv(u, 0)) return 0;
  if (y >= yuv(u, 7)) return 7;
  let lo = 0, hi = 7;
  for (let k = 0; k < 40; k++) { const m = 0.5 * (lo + hi); if (yuv(u, m) < y) lo = m; else hi = m; }
  return 0.5 * (lo + hi);
}
function solveUx(x, v, front) {         // base x increases with u in both corners
  let lo = front ? XF : U_TAIL, hi = front ? U_NOSE : XR;
  for (let k = 0; k < 40; k++) { const m = 0.5 * (lo + hi); basePoint(m, v, _su); if (_su.x < x) lo = m; else hi = m; }
  return 0.5 * (lo + hi);
}
function solveUz(z, v, front) {         // front: z decreases with u ; rear: increases
  let lo = front ? XF : U_TAIL, hi = front ? U_NOSE : XR;
  for (let k = 0; k < 40; k++) {
    const m = 0.5 * (lo + hi); basePoint(m, v, _su);
    const below = front ? (_su.z > z) : (_su.z < z);
    if (below) lo = m; else hi = m;
  }
  return 0.5 * (lo + hi);
}
export function sideUV(x, y) {
  let u, v;
  if (x >= XR && x <= XF) { u = x; v = solveV(u, y); }
  else {
    const front = x > XF;
    v = 3;
    for (let k = 0; k < 4; k++) { u = solveUx(x, v, front); v = solveV(u, y); }
  }
  return [u, clamp(v, 0, 7)];
}
export function frontUV(z, y) {
  let v = 3, u;
  for (let k = 0; k < 4; k++) { u = solveUz(z, v, true); v = solveV(u, y); }
  return [u, clamp(v, 0, 7)];
}
export function rearUV(z, y) {
  let v = 3, u;
  for (let k = 0; k < 4; k++) { u = solveUz(z, v, false); v = solveV(u, y); }
  return [u, clamp(v, 0, 7)];
}

// --- bonnet and boot deck: height fields meeting E exactly ----------------
const _e = { y: 0, z: 0, u: 0 };
export function bonnetPoint(x, z, target) {
  const e = edgeAtX(x, _e);
  const ez = Math.max(e.z, 1e-6);
  const az = Math.abs(z);
  const q = clamp(az / ez, 0, 1);
  const yc = YcBfun(x);
  const zr = lerp(0.27, 0.43, clamp((2.15 - x) / 1.35, 0, 1));
  const dome = 0.011 * smooth(zr + 0.060, zr - 0.030, az) * smooth(2.17, 1.95, x);
  const y = e.y + (yc - e.y) * (1 - Math.pow(q, 2.4)) + dome;
  const t = target || new THREE.Vector3();
  t.set(x, y, z);
  return t;
}
export function deckPoint(x, z, target) {
  const e = edgeAtX(x, _e);
  const ez = Math.max(e.z, 1e-6);
  const q = clamp(Math.abs(z) / ez, 0, 1);
  const yc = YcDfun(x);
  const tail = 0.008 * Math.exp(-Math.pow((x + 2.36) / 0.035, 2)) * (1 - Math.pow(q, 4));
  const y = e.y + (yc - e.y) * (1 - Math.pow(q, 2.4)) + tail;
  const t = target || new THREE.Vector3();
  t.set(x, y, z);
  return t;
}
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
function surfNormal(fn, x, z, target) { // upward unit normal of a height field y(x, z)
  const e = 1e-3;
  const yx = (fn(x + e, z, _v1).y - fn(x - e, z, _v2).y) / (2 * e);
  const yz = (fn(x, z + e, _v1).y - fn(x, z - e, _v2).y) / (2 * e);
  const t = target || new THREE.Vector3();
  t.set(-yx, 1, -yz).normalize();
  return t;
}
export function bonnetNormal(x, z, target) { return surfNormal(bonnetPoint, x, z, target); }
export function deckNormal(x, z, target) { return surfNormal(deckPoint, x, z, target); }

// --- greenhouse G(x, q): belt line -> side glass -> roof centreline -------
export function glassPoint(x, q, target) {
  x = clamp(x, GH_X0, GH_X1); q = clamp(q, 0, 1);
  const e = edgeAtX(x, _e);
  const h = yGfun(x) - e.y;
  const a = q * (Math.PI / 2);
  const ca = Math.max(Math.cos(a), 0), sa = Math.max(Math.sin(a), 0);
  const z = e.z * Math.pow(ca, 2 / 2.5);
  const y = e.y + h * Math.pow(sa, 2 / 2.5);
  const t = target || new THREE.Vector3();
  t.set(x, y, z);
  return t;
}
const _g1 = new THREE.Vector3(), _g2 = new THREE.Vector3(), _g3 = new THREE.Vector3(), _g4 = new THREE.Vector3();
const _gdx = new THREE.Vector3(), _gdq = new THREE.Vector3();
export function glassNormal(x, q, target) {
  if (!target) target = new THREE.Vector3();
  x = clamp(x, GH_X0, GH_X1); q = clamp(q, 0, 1);
  const e = 1e-3;
  const x0 = Math.max(GH_X0, x - e), x1 = Math.min(GH_X1, x + e);
  glassPoint(x0, q, _g1); glassPoint(x1, q, _g2);
  _gdx.subVectors(_g2, _g1).divideScalar(Math.max(x1 - x0, 1e-9));
  const q0 = Math.max(0, q - e), q1 = Math.min(1, q + e);
  glassPoint(x, q0, _g3); glassPoint(x, q1, _g4);
  _gdq.subVectors(_g4, _g3).divideScalar(Math.max(q1 - q0, 1e-9));
  target.crossVectors(_gdx, _gdq).normalize();   // cross(dPdx, dPdq) points outward
  return target;
}
export function glassQ(x, y) {          // q for a given height
  x = clamp(x, GH_X0, GH_X1);
  const e = edgeAtX(x, _e);
  const h = yGfun(x) - e.y;
  if (h <= 1e-9) return 0;
  const t = clamp((y - e.y) / h, 0, 1);
  const a = Math.asin(clamp(Math.pow(t, 1 / 0.8), 0, 1));
  return 2 * a / Math.PI;
}
export function glassQz(x, z) {         // q for a given z
  x = clamp(x, GH_X0, GH_X1);
  const e = edgeAtX(x, _e);
  const ez = Math.max(e.z, 1e-9);
  const c = clamp(Math.abs(z) / ez, 0, 1);
  const a = Math.acos(clamp(Math.pow(c, 1 / 0.8), 0, 1));
  return 2 * a / Math.PI;
}
export function railQ(x) {              // body side / windscreen-roof-rear glass border
  return clamp(railQfun(clamp(x, GH_X0, GH_X1)), 0, 1);
}
