// Civilians: injured man about 45. Orange-red CLOSED puffer jacket over a shirt,
// grey trousers, blood on one leg with a bandage, short grey hair + beard.
// Healthy but dirty. Colours LINEAR in the paint hook. Bones/sockets unchanged.
import {
  clamp, lerp, ellipsoid, capsule, cone, box, cyl, torus, tube, strap, fn, noise3, fbm3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import {
  buildBody, buildHead, buildHand, buildBoot, clothLayer, coverBody,
  standardFolds, folds, paintSkin, paintCloth, paintDirt, paintBlood,
} from './_human.mjs';

const S = 1.77 / 1.80; // 1.77 m
const name = 'civ_m';
const BUILD = { muscle: 0.55, fat: 0.40, gaunt: 0.05 };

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
// dark dried blood / grime in LINEAR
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

const skeleton = makeSkeleton(S, 1.0, 1.0);
const sockets = {
  head: { bone: 'head', pos: [0, 0.11 * S, 0.03 * S] },
  handL: { bone: 'handL', pos: [0, 0, 0] },
  handR: { bone: 'handR', pos: [0, 0, 0] },
  waist: { bone: 'hips', pos: [0, 0, 0] },
};

function civM(sculpt, opts) {
  if (!sculpt) sculpt = new Sculpt('civ_m', { skeleton, sockets, aoScale: 1.05 });
  if (!sculpt.sockets) sculpt.sockets = {};
  Object.assign(sculpt.sockets, sockets);
  const skel = sculpt.skeleton || skeleton;
  const s = S;
  const seed = 556677;
  const skin = C(0.62, 0.46, 0.38);
  const hairCol = C(0.42, 0.41, 0.40);
  const shirtCol = C(0.40, 0.40, 0.42);
  const pufferCol = C(0.72, 0.24, 0.12), pufferEdge = C(0.62, 0.19, 0.09);
  const trouserCol = C(0.34, 0.34, 0.35);

  /* ---------------- body ---------------- */
  const body = sculpt.part('body', { res: 0.006, tris: 8000, bone: 'spine', weightSoft: 0.03 });
  buildBody(body, { skel, build: BUILD, seed, color: skin, mat: 0, rough: 0.55 });
  // Hide the body under the clothes: shirt, puffer jacket, trousers.
  coverBody(body, { skel, kind: 'shirt', sleeves: 0.4, build: BUILD, sex: 'm' });
  coverBody(body, { skel, kind: 'jacket', sleeves: 1.0, build: BUILD, sex: 'm' });
  coverBody(body, { skel, kind: 'trousers', legs: 1.0, build: BUILD, sex: 'm' });
  body.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin, wounds: [] }));
  body.paint(grimePaint(0.5));

  /* ---------------- head + teeth ---------------- */
  const teeth = sculpt.part('teeth', { res: 0.0012, tris: 2500, bone: 'jaw', weightSoft: 0.01 });
  const head = sculpt.part('head', { res: 0.0024, tris: 11000, bone: 'head', weightSoft: 0.02 });
  buildHead(head, {
    skel, sex: 'm', gaunt: 0.10, age: 0.5, zombie: 0, jawOpen: 0,
    seed: seed + 1, skin, eyeColor: C(0.30, 0.32, 0.34), teethPart: teeth,
    hair: { style: 'buzz', color: hairCol }, tornCheek: null,
  });
  addBeard(head, skel, s, hairCol);
  head.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin, wounds: [] }));
  head.paint(grimePaint(0.35));
  head.paint(makeBeardPaint(skel, s));
  teeth.paint(grimePaint(0.2));

  /* ---------------- hands ---------------- */
  const handL = sculpt.part('handL', { res: 0.0026, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  buildHand(handL, { skel, side: 'L', pose: 'relaxed', seed: seed + 2, color: skin, mat: 0, rough: 0.55 });
  handL.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin }));
  const handR = sculpt.part('handR', { res: 0.0026, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  buildHand(handR, { skel, side: 'R', pose: 'relaxed', seed: seed + 3, color: skin, mat: 0, rough: 0.55 });
  handR.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin }));

  /* ---------------- shirt (under puffer) ---------------- */
  const shirt = sculpt.part('shirt', { res: 0.005, tris: 5000, weightSoft: 0.030 });
  shirt.clothKind = 'garment';
  clothLayer(shirt, {
    skel, kind: 'shirt', build: BUILD, color: shirtCol, mat: 21, rough: 0.9,
    thickness: 0.004, looseness: 0.006, sleeves: 0.4, seed: seed + 4,
  });
  shirt.paint(paintCloth({ sun: 0.8 }));
  shirt.paint(grimePaint(0.4));

  /* ---------------- orange-red CLOSED puffer jacket ---------------- */
  const jacket = sculpt.part('jacket', { res: 0.005, tris: 12000, weightSoft: 0.030 });
  jacket.clothKind = 'garment';
  clothLayer(jacket, {
    skel, kind: 'jacket', build: BUILD, color: pufferCol, mat: 3, rough: 0.7,
    thickness: 0.010, looseness: 0.016, sleeves: 1.0, seed: seed + 5,
  });
  const Hp = bp(skel, 'hips'), Nk = bp(skel, 'neck'), Ch = bp(skel, 'chest');
  // closed front zip
  jacket.add(box(0.006 * s, 0.15 * s, 0.006 * s, 0.002).at(0, Ch[1] - 0.02 * s, Ch[2] + 0.128 * s),
    { k: 0.003, mat: 11, color: C(0.35, 0.35, 0.38), rough: 0.4, metal: 0.8, bone: 'chest' });
  // real standing collar: 30 mm up around the neck, not a floating ring
  jacket.add(cyl(0.030 * s, 0.085 * s, 0.006 * s).at(0, Nk[1] + 0.005 * s, -0.01 * s).shell(0.012 * s),
    { k: 0.008, mat: 3, color: pufferEdge, rough: 0.7, bone: 'neck' });
  // horizontal quilt channels (grooves, not thin rings)
  for (let i = 0; i < 5; i++) {
    const yy = Hp[1] + 0.06 * s + i * 0.075 * s;
    const rr = 0.16 * s + i * 0.004 * s;
    jacket.groove(capsule([-rr, yy, 0.02 * s], [rr, yy, 0.02 * s], 0.006 * s),
      { width: 0.008 * s, depth: 0.004 * s, k: 0.003, mat: 3, color: pufferEdge, rough: 0.7, bone: 'spine' });
    jacket.groove(capsule([-rr, yy, -0.06 * s], [rr, yy, -0.06 * s], 0.006 * s),
      { width: 0.008 * s, depth: 0.004 * s, k: 0.003, mat: 3, color: pufferEdge, rough: 0.7, bone: 'spine' });
  }
  // pockets
  for (const sgn of [1, -1]) {
    jacket.add(box(0.045 * s, 0.055 * s, 0.012 * s, 0.004).at(sgn * 0.08 * s, Hp[1] + 0.10 * s, 0.120 * s),
      { k: 0.006, mat: 3, color: pufferEdge, rough: 0.7, bone: 'chest' });
  }
  jacket.paint(paintCloth({ sun: 1 }));
  jacket.paint(grimePaint(0.5));
  jacket.paint(bloodPaint(0.25));
  jacket.displace(folds(standardFolds(skel, 'all')), 0.016);

  /* ---------------- grey trousers + bandaged bleeding leg ---------------- */
  const trousers = sculpt.part('trousers', { res: 0.005, tris: 8000, weightSoft: 0.030 });
  trousers.clothKind = 'trousers';
  clothLayer(trousers, {
    skel, kind: 'trousers', build: BUILD, color: trouserCol, mat: 6, rough: 0.88,
    thickness: 0.006, looseness: 0.010, legs: 1.0, seed: seed + 6,
  });
  // bandage on the left shin + blood
  {
    const th = bp(skel, 'thighL'), sh = bp(skel, 'shinL'), ft = bp(skel, 'footL');
    const of = cone(th, sh, 0.095 * s, 0.060 * s);
    const a = vlerp(sh, ft, 0.15), b = vlerp(sh, ft, 0.55);
    trousers.wrap(capsule(a, b, 0.075 * s), {
      of, thick: 0.004 * s, off: 0.002 * s, k: 0.004,
      mat: 21, color: C(0.80, 0.78, 0.72), rough: 0.9, bone: 'shinL',
    });
  }
  trousers.paint(paintCloth({ sun: 0.8 }));
  trousers.paint(grimePaint(0.7));
  trousers.paint(bloodPaint(0.6));
  trousers.paint(makeLegBlood(skel, s));
  trousers.displace(folds(standardFolds(skel, 'all')), 0.016);

  /* ---------------- shoes ---------------- */
  const shoes = sculpt.part('shoes', { res: 0.004, tris: 3000, bone: 'footL', weightSoft: 0.02 });
  buildBoot(shoes, 'L', { skel, kind: 'shoe', color: C(0.18, 0.16, 0.14), height: 0.12 });
  buildBoot(shoes, 'R', { skel, kind: 'shoe', color: C(0.18, 0.16, 0.14), height: 0.12 });
  shoes.paint(grimePaint(0.9));
  shoes.paint(bloodPaint(0.25));

  return sculpt;
}

function addBeard(part, skel, s, col) {
  const Hd = bp(skel, 'head');
  part.add(ellipsoid(0.050 * s, 0.030 * s, 0.030 * s).shell(0.005 * s)
    .at(Hd[0], Hd[1] + 0.004 * s, Hd[2] + 0.070 * s),
    { k: 0.006, mat: 15, color: col, rough: 0.8, bone: 'jaw' });
  for (const sgn of [1, -1]) {
    part.add(ellipsoid(0.016 * s, 0.026 * s, 0.020 * s).shell(0.004 * s)
      .at(Hd[0] + sgn * 0.045 * s, Hd[1] + 0.020 * s, Hd[2] + 0.045 * s),
      { k: 0.005, mat: 15, color: col, rough: 0.8, bone: 'jaw' });
  }
}
function makeBeardPaint(skel, s) {
  const Hd = bp(skel, 'head');
  const jawY = Hd[1] + 0.02 * s, jawZ = Hd[2] + 0.07 * s;
  return function (x, y, z, v) {
    if (v == null || v.mat !== 0) return;
    const d = Math.hypot(x - Hd[0], (y - jawY) * 1.2, (z - jawZ) * 1.0);
    if (d < 0.07 * s && y < Hd[1] + 0.06 * s) {
      const n = noise3(x * 180, y * 180, z * 180) * 0.5 + 0.5;
      const t = clamp(n - 0.30, 0, 1) * 0.7 * clamp((0.07 * s - d) / (0.07 * s), 0, 1);
      v.r = lerp(v.r, 0.20, t); v.g = lerp(v.g, 0.18, t); v.b = lerp(v.b, 0.16, t);
    }
  };
}
function makeLegBlood(skel, s) {
  const sh = bp(skel, 'shinL'), ft = bp(skel, 'footL');
  const mid = vlerp(sh, ft, 0.35);
  return function (x, y, z, v) {
    if (v == null || v.mat === 16) return;
    const d = Math.hypot(x - mid[0], y - mid[1], z - mid[2]);
    if (d < 0.12 * s) {
      const n = fbm3(x * 30, y * 30, z * 30, 3) * 0.5 + 0.5;
      const t = clamp((0.12 * s - d) / (0.12 * s), 0, 1) * n * 0.8;
      v.r = lerp(v.r, 0.30, t); v.g = lerp(v.g, 0.04, t); v.b = lerp(v.b, 0.04, t);
      if (v.rough !== undefined) v.rough = lerp(v.rough, 0.55, t);
    }
  };
}

export { civM as build, civM as civ_m, skeleton, sockets, name };
export default civM;
