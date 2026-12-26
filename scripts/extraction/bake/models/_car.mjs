// ---------------------------------------------------------------------------
// _car.mjs — shared sculptor for the wrecked vehicles (offline bake, Node 22).
//
// Draft 2 rewrite.  What changed and why:
//   * The body is a SOLID lofted mass (lower body + greenhouse) with a cavity
//     cut for the cabin.  The cavity is the greenhouse ERODED by 60 mm
//     (SDF + t), so roof / pillars / doors are uniformly >= 60 mm — never a
//     sheet thinner than two cells.
//   * Dust, grime, soot, rust, bird mess, leaves, handprints, scratches, the
//     ambulance stripe and star-of-life are SHADING ONLY (P.paint).  No thin
//     layer is ever added as geometry, so nothing can stick out of the
//     silhouette.  The only thing allowed past the body width is the mirrors.
//   * clip() / isect() / xform() carry tight bounding boxes (intersection of
//     the two operand boxes, transformed corner-by-corner for xform) instead
//     of the sum of the radii, so the baker's bounding-sphere culling stays
//     aggressive AND correct.
//   * Ajar doors and the propped bonnet are solid slabs (>= 2.2 cells) cut
//     from the body volume and swung on their hinge.  The door swings INWARD
//     so it can never cross the body width.
//   * Tyres are closed lathe rings (inner barrel closed, sidewall bulge,
//     tread grooves).  Rims are solid barrels with a centre hole, 5 double
//     spokes 25 mm thick, hub cap and brake disc behind.  Nothing see-through.
//   * Crumple = two or three big smooth folds (6-10 cm) + <= 6 mm fine noise.
//   * Panel lines are grooves, headlamps have a reflector bowl + lens, grille
//     slats, badges, handles, mirrors, wipers and plates are solid.
// ---------------------------------------------------------------------------
import {
  Shape, smax, smin, clamp, lerp, fbm3,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, poly, lathe, strap,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';

const PI = Math.PI, TAU = Math.PI * 2;

// material ids (shared with gfx/surface.js)
const M = {
  LEATHER: 8, RUBBER: 9, POLYMER: 10, GUNMETAL: 11, PAINT: 12, RUST: 13,
  GLASS: 14, CONCRETE: 17, WOOD: 18, EMISSIVE: 20, CLOTH: 21,
};
// sRGB triples
const C = {
  black: [0.040, 0.040, 0.045], soot: [0.018, 0.017, 0.016],
  rubber: [0.032, 0.032, 0.035], gunmetal: [0.150, 0.152, 0.160],
  chrome: [0.600, 0.610, 0.630], alloy: [0.430, 0.440, 0.455],
  rust: [0.290, 0.135, 0.065], rustDark: [0.170, 0.075, 0.038],
  glass: [0.085, 0.115, 0.115], glassLight: [0.230, 0.280, 0.280],
  leather: [0.062, 0.055, 0.050], cloth: [0.055, 0.055, 0.060],
  carpet: [0.045, 0.043, 0.042], red: [0.400, 0.045, 0.045],
  blue: [0.045, 0.110, 0.420], white: [0.720, 0.720, 0.690],
  plate: [0.640, 0.640, 0.610], blood: [0.150, 0.028, 0.022],
  bloodDry: [0.105, 0.022, 0.018], dust: [0.300, 0.272, 0.232],
  grime: [0.080, 0.075, 0.070], leaf: [0.190, 0.120, 0.045],
  bird: [0.700, 0.700, 0.660], amber: [0.520, 0.230, 0.030],
  tail: [0.360, 0.030, 0.030], head: [0.520, 0.540, 0.520],
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sgn = (x) => (x < 0 ? -1 : 1);
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

// --- tight bounding boxes ---------------------------------------------------
// An empty result is a shape that is positive everywhere and whose bounds are a
// 2 mm box at the origin: it can never be culled into a hole, and it never
// inflates a part's bounds.
let _empty = null;
function emptyShape() {
  if (!_empty) _empty = new Shape(function () { return 1e3; },
    [0, 0, 0], 1e-3, [-1e-3, -1e-3, -1e-3, 1e-3, 1e-3, 1e-3]);
  return _empty;
}
const BB_EMPTY = [];
function intersectBB(a, b) {
  const ab = a.bb, bb = b.bb;
  if (!ab || !bb) return null;
  const x0 = Math.max(ab[0], bb[0]), y0 = Math.max(ab[1], bb[1]), z0 = Math.max(ab[2], bb[2]);
  const x1 = Math.min(ab[3], bb[3]), y1 = Math.min(ab[4], bb[4]), z1 = Math.min(ab[5], bb[5]);
  if (!(x0 < x1 && y0 < y1 && z0 < z1)) return BB_EMPTY;
  return [x0, y0, z0, x1, y1, z1];
}
function shapeFromBB(bb, dist, k) {
  const c = [(bb[0] + bb[3]) * 0.5, (bb[1] + bb[4]) * 0.5, (bb[2] + bb[5]) * 0.5];
  const R = 0.5 * Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]) + (k || 0) + 0.004;
  return new Shape(dist, c, R, bb);
}
// smooth intersection.  Tight bounds = intersection of the two operand boxes.
function isect(a, b, k) {
  const kk = k || 0;
  const bb = intersectBB(a, b);
  if (bb === BB_EMPTY) return emptyShape();
  const ad = a.dist, bd = b.dist;
  if (bb) {
    const dist = function (x, y, z) {
      const d = bd(x, y, z);
      if (d > 0.35) return d;           // sign-identical under-estimate, safe
      return smax(ad(x, y, z), d, kk);
    };
    return shapeFromBB(bb, dist, kk);
  }
  const ac = a.c, bc = b.c, aR = a.R, bR = b.R;
  const c = [(ac[0] + bc[0]) * 0.5, (ac[1] + bc[1]) * 0.5, (ac[2] + bc[2]) * 0.5];
  const R = (aR === Infinity || bR === Infinity) ? Infinity
    : 0.5 * Math.hypot(bc[0] - ac[0], bc[1] - ac[1], bc[2] - ac[2]) + 0.5 * (aR + bR);
  return new Shape(function (x, y, z) { return smax(ad(x, y, z), bd(x, y, z), kk); }, c, R, null);
}
// keep a's surface only inside b.  Tight bounds = intersection of the boxes.
function clip(a, b, k) {
  const kk = k || 0;
  const bb = intersectBB(a, b);
  if (bb === BB_EMPTY) return emptyShape();
  const ad = a.dist, bd = b.dist;
  if (bb) {
    const dist = function (x, y, z) {
      const d = bd(x, y, z);
      if (d > 0.30) return d;
      return smax(ad(x, y, z), d, kk);
    };
    return shapeFromBB(bb, dist, kk);
  }
  const ac = a.c, bc = b.c, aR = a.R, bR = b.R;
  const c = [(ac[0] + bc[0]) * 0.5, (ac[1] + bc[1]) * 0.5, (ac[2] + bc[2]) * 0.5];
  const R = (aR === Infinity || bR === Infinity) ? Infinity
    : 0.5 * Math.hypot(bc[0] - ac[0], bc[1] - ac[1], bc[2] - ac[2]) + 0.5 * (aR + bR);
  return new Shape(function (x, y, z) {
    const d = bd(x, y, z);
    if (d > 0.30) return d;
    return smax(ad(x, y, z), d, kk);
  }, c, R, null);
}
// re-frame a shape: local x/y/z become the orthonormal axes ax/ay/az at o.
// The centre and the AABB are transformed with the shape (the old code left
// c at o, which made the baker cull real surface).
function xform(shape, o, ax, ay, az) {
  const d = shape.dist;
  const dist = function (x, y, z) {
    const px = x - o[0], py = y - o[1], pz = z - o[2];
    return d(px * ax[0] + py * ax[1] + pz * ax[2],
      px * ay[0] + py * ay[1] + pz * ay[2],
      px * az[0] + py * az[1] + pz * az[2]);
  };
  const c = shape.c;
  const wc = [o[0] + ax[0] * c[0] + ay[0] * c[1] + az[0] * c[2],
              o[1] + ax[1] * c[0] + ay[1] * c[1] + az[1] * c[2],
              o[2] + ax[2] * c[0] + ay[2] * c[1] + az[2] * c[2]];
  let bb = null;
  if (shape.bb) {
    const b = shape.bb;
    let mnx = Infinity, mny = Infinity, mnz = Infinity;
    let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    for (let i = 0; i < 8; i++) {
      const lx = (i & 1) ? b[3] : b[0], ly = (i & 2) ? b[4] : b[1], lz = (i & 4) ? b[5] : b[2];
      const wx = o[0] + ax[0] * lx + ay[0] * ly + az[0] * lz;
      const wy = o[1] + ax[1] * lx + ay[1] * ly + az[1] * lz;
      const wz = o[2] + ax[2] * lx + ay[2] * ly + az[2] * lz;
      if (wx < mnx) mnx = wx; if (wx > mxx) mxx = wx;
      if (wy < mny) mny = wy; if (wy > mxy) mxy = wy;
      if (wz < mnz) mnz = wz; if (wz > mxz) mxz = wz;
    }
    bb = [mnx, mny, mnz, mxx, mxy, mxz];
  }
  return new Shape(dist, wc, shape.R, bb);
}
function frame(o, ax, ay) { return { o, ax, ay, az: cross(ax, ay) }; }
function frameAt(f, d) {
  return { o: [f.o[0] + f.az[0] * d, f.o[1] + f.az[1] * d, f.o[2] + f.az[2] * d], ax: f.ax, ay: f.ay, az: f.az };
}
function fp(F, a, b) {
  return [F.o[0] + F.ax[0] * a + F.ay[0] * b, F.o[1] + F.ax[1] * a + F.ay[1] * b, F.o[2] + F.ax[2] * a + F.ay[2] * b];
}
// half section [x,y] (x>=0, bottom-centre -> top-centre) -> closed polygon
function mirrorPoly(half) {
  const pts = half.slice();
  for (let i = half.length - 2; i >= 1; i--) pts.push([-half[i][0], half[i][1]]);
  return pts;
}
// Catmull-Rom through [z, halfWidth] stations (ascending z)
function widthFn(stations) {
  const n = stations.length;
  return function (z) {
    if (z <= stations[0][0]) return stations[0][1];
    if (z >= stations[n - 1][0]) return stations[n - 1][1];
    let i = 0;
    while (i < n - 2 && z > stations[i + 1][0]) i++;
    const p0 = stations[Math.max(0, i - 1)], p1 = stations[i];
    const p2 = stations[i + 1], p3 = stations[Math.min(n - 1, i + 2)];
    const span = p2[0] - p1[0] || 1;
    const t = clamp((z - p1[0]) / span, 0, 1), t2 = t * t, t3 = t2 * t;
    const w = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
    return Math.max(0.02, w);
  };
}
function planPoly(stations, n) {
  n = n || 40;
  const zF = stations[stations.length - 1][0], zR = stations[0][0];
  const w = widthFn(stations), pts = [];
  for (let i = 0; i <= n; i++) { const z = zF + (zR - zF) * (i / n); pts.push([w(z), z]); }
  for (let i = n; i >= 0; i--) { const z = zF + (zR - zF) * (i / n); pts.push([-w(z), z]); }
  return pts;
}
function jaggedBlob(cx, cy, rx, ry, seed, n, jag) {
  n = n || 14; jag = jag === undefined ? 0.34 : jag;
  const r = rng(seed), pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, k = 1 + (r() - 0.5) * 2 * jag;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  return poly(pts, 0.6, 0, 'z');
}
function jaggedLine(ax, ay, bx, by, seed, n, jag) {
  const r = rng(seed), pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, j = (i === 0 || i === n) ? 0 : (r() - 0.5) * 2 * jag;
    pts.push([lerp(ax, bx, t) + j, lerp(ay, by, t) + j * 0.6]);
  }
  return poly(pts, 0.6, 0, 'z');
}
function fall(x, y, z, cx, cy, cz, r) {
  const d = Math.hypot(x - cx, y - cy, z - cz);
  if (d >= r) return 0;
  const t = 1 - d / r;
  return t * t * (3 - 2 * t);
}
// Polygon extrusions cost O(points) per evaluation and the body re-uses the same
// three of them in half a dozen ops.  Every op of a part is evaluated at the
// *same* sample point, so remember the last result of each base polygon.
function memo(shape) {
  const d = shape.dist;
  let px = 0, py = 0, pz = 0, pd = 0, ok = false;
  return new Shape(function (x, y, z) {
    if (ok && x === px && y === py && z === pz) return pd;
    px = x; py = y; pz = z; pd = d(x, y, z); ok = true;
    return pd;
  }, shape.c, shape.R, shape.bb);
}

// ---------------------------------------------------------------------------
// CONFIGURATION
// ---------------------------------------------------------------------------
export const SEDAN = {
  kind: 'sedan', name: 'v_sedan',
  L: 4.65, W: 1.82, H: 1.44,
  frontAxle: 1.42, rearAxle: -1.33, wheelR: 0.33, tyreW: 0.215, rimR: 0.205, track: 1.58,
  sillY: 0.16, shoulderY: 0.62, roofY: 1.44, tumble: 0.42, rideDrop: 0,
  belt: { x: 0.880, y: 0.980, z: 0.850 }, cowl: { y: 0.945, z: 0.850 },
  paint: [0.46, 0.47, 0.48], paintRough: 0.30, paintMetal: 0.38, glassColor: C.glass,
  sideLower: [
    [2.325, 0.360], [2.325, 0.560], [2.315, 0.680], [2.270, 0.760],
    [2.150, 0.800], [1.900, 0.845], [1.600, 0.880], [1.200, 0.915],
    [0.850, 0.945], [0.300, 0.965], [-0.400, 0.985], [-1.100, 1.000],
    [-1.550, 1.005], [-1.950, 0.995], [-2.200, 0.965], [-2.300, 0.900],
    [-2.325, 0.780], [-2.325, 0.520], [-2.300, 0.330], [-2.220, 0.200],
    [-2.050, 0.165], [-1.500, 0.155], [-0.500, 0.150], [0.500, 0.150],
    [1.500, 0.155], [2.050, 0.165], [2.220, 0.200],
  ],
  sideCabin: [
    [0.850, 0.900], [0.850, 0.945], [0.300, 1.170], [0.000, 1.395],
    [-0.250, 1.435], [-0.550, 1.440], [-0.850, 1.420], [-1.050, 1.375],
    [-1.300, 1.240], [-1.720, 1.020], [-1.800, 0.950], [-1.800, 0.900],
  ],
  planLower: [
    [-2.325, 0.620], [-2.250, 0.740], [-2.050, 0.830], [-1.700, 0.880],
    [-1.330, 0.900], [-0.600, 0.910], [0.600, 0.910], [1.420, 0.905],
    [1.900, 0.875], [2.150, 0.820], [2.280, 0.720], [2.325, 0.600],
  ],
  planCabin: [
    [-1.800, 0.740], [-1.600, 0.820], [-1.200, 0.865], [-0.600, 0.880],
    [0.000, 0.880], [0.450, 0.865], [0.700, 0.830], [0.850, 0.780],
  ],
  sectLower: [
    [0.000, 0.150], [0.550, 0.150], [0.720, 0.160], [0.800, 0.200],
    [0.865, 0.320], [0.905, 0.500], [0.910, 0.620], [0.900, 0.760],
    [0.880, 0.880], [0.860, 0.950], [0.700, 0.985], [0.400, 1.000], [0.000, 1.005],
  ],
  sectCabin: [
    [0.000, 0.900], [0.600, 0.900], [0.840, 0.920], [0.880, 0.980],
    [0.865, 1.080], [0.820, 1.200], [0.755, 1.320], [0.695, 1.400],
    [0.600, 1.425], [0.350, 1.438], [0.000, 1.442],
  ],
  windscreen: { pts: [[-0.700, 0.070], [0.700, 0.070], [0.560, 0.880], [-0.560, 0.880]], hole: [0.10, 0.46, 0.30, 0.24, 11], cracks: 6 },
  rearScreen: { pts: [[-0.620, 0.060], [0.620, 0.060], [0.500, 0.400], [-0.500, 0.400]], hole: null },
  frontWindow: { pts: [[0.220, 0.050], [0.950, 0.050], [0.950, 0.400], [0.720, 0.400]], hole: [0.60, 0.28, 0.19, 0.12, 21] },
  rearWindow: { pts: [[1.050, 0.050], [2.300, 0.050], [1.860, 0.380], [1.050, 0.380]], hole: null },
  bonnetOpen: 0.105,
  doorAjar: { z0: -0.200, z1: 0.620, y0: 0.220, y1: 0.950, hingeZ: 0.620, angle: 0.40 },
  crumple: { at: [0.560, 0.560, 2.140], r: 0.80, amp: 0.095, seed: 3.7 },
  dents: [
    { at: [-0.62, 0.62, 1.05], r: 0.34, amp: 0.026 },
    { at: [0.30, 0.90, -1.62], r: 0.30, amp: 0.020 },
    { at: [-0.80, 0.42, -0.55], r: 0.26, amp: 0.022 },
  ],
  bulletPanel: { a: 0.62, b: 0.16, n: 5, seed: 77 },
  flatWheel: 0, missingWheel: -1,
  roofRails: false, cladding: false, burnt: false, seats: 2,
};

export const SUV = {
  kind: 'suv', name: 'v_suv',
  L: 4.75, W: 1.93, H: 1.75,
  frontAxle: 1.45, rearAxle: -1.40, wheelR: 0.36, tyreW: 0.235, rimR: 0.225, track: 1.62,
  sillY: 0.24, shoulderY: 0.80, roofY: 1.75, tumble: 0.30, rideDrop: 0.135,
  belt: { x: 0.930, y: 1.180, z: 0.980 }, cowl: { y: 1.150, z: 0.980 },
  paint: [0.185, 0.190, 0.195], paintRough: 0.42, paintMetal: 0.30, glassColor: C.glass,
  sideLower: [
    [2.375, 0.480], [2.375, 0.700], [2.360, 0.860], [2.300, 1.000],
    [2.180, 1.080], [1.900, 1.130], [1.500, 1.170], [0.980, 1.150],
    [0.300, 1.180], [-0.600, 1.200], [-1.400, 1.210], [-1.900, 1.200],
    [-2.250, 1.170], [-2.350, 1.100], [-2.375, 0.950], [-2.375, 0.620],
    [-2.340, 0.420], [-2.250, 0.280], [-2.050, 0.245], [-1.400, 0.235],
    [0.000, 0.235], [1.450, 0.240], [2.050, 0.250], [2.250, 0.300],
  ],
  sideCabin: [
    [0.980, 1.100], [0.980, 1.150], [0.300, 1.700], [0.050, 1.740],
    [-0.400, 1.750], [-1.100, 1.745], [-1.550, 1.720], [-1.700, 1.690],
    [-1.880, 1.230], [-1.950, 1.150], [-1.950, 1.100],
  ],
  planLower: [
    [-2.375, 0.660], [-2.300, 0.800], [-2.100, 0.900], [-1.700, 0.950],
    [-1.400, 0.965], [-0.400, 0.965], [0.800, 0.965], [1.450, 0.960],
    [1.950, 0.930], [2.200, 0.870], [2.330, 0.780], [2.375, 0.660],
  ],
  planCabin: [
    [-1.950, 0.800], [-1.800, 0.880], [-1.400, 0.915], [-0.600, 0.930],
    [0.200, 0.930], [0.700, 0.910], [0.900, 0.870], [0.980, 0.820],
  ],
  sectLower: [
    [0.000, 0.235], [0.620, 0.235], [0.800, 0.250], [0.880, 0.320],
    [0.940, 0.500], [0.965, 0.700], [0.960, 0.900], [0.945, 1.050],
    [0.930, 1.150], [0.800, 1.190], [0.450, 1.205], [0.000, 1.210],
  ],
  sectCabin: [
    [0.000, 1.100], [0.650, 1.100], [0.900, 1.130], [0.930, 1.200],
    [0.915, 1.350], [0.880, 1.500], [0.830, 1.640], [0.760, 1.720],
    [0.640, 1.745], [0.360, 1.755], [0.000, 1.758],
  ],
  windscreen: { pts: [[-0.760, 0.070], [0.760, 0.070], [0.620, 0.800], [-0.620, 0.800]], hole: [0.05, 0.42, 0.34, 0.26, 31], cracks: 5 },
  rearScreen: { pts: [[-0.660, 0.060], [0.660, 0.060], [0.540, 0.400], [-0.540, 0.400]], hole: null },
  frontWindow: { pts: [[0.260, 0.050], [1.100, 0.050], [1.100, 0.430], [0.860, 0.430]], hole: null },
  rearWindow: { pts: [[1.180, 0.050], [2.350, 0.050], [2.050, 0.400], [1.180, 0.400]], hole: [1.70, 0.22, 0.22, 0.14, 41] },
  bonnetOpen: 0, doorAjar: null,
  crumple: { at: [-0.62, 0.72, -2.10], r: 0.85, amp: 0.080, seed: 8.1 },
  dents: [
    { at: [0.70, 0.85, 0.60], r: 0.36, amp: 0.030 },
    { at: [-0.40, 1.30, -0.90], r: 0.30, amp: 0.018 },
  ],
  bulletPanel: null,
  flatWheel: -1, missingWheel: 2,
  roofRails: true, cladding: true, burnt: true, seats: 2,
};

export const AMBULANCE = {
  kind: 'van', name: 'v_ambulance',
  L: 6.00, W: 2.20, H: 2.75,
  frontAxle: 2.00, rearAxle: -1.70, wheelR: 0.38, tyreW: 0.250, rimR: 0.235, track: 1.75,
  sillY: 0.42, shoulderY: 1.10, roofY: 2.75, tumble: 0.22, rideDrop: 0,
  belt: { x: 1.060, y: 1.420, z: 2.300 }, cowl: { y: 1.380, z: 2.300 },
  paint: [0.760, 0.760, 0.735], paintRough: 0.40, paintMetal: 0.18, glassColor: C.glass,
  boxRear: -3.000, boxFront: 0.800, boxBot: 0.560, boxTop: 2.750,
  sideCab: [
    [3.000, 0.620], [3.000, 0.980], [2.960, 1.150], [2.880, 1.260],
    [2.600, 1.330], [2.300, 1.380], [1.600, 2.000], [0.800, 2.020], [0.800, 0.620],
  ],
  planCab: [[0.800, 1.100], [1.600, 1.090], [2.200, 1.060], [2.600, 1.010], [2.850, 0.940], [3.000, 0.860]],
  sectCab: [
    [0.000, 0.620], [0.700, 0.620], [0.950, 0.700], [1.060, 0.950],
    [1.100, 1.250], [1.070, 1.550], [1.000, 1.800], [0.900, 1.960],
    [0.700, 2.010], [0.350, 2.025], [0.000, 2.030],
  ],
  // cab cavity: follows the windscreen plane, 60-90 mm behind it
  sideCavity: [[2.210, 0.800], [2.210, 1.380], [1.690, 1.840], [0.950, 1.940], [0.950, 0.800]],
  planCavity: [[-0.950, 0.950], [0.950, 0.950], [0.950, 2.200], [-0.950, 2.200]],
  sectCavity: [[0.000, 0.800], [0.950, 0.800], [0.950, 1.940], [0.000, 1.940]],
  windscreen: { pts: [[-0.800, 0.070], [0.800, 0.070], [0.680, 0.760], [-0.680, 0.760]], hole: [0.15, 0.40, 0.26, 0.20, 61], cracks: 4 },
  frontWindow: { pts: [[0.180, 0.050], [0.900, 0.050], [0.900, 0.430], [0.620, 0.430]], hole: null },
  rearDoor: { open: 1.35, hang: 0.30 },
  crumple: { at: [0.70, 0.90, 2.85], r: 0.70, amp: 0.065, seed: 5.3 },
  dents: [{ at: [-0.90, 1.60, -1.20], r: 0.40, amp: 0.026 }],
  bulletPanel: null,
  flatWheel: -1, missingWheel: 3,
  roofRails: false, cladding: false, burnt: false, seats: 2,
};

// ---------------------------------------------------------------------------
// BODY SHAPES
// ---------------------------------------------------------------------------
// The greenhouse cavity is the greenhouse ERODED by t: for a solid with SDF d
// (negative inside) the erosion by t has SDF d + t.  That guarantees a uniform
// wall thickness everywhere — roof, pillars, doors — with no thin sheets.
function cabinCavity(c, cabin, planCabin) {
  const t = 0.060;
  const cd = cabin.dist;
  const cb = cabin.bb;
  const ebb = cb ? [cb[0] + t, cb[1] + t, cb[2] + t, cb[3] - t, cb[4] - t, cb[5] - t] : null;
  const eroded = new Shape(function (x, y, z) { return cd(x, y, z) + t; },
    cabin.c, cabin.R === Infinity ? Infinity : Math.max(0.001, cabin.R - t), ebb);
  // extend the cavity down into the solid lower body so the seats / dash /
  // floor are inside a void, not buried in paint
  const pb = planCabin.bb;
  const hx = (pb[3] - pb[0]) * 0.5 * 0.64;
  const hz = (pb[5] - pb[2]) * 0.5 - 0.15;
  const cz = (pb[5] + pb[2]) * 0.5;
  const top = (c.belt ? c.belt.y : 1.0) + 0.02, bot = 0.45;
  const floor = box(hx, (top - bot) * 0.5, hz, 0.02).at(0, (top + bot) * 0.5, cz);
  const fb = floor.bb;
  const bb = [Math.min(ebb[0], fb[0]), Math.min(ebb[1], fb[1]), Math.min(ebb[2], fb[2]),
              Math.max(ebb[3], fb[3]), Math.max(ebb[4], fb[4]), Math.max(ebb[5], fb[5])];
  const dist = function (x, y, z) { return smin(eroded.dist(x, y, z), floor.dist(x, y, z), 0.02); };
  return shapeFromBB(bb, dist, 0.02);
}
function bodyShapes(c) {
  const sideLower = memo(poly(c.sideLower, c.W * 0.62, 0, 'x'));
  const planLower = memo(poly(planPoly(c.planLower, 46), c.H * 0.95, 0, 'y'));
  const sectLower = memo(poly(mirrorPoly(c.sectLower), c.L * 0.62, 0, 'z'));
  const lower = isect(isect(sideLower, planLower, 0.05), sectLower, 0.05);
  const sideCabin = memo(poly(c.sideCabin, c.W * 0.62, 0, 'x'));
  const planCabin = memo(poly(planPoly(c.planCabin, 40), c.H * 0.95, 0, 'y'));
  const sectCabin = memo(poly(mirrorPoly(c.sectCabin), c.L * 0.62, 0, 'z'));
  const cabin = isect(isect(sideCabin, planCabin, 0.04), sectCabin, 0.04);
  const cav = cabinCavity(c, cabin, planCabin);
  return {
    lower, cabin, cav, sideLower, planLower, sectLower, sideCabin, planCabin, sectCabin,
  };
}
function vanShapes(c) {
  const bw = c.W * 0.5, bh = (c.boxTop - c.boxBot) * 0.5;
  const bz = (c.boxFront - c.boxRear) * 0.5, bcz = (c.boxFront + c.boxRear) * 0.5;
  const boxBody = box(bw, bh, bz, 0.10).at(0, c.boxBot + bh, bcz);
  const boxCav = box(bw - 0.08, bh - 0.08, bz - 0.08, 0.06).at(0, c.boxBot + bh, bcz);
  const sideCab = memo(poly(c.sideCab, c.W * 0.62, 0, 'x'));
  const planCab = memo(poly(planPoly(c.planCab, 30), c.H * 0.95, 0, 'y'));
  const sectCab = memo(poly(mirrorPoly(c.sectCab), c.L * 0.62, 0, 'z'));
  const cab = isect(isect(sideCab, planCab, 0.05), sectCab, 0.05);
  const sideCavity = memo(poly(c.sideCavity, c.W * 0.62, 0, 'x'));
  const planCavity = memo(poly(c.planCavity, c.H * 0.95, 0, 'y'));
  const sectCavity = memo(poly(mirrorPoly(c.sectCavity), c.L * 0.62, 0, 'z'));
  const cav = isect(isect(sideCavity, planCavity, 0.04), sectCavity, 0.04);
  return {
    bw, bh, bz, bcz, boxBody, boxCav, sideCab, planCab, sectCab, cab,
    sideCavity, planCavity, sectCavity, cav,
  };
}
const SHAPES = new Map();
function shapesFor(c) {
  let s = SHAPES.get(c);
  if (!s) { s = c.kind === 'van' ? vanShapes(c) : bodyShapes(c); SHAPES.set(c, s); }
  return s;
}

// crumpled sheet: two or three big smooth folds + <= 6 mm fine noise.
// Never high frequency, never more than the panel is thick.
function crumpleFn(h) {
  const at = h.at, r = h.r, seed = h.seed, A = h.amp || 0.08;
  return function (x, y, z) {
    const w = fall(x, y, z, at[0], at[1], at[2], r);
    if (w <= 0) return 0;
    const f1 = Math.sin(x * 1.9 + y * 2.6 + z * 1.3 + seed);
    const f2 = Math.sin(x * 3.4 - y * 1.7 + z * 2.4 + seed * 1.7);
    const f3 = Math.sin(x * 5.1 + y * 4.3 - z * 2.2 + seed * 2.3);
    const big = -0.35 + 0.45 * f1 + 0.22 * f2 + 0.10 * f3;
    const fine = fbm3(x * 24, y * 24, z * 24, 2) * 0.06;
    return w * A * (big + fine);
  };
}
function dentFn(d) {
  return function (x, y, z) {
    const w = fall(x, y, z, d.at[0], d.at[1], d.at[2], d.r);
    if (w <= 0) return 0;
    return -w * (d.amp + 0.30 * d.amp * fbm3(x * 7, y * 7, z * 7, 2));
  };
}

// wheel-arch cut: a cylinder along X, kept only outboard of x = 0.50
function archCut(c, z) {
  const inner = 0.50, outer = c.W * 0.5 + 0.06;
  const half = (outer - inner) * 0.5, cx = (outer + inner) * 0.5;
  const out = [];
  for (const s of [1, -1]) {
    out.push(cyl(half, c.wheelR + 0.075).rot(0, 0, PI / 2).at(s * cx, c.wheelR, z));
  }
  return out;
}
// fender lip: a solid half-annulus band, 60 mm thick in X, 32 mm radial
function archFlare(c, z) {
  const R = c.wheelR + 0.075, t = 0.032, n = 16, pts = [];
  for (let i = 0; i <= n; i++) { const a = PI * (i / n); pts.push([z + Math.cos(a) * R, c.wheelR + Math.sin(a) * R]); }
  for (let i = n; i >= 0; i--) { const a = PI * (i / n); pts.push([z + Math.cos(a) * (R + t), c.wheelR + Math.sin(a) * (R + t)]); }
  return poly(pts, 0.030, 0.004, 'x');
}

// ---------------------------------------------------------------------------
// BODY
// ---------------------------------------------------------------------------
export function carBody(P, c, S) {
  P.add(S.lower, { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.02, tag: 'paint' });
  P.add(S.cabin, { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.03, tag: 'paint' });

  // fender lips (solid bands, not thin tori)
  const flareMat = c.cladding ? M.POLYMER : M.PAINT;
  const flareCol = c.cladding ? C.black : c.paint;
  for (const zz of [c.frontAxle, c.rearAxle]) {
    for (const s of [1, -1]) {
      P.add(archFlare(c, zz).at(s * (c.track * 0.5 + 0.09), 0, 0),
        { mat: flareMat, color: flareCol, rough: c.cladding ? 0.72 : c.paintRough, metal: c.cladding ? 0 : c.paintMetal, k: 0.008, tag: 'flare' });
    }
  }
  // hollow the cabin (uniform 60 mm walls)
  P.sub(S.cav, { k: 0.02 });
  // wheel arches
  for (const zz of [c.frontAxle, c.rearAxle]) for (const cut of archCut(c, zz)) P.sub(cut, { k: 0.012 });
  // glass openings cut through the greenhouse shell
  for (const w of windowDefs(c)) {
    P.sub(xform(poly(w.pts, 0.22, 0.012, 'z'), w.f.o, w.f.ax, w.f.ay, w.f.az), { k: 0.008, mirror: !!w.mirror });
  }
  // lamp / grille / intake / plate recesses
  for (const r of recessDefs(c)) P.sub(r, { k: 0.006 });
  // panel gaps: 6 mm x 5 mm grooves traced with zero-radius tubes
  for (const g of panelGaps(c)) {
    P.groove(g.shape, { width: 0.006, depth: 0.005, k: 0.0015, mat: M.POLYMER, color: C.black, rough: 0.85, metal: 0, tag: 'gap', mirror: !!g.mirror });
  }
  // door handles (recessed pocket + bright pull)
  for (const h of handleDefs(c)) {
    P.sub(h.pocket, { k: 0.004 });
    P.add(h.bar, { mat: M.GUNMETAL, color: C.chrome, rough: 0.28, metal: 0.9, k: 0.004, tag: 'handle', mirror: true });
  }
  // bonnet propped open: cut the engine bay, then re-add the bonnet as a SOLID
  // slab (the body volume clipped by the bay region) rotated about the cowl
  if (c.bonnetOpen) {
    const region = box(0.72, 0.16, 0.62, 0.03).at(0, 0.860, 1.500);
    P.sub(region, { k: 0.02 });
    const panel = clip(S.lower, region, 0.01);
    const opened = panel.at(0, -c.cowl.y, -c.cowl.z).rot(-c.bonnetOpen, 0, 0).at(0, c.cowl.y, c.cowl.z);
    P.add(opened, { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.004, tag: 'paint' });
  }
  // one door ajar: the opening is cut, then the door is a SOLID slab swung
  // INWARD (positive angle) so it can never cross the body width
  if (c.doorAjar) {
    const d = c.doorAjar;
    const cy = (d.y0 + d.y1) / 2, cz = (d.z0 + d.z1) / 2;
    const hy = (d.y1 - d.y0) / 2, hz = (d.z1 - d.z0) / 2;
    P.sub(box(0.20, hy, hz, 0.03).at(0.80, cy, cz), { k: 0.01, mirror: true });
    const region = box(0.20, hy - 0.01, hz - 0.01, 0.02).at(0.80, cy, cz);
    const door = clip(S.lower, region, 0.01);
    const hx = 0.86;
    const opened = door.at(-hx, 0, -d.hingeZ).rot(0, d.angle, 0).at(hx, 0, d.hingeZ);
    P.add(opened, { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.004, tag: 'paint', mirror: true });
  }
  if (c.crumple) P.displace(crumpleFn(c.crumple), (c.crumple.amp || 0.08) * 1.6);
  if (c.dents) for (const d of c.dents) P.displace(dentFn(d), d.amp * 1.4);
}

// ---------------------------------------------------------------------------
// WINDOWS
// ---------------------------------------------------------------------------
export function sideFrame(c) {
  const t = c.tumble, b = c.belt;
  return frame([b.x, b.y, b.z], [0, 0, -1], [-Math.sin(t), Math.cos(t), 0]);
}
export function windowDefs(c) {
  const s0 = c.sideCabin[1], s1 = c.sideCabin[2];
  const dz = s1[0] - s0[0], dy = s1[1] - s0[1], wl = Math.hypot(dz, dy) || 1;
  const wind = frame([0, s0[1], s0[0]], [1, 0, 0], [0, dy / wl, dz / wl]);
  const n = c.sideCabin.length;
  const r0 = c.sideCabin[n - 5], r1 = c.sideCabin[n - 2];
  const rdz = r1[0] - r0[0], rdy = r1[1] - r0[1], rl = Math.hypot(rdz, rdy) || 1;
  const rear = frame([0, r0[1], r0[0]], [1, 0, 0], [0, -rdy / rl, -rdz / rl]);
  const side = sideFrame(c);
  const out = [];
  const push = (name, f, def, opts, mirror) => {
    if (!def) return;
    out.push(Object.assign({
      name, f, pts: def.pts, hole: def.hole || null, cracks: def.cracks || 0,
      rough: 0.10, color: c.glassColor, mirror: !!mirror,
    }, opts || {}));
  };
  push('windscreen', wind, c.windscreen, { rough: 0.16, color: C.glassLight }, false);
  push('rearScreen', rear, c.rearScreen, { rough: 0.14, color: C.glassLight }, false);
  push('frontWindow', side, c.frontWindow, {}, true);
  push('rearWindow', side, c.rearWindow, {}, true);
  return out;
}
// Each pane is a SOLID 28 mm slab of the window polygon (its own fine res),
// sitting in the middle of the 440 mm opening cut through the shell.
export function windows(P, c, S) {
  for (const w of windowDefs(c)) {
    const slab = xform(poly(w.pts, 0.014, 0.006, 'z'), w.f.o, w.f.ax, w.f.ay, w.f.az);
    P.add(slab, { mat: M.GLASS, color: w.color, rough: w.rough, metal: 0, k: 0.004, tag: 'glass', mirror: w.mirror });
    if (w.hole) {
      const h = w.hole;
      P.sub(xform(jaggedBlob(h[0], h[1], h[2], h[3], h[4], 16, 0.38), w.f.o, w.f.ax, w.f.ay, w.f.az),
        { k: 0.004, mirror: w.mirror });
      for (let i = 0; i < w.cracks; i++) {
        const a = (i / w.cracks) * TAU + 0.4;
        const len = 0.22 + 0.10 * Math.sin(i * 2.3);
        const cr = jaggedLine(h[0], h[1], h[0] + Math.cos(a) * len, h[1] + Math.sin(a) * len, 300 + i, 5, 0.02);
        P.groove(xform(cr, frameAt(w.f, -0.004).o, w.f.ax, w.f.ay, w.f.az),
          { width: 0.008, depth: 0.003, k: 0.001, mat: M.GLASS, color: [0.55, 0.58, 0.57], rough: 0.6, metal: 0, tag: 'crack', mirror: w.mirror });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// RECESSSES / PANEL GAPS / HANDLES
// ---------------------------------------------------------------------------
function recessDefs(c) {
  const out = [], fz = c.L * 0.5, rz = -c.L * 0.5;
  const lampY = c.shoulderY + 0.10, lampX = c.W * 0.5 - 0.30;
  for (const s of [1, -1]) {
    out.push(box(0.215, 0.075, 0.11, 0.03).at(s * lampX, lampY, fz - 0.045));
    out.push(box(0.200, 0.070, 0.10, 0.03).at(s * lampX, lampY + 0.06, rz + 0.040));
  }
  out.push(box(0.40, 0.085, 0.09, 0.02).at(0, c.shoulderY - 0.02, fz - 0.02));
  out.push(box(0.20, 0.065, 0.07, 0.02).at(0.52, c.sillY + 0.16, fz - 0.02));
  out.push(box(0.20, 0.065, 0.07, 0.02).at(-0.52, c.sillY + 0.16, fz - 0.02));
  out.push(box(0.17, 0.055, 0.03, 0.008).at(0, c.sillY + 0.26, fz + 0.005));
  out.push(box(0.17, 0.055, 0.03, 0.008).at(0, c.shoulderY + 0.02, rz - 0.005));
  out.push(box(0.075, 0.065, 0.03, 0.01).at(c.W * 0.5 - 0.02, c.shoulderY + 0.16, -c.L * 0.30));
  return out;
}
function panelGaps(c) {
  const out = [], w = widthFn(c.planLower), sx = (z) => w(z) - 0.006;
  out.push({ shape: tube([
    [sx(0.90), 0.955, 0.90], [sx(1.50), 0.900, 1.50], [sx(2.10), 0.815, 2.10],
    [0.62, 0.815, 2.10], [0.62, 0.900, 1.50], [0.62, 0.955, 0.90],
  ], 0, 0.001), mirror: true });
  out.push({ shape: tube([
    [sx(-1.60), 1.005, -1.60], [sx(-2.10), 0.975, -2.10], [0.60, 0.975, -2.10], [0.60, 1.005, -1.60],
  ], 0, 0.001), mirror: true });
  const doors = c.kind === 'suv' ? [[0.95, 0.10], [0.05, -0.95], [-1.00, -1.85]] : [[0.62, -0.20], [-0.26, -1.10]];
  for (const d of doors) {
    const z0 = d[0], z1 = d[1], y0 = c.sillY + 0.10, y1 = c.shoulderY + 0.30;
    out.push({ shape: tube([
      [sx(z0), y0, z0], [sx(z0), y1, z0], [sx(z1), y1, z1], [sx(z1), y0, z1],
    ], 0, 0.001), mirror: true });
  }
  out.push({ shape: tube([[sx(1.05), 0.30, 1.05], [sx(0.0), 0.285, 0.0], [sx(-1.05), 0.30, -1.05]], 0, 0.001), mirror: true });
  return out;
}
function handleDefs(c) {
  const out = [], w = widthFn(c.planLower);
  const hs = c.kind === 'suv' ? [0.55, -0.45, -1.45] : [0.20, -0.70];
  for (const z of hs) {
    const x = w(z) - 0.012, y = c.shoulderY + 0.20;
    out.push({
      pocket: box(0.035, 0.022, 0.085, 0.012).at(x, y, z),
      bar: box(0.016, 0.016, 0.075, 0.006).at(x + 0.006, y, z),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// WHEELS
// ---------------------------------------------------------------------------
// Closed ring cross-section: outer tread from -hw to +hw, then the inner
// barrel back from +hw to -hw.  Revolved, this is a SOLID tyre with a closed
// inner barrel — nothing shows through.
function tyreProfile(c, scale) {
  const R = c.wheelR * (scale || 1), hw = c.tyreW * 0.5 * (scale || 1), rim = c.rimR;
  const inner = rim - 0.010;
  return [
    [rim, -hw * 0.88],
    [rim + 0.012, -hw * 0.98],
    [R * 0.80, -hw * 1.02],
    [R * 0.93, -hw * 0.96],
    [R * 0.985, -hw * 0.74],
    [R, -hw * 0.46],
    [R * 0.972, -hw * 0.34],
    [R, -hw * 0.22],
    [R, hw * 0.22],
    [R * 0.972, hw * 0.34],
    [R, hw * 0.46],
    [R * 0.985, hw * 0.74],
    [R * 0.93, hw * 0.96],
    [R * 0.80, hw * 1.02],
    [rim + 0.012, hw * 0.98],
    [rim, hw * 0.88],
    [inner, hw * 0.80],
    [inner, -hw * 0.80],
  ];
}
function treadDisp(c, wheels) {
  return function (px, py, pz) {
    let best = 1e9, bx = 0, by = 0, bz = 0, bR = 0;
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      const d = Math.hypot(px - w.x, py - w.y, pz - w.z);
      if (d < best) { best = d; bx = w.x; by = w.y; bz = w.z; bR = w.r; }
    }
    if (best > bR * 1.05) return 0;
    const rad = Math.hypot(py - by, pz - bz);
    if (rad < c.rimR * 1.02) return 0;
    const ang = Math.atan2(py - by, pz - bz);
    const ax = (px - bx) / (c.tyreW * 0.5);
    if (Math.abs(ax) > 1.3) return 0;
    const a = ang * 26, b = ax * 5.0;
    const pat = Math.sin(a) * Math.sin(b * 1.7 + Math.sin(a) * 0.8);
    return (pat > 0 ? 1 : -1) * 0.0035;
  };
}
// one wheel: solid tyre, solid rim barrel with a centre hole, 5 double spokes
// 25 mm thick, hub cap, brake disc and caliper behind.
export function makeWheel(P, c, x, z, opt) {
  opt = opt || {};
  const side = x >= 0 ? 1 : -1;
  const flat = !!opt.flat;
  const burnt = c.burnt;
  const tyreScale = burnt ? 0.63 : 1;
  const tyreCol = burnt ? C.soot : C.rubber;
  const tyreRough = burnt ? 0.98 : 0.86;
  const cy = (flat ? c.wheelR * 0.80 : c.wheelR) - (c.rideDrop || 0);
  if (!opt.missing) {
    let tyre = lathe(tyreProfile(c, tyreScale), 0.003).rot(0, 0, PI / 2);
    if (flat) {
      tyre = tyre.stretch(1, 0.80, 1);
      P.add(ellipsoid(c.tyreW * 0.52, 0.055, 0.16).at(x, 0.055, z),
        { mat: M.RUBBER, color: tyreCol, rough: tyreRough, metal: 0, k: 0.01, tag: 'tyre' });
    }
    P.add(tyre.at(x, cy, z), { mat: M.RUBBER, color: tyreCol, rough: tyreRough, metal: 0, k: 0.006, tag: 'tyre' });
  }
  const rimCol = burnt ? C.soot : C.alloy;
  const rimRough = burnt ? 0.9 : 0.32;
  const rimMat = burnt ? M.RUST : M.GUNMETAL;
  const rimMetal = burnt ? 0.2 : 0.85;
  const rimR = c.rimR;
  const face = x + side * (c.tyreW * 0.5 - 0.020);
  // solid rim barrel — closes the tyre's inner hole
  P.add(cyl(c.tyreW * 0.40, rimR * 0.995).rot(0, 0, PI / 2).at(x, cy, z),
    { mat: rimMat, color: rimCol, rough: rimRough, metal: rimMetal, k: 0.004, tag: 'rim' });
  // centre hole so the spokes and the brake disc read
  P.sub(cyl(c.tyreW * 0.50, rimR * 0.60).rot(0, 0, PI / 2).at(x, cy, z), { k: 0.004 });
  // 5 double spokes, 25 mm thick
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 0.30;
    for (const off of [-0.055, 0.055]) {
      const aa = a + off;
      const sp = box(0.0125, rimR * 0.46, 0.022, 0.005).rot(aa, 0, 0)
        .at(face, cy + Math.cos(aa) * rimR * 0.52, z + Math.sin(aa) * rimR * 0.52);
      P.add(sp, { mat: rimMat, color: rimCol, rough: rimRough, metal: rimMetal, k: 0.004, tag: 'rim' });
    }
  }
  // hub
  P.add(cyl(0.030, 0.072).rot(0, 0, PI / 2).at(face, cy, z),
    { mat: M.GUNMETAL, color: burnt ? C.soot : C.gunmetal, rough: 0.45, metal: 0.8, k: 0.004, tag: 'hub' });
  P.add(sphere(0.040).at(face + side * 0.018, cy, z),
    { mat: M.POLYMER, color: burnt ? C.soot : C.black, rough: 0.5, metal: 0.1, k: 0.004, tag: 'hub' });
  // brake disc + caliper behind the spokes
  P.add(cyl(0.016, rimR * 0.80).rot(0, 0, PI / 2).at(x - side * (c.tyreW * 0.5 + 0.004), cy, z),
    { mat: M.GUNMETAL, color: [0.24, 0.23, 0.22], rough: 0.55, metal: 0.9, k: 0.004, tag: 'disc' });
  P.add(box(0.030, 0.075, 0.050, 0.012).at(x - side * (c.tyreW * 0.5 + 0.004), cy + rimR * 0.60, z + 0.05),
    { mat: M.RUST, color: C.rustDark, rough: 0.8, metal: 0.3, k: 0.004, tag: 'caliper' });
  if (opt.missing) {
    P.add(cyl(0.05, 0.055).rot(0, 0, PI / 2).at(x + side * 0.02, cy, z),
      { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.5, metal: 0.8, k: 0.004, tag: 'hub' });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      P.add(sphere(0.014).at(x + side * 0.045, cy + Math.cos(a) * 0.045, z + Math.sin(a) * 0.045),
        { mat: M.GUNMETAL, color: C.chrome, rough: 0.35, metal: 0.9, k: 0.003, tag: 'lug' });
    }
  }
}
export function wheelsPart(P, c) {
  const list = [
    [c.track * 0.5, c.frontAxle], [-c.track * 0.5, c.frontAxle],
    [c.track * 0.5, c.rearAxle], [-c.track * 0.5, c.rearAxle],
  ];
  const tw = [];
  for (let i = 0; i < 4; i++) {
    const x = list[i][0], z = list[i][1];
    const flat = i === c.flatWheel, missing = i === c.missingWheel;
    makeWheel(P, c, x, z, { flat, missing });
    if (!missing) tw.push({ x, y: (flat ? c.wheelR * 0.80 : c.wheelR) - (c.rideDrop || 0), z, r: c.wheelR * (c.burnt ? 0.63 : 1) });
  }
  if (c.missingWheel >= 0) {
    const wx = c.track * 0.5 + 0.85, wz = c.rearAxle - 0.35;
    P.add(lathe(tyreProfile(c, 1), 0.003).at(wx, c.wheelR, wz),
      { mat: M.RUBBER, color: C.rubber, rough: 0.9, metal: 0, k: 0.006, tag: 'tyre' });
    P.add(cyl(c.tyreW * 0.40, c.rimR * 0.995).at(wx, c.wheelR, wz),
      { mat: M.GUNMETAL, color: C.alloy, rough: 0.35, metal: 0.85, k: 0.004, tag: 'rim' });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      P.add(box(0.030, 0.020, c.rimR * 0.46, 0.008).rot(0, a, 0)
        .at(wx + Math.cos(a) * c.rimR * 0.52, c.wheelR + 0.02, wz + Math.sin(a) * c.rimR * 0.52),
        { mat: M.GUNMETAL, color: C.alloy, rough: 0.35, metal: 0.85, k: 0.004, tag: 'rim' });
    }
  }
  P.displace(treadDisp(c, tw), 0.004);
}

// ---------------------------------------------------------------------------
// INTERIOR
// ---------------------------------------------------------------------------
export function interiorPart(P, c) {
  const van = c.kind === 'van';
  const floorY = van ? 0.72 : 0.56;
  const cabZ = van ? 1.25 : 0.05;
  P.add(box(c.W * 0.36, 0.02, c.L * 0.30, 0.01).at(0, floorY, van ? 1.3 : -0.2),
    { mat: M.CLOTH, color: C.carpet, rough: 0.95, metal: 0, k: 0.01, tag: 'floor' });
  P.add(box(0.10, 0.07, 0.9, 0.03).at(0, floorY + 0.04, cabZ - 0.1),
    { mat: M.POLYMER, color: C.black, rough: 0.8, metal: 0, k: 0.01, tag: 'tunnel' });
  const seatX = c.W * 0.21;
  for (const s of [1, -1]) {
    const x = s * seatX;
    P.add(box(0.24, 0.065, 0.25, 0.03).at(x, floorY + 0.16, cabZ),
      { mat: M.LEATHER, color: C.leather, rough: 0.78, metal: 0, k: 0.02, tag: 'seat' });
    P.add(box(0.24, 0.30, 0.075, 0.03).rot(-0.20, 0, 0).at(x, floorY + 0.40, cabZ - 0.20),
      { mat: M.LEATHER, color: C.leather, rough: 0.78, metal: 0, k: 0.02, tag: 'seat' });
    P.add(box(0.13, 0.10, 0.065, 0.025).at(x, floorY + 0.66, cabZ - 0.245),
      { mat: M.LEATHER, color: C.leather, rough: 0.8, metal: 0, k: 0.015, tag: 'seat' });
    P.add(box(0.20, 0.03, 0.30, 0.008).at(x, floorY + 0.09, cabZ),
      { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.6, metal: 0.7, k: 0.006, tag: 'rail' });
  }
  if (!van) {
    const rz = c.kind === 'suv' ? -1.05 : -0.95;
    P.add(box(c.W * 0.34, 0.07, 0.26, 0.03).at(0, floorY + 0.17, rz),
      { mat: M.LEATHER, color: C.leather, rough: 0.8, metal: 0, k: 0.02, tag: 'seat' });
    P.add(box(c.W * 0.34, 0.28, 0.075, 0.03).rot(-0.22, 0, 0).at(0, floorY + 0.40, rz - 0.20),
      { mat: M.LEATHER, color: C.leather, rough: 0.8, metal: 0, k: 0.02, tag: 'seat' });
    for (const hx of [-0.30, 0, 0.30]) {
      P.add(box(0.12, 0.09, 0.06, 0.02).at(hx, floorY + 0.64, rz - 0.245),
        { mat: M.LEATHER, color: C.leather, rough: 0.8, metal: 0, k: 0.015, tag: 'seat' });
    }
  }
  const dz = van ? 1.95 : 0.62, dy = van ? 1.30 : 0.92;
  P.add(box(c.W * 0.40, 0.075, 0.16, 0.03).at(0, dy, dz),
    { mat: M.POLYMER, color: C.black, rough: 0.82, metal: 0, k: 0.02, tag: 'dash' });
  P.add(box(c.W * 0.38, 0.10, 0.05, 0.02).at(0, dy - 0.10, dz + 0.06),
    { mat: M.POLYMER, color: C.black, rough: 0.85, metal: 0, k: 0.015, tag: 'dash' });
  P.add(box(0.16, 0.05, 0.06, 0.015).at(seatX, dy + 0.06, dz - 0.02),
    { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0, k: 0.01, tag: 'dash' });
  P.add(box(0.13, 0.035, 0.016, 0.004).at(seatX, dy + 0.06, dz - 0.055),
    { mat: M.GLASS, color: [0.05, 0.07, 0.07], rough: 0.25, metal: 0, k: 0.004, tag: 'screen' });
  P.add(torus(0.165, 0.017).rot(1.15, 0, 0).at(seatX, dy + 0.02, dz - 0.20),
    { mat: M.POLYMER, color: C.black, rough: 0.75, metal: 0, k: 0.01, tag: 'wheel' });
  P.add(box(0.30, 0.02, 0.02, 0.006).at(seatX, dy + 0.02, dz - 0.20),
    { mat: M.POLYMER, color: C.black, rough: 0.75, metal: 0, k: 0.006, tag: 'wheel' });
  P.add(box(0.02, 0.14, 0.02, 0.006).at(seatX, dy + 0.02, dz - 0.20),
    { mat: M.POLYMER, color: C.black, rough: 0.75, metal: 0, k: 0.006, tag: 'wheel' });
  P.add(cyl(0.03, 0.05).rot(1.15, 0, 0).at(seatX, dy + 0.02, dz - 0.16),
    { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0, k: 0.006, tag: 'wheel' });
  for (const s of [1, -1]) {
    P.add(box(0.02, 0.22, 0.85, 0.01).at(s * (c.W * 0.5 - 0.14), floorY + 0.22, cabZ - 0.1),
      { mat: M.CLOTH, color: C.cloth, rough: 0.92, metal: 0, k: 0.01, tag: 'trim' });
    P.add(box(0.03, 0.03, 0.16, 0.008).at(s * (c.W * 0.5 - 0.13), floorY + 0.30, cabZ + 0.1),
      { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0.2, k: 0.006, tag: 'trim' });
  }
  P.add(cyl(0.05, 0.016).rot(0.3, 0, 0).at(0, floorY + 0.16, cabZ + 0.18),
    { mat: M.POLYMER, color: C.black, rough: 0.6, metal: 0.3, k: 0.006, tag: 'gear' });
  P.add(sphere(0.026).at(0, floorY + 0.21, cabZ + 0.16),
    { mat: M.LEATHER, color: C.leather, rough: 0.7, metal: 0, k: 0.006, tag: 'gear' });
  P.add(cyl(0.09, 0.032).rot(1.4, 0.4, 0).at(-seatX + 0.1, floorY + 0.05, cabZ + 0.3),
    { mat: M.GLASS, color: [0.10, 0.16, 0.10], rough: 0.15, metal: 0, k: 0.006, tag: 'rubbish' });
  P.add(box(0.16, 0.014, 0.22, 0.004).rot(0, 0.5, 0.1).at(seatX - 0.05, floorY + 0.03, cabZ + 0.35),
    { mat: M.CLOTH, color: [0.42, 0.40, 0.36], rough: 0.95, metal: 0, k: 0.004, tag: 'rubbish' });
}

// ---------------------------------------------------------------------------
// LAMPS / TRIM
// ---------------------------------------------------------------------------
export function lamps(P, c) {
  const fz = c.L * 0.5, rz = -c.L * 0.5;
  const lampY = c.shoulderY + 0.10, lampX = c.W * 0.5 - 0.30;
  for (const s of [1, -1]) {
    const hx = s * lampX;
    // reflector bowl + lens + bulbs
    P.add(box(0.20, 0.065, 0.075, 0.02).at(hx, lampY, fz - 0.075),
      { mat: M.GUNMETAL, color: C.chrome, rough: 0.18, metal: 1.0, k: 0.006, tag: 'lamp' });
    for (const dx of [-0.055, 0.055]) {
      P.add(ellipsoid(0.045, 0.040, 0.030).at(hx + dx, lampY, fz - 0.055),
        { mat: M.GUNMETAL, color: C.chrome, rough: 0.12, metal: 1.0, k: 0.006, tag: 'lamp' });
    }
    P.add(sphere(0.018).at(hx - 0.055, lampY, fz - 0.045),
      { mat: M.EMISSIVE, color: C.head, rough: 0.2, metal: 0, emit: 0.0, k: 0.004, tag: 'bulb' });
    P.add(box(0.205, 0.070, 0.016, 0.012).at(hx, lampY, fz - 0.030),
      { mat: M.GLASS, color: C.head, rough: 0.10, metal: 0, k: 0.004, tag: 'lens' });
    if (s > 0) {
      const hole = jaggedBlob(0.06, 0.01, 0.075, 0.045, 515, 12, 0.45);
      P.sub(xform(hole, [hx, lampY, fz - 0.030], [1, 0, 0], [0, 1, 0], [0, 0, 1]), { k: 0.004 });
      P.add(box(0.10, 0.05, 0.02, 0.01).at(hx + 0.05, lampY - 0.01, fz - 0.06),
        { mat: M.RUST, color: C.rustDark, rough: 0.9, metal: 0.2, k: 0.004, tag: 'lamp' });
    }
    const tx = s * lampX;
    P.add(box(0.19, 0.062, 0.07, 0.02).at(tx, lampY + 0.06, rz + 0.075),
      { mat: M.POLYMER, color: C.black, rough: 0.8, metal: 0, k: 0.006, tag: 'lamp' });
    P.add(box(0.185, 0.058, 0.014, 0.010).at(tx, lampY + 0.06, rz + 0.032),
      { mat: M.GLASS, color: C.tail, rough: 0.14, metal: 0, k: 0.004, tag: 'lens' });
    P.add(box(0.16, 0.012, 0.010, 0.004).at(tx, lampY + 0.075, rz + 0.026),
      { mat: M.EMISSIVE, color: C.tail, rough: 0.3, metal: 0, emit: 0.0, k: 0.003, tag: 'bulb' });
    if (s < 0) {
      const hole = jaggedBlob(-0.04, 0.0, 0.06, 0.035, 616, 10, 0.5);
      P.sub(xform(hole, [tx, lampY + 0.06, rz + 0.032], [1, 0, 0], [0, 1, 0], [0, 0, 1]), { k: 0.004 });
    }
  }
  const gy = c.shoulderY - 0.02;
  for (let i = 0; i < 3; i++) {
    P.add(box(0.38, 0.012, 0.022, 0.004).at(0, gy - 0.05 + i * 0.05, fz - 0.045),
      { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.4, metal: 0.8, k: 0.004, tag: 'grille' });
  }
  P.add(ellipsoid(0.045, 0.028, 0.014).at(0, gy, fz - 0.030),
    { mat: M.GUNMETAL, color: C.chrome, rough: 0.15, metal: 1.0, k: 0.004, tag: 'badge' });
  for (const s of [1, -1]) {
    const ix = s * 0.52, iy = c.sillY + 0.16;
    P.add(box(0.19, 0.058, 0.05, 0.015).at(ix, iy, fz - 0.045),
      { mat: M.POLYMER, color: C.black, rough: 0.9, metal: 0, k: 0.004, tag: 'intake' });
    for (let i = 0; i < 3; i++) {
      P.add(box(0.18, 0.008, 0.012, 0.002).at(ix, iy - 0.03 + i * 0.03, fz - 0.030),
        { mat: M.POLYMER, color: C.black, rough: 0.9, metal: 0, k: 0.003, tag: 'intake' });
    }
  }
  P.add(box(0.16, 0.048, 0.010, 0.004).at(0, c.sillY + 0.26, fz + 0.012),
    { mat: M.POLYMER, color: C.plate, rough: 0.55, metal: 0, k: 0.003, tag: 'plate' });
  P.add(box(0.16, 0.048, 0.010, 0.004).at(0, c.shoulderY + 0.02, rz - 0.012),
    { mat: M.POLYMER, color: C.plate, rough: 0.55, metal: 0, k: 0.003, tag: 'plate' });
  const ex = -c.W * 0.28;
  P.add(cyl(0.07, 0.036).rot(PI / 2, 0, 0).at(ex, c.sillY + 0.08, rz + 0.02),
    { mat: M.RUST, color: C.rust, rough: 0.85, metal: 0.5, k: 0.004, tag: 'exhaust' });
  P.sub(cyl(0.075, 0.026).rot(PI / 2, 0, 0).at(ex, c.sillY + 0.08, rz + 0.02), { k: 0.004 });
  P.add(box(c.W * 0.40, 0.018, c.L * 0.36, 0.01).at(0, c.sillY - 0.012, 0),
    { mat: M.POLYMER, color: C.black, rough: 0.95, metal: 0, k: 0.006, tag: 'under' });
  P.add(box(0.05, 0.05, 0.06, 0.01).at(c.W * 0.30, c.sillY + 0.02, rz + 0.03),
    { mat: M.RUST, color: C.rustDark, rough: 0.8, metal: 0.4, k: 0.004, tag: 'tow' });
  for (const s of [1, -1]) {
    P.add(box(0.02, 0.10, 0.16, 0.006).at(s * (c.track * 0.5 + 0.10), c.wheelR - 0.02, c.rearAxle - 0.22),
      { mat: M.RUBBER, color: C.rubber, rough: 0.95, metal: 0, k: 0.004, tag: 'flap' });
  }
  for (const s of [1, -1]) {
    const mx = s * (c.W * 0.5 + 0.06), my = c.belt.y + 0.06, mz = c.belt.z - 0.16;
    P.add(capsule([s * (c.W * 0.5 - 0.02), my - 0.05, mz + 0.02], [mx, my, mz], 0.016),
      { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0, k: 0.006, tag: 'mirror' });
    P.add(box(0.035, 0.055, 0.085, 0.016).at(mx, my + 0.01, mz),
      { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.006, tag: 'mirror' });
    P.add(box(0.010, 0.045, 0.070, 0.008).at(mx - s * 0.020, my + 0.01, mz),
      { mat: M.GLASS, color: [0.55, 0.58, 0.60], rough: 0.05, metal: 1.0, k: 0.003, tag: 'mirror' });
  }
  const sc = c.sideCabin || c.sideCab;
  const i0 = c.sideCabin ? 1 : 5, i1 = c.sideCabin ? 2 : 6;
  const wn = sc[i0], wn2 = sc[i1];
  const wdz = wn2[0] - wn[0], wdy = wn2[1] - wn[1], wl = Math.hypot(wdz, wdy) || 1;
  const wup = [0, -wdz / wl, wdy / wl];
  for (const s of [1, -1]) {
    const a = [s * 0.18, c.cowl.y + 0.01, c.cowl.z - 0.02];
    const b = [s * 0.42, c.cowl.y + 0.01 + wup[1] * 0.30, c.cowl.z - 0.02 + wup[2] * 0.30];
    P.add(strap([a, b], 0.010, 0.008, wup),
      { mat: M.POLYMER, color: C.black, rough: 0.85, metal: 0, k: 0.003, tag: 'wiper' });
  }
  P.add(cyl(0.30, 0.008).rot(0.25, 0, 0.1).at(0, c.roofY + 0.14, -c.L * 0.18),
    { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0.3, k: 0.003, tag: 'antenna' });
  P.add(sphere(0.012).at(0, c.roofY + 0.29, -c.L * 0.18 - 0.07),
    { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0, k: 0.003, tag: 'antenna' });
}

export function detailsPart(P, c) {
  if (c.roofRails) {
    for (const s of [1, -1]) {
      const x = s * c.W * 0.30, pts = [];
      for (let i = 0; i <= 8; i++) pts.push([x, c.roofY + 0.045, lerp(0.30, -1.60, i / 8)]);
      P.add(strap(pts, 0.022, 0.018, [0, 1, 0]),
        { mat: M.GUNMETAL, color: C.black, rough: 0.6, metal: 0.5, k: 0.006, tag: 'rail' });
      for (const z of [0.25, -0.65, -1.55]) {
        P.add(box(0.05, 0.05, 0.07, 0.015).at(x, c.roofY + 0.015, z),
          { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0, k: 0.006, tag: 'rail' });
      }
    }
  }
  if (c.bonnetOpen) {
    P.add(box(0.42, 0.20, 0.46, 0.03).at(0, 0.80, 1.50),
      { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.6, metal: 0.7, k: 0.01, tag: 'engine' });
    P.add(box(0.30, 0.06, 0.34, 0.02).at(0, 0.92, 1.50),
      { mat: M.POLYMER, color: C.black, rough: 0.75, metal: 0, k: 0.008, tag: 'engine' });
    P.add(box(0.16, 0.14, 0.18, 0.02).at(-0.34, 0.84, 1.30),
      { mat: M.POLYMER, color: C.black, rough: 0.8, metal: 0, k: 0.008, tag: 'engine' });
    P.add(box(0.14, 0.12, 0.20, 0.02).at(0.34, 0.82, 1.70),
      { mat: M.POLYMER, color: [0.10, 0.10, 0.12], rough: 0.8, metal: 0, k: 0.008, tag: 'engine' });
    P.add(cyl(0.05, 0.03).rot(0, 0, PI / 2).at(0.34, 0.90, 1.70),
      { mat: M.GUNMETAL, color: C.chrome, rough: 0.3, metal: 0.9, k: 0.004, tag: 'engine' });
    P.add(box(0.60, 0.02, 0.03, 0.006).at(0, 0.96, 1.10),
      { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.5, metal: 0.8, k: 0.004, tag: 'engine' });
  }
  P.add(box(0.06, 0.06, 0.05, 0.01).at(0, c.sillY + 0.10, c.L * 0.5 - 0.02),
    { mat: M.RUST, color: C.rustDark, rough: 0.85, metal: 0.3, k: 0.004, tag: 'tow' });
}

// ---------------------------------------------------------------------------
// DAMAGE (geometry only: craters.  Everything else is paint.)
// ---------------------------------------------------------------------------
export function damage(P, c) {
  if (c.bulletPanel) {
    const bp = c.bulletPanel, F = sideFrame(c), r = rng(bp.seed);
    for (let i = 0; i < bp.n; i++) {
      const a = bp.a + (r() - 0.5) * 0.30, b = bp.b + (r() - 0.5) * 0.16;
      const o = fp(F, a, b), n = F.az;
      const crater = cone([o[0] - n[0] * 0.05, o[1] - n[1] * 0.05, o[2] - n[2] * 0.05],
        [o[0] + n[0] * 0.02, o[1] + n[1] * 0.02, o[2] + n[2] * 0.02], 0.004, 0.020);
      P.sub(crater, { k: 0.003 });
    }
  }
}

// ---------------------------------------------------------------------------
// PAINT — all the dirt, rust, dust, soot, scratches, stripe and star-of-life.
// Shading only.  Nothing here can ever stick out of the silhouette.
// ---------------------------------------------------------------------------
// The mesher may call paints as (x,y,z,nx,ny,nz,out) or (x,y,z,out) or
// (pos,normal,out); accept all three.
function paint(fn) {
  return function (a, b, c, d, e, f, g) {
    let x, y, z, nx, ny, nz, out;
    if (Array.isArray(a) && a.length === 3) {
      x = a[0]; y = a[1]; z = a[2];
      if (Array.isArray(b) && b.length === 3) { nx = b[0]; ny = b[1]; nz = b[2]; out = c; }
      else { nx = 0; ny = 1; nz = 0; out = b; }
    } else if (d !== undefined && d !== null && typeof d === 'object') {
      x = a; y = b; z = c; nx = 0; ny = 1; nz = 0; out = d;
    } else {
      x = a; y = b; z = c; nx = d; ny = e; nz = f; out = g;
    }
    if (!out || typeof out !== 'object') return;
    fn(x, y, z, nx, ny, nz, out);
  };
}
function carPaint(c) {
  const burnt = !!c.burnt;
  const isVan = c.kind === 'van';
  const axF = c.frontAxle, axR = c.rearAxle, wr = c.wheelR;
  const archR = wr + 0.075;
  const beltY = c.belt ? c.belt.y : 1.0;
  const fn = function (x, y, z, nx, ny, nz, out) {
    const mat = out.mat;
    if (mat !== M.PAINT && mat !== M.GUNMETAL && mat !== M.GLASS && mat !== M.POLYMER && mat !== M.RUST) return;
    let r = out.r, g = out.g, b = out.b, rough = out.rough, metal = out.metal;
    const nUp = Math.abs(ny);
    // grime: vertical streaks on the lower body
    const streak = fbm3(x * 2.6 + 11.3, y * 0.55, z * 2.6, 3);
    const low = clamp(1.0 - y / 0.85, 0, 1);
    const grime = clamp(low * 0.95 + 0.30 * streak, 0, 1) * (1.0 - 0.55 * nUp);
    // dust on upward faces
    let dust = 0;
    if (ny > 0.35) dust = clamp((ny - 0.35) / 0.65, 0, 1) * (0.28 + 0.34 * fbm3(x * 1.7 + 4.2, y * 1.7, z * 1.7, 2));
    // rust: wheel arches, sills, random patches
    let rust = 0;
    const dF = Math.hypot(z - axF, y - wr) - archR;
    const dR = Math.hypot(z - axR, y - wr) - archR;
    const dArch = dF < dR ? dF : dR;
    if (dArch < 0.17) rust = clamp((0.17 - dArch) / 0.17, 0, 1) * 0.9;
    if (y < 0.34) { const t = clamp((0.34 - y) / 0.34, 0, 1) * 0.75; if (t > rust) rust = t; }
    const patch = fbm3(x * 4.5 + 3.1, y * 4.5, z * 4.5, 3);
    if (patch > 0.28) { const t = clamp((patch - 0.28) / 0.34, 0, 1) * 0.85; if (t > rust) rust = t; }
    // soot
    let soot = 0;
    if (burnt) soot = clamp(0.55 + 0.5 * fbm3(x * 2.2, y * 2.2, z * 2.2, 3), 0, 1);
    // bird mess on the roof
    let bird = 0;
    if (ny > 0.6 && y > beltY) {
      const bm = fbm3(x * 8.5 + 7.7, y * 8.5, z * 8.5, 2);
      if (bm > 0.40) bird = clamp((bm - 0.40) / 0.25, 0, 1) * 0.8;
    }
    if (grime > 0.002) { const t = grime * 0.72; r += (C.grime[0] - r) * t; g += (C.grime[1] - g) * t; b += (C.grime[2] - b) * t; rough += (0.97 - rough) * t; metal *= (1 - t); }
    if (dust > 0.002) { const t = dust * 0.55; r += (C.dust[0] - r) * t; g += (C.dust[1] - g) * t; b += (C.dust[2] - b) * t; rough += (1.0 - rough) * t; metal *= (1 - t * 0.8); }
    if (rust > 0.002) { const t = rust * 0.9; r += (C.rust[0] - r) * t; g += (C.rust[1] - g) * t; b += (C.rust[2] - b) * t; rough += (0.95 - rough) * t; metal += (0.15 - metal) * t; }
    if (bird > 0.002) { const t = bird * 0.8; r += (C.bird[0] - r) * t; g += (C.bird[1] - g) * t; b += (C.bird[2] - b) * t; rough += (0.95 - rough) * t; }
    if (soot > 0.002) { const t = soot * 0.92; r += (C.soot[0] - r) * t; g += (C.soot[1] - g) * t; b += (C.soot[2] - b) * t; rough += (0.99 - rough) * t; metal *= (1 - t); }
    // scratches: bright metal streaks
    if (mat === M.PAINT) {
      const scr = Math.abs(fbm3(x * 6.5 + 2.2, y * 24.0, z * 6.5, 2));
      if (scr < 0.030) {
        const t = (0.030 - scr) / 0.030 * 0.55;
        r += (0.52 - r) * t; g += (0.53 - g) * t; b += (0.55 - b) * t;
        rough += (0.32 - rough) * t; metal += (0.9 - metal) * t;
      }
    }
    // ambulance livery: red stripe + blue star of life
    if (isVan && mat === M.PAINT) {
      const onSide = Math.abs(nx) > 0.6, onRear = nz < -0.6;
      if ((onSide || onRear) && Math.abs(y - 1.55) < 0.065) {
        const t = 0.9; r += (C.red[0] - r) * t; g += (C.red[1] - g) * t; b += (C.red[2] - b) * t; rough += (0.35 - rough) * t;
      }
      if (onSide && Math.abs(y - 2.05) < 0.16 && Math.abs(z + 1.0) < 0.16) {
        const t = 0.9; r += (C.blue[0] - r) * t; g += (C.blue[1] - g) * t; b += (C.blue[2] - b) * t; rough += (0.4 - rough) * t;
        const ax = Math.abs(y - 2.05), az2 = Math.abs(z + 1.0);
        if (ax < 0.035 || az2 < 0.035) { r += (C.white[0] - r) * 0.9; g += (C.white[1] - g) * 0.9; b += (C.white[2] - b) * 0.9; }
      }
    }
    out.r = r; out.g = g; out.b = b; out.rough = rough; out.metal = metal;
  };
  return paint(fn);
}

// ---------------------------------------------------------------------------
// VAN (ambulance)
// ---------------------------------------------------------------------------
export function vanBody(P, c, V) {
  V = V || vanShapes(c);
  const bw = V.bw, bh = V.bh, bz = V.bz, bcz = V.bcz;
  const boxBody = V.boxBody;
  P.add(boxBody, { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.02, tag: 'paint' });
  const cab = V.cab;
  P.add(cab, { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.03, tag: 'paint' });
  P.add(box(bw * 0.92, 0.10, c.L * 0.44, 0.02).at(0, c.sillY, 0),
    { mat: M.POLYMER, color: C.black, rough: 0.9, metal: 0, k: 0.01, tag: 'chassis' });
  for (const zz of [c.frontAxle, c.rearAxle]) {
    for (const cut of archCut(c, zz)) P.sub(cut, { k: 0.012 });
    for (const s of [1, -1]) {
      P.add(archFlare(c, zz).at(s * (c.track * 0.5 + 0.09), 0, 0),
        { mat: M.POLYMER, color: C.black, rough: 0.75, metal: 0, k: 0.008, tag: 'flare' });
    }
  }
  // hollow the cargo box (80 mm walls) and the cab
  P.sub(V.boxCav, { k: 0.02 });
  P.sub(V.cav, { k: 0.02 });
  for (const w of vanWindowDefs(c)) {
    P.sub(xform(poly(w.pts, 0.22, 0.012, 'z'), w.f.o, w.f.ax, w.f.ay, w.f.az), { k: 0.008, mirror: !!w.mirror });
  }
  // rear opening (cut BEFORE the doors are added so it cannot slice them)
  const rd = c.rearDoor;
  const doorH = (c.boxTop - c.boxBot) * 0.5 - 0.10;
  const doorY = c.boxBot + 0.10 + doorH;
  P.sub(box(bw - 0.06, doorH, 0.10, 0.02).at(0, doorY, c.boxRear + 0.06), { k: 0.01 });
  for (const g of vanGaps(c)) {
    P.groove(g, { width: 0.006, depth: 0.005, k: 0.0015, mat: M.POLYMER, color: C.black, rough: 0.85, metal: 0, tag: 'gap' });
  }
  // rear doors: one wide open, one hanging.  SOLID slabs clipped from the box.
  for (const s of [1, -1]) {
    const hx = s * (bw - 0.05);
    const region = box(bw * 0.5 - 0.02, doorH - 0.02, 0.06, 0.02).at(s * bw * 0.5, doorY, c.boxRear + 0.02);
    const door = clip(boxBody, region, 0.01);
    const ang = s > 0 ? -rd.open : rd.hang;
    const opened = door.at(-hx, 0, -c.boxRear).rot(0, ang, 0).at(hx, 0, c.boxRear);
    P.add(opened, { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.004, tag: 'paint' });
    const win = box(0.30, 0.28, 0.02, 0.03).at(s * bw * 0.5, doorY + 0.45, c.boxRear + 0.02)
      .at(-hx, 0, -c.boxRear).rot(0, ang, 0).at(hx, 0, c.boxRear);
    P.add(win, { mat: M.GLASS, color: C.glass, rough: 0.12, metal: 0, k: 0.004, tag: 'glass' });
    const hnd = box(0.03, 0.03, 0.10, 0.008).at(s * (bw * 0.5 - 0.10), doorY - 0.30, c.boxRear + 0.02)
      .at(-hx, 0, -c.boxRear).rot(0, ang, 0).at(hx, 0, c.boxRear);
    P.add(hnd, { mat: M.GUNMETAL, color: C.chrome, rough: 0.3, metal: 0.9, k: 0.004, tag: 'handle' });
  }
  // roof light bar: red live, blue broken
  P.add(box(0.62, 0.05, 0.16, 0.02).at(0, c.boxTop + 0.03, 0.45),
    { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0.2, k: 0.006, tag: 'lightbar' });
  P.add(ellipsoid(0.16, 0.075, 0.10).at(-0.20, c.boxTop + 0.10, 0.45),
    { mat: M.EMISSIVE, color: C.red, rough: 0.2, metal: 0, emit: 0.55, k: 0.006, tag: 'lightbar' });
  P.add(ellipsoid(0.16, 0.075, 0.10).at(0.20, c.boxTop + 0.10, 0.45),
    { mat: M.GLASS, color: [0.10, 0.12, 0.20], rough: 0.35, metal: 0, emit: 0.0, k: 0.006, tag: 'lightbar' });
  P.groove(box(0.30, 0.10, 0.20, 0.02).at(0.20, c.boxTop + 0.10, 0.45),
    { width: 0.010, depth: 0.02, k: 0.002, mat: M.GLASS, color: [0.30, 0.32, 0.36], rough: 0.6, metal: 0, tag: 'crack' });
  for (const s of [1, -1]) {
    P.add(box(0.03, 0.06, 0.10, 0.008).at(s * 0.28, c.boxTop + 0.02, 0.45),
      { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.5, metal: 0.7, k: 0.004, tag: 'lightbar' });
  }
  // stretcher rails + stretcher + cabinets
  for (const s of [1, -1]) {
    P.add(capsule([s * 0.45, 0.95, c.boxRear + 0.25], [s * 0.45, 0.95, 0.55], 0.020),
      { mat: M.GUNMETAL, color: C.chrome, rough: 0.3, metal: 0.9, k: 0.006, tag: 'rail' });
    for (const z of [-2.4, -1.4, -0.4]) {
      P.add(box(0.05, 0.30, 0.05, 0.01).at(s * 0.45, 0.80, z),
        { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.5, metal: 0.7, k: 0.006, tag: 'rail' });
    }
    P.add(box(0.06, 0.55, 1.6, 0.02).at(s * (bw - 0.10), 1.35, -1.2),
      { mat: M.POLYMER, color: C.white, rough: 0.6, metal: 0.1, k: 0.01, tag: 'cabinet' });
    for (let i = 0; i < 4; i++) {
      P.add(box(0.02, 0.10, 0.34, 0.006).at(s * (bw - 0.14), 1.15 + i * 0.14, -1.2),
        { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0.1, k: 0.004, tag: 'cabinet' });
    }
  }
  P.add(box(0.44, 0.05, 1.7, 0.02).at(0, 0.98, -1.2),
    { mat: M.CLOTH, color: [0.55, 0.55, 0.52], rough: 0.9, metal: 0, k: 0.01, tag: 'stretcher' });
  P.add(box(0.40, 0.06, 0.5, 0.02).at(0, 1.02, -1.9),
    { mat: M.CLOTH, color: [0.42, 0.10, 0.10], rough: 0.9, metal: 0, k: 0.01, tag: 'stretcher' });
  P.add(cyl(0.04, 0.02).rot(0, 0, PI / 2).at(0.30, 1.05, -0.5),
    { mat: M.GLASS, color: [0.10, 0.16, 0.10], rough: 0.15, metal: 0, k: 0.004, tag: 'bottle' });
  // cab: dash, wheel, seats, handles, mirrors
  P.add(box(c.W * 0.40, 0.09, 0.18, 0.03).at(0, 1.30, 1.95),
    { mat: M.POLYMER, color: C.black, rough: 0.82, metal: 0, k: 0.02, tag: 'dash' });
  P.add(torus(0.17, 0.018).rot(1.15, 0, 0).at(c.W * 0.21, 1.32, 1.75),
    { mat: M.POLYMER, color: C.black, rough: 0.75, metal: 0, k: 0.01, tag: 'wheel' });
  for (const s of [1, -1]) {
    const x = s * c.W * 0.21;
    P.add(box(0.26, 0.07, 0.26, 0.03).at(x, 0.95, 1.25),
      { mat: M.CLOTH, color: C.cloth, rough: 0.9, metal: 0, k: 0.02, tag: 'seat' });
    P.add(box(0.26, 0.32, 0.08, 0.03).rot(-0.18, 0, 0).at(x, 1.18, 1.05),
      { mat: M.CLOTH, color: C.cloth, rough: 0.9, metal: 0, k: 0.02, tag: 'seat' });
    P.add(box(0.14, 0.10, 0.07, 0.025).at(x, 1.44, 1.00),
      { mat: M.CLOTH, color: C.cloth, rough: 0.9, metal: 0, k: 0.015, tag: 'seat' });
    P.add(box(0.02, 0.03, 0.10, 0.008).at(s * (c.W * 0.5 - 0.01), 1.30, 1.55),
      { mat: M.GUNMETAL, color: C.chrome, rough: 0.3, metal: 0.9, k: 0.004, tag: 'handle' });
    const mx = s * (c.W * 0.5 + 0.07);
    P.add(capsule([s * (c.W * 0.5 - 0.02), 1.42, 2.10], [mx, 1.48, 2.05], 0.018),
      { mat: M.POLYMER, color: C.black, rough: 0.7, metal: 0, k: 0.006, tag: 'mirror' });
    P.add(box(0.04, 0.07, 0.10, 0.018).at(mx, 1.50, 2.05),
      { mat: M.PAINT, color: c.paint, rough: c.paintRough, metal: c.paintMetal, k: 0.006, tag: 'mirror' });
  }
  // grille, lamps, plates, exhaust, bull bar
  P.add(box(0.44, 0.10, 0.06, 0.02).at(0, 1.05, c.L * 0.5 - 0.03),
    { mat: M.POLYMER, color: C.black, rough: 0.85, metal: 0, k: 0.006, tag: 'grille' });
  for (let i = 0; i < 3; i++) {
    P.add(box(0.42, 0.016, 0.02, 0.004).at(0, 1.01 + i * 0.04, c.L * 0.5 - 0.045),
      { mat: M.GUNMETAL, color: C.chrome, rough: 0.3, metal: 0.9, k: 0.004, tag: 'grille' });
  }
  for (const s of [1, -1]) {
    P.add(box(0.22, 0.09, 0.08, 0.02).at(s * 0.72, 1.10, c.L * 0.5 - 0.05),
      { mat: M.GLASS, color: C.head, rough: 0.10, metal: 0, k: 0.006, tag: 'lens' });
    P.add(box(0.20, 0.07, 0.05, 0.02).at(s * 0.72, 1.10, c.L * 0.5 - 0.09),
      { mat: M.GUNMETAL, color: C.chrome, rough: 0.15, metal: 1.0, k: 0.006, tag: 'lamp' });
    P.add(box(0.18, 0.06, 0.06, 0.02).at(s * 0.72, 1.05, -c.L * 0.5 + 0.04),
      { mat: M.GLASS, color: C.tail, rough: 0.14, metal: 0, k: 0.006, tag: 'lens' });
  }
  P.add(box(0.18, 0.05, 0.014, 0.004).at(0, 0.85, c.L * 0.5 + 0.01),
    { mat: M.POLYMER, color: C.plate, rough: 0.55, metal: 0, k: 0.003, tag: 'plate' });
  P.add(cyl(0.08, 0.04).rot(PI / 2, 0, 0).at(-0.6, 0.55, -c.L * 0.5 + 0.02),
    { mat: M.RUST, color: C.rust, rough: 0.85, metal: 0.5, k: 0.004, tag: 'exhaust' });
  for (const s of [1, -1]) {
    P.add(capsule([s * 0.55, 0.60, c.L * 0.5 - 0.02], [s * 0.55, 1.25, c.L * 0.5 - 0.06], 0.030),
      { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.5, metal: 0.7, k: 0.006, tag: 'bullbar' });
  }
  P.add(capsule([-0.55, 1.22, c.L * 0.5 - 0.06], [0.55, 1.22, c.L * 0.5 - 0.06], 0.028),
    { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.5, metal: 0.7, k: 0.006, tag: 'bullbar' });
  P.add(capsule([-0.55, 0.85, c.L * 0.5 - 0.04], [0.55, 0.85, c.L * 0.5 - 0.04], 0.026),
    { mat: M.GUNMETAL, color: C.gunmetal, rough: 0.5, metal: 0.7, k: 0.006, tag: 'bullbar' });
  if (c.crumple) P.displace(crumpleFn(c.crumple), (c.crumple.amp || 0.08) * 1.6);
  if (c.dents) for (const d of c.dents) P.displace(dentFn(d), d.amp * 1.4);
}
export function vanWindowDefs(c) {
  const s0 = c.sideCab[5], s1 = c.sideCab[6];
  const dz = s1[0] - s0[0], dy = s1[1] - s0[1], wl = Math.hypot(dz, dy) || 1;
  const wind = frame([0, s0[1], s0[0]], [1, 0, 0], [0, dy / wl, dz / wl]);
  const side = sideFrame(c);
  return [
    { name: 'windscreen', f: wind, pts: c.windscreen.pts, hole: c.windscreen.hole, cracks: c.windscreen.cracks, rough: 0.16, color: C.glassLight, mirror: false },
    { name: 'frontWindow', f: side, pts: c.frontWindow.pts, hole: null, cracks: 0, rough: 0.10, color: c.glassColor, mirror: true },
  ];
}
function vanGaps(c) {
  const bw = c.W * 0.5, out = [];
  out.push(tube([[bw - 0.004, c.boxBot + 0.15, c.boxRear + 0.1], [bw - 0.004, c.boxTop - 0.12, c.boxRear + 0.1],
    [bw - 0.004, c.boxTop - 0.12, c.boxFront - 0.1], [bw - 0.004, c.boxBot + 0.15, c.boxFront - 0.1]], 0, 0.001));
  out.push(tube([[0, c.boxBot + 0.1, c.boxRear - 0.004], [0, c.boxTop - 0.1, c.boxRear - 0.004]], 0, 0.001));
  out.push(tube([[bw - 0.004, 0.70, 1.95], [bw - 0.004, 1.95, 1.95], [bw - 0.004, 1.95, 0.95], [bw - 0.004, 0.70, 0.95]], 0, 0.001));
  return out;
}

// ---------------------------------------------------------------------------
// ASSEMBLY
// ---------------------------------------------------------------------------
function carSockets(c) {
  const van = c.kind === 'van';
  const s = {
    hood: { bone: -1, pos: [0, c.shoulderY + 0.30, c.L * 0.32] },
    boot: { bone: -1, pos: [0, c.shoulderY + 0.28, -c.L * 0.38] },
    roof: { bone: -1, pos: [0, c.roofY + 0.02, -c.L * 0.08] },
    driver: { bone: -1, pos: [c.W * 0.21, van ? 0.95 : 0.72, van ? 1.25 : 0.05] },
    passenger: { bone: -1, pos: [-c.W * 0.21, van ? 0.95 : 0.72, van ? 1.25 : 0.05] },
    rearSeat: { bone: -1, pos: [0, van ? 0.95 : 0.75, van ? -1.2 : -0.95] },
    exhaust: { bone: -1, pos: [-c.W * 0.28, c.sillY + 0.08, -c.L * 0.5] },
    wheelFL: { bone: -1, pos: [c.track * 0.5, c.wheelR, c.frontAxle] },
    wheelFR: { bone: -1, pos: [-c.track * 0.5, c.wheelR, c.frontAxle] },
    wheelRL: { bone: -1, pos: [c.track * 0.5, c.wheelR, c.rearAxle] },
    wheelRR: { bone: -1, pos: [-c.track * 0.5, c.wheelR, c.rearAxle] },
  };
  if (van) s.lightbar = { bone: -1, pos: [0, c.boxTop + 0.12, 0.45] };
  return s;
}
function carExtra(c) {
  const van = c.kind === 'van';
  return {
    kind: c.kind, variant: c.name, burnt: !!c.burnt,
    paint: c.paint, paintRough: c.paintRough, paintMetal: c.paintMetal,
    length: c.L, width: c.W, height: c.H,
    wheelR: c.wheelR, wheelbase: c.frontAxle - c.rearAxle,
    frontAxle: c.frontAxle, rearAxle: c.rearAxle, track: c.track,
    wheels: [
      { x: c.track * 0.5, z: c.frontAxle, flat: c.flatWheel === 0, missing: c.missingWheel === 0 },
      { x: -c.track * 0.5, z: c.frontAxle, flat: c.flatWheel === 1, missing: c.missingWheel === 1 },
      { x: c.track * 0.5, z: c.rearAxle, flat: c.flatWheel === 2, missing: c.missingWheel === 2 },
      { x: -c.track * 0.5, z: c.rearAxle, flat: c.flatWheel === 3, missing: c.missingWheel === 3 },
    ],
    seats: c.seats || 2, van,
  };
}
export const CAR_LODS = [
  { res: 0.011, tris: 42000 },
  { res: 0.026, tris: 13000 },
  { res: 0.055, tris: 3600 },
];
export function buildCar(c) {
  const sculpt = new Sculpt(c.name, { sockets: carSockets(c), extra: carExtra(c), aoScale: 1.0 });
  const body = sculpt.part('body', { res: 0.011, tris: 28000, simplifyError: 0.004 });
  const glass = sculpt.part('glass', { res: 0.005, tris: 2600, simplifyError: 0.002 });
  const interior = sculpt.part('interior', { res: 0.012, tris: 4200, simplifyError: 0.006 });
  const wheels = sculpt.part('wheels', { res: 0.008, tris: 7000, simplifyError: 0.003 });
  const details = sculpt.part('details', { res: 0.006, tris: 5200, simplifyError: 0.002 });
  const S = shapesFor(c);
  if (c.kind === 'van') {
    vanBody(body, c, S);
    for (const w of vanWindowDefs(c)) {
      const slab = xform(poly(w.pts, 0.014, 0.006, 'z'), w.f.o, w.f.ax, w.f.ay, w.f.az);
      glass.add(slab, { mat: M.GLASS, color: w.color, rough: w.rough, metal: 0, k: 0.004, tag: 'glass', mirror: w.mirror });
      if (w.hole) {
        const h = w.hole;
        glass.sub(xform(jaggedBlob(h[0], h[1], h[2], h[3], h[4], 16, 0.38), w.f.o, w.f.ax, w.f.ay, w.f.az),
          { k: 0.004, mirror: w.mirror });
      }
    }
    interiorPart(interior, c);
    wheelsPart(wheels, c);
    lamps(details, c);
    detailsPart(details, c);
    damage(body, c);
  } else {
    carBody(body, c, S);
    windows(glass, c, S);
    interiorPart(interior, c);
    wheelsPart(wheels, c);
    lamps(details, c);
    detailsPart(details, c);
    damage(body, c);
  }
  body.paint(carPaint(c));
  return sculpt;
}
// bake.mjs meshes and writes the Sculpt; no writer module is needed here.
