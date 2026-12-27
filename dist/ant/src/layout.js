import { rng, clamp, sat, lerp, mix, smoothstep, smin, smax, noise2, noise3, fbm2, fbm3, worley3, V } from './core.js';

// ---- constants ----------------------------------------------------------
const PI = Math.PI;
export const SUN = (() => { const v = [-0.56, 0.68, -0.57]; const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; })();
export const MOUND = { cx: 0, cz: 0, craterR: 20, craterH: 12, rimH: 22, rimR: 98 };

// TUNNELS name -> [x,y,z,r]
export const TUNNELS = {
  S:  [[66,-60,-24,9],[54,-53,-8,8],[42,-43,6,7.5],[30,-32,12,8],[18,-20,11,7.5],[8,-8,5,8],[2,4,1,8.5],[0,14,0,9.5],[0,26,0,14]],
  G:  [[232,-92,96,8.5],[204,-88,84,8.5],[176,-84,70,8.5],[164,-82,62,8],[152,-79,58,8],[138,-76,48,8],[124,-73,38,9]],
  T2: [[96,-73,14,8],[88,-70,2,7],[82,-66,-8,7],[72,-61,-20,8]],
  B1: [[152,-78,58,7.5],[166,-74,42,7],[184,-70,30,7],[206,-66,24,7]],
  N2: [[114,-70,26,8],[120,-67,4,7.5],[134,-63,-16,7],[152,-60,-30,7]],
  S2: [[42,-43,6,7],[50,-37,24,7],[64,-34,40,7],[84,-32,50,7]],
  T3: [[30,-32,12,8],[22,-40,26,7.5],[10,-46,38,8],[-2,-50,48,9]],
  E1: [[-8,-51,50,9],[-26,-54,62,8.5],[-44,-60,66,8.5],[-66,-66,60,8.5],[-92,-70,48,8.5],[-118,-74,40,8]],
  E2: [[0,-52,54,8],[6,-56,72,7.5],[20,-64,90,7.5],[44,-68,104,7.5]]
};
export const CHAMBERS = [
  { name: 'NURSERY', p: [110, -70, 28], r: [31, 14, 25] },
  { name: 'DIG', p: [68, -58, -28], r: [17, 11, 15] },
  { name: 'STORE', p: [-5, -49, 50], r: [25, 13, 21] }
];
export const VENTS = [
  { pos: [0, 30, 0], col: [0.80, 0.92, 1.0], power: 5.0, reach: 95 },
  { pos: [106, -57.5, 22], col: [1.0, 0.90, 0.75], power: 3.6, reach: 62 },
  { pos: [150, -71.5, 57], col: [1.0, 0.86, 0.68], power: 2.6, reach: 52 },
  { pos: [64, -47.5, -31], col: [0.92, 0.90, 0.82], power: 2.6, reach: 46 },
  { pos: [-9, -37.5, 53], col: [1.0, 0.86, 0.67], power: 3.4, reach: 58 },
  { pos: [-50, -53.5, 65.5], col: [1.0, 0.83, 0.62], power: 3.2, reach: 62 }
];
export const PEBBLE = { c: [-36, -6, -154], r: [19, 16.5, 16] };
export const TWIG = { a: [-72, 2.2, -78], b: [-28, 3.4, -92], ra: 3.2, rb: 2.4 };
export const ROCKS = [
  { c: [-96, 8, -92], r: [30, 26, 24] },
  { c: [-2, 4, -128], r: [15, 11, 12] },
  { c: [24, 3, -206], r: [22, 16, 16] },
  { c: [66, 2, -60], r: [13, 10, 16] }
];
export const ARCH = { c: [8, 0, -177], spine: [0, 0, 1], length: 56, width: 34, archH: 13, thick: 2.6 };
export const MUSHROOMS = [
  { x: -76, z: -126, h: 58, r: 25 },
  { x: -38, z: -120, h: 44, r: 18 },
  { x: -84, z: -146, h: 34, r: 15 },
  { x: -66, z: -150, h: 24, r: 10 },
  { x: -90, z: -112, h: 20, r: 8 }
];
export const BREAD = { c: [92, 14, -133], half: [30, 17, 22], rotY: 0.5, tilt: 0.06 };
export const NUB = { c: [63.2, 2.9, -146.2], r: 1.7 };
export const EV = {
  DIG_BITE1: 10.75, CLUMP_GRAB: 11.35, CLUMP_FREE: 11.95, CLUMP_DROP: 18.85,
  BREAD_TOUCH: 37.0, BREAD_BITE1: 37.7, BREAD_GRAB: 38.3, BREAD_FREE: 39.1,
  MEET_START: 42.7, MEET_END: 43.6, FOOD_HANDOVER: 57.0
};

// WAY: t, p (outdoors y=null), stop, out, name
function W(t, x, y, z, o) { return { t, p: [x, y, z], stop: !!(o && o.stop), out: !!(o && o.out), name: (o && o.name) || '' }; }
export const WAY = [
  W(0.0, 176, -84, 70, { name: 'G0' }),
  W(1.8, 152, -79, 58, { name: 'G1' }),
  W(3.4, 129, -74, 42, { name: 'G2' }),
  W(5.0, 111, -73, 28, { name: 'NURSERY' }),
  W(6.5, 96, -73, 14, { name: 'T2a' }),
  W(8.6, 82, -66, -8, { name: 'T2b' }),
  W(9.7, 72, -61, -21, { name: 'DIGin' }),
  W(10.2, 74.5, -62, -34, { stop: true, name: 'DIGSPOT' }),
  W(12.5, 74.5, -62, -34, { stop: true, name: 'DIGSPOT2' }),
  W(13.6, 64, -59, -21, { name: 'DIGout' }),
  W(14.8, 48, -48, 0, { name: 'T2up' }),
  W(16.0, 30, -32, 12, { name: 'S1' }),
  W(17.1, 13, -14, 8.5, { name: 'S2' }),
  W(18.0, 0.5, 8, 0, { name: 'S3' }),
  W(18.45, -4.5, 17, -11, { stop: true, name: 'DEPOSIT' }),
  W(19.35, -4.5, 17, -11, { stop: true, name: 'DEPOSIT2' }),
  W(20.0, -7, 22, -19, { name: 'RIM1' }),
  W(21.6, -22, null, -46, { out: true, name: 'O1' }),
  W(23.0, -44, null, -70, { out: true, name: 'O2' }),
  W(23.9, -52, null, -85, { out: true, name: 'TWIGTOP' }),
  W(24.8, -59, null, -104, { out: true, name: 'O3' }),
  W(26.0, -54, null, -130, { out: true, name: 'O4' }),
  W(27.4, -36, null, -154, { out: true, name: 'PEBBLETOP' }),
  W(28.8, -10, null, -172, { out: true, name: 'O5' }),
  W(30.0, 12, null, -177, { out: true, name: 'ARCH' }),
  W(31.0, 30, null, -174, { stop: true, out: true, name: 'SNIFF1' }),
  W(32.0, 30, null, -174, { stop: true, out: true, name: 'SNIFF2' }),
  W(34.2, 47, null, -163, { out: true, name: 'O6' }),
  W(36.9, 59.6, null, -149.4, { stop: true, out: true, name: 'BREADSPOT' }),
  W(39.6, 59.6, null, -149.4, { stop: true, out: true, name: 'BREADSPOT2' }),
  W(41.0, 50, null, -136, { out: true, name: 'Bout' }),
  W(42.7, 41, null, -116, { stop: true, out: true, name: 'MEET' }),
  W(43.6, 41, null, -116, { stop: true, out: true, name: 'MEET2' }),
  W(45.2, 31, null, -90, { out: true, name: 'H1' }),
  W(47.0, 20, null, -58, { out: true, name: 'H2' }),
  W(48.8, 9, null, -31, { out: true, name: 'H3' }),
  W(49.7, 4, null, -19, { out: true, name: 'RIM2' }),
  W(50.6, 1, 10, -3, { name: 'Sdown1' }),
  W(51.8, 13, -14, 8.5, { name: 'Sdown2' }),
  W(53.0, 28, -31, 13, { name: 'Sdown3' }),
  W(54.4, 10, -46, 38, { name: 'T3' }),
  W(55.6, -3, -51, 46, { stop: true, name: 'DELIVER' }),
  W(57.4, -3, -51, 46, { stop: true, name: 'DELIVER2' }),
  W(58.6, -14, -52, 54, { name: 'E1in' }),
  W(60.0, -31, -56, 63.5, { name: 'E1end' })
];

export const CAVE_BOX = { min: [-128, -100, -62], max: [242, 32, 118] };

// ---- height -------------------------------------------------------------
// low-frequency undulation wavelength 130 mm, fine 21 mm
export function height(x, z) {
  const r = Math.hypot(x, z);
  const base = r < 20 ? 12 + 10 * smoothstep(8, 20, r) : 22 * Math.pow(Math.max(0, 1 - smoothstep(20, 98, r)), 1.35);
  const und = r > 60 ? 5 * fbm2(x / 130, z / 130, 2) * smoothstep(60, 140, r) : 0;
  const fine = r > 12 ? 0.9 * noise2(x / 21, z / 21) * smoothstep(12, 30, r) : 0;
  return base + und + fine;
}

const MARGIN = 7; // cave() is exact up to this distance from the air
// ---- tunnel segments: precompute round-cone data + bbox -----------------
const SEGS = []; // {ax,ay,az,bx,by,bz,ra,rb, cx,cy,cz,rad, box}
const CHAIN = []; // per chain: segment indices
function buildSegs() {
  for (const name in TUNNELS) {
    const pts = TUNNELS[name];
    const ids = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const ax = a[0], ay = a[1], az = a[2], ra = a[3];
      const bx = b[0], by = b[1], bz = b[2], rb = b[3];
      const cx = (ax + bx) * 0.5, cy = (ay + by) * 0.5, cz = (az + bz) * 0.5;
      const rad = Math.hypot(bx - ax, by - ay, bz - az) * 0.5 + Math.max(ra, rb);
      const box = [Math.min(ax, bx) - ra - MARGIN - 2, Math.min(ay, by) - ra - MARGIN - 2, Math.min(az, bz) - ra - MARGIN - 2,
                   Math.max(ax, bx) + rb + MARGIN + 2, Math.max(ay, by) + rb + MARGIN + 2, Math.max(az, bz) + rb + MARGIN + 2];
      ids.push(SEGS.length);
      SEGS.push({ ax, ay, az, bx, by, bz, ra, rb, cx, cy, cz, rad, box });
    }
    CHAIN.push(ids);
  }
}
buildSegs();

// ---- coarse hash grid over CAVE_BOX, cell 12 -----------------------------
const CELL = 12;
const GX = Math.ceil((CAVE_BOX.max[0] - CAVE_BOX.min[0]) / CELL);
const GY = Math.ceil((CAVE_BOX.max[1] - CAVE_BOX.min[1]) / CELL);
const GZ = Math.ceil((CAVE_BOX.max[2] - CAVE_BOX.min[2]) / CELL);
const gridStart = new Int32Array(GX * GY * GZ + 1);
const gridItems = []; // segment indices then chamber indices encoded
// chambers stored as items too (type flag high bit)
const CH_BASE = SEGS.length;

function gridCellOf(x, y, z) {
  let ix = ((x - CAVE_BOX.min[0]) / CELL) | 0;
  let iy = ((y - CAVE_BOX.min[1]) / CELL) | 0;
  let iz = ((z - CAVE_BOX.min[2]) / CELL) | 0;
  ix = clamp(ix, 0, GX - 1); iy = clamp(iy, 0, GY - 1); iz = clamp(iz, 0, GZ - 1);
  return (ix * GY + iy) * GZ + iz;
}
function buildGrid() {
  const counts = new Int32Array(GX * GY * GZ);
  const cellOfSeg = new Int32Array(SEGS.length);
  for (let i = 0; i < SEGS.length; i++) {
    const s = SEGS[i];
    const x0 = clamp(((s.box[0] - CAVE_BOX.min[0]) / CELL) | 0, 0, GX - 1);
    const x1 = clamp(((s.box[3] - CAVE_BOX.min[0]) / CELL) | 0, 0, GX - 1);
    const y0 = clamp(((s.box[1] - CAVE_BOX.min[1]) / CELL) | 0, 0, GY - 1);
    const y1 = clamp(((s.box[4] - CAVE_BOX.min[1]) / CELL) | 0, 0, GY - 1);
    const z0 = clamp(((s.box[2] - CAVE_BOX.min[2]) / CELL) | 0, 0, GZ - 1);
    const z1 = clamp(((s.box[5] - CAVE_BOX.min[2]) / CELL) | 0, 0, GZ - 1);
    cellOfSeg[i] = 0;
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++)
        for (let iz = z0; iz <= z1; iz++) {
          const c = (ix * GY + iy) * GZ + iz;
          counts[c]++;
        }
  }
  for (let i = 0; i < CHAMBERS.length; i++) {
    const ch = CHAMBERS[i];
    const x0 = clamp(((ch.p[0] - ch.r[0] - MARGIN - CAVE_BOX.min[0]) / CELL) | 0, 0, GX - 1);
    const x1 = clamp(((ch.p[0] + ch.r[0] + MARGIN - CAVE_BOX.min[0]) / CELL) | 0, 0, GX - 1);
    const y0 = clamp(((ch.p[1] - ch.r[1] - MARGIN - CAVE_BOX.min[1]) / CELL) | 0, 0, GY - 1);
    const y1 = clamp(((ch.p[1] + ch.r[1] + MARGIN - CAVE_BOX.min[1]) / CELL) | 0, 0, GY - 1);
    const z0 = clamp(((ch.p[2] - ch.r[2] - MARGIN - CAVE_BOX.min[2]) / CELL) | 0, 0, GZ - 1);
    const z1 = clamp(((ch.p[2] + ch.r[2] + MARGIN - CAVE_BOX.min[2]) / CELL) | 0, 0, GZ - 1);
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++)
        for (let iz = z0; iz <= z1; iz++) {
          const c = (ix * GY + iy) * GZ + iz;
          counts[c]++;
        }
  }
  // prefix sums
  let acc = 0;
  for (let c = 0; c < counts.length; c++) { gridStart[c] = acc; acc += counts[c]; }
  gridStart[counts.length] = acc;
  const fill = gridStart.slice();
  const items = new Int32Array(acc);
  for (let i = 0; i < SEGS.length; i++) {
    const s = SEGS[i];
    const x0 = clamp(((s.box[0] - CAVE_BOX.min[0]) / CELL) | 0, 0, GX - 1);
    const x1 = clamp(((s.box[3] - CAVE_BOX.min[0]) / CELL) | 0, 0, GX - 1);
    const y0 = clamp(((s.box[1] - CAVE_BOX.min[1]) / CELL) | 0, 0, GY - 1);
    const y1 = clamp(((s.box[4] - CAVE_BOX.min[1]) / CELL) | 0, 0, GY - 1);
    const z0 = clamp(((s.box[2] - CAVE_BOX.min[2]) / CELL) | 0, 0, GZ - 1);
    const z1 = clamp(((s.box[5] - CAVE_BOX.min[2]) / CELL) | 0, 0, GZ - 1);
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++)
        for (let iz = z0; iz <= z1; iz++) {
          const c = (ix * GY + iy) * GZ + iz;
          items[fill[c]++] = i;
        }
  }
  for (let i = 0; i < CHAMBERS.length; i++) {
    const ch = CHAMBERS[i];
    const x0 = clamp(((ch.p[0] - ch.r[0] - MARGIN - CAVE_BOX.min[0]) / CELL) | 0, 0, GX - 1);
    const x1 = clamp(((ch.p[0] + ch.r[0] + MARGIN - CAVE_BOX.min[0]) / CELL) | 0, 0, GX - 1);
    const y0 = clamp(((ch.p[1] - ch.r[1] - MARGIN - CAVE_BOX.min[1]) / CELL) | 0, 0, GY - 1);
    const y1 = clamp(((ch.p[1] + ch.r[1] + MARGIN - CAVE_BOX.min[1]) / CELL) | 0, 0, GY - 1);
    const z0 = clamp(((ch.p[2] - ch.r[2] - MARGIN - CAVE_BOX.min[2]) / CELL) | 0, 0, GZ - 1);
    const z1 = clamp(((ch.p[2] + ch.r[2] + MARGIN - CAVE_BOX.min[2]) / CELL) | 0, 0, GZ - 1);
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++)
        for (let iz = z0; iz <= z1; iz++) {
          const c = (ix * GY + iy) * GZ + iz;
          items[fill[c]++] = CH_BASE + i;
        }
  }
  gridItems.push(...Array.from(items));
}
buildGrid();

// ---- segment / chamber distance -----------------------------------------
// capsule with a linear radius; wobble = irregular radius; the floor is flattened by a
// plane perpendicular to the direction 'down' of the segment
for (const s of SEGS) {
  const dx = s.bx - s.ax, dy = s.by - s.ay, dz = s.bz - s.az, l = Math.hypot(dx, dy, dz);
  const k = dy / l; let x = k * dx / l, y = -1 + k * dy / l, z = k * dz / l; const m = Math.hypot(x, y, z);
  if (m < 0.3) { s.wx = 0; s.wy = 0; s.wz = 0; } else { s.wx = x / m; s.wy = y / m; s.wz = z / m; }
  s.l2 = l * l;
}
function segDist(s, x, y, z, wobble) {
  const bax = s.bx - s.ax, bay = s.by - s.ay, baz = s.bz - s.az;
  const h = clamp(((x - s.ax) * bax + (y - s.ay) * bay + (z - s.az) * baz) / s.l2, 0, 1);
  const dx = x - s.ax - bax * h, dy = y - s.ay - bay * h, dz = z - s.az - baz * h;
  const r = s.ra + (s.rb - s.ra) * h + wobble;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
  if (d > 6 || s.wy === 0) return d;
  return smax(d, dx * s.wx + dy * s.wy + dz * s.wz - 0.74 * r, 2.5);
}
function chamberDist(ch, x, y, z, wobble) {
  const rx = ch.r[0], ry = ch.r[1], rz = ch.r[2];
  const px = (x - ch.p[0]) / rx, py = (y - ch.p[1]) / ry, pz = (z - ch.p[2]) / rz;
  const k0 = Math.sqrt(px * px + py * py + pz * pz);
  const k1 = Math.sqrt((px / rx) ** 2 + (py / ry) ** 2 + (pz / rz) ** 2);
  const d = (k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1) - wobble;
  return smax(d, (ch.p[1] - 0.55 * ry) - y, 3.0); // flat floor
}

// ---- cave(x,y,z): signed distance to the air of the nest (negative inside) ---------------
const items = Int32Array.from(gridItems);
export function cave(x, y, z) {
  const B = CAVE_BOX;
  const ox = Math.max(B.min[0] - x, 0, x - B.max[0]), oy = Math.max(B.min[1] - y, 0, y - B.max[1]), oz = Math.max(B.min[2] - z, 0, z - B.max[2]);
  if (ox + oy + oz > 0) return Math.hypot(ox, oy, oz) + MARGIN;
  const c = gridCellOf(x, y, z), i0 = gridStart[c], i1 = gridStart[c + 1];
  if (i0 === i1) return MARGIN;
  const wobble = noise3(x / 11, y / 11, z / 11) * 0.9 + noise3(x / 5.3 + 7, y / 5.3 + 7, z / 5.3 + 7) * 0.5;
  let best = MARGIN;
  for (let i = i0; i < i1; i++) {
    const id = items[i];
    let d;
    if (id < CH_BASE) {
      const s = SEGS[id], dx = x - s.cx, dy = y - s.cy, dz = z - s.cz, q = s.rad + best + 3;
      if (dx * dx + dy * dy + dz * dz > q * q) continue;
      d = segDist(s, x, y, z, wobble);
    } else d = chamberDist(CHAMBERS[id - CH_BASE], x, y, z, wobble);
    best = smin(best, d, 3);
  }
  return best;
}

// ---- soil(x,y,z): positive in air ---------------------------------------
export function soil(x, y, z) {
  const sky = (y - height(x, z)) * 0.8;
  const cv = cave(x, y, z);
  return smax(sky, -cv, 2.5);
}

// ---- walk(x,y,z): soil + pebble + twig + rocks ---------------------------
function ellipsoidSD(c, r, x, y, z) {
  const px = (x - c[0]) / r[0], py = (y - c[1]) / r[1], pz = (z - c[2]) / r[2];
  const k0 = Math.sqrt(px * px + py * py + pz * pz);
  const k1 = Math.sqrt((px / r[0]) * (px / r[0]) + (py / r[1]) * (py / r[1]) + (pz / r[2]) * (pz / r[2]));
  return k1 === 0 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
}
function sdPebble(x, y, z) {
  return ellipsoidSD(PEBBLE.c, PEBBLE.r, x, y, z) + 0.3 * noise3(x / 5, y / 5, z / 5);
}
function sdTwig(x, y, z) {
  const a = TWIG.a, b = TWIG.b;
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const h = clamp(((x - a[0]) * bax + (y - a[1]) * bay + (z - a[2]) * baz) / l2, 0, 1);
  const dx = x - (a[0] + bax * h), dy = y - (a[1] + bay * h), dz = z - (a[2] + baz * h);
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const r = TWIG.ra + (TWIG.rb - TWIG.ra) * h;
  return d - r + 0.25 * noise3(x / 3, y / 3, z / 3);
}
const BUMPS = [
  { c: PEBBLE.c, R: 19 + 3, f: sdPebble, k: 2 },
  { c: [(TWIG.a[0] + TWIG.b[0]) / 2, 2.8, (TWIG.a[2] + TWIG.b[2]) / 2], R: 24 + 7, f: sdTwig, k: 1.5 },
  ...ROCKS.map((o) => ({ c: o.c, R: Math.max(...o.r) + 4, f: (x, y, z) => ellipsoidSD(o.c, o.r, x, y, z) + 0.8 * noise3(x / 7, y / 7, z / 7), k: 1.5 })),
];
export function walk(x, y, z) {
  let d = soil(x, y, z);
  if (y > -5) for (const b of BUMPS) {
    const dx = x - b.c[0], dy = y - b.c[1], dz = z - b.c[2], q = Math.sqrt(dx * dx + dy * dy + dz * dz) - b.R;
    if (q < d + 2) d = smin(d, q > 6 ? q + 2 : b.f(x, y, z), b.k);
  }
  return d;
}

// ---- lumps(x,y,z): pellet relief ----------------------------------------
export function lumps(x, y, z) {
  // worley domes: packed pellets 1.6-3mm
  const w = worley3(x / 2.3, y / 2.3, z / 2.3);
  const f1 = w[0];
  // dome: 1 - smooth falloff
  const dome = Math.max(0, 1 - f1 * 1.6);
  let a = 0.55 * (dome * dome);
  // finer grains 0.9mm
  a += 0.12 * noise3(x / 0.9, y / 0.9, z / 0.9);
  // soft dents 6mm
  a += 0.5 * Math.max(0, noise3(x / 6, y / 6, z / 6)) * (noise3(x / 6, y / 6, z / 6) > 0 ? 1 : -1) * -1;
  // loose heaped pellets on mound (y>5)
  if (y > 5) {
    const dome2 = Math.max(0, 1 - f1 * 1.4);
    a += 0.35 * (dome2 * dome2);
  }
  return a;
}

// ---- grad / project -----------------------------------------------------
const _g = new Float64Array(3);
export function grad(f, x, y, z, eps, out) {
  const e = eps || 0.35;
  const d = f(x + e, y, z) - f(x - e, y, z);
  const d2 = f(x, y + e, z) - f(x, y - e, z);
  const d3 = f(x, y, z + e) - f(x, y, z - e);
  let l = Math.sqrt(d * d + d2 * d2 + d3 * d3);
  if (l < 1e-9) { out[0] = 0; out[1] = 1; out[2] = 0; return out; }
  out[0] = d / l; out[1] = d2 / l; out[2] = d3 / l;
  return out;
}
export function project(p, out, n, maxIter = 8) {
  const nrm = n || _g;
  let x = p[0], y = p[1], z = p[2];
  for (let i = 0; i < maxIter; i++) {
    const d = walk(x, y, z);
    if (Math.abs(d) < 0.01) break;
    grad(walk, x, y, z, 0.35, nrm);
    const step = Math.min(1.5, Math.max(-1.5, d));
    x -= nrm[0] * step; y -= nrm[1] * step; z -= nrm[2] * step;
  }
  out[0] = x; out[1] = y; out[2] = z;
  if (n) grad(walk, x, y, z, 0.35, n);
  return out;
}

// ---- dropDown: from an air point on the centre line down to the floor ------
export function dropDown(p, tangent, out, n) {
  const l = Math.hypot(tangent[0], tangent[1], tangent[2]) || 1, tx = tangent[0] / l, ty = tangent[1] / l, tz = tangent[2] / l;
  let dx = ty * tx, dy = -1 + ty * ty, dz = ty * tz; // -Y without its part along the tangent
  const m = Math.hypot(dx, dy, dz);
  if (m < 1e-3) { dx = 0; dy = -1; dz = 0; } else { dx /= m; dy /= m; dz /= m; }
  let s = 0, x = p[0], y = p[1], z = p[2], d = walk(x, y, z);
  while (d < 0 && s > -20) { s -= 0.5; d = walk(p[0] + dx * s, p[1] + dy * s, p[2] + dz * s); } // started inside the soil: go up first
  for (let i = 0; i < 80 && s < 60; i++) {
    x = p[0] + dx * s; y = p[1] + dy * s; z = p[2] + dz * s; d = walk(x, y, z);
    if (d < 0.01) break;
    s += Math.max(0.02, d * 0.7);
  }
  out[0] = x; out[1] = y; out[2] = z;
  if (n) grad(walk, x, y, z, 2.5, n);
  return out;
}

// ---- route polylines -----------------------------------------------------
// Build Catmull-Rom through outdoor WAY points (t between 19.5 and 50 for pathClear)
function buildPolyline(t0, t1, samplesPerSeg) {
  const pts = [];
  // gather relevant WAY points
  const wp = [];
  for (let i = 0; i < WAY.length; i++) {
    const w = WAY[i];
    if (w.t >= t0 && w.t <= t1 && w.out) wp.push(w);
  }
  if (wp.length < 2) return null;
  // catmull-rom between consecutive points
  const out = [];
  for (let i = 0; i < wp.length - 1; i++) {
    const p0 = wp[Math.max(0, i - 1)].p, p1 = wp[i].p, p2 = wp[i + 1].p, p3 = wp[Math.min(wp.length - 1, i + 2)].p;
    for (let s = 0; s < samplesPerSeg; s++) {
      const u = s / samplesPerSeg;
      const u2 = u * u, u3 = u2 * u;
      const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3);
      const z = 0.5 * ((2 * p1[2]) + (-p0[2] + p2[2]) * u + (2 * p0[2] - 5 * p1[2] + 4 * p2[2] - p3[2]) * u2 + (-p0[2] + 3 * p1[2] - 3 * p2[2] + p3[2]) * u3);
      out.push(x, z);
    }
  }
  const last = wp[wp.length - 1].p;
  out.push(last[0], last[2]);
  return out;
}
const PATH = buildPolyline(19.5, 50, 16);
const TRAIL = buildPolyline(39.6, 50, 24);
// bounding boxes per 8 segments
function buildBoxes(poly) {
  const n = (poly.length / 2 - 1);
  const boxes = [];
  for (let i = 0; i < n; i += 8) {
    let minx = 1e9, minz = 1e9, maxx = -1e9, maxz = -1e9;
    const end = Math.min(i + 8, n);
    for (let j = i; j <= end; j++) {
      const x = poly[j * 2], z = poly[j * 2 + 1];
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (z < minz) minz = z; if (z > maxz) maxz = z;
    }
    boxes.push({ minx, minz, maxx, maxz, i0: i, i1: end });
  }
  return boxes;
}
const PATH_BOXES = PATH ? buildBoxes(PATH) : [];
const TRAIL_BOXES = TRAIL ? buildBoxes(TRAIL) : [];

function segDist2D(poly, x, z, i0, i1) {
  let best = 1e9;
  for (let i = i0; i < i1; i++) {
    const ax = poly[i * 2], az = poly[i * 2 + 1];
    const bx = poly[(i + 1) * 2], bz = poly[(i + 1) * 2 + 1];
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    let h = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    h = clamp(h, 0, 1);
    const px = ax + dx * h - x, pz = az + dz * h - z;
    const d = px * px + pz * pz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
export function pathClear(x, z) {
  if (!PATH) return 1e9;
  let best = 1e9;
  for (let i = 0; i < PATH_BOXES.length; i++) {
    const b = PATH_BOXES[i];
    if (Math.hypot(Math.max(b.minx - x, 0, x - b.maxx), Math.max(b.minz - z, 0, z - b.maxz)) >= best) continue;
    const d = segDist2D(PATH, x, z, b.i0, b.i1);
    if (d < best) best = d;
  }
  return best;
}
export function trailDist(x, z) {
  if (!TRAIL) return 1e9;
  let best = 1e9;
  for (let i = 0; i < TRAIL_BOXES.length; i++) {
    const b = TRAIL_BOXES[i];
    if (Math.hypot(Math.max(b.minx - x, 0, x - b.maxx), Math.max(b.minz - z, 0, z - b.maxz)) >= best) continue;
    const d = segDist2D(TRAIL, x, z, b.i0, b.i1);
    if (d < best) best = d;
  }
  return best;
}
// trailPoint(s): position along homeward trail s in 0..1
let _trailLen = 0;
(function () {
  if (!TRAIL) return;
  const n = TRAIL.length / 2 - 1;
  for (let i = 0; i < n; i++) {
    const dx = TRAIL[(i + 1) * 2] - TRAIL[i * 2], dz = TRAIL[(i + 1) * 2 + 1] - TRAIL[i * 2 + 1];
    _trailLen += Math.hypot(dx, dz);
  }
})();
export const trailLength = _trailLen;
export function trailPoint(s, out) {
  if (!TRAIL || _trailLen < 1e-6) { out[0] = 0; out[1] = 0; return out; }
  const target = s * _trailLen;
  const n = TRAIL.length / 2 - 1;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const ax = TRAIL[i * 2], az = TRAIL[i * 2 + 1];
    const bx = TRAIL[(i + 1) * 2], bz = TRAIL[(i + 1) * 2 + 1];
    const dx = bx - ax, dz = bz - az;
    const l = Math.hypot(dx, dz);
    if (acc + l >= target || i === n - 1) {
      const u = l > 0 ? (target - acc) / l : 0;
      out[0] = ax + dx * u; out[1] = az + dz * u;
      return out;
    }
    acc += l;
  }
  out[0] = TRAIL[(n) * 2]; out[1] = TRAIL[(n) * 2 + 1];
  return out;
}

// ---- helpers -------------------------------------------------------------
export function insideBounds(x, y, z) {
  return x >= CAVE_BOX.min[0] && x <= CAVE_BOX.max[0] &&
         y >= CAVE_BOX.min[1] && y <= CAVE_BOX.max[1] &&
         z >= CAVE_BOX.min[2] && z <= CAVE_BOX.max[2];
}
