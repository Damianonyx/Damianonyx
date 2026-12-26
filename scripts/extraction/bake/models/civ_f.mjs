// Civilians: "Maya", injured woman about 30. Mustard rain jacket over a grey
// shirt, jeans, sneakers, dark ponytail, bandaged thigh, small backpack strap.
// Metres, Y up, +Z front, left = +X. Bind pose = A-pose. No zombie values.
import {
  clamp, lerp, ellipsoid, capsule, cone, box, torus, tube, strap, fn, noise3, fbm3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import {
  buildBody, buildHead, buildHand, buildBoot, clothLayer,
  standardFolds, folds, paintSkin, paintCloth, paintDirt, paintBlood,
} from './_human.mjs';

const S = 0.925; // 1.80 * 0.925 = 1.665 m
const name = 'civ_f';
const BUILD = { muscle: 0.35, fat: 0.45, gaunt: 0.12 };

function vlerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function bp(skel, n) {
  const i = skel.boneIndex[n];
  return skel.bones[i].pos;
}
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
  const skin = [0.68, 0.52, 0.44];
  const hairCol = [0.07, 0.045, 0.03];
  const jacketCol = [0.50, 0.36, 0.12];
  const shirtCol = [0.34, 0.34, 0.37];
  const jeansCol = [0.24, 0.29, 0.37];

  /* ---------------- body ---------------- */
  const body = sculpt.part('body', { res: 0.006, tris: 8000, bone: 'spine', weightSoft: 0.03 });
  buildBody(body, { skel, build: BUILD, seed, color: skin, mat: 0, rough: 0.55 });
  body.paint(paintSkin({ skel, zombie: 0, sex: 'f', skin, wounds: [] }));
  body.paint(paintDirt({ amount: 0.5, mud: [0.16, 0.13, 0.10] }));

  /* ---------------- head + fine teeth ---------------- */
  const teeth = sculpt.part('teeth', { res: 0.0012, tris: 2500, bone: 'jaw', weightSoft: 0.01 });
  const head = sculpt.part('head', { res: 0.0024, tris: 11000, bone: 'head', weightSoft: 0.02 });
  buildHead(head, {
    skel, sex: 'f', gaunt: 0.15, age: 0.3, zombie: 0, jawOpen: 0,
    seed: seed + 1, skin, eyeColor: [0.32, 0.26, 0.18], teethPart: teeth,
    hair: { style: 'ponytail', color: hairCol }, tornCheek: null,
  });
  addFaceDetails(head, skel, s, skin);
  addPonytail(head, skel, s, hairCol, seed + 2);
  head.paint(paintSkin({ skel, zombie: 0, sex: 'f', skin, wounds: [] }));
  head.paint(paintDirt({ amount: 0.35 }));
  teeth.paint(paintDirt({ amount: 0.2 }));

  /* ---------------- hands (natural, relaxed) ---------------- */
  const handL = sculpt.part('handL', { res: 0.0026, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  buildHand(handL, { skel, side: 'L', pose: 'relaxed', seed: seed + 3, color: skin, mat: 0, rough: 0.55 });
  handL.paint(paintSkin({ skel, zombie: 0, sex: 'f', skin }));
  const handR = sculpt.part('handR', { res: 0.0026, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  buildHand(handR, { skel, side: 'R', pose: 'relaxed', seed: seed + 4, color: skin, mat: 0, rough: 0.55 });
  handR.paint(paintSkin({ skel, zombie: 0, sex: 'f', skin }));

  /* ---------------- cloth ---------------- */
  const cloth = sculpt.part('cloth', { res: 0.005, tris: 12000, bone: 'spine', weightSoft: 0.03 });
  // grey knit shirt (inner layer)
  clothLayer(cloth, {
    skel, kind: 'shirt', build: BUILD, color: shirtCol, mat: 7, rough: 0.9,
    thickness: 0.004, looseness: 0.006, sleeves: 1.0, seed: seed + 5, bone: 'spine',
  });
  // mustard RIPSTOP rain jacket, open front
  clothLayer(cloth, {
    skel, kind: 'jacket', build: BUILD, color: jacketCol, mat: 3, rough: 0.75,
    thickness: 0.008, looseness: 0.014, sleeves: 1.0, seed: seed + 6, bone: 'spine',
  });
  addJacketDetails(cloth, skel, s, jacketCol);
  addBackpack(cloth, skel, s);
  // DENIM jeans
  clothLayer(cloth, {
    skel, kind: 'trousers', build: BUILD, color: jeansCol, mat: 6, rough: 0.85,
    thickness: 0.006, looseness: 0.010, legs: 1.0, seed: seed + 7, bone: 'hips',
  });
  addThighBandage(cloth, skel, s);

  cloth.paint(paintCloth({ sun: 1 }));
  cloth.paint(paintDirt({ amount: 0.8, mud: [0.16, 0.13, 0.10] }));
  cloth.paint(paintBlood({ amount: 0.35 }));
  cloth.paint(makeCivFPaint(skel, s));
  cloth.displace(folds(standardFolds(skel, 'all')), 0.018);

  /* ---------------- sneakers ---------------- */
  const shoes = sculpt.part('shoes', { res: 0.004, tris: 3000, bone: 'footL', weightSoft: 0.02 });
  buildBoot(shoes, 'L', { skel, kind: 'sneaker', color: [0.30, 0.30, 0.32], height: 0.08 });
  buildBoot(shoes, 'R', { skel, kind: 'sneaker', color: [0.30, 0.30, 0.32], height: 0.08 });
  shoes.paint(paintDirt({ amount: 0.9 }));
  shoes.paint(paintBlood({ amount: 0.25 }));

  return sculpt;
}

function addPonytail(part, skel, s, col, seed) {
  const Hd = bp(skel, 'head');
  // gathered tie at the back of the crown, then a heavy tail down the back
  const tie = [Hd[0], Hd[1] + 0.120 * s, Hd[2] - 0.085 * s];
  part.add(torus(0.020 * s, 0.006 * s).rot(Math.PI / 2, 0, 0).at(tie[0], tie[1], tie[2]),
    { k: 0.004, mat: 21, color: [0.20, 0.16, 0.14], rough: 0.8, bone: 'head' });
  const rng = (function (sd) { let a = sd >>> 0; return function () { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })(seed);
  for (let i = 0; i < 6; i++) {
    const ox = (rng() - 0.5) * 0.03 * s;
    const top = [tie[0] + ox * 0.5, tie[1], tie[2]];
    const mid = [tie[0] + ox, Hd[1] + 0.02 * s, Hd[2] - 0.11 * s];
    const bot = [tie[0] + ox * 1.4, Hd[1] - 0.16 * s - rng() * 0.06 * s, Hd[2] - 0.10 * s];
    part.add(tube([top, mid, bot], [0.014 * s, 0.012 * s, 0.005 * s], 0.008),
      { k: 0.01, mat: 15, color: col, rough: 0.6, bone: 'head' });
  }
}

function addFaceDetails(part, skel, s, skin) {
  const Hd = bp(skel, 'head');
  for (const sgn of [1, -1]) {
    const ex = Hd[0] + sgn * 0.0315 * s, ey = Hd[1] + 0.109 * s, ez = Hd[2] + 0.0765 * s;
    // heavy upper lid: tired, frightened, half-open eyes
    part.add(ellipsoid(0.016 * s, 0.004 * s, 0.012 * s).at(ex, ey + 0.006 * s, ez + 0.004 * s),
      { k: 0.004, mat: 0, color: skin, rough: 0.5, bone: 'head' });
    part.add(ellipsoid(0.014 * s, 0.005 * s, 0.008 * s).at(ex, ey - 0.012 * s, ez + 0.002 * s),
      { k: 0.004, mat: 0, color: [skin[0] * 0.92, skin[1] * 0.86, skin[2] * 0.86], rough: 0.6, bone: 'head' });
  }
}

function addJacketDetails(part, skel, s, col) {
  const Hp = bp(skel, 'hips'), Nk = bp(skel, 'neck'), Ch = bp(skel, 'chest');
  const y0 = Hp[1] + 0.05 * s, y1 = Nk[1] - 0.04 * s;
  const cy = (y0 + y1) / 2, hh = (y1 - y0) / 2;
  // open front slit (only cuts the jacket shell)
  part.sub(box(0.010 * s, hh, 0.018 * s, 0.002 * s).at(0, cy, 0.135 * s),
    { k: 0.002, mat: 3, color: col, rough: 0.8, bone: 'spine' });
  // zip
  part.add(box(0.004 * s, hh * 0.98, 0.004 * s, 0.001 * s).at(0, cy, 0.142 * s),
    { k: 0.002, mat: 11, color: [0.35, 0.35, 0.38], rough: 0.4, metal: 0.8, bone: 'spine' });
  // pockets + flaps
  for (const sgn of [1, -1]) {
    const px = sgn * 0.07 * s, py = Ch[1] - 0.08 * s, pz = 0.128 * s;
    part.add(box(0.035 * s, 0.045 * s, 0.012 * s, 0.004 * s).at(px, py, pz),
      { k: 0.006, mat: 3, color: [0.45, 0.32, 0.10], rough: 0.8, bone: 'chest' });
    part.add(box(0.037 * s, 0.012 * s, 0.014 * s, 0.003 * s).at(px, py + 0.026 * s, pz + 0.002 * s),
      { k: 0.004, mat: 3, color: [0.42, 0.30, 0.09], rough: 0.8, bone: 'chest' });
  }
  // hood down
  part.add(ellipsoid(0.09 * s, 0.05 * s, 0.07 * s).at(0, Nk[1] - 0.02 * s, -0.06 * s),
    { k: 0.012, mat: 3, color: col, rough: 0.8, bone: 'neck' });
  part.add(torus(0.075 * s, 0.012 * s).at(0, Nk[1] - 0.03 * s, -0.02 * s),
    { k: 0.008, mat: 3, color: [0.46, 0.33, 0.11], rough: 0.8, bone: 'neck' });
  // elastic cuffs
  for (const side of ['L', 'R']) {
    const ha = bp(skel, 'hand' + side);
    part.add(box(0.04 * s, 0.02 * s, 0.04 * s, 0.006 * s).at(ha[0], ha[1] + 0.02 * s, ha[2]),
      { k: 0.006, mat: 3, color: [0.45, 0.32, 0.10], rough: 0.8, bone: 'hand' + side });
  }
}

// small backpack on the back + one visible strap across the chest
function addBackpack(part, skel, s) {
  const Ch = bp(skel, 'chest'), Nk = bp(skel, 'neck'), Hp = bp(skel, 'hips');
  const packC = [0, Ch[1] - 0.02 * s, -0.16 * s];
  part.add(box(0.11 * s, 0.14 * s, 0.06 * s, 0.02 * s).at(packC[0], packC[1], packC[2]),
    { k: 0.01, mat: 5, color: [0.20, 0.22, 0.18], rough: 0.9, bone: 'chest' });
  part.add(box(0.10 * s, 0.05 * s, 0.05 * s, 0.015 * s).at(packC[0], packC[1] - 0.10 * s, packC[2] + 0.01 * s),
    { k: 0.008, mat: 5, color: [0.17, 0.19, 0.15], rough: 0.9, bone: 'chest' });
  // shoulder straps
  for (const sgn of [1, -1]) {
    const p0 = [sgn * 0.07 * s, Nk[1] - 0.03 * s, -0.06 * s];
    const p1 = [sgn * 0.08 * s, Ch[1] + 0.02 * s, 0.10 * s];
    const p2 = [sgn * 0.07 * s, Hp[1] + 0.06 * s, 0.10 * s];
    part.add(strap([p0, p1, p2], 0.014 * s, 0.003 * s, [0, 0, 1]),
      { k: 0.006, mat: 5, color: [0.18, 0.20, 0.16], rough: 0.9, bone: 'chest' });
  }
  // one loose strap end hanging across the front
  const a = [0.07 * s, Ch[1] + 0.02 * s, 0.11 * s];
  const b = [0.05 * s, Ch[1] - 0.10 * s, 0.12 * s];
  part.add(strap([a, b], 0.010 * s, 0.002 * s, [0, 0, 1]),
    { k: 0.004, mat: 5, color: [0.18, 0.20, 0.16], rough: 0.9, bone: 'chest' });
}

function addThighBandage(part, skel, s) {
  const th = bp(skel, 'thighL'), sh = bp(skel, 'shinL');
  const of = cone(th, sh, 0.095 * s, 0.060 * s);
  for (let i = 0; i < 3; i++) {
    const t0 = 0.30 + i * 0.15, t1 = t0 + 0.12;
    const a = vlerp(th, sh, t0), b = vlerp(th, sh, t1);
    const region = capsule(a, b, 0.105 * s);
    part.wrap(region, {
      of, thick: 0.0035 * s, off: 0.002 * s, k: 0.004,
      mat: 21, color: [0.80, 0.78, 0.72], rough: 0.9, bone: 'thighL',
    });
  }
  const p0 = vlerp(th, sh, 0.55);
  const p1 = [p0[0] + 0.02 * s, p0[1] - 0.12 * s, p0[2] + 0.02 * s];
  const p2 = [p1[0] + 0.01 * s, p1[1] - 0.08 * s, p1[2] + 0.01 * s];
  part.add(strap([p0, p1, p2], 0.012 * s, 0.002 * s, [0, 0, 1]),
    { k: 0.004, mat: 21, color: [0.78, 0.75, 0.68], rough: 0.9, bone: 'thighL' });
}

function makeCivFPaint(skel, s) {
  const Hd = bp(skel, 'head');
  const thL = bp(skel, 'thighL'), shL = bp(skel, 'shinL');
  const kneeL = bp(skel, 'shinL'), kneeR = bp(skel, 'shinR');
  const midThigh = vlerp(thL, shL, 0.5);
  const eyeL = [Hd[0] + 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0765 * s];
  const eyeR = [Hd[0] - 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0765 * s];
  return function (x, y, z, v) {
    if (v == null) return;
    // iris / pupil / sclera painted by position (open, frightened eyes)
    if (v.mat === 0) {
      for (let i = 0; i < 2; i++) {
        const e = i === 0 ? eyeL : eyeR;
        const dx = x - e[0], dy = y - e[1], dz = z - e[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        const r2 = 0.013 * s;
        if (d2 < r2 * r2 && dz > 0.004 * s) {
          const rr = Math.hypot(dx, dy);
          if (rr < 0.006 * s) {
            const pupil = rr < 0.0025 * s;
            v.r = pupil ? 0.02 : 0.28; v.g = pupil ? 0.02 : 0.20; v.b = pupil ? 0.02 : 0.12;
            v.rough = 0.15;
          } else if (rr < 0.011 * s) {
            v.r = 0.86; v.g = 0.85; v.b = 0.83; v.rough = 0.25;
          }
        }
      }
    }
    // blood soaked into the thigh bandage
    if (v.mat === 21) {
      const dTh = Math.hypot(x - midThigh[0], y - midThigh[1], z - midThigh[2]);
      if (dTh < 0.12 * s) {
        const n = fbm3(x * 30, y * 30, z * 30, 3) * 0.5 + 0.5;
        const t = clamp((0.12 * s - dTh) / (0.12 * s), 0, 1) * n * 0.8;
        v.r = lerp(v.r, 0.35, t); v.g = lerp(v.g, 0.05, t); v.b = lerp(v.b, 0.05, t);
        v.rough = lerp(v.rough, 0.6, t);
      }
    }
    // worn knees on the denim
    if (v.mat === 6) {
      const dK = Math.min(
        Math.hypot(x - kneeL[0], y - kneeL[1], z - kneeL[2]),
        Math.hypot(x - kneeR[0], y - kneeR[1], z - kneeR[2]));
      if (dK < 0.10 * s) {
        const n = fbm3(x * 25, y * 25, z * 25, 3) * 0.5 + 0.5;
        const t = clamp((0.10 * s - dK) / (0.10 * s), 0, 1) * 0.5 * n;
        v.r = lerp(v.r, 0.45, t); v.g = lerp(v.g, 0.48, t); v.b = lerp(v.b, 0.52, t);
      }
    }
    // dirt on the tired face
    if (v.mat === 0 || v.mat === 1) {
      const dFace = Math.hypot(x - Hd[0], y - (Hd[1] + 0.1 * s), z - (Hd[2] + 0.05 * s));
      if (dFace < 0.12 * s) {
        const n = fbm3(x * 50, y * 50, z * 50, 3) * 0.5 + 0.5;
        const t = clamp(n - 0.4, 0, 1) * 0.3;
        v.r = lerp(v.r, 0.35, t); v.g = lerp(v.g, 0.28, t); v.b = lerp(v.b, 0.22, t);
      }
    }
  };
}

export { civF as build, civF as civ_f, skeleton, sockets, name };
export default civF;
