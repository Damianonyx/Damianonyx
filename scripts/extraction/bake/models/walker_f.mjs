// Infected woman — 1.66 m. Night-shift nurse turned: pale-yellow dress with a
// long tattered hem in irregular points, dirty grey cardigan, LONG dark hair
// (thick sheets to the shoulders), bare bloody feet. No floating knee pieces,
// no thin face strands. Colours LINEAR in the paint hook. Bones/sockets fixed.
import {
  TAU, clamp, lerp, smin,
  sphere, ellipsoid, capsule, cone, box, torus, tube, strap, fn, noise3, fbm3, ridge3,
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
const S2L = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const C = (r, g, b) => [S2L(r), S2L(g), S2L(b)];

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
function infectedPaint(skel) {
  const Hd = skel.head.pos, s = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const eyeL = [Hd[0] + 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0775 * s];
  const eyeR = [Hd[0] - 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0775 * s];
  const mouth = [Hd[0], Hd[1] + 0.045 * s, Hd[2] + 0.10 * s];
  const gG = [0.160, 0.185, 0.130], pu = [0.140, 0.090, 0.150];
  const vn = [0.065, 0.050, 0.100], sk = [0.050, 0.036, 0.045];
  return function (x, y, z, v) {
    if (v == null || (v.mat !== 0 && v.mat !== 1)) return;
    if (v.rough !== undefined && v.rough < 0.12) return;
    let r = v.r, g = v.g, b = v.b;
    const m = fbm3(x * 16, y * 16, z * 16, 4) * 0.5 + 0.5;
    const tt = 0.5 + 0.5 * Math.sin(m * 6.0);
    const t = 0.55 * m;
    r = lerp(r, lerp(gG[0], pu[0], tt), t); g = lerp(g, lerp(gG[1], pu[1], tt), t); b = lerp(b, lerp(gG[2], pu[2], tt), t);
    const vein = ridge3(x * 45, y * 45, z * 45, 3);
    if (vein > 0.72) { const vt = clamp((vein - 0.72) * 2.5, 0, 1) * 0.6; r = lerp(r, vn[0], vt); g = lerp(g, vn[1], vt); b = lerp(b, vn[2], vt); }
    const de = Math.exp(-Math.pow(Math.hypot(x - eyeL[0], y - eyeL[1], z - eyeL[2]) / (0.028 * s), 2));
    const de2 = Math.exp(-Math.pow(Math.hypot(x - eyeR[0], y - eyeR[1], z - eyeR[2]) / (0.028 * s), 2));
    const dm = Math.exp(-Math.pow(Math.hypot(x - mouth[0], y - mouth[1], z - mouth[2]) / (0.030 * s), 2));
    const dark = Math.max(de, de2, dm) * 0.7;
    r = lerp(r, sk[0], dark); g = lerp(g, sk[1], dark); b = lerp(b, sk[2], dark);
    const liv = clamp((0.9 - y) * 0.5, 0, 1) * 0.4;
    r = lerp(r, pu[0], liv); g = lerp(g, pu[1], liv); b = lerp(b, pu[2], liv);
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}
function bloodPaint(amount) {
  const blood = [0.080, 0.010, 0.008], dark = [0.030, 0.004, 0.004];
  return function (x, y, z, v) {
    if (v == null || (v.rough !== undefined && v.rough < 0.12)) return;
    const drip = fbm3(x * 22, y * 3, z * 22, 4) * 0.5 + 0.5;
    const patch = fbm3(x * 8, y * 8, z * 8, 3) * 0.5 + 0.5;
    const t = clamp(amount * Math.max(0, drip - 0.45) * 1.6, 0, 1);
    if (t > 0) {
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, blood[0], t); g = lerp(g, blood[1], t); b = lerp(b, blood[2], t);
      if (patch > 0.7) { r = lerp(r, dark[0], 0.5); g = lerp(g, dark[1], 0.5); b = lerp(b, dark[2], 0.5); }
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
      if (v.rough !== undefined) v.rough = clamp(v.rough - t * 0.25, 0, 1);
    }
  };
}
function grimePaint(amount) {
  const mud = [0.048, 0.038, 0.028];
  return function (x, y, z, v) {
    if (v == null || (v.rough !== undefined && v.rough < 0.12) || v.mat === 16) return;
    const h = clamp(y / 0.7, 0, 1);
    const n = fbm3(x * 14, y * 14, z * 14, 3) * 0.5 + 0.5;
    const t = amount * (1 - h) * (0.35 + 0.65 * n);
    if (t > 0) {
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, mud[0], t * 0.7); g = lerp(g, mud[1], t * 0.7); b = lerp(b, mud[2], t * 0.7);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
      if (v.rough !== undefined) v.rough = clamp(v.rough + t * 0.2, 0, 1);
    }
  };
}
// Dress wear.  Everything here is authored in sRGB 0-255 and converted with C()
// so the dress stops reading as lemon yellow: washed-out grey-beige base, a
// brown-grey dirt gradient up the lowest quarter of the skirt (noisy upper edge)
// and three large irregular OLD dried-blood patches (belly, left hip, hem).
function dressWearPaint(skel, hemY) {
  const dirt = C(74, 62, 50);
  const old = C(62, 18, 14);
  const Hp = skel.hips.pos, Ch = skel.chest.pos;
  const band = hemY + (Hp[1] - hemY) * 0.25;
  // three large irregular patches: [x, y, z, radius]
  const patches = [
    [0.000, Hp[1] + (Ch[1] - Hp[1]) * 0.45, 0.150, 0.085], // belly
    [0.150, Hp[1] - 0.020, 0.040, 0.075],                  // left hip
    [-0.055, hemY + 0.060, 0.090, 0.095],                  // hem
  ];
  return function (x, y, z, v) {
    if (v == null || v.mat !== 21) return;
    let r = v.r, g = v.g, b = v.b;
    // --- dirt gradient: 1 at the hem, 0 above the noisy band edge ---
    const n = fbm3(x * 11, y * 11, z * 11, 3) * 0.5 + 0.5;
    const edge = band + (n - 0.5) * 0.10;
    const t = clamp((edge - y) / 0.10, 0, 1) * (0.55 + 0.45 * n);
    if (t > 0) {
      r = lerp(r, dirt[0], t); g = lerp(g, dirt[1], t); b = lerp(b, dirt[2], t);
    }
    // --- old dried blood: large soft-edged irregular patches ---
    let pb = 0;
    for (let i = 0; i < patches.length; i++) {
      const p = patches[i];
      const d = Math.hypot(x - p[0], y - p[1], z - p[2]) / p[3];
      const w = fbm3(x * 26 + i * 7.3, y * 26, z * 26 - i * 3.1, 3) * 0.5 + 0.5;
      const e = clamp((1.0 + (w - 0.5) * 0.7 - d) / 0.35, 0, 1);
      if (e > pb) pb = e;
    }
    if (pb > 0) {
      const pt = pb * pb * (3 - 2 * pb) * 0.85;
      r = lerp(r, old[0], pt); g = lerp(g, old[1], pt); b = lerp(b, old[2], pt);
      if (v.rough !== undefined) v.rough = clamp(v.rough + pt * 0.1, 0, 1);
    }
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}
function driedBloodFace(skel) {
  const Hd = skel.head.pos, s = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const mouth = [Hd[0], Hd[1] + 0.045 * s, Hd[2] + 0.10 * s];
  const chin = [Hd[0], Hd[1] + 0.005 * s, Hd[2] + 0.085 * s];
  const col = [0.060, 0.008, 0.006];
  return function (x, y, z, v) {
    if (v == null || (v.mat !== 0 && v.mat !== 1 && v.mat !== 2)) return;
    const d = Math.min(Math.hypot(x - mouth[0], y - mouth[1], z - mouth[2]), Math.hypot(x - chin[0], y - chin[1], z - chin[2]));
    if (d < 0.05 * s) {
      const n = fbm3(x * 90, y * 90, z * 90, 3) * 0.5 + 0.5;
      const t = clamp((0.05 * s - d) / (0.05 * s), 0, 1) * n * 0.9;
      v.r = lerp(v.r, col[0], t); v.g = lerp(v.g, col[1], t); v.b = lerp(v.b, col[2], t);
    }
  };
}
function raggedCut(part, y, amp, freq, seed) {
  part.sub(fn(function (x, yy, z) { return (yy - y) + amp * noise3(x * freq + seed, 0.5, z * freq - seed); }, [0, y, 0], 0.6), { k: 0.004 });
}
function flap(part, p, w, len, thick, col, mat, bone, rz) {
  part.add(box(w / 2, len / 2, thick / 2, 0.003).rot(0, 0, rz || 0).at(p[0], p[1] - len * 0.45, p[2]),
    { k: 0.004, mat, color: col, rough: 0.9, bone });
}
// thick hair sheet down the back / sides (>= 2 cells)
function hairSheet(part, pts, w, thick, col, bone) {
  part.add(strap(pts, w, thick, [0, 0, -1]), { k: 0.006, mat: 15, color: col, rough: 0.62, bone });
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
const SKIN = C(0.56, 0.52, 0.46);

export function build(SculptClass = Sculpt, opts = {}) {
  const bones = makeSkeleton();
  const skel = H.skelMap(bones);
  const S = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const sc = new SculptClass(NAME, { skeleton: bones, sockets: makeSockets(bones), aoScale: 1.0 });

  const Hp = skel.hips.pos, Sp = skel.spine.pos, Ch = skel.chest.pos, Nk = skel.neck.pos, Hd = skel.head.pos;
  const uaL = skel.upperArmL.pos;
  const thL = skel.thighL.pos, shL = skel.shinL.pos;
  const shR = skel.shinR.pos;

  /* ---------------- body / skin (bare feet) ---------------- */
  const body = sc.part('body', { res: 0.006, tris: 8000, bone: 'spine', weightSoft: 0.03 });
  H.buildBody(body, { skel, seed: 41, build: BUILD, color: SKIN, mat: 0, rough: 0.6 });
  H.buildBoot(body, 'L', { skel, kind: 'bare', color: C(0.54, 0.48, 0.42) });
  H.buildBoot(body, 'R', { skel, kind: 'bare', color: C(0.54, 0.48, 0.42) });
  // gnawed left forearm: flesh carved away, radius + ulna exposed
  {
    const fa = skel.forearmL.pos, ha = skel.handL.pos;
    const dir = vnorm(vsub(ha, fa));
    const front = vnorm(vcross(dir, [0, 1, 0]));
    const side = vnorm(vcross(dir, front));
    const a = vadd(fa, vscale(front, 0.026 * S)), b = vadd(ha, vscale(front, 0.026 * S));
    body.sub(capsule(a, b, 0.030 * S), { k: 0.008, mat: 2, color: C(0.36, 0.06, 0.06), rough: 0.6, bone: 'forearmL' });
    const boneCol = C(0.74, 0.68, 0.54);
    for (const off of [-0.013 * S, 0.013 * S]) {
      const p = vadd(fa, vscale(side, off)), q = vadd(ha, vscale(side, off));
      body.add(capsule(p, q, 0.0062 * S), { k: 0.004, mat: 16, color: boneCol, rough: 0.45, bone: 'forearmL' });
    }
  }
  // Hide the body under the clothes: the dress (skirt) covers pelvis + legs
  // down to its hem, the cardigan covers torso + arms.  Lower legs stay bare.
  H.coverBody(body, { skel, kind: 'skirt', legs: 1.0, hemY: shL[1] - 0.04 * S, build: BUILD, sex: 'f' });
  H.coverBody(body, { skel, kind: 'jacket', sleeves: 1.0, build: BUILD, sex: 'f' });
  body.paint(H.paintSkin({ skel, zombie: 0, sex: 'f', skin: SKIN }));
  body.paint(infectedPaint(skel));
  body.paint(bloodPaint(0.95));
  body.paint(grimePaint(0.85));

  /* ---------------- head + teeth (LONG dark hair) ---------------- */
  const teeth = sc.part('teeth', { res: 0.0012, tris: 2500, bone: 'jaw', weightSoft: 0.01 });
  const head = sc.part('head', { res: 0.0024, tris: 11000, bone: 'head', weightSoft: 0.02 });
  const hairCol = C(0.07, 0.05, 0.04);
  H.buildHead(head, {
    skel, seed: 51, sex: 'f', gaunt: 0.40, age: 0.25, zombie: 1.0,
    jawOpen: 0.014, lipless: true, tornCheek: 'L', teethPart: teeth,
    hair: { style: 'long', color: hairCol },
    skin: SKIN, eyeColor: C(0.82, 0.82, 0.78),
  });
  // thick hair sheets touching head + shoulders (no thin face strands)
  hairSheet(head, [[Hd[0] + 0.05 * S, Hd[1] + 0.16 * S, Hd[2] - 0.02 * S],
    [Hd[0] + 0.07 * S, Hd[1] + 0.05 * S, Hd[2] - 0.05 * S],
    [Hd[0] + 0.08 * S, Hd[1] - 0.10 * S, Hd[2] - 0.06 * S]], 0.030 * S, 0.009 * S, hairCol, 'head');
  hairSheet(head, [[Hd[0] - 0.05 * S, Hd[1] + 0.16 * S, Hd[2] - 0.02 * S],
    [Hd[0] - 0.07 * S, Hd[1] + 0.05 * S, Hd[2] - 0.05 * S],
    [Hd[0] - 0.08 * S, Hd[1] - 0.10 * S, Hd[2] - 0.06 * S]], 0.030 * S, 0.009 * S, hairCol, 'head');
  hairSheet(head, [[Hd[0], Hd[1] + 0.17 * S, Hd[2] - 0.06 * S],
    [Hd[0], Hd[1] + 0.04 * S, Hd[2] - 0.09 * S],
    [Hd[0], Hd[1] - 0.14 * S, Hd[2] - 0.08 * S]], 0.045 * S, 0.010 * S, hairCol, 'head');
  head.paint(H.paintSkin({ skel, zombie: 0, sex: 'f', skin: SKIN }));
  head.paint(infectedPaint(skel));
  head.paint(bloodPaint(0.85));
  head.paint(grimePaint(0.6));
  head.paint(driedBloodFace(skel));
  teeth.paint(grimePaint(0.4));

  /* ---------------- hands ---------------- */
  const handL = sc.part('handL', { res: 0.0026, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  H.buildHand(handL, { skel, side: 'L', pose: 'claw', seed: 61, color: SKIN, mat: 0, rough: 0.6 });
  handL.paint(H.paintSkin({ skel, zombie: 0, skin: SKIN }));
  handL.paint(infectedPaint(skel));
  handL.paint(bloodPaint(0.9));
  handL.paint(grimePaint(0.6));
  const handR = sc.part('handR', { res: 0.0026, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  H.buildHand(handR, { skel, side: 'R', pose: 'relaxed', seed: 62, color: SKIN, mat: 0, rough: 0.6 });
  handR.paint(H.paintSkin({ skel, zombie: 0, skin: SKIN }));
  handR.paint(infectedPaint(skel));
  handR.paint(bloodPaint(0.6));
  handR.paint(grimePaint(0.6));

  /* ---------------- pale-yellow dress: one skirt from the waist ---------------- */
  const dress = sc.part('dress', { res: 0.005, tris: 12000, weightSoft: 0.030 });
  dress.clothKind = 'skirt';
  const dressCol = C(134 / 255, 126 / 255, 108 / 255), dressEdge = C(104 / 255, 96 / 255, 80 / 255);
  const yBot = shL[1] - 0.04 * S;
  H.clothLayer(dress, {
    skel, kind: 'skirt', build: BUILD, color: dressCol, mat: 21, rough: 0.9,
    thickness: 0.006, looseness: 0.012, torn: 0.2, seed: 82,
    hemY: yBot,
  });
  // Bodice: the pale-yellow dress top, visible in the open cardigan front.
  // NO bone: the bodice is part of the dress and blends with the skirt.
  const bodice = cone([0, Hp[1] + 0.02 * S, 0], [0, Ch[1] + 0.06 * S, 0], 0.165 * S, 0.185 * S).stretch(1, 1, 0.72);
  dress.add(bodice, { k: 0.008, mat: 21, color: dressCol, rough: 0.9 });
  dress.paint(H.paintCloth({ sun: 0.6 }));
  dress.paint(bloodPaint(1.0));
  dress.paint(grimePaint(0.95));
  dress.paint(dressWearPaint(skel, yBot));
  dress.displace(H.folds(H.standardFolds(skel, 'all')), 0.014);

  /* ---------------- dirty grey cardigan (open) ---------------- */
  const cardigan = sc.part('cardigan', { res: 0.005, tris: 9000, weightSoft: 0.030 });
  cardigan.clothKind = 'garment';
  const cardCol = C(0.34, 0.34, 0.33), cardEdge = C(0.40, 0.40, 0.39);
  H.clothLayer(cardigan, {
    skel, kind: 'jacket', build: BUILD, color: cardCol, mat: 7, rough: 0.92,
    thickness: 0.008, looseness: 0.014, sleeves: 1.0, seed: 83,
  });
  const openY0 = Hp[1] - 0.04 * S, openY1 = Nk[1] - 0.02 * S;
  cardigan.sub(box(0.075 * S, (openY1 - openY0) / 2 + 0.05, 0.06 * S, 0.004)
    .at(0, (openY0 + openY1) / 2, 0.14 * S), { k: 0.004 });
  for (const sgn of [1, -1]) {
    cardigan.add(box(0.026 * S, 0.070 * S, 0.008 * S, 0.004).rot(0.15, sgn * 0.3, sgn * 0.15)
      .at(sgn * 0.078 * S, Ch[1] + 0.05 * S, 0.125 * S),
      { k: 0.005, mat: 7, color: cardEdge, rough: 0.92, bone: 'chest' });
  }
  // buttons down one side (rigid to the chest)
  for (let i = 0; i < 4; i++) {
    cardigan.add(sphere(0.006 * S).at(0.05 * S, Ch[1] + 0.06 * S - i * 0.05 * S, 0.128 * S),
      { k: 0.002, mat: 11, color: C(0.30, 0.28, 0.26), rough: 0.4, metal: 0.5, bone: 'chest' });
  }
  raggedCut(cardigan, Hp[1] - 0.06 * S, 0.012, 30, 11);
  cardigan.paint(H.paintCloth({ sun: 0.5 }));
  cardigan.paint(bloodPaint(0.7));
  cardigan.paint(grimePaint(0.9));
  cardigan.displace(H.folds(H.standardFolds(skel, 'all')), 0.014);

  return sc;
}

export const sculpt = build;
export default build;
