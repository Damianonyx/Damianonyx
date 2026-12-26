// The Brute: a fire-fighter turned inside out by the outbreak.
// Offline SDF sculpt. Metres, Y up, +Z front, left = +X. Bind = A-pose.
//
// Performance notes (the draft took ~70 s):
//   * every shape handed to Part must carry a FINITE centre/radius so the
//     mesher's bounding-sphere prune can reject it. `fn()` with R=Infinity is
//     evaluated at every voxel -- never used here.
//   * muscle strands, teeth, bone shards and tumours are merged into a single
//     bounded `combine()` op instead of dozens of separate ops.
//   * smooth-union radii on the large masses are kept small (0.02..0.035) so
//     pruning stays effective; detail is added with grooves + one cheap
//     displacement pass rather than with more primitives.
//   * voxel res 0.011 (draft 0.0075) with a 30k tri budget: the silhouette is
//     carried by the large forms, not by voxel density.
import {
  TAU, clamp, lerp, smin, smax,
  sphere, ellipsoid, capsule, cone, box, cyl, torus, tube,
  fn, noise3, fbm3, ridge3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';
import { HUMANOID, scaleSkeleton } from '../skeleton.mjs';
import { buildBody, buildHand, buildBoot, carveWounds } from './_human.mjs';

// ---------------------------------------------------------------------------
// palette: soot-dark, desaturated, wet.  LINEAR 0..1 -- the writer encodes to
// sRGB, so these are the sRGB targets converted once, here.
const S2L = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const C = (r, g, b) => [S2L(r), S2L(g), S2L(b)];
const SKIN = C(0.40, 0.36, 0.32);       // dead grey-olive skin
const SKIN_DARK = C(0.29, 0.25, 0.22);
const FLESH = C(0.30, 0.062, 0.055);    // wet raw meat
const FLESH_DARK = C(0.16, 0.028, 0.026);
const BONE = C(0.52, 0.47, 0.36);       // brown-ivory, stained
const BONE_DARK = C(0.36, 0.31, 0.22);
// the turnout coat is gone: what is left is a fire-fighter's leather apron,
// tan on the chest, darker and blood-soaked on the skirt.
const COAT = C(0.47, 0.36, 0.25);       // leather apron, chest
const COAT_DARK = C(0.26, 0.18, 0.13);  // leather apron, skirt / collar
const REFLECT = C(0.40, 0.38, 0.24);    // dull grey-yellow retro band
const TROUSER = C(0.24, 0.24, 0.25);    // soot-grey trousers
const BOOT = C(0.085, 0.075, 0.065);
const HAIR = C(0.05, 0.042, 0.034);
const BRUISE = C(0.235, 0.170, 0.270);  // violet bruise
const BRUISE_DK = C(0.150, 0.105, 0.185);
const BLOOD_DK = C(0.200, 0.045, 0.040); // dried dark red

// ---------------------------------------------------------------------------
// tiny vector helpers (plain arrays; offline, allocation is fine)
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vlerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function vcross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vnorm(a) { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function sr(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

// oriented primitive: local x->ax, y->ay, z->az, centred at origin.
// Bounded: c = origin, R = base.R (the base is always a bounded primitive).
function frameShape(base, origin, ax, ay, az) {
  return fn(function (x, y, z) {
    const px = x - origin[0], py = y - origin[1], pz = z - origin[2];
    return base.dist(px * ax[0] + py * ax[1] + pz * ax[2],
      px * ay[0] + py * ay[1] + pz * ay[2],
      px * az[0] + py * az[1] + pz * az[2]);
  }, origin, base.R);
}

// ring (torus) whose axis is `axis`, centred at `center`.
function ringShape(R, r, center, axis) {
  const d = vnorm(axis);
  const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const ax = vnorm(vcross(d, ref));
  const az = vnorm(vcross(ax, d));
  return frameShape(torus(R, r), center, ax, d, az);
}

// smooth union of bounded shapes folded into ONE bounded op.
function combine(shapes, k) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    let bb = s.bb;
    if (!bb && s.R !== Infinity && s.c) bb = [s.c[0] - s.R, s.c[1] - s.R, s.c[2] - s.R, s.c[0] + s.R, s.c[1] + s.R, s.c[2] + s.R];
    if (!bb) continue;
    if (bb[0] < mnx) mnx = bb[0]; if (bb[1] < mny) mny = bb[1]; if (bb[2] < mnz) mnz = bb[2];
    if (bb[3] > mxx) mxx = bb[3]; if (bb[4] > mxy) mxy = bb[4]; if (bb[5] > mxz) mxz = bb[5];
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

// base minus cutter, still bounded by base (cutter only removes).
function cut(base, cutter) {
  return fn(function (x, y, z) {
    return Math.max(base.dist(x, y, z), -cutter.dist(x, y, z));
  }, base.c, base.R);
}

// scaleSkeleton visits head then tail of every source bone; keep the source
// array reference so the two destinations are unambiguous.
function remapHumanoid(positions, tails) {
  const source = new Map();
  for (let i = 0; i < HUMANOID.length; i++) source.set(HUMANOID[i].name, HUMANOID[i]);
  return scaleSkeleton(HUMANOID, (name, p) => {
    const b = source.get(name);
    if (!b) return [p[0], p[1], p[2]];
    const q = (p === b.tail ? tails : positions)[name];
    return q ? [q[0], q[1], q[2]] : [p[0], p[1], p[2]];
  });
}

// ---------------------------------------------------------------------------
// secondary anatomy ----------------------------------------------------------
// A muscle belly: core cone + three offset strands, merged into one bounded op.
function muscle(part, a, b, r, color, bone) {
  const d = vnorm(vsub(b, a));
  const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = vnorm(vcross(d, ref));
  const w = vnorm(vcross(d, u));
  const shapes = [cone(a, b, r * 0.60, r * 0.42)];
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * TAU + 0.4;
    const off = vadd(vscale(u, Math.cos(ang) * r * 0.50), vscale(w, Math.sin(ang) * r * 0.50));
    const p0 = vadd(a, vscale(off, 0.40));
    const p1 = vadd(vlerp(a, b, 0.50), off);
    const p2 = vadd(b, vscale(off, 0.30));
    shapes.push(tube([p0, p1, p2], [r * 0.26, r * 0.44, r * 0.16], 0.006));
  }
  part.add(combine(shapes, 0.012), { mat: 2, color, rough: 0.18, k: 0.012, bone });
}

// raised vein: one bounded tube op, sunk into the skin by a wide smooth union.
function vein(part, points, r, bone, color) {
  part.add(tube(points, r, 0.012), { mat: 1, color, rough: 0.24, k: 0.022, bone });
}

// broken bone growth bursting through torn skin: swollen flesh rim, torn skin
// lip, then three layered irregular shards with broken flat tips. 3 ops total.
function boneGrowth(part, base, dir, len, r, bone, seed) {
  const d = vnorm(dir);
  const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const ax = vnorm(vcross(d, ref));
  const az = vnorm(vcross(ax, d));
  // swollen, wet flesh rim around the wound
  part.add(ringShape(r * 1.20, r * 0.34, base, d), { mat: 2, color: FLESH, rough: 0.18, k: 0.012, bone });
  // torn skin lip rolled outward
  part.add(ringShape(r * 1.55, r * 0.15, vadd(base, vscale(d, -0.012)), d), { mat: 1, color: SKIN_DARK, rough: 0.30, k: 0.010, bone });
  // layered shards
  const shards = [];
  for (let i = 0; i < 3; i++) {
    const t = i / 2;
    const ang = seed * 1.7 + i * 2.3;
    const bend = vadd(vscale(ax, Math.cos(ang) * 0.38), vscale(az, Math.sin(ang) * 0.38));
    const dd = vnorm(vadd(d, bend));
    const L = len * (1 - 0.26 * t) * (0.82 + 0.36 * sr(seed + i));
    const b0 = vadd(base, vscale(d, 0.012 * i));
    const mid = vadd(b0, vscale(dd, L * 0.55));
    const tip = vadd(b0, vscale(dd, L));
    const rr = r * (0.88 - 0.22 * t);
    shards.push(cone(b0, mid, rr, rr * 0.60));
    shards.push(cone(mid, tip, rr * 0.60, rr * 0.16));
    shards.push(box(rr * 0.55, rr * 0.34, rr * 0.55, 0.004).at(tip[0], tip[1], tip[2]));
  }
  part.add(combine(shards, 0.006), { mat: 16, color: BONE, rough: 0.33, k: 0.008, bone });
}

// irregular tumour cluster: one bounded skin op + one flesh ulcer.
function tumour(part, c, r, bone, seed) {
  const shapes = [];
  for (let i = 0; i < 4; i++) {
    const a = sr(seed + i) * TAU, e = (sr(seed + i + 9) - 0.5) * 1.2;
    const off = [Math.cos(a) * r * 0.5, Math.sin(e) * r * 0.5, Math.sin(a) * r * 0.5];
    const rr = r * (0.45 + 0.40 * sr(seed + i + 3));
    shapes.push(ellipsoid(rr, rr * (0.7 + 0.5 * sr(seed + i + 5)), rr)
      .at(c[0] + off[0], c[1] + off[1], c[2] + off[2]));
  }
  part.add(combine(shapes, 0.010), { mat: 1, color: SKIN, rough: 0.28, k: 0.012, bone });
  part.add(ellipsoid(r * 0.40, r * 0.30, r * 0.40).at(c[0], c[1] + r * 0.30, c[2] + r * 0.20),
    { mat: 2, color: FLESH, rough: 0.14, k: 0.008, bone });
}

// a row of individual teeth merged into one bounded op.
function teethRow(part, y, z, halfW, n, w, h, d, bone, color, seed, arc) {
  const shapes = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const x = lerp(-halfW, halfW, t);
    const zz = z + (arc || 0) * Math.cos((t - 0.5) * Math.PI);
    const j = (sr(seed + i) - 0.5) * 0.004;
    shapes.push(box(w, h * (0.8 + 0.4 * sr(seed + i + 4)), d, 0.0012)
      .rot(j * 6, j * 4, j * 3).at(x, y + j, zz));
  }
  part.add(combine(shapes, 0.0015), { mat: 16, color, rough: 0.32, k: 0.002, bone });
}

// ---------------------------------------------------------------------------
// head: small, forward-heavy, half swallowed by the traps.
function bruteHead(part) {
  // The whole head is authored in a local frame and then dropped 45 mm and
  // pushed 45 mm forward, matching the new neck/chest skeleton.
  const HY = -0.045, HZ = 0.045;
  const at = (x, y, z) => [x, y + HY, z + HZ];
  const A = (shape, o) => part.add(shape, Object.assign({ mat: 1, color: SKIN, rough: 0.28, k: 0.012, bone: 'head' }, o));
  const S = (shape, o) => part.sub(shape, Object.assign({ k: 0.006, mat: 1, color: SKIN_DARK, rough: 0.45, bone: 'head' }, o));
  const Gr = (shape, o) => part.groove(shape, Object.assign({ k: 0.004, width: 0.005, depth: 0.004, mat: 1, color: SKIN_DARK, rough: 0.5, bone: 'head' }, o));

  // cranium -- deliberately small relative to the shoulder mass
  A(ellipsoid(0.092, 0.125, 0.100).at(...at(0, 2.12, 0.21)), { k: 0.022 });
  A(ellipsoid(0.075, 0.050, 0.060).at(...at(0, 2.16, 0.27)), { k: 0.018 });
  A(ellipsoid(0.080, 0.100, 0.070).at(...at(0, 2.10, 0.14)), { k: 0.020 });
  A(ellipsoid(0.050, 0.050, 0.040).at(...at(0, 2.03, 0.13)), { k: 0.015, bone: 'neck' });
  // heavy brow
  A(cone(at(-0.070, 2.150, 0.300), at(0.070, 2.150, 0.300), 0.014, 0.014), { k: 0.010 });
  for (const sgn of [1, -1]) {
    A(ellipsoid(0.022, 0.013, 0.014).at(...at(sgn * 0.040, 2.158, 0.300)), { k: 0.008 });
  }
  // LEFT eye: open, sunken, wet
  S(sphere(0.020).at(...at(0.040, 2.130, 0.305)), { mat: 1, color: [0.017, 0.010, 0.010], rough: 0.5 });
  A(sphere(0.011).at(...at(0.040, 2.130, 0.298)), { mat: 14, color: [0.010, 0.005, 0.001], rough: 0.06, k: 0.003 });
  A(ellipsoid(0.018, 0.006, 0.014).at(...at(0.040, 2.142, 0.300)), { k: 0.004 });
  A(ellipsoid(0.018, 0.005, 0.014).at(...at(0.040, 2.118, 0.300)), { k: 0.004 });
  // RIGHT eye: swollen shut -- a fused, weeping lid
  S(sphere(0.017).at(...at(-0.040, 2.130, 0.305)), { mat: 2, color: FLESH_DARK, rough: 0.2 });
  A(ellipsoid(0.027, 0.021, 0.019).rot(0, 0, -0.15).at(...at(-0.040, 2.130, 0.300)), { mat: 1, color: SKIN, rough: 0.24, k: 0.008 });
  A(ellipsoid(0.020, 0.012, 0.012).at(...at(-0.040, 2.126, 0.312)), { mat: 2, color: FLESH, rough: 0.14, k: 0.005 });
  Gr(capsule(at(-0.058, 2.130, 0.312), at(-0.022, 2.130, 0.312), 0.0025), { width: 0.004, depth: 0.003, mat: 2, color: FLESH_DARK, rough: 0.2 });
  // nose
  A(cone(at(0, 2.130, 0.310), at(0, 2.070, 0.345), 0.012, 0.018), { k: 0.010 });
  A(sphere(0.014).at(...at(0, 2.068, 0.345)), { k: 0.008 });
  for (const sgn of [1, -1]) {
    A(ellipsoid(0.010, 0.008, 0.010).at(...at(sgn * 0.014, 2.064, 0.330)), { k: 0.006 });
    S(sphere(0.0045).at(...at(sgn * 0.009, 2.058, 0.340)), { mat: 1, color: [0.010, 0.005, 0.004], rough: 0.7 });
  }
  // cheekbones / hollow cheeks / maxilla
  for (const sgn of [1, -1]) {
    A(ellipsoid(0.026, 0.016, 0.020).rot(0, 0, sgn * 0.3).at(...at(sgn * 0.052, 2.095, 0.270)), { k: 0.014 });
    A(ellipsoid(0.028, 0.032, 0.024).at(...at(sgn * 0.042, 2.060, 0.275)), { k: 0.014 });
    S(ellipsoid(0.016, 0.020, 0.016).at(...at(sgn * 0.050, 2.075, 0.285)), { mat: 1, color: SKIN_DARK, rough: 0.5, k: 0.008 });
  }
  A(ellipsoid(0.045, 0.028, 0.032).at(...at(0, 2.060, 0.285)), { k: 0.014 });
  // ears
  for (const sgn of [1, -1]) {
    A(ellipsoid(0.010, 0.026, 0.016).rot(0, 0, sgn * 0.2).at(...at(sgn * 0.094, 2.110, 0.200)), { k: 0.008 });
    S(ellipsoid(0.006, 0.014, 0.009).at(...at(sgn * 0.098, 2.110, 0.206)), { mat: 1, color: SKIN_DARK, rough: 0.6, k: 0.004 });
  }
  // jaw + open mouth
  A(ellipsoid(0.075, 0.050, 0.070).at(...at(0, 2.020, 0.280)), { k: 0.016, bone: 'jaw' });
  A(tube([at(-0.070, 2.060, 0.250), at(-0.050, 2.010, 0.300), at(0, 1.995, 0.330), at(0.050, 2.010, 0.300), at(0.070, 2.060, 0.250)],
    [0.014, 0.017, 0.019, 0.017, 0.014], 0.010), { k: 0.014, bone: 'jaw' });
  S(ellipsoid(0.055, 0.030, 0.040).at(...at(0, 2.055, 0.320)), { mat: 2, color: FLESH_DARK, rough: 0.16, bone: 'jaw', k: 0.006 });
  // exposed teeth: upper row fixed to the skull, lower row on the jaw
  teethRow(part, 2.078 + HY, 0.338 + HZ, 0.040, 8, 0.0055, 0.011, 0.004, 'head', BONE, 3.1, 0.008);
  teethRow(part, 2.040 + HY, 0.332 + HZ, 0.036, 7, 0.0052, 0.010, 0.004, 'jaw', BONE_DARK, 7.7, 0.007);
  // torn lip / gum line
  A(tube([at(-0.045, 2.082, 0.330), at(0, 2.086, 0.340), at(0.045, 2.082, 0.330)], [0.004, 0.005, 0.004], 0.003),
    { mat: 2, color: FLESH, rough: 0.16, k: 0.004, bone: 'head' });
  // patchy scalp hair + a bony crest
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * 0.026;
    A(tube([at(x, 2.215, 0.180), at(x * 1.1, 2.245, 0.120), at(x * 1.2, 2.190, 0.080)], [0.008, 0.006, 0.002], 0.004),
      { mat: 15, color: HAIR, rough: 0.62, k: 0.004 });
  }
  A(ellipsoid(0.030, 0.060, 0.022).at(...at(0, 2.200, 0.160)), { mat: 16, color: BONE_DARK, rough: 0.36, k: 0.008 });
  // thick neck, mostly buried in the traps
  A(cone(at(0, 1.900, 0.090), at(0, 2.020, 0.200), 0.130, 0.095), { k: 0.030, bone: 'neck' });
  for (const sgn of [1, -1]) {
    A(cone(at(sgn * 0.050, 1.930, 0.150), at(sgn * 0.020, 2.010, 0.230), 0.014, 0.010), { k: 0.010, bone: 'neck' });
  }
}

// ---------------------------------------------------------------------------
// paint: soot, wet sheen, stained bone, dirt gradient.
function paintBrute(x, y, z, v) {
  if (!v) return;
  const m = v.mat;
  const n = fbm3(x * 8, y * 8, z * 8, 3) * 0.5 + 0.5;
  const fine = noise3(x * 62, y * 62, z * 62);
  if (m === 0 || m === 1) {
    let r = v.r, g = v.g, b = v.b;
    // broad violet bruising, then the dark red of a resolved haematoma
    const bruise = Math.max(0, fbm3(x * 12 + 7, y * 12, z * 12, 3) - 0.03);
    r = lerp(r, BRUISE[0], bruise * 0.85);
    g = lerp(g, BRUISE[1], bruise * 0.90);
    b = lerp(b, BRUISE[2], bruise * 0.80);
    const vr = ridge3(x * 34, y * 34, z * 34, 3);
    if (vr > 0.70) {
      const t = clamp((vr - 0.70) * 1.8, 0, 1) * 0.45;
      r = lerp(r, BRUISE_DK[0], t); g = lerp(g, BRUISE_DK[1], t); b = lerp(b, BRUISE_DK[2], t);
    }
    // shoulders, elbows and knuckles: the joints take the worst of it
    const joint = Math.max(
      Math.exp(-Math.pow((Math.abs(x) - 0.44) / 0.17, 2) - Math.pow((y - 1.90) / 0.17, 2)),
      Math.exp(-Math.pow((Math.abs(x) - 0.71) / 0.13, 2) - Math.pow((y - 1.43) / 0.13, 2)),
      Math.exp(-Math.pow((Math.abs(x) - 0.95) / 0.16, 2) - Math.pow((y - 0.60) / 0.20, 2)));
    const jt = clamp(joint * (0.45 + 0.55 * n), 0, 1) * 0.75;
    r = lerp(r, BRUISE[0], jt * 0.55); g = lerp(g, BRUISE[1], jt * 0.55); b = lerp(b, BRUISE[2], jt * 0.55);
    const jd = clamp(joint * Math.max(0, fbm3(x * 26, y * 26, z * 26, 3) - 0.10) * 1.6, 0, 1) * 0.6;
    r = lerp(r, BLOOD_DK[0], jd); g = lerp(g, BLOOD_DK[1], jd); b = lerp(b, BLOOD_DK[2], jd);
    const dirt = Math.max(0, 1 - y / 1.15) * (0.25 + 0.75 * n);
    r = lerp(r, 0.017, dirt * 0.40); g = lerp(g, 0.012, dirt * 0.40); b = lerp(b, 0.007, dirt * 0.40);
    v.r = clamp(r + fine * 0.004, 0, 1); v.g = clamp(g + fine * 0.003, 0, 1); v.b = clamp(b + fine * 0.003, 0, 1);
    v.rough = clamp((v.rough === undefined ? 0.30 : v.rough) - 0.06 + fine * 0.030, 0.10, 0.75);
  } else if (m === 2) {
    const t = 0.10 + 0.16 * n;
    v.r = clamp(v.r * (0.80 + t), 0, 1); v.g = clamp(v.g * 0.80, 0, 1); v.b = clamp(v.b * 0.82, 0, 1);
    v.rough = clamp(0.09 + fine * 0.030, 0.05, 0.22);
  } else if (m === 3 || m === 21 || m === 5) {
    // leather apron: sun-faded grain, ground-in soot, and blood that has
    // soaked in and dried to a dark matte brown-red
    const stain = Math.max(0, fbm3(x * 15, y * 15, z * 15, 3) - 0.12);
    const soot = Math.max(0, fbm3(x * 5 + 3, y * 5, z * 5, 2) - 0.30);
    r = clamp(v.r * (0.80 + n * 0.20) - stain * 0.030 - soot * 0.020, 0, 1);
    g = clamp(v.g * (0.78 + n * 0.18) - stain * 0.024 - soot * 0.018, 0, 1);
    b = clamp(v.b * (0.76 + n * 0.18) - stain * 0.016 - soot * 0.014, 0, 1);
    const blood = Math.max(0, fbm3(x * 11 + 21, y * 11, z * 11, 3) - 0.22);
    const bt = clamp(blood * 1.5, 0, 1) * 0.75;
    r = lerp(r, BLOOD_DK[0], bt); g = lerp(g, BLOOD_DK[1], bt); b = lerp(b, BLOOD_DK[2], bt);
    v.rough = clamp((v.rough === undefined ? 0.7 : v.rough) + stain * 0.15 + bt * 0.10, 0.35, 0.95);
  } else if (m === 16) {
    const blood = Math.max(0, fbm3(x * 20, y * 20, z * 20, 3) - 0.20);
    v.r = clamp(v.r - blood * 0.070, 0, 1); v.g = clamp(v.g - blood * 0.080, 0, 1); v.b = clamp(v.b - blood * 0.070, 0, 1);
    v.rough = clamp(0.28 + fine * 0.06, 0.18, 0.48);
  } else if (m === 11) {
    v.rough = clamp(0.30 + fine * 0.08, 0.20, 0.55);
  }
}

// ---------------------------------------------------------------------------
export function build() {
  // skeleton: hunched, neck thrust forward, head small and low between traps.
  // The shoulder line used to be one straight horizontal bar at y 1.86-1.99.
  // It is now sloped ~12 deg down from the acromion (0.34, 1.965) to the
  // deltoid insertion (0.50, 1.93), the clavicle runs forward and UP from the
  // sternum, and the neck is dropped and thrust further forward so the small
  // head sits down between the traps instead of on top of them.
  const P = {
    hips: [0, 1.16, 0], spine: [0, 1.34, -0.01], chest: [0, 1.62, -0.02],
    neck: [0, 1.885, 0.115], head: [0, 1.955, 0.245], jaw: [0, 2.000, 0.300],
    clavL: [0.05, 1.800, 0.105], upperArmL: [0.42, 1.845, 0], forearmL: [0.72, 1.46, 0.015],
    handL: [0.96, 1.02, 0.035], fingersL: [1.04, 0.86, 0.055],
    clavR: [-0.05, 1.800, 0.105], upperArmR: [-0.42, 1.845, 0], forearmR: [-0.70, 1.40, 0.02],
    handR: [-0.88, 0.79, 0.045], fingersR: [-0.94, 0.63, 0.075],
    thighL: [0.19, 1.10, 0], shinL: [0.22, 0.60, 0.01], footL: [0.23, 0.12, -0.02], toeL: [0.24, 0.035, 0.14],
    thighR: [-0.19, 1.10, 0], shinR: [-0.22, 0.60, 0.01], footR: [-0.23, 0.12, -0.02], toeR: [-0.24, 0.035, 0.14],
  };
  const T = {
    hips: [0, 1.34, -0.01], spine: [0, 1.62, -0.02], chest: [0, 1.955, 0.115],
    neck: [0, 1.955, 0.245], head: [0, 2.255, 0.285], jaw: [0, 1.915, 0.415],
    clavL: [0.42, 1.845, 0], upperArmL: [0.72, 1.46, 0.015], forearmL: [0.96, 1.02, 0.035],
    handL: [1.04, 0.86, 0.055], fingersL: [1.10, 0.70, 0.075],
    clavR: [-0.42, 1.845, 0], upperArmR: [-0.70, 1.40, 0.02], forearmR: [-0.88, 0.79, 0.045],
    handR: [-0.94, 0.63, 0.075], fingersR: [-0.98, 0.49, 0.11],
    thighL: [0.22, 0.60, 0.01], shinL: [0.23, 0.12, -0.02], footL: [0.24, 0.035, 0.14], toeL: [0.25, 0.02, 0.29],
    thighR: [-0.22, 0.60, 0.01], shinR: [-0.23, 0.12, -0.02], footR: [-0.24, 0.035, 0.14], toeR: [-0.25, 0.02, 0.29],
  };
  const skel = remapHumanoid(P, T);
  const sculpt = new Sculpt('brute', {
    skeleton: skel,
    boneRadius: { upperArmR: 0.17, forearmR: 0.19, handR: 0.16, fingersR: 0.12, thighL: 0.13, thighR: 0.13, chest: 0.25 },
    sockets: {
      head: { bone: 'head', pos: [0, 0.10, 0.04] },
      mouth: { bone: 'jaw', pos: [0, -0.02, 0.10] },
      handL: { bone: 'handL', pos: [0.035, -0.065, 0.015] },
      handR: { bone: 'handR', pos: [-0.025, -0.09, 0.02] },
    },
    // shoulder / neck masses are re-authored below; the auto-weight radius on
    // the chest is what keeps the sloped traps from snapping to the spine.
    aoScale: 1.12,
    extra: { height: 2.30, shoulderWidth: 1.25 },
  });
  const body = sculpt.part('brute', { res: 0.011, tris: 30000, simplifyError: 0.006, weightSoft: 0.030, bone: 'hips' });

  // =========================================================================
  // 1. LARGE FORMS -- torso, hunched back, massive traps, heavy limbs.
  // =========================================================================
  buildBody(body, {
    skel, seed: 41, mat: 1, color: SKIN, rough: 0.29,
    build: { muscle: 0.90, fat: 0.22, gaunt: 0.12 },
    parts: { arms: false },
  });

  // barrel torso (the field the coat wraps against)
  const torso = tube([[0, 1.10, -0.005], [0, 1.40, 0], [0, 1.72, 0.015], [0, 1.90, 0.06]],
    [0.25, 0.36, 0.34, 0.25], 0.05).stretch(1, 1, 0.68);
  body.add(torso, { mat: 1, color: SKIN, rough: 0.28, k: 0.030, bone: 'spine' });
  body.add(ellipsoid(0.31, 0.25, 0.22).at(0, 1.28, 0.015), { mat: 1, color: SKIN, rough: 0.27, k: 0.030, bone: 'spine' });
  body.add(ellipsoid(0.34, 0.25, 0.23).at(0, 1.67, 0.015), { mat: 1, color: SKIN, rough: 0.26, k: 0.030, bone: 'chest' });
  // hunched upper back -- the hump that carries the traps
  body.add(ellipsoid(0.30, 0.18, 0.20).at(0, 1.905, -0.10), { mat: 1, color: SKIN, rough: 0.28, k: 0.030, bone: 'chest' });
  body.add(ellipsoid(0.150, 0.115, 0.150).at(0, 1.985, -0.055), { mat: 1, color: SKIN, rough: 0.28, k: 0.026, bone: 'chest' });

  // ---- sloped shoulder girdle -------------------------------------------
  // The old version put a 0.20-radius cone from (0.03,1.90) to (0.50,1.99)
  // plus a 0.26 x 0.16 ellipsoid at (0.30,1.99): two horizontal bars that
  // fused into one flat shelf.  Now the whole girdle is built from primitives
  // whose long axis IS the 12-degree slope, so the silhouette reads as
  // trapezius -> acromion -> deltoid, with the clavicle running forward.
  const SLOPE = 0.215;                       // tan(12 deg)
  const acromion = [0.335, 1.965, 0.005];    // top of the shoulder
  const deltIns = [0.505, 1.965 - SLOPE * 0.170, 0.0];
  for (const sgn of [1, -1]) {
    const A = [sgn * acromion[0], acromion[1], acromion[2]];
    const D = [sgn * deltIns[0], deltIns[1], deltIns[2]];
    // trapezius: sternum / nape -> acromion, sloping down and out
    body.add(cone([sgn * 0.045, 1.880, 0.075], A, 0.150, 0.118),
      { mat: 1, color: SKIN, rough: 0.27, k: 0.028, bone: 'chest' });
    // the upper fibres of the trapezius, a second thinner sheet behind the
    // first so the slope has a ridge rather than a smooth ramp
    body.add(cone([sgn * 0.030, 1.930, -0.045], [sgn * 0.300, 1.955, -0.030], 0.105, 0.082),
      { mat: 1, color: SKIN, rough: 0.27, k: 0.024, bone: 'chest' });
    // acromion cap: the bony knob at the top of the shoulder
    body.add(ellipsoid(0.098, 0.082, 0.098).at(A[0], A[1] - 0.012, A[2]),
      { mat: 1, color: SKIN, rough: 0.26, k: 0.022, bone: 'chest' });
    // deltoid: a mass whose long axis follows the slope, capped over the
    // shoulder joint and inserting on the humerus
    body.add(cone([sgn * 0.300, 1.930, 0.0], [sgn * 0.520, 1.880, 0.0], 0.135, 0.105),
      { mat: 1, color: SKIN, rough: 0.26, k: 0.026, bone: 'upperArm' + (sgn > 0 ? 'L' : 'R') });
    body.add(ellipsoid(0.115, 0.135, 0.115).at(sgn * 0.430, 1.905, 0.0),
      { mat: 1, color: SKIN, rough: 0.26, k: 0.024, bone: 'upperArm' + (sgn > 0 ? 'L' : 'R') });
    // clavicle: a forward-and-up strut from the sternum to the acromion,
    // visible as a ridge in front of the trapezius
    body.add(cone([sgn * 0.030, 1.790, 0.130], [sgn * 0.320, 1.930, 0.075], 0.030, 0.026),
      { mat: 1, color: SKIN, rough: 0.28, k: 0.018, bone: 'clav' + (sgn > 0 ? 'L' : 'R') });
    // sternocleidomastoid: nape -> behind the ear, framing the dropped neck
    body.add(cone([sgn * 0.055, 1.870, 0.150], [sgn * 0.030, 1.960, 0.235], 0.026, 0.018),
      { mat: 1, color: SKIN, rough: 0.28, k: 0.014, bone: 'neck' });
  }
  // neck: dropped 35 mm and thrust 25 mm further forward than before, so the
  // head sits down between the traps rather than on top of them
  body.add(cone([0, 1.830, 0.085], [0, 2.010, 0.225], 0.150, 0.108), { mat: 1, color: SKIN, rough: 0.26, k: 0.028, bone: 'neck' });
  body.add(ellipsoid(0.130, 0.090, 0.130).at(0, 1.900, 0.130), { mat: 1, color: SKIN, rough: 0.26, k: 0.024, bone: 'neck' });

  bruteHead(body);

  // =========================================================================
  // 2. ARMS -- left still human but huge; right arm tumour-ridden, ending in a
  //    fused bone club below the knee.
  // =========================================================================
  const uaL = P.upperArmL, faL = P.forearmL, haL = P.handL;
  body.add(ellipsoid(0.15, 0.18, 0.15).at(uaL[0], uaL[1] - 0.035, uaL[2]), { mat: 1, color: SKIN, rough: 0.27, k: 0.028, bone: 'upperArmL' });
  body.add(cone(uaL, faL, 0.125, 0.095), { mat: 1, color: SKIN, rough: 0.26, k: 0.028, bone: 'upperArmL' });
  body.add(cone(faL, haL, 0.105, 0.065), { mat: 1, color: SKIN, rough: 0.25, k: 0.026, bone: 'forearmL' });
  muscle(body, uaL, faL, 0.13, [0.34, 0.075, 0.065], 'upperArmL');
  muscle(body, faL, haL, 0.10, [0.32, 0.070, 0.060], 'forearmL');
  buildHand(body, 'L', { skel, pose: 'grip', scale: 1.12, mat: 1, color: SKIN, rough: 0.25, seed: 12 });

  // right arm
  const uaR = P.upperArmR, faR = P.forearmR, haR = P.handR;
  body.add(ellipsoid(0.20, 0.23, 0.19).at(uaR[0], uaR[1] - 0.06, uaR[2]), { mat: 1, color: SKIN, rough: 0.25, k: 0.032, bone: 'upperArmR' });
  body.add(cone(uaR, faR, 0.18, 0.20), { mat: 1, color: SKIN, rough: 0.24, k: 0.032, bone: 'upperArmR' });
  body.add(cone(faR, haR, 0.20, 0.145), { mat: 1, color: SKIN, rough: 0.23, k: 0.032, bone: 'forearmR' });
  muscle(body, uaR, faR, 0.19, [0.35, 0.070, 0.062], 'upperArmR');
  muscle(body, faR, haR, 0.18, [0.33, 0.060, 0.055], 'forearmR');

  // tumours along the right arm
  tumour(body, [-0.50, 1.72, 0.10], 0.085, 'upperArmR', 2.2);
  tumour(body, [-0.60, 1.55, 0.12], 0.070, 'upperArmR', 5.5);
  tumour(body, [-0.72, 1.30, 0.14], 0.080, 'forearmR', 8.1);
  tumour(body, [-0.80, 1.05, 0.12], 0.065, 'forearmR', 11.4);
  tumour(body, [-0.86, 0.86, 0.10], 0.055, 'handR', 14.9);

  // the fused club: layered bone masses + stretched skin + knuckles + stubs.
  {
    const C = [-0.955, 0.560, 0.090];
    // stretched skin envelope over the top of the club
    body.add(ellipsoid(0.185, 0.235, 0.170).rot(0.08, 0, -0.15).at(C[0], C[1] + 0.02, C[2]),
      { mat: 1, color: SKIN, rough: 0.24, k: 0.030, bone: 'handR' });
    // fused bone core: irregular overlapping masses
    const core = [
      ellipsoid(0.150, 0.200, 0.140).rot(0.10, 0.2, -0.18).at(C[0], C[1], C[2]),
      ellipsoid(0.120, 0.160, 0.120).rot(-0.15, -0.3, 0.22).at(C[0] - 0.05, C[1] + 0.06, C[2] - 0.02),
      ellipsoid(0.110, 0.140, 0.110).rot(0.2, 0.4, 0.10).at(C[0] + 0.04, C[1] - 0.08, C[2] + 0.03),
      ellipsoid(0.090, 0.120, 0.090).rot(0, -0.2, -0.30).at(C[0] - 0.02, C[1] - 0.16, C[2] + 0.01),
    ];
    body.add(combine(core, 0.020), { mat: 16, color: BONE, rough: 0.32, k: 0.018, bone: 'handR' });
    // knuckles: a row of fused rounded masses at the front-bottom
    const knuck = [];
    for (let i = 0; i < 4; i++) {
      const x = C[0] + (i - 1.5) * 0.062;
      knuck.push(ellipsoid(0.040, 0.048, 0.045).at(x, C[1] - 0.155, C[2] + 0.115));
    }
    body.add(combine(knuck, 0.012), { mat: 16, color: BONE_DARK, rough: 0.36, k: 0.010, bone: 'handR' });
    // skin webbing stretched between the knuckles
    const web = [];
    for (let i = 0; i < 3; i++) {
      const x = C[0] + (i - 1) * 0.062;
      web.push(ellipsoid(0.030, 0.030, 0.030).at(x, C[1] - 0.135, C[2] + 0.100));
    }
    body.add(combine(web, 0.010), { mat: 1, color: SKIN_DARK, rough: 0.26, k: 0.010, bone: 'handR' });
    // fused finger stubs pointing down-forward
    const stubs = [];
    for (let i = 0; i < 3; i++) {
      const x = C[0] + (i - 1) * 0.070;
      const a = [x, C[1] - 0.170, C[2] + 0.120];
      const b = [x + (i - 1) * 0.010, C[1] - 0.250, C[2] + 0.165];
      stubs.push(cone(a, b, 0.030, 0.016));
    }
    body.add(combine(stubs, 0.010), { mat: 16, color: BONE, rough: 0.34, k: 0.010, bone: 'handR' });
    // tendons running from the forearm into the club
    for (let i = 0; i < 3; i++) {
      const x = haR[0] + (i - 1) * 0.045;
      body.add(tube([[x, haR[1] + 0.05, haR[2] + 0.03], [x - 0.03, 0.70, 0.07], [C[0] + (i - 1) * 0.05, C[1] + 0.16, C[2] + 0.06]],
        [0.014, 0.016, 0.010], 0.010), { mat: 1, color: SKIN_DARK, rough: 0.26, k: 0.014, bone: 'handR' });
    }
    // a couple of broken spikes off the club
    boneGrowth(body, [C[0] - 0.10, C[1] + 0.10, C[2] - 0.02], [-0.5, 0.6, -0.4], 0.16, 0.035, 'handR', 21.3);
  }

  // =========================================================================
  // 3. LEGS -- heavy, work trousers, boots.
  // =========================================================================
  for (const side of ['L', 'R']) {
    const sgn = side === 'L' ? 1 : -1;
    const th = P['thigh' + side], sh = P['shin' + side], ft = P['foot' + side];
    const upper = cone(th, sh, 0.155, 0.115);
    const lower = cone(sh, ft, 0.115, 0.075);
    body.add(upper, { mat: 1, color: SKIN, rough: 0.28, k: 0.028, bone: 'thigh' + side });
    body.add(lower, { mat: 1, color: SKIN, rough: 0.27, k: 0.026, bone: 'shin' + side });
    muscle(body, th, sh, 0.15, [0.32, 0.065, 0.058], 'thigh' + side);
    muscle(body, sh, ft, 0.105, [0.30, 0.058, 0.052], 'shin' + side);
    body.add(ellipsoid(0.12, 0.10, 0.10).at(sh[0], sh[1], sh[2] + 0.025), { mat: 16, color: BONE_DARK, rough: 0.34, k: 0.014, bone: 'shin' + side });
    // The trouser legs must NOT touch: if the two fields fuse below the crotch
    // the mesher builds one surface and its vertices get weights from both
    // legs, which is what dragged the hems into spikes.  Thighs keep their
    // mass (they are above the crotch and 0.38 m apart); everything below the
    // crotch is pulled in to r 0.128 -> 0.088 against a 0.45 m bone spread,
    // leaving ~0.19 m of clear air between the legs -- far more than the 2 cm
    // minimum -- even with the 9 mm cloth thickness and the 6 mm noise bias.
    const trouserBias = (x, y, z) => 0.006 * noise3(x * 20, y * 20, z * 20) - Math.max(0, 0.72 - y) * 0.035;
    const crotchY = 1.10;                       // hip joint height
    const legTaper = (y) => clamp((crotchY + 0.06 - y) / 0.14, 0, 1);
    const upperR0 = lerp(0.178, 0.128, legTaper(th[1]));
    const upperR1 = lerp(0.138, 0.088, legTaper(sh[1]));
    const lowR0 = lerp(0.135, 0.088, legTaper(sh[1]));
    const lowR1 = lerp(0.105, 0.070, legTaper(vlerp(sh, ft, 0.58)[1]));
    // NO bone: the trousers are part of the body field and auto-weight across
    // the knee (thigh -> shin) instead of freezing to one bone.
    body.wrap(cone(th, sh, upperR0, upperR1), {
      of: upper, bias: trouserBias, thick: 0.009, off: 0.004, k: 0.008,
      mat: 21, color: TROUSER, rough: 0.80,
    });
    body.wrap(cone(sh, vlerp(sh, ft, 0.58), lowR0, lowR1), {
      of: lower, bias: trouserBias, thick: 0.008, off: 0.004, k: 0.008,
      mat: 21, color: TROUSER, rough: 0.82,
    });
    // torn trouser hem: a ragged ring of flaps hanging off the trouser cuff.
    // Every flap is pinned to the SHIN OF ITS OWN SIDE -- a hem flap weighted
    // to the hips (or, worse, to the other leg) is exactly the failure that
    // stretched long spikes from one leg to the other while the brute walked.
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + 0.35;
      const rr = lowR1 + 0.004;
      const hx = sgn * 0.225 + Math.cos(a) * rr;
      const hz = 0.0 + Math.sin(a) * rr * 0.92;
      const hy = 0.400 + (sr(71 + i) - 0.5) * 0.030;
      body.add(box(0.052, 0.075 + 0.030 * sr(77 + i), 0.010, 0.004)
        .rot((sr(83 + i) - 0.5) * 0.5, a + Math.PI / 2, (sr(89 + i) - 0.5) * 0.6)
        .at(hx, hy, hz),
        { mat: 21, color: TROUSER, rough: 0.84, k: 0.004, bone: 'shin' + side });
    }
    // soot-stained reflective ankle band (torn)
    body.add(torus(0.094, 0.008).at(sgn * 0.225, 0.43, 0.0), { mat: 11, color: REFLECT, rough: 0.34, metal: 0.30, k: 0.004, bone: 'shin' + side });
    buildBoot(body, side, { skel, kind: 'combat', height: 0.15, color: BOOT });
  }

  // =========================================================================
  // 4. TURNOUT COAT -- the remains of a fire-fighter's coat. Dark burnt
  //    orange-brown, heavy fabric, strained open over the chest. Reflective
  //    bands are thin sewn strips 2 mm proud, dull grey-yellow, torn.
  // =========================================================================
  {
    // back + sides shell, open at the front (z > 0.08 removed)
    const vestRegion = tube([[0, 1.08, -0.005], [0, 1.40, 0], [0, 1.72, 0.015], [0, 1.91, 0.06]],
      [0.29, 0.405, 0.385, 0.29], 0.05).stretch(1, 1, 0.74);
    const frontCutter = box(1.6, 1.6, 1.2).at(0, 1.5, 1.28); // occupies z > 0.08
    const backRegion = cut(vestRegion, frontCutter);
    const vestBias = (x, y, z) => {
      let b = 0.006 * noise3(x * 18, y * 18, z * 18) + 0.004 * noise3(x * 40, y * 40, z * 40);
      if (y < 1.28) b -= 0.025 * (1.28 - y) / 0.25;
      b -= Math.max(0, noise3(x * 31 + 9, y * 31, z * 31) - 0.22) * 0.035;
      return b;
    };
    body.wrap(backRegion, {
      of: torso, bias: vestBias, thick: 0.010, off: 0.004, k: 0.008,
      mat: 3, color: COAT, rough: 0.80, bone: 'chest',
    });

    // coat shoulders (the bone growths burst through these)
    for (const sgn of [1, -1]) {
      body.add(ellipsoid(0.17, 0.12, 0.17).rot(0, 0, sgn * 0.2).at(sgn * 0.44, 1.96, 0.0),
        { mat: 3, color: COAT_DARK, rough: 0.82, k: 0.012, bone: 'chest' });
    }
    // collar, half torn away
    body.add(box(0.16, 0.07, 0.05, 0.012).rot(0.2, 0, 0).at(0.10, 1.98, 0.16), { mat: 3, color: COAT_DARK, rough: 0.82, k: 0.008, bone: 'chest' });
    body.add(box(0.10, 0.06, 0.04, 0.010).rot(0.3, 0.4, 0.2).at(-0.12, 1.97, 0.15), { mat: 3, color: COAT_DARK, rough: 0.82, k: 0.008, bone: 'chest' });

    // front panels, strained open: they hang at the sides of the chest,
    // rotated outward, with torn inner edges.
    for (const sgn of [1, -1]) {
      body.add(box(0.125, 0.30, 0.014, 0.008).rot(0.05, sgn * 0.42, sgn * 0.06).at(sgn * 0.215, 1.60, 0.215),
        { mat: 3, color: COAT, rough: 0.78, k: 0.008, bone: 'chest' });
      body.add(box(0.135, 0.26, 0.014, 0.008).rot(-0.05, sgn * 0.50, sgn * 0.05).at(sgn * 0.235, 1.30, 0.205),
        { mat: 3, color: COAT_DARK, rough: 0.82, k: 0.008, bone: 'spine' });
      // torn inner edge: a groove of raw flesh along the opening
      body.groove(capsule([sgn * 0.150, 1.78, 0.235], [sgn * 0.165, 1.16, 0.225], 0.006),
        { width: 0.014, depth: 0.010, k: 0.004, mat: 2, color: FLESH_DARK, rough: 0.18, bone: 'chest' });
    }

    // The apron is held by a leather bib strap over each shoulder and a
    // waist belt; the only reflective trim left is one torn band low on the
    // skirt, plus the vertical strip down the back.
    for (const sgn of [1, -1]) {
      body.add(tube([[sgn * 0.150, 1.880, 0.150], [sgn * 0.180, 1.960, 0.060], [sgn * 0.180, 1.980, -0.030], [sgn * 0.150, 1.900, -0.150]],
        [0.020, 0.022, 0.022, 0.020], 0.006),
        { mat: 3, color: COAT_DARK, rough: 0.80, k: 0.006, bone: 'chest' });
      body.add(box(0.034, 0.026, 0.010, 0.004).rot(0.1, sgn * 0.3, 0).at(sgn * 0.165, 1.800, 0.190),
        { mat: 11, color: [0.075, 0.072, 0.064], rough: 0.34, metal: 0.72, k: 0.003, bone: 'chest' });
    }
    // waist belt + buckle
    body.add(torus(0.300, 0.014).stretch(1, 1, 0.72).at(0, 1.235, 0.0),
      { mat: 8, color: [0.030, 0.022, 0.016], rough: 0.62, k: 0.004, bone: 'spine' });
    body.add(box(0.055, 0.038, 0.012, 0.005).at(0, 1.235, 0.222),
      { mat: 11, color: [0.085, 0.080, 0.070], rough: 0.32, metal: 0.78, k: 0.003, bone: 'spine' });
    // one torn reflective band low on the apron skirt
    {
      const y = 1.300;
      const band = torus(0.352, 0.007).stretch(1, 1, 0.70).at(0, y, 0.0);
      body.add(cut(band, frontCutter), { mat: 11, color: REFLECT, rough: 0.34, metal: 0.30, k: 0.004, bone: 'spine' });
      body.sub(box(0.05, 0.03, 0.05).at(0.18, y + 0.01, -0.20), { k: 0.004, mat: 3, color: COAT_DARK, rough: 0.85, bone: 'spine' });
      body.sub(box(0.04, 0.03, 0.05).at(-0.26, y - 0.01, -0.12), { k: 0.004, mat: 3, color: COAT_DARK, rough: 0.85, bone: 'spine' });
      for (const sgn of [1, -1]) {
        body.add(box(0.10, 0.022, 0.006, 0.003).rot(0.05, sgn * 0.42, sgn * 0.06).at(sgn * 0.215, y, 0.228),
          { mat: 11, color: REFLECT, rough: 0.34, metal: 0.30, k: 0.004, bone: 'spine' });
      }
    }
    // vertical reflective strip down the back
    body.add(box(0.030, 0.55, 0.006, 0.003).at(0, 1.52, -0.255), { mat: 11, color: REFLECT, rough: 0.36, metal: 0.28, k: 0.004, bone: 'chest' });

    // rivets down the apron front, and a torn strap end hanging off the belt
    for (let i = 0; i < 5; i++) {
      const y = 1.42 + i * 0.085;
      body.add(cyl(0.004, 0.0045, 0.002).rot(Math.PI / 2, 0, 0).at(0.150, y, 0.238),
        { mat: 11, color: [0.085, 0.080, 0.070], rough: 0.30, metal: 0.80, k: 0.002, bone: 'chest' });
    }
    body.add(box(0.012, 0.09, 0.004, 0.002).rot(0.3, 0.2, 0.5).at(-0.165, 1.180, 0.250), { mat: 5, color: [0.012, 0.009, 0.005], rough: 0.85, k: 0.003, bone: 'spine' });
    body.add(box(0.012, 0.07, 0.004, 0.002).rot(-0.2, -0.3, -0.4).at(0.160, 1.160, 0.245), { mat: 5, color: [0.012, 0.009, 0.005], rough: 0.85, k: 0.003, bone: 'spine' });
  }

  // =========================================================================
  // 5. BONE GROWTHS -- broken, layered, bursting through torn skin at the
  //    shoulders (not party horns). Irregular, brown-ivory, swollen rims.
  // =========================================================================
  boneGrowth(body, [0.44, 1.975, -0.01], [0.55, 0.75, -0.20], 0.26, 0.075, 'chest', 3.3);
  boneGrowth(body, [0.50, 1.945, 0.06], [0.70, 0.55, 0.30], 0.18, 0.055, 'chest', 6.6);
  boneGrowth(body, [-0.44, 1.975, -0.01], [-0.55, 0.75, -0.20], 0.26, 0.075, 'chest', 9.9);
  boneGrowth(body, [-0.50, 1.945, 0.06], [-0.70, 0.55, 0.30], 0.18, 0.055, 'chest', 13.2);
  // spinal osteophytes, layered and irregular
  for (let i = 0; i < 6; i++) {
    const y = 1.30 + i * 0.115;
    const z = -0.215 - 0.015 * Math.sin(i * 0.8);
    body.add(ellipsoid(0.060, 0.048, 0.032).at(0, y, z), { mat: 16, color: BONE_DARK, rough: 0.34, k: 0.008, bone: i < 2 ? 'spine' : 'chest' });
    boneGrowth(body, [0, y + 0.01, z - 0.01], [0, 0.55, -0.85], 0.10 + 0.02 * (i % 3), 0.030, i < 2 ? 'spine' : 'chest', 30 + i);
  }

  // =========================================================================
  // 6. VEINS + TENSION CRACKS + WOUNDS -- tertiary detail.
  // =========================================================================
  vein(body, [[0.30, 1.91, 0.12], [0.48, 1.72, 0.15], [0.62, 1.48, 0.13], [0.78, 1.20, 0.10]], 0.014, 'upperArmL', [0.028, 0.017, 0.040]);
  vein(body, [[0.80, 1.43, 0.10], [0.91, 1.20, 0.12], [1.00, 0.98, 0.09]], 0.012, 'forearmL', [0.033, 0.019, 0.047]);
  vein(body, [[-0.30, 1.91, 0.12], [-0.50, 1.67, 0.17], [-0.66, 1.35, 0.16], [-0.80, 1.02, 0.13], [-0.91, 0.76, 0.12]], 0.020, 'upperArmR', [0.025, 0.013, 0.034]);
  vein(body, [[-0.72, 1.30, 0.15], [-0.82, 1.02, 0.17], [-0.91, 0.72, 0.14]], 0.018, 'forearmR', [0.040, 0.017, 0.044]);
  vein(body, [[0.18, 1.18, 0.15], [0.20, 0.93, 0.14], [0.22, 0.66, 0.12], [0.23, 0.30, 0.09]], 0.013, 'thighL', [0.028, 0.016, 0.037]);
  vein(body, [[-0.18, 1.18, 0.15], [-0.20, 0.93, 0.14], [-0.22, 0.66, 0.12], [-0.23, 0.30, 0.09]], 0.013, 'thighR', [0.028, 0.016, 0.037]);
  vein(body, [[0.08, 1.90, 0.17], [0.04, 1.78, 0.25], [-0.03, 1.64, 0.27]], 0.012, 'neck', [0.028, 0.014, 0.036]);
  vein(body, [[0.20, 1.98, 0.12], [0.30, 1.96, 0.08], [0.40, 1.95, 0.04]], 0.010, 'chest', [0.025, 0.014, 0.034]);

  const crack = (pts, bone) => {
    body.groove(tube(pts, 0.006, 0.004), { width: 0.018, depth: 0.018, k: 0.004, mat: 2, color: FLESH_DARK, rough: 0.16, bone });
    body.add(tube(pts, 0.004, 0.003), { mat: 2, color: [0.34, 0.045, 0.040], rough: 0.10, k: 0.004, bone });
  };
  crack([[0.02, 1.83, 0.245], [-0.04, 1.72, 0.255], [0.03, 1.61, 0.26], [-0.02, 1.48, 0.25]], 'chest');
  crack([[-0.25, 1.70, 0.20], [-0.15, 1.62, 0.25], [-0.18, 1.50, 0.25], [-0.08, 1.40, 0.24]], 'chest');
  crack([[0.26, 1.57, 0.20], [0.17, 1.48, 0.25], [0.20, 1.35, 0.24], [0.10, 1.25, 0.22]], 'spine');
  crack([[-0.20, 1.30, 0.20], [-0.08, 1.24, 0.25], [0.02, 1.15, 0.24], [0.12, 1.08, 0.20]], 'spine');

  carveWounds(body, [
    { pos: [0.27, 1.57, 0.235], r: 0.070, bone: 'chest', expose: true },
    { pos: [-0.73, 1.25, 0.15], r: 0.080, bone: 'forearmR', expose: false },
    { pos: [0.19, 0.79, 0.13], r: 0.060, bone: 'thighL', expose: false },
  ]);

  // one cheap displacement pass: pores + fine skin irregularity.
  body.displace((x, y, z) => noise3(x * 70, y * 70, z * 70) * 0.0009, 0.0009);
  body.paint(paintBrute);
  return sculpt;
}

export default build;
