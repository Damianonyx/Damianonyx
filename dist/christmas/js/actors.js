// Procedural character rigs: people, Santa, the green mischief-maker and the
// snowman share one skeleton, so every pose and dance works on all of them.
import * as THREE from 'three';
import { TAU, PI, clamp, lerp, sstep, lin, mixc, noise1, hash1, rng } from './util.js';
import { Geo, T, X, grid, ellipsoid, cap, lathe, tube, torus, rbox, along, lumpy, lumpyD, fromThree } from './geo.js';
import { uber } from './materials.js';

export const B = { HIPS: 0, CHEST: 1, HEAD: 2, JAW: 3, HAT: 4, AL: 5, BL: 6, HL: 7, AR: 8, BR: 9, HR: 10, LL: 11, KL: 12, FL: 13, LR: 14, KR: 15, FR: 16, EL: 17, ER: 18, UL: 19, UR: 20, DL: 21, DR: 22, WL: 23, WR: 24, SC: 25, EAL: 26, EAR: 27 };
const PARENT = [-1, 0, 1, 2, 2, 1, 5, 6, 1, 8, 9, 0, 11, 12, 0, 14, 15, 2, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2];

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
const m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), m3 = new THREE.Matrix4(), q1 = new THREE.Quaternion(), e1 = new THREE.Euler();

// Two-bone IK in the parent space of `up`. `s` keeps rest pose = identity for knees (+1) and elbows (-1).
function ik(up, lo, a, b, tx, ty, tz, pole, s) {
  const d = v1.set(tx, ty, tz).sub(up.position); let L = d.length(); if (L < 1e-4) { d.set(0, -1, 0); L = 1e-4; }
  d.divideScalar(L); L = clamp(L, Math.abs(a - b) + .01, (a + b) * .9985);
  const ax = v2.crossVectors(pole, d); if (ax.lengthSq() < 1e-6) ax.set(1, 0, 0); ax.normalize();
  const po = v3.crossVectors(d, ax), cA = clamp((a * a + L * L - b * b) / (2 * a * L), -1, 1), sA = Math.sqrt(1 - cA * cA);
  const u = v4.copy(d).multiplyScalar(cA).addScaledVector(po, sA);
  ax.multiplyScalar(s); const y = v5.copy(u).negate(), z = po.crossVectors(ax, y);
  up.quaternion.setFromRotationMatrix(m1.makeBasis(ax, y, z));
  const cB = clamp((a * a + b * b - L * L) / (2 * a * b), -1, 1); lo.quaternion.setFromAxisAngle(v1.set(1, 0, 0), s * (PI - Math.acos(cB)));
}

export class Actor {
  constructor(geometry, D, matOpts = {}) {
    this.D = D; this.seed = D.seed ?? 1;
    this.mat = uber({ iris: D.iris, lip: D.lip, env: D.env ?? .45 }); this.u = this.mat.userData.u;
    const bones = this.b = PARENT.map(() => new THREE.Bone()), P = D.joints;
    PARENT.forEach((p, i) => { const q = P[i]; if (p >= 0) { const r = P[p]; bones[i].position.set(q[0] - r[0], q[1] - r[1], q[2] - r[2]); bones[p].add(bones[i]); } else bones[i].position.set(...q); });
    this.rest = bones.map(b => b.position.clone());
    this.mesh = new THREE.SkinnedMesh(geometry, this.mat); this.mesh.add(bones[0]); this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4()); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    if (D.mouth) this.u.uMouth2.value.set(...D.mouth);
    this.s = D.scale ?? 1; this.mesh.scale.setScalar(this.s);
  }
  at(x, z, yaw, y = 0) { this.mesh.visible = true; this.mesh.position.set(x, y, z); this.mesh.rotation.set(0, yaw, 0); this.mesh.scale.setScalar(this.s); return this; }
  hide() { this.mesh.visible = false; return this; }
  // p: hip [x,y,z] (leg units), lean/side/twist (hips), bend/cside/ctwist (chest), head [pitch,yaw,roll],
  // aL/aR hand offset from shoulder [out,up,fwd] in arm lengths (wL/wR = world targets), fL/fR foot offset [out,up,fwd] in leg units.
  pose(p = {}, t = 0) {
    const { b, D, rest } = this, L = D.leg, h = p.hip || [0, 0, 0], ph = this.seed * 7.7;
    const br = Math.sin(t * 2.1 + ph) * .012;
    b[0].position.set(rest[0].x + h[0] * L, rest[0].y + h[1] * L, rest[0].z + h[2] * L); b[0].rotation.set(p.lean || 0, p.twist || 0, p.side || 0, 'YXZ');
    b[0].scale.set(1, 1, 1); if (p.sq) b[0].scale.set(1 / Math.sqrt(1 + p.sq), 1 + p.sq, 1 / Math.sqrt(1 + p.sq));
    b[1].rotation.set((p.bend || 0) + br, p.ctwist || 0, p.cside || 0, 'YXZ');
    const hd = p.head || [0, 0, 0]; b[2].rotation.set(hd[0] - br, hd[1], hd[2], 'YXZ');
    b[0].updateMatrix(); b[1].updateMatrix(); m2.multiplyMatrices(b[0].matrix, b[1].matrix); m3.copy(m2).invert();
    const A = D.armA + D.armB;
    for (const s of [1, -1]) {
      const i = s > 0 ? 5 : 8, w = s > 0 ? p.wL : p.wR, o = (s > 0 ? p.aL : p.aR) || [.22, -.93, .08]; let tx, ty, tz;
      if (w) { this.mesh.updateMatrixWorld(true); v1.set(...w).applyMatrix4(m1.copy(this.mesh.matrixWorld).invert()).applyMatrix4(m3); [tx, ty, tz] = [v1.x, v1.y, v1.z]; }
      else { tx = rest[i].x + s * o[0] * A; ty = rest[i].y + o[1] * A; tz = rest[i].z + o[2] * A; }
      const el = p.el ?? .55; ik(b[i], b[i + 1], D.armA, D.armB, tx, ty, tz, v2.set(s * el, -.45, -1).clone(), -1);
      const hr = s > 0 ? p.hL : p.hR; b[i + 2].rotation.set(...(hr || [0, 0, 0]));
      if (D.legs !== false) {
        const j = s > 0 ? 11 : 14, f = (s > 0 ? p.fL : p.fR) || [0, 0, 0], fp = (s > 0 ? p.tL : p.tR) || 0;
        m1.copy(b[0].matrix).invert(); v1.set(D.joints[j + 2][0] + s * f[0] * L, D.joints[j + 2][1] + f[1] * L, D.joints[j + 2][2] + f[2] * L).applyMatrix4(m1);
        ik(b[j], b[j + 1], D.thigh, D.shin, v1.x, v1.y, v1.z, v2.set(s * .12, 0, 1).clone(), 1);
        q1.copy(b[0].quaternion).multiply(b[j].quaternion).multiply(b[j + 1].quaternion).invert(); b[j + 2].quaternion.copy(q1).multiply(new THREE.Quaternion().setFromEuler(e1.set(fp, s * .18 + (p.toe || 0) * s, 0)));
      }
    }
    // Loose bits trail behind the motion.
    const j = p.jig ?? .25, f = p.jf ?? 1; b[4].rotation.set(j * .5 * Math.sin(t * TAU * f - 1.2 + ph), 0, j * .55 * Math.sin(t * TAU * f * .5 - .8 + ph)); b[25].rotation.set(j * .35 * (1 + Math.sin(t * TAU * f - .9)), 0, j * .3 * Math.sin(t * TAU * f * .5 + ph));
    b[26].rotation.set(0, 0, j * .5 * Math.sin(t * TAU * f - .7) + (p.ears || 0)); b[27].rotation.set(0, 0, -j * .5 * Math.sin(t * TAU * f - .7) - (p.ears || 0));
    this.face(p.face || {}, t); return this;
  }
  // f: open, smile, width, skew, lid (0 open..1 shut), sq (cheek squint), brow (raise), ang (inner-down anger / inner-up worry), look [yaw,pitch], wide
  face(f, t) {
    const { b, D, rest } = this, R = D.R, ph = this.seed * 3.17;
    this.u.uMouth.value.set(clamp(f.open ?? 0, 0, 1.3), f.smile ?? .6, (f.width ?? .36), f.skew ?? 0);
    b[3].rotation.x = (f.open ?? 0) * .16; b[3].position.y = rest[3].y - (f.open ?? 0) * R * .30;
    const bp = 2.6 + hash1(ph) * 1.6, bt = ((t + ph) % bp), blink = f.noblink ? 0 : pulse01(bt, .16);
    const shut = Math.max(f.lid ?? .08, blink), sq = f.sq ?? clamp((f.smile ?? .6) * .22 + (f.open ?? 0) * .22), ek = f.lidR ?? 0;
    const lk = f.look || [0, 0], up = lerp(-1.02, .62, shut) + lk[1] * .3;
    for (const s of [0, 1]) {
      b[17 + s].rotation.set(lk[1], lk[0], 0, 'YXZ');
      b[19 + s].rotation.set(Math.max(up, lerp(-1.1, .62, s ? ek : 0)), 0, (s ? 1 : -1) * (f.ang ?? 0) * -.30);
      b[21 + s].rotation.set(-lerp(-1.0, .18, sq), 0, 0);
      const br = f.brow ?? .1, an = f.ang ?? 0, sg = s ? -1 : 1, raise = br + (s ? (f.browR ?? 0) : 0);
      b[23 + s].position.set(rest[23 + s].x - sg * Math.max(an, 0) * R * .05, rest[23 + s].y + (raise * .22 - Math.max(an, 0) * .10) * R, rest[23 + s].z); b[23 + s].rotation.set(-raise * .25, 0, sg * (an * .5));
    }
  }
  // Turn head and eyes towards a world point; returns values to merge into a pose.
  aim(x, y, z, k = 1) {
    const m = this.mesh; m.updateMatrixWorld(true); v1.set(x, y, z).applyMatrix4(m1.copy(m.matrixWorld).invert()); const h = this.D.joints[2];
    const dx = v1.x - h[0], dy = v1.y - h[1] - this.D.R, dz = v1.z - h[2], yaw = Math.atan2(dx, dz), pit = -Math.atan2(dy, Math.hypot(dx, dz));
    const hy = clamp(yaw * .75, -1.15, 1.15) * k, hp = clamp(pit * .7, -.65, .6) * k;
    return { head: [hp, hy, 0], look: [clamp(yaw - hy, -.45, .45), clamp(pit - hp, -.35, .35)] };
  }
  bone(i, out = new THREE.Vector3(), off) { this.mesh.updateMatrixWorld(true); off ? out.set(...off) : out.set(0, 0, 0); return out.applyMatrix4(this.b[i].matrixWorld); }
}
const pulse01 = (x, w) => x < w ? Math.sin(x / w * PI) ** .6 : 0;

/* ---------------------------------------------------------------- people */
const STITCH = (n, k) => (p, uv) => [uv[0] * n, uv[1] * k, 0];
const stripes = (cols, n) => (p, uv) => cols[Math.floor(uv[1] * n) % cols.length];

export function makePerson(o) {
  const K = { kid: { leg: .33, torso: .36, R: .215, sh: .135, a: .145, b: .145, neck: .02, hipw: .07, lr: .058, ar: .052, w: 1 }, adult: { leg: .70, torso: .56, R: .19, sh: .19, a: .27, b: .25, neck: .045, hipw: .095, lr: .075, ar: .062, w: 1.28 },
    santa: { leg: .56, torso: .70, R: .225, sh: .27, a: .29, b: .27, neck: .035, hipw: .15, lr: .11, ar: .092, w: 2.05 }, imp: { leg: .27, torso: .32, R: .22, sh: .095, a: .17, b: .17, neck: .0, hipw: .065, lr: .04, ar: .034, w: .92 } }[o.kind];
  const imp = o.kind === 'imp', santa = o.kind === 'santa', kid = o.kind === 'kid';
  const { leg, torso, R, sh, a, b, neck, hipw, lr, ar, w } = K, G = new Geo(), r = rng(o.seed ?? 1);
  const yN = leg + torso + neck, yS = leg + torso - (kid || imp ? .055 : .075), hc = [0, yN + R * .88, 0], ank = .055 + (santa ? .02 : 0);
  const E = imp ? { x: .40, y: .10, z: .74, r: .33 } : santa ? { x: .33, y: .05, z: .83, r: .215 } : kid ? { x: .38, y: .02, z: .775, r: .285 } : { x: .355, y: .06, z: .80, r: .235 };
  const J = []; const P = (i, x, y, z = 0) => { J[i] = [x, y, z]; }, H = (x, y, z) => [hc[0] + x * R, hc[1] + y * R, hc[2] + z * R];
  P(0, 0, leg); P(1, 0, leg + torso * .48); P(2, 0, yN); J[3] = H(0, -.35, .3); J[4] = H(0, 1.25, -.1);
  P(5, sh, yS); P(6, sh, yS - a); P(7, sh, yS - a - b); P(8, -sh, yS); P(9, -sh, yS - a); P(10, -sh, yS - a - b);
  const th = (leg - ank) * .5; P(11, hipw, leg); P(12, hipw, leg - th); P(13, hipw, ank); P(14, -hipw, leg); P(15, -hipw, leg - th); P(16, -hipw, ank);
  const ws = imp ? 1.12 : 1; for (const s of [1, -1]) { const k = s > 0 ? 0 : 1; J[17 + k] = J[19 + k] = J[21 + k] = H(s * E.x * ws, E.y, E.z); J[23 + k] = H(s * E.x * ws, E.y + E.r + .12, imp ? .84 : .90); J[26 + k] = H(s * (imp ? 1.05 : .96), 0, 0); }
  P(25, .06 * w, yN - .05, .12 * w);
  const skin = lin(o.skin ?? 0xf2c4a0), coat = o.coat ?? 0xc0392b, trim = o.trim ?? 0xf6f1e6, hair = lin(o.hair ?? 0x4a2c1a);

  /* torso: a coat with a soft A-line */
  const hem = leg - (o.hem ?? (kid ? .10 : santa ? .17 : .16)), top = yN + .01, bz = santa ? .98 : .86;
  const prof = santa ? [[.02, top + .02], [.15, top - .01], [.255, yS + .02], [.31, yS - .14], [.355, leg + .24], [.365, leg + .10], [.345, leg - .02], [.375, hem]]
    : imp ? [[.02, top + .02], [.07, top - .02], [.10, yS], [.125, yS - .1], [.155, leg + .10], [.16, leg + .03], [.125, leg - .05], [.02, leg - .085]]
      : [[.02, top + .02], [.085 * w, top - .01], [.135 * w, yS + .015], [.150 * w, yS - .07], [.148 * w, leg + torso * .45], [.158 * w, leg + .06], [.172 * w, leg - .04], [(o.flare ?? .185) * w, hem]];
  const pr = y => { for (let i = 0; i < 60; i++) { const q = along(prof, i / 60), n = along(prof, (i + 1) / 60); if (q[1] >= y && n[1] <= y) return q[0]; } return prof[prof.length - 1][0]; };
  const cB = p => { const k = sstep(leg + torso * .12, leg + torso * .62, p[1]); return [[1, k], [0, 1 - k]]; };
  const front = y => pr(y) * bz;
  const coatC = imp ? (p, uv) => mixc(lin(0x4f9a2c), lin(0xb6d65a), sstep(.35, .9, p[2] / .15) * .85) : o.plaid ? p => { const q = Math.atan2(p[0], p[2]) * 5, y = p[1] * 26; return (Math.abs(q % 1) < .18 || Math.abs(y % 2) < .35) ? o.plaid : coat; } : coat;
  G.add(lathe(prof, 32, 26, 1, bz), { c: coatC, r: .85, t: imp ? T.FUR : o.knit ? T.KNIT : T.PLAIN, loc: o.knit ? STITCH(46, 34) : p => p, bone: cB });
  if (!imp) {
    G.add(lathe([[pr(hem) * .97, hem + .004], [pr(hem) * .6, hem + .01], [.01, hem + .03]], 24, 6, 1, bz), { c: 0x2a1c1c, r: 1, bone: 0 });
    const fur = santa || o.furTrim, ft = fur ? T.FUR : T.PLAIN;
    if (fur) G.add(torus(pr(hem), santa ? .052 : .026, 40, 10, lumpy(6, .22), 1, bz), { at: X(0, hem, 0), c: trim, t: T.FUR, r: 1, bone: 0 });
    // front opening
    const N = 14, strip = []; for (let i = 0; i <= N; i++) { const y = lerp(top - .06, hem + .02, i / N); strip.push([0, y, front(y) + .002]); }
    if (santa) G.add(tube(strip, .036, 10, 18, .8, lumpy(5, .2)), { c: trim, t: T.FUR, r: 1, bone: cB });
    else { G.add(tube(strip, .012, 6, 14, .6), { c: mixc(lin(coat), [0, 0, 0], .35), r: .9, bone: cB }); for (let i = 0; i < 3; i++) { const y = lerp(yS - .03, leg + .02, i / 2.2); G.add(ellipsoid(.014 * (kid ? 1 : 1.2), .014 * (kid ? 1 : 1.2), .008, 10, 6), { at: X(.028, y, front(y) + .008), c: o.button ?? 0xe9c46a, r: .3, m: .6, bone: cB }); } }
    if (santa || o.belt) {
      const y = leg + (santa ? .10 : torso * .36), q = pr(y); G.add(lathe([[q + .004, y + .045], [q + .014, y + .04], [q + .014, y - .04], [q + .004, y - .045]], 36, 6, 1, bz), { c: o.belt ?? 0x15110f, r: .35, bone: 0 });
      if (santa) { G.add(rbox(.13, .115, .02, .009, 2), { at: X(0, y, front(y) + .024), c: 0xf0b83c, r: .22, m: .95, bone: 0 }); G.add(rbox(.082, .068, .024, .008, 2), { at: X(0, y, front(y) + .025), c: 0x15110f, r: .5, bone: 0 }); }
    }
    if (!santa) for (const s of [1, -1]) { const y = leg + .02, x = s * pr(y) * .62; G.add(rbox(.062 * w, .02, .016, .007, 1), { at: X(x, y, Math.sqrt(Math.max(0, 1 - (x / pr(y)) ** 2)) * front(y) + .002, 0, s * .6, 0), c: mixc(lin(coat), [0, 0, 0], .3), bone: 0 }); }
  }
  /* scarf */
  if (o.scarf) {
    const cs = o.scarf, big = kid || imp ? 1 : 1.12, col = (p, uv) => cs[Math.floor(uv[0] * 16) % cs.length], cv = (p, uv) => cs[Math.floor(uv[1] * 6) % cs.length], sr = (imp ? .098 : .098 * Math.sqrt(w));
    G.add(torus(sr, .036 * big, 32, 12, (a, b) => 1 + .12 * Math.sin(a * 3)), { at: X(0, yN - .012, .008, .12, 0, 0, 1, 1.05, .95), c: col, t: T.KNIT, r: .95, loc: (p, uv) => [uv[1] * 9, uv[0] * 60, 0], bone: 1 });
    for (const k of [0, 1]) { const L = (k ? .22 : .27) * big, x = .05 + k * .035; G.add(tube([[x, yN - .03, .095 * w], [x + .01, yN - .09, front(yS - .07) + .035], [x + .02, yN - .03 - L, front(yS - .12) + .04]], [.028 * big, .034 * big, .036 * big], 10, 12, .42), { c: cv, t: T.KNIT, r: .95, loc: (p, uv) => [uv[0] * 9, uv[1] * 22, 0], bone: (p) => { const q = sstep(yN - .04, yN - .2, p[1]); return [[B.SC, q], [1, 1 - q]]; } }); }
  }
  /* arms */
  for (const s of [1, -1]) {
    const i = s > 0 ? 5 : 8, x = s * sh, y0 = yS, y1 = yS - a, y2 = yS - a - b, bw = p => { const k = sstep(y1 + a * .28, y1 - a * .28, p[1]); return [[i, 1 - k], [i + 1, k]]; };
    G.add(tube([[x - s * .02, y0 + ar * .35, 0], [x, y0 - a * .5, 0], [x, y1, 0], [x, y2 + .02, 0]], imp ? [ar * 1.1, ar, ar * .9, ar * .95] : [ar * 1.28, ar * 1.12, ar * 1.0, ar * 1.02], 14, 16), { c: imp ? 0x4f9a2c : coat, t: imp ? T.FUR : o.knit ? T.KNIT : T.PLAIN, loc: o.knit ? STITCH(18, 22) : p => p, r: .85, bone: bw });
    if (!imp) G.add(torus(ar * .98, ar * (santa ? .62 : .36), 20, 8, santa || o.furTrim ? lumpy(5, .25) : undefined), { at: X(x, y2 + .024, 0), c: santa || o.furTrim ? trim : o.mitten ?? 0xffffff, t: santa || o.furTrim ? T.FUR : T.KNIT, loc: (p, uv) => santa || o.furTrim ? p : [uv[0] * 16, uv[1] * 3, 0], r: 1, bone: i + 1 });
    const hm = imp ? .042 : santa ? .078 : kid ? .046 : .055, hcoat = imp ? 0x5fae35 : o.mitten ?? 0xf4d35e, ht = imp ? T.SKIN : T.KNIT;
    G.add(ellipsoid(hm * .72, hm * 1.12, hm * .9, 14, 10), { at: X(x, y2 - hm * .75, 0), c: hcoat, t: ht, r: .9, loc: (p, uv) => ht === T.KNIT ? [uv[0] * 14, uv[1] * 9, 0] : p, bone: i + 2 });
    G.add(tube([[x - s * hm * .1, y2 - hm * .3, hm * .5], [x - s * hm * .15, y2 - hm * .75, hm * 1.12]], [hm * .34, hm * .30], 8, 5), { c: hcoat, t: ht, r: .9, loc: p => [p[2] * 90, p[1] * 90, 0], bone: i + 2 });
    if (imp) for (const k of [-1, 0, 1]) G.add(tube([[x, y2 - hm * 1.3, k * hm * .5], [x - s * .006, y2 - hm * 2.35, k * hm * .8]], [hm * .30, hm * .20], 7, 5), { c: 0x5fae35, t: T.SKIN, r: .7, bone: i + 2 });
    /* legs and boots */
    const j = s > 0 ? 11 : 14, lx = s * hipw, yk = leg - th, kb = p => { const k = sstep(yk + th * .3, yk - th * .3, p[1]); return [[j, 1 - k], [j + 1, k]]; };
    const lg = imp ? (p, uv) => (Math.floor(uv[1] * 9) % 2 ? 0xf5efe2 : 0xb3202a) : o.legs ?? 0x2f3b57; G.add(tube([[lx, leg + .01, 0], [lx, yk, .004], [lx, ank + .01, 0]], [lr * 1.18, lr, lr * .9], 12, 12), { c: lg, r: .9, bone: kb });
    const bt = santa ? .092 : kid ? .058 : imp ? .046 : .066, bc = o.boot ?? 0x5a3420;
    G.add(ellipsoid(bt * .86, bt * .78, bt * 1.55, 18, 12, d => d[1] < -.35 ? .35 / Math.abs(d[1]) * (1 - .0) * 1 : 1), { at: X(lx, ank - .008, bt * .55), c: bc, r: santa ? .28 : .6, bone: j + 2 });
    G.add(ellipsoid(bt * .94, bt * .16, bt * 1.64, 18, 8), { at: X(lx, ank - bt * .36, bt * .55), c: mixc(lin(bc), [0, 0, 0], .55), r: .9, bone: j + 2 });
    G.add(tube([[lx, ank + bt * 1.65, -.002], [lx, ank, 0]], bt * .88, 14, 6), { c: bc, r: santa ? .28 : .6, bone: p => { const k = sstep(ank + .12, ank + .02, p[1]); return [[j + 1, 1 - k], [j + 2, k]]; } });
    G.add(torus(bt * .92, bt * .32, 20, 8, lumpy(5, .2)), { at: X(lx, ank + bt * 1.7, 0), c: imp ? 0x1f7a3a : trim, t: T.FUR, r: 1, bone: j + 1 });
    if (imp) { G.add(tube([[lx, ank, bt * 1.6], [lx, ank + .02, bt * 2.5], [lx, ank + .075, bt * 2.5], [lx, ank + .07, bt * 1.9]], [bt * .5, bt * .28, bt * .16, bt * .1], 8, 10), { c: bc, r: .6, bone: j + 2 }); G.add(ellipsoid(.017, .017, .017, 10, 8), { at: X(lx, ank + .066, bt * 1.75), c: 0xffc94d, m: .9, r: .2, bone: j + 2 }); }
  }
  /* head */
  const HL = p => [(p[0] - hc[0]) / R, (p[1] - hc[1]) / R, (p[2] - hc[2]) / R], at = X(...hc);
  const headW = d => { let k = 1; const g = (x, y, z, s) => Math.exp(-((Math.abs(d[0]) - x) ** 2 + (d[1] - y) ** 2 + (d[2] - z) ** 2) * s); k += g(.55, -.32, .75, 9) * (kid ? .085 : .06) + g(0, -.82, .55, 10) * .05; if (d[1] > .2) k += (d[1] - .2) * .04; if (imp) k += g(.8, -.3, .3, 5) * .22 - g(0, .9, 0, 4) * .10; return k; };
  G.add(grid(40, 30, (u, v) => { const aa = u * TAU, bb = v * PI, d = [Math.sin(bb) * Math.sin(aa), Math.cos(bb), Math.sin(bb) * Math.cos(aa)], k = headW(d) * R; return [d[0] * k * (imp ? 1.14 : 1.0), d[1] * k * (imp ? .90 : kid ? .95 : 1.02), d[2] * k * .97]; }), { at, c: imp ? (p => { const q = HL(p); return mixc(lin(0x62ad38), lin(0xa6d455), sstep(.2, .95, q[2]) * sstep(.55, -.2, q[1])); }) : skin, r: .55, t: T.FACE, loc: HL, bone: 2 });
  if (!imp) G.add(tube([[0, yN - .08, 0], [0, yN + R * .3, 0]], R * .42, 12, 4), { c: skin, t: T.SKIN, r: .6, bone: 2 });
  const nz = imp ? .10 : santa ? .165 : kid ? .105 : .125; G.add(ellipsoid(nz * R * (imp ? 1.3 : 1.12), nz * R, nz * R, 14, 10), { at: X(...H(0, imp ? -.12 : -.13, 1.0)), c: imp ? 0x3f8a2a : mixc(skin, lin(0xd8584a), santa ? .5 : .30), r: .45, t: T.SKIN, bone: 2 });
  for (const s of [1, -1]) {
    const k = s > 0 ? 0 : 1, ex = s * E.x * ws, er = E.r * R, c = H(ex, E.y, E.z), lidC = imp ? lin(0x57a033) : santa ? mixc(skin, lin(0xc77a62), .18) : mixc(skin, lin(0xb5694e), .16);
    G.add(ellipsoid(er, er, er, 26, 18), { at: X(...c), t: T.EYE, loc: (p, uv, raw) => raw, r: .1, bone: 17 + k });
    G.add(cap(er * 1.075, 1.60, 22, 9), { at: X(...c), c: lidC, r: .55, t: T.SKIN, bone: 19 + k });
    G.add(cap(er * 1.065, 1.60, 22, 9), { at: X(...c, PI, 0, 0), c: lidC, r: .55, t: T.SKIN, bone: 21 + k });
    const lash = []; for (let i = 0; i <= 10; i++) { const q = lerp(-1.45, 1.45, i / 10); lash.push([c[0] + Math.sin(q) * er * 1.10, c[1] - er * .02, c[2] + Math.cos(q) * er * 1.10]); }
    G.add(tube(lash, v => er * (.075 + .05 * Math.sin(v * PI)), 6, 14), { c: imp ? 0x173a10 : 0x20120c, r: .7, bone: 19 + k });
    if (o.lashes) { const q = s * 1.0; for (const [d, l] of [[0, 1], [.28, .8]]) { const z = q + d * s; G.add(tube([[c[0] + Math.sin(z) * er * 1.08, c[1], c[2] + Math.cos(z) * er * 1.08], [c[0] + Math.sin(z) * er * 1.42, c[1] + er * .28 * l, c[2] + Math.cos(z) * er * 1.28]], [er * .07, er * .02], 5, 4), { c: 0x20120c, bone: 19 + k }); } }
    const by = E.y + E.r + .12, bw = imp ? .30 : santa ? .27 : .21, bth = (o.brow ?? (santa ? .085 : imp ? .07 : kid ? .036 : .045)) * R, bc = santa ? lin(0xffffff) : imp ? lin(0x25601a) : mixc(hair, [0, 0, 0], .25);
    G.add(tube([H(ex - s * bw, by + (imp ? -.02 : .025), imp ? .88 : .94), H(ex, by + .055, imp ? .90 : .95), H(ex + s * bw, by - (imp ? .035 : .065), imp ? .74 : .78)], [bth * .85, bth, bth * .45], 8, 10), { c: bc, t: santa ? T.FUR : T.PLAIN, r: .9, bone: 23 + k });
    if (!imp) { G.add(ellipsoid(.10 * R, .18 * R, .13 * R, 12, 10), { at: X(...H(s * .985, -.02, -.02), 0, s * -.4, s * -.12), c: mixc(skin, lin(0xd8584a), .18), t: T.SKIN, r: .6, bone: 2 }); }
    else { // long, expressive leaf-shaped ears
      const e = grid(14, 18, (u, v) => { const an = u * TAU, wd = Math.sin(Math.min(1, v * 1.02) ** .75 * PI) * .30 + .045 * (1 - v), th = .055 * (1 - v * .8), cup = Math.cos(an) > 0 ? -.10 * Math.sin(v * PI) * (1 - Math.abs(Math.sin(an))) : 0; return [s * (v * 1.45 * R), (Math.sin(an) * wd + v * v * .30) * R, (Math.cos(an) * th + cup - v * .35) * R]; });
      G.add(s > 0 ? e : { ...e, i: e.i.map((_, q) => e.i[q - q % 3 + 2 - q % 3]), n: e.n }, { at: X(...H(s * .98, .02, -.05)), c: (p, uv) => { const an = uv[0] * TAU; return Math.cos(an) > .25 ? mixc(lin(0x5fae35), lin(0xd98a7a), Math.sin(uv[1] * PI) * .8) : lin(0x4f9a2c); }, t: T.SKIN, r: .6, bone: 26 + k });
    }
  }
  /* hair */
  if (!imp && o.hairStyle !== 'none') {
    const hh = o.hairLine ?? .34, sty = o.hairStyle ?? 'short', lock = (pts, rr, bn = 2) => G.add(tube(pts.map(q => H(...q)), rr.map(q => q * R), 8, 10, .75), { c: (p, uv) => mixc(hair, lin(0xffd9a0), .10 * Math.sin(uv[1] * PI) * r()), r: .6, bone: bn });
    G.add(grid(34, 22, (u, v) => { const aa = u * TAU, bb = v * PI, d = [Math.sin(bb) * Math.sin(aa), Math.cos(bb), Math.sin(bb) * Math.cos(aa)]; const lim = lerp(-.55, hh, sstep(-.15, .62, d[2])), k = lerp(.86, 1.07 + .015 * Math.sin(aa * 14), sstep(lim - .1, lim + .08, d[1])); return [d[0] * R * k, d[1] * R * k * .99, d[2] * R * k * .99]; }), { at, c: hair, r: .6, bone: 2 });
    if (sty !== 'bald') for (let i = 0; i < 6; i++) { const x = lerp(-.55, .55, i / 5), sgn = o.part ?? 1; lock([[x * .82, .50, .74 - Math.abs(x) * .16], [x + .05 * sgn, .52, .93 - x * x * .35], [x + .15 * sgn, .33 + Math.abs(x) * .04, .94 - x * x * .42]], [.11, .15, .03]); }
    if (sty === 'long') { G.add(ellipsoid(R * .92, R * 1.0, R * .5, 20, 14), { at: X(...H(0, -.42, -.52)), c: hair, r: .6, bone: 2 }); for (const s of [1, -1]) for (let i = 0; i < 3; i++) lock([[s * .92, .35, .25 - i * .25], [s * 1.08, -.3, .18 - i * .25], [s * .92, -1.0 + i * .1, .12 - i * .25]], [.16, .19, .04]); }
    if (sty === 'pig') for (const s of [1, -1]) { lock([[s * .95, .0, -.15], [s * 1.35, -.10, -.12], [s * 1.42, -.65, -.02], [s * 1.25, -.95, .05]], [.10, .24, .20, .03], 26 + (s > 0 ? 0 : 1)); G.add(torus(R * .12, R * .055, 12, 6), { at: X(...H(s * 1.04, -.02, -.14), 0, 0, PI / 2), c: o.scarf?.[0] ?? 0xd8343c, bone: 2 }); }
    if (sty === 'bun') G.add(ellipsoid(R * .42, R * .40, R * .40, 16, 12, lumpyD(5, .08)), { at: X(...H(0, .95, -.55)), c: hair, r: .6, bone: 2 });
  }
  /* hats */
  const hatC = o.hatC ?? 0xc0392b, hat = o.hat, tilt = X(hc[0], hc[1] + R * .13, hc[2] - R * .03, -.24, 0, 0);
  if (hat === 'beanie') {
    G.add(lathe([[.02, 1.30], [.42, 1.24], [.80, 1.0], [1.04, .62], [1.10, .32]].map(q => [q[0] * R, q[1] * R]), 30, 16), { at: tilt, c: o.hatS ? stripes([hatC, o.hatS], 7) : hatC, t: T.KNIT, loc: STITCH(40, 20), r: .95, bone: 2 });
    G.add(lathe([[1.06, .60], [1.17, .56], [1.19, .40], [1.17, .25], [1.05, .22]].map(q => [q[0] * R, q[1] * R]), 36, 10), { at: tilt, c: o.hatB ?? 0xfaf3e3, t: T.KNIT, loc: (p, uv) => [uv[0] * 44, uv[1] * 7, 0], r: .95, bone: 2 });
    G.add(ellipsoid(R * .30, R * .30, R * .30, 20, 16, lumpyD(9, .16)), { at: X(...H(0, 1.45, -.22)), c: o.pom ?? 0xffffff, t: T.FUR, r: 1, bone: B.HAT });
  } else if (hat === 'santa') {
    G.add(torus(R * 1.02, R * .20, 38, 12, lumpy(6, .16)), { at: X(...H(0, .62, -.09), -.24, 0, 0, 1, 1.05, 1), c: 0xffffff, t: T.FUR, r: 1, bone: 2 });
    G.add(tube([H(0, .62, -.10), H(0, 1.0, -.16), H(.08, 1.40, -.28), H(.42, 1.62, -.50), H(.88, 1.35, -.52), H(1.12, .85, -.42)], [R * 1.0, R * .88, R * .60, R * .40, R * .24, R * .12], 24, 26, 1, (a, v) => 1 + .03 * Math.sin(a * 3 + v * 9), .04), { c: hatC, r: .8, bone: (p, uv) => { const k = sstep(.42, .8, uv[1]); return [[B.HAT, k], [2, 1 - k]]; } });
    G.add(ellipsoid(R * .25, R * .25, R * .25, 18, 14, lumpyD(8, .16)), { at: X(...H(1.16, .66, -.40)), c: 0xffffff, t: T.FUR, r: 1, bone: B.HAT });
  } else if (hat === 'hood') {
    G.add(grid(32, 20, (u, v) => { const aa = u * TAU, bb = v * PI, d = [Math.sin(bb) * Math.sin(aa), Math.cos(bb), Math.sin(bb) * Math.cos(aa)], f = sstep(.30, .55, d[2] - Math.max(0, d[1]) * .55); const k = lerp(1.20, .85, f); return [d[0] * R * k, d[1] * R * k * 1.02, d[2] * R * k * 1.02]; }), { at, c: hatC, r: .85, bone: 2 });
    G.add(grid(40, 10, (u, v) => { const aa = u * TAU, bb = v * TAU, k = 1 + .18 * Math.sin(aa * 9) * Math.sin(aa * 5 + 1), rr = .15 * k, x = Math.sin(aa) * .92, y = Math.cos(aa) * .92 + .04, z = .50 + .16 * Math.cos(aa); return [(x + Math.sin(aa) * Math.cos(bb) * rr) * R, (y + Math.cos(aa) * Math.cos(bb) * rr) * R, (z + Math.sin(bb) * rr) * R]; }, true, true), { at, c: trim, t: T.FUR, r: 1, bone: 2 });
  } else if (hat === 'muffs') {
    G.add(tube([H(-1.06, .1, 0), H(-.85, .85, 0), H(0, 1.18, 0), H(.85, .85, 0), H(1.06, .1, 0)], R * .055, 8, 20), { c: hatC, r: .5, bone: 2 });
    for (const s of [1, -1]) G.add(ellipsoid(R * .16, R * .28, R * .28, 16, 12, lumpyD(8, .14)), { at: X(...H(s * 1.08, 0, 0)), c: hatC, t: T.FUR, r: 1, bone: 2 });
  } else if (hat === 'cap') {
    G.add(ellipsoid(R * 1.14, R * .42, R * 1.2, 26, 12), { at: X(...H(0, .78, .0), .02, 0, 0), c: hatC, t: T.KNIT, loc: STITCH(60, 24), r: 1, bone: 2 }); G.add(ellipsoid(R * .75, R * .09, R * .5, 20, 8), { at: X(...H(0, .66, .92), .22, 0, 0), c: mixc(lin(hatC), [0, 0, 0], .3), r: .9, bone: 2 });
  } else if (hat === 'elf') {
    G.add(tube([H(0, .55, -.05), H(0, 1.0, -.15), H(-.05, 1.5, -.45), H(-.20, 1.85, -1.0)], [R * .78, R * .60, R * .30, R * .06], 20, 18, 1, null, .04), { c: stripes([0xb3202a, 0xf5efe2], 9), r: .85, bone: (p, uv) => { const k = sstep(.3, .75, uv[1]); return [[B.HAT, k], [2, 1 - k]]; } });
    G.add(torus(R * .80, R * .13, 30, 10, lumpy(6, .2)), { at: X(...H(0, .66, -.08), -.16, 0, 0), c: 0xffffff, t: T.FUR, r: 1, bone: 2 }); G.add(ellipsoid(R * .13), { at: X(...H(-.22, 1.86, -1.08)), c: 0xffc94d, m: .9, r: .2, bone: B.HAT });
  }
  /* beard and moustache */
  if (o.beard) {
    const bc = lin(o.beard), len = o.beardLen ?? 1;
    for (let k = 0; k < 4; k++) { const n = 15 - k * 2; for (let i = 0; i < n; i++) {
      const q = lerp(-1.5, 1.5, (i + .5) / n) * (1 - k * .13), cz = Math.cos(q * .92), sx = Math.sin(q * .92), ln = (.45 + .62 * Math.cos(q * .85) ** 2) * len * (1 - k * .10) * (.9 + .2 * r()), y0 = lerp(-.62, .05, Math.abs(q) / 1.5) - k * .055 - .30 * sstep(.75, .25, Math.abs(q)), z0 = .84 - k * .10;
      const p0 = [sx * .93, y0, cz * z0 + .06], p1 = [sx * .98, y0 - ln * .45, cz * z0 + .20 + .05 * r()], p2 = [sx * .68 + (r() - .5) * .10, y0 - ln, cz * (z0 - .08) + .12], p3 = [sx * .60 + (r() - .5) * .22, y0 - ln * 1.10, cz * (z0 - .02) + .20];
      G.add(tube([p0, p1, p2, p3].map(z => H(...z)), [.13 * R, .20 * R, .12 * R, .02 * R], 9, 12, .8), { c: mixc(bc, [.62, .66, .74], r() * .22), t: T.FUR, r: .95, bone: () => [[B.JAW, .75 * Math.max(0, cz)], [2, 1 - .75 * Math.max(0, cz)]] });
    } }
    for (const s of [1, -1]) for (const [k, w2] of [[0, 1], [1, .7]]) G.add(tube([H(s * .02, -.22 - k * .03, 1.07), H(s * .24, -.27 - k * .04, 1.12), H(s * .50, -.38 - k * .06, 1.0), H(s * .74, -.32 - k * .10, .82), H(s * .84, -.18 - k * .10, .74)], [.10 * R * w2, .155 * R * w2, .13 * R * w2, .07 * R * w2, .015 * R], 10, 16), { c: mixc(bc, [1, 1, 1], .3), t: T.FUR, r: .95, bone: 2 });
  }
  if (o.glasses) for (const s of [1, -1]) { G.add(torus(E.r * R * 1.05, R * .022, 26, 6), { at: X(...H(s * E.x, E.y - .06, E.z + .30), PI / 2, 0, 0), c: 0xe0b04a, r: .2, m: 1, bone: 2 }); G.add(tube([H(s * (E.x + E.r), E.y, E.z + .28), H(s * .98, .06, .1)], R * .018, 6, 4), { c: 0xe0b04a, r: .2, m: 1, bone: 2 }); if (s > 0) G.add(tube([H(-.12, E.y - .02, E.z + .30), H(0, E.y + .03, E.z + .33), H(.12, E.y - .02, E.z + .30)], R * .02, 6, 6), { c: 0xe0b04a, r: .2, m: 1, bone: 2 }); }
  if (imp && o.hat !== 'elf') { for (let i = 0; i < 7; i++) { const q = (i - 3) / 3; G.add(tube([H(q * .22, .78, .15), H(q * .38, 1.12, .12 + .1 * r()), H(q * .75, 1.34 + .12 * r(), -.02)], [R * .11, R * .08, R * .012], 7, 8), { c: i % 2 ? 0x3f8a2a : 0x78bd3f, t: T.FUR, r: 1, bone: 2 }); } }
  return new Actor(G.build(true), {
    joints: J, leg, torso, R, armA: a, armB: b, thigh: th, shin: th, seed: o.seed ?? 1, iris: o.iris ?? 0x5a3418, scale: o.scale ?? 1, hand: imp ? .042 : santa ? .078 : kid ? .046 : .055,
    mouth: [imp ? 2 : 1, santa ? -.50 : kid ? -.42 : -.46, imp ? .35 : 1, imp ? .74 : kid ? .84 : .80], lip: imp ? 0x1f4a14 : 0x8a3a30,
  });
}

/* --------------------------------------------------------------- snowman */
export function makeSnowman(o = {}) {
  const G = new Geo(), R = .29, hc = [0, 1.60, 0], H = (x, y, z) => [x * R, hc[1] + y * R, z * R], r = rng(5), J = [], sh = .33, yS = 1.17, a = .33, b = .33;
  const P = (i, x, y, z = 0) => { J[i] = [x, y, z]; };
  P(0, 0, .30); P(1, 0, .86); P(2, 0, 1.36); J[3] = H(0, -.35, .3); J[4] = H(0, .85, 0); P(5, sh, yS); P(6, sh, yS - a); P(7, sh, yS - a - b); P(8, -sh, yS); P(9, -sh, yS - a); P(10, -sh, yS - a - b);
  P(11, .1, .3); P(12, .1, .2); P(13, .1, .05); P(14, -.1, .3); P(15, -.1, .2); P(16, -.1, .05);
  for (const s of [1, -1]) { const k = s > 0 ? 0 : 1; J[17 + k] = J[19 + k] = J[21 + k] = H(s * .36, .14, .82); J[23 + k] = H(s * .36, .56, .92); J[26 + k] = H(s, 0, 0); }
  P(25, .08, 1.33, .26);
  const sn = 0xf3f7ff, S = (f, k, s) => lumpyD(f, k, s);
  G.add(ellipsoid(.54, .49, .54, 40, 30, S(2.2, .06, 1)), { at: X(0, .43, 0), c: sn, r: .8, t: T.SNOW, bone: 0 });
  G.add(ellipsoid(.40, .37, .39, 36, 26, S(2.6, .055, 4)), { at: X(0, 1.03, 0), c: sn, r: .8, t: T.SNOW, bone: 1 });
  G.add(grid(44, 32, (u, v) => { const aa = u * TAU, bb = v * PI, d = [Math.sin(bb) * Math.sin(aa), Math.cos(bb), Math.sin(bb) * Math.cos(aa)], k = 1 + .10 * Math.exp(-((Math.abs(d[0]) - .55) ** 2 + (d[1] + .35) ** 2 + (d[2] - .7) ** 2) * 8); return [d[0] * R * k * 1.03, d[1] * R * k * .98, d[2] * R * k]; }), { at: X(...hc), c: sn, r: .7, t: T.FACE, loc: p => [p[0] / R, (p[1] - hc[1]) / R, p[2] / R], bone: 2 });
  G.add(grid(16, 18, (u, v) => { const q = u * TAU, rr = (1 - v) ** .85 * .205 * (1 + .06 * Math.sin(v * 34)); return [Math.sin(q) * rr * R, (Math.cos(q) * rr + v * .10) * R, v * 1.0 * R]; }), { at: X(...H(0, -.06, .90)), c: (p, uv) => mixc(lin(0xff7a1a), lin(0xe85a10), Math.sin(uv[1] * 40) * .5 + .5), r: .55, bone: 2 });
  for (const s of [1, -1]) {
    const k = s > 0 ? 0 : 1, er = R * .245, c = H(s * .36, .14, .82);
    G.add(ellipsoid(er, er, er, 24, 16), { at: X(...c), t: T.EYE, loc: (p, uv, raw) => raw, bone: 17 + k });
    G.add(cap(er * 1.09, 1.6, 20, 8), { at: X(...c), c: 0xdfe8f8, r: .8, bone: 19 + k }); G.add(cap(er * 1.08, 1.6, 20, 8), { at: X(...c, PI, 0, 0), c: 0xdfe8f8, r: .8, bone: 21 + k });
    G.add(tube([H(s * .16, .55, .95), H(s * .36, .64, .94), H(s * .60, .52, .82)], [.05 * R, .055 * R, .03 * R], 7, 8), { c: 0x3b2415, t: T.WOOD, r: .9, bone: 23 + k });
    const i = s > 0 ? 5 : 8, x = s * sh, y1 = yS - a, y2 = y1 - b;
    G.add(tube([[x - s * .06, yS + .02, 0], [x + s * .01, yS - a * .5, .012], [x, y1, 0], [x + s * .012, y1 - b * .5, -.01], [x, y2, 0]], [.027, .024, .025, .021, .019], 9, 20, 1, (q, v) => 1 + .12 * Math.sin(q * 3 + v * 20)), { c: 0x4a2f1c, t: T.WOOD, r: .95, bone: p => { const q = sstep(y1 + .07, y1 - .07, p[1]); return [[i, 1 - q], [i + 1, q]]; } });
    for (const [dx, dz, l] of [[.0, .055, .13], [.045, 0, .15], [0, -.055, .12], [-.05, .02, .09]]) G.add(tube([[x, y2 + .02, 0], [x + s * dx * .7, y2 - l * .5, dz * .8], [x + s * dx * 1.2, y2 - l, dz * 1.4]], [.016, .013, .007], 6, 6), { c: 0x4a2f1c, t: T.WOOD, r: .95, bone: i + 2 });
  }
  for (let i = 0; i < 3; i++) { const y = 1.18 - i * .13, z = Math.sqrt(Math.max(0, 1 - ((y - 1.03) / .37) ** 2)) * .385; G.add(ellipsoid(.030, .030, .020, 10, 8, S(4, .2, i)), { at: X(0, y, z), c: 0x15151a, r: .45, bone: 1 }); }
  // top hat with a holly band
  const tl = X(...H(.05, .80, -.06), -.10, 0, -.14);
  G.add(lathe([[.02, .36], [.185, .36], [.200, .345], [.190, .20], [.182, .03], [.20, .02], [.315, .025], [.325, .005], [.31, -.012], [.12, -.02]], 36, 34), { at: tl, c: 0x20202c, r: .65, bone: B.HAT }); G.add(lathe([[.186, .105], [.197, .10], [.195, .04], [.184, .035]], 34, 6), { at: tl, c: 0xb8202a, r: .6, bone: B.HAT });
  for (const [q, s] of [[-.5, 1], [.5, -1]]) G.add(ellipsoid(.055, .008, .026, 14, 6, d => 1 + .18 * Math.sin(Math.atan2(d[2], d[0]) * 8)), { at: tl.clone().multiply(X(.10 + q * .06, .075, .175, 1.3, 0, q)), c: 0x1f8a3c, r: .4, bone: B.HAT });
  for (const q of [[.09, .085], [.115, .07], [.10, .06]]) G.add(ellipsoid(.014), { at: tl.clone().multiply(X(q[0], q[1], .19)), c: 0xe0242c, r: .2, bone: B.HAT });
  // scarf
  const cs = [0xc8202c, 0xf4ecdc, 0x1f7a3a, 0xf4ecdc]; G.add(torus(.215, .056, 36, 12, (q) => 1 + .1 * Math.sin(q * 3)), { at: X(0, 1.345, .005, .08, 0, 0), c: (p, uv) => cs[Math.floor(uv[0] * 16) % 4], t: T.KNIT, r: .95, loc: (p, uv) => [uv[1] * 11, uv[0] * 90, 0], bone: 1 });
  for (const k of [0, 1]) G.add(tube([[.09 + k * .04, 1.32, .22], [.11 + k * .06, 1.2, .36], [.14 + k * .08, 1.0 - k * .05, .41]], [.045, .055, .058], 10, 12, .4), { c: (p, uv) => cs[Math.floor(uv[1] * 6) % 4], t: T.KNIT, r: .95, loc: (p, uv) => [uv[0] * 11, uv[1] * 30, 0], bone: p => { const q = sstep(1.30, 1.12, p[1]); return [[B.SC, q], [1, 1 - q]]; } });
  return new Actor(G.build(true), { joints: J, leg: .30, torso: 1.06, R, armA: a, armB: b, thigh: .1, shin: .1, legs: false, seed: 9, iris: 0x07070a, scale: o.scale ?? 1, hand: .06, mouth: [1, -.42, .55, 1.62], lip: 0x3a4660, env: .4 });
}

/* -------------------------------------------------------------- reindeer */
const RP = [-1, 0, 1, 0, 3, 0, 5, 0, 7, 0, 9, 2, 2, 0, 2, 2, 2, 2]; // body,neck,head, FLu,FLl, FRu,FRl, BLu,BLl, BRu,BRl, earL,earR, tail, eyeL,eyeR, lidL,lidR
let deerGeo, deerJ;
function deerGeometry() {
  const G = new Geo(), J = [[0, 1.0, 0], [0, 1.16, .50], [0, 1.66, .78], [.13, .92, .40], [.13, .50, .40], [-.13, .92, .40], [-.13, .50, .40], [.14, .95, -.46], [.14, .52, -.52], [-.14, .95, -.46], [-.14, .52, -.52], [.11, 1.86, .74], [-.11, 1.86, .74], [0, 1.16, -.66], [.118, 1.815, .925], [-.118, 1.815, .925], [.118, 1.815, .925], [-.118, 1.815, .925]];
  const br = lin(0x8a5a34), dk = lin(0x5a361e), lt = lin(0xe8cfae);
  G.add(tube([[0, 1.05, -.66], [0, 1.06, -.42], [0, 1.0, 0], [0, 1.04, .32], [0, 1.10, .52]], [.15, .235, .235, .24, .17], 24, 26, 1.05, (a, v) => 1 + .03 * Math.sin(a * 2)), { c: p => mixc(lt, br, sstep(.80, .98, p[1])), r: .85, t: T.FUR, bone: 0 });
  G.add(tube([[0, 1.06, .42], [0, 1.30, .62], [0, 1.55, .72], [0, 1.72, .78]], [.19, .15, .118, .12], 20, 18, 1.1), { c: p => mixc(br, lt, sstep(.62, .80, p[2]) * sstep(1.65, 1.35, p[1])), r: .9, t: T.FUR, bone: (p, uv) => { const k = sstep(.55, .95, uv[1]), j = sstep(.0, .35, uv[1]); return k > 0 ? [[2, k], [1, 1 - k]] : [[1, j], [0, 1 - j]]; } });
  G.add(torus(.165, .055, 26, 10, lumpy(6, .25)), { at: X(0, 1.13, .50, .75, 0, 0), c: 0xf7efe2, t: T.FUR, r: 1, bone: 0 });
  G.add(ellipsoid(.155, .155, .175, 24, 18), { at: X(0, 1.79, .84), c: br, r: .85, t: T.FUR, bone: 2 });
  G.add(tube([[0, 1.77, .90], [0, 1.72, 1.06], [0, 1.69, 1.17]], [.115, .092, .088], 20, 12, .92), { c: p => mixc(br, lt, sstep(.95, 1.10, p[2])), r: .8, t: T.FUR, bone: 2 });
  G.add(ellipsoid(.052, .042, .038, 14, 10), { at: X(0, 1.735, 1.24), c: 0x1a100c, r: .18, bone: 2 });
  G.add(tube([[-.05, 1.655, 1.20], [0, 1.638, 1.235], [.05, 1.655, 1.20]], .007, 6, 8), { c: 0x2a1610, bone: 2 });
  for (const s of [1, -1]) {
    const k = s > 0 ? 0 : 1, c = [s * .118, 1.815, .925], ea = .75 * s, ec = Math.cos(ea), es = Math.sin(ea);
    G.add(ellipsoid(.058, .058, .058, 22, 16), { at: X(...c), t: T.EYE, loc: (p, uv, r) => [r[0] * ec - r[2] * es, r[1], r[0] * es + r[2] * ec], bone: 14 + k }); G.add(cap(.0625, 1.6, 16, 7), { at: X(...c), c: mixc(br, dk, .3), bone: 16 + k });
    G.add(ellipsoid(.115, .036, .052, 14, 10, d => 1 - .3 * Math.max(0, d[0] * s)), { at: X(s * .22, 1.90, .74, 0, s * .5, s * .32), c: p => mixc(br, lin(0xe2a894), sstep(.74, .79, p[2])), r: .85, bone: 11 + k });
    // antlers
    const A = (pts, rr) => G.add(tube(pts, rr, 8, 14), { c: (p, uv) => mixc(lin(0x9a6b42), lin(0xe6c89a), uv[1]), r: .7, t: T.WOOD, bone: 2 });
    A([[s * .07, 1.92, .78], [s * .17, 2.10, .68], [s * .30, 2.28, .64], [s * .30, 2.50, .72], [s * .20, 2.66, .82]], [.026, .024, .021, .016, .006]); A([[s * .14, 2.05, .70], [s * .15, 2.12, .86], [s * .12, 2.20, .97]], [.018, .014, .005]); A([[s * .27, 2.24, .65], [s * .40, 2.34, .72], [s * .45, 2.46, .80]], [.017, .013, .005]); A([[s * .31, 2.40, .68], [s * .41, 2.52, .62], [s * .43, 2.64, .60]], [.015, .011, .004]);
    for (const f of [1, 0]) {
      const i = (f ? 3 : 7) + (s > 0 ? 0 : 2), q = J[i], h = J[i + 1], hk = f ? 0 : -.02;
      G.add(tube([[q[0], q[1] + .10, q[2]], [q[0], q[1] - .1, q[2] + (f ? 0 : .02)], h, [h[0], h[1] - .22, h[2] + .01], [h[0], .10, h[2] + .02 + hk]], f ? [.11, .085, .05, .036, .038] : [.15, .115, .055, .038, .038], 12, 20), { c: p => mixc(dk, br, sstep(.35, .75, p[1])), r: .85, t: T.FUR, bone: p => { const w = sstep(h[1] + .1, h[1] - .1, p[1]); return [[i, 1 - w], [i + 1, w]]; } });
      G.add(lathe([[.01, .115], [.042, .11], [.050, .05], [.058, .0], [.02, .0]], 14, 8, 1, 1.25), { at: X(h[0], 0, h[2] + .035 + hk), c: 0x1d130e, r: .4, bone: i + 1 });
    }
  }
  G.add(ellipsoid(.07, .11, .06, 14, 10, lumpyD(6, .2)), { at: X(0, 1.16, -.74, .7, 0, 0), c: 0xf7efe2, t: T.FUR, r: 1, bone: 13 });
  // harness: collar, bells, blanket
  G.add(torus(.235, .028, 30, 8), { at: X(0, 1.05, .34, PI / 2, 0, 0, 1, 1, 1.1), c: 0xb3141f, r: .4, bone: 0 });
  for (let i = 0; i < 9; i++) { const q = lerp(-1.9, 1.9, i / 8); G.add(ellipsoid(.027), { at: X(Math.sin(q) * .262, 1.05 - Math.cos(q) * .262 * 1.08, .345), c: 0xffc23d, m: 1, r: .18, bone: 0 }); }
  const bl = lathe([[.250, .19], [.256, .17], [.256, -.17], [.250, -.19]], 30, 26); G.add({ ...bl }, { at: X(0, 1.02, -.06, PI / 2, 0, 0, 1, 1, 1), c: (p) => Math.abs(p[2] + .06) > .135 ? 0xf0b83c : 0xb3141f, r: .7, bone: 0 });
  deerJ = J; deerGeo = G.build(true);
}
export class Reindeer {
  constructor(seed = 1) {
    if (!deerGeo) deerGeometry(); this.seed = seed; this.mat = uber({ iris: 0x2a1408, env: .4 }); this.mat.userData.u.uMouth2.value.w = 1.05;
    const b = this.b = RP.map(() => new THREE.Bone()); RP.forEach((p, i) => { const q = deerJ[i]; if (p >= 0) { const r = deerJ[p]; b[i].position.set(q[0] - r[0], q[1] - r[1], q[2] - r[2]); b[p].add(b[i]); } else b[i].position.set(...q); });
    this.mesh = new THREE.SkinnedMesh(deerGeo, this.mat); this.mesh.add(b[0]); this.mesh.updateMatrixWorld(true); this.mesh.bind(new THREE.Skeleton(b), new THREE.Matrix4()); this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.rotation.order = 'YXZ'; this.y0 = deerJ[0][1];
  }
  // run: 0 standing .. 1 galloping
  pose(t, run, look = 0) {
    const b = this.b, ph = t * 2 * PI * 2 + this.seed * 1.3, g = run, S = Math.sin, C = Math.cos, id = this.seed * 2.1;
    b[0].position.y = this.y0 + g * .07 * S(ph + .6); b[0].rotation.x = g * .13 * S(ph + 1.9);
    b[1].rotation.x = -g * .16 * S(ph + 1.4) + (1 - g) * (.05 * S(t * .9 + id)); b[2].rotation.set(g * (.12 * S(ph + .8) + .12) + (1 - g) * (.10 * S(t * 1.3 + id) + .06), (1 - g) * (.35 * noise1(t * .45 + id) + look), (1 - g) * .08 * noise1(t * .6 + id + 4));
    const leg = (u, l, p, back) => { b[u].rotation.x = g * (-.15 + .80 * S(ph + p)); b[l].rotation.x = back ? g * (.55 + .55 * S(ph + p - 1.5)) : g * (.75 + .70 * S(ph + p - 1.7)); if (!back) b[l].rotation.x *= 1; };
    leg(3, 4, 0, false); leg(5, 6, -.55, false); leg(7, 8, PI + .4, true); leg(9, 10, PI - .15, true);
    b[11].rotation.z = .15 * S(ph * .5) * g + .12 * noise1(t * 1.7 + id); b[12].rotation.z = -b[11].rotation.z; b[13].rotation.x = .25 * S(ph) * g + .2 * S(t * 7 + id) * (1 - g) * sstep(.6, 1, noise1(t * .8 + id));
    const bl = ((t + id) % 3.1) < .15 ? .6 : -.95; b[16].rotation.set(bl, .75, 0, 'YXZ'); b[17].rotation.set(bl, -.75, 0, 'YXZ');
  }
}
