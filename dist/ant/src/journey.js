// journey.js (PURE): the camera operator. The route is laid on the walkable surface, our thorax gets a
// gait track, and at(t) adds the living part: gait bob, footstep shocks, glances, bites, antennae.
import { clamp, lerp, smoothstep, smoother, pulse, keys, noise2, gaussSmooth } from './core.js';
import { WAY, EV, NUB, height, walk, grad, project, dropDown } from './layout.js';
import { sampleTrack, Gait } from './gait.js';

const RATE = 120, TAU = Math.PI * 2, D2R = Math.PI / 180, DUR = 60.5, N = Math.round(DUR * RATE) + 1;
export const EYE = 2.8; // mm above the ground
export const track = {}, footfalls = [];
export let gait = null;
export const digPoint = [0, 0, 0], digNormal = [0, 1, 0], dropPos = [0, 0, 0], nubPos = [0, 0, 0];
let ready = false, E = null, FW = null, UP = null, speed = null; // per sample: eye, forward, up, mm/s

// centripetal Catmull-Rom, one point
function catmull(p0, p1, p2, p3, u, out, o) {
  const d1 = Math.max(1e-3, Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]));
  const d2 = Math.max(1e-3, Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]));
  const d3 = Math.max(1e-3, Math.hypot(p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2]));
  const t0 = 0, t1 = t0 + Math.sqrt(d1), t2 = t1 + Math.sqrt(d2), t3 = t2 + Math.sqrt(d3), t = t1 + (t2 - t1) * u;
  const a1x = (t1 - t) / (t1 - t0) * p0[0] + (t - t0) / (t1 - t0) * p1[0];
  const a1y = (t1 - t) / (t1 - t0) * p0[1] + (t - t0) / (t1 - t0) * p1[1];
  const a1z = (t1 - t) / (t1 - t0) * p0[2] + (t - t0) / (t1 - t0) * p1[2];
  const a2x = (t2 - t) / (t2 - t1) * p1[0] + (t - t1) / (t2 - t1) * p2[0];
  const a2y = (t2 - t) / (t2 - t1) * p1[1] + (t - t1) / (t2 - t1) * p2[1];
  const a2z = (t2 - t) / (t2 - t1) * p1[2] + (t - t1) / (t2 - t1) * p2[2];
  const a3x = (t3 - t) / (t3 - t2) * p2[0] + (t - t2) / (t3 - t2) * p3[0];
  const a3y = (t3 - t) / (t3 - t2) * p2[1] + (t - t2) / (t3 - t2) * p3[1];
  const a3z = (t3 - t) / (t3 - t2) * p2[2] + (t - t2) / (t3 - t2) * p3[2];
  const b1x = (t2 - t) / (t2 - t0) * a1x + (t - t0) / (t2 - t0) * a2x;
  const b1y = (t2 - t) / (t2 - t0) * a1y + (t - t0) / (t2 - t0) * a2y;
  const b1z = (t2 - t) / (t2 - t0) * a1z + (t - t0) / (t2 - t0) * a2z;
  const b2x = (t3 - t) / (t3 - t1) * a2x + (t - t1) / (t3 - t1) * a3x;
  const b2y = (t3 - t) / (t3 - t1) * a2y + (t - t1) / (t3 - t1) * a3y;
  const b2z = (t3 - t) / (t3 - t1) * a2z + (t - t1) / (t3 - t1) * a3z;
  out[o] = (t2 - t) / (t2 - t1) * b1x + (t - t1) / (t2 - t1) * b2x;
  out[o + 1] = (t2 - t) / (t2 - t1) * b1y + (t - t1) / (t2 - t1) * b2y;
  out[o + 2] = (t2 - t) / (t2 - t1) * b1z + (t - t1) / (t2 - t1) * b2z;
}

/* ---------------- head / optics / mandible tables ---------------- */
const lookYaw = keys([[0, 0], [1.2, -6], [2.4, 4], [3.6, 16], [4.6, 24], [5.4, -14], [6.4, -4], [7.6, 8], [9, -5], [10.2, 0], [12.5, 0], [14, 3], [16, -3], [18, 0], [19.5, 4], [20.6, -8], [21.6, 6], [23, -4], [25, 14], [26, -10], [27.4, 8], [28.4, -6], [30, 5], [31.2, 20], [31.75, -20], [32.6, 0], [34.5, 4], [36.9, 0], [39.6, 0], [41.5, -3], [42.7, 2], [43.6, 0], [44.4, 16], [46.2, 22], [47.4, 4], [49, 0], [51, 0], [53, 4], [55, -5], [56, 0], [57.4, 0], [60, 0]]);
const lookPitch = keys([[0, -2], [3.4, 2], [5, -3], [7, 2], [10.2, -4], [10.75, -9], [11.1, -3], [11.4, -10], [11.95, 2], [12.5, 0], [14, 4], [17, 6], [18.3, -6], [18.85, -14], [19.2, -9], [19.8, 0], [20.5, 8], [21.6, -2], [23, 3], [24.8, 10], [25.7, 20], [26.6, 4], [27.4, 6], [28.2, -3], [29.6, 10], [30.8, 0], [31.5, 3], [33, 4], [35, 5], [36.9, -3], [37.7, -8], [38.3, -9], [39.1, 3], [40, 0], [42.7, -1], [45, 2], [48.5, 4], [50, -3], [53, 0], [55.6, -3], [57, -9], [57.5, 0], [60, 2]]);
const mandKeys = keys([[10.2, 0.12], [10.55, 0.95], [10.7, 0.95], [10.76, 0.3], [11.0, 0.35], [11.15, 0.95], [11.3, 0.95], [11.36, 0.42], [18.75, 0.42], [18.85, 0.9], [19.0, 0.6], [19.3, 0.12], [36.9, 0.12], [37.45, 0.95], [37.65, 0.95], [37.71, 0.3], [37.95, 0.35], [38.1, 0.95], [38.25, 0.95], [38.31, 0.42], [56.95, 0.42], [57.05, 0.9], [57.4, 0.12]]);
const exposure = keys([[0, 2.4], [12.3, 2.5], [13.8, 4.2], [14.8, 6.8], [16.1, 6.4], [16.9, 3.4], [18, 1.9], [19.6, 1.35], [20.3, 1.45], [21.5, 1.0], [22.2, 1.15], [23.6, 1.15], [24.4, 1.0], [27.4, 1.0], [28.1, 1.45], [29.3, 1.25], [30.6, 1.1], [32, 0.95], [35.4, 0.88], [36.4, 0.74], [39.9, 0.74], [41.2, 1.05], [49.6, 1.0], [51.0, 1.5], [52.0, 3.6], [53.0, 5.4], [53.7, 4.2], [54.6, 2.3], [60, 2.4]]);
const focus = keys([[0, 16], [10, 16], [10.4, 6], [12.4, 6], [13.5, 15], [18.6, 7], [19.3, 8], [20.3, 40], [22, 22], [25.7, 34], [27.4, 26], [31.5, 18], [33.5, 45], [36, 14], [37, 6.5], [39.3, 6.5], [41, 16], [42.9, 8.5], [43.6, 9], [44.5, 18], [46, 16], [49, 22], [52, 15], [55.6, 9], [57, 7.5], [58.4, 16], [60, 24]]);
const aperture = keys([[0, 1], [19.8, 1], [20.3, 0.7], [23, 0.7], [24.5, 1]]);

const lungeA = keys([[10.3, 0], [10.6, -0.3], [10.75, 1.0], [10.95, 0.7], [11.1, -0.2], [11.2, -0.3], [11.35, 1.0], [11.45, 0.9], [11.93, 0.5], [12.02, -0.7], [12.3, -0.15], [12.5, 0]]);
const lungeB = keys([[37.0, 0], [37.5, -0.3], [37.7, 0.9], [37.95, 0.6], [38.1, -0.3], [38.3, 1.0], [38.4, 0.8], [38.7, 0.3], [38.85, 0.7], [39.08, 0.2], [39.18, -0.8], [39.5, -0.1], [39.6, 0]]);
const lowerK = keys([[18.5, 0], [18.8, -0.7], [18.95, -0.8], [19.05, -0.5], [19.15, -0.85], [19.3, -0.3], [19.45, 0]]);


const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; a[0] /= l; a[1] /= l; a[2] /= l; return a; };
const at3 = (A, i, f, out) => { const j = Math.min(i + 1, A.length / 3 - 1) * 3, k = i * 3; for (let a = 0; a < 3; a++) out[a] = A[k + a] + (A[j + a] - A[k + a]) * f; return out; };

export function initJourney() {
  if (ready) return;
  // way points; the two entries of a stop become one point with two times
  const P = [];
  for (const w of WAY) {
    const p = [w.p[0], w.p[1] ?? height(w.p[0], w.p[2]) + 3, w.p[2]], q = P[P.length - 1];
    if (q && Math.hypot(p[0] - q.p[0], p[2] - q.p[2]) < 0.01) q.t2 = w.t; else P.push({ t: w.t, t2: w.t, p });
  }
  const n = P.length, mirror = (a, b) => [0, 1, 2].map((k) => 2 * a[k] - b[k]);
  const ext = [mirror(P[0].p, P[1].p), ...P.map((q) => q.p), mirror(P[n - 1].p, P[n - 2].p)];
  // dense centre curve, 0.25 mm
  const C = [], W = [];
  for (let i = 0; i < n - 1; i++) {
    const a = P[i].p, b = P[i + 1].p, m = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.25));
    W.push(C.length / 3);
    for (let j = 0; j < m; j++) { const o = C.length; C.push(0, 0, 0); catmull(ext[i], ext[i + 1], ext[i + 2], ext[i + 3], j / m, C, o); }
  }
  W.push(C.length / 3); C.push(...P[n - 1].p);
  // lay it on the ground
  const nc = C.length / 3, T = [0, 0, 0], c = [0, 0, 0], g = [0, 0, 0], nn = [0, 0, 0];
  let K = new Float32Array(nc * 3), M = new Float32Array(nc * 3);
  for (let i = 0; i < nc; i++) {
    const a = Math.max(0, i - 4) * 3, b = Math.min(nc - 1, i + 4) * 3, x = C[i * 3], y = C[i * 3 + 1], z = C[i * 3 + 2], r = Math.hypot(x, z);
    T[0] = C[b] - C[a]; T[1] = C[b + 1] - C[a + 1]; T[2] = C[b + 2] - C[a + 2]; c[0] = x; c[1] = y; c[2] = z;
    if (y > -10 && r > 24) { c[1] = 40; T[0] = 1; T[1] = T[2] = 0; } else if (r < 24 && y > 4) { c[1] = y + 6; T[0] = 1; T[1] = T[2] = 0; }
    dropDown(c, T, g, nn); K.set(g, i * 3); M.set(nn, i * 3);
  }
  K = gaussSmooth(K, 3, 5); M = gaussSmooth(M, 3, 13);
  const Q = new Float64Array(nc); // arc length on the ground
  for (let i = 1; i < nc; i++) Q[i] = Q[i - 1] + Math.hypot(K[i * 3] - K[i * 3 - 3], K[i * 3 + 1] - K[i * 3 - 2], K[i * 3 + 2] - K[i * 3 - 1]);
  const pairs = []; P.forEach((q, k) => { pairs.push([q.t, Q[W[k]]]); if (q.t2 > q.t) pairs.push([q.t2, Q[W[k]]]); });
  const S = keys(pairs);
  const locate = (s) => { let lo = 0, hi = nc - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Q[m] <= s) lo = m; else hi = m; } return lo + (Q[hi] > Q[lo] ? clamp((s - Q[lo]) / (Q[hi] - Q[lo]), 0, 1) : 0); };
  const on = (A, s, out) => { const x = locate(s), i = Math.floor(x); return at3(A, i, x - i, out); };

  // where we face: along the way, or at the work while standing
  const G = new Float32Array(N * 3), yaw = new Float32Array(N), upR = new Float32Array(N * 3), a0 = [0, 0, 0], a1 = [0, 0, 0];
  on(K, S(37), g); const faces = [[9.95, 12.75, 0.55, -0.835], [36.5, 39.95, NUB.c[0] - g[0], NUB.c[2] - g[2]], [55.3, 57.5, -0.45, 0.9]];
  for (let i = 0, prev = 0; i < N; i++) {
    const t = i / RATE, s = S(t); G.set(on(K, s, g), i * 3); upR.set(on(M, s, nn), i * 3);
    on(K, s - 2.5, a0); on(K, s + 2.5, a1); let dx = a1[0] - a0[0], dz = a1[2] - a0[2];
    for (const f of faces) if (t >= f[0] && t <= f[1]) { dx = f[2]; dz = f[3]; }
    let y = Math.atan2(dx, -dz); if (i) { while (y - prev > Math.PI) y -= TAU; while (y - prev < -Math.PI) y += TAU; } yaw[i] = prev = y;
  }
  const yawS = gaussSmooth(yaw, 1, 0.30 * RATE);
  for (let i = 0; i < N; i++) { // take out part of the sideways lean, it would only make the viewer seasick
    const rx = Math.cos(yawS[i]), rz = Math.sin(yawS[i]), k = 0.45 * (upR[i * 3] * rx + upR[i * 3 + 2] * rz);
    upR[i * 3] -= k * rx; upR[i * 3 + 2] -= k * rz;
  }
  UP = gaussSmooth(upR, 3, 0.10 * RATE); FW = new Float32Array(N * 3); E = new Float32Array(N * 3);
  const push = new Float32Array(N * 3), u = [0, 0, 0], f = [0, 0, 0], e = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    norm(at3(UP, i, 0, u)); UP.set(u, i * 3);
    f[0] = Math.sin(yawS[i]); f[1] = 0; f[2] = -Math.cos(yawS[i]); const d = f[0] * u[0] + f[2] * u[2];
    f[0] -= d * u[0]; f[1] -= d * u[1]; f[2] -= d * u[2]; norm(f); FW.set(f, i * 3);
    for (let a = 0; a < 3; a++) e[a] = E[i * 3 + a] = G[i * 3 + a] + u[a] * EYE;
    const w = walk(e[0], e[1], e[2]); if (w < 2.0) { grad(walk, e[0], e[1], e[2], 1, g); for (let a = 0; a < 3; a++) push[i * 3 + a] = g[a] * (2.0 - w); }
  }
  const ps = gaussSmooth(push, 3, 0.10 * RATE); for (let i = 0; i < N * 3; i++) E[i] += ps[i];
  // our thorax walks 3.4 mm behind the eye
  let B = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { for (let a = 0; a < 3; a++) c[a] = G[i * 3 + a] - FW[i * 3 + a] * 3.4; project(c, g); B.set(g, i * 3); }
  B = gaussSmooth(B, 3, 0.05 * RATE);
  const gd = new Float32Array(N); speed = new Float32Array(N);
  for (let i = 1; i < N; i++) {
    const v = Math.hypot(B[i * 3] - B[i * 3 - 3], B[i * 3 + 1] - B[i * 3 - 2], B[i * 3 + 2] - B[i * 3 - 1]) * RATE;
    let dy = Math.abs(yawS[i] - yawS[i - 1]) * RATE; speed[i] = v; const q = v + 3 * dy; gd[i] = gd[i - 1] + (q > 0.5 ? q / RATE : 0);
  }
  speed = gaussSmooth(speed, 1, 0.04 * RATE);
  Object.assign(track, { rate: RATE, n: N, pos: B, fwd: FW, up: UP, g: gd });
  gait = new Gait(track, { stride: 5.6, lift: 1.0, scale: 1, project });
  footfalls.push(...gait.footfalls(0, 60));
  ready = true;
  // where the things we bite off come from, and where the clump is put down
  at(EV.CLUMP_GRAB); held(digPoint); grad(walk, digPoint[0], digPoint[1], digPoint[2], 1.5, digNormal);
  at(EV.BREAD_GRAB); held(nubPos);
  at(EV.CLUMP_DROP); held(dropPos); for (let k = 0; k < 60 && walk(...dropPos) > 0.9; k++) for (let a = 0; a < 3; a++) dropPos[a] -= F.up[a] * 0.05;
}

const F = {
  t: 0, eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, -1], fov: 60,
  body: { p: [0, 0, 0], f: [0, 0, -1], u: [0, 1, 0], r: [1, 0, 0], g: 0 }, feet: new Float32Array(18), swing: new Float32Array(6),
  speed: 0, indoor: 1, exposure: 1, focus: 16, aperture: 1, mandible: 0.12, load: null, loadPos: [0, 0, 0],
  antL: { tip: [0, 0, 0], elbow: [0, 0, 0] }, antR: { tip: [0, 0, 0], elbow: [0, 0, 0] }, head: { yaw: 0, pitch: 0, roll: 0 },
};
const held = (out) => { for (let a = 0; a < 3; a++) out[a] = F.eye[a] - 2.0 * F.up[a] + 4.8 * F.fwd[a]; return out; }; // load in our mandibles
// rotate v about the unit axis k
function rot(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a), d = (v[0] * k[0] + v[1] * k[1] + v[2] * k[2]) * (1 - c);
  const x = v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d, y = v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d, z = v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d;
  v[0] = x; v[1] = y; v[2] = z;
}

/* ---------------- antennae (camera space, colliding with the world) ---------------- */
const _g = [0, 0, 0];
function antenna(t, s, eye, fwd, up, right, out, speed) {
  const tip = out.tip, elb = out.elbow;
  const n1 = noise2(t * 0.8, s * 9 + 1), n2 = noise2(t * 0.9, s * 9 + 2), n3 = noise2(t * 0.7, s * 9 + 3);
  let tx = s * 1.7, ty = -1.9, tz = -7.6;
  let ex = s * 2.7 + 0.35 * n1, ey = 0.55 + 0.35 * n2, ez = -3.5 + 0.35 * n3;
  tx += 0.9 * Math.sin(TAU * 0.9 * t + s * 1.3) + 0.4 * Math.sin(TAU * 1.7 * t + s);
  ty += 0.5 * Math.sin(TAU * 1.7 * t + s * 2.1);
  tz += 0.7 * Math.sin(TAU * 0.8 * t + s * 0.7);
  if (speed > 4) ty -= 0.8 * Math.pow(Math.max(0, Math.sin(TAU * 3.1 * t + (s > 0 ? 2.4 : 0))), 3);
  const w = pulse(t, 31.0, 32.1, 0.15);
  tx += s * w * 2.2 * Math.sin(TAU * 0.95 * t); ty += w * (1.6 + 0.8 * Math.sin(TAU * 1.5 * t + s)); tz -= 0.4 * w;
  const wd = pulse(t, 10.0, 10.5, 0.12) + pulse(t, 36.95, 37.55, 0.12);
  if (wd > 0) {
    const gx = s * 0.9, gy = -1.2 + 0.35 * Math.sin(TAU * 6 * t + (s > 0 ? Math.PI : 0)), gz = -6.6;
    tx = lerp(tx, gx, wd); ty = lerp(ty, gy, wd); tz = lerp(tz, gz, wd);
  }
  const wg = pulse(t, 42.75, 43.5, 0.12) + pulse(t, 55.85, 57.0, 0.15);
  if (wg > 0) {
    const gx = s * 0.85, gy = -0.25 + 0.22 * Math.sin(TAU * 7 * t + (s > 0 ? Math.PI : 0)), gz = -6.2 + 0.2 * Math.sin(TAU * 5 * t);
    tx = lerp(tx, gx, wg); ty = lerp(ty, gy, wg); tz = lerp(tz, gz, wg);
  }
  if (F.load) { tx += s * 0.7; ty += 0.4; }
  elb[0] = ex; elb[1] = ey; elb[2] = ez;
  let wx = eye[0] + right[0] * tx + up[0] * ty - fwd[0] * tz;
  let wy = eye[1] + right[1] * tx + up[1] * ty - fwd[1] * tz;
  let wz = eye[2] + right[2] * tx + up[2] * ty - fwd[2] * tz;
  const g = _g;
  let d = walk(wx, wy, wz);
  for (let it = 0; it < 3 && d < 0.12; it++) {
    grad(walk, wx, wy, wz, 0.4, g);
    const gl = Math.hypot(g[0], g[1], g[2]) || 1, k = (0.12 - d) / gl;
    wx += g[0] * k; wy += g[1] * k; wz += g[2] * k;
    d = walk(wx, wy, wz);
  }
  let dx = wx - eye[0], dy = wy - eye[1], dz = wz - eye[2];
  tx = dx * right[0] + dy * right[1] + dz * right[2];
  ty = dx * up[0] + dy * up[1] + dz * up[2];
  tz = -(dx * fwd[0] + dy * fwd[1] + dz * fwd[2]);
  let ex2 = tx - elb[0], ey2 = ty - elb[1], ez2 = tz - elb[2];
  const L = Math.hypot(ex2, ey2, ez2);
  if (L > 5.4 && L > 1e-6) { const k = 5.4 / L; tx = elb[0] + ex2 * k; ty = elb[1] + ey2 * k; tz = elb[2] + ez2 * k; }
  else if (L < 2.2 && L > 1e-6) { const k = 2.2 / L; tx = elb[0] + ex2 * k; ty = elb[1] + ey2 * k; tz = elb[2] + ez2 * k; }
  tip[0] = tx; tip[1] = ty; tip[2] = tz;
  return out;
}

const _f = [0, 0, 0], _u = [0, 0, 0], _r = [0, 0, 0];
// the head goes up where our jaws would otherwise run into bark or a rim: time, half width, lift in mm, degrees
const REAR = [[18.24, 0.32, 0.6, 7], [23.60, 0.46, 1.45, 17], [50.80, 0.62, 0.75, 10], [53.22, 0.36, 0.6, 8]];
export function at(t) {
  if (!ready) initJourney();
  t = clamp(t, 0, DUR); const x = Math.min(t * RATE, N - 1.001), i = Math.floor(x), fr = x - i;
  const { eye, fwd, up, right } = F;
  at3(E, i, fr, eye); norm(at3(FW, i, fr, _f)); at3(UP, i, fr, _u);
  const d = _u[0] * _f[0] + _u[1] * _f[1] + _u[2] * _f[2]; for (let a = 0; a < 3; a++) _u[a] -= d * _f[a]; norm(_u);
  _r[0] = _f[1] * _u[2] - _f[2] * _u[1]; _r[1] = _f[2] * _u[0] - _f[0] * _u[2]; _r[2] = _f[0] * _u[1] - _f[1] * _u[0];
  F.t = t; F.speed = speed[i] + (speed[i + 1] - speed[i]) * fr;
  sampleTrack(track, t, F.body); gait.feet(t, F.feet, F.swing);
  // work: lunges at each bite, a shiver while pulling
  const lunge = lungeA(t) + lungeB(t) + 0.35 * pulse(t, 57.0, 57.15, 0.08);
  const tug = pulse(t, 11.47, 11.93, 0.05), tugB = pulse(t, 38.4, 39.08, 0.05), env = tug + tugB, shiver = Math.sin(TAU * 9 * t) * env;
  // gait
  const ph = TAU * F.body.g / 5.6, k = clamp(F.speed / 20, 0, 1);
  let lift = 0.07 * k * Math.sin(2 * ph), roll = 0.35 * D2R * k * Math.sin(ph) + 4 * D2R * tugB * Math.sin(TAU * 2.3 * t), pitch = 0.25 * D2R * k * Math.sin(2 * ph + 0.6);
  // every footfall sends a tiny shock through the body
  let a = 0, b = footfalls.length; while (a < b) { const m = (a + b) >> 1; if (footfalls[m].t <= t - 0.2) a = m + 1; else b = m; }
  for (; a < footfalls.length && footfalls[a].t <= t; a++) { const q = t - footfalls[a].t, s = Math.exp(-q / 0.045) * Math.sin(TAU * 17 * q); lift -= 0.035 * s; roll += (footfalls[a].leg % 2 ? 1 : -1) * 0.12 * D2R * s; pitch += 0.08 * D2R * s; }
  const yaw = lookYaw(t) * D2R + 1.6 * D2R * noise2(t * 0.45, 3.1) + 0.5 * D2R * env * Math.sin(TAU * 9 * t + 1);
  pitch += lookPitch(t) * D2R + 1.1 * D2R * noise2(t * 0.55, 7.7); roll += 0.8 * D2R * noise2(t * 0.35, 11.3);
  for (const [c, w, l, g] of REAR) { const x = Math.abs(t - c) / w; if (x < 1) { const b = Math.cos(x * Math.PI / 2) ** 2; lift += l * b; pitch += g * D2R * b; } }
  F.head.yaw = yaw; F.head.pitch = pitch; F.head.roll = roll;
  const up0 = lowerK(t) + lift, side = 0.05 * k * Math.sin(ph) + 0.05 * shiver;
  for (let c = 0; c < 3; c++) { eye[c] += _f[c] * lunge + _u[c] * up0 + _r[c] * side; fwd[c] = _f[c]; up[c] = _u[c]; right[c] = _r[c]; }
  rot(fwd, up, yaw); rot(right, up, yaw); rot(fwd, right, pitch); rot(up, right, pitch); rot(right, fwd, roll); rot(up, fwd, roll);
  F.exposure = exposure(t); F.focus = focus(t); F.aperture = aperture(t);
  F.indoor = Math.hypot(eye[0], eye[2]) < 26 ? 1 - smoothstep(4, 17, eye[1]) : eye[1] < -4 ? 1 : 0;
  F.load = t >= EV.CLUMP_GRAB && t < EV.CLUMP_DROP ? 'soil' : t >= EV.BREAD_GRAB && t < EV.FOOD_HANDOVER ? 'bread' : null;
  F.mandible = clamp(mandKeys(t) + (F.load ? 0.015 : 0.03) * noise2(t * 1.3, 5), 0, 1);
  // the load stays in place until it breaks loose, then follows the head
  held(F.loadPos);
  const src = F.load === 'soil' && t < EV.CLUMP_FREE + 0.12 ? digPoint : F.load === 'bread' && t < EV.BREAD_FREE + 0.12 ? nubPos : null;
  if (src) { const free = src === digPoint ? EV.CLUMP_FREE : EV.BREAD_FREE, w = t < free ? 0.12 * smoothstep(free - 0.55, free, t) : lerp(0.12, 1, smoother(0, 0.12, t - free)); for (let c = 0; c < 3; c++) F.loadPos[c] = lerp(src[c], F.loadPos[c], w); }
  antenna(t, -1, eye, fwd, up, right, F.antL, F.speed); antenna(t, 1, eye, fwd, up, right, F.antR, F.speed);
  return F;
}

const smp = (A, t, out) => { if (!ready) initJourney(); const x = clamp(t * RATE, 0, N - 1.001), i = Math.floor(x); return at3(A, i, x - i, out); };
export const viewerPos = (t, out) => { if (!ready) initJourney(); return smp(track.pos, t, out); };
export const viewerFwd = (t, out) => { if (!ready) initJourney(); return norm(smp(FW, t, out)); };
export const viewerEye = (t, out) => { if (!ready) initJourney(); return smp(E, t, out); };
