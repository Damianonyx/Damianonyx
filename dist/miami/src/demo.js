// src/demo.js
// Precomputed choreography for the attract-mode demo.
//
// Every car follows an exact smooth path that is a pure function of the
// timeline. Speeds, accelerations, slip angles, lean and wheel angles are all
// derived from that path so the result *looks* physical, but there is no
// physics integration, no collision response and no allocation in step().
//
// The player's path is baked on a 1 m progress grid from P = -32 to L + 700.
// Opponents are parameterised by the player's progress P: their progress is
// P + gap(P) (monotone cubic through keyframes) and their lateral offset is a
// keyframed function of P. A safety pass nudges opponents apart and away from
// the scripted road-works so the choreography never interpenetrates.

import { clamp, lerp, damp, smoothstep, wrapAngle } from './util.js';
import { TRACK } from './track.js';

export const DEMO_LENGTH = 45;

const GEAR_TOP = [17, 28, 40, 53, 66, 79, 104];
const GEAR_N = GEAR_TOP.length;
const P0 = -32;
const NITRO_ZONES = [[40, 170], [330, 650], [1170, 1300], [1420, 1520], [1800, 1870], [2275, 2420]];
// Opponent nitro windows, indexed [VERDE, AZUL, ROSSA, BLANCA], in player-P metres.
const OPP_NITRO = [[[2280, 2330]], [[500, 640]], [], []];
const OPP_OFFSET = [0, 0, -0.6, 0.8];

const _at = { x: 0, z: 0, tx: 0, tz: 0, rx: 0, rz: 0, h: 0, k: 0, line: 0, vmax: 0 };

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function lineAt(s) {
  s = TRACK.wrap(s);
  const f = s / TRACK.step;
  const i0 = Math.floor(f) % TRACK.n;
  const frac = f - Math.floor(f);
  const i1 = (i0 + 1) % TRACK.n;
  return TRACK.line[i0] * (1 - frac) + TRACK.line[i1] * frac;
}

function inZones(P, zones) {
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (P >= z[0] && P <= z[1]) return true;
  }
  return false;
}

// Cosine-ramped weight for a segment that is "flat" on [a, b] and blends to
// zero over ra metres before a and rb metres after b.
function segWeight(P, a, b, ra, rb) {
  if (P < a - ra || P > b + rb) return 0;
  if (ra > 0 && P < a) return 0.5 - 0.5 * Math.cos(Math.PI * (P - (a - ra)) / ra);
  if (rb > 0 && P > b) return 0.5 + 0.5 * Math.cos(Math.PI * (P - b) / rb);
  return 1;
}

// Cosine-interpolated keyframe chain -> function(P) -> value.
function keyEval(keys) {
  return function (p) {
    const n = keys.length;
    if (p <= keys[0][0]) return keys[0][1];
    if (p >= keys[n - 1][0]) return keys[n - 1][1];
    for (let i = 0; i < n - 1; i++) {
      if (p >= keys[i][0] && p <= keys[i + 1][0]) {
        const t = (p - keys[i][0]) / (keys[i + 1][0] - keys[i][0]);
        const w = 0.5 - 0.5 * Math.cos(Math.PI * t);
        return keys[i][1] + (keys[i + 1][1] - keys[i][1]) * w;
      }
    }
    return keys[n - 1][1];
  };
}

// Gaussian blur with reflection at the ends, in place.
function gaussSmooth(arr, sigma, N) {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let j = -r; j <= r; j++) {
    const w = Math.exp(-(j * j) / (2 * sigma * sigma));
    kernel[j + r] = w;
    sum += w;
  }
  for (let j = 0; j < kernel.length; j++) kernel[j] /= sum;
  const tmp = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let acc = 0;
    for (let j = -r; j <= r; j++) {
      let idx = i + j;
      if (idx < 0) idx = -idx;
      else if (idx >= N) idx = 2 * (N - 1) - idx;
      if (idx < 0) idx = 0; else if (idx >= N) idx = N - 1;
      acc += arr[idx] * kernel[j + r];
    }
    tmp[i] = acc;
  }
  arr.set(tmp);
}

// Fritsch-Carlson monotone cubic Hermite spline (no overshoot).
class MonotoneSpline {
  constructor(xs, ys) {
    this.xs = xs;
    this.ys = ys;
    const n = xs.length;
    const m = new Float64Array(n);
    const delta = new Float64Array(n - 1);
    for (let i = 0; i < n - 1; i++) delta[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
    m[0] = delta[0];
    m[n - 1] = delta[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (delta[i - 1] * delta[i] <= 0) {
        m[i] = 0;
      } else {
        const h0 = xs[i] - xs[i - 1];
        const h1 = xs[i + 1] - xs[i];
        const w1 = 2 * h1 + h0;
        const w2 = h1 + 2 * h0;
        m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
      }
    }
    this.m = m;
  }
  _seg(x) {
    const xs = this.xs;
    const n = xs.length;
    if (x <= xs[0]) return 0;
    if (x >= xs[n - 1]) return n - 2;
    let lo = 0, hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid; else hi = mid;
    }
    return lo;
  }
  eval(x) {
    const xs = this.xs, ys = this.ys, m = this.m, n = xs.length;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    const j = this._seg(x);
    const h = xs[j + 1] - xs[j];
    const t = (x - xs[j]) / h;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[j] + (t3 - 2 * t2 + t) * h * m[j] +
      (-2 * t3 + 3 * t2) * ys[j + 1] + (t3 - t2) * h * m[j + 1];
  }
  deriv(x) {
    const xs = this.xs, ys = this.ys, m = this.m, n = xs.length;
    if (x <= xs[0] || x >= xs[n - 1]) return 0;
    const j = this._seg(x);
    const h = xs[j + 1] - xs[j];
    const t = (x - xs[j]) / h;
    const t2 = t * t;
    return ((6 * t2 - 6 * t) / h) * ys[j] + (3 * t2 - 4 * t + 1) * m[j] +
      ((-6 * t2 + 6 * t) / h) * ys[j + 1] + (3 * t2 - 2 * t) * m[j + 1];
  }
}

// ---------------------------------------------------------------------------
// Opponent gap keyframes [playerP, gapMetres] — positive gap = ahead.
// Order: VERDE, AZUL, ROSSA, BLANCA.
// ---------------------------------------------------------------------------
const GAP_KEYS = [
  [[-32, 18], [100, 30], [500, 52], [1000, 44], [1400, 30], [1700, 17], [1900, 9],
   [2100, 7], [2200, 6.6], [2262, 4.6], [2290, 0.5], [2312, -3.2], [2333, -5.5],
   [2440, -10], [2560, -14]],
  [[-32, 18], [100, 26], [400, 38], [800, 27], [1050, 16], [1150, 9], [1210, 3],
   [1260, -4], [1330, -12], [1700, -20], [2333, -30], [2560, -34]],
  [[-32, 9], [60, 13], [200, 19], [380, 15], [480, 9.5], [545, 4.5], [590, -1.5],
   [650, -8], [800, -14], [1300, -34], [2333, -48], [2560, -52]],
  [[-32, 9], [40, 9.5], [90, 5], [150, -3], [230, -11], [600, -30], [1200, -52],
   [2333, -70], [2560, -74]]
];

// Opponent lateral keyframe segments. eval(p, i, prog) -> d.
const D_SEGS = [
  // VERDE: -3.2 until 160, then line; runs wide (+3.4) in the final corner.
  [
    { a: -32, b: 160, ra: 0, rb: 60, eval: () => -3.2 },
    { a: 160, b: 2215, ra: 60, rb: 40, eval: (p, i, prog) => lineAt(prog) * 0.78 },
    { a: 2215, b: 2330, ra: 25, rb: 50, eval: () => 3.4 }
  ],
  // AZUL: 3.2 until 160, then line offset 0 (special window handled later).
  [
    { a: -32, b: 160, ra: 0, rb: 60, eval: () => 3.2 },
    { a: 160, b: 1e9, ra: 60, rb: 0, eval: (p, i, prog) => lineAt(prog) * 0.78 }
  ],
  // ROSSA: -3.2 -> -1.2 -> -1.6 -> -2.2 -> line offset -0.6.
  [
    { a: -32, b: 200, ra: 0, rb: 0, eval: () => -3.2 },
    { a: 200, b: 330, ra: 0, rb: 0, eval: keyEval([[200, -3.2], [330, -1.2]]) },
    { a: 330, b: 500, ra: 0, rb: 0, eval: () => -1.2 },
    { a: 500, b: 540, ra: 0, rb: 0, eval: keyEval([[500, -1.2], [540, -1.6]]) },
    { a: 540, b: 640, ra: 0, rb: 0, eval: keyEval([[540, -1.6], [640, -2.2]]) },
    { a: 640, b: 1e9, ra: 0, rb: 0, eval: (p, i, prog) => lineAt(prog) * 0.78 - 0.6 }
  ],
  // BLANCA: 3.2 -> 3.6 until 260, then line offset +0.8.
  [
    { a: -32, b: 260, ra: 0, rb: 60, eval: keyEval([[-32, 3.2], [120, 3.6], [260, 3.6]]) },
    { a: 260, b: 1e9, ra: 60, rb: 0, eval: (p, i, prog) => lineAt(prog) * 0.78 + 0.8 }
  ]
];

// ---------------------------------------------------------------------------
// DemoDirector
// ---------------------------------------------------------------------------
export class DemoDirector {
  constructor(race) {
    this.race = race;
    this.dbg = { pace: 0, finishTime: 0, violations: 0, vmax: 0 };
    this.t = 0;
    this.curP = P0;
    this._hint = 0;
    this.P0 = P0;

    // Read the real grid so the first frame is exactly where race.js placed us.
    this.grid = [];
    const cars = race.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      this.grid.push({ progress: c.progress, d: c.d, x: c.x, z: c.z, h: c.h });
    }

    this._build();
    this._writeState(race, P0, 0);
  }

  // -------------------------------------------------------------------------
  _build() {
    const L = TRACK.length;
    const P1 = L + 700;
    const N = Math.round(P1 - P0) + 1;
    this.L = L;
    this.P1 = P1;
    this.N = N;

    const P = new Float64Array(N);
    for (let i = 0; i < N; i++) P[i] = P0 + i;
    this.gP = P;

    // Track samples along the player's progress grid.
    const hTrack = new Float64Array(N);
    const kTrack = new Float64Array(N);
    const base = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      TRACK.at(TRACK.wrap(P[i]), _at);
      hTrack[i] = _at.h;
      kTrack[i] = _at.k;
      base[i] = _at.line * 0.78;
    }
    this.hTrack = hTrack;
    this.kTrack = kTrack;
    this.base = base;

    // ---- (a) player lateral path d(P) ------------------------------------
    const playerSegs = [
      { a: -32, b: 200, ra: 0, rb: 60, eval: keyEval([[-32, 3.2], [60, 3.2], [75, 0.4], [120, 0.2], [200, 0.2]]) },
      { a: 300, b: 500, ra: 60, rb: 40, eval: () => -1.2 },
      { a: 540, b: 585, ra: 40, rb: 65, eval: () => 2.3 },
      { a: 1150, b: 1260, ra: 60, rb: 60, eval: (p, i) => clamp(base[i], -3.5, 3.5) },
      { a: 1310, b: 1340, ra: 40, rb: 60, eval: keyEval([[1310, -2.3], [1332, -2.3], [1340, 1.0]]) },
      { a: 1660, b: 1700, ra: 50, rb: 50, eval: (p, i) => Math.max(base[i], -1.0) },
      { a: 1970, b: 1995, ra: 40, rb: 40, eval: (p, i) => Math.min(base[i], 1.2) },
      { a: 2180, b: P1, ra: 60, rb: 0, eval: keyEval([[2180, -1.5], [2250, -1.5], [2270, -5.2], [2325, 0.5], [P1, 0.5]]) }
    ];
    const dPlayer = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const p = P[i];
      let acc = 0, wsum = 0;
      for (let s = 0; s < playerSegs.length; s++) {
        const seg = playerSegs[s];
        const w = segWeight(p, seg.a, seg.b, seg.ra, seg.rb);
        if (w <= 0) continue;
        acc += seg.eval(p, i) * w;
        wsum += w;
      }
      const baseW = Math.max(0, 1 - wsum);
      const tot = wsum + baseW;
      dPlayer[i] = tot > 0 ? (acc + base[i] * baseW) / tot : base[i];
    }
    this.dPlayer = dPlayer;

    // ---- opponent gap splines / progress ---------------------------------
    const oppGap = [], oppGapD = [], oppProg = [];
    for (let o = 0; o < 4; o++) {
      const keys = GAP_KEYS[o];
      const xs = new Float64Array(keys.length);
      const ys = new Float64Array(keys.length);
      for (let k = 0; k < keys.length; k++) { xs[k] = keys[k][0]; ys[k] = keys[k][1]; }
      const spl = new MonotoneSpline(xs, ys);
      const gap = new Float64Array(N);
      const gapD = new Float64Array(N);
      const prog = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        gap[i] = spl.eval(P[i]);
        gapD[i] = spl.deriv(P[i]);
        prog[i] = P[i] + gap[i];
      }
      oppGap.push(gap);
      oppGapD.push(gapD);
      oppProg.push(prog);
    }
    this.oppGap = oppGap;
    this.oppGapD = oppGapD;
    this.oppProg = oppProg;

    // ---- opponent lateral paths ------------------------------------------
    const oppD = [];
    for (let o = 0; o < 4; o++) {
      const segs = D_SEGS[o];
      const prog = oppProg[o];
      const off = OPP_OFFSET[o];
      const d = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const p = P[i];
        let acc = 0, wsum = 0;
        for (let s = 0; s < segs.length; s++) {
          const seg = segs[s];
          const w = segWeight(p, seg.a, seg.b, seg.ra, seg.rb);
          if (w <= 0) continue;
          acc += seg.eval(p, i, prog[i]) * w;
          wsum += w;
        }
        const baseW = Math.max(0, 1 - wsum);
        const tot = wsum + baseW;
        const bv = lineAt(prog[i]) * 0.78 + off;
        d[i] = tot > 0 ? (acc + bv * baseW) / tot : bv;
      }
      oppD.push(d);
    }
    this.oppD = oppD;

    // AZUL special window: keep |d_AZUL - d_player| >= 2.7 on the outer side.
    const dAzul = oppD[1];
    const outerS = new Float64Array(N);
    for (let i = 0; i < N; i++) outerS[i] = kTrack[i] >= 0 ? 1 : -1;
    gaussSmooth(outerS, 14, N);
    for (let i = 0; i < N; i++) {
      const p = P[i];
      if (p < 1080 || p > 1360) continue;
      const w = segWeight(p, 1120, 1300, 40, 60);
      if (w <= 0) continue;
      const outer = outerS[i];
      let az = dPlayer[i] + outer * 3.0;
      if (az > 7) { az = 7; dPlayer[i] = az - outer * 3.0; }
      else if (az < -7) { az = -7; dPlayer[i] = az - outer * 3.0; }
      dAzul[i] = dAzul[i] * (1 - w) + az * w;
    }

    // Smooth the player's path and clamp.
    gaussSmooth(dPlayer, 11, N);
    for (let i = 0; i < N; i++) dPlayer[i] = clamp(dPlayer[i], -6.8, 6.8);

    // ---- (b) player path heading / curvature -----------------------------
    const hPath = new Float64Array(N);
    const kPath = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const im = Math.max(0, i - 5), ip = Math.min(N - 1, i + 5);
      const span = ip - im;
      const dPrime = span > 0 ? (dPlayer[ip] - dPlayer[im]) / span : 0;
      const denom = 1 + kTrack[i] * dPlayer[i];
      hPath[i] = hTrack[i] - Math.atan2(dPrime, denom);
    }
    // Unwrap headings in place so linear sampling never crosses the ±π seam.
    for (let i = 1; i < N; i++) hPath[i] = hPath[i - 1] + wrapAngle(hPath[i] - hPath[i - 1]);
    for (let i = 0; i < N; i++) {
      const im = Math.max(0, i - 5), ip = Math.min(N - 1, i + 5);
      const span = ip - im;
      kPath[i] = span > 0 ? wrapAngle(hPath[ip] - hPath[im]) / span : 0;
    }
    gaussSmooth(kPath, 3, N);
    this.hPath = hPath;
    this.kPath = kPath;

    // ---- (c) speed profile + pace bisection ------------------------------
    const iFinish = Math.round(L - P0);
    const buildSpeed = (pace) => {
      const v = new Float64Array(N);
      const aLat = 31 * pace;
      for (let i = 0; i < N; i++) {
        const ak = Math.abs(kPath[i]);
        let vi = ak > 1e-5 ? Math.sqrt(aLat / ak) : 99;
        const cap = inZones(P[i], NITRO_ZONES) ? 99 : 92;
        if (vi > cap) vi = cap;
        v[i] = vi;
      }
      // Backward pass: braking limit (21 m/s^2).
      for (let i = N - 2; i >= 0; i--) {
        const vmax = Math.sqrt(v[i + 1] * v[i + 1] + 42);
        if (v[i] > vmax) v[i] = vmax;
      }
      // Forward pass: acceleration / drag / nitro limit.
      v[0] = 0;
      for (let i = 1; i < N; i++) {
        const vp = v[i - 1];
        const nit = inZones(P[i], NITRO_ZONES) ? 7 : 0;
        const acc = Math.min(12.5, 640 * pace / (vp + 1)) - 0.0007 * vp * vp + nit;
        const vmax = Math.sqrt(Math.max(0, vp * vp + 2 * acc));
        if (v[i] > vmax) v[i] = vmax;
      }
      gaussSmooth(v, 1.5, N);
      v[0] = 0;
      let t = 0;
      for (let i = 1; i <= iFinish; i++) {
        const den = v[i - 1] + v[i];
        if (den > 1e-6) t += 2 / den;
      }
      return { v, time: t };
    };

    let lo = 0.7, hi = 1.6;
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) * 0.5;
      const r = buildSpeed(mid);
      if (r.time > 40.0) lo = mid; else hi = mid;
    }
    const pace = (lo + hi) * 0.5;
    const final = buildSpeed(pace);
    const v = final.v;
    this.v = v;
    this.pace = pace;
    this.dbg.pace = pace;
    this.dbg.finishTime = final.time;
    let vmax = 0;
    for (let i = 0; i < N; i++) if (v[i] > vmax) vmax = v[i];
    this.dbg.vmax = vmax;

    // Cumulative time table T[P].
    const T = new Float64Array(N);
    T[0] = 0;
    for (let i = 1; i < N; i++) {
      const den = v[i - 1] + v[i];
      T[i] = T[i - 1] + (den > 1e-6 ? 2 / den : 0);
    }
    this.T = T;

    // ---- safety pass ------------------------------------------------------
    this._safetyPass();

    // ---- opponent path heading / curvature / speed / drift ----------------
    const oppHPath = [], oppKPath = [], oppBeta = [], oppSpeed = [];
    for (let o = 0; o < 4; o++) {
      const prog = oppProg[o];
      const d = oppD[o];
      const gapD = oppGapD[o];
      const dPrime = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const im = Math.max(0, i - 5), ip = Math.min(N - 1, i + 5);
        const span = ip - im;
        dPrime[i] = span > 0 ? (d[ip] - d[im]) / span : 0;
      }
      const hP = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        TRACK.at(TRACK.wrap(prog[i]), _at);
        const hT = _at.h, kT = _at.k;
        const Qp = 1 + gapD[i];
        const denom = Qp * (1 + kT * d[i]);
        hP[i] = hT - Math.atan2(dPrime[i], denom);
      }
      // Unwrap headings in place so linear sampling never crosses the ±π seam.
      for (let i = 1; i < N; i++) hP[i] = hP[i - 1] + wrapAngle(hP[i] - hP[i - 1]);
      const kP = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const im = Math.max(0, i - 1), ip = Math.min(N - 1, i + 1);
        const span = ip - im;
        TRACK.at(TRACK.wrap(prog[i]), _at);
        const kT = _at.k;
        const Qp = 1 + gapD[i];
        const ds = Math.hypot(Qp * (1 + kT * d[i]), dPrime[i]);
        kP[i] = span > 0 ? wrapAngle(hP[ip] - hP[im]) / span / Math.max(ds, 0.5) : 0;
      }
      gaussSmooth(kP, 3, N);

      const spd = new Float64Array(N);
      for (let i = 0; i < N; i++) spd[i] = v[i] * (1 + gapD[i]);

      // Drift attitude: 0.75 of the same curvature law at their own position.
      const raw = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const ak = Math.abs(kP[i]);
        let r = 0;
        if (ak > 1 / 105) r = clamp(kP[i] * 34, -0.5, 0.5);
        r *= 0.75;
        r *= smoothstep(760, 800, prog[i]);
        raw[i] = r;
      }
      const beta = new Float64Array(N);
      let b = 0;
      for (let i = 0; i < N; i++) {
        const target = raw[i];
        const tau = target > b ? 18 : 35;
        const a = Math.exp(-1 / tau);
        b = target + (b - target) * a;
        beta[i] = b;
      }
      oppHPath.push(hP);
      oppKPath.push(kP);
      oppBeta.push(beta);
      oppSpeed.push(spd);
    }
    this.oppHPath = oppHPath;
    this.oppKPath = oppKPath;
    this.oppBeta = oppBeta;
    this.oppSpeed = oppSpeed;

    // ---- (d) player drift attitude beta(P) -------------------------------
    const betaRaw = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const ak = Math.abs(kPath[i]);
      let r = 0;
      if (ak > 1 / 105) r = clamp(kPath[i] * 34, -0.5, 0.5);
      r *= smoothstep(760, 800, P[i]);
      betaRaw[i] = r;
    }
    const beta = new Float64Array(N);
    let bb = 0;
    for (let i = 0; i < N; i++) {
      const target = betaRaw[i];
      const tau = target > bb ? 18 : 35;
      const a = Math.exp(-1 / tau);
      bb = target + (bb - target) * a;
      beta[i] = bb;
    }
    this.beta = beta;

    // ---- derived per-index state -----------------------------------------
    this._derive(N, P, v, hPath, kPath, beta, pace, NITRO_ZONES, this);

    this.oppDer = [];
    for (let o = 0; o < 4; o++) {
      const der = {};
      this._derive(N, P, oppSpeed[o], oppHPath[o], oppKPath[o], oppBeta[o], pace, OPP_NITRO[o], der);
      this.oppDer.push(der);
    }
  }

  // -------------------------------------------------------------------------
  // Push opponents apart / away from road-works, smoothly, until clean.
  // -------------------------------------------------------------------------
  _safetyPass() {
    const N = this.N;
    const P = this.gP;
    const L = this.L;
    const obs = TRACK.obstacles;
    const dArr = [this.dPlayer, this.oppD[0], this.oppD[1], this.oppD[2], this.oppD[3]];
    const pArr = [P, this.oppProg[0], this.oppProg[1], this.oppProg[2], this.oppProg[3]];
    const push = [];
    for (let c = 0; c < 5; c++) push.push(new Float64Array(N));

    let violations = 0;
    for (let iter = 0; iter < 16; iter++) {
      for (let c = 0; c < 5; c++) push[c].fill(0);
      let count = 0;

      for (let i = 0; i < N; i++) {
        // Player vs opponents.
        for (let o = 0; o < 4; o++) {
          const dp = Math.abs(pArr[o + 1][i] - pArr[0][i]);
          if (dp < 5.2) {
            const dd = dArr[o + 1][i] - dArr[0][i];
            const ad = Math.abs(dd);
            if (ad < 2.45) {
              count++;
              const dir = dd >= 0 ? 1 : -1;
              push[o + 1][i] += dir * (2.45 - ad + 0.2);
            }
          }
        }
        // Opponent vs opponent.
        for (let a = 0; a < 4; a++) {
          for (let b = a + 1; b < 4; b++) {
            const dp = Math.abs(pArr[a + 1][i] - pArr[b + 1][i]);
            if (dp < 5.2) {
              const dd = dArr[b + 1][i] - dArr[a + 1][i];
              const ad = Math.abs(dd);
              if (ad < 2.45) {
                count++;
                const dir = dd >= 0 ? 1 : -1;
                const amt = (2.45 - ad + 0.2) * 0.5;
                push[b + 1][i] += dir * amt;
                push[a + 1][i] -= dir * amt;
              }
            }
          }
        }
        // Road-works: keep r + 1.25 lateral clearance within +/-3 m.
        for (let c = 0; c < 5; c++) {
          const prog = pArr[c][i];
          const d = dArr[c][i];
          for (let k = 0; k < obs.length; k++) {
            const ob = obs[k];
            for (let lap = 0; lap < 2; lap++) {
              const os = ob.s + lap * L;
              if (Math.abs(prog - os) < 3) {
                const dd = d - ob.d;
                const ad = Math.abs(dd);
                const need = ob.r + 1.25;
                if (ad < need) {
                  count++;
                  const dir = dd >= 0 ? 1 : -1;
                  push[c][i] += dir * (need - ad + 0.2);
                }
              }
            }
          }
        }
      }

      if (count === 0) { violations = 0; break; }
      for (let c = 1; c < 5; c++) {
        let any = false;
        for (let i = 0; i < N; i++) {
          if (push[c][i] !== 0) { dArr[c][i] += push[c][i]; any = true; }
        }
        if (any) {
          gaussSmooth(dArr[c], 10, N);
          for (let i = 0; i < N; i++) dArr[c][i] = clamp(dArr[c][i], -7.4, 7.4);
        }
      }
      violations = count;
    }
    this.dbg.violations = violations;
  }

  // -------------------------------------------------------------------------
  // Derive yawRate, steer, wheels, throttle, brake, nitro, gear, rpm, pitch,
  // roll and skid for one car from its precomputed path arrays.
  // -------------------------------------------------------------------------
  _derive(N, P, v, hPath, kPath, beta, pace, nitroZones, out) {
    const aLat = 31 * pace;
    const accel = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const im = Math.max(0, i - 1), ip = Math.min(N - 1, i + 1);
      const span = ip - im;
      const dvdp = span > 0 ? (v[ip] - v[im]) / span : 0;
      accel[i] = dvdp * v[i];
    }
    gaussSmooth(accel, 3, N);

    const yawRate = new Float64Array(N);
    const steer = new Float64Array(N);
    const wheelSteer = new Float64Array(N);
    const throttle = new Float64Array(N);
    const brake = new Float64Array(N);
    const boosting = new Float64Array(N);
    const skid = new Float64Array(N);
    const nitro = new Float64Array(N);
    const rpm = new Float64Array(N);
    const gear = new Float64Array(N);
    const pitch = new Float64Array(N);
    const roll = new Float64Array(N);

    let thr = 0, brk = 0, n = 1, g = 1, rp = 900, p = 0, pv = 0, r = 0, rv = 0;

    for (let i = 0; i < N; i++) {
      const V = v[i];
      const be = beta[i];
      const u = V * Math.cos(be);
      const dt = 1 / Math.max(V, 1);

      // Yaw rate from the body heading derivative.
      const im = Math.max(0, i - 1), ip = Math.min(N - 1, i + 1);
      const span = ip - im;
      const dhdp = span > 0
        ? wrapAngle((hPath[ip] + beta[ip]) - (hPath[im] + beta[im])) / span
        : 0;
      yawRate[i] = dhdp * V;

      // Steering: path steering minus counter-lock.
      const yawPath = V * kPath[i];
      const denom = Math.min(V / 8.5, 1.12 * aLat / Math.max(V, 6));
      let st = -yawPath / Math.max(denom, 0.2);
      st = clamp(st, -1, 1);
      st -= be * 0.9;
      st = clamp(st, -1, 1);
      steer[i] = st;
      wheelSteer[i] = -st * 0.5 * (1 - 0.55 * clamp(u / 60, 0, 1)) + be * 0.7;

      // Throttle / brake from smoothed longitudinal acceleration.
      const a = accel[i];
      const tT = a > 0 ? clamp(0.35 + a / 9, 0, 1) : 0;
      const bT = a < -4 ? clamp(-a / 20, 0, 1) : 0;
      thr = damp(thr, tT, 8, dt);
      brk = damp(brk, bT, 8, dt);
      throttle[i] = thr;
      brake[i] = brk;

      // Nitro.
      boosting[i] = (inZones(P[i], nitroZones) && u > 8) ? 1 : 0;
      if (i === 0) {
        n = 1;
      } else {
        if (inZones(P[i], nitroZones) && n > 0.02) {
          n -= 0.24 * dt;
        } else {
          let regen = 0.018;
          if (Math.abs(be) > 0.10) regen += 0.13 * Math.min(1, Math.abs(be) / 0.45);
          n += regen * dt;
        }
        n = clamp(n, 0.1, 1);
      }
      nitro[i] = n;

      // Skid: drift slip + launch wheelspin + brake lock.
      const launch = clamp(1 - (P[i] - P0) / 55, 0, 1);
      const brakeSkid = brk > 0.6 ? (brk - 0.6) * 0.8 : 0;
      skid[i] = clamp(Math.abs(be) * 2.6 + launch * 0.9 + brakeSkid, 0, 1);

      // Gearbox (7 speeds, 97% upshift, 55% hysteresis, rpm dip on shift).
      const uAbs = Math.abs(u);
      let gg = g;
      let shifted = false;
      if (gg < GEAR_N) {
        const lo = gg === 1 ? 0 : GEAR_TOP[gg - 2];
        const hi = GEAR_TOP[gg - 1];
        if ((uAbs - lo) / (hi - lo) > 0.97) { gg++; shifted = true; }
      }
      if (!shifted && gg > 1) {
        const lo = GEAR_TOP[gg - 2];
        const hi = GEAR_TOP[gg - 1];
        if ((uAbs - lo) / (hi - lo) < 0.55) gg--;
      }
      g = gg;
      gear[i] = g;
      const lo = g === 1 ? 0 : GEAR_TOP[g - 2];
      const hi = GEAR_TOP[g - 1];
      const frac = clamp((uAbs - lo) / (hi - lo), 0, 1);
      const moving = clamp(uAbs / 3, 0, 1);
      const rpmT = lerp(900, 8500 * (0.45 + 0.55 * frac), moving);
      rp = damp(rp, rpmT, 18, dt);
      if (i > 0 && gear[i] !== gear[i - 1]) rp *= 0.8;
      rpm[i] = rp;

      // Body attitude: critically damped springs, physics constants.
      const pitchT = a >= 0 ? (a / 11.5) * 0.022 : (a / 24) * 0.034;
      {
        const A = p - pitchT, B = pv + 9 * A, e = Math.exp(-9 * dt), t = A + B * dt;
        p = pitchT + t * e;
        pv = (B - 9 * t) * e;
      }
      pitch[i] = p;
      const rollT = u * yawRate[i] * 0.0016;
      {
        const A = r - rollT, B = rv + 8 * A, e = Math.exp(-8 * dt), t = A + B * dt;
        r = rollT + t * e;
        rv = (B - 8 * t) * e;
      }
      roll[i] = r;
    }

    out.yawRate = yawRate;
    out.steer = steer;
    out.wheelSteer = wheelSteer;
    out.throttle = throttle;
    out.brake = brake;
    out.boosting = boosting;
    out.skid = skid;
    out.nitro = nitro;
    out.rpm = rpm;
    out.gear = gear;
    out.pitch = pitch;
    out.roll = roll;
  }

  // -------------------------------------------------------------------------
  // Timeline -> progress. T is monotone; binary search with a moving hint.
  // -------------------------------------------------------------------------
  progressAtTime(t) {
    const T = this.T, N = this.N;
    if (t <= 0) return P0;
    if (t >= T[N - 1]) return this.P1;
    let lo = 0, hi = N - 1;
    const hint = this._hint;
    if (hint > 0 && hint < N - 1 && T[hint] <= t) lo = hint;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (T[mid] <= t) lo = mid; else hi = mid;
    }
    this._hint = lo;
    const dt = T[lo + 1] - T[lo];
    const f = dt > 1e-9 ? (t - T[lo]) / dt : 0;
    return P0 + lo + f;
  }

  // Linear sample of a precomputed array at progress P (no allocation).
  _sample(arr, P) {
    const f = P - P0;
    const N = this.N;
    if (f <= 0) return arr[0];
    if (f >= N - 1) return arr[N - 1];
    const i = Math.floor(f);
    const frac = f - i;
    return arr[i] + (arr[i + 1] - arr[i]) * frac;
  }

  // -------------------------------------------------------------------------
  // Write the full car state for every car at progress P.
  // -------------------------------------------------------------------------
  _writeState(race, P, dt) {
    const cars = race.cars;

    // ---- player ----
    const car = cars[0];
    if (car) {
      const d = this._sample(this.dPlayer, P);
      const hPath = this._sample(this.hPath, P);
      const be = this._sample(this.beta, P);
      const V = this._sample(this.v, P);
      const h = hPath + be;
      const u = V * Math.cos(be);
      const v = V * Math.sin(be);
      const sh = Math.sin(h), ch = Math.cos(h);
      const vx = u * sh - v * ch;
      const vz = u * ch + v * sh;

      TRACK.at(TRACK.wrap(P), _at);
      const x = _at.x + _at.rx * d;
      const z = _at.z + _at.rz * d;
      const s = TRACK.wrap(P);
      const idx = Math.floor(s / TRACK.step) % TRACK.n;

      car.x = x; car.z = z; car.h = wrapAngle(h);
      car.vx = vx; car.vz = vz;
      car.u = u; car.v = v; car.speed = V; car.slip = be;
      car.yawRate = this._sample(this.yawRate, P);
      car.steer = this._sample(this.steer, P);
      car.wheelSteer = this._sample(this.wheelSteer, P);
      car.wheelRot += u / 0.34 * dt;
      car.throttle = this._sample(this.throttle, P);
      car.brake = this._sample(this.brake, P);
      car.boosting = this._sample(this.boosting, P) > 0.5;
      car.drifting = car.drifting ? Math.abs(be) > 0.05 : Math.abs(be) > 0.13;
      car.skid = this._sample(this.skid, P);
      car.nitro = this._sample(this.nitro, P);
      car.rpm = this._sample(this.rpm, P);
      car.gear = Math.round(this._sample(this.gear, P));
      car.pitch = this._sample(this.pitch, P);
      car.roll = this._sample(this.roll, P);
      car.s = s; car.d = d; car.idx = idx; car.progress = P;
      car.wrongWay = false; car.hitT = 0; car.slipstream = 0;
      car.shiftT = 0; car.heave = 0;
      car._gripBlend = car.drifting ? 1 : 0;
      if (car.drifting) {
        car.driftTime = (car.driftTime || 0) + dt;
        car.driftScore = (car.driftScore || 0) + V * Math.abs(be) * dt * 10;
      } else {
        car.driftTime = 0;
        car.driftScore = 0;
      }
    }

    // ---- opponents ----
    for (let o = 0; o < 4; o++) {
      const c = cars[o + 1];
      if (!c) continue;
      const der = this.oppDer[o];
      const prog = this._sample(this.oppProg[o], P);
      const od = this._sample(this.oppD[o], P);
      const ohPath = this._sample(this.oppHPath[o], P);
      const obe = this._sample(this.oppBeta[o], P);
      const oV = this._sample(this.oppSpeed[o], P);
      const oh = ohPath + obe;
      const ou = oV * Math.cos(obe);
      const ov = oV * Math.sin(obe);
      const osh = Math.sin(oh), och = Math.cos(oh);
      const ovx = ou * osh - ov * och;
      const ovz = ou * och + ov * osh;

      TRACK.at(TRACK.wrap(prog), _at);
      const ox = _at.x + _at.rx * od;
      const oz = _at.z + _at.rz * od;
      const os = TRACK.wrap(prog);
      const oidx = Math.floor(os / TRACK.step) % TRACK.n;

      c.x = ox; c.z = oz; c.h = wrapAngle(oh);
      c.vx = ovx; c.vz = ovz;
      c.u = ou; c.v = ov; c.speed = oV; c.slip = obe;
      c.yawRate = this._sample(der.yawRate, P);
      c.steer = this._sample(der.steer, P);
      c.wheelSteer = this._sample(der.wheelSteer, P);
      c.wheelRot += ou / 0.34 * dt;
      c.throttle = this._sample(der.throttle, P);
      c.brake = this._sample(der.brake, P);
      c.boosting = this._sample(der.boosting, P) > 0.5;
      c.drifting = c.drifting ? Math.abs(obe) > 0.05 : Math.abs(obe) > 0.13;
      c.skid = this._sample(der.skid, P);
      c.nitro = this._sample(der.nitro, P);
      c.rpm = this._sample(der.rpm, P);
      c.gear = Math.round(this._sample(der.gear, P));
      c.pitch = this._sample(der.pitch, P);
      c.roll = this._sample(der.roll, P);
      c.s = os; c.d = od; c.idx = oidx; c.progress = prog;
      c.wrongWay = false; c.hitT = 0; c.slipstream = 0;
      c.shiftT = 0; c.heave = 0;
      c._gripBlend = c.drifting ? 1 : 0;
      if (c.drifting) {
        c.driftTime = (c.driftTime || 0) + dt;
        c.driftScore = (c.driftScore || 0) + oV * Math.abs(obe) * dt * 10;
      } else {
        c.driftTime = 0;
        c.driftScore = 0;
      }
    }
  }

  // -------------------------------------------------------------------------
  step(race, dt) {
    if (!race) race = this.race;
    if (!race) return;
    if (race.state === 'countdown') return;
    if (!(dt > 0)) return;
    this.t += dt;
    const t = (typeof race.raceTime === 'number' && isFinite(race.raceTime)) ? race.raceTime : this.t;
    const P = this.progressAtTime(t);
    this.curP = P;
    this._writeState(race, P, dt);
  }

  // Backwards-compatible alias (older race.js calls update()).
  update(race, dt) {
    this.step(race, dt);
  }
}
