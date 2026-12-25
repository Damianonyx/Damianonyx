// One unbroken camera move.
//
// The film happens in two places: the watch, and Saturn. Both are the same
// point: Saturn's frame is the watch's frame, reached by flying down the
// tunnel. Positions are keyed in an "unrolled" space where the second visit
// lies at the far end of the tunnel, so the path is a single spline whose end
// matches its beginning.
import * as THREE from '../vendor/three.module.min.js';
import { DURATION, CUE, swing } from './timeline.js';
import { clamp, smooth, DEG } from './util.js';

/** Where Saturn (and the rebuilt watch) sits in unrolled space. */
const HOME = new THREE.Vector3(0, 0, -156);

// Saturn frame -> unrolled: its north (+z, the dial normal) points to world up,
// so the rings lie level as the camera flies in from -y.
export const toWorld = (v) => new THREE.Vector3(v.x, v.z, -v.y).add(HOME);
export const toLocal = (p) => {
  const q = p.clone().sub(HOME);
  return new THREE.Vector3(q.x, -q.z, q.y);
};
const dirToWorld = (v) => new THREE.Vector3(v.x, v.z, -v.y);
const dirToLocal = (v) => new THREE.Vector3(v.x, -v.z, v.y);

/** Matrix taking unrolled space to the Saturn frame. */
export const WORLD_TO_LOCAL = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, HOME.z, 0, 1, 0, 0, 0, 0, 0, 1);

/** After this moment everything is drawn in the Saturn frame. */
export const REBASE = 18.12;

const A = (t, p, look, o = {}) => ({ t, p: new THREE.Vector3(...p), l: new THREE.Vector3(...look), up: new THREE.Vector3(0, 1, 0), fov: 35, ...o });
const B = (t, p, look, o = {}) => ({
  t,
  p: toWorld(new THREE.Vector3(...p)),
  l: toWorld(new THREE.Vector3(...look)),
  fov: 40,
  ...o,
  up: dirToWorld(new THREE.Vector3(...(o.up ?? [0, 0, 1]))),
});

const OPEN_P = [5.6, -2.6, 23.4], OPEN_L = [0.0, 1.05, 0];

// aperture is in pixels of blur at infinity (1080p); focus is a distance or null for "the target"
const KEYS = [
  A(0, OPEN_P, OPEN_L, { ap: 26 }),
  A(2.2, [4.9, -1.6, 19.2], [0.0, 0.9, 0], { ap: 28 }),
  A(4.3, [1.6, 0.6, 11.2], [-0.5, 1.2, 0], { ap: 30 }),
  A(6.1, [-2.5, 2.7, 6.3], [-1.55, 1.75, -0.1], { ap: 30, fov: 34 }),
  A(7.5, [-1.6, 0.7, 7.6], [-0.35, 0.35, -0.2], { ap: 28 }),
  A(9.1, [0.5, -0.4, 14.5], [0, 0, 0], { ap: 18 }),
  A(11.2, [1.3, -0.8, 25.5], [0, 0.1, 0], { ap: 13 }),
  A(13.3, [0.8, -0.4, 34.5], [0, 0.75, 0], { ap: 9 }),
  A(15.0, [0.1, 0.0, 31.0], [0, 0.45, 0], { ap: 9 }),
  A(16.45, [0, 0, 14.5], [0, 0, 1], { ap: 14, fov: 36 }),
  A(17.35, [0, 0, 6.6], [0, 0, 2], { ap: 16, fov: 38 }),
  A(18.0, [0, 0, 2.75], [0, 0, -6], { ap: 10, fov: 44, fd: 12 }),
  A(18.7, [0, 0.0, -3.2], [0, 0.2, -16], { ap: 9, fov: 56, fd: 16 }),
  A(19.8, [0.3, 0.5, -15], [1.6, 1.2, -29], { ap: 9, fov: 62, fd: 18 }),
  A(21.4, [2.6, 1.8, -34], [3.6, 0.8, -50], { ap: 9, fov: 64, fd: 18 }),
  A(23.0, [2.0, -1.4, -53], [-1.4, -3.0, -69], { ap: 9, fov: 64, fd: 18 }),
  A(24.6, [-2.6, -2.2, -73], [-4.0, -0.2, -89], { ap: 9, fov: 64, fd: 18 }),
  A(26.2, [-2.8, 1.4, -93], [-1.5, 2.6, -110], { ap: 8, fov: 62, fd: 20 }),
  B(27.9, [-1.8, -42, 3.2], [-0.5, -20, 1.6], { ap: 6, fov: 56, fd: 30 }),
  B(29.5, [-3.6, -26.5, 4.6], [0, 0, 0.2], { ap: 4, fov: 44, fd: 25 }),
  B(31.3, [-5.6, -16.6, 3.3], [0.3, 0, 0], { ap: 5, fov: 40 }),
  B(33.0, [-5.8, -10.2, 1.6], [0.5, 0, 0.1], { ap: 6, fov: 41 }),
  B(34.4, [-4.4, -6.3, 0.52], [0.3, -0.9, 0.1], { ap: 8, fov: 46, fd: 3.2 }),
  B(35.7, [-2.4, -3.55, 0.0], [0.6, -0.5, 0.06], { ap: 9, fov: 50, fd: 2.0 }),
  B(36.6, [-0.4, -3.3, -0.09], [1.6, -0.6, 0.12], { ap: 9, fov: 50, fd: 2.0 }),
  B(37.5, [1.5, -4.4, 0.75], [0.5, 0.0, 0.1], { ap: 8, fov: 46, fd: 3.5 }),
  B(38.6, [2.6, -7.8, 5.6], [0.1, 0, 0], { ap: 7, fov: 40 }),
  B(39.9, [1.5, -7.0, 14.6], [0, 0, 0], { ap: 8, fov: 36, up: [0, 0.45, 0.9] }),
  B(41.4, [0.9, -3.6, 19.8], [0, 0.0, 0], { ap: 12, fov: 35, up: [0, 1, 0.12] }),
  B(43.2, [3.6, -2.7, 22.2], [0, 0.65, 0], { ap: 20, fov: 35, up: [0, 1, 0] }),
  B(45, OPEN_P, OPEN_L, { ap: 26, fov: 35, up: [0, 1, 0] }),
];
for (const k of KEYS) k.fd ??= null;

const CH = ['p', 'l', 'up'];

/** Catmull-Rom on uneven keys, tangents limited so nothing overshoots. */
function evalKeys(t) {
  let i = 0;
  while (i < KEYS.length - 2 && t >= KEYS[i + 1].t) i++;
  const k1 = KEYS[i], k2 = KEYS[i + 1];
  const wrapBack = (k) => ({ ...k, t: k.t - DURATION, p: toLocal(k.p), l: toLocal(k.l), up: dirToLocal(k.up) });
  const wrapFwd = (k) => ({ ...k, t: k.t + DURATION, p: toWorld(k.p), l: toWorld(k.l), up: dirToWorld(k.up) });
  const k0 = i > 0 ? KEYS[i - 1] : wrapBack(KEYS[KEYS.length - 2]);
  const k3 = i < KEYS.length - 2 ? KEYS[i + 2] : wrapFwd(KEYS[1]);
  const h = k2.t - k1.t, u = clamp((t - k1.t) / h);
  const h00 = 2 * u ** 3 - 3 * u * u + 1, h10 = u ** 3 - 2 * u * u + u, h01 = -2 * u ** 3 + 3 * u * u, h11 = u ** 3 - u * u;
  const tan = (a, b, c, ta, tb, tc) => {
    const d1 = (b - a) / (tb - ta), d2 = (c - b) / (tc - tb);
    if (d1 * d2 <= 0) return 0;
    const m = (d1 * (tc - tb) + d2 * (tb - ta)) / (tc - ta);
    const lim = 3 * Math.min(Math.abs(d1), Math.abs(d2));
    return Math.sign(m) * Math.min(Math.abs(m), lim);
  };
  const f = (a, b, c, d) => h00 * b + h10 * h * tan(a, b, c, k0.t, k1.t, k2.t) + h01 * c + h11 * h * tan(b, c, d, k1.t, k2.t, k3.t);
  const out = { fov: f(k0.fov, k1.fov, k2.fov, k3.fov), ap: f(k0.ap, k1.ap, k2.ap, k3.ap) };
  for (const c of CH) {
    out[c] = new THREE.Vector3(f(k0[c].x, k1[c].x, k2[c].x, k3[c].x), f(k0[c].y, k1[c].y, k2[c].y, k3[c].y), f(k0[c].z, k1[c].z, k2[c].z, k3[c].z));
  }
  const d1 = k1.fd ?? k1.p.distanceTo(k1.l), d2 = k2.fd ?? k2.p.distanceTo(k2.l);
  const w = smooth(0, 1, u);
  out.fd = Math.exp(Math.log(d1) * (1 - w) + Math.log(d2) * w);
  // while both keys simply track their target, keep it exactly sharp
  if (k1.fd === null && k2.fd === null) out.fd = out.p.distanceTo(out.l);
  return out;
}

/** evalKeys over any time, expressed in the unrolled frame of the current loop. */
function sample(t) {
  if (t < 0) {
    const s = evalKeys(t + DURATION);
    return { ...s, p: toLocal(s.p), l: toLocal(s.l), up: dirToLocal(s.up) };
  }
  if (t >= DURATION) {
    const s = evalKeys(t - DURATION);
    return { ...s, p: toWorld(s.p), l: toWorld(s.l), up: dirToWorld(s.up) };
  }
  return evalKeys(t);
}

const K = 6;
const KERNEL = Array.from({ length: K * 2 + 1 }, (_, i) => Math.exp(-(((i - K) / K) ** 2) * 2.6));
const KSUM = KERNEL.reduce((a, b) => a + b);

/** Smoothed camera state in unrolled space. */
export function cameraAt(t) {
  // widest where the move is free, tight where it must thread the pupil
  const width = 0.42;
  const out = { p: new THREE.Vector3(), l: new THREE.Vector3(), up: new THREE.Vector3(), fov: 0, ap: 0, fd: 0 };
  for (let i = 0; i <= K * 2; i++) {
    const s = sample(t + ((i - K) / K) * width);
    const w = KERNEL[i] / KSUM;
    for (const c of CH) out[c].addScaledVector(s[c], w);
    out.fov += s.fov * w;
    out.ap += s.ap * w;
    out.fd += s.fd * w;
  }
  return out;
}

/** Times at which the camera passes the pupil and the ring plane. */
export function crossingTime(from, to, test) {
  let a = from, b = to;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (test(cameraAt(m).p)) b = m;
    else a = m;
  }
  return (a + b) / 2;
}

const m4 = new THREE.Matrix4();

/** Poses a three.js camera for loop time t; returns lens settings. */
export function poseCamera(camera, t, watch) {
  const s = cameraAt(t);
  const local = t >= REBASE;
  const p = local ? toLocal(s.p) : s.p;
  const l = local ? toLocal(s.l) : s.l;
  const up = local ? dirToLocal(s.up) : s.up;
  // drift with the swinging watch, more closely as the lens gets closer
  const tau = t > 24 ? t - DURATION : t;
  if (tau > -4 && tau < 9) {
    const follow = 0.3 + 0.62 * smooth(1.2, 4.6, tau);
    const dx = Math.sin(swing(t) * 4.6 * DEG) * 21 * follow;
    p.x += dx;
    l.x += dx;
  }
  // a hand-held breath, on whole cycles of the loop
  const w = (Math.PI * 2 * t) / DURATION;
  const amt = smooth(0, 6, Math.min(Math.abs(t - 17.6), 6)) * 0.0024 * p.distanceTo(l);
  l.x += amt * (Math.sin(w * 7) + 0.6 * Math.sin(w * 13 + 1));
  l.y += amt * (Math.sin(w * 9 + 2) + 0.5 * Math.sin(w * 17));
  camera.position.copy(p);
  camera.up.copy(up.normalize());
  camera.fov = s.fov;
  m4.lookAt(p, l, camera.up);
  camera.quaternion.setFromRotationMatrix(m4);
  // slow roll down the tunnel
  const roll = smooth(18.4, 20.5, t) * (1 - smooth(25.5, 28.2, t)) * 0.42 * Math.sin((t - 18.4) * 0.62);
  camera.rotateZ(roll);
  const close = t > 34 && t < 38.2;
  camera.near = close ? 0.012 : t > 17.2 && t < 18.8 ? 0.02 : 0.12;
  camera.far = t > 17 && t < 40 ? 420 : 160;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return { focus: s.fd, aperture: s.ap };
}
