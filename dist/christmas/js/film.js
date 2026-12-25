// The film itself: 45 seconds of staging, performance and camera, all as a
// function of time. The music runs at 120 bpm in 2/4, so one bar = one second.
import * as THREE from 'three';
import { TAU, PI, clamp, lerp, sstep, smoother, key, ek, pulse, noise1, hash1, easeOut, easeIn, easeOutBack, fract } from './util.js';
import { U } from './materials.js';
import { buildWorld, ground, TREE_H } from './world.js';
import { buildCast } from './cast.js';

export const DURATION = 45;
const S = Math.sin, C = Math.cos, A = Math.abs;

export const FIREWORKS = [
  { t: 30.15, p: [35.1, 21.7, -22.8], c: 0xffc04a, c2: 0xff3a2a, k: 'peony', s: 21 }, { t: 31.1, p: [-1, 22.1, -43.2], c: 0x5ab4ff, c2: 0xffffff, k: 'ring', s: 20 }, { t: 31.9, p: [-2.3, 18, -45], c: 0xff5a8a, c2: 0xffd070, k: 'double', s: 21 }, { t: 32.6, p: [1.6, 19.9, -44.1], c: 0x6aff8a, c2: 0xffffff, k: 'peony', s: 20 },
  { t: 33.2, p: [42.9, 19, -19.2], c: 0xff4a3a, c2: 0xffd070, k: 'double', s: 21 }, { t: 33.9, p: [42.7, 20.3, 18.9], c: 0xffd060, k: 'willow', s: 18 }, { t: 34.5, p: [24.6, 19.2, -40], c: 0x6ab8ff, c2: 0xffffff, k: 'peony', s: 21 }, { t: 35.1, p: [45.9, 20.6, -9.1], c: 0xc07aff, c2: 0xffb0d0, k: 'ring', s: 20 }, { t: 35.7, p: [4, 20.2, -46.7], c: 0x6aff9a, c2: 0xffe070, k: 'double', s: 21 }, { t: 36.2, p: [42.8, 20.7, -18.9], c: 0xff6a4a, c2: 0xffffff, k: 'peony', s: 20 },
  { t: 36.75, p: [-20, 27, -38], c: 0xffc84a, c2: 0xff4a3a, k: 'peony', s: 22 }, { t: 37.2, p: [19, 29, -40], c: 0x5aa8ff, c2: 0xffffff, k: 'double', s: 22 }, { t: 37.8, p: [-9, 33, -44], c: 0xff5a9a, c2: 0xffe0a0, k: 'ring', s: 22 }, { t: 38.2, p: [28, 24, -36], c: 0xffd060, k: 'willow', s: 20 }, { t: 38.7, p: [-27, 32, -40], c: 0x6aff8a, c2: 0xffffff, k: 'star', s: 23 }, { t: 39.15, p: [12, 35, -44], c: 0xff4a3a, c2: 0xffd070, k: 'double', s: 23 }, { t: 39.6, p: [-15, 27, -38], c: 0xb87aff, c2: 0xffffff, k: 'peony', s: 22 },
  { t: 40.2, p: [36.2, 44.3, -54], c: 0xffc84a, c2: 0xffffff, k: 'peony', s: 29 }, { t: 40.8, p: [-48.3, 37.8, -54], c: 0x5ab4ff, c2: 0xffd070, k: 'double', s: 33 }, { t: 41.4, p: [10.3, 48.4, -54], c: 0xff5a7a, c2: 0xffffff, k: 'ring', s: 35 }, { t: 41.9, p: [-69.5, 44, -54], c: 0x6aff9a, c2: 0xffe070, k: 'peony', s: 35 }, { t: 42.3, p: [54.1, 47.6, -54], c: 0xffd060, k: 'willow', s: 33 }, { t: 42.75, p: [-10.7, 56.5, -54], c: 0xff4a3a, c2: 0xffd070, k: 'double', s: 40 }, { t: 43.05, p: [31.3, 61.1, -54], c: 0x6ab8ff, c2: 0xffffff, k: 'peony', s: 40 }, { t: 43.3, p: [-80.8, 59.7, -54], c: 0xc07aff, c2: 0xffffff, k: 'star', s: 40 }, { t: 43.5, p: [76.2, 57.3, -54], c: 0xffc84a, c2: 0xff5a3a, k: 'double', s: 38 }, { t: 43.8, p: [3.3, 58.4, -54], c: 0xffd878, k: 'willow', s: 40 },
];
// Snowballs: launch time, flight time, from, to, arc height, radius.
const V3 = (...a) => a;
export const THROWS = [
  { t: 26.02, d: .42, a: V3(-10.7, .92, 6.9), b: V3(-7.02, 1.36, 6.62), h: .35, r: .085, hit: 1 },
  { t: 26.95, d: .46, a: V3(-7.2, 1.45, 6.7), b: V3(-12.6, .7, 6.9), h: .5, r: .13 },
  { t: 27.12, d: .50, a: V3(-5.8, .86, 7.35), b: V3(-12.0, .5, 7.9), h: .55, r: .075 },
  { t: 27.50, d: .42, a: V3(-7.3, .9, 4.85), b: V3(-10.95, .72, 6.85), h: .45, r: .09, hit: 2 },
  { t: 28.35, d: .5, a: V3(-9.2, 1.0, 4.4), b: V3(-13.6, 1.3, 4.6), h: .5, r: .075 }, { t: 28.85, d: .5, a: V3(-14.0, .9, 5.0), b: V3(-8.5, 1.1, 5.4), h: .5, r: .075 }, { t: 29.3, d: .45, a: V3(-8.2, 1.1, 5.0), b: V3(-13.2, .9, 5.0), h: .4, r: .08 },
];

/* ------------------------------------------------------------ paths */
class Path {
  constructor(p) { this.c = new THREE.CatmullRomCurve3(p.map(q => new THREE.Vector3(...q)), false, 'centripetal'); this.c.arcLengthDivisions = 600; this.L = this.c.getLength(); }
  at(s, o) { return this.c.getPointAt(clamp(s / this.L), o); }
  dir(s, o) { return this.c.getTangentAt(clamp(s / this.L), o); }
}
const FLY1 = new Path([[-62, 33, -66], [-46, 35.5, -66], [-28, 37.6, -64], [-10, 38.5, -58], [8, 38, -46], [24, 36, -30]]);
const FLY2 = new Path([[6, 20.5, 88], [-10, 19, 66], [-21, 17.8, 46], [-29, 17, 26], [-34, 17, 6], [-37, 18.5, -18]]);
const LAND = new Path([[66, 31, -14.5], [45, 19.5, -10.8], [31, 9.8, -7.2], [23, 3.6, -3.8], [17.6, .22, -.6], [13.4, 0, 2.5], [10.4, 0, 5.2], [7.4, 0, 7.5], [4, 0, 9.3], [0, 0, 10.2], [-5, 0, 10.2], [-10, 0, 9]]);
const S_STOP = (() => { let b = 0, bd = 1e9; for (let s = 0; s < LAND.L; s += .1) { const p = LAND.at(s), d = Math.hypot(p.x - 7.4, p.z - 7.5); if (d < bd) { bd = d; b = s; } } return b; })();
const landS = t => { const v = 14.5, T0 = 17.5, D = 11.2, T1 = T0 + 2 * D / v * 1.0; if (t < T0) return S_STOP - D - v * (T0 - t); const u = clamp((t - T0) / (T1 - T0)); return S_STOP - D + D * (2 * u - u * u); };
export const TOUCHDOWN = 17.5, STOPPED = 17.5 + 2 * 11.2 / 14.5;

/* ------------------------------------------------------- performance kit */
const happy = (t, s = 0) => ({ open: .22 + .16 * noise1(t * 1.6 + s * 9), smile: 1, brow: .35 + .2 * noise1(t * .9 + s) });
const laugh = (t, s = 0, k = 1) => { const q = A(S((t + s * .37) * TAU * 1.15)); return { open: (.38 + .55 * q) * k, smile: 1, brow: .5, sq: .55 + .3 * q, lid: .14 }; };
const jolly = (t, s = 0) => .055 * S((t + s * .37) * TAU * 2.3);
const wow = { open: .55, smile: .35, width: .26, brow: 1.1 };
const walk = (t, cad = 2, str = 1, s = 0) => { const p = (t * cad / 2 + s) * TAU; return { hip: [0, -.035 + .03 * C(2 * p), 0], lean: .06 * str, ctwist: .12 * S(p) * str, fL: [0, Math.max(0, S(p)) * .22 * str, -C(p) * .42 * str], fR: [0, Math.max(0, -S(p)) * .22 * str, C(p) * .42 * str], tL: S(p + .6) * .35 * str, tR: -S(p + .6) * .35 * str, aL: [.18, -.88, .10 + .42 * C(p) * str], aR: [.18, -.88, .10 - .42 * C(p) * str], jig: .5, jf: cad / 2 }; };
const run = (t, s = 0) => { const p = (t * 1.55 + s) * TAU; return { hip: [0, -.06 + .14 * A(S(p + .4)), 0], lean: .26, ctwist: .22 * S(p), fL: [0, .10 + Math.max(0, S(p)) * .55, -C(p) * .85], fR: [0, .10 + Math.max(0, -S(p)) * .55, C(p) * .85], tL: S(p) * .7, tR: -S(p) * .7, aL: [.30, -.42 + .2 * C(p), .15 + .62 * C(p)], aR: [.30, -.42 - .2 * C(p), .15 - .62 * C(p)], jig: 1, jf: 1.5 }; };
const tiptoe = (t, cad) => { const p = t * cad / 2 * TAU, l = Math.max(0, S(p)) ** .7, r = Math.max(0, -S(p)) ** .7; return { hip: [0, -.14 + .10 * A(C(p)), 0], lean: .10, side: .07 * S(p), fL: [0, l * .75 + .06, -C(p) * .55], fR: [0, r * .75 + .06, C(p) * .55], tL: .35 - l * .6, tR: .35 - r * .6, toe: .1, jig: .7, jf: cad / 2 }; };
const clapA = (k, up = 0) => { const o = -.40 + .42 * k; return { aL: [o, -.05 + up, .70 - up * .35], aR: [o, -.05 + up, .70 - up * .35] }; };
// Dancing on the beat: 0 bounce and clap, 1 arms-up sway, 2 step-kick, 3 twist
function dance(t, st, s = 0) {
  const b = t * 2 + (s % 1) * .06, f = fract(b), hop = A(S(b * PI)), sw = S(b * PI / 2), bar = Math.floor(b / 4) % 2 ? 1 : -1; let p;
  if (st === 0) p = { hip: [sw * .12, -.12 + .20 * hop, 0], side: -.08 * sw, cside: .16 * sw, twist: .18 * sw, ...clapA(A(C(b * PI)) ** .7, .35 + .25 * bar), fL: [.06, Math.max(0, sw) * .16 * hop, 0], fR: [.06, Math.max(0, -sw) * .16 * hop, 0] };
  else if (st === 1) p = { hip: [sw * .20, -.08 + .16 * hop, 0], side: -.10 * sw, cside: .22 * sw, twist: .10 * sw, aL: [.42 + .22 * sw, .80, .18], aR: [.42 - .22 * sw, .80, .18], fL: [.12, Math.max(0, -sw) * .10, 0], fR: [.12, Math.max(0, sw) * .10, 0] };
  else if (st === 2) { const k = Math.max(0, S(b * PI / 2)) ** 2, k2 = Math.max(0, -S(b * PI / 2)) ** 2; p = { hip: [0, -.06 + .15 * hop, 0], lean: -.06, ctwist: .22 * sw, fL: [.02, k * .38, k * .70], fR: [.02, k2 * .38, k2 * .70], tL: -k * .5, tR: -k2 * .5, aL: [.52, -.42 + .25 * sw, .28 - .35 * sw], aR: [.52, -.42 - .25 * sw, .28 + .35 * sw] }; }
  else p = { hip: [0, -.20 + .10 * hop, 0], twist: .42 * sw, ctwist: -.62 * sw, aL: [.40, -.25, .52], aR: [.40, -.25, .52], fL: [.10, 0, 0], fR: [.10, 0, 0], toe: .3 * sw };
  return { ...p, head: [-.10 - .05 * hop, -.2 * sw, .14 * sw], jig: .9, jf: 1, face: st % 2 ? laugh(t, s) : happy(t, s) };
}
const cheer = (t, s = 0) => { const q = fract(t * 1.15 + s), j = q < .55 ? S(q / .55 * PI) : 0; return { hip: [0, -.10 * (1 - j) + .10 * j, 0], aL: [.38 + .1 * S(t * 9 + s * 7), .82, .15], aR: [.38 + .1 * S(t * 9 + s * 7 + 2), .82, .15], head: [-.32, .1 * S(t * 2 + s * 9), 0], face: laugh(t, s), jump: j * .20, jig: 1, jf: 1.15 }; };
const F = (yaw, r = 1) => [S(yaw) * r, C(yaw) * r];

export function createFilm(renderer, w, h) {
  const W = buildWorld(renderer, w, h, FIREWORKS), c = buildCast(W.scene), { smoke, spark } = W, v = new THREE.Vector3(), v2 = new THREE.Vector3(), q = new THREE.Quaternion(), mt = new THREE.Matrix4();
  const put = (a, x, z, yaw, p, y) => { a.at(x, z, yaw, (y ?? ground(x, z)) + (p.jump || 0)); return a; };
  // Place, aim head and eyes at a point, then pose.
  const act = (a, t, x, z, yaw, p = {}, look, y) => { put(a, x, z, yaw, p, y); let f = p.face || happy(t, a.seed); if (look) { const L = a.aim(...look, p.lk ?? 1), hd = p.head || [0, 0, 0]; p = { ...p, head: [L.head[0] + hd[0], L.head[1] - (p.twist || 0) - (p.ctwist || 0), hd[2]] }; f = { look: L.look, ...f }; } a.pose({ ...p, face: f }, t); return a; };
  const show = (m, x, y, z, ry = 0, rx = 0, rz = 0, s = 1) => { m.visible = true; m.position.set(x, y, z); m.rotation.set(rx, ry, rz, 'YXZ'); m.scale.setScalar(s); return m; };
  const grip = (yaw, x, y, z, hw) => ({ wL: [x + C(yaw) * hw, y, z - S(yaw) * hw], wR: [x - C(yaw) * hw, y, z + S(yaw) * hw] });
  const puffN = (x, y, z, n, t0, t, sp, up, size, life, seed, a = .8) => { const s = t - t0; if (s < 0 || s > life) return; for (let i = 0; i < n; i++) { const h1 = hash1(seed + i), h2 = hash1(seed + i * 1.7 + 9), h3 = hash1(seed + i * 2.3 + 4), an = h1 * TAU, k = (1 - Math.exp(-3 * s)) / 3 * sp * (.35 + h2); smoke.put(x + S(an) * k, Math.max(.03, y + up * (.3 + h3) * s - 4.2 * s * s * .5 * (.4 + h2 * .6)), z + C(an) * k, size * (.35 + h3 * .8) * (1 + s * 2.2), 1.05, 1.08, 1.15, a * (1 - s / life) ** 1.5); } };

  /* reindeer team and sleigh riding a path */
  const GAP = [2.95, 5.15, 7.35], P0 = new THREE.Vector3(), D0 = new THREE.Vector3(), pts = Array.from({ length: 12 }, () => new THREE.Vector3());
  function team(path, s, t, runK, o = {}) {
    const bank = x => { path.dir(x - 1, D0); const a = Math.atan2(D0.x, D0.z); path.dir(x + 1, D0); let d = Math.atan2(D0.x, D0.z) - a; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return -d * (o.bank ?? 1.1); };
    path.at(s, P0); path.dir(s, D0); const yaw = Math.atan2(D0.x, D0.z), pit = -Math.asin(clamp(D0.y, -1, 1)), air = o.air ?? 1, sl = c.sleigh; sl.visible = true;
    sl.position.copy(P0); sl.position.y += (o.y ?? 0) + air * .10 * S(t * 3.1); sl.rotation.set(pit + air * .035 * S(t * 2.3), yaw, bank(s) * air + air * .03 * S(t * 1.9)); sl.updateMatrixWorld(true);
    for (let i = 0; i < 6; i++) { const r = i >> 1, sd = i % 2 ? 1 : -1, ss = s + GAP[r]; path.at(ss, P0); path.dir(ss, D0); const y = Math.atan2(D0.x, D0.z), d = c.deer[i], m = d.mesh; m.visible = true; m.position.set(P0.x + C(y) * sd * .64, P0.y + (o.y ?? 0) + air * .16 * S(t * 3.4 - r * .8 + sd * .3), P0.z - S(y) * sd * .64); m.rotation.set(-Math.asin(clamp(D0.y, -1, 1)), y, bank(ss) * air); d.pose(t - r * .09 + sd * .04, runK, o.look ? -sd * .15 : 0); m.updateMatrixWorld(true); }
    // reins from the sleigh through each harness
    let n = 0; const link = (a, b, sag) => { let p = v.copy(a); for (let k = 1; k <= 4; k++) { const u = k / 4, e = v2.lerpVectors(a, b, u); e.y -= sag * 4 * u * (1 - u); const dx = new THREE.Vector3().subVectors(e, p), L = dx.length(); q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dx.normalize()); mt.compose(new THREE.Vector3().addVectors(p, e).multiplyScalar(.5), q, new THREE.Vector3(1, L * 1.04, 1)); if (n < 60) c.reins.setMatrixAt(n++, mt); p = p.clone().copy(e); } };
    for (const sd of [0, 1]) { const k = sd ? 1 : -1; let a = new THREE.Vector3(k * .22, 1.62, .75).applyMatrix4(sl.matrixWorld); if (o.hands) { o.hands[sd]?.(a); } for (let r = 0; r < 3; r++) { const b = new THREE.Vector3(-k * .22, 1.22, .32).applyMatrix4(c.deer[r * 2 + sd].mesh.matrixWorld); link(a, b, r ? .05 : .12); a = b; } }
    c.reins.count = n; c.reins.visible = true; c.reins.instanceMatrix.needsUpdate = true; return { yaw, pit };
  }
  // Santa sitting (or standing, k=1) in the sleigh
  function santaIn(t, p, stand = 0, turn = 0) { const sl = c.sleigh, a = c.santa; v.set(0, lerp(.50, .56, stand), lerp(-.20, .18, stand)).applyMatrix4(sl.matrixWorld); a.at(v.x, v.z, sl.rotation.y + turn, v.y); a.mesh.rotation.set(sl.rotation.x, sl.rotation.y + turn, sl.rotation.z, 'YXZ'); a.pose({ fL: [.05, lerp(.12, 0, stand), lerp(.95, 0, stand)], fR: [.05, lerp(.12, 0, stand), lerp(.95, 0, stand)], hip: [0, lerp(-.08, 0, stand), 0], ...p }, t); }
  const trail = (path, s, t, n = 130, back = 26, y0 = 0) => { for (let i = 0; i < n; i++) { const u = i / n, h = hash1(i * 3.1), life = fract(t * (.5 + h * .5) + h * 7), d = s + 7 - u * back - 2; path.at(d, P0); const sp = .3 + u * 1.6; spark.put(P0.x + (hash1(i) - .5) * sp * 2, P0.y + y0 + .6 + (hash1(i + 50) - .5) * sp - life * .9 * u, P0.z + (hash1(i + 90) - .5) * sp * 2, (.16 + .34 * h) * (1 - u * .5), 1.8, 1.15 + .4 * h, .45 + .7 * hash1(i + 7), (1 - u) * S(life * PI) * 1.1); } };

  const parkS = S_STOP, parked = (t, look) => team(LAND, parkS, t, 0, { air: 0, look });

  /* ----------------------------------------------------------- shots */
  // Each returns camera and light settings for time t.
  function village(t) { // 0-10
    // A: friends finishing a snowman; the hat goes on and he blinks.
    const sx = -3.0, sz = 40.6, sy = ground(sx, sz) - .02, hatK = smoother((t - 4.0) / 1.0), alive = sstep(5.3, 5.8, t);
    show(c.crate, sx - .72, ground(sx - .7, sz - .1) - .02, sz - .05, .25);
    const sn = c.snow; sn.at(sx, sz, 1.15, sy).pose({ aL: [.72, .18 + .25 * alive * S(t * 5) * .4, .35], aR: [.72, lerp(.05, .55, alive) + .15 * alive * S(t * 7), .35], el: .1, head: [0, lerp(0, .32, alive), .06 * alive * S(t * 3)], jig: 0, face: { smile: lerp(.6, 1, alive), open: .42 * alive, brow: lerp(0, .7, alive * (1 - .4 * sstep(6.5, 7, t))), noblink: t < 5.2, lid: t < 5.2 ? 0 : pulse(5.2, 5.3, 5.36, 5.5, t) * .95, look: [.2 * alive, 0] } }, t);
    sn.b[4].position.y = sn.rest[4].y + (1 - hatK) * .40 + .03 * (1 - hatK) * S(t * 4); sn.b[4].position.z = sn.rest[4].z; sn.b[4].rotation.set(0, 0, (1 - hatK) * .15);
    sn.bone(4, v); const hy = 1.15, hx = v.x, hz = v.z, hyy = v.y + .02, up = 1 - sstep(5.2, 5.7, t);
    { const kx = sx - .74, kz = sz - .02, yaw = 1.55, y = ground(kx, kz) + .42; act(c.k1, t, kx, kz, yaw, { ...(t < 5.35 ? { wL: [hx + .02, hyy, hz - .20], wR: [hx - .06, hyy, hz + .20], el: .8 } : { ...clapA(A(S(t * PI * 2)), -.12) }), lean: .14 * up, tL: 0, face: t > 5.3 ? laugh(t, 1) : { open: .12, smile: .8, brow: .5 }, hip: [0, .04 * (1 - up) * A(S(t * TAU)), 0] }, [sx, 1.7, sz], y); }
    act(c.k2, t, sx + .74, sz - .50, -1.0, { hip: [0, -.22, 0], bend: .20, wR: [sx + .40, .74 + .08 * S(t * 7), sz - .02], wL: [sx + .28, .60 - .08 * S(t * 7 + 1), sz - .36], face: happy(t, 2) }, t < 5.4 ? [sx, .8, sz] : [sx, 1.6, sz]);
    { const u = smoother((t - .4) / 5), bx = lerp(-1.5, -2.35, u), bz = lerp(34.6, 38.55, u), yaw = Math.atan2(-.85, 3.95), r = lerp(.27, .36, u), d = 4.04 * u, [fx, fz] = F(yaw, .56), mv = 1 - sstep(4.6, 5.3, t); show(c.balls[0], bx, ground(bx, bz) + r * .92, bz, yaw, d / r, 0, r); act(c.k3, t, bx - fx, bz - fz, yaw, { ...walk(d * .9, 3.4, .75 * mv), lean: .42 * mv, hip: [0, -.12 * mv, 0], ...(mv > .3 ? grip(yaw, bx - fx * .42, r * 1.35, bz - fz * .42, .15) : { ...clapA(A(S(t * PI * 2 + 1)), .1) }), face: mv > .5 ? { open: .15, smile: .5, brow: -.1, sq: .5 } : laugh(t, 3) }, mv > .5 ? [bx, .5, bz] : [sx, 1.6, sz]); }
    act(c.k4, t, sx + 1.62, sz + .30, -1.35, { ...cheer(t * .9, .3) }, [sx, 1.4, sz]);
    // B: parents surprise their daughter with a present.
    { const bx = 3.25, bz = 31.4, u = smoother((t - 6.0) / .9), op = sstep(7.0, 7.5, t), dx = bx + .56, dz = bz + .34, kx = bx - .42, kz = bz - .26, yD = Math.atan2(kx - dx, kz - dz), yK = yD + PI; const [fx, fz] = F(yD, 1), gx = lerp(dx + fx * .44, kx - fx * .30, u), gz = lerp(dz + fz * .44, kz - fz * .30, u), gy = lerp(1.02, .62, u) + .05 * op * A(S(t * 9)), g = show(c.gifts[0], gx, gy, gz, yD); const hw = g.userData.s[0] / 2 + .03;
      act(c.dad, t, dx, dz, yD, { hip: [0, -.10 * u, 0], bend: .20 * pulse(5.6, 6.4, 7.0, 7.6, t), ...(t < 7.1 ? grip(yD, gx, gy, gz, hw) : { aL: [.25, -.85, .2], aR: [.45, -.55, .3] }), face: happy(t, 7) }, [kx, 1.0, kz]);
      act(c.k5, t, kx, kz, yK, { ...(t > 5.9 ? grip(yK, gx, gy - .02, gz, hw) : { ...clapA(A(S(t * 8)) * .6, .1) }), jump: .07 * A(S(t * PI * 2)) * op, face: op > .3 ? laugh(t, 5) : { open: .5, smile: .8, brow: 1.0 }, el: .8 }, t < 6.8 ? [dx, 1.5, dz] : [gx, gy, gz]);
      act(c.mom, t, bx - .35, bz - 1.35, -.15, { ...clapA(.12 + .15 * A(S(t * 5)), .1), cside: .05 * S(t * 2), face: happy(t, 6) }, [kx, .9, kz]); act(c.gramps, t, bx + .75, bz - .95, -.75, { bend: jolly(t, 9) * .6 + .04, aL: [.02, -.55, .55], aR: [.28, -.85, .15], face: laugh(t, 9, .8) }, [kx, .9, kz]); }
    // C: a grandchild brings a gift to gran.
    { const gx = -3.2, gz = 25.2, kx = gx + .92, kz = gz - .62, y = Math.atan2(gx - kx, gz - kz), [fx, fz] = F(y, 1), u = smoother((t - 7.4) / .9), px = lerp(kx + fx * .32, gx - fx * .40, u), pz = lerp(kz + fz * .32, gz - fz * .40, u), py = lerp(.66, 1.0, u); const g = show(c.gifts[1], px, py, pz, y), hw = g.userData.s[0] / 2 + .03;
      act(c.k6, t, kx, kz, y, { ...(t < 8.4 ? grip(y, px, py, pz, hw) : cheer(t, .1)), face: happy(t, 13) }, [gx, 1.5, gz]); act(c.gran, t, gx, gz, y + PI, { hip: [0, -.12, 0], bend: .16, ...(t > 7.3 ? grip(y + PI, px, py - .02, pz, hw) : { aL: [.1, -.2, .72], aR: [.1, -.2, .72] }), face: happy(t, 8) }, [kx, .9, kz]); act(c.a6, t, gx - .35, gz - 1.25, .55, { bend: jolly(t, 2), face: laugh(t, 2, .7), aR: [.05, -.5, .55] }, [kx, 1, kz]); }
    // runner leading us to the square, strolling couple
    { const u = clamp((t - 3.2) / 6.8), z = lerp(47, 16, u), x = lerp(1.7, .4, sstep(0, .6, u)) + .3 * S(u * 9); act(c.k7, t, x, z, PI - .04, { ...run(t), face: laugh(t, 7) }); if (t > 8.7) act(c.k7, t, x, z, PI - .04, { ...run(t), aL: [.4, .8, .2], aR: [.4, .8, .2], face: laugh(t, 7) }); }
    { const z = lerp(17, 21.5, t / 10); act(c.a5, t, 2.0, z, .06, { ...walk(t, 1.5, .55), aL: [.1, -.6, .45] }, [1.4, 1.5, z + 6]); act(c.a8, t, 2.75, z, .0, { ...walk(t, 1.5, .55, .5) }, [2.0, 1.5, z]); }
    const cam = key(t, [[0, [3.2, 8.6, 66]], [2, [1.6, 5.0, 56.5]], [4, [.2, 2.2, 47.6]], [5.4, [-.35, 1.62, 44.0]], [6.6, [-.35, 1.65, 38.8]], [7.8, [.2, 1.65, 34.4]], [8.9, [.55, 1.75, 29.2]], [10, [.35, 2.3, 23.6]]]);
    const look = key(t, [[0, [-1.2, 3.4, 40]], [2, [-1.8, 2.0, 38]], [4, [-2.6, 1.15, 39.8]], [5.4, [-2.85, 1.10, 39.6]], [6.5, [-.6, 1.25, 31.5]], [7.4, [2.9, 1.10, 29.6]], [8.3, [1.2, 1.9, 20]], [9.1, [.2, 4.6, 8]], [10, [0, 7.4, 0]]]);
    const fov = key(t, [[0, 42], [3, 39], [5.4, 37], [7.6, 37], [10, 48]]), fd = key(t, [[0, 24], [3, 12], [4.4, 7], [5.6, 4.6], [6.8, 6.4], [7.7, 4.9], [8.8, 12], [10, 22]]);
    return { cam, look, fov, focus: fd, aperture: key(t, [[0, 0.01], [3, 1.0], [5, 1.9], [6.4, 1.3], [7.7, 1.9], [9.4, .8]]), shadow: [cam[0] * .3, 0, cam[2] - lerp(16, 9, sstep(0, 5, t)), lerp(26, 15, sstep(0, 5, t))], key: [.95, .72, .50], keyPos: [cam[0] + 1.2, 3.4, cam[2] - .5] };
  }
  function moonrise(t) { // 10-13: silhouette across the moon
    const s = 31.5 + (t - 11.75) * 11; team(FLY1, s, t, 1); santaIn(t, { aL: [.1, -.25, .75], aR: [.55, .72, .2], face: laugh(t) }); trail(FLY1, s, t, 220, 36);
    const u = smoother((t - 10) / 1.45); act(c.k7, t, .7, 22.4, PI + .3, { ...cheer(t, .2) }, [-20, 30, -40]); act(c.a5, t, 1.9, 20.9, PI + .4, { aR: [.45, .75, .4], face: wow }, [-20, 30, -40]); act(c.a8, t, 2.8, 21.4, PI + .5, { ...cheer(t, .6) }, [-20, 30, -40]);
    const d = (t - 11.75) * 1.1; return { cam: [1.3, 1.9 + u * .3, 27.5], look: [lerp(-2.5, -14.9 + d, u), lerp(7.6, 20.6 + d * .12, u), -22], fov: lerp(46, 18.5, u), focus: 60, aperture: .5, shadow: [0, 0, 14, 18], key: [.7, .5, .34], keyPos: [2, 4, 27] };
  }
  function flight(t) { // 13-16: riding alongside
    const s = 6 + (t - 13) * 13.5; team(FLY2, s, t, 1); const f = laugh(t); santaIn(t, { aL: [.05, -.22 + .05 * S(t * 9), .78], aR: t > 14.1 ? [.62, .62 + .1 * S(t * 11), .32] : [.05, -.22 + .05 * S(t * 9 + 1), .78], bend: jolly(t), head: [-.05, lerp(.2, .85, sstep(13.8, 14.3, t)), .05 * S(t * 3)], jig: 1.1, jf: 1.4, face: { ...f, look: [.25, 0] } }); trail(FLY2, s, t, 240, 34);
    FLY2.at(s + 1.2, P0); FLY2.dir(s + 1.2, D0); const [lx, lz] = [D0.z, -D0.x], u = (t - 13) / 3, side = lerp(7.6, 4.7, smoother(u)), ah = lerp(8.2, 3.2, smoother(u)), hgt = lerp(2.4, 1.6, u);
    const cam = [P0.x + lx * side + D0.x * ah, P0.y + hgt, P0.z + lz * side + D0.z * ah], look = [P0.x + D0.x * lerp(1.8, -.7, smoother(u)), P0.y + lerp(.9, 1.35, u), P0.z + D0.z * lerp(1.8, -.7, smoother(u))];
    return { cam, look, fov: lerp(44, 36, u), roll: .05 * S(t * 1.3), focus: Math.hypot(cam[0] - look[0], cam[1] - look[1], cam[2] - look[2]), aperture: 1.6, shadow: [P0.x, P0.y, P0.z, 10], key: [1.5, 1.12, .78], keyPos: [cam[0] + D0.x * 1.5, cam[1] + 1.6, cam[2] + D0.z * 1.5], haze: .7 };
  }
  const crowdL = [['k1', 1.5, 7.1], ['k3', .55, 7.3], ['mom', 2.5, 6.2], ['dad', -.3, 6.5], ['k5', 2.45, 6.95], ['k2', -.55, 7.5]];
  function landing(t) { // 16-18.6
    const s = landS(t), air = 1 - sstep(17.3, 17.6, t); team(LAND, s, t, 1 - .55 * sstep(18.3, 19, t), { air }); santaIn(t, { aL: [.05, -.12, .78], aR: [.05, -.12, .78], lean: -.10 * pulse(17.5, 17.9, 18.4, 19, t), jig: 1, jf: 1.5, face: laugh(t) }); trail(LAND, s, t, 170, 28);
    for (let i = 0; i < 26; i++) { const tt = TOUCHDOWN + i * .055, ss = landS(tt); LAND.at(ss + (i % 2 ? .4 : -1.2), P0); LAND.dir(ss, D0); const sd = i % 4 < 2 ? .6 : -.6; puffN(P0.x + D0.z * sd, .08, P0.z - D0.x * sd, 9, tt, t, 2.6, 2.2 * (1 - i / 34), .55, 1.1, i * 17, .55 * (1 - i / 32)); }
    crowdL.forEach(([k, x, z], i) => act(c[k], t, x, z, Math.atan2(20 - x, 2 - z), { ...cheer(t, i * .21) }, [c.sleigh.position.x, 1.6 + c.sleigh.position.y, c.sleigh.position.z]));
    const u = smoother((t - 16.1) / 2.4), sp = c.sleigh.position, k = lerp(.93, .70, u); return { cam: [lerp(-3.3, -2.9, u), lerp(.85, 1.5, u), lerp(12.9, 14.2, u)], look: [lerp(1.5, sp.x, k), lerp(3.4, sp.y + 1.2, k), lerp(4, sp.z, k)], fov: key(t, [[16, 22], [17.3, 20], [18.3, 34], [18.6, 36]]), focus: Math.hypot(sp.x + 3, sp.z - 13.8), aperture: 1.2, shadow: [4, 0, 6, 17], key: [.8, .6, .42], keyPos: [2, 5, 15] };
  }
  function hoho(t) { // 18.6-20: Santa's close-up
    parked(t, true); const u = (t - 18.6) / 1.4, st = smoother((t - 18.5) / .7), b = jolly(t) * 1.3; santaIn(t, { bend: b - .04, aL: [-.22, -.42, .52], aR: [.55, .74 + .10 * S(t * 12), .30], hR: [0, 0, .35 * S(t * 12)], head: [-.10 + b, .22, .08 * S(t * 4)], face: { ...laugh(t, 0, 1.1), look: [.1, 0] }, jig: .8, jf: 2 }, st, 1.05);
    c.santa.bone(2, v); return { cam: [v.x + lerp(3.1, 2.55, smoother(u)), v.y - .05, v.z + lerp(3.5, 2.95, smoother(u))], look: [v.x - .02, v.y - .02, v.z], fov: 30, focus: lerp(4.6, 3.9, smoother(u)), aperture: 1.9, shadow: [7.4, 0, 7.5, 9], key: [.72, .55, .40], keyPos: [v.x + 2.4, 3.6, v.z + 1.4] };
  }
  // the thief's stack: positions follow his hands
  const stack = (x, y, z, yaw, wob, t) => { let yy = y; [2, 3].forEach((i, k) => { const g = c.gifts[i], hh = g.userData.s[1]; show(g, x + wob * k * .045, yy + hh / 2, z + wob * k * .02, yaw + k * .35, 0, wob * k * .09); yy += hh; }); };
  function thief(t) { // 20-22.6
    parked(t); const bx = -5.75, bz = 3.7; show(c.gifts[5], bx, .31, bz, .5); show(c.gifts[8], bx + .95, .26, bz + .55, -.2);
    const out = sstep(21.35, 21.75, t), pk = easeOutBack((t - 20.12) / .38), look = t < 20.7 ? -.75 * sstep(20.45, 20.6, t) : lerp(-.75, .8, sstep(20.78, 20.92, t)) * (1 - sstep(21.15, 21.35, t));
    if (t < 21.40) { const x = bx - .02, z = bz - .62; act(c.imp, t, x, z, -.50, { hip: [0, 0, 0], wL: [bx + .30, .68, bz - .20], wR: [bx - .34, .68, bz + .02], head: [-.05, look * .8, .05 * S(t * 9)], ears: .25 * S(t * 11) * (1 - out), jump: lerp(-.75, .16, pk), face: { open: .16 + .42 * sstep(20.95, 21.2, t), smile: 1, ang: .55, brow: lerp(.7, .05, sstep(20.9, 21.2, t)), look: [look * .5, 0], lid: .05 + .22 * sstep(20.95, 21.2, t), noblink: 1 } }); }
    else { const u = clamp((t - 21.4) / 1.2), x = lerp(-6.35, -7.15, u), z = lerp(4.25, 5.15, u), yaw = -.72, [fx, fz] = F(yaw, .30), tp = tiptoe(t, 5), y = .24 + .03 * S(t * 16); stack(x + fx, y, z + fz, yaw, S(t * 7), t); act(c.imp, t, x, z, yaw, { ...tp, ...grip(yaw, x + fx * .92, y + .10, z + fz * .92, .18), lean: -.10, head: [0, .55 * S(t * 4.2), .1], ears: .2, face: { open: .5, smile: 1, ang: .6, lid: .2, brow: .1, look: [.4 * S(t * 4.2), 0], noblink: 1 } }); }
    act(c.snow, t, -8.55, 5.35, 1.0, { aL: [.8, .15, .25], aR: [.8, .1, .25], el: .1, jig: 0, face: { smile: .5, noblink: 1, lid: 0, brow: 0 } });
    const u = smoother((t - 20) / 2.6); return { cam: [lerp(-7.9, -8.9, u), lerp(1.0, 1.02, u), lerp(8.0, 8.5, u)], look: [lerp(-5.75, -6.75, u), .84, lerp(3.4, 4.5, u)], fov: 31, focus: lerp(5.0, 4.3, u), aperture: 2.1, shadow: [-6, 0, 5, 8], key: [.95, .72, .52], keyPos: [-8.6, 2.6, 8.6] };
  }
  function caught(t) { // 22.6-25.6
    parked(t); show(c.gifts[5], -5.75, .31, 3.7, .5); show(c.gifts[8], -4.8, .26, 4.25, -.2);
    const w = clamp((t - 22.6) / 1.45), fr = sstep(24.02, 24.1, t), x = lerp(-7.1, -8.9, w), z = lerp(5.4, 7.5, w), yaw = Math.atan2(-1.8, 2.1), scare = clamp((t - 24.95) / .65), sc = scare > 0, [fx, fz] = F(yaw, .30), tp = tiptoe(lerp(t, 24.05, fr), 5), y = .24 + (1 - fr) * .03 * S(t * 16) + fr * .008 * S(t * 60), turn = smoother((t - 24.45) / .4), jy = sc ? 1.5 * scare - 1.75 * scare * scare : 0;
    // snowman follows with his eyes, then slides up behind
    const sl = smoother((t - 23.55) / .75), hx = lerp(-8.05, x + .62, sl), hz = lerp(5.05, z - .74, sl), hop = A(S((t - 23.5) * PI * 2.2)) * .16 * pulse(23.5, 23.6, 24.2, 24.35, t), grin = sstep(23.0, 23.35, t), tap = pulse(24.2, 24.35, 24.5, 24.7, t) * (.5 + .5 * S(t * 26)), yS = lerp(.55, yaw + .10, sl), boo = easeOutBack((t - 24.9) / .22);
    act(c.snow, t, hx, hz, yS, { jump: hop, sq: -.10 * pulse(23.42, 23.5, 23.55, 23.65, t) + hop * .4, lean: lerp(0, .20, sl) - .10 * boo, el: .1, jig: .3, ...(sc ? { aL: [.75, .55 + .1 * S(t * 20), .45], aR: [.75, .55 + .1 * S(t * 20 + 1), .45] } : sl > .85 ? { wR: [x + .16, .74 + .05 * tap, z - .10], aL: [.5, .3, .5] } : { aL: [.8, .15, .25], aR: [.8, .1, .25] }), face: { smile: lerp(.5, 1, grin), open: .10 * grin + .75 * boo, brow: .5 * grin + .4 * boo, ang: .35 * grin * (1 - boo), lid: .02, noblink: t < 23.9 || t > 24.8, sq: .4 } }, t < 22.75 ? undefined : [x, .7, z]);
    if (!sc) { stack(x + fx, y, z + fz, yaw, (1 - fr) * S(t * 7) + fr * .25, t); act(c.imp, t, x, z, yaw, { ...tp, ...grip(yaw, x + fx * .92, y + .10, z + fz * .92, .18), lean: -.08, head: [lerp(0, -.45, turn), lerp(.35 * S(t * 4.2) * (1 - fr), -1.15, turn), .1 * turn], ears: lerp(.2, -.35, fr), face: fr < .5 ? { open: .45, smile: 1, ang: .6, lid: .2, brow: .1, noblink: 1 } : { open: lerp(.12, .3, turn), smile: lerp(-.2, -.6, turn), width: .28, ang: -.7, brow: .9, lid: 0, look: [lerp(0, -.4, turn), .1], noblink: 1 } }); }
    else { [2, 3].forEach((i, k) => { const g = c.gifts[i], a = [-1.3, 1.0][k], s = t - 24.95; show(g, x + fx + S(a) * s * 1.4, .55 + k * .22 + 3.0 * s - 3.6 * s * s, z + fz + C(a) * s * 1.1, yaw + s * (3 + k), s * (4 - k * 3), s * (2 + k)); });
      act(c.imp, t, x + fx * scare * 1.6 - .85 * easeOut(scare), z + fz * scare * 1.6 - .35 * easeOut(scare), yaw + .12, { jump: Math.max(0, jy), fL: [.35, .1, .25], fR: [.35, .2, -.25], aL: [.55, .75, .1 + .15 * S(t * 40)], aR: [.55, .75, .1 - .15 * S(t * 40)], head: [-.15, -.35, 0], ears: .9, jig: 1.5, jf: 5, face: { open: 1.15, smile: -.35, width: .30, brow: 1.4, ang: -.6, lid: -.05, noblink: 1, look: [-.25, .1] } }); }
    const u = smoother((t - 22.6) / 3); return { cam: [lerp(-10.6, -11.5, u), lerp(.95, 1.08, u), lerp(9.6, 11.0, u)], look: [lerp(-7.6, -8.65, u), lerp(.80, .98, u), lerp(5.6, 6.95, u)], fov: lerp(33, 32, u), focus: Math.hypot(lerp(-10.6, -11.5, u) - x, lerp(9.6, 11.0, u) - z), aperture: 1.8, shadow: [-8, 0, 6, 8], key: [.95, .72, .52], keyPos: [-10.8, 2.8, 10.2] };
  }
  function balls(t) { THROWS.forEach((b, i) => { const s = (t - b.t) / b.d; if (s >= 0 && s < 1) { const m = c.balls[i + 1]; show(m, lerp(b.a[0], b.b[0], s), lerp(b.a[1], b.b[1], s) + b.h * 4 * s * (1 - s), lerp(b.a[2], b.b[2], s), s * 9, s * 7, 0, b.r); } const h = b.t + b.d; puffN(b.b[0], b.b[1], b.b[2], 20, h, t, 2.2, 1.5, .26, .8, i * 31, .85); if (t > h && t < h + .7) for (let k = 0; k < 6; k++) smoke.put(b.b[0] + (hash1(k + i) - .5) * (t - h) * 3, b.b[1] + (hash1(k * 3 + i) * 2.4) * (t - h) - 4.9 * (t - h) ** 2, b.b[2] + (hash1(k * 7 + i) - .5) * (t - h) * 3, .055, 1.4, 1.42, 1.5, 1); }); }
  const throwArm = (t, t0) => { const w = sstep(t0 - .42, t0 - .12, t), r = sstep(t0 - .10, t0 + .05, t), e = sstep(t0 + .2, t0 + .5, t); return { aR: [lerp(lerp(.30, .45, w), lerp(.05, .22, e), r), lerp(lerp(-.5, .55, w), lerp(.10, -.8, e), r), lerp(lerp(.3, -.45, w), lerp(.92, .15, e), r)], ctwist: -.45 * w * (1 - r) + .35 * r * (1 - e), bend: -.12 * w * (1 - r) + .28 * r * (1 - e) }; };
  function fight(t) { // 25.6-30
    parked(t); balls(t); show(c.gifts[5], -5.75, .31, 3.7, .5); show(c.gifts[8], -4.8, .26, 4.25, -.2); show(c.gifts[2], -9.0, .12, 5.2, 1.1); show(c.gifts[3], -8.55, .10, 5.5, .3);
    const hit1 = t - 26.44, hit2 = t - 27.92, down = clamp(hit2 / .42);
    // snowman takes one on the nose, then answers
    act(c.snow, t, -6.75, 6.6, -1.5 + (t > 28 ? .1 : 0), { el: .1, ...(t > 26.5 ? throwArm(t, 26.95) : { aR: [.7, .3, .4] }), aL: [.7, .25 + .15 * S(t * 6), .4], lean: hit1 > 0 ? -.35 * Math.exp(-hit1 * 5) : 0, jump: .10 * A(S(t * PI * 2)) * sstep(27.6, 27.9, t), jig: .8, jf: 2, head: [hit1 > 0 ? -.4 * Math.exp(-hit1 * 4) : 0, hit1 > 0 && hit1 < .6 ? .25 * S(hit1 * 34) * (1 - hit1 / .6) : 0, 0], face: t < 26.4 ? { open: .3, smile: 1, brow: .5 } : hit1 < .16 ? { open: .15, smile: -.2, lid: 1, width: .4 } : hit1 < .5 ? { open: .4, smile: .1, brow: .9, width: .4, noblink: 1 } : laugh(t, 1) }, [-10.8, .9, 6.8]);
    { const f = hit1 > 0 ? 1 - sstep(.35, .6, hit1) : 0; if (f > 0) { c.snow.bone(2, v, [0, .30, .30]); for (let k = 0; k < 7; k++) smoke.put(v.x + (hash1(k) - .5) * .22, v.y + (hash1(k + 3) - .5) * .22 - hit1 * .2, v.z + (hash1(k + 9) - .5) * .22, .16, 1.5, 1.55, 1.65, f); } }
    // the green one: throws, ducks, gets caught by a second ball and sits down laughing
    const duck = pulse(27.12, 27.26, 27.40, 27.52, t), ix = -11.0, iz = 6.85, giggle = sstep(28.45, 28.75, t), up = 0;
    if (hit2 < 0) act(c.imp, t, ix, iz, 1.55, { ...(t < 26.7 ? throwArm(t, 26.02) : { aL: [.4, .5 + .2 * S(t * 18), .3], aR: [.4, .5 - .2 * S(t * 18), .3] }), hip: [0, -.75 * duck + .10 * A(S(t * PI * 3)), 0], bend: .4 * duck, ears: .3 * S(t * 15), jig: 1, jf: 3, face: { open: .7, smile: 1, ang: .45 * (1 - duck), brow: .2 + .6 * duck, noblink: 1 } }, [-7, 1.2, 6.6]);
    else { const L = laugh(t, 5, 1.15), sit = easeOut(down); act(c.imp, t, ix - .55 * sit, iz + .02, lerp(1.55, .75, smoother((t - 28.2) / .4)), { hip: [0, -.72 * sit, -.2 * sit], lean: -.30 * sit * (1 - giggle) + jolly(t, 5) * 1.6 * giggle - .12 * giggle, fL: [.28, lerp(.4, .05, sit), .95 * sit], fR: [.28, lerp(.5, .05, sit), .95 * sit], tL: -.8 * sit, tR: -.8 * sit, aL: giggle > .5 ? [-.05, -.60, .40] : [.45, lerp(.6, -.5, sit), -.2], aR: giggle > .5 ? [-.05, -.60, .40] : [.45, lerp(.6, -.5, sit), -.2], head: [-.25 * giggle * A(S(t * 7)), hit2 < .6 ? .3 * S(hit2 * 30) * (1 - hit2 / .6) : 0, .1 * S(t * 5)], ears: -.2 + .3 * giggle * S(t * 14), jig: .9, jf: 2.3, face: hit2 < .22 ? { lid: 1, open: .2, smile: -.3, noblink: 1 } : giggle < .4 ? { open: .3, smile: -.05, width: .24, brow: 1.1, ang: -.4, noblink: 1 } : { ...L, ang: 0, brow: .7 } });
      c.imp.bone(4, v, [0, .04, .02]); if (hit2 < 1.7) { const f = 1 - sstep(1.0, 1.7, hit2); show(c.balls[11], v.x, v.y - .05, v.z, 0, 0, 0, .13 * f + .001); c.balls[11].scale.y *= .55; } }
    const K = [['k1', -5.6, 7.25, -1.45, 27.12], ['k3', -7.1, 4.75, -1.15, 27.50], ['k2', -9.0, 4.3, -1.0, 28.35], ['k8', -13.6, 5.4, 1.4, 28.85], ['k4', -8.05, 4.9, -1.6, 29.30]];
    K.forEach(([k, x, z, y, t0], i) => { const near = A(t - t0) < .75; act(c[k], t, x, z, y, { ...(near ? throwArm(t, t0) : cheer(t, i * .27)), aL: near ? [.6, .1, .5] : [.38, .8, .15], face: laugh(t, i) }, t > 28 ? [-11.4, .6, 6.9] : [-10.8, .8, 6.9]); });
    if (t < 28.05) { const u = smoother((t - 25.6) / 2.45); return { cam: [lerp(-8.3, -9.3, u), lerp(1.25, 1.05, u), lerp(12.6, 12.0, u)], look: [lerp(-8.6, -9.0, u), lerp(.98, .92, u), 6.6], fov: 35, focus: 5.8, aperture: 1.1, shadow: [-9, 0, 7, 9], key: [.95, .72, .52], keyPos: [-8.6, 3.6, 11.6] }; }
    const u = smoother((t - 28.05) / 1.95); return { cam: [lerp(-10.0, -9.9, u), lerp(.78, .95, u), lerp(9.7, 9.5, u)], look: [lerp(-11.45, -11.2, u), lerp(.50, .62, u), 6.8], fov: lerp(28, 33, u), focus: 3.1, aperture: 1.7, shadow: [-10, 0, 7, 8], key: [.85, .65, .47], keyPos: [-9.4, 2.6, 9.4] };
  }
  function together(t) { // 30-33: Santa forgives, a gift goes home
    parked(t, true); const u = smoother((t - 30) / 1.3), sx = lerp(-2.2, -5.2, u), sz = lerp(9.6, 7.75, u), mv = 1 - sstep(31.0, 31.35, t), yaw = lerp(-1.95, -.55, sstep(30.7, 31.3, t)), ix = -6.35, iz = 8.15, kx = -7.25, kz = 8.65; const pat = sstep(31.75, 32.05, t);
    act(c.santa, t, sx, sz, yaw, { ...walk(t, 2, .7 * mv), lean: .03, bend: jolly(t) * (1 - mv) + .16 * pat, aL: t < 31.6 ? [.75, .05 + .1 * S(t * 6), .45] : [-.12, -.42, .5], aR: t < 31.6 ? [.75, .10, .45] : undefined, ...(pat > .05 ? { wR: [ix + .10, lerp(1.05, .99 + .035 * S(t * 11), pat), iz - .12], aL: [.4, -.5, .45] } : {}), jig: .7, face: laugh(t, 0) }, [ix, .8, iz]);
    const g = smoother((t - 30.9) / .7), y = Math.atan2(kx - ix, kz - iz), [fx, fz] = F(y, 1), gx = lerp(ix + fx * .30, kx - fx * .32, g), gz = lerp(iz + fz * .30, kz - fz * .32, g), gy = lerp(.52, .62, g), glad = sstep(31.7, 32.0, t); show(c.gifts[4], gx, gy, gz, y, 0, 0, 1.15);
    act(c.imp, t, ix, iz, lerp(y, y + .65, glad), { ...(t < 31.65 ? grip(y, gx, gy, gz, .17) : { ...clapA(.15 + .15 * A(S(t * 9)), -.1) }), hip: [0, -.12 + .16 * glad * A(S(t * PI * 2)), 0], bend: .12 * (1 - glad), ears: lerp(-.45, .35 + .2 * S(t * 12), glad), jig: .6, jf: 2, face: glad > .5 ? { ...laugh(t, 5, .9), ang: -.15, brow: .8 } : { open: .10, smile: .45, ang: -.65, brow: .75, lid: .05, look: [0, .1] } }, glad > .5 ? [sx - .3, 1.5, sz] : [kx, .9, kz]);
    act(c.k1, t, kx, kz, y + PI, { ...(t > 30.7 ? grip(y + PI, gx, gy - .02, gz, .17) : { aL: [.2, -.4, .6], aR: [.2, -.4, .6] }), jump: .06 * A(S(t * PI * 2)) * sstep(31.7, 32, t), face: t > 31.2 ? laugh(t, 1) : { open: .45, smile: .7, brow: 1.0 } }, [ix, .9, iz]);
    act(c.snow, t, -7.75, 6.95, .55, { el: .1, aL: [.75, .45 + .2 * S(t * 7), .35], aR: [.75, .45 - .2 * S(t * 7), .35], jump: .10 * A(S(t * PI * 2)), cside: .1 * S(t * PI * 2), jig: .8, face: laugh(t, 4) }, t > 31.9 ? [5, 20, -30] : [ix, 1, iz]);
    [['k3', -8.6, 7.6, .75], ['k2', -4.3, 6.4, -.4], ['mom', -9.4, 6.6, .9], ['dad', -8.9, 5.6, .8], ['k4', -3.6, 7.6, -.8], ['gran', -3.0, 6.2, -.6]].forEach(([k, x, z, yw], i) => act(c[k], t, x, z, yw, { ...(i % 2 ? { ...clapA(A(S(t * PI * 2 + i)), .15), face: laugh(t, i) } : { ...cheer(t, i * .2) }) }, i % 2 ? [sx, 1.4, sz] : [12, 24, -40]));
    const k = smoother((t - 30) / 3); return { cam: [lerp(-8.5, -7.0, k), lerp(.95, 1.12, k), lerp(13.6, 12.6, k)], look: [lerp(-5.2, -6.0, k), lerp(2.0, 1.45, k), lerp(6, 7.6, k)], fov: lerp(43, 36, k), focus: lerp(5.6, 4.7, k), aperture: 1.5, shadow: [-6, 0, 7.5, 9], key: [1.1, .84, .6], keyPos: [-6.6, 3.4, 12.2] };
  }
  const RING = ['k1', 'mom', 'k3', 'gramps', 'a5', 'k2', 'k7', 'a7', 'k8', 'a8', 'k4', 'a6'], RING2 = [...RING, 'k5', 'gran', 'k6', 'dad'];
  function ring(t, R, who) {
    const w = t * .15; who.forEach((k, i) => { const a = (i / who.length) * TAU - w, hop = A(S(t * TAU)), st = (i * 7 + Math.floor((t + i * .25) / 2)) % 4, spin = i % 5 === 2 ? smoother(fract(t / 4 + i * .1) * 2.2) * TAU : 0; act(c[k], t, S(a) * R, C(a) * R, a + .35 * S(t * PI / 2 + i) + spin, { ...dance(t, st, i * .37), jump: .10 * hop }); });
  }
  function carousel(t) { // 33-36.6: orbiting the dance
    parked(t, true); const u = (t - 33) / 3.6, a = lerp(-1.85, -.60, .5 - .5 * C(clamp(u) * PI)), R = lerp(12.3, 11.9, u); ring(t, 6.9, RING2);
    // Santa, the green one and the snowman lead the dance on the near side
    const at = (o, r) => [S(a + o) * r, C(a + o) * r], cx = S(a) * R, cz = C(a) * R, fy = (x, z) => Math.atan2(cx - x, cz - z); let [x, z] = at(.05, 8.7);
    act(c.santa, t, x, z, fy(x, z) + .35 * S(t * PI), { ...dance(t, 1, 0), jump: .06 * A(S(t * TAU)), face: laugh(t, 0) }, [cx, 1.5, cz]); [x, z] = at(-.115, 9.2); act(c.imp, t, x, z, fy(x, z) + .3 * S(t * PI + 1) + smoother((t - 34.1) / .8) * TAU, { ...dance(t, 2, .4), jump: .14 * A(S(t * TAU)), ears: .5 * S(t * TAU), face: laugh(t, 5) }); [x, z] = at(.225, 8.8); act(c.snow, t, x, z, fy(x, z) + .3 * S(t * PI), { ...dance(t, 0, .2), el: .1, jump: .16 * A(S(t * TAU)), sq: .10 * S(t * TAU * 2 - 1), face: laugh(t, 4) }, [cx, 1.5, cz]);
    return { cam: [cx, lerp(1.35, 1.75, u), cz], look: [S(a + .10) * 1.5, lerp(2.0, 2.55, u), C(a + .10) * 1.5], fov: 46, focus: 4.4, aperture: .9, shadow: [S(a) * 4, 0, C(a) * 4, 13], key: [1.0, .78, .56], keyPos: [cx * 1.02, 3.6, cz * 1.02], roll: .02 * S(t) };
  }
  function finale(t) { // 36.6-45: the whole village celebrates, then up and away
    parked(t, true); ring(t, 7.2, RING); const hero = [['santa', -2.6, 10.2, .10, 1], ['imp', -1.35, 10.9, -.05, 2], ['snow', -4.35, 10.0, .22, 0]];
    hero.forEach(([k, x, z, y, st], i) => act(c[k], t, x, z, y + (k === 'imp' ? smoother(fract(t / 3) * 3.2) * TAU : .3 * S(t * PI + i)), { ...(t > 38.4 && k !== 'imp' ? cheer(t, i * .3) : dance(t, st, i * .3)), el: k === 'snow' ? .1 : .55, jump: (k === 'snow' ? .15 : .09) * A(S(t * TAU)), face: laugh(t, i) }));
    show(c.gifts[5], -5.75, .31, 3.7, .5);
    // presents still changing hands at either side
    for (const [p, q2, gi, x, z, y, t0] of [['dad', 'k5', 6, -6.3, 11.0, 1.35, 37.6], ['gran', 'k6', 7, .55, 12.2, -1.15, 37.2]]) { const [fx, fz] = F(y, 1), g = smoother((t - t0) / .8), gx = x + fx * lerp(-.22, .16, g), gz = z + fz * lerp(-.22, .16, g), gy = lerp(1.0, .70, g), j = t > t0 + 1.2; show(c.gifts[gi], gx, gy + (j ? .06 * A(S(t * TAU)) : 0), gz, y); act(c[p], t, x - fx * .62, z - fz * .62, y, { ...(g < .95 ? grip(y, gx, gy, gz, .21) : { ...clapA(A(S(t * TAU)), .1) }), bend: .14 * (1 - g), face: laugh(t, 2) }, [x + fx * .5, .95, z + fz * .5]); act(c[q2], t, x + fx * .5, z + fz * .5, y + PI + (j ? .5 : 0), { ...(g > .2 ? grip(y + PI, gx, gy - .02 + (j ? .06 * A(S(t * TAU)) : 0), gz, .21) : { aL: [.2, -.3, .6], aR: [.2, -.3, .6] }), jump: j ? .06 * A(S(t * TAU)) : 0, face: laugh(t, 5) }, [x - fx * .6, 1.4, z - fz * .6]); }
    // One unbroken move: a slow drift that becomes the crane, so there is no seam when it lifts off.
    const u = smoother((t - 36.6) / 4.2), k = clamp((t - 39.2) / 5.8), e = k * k * (3 - 2 * k), l = Math.pow(e, 1.25), n = 1 - e;
    return { cam: [lerp(lerp(-4.6, -3.0, u), -1.0, e), lerp(lerp(.80, 1.10, u), 31, Math.pow(e, 1.10)), lerp(lerp(16.4, 17.6, u), 62, Math.pow(e, 1.55))], look: [lerp(lerp(-1.4, -1.0, u), -4, e), lerp(lerp(5.0, 6.0, u), 26.2, l), lerp(0, -14, e)], fov: lerp(lerp(50, 56, u), 58, e), focus: lerp(6.6, 9, sstep(0, .05, e)), aperture: .5 * (1 - sstep(0, .05, e)), shadow: [0, 0, lerp(6, 18, e), lerp(17, 52, e)], key: [.95 * n, .74 * n, .54 * n], keyPos: [-3, 4.5, 16.5], haze: lerp(1, .6, e), exposure: lerp(1, .79, sstep(.05, .6, e)), stars: 1 + 1.1 * e };
  }
  const SHOTS = [[0, village], [10, moonrise], [13, flight], [16, landing], [18.6, hoho], [20, thief], [22.6, caught], [25.6, fight], [30, together], [33, carousel], [36.6, finale]];

  function frame(t) {
    t = clamp(t, 0, DURATION - 1e-4); U.uTime.value = t; W.fw.update(t);
    for (const a of c.all) a.mesh.visible = false; for (const d of c.deer) d.mesh.visible = false; for (const g of c.gifts) g.visible = false; for (const b of c.balls) b.visible = false; c.sleigh.visible = c.crate.visible = c.reins.visible = false;
    smoke.begin(); spark.begin();
    let i = SHOTS.length - 1; while (SHOTS[i][0] > t) i--; const st = SHOTS[i][1](t);
    // chimney smoke
    for (let k = 0; k < W.village.chimneys.length; k++) { const [x, y, z] = W.village.chimneys[k], n = k < 18 ? 6 : 4; for (let j = 0; j < n; j++) { const l = fract(t * .11 + j / n + hash1(k) * 3), s = hash1(k * 5 + j); smoke.put(x + l * (1.6 + s) + .3 * S(l * 7 + k), y + l * 3.6, z + .5 * l * S(k), .28 + l * 1.7, .62, .66, .85, .26 * S(l * PI) ** .8 * (1 - l * .4)); } }
    // the star and a few drifting motes of light around the tree
    const p = .85 + .15 * S(t * 3); spark.put(0, TREE_H + .85, 0, 7.5 * p, 1.5, .95, .40, 1); for (let k = 0; k < 46; k++) { const l = fract(t * .09 + hash1(k)), a = k * 2.4 + t * .35, r = 5.2 * (1 - l * .85); spark.put(S(a) * r, .8 + l * 13, C(a) * r, .16 + .16 * hash1(k + 3), 1.6, 1.05, .5, S(l * PI) * (.4 + .6 * A(S(t * 3 + k)))); }
    smoke.end(); spark.end();
    st.fade = sstep(0, 1.1, t) * (1 - sstep(44.4, 45, t)); st.glows = [{ p: [0, 5, 0], c: [1, .62, .28], i: 1.7 }, { p: [0, TREE_H + .85, 0], c: [1, .72, .34], i: 1.6 }]; if (c.sleigh.visible) st.glows.push({ p: [c.sleigh.position.x, c.sleigh.position.y + 1.6, c.sleigh.position.z], c: [1, .62, .28], i: i === 4 ? .06 : .28 });
    st.tree = 1 + .06 * S(t * 5); W.draw(st);
  }
  const resize = (w, h) => { renderer.setSize(w, h, false); W.post.setSize(w, h); };
  return { frame, resize, world: W, cast: c };
}
