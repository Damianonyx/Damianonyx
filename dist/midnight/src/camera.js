import * as THREE from 'three';
import { clamp, smooth } from './util.js';

export const DURATION = 45;

const KT = [0, 4, 7, 10, 12.5, 15, 17, 19, 21, 23.2, 25, 26.6, 28.6, 30.2, 32, 34, 36.5, 38.6, 40.4, 42.6, 45];
const KP = [
  [0.35, 1.58, 28.0], [0.10, 1.58, 23.0], [-0.25, 1.58, 18.9], [-0.15, 1.57, 14.6],
  [0.35, 1.54, 10.9], [0.95, 1.50, 8.1], [1.00, 1.48, 6.2], [0.55, 1.52, 3.9],
  [0.10, 1.57, 0.6], [0.25, 1.80, -4.4], [1.55, 2.55, -7.9], [2.45, 1.95, -8.9],
  [3.05, 0.75, -9.0], [3.70, 0.72, -8.4], [5.20, 1.75, -5.4], [6.7, 1.66, -2.85],
  [8.9, 1.60, -2.5], [10.2, 1.70, -2.9], [6.0, 2.95, -5.4], [-5.0, 5.0, -8.9],
  [-12.0, 6.3, -9.7],
];
const KL = [
  [-0.25, 1.85, 12], [-0.5, 2.0, 8], [0.4, 1.95, 4], [2.4, 1.75, 5.2],
  [4.0, 1.45, 5.9], [4.7, 1.28, 6.2], [4.5, 1.25, 4.6], [3.6, 1.20, 0.9],
  [0.4, 1.35, -8.0], [2.6, 0.4, -10.2], [4.1, -1.7, -9.5], [4.9, -1.75, -9.4],
  [5.7, -1.8, -9.2], [10.5, -0.5, -6.6], [15, 1.9, -1.6], [16.5, 2.0, -1.2],
  [22, 3.0, -3.0], [34, 4.2, -6.4], [40, 3.6, -8.8], [42, 1.6, -9.9],
  [42, 0.7, -10.0],
];
const KF = [46, 46, 46, 45, 43, 42, 43, 44, 45, 45, 46, 46, 46, 46, 46, 46, 46, 47, 49, 52, 54];

// Clamped C2 cubic spline on non-uniform knots: moments from one tridiagonal solve.
function makeSpline(ts, ys, v0, vn) {
  const n = ts.length - 1;
  const h = new Float64Array(n);
  for (let i = 0; i < n; i++) h[i] = ts[i + 1] - ts[i];
  const a = new Float64Array(n + 1);
  const b = new Float64Array(n + 1);
  const c = new Float64Array(n + 1);
  const d = new Float64Array(n + 1);
  for (let i = 1; i < n; i++) {
    a[i] = h[i - 1];
    b[i] = 2 * (h[i - 1] + h[i]);
    c[i] = h[i];
    d[i] = 6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1]);
  }
  b[0] = 2 * h[0];
  c[0] = h[0];
  d[0] = 6 * ((ys[1] - ys[0]) / h[0] - v0);
  a[n] = h[n - 1];
  b[n] = 2 * h[n - 1];
  d[n] = 6 * (vn - (ys[n] - ys[n - 1]) / h[n - 1]);
  const cp = new Float64Array(n + 1);
  const dp = new Float64Array(n + 1);
  cp[0] = c[0] / b[0];
  dp[0] = d[0] / b[0];
  for (let i = 1; i <= n; i++) {
    const den = b[i] - a[i] * cp[i - 1];
    cp[i] = i < n ? c[i] / den : 0;
    dp[i] = (d[i] - a[i] * dp[i - 1]) / den;
  }
  const M = new Float64Array(n + 1);
  M[n] = dp[n];
  for (let i = n - 1; i >= 0; i--) M[i] = dp[i] - cp[i] * M[i + 1];
  return { ts, ys, h, M, n };
}

const pxS = makeSpline(KT, KP.map(p => p[0]), 0, 0);
const pyS = makeSpline(KT, KP.map(p => p[1]), 0, 0);
const pzS = makeSpline(KT, KP.map(p => p[2]), -1.3, 0);
const lxS = makeSpline(KT, KL.map(p => p[0]), 0, 0);
const lyS = makeSpline(KT, KL.map(p => p[1]), 0, 0);
const lzS = makeSpline(KT, KL.map(p => p[2]), 0, 0);
const fovS = makeSpline(KT, KF, 0, 0);

const LT = [0, 8, 12, 15, 17, 19, 22, 25, 27.5, 30, 33, 37, 41, 45];
const focusS = makeSpline(LT, [9, 8, 4.6, 3.6, 3.4, 3.2, 9, 5, 3.2, 5, 8, 12, 30, 40], 0, 0);
const apS = makeSpline(LT, [3, 3, 6, 9, 9, 6, 3, 5, 7, 5, 4, 3, 1.5, 1.2], 0, 0);

const _ev = { v: 0, d: 0 };

function splineEval(s, t, out) {
  const ts = s.ts, ys = s.ys, h = s.h, M = s.M, n = s.n;
  let i = 0;
  if (t <= ts[0]) i = 0;
  else if (t >= ts[n]) i = n - 1;
  else for (let j = 0; j < n; j++) { if (t < ts[j + 1]) { i = j; break; } }
  const t0 = ts[i], t1 = ts[i + 1], hh = h[i];
  const x = t < t0 ? t0 : (t > t1 ? t1 : t);
  const u = t1 - x, v = x - t0;
  const c0 = ys[i] - M[i] * hh * hh / 6;
  const c1 = ys[i + 1] - M[i + 1] * hh * hh / 6;
  out.v = M[i] / (6 * hh) * u * u * u + M[i + 1] / (6 * hh) * v * v * v + c0 / hh * u + c1 / hh * v;
  out.d = -M[i] / (2 * hh) * u * u + M[i + 1] / (2 * hh) * v * v - c0 / hh + c1 / hh;
  return out;
}

export function speedAt(t) {
  const tt = clamp(t, 0, DURATION);
  splineEval(pxS, tt, _ev); const dx = _ev.d;
  splineEval(pyS, tt, _ev); const dy = _ev.d;
  splineEval(pzS, tt, _ev); const dz = _ev.d;
  return Math.hypot(dx, dy, dz);
}

// Arc length integrates speed so step phase follows the spline with no frequency kinks.
const ARC_N = 4096;
const arcS = new Float64Array(ARC_N + 1);
for (let i = 1; i <= ARC_N; i++) {
  const t0 = DURATION * (i - 1) / ARC_N;
  const t1 = DURATION * i / ARC_N;
  arcS[i] = arcS[i - 1] + 0.5 * (speedAt(t0) + speedAt(t1)) * (t1 - t0);
}
function arcLength(t) {
  const x = clamp(t, 0, DURATION) / DURATION * ARC_N;
  const i = Math.min(ARC_N - 1, Math.floor(x));
  const f = x - i;
  return arcS[i] + (arcS[i + 1] - arcS[i]) * f;
}
const STEP_K = 2 * Math.PI * 1.65 / 1.3;

function gaitWeight(t) {
  if (t < 24) return 1;
  if (t < 25.5) return 1 - smooth(24, 25.5, t);
  if (t < 31) return 0;
  if (t < 33) return smooth(31, 33, t);
  if (t < 37.8) return 1;
  if (t < 39) return 1 - smooth(37.8, 39, t);
  return 0;
}

const _m = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _dq = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _target = new THREE.Vector3();
const _right = new THREE.Vector3();
const _pose = { pos: _pos, quat: _quat, fov: 46 };
const UP = new THREE.Vector3(0, 1, 0);
const AX = new THREE.Vector3(1, 0, 0);
const AY = new THREE.Vector3(0, 1, 0);
const AZ = new THREE.Vector3(0, 0, 1);
const DEG = Math.PI / 180;

function computePose(t) {
  const tt = clamp(t, 0, DURATION);
  splineEval(pxS, tt, _ev); const px = _ev.v;
  splineEval(pyS, tt, _ev); const py = _ev.v;
  splineEval(pzS, tt, _ev); const pz = _ev.v;
  splineEval(lxS, tt, _ev); const lx = _ev.v;
  splineEval(lyS, tt, _ev); const ly = _ev.v;
  splineEval(lzS, tt, _ev); const lz = _ev.v;
  splineEval(fovS, tt, _ev); const fov = clamp(_ev.v, 20, 80);
  const w = gaitWeight(tt);
  let bob = 0, sway = 0, roll = 0, pitch = 0;
  if (w > 1e-4) {
    // faster walks take smaller steps: damp the whole gait as speed rises
    const q = Math.min(1, Math.pow(1.2 / Math.max(speedAt(tt), 0.05), 2.0));
    const ph = STEP_K * arcLength(tt);
    bob = Math.min(0.010, 0.014 * q) * Math.sin(ph) * w;
    sway = 0.009 * q * Math.sin(ph * 0.5) * w;
    roll = 0.12 * DEG * q * Math.sin(ph * 0.5) * w;
    pitch = 0.1 * DEG * q * Math.sin(ph) * w;
  }
  _pos.set(px, py + bob, pz);
  _target.set(lx, ly, lz);
  _m.lookAt(_pos, _target, UP);
  _quat.setFromRotationMatrix(_m);
  if (w > 1e-4) {
    _dq.setFromAxisAngle(AX, pitch); _quat.multiply(_dq);
    _dq.setFromAxisAngle(AZ, roll); _quat.multiply(_dq);
    _right.set(1, 0, 0).applyQuaternion(_quat);
    _pos.addScaledVector(_right, sway);
  }
  // slow handheld drift, always on: three incommensurate sines per axis
  const da = 0.12 * DEG;
  const dyaw = da * (Math.sin(0.37 * tt + 0.5) + Math.sin(0.61 * tt + 2.1) + Math.sin(0.89 * tt + 4.0)) / 3;
  const dpit = da * (Math.sin(0.43 * tt + 1.3) + Math.sin(0.67 * tt + 3.7) + Math.sin(0.97 * tt + 0.2)) / 3;
  const drol = da * (Math.sin(0.41 * tt + 2.9) + Math.sin(0.59 * tt + 0.8) + Math.sin(0.83 * tt + 5.1)) / 3;
  _dq.setFromAxisAngle(AY, dyaw); _quat.multiply(_dq);
  _dq.setFromAxisAngle(AX, dpit); _quat.multiply(_dq);
  _dq.setFromAxisAngle(AZ, drol); _quat.multiply(_dq);
  _pose.fov = fov;
  return _pose;
}

export function poseCamera(camera, t) {
  const p = computePose(t);
  camera.position.copy(p.pos);
  camera.quaternion.copy(p.quat);
  camera.fov = p.fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

export function eye(t) {
  computePose(t);
  return _pos.clone();
}

export function lens(t) {
  const tt = clamp(t, 0, DURATION);
  splineEval(focusS, tt, _ev); const focus = clamp(_ev.v, 0.4, 200);
  splineEval(apS, tt, _ev); const aperture = clamp(_ev.v, 0.5, 16);
  return { focus, aperture };
}

export function curtain(t) {
  return clamp(smooth(0, 1.4, t) * (1 - smooth(44.5, DURATION, t)), 0, 1);
}
