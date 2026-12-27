// THE HARBINGER — final boss sculpt.
// Towering winged mutant, 5.4 m half-upright, ~13.5 m wingspan.
// Fused human anatomy + bat wings: digitigrade legs, split sternum with a glowing
// heart sac, withered second arms, long skull with deep-set glowing eyes, horn
// crown, split jaw, segmented tail with a bone blade, tattered skin, grown-in
// harness, chains and the dried remains of a lab restraint on the left arm.
// Metres, Y up, +Z front, left = +X. Own skeleton, bind pose standing, wings half spread.
import {
  TAU, clamp, lerp, smin, smax,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, poly, lathe, strap,
  fn, halfspace, noise3, fbm3, ridge3, cell3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';
import { skelMap } from './_human.mjs';

// ---------------------------------------------------------------------------
// palette (sRGB 0..1) — dark brown-black / violet hide, pale bone, red flesh
const SKIN = [0.115, 0.092, 0.112];
const SKIN2 = [0.165, 0.125, 0.140];
const FLESH = [0.340, 0.075, 0.085];
const FLESH_D = [0.195, 0.042, 0.050];
const BONE = [0.660, 0.620, 0.520];
const BONE_D = [0.420, 0.380, 0.300];
const MEMBRANE = [0.300, 0.100, 0.095];
const GLOW = [1.000, 0.280, 0.050];
const GLOW2 = [1.000, 0.520, 0.140];
const CORDURA = [0.110, 0.120, 0.100];
const GUNMETAL = [0.170, 0.170, 0.180];
const RUST = [0.260, 0.140, 0.075];
const DARK = [0.035, 0.028, 0.030];

// ---------------------------------------------------------------------------
// tiny vector helpers (plain arrays; offline tool, allocation is fine)
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vnorm(a) { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function vlerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function vcross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

// deterministic local RNG (mulberry32) — never Math.random
function rngFrom(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// skeleton — exact names/parents from the design brief
function bone(name, parent, pos, tail) { return { name, parent, pos, tail }; }
function mirrorBone(b) {
  const name = b.name.endsWith('L') ? b.name.slice(0, -1) + 'R' : b.name;
  const parent = (typeof b.parent === 'string' && b.parent.endsWith('L')) ? b.parent.slice(0, -1) + 'R' : b.parent;
  return bone(name, parent, [-b.pos[0], b.pos[1], b.pos[2]], b.tail ? [-b.tail[0], b.tail[1], -b.tail[2]] : null);
}

// wing joint positions, shared by the skeleton, the sculpt and the paint
function wingPoints(s) {
  return {
    R0: [s * 0.30, 3.85, -0.30],   // root, buried in the back mass
    E: [s * 1.75, 4.80, -0.60],    // elbow
    W: [s * 3.35, 5.35, -0.50],    // wrist
    A: [s * 6.60, 5.00, -0.75],    // finger 1 (leading, longest)
    D: [s * 6.15, 3.85, -0.95],    // finger 2
    B: [s * 5.35, 2.85, -1.05],    // finger 3
    C: [s * 3.70, 2.15, -1.00],    // finger 4 (inner, from the elbow)
    H: [s * 0.32, 2.60, -0.55],    // membrane attachment at the hip
  };
}

const CORE = [
  bone('hips', null, [0, 2.35, -0.25], [0, 2.75, -0.15]),
  bone('spine', 'hips', [0, 2.75, -0.15], [0, 3.30, 0.05]),
  bone('chest', 'spine', [0, 3.30, 0.05], [0, 3.95, 0.30]),
  bone('neck', 'chest', [0, 3.95, 0.30], [0, 4.25, 0.62]),
  bone('neck2', 'neck', [0, 4.25, 0.62], [0, 4.50, 0.95]),
  bone('head', 'neck2', [0, 4.50, 0.95], [0, 4.55, 1.75]),
  bone('jaw', 'head', [0, 4.38, 1.05], [0, 4.18, 1.65]),
];
const ARM_L = [
  bone('clavL', 'chest', [0.20, 3.75, 0.05], [0.62, 3.70, 0.10]),
  bone('upperArmL', 'clavL', [0.62, 3.70, 0.10], [1.05, 2.95, 0.05]),
  bone('forearmL', 'upperArmL', [1.05, 2.95, 0.05], [1.35, 2.20, 0.45]),
  bone('handL', 'forearmL', [1.35, 2.20, 0.45], [1.42, 1.95, 0.60]),
  bone('fingersL', 'handL', [1.42, 1.95, 0.60], [1.50, 1.55, 0.75]),
];
const LEG_L = [
  bone('thighL', 'hips', [0.32, 2.25, -0.25], [0.45, 1.45, 0.25]),
  bone('shinL', 'thighL', [0.45, 1.45, 0.25], [0.45, 0.75, -0.45]),
  bone('footL', 'shinL', [0.45, 0.75, -0.45], [0.47, 0.10, -0.10]),
  bone('toeL', 'footL', [0.47, 0.10, -0.10], [0.50, 0.05, 0.45]),
];
const WING_L = (() => {
  const P = wingPoints(1);
  return [
    bone('wing1L', 'chest', P.R0, P.E),
    bone('wing2L', 'wing1L', P.E, P.W),
    bone('wing3L', 'wing2L', P.W, P.A),
    bone('wingAL', 'wing3L', P.W, P.A),
    bone('wingDL', 'wing3L', P.W, P.D),
    bone('wingBL', 'wing3L', P.W, P.B),
    bone('wingCL', 'wing2L', P.E, P.C),
  ];
})();
const TAIL_BONES = [
  bone('tail1', 'hips', [0, 2.25, -0.60], [0, 1.95, -1.25]),
  bone('tail2', 'tail1', [0, 1.95, -1.25], [0, 1.60, -2.00]),
  bone('tail3', 'tail2', [0, 1.60, -2.00], [0, 1.35, -2.80]),
  bone('tail4', 'tail3', [0, 1.35, -2.80], [0, 1.20, -3.70]),
];
// core, arms L, legs L, arms R, legs R, wings L, wings R, tail
export const BOSS_SKELETON = [
  ...CORE,
  ...ARM_L, ...LEG_L,
  ...ARM_L.map(mirrorBone), ...LEG_L.map(mirrorBone),
  ...WING_L, ...WING_L.map(mirrorBone),
  ...TAIL_BONES,
];

const BOSS_RADIUS = {
  hips: 0.36, spine: 0.32, chest: 0.46, neck: 0.24, neck2: 0.20, head: 0.24, jaw: 0.15,
  clavL: 0.16, upperArmL: 0.15, forearmL: 0.12, handL: 0.10, fingersL: 0.08,
  thighL: 0.22, shinL: 0.14, footL: 0.11, toeL: 0.08,
  wing1L: 0.18, wing2L: 0.13, wing3L: 0.09, wingAL: 0.07, wingDL: 0.06, wingBL: 0.06, wingCL: 0.07,
  tail1: 0.24, tail2: 0.16, tail3: 0.10, tail4: 0.06,
};
for (const k of Object.keys(BOSS_RADIUS)) {
  if (k.endsWith('L')) BOSS_RADIUS[k.slice(0, -1) + 'R'] = BOSS_RADIUS[k];
}

const SOCKETS = {
  heart: { bone: 'chest', pos: [0, 3.40, 0.50] },
  mouth: { bone: 'jaw', pos: [0, 4.28, 1.55] },
  handL: { bone: 'handL', pos: [1.42, 1.95, 0.60] },
  handR: { bone: 'handR', pos: [-1.42, 1.95, 0.60] },
  footL: { bone: 'footL', pos: [0.47, 0.10, -0.10] },
  footR: { bone: 'footR', pos: [-0.47, 0.10, -0.10] },
  wingtipL: { bone: 'wingAL', pos: [6.60, 5.00, -0.75] },
  wingtipR: { bone: 'wingAR', pos: [-6.60, 5.00, -0.75] },
  throat: { bone: 'neck2', pos: [0, 4.30, 0.72] },
};
const EXTRA = { weak: { bone: 'chest', pos: [0, 3.40, 0.50], r: 0.34 } };

// segments used by the paint pass to darken the membrane near the wing bones
const WING_BONE_SEGS = [];
for (const s of [1, -1]) {
  const P = wingPoints(s);
  WING_BONE_SEGS.push(
    [P.R0, P.E, 0.20], [P.E, P.W, 0.16], [P.W, P.A, 0.07],
    [P.W, P.D, 0.06], [P.W, P.B, 0.055], [P.E, P.C, 0.06], [P.R0, P.H, 0.10],
  );
}
function segDist2(px, py, pz, a, b) {
  const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
  const wx = px - a[0], wy = py - a[1], wz = pz - a[2];
  const ee = ex * ex + ey * ey + ez * ez;
  let t = ee > 1e-9 ? (wx * ex + wy * ey + wz * ez) / ee : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = wx - ex * t, dy = wy - ey * t, dz = wz - ez * t;
  return dx * dx + dy * dy + dz * dz;
}

// ---------------------------------------------------------------------------
// membrane machinery: sagged / scalloped panels tessellated into triangles,
// accelerated by a median-split BVH so the distance query is exact and fast.
// Each panel gets its OWN bvh + tight bounding sphere so the mesher prunes well.
const SAG_DIR = vnorm([0, -1, -0.32]);

function makeSampler(p) {
  const c = p.corners;
  const tri = c.length === 3;
  const sag = p.sag || 0;
  const sd = p.sagDir || SAG_DIR;
  const scallop = p.scallop || 0;
  const wave = p.wave || 0;
  const ripple = p.ripple || 0;
  if (tri) {
    const c0 = c[0], c1 = c[1], c2 = c[2];
    return function (u, v, out) {
      const w = 1 - u - v;
      let x = w * c0[0] + u * c1[0] + v * c2[0];
      let y = w * c0[1] + u * c1[1] + v * c2[1];
      let z = w * c0[2] + u * c1[2] + v * c2[2];
      if (sag !== 0 || ripple !== 0) {
        const bell = 27 * u * v * w;
        const s = sag * bell + ripple * bell * Math.sin(3.1 * u + 1.7) * Math.sin(2.3 * v + 0.4);
        x += sd[0] * s; y += sd[1] * s; z += sd[2] * s;
      }
      if (scallop !== 0) {
        const uv = u + v;
        if (uv > 1e-6) {
          const t = u / uv;
          const fx = (1 - t) * c1[0] + t * c2[0], fy = (1 - t) * c1[1] + t * c2[1], fz = (1 - t) * c1[2] + t * c2[2];
          let dx = c0[0] - fx, dy = c0[1] - fy, dz = c0[2] - fz;
          const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
          const sc = scallop * Math.sin(Math.PI * t) * (1 + wave * Math.sin(3 * Math.PI * t)) * uv;
          x += dx * sc; y += dy * sc; z += dz * sc;
        }
      }
      out[0] = x; out[1] = y; out[2] = z;
    };
  }
  const c0 = c[0], c1 = c[1], c2 = c[2], c3 = c[3];
  return function (u, v, out) {
    const w0 = (1 - u) * (1 - v), w1 = u * (1 - v), w2 = u * v, w3 = (1 - u) * v;
    let x = w0 * c0[0] + w1 * c1[0] + w2 * c2[0] + w3 * c3[0];
    let y = w0 * c0[1] + w1 * c1[1] + w2 * c2[1] + w3 * c3[1];
    let z = w0 * c0[2] + w1 * c1[2] + w2 * c2[2] + w3 * c3[2];
    if (sag !== 0 || ripple !== 0) {
      const bell = 16 * u * (1 - u) * v * (1 - v);
      const s = sag * bell + ripple * bell * Math.sin(4.1 * u + 0.7) * Math.sin(3.3 * v + 2.1);
      x += sd[0] * s; y += sd[1] * s; z += sd[2] * s;
    }
    if (scallop !== 0) {
      const fx = (1 - u) * c2[0] + u * c3[0], fy = (1 - u) * c2[1] + u * c3[1], fz = (1 - u) * c2[2] + u * c3[2];
      const ox = (1 - u) * c0[0] + u * c1[0], oy = (1 - u) * c0[1] + u * c1[1], oz = (1 - u) * c0[2] + u * c1[2];
      let dx = ox - fx, dy = oy - fy, dz = oz - fz;
      const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      const sc = scallop * Math.sin(Math.PI * u) * (1 + wave * Math.sin(3 * Math.PI * u)) * v * v;
      x += dx * sc; y += dy * sc; z += dz * sc;
    }
    out[0] = x; out[1] = y; out[2] = z;
  };
}

function tessellateQuad(sample, n, out) {
  const pts = new Array((n + 1) * (n + 1));
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const p = [0, 0, 0];
      sample(i / n, j / n, p);
      pts[j * (n + 1) + i] = p;
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = pts[j * (n + 1) + i], b = pts[j * (n + 1) + i + 1];
      const c = pts[(j + 1) * (n + 1) + i + 1], d = pts[(j + 1) * (n + 1) + i];
      out.push([a, b, c]); out.push([a, c, d]);
    }
  }
}
function tessellateTri(sample, n, out) {
  const pts = [], index = [];
  for (let j = 0; j <= n; j++) {
    index[j] = [];
    for (let i = 0; i <= n - j; i++) {
      const p = [0, 0, 0];
      sample(i / n, j / n, p);
      index[j][i] = pts.length;
      pts.push(p);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n - j; i++) {
      out.push([pts[index[j][i]], pts[index[j][i + 1]], pts[index[j + 1][i]]]);
      if (i < n - j - 1) out.push([pts[index[j][i + 1]], pts[index[j + 1][i + 1]], pts[index[j + 1][i]]]);
    }
  }
}

// Ericson, Real-Time Collision Detection: closest point on triangle.
function triDist(px, py, pz, t) {
  const a = t[0], b = t[1], c = t[2];
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return Math.sqrt(apx * apx + apy * apy + apz * apz);
  const bpx = px - b[0], bpy = py - b[1], bpz = pz - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return Math.sqrt(bpx * bpx + bpy * bpy + bpz * bpz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return Math.sqrt((apx - abx * v) ** 2 + (apy - aby * v) ** 2 + (apz - abz * v) ** 2); }
  const cpx = px - c[0], cpy = py - c[1], cpz = pz - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return Math.sqrt(cpx * cpx + cpy * cpy + cpz * cpz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return Math.sqrt((apx - acx * w) ** 2 + (apy - acy * w) ** 2 + (apz - acz * w) ** 2); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return Math.sqrt((bpx + (cpx - bpx) * w) ** 2 + (bpy + (cpy - bpy) * w) ** 2 + (bpz + (cpz - bpz) * w) ** 2);
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  return Math.sqrt((apx - abx * v - acx * w) ** 2 + (apy - aby * v - acy * w) ** 2 + (apz - abz * v - acz * w) ** 2);
}

function buildBVH(tris, depth) {
  depth = depth || 0;
  const node = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], tris: null, left: null, right: null };
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    for (let k = 0; k < 3; k++) {
      const p = t[k];
      if (p[0] < node.min[0]) node.min[0] = p[0];
      if (p[1] < node.min[1]) node.min[1] = p[1];
      if (p[2] < node.min[2]) node.min[2] = p[2];
      if (p[0] > node.max[0]) node.max[0] = p[0];
      if (p[1] > node.max[1]) node.max[1] = p[1];
      if (p[2] > node.max[2]) node.max[2] = p[2];
    }
  }
  if (tris.length <= 4 || depth >= 14) { node.tris = tris; return node; }
  const ex = node.max[0] - node.min[0], ey = node.max[1] - node.min[1], ez = node.max[2] - node.min[2];
  const axis = (ex >= ey && ex >= ez) ? 0 : (ey >= ez ? 1 : 2);
  const idx = new Array(tris.length);
  const cent = new Array(tris.length);
  for (let i = 0; i < tris.length; i++) {
    idx[i] = i;
    const t = tris[i];
    cent[i] = (t[0][axis] + t[1][axis] + t[2][axis]) / 3;
  }
  idx.sort((a, b) => cent[a] - cent[b]);
  const mid = tris.length >> 1;
  const left = new Array(mid), right = new Array(tris.length - mid);
  for (let i = 0; i < mid; i++) left[i] = tris[idx[i]];
  for (let i = mid; i < tris.length; i++) right[i - mid] = tris[idx[i]];
  node.left = buildBVH(left, depth + 1);
  node.right = buildBVH(right, depth + 1);
  return node;
}

const BVH_STACK = [];
function bvhDist(root, x, y, z) {
  let best = Infinity;
  const stack = BVH_STACK;
  stack.length = 0;
  stack.push(root);
  while (stack.length) {
    const node = stack.pop();
    let dx = 0, dy = 0, dz = 0;
    if (x < node.min[0]) dx = node.min[0] - x; else if (x > node.max[0]) dx = x - node.max[0];
    if (y < node.min[1]) dy = node.min[1] - y; else if (y > node.max[1]) dy = y - node.max[1];
    if (z < node.min[2]) dz = node.min[2] - z; else if (z > node.max[2]) dz = z - node.max[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= best * best) continue;
    if (node.tris) {
      const ts = node.tris;
      for (let i = 0; i < ts.length; i++) {
        const d = triDist(x, y, z, ts[i]);
        if (d < best) best = d;
      }
    } else {
      stack.push(node.left); stack.push(node.right);
    }
  }
  return best;
}

// Tessellate every panel, build one BVH per panel, return exact sheet distance
// plus per-panel bounds / tight bounding spheres and the samplers.
function buildMembrane(panels, opts) {
  const o = opts || {};
  const out = { panels: [], c: [0, 0, 0], R: 0 };
  let gmnx = Infinity, gmny = Infinity, gmnz = Infinity, gmxx = -Infinity, gmxy = -Infinity, gmxz = -Infinity;
  for (let pi = 0; pi < panels.length; pi++) {
    const panel = panels[pi];
    const sample = makeSampler(panel);
    const tris = [];
    const n = panel.tess || o.tess || 8;
    if (panel.corners.length === 3) tessellateTri(sample, n, tris);
    else tessellateQuad(sample, n, tris);
    let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      for (let k = 0; k < 3; k++) {
        const p = t[k];
        if (p[0] < mnx) mnx = p[0]; if (p[1] < mny) mny = p[1]; if (p[2] < mnz) mnz = p[2];
        if (p[0] > mxx) mxx = p[0]; if (p[1] > mxy) mxy = p[1]; if (p[2] > mxz) mxz = p[2];
      }
    }
    if (mnx < gmnx) gmnx = mnx; if (mxx > gmxx) gmxx = mxx;
    if (mny < gmny) gmny = mny; if (mxy > gmxy) gmxy = mxy;
    if (mnz < gmnz) gmnz = mnz; if (mxz > gmxz) gmxz = mxz;
    const root = buildBVH(tris, 0);
    const dist = function (x, y, z) { return bvhDist(root, x, y, z); };
    const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
    let R = 0;
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      for (let k = 0; k < 3; k++) {
        const p = t[k];
        const d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
        if (d > R) R = d;
      }
    }
    const m = 0.05;
    out.panels.push({
      dist, sampler: sample, c, R, corners: panel.corners, bone: panel.bone,
      bb: [mnx - m, mny - m, mnz - m, mxx + m, mxy + m, mxz + m],
    });
  }
  out.c = [(gmnx + gmxx) / 2, (gmny + gmxy) / 2, (gmnz + gmxz) / 2];
  let R = 0;
  for (let i = 0; i < out.panels.length; i++) {
    const p = out.panels[i];
    const d = Math.hypot(p.c[0] - out.c[0], p.c[1] - out.c[1], p.c[2] - out.c[2]) + p.R;
    if (d > R) R = d;
  }
  out.R = R;
  return out;
}

// ---------------------------------------------------------------------------
// geometry helpers
function muscle(a, b, r, k) {
  const m = vlerp(a, b, 0.42);
  return tube([a, m, b], [r * 0.55, r, r * 0.45], k === undefined ? 0.02 : k);
}
function frameShape(base, origin, ax, ay, az) {
  return fn(function (x, y, z) {
    const px = x - origin[0], py = y - origin[1], pz = z - origin[2];
    const lx = px * ax[0] + py * ax[1] + pz * ax[2];
    const ly = px * ay[0] + py * ay[1] + pz * ay[2];
    const lz = px * az[0] + py * az[1] + pz * az[2];
    return base.dist(lx, ly, lz);
  }, origin, base.R);
}
function basisFromDir(d) {
  const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const ax = vnorm(vcross(d, ref));
  const az = vnorm(vcross(ax, d));
  return { ax, ay: d, az };
}
// a hanging rag: simple polygon in the XY plane, thin in Z, jagged hem
function tatter(cx, cy, cz, w, h, seed) {
  const rng = rngFrom(seed);
  const pts = [[-w / 2, h / 2], [w / 2, h / 2]];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = w / 2 - t * w;
    const y = -h / 2 + (rng() - 0.3) * h * 0.35;
    pts.push([x, y]);
  }
  return poly(pts, 0.008, 0.005, 'z').at(cx, cy, cz);
}
// a bone spine with an irregular, slightly bent profile
function spineShape(base, tip, r, bend) {
  const mid = vlerp(base, tip, 0.5);
  mid[0] += bend[0]; mid[1] += bend[1]; mid[2] += bend[2];
  return tube([base, mid, tip], [r, r * 0.62, 0.004], 0.008);
}

// ---------------------------------------------------------------------------
// paint — ROT hide, wet FLESH, stained BONE, veined MEMBRANE, hot EMISSIVE
const HEART_C = [0, 3.40, 0.52];
function paintBoss() {
  return function (x, y, z, v) {
    if (v == null || v.mat === undefined) return;
    const m = v.mat;
    const ao = v.ao === undefined ? 1 : v.ao;
    const curv = v.curv === undefined ? 0 : v.curv;
    if (m === 0 || m === 1) {
      let r = v.r, g = v.g, b = v.b;
      const n1 = fbm3(x * 6, y * 6, z * 6, 4) * 0.5 + 0.5;
      const n2 = fbm3(x * 24, y * 24, z * 24, 3) * 0.5 + 0.5;
      const n3 = noise3(x * 70, y * 70, z * 70);
      const mot = 0.34 * n1 + 0.22 * n2;
      r = lerp(r, 0.075, mot); g = lerp(g, 0.058, mot); b = lerp(b, 0.085, mot);
      const fib = ridge3(x * 46, y * 7, z * 46, 2);
      if (fib > 0.55) {
        const t = (fib - 0.55) * 1.6;
        r = lerp(r, 0.30, t * 0.45); g = lerp(g, 0.10, t * 0.45); b = lerp(b, 0.11, t * 0.45);
      }
      const wr = fbm3(x * 95, y * 95, z * 95, 2);
      r += wr * 0.035; g += wr * 0.030; b += wr * 0.032;
      const ridge = clamp(curv * 2.6, 0, 1);
      r = lerp(r, 0.40, ridge * 0.45); g = lerp(g, 0.36, ridge * 0.45); b = lerp(b, 0.33, ridge * 0.45);
      const vein = ridge3(x * 17, y * 17, z * 17, 3);
      if (vein > 0.68) {
        const t = (vein - 0.68) * 2.6;
        r = lerp(r, 0.24, t * 0.5); g = lerp(g, 0.15, t * 0.5); b = lerp(b, 0.20, t * 0.5);
      }
      const wet = clamp((1 - ao) * 1.9, 0, 1);
      r = lerp(r, 0.17, wet * 0.55); g = lerp(g, 0.045, wet * 0.55); b = lerp(b, 0.05, wet * 0.55);
      const pore = n3 * 0.035;
      r += pore; g += pore; b += pore;
      if (v.rough !== undefined) v.rough = clamp(v.rough + (n2 - 0.5) * 0.3 - wet * 0.28 + ridge * 0.1, 0.16, 0.85);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    } else if (m === 2) {
      let r = v.r, g = v.g, b = v.b;
      const n = fbm3(x * 28, y * 28, z * 28, 3) * 0.5 + 0.5;
      const fib = ridge3(x * 60, y * 12, z * 60, 2);
      r = lerp(r, 0.46, n * 0.4); g = lerp(g, 0.055, n * 0.4); b = lerp(b, 0.06, n * 0.4);
      if (fib > 0.5) { const t = (fib - 0.5) * 1.8; r = lerp(r, 0.55, t * 0.35); g = lerp(g, 0.10, t * 0.35); b = lerp(b, 0.10, t * 0.35); }
      const wet = clamp((1 - ao) * 1.6, 0, 1);
      r = lerp(r, 0.14, wet * 0.3); g = lerp(g, 0.02, wet * 0.3); b = lerp(b, 0.02, wet * 0.3);
      if (v.rough !== undefined) v.rough = clamp(v.rough - 0.12 + n * 0.1, 0.07, 0.5);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    } else if (m === 16) {
      let r = v.r, g = v.g, b = v.b;
      const n = fbm3(x * 20, y * 20, z * 20, 3) * 0.5 + 0.5;
      const stain = clamp((1 - ao) * 1.3, 0, 1);
      r = lerp(r, 0.28, stain * 0.55); g = lerp(g, 0.20, stain * 0.55); b = lerp(b, 0.16, stain * 0.55);
      r = lerp(r, 0.74, n * 0.28); g = lerp(g, 0.70, n * 0.28); b = lerp(b, 0.58, n * 0.28);
      const crack = ridge3(x * 40, y * 40, z * 40, 2);
      if (crack > 0.72) { const t = (crack - 0.72) * 3; r = lerp(r, 0.30, t * 0.4); g = lerp(g, 0.26, t * 0.4); b = lerp(b, 0.22, t * 0.4); }
      if (v.rough !== undefined) v.rough = clamp(v.rough + (n - 0.5) * 0.2, 0.28, 0.8);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    } else if (m === 19) {
      let r = v.r, g = v.g, b = v.b;
      const n = fbm3(x * 11, y * 11, z * 11, 4) * 0.5 + 0.5;
      const vein = ridge3(x * 24, y * 24, z * 24, 3);
      r = lerp(r, 0.38, n * 0.35); g = lerp(g, 0.11, n * 0.35); b = lerp(b, 0.10, n * 0.35);
      if (vein > 0.66) {
        const t = (vein - 0.66) * 3;
        r = lerp(r, 0.15, t * 0.55); g = lerp(g, 0.035, t * 0.55); b = lerp(b, 0.035, t * 0.55);
      }
      let bd = Infinity;
      for (let i = 0; i < WING_BONE_SEGS.length; i++) {
        const s = WING_BONE_SEGS[i];
        const d2 = segDist2(x, y, z, s[0], s[1]);
        if (d2 < bd) bd = d2;
      }
      const bdist = Math.sqrt(bd);
      const near = clamp(1 - (bdist - 0.09) / 0.42, 0, 1);
      r = lerp(r, 0.085, near * 0.72); g = lerp(g, 0.045, near * 0.72); b = lerp(b, 0.050, near * 0.72);
      const wet = clamp((1 - ao) * 1.5, 0, 1);
      r = lerp(r, 0.11, wet * 0.4); g = lerp(g, 0.03, wet * 0.4); b = lerp(b, 0.03, wet * 0.4);
      if (v.rough !== undefined) v.rough = clamp(v.rough + (n - 0.5) * 0.2 - wet * 0.15, 0.14, 0.7);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    } else if (m === 20) {
      const n = fbm3(x * 15, y * 15, z * 15, 3) * 0.5 + 0.5;
      const dh = Math.hypot(x - HEART_C[0], y - HEART_C[1], z - HEART_C[2]);
      const g = dh < 0.75 ? (0.35 + 0.95 * clamp(1 - dh / 0.62, 0, 1)) : 1.0;
      v.r = clamp(v.r * (0.75 + 0.45 * n) * g, 0, 1);
      v.g = clamp(v.g * (0.75 + 0.45 * n) * g, 0, 1);
      v.b = clamp(v.b * (0.75 + 0.45 * n) * g, 0, 1);
    } else if (m === 5 || m === 3 || m === 11 || m === 13) {
      const n = fbm3(x * 20, y * 20, z * 20, 3) * 0.5 + 0.5;
      const wear = clamp(curv * 2, 0, 1) * 0.3;
      v.r = clamp(v.r * (0.8 + 0.4 * n) + wear * 0.2, 0, 1);
      v.g = clamp(v.g * (0.8 + 0.4 * n) + wear * 0.2, 0, 1);
      v.b = clamp(v.b * (0.8 + 0.4 * n) + wear * 0.2, 0, 1);
    }
  };
}

// ---------------------------------------------------------------------------
// 1. TORSO — massive pelvis, sinewy abdomen, split ribcage with the heart sac,
//    heavy back muscles that carry the wings, thick neck, mane, second arms
function buildTorso(sculpt) {
  const p = sculpt.part('torso', { res: 0.018, tris: 30000, bone: 'spine', simplifyError: 0.004 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.55, k: 0.03 }, o));
  const B = (sh, o) => p.add(sh, Object.assign({ mat: 16, color: BONE, rough: 0.5, k: 0.015 }, o));
  const F = (sh, o) => p.add(sh, Object.assign({ mat: 2, color: FLESH, rough: 0.25, k: 0.01 }, o));
  const E = (sh, o) => p.add(sh, Object.assign({ mat: 20, color: GLOW, rough: 0.3, emit: 2.6, k: 0.01 }, o));
  const SUB = (sh, o) => p.sub(sh, Object.assign({ k: 0.01, mat: 2, color: FLESH, rough: 0.35 }, o));

  // ---- pelvis -------------------------------------------------------------
  A(ellipsoid(0.46, 0.34, 0.36).at(0, 2.38, -0.22), { bone: 'hips', k: 0.05 });
  A(ellipsoid(0.24, 0.20, 0.26).at(0.34, 2.50, -0.20), { bone: 'hips', k: 0.05 });
  A(ellipsoid(0.24, 0.20, 0.26).at(-0.34, 2.50, -0.20), { bone: 'hips', k: 0.05 });
  B(box(0.18, 0.20, 0.12, 0.05).at(0, 2.45, -0.52), { bone: 'hips' });
  A(sphere(0.20).at(0.34, 2.25, -0.25), { bone: 'hips' });
  A(sphere(0.20).at(-0.34, 2.25, -0.25), { bone: 'hips' });
  for (const s of [1, -1]) {
    B(tube([[s * 0.10, 2.60, -0.32], [s * 0.30, 2.62, -0.26], [s * 0.44, 2.54, -0.10]], [0.035, 0.045, 0.025], 0.015), { bone: 'hips', k: 0.01 });
    A(muscle([s * 0.20, 2.30, 0.02], [s * 0.40, 2.42, -0.10], 0.09), { bone: 'hips', k: 0.02 });
  }

  // ---- abdomen ------------------------------------------------------------
  A(cone([0, 2.45, -0.20], [0, 3.10, 0.02], 0.42, 0.48), { bone: 'spine', k: 0.06 });
  for (let i = 0; i < 4; i++) {
    const y = 2.60 + i * 0.14;
    const z = -0.02 + i * 0.03;
    for (const s of [1, -1]) {
      A(ellipsoid(0.12, 0.08, 0.08).at(s * 0.11, y, z + 0.34), { bone: 'spine', k: 0.02 });
    }
  }
  for (const s of [1, -1]) {
    for (let i = 0; i < 3; i++) {
      const y0 = 2.55 + i * 0.17, y1 = y0 + 0.24;
      A(muscle([s * 0.32, y0, 0.02], [s * 0.36, y1, 0.10], 0.06), { bone: 'spine', k: 0.02 });
    }
    for (let i = 0; i < 4; i++) {
      const y = 2.95 + i * 0.15;
      A(muscle([s * 0.38, y, 0.10], [s * 0.22, y + 0.11, 0.28], 0.04), { bone: 'chest', k: 0.015 });
    }
  }

  // ---- ribcage (1.2 m deep, 1.0 m wide) -----------------------------------
  const RX = 0.50, RY = 0.54, RZ = 0.44, CY = 3.40, CZ = 0.02;
  A(ellipsoid(RX, RY, RZ).at(0, CY, CZ), { bone: 'chest', k: 0.07 });
  A(ellipsoid(0.46, 0.30, 0.40).at(0, 3.74, 0.00), { bone: 'chest', k: 0.06 });
  A(cone([0, 3.05, 0.02], [0, 3.40, 0.02], 0.48, 0.58), { bone: 'chest', k: 0.06 });
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const y = 3.86 - t * 0.62;
    const k = Math.sqrt(Math.max(0.06, 1 - ((y - CY) / RY) * ((y - CY) / RY)));
    const rx = RX * k * 1.07, rz = RZ * k * 1.07;
    for (const s of [1, -1]) {
      const pts = [
        [s * 0.09, y, CZ + rz * 0.92],
        [s * rx * 0.72, y - 0.02, CZ + rz * 0.62],
        [s * rx, y - 0.05, CZ],
        [s * rx * 0.78, y - 0.08, CZ - rz * 0.62],
        [s * 0.12, y - 0.10, CZ - rz * 0.92],
      ];
      A(tube(pts, [0.030, 0.034, 0.036, 0.030, 0.022], 0.02), { bone: 'chest', k: 0.015 });
    }
  }
  for (const s of [1, -1]) {
    A(ellipsoid(0.26, 0.24, 0.16).rot(0.1, s * 0.2, s * 0.15).at(s * 0.28, 3.62, 0.42), { bone: 'chest', k: 0.03 });
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      A(muscle([s * 0.08, 3.76 - t * 0.10, 0.44], [s * 0.46, 3.52 - t * 0.14, 0.30], 0.04), { bone: 'chest', k: 0.015 });
    }
  }
  B(box(0.10, 0.34, 0.10, 0.03).at(0, 3.58, 0.50), { bone: 'chest', k: 0.01 });
  SUB(box(0.13, 0.46, 0.34, 0.06).at(0, 3.42, 0.42), { k: 0.02, bone: 'chest' });
  SUB(ellipsoid(0.32, 0.38, 0.28).at(0, 3.40, 0.46), { k: 0.03, bone: 'chest' });
  F(ellipsoid(0.26, 0.32, 0.22).at(0, 3.40, 0.48), { bone: 'chest', k: 0.02, rough: 0.22 });
  F(ellipsoid(0.19, 0.24, 0.16).at(0, 3.40, 0.56), { bone: 'chest', k: 0.015, color: FLESH_D, rough: 0.18 });
  E(ellipsoid(0.15, 0.20, 0.14).at(0, 3.40, 0.60), { bone: 'chest', k: 0.01, color: GLOW2, emit: 3.4 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.3;
    const dx = Math.cos(a), dy = Math.sin(a);
    const pts = [];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4;
      const rr = 0.05 + t * 0.24;
      pts.push([dx * rr * 0.9, 3.40 + dy * rr * 1.1, 0.50 + Math.sqrt(Math.max(0, 0.22 * 0.22 - (rr * 0.9) ** 2 - (dy * rr * 1.1) ** 2)) * 0.9]);
    }
    F(tube(pts, [0.016, 0.020, 0.022, 0.018, 0.012], 0.008), { bone: 'chest', k: 0.006, color: FLESH_D, rough: 0.2 });
  }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 1.1;
    const dx = Math.cos(a), dy = Math.sin(a);
    E(tube([[dx * 0.04, 3.40 + dy * 0.05, 0.62], [dx * 0.14, 3.40 + dy * 0.16, 0.60], [dx * 0.22, 3.40 + dy * 0.26, 0.54]],
      [0.010, 0.008, 0.003], 0.006), { bone: 'chest', k: 0.004, color: GLOW2, emit: 2.2 });
  }
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const y = 3.18 + t * 0.44;
    const z = 0.62 - Math.abs(t - 0.5) * 0.12;
    F(tube([[-0.28, y + 0.06, z - 0.08], [-0.14, y, z + 0.02], [0, y - 0.02, z + 0.04], [0.14, y - 0.04, z + 0.02], [0.28, y - 0.08, z - 0.08]],
      [0.020, 0.026, 0.028, 0.024, 0.018], 0.01), { bone: 'chest', k: 0.008 });
  }
  for (const s of [1, -1]) {
    B(ellipsoid(0.08, 0.32, 0.07).at(s * 0.32, 3.40, 0.34), { bone: 'chest', k: 0.015 });
  }

  // ---- back: heavy muscles that carry the wings ---------------------------
  A(tube([[0, 2.45, -0.44], [0, 2.90, -0.40], [0, 3.30, -0.36], [0, 3.70, -0.30], [0, 4.00, -0.20]],
    [0.12, 0.13, 0.14, 0.12, 0.10], 0.03), { bone: 'spine', k: 0.03 });
  A(ellipsoid(0.46, 0.42, 0.24).at(0, 3.55, -0.40), { bone: 'chest', k: 0.05 });
  for (const s of [1, -1]) {
    A(ellipsoid(0.30, 0.34, 0.20).at(s * 0.34, 3.30, -0.36), { bone: 'chest', k: 0.04 });
    A(ellipsoid(0.34, 0.22, 0.26).at(s * 0.22, 3.95, -0.18), { bone: 'chest', k: 0.04 });
    A(ellipsoid(0.30, 0.32, 0.30).at(s * 0.42, 3.85, -0.34), { bone: 'chest', k: 0.05 });
    A(muscle([s * 0.10, 3.95, -0.30], [s * 0.55, 3.80, -0.40], 0.13), { bone: 'chest', k: 0.03 });
    A(muscle([s * 0.16, 3.60, -0.42], [s * 0.50, 3.30, -0.40], 0.10), { bone: 'chest', k: 0.03 });
  }
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const y = 2.55 + t * 1.40;
    const z = -0.46 + t * 0.24;
    const len = 0.20 + 0.34 * Math.sin(t * Math.PI);
    B(spineShape([0, y, z], [0, y + 0.10, z - len], 0.055, [0.02 * Math.sin(i * 2.1), 0, 0.02 * Math.cos(i * 1.7)]), { bone: 'spine', k: 0.01 });
  }
  for (let i = 0; i < 4; i++) {
    const y = 3.0 + i * 0.22;
    B(ellipsoid(0.22, 0.11, 0.07).at(0, y, -0.44), { bone: 'chest', k: 0.02 });
  }
  for (const s of [1, -1]) {
    B(ellipsoid(0.20, 0.26, 0.07).rot(0, 0, s * 0.3).at(s * 0.28, 3.62, -0.34), { bone: 'chest', k: 0.02 });
  }

  // ---- neck: thick, with tendons and a mane --------------------------------
  A(cone([0, 3.90, 0.16], [0, 4.32, 0.66], 0.30, 0.22), { bone: 'neck', k: 0.05 });
  A(cone([0, 4.24, 0.58], [0, 4.50, 0.94], 0.22, 0.20), { bone: 'neck2', k: 0.04 });
  for (const s of [1, -1]) {
    for (let i = 0; i < 3; i++) {
      const off = (i - 1) * 0.07;
      A(muscle([s * 0.16 + off, 3.85, 0.22], [s * 0.11 + off, 4.44, 0.88], 0.035), { bone: 'neck', k: 0.015 });
    }
  }
  const maneRng = rngFrom(31337);
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const y = 3.92 + t * 0.62;
    const z = 0.02 - t * 0.10;
    const len = 0.16 + 0.30 * Math.sin(t * Math.PI) + maneRng() * 0.14;
    const r = 0.035 + maneRng() * 0.03;
    const bx = (maneRng() - 0.5) * 0.10;
    B(spineShape([bx, y, z - 0.16], [bx * 1.4, y + len * 0.35, z - 0.16 - len], r,
      [(maneRng() - 0.5) * 0.05, 0, (maneRng() - 0.5) * 0.05]), { bone: 'neck', k: 0.008 });
  }
  SUB(ellipsoid(0.10, 0.14, 0.10).at(0, 4.28, 0.74), { k: 0.01, bone: 'neck2', color: DARK, rough: 0.5 });
  E(ellipsoid(0.08, 0.12, 0.08).at(0, 4.28, 0.70), { bone: 'neck2', k: 0.01, color: GLOW2, emit: 3.0 });

  // ---- shoulders: 2.0 m across ---------------------------------------------
  for (const s of [1, -1]) {
    const side = s > 0 ? 'L' : 'R';
    A(ellipsoid(0.34, 0.32, 0.32).at(s * 0.66, 3.74, 0.02), { bone: 'clav' + side, k: 0.05 });
    A(muscle([s * 0.10, 4.05, 0.10], [s * 0.62, 3.80, -0.05], 0.14), { bone: 'chest', k: 0.03 });
    B(ellipsoid(0.22, 0.10, 0.20).at(s * 0.62, 3.92, -0.02), { bone: 'clav' + side, k: 0.02 });
    B(tube([[s * 0.10, 3.94, 0.12], [s * 0.36, 3.90, 0.10], [s * 0.62, 3.82, 0.06]], [0.05, 0.055, 0.04], 0.015), { bone: 'clav' + side, k: 0.01 });
    B(ellipsoid(0.18, 0.08, 0.18).rot(0, 0, s * 0.2).at(s * 0.70, 3.94, 0.02), { bone: 'clav' + side, k: 0.015 });
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      A(muscle([s * (0.40 + t * 0.22), 3.92 - t * 0.06, 0.10], [s * (0.52 + t * 0.22), 3.60 - t * 0.04, 0.06], 0.045), { bone: 'clav' + side, k: 0.015 });
    }
  }

  // ---- withered second arms folded on the ribs ------------------------------
  for (const s of [1, -1]) {
    const sh = [s * 0.32, 3.62, 0.26];
    const el = [s * 0.38, 3.26, 0.36];
    const wr = [s * 0.12, 3.02, 0.44];
    const ha = [-s * 0.06, 2.98, 0.46];
    const wcol = [0.20, 0.16, 0.17];
    A(muscle(sh, el, 0.07), { bone: 'chest', k: 0.02, color: wcol, rough: 0.6 });
    A(muscle(el, wr, 0.055), { bone: 'chest', k: 0.02, color: wcol, rough: 0.6 });
    A(ellipsoid(0.06, 0.05, 0.08).at(ha[0], ha[1], ha[2]), { bone: 'chest', k: 0.01, color: wcol, rough: 0.6 });
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const fx = ha[0] - s * 0.02, fy = ha[1] - 0.02 - t * 0.07, fz = ha[2] + 0.02;
      A(cone([fx, fy, fz], [fx - s * 0.03, fy - 0.06, fz + 0.03], 0.012, 0.004), { bone: 'chest', k: 0.005, color: wcol, rough: 0.6 });
    }
    F(ellipsoid(0.09, 0.09, 0.07).at(sh[0], sh[1], sh[2]), { bone: 'chest', k: 0.02 });
    B(cone([s * 0.36, 3.66, 0.22], [s * 0.44, 3.76, 0.10], 0.035, 0.004), { bone: 'chest', k: 0.008 });
  }

  // ---- ripped skin: exposed muscle bundles ----------------------------------
  const ripRng = rngFrom(5150);
  for (let i = 0; i < 9; i++) {
    const a = ripRng() * TAU;
    const y = 2.7 + ripRng() * 1.1;
    const rx = 0.30 + ripRng() * 0.18;
    const rz = 0.26 + ripRng() * 0.16;
    const px = Math.cos(a) * rx, pz = CZ + Math.sin(a) * rz;
    F(ellipsoid(0.07 + ripRng() * 0.05, 0.10 + ripRng() * 0.08, 0.05).rot(0, a, 0).at(px, y, pz), { bone: 'chest', k: 0.012, rough: 0.2 });
  }
  for (const s of [1, -1]) {
    F(tube([[s * 0.20, 2.60, 0.30], [s * 0.26, 2.90, 0.34], [s * 0.22, 3.20, 0.36]], [0.035, 0.045, 0.030], 0.012), { bone: 'spine', k: 0.01, rough: 0.2 });
    F(tube([[s * 0.34, 3.10, 0.20], [s * 0.40, 3.40, 0.24], [s * 0.36, 3.70, 0.22]], [0.030, 0.040, 0.026], 0.012), { bone: 'chest', k: 0.01, rough: 0.2 });
  }

  p.displace(function (x, y, z, d) { return fbm3(x * 16, y * 16, z * 16, 3) * 0.004; }, 0.004);
  p.paint(paintBoss());
}

// ---------------------------------------------------------------------------
// 2. HEAD — long skull, exposed teeth, split mandibles, deep-set glowing eyes,
//    horn crown with irregular breaks, tongue, tattered skin
function buildHead(sculpt) {
  const p = sculpt.part('head', { res: 0.008, tris: 22000, bone: 'head', simplifyError: 0.0025 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.55, k: 0.02 }, o));
  const B = (sh, o) => p.add(sh, Object.assign({ mat: 16, color: BONE, rough: 0.5, k: 0.01 }, o));
  const F = (sh, o) => p.add(sh, Object.assign({ mat: 2, color: FLESH, rough: 0.25, k: 0.008 }, o));
  const E = (sh, o) => p.add(sh, Object.assign({ mat: 20, color: GLOW2, rough: 0.3, emit: 3.0, k: 0.008 }, o));
  const SUB = (sh, o) => p.sub(sh, Object.assign({ k: 0.008, mat: 1, color: DARK, rough: 0.7 }, o));

  A(ellipsoid(0.22, 0.24, 0.34).rot(-0.08, 0, 0).at(0, 4.58, 1.14), { bone: 'head', k: 0.03 });
  A(ellipsoid(0.17, 0.18, 0.34).rot(-0.15, 0, 0).at(0, 4.50, 1.50), { bone: 'head', k: 0.03 });
  A(ellipsoid(0.19, 0.16, 0.20).at(0, 4.44, 1.28), { bone: 'head', k: 0.03 });
  B(cone([-0.18, 4.66, 1.28], [0.18, 4.66, 1.28], 0.04, 0.04), { bone: 'head', k: 0.015 });
  B(cone([0, 4.76, 1.00], [0, 4.72, 1.44], 0.035, 0.018), { bone: 'head', k: 0.01 });
  for (const s of [1, -1]) {
    B(tube([[s * 0.18, 4.62, 1.26], [s * 0.21, 4.50, 1.40], [s * 0.16, 4.38, 1.28]], [0.028, 0.034, 0.022], 0.01), { bone: 'head', k: 0.01 });
    B(ellipsoid(0.08, 0.035, 0.06).at(s * 0.11, 4.65, 1.34), { bone: 'head', k: 0.01 });
    B(ellipsoid(0.05, 0.06, 0.09).at(s * 0.17, 4.46, 1.30), { bone: 'head', k: 0.01 });
  }
  for (const s of [1, -1]) {
    SUB(ellipsoid(0.080, 0.068, 0.070).at(s * 0.105, 4.575, 1.355), { k: 0.012, bone: 'head' });
    SUB(ellipsoid(0.055, 0.045, 0.045).at(s * 0.105, 4.575, 1.395), { k: 0.008, bone: 'head', color: DARK, rough: 0.6 });
    E(sphere(0.042).at(s * 0.105, 4.572, 1.345), { bone: 'head', k: 0.006, color: GLOW2, emit: 3.6 });
    E(sphere(0.020).at(s * 0.105, 4.572, 1.372), { bone: 'head', k: 0.004, color: [1.0, 0.85, 0.55], emit: 4.5 });
  }
  SUB(box(0.040, 0.07, 0.12, 0.02).at(0, 4.46, 1.62), { k: 0.01, bone: 'head' });
  SUB(ellipsoid(0.15, 0.11, 0.24).at(0, 4.30, 1.36), { k: 0.02, bone: 'jaw', color: [0.12, 0.03, 0.03], rough: 0.4 });
  SUB(ellipsoid(0.10, 0.11, 0.15).at(0, 4.28, 1.02), { k: 0.015, bone: 'neck2', color: [0.10, 0.02, 0.02], rough: 0.4 });

  const rng = rngFrom(4242);
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const x = lerp(-0.14, 0.14, t);
    const z = 1.54 + 0.11 * Math.cos((t - 0.5) * Math.PI);
    const y = 4.41;
    const len = 0.11 + 0.09 * Math.sin(t * Math.PI) + rng() * 0.035;
    B(cone([x, y, z], [x * 0.9, y - len, z + 0.02], 0.020, 0.003), { bone: 'head', k: 0.004 });
  }
  F(tube([[-0.15, 4.43, 1.52], [0, 4.43, 1.65], [0.15, 4.43, 1.52]], [0.028, 0.034, 0.028], 0.01), { bone: 'head', k: 0.008 });

  for (const s of [1, -1]) {
    B(tube([[s * 0.16, 4.41, 1.06], [s * 0.21, 4.30, 1.28], [s * 0.19, 4.22, 1.52], [s * 0.11, 4.20, 1.63]],
      [0.040, 0.036, 0.030, 0.020], 0.012), { bone: 'jaw', k: 0.01 });
    B(sphere(0.055).at(s * 0.16, 4.41, 1.06), { bone: 'jaw', k: 0.01 });
    for (let i = 0; i < 10; i++) {
      const t = i / 9;
      const x = s * lerp(0.15, 0.03, t);
      const z = lerp(1.12, 1.61, t);
      const y = 4.24 + t * 0.02;
      const len = 0.09 + 0.07 * Math.sin(t * Math.PI) + rng() * 0.025;
      B(cone([x, y, z], [x * 0.95, y + len, z + 0.01], 0.017, 0.003), { bone: 'jaw', k: 0.004 });
    }
    B(cone([s * 0.21, 4.30, 1.28], [s * 0.29, 4.35, 1.18], 0.022, 0.003), { bone: 'jaw', k: 0.006 });
  }
  SUB(box(0.035, 0.09, 0.22, 0.01).at(0, 4.20, 1.45), { k: 0.005, bone: 'jaw', color: FLESH, rough: 0.3 });
  F(tube([[0, 4.24, 1.10], [0, 4.21, 1.36], [0, 4.23, 1.58]], [0.045, 0.055, 0.032], 0.01), { bone: 'jaw', k: 0.01 });
  F(ellipsoid(0.05, 0.03, 0.06).at(0, 4.22, 1.60), { bone: 'jaw', k: 0.008 });
  E(ellipsoid(0.075, 0.085, 0.075).at(0, 4.28, 1.00), { bone: 'neck2', k: 0.01 });

  const horns = [
    { b: [0, 4.74, 1.05], d: [0, 0.5, -0.8], l: 0.85, r: 0.055, brk: 0 },
    { b: [0.09, 4.72, 1.10], d: [0.25, 0.45, -0.85], l: 0.72, r: 0.050, brk: 1 },
    { b: [-0.09, 4.72, 1.10], d: [-0.25, 0.45, -0.85], l: 0.72, r: 0.050, brk: 0 },
    { b: [0.16, 4.66, 1.15], d: [0.5, 0.35, -0.8], l: 0.60, r: 0.045, brk: 0 },
    { b: [-0.16, 4.66, 1.15], d: [-0.5, 0.35, -0.8], l: 0.60, r: 0.045, brk: 1 },
    { b: [0.18, 4.56, 1.20], d: [0.7, 0.2, -0.7], l: 0.48, r: 0.038, brk: 0 },
    { b: [-0.18, 4.56, 1.20], d: [-0.7, 0.2, -0.7], l: 0.48, r: 0.038, brk: 0 },
    { b: [0.05, 4.80, 0.98], d: [0.1, 0.7, -0.7], l: 0.55, r: 0.040, brk: 0 },
    { b: [-0.05, 4.80, 0.98], d: [-0.1, 0.7, -0.7], l: 0.55, r: 0.040, brk: 0 },
  ];
  for (let i = 0; i < horns.length; i++) {
    const h = horns[i];
    const d = vnorm(h.d);
    const mid = vadd(h.b, vscale(d, h.l * 0.5)); mid[1] += h.l * 0.15;
    const tip = vadd(h.b, vscale(d, h.l)); tip[1] += h.l * 0.35; tip[2] -= h.l * 0.1;
    B(tube([h.b, mid, tip], [h.r, h.r * 0.6, 0.004], 0.01), { bone: 'head', k: 0.008 });
    for (let k = 1; k <= 3; k++) {
      const t = k / 4;
      const pos = vlerp(h.b, tip, t);
      B(sphere(h.r * (1 - t * 0.5) * 1.15).at(pos[0], pos[1], pos[2]), { bone: 'head', k: 0.006 });
    }
    if (h.brk) {
      const bp = vlerp(h.b, tip, 0.45 + 0.2 * ((i * 0.37) % 1));
      SUB(box(0.035, 0.05, 0.035, 0.012).rot(0.4, i * 1.3, 0.2).at(bp[0], bp[1], bp[2]), { k: 0.004, bone: 'head', color: BONE_D, rough: 0.6 });
      SUB(box(0.025, 0.03, 0.025, 0.008).rot(0.2, i * 0.7, 0.5).at(bp[0] + 0.02, bp[1] + 0.03, bp[2] - 0.02), { k: 0.003, bone: 'head', color: BONE_D, rough: 0.6 });
    }
  }
  B(cone([0.20, 4.62, 1.22], [0.26, 4.66, 1.10], 0.045, 0.020), { bone: 'head', k: 0.008 });
  SUB(box(0.03, 0.03, 0.03, 0.01).at(0.255, 4.665, 1.105), { k: 0.003, bone: 'head', color: BONE_D, rough: 0.6 });
  for (const s of [1, -1]) {
    B(tube([[s * 0.19, 4.60, 1.18], [s * 0.33, 4.64, 1.00], [s * 0.42, 4.72, 0.80]], [0.045, 0.028, 0.004], 0.01), { bone: 'head', k: 0.008 });
  }
  for (const s of [1, -1]) {
    B(tube([[s * 0.05, 4.78, 1.05], [s * 0.11, 4.72, 1.25], [s * 0.13, 4.62, 1.45]], [0.022, 0.028, 0.014], 0.01), { bone: 'head', k: 0.008 });
  }
  for (const s of [1, -1]) {
    A(tatter(s * 0.20, 4.16, 1.10, 0.16, 0.26, 21 + s), { bone: 'jaw', k: 0.006 });
    A(tatter(s * 0.14, 4.05, 0.86, 0.14, 0.22, 23 + s), { bone: 'neck', k: 0.006 });
  }
  A(tatter(0.0, 4.10, 0.78, 0.20, 0.30, 25), { bone: 'neck', k: 0.006 });
  p.displace(function (x, y, z, d) { return noise3(x * 90, y * 90, z * 90) * 0.0012; }, 0.0012);
  p.paint(paintBoss());
}

// ---------------------------------------------------------------------------
// 3. ARMS — long sinewy arms, fused bone plates, huge clawed hands
function handFrame(S, side) {
  const ha = S['hand' + side].pos;
  const fi = S['fingers' + side].pos;
  const ft = S['fingers' + side].tail;
  const dir = vnorm(vsub(ft, ha));
  const sgn = side === 'L' ? 1 : -1;
  let palm = vnorm(vcross(dir, [0, 0, 1]));
  palm = vnorm(vsub(palm, vscale(dir, vdot(palm, dir))));
  const spread = vnorm(vcross(dir, palm));
  return { ha, fi, ft, dir, palm, spread, sgn };
}

function buildArms(sculpt) {
  const S = skelMap(BOSS_SKELETON);
  const p = sculpt.part('arms', { res: 0.018, tris: 18000, bone: 'upperArmL', simplifyError: 0.004 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.55, k: 0.025 }, o));
  const B = (sh, o) => p.add(sh, Object.assign({ mat: 16, color: BONE, rough: 0.5, k: 0.012 }, o));
  const F = (sh, o) => p.add(sh, Object.assign({ mat: 2, color: FLESH, rough: 0.25, k: 0.01 }, o));
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? 1 : -1;
    const ua = S['upperArm' + side].pos, fa = S['forearm' + side].pos;
    const ha = S['hand' + side].pos, fi = S['fingers' + side].pos, ft = S['fingers' + side].tail;
    const bn = (n) => n + side;
    A(ellipsoid(0.24, 0.28, 0.24).at(ua[0], ua[1] - 0.02, ua[2]), { bone: bn('upperArm'), k: 0.04 });
    A(cone(ua, fa, 0.17, 0.12), { bone: bn('upperArm'), k: 0.03 });
    A(sphere(0.15).at(ua[0], ua[1], ua[2]), { bone: bn('upperArm'), k: 0.02 });
    const uaDir = vnorm(vsub(fa, ua));
    const fwd = vnorm([0, 0, 1]);
    A(muscle(vadd(ua, vscale(fwd, 0.06)), vadd(vlerp(ua, fa, 0.7), vscale(fwd, 0.06)), 0.075), { bone: bn('upperArm'), k: 0.02 });
    A(muscle(vadd(ua, vscale(fwd, -0.06)), vadd(vlerp(ua, fa, 0.8), vscale(fwd, -0.05)), 0.065), { bone: bn('upperArm'), k: 0.02 });
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const a = vlerp(ua, fa, t * 0.8);
      A(muscle(vadd(a, [s * 0.06, 0, 0.03]), vadd(vlerp(ua, fa, t * 0.8 + 0.15), [s * 0.05, 0, 0.03]), 0.035), { bone: bn('upperArm'), k: 0.012 });
    }
    B(sphere(0.12).at(fa[0], fa[1], fa[2]), { bone: bn('forearm'), k: 0.02 });
    B(cone([fa[0], fa[1], fa[2]], [fa[0] - s * 0.12, fa[1] + 0.16, fa[2] - 0.09], 0.055, 0.004), { bone: bn('forearm'), k: 0.01 });
    A(cone(fa, ha, 0.14, 0.09), { bone: bn('forearm'), k: 0.03 });
    A(sphere(0.11).at(fa[0], fa[1], fa[2]), { bone: bn('forearm'), k: 0.02 });
    const faDir = vnorm(vsub(ha, fa));
    const sideV = vnorm(vcross(faDir, [0, 1, 0]));
    B(cone(vadd(fa, vscale(sideV, 0.05)), vadd(ha, vscale(sideV, 0.035)), 0.040, 0.022), { bone: bn('forearm'), k: 0.01 });
    B(cone(vadd(fa, vscale(sideV, -0.05)), vadd(ha, vscale(sideV, -0.035)), 0.034, 0.020), { bone: bn('forearm'), k: 0.01 });
    for (let i = 0; i < 5; i++) {
      const t = i / 4;
      const a = vlerp(fa, ha, t * 0.7);
      A(muscle(vadd(a, vscale(sideV, 0.06)), vadd(vlerp(fa, ha, t * 0.7 + 0.2), vscale(sideV, 0.05)), 0.035), { bone: bn('forearm'), k: 0.012 });
    }
    B(ellipsoid(0.07, 0.18, 0.05).rot(0, 0, s * 0.2).at(fa[0] + s * 0.07, (fa[1] + ha[1]) / 2, fa[2] - 0.05), { bone: bn('forearm'), k: 0.012 });
    A(sphere(0.11).at(ha[0], ha[1], ha[2]), { bone: bn('hand'), k: 0.02 });
    A(capsule(ha, fi, 0.085), { bone: bn('hand'), k: 0.02 });
    F(ellipsoid(0.06, 0.10, 0.05).at(fa[0] + s * 0.05, (fa[1] + ha[1]) / 2 + 0.05, fa[2] + 0.06), { bone: bn('forearm'), k: 0.012, rough: 0.2 });
  }
  p.displace(function (x, y, z, d) { return fbm3(x * 22, y * 22, z * 22, 3) * 0.003; }, 0.003);
  p.paint(paintBoss());
}

function buildHand(sculpt, side) {
  const S = skelMap(BOSS_SKELETON);
  const p = sculpt.part('hand' + side, { res: 0.008, tris: 14000, bone: 'hand' + side, simplifyError: 0.0025 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.55, k: 0.015 }, o));
  const B = (sh, o) => p.add(sh, Object.assign({ mat: 16, color: BONE, rough: 0.5, k: 0.008 }, o));
  const F = (sh, o) => p.add(sh, Object.assign({ mat: 2, color: FLESH, rough: 0.25, k: 0.006 }, o));
  const hf = handFrame(S, side);
  const bn = (n) => n + side;
  const mid = vlerp(hf.ha, hf.fi, 0.5);
  A(frameShape(box(0.115, 0.17, 0.055, 0.03), mid, hf.spread, hf.dir, hf.palm), { bone: bn('hand'), k: 0.02 });
  A(sphere(0.10).at(hf.ha[0], hf.ha[1], hf.ha[2]), { bone: bn('hand'), k: 0.02 });
  for (let i = 0; i < 4; i++) {
    const off = (i - 1.5) * 0.058;
    const kp = vadd(hf.fi, vscale(hf.spread, off));
    B(sphere(0.036).at(kp[0], kp[1], kp[2]), { bone: bn('fingers'), k: 0.006 });
  }
  B(frameShape(ellipsoid(0.09, 0.13, 0.03), vadd(mid, vscale(hf.palm, 0.05)), hf.spread, hf.dir, hf.palm), { bone: bn('hand'), k: 0.01 });
  for (let i = 0; i < 4; i++) {
    const off = (i - 1.5) * 0.058;
    const a = vadd(hf.ha, vscale(hf.spread, off * 0.6));
    const b = vadd(hf.fi, vscale(hf.spread, off));
    A(muscle(vadd(a, vscale(hf.palm, 0.05)), vadd(b, vscale(hf.palm, 0.04)), 0.018), { bone: bn('hand'), k: 0.008 });
  }
  for (let i = 0; i < 4; i++) {
    const off = (i - 1.5) * 0.058;
    const base = vadd(hf.fi, vscale(hf.spread, off));
    const fan = (i - 1.5) * 0.16;
    let d = vnorm(vadd(hf.dir, vadd(vscale(hf.spread, fan), vscale(hf.palm, 0.20))));
    const p1 = vadd(base, vscale(d, 0.13));
    d = vnorm(vadd(d, vscale(hf.palm, 0.38)));
    const p2 = vadd(p1, vscale(d, 0.11));
    d = vnorm(vadd(d, vscale(hf.palm, 0.45)));
    const p3 = vadd(p2, vscale(d, 0.09));
    A(tube([base, p1, p2, p3], [0.034, 0.029, 0.024, 0.017], 0.01), { bone: bn('fingers'), k: 0.008 });
    B(sphere(0.030).at(p1[0], p1[1], p1[2]), { bone: bn('fingers'), k: 0.006 });
    B(sphere(0.025).at(p2[0], p2[1], p2[2]), { bone: bn('fingers'), k: 0.006 });
    const cd = vnorm(vadd(d, vscale(hf.palm, 0.65)));
    const ct = vadd(p3, vscale(cd, 0.16));
    B(tube([p3, vadd(p3, vscale(cd, 0.08)), ct], [0.022, 0.014, 0.002], 0.006), { bone: bn('fingers'), k: 0.004 });
  }
  {
    const base = vadd(hf.fi, vadd(vscale(hf.spread, -0.11), vscale(hf.dir, -0.05)));
    const d = vnorm(vadd(hf.dir, vscale(hf.spread, -0.65)));
    const p1 = vadd(base, vscale(d, 0.13));
    const d2 = vnorm(vadd(d, vscale(hf.palm, 0.45)));
    const p2 = vadd(p1, vscale(d2, 0.11));
    A(tube([base, p1, p2], [0.036, 0.029, 0.020], 0.01), { bone: bn('hand'), k: 0.008 });
    B(sphere(0.030).at(p1[0], p1[1], p1[2]), { bone: bn('hand'), k: 0.006 });
    const cd = vnorm(vadd(d2, vscale(hf.palm, 0.55)));
    B(tube([p2, vadd(p2, vscale(cd, 0.07)), vadd(p2, vscale(cd, 0.14))], [0.020, 0.012, 0.002], 0.006), { bone: bn('hand'), k: 0.004 });
  }
  F(ellipsoid(0.05, 0.07, 0.03).at(mid[0] + hf.palm[0] * 0.05, mid[1] + hf.palm[1] * 0.05, mid[2] + hf.palm[2] * 0.05), { bone: bn('hand'), k: 0.008, rough: 0.2 });
  p.displace(function (x, y, z, d) { return fbm3(x * 40, y * 40, z * 40, 2) * 0.0015; }, 0.0015);
  p.paint(paintBoss());
}

// ---------------------------------------------------------------------------
// 4. LEGS — long digitigrade legs, bone blades, clawed feet flat on y = 0
function buildLegs(sculpt) {
  const S = skelMap(BOSS_SKELETON);
  const p = sculpt.part('legs', { res: 0.018, tris: 18000, bone: 'thighL', simplifyError: 0.004 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.55, k: 0.025 }, o));
  const B = (sh, o) => p.add(sh, Object.assign({ mat: 16, color: BONE, rough: 0.5, k: 0.012 }, o));
  const F = (sh, o) => p.add(sh, Object.assign({ mat: 2, color: FLESH, rough: 0.25, k: 0.01 }, o));
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? 1 : -1;
    const th = S['thigh' + side].pos, sh = S['shin' + side].pos;
    const ft = S['foot' + side].pos, to = S['toe' + side].pos, tt = S['toe' + side].tail;
    const bn = (n) => n + side;
    A(cone(th, sh, 0.26, 0.17), { bone: bn('thigh'), k: 0.04 });
    A(sphere(0.20).at(th[0], th[1], th[2]), { bone: bn('thigh'), k: 0.03 });
    const thDir = vnorm(vsub(sh, th));
    const fwd = [0, 0, 1];
    A(muscle(vadd(th, vscale(fwd, 0.10)), vadd(vlerp(th, sh, 0.75), vscale(fwd, 0.09)), 0.12), { bone: bn('thigh'), k: 0.025 });
    A(muscle(vadd(th, vscale(fwd, -0.10)), vadd(vlerp(th, sh, 0.8), vscale(fwd, -0.08)), 0.10), { bone: bn('thigh'), k: 0.025 });
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const a = vlerp(th, sh, t * 0.8);
      A(muscle(vadd(a, [s * 0.09, 0, 0.05]), vadd(vlerp(th, sh, t * 0.8 + 0.15), [s * 0.08, 0, 0.05]), 0.05), { bone: bn('thigh'), k: 0.015 });
    }
    B(sphere(0.15).at(sh[0], sh[1], sh[2]), { bone: bn('shin'), k: 0.02 });
    B(ellipsoid(0.12, 0.14, 0.06).at(sh[0], sh[1] + 0.02, sh[2] + 0.12), { bone: bn('shin'), k: 0.015 });
    B(cone([sh[0], sh[1], sh[2]], [sh[0] + s * 0.07, sh[1] + 0.18, sh[2] - 0.07], 0.055, 0.004), { bone: bn('shin'), k: 0.01 });
    A(cone(sh, ft, 0.16, 0.10), { bone: bn('shin'), k: 0.03 });
    A(sphere(0.12).at(sh[0], sh[1], sh[2]), { bone: bn('shin'), k: 0.02 });
    const shDir = vnorm(vsub(ft, sh));
    A(muscle(vadd(sh, vscale(fwd, -0.07)), vadd(vlerp(sh, ft, 0.6), vscale(fwd, -0.06)), 0.09), { bone: bn('shin'), k: 0.02 });
    A(muscle(vadd(sh, vscale(fwd, 0.06)), vadd(vlerp(sh, ft, 0.5), vscale(fwd, 0.05)), 0.07), { bone: bn('shin'), k: 0.02 });
    B(ellipsoid(0.06, 0.24, 0.05).rot(0.5, 0, 0).at(sh[0] + s * 0.02, (sh[1] + ft[1]) / 2, sh[2] + 0.09), { bone: bn('shin'), k: 0.012 });
    for (let i = 0; i < 3; i++) {
      const t = i / 2;
      const a = vlerp(sh, ft, 0.2 + t * 0.6);
      B(cone([a[0], a[1], a[2] + 0.07], [a[0], a[1] - 0.07, a[2] + 0.18], 0.032, 0.003), { bone: bn('shin'), k: 0.008 });
    }
    B(sphere(0.12).at(ft[0], ft[1], ft[2]), { bone: bn('foot'), k: 0.02 });
    B(cone([ft[0], ft[1], ft[2]], [ft[0] + s * 0.05, ft[1] + 0.14, ft[2] - 0.11], 0.045, 0.003), { bone: bn('foot'), k: 0.008 });
    A(cone(ft, to, 0.11, 0.08), { bone: bn('foot'), k: 0.02 });
    A(sphere(0.09).at(ft[0], ft[1], ft[2]), { bone: bn('foot'), k: 0.02 });
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const a = vlerp(ft, to, t);
      B(ellipsoid(0.055, 0.035, 0.055).at(a[0], a[1] + 0.05, a[2]), { bone: bn('foot'), k: 0.01 });
    }
    for (let i = 0; i < 3; i++) {
      const off = (i - 1) * 0.05;
      A(muscle(vadd(sh, [off, -0.05, 0.08]), vadd(to, [off * 0.6, 0.02, 0.02]), 0.022), { bone: bn('shin'), k: 0.01 });
    }
    F(ellipsoid(0.07, 0.12, 0.05).at(sh[0] + s * 0.06, (sh[1] + ft[1]) / 2, sh[2] + 0.10), { bone: bn('shin'), k: 0.012, rough: 0.2 });
  }
  p.displace(function (x, y, z, d) { return fbm3(x * 22, y * 22, z * 22, 3) * 0.003; }, 0.003);
  p.paint(paintBoss());
}

function buildFoot(sculpt, side) {
  const S = skelMap(BOSS_SKELETON);
  const p = sculpt.part('foot' + side, { res: 0.010, tris: 9000, bone: 'foot' + side, simplifyError: 0.003 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.55, k: 0.015 }, o));
  const B = (sh, o) => p.add(sh, Object.assign({ mat: 16, color: BONE, rough: 0.5, k: 0.008 }, o));
  const s = side === 'L' ? 1 : -1;
  const ft = S['foot' + side].pos, to = S['toe' + side].pos, tt = S['toe' + side].tail;
  const bn = (n) => n + side;
  A(ellipsoid(0.14, 0.085, 0.30).at(to[0], 0.085, 0.12), { bone: bn('toe'), k: 0.02 });
  A(ellipsoid(0.12, 0.075, 0.16).at(to[0], 0.075, -0.06), { bone: bn('foot'), k: 0.02 });
  B(ellipsoid(0.10, 0.05, 0.20).at(to[0], 0.13, 0.10), { bone: bn('toe'), k: 0.01 });
  B(cone([to[0], 0.10, -0.14], [to[0], 0.16, -0.26], 0.045, 0.004), { bone: bn('foot'), k: 0.008 });
  const toDir = vnorm(vsub(tt, to));
  const spread = vnorm(vcross(toDir, [0, 1, 0]));
  for (let i = 0; i < 4; i++) {
    const off = (i - 1.5) * 0.062;
    const base = vadd(to, vscale(spread, off));
    const d = vnorm(vadd(toDir, vscale(spread, (i - 1.5) * 0.22)));
    const p1 = vadd(base, vscale(d, 0.15));
    const d2 = vnorm(vadd(d, [0, -0.25, 0]));
    const p2 = vadd(p1, vscale(d2, 0.11));
    A(tube([base, p1, p2], [0.038, 0.031, 0.022], 0.01), { bone: bn('toe'), k: 0.008 });
    B(sphere(0.032).at(p1[0], p1[1], p1[2]), { bone: bn('toe'), k: 0.006 });
    const cd = vnorm(vadd(d2, [0, -0.55, 0]));
    B(tube([p2, vadd(p2, vscale(cd, 0.08)), vadd(p2, vscale(cd, 0.16))], [0.024, 0.014, 0.002], 0.006), { bone: bn('toe'), k: 0.004 });
  }
  B(tube([[to[0] - s * 0.10, 0.14, -0.02], [to[0] - s * 0.16, 0.10, 0.04], [to[0] - s * 0.18, 0.04, 0.10]],
    [0.026, 0.016, 0.002], 0.006), { bone: bn('foot'), k: 0.006 });
  p.displace(function (x, y, z, d) { return fbm3(x * 40, y * 40, z * 40, 2) * 0.0015; }, 0.0015);
  p.paint(paintBoss());
}

// ---------------------------------------------------------------------------
// 5. TAIL — segmented, tapering, root as thick as the thigh, bone blade tip
function buildTail(sculpt) {
  const S = skelMap(BOSS_SKELETON);
  const p = sculpt.part('tail', { res: 0.014, tris: 8000, bone: 'tail1', simplifyError: 0.005 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.55, k: 0.02 }, o));
  const B = (sh, o) => p.add(sh, Object.assign({ mat: 16, color: BONE, rough: 0.5, k: 0.01 }, o));
  const pts = [S.tail1.pos, S.tail2.pos, S.tail3.pos, S.tail4.pos, S.tail4.tail];
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) { const l = vlen(vsub(pts[i + 1], pts[i])); segs.push(l); total += l; }
  const N = 18;
  const stations = [];
  for (let i = 0; i <= N; i++) {
    const target = (i / N) * total;
    let acc = 0, k = 0;
    while (k < segs.length - 1 && acc + segs[k] < target) { acc += segs[k]; k++; }
    const t = segs[k] > 1e-6 ? (target - acc) / segs[k] : 0;
    stations.push(vlerp(pts[k], pts[k + 1], t));
  }
  const radii = [];
  for (let i = 0; i <= N; i++) radii.push(lerp(0.24, 0.028, Math.pow(i / N, 0.8)));
  A(tube(stations, radii, 0.02), { bone: 'tail1', k: 0.02 });
  A(sphere(0.24).at(stations[0][0], stations[0][1], stations[0][2]), { bone: 'tail1', k: 0.03 });
  for (let i = 1; i < N; i++) {
    const t = i / N;
    const pos = stations[i];
    const dir = vnorm(vsub(stations[Math.min(N, i + 1)], stations[Math.max(0, i - 1)]));
    const fr = basisFromDir(dir);
    const r = radii[i];
    const bn = i < 5 ? 'tail1' : (i < 10 ? 'tail2' : (i < 14 ? 'tail3' : 'tail4'));
    B(frameShape(torus(r * 1.15, 0.020), pos, fr.ax, fr.ay, fr.az), { bone: bn, k: 0.008 });
    B(frameShape(ellipsoid(r * 0.9, r * 0.5, r * 0.9), pos, fr.ax, fr.ay, fr.az), { bone: bn, k: 0.01 });
    const up = [0, 1, 0];
    const sp = vadd(pos, vscale(up, r * 0.8));
    const len = 0.10 + 0.12 * Math.sin(t * Math.PI);
    B(cone(sp, vadd(sp, vadd(vscale(up, len), vscale(dir, -len * 0.4))), 0.032, 0.003), { bone: bn, k: 0.006 });
  }
  const bladePts = [[0, 0.02], [-0.22, 0.16], [-0.50, 0.11], [-0.64, 0.0], [-0.50, -0.11], [-0.22, -0.13], [0, -0.04]];
  B(poly(bladePts, 0.022, 0.008, 'x').rot(-0.16, 0, 0).at(0, 1.20, -3.70), { bone: 'tail4', k: 0.01 });
  B(cone([0, 1.20, -3.60], [0, 1.18, -3.98], 0.055, 0.004), { bone: 'tail4', k: 0.008 });
  p.displace(function (x, y, z, d) { return fbm3(x * 26, y * 26, z * 26, 3) * 0.003; }, 0.003);
  p.paint(paintBoss());
}

// ---------------------------------------------------------------------------
// 6. WINGS — bone struts, knobbly joints, wrist claws, a real sagged scalloped
//    membrane sheet (2.5 cells thick, closed on both sides), torn holes, tears,
//    raised veins and a ragged trailing edge
function buildWing(sculpt, side) {
  const s = side === 'L' ? 1 : -1;
  const P = wingPoints(s);
  const bn = (n) => n + side;
  const p = sculpt.part('wing' + side, { res: 0.022, tris: 18000, weightSoft: 0.25, simplifyError: 0.006 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.55, k: 0.02 }, o));
  const B = (sh, o) => p.add(sh, Object.assign({ mat: 16, color: BONE, rough: 0.5, k: 0.012 }, o));

  A(tube([P.R0, vlerp(P.R0, P.E, 0.5), P.E, vlerp(P.E, P.W, 0.5), P.W],
    [0.22, 0.19, 0.16, 0.13, 0.11], 0.03), { bone: bn('wing1'), k: 0.03 });
  A(sphere(0.20).at(P.R0[0], P.R0[1], P.R0[2]), { bone: bn('wing1'), k: 0.04 });
  B(cone(P.R0, P.E, 0.12, 0.09), { bone: bn('wing1') });
  B(cone(P.E, P.W, 0.09, 0.07), { bone: bn('wing2') });
  B(cone(P.W, P.A, 0.07, 0.025), { bone: bn('wing3') });
  B(cone(P.W, P.D, 0.06, 0.022), { bone: bn('wingD') });
  B(cone(P.W, P.B, 0.055, 0.020), { bone: bn('wingB') });
  B(cone(P.E, P.C, 0.06, 0.020), { bone: bn('wingC') });
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const a = vlerp(P.R0, P.E, t * 0.5);
    const b = vlerp(P.E, P.W, t * 0.5);
    A(muscle(vadd(a, [0, 0.06, 0.06]), vadd(b, [0, 0.06, 0.06]), 0.04), { bone: bn('wing2'), k: 0.015 });
    A(muscle(vadd(a, [0, -0.05, -0.05]), vadd(b, [0, -0.05, -0.05]), 0.032), { bone: bn('wing2'), k: 0.015 });
  }
  for (let i = 0; i < 5; i++) {
    const t = (i + 0.5) / 5;
    const pos = vlerp(P.R0, P.E, t);
    B(ellipsoid(0.08, 0.035, 0.10).at(pos[0], pos[1] + 0.07, pos[2]), { bone: bn('wing1'), k: 0.01 });
    const pos2 = vlerp(P.E, P.W, t);
    B(ellipsoid(0.07, 0.03, 0.09).at(pos2[0], pos2[1] + 0.06, pos2[2]), { bone: bn('wing2'), k: 0.01 });
  }
  A(ellipsoid(0.26, 0.28, 0.26).at(P.R0[0], P.R0[1], P.R0[2]), { bone: bn('wing1'), k: 0.04 });
  B(ellipsoid(0.18, 0.11, 0.18).at(P.R0[0], P.R0[1] + 0.11, P.R0[2]), { bone: bn('wing1'), k: 0.02 });
  B(sphere(0.14).at(P.E[0], P.E[1], P.E[2]), { bone: bn('wing2'), k: 0.02 });
  B(cone(P.E, vadd(P.E, [s * -0.16, 0.20, -0.11]), 0.065, 0.005), { bone: bn('wing2'), k: 0.01 });
  B(sphere(0.12).at(P.W[0], P.W[1], P.W[2]), { bone: bn('wing3'), k: 0.02 });
  for (let i = 0; i < 3; i++) {
    const a = (i - 1) * 0.5;
    const d = vnorm([s * Math.sin(a) * 0.5, 0.55, 0.75]);
    const mid = vadd(P.W, vscale(d, 0.18)); mid[1] += 0.05;
    const tip = vadd(P.W, vscale(d, 0.34)); tip[1] += 0.02;
    B(tube([P.W, mid, tip], [0.040, 0.025, 0.003], 0.008), { bone: bn('wing3'), k: 0.006 });
  }
  const fingers = [
    { base: P.W, tip: P.A, r: 0.075, bone: 'wingA' },
    { base: P.W, tip: P.D, r: 0.065, bone: 'wingD' },
    { base: P.W, tip: P.B, r: 0.060, bone: 'wingB' },
    { base: P.E, tip: P.C, r: 0.065, bone: 'wingC' },
  ];
  for (let fi = 0; fi < fingers.length; fi++) {
    const f = fingers[fi];
    const dir = vnorm(vsub(f.tip, f.base));
    const m1 = vlerp(f.base, f.tip, 0.36); m1[1] += 0.07; m1[2] -= 0.02;
    const m2 = vlerp(f.base, f.tip, 0.70); m2[1] += 0.04; m2[2] -= 0.01;
    B(tube([f.base, m1, m2, f.tip], [f.r, f.r * 0.82, f.r * 0.58, f.r * 0.30], 0.01), { bone: bn(f.bone), k: 0.008 });
    B(sphere(f.r * 1.05).at(m1[0], m1[1], m1[2]), { bone: bn(f.bone), k: 0.008 });
    B(sphere(f.r * 0.78).at(m2[0], m2[1], m2[2]), { bone: bn(f.bone), k: 0.008 });
    B(sphere(f.r * 0.9).at(f.base[0], f.base[1], f.base[2]), { bone: bn(f.bone), k: 0.008 });
    const cd = vnorm(vadd(dir, [0, -0.28, 0.16]));
    const ct = vadd(f.tip, vscale(cd, 0.22));
    B(tube([f.tip, vadd(f.tip, vscale(cd, 0.11)), ct], [f.r * 0.42, 0.022, 0.002], 0.006), { bone: bn(f.bone), k: 0.005 });
  }

  const panels = [
    { corners: [P.R0, P.E, P.C, P.H], sag: 0.42, scallop: 0.34, wave: 0.30, ripple: 0.05, tess: 9, bone: bn('wingC') },
    { corners: [P.E, P.W, P.B, P.C], sag: 0.36, scallop: 0.30, wave: 0.26, ripple: 0.05, tess: 9, bone: bn('wingB') },
    { corners: [P.W, P.A, P.D], sag: 0.26, scallop: 0.24, wave: 0.22, ripple: 0.04, tess: 9, bone: bn('wingA') },
    { corners: [P.W, P.D, P.B], sag: 0.24, scallop: 0.22, wave: 0.20, ripple: 0.04, tess: 9, bone: bn('wingD') },
  ];
  const mem = buildMembrane(panels, { tess: 9 });
  const THICK = 0.028; // half thickness -> 0.056 total (2.5 cells at res 0.022)
  for (let i = 0; i < mem.panels.length; i++) {
    const mp = mem.panels[i];
    const reg = mp.bb;
    const d = function (x, y, z) {
      if (x < reg[0] || x > reg[3] || y < reg[1] || y > reg[4] || z < reg[2] || z > reg[5]) return Infinity;
      return mp.dist(x, y, z);
    };
    p.add(fn(d, mp.c, mp.R).shell(THICK), { mat: 19, color: MEMBRANE, rough: 0.35, k: 0.012, bone: panels[i].bone });
  }
  const veinDefs = [
    { p: 0, a: [0.10, 0.08], b: [0.86, 0.90], r: 0.055 },
    { p: 0, a: [0.30, 0.05], b: [0.34, 0.92], r: 0.040 },
    { p: 0, a: [0.62, 0.05], b: [0.66, 0.88], r: 0.036 },
    { p: 1, a: [0.12, 0.06], b: [0.88, 0.92], r: 0.050 },
    { p: 1, a: [0.36, 0.04], b: [0.40, 0.94], r: 0.038 },
    { p: 1, a: [0.66, 0.04], b: [0.70, 0.90], r: 0.034 },
    { p: 2, a: [0.08, 0.08], b: [0.80, 0.72], r: 0.045 },
    { p: 2, a: [0.30, 0.10], b: [0.42, 0.52], r: 0.032 },
    { p: 3, a: [0.08, 0.08], b: [0.78, 0.70], r: 0.042 },
    { p: 3, a: [0.34, 0.10], b: [0.46, 0.50], r: 0.030 },
  ];
  for (let i = 0; i < veinDefs.length; i++) {
    const vd = veinDefs[i];
    const mp = mem.panels[vd.p];
    const sample = mp.sampler;
    const tri = panels[vd.p].corners.length === 3;
    const pts = [];
    const n = 6;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      let u = lerp(vd.a[0], vd.b[0], t), v = lerp(vd.a[1], vd.b[1], t);
      u += Math.sin(t * Math.PI) * 0.05;
      if (tri) { const su = u + v; if (su > 1) { u /= su; v /= su; } }
      const q = [0, 0, 0];
      sample(clamp(u, 0, 1), clamp(v, 0, 1), q);
      pts.push(q);
    }
    p.add(tube(pts, vd.r, 0.008), { mat: 19, color: [0.17, 0.055, 0.05], rough: 0.3, k: 0.008, bone: panels[vd.p].bone });
  }
  const rng = rngFrom(side === 'L' ? 991 : 992);
  const holeDefs = [
    { p: 0, u: 0.30, v: 0.55, r: 0.20 },
    { p: 0, u: 0.66, v: 0.72, r: 0.16 },
    { p: 1, u: 0.28, v: 0.62, r: 0.19 },
    { p: 1, u: 0.62, v: 0.48, r: 0.15 },
    { p: 2, u: 0.42, v: 0.30, r: 0.17 },
    { p: 3, u: 0.40, v: 0.32, r: 0.16 },
  ];
  for (let i = 0; i < holeDefs.length; i++) {
    const hd = holeDefs[i];
    const mp = mem.panels[hd.p];
    const tri = panels[hd.p].corners.length === 3;
    let u = hd.u, v = hd.v;
    if (tri) { const su = u + v; if (su > 1) { u /= su; v /= su; } }
    const pos = [0, 0, 0];
    mp.sampler(u, v, pos);
    const r = hd.r * (0.85 + rng() * 0.4);
    p.sub(ellipsoid(r, r * 0.85, r).rot(0, rng() * 3, 0).at(pos[0], pos[1], pos[2]), { k: 0.006, mat: 2, color: FLESH, rough: 0.4, bone: panels[hd.p].bone });
    p.sub(ellipsoid(r * 0.6, r * 0.5, r * 0.6).at(pos[0] + r * 0.5, pos[1] - r * 0.2, pos[2] + r * 0.3), { k: 0.005, mat: 2, color: FLESH, rough: 0.4, bone: panels[hd.p].bone });
  }
  for (let i = 0; i < 5; i++) {
    const pi = i % 4;
    const mp = mem.panels[pi];
    const tri = panels[pi].corners.length === 3;
    const u = 0.2 + rng() * 0.6;
    const v = tri ? (0.55 + rng() * 0.35) * (1 - u) : 0.86 + rng() * 0.1;
    const pos = [0, 0, 0];
    mp.sampler(clamp(u, 0, 1), clamp(v, 0, 1), pos);
    p.sub(ellipsoid(0.10 + rng() * 0.06, 0.14 + rng() * 0.08, 0.07).rot(0, rng() * 3, 0).at(pos[0], pos[1], pos[2]),
      { k: 0.006, mat: 2, color: FLESH, rough: 0.4, bone: panels[pi].bone });
  }
  p.displace(function (x, y, z, d) { return fbm3(x * 14, y * 14, z * 14, 3) * 0.003; }, 0.003);
  p.paint(paintBoss());
}

// ---------------------------------------------------------------------------
// 7. GEAR — harness straps grown into the body, buckles, chains, tatters and
//    the dried remains of a lab restraint on the left arm
function buildGear(sculpt) {
  const S = skelMap(BOSS_SKELETON);
  const p = sculpt.part('gear', { res: 0.012, tris: 8000, bone: 'chest', simplifyError: 0.004 });
  const A = (sh, o) => p.add(sh, Object.assign({ mat: 5, color: CORDURA, rough: 0.85, k: 0.008 }, o));
  const M = (sh, o) => p.add(sh, Object.assign({ mat: 11, color: GUNMETAL, rough: 0.4, metal: 0.8, k: 0.006 }, o));
  const R = (sh, o) => p.add(sh, Object.assign({ mat: 13, color: RUST, rough: 0.7, metal: 0.4, k: 0.006 }, o));
  const T = (sh, o) => p.add(sh, Object.assign({ mat: 1, color: SKIN, rough: 0.6, k: 0.006 }, o));

  A(strap([[-0.50, 3.82, 0.06], [-0.22, 3.64, 0.40], [0, 3.56, 0.50], [0.22, 3.64, 0.40], [0.50, 3.82, 0.06]], 0.055, 0.014, [0, 0, 1]), { bone: 'chest' });
  A(strap([[-0.48, 3.30, 0.20], [-0.20, 3.50, 0.46], [0.05, 3.62, 0.52], [0.34, 3.78, 0.26], [0.50, 3.86, 0.04]], 0.05, 0.014, [0, 0, 1]), { bone: 'chest' });
  A(strap([[0.46, 2.56, -0.02], [0.22, 2.50, 0.30], [0, 2.48, 0.36], [-0.22, 2.50, 0.30], [-0.46, 2.56, -0.02]], 0.065, 0.016, [0, 0, 1]), { bone: 'hips' });
  for (const s of [1, -1]) {
    A(strap([[s * 0.10, 3.94, 0.10], [s * 0.38, 3.90, 0.02], [s * 0.60, 3.76, -0.06], [s * 0.50, 3.50, -0.22]], 0.045, 0.014, [0, 0, 1]), { bone: 'chest' });
  }
  M(box(0.055, 0.065, 0.022, 0.008).at(0, 3.56, 0.52), { bone: 'chest' });
  M(box(0.055, 0.065, 0.022, 0.008).at(0.05, 3.62, 0.54), { bone: 'chest' });
  M(box(0.065, 0.055, 0.022, 0.008).at(0, 2.48, 0.38), { bone: 'hips' });
  for (const s of [1, -1]) {
    A(box(0.10, 0.12, 0.07, 0.02).at(s * 0.28, 2.42, 0.28), { bone: 'hips', k: 0.01 });
    M(box(0.08, 0.022, 0.055, 0.006).at(s * 0.28, 2.51, 0.30), { bone: 'hips' });
  }
  const rng = rngFrom(777);
  for (let c = 0; c < 3; c++) {
    const cx = (c - 1) * 0.17;
    const n = 6 + Math.floor(rng() * 3);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const x = cx + Math.sin(t * 2.2 + c) * 0.05;
      const y = 2.44 - t * 0.44;
      const z = 0.34 + Math.cos(t * 1.7 + c) * 0.04;
      const link = torus(0.045, 0.012);
      const rot = (i % 2 === 0) ? [Math.PI / 2, 0, 0] : [0, 0, Math.PI / 2];
      R(link.rot(rot[0], rot[1], rot[2]).at(x, y, z), { bone: 'hips', k: 0.004 });
    }
  }
  T(tatter(0.44, 3.05, 0.10, 0.24, 0.44, 11), { bone: 'chest' });
  T(tatter(-0.42, 2.95, 0.06, 0.22, 0.38, 12), { bone: 'chest' });
  T(tatter(0.60, 2.70, -0.10, 0.20, 0.34, 13), { bone: 'hips' });
  T(tatter(-0.58, 2.62, -0.14, 0.18, 0.30, 14), { bone: 'hips' });
  T(tatter(1.00, 2.55, 0.20, 0.18, 0.34, 15), { bone: 'forearmL' });
  T(tatter(-1.00, 2.55, 0.20, 0.18, 0.34, 16), { bone: 'forearmR' });
  A(tatter(0.34, 3.55, -0.34, 0.26, 0.60, 17), { bone: 'chest', mat: 21, color: [0.20, 0.19, 0.16], rough: 0.9 });

  // ---- dried lab restraint on the LEFT forearm ------------------------------
  {
    const fa = S.forearmL.pos, ha = S.handL.pos;
    const dir = vnorm(vsub(ha, fa));
    const fr = basisFromDir(dir);
    const cuffPos = vlerp(fa, ha, 0.55);
    M(frameShape(torus(0.175, 0.030), cuffPos, fr.ax, fr.ay, fr.az), { bone: 'forearmL', k: 0.006 });
    M(frameShape(box(0.06, 0.05, 0.05, 0.012), vadd(cuffPos, vscale(fr.az, 0.17)), fr.ax, fr.ay, fr.az), { bone: 'forearmL' });
    A(frameShape(torus(0.165, 0.022), vlerp(fa, ha, 0.30), fr.ax, fr.ay, fr.az), { bone: 'forearmL', k: 0.006 });
    A(frameShape(torus(0.150, 0.020), vlerp(fa, ha, 0.80), fr.ax, fr.ay, fr.az), { bone: 'forearmL', k: 0.006 });
    const s0 = vadd(cuffPos, vscale(fr.az, 0.16));
    const s1 = vadd(s0, [0, -0.10, 0.02]);
    const s2 = vadd(s1, [0, -0.12, -0.01]);
    A(strap([s0, s1, s2], 0.022, 0.006, fr.az), { bone: 'forearmL', k: 0.006 });
    for (let i = 0; i < 5; i++) {
      const t = i / 4;
      const pos = vadd(cuffPos, [0.02 * Math.sin(i * 1.7), -0.06 - t * 0.30, 0.16 + 0.03 * Math.cos(i * 1.3)]);
      const link = torus(0.038, 0.010);
      const rot = (i % 2 === 0) ? [Math.PI / 2, 0, 0] : [0, 0, Math.PI / 2];
      R(link.rot(rot[0], rot[1], rot[2]).at(pos[0], pos[1], pos[2]), { bone: 'forearmL', k: 0.004 });
    }
    M(box(0.05, 0.07, 0.008, 0.004).at(cuffPos[0] + 0.10, cuffPos[1] - 0.16, cuffPos[2] + 0.14), { bone: 'forearmL', k: 0.004 });
    p.add(box(0.036, 0.012, 0.010, 0.003).at(cuffPos[0] + 0.10, cuffPos[1] - 0.14, cuffPos[2] + 0.145),
      { mat: 21, color: [0.55, 0.52, 0.44], rough: 0.8, k: 0.003, bone: 'forearmL' });
  }
  p.paint(paintBoss());
}

// ---------------------------------------------------------------------------
// assemble
export function buildBoss() {
  const sculpt = new Sculpt('boss', {
    skeleton: BOSS_SKELETON,
    boneRadius: BOSS_RADIUS,
    sockets: SOCKETS,
    extra: EXTRA,
    aoScale: 2.5,
  });
  buildTorso(sculpt);
  buildHead(sculpt);
  buildArms(sculpt);
  buildHand(sculpt, 'L');
  buildHand(sculpt, 'R');
  buildLegs(sculpt);
  buildFoot(sculpt, 'L');
  buildFoot(sculpt, 'R');
  buildTail(sculpt);
  buildWing(sculpt, 'L');
  buildWing(sculpt, 'R');
  buildGear(sculpt);
  return sculpt;
}

export function build() { return buildBoss(); }
export function sculpt() { return buildBoss(); }
export default buildBoss;
