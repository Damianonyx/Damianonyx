import * as THREE from 'three';
import { clamp, lerp, smooth, rng, noise1 } from './util.js';
import { groundY } from './layout.js';
import { pathNear } from './camera.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { U, lit, casts } from './shared.js';

// ---------------------------------------------------------------------------
// Tree module: one old apple/oak tree beside the outbound path, its low branch
// over the flight, the far crown, two distant trees, and drifting leaves.
// Everything is a pure function of film time; wind is evaluated in the vertex
// shader from uTime, so any frame can be drawn in any order.
// ---------------------------------------------------------------------------

const TRUNK = [-150, 0, -700];
// The low branch centreline, trunk side -> tip.
const BR = [
  [-150, 130, -700], [-70, 112, -668], [5, 97, -650], [75, 88, -628], [120, 84, -615],
];
const BR_R = [4.5, 3.4, 2.4, 1.7, 0.6];       // branch radius along the path
const UP = [0, 1, 0];
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();

// --- small vector helpers -------------------------------------------------
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vmul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
const vnorm = (a) => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlerp = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// Catmull-Rom through the branch control points; t in 0..1.
function brPoint(t) {
  const n = BR.length - 1;
  const f = clamp(t) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const u = f - i;
  const p0 = BR[Math.max(0, i - 1)], p1 = BR[i], p2 = BR[i + 1], p3 = BR[Math.min(n, i + 2)];
  const u2 = u * u, u3 = u2 * u;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * u + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3),
    0.5 * ((2 * p1[2]) + (-p0[2] + p2[2]) * u + (2 * p0[2] - 5 * p1[2] + 4 * p2[2] - p3[2]) * u2 + (-p0[2] + 3 * p1[2] - 3 * p2[2] + p3[2]) * u3),
  ];
}
function brRadius(t) {
  const f = clamp(t) * (BR_R.length - 1);
  const i = Math.min(BR_R.length - 2, Math.floor(f));
  return lerp(BR_R[i], BR_R[i + 1], f - i);
}
function brFrame(t) {
  const e = 0.004;
  const tan = vnorm(vsub(brPoint(Math.min(1, t + e)), brPoint(Math.max(0, t - e))));
  let side = vcross(UP, tan);
  if (vlen(side) < 1e-4) side = [1, 0, 0];
  side = vnorm(side);
  const up = vnorm(vcross(tan, side));
  return { tan, side, up };
}

// Clearance test against the camera path. mode:
//  'out'  -> outdoor outbound only (t 9..17), keep 5.5 cm
//  'ret'  -> return leg (t>31), keep 25 cm
//  'any'  -> both rules
function clearOf(x, y, z, mode) {
  if (mode === 'out' || mode === 'any') {
    const o = pathNear(x, z);
    if (o.t > 9 && o.t < 17 && Math.abs(y - o.y) < 9 && o.d < 5.5) return false;
  }
  if (mode === 'ret' || mode === 'any') {
    const o = pathNear(x, z);
    if (o.t > 31 && y > 55 && y < 115 && o.d < 25) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Geometry builders
// ---------------------------------------------------------------------------

// Four points for every one, on a smooth curve through them.
export function soften(pts, rs) {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), n = (pts.length - 1) * 5, P = [], R = [];
  for (let i = 0; i <= n; i++) { const t = i / n, k = t * (rs.length - 1), j = Math.min(Math.floor(k), rs.length - 2); P.push(c.getPoint(t).toArray()); R.push(lerp(rs[j], rs[j + 1], k - j)); }
  return [P, R];
}

// Tapered, furrowed tube along a polyline. Radial relief is baked into the
// vertices (bark furrows), so the silhouette itself is rough.
export function tubeGeo(pts, radii, radial, relief, colA, colB, seed) {
  const g = new Geo();
  const n = pts.length;
  const rings = [];
  let side = null;
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], tan = vnorm(vsub(b, a));
    // carry the frame along so that the bark never twists where a limb is steep
    if (!side) side = Math.abs(tan[1]) > 0.9 ? [1, 0, 0] : vcross(UP, tan);
    const k = side[0] * tan[0] + side[1] * tan[1] + side[2] * tan[2];
    side = vnorm(vsub(side, vmul(tan, k)));
    rings.push({ p, tan, side, up: vnorm(vcross(tan, side)), r: radii[i] });
  }
  const base = [];
  for (let i = 0; i < n; i++) {
    const R = rings[i];
    const row = [];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // furrows: two frequencies of radial relief, plus a slow twist
      const fur = Math.sin(a * 9 + i * 0.55 + seed) * 0.55
        + Math.sin(a * 23 - i * 0.31 + seed * 2.1) * 0.3
        + Math.sin(a * 4 + i * 0.13) * 0.35;
      const rr = R.r * (1 + relief * fur);
      const slope = R.r * relief * (Math.cos(a * 9 + i * 0.55 + seed) * 4.95 + Math.cos(a * 23 - i * 0.31 + seed * 2.1) * 6.9 + Math.cos(a * 4 + i * 0.13) * 1.4) / rr;
      const nx = R.side[0] * ca + R.up[0] * sa;
      const ny = R.side[1] * ca + R.up[1] * sa;
      const nz = R.side[2] * ca + R.up[2] * sa;
      const px = R.p[0] + nx * rr, py = R.p[1] + ny * rr, pz = R.p[2] + nz * rr;
      const shade = 0.5 + 0.5 * fur;
      const col = [lerp(colA[0], colB[0], shade), lerp(colA[1], colB[1], shade), lerp(colA[2], colB[2], shade), 1];
      const nn = vnorm([nx - slope * (R.up[0] * ca - R.side[0] * sa), ny - slope * (R.up[1] * ca - R.side[1] * sa), nz - slope * (R.up[2] * ca - R.side[2] * sa)]);
      const idx = g.vert([px, py, pz], nn, j / radial, i / (n - 1), col, [0, 0, 0]);
      row.push(idx);
    }
    base.push(row);
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = base[i][j], b = base[i][j + 1], c = base[i + 1][j], d = base[i + 1][j + 1];
      g.quad(a, b, d, c);
    }
  }
  return g;
}

// A serrated ovate leaf, folded along the midrib and curled, with its stalk.
// Local frame: +x along the midrib (base->tip), y up, z across.
function leafGeo(len, wid, opts = {}) {
  const g = new Geo(), segL = opts.segL ?? 22, segW = opts.segW ?? 8;
  const fold = opts.fold ?? 0.22, curl = opts.curl ?? 0.18, serr = opts.serr ?? 0.06, droop = opts.droop ?? 0, pet = opts.petiole ?? 0.18, top = opts.colTop || [0.055, 0.135, 0.022, 1];
  g.sheet(segL, segW, (u, v) => {
    const s = v * 2 - 1, a = Math.abs(s);
    const shape = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.82))), 0.72), half = wid * 0.5 * shape * (1 + serr * Math.sin(u * Math.PI * 14));
    const wave = 0.035 * wid * Math.sin(u * 17 + s * 2) * a * a;
    return [u * len, a * fold * wid * shape * 0.8 + curl * len * Math.sin(u * Math.PI) * 0.5 - 0.10 * wid * shape * s * s - droop * len * u * u - curl * len * 0.35 * u * u * u + wave, s * half];
  }, (u, v) => { const k = 0.85 + 0.15 * (1 - Math.abs(v * 2 - 1)); return [top[0] * k, top[1] * k, top[2] * k, 1]; }, [0, 1, 0]);
  if (pet > 0) g.tube([[0, 0, 0], [-pet * len * 0.5, -pet * len * 0.05, 0], [-pet * len, -pet * len * 0.25, 0]], len * 0.014, 6, [0.09, 0.12, 0.03, 1]);
  return g;
}

// A spray of four coarse leaves from one point, for the far crown.
function leafCardGeo(size) {
  const g = new Geo(), leaf = leafGeo(size, size * 0.62, { petiole: 0, fold: 0.18, curl: 0.1, serr: 0, segL: 3, segW: 2 });
  for (let k = 0; k < 4; k++) g.add(leaf, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.5 + 0.3 * Math.sin(k * 2.3), k / 4 * Math.PI * 2 + 0.4, 0.3 * Math.sin(k * 1.7))));
  return g;
}

/** Points in the billows of a crown: a handful of leafy balls round the limbs. */
function billows(r, n, c, size, balls) {
  const B = [], out = [];
  for (let i = 0; i < balls; i++) {
    const a = i * 2.4 + r() * 0.8, h = (i + 0.5) / balls, q = Math.sqrt(1 - Math.pow(h * 1.7 - 0.75, 2) * 0.85) * r.range(0.45, 0.78);
    B.push([c[0] + Math.cos(a) * q * size[0], c[1] + (h * 2 - 1) * size[1] * 0.8, c[2] + Math.sin(a) * q * size[2], r.range(0.30, 0.46) * size[0]]);
  }
  while (out.length < n) {
    const b = B[Math.floor(r() * balls)], u = V(r.gauss(), r.gauss(), r.gauss()).normalize(), q = b[3] * (0.55 + 0.5 * Math.pow(r(), 0.5));
    out.push([b[0] + u.x * q, b[1] + u.y * q * 0.8, b[2] + u.z * q]);
  }
  return out;
}

// A small green apple: sphere with a dimple and a stem.
function appleGeo(r) {
  const g = new Geo();
  g.ellipsoid(0, 0, 0, r, r * 0.94, r, 10, 8, (n) => {
    const s = 0.8 + 0.2 * (n.y * 0.5 + 0.5);
    return [0.10 * s, 0.20 * s, 0.035 * s, 1];
  });
  // stem
  const st = 0.06;
  const a = g.vert([0, r * 0.9, 0], [0, 1, 0], 0, 0, [0.16, 0.11, 0.05, 1], [0, 0, 0]);
  const b = g.vert([0, r * 0.9, 0], [0, 1, 0], 1, 0, [0.16, 0.11, 0.05, 1], [0, 0, 0]);
  const c = g.vert([st * 0.3, r * 0.9 + st, 0], [0, 1, 0], 0, 1, [0.16, 0.11, 0.05, 1], [0, 0, 0]);
  const d = g.vert([st * 0.3, r * 0.9 + st, 0], [0, 1, 0], 1, 1, [0.16, 0.11, 0.05, 1], [0, 0, 0]);
  g.quad(a, b, d, c);
  return g;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

const NOISE_SCALE = 0.09;

export function barkMaterial() {
  return lit({
    side: THREE.FrontSide,
    vert: `
      // subtle wind on the thin twigs only (aWind.x carries a 0..1 twig factor)
      float tw = aWind.x;
      w.xyz += sway(w.xyz, tw * 0.35);
    `,
    fragHead: `
      float barkH(vec2 uv, vec3 w, out float mossOut){
        vec2 p = vec2(uv.x * 9.0, uv.y * 2.2);
        float f1 = tex(p * 1.0).r;
        float f2 = tex(p * 3.1 + 7.0).r;
        float fur = f1 * 0.65 + f2 * 0.35;
        // vertical furrows: stretch along the branch
        float groove = smooth(0.35, 0.65, fur);
        float crack = smooth(0.62, 0.72, tex(p * 6.0 + 3.0).g);
        float h = groove * 0.5 - crack * 0.35;
        // algae on the north side (world -x) and in the grooves
        float north = smooth(0.1, 0.9, -w.x * 0.02 + 0.5);
        float alg = smooth(0.45, 0.75, tex(p * 2.0 + 11.0).g) * north;
        mossOut = alg;
        return h;
      }
    `,
    frag: `
      float moss = 0.0;
      float h = barkH(vUv, vW, moss);
      float grain = tex(vUv * vec2(9.0, 2.2) * 3.1 + 7.0).g;
      vec3 dry = mix(vec3(0.075, 0.058, 0.040), vec3(0.16, 0.125, 0.085), grain);
      vec3 wet = dry * 0.45;
      float wetness = smooth(0.55, 0.8, tex(vUv * 5.0 + 2.0).b);
      vec3 alb = mix(dry, wet, wetness * 0.7);
      // lichen patches
      float lich = smooth(0.62, 0.78, tex(vUv * vec2(4.0, 1.4) + 21.0).r);
      alb = mix(alb, vec3(0.30, 0.33, 0.22), lich * 0.7);
      // algae green
      alb = mix(alb, vec3(0.05, 0.10, 0.03), moss * 0.8);
      s.alb = alb;
      s.rough = mix(0.85, 0.55, wetness);
      s.n = bump(s.n, vW, h, 1.6);
      s.ao = mix(0.55, 1.0, smooth(0.0, 0.5, h + 0.5));
      s.trans = 0.0;
    `,
  });
}

function leafMaterial(near) {
  return lit({
    side: THREE.DoubleSide,
    defines: near ? { NEAR_LEAF: 1 } : {},
    vert: `
      // per-leaf flutter: aWind.xy = phase, aWind.z = stiffness, aWind.x also
      // carries the twig sway factor for the branch leaves.
      float ph = aWind.x * 6.2831 + aWind.y * 12.0;
      float stiff = aWind.z;
      float fl = sin(uTime * (2.0 + 3.0 * stiff) + ph) * 0.5 + 0.5;
      float amp = (0.25 + 0.75 * stiff);
      w.xyz += sway(w.xyz, amp * 0.5);
      // local flutter along the leaf normal
      w.xyz += n * (fl - 0.5) * 0.35 * amp;
    `,
    fragHead: `
      // vein pattern in leaf uv: midrib at v=0.5, 7 pairs of side veins
      float veinMask(vec2 uv){
        float mid = 1.0 - smooth(0.0, 0.035, abs(uv.y - 0.5));
        float side = 0.0;
        for (int k = 0; k < 7; k++) {
          float fk = float(k);
          float x0 = 0.08 + fk * 0.12;
          float slope = 0.55 + 0.1 * sin(fk * 1.7);
          float d = abs((uv.y - 0.5) - (uv.x - x0) * slope * (uv.y > 0.5 ? 1.0 : -1.0));
          float band = 1.0 - smooth(0.0, 0.02, d);
          float gate = step(x0, uv.x) * (1.0 - smooth(0.0, 0.12, uv.x - x0 - 0.25));
          side = max(side, band * gate);
        }
        return max(mid, side * 0.8);
      }
    `,
    frag: `
      vec2 luv = vUv;
      float vein = veinMask(luv);
      // fine net by noise
      float net = smooth(0.55, 0.75, tex(luv * 14.0).g) * 0.35;
      vein = max(vein, net);
      // age / damage spots
      float spot = smooth(0.66, 0.8, tex(luv * 5.0 + vS.x * 9.0).b);
      float hole = smooth(0.72, 0.86, tex(luv * 7.0 + vS.y * 13.0 + 4.0).b);
      vec3 top = vec3(0.060, 0.150, 0.020);
      vec3 bot = vec3(0.105, 0.195, 0.05);
      #ifdef NEAR_LEAF
        // upper side (front face) is darker and shinier
        vec3 alb = gl_FrontFacing ? top : bot;
      #else
        vec3 alb = gl_FrontFacing ? top : bot;
      #endif
      // veins darker, especially when back-lit
      alb = mix(alb, alb * 0.45, vein);
      // brown spots
      alb = mix(alb, vec3(0.16, 0.09, 0.03), spot * 0.8);
      s.alb = alb;
      s.a = 1.0 - hole * 0.9;
      s.rough = gl_FrontFacing ? 0.35 : 0.7;
      s.trans = 0.8;
      s.transCol = vec3(1.25, 1.4, 0.35);
      s.n = bump(s.n, vW, vein * 0.02 + net * 0.01, 0.6);
      s.ao = 1.0 - vein * 0.25;
      s.spec = gl_FrontFacing ? 0.045 : 0.03;
      s.sheen = vec3(0.06, 0.10, 0.02) * (gl_FrontFacing ? 0.0 : 1.0);
    `,
    cut: `
      // holes and brown spots actually cut the leaf
      float holeC = smooth(0.72, 0.86, tex(vUv * 7.0 + vS.y * 13.0 + 4.0).b);
      if (holeC > 0.55) discard;
    `,
  });
}

function farLeafMaterial() {
  return lit({
    side: THREE.DoubleSide,
    vert: `
      float ph = aWind.x * 6.2831 + aWind.y * 12.0;
      w.xyz += sway(w.xyz, 0.6);
      w.xyz += n * (sin(uTime * 2.5 + ph) * 0.5) * 0.25;
    `,
    frag: `
      vec2 luv = vUv;
      float vein = 1.0 - smooth(0.0, 0.05, abs(luv.y - 0.5));
      vec3 alb = mix(vec3(0.045, 0.11, 0.02), vec3(0.09, 0.17, 0.04), luv.x);
      alb = mix(alb, alb * 0.5, vein * 0.6);
      s.alb = alb;
      s.rough = 0.6;
      s.trans = 0.75;
      s.transCol = vec3(1.2, 1.35, 0.35);
      s.ao = 0.8;
    `,
  });
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export async function buildTree(ctx) {
  const group = new THREE.Group();
  group.name = 'tree';
  const over = new THREE.Group();
  over.name = 'tree-over';
  const breathe = ctx.breathe || (async () => {});

  const barkMat = barkMaterial();
  const leafMatNear = leafMaterial(true);
  const leafMatFar = leafMaterial(false);
  const farLeafMat = farLeafMaterial();

  // --- trunk and main fork -------------------------------------------------
  const trunkPts = [];
  const trunkR = [];
  const trunkN = 60;
  for (let i = 0; i <= trunkN; i++) {
    const t = i / trunkN;
    const y = t * 150;
    const lean = Math.sin(t * 2.2) * 6 + t * t * 10;
    trunkPts.push([TRUNK[0] + lean, y, TRUNK[2] + Math.sin(t * 1.7) * 4]);
    trunkR.push(lerp(22.5, 13, Math.pow(t, 0.7)) * (1 - 0.75 * smooth(0.86, 1, t)));
  }
  const trunkGeo = tubeGeo(trunkPts, trunkR, 90, 0.045, [0.085, 0.065, 0.045], [0.19, 0.15, 0.10], 1.7);
  // root flare
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    const r = 26;
    const p0 = [TRUNK[0] + Math.cos(a) * 8, 6, TRUNK[2] + Math.sin(a) * 8];
    const p1 = [TRUNK[0] + Math.cos(a) * r, groundY(TRUNK[0] + Math.cos(a) * r, TRUNK[2] + Math.sin(a) * r) + 1, TRUNK[2] + Math.sin(a) * r];
    const pm = vlerp(p0, p1, 0.5); pm[1] += 3;
    const root = tubeGeo([p0, vlerp(p0, pm, .5), pm, vlerp(pm, p1, .5), p1], [8, 6.4, 4.6, 2.8, 1.0], 22, 0.05, [0.08, 0.06, 0.04], [0.17, 0.13, 0.09], k * 1.3);
    trunkGeo.add(root, new THREE.Matrix4());
  }
  const trunkMesh = casts(new THREE.Mesh(trunkGeo.build(), barkMat));
  group.add(trunkMesh);

  // --- five big limbs ------------------------------------------------------
  const limbGeos = [];
  const rngLimb = rng(991);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.7;
    const low = 0.62 + k * 0.07, base = trunkPts[Math.round(low * trunkN)].slice();   // out of the heart of the trunk
    const dir = [Math.cos(a), 0.55 + rngLimb.range(-0.1, 0.3), Math.sin(a)];
    const dl = vlen(dir); const dn = vmul(dir, 1 / dl);
    const pts = [base];
    const rs = [11];
    let p = base.slice();
    let d = dn.slice();
    for (let s = 1; s <= 5; s++) {
      d = vnorm(vadd(d, [rngLimb.gauss() * 0.25, rngLimb.range(-0.05, 0.18), rngLimb.gauss() * 0.25]));
      p = vadd(p, vmul(d, 22 + rngLimb.range(-4, 6)));
      pts.push(p);
      rs.push(lerp(7.5, 1.2, s / 5));
    }
    const lg = tubeGeo(...soften(pts, rs), 28, 0.05, [0.08, 0.06, 0.04], [0.18, 0.14, 0.09], k * 2.1);
    limbGeos.push(lg);
  }
  const limbGeo = new Geo();
  for (const lg of limbGeos) limbGeo.add(lg, new THREE.Matrix4());
  const limbMesh = casts(new THREE.Mesh(limbGeo.build(), barkMat));
  group.add(limbMesh);

  // --- the low branch over the path ---------------------------------------
  const brPts = [], brRad = [];
  const brN = 40;
  for (let i = 0; i <= brN; i++) {
    const t = i / brN;
    brPts.push(brPoint(t));
    brRad.push(brRadius(t));
  }
  const brGeo = tubeGeo(brPts, brRad, 40, 0.05, [0.08, 0.06, 0.04], [0.18, 0.14, 0.09], 3.3);
  const brMesh = casts(new THREE.Mesh(brGeo.build(), barkMat));
  group.add(brMesh);

  // --- twigs hanging off the branch, with leaf clusters --------------------
  const twigGeos = [];
  const leafItems = [];   // {m, seed}
  const rngTw = rng(4242);
  const leafProto = leafGeo(7.0, 4.2, { fold: 0.24, curl: 0.2, serr: 0.07, petiole: 0.16 });
  const leafGeoBuilt = leafProto.build();

  // twig placement: along the branch, both sides, hanging down
  const nTwigs = 46;
  for (let k = 0; k < nTwigs; k++) {
    const t = 0.08 + (k / nTwigs) * 0.9 + rngTw.range(-0.01, 0.01);
    const base = brPoint(t);
    const fr = brFrame(t);
    const sideSign = (k % 2 === 0) ? 1 : -1;
    const out = vmul(fr.side, sideSign);
    const down = vmul(fr.up, -1);
    const dir = vnorm(vadd(vmul(out, 0.8), vadd(down, [rngTw.gauss() * 0.2, rngTw.range(-0.3, 0.1), rngTw.gauss() * 0.2])));
    const len = rngTw.range(14, 34) * (1.1 - t * 0.4);
    const pts = [base];
    let p = base.slice();
    let d = dir.slice();
    const segs = 4;
    for (let s = 1; s <= segs; s++) {
      d = vnorm(vadd(d, [rngTw.gauss() * 0.15, rngTw.range(-0.12, 0.05), rngTw.gauss() * 0.15]));
      p= vadd(p, vmul(d, len / segs));
      pts.push(p);
    }
    const r0 = Math.max(0.12, brRadius(t) * 0.28);
    const tw = tubeGeo(pts, [r0, r0 * 0.7, r0 * 0.45, r0 * 0.25, 0.05], 6, 0.06, [0.09, 0.07, 0.045], [0.17, 0.13, 0.08], k * 0.7);
    twigGeos.push(tw);

    // leaf clusters at the twig end and along it: 3-6 leaves per twig
    const nLeaf = 3 + Math.floor(rngTw() * 4);
    for (let l = 0; l < nLeaf; l++) {
      const lt = 0.45 + 0.55 * (l / Math.max(1, nLeaf - 1));
      const lp = vlerp(pts[Math.min(segs, Math.floor(lt * segs))], pts[Math.min(segs, Math.floor(lt * segs) + 1)], lt * segs - Math.floor(lt * segs));
      const outward = vnorm(vadd(vmul(fr.side, sideSign), [rngTw.gauss() * 0.5, rngTw.range(-0.6, 0.2), rngTw.gauss() * 0.5]));
      const pos = vadd(lp, vmul(outward, rngTw.range(0.5, 2.5)));
      if (!clearOf(pos[0], pos[1], pos[2], 'out')) continue;
      // orientation: leaf plane roughly horizontal, tip pointing outward/down
      const yaw = Math.atan2(outward[0], outward[2]);
      const pitch = rngTw.range(-0.5, 0.3);
      const roll = rngTw.gauss() * 0.4;
      const sc = rngTw.range(0.7, 1.25);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
      m.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), q, new THREE.Vector3(sc, sc, sc));
      leafItems.push({ m, seed: [rngTw(), rngTw(), rngTw(), rngTw()] });
    }
  }
  const twigGeo = new Geo();
  for (const tg of twigGeos) twigGeo.add(tg, new THREE.Matrix4());
  const twigMesh = casts(new THREE.Mesh(twigGeo.build(), barkMat));
  group.add(twigMesh);

  // --- hero leaves: low-hanging near the path, and three just above it -----
  const heroLeaves = [];
  const rngH = rng(777);
  // low leaves at the camera's sides, 9-16 cm from the path at t 13.6-14.6
  for (let k = 0; k < 26; k++) {
    const t = 13.6 + (k / 26) * 1.0 + rngH.range(-0.05, 0.05);
    // sample the path by scanning pathNear over a small grid around the branch
    // we place them relative to the branch centreline instead: pick a point on
    // the branch near the path and hang a leaf just to the side.
    const bt = clamp((t - 13.0) / 2.2, 0, 1);
    const bp = brPoint(bt);
    const fr = brFrame(bt);
    const sideSign = (k % 2 === 0) ? 1 : -1;
    const off = rngH.range(9, 16);
    const pos = vadd(bp, vadd(vmul(fr.side, sideSign * off), [0, rngH.range(-14, -6), 0]));
    if (!clearOf(pos[0], pos[1], pos[2], 'out')) continue;
    const yaw = Math.atan2(fr.side[0] * sideSign, fr.side[2] * sideSign) + rngH.gauss() * 0.5;
    const pitch = rngH.range(-0.9, -0.3);
    const sc = rngH.range(0.8, 1.3);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, rngH.gauss() * 0.3, 'YXZ'));
    m.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), q, new THREE.Vector3(sc, sc, sc));
    heroLeaves.push({ m, seed: [rngH(), rngH(), rngH(), rngH()] });
  }
  // three large leaves just above the path (8-12 cm above it)
  for (let k = 0; k < 3; k++) {
    const t = 13.9 + k * 0.35;
    const bt = clamp((t - 13.0) / 2.2, 0, 1);
    const bp = brPoint(bt);
    const fr = brFrame(bt);
    const pos = vadd(bp, vadd(vmul(fr.up, rngH.range(8, 12)), [rngH.gauss() * 3, 0, rngH.gauss() * 3]));
    if (!clearOf(pos[0], pos[1], pos[2], 'out')) continue;
    const yaw = rngH() * Math.PI * 2;
    const pitch = rngH.range(-0.2, 0.2);
    const sc = rngH.range(1.1, 1.5);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, rngH.gauss() * 0.2, 'YXZ'));
    m.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), q, new THREE.Vector3(sc, sc, sc));
    heroLeaves.push({ m, seed: [rngH(), rngH(), rngH(), rngH()] });
  }
  // one bare thin twig crossing close to the right of the path at z=-612
  {
    const pts = [[30, 78, -600], [18, 74, -608], [6, 71, -612], [-6, 69, -616]];
    const tw = tubeGeo(pts, [0.5, 0.4, 0.3, 0.12], 6, 0.05, [0.10, 0.08, 0.05], [0.19, 0.15, 0.09], 5.5);
    const mesh = casts(new THREE.Mesh(tw.build(), barkMat));
    group.add(mesh);
  }

  // --- apples / acorns -----------------------------------------------------
  const appleProto = appleGeo(1.6);
  const appleGeoBuilt = appleProto.build();
  const appleItems = [];
  const rngA = rng(313);
  for (let k = 0; k < 7; k++) {
    const t = rngA.range(0.15, 0.85);
    const bp = brPoint(t);
    const fr = brFrame(t);
    const sideSign = rngA() > 0.5 ? 1 : -1;
    const pos = vadd(bp, vadd(vmul(fr.side, sideSign * rngA.range(2, 5)), [0, rngA.range(-6, -2), 0]));
    if (!clearOf(pos[0], pos[1], pos[2], 'out')) continue;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rngA.gauss() * 0.3, rngA() * 6.28, rngA.gauss() * 0.3));
    const sc = rngA.range(0.7, 1.2);
    m.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), q, new THREE.Vector3(sc, sc, sc));
    appleItems.push({ m, seed: [rngA(), rngA(), rngA(), rngA()] });
  }
  if (appleItems.length) {
    const apples = casts(instances(appleGeoBuilt, barkMat, appleItems));
    group.add(apples);
  }

  // --- cobweb thread glinting under the branch -----------------------------
  {
    const threadGeo = new Geo();
    const p0 = brPoint(0.55);
    const p1 = vadd(p0, [rng(88).range(-8, 8), -22, rng(99).range(-8, 8)]);
    const pm = vlerp(p0, p1, 0.5); pm[1] -= 3;
    const tg = new Geo();
    tg.tube([p0, pm, p1], 0.03, 8, [0.7, 0.72, 0.75, 1]);
    const threadMat = lit({
      side: THREE.DoubleSide,
      frag: `
        s.alb = vec3(0.55, 0.57, 0.6);
        s.rough = 0.25;
        s.spec = 1.0;
        s.coat = 0.6;
        s.emit = vec3(0.02);
      `,
    });
    const thread = new THREE.Mesh(tg.build(), threadMat);
    over.add(thread);
  }

  // --- near leaf instancing (near + far LOD) -------------------------------
  const leafNear = casts(instances(leafGeoBuilt, leafMatNear, leafItems.concat(heroLeaves)));
  group.add(leafNear);
  // far version: the same instances with a coarse leaf
  const leafFarGeo = leafGeo(7.0, 4.2, { fold: 0.24, curl: 0.2, serr: 0, petiole: 0, segL: 4, segW: 2 }).build();
  const leafFar = casts(instances(leafFarGeo, leafMatFar, leafItems.concat(heroLeaves)));
  group.add(leafFar);

  // --- far crown: ~9000 leaves in clumps -----------------------------------
  const crownItems = [], q0 = new THREE.Quaternion();
  const rngC = rng(5150);
  const cardProto = leafCardGeo(9.0);
  const cardGeoBuilt = cardProto.build();
  for (const pos of billows(rngC, 9800, [TRUNK[0] + 6, 262, TRUNK[2]], [240, 140, 240], 22)) {
    if (!clearOf(pos[0], pos[1], pos[2], 'ret') || pos[1] < 118) continue;
    const sc = rngC.range(0.7, 1.6);
    q0.setFromEuler(new THREE.Euler(rngC.range(-0.6, 0.6), rngC() * Math.PI * 2, rngC.gauss() * 0.4));
    crownItems.push({ m: new THREE.Matrix4().compose(V(...pos), q0, V(sc, sc, sc)), seed: [rngC(), rngC(), rngC(), rngC()] });
  }
  const crownFar = casts(instances(cardGeoBuilt, farLeafMat, crownItems));
  group.add(crownFar);

  // --- two distant trees ---------------------------------------------------
  const farTreeMat = farLeafMat;
  const farTrunkMat = barkMat;
  const treeSpots = [[-900, 0, -1500], [700, 0, -300]];
  const rngT = rng(2024);
  for (const [tx, ty, tz] of treeSpots) {
    const h = rngT.range(500, 700);
    const trunkPts2 = [];
    const trunkR2 = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      trunkPts2.push([tx + Math.sin(t * 2.0) * 8, t * h * 0.55, tz + Math.sin(t * 1.3) * 6]);
      trunkR2.push(lerp(26, 8, t));
    }
    const tg = tubeGeo(trunkPts2, trunkR2, 24, 0.05, [0.08, 0.06, 0.04], [0.17, 0.13, 0.09], tx * 0.01);
    const tm = casts(new THREE.Mesh(tg.build(), farTrunkMat));
    group.add(tm);
    // far leaf clumps: 5000 cards each
    const items = [];
    for (const pos of billows(rngT, 3000, [tx + 8, h * 0.68, tz + 4], [190, h * 0.30, 190], 16)) {
      const sc = rngT.range(1.6, 3.4);
      q0.setFromEuler(new THREE.Euler(rngT.range(-0.7, 0.7), rngT() * Math.PI * 2, rngT.gauss() * 0.4));
      items.push({ m: new THREE.Matrix4().compose(V(...pos), q0, V(sc, sc, sc)), seed: [rngT(), rngT(), rngT(), rngT()] });
    }
    const fm = casts(instances(cardGeoBuilt, farTreeMat, items));
    group.add(fm);
  }

  // --- drifting fallen leaves (closed form, past the camera t 13-15) -------
  const driftItems = [];
  const rngD = rng(606);
  const driftProto = leafGeo(6.0, 3.6, { fold: 0.2, curl: 0.25, petiole: 0.1 });
  const driftGeoBuilt = driftProto.build();
  for (let k = 0; k < 14; k++) {
    // each leaf has a closed-form path: spawn above/behind, drift down and
    // toward +x, spinning slowly. Position is evaluated in update(t).
    driftItems.push({
      seed: [rngD(), rngD(), rngD(), rngD()],
      // spawn point near the branch, above the path
      p0: [rngD.range(-30, 40), rngD.range(70, 110), rngD.range(-700, -600)],
      vel: [rngD.range(1.5, 4.0), rngD.range(-2.2, -1.2), rngD.range(-0.5, 0.5)],
      spin: [rngD.gauss() * 1.5, rngD.gauss() * 1.5, rngD.gauss() * 1.5],
      phase: rngD() * Math.PI * 2,
      scale: rngD.range(0.7, 1.2),
    });
  }
  const driftMesh = instances(driftGeoBuilt, leafMatNear, driftItems.map(d => ({ m: new THREE.Matrix4(), seed: d.seed })));
  driftMesh.frustumCulled = false;
  over.add(driftMesh);

  // --- culler --------------------------------------------------------------
  const culler = new Culler([
    { near: leafNear, far: leafFar, swap: 260, max: 900 },
  ]);

  // --- update: drift leaves and culling ------------------------------------
  const _e = new THREE.Euler();
  function update(t, camera, view) {
    // drift leaves: closed form position/rotation from t
    const arr = driftMesh.instanceMatrix.array;
    for (let k = 0; k < driftItems.length; k++) {
      const d = driftItems[k];
      const tt = t - 12.6 - d.phase * 0.15; // staggered start
      const fall = Math.max(0, tt);
      const px = d.p0[0] + d.vel[0] * fall + Math.sin(fall * 0.7 + d.phase) * 2.0;
      const py = d.p0[1] + d.vel[1] * fall;
      const pz = d.p0[2] + d.vel[2] * fall + Math.cos(fall * 0.5 + d.phase) * 1.5;
      _e.set(d.spin[0] * fall + d.phase, d.spin[1] * fall, d.spin[2] * fall);
      _q.setFromEuler(_e);
      _s.setScalar(d.scale);
      _m.compose(_v.set(px, py, pz), _q, _s);
      _m.toArray(arr, k * 16);
    }
    driftMesh.instanceMatrix.needsUpdate = true;
    driftMesh.visible = t > 12.4 && t < 15.6;
  }

  function cull(camera) {
    culler.see(camera, 0.02);
  }

  await breathe();
  return { group, over, from: 5, to: 39.6, update, cull };
}
