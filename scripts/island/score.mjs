// The sound of the island, synthesised sample by sample: no recordings, no
// music. Everything is heard from where the camera is and placed from the same
// cue sheet as the picture, so thunder follows its own flash and each wave
// booms when it lands. Writes dist/island/assets/score.mp3.
//
//   node scripts/island/score.mjs [also-write-this.wav]
//
// Needs Node 22.15 or later and ffmpeg.
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), OUT = path.join(ROOT, 'dist/island/assets');
const three = pathToFileURL(path.join(ROOT, 'dist/universe/vendor/three.module.min.js')).href;
registerHooks({ resolve: (name, context, next) => next(name === 'three' ? three : name, context) });
const src = (f) => import(pathToFileURL(path.join(ROOT, 'dist/island/src', f)).href);
const { DURATION, curtain, storm, rain, wind, swell, night, STRIKES, landings, shipPose, WALK } = await src('timeline.js');
const { eye, heading } = await src('camera.js');
const { FALL, HOUSE, LAGOON } = await src('layout.js');
const { height, cliffs } = await src('terrain.js');
const { rng, clamp, lerp, smooth, pulse, TAU } = await src('util.js');

const SR = 48000, N = DURATION * SR, B = 64; // levels and filters move every B samples
const bus = () => [new Float32Array(N), new Float32Array(N)];
const dry = bus(), jungle = bus(), open = bus(); // the last two feed reverbs

/* ---------- tools ---------- */
const white = (seed) => {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 2147483648 - 1;
  };
};
const pink = (seed) => {
  const w = white(seed);
  let a = 0, b = 0, c = 0;
  return () => {
    const x = w();
    a = 0.99765 * a + x * 0.099046;
    b = 0.963 * b + x * 0.2965164;
    c = 0.57 * c + x * 1.0526913;
    return (a + b + c + x * 0.1848) * 0.22;
  };
};
/** State-variable filter whose cutoff may move freely. */
class Filter {
  constructor(f, q = 0.7) { this.a = this.b = this.lp = this.bp = this.hp = 0; this.set(f, q); }
  set(f, q = this.q) {
    this.q = q;
    const g = Math.tan((Math.PI * clamp(f, 10, 21000)) / SR), k = 1 / q;
    this.k = k; this.g = g; this.d = 1 / (1 + g * (g + k));
  }
  run(x) {
    this.hp = (x - (this.g + this.k) * this.a - this.b) * this.d;
    this.bp = this.g * this.hp + this.a;
    this.a = this.g * this.hp + this.bp;
    this.lp = this.g * this.bp + this.b;
    this.b = this.g * this.bp + this.lp;
    return this;
  }
}
/** Slow random wander between 0 and 1. */
const drift = (seed, rate) => {
  const r = rng(seed), v = Array.from({ length: Math.ceil(DURATION * rate) + 3 }, () => r());
  return (t) => { const i = Math.floor(t * rate); return lerp(v[i], v[i + 1], smooth(0, 1, t * rate - i)); };
};
/** How a point in the world is heard at time t. `ref` is the distance at which it starts to fade. */
const heard = (t, x, y, z, ref) => {
  const e = eye(t), dx = x - e[0], dz = z - e[2], d = Math.hypot(dx, y - e[1], dz);
  return { gain: ref / (ref + d), pan: Math.sin(Math.atan2(dx, -dz) - heading(t)) * 0.85 * smooth(0, 6, d), d };
};
const sides = (pan) => { const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4; return [Math.cos(a) * 1.414, Math.sin(a) * 1.414]; };
const to = (target, i, l, r) => { if (i >= 0 && i < N) { target[0][i] += l; target[1][i] += r; } };

/** Unbroken sound. each(t) gives { gain, pan?, wet? } and may retune the filters it closes over. */
function bed(each, voice, reverb = jungle) {
  for (let c = 0; c < 2; c++) {
    const v = voice(c);
    let g = 0, w = 0;
    for (let i = 0; i < N; i += B) {
      const k = each(i / SR, v, c), side = sides(k.pan ?? 0)[c], g1 = k.gain * side, w1 = g1 * (k.wet ?? 0), dg = (g1 - g) / B, dw = (w1 - w) / B;
      if (g1 < 1e-6 && g < 1e-6) { g = g1; w = w1; continue; }
      for (let j = i; j < i + B && j < N; j++) {
        const x = v.next();
        dry[c][j] += x * (g += dg);
        if (w || dw) reverb[c][j] += x * (w += dw);
      }
    }
  }
}
/** One short sound: a mono buffer dropped in at time t. */
function drop(t, sound, { gain = 1, pan = 0, wet = 0, reverb = jungle, dull = 0 } = {}) {
  const at = Math.round(t * SR), [l, r] = sides(pan), f = dull ? new Filter(dull) : null;
  for (let i = 0; i < sound.length; i++) {
    const x = (f ? f.run(sound[i]).lp : sound[i]) * gain;
    to(dry, at + i, x * l, x * r);
    if (wet) to(reverb, at + i, x * l * wet, x * r * wet);
  }
}
const clip = (seconds, fn) => { const b = new Float32Array(Math.round(seconds * SR)); for (let i = 0; i < b.length; i++) b[i] = fn(i / SR, i); return b; };
/** Struck wood or metal: decaying partials [frequency, seconds, level]. */
const struck = (list, seconds) => clip(seconds, (t) => { let x = 0; for (const [f, d, a] of list) x += a * Math.sin(TAU * f * t) * Math.exp((-6.9 * t) / d); return x * Math.min(1, t * 2500); });

/** LEVELS=1 prints how loud each layer is (dB) every three seconds, for balancing. */
let before = null;
const layer = (name) => {
  if (!process.env.LEVELS) return;
  const row = [];
  for (let s = 0; s < DURATION; s += 3) { let e = 0; for (let i = s * SR; i < (s + 3) * SR; i++) for (let c = 0; c < 2; c++) e += (dry[c][i] - (before ? before[c][i] : 0)) ** 2; row.push(String(Math.max(-99, Math.round(10 * Math.log10(e / (6 * SR) + 1e-12)))).padStart(4)); }
  before = dry.map((b) => b.slice());
  console.log(name.padEnd(12), row.join(''));
};

/* ---------- the sea ---------- */
const gust = drift(4, 0.7), gust2 = drift(9, 1.9), slow = drift(14, 0.35);
const shoreward = (t) => { const e = eye(t), d = Math.hypot(e[0], e[2]); return lerp(0.3, 1, smooth(48, 98, d)) * (1 - 0.45 * smooth(25, 90, e[1])); };
bed((t, v) => {
  v.f.set(330 + 420 * swell(t) + 160 * slow(t));
  return { gain: shoreward(t) * (0.24 + 0.24 * swell(t)) * (0.7 + 0.6 * slow(t)) };
}, (c) => { const n = pink(20 + c), f = new Filter(400), h = new Filter(85); return { f, next: () => h.run(f.run(n()).lp).hp }; });
layer('sea');

// water slipping by just under the camera on the way in
const skim = (t) => (1 - smooth(6.6, 9, t)) * clamp(2.4 / eye(t)[1], 0, 1);
for (const [q, f, a, seed] of [[1.1, 620, 0.42, 31], [1.6, 1500, 0.2, 37]]) {
  const lap = drift(seed, 5.5), lap2 = drift(seed + 1, 13);
  bed((t, v) => { const k = lap(t) * 0.65 + lap2(t) * 0.35; v.f.set(f * (0.7 + 0.7 * k), q); return { gain: skim(t) * a * (0.15 + k * k * 1.5), pan: (lap2(t) - 0.5) * 0.7 }; },
    (c) => { const n = white(seed + 2 + c), g = new Filter(f, q); return { f: g, next: () => g.run(n()).bp }; });
}
{ // small bubbles
  const r = rng(41);
  for (let t = 0.1; t < 8.5; t += -Math.log(1 - r()) / 13) {
    const f = r.range(380, 1300), d = r.range(0.015, 0.05), up = r.range(1.5, 6);
    drop(t, clip(d * 4, (s) => Math.sin(TAU * f * s * (1 + up * s)) * Math.exp(-s / d) * Math.min(1, s * 900)), { gain: 0.045 * skim(t) * r(), pan: r.range(-0.9, 0.9) });
  }
}

layer('lapping');
/** One wave running up a beach. */
const wash = (seed, long) => { const n = white(seed), f = new Filter(400, 0.6), h = new Filter(2600, 0.5); return clip(long, (t, i) => {
  const k = t / long, e = Math.pow(smooth(0, 0.22, k), 1.6) * Math.pow(1 - k, 1.7);
  if (i % 32 === 0) { f.set(280 + 1500 * smooth(0, 0.24, k) * (1 - 0.75 * k)); h.set(1800 + 2600 * k); }
  const x = n(); return e * (f.run(x).lp + 0.16 * h.run(x).hp * smooth(0.15, 0.5, k));
}); };
const washes = [wash(51, 3.6), wash(52, 4.2), wash(53, 3.1)];
const shoreAt = (a) => { for (let d = 135; d > 60; d -= 0.5) { const x = Math.cos(a) * d, z = Math.sin(a) * d; if (height(x, z) > 0.25) return [x, z]; } return [Math.cos(a) * 95, Math.sin(a) * 95]; };
{
  const r = rng(55);
  for (let a = -Math.PI; a < Math.PI; a += 0.16) {
    const [x, z] = shoreAt(a);
    for (const t of landings(x, z, -2, DURATION)) {
      const h = heard(clamp(t, 0, DURATION), x, 0.5, z, 11);
      if (h.gain < 0.07) continue;
      const force = lerp(0.42, 0.95, swell(clamp(t, 0, DURATION)));
      drop(t - 0.5, r.pick(washes), { gain: h.gain * force * 3 * r.range(0.7, 1.15), pan: h.pan, dull: 9000 * h.gain + 900, wet: 0.05, reverb: open });
    }
  }
}
layer('washes');
/** A big sea breaking on rock: the blow, the roar, the falling spray. */
const crash = (seed) => { const n = white(seed), lo = new Filter(130), mid = new Filter(900, 0.6), hi = new Filter(3000, 0.6), r = rng(seed), lag = r.range(0.05, 0.16); return clip(3.2, (t, i) => {
  const x = n();
  if (i % 32 === 0) mid.set(1500 * Math.exp(-t * 1.5) + 240);
  const blow = Math.exp(-t * 5.5) * Math.min(1, t * 60) * (Math.sin(TAU * (34 * t + 9 * (1 - Math.exp(-t * 9)))) * 0.8 + lo.run(x).lp * 4);
  const roar = mid.run(x).lp * 1.25 * Math.exp(-t * 1.7) * Math.min(1, t * 22), s = Math.max(0, t - lag);
  return blow + roar + hi.run(x).hp * 0.3 * Math.min(1, s * 7) * Math.exp(-s * 1.75);
}); };
{
  const r = rng(61), kinds = [71, 72, 73, 74].map(crash);
  for (let a = -0.75; a < 0.72; a += 0.11) {
    const [x, z] = shoreAt(a);
    if (cliffs(x, z) < 0.4) continue;
    for (const t of landings(x, z, 21.4, 34)) {
      const h = heard(t, x, 2, z, 13), force = swell(t);
      drop(t - 0.04, r.pick(kinds), { gain: h.gain * force * 1.9 * r.range(0.7, 1.1), pan: h.pan, dull: 13000 * h.gain + 1200, wet: 0.16, reverb: open });
    }
  }
}
layer('crashes');

/* ---------- air ---------- */
bed((t, v) => { const g = 0.45 + 0.75 * gust(t), w = wind(t); v.f.set(150 + 520 * w * g, 1.3); return { gain: (0.05 + 0.62 * Math.pow(w, 1.7)) * g * 0.8, pan: (gust2(t) - 0.5) * 0.5 }; },
  (c) => { const n = pink(80 + c), f = new Filter(300, 1.3); return { f, next: () => f.run(n()).bp }; });
bed((t, v) => { const g = gust(t) * 0.7 + gust2(t) * 0.3, w = smooth(0.35, 1, wind(t)); v.f.set(420 + 560 * g * w, 9); return { gain: 0.24 * w * w * g * g, pan: (gust(t + 0.4) - 0.5) * 0.9, wet: 0.2 }; },
  (c) => { const n = pink(84 + c), f = new Filter(500, 9); return { f, next: () => f.run(n()).bp }; }, open);
layer('wind');
// leaves: a whisper by day, a roar in the gale
const trees = (t) => pulse(7.5, 10.5, 41, 44, t) * lerp(1, 0.75, pulse(23, 24.5, 28, 30, t));
bed((t, v) => { const g = 0.3 + 0.55 * gust(t + 0.2) + 0.35 * gust2(t); v.f.set(2300 + 2600 * g * wind(t), 0.6); return { gain: trees(t) * (0.022 + 0.34 * Math.pow(wind(t), 1.6)) * g * g, pan: (gust(t + 2) - 0.5) * 0.6 }; },
  (c) => { const n = white(88 + c), f = new Filter(3000, 0.6), m = white(188 + c); let e = 0; return { f, next: () => { e += (Math.abs(m()) - e) * 0.004; return f.run(n()).bp * e * 2; } }; });
layer('leaves');

/* ---------- the ship ---------- */
const creak = (seed, long, from, peak) => { const r = rng(seed), a = [new Filter(290 * r.range(0.85, 1.2), 14), new Filter(660 * r.range(0.9, 1.15), 18), new Filter(1180 * r.range(0.9, 1.1), 16)]; let ph = 0; return clip(long + 0.15, (t) => {
  const k = clamp(t / long), f = lerp(from, peak, Math.sin(k * Math.PI)) * (1 + 0.12 * Math.sin(t * 31)); ph += f / SR;
  let x = 0; if (ph >= 1) { ph -= 1; x = r.range(0.6, 1.3) * Math.sin(k * Math.PI); }
  return (a[0].run(x).bp * 5 + a[1].run(x).bp * 3.4 + a[2].run(x).bp * 1.6) * 3;
}); };
[[1.4, 0.8, 26, 60], [2.7, 0.55, 40, 85], [3.7, 1.0, 22, 52], [4.9, 0.6, 38, 90], [5.7, 0.9, 24, 66], [6.6, 0.7, 30, 74], [7.7, 0.8, 24, 60]].forEach(([t, d, f, p], i) => {
  const s = shipPose(t), h = heard(t, s.x, 5, s.z, 15);
  drop(t, creak(100 + i, d, f, p), { gain: h.gain * 0.62, pan: h.pan, wet: 0.12, reverb: open });
});
const flap = (seed) => { const n = white(seed), f = new Filter(420, 0.8); return clip(0.5, (t) => f.run(n()).lp * Math.exp(-t * 9) * Math.min(1, t * 90) * (1 + 0.8 * Math.sin(TAU * 17 * t))); };
[2.1, 3.3, 4.4, 5.2, 6.1, 6.35, 7.2].forEach((t, i) => { const s = shipPose(t), h = heard(t, s.x, 14, s.z, 15); drop(t, flap(120 + i), { gain: h.gain * 0.8, pan: h.pan }); });
const bell = struck([[1046, 3.4, 0.5], [2093, 2.4, 0.32], [2514, 2.0, 0.26], [3140, 1.4, 0.2], [4190, 0.9, 0.12], [5610, 0.5, 0.07]], 3.6);
for (const [t, g] of [[4.15, 1], [4.62, 0.8], [43.0, 2.4], [43.5, 2]]) { const s = shipPose(t), h = heard(t, s.x, 6, s.z, 15); drop(t, bell, { gain: h.gain * 0.17 * g, pan: h.pan, wet: 0.5, reverb: open }); }
bed((t, v) => { const s = shipPose(t), h = heard(t, s.x, 0.5, s.z, 14); return { gain: h.gain * s.speed * 0.8 * (0.6 + 0.8 * gust2(t)), pan: h.pan }; }, (c) => { const n = white(130 + c), f = new Filter(760, 0.6); return { f, next: () => f.run(n()).bp }; });
layer('ship');

/* ---------- birds ---------- */
const gull = (seed) => { // a falling, breaking cry, repeated
  const r = rng(seed), cries = 2 + Math.floor(r() * 3), step = r.range(0.34, 0.46), top = r.range(1250, 1600); let ph = 0;
  return clip(cries * step + 0.2, (t) => {
    const k = Math.min(cries - 1, Math.floor(t / step)), u = (t - k * step) / (step * 0.86); if (u > 1) return 0;
    const f = top * (0.72 + 0.42 * Math.exp(-(((u - 0.24) / 0.2) ** 2)) - 0.2 * u) * (1 - 0.04 * k) * (1 + 0.012 * Math.sin(TAU * 38 * t)); ph += f / SR;
    let x = 0; for (let h = 1; h < 7; h++) x += Math.sin(TAU * ph * h) * [0, 0.5, 0.75, 0.45, 0.25, 0.14, 0.07][h];
    return x * Math.pow(Math.sin(Math.PI * Math.sqrt(u)), 1.3) * 0.5;
  });
};
[[0.9, -0.5, 0.5], [2.5, 0.55, 0.34], [3.5, 0.2, 0.55], [5.6, 0.75, 0.6], [6.9, -0.3, 0.42], [8.3, 0.5, 0.36], [20.5, -0.6, 0.3], [21.2, 0.4, 0.34]].forEach(([t, pan, g], i) => drop(t, gull(140 + i), { gain: g * 0.3, pan, wet: 0.45, reverb: open, dull: 5200 }));

const voice = (list, colour = 0.12) => { // whistled notes: [start, length, from Hz, to Hz, level, wobble Hz, wobble depth]
  const end = Math.max(...list.map((n) => n[0] + n[1])), b = new Float32Array(Math.round((end + 0.05) * SR));
  for (const [s, d, f0, f1, a = 1, vr = 0, vd = 0] of list) { let ph = 0; const o = Math.round(s * SR); for (let i = 0; i < d * SR; i++) {
    const t = i / SR, k = t / d, f = f0 * Math.pow(f1 / f0, smooth(0, 1, k)) * (1 + vd * Math.sin(TAU * vr * t)); ph += f / SR;
    b[o + i] += a * Math.pow(Math.sin(Math.PI * k), 0.7) * (Math.sin(TAU * ph) + colour * Math.sin(TAU * 2 * ph));
  } }
  return b;
};
const songs = [
  (r) => { const f = r.range(2100, 2700); return voice([[0, 0.16, f, f * 1.18], [0.2, 0.13, f * 1.3, f * 1.1], [0.37, 0.34, f * 0.95, f * 1.42, 1, 26, 0.02]]); },
  (r) => { const f = r.range(3300, 4300), n = 7 + Math.floor(r() * 8); return voice(Array.from({ length: n }, (_, i) => [i * 0.068, 0.05, f * (1 + 0.012 * i), f * 0.82, 0.4 + (0.6 * i) / n])); },
  (r) => { const f = r.range(1500, 1900); return voice([[0, 0.5, f, f * 1.01, 1, 5, 0.006], [0.62, 0.42, f * 1.26, f * 1.25, 0.9], [1.12, 0.7, f * 0.94, f * 0.9, 0.8, 6, 0.008]], 0.05); },
  (r) => { const f = r.range(380, 460); return voice([[0, 0.22, f * 0.94, f], [0.34, 0.55, f * 1.08, f], [1.0, 0.3, f, f * 0.96], [1.42, 0.3, f, f * 0.96]], 0.2); },
  (r) => { const f = r.range(4600, 5600); return voice([[0, 0.05, f, f * 0.7], [0.11, 0.05, f, f * 0.7], [0.3, 0.05, f * 1.05, f * 0.7]]); },
  (r) => { const f = r.range(2600, 3100); return voice(Array.from({ length: 4 }, (_, i) => [i * 0.21, 0.15, f * [1, 1.33, 1.12, 1.5][i], f * [1.24, 1, 1.4, 1.05][i], 0.8])); },
];
const squawk = (seed) => { const r = rng(seed), n = white(seed); let p = 0, m = 0; return clip(0.42, (t) => { const k = t / 0.42; m += (150 + 60 * k) / SR; p += (1350 - 420 * k + 700 * Math.sin(TAU * m)) / SR; return (Math.sin(TAU * p) + 0.5 * Math.sin(TAU * 2 * p) + 0.3 * n()) * Math.pow(Math.sin(Math.PI * k), 0.6) * (0.7 + 0.3 * Math.sin(TAU * 31 * t)); }); };
{
  const r = rng(150);
  for (let t = 8.6; t < 20.4; t += -Math.log(1 - r()) / (3.4 * pulse(8, 11, 17.5, 20.4, t) + 0.3)) {
    const s = r.pick(songs), g = r.range(0.25, 1), far = r();
    drop(t, s(r), { gain: 0.19 * g * (1 - 0.6 * far) * pulse(8, 10.5, 18.4, 20.8, t), pan: r.range(-0.95, 0.95), wet: 0.25 + 0.8 * far, dull: lerp(12000, 3800, far) });
  }
  for (const [t, pan] of [[12.6, 0.7], [12.95, 0.72], [16.1, -0.8], [19.2, 0.3], [19.5, 0.4], [19.75, 0.55]]) drop(t, squawk(Math.round(t * 100)), { gain: 0.05, pan, wet: 0.7, dull: 4200 });
}
// wings: butterflies are silent, but a bird leaves the path in a hurry
for (let i = 0; i < 9; i++) { const n = white(170 + i), f = new Filter(900, 0.7); drop(11.35 + i * 0.075, clip(0.06, (t) => f.run(n()).lp * Math.sin((Math.PI * t) / 0.06)), { gain: 0.34 * (1 - i / 10), pan: 0.2 + i * 0.09, wet: 0.3 }); }
layer('birds');

/* ---------- insects and frogs ---------- */
const cicada = drift(181, 0.8);
bed((t) => ({ gain: 0.055 * pulse(8.8, 11.5, 18, 20.6, t) * (0.25 + cicada(t)), pan: 0.35 * Math.sin(t * 0.7) }),
  (c) => { const n = white(182 + c), f = new Filter(5400, 7), g = new Filter(6900, 9); let i = 0; return { f, next: () => { const a = Math.max(0, Math.sin((TAU * 47 * i++) / SR + c)); const x = n(); return (f.run(x).bp + 0.7 * g.run(x).bp) * a * a; } }; });
const nightlife = (t) => smooth(30.6, 34.5, t) * (1 - 0.8 * smooth(40.4, 44, t));
[[4180, 0.61, -0.7, 1], [4520, 0.53, 0.6, 0.8], [3890, 0.74, 0.15, 0.7], [4760, 0.47, -0.25, 0.5]].forEach(([f, every, pan, a], q) => {
  const chirp = clip(0.13, (t) => { const k = Math.floor(t / 0.036), u = (t - k * 0.036) / 0.024; return u > 1 || k > 2 ? 0 : Math.sin(TAU * f * t) * Math.sin(Math.PI * u) ** 2; }), r = rng(190 + q);
  for (let t = 30.6 + q * 0.13; t < 44.9; t += every * r.range(0.97, 1.03)) drop(t, chirp, { gain: 0.08 * a * nightlife(t), pan, wet: 0.35 });
});
[[1160, 1980, 1.55, -0.55, 1], [1240, 2130, 1.83, 0.7, 0.75], [1090, 1870, 2.2, 0.1, 0.5]].forEach(([lo, hi, every, pan, a], q) => {
  const call = voice([[0, 0.1, lo, lo * 1.01, 0.8], [0.13, 0.24, hi * 0.96, hi * 1.09, 1]], 0.06), r = rng(200 + q);
  for (let t = 31.6 + q * 0.7; t < 43.5; t += every * r.range(0.9, 1.12)) drop(t, call, { gain: 0.09 * a * nightlife(t), pan, wet: 0.6 });
});
layer('insects');

/* ---------- on foot ---------- */
{
  const r = rng(210);
  for (let k = 0; ; k++) {
    const t = WALK.from + (k + 0.5) / WALK.rate;
    if (t > WALK.to) break;
    const n = white(211 + k), f = new Filter(1500, 0.8), g = r.range(0.75, 1.1), pan = k % 2 ? 0.12 : -0.12;
    if (eye(t)[2] > 74.8) { drop(t, clip(0.16, (s) => f.run(n()).lp * Math.sin(Math.PI * Math.min(1, s / 0.16)) ** 2), { gain: 0.26 * g, pan }); continue; }
    const b = r.range(118, 168);
    drop(t, struck([[b, 0.2, 0.8], [b * 2.32, 0.13, 0.5], [b * 3.9, 0.08, 0.3], [b * 6.1, 0.05, 0.16]], 0.25), { gain: 0.3 * g, pan, wet: 0.12 });
    drop(t, clip(0.05, (s) => f.run(n()).bp * Math.exp(-s * 95)), { gain: 0.34 * g, pan, wet: 0.1 });
    if (r() < 0.4) drop(t + 0.06, creak(230 + k, r.range(0.14, 0.26), 55, 120), { gain: 0.16 * g, pan: pan * 2, wet: 0.15 });
  }
}
layer('steps');

/* ---------- the waterfall ---------- */
const falls = (t) => { const h = heard(t, FALL.x, LAGOON.y + 2, FALL.z + 1, 15), near = pulse(7.5, 12, 21, 23.2, t) + 0.12 * smooth(40.8, 42.5, t); return { ...h, near }; };
bed((t, v) => { const h = falls(t); v.f.set(600 + 6200 * h.gain * h.gain * 2, 0.5); return { gain: h.near * h.gain * h.gain * 2.3, pan: h.pan * 0.6, wet: 0.1 }; }, (c) => { const n = pink(240 + c), f = new Filter(2000, 0.5); return { f, next: () => f.run(n()).lp }; });
{ const churn = drift(243, 9); bed((t, v) => { const h = falls(t); v.f.set(360 + 260 * churn(t), 1.2); return { gain: h.near * h.gain * h.gain * 1.7 * (0.5 + churn(t)), pan: h.pan * 0.4 }; }, (c) => { const n = white(244 + c), f = new Filter(400, 1.2); return { f, next: () => f.run(n()).bp }; }); }
layer('waterfall');

/* ---------- rain ---------- */
bed((t) => ({ gain: 0.26 * rain(t) * (0.8 + 0.35 * gust(t)) }), (c) => { const n = white(250 + c), f = new Filter(1700, 0.5), g = new Filter(9500, 0.6); return { f, next: () => g.run(f.run(n()).hp).lp }; });
bed((t) => ({ gain: 0.34 * rain(t) * (0.8 + 0.4 * gust(t + 1)) }), (c) => { const n = pink(254 + c), f = new Filter(620, 0.5); return { f, next: () => f.run(n()).bp }; });
{ // single drops on leaves and stone
  const r = rng(260), kinds = Array.from({ length: 14 }, (_, i) => { const n = white(261 + i), f = new Filter(1400 + 420 * i, 3); return clip(0.03, (t) => f.run(n()).bp * Math.exp(-t * (190 + 22 * i))); });
  for (let t = 21.7; t < 31.5; t += -Math.log(1 - r()) / (330 * rain(t) + 5)) drop(t, r.pick(kinds), { gain: 0.55 * Math.pow(r(), 3) * (0.35 + 0.65 * rain(t)), pan: r.range(-1, 1), wet: 0.08 });
  // and afterwards the trees go on dripping
  for (let t = 29.8; t < 38; t += -Math.log(1 - r()) / (16 * Math.exp(-(t - 29.8) / 2.6) + 0.6)) { const f = r.range(620, 1700), d = r.range(0.012, 0.035); drop(t, clip(d * 5, (s) => Math.sin(TAU * f * s * (1 + 5 * s)) * Math.exp(-s / d) * Math.min(1, s * 1200)), { gain: 0.1 * r.range(0.3, 1), pan: r.range(-0.9, 0.9), wet: 0.6 }); }
}
layer('rain');

/* ---------- thunder ---------- */
const DELAY = [1.35, 0.5, 0.8, 0.3, 0.55, 1.9]; // seconds after each flash
STRIKES.forEach((s, k) => {
  const r = rng(300 + k), n = white(310 + k), p = s.power, close = smooth(0.6, 1.1, p), rolls = Array.from({ length: 9 }, () => [Math.pow(r(), 1.4) * 3.4, r.range(0.35, 1.1), r.range(0.4, 1)]);
  const lo = new Filter(100), body = new Filter(500, 0.6), hi = new Filter(1800, 0.7), cracks = Array.from({ length: 6 }, (_, i) => i * 0.035 + r() * 0.03);
  const sound = clip(6.8, (t, i) => {
    let e = 0; for (const [at, d, a] of rolls) if (t > at) e += a * Math.min(1, (t - at) * 14) * Math.exp(-(t - at) / d);
    e = e * 0.5 + Math.exp(-t * 1.1) * Math.min(1, t * 40);
    if (i % 32 === 0) { lo.set(60 + 150 * Math.exp(-t * 0.8)); body.set(130 + (300 + 1500 * close) * Math.exp(-t * 1.7)); }
    const x = n(); let c = 0; if (t < 0.5) for (const at of cracks) if (t > at) c += Math.exp(-(t - at) * 60);
    return (lo.run(x).lp * 4.4 * e + body.run(x).lp * 1.5 * e + hi.run(x).hp * 0.9 * close * c) * Math.exp(-t * 0.33) * smooth(6.8, 5.4, t);
  });
  const az = Math.atan2(s.x, -s.z) - heading(s.t);
  drop(s.t + DELAY[k], sound, { gain: 0.8 * Math.pow(p, 1.1), pan: Math.sin(az) * 0.45, wet: 0.4, reverb: open, dull: lerp(700, 12000, close) });
});
layer('thunder');

/* ---------- the treehouse ---------- */
{
  const r = rng(330), tubes = [392, 440, 523, 587, 698, 784].map((f) => struck([[f, 0.26, 0.8], [f * 2.76, 0.12, 0.35], [f * 5.1, 0.05, 0.16]], 0.35));
  for (const [t0, n] of [[33.6, 4], [35.2, 6], [36.6, 5], [38.1, 7], [39.6, 4], [41, 3]]) for (let i = 0, t = t0; i < n; i++, t += r.range(0.07, 0.3)) { const h = heard(t, HOUSE.x, HOUSE.deck + 2, HOUSE.z, 9); drop(t, r.pick(tubes), { gain: h.gain * 0.24 * r.range(0.4, 1), pan: h.pan + r.range(-0.1, 0.1), wet: 0.5 }); }
  [[34.6, 1.1], [37.5, 0.9], [39.3, 1.2]].forEach(([t, d], i) => { const h = heard(t, HOUSE.x, HOUSE.deck, HOUSE.z, 9); drop(t, creak(340 + i, d, 14, 34), { gain: h.gain * 0.4, pan: h.pan, wet: 0.2 }); });
}
// high above the island: a thin, steady night wind
bed((t, v) => { v.f.set(380 + 180 * gust(t), 1.1); return { gain: 0.3 * smooth(40.4, 43.5, t) * (0.6 + 0.5 * gust(t)) }; }, (c) => { const n = pink(350 + c), f = new Filter(400, 1.1); return { f, next: () => f.run(n()).bp }; });
layer('treehouse');

/* ---------- space: two small networks of echoes ---------- */
function reverb([inL, inR], seconds, dark, scale) {
  const len = [1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797].map((x) => Math.round(x * scale)), lines = len.map((n) => new Float32Array(n)), at = len.map(() => 0), low = len.map(() => 0);
  const g = len.map((n) => Math.pow(10, (-3 * n) / SR / seconds)), y = new Float64Array(8);
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = 0; k < 8; k++) { const x = lines[k][at[k]]; low[k] += (x - low[k]) * dark; y[k] = low[k] * g[k]; sum += y[k]; }
    sum *= 0.25;
    let l = 0, r = 0;
    for (let k = 0; k < 8; k++) { lines[k][at[k]] = (k % 2 ? inR[i] : inL[i]) + y[k] - sum; if (++at[k] === len[k]) at[k] = 0; if (k % 2) r += y[k] * (k % 4 === 1 ? 1 : -1); else l += y[k] * (k % 4 === 0 ? 1 : -1); }
    dry[0][i] += (l + r * 0.25) * 0.42;
    dry[1][i] += (r + l * 0.25) * 0.42;
  }
}
reverb(jungle, 1.3, 0.42, 0.9);
reverb(open, 3.6, 0.2, 2.3);
layer('echoes');

/* ---------- master ---------- */
const DRIVE = +(process.env.DRIVE ?? 1), CEIL = 0.84, LOOK = Math.floor(0.004 * SR);
for (let c = 0; c < 2; c++) { const f = new Filter(34, 0.7); for (let i = 0; i < N; i++) dry[c][i] = f.run(dry[c][i]).hp * DRIVE * curtain(i / SR); }
let g = 1, low = 1;
for (let i = 0; i < N; i++) {
  let m = 1;
  for (let k = 0; k <= LOOK; k += 8) { const j = Math.min(N - 1, i + k); m = Math.min(m, CEIL / Math.max(CEIL, Math.abs(dry[0][j]), Math.abs(dry[1][j]))); }
  g = m < g ? g + (m - g) * 0.05 : g + (m - g) * 1.5e-4;
  low = Math.min(low, g);
  dry[0][i] *= g; dry[1][i] *= g;
}
const PAD = 0.25 * SR, pcm = Buffer.alloc((N + 2 * PAD) * 4);
for (let i = 0; i < N; i++) for (let c = 0; c < 2; c++) { const x = dry[c][i], a = Math.abs(x); pcm.writeInt16LE(Math.round((a < 0.75 ? x : Math.sign(x) * (0.75 + 0.22 * Math.tanh((a - 0.75) / 0.22))) * 32767), ((i + PAD) * 2 + c) * 2); }
fs.mkdirSync(OUT, { recursive: true });
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 's16le', '-ar', `${SR}`, '-ac', '2', '-i', '-', ...a], { input: pcm, maxBuffer: 1 << 28 });
ff('-c:a', 'libmp3lame', '-b:a', '224k', path.join(OUT, 'score.mp3'));
if (process.argv[2]) ff('-ss', '0.25', '-t', `${DURATION}`, process.argv[2]);
console.log(`deepest limiting ${(20 * Math.log10(low)).toFixed(1)} dB`);
