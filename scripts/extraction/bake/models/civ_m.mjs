// Civilians: injured man about 45. Light blue medic/scrub shirt under a dark
// open jacket, cargo trousers, shoes, beard, bandaged head and arm.
// Metres, Y up, +Z front, left = +X. Bind pose = A-pose. No zombie values.
import {
  clamp, lerp, ellipsoid, capsule, cone, box, torus, tube, strap, noise3, fbm3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import {
  buildBody, buildHead, buildHand, buildBoot, clothLayer,
  standardFolds, folds, paintSkin, paintCloth, paintDirt, paintBlood,
} from './_human.mjs';

const S = 1.77 / 1.80; // 1.77 m
const name = 'civ_m';
const BUILD = { muscle: 0.55, fat: 0.40, gaunt: 0.05 };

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
  const skin = [0.62, 0.46, 0.38];
  const hairCol = [0.28, 0.27, 0.25];
  const scrubCol = [0.55, 0.68, 0.78];
  const jacketCol = [0.16, 0.17, 0.20];
  const cargoCol = [0.24, 0.24, 0.21];

  /* ---------------- body ---------------- */
  const body = sculpt.part('body', { res: 0.006, tris: 8000, bone: 'spine', weightSoft: 0.03 });
  buildBody(body, { skel, build: BUILD, seed, color: skin, mat: 0, rough: 0.55 });
  body.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin, wounds: [] }));
  body.paint(paintDirt({ amount: 0.5, mud: [0.15, 0.13, 0.10] }));

  /* ---------------- head + fine teeth ---------------- */
  const teeth = sculpt.part('teeth', { res: 0.0012, tris: 2500, bone: 'jaw', weightSoft: 0.01 });
  const head = sculpt.part('head', { res: 0.0024, tris: 11000, bone: 'head', weightSoft: 0.02 });
  buildHead(head, {
    skel, sex: 'm', gaunt: 0.10, age: 0.5, zombie: 0, jawOpen: 0,
    seed: seed + 1, skin, eyeColor: [0.30, 0.32, 0.34], teethPart: teeth,
    hair: { style: 'buzz', color: hairCol }, tornCheek: null,
  });
  addFaceDetails(head, skel, s, skin);
  addBeard(head, skel, s);
  addHeadBandage(head, skel, s);
  head.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin, wounds: [] }));
  head.paint(paintDirt({ amount: 0.35 }));
  head.paint(makeBeardPaint(skel, s));
  teeth.paint(paintDirt({ amount: 0.2 }));

  /* ---------------- hands (natural, relaxed) ---------------- */
  const handL = sculpt.part('handL', { res: 0.0026, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  buildHand(handL, { skel, side: 'L', pose: 'relaxed', seed: seed + 2, color: skin, mat: 0, rough: 0.55 });
  handL.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin }));
  const handR = sculpt.part('handR', { res: 0.0026, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  buildHand(handR, { skel, side: 'R', pose: 'relaxed', seed: seed + 3, color: skin, mat: 0, rough: 0.55 });
  handR.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin }));

  /* ---------------- cloth ---------------- */
  const cloth = sculpt.part('cloth', { res: 0.005, tris: 12000, bone: 'spine', weightSoft: 0.03 });
  // light blue medic scrub shirt (inner), short sleeves, V-neck
  clothLayer(cloth, {
    skel, kind: 'shirt', build: BUILD, color: scrubCol, mat: 21, rough: 0.9,
    thickness: 0.004, looseness: 0.006, sleeves: 0.35, seed: seed + 4, bone: 'spine',
  });
  addScrubDetails(cloth, skel, s, scrubCol);
  // dark open jacket over it
  clothLayer(cloth, {
    skel, kind: 'jacket', build: BUILD, color: jacketCol, mat: 5, rough: 0.85,
    thickness: 0.008, looseness: 0.014, sleeves: 1.0, seed: seed + 5, bone: 'spine',
  });
  addJacketOpen(cloth, skel, s, jacketCol);
  // cargo trousers
  clothLayer(cloth, {
    skel, kind: 'trousers', build: BUILD, color: cargoCol, mat: 5, rough: 0.9,
    thickness: 0.006, looseness: 0.010, legs: 1.0, seed: seed + 6, bone: 'hips',
  });
  addCargoDetails(cloth, skel, s, cargoCol);
  addArmBandage(cloth, skel, s);

  cloth.paint(paintCloth({ sun: 1 }));
  cloth.paint(paintDirt({ amount: 0.6, mud: [0.15, 0.13, 0.10] }));
  cloth.paint(paintBlood({ amount: 0.30 }));
  cloth.paint(makeCivMPaint(skel, s));
  cloth.displace(folds(standardFolds(skel, 'all')), 0.018);

  /* ---------------- shoes ---------------- */
  const shoes = sculpt.part('shoes', { res: 0.004, tris: 3000, bone: 'footL', weightSoft: 0.02 });
  buildBoot(shoes, 'L', { skel, kind: 'shoe', color: [0.18, 0.16, 0.14], height: 0.12 });
  buildBoot(shoes, 'R', { skel, kind: 'shoe', color: [0.18, 0.16, 0.14], height: 0.12 });
  shoes.paint(paintDirt({ amount: 0.9 }));
  shoes.paint(paintBlood({ amount: 0.25 }));

  return sculpt;
}

function addFaceDetails(part, skel, s, skin) {
  const Hd = bp(skel, 'head');
  for (const sgn of [1, -1]) {
    const ex = Hd[0] + sgn * 0.0315 * s, ey = Hd[1] + 0.109 * s, ez = Hd[2] + 0.0765 * s;
    part.add(ellipsoid(0.016 * s, 0.004 * s, 0.012 * s).at(ex, ey + 0.006 * s, ez + 0.004 * s),
      { k: 0.004, mat: 0, color: skin, rough: 0.5, bone: 'head' });
    part.add(ellipsoid(0.014 * s, 0.005 * s, 0.008 * s).at(ex, ey - 0.012 * s, ez + 0.002 * s),
      { k: 0.004, mat: 0, color: [skin[0] * 0.92, skin[1] * 0.86, skin[2] * 0.86], rough: 0.6, bone: 'head' });
  }
}

// short greying beard: a thin shell over the chin / jaw, below the mouth
function addBeard(part, skel, s) {
  const Hd = bp(skel, 'head');
  const col = [0.22, 0.20, 0.18];
  part.add(ellipsoid(0.050 * s, 0.030 * s, 0.030 * s).shell(0.004 * s)
    .at(Hd[0], Hd[1] + 0.004 * s, Hd[2] + 0.070 * s),
    { k: 0.006, mat: 15, color: col, rough: 0.8, bone: 'jaw' });
  for (const sgn of [1, -1]) {
    part.add(ellipsoid(0.016 * s, 0.026 * s, 0.020 * s).shell(0.003 * s)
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

function addHeadBandage(part, skel, s) {
  const Hd = bp(skel, 'head');
  const skull = ellipsoid(0.077 * s, 0.093 * s, 0.097 * s).at(Hd[0], Hd[1] + 0.130 * s, Hd[2] - 0.008 * s);
  const region = ellipsoid(0.090 * s, 0.018 * s, 0.105 * s).at(Hd[0], Hd[1] + 0.100 * s, Hd[2]);
  part.wrap(region, {
    of: skull, thick: 0.004 * s, off: 0.002 * s, k: 0.004,
    mat: 21, color: [0.78, 0.75, 0.68], rough: 0.9, bone: 'head',
  });
  const region2 = ellipsoid(0.088 * s, 0.014 * s, 0.103 * s).at(Hd[0], Hd[1] + 0.075 * s, Hd[2]);
  part.wrap(region2, {
    of: skull, thick: 0.003 * s, off: 0.002 * s, k: 0.004,
    mat: 21, color: [0.76, 0.73, 0.66], rough: 0.9, bone: 'head',
  });
  const p0 = [Hd[0] + 0.07 * s, Hd[1] + 0.09 * s, Hd[2] - 0.02 * s];
  const p1 = [Hd[0] + 0.09 * s, Hd[1] + 0.02 * s, Hd[2] - 0.04 * s];
  const p2 = [Hd[0] + 0.08 * s, Hd[1] - 0.06 * s, Hd[2] - 0.03 * s];
  part.add(strap([p0, p1, p2], 0.012 * s, 0.002 * s, [0, 0, 1]),
    { k: 0.004, mat: 21, color: [0.76, 0.73, 0.66], rough: 0.9, bone: 'head' });
}

function addScrubDetails(part, skel, s, col) {
  const Nk = bp(skel, 'neck'), Ch = bp(skel, 'chest');
  // V-neck opening
  part.sub(box(0.030 * s, 0.040 * s, 0.030 * s, 0.006 * s).rot(0.4, 0, 0)
    .at(0, Nk[1] - 0.030 * s, Nk[2] + 0.080 * s), { k: 0.004, mat: 21, color: col, rough: 0.9, bone: 'neck' });
  // chest pocket with pen
  part.add(box(0.040 * s, 0.045 * s, 0.008 * s, 0.004 * s).at(-0.06 * s, Ch[1] + 0.02 * s, 0.118 * s),
    { k: 0.005, mat: 21, color: [0.50, 0.62, 0.72], rough: 0.9, bone: 'chest' });
  part.add(box(0.004 * s, 0.030 * s, 0.004 * s, 0.001 * s).at(-0.05 * s, Ch[1] + 0.03 * s, 0.124 * s),
    { k: 0.002, mat: 11, color: [0.30, 0.30, 0.34], rough: 0.4, metal: 0.7, bone: 'chest' });
}

function addJacketOpen(part, skel, s, col) {
  const Hp = bp(skel, 'hips'), Nk = bp(skel, 'neck'), Ch = bp(skel, 'chest');
  const y0 = Hp[1] + 0.04 * s, y1 = Nk[1] - 0.04 * s;
  const cy = (y0 + y1) / 2, hh = (y1 - y0) / 2;
  // open front: cut the jacket shell only
  part.sub(box(0.030 * s, hh, 0.030 * s, 0.006 * s).at(0, cy, 0.130 * s),
    { k: 0.006, mat: 5, color: col, rough: 0.85, bone: 'spine' });
  // lapels
  for (const sgn of [1, -1]) {
    part.add(box(0.030 * s, 0.070 * s, 0.010 * s, 0.004 * s).rot(0.2, sgn * 0.3, sgn * 0.2)
      .at(sgn * 0.05 * s, Nk[1] - 0.06 * s, 0.120 * s),
      { k: 0.006, mat: 5, color: [0.20, 0.21, 0.24], rough: 0.85, bone: 'chest' });
  }
  // collar
  part.add(torus(0.075 * s, 0.014 * s).at(0, Nk[1] - 0.02 * s, -0.01 * s),
    { k: 0.008, mat: 5, color: col, rough: 0.85, bone: 'neck' });
}

function addCargoDetails(part, skel, s, col) {
  const Hp = bp(skel, 'hips');
  // belt + buckle
  part.add(torus(0.165 * s, 0.012 * s).at(Hp[0], Hp[1] + 0.06 * s, Hp[2]),
    { k: 0.006, mat: 8, color: [0.12, 0.10, 0.08], rough: 0.7, bone: 'hips' });
  part.add(box(0.03 * s, 0.02 * s, 0.01 * s, 0.003 * s).at(0, Hp[1] + 0.06 * s, 0.11 * s),
    { k: 0.004, mat: 11, color: [0.35, 0.35, 0.38], rough: 0.4, metal: 0.8, bone: 'hips' });
  // cargo pockets with flaps
  for (const side of ['L', 'R']) {
    const th = bp(skel, 'thigh' + side);
    const sx = side === 'L' ? 0.06 * s : -0.06 * s;
    part.add(box(0.045 * s, 0.06 * s, 0.014 * s, 0.004 * s).at(th[0] + sx, th[1] - 0.10 * s, th[2] + 0.04 * s),
      { k: 0.006, mat: 5, color: [0.22, 0.22, 0.19], rough: 0.9, bone: 'thigh' + side });
    part.add(box(0.047 * s, 0.016 * s, 0.016 * s, 0.003 * s).at(th[0] + sx, th[1] - 0.07 * s, th[2] + 0.045 * s),
      { k: 0.004, mat: 5, color: [0.20, 0.20, 0.17], rough: 0.9, bone: 'thigh' + side });
  }
  // knee patches
  for (const side of ['L', 'R']) {
    const kn = bp(skel, 'shin' + side);
    part.add(box(0.05 * s, 0.06 * s, 0.010 * s, 0.004 * s).at(kn[0], kn[1] + 0.01 * s, kn[2] + 0.05 * s),
      { k: 0.006, mat: 5, color: [0.20, 0.20, 0.18], rough: 0.9, bone: 'shin' + side });
  }
}

function addArmBandage(part, skel, s) {
  const fa = bp(skel, 'forearmR'), ha = bp(skel, 'handR');
  const of = cone(fa, ha, 0.045 * s, 0.028 * s);
  const region = capsule(vlerp(fa, ha, 0.2), vlerp(fa, ha, 0.8), 0.05 * s);
  part.wrap(region, {
    of, thick: 0.003 * s, off: 0.002 * s, k: 0.004,
    mat: 21, color: [0.82, 0.80, 0.75], rough: 0.9, bone: 'forearmR',
  });
  const region2 = capsule(vlerp(fa, ha, 0.35), vlerp(fa, ha, 0.65), 0.048 * s);
  part.wrap(region2, {
    of, thick: 0.0025 * s, off: 0.003 * s, k: 0.004,
    mat: 21, color: [0.80, 0.78, 0.73], rough: 0.9, bone: 'forearmR',
  });
  // loose tail
  const p0 = vlerp(fa, ha, 0.5);
  const p1 = [p0[0] + 0.01 * s, p0[1] - 0.06 * s, p0[2] + 0.02 * s];
  part.add(strap([p0, p1], 0.010 * s, 0.002 * s, [0, 0, 1]),
    { k: 0.004, mat: 21, color: [0.80, 0.78, 0.73], rough: 0.9, bone: 'forearmR' });
}

function makeCivMPaint(skel, s) {
  const Hd = bp(skel, 'head');
  const eyeL = [Hd[0] + 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0765 * s];
  const eyeR = [Hd[0] - 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0765 * s];
  const bandY = Hd[1] + 0.10 * s;
  const bloodSpot = [Hd[0] + 0.03 * s, bandY + 0.005 * s, Hd[2] + 0.08 * s];
  return function (x, y, z, v) {
    if (v == null) return;
    // iris / pupil / sclera (open eyes)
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
            v.r = pupil ? 0.02 : 0.25; v.g = pupil ? 0.02 : 0.30; v.b = pupil ? 0.02 : 0.34;
            v.rough = 0.15;
          } else if (rr < 0.011 * s) {
            v.r = 0.86; v.g = 0.85; v.b = 0.83; v.rough = 0.25;
          }
        }
      }
    }
    // greying hair
    if (v.mat === 15) {
      const n = fbm3(x * 80, y * 80, z * 80, 3) * 0.5 + 0.5;
      const t = clamp(n - 0.3, 0, 1) * 0.6;
      v.r = lerp(v.r, 0.55, t); v.g = lerp(v.g, 0.54, t); v.b = lerp(v.b, 0.52, t);
    }
    // blood spot on the head bandage
    if (v.mat === 21) {
      const d = Math.hypot(x - bloodSpot[0], y - bloodSpot[1], z - bloodSpot[2]);
      if (d < 0.025 * s) {
        const n = fbm3(x * 60, y * 60, z * 60, 3) * 0.5 + 0.5;
        const t = clamp((0.025 * s - d) / (0.025 * s), 0, 1) * n;
        v.r = lerp(v.r, 0.38, t); v.g = lerp(v.g, 0.06, t); v.b = lerp(v.b, 0.06, t);
        v.rough = lerp(v.rough, 0.55, t);
      }
    }
  };
}

export { civM as build, civM as civ_m, skeleton, sockets, name };
export default civM;
