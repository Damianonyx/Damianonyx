// src/track.js
// Closed centripetal Catmull-Rom circuit, resampled to uniform arc length.
// Pure logic: no DOM, no three, deterministic, runs in node.

import { clamp, wrapAngle } from './util.js';

const CONTROL_POINTS = [
  [0, -320], [0, -220], [2, -100], [0, 60], [-8, 220], [-2, 370],
  [26, 462], [112, 502], [206, 478], [250, 396], [230, 300], [256, 204],
  [326, 130], [348, 36], [296, -50], [226, -116], [224, -206], [284, -282],
  [286, -368], [212, -424], [110, -430], [28, -408]
];

const ALPHA = 0.5;
const SAMPLES_PER_SPAN = 320;
const _atTmp = {};

function dist2(ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  return dx * dx + dz * dz;
}

// Barry-Goldman centripetal Catmull-Rom evaluation at parameter t in [t1,t2].
function catmullRom(p0, p1, p2, p3, t0, t1, t2, t3, t, out) {
  const a1x = (t1 - t) / (t1 - t0) * p0[0] + (t - t0) / (t1 - t0) * p1[0];
  const a1z = (t1 - t) / (t1 - t0) * p0[1] + (t - t0) / (t1 - t0) * p1[1];
  const a2x = (t2 - t) / (t2 - t1) * p1[0] + (t - t1) / (t2 - t1) * p2[0];
  const a2z = (t2 - t) / (t2 - t1) * p1[1] + (t - t1) / (t2 - t1) * p2[1];
  const a3x = (t3 - t) / (t3 - t2) * p2[0] + (t - t2) / (t3 - t2) * p3[0];
  const a3z = (t3 - t) / (t3 - t2) * p2[1] + (t - t2) / (t3 - t2) * p3[1];

  const b1x = (t2 - t) / (t2 - t0) * a1x + (t - t0) / (t2 - t0) * a2x;
  const b1z = (t2 - t) / (t2 - t0) * a1z + (t - t0) / (t2 - t0) * a2z;
  const b2x = (t3 - t) / (t3 - t1) * a2x + (t - t1) / (t3 - t1) * a3x;
  const b2z = (t3 - t) / (t3 - t1) * a2z + (t - t1) / (t3 - t1) * a3z;

  out[0] = (t2 - t) / (t2 - t1) * b1x + (t - t1) / (t2 - t1) * b2x;
  out[1] = (t2 - t) / (t2 - t1) * b1z + (t - t1) / (t2 - t1) * b2z;
}

function boxSmooth(arr, n, window, passes) {
  let src = arr;
  let dst = new Float64Array(n);
  const half = Math.floor(window / 2);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = -half; j <= half; j++) {
        sum += src[(i + j + n) % n];
      }
      dst[i] = sum / window;
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  return src;
}

function computeRacingLine(px, pz, tx, tz, n, step) {
  const rx = new Float64Array(n);
  const rz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rx[i] = -tz[i];
    rz[i] = tx[i];
  }
  const d = new Float64Array(n);
  const limit = 6.3;
  for (let iter = 0; iter < 600; iter++) {
    const m = iter < 200 ? 16 : iter < 400 ? 8 : 4;
    for (let i = 0; i < n; i++) {
      const a = (i - m + n) % n;
      const b = (i + m) % n;
      const pax = px[a] + rx[a] * d[a];
      const paz = pz[a] + rz[a] * d[a];
      const pbx = px[b] + rx[b] * d[b];
      const pbz = pz[b] + rz[b] * d[b];
      const mx = (pax + pbx) * 0.5;
      const mz = (paz + pbz) * 0.5;
      const pix = px[i] + rx[i] * d[i];
      const piz = pz[i] + rz[i] * d[i];
      const dx = mx - pix;
      const dz = mz - piz;
      const delta = dx * rx[i] + dz * rz[i];
      d[i] += 0.35 * delta;
      if (d[i] > limit) d[i] = limit;
      else if (d[i] < -limit) d[i] = -limit;
    }
  }
  // Smooth the line.
  for (let pass = 0; pass < 4; pass++) {
    const tmp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = -2; j <= 2; j++) sum += d[(i + j + n) % n];
      tmp[i] = sum / 5;
    }
    d.set(tmp);
  }
  for (let i = 0; i < n; i++) {
    if (d[i] > limit) d[i] = limit;
    else if (d[i] < -limit) d[i] = -limit;
  }
  // Enforce no jump over 0.35 m between neighbours.
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const diff = d[j] - d[i];
      if (diff > 0.35) {
        const corr = (diff - 0.35) * 0.5;
        d[i] += corr;
        d[j] -= corr;
      } else if (diff < -0.35) {
        const corr = (diff + 0.35) * 0.5;
        d[i] += corr;
        d[j] -= corr;
      }
    }
    for (let i = 0; i < n; i++) {
      if (d[i] > limit) d[i] = limit;
      else if (d[i] < -limit) d[i] = -limit;
    }
  }
  return d;
}

function computeSpeedProfile(px, pz, tx, tz, line, n, step) {
  const pathX = new Float64Array(n);
  const pathZ = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const rx = -tz[i];
    const rz = tx[i];
    pathX[i] = px[i] + rx * line[i];
    pathZ[i] = pz[i] + rz * line[i];
  }
  const tpx = new Float64Array(n);
  const tpz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    let dx = pathX[b] - pathX[a];
    let dz = pathZ[b] - pathZ[a];
    const len = Math.hypot(dx, dz) || 1;
    tpx[i] = dx / len;
    tpz[i] = dz / len;
  }
  const hp = new Float64Array(n);
  for (let i = 0; i < n; i++) hp[i] = Math.atan2(tpx[i], tpz[i]);
  const kRaw = new Float64Array(n);
  const halfSpan = 4;
  const ds = 2 * halfSpan * step;
  for (let i = 0; i < n; i++) {
    const a = (i - halfSpan + n) % n;
    const b = (i + halfSpan) % n;
    const dh = wrapAngle(hp[b] - hp[a]);
    kRaw[i] = dh / ds;
  }
  const kLine = boxSmooth(kRaw, n, 5, 2);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ak = Math.abs(kLine[i]);
    v[i] = ak > 1e-6 ? Math.min(90, Math.sqrt(27 / ak)) : 90;
  }
  const brake = 24;
  for (let round = 0; round < 3; round++) {
    // Backward pass: braking limit.
    for (let i = n - 1; i >= 0; i--) {
      const j = (i + 1) % n;
      const vmax = Math.sqrt(v[j] * v[j] + 2 * brake * step);
      if (v[i] > vmax) v[i] = vmax;
    }
    // Forward pass: acceleration / drag limit.
    for (let i = 0; i < n; i++) {
      const j = (i - 1 + n) % n;
      const vj = v[j];
      const acc = Math.min(11.5, 620 / (vj + 1)) - 0.0007 * vj * vj;
      const vmax = Math.sqrt(Math.max(0, vj * vj + 2 * acc * step));
      if (v[i] > vmax) v[i] = vmax;
    }
  }
  return v;
}

export function coast(x, z) {
  const dW = x + 58 + 3.5 * Math.sin(z * 0.021) + 2 * Math.sin(z * 0.053 + 1.3);
  const dN = 590 - z + 4 * Math.sin(x * 0.018);
  const k = 40;
  const h = clamp(0.5 + 0.5 * (dN - dW) / k, 0, 1);
  return dN + (dW - dN) * h - k * h * (1 - h);
}

export function groundY(x, z) {
  const c = coast(x, z);
  if (c >= 34) return 0;
  if (c >= 0) {
    const t = 1 - c / 34;
    const s = t * t * (3 - 2 * t);
    return -0.6 * s;
  }
  const depth = -c;
  const y = -0.6 - 0.09 * depth;
  return y < -6 ? -6 : y;
}

function generateObstacles(track) {
  const { n, step, line } = track;
  const obstacles = [];
  function lineAt(s) {
    s = track.wrap(s);
    const f = s / step;
    const i0 = Math.floor(f) % n;
    const frac = f - Math.floor(f);
    const i1 = (i0 + 1) % n;
    return line[i0] * (1 - frac) + line[i1] * frac;
  }
  function place(s, type, mag) {
    const l = lineAt(s);
    const side = l >= 0 ? -1 : 1; // away from the racing line
    let d = side * mag;
    const dist = Math.abs(d - l);
    if (dist < 2.2) {
      const need = 2.2 - dist;
      d += side * need;
      if (Math.abs(d) > 7.6) d = side * 7.6;
    }
    if (Math.abs(d) > 7.6) d = side * 7.6;
    const p = track.point(s, d);
    const r = type === 'cone' ? 0.32 : type === 'barrel' ? 0.45 : 0.9;
    const solid = type !== 'cone';
    obstacles.push({ s, d, type, r, x: p.x, z: p.z, h: p.h, solid });
  }
  // Cluster 1: s ~ 560 (three cones in a taper + one striped barrier)
  place(550, 'cone', 4.2);
  place(556, 'cone', 4.9);
  place(562, 'cone', 5.6);
  place(570, 'barrier', 6.8);
  // Cluster 2: s ~ 1330 (four cones + two barrels)
  place(1316, 'cone', 4.2);
  place(1322, 'cone', 4.6);
  place(1328, 'cone', 5.0);
  place(1334, 'cone', 5.4);
  place(1340, 'barrel', 6.2);
  place(1346, 'barrel', 6.8);
  // Cluster 3: s ~ 1680 (cones taper + two striped barriers + barrel)
  place(1664, 'cone', 4.2);
  place(1670, 'cone', 4.7);
  place(1676, 'cone', 5.2);
  place(1682, 'cone', 5.7);
  place(1688, 'barrier', 6.4);
  place(1696, 'barrier', 7.0);
  place(1704, 'barrel', 6.0);
  // Cluster 4: s ~ 1980 (three cones + barrier)
  place(1972, 'cone', 4.2);
  place(1978, 'cone', 4.8);
  place(1984, 'cone', 5.4);
  place(1992, 'barrier', 6.6);
  return obstacles;
}

export function createTrack() {
  const N = CONTROL_POINTS.length;
  const dense = [];
  const tmp = [0, 0];
  for (let i = 0; i < N; i++) {
    const p0 = CONTROL_POINTS[(i - 1 + N) % N];
    const p1 = CONTROL_POINTS[i];
    const p2 = CONTROL_POINTS[(i + 1) % N];
    const p3 = CONTROL_POINTS[(i + 2) % N];
    const t0 = 0;
    const t1 = t0 + Math.sqrt(dist2(p0[0], p0[1], p1[0], p1[1]));
    const t2 = t1 + Math.sqrt(dist2(p1[0], p1[1], p2[0], p2[1]));
    const t3 = t2 + Math.sqrt(dist2(p2[0], p2[1], p3[0], p3[1]));
    for (let j = 0; j < SAMPLES_PER_SPAN; j++) {
      const t = t1 + (t2 - t1) * (j / SAMPLES_PER_SPAN);
      catmullRom(p0, p1, p2, p3, t0, t1, t2, t3, t, tmp);
      dense.push(tmp[0], tmp[1]);
    }
  }
  const M = dense.length / 2;
  const cum = new Float64Array(M + 1);
  cum[0] = 0;
  for (let i = 0; i < M; i++) {
    const j = (i + 1) % M;
    const dx = dense[2 * j] - dense[2 * i];
    const dz = dense[2 * j + 1] - dense[2 * i + 1];
    cum[i + 1] = cum[i] + Math.hypot(dx, dz);
  }
  const totalLen = cum[M];
  const n = Math.round(totalLen / 2);
  const step = totalLen / n;
  const px = new Float64Array(n);
  const pz = new Float64Array(n);
  let seg = 0;
  for (let i = 0; i < n; i++) {
    const target = i * step;
    while (seg < M - 1 && cum[seg + 1] < target) seg++;
    const segLen = cum[seg + 1] - cum[seg];
    const t = segLen > 1e-9 ? (target - cum[seg]) / segLen : 0;
    const j = (seg + 1) % M;
    px[i] = dense[2 * seg] + (dense[2 * j] - dense[2 * seg]) * t;
    pz[i] = dense[2 * seg + 1] + (dense[2 * j + 1] - dense[2 * seg + 1]) * t;
  }
  // Tangents by central differences.
  const tx = new Float64Array(n);
  const tz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    let dx = px[b] - px[a];
    let dz = pz[b] - pz[a];
    const len = Math.hypot(dx, dz) || 1;
    tx[i] = dx / len;
    tz[i] = dz / len;
  }
  // Heading and signed curvature (positive = left turn).
  const h = new Float64Array(n);
  for (let i = 0; i < n; i++) h[i] = Math.atan2(tx[i], tz[i]);
  const kRaw = new Float64Array(n);
  const halfSpan = 4;
  const ds = 2 * halfSpan * step;
  for (let i = 0; i < n; i++) {
    const a = (i - halfSpan + n) % n;
    const b = (i + halfSpan) % n;
    const dh = wrapAngle(h[b] - h[a]);
    kRaw[i] = dh / ds;
  }
  const k = boxSmooth(kRaw, n, 5, 2);
  // Racing line and speed profile.
  const line = computeRacingLine(px, pz, tx, tz, n, step);
  const vmax = computeSpeedProfile(px, pz, tx, tz, line, n, step);
  // Zones and checkpoints.
  const zones = [
    { name: 'ocean', from: 0, to: 760 },
    { name: 'point', from: 760, to: 1100 },
    { name: 'boulevard', from: 1100, to: 1750 },
    { name: 'calle', from: 1750, to: 2150 },
    { name: 'final', from: 2150, to: totalLen }
  ];
  const checkpoints = [390, 760, 1100, 1450, 1800, 2150];

  const track = {
    length: totalLen,
    n,
    step,
    half: 8.5,
    wall: 10.5,
    px, pz, tx, tz, k, line, vmax,
    checkpoints,
    zones,
    obstacles: [],
    coast,
    groundY,
    SEA_Y: -0.6,
    wrap(s) {
      s = s % totalLen;
      if (s < 0) s += totalLen;
      return s;
    },
    delta(a, b) {
      let d = this.wrap(b - a);
      if (d > totalLen * 0.5) d -= totalLen;
      return d;
    },
    at(s, out) {
      s = this.wrap(s);
      const f = s / step;
      let i0 = Math.floor(f);
      const frac = f - i0;
      i0 = i0 % n;
      const i1 = (i0 + 1) % n;
      const x = px[i0] + (px[i1] - px[i0]) * frac;
      const z = pz[i0] + (pz[i1] - pz[i0]) * frac;
      let ttx = tx[i0] + (tx[i1] - tx[i0]) * frac;
      let ttz = tz[i0] + (tz[i1] - tz[i0]) * frac;
      const tl = Math.hypot(ttx, ttz) || 1;
      ttx /= tl;
      ttz /= tl;
      const hh = Math.atan2(ttx, ttz);
      const rx = -ttz;
      const rz = ttx;
      const kk = k[i0] + (k[i1] - k[i0]) * frac;
      const ll = line[i0] + (line[i1] - line[i0]) * frac;
      const vv = vmax[i0] + (vmax[i1] - vmax[i0]) * frac;
      if (out) {
        out.x = x; out.z = z; out.tx = ttx; out.tz = ttz;
        out.rx = rx; out.rz = rz; out.h = hh; out.k = kk;
        out.line = ll; out.vmax = vv;
        return out;
      }
      return { x, z, tx: ttx, tz: ttz, rx, rz, h: hh, k: kk, line: ll, vmax: vv };
    },
    point(s, d, out) {
      const a = this.at(s, _atTmp);
      const x = a.x + a.rx * d;
      const z = a.z + a.rz * d;
      const h = a.h;
      if (out) {
        out.x = x; out.z = z; out.h = h;
        return out;
      }
      return { x, z, h };
    },
    project(x, z, hintIndex = -1) {
      let iBest = 0;
      if (hintIndex >= 0) {
        let best = Infinity;
        for (let o = -14; o <= 14; o++) {
          const i = ((hintIndex + o) % n + n) % n;
          const dx = x - px[i];
          const dz = z - pz[i];
          const d2 = dx * dx + dz * dz;
          if (d2 < best) { best = d2; iBest = i; }
        }
      } else {
        let best = Infinity;
        for (let i = 0; i < n; i += 4) {
          const dx = x - px[i];
          const dz = z - pz[i];
          const d2 = dx * dx + dz * dz;
          if (d2 < best) { best = d2; iBest = i; }
        }
        const center = iBest;
        best = Infinity;
        for (let o = -4; o <= 4; o++) {
          const i = ((center + o) % n + n) % n;
          const dx = x - px[i];
          const dz = z - pz[i];
          const d2 = dx * dx + dz * dz;
          if (d2 < best) { best = d2; iBest = i; }
        }
      }
      let bestS = 0, bestD = 0, bestDist2 = Infinity;
      for (let segIdx = 0; segIdx < 2; segIdx++) {
        const i0 = segIdx === 0 ? (iBest - 1 + n) % n : iBest;
        const i1 = (i0 + 1) % n;
        const ax = px[i0], az = pz[i0];
        const bx = px[i1], bz = pz[i1];
        const abx = bx - ax, abz = bz - az;
        const apx = x - ax, apz = z - az;
        const ab2 = abx * abx + abz * abz;
        let t = ab2 > 1e-9 ? (apx * abx + apz * abz) / ab2 : 0;
        t = clamp(t, 0, 1);
        const cx = ax + abx * t;
        const cz = az + abz * t;
        const dx = x - cx;
        const dz = z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDist2) {
          bestDist2 = d2;
          const sRaw = (i0 + t) * step;
          bestS = this.wrap(sRaw);
          const len = Math.sqrt(ab2);
          const ttx = abx / len;
          const ttz = abz / len;
          const rx = -ttz;
          const rz = ttx;
          bestD = dx * rx + dz * rz;
        }
      }
      return { s: bestS, d: bestD, i: iBest };
    }
  };

  track.obstacles = generateObstacles(track);
  return track;
}

export const TRACK = createTrack();
export const SEA_Y = TRACK.SEA_Y;
