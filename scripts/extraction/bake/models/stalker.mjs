// Stalker: skinless quadruped leaper derived from a human.
// Offline baker module. Metres, Y up, +Z front, left = +X. Bind pose = on all fours.
//
// Rework notes (this file only):
//  * Front hands and hind feet are now real anatomy: wrist/ankle -> metacarpals /
//    metatarsals -> 4 fingers (3 phalanges each) / 3 toes -> hooked claws whose
//    tips touch y=0. Every joint position is read from STALKER_BONES, so nothing
//    floats and there is no gap between limb and claw.
//  * Body is a starved quadruped: exposed rib hoops, vertebral column with tall
//    spinous processes, scapulae and iliac crests standing proud of the back,
//    tucked flanks, sinew cords, patchy torn skin over wet muscle, a tattered
//    cloth remnant at the hips, and an elongated skull with a dropped split jaw
//    full of thin teeth and pale eyes.
//  * All primitives are bounded (ellipsoid/cone/tube/sphere/box/cyl/torus).
//    Noise is used only in scalar bias/displace callbacks, never as an unbounded
//    distance field, so pruning stays effective and bake time stays low.
import { Sculpt } from '../sculpt.mjs';
import {
  TAU, clamp, lerp,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube,
  noise3, fbm3, ridge3,
} from '../sdf.mjs';
import { skelMap } from './_human.mjs';

// ---------------------------------------------------------------------------
// deterministic local RNG (mulberry32) - never Math.random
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

// ---------------------------------------------------------------------------
// Wet, mottled, bloodied skin / flesh / bone. Grey-pink base [0.30,0.21,0.19].
function stalkerPaint(SM) {
  const Hd = SM.head.pos;
  const muzzle = [Hd[0], Hd[1] - 0.03, Hd[2] + 0.16];
  const hL = SM.handL.pos, hR = SM.handR.pos, fL = SM.footL.pos, fR = SM.footR.pos;
  const bloodAt = function (x, y, z) {
    let b = 0;
    b += Math.exp(-Math.pow(Math.hypot(x - muzzle[0], y - muzzle[1], z - muzzle[2]) / 0.10, 2)) * 0.85;
    b += Math.exp(-Math.pow(Math.hypot(x - hL[0], y - hL[1], z - hL[2]) / 0.09, 2)) * 0.75;
    b += Math.exp(-Math.pow(Math.hypot(x - hR[0], y - hR[1], z - hR[2]) / 0.09, 2)) * 0.75;
    b += Math.exp(-Math.pow(Math.hypot(x - fL[0], y - fL[1], z - fL[2]) / 0.08, 2)) * 0.65;
    b += Math.exp(-Math.pow(Math.hypot(x - fR[0], y - fR[1], z - fR[2]) / 0.08, 2)) * 0.65;
    return clamp(b, 0, 1);
  };
  return function (x, y, z, v) {
    if (v == null || v.mat === undefined) return;
    const m = v.mat;
    if (!(m === 0 || m === 1 || m === 2 || m === 16)) return;
    // wet sheen on all organic matter
    if (v.rough !== undefined) v.rough = clamp(v.rough - 0.12, 0.05, 1);
    let r = v.r, g = v.g, b = v.b;
    if (m === 16) {
      // bone: ground-in dirt + blood
      const dirt = clamp((0.45 - y) * 0.8, 0, 1) * (fbm3(x * 20, y * 20, z * 20, 3) * 0.5 + 0.5);
      r = lerp(r, 0.30, dirt * 0.35); g = lerp(g, 0.24, dirt * 0.35); b = lerp(b, 0.18, dirt * 0.35);
      const bl = bloodAt(x, y, z);
      r = lerp(r, 0.30, bl * 0.5); g = lerp(g, 0.05, bl * 0.5); b = lerp(b, 0.05, bl * 0.5);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
      return;
    }
    // dark rot mottling
    const mott = fbm3(x * 9, y * 9, z * 9, 4) * 0.5 + 0.5;
    if (mott > 0.52) { const t = (mott - 0.52) * 1.7; r = lerp(r, 0.15, t * 0.55); g = lerp(g, 0.11, t * 0.55); b = lerp(b, 0.10, t * 0.55); }
    // veins
    const vein = ridge3(x * 45, y * 45, z * 45, 3);
    if (vein > 0.72) { const t = (vein - 0.72) * 2.5; r = lerp(r, 0.30, t * 0.4); g = lerp(g, 0.15, t * 0.4); b = lerp(b, 0.17, t * 0.4); }
    // bruises
    const br = fbm3(x * 14, y * 14, z * 14, 3) * 0.5 + 0.5;
    if (br > 0.62) { const t = (br - 0.62) * 1.8; r = lerp(r, 0.32, t * 0.3); g = lerp(g, 0.19, t * 0.3); b = lerp(b, 0.29, t * 0.3); }
    // dirt near the ground
    const dirt = clamp((0.35 - y) * 0.9, 0, 1) * (fbm3(x * 20, y * 20, z * 20, 3) * 0.5 + 0.5);
    r = lerp(r, 0.17, dirt * 0.4); g = lerp(g, 0.13, dirt * 0.4); b = lerp(b, 0.10, dirt * 0.4);
    // wet blood on muzzle and hands / feet
    const bl = bloodAt(x, y, z);
    if (bl > 0) { r = lerp(r, 0.30, bl * 0.7); g = lerp(g, 0.04, bl * 0.7); b = lerp(b, 0.04, bl * 0.7); }
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}

// ---------------------------------------------------------------------------
// Quadruped skeleton. Same bone names / order / parents as the humanoid list.
// clavL is given a short non-degenerate span so the clavicle has a length;
// upperArmL sits at the shoulder joint (0.17, 0.80, 0.30).
const B = (name, parent, pos, tail) => ({ name, parent, pos, tail });
const STALKER_BONES = [
  B('hips',      -1, [0, 0.80, -0.55], [0, 0.86, -0.20]),
  B('spine',      0, [0, 0.86, -0.20], [0, 0.84, 0.20]),
  B('chest',      1, [0, 0.84, 0.20],  [0, 0.88, 0.48]),
  B('neck',       2, [0, 0.88, 0.48],  [0, 0.86, 0.68]),
  B('head',       3, [0, 0.86, 0.68],  [0, 0.84, 0.82]),
  B('jaw',        4, [0, 0.82, 0.74],  [0, 0.78, 0.86]),
  B('clavL',      2, [0.08, 0.83, 0.26], [0.17, 0.80, 0.30]),
  B('upperArmL',  6, [0.17, 0.80, 0.30], [0.24, 0.44, 0.18]),
  B('forearmL',   7, [0.24, 0.44, 0.18], [0.22, 0.08, 0.34]),
  B('handL',      8, [0.22, 0.08, 0.34], [0.22, 0.03, 0.46]),
  B('fingersL',   9, [0.22, 0.03, 0.46], [0.22, 0.01, 0.60]),
  B('clavR',      2, [-0.08, 0.83, 0.26], [-0.17, 0.80, 0.30]),
  B('upperArmR', 11, [-0.17, 0.80, 0.30], [-0.24, 0.44, 0.18]),
  B('forearmR',  12, [-0.24, 0.44, 0.18], [-0.22, 0.08, 0.34]),
  B('handR',     13, [-0.22, 0.08, 0.34], [-0.22, 0.03, 0.46]),
  B('fingersR',  14, [-0.22, 0.03, 0.46], [-0.22, 0.01, 0.60]),
  B('thighL',     0, [0.12, 0.76, -0.55], [0.20, 0.44, -0.30]),
  B('shinL',     16, [0.20, 0.44, -0.30], [0.17, 0.13, -0.62]),
  B('footL',     17, [0.17, 0.13, -0.62], [0.17, 0.03, -0.50]),
  B('toeL',      18, [0.17, 0.03, -0.50], [0.17, 0.01, -0.38]),
  B('thighR',     0, [-0.12, 0.76, -0.55], [-0.20, 0.44, -0.30]),
  B('shinR',     20, [-0.20, 0.44, -0.30], [-0.17, 0.13, -0.62]),
  B('footR',     21, [-0.17, 0.13, -0.62], [-0.17, 0.03, -0.50]),
  B('toeR',      22, [-0.17, 0.03, -0.50], [-0.17, 0.01, -0.38]),
];

// ---------------------------------------------------------------------------
export function build() {
  const SM = skelMap(STALKER_BONES);
  const Hp = SM.hips.pos, Sp = SM.spine.pos, Ch = SM.chest.pos, Nk = SM.neck.pos, Hd = SM.head.pos, J = SM.jaw.pos;

  const sockets = {
    head: { bone: 'head', pos: [Hd[0], Hd[1] + 0.06, Hd[2] + 0.06] },
    mouth: { bone: 'jaw', pos: [J[0], J[1] - 0.02, J[2] + 0.10] },
    handL: { bone: 'handL', pos: [SM.handL.pos[0], SM.handL.pos[1] - 0.02, SM.handL.pos[2] + 0.04] },
    handR: { bone: 'handR', pos: [SM.handR.pos[0], SM.handR.pos[1] - 0.02, SM.handR.pos[2] + 0.04] },
    footL: { bone: 'footL', pos: [SM.footL.pos[0], SM.footL.pos[1] - 0.02, SM.footL.pos[2] + 0.04] },
    footR: { bone: 'footR', pos: [SM.footR.pos[0], SM.footR.pos[1] - 0.02, SM.footR.pos[2] + 0.04] },
  };
  const boneRadius = {
    hips: 0.14, spine: 0.12, chest: 0.14, neck: 0.07, head: 0.08, jaw: 0.05,
    clav: 0.05, upperArm: 0.05, forearm: 0.04, hand: 0.04, fingers: 0.03,
    thigh: 0.09, shin: 0.06, foot: 0.04, toe: 0.03,
  };

  const sc = new Sculpt('stalker', { skeleton: STALKER_BONES, boneRadius, sockets });

  // palette: grey-pink skin, dark wet muscle, pale bone
  const skinCol = [0.30, 0.21, 0.19];
  const fleshCol = [0.46, 0.19, 0.17];
  const muscleCol = [0.50, 0.20, 0.18];
  const deepCol = [0.34, 0.13, 0.12];
  const boneCol = [0.70, 0.66, 0.56];
  const toothCol = [0.78, 0.72, 0.58];
  const rotCol = [0.34, 0.28, 0.25];
  const clothCol = [0.16, 0.14, 0.12];
  const paint = stalkerPaint(SM);

  // ============================ TORSO =====================================
  const torso = sc.part('torso', { bone: 'spine', res: 0.008, tris: 16000, simplifyError: 0.003 });

  // -- large forms: the meat under the skin (trunk, chest, tucked waist, hips)
  torso.add(ellipsoid(0.15, 0.13, 0.42).at(0, 0.80, -0.15), { k: 0.05, mat: 2, color: fleshCol, rough: 0.35, bone: 'spine' });
  torso.add(ellipsoid(0.16, 0.14, 0.28).at(Ch[0], Ch[1], Ch[2] - 0.05), { k: 0.04, mat: 2, color: fleshCol, rough: 0.35, bone: 'chest' });
  torso.add(ellipsoid(0.11, 0.10, 0.18).at(Sp[0], Sp[1], Sp[2]), { k: 0.04, mat: 2, color: deepCol, rough: 0.40, bone: 'spine' });
  torso.add(ellipsoid(0.15, 0.12, 0.16).at(Hp[0], Hp[1], Hp[2]), { k: 0.04, mat: 2, color: fleshCol, rough: 0.35, bone: 'hips' });
  torso.add(cone(Nk, Hd, 0.07, 0.06), { k: 0.03, mat: 2, color: fleshCol, rough: 0.35, bone: 'neck' });

  // -- secondary: exposed rib hoops following the chest cross-section
  const cz = Ch[2] - 0.05, rz = 0.28, cy = Ch[1];
  for (let i = 0; i < 7; i++) {
    const zi = lerp(0.32, -0.02, i / 6);
    const f = Math.sqrt(Math.max(0.06, 1 - Math.pow((zi - cz) / rz, 2)));
    const rx = 0.175 * f, ry = 0.145 * f;
    const pts = [
      [0, cy + ry * 0.62, zi],
      [rx * 0.60, cy + ry * 0.42, zi],
      [rx, cy, zi],
      [rx * 0.90, cy - ry * 0.50, zi],
      [rx * 0.40, cy - ry * 0.85, zi],
      [0, cy - ry * 0.95, zi],
    ];
    torso.add(tube(pts, [0.010, 0.012, 0.012, 0.011, 0.009, 0.006], 0.012),
      { k: 0.012, mat: 16, color: boneCol, rough: 0.50, bone: 'chest', mirror: true });
  }
  // sternum plate joining the rib ends
  torso.add(ellipsoid(0.022, 0.03, 0.16).at(0, cy - 0.13, cz), { k: 0.02, mat: 16, color: boneCol, rough: 0.50, bone: 'chest' });

  // -- vertebral column with tall spinous processes (hunched, ridged back)
  const spinePts = [
    [0, Hp[1] + 0.10, Hp[2]],
    [0, Sp[1] + 0.09, Sp[2]],
    [0, Ch[1] + 0.11, Ch[2]],
    [0, Nk[1] + 0.06, Nk[2]],
  ];
  torso.add(tube(spinePts, [0.030, 0.028, 0.026, 0.022], 0.01), { k: 0.02, mat: 16, color: boneCol, rough: 0.50, bone: 'spine' });
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const z = lerp(Hp[2], Nk[2], t);
    const y = lerp(Hp[1] + 0.10, Nk[1] + 0.06, t);
    torso.add(sphere(0.022).at(0, y, z), { k: 0.01, mat: 16, color: boneCol, rough: 0.50, bone: 'spine' });
    torso.add(cone([0, y + 0.01, z], [0, y + 0.055, z - 0.018], 0.013, 0.002), { k: 0.006, mat: 16, color: boneCol, rough: 0.45, bone: 'spine' });
  }

  // -- scapulae standing proud of the back at the shoulders
  for (const sgn of [1, -1]) {
    torso.add(ellipsoid(0.055, 0.020, 0.095).rot(0.30, 0, sgn * 0.45).at(sgn * 0.10, 0.965, 0.22),
      { k: 0.02, mat: 16, color: boneCol, rough: 0.50, bone: 'chest' });
  }
  // -- iliac crests (pelvis bones) at the hips
  for (const sgn of [1, -1]) {
    torso.add(ellipsoid(0.045, 0.022, 0.085).rot(0, 0, sgn * 0.55).at(sgn * 0.12, 0.885, -0.50),
      { k: 0.02, mat: 16, color: boneCol, rough: 0.50, bone: 'hips' });
  }

  // -- sinew cords along the spine and flanks
  for (const sgn of [1, -1]) {
    torso.add(tube([
      [sgn * 0.05, Hp[1] + 0.06, Hp[2]],
      [sgn * 0.06, Sp[1] + 0.06, Sp[2]],
      [sgn * 0.06, Ch[1] + 0.06, Ch[2]],
      [sgn * 0.05, Nk[1] + 0.04, Nk[2]],
    ], [0.018, 0.020, 0.020, 0.014], 0.02), { k: 0.02, mat: 2, color: muscleCol, rough: 0.35, bone: 'spine' });
    torso.add(tube([
      [sgn * 0.10, Ch[1] - 0.02, Ch[2] - 0.10],
      [sgn * 0.12, Sp[1], Sp[2] - 0.05],
      [sgn * 0.10, Hp[1] + 0.02, Hp[2] + 0.02],
    ], [0.016, 0.018, 0.014], 0.02), { k: 0.02, mat: 2, color: muscleCol, rough: 0.35, bone: 'spine' });
    torso.add(tube([
      [sgn * 0.06, Ch[1] + 0.06, Ch[2] - 0.08],
      [sgn * 0.12, Ch[1] + 0.02, Ch[2] - 0.02],
      [sgn * 0.14, Ch[1] - 0.04, Ch[2] + 0.06],
    ], [0.014, 0.016, 0.012], 0.02), { k: 0.02, mat: 2, color: muscleCol, rough: 0.35, bone: 'chest' });
  }

  // -- patchy torn skin over the trunk (noise bias makes it appear / vanish)
  const skinRegion = ellipsoid(0.175, 0.155, 0.46).at(0, 0.82, -0.10);
  const skinOf = ellipsoid(0.16, 0.14, 0.42).at(0, 0.82, -0.10);
  const skinBias = function (x, y, z) { return 0.004 + fbm3(x * 12, y * 12, z * 12, 3) * 0.011; };
  torso.wrap(skinRegion, { of: skinOf, bias: skinBias, thick: 0.004, off: 0.002, k: 0.006, mat: 1, color: skinCol, rough: 0.60, bone: 'spine' });

  // -- tattered clothing remnant around the hips
  const clothRegion = ellipsoid(0.175, 0.135, 0.19).at(0, 0.78, -0.50);
  const clothOf = ellipsoid(0.16, 0.12, 0.16).at(0, 0.80, -0.50);
  const clothBias = function (x, y, z) { return 0.006 + fbm3(x * 15, y * 15, z * 15, 3) * 0.013; };
  torso.wrap(clothRegion, { of: clothOf, bias: clothBias, thick: 0.005, off: 0.003, k: 0.008, mat: 21, color: clothCol, rough: 0.90, bone: 'hips' });

  // -- a few strings of hair on the back / neck
  const rng = rngFrom(77);
  for (let i = 0; i < 6; i++) {
    const x = (rng() - 0.5) * 0.16;
    const z = -0.10 + (rng() - 0.5) * 0.30;
    const y = 0.94 + rng() * 0.02;
    const len = 0.04 + rng() * 0.05;
    torso.add(tube([
      [x, y, z],
      [x + (rng() - 0.5) * 0.02, y - len * 0.5, z - 0.01],
      [x + (rng() - 0.5) * 0.03, y - len, z - 0.02],
    ], [0.002, 0.0015, 0.0008], 0.002), { k: 0.003, mat: 15, color: [0.08, 0.06, 0.05], rough: 0.60, bone: 'spine' });
  }

  torso.displace(function (x, y, z, d) { return fbm3(x * 30, y * 30, z * 30, 3) * 0.002; }, 0.002);
  torso.paint(paint);

  // ============================ HEAD ======================================
  const head = sc.part('head', { bone: 'head', res: 0.005, tris: 9000, simplifyError: 0.002 });
  const hc = [Hd[0], Hd[1] + 0.02, Hd[2] + 0.04]; // cranium centre [0,0.88,0.72]

  // elongated cranium + forehead + brow
  head.add(ellipsoid(0.075, 0.075, 0.12).at(hc[0], hc[1], hc[2]), { k: 0.03, mat: 1, color: skinCol, rough: 0.55, bone: 'head' });
  head.add(ellipsoid(0.060, 0.040, 0.060).at(0, 0.90, 0.78), { k: 0.02, mat: 1, color: skinCol, rough: 0.55, bone: 'head' });
  head.add(cone([-0.05, 0.90, 0.80], [0.05, 0.90, 0.80], 0.012, 0.012), { k: 0.012, mat: 16, color: boneCol, rough: 0.50, bone: 'head' });
  // cheekbones / zygomatic arches
  for (const sgn of [1, -1]) {
    head.add(ellipsoid(0.020, 0.015, 0.030).at(sgn * 0.06, 0.85, 0.78), { k: 0.012, mat: 16, color: boneCol, rough: 0.50, bone: 'head' });
    head.add(tube([[sgn * 0.06, 0.85, 0.78], [sgn * 0.07, 0.84, 0.74], [sgn * 0.05, 0.83, 0.72]], [0.008, 0.007, 0.006], 0.006),
      { k: 0.008, mat: 16, color: boneCol, rough: 0.50, bone: 'head' });
  }
  // deep eye sockets, pale eyes recessed inside
  for (const sgn of [1, -1]) {
    head.sub(sphere(0.022).at(sgn * 0.04, 0.88, 0.80), { k: 0.008, mat: 1, color: [0.20, 0.14, 0.13], rough: 0.70, bone: 'head' });
  }
  for (const sgn of [1, -1]) {
    head.add(sphere(0.013).at(sgn * 0.04, 0.88, 0.79), { k: 0.004, mat: 0, color: [0.80, 0.80, 0.75], rough: 0.20, emit: 0.10, bone: 'head' });
  }
  // nasal aperture
  head.sub(ellipsoid(0.015, 0.020, 0.020).at(0, 0.85, 0.85), { k: 0.006, mat: 1, color: [0.20, 0.12, 0.11], rough: 0.70, bone: 'head' });
  // elongated muzzle / maxilla
  head.add(ellipsoid(0.050, 0.035, 0.070).at(0, 0.82, 0.86), { k: 0.015, mat: 16, color: boneCol, rough: 0.50, bone: 'head' });
  // open mouth cavity (wet)
  head.sub(ellipsoid(0.050, 0.035, 0.060).at(0, 0.80, 0.86), { k: 0.010, mat: 2, color: [0.25, 0.06, 0.06], rough: 0.55, bone: 'jaw' });
  // upper teeth (thin, pointing down) + long canines
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const x = lerp(-0.040, 0.040, t);
    const z = 0.885 + 0.010 * Math.cos((t - 0.5) * Math.PI);
    head.add(cone([x, 0.805, z], [x, 0.785, z], 0.0030, 0.0008), { k: 0.002, mat: 16, color: toothCol, rough: 0.30, bone: 'head' });
  }
  for (const sgn of [1, -1]) {
    head.add(cone([sgn * 0.030, 0.805, 0.895], [sgn * 0.028, 0.770, 0.895], 0.0045, 0.0008), { k: 0.002, mat: 16, color: toothCol, rough: 0.30, bone: 'head' });
  }
  // dropped split mandible (U) full of thin upward teeth
  const jawPts = [
    [-0.060, 0.78, 0.76],
    [-0.050, 0.75, 0.82],
    [0, 0.74, 0.87],
    [0.050, 0.75, 0.82],
    [0.060, 0.78, 0.76],
  ];
  head.add(tube(jawPts, [0.012, 0.014, 0.016, 0.014, 0.012], 0.01), { k: 0.012, mat: 16, color: boneCol, rough: 0.50, bone: 'jaw' });
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const x = lerp(-0.045, 0.045, t);
    const z = 0.875 + 0.010 * Math.cos((t - 0.5) * Math.PI);
    head.add(cone([x, 0.755, z], [x, 0.775, z], 0.0030, 0.0008), { k: 0.002, mat: 16, color: toothCol, rough: 0.30, bone: 'jaw' });
  }
  for (const sgn of [1, -1]) {
    head.add(cone([sgn * 0.032, 0.755, 0.885], [sgn * 0.030, 0.788, 0.885], 0.0045, 0.0008), { k: 0.002, mat: 16, color: toothCol, rough: 0.30, bone: 'jaw' });
  }
  // torn skin over the skull, patchy, showing bone
  const skullRegion = ellipsoid(0.082, 0.082, 0.13).at(hc[0], hc[1], hc[2]);
  const skullOf = ellipsoid(0.075, 0.075, 0.12).at(hc[0], hc[1], hc[2]);
  const skullBias = function (x, y, z) { return 0.003 + fbm3(x * 20, y * 20, z * 20, 3) * 0.012; };
  head.wrap(skullRegion, { of: skullOf, bias: skullBias, thick: 0.004, off: 0.002, k: 0.006, mat: 1, color: skinCol, rough: 0.55, bone: 'head' });
  // a few hair strings
  for (let i = 0; i < 6; i++) {
    const a = rng() * TAU;
    const ox = Math.cos(a) * 0.05, oz = Math.sin(a) * 0.05;
    const top = [ox, 0.94, 0.70 + oz];
    const mid = [ox * 1.1, 0.88, 0.70 + oz * 1.1 - 0.02];
    const bot = [ox * 1.2, 0.80 - rng() * 0.05, 0.70 + oz * 1.2 - 0.03];
    head.add(tube([top, mid, bot], [0.002, 0.0015, 0.0008], 0.002), { k: 0.003, mat: 15, color: [0.08, 0.06, 0.05], rough: 0.60, bone: 'head' });
  }
  head.displace(function (x, y, z, d) { return noise3(x * 90, y * 90, z * 90) * 0.0008; }, 0.0008);
  head.paint(paint);

  // ============================ FORELIMBS =================================
  const fore = sc.part('forelimbs', { bone: 'upperArmL', res: 0.007, tris: 12000, simplifyError: 0.002 });
  const UA = SM.upperArmL.pos, FA = SM.forearmL.pos, HA = SM.handL.pos;

  // shoulder + upper arm + scapula connection
  fore.add(ellipsoid(0.070, 0.080, 0.070).at(UA[0], UA[1], UA[2]), { k: 0.03, mat: 2, color: fleshCol, rough: 0.35, bone: 'upperArmL', mirror: true });
  fore.add(cone(UA, FA, 0.055, 0.042), { k: 0.03, mat: 2, color: fleshCol, rough: 0.35, bone: 'upperArmL', mirror: true });
  fore.add(ellipsoid(0.060, 0.070, 0.060).at(UA[0], UA[1] + 0.03, UA[2] - 0.02), { k: 0.02, mat: 16, color: boneCol, rough: 0.50, bone: 'upperArmL', mirror: true });
  // biceps / triceps sinews
  fore.add(tube([vlerp(UA, FA, 0.15), vlerp(UA, FA, 0.5), vlerp(UA, FA, 0.85)], [0.020, 0.024, 0.016], 0.015),
    { k: 0.015, mat: 2, color: muscleCol, rough: 0.35, bone: 'upperArmL', mirror: true });
  // elbow + olecranon
  fore.add(sphere(0.045).at(FA[0], FA[1], FA[2]), { k: 0.02, mat: 2, color: deepCol, rough: 0.40, bone: 'forearmL', mirror: true });
  fore.add(sphere(0.025).at(FA[0], FA[1] + 0.02, FA[2] - 0.02), { k: 0.01, mat: 16, color: boneCol, rough: 0.50, bone: 'forearmL', mirror: true });
  // forearm + radius/ulna + sinew
  fore.add(cone(FA, HA, 0.042, 0.026), { k: 0.025, mat: 2, color: fleshCol, rough: 0.35, bone: 'forearmL', mirror: true });
  fore.add(tube([FA, vlerp(FA, HA, 0.5), HA], [0.012, 0.010, 0.008], 0.008), { k: 0.01, mat: 16, color: boneCol, rough: 0.50, bone: 'forearmL', mirror: true });
  fore.add(tube([vlerp(FA, HA, 0.1), vlerp(FA, HA, 0.5), vlerp(FA, HA, 0.9)], [0.014, 0.016, 0.010], 0.012),
    { k: 0.012, mat: 2, color: muscleCol, rough: 0.35, bone: 'forearmL', mirror: true });
  // wrist
  fore.add(sphere(0.028).at(HA[0], HA[1], HA[2]), { k: 0.015, mat: 2, color: deepCol, rough: 0.40, bone: 'handL', mirror: true });

  // ---- HAND: palm/metacarpals -> 4 fingers (3 phalanges) -> hooked claws to y=0
  const knuckleC = [HA[0], 0.034, 0.42];
  fore.add(cone(HA, knuckleC, 0.030, 0.040), { k: 0.015, mat: 2, color: deepCol, rough: 0.35, bone: 'handL', mirror: true });
  for (let i = 0; i < 4; i++) {
    const splay = (i - 1.5) * 0.022;
    const x0 = HA[0] + splay;
    const kn = [x0, 0.034, 0.42];
    const j1 = [x0 + splay * 0.2, 0.026, 0.47];
    const j2 = [x0 + splay * 0.4, 0.018, 0.515];
    const tip = [x0 + splay * 0.6, 0.012, 0.55];
    // metacarpal bone from wrist to knuckle
    fore.add(tube([[HA[0] + splay * 0.3, HA[1] - 0.01, HA[2] + 0.02], kn], [0.008, 0.007], 0.006),
      { k: 0.006, mat: 16, color: boneCol, rough: 0.50, bone: 'handL', mirror: true });
    // finger flesh (3 segments)
    fore.add(cone(kn, j1, 0.011, 0.010), { k: 0.006, mat: 2, color: deepCol, rough: 0.35, bone: 'fingersL', mirror: true });
    fore.add(cone(j1, j2, 0.010, 0.009), { k: 0.006, mat: 2, color: deepCol, rough: 0.35, bone: 'fingersL', mirror: true });
    fore.add(cone(j2, tip, 0.009, 0.008), { k: 0.006, mat: 2, color: deepCol, rough: 0.35, bone: 'fingersL', mirror: true });
    // knuckle / joint bones + phalanges
    fore.add(sphere(0.012).at(kn[0], kn[1], kn[2]), { k: 0.004, mat: 16, color: boneCol, rough: 0.50, bone: 'fingersL', mirror: true });
    fore.add(sphere(0.011).at(j1[0], j1[1], j1[2]), { k: 0.004, mat: 16, color: boneCol, rough: 0.50, bone: 'fingersL', mirror: true });
    fore.add(sphere(0.010).at(j2[0], j2[1], j2[2]), { k: 0.004, mat: 16, color: boneCol, rough: 0.50, bone: 'fingersL', mirror: true });
    fore.add(tube([kn, j1, j2, tip], [0.005, 0.0045, 0.004, 0.003], 0.004), { k: 0.004, mat: 16, color: boneCol, rough: 0.50, bone: 'fingersL', mirror: true });
    // hooked claw: base at fingertip, curves forward-down, point touches y=0
    const cx = tip[0];
    const clawPts = [
      [cx, tip[1], tip[2]],
      [cx, 0.005, tip[2] + 0.025],
      [cx, 0.0, tip[2] + 0.012],
    ];
    fore.add(tube(clawPts, [0.008, 0.005, 0.001], 0.006), { k: 0.004, mat: 16, color: boneCol, rough: 0.35, bone: 'fingersL', mirror: true });
  }
  fore.displace(function (x, y, z, d) { return fbm3(x * 35, y * 35, z * 35, 3) * 0.0015; }, 0.0015);
  fore.paint(paint);

  // ============================ HIND LEGS =================================
  const hind = sc.part('hindlegs', { bone: 'thighL', res: 0.007, tris: 8000, simplifyError: 0.002 });
  const TH = SM.thighL.pos, SH = SM.shinL.pos, FT = SM.footL.pos;

  // hip + thigh + greater trochanter
  hind.add(ellipsoid(0.090, 0.100, 0.100).at(TH[0], TH[1], TH[2]), { k: 0.03, mat: 2, color: fleshCol, rough: 0.35, bone: 'thighL', mirror: true });
  hind.add(cone(TH, SH, 0.095, 0.060), { k: 0.03, mat: 2, color: fleshCol, rough: 0.35, bone: 'thighL', mirror: true });
  hind.add(ellipsoid(0.050, 0.060, 0.050).at(TH[0], TH[1] + 0.02, TH[2]), { k: 0.02, mat: 16, color: boneCol, rough: 0.50, bone: 'thighL', mirror: true });
  // quadriceps / hamstring sinews
  hind.add(tube([vlerp(TH, SH, 0.15), vlerp(TH, SH, 0.5), vlerp(TH, SH, 0.85)], [0.022, 0.026, 0.018], 0.015),
    { k: 0.015, mat: 2, color: muscleCol, rough: 0.35, bone: 'thighL', mirror: true });
  // knee + patella
  hind.add(sphere(0.055).at(SH[0], SH[1], SH[2]), { k: 0.02, mat: 2, color: deepCol, rough: 0.40, bone: 'shinL', mirror: true });
  hind.add(ellipsoid(0.030, 0.030, 0.020).at(SH[0], SH[1] + 0.01, SH[2] + 0.03), { k: 0.01, mat: 16, color: boneCol, rough: 0.50, bone: 'shinL', mirror: true });
  // shin + tibia + calf
  hind.add(cone(SH, FT, 0.050, 0.028), { k: 0.025, mat: 2, color: fleshCol, rough: 0.35, bone: 'shinL', mirror: true });
  hind.add(tube([SH, FT], [0.014, 0.010], 0.01), { k: 0.01, mat: 16, color: boneCol, rough: 0.50, bone: 'shinL', mirror: true });
  const calfC = vlerp(SH, FT, 0.35);
  hind.add(ellipsoid(0.045, 0.070, 0.050).at(calfC[0], calfC[1], calfC[2] - 0.02), { k: 0.02, mat: 2, color: muscleCol, rough: 0.35, bone: 'shinL', mirror: true });
  // ankle + calcaneus
  hind.add(sphere(0.030).at(FT[0], FT[1], FT[2]), { k: 0.015, mat: 2, color: deepCol, rough: 0.40, bone: 'footL', mirror: true });
  hind.add(ellipsoid(0.030, 0.040, 0.030).at(FT[0], FT[1] - 0.02, FT[2] - 0.03), { k: 0.01, mat: 16, color: boneCol, rough: 0.50, bone: 'footL', mirror: true });

  // ---- FOOT: metatarsal -> ball -> 3 toes -> hooked claws to y=0
  const ball = [FT[0], 0.04, -0.53];
  hind.add(cone(FT, ball, 0.028, 0.032), { k: 0.015, mat: 2, color: deepCol, rough: 0.35, bone: 'footL', mirror: true });
  for (let i = 0; i < 3; i++) {
    const splay = (i - 1) * 0.024;
    const x0 = FT[0] + splay;
    const t0 = [x0, 0.038, -0.52];
    const t1 = [x0 + splay * 0.2, 0.022, -0.46];
    const tip = [x0 + splay * 0.4, 0.014, -0.41];
    hind.add(cone(t0, t1, 0.012, 0.011), { k: 0.006, mat: 2, color: deepCol, rough: 0.35, bone: 'toeL', mirror: true });
    hind.add(cone(t1, tip, 0.011, 0.010), { k: 0.006, mat: 2, color: deepCol, rough: 0.35, bone: 'toeL', mirror: true });
    hind.add(sphere(0.012).at(t0[0], t0[1], t0[2]), { k: 0.004, mat: 16, color: boneCol, rough: 0.50, bone: 'toeL', mirror: true });
    hind.add(tube([t0, t1, tip], [0.005, 0.0045, 0.0035], 0.004), { k: 0.004, mat: 16, color: boneCol, rough: 0.50, bone: 'toeL', mirror: true });
    const cx = tip[0];
    const clawPts = [
      [cx, tip[1], tip[2]],
      [cx, 0.005, tip[2] + 0.025],
      [cx, 0.0, tip[2] + 0.012],
    ];
    hind.add(tube(clawPts, [0.008, 0.005, 0.001], 0.006), { k: 0.004, mat: 16, color: boneCol, rough: 0.35, bone: 'toeL', mirror: true });
  }
  hind.displace(function (x, y, z, d) { return fbm3(x * 35, y * 35, z * 35, 3) * 0.0015; }, 0.0015);
  hind.paint(paint);

  return sc;
}
export default build;
