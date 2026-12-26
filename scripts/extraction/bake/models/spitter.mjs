// Spitter: bloated, pus-filled mutant in a ruined hospital gown.
// Offline baker module. Metres, Y up, +Z front, left = +X. Bind pose = A-pose.
//
// PERFORMANCE NOTE (the 70 s brute): every distance field here is BOUNDED.
// unionShape() below derives a tight centre/radius from its members' AABBs and
// never returns R = Infinity. An unbounded fn() in a wrap region disables the
// mesher's bounding-sphere skip for that op, so the region (and its noise) is
// re-evaluated at every sample of the whole part -- that is what blew up the
// brute. The gown region also early-outs on y and on radial distance before it
// touches any noise.
import { Sculpt } from '../sculpt.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import {
  TAU, clamp, lerp, smin, smax,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube,
  fn, noise3, fbm3, ridge3, cell3,
} from '../sdf.mjs';
import {
  buildBody, buildHead, buildHand, buildBoot,
  paintSkin, skelMap,
} from './_human.mjs';

// ---------------------------------------------------------------------------
// deterministic local RNG (never Math.random)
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
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vnorm(a) { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function vlerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function vcross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

// Bounded smooth union. c/R come from the members' AABBs, so the result is a
// valid pruning bound (R is finite unless a member is itself unbounded).
function unionShape(shapes, k) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    const bb = s.bb || (s.R !== Infinity
      ? [s.c[0] - s.R, s.c[1] - s.R, s.c[2] - s.R, s.c[0] + s.R, s.c[1] + s.R, s.c[2] + s.R]
      : null);
    if (bb) {
      if (bb[0] < mnx) mnx = bb[0]; if (bb[1] < mny) mny = bb[1]; if (bb[2] < mnz) mnz = bb[2];
      if (bb[3] > mxx) mxx = bb[3]; if (bb[4] > mxy) mxy = bb[4]; if (bb[5] > mxz) mxz = bb[5];
    }
  }
  if (!isFinite(mnx)) { mnx = mny = mnz = -1; mxx = mxy = mxz = 1; }
  const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
  let R = 0;
  for (let i = 0; i < 8; i++) {
    const x = (i & 1) ? mxx : mnx, y = (i & 2) ? mxy : mny, z = (i & 4) ? mxz : mnz;
    const d = Math.hypot(x - c[0], y - c[1], z - c[2]);
    if (d > R) R = d;
  }
  return fn(function (x, y, z) {
    let d = Infinity;
    for (let i = 0; i < shapes.length; i++) d = smin(d, shapes[i].dist(x, y, z), k);
    return d;
  }, c, R);
}

// Pustules scattered over an ellipsoid surface, half embedded so they read as
// blisters under the skin rather than balls glued on top.
function pustulesOn(part, c, rad, n, seed, bone, glowChance) {
  const rng = rngFrom(seed);
  const gc = glowChance === undefined ? 0.4 : glowChance;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, b = Math.acos(2 * rng() - 1);
    const dx = Math.sin(b) * Math.cos(a), dy = Math.cos(b), dz = Math.sin(b) * Math.sin(a);
    const x = c[0] + dx * rad[0] * 0.97;
    const y = c[1] + dy * rad[1] * 0.97;
    const z = c[2] + dz * rad[2] * 0.97;
    const r = 0.005 + rng() * 0.010;
    const glow = rng() < gc;
    part.add(sphere(r).at(x, y, z), {
      k: 0.004,
      mat: glow ? 20 : 19,
      color: glow ? [0.110, 0.260, 0.040] : [0.310, 0.280, 0.095],
      rough: glow ? 0.20 : 0.15,
      emit: glow ? (0.7 + rng() * 0.5) * 0.30 : 0.08,
      bone,
    });
  }
}

// Split skin: a flesh wound, an acid-burned emissive rim, and hanging strands.
// The ring lies in the local XY plane at the wound centre, i.e. on the rim of
// the subtracted ellipsoid where it meets the (front-facing) body surface.
function splitSkin(part, c, r, bone, seed) {
  const rng = rngFrom(seed);
  const rx = r * (0.80 + rng() * 0.40);
  const ry = r * (0.60 + rng() * 0.50);
  const rz = r * (0.45 + rng() * 0.30);
  part.sub(ellipsoid(rx, ry, rz).rot(0, rng() * TAU, 0).at(c[0], c[1], c[2]),
    { k: 0.008, mat: 2, color: [0.075, 0.010, 0.010], rough: 0.45, bone });
  const ring = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    ring.push([
      c[0] + Math.cos(a) * rx * 1.02,
      c[1] + Math.sin(a) * ry * 1.02,
      c[2] - 0.004 + (rng() - 0.5) * 0.004,
    ]);
  }
  part.add(tube(ring, 0.004, 0.004),
    { k: 0.004, mat: 20, color: [0.110, 0.260, 0.040], rough: 0.30, emit: 0.105, bone });
  for (let i = 0; i < 3; i++) {
    const a = rng() * TAU;
    const p0 = [c[0] + Math.cos(a) * rx * 0.5, c[1] + Math.sin(a) * ry * 0.5, c[2] - rz * 0.3];
    const p1 = [p0[0] + (rng() - 0.5) * 0.02, p0[1] - 0.012 - rng() * 0.022, p0[2] + rz * 0.55];
    part.add(capsule(p0, p1, 0.004),
      { k: 0.003, mat: 2, color: [0.170, 0.012, 0.012], rough: 0.35, bone });
  }
  // acid running down from the wound
  for (let i = 0; i < 2; i++) {
    const x = c[0] + (rng() - 0.5) * rx * 1.2;
    const y0 = c[1] - ry * 0.6;
    part.groove(capsule([x, y0, c[2] + 0.002], [x + (rng() - 0.5) * 0.01, y0 - 0.05 - rng() * 0.05, c[2] + 0.002], 0.003),
      { width: 0.005, depth: 0.003, k: 0.003, mat: 20, color: [0.110, 0.260, 0.040], rough: 0.25, emit: 0.075, bone });
  }
}

// wet sheen + ground-in dirt
// wet sheen + ground-in dirt + the violet-brown bruising that pools in the
// folds.  Everything here works in LINEAR space.
function wetPaint(o) {
  const amount = o.amount === undefined ? 1 : o.amount;
  const bruise = [0.075, 0.052, 0.088];   // violet-brown, linear
  const dirt = [0.045, 0.038, 0.028];     // ground-in grime, linear
  return function (x, y, z, v) {
    if (v == null) return;
    if (v.rough !== undefined) v.rough = clamp(v.rough - 0.10 * amount, 0.04, 1);
    if (v.mat === 0 || v.mat === 1 || v.mat === 2) {
      const ao = v.ao === undefined ? 1 : v.ao;
      const curv = v.curv === undefined ? 0 : v.curv;
      // broad mottling, then a second octave so the patches have ragged edges
      let n = fbm3(x * 11, y * 11, z * 11, 3) * 0.5 + 0.5;
      n = n * 0.72 + (fbm3(x * 34, y * 34, z * 34, 2) * 0.5 + 0.5) * 0.28;
      // creases and occluded pockets go dark violet-brown
      const fold = clamp((1 - ao) * 1.5 + Math.max(0, -curv) * 2.2, 0, 1);
      let t = clamp((n - 0.50) * 2.4, 0, 1) * 0.55 + fold * 0.55;
      t = clamp(t * amount, 0, 0.85);
      let r = lerp(v.r, bruise[0], t), g = lerp(v.g, bruise[1], t), b = lerp(v.b, bruise[2], t);
      // grime creeps up from the feet
      const d = clamp((0.45 - y) * 0.9, 0, 1) * (fbm3(x * 18, y * 18, z * 18, 3) * 0.5 + 0.5);
      r = lerp(r, dirt[0], d * 0.45); g = lerp(g, dirt[1], d * 0.45); b = lerp(b, dirt[2], d * 0.45);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    }
  };
}

// bile / blood stains on the gown
function gownStain() {
  return function (x, y, z, v) {
    if (v == null || v.mat !== 21) return;
    const n = fbm3(x * 9, y * 9, z * 9, 4) * 0.5 + 0.5;
    if (n > 0.55) {
      const t = clamp((n - 0.55) * 1.6, 0, 1) * 0.5;
      v.r = lerp(v.r, 0.075, t); v.g = lerp(v.g, 0.068, t); v.b = lerp(v.b, 0.030, t);
    }
    const drip = fbm3(x * 25, y * 3, z * 25, 3) * 0.5 + 0.5;
    if (drip > 0.70) {
      const t = clamp((drip - 0.70) * 2.0, 0, 1) * 0.45;
      v.r = lerp(v.r, 0.110, t); v.g = lerp(v.g, 0.008, t); v.b = lerp(v.b, 0.007, t);
    }
  };
}

// green acid staining on flesh and wounds
function acidStain() {
  return function (x, y, z, v) {
    if (v == null) return;
    if (v.mat !== 0 && v.mat !== 1 && v.mat !== 2 && v.mat !== 20) return;
    const n = fbm3(x * 14, y * 14, z * 14, 3) * 0.5 + 0.5;
    if (n > 0.62) {
      const t = clamp((n - 0.62) * 1.8, 0, 1) * 0.40;
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, 0.110, t); g = lerp(g, 0.260, t); b = lerp(b, 0.040, t);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
      if (v.rough !== undefined) v.rough = clamp(v.rough - t * 0.15, 0.04, 1);
    }
  };
}

// ---------------------------------------------------------------------------
export function build() {
  const S = 1.74 / 1.80;
  // Position-based transform keeps every parent tail glued to its child head.
  const skelArray = scaleSkeleton(HUMANOID, function (name, p) {
    let x = p[0] * S * 0.96, y = p[1] * S, z = p[2] * S;
    const h = clamp((y - 0.85) / 0.75, 0, 1);
    z += 0.11 * h * h;   // hunched forward
    y -= 0.015 * h;      // sunk
    return [x, y, z];
  });
  const SM = skelMap(skelArray);
  const Hp = SM.hips.pos, Sp = SM.spine.pos, Ch = SM.chest.pos, Nk = SM.neck.pos, Hd = SM.head.pos, J = SM.jaw.pos;
  const hs = (Hd[1] - Hp[1]) / 0.625;
  // head-local helpers (head-local units are pre-hs, like _human.mjs)
  const L = (dx, dy, dz) => [Hd[0] + dx * hs, Hd[1] + dy * hs, Hd[2] + dz * hs];
  const E = (rx, ry, rz, dx, dy, dz) =>
    ellipsoid(rx * hs, ry * hs, rz * hs).at(Hd[0] + dx * hs, Hd[1] + dy * hs, Hd[2] + dz * hs);

  const sockets = {
    head: { bone: 'head', pos: L(0, 0.10, 0.02) },
    mouth: { bone: 'jaw', pos: L(0, 0.032, 0.100) },
    handL: { bone: 'handL', pos: [SM.handL.pos[0], SM.handL.pos[1] - 0.03 * hs, SM.handL.pos[2] + 0.02 * hs] },
    handR: { bone: 'handR', pos: [SM.handR.pos[0], SM.handR.pos[1] - 0.03 * hs, SM.handR.pos[2] + 0.02 * hs] },
  };
  // Neck is a NORMAL neck: head radius is 0.077*hs, neck 0.060*hs.
  const boneRadius = {
    neck: 0.062, head: 0.10, jaw: 0.05,
    chest: 0.17, spine: 0.16, hips: 0.17,
    upperArm: 0.045, forearm: 0.038, hand: 0.04, fingers: 0.03,
    thigh: 0.085, shin: 0.055, foot: 0.045, toe: 0.035, clav: 0.06,
  };

  const sc = new Sculpt('spitter', { skeleton: skelArray, boneRadius, sockets });
  // All colours are LINEAR here (the writer encodes to sRGB).  The old values
  // were authored as sRGB and then written straight out, which is why the skin
  // measured almost white.  Targets, in sRGB:
  //   skin  (0.47,0.45,0.36) sickly olive-pink
  //   sac   (0.55,0.58,0.30) translucent yellow-green
  //   gown  (0.62,0.72,0.72) hospital teal-white
  const S2L = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const C = (r, g, b) => [S2L(r), S2L(g), S2L(b)];
  const skinCol = C(0.47, 0.45, 0.36);
  const skinHi = C(0.51, 0.48, 0.38);
  const veinCol = C(0.34, 0.25, 0.31);
  const sacCol = C(0.55, 0.58, 0.30);
  const sacCore = C(0.110, 0.260, 0.040);
  const pustCol = C(0.60, 0.57, 0.33);
  const gownCol = C(0.62, 0.72, 0.72);
  const gownDk = C(0.52, 0.62, 0.62);
  const woundCol = C(0.30, 0.10, 0.10);
  const toothCol = C(0.62, 0.56, 0.42);
  const gumCol = C(0.38, 0.13, 0.13);
  const tongueCol = C(0.36, 0.11, 0.13);

  // ============================ TORSO =====================================
  const torso = sc.part('torso', { bone: 'spine', res: 0.008, tris: 18000, simplifyError: 0.003 });
  buildBody(torso, {
    skel: SM,
    build: { muscle: 0.05, fat: 0.85, gaunt: 0.0 },
    parts: { arms: false, legs: false, neck: false },
    color: skinCol, mat: 0, rough: 0.30, seed: 11,
  });

  // ---- distended, sagging, asymmetric belly ------------------------------
  const bellyC = [Sp[0] + 0.015, Sp[1] - 0.10, Sp[2] + 0.10];
  const bellyR = [0.235, 0.255, 0.215];
  torso.add(ellipsoid(bellyR[0], bellyR[1], bellyR[2]).at(bellyC[0], bellyC[1], bellyC[2]),
    { k: 0.06, mat: 0, color: skinHi, rough: 0.28, bone: 'spine' });
  // left flank more distended than the right
  torso.add(ellipsoid(0.130, 0.170, 0.160).at(bellyC[0] + 0.100, bellyC[1] + 0.020, bellyC[2] + 0.020),
    { k: 0.05, mat: 0, color: skinHi, rough: 0.28, bone: 'spine' });
  // sagging pannus hanging over the pubis
  const panC = [Sp[0] - 0.010, Sp[1] - 0.180, Sp[2] + 0.140];
  torso.add(ellipsoid(0.190, 0.120, 0.160).at(panC[0], panC[1], panC[2]),
    { k: 0.05, mat: 0, color: skinCol, rough: 0.30, bone: 'hips' });
  // pubic mound
  torso.add(ellipsoid(0.170, 0.120, 0.140).at(Sp[0], Hp[1] + 0.020, Hp[2] + 0.090),
    { k: 0.05, mat: 0, color: skinCol, rough: 0.30, bone: 'hips' });
  // pannus crease
  torso.groove(capsule([panC[0] - 0.16, panC[1] + 0.075, panC[2] + 0.10],
    [panC[0] + 0.16, panC[1] + 0.075, panC[2] + 0.10], 0.006),
    { width: 0.010, depth: 0.006, k: 0.004, mat: 1, color: [0.140, 0.075, 0.068], rough: 0.55, bone: 'hips' });

  // navel: deep inverted slit
  const navC = [bellyC[0] + 0.010, bellyC[1] - 0.060, bellyC[2] + bellyR[2] * 0.965];
  torso.sub(ellipsoid(0.014, 0.020, 0.012).at(navC[0], navC[1], navC[2] - 0.004),
    { k: 0.004, mat: 1, color: [0.100, 0.048, 0.042], rough: 0.60, bone: 'spine' });
  torso.groove(capsule([navC[0], navC[1] - 0.014, navC[2]], [navC[0], navC[1] + 0.014, navC[2]], 0.006),
    { width: 0.010, depth: 0.007, k: 0.004, mat: 1, color: [0.125, 0.062, 0.055], rough: 0.50, bone: 'spine' });

  // ---- normal-width neck -------------------------------------------------
  const neckA = [Nk[0], Nk[1] - 0.050, Nk[2] - 0.005];
  const neckB = [Hd[0], Hd[1] + 0.020, Hd[2] - 0.005];
  torso.add(cone(neckA, neckB, 0.060, 0.052),
    { k: 0.03, mat: 0, color: skinCol, rough: 0.30, bone: 'neck' });
  // sternocleidomastoid straps: behind the jaw down to the sternum
  for (const sgn of [1, -1]) {
    torso.add(cone(L(sgn * 0.045, 0.010, -0.010), L(sgn * 0.020, -0.130, 0.050), 0.012 * hs, 0.008 * hs),
      { k: 0.012, mat: 0, color: skinCol, rough: 0.32, bone: 'neck' });
  }
  // larynx bulge
  torso.add(ellipsoid(0.020 * hs, 0.026 * hs, 0.016 * hs).at(...L(0, -0.075, 0.058)),
    { k: 0.010, mat: 0, color: skinCol, rough: 0.30, bone: 'neck' });

  // ---- throat sac: 5 irregular lobes under the jaw -----------------------
  // Spans head-local y +0.027 .. -0.151 (jaw underside to collarbone),
  // z 0.047 .. 0.151 (protrudes ~0.09 in front of the neck, just past the nose).
  const sacLobes = [
    E(0.052, 0.042, 0.048, 0.000, -0.015, 0.095),  // submental
    E(0.040, 0.048, 0.042, 0.045, -0.055, 0.100),  // left
    E(0.036, 0.044, 0.040, -0.040, -0.060, 0.095), // right
    E(0.048, 0.046, 0.046, 0.006, -0.105, 0.105),  // low hanging
    E(0.026, 0.030, 0.026, -0.058, -0.020, 0.080), // small side
  ];
  const sacUnion = unionShape(sacLobes, 0.020);
  torso.add(sacUnion,
    { k: 0.020, mat: 19, color: sacCol, rough: 0.14, emit: 0.054, bone: 'neck' });

  // emissive cores poking through the translucent membrane
  const sacCores = [
    sphere(0.013 * hs).at(...L(0.000, -0.015, 0.140)),
    sphere(0.011 * hs).at(...L(0.045, -0.055, 0.140)),
    sphere(0.010 * hs).at(...L(-0.040, -0.060, 0.133)),
    sphere(0.014 * hs).at(...L(0.006, -0.105, 0.148)),
    sphere(0.008 * hs).at(...L(-0.058, -0.020, 0.104)),
  ];
  torso.add(unionShape(sacCores, 0.004),
    { k: 0.006, mat: 20, color: sacCore, rough: 0.20, emit: 0.270, bone: 'neck' });

  // veins crawling over the sac
  const sacVeins = [
    { p: [L(0.020, 0.005, 0.135), L(0.035, -0.030, 0.140), L(0.030, -0.070, 0.135), L(0.015, -0.110, 0.140)], r: [0.004, 0.005, 0.004, 0.003] },
    { p: [L(-0.030, 0.000, 0.130), L(-0.045, -0.040, 0.130), L(-0.030, -0.080, 0.135)], r: [0.004, 0.005, 0.003] },
    { p: [L(0.000, -0.020, 0.145), L(0.000, -0.060, 0.148), L(0.000, -0.100, 0.150)], r: [0.003, 0.004, 0.003] },
  ];
  for (let i = 0; i < sacVeins.length; i++) {
    const v = sacVeins[i];
    torso.add(tube(v.p, v.r.map(function (r) { return r * hs; }), 0.006),
      { k: 0.006, mat: 1, color: veinCol, rough: 0.35, bone: 'neck' });
  }
  // folds between the lobes
  torso.groove(capsule(L(-0.050, -0.045, 0.120), L(0.050, -0.045, 0.120), 0.004 * hs),
    { width: 0.007 * hs, depth: 0.004 * hs, k: 0.004, mat: 1, color: [0.150, 0.110, 0.075], rough: 0.40, bone: 'neck' });
  torso.groove(capsule(L(-0.050, -0.085, 0.120), L(0.050, -0.085, 0.120), 0.004 * hs),
    { width: 0.007 * hs, depth: 0.004 * hs, k: 0.004, mat: 1, color: [0.150, 0.110, 0.075], rough: 0.40, bone: 'neck' });

  // stretched skin edges blending the sac into jaw and collarbone (k 0.02)
  const edgeOpt = { k: 0.020, mat: 0, color: skinCol, rough: 0.30, bone: 'neck' };
  torso.add(cone(L(0.030, 0.005, 0.070), L(0.050, -0.045, 0.105), 0.014 * hs, 0.020 * hs), edgeOpt);
  torso.add(cone(L(-0.030, 0.005, 0.070), L(-0.045, -0.050, 0.100), 0.014 * hs, 0.020 * hs), edgeOpt);
  torso.add(cone(L(0.070, -0.130, 0.045), L(0.040, -0.115, 0.100), 0.018 * hs, 0.022 * hs), edgeOpt);
  torso.add(cone(L(-0.070, -0.130, 0.045), L(-0.035, -0.120, 0.095), 0.018 * hs, 0.022 * hs), edgeOpt);
  torso.add(cone(L(0.000, -0.140, 0.055), L(0.000, -0.130, 0.100), 0.020 * hs, 0.024 * hs), edgeOpt);

  // pustules on the sac / neck / chest / belly
  pustulesOn(torso, L(0, -0.050, 0.100), [0.070 * hs, 0.080 * hs, 0.050 * hs], 8, 101, 'neck', 0.50);
  pustulesOn(torso, [Ch[0], Ch[1] + 0.020, Ch[2] + 0.020], [0.160, 0.140, 0.120], 8, 102, 'chest', 0.35);
  pustulesOn(torso, bellyC, [bellyR[0] * 0.98, bellyR[1] * 0.98, bellyR[2] * 0.98], 14, 104, 'spine', 0.40);

  // ---- hospital gown: torn wet strips, open sides, tied at the back ------
  const gownAxis = [Sp[0], Sp[1], Sp[2] + 0.02];
  const stripDefs = [
    { a: 0.00, w: 0.078, top: 0.30, bot: -0.34 },
    { a: 0.40, w: 0.068, top: 0.28, bot: -0.30 },
    { a: -0.40, w: 0.068, top: 0.28, bot: -0.36 },
    { a: 0.82, w: 0.060, top: 0.26, bot: -0.26 },
    { a: -0.82, w: 0.060, top: 0.26, bot: -0.30 },
    { a: 1.28, w: 0.055, top: 0.24, bot: -0.22 },
    { a: -1.28, w: 0.055, top: 0.24, bot: -0.24 },
    { a: 2.05, w: 0.070, top: 0.28, bot: -0.32 },
    { a: -2.05, w: 0.070, top: 0.28, bot: -0.30 },
    { a: Math.PI, w: 0.082, top: 0.30, bot: -0.34 },
  ];
  const stripShapes = [];
  for (let i = 0; i < stripDefs.length; i++) {
    const d = stripDefs[i];
    const hy = (d.top - d.bot) * 0.5;
    const cy = Sp[1] + (d.top + d.bot) * 0.5;
    stripShapes.push(box(d.w, hy, 0.17, 0.012).rot(0, d.a, 0)
      .at(gownAxis[0] + Math.sin(d.a) * 0.20, cy, gownAxis[2] + Math.cos(d.a) * 0.20));
  }
  const slotDefs = [
    { a: 0.20, w: 0.010, top: 0.30, bot: -0.34 },
    { a: -0.62, w: 0.008, top: 0.28, bot: -0.30 },
    { a: 2.60, w: 0.009, top: 0.28, bot: -0.32 },
  ];
  const slotShapes = [];
  for (let i = 0; i < slotDefs.length; i++) {
    const d = slotDefs[i];
    const hy = (d.top - d.bot) * 0.5;
    const cy = Sp[1] + (d.top + d.bot) * 0.5;
    slotShapes.push(box(d.w, hy, 0.20, 0.004).rot(0, d.a, 0)
      .at(gownAxis[0] + Math.sin(d.a) * 0.20, cy, gownAxis[2] + Math.cos(d.a) * 0.20));
  }
  const stripUnion = unionShape(stripShapes, 0.012);
  const slotUnion = unionShape(slotShapes, 0.006);
  const hemY = Sp[1] - 0.30;
  const gownTop = Sp[1] + 0.34;
  const gownBot = hemY - 0.12;
  const gownRegion = fn(function (x, y, z) {
    if (y > gownTop || y < gownBot) return 1.0;
    const dx = x - gownAxis[0], dz = z - gownAxis[2];
    if (dx * dx + dz * dz > 0.42 * 0.42) return 1.0;
    let d = stripUnion.dist(x, y, z);
    if (d > 0.10) return d;
    const rag = (hemY - y)
      + 0.045 * noise3(x * 16, y * 16, z * 16)
      + 0.020 * noise3(x * 38, y * 38, z * 38);
    d = smax(d, rag, 0.012);
    d = smax(d, slotUnion.dist(x, y, z), 0.008);
    return d;
  }, stripUnion.c, stripUnion.R + 0.12);
  torso.wrap(gownRegion, {
    off: 0.005, thick: 0.007, k: 0.006,
    mat: 21, color: gownCol, rough: 0.85, bone: 'spine',
    bias: function (x, y, z) {
      let b = 0.010 * (0.5 + 0.5 * noise3(x * 8, y * 8, z * 8));
      b *= 0.6 + 0.4 * clamp((y - 0.4) / 0.6, 0, 1);   // wet cloth clings low down
      b -= 0.010 * Math.max(0, noise3(x * 26, y * 26, z * 26) - 0.25); // ragged tears
      return b;
    },
  });
  // back tie: band, knot, two hanging tails
  const tieY = Sp[1] + 0.020, tieZ = Sp[2] - 0.140;
  torso.add(tube([[-0.070, tieY, tieZ], [0, tieY - 0.015, tieZ - 0.030], [0.070, tieY, tieZ]],
    [0.008, 0.010, 0.008], 0.004),
    { k: 0.004, mat: 21, color: gownDk, rough: 0.85, bone: 'spine' });
  torso.add(sphere(0.018).at(0, tieY - 0.020, tieZ - 0.035),
    { k: 0.004, mat: 21, color: gownDk, rough: 0.85, bone: 'spine' });
  torso.add(tube([[0.010, tieY - 0.030, tieZ - 0.040], [0.030, tieY - 0.160, tieZ - 0.060], [0.020, tieY - 0.300, tieZ - 0.050]],
    [0.010, 0.009, 0.006], 0.004),
    { k: 0.004, mat: 21, color: gownDk, rough: 0.85, bone: 'spine' });
  torso.add(tube([[-0.010, tieY - 0.030, tieZ - 0.040], [-0.030, tieY - 0.140, tieZ - 0.070], [-0.040, tieY - 0.260, tieZ - 0.060]],
    [0.010, 0.008, 0.005], 0.004),
    { k: 0.004, mat: 21, color: gownDk, rough: 0.85, bone: 'spine' });
  // collar band at the back of the neck (front is the sac)
  torso.add(tube([L(-0.075, -0.100, -0.020), L(0, -0.120, -0.060), L(0.075, -0.100, -0.020)],
    [0.010 * hs, 0.012 * hs, 0.010 * hs], 0.006),
    { k: 0.006, mat: 21, color: gownCol, rough: 0.85, bone: 'neck' });

  // ---- stretch marks radiating from the navel ----------------------------
  const bellySurf = function (a, t) {
    const ct = Math.cos(t), st = Math.sin(t);
    return [
      bellyC[0] + bellyR[0] * Math.sin(a) * ct,
      bellyC[1] + bellyR[1] * st,
      bellyC[2] + bellyR[2] * Math.cos(a) * ct,
    ];
  };
  const markRng = rngFrom(77);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.2 + (markRng() - 0.5) * 0.2;
    const t0 = -0.10 - markRng() * 0.10;
    const t1 = -0.45 - markRng() * 0.15;
    const p0 = bellySurf(a, t0), p1 = bellySurf(a, (t0 + t1) * 0.5), p2 = bellySurf(a, t1);
    torso.groove(tube([p0, p1, p2], [0.003, 0.0035, 0.002], 0.004),
      { width: 0.006, depth: 0.003, k: 0.003, mat: 1, color: [0.220, 0.115, 0.115], rough: 0.50, bone: 'spine' });
  }
  // horizontal creases under the pannus
  for (let i = 0; i < 3; i++) {
    const y = panC[1] - 0.02 - i * 0.03;
    torso.groove(capsule([panC[0] - 0.14, y, panC[2] + 0.12], [panC[0] + 0.14, y, panC[2] + 0.12], 0.004),
      { width: 0.006, depth: 0.003, k: 0.003, mat: 1, color: [0.200, 0.105, 0.105], rough: 0.55, bone: 'hips' });
  }

  // ---- split skin with acid burns ----------------------------------------
  splitSkin(torso, [bellyC[0] + 0.120, bellyC[1] - 0.020, bellyC[2] + bellyR[2] * 0.90], 0.045, 'spine', 301);
  splitSkin(torso, [Ch[0] - 0.090, Ch[1] + 0.040, Ch[2] + 0.110], 0.032, 'chest', 302);
  splitSkin(torso, [panC[0] - 0.080, panC[1] + 0.010, panC[2] + 0.150], 0.028, 'hips', 303);

  torso.displace(function (x, y, z, d) { return fbm3(x * 30, y * 30, z * 30, 3) * 0.002; }, 0.002);
  torso.paint(paintSkin({ skel: SM, zombie: 0.60, sex: 'm', skin: skinCol }));
  torso.paint(wetPaint({ amount: 1 }));
  torso.paint(gownStain());
  torso.paint(acidStain());

  // ============================ HEAD ======================================
  const head = sc.part('head', { bone: 'head', res: 0.006, tris: 9000, simplifyError: 0.002 });
  buildHead(head, {
    skel: SM, sex: 'm', gaunt: 0.45, zombie: 0.60, jawOpen: 0.025, age: 0.4,
    seed: 21, skin: skinCol, hair: { style: 'patchy', color: [0.006, 0.004, 0.002] },
    eyeColor: C(0.55, 0.60, 0.45), tornCheek: 'L',
  });
  const headRng = rngFrom(22);

  // wide gaping maw
  head.sub(E(0.042, 0.030, 0.036, 0, 0.036, 0.090),
    { k: 0.008, mat: 2, color: [0.030, 0.006, 0.006], rough: 0.50, bone: 'head' });
  // split jaw: vertical slot through the chin
  head.sub(box(0.006 * hs, 0.036 * hs, 0.050 * hs).at(...L(0, 0.008, 0.070)),
    { k: 0.004, mat: 2, color: [0.075, 0.010, 0.010], rough: 0.60, bone: 'jaw' });
  // two dropped mandible halves
  for (const sgn of [1, -1]) {
    const pts = [
      L(sgn * 0.058, 0.030, 0.010),
      L(sgn * 0.050, 0.005, 0.045),
      L(sgn * 0.028, -0.012, 0.078),
      L(sgn * 0.010, -0.018, 0.092),
    ];
    head.add(tube(pts, [0.014 * hs, 0.016 * hs, 0.015 * hs, 0.012 * hs], 0.008),
      { k: 0.010, mat: 0, color: skinCol, rough: 0.35, bone: 'jaw' });
    // lower teeth on the dropped jaw
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const p = L(sgn * lerp(0.048, 0.012, t), lerp(0.000, -0.014, t), lerp(0.050, 0.088, t));
      head.add(box(0.005 * hs, 0.008 * hs, 0.004 * hs, 0.001 * hs)
        .rot(0, (headRng() - 0.5) * 0.3, (headRng() - 0.5) * 0.2).at(p[0], p[1], p[2]),
        { k: 0.002, mat: 16, color: toothCol, rough: 0.35, bone: 'jaw' });
    }
  }
  // upper teeth row
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const p = L(lerp(-0.026, 0.026, t), 0.058 + (headRng() - 0.5) * 0.002,
      0.098 + 0.006 * Math.cos((t - 0.5) * Math.PI));
    head.add(box(0.005 * hs, 0.010 * hs, 0.004 * hs, 0.001 * hs)
      .rot(0, (headRng() - 0.5) * 0.3, (headRng() - 0.5) * 0.2).at(p[0], p[1], p[2]),
      { k: 0.002, mat: 16, color: toothCol, rough: 0.35, bone: 'head' });
  }
  // gums
  head.add(tube([L(-0.028, 0.062, 0.096), L(0, 0.064, 0.102), L(0.028, 0.062, 0.096)],
    [0.005 * hs, 0.006 * hs, 0.005 * hs], 0.003),
    { k: 0.004, mat: 2, color: gumCol, rough: 0.40, bone: 'head' });
  head.add(tube([L(-0.026, -0.006, 0.090), L(0, -0.010, 0.096), L(0.026, -0.006, 0.090)],
    [0.005 * hs, 0.006 * hs, 0.005 * hs], 0.003),
    { k: 0.004, mat: 2, color: gumCol, rough: 0.40, bone: 'jaw' });
  // tongue
  head.add(ellipsoid(0.022 * hs, 0.010 * hs, 0.026 * hs).rot(0.3, 0, 0).at(...L(0, 0.020, 0.085)),
    { k: 0.006, mat: 2, color: tongueCol, rough: 0.25, bone: 'jaw' });
  // pustules on the face
  pustulesOn(head, L(0, 0.060, 0.060), [0.060 * hs, 0.060 * hs, 0.050 * hs], 6, 201, 'head', 0.40);
  head.displace(function (x, y, z, d) { return noise3(x * 90, y * 90, z * 90) * 0.0008; }, 0.0008);
  head.paint(paintSkin({ skel: SM, zombie: 0.60, sex: 'm', skin: skinCol }));
  head.paint(wetPaint({ amount: 1 }));
  head.paint(acidStain());

  // ============================ ARMS ======================================
  const arms = sc.part('arms', { bone: 'upperArmL', res: 0.008, tris: 10000, simplifyError: 0.003 });
  buildBody(arms, {
    skel: SM,
    build: { muscle: 0.15, fat: 0.10, gaunt: 0.5 },
    parts: { torso: false, legs: false, neck: false },
    color: skinCol, mat: 0, rough: 0.30, seed: 31,
  });
  for (const side of ['L', 'R']) {
    buildHand(arms, side, {
      skel: SM, pose: 'claw', glove: false,
      color: skinCol, mat: 0, rough: 0.30, seed: 41,
    });
    const fi = SM['fingers' + side];
    for (let i = 0; i < 3; i++) {
      const off = (i - 1) * 0.012;
      const base = [fi.pos[0] + off, fi.pos[1] - 0.01, fi.pos[2] + 0.02];
      const tip = [base[0] + off * 0.3, base[1] - 0.03, base[2] + 0.05];
      arms.add(cone(base, tip, 0.004, 0.0008),
        { k: 0.002, mat: 16, color: toothCol, rough: 0.40, bone: 'fingers' + side });
    }
    // veins along the arm
    const sgn = side === 'L' ? 1 : -1;
    const ua = SM['upperArm' + side].pos, fa = SM['forearm' + side].pos, ha = SM['hand' + side].pos;
    arms.add(tube([
      [ua[0] + sgn * 0.03, ua[1] - 0.02, ua[2] + 0.03],
      [fa[0] + sgn * 0.02, fa[1] + 0.02, fa[2] + 0.03],
      [ha[0] + sgn * 0.01, ha[1] + 0.02, ha[2] + 0.02],
    ], [0.006, 0.007, 0.005], 0.01),
      { k: 0.020, mat: 0, color: veinCol, rough: 0.32, bone: 'forearm' + side });
    // pustules on the forearm
    pustulesOn(arms, vlerp(fa, ha, 0.45), [0.045, 0.070, 0.045], 5, 500 + (side === 'L' ? 1 : 2), 'forearm' + side, 0.35);
  }
  // split on the left forearm
  {
    const fa = SM.forearmL.pos, ha = SM.handL.pos;
    const mid = vlerp(fa, ha, 0.45);
    splitSkin(arms, [mid[0], mid[1], mid[2] + 0.035], 0.026, 'forearmL', 304);
  }
  arms.displace(function (x, y, z, d) { return fbm3(x * 35, y * 35, z * 35, 3) * 0.0015; }, 0.0015);
  arms.paint(paintSkin({ skel: SM, zombie: 0.60, sex: 'm', skin: skinCol }));
  arms.paint(wetPaint({ amount: 1 }));
  arms.paint(acidStain());

  // ============================ LEGS ======================================
  const legs = sc.part('legs', { bone: 'thighL', res: 0.008, tris: 8000, simplifyError: 0.003 });
  buildBody(legs, {
    skel: SM,
    build: { muscle: 0.20, fat: 0.15, gaunt: 0.3 },
    parts: { torso: false, arms: false, neck: false },
    color: skinCol, mat: 0, rough: 0.32, seed: 51,
  });
  for (const side of ['L', 'R']) {
    const ft = SM['foot' + side].pos;
    legs.add(ellipsoid(0.045, 0.035, 0.09).at(ft[0], ft[1] - 0.02, ft[2] + 0.04),
      { k: 0.010, mat: 0, color: skinCol, rough: 0.35, bone: 'foot' + side });
    buildBoot(legs, side, { skel: SM, kind: 'bare' });
    const th = SM['thigh' + side].pos, sh = SM['shin' + side].pos;
    pustulesOn(legs, vlerp(th, sh, 0.55), [0.075, 0.110, 0.075], 4, 600 + (side === 'L' ? 1 : 2), 'thigh' + side, 0.30);
  }
  // split on the right thigh
  {
    const th = SM.thighR.pos, sh = SM.shinR.pos;
    const mid = vlerp(th, sh, 0.50);
    splitSkin(legs, [mid[0], mid[1], mid[2] + 0.070], 0.034, 'thighR', 305);
  }
  legs.displace(function (x, y, z, d) { return fbm3(x * 35, y * 35, z * 35, 3) * 0.0015; }, 0.0015);
  legs.paint(paintSkin({ skel: SM, zombie: 0.60, sex: 'm', skin: skinCol }));
  legs.paint(wetPaint({ amount: 1 }));
  legs.paint(acidStain());

  return sc;
}
export default build;
