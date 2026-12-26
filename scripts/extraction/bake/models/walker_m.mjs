// Infected office worker — 1.78 m, gaunt, three weeks dead.
// Offline baker input. Node 22 ESM, no DOM, no three.js. Metres, Y up, +Z front.
// Cloth is produced by H.clothLayer (inflated anatomy, real neckline); the
// damage is cut as noise-warped rips with hanging flaps, never cookie-cutters.
import {
  TAU, clamp, lerp, smin,
  sphere, ellipsoid, capsule, cone, box, torus, tube, fn, noise3,
} from '../sdf.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import { Sculpt } from '../sculpt.mjs';
import * as H from './_human.mjs';

export const NAME = 'walker_m';
export const HEIGHT = 1.78;
const K = HEIGHT / 1.80;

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

// flat ribbon along a polyline whose cross-section twists about the path
function twistStrap(points, halfWidth, halfThick, up, twistRate) {
  const n = points.length;
  if (n < 2) throw new Error('twistStrap needs at least 2 points');
  let ux = up[0], uy = up[1], uz = up[2];
  const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
  const segs = [];
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (p[0] < mnx) mnx = p[0]; if (p[0] > mxx) mxx = p[0];
    if (p[1] < mny) mny = p[1]; if (p[1] > mxy) mxy = p[1];
    if (p[2] < mnz) mnz = p[2]; if (p[2] > mxz) mxz = p[2];
  }
  let acc = 0;
  for (let i = 0; i < n - 1; i++) {
    const a = points[i], b = points[i + 1];
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) continue;
    dx /= len; dy /= len; dz /= len;
    let sx = uy * dz - uz * dy, sy = uz * dx - ux * dz, sz = ux * dy - uy * dx;
    let sl = Math.hypot(sx, sy, sz);
    if (sl < 1e-9) { sx = 1; sy = 0; sz = 0; sl = 1; }
    sx /= sl; sy /= sl; sz /= sl;
    const nx = dy * sz - dz * sy, ny = dz * sx - dx * sz, nz = dx * sy - dy * sx;
    const ang = twistRate * acc, c = Math.cos(ang), s = Math.sin(ang);
    const rx = sx * c + nx * s, ry = sy * c + ny * s, rz = sz * c + nz * s;
    const tx = nx * c - sx * s, ty = ny * c - sy * s, tz = nz * c - sz * s;
    segs.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, dx, dy, dz, rx, ry, rz, tx, ty, tz, len / 2 + halfThick]);
    acc += len;
  }
  const hw = halfWidth, ht = halfThick;
  const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
  let R = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(points[i][0] - c[0], points[i][1] - c[1], points[i][2] - c[2]);
    if (d > R) R = d;
  }
  R += hw + ht;
  return fn(function (x, y, z) {
    let d = Infinity;
    for (let i = 0; i < segs.length; i++) {
      const sg = segs[i];
      const px = x - sg[0], py = y - sg[1], pz = z - sg[2];
      const a = px * sg[3] + py * sg[4] + pz * sg[5];
      const b = px * sg[6] + py * sg[7] + pz * sg[8];
      const cc = px * sg[9] + py * sg[10] + pz * sg[11];
      const qa = Math.abs(a) - sg[12], qb = Math.abs(b) - hw, qc = Math.abs(cc) - ht;
      const mx = Math.max(qa, 0), my = Math.max(qb, 0), mz = Math.max(qc, 0);
      const dd = Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(qa, qb, qc), 0);
      d = smin(d, dd, 0.002);
    }
    return d;
  }, c, R);
}

// Irregular, noise-warped rip. Elongated along Y (the weave), ragged edge.
// Bounded: finite centre + radius so the mesher can prune it.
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

// 2-3 hanging cloth flaps + frayed threads along the lower rim of a rip.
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

// three broken ribs jutting out of the left chest wound, over dark flesh
function addBrokenRibs(part, o) {
  const Ch = o.Ch, S = o.S;
  const boneCol = [0.72, 0.66, 0.52], fleshCol = [0.38, 0.07, 0.07];
  for (let i = 0; i < 3; i++) {
    const y = Ch[1] + (0.075 - i * 0.038) * S;
    const pts = [
      [0.035 * S, y, -0.055 * S],
      [0.115 * S, y - 0.006 * S, -0.010 * S],
      [0.135 * S, y - 0.012 * S, 0.045 * S],
      [0.095 * S, y - 0.018 * S, 0.085 * S],
    ];
    const r = 0.0065 * S;
    part.add(tube(pts, [r, r * 1.05, r * 0.95, r * 0.7], 0.004), { k: 0.004, mat: 16, color: boneCol, rough: 0.45, bone: 'chest' });
    const tip = pts[3], dir = vnorm(vsub(pts[3], pts[2]));
    part.add(cone(tip, vadd(tip, vscale(dir, 0.018 * S)), r * 0.7, r * 0.15), { k: 0.002, mat: 16, color: boneCol, rough: 0.4, bone: 'chest' });
    part.add(ellipsoid(0.016 * S, 0.012 * S, 0.014 * S).at(tip[0], tip[1], tip[2]), { k: 0.004, mat: 2, color: fleshCol, rough: 0.55, bone: 'chest' });
  }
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
const SKIN = [0.60, 0.45, 0.38];

export function build(SculptClass = Sculpt, opts = {}) {
  const bones = makeSkeleton();
  const skel = H.skelMap(bones);
  const S = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const sc = new SculptClass(NAME, { skeleton: bones, sockets: makeSockets(bones), aoScale: 1.0 });

  const Hp = skel.hips.pos, Sp = skel.spine.pos, Ch = skel.chest.pos, Nk = skel.neck.pos, Hd = skel.head.pos;
  const faL = skel.forearmL.pos, faR = skel.forearmR.pos;
  const shR = skel.shinR.pos;

  /* ---------------- body / skin ---------------- */
  const body = sc.part('body', { res: 0.006, tris: 8000, bone: 'spine', weightSoft: 0.03 });
  H.buildBody(body, { skel, seed: 11, build: BUILD, color: SKIN, mat: 0, rough: 0.55 });
  // left foot is bare (sole, instep, heel, toes); right gets a shoe later
  H.buildBoot(body, 'L', { skel, kind: 'bare', color: [0.58, 0.44, 0.37] });

  const neckWound = [Nk[0] + 0.055 * S, Nk[1] - 0.02 * S, Nk[2] + 0.035 * S];
  const chestWound = [Ch[0] + 0.085 * S, Ch[1] + 0.01 * S, Ch[2] + 0.075 * S];
  H.carveWounds(body, [
    { pos: neckWound, r: 0.030 * S, depth: 0.022 * S, n: [0.7, 0.1, 0.7], bone: 'neck' },
    { pos: chestWound, r: 0.070 * S, depth: 0.055 * S, n: [0.75, 0.05, 0.66], bone: 'chest' },
  ]);
  // dark wet flesh floor recessed inside the chest cavity: never an empty hole
  body.add(ellipsoid(0.058 * S, 0.050 * S, 0.030 * S).at(chestWound[0], chestWound[1], chestWound[2] - 0.020 * S),
    { k: 0.004, mat: 2, color: [0.28, 0.05, 0.05], rough: 0.55, bone: 'chest' });
  body.add(ellipsoid(0.020 * S, 0.016 * S, 0.014 * S).at(neckWound[0], neckWound[1], neckWound[2] - 0.010 * S),
    { k: 0.004, mat: 2, color: [0.30, 0.06, 0.06], rough: 0.55, bone: 'neck' });
  addBrokenRibs(body, { skel, S, Ch });
  body.paint(H.paintSkin({ skel, zombie: 1, sex: 'm', skin: SKIN, wounds: [
    { pos: neckWound, r: 0.055 * S },
    { pos: chestWound, r: 0.10 * S },
  ] }));
  body.paint(H.paintBlood({ amount: 0.85 }));
  body.paint(H.paintDirt({ amount: 0.75 }));

  /* ---------------- head + separate fine teeth ---------------- */
  const teeth = sc.part('teeth', { res: 0.0012, tris: 2500, bone: 'jaw', weightSoft: 0.01 });
  const head = sc.part('head', { res: 0.0024, tris: 11000, bone: 'head', weightSoft: 0.02 });
  H.buildHead(head, {
    skel, seed: 21, sex: 'm', gaunt: 0.55, age: 0.35, zombie: 1.0,
    jawOpen: 0.018, tornCheek: 'R', teethPart: teeth,
    hair: { style: 'patchy', color: [0.07, 0.06, 0.05] },
    skin: [0.58, 0.44, 0.38], eyeColor: [0.82, 0.82, 0.78],
  });
  head.paint(H.paintSkin({ skel, zombie: 1, sex: 'm', skin: [0.58, 0.44, 0.38] }));
  head.paint(H.paintBlood({ amount: 0.7 }));
  head.paint(H.paintDirt({ amount: 0.5 }));
  teeth.paint(H.paintDirt({ amount: 0.4 }));

  /* ---------------- hands ---------------- */
  const handL = sc.part('handL', { res: 0.0026, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  H.buildHand(handL, { skel, side: 'L', pose: 'claw', seed: 31, color: [0.58, 0.44, 0.37], mat: 0, rough: 0.55 });
  handL.paint(H.paintSkin({ skel, zombie: 1, skin: [0.58, 0.44, 0.37] }));
  handL.paint(H.paintBlood({ amount: 0.6 }));
  handL.paint(H.paintDirt({ amount: 0.6 }));

  const handR = sc.part('handR', { res: 0.0026, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  H.buildHand(handR, { skel, side: 'R', pose: 'relaxed', seed: 32, color: [0.58, 0.44, 0.37], mat: 0, rough: 0.55 });
  handR.paint(H.paintSkin({ skel, zombie: 1, skin: [0.58, 0.44, 0.37] }));
  handR.paint(H.paintBlood({ amount: 0.5 }));
  handR.paint(H.paintDirt({ amount: 0.6 }));

  /* ---------------- cloth (real garment volume from H.clothLayer) ---------------- */
  const cloth = sc.part('cloth', { res: 0.005, tris: 12000, bone: 'spine', weightSoft: 0.03 });
  const shirtCol = [0.55, 0.53, 0.48];
  const shirtLight = [0.60, 0.58, 0.53];
  const trouserCol = [0.13, 0.14, 0.17];

  // shirt: inflated anatomy, neckline at the neck base, short rolled sleeves
  H.clothLayer(cloth, {
    skel, kind: 'shirt', build: BUILD, color: shirtCol, mat: 21, rough: 0.88,
    thickness: 0.006, looseness: 0.010, sleeves: 0.45, torn: 0.12, seed: 71, bone: 'spine',
  });

  // open collar: two real wings folding out of the neckline
  for (const sgn of [1, -1]) {
    cloth.add(box(0.036 * S, 0.050 * S, 0.006 * S, 0.004 * S)
      .rot(0.55, sgn * 0.45, sgn * 0.22).at(sgn * 0.048 * S, Nk[1] - 0.030 * S, Nk[2] + 0.078 * S),
      { k: 0.006, mat: 21, color: shirtLight, rough: 0.85, bone: 'chest' });
  }
  // placket + buttons
  cloth.add(box(0.016 * S, 0.150 * S, 0.006 * S, 0.003 * S).at(0, Ch[1] - 0.030 * S, Ch[2] + 0.115 * S),
    { k: 0.004, mat: 21, color: [0.52, 0.50, 0.45], rough: 0.85, bone: 'chest' });
  for (let i = 0; i < 4; i++) {
    cloth.add(sphere(0.005 * S).at(0, Ch[1] + 0.050 * S - i * 0.045 * S, Ch[2] + 0.120 * S),
      { k: 0.002, mat: 11, color: [0.35, 0.33, 0.30], rough: 0.4, metal: 0.6, bone: 'chest' });
  }
  // loosened tie, twisted along its length, knot pulled askew
  const tiePts = [
    [0.004 * S, Nk[1] - 0.060 * S, Nk[2] + 0.098 * S],
    [0.010 * S, Nk[1] - 0.130 * S, Nk[2] + 0.112 * S],
    [0.018 * S, Ch[1] + 0.020 * S, Ch[2] + 0.122 * S],
    [0.026 * S, Sp[1] + 0.020 * S, Sp[2] + 0.118 * S],
    [0.034 * S, Sp[1] - 0.080 * S, Sp[2] + 0.100 * S],
  ];
  cloth.add(twistStrap(tiePts, 0.030 * S, 0.004 * S, [0, 0, 1], 2.4),
    { k: 0.004, mat: 21, color: [0.14, 0.15, 0.18], rough: 0.65, bone: 'chest' });
  cloth.add(box(0.024 * S, 0.022 * S, 0.013 * S, 0.005 * S).rot(0, 0, 0.3).at(0.004 * S, Nk[1] - 0.062 * S, Nk[2] + 0.102 * S),
    { k: 0.004, mat: 21, color: [0.14, 0.15, 0.18], rough: 0.65, bone: 'chest' });

  // rolled sleeve cuffs at the elbows
  cloth.add(torus(0.050 * S, 0.012 * S).rot(0, 0, 0.69).at(faL[0], faL[1], faL[2]),
    { k: 0.006, mat: 21, color: shirtLight, rough: 0.88, bone: 'forearmL' });
  cloth.add(torus(0.050 * S, 0.012 * S).rot(0, 0, -0.69).at(faR[0], faR[1], faR[2]),
    { k: 0.006, mat: 21, color: shirtLight, rough: 0.88, bone: 'forearmR' });

  // one shirt tail hanging out over the right hip
  cloth.add(ellipsoid(0.105 * S, 0.150 * S, 0.115 * S).at(-0.07 * S, Hp[1] - 0.07 * S, Hp[2] + 0.01 * S).shell(0.004 * S),
    { k: 0.006, mat: 21, color: shirtCol, rough: 0.88, bone: 'hips' });

  // chest rip: irregular, elongated, opens over the wound (ribs + flesh below)
  const chestRipC = [chestWound[0], chestWound[1], 0.100 * S];
  cloth.sub(ripShape(chestRipC, [0.075 * S, 0.100 * S, 0.090 * S], 11, { stretch: 1.5 }), { k: 0.006 });
  ripFlaps(cloth, [
    { p: [chestRipC[0] - 0.040 * S, chestRipC[1] - 0.085 * S, 0.120 * S], w: 0.030 * S, len: 0.055 * S, rz: 0.2, bone: 'chest' },
    { p: [chestRipC[0] + 0.030 * S, chestRipC[1] - 0.090 * S, 0.120 * S], w: 0.026 * S, len: 0.045 * S, rz: -0.3, bone: 'chest' },
    { p: [chestRipC[0] + 0.005 * S, chestRipC[1] - 0.095 * S, 0.122 * S], w: 0.020 * S, len: 0.060 * S, rz: 0.1, bone: 'chest' },
  ], shirtCol, 21, 12);

  // belly rip: torn open over the abdomen, skin showing through
  const bellyC = [Sp[0] + 0.030 * S, Sp[1] - 0.010 * S, 0.100 * S];
  cloth.sub(ripShape(bellyC, [0.050 * S, 0.070 * S, 0.080 * S], 23, { stretch: 1.6 }), { k: 0.006 });
  ripFlaps(cloth, [
    { p: [bellyC[0] - 0.030 * S, bellyC[1] - 0.060 * S, 0.118 * S], w: 0.026 * S, len: 0.045 * S, rz: 0.25, bone: 'spine' },
    { p: [bellyC[0] + 0.028 * S, bellyC[1] - 0.062 * S, 0.118 * S], w: 0.022 * S, len: 0.050 * S, rz: -0.2, bone: 'spine' },
  ], shirtCol, 21, 13);

  // trousers: real denim volume, no balloon belly
  H.clothLayer(cloth, {
    skel, kind: 'trousers', build: BUILD, color: trouserCol, mat: 6, rough: 0.9,
    thickness: 0.006, looseness: 0.008, legs: 1.0, seed: 72, bone: 'hips',
  });
  // right knee torn through: irregular rip, skin below
  const kneeC = [shR[0], shR[1], 0.060 * S];
  cloth.sub(ripShape(kneeC, [0.050 * S, 0.060 * S, 0.070 * S], 31, { stretch: 1.4 }), { k: 0.006 });
  ripFlaps(cloth, [
    { p: [kneeC[0] - 0.028 * S, kneeC[1] - 0.050 * S, 0.078 * S], w: 0.024 * S, len: 0.040 * S, rz: 0.2, bone: 'shinR' },
    { p: [kneeC[0] + 0.026 * S, kneeC[1] - 0.052 * S, 0.078 * S], w: 0.020 * S, len: 0.045 * S, rz: -0.25, bone: 'shinR' },
  ], trouserCol, 6, 14);

  // belt + buckle
  cloth.add(torus(0.155 * S, 0.014 * S).stretch(1.10, 1, 0.80).at(0, Hp[1] + 0.02 * S, 0),
    { k: 0.006, mat: 8, color: [0.12, 0.10, 0.09], rough: 0.6, bone: 'hips' });
  cloth.add(box(0.035 * S, 0.028 * S, 0.010 * S, 0.004 * S).at(0, Hp[1] + 0.02 * S, 0.125 * S),
    { k: 0.004, mat: 11, color: [0.35, 0.33, 0.30], rough: 0.35, metal: 0.9, bone: 'hips' });

  cloth.paint(H.paintCloth({ sun: 0.6 }));
  cloth.paint(H.paintBlood({ amount: 0.9 }));
  cloth.paint(H.paintDirt({ amount: 0.9 }));

  /* ---------------- right shoe (left foot is bare) ---------------- */
  const shoes = sc.part('shoes', { res: 0.004, tris: 3000, bone: 'footR', weightSoft: 0.02 });
  H.buildBoot(shoes, 'R', { skel, kind: 'shoe', color: [0.14, 0.12, 0.10], height: 0.10 });
  shoes.paint(H.paintDirt({ amount: 1.0 }));
  shoes.paint(H.paintBlood({ amount: 0.4 }));

  return sc;
}

export const sculpt = build;
export default build;
