// Civilians: "Maya", injured woman about 30. Bright-yellow CLOSED rain jacket,
// jeans, small backpack on the back with straps, ponytail of clumps, bandaged
// forearm with blood. Healthy but dirty. Colours LINEAR in the paint hook.
import {
  clamp, lerp, ellipsoid, capsule, cone, box, cyl, torus, tube, strap, fn, noise3, fbm3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import {
  buildBody, buildHead, buildHand, buildBoot, clothLayer, coverBody,
  standardFolds, folds, paintSkin, paintCloth, paintDirt, paintBlood,
} from './_human.mjs';

const S = 0.925; // 1.665 m
const name = 'civ_f';
const BUILD = { muscle: 0.35, fat: 0.45, gaunt: 0.12 };

const S2L = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const C = (r, g, b) => [S2L(r), S2L(g), S2L(b)];

function vlerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function bp(skel, n) { const i = skel.boneIndex[n]; return skel.bones[i].pos; }
function makeSkeleton(scale, shoulder, hip) {
  return scaleSkeleton(HUMANOID, function (n, p) {
    let xs = scale;
    if (n.startsWith('clav') || n.startsWith('upperArm') || n.startsWith('forearm') ||
        n.startsWith('hand') || n.startsWith('fingers')) xs = scale * shoulder;
    else if (n.startsWith('thigh') || n.startsWith('shin') || n.startsWith('foot') ||
             n.startsWith('toe')) xs = scale * hip;
    return [p[0] * xs, p[1] * scale, p[2] * scale];
  });
}
function bloodPaint(amount) {
  const blood = [0.080, 0.012, 0.010], dark = [0.030, 0.005, 0.005];
  return function (x, y, z, v) {
    if (v == null || (v.rough !== undefined && v.rough < 0.12)) return;
    const drip = fbm3(x * 22, y * 3, z * 22, 4) * 0.5 + 0.5;
    const t = clamp(amount * Math.max(0, drip - 0.5) * 1.5, 0, 1);
    if (t > 0) {
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, blood[0], t); g = lerp(g, blood[1], t); b = lerp(b, blood[2], t);
      if (drip > 0.8) { r = lerp(r, dark[0], 0.4); g = lerp(g, dark[1], 0.4); b = lerp(b, dark[2], 0.4); }
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
      if (v.rough !== undefined) v.rough = clamp(v.rough - t * 0.2, 0, 1);
    }
  };
}
function grimePaint(amount) {
  const mud = [0.050, 0.040, 0.030];
  return function (x, y, z, v) {
    if (v == null || (v.rough !== undefined && v.rough < 0.12) || v.mat === 16) return;
    const h = clamp(y / 0.7, 0, 1);
    const n = fbm3(x * 14, y * 14, z * 14, 3) * 0.5 + 0.5;
    const t = amount * (1 - h) * (0.35 + 0.65 * n);
    if (t > 0) {
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, mud[0], t * 0.6); g = lerp(g, mud[1], t * 0.6); b = lerp(b, mud[2], t * 0.6);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    }
  };
}

const skeleton = makeSkeleton(S, 0.89, 1.05);
const sockets = {
  head: { bone: 'head', pos: [0, 0.11 * S, 0.03 * S] },
  handL: { bone: 'handL', pos: [0, 0, 0] },
  handR: { bone: 'handR', pos: [0, 0, 0] },
  waist: { bone: 'hips', pos: [0, 0, 0] },
};

function civF(sculpt, opts) {
  if (!sculpt) sculpt = new Sculpt('civ_f', { skeleton, sockets, aoScale: 1.05 });
  if (!sculpt.sockets) sculpt.sockets = {};
  Object.assign(sculpt.sockets, sockets);
  const skel = sculpt.skeleton || skeleton;
  const s = S;
  const seed = 918273;
  const skin = C(0.68, 0.52, 0.44);
  const hairCol = C(0.10, 0.06, 0.04);
  const shirtCol = C(0.36, 0.36, 0.39);
  const jacketCol = C(0.85, 0.70, 0.10), jacketEdge = C(0.75, 0.60, 0.08);
  const jeansCol = C(0.22, 0.28, 0.38);

  /* ---------------- body ---------------- */
  const body = sculpt.part('body', { res: 0.006, tris: 8000, bone: 'spine', weightSoft: 0.03 });
  buildBody(body, { skel, build: BUILD, seed, color: skin, mat: 0, rough: 0.55 });
  // Hide the body under the clothes: rain jacket, jeans.
  coverBody(body, { skel, kind: 'jacket', sleeves: 1.0, build: BUILD, sex: 'f' });
  coverBody(body, { skel, kind: 'trousers', legs: 1.0, build: BUILD, sex: 'f' });
  body.paint(paintSkin({ skel, zombie: 0, sex: 'f', skin, wounds: [] }));
  body.paint(grimePaint(0.5));

  /* ---------------- head + teeth + ponytail ---------------- */
  const teeth = sculpt.part('teeth', { res: 0.0012, tris: 2500, bone: 'jaw', weightSoft: 0.01 });
  const head = sculpt.part('head', { res: 0.0024, tris: 11000, bone: 'head', weightSoft: 0.02 });
  buildHead(head, {
    skel, sex: 'f', gaunt: 0.15, age: 0.3, zombie: 0, jawOpen: 0,
    seed: seed + 1, skin, eyeColor: C(0.32, 0.26, 0.18), teethPart: teeth,
    hair: { style: 'ponytail', color: hairCol }, tornCheek: null,
  });
  addPonytail(head, skel, s, hairCol, seed + 2);
  head.paint(paintSkin({ skel, zombie: 0, sex: 'f', skin, wounds: [] }));
  head.paint(grimePaint(0.35));
  teeth.paint(grimePaint(0.2));

  /* ---------------- hands ---------------- */
  const handL = sculpt.part('handL', { res: 0.0026, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  buildHand(handL, { skel, side: 'L', pose: 'relaxed', seed: seed + 3, color: skin, mat: 0, rough: 0.55 });
  handL.paint(paintSkin({ skel, zombie: 0, sex: 'f', skin }));
  const handR = sculpt.part('handR', { res: 0.0026, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  buildHand(handR, { skel, side: 'R', pose: 'relaxed', seed: seed + 4, color: skin, mat: 0, rough: 0.55 });
  handR.paint(paintSkin({ skel, zombie: 0, sex: 'f', skin }));

  /* ---------------- shirt (under jacket) ---------------- */
  const shirt = sculpt.part('shirt', { res: 0.005, tris: 5000, weightSoft: 0.030 });
  shirt.clothKind = 'garment';
  clothLayer(shirt, {
    skel, kind: 'shirt', build: BUILD, color: shirtCol, mat: 7, rough: 0.9,
    thickness: 0.004, looseness: 0.006, sleeves: 0.0, seed: seed + 5,
  });
  shirt.paint(paintCloth({ sun: 0.8 }));
  shirt.paint(grimePaint(0.4));

  /* ---------------- bright-yellow CLOSED rain jacket ---------------- */
  const jacket = sculpt.part('jacket', { res: 0.005, tris: 12000, weightSoft: 0.030 });
  jacket.clothKind = 'garment';
  clothLayer(jacket, {
    skel, kind: 'jacket', build: BUILD, color: jacketCol, mat: 3, rough: 0.7,
    thickness: 0.008, looseness: 0.014, sleeves: 1.0, seed: seed + 6,
  });
  const Hp = bp(skel, 'hips'), Nk = bp(skel, 'neck'), Ch = bp(skel, 'chest');
  // closed front zip + pull
  jacket.add(box(0.006 * s, 0.15 * s, 0.006 * s, 0.002).at(0, Ch[1] - 0.02 * s, Ch[2] + 0.130 * s),
    { k: 0.003, mat: 11, color: C(0.35, 0.35, 0.38), rough: 0.4, metal: 0.8, bone: 'chest' });
  jacket.add(box(0.012 * s, 0.016 * s, 0.008 * s, 0.003).at(0, Ch[1] + 0.10 * s, Ch[2] + 0.134 * s),
    { k: 0.002, mat: 11, color: C(0.30, 0.30, 0.33), rough: 0.4, metal: 0.8, bone: 'chest' });
  // collar + hood down: a real standing collar, not a floating ring
  jacket.add(cyl(0.030 * s, 0.085 * s, 0.006 * s).at(0, Nk[1] + 0.005 * s, -0.01 * s).shell(0.012 * s),
    { k: 0.008, mat: 3, color: jacketEdge, rough: 0.7, bone: 'neck' });
  jacket.add(ellipsoid(0.09 * s, 0.05 * s, 0.07 * s).at(0, Nk[1] - 0.02 * s, -0.06 * s),
    { k: 0.012, mat: 3, color: jacketCol, rough: 0.7, bone: 'neck' });
  // pockets + flaps
  for (const sgn of [1, -1]) {
    const px = sgn * 0.07 * s, py = Ch[1] - 0.08 * s, pz = 0.128 * s;
    jacket.add(box(0.035 * s, 0.045 * s, 0.012 * s, 0.004).at(px, py, pz),
      { k: 0.006, mat: 3, color: jacketEdge, rough: 0.7, bone: 'chest' });
    jacket.add(box(0.037 * s, 0.012 * s, 0.014 * s, 0.003).at(px, py + 0.026 * s, pz + 0.002 * s),
      { k: 0.004, mat: 3, color: jacketEdge, rough: 0.7, bone: 'chest' });
  }
  // elastic cuffs
  for (const side of ['L', 'R']) {
    const ha = bp(skel, 'hand' + side);
    jacket.add(box(0.04 * s, 0.02 * s, 0.04 * s, 0.006).at(ha[0], ha[1] + 0.02 * s, ha[2]),
      { k: 0.006, mat: 3, color: jacketEdge, rough: 0.7, bone: 'hand' + side });
  }
  jacket.paint(paintCloth({ sun: 1 }));
  jacket.paint(grimePaint(0.6));
  jacket.paint(bloodPaint(0.3));
  jacket.displace(folds(standardFolds(skel, 'all')), 0.016);

  /* ---------------- small backpack on the back + straps ---------------- */
  const pack = sculpt.part('pack', { res: 0.005, tris: 4000, bone: 'chest', weightSoft: 0.02 });
  const packC = [0, Ch[1] - 0.02 * s, -0.16 * s];
  pack.add(box(0.11 * s, 0.14 * s, 0.06 * s, 0.02 * s).at(packC[0], packC[1], packC[2]),
    { k: 0.01, mat: 5, color: C(0.20, 0.22, 0.18), rough: 0.9, bone: 'chest' });
  pack.add(box(0.10 * s, 0.05 * s, 0.05 * s, 0.015 * s).at(packC[0], packC[1] - 0.10 * s, packC[2] + 0.01 * s),
    { k: 0.008, mat: 5, color: C(0.17, 0.19, 0.15), rough: 0.9, bone: 'chest' });
  for (const sgn of [1, -1]) {
    const p0 = [sgn * 0.07 * s, Nk[1] - 0.03 * s, -0.06 * s];
    const p1 = [sgn * 0.08 * s, Ch[1] + 0.02 * s, 0.10 * s];
    const p2 = [sgn * 0.07 * s, Hp[1] + 0.06 * s, 0.10 * s];
    pack.add(strap([p0, p1, p2], 0.014 * s, 0.004 * s, [0, 0, 1]),
      { k: 0.006, mat: 5, color: C(0.18, 0.20, 0.16), rough: 0.9, bone: 'chest' });
  }
  pack.paint(grimePaint(0.6));

  /* ---------------- jeans ---------------- */
  const jeans = sculpt.part('jeans', { res: 0.005, tris: 8000, weightSoft: 0.030 });
  jeans.clothKind = 'trousers';
  clothLayer(jeans, {
    skel, kind: 'trousers', build: BUILD, color: jeansCol, mat: 6, rough: 0.85,
    thickness: 0.006, looseness: 0.010, legs: 1.0, seed: seed + 7,
  });
  jeans.paint(paintCloth({ sun: 0.8 }));
  jeans.paint(grimePaint(0.8));
  jeans.paint(bloodPaint(0.3));
  jeans.displace(folds(standardFolds(skel, 'all')), 0.016);

  /* ---------------- bandaged forearm with blood ---------------- */
  const band = sculpt.part('bandage', { res: 0.004, tris: 3000, bone: 'forearmR', weightSoft: 0.015 });
  {
    const fa = bp(skel, 'forearmR'), ha = bp(skel, 'handR');
    const of = cone(fa, ha, 0.045 * s, 0.028 * s);
    const region = capsule(vlerp(fa, ha, 0.2), vlerp(fa, ha, 0.8), 0.05 * s);
    band.wrap(region, {
      of, thick: 0.004 * s, off: 0.002 * s, k: 0.004,
      mat: 21, color: C(0.82, 0.80, 0.75), rough: 0.9, bone: 'forearmR',
    });
    const region2 = capsule(vlerp(fa, ha, 0.35), vlerp(fa, ha, 0.65), 0.048 * s);
    band.wrap(region2, {
      of, thick: 0.003 * s, off: 0.003 * s, k: 0.004,
      mat: 21, color: C(0.80, 0.78, 0.73), rough: 0.9, bone: 'forearmR',
    });
    const p0 = vlerp(fa, ha, 0.5);
    const p1 = [p0[0] + 0.01 * s, p0[1] - 0.06 * s, p0[2] + 0.02 * s];
    band.add(strap([p0, p1], 0.010 * s, 0.003 * s, [0, 0, 1]),
      { k: 0.004, mat: 21, color: C(0.80, 0.78, 0.73), rough: 0.9, bone: 'forearmR' });
  }
  band.paint(bloodPaint(0.9));
  band.paint(makeBandBlood(skel, s));

  /* ---------------- sneakers ---------------- */
  const shoes = sculpt.part('shoes', { res: 0.004, tris: 3000, bone: 'footL', weightSoft: 0.02 });
  buildBoot(shoes, 'L', { skel, kind: 'sneaker', color: C(0.30, 0.30, 0.32), height: 0.08 });
  buildBoot(shoes, 'R', { skel, kind: 'sneaker', color: C(0.30, 0.30, 0.32), height: 0.08 });
  shoes.paint(grimePaint(0.9));
  shoes.paint(bloodPaint(0.25));

  return sculpt;
}

function addPonytail(part, skel, s, col, seed) {
  const Hd = bp(skel, 'head');
  const tie = [Hd[0], Hd[1] + 0.120 * s, Hd[2] - 0.085 * s];
  part.add(torus(0.020 * s, 0.006 * s).rot(Math.PI / 2, 0, 0).at(tie[0], tie[1], tie[2]),
    { k: 0.004, mat: 21, color: C(0.20, 0.16, 0.14), rough: 0.8, bone: 'head' });
  const rng = (function (sd) { let a = sd >>> 0; return function () { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })(seed);
  // ponytail made of thick clumps
  for (let i = 0; i < 7; i++) {
    const ox = (rng() - 0.5) * 0.03 * s;
    const top = [tie[0] + ox * 0.5, tie[1], tie[2]];
    const mid = [tie[0] + ox, Hd[1] + 0.02 * s, Hd[2] - 0.11 * s];
    const bot = [tie[0] + ox * 1.4, Hd[1] - 0.16 * s - rng() * 0.06 * s, Hd[2] - 0.10 * s];
    part.add(tube([top, mid, bot], [0.016 * s, 0.014 * s, 0.006 * s], 0.008),
      { k: 0.01, mat: 15, color: col, rough: 0.6, bone: 'head' });
  }
}
function makeBandBlood(skel, s) {
  const fa = bp(skel, 'forearmR'), ha = bp(skel, 'handR');
  const mid = vlerp(fa, ha, 0.5);
  return function (x, y, z, v) {
    if (v == null || v.mat !== 21) return;
    const d = Math.hypot(x - mid[0], y - mid[1], z - mid[2]);
    if (d < 0.08 * s) {
      const n = fbm3(x * 40, y * 40, z * 40, 3) * 0.5 + 0.5;
      const t = clamp((0.08 * s - d) / (0.08 * s), 0, 1) * n * 0.85;
      v.r = lerp(v.r, 0.32, t); v.g = lerp(v.g, 0.04, t); v.b = lerp(v.b, 0.04, t);
      if (v.rough !== undefined) v.rough = lerp(v.rough, 0.55, t);
    }
  };
}

export { civF as build, civF as civ_f, skeleton, sockets, name };
export default civF;
