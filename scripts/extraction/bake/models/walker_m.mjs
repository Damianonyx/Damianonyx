// Infected office worker — 1.78 m, gaunt, three weeks dead.
// Open dark-green work jacket over a grey T-shirt, brown trousers, one bare
// foot. Strong dried blood / grime. Messy hair. Ragged hem + sleeve ends are
// real thick geometry (>= 2 cells). Colours authored in sRGB, converted to
// LINEAR for the paint hook. Bones + sockets unchanged.
import {
  TAU, clamp, lerp, smin,
  sphere, ellipsoid, capsule, cone, box, torus, tube, strap, fn, noise3, fbm3, ridge3,
} from '../sdf.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import { Sculpt } from '../sculpt.mjs';
import * as H from './_human.mjs';

export const NAME = 'walker_m';
export const HEIGHT = 1.78;
const K = HEIGHT / 1.80;

/* ============================== helpers ============================== */
const S2L = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const C = (r, g, b) => [S2L(r), S2L(g), S2L(b)]; // author sRGB -> linear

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

// Irregular noise-warped rip (bounded centre + radius for pruning).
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

// Grey-green / purple mottling, dark veins, sunken sockets, livor. LINEAR.
function infectedPaint(skel, o) {
  o = o || {};
  const Hd = skel.head.pos, s = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const eyeL = [Hd[0] + 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0775 * s];
  const eyeR = [Hd[0] - 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0775 * s];
  const mouth = [Hd[0], Hd[1] + 0.045 * s, Hd[2] + 0.10 * s];
  const gG = [0.150, 0.180, 0.120], pu = [0.130, 0.082, 0.145];
  const vn = [0.060, 0.045, 0.095], sk = [0.045, 0.032, 0.040];
  return function (x, y, z, v) {
    if (v == null || (v.mat !== 0 && v.mat !== 1)) return;
    if (v.rough !== undefined && v.rough < 0.12) return;
    let r = v.r, g = v.g, b = v.b;
    const m = fbm3(x * 16, y * 16, z * 16, 4) * 0.5 + 0.5;
    const tt = 0.5 + 0.5 * Math.sin(m * 6.0);
    const t = 0.55 * m;
    r = lerp(r, lerp(gG[0], pu[0], tt), t);
    g = lerp(g, lerp(gG[1], pu[1], tt), t);
    b = lerp(b, lerp(gG[2], pu[2], tt), t);
    const vein = ridge3(x * 45, y * 45, z * 45, 3);
    if (vein > 0.72) {
      const vt = clamp((vein - 0.72) * 2.5, 0, 1) * 0.6;
      r = lerp(r, vn[0], vt); g = lerp(g, vn[1], vt); b = lerp(b, vn[2], vt);
    }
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

// Dried blood: dark, matte, dripping. LINEAR.
function bloodPaint(amount) {
  const blood = [0.075, 0.010, 0.008], dark = [0.028, 0.004, 0.004];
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

// Grime / mud: only in paint, lower body + crevices. LINEAR.
function grimePaint(amount) {
  const mud = [0.045, 0.036, 0.026];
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

// Dried blood around mouth + chin (head). LINEAR.
function driedBloodFace(skel) {
  const Hd = skel.head.pos, s = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const mouth = [Hd[0], Hd[1] + 0.045 * s, Hd[2] + 0.10 * s];
  const chin = [Hd[0], Hd[1] + 0.005 * s, Hd[2] + 0.085 * s];
  const col = [0.060, 0.008, 0.006];
  return function (x, y, z, v) {
    if (v == null || (v.mat !== 0 && v.mat !== 1 && v.mat !== 2)) return;
    const d = Math.min(
      Math.hypot(x - mouth[0], y - mouth[1], z - mouth[2]),
      Math.hypot(x - chin[0], y - chin[1], z - chin[2]));
    if (d < 0.05 * s) {
      const n = fbm3(x * 90, y * 90, z * 90, 3) * 0.5 + 0.5;
      const t = clamp((0.05 * s - d) / (0.05 * s), 0, 1) * n * 0.9;
      v.r = lerp(v.r, col[0], t); v.g = lerp(v.g, col[1], t); v.b = lerp(v.b, col[2], t);
    }
  };
}

// Ragged hem: remove everything below a noise line.
function raggedCut(part, y, amp, freq, seed) {
  part.sub(fn(function (x, yy, z) {
    return (yy - y) + amp * noise3(x * freq + seed, 0.5, z * freq - seed);
  }, [0, y, 0], 0.6), { k: 0.004 });
}

// Thick hanging cloth flap (>= 2 cells). Attached at p.
// bone === null -> inherit the garment's automatic weights (no rigid bone).
function flap(part, p, w, len, thick, col, mat, bone, rz) {
  const opt = { k: 0.004, mat, color: col, rough: 0.9 };
  if (bone) opt.bone = bone;
  part.add(box(w / 2, len / 2, thick / 2, 0.003).rot(0, 0, rz || 0)
    .at(p[0], p[1] - len * 0.45, p[2]), opt);
}

/* ============================== skeleton ============================== */
export function makeSkeleton() {
  return scaleSkeleton(HUMANOID, (n, p) => [p[0] * K, p[1] * K, p[2] * K]);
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
const BUILD = { muscle: 0.30, fat: 0.22, gaunt: 0.55 };
const SKIN = C(0.52, 0.50, 0.42);

export function build(SculptClass = Sculpt, opts = {}) {
  const bones = makeSkeleton();
  const skel = H.skelMap(bones);
  const S = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const sc = new SculptClass(NAME, { skeleton: bones, sockets: makeSockets(bones), aoScale: 1.0 });

  const Hp = skel.hips.pos, Sp = skel.spine.pos, Ch = skel.chest.pos, Nk = skel.neck.pos, Hd = skel.head.pos;
  const faL = skel.forearmL.pos, faR = skel.forearmR.pos;
  const haL = skel.handL.pos, haR = skel.handR.pos;
  const shR = skel.shinR.pos, thR = skel.thighR.pos;

  /* ---------------- body / skin ---------------- */
  const body = sc.part('body', { res: 0.006, tris: 8000, bone: 'spine', weightSoft: 0.03 });
  H.buildBody(body, { skel, seed: 11, build: BUILD, color: SKIN, mat: 0, rough: 0.6 });
  H.buildBoot(body, 'L', { skel, kind: 'bare', color: C(0.50, 0.46, 0.40) }); // left foot bare

  const neckWound = [Nk[0] + 0.055 * S, Nk[1] - 0.02 * S, Nk[2] + 0.035 * S];
  const chestWound = [Ch[0] + 0.085 * S, Ch[1] + 0.01 * S, Ch[2] + 0.075 * S];
  H.carveWounds(body, [
    { pos: neckWound, r: 0.030 * S, depth: 0.022 * S, n: [0.7, 0.1, 0.7], bone: 'neck' },
    { pos: chestWound, r: 0.070 * S, depth: 0.055 * S, n: [0.75, 0.05, 0.66], bone: 'chest' },
  ]);
  body.add(ellipsoid(0.058 * S, 0.050 * S, 0.030 * S).at(chestWound[0], chestWound[1], chestWound[2] - 0.020 * S),
    { k: 0.004, mat: 2, color: C(0.30, 0.05, 0.05), rough: 0.55, bone: 'chest' });
  body.add(ellipsoid(0.020 * S, 0.016 * S, 0.014 * S).at(neckWound[0], neckWound[1], neckWound[2] - 0.010 * S),
    { k: 0.004, mat: 2, color: C(0.32, 0.06, 0.06), rough: 0.55, bone: 'neck' });
  // three broken ribs over the chest wound
  for (let i = 0; i < 3; i++) {
    const y = Ch[1] + (0.075 - i * 0.038) * S;
    const pts = [[0.035 * S, y, -0.055 * S], [0.115 * S, y - 0.006 * S, -0.010 * S],
      [0.135 * S, y - 0.012 * S, 0.045 * S], [0.095 * S, y - 0.018 * S, 0.085 * S]];
    const r = 0.0065 * S;
    body.add(tube(pts, [r, r * 1.05, r * 0.95, r * 0.7], 0.004), { k: 0.004, mat: 16, color: C(0.72, 0.66, 0.52), rough: 0.45, bone: 'chest' });
  }
  // Hide the body under the clothes: shrink the skin 22 mm wherever a
  // garment covers it (shirt, jacket, trousers).  The masks union, so the
  // overlapping shirt/jacket never double-shrinks.
  H.coverBody(body, { skel, kind: 'shirt', sleeves: 0.45, build: BUILD, sex: 'm' });
  H.coverBody(body, { skel, kind: 'jacket', sleeves: 1.0, build: BUILD, sex: 'm' });
  H.coverBody(body, { skel, kind: 'trousers', legs: 1.0, build: BUILD, sex: 'm' });
  body.paint(H.paintSkin({ skel, zombie: 0, sex: 'm', skin: SKIN }));
  body.paint(infectedPaint(skel));
  body.paint(bloodPaint(0.9));
  body.paint(grimePaint(0.85));

  /* ---------------- head + teeth ---------------- */
  const teeth = sc.part('teeth', { res: 0.0012, tris: 2500, bone: 'jaw', weightSoft: 0.01 });
  const head = sc.part('head', { res: 0.0024, tris: 11000, bone: 'head', weightSoft: 0.02 });
  H.buildHead(head, {
    skel, seed: 21, sex: 'm', gaunt: 0.60, age: 0.35, zombie: 1.0,
    jawOpen: 0.020, tornCheek: 'R', teethPart: teeth,
    hair: { style: 'patchy', color: C(0.12, 0.09, 0.07) },
    skin: SKIN, eyeColor: C(0.80, 0.80, 0.74),
  });
  head.paint(H.paintSkin({ skel, zombie: 0, sex: 'm', skin: SKIN }));
  head.paint(infectedPaint(skel, { face: true }));
  head.paint(bloodPaint(0.8));
  head.paint(grimePaint(0.6));
  head.paint(driedBloodFace(skel));
  teeth.paint(grimePaint(0.4));

  /* ---------------- hands ---------------- */
  const handL = sc.part('handL', { res: 0.0026, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  H.buildHand(handL, { skel, side: 'L', pose: 'claw', seed: 31, color: SKIN, mat: 0, rough: 0.6 });
  handL.paint(H.paintSkin({ skel, zombie: 0, skin: SKIN }));
  handL.paint(infectedPaint(skel));
  handL.paint(bloodPaint(0.85));
  handL.paint(grimePaint(0.7));

  const handR = sc.part('handR', { res: 0.0026, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  H.buildHand(handR, { skel, side: 'R', pose: 'relaxed', seed: 32, color: SKIN, mat: 0, rough: 0.6 });
  handR.paint(H.paintSkin({ skel, zombie: 0, skin: SKIN }));
  handR.paint(infectedPaint(skel));
  handR.paint(bloodPaint(0.7));
  handR.paint(grimePaint(0.7));

  /* ---------------- grey T-shirt (under jacket) ---------------- */
  const shirt = sc.part('shirt', { res: 0.005, tris: 6000, weightSoft: 0.030 });
  shirt.clothKind = 'garment';
  H.clothLayer(shirt, {
    skel, kind: 'shirt', build: BUILD, color: C(0.42, 0.42, 0.40), mat: 21, rough: 0.9,
    thickness: 0.006, looseness: 0.008, sleeves: 0.45, seed: 71,
  });
  shirt.paint(H.paintCloth({ sun: 0.5 }));
  shirt.paint(bloodPaint(0.55));
  shirt.paint(grimePaint(0.7));
  shirt.displace(H.folds(H.standardFolds(skel, 'all')), 0.012);

  /* ---------------- open dark-green work jacket ---------------- */
  const jacket = sc.part('jacket', { res: 0.005, tris: 12000, weightSoft: 0.030 });
  jacket.clothKind = 'garment';
  const jCol = C(0.20, 0.26, 0.16), jEdge = C(0.27, 0.33, 0.21);
  H.clothLayer(jacket, {
    skel, kind: 'jacket', build: BUILD, color: jCol, mat: 5, rough: 0.85,
    thickness: 0.008, looseness: 0.012, sleeves: 1.0, seed: 72,
  });
  // open front: narrow V with folded lapels, not a rectangle cut out of the chest
  const openY0 = Hp[1] - 0.06 * S, openY1 = Nk[1] - 0.06 * S;
  jacket.sub(cone([0, openY1, 0.16 * S], [0, openY0, 0.16 * S], 0.030 * S, 0.004 * S), { k: 0.003 * S });
  for (const sgn of [1, -1]) {
    jacket.add(box(0.018 * S, 0.070 * S, 0.008 * S, 0.004).rot(0.15, sgn * 0.35, sgn * 0.18)
      .at(sgn * 0.045 * S, (openY0 + openY1) * 0.5, 0.150 * S),
      { k: 0.005, mat: 5, color: jEdge, rough: 0.85, bone: 'chest' });
  }
  // collar (thick band around the back / sides of the neck)
  jacket.add(strap([[-0.07 * S, Nk[1] - 0.01 * S, -0.02 * S], [0, Nk[1] - 0.005 * S, -0.06 * S],
    [0.07 * S, Nk[1] - 0.01 * S, -0.02 * S]], 0.020 * S, 0.007 * S, [0, 0, -1]),
    { k: 0.005, mat: 5, color: jEdge, rough: 0.85, bone: 'neck' });
  // chest pockets with flaps (rigid to the chest)
  for (const sgn of [1, -1]) {
    jacket.add(box(0.040 * S, 0.050 * S, 0.010 * S, 0.004).at(sgn * 0.10 * S, Ch[1] - 0.02 * S, 0.140 * S),
      { k: 0.005, mat: 5, color: jCol, rough: 0.85, bone: 'chest' });
    jacket.add(box(0.042 * S, 0.014 * S, 0.012 * S, 0.003).at(sgn * 0.10 * S, Ch[1] + 0.008 * S, 0.142 * S),
      { k: 0.004, mat: 5, color: jEdge, rough: 0.85, bone: 'chest' });
  }
  // ragged hem + thick hanging flaps (inherit the garment's automatic weights)
  raggedCut(jacket, Hp[1] - 0.09 * S, 0.014, 30, 5);
  flap(jacket, [0.10 * S, Hp[1] - 0.09 * S, 0.15 * S], 0.05 * S, 0.07 * S, 0.014, jCol, 5, null, 0.2);
  flap(jacket, [-0.06 * S, Hp[1] - 0.09 * S, 0.15 * S], 0.045 * S, 0.06 * S, 0.014, jCol, 5, null, -0.25);
  flap(jacket, [0.02 * S, Hp[1] - 0.09 * S, -0.15 * S], 0.05 * S, 0.08 * S, 0.014, jCol, 5, null, 0.1);
  // ragged sleeve ends + cuffs (thick, not thin rings; follow the forearm)
  for (const side of ['L', 'R']) {
    const fa = skel['forearm' + side].pos, ha = skel['hand' + side].pos;
    const dir = vnorm(vsub(ha, fa));
    const end = vlerp(fa, ha, 0.96);
    jacket.add(tube([vlerp(fa, ha, 0.86), end], [0.052 * S, 0.050 * S], 0.006),
      { k: 0.005, mat: 5, color: jEdge, rough: 0.85 });
    raggedCut(jacket, end[1] - 0.02 * S, 0.010, 40, side === 'L' ? 9 : 13);
    flap(jacket, [end[0] + 0.03 * S, end[1] - 0.01 * S, end[2] + 0.02 * S], 0.03 * S, 0.05 * S, 0.013, jCol, 5, null, 0.3);
  }
  jacket.paint(H.paintCloth({ sun: 0.5 }));
  jacket.paint(bloodPaint(0.8));
  jacket.paint(grimePaint(0.9));
  jacket.displace(H.folds(H.standardFolds(skel, 'all')), 0.014);

  /* ---------------- brown trousers ---------------- */
  const trousers = sc.part('trousers', { res: 0.005, tris: 8000, weightSoft: 0.030 });
  trousers.clothKind = 'trousers';
  H.clothLayer(trousers, {
    skel, kind: 'trousers', build: BUILD, color: C(0.32, 0.24, 0.16), mat: 6, rough: 0.9,
    thickness: 0.006, looseness: 0.008, legs: 1.0, seed: 73,
  });
  // torn right knee: skin shows through
  const kneeC = [shR[0], shR[1], 0.060 * S];
  trousers.sub(ripShape(kneeC, [0.050 * S, 0.060 * S, 0.070 * S], 31, { stretch: 1.4 }), { k: 0.006 });
  // belt + buckle (rigid to the hips)
  trousers.add(torus(0.155 * S, 0.014 * S).stretch(1.10, 1, 0.80).at(0, Hp[1] + 0.02 * S, 0),
    { k: 0.006, mat: 8, color: C(0.12, 0.10, 0.09), rough: 0.6, bone: 'hips' });
  trousers.add(box(0.035 * S, 0.028 * S, 0.012 * S, 0.004).at(0, Hp[1] + 0.02 * S, 0.125 * S),
    { k: 0.004, mat: 11, color: C(0.35, 0.33, 0.30), rough: 0.35, metal: 0.9, bone: 'hips' });
  trousers.paint(H.paintCloth({ sun: 0.5 }));
  trousers.paint(bloodPaint(0.7));
  trousers.paint(grimePaint(1.0));
  trousers.displace(H.folds(H.standardFolds(skel, 'all')), 0.014);

  /* ---------------- right boot (left foot is bare) ---------------- */
  const shoes = sc.part('shoes', { res: 0.004, tris: 3000, bone: 'footR', weightSoft: 0.02 });
  H.buildBoot(shoes, 'R', { skel, kind: 'combat', color: C(0.16, 0.13, 0.11), height: 0.14 });
  shoes.paint(grimePaint(1.0));
  shoes.paint(bloodPaint(0.4));

  return sc;
}

export const sculpt = build;
export default build;
