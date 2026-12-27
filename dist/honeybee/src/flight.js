import * as THREE from 'three';
import { Bees } from './beemodel.js';
import { clamp, lerp, smooth, rng, TAU, noise1 } from './util.js';
import { sfPoint, groundY } from './layout.js';
import { pose } from './camera.js';

// ---------------------------------------------------------------------------
// Bees in the air. Each one is a closed-form path in film time, so every frame
// stands alone. How a bee holds herself follows from how she moves: nose along
// the velocity, tail hanging when she is slow, and banked so that lift balances
// gravity plus the turn she is pulling.
// ---------------------------------------------------------------------------

const G = 981, V3 = () => new THREE.Vector3();
const _a = V3(), _b = V3(), _c = V3(), _f = V3(), _r = V3(), _u = V3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0);

/** The camera's place and a calm version of where it looks (no head shake). */
const _s = { t: NaN, p: V3(), f: V3(), r: V3(), u: V3() };
function calm(t) {
  if (_s.t === t) return _s;
  _s.t = t; _s.f.set(0, 0, 0); _s.u.set(0, 0, 0);
  for (let k = -3; k <= 3; k++) {
    const v = pose(clamp(t + k * 0.11, 0, 45)), w = 1 - Math.abs(k) / 4.5;
    _s.f.addScaledVector(_a.set(0, 0, -1).applyQuaternion(v.quat), w);
    _s.u.addScaledVector(_a.set(0, 1, 0).applyQuaternion(v.quat), w);
    if (k === 0) _s.p.copy(v.pos);
  }
  _s.u.y += 1.5; _s.f.normalize(); _s.r.crossVectors(_s.f, _s.u).normalize(); _s.u.crossVectors(_s.r, _s.f);
  return _s;
}

// --- one: those who fly home with her ------------------------------------------
// ahead, right, up (cm), when she joins, from which side, when she turns off
const COMPANY = [
  [6.2, 2.4, 0.5, 30.95, 1, 36.3], [8.8, -3.4, 1.3, 31.35, -1, 36.0], [5.2, -2.7, -1.5, 32.3, -1, 35.2], [13, 1.2, 2.6, 31.1, 1, 36.6],
  [16, 6.4, -2.0, 31.6, 1, 36.4], [19, -7.5, 0.4, 31.2, -1, 36.2], [24, 3.0, 5.5, 31.0, 1, 36.7], [27, -4.0, -3.2, 31.9, -1, 36.1],
  [34, 12, 2.5, 31.3, 1, 36.5], [38, -13, 5.0, 31.5, -1, 36.4], [48, 5, -1.5, 31.0, 1, 36.6], [56, -9, 7.0, 31.4, -1, 36.8], [70, 16, 4.0, 31.2, 1, 36.7],
].map(([ahead, side, up, join, from, leave], i) => ({ ahead, side, up, join, from, leave, i, spot: V3().set(-10.5 + (i * 7.3) % 21, 40.02, -36.5 + (i * 2.9) % 5) }));
function company(b, t, out) {
  const S = calm(t), n = (k, w) => noise1(t * w + b.i * 7.7, 60 + b.i * 3 + k);
  const come = 1 - smooth(b.join - 1.0, b.join + 0.5, t), size = Math.min(1, b.ahead / 16);
  out.copy(S.p)
    .addScaledVector(S.f, b.ahead * (1 + 0.30 * n(0, 0.55)) - come * 0.6 * b.ahead)
    .addScaledVector(S.r, b.side + (1.1 + 2.4 * size) * n(1, 0.75) + b.from * come * (22 + b.ahead))
    .addScaledVector(S.u, b.up + (0.8 + 1.6 * size) * n(2, 0.9) + come * 9 + 0.10 * Math.sin(t * 11 + b.i));
  // home: each to her own landing place on the board
  const land = smooth(b.leave - 0.1, b.leave + 1.5, t);
  if (land > 0) { _c.copy(b.spot); _c.y += 7 * (1 - land) * land * 4; _c.z -= 10 * (1 - land); out.lerp(_c, land); }
  return land > 0.985 ? 0 : 1;
}

// --- two: the traffic at the door ------------------------------------------------
const TRAFFIC = (() => {
  const r = rng(4242), list = [];
  for (let i = 0; i < 40; i++) {
    const a = r.range(-0.95, 0.95), far = r.range(110, 300);
    list.push({
      out: i % 5 < 2, T: r.range(5.5, 9), o: r(), seed: r(), size: r.range(0.92, 1.06),
      far: V3().set(Math.sin(a) * far, r.range(75, 170), -30 - Math.cos(a) * far),
      gate: V3().set(r.range(-12, 12), r.range(43.5, 54), r.range(-58, -44)), spot: V3().set(r.range(-11, 11), 40.02, r.range(-38, -31)),
    });
  }
  return list;
})();
const bez = (o, a, b, c, d, t) => { const s = 1 - t; return o.set(0, 0, 0).addScaledVector(a, s * s * s).addScaledVector(b, 3 * s * s * t).addScaledVector(c, 3 * s * t * t).addScaledVector(d, t * t * t); };
function traffic(b, t, out) {
  let c = (t / b.T + b.o) % 1;
  if (b.out) c = 1 - c;                                   // the same way, flown outwards
  const fly = clamp(c / 0.78), s = b.out ? 1 - Math.pow(1 - fly, 0.62) : 1 - Math.pow(1 - fly, 1.7);
  _b.copy(b.gate).lerp(b.far, 0.35); _b.y += 12;
  bez(out, b.far, _b, b.gate, b.spot, s);
  const hang = smooth(0.55, 0.8, fly) * (1 - smooth(0.88, 1, fly));
  out.x += 1.6 * hang * Math.sin(t * 3.1 + b.seed * 40); out.y += 0.9 * hang * Math.sin(t * 4.3 + b.seed * 70);
  if (c > 0.78) out.z += (c - 0.78) / 0.22 * (-26.5 - b.spot.z);              // on foot, in through the slot
  return 1 - smooth(0.965, 1, fly);
}

// --- three: workers in the flower field, hanging before one bloom after another ----
const FIELD = (() => {
  const r = rng(31337), list = [];
  for (let i = 0; i < 30; i++) {
    const t0 = r.range(15.5, 26.5), v = pose(t0), f = V3().set(0, 0, -1).applyQuaternion(v.quat).setY(0).normalize(), s = V3().set(-f.z, 0, f.x);
    const c = v.pos.clone().addScaledVector(f, r.range(22, 150)).addScaledVector(s, (r() < 0.5 ? -1 : 1) * r.range(9, 80));
    c.y = Math.max(groundY(c.x, c.z) + 30, v.pos.y + r.range(-26, 9));
    if (i === 0) c.copy(sfPoint(-5.0, 2.6, 7));
    if (i === 1) c.copy(sfPoint(6.0, 4.0, 11));
    list.push({ c, seed: r(), size: r.range(0.92, 1.06), reach: i < 2 ? 3 : r.range(5, 16) });
  }
  return list;
})();
function field(b, t, out) {
  // rest at a flower, dart to the next, rest again
  const T = 1.5 + b.seed, k = t / T + b.seed * 9, i = Math.floor(k), e = smooth(0.62, 1, k - i), at = (j, c) => noise1(j * 1.37 + 0.5, 200 + c + Math.floor(b.seed * 900)) * b.reach * 1.6;
  out.set(lerp(at(i, 0), at(i + 1, 0), e), 0.35 * lerp(at(i, 1), at(i + 1, 1), e), lerp(at(i, 2), at(i + 1, 2), e)).add(b.c);
  out.y += 0.35 * Math.sin(t * 5.1 + b.seed * 50); out.x += 0.3 * Math.sin(t * 3.7 + b.seed * 80);
  return 1;
}

// --- four: the ones who shoot past in the open ----------------------------------------
// when, how far ahead, right, up, and which way across (right, up, forward) in cm/s
const PASSERS = [[9.0, 13, 1.5, 1.2, 105, 12, 60], [9.85, 9, -2.2, 0.8, -120, 10, -20], [11.7, 15, 3.0, 2.2, 90, 6, -60], [14.75, 8.5, 2.0, 1.4, 80, 14, 150], [16.7, 11, -2.0, 1.0, -130, 0, 40], [18.5, 16, 3.0, 2.5, 95, -8, -10], [27.6, 14, 2.5, 1.0, 110, 10, 40], [28.55, 12, -3.0, 1.8, -90, 8, 60]].map((p, i) => {
  const S = calm(p[0]);
  return { i, t0: p[0], p: S.p.clone().addScaledVector(S.f, p[1]).addScaledVector(S.r, p[2]).addScaledVector(S.u, p[3]), v: V3().addScaledVector(S.r, p[4]).addScaledVector(S.u, p[5]).addScaledVector(S.f, p[6]) };
});
function passer(b, t, out) {
  const d = t - b.t0;
  out.copy(b.p).addScaledVector(b.v, d * (0.72 + 0.28 * Math.min(1, Math.abs(d) * 2)));
  out.y += 1.3 * Math.sin(d * 5 + b.i) + 9 * d * d; out.x += 1.6 * Math.sin(d * 3.3 + b.i * 2);
  return 1;
}

export async function buildFlight({ breathe = async () => {} } = {}) {
  const NEAR = 20, FAR = 80;
  const mates = new Bees({ count: COMPANY.length, detail: 'near', rides: true }), near = new Bees({ count: NEAR, detail: 'near' }), far = new Bees({ count: FAR, detail: 'far' });
  const group = new THREE.Group(), over = new THREE.Group();
  for (const b of [mates, near, far]) { group.add(b.group); over.add(b.over); }
  await breathe();

  const p = V3(), p0 = V3(), p1 = V3(), v = V3(), acc = V3(), eye = V3(), H = 1 / 60;
  const fr = new THREE.Frustum(), pv = new THREE.Matrix4(), ball = new THREE.Sphere(V3(), 1.5);
  let list = [];
  function add(kind, b, t, seed, size, mate) {
    const wing = kind(b, t, p); kind(b, t - H, p0); kind(b, t + H, p1);
    const d = p.distanceTo(eye);
    ball.center.copy(p);
    if (d > 1200 || !fr.intersectsSphere(ball)) return;
    v.subVectors(p1, p0).multiplyScalar(0.5 / H); acc.copy(p1).add(p0).addScaledVector(p, -2).multiplyScalar(1 / (H * H));
    const speed = v.length(), slow = 1 - smooth(12, 95, speed);
    if (acc.length() > 1400) acc.setLength(1400);
    // lift points against gravity and into the turn
    _u.set(0, G, 0).addScaledVector(acc, 0.75).normalize();
    _f.copy(v); _f.y *= 0.55;
    if (speed < 14) _f.lerp(_a.set(Math.sin(seed * 40 + t * 0.35), 0, Math.cos(seed * 40 + t * 0.35)).multiplyScalar(14), 1 - speed / 14);
    if (wing < 0.02) { _u.set(0, 1, 0); _f.set(0.25 * Math.sin(seed * 60), 0, b.out ? -1 : 1); }
    _f.normalize(); _r.crossVectors(_f, _u).normalize(); _u.crossVectors(_r, _f).normalize();
    _q.setFromRotationMatrix(_m.makeBasis(_r, _u, _f.negate())).multiply(new THREE.Quaternion().setFromAxisAngle(X, wing * (0.10 + 0.52 * slow)));
    // nobody flies through her head
    if (d < 2.4) p.addScaledVector(_a.subVectors(p, eye).normalize(), 2.4 - d);
    list.push({ d, mate, p: p.clone(), q: _q.clone(), wing, seed, size, walk: wing < 0.02 ? clamp(speed / 3) : 0 });
  }
  const put = (bees, i, b, t) => bees.put(i, b.p, b.q, {
    size: b.size, gait: t * 14 + b.seed * 9, walk: b.walk, fly: b.wing, wing: (t * 23.7 + b.seed * 5) % 1, head: [0.25 * noise1(t * 1.3 + b.seed * 90, 7), 0.10 * noise1(t * 1.1 + b.seed * 70, 8)],
    probe: 0, ant: [t * 2.1 + b.seed * 9, t * 2.5 + b.seed * 4], breathe: t * 3 + b.seed * 10, pollen: b.seed > 0.35 ? 0.9 : 0, seed: b.seed,
  });

  function update(t, camera, view) {
    eye.copy(camera.position); list = [];
    camera.updateMatrixWorld();
    fr.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (t > 29.6 && t < 38.2) for (const b of COMPANY) if (t > b.join - 1) add(company, b, t, (b.i * 0.381 + 0.17) % 1, 0.94 + 0.02 * (b.i % 6), true);
    if (t < 12 || t > 32) for (const b of TRAFFIC) add(traffic, b, t, b.seed, b.size);
    if (t > 14.5 && t < 28.5) for (const b of FIELD) add(field, b, t, b.seed, b.size);
    for (const b of PASSERS) if (Math.abs(t - b.t0) < 1.7) add(passer, b, t, (b.i * 0.29 + 0.4) % 1, 1);
    list.sort((a, b) => a.d - b.d);
    let m = 0, n = 0, k = 0;
    for (const b of list) {
      if (b.mate) put(mates, m++, b, t);
      else if (n < NEAR && b.d < 45) put(near, n++, b, t);
      else if (k < FAR) put(far, k++, b, t);
    }
    mates.setCount(m); near.setCount(n); far.setCount(k);
    mates.commit(); near.commit(); far.commit();
  }
  return { group, over, from: 5, to: 39.6, update };
}
