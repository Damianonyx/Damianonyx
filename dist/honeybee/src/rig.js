import * as THREE from 'three';
import { clamp, lerp, smooth, pulse, noise1 } from './util.js';
import { Geo, at, V } from './geo.js';
import { lit, U } from './shared.js';
import { CUES } from './camera.js';
import { TASTE } from './layout.js';

// ---------------------------------------------------------------------------
// Our own body, seen from our own eyes. Everything here rides with the camera
// (rides:true, so motion blur leaves it alone) and is a pure function of t.
// Nothing is simulated: every joint angle is an analytic curve of film time.
// ---------------------------------------------------------------------------

const CHIT = [0.050, 0.022, 0.010];   // dark brown chitin, linear
const CHIT_D = [0.030, 0.013, 0.006];
const AMBER = [0.150, 0.070, 0.024];  // joints, tarsi
const GALEA = [0.085, 0.038, 0.016];
const GLOSSA = [0.120, 0.045, 0.022]; // reddish brown
const HAIR = [0.420, 0.270, 0.090];   // golden facial hair
const HAIR_D = [0.260, 0.160, 0.055];
const POLLEN = [0.620, 0.400, 0.055]; // golden grains

// Rig space = camera space: x right, y up, -z forward, cm.
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
const _c = new THREE.Vector3();
const _o = new THREE.Vector3();
const _p = new THREE.Vector3();
const _eu = new THREE.Euler();
const _col = new THREE.Color();

// ---------------------------------------------------------------------------
// shared GLSL: the rides materials are lit in world space like everything else
// ---------------------------------------------------------------------------

const RIDE_VERT_HEAD = /* glsl */`
varying vec3 vPos;      // rest position: the grain must ride along too
attribute vec4 aBone;   // w = bone: 0 turns with the base joint, 1 with the elbow as well, -1 rigid
attribute float aPart;  // 0 antenna L, 1 antenna R, 2 foreleg L, 3 foreleg R, 4 proboscis, 5 face
uniform vec4 uQ0[4], uQ1[4];  // base and elbow turns, quaternions
uniform vec3 uP0[4], uP1[4];  // the joints they turn about, at rest
uniform vec4 uProb, uProbQ;   // proboscis root and extension, and its turn
vec3 turn(vec4 q, vec3 v){ return v + 2.*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
`;

// Skinning in rig space, then on with the camera.
const RIDE_VERT = /* glsl */`
{
  int pi = int(aPart + 0.5);
  vec3 q = position, m = normal;
  vPos = position;
  if (pi == 4) { q = uProb.xyz + turn(uProbQ, (q - uProb.xyz)*vec3(vec2(min(1., uProb.w*3.)), uProb.w)); m = turn(uProbQ, m); }
  else if (pi < 4 && aBone.w > -0.5) {
    if (aBone.w > 0.5) { q = uP1[pi] + turn(uQ1[pi], q - uP1[pi]); m = turn(uQ1[pi], m); }
    q = uP0[pi] + turn(uQ0[pi], q - uP0[pi]); m = turn(uQ0[pi], m);
  }
  w = modelMatrix * vec4(q, 1.0);
  n = normalize(mat3(modelMatrix) * m);
}
`;

// Chitin: dark, slightly glossy, warm sheen, micro pitting from the noise tex.
const CHIT_FRAG_HEAD = 'varying vec3 vPos;';
const CHIT_FRAG = /* glsl */`
  float pit = tex(vPos * 9.0).b;
  float fine = tex(vPos * 34.0).g;
  s.alb = vC.rgb * (0.82 + 0.36 * pit);
  s.rough = 0.38;
  s.spec = 0.05;
  s.sheen = vec3(0.30, 0.17, 0.06) * 0.55;
  s.trans = 0.10 * smoothstep(0.55, 1.0, vUv.y); // amber translucency at tips
  s.transCol = vec3(1.0, 0.55, 0.22);
  s.coat = 0.12;
  s.n = bump(s.n, vPos, pit * 0.0016 + fine * 0.0006, 0.35);
`;

// Hairs: thin golden strands, strong back-light fuzz.
const HAIR_FRAG = /* glsl */`
  s.alb = vC.rgb;
  s.rough = 0.55;
  s.spec = 0.03;
  s.sheen = vec3(0.85, 0.62, 0.25) * 1.4;
  s.trans = 0.35;
  s.transCol = vec3(1.0, 0.72, 0.30);
`;

// Pollen grain: spiky matte gold, a little self-glow so it reads at 2 mm.
const POLLEN_FRAG = /* glsl */`
  float sp = tex(vUv * 6.0).b;
  s.alb = vC.rgb * (0.75 + 0.5 * sp);
  s.rough = 0.72;
  s.spec = 0.02;
  s.sheen = vec3(0.9, 0.65, 0.15) * 0.5;
  s.emit = vC.rgb * 0.06;
`;

// ---------------------------------------------------------------------------
// small analytic helpers
// ---------------------------------------------------------------------------

// Deterministic 3-component hash in 0..1 (no Math.random anywhere).
function hash3(i, k) {
  let h = (i * 374761393 + k * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  const a = ((h & 1023) / 1023);
  const b = (((h >>> 10) & 1023) / 1023);
  const c = (((h >>> 20) & 1023) / 1023);
  return [a, b, c];
}

// A pile that also keeps, for every vertex, which part it is and the bone that
// carries it: vert()'s last argument is [pivot x, y, z, bone].
class RigGeo extends Geo {
  constructor() {
    super();
    this.pArt = [];
    this.pBone = [];
  }
  vert(p, n, uv, c, bone, ...rest) {
    if (typeof uv === 'number') return super.vert(p, n, uv, c, bone, ...rest);
    if (Array.isArray(bone) && bone.length === 4) {
      this.pBone.push(bone[0], bone[1], bone[2], bone[3]);
      return super.vert(p, n, uv, c);
    }
    return super.vert(p, n, uv, c, bone, ...rest);
  }
}

// A tapered, faintly ringed tube along a polyline, with per-vertex colour and
// aBone (bone pivot + index) so the vertex shader can articulate it.
function tubeAlong(g, pts, r0, r1, opt = {}) {
  const rings = pts.length;
  const radial = opt.radial || 8;
  const bone = opt.bone || 0;          // -1 rigid, 0 base joint, 1 elbow joint
  const piv = opt.piv || [0, 0, 0];
  const part = opt.part || 0;
  const ring = opt.ring || 0;          // groove strength between segments
  const c0 = opt.c0 || CHIT, c1 = opt.c1 || CHIT;
  const bristle = opt.bristle || 0;    // 0..1 chance a ring vertex sprouts a hair
  const bristleLen = opt.bristleLen || 0.006;
  const seedBase = opt.seedBase || 0;
  const bristles = [];
  const start = g.p.length / 3;
  const T = [0, 0, 0], N = [0, 0, 0], B = [0, 0, 0];
  for (let i = 0; i < rings; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(rings - 1, i + 1)];
    T[0] = b[0] - a[0]; T[1] = b[1] - a[1]; T[2] = b[2] - a[2];
    const tl = Math.hypot(T[0], T[1], T[2]) || 1;
    T[0] /= tl; T[1] /= tl; T[2] /= tl;
    // stable frame: pick a reference not parallel to T
    let rx = 0, ry = 1, rz = 0;
    if (Math.abs(T[1]) > 0.9) { rx = 1; ry = 0; }
    N[0] = ry * T[2] - rz * T[1]; N[1] = rz * T[0] - rx * T[2]; N[2] = rx * T[1] - ry * T[0];
    const nl = Math.hypot(N[0], N[1], N[2]) || 1;
    N[0] /= nl; N[1] /= nl; N[2] /= nl;
    B[0] = T[1] * N[2] - T[2] * N[1]; B[1] = T[2] * N[0] - T[0] * N[2]; B[2] = T[0] * N[1] - T[1] * N[0];
    const u = i / (rings - 1);
    let r = lerp(r0, r1, u);
    if (ring > 0) {
      // swollen segment with a fine groove between segments
      const seg = u * ring * 10.0;
      const f = seg - Math.floor(seg);
      r *= 1.0 + 0.10 * Math.sin(f * Math.PI) - 0.16 * smooth(0.86, 1.0, f);
    }
    const cc = [lerp(c0[0], c1[0], u), lerp(c0[1], c1[1], u), lerp(c0[2], c1[2], u)];
    for (let j = 0; j <= radial; j++) {
      const th = (j / radial) * Math.PI * 2;
      const ct = Math.cos(th), st = Math.sin(th);
      const nx = N[0] * ct + B[0] * st, ny = N[1] * ct + B[1] * st, nz = N[2] * ct + B[2] * st;
      const px = p[0] + nx * r, py = p[1] + ny * r, pz = p[2] + nz * r;
      const h = hash3(seedBase + i * 31 + j, 7);
      g.vert([px, py, pz], [nx, ny, nz], [j / radial, u], cc, [piv[0], piv[1], piv[2], bone]);
      g.pArt.push(part);
      // microscopic bristles / pore-plate speckles
      if (bristle > 0 && h[0] < bristle) {
        const bl = bristleLen * (0.6 + 0.8 * h[1]);
        const bend = 0.5;
        bristles.push([[[px, py, pz],
          [px + nx * bl * 0.6 + T[0] * bl * bend * 0.3, py + ny * bl * 0.6 + T[1] * bl * bend * 0.3, pz + nz * bl * 0.6 + T[2] * bl * bend * 0.3],
          [px + nx * bl * 0.8 + T[0] * bl * bend, py + ny * bl * 0.8 + T[1] * bl * bend, pz + nz * bl * 0.8 + T[2] * bl * bend]],
          0.00045, 0.00012, { radial: 3, c0: HAIR_D, c1: HAIR, bone, piv, part, seedBase: seedBase + 900 }]);
      }
    }
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = start + i * (radial + 1) + j;
      const b = a + radial + 1;
      g.quad(a, a + 1, b + 1, b);
    }
  }
  // grown after the skin, whose rings must be numbered without gaps
  for (const b of bristles) tubeAlong(g, ...b);
}

// A single curved hair (3-point tapered tube, 3 sides).
function hair(g, root, dir, len, bend, rad, c0, c1, bone, piv, part, seed) {
  const h = hash3(seed, 3);
  const d = [dir[0], dir[1], dir[2]];
  const dl = Math.hypot(d[0], d[1], d[2]) || 1;
  d[0] /= dl; d[1] /= dl; d[2] /= dl;
  // bend perpendicular to dir
  const bx = h[0] - 0.5, by = h[1] - 0.5, bz = h[2] - 0.5;
  const bd = bx * d[0] + by * d[1] + bz * d[2];
  const px = bx - bd * d[0], py = by - bd * d[1], pz = bz - bd * d[2];
  const pl = Math.hypot(px, py, pz) || 1;
  const mid = [root[0] + d[0] * len * 0.55 + (px / pl) * bend * len,
               root[1] + d[1] * len * 0.55 + (py / pl) * bend * len,
               root[2] + d[2] * len * 0.55 + (pz / pl) * bend * len];
  const tip = [root[0] + d[0] * len + (px / pl) * bend * len * 1.7,
               root[1] + d[1] * len + (py / pl) * bend * len * 1.7,
               root[2] + d[2] * len + (pz / pl) * bend * len * 1.7];
  tubeAlong(g, [root, mid, tip], rad, rad * 0.25, { radial: 3, c0, c1, bone, piv, part, seedBase: seed });
}

// ---------------------------------------------------------------------------
// Antenna: scape + pedicel + 10 flagellum segments, ~6k triangles, ~500 bristles
// ---------------------------------------------------------------------------

/** A place on the skin of a tube: a share of the way along, anywhere round. */
function cling(pts, v, rad, r) {
  const k = v * (pts.length - 1), i = Math.min(Math.floor(k), pts.length - 2), t = k - i, a = pts[i], b = pts[i + 1], q = r() * Math.PI * 2;
  return [lerp(a[0], b[0], t) + Math.cos(q) * rad, lerp(a[1], b[1], t) + Math.sin(q) * rad, lerp(a[2], b[2], t) + 0.3 * Math.sin(q * 2) * rad];
}

function buildAntenna(side) {
  // side = -1 left, +1 right. Rest pose in rig space.
  const s = side;
  const base = [s * 0.050, -0.150, -0.120];
  const elbow = [s * 0.118, -0.066, -0.235];
  const tip = [s * 0.225, 0.050, -0.500];
  const g = new RigGeo();
  const part = side < 0 ? 0 : 1;

  // --- scape: base -> elbow, 12 rings, radius .011 -> .013, amber joint at elbow
  const scape = [];
  for (let i = 0; i < 12; i++) {
    const u = i / 11;
    const e = smooth(0, 1, u);
    scape.push([lerp(base[0], elbow[0], e) + s * 0.012 * Math.sin(u * Math.PI),
                lerp(base[1], elbow[1], e) + 0.010 * Math.sin(u * Math.PI),
                lerp(base[2], elbow[2], e)]);
  }
  tubeAlong(g, scape, 0.0052, 0.0058, { radial: 8, bone: 0, piv: base, part, c0: CHIT_D, c1: AMBER, ring: 0, seedBase: 100 + part });

  // --- pedicel: short amber knuckle just past the elbow
  const ped = [];
  const dir0 = [tip[0] - elbow[0], tip[1] - elbow[1], tip[2] - elbow[2]];
  const dl = Math.hypot(dir0[0], dir0[1], dir0[2]);
  const dn = [dir0[0] / dl, dir0[1] / dl, dir0[2] / dl];
  for (let i = 0; i < 4; i++) {
    const u = i / 3;
    ped.push([elbow[0] + dn[0] * 0.022 * u, elbow[1] + dn[1] * 0.022 * u, elbow[2] + dn[2] * 0.022 * u]);
  }
  tubeAlong(g, ped, 0.0062, 0.0058, { radial: 8, bone: 1, piv: elbow, part, c0: AMBER, c1: CHIT, seedBase: 200 + part });

  // --- flagellum: 10 segments, each a slightly swollen cylinder with a groove,
  //     curving outward, forward, then slightly down at the tip.
  const FSEG = 10;
  const flag = [];
  const NP = 46; // rings along the flagellum
  for (let i = 0; i < NP; i++) {
    const u = i / (NP - 1);
    // curve: leave the elbow along dn, bend outward (+x*side) and up, tip droops
    const bendOut = 0.055 * u * u;
    const bendUp = 0.030 * Math.sin(u * Math.PI * 0.9);
    const droop = -0.020 * smooth(0.7, 1.0, u);
    flag.push([elbow[0] + dn[0] * 0.022 + dn[0] * (0.29 * u) * 0.92 + s * bendOut,
               elbow[1] + dn[1] * 0.022 + dn[1] * (0.29 * u) * 0.92 + bendUp + droop,
               elbow[2] + dn[2] * 0.022 + dn[2] * (0.29 * u) * 0.92 - 0.012 * u * u]);
  }
  // bone index along the flagellum: 1 (elbow joint) for all, but we encode a
  // trailing bend by giving later rings a larger effective pivot shift via a
  // second bone index: use bone 1 for all, the elbow rotation carries them.
  tubeAlong(g, flag, 0.0056, 0.0040, { radial: 8, bone: 1, piv: elbow, part, c0: CHIT, c1: [0.075, 0.034, 0.014], ring: FSEG, seedBase: 300 + part, bristle: 0.55, bristleLen: 0.0075 });

  // pore-plate speckles: tiny pale discs scattered on the flagellum
  for (let k = 0; k < 90; k++) {
    const h = hash3(4000 + k + part * 100, 11);
    const u = 0.1 + 0.9 * h[0];
    const idx = Math.min(NP - 1, Math.floor(u * (NP - 1)));
    const p = flag[idx];
    const th = h[1] * Math.PI * 2;
    const r = lerp(0.0056, 0.0040, u);
    const nx = Math.cos(th), ny = Math.sin(th) * 0.7 + 0.3, nz = Math.sin(th) * 0.7 - 0.3;
    const nl = Math.hypot(nx, ny, nz);
    const px = p[0] + (nx / nl) * r, py = p[1] + (ny / nl) * r, pz = p[2] + (nz / nl) * r;
    // tiny 5-sided disc
    const st = g.p.length / 3;
    g.vert([px, py, pz], [nx / nl, ny / nl, nz / nl], [0.5, 0.5], [0.16, 0.09, 0.04], [elbow[0], elbow[1], elbow[2], 1]);
    g.pArt.push(part);
    for (let j = 0; j <= 5; j++) {
      const a = (j / 5) * Math.PI * 2;
      g.vert([px + Math.cos(a) * 0.0011, py + Math.sin(a) * 0.0011, pz], [nx / nl, ny / nl, nz / nl], [0.5, 0.5], [0.16, 0.09, 0.04], [elbow[0], elbow[1], elbow[2], 1]);
      g.pArt.push(part);
    }
    for (let j = 0; j < 5; j++) g.tri(st, st + 1 + j, st + 2 + j);
  }

  // --- joint membranes: a small amber sphere at base and elbow
  const jt = new Geo();
  jt.ellipsoid(0, 0, 0, 0.0064, 0.0064, 0.0064, 10, 7, [...AMBER, 1]);
  const jm = new THREE.Matrix4().makeTranslation(base[0], base[1], base[2]);
  g.add(jt, jm, null);
  // ellipsoid() does not set pArt; pad it
  const added = jt.p.length / 3;
  for (let i = 0; i < added; i++) { g.pArt.push(part); g.pBone.push(base[0], base[1], base[2], 0); }
  const jt2 = new Geo();
  jt2.ellipsoid(0, 0, 0, 0.0066, 0.0066, 0.0066, 10, 7, [...AMBER, 1]);
  g.add(jt2, new THREE.Matrix4().makeTranslation(elbow[0], elbow[1], elbow[2]), null);
  const added2 = jt2.p.length / 3;
  for (let i = 0; i < added2; i++) { g.pArt.push(part); g.pBone.push(elbow[0], elbow[1], elbow[2], 1); }

  // --- Johnston's organ / arista-like fine hairs at the base of the scape
  for (let k = 0; k < 26; k++) {
    const h = hash3(5000 + k + part * 50, 13);
    const th = h[0] * Math.PI * 2;
    const root = [base[0] + Math.cos(th) * 0.011, base[1] + Math.sin(th) * 0.011, base[2] + (h[1] - 0.5) * 0.02];
    const dir = [Math.cos(th) * 0.8 + s * 0.3, Math.sin(th) * 0.8 + 0.4, -0.5];
    hair(g, root, dir, 0.010 + 0.008 * h[2], 0.5, 0.0005, HAIR_D, HAIR, 0, base, part, 5000 + k + part * 50);
  }

  return { scape, flag,  geo: g, base, elbow, tip, part, side };
}

// ---------------------------------------------------------------------------
// Foreleg: femur - tibia - basitarsus - tarsus + claws, ~5k triangles, ~400 hairs
// ---------------------------------------------------------------------------

function buildForeleg(side) {
  const s = side;
  const g = new RigGeo();
  const part = side < 0 ? 2 : 3;
  // Rest pose: coxa just below the frame edge, leg reaching forward-down.
  const coxa = [s * 0.10, -0.20, -0.16];
  const femurEnd = [s * 0.165, -0.255, -0.30];
  const tibiaEnd = [s * 0.195, -0.295, -0.40];
  const basiEnd = [s * 0.205, -0.305, -0.445];
  const tarsusEnd = [s * 0.20, -0.30, -0.475];

  const seg = (a, b, r0, r1, n, c0, c1, bone, piv, ring) => {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      pts.push([lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)]);
    }
    tubeAlong(g, pts, r0, r1, { radial: 7, bone, piv, part, c0, c1, ring, seedBase: 600 + part * 40 + bone * 7, bristle: 0.5, bristleLen: 0.006 });
  };

  // femur (thick, hairy)
  seg(coxa, femurEnd, 0.016, 0.012, 8, CHIT_D, CHIT, 0, coxa, 0);
  // tibia (slender, long)
  seg(femurEnd, tibiaEnd, 0.011, 0.008, 9, CHIT, CHIT, 0, coxa, 0);
  // basitarsus (flattened, pollen basket)
  seg(tibiaEnd, basiEnd, 0.010, 0.009, 5, CHIT, AMBER, 0, coxa, 0);
  // tarsus: 5 small segments
  const tdir = [tarsusEnd[0] - basiEnd[0], tarsusEnd[1] - basiEnd[1], tarsusEnd[2] - basiEnd[2]];
  for (let i = 0; i < 5; i++) {
    const u0 = i / 5, u1 = (i + 1) / 5;
    const a = [basiEnd[0] + tdir[0] * u0, basiEnd[1] + tdir[1] * u0, basiEnd[2] + tdir[2] * u0];
    const b = [basiEnd[0] + tdir[0] * u1, basiEnd[1] + tdir[1] * u1, basiEnd[2] + tdir[2] * u1];
    seg(a, b, 0.0085 - i * 0.0009, 0.0085 - (i + 1) * 0.0009, 3, AMBER, CHIT_D, 0, coxa, 1);
  }
  // claws: two curved hooks
  for (let c = 0; c < 2; c++) {
    const off = (c - 0.5) * 0.006;
    const root = [tarsusEnd[0] + off, tarsusEnd[1], tarsusEnd[2]];
    const pts = [root,
      [root[0] + s * 0.004, root[1] - 0.006, root[2] - 0.010],
      [root[0] + s * 0.002, root[1] - 0.014, root[2] - 0.016],
      [root[0] - s * 0.002, root[1] - 0.018, root[2] - 0.014]];
    tubeAlong(g, pts, 0.0028, 0.0006, { radial: 5, bone: 0, piv: coxa, part, c0: CHIT_D, c1: [0.01, 0.006, 0.004], seedBase: 700 + c + part * 3 });
  }
  // dense hairs over the whole leg
  for (let k = 0; k < 400; k++) {
    const h = hash3(8000 + k + part * 200, 17);
    // pick a segment by u
    const u = h[0];
    let a, b, r;
    if (u < 0.3) { a = coxa; b = femurEnd; r = lerp(0.016, 0.012, u / 0.3); }
    else if (u < 0.62) { const v = (u - 0.3) / 0.32; a = femurEnd; b = tibiaEnd; r = lerp(0.011, 0.008, v); }
    else if (u < 0.78) { const v = (u - 0.62) / 0.16; a = tibiaEnd; b = basiEnd; r = lerp(0.010, 0.009, v); }
    else { const v = (u - 0.78) / 0.22; a = basiEnd; b = tarsusEnd; r = 0.008; }
    const th = h[1] * Math.PI * 2;
    const root = [lerp(a[0], b[0], h[2]) + Math.cos(th) * r, lerp(a[1], b[1], h[2]) + Math.sin(th) * r, lerp(a[2], b[2], h[2])];
    const dir = [Math.cos(th), Math.sin(th) * 0.8 - 0.2, -0.3];
    hair(g, root, dir, 0.008 + 0.010 * h[1], 0.6, 0.00045, HAIR_D, HAIR, 0, coxa, part, 8000 + k + part * 200);
  }
  // joint membranes
  const joints = [femurEnd, tibiaEnd, basiEnd];
  for (let j = 0; j < joints.length; j++) {
    const jg = new Geo();
    jg.ellipsoid(0, 0, 0, 0.012, 0.012, 0.012, 8, 6, AMBER);
    g.add(jg, new THREE.Matrix4().makeTranslation(joints[j][0], joints[j][1], joints[j][2]), null);
    const ad = jg.p.length / 3;
    for (let i = 0; i < ad; i++) { g.pArt.push(part); g.pBone.push(coxa[0], coxa[1], coxa[2], 0); }
  }
  return { geo: g, coxa, part, side };
}

// ---------------------------------------------------------------------------
// Proboscis: galea blades + ringed glossa with spoon tip
// ---------------------------------------------------------------------------

function buildProboscis() {
  const g = new RigGeo();
  const part = 4;
  const root = [0, -0.16, -0.12]; // pivot just below the frame
  // rest pose: folded, pointing forward/down; the shader scales it out along
  // the root->tip axis when it unfolds.
  const tip = [0, -0.20, -0.46];
  // two galea blades (the outer food canal)
  for (let s = -1; s <= 1; s += 2) {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const u = i / 9;
      pts.push([s * 0.010 * (1 - u * 0.5), lerp(root[1], tip[1], u), lerp(root[2], tip[2], u)]);
    }
    tubeAlong(g, pts, 0.008, 0.004, { radial: 6, bone: -1, piv: root, part, c0: GALEA, c1: GLOSSA, seedBase: 900 + s });
  }
  // glossa: the tongue, ringed and hairy, with a spoon tip
  const gl = [];
  for (let i = 0; i < 16; i++) {
    const u = i / 15;
    gl.push([0, lerp(root[1] - 0.004, tip[1] - 0.004, u), lerp(root[2], tip[2], u)]);
  }
  tubeAlong(g, gl, 0.0175, 0.006, { radial: 8, bone: -1, piv: root, part, c0: GLOSSA, c1: [0.16, 0.06, 0.03], ring: 14, seedBase: 950, bristle: 0.4, bristleLen: 0.004 });
  // spoon tip: a small flattened ellipsoid
  const sp = new Geo();
  sp.ellipsoid(0, 0, 0, 0.010, 0.004, 0.014, 10, 7, [0.18, 0.07, 0.035]);
  g.add(sp, new THREE.Matrix4().makeTranslation(tip[0], tip[1] - 0.004, tip[2] - 0.004), null);
  const ad = sp.p.length / 3;
  for (let i = 0; i < ad; i++) { g.pArt.push(part); g.pBone.push(root[0], root[1], root[2], -1); }
  return { geo: g, root, tip, part };
}

// ---------------------------------------------------------------------------
// Facial hairs: a fringe along the lower frame edge corners
// ---------------------------------------------------------------------------

function buildFaceHairs() {
  const g = new RigGeo();
  const part = 5; // rigid, no bone
  const N = 160;
  for (let k = 0; k < N; k++) {
    const h = hash3(10000 + k, 19);
    // root below/outside the frame at distance .08-.14, more toward corners
    const corner = Math.pow(h[0], 0.6); // 0 centre .. 1 corner
    const sx = (h[1] < 0.5 ? -1 : 1);
    const x = sx * lerp(0.10, 0.42, corner);
    const y = -0.16 - 0.10 * h[2];
    const z = -lerp(0.08, 0.14, h[0]);
    const root = [x, y, z];
    // reach just into the picture: up and inward, at most 6% of frame height
    const dir = [-sx * 0.35, 1.0, -0.25];
    const len = lerp(0.02, 0.055, corner) * (0.7 + 0.6 * h[1]);
    hair(g, root, dir, len, 0.7, 0.0006, HAIR_D, HAIR, -1, [0, 0, 0], part, 10000 + k);
  }
  return { geo: g, part };
}

// ---------------------------------------------------------------------------
// Pollen grains: spiky little spheres, instanced, rooted on rig surfaces
// ---------------------------------------------------------------------------

function buildPollenGeo() {
  // one spiky grain, ~60 triangles, radius 1 (scaled per instance)
  const g = new RigGeo();
  const seg = 8, rings = 5;
  const st = 0;
  for (let i = 0; i <= rings; i++) {
    const v = i / rings;
    const phi = v * Math.PI;
    for (let j = 0; j <= seg; j++) {
      const u = j / seg;
      const th = u * Math.PI * 2;
      const spike = 1.0 + 0.35 * Math.pow(Math.abs(Math.sin(th * 3) * Math.sin(phi * 3)), 2);
      const nx = Math.sin(phi) * Math.cos(th), ny = Math.cos(phi), nz = Math.sin(phi) * Math.sin(th);
      g.vert([nx * spike, ny * spike, nz * spike], [nx, ny, nz], [u, v], POLLEN);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
    const a = st + i * (seg + 1) + j, b = a + seg + 1;
    g.quad(a, a + 1, b + 1, b);
  }
  return g.build();
}

// ---------------------------------------------------------------------------
// Wing-tip shimmer: two faint blended planes at the far edges
// ---------------------------------------------------------------------------

function buildWingShimmer() {
  const g = new RigGeo();
  // a soft elongated quad, uv.y across the wing
  const w = 0.16, h = 0.30, face = [0, 0, 1], c = [1, 1, 1, 1];
  g.quad(g.vert([-w, -h, 0], face, [0, 0], c), g.vert([w, -h, 0], face, [1, 0], c), g.vert([w * 0.7, h, 0], face, [1, 1], c), g.vert([-w * 0.7, h, 0], face, [0, 1], c));
  const geo = g.build();
  const mat = lit({
    blend: true, rides: true, side: THREE.DoubleSide,
    uniforms: { uFlick: { value: 0 } },
    fragHead: 'uniform float uFlick;',
    frag: `
      vec2 q = vUv*2. - 1.;
      s.alb = vec3(.5, .42, .3); s.rough = .2; s.trans = .8;
      s.a = uFlick * smoothstep(1., 0., length(q));
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 50;
  return mesh;
}

// ---------------------------------------------------------------------------
// buildRig
// ---------------------------------------------------------------------------

const _reach = new THREE.Vector3(), _root = new THREE.Vector3(), _fold = new THREE.Vector3(), _rest = new THREE.Vector3();

export async function buildRig(ctx) {
  const group = new THREE.Group();
  group.name = 'rig';
  const over = new THREE.Group();
  over.name = 'rig-over';

  // --- materials (rides:true so motion blur ignores our own body)
  const chitinMat = lit({
    rides: true, side: THREE.DoubleSide,
    vertHead: RIDE_VERT_HEAD, vert: RIDE_VERT,
    fragHead: CHIT_FRAG_HEAD, frag: CHIT_FRAG, cutHead: '', cut: '',
  });
  const hairMat = lit({
    rides: true, side: THREE.DoubleSide,
    vertHead: RIDE_VERT_HEAD, vert: RIDE_VERT,
    fragHead: '', frag: HAIR_FRAG, cutHead: '', cut: '',
  });
  const pollenMat = lit({
    rides: true, side: THREE.DoubleSide,
    vertHead: '', vert: '',
    fragHead: '', frag: POLLEN_FRAG, cutHead: '', cut: '',
  });

  // --- shared bone uniforms
  const four = (f) => ({ value: [f(), f(), f(), f()] });
  const boneU = {
    uQ0: four(() => new THREE.Quaternion()), uQ1: four(() => new THREE.Quaternion()),
    uP0: four(() => new THREE.Vector3()), uP1: four(() => new THREE.Vector3()),
    uProb: { value: new THREE.Vector4() }, uProbQ: { value: new THREE.Quaternion() },
  };
  for (const mat of [chitinMat, hairMat]) for (const m of [mat, mat.userData.depth]) Object.assign(m.uniforms, boneU);

  // --- build parts
  const antL = buildAntenna(-1);
  const antR = buildAntenna(1);
  const legL = buildForeleg(-1);
  const legR = buildForeleg(1);
  const prob = buildProboscis();
  const face = buildFaceHairs();

  // attach pArt / pBone to every geometry that lacks them (Geo.add copies raw
  // arrays, so the joint spheres already carry them; the tube helper sets them)
  function finalize(g) {
    const n = g.p.length / 3;
    if (!g.pArt) g.pArt = new Array(n).fill(0);
    if (!g.pBone) {
      g.pBone = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) { g.pBone[i * 4 + 3] = -1; }
    }
    // if pBone is shorter than n (Geo.add appended raw verts), pad
    if (g.pBone.length < n * 4) {
      const nb = new Float32Array(n * 4);
      nb.set(g.pBone);
      for (let i = g.pBone.length / 4; i < n; i++) nb[i * 4 + 3] = -1;
      g.pBone = nb;
    }
    if (g.pArt.length < n) {
      const na = new Array(n).fill(0);
      for (let i = 0; i < g.pArt.length; i++) na[i] = g.pArt[i];
      g.pArt = na;
    }
    const geo = g.build();
    geo.setAttribute('aBone', new THREE.BufferAttribute(new Float32Array(g.pBone), 4));
    geo.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(g.pArt), 1));
    return geo;
  }

  const parts = [
    { p: antL, mat: chitinMat, hair: true },
    { p: antR, mat: chitinMat, hair: true },
    { p: legL, mat: chitinMat, hair: true },
    { p: legR, mat: chitinMat, hair: true },
    { p: prob, mat: chitinMat, hair: false },
    { p: face, mat: hairMat, hair: false },
  ];
  const meshes = [];
  for (const it of parts) {
    const geo = finalize(it.p.geo);
    const mesh = new THREE.Mesh(geo, it.mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    group.add(mesh);
    meshes.push(mesh);
  }

  // --- pollen grains: instanced, rooted on antennae / hairs / forelegs
  const pollenGeo = buildPollenGeo();
  // add bone attributes to the grain geometry (per-instance bone comes from
  // instanceMatrix; we instead store the bone in aInst and rotate on CPU)
  const NG = 900;
  const pollen = new THREE.InstancedMesh(pollenGeo, pollenMat, NG);
  pollen.frustumCulled = false;
  pollen.renderOrder = 11;
  pollen.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // per-instance: root (rig rest space), bone pivot, bone index, part, size, appear time
  const grains = [];
  {
    const r = (() => { let s = 12345; return () => { s = (s * 1664525 + 1013904223) | 0; return ((s >>> 8) & 0xffffff) / 0xffffff; }; })();
    for (let i = 0; i < NG; i++) {
      const pick = r();
      let part, root, piv, bone, size;
      if (pick < 0.42) {
        // on an antenna
        const side = r() < 0.5 ? -1 : 1;
        part = side < 0 ? 0 : 1;
        const u = r();
        const A = side < 0 ? antL : antR;
        // sample along scape/flagellum
        if (u < 0.3) {
          const v = u / 0.3;
          root = cling(A.scape, v, 0.0058, r);
          piv = A.base; bone = 0;
        } else {
          const v = (u - 0.3) / 0.7;
          root = cling(A.flag, v, 0.0054 - 0.0014 * v, r);
          piv = A.elbow; bone = 1;
        }
        size = 0.0016 + 0.0014 * r();
      } else if (pick < 0.72) {
        // on a foreleg
        const side = r() < 0.5 ? -1 : 1;
        part = side < 0 ? 2 : 3;
        const L = side < 0 ? legL : legR;
        const u = r();
        const a = L.coxa, b = [side * 0.20, -0.30, -0.475];
        root = [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
        piv = L.coxa; bone = 0;
        size = 0.0016 + 0.0014 * r();
      } else {
        // on the facial hairs (rigid)
        part = 5;
        const sx = r() < 0.5 ? -1 : 1;
        root = [sx * (0.10 + 0.30 * r()), -0.16 - 0.08 * r(), -0.08 - 0.06 * r()];
        piv = [0, 0, 0]; bone = -1;
        size = 0.0014 + 0.0012 * r();
      }
      // appear time: grows from 0 at 22.0 to all at 25.5
      const appear = 22.0 + 3.5 * r();
      grains.push({ root, piv, bone, part, size, appear, rot: r() * Math.PI * 2 });
    }
  }
  group.add(pollen);

  // --- wing-tip shimmer
  const wingL = buildWingShimmer();
  const wingR = buildWingShimmer();
  wingL.position.set(-0.42, -0.05, -0.30);
  wingR.position.set(0.42, -0.05, -0.30);
  wingL.rotation.z = 0.5; wingR.rotation.z = -0.5;
  over.add(wingL); over.add(wingR);

  // --- state cached per frame
  const state = {
    t: -1,
    ant: [{ base: 0, elbow: 0, ax: [0, 0, 0], ex: [0, 0, 0] }, { base: 0, elbow: 0, ax: [0, 0, 0], ex: [0, 0, 0] }],
    leg: [{ ang: 0, ax: [0, 0, 0] }, { ang: 0, ax: [0, 0, 0] }],
    prob: 0,
  };

  // -------------------------------------------------------------------------
  // animation curves (all pure functions of t)
  // -------------------------------------------------------------------------

  function antAngles(t, side, view) {
    const s = side;
    const fly = view.fly;
    const speed = view.speed || 0;
    // base searching rhythm: each antenna on its own rhythm
    const ph = side < 0 ? 0.0 : 1.7;
    let baseY = 0.10 * Math.sin(t * 1.3 + ph) + 0.05 * Math.sin(t * 2.7 + ph * 2.0);
    let baseX = 0.06 * Math.sin(t * 0.9 + ph + 1.0);
    let elbow = 0.12 * Math.sin(t * 1.7 + ph + 0.6) + 0.05 * Math.sin(t * 3.1 + ph);
    // trailing bend increasing along the flagellum is baked into the rest curve;
    // the elbow joint adds a travelling wave:
    elbow += 0.04 * Math.sin(t * 2.2 + ph - 0.8);

    // fast flight: swept back/outward, tremble with airspeed and wingbeat
    const sweep = smooth(0.35, 0.85, fly);
    baseY += sweep * (0.10 + 0.10 * Math.sin(t * 0.7 + ph));
    baseX += sweep * 0.15;
    elbow += sweep * 0.12;
    const trem = sweep * clamp(speed / 60, 0, 1) * 0.05;
    baseY += trem * Math.sin(t * 47 + ph);
    elbow += trem * 0.7 * Math.sin(t * 53 + ph + 1.0);
    // wingbeat tremble
    const wb = view.wing || { phase: 0, power: 0 };
    const wv = wb.power * 0.012;
    baseY += wv * Math.sin(wb.phase * 2.0 + ph);
    elbow += wv * 0.6 * Math.sin(wb.phase * 2.0 + ph + 0.9);

    // crawling: tap down toward the ground alternately
    const crawl = 1.0 - smooth(0.1, 0.4, fly);
    if (crawl > 0) {
      const tap = Math.max(0, Math.sin(t * 3.4 + ph));
      baseX -= crawl * 0.22 * tap;
      elbow -= crawl * 0.10 * tap;
    }

    // at the flower: probe the florets (21.6-25.2)
    const probe = pulse(21.4, 22.0, 25.0, 25.6, t);
    if (probe > 0) {
      const pr = 0.5 + 0.5 * Math.sin(t * 5.0 + ph);
      baseX -= probe * 0.30 * pr;
      elbow -= probe * 0.25 * pr;
      baseY += probe * 0.10;
    }

    // the kiss (41.4-43): fence quickly with the partner's
    const kiss = pulse(41.3, 41.5, 42.9, 43.1, t);
    if (kiss > 0) {
      baseY += kiss * 0.30 * Math.sin(t * 14 + ph);
      elbow += kiss * 0.35 * Math.sin(t * 17 + ph + 0.7);
      baseX += kiss * 0.15 * Math.sin(t * 11 + ph);
    }

    // stiffen forward before landings (20.9-21.6, 36.8-37.4)
    const stiff = Math.max(pulse(20.8, 21.0, 21.5, 21.7, t), pulse(36.7, 36.9, 37.3, 37.5, t));
    if (stiff > 0) {
      baseY = lerp(baseY, 0.05, stiff);
      baseX = lerp(baseX, -0.10, stiff);
      elbow = lerp(elbow, -0.05, stiff);
    }

    // grooming (25.05-25.6): both legs wipe the antennae; antennae hold still
    const groom = pulse(25.0, 25.1, 25.5, 25.7, t);
    if (groom > 0) {
      baseY = lerp(baseY, 0.15, groom);
      baseX = lerp(baseX, -0.20, groom);
      elbow = lerp(elbow, 0.10, groom);
    }

    // axes: base joint rotates about a mostly-vertical axis (yaw) plus a
    // forward pitch; we use a single axis tilted between y and z.
    const ax = [0.25, 1.0, 0.15];
    const ex = [0.15, 0.35, 1.0];
    return { base: baseY, basePitch: baseX, elbow, ax, ex };
  }

  function legAngles(t, side, view) {
    const s = side;
    const fly = view.fly;
    const ph = side < 0 ? 0.0 : Math.PI;
    // crawling gait: alternately reach forward and draw back
    const crawl = 1.0 - smooth(0.1, 0.4, fly);
    let ang = 0, pitch = 0;
    if (crawl > 0) {
      const g = Math.sin(t * 3.4 + ph);
      // reach forward when g>0, draw back when g<0
      ang = crawl * 0.35 * g;
      pitch = crawl * 0.25 * Math.max(0, g);
    }
    // in flight: hang out of sight (rotate down/back)
    const hang = smooth(0.3, 0.7, fly);
    ang = lerp(ang, -0.5, hang);
    pitch = lerp(pitch, -0.3, hang);
    // landings: stretch forward (20.9-21.6, 36.8-37.4)
    const land = Math.max(pulse(20.8, 21.0, 21.5, 21.7, t), pulse(36.7, 36.9, 37.3, 37.5, t));
    ang = lerp(ang, 0.55, land);
    pitch = lerp(pitch, 0.35, land);
    // grooming (25.05-25.6): both legs come up and wipe over the antennae
    const groom = pulse(25.0, 25.1, 25.5, 25.7, t);
    if (groom > 0) {
      // wipe from base to tip: a quick up-and-over
      const w = (t - 25.05) / 0.55; // 0..1
      const up = Math.sin(clamp(w, 0, 1) * Math.PI);
      ang = lerp(ang, 1.15 * up - 0.2, groom);
      pitch = lerp(pitch, 0.9 * up, groom);
    }
    return { ang, pitch, ax: [0.2, 1.0, 0.2] };
  }

  function proboscisExt(t) {
    // SIP0-.35 .. SIP1+.2 (nectar) and KISS0-.15 .. KISS1+.15
    const sip = pulse(CUES.SIP0 - 0.35, CUES.SIP0, CUES.SIP1, CUES.SIP1 + 0.2, t);
    const kiss = pulse(CUES.KISS0 - 0.15, CUES.KISS0, CUES.KISS1, CUES.KISS1 + 0.15, t);
    return Math.max(sip, kiss);
  }

  // -------------------------------------------------------------------------
  // per-frame update
  // -------------------------------------------------------------------------

  function update(t, camera, view) {
    if (t === state.t) return;
    state.t = t;

    // --- antennae
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const a = antAngles(t, side, view);
      state.ant[i].base = a.base;
      state.ant[i].elbow = a.elbow;
      state.ant[i].ax = a.ax;
      state.ant[i].ex = a.ex;
      state.ant[i].pitch = a.basePitch;
    }
    // --- forelegs
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const l = legAngles(t, side, view);
      state.leg[i].ang = l.ang;
      state.leg[i].pitch = l.pitch;
      state.leg[i].ax = l.ax;
    }
    // --- proboscis
    state.prob = proboscisExt(t);

    // --- write bone uniforms. Yaw is positive outwards, pitch positive up.
    [antL, antR].forEach((a, i) => {
      const st = state.ant[i], s = a.side;
      boneU.uP0.value[i].fromArray(a.base);
      boneU.uP1.value[i].fromArray(a.elbow);
      boneU.uQ0.value[i].setFromEuler(_eu.set(st.pitch, -s * st.base, 0, 'YXZ'));
      boneU.uQ1.value[i].setFromEuler(_eu.set(st.elbow * 0.45, -s * st.elbow * 0.8, 0, 'YXZ'));
    });
    // forelegs: a single joint at the coxa
    [legL, legR].forEach((l, i) => {
      const st = state.leg[i];
      boneU.uP0.value[2 + i].fromArray(l.coxa);
      boneU.uQ0.value[2 + i].setFromEuler(_eu.set(st.ang + st.pitch * 0.4, -l.side * 0.12 * st.ang, 0, 'YXZ'));
    });
    // proboscis: swings down out of its fold and reaches for what she tastes,
    // lapping at 5 Hz while she drinks
    const target = t < 33 ? TASTE.nectar : TASTE.mouth, ext = state.prob;
    if (target.lengthSq() > 0) _reach.copy(target).applyMatrix4(camera.matrixWorldInverse); else _reach.set(0, -0.12, -0.45);
    _reach.sub(_root.fromArray(prob.root));
    if (_reach.length() > 0.62) _reach.setLength(0.62);
    _fold.set(0, -0.30, -0.10);
    _reach.multiplyScalar(1 + 0.055 * Math.sin(t * Math.PI * 10) * smooth(0.9, 1, ext)).lerp(_fold, 1 - smooth(0, 1, ext));
    const reach = _reach.length() / 0.342 * smooth(0, 0.35, ext);
    boneU.uProb.value.set(...prob.root, reach);
    boneU.uProbQ.value.setFromUnitVectors(_rest.set(0, prob.tip[1] - prob.root[1], (prob.tip[2] - prob.root[2]) * Math.max(reach, 0.01)).normalize(), _reach.normalize());

    // --- pollen grains: place each instance in rig space, then the mesh rides
    //     with the camera. Grains on articulated parts follow the same bone
    //     rotation as the surface they sit on.
    const m = _m;
    for (let i = 0; i < NG; i++) {
      const gr = grains[i];
      const vis = smooth(gr.appear, gr.appear + 0.4, t);
      if (vis <= 0.001) {
        m.makeScale(0, 0, 0);
        pollen.setMatrixAt(i, m);
        continue;
      }
      // groom removes half the grains on the antennae
      let keep = 1;
      if (gr.part === 0 || gr.part === 1) {
        const groom = smooth(25.1, 25.6, t);
        // deterministic: grains with hash < 0.5 disappear
        const h = hash3(i, 23)[0];
        if (h < 0.5) keep = 1 - groom;
      }
      const sc = gr.size * vis * keep;
      if (sc <= 1e-6) {
        m.makeScale(0, 0, 0);
        pollen.setMatrixAt(i, m);
        continue;
      }
      // rotate the root by the bone
      _p.set(gr.root[0], gr.root[1], gr.root[2]);
      if (gr.bone >= 0) {
        const pi = gr.part, U4 = boneU;
        if (gr.bone > 0.5) _p.sub(U4.uP1.value[pi]).applyQuaternion(U4.uQ1.value[pi]).add(U4.uP1.value[pi]);
        _p.sub(U4.uP0.value[pi]).applyQuaternion(U4.uQ0.value[pi]).add(U4.uP0.value[pi]);
      }
      // random orientation
      _q.setFromEuler(_eu.set(gr.rot, gr.rot * 1.7, gr.rot * 0.6, 'XYZ'));
      _s.set(sc, sc, sc);
      m.compose(_p, _q, _s);
      pollen.setMatrixAt(i, m);
    }
    pollen.instanceMatrix.needsUpdate = true;

    // --- wing-tip shimmer: faint, pulsing with wing phase, only in flight
    const wb = view.wing || { phase: 0, power: 0 };
    const fly = view.fly;
    const shimmer = wb.power * smooth(0.4, 0.8, fly) * 0.05;
    const pulseW = 0.5 + 0.5 * Math.sin(wb.phase);
    wingL.material.uniforms.uFlick.value = shimmer * pulseW;
    wingR.material.uniforms.uFlick.value = shimmer * (0.5 + 0.5 * Math.sin(wb.phase + Math.PI));
    // blur the shimmer with airspeed: stretch along z
    const stretch = 1 + clamp((view.speed || 0) / 60, 0, 1) * 1.5;
    wingL.scale.set(1, stretch, 1);
    wingR.scale.set(1, stretch, 1);
  }

  // -------------------------------------------------------------------------
  // cull: nothing to cull (everything rides with the camera), but we keep the
  // hook so the framework calls it uniformly.
  // -------------------------------------------------------------------------
  function cull(camera) {}

  return { group, over, update, cull };
}
