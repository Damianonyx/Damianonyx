// The runner — 1.80 m, gaunt 0.9, almost skeletal athlete, hunched.
// Offline baker input. Node 22 ESM, no DOM, no three.js. Metres, Y up, +Z front.
import {
  TAU, clamp, lerp, smin, smax, Shape,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, strap, fn,
  noise3, fbm3,
} from '../sdf.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import { Sculpt } from '../sculpt.mjs';
import * as H from './_human.mjs';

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

// bounded smooth union: exact AABB from the member bounds, sphere bound from corners
function unionShape(shapes, k) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    const bb = s.bb || (s.c && Number.isFinite(s.R)
      ? [s.c[0] - s.R, s.c[1] - s.R, s.c[2] - s.R, s.c[0] + s.R, s.c[1] + s.R, s.c[2] + s.R] : null);
    if (!bb) continue;
    if (bb[0] < mnx) mnx = bb[0]; if (bb[1] < mny) mny = bb[1]; if (bb[2] < mnz) mnz = bb[2];
    if (bb[3] > mxx) mxx = bb[3]; if (bb[4] > mxy) mxy = bb[4]; if (bb[5] > mxz) mxz = bb[5];
  }
  if (!isFinite(mnx)) { mnx = mny = mnz = -1; mxx = mxy = mxz = 1; }
  const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
  let R = 0;
  for (let i = 0; i < 8; i++) {
    const x = (i & 1) ? mxx : mnx, y = (i & 2) ? mxy : mny, z = (i & 4) ? mxz : mnz;
    const d = Math.hypot(x - c[0], y - c[1], z - c[2]);
    if (d > R) R = d;
  }
  return new Shape(function (x, y, z) {
    let d = Infinity;
    for (let i = 0; i < shapes.length; i++) d = smin(d, shapes[i].dist(x, y, z), k);
    return d;
  }, c, R, [mnx, mny, mnz, mxx, mxy, mxz]);
}

function oriented(base, origin, ax, ay, az) {
  return fn(function (x, y, z) {
    const px = x - origin[0], py = y - origin[1], pz = z - origin[2];
    return base.dist(px * ax[0] + py * ax[1] + pz * ax[2],
      px * ay[0] + py * ay[1] + pz * ay[2],
      px * az[0] + py * az[1] + pz * az[2]);
  }, origin, base.R);
}

// local copy of the hand frame (palm basis) so nails can be placed on the fingertips
function handFrame(skel, side) {
  const sgn = side === 'L' ? 1 : -1;
  const hand = skel['hand' + side], fin = skel['fingers' + side];
  const hp = hand.pos, fp = fin.pos, ft = fin.tail;
  const u = vnorm(vsub(ft, hp));
  let n = vnorm([sgn * u[1], -sgn * u[0], 0]);
  let w = vcross(n, u);
  if (w[2] < 0) w = vscale(w, -1);
  w = vnorm(w);
  n = vnorm(vcross(u, w));
  return { hp, fp, ft, u, n, w, palmCentre: vadd(hp, vscale(u, 0.045)), sgn };
}

/* ============================== skeleton ============================== */
// hunched: thoracic kyphosis, shoulders back, head jutting forward, jaw dislocated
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
  // dislocated jaw: dropped 22 mm, pushed forward and twisted to the left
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

/* ============================== garment ============================== */
// Tight garment base: a few smooth masses sitting 6-12 mm proud of the skin so
// the cloth never sinks in, and never balloons. Each mass carries its own bone.
function garmentPieces(skel, S) {
  const Hp = skel.hips.pos, Sp = skel.spine.pos, Ch = skel.chest.pos, Nk = skel.neck.pos, Hd = skel.head.pos;
  const out = [];
  const add = (shape, bone) => out.push({ shape, bone });
  add(ellipsoid(0.163 * S, 0.198 * S, 0.120 * S).at(Ch[0], Ch[1] + 0.05 * S, Ch[2] + 0.005 * S), 'chest');
  add(ellipsoid(0.148 * S, 0.178 * S, 0.112 * S).at(Sp[0], Sp[1] + 0.02 * S, Sp[2] + 0.005 * S), 'spine');
  add(ellipsoid(0.172 * S, 0.128 * S, 0.122 * S).at(Hp[0], Hp[1] + 0.005 * S, Hp[2] - 0.005 * S), 'hips');
  add(cone([0, Hp[1] + 0.02 * S, Hp[2]], [0, Nk[1] - 0.02 * S, Nk[2]], 0.150 * S, 0.118 * S), 'spine');
  add(cone([-0.14 * S, Ch[1] + 0.17 * S, Ch[2]], [0.14 * S, Ch[1] + 0.17 * S, Ch[2]], 0.078 * S, 0.078 * S), 'chest');
  add(cone([Nk[0], Nk[1] - 0.03 * S, Nk[2] - 0.005 * S], [Hd[0], Hd[1] + 0.015 * S, Hd[2] - 0.004 * S], 0.068 * S, 0.062 * S), 'neck');
  for (const side of ['L', 'R']) {
    const sgn = side === 'L' ? 1 : -1;
    const ua = skel['upperArm' + side].pos, fa = skel['forearm' + side].pos, ha = skel['hand' + side].pos;
    add(ellipsoid(0.070 * S, 0.085 * S, 0.070 * S).at(ua[0] + sgn * 0.015 * S, ua[1] - 0.030 * S, ua[2] + 0.010 * S), 'upperArm' + side);
    add(cone(ua, fa, 0.060 * S, 0.048 * S), 'upperArm' + side);
    add(cone(fa, ha, 0.050 * S, 0.034 * S), 'forearm' + side);
  }
  return out;
}

// dark keratin nails on the four fingertips
function nails(part, skel, side, S) {
  const f = handFrame(skel, side);
  const bone = 'fingers' + side;
  for (let i = 0; i < 4; i++) {
    const off = (i - 1.5) * 0.017 * S;
    const tip = vadd(f.ft, vadd(vscale(f.u, 0.010 * S), vscale(f.w, off)));
    const end = vadd(tip, vadd(vscale(f.u, 0.017 * S), vscale(f.n, -0.007 * S)));
    part.add(cone(tip, end, 0.0052 * S, 0.0011 * S),
      { k: 0.002, mat: 8, color: [0.085, 0.075, 0.065], rough: 0.32, bone });
  }
  // thumb nail
  const tb = vadd(f.palmCentre, vadd(vscale(f.w, 0.035 * S), vadd(vscale(f.u, -0.005 * S), vscale(f.n, 0.012 * S))));
  part.add(cone(tb, vadd(tb, vadd(vscale(f.u, 0.012 * S), vscale(f.n, -0.004 * S))), 0.005 * S, 0.0012 * S),
    { k: 0.002, mat: 8, color: [0.085, 0.075, 0.065], rough: 0.32, bone: 'hand' + side });
}

/* ============================== build ============================== */
export function build() {
  const bones = makeSkeleton();
  const skel = H.skelMap(bones);
  const S = (skel.head.pos[1] - skel.hips.pos[1]) / 0.625;
  const sc = new Sculpt(NAME, { skeleton: bones, sockets: makeSockets(bones), aoScale: 1.0 });

  const Hp = skel.hips.pos, Sp = skel.spine.pos, Ch = skel.chest.pos, Nk = skel.neck.pos, Hd = skel.head.pos;
  const uaL = skel.upperArmL.pos, faL = skel.forearmL.pos, haL = skel.handL.pos;
  const uaR = skel.upperArmR.pos, faR = skel.forearmR.pos, haR = skel.handR.pos;
  const shL = skel.shinL.pos, shR = skel.shinR.pos;
  const skinCol = [0.50, 0.37, 0.32];

  /* ---------------- body / skin ---------------- */
  const body = sc.part('body', { res: 0.006, tris: 9000, bone: 'spine', weightSoft: 0.03 });
  H.buildBody(body, {
    skel, seed: 71,
    build: { muscle: 0.55, fat: 0.05, gaunt: 0.90 },
    color: skinCol, mat: 0, rough: 0.52,
  });
  // sinewy neck cords
  for (const sgn of [1, -1]) {
    body.add(cone([sgn * 0.032 * S, Nk[1] - 0.02 * S, Nk[2] + 0.040 * S], [sgn * 0.012 * S, Hd[1] - 0.02 * S, Hd[2] + 0.020 * S], 0.010 * S, 0.007 * S),
      { k: 0.008, mat: 0, color: [0.48, 0.35, 0.31], rough: 0.55, bone: 'neck' });
    body.add(cone([sgn * 0.045 * S, Nk[1] - 0.05 * S, Nk[2] - 0.020 * S], [sgn * 0.020 * S, Hd[1] - 0.04 * S, Hd[2] - 0.030 * S], 0.008 * S, 0.006 * S),
      { k: 0.008, mat: 0, color: [0.48, 0.35, 0.31], rough: 0.55, bone: 'neck' });
  }
  // spine bumps pushing through the torn back of the hoodie
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const y = lerp(Hp[1] + 0.06 * S, Nk[1] - 0.04 * S, t);
    const z = lerp(Sp[2], Nk[2], t) - 0.105 * S;
    const r = (0.011 + 0.006 * Math.sin(t * Math.PI)) * S;
    body.add(sphere(r).at(0, y, z), { k: 0.006, mat: 0, color: [0.46, 0.33, 0.29], rough: 0.6, bone: 'spine' });
    body.add(sphere(r * 0.55).at(0, y + 0.012 * S, z - 0.008 * S), { k: 0.004, mat: 16, color: [0.66, 0.60, 0.47], rough: 0.45, bone: 'spine' });
  }
  // raised veins on the neck and forearms
  body.add(tube([[0.03 * S, Nk[1] - 0.02 * S, Nk[2] + 0.05 * S], [0.05 * S, Ch[1] + 0.10 * S, Ch[2] + 0.10 * S], [0.04 * S, Sp[1] + 0.06 * S, Sp[2] + 0.10 * S]],
    [0.005 * S, 0.006 * S, 0.004 * S], 0.008), { k: 0.012, mat: 1, color: [0.36, 0.28, 0.32], rough: 0.4, bone: 'neck' });
  for (const side of ['L', 'R']) {
    const sgn = side === 'L' ? 1 : -1;
    const fa = skel['forearm' + side].pos, ha = skel['hand' + side].pos;
    body.add(tube([[fa[0] + sgn * 0.02 * S, fa[1] + 0.02 * S, fa[2] + 0.03 * S], [ha[0] + sgn * 0.01 * S, ha[1] + 0.02 * S, ha[2] + 0.02 * S]],
      [0.005 * S, 0.004 * S], 0.008), { k: 0.012, mat: 1, color: [0.36, 0.28, 0.32], rough: 0.4, bone: 'forearm' + side });
  }
  body.paint(H.paintSkin({ skel, zombie: 1, sex: 'm', skin: skinCol }));
  body.paint(H.paintBlood({ amount: 0.95 }));
  body.paint(H.paintDirt({ amount: 0.85 }));

  /* ---------------- head ---------------- */
  const head = sc.part('head', { res: 0.0026, tris: 11000, bone: 'head', weightSoft: 0.02 });
  H.buildHead(head, {
    skel, seed: 81, sex: 'm', gaunt: 0.90, age: 0.45, zombie: 1.0,
    jawOpen: 0.034, noNose: true,
    hair: { style: 'patchy', color: [0.05, 0.05, 0.05] },
    skin: skinCol, eyeColor: [0.86, 0.86, 0.82],
  });
  // dislocated mandible: detach the chin, hang a twisted jaw below it
  head.sub(ellipsoid(0.030 * S, 0.022 * S, 0.030 * S).at(Hd[0] + 0.006 * S, Hd[1] + 0.010 * S, Hd[2] + 0.080 * S),
    { k: 0.008, mat: 2, color: [0.30, 0.07, 0.07], rough: 0.5, bone: 'jaw' });
  const jawPts = [
    [Hd[0] - 0.052 * S, Hd[1] + 0.030 * S, Hd[2] + 0.020 * S],
    [Hd[0] - 0.030 * S, Hd[1] - 0.012 * S, Hd[2] + 0.070 * S],
    [Hd[0] + 0.014 * S, Hd[1] - 0.030 * S, Hd[2] + 0.098 * S],
    [Hd[0] + 0.050 * S, Hd[1] - 0.006 * S, Hd[2] + 0.062 * S],
    [Hd[0] + 0.056 * S, Hd[1] + 0.028 * S, Hd[2] + 0.018 * S],
  ];
  head.add(tube(jawPts, [0.013 * S, 0.015 * S, 0.016 * S, 0.014 * S, 0.012 * S], 0.008),
    { k: 0.012, mat: 0, color: [0.48, 0.35, 0.31], rough: 0.5, bone: 'jaw' });
  // stretched skin strand from the left ear to the dropped jaw
  head.add(tube([[Hd[0] + 0.070 * S, Hd[1] + 0.090 * S, Hd[2] - 0.004 * S],
    [Hd[0] + 0.062 * S, Hd[1] + 0.030 * S, Hd[2] + 0.040 * S],
    [Hd[0] + 0.040 * S, Hd[1] - 0.014 * S, Hd[2] + 0.070 * S]],
    [0.006 * S, 0.005 * S, 0.004 * S], 0.004), { k: 0.006, mat: 1, color: [0.40, 0.28, 0.26], rough: 0.55, bone: 'jaw' });
  // exposed lower teeth on the dropped jaw
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const x = Hd[0] + lerp(-0.026, 0.030, t) * S;
    const z = Hd[2] + (0.092 + 0.006 * Math.cos((t - 0.5) * Math.PI)) * S;
    const y = Hd[1] - 0.020 * S + Math.sin(t * 5.1) * 0.002;
    head.add(cone([x, y, z], [x + 0.002 * S, y + 0.011 * S, z + 0.002 * S], 0.0038 * S, 0.0012 * S),
      { k: 0.002, mat: 16, color: [0.68, 0.62, 0.46], rough: 0.34, bone: 'jaw' });
  }
  head.paint(H.paintSkin({ skel, zombie: 1, sex: 'm', skin: skinCol, wounds: [
    { pos: [Hd[0], Hd[1] + 0.045 * S, Hd[2] + 0.10 * S], r: 0.055 * S },
  ] }));
  head.paint(H.paintBlood({ amount: 0.9 }));
  head.paint(H.paintDirt({ amount: 0.6 }));

  /* ---------------- hands ---------------- */
  const handL = sc.part('handL', { res: 0.0028, tris: 3000, bone: 'handL', weightSoft: 0.015 });
  H.buildHand(handL, { skel, side: 'L', pose: 'claw', scale: 1.18, seed: 91, color: [0.48, 0.35, 0.30], mat: 0, rough: 0.5 });
  nails(handL, skel, 'L', S * 1.18);
  handL.paint(H.paintSkin({ skel, zombie: 1, skin: [0.48, 0.35, 0.30], wounds: [{ pos: skel.handL.pos, r: 0.06 * S }] }));
  handL.paint(H.paintBlood({ amount: 0.95 }));
  handL.paint(H.paintDirt({ amount: 0.7 }));

  const handR = sc.part('handR', { res: 0.0028, tris: 3000, bone: 'handR', weightSoft: 0.015 });
  H.buildHand(handR, { skel, side: 'R', pose: 'claw', scale: 1.18, seed: 92, color: [0.48, 0.35, 0.30], mat: 0, rough: 0.5 });
  nails(handR, skel, 'R', S * 1.18);
  handR.paint(H.paintSkin({ skel, zombie: 1, skin: [0.48, 0.35, 0.30], wounds: [{ pos: skel.handR.pos, r: 0.06 * S }] }));
  handR.paint(H.paintBlood({ amount: 0.95 }));
  handR.paint(H.paintDirt({ amount: 0.7 }));

  /* ---------------- hoodie / dress ---------------- */
  const cloth = sc.part('cloth', { res: 0.0055, tris: 13000, bone: 'spine', weightSoft: 0.03 });
  const hoodieCol = [0.15, 0.16, 0.18];
  const hoodieDark = [0.10, 0.11, 0.13];
  for (const g of garmentPieces(skel, S)) {
    cloth.add(g.shape, { mat: 21, color: hoodieCol, rough: 0.92, k: 0.02, bone: g.bone });
  }
  // tight garment shell with a rolled, torn hem; one sleeve ripped at the elbow
  H.clothLayer(cloth, {
    skel, kind: 'jacket', sleeves: 1.0, looseness: 0.002, thickness: 0.004, torn: 0.55,
    mat: 21, color: hoodieCol, rough: 0.92, bone: 'spine', seed: 5,
  });
  // long hem: the hoodie hangs to mid thigh like a tight dress
  cloth.add(cone([0, Hp[1] + 0.03 * S, Hp[2]], [0, Hp[1] - 0.17 * S, Hp[2]], 0.176 * S, 0.192 * S),
    { k: 0.02, mat: 21, color: hoodieCol, rough: 0.92, bone: 'hips' });
  // ragged bottom edge
  cloth.sub(fn(function (x, y, z) {
    return (y - (Hp[1] - 0.17 * S)) + 0.016 * noise3(x * 34, 0.5, z * 34);
  }, [0, Hp[1] - 0.17 * S, 0], 0.45), { k: 0.006 });
  // rolled hem ring
  cloth.add(torus(0.186 * S, 0.009 * S).at(0, Hp[1] - 0.155 * S, Hp[2]),
    { k: 0.006, mat: 21, color: hoodieDark, rough: 0.9, bone: 'hips' });

  // skin patches at the chest: torn holes revealing the body underneath
  const patch = (c, r, seed) => {
    const rng = mulberry32(seed);
    for (let i = 0; i < 3; i++) {
      const a = rng() * TAU, d = rng() * r * 0.5;
      cloth.sub(ellipsoid(r * (0.7 + rng() * 0.5), r * (0.6 + rng() * 0.5), r * 0.8)
        .at(c[0] + Math.cos(a) * d, c[1] + Math.sin(a) * d, c[2]), { k: 0.010 });
    }
  };
  patch([0.055 * S, Ch[1] + 0.075 * S, Ch[2] + 0.115 * S], 0.045 * S, 11);
  patch([-0.070 * S, Ch[1] + 0.010 * S, Ch[2] + 0.115 * S], 0.038 * S, 12);
  patch([0.000 * S, Sp[1] + 0.115 * S, Sp[2] + 0.110 * S], 0.030 * S, 13);
  // left sleeve ripped off at the elbow
  cloth.sub(ellipsoid(0.085 * S, 0.30 * S, 0.085 * S)
    .at(lerp(faL[0], haL[0], 0.5), lerp(faL[1], haL[1], 0.5), lerp(faL[2], haL[2], 0.5)), { k: 0.014 });
  // rolled torn cuff on the left upper arm
  const cuffC = vlerp(uaL, faL, 0.92);
  const cuffDir = vnorm(vsub(faL, uaL));
  const cuffRef = Math.abs(cuffDir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const cuffU = vnorm(vcross(cuffDir, cuffRef)), cuffW = vnorm(vcross(cuffDir, cuffU));
  cloth.add(oriented(torus(0.052 * S, 0.009 * S), cuffC, cuffU, cuffDir, cuffW),
    { k: 0.006, mat: 21, color: hoodieDark, rough: 0.9, bone: 'forearmL' });

  // kangaroo pocket: a soft rounded shape with two hand openings
  cloth.add(box(0.088 * S, 0.068 * S, 0.020 * S, 0.014 * S).rot(0.06, 0, 0)
    .at(0, Sp[1] + 0.010 * S, Sp[2] + 0.112 * S), { k: 0.010, mat: 21, color: [0.13, 0.14, 0.16], rough: 0.92, bone: 'spine' });
  for (const sgn of [1, -1]) {
    cloth.groove(capsule([sgn * 0.070 * S, Sp[1] + 0.045 * S, Sp[2] + 0.118 * S],
      [sgn * 0.030 * S, Sp[1] - 0.020 * S, Sp[2] + 0.122 * S], 0.004 * S),
      { width: 0.008 * S, depth: 0.005 * S, k: 0.004, mat: 21, color: hoodieDark, rough: 0.9, bone: 'spine' });
  }
  // drawstrings with metal aglets
  for (const sgn of [1, -1]) {
    const a = [sgn * 0.028 * S, Nk[1] - 0.020 * S, Nk[2] + 0.080 * S];
    const b = [sgn * 0.040 * S, Nk[1] - 0.150 * S, Nk[2] + 0.100 * S];
    cloth.add(capsule(a, b, 0.0042 * S), { k: 0.003, mat: 21, color: [0.09, 0.10, 0.11], rough: 0.85, bone: 'chest' });
    cloth.add(capsule(b, vadd(b, [sgn * 0.002 * S, -0.016 * S, 0.002 * S]), 0.0048 * S),
      { k: 0.002, mat: 11, color: [0.34, 0.33, 0.30], rough: 0.4, metal: 0.8, bone: 'chest' });
  }

  // ---- deflated hood: collapsed folds hanging between the shoulder blades ----
  // max ~5 cm proud of the back; a hollow folded shell, never a balloon.
  const hoodPath = [
    [0, Nk[1] - 0.010 * S, Nk[2] - 0.070 * S],
    [0, Ch[1] + 0.115 * S, Ch[2] - 0.108 * S],
    [0, Ch[1] + 0.010 * S, Ch[2] - 0.122 * S],
    [0, Sp[1] + 0.115 * S, Sp[2] - 0.108 * S],
  ];
  const hoodBase = tube(hoodPath, [0.080 * S, 0.104 * S, 0.094 * S, 0.052 * S], 0.022).stretch(1, 1, 0.50);
  cloth.add(hoodBase.shell(0.007 * S), { k: 0.010, mat: 21, color: hoodieCol, rough: 0.92, bone: 'chest' });
  // opening at the top of the hood
  cloth.sub(ellipsoid(0.070 * S, 0.055 * S, 0.060 * S).at(0, Nk[1] + 0.010 * S, Nk[2] - 0.085 * S), { k: 0.010 });
  // collapsed vertical folds
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.042 * S;
    const z = Ch[2] - 0.128 * S - 0.006 * Math.cos(i * 1.7);
    cloth.add(tube([[x * 0.7, Nk[1] - 0.020 * S, Nk[2] - 0.078 * S],
      [x, Ch[1] + 0.070 * S, z],
      [x * 0.8, Sp[1] + 0.130 * S, Sp[2] - 0.112 * S]],
      [0.008 * S, 0.010 * S, 0.005 * S], 0.006),
      { k: 0.008, mat: 21, color: [0.17, 0.18, 0.20], rough: 0.92, bone: 'chest' });
    if (i < 3) {
      const x2 = (i - 1.0) * 0.042 * S;
      cloth.groove(tube([[x2, Nk[1] - 0.030 * S, Nk[2] - 0.080 * S],
        [x2, Ch[1] + 0.060 * S, z - 0.002 * S],
        [x2, Sp[1] + 0.140 * S, Sp[2] - 0.110 * S]], 0.004 * S, 0.004),
        { width: 0.007 * S, depth: 0.004 * S, k: 0.004, mat: 21, color: hoodieDark, rough: 0.9, bone: 'chest' });
    }
  }
  // rolled rim of the hood opening
  cloth.add(torus(0.072 * S, 0.010 * S).rot(Math.PI / 2, 0, 0).stretch(1, 1, 0.55)
    .at(0, Nk[1] + 0.004 * S, Nk[2] - 0.082 * S), { k: 0.008, mat: 21, color: hoodieDark, rough: 0.9, bone: 'chest' });
  // two hanging flaps of the collapsed hood
  for (const sgn of [1, -1]) {
    cloth.add(strap([
      [sgn * 0.055 * S, Ch[1] + 0.020 * S, Ch[2] - 0.120 * S],
      [sgn * 0.070 * S, Ch[1] - 0.060 * S, Ch[2] - 0.118 * S],
      [sgn * 0.062 * S, Sp[1] + 0.120 * S, Sp[2] - 0.100 * S],
    ], 0.030 * S, 0.004 * S, [0, 0, -1]), { k: 0.006, mat: 21, color: hoodieCol, rough: 0.92, bone: 'chest' });
  }
  // shoulder seams
  for (const sgn of [1, -1]) {
    cloth.groove(capsule([sgn * 0.03 * S, Nk[1] - 0.03 * S, Nk[2] + 0.02 * S],
      [sgn * 0.16 * S, Ch[1] + 0.16 * S, Ch[2] + 0.02 * S], 0.003 * S),
      { width: 0.006 * S, depth: 0.003 * S, k: 0.003, mat: 21, color: hoodieDark, rough: 0.9, bone: 'chest' });
  }

  cloth.displace(H.folds({
    centres: [
      { pos: [0, Sp[1], Sp[2]], axis: [0, 1, 0], r: 0.15 * S, amp: 0.005 * S, freq: 3, twist: 0.4 },
      { pos: [0, Ch[1], Ch[2]], axis: [0, 1, 0], r: 0.17 * S, amp: 0.004 * S, freq: 2.5, twist: 0.3 },
      { pos: [0, Hp[1], Hp[2]], axis: [0, 1, 0], r: 0.18 * S, amp: 0.006 * S, freq: 3, twist: 0.5 },
      { pos: faL, axis: vnorm(vsub(haL, faL)), r: 0.04 * S, amp: 0.004 * S, freq: 4, twist: 0.3 },
      { pos: faR, axis: vnorm(vsub(haR, faR)), r: 0.04 * S, amp: 0.004 * S, freq: 4, twist: 0.3 },
    ],
    tension: [{ a: uaL, b: uaR, amp: 0.004 * S, width: 0.05 * S }],
    drape: { amp: 0.004 * S, freq: 7 },
  }), 0.012);
  cloth.paint(H.paintCloth({ sun: 0.4 }));
  cloth.paint(H.paintBlood({ amount: 0.9 }));
  cloth.paint(H.paintDirt({ amount: 0.95 }));

  /* ---------------- sneakers ---------------- */
  const shoes = sc.part('shoes', { res: 0.0045, tris: 3000, bone: 'footL', weightSoft: 0.02 });
  H.buildBoot(shoes, 'L', { skel, kind: 'combat', color: [0.16, 0.16, 0.18], height: 0.08 });
  H.buildBoot(shoes, 'R', { skel, kind: 'combat', color: [0.16, 0.16, 0.18], height: 0.08 });
  shoes.paint(H.paintDirt({ amount: 1.0 }));
  shoes.paint(H.paintBlood({ amount: 0.6 }));

  return sc;
}

export const sculpt = build;
export default build;
export const NAME = 'runner';
export const HEIGHT = 1.80;
