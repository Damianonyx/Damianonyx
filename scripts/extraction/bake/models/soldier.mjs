// ===========================================================================
// soldier.mjs — present-day special-operations player character.
//
// Sculpted entirely with the offline SDF / Sculpt DSL (../sdf.mjs, ../sculpt.mjs)
// and the anatomical library ./_human.mjs. Metres, Y up, +Z front, left = +X.
// Bind pose = A-pose, height 1.80. Every op carries an explicit bone so the
// baker's auto-weighting has a correct primary influence; weightSoft blends the
// neighbours. The back (helmet rear, pack, belt, calves, boots) is built with the
// same density as the front because the game is played over the shoulder.
//
// Parts: cloth, vest, belt, pack, helmet, head, gloves, boots, pads.
// Sockets: holster, back, handL, handR, carry.  extra.grip = {L,R} handGrip frames.
//
// Silhouette targets: baggy combat uniform (18 mm sleeve ease, 25 mm trouser
// ease, bloused over the boot top), shoulders 6 % wider, armoured torso 0.34 m
// deep, 35 L fabric assault pack whose top sits at shoulder height, high-cut
// helmet with the brim 15 mm above the brow and the NVG flipped up.
// ===========================================================================
import {
  TAU, clamp, lerp, smin, smax,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, poly, strap,
  fn, halfspace, noise3, fbm3, ridge3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';
import { HUMANOID, normalizeSkeleton } from '../skeleton.mjs';
import {
  skelMap, buildHead, buildHand, buildBoot, standardFolds, folds,
  paintSkin, paintDirt, handGrip,
} from './_human.mjs';

// ---------------------------------------------------------------------------
// palette (sRGB 0..1) — every albedo stays at or below 0.30
// ---------------------------------------------------------------------------
const CAMO_DARK   = [0.100, 0.110, 0.070];  // multicam dark olive
const CAMO_BROWN  = [0.130, 0.100, 0.070];  // multicam brown
const CAMO_KHAKI  = [0.240, 0.210, 0.140];  // multicam khaki
const CAMO_LIGHT  = [0.280, 0.250, 0.170];  // multicam light khaki
const CAMO_STROKE = [0.070, 0.070, 0.050];  // few dark strokes
const RANGER      = [0.090, 0.105, 0.075];  // plate carrier ranger green
const RANGER_DK   = [0.062, 0.074, 0.052];
const COYOTE      = [0.170, 0.135, 0.090];  // pack coyote brown
const COYOTE_DK   = [0.120, 0.095, 0.062];
const OLIVE       = [0.100, 0.110, 0.080];  // helmet dark olive
const OLIVE_DK    = [0.070, 0.078, 0.056];
const POLY        = [0.105, 0.115, 0.088];  // helmet shell polymer
const BLACK       = [0.045, 0.045, 0.050];
const METAL       = [0.300, 0.300, 0.310];
const BOOT        = [0.100, 0.075, 0.055];  // boots dark brown
const GLOVE       = [0.050, 0.050, 0.055];  // gloves near-black
const MUD         = [0.130, 0.100, 0.070];
const BLOOD       = [0.220, 0.040, 0.035];
const SCARF       = [0.155, 0.150, 0.105];
const PATCH       = [0.200, 0.220, 0.180];  // muted grey-green flag patch
const ORANGE      = [0.420, 0.170, 0.045];  // tourniquet tab
const IR_RED      = [0.300, 0.050, 0.050];

// armour slab: torso surface + PLATE_OFF + PLATE_THICK  =>  ~0.34 m deep torso
const PLATE_OFF = 0.024;
const PLATE_THICK = 0.040;
const PLATE_OUT = PLATE_OFF + PLATE_THICK;

// ---------------------------------------------------------------------------
// tiny vector helpers (plain arrays; offline only)
// ---------------------------------------------------------------------------
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vnorm(a) { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function vlerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function vcross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

// oriented primitive: local x->ax, y->ay, z->az, centred at origin
function frameShape(base, origin, ax, ay, az) {
  return fn(function (x, y, z) {
    const px = x - origin[0], py = y - origin[1], pz = z - origin[2];
    const lx = px * ax[0] + py * ay[0] + pz * az[0];
    const ly = px * ax[1] + py * ay[1] + pz * az[1];
    const lz = px * ax[2] + py * ay[2] + pz * az[2];
    return base.dist(lx, ly, lz);
  }, origin, base.R);
}

// smooth union of shapes (bounded for pruning)
function unionShape(shapes, k) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    const bb = s.bb || (s.R !== Infinity ? [s.c[0] - s.R, s.c[1] - s.R, s.c[2] - s.R, s.c[0] + s.R, s.c[1] + s.R, s.c[2] + s.R] : null);
    if (bb) {
      if (bb[0] < mnx) mnx = bb[0]; if (bb[1] < mny) mny = bb[1]; if (bb[2] < mnz) mnz = bb[2];
      if (bb[3] > mxx) mxx = bb[3]; if (bb[4] > mxy) mxy = bb[4]; if (bb[5] > mxz) mxz = bb[5];
    }
  }
  if (!isFinite(mnx)) { mnx = mny = mnz = -1; mxx = mxy = mxz = 1; }
  const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
  let R = 0;
  const cx = [mnx, mxx, mnx, mnx, mxx, mxx, mnx, mxx];
  const cy = [mny, mny, mxy, mny, mxy, mny, mxy, mxy];
  const cz = [mnz, mnz, mnz, mxz, mnz, mxz, mxz, mxz];
  for (let i = 0; i < 8; i++) {
    const d = Math.hypot(cx[i] - c[0], cy[i] - c[1], cz[i] - c[2]);
    if (d > R) R = d;
  }
  return fn(function (x, y, z) {
    let d = Infinity;
    for (let i = 0; i < shapes.length; i++) d = smin(d, shapes[i].dist(x, y, z), k);
    return d;
  }, c, R);
}

// superellipsoid: e = 2 ellipsoid, e = 4..6 rounded box. 1-Lipschitz for e >= 2.
function superellipsoid(rx, ry, rz, e) {
  const k = 1 / e, m = Math.min(rx, ry, rz);
  return fn(function (x, y, z) {
    const ax = Math.abs(x / rx), ay = Math.abs(y / ry), az = Math.abs(z / rz);
    const s = Math.pow(Math.pow(ax, e) + Math.pow(ay, e) + Math.pow(az, e), k);
    return (s - 1) * m;
  }, [0, 0, 0], Math.hypot(rx, ry, rz));
}

// march the torso field to find the true front / back surface z at (x,y)
function frontZAt(shape, x, y) {
  let z = 0.30;
  for (let i = 0; i < 320; i++) {
    if (shape.dist(x, y, z) <= 0) return z;
    z -= 0.002;
  }
  return 0.09;
}
function backZAt(shape, x, y) {
  let z = -0.30;
  for (let i = 0; i < 320; i++) {
    if (shape.dist(x, y, z) <= 0) return z;
    z += 0.002;
  }
  return -0.09;
}

// ---------------------------------------------------------------------------
// skeleton / sockets / extra
// ---------------------------------------------------------------------------
const BONE_RADIUS = {
  head: 0.105, jaw: 0.04, neck: 0.065, chest: 0.17, spine: 0.15, hips: 0.16,
  upperArmL: 0.06, forearmL: 0.05, handL: 0.045, fingersL: 0.032,
  upperArmR: 0.06, forearmR: 0.05, handR: 0.045, fingersR: 0.032,
  thighL: 0.095, shinL: 0.062, footL: 0.05, toeL: 0.04,
  thighR: 0.095, shinR: 0.062, footR: 0.05, toeR: 0.04,
};

const SKEL0 = skelMap(HUMANOID);
const GRIP_L = handGrip(SKEL0, 'L');
const GRIP_R = handGrip(SKEL0, 'R');

export const name = 'soldier';
export const skeleton = HUMANOID;
export const extra = { grip: { L: GRIP_L, R: GRIP_R } };

// socket pos is stored in BONE-LOCAL space (bind rotations are identity, so
// bone-local == model-space minus the bone head). Rig.socket() then does
// bone.localToWorld(pos) and recovers the model-space point exactly.
function sock(bone, p, skel) {
  const b = skel[bone];
  return { bone, pos: [p[0] - b.pos[0], p[1] - b.pos[1], p[2] - b.pos[2]] };
}
function makeSockets(skel) {
  const gL = handGrip(skel, 'L'), gR = handGrip(skel, 'R');
  const thR = skel['thighR'].pos, ch = skel['chest'].pos;
  const holster = [thR[0] - 0.105, thR[1] - 0.20, thR[2] + 0.03];
  const back = [ch[0], ch[1] + 0.06, ch[2] - 0.40];
  const carry = [ch[0] + 0.16, ch[1] + 0.20, ch[2] - 0.02];
  return {
    holster: sock('thighR', holster, skel),
    back: sock('chest', back, skel),
    handL: sock('handL', gL.center, skel),
    handR: sock('handR', gR.center, skel),
    carry: sock('chest', carry, skel),
  };
}
export const sockets = makeSockets(SKEL0);

// ---------------------------------------------------------------------------
// paint hooks
// ---------------------------------------------------------------------------
// multicam: three octaves of thresholded noise, four earth bands, dark strokes
function paintMulticam(o) {
  const sc = (o && o.scale) || 1;
  return function (x, y, z, v) {
    if (v == null || v.mat === undefined) return;
    if (v.mat !== 3 && v.mat !== 4) return;
    const n1 = fbm3(x * 6.5 * sc, y * 6.5 * sc, z * 6.5 * sc, 3);
    const n2 = fbm3(x * 17 * sc + 31, y * 17 * sc, z * 17 * sc, 3);
    const n3 = fbm3(x * 43 * sc + 7, y * 43 * sc, z * 43 * sc, 2);
    let n = 0.52 * n1 + 0.31 * n2 + 0.17 * n3;
    n = n * 0.5 + 0.5;
    let r = CAMO_DARK[0], g = CAMO_DARK[1], b = CAMO_DARK[2];
    let t = clamp((n - 0.28) / 0.12, 0, 1);
    r = lerp(r, CAMO_BROWN[0], t); g = lerp(g, CAMO_BROWN[1], t); b = lerp(b, CAMO_BROWN[2], t);
    t = clamp((n - 0.44) / 0.12, 0, 1);
    r = lerp(r, CAMO_KHAKI[0], t); g = lerp(g, CAMO_KHAKI[1], t); b = lerp(b, CAMO_KHAKI[2], t);
    t = clamp((n - 0.60) / 0.12, 0, 1);
    r = lerp(r, CAMO_LIGHT[0], t); g = lerp(g, CAMO_LIGHT[1], t); b = lerp(b, CAMO_LIGHT[2], t);
    const st = ridge3(x * 26 + 5, y * 26, z * 26, 2);
    if (st > 0.78) {
      const s = clamp((st - 0.78) * 3.5, 0, 1) * 0.7;
      r = lerp(r, CAMO_STROKE[0], s); g = lerp(g, CAMO_STROKE[1], s); b = lerp(b, CAMO_STROKE[2], s);
    }
    // crease / AO grime and a faint downward dust gradient
    const ao = v.ao === undefined ? 1 : v.ao;
    const curv = v.curv || 0;
    const gr = clamp(-curv * 2.5, 0, 1) * 0.25 + (1 - ao) * 0.30;
    r *= (1 - gr); g *= (1 - gr); b *= (1 - gr);
    const low = clamp((0.55 - y) / 0.55, 0, 1) * 0.22;
    r = lerp(r, MUD[0], low); g = lerp(g, MUD[1], low); b = lerp(b, MUD[2], low);
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}

// helmet cover: dark olive fabric, worn edges, scrim grime
function paintHelmet(o) {
  const wear = (o && o.wear) || 0.6;
  return function (x, y, z, v) {
    if (v == null || v.mat === undefined) return;
    if (v.mat !== 4 && v.mat !== 10 && v.mat !== 5) return;
    let r = v.r, g = v.g, b = v.b;
    const n = fbm3(x * 30, y * 30, z * 30, 3);
    const t = clamp((n - 0.1) * 0.5, 0, 1) * 0.35;
    r = lerp(r, OLIVE_DK[0], t); g = lerp(g, OLIVE_DK[1], t); b = lerp(b, OLIVE_DK[2], t);
    const curv = v.curv || 0;
    const w = clamp(curv * 3.5, 0, 1) * wear;
    if (w > 0) { r = lerp(r, 0.30, w * 0.45); g = lerp(g, 0.28, w * 0.45); b = lerp(b, 0.22, w * 0.45); }
    const ao = v.ao === undefined ? 1 : v.ao;
    const gr = (1 - ao) * 0.35 + clamp(-curv * 3, 0, 1) * 0.2;
    r *= (1 - gr); g *= (1 - gr); b *= (1 - gr);
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}

// generic gear wear: convex edge rub, concave grime, upward dust
function paintWear(o) {
  const wear = o.wear === undefined ? 0.5 : o.wear;
  const dust = o.dust === undefined ? 0.25 : o.dust;
  const grime = o.grime === undefined ? 0.35 : o.grime;
  const mats = o.mats || null;
  const hi = o.hi || [0.30, 0.28, 0.22];
  return function (x, y, z, v) {
    if (v == null || v.mat === undefined) return;
    if (mats && mats.indexOf(v.mat) < 0) return;
    let r = v.r, g = v.g, b = v.b;
    const curv = v.curv || 0;
    const ao = v.ao === undefined ? 1 : v.ao;
    const w = clamp(curv * 3, 0, 1) * wear;
    if (w > 0) { r = lerp(r, hi[0], w * 0.40); g = lerp(g, hi[1], w * 0.40); b = lerp(b, hi[2], w * 0.40); }
    const gr = (clamp(-curv * 3, 0, 1) * 0.5 + (1 - ao) * 0.6) * grime;
    r *= (1 - gr * 0.45); g *= (1 - gr * 0.45); b *= (1 - gr * 0.45);
    const ny = v.ny === undefined ? 0.3 : v.ny;
    const du = clamp(ny, 0, 1) * dust * (0.5 + 0.5 * noise3(x * 18, y * 18, z * 18));
    r = lerp(r, 0.30, du * 0.35); g = lerp(g, 0.27, du * 0.35); b = lerp(b, 0.22, du * 0.35);
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    if (v.rough !== undefined) v.rough = clamp(v.rough + gr * 0.1 - w * 0.1, 0, 1);
  };
}

function paintScratches(x, y, z, v) {
  if (v == null || (v.mat !== 10 && v.mat !== 11)) return;
  const n = ridge3(x * 60, y * 60, z * 60, 2);
  if (n > 0.84) {
    const t = (n - 0.84) * 4;
    v.r = lerp(v.r, 0.30, t * 0.5); v.g = lerp(v.g, 0.30, t * 0.5); v.b = lerp(v.b, 0.28, t * 0.5);
  }
}
function paintBloodVest(x, y, z, v) {
  if (v == null || (v.mat !== 5 && v.mat !== 3)) return;
  const n = fbm3(x * 22, y * 22, z * 22, 3);
  const t = clamp((n - 0.22) * 1.5, 0, 1) * 0.55;
  if (t <= 0) return;
  v.r = lerp(v.r, BLOOD[0], t); v.g = lerp(v.g, BLOOD[1], t); v.b = lerp(v.b, BLOOD[2], t);
  if (v.rough !== undefined) v.rough = clamp(v.rough - 0.15 * t, 0, 1);
}
function paintBloodSleeve(x, y, z, v) {
  if (v == null || v.mat !== 4) return;
  if (x > -0.12 || y < 0.95 || y > 1.5) return; // right sleeve only
  const n = fbm3(x * 26, y * 26, z * 26, 3);
  const t = clamp((n - 0.18) * 1.6, 0, 1) * 0.7;
  if (t <= 0) return;
  v.r = lerp(v.r, BLOOD[0], t); v.g = lerp(v.g, BLOOD[1], t); v.b = lerp(v.b, BLOOD[2], t);
  if (v.rough !== undefined) v.rough = clamp(v.rough - 0.15 * t, 0, 1);
}
// skin: base skin + dark grease paint around the eyes and camo stripes on the cheek
function paintFace(o) {
  const skel = skelMapOf(o.skel);
  const base = paintSkin(Object.assign({ skel, zombie: 0, sex: 'm', skin: [0.58, 0.44, 0.36] }, o));
  const Hd = skel.head.pos;
  const eyeY = Hd[1] + 0.109, eyeZ = Hd[2] + 0.092;
  return function (x, y, z, v) {
    base(x, y, z, v);
    if (v == null || v.mat === undefined) return;
    if (v.mat !== 0 && v.mat !== 1) return;
    const de = Math.exp(-Math.pow((y - eyeY) / 0.030, 2)) * Math.exp(-Math.pow((z - eyeZ) / 0.045, 2));
    const stripe = Math.exp(-Math.pow((y - (Hd[1] + 0.075)) / 0.012, 2)) * Math.exp(-Math.pow((Math.abs(x) - 0.055) / 0.02, 2));
    const t = clamp(de * 0.75 + stripe * 0.5, 0, 1);
    if (t > 0) {
      v.r = lerp(v.r, 0.10, t); v.g = lerp(v.g, 0.10, t); v.b = lerp(v.b, 0.09, t);
    }
  };
}
function skelMapOf(skel) {
  if (!skel) return skel;
  if (skel.bones) return skelMap(skel.bones);
  if (Array.isArray(skel)) return skelMap(skel);
  return skel;
}

// ---------------------------------------------------------------------------
// body reference shapes (used as wrap `of` so gear hugs the anatomy)
// ---------------------------------------------------------------------------
function makeRefs(skel) {
  const Hp = skel.hips.pos, Sp = skel.spine.pos, Ch = skel.chest.pos, Nk = skel.neck.pos;
  const torso = unionShape([
    ellipsoid(0.168, 0.20, 0.108).at(Ch[0], Ch[1] + 0.02, Ch[2]),
    ellipsoid(0.150, 0.15, 0.098).at(Sp[0], Sp[1] + 0.02, Sp[2]),
    ellipsoid(0.162, 0.125, 0.108).at(Hp[0], Hp[1] + 0.01, Hp[2]),
    cone([-0.155, Nk[1] - 0.06, Nk[2] - 0.01], [0.155, Nk[1] - 0.06, Nk[2] - 0.01], 0.068, 0.068),
  ], 0.045);
  const refs = { torso, Hp, Sp, Ch, Nk };
  for (const side of ['L', 'R']) {
    const ua = skel['upperArm' + side].pos, fa = skel['forearm' + side].pos, ha = skel['hand' + side].pos;
    const th = skel['thigh' + side].pos, sh = skel['shin' + side].pos, ft = skel['foot' + side].pos;
    refs['upperArm' + side] = cone(ua, fa, 0.058, 0.045);
    refs['forearm' + side] = cone(fa, ha, 0.048, 0.030);
    refs['thigh' + side] = cone(th, sh, 0.095, 0.062);
    refs['shin' + side] = cone(sh, ft, 0.062, 0.042);
    refs['ua' + side] = ua; refs['fa' + side] = fa; refs['ha' + side] = ha;
    refs['th' + side] = th; refs['sh' + side] = sh; refs['ft' + side] = ft;
  }
  return refs;
}

// ===========================================================================
// 1. CLOTH — baggy combat shirt (tan ripstop torso, camo sleeves) + camo trousers
//    sleeve ease 18 mm, trouser ease 25 mm, bloused over the boot top,
//    shoulders 6 % wider than the anatomical deltoid.
// ===========================================================================
function buildCloth(sculpt, skel, refs) {
  const p = sculpt.part('cloth', { res: 0.006, tris: 18000 });
  const torso = refs.torso;
  const Nk = skel.neck.pos;
  const foldFn = folds(standardFolds(skel, 'all'));

  // --- torso: tan ripstop, loose at the waist, simple under the vest ---
  const torsoBias = (x, y, z) => {
    let b = 0.006 + 0.005 * noise3(x * 9, y * 9, z * 9);
    b += 0.006 * Math.exp(-Math.pow((y - 1.05) / 0.12, 2));
    return b;
  };
  p.wrap(torso.round(0.035), { of: torso, thick: 0.006, off: 0.002, bias: torsoBias, mat: 3, color: CAMO_KHAKI, rough: 0.82, bone: 'spine', k: 0.006 });

  // --- stand-up collar hugging the neck ---
  const neckShape = cone([0, Nk[1] - 0.06, Nk[2] - 0.005], [0, Nk[1] + 0.06, Nk[2] - 0.005], 0.062, 0.058);
  p.wrap(torus(0.078, 0.032).at(0, Nk[1] - 0.03, Nk[2] - 0.005), { of: neckShape, thick: 0.008, off: 0.002, mat: 3, color: CAMO_KHAKI, rough: 0.85, bone: 'neck', k: 0.005 });
  p.groove(capsule([0, Nk[1] - 0.05, Nk[2] + 0.06], [0, Nk[1] + 0.02, Nk[2] + 0.06], 0.003), { width: 0.005, depth: 0.003, k: 0.003, mat: 3, color: CAMO_DARK, bone: 'neck' });

  // --- sleeves: camo, 18 mm ease, baggy shoulder cap, cuff at the wrist ---
  const sleeveBias = (x, y, z) => 0.016 + 0.005 * noise3(x * 11, y * 11, z * 11);
  for (const side of ['L', 'R']) {
    const sgn = side === 'L' ? 1 : -1;
    const ua = refs['ua' + side], fa = refs['fa' + side], ha = refs['ha' + side];
    const ua0 = vlerp(ua, fa, -0.55), fa0 = vlerp(fa, ha, -0.2);
    const upper = refs['upperArm' + side], fore = refs['forearm' + side];
    // baggy sleeve: region cone is generous so the 18 mm ease is never clipped
    p.wrap(cone(ua0, fa, 0.108, 0.088), { of: upper, thick: 0.006, off: 0.002, bias: sleeveBias, mat: 4, color: CAMO_KHAKI, rough: 0.85, bone: 'upperArm' + side, k: 0.006 });
    p.wrap(cone(fa0, ha, 0.088, 0.068), { of: fore, thick: 0.006, off: 0.002, bias: sleeveBias, mat: 4, color: CAMO_KHAKI, rough: 0.85, bone: 'forearm' + side, k: 0.006 });
    // shoulder cap: 6 % wider than the anatomical deltoid, soft and baggy
    p.add(ellipsoid(0.088, 0.080, 0.088).at(ua[0] + sgn * 0.010, ua[1] - 0.015, ua[2]), { mat: 4, color: CAMO_KHAKI, rough: 0.86, bone: 'upperArm' + side, k: 0.012 });
    // cuff
    const armDir = vnorm(vsub(ha, fa));
    const ax = vnorm(vcross([0, 0, 1], armDir));
    const az = vnorm(vcross(ax, armDir));
    const cuffC = vlerp(fa, ha, 0.92);
    p.add(frameShape(cyl(0.016, 0.046, 0.004).shell(0.006), cuffC, ax, armDir, az), { mat: 4, color: CAMO_KHAKI, rough: 0.85, bone: 'forearm' + side, k: 0.004 });
    p.groove(frameShape(cyl(0.017, 0.047, 0.002), cuffC, ax, armDir, az), { width: 0.004, depth: 0.003, k: 0.003, mat: 4, color: CAMO_DARK, bone: 'forearm' + side });
    // shoulder seam + elbow crease
    p.groove(capsule([sgn * 0.10, 1.44, 0.02], [sgn * 0.21, 1.40, 0.0], 0.003), { width: 0.005, depth: 0.003, k: 0.003, mat: 4, color: CAMO_DARK, bone: 'upperArm' + side });
    p.groove(capsule([fa[0] - sgn * 0.03, fa[1], fa[2] + 0.04], [fa[0] + sgn * 0.03, fa[1], fa[2] + 0.04], 0.003), { width: 0.005, depth: 0.003, k: 0.003, mat: 4, color: CAMO_DARK, bone: 'forearm' + side });
  }

  // --- trousers: 25 mm ease, loose, bloused into the boots ---
  const trouserBias = (x, y, z) => 0.022 + 0.006 * noise3(x * 8, y * 8, z * 8);
  const blouseBias = (x, y, z) => 0.006 + 0.014 * clamp((0.26 - y) / 0.20, 0, 1);
  for (const side of ['L', 'R']) {
    const sgn = side === 'L' ? 1 : -1;
    const th = refs['th' + side], sh = refs['sh' + side], ft = refs['ft' + side];
    const th0 = vlerp(th, sh, -0.2), sh0 = vlerp(sh, ft, -0.15);
    const thigh = refs['thigh' + side], shin = refs['shin' + side];
    p.wrap(cone(th0, sh, 0.140, 0.105), { of: thigh, thick: 0.007, off: 0.002, bias: trouserBias, mat: 4, color: CAMO_KHAKI, rough: 0.88, bone: 'thigh' + side, k: 0.006 });
    p.wrap(cone(sh0, ft, 0.100, 0.080), { of: shin, thick: 0.007, off: 0.002, bias: trouserBias, mat: 4, color: CAMO_KHAKI, rough: 0.88, bone: 'shin' + side, k: 0.006 });
    // blousing flare over the boot top (boot collar is at y ~ 0.255)
    p.wrap(cone([ft[0], 0.265, ft[2]], [ft[0], 0.055, ft[2]], 0.078, 0.108).round(0.014), { of: shin, thick: 0.007, off: 0.004, bias: blouseBias, mat: 4, color: CAMO_KHAKI, rough: 0.9, bone: 'shin' + side, k: 0.005 });
    p.groove(torus(0.070, 0.006).at(ft[0], 0.115, ft[2]), { width: 0.005, depth: 0.003, k: 0.003, mat: 4, color: CAMO_DARK, bone: 'shin' + side });

    // cargo pocket: bellows, flap, snap, stitching
    const mid = vlerp(th, sh, 0.45);
    const pc = [mid[0] + sgn * 0.105, mid[1], mid[2] + 0.005];
    p.add(box(0.030, 0.078, 0.058, 0.012).at(pc[0], pc[1], pc[2]), { mat: 4, color: CAMO_KHAKI, rough: 0.88, bone: 'thigh' + side, k: 0.006 });
    p.groove(box(0.032, 0.081, 0.061, 0.012).at(pc[0], pc[1], pc[2]), { width: 0.004, depth: 0.004, k: 0.003, mat: 4, color: CAMO_DARK, bone: 'thigh' + side });
    p.add(box(0.034, 0.020, 0.063, 0.008).rot(0.15, 0, 0).at(pc[0] + sgn * 0.004, pc[1] + 0.078, pc[2]), { mat: 4, color: CAMO_KHAKI, rough: 0.88, bone: 'thigh' + side, k: 0.005 });
    p.add(cyl(0.004, 0.008, 0.002).rot(0, 0, Math.PI / 2).at(pc[0] + sgn * 0.034, pc[1] + 0.068, pc[2]), { mat: 11, color: METAL, rough: 0.4, metal: 0.8, bone: 'thigh' + side, k: 0.002 });
    p.groove(box(0.002, 0.072, 0.002, 0.001).at(pc[0] + sgn * 0.031, pc[1], pc[2] + 0.052), { width: 0.003, depth: 0.002, k: 0.002, mat: 4, color: CAMO_DARK, bone: 'thigh' + side });
    p.groove(box(0.002, 0.072, 0.002, 0.001).at(pc[0] + sgn * 0.031, pc[1], pc[2] - 0.052), { width: 0.003, depth: 0.002, k: 0.002, mat: 4, color: CAMO_DARK, bone: 'thigh' + side });

    // reinforced knee patch under the pad
    const kc = [sh[0], sh[1] + 0.01, sh[2] + 0.070];
    p.add(ellipsoid(0.058, 0.073, 0.024).at(kc[0], kc[1], kc[2]), { mat: 4, color: CAMO_DARK, rough: 0.9, bone: 'shin' + side, k: 0.006 });
    p.groove(ellipsoid(0.060, 0.075, 0.026).at(kc[0], kc[1], kc[2]), { width: 0.004, depth: 0.003, k: 0.003, mat: 4, color: CAMO_DARK, bone: 'shin' + side });
    // trouser fly + side seam
    p.groove(capsule([0, 0.98, 0.10], [0, 0.86, 0.10], 0.003), { width: 0.005, depth: 0.003, k: 0.003, mat: 4, color: CAMO_DARK, bone: 'hips' });
  }

  // cloth folds everywhere + soft sag in the thighs
  p.displace(foldFn, 0.02);
  p.displace((x, y, z, d) => -0.005 * Math.exp(-Math.pow((y - 0.7) / 0.3, 2)) * (0.5 + 0.5 * noise3(x * 6, y * 6, z * 6)), 0.005);

  p.paint(paintMulticam({ scale: 1 }));
  p.paint(paintDirt({ amount: 0.8, mud: MUD }));
  p.paint(paintBloodSleeve);
}

// ===========================================================================
// 2. VEST — plate carrier: plate bags, cummerbund, MOLLE, mag pouches, radio
// ===========================================================================
function buildVest(sculpt, skel, refs) {
  const p = sculpt.part('vest', { res: 0.004, tris: 16000, bone: 'chest' });
  const torso = refs.torso;
  const fz = (x, y) => frontZAt(torso, x, y);
  const bz = (x, y) => backZAt(torso, x, y);
  const pz = (x, y) => fz(x, y) + PLATE_OUT;   // front plate outer surface
  const qz = (x, y) => bz(x, y) - PLATE_OUT;   // back plate outer surface

  const plateOutline = [
    [-0.130, 1.13], [-0.105, 1.10], [0.105, 1.10], [0.130, 1.13],
    [0.130, 1.36], [0.105, 1.45], [-0.105, 1.45], [-0.130, 1.36],
  ];

  // ---- front / back plate bags: curved round the chest, real thickness ----
  p.wrap(poly(plateOutline, 0.09, 0.008, 'z').at(0, 0, 0.10), { of: torso, thick: PLATE_THICK, off: PLATE_OFF, mat: 5, color: RANGER, rough: 0.86, bone: 'chest', k: 0.006 });
  p.wrap(poly(plateOutline, 0.09, 0.008, 'z').at(0, 0, -0.10), { of: torso, thick: PLATE_THICK, off: PLATE_OFF, mat: 5, color: RANGER, rough: 0.86, bone: 'chest', k: 0.006 });

  // piping seam around both plate bags
  const pipeF = plateOutline.map(([x, y]) => [x, y, pz(x, y) + 0.004]); pipeF.push(pipeF[0].slice());
  p.add(strap(pipeF, 0.004, 0.003, [0, 0, 1]), { mat: 5, color: RANGER_DK, rough: 0.86, bone: 'chest', k: 0.003 });
  const pipeB = plateOutline.map(([x, y]) => [x, y, qz(x, y) - 0.004]); pipeB.push(pipeB[0].slice());
  p.add(strap(pipeB, 0.004, 0.003, [0, 0, -1]), { mat: 5, color: RANGER_DK, rough: 0.86, bone: 'chest', k: 0.003 });

  // ---- cummerbund wrapped round the sides ----
  p.wrap(cyl(0.055, 0.20, 0.012).at(0, 1.16, 0), { of: torso, thick: 0.012, off: 0.004, mat: 5, color: RANGER, rough: 0.88, bone: 'spine', k: 0.005 });
  const cumRows = [];
  for (const y of [1.115, 1.155, 1.195]) cumRows.push(cyl(0.008, 0.205, 0.004).at(0, y, 0));
  p.wrap(unionShape(cumRows, 0.004), { of: torso, thick: 0.004, off: 0.017, mat: 5, color: RANGER, rough: 0.88, bone: 'spine', k: 0.003 });
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    const gx = Math.cos(a) * 0.17, gz = Math.sin(a) * 0.12;
    p.groove(box(0.002, 0.05, 0.002, 0.001).rot(0, -a, 0).at(gx, 1.16, gz), { width: 0.003, depth: 0.002, k: 0.002, mat: 5, color: RANGER_DK, bone: 'spine' });
  }

  // ---- 5 rows of MOLLE webbing on the front plate, bar-tacked every 38 mm ----
  const webYs = [1.16, 1.20, 1.24, 1.28, 1.32];
  const webOff = PLATE_OUT + 0.001;
  for (const y of webYs) {
    p.wrap(box(0.125, 0.0125, 0.06, 0.004).at(0, y, 0.13), { of: torso, thick: 0.002, off: webOff, mat: 5, color: RANGER, rough: 0.88, bone: 'chest', k: 0.002 });
    for (const x of [-0.114, -0.076, -0.038, 0, 0.038, 0.076, 0.114]) {
      p.groove(box(0.0018, 0.014, 0.02, 0.0008).at(x, y, 0.15), { width: 0.003, depth: 0.0025, k: 0.002, mat: 5, color: RANGER_DK, bone: 'chest' });
    }
  }

  // ---- three open-top rifle magazine pouches with curved polymer mags ----
  const magPouch = (cx, cy) => {
    const cz = pz(cx, cy) + 0.026;
    p.add(box(0.038, 0.065, 0.026, 0.008).at(cx, cy, cz), { mat: 5, color: RANGER, rough: 0.88, bone: 'chest', k: 0.005 });
    p.sub(box(0.030, 0.062, 0.020, 0.006).at(cx, cy + 0.012, cz), { k: 0.004, mat: 5, color: [0.05, 0.055, 0.04], rough: 0.9, bone: 'chest' });
    // curved magazine leaning forward out of the pouch
    p.add(tube([[cx, cy + 0.010, cz + 0.002], [cx, cy + 0.045, cz + 0.006], [cx, cy + 0.078, cz + 0.016]], [0.011, 0.011, 0.010], 0.004), { mat: 10, color: [0.075, 0.078, 0.070], rough: 0.55, bone: 'chest', k: 0.004 });
    p.add(box(0.026, 0.008, 0.016, 0.003).at(cx, cy - 0.040, cz + 0.002), { mat: 10, color: [0.055, 0.055, 0.055], rough: 0.6, bone: 'chest', k: 0.003 });
    p.add(box(0.042, 0.005, 0.030, 0.002).at(cx, cy + 0.085, cz), { mat: 5, color: [0.075, 0.085, 0.060], rough: 0.9, bone: 'chest', k: 0.003 });
    p.add(cyl(0.004, 0.007, 0.002).rot(Math.PI / 2, 0, 0).at(cx, cy + 0.085, cz + 0.016), { mat: 11, color: METAL, rough: 0.4, metal: 0.8, bone: 'chest', k: 0.002 });
    p.groove(box(0.002, 0.06, 0.002, 0.001).at(cx - 0.030, cy, cz + 0.026), { width: 0.003, depth: 0.002, k: 0.002, mat: 5, color: RANGER_DK, bone: 'chest' });
    p.groove(box(0.002, 0.06, 0.002, 0.001).at(cx + 0.030, cy, cz + 0.026), { width: 0.003, depth: 0.002, k: 0.002, mat: 5, color: RANGER_DK, bone: 'chest' });
  };
  magPouch(-0.09, 1.18); magPouch(0, 1.18); magPouch(0.09, 1.18);

  // ---- admin pouch, muted grey-green flag patch, 14 mm IR light ----
  {
    const acx = 0, acy = 1.375, acz = pz(acx, acy) + 0.024;
    p.add(box(0.058, 0.038, 0.022, 0.008).at(acx, acy, acz), { mat: 5, color: RANGER, rough: 0.88, bone: 'chest', k: 0.005 });
    p.add(box(0.048, 0.028, 0.004, 0.003).at(acx, acy, acz + 0.022), { mat: 5, color: [0.055, 0.062, 0.048], rough: 0.95, bone: 'chest', k: 0.003 });
    // flag patch: muted grey-green with a darker canton
    p.add(box(0.030, 0.020, 0.002, 0.001).at(acx - 0.006, acy, acz + 0.025), { mat: 21, color: PATCH, rough: 0.9, bone: 'chest', k: 0.002 });
    p.add(box(0.010, 0.020, 0.002, 0.001).at(acx - 0.016, acy, acz + 0.026), { mat: 21, color: [0.13, 0.15, 0.12], rough: 0.9, bone: 'chest', k: 0.002 });
    // 14 mm IR light
    p.add(cyl(0.007, 0.007, 0.003).rot(Math.PI / 2, 0, 0).at(acx + 0.040, acy + 0.020, acz + 0.010), { mat: 20, color: IR_RED, rough: 0.2, emit: 1.2, bone: 'chest', k: 0.002 });
  }

  // ---- radio pouch on the left ribs, knob, bent antenna whip, PTT cable ----
  {
    const rcx = 0.168, rcy = 1.22, rcz = 0.02;
    p.add(box(0.030, 0.070, 0.050, 0.010).at(rcx, rcy, rcz), { mat: 5, color: RANGER, rough: 0.88, bone: 'chest', k: 0.005 });
    p.add(box(0.020, 0.055, 0.034, 0.005).at(rcx, rcy + 0.060, rcz), { mat: 10, color: [0.055, 0.058, 0.050], rough: 0.6, bone: 'chest', k: 0.004 });
    p.add(cyl(0.006, 0.008, 0.003).at(rcx + 0.012, rcy + 0.085, rcz + 0.010), { mat: 10, color: [0.085, 0.088, 0.078], rough: 0.5, bone: 'chest', k: 0.002 });
    // antenna whip bending back over the shoulder
    p.add(tube([[rcx - 0.006, rcy + 0.085, rcz - 0.010], [rcx - 0.004, rcy + 0.19, rcz - 0.020], [rcx + 0.004, rcy + 0.27, rcz - 0.055], [rcx + 0.016, rcy + 0.31, rcz - 0.100]], [0.0035, 0.0028, 0.0022, 0.0018], 0.002), { mat: 11, color: [0.085, 0.088, 0.080], rough: 0.5, metal: 0.6, bone: 'chest', k: 0.002 });
    p.add(tube([[rcx, rcy + 0.07, rcz], [0.14, 1.36, 0.06], [0.10, 1.44, 0.08], [0.06, 1.40, 0.10]], [0.003, 0.003, 0.0025, 0.0025], 0.002), { mat: 9, color: BLACK, rough: 0.8, bone: 'chest', k: 0.002 });
  }

  // ---- tourniquet on the upper left chest with an orange tab ----
  {
    const tcx = -0.105, tcy = 1.30, tcz = pz(tcx, tcy) + 0.020;
    p.add(cyl(0.020, 0.020, 0.004).rot(0, 0, Math.PI / 2).at(tcx, tcy, tcz), { mat: 21, color: [0.085, 0.088, 0.078], rough: 0.9, bone: 'chest', k: 0.004 });
    p.add(box(0.006, 0.030, 0.008, 0.002).at(tcx, tcy, tcz + 0.020), { mat: 10, color: [0.065, 0.068, 0.058], rough: 0.6, bone: 'chest', k: 0.002 });
    p.add(box(0.010, 0.014, 0.004, 0.002).at(tcx, tcy + 0.010, tcz + 0.024), { mat: 21, color: ORANGE, rough: 0.85, bone: 'chest', k: 0.002 });
  }

  // ---- two grenade pouches on the lower sides ----
  for (const sgn of [1, -1]) {
    const gx = sgn * 0.175, gy = 1.14, gz = 0.0;
    p.add(box(0.028, 0.055, 0.040, 0.008).at(gx, gy, gz), { mat: 5, color: RANGER, rough: 0.88, bone: 'spine', k: 0.005 });
    p.add(cyl(0.030, 0.016, 0.004).at(gx, gy + 0.045, gz), { mat: 11, color: [0.10, 0.115, 0.09], rough: 0.5, metal: 0.5, bone: 'spine', k: 0.003 });
    p.add(box(0.006, 0.020, 0.010, 0.002).at(gx + sgn * 0.016, gy + 0.060, gz), { mat: 10, color: [0.065, 0.068, 0.058], rough: 0.6, bone: 'spine', k: 0.002 });
  }

  // ---- knife sheathed on the lower left plate ----
  {
    const kx = 0.105, ky = 1.155, kz = pz(kx, ky) + 0.016;
    p.add(box(0.016, 0.080, 0.030, 0.006).rot(0.10, 0, 0.10).at(kx, ky, kz), { mat: 5, color: RANGER_DK, rough: 0.9, bone: 'chest', k: 0.004 });
    p.add(box(0.010, 0.032, 0.018, 0.004).at(kx + 0.004, ky + 0.052, kz + 0.002), { mat: 10, color: [0.055, 0.055, 0.050], rough: 0.6, bone: 'chest', k: 0.003 });
    p.add(box(0.020, 0.006, 0.022, 0.002).at(kx + 0.004, ky + 0.036, kz + 0.002), { mat: 11, color: METAL, rough: 0.4, metal: 0.7, bone: 'chest', k: 0.002 });
  }

  // ---- drag handle on the back plate ----
  p.add(strap([[-0.06, 1.44, qz(0, 1.44) - 0.010], [-0.06, 1.50, qz(0, 1.44) - 0.045], [0.06, 1.50, qz(0, 1.44) - 0.045], [0.06, 1.44, qz(0, 1.44) - 0.010]], 0.012, 0.005, [0, 0, -1]), { mat: 5, color: RANGER, rough: 0.88, bone: 'chest', k: 0.004 });

  // ---- shoulder straps with plate-carrier shoulder pads and buckles ----
  for (const sgn of [1, -1]) {
    const x = sgn * 0.100;
    const path = [[x, 1.435, 0.115], [x, 1.475, 0.070], [x, 1.500, 0.0], [x, 1.475, -0.070], [x, 1.435, -0.115]];
    p.add(tube(path, 0.020, 0.006), { mat: 5, color: RANGER, rough: 0.88, bone: 'chest', k: 0.005 });
    // padded shoulder block
    p.add(box(0.040, 0.017, 0.068, 0.012).at(x, 1.478, 0.0), { mat: 5, color: RANGER_DK, rough: 0.9, bone: 'chest', k: 0.005 });
    p.add(box(0.030, 0.012, 0.020, 0.004).at(x, 1.462, 0.082), { mat: 10, color: [0.060, 0.062, 0.055], rough: 0.5, bone: 'chest', k: 0.003 });
    p.groove(box(0.032, 0.006, 0.022, 0.003).at(x, 1.462, 0.082), { width: 0.003, depth: 0.002, k: 0.002, mat: 10, color: [0.035, 0.036, 0.032], bone: 'chest' });
  }

  // ---- sling running diagonally over the right shoulder ----
  {
    const slingPath = [
      [-0.120, 1.000, 0.130], [-0.070, 1.140, 0.168], [0.000, 1.270, 0.176], [0.060, 1.390, 0.158],
      [0.090, 1.460, 0.090], [0.100, 1.492, 0.000], [0.090, 1.460, -0.090], [0.060, 1.390, -0.178],
      [0.000, 1.270, -0.198], [-0.070, 1.140, -0.188], [-0.120, 1.000, -0.150],
    ];
    p.add(tube(slingPath, 0.011, 0.006), { mat: 5, color: RANGER_DK, rough: 0.9, bone: 'chest', k: 0.006 });
  }

  p.paint(paintWear({ wear: 0.6, dust: 0.25, grime: 0.4, mats: [5, 10, 11, 3] }));
  p.paint(paintBloodVest);
  p.paint(paintScratches);
}

// ===========================================================================
// 3. BELT — war belt, dump pouch, medical pouch, drop-leg holster rig
// ===========================================================================
function buildBelt(sculpt, skel, refs) {
  const p = sculpt.part('belt', { res: 0.004, tris: 8000, bone: 'hips' });
  const torso = refs.torso;
  const thR = skel['thighR'].pos;
  const thighR = refs['thighR'];

  // padded war belt
  p.wrap(cyl(0.035, 0.19, 0.01).at(0, 0.98, 0), { of: torso, thick: 0.018, off: 0.004, mat: 5, color: RANGER, rough: 0.88, bone: 'hips', k: 0.005 });
  // buckle
  p.add(box(0.045, 0.030, 0.012, 0.006).at(0, 0.98, 0.118), { mat: 10, color: [0.070, 0.072, 0.062], rough: 0.5, bone: 'hips', k: 0.004 });
  p.groove(box(0.030, 0.018, 0.014, 0.004).at(0, 0.98, 0.118), { width: 0.004, depth: 0.003, k: 0.003, mat: 10, color: [0.040, 0.042, 0.036], bone: 'hips' });
  // belt loops
  for (const a of [0.6, 1.6, 2.6, 3.6, 4.6, 5.6]) {
    const x = Math.cos(a) * 0.17, z = Math.sin(a) * 0.12;
    p.add(box(0.012, 0.040, 0.008, 0.003).rot(0, -a + Math.PI / 2, 0).at(x, 0.98, z), { mat: 5, color: RANGER, rough: 0.88, bone: 'hips', k: 0.003 });
  }
  // dump pouch rear left (soft, sagging)
  p.add(box(0.055, 0.070, 0.040, 0.015).at(-0.13, 0.90, -0.115), { mat: 5, color: RANGER, rough: 0.9, bone: 'hips', k: 0.006 });
  p.add(box(0.058, 0.02, 0.044, 0.008).at(-0.13, 0.97, -0.115), { mat: 5, color: RANGER, rough: 0.9, bone: 'hips', k: 0.004 });
  // medical pouch rear centre with cross tab
  p.add(box(0.060, 0.075, 0.040, 0.012).at(0, 0.90, -0.135), { mat: 5, color: RANGER, rough: 0.88, bone: 'hips', k: 0.005 });
  p.add(box(0.030, 0.008, 0.004, 0.002).at(0, 0.90, -0.157), { mat: 21, color: [0.42, 0.40, 0.36], rough: 0.9, bone: 'hips', k: 0.002 });
  p.add(box(0.008, 0.030, 0.004, 0.002).at(0, 0.90, -0.157), { mat: 21, color: [0.42, 0.40, 0.36], rough: 0.9, bone: 'hips', k: 0.002 });
  // pistol magazine pouches
  for (const sgn of [1, -1]) {
    p.add(box(0.025, 0.050, 0.030, 0.006).at(sgn * 0.10, 0.94, 0.105), { mat: 5, color: RANGER, rough: 0.88, bone: 'hips', k: 0.004 });
  }
  // multitool clipped to the right front
  p.add(box(0.012, 0.060, 0.020, 0.004).rot(0, 0, 0.2).at(0.14, 0.93, 0.065), { mat: 11, color: METAL, rough: 0.4, metal: 0.8, bone: 'hips', k: 0.003 });

  // ---- right thigh drop-leg holster rig (bone thighR) ----
  for (const y of [0.80, 0.70]) {
    p.wrap(cyl(0.012, 0.115, 0.006).at(thR[0], y, thR[2]), { of: thighR, thick: 0.006, off: 0.004, mat: 5, color: RANGER, rough: 0.88, bone: 'thighR', k: 0.004 });
  }
  const hx = thR[0] - 0.10, hy = 0.72, hz = thR[2] + 0.02;
  p.add(box(0.030, 0.075, 0.050, 0.010).at(hx, hy, hz), { mat: 5, color: RANGER, rough: 0.88, bone: 'thighR', k: 0.005 });
  p.add(box(0.028, 0.070, 0.045, 0.008).at(hx - 0.020, hy + 0.01, hz), { mat: 10, color: [0.060, 0.062, 0.055], rough: 0.55, bone: 'thighR', k: 0.004 });
  p.sub(box(0.020, 0.060, 0.035, 0.006).at(hx - 0.020, hy + 0.02, hz), { k: 0.003, mat: 10, color: [0.035, 0.036, 0.032], bone: 'thighR' });
  // pistol grip visible
  p.add(box(0.016, 0.040, 0.022, 0.005).rot(0.3, 0, 0).at(hx - 0.020, hy + 0.075, hz - 0.010), { mat: 10, color: [0.050, 0.050, 0.048], rough: 0.6, bone: 'thighR', k: 0.003 });
  p.groove(box(0.018, 0.020, 0.024, 0.004).at(hx - 0.020, hy + 0.055, hz - 0.010), { width: 0.004, depth: 0.003, k: 0.003, mat: 10, color: [0.030, 0.030, 0.028], bone: 'thighR' });
  // connecting strap from belt to drop leg
  p.add(strap([[thR[0] - 0.06, 0.96, thR[2]], [hx - 0.01, 0.86, hz], [hx - 0.01, 0.78, hz]], 0.012, 0.004, [0, 0, 1]), { mat: 5, color: RANGER, rough: 0.88, bone: 'thighR', k: 0.004 });

  p.displace((x, y, z, d) => -0.004 * (0.5 + 0.5 * fbm3(x * 5, y * 5, z * 5, 3)) * clamp((1.0 - y) / 0.2, 0, 1), 0.004);
  p.paint(paintWear({ wear: 0.5, dust: 0.2, grime: 0.5, mats: [5, 10, 11] }));
  p.paint(paintDirt({ amount: 0.5, mud: MUD }));
}

// ===========================================================================
// 4. PACK — 35 L fabric assault pack: 0.30 w x 0.46 h x 0.20 d, top at 1.45
//    (shoulder height, NOT above) so the head, neck and shoulders read from behind.
// ===========================================================================
function buildPack(sculpt, skel, refs) {
  const p = sculpt.part('pack', { res: 0.004, tris: 14000, bone: 'chest' });
  const PC = [0, 1.215, -0.280];          // main body centre
  const body = unionShape([
    superellipsoid(0.150, 0.215, 0.100, 4.0).at(PC[0], PC[1], PC[2]),
    superellipsoid(0.145, 0.100, 0.102, 3.5).at(0, 1.075, -0.282),   // sagging lower panel
    superellipsoid(0.148, 0.100, 0.092, 4.0).at(0, 1.360, -0.276),   // upper panel
    superellipsoid(0.045, 0.150, 0.085, 3.5).at(0.115, 1.200, -0.278),
    superellipsoid(0.045, 0.150, 0.085, 3.5).at(-0.115, 1.200, -0.278),
  ], 0.030);
  const lid = superellipsoid(0.152, 0.058, 0.102, 4.0).at(0, 1.392, -0.278);

  // main fabric volume + rounded top lid
  p.add(body, { mat: 5, color: COYOTE, rough: 0.9, bone: 'chest', k: 0.010 });
  p.add(lid, { mat: 5, color: RANGER, rough: 0.9, bone: 'chest', k: 0.008 });

  // fabric displacement: sagging panels, wrinkles along the seams, general noise
  p.displace(function (x, y, z, d) {
    let a = 0;
    a -= 0.007 * clamp((1.10 - y) / 0.12, 0, 1) * (0.5 + 0.5 * fbm3(x * 5, y * 5, z * 5, 3));
    const seam = Math.exp(-Math.pow((Math.abs(x) - 0.100) / 0.022, 2));
    a += 0.0035 * seam * Math.sin(y * 55 + noise3(x * 20, y * 20, z * 20) * 2.0);
    a += 0.0025 * fbm3(x * 22, y * 22, z * 22, 3);
    return a;
  }, 0.012);

  // ---- top flap: a fabric layer hugging the pack over the lid and down the back
  const flapRegion = unionShape([
    box(0.150, 0.030, 0.10, 0.012).at(0, 1.440, -0.278),
    box(0.150, 0.075, 0.03, 0.012).at(0, 1.360, -0.372),
  ], 0.020);
  p.wrap(flapRegion, { of: body, thick: 0.006, off: 0.004, mat: 5, color: RANGER, rough: 0.9, bone: 'chest', k: 0.004 });

  // ---- two buckled straps over the lid ----
  for (const sgn of [1, -1]) {
    const x = sgn * 0.070;
    const path = [[x, 1.400, -0.190], [x, 1.452, -0.240], [x, 1.458, -0.300], [x, 1.425, -0.362], [x, 1.360, -0.382], [x, 1.300, -0.384]];
    p.add(tube(path, 0.011, 0.004), { mat: 5, color: RANGER_DK, rough: 0.9, bone: 'chest', k: 0.004 });
    p.add(box(0.026, 0.020, 0.010, 0.004).at(x, 1.372, -0.386), { mat: 10, color: [0.055, 0.058, 0.050], rough: 0.5, bone: 'chest', k: 0.003 });
    p.groove(box(0.018, 0.012, 0.012, 0.003).at(x, 1.372, -0.386), { width: 0.003, depth: 0.002, k: 0.002, mat: 10, color: [0.032, 0.034, 0.028], bone: 'chest' });
  }

  // ---- front (outer face) admin pocket with zip + pull ----
  {
    const az = -0.378;
    p.add(box(0.100, 0.062, 0.026, 0.010).at(0, 1.140, az), { mat: 5, color: COYOTE, rough: 0.9, bone: 'chest', k: 0.005 });
    p.groove(box(0.090, 0.004, 0.028, 0.002).at(0, 1.162, az), { width: 0.004, depth: 0.003, k: 0.003, mat: 5, color: COYOTE_DK, bone: 'chest' });
    p.add(box(0.008, 0.015, 0.006, 0.002).at(0.040, 1.162, az - 0.014), { mat: 11, color: METAL, rough: 0.4, metal: 0.7, bone: 'chest', k: 0.002 });
  }

  // ---- MOLLE rows on the outer face: 1 inch webbing 2 mm proud, bar-tacked every 38 mm
  for (const y of [1.150, 1.210, 1.270, 1.330]) {
    p.wrap(box(0.125, 0.0125, 0.05, 0.004).at(0, y, -0.360), { of: body, thick: 0.002, off: 0.001, mat: 5, color: RANGER, rough: 0.9, bone: 'chest', k: 0.002 });
    for (const x of [-0.114, -0.076, -0.038, 0, 0.038, 0.076, 0.114]) {
      p.groove(box(0.0018, 0.014, 0.02, 0.0008).at(x, y, -0.372), { width: 0.003, depth: 0.0025, k: 0.002, mat: 5, color: RANGER_DK, bone: 'chest' });
    }
  }

  // ---- two side bottle pockets with elastic rims ----
  for (const sgn of [1, -1]) {
    const bx = sgn * 0.140;
    p.add(superellipsoid(0.032, 0.088, 0.066, 3.5).at(bx, 1.120, -0.278), { mat: 5, color: RANGER, rough: 0.9, bone: 'chest', k: 0.006 });
    p.add(torus(0.034, 0.006).rot(0, 0, Math.PI / 2).at(bx + sgn * 0.004, 1.200, -0.278), { mat: 5, color: RANGER_DK, rough: 0.9, bone: 'chest', k: 0.003 });
    p.groove(torus(0.036, 0.004).rot(0, 0, Math.PI / 2).at(bx + sgn * 0.004, 1.200, -0.278), { width: 0.004, depth: 0.003, k: 0.003, mat: 5, color: RANGER_DK, bone: 'chest' });
  }
  // a bottle in the left pocket
  p.add(cyl(0.075, 0.030, 0.006).at(-0.142, 1.150, -0.278), { mat: 11, color: [0.10, 0.11, 0.10], rough: 0.35, metal: 0.6, bone: 'chest', k: 0.004 });
  p.add(cyl(0.012, 0.020, 0.004).at(-0.142, 1.232, -0.278), { mat: 10, color: [0.06, 0.06, 0.06], rough: 0.6, bone: 'chest', k: 0.003 });

  // ---- compression straps with buckles and loose tails ----
  for (const sgn of [1, -1]) {
    const sx = sgn * 0.150;
    p.add(tube([[sx, 1.330, -0.300], [sx + sgn * 0.010, 1.300, -0.330], [sx + sgn * 0.012, 1.260, -0.345]], [0.010, 0.010, 0.009], 0.004), { mat: 5, color: RANGER_DK, rough: 0.9, bone: 'chest', k: 0.004 });
    p.add(box(0.024, 0.018, 0.010, 0.004).at(sx + sgn * 0.012, 1.290, -0.340), { mat: 10, color: [0.055, 0.058, 0.050], rough: 0.5, bone: 'chest', k: 0.003 });
    // loose tail hanging down
    p.add(tube([[sx + sgn * 0.012, 1.280, -0.345], [sx + sgn * 0.020, 1.230, -0.352], [sx + sgn * 0.014, 1.180, -0.348]], [0.008, 0.007, 0.006], 0.004), { mat: 5, color: RANGER_DK, rough: 0.9, bone: 'chest', k: 0.004 });
  }

  // ---- rolled poncho strapped below the pack ----
  p.add(cyl(0.140, 0.050, 0.010).rot(0, 0, Math.PI / 2).at(0, 1.010, -0.282), { mat: 4, color: CAMO_KHAKI, rough: 0.9, bone: 'chest', k: 0.006 });
  for (const x of [-0.080, 0.080]) {
    p.add(torus(0.052, 0.006).rot(0, 0, Math.PI / 2).at(x, 1.010, -0.282), { mat: 5, color: RANGER, rough: 0.9, bone: 'chest', k: 0.003 });
  }
  p.groove(cyl(0.140, 0.052, 0.004).rot(0, 0, Math.PI / 2).at(0, 1.010, -0.282), { width: 0.004, depth: 0.003, k: 0.003, mat: 4, color: CAMO_DARK, bone: 'chest' });

  // ---- chem-light on the left flank ----
  p.add(cyl(0.026, 0.005, 0.002).at(-0.132, 1.300, -0.360), { mat: 20, color: [0.20, 0.90, 0.30], rough: 0.3, emit: 1.5, bone: 'chest', k: 0.002 });

  // ---- zip lines following the pack outline ----
  {
    const zip = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const y = lerp(1.020, 1.400, t);
      const x = 0.120 * Math.sin(t * Math.PI) * 0.6 + 0.02;
      zip.push([x, y, -0.372]);
    }
    p.groove(strap(zip, 0.003, 0.002, [0, 0, -1]), { width: 0.004, depth: 0.003, k: 0.003, mat: 5, color: COYOTE_DK, bone: 'chest' });
  }

  // ---- drag handle as a soft loop ----
  p.add(tube([[-0.050, 1.440, -0.250], [-0.040, 1.478, -0.272], [0.000, 1.490, -0.280], [0.040, 1.478, -0.272], [0.050, 1.440, -0.250]], [0.010, 0.010, 0.010, 0.010, 0.010], 0.006), { mat: 5, color: RANGER, rough: 0.9, bone: 'chest', k: 0.005 });

  // ---- shoulder straps going over the vest ----
  for (const sgn of [1, -1]) {
    const x = sgn * 0.110;
    const path = [[x, 1.455, -0.170], [x, 1.505, -0.060], [x, 1.505, 0.050], [x, 1.440, 0.100]];
    p.wrap(tube(path, 0.038), { of: refs.torso, thick: 0.012, off: 0.030, mat: 5, color: RANGER, rough: 0.88, bone: 'chest', k: 0.005 });
  }

  p.paint(paintWear({ wear: 0.55, dust: 0.35, grime: 0.5, mats: [5, 10, 11, 4] }));
  p.paint(paintDirt({ amount: 0.9, mud: MUD }));
}

// ===========================================================================
// 5. HELMET — high-cut ballistic shell, camo cover, ARC rails, NVG flipped up,
//    counterweight pouch, strobe, chin straps to the nape pad.
//    Brim ends 15 mm above the brow (brow y = 1.708, brim y = 1.723).
// ===========================================================================
function buildHelmet(sculpt, skel, refs) {
  const p = sculpt.part('helmet', { res: 0.0028, tris: 14000, bone: 'head' });
  const HC = [0, 1.720, -0.005];

  // ---- cuts built from halfspaces (gradient 1) so sphere tracing stays safe ----
  const hF = halfspace(0, 1, 0, 1.723), hFM = halfspace(0, 0, -1, -0.020);
  const hB = halfspace(0, 1, 0, 1.664), hBM = halfspace(0, 0, 1, -0.020);
  const hL = halfspace(0, 1, 0, 1.744), hLM = halfspace(-1, 0, 0, -0.052);
  const hR = halfspace(0, 1, 0, 1.744), hRM = halfspace(1, 0, 0, -0.052);
  const cutF = fn((x, y, z) => smax(hF.dist(x, y, z), hFM.dist(x, y, z), 0.018), [0, 1.72, 0.06], 0.30);
  const cutB = fn((x, y, z) => smax(hB.dist(x, y, z), hBM.dist(x, y, z), 0.018), [0, 1.70, -0.06], 0.30);
  const cutL = fn((x, y, z) => smax(hL.dist(x, y, z), hLM.dist(x, y, z), 0.018), [0.08, 1.72, 0], 0.30);
  const cutR = fn((x, y, z) => smax(hR.dist(x, y, z), hRM.dist(x, y, z), 0.018), [-0.08, 1.72, 0], 0.30);
  const cutAll = fn(function (x, y, z) {
    const a = smin(cutF.dist(x, y, z), cutB.dist(x, y, z), 0.010);
    const b = smin(cutL.dist(x, y, z), cutR.dist(x, y, z), 0.010);
    return smin(a, b, 0.010);
  }, [0, 1.72, 0], 0.36);

  // ---- polymer shell (hollow) + fabric cover ----
  const polymer = ellipsoid(0.095, 0.113, 0.119).at(HC[0], HC[1], HC[2]).shell(0.010);
  const cover = ellipsoid(0.102, 0.120, 0.126).at(HC[0], HC[1], HC[2]).shell(0.005);
  p.add(polymer, { mat: 10, color: POLY, rough: 0.55, bone: 'head', k: 0.006 });
  p.sub(cutAll, { k: 0.004, mat: 10, color: POLY, bone: 'head' });
  p.add(cover, { mat: 4, color: OLIVE, rough: 0.9, bone: 'head', k: 0.004 });
  p.sub(cutAll, { k: 0.004, mat: 4, color: OLIVE, bone: 'head' });

  // ---- scrim band around the cover ----
  const scrim = fn(function (x, y, z) {
    const ex = x / 0.096, ez = (z + 0.005) / 0.118;
    const r = Math.sqrt(ex * ex + ez * ez);
    const dr = (r - 1) * 0.10, dy = y - 1.772;
    const qx = Math.abs(dr) - 0.004, qy = Math.abs(dy) - 0.011;
    const mx = Math.max(qx, 0), my = Math.max(qy, 0);
    return Math.sqrt(mx * mx + my * my) + Math.min(Math.max(qx, qy), 0);
  }, [0, 1.772, -0.005], 0.20);
  p.add(scrim, { mat: 5, color: [0.070, 0.080, 0.060], rough: 0.95, bone: 'head', k: 0.003 });

  // ---- ARC side rails with slots ----
  for (const sgn of [1, -1]) {
    const rx = sgn * 0.096;
    p.add(box(0.006, 0.012, 0.070, 0.004).at(rx, 1.765, 0.0), { mat: 10, color: POLY, rough: 0.55, bone: 'head', k: 0.004 });
    for (let i = 0; i < 4; i++) {
      const z = -0.026 + i * 0.017;
      p.groove(box(0.008, 0.005, 0.006, 0.002).at(rx + sgn * 0.002, 1.765, z), { width: 0.004, depth: 0.003, k: 0.002, mat: 10, color: OLIVE_DK, bone: 'head' });
    }
  }

  // ---- NVG shroud 45 x 55 mm on the forehead ----
  p.add(box(0.0225, 0.0275, 0.006, 0.004).at(0, 1.755, 0.118), { mat: 10, color: POLY, rough: 0.55, bone: 'head', k: 0.004 });
  p.sub(cyl(0.010, 0.010, 0.004).rot(Math.PI / 2, 0, 0).at(0, 1.755, 0.121), { k: 0.003, mat: 10, color: OLIVE_DK, bone: 'head' });
  p.add(box(0.018, 0.010, 0.018, 0.004).at(0, 1.778, 0.112), { mat: 11, color: METAL, rough: 0.4, metal: 0.7, bone: 'head', k: 0.003 });

  // ---- NVG arm + binocular housing flipped UP above the brim ----
  const nvgDir = vnorm([0, 0.80, 0.60]);
  const nvgAx = [1, 0, 0];
  const nvgAy = vnorm(vcross(nvgDir, nvgAx));
  p.add(tube([[0, 1.778, 0.118], [0, 1.800, 0.130], [0, 1.818, 0.142]], [0.010, 0.009, 0.008], 0.004), { mat: 11, color: METAL, rough: 0.4, metal: 0.7, bone: 'head', k: 0.003 });
  // housing block
  p.add(frameShape(box(0.056, 0.016, 0.030, 0.008), [0, 1.812, 0.138], nvgAx, nvgAy, nvgDir), { mat: 10, color: [0.060, 0.064, 0.055], rough: 0.55, bone: 'head', k: 0.004 });
  // two 38 mm tubes, 95 mm long, with lenses
  for (const sgn of [1, -1]) {
    const c = [sgn * 0.026, 1.845, 0.160];
    const a = vsub(c, vscale(nvgDir, 0.0475));
    const b = vadd(c, vscale(nvgDir, 0.0475));
    p.add(cone(a, b, 0.019, 0.019), { mat: 10, color: [0.055, 0.058, 0.050], rough: 0.5, bone: 'head', k: 0.004 });
    p.add(frameShape(cyl(0.002, 0.017, 0.001), b, nvgAx, nvgAy, nvgDir), { mat: 14, color: [0.05, 0.08, 0.10], rough: 0.1, bone: 'head', k: 0.002 });
    p.add(frameShape(torus(0.019, 0.003), b, nvgAx, nvgAy, nvgDir), { mat: 10, color: [0.045, 0.048, 0.042], rough: 0.5, bone: 'head', k: 0.002 });
  }

  // ---- counterweight pouch 90 x 45 x 28 mm hugging the shell curvature ----
  const cwRegion = box(0.045, 0.0225, 0.016, 0.010).at(0, 1.700, -0.130);
  p.wrap(cwRegion, { of: polymer, thick: 0.014, off: 0.002, mat: 5, color: RANGER, rough: 0.9, bone: 'head', k: 0.004 });
  p.groove(box(0.080, 0.004, 0.030, 0.002).at(0, 1.700, -0.140), { width: 0.004, depth: 0.003, k: 0.003, mat: 5, color: RANGER_DK, bone: 'head' });

  // ---- strobe at the rear top ----
  p.add(frameShape(cyl(0.004, 0.007, 0.002), [0, 1.800, -0.105], [1, 0, 0], [0, 1, 0], [0, 0, 1]), { mat: 20, color: [0.90, 0.10, 0.10], rough: 0.2, emit: 2.0, bone: 'head', k: 0.002 });

  // ---- chin straps to the nape pad ----
  for (const sgn of [1, -1]) {
    p.add(tube([[sgn * 0.096, 1.755, 0.030], [sgn * 0.085, 1.680, 0.020], [sgn * 0.055, 1.620, -0.020], [sgn * 0.030, 1.590, -0.055]], [0.006, 0.006, 0.005, 0.005], 0.003), { mat: 5, color: RANGER, rough: 0.9, bone: 'head', k: 0.003 });
  }
  p.add(ellipsoid(0.045, 0.020, 0.025).at(0, 1.575, -0.075), { mat: 5, color: RANGER_DK, rough: 0.9, bone: 'head', k: 0.004 });

  // ---- velcro patches on the cover ----
  p.add(box(0.040, 0.002, 0.030, 0.001).rot(0.2, 0, 0).at(0.050, 1.815, -0.020), { mat: 5, color: [0.070, 0.078, 0.060], rough: 0.95, bone: 'head', k: 0.002 });
  p.add(box(0.030, 0.002, 0.025, 0.001).rot(-0.3, 0, 0).at(-0.060, 1.800, 0.030), { mat: 5, color: [0.070, 0.078, 0.060], rough: 0.95, bone: 'head', k: 0.002 });

  // ---- headset ear cups (low profile, under the high-cut) ----
  for (const sgn of [1, -1]) {
    const ex = sgn * 0.100;
    p.add(ellipsoid(0.020, 0.042, 0.036).at(ex, 1.665, 0.0), { mat: 8, color: [0.060, 0.055, 0.050], rough: 0.7, bone: 'head', k: 0.005 });
    p.add(ellipsoid(0.009, 0.028, 0.024).at(ex + sgn * 0.016, 1.665, 0.0), { mat: 10, color: [0.085, 0.080, 0.072], rough: 0.6, bone: 'head', k: 0.003 });
  }
  p.add(tube([[-0.100, 1.650, 0.020], [-0.090, 1.600, 0.060], [-0.050, 1.585, 0.100], [-0.020, 1.585, 0.110]], [0.004, 0.0035, 0.003, 0.003], 0.002), { mat: 9, color: BLACK, rough: 0.8, bone: 'head', k: 0.002 });
  p.add(ellipsoid(0.010, 0.008, 0.008).at(-0.020, 1.585, 0.110), { mat: 10, color: [0.060, 0.060, 0.058], rough: 0.6, bone: 'head', k: 0.002 });

  // subtle fabric folds on the cover
  p.displace((x, y, z, d) => 0.0012 * noise3(x * 40, y * 40, z * 40) + 0.0008 * ridge3(x * 25, y * 25, z * 25, 2), 0.002);

  p.paint(paintHelmet({ wear: 0.7 }));
  p.paint(paintScratches);
}

// ===========================================================================
// 6. HEAD — buildHead + dark knitted balaclava / half mask, grease paint,
//    and a scarf of 3-4 overlapping horizontal rolls closing jaw/collar gap.
// ===========================================================================
function buildHeadPart(sculpt, skel, refs) {
  const p = sculpt.part('head', { res: 0.0024, tris: 10000 });
  buildHead(p, {
    skel, sex: 'm', gaunt: 0.12, zombie: 0, age: 0.25,
    skin: [0.58, 0.44, 0.36], hair: { style: 'bald' }, jawOpen: 0.0, seed: 7,
  });

  const Hd = skel.head.pos;
  const cran = ellipsoid(0.080, 0.096, 0.100).at(Hd[0], Hd[1] + 0.128, Hd[2] - 0.008);
  const face = ellipsoid(0.072, 0.085, 0.085).at(Hd[0], Hd[1] + 0.055, Hd[2] + 0.020);
  const jaw = ellipsoid(0.060, 0.050, 0.070).at(Hd[0], Hd[1] + 0.020, Hd[2] + 0.030);
  const neckS = cone([0, Hd[1] - 0.10, Hd[2] - 0.010], [0, Hd[1] + 0.02, Hd[2] - 0.005], 0.062, 0.058);
  const headAll = unionShape([cran, face, jaw, neckS], 0.020);

  // ---- balaclava: whole head + neck, eye slot cut out ----
  const eyeSlot = box(0.062, 0.020, 0.050, 0.010).at(0, Hd[1] + 0.109, Hd[2] + 0.070);
  const balRegion = fn(function (x, y, z) {
    return smax(headAll.dist(x, y, z), -eyeSlot.dist(x, y, z), 0.008);
  }, [Hd[0], Hd[1] + 0.06, Hd[2]], 0.26);
  const balBias = (x, y, z) => 0.003 + 0.0025 * noise3(x * 16, y * 16, z * 16);
  p.wrap(balRegion, { thick: 0.008, off: 0.002, bias: balBias, mat: 7, color: [0.085, 0.095, 0.080], rough: 0.93, bone: 'head', k: 0.005 });

  // ---- dark knitted half mask up to the nose bridge ----
  const maskCut = fn((x, y, z) => y - (Hd[1] + 0.100), [0, Hd[1] + 0.10, 0], 0.30);
  const maskFront = fn((x, y, z) => -0.055 - z, [0, 0, -0.055], 0.30);
  const maskRegion = fn(function (x, y, z) {
    let d = smax(headAll.dist(x, y, z), maskCut.dist(x, y, z), 0.010);
    return smax(d, maskFront.dist(x, y, z), 0.020);
  }, [Hd[0], Hd[1] + 0.05, Hd[2]], 0.26);
  p.wrap(maskRegion, { of: headAll, thick: 0.008, off: 0.010, mat: 7, color: [0.055, 0.055, 0.060], rough: 0.94, bone: 'head', k: 0.005 });
  // nose bulge + knit ribs
  p.add(ellipsoid(0.022, 0.030, 0.030).at(0, Hd[1] + 0.075, Hd[2] + 0.105), { mat: 7, color: [0.050, 0.050, 0.055], rough: 0.94, bone: 'head', k: 0.006 });
  for (let i = 0; i < 4; i++) {
    const y = Hd[1] + 0.020 + i * 0.020;
    p.groove(capsule([-0.055, y, Hd[2] + 0.075], [0.055, y, Hd[2] + 0.075], 0.003), { width: 0.004, depth: 0.003, k: 0.003, mat: 7, color: [0.035, 0.035, 0.040], bone: 'head' });
  }

  // ---- scarf: 4 overlapping horizontal rolls, each at a slightly different tilt ----
  const rolls = [
    { y: 1.500, r: 0.092, rad: 0.017, tilt: 0.10, zc: -0.004 },
    { y: 1.528, r: 0.088, rad: 0.016, tilt: -0.08, zc: -0.006 },
    { y: 1.554, r: 0.084, rad: 0.015, tilt: 0.07, zc: -0.008 },
    { y: 1.578, r: 0.080, rad: 0.014, tilt: -0.06, zc: -0.010 },
  ];
  for (const rl of rolls) {
    const pts = [];
    const N = 22;
    for (let j = 0; j <= N; j++) {
      const a = j / N * TAU;
      const cx = Math.cos(a) * rl.r, cz = Math.sin(a) * rl.r;
      pts.push([cx, rl.y - cz * Math.sin(rl.tilt), cz * Math.cos(rl.tilt) + rl.zc]);
    }
    p.add(tube(pts, rl.rad, 0.008), { mat: 21, color: SCARF, rough: 0.95, bone: 'neck', k: 0.008 });
  }
  // front knot + two drape tails on the chest
  p.add(ellipsoid(0.030, 0.026, 0.024).at(0.020, 1.505, 0.090), { mat: 21, color: SCARF, rough: 0.95, bone: 'neck', k: 0.008 });
  p.add(tube([[0.020, 1.500, 0.090], [0.030, 1.460, 0.120], [0.020, 1.410, 0.150], [0.010, 1.370, 0.155]], [0.020, 0.022, 0.020, 0.014], 0.008), { mat: 21, color: SCARF, rough: 0.95, bone: 'chest', k: 0.008 });
  p.add(tube([[-0.010, 1.500, 0.090], [-0.030, 1.450, 0.115], [-0.040, 1.400, 0.140]], [0.016, 0.018, 0.012], 0.008), { mat: 21, color: SCARF, rough: 0.95, bone: 'chest', k: 0.008 });

  p.displace((x, y, z, d) => noise3(x * 70, y * 70, z * 70) * 0.0012, 0.0012);
  p.paint(paintFace({ skel, skin: [0.58, 0.44, 0.36] }));
}

// ===========================================================================
// 7. GLOVES — grip pose, knuckle guard, finger pads, wrist strap
// ===========================================================================
function buildGloves(sculpt, skel, refs) {
  const p = sculpt.part('gloves', { res: 0.0025, tris: 11000 });
  for (const side of ['L', 'R']) {
    buildHand(p, side, {
      skel, pose: 'grip', glove: true, trigger: side === 'R',
      color: GLOVE, mat: 8, rough: 0.7, seed: side === 'L' ? 11 : 12,
    });
    const g = handGrip(skel, side);
    const back = vsub(g.center, vscale(g.palm, 0.022));
    // knuckle plate
    p.add(frameShape(box(0.035, 0.020, 0.008, 0.004), back, g.axis, g.forward, g.palm), { mat: 10, color: [0.060, 0.060, 0.062], rough: 0.5, bone: 'hand' + side, k: 0.004 });
    // finger stalls + palm-side finger pads
    for (let i = 0; i < 4; i++) {
      const off = (i - 1.5) * 0.018;
      const c = vadd(back, vadd(vscale(g.forward, 0.03), vscale(g.axis, off)));
      p.add(frameShape(cyl(0.010, 0.008, 0.002), c, g.axis, g.forward, g.palm), { mat: 10, color: [0.060, 0.060, 0.062], rough: 0.5, bone: 'fingers' + side, k: 0.003 });
      const pad = vadd(c, vscale(g.palm, -0.010));
      p.add(frameShape(cyl(0.008, 0.007, 0.002), pad, g.axis, g.forward, g.palm), { mat: 9, color: [0.040, 0.040, 0.042], rough: 0.85, bone: 'fingers' + side, k: 0.002 });
    }
    // wrist strap
    p.add(frameShape(torus(0.030, 0.005), vsub(g.center, vscale(g.forward, 0.03)), g.axis, g.forward, g.palm), { mat: 5, color: RANGER, rough: 0.88, bone: 'hand' + side, k: 0.003 });
  }
  p.paint(paintWear({ wear: 0.6, dust: 0.2, grime: 0.5, mats: [8, 10, 5, 9] }));
}

// ===========================================================================
// 8. BOOTS — combat, dark brown suede, mud
// ===========================================================================
function buildBoots(sculpt, skel, refs) {
  const p = sculpt.part('boots', { res: 0.003, tris: 11000 });
  for (const side of ['L', 'R']) {
    buildBoot(p, side, { skel, kind: 'combat', height: 0.17, color: BOOT, seed: side === 'L' ? 21 : 22 });
  }
  p.paint(paintDirt({ amount: 1.3, mud: MUD }));
  p.paint(paintWear({ wear: 0.4, dust: 0.3, grime: 0.5, mats: [8, 9] }));
}

// ===========================================================================
// 9. PADS — knee pads (polymer cap + ribs + straps), elbow pads
// ===========================================================================
function buildPads(sculpt, skel, refs) {
  const p = sculpt.part('pads', { res: 0.0035, tris: 7000 });
  for (const side of ['L', 'R']) {
    const sgn = side === 'L' ? 1 : -1;
    const sh = skel['shin' + side].pos, fa = skel['forearm' + side].pos;
    const shin = refs['shin' + side], fore = refs['forearm' + side];

    // knee pad
    const kc = [sh[0], sh[1] + 0.005, sh[2] + 0.072];
    p.add(ellipsoid(0.060, 0.075, 0.032).at(kc[0], kc[1], kc[2] - 0.002), { mat: 5, color: RANGER, rough: 0.88, bone: 'shin' + side, k: 0.004 });
    p.add(ellipsoid(0.057, 0.072, 0.030).at(kc[0], kc[1], kc[2]), { mat: 10, color: [0.085, 0.090, 0.075], rough: 0.5, bone: 'shin' + side, k: 0.006 });
    for (let i = 0; i < 3; i++) {
      const y = kc[1] + (i - 1) * 0.028;
      p.groove(ellipsoid(0.052, 0.006, 0.032).at(kc[0], y, kc[2] + 0.004), { width: 0.004, depth: 0.003, k: 0.003, mat: 10, color: [0.055, 0.058, 0.048], bone: 'shin' + side });
    }
    p.add(box(0.008, 0.060, 0.010, 0.003).at(kc[0], kc[1], kc[2] + 0.028), { mat: 10, color: [0.105, 0.110, 0.092], rough: 0.5, bone: 'shin' + side, k: 0.003 });
    for (const y of [sh[1] + 0.05, sh[1] - 0.05]) {
      p.wrap(cyl(0.012, 0.078, 0.006).at(sh[0], y, sh[2]), { of: shin, thick: 0.006, off: 0.004, mat: 5, color: RANGER, rough: 0.88, bone: 'shin' + side, k: 0.004 });
    }

    // elbow pad
    const ec = [fa[0] + sgn * 0.02, fa[1] - 0.005, fa[2] - 0.058];
    p.add(ellipsoid(0.045, 0.055, 0.026).at(ec[0], ec[1], ec[2] - 0.002), { mat: 5, color: RANGER, rough: 0.88, bone: 'forearm' + side, k: 0.004 });
    p.add(ellipsoid(0.042, 0.052, 0.024).at(ec[0], ec[1], ec[2]), { mat: 10, color: [0.085, 0.090, 0.075], rough: 0.5, bone: 'forearm' + side, k: 0.005 });
    for (const y of [fa[1] + 0.04, fa[1] - 0.04]) {
      p.wrap(cyl(0.010, 0.062, 0.005).at(fa[0], y, fa[2]), { of: fore, thick: 0.005, off: 0.004, mat: 5, color: RANGER, rough: 0.88, bone: 'forearm' + side, k: 0.004 });
    }
  }
  p.paint(paintWear({ wear: 0.6, dust: 0.2, grime: 0.4, mats: [10, 5] }));
  p.paint(paintDirt({ amount: 0.9, mud: MUD }));
}

// ===========================================================================
// entry point
// ===========================================================================
export function buildSoldier() {
  const skelNorm = normalizeSkeleton(HUMANOID, BONE_RADIUS);
  const skel = skelMap(skelNorm.bones);
  const refs = makeRefs(skel);
  const sculpt = new Sculpt('soldier', {
    skeleton: skelNorm,
    sockets: makeSockets(skel),
    extra: extra,
    aoScale: 1.0,
  });
  buildCloth(sculpt, skel, refs);
  buildVest(sculpt, skel, refs);
  buildBelt(sculpt, skel, refs);
  buildPack(sculpt, skel, refs);
  buildHelmet(sculpt, skel, refs);
  buildHeadPart(sculpt, skel, refs);
  buildGloves(sculpt, skel, refs);
  buildBoots(sculpt, skel, refs);
  buildPads(sculpt, skel, refs);
  return sculpt;
}
export function build() { return buildSoldier(); }
export default build;
