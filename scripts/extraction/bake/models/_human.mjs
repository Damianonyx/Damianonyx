// Anatomical library for every humanoid sculpted by the offline baker.
// Metres, Y up, +Z front, left = +X. Bind pose = A-pose, height 1.80.
// All joint positions and lengths come from the skeleton; the small anatomical
// constants below are ratios of those lengths, not world-space guesses.
//
// Revision notes (shared base):
//  * cloth folds are oriented, warped ridge fields in each limb's own frame,
//    masked to ~6 cm around the joint, with large smooth gates between them;
//  * deltoid flows into the upper arm, sleeves carry more volume, head is 6 %
//    smaller, neck is thicker and merged into the trapezius;
//  * eyes are 12 mm balls set 4 mm deeper under thin almond lids;
//  * hair is a real volume of 60-120 tapered clumps with a hairline edge;
//  * hands have a continuous wrist bridge (60 mm) into the palm.
//
// Garment skinning: every garment that crosses a joint (jacket, shirt,
// sweater, cardigan, coveralls, trousers, skirt, dress, base layer, cuffs,
// hems, ragged ends) is added with NO rigid bone, so the mesher auto-weights
// it (rigidBone = -1) and the cloth follows upperArm/forearm and
// thigh/shin.  Belts, chest pockets, collars, badges and gear stay rigid.
import {
  TAU, clamp, lerp, smin, smax,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, strap, poly,
  fn, halfspace, noise3, fbm3, ridge3, cell3,
} from '../sdf.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';

// ---------------------------------------------------------------------------
// small vector helpers (plain arrays; this is offline code)
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vnorm(a) { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function vlerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function vcross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function dist3(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
function sideSign(side) { return side === 'L' ? 1 : -1; }
function sstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

// Deterministic local RNG (mulberry32), never Math.random.
function rngFrom(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// skeleton and frames
export function skelMap(bones) {
  const m = {};
  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    m[b.name] = { pos: b.pos, tail: b.tail, parent: b.parent };
  }
  return m;
}
function skelMapOf(skel) {
  if (!skel) return skel;
  if (skel.bones) return skelMap(skel.bones);
  if (Array.isArray(skel)) return skelMap(skel);
  return skel;
}
function skelScale(skel) {
  const h = skel.head.pos[1] - skel.hips.pos[1];
  return h > 1e-4 ? h / 0.625 : 1;
}
// Heads read 6 % smaller than the raw skeleton: every head-local offset below
// is multiplied by this, while the skeleton itself is untouched.
const HEAD_SHRINK = 0.94;
function hscale(skel) { return skelScale(skel) * HEAD_SHRINK; }
function bp(skel, name) { return skel[name].pos; }

// Local x -> ax, y -> ay, z -> az. The bounding sphere is preserved by rotation.
function frameShape(base, origin, ax, ay, az) {
  return fn(function (x, y, z) {
    const px = x - origin[0], py = y - origin[1], pz = z - origin[2];
    const lx = px * ax[0] + py * ay[0] + pz * az[0];
    const ly = px * ax[1] + py * ay[1] + pz * az[1];
    const lz = px * ax[2] + py * ay[2] + pz * az[2];
    return base.dist(lx, ly, lz);
  }, origin, base.R);
}
function frameWithFront(axis, front) {
  const ay = vnorm(axis);
  let az = vsub(front, vscale(ay, vdot(front, ay)));
  if (vlen(az) < 1e-7) {
    const ref = Math.abs(ay[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    az = vsub(ref, vscale(ay, vdot(ref, ay)));
  }
  az = vnorm(az);
  const ax = vnorm(vcross(ay, az));
  return { ax, ay, az };
}
function frameZ(axis) {
  const az = vnorm(axis);
  const ref = Math.abs(az[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const ax = vnorm(vcross(ref, az));
  const ay = vnorm(vcross(az, ax));
  return { ax, ay, az };
}
function axisEllipsoid(center, axis, front, rx, ry, rz) {
  const f = frameWithFront(axis, front);
  return frameShape(ellipsoid(rx, ry, rz), center, f.ax, f.ay, f.az);
}

// Bounded smooth union. Every input has a finite centre/radius, including fn().
function unionShape(shapes, k) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    if (!s) continue;
    const bb = s.bb || (s.c && Number.isFinite(s.R)
      ? [s.c[0] - s.R, s.c[1] - s.R, s.c[2] - s.R, s.c[0] + s.R, s.c[1] + s.R, s.c[2] + s.R]
      : null);
    if (!bb) continue;
    if (bb[0] < mnx) mnx = bb[0]; if (bb[1] < mny) mny = bb[1]; if (bb[2] < mnz) mnz = bb[2];
    if (bb[3] > mxx) mxx = bb[3]; if (bb[4] > mxy) mxy = bb[4]; if (bb[5] > mxz) mxz = bb[5];
  }
  if (!Number.isFinite(mnx)) { mnx = mny = mnz = -1; mxx = mxy = mxz = 1; }
  const c = [(mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2];
  let R = 0;
  for (let i = 0; i < 8; i++) {
    const x = (i & 1) ? mxx : mnx, y = (i & 2) ? mxy : mny, z = (i & 4) ? mxz : mnz;
    const d = Math.hypot(x - c[0], y - c[1], z - c[2]);
    if (d > R) R = d;
  }
  return fn(function (x, y, z) {
    let d = Infinity;
    for (let i = 0; i < shapes.length; i++) {
      if (shapes[i]) d = smin(d, shapes[i].dist(x, y, z), k);
    }
    return d;
  }, c, R);
}

// A closed, slightly irregular rolled edge. One tube op, not a ring of ops.
function ringOnAxis(center, axis, radius, tubeRadius, s, irregular = 0, squash = 1) {
  const ref = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const ax = vnorm(vcross(axis, ref));
  const az = vnorm(vcross(ax, axis));
  const n = 28;
  const pts = new Array(n + 1);
  const rs = new Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    const ca = Math.cos(a), sa = Math.sin(a);
    const r = radius * (1 + irregular * (0.55 * Math.sin(a * 3 + 0.4) + 0.45 * Math.sin(a * 5 - 0.7)));
    pts[i] = [center[0] + ax[0] * ca * r + az[0] * sa * r * squash,
              center[1] + ax[1] * ca * r + az[1] * sa * r * squash,
              center[2] + ax[2] * ca * r + az[2] * sa * r * squash];
    rs[i] = tubeRadius * (1 + irregular * 0.35 * Math.sin(a * 4 + 0.2));
  }
  return tube(pts, rs, Math.min(0.002 * s, tubeRadius * 0.4));
}

// ---------------------------------------------------------------------------
// 1. ANATOMICAL VOLUMES
// These are the shared source of truth for skin and for garmentCore(). Adding
// ease + 12 mm to these same volumes is what prevents cloth/skin interpenetration.
function anatomyShapes(skel, o) {
  o = o || {};
  const build = o.build || {};
  const M = clamp(build.muscle === undefined ? 0.5 : build.muscle, 0, 1);
  const F = clamp(build.fat === undefined ? 0.3 : build.fat, 0, 1);
  const G = clamp(build.gaunt === undefined ? 0 : build.gaunt, 0, 1);
  const female = o.sex === 'f';
  const s = skelScale(skel);
  const out = [];
  const add = (shape, zone, bone, k) => out.push({ shape, zone, bone, k: k === undefined ? 0.026 : k });

  const Hp = bp(skel, 'hips'), Sp = bp(skel, 'spine'), Ch = bp(skel, 'chest');
  const Nk = bp(skel, 'neck'), Hd = bp(skel, 'head');
  const shoulderHalf = Math.abs(skel.upperArmL.pos[0] - skel.upperArmR.pos[0]) * 0.5;
  const ribX = shoulderHalf * (0.84 + 0.07 * M + 0.07 * F - 0.07 * G);
  const ribY = Math.max(0.12 * s, (Nk[1] - Ch[1]) * 0.78) * (1 + 0.025 * M);
  const ribZ = 0.105 * s * (1 + 0.07 * M + 0.10 * F - 0.10 * G);

  // Ribcage, waist, shoulder girdle. The front is deliberately flatter than a
  // sphere: pectorals are added below as shallow planes, not balloons.
  add(ellipsoid(ribX, ribY, ribZ).at(Ch[0], Ch[1] + 0.045 * s, Ch[2] + 0.005 * s), 'torso', 'chest', 0.040);
  add(ellipsoid(ribX * 0.94, 0.12 * s, ribZ * 0.96).at(Ch[0], Ch[1] - 0.06 * s, Ch[2] + 0.005 * s), 'torso', 'spine', 0.035);
  const sgY = Ch[1] + (Nk[1] - Ch[1]) * 0.70;
  const sgR = 0.070 * s * (1 + 0.12 * M + 0.12 * F);
  add(cone([-shoulderHalf * 0.72, sgY, Ch[2] - 0.005 * s], [shoulderHalf * 0.72, sgY, Ch[2] - 0.005 * s], sgR, sgR), 'torso', 'chest', 0.030);
  for (const sgn of [1, -1]) {
    const pecX = shoulderHalf * 0.40;
    const pecY = Ch[1] + (Nk[1] - Ch[1]) * 0.34;
    const pecZ = Ch[2] + ribZ * 0.79;
    add(ellipsoid(shoulderHalf * 0.43, 0.052 * s, 0.027 * s).rot(0.10, 0, sgn * 0.10)
      .at(sgn * pecX, pecY, pecZ), 'torso', 'chest', 0.024);
    if (female) {
      // A single shallow chest plane per side, mostly hidden by clothing.
      add(ellipsoid(shoulderHalf * 0.42, 0.064 * s, 0.032 * s)
        .at(sgn * pecX, pecY - 0.018 * s, pecZ + 0.006 * s), 'torso', 'chest', 0.038);
    }
  }
  add(ellipsoid(ribX * 0.89 * (1 + 0.05 * F - 0.09 * G), 0.17 * s, ribZ * 0.94 * (1 + 0.05 * F - 0.10 * G))
    .at(Sp[0], Sp[1] + 0.02 * s, Sp[2] + 0.005 * s), 'torso', 'spine', 0.036);
  add(ellipsoid(shoulderHalf * 0.90, 0.12 * s, ribZ * 1.08).at(Hp[0], Hp[1] + 0.005 * s, Hp[2] - 0.005 * s), 'pelvis', 'hips', 0.036);
  for (const sgn of [1, -1]) {
    add(ellipsoid(0.083 * s, 0.088 * s, 0.073 * s).at(sgn * shoulderHalf * 0.40, Hp[1] - 0.052 * s, Hp[2] - ribZ * 0.56), 'pelvis', 'hips', 0.030);
    add(cone([sgn * ribX * 0.80, Ch[1] + 0.10 * s, Ch[2] - ribZ * 0.34],
      [sgn * ribX * 0.58, Sp[1] + 0.04 * s, Sp[2] - ribZ * 0.34], 0.050 * s, 0.035 * s), 'torso', 'chest', 0.028);
    add(ellipsoid(0.050 * s, 0.070 * s, 0.020 * s).rot(0, 0, sgn * 0.30)
      .at(sgn * ribX * 0.45, Ch[1] + 0.10 * s, Ch[2] - ribZ * 0.72), 'torso', 'chest', 0.020);
    // Trapezius: a sloped sheet from the neck root out to the shoulder, blended
    // into both so the neck never reads as a cylinder stuck into a ball.
    add(cone([sgn * shoulderHalf * 0.76, Nk[1] - 0.035 * s, Nk[2] - 0.010 * s],
      [sgn * shoulderHalf * 0.16, Nk[1] + 0.045 * s, Nk[2] - 0.015 * s], 0.046 * s, 0.056 * s), 'torso', 'chest', 0.032);
    add(ellipsoid(0.078 * s, 0.046 * s, 0.056 * s).rot(0, 0, sgn * 0.34)
      .at(sgn * shoulderHalf * 0.46, Nk[1] - 0.004 * s, Nk[2] - 0.030 * s), 'torso', 'chest', 0.032);
    add(capsule([sgn * 0.020 * s, Nk[1] - 0.050 * s, Nk[2] + 0.080 * s],
      [sgn * shoulderHalf * 0.80, Nk[1] - 0.060 * s, Nk[2] + 0.020 * s], 0.011 * s * (1 + 0.25 * G)), 'torso', 'chest', 0.014);
  }

  // Neck: thicker, and its base is swallowed by the trapezius above.
  add(cone([Nk[0], Nk[1] - 0.030 * s, Nk[2] - 0.005 * s],
    [Hd[0], Hd[1] + 0.015 * s, Hd[2] - 0.004 * s], 0.071 * s * (1 + 0.08 * M + 0.08 * F), 0.063 * s), 'neck', 'neck', 0.032);

  for (const side of ['L', 'R']) {
    const sgn = sideSign(side);
    const zone = 'arm' + side, boneU = 'upperArm' + side, boneF = 'forearm' + side;
    const ua = bp(skel, 'upperArm' + side), fa = bp(skel, 'forearm' + side), ha = bp(skel, 'hand' + side);
    const upperLen = dist3(ua, fa), foreLen = dist3(fa, ha);
    const rU = clamp(upperLen * 0.215, 0.046 * s, 0.070 * s) * (1 + 0.10 * M + 0.08 * F);
    const rF = clamp(foreLen * 0.175, 0.036 * s, 0.053 * s) * (1 + 0.08 * M);
    const rW = clamp(foreLen * 0.105, 0.027 * s, 0.036 * s);
    // Deltoid flows into the upper arm: a sloped cone from the shoulder girdle
    // into a large deltoid mass, then a continuous upper-arm cone. No ball.
    add(cone([sgn * shoulderHalf * 0.60, sgY - 0.010 * s, Ch[2] - 0.005 * s], ua, 0.062 * s, 0.060 * s), zone, boneU, 0.032);
    add(ellipsoid(0.070 * s, 0.086 * s, 0.070 * s).at(ua[0] + sgn * 0.010 * s, ua[1] - 0.020 * s, ua[2] + 0.006 * s), zone, boneU, 0.032);
    add(cone(vlerp(ua, fa, -0.10), fa, rU * 1.02, rU * 0.78), zone, boneU, 0.030);
    const b0 = vlerp(ua, fa, 0.16), b1 = vlerp(ua, fa, 0.66);
    add(cone([b0[0], b0[1], b0[2] + 0.018 * s], [b1[0], b1[1], b1[2] + 0.018 * s], rU * 0.56, rU * 0.62), zone, boneU, 0.020);
    add(cone([b0[0], b0[1], b0[2] - 0.022 * s], [b1[0], b1[1], b1[2] - 0.020 * s], rU * 0.64, rU * 0.52), zone, boneU, 0.020);
    // Elbow is at least 80% of either neighbouring radius.
    const elbowR = Math.max(rU * 0.82, rF * 0.98, 0.028 * s);
    add(axisEllipsoid(fa, vsub(ha, fa), [0, 0, 1], elbowR, elbowR * 1.08, elbowR * 0.96), zone, boneF, 0.018);
    add(cone(fa, ha, rF, rW * 0.92), zone, boneF, 0.024);
    const wr = vlerp(fa, ha, 0.88);
    add(axisEllipsoid(wr, vsub(ha, fa), [0, 0, 1], rW * 1.08, rW * 1.20, rW), zone, boneF, 0.014);
  }

  for (const side of ['L', 'R']) {
    const sgn = sideSign(side);
    const zone = 'leg' + side;
    const th = bp(skel, 'thigh' + side), sh = bp(skel, 'shin' + side), ft = bp(skel, 'foot' + side);
    const thighLen = dist3(th, sh), shinLen = dist3(sh, ft);
    const thighR = clamp(thighLen * 0.22, 0.074 * s, 0.106 * s) * (1 + 0.10 * M + 0.10 * F);
    const kneeR = Math.max(0.058 * s, Math.min(thighR, 0.053 * s) * 0.86);
    const shankR = Math.max(0.053 * s, kneeR * 0.90);
    const ankleR = Math.max(0.040 * s, shankR * 0.76);
    add(cone(th, sh, thighR, kneeR * 0.98), zone, 'thigh' + side, 0.030);
    const q0 = vlerp(th, sh, 0.52), q1 = vlerp(th, sh, 0.90);
    add(cone([q0[0], q0[1], q0[2] + 0.026 * s], [q1[0], q1[1], q1[2] + 0.020 * s], thighR * 0.45, thighR * 0.36), zone, 'thigh' + side, 0.020);
    add(cone([q0[0], q0[1], q0[2] - 0.028 * s], [q1[0], q1[1], q1[2] - 0.024 * s], thighR * 0.48, thighR * 0.34), zone, 'thigh' + side, 0.020);

    // Knee block: 58 -> 52 mm radii about shin.pos, then a continuous shank.
    add(cone([sh[0], sh[1] + 0.045 * s, sh[2]], [sh[0], sh[1] - 0.045 * s, sh[2]], 0.058 * s, 0.052 * s), zone, 'shin' + side, 0.020);
    add(cone(sh, ft, shankR, 0.034 * s), zone, 'shin' + side, 0.024);

    const shinDir = vnorm(vsub(ft, sh));
    const front = vnorm(vsub([0, 0, 1], vscale(shinDir, shinDir[2])));
    const back = vscale(front, -1);
    // Two gastrocnemius heads HIGH on the shin (28% knee->ankle), not at 55%.
    const calfC = vlerp(sh, ft, 0.28);
    for (const head of [-1, 1]) {
      const c = vadd(vadd(calfC, [head * 0.018 * s, 0, 0]), vscale(back, 0.026 * s));
      add(axisEllipsoid(c, shinDir, front, 0.030 * s, shinLen * 0.30, 0.034 * s), zone, 'shin' + side, 0.022);
    }
    // Soleus tapers into the Achilles; the shank cone remains underneath it.
    add(cone(vadd(vlerp(sh, ft, 0.38), vscale(back, 0.012 * s)),
      vadd(vlerp(sh, ft, 0.82), vscale(back, 0.010 * s)), 0.034 * s, 0.018 * s), zone, 'shin' + side, 0.018);
    add(cone(vadd(vlerp(sh, ft, 0.78), vscale(back, 0.012 * s)),
      vadd(ft, vscale(back, 0.012 * s)), 0.016 * s, 0.011 * s), zone, 'shin' + side, 0.012);
    // Patella and patellar tendon.
    const patC = vadd(vadd(sh, vscale(front, 0.034 * s)), [0, 0.005 * s, 0]);
    add(axisEllipsoid(patC, vsub(sh, th), front, 0.025 * s, 0.028 * s, 0.018 * s), zone, 'shin' + side, 0.012);
    add(capsule(vadd(vadd(sh, vscale(front, 0.036 * s)), [0, -0.015 * s, 0]),
      vadd(vlerp(sh, ft, 0.18), vscale(front, 0.030 * s)), 0.007 * s), zone, 'shin' + side, 0.010);
    // Ankle block and malleoli: no pinched wrist/ankle transitions.
    add(axisEllipsoid(ft, shinDir, front, ankleR, ankleR * 1.10, ankleR * 1.04), zone, 'foot' + side, 0.016);
    for (const m of [-1, 1]) {
      add(sphere(0.018 * s).at(ft[0] + m * 0.024 * s, ft[1] + 0.010 * s, ft[2]), zone, 'foot' + side, 0.010);
    }
  }
  return out;
}

export function buildBody(part, o) {
  const skel = skelMapOf(o.skel);
  const s = skelScale(skel);
  const b = o.build || {};
  const M = clamp(b.muscle === undefined ? 0.5 : b.muscle, 0, 1);
  const F = clamp(b.fat === undefined ? 0.3 : b.fat, 0, 1);
  const G = clamp(b.gaunt === undefined ? 0 : b.gaunt, 0, 1);
  const seed = o.seed === undefined ? 1 : o.seed;
  const rng = rngFrom(seed);
  const col = o.color || [0.62, 0.46, 0.38];
  const mat = o.mat === undefined ? 0 : o.mat;
  const rough = o.rough === undefined ? 0.55 : o.rough;
  const parts = o.parts || {};
  const A = (shape, opt) => part.add(shape, Object.assign({ mat, color: col, rough, k: 0.026 }, opt));
  const items = anatomyShapes(skel, o);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (parts.torso === false && (it.zone === 'torso' || it.zone === 'pelvis' || it.zone === 'neck')) continue;
    if (parts.arms === false && it.zone.startsWith('arm')) continue;
    if (parts.legs === false && it.zone.startsWith('leg')) continue;
    if (parts.neck === false && it.zone === 'neck') continue;
    A(it.shape, { bone: it.bone, k: it.k });
  }

  const Hp = bp(skel, 'hips'), Sp = bp(skel, 'spine'), Ch = bp(skel, 'chest'), Nk = bp(skel, 'neck'), Hd = bp(skel, 'head');
  if (parts.torso !== false) {
    part.groove(capsule([0, Sp[1] - 0.06 * s, 0.095 * s], [0, Sp[1] + 0.10 * s, 0.095 * s], 0.004 * s),
      { width: 0.006 * s, depth: 0.004 * s, k: 0.004, mat: 1, color: [0.45, 0.32, 0.28], rough: 0.6, bone: 'spine' });
    if (M > 0.4) {
      for (let r = 0; r < 3; r++) {
        const yy = Sp[1] + (0.02 + r * 0.045) * s;
        for (const sgn of [1, -1]) {
          A(ellipsoid(0.032 * s, 0.026 * s, 0.016 * s).at(sgn * 0.035 * s, yy, 0.092 * s), { k: 0.016, bone: 'spine' });
        }
      }
    }
    if (G > 0.25) {
      const ga = (G - 0.25) / 0.75;
      for (let i = 0; i < 6; i++) {
        const t = i / 5;
        const yy = lerp(Ch[1] + 0.11 * s, Ch[1] - 0.09 * s, t);
        const rr = 0.15 * s * (0.95 - 0.15 * t);
        const pts = [[0.03 * s, yy, Ch[2] - 0.09 * s], [rr * 0.85, yy - 0.01 * s, Ch[2] - 0.05 * s],
          [rr, yy - 0.02 * s, Ch[2] + 0.02 * s], [0.06 * s, yy - 0.03 * s, Ch[2] + 0.09 * s]];
        const rad = 0.007 * s * (0.5 + ga);
        A(tube(pts, [rad, rad * 1.15, rad, rad * 0.7], 0.008), { k: 0.010, bone: 'chest', mirror: true });
      }
      for (let i = 0; i < 5; i++) {
        const yy = lerp(Hp[1] + 0.05 * s, Nk[1] - 0.05 * s, i / 4);
        A(sphere(0.012 * s * (0.6 + 0.6 * (G - 0.3) / 0.7)).at(0, yy, Ch[2] - 0.095 * s), { k: 0.008, bone: 'spine' });
      }
    }
  }
  if (parts.neck !== false) {
    for (const sgn of [1, -1]) {
      A(cone([sgn * 0.045 * s, Hd[1] - 0.025 * s, Hd[2] - 0.010 * s],
        [sgn * 0.015 * s, Nk[1] - 0.05 * s, Nk[2] + 0.08 * s], 0.012 * s, 0.008 * s), { k: 0.012, bone: 'neck' });
    }
  }
  if (parts.legs !== false) {
    for (const side of ['L', 'R']) {
      const sh = bp(skel, 'shin' + side), th = bp(skel, 'thigh' + side), ft = bp(skel, 'foot' + side);
      const front = [0, 0, 1];
      // Popliteal hollow is a shallow groove, never a black hole through the leg.
      part.groove(capsule([sh[0], sh[1] + 0.025 * s, sh[2] - 0.050 * s],
        [sh[0], sh[1] - 0.030 * s, sh[2] - 0.050 * s], 0.010 * s),
        { width: 0.022 * s, depth: 0.004 * s, k: 0.004, mat: 1, color: [0.40, 0.30, 0.27], rough: 0.65, bone: 'shin' + side });
      part.groove(capsule([ft[0] - 0.025 * s, ft[1] + 0.025 * s, ft[2] + 0.025 * s],
        [ft[0] + 0.025 * s, ft[1] + 0.025 * s, ft[2] + 0.025 * s], 0.003 * s),
        { width: 0.004 * s, depth: 0.002 * s, k: 0.002, mat: 1, color: [0.42, 0.32, 0.28], rough: 0.65, bone: 'foot' + side });
    }
  }
  part.displace(function (x, y, z) { return fbm3(x * 28, y * 28, z * 28, 3) * 0.0016; }, 0.0016);
}

// ---------------------------------------------------------------------------
// 2. GARMENTS
//
// garmentCore() builds the anatomical under-volume of a garment. It carries NO
// bone: the caller (clothLayer) adds it with automatic weights so the cloth
// follows the limbs. Belts / collars / chest pockets / badges are added by the
// caller with an explicit rigid bone and are not part of this core.
export function garmentCore(skel, opts) {
  opts = opts || {};
  skel = skelMapOf(skel);
  const kind = opts.kind || 'shirt';
  const s = skelScale(skel);
  const ease = (opts.ease === undefined ? 0.006 : opts.ease) + (opts.looseness === undefined ? 0 : opts.looseness * 0.25);
  // opts.pad overrides the ease so a caller can base the garment on the
  // anatomy volumes with a tiny clearance (coverBody shrinks the skin).
  const pad = (opts.pad === undefined ? (ease + 0.012) : opts.pad) * s;
  const sleeves = opts.sleeves === undefined ? 1 : opts.sleeves;
  const legs = opts.legs === undefined ? 1 : opts.legs;
  const items = anatomyShapes(skel, { build: opts.build, sex: opts.sex });
  const shapes = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let keep = false;
    if (kind === 'trousers') keep = it.zone === 'pelvis' || (legs > 0 && it.zone.startsWith('leg'));
    else if (kind === 'skirt') keep = it.zone === 'pelvis';
    else keep = it.zone === 'torso' || it.zone === 'pelvis' || (sleeves > 0 && it.zone.startsWith('arm'));
    if (!keep) continue;
    // Sleeves need real cloth volume: a jacket carries ~25 % more than the
    // anatomy, a shirt a little less. Legs get a modest extra ease.
    let pd = pad;
    if (it.zone.startsWith('arm')) pd = pad * (kind === 'jacket' ? 1.70 : kind === 'shirt' ? 1.35 : 1.15);
    else if (it.zone.startsWith('leg')) pd = pad * 1.20;
    shapes.push(it.shape.round(pd));
  }
  if (kind === 'skirt') {
    const Hp = bp(skel, 'hips'), Sp = bp(skel, 'spine');
    shapes.push(cone([0, Sp[1], 0], [0, Hp[1] - 0.25 * s, 0], 0.16 * s, 0.28 * s).stretch(1, 1, 0.86));
  }
  return unionShape(shapes, 0.035 * s);
}

// ---------------------------------------------------------------------------
// 7. COVER BODY
// Shrinks the skin surface inward by 22 mm wherever a garment covers it, so
// the body can never poke through the cloth.  The 30 mm transition sits under
// the garment edge.  Multiple garments union their masks, so calling this
// once per garment never double-shrinks the skin.
export function coverBody(part, o) {
  o = o || {};
  const skel = skelMapOf(o.skel);
  const kind = o.kind || 'jacket';
  const sleeves = o.sleeves === undefined ? 1 : o.sleeves;
  const legs = o.legs === undefined ? 1 : o.legs;
  const s = skelScale(skel);
  const Hp = bp(skel, 'hips'), Nk = bp(skel, 'neck');
  const neckY = Nk[1] - 0.05 * s;
  const hemY = o.hemY === undefined
    ? (kind === 'jacket' ? Hp[1] - 0.09 * s : kind === 'shirt' ? Hp[1] - 0.025 * s : Hp[1] - 0.02 * s)
    : o.hemY;
  const ease = 0.022 * s;
  const items = anatomyShapes(skel, { build: o.build, sex: o.sex });
  const torsoShapes = [], armShapes = { L: [], R: [] }, legShapes = { L: [], R: [] };
  for (let i = 0; i < items.length; i++) {
    const it = items[i], z = it.zone;
    if (kind === 'trousers' || kind === 'skirt') {
      if (z === 'pelvis') torsoShapes.push(it.shape.round(ease));
      else if (z.startsWith('leg')) legShapes[z.endsWith('L') ? 'L' : 'R'].push(it.shape.round(ease));
    } else {
      if (z === 'torso' || z === 'pelvis') torsoShapes.push(it.shape.round(ease));
      else if (z.startsWith('arm')) armShapes[z.endsWith('L') ? 'L' : 'R'].push(it.shape.round(ease));
    }
  }
  let torso = unionShape(torsoShapes, 0.02 * s);
  if (kind === 'jacket' || kind === 'shirt') {
    const cutTop = halfspace(0, 1, 0, neckY);
    const cutBot = halfspace(0, -1, 0, -hemY);
    const t0 = torso;
    torso = fn(function (x, y, z) {
      return smax(smax(t0.dist(x, y, z), cutTop.dist(x, y, z), 0.01), cutBot.dist(x, y, z), 0.01);
    }, t0.c, t0.R);
  } else if (kind === 'skirt') {
    const cutBot = halfspace(0, -1, 0, -hemY);
    const t0 = torso;
    torso = fn(function (x, y, z) {
      return smax(t0.dist(x, y, z), cutBot.dist(x, y, z), 0.01);
    }, t0.c, t0.R);
  }
  const regions = [torso];
  for (const side of ['L', 'R']) {
    const list = armShapes[side];
    if (!list.length) continue;
    let reg = unionShape(list, 0.02 * s);
    if (sleeves > 0) {
      const ua = bp(skel, 'upperArm' + side), fa = bp(skel, 'forearm' + side), ha = bp(skel, 'hand' + side);
      let end, dir;
      if (sleeves <= 0.5) { end = vlerp(ua, fa, sleeves * 2); dir = vnorm(vsub(fa, ua)); }
      else { end = vlerp(fa, ha, (sleeves - 0.5) * 2); dir = vnorm(vsub(ha, fa)); }
      const cut = halfspace(dir[0], dir[1], dir[2], vdot(end, dir));
      const r0 = reg;
      reg = fn(function (x, y, z) {
        return smax(r0.dist(x, y, z), cut.dist(x, y, z), 0.01);
      }, r0.c, r0.R);
    }
    regions.push(reg);
  }
  for (const side of ['L', 'R']) {
    const list = legShapes[side];
    if (!list.length) continue;
    let reg = unionShape(list, 0.02 * s);
    if (kind === 'skirt') {
      const cutBot = halfspace(0, -1, 0, -hemY);
      const r0 = reg;
      reg = fn(function (x, y, z) {
        return smax(r0.dist(x, y, z), cutBot.dist(x, y, z), 0.01);
      }, r0.c, r0.R);
    } else if (legs > 0) {
      const sh = bp(skel, 'shin' + side), ft = bp(skel, 'foot' + side);
      const end = vlerp(sh, ft, legs);
      const dir = vnorm(vsub(ft, sh));
      const cut = halfspace(dir[0], dir[1], dir[2], vdot(end, dir));
      const r0 = reg;
      reg = fn(function (x, y, z) {
        return smax(r0.dist(x, y, z), cut.dist(x, y, z), 0.01);
      }, r0.c, r0.R);
    }
    regions.push(reg);
  }
  const region = unionShape(regions, 0.02 * s);
  if (!part._coverRegions) {
    part._coverRegions = [];
    const shrink = 0.022 * s, edge = 0.015 * s;
    part.displace(function (x, y, z) {
      const regs = part._coverRegions;
      let m = 0;
      for (let i = 0; i < regs.length; i++) {
        const d = regs[i].dist(x, y, z);
        const mm = 1 - sstep(-edge, edge, d);
        if (mm > m) m = mm;
      }
      return shrink * m;
    }, shrink);
  }
  part._coverRegions.push(region);
}

function cutBeyond(part, end, dir, radius, s) {
  const f = frameZ(dir);
  const centre = vadd(end, vscale(dir, 0.125 * s));
  const cutter = frameShape(box(radius, radius, 0.25 * s, 0.002 * s), centre, f.ax, f.ay, f.az);
  part.sub(cutter, { k: 0.003 * s });
}
function coneY(x, y0, z, y1, r0, r1, squash) {
  const sh = cone([0, 0, 0], [0, y1 - y0, 0], r0, r1);
  return (squash === 1 ? sh : sh.stretch(1, 1, squash)).at(x, y0, z);
}

// clothLayer: the shared garment builder.
//
// The garment body is added with NO bone (automatic weights) so it crosses
// joints correctly. Only genuinely rigid trim — collar, belt, chest pockets,
// badges — is added by the caller with an explicit bone. Folds, seams and
// hems are part of the garment field and therefore inherit its weights.
export function clothLayer(part, o) {
  const skel = skelMapOf(o.skel);
  const s = skelScale(skel);
  const kind = o.kind || 'shirt';
  const mat = o.mat === undefined ? 21 : o.mat;
  const col = o.color || [0.3, 0.3, 0.32];
  const rough = o.rough === undefined ? 0.85 : o.rough;
  const seed = o.seed === undefined ? 1 : o.seed;
  const rng = rngFrom(seed);
  const sleeves = o.sleeves === undefined ? 1 : o.sleeves;
  const legs = o.legs === undefined ? 1 : o.legs;
  const Hp = bp(skel, 'hips'), Sp = bp(skel, 'spine'), Ch = bp(skel, 'chest'), Nk = bp(skel, 'neck');
  const shoulderHalf = Math.abs(skel.upperArmL.pos[0] - skel.upperArmR.pos[0]) * 0.5;
  const isJacket = kind === 'jacket';
  const chestHalf = (isJacket ? 0.19 : 0.175) * s;
  const waistHalf = (isJacket ? 0.165 : 0.150) * s;
  const hemHalf = (o.hemHalf === undefined ? (isJacket ? 0.20 : 0.175) : o.hemHalf) * s;
  const depthF = 0.70;
  const hemY = Hp[1] - (isJacket ? 0.09 : 0.025) * s;
  const waistY = Hp[1] + 0.02 * s;
  const chestY = Ch[1] + 0.02 * s;
  const neckY = Nk[1] - 0.02 * s;
  const shoulderY = Ch[1] + (Nk[1] - Ch[1]) * 0.55;
  const shapes = [];
  const addShape = (sh) => { if (sh) shapes.push(sh); };
  const Rd = (o.sleeveR ? o.sleeveR[0] : (isJacket ? 0.068 : 0.058)) * s;
  const Re = (o.sleeveR ? o.sleeveR[1] : (isJacket ? 0.060 : 0.050)) * s;
  const Rw = (o.sleeveR ? o.sleeveR[2] : (isJacket ? 0.047 : 0.040)) * s;
  const Rt = (o.legR ? o.legR[0] : 0.095) * s;
  const Rk = (o.legR ? o.legR[1] : 0.078) * s;
  const Rc = (o.legR ? o.legR[2] : 0.068) * s;

  if (kind === 'shirt' || kind === 'jacket') {
    // Torso: narrow waist, straight hem, sloped shoulders. The arm meets the
    // torso at the armpit with a small blend only, so there is a real crease.
    addShape(coneY(0, hemY, 0, waistY, hemHalf, waistHalf, depthF));
    addShape(coneY(0, waistY, 0, chestY, waistHalf, chestHalf, depthF));
    addShape(ellipsoid(chestHalf * 0.98, 0.11 * s, chestHalf * depthF * 0.98).at(0, chestY, 0));
    for (const sgn of [1, -1]) {
      addShape(cone([0, neckY - 0.01 * s, 0], [sgn * shoulderHalf * 0.92, shoulderY, 0], 0.055 * s, 0.045 * s));
    }
    if (sleeves > 0) {
      for (const side of ['L', 'R']) {
        const sgn = side === 'L' ? 1 : -1;
        const ua = bp(skel, 'upperArm' + side), fa = bp(skel, 'forearm' + side), ha = bp(skel, 'hand' + side);
        const ua0 = vlerp(ua, fa, -0.12);
        const girdle = [sgn * shoulderHalf * 0.55, shoulderY, 0];
        addShape(cone(girdle, ua, Rd * 0.92, Rd));
        if (sleeves <= 0.5) {
          const end = vlerp(ua, fa, sleeves * 2);
          addShape(cone(ua0, end, Rd, lerp(Rd, Re, sleeves * 2)));
        } else {
          addShape(cone(ua0, fa, Rd, Re));
          const end = vlerp(fa, ha, (sleeves - 0.5) * 2);
          addShape(cone(fa, end, Re, lerp(Re, Rw, (sleeves - 0.5) * 2)));
        }
        addShape(ellipsoid(Rd * 0.95, Rd * 0.85, Rd * 0.95).at(ua[0], ua[1] - 0.01 * s, ua[2]));
      }
    }
  } else if (kind === 'trousers') {
    addShape(ellipsoid(0.155 * s, 0.125 * s, 0.115 * s).at(Hp[0], Hp[1] - 0.01 * s, Hp[2]));
    for (const side of ['L', 'R']) {
      const th = bp(skel, 'thigh' + side), sh = bp(skel, 'shin' + side), ft = bp(skel, 'foot' + side);
      const end = vlerp(sh, ft, legs);
      addShape(cone(th, sh, Rt, Rk));
      if (legs > 0) addShape(cone(sh, end, Rk, Rc));
    }
  } else if (kind === 'skirt') {
    // One skirt from the waist to the hem; vertical folds come from folds().
    const yTop = Hp[1] + 0.02 * s;
    const yBot = (o.hemY === undefined ? (bp(skel, 'shinL')[1] - 0.04 * s) : o.hemY);
    addShape(cone([0, yTop, Hp[2]], [0, yBot, Hp[2]], 0.17 * s, 0.26 * s).stretch(1, 1, 0.85));
  }

  // Base the garment on the anatomy volumes (deltoid, trapezius, glutes) so
  // there is always >= 8 mm clearance over the shrunken body.  A tiny ease
  // keeps the authored silhouette; coverBody() shrinks the skin underneath.
  const cover = garmentCore(skel, { kind, build: o.build, sex: o.sex, ease: 0.0, looseness: 0.0, sleeves, legs, pad: 0.001 });
  if (cover) shapes.push(cover);
  const garment = unionShape(shapes, 0.018 * s);
  // NO bone: automatic weights so the garment follows the limbs.
  part.add(garment, { k: 0.008 * s, mat, color: col, rough });

  const edgeR = (o.edge === undefined ? 0.005 : o.edge) * s;
  const edgeCol = [col[0] * 0.92, col[1] * 0.92, col[2] * 0.92];
  if (kind === 'shirt' || kind === 'jacket') {
    const neckR = 0.072 * s;
    const necklineY = Nk[1] - 0.035 * s;
    part.sub(cyl(0.18 * s, neckR, 0.002 * s).at(Nk[0], necklineY + 0.18 * s, Nk[2]), { k: 0.003 * s });
    part.add(ringOnAxis([Nk[0], necklineY, Nk[2]], [0, 1, 0], neckR + 0.002 * s, edgeR, s, 0.08),
      { k: 0.003 * s, mat, color: edgeCol, rough, bone: 'neck' });

    part.sub(box(0.60 * s, 0.25 * s, 0.60 * s).at(0, hemY - 0.25 * s, 0), { k: 0.003 * s });
    part.add(ringOnAxis([0, hemY, Hp[2]], [0, 1, 0], hemHalf, edgeR, s, 0.10, depthF),
      { k: 0.003 * s, mat, color: edgeCol, rough, bone: 'hips' });
    if (o.openFront) {
      // Narrow V opening with folded lapels, not a rectangle cut out of the chest.
      const vTop = Nk[1] - 0.06 * s, vBot = Hp[1] + 0.10 * s;
      part.sub(cone([0, vTop, 0.16 * s], [0, vBot, 0.16 * s], 0.030 * s, 0.004 * s), { k: 0.003 * s });
      for (const sgn of [1, -1]) {
        part.add(box(0.018 * s, 0.070 * s, 0.008 * s, 0.004 * s).rot(0.15, sgn * 0.35, sgn * 0.18)
          .at(sgn * 0.045 * s, (vTop + vBot) * 0.5, 0.150 * s),
          { k: 0.004, mat, color: edgeCol, rough, bone: 'chest' });
      }
    }
    if (o.torn > 0) {
      for (let i = 0; i < 4; i++) {
        const a = rng() * TAU;
        part.sub(ellipsoid(0.018 * s, 0.025 * s, 0.015 * s).at(Math.cos(a) * hemHalf, hemY + rng() * 0.025 * s, Math.sin(a) * hemHalf * 0.85), { k: 0.004 * s });
      }
    }
  } else if (kind === 'skirt') {
    const yBot = (o.hemY === undefined ? (bp(skel, 'shinL')[1] - 0.04 * s) : o.hemY);
    part.sub(box(0.60 * s, 0.25 * s, 0.60 * s).at(0, yBot - 0.25 * s, 0), { k: 0.003 * s });
    part.add(ringOnAxis([0, yBot, Hp[2]], [0, 1, 0], 0.26 * s, edgeR, s, 0.10, 0.85),
      { k: 0.003 * s, mat, color: edgeCol, rough, bone: 'hips' });
    if (o.torn > 0) {
      for (let i = 0; i < 6; i++) {
        const a = rng() * TAU;
        part.sub(ellipsoid(0.018 * s, 0.025 * s, 0.015 * s).at(Math.cos(a) * 0.25 * s, yBot + rng() * 0.025 * s, Math.sin(a) * 0.25 * s * 0.85), { k: 0.004 * s });
      }
    }
  }

  // Clean cuffs: a flat cut, no floating rings at the wrist.
  if ((kind === 'shirt' || kind === 'jacket') && sleeves > 0) {
    for (const side of ['L', 'R']) {
      const ua = bp(skel, 'upperArm' + side), fa = bp(skel, 'forearm' + side), ha = bp(skel, 'hand' + side);
      let end, dir;
      if (sleeves <= 0.5) {
        end = vlerp(ua, fa, sleeves * 2);
        dir = vnorm(vsub(fa, ua));
      } else {
        end = vlerp(fa, ha, (sleeves - 0.5) * 2);
        dir = vnorm(vsub(ha, fa));
      }
      cutBeyond(part, end, dir, 0.130 * s, s);
    }
  }
  if (kind === 'trousers' && legs > 0) {
    for (const side of ['L', 'R']) {
      const sh = bp(skel, 'shin' + side), ft = bp(skel, 'foot' + side);
      const end = vlerp(sh, ft, legs);
      const dir = vnorm(vsub(ft, sh));
      cutBeyond(part, end, dir, 0.120 * s, s);
    }
  }
}

// Cloth folds: a few warped, oriented ridge fields in each limb's own frame.
//
// Every compression centre is evaluated in (along, around) coordinates of the
// limb: t = distance along the bone axis, ang = angle around it. The phase is
//   freq * (t + diag * r * sin(ang + twist)) + helix * ang + warp
// so crests run diagonally from the outside of the joint to the inside instead
// of forming horizontal tyres. A Gaussian window confines them to ~6 cm around
// the joint, an optional inner-side mask keeps them on the antecubital /
// popliteal side, and a shared low-frequency gate opens large SMOOTH areas
// between fold patches. Crests are sharp (pow 9), valleys wide (pow 2).
export function folds(o) {
  o = o || {};
  const seed = o.seed === undefined ? 1 : o.seed;
  const wrap = [];
  const centres = o.compression || o.centres || [];
  for (let i = 0; i < centres.length; i++) {
    const c = centres[i];
    const ax = vnorm(c.axis);
    const ref = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = vnorm(vcross(ax, ref));
    const v = vnorm(vcross(ax, u));
    const spacing = c.spacing === undefined ? 0.05 : c.spacing;
    wrap.push({
      p: c.pos, ax, u, v,
      r: c.r === undefined ? 0.06 : c.r,
      amp: c.amp === undefined ? 0.009 : c.amp,
      freq: TAU / spacing,
      width: Math.max(0.09, c.width === undefined ? 0.09 : c.width),
      span: c.span === undefined ? 0.06 : c.span,
      diag: c.diag === undefined ? 0.55 : c.diag,
      helix: c.helix === undefined ? 0.9 : c.helix,
      twist: c.twist || 0,
      phase: c.phase === undefined ? (seed * 0.73 + i * 1.37) : c.phase,
      inner: c.inner || null,
      gateAmt: c.gate === undefined ? 0.85 : c.gate,
      jitter: c.jitter === undefined ? 1.1 : c.jitter,
      sharp: c.sharp === undefined ? 9 : c.sharp,
    });
  }
  const hang = [];
  const hs = o.hang || [];
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    const ax = vnorm(h.axis);
    const ref = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = vnorm(vcross(ax, ref));
    const v = vnorm(vcross(ax, u));
    hang.push({
      p: h.pos, ax, u, v,
      r: h.r === undefined ? 0.15 : h.r,
      amp: h.amp === undefined ? 0.008 : h.amp,
      n: h.n === undefined ? 8 : h.n,
      span: h.span === undefined ? 0.25 : h.span,
      width: Math.max(0.09, h.width === undefined ? 0.09 : h.width),
      phase: h.phase === undefined ? i * 1.1 : h.phase,
      diag: h.diag === undefined ? 0.25 : h.diag,
    });
  }
  const tension = [];
  const ts = o.tension || [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const ab = vsub(t.b, t.a);
    tension.push({
      a: t.a, ab, l2: vdot(ab, ab) || 1,
      amp: (t.amp === undefined ? 0.006 : t.amp * 1.7),
      width: t.width === undefined ? 0.018 : t.width,
    });
  }
  const drape = [];
  const ds = o.drape || [];
  for (let i = 0; i < ds.length; i++) {
    const d = ds[i];
    const ax = vnorm(d.axis);
    const ref = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = vnorm(vcross(ax, ref));
    const v = vnorm(vcross(ax, u));
    drape.push({
      p: d.pos, ax, u, v,
      r: d.r === undefined ? 0.10 : d.r,
      amp: d.amp === undefined ? 0.006 : d.amp,
      n: d.n === undefined ? 4 : d.n,
      freq: d.freq === undefined ? TAU / 0.07 : d.freq,
      span: d.span === undefined ? 0.20 : d.span,
      width: Math.max(0.09, d.width === undefined ? 0.09 : d.width),
      phase: d.phase === undefined ? i * 1.3 : d.phase,
      diag: d.diag === undefined ? 0.5 : d.diag,
      twist: d.twist || 0,
    });
  }
  const dn = o.drapeNoise || {};
  const drapeAmp = dn.amp === undefined ? 0.0018 : dn.amp;
  const drapeFreq = dn.freq === undefined ? 4 : dn.freq;
  const gseed = seed * 0.37;
  return function (x, y, z) {
    let disp = drapeAmp * fbm3(x * drapeFreq, y * drapeFreq, z * drapeFreq, 3);
    // One shared gate: where the slow noise is low the whole garment is smooth.
    const gn = noise3(x * 2.1 + gseed, y * 2.1, z * 2.1);
    let gate = clamp((gn - 0.02) * 3.2, 0, 1);
    gate = 0.35 + 0.65 * gate;
    if (gate > 0.001) {
      for (let i = 0; i < wrap.length; i++) {
        const c = wrap[i];
        const px = x - c.p[0], py = y - c.p[1], pz = z - c.p[2];
        const t = px * c.ax[0] + py * c.ax[1] + pz * c.ax[2];
        const fall = Math.exp(-(t * t) / (c.span * c.span));
        if (fall < 0.01) continue;
        const rx = px - c.ax[0] * t, ry = py - c.ax[1] * t, rz = pz - c.ax[2] * t;
        const r = Math.sqrt(rx * rx + ry * ry + rz * rz);
        if (r < 1e-5) continue;
        const rf = Math.exp(-Math.pow((r - c.r) / c.width, 2));
        if (rf < 0.02) continue;
        let am = 1;
        if (c.inner) {
          const d = (rx * c.inner[0] + ry * c.inner[1] + rz * c.inner[2]) / r;
          am = sstep(-0.15, 0.75, d);
          if (am < 0.01) continue;
        }
        const ang = Math.atan2(rx * c.u[0] + ry * c.u[1] + rz * c.u[2],
          rx * c.v[0] + ry * c.v[1] + rz * c.v[2]);
        const warp = 0.55 * Math.sin(ang * 2 + t * 4 + c.phase) + 0.35 * noise3(x * 9 + c.phase, y * 9, z * 9);
        const ph = c.freq * (t + c.diag * r * Math.sin(ang + c.twist)) + c.helix * ang + warp + c.phase
          + c.jitter * noise3(t * 14, ang * 0.7, c.phase);
        const crest = Math.pow(0.5 + 0.5 * Math.cos(ph), c.sharp);
        const valley = Math.pow(0.5 + 0.5 * Math.cos(ph + 0.9), 2);
        disp += c.amp * fall * rf * am * gate * (crest - 0.30 * valley);
      }
      for (let i = 0; i < hang.length; i++) {
        const h = hang[i];
        const px = x - h.p[0], py = y - h.p[1], pz = z - h.p[2];
        const t = px * h.ax[0] + py * h.ax[1] + pz * h.ax[2];
        const fall = Math.exp(-(t * t) / (h.span * h.span));
        if (fall < 0.01) continue;
        const rx = px - h.ax[0] * t, ry = py - h.ax[1] * t, rz = pz - h.ax[2] * t;
        const r = Math.sqrt(rx * rx + ry * ry + rz * rz);
        if (r < 1e-5) continue;
        const rf = Math.exp(-Math.pow((r - h.r) / h.width, 2));
        if (rf < 0.02) continue;
        const ang = Math.atan2(rx * h.u[0] + ry * h.u[1] + rz * h.u[2],
          rx * h.v[0] + ry * h.v[1] + rz * h.v[2]);
        const warp = 0.6 * Math.sin(t * 3 + h.phase) + 0.4 * noise3(x * 7 + h.phase, y * 7, z * 7);
        const ph = h.n * ang + h.diag * t * 10 + warp + h.phase;
        const crest = Math.pow(0.5 + 0.5 * Math.cos(ph), 7);
        const valley = Math.pow(0.5 + 0.5 * Math.cos(ph + 0.8), 2);
        disp += h.amp * fall * rf * gate * (crest - 0.30 * valley);
      }
      for (let i = 0; i < drape.length; i++) {
        const d = drape[i];
        const px = x - d.p[0], py = y - d.p[1], pz = z - d.p[2];
        const t = px * d.ax[0] + py * d.ax[1] + pz * d.ax[2];
        const fall = Math.exp(-(t * t) / (d.span * d.span));
        if (fall < 0.01) continue;
        const rx = px - d.ax[0] * t, ry = py - d.ax[1] * t, rz = pz - d.ax[2] * t;
        const r = Math.sqrt(rx * rx + ry * ry + rz * rz);
        if (r < 1e-5) continue;
        const rf = Math.exp(-Math.pow((r - d.r) / d.width, 2));
        if (rf < 0.02) continue;
        const ang = Math.atan2(rx * d.u[0] + ry * d.u[1] + rz * d.u[2],
          rx * d.v[0] + ry * d.v[1] + rz * d.v[2]);
        const warp = 0.55 * Math.sin(ang * 2 + t * 4 + d.phase) + 0.35 * noise3(x * 9 + d.phase, y * 9, z * 9);
        const ph = d.n * ang + d.freq * t + d.diag * r * Math.sin(ang + d.twist) + warp + d.phase;
        const crest = Math.pow(0.5 + 0.5 * Math.cos(ph), 3);
        const valley = Math.pow(0.5 + 0.5 * Math.cos(ph + 0.8), 2);
        disp += d.amp * fall * rf * gate * (crest - 0.30 * valley);
      }
    }
    for (let i = 0; i < tension.length; i++) {
      const t = tension[i];
      const px = x - t.a[0], py = y - t.a[1], pz = z - t.a[2];
      let h = (px * t.ab[0] + py * t.ab[1] + pz * t.ab[2]) / t.l2;
      h = h < 0 ? 0 : h > 1 ? 1 : h;
      const dx = px - t.ab[0] * h, dy = py - t.ab[1] * h, dz = pz - t.ab[2] * h;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const ridge = Math.exp(-Math.pow(d / t.width, 2));
      const valley = Math.exp(-Math.pow((d - t.width * 1.8) / (t.width * 0.8), 2));
      const g2 = clamp(noise3(x * 3.1 + i, y * 3.1, z * 3.1) * 3, 0, 1);
      disp += t.amp * g2 * (ridge - 0.30 * valley);
    }
    return disp;
  };
}

export function standardFolds(skel, which) {
  skel = skelMapOf(skel);
  const s = skelScale(skel);
  const compression = [];
  const tension = [];
  const hang = [];
  const add = (pos, axis, r, amp, spacing, width, twist, extra) => compression.push(Object.assign({
    pos, axis, r, amp: amp * 1.3, spacing, width: Math.max(0.09, width), twist: twist || 0, span: 0.06,
  }, extra || {}));
  const w = which || 'all';
  if (w === 'sleeves' || w === 'all') {
    for (const side of ['L', 'R']) {
      const sgn = sideSign(side);
      const ua = bp(skel, 'upperArm' + side), fa = bp(skel, 'forearm' + side), ha = bp(skel, 'hand' + side);
      // Inner elbow: tight zig-zag compression only within ~5 cm, on the
      // antecubital side, dragged diagonally from outside to inside.
      add(fa, vsub(ha, fa), 0.052 * s, 0.007 * s, 0.045, 0.050 * s, 0.35,
        { span: 0.055, inner: vnorm([-sgn * 0.5, 0, 0.85]), diag: 0.70, helix: 1.10 });
      add(vlerp(fa, ha, 0.82), vsub(ha, fa), 0.035 * s, 0.0045 * s, 0.035, 0.035 * s, 0.20,
        { span: 0.040, inner: vnorm([-sgn * 0.4, 0, 0.90]), diag: 0.60 });
      add(ua, vsub(fa, ua), 0.060 * s, 0.004 * s, 0.055, 0.055 * s, 0.15,
        { span: 0.070, diag: 0.50, helix: 0.80 });
      tension.push({ a: ua, b: [0, bp(skel, 'chest')[1] + 0.02 * s, bp(skel, 'chest')[2] + 0.10 * s], amp: 0.0035 * s, width: 0.020 * s });
      tension.push({ a: bp(skel, 'upperArm' + (side === 'L' ? 'R' : 'L')), b: [0, bp(skel, 'chest')[1] - 0.03 * s, bp(skel, 'chest')[2] + 0.10 * s], amp: 0.0030 * s, width: 0.018 * s });
    }
  }
  if (w === 'trousers' || w === 'all') {
    for (const side of ['L', 'R']) {
      const sgn = sideSign(side);
      const th = bp(skel, 'thigh' + side), sh = bp(skel, 'shin' + side), ft = bp(skel, 'foot' + side);
      // Behind the knee: popliteal side only.
      add(sh, vsub(th, sh), 0.064 * s, 0.008 * s, 0.050, 0.055 * s, 0.45,
        { span: 0.060, inner: [0, 0, -1], diag: 0.70, helix: 1.20 });
      // Above the boot / cuff.
      add(ft, vsub(ft, sh), 0.050 * s, 0.006 * s, 0.040, 0.040 * s, 0.30,
        { span: 0.050, inner: [0, 0, 1], diag: 0.55 });
      add(vlerp(th, sh, 0.88), vsub(sh, th), 0.060 * s, 0.005 * s, 0.050, 0.050 * s, 0.25,
        { span: 0.060, diag: 0.45 });
      tension.push({ a: [bp(skel, 'hips')[0] + sgn * 0.04 * s, bp(skel, 'hips')[1] - 0.03 * s, bp(skel, 'hips')[2] + 0.06 * s],
        b: [sh[0] + sgn * 0.055 * s, sh[1] + 0.02 * s, sh[2] + 0.04 * s], amp: 0.0035 * s, width: 0.020 * s });
      // Crotch -> hip tension line.
      tension.push({ a: [sgn * 0.03 * s, bp(skel, 'hips')[1] - 0.02 * s, bp(skel, 'hips')[2] + 0.06 * s],
        b: [sgn * 0.10 * s, bp(skel, 'hips')[1] + 0.06 * s, bp(skel, 'hips')[2] + 0.02 * s], amp: 0.0030 * s, width: 0.018 * s });
      // Long vertical-ish hanging folds down the thigh.
      hang.push({ pos: vlerp(th, sh, 0.5), axis: vsub(sh, th), r: 0.10 * s, n: 5, amp: 0.008 * s,
        span: 0.22, width: 0.09, phase: side === 'L' ? 0.7 : 2.4, diag: 0.20 });
    }
    add(bp(skel, 'hips'), [0, 1, 0], 0.16 * s, 0.006 * s, 0.060, 0.065 * s, 0.20, { span: 0.070 });
  }
  if (w === 'torso' || w === 'all') {
    add(bp(skel, 'spine'), [0, 1, 0], 0.145 * s, 0.0055 * s, 0.060, 0.060 * s, 0.25, { span: 0.080 });
    add(bp(skel, 'chest'), [0, 1, 0], 0.160 * s, 0.0035 * s, 0.065, 0.065 * s, 0.15, { span: 0.080 });
    tension.push({ a: bp(skel, 'upperArmL'), b: [0, bp(skel, 'chest')[1] - 0.06 * s, bp(skel, 'chest')[2] + 0.11 * s], amp: 0.003 * s, width: 0.018 * s });
    // Long hanging folds on the shirt front and back (vertical-ish, not rings).
    hang.push({ pos: [0, 1.20, 0.02], axis: [0, 1, 0], r: 0.16 * s, n: 9, amp: 0.008 * s,
      span: 0.30, width: 0.09, phase: 0.3, diag: 0.18 });
    hang.push({ pos: [0, 1.20, -0.02], axis: [0, 1, 0], r: 0.16 * s, n: 7, amp: 0.008 * s,
      span: 0.28, width: 0.09, phase: 2.1, diag: 0.18 });
  }
  // Broad diagonal drape folds: 3-5 per limb and per torso side.
  const drape = [];
  const addDrape = (pos, axis, r, n, freq, span, amp, diag, twist, phase) =>
    drape.push({ pos, axis, r, n, freq, span, amp, diag, twist, phase });
  for (const side of ['L', 'R']) {
    const ua = bp(skel, 'upperArm' + side), fa = bp(skel, 'forearm' + side), ha = bp(skel, 'hand' + side);
    const th = bp(skel, 'thigh' + side), sh = bp(skel, 'shin' + side), ft = bp(skel, 'foot' + side);
    const ph = side === 'L' ? 0.7 : 2.4;
    addDrape(vlerp(ua, fa, 0.5), vsub(fa, ua), 0.060 * s, 3, TAU / 0.07, 0.16, 0.006 * s, 0.5, 0.3, ph);
    addDrape(vlerp(fa, ha, 0.5), vsub(ha, fa), 0.045 * s, 3, TAU / 0.06, 0.14, 0.006 * s, 0.5, 0.3, ph + 0.4);
    addDrape(vlerp(th, sh, 0.5), vsub(sh, th), 0.100 * s, 4, TAU / 0.08, 0.24, 0.006 * s, 0.4, 0.2, ph + 0.8);
    addDrape(vlerp(sh, ft, 0.5), vsub(ft, sh), 0.070 * s, 3, TAU / 0.07, 0.20, 0.006 * s, 0.4, 0.2, ph + 1.2);
  }
  addDrape([0.15 * s, 1.20, 0.02], [0, 1, 0], 0.15 * s, 3, TAU / 0.08, 0.30, 0.006 * s, 0.4, 0.2, 0.3);
  addDrape([-0.15 * s, 1.20, -0.02], [0, 1, 0], 0.15 * s, 3, TAU / 0.08, 0.30, 0.006 * s, 0.4, 0.2, 2.1);
  return { compression, centres: compression, tension, hang, drape, drapeNoise: { amp: 0.0018 * s, freq: 4 }, seed: 1 };
}

// ---------------------------------------------------------------------------
// 3. HEAD, EYES, TEETH, HAIR
// Eye centre: 12 mm ball set 4 mm deeper than the old bulge.
function eyeCentre(skel, side) {
  const s = hscale(skel), Hd = bp(skel, 'head'), sgn = sideSign(side);
  return [Hd[0] + sgn * 0.0315 * s, Hd[1] + 0.109 * s, Hd[2] + 0.0735 * s];
}
// Thin soft lid that follows the ball: a 13.6 mm shell, 1.2 mm thick, cut by a
// 27 x 10 mm almond. The upper lid drops 1.8 mm so it covers the top of the iris.
function lidShape(E, s, side, upper) {
  const sgn = sideSign(side);
  const R = 0.0136 * s, t = 0.0012 * s;
  const halfW = 0.0135 * s, openHalf = 0.0050 * s;
  return fn(function (x, y, z) {
    const dx = x - E[0], dy = y - E[1], dz = z - E[2];
    const rr = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const shell = Math.abs(rr - R) - t * 0.5;
    const q = Math.abs(dx) / halfW;
    const arch = Math.sqrt(Math.max(0, 1 - q * q));
    const drop = upper ? 0.0018 * s : 0;
    const edge = openHalf * arch - drop + sgn * 0.10 * dx + 0.10 * dz;
    const region = upper ? -(dy - edge) : (dy - edge);
    return smax(shell, region, 0.0006 * s);
  }, E, R + 0.004 * s);
}
function buildEye(part, skel, side, o) {
  const s = hscale(skel), E = eyeCentre(skel, side), sgn = sideSign(side);
  const skin = o.skin || [0.62, 0.46, 0.38];
  const eyeR = 0.012 * s;
  // Sclera is grey-pink, never pure white.
  part.add(sphere(eyeR).at(E[0], E[1], E[2]), { k: 0.0008 * s, mat: 0, color: [0.80, 0.76, 0.74], rough: 0.08, bone: 'head' });
  part.add(lidShape(E, s, side, true), { k: 0.0005 * s, mat: 0, color: skin, rough: 0.50, bone: 'head' });
  part.add(lidShape(E, s, side, false), { k: 0.0005 * s, mat: 0, color: skin, rough: 0.50, bone: 'head' });
  // Tear duct at the inner canthus.
  const innerX = E[0] - sgn * 0.0125 * s;
  part.add(ellipsoid(0.0035 * s, 0.0025 * s, 0.0030 * s).at(innerX, E[1] - 0.001 * s, E[2] + 0.006 * s),
    { k: 0.001 * s, mat: 0, color: [0.62, 0.42, 0.40], rough: 0.50, bone: 'head' });
  // Soft lower bag.
  part.add(ellipsoid(0.014 * s, 0.005 * s, 0.008 * s).at(E[0], E[1] - 0.012 * s, E[2] + 0.002 * s),
    { k: 0.003 * s, mat: 0, color: skin, rough: 0.55, bone: 'head' });
}
function makeEyePaint(skel, o) {
  const s = hscale(skel), Z = clamp(o.zombie === undefined ? 0 : o.zombie, 0, 1);
  const eyeColor = o.eyeColor || [0.35, 0.28, 0.20];
  const EL = eyeCentre(skel, 'L'), ER = eyeCentre(skel, 'R');
  const iris = Z > 0.3 ? [0.55, 0.62, 0.64] : eyeColor;
  return function (x, y, z, v) {
    if (v == null || v.mat !== 0) return;
    for (let i = 0; i < 2; i++) {
      const E = i === 0 ? EL : ER;
      const dx = x - E[0], dy = y - E[1], dz = z - E[2];
      const rr = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const eyeR = 0.012 * s;
      if (dz < 0.001 * s || Math.abs(rr - eyeR) > eyeR * 0.20) continue;
      const theta = Math.atan2(Math.hypot(dx, dy), Math.max(0.000001, dz));
      const phi = Math.atan2(dy, dx);
      // Upper-lid shadow on the ball.
      const shade = dy > 0.001 * s ? 0.12 : 0;
      if (theta < 0.13) {
        // Pupil ~3 mm, painted on the ball facing forward.
        const p = Z > 0.3 ? 0.075 : 0.020;
        v.r = p; v.g = p; v.b = p;
      } else if (theta < 0.46) {
        // Iris 11 mm with a dark limbal ring.
        const radial = 0.86 + 0.14 * Math.sin(phi * 18 + noise3(x * 700, y * 700, z * 700) * 4);
        const limbal = clamp((theta - 0.39) / 0.07, 0, 1) * 0.55;
        v.r = lerp(iris[0] * radial, 0.08, limbal);
        v.g = lerp(iris[1] * radial, 0.10, limbal);
        v.b = lerp(iris[2] * radial, 0.11, limbal);
      } else {
        // Grey-pink sclera with a few fine veins toward the corners.
        const corner = clamp((Math.abs(dx) / (eyeR * 0.95) - 0.40) / 0.60, 0, 1);
        const vein = Math.pow(Math.max(0, ridge3(x * 850, y * 850, z * 850, 2) - 0.52), 1.4) * corner;
        const sr = Z > 0.3 ? 0.64 : 0.80, sg = Z > 0.3 ? 0.59 : 0.76, sb = Z > 0.3 ? 0.46 : 0.74;
        v.r = lerp(sr, 0.48, clamp(vein * 2.2 + (Z > 0.3 ? corner * 0.25 : 0), 0, 1));
        v.g = lerp(sg, 0.12, clamp(vein * 2.0, 0, 1));
        v.b = lerp(sb, 0.10, clamp(vein * 2.0, 0, 1));
      }
      v.r = lerp(v.r, 0.0, shade); v.g = lerp(v.g, 0.0, shade); v.b = lerp(v.b, 0.0, shade);
      v.rough = 0.08;
      return;
    }
  };
}

// Arc-length sampled parabola: 48 mm wide, 42 mm deep at s=1.
function dentalArch(count, width, depth) {
  const n = 240;
  const pts = new Array(n + 1);
  const cum = new Array(n + 1);
  cum[0] = 0;
  for (let i = 0; i <= n; i++) {
    const t = lerp(-1, 1, i / n);
    pts[i] = [t * width * 0.5, -depth * t * t];
    if (i > 0) cum[i] = cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  const total = cum[n];
  const out = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const target = (i + 0.5) / count * total;
    while (j < n - 1 && cum[j + 1] < target) j++;
    const f = (target - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    const x = lerp(pts[j][0], pts[j + 1][0], f), z = lerp(pts[j][1], pts[j + 1][1], f);
    const tx = pts[j + 1][0] - pts[j][0], tz = pts[j + 1][1] - pts[j][1];
    const tl = Math.hypot(tx, tz) || 1;
    out.push({ x, z, tx: tx / tl, tz: tz / tl, step: total / count });
  }
  return out;
}
function taperedTooth(w, h, d, taper) {
  const r = Math.min(w, h, d) * 0.16;
  return fn(function (x, y, z) {
    const t = clamp(y / h + 0.5, 0, 1);
    const q = lerp(1, taper, t);
    const qx = Math.abs(x) - w * 0.5 * q;
    const qy = Math.abs(y) - h * 0.5;
    const qz = Math.abs(z) - d * 0.5 * q;
    const mx = Math.max(qx, 0), my = Math.max(qy, 0), mz = Math.max(qz, 0);
    return Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(qx, qy, qz), 0) - r;
  }, [0, 0, 0], Math.hypot(w, h, d));
}
export function buildTeeth(part, o) {
  const skel = skelMapOf(o.skel);
  const s = hscale(skel), Hd = bp(skel, 'head');
  const Z = clamp(o.zombie === undefined ? 0 : o.zombie, 0, 1);
  const jawOpen = o.jawOpen === undefined ? 0 : o.jawOpen;
  const rng = rngFrom(o.seed === undefined ? 77 : o.seed);
  const toothCol = [0.72, 0.68, 0.55];
  const gumCol = [0.38, 0.075, 0.075];
  const upperY = Hd[1] + 0.055 * s;
  const lowerY = Hd[1] + 0.032 * s - jawOpen;
  const frontZ = Hd[2] + 0.103 * s;
  const arches = [
    { count: 14, width: 0.048 * s, depth: 0.042 * s, y: upperY, z: frontZ, upper: true, bone: 'head' },
    { count: 12, width: 0.044 * s, depth: 0.038 * s, y: lowerY, z: frontZ - 0.002 * s, upper: false, bone: 'jaw' },
  ];
  for (let a = 0; a < arches.length; a++) {
    const arch = arches[a];
    const samples = dentalArch(arch.count, arch.width, arch.depth);
    const gumPts = [];
    for (let i = 0; i < samples.length; i++) gumPts.push([Hd[0] + samples[i].x, arch.y, arch.z + samples[i].z]);
    part.add(tube(gumPts, 0.0042 * s, 0.0010 * s), { k: 0.0008 * s, mat: 2, color: gumCol, rough: 0.58, bone: arch.bone });
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      if (Z > 0.2 && rng() < 0.12) continue; // missing teeth
      let h = (0.008 + rng() * 0.002) * s;
      let broken = false;
      if (Z > 0.2 && rng() < 0.16) { h *= 0.52; broken = true; }
      const w = clamp(p.step * (0.82 + rng() * 0.10), 0.0055 * s, 0.0090 * s);
      const d = (0.0055 + rng() * 0.0010) * s;
      const x = Hd[0] + p.x;
      const z = arch.z + p.z;
      const y = arch.upper ? arch.y - h * 0.5 : arch.y + h * 0.5;
      const yaw = Math.atan2(-p.tz, p.tx);
      const shape = taperedTooth(w, h, d, 0.78 + rng() * 0.16)
        .rot((rng() - 0.5) * 0.10, yaw, (rng() - 0.5) * 0.12)
        .at(x, y, z);
      part.add(shape, { k: 0.0006 * s, mat: 16, color: broken ? [0.48, 0.43, 0.32] : toothCol, rough: 0.32, bone: arch.bone });
    }
  }
  part.paint(function (x, y, z, v) {
    if (v == null || v.mat !== 16) return;
    const du = Math.abs(y - upperY), dl = Math.abs(y - lowerY);
    const stain = Math.exp(-Math.pow(Math.min(du, dl) / (0.0045 * s), 2));
    const n = fbm3(x * 160, y * 160, z * 160, 2) * 0.5 + 0.5;
    const t = clamp(stain * 0.75 + n * 0.12, 0, 1);
    v.r = lerp(v.r, 0.48, t); v.g = lerp(v.g, 0.40, t); v.b = lerp(v.b, 0.27, t);
    v.rough = lerp(v.rough === undefined ? 0.32 : v.rough, 0.48, stain * 0.5);
  });
}

// Hair: a real volume 12-25 mm above the scalp with a clear hairline edge,
// built of 60-120 overlapping tapered clumps that follow a flow direction.
// Styles: short, messy, long, pony, bald. Long hair falls as thick connected
// sheets over the ears and down the neck to the shoulders, never free strands.
function hairClumpShape(skel, o) {
  const s = hscale(skel), Hd = bp(skel, 'head');
  const style = (o.hair && o.hair.style) || 'short';
  const Z = clamp(o.zombie === undefined ? 0 : o.zombie, 0, 1);
  const rng = rngFrom((o.seed === undefined ? 1 : o.seed) + 991);
  const segs = [];
  let maxR = 0;
  const addSeg = (a, b, r0, r1) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    segs.push({ ax: a[0], ay: a[1], az: a[2], dx, dy, dz, l2: dx * dx + dy * dy + dz * dz || 1e-9, r0, r1 });
    if (r0 > maxR) maxR = r0; if (r1 > maxR) maxR = r1;
  };
  const cranC = [Hd[0], Hd[1] + 0.130 * s, Hd[2] - 0.008 * s];
  const rx = 0.077 * s, ry = 0.093 * s, rz = 0.097 * s;
  const count = style === 'long' ? 110 : style === 'pony' ? 90 : style === 'messy' ? 100 : 80;
  const gather = style === 'pony' ? [Hd[0], Hd[1] + 0.10 * s, Hd[2] - 0.10 * s] : null;
  for (let i = 0; i < count; i++) {
    if (Z > 0.3 && rng() < 0.18) continue; // thinning and missing patches
    const a = rng() * TAU;
    const el = lerp(0.10, 1.30, rng());
    const ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(el), se = Math.sin(el);
    const dir = [ca * ce, se, sa * ce];
    // Hairline: no clumps on the face below the forehead.
    if (dir[2] > 0.55 && dir[1] < 0.55 && rng() < 0.7) continue;
    const root = [cranC[0] + dir[0] * rx * 0.9, cranC[1] + dir[1] * ry * 0.9, cranC[2] + dir[2] * rz * 0.9];
    let flow;
    if (style === 'long') flow = [dir[0] * 0.6, -0.9, dir[2] * 0.6 - 0.2];
    else if (style === 'pony') flow = [gather[0] - root[0], gather[1] - root[1], gather[2] - root[2]];
    else {
      flow = [dir[0] * 0.8, -0.25 - rng() * 0.3, dir[2] * 0.8];
      if (style === 'messy') flow = [flow[0] + (rng() - 0.5) * 0.8, flow[1] + (rng() - 0.5) * 0.6, flow[2] + (rng() - 0.5) * 0.8];
    }
    flow = vnorm(flow);
    const len = style === 'long' ? lerp(0.10, 0.22, rng()) : style === 'pony' ? lerp(0.06, 0.12, rng()) : lerp(0.035, 0.085, rng());
    const r0 = (style === 'long' ? 0.009 : style === 'messy' ? 0.007 : 0.006) * s * (0.8 + rng() * 0.5);
    const r1 = r0 * 0.55, r2 = r0 * 0.22;
    const lift = (0.012 + rng() * 0.013) * s;
    const p0 = [root[0] + flow[0] * lift * 0.3, root[1] + flow[1] * lift * 0.3 + lift * 0.4, root[2] + flow[2] * lift * 0.3];
    const p1 = [p0[0] + flow[0] * len * 0.5, p0[1] + flow[1] * len * 0.5, p0[2] + flow[2] * len * 0.5];
    const p2 = [p0[0] + flow[0] * len, p0[1] + flow[1] * len, p0[2] + flow[2] * len];
    if (style === 'long') {
      // Keep the sheet against the head and shoulders.
      const side = Math.sign(p2[0] - Hd[0]) || 1;
      p2[0] = Hd[0] + side * lerp(0.07, 0.10, rng()) * s;
      p2[1] = Math.max(p2[1], Hd[1] - 0.16 * s);
      p2[2] = Hd[2] - lerp(0.02, 0.07, rng()) * s;
      p1[0] = lerp(p1[0], p2[0], 0.4); p1[2] = lerp(p1[2], p2[2], 0.4);
    }
    addSeg(p0, p1, r0, r1);
    addSeg(p1, p2, r1, r2);
  }
  // Pony tail: a gathered bundle, not loose strands.
  if (style === 'pony' && gather) {
    const tie = [gather[0], gather[1] - 0.01 * s, gather[2] - 0.01 * s];
    const end = [gather[0] + (rng() - 0.5) * 0.02 * s, gather[1] - 0.16 * s, gather[2] - 0.06 * s];
    for (let i = 0; i < 10; i++) {
      const off = [(rng() - 0.5) * 0.02 * s, (rng() - 0.5) * 0.02 * s, (rng() - 0.5) * 0.02 * s];
      addSeg([tie[0] + off[0], tie[1] + off[1], tie[2] + off[2]],
        [end[0] + off[0] * 2, end[1] + off[1], end[2] + off[2]], 0.010 * s, 0.004 * s);
    }
  }
  // Long back sheet: thick connected clumps down the back of the head/neck.
  if (style === 'long') {
    for (let i = 0; i < 16; i++) {
      const x = Hd[0] + lerp(-0.085, 0.085, i / 15) * s;
      const top = [x, Hd[1] + 0.10 * s, Hd[2] - 0.075 * s];
      const mid = [x, Hd[1] - 0.02 * s, Hd[2] - 0.095 * s];
      const bot = [x, Hd[1] - 0.15 * s, Hd[2] - 0.075 * s];
      addSeg(top, mid, 0.012 * s, 0.010 * s);
      addSeg(mid, bot, 0.010 * s, 0.006 * s);
    }
  }
  let R = 0.20 * s;
  for (let i = 0; i < segs.length; i++) {
    const c = segs[i];
    const d = Math.hypot(c.ax - Hd[0], c.ay - (Hd[1] + 0.08 * s), c.az - Hd[2]) + Math.hypot(c.dx, c.dy, c.dz) + maxR;
    if (d > R) R = d;
  }
  return fn(function (x, y, z) {
    let d = Infinity;
    for (let i = 0; i < segs.length; i++) {
      const c = segs[i];
      const px = x - c.ax, py = y - c.ay, pz = z - c.az;
      const h = clamp((px * c.dx + py * c.dy + pz * c.dz) / c.l2, 0, 1);
      const qx = px - c.dx * h, qy = py - c.dy * h, qz = pz - c.dz * h;
      const dd = Math.sqrt(qx * qx + qy * qy + qz * qz) - lerp(c.r0, c.r1, h);
      d = smin(d, dd, 0.003 * s);
    }
    return d;
  }, [Hd[0], Hd[1] + 0.08 * s, Hd[2]], R);
}
function buildHair(part, skel, o) {
  const hair = o.hair;
  if (!hair || hair.style === 'bald') return;
  const s = hscale(skel), Hd = bp(skel, 'head');
  const Z = clamp(o.zombie === undefined ? 0 : o.zombie, 0, 1);
  const style = hair.style;
  const hc = hair.color || [0.08, 0.06, 0.05];
  const rng = rngFrom((o.seed === undefined ? 1 : o.seed) + 313);
  const cran = ellipsoid(0.077 * s, 0.093 * s, 0.097 * s).at(Hd[0], Hd[1] + 0.130 * s, Hd[2] - 0.008 * s);
  const skullOf = { distAt(x, y, z) { return cran.dist(x, y, z); }, computeBounds() { return cran.bb; } };
  // Scalp region expanded 12-25 mm, cut by a hairline plane at the forehead.
  const scalpRegion = fn(function (x, y, z) {
    const lx = (x - Hd[0]) / s, ly = (y - Hd[1]) / s, lz = (z - Hd[2]) / s;
    const ex = lx / 0.092, ey = (ly - 0.125) / 0.112, ez = (lz + 0.005) / 0.115;
    const ds = (Math.sqrt(ex * ex + ey * ey + ez * ez) - 1) * 0.09;
    const face = (0.45 * (ly - 0.10) + (lz - 0.075)) / 1.096;
    const top = 0.16 - ly;
    return smax(ds, Math.min(face, top), 0.012);
  }, [Hd[0], Hd[1] + 0.13 * s, Hd[2]], 0.20 * s);
  let hairRegion = scalpRegion;
  if (style === 'long') {
    const back = ellipsoid(0.095 * s, 0.16 * s, 0.05 * s).at(Hd[0], Hd[1] - 0.02 * s, Hd[2] - 0.075 * s);
    hairRegion = fn(function (x, y, z) { return smin(scalpRegion.dist(x, y, z), back.dist(x, y, z), 0.02); },
      [Hd[0], Hd[1] + 0.02 * s, Hd[2] - 0.04 * s], 0.24 * s);
  } else if (style === 'pony') {
    const g = ellipsoid(0.04 * s, 0.05 * s, 0.05 * s).at(Hd[0], Hd[1] + 0.10 * s, Hd[2] - 0.10 * s);
    hairRegion = fn(function (x, y, z) { return smin(scalpRegion.dist(x, y, z), g.dist(x, y, z), 0.015); },
      [Hd[0], Hd[1] + 0.10 * s, Hd[2] - 0.05 * s], 0.22 * s);
  }
  const bias = function (x, y, z) {
    let b = 0.0035 * noise3(x * 60, y * 60, z * 60) + 0.0018 * noise3(x * 140, y * 140, z * 140);
    if (style === 'patchy' || Z > 0.3) b -= Math.max(0, noise3(x * 30, y * 30, z * 30) - 0.10) * 0.030;
    return b;
  };
  const thick = (style === 'buzz' ? 0.004 : style === 'long' ? 0.014 : 0.010) * s;
  part.wrap(hairRegion, { of: skullOf, bias, thick, off: 0.004 * s, k: 0.005, mat: 15, color: hc, rough: 0.62, bone: 'head' });
  part.add(hairClumpShape(skel, o), { k: 0.004 * s, mat: 15, color: hc, rough: 0.62, bone: 'head' });
  // Deep grooves along the flow, cut into the volume (never sub-cell).
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + 0.2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const pts = [[Hd[0] + ca * 0.015 * s, Hd[1] + 0.185 * s, Hd[2] + sa * 0.015 * s],
      [Hd[0] + ca * 0.055 * s, Hd[1] + 0.145 * s, Hd[2] + sa * 0.055 * s - 0.010 * s],
      [Hd[0] + ca * 0.080 * s, Hd[1] + 0.090 * s, Hd[2] + sa * 0.080 * s - 0.020 * s]];
    part.groove(tube(pts, 0.0025 * s, 0.002), { width: 0.0030 * s, depth: 0.0020 * s, k: 0.001, mat: 15, color: [hc[0] * 0.55, hc[1] * 0.55, hc[2] * 0.55], rough: 0.7, bone: 'head' });
  }
  if (Z > 0.3) {
    for (let i = 0; i < 6; i++) {
      const a = rng() * TAU, r = (0.025 + rng() * 0.045) * s;
      part.add(ellipsoid(0.006 * s, 0.003 * s, 0.008 * s).at(Hd[0] + Math.cos(a) * r, Hd[1] + (0.16 + rng() * 0.035) * s, Hd[2] + Math.sin(a) * r - 0.01 * s),
        { k: 0.002 * s, mat: 1, color: [0.25, 0.12, 0.10], rough: 0.85, bone: 'head' });
    }
  }
  // Darker roots, strand highlights, grey streaks.
  part.paint(function (x, y, z, v) {
    if (v == null || v.mat !== 15) return;
    const d = cran.dist(x, y, z);
    const root = clamp(1 - d / (0.030 * s), 0, 1);
    const n = fbm3(x * 90, y * 90, z * 90, 3) * 0.5 + 0.5;
    const t = 0.20 + n * 0.35;
    v.r = lerp(v.r, hc[0] * 1.8 + 0.03, t);
    v.g = lerp(v.g, hc[1] * 1.8 + 0.025, t);
    v.b = lerp(v.b, hc[2] * 1.8 + 0.020, t);
    v.r = lerp(v.r, hc[0] * 0.35, root * 0.6);
    v.g = lerp(v.g, hc[1] * 0.35, root * 0.6);
    v.b = lerp(v.b, hc[2] * 0.35, root * 0.6);
  });
}

function addFaceLines(part, skel, o) {
  const s = hscale(skel), Hd = bp(skel, 'head');
  const Z = clamp(o.zombie === undefined ? 0 : o.zombie, 0, 1);
  const G = clamp(o.gaunt === undefined ? 0 : o.gaunt, 0, 1);
  const skin = o.skin || [0.62, 0.46, 0.38];
  const lineCol = [skin[0] * 0.70, skin[1] * 0.70, skin[2] * 0.70];
  const L = (x, y, z) => [Hd[0] + x * s, Hd[1] + y * s, Hd[2] + z * s];
  const Gr = (shape, opt) => part.groove(shape, Object.assign({ k: 0.001 * s, width: 0.0012 * s, depth: 0.0012 * s, mat: 1, color: lineCol, rough: 0.65, bone: 'head' }, opt));
  for (const sgn of [1, -1]) {
    const asym = Z > 0.3 ? sgn * 0.0025 * s : 0;
    // Nasolabial fold and marionette line.
    Gr(tube([L(sgn * 0.018, 0.075, 0.105), L(sgn * 0.026, 0.060, 0.103), L(sgn * 0.030, 0.045 + asym / s, 0.095)], 0.0012 * s, 0.001), {});
    Gr(tube([L(sgn * 0.026, 0.040, 0.096), L(sgn * 0.030, 0.025 + asym / s, 0.085)], 0.0010 * s, 0.001), {});
    // Under-eye bag and crow's feet.
    const E = eyeCentre(skel, sgn > 0 ? 'L' : 'R');
    part.add(ellipsoid(0.014 * s, 0.005 * s, 0.008 * s).at(E[0], E[1] - 0.012 * s, E[2] + 0.002 * s),
      { k: 0.003 * s, mat: 0, color: skin, rough: 0.55, bone: 'head' });
    for (let i = 0; i < 3; i++) {
      const yy = 0.109 + (i - 1) * 0.006;
      Gr(capsule(L(sgn * 0.047, yy, 0.075), L(sgn * (0.060 + i * 0.002), yy + (i - 1) * 0.004, 0.065), 0.0008 * s), { width: 0.0010 * s, depth: 0.0010 * s });
    }
    // Cheek hollow below the zygoma, stronger when gaunt.
    if (G > 0.2 || Z > 0.3) {
      part.sub(ellipsoid(0.018 * s, 0.025 * s, 0.012 * s).at(...L(sgn * 0.047, 0.060, 0.055)), { k: 0.006 * s, mat: 1, color: [0.40, 0.30, 0.28], rough: 0.7, bone: 'head' });
    }
  }
  for (let i = 0; i < 3; i++) {
    const yy = 0.145 + i * 0.012;
    Gr(tube([L(-0.040, yy, 0.083), L(0, yy + 0.002, 0.090), L(0.040, yy, 0.083)], 0.0008 * s, 0.0008), { width: 0.0010 * s, depth: 0.0010 * s });
  }
  Gr(capsule(L(-0.018, 0.015, 0.090), L(0.018, 0.015, 0.090), 0.0010 * s), { width: 0.0015 * s, depth: 0.0012 * s });
  // Philtrum columns and vermilion border are geometry, not a painted dot.
  for (const sgn of [1, -1]) {
    part.add(capsule(L(sgn * 0.004, 0.062, 0.100), L(sgn * 0.005, 0.052, 0.104), 0.0025 * s), { k: 0.001 * s, mat: 0, color: skin, rough: 0.5, bone: 'head' });
  }
}

export function buildHead(part, o) {
  const skel = skelMapOf(o.skel);
  const s = hscale(skel);
  const Hd = bp(skel, 'head');
  const J = bp(skel, 'jaw'), Jt = skel.jaw.tail;
  const female = (o.sex || 'm') === 'f';
  const G = clamp(o.gaunt === undefined ? 0 : o.gaunt, 0, 1);
  const Z = clamp(o.zombie === undefined ? 0 : o.zombie, 0, 1);
  const jawOpen = o.jawOpen === undefined ? 0 : o.jawOpen;
  const seed = o.seed === undefined ? 1 : o.seed;
  const rng = rngFrom(seed);
  const skin = o.skin || (female ? [0.68, 0.52, 0.44] : [0.62, 0.46, 0.38]);
  const detail = o.teethPart || part;
  const A = (shape, opt) => part.add(shape, Object.assign({ mat: 0, color: skin, rough: 0.5, k: 0.02 }, opt));
  const S = (shape, opt) => part.sub(shape, Object.assign({ k: 0.006 }, opt));
  const Gr = (shape, opt) => part.groove(shape, Object.assign({ k: 0.003, width: 0.003 * s, depth: 0.002 * s }, opt));
  const L = (x, y, z) => [Hd[0] + x * s, Hd[1] + y * s, Hd[2] + z * s];

  const cranC = L(0, 0.130, -0.008);
  const cranShape = ellipsoid(0.077 * s, 0.093 * s, 0.097 * s).at(cranC[0], cranC[1], cranC[2]);
  A(cranShape, { k: 0.030, bone: 'head' });
  A(ellipsoid(0.065 * s, 0.045 * s, 0.060 * s).at(...L(0, 0.150, 0.030)), { k: 0.030, bone: 'head' });
  A(ellipsoid(0.070 * s, 0.080 * s, 0.070 * s).at(...L(0, 0.115, -0.045)), { k: 0.030, bone: 'head' });
  A(ellipsoid(0.050 * s, 0.050 * s, 0.040 * s).at(...L(0, 0.030, -0.050)), { k: 0.030, bone: 'neck' });
  if (G > 0.2 || Z > 0.2) {
    for (const sgn of [1, -1]) {
      S(ellipsoid(0.018 * s, 0.028 * s, 0.025 * s).at(...L(sgn * 0.062, 0.105, 0.020)), { k: 0.008, mat: 1, color: [0.40, 0.30, 0.28], rough: 0.7, bone: 'head' });
      A(ellipsoid(0.014 * s, 0.023 * s, 0.020 * s).at(...L(sgn * 0.058, 0.105, 0.014)), { k: 0.006, mat: 1, color: [0.43, 0.33, 0.30], rough: 0.7, bone: 'head' });
    }
  }
  const browR = (female ? 0.007 : 0.010) * s;
  A(cone(L(-0.05, 0.123, 0.085), L(0.05, 0.123, 0.085), browR, browR), { k: 0.014, bone: 'head' });
  for (const sgn of [1, -1]) {
    A(ellipsoid(0.020 * s, 0.011 * s, 0.011 * s).at(...L(sgn * 0.032, 0.128, 0.088)), { k: 0.010, bone: 'head' });
    const E = eyeCentre(skel, sgn > 0 ? 'L' : 'R');
    // Socket cut, with a flesh/skin backing behind it. The eyeball is added later.
    S(ellipsoid(0.019 * s, 0.017 * s, 0.014 * s).at(E[0], E[1], E[2] + 0.010 * s), { k: 0.006, mat: 1, color: [0.35, 0.28, 0.26], rough: 0.7, bone: 'head' });
    A(ellipsoid(0.016 * s, 0.014 * s, 0.008 * s).at(E[0], E[1], E[2] - 0.006 * s), { k: 0.004, mat: Z > 0.3 ? 2 : 1, color: Z > 0.3 ? [0.28, 0.07, 0.07] : [0.40, 0.30, 0.27], rough: 0.65, bone: 'head' });
  }
  if (Z > 0.3) A(ellipsoid(0.018 * s, 0.014 * s, 0.011 * s).at(...L(0.040, 0.132, 0.085)), { k: 0.008, bone: 'head' });

  // Nose bridge with a bone/cartilage step, alae and two real nostrils.
  if (!o.noNose) {
    const nr = female ? 0.85 : 1.0;
    A(cone(L(0, 0.122, 0.078), L(0, 0.073, 0.117), 0.007 * s * nr, 0.0125 * s * nr), { k: 0.010, bone: 'head' });
    A(ellipsoid(0.009 * s * nr, 0.018 * s * nr, 0.010 * s * nr).at(...L(0, 0.103, 0.094)), { k: 0.008, bone: 'head' });
    A(sphere(0.012 * s * nr).at(...L(0, 0.073, 0.117)), { k: 0.009, bone: 'head' });
    for (const sgn of [1, -1]) {
      A(ellipsoid(0.010 * s * nr, 0.008 * s * nr, 0.010 * s * nr).at(...L(sgn * 0.0135, 0.070, 0.101)), { k: 0.007, bone: 'head' });
      S(sphere(0.0035 * s).at(...L(sgn * 0.008, 0.066, 0.108)), { k: 0.003, mat: 1, color: [0.25, 0.16, 0.15], rough: 0.8, bone: 'head' });
    }
  } else {
    S(ellipsoid(0.020 * s, 0.020 * s, 0.020 * s).at(...L(0, 0.09, 0.10)), { k: 0.006, mat: 2, color: [0.30, 0.06, 0.06], rough: 0.7, bone: 'head' });
    A(ellipsoid(0.016 * s, 0.016 * s, 0.012 * s).at(...L(0, 0.09, 0.085)), { k: 0.004, mat: 2, color: [0.32, 0.07, 0.07], rough: 0.65, bone: 'head' });
  }
  if (Z > 0.3) {
    // One deliberate wound beside the nose, backed by flesh; no random nose holes.
    const p = L(-0.022, 0.083, 0.096);
    S(ellipsoid(0.010 * s, 0.014 * s, 0.008 * s).at(p[0], p[1], p[2]), { k: 0.004, mat: 2, color: [0.30, 0.05, 0.05], rough: 0.7, bone: 'head' });
    A(ellipsoid(0.008 * s, 0.011 * s, 0.006 * s).at(p[0], p[1], p[2] - 0.006 * s), { k: 0.003, mat: 2, color: [0.34, 0.06, 0.06], rough: 0.6, bone: 'head' });
  }

  // Softer cheek bones, continuous jaw line.
  for (const sgn of [1, -1]) {
    const asym = Z > 0.3 ? sgn * 0.002 * s : 0;
    A(ellipsoid(0.026 * s, 0.014 * s, 0.020 * s).rot(0, 0, sgn * 0.3).at(...L(sgn * 0.050, 0.087 + asym / s, 0.066)), { k: 0.022, bone: 'head' });
    A(ellipsoid(0.030 * s, 0.035 * s, 0.025 * s).at(...L(sgn * 0.040, 0.055, 0.070)), { k: 0.020, bone: 'head' });
  }
  A(ellipsoid(0.045 * s, 0.030 * s, 0.035 * s).at(...L(0, 0.055, 0.075)), { k: 0.020, bone: 'head' });
  // Chin, mandible and jaw angle, blended into one continuous line.
  const jawScale = female ? 0.90 : 1.0;
  A(ellipsoid(0.022 * s, 0.018 * s, 0.020 * s).at(...L(0, 0.007, 0.083)), { k: 0.016, bone: 'jaw' });
  for (const sgn of [1, -1]) {
    A(cone(L(sgn * 0.058 * jawScale, 0.040, 0.012), L(0, 0.007, 0.083), 0.017 * s * jawScale, 0.014 * s * jawScale), { k: 0.022, bone: 'jaw' });
    A(ellipsoid(0.018 * s, 0.022 * s, 0.020 * s).at(...L(sgn * 0.055 * jawScale, 0.025, 0.005)), { k: 0.018, bone: 'jaw' });
  }
  A(tube([L(-0.058 * jawScale, 0.040, 0.012), L(-0.040 * jawScale, 0.020, 0.050), L(0, 0.007, 0.083), L(0.040 * jawScale, 0.020, 0.050), L(0.058 * jawScale, 0.040, 0.012)],
    [0.014 * s, 0.016 * s, 0.018 * s, 0.016 * s, 0.014 * s], 0.010), { k: 0.022, bone: 'jaw' });

  // Ears: helix, antihelix, concha and lobe.
  for (const sgn of [1, -1]) {
    const earC = L(sgn * 0.078, 0.100, -0.004);
    A(ellipsoid(0.010 * s, 0.028 * s, 0.018 * s).rot(0, 0, sgn * 0.2).at(earC[0], earC[1], earC[2]), { k: 0.009, bone: 'head' });
    S(ellipsoid(0.005 * s, 0.014 * s, 0.009 * s).at(earC[0] + sgn * 0.004 * s, earC[1], earC[2] + 0.006 * s), { k: 0.004, mat: 1, color: [0.40, 0.28, 0.25], rough: 0.7, bone: 'head' });
    A(torus(0.018 * s, 0.0035 * s).rot(0, 0, Math.PI / 2).at(earC[0], earC[1], earC[2]), { k: 0.005, bone: 'head' });
    A(tube([L(sgn * 0.080, 0.112, 0.002), L(sgn * 0.086, 0.100, 0.006), L(sgn * 0.080, 0.088, 0.002)], 0.0025 * s, 0.002), { k: 0.004, bone: 'head' });
    A(ellipsoid(0.009 * s, 0.010 * s, 0.008 * s).at(...L(sgn * 0.078, 0.078, -0.002)), { k: 0.006, bone: 'head' });
  }

  // Mouth cavity is 45 mm deep, dark red, with a tongue inside.
  const mouthC = L(0, 0.045, 0.065);
  S(ellipsoid(0.034 * s, 0.022 * s, 0.045 * s).at(mouthC[0], mouthC[1], mouthC[2]), { k: 0.004, mat: 2, color: [0.12, 0.025, 0.025], rough: 0.65, bone: 'head' });
  A(ellipsoid(0.018 * s, 0.006 * s, 0.025 * s).at(...L(0, 0.032 - jawOpen / s, 0.060)), { k: 0.004, mat: 2, color: [0.36, 0.075, 0.075], rough: 0.55, bone: 'jaw' });
  if (!o.lipless) {
    const lipFull = female ? 1.25 : 1.0;
    const thin = Z > 0.2 ? 0.45 : 1.0;
    // Modest lips that meet at the corners: no floating stray pieces.
    const upPts = [L(-0.022, 0.051, 0.098), L(-0.011, 0.053, 0.103), L(0, 0.052, 0.104), L(0.011, 0.053, 0.103), L(0.022, 0.051, 0.098)];
    const loPts = [L(-0.022, 0.040, 0.098), L(-0.011, 0.038, 0.103), L(0, 0.037, 0.104), L(0.011, 0.038, 0.103), L(0.022, 0.040, 0.098)];
    A(tube(upPts, [0.0035 * s, 0.0042 * s * lipFull * thin, 0.0042 * s * lipFull * thin, 0.0042 * s * lipFull * thin, 0.0035 * s], 0.003), { k: 0.006, mat: Z > 0.2 ? 2 : 0, color: Z > 0.2 ? [0.28, 0.07, 0.07] : [0.55, 0.32, 0.30], rough: 0.48, bone: 'head' });
    A(tube(loPts, [0.0035 * s, 0.0048 * s * lipFull * thin, 0.0048 * s * lipFull * thin, 0.0048 * s * lipFull * thin, 0.0035 * s], 0.003), { k: 0.006, mat: Z > 0.2 ? 2 : 0, color: Z > 0.2 ? [0.28, 0.07, 0.07] : [0.55, 0.32, 0.30], rough: 0.48, bone: 'jaw' });
    for (const sgn of [1, -1]) {
      A(ellipsoid(0.0035 * s, 0.0035 * s, 0.0035 * s).at(...L(sgn * 0.022, 0.0455, 0.099)), { k: 0.003, mat: Z > 0.2 ? 2 : 0, color: Z > 0.2 ? [0.28, 0.07, 0.07] : [0.55, 0.32, 0.30], rough: 0.48, bone: 'head' });
    }
    Gr(capsule(L(-0.022, 0.045, 0.100), L(0.022, 0.045, 0.100), 0.0015 * s), { width: 0.002 * s, depth: 0.002 * s, bone: 'head' });
    if (Z > 0.2) {
      for (let i = 0; i < 5; i++) {
        const x = lerp(-0.020, 0.020, i / 4);
        Gr(capsule(L(x, 0.040, 0.103), L(x + 0.002, 0.047, 0.103), 0.0007 * s), { width: 0.0010 * s, depth: 0.0010 * s, mat: 2, color: [0.20, 0.04, 0.04], bone: 'head' });
      }
    }
  } else {
    S(ellipsoid(0.030 * s, 0.015 * s, 0.020 * s).at(...L(0, 0.045, 0.095)), { k: 0.005, mat: 2, color: [0.20, 0.08, 0.08], rough: 0.7, bone: 'head' });
  }

  if (Z > 0.2 && o.tornCheek) {
    const sgn = o.tornCheek === 'L' ? 1 : -1;
    const cheekC = L(sgn * 0.045, 0.055, 0.075);
    S(ellipsoid(0.022 * s, 0.025 * s, 0.020 * s).at(cheekC[0], cheekC[1], cheekC[2]), { k: 0.006, mat: 2, color: [0.30, 0.08, 0.08], rough: 0.7, bone: 'head' });
    A(ellipsoid(0.018 * s, 0.021 * s, 0.014 * s).at(cheekC[0] - sgn * 0.006 * s, cheekC[1], cheekC[2] - 0.010 * s), { k: 0.004, mat: 2, color: [0.34, 0.07, 0.07], rough: 0.6, bone: 'jaw' });
    for (let i = 0; i < 4; i++) {
      const yy = cheekC[1] + (i - 1.5) * 0.008 * s;
      A(tube([[cheekC[0] - sgn * 0.018 * s, yy, cheekC[2] + 0.006 * s],
        [cheekC[0], yy + 0.003 * s, cheekC[2] + 0.012 * s],
        [cheekC[0] + sgn * 0.016 * s, yy - 0.002 * s, cheekC[2] + 0.004 * s]], 0.0014 * s, 0.001),
        { k: 0.002, mat: 2, color: [0.40, 0.09, 0.09], rough: 0.55, bone: 'jaw' });
    }
  }

  addFaceLines(part, skel, o);
  if (o.teeth !== false) buildTeeth(detail, { skel, zombie: Z, jawOpen, seed: seed + 5, tornCheek: o.tornCheek });
  buildEye(detail, skel, 'L', o);
  buildEye(detail, skel, 'R', o);
  detail.paint(makeEyePaint(skel, o));
  buildHair(part, skel, o);
  part.displace(function (x, y, z) { return noise3(x * 80, y * 80, z * 80) * 0.0006; }, 0.0006);
}

// ---------------------------------------------------------------------------
// 4. HANDS
export function handFrame(skel, side) {
  skel = skelMapOf(skel);
  const sgn = sideSign(side);
  const hand = skel['hand' + side];
  const fin = skel['fingers' + side];
  const hp = hand.pos, fp = fin.pos, ft = fin.tail;
  const u = vnorm(vsub(ft, hp));
  let n = [sgn * u[1], -sgn * u[0], 0];
  n = vnorm(n);
  let w = vcross(n, u);
  if (w[2] < 0) w = vscale(w, -1);
  w = vnorm(w);
  n = vnorm(vcross(u, w));
  const palmCentre = vadd(hp, vscale(u, 0.045));
  return { hp, fp, ft, u, n, w, palmCentre, sgn };
}
export function handGrip(skel, side) {
  skel = skelMapOf(skel);
  const f = handFrame(skel, side);
  const s = skelScale(skel);
  const center = vadd(f.palmCentre, vadd(vscale(f.n, 0.030 * s), vscale(f.u, 0.012 * s)));
  return { center, axis: f.w, forward: f.u, palm: f.n };
}
export const HAND_GRIP = handGrip(skelMap(HUMANOID), 'L');

export function buildHand(part, side, o) {
  if (side && typeof side === 'object') { o = side; side = o.side; }
  o = o || {};
  const skel = skelMapOf(o.skel);
  const s = skelScale(skel) * (o.scale === undefined ? 1 : o.scale);
  const f = handFrame(skel, side);
  const pose = o.pose || 'relaxed';
  const glove = !!o.glove;
  const seed = o.seed === undefined ? 1 : o.seed;
  const rng = rngFrom(seed);
  const col = o.color || (glove ? [0.18, 0.15, 0.13] : [0.62, 0.46, 0.38]);
  const mat = o.mat === undefined ? (glove ? 8 : 0) : o.mat;
  const rough = o.rough === undefined ? (glove ? 0.7 : 0.55) : o.rough;
  const handBone = 'hand' + side, finBone = 'fingers' + side;
  const fingerBone = pose === 'grip' ? handBone : finBone;
  const A = (shape, opt) => part.add(shape, Object.assign({ mat, color: col, rough, k: 0.006 }, opt));
  const frame = (base, origin) => frameShape(base, origin, f.w, f.u, f.n);

  // Wrist bridge: 60 mm wide, continuous with the forearm skin so there is no
  // gap or cuff between the sleeve end and the hand.
  A(capsule(vadd(f.hp, vscale(f.u, -0.030 * s)), f.palmCentre, 0.030 * s), { k: 0.010, bone: handBone });
  A(ellipsoid(0.030 * s, 0.026 * s, 0.028 * s).at(f.hp[0], f.hp[1], f.hp[2]), { k: 0.008, bone: handBone });

  // Palm is 28 mm thick, with thenar/hypothenar masses and a dorsal pad.
  A(frame(box(0.0425 * s, 0.045 * s, 0.014 * s, 0.008 * s), f.palmCentre), { k: 0.010, bone: handBone });
  const thenarC = vadd(f.palmCentre, vadd(vscale(f.w, 0.025 * s), vadd(vscale(f.u, -0.010 * s), vscale(f.n, 0.005 * s))));
  A(frame(ellipsoid(0.020 * s, 0.030 * s, 0.012 * s), thenarC), { k: 0.007, bone: handBone });
  const hypoC = vadd(f.palmCentre, vadd(vscale(f.w, -0.025 * s), vadd(vscale(f.u, -0.010 * s), vscale(f.n, 0.005 * s))));
  A(frame(ellipsoid(0.015 * s, 0.030 * s, 0.010 * s), hypoC), { k: 0.007, bone: handBone });
  A(frame(ellipsoid(0.038 * s, 0.040 * s, 0.010 * s), vadd(f.palmCentre, vscale(f.n, -0.010 * s))), { k: 0.008, bone: handBone });

  const fingerDefs = [
    { off: 0.030, len: [0.042, 0.026, 0.021], r: 0.0088 },
    { off: 0.010, len: [0.046, 0.030, 0.022], r: 0.0090 },
    { off: -0.010, len: [0.043, 0.028, 0.021], r: 0.0085 },
    { off: -0.028, len: [0.034, 0.021, 0.019], r: 0.0078 },
  ];
  const grip = pose === 'grip' ? handGrip(skel, side) : null;
  const bases = [];
  for (let fi = 0; fi < fingerDefs.length; fi++) {
    const fd = fingerDefs[fi];
    const base = vadd(f.palmCentre, vadd(vscale(f.u, 0.042 * s), vscale(f.w, fd.off * s)));
    bases.push(base);
    let pts;
    if (pose === 'grip') {
      const C = grip.center, R = 0.026 * s;
      const rel = vsub(base, C);
      const cu = vdot(rel, f.u), cn = vdot(rel, f.n);
      const theta0 = Math.atan2(cn, cu);
      const curl = (o.trigger && fi === 0) ? 0.5 : 1.0;
      pts = [base];
      for (let k = 1; k <= 3; k++) {
        const th = theta0 + 0.9 * curl * k;
        const p = vadd(C, vadd(vscale(f.u, Math.cos(th) * R), vscale(f.n, Math.sin(th) * R)));
        pts.push(vadd(p, vscale(f.w, fd.off * s)));
      }
    } else if (pose === 'claw') {
      const spread = (fi - 1.5) * 0.006 * s;
      const j1 = vadd(base, vadd(vscale(f.u, fd.len[0] * 0.8 * s), vadd(vscale(f.w, spread), vscale(f.n, 0.006 * s))));
      const j2 = vadd(j1, vadd(vscale(f.u, fd.len[1] * 0.6 * s), vadd(vscale(f.w, spread * 0.5), vscale(f.n, -0.012 * s))));
      const tip = vadd(j2, vadd(vscale(f.u, fd.len[2] * 0.5 * s), vscale(f.n, -0.018 * s)));
      pts = [base, j1, j2, tip];
    } else {
      // Slight natural curl at the middle and distal joints.
      const j1 = vadd(base, vadd(vscale(f.u, fd.len[0] * 0.9 * s), vscale(f.n, 0.004 * s)));
      const j2 = vadd(j1, vadd(vscale(f.u, fd.len[1] * 0.8 * s), vscale(f.n, -0.010 * s)));
      const tip = vadd(j2, vadd(vscale(f.u, fd.len[2] * 0.7 * s), vscale(f.n, -0.016 * s)));
      pts = [base, j1, j2, tip];
    }
    const radii = [fd.r * s, fd.r * 0.90 * s, fd.r * 0.80 * s, fd.r * 0.70 * s];
    for (let k = 0; k < 3; k++) A(cone(pts[k], pts[k + 1], radii[k], radii[k + 1]), { k: 0.005, bone: fingerBone });
    for (let k = 0; k < 3; k++) A(sphere(radii[k] * 1.10).at(pts[k][0], pts[k][1], pts[k][2]), { k: 0.003, bone: k === 0 ? handBone : fingerBone });
    // Dorsal tendon and a separate nail on every finger.
    const tendon0 = vadd(vadd(f.hp, vscale(f.u, -0.010 * s)), vscale(f.n, -0.014 * s));
    const tendon1 = vadd(vadd(base, vscale(f.u, -0.006 * s)), vscale(f.n, -0.014 * s));
    A(capsule(tendon0, tendon1, 0.0022 * s), { k: 0.002, bone: handBone, color: [col[0] * 1.05, col[1] * 1.05, col[2] * 1.05] });
    const nailC = vadd(vadd(pts[3], vscale(f.u, -0.004 * s)), vscale(f.n, -0.004 * s));
    A(frame(ellipsoid(0.0040 * s, 0.0055 * s, 0.0022 * s), nailC), { k: 0.0015, mat: 16, color: [0.66, 0.59, 0.52], rough: 0.35, bone: fingerBone });
  }
  // Webbing between adjacent fingers.
  for (let i = 0; i < 3; i++) {
    const a = bases[i], b = bases[i + 1];
    const c = vadd(vlerp(a, b, 0.5), vscale(f.u, 0.004 * s));
    A(frame(ellipsoid(0.009 * s, 0.010 * s, 0.005 * s), c), { k: 0.003, bone: handBone });
  }
  // Thumb, with two phalanges and a nail.
  {
    const base = vadd(f.palmCentre, vadd(vscale(f.w, 0.035 * s), vadd(vscale(f.u, -0.020 * s), vscale(f.n, 0.005 * s))));
    let pts;
    if (pose === 'grip') {
      const C = grip.center, R = 0.026 * s;
      const rel = vsub(base, C);
      const theta0 = Math.atan2(vdot(rel, f.n), vdot(rel, f.u));
      pts = [base];
      for (let k = 1; k <= 2; k++) {
        const th = theta0 - 0.8 * k;
        const p = vadd(C, vadd(vscale(f.u, Math.cos(th) * R), vscale(f.n, Math.sin(th) * R)));
        pts.push(vadd(p, vscale(f.w, 0.030 * s)));
      }
    } else {
      const j1 = vadd(base, vadd(vscale(f.u, 0.020 * s), vadd(vscale(f.w, 0.015 * s), vscale(f.n, 0.010 * s))));
      const tip = vadd(j1, vadd(vscale(f.u, 0.015 * s), vadd(vscale(f.w, 0.010 * s), vscale(f.n, -0.005 * s))));
      pts = [base, j1, tip];
    }
    for (let k = 0; k < pts.length - 1; k++) A(cone(pts[k], pts[k + 1], 0.011 * s * (1 - k * 0.15), 0.010 * s * (1 - k * 0.15)), { k: 0.005, bone: handBone });
    A(sphere(0.012 * s).at(pts[0][0], pts[0][1], pts[0][2]), { k: 0.003, bone: handBone });
    const nailC = vadd(vadd(pts[pts.length - 1], vscale(f.u, -0.004 * s)), vscale(f.n, -0.004 * s));
    A(frame(ellipsoid(0.0045 * s, 0.006 * s, 0.0022 * s), nailC), { k: 0.0015, mat: 16, color: [0.66, 0.59, 0.52], rough: 0.35, bone: handBone });
  }
  // Palmar creases.
  part.groove(capsule(vadd(f.palmCentre, vadd(vscale(f.w, -0.030 * s), vscale(f.n, 0.014 * s))),
    vadd(f.palmCentre, vadd(vscale(f.w, 0.030 * s), vscale(f.n, 0.014 * s))), 0.0015 * s),
    { width: 0.003 * s, depth: 0.002 * s, k: 0.002, mat, color: [col[0] * 0.75, col[1] * 0.75, col[2] * 0.75], rough, bone: handBone });
  if (glove) {
    const guardC = vadd(f.palmCentre, vscale(f.n, -0.016 * s));
    A(frame(box(0.040 * s, 0.030 * s, 0.008 * s, 0.004 * s), guardC), { k: 0.005, mat: 10, color: [0.15, 0.15, 0.16], rough: 0.5, bone: handBone });
    const strapC = vadd(f.hp, vscale(f.u, -0.010 * s));
    A(frame(torus(0.030 * s, 0.006 * s), strapC), { k: 0.004, mat: 5, color: [0.20, 0.18, 0.15], rough: 0.8, bone: handBone });
  }
}

// ---------------------------------------------------------------------------
// 5. BOOTS AND BARE FEET
function footFrame(skel, side) {
  skel = skelMapOf(skel);
  const s = skelScale(skel), sgn = sideSign(side);
  const ankle = bp(skel, 'foot' + side), toeB = bp(skel, 'toe' + side), toeT = skel['toe' + side].tail;
  const fwd = vnorm([toeT[0] - ankle[0], 0, toeT[2] - ankle[2]]);
  const up = [0, 1, 0];
  let out = vnorm(vcross(up, fwd));
  out = vscale(out, sgn);
  return { ankle, toeB, toeT, fwd, up, out, sgn, s };
}
function footPoint(f, across, forward, y) {
  return [f.ankle[0] + f.out[0] * across + f.fwd[0] * forward, y,
          f.ankle[2] + f.out[2] * across + f.fwd[2] * forward];
}
function footShape(base, f, across, forward, y) {
  return frameShape(base, footPoint(f, across, forward, y), f.out, f.up, f.fwd);
}
function ellipticCone(hx0, hz0, hx1, hz1, h) {
  return fn(function (x, y, z) {
    const yy = clamp(y, 0, h), t = yy / h;
    const rx = lerp(hx0, hx1, t), rz = lerp(hz0, hz1, t);
    const ex = x / rx, ez = z / rz;
    const k0 = Math.sqrt(ex * ex + ez * ez);
    const k1 = Math.sqrt((x / (rx * rx)) * (x / (rx * rx)) + (z / (rz * rz)) * (z / (rz * rz)));
    let d = k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(rx, rz);
    return Math.max(d, -y, y - h);
  }, [0, h * 0.5, 0], Math.hypot(Math.max(hx0, hx1), h, Math.max(hz0, hz1)) + 0.005);
}
function buildBareFoot(part, side, o) {
  const f = footFrame(o.skel, side), s = f.s;
  const skin = o.color || [0.62, 0.46, 0.38];
  const A = (shape, opt) => part.add(shape, Object.assign({ mat: 0, color: skin, rough: 0.55, k: 0.008 }, opt));
  const bone = 'foot' + side;
  A(footShape(ellipsoid(0.035 * s, 0.035 * s, 0.045 * s), f, 0, -0.035 * s, 0.035 * s), { bone });
  A(footShape(cone([0, 0, 0], [0, 0, 0.10 * s], 0.030 * s, 0.040 * s), f, 0, 0.020 * s, 0.035 * s), { bone, k: 0.012 });
  A(footShape(ellipsoid(0.048 * s, 0.025 * s, 0.055 * s), f, 0, 0.115 * s, 0.027 * s), { bone, k: 0.012 });
  A(footShape(cone([0, 0, 0], [0, 0.055 * s, -0.055 * s], 0.040 * s, 0.034 * s), f, 0, 0.090 * s, 0.040 * s), { bone, k: 0.012 });
  A(footShape(ellipsoid(0.040 * s, 0.045 * s, 0.040 * s), f, 0, 0, f.ankle[1]), { bone: 'shin' + side, k: 0.012 });
  // Instep tendons.
  for (let i = 0; i < 4; i++) {
    const across = lerp(0.026, -0.026, i / 3) * s;
    A(footShape(capsule([0, 0, 0], [0, 0, 0.08 * s], 0.0022 * s), f, across * 0.4, 0.055 * s, 0.065 * s), { bone, k: 0.003 });
  }
  // Five toes with individual nails; the big toe is medial (+out for L).
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const across = lerp(0.032, -0.032, t) * s;
    const len = lerp(0.035, 0.020, t) * s;
    const r = lerp(0.0095, 0.0065, t) * s;
    const base = footPoint(f, across, 0.155 * s, 0.022 * s);
    const tip = footPoint(f, across, 0.155 * s + len, 0.020 * s);
    A(cone(base, tip, r, r * 0.72), { bone: 'toe' + side, k: 0.004 });
    A(sphere(r * 1.05).at(base[0], base[1], base[2]), { bone: 'toe' + side, k: 0.003 });
    const nail = footPoint(f, across, 0.155 * s + len * 0.72, 0.027 * s);
    A(footShape(ellipsoid(r * 0.65, 0.0015 * s, len * 0.20), f, across, 0.155 * s + len * 0.72, 0.027 * s), { k: 0.0015, mat: 16, color: [0.66, 0.59, 0.52], rough: 0.35, bone: 'toe' + side });
  }
}
export function buildBoot(part, side, o) {
  if (side && typeof side === 'object') { o = side; side = o.side; }
  o = o || {};
  const kind = o.kind || 'combat';
  if (kind === 'bare') { buildBareFoot(part, side, o); return; }
  const f = footFrame(o.skel, side), s = f.s;
  const col = o.color || (kind === 'combat' ? [0.16, 0.13, 0.11] : [0.25, 0.22, 0.20]);
  const leather = 8, rubber = 9;
  const A = (shape, opt) => part.add(shape, Object.assign({ mat: leather, color: col, rough: 0.65, k: 0.007 }, opt));
  const R = (shape, opt) => part.add(shape, Object.assign({ mat: rubber, color: [0.08, 0.08, 0.08], rough: 0.9, k: 0.005 }, opt));
  const bone = 'foot' + side;
  const soleTh = (kind === 'sneaker' ? 0.028 : 0.024) * s;
  const heelH = (kind === 'combat' ? 0.034 : kind === 'sneaker' ? 0.020 : 0.025) * s;
  const heelW = 0.033 * s, waistW = 0.029 * s, ballW = 0.049 * s, toeW = 0.043 * s;
  const heelBack = -0.065 * s, toeFront = 0.220 * s;
  // Plan-view last: heel 66, waist 58, ball 98 mm, rounded toe, 285 mm long.
  const outline = [
    [0, heelBack], [heelW * 0.72, heelBack * 0.96], [heelW, heelBack * 0.66],
    [heelW * 0.90, -0.020 * s], [waistW, 0.020 * s], [ballW * 0.92, 0.075 * s],
    [ballW, 0.115 * s], [ballW * 0.96, 0.150 * s], [toeW, 0.180 * s],
    [toeW * 0.62, 0.210 * s], [0, toeFront], [-toeW * 0.62, 0.210 * s],
    [-toeW, 0.180 * s], [-ballW * 0.96, 0.150 * s], [-ballW, 0.115 * s],
    [-ballW * 0.92, 0.075 * s], [-waistW, 0.020 * s], [-heelW * 0.90, -0.020 * s],
    [-heelW, heelBack * 0.66], [-heelW * 0.72, heelBack * 0.96],
  ];
  const sole = poly(outline, soleTh * 0.5, 0.003 * s, 'y');
  R(footShape(sole, f, 0, 0, soleTh * 0.5), { bone });
  R(footShape(box(heelW * 0.90, heelH * 0.5, 0.035 * s, 0.004 * s), f, 0, -0.040 * s, heelH * 0.5), { bone, k: 0.005 });
  // Lug cuts read from the side as well as the bottom.
  for (let i = 0; i < 7; i++) {
    const fw = lerp(-0.050, 0.185, i / 6) * s;
    const a = footPoint(f, -ballW * 0.95, fw, soleTh * 0.55);
    const b = footPoint(f, ballW * 0.95, fw, soleTh * 0.55);
    part.groove(capsule(a, b, 0.0022 * s), { width: 0.0035 * s, depth: 0.0035 * s, k: 0.002, mat: rubber, color: [0.045, 0.045, 0.045], rough: 0.95, bone });
  }
  // Toe box (52 mm high), instep at about 35 degrees, heel counter.
  A(footShape(ellipsoid(ballW * 0.96, 0.026 * s, 0.070 * s), f, 0, 0.135 * s, 0.050 * s), { bone, k: 0.010 });
  A(footShape(cone([0, 0, 0], [0, 0.060 * s, -0.065 * s], 0.045 * s, 0.040 * s), f, 0, 0.070 * s, 0.055 * s), { bone, k: 0.012 });
  A(footShape(ellipsoid(0.036 * s, 0.045 * s, 0.040 * s), f, 0, -0.035 * s, 0.060 * s), { bone, k: 0.010 });
  A(footShape(ellipsoid(0.040 * s, 0.035 * s, 0.045 * s), f, 0, 0.005 * s, 0.080 * s), { bone, k: 0.012 });
  const height = (o.height === undefined ? (kind === 'combat' ? 0.20 : kind === 'sneaker' ? 0.07 : 0.06) : o.height) * s;
  const baseY = f.ankle[1] - 0.010 * s;
  const topY = baseY + height;
  if (height > 0.10 * s) {
    // Solid elliptical shaft: 105x85 at ankle -> 125x112 at top (or the
    // caller's shaftR). A thick-walled opening is cut from the top; this is
    // not a zero-thickness shell.  A wider shaft lets trousers tuck in.
    const shaftTopX = (o.shaftR ? o.shaftR[0] : 0.0625) * s;
    const shaftTopZ = (o.shaftR ? o.shaftR[1] : 0.0560) * s;
    const shaft = ellipticCone(0.0525 * s, 0.0425 * s, shaftTopX, shaftTopZ, height);
    A(footShape(shaft, f, 0, 0, baseY), { bone: 'shin' + side, k: 0.010 });
    const inner = ellipticCone(0.043 * s, 0.034 * s,
      Math.max(0.043 * s, shaftTopX - 0.010 * s), Math.max(0.034 * s, shaftTopZ - 0.010 * s), height * 0.80);
    part.sub(footShape(inner, f, 0, 0, baseY + height * 0.20), { k: 0.003 * s });
    A(ringOnAxis([f.ankle[0], topY, f.ankle[2]], [0, 1, 0], Math.max(shaftTopX, shaftTopZ) * 0.92, 0.005 * s, s, 0.04, 0.90), { k: 0.004, bone: 'shin' + side });
  } else {
    A(ringOnAxis([f.ankle[0], f.ankle[1] + 0.035 * s, f.ankle[2]], [0, 1, 0], 0.045 * s, 0.005 * s, s, 0.04), { k: 0.004, bone: 'shin' + side });
  }
  // Ankle crease folds.
  for (let i = 0; i < 3; i++) {
    const yy = baseY + (0.018 + i * 0.018) * s;
    const a = footPoint(f, -0.040 * s, 0.045 * s, yy);
    const b = footPoint(f, 0.040 * s, 0.045 * s, yy);
    part.groove(capsule(a, b, 0.0025 * s), { width: 0.0035 * s, depth: 0.0030 * s, k: 0.002, mat: leather, color: [col[0] * 0.72, col[1] * 0.72, col[2] * 0.72], rough: 0.72, bone: 'shin' + side });
  }
  // Tongue, eyelets and crossed laces.
  const tongueY = (baseY + topY) * 0.5;
  A(footShape(box(0.020 * s, Math.max(0.015 * s, height * 0.42), 0.005 * s, 0.003 * s), f, 0, 0.052 * s, tongueY), { bone: 'shin' + side, k: 0.005 });
  const rows = kind === 'combat' ? 7 : kind === 'sneaker' ? 5 : 4;
  const laceCol = [0.12, 0.12, 0.12];
  const eyeletPos = [];
  for (let i = 0; i < rows; i++) {
    const t = rows === 1 ? 0 : i / (rows - 1);
    const yy = lerp(baseY + 0.025 * s, topY - 0.012 * s, t);
    const fw = 0.055 * s + 0.004 * s * (1 - t);
    const pair = [];
    for (const sgn of [-1, 1]) {
      const p = footPoint(f, sgn * 0.026 * s, fw, yy);
      pair.push(p);
      const ring = torus(0.0035 * s, 0.0015 * s);
      A(footShape(ring, f, sgn * 0.026 * s, fw, yy), { k: 0.0015, mat: 11, color: [0.30, 0.30, 0.32], rough: 0.40, metal: 0.8, bone: 'shin' + side });
    }
    eyeletPos.push(pair);
    if (i > 0) {
      const prev = eyeletPos[i - 1];
      A(capsule(prev[0], pair[1], 0.0025 * s), { k: 0.002, mat: 21, color: laceCol, rough: 0.85, bone: 'shin' + side });
      A(capsule(prev[1], pair[0], 0.0025 * s), { k: 0.002, mat: 21, color: laceCol, rough: 0.85, bone: 'shin' + side });
    }
  }
  if (height > 0.10 * s) {
    const bowY = topY + 0.004 * s;
    for (const sgn of [-1, 1]) {
      const p = footPoint(f, sgn * 0.012 * s, 0.060 * s, bowY);
      A(footShape(torus(0.012 * s, 0.0022 * s), f, sgn * 0.012 * s, 0.060 * s, bowY), { k: 0.002, mat: 21, color: laceCol, rough: 0.85, bone: 'shin' + side });
      const end = footPoint(f, sgn * 0.025 * s, 0.065 * s, bowY - 0.035 * s);
      A(capsule(p, end, 0.0022 * s), { k: 0.002, mat: 21, color: laceCol, rough: 0.85, bone: 'shin' + side });
    }
  }
  // Toe-cap seam, back strap and pull loop.
  part.groove(capsule(footPoint(f, -ballW * 0.85, 0.105 * s, 0.065 * s), footPoint(f, ballW * 0.85, 0.105 * s, 0.065 * s), 0.002 * s),
    { width: 0.0025 * s, depth: 0.002 * s, k: 0.002, mat: leather, color: [col[0] * 0.65, col[1] * 0.65, col[2] * 0.65], rough: 0.7, bone });
  A(capsule(footPoint(f, 0, -0.065 * s, 0.030 * s), footPoint(f, 0, -0.065 * s, topY - 0.005 * s), 0.004 * s), { k: 0.004, mat: leather, color: [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8], rough: 0.7, bone: 'shin' + side });
  if (height > 0.10 * s) {
    A(footShape(torus(0.012 * s, 0.002 * s), f, 0, -0.065 * s, topY - 0.005 * s), { k: 0.003, mat: leather, color: col, rough: 0.7, bone: 'shin' + side });
  }
  if (kind === 'sneaker') {
    R(footShape(ellipsoid(ballW * 0.98, 0.020 * s, 0.050 * s), f, 0, 0.165 * s, 0.045 * s), { bone, k: 0.008 });
  }
}

// ---------------------------------------------------------------------------
// 6. PAINT AND WOUNDS
function xyzv(x, y, z, v) {
  if (typeof x === 'object' && x !== null) { v = x; x = v.x; y = v.y; z = v.z; }
  return { x, y, z, v };
}
export function paintSkin(o) {
  const skel = skelMapOf(o.skel);
  const s = hscale(skel);
  const Z = clamp(o.zombie === undefined ? 0 : o.zombie, 0, 1);
  const sex = o.sex || 'm';
  const wounds = o.wounds || [];
  const base = o.skin || [0.62, 0.46, 0.38];
  const Hd = bp(skel, 'head');
  const nose = [Hd[0], Hd[1] + 0.073 * s, Hd[2] + 0.117 * s];
  const cheekL = [Hd[0] + 0.04 * s, Hd[1] + 0.055 * s, Hd[2] + 0.07 * s];
  const cheekR = [Hd[0] - 0.04 * s, Hd[1] + 0.055 * s, Hd[2] + 0.07 * s];
  const earL = [Hd[0] + 0.078 * s, Hd[1] + 0.10 * s, Hd[2] - 0.004 * s];
  const earR = [Hd[0] - 0.078 * s, Hd[1] + 0.10 * s, Hd[2] - 0.004 * s];
  const mouth = [Hd[0], Hd[1] + 0.045 * s, Hd[2] + 0.10 * s];
  const kneeL = bp(skel, 'shinL'), kneeR = bp(skel, 'shinR');
  const handL = bp(skel, 'handL'), handR = bp(skel, 'handR');
  return function (x, y, z, v) {
    const q = xyzv(x, y, z, v); x = q.x; y = q.y; z = q.z; v = q.v;
    if (v == null || (v.mat !== 0 && v.mat !== 1)) return;
    // The eye paint hook owns the glossy eyeball vertices.
    if (v.rough !== undefined && v.rough < 0.12) return;
    let r = base[0], g = base[1], b = base[2];
    const red = [0.72, 0.38, 0.32];
    const blend = (p, rad, amt) => {
      const d = Math.hypot(x - p[0], y - p[1], z - p[2]);
      const t = Math.exp(-Math.pow(d / rad, 2)) * amt;
      r = lerp(r, red[0], t); g = lerp(g, red[1], t); b = lerp(b, red[2], t);
    };
    blend(nose, 0.02 * s, 0.5);
    blend(cheekL, 0.03 * s, 0.35); blend(cheekR, 0.03 * s, 0.35);
    blend(earL, 0.02 * s, 0.4); blend(earR, 0.02 * s, 0.4);
    blend(handL, 0.05 * s, 0.2); blend(handR, 0.05 * s, 0.2);
    blend(kneeL, 0.05 * s, 0.2); blend(kneeR, 0.05 * s, 0.2);
    if (sex === 'm') {
      const beard = Math.exp(-Math.pow((y - (Hd[1] + 0.02 * s)) / (0.05 * s), 2)) * Math.exp(-Math.pow((z - (Hd[2] + 0.08 * s)) / (0.06 * s), 2));
      const bn = noise3(x * 120, y * 120, z * 120) * 0.5 + 0.5;
      const bt = beard * bn * 0.4;
      // Blue-ish stubble area, not just dark skin.
      r = lerp(r, 0.26, bt); g = lerp(g, 0.26, bt); b = lerp(b, 0.32, bt);
      // Brow hair strokes painted along the brow ridge.
      const browY = Hd[1] + 0.123 * s, browZ = Hd[2] + 0.085 * s;
      const bd = Math.exp(-Math.pow((y - browY) / (0.010 * s), 2)) * Math.exp(-Math.pow((z - browZ) / (0.02 * s), 2))
        * Math.exp(-Math.pow((Math.abs(x) - 0.03) / (0.03 * s), 2));
      const stroke = ridge3(x * 220, y * 220, z * 220, 2);
      const bt2 = bd * clamp((stroke - 0.45) * 2, 0, 1) * 0.7;
      r = lerp(r, 0.12, bt2); g = lerp(g, 0.10, bt2); b = lerp(b, 0.09, bt2);
    }
    const vein = ridge3(x * 40, y * 40, z * 40, 3);
    if (vein > 0.75) {
      const vt = (vein - 0.75) * 2;
      r = lerp(r, 0.45, vt * 0.3); g = lerp(g, 0.40, vt * 0.3); b = lerp(b, 0.55, vt * 0.3);
    }
    if (Z > 0) {
      const mott = fbm3(x * 18, y * 18, z * 18, 4) * 0.5 + 0.5;
      const grey = [0.45, 0.48, 0.42], purple = [0.40, 0.32, 0.42];
      const t = Z * mott;
      r = lerp(r, lerp(grey[0], purple[0], mott), t);
      g = lerp(g, lerp(grey[1], purple[1], mott), t);
      b = lerp(b, lerp(grey[2], purple[2], mott), t);
      const livor = clamp((0.9 - y) * 0.5, 0, 1) * Z;
      r = lerp(r, 0.35, livor * 0.4); g = lerp(g, 0.25, livor * 0.4); b = lerp(b, 0.40, livor * 0.4);
      const eyeL = eyeCentre(skel, 'L'), eyeR = eyeCentre(skel, 'R');
      const de = Math.exp(-Math.pow(Math.hypot(x - eyeL[0], y - eyeL[1], z - eyeL[2]) / (0.025 * s), 2));
      const de2 = Math.exp(-Math.pow(Math.hypot(x - eyeR[0], y - eyeR[1], z - eyeR[2]) / (0.025 * s), 2));
      const dm = Math.exp(-Math.pow(Math.hypot(x - mouth[0], y - mouth[1], z - mouth[2]) / (0.03 * s), 2));
      const dark = Z * Math.max(de, de2, dm) * 0.7;
      r = lerp(r, 0.15, dark); g = lerp(g, 0.12, dark); b = lerp(b, 0.12, dark);
    }
    for (let i = 0; i < wounds.length; i++) {
      const w = wounds[i];
      const d = Math.hypot(x - w.pos[0], y - w.pos[1], z - w.pos[2]);
      if (d < w.r) {
        const t = 1 - d / w.r;
        v.mat = 2;
        r = lerp(r, 0.45, t); g = lerp(g, 0.08, t); b = lerp(b, 0.08, t);
        if (d > w.r * 0.7) { r = lerp(r, 0.20, t); g = lerp(g, 0.05, t); b = lerp(b, 0.05, t); }
      }
    }
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}
export function paintCloth(o) {
  const sun = o.sun === undefined ? 1 : o.sun;
  return function (x, y, z, v) {
    const q = xyzv(x, y, z, v); x = q.x; y = q.y; z = q.z; v = q.v;
    if (v == null || v.mat === undefined) return;
    const m = v.mat;
    if (!(m === 3 || m === 4 || m === 5 || m === 6 || m === 7 || m === 21 || m === 8 || m === 9 || m === 10)) return;
    let r = v.r, g = v.g, b = v.b;
    const curv = v.curv || 0;
    const ao = v.ao === undefined ? 1 : v.ao;
    const fade = clamp(curv * 2, 0, 1) * 0.25;
    r = lerp(r, 0.7, fade); g = lerp(g, 0.7, fade); b = lerp(b, 0.7, fade);
    const crease = clamp(-curv * 2, 0, 1) * 0.3 + (1 - ao) * 0.3;
    r *= (1 - crease); g *= (1 - crease); b *= (1 - crease);
    const shoulder = Math.exp(-Math.pow((y - 1.4) / 0.15, 2)) * sun;
    r = lerp(r, 0.65, shoulder * 0.2); g = lerp(g, 0.65, shoulder * 0.2); b = lerp(b, 0.65, shoulder * 0.2);
    if (y < 0.4) { const w = (0.4 - y) * 0.5; r = lerp(r, 0.2, w * 0.3); g = lerp(g, 0.18, w * 0.3); b = lerp(b, 0.15, w * 0.3); }
    v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
  };
}
export function paintDirt(o) {
  const amount = o.amount === undefined ? 1 : o.amount;
  const mud = o.mud || [0.18, 0.14, 0.10];
  return function (x, y, z, v) {
    const q = xyzv(x, y, z, v); x = q.x; y = q.y; z = q.z; v = q.v;
    if (v == null || (v.rough !== undefined && v.rough < 0.12) || v.mat === 16) return;
    const h = clamp(y / 0.6, 0, 1);
    const n = fbm3(x * 12, y * 12, z * 12, 3) * 0.5 + 0.5;
    const t = amount * (1 - h) * (0.4 + 0.6 * n);
    if (t > 0) {
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, mud[0], t * 0.7); g = lerp(g, mud[1], t * 0.7); b = lerp(b, mud[2], t * 0.7);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
      if (v.rough !== undefined) v.rough = clamp(v.rough + t * 0.2, 0, 1);
    }
    const dust = amount * clamp((y - 0.8) / 1.0, 0, 1) * n * 0.2;
    if (dust > 0) {
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, 0.5, dust); g = lerp(g, 0.48, dust); b = lerp(b, 0.45, dust);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    }
  };
}
export function paintBlood(o) {
  const amount = o.amount === undefined ? 1 : o.amount;
  const blood = [0.35, 0.04, 0.04];
  const dark = [0.15, 0.02, 0.02];
  return function (x, y, z, v) {
    const q = xyzv(x, y, z, v); x = q.x; y = q.y; z = q.z; v = q.v;
    if (v == null || (v.rough !== undefined && v.rough < 0.12)) return;
    const drip = fbm3(x * 20, y * 3, z * 20, 4) * 0.5 + 0.5;
    const patch = fbm3(x * 8, y * 8, z * 8, 3) * 0.5 + 0.5;
    let t = clamp(amount * Math.max(0, drip - 0.45) * 1.5, 0, 1);
    if (t > 0) {
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, blood[0], t); g = lerp(g, blood[1], t); b = lerp(b, blood[2], t);
      if (patch > 0.7) { r = lerp(r, dark[0], 0.5); g = lerp(g, dark[1], 0.5); b = lerp(b, dark[2], 0.5); }
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
      if (v.rough !== undefined) v.rough = clamp(v.rough - t * 0.3, 0, 1);
    }
    const sp = cell3(x * 40, y * 40, z * 40);
    if (sp.f1 < 0.15) {
      const t2 = (0.15 - sp.f1) / 0.15 * amount;
      let r = v.r, g = v.g, b = v.b;
      r = lerp(r, blood[0], t2); g = lerp(g, blood[1], t2); b = lerp(b, blood[2], t2);
      v.r = clamp(r, 0, 1); v.g = clamp(g, 0, 1); v.b = clamp(b, 0, 1);
    }
  };
}
export function carveWounds(part, list) {
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    const p = w.pos, r = w.r, depth = w.depth === undefined ? r * 0.5 : w.depth;
    part.sub(ellipsoid(r, r * 0.7, r).at(p[0], p[1], p[2]), { k: 0.006, mat: 2, color: [0.4, 0.06, 0.06], rough: 0.6, bone: w.bone });
    const n = w.n ? vnorm(w.n) : [0, 1, 0];
    // Every cut has wet flesh behind it; a wound can never open into a void.
    const back = [p[0] - n[0] * depth * 0.65, p[1] - n[1] * depth * 0.65, p[2] - n[2] * depth * 0.65];
    part.add(ellipsoid(r * 0.88, r * 0.66, r * 0.48).at(back[0], back[1], back[2]), { k: 0.003, mat: 2, color: [0.32, 0.045, 0.045], rough: 0.58, bone: w.bone });
    const ref = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = vnorm(vcross(n, ref));
    const v = vnorm(vcross(n, u));
    part.groove(frameShape(torus(r * 0.9, r * 0.15).rot(Math.PI / 2, 0, 0), p, u, v, n),
      { width: r * 0.2, depth: r * 0.1, k: 0.004, mat: 1, color: [0.25, 0.1, 0.1], rough: 0.8, bone: w.bone });
    if (w.expose) {
      part.add(capsule([p[0] - r * 0.5, p[1], p[2]], [p[0] + r * 0.5, p[1], p[2]], r * 0.12), { k: 0.004, mat: 16, color: [0.75, 0.7, 0.6], rough: 0.4, bone: w.bone });
    }
  }
}
