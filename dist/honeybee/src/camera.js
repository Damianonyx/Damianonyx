import * as THREE from 'three';
import { clamp, lerp, smooth, noise1 } from './util.js';
import { SF, sfPoint } from './layout.js';

// plain-array copies for the load-time key tables (the helpers below index arrays)
const sf = { c: SF.c.toArray(), n: SF.n.toArray(), up: SF.up.toArray(), right: SF.right.toArray() };
const sfp = (u, v, h) => sfPoint(u, v, h).toArray();

// ---------------------------------------------------------------------------
// The timeline. Everything is baked into tables at load: pose(t) is then a
// cheap lookup plus a few analytic living-motion terms. No clocks, no state.
// ---------------------------------------------------------------------------

export const DURATION = 45;

export const CUES = {
  TAKEOFF1: 4.95, SLOT_OUT: 7.62, LAND1: 21.6, SIP0: 23.75, SIP1: 25.0,
  TAKEOFF2: 25.98, WEB: 29.7, DROPS0: 29.9, DROPS1: 31.1, LAND2: 37.45,
  SLOT_IN: 38.9, KISS0: 41.55, KISS1: 42.95, END: 45,
};

// --- sampling -------------------------------------------------------------
const DT = 1 / 120;                 // table step, seconds
const T0 = -0.5, T1 = 45.5;
const N = Math.round((T1 - T0) / DT) + 1;
const idxOf = (t) => clamp((t - T0) / DT, 0, N - 1);

// --- small vector helpers (plain arrays, load-time only) -------------------
const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// --- position keys ---------------------------------------------------------
// v: explicit velocity (cm/s). stop: zero velocity. Others: Catmull-Rom.
const HOVER = add(add(sf.c, mul(sf.n, 24)), mul(sf.up, 2));   // 24 cm in front of the disc
const P = (t, p, o = {}) => ({ t, p, v: o.v, stop: !!o.stop });
const POS_KEYS = [
  // crawling over comb L, eyes 0.42 above the wax, heading -z and a little down
  P(0.0, [-2.18, 63.5, 13.4], { v: [0, -0.6, -1.6] }),
  P(1.2, [-2.18, 62.7, 11.0]),
  P(2.3, [-2.18, 62.2, 8.6]),
  P(3.2, [-2.18, 61.0, 6.6]),
  P(4.1, [-2.18, 60.6, 4.4]),
  P(4.8, [-2.18, 60.2, 3.2], { v: [0, -0.2, -1.0] }),
  // take-off and down the corridor to the bright slot
  P(5.3, [-1.3, 60.3, 2.2]),
  P(6.0, [-0.15, 57, -2.6]),
  P(6.7, [0.25, 50.6, -10.5]),
  P(7.3, [0.1, 44, -19.5]),
  P(7.62, [0, 41.9, -25.5]),
  P(7.95, [0, 43, -34]),
  // outdoors: reveal, down into the grass, under the branch, over the field
  P(8.6, [0, 54, -68]),
  P(9.3, [-8, 65, -122]),
  P(10.3, [-28, 44, -225]),
  P(11.25, [-16, 25, -330]),
  P(12.2, [14, 26, -435]),
  P(13.2, [26, 45, -545]),
  P(14.1, [4, 66, -645]),
  P(15.05, [-4, 60, -745]),
  P(16.0, [34, 74, -850]),
  P(17.0, [92, 92, -935]),
  P(18.0, [165, 101, -1000]),
  P(18.9, [226, 116, -1036]),
  // hover in front of the sunflower
  P(19.7, HOVER, { v: mul(sf.n, -1.2) }),
  P(20.3, add(add(HOVER, mul(sf.right, 1.6)), mul(sf.up, -0.8))),
  P(20.9, add(add(HOVER, mul(sf.n, -7)), mul(sf.right, -0.6))),
  P(21.35, sfp(-1.0, -3.9, 3.2)),
  P(21.62, sfp(-1.0, -3.7, 0.5), { stop: true }),
  // crawl over the disc, drink, take off
  P(22.3, sfp(-0.6, -2.7, 0.5)),
  P(23.1, sfp(0.1, -1.55, 0.48)),
  P(23.6, sfp(0.2, -1.03, 0.41), { stop: true }),
  P(25.0, sfp(0.2, -1.03, 0.41), { stop: true }),
  P(25.7, sfp(-0.3, -0.8, 0.62)),
  P(26.15, sfp(-0.6, -0.4, 3.5)),
  P(26.9, add(add(sf.c, mul(sf.n, 26)), [0, 12, -6])),
  // low over the stream, the web swerve, the dripping ledge, home
  P(27.5, [238, 118, -1128]),
  P(28.1, [176, 68, -1206]),
  P(28.8, [80, 33, -1250]),
  P(29.3, [-11, 37.5, -1282]),
  P(29.72, [-71, 23.6, -1318]),
  P(30.3, [-160, 34, -1334]),
  P(30.85, [-232, 46, -1330]),
  P(31.5, [-292, 70, -1285]),
  P(32.2, [-290, 94, -1150]),
  P(33.0, [-225, 98, -905]),
  P(34.0, [-130, 92, -610]),
  P(35.0, [-50, 80, -330]),
  P(35.8, [-12, 66, -165]),
  P(36.5, [0, 53, -82]),
  P(37.05, [0.4, 45.5, -47]),
  P(37.45, [0.4, 40.45, -34], { stop: true }),
  // walk in through the slot, along the floor, up onto comb L
  P(38.1, [0.5, 40.42, -31]),
  P(38.8, [0.1, 40.42, -27]),
  P(39.5, [-0.3, 40.42, -23]),
  P(40.1, [-1.1, 40.45, -19.6]),
  P(40.5, [-1.85, 40.95, -18.0]),
  P(40.9, [-2.16, 42.4, -17.0]),
  // on comb L again: the nectar exchange, then on across the honeycomb
  P(41.35, [-2.16, 43.6, -16.2], { stop: true }),
  P(43.3, [-2.16, 43.6, -16.2], { stop: true }),
  P(43.9, [-2.14, 44.2, -15.5]),
  P(44.6, [-2.14, 45.9, -14.1]),
  P(45.8, [-2.14, 49.0, -11.7]),
];

// --- orientation keys ------------------------------------------------------
// f: forward, u: up (world). "left/right" = turn about the up vector,
// "down" = tilt forward away from up. path: forward from the flight path.
const tilt = (f, u, deg) => { const k = dot(f, u), up = norm(sub(u, mul(f, k))), a = deg * Math.PI / 180; return add(mul(f, Math.cos(a)), mul(up, Math.sin(a))); };   // -deg = down
const turned = (f, u, deg) => { const a = deg * Math.PI / 180, U = norm(u), k = dot(f, U); return add(add(mul(f, Math.cos(a)), mul(cross(U, f), Math.sin(a))), mul(U, k * (1 - Math.cos(a)))); };   // +deg = to her left
const F = (x, y, z) => norm([x, y, z]);
const UP = [0, 1, 0];
const O = (t, f, u, o = {}) => ({ t, f, u, path: !!o.path, a: o.a ?? 1, b: o.b ?? 1 });

const ORI_KEYS = [
  // on comb L: up is +x, the wax runs away below the horizon
  O(0.0, tilt(F(0, -0.22, -1), [1, 0, 0], -14), [1, 0, 0]),
  O(1.4, turned(tilt(F(0, -0.22, -1), [1, 0, 0], -14), [1, 0, 0], 14), [1, 0, 0]),
  O(2.6, turned(tilt(F(0, -0.22, -1), [1, 0, 0], -22), [1, 0, 0], -10), [1, 0, 0]),
  O(3.6, tilt(F(0, -0.22, -1), [1, 0, 0], -12), [1, 0, 0]),
  O(4.6, tilt(F(0, -0.22, -1), [1, 0, 0], -5), [1, 0, 0]),
  // take-off, roll upright, down the corridor
  O(5.3, F(0.10, -0.12, -1), F(0.9, 0.45, 0)),
  O(6.0, F(0, -0.42, -1), F(0.25, 1, 0)),
  O(6.7, F(0, -0.55, -1), UP),
  O(7.3, F(0, -0.28, -1), UP),
  O(7.7, F(0, 0.02, -1), UP),
  O(8.2, UP, UP, { path: true, a: 0.5 }),                       // path from 8.2
  O(18.6, UP, UP, { path: true, b: 0.5 }),                      // to 18.6
  // hover and land on the disc
  O(18.9, norm(sub(add(sf.c, mul(sf.up, 0.8)), HOVER)), UP),
  O(21.0, norm(sub(add(sf.c, mul(sf.up, 0.8)), HOVER)), UP),
  O(21.35, norm(add(mul(sf.n, -0.55), mul(sf.up, 0.85))), norm(add(mul(sf.n, 0.7), mul(sf.up, 0.5)))),
  O(21.62, tilt(sf.up, sf.n, -16), sf.n),
  O(22.3, tilt(sf.up, sf.n, -16), sf.n),
  O(22.6, turned(tilt(sf.up, sf.n, -16), sf.n, 16), sf.n),
  O(23.2, turned(tilt(sf.up, sf.n, -16), sf.n, -6), sf.n),
  O(23.7, tilt(sf.up, sf.n, -34), sf.n),
  O(24.9, tilt(sf.up, sf.n, -34), sf.n),
  O(25.5, turned(tilt(sf.up, sf.n, -4), sf.n, 10), sf.n),
  // take-off, turn left, out over the stream
  O(26.1, norm(add(mul(sf.up, 1), mul(sf.n, 0.02))), norm(add(mul(sf.n, 0.8), [0, 0.5, 0]))),
  O(26.65, F(-0.22, -0.16, -1), norm(add(mul(sf.n, 0.2), [0, 0.9, 0]))),
  O(27.15, F(-0.62, -0.36, -0.78), UP),
  O(27.45, UP, UP, { path: true, a: 0.5 }),                      // path from 27.3
  O(36.6, UP, UP, { path: true, b: 0.5 }),                      // to 36.6
  // land on the board, walk in, up onto comb L, the exchange
  O(36.9, F(0, -0.30, 1), UP),
  O(37.45, F(0, -0.10, 1), UP),
  O(38.2, turned(tilt(F(0, -0.10, 1), UP, -8), UP, -9), UP),
  O(38.9, turned(F(0, -0.06, 1), UP, 8), UP),
  O(39.5, F(-0.1, -0.06, 1), UP),
  O(40.1, F(-0.55, 0.05, 0.85), F(0.12, 1, 0)),
  O(40.5, F(-0.45, 0.62, 0.62), F(0.65, 0.75, -0.1)),
  O(40.9, F(-0.05, 0.80, 0.62), F(1, 0.05, 0)),
  O(41.3, F(-0.30, 0.59, 0.75), [1, 0, 0]),
  O(43.0, F(-0.30, 0.59, 0.75), [1, 0, 0]),
  O(43.6, turned(F(0, 0.72, 0.72), [1, 0, 0], 12), [1, 0, 0]),
  O(44.5, F(-0.16, 0.74, 0.68), [1, 0, 0]),
  O(45.5, F(-0.16, 0.74, 0.68), [1, 0, 0]),
];

// --- lens keys (focus cm, aperture px at 1080p, exposure) ------------------
const LENS_KEYS = [
  [0, 1.9, 10, 1.45], [2.6, 1.5, 10, 1.45], [4.2, 2.2, 10, 1.45], [5.6, 7, 9, 1.4],
  [7.0, 11, 8, 1.1], [7.7, 25, 7, 0.62], [8.3, 70, 6, 0.80], [9.2, 160, 5, 1.0],
  [10.4, 60, 7, 1.0], [12.2, 45, 8, 1.1], [14, 45, 8, 1.1], [15.2, 60, 6, 1.05],
  [17, 90, 7, 1.0], [19.6, 24, 13, 1.0], [21, 16, 13, 1.0], [21.7, 1.8, 12, 1.0],
  [23.6, 0.62, 9, 1.0], [24.9, 0.62, 9, 1.0], [25.4, 2.2, 11, 1.0], [26.8, 60, 6, 1.0], [28.3, 90, 6, 1.0], [28.9, 110, 5, 1.0],
  [29.25, 62, 6, 1.0], [29.5, 26, 6, 1.0], [29.9, 18, 6, 1.0], [30.5, 17, 6, 1.0], [31.4, 15, 5, 1.0],
  [34, 13, 4.5, 1.05], [35.4, 22, 5, 1.05], [36.3, 40, 6, 1.0], [37.2, 9, 9, 1.0], [38, 3, 10, 1.1],
  [38.9, 3, 10, 1.4], [39.6, 2.6, 10, 1.45], [40.6, 1.6, 10, 1.45], [41.5, 0.72, 9, 1.4],
  [43, 0.72, 9, 1.4], [43.8, 1.8, 10, 1.45], [45, 2.2, 10, 1.45],
];

// --- wing power envelope: 0 walking, 1 flying --------------------------------
function wingPower(t) {
  const up = (a, b, x) => smooth(a, b, x);
  const dn = (a, b, x) => 1 - smooth(a, b, x);
  let p = 0;
  p = Math.max(p, up(4.95, 5.13, t) * dn(21.48, 21.60, t));   // take-off 1 .. landing 1
  p = Math.max(p, up(25.95, 26.13, t) * dn(37.33, 37.45, t)); // take-off 2 .. landing 2
  // 0.5 s pre-warm of the flight muscles before each take-off
  p = Math.max(p, 0.25 * smooth(4.45, 4.65, t) * dn(4.90, 4.95, t));
  p = Math.max(p, 0.25 * smooth(25.45, 25.65, t) * dn(25.90, 25.95, t));
  return p;
}

// --- Gaussian smoothing of a track ------------------------------------------
function gaussSmooth(arr, n, sigma, weight) {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = sigma(weight ? weight(i) : 1);
    const r = Math.max(1, Math.ceil(s * 3 / DT));
    let sw = 0;
    for (let k = -r; k <= r; k++) {
      const j = clamp(i + k, 0, n - 1);
      const w = Math.exp(-(k * DT) * (k * DT) / (2 * s * s));
      out[i] += arr[j] * w; sw += w;
    }
    out[i] /= sw;
  }
  return out;
}

// --- Hermite through the position keys --------------------------------------
function hermite(keys, t) {
  const n = keys.length;
  if (t <= keys[0].t) return keys[0].p.slice();
  if (t >= keys[n - 1].t) return keys[n - 1].p.slice();
  let i = 0; while (i < n - 2 && t > keys[i + 1].t) i++;
  const k0 = keys[i], k1 = keys[i + 1];
  const h = k1.t - k0.t, u = (t - k0.t) / h;
  // tangents: explicit v where given, else non-uniform Catmull-Rom from neighbours
  const tan = (k, km, kp) => {
    if (k.stop) return [0, 0, 0];
    if (k.v) return k.v;
    const a = km || k, b = kp || k;
    const dt = b.t - a.t;
    if (dt <= 0) return [0, 0, 0];
    return mul(sub(b.p, a.p), 1 / dt);
  };
  const m0 = tan(k0, keys[i - 1], k1), m1 = tan(k1, k0, keys[i + 2]);
  const u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  return [
    h00 * k0.p[0] + h10 * h * m0[0] + h01 * k1.p[0] + h11 * h * m1[0],
    h00 * k0.p[1] + h10 * h * m0[1] + h01 * k1.p[1] + h11 * h * m1[1],
    h00 * k0.p[2] + h10 * h * m0[2] + h01 * k1.p[2] + h11 * h * m1[2],
  ];
}

// --- bake -------------------------------------------------------------------
const pos = new Float64Array(N * 3);
const vel = new Float64Array(N * 3);
const acc = new Float64Array(N * 3);
const fwd = new Float64Array(N * 3);
const upv = new Float64Array(N * 3);
const flyW = new Float64Array(N);
const speedT = new Float64Array(N);
const quat = new Float64Array(N * 4);
const wingPhase = new Float64Array(N);
const wingFreq = new Float64Array(N);
const wingPow = new Float64Array(N);
const gaitPhase = new Float64Array(N);
const gaitPow = new Float64Array(N);

function bake() {
  // 1. raw position
  for (let i = 0; i < N; i++) {
    const p = hermite(POS_KEYS, T0 + i * DT);
    pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2];
  }
  // fly weight: 0 crawling, 1 flying (from the wing envelope, widened a touch)
  for (let i = 0; i < N; i++) flyW[i] = smooth(0.02, 0.6, wingPower(T0 + i * DT));
  // Gaussian smoothing: sigma 0.10 s flying, 0.05 s crawling
  const sig = (w) => lerp(0.05, 0.10, w);
  for (let c = 0; c < 3; c++) {
    const src = new Float64Array(N); for (let i = 0; i < N; i++) src[i] = pos[i * 3 + c];
    const sm = gaussSmooth(src, N, sig, (i) => flyW[i]);
    for (let i = 0; i < N; i++) pos[i * 3 + c] = sm[i];
  }
  // velocity, acceleration, speed
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
    const dt = (b - a) * DT;
    for (let c = 0; c < 3; c++) vel[i * 3 + c] = (pos[b * 3 + c] - pos[a * 3 + c]) / dt;
    speedT[i] = Math.hypot(vel[i * 3], vel[i * 3 + 1], vel[i * 3 + 2]);
  }
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
    const dt = (b - a) * DT;
    for (let c = 0; c < 3; c++) acc[i * 3 + c] = (vel[b * 3 + c] - vel[a * 3 + c]) / dt;
  }

  // 2a. path orientation: forward from a look-ahead, up banked into the turn
  const pathF = new Float64Array(N * 3), pathU = new Float64Array(N * 3);
  const tmpF = new THREE.Vector3(), tmpU = new THREE.Vector3(), tmpR = new THREE.Vector3();
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion();
  for (let i = 0; i < N; i++) {
    const t = T0 + i * DT;
    const j = clamp(Math.round(idxOf(t + 0.32)), 0, N - 1);
    tmpF.set(pos[j * 3] - pos[i * 3], pos[j * 3 + 1] - pos[i * 3 + 1], pos[j * 3 + 2] - pos[i * 3 + 2]);
    tmpF.y *= 0.75;                                  // flatten the look-ahead a little
    if (tmpF.lengthSq() < 1e-8) tmpF.set(0, 0, -1);
    tmpF.normalize();
    // lateral acceleration = component of a perpendicular to forward, in the horizontal plane
    const ax = acc[i * 3], az = acc[i * 3 + 2];
    const lat = Math.abs(tmpF.x * az - tmpF.z * ax); // |f x a| (horizontal)
    const roll = clamp(Math.atan(lat / 120), -42 * Math.PI / 180, 42 * Math.PI / 180);
    // bank: up tilts into the turn; with f=(0,0,-1) and a to the right (+x) the
    // expression is positive and a positive rotation about f tilts up towards +x
    const sign = (tmpF.x * az - tmpF.z * ax) >= 0 ? 1 : -1;
    tmpU.set(0, 1, 0);
    tmpR.crossVectors(tmpF, tmpU);
    if (tmpR.lengthSq() > 1e-8) {
      tmpR.normalize();
      q.setFromAxisAngle(tmpF, sign * roll);
      tmpU.applyQuaternion(q);
    }
    // at more than 80 cm/s pitch the head slightly down by 3 degrees
    if (speedT[i] > 80) {
      tmpR.crossVectors(tmpU, tmpF).normalize();
      q2.setFromAxisAngle(tmpR, 3 * Math.PI / 180);
      tmpF.applyQuaternion(q2);
    }
    tmpF.normalize(); tmpU.normalize();
    pathF[i * 3] = tmpF.x; pathF[i * 3 + 1] = tmpF.y; pathF[i * 3 + 2] = tmpF.z;
    pathU[i * 3] = tmpU.x; pathU[i * 3 + 1] = tmpU.y; pathU[i * 3 + 2] = tmpU.z;
  }

  // 2b. orientation keys: smoothstep between keys, then orthonormalise
  const keyF = new Float64Array(N * 3), keyU = new Float64Array(N * 3);
  const ok = ORI_KEYS;
  for (let i = 0; i < N; i++) {
    const t = T0 + i * DT;
    let a, b, u = 0;
    if (t <= ok[0].t) { a = b = ok[0]; }
    else if (t >= ok[ok.length - 1].t) { a = b = ok[ok.length - 1]; }
    else { let k = 0; while (k < ok.length - 2 && t > ok[k + 1].t) k++; a = ok[k]; b = ok[k + 1]; u = smooth(a.t, b.t, t); }
    let fa, ua, fb, ub;
    if (a.path) { fa = [pathF[i * 3], pathF[i * 3 + 1], pathF[i * 3 + 2]]; ua = [pathU[i * 3], pathU[i * 3 + 1], pathU[i * 3 + 2]]; }
    else { fa = a.f; ua = a.u; }
    if (b.path) { fb = [pathF[i * 3], pathF[i * 3 + 1], pathF[i * 3 + 2]]; ub = [pathU[i * 3], pathU[i * 3 + 1], pathU[i * 3 + 2]]; }
    else { fb = b.f; ub = b.u; }
    let f = mix3(fa, fb, u), up = mix3(ua, ub, u);
    // orthonormalise: right = f x up, up = right x f
    let r = cross(f, up);
    if (len(r) < 1e-6) r = cross(f, [0, 1, 0]);
    if (len(r) < 1e-6) r = [1, 0, 0];
    r = norm(r);
    up = norm(cross(r, f));
    f = norm(cross(up, r));
    keyF[i * 3] = f[0]; keyF[i * 3 + 1] = f[1]; keyF[i * 3 + 2] = f[2];
    keyU[i * 3] = up[0]; keyU[i * 3 + 1] = up[1]; keyU[i * 3 + 2] = up[2];
  }

  // 2c. to quaternions (camera looks along -z, y up)
  const m = new THREE.Matrix4();
  const rf = new THREE.Vector3(), ru = new THREE.Vector3(), rr = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    rf.set(-keyF[i * 3], -keyF[i * 3 + 1], -keyF[i * 3 + 2]);
    ru.set(keyU[i * 3], keyU[i * 3 + 1], keyU[i * 3 + 2]);
    rr.crossVectors(ru, rf).normalize();
    ru.crossVectors(rf, rr).normalize();
    m.makeBasis(rr, ru, rf);
    q.setFromRotationMatrix(m);
    quat[i * 4] = q.x; quat[i * 4 + 1] = q.y; quat[i * 4 + 2] = q.z; quat[i * 4 + 3] = q.w;
  }
  // smooth the quaternion track with a Gaussian, sign-aligned
  // align signs once, in place, before smoothing any component
  for (let i = 1; i < N; i++) {
    const d = quat[i * 4] * quat[(i - 1) * 4] + quat[i * 4 + 1] * quat[(i - 1) * 4 + 1] + quat[i * 4 + 2] * quat[(i - 1) * 4 + 2] + quat[i * 4 + 3] * quat[(i - 1) * 4 + 3];
    if (d < 0) for (let k = 0; k < 4; k++) quat[i * 4 + k] = -quat[i * 4 + k];
  }
  for (let c = 0; c < 4; c++) {
    const src = new Float64Array(N);
    for (let i = 0; i < N; i++) src[i] = quat[i * 4 + c];
    const sm = gaussSmooth(src, N, () => 0.13, null);
    for (let i = 0; i < N; i++) quat[i * 4 + c] = sm[i];
  }
  for (let i = 0; i < N; i++) {
    const l = Math.hypot(quat[i * 4], quat[i * 4 + 1], quat[i * 4 + 2], quat[i * 4 + 3]) || 1;
    quat[i * 4] /= l; quat[i * 4 + 1] /= l; quat[i * 4 + 2] /= l; quat[i * 4 + 3] /= l;
  }

  // 3. wing phase (running integral of 2 pi f), freq, power
  for (let i = 0; i < N; i++) {
    const t = T0 + i * DT;
    const p = wingPower(t);
    wingPow[i] = p;
    // freq: 228 hovering, up to 246 in climbs and hard turns, 214 gliding
    const climb = clamp(vel[i * 3 + 1] / 60, -1, 1);
    const turn = clamp(len([acc[i * 3], 0, acc[i * 3 + 2]]) / 420, 0, 1);
    let f = lerp(214, 228, clamp(p * 1.5, 0, 1));
    f += 18 * Math.max(0, climb) + 10 * turn;
    f = lerp(f, 228, p * 0.3);
    wingFreq[i] = f;
    if (i > 0) wingPhase[i] = wingPhase[i - 1] + 2 * Math.PI * f * DT;
  }
  // 4. gait phase (integrated step frequency), power
  for (let i = 0; i < N; i++) {
    const t = T0 + i * DT;
    const sp = speedT[i];
    const f = clamp(1.0 + 1.1 * sp, 1, 7);
    if (i > 0) gaitPhase[i] = gaitPhase[i - 1] + 2 * Math.PI * f * DT;
    gaitPow[i] = (1 - flyW[i]) * smooth(0, 1.2, sp);
  }
}
bake();

// --- pathNear grid ----------------------------------------------------------
// coarse grid of 20 cm cells holding sample indices of the outdoor path
const GRID = 20, GW = 200, GH = 200; // covers x -2000..2000, z -2000..0
const gridHead = new Int32Array(GW * GH).fill(-1);
const gridNext = new Int32Array(N).fill(-1);
const PATH_T0 = 7.7, PATH_T1 = 37.4;
for (let i = 0; i < N; i++) {
  const t = T0 + i * DT;
  if (t < PATH_T0 || t > PATH_T1) continue;
  const x = pos[i * 3], z = pos[i * 3 + 2];
  const gx = Math.floor((x + 2000) / GRID), gz = Math.floor((z + 2000) / GRID);
  if (gx < 0 || gx >= GW || gz < 0 || gz >= GH) continue;
  const c = gz * GW + gx;
  gridNext[i] = gridHead[c]; gridHead[c] = i;
}
// precomputed mask of cells holding a path sample within 220 cm of the cell centre:
// any query whose nearest sample is within 200 cm must touch a masked cell
const NEAR_R2 = 220 * 220;
const nearMask = new Uint8Array(GW * GH);
for (let gz = 0; gz < GH; gz++) {
  for (let gx = 0; gx < GW; gx++) {
    const cx = -2000 + (gx + 0.5) * GRID, cz = -2000 + (gz + 0.5) * GRID;
    let hit = 0;
    for (let dz = -11; dz <= 11 && !hit; dz++) {
      const zz = gz + dz; if (zz < 0 || zz >= GH) continue;
      for (let dx = -11; dx <= 11 && !hit; dx++) {
        const xx = gx + dx; if (xx < 0 || xx >= GW) continue;
        for (let i = gridHead[zz * GW + xx]; i !== -1; i = gridNext[i]) {
          const ddx = pos[i * 3] - cx, ddz = pos[i * 3 + 2] - cz;
          if (ddx * ddx + ddz * ddz <= NEAR_R2) { hit = 1; break; }
        }
      }
    }
    nearMask[gz * GW + gx] = hit;
  }
}
export function pathNear(x, z) {
  // fresh result every call: callers keep it
  const res = { d: 999, y: 0, t: -1 };
  if (x < -2000 || x > 2000 || z < -2000 || z > 0) return res;
  const gx = Math.floor((x + 2000) / GRID), gz = Math.floor((z + 2000) / GRID);
  // fast reject: no masked cell within 11 rings => nothing within 200 cm
  let any = 0;
  for (let dz = -11; dz <= 11 && !any; dz++) {
    const zz = gz + dz; if (zz < 0 || zz >= GH) continue;
    for (let dx = -11; dx <= 11 && !any; dx++) {
      const xx = gx + dx; if (xx < 0 || xx >= GW) continue;
      any = nearMask[zz * GW + xx];
    }
  }
  if (!any) return res;
  // search rings outward; ring 0 is the cell itself, rings 1..12 the moats around it
  let best = -1, bestD = 1e9, bestY = 0, bestT = -1;
  for (let ring = 0; ring <= 12; ring++) {
    if (ring > 0 && (ring - 1) * GRID > Math.sqrt(bestD)) break; // no closer cell can help
    const x0 = gx - ring, x1 = gx + ring, z0 = gz - ring, z1 = gz + ring;
    for (let xx = x0; xx <= x1; xx++) {
      if (xx < 0 || xx >= GW) continue;
      for (let zz = z0; zz <= z1; zz++) {
        if (zz < 0 || zz >= GH) continue;
        if (ring > 0 && xx > x0 && xx < x1 && zz > z0 && zz < z1) continue; // inner rings already done
        for (let i = gridHead[zz * GW + xx]; i !== -1; i = gridNext[i]) {
          const ddx = pos[i * 3] - x, ddz = pos[i * 3 + 2] - z;
          const d2 = ddx * ddx + ddz * ddz;
          if (d2 < bestD) { bestD = d2; best = i; bestY = pos[i * 3 + 1]; bestT = T0 + i * DT; }
        }
      }
    }
  }
  if (best < 0 || bestD > 200 * 200) return res;
  // two passes of the path (times more than 3 s apart) both within 1.3x of the
  // nearest distance: keep the lower one
  const dLim2 = bestD * 1.69;
  const r0 = Math.max(0, Math.floor((bestT - 3 - T0) / DT)), r1 = Math.min(N - 1, Math.ceil((bestT + 3 - T0) / DT));
  for (let i = 0; i < N; i++) {
    const t = T0 + i * DT;
    if (t >= PATH_T0 && t <= PATH_T1 && (i < r0 || i > r1)) {
      const ddx = pos[i * 3] - x, ddz = pos[i * 3 + 2] - z;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 <= dLim2 && pos[i * 3 + 1] < bestY) { bestD = d2; best = i; bestY = pos[i * 3 + 1]; bestT = t; }
    }
  }
  res.d = Math.sqrt(bestD); res.y = bestY; res.t = bestT;
  return res;
}

// --- interpolation helpers ---------------------------------------------------
function lerpTrack(arr, t, c) {
  const f = idxOf(t), i = Math.floor(f), u = f - i;
  const a = arr[i * 3 + c], b = arr[Math.min(N - 1, i + 1) * 3 + c];
  return a + (b - a) * u;
}
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
function quatAt(t, out) {
  const f = idxOf(t), i = Math.floor(f), u = f - i;
  const j = Math.min(N - 1, i + 1);
  _qa.set(quat[i * 4], quat[i * 4 + 1], quat[i * 4 + 2], quat[i * 4 + 3]);
  _qb.set(quat[j * 4], quat[j * 4 + 1], quat[j * 4 + 2], quat[j * 4 + 3]);
  return out.copy(_qa).slerp(_qb, u);
}
function trackAt(arr, t) {
  const f = idxOf(t), i = Math.floor(f), u = f - i;
  const j = Math.min(N - 1, i + 1);
  return arr[i] + (arr[j] - arr[i]) * u;
}

// --- lens: monotone (Fritsch-Carlson) interpolation, no overshoot -------------
function monotoneSlopes(xs, ys) {
  const n = xs.length, d = new Float64Array(n), m = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const tau = 3 / Math.sqrt(s); m[i] = tau * a * d[i]; m[i + 1] = tau * b * d[i]; }
  }
  return m;
}
const LENS = (() => {
  const xs = LENS_KEYS.map((k) => k[0]);
  const mk = (c) => { const ys = LENS_KEYS.map((k) => k[c]); return { xs, ys, m: monotoneSlopes(xs, ys) }; };
  return { focus: mk(1), ap: mk(2), ex: mk(3) };
})();
function lensEval(tr, t) {
  const { xs, ys, m } = tr;
  if (t <= xs[0]) return ys[0];
  if (t >= xs[xs.length - 1]) return ys[ys.length - 1];
  let i = 0; while (i < xs.length - 2 && t > xs[i + 1]) i++;
  const h = xs[i + 1] - xs[i], u = (t - xs[i]) / h;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * ys[i] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * ys[i + 1] + (u3 - u2) * h * m[i + 1];
}

export function lens(t) {
  return {
    focus: lensEval(LENS.focus, t),
    aperture: lensEval(LENS.ap, t),
    exposure: lensEval(LENS.ex, t),
  };
}

// --- fov ---------------------------------------------------------------------
function fovAt(t) {
  // 62 inside the hive, 58 outdoors, 60 on the flower, eased
  const inHive = 1 - smooth(7.4, 8.4, t);
  const onFlower = smooth(18.6, 19.4, t) * (1 - smooth(25.6, 26.4, t));
  let f = lerp(58, 62, inHive);
  f = lerp(f, 60, onFlower);
  return f;
}

// --- living motion -----------------------------------------------------------
const n1 = (x, s) => noise1(x, s);
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _e = new THREE.Euler();

export function wing(t) {
  const phase = trackAt(wingPhase, t);
  const freq = trackAt(wingFreq, t);
  const power = trackAt(wingPow, t);
  return { phase, freq, power };
}
export function gait(t) {
  return { phase: trackAt(gaitPhase, t), power: trackAt(gaitPow, t) };
}

const newPose = () => ({
  pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(),
  speed: 0, fly: 0, fov: 60,
});

export function pose(t, out) {
  const o = out || newPose();
  t = clamp(t, T0, T1);
  const f = idxOf(t), i = Math.floor(f), u = f - i, j = Math.min(N - 1, i + 1);
  // position
  o.pos.set(
    lerp(pos[i * 3], pos[j * 3], u),
    lerp(pos[i * 3 + 1], pos[j * 3 + 1], u),
    lerp(pos[i * 3 + 2], pos[j * 3 + 2], u),
  );
  // velocity from central differences of the table
  const a = Math.max(0, i - 1), b = Math.min(N - 1, j + 1);
  const dt = (b - a) * DT;
  o.vel.set((pos[b * 3] - pos[a * 3]) / dt, (pos[b * 3 + 1] - pos[a * 3 + 1]) / dt, (pos[b * 3 + 2] - pos[a * 3 + 2]) / dt);
  o.speed = o.vel.length();
  o.fly = lerp(flyW[i], flyW[j], u);
  o.fov = fovAt(t);
  // orientation
  quatAt(t, o.quat);

  const w = wing(t), g = gait(t);
  const wp = w.power, gp = g.power;
  // local axes
  _v.set(0, 1, 0).applyQuaternion(o.quat);          // up
  _v2.set(1, 0, 0).applyQuaternion(o.quat);         // right
  _v3.set(0, 0, -1).applyQuaternion(o.quat);        // forward

  // wingbeat vibration: 0.006 cm along up, 0.003 along right, rotation .0007 rad
  if (wp > 0.001) {
    const s = Math.sin(w.phase), c = Math.cos(w.phase);
    o.pos.addScaledVector(_v, 0.006 * wp * s);
    o.pos.addScaledVector(_v2, 0.003 * wp * c);
    _q.setFromAxisAngle(_v3, 0.0007 * wp * s);
    o.quat.multiply(_q);
  }

  // hovering: drift +-0.35 cm and +-0.8 deg, larger outdoors than in the corridor
  const hovering = o.fly * smooth(60, 25, o.speed); // eased: a hard switch would jolt the picture
  if (hovering > 0.001) {
    const amp = hovering * lerp(0.12, 0.35, smooth(7.5, 9.0, t)); // corridor vs outdoors
    const tt = t;
    const dx = n1(tt * 1.1, 11) * amp, dy = n1(tt * 0.9, 12) * amp, dz = n1(tt * 1.3, 13) * amp;
    o.pos.x += dx; o.pos.y += dy; o.pos.z += dz;
    const ry = n1(tt * 0.8, 14) * 0.8 * Math.PI / 180 * hovering;
    const rp = n1(tt * 1.0, 15) * 0.8 * Math.PI / 180 * hovering;
    _e.set(rp, ry, 0, 'YXZ');
    _q.setFromEuler(_e);
    o.quat.multiply(_q);
  }

  // turbulence in fast flight, outdoors only: +-0.5 cm, +-0.6 deg
  const surf = smooth(8, 9, t) * (1 - smooth(36.4, 37.2, t));
  const turb = o.fly * smooth(40, 90, o.speed) * surf;
  if (turb > 0.001) {
    const tt = t;
    o.pos.x += n1(tt * 2.1, 21) * 0.5 * turb;
    o.pos.y += n1(tt * 1.7, 22) * 0.5 * turb;
    o.pos.z += n1(tt * 2.5, 23) * 0.5 * turb;
    _e.set(n1(tt * 1.9, 24) * 0.6 * Math.PI / 180 * turb, n1(tt * 2.3, 25) * 0.6 * Math.PI / 180 * turb, n1(tt * 1.5, 26) * 0.6 * Math.PI / 180 * turb, 'YXZ');
    _q.setFromEuler(_e);
    o.quat.multiply(_q);
  }

  // crawling: tripod gait bob, sway, roll, pitch, scaled by smooth(0,1.2,speed)
  if (gp > 0.001) {
    const s = Math.sin(g.phase), c = Math.cos(g.phase);
    const bob = 0.012 * gp * s;     // the neck takes up most of the body's rocking
    const sway = 0.013 * gp * c;
    o.pos.addScaledVector(_v, bob);
    o.pos.addScaledVector(_v2, sway);
    _e.set(0.22 * Math.PI / 180 * gp * s, 0, 0.38 * Math.PI / 180 * gp * c, 'YXZ');
    _q.setFromEuler(_e);
    o.quat.multiply(_q);
  }
  // standing: slow breathing 0.004 cm
  o.pos.addScaledVector(_v, 0.004 * (1 - gp) * (1 - o.fly) * Math.sin(t * 2.2));

  // head: small quick saccades while crawling and drinking
  const headAmt = Math.max(gp, smooth(23.6, 23.9, t) * (1 - smooth(25.0, 25.3, t)));
  if (headAmt > 0.001) {
    // smooth noise shaped into holds and quick, rounded moves
    const hold = (x) => Math.tanh(2.2 * x) / Math.tanh(2.2), hy = hold(n1(t * 1.6, 31)), hp = hold(n1(t * 1.35, 32));
    const yaw = hy * 2.4 * Math.PI / 180 * headAmt;
    const pit = hp * 1.2 * Math.PI / 180 * headAmt;
    _e.set(pit, yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    o.quat.multiply(_q);
  }

  o.quat.normalize();
  return o;
}

// --- curtain: fade in 0..0.5, out 44.45..45 -----------------------------------
export function curtain(t) {
  return smooth(0, 0.5, t) * (1 - smooth(44.45, 45, t));
}

// --- pathNear is also used by scatterers at load; export the raw tables -------
export const _tables = { pos, vel, quat, N, DT, T0 };
