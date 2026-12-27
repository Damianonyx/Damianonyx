// The sound of the film, synthesised: no recordings, no music.
//
//   node scripts/ant/sound.mjs          -> dist/ant/assets/colony.wav and colony.mp3
//
// Everything that moves in the picture is heard from the same data: our own footfalls, the steps
// of the ants around us, the bites, the clump that breaks loose, antennae drumming on each other.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as J from '../../dist/ant/src/journey.js';
import * as K from '../../dist/ant/src/colony.js';
import { EV, VENTS } from '../../dist/ant/src/layout.js';
import { rng, smoothstep, clamp } from '../../dist/ant/src/core.js';

const SR = 48000, DUR = 60, N = SR * DUR, TAU = Math.PI * 2, R = rng(90210), noise = () => R() * 2 - 1;
const dry = [new Float32Array(N), new Float32Array(N)], nest = [new Float32Array(N), new Float32Array(N)]; // nest: goes through the tunnel's reverberation
J.at(0);
const RATE = 200, EN = DUR * RATE + 2, env = (f) => { const a = new Float32Array(EN); for (let i = 0; i < EN; i++) a[i] = f(i / RATE); return (n) => { const x = n / SR * RATE, i = x | 0; return a[i] + (a[i + 1] - a[i]) * (x - i); }; };
const eyes = [], IN = new Float32Array(EN), SP = new Float32Array(EN); for (let i = 0; i < EN; i++) { const F = J.at(Math.min(i / RATE, 59.999)); eyes.push({ e: [...F.eye], r: [...F.right] }); IN[i] = F.indoor; SP[i] = F.speed; }
const at = (t) => eyes[clamp(Math.round(t * RATE), 0, EN - 1)], indoor = env((t) => IN[Math.min(EN - 1, Math.round(t * RATE))]);
// two-pole state variable filter
const svf = () => { let l = 0, b = 0; return (x, f, q, m) => { const g = 2 * Math.sin(Math.PI * Math.min(f, 11000) / SR); let h = 0; for (let k = 0; k < 2; k++) { l += g * b * 0.5; h = x - l - b / q; b += g * h * 0.5; } return m === 'l' ? l : m === 'h' ? h : b / q; }; };
// place a grain: a burst of filtered noise. where = position in the world, or a pan from -1 to 1
function grain(t, len, f, q, amp, where, bus = null, sweep = 1) {
  let pan = 0, a = amp; if (Array.isArray(where)) { const { e, r } = at(t), d = where.map((x, k) => x - e[k]), m = Math.hypot(...d) + 1e-3; pan = (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / m * 0.85; a *= 1 / (1 + (m / 9) ** 1.35); if (a < amp * 0.012) return; } else pan = where;
  const s = Math.round(t * SR), n = Math.round(len * SR), F = svf(), B = bus ?? (IN[clamp(Math.round(t * RATE), 0, EN - 1)] > 0.5 ? nest : dry), gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4), it = Math.round(-pan * 14), at0 = Math.min(n * 0.15, 40);
  for (let i = 0; i < n; i++) { const v = i / n, x = F(noise(), f * Math.pow(sweep, v), q, 'b') * a * 3.2 * Math.min(1, i / at0) * Math.exp(-v * 5.2) * (1 - v), p = s + i; if (p + Math.max(0, it) < N) B[0][p + Math.max(0, it)] += x * gl; if (p + Math.max(0, -it) < N) B[1][p + Math.max(0, -it)] += x * gr; }
}
const crumble = (t, dt, n, f, amp, where, len = 0.006) => { for (let i = 0; i < n; i++) grain(t + dt * R() ** 1.6, len * R.range(0.5, 2.2), f * R.range(0.55, 1.8), R.range(1.2, 4), amp * R() ** 2 + amp * 0.08, where); };

// ---------- our own feet ----------
const surfaceOf = (t) => { const F = J.at(t); if (F.indoor > 0.6) return 'soil'; if (t > 22.6 && t < 23.6) return 'bark'; if (t > 26.2 && t < 27.6) return 'stone'; if (t > 27.6 && t < 30.6) return 'leaf'; return 'sand'; };
const FOOT = { soil: [900, 0.011, 0.34], bark: [1500, 0.010, 0.34], stone: [3900, 0.005, 0.24], leaf: [2600, 0.017, 0.42], sand: [2500, 0.010, 0.36] };
for (const f of J.footfalls) { const t = f.t ?? f[0], leg = f.leg ?? f[1] ?? 0, side = leg % 2 ? 1 : -1, k = surfaceOf(t), [hz, len, a] = FOOT[k]; if (t > 59.98) continue; grain(t, len * R.range(0.8, 1.3), hz * R.range(0.8, 1.25), 1.6, a * R.range(0.6, 1.1), side * R.range(0.25, 0.6)); grain(t + 0.001, 0.028, 170, 1.1, a * 0.8, side * 0.2); if (k !== 'stone' && R() < 0.7) grain(t + R.range(0.004, 0.022), 0.005, hz * 2.1, 3, a * 0.35, side * 0.5); }
console.log('own footfalls', J.footfalls.length);

// ---------- the ants around us: every foot that is set down within 60 mm ----------
{ const col = K.buildColony(), o = { p: [0, 0, 0], f: [0, 0, 0], u: [0, 0, 0], r: [0, 0, 0], feet: new Float32Array(18), swing: new Float32Array(6), antL: [0, 0], antR: [0, 0] }, last = new Map(); let n = 0, drum = 0;
  for (let i = 0; i < DUR * 100; i++) { const t = i / 100, e = at(t).e; for (const k of col.near ? col.near(t) : col.ants.map((_, j) => j)) { K.pose(k, t, o); if (!o.visible || Math.hypot(o.p[0] - e[0], o.p[1] - e[1], o.p[2] - e[2]) > 60) { last.delete(k); continue; } const w = last.get(k), s = Float32Array.from(o.swing); if (w) for (let l = 0; l < 6; l++) if (w[l] > 0 && s[l] === 0) { grain(t + R() * 0.01, R.range(0.004, 0.010), R.range(1500, 3800), 2, 0.20 * R.range(0.5, 1.1), [o.feet[l * 3], o.feet[l * 3 + 1], o.feet[l * 3 + 2]]); n++; } last.set(k, s);
      if (o.drum > 0.4 && R() < 0.22) { grain(t, 0.004, R.range(3000, 5200), 3, 0.10, o.p); drum++; } const role = col.ants[k].role; if (/dig|excav/.test(role) && i % 9 === k % 9 && R() < 0.7) crumble(t, 0.05, 3, 1900, 0.14, o.p); } }
  console.log('steps of others', n, 'antennal taps', drum); }

// ---------- events ----------
const scrape = (t, dur, f, amp, pan) => { for (let x = 0; x < dur; x += R.range(0.006, 0.015)) grain(t + x, R.range(0.006, 0.016), f * R.range(0.7, 1.4), 2.4, amp * (0.4 + 0.6 * Math.sin(Math.PI * x / dur)) * R.range(0.5, 1), pan + R.range(-0.2, 0.2)); };
for (const t of [10.45, 10.62]) scrape(t, 0.12, 2000, 0.28, 0); scrape(EV.DIG_BITE1, 0.30, 1500, 0.55, -0.1); crumble(EV.DIG_BITE1 + 0.05, 0.5, 50, 1900, 0.40, 0.05);
scrape(EV.CLUMP_GRAB, 0.35, 1200, 0.55, 0.1); crumble(EV.CLUMP_GRAB + 0.1, 0.6, 50, 1700, 0.40, 0); crumble(EV.CLUMP_FREE - 0.03, 0.45, 110, 1500, 0.60, 0); grain(EV.CLUMP_FREE, 0.09, 260, 1.2, 1.3, 0); crumble(EV.CLUMP_FREE + 0.3, 1.2, 40, 2600, 0.20, 0.1);
grain(EV.CLUMP_DROP + 0.12, 0.10, 210, 1.1, 1.5, 0); crumble(EV.CLUMP_DROP + 0.12, 0.5, 110, 2300, 0.55, 0); crumble(EV.CLUMP_DROP + 0.5, 1.0, 30, 3200, 0.18, 0.2);
for (let t = EV.BREAD_TOUCH; t < 37.6; t += 0.083) grain(t, 0.006, 1300, 1.6, 0.20, (Math.round(t * 12) % 2) * 0.8 - 0.4);
// crumb tears: many tiny snaps of dry walls and elastic strands
crumble(EV.BREAD_BITE1, 0.45, 80, 3300, 0.42, 0, 0.004); scrape(EV.BREAD_BITE1, 0.28, 2400, 0.42, 0.1); crumble(EV.BREAD_GRAB, 0.5, 80, 3000, 0.42, 0, 0.004); crumble(EV.BREAD_GRAB + 0.45, 0.36, 60, 2300, 0.30, 0, 0.005); crumble(EV.BREAD_FREE - 0.09, 0.22, 130, 3600, 0.72, 0, 0.005); grain(EV.BREAD_FREE, 0.05, 420, 1.2, 0.9, 0);
for (let t = EV.MEET_START; t < EV.MEET_END; t += R.range(0.024, 0.05)) grain(t, 0.005, R.range(2500, 4800), 3, 0.24, R.range(-0.45, 0.45)); for (let t = 55.85; t < 57.1; t += R.range(0.03, 0.06)) grain(t, 0.005, R.range(2200, 4200), 3, 0.20, R.range(-0.5, 0.5));
grain(EV.FOOD_HANDOVER, 0.07, 300, 1.2, 0.7, 0); crumble(EV.FOOD_HANDOVER, 0.4, 40, 2700, 0.28, 0, 0.004);
// loose soil that trickles from the walls, unseen shovelling in the galleries
for (let i = 0; i < 46; i++) { const t = i < 34 ? R.range(0, 17.5) : R.range(51.5, 59); crumble(t, R.range(0.15, 0.7), Math.round(R.range(8, 34)), R.range(1100, 3000), R.range(0.05, 0.20), R.range(-0.9, 0.9)); }
for (let t = 7.6; t < 13.4; t += R.range(0.18, 0.42)) scrape(t, R.range(0.08, 0.2), R.range(900, 1900), 0.13, R.range(0.1, 0.8));
// stridulation: ants chirp by rubbing a file on the gaster
for (const [t, p, a] of [[2.1, -0.6, 0.05], [6.3, 0.7, 0.06], [9.2, -0.4, 0.05], [13.6, 0.5, 0.05], [42.9, 0.3, 0.05], [54.2, 0.6, 0.06], [57.6, -0.5, 0.06]]) for (let c = 0; c < 3; c++) for (let k = 0; k < 26; k++) grain(t + c * 0.13 + k * 0.0031, 0.0026, 4100 + 500 * c, 5, a * Math.sin(Math.PI * (k + 0.5) / 26), p, IN[Math.round(t * RATE)] > 0.5 ? nest : dry);

// ---------- continuous air ----------
const gust = env((t) => { const w = t; return clamp(0.42 + 0.30 * Math.sin(w * 0.55 + 0.6) + 0.22 * Math.sin(w * 0.23 + 2) + 0.14 * Math.sin(w * 1.31), 0.08, 1); }), out = env((t) => { let s = 0; for (let k = -10; k <= 10; k++) s += 1 - IN[clamp(Math.round((t + k * 0.03) * RATE), 0, EN - 1)]; return s / 21; });
const near = env((t) => { const e = at(t).e, v = VENTS[0].pos; return clamp(1.25 - Math.hypot(e[0] - v[0], e[1] - v[1], e[2] - v[2]) / 62, 0, 1); });
for (let c = 0; c < 2; c++) {
  const A = svf(), B = svf(), C = svf(), D = svf(), E = svf(), M = svf(); let br = 0, br2 = 0, ph = c * 1.3;
  for (let n = 0; n < N; n++) {
    const w = noise(), i = indoor(n), o = out(n), g = gust(n), t = n / SR; br = br * 0.9985 + w * 0.055; br2 = br2 * 0.9995 + noise() * 0.02;
    // nest: pressure of the earth and a hollow tunnel tone; outside: wind in the blades, leaves hissing
    const low = A(br2, 95, 0.8, 'l') * 0.42 + B(br, 190 + 25 * Math.sin(t * 0.7 + c), 3.2, 'b') * 0.16;
    const wind = C(br, 330 + 420 * g, 0.8, 'b') * (0.06 + 0.22 * g) + D(w, 2600 + 1500 * g, 0.7, 'b') * (0.012 + 0.060 * g * g) + E(w, 6900, 0.8, 'b') * 0.030 * g * g * (0.6 + 0.4 * Math.sin(t * 7.3 + ph + 3 * Math.sin(t * 2.1)));
    dry[c][n] += low * (0.35 + 0.65 * i) * 0.085 + wind * o * 0.42; nest[c][n] += M(wind, 520, 0.8, 'l') * (1 - o) * near(n) * 0.5;
  }
}
// dry leaves and blades that touch: rustling follows the gusts
for (let t = 18.2; t < 51.2; t += R.range(0.004, 0.030)) { const g = gust(t * SR); if (R() < g * g * 1.1) grain(t, R.range(0.003, 0.022), R.range(1800, 6500), R.range(0.8, 2.5), 0.11 * g * R() ** 1.5 * smoothstep(18.2, 19.4, t), R.range(-1, 1), dry); }
for (const t0 of [20.7, 23.2, 28.9, 30.4, 34.9, 41.8, 46.2]) for (let k = 0; k < 90; k++) { const v = R(); grain(t0 + v * 1.1, R.range(0.004, 0.02), R.range(1500, 5200), 1.5, 0.13 * Math.sin(Math.PI * v) * R(), Math.sin(t0 * 5) * 0.8, dry); }

// ---------- distant insects ----------
const tone = (t0, len, fn, pan, bus = dry) => { const s = Math.round(t0 * SR), n = Math.round(len * SR); let ph = 0; for (let i = 0; i < n && s + i < N; i++) { const [f, a, p = pan, h = 0] = fn(i / n, i / SR); ph += f / SR; const x = (Math.sin(TAU * ph) + h * (Math.sin(TAU * 2 * ph) * 0.6 + Math.sin(TAU * 3 * ph) * 0.4 + Math.sin(TAU * 5 * ph) * 0.2)) * a; bus[0][s + i] += x * Math.cos((p + 1) * Math.PI / 4); bus[1][s + i] += x * Math.sin((p + 1) * Math.PI / 4); } };
const fade = (t) => smoothstep(18.0, 20.2, t) * (1 - smoothstep(49.8, 51.6, t));
for (const [f, per, pan, amp, off] of [[4350, 0.71, -0.75, 0.022, 0], [4720, 0.93, 0.8, 0.017, 0.3], [3980, 1.37, 0.25, 0.010, 0.7]]) for (let t = 18 + off; t < 51.6; t += per * R.range(0.95, 1.06)) for (let k = 0; k < 4; k++) tone(t + k * 0.034, 0.024, (v) => [f * (1 - 0.02 * v), amp * Math.sin(Math.PI * v) ** 0.7 * fade(t)], pan);
for (const [t0, len, pan] of [[21.5, 1.7, 0.7], [25.8, 2.1, -0.8], [32.4, 1.6, 0.5], [37.4, 2.2, -0.6], [44.3, 1.9, 0.85], [48.0, 1.5, -0.4]]) for (let t = 0; t < len; t += 1 / 23) grain(t0 + t, 0.028, 7600, 3.5, 0.050 * Math.sin(Math.PI * t / len) ** 0.6, pan, dry); // grasshoppers
for (const [t0, len, f0, a, dir] of [[21.0, 2.6, 215, 0.016, 1], [33.6, 3.2, 168, 0.017, -1], [45.2, 2.4, 236, 0.014, 1]]) tone(t0, len, (v, s) => { const x = (v - 0.5) * 6, d = Math.sqrt(1 + x * x); return [f0 * (1 - 0.045 * x / d) * (1 + 0.012 * Math.sin(s * 31)), a / (d * d) * Math.sin(Math.PI * v) ** 0.5, clamp(dir * x / 3, -0.95, 0.95), 0.8]; }, 0); // a fly and two bees pass overhead
// ---------- the tunnel's reverberation: short, dull ----------
{ const L = Math.round(0.20 * SR), taps = [[], []]; for (let c = 0; c < 2; c++) for (let i = 0; i < 130; i++) { const v = R(); taps[c].push([Math.round((0.0018 + v * v * 0.198) * SR), (R() < 0.5 ? -1 : 1) * Math.exp(-v * v * 5.5) * 0.17]); } for (let c = 0; c < 2; c++) { const x = nest[c], y = nest[1 - c], w = new Float32Array(N), f = svf(); for (const [d, a] of taps[c]) for (let n = d; n < N; n++) w[n] += (x[n - d] * 0.7 + y[n - d] * 0.3) * a; for (let n = 0; n < N; n++) dry[c][n] += x[n] * 0.85 + f(w[n], 1500, 0.8, 'l') * 1.0; } }

// ---------- level, gentle limiter, fades ----------
let pk = 0; for (let c = 0; c < 2; c++) { let hp = 0, px = 0; for (let n = 0; n < N; n++) { const x = dry[c][n]; hp = 0.9975 * (hp + x - px); px = x; dry[c][n] = hp; pk = Math.max(pk, Math.abs(hp)); } }
const write = (file, gain) => { const b = Buffer.alloc(44 + N * 4); b.write('RIFF', 0); b.writeUInt32LE(36 + N * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(N * 4, 40);
  for (let n = 0; n < N; n++) { const t = n / SR, f = Math.min(1, t / 0.25, (DUR - t) / 0.6); for (let c = 0; c < 2; c++) { const x = dry[c][n] * gain * f, y = Math.abs(x) < 0.36 ? x : Math.sign(x) * (0.36 + 0.24 * Math.tanh((Math.abs(x) - 0.36) / 0.24)); b.writeInt16LE(Math.round(clamp(y, -1, 1) * 32767), 44 + n * 4 + c * 2); } } fs.writeFileSync(file, b); };
const dir = path.resolve(import.meta.dirname, '../../dist/ant/assets'), wav = path.join(dir, 'colony.wav'); fs.mkdirSync(dir, { recursive: true });
const loud = () => +/I:\s+(-?[\d.]+) LUFS/.exec(execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${wav}" -af ebur128=peak=true -f null - 2>&1 | tail -14`]).toString())[1];
let g = 0.5 / pk; write(wav, g); for (let k = 0; k < 3; k++) { g *= Math.pow(10, (-21 - loud()) / 20); write(wav, g); } console.log('loudness', loud(), 'LUFS, peak before levelling', pk.toFixed(2));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-b:a', '192k', path.join(dir, 'colony.mp3')]);
