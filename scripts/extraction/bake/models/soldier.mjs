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
// Look: slate blue-grey combat jacket, khaki-grey camo trousers, tan boots,
// black balaclava + ballistic goggles, smooth high-cut helmet with folded NVG,
// plate carrier, 45x32x20 cm fabric pack with a painted LX-3 unit mark.
// No ring-shaped folds are added here: cloth folds come only from the shared
// fold function. Dirt / wear / paint live in paint hooks, never in geometry.
//
// Parts: cloth, vest, belt, pack, helmet, head, gloves, boots, pads.
// Sockets: holster, back, handL, handR, carry.  extra.grip = {L,R} handGrip frames.
// ===========================================================================
import {
  TAU, clamp, lerp, smin, smax,
  ellipsoid, capsule, cone, box, cyl, tube, poly, strap,
  fn, halfspace, noise3, fbm3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';
import { HUMANOID, normalizeSkeleton } from '../skeleton.mjs';
import {
  skelMap, buildHead, buildHand, buildBoot, standardFolds, folds, clothLayer,
  paintSkin, paintDirt, handGrip,
} from './_human.mjs';

// ---------------------------------------------------------------------------
// palette (authored in sRGB, converted to LINEAR for the paint hook)
// ---------------------------------------------------------------------------
const S2L = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const lin = (r, g, b) => [S2L(r), S2L(g), S2L(b)];
const JACKET      = lin(62 / 255, 68 / 255, 70 / 255); // neutral grey-green 62,68,70 (no blue)
const JACKET_DK   = lin(44 / 255, 48 / 255, 50 / 255); // 44,48,50
const JACKET_LT   = lin(86 / 255, 92 / 255, 92 / 255); // 86,92,92
const SCARF       = lin(0.250, 0.260, 0.210);    // olive-grey
const SCARF_DK    = lin(0.180, 0.190, 0.150);
const TR_KHAKI    = lin(96 / 255, 90 / 255, 74 / 255);   // trousers 96,90,74
const TR_GREY     = lin(0.250, 0.250, 0.240);
const TR_BROWN    = lin(0.210, 0.180, 0.140);
const TR_LIGHT    = lin(0.380, 0.360, 0.300);
const BOOT_TAN    = lin(88 / 255, 76 / 255, 60 / 255);   // boots 88,76,60 (no orange)
const BOOT_TAN_DK = lin(66 / 255, 57 / 255, 46 / 255);   // scuffed toe / sole 66,57,46
const BOOT_SOLE   = lin(0.180, 0.165, 0.150);
const GLOVE       = lin(0.070, 0.070, 0.080);
const GLOVE_DK    = lin(0.052, 0.052, 0.060);
const BALACLAVA   = lin(0.045, 0.045, 0.050);
const GOGGLE_FR   = lin(0.050, 0.050, 0.055);
const LENS        = lin(0.040, 0.060, 0.080);
// Gear values are authored as *rendered* sRGB: the over-shoulder camera sees the
// pack / helmet / carrier almost entirely from behind and in shade, so the old
// 0.09-0.16 values (albedo ~0.01-0.02 linear) collapsed into one black block.
// These are roughly 2.2x brighter and still read as olive drab, not as grey.
const HELMET      = lin(0.300, 0.305, 0.250);
const HELMET_DK   = lin(0.215, 0.220, 0.180);
const POLY        = lin(0.170, 0.172, 0.158);
const VEST        = lin(0.265, 0.270, 0.215);
const VEST_DK     = lin(0.190, 0.195, 0.155);
const PACK        = lin(0.330, 0.325, 0.255);
const PACK_DK     = lin(0.235, 0.232, 0.185);
const WEBBING     = lin(0.255, 0.245, 0.185);
// Worn edges of straps / buckles / MOLLE rows: the base value rubbed 25 %
// lighter toward the pale thread colour, so every seam catches a highlight.
const rub25 = (c) => [lerp(c[0], 0.62, 0.25), lerp(c[1], 0.60, 0.25), lerp(c[2], 0.52, 0.25)];
const VEST_WORN   = rub25(VEST);
const VEST_DK_WRN = rub25(VEST_DK);
const PACK_WORN   = rub25(PACK);
const PACK_DK_WRN = rub25(PACK_DK);
const WEBBING_WRN = rub25(WEBBING);
const HELMET_WRN  = rub25(HELMET);
// Settled dust on the upward-facing panels of pack and helmet.
const DUST_TOP    = lin(0.420, 0.380, 0.300);
const REFLECT     = lin(0.560, 0.570, 0.560);
const OFFWHITE    = lin(0.820, 0.800, 0.740);
const RED         = lin(0.550, 0.070, 0.070);
const PATCH_TAN   = lin(0.400, 0.330, 0.200);
const METAL       = lin(0.300, 0.300, 0.310);
const BLACK       = lin(0.045, 0.045, 0.050);
const MUD         = lin(0.130, 0.100, 0.070);
const IR_RED      = lin(0.300, 0.050, 0.050);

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

// 2D segment distance (for painted strokes)
function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = px - (ax + dx * t), qy = py - (ay + dy * t);
  return Math.hypot(qx, qy);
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

// slate blue-grey jacket: edge rub toward a lighter blue, concave grime, dust
function paintJacket(o) {
  const wear = (o && o.wear) || 0.5;
  const grime = (o && o.grime) || 0.4;
  return function (x, y, z, v) {
    if (v == null || v.mat !== 3) return;
    let r = v.r, g = v.g, b = v.b;
    const curv = v.curv || 0;
    const ao = v.ao === undefined ? 1 : v.ao;
    const w = clamp(curv * 3, 0, 1) * wear;
    r = lerp(r, 0.42, w * 0.35); g = lerp(g, 0.46, w * 0.35); b = lerp(b, 0.52, w * 0.35);
    const gr = (clamp(-curv * 3, 0, 1) * 0.5 + (1 - ao) * 0.6) * grime;
    r *= (1 - gr * 0.40); g *= (1 - gr * 0.40); b *= (1 - gr * 0.40);
    const ny = v.ny === undefined ? 0.3 : v.ny;
    const du = clamp(ny, 0, 1) * 0.25 * (0.5 + 0.5 * noise3(x * 18, y * 18, z * 18));
    r = lerp(r, 0.30, du * 0.30); g = lerp(g, 0.28, du * 0.30); b = lerp(b, 0.24, du * 0.30);
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    if (v.rough !== undefined) v.rough = clamp(v.rough + gr * 0.1 - w * 0.08, 0, 1);
  };
}

// khaki-grey camouflage trousers (four earth bands, thresholded noise)
function paintTrouser() {
  return function (x, y, z, v) {
    if (v == null || v.mat !== 4) return;
    const n1 = fbm3(x * 7, y * 7, z * 7, 3);
    const n2 = fbm3(x * 19 + 13, y * 19, z * 19, 2);
    let n = 0.6 * n1 + 0.4 * n2; n = n * 0.5 + 0.5;
    let r = TR_GREY[0], g = TR_GREY[1], b = TR_GREY[2];
    let t = clamp((n - 0.30) / 0.12, 0, 1);
    r = lerp(r, TR_BROWN[0], t); g = lerp(g, TR_BROWN[1], t); b = lerp(b, TR_BROWN[2], t);
    t = clamp((n - 0.46) / 0.12, 0, 1);
    r = lerp(r, TR_KHAKI[0], t); g = lerp(g, TR_KHAKI[1], t); b = lerp(b, TR_KHAKI[2], t);
    t = clamp((n - 0.62) / 0.12, 0, 1);
    r = lerp(r, TR_LIGHT[0], t); g = lerp(g, TR_LIGHT[1], t); b = lerp(b, TR_LIGHT[2], t);
    const ao = v.ao === undefined ? 1 : v.ao;
    const gr = (1 - ao) * 0.30 + clamp(-(v.curv || 0) * 3, 0, 1) * 0.20;
    r *= (1 - gr); g *= (1 - gr); b *= (1 - gr);
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}

// helmet cloth cover: wear + two thin painted stripes + a small recognition patch
function paintHelmetCover() {
  return function (x, y, z, v) {
    if (v == null || v.mat === undefined) return;
    if (v.mat !== 21 && v.mat !== 10) return;
    let r = v.r, g = v.g, b = v.b;
    const curv = v.curv || 0;
    const w = clamp(curv * 3, 0, 1) * 0.5;
    r = lerp(r, 0.35, w * 0.30); g = lerp(g, 0.34, w * 0.30); b = lerp(b, 0.28, w * 0.30);
    const ao = v.ao === undefined ? 1 : v.ao;
    const gr = (1 - ao) * 0.30;
    r *= (1 - gr); g *= (1 - gr); b *= (1 - gr);
    if (v.mat === 21) {
      // two thin painted stripes running front-to-back over the crown
      if (Math.abs(Math.abs(x) - 0.030) < 0.0045 && y > 1.78 && Math.abs(z) < 0.09) {
        r = 0.46; g = 0.47; b = 0.42;
      }
      // small painted recognition patch, left rear of the cover
      if (x > 0.055 && x < 0.095 && y > 1.775 && y < 1.800 && z > -0.06 && z < -0.01) {
        r = PATCH_TAN[0]; g = PATCH_TAN[1]; b = PATCH_TAN[2];
      }
    }
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}

// painted "LX-3" unit mark, built from thick off-white strokes on the pack back
const LX3 = [
  // L
  [-0.105, 1.210, -0.105, 1.280],
  [-0.105, 1.210, -0.065, 1.210],
  // X
  [-0.055, 1.210, -0.010, 1.280],
  [-0.055, 1.280, -0.010, 1.210],
  // -
  [0.005, 1.245, 0.040, 1.245],
  // 3
  [0.055, 1.280, 0.100, 1.280],
  [0.055, 1.245, 0.092, 1.245],
  [0.055, 1.210, 0.100, 1.210],
  [0.100, 1.280, 0.100, 1.245],
  [0.100, 1.245, 0.100, 1.210],
];
function paintPack() {
  return function (x, y, z, v) {
    if (v == null || v.mat !== 5) return;
    let r = v.r, g = v.g, b = v.b;
    const curv = v.curv || 0;
    const ao = v.ao === undefined ? 1 : v.ao;
    // Convex edges are rubbed toward the *worn* cordura colour, not toward a
    // fixed grey: at the new pack values a fixed 0.34 target was darker than
    // the fabric and the seams went black instead of pale.
    const w = clamp(curv * 3, 0, 1) * 0.55;
    r = lerp(r, PACK_WORN[0], w * 0.45); g = lerp(g, PACK_WORN[1], w * 0.45); b = lerp(b, PACK_WORN[2], w * 0.45);
    const gr = (1 - ao) * 0.35 + clamp(-curv * 3, 0, 1) * 0.20;
    r *= (1 - gr); g *= (1 - gr); b *= (1 - gr);
    // LX-3 on the main bag back (above the lower pocket, clear of webbing)
    if (z < -0.34 && y > 1.19 && y < 1.30 && x > -0.13 && x < 0.12) {
      let d = Infinity;
      for (let i = 0; i < LX3.length; i++) {
        const s = LX3[i];
        const dd = segDist2(x, y, s[0], s[1], s[2], s[3]);
        if (dd < d) d = dd;
      }
      const edge = 0.006 + 0.0012 * noise3(x * 90, y * 90, z * 90);
      if (d < edge) { r = OFFWHITE[0]; g = OFFWHITE[1]; b = OFFWHITE[2]; }
    }
    // small red-cross patch on the lower pocket, left side
    if (z < -0.375 && x > -0.115 && x < -0.045 && y > 1.025 && y < 1.095) {
      r = 0.72; g = 0.70; b = 0.65;
      const cx = -0.080, cy = 1.060;
      if ((Math.abs(x - cx) < 0.008 && Math.abs(y - cy) < 0.024) ||
          (Math.abs(y - cy) < 0.008 && Math.abs(x - cx) < 0.024)) {
        r = RED[0]; g = RED[1]; b = RED[2];
      }
    }
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}

// painted chevron on the left shoulder pocket
function paintChevron() {
  return function (x, y, z, v) {
    if (v == null || v.mat !== 3) return;
    if (x < 0.255 || y < 1.36 || y > 1.46 || Math.abs(z - 0.01) > 0.05) return;
    const u = z - 0.01, vv = y - 1.41;
    const d = Math.min(
      segDist2(u, vv, -0.028, -0.014, 0, 0.016),
      segDist2(u, vv, 0, 0.016, 0.028, -0.014));
    if (d < 0.0055) { v.r = 0.75; v.g = 0.73; v.b = 0.66; }
  };
}

// Settled dust on the TOP of the pack / helmet: only upward-facing normals,
// broken up by two octaves of noise so it reads as a film, not a flat tint.
// 30 % coverage at full strength, fading out on vertical and downward faces.
function paintTopDust(o) {
  const mats = o.mats || null;
  const col = o.col || DUST_TOP;
  const amount = o.amount === undefined ? 0.30 : o.amount;
  const scale = o.scale || 14;
  return function (x, y, z, v) {
    if (v == null || v.mat === undefined) return;
    if (mats && mats.indexOf(v.mat) < 0) return;
    const ny = v.ny === undefined ? 0 : v.ny;
    if (ny <= 0.05) return;
    const n = 0.6 * (noise3(x * scale, y * scale, z * scale) * 0.5 + 0.5)
            + 0.4 * (noise3(x * scale * 3.1 + 7, y * scale * 3.1, z * scale * 3.1) * 0.5 + 0.5);
    const t = clamp(ny, 0, 1) * amount * (0.45 + 0.55 * n);
    if (t <= 0.004) return;
    v.r = clamp(lerp(v.r, col[0], t), 0, 1);
    v.g = clamp(lerp(v.g, col[1], t), 0, 1);
    v.b = clamp(lerp(v.b, col[2], t), 0, 1);
    if (v.rough !== undefined) v.rough = clamp(v.rough + t * 0.12, 0, 1);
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
// 1. CLOTH — slate blue-grey combat jacket (bulky sleeves, shoulder pocket,
//    reflective arm bands) + khaki-grey camo trousers, bloused over tan boots.
//    Sleeve ease ~30 mm, trouser ease ~26 mm: a strong man in winter kit.
//    Folds come only from the shared fold function; no added rings.
// ===========================================================================
function buildCloth(sculpt, skel, refs) {
  const p = sculpt.part('cloth', { res: 0.005, tris: 22000, weightSoft: 0.030 });
  p.clothKind = 'garment';
  const Nk = skel.neck.pos;
  const foldFn = folds(standardFolds(skel, 'all'));
  const build = { muscle: 0.5, fat: 0.3, gaunt: 0 };

  // Shared heavy winter jacket: slate blue-grey, final sleeve radii 0.074/0.066/0.052.
  // NO bone: automatic weights so the sleeves follow upperArm/forearm.
  clothLayer(p, {
    skel, kind: 'jacket', build, color: JACKET, mat: 3, rough: 0.85,
    sleeves: 1.0, seed: 5, sleeveR: [0.074, 0.066, 0.052],
    hemHalf: 0.22, ease: 0.006, looseness: 0.01,
  });
  // Shared heavy trousers: khaki camo, thigh 0.112 / knee 0.086 / calf 0.074.
  // NO bone: automatic weights so the legs follow thigh/shin.
  clothLayer(p, {
    skel, kind: 'trousers', build, color: TR_KHAKI, mat: 4, rough: 0.88,
    legs: 0.60, seed: 6, legR: [0.112, 0.086, 0.074],
    ease: 0.006, looseness: 0.01,
  });

  // Folds everywhere + soft sag in the thighs.
  p.displace(foldFn, 0.02);
  p.displace((x, y, z, d) => -0.005 * Math.exp(-Math.pow((y - 0.7) / 0.3, 2)) * (0.5 + 0.5 * noise3(x * 6, y * 6, z * 6)), 0.005);

  // Stand-up collar hugging the neck (rigid to the neck).
  const neckShape = cone([0, Nk[1] - 0.07, Nk[2] - 0.005], [0, Nk[1] + 0.06, Nk[2] - 0.005], 0.066, 0.060);
  p.wrap(cyl(0.030, 0.080, 0.008).at(0, Nk[1] - 0.02, Nk[2] - 0.005), { of: neckShape, thick: 0.010, off: 0.004, mat: 3, color: JACKET_DK, rough: 0.88, bone: 'neck', k: 0.005 });
  p.groove(capsule([0, Nk[1] - 0.05, Nk[2] + 0.062], [0, Nk[1] + 0.02, Nk[2] + 0.062], 0.003), { width: 0.005, depth: 0.003, k: 0.003, mat: 3, color: JACKET_DK, bone: 'neck' });
  // Front zip (rigid to the spine).
  p.groove(capsule([0, 1.02, 0.118], [0, 1.44, 0.118], 0.003), { width: 0.005, depth: 0.003, k: 0.003, mat: 3, color: JACKET_DK, bone: 'spine' });

  // Reflective arm bands: flat 35 mm bands hugging the sleeve, not floating rings.
  for (const side of ['L', 'R']) {
    const ua = refs['ua' + side], fa = refs['fa' + side];
    const armDir = vnorm(vsub(fa, ua));
    const ax = vnorm(vcross([0, 0, 1], armDir));
    const az = vnorm(vcross(ax, armDir));
    const bandC = vlerp(ua, fa, 0.45);
    const Rb = lerp(0.074, 0.066, 0.45) + 0.002;
    p.add(frameShape(cyl(0.0175, Rb, 0.002), bandC, ax, armDir, az), { mat: 21, color: REFLECT, rough: 0.45, bone: 'upperArm' + side, k: 0.002 });
  }

  // Shoulder pocket with a painted chevron (left arm only).
  {
    const ua = refs['uaL'];
    const pc = [ua[0] + 0.075, ua[1] - 0.02, ua[2] + 0.01];
    p.add(box(0.022, 0.050, 0.045, 0.010).at(pc[0], pc[1], pc[2]), { mat: 3, color: JACKET_DK, rough: 0.88, bone: 'upperArmL', k: 0.006 });
    p.add(box(0.024, 0.016, 0.048, 0.006).at(pc[0] + 0.002, pc[1] + 0.030, pc[2]), { mat: 3, color: JACKET_DK, rough: 0.88, bone: 'upperArmL', k: 0.005 });
    p.groove(box(0.024, 0.052, 0.047, 0.010).at(pc[0], pc[1], pc[2]), { width: 0.004, depth: 0.003, k: 0.003, mat: 3, color: JACKET_DK, bone: 'upperArmL' });
  }

  // Cargo pockets, knee patches, fly: on top of the cloth, touching it.
  for (const side of ['L', 'R']) {
    const sgn = side === 'L' ? 1 : -1;
    const th = refs['th' + side], sh = refs['sh' + side];
    const mid = vlerp(th, sh, 0.45);
    const pc = [mid[0] + sgn * 0.122, mid[1], mid[2] + 0.005];
    p.add(box(0.030, 0.078, 0.058, 0.012).at(pc[0], pc[1], pc[2]), { mat: 4, color: TR_KHAKI, rough: 0.88, bone: 'thigh' + side, k: 0.006 });
    p.groove(box(0.032, 0.081, 0.061, 0.012).at(pc[0], pc[1], pc[2]), { width: 0.004, depth: 0.004, k: 0.003, mat: 4, color: TR_GREY, bone: 'thigh' + side });
    p.add(box(0.034, 0.020, 0.063, 0.008).rot(0.15, 0, 0).at(pc[0] + sgn * 0.004, pc[1] + 0.078, pc[2]), { mat: 4, color: TR_KHAKI, rough: 0.88, bone: 'thigh' + side, k: 0.005 });
    p.add(cyl(0.004, 0.008, 0.002).rot(0, 0, Math.PI / 2).at(pc[0] + sgn * 0.034, pc[1] + 0.068, pc[2]), { mat: 11, color: METAL, rough: 0.4, metal: 0.8, bone: 'thigh' + side, k: 0.002 });
    const kc = [sh[0], sh[1] + 0.01, sh[2] + 0.096];
    p.add(ellipsoid(0.058, 0.073, 0.024).at(kc[0], kc[1], kc[2]), { mat: 4, color: TR_GREY, rough: 0.9, bone: 'shin' + side, k: 0.006 });
  }
  p.groove(capsule([0, 0.98, 0.10], [0, 0.86, 0.10], 0.003), { width: 0.005, depth: 0.003, k: 0.003, mat: 4, color: TR_GREY, bone: 'hips' });

  p.paint(paintJacket({ wear: 0.5, grime: 0.4 }));
  p.paint(paintTrouser());
  p.paint(paintChevron());
  p.paint(paintDirt({ amount: 0.8, mud: MUD }));
}

// ===========================================================================
// 2. VEST — plate carrier: front/back plates, thick shoulder straps, side
//    cummerbund with MOLLE rows, three rifle mag pouches, radio on the left
//    shoulder, medic pouch, two grenades.
// ===========================================================================
function buildVest(sculpt, skel, refs) {
  const p = sculpt.part('vest', { res: 0.004, tris: 17000, bone: 'chest' });
  const torso = refs.torso;
  const fz = (x, y) => frontZAt(torso, x, y);
  const bz = (x, y) => backZAt(torso, x, y);
  const pz = (x, y) => fz(x, y) + PLATE_OUT;
  const qz = (x, y) => bz(x, y) - PLATE_OUT;

  const plateOutline = [
    [-0.130, 1.13], [-0.105, 1.10], [0.105, 1.10], [0.130, 1.13],
    [0.130, 1.36], [0.105, 1.45], [-0.105, 1.45], [-0.130, 1.36],
  ];

  // ---- front / back plate bags: curved round the chest, real thickness ----
  p.wrap(poly(plateOutline, 0.09, 0.008, 'z').at(0, 0, 0.10), { of: torso, thick: PLATE_THICK, off: PLATE_OFF, mat: 5, color: VEST, rough: 0.86, bone: 'chest', k: 0.006 });
  p.wrap(poly(plateOutline, 0.09, 0.008, 'z').at(0, 0, -0.10), { of: torso, thick: PLATE_THICK, off: PLATE_OFF, mat: 5, color: VEST, rough: 0.86, bone: 'chest', k: 0.006 });

  // piping seam around both plate bags
  const pipeF = plateOutline.map(([x, y]) => [x, y, pz(x, y) + 0.004]); pipeF.push(pipeF[0].slice());
  p.add(strap(pipeF, 0.004, 0.003, [0, 0, 1]), { mat: 5, color: VEST_DK, rough: 0.86, bone: 'chest', k: 0.003 });
  const pipeB = plateOutline.map(([x, y]) => [x, y, qz(x, y) - 0.004]); pipeB.push(pipeB[0].slice());
  p.add(strap(pipeB, 0.004, 0.003, [0, 0, -1]), { mat: 5, color: VEST_DK, rough: 0.86, bone: 'chest', k: 0.003 });

  // ---- cummerbund wrapped round the sides ----
  p.wrap(cyl(0.055, 0.20, 0.012).at(0, 1.16, 0), { of: torso, thick: 0.012, off: 0.004, mat: 5, color: VEST, rough: 0.88, bone: 'spine', k: 0.005 });
  // side MOLLE rows (three per side)
  for (const sgn of [1, -1]) {
    for (const y of [1.12, 1.16, 1.20]) {
      p.wrap(box(0.020, 0.0125, 0.050, 0.004).at(sgn * 0.165, y, 0), { of: torso, thick: 0.008, off: 0.006, mat: 5, color: WEBBING_WRN, rough: 0.88, bone: 'spine', k: 0.002 });
      for (const zz of [-0.038, 0, 0.038]) {
        p.groove(box(0.022, 0.014, 0.002, 0.0008).at(sgn * 0.168, y, zz), { width: 0.003, depth: 0.0025, k: 0.002, mat: 5, color: VEST_DK, bone: 'spine' });
      }
    }
  }

  // ---- 5 rows of MOLLE webbing on the front plate, bar-tacked every 38 mm ----
  const webYs = [1.16, 1.20, 1.24, 1.28, 1.32];
  const webOff = PLATE_OUT + 0.001;
  for (const y of webYs) {
    p.wrap(box(0.125, 0.0125, 0.06, 0.004).at(0, y, 0.13), { of: torso, thick: 0.008, off: webOff, mat: 5, color: WEBBING_WRN, rough: 0.88, bone: 'chest', k: 0.002 });
    for (const x of [-0.114, -0.076, -0.038, 0, 0.038, 0.076, 0.114]) {
      p.groove(box(0.0018, 0.014, 0.02, 0.0008).at(x, y, 0.15), { width: 0.003, depth: 0.0025, k: 0.002, mat: 5, color: VEST_DK, bone: 'chest' });
    }
  }

  // ---- three open-top rifle magazine pouches with curved polymer mags ----
  const magPouch = (cx, cy) => {
    const cz = pz(cx, cy) + 0.026;
    p.add(box(0.038, 0.065, 0.026, 0.008).at(cx, cy, cz), { mat: 5, color: VEST, rough: 0.88, bone: 'chest', k: 0.005 });
    p.sub(box(0.030, 0.062, 0.020, 0.006).at(cx, cy + 0.012, cz), { k: 0.004, mat: 5, color: [0.05, 0.055, 0.04], rough: 0.9, bone: 'chest' });
    p.add(tube([[cx, cy + 0.010, cz + 0.002], [cx, cy + 0.045, cz + 0.006], [cx, cy + 0.078, cz + 0.016]], [0.011, 0.011, 0.010], 0.004), { mat: 10, color: [0.075, 0.078, 0.070], rough: 0.55, bone: 'chest', k: 0.004 });
    p.add(box(0.026, 0.008, 0.016, 0.003).at(cx, cy - 0.040, cz + 0.002), { mat: 10, color: [0.055, 0.055, 0.055], rough: 0.6, bone: 'chest', k: 0.003 });
    p.add(box(0.042, 0.005, 0.030, 0.002).at(cx, cy + 0.085, cz), { mat: 5, color: WEBBING_WRN, rough: 0.9, bone: 'chest', k: 0.003 });
    p.add(cyl(0.004, 0.007, 0.002).rot(Math.PI / 2, 0, 0).at(cx, cy + 0.085, cz + 0.016), { mat: 11, color: METAL, rough: 0.4, metal: 0.8, bone: 'chest', k: 0.002 });
    p.groove(box(0.002, 0.06, 0.002, 0.001).at(cx - 0.030, cy, cz + 0.026), { width: 0.003, depth: 0.002, k: 0.002, mat: 5, color: VEST_DK, bone: 'chest' });
    p.groove(box(0.002, 0.06, 0.002, 0.001).at(cx + 0.030, cy, cz + 0.026), { width: 0.003, depth: 0.002, k: 0.002, mat: 5, color: VEST_DK, bone: 'chest' });
  };
  magPouch(-0.09, 1.18); magPouch(0, 1.18); magPouch(0.09, 1.18);

  // ---- admin pouch, muted flag patch, 14 mm IR light ----
  {
    const acx = 0, acy = 1.375, acz = pz(acx, acy) + 0.024;
    p.add(box(0.058, 0.038, 0.022, 0.008).at(acx, acy, acz), { mat: 5, color: VEST, rough: 0.88, bone: 'chest', k: 0.005 });
    p.add(box(0.048, 0.028, 0.004, 0.003).at(acx, acy, acz + 0.022), { mat: 5, color: [0.055, 0.062, 0.048], rough: 0.95, bone: 'chest', k: 0.003 });
    p.add(box(0.030, 0.020, 0.002, 0.001).at(acx - 0.006, acy, acz + 0.025), { mat: 21, color: [0.20, 0.22, 0.18], rough: 0.9, bone: 'chest', k: 0.002 });
    p.add(cyl(0.007, 0.007, 0.003).rot(Math.PI / 2, 0, 0).at(acx + 0.040, acy + 0.020, acz + 0.010), { mat: 20, color: IR_RED, rough: 0.2, emit: 1.2, bone: 'chest', k: 0.002 });
  }

  // ---- radio pouch on the LEFT shoulder, knob, antenna whip, PTT cable ----
  {
    const rcx = 0.150, rcy = 1.405, rcz = 0.02;
    p.add(box(0.030, 0.070, 0.050, 0.010).at(rcx, rcy, rcz), { mat: 5, color: VEST, rough: 0.88, bone: 'chest', k: 0.005 });
    p.add(box(0.020, 0.055, 0.034, 0.005).at(rcx, rcy + 0.060, rcz), { mat: 10, color: [0.055, 0.058, 0.050], rough: 0.6, bone: 'chest', k: 0.004 });
    p.add(cyl(0.006, 0.008, 0.003).at(rcx + 0.012, rcy + 0.085, rcz + 0.010), { mat: 10, color: [0.085, 0.088, 0.078], rough: 0.5, bone: 'chest', k: 0.002 });
    p.add(tube([[rcx - 0.006, rcy + 0.085, rcz - 0.010], [rcx - 0.004, rcy + 0.145, rcz - 0.018], [rcx + 0.002, rcy + 0.205, rcz - 0.030]], [0.0035, 0.0028, 0.0020], 0.002), { mat: 11, color: [0.085, 0.088, 0.080], rough: 0.5, metal: 0.6, bone: 'chest', k: 0.002 });
    p.add(tube([[rcx, rcy + 0.07, rcz], [0.14, 1.44, 0.06], [0.10, 1.47, 0.08], [0.06, 1.42, 0.10]], [0.003, 0.003, 0.0025, 0.0025], 0.002), { mat: 9, color: BLACK, rough: 0.8, bone: 'chest', k: 0.002 });
  }

  // ---- medic pouch on the right side, white cross ----
  {
    const mx = -0.175, my = 1.12, mz = 0.0;
    p.add(box(0.030, 0.070, 0.050, 0.010).at(mx, my, mz), { mat: 5, color: VEST_DK, rough: 0.88, bone: 'spine', k: 0.005 });
    p.add(box(0.004, 0.030, 0.008, 0.001).at(mx - 0.017, my, mz), { mat: 21, color: [0.72, 0.70, 0.65], rough: 0.8, bone: 'spine', k: 0.002 });
    p.add(box(0.004, 0.008, 0.030, 0.001).at(mx - 0.017, my, mz), { mat: 21, color: [0.72, 0.70, 0.65], rough: 0.8, bone: 'spine', k: 0.002 });
  }

  // ---- tourniquet on the upper left chest with an orange tab ----
  {
    const tcx = -0.105, tcy = 1.30, tcz = pz(tcx, tcy) + 0.020;
    p.add(cyl(0.020, 0.020, 0.004).rot(0, 0, Math.PI / 2).at(tcx, tcy, tcz), { mat: 21, color: [0.085, 0.088, 0.078], rough: 0.9, bone: 'chest', k: 0.004 });
    p.add(box(0.006, 0.030, 0.008, 0.002).at(tcx, tcy, tcz + 0.020), { mat: 10, color: [0.065, 0.068, 0.058], rough: 0.6, bone: 'chest', k: 0.002 });
    p.add(box(0.010, 0.014, 0.004, 0.002).at(tcx, tcy + 0.010, tcz + 0.024), { mat: 21, color: [0.42, 0.17, 0.045], rough: 0.85, bone: 'chest', k: 0.002 });
  }

  // ---- two grenades on the lower sides ----
  for (const sgn of [1, -1]) {
    const gx = sgn * 0.175, gy = 1.14, gz = 0.0;
    p.add(box(0.028, 0.055, 0.040, 0.008).at(gx, gy, gz), { mat: 5, color: VEST, rough: 0.88, bone: 'spine', k: 0.005 });
    p.add(cyl(0.030, 0.016, 0.004).at(gx, gy + 0.045, gz), { mat: 11, color: [0.10, 0.115, 0.09], rough: 0.5, metal: 0.5, bone: 'spine', k: 0.003 });
    p.add(box(0.006, 0.020, 0.010, 0.002).at(gx + sgn * 0.016, gy + 0.060, gz), { mat: 10, color: [0.065, 0.068, 0.058], rough: 0.6, bone: 'spine', k: 0.002 });
  }

  // ---- drag handle on the back plate ----
  p.add(strap([[-0.06, 1.44, qz(0, 1.44) - 0.010], [-0.06, 1.50, qz(0, 1.44) - 0.045], [0.06, 1.50, qz(0, 1.44) - 0.045], [0.06, 1.44, qz(0, 1.44) - 0.010]], 0.012, 0.005, [0, 0, -1]), { mat: 5, color: VEST, rough: 0.88, bone: 'chest', k: 0.004 });

  // ---- thick shoulder straps with padded blocks and buckles ----
  for (const sgn of [1, -1]) {
    const x = sgn * 0.100;
    const path = [[x, 1.435, 0.115], [x, 1.475, 0.070], [x, 1.500, 0.0], [x, 1.475, -0.070], [x, 1.435, -0.115]];
    p.add(tube(path, 0.022, 0.006), { mat: 5, color: VEST_WORN, rough: 0.88, bone: 'chest', k: 0.005 });
    p.add(box(0.042, 0.018, 0.070, 0.012).at(x, 1.478, 0.0), { mat: 5, color: VEST_DK_WRN, rough: 0.9, bone: 'chest', k: 0.005 });
    p.add(box(0.030, 0.012, 0.020, 0.004).at(x, 1.462, 0.082), { mat: 10, color: [0.060, 0.062, 0.055], rough: 0.5, bone: 'chest', k: 0.003 });
  }

  // ---- sling running diagonally over the right shoulder ----
  {
    const slingPath = [
      [-0.120, 1.000, 0.130], [-0.070, 1.140, 0.168], [0.000, 1.270, 0.176], [0.060, 1.390, 0.158],
      [0.090, 1.460, 0.090], [0.100, 1.492, 0.000], [0.090, 1.460, -0.090], [0.060, 1.390, -0.178],
      [0.000, 1.270, -0.198], [-0.070, 1.140, -0.188], [-0.120, 1.000, -0.150],
    ];
    p.add(tube(slingPath, 0.011, 0.006), { mat: 5, color: VEST_DK_WRN, rough: 0.9, bone: 'chest', k: 0.006 });
  }

  p.paint(paintWear({ wear: 0.35, dust: 0.25, grime: 0.4, mats: [5, 10, 11, 3] }));
  p.paint(paintDirt({ amount: 0.6, mud: MUD }));
  // the carrier is seen from behind: dust the top of the shoulder straps and
  // the upper edge of the back plate so the silhouette is not a black slab
  p.paint(paintTopDust({ mats: [5], amount: 0.22, scale: 16 }));
}

// ===========================================================================
// 3. BELT — wide war belt, five pouches of different size around the back,
//    right-thigh pistol holster with two straps, left dump pouch.
// ===========================================================================
function buildBelt(sculpt, skel, refs) {
  const p = sculpt.part('belt', { res: 0.004, tris: 9000, bone: 'hips' });
  const torso = refs.torso;
  const thR = skel['thighR'].pos;
  const thighR = refs['thighR'];

  // wide padded war belt
  p.wrap(cyl(0.032, 0.19, 0.010).at(0, 0.98, 0), { of: torso, thick: 0.018, off: 0.004, mat: 5, color: VEST, rough: 0.88, bone: 'hips', k: 0.005 });
  // buckle
  p.add(box(0.045, 0.030, 0.012, 0.006).at(0, 0.98, 0.118), { mat: 10, color: [0.070, 0.072, 0.062], rough: 0.5, bone: 'hips', k: 0.004 });
  p.groove(box(0.030, 0.018, 0.014, 0.004).at(0, 0.98, 0.118), { width: 0.004, depth: 0.003, k: 0.003, mat: 10, color: [0.040, 0.042, 0.036], bone: 'hips' });

  // ---- five pouches of different size around the back ----
  // Hip pouches.  These used to be mat 21 (cloth) with a light webbing colour,
  // which read as jerky white patches against the vest; they are now the same
  // cordura and the same colour as the carrier they hang from.
  const backPouches = [
    { a: -1.00, w: 0.028, h: 0.050, d: 0.024 },
    { a: -0.50, w: 0.024, h: 0.040, d: 0.020 },
    { a:  0.00, w: 0.034, h: 0.062, d: 0.030 },
    { a:  0.50, w: 0.026, h: 0.045, d: 0.022 },
    { a:  1.00, w: 0.030, h: 0.055, d: 0.026 },
  ];
  for (let i = 0; i < backPouches.length; i++) {
    const bp = backPouches[i];
    const x = Math.sin(bp.a) * 0.165, z = -Math.cos(bp.a) * 0.125;
    const y = 0.905 + (i % 2) * 0.012;
    const ry = -bp.a;
    p.add(box(bp.w, bp.h, bp.d, 0.008).rot(0, ry, 0).at(x, y, z), { mat: 5, color: VEST, rough: 0.88, bone: 'hips', k: 0.005 });
    p.add(box(bp.w + 0.004, 0.016, bp.d + 0.004, 0.005).rot(0, ry, 0).at(x, y + bp.h * 0.5 + 0.006, z), { mat: 5, color: VEST_WORN, rough: 0.9, bone: 'hips', k: 0.004 });
    p.add(cyl(0.004, 0.007, 0.002).rot(Math.PI / 2, 0, ry).at(x + Math.sin(bp.a) * (bp.d + 0.004), y + bp.h * 0.30, z - Math.cos(bp.a) * (bp.d + 0.004)), { mat: 11, color: METAL, rough: 0.4, metal: 0.8, bone: 'hips', k: 0.002 });
  }

  // ---- right thigh drop-leg holster rig (bone thighR), two straps ----
  for (const y of [0.80, 0.70]) {
    p.wrap(cyl(0.012, 0.115, 0.006).at(thR[0], y, thR[2]), { of: thighR, thick: 0.008, off: 0.004, mat: 5, color: VEST, rough: 0.88, bone: 'thighR', k: 0.004 });
  }
  const hx = thR[0] - 0.10, hy = 0.72, hz = thR[2] + 0.02;
  p.add(box(0.030, 0.075, 0.050, 0.010).at(hx, hy, hz), { mat: 5, color: VEST, rough: 0.88, bone: 'thighR', k: 0.005 });
  p.add(box(0.028, 0.070, 0.045, 0.008).at(hx - 0.020, hy + 0.01, hz), { mat: 5, color: VEST_DK, rough: 0.88, bone: 'thighR', k: 0.004 });
  p.sub(box(0.020, 0.060, 0.035, 0.006).at(hx - 0.020, hy + 0.02, hz), { k: 0.003, mat: 5, color: VEST_DK, bone: 'thighR' });
  p.add(box(0.016, 0.040, 0.022, 0.005).rot(0.3, 0, 0).at(hx - 0.020, hy + 0.075, hz - 0.010), { mat: 5, color: VEST_DK, rough: 0.88, bone: 'thighR', k: 0.003 });
  p.add(strap([[thR[0] - 0.06, 0.96, thR[2]], [hx - 0.01, 0.86, hz], [hx - 0.01, 0.78, hz]], 0.012, 0.004, [0, 0, 1]), { mat: 5, color: VEST, rough: 0.88, bone: 'thighR', k: 0.004 });

  // ---- dump pouch rear left (soft, sagging) ----
  p.add(box(0.055, 0.070, 0.040, 0.015).at(-0.13, 0.90, -0.115), { mat: 5, color: VEST, rough: 0.9, bone: 'hips', k: 0.006 });
  p.add(box(0.058, 0.02, 0.044, 0.008).at(-0.13, 0.97, -0.115), { mat: 5, color: VEST_WORN, rough: 0.9, bone: 'hips', k: 0.004 });

  p.displace((x, y, z, d) => -0.004 * (0.5 + 0.5 * fbm3(x * 5, y * 5, z * 5, 3)) * clamp((1.0 - y) / 0.2, 0, 1), 0.004);
  p.paint(paintWear({ wear: 0.5, dust: 0.2, grime: 0.5, mats: [5, 10, 11] }));
  p.paint(paintDirt({ amount: 0.5, mud: MUD }));
}

// ===========================================================================
// 4. PACK — 45 x 32 x 20 cm rounded fabric volume: main bag, lower front
//    pocket, two side pouches, top flap with buckles, compression straps,
//    rows of webbing, bed roll below, painted LX-3 mark, red-cross patch.
// ===========================================================================
function buildPack(sculpt, skel, refs) {
  const p = sculpt.part('pack', { res: 0.004, tris: 17000, bone: 'chest' });

  // main bag: 0.32 w x 0.45 h x 0.20 d, rounded fabric (not a box)
  const body = superellipsoid(0.160, 0.225, 0.100, 3.5).at(0, 1.200, -0.270);
  const lower = superellipsoid(0.130, 0.100, 0.050, 3.5).at(0, 1.060, -0.355);
  const sideL = superellipsoid(0.040, 0.120, 0.070, 3.5).at(0.155, 1.150, -0.270);
  const sideR = superellipsoid(0.040, 0.120, 0.070, 3.5).at(-0.155, 1.150, -0.270);
  const lid = superellipsoid(0.165, 0.050, 0.105, 4.0).at(0, 1.400, -0.270);
  const flap = box(0.150, 0.060, 0.020, 0.010).at(0, 1.330, -0.372);
  const bedroll = cyl(0.140, 0.050, 0.010).rot(0, 0, Math.PI / 2).at(0, 0.940, -0.270);

  p.add(body, { mat: 5, color: PACK, rough: 0.9, bone: 'chest', k: 0.010 });
  p.add(lower, { mat: 5, color: PACK_DK, rough: 0.9, bone: 'chest', k: 0.008 });
  p.add(sideL, { mat: 5, color: PACK, rough: 0.9, bone: 'chest', k: 0.006 });
  p.add(sideR, { mat: 5, color: PACK, rough: 0.9, bone: 'chest', k: 0.006 });
  p.add(lid, { mat: 5, color: PACK_DK_WRN, rough: 0.9, bone: 'chest', k: 0.008 });
  p.add(flap, { mat: 5, color: PACK_DK_WRN, rough: 0.9, bone: 'chest', k: 0.006 });
  p.add(bedroll, { mat: 21, color: PACK_DK, rough: 0.92, bone: 'chest', k: 0.006 });

  // fabric displacement: sagging panels, wrinkles along the seams, general noise
  p.displace(function (x, y, z, d) {
    let a = 0;
    a -= 0.007 * clamp((1.10 - y) / 0.12, 0, 1) * (0.5 + 0.5 * fbm3(x * 5, y * 5, z * 5, 3));
    const seam = Math.exp(-Math.pow((Math.abs(x) - 0.100) / 0.022, 2));
    a += 0.0035 * seam * Math.sin(y * 55 + noise3(x * 20, y * 20, z * 20) * 2.0);
    a += 0.0025 * fbm3(x * 22, y * 22, z * 22, 3);
    return a;
  }, 0.012);

  // ---- two buckles on the top flap ----
  for (const sgn of [1, -1]) {
    const x = sgn * 0.070;
    p.add(box(0.026, 0.020, 0.010, 0.004).at(x, 1.330, -0.398), { mat: 10, color: [0.055, 0.058, 0.050], rough: 0.5, bone: 'chest', k: 0.003 });
    p.groove(box(0.018, 0.012, 0.012, 0.003).at(x, 1.330, -0.398), { width: 0.003, depth: 0.002, k: 0.002, mat: 10, color: [0.032, 0.034, 0.028], bone: 'chest' });
    // flap strap over the lid
    p.add(tube([[x, 1.400, -0.190], [x, 1.452, -0.240], [x, 1.458, -0.300], [x, 1.425, -0.362], [x, 1.360, -0.382], [x, 1.330, -0.392]], [0.011, 0.011, 0.011, 0.010, 0.010, 0.010], 0.004), { mat: 5, color: PACK_DK_WRN, rough: 0.9, bone: 'chest', k: 0.004 });
  }

  // ---- rows of webbing on the hanging flap ----
  for (const y of [1.310, 1.350]) {
    p.wrap(box(0.120, 0.0125, 0.030, 0.004).at(0, y, -0.385), { of: flap, thick: 0.008, off: 0.004, mat: 5, color: WEBBING_WRN, rough: 0.9, bone: 'chest', k: 0.002 });
    for (const x of [-0.100, -0.060, -0.020, 0.020, 0.060, 0.100]) {
      p.groove(box(0.0018, 0.014, 0.02, 0.0008).at(x, y, -0.398), { width: 0.003, depth: 0.0025, k: 0.002, mat: 5, color: PACK_DK, bone: 'chest' });
    }
  }
  // ---- rows of webbing on the lower pocket (clear of the red-cross patch) ----
  for (const y of [1.000, 1.120]) {
    p.wrap(box(0.110, 0.0125, 0.030, 0.004).at(0, y, -0.392), { of: lower, thick: 0.008, off: 0.004, mat: 5, color: WEBBING_WRN, rough: 0.9, bone: 'chest', k: 0.002 });
    for (const x of [-0.090, -0.050, -0.010, 0.030, 0.070]) {
      p.groove(box(0.0018, 0.014, 0.02, 0.0008).at(x, y, -0.405), { width: 0.003, depth: 0.0025, k: 0.002, mat: 5, color: PACK_DK, bone: 'chest' });
    }
  }
  // ---- rows of webbing on the side pouches ----
  for (const sgn of [1, -1]) {
    const sx = sgn * 0.155;
    for (const y of [1.110, 1.170]) {
      p.wrap(box(0.030, 0.0125, 0.050, 0.004).at(sx + sgn * 0.030, y, -0.270), { of: sgn > 0 ? sideL : sideR, thick: 0.008, off: 0.004, mat: 5, color: WEBBING_WRN, rough: 0.9, bone: 'chest', k: 0.002 });
    }
  }

  // ---- compression straps with buckles and loose tails ----
  for (const sgn of [1, -1]) {
    const sx = sgn * 0.150;
    p.add(tube([[sx, 1.330, -0.300], [sx + sgn * 0.010, 1.300, -0.330], [sx + sgn * 0.012, 1.260, -0.345]], [0.010, 0.010, 0.009], 0.004), { mat: 5, color: PACK_DK_WRN, rough: 0.9, bone: 'chest', k: 0.004 });
    p.add(box(0.024, 0.018, 0.010, 0.004).at(sx + sgn * 0.012, 1.290, -0.340), { mat: 10, color: [0.055, 0.058, 0.050], rough: 0.5, bone: 'chest', k: 0.003 });
    p.add(tube([[sx + sgn * 0.012, 1.280, -0.345], [sx + sgn * 0.020, 1.230, -0.352], [sx + sgn * 0.014, 1.180, -0.348]], [0.008, 0.007, 0.006], 0.004), { mat: 5, color: PACK_DK_WRN, rough: 0.9, bone: 'chest', k: 0.004 });
  }

  // ---- bed roll straps ----
  for (const x of [-0.080, 0.080]) {
    p.wrap(cyl(0.012, 0.055, 0.004).rot(0, 0, Math.PI / 2).at(x, 0.940, -0.270), { of: bedroll, thick: 0.008, off: 0.002, mat: 5, color: PACK_DK_WRN, rough: 0.9, bone: 'chest', k: 0.003 });
  }

  // ---- shoulder straps going over the vest ----
  for (const sgn of [1, -1]) {
    const x = sgn * 0.110;
    const path = [[x, 1.455, -0.170], [x, 1.505, -0.060], [x, 1.505, 0.050], [x, 1.440, 0.100]];
    p.wrap(tube(path, 0.038), { of: refs.torso, thick: 0.012, off: 0.030, mat: 5, color: VEST_WORN, rough: 0.88, bone: 'chest', k: 0.005 });
  }

  // ---- drag handle as a soft loop ----
  p.add(tube([[-0.050, 1.440, -0.250], [-0.040, 1.478, -0.272], [0.000, 1.490, -0.280], [0.040, 1.478, -0.272], [0.050, 1.440, -0.250]], [0.010, 0.010, 0.010, 0.010, 0.010], 0.006), { mat: 5, color: PACK_WORN, rough: 0.9, bone: 'chest', k: 0.005 });

  p.paint(paintPack());
  p.paint(paintWear({ wear: 0.55, dust: 0.35, grime: 0.5, mats: [5, 10, 11, 21] }));
  p.paint(paintDirt({ amount: 0.9, mud: MUD }));
  // settled dust on the lid, the side pouches and the bed roll
  p.paint(paintTopDust({ mats: [5, 21], amount: 0.30, scale: 13 }));
}

// ===========================================================================
// 5. HELMET — smooth high-cut ballistic shell, side rails, headset ear cups
//    with band, chin strap, front mount with a compact NVG folded UP and
//    touching its mount, rear battery pouch, cloth cover seams. Two thin
//    painted stripes and a small recognition patch live in the paint hook.
// ===========================================================================
function buildHelmet(sculpt, skel, refs) {
  const p = sculpt.part('helmet', { res: 0.003, tris: 15000, bone: 'head' });
  const HC = [0, 1.720, -0.005];

  // ---- smooth high-cut: a single smooth cut, no lumpy rim ----
  const belowFront = halfspace(0, -1, 0, -1.730); // 1.730 - y
  const front = halfspace(0, 0, 1, 0.010);
  const cutF = fn((x, y, z) => smax(belowFront.dist(x, y, z), front.dist(x, y, z), 0.020), [0, 1.72, 0.06], 0.30);
  const belowSide = halfspace(0, -1, 0, -1.700);
  const sideL = halfspace(1, 0, 0, 0.045);
  const sideR = halfspace(-1, 0, 0, 0.045);
  const cutL = fn((x, y, z) => smax(belowSide.dist(x, y, z), sideL.dist(x, y, z), 0.020), [0.08, 1.72, 0], 0.30);
  const cutR = fn((x, y, z) => smax(belowSide.dist(x, y, z), sideR.dist(x, y, z), 0.020), [-0.08, 1.72, 0], 0.30);
  const belowBack = halfspace(0, -1, 0, -1.690);
  const back = halfspace(0, 0, -1, 0.020);
  const cutB = fn((x, y, z) => smax(belowBack.dist(x, y, z), back.dist(x, y, z), 0.020), [0, 1.70, -0.06], 0.30);
  const cutAll = fn(function (x, y, z) {
    const a = smin(cutF.dist(x, y, z), cutB.dist(x, y, z), 0.010);
    const b = smin(cutL.dist(x, y, z), cutR.dist(x, y, z), 0.010);
    return smin(a, b, 0.010);
  }, [0, 1.72, 0], 0.36);

  // ---- smooth shell: cloth cover over a polymer shell, cut once ----
  const polymer = ellipsoid(0.100, 0.120, 0.125).at(HC[0], HC[1], HC[2]).shell(0.008);
  const cover = ellipsoid(0.105, 0.125, 0.130).at(HC[0], HC[1], HC[2]).shell(0.006);
  p.add(polymer, { mat: 10, color: POLY, rough: 0.55, bone: 'head', k: 0.006 });
  p.add(cover, { mat: 21, color: HELMET, rough: 0.9, bone: 'head', k: 0.004 });
  // the cover is a separate shell over the polymer: keep its own value so the
  // two read as cloth over a hard shell instead of one black dome
  p.paint(function (x, y, z, v) {
    if (v == null || v.mat !== 21) return;
    const n = noise3(x * 22, y * 22, z * 22) * 0.5 + 0.5;
    const t = 0.10 + 0.14 * n;
    v.r = clamp(lerp(v.r, HELMET_WRN[0], t), 0, 1);
    v.g = clamp(lerp(v.g, HELMET_WRN[1], t), 0, 1);
    v.b = clamp(lerp(v.b, HELMET_WRN[2], t), 0, 1);
  });
  p.sub(cutAll, { k: 0.006, mat: 10, color: POLY, bone: 'head' });

  // ---- cloth cover seams (thin grooves, not rings) ----
  p.groove(capsule([0, 1.836, 0.060], [0, 1.836, -0.080], 0.002), { width: 0.004, depth: 0.003, k: 0.003, mat: 21, color: HELMET_DK, bone: 'head' });
  for (const sgn of [1, -1]) {
    p.groove(capsule([sgn * 0.060, 1.800, 0.070], [sgn * 0.080, 1.760, -0.020], 0.002), { width: 0.004, depth: 0.003, k: 0.003, mat: 21, color: HELMET_DK, bone: 'head' });
  }

  // ---- ARC side rails with slots ----
  for (const sgn of [1, -1]) {
    const rx = sgn * 0.098;
    p.add(box(0.006, 0.012, 0.070, 0.004).at(rx, 1.765, 0.0), { mat: 10, color: POLY, rough: 0.55, bone: 'head', k: 0.004 });
    for (let i = 0; i < 4; i++) {
      const z = -0.026 + i * 0.017;
      p.groove(box(0.008, 0.005, 0.006, 0.002).at(rx + sgn * 0.002, 1.765, z), { width: 0.004, depth: 0.003, k: 0.002, mat: 10, color: HELMET_DK, bone: 'head' });
    }
  }

  // ---- front mount + compact NVG folded UP, touching its mount ----
  p.add(box(0.0225, 0.0275, 0.006, 0.004).at(0, 1.755, 0.118), { mat: 10, color: POLY, rough: 0.55, bone: 'head', k: 0.004 });
  p.sub(cyl(0.010, 0.010, 0.004).rot(Math.PI / 2, 0, 0).at(0, 1.755, 0.121), { k: 0.003, mat: 10, color: HELMET_DK, bone: 'head' });
  p.add(box(0.018, 0.010, 0.018, 0.004).at(0, 1.778, 0.112), { mat: 11, color: METAL, rough: 0.4, metal: 0.7, bone: 'head', k: 0.003 });
  // short arm from the mount up to the housing (touching both)
  p.add(tube([[0, 1.775, 0.112], [0, 1.792, 0.104], [0, 1.800, 0.096]], [0.009, 0.008, 0.008], 0.004), { mat: 11, color: METAL, rough: 0.4, metal: 0.7, bone: 'head', k: 0.003 });
  const nvgDir = vnorm([0, 0.80, 0.60]);
  const nvgAx = [1, 0, 0];
  const nvgAy = vnorm(vcross(nvgDir, nvgAx));
  // housing block resting on the arm
  p.add(frameShape(box(0.052, 0.014, 0.026, 0.006), [0, 1.802, 0.094], nvgAx, nvgAy, nvgDir), { mat: 10, color: [0.060, 0.064, 0.055], rough: 0.55, bone: 'head', k: 0.004 });
  // two compact tubes with lenses, attached to the housing
  for (const sgn of [1, -1]) {
    const c = [sgn * 0.024, 1.822, 0.108];
    const a = vsub(c, vscale(nvgDir, 0.026));
    const b = vadd(c, vscale(nvgDir, 0.026));
    p.add(cone(a, b, 0.016, 0.016), { mat: 10, color: [0.055, 0.058, 0.050], rough: 0.5, bone: 'head', k: 0.004 });
    p.add(frameShape(cyl(0.002, 0.014, 0.001), b, nvgAx, nvgAy, nvgDir), { mat: 14, color: [0.05, 0.08, 0.10], rough: 0.1, bone: 'head', k: 0.002 });
  }

  // ---- rear battery pouch hugging the shell ----
  const cwRegion = box(0.040, 0.022, 0.014, 0.008).at(0, 1.715, -0.128);
  p.wrap(cwRegion, { of: polymer, thick: 0.012, off: 0.002, mat: 5, color: VEST, rough: 0.9, bone: 'head', k: 0.004 });
  p.groove(box(0.070, 0.004, 0.026, 0.002).at(0, 1.715, -0.140), { width: 0.004, depth: 0.003, k: 0.003, mat: 5, color: VEST_DK, bone: 'head' });
  // short cable from the pouch to the shroud
  p.add(tube([[0.020, 1.715, -0.130], [0.040, 1.740, -0.060], [0.030, 1.755, 0.060], [0.010, 1.755, 0.110]], [0.003, 0.003, 0.0025, 0.0025], 0.002), { mat: 9, color: BLACK, rough: 0.8, bone: 'head', k: 0.002 });

  // ---- headset ear cups with a band over the crown ----
  for (const sgn of [1, -1]) {
    const ex = sgn * 0.105;
    p.add(ellipsoid(0.020, 0.042, 0.036).at(ex, 1.665, 0.0), { mat: 8, color: [0.060, 0.055, 0.050], rough: 0.7, bone: 'head', k: 0.005 });
    p.add(ellipsoid(0.009, 0.028, 0.024).at(ex + sgn * 0.016, 1.665, 0.0), { mat: 10, color: [0.085, 0.080, 0.072], rough: 0.6, bone: 'head', k: 0.003 });
  }
  // The headset band and mic boom are gone: they read as toy aerials.  The
  // ear cups stay; the only whip is the 12 cm radio antenna on the left
  // shoulder (buildVest).

  // ---- chin straps to the nape pad ----
  for (const sgn of [1, -1]) {
    p.add(tube([[sgn * 0.100, 1.660, 0.010], [sgn * 0.080, 1.620, 0.030], [sgn * 0.045, 1.585, 0.055], [0.0, 1.575, 0.062]], [0.005, 0.005, 0.0045, 0.0045], 0.003), { mat: 5, color: VEST, rough: 0.9, bone: 'head', k: 0.003 });
  }
  p.add(ellipsoid(0.045, 0.020, 0.025).at(0, 1.575, -0.075), { mat: 5, color: VEST_DK, rough: 0.9, bone: 'head', k: 0.004 });

  // subtle fabric folds on the cover
  p.displace((x, y, z, d) => 0.0012 * noise3(x * 40, y * 40, z * 40) + 0.0008 * (1 - Math.abs(noise3(x * 25, y * 25, z * 25))), 0.002);

  p.paint(paintHelmetCover());
  p.paint(paintWear({ wear: 0.30, dust: 0.2, grime: 0.4, mats: [10, 11, 5] }));
  // dust film over the crown of the cover (the top of the frame from behind)
  p.paint(paintTopDust({ mats: [21, 10], amount: 0.30, scale: 17 }));
}

// ===========================================================================
// 6. HEAD — buildHead + black fabric balaclava (nose/mouth/neck, no nose blob),
//    ballistic goggles with a dark reflective lens, thick olive-grey scarf.
//    Only a strip of skin around the eyes shows, behind the lens.
// ===========================================================================
function buildHeadPart(sculpt, skel, refs) {
  const p = sculpt.part('head', { res: 0.0024, tris: 13000 });
  buildHead(p, {
    skel, sex: 'm', gaunt: 0.10, zombie: 0, age: 0.25,
    skin: [0.55, 0.42, 0.35], hair: { style: 'bald' }, jawOpen: 0.0, seed: 7,
  });

  const Hd = skel.head.pos;
  const eyeY = Hd[1] + 0.109;
  // The balaclava region is deliberately ~20 mm larger than the skin so the
  // wrap shell (10 mm) is never cut away at the lower face / jaw / neck.
  const cran = ellipsoid(0.090, 0.106, 0.110).at(Hd[0], Hd[1] + 0.128, Hd[2] - 0.008);
  const face = ellipsoid(0.082, 0.095, 0.100).at(Hd[0], Hd[1] + 0.055, Hd[2] + 0.025);
  const jaw = ellipsoid(0.070, 0.060, 0.090).at(Hd[0], Hd[1] + 0.020, Hd[2] + 0.035);
  const lowerFace = ellipsoid(0.070, 0.070, 0.090).at(Hd[0], Hd[1] + 0.040, Hd[2] + 0.045);
  const neckS = cone([0, Hd[1] - 0.10, Hd[2] - 0.010], [0, Hd[1] + 0.02, Hd[2] - 0.005], 0.075, 0.070);
  const nose = ellipsoid(0.020, 0.026, 0.018).at(Hd[0], Hd[1] + 0.073, Hd[2] + 0.110);
  const headAll = unionShape([cran, face, jaw, lowerFace, neckS, nose], 0.020);
  // Smooth mask for the lower face: below the goggles, above the scarf,
  // in front of the ears.  Used to force fabric material and add 4 mm.
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const balMask = function (x, y, z) {
    const my = sstep(Hd[1] - 0.07, Hd[1] - 0.04, y) * (1 - sstep(eyeY - 0.035, eyeY - 0.015, y));
    const mz = sstep(Hd[2] + 0.005, Hd[2] + 0.030, z);
    const mx = 1 - sstep(0.070, 0.088, Math.abs(x - Hd[0]));
    return my * mz * mx;
  };

  // ---- balaclava: whole head + neck, a horizontal eye slot cut out ----
  const eyeSlot = box(0.060, 0.018, 0.060, 0.008).at(0, eyeY, Hd[2] + 0.060);
  const balRegion = fn(function (x, y, z) {
    return smax(headAll.dist(x, y, z), -eyeSlot.dist(x, y, z), 0.008);
  }, [Hd[0], Hd[1] + 0.06, Hd[2]], 0.26);
  const balBias = (x, y, z) => 0.003 + 0.0025 * noise3(x * 16, y * 16, z * 16);
  p.wrap(balRegion, { thick: 0.008, off: 0.002, bias: balBias, mat: 7, color: BALACLAVA, rough: 0.93, bone: 'head', k: 0.005 });
  // knitted ribs on the balaclava (thin grooves, not rings)
  for (let i = 0; i < 3; i++) {
    const y = Hd[1] + 0.020 + i * 0.022;
    p.groove(capsule([-0.050, y, Hd[2] + 0.078], [0.050, y, Hd[2] + 0.078], 0.0025), { width: 0.0035, depth: 0.0025, k: 0.003, mat: 7, color: [0.030, 0.030, 0.034], bone: 'head' });
  }

  // ---- ballistic goggles: frame + dark reflective lens + side arms + strap ----
  const fz = Hd[2] + 0.100;
  p.add(box(0.078, 0.030, 0.012, 0.006).at(0, eyeY, fz), { mat: 10, color: GOGGLE_FR, rough: 0.5, bone: 'head', k: 0.004 });
  p.add(ellipsoid(0.066, 0.020, 0.008).at(0, eyeY, fz + 0.006), { mat: 14, color: LENS, rough: 0.05, bone: 'head', k: 0.002 });
  // brow guard above the lens
  p.add(box(0.080, 0.008, 0.014, 0.004).at(0, eyeY + 0.020, fz + 0.002), { mat: 10, color: GOGGLE_FR, rough: 0.5, bone: 'head', k: 0.003 });
  for (const sgn of [1, -1]) {
    // side arms back to the ear cups
    p.add(tube([[sgn * 0.075, eyeY, fz - 0.004], [sgn * 0.092, eyeY - 0.010, 0.040], [sgn * 0.100, 1.665, 0.0]], [0.005, 0.005, 0.005], 0.002), { mat: 10, color: GOGGLE_FR, rough: 0.5, bone: 'head', k: 0.003 });
  }
  // back strap around the head
  p.add(tube([[-0.075, eyeY, fz - 0.006], [-0.090, eyeY + 0.006, -0.020], [-0.060, eyeY + 0.012, -0.090], [0.0, eyeY + 0.014, -0.110], [0.060, eyeY + 0.012, -0.090], [0.090, eyeY + 0.006, -0.020], [0.075, eyeY, fz - 0.006]], [0.006, 0.006, 0.006, 0.006, 0.006, 0.006, 0.006], 0.003), { mat: 7, color: BALACLAVA, rough: 0.93, bone: 'head', k: 0.004 });

  // ---- thick olive-grey scarf around the neck (two overlapping wraps) ----
  const Nk = skel.neck.pos;
  const neckShape = cone([0, Nk[1] - 0.08, Nk[2]], [0, Nk[1] + 0.06, Nk[2]], 0.070, 0.062);
  p.wrap(neckShape, { thick: 0.022, off: 0.006, mat: 21, color: SCARF, rough: 0.95, bone: 'neck', k: 0.008 });
  const neckShape2 = cone([0, Nk[1] - 0.05, Nk[2]], [0, Nk[1] + 0.075, Nk[2]], 0.066, 0.058);
  p.wrap(neckShape2, { thick: 0.016, off: 0.016, mat: 21, color: SCARF_DK, rough: 0.95, bone: 'neck', k: 0.006 });
  // front knot + two drape tails on the chest
  p.add(ellipsoid(0.030, 0.026, 0.024).at(0.020, 1.505, 0.090), { mat: 21, color: SCARF, rough: 0.95, bone: 'neck', k: 0.008 });
  p.add(tube([[0.020, 1.500, 0.090], [0.030, 1.460, 0.120], [0.020, 1.410, 0.150], [0.010, 1.370, 0.155]], [0.020, 0.022, 0.020, 0.014], 0.008), { mat: 21, color: SCARF, rough: 0.95, bone: 'chest', k: 0.008 });
  p.add(tube([[-0.010, 1.500, 0.090], [-0.030, 1.450, 0.115], [-0.040, 1.400, 0.140]], [0.016, 0.018, 0.012], 0.008), { mat: 21, color: SCARF_DK, rough: 0.95, bone: 'chest', k: 0.008 });

  p.displace((x, y, z, d) => noise3(x * 70, y * 70, z * 70) * 0.0012, 0.0012);
  p.displace(function (x, y, z) { return 0.004 * balMask(x, y, z); }, 0.004);
  p.paint(paintSkin({ skel, zombie: 0, sex: 'm', skin: [0.55, 0.42, 0.35] }));
  // No bare skin between the goggles and the scarf: the lower face is fabric.
  p.paint(function (x, y, z, v) {
    if (v == null || (v.mat !== 0 && v.mat !== 1)) return;
    if (v.rough !== undefined && v.rough < 0.12) return;
    if (balMask(x, y, z) <= 0.01) return;
    v.mat = 7; v.r = BALACLAVA[0]; v.g = BALACLAVA[1]; v.b = BALACLAVA[2]; v.rough = 0.93;
  });
}

// ===========================================================================
// 7. GLOVES — grip pose, dark leather, knuckle guard, finger pads, wrist strap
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
    // knuckle guard and finger caps are leather, not pale polymer: the old
    // mat 10 / 0.06 grey read as white patches on the fists
    p.add(frameShape(box(0.035, 0.020, 0.008, 0.004), back, g.axis, g.forward, g.palm), { mat: 8, color: GLOVE_DK, rough: 0.62, bone: 'hand' + side, k: 0.004 });
    for (let i = 0; i < 4; i++) {
      const off = (i - 1.5) * 0.018;
      const c = vadd(back, vadd(vscale(g.forward, 0.03), vscale(g.axis, off)));
      p.add(frameShape(cyl(0.010, 0.008, 0.002), c, g.axis, g.forward, g.palm), { mat: 8, color: GLOVE_DK, rough: 0.62, bone: 'fingers' + side, k: 0.003 });
      const pad = vadd(c, vscale(g.palm, -0.010));
      p.add(frameShape(cyl(0.008, 0.007, 0.002), pad, g.axis, g.forward, g.palm), { mat: 9, color: GLOVE, rough: 0.85, bone: 'fingers' + side, k: 0.002 });
    }
    p.add(frameShape(cyl(0.012, 0.030, 0.004), vsub(g.center, vscale(g.forward, 0.03)), g.axis, g.forward, g.palm), { mat: 5, color: VEST, rough: 0.88, bone: 'hand' + side, k: 0.003 });
  }
  p.paint(paintWear({ wear: 0.35, dust: 0.2, grime: 0.5, mats: [8, 9, 5] }));
}

// ===========================================================================
// 8. BOOTS — tan combat boots
// ===========================================================================
// Boots: the leather is already the right value, it was only the specular that
// was wrong -- a 0.5-ish roughness on a smooth last reads as orange plastic.
// Everything here is rough, and the toe / sole go darker and duller still.
function buildBoots(sculpt, skel, refs) {
  const p = sculpt.part('boots', { res: 0.003, tris: 11000 });
  for (const side of ['L', 'R']) {
    buildBoot(p, side, { skel, kind: 'combat', height: 0.24, color: BOOT_TAN, shaftR: [0.098, 0.088], seed: side === 'L' ? 21 : 22 });
  }
  p.paint(function (x, y, z, v) {
    if (v == null) return;
    if (v.mat !== 8 && v.mat !== 9 && v.mat !== 0) return;
    // matte leather: no shine anywhere on the boot
    v.rough = 0.85;
    if (v.metal !== undefined) v.metal = 0;
    // scuffed toe cap and the sole edge are darker and dustier
    const ft = (x > 0 ? refs.ftL : refs.ftR);
    const dz = z - (ft[2] + 0.075);
    const toe = Math.exp(-Math.pow(dz / 0.075, 2)) * (y < ft[1] + 0.075 ? 1 : 0);
    if (toe > 0.02) {
      const t = clamp(toe, 0, 1) * 0.55;
      v.r = lerp(v.r, BOOT_TAN_DK[0], t);
      v.g = lerp(v.g, BOOT_TAN_DK[1], t);
      v.b = lerp(v.b, BOOT_TAN_DK[2], t);
    }
    if (y < 0.055) {
      const t = clamp((0.055 - y) / 0.045, 0, 1) * 0.7;
      v.r = lerp(v.r, BOOT_SOLE[0], t);
      v.g = lerp(v.g, BOOT_SOLE[1], t);
      v.b = lerp(v.b, BOOT_SOLE[2], t);
      v.rough = 0.92;
    }
  });
  p.paint(paintDirt({ amount: 1.3, mud: MUD }));
  p.paint(paintWear({ wear: 0.18, dust: 0.3, grime: 0.5, mats: [8, 9] }));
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
    const kc = [sh[0], sh[1] + 0.005, sh[2] + 0.096];
    p.add(ellipsoid(0.060, 0.075, 0.032).at(kc[0], kc[1], kc[2] - 0.002), { mat: 5, color: VEST, rough: 0.88, bone: 'shin' + side, k: 0.004 });
    p.add(ellipsoid(0.057, 0.072, 0.030).at(kc[0], kc[1], kc[2]), { mat: 10, color: [0.085, 0.090, 0.075], rough: 0.5, bone: 'shin' + side, k: 0.006 });
    for (let i = 0; i < 3; i++) {
      const y = kc[1] + (i - 1) * 0.028;
      p.groove(ellipsoid(0.052, 0.006, 0.032).at(kc[0], y, kc[2] + 0.004), { width: 0.004, depth: 0.003, k: 0.003, mat: 10, color: [0.055, 0.058, 0.048], bone: 'shin' + side });
    }
    p.add(box(0.008, 0.060, 0.010, 0.003).at(kc[0], kc[1], kc[2] + 0.028), { mat: 10, color: [0.105, 0.110, 0.092], rough: 0.5, bone: 'shin' + side, k: 0.003 });
    for (const y of [sh[1] + 0.05, sh[1] - 0.05]) {
      p.wrap(cyl(0.012, 0.092, 0.006).at(sh[0], y, sh[2]), { of: shin, thick: 0.008, off: 0.004, mat: 5, color: VEST, rough: 0.88, bone: 'shin' + side, k: 0.004 });
    }

    // elbow pad
    const ec = [fa[0] + sgn * 0.02, fa[1] - 0.005, fa[2] - 0.076];
    p.add(ellipsoid(0.045, 0.055, 0.026).at(ec[0], ec[1], ec[2] - 0.002), { mat: 5, color: VEST, rough: 0.88, bone: 'forearm' + side, k: 0.004 });
    p.add(ellipsoid(0.042, 0.052, 0.024).at(ec[0], ec[1], ec[2]), { mat: 10, color: [0.085, 0.090, 0.075], rough: 0.5, bone: 'forearm' + side, k: 0.005 });
    for (const y of [fa[1] + 0.04, fa[1] - 0.04]) {
      p.wrap(cyl(0.010, 0.078, 0.005).at(fa[0], y, fa[2]), { of: fore, thick: 0.008, off: 0.004, mat: 5, color: VEST, rough: 0.88, bone: 'forearm' + side, k: 0.004 });
    }
  }
  p.paint(paintWear({ wear: 0.35, dust: 0.2, grime: 0.4, mats: [10, 5] }));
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
