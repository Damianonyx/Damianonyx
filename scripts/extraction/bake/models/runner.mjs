// The runner — 1.80 m, gaunt 0.9, almost skeletal athlete, hunched.
// Rust-red coverall / overalls with zip, belt and rolled sleeves, FULL trousers,
// long messy hair, jaw torn wide with teeth. No hood ring, no floating nails.
// Colours LINEAR in the paint hook. Bones + sockets unchanged.
import {
  TAU, clamp, lerp, smin, smax, Shape,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, strap, fn,
  noise3, fbm3, ridge3,
} from '../sdf.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import { Sculpt } from '../sculpt.mjs';
import * as H from './_human.mjs';

export const NAME = 'runner';
export const HEIGHT = 1.80;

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
function infectedPaint(skel) {
  const Hd = skel.head.pos, s = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const eyeL = [Hd[0] + 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0775 * s];
  const eyeR = [Hd[0] - 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0775 * s];
  const mouth = [Hd[0], Hd[1] + 0.045 * s, Hd[2] + 0.10 * s];
  const gG = [0.150, 0.175, 0.120], pu = [0.130, 0.080, 0.145];
  const vn = [0.060, 0.045, 0.095], sk = [0.045, 0.032, 0.040];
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
    const liv = clamp((0.9 - y) * 0.5, 0, 1) * 0.28;
    r = lerp(r, pu[0], liv); g = lerp(g, pu[1], liv); b = lerp(b, pu[2], liv);
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}
// Blood is now LOCALISED: it only exists where `where` says so (mouth, hands,
// the odd forearm), and it dries to a dark matte red instead of painting the
// whole body bright red.
function bloodPaint(amount, where) {
  const blood = [0.075, 0.010, 0.008], dark = [0.040, 0.006, 0.005];
  return function (x, y, z, v) {
    if (v == null || (v.rough !== undefined && v.rough < 0.12)) return;
    if (where && !where(x, y, z)) return;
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
// mouth / chin / jaw, and the hands + forearms.  Nothing else takes blood.
function bloodZone(skel) {
  const Hd = skel.head.pos, s = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const mouth = [Hd[0], Hd[1] + 0.040 * s, Hd[2] + 0.100 * s];
  const chin = [Hd[0], Hd[1] + 0.000 * s, Hd[2] + 0.085 * s];
  const haL = skel.handL.pos, haR = skel.handR.pos;
  const faL = skel.forearmL.pos, faR = skel.forearmR.pos;
  return function (x, y, z) {
    const dm = Math.min(Math.hypot(x - mouth[0], y - mouth[1], z - mouth[2]),
      Math.hypot(x - chin[0], y - chin[1], z - chin[2]));
    if (dm < 0.062 * s) return true;
    // hands and the last third of the forearms
    if (Math.hypot(x - haL[0], y - haL[1], z - haL[2]) < 0.105) return true;
    if (Math.hypot(x - haR[0], y - haR[1], z - haR[2]) < 0.105) return true;
    const la = Math.hypot(x - lerp(faL[0], haL[0], 0.7), y - lerp(faL[1], haL[1], 0.7), z - lerp(faL[2], haL[2], 0.7));
    const ra = Math.hypot(x - lerp(faR[0], haR[0], 0.7), y - lerp(faR[1], haR[1], 0.7), z - lerp(faR[2], haR[2], 0.7));
    return la < 0.075 || ra < 0.075;
  };
}
function grimePaint(amount) {
  const mud = [0.016, 0.012, 0.008];
  return function (x, y, z, v) {
    if (v == null || (v.rough !== undefined && v.rough < 0.12) || v.mat === 16) return;
    const h = clamp(y / 0.7, 0, 1);
    const n = fbm3(x * 14, y * 14, z * 14, 3) * 0.5 + 0.5;
    const t = clamp(amount * (1 - h) * (0.35 + 0.65 * n), 0, 1);
    if (t > 0) {
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, mud[0], t * 0.55); g = lerp(g, mud[1], t * 0.55); b = lerp(b, mud[2], t * 0.55);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
      if (v.rough !== undefined) v.rough = clamp(v.rough + t * 0.2, 0, 1);
    }
  };
}
// Dried blood around the mouth only, and it is DARK: sRGB (0.22,0.05,0.04)
// is linear (0.040,0.004,0.003).  The old 0.060/0.008/0.006 was written as if
// it were sRGB and came out as a bright red mask over the whole face.
function driedBloodFace(skel) {
  const Hd = skel.head.pos, s = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const mouth = [Hd[0], Hd[1] + 0.045 * s, Hd[2] + 0.10 * s];
  const chin = [Hd[0], Hd[1] + 0.005 * s, Hd[2] + 0.085 * s];
  const col = [0.040, 0.004, 0.003];
  return function (x, y, z, v) {
    if (v == null || (v.mat !== 0 && v.mat !== 1 && v.mat !== 2)) return;
    const d = Math.min(Math.hypot(x - mouth[0], y - mouth[1], z - mouth[2]), Math.hypot(x - chin[0], y - chin[1], z - chin[2]));
    if (d < 0.055 * s) {
      const n = fbm3(x * 90, y * 90, z * 90, 3) * 0.5 + 0.5;
      const t = clamp((0.055 * s - d) / (0.055 * s), 0, 1) * n * 0.9;
      v.r = lerp(v.r, col[0], t); v.g = lerp(v.g, col[1], t); v.b = lerp(v.b, col[2], t);
      if (v.rough !== undefined) v.rough = clamp(v.rough + t * 0.15, 0, 1);
    }
  };
}
function hairSheet(part, pts, w, thick, col, bone) {
  part.add(strap(pts, w, thick, [0, 0, -1]), { k: 0.006, mat: 15, color: col, rough: 0.62, bone });
}
// Prison overall wear.  The suit is no longer a clean bright red: 35 % dirt
// noise (sRGB 70,54,44) all over the fabric, plus a dark sweat/blood soak at
// the chest and neck.  Authored in sRGB 0-255, converted with C().
function overallWearPaint(skel) {
  const dirt = C(70, 54, 44);
  const sweat = C(34, 22, 18);
  const Hp = skel.hips.pos, Ch = skel.chest.pos, Nk = skel.neck.pos, Hd = skel.head.pos;
  const chestY = Ch[1] + 0.02, neckY = Nk[1] - 0.02;
  return function (x, y, z, v) {
    if (v == null || v.mat !== 5) return;
    let r = v.r, g = v.g, b = v.b;
    // --- 35 % dirt noise over the whole garment ---
    const n = fbm3(x * 9, y * 9, z * 9, 4) * 0.5 + 0.5;
    const n2 = fbm3(x * 27 + 5, y * 27, z * 27, 2) * 0.5 + 0.5;
    const t = clamp(0.35 * (0.45 * n + 0.55 * n2), 0, 1);
    r = lerp(r, dirt[0], t); g = lerp(g, dirt[1], t); b = lerp(b, dirt[2], t);
    // --- dark sweat / blood soak: chest front and neck ---
    const dChest = Math.hypot(x * 1.6, (y - chestY) * 1.1, (z - (Ch[2] + 0.10)) * 1.4);
    const dNeck = Math.hypot(x * 2.0, (y - neckY) * 1.2, (z - (Nk[2] + 0.02)) * 1.6);
    const soak = Math.max(
      clamp(1 - dChest / 0.16, 0, 1),
      clamp(1 - dNeck / 0.10, 0, 1));
    const st = soak * soak * (0.55 + 0.45 * n) * 0.8;
    if (st > 0) {
      r = lerp(r, sweat[0], st); g = lerp(g, sweat[1], st); b = lerp(b, sweat[2], st);
      if (v.rough !== undefined) v.rough = clamp(v.rough - st * 0.15, 0, 1);
    }
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}

/* ============================== skeleton (hunched, unchanged) ============================== */
export function makeSkeleton() {
  const b = HUMANOID.map((x) => Object.assign({}, x, { pos: x.pos.slice(), tail: x.tail.slice() }));
  const by = Object.create(null);
  for (const x of b) by[x.name] = x;
  const set = (n, p, t) => { by[n].pos = p; if (t) by[n].tail = t; };
  set('hips', [0, 0.960, 0.000], [0, 1.080, -0.008]);
  set('spine', [0, 1.080, -0.008], [0, 1.250, -0.030]);
  set('chest', [0, 1.250, -0.030], [0, 1.480, -0.060]);
  set('neck', [0, 1.480, -0.060], [0, 1.585, -0.015]);
  set('head', [0, 1.585, -0.015], [0, 1.800, -0.015]);
  set('jaw', [0.012, 1.596, 0.034], [0.020, 1.532, 0.108]);
  for (const s of ['L', 'R']) {
    const g = s === 'L' ? 1 : -1;
    set('clav' + s, [g * 0.030, 1.435, -0.025], [g * 0.185, 1.430, -0.035]);
    set('upperArm' + s, [g * 0.185, 1.430, -0.035], [g * 0.371, 1.208, -0.020]);
  }
  return b;
}
export function makeSockets(bones) {
  const skel = H.skelMap(bones);
  const idx = Object.create(null);
  for (let i = 0; i < bones.length; i++) idx[bones[i].name] = i;
  const gL = H.handGrip(skel, 'L');
  const gR = H.handGrip(skel, 'R');
  return {
    head: { bone: 'head', pos: [0, 0.06, 0] },
    mouth: { bone: 'jaw', pos: [0, -0.01, 0.08] },
    handL: { bone: 'handL', pos: vsub(gL.center, bones[idx.handL].pos) },
    handR: { bone: 'handR', pos: vsub(gR.center, bones[idx.handR].pos) },
  };
}

/* ============================== build ============================== */
export function build(SculptClass = Sculpt, opts = {}) {
  const bones = makeSkeleton();
  const skel = H.skelMap(bones);
  const S = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const sc = new SculptClass(NAME, { skeleton: bones, sockets: makeSockets(bones), aoScale: 1.0 });

  const Hp = skel.hips.pos, Sp = skel.spine.pos, Ch = skel.chest.pos, Nk = skel.neck.pos, Hd = skel.head.pos;
  const uaL = skel.upperArmL.pos, faL = skel.forearmL.pos, haL = skel.handL.pos;
  const uaR = skel.upperArmR.pos, faR = skel.forearmR.pos, haR = skel.handR.pos;
  // Face / body skin: sRGB (0.45,0.42,0.37) -> linear.  The infected mottling
  // below is what makes the runner sickly; the base is plain dead skin.
  const skinCol = C(0.45, 0.42, 0.37);
  const bloodWhere = bloodZone(skel);

  /* ---------------- body / skin ---------------- */
  const body = sc.part('body', { res: 0.006, tris: 9000, bone: 'spine', weightSoft: 0.03 });
  H.buildBody(body, { skel, seed: 71, build: { muscle: 0.55, fat: 0.05, gaunt: 0.90 }, color: skinCol, mat: 0, rough: 0.55 });
  // sinewy neck cords + spine bumps
  for (const sgn of [1, -1]) {
    body.add(cone([sgn * 0.032 * S, Nk[1] - 0.02 * S, Nk[2] + 0.040 * S], [sgn * 0.012 * S, Hd[1] - 0.02 * S, Hd[2] + 0.020 * S], 0.010 * S, 0.007 * S),
      { k: 0.008, mat: 0, color: C(0.44, 0.38, 0.33), rough: 0.55, bone: 'neck' });
  }
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const y = lerp(Hp[1] + 0.06 * S, Nk[1] - 0.04 * S, t);
    const z = lerp(Sp[2], Nk[2], t) - 0.105 * S;
    const r = (0.011 + 0.006 * Math.sin(t * Math.PI)) * S;
    body.add(sphere(r).at(0, y, z), { k: 0.006, mat: 0, color: C(0.42, 0.36, 0.31), rough: 0.6, bone: 'spine' });
    body.add(sphere(r * 0.55).at(0, y + 0.012 * S, z - 0.008 * S), { k: 0.004, mat: 16, color: C(0.66, 0.60, 0.47), rough: 0.45, bone: 'spine' });
  }
  // Hide the body under the coverall: jacket sleeves to the elbow (forearms
  // bare), full trousers.  The masks union.
  H.coverBody(body, { skel, kind: 'jacket', sleeves: 0.5, build: { muscle: 0.55, fat: 0.05, gaunt: 0.90 }, sex: 'm' });
  H.coverBody(body, { skel, kind: 'trousers', legs: 1.0, build: { muscle: 0.55, fat: 0.05, gaunt: 0.90 }, sex: 'm' });
  body.paint(H.paintSkin({ skel, zombie: 0, sex: 'm', skin: skinCol }));
  body.paint(infectedPaint(skel));
  body.paint(bloodPaint(0.95, bloodWhere));
  body.paint(grimePaint(0.85));

  /* ---------------- head: jaw torn wide, long messy hair ---------------- */
  const head = sc.part('head', { res: 0.0026, tris: 11000, bone: 'head', weightSoft: 0.02 });
  const hairCol = C(0.06, 0.05, 0.04);
  H.buildHead(head, {
    skel, seed: 81, sex: 'm', gaunt: 0.90, age: 0.45, zombie: 1.0,
    jawOpen: 0.050, lipless: true, tornCheek: 'L', noNose: true,
    hair: { style: 'long', color: hairCol },
    skin: skinCol, eyeColor: C(0.84, 0.84, 0.80),
  });
  // torn-wide lower jaw flap with a row of teeth (attached, thick)
  {
    const jawPts = [
      [Hd[0] - 0.052 * S, Hd[1] + 0.030 * S, Hd[2] + 0.020 * S],
      [Hd[0] - 0.030 * S, Hd[1] - 0.020 * S, Hd[2] + 0.070 * S],
      [Hd[0] + 0.014 * S, Hd[1] - 0.040 * S, Hd[2] + 0.098 * S],
      [Hd[0] + 0.050 * S, Hd[1] - 0.012 * S, Hd[2] + 0.062 * S],
      [Hd[0] + 0.056 * S, Hd[1] + 0.028 * S, Hd[2] + 0.018 * S],
    ];
    head.add(tube(jawPts, [0.014 * S, 0.016 * S, 0.017 * S, 0.015 * S, 0.013 * S], 0.008),
      { k: 0.012, mat: 0, color: C(0.43, 0.39, 0.34), rough: 0.5, bone: 'jaw' });
    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const x = Hd[0] + lerp(-0.026, 0.030, t) * S;
      const z = Hd[2] + (0.092 + 0.006 * Math.cos((t - 0.5) * Math.PI)) * S;
      const y = Hd[1] - 0.030 * S + Math.sin(t * 5.1) * 0.002;
      head.add(cone([x, y, z], [x + 0.002 * S, y + 0.012 * S, z + 0.002 * S], 0.0040 * S, 0.0012 * S),
        { k: 0.002, mat: 16, color: C(0.62, 0.57, 0.44), rough: 0.34, bone: 'jaw' });
    }
  }
  // long messy hair sheets
  hairSheet(head, [[Hd[0] + 0.05 * S, Hd[1] + 0.16 * S, Hd[2] - 0.02 * S],
    [Hd[0] + 0.08 * S, Hd[1] + 0.02 * S, Hd[2] - 0.06 * S],
    [Hd[0] + 0.09 * S, Hd[1] - 0.16 * S, Hd[2] - 0.07 * S]], 0.032 * S, 0.009 * S, hairCol, 'head');
  hairSheet(head, [[Hd[0] - 0.05 * S, Hd[1] + 0.16 * S, Hd[2] - 0.02 * S],
    [Hd[0] - 0.08 * S, Hd[1] + 0.02 * S, Hd[2] - 0.06 * S],
    [Hd[0] - 0.09 * S, Hd[1] - 0.16 * S, Hd[2] - 0.07 * S]], 0.032 * S, 0.009 * S, hairCol, 'head');
  hairSheet(head, [[Hd[0], Hd[1] + 0.17 * S, Hd[2] - 0.06 * S],
    [Hd[0], Hd[1] + 0.02 * S, Hd[2] - 0.10 * S],
    [Hd[0], Hd[1] - 0.20 * S, Hd[2] - 0.09 * S]], 0.048 * S, 0.010 * S, hairCol, 'head');
  head.paint(H.paintSkin({ skel, zombie: 0, sex: 'm', skin: skinCol }));
  head.paint(infectedPaint(skel));
  head.paint(bloodPaint(0.9, bloodWhere));
  head.paint(grimePaint(0.6));
  head.paint(driedBloodFace(skel));

  /* ---------------- hands (claw, no floating nails) ---------------- */
  const handL = sc.part('handL', { res: 0.0028, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  H.buildHand(handL, { skel, side: 'L', pose: 'claw', scale: 1.18, seed: 91, color: C(0.44, 0.40, 0.35), mat: 0, rough: 0.55 });
  handL.paint(H.paintSkin({ skel, zombie: 0, skin: C(0.44, 0.40, 0.35) }));
  handL.paint(infectedPaint(skel));
  handL.paint(bloodPaint(1.0, bloodWhere));
  handL.paint(grimePaint(0.7));
  const handR = sc.part('handR', { res: 0.0028, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  H.buildHand(handR, { skel, side: 'R', pose: 'claw', scale: 1.18, seed: 92, color: C(0.44, 0.40, 0.35), mat: 0, rough: 0.55 });
  handR.paint(H.paintSkin({ skel, zombie: 0, skin: C(0.44, 0.40, 0.35) }));
  handR.paint(infectedPaint(skel));
  handR.paint(bloodPaint(1.0, bloodWhere));
  handR.paint(grimePaint(0.7));

  /* ---------------- rust-red coverall / overalls ---------------- */
  const suit = sc.part('coverall', { res: 0.0055, tris: 13000, weightSoft: 0.030 });
  suit.clothKind = 'garment';
  // coverall: sRGB 128,66,44 -- a faded rust-brown, not bright orange
  const rust = C(128 / 255, 66 / 255, 44 / 255), rustDark = C(104 / 255, 54 / 255, 36 / 255), rustEdge = C(142 / 255, 76 / 255, 52 / 255);
  // torso + short (rolled) sleeves to the elbow. NO bone: automatic weights.
  H.clothLayer(suit, {
    skel, kind: 'jacket', build: { muscle: 0.55, fat: 0.05, gaunt: 0.90 }, color: rust, mat: 5, rough: 0.88,
    thickness: 0.008, looseness: 0.010, sleeves: 0.5, seed: 5,
  });
  // full trousers (the coverall legs). NO bone: automatic weights.
  H.clothLayer(suit, {
    skel, kind: 'trousers', build: { muscle: 0.55, fat: 0.05, gaunt: 0.90 }, color: rust, mat: 5, rough: 0.88,
    thickness: 0.006, looseness: 0.008, legs: 1.0, seed: 6,
  });
  // front zip (closed) + pull (rigid to the chest)
  suit.add(box(0.006 * S, 0.16 * S, 0.006 * S, 0.002).at(0, Ch[1] - 0.02 * S, Ch[2] + 0.140 * S),
    { k: 0.003, mat: 11, color: C(0.35, 0.35, 0.38), rough: 0.4, metal: 0.8, bone: 'chest' });
  suit.add(box(0.012 * S, 0.016 * S, 0.008 * S, 0.003).at(0, Ch[1] + 0.10 * S, Ch[2] + 0.144 * S),
    { k: 0.002, mat: 11, color: C(0.30, 0.30, 0.33), rough: 0.4, metal: 0.8, bone: 'chest' });
  // collar (rigid to the neck)
  suit.add(strap([[-0.06 * S, Nk[1] - 0.01 * S, -0.02 * S], [0, Nk[1] - 0.005 * S, -0.05 * S],
    [0.06 * S, Nk[1] - 0.01 * S, -0.02 * S]], 0.018 * S, 0.007 * S, [0, 0, -1]),
    { k: 0.005, mat: 5, color: rustEdge, rough: 0.88, bone: 'neck' });
  // belt + buckle (rigid to the hips)
  suit.add(torus(0.150 * S, 0.014 * S).stretch(1.08, 1, 0.82).at(0, Hp[1] + 0.04 * S, 0),
    { k: 0.006, mat: 8, color: C(0.12, 0.10, 0.08), rough: 0.6, bone: 'hips' });
  suit.add(box(0.035 * S, 0.028 * S, 0.012 * S, 0.004).at(0, Hp[1] + 0.04 * S, 0.140 * S),
    { k: 0.004, mat: 11, color: C(0.35, 0.33, 0.30), rough: 0.35, metal: 0.9, bone: 'hips' });
  // chest pocket + bib seam (rigid to the chest)
  suit.add(box(0.070 * S, 0.060 * S, 0.010 * S, 0.004).at(0, Ch[1] + 0.02 * S, Ch[2] + 0.138 * S),
    { k: 0.005, mat: 5, color: rustDark, rough: 0.88, bone: 'chest' });
  // rolled sleeve cuffs at the elbow (thick short tubes, not thin rings; follow the forearm)
  for (const side of ['L', 'R']) {
    const ua = skel['upperArm' + side].pos, fa = skel['forearm' + side].pos;
    const dir = vnorm(vsub(fa, ua));
    const c = vlerp(ua, fa, 0.92);
    suit.add(tube([vlerp(ua, fa, 0.80), vlerp(ua, fa, 1.02)], [0.064 * S, 0.062 * S], 0.006),
      { k: 0.005, mat: 5, color: rustEdge, rough: 0.88 });
  }
  // Torn chest wounds.  These used to be three overlapping ellipsoid
  // subtractions per patch, which left a clean circular hole with a hard rim --
  // at game distance that reads as a black button sewn onto the coverall.
  // Now each wound is ONE signed-distance blob whose outline is displaced by
  // two octaves of noise (ragged, never round), with a different aspect,
  // rotation, size and seed per wound, and a torn lip that is *added* back so
  // the fabric curls outward instead of ending in a cut edge.
  const WOUND_WET = C(0.16, 0.03, 0.03);   // dark wet red centre
  const WOUND_RIM = C(0.24, 0.09, 0.06);   // brownish dried rim
  const wounds = [];
  const wound = (c, rx, ry, rot, seed, depth) => {
    const rng = mulberry32(seed);
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const ph1 = rng() * TAU, ph2 = rng() * TAU, ph3 = rng() * TAU;
    const w = { c, rx, ry, rot, cr, sr, seed, depth, ph1, ph2, ph3 };
    wounds.push(w);
    // ragged outline: 1 + two noise octaves, so no two lobes match
    const shape = fn(function (x, y, z) {
      const px = x - c[0], py = y - c[1];
      const u = (px * cr + py * sr) / rx;
      const v = (-px * sr + py * cr) / ry;
      const a = Math.atan2(v, u);
      const rr = Math.hypot(u, v);
      const n = 0.62 * noise3(Math.cos(a) * 1.7 + ph1, Math.sin(a) * 1.7 + ph2, ph3)
              + 0.38 * noise3(Math.cos(a) * 4.3 + ph2, Math.sin(a) * 4.3 + ph1, ph3 * 1.7);
      const edge = 1.0 + 0.42 * n + 0.16 * Math.sin(a * 3.0 + ph1);
      // depth falloff: the wound is a crater, not a through-hole
      const dz = (z - c[2]) / depth;
      const body = (rr / edge) * (rr / edge) + dz * dz * 0.55;
      return (Math.sqrt(body) - 1.0) * Math.min(rx, ry) * 0.85;
    }, c, Math.hypot(rx, ry) * 2.2);
    suit.sub(shape, { k: 0.006 });
    // torn lip: a thin ragged collar of fabric pushed out around the hole
    const lip = fn(function (x, y, z) {
      const px = x - c[0], py = y - c[1];
      const u = (px * cr + py * sr) / rx;
      const v = (-px * sr + py * cr) / ry;
      const a = Math.atan2(v, u);
      const rr = Math.hypot(u, v);
      const n = 0.62 * noise3(Math.cos(a) * 1.7 + ph1, Math.sin(a) * 1.7 + ph2, ph3)
              + 0.38 * noise3(Math.cos(a) * 4.3 + ph2, Math.sin(a) * 4.3 + ph1, ph3 * 1.7);
      const edge = 1.0 + 0.42 * n + 0.16 * Math.sin(a * 3.0 + ph1);
      const band = Math.abs(rr - edge * 1.06) / 0.20;
      const dz = (z - c[2]) / (depth * 0.55);
      return (band * band + dz * dz - 1.0) * Math.min(rx, ry) * 0.30;
    }, c, Math.hypot(rx, ry) * 2.0);
    suit.add(lip, { k: 0.005, mat: 5, color: rustDark, rough: 0.9, bone: 'chest' });
  };
  // different sizes, different aspects, no mirror symmetry
  wound([0.058 * S, Ch[1] + 0.082 * S, Ch[2] + 0.128 * S], 0.040 * S, 0.026 * S, 0.55, 11, 0.030 * S);
  wound([-0.072 * S, Ch[1] + 0.004 * S, Ch[2] + 0.130 * S], 0.026 * S, 0.043 * S, -0.85, 12, 0.026 * S);
  wound([0.010 * S, Ch[1] - 0.070 * S, Ch[2] + 0.132 * S], 0.020 * S, 0.015 * S, 1.90, 13, 0.020 * S);
  // Painted wound interior: wet dark-red centre, dried brown rim, and a run of
  // blood downwards out of each wound.  Painted on the suit AND on the body so
  // the crater floor and the skin behind it agree.
  const woundPaint = function (x, y, z, v) {
    if (v == null) return;
    if (v.rough !== undefined && v.rough < 0.12) return;
    for (let i = 0; i < wounds.length; i++) {
      const w = wounds[i];
      const px = x - w.c[0], py = y - w.c[1];
      const u = (px * w.cr + py * w.sr) / w.rx;
      const vv = (-px * w.sr + py * w.cr) / w.ry;
      const a = Math.atan2(vv, u);
      const rr = Math.hypot(u, vv);
      const n = 0.62 * noise3(Math.cos(a) * 1.7 + w.ph1, Math.sin(a) * 1.7 + w.ph2, w.ph3)
              + 0.38 * noise3(Math.cos(a) * 4.3 + w.ph2, Math.sin(a) * 4.3 + w.ph1, w.ph3 * 1.7);
      const edge = 1.0 + 0.42 * n + 0.16 * Math.sin(a * 3.0 + w.ph1);
      // inside the wound?
      if (rr < edge * 1.02) {
        const t = clamp(1 - rr / (edge * 1.02), 0, 1);
        // wet centre, dried rim: rim is the outer 35 % of the wound
        const rim = clamp((t - 0.0) / 0.35, 0, 1);
        const wet = clamp((t - 0.30) / 0.45, 0, 1);
        let r = v.r, g = v.g, b = v.b;
        r = lerp(r, WOUND_RIM[0], rim * 0.85); g = lerp(g, WOUND_RIM[1], rim * 0.85); b = lerp(b, WOUND_RIM[2], rim * 0.85);
        r = lerp(r, WOUND_WET[0], wet); g = lerp(g, WOUND_WET[1], wet); b = lerp(b, WOUND_WET[2], wet);
        v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
        if (v.rough !== undefined) v.rough = clamp(v.rough - wet * 0.35, 0, 1);
      }
      // run of blood downwards: a narrow noisy streak below the wound
      const below = w.c[1] - y;
      if (below > 0 && below < 0.16 * S) {
        const drift = 0.006 * S * Math.sin(below * 90 + w.ph1) + 0.004 * S * noise3(x * 60, y * 12, z * 60);
        const dx = Math.abs(px - drift);
        const wRun = 0.010 * S * (1 - below / (0.16 * S)) + 0.003 * S;
        if (dx < wRun) {
          const t = clamp(1 - dx / wRun, 0, 1) * clamp(1 - below / (0.16 * S), 0, 1);
          const nn = 0.5 + 0.5 * noise3(x * 120, y * 30, z * 120);
          const tt = t * nn * 0.85;
          let r = v.r, g = v.g, b = v.b;
          r = lerp(r, WOUND_WET[0], tt); g = lerp(g, WOUND_WET[1], tt); b = lerp(b, WOUND_WET[2], tt);
          v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
          if (v.rough !== undefined) v.rough = clamp(v.rough - tt * 0.30, 0, 1);
        }
      }
    }
  };
  suit.paint(woundPaint);
  body.paint(woundPaint);
  suit.paint(H.paintCloth({ sun: 0.5 }));
  suit.paint(bloodPaint(0.55, bloodWhere));
  suit.paint(grimePaint(0.95));
  suit.paint(overallWearPaint(skel));
  suit.displace(H.folds(H.standardFolds(skel, 'all')), 0.014);

  /* ---------------- sneakers ---------------- */
  const shoes = sc.part('shoes', { res: 0.0045, tris: 3000, bone: 'footL', weightSoft: 0.02 });
  H.buildBoot(shoes, 'L', { skel, kind: 'combat', color: C(0.16, 0.16, 0.18), height: 0.08 });
  H.buildBoot(shoes, 'R', { skel, kind: 'combat', color: C(0.16, 0.16, 0.18), height: 0.08 });
  shoes.paint(grimePaint(1.0));
  shoes.paint(bloodPaint(0.45, bloodWhere));

  return sc;
}

export const sculpt = build;
export default build;
