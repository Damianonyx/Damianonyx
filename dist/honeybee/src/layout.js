// The world, in centimetres, y up. Everything the flight needs to know about
// where things stand is exported from here, so no other module hard-codes a
// place. The stream is the only expensive part: its centre line is baked into a
// polyline at load and queried by projection onto segments.
import * as THREE from 'three';
import { clamp, lerp, smooth, vnoise, noise2 } from './util.js';

// ---------------------------------------------------------------------------
// Sky and wind
// ---------------------------------------------------------------------------
export const SUN = new THREE.Vector3(-0.78, 0.30, -0.55).normalize();
export const WIND = [0.8, 0.6]; // xz, normalised

// ---------------------------------------------------------------------------
// The stream: a smooth curve through four points, extended straight on.
// ---------------------------------------------------------------------------
const STREAM_PTS = [
  [200, -1195],
  [80, -1250],
  [-60, -1305],
  [-190, -1335],
];
const STREAM_HALF = 60;   // water half-width
const STREAM_BED = -22;   // deepest bed
const BANK = 45;          // banks rise to the meadow over this much

// Catmull-Rom through the control points, sampled finely, then extended.
function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

const SP = []; // polyline points [x, z]
{
  const P = STREAM_PTS;
  // the point `len` beyond b on the line from a
  const ext = (a, b, len) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    return [b[0] + (dx / l) * len, b[1] + (dz / l) * len];
  };
  // straight run-in, the curve itself, straight run-out
  const first = ext(P[1], P[0], 700), last = ext(P[2], P[3], 700), step = 5;
  const line = (u, v) => { const n = Math.ceil(Math.hypot(v[0] - u[0], v[1] - u[1]) / step); for (let k = 0; k < n; k++) SP.push([lerp(u[0], v[0], k / n), lerp(u[1], v[1], k / n)]); };
  const mirror = (u, v) => [2 * u[0] - v[0], 2 * u[1] - v[1]];
  const q = [mirror(P[0], P[1]), ...P, mirror(P[3], P[2])];
  line(first, P[0]);
  for (let i = 0; i < q.length - 3; i++) {
    const [u, v, c, d] = [q[i], q[i + 1], q[i + 2], q[i + 3]];
    const n = Math.max(2, Math.ceil(Math.hypot(c[0] - v[0], c[1] - v[1]) / step));
    for (let k = 0; k < n; k++) SP.push(catmull(u, v, c, d, k / n));
  }
  line(P[3], last);
  SP.push(last);
}

// Cumulative arc length along the polyline.
const SL = new Float64Array(SP.length);
for (let i = 1; i < SP.length; i++) SL[i] = SL[i - 1] + Math.hypot(SP[i][0] - SP[i - 1][0], SP[i][1] - SP[i - 1][1]);
const STREAM_LEN = SL[SL.length - 1];

// A coarse grid of segment indices so a query only tests the segments near it.
// (cells are wider than the whole channel, so the nine around a point always hold its nearest segment)
const CELL = 130;
const GX0 = -1400, GZ0 = -2000, GW = 20, GH = 14;
let gridLists = null;
{
  const buckets = new Map();
  for (let i = 0; i < SP.length - 1; i++) {
    const a = SP[i], b = SP[i + 1];
    const x0 = Math.floor((Math.min(a[0], b[0]) - GX0) / CELL), x1 = Math.floor((Math.max(a[0], b[0]) - GX0) / CELL);
    const z0 = Math.floor((Math.min(a[1], b[1]) - GZ0) / CELL), z1 = Math.floor((Math.max(a[1], b[1]) - GZ0) / CELL);
    for (let gx = x0; gx <= x1; gx++)
      for (let gz = z0; gz <= z1; gz++) {
        const key = gz * GW + gx;
        let list = buckets.get(key);
        if (!list) buckets.set(key, (list = []));
        list.push(i);
      }
  }
  // Keep the lists themselves in a parallel array of arrays.
  gridLists = buckets;
}

/** Nearest point on the stream centre line: returns [distance across (signed), distance along]. */
function streamQuery(x, z) {
  const gx = clamp(Math.floor((x - GX0) / CELL), 0, GW - 1);
  const gz = clamp(Math.floor((z - GZ0) / CELL), 0, GH - 1);
  let best = Infinity, bestS = 0, bestD = 0;
  // Test the segments in the cell and its eight neighbours; the line is dense
  // enough that the nearest segment is always in one of them.
  for (let oz = -1; oz <= 1; oz++)
    for (let ox = -1; ox <= 1; ox++) {
      const ix = gx + ox, iz = gz + oz;
      if (ix < 0 || iz < 0 || ix >= GW || iz >= GH) continue;
      const list = gridLists.get(iz * GW + ix);
      if (!list) continue;
      for (let k = 0; k < list.length; k++) {
        const i = list[k];
        const a = SP[i], b = SP[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const l2 = dx * dx + dz * dz;
        let t = l2 > 0 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l2 : 0;
        t = clamp(t);
        const px = a[0] + dx * t, pz = a[1] + dz * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < best) {
          best = d2;
          bestS = SL[i] + Math.sqrt(l2) * t;
          // Signed: left of the flow direction (which runs towards -x) is +.
          bestD = Math.sqrt(d2) * ((x - px) * dz - (z - pz) * dx >= 0 ? -1 : 1);
        }
      }
    }
  if (best === Infinity) {
    // Far outside the grid: fall back to the nearest endpoint region.
    const a = SP[0], b = SP[SP.length - 1];
    const d0 = (x - a[0]) ** 2 + (z - a[1]) ** 2, d1 = (x - b[0]) ** 2 + (z - b[1]) ** 2;
    const p = d0 < d1 ? a : b;
    best = Math.min(d0, d1);
    bestS = d0 < d1 ? 0 : STREAM_LEN;
    bestD = Math.sqrt(best);
  }
  return [bestD, bestS];
}

/** Signed distance across the stream (positive to the left of the flow). */
export function streamDist(x, z) {
  return streamQuery(x, z)[0];
}
/** Distance along the stream from its upstream end (flow runs towards -x). */
export function streamS(x, z) {
  return streamQuery(x, z)[1];
}
/** A point on the centre line: s along from the upstream end, d across. */
export function streamPoint(s, d) {
  s = clamp(s, 0, STREAM_LEN);
  let lo = 0, hi = SL.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (SL[mid] <= s) lo = mid;
    else hi = mid;
  }
  const t = (s - SL[lo]) / Math.max(1e-9, SL[hi] - SL[lo]);
  const a = SP[lo], b = SP[hi];
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
  // Left of the flow direction.
  return [a[0] + dx * t + (-dz / l) * d, a[1] + dz * t + (dx / l) * d];
}

// ---------------------------------------------------------------------------
// Ground height: soft undulation, flattened at the hive, minus the channel.
// ---------------------------------------------------------------------------
function meadow(x, z) {
  // Long swells plus a finer ripple; both are smooth value noise.
  let h = noise2(x * 0.0016, z * 0.0016, 11, 1) * 3.4;
  h += noise2(x * 0.004 + 31, z * 0.004 - 17, 23, 1) * 1.5;
  h += noise2(x * 0.016, z * 0.016, 37, 1) * 0.55;
  return h;
}

/** Height of the ground (or stream bed) at a world position. */
export function groundY(x, z) {
  let h = meadow(x, z);
  // Flatten to zero within 60 cm of the hive, blending over the next 60 cm.
  const hd = Math.hypot(x, z);
  h *= smooth(60, 120, hd);
  // The channel.
  const [d, s] = streamQuery(x, z);
  const ad = Math.abs(d);
  if (ad < STREAM_HALF + BANK) {
    const bed = STREAM_BED + 17 * (ad / STREAM_HALF) ** 2 + noise2(x * 0.05, z * 0.05, 51, 1) * 1.6;
    const bank = smooth(STREAM_HALF, STREAM_HALF + BANK, ad);
    h = lerp(bed, h, bank);
  }
  return h;
}

/** Ground normal, by central differences (the height field is C1). */
export function groundN(x, z, out = new THREE.Vector3()) {
  const e = 0.5;
  const hx = groundY(x + e, z) - groundY(x - e, z);
  const hz = groundY(x, z + e) - groundY(x, z - e);
  return out.set(-hx / (2 * e), 1, -hz / (2 * e)).normalize();
}

// ---------------------------------------------------------------------------
// The hive: a wooden box at the origin.
// ---------------------------------------------------------------------------
export const HIVE = {
  x0: -24, x1: 24, ox: 24, z0: -27, z1: 27, y0: 38, y1: 92, wall: 2,
  ix: 22, iz: 25, floor: 40, ceil: 90,
  slot: { x: 10, y0: 40, y1: 43.2 },
  board: { x: 13, z0: -40, z1: -27, y: 40 },
  comb: { x: 2.6, z: 21, y0: 40.7, y1: 88, pitch: 0.54, depth: 1.1 },
};

/** True inside the interior box or in the entrance tunnel. */
export function insideHive(x, y, z) {
  if (x > -HIVE.ix && x < HIVE.ix && y > HIVE.floor && y < HIVE.ceil && z > -HIVE.iz && z < HIVE.iz) return true;
  // The slot tunnel through the front wall.
  if (z > -26 && z < -HIVE.iz && Math.abs(x) < HIVE.slot.x && y > HIVE.slot.y0 && y < HIVE.slot.y1) return true;
  return false;
}

// ---------------------------------------------------------------------------
// The sunflower: the hero flower at the end of the outbound flight.
// ---------------------------------------------------------------------------
const SF_C = new THREE.Vector3(285, 117, -1075);
const SF_N = new THREE.Vector3(-0.80, 0.42, 0.42).normalize();
// World up projected onto the disc plane.
const SF_UP = new THREE.Vector3(0, 1, 0).addScaledVector(SF_N, -SF_N.y).normalize();
// right = up x n: for someone in front of the face (on the +n side) looking
// back along -n with world up on top, this points to their right.
const SF_RIGHT = new THREE.Vector3().crossVectors(SF_UP, SF_N).normalize();

export const SF = { c: SF_C, n: SF_N, up: SF_UP, right: SF_RIGHT, r: 7.5 };

/** Height of the disc dome above its plane, at radius r. */
export function discHeight(r) {
  const R = SF.r;
  if (r < R) {
    const dome = 1.5 * (1 - (r / R) ** 2);
    const dip = 0.35 * Math.exp(-((r / 1.8) ** 2));
    return dome - dip;
  }
  // Beyond the rim: fall away smoothly to slightly negative.
  const t = r - R;
  return -0.35 * (1 - Math.exp(-t * t * 0.08)) - 0.02 * t;
}

/** World point at disc coordinates (u along right, v along up, h above the dome). */
export function sfPoint(u, v, h = 0, out = new THREE.Vector3()) {
  const r = Math.hypot(u, v);
  return out.copy(SF_C)
    .addScaledVector(SF_RIGHT, u)
    .addScaledVector(SF_UP, v)
    .addScaledVector(SF_N, discHeight(r) + h);
}

/** The dome's outward world normal at disc coordinates (u, v). */
export function sfNormal(u, v, out = new THREE.Vector3()) {
  const r = Math.hypot(u, v);
  const e = 0.02;
  const h0 = discHeight(r);
  const h1 = discHeight(r + e);
  const slope = r > 1e-6 ? (h1 - h0) / e : 0;
  // Gradient in the disc plane points along (u, v).
  const gx = r > 1e-6 ? (slope * u) / r : 0;
  const gy = r > 1e-6 ? (slope * v) / r : 0;
  return out.copy(SF_N)
    .addScaledVector(SF_RIGHT, -gx)
    .addScaledVector(SF_UP, -gy)
    .normalize();
}

// ---------------------------------------------------------------------------
// The spider web, the dripping ledge and the low branch.
// ---------------------------------------------------------------------------
export const WEB = {
  c: new THREE.Vector3(-72, 44, -1306),
  n: new THREE.Vector3(0.92, 0, 0.38).normalize(),
  r: 19,
};
export const DRIP = {
  c: new THREE.Vector3(-190, 95, -1335),
  x0: -250,
  x1: -130,
};
export const BRANCH = {
  c: new THREE.Vector3(5, 95, -650),
  trunk: new THREE.Vector3(-150, 0, -700),
};

// ---------------------------------------------------------------------------
// The meadow and the flower field, for scatterers.
// ---------------------------------------------------------------------------
export const MEADOW = { x0: -400, x1: 700, z0: -1500, z1: 200 };
export const FIELD = { x0: 40, x1: 460, z0: -1330, z1: -880 };

/** Where her tongue goes: the nectar in the floret and the mouth of the bee
 *  she feeds. Filled in by the modules that own them. */
export const TASTE = { nectar: new THREE.Vector3(), mouth: new THREE.Vector3() };
