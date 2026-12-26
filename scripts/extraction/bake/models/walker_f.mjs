// Infected woman — 1.66 m. Night-shift nurse: blood-soaked blouse, dark skirt,
// tangled long hair partly over the face, torn cheek, gnawed forearm.
// Offline baker input. Node 22 ESM, no DOM, no three.js. Metres, Y up, +Z front.
import {
  TAU, clamp, lerp, smin,
  sphere, ellipsoid, capsule, cone, box, torus, tube, fn, noise3,
} from '../sdf.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import { Sculpt } from '../sculpt.mjs';
import * as H from './_human.mjs';

export const NAME = 'walker_f';
export const HEIGHT = 1.66;
const K = 0.92;
const ARM = new Set(['clavL', 'clavR', 'upperArmL', 'upperArmR', 'forearmL', 'forearmR', 'handL', 'handR', 'fingersL', 'fingersR']);
const LEG = new Set(['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR', 'toeL', 'toeR']);

/* ============================== helpers ============================== */
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vscale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
const vnorm = (a) => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const vlerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function mulberry32(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ripShape(c, r, seed, o) {
  o = o || {};
  const amp = o.amp === undefined ? 0.010 : o.amp;
  const freq = o.freq === undefined ? 34 : o.freq;
  const sy = o.stretch === undefined ? 1.4 : o.stretch;
  const base = ellipsoid(r[0], r[1], r[2]);
  const R = Math.hypot(r[0], r[1] * sy, r[2]) + amp * 1.5;
  return fn(function (x, y, z) {
    const nx = x - c[0], ny = y - c[1], nz = z - c[2];
    const w = noise3(nx * freq + seed * 1.7, ny * freq * 0.55 + seed, nz * freq + seed * 2.3) * amp
      + noise3(nx * freq * 2.7, ny * freq * 1.5, nz * freq * 2.7 + seed) * amp * 0.4;
    return base.dist(nx, ny / sy, nz) + w;
  }, c, R);
}

function ripFlaps(part, list, col, mat, seed) {
  const rng = mulberry32(seed);
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const w = f.w || 0.03, len = f.len || 0.05;
    const bone = f.bone || 'spine';
    part.add(box(w / 2, len / 2, 0.0035, 0.002).rot(f.rx || 0, f.ry || 0, f.rz || 0)
      .at(f.p[0], f.p[1] - len * 0.4, f.p[2]),
      { k: 0.004, mat, color: col, rough: 0.9, bone });
    for (let t = 0; t < 2; t++) {
      const tx = f.p[0] + (rng() - 0.5) * w, ty = f.p[1] - len * 0.85, tz = f.p[2] + 0.002;
      part.add(capsule([tx, ty, tz], [tx + (rng() - 0.5) * 0.01, ty - 0.012 - rng() * 0.01, tz + 0.002], 0.0012),
        { k: 0.002, mat, color: [col[0] * 1.1, col[1] * 1.1, col[2] * 1.1], rough: 0.9, bone });
    }
  }
}

// gnawed left forearm: flesh carved away, radius and ulna exposed
function gnawForearm(part, o) {
  const skel = o.skel, S = o.S;
  const fa = skel.forearmL.pos, ha = skel.handL.pos;
  const dir = vnorm(vsub(ha, fa));
  const front = vnorm(vcross(dir, [0, 1, 0]));
  const side = vnorm(vcross(dir, front));
  const a = vadd(fa, vscale(front, 0.026 * S));
  const b = vadd(ha, vscale(front, 0.026 * S));
  part.sub(capsule(a, b, 0.030 * S), { k: 0.008, mat: 2, color: [0.36, 0.06, 0.06], rough: 0.6, bone: 'forearmL' });
  const boneCol = [0.74, 0.68, 0.54];
  for (const off of [-0.013 * S, 0.013 * S]) {
    const p = vadd(fa, vscale(side, off)), q = vadd(ha, vscale(side, off));
    part.add(capsule(p, q, 0.0062 * S), { k: 0.004, mat: 16, color: boneCol, rough: 0.45, bone: 'forearmL' });
    part.add(sphere(0.0085 * S).at(p[0], p[1], p[2]), { k: 0.003, mat: 16, color: boneCol, rough: 0.4, bone: 'forearmL' });
    part.add(sphere(0.0080 * S).at(q[0], q[1], q[2]), { k: 0.003, mat: 16, color: boneCol, rough: 0.4, bone: 'forearmL' });
  }
  const rng = mulberry32(5150);
  for (let i = 0; i < 7; i++) {
    const t = 0.12 + rng() * 0.76;
    const c = vlerp(fa, ha, t);
    const ang = rng() * TAU;
    const c2 = vadd(c, vadd(vscale(front, Math.cos(ang) * 0.030 * S), vscale(side, Math.sin(ang) * 0.030 * S)));
    part.add(ellipsoid(0.010 * S, 0.014 * S, 0.010 * S).at(c2[0], c2[1], c2[2]), { k: 0.004, mat: 2, color: [0.40, 0.08, 0.08], rough: 0.55, bone: 'forearmL' });
  }
}

/* ============================== skeleton ============================== */
export function makeSkeleton() {
  return scaleSkeleton(HUMANOID, (n, p) => {
    let x = p[0] * K, y = p[1] * K, z = p[2] * K;
    if (ARM.has(n)) x *= 0.88;
    else if (LEG.has(n)) x *= 1.06;
    return [x, y, z];
  });
}

export function makeSockets(bones) {
  const skel = H.skelMap(bones);
  const idx = Object.create(null);
  for (let i = 0; i < bones.length; i++) idx[bones[i].name] = i;
  const gL = H.handGrip(skel, 'L');
  const gR = H.handGrip(skel, 'R');
  return {
    head: { bone: 'head', pos: [0, 0.06, 0] },
    mouth: { bone: 'jaw', pos: [0, 0.0, 0.07] },
    handL: { bone: 'handL', pos: vsub(gL.center, bones[idx.handL].pos) },
    handR: { bone: 'handR', pos: vsub(gR.center, bones[idx.handR].pos) },
  };
}

/* ============================== build ============================== */
const BUILD = { muscle: 0.25, fat: 0.38, gaunt: 0.35 };
const SKIN = [0.66, 0.50, 0.42];

export function build(SculptClass = Sculpt, opts = {}) {
  const bones = makeSkeleton();
  const skel = H.skelMap(bones);
  const S = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const sc = new SculptClass(NAME, { skeleton: bones, sockets: makeSockets(bones), aoScale: 1.0 });

  const Hp = skel.hips.pos, Sp = skel.spine.pos, Ch = skel.chest.pos, Nk = skel.neck.pos, Hd = skel.head.pos;
  const uaL = skel.upperArmL.pos;
  const thL = skel.thighL.pos, shL = skel.shinL.pos;
  const thR = skel.thighR.pos, shR = skel.shinR.pos, ftR = skel.footR.pos;

  /* ---------------- body / skin ---------------- */
  const body = sc.part('body', { res: 0.006, tris: 8000, bone: 'spine', weightSoft: 0.03 });
  H.buildBody(body, { skel, seed: 41, build: BUILD, color: SKIN, mat: 0, rough: 0.55 });
  const scratch = (a, b, w, d) => body.groove(capsule(a, b, 0.003 * S), { width: w * S, depth: d * S, k: 0.003, mat: 2, color: [0.40, 0.08, 0.08], rough: 0.6, bone: 'shinL' });
  scratch([thL[0] + 0.03 * S, thL[1] - 0.05 * S, thL[2] + 0.07 * S], [shL[0] + 0.02 * S, shL[1] + 0.06 * S, shL[2] + 0.05 * S], 0.006, 0.004);
  scratch([shR[0] - 0.02 * S, shR[1] - 0.02 * S, shR[2] + 0.05 * S], [ftR[0] - 0.01 * S, ftR[1] + 0.06 * S, ftR[2] + 0.03 * S], 0.005, 0.003);
  scratch([thR[0] - 0.04 * S, thR[1] - 0.10 * S, thR[2] + 0.06 * S], [shR[0] - 0.03 * S, shR[1] + 0.10 * S, shR[2] + 0.05 * S], 0.005, 0.003);
  gnawForearm(body, { skel, S });
  body.paint(H.paintSkin({ skel, zombie: 1, sex: 'f', skin: SKIN }));
  body.paint(H.paintBlood({ amount: 0.8 }));
  body.paint(H.paintDirt({ amount: 0.8 }));

  /* ---------------- head + fine teeth ---------------- */
  const teeth = sc.part('teeth', { res: 0.0012, tris: 2500, bone: 'jaw', weightSoft: 0.01 });
  const head = sc.part('head', { res: 0.0024, tris: 11000, bone: 'head', weightSoft: 0.02 });
  H.buildHead(head, {
    skel, seed: 51, sex: 'f', gaunt: 0.35, age: 0.25, zombie: 1.0,
    jawOpen: 0.012, lipless: true, tornCheek: 'L', teethPart: teeth,
    hair: { style: 'long', color: [0.10, 0.08, 0.06] },
    skin: [0.66, 0.50, 0.42], eyeColor: [0.84, 0.84, 0.80],
  });
  // tangled strands falling across the face
  {
    const rng = mulberry32(919);
    const hairCol = [0.10, 0.08, 0.06];
    for (let i = 0; i < 5; i++) {
      const sx = (rng() - 0.5) * 0.10 * S;
      const top = [Hd[0] + sx * 0.6, Hd[1] + 0.165 * S, Hd[2] + 0.02 * S];
      const mid = [Hd[0] + sx, Hd[1] + 0.10 * S, Hd[2] + 0.085 * S];
      const bot = [Hd[0] + sx * 1.3, Hd[1] + 0.01 * S - rng() * 0.04 * S, Hd[2] + 0.075 * S];
      head.add(tube([top, mid, bot], [0.006 * S, 0.005 * S, 0.003 * S], 0.004),
        { k: 0.006, mat: 15, color: hairCol, rough: 0.6, bone: 'head' });
    }
  }
  head.paint(H.paintSkin({ skel, zombie: 1, sex: 'f', skin: [0.66, 0.50, 0.42] }));
  head.paint(H.paintBlood({ amount: 0.75 }));
  head.paint(H.paintDirt({ amount: 0.55 }));
  teeth.paint(H.paintDirt({ amount: 0.4 }));

  /* ---------------- hands ---------------- */
  const handL = sc.part('handL', { res: 0.0026, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  H.buildHand(handL, { skel, side: 'L', pose: 'claw', seed: 61, color: [0.64, 0.48, 0.40], mat: 0, rough: 0.55 });
  handL.paint(H.paintSkin({ skel, zombie: 1, skin: [0.64, 0.48, 0.40] }));
  handL.paint(H.paintBlood({ amount: 0.85 }));
  handL.paint(H.paintDirt({ amount: 0.6 }));

  const handR = sc.part('handR', { res: 0.0026, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  H.buildHand(handR, { skel, side: 'R', pose: 'relaxed', seed: 62, color: [0.64, 0.48, 0.40], mat: 0, rough: 0.55 });
  handR.paint(H.paintSkin({ skel, zombie: 1, skin: [0.64, 0.48, 0.40] }));
  handR.paint(H.paintBlood({ amount: 0.5 }));
  handR.paint(H.paintDirt({ amount: 0.6 }));

  /* ---------------- cloth ---------------- */
  const cloth = sc.part('cloth', { res: 0.005, tris: 12000, bone: 'spine', weightSoft: 0.03 });
  const blouseCol = [0.72, 0.75, 0.78];
  const blouseLight = [0.78, 0.80, 0.82];
  const skirtCol = [0.20, 0.20, 0.24];

  // blood-soaked nurse blouse, short sleeves, open collar
  H.clothLayer(cloth, {
    skel, kind: 'shirt', build: BUILD, color: blouseCol, mat: 21, rough: 0.85,
    thickness: 0.005, looseness: 0.010, sleeves: 0.35, torn: 0.15, seed: 81, bone: 'spine',
  });
  for (const sgn of [1, -1]) {
    cloth.add(box(0.034 * S, 0.046 * S, 0.006 * S, 0.004 * S)
      .rot(0.55, sgn * 0.45, sgn * 0.22).at(sgn * 0.046 * S, Nk[1] - 0.028 * S, Nk[2] + 0.074 * S),
      { k: 0.006, mat: 21, color: blouseLight, rough: 0.85, bone: 'chest' });
  }
  // button placket
  cloth.add(box(0.014 * S, 0.140 * S, 0.005 * S, 0.003 * S).at(0, Ch[1] - 0.030 * S, Ch[2] + 0.110 * S),
    { k: 0.004, mat: 21, color: [0.68, 0.71, 0.74], rough: 0.85, bone: 'chest' });
  for (let i = 0; i < 4; i++) {
    cloth.add(sphere(0.0045 * S).at(0, Ch[1] + 0.045 * S - i * 0.042 * S, Ch[2] + 0.115 * S),
      { k: 0.002, mat: 11, color: [0.40, 0.40, 0.42], rough: 0.4, metal: 0.5, bone: 'chest' });
  }
  // faded nurse badge on the left chest
  cloth.add(box(0.030 * S, 0.018 * S, 0.004 * S, 0.002 * S).at(0.070 * S, Ch[1] + 0.060 * S, Ch[2] + 0.112 * S),
    { k: 0.003, mat: 21, color: [0.85, 0.85, 0.86], rough: 0.6, bone: 'chest' });
  cloth.add(box(0.016 * S, 0.004 * S, 0.005 * S, 0.001 * S).at(0.070 * S, Ch[1] + 0.060 * S, Ch[2] + 0.115 * S),
    { k: 0.002, mat: 2, color: [0.55, 0.10, 0.10], rough: 0.6, bone: 'chest' });
  cloth.add(box(0.004 * S, 0.016 * S, 0.005 * S, 0.001 * S).at(0.070 * S, Ch[1] + 0.060 * S, Ch[2] + 0.115 * S),
    { k: 0.002, mat: 2, color: [0.55, 0.10, 0.10], rough: 0.6, bone: 'chest' });

  // blouse torn open at the right shoulder / upper chest (irregular rip + flaps)
  const shoulderRipC = [uaL[0] * 0.4, Ch[1] + 0.10 * S, 0.090 * S];
  cloth.sub(ripShape(shoulderRipC, [0.060 * S, 0.070 * S, 0.080 * S], 41, { stretch: 1.3 }), { k: 0.006 });
  ripFlaps(cloth, [
    { p: [shoulderRipC[0] - 0.030 * S, shoulderRipC[1] - 0.060 * S, 0.110 * S], w: 0.026 * S, len: 0.050 * S, rz: 0.2, bone: 'chest' },
    { p: [shoulderRipC[0] + 0.028 * S, shoulderRipC[1] - 0.062 * S, 0.110 * S], w: 0.022 * S, len: 0.045 * S, rz: -0.25, bone: 'chest' },
  ], blouseCol, 21, 15);

  // dark knee-length skirt
  H.clothLayer(cloth, {
    skel, kind: 'skirt', build: BUILD, color: skirtCol, mat: 21, rough: 0.9,
    thickness: 0.006, looseness: 0.012, torn: 0.2, seed: 82, bone: 'hips',
  });
  // torn hem on one side: irregular rip + hanging flaps
  const wY = Sp[1] - 0.02 * S, kY = shL[1] + 0.06 * S;
  const hemC = [-0.20 * S, kY + 0.02 * S, 0.06 * S];
  cloth.sub(ripShape(hemC, [0.070 * S, 0.060 * S, 0.070 * S], 51, { stretch: 1.2 }), { k: 0.006 });
  ripFlaps(cloth, [
    { p: [hemC[0] - 0.030 * S, hemC[1] - 0.040 * S, hemC[2] + 0.02 * S], w: 0.030 * S, len: 0.050 * S, rz: 0.2, bone: 'hips' },
    { p: [hemC[0] + 0.020 * S, hemC[1] - 0.045 * S, hemC[2] + 0.02 * S], w: 0.026 * S, len: 0.060 * S, rz: -0.2, bone: 'hips' },
    { p: [hemC[0] + 0.045 * S, hemC[1] - 0.035 * S, hemC[2] + 0.01 * S], w: 0.020 * S, len: 0.040 * S, rz: 0.3, bone: 'hips' },
  ], skirtCol, 21, 16);

  cloth.paint(H.paintCloth({ sun: 0.7 }));
  cloth.paint(H.paintBlood({ amount: 1.0 }));
  cloth.paint(H.paintDirt({ amount: 0.95 }));

  /* ---------------- shoes ---------------- */
  const shoes = sc.part('shoes', { res: 0.004, tris: 3000, bone: 'footL', weightSoft: 0.02 });
  H.buildBoot(shoes, 'L', { skel, kind: 'shoe', color: [0.20, 0.16, 0.14], height: 0.08 });
  H.buildBoot(shoes, 'R', { skel, kind: 'shoe', color: [0.20, 0.16, 0.14], height: 0.08 });
  shoes.paint(H.paintDirt({ amount: 1.0 }));
  shoes.paint(H.paintBlood({ amount: 0.5 }));

  return sc;
}

export const sculpt = build;
export default build;
