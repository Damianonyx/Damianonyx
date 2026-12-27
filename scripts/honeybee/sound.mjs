import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

// ---------------------------------------------------------------------------
// HONEYBEE — 45 s circular stereo soundtrack, 48 kHz, 16-bit WAV.
// Everything is synthesised from a seeded PRNG; no recordings, no Math.random.
// Listener = the bee: position and head orientation come from camera.js pose().
// ---------------------------------------------------------------------------

// --- tiny resolver: camera.js / layout.js import 'three' ---------------------
const HERE = path.dirname(fileURLToPath(import.meta.url));
const THREE_URL = pathToFileURL(path.resolve(HERE, '../../dist/universe/vendor/three.module.min.js')).href;
try {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'three') return { url: THREE_URL, shortCircuit: true, format: 'module' };
      return nextResolve(specifier, context);
    }
  });
} catch (e) { /* Node < 22.15: three must already be resolvable */ }

const { DURATION, pose, wing, gait, CUES } = await import('../../dist/honeybee/src/camera.js');
const LAY = await import('../../dist/honeybee/src/layout.js');

const SR = 48000, DUR = DURATION, N = SR * DUR, X = 2 * SR;
const TAIL = Math.round(0.25 * SR), TOTAL = N + 2 * TAIL;
const PI = Math.PI, TAU = 2 * PI;
const SPEED_OF_SOUND = 34300;               // cm/s
const LEVELS = !!process.env.LEVELS;

// --- seeded PRNG (xorshift32) ------------------------------------------------
let _s = 0x2545F491 | 0;
function rnd() { _s ^= _s << 13; _s ^= _s >>> 17; _s ^= _s << 5; return (_s >>> 0) / 4294967296; }
function gauss() { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); }

const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
function smooth(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
const lerp = (a, b, t) => a + (b - a) * t;
const db = x => 20 * Math.log10(x + 1e-12);

// --- listener path -----------------------------------------------------------
// Sampled once at load: pose() is a pure function of t, so the whole film is
// one fixed track.  p = position (cm), f = head forward, r = head right, up.
const P = new Float32Array(N * 3), F = new Float32Array(N * 3), RT = new Float32Array(N * 3), UP = new Float32Array(N * 3);
const SPEED = new Float32Array(N), ACC = new Float32Array(N), BANK = new Float32Array(N), FLY = new Float32Array(N);
const VEL = new Float32Array(N * 3);
{
  const e = 1 / 240;
  const qa = { x: 0, y: 0, z: 0, w: 1 }, qb = { x: 0, y: 0, z: 0, w: 1 };
  const ax = [0, 0, 0], ay = [0, 0, 0], az = [0, 0, 0];
  function quatAt(t, out) {
    const a = pose(t - e).quat, b = pose(t + e).quat;
    let x = a.x + b.x, y = a.y + b.y, z = a.z + b.z, w = a.w + b.w;
    if (a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0) { x = a.x - b.x; y = a.y - b.y; z = a.z - b.z; w = a.w - b.w; }
    const l = Math.hypot(x, y, z, w) || 1;
    out.x = x / l; out.y = y / l; out.z = z / l; out.w = w / l;
  }
  function rot(q, v, out) {
    const { x: qx, y: qy, z: qz, w: qw } = q;
    const ix = qw * v[0] + qy * v[2] - qz * v[1], iy = qw * v[1] + qz * v[0] - qx * v[2], iz = qw * v[2] + qx * v[1] - qy * v[0], iw = -qx * v[0] - qy * v[1] - qz * v[2];
    out[0] = ix * qw + iw * -qx + iy * -qz - iz * -qy;
    out[1] = iy * qw + iw * -qy + iz * -qx - ix * -qz;
    out[2] = iz * qw + iw * -qz + ix * -qy - iy * -qx;
  }
  for (let i = 0; i < N; i++) {
    const t = i / SR, o = i * 3, v = pose(t);
    P[o] = v.pos.x; P[o + 1] = v.pos.y; P[o + 2] = v.pos.z;
    SPEED[i] = v.speed || 0; FLY[i] = v.fly || 0;
    const w = v.vel || { x: 0, y: 0, z: 0 }; VEL[o] = w.x; VEL[o + 1] = w.y; VEL[o + 2] = w.z;
    quatAt(t, qa);
    rot(qa, [0, 0, -1], ax); rot(qa, [1, 0, 0], ay); rot(qa, [0, 1, 0], az);
    F[o] = ax[0]; F[o + 1] = ax[1]; F[o + 2] = ax[2];
    RT[o] = ay[0]; RT[o + 1] = ay[1]; RT[o + 2] = ay[2];
    UP[o] = az[0]; UP[o + 1] = az[1]; UP[o + 2] = az[2];
  }
  for (let i = 0; i < N; i++) {
    const j = (i + 24) % N, k = (i - 24 + N) % N;
    const dx = VEL[j * 3] - VEL[k * 3], dy = VEL[j * 3 + 1] - VEL[k * 3 + 1], dz = VEL[j * 3 + 2] - VEL[k * 3 + 2];
    ACC[i] = Math.hypot(dx, dy, dz) / (48 / SR);
    // bank: roll of the head about its forward axis, from the world-up projection
    const o = i * 3;
    const fz = F[o + 2], fx = F[o], fyy = F[o + 1];
    const fl = Math.hypot(fx, fyy, fz) || 1;
    const ux = UP[o] - fx * (fx * UP[o] + fyy * UP[o + 1] + fz * UP[o + 2]) / (fl * fl);
    BANK[i] = clamp(Math.atan2(RT[o + 1], ux * RT[o] + UP[o + 1] * 0 + ux * 0 + (ux * RT[o] + (UP[o + 1] - fyy * (fx * RT[o] + fyy * RT[o + 1] + fz * RT[o + 2]) / (fl * fl)) + (UP[o + 2] - fz * (fx * RT[o] + fyy * RT[o + 1] + fz * RT[o + 2]) / (fl * fl)) * RT[o + 2])) , -1.2, 1.2);
  }
}
function listenerAt(t, out) {
  let i = Math.floor(t * SR); i = ((i % N) + N) % N;
  const o = i * 3;
  out.px = P[o]; out.py = P[o + 1]; out.pz = P[o + 2];
  out.fx = F[o]; out.fy = F[o + 1]; out.fz = F[o + 2];
  out.rx = RT[o]; out.ry = RT[o + 1]; out.rz = RT[o + 2];
  out.speed = SPEED[i]; out.fly = FLY[i]; out.acc = ACC[i]; out.bank = BANK[i];
  return out;
}
const lis = {};

// --- inside / outside --------------------------------------------------------
// 1 inside the wooden box, 0 in open air; the change at ~7.6 s and ~39 s is the
// acoustic heart of the film.
const INSIDE = new Float32Array(N);
{
  const H = LAY.HIVE;
  for (let i = 0; i < N; i++) {
    const o = i * 3, x = P[o], y = P[o + 1], z = P[o + 2];
    const inX = x > H.x0 - 2 && x < H.x1 + 2, inY = y > H.y0 - 2 && y < H.y1 + 6, inZ = z > H.z0 - 2 && z < H.z1 + 2;
    INSIDE[i] = (inX && inY && inZ) ? 1 : 0;
  }
  // smooth over 60 ms so the box wall crossing is a fast but click-free sweep
  const K = 1440, tmp = new Float32Array(N);
  let sum = 0;
  for (let i = 0; i < N + K; i++) {
    sum += INSIDE[i % N]; if (i >= K) sum -= INSIDE[(i - K) % N];
    if (i >= K) tmp[(i - K) % N] = sum / K;
  }
  INSIDE.set(tmp);
}
// how strongly the colony is heard: all round her inside, a murmur at the door
const HEAR = new Float32Array(N);
for (let i = 0; i < N; i++) { const o = i * 3; HEAR[i] = Math.max(INSIDE[i], 0.42 * Math.exp(-Math.hypot(P[o] * 0.6, P[o + 1] - 41.6, P[o + 2] + 27) / 38)); }
function insideAt(t) { let i = Math.floor(t * SR); i = ((i % N) + N) % N; return INSIDE[i]; }

// --- periodic envelopes: every modulator glides back to its t=0 value --------
const SEAM_A = 43.6, SEAM_B = 45.0;
function periodic(fn) { const e0 = fn(0); return t => t < SEAM_A ? fn(t) : lerp(fn(t), e0, smooth(SEAM_A, SEAM_B, t)); }

// --- biquad helpers ----------------------------------------------------------
function biquadCoeffs(type, fc, Q) {
  const w0 = TAU * clamp(fc, 5, SR * 0.45) / SR, cw = Math.cos(w0), sw = Math.sin(w0);
  const alpha = sw / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; }
  else if (type === 'hp') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
function biquad(buf, n, b0, b1, b2, a1, a2, st) {
  let x1 = st[0], x2 = st[1], y1 = st[2], y2 = st[3];
  for (let i = 0; i < n; i++) {
    const x = buf[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    buf[i] = y; x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  st[0] = x1; st[1] = x2; st[2] = y1; st[3] = y2;
}
// time-varying low-pass, coefficient refreshed every 128 samples
function lpVar(buf, n, fcFn, Q, st) {
  let x1 = st[0], x2 = st[1], y1 = st[2], y2 = st[3], b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 127) === 0) { const c = biquadCoeffs('lp', fcFn(i / SR), Q); b0 = c[0]; b1 = c[1]; b2 = c[2]; a1 = c[3]; a2 = c[4]; }
    const x = buf[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    buf[i] = y; x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  st[0] = x1; st[1] = x2; st[2] = y1; st[3] = y2;
}

// --- shared scratch ----------------------------------------------------------
const scratchL = new Float32Array(N + X), scratchR = new Float32Array(N + X);
const evM = new Float32Array(12 * SR);
const xfCos = new Float32Array(X), xfSin = new Float32Array(X);
for (let i = 0; i < X; i++) { const th = (i / X) * PI / 2; xfCos[i] = Math.cos(th); xfSin[i] = Math.sin(th); }
let L, R;

// --- spatial placement -------------------------------------------------------
// Every outdoor sound is placed in the world: distance attenuation, interaural
// delay (max ~0.7 ms), head shadow, air absorption.  Returns a gain so callers
// can skip silent events.
const ITD = new Float32Array(2048);
for (let i = 0; i < 2048; i++) ITD[i] = i / 2048;
function place(start, len, wx, wy, wz, gain, opts = {}) {
  const i0 = start | 0; if (i0 + len < 0 || i0 >= N) return;   // start is in samples
  const i = ((i0 % N) + N) % N, o = i * 3;
  const dx = wx - P[o], dy = wy - P[o + 1], dz = wz - P[o + 2];
  const d = Math.hypot(dx, dy, dz);
  if (d < 0.5) return;
  const inv = 1 / d;
  const rx = RT[o], ry = RT[o + 1], rz = RT[o + 2];
  const fx = F[o], fy = F[o + 1], fz = F[o + 2];
  const side = (dx * rx + dy * ry + dz * rz) * inv;          // -1 left .. 1 right
  const fwd = (dx * fx + dy * fy + dz * fz) * inv;
  // head shadow: high frequencies lose on the far ear
  const shadow = 1 - 0.45 * Math.abs(side);
  // interaural delay in samples, from the ear separation (0.3 cm) projected
  const itd = side * 0.15 / SPEED_OF_SOUND * SR * 2.2;
  const dS = Math.round(itd);
  // distance: near-field 1/d with a 3 cm reference, capped
  const att = opts.near ? 1 : Math.min(1, 3 / d);
  // air absorption: ~0.15 dB/m at 2 kHz, more at 8 kHz (approximate, per metre)
  const dm = d / 100;
  const air = Math.exp(-dm * (0.012 + (opts.hf || 0) * 0.05));
  const g = gain * att * air * (opts.noShadow ? 1 : shadow);
  if (g < 1e-8) return;
  const pan = clamp(0.5 + side * 0.5, 0, 1);
  const gl = g * Math.cos(pan * PI * 0.5), gr = g * Math.sin(pan * PI * 0.5);
  // wrap the event start; the delay shifts the right ear
  let s = ((i0 % N) + N) % N;
  const first = Math.min(len, N - s);
  for (let k = 0; k < first; k++) {
    const v = evM[k];
    L[s + k] += v * gl;
    const kr = k - dS; if (kr >= 0 && kr < first) R[s + kr] += v * gr;
  }
  for (let k = first; k < len; k++) {
    const v = evM[k], s2 = s + k - N;
    L[s2] += v * gl;
    const kr = k - dS; if (kr >= 0 && kr < len) { const s3 = s + kr - N; if (s3 >= 0 && s3 < N) R[s3] += v * gr; }
  }
  return g;
}
// direct-to-ear placement for our own body: no distance, small L/R difference
function addOwn(start, len, pan, gain, off = 0) {
  let s = start % N; if (s < 0) s += N;
  const gl = gain * Math.cos(pan * PI * 0.5), gr = gain * Math.sin(pan * PI * 0.5);
  const first = Math.min(len, N - s);
  for (let i = 0; i < first; i++) { const v = evM[off + i]; L[s + i] += v * gl; R[s + i] += v * gr; }
  for (let i = first; i < len; i++) { const v = evM[off + i]; L[i - first] += v * gl; R[i - first] += v * gr; }
}

// circular band-limited noise bed
function bandNoise(hp, lp, Q) {
  const n = N + X;
  for (let i = 0; i < n; i++) { scratchL[i] = rnd() * 2 - 1; scratchR[i] = rnd() * 2 - 1; }
  if (hp > 0) {
    const c = biquadCoeffs('hp', hp, Q); const sL = [0, 0, 0, 0], sR = [0, 0, 0, 0];
    biquad(scratchL, n, c[0], c[1], c[2], c[3], c[4], sL);
    biquad(scratchR, n, c[0], c[1], c[2], c[3], c[4], sR);
  }
  if (lp > 0) {
    const c = biquadCoeffs('lp', lp, Q); const sL = [0, 0, 0, 0], sR = [0, 0, 0, 0];
    biquad(scratchL, n, c[0], c[1], c[2], c[3], c[4], sL);
    biquad(scratchR, n, c[0], c[1], c[2], c[3], c[4], sR);
  }
  for (let i = 0; i < X; i++) {
    const c = xfCos[i], s = xfSin[i];
    scratchL[i] = scratchL[N + i] * c + scratchL[i] * s;
    scratchR[i] = scratchR[N + i] * c + scratchR[i] * s;
  }
}
function addBed(hp, lp, Q, envFn, pan, gain) {
  envFn = periodic(envFn);
  bandNoise(hp, lp, Q);
  const gl = gain * Math.cos(pan * PI * 0.5), gr = gain * Math.sin(pan * PI * 0.5);
  for (let i = 0; i < N; i += 256) {
    const e = envFn(i / SR), n = Math.min(256, N - i);
    const gll = gl * e, grr = gr * e;
    for (let j = 0; j < n; j++) { L[i + j] += scratchL[i + j] * gll; R[i + j] += scratchR[i + j] * grr; }
  }
}

// measure stereo RMS over windows, apply ONE gain to the whole layer
function normalizeWindows(windows, targetDb, bufL = L, bufR = R) {
  let sum = 0, count = 0;
  for (const [a, b] of windows) {
    const s0 = Math.floor(a * SR), s1 = Math.floor(b * SR);
    for (let i = s0; i < s1; i++) { sum += bufL[i] * bufL[i] + bufR[i] * bufR[i]; count += 2; }
  }
  const rms = Math.sqrt(sum / Math.max(1, count));
  const g = Math.pow(10, targetDb / 20) / (rms + 1e-12);
  for (let i = 0; i < N; i++) { bufL[i] *= g; bufR[i] *= g; }
}
function fitEvent(buf, len, targetDb) {
  let sum = 0;
  for (let i = 0; i < len; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / (2 * len));
  const g = Math.pow(10, targetDb / 20) / (rms + 1e-12);
  for (let i = 0; i < len; i++) buf[i] *= g;
}

// =============================================================================
// 1. OWN WINGS — the main voice when flying
// =============================================================================
// Phase-exact harmonics of the wingbeat, two slightly different sides, breath
// noise twice per beat, brighter and louder with acceleration and bank.
const WING_H = 18;
const wingRot = [];
for (let k = 1; k <= WING_H; k++) wingRot.push({ x: 1, y: 0, c: 0, s: 0, a: 0 });
const wingSide = [];
for (let s = 0; s < 2; s++) {
  const arr = [];
  for (let k = 1; k <= WING_H; k++) { const p = k * k * 0.7 + s; arr.push({ x: Math.cos(p), y: Math.sin(p), c: 0, s: 0, a: 0 }); }
  wingSide.push(arr);
}
function renderWings() {
  // natural spectrum: strong 1-6, formant bumps near 500 and 1100 Hz
  const spec = new Float32Array(WING_H + 1);
  for (let k = 1; k <= WING_H; k++) {
    const f = 230 * k;
    let a = 1 / Math.pow(k, 1.15);
    a *= 1 + 0.9 * Math.exp(-Math.pow((f - 500) / 180, 2)) + 0.7 * Math.exp(-Math.pow((f - 1100) / 260, 2));
    if (k > 10) a *= 0.5;
    spec[k] = a;
  }
  let sum = 0; for (let k = 1; k <= WING_H; k++) sum += spec[k] * spec[k];
  const norm = 1 / Math.sqrt(sum);
  // per-side detune: left wing slightly slower, right slightly faster
  const det = [0.997, 1.004];
  let effort = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const w = wing(t);
    const power = w.power || 0;
    if (power < 0.002) continue;
    const freq = w.freq || 230;
    const phase = w.phase || 0;
    effort += (clamp(ACC[i] / 1500, 0, 1) - effort) * 0.0004;             // she labours a moment after she turns
    const acc = effort, bank = Math.abs(BANK[i]);
    const lilt = 1 + 0.018 * Math.sin(2.1 * t + 0.6) + 0.013 * Math.sin(5.3 * t + 2.0) + 0.008 * Math.sin(12.7 * t) + 0.004 * Math.sin(31 * t) + 0.075 * acc;
    const bright = clamp(0.45 + acc * 1.0 + bank * 0.3, 0, 1.7);
    const amp = power * (0.75 + 0.25 * Math.sin(TAU * 0.7 * t + 1.3)) * (0.85 + 0.55 * acc);
    // amplitude flutter at twice the wingbeat (breath)
    const flutter = 0.82 + 0.18 * Math.sin(phase * 2 + 0.7) * Math.sin(phase * 0.5);
    let vL = 0, vR = 0;
    for (let s = 0; s < 2; s++) {
      const arr = wingSide[s];
      const f = freq * det[s] * lilt;
      let v = 0;
      for (let k = 1; k <= WING_H; k++) {
        const r = arr[k - 1];
        const ww = TAU * f * k / SR;
        r.c = Math.cos(ww); r.s = Math.sin(ww);
        const nx = r.x * r.c - r.y * r.s; r.y = r.x * r.s + r.y * r.c; r.x = nx;
        const a = spec[k] * norm * (1 + (bright - 0.55) * (k / WING_H) * 0.9);
        v += r.x * a;
      }
      if (s === 0) vL = v; else vR = v;
    }
    // breath-like noise modulated twice per beat
    const br = (rnd() * 2 - 1) * 0.10 * (0.5 + 0.5 * Math.sin(phase * 2));
    vL += br; vR += br * 0.9;
    const g = amp * flutter * 0.16;
    L[i] += vL * g; R[i] += vR * g;
  }
  // take-off burr: muffled muscle pre-warm, lower and short, at 5.0-5.9 and 26.0-26.6
  for (const [a, b] of [[5.0, 5.9], [26.0, 26.6], [37.3, 37.5]]) {
    const s0 = Math.floor(a * SR), s1 = Math.floor(b * SR), len = s1 - s0;
    let x = 1, y = 0; const w0 = TAU * 120 / SR, c = Math.cos(w0), s = Math.sin(w0);
    for (let i = 0; i < len; i++) {
      const nx = x * c - y * s; y = x * s + y * c; x = nx;
      const u = i / len;
      evM[i] = (x * 0.8 + (rnd() * 2 - 1) * 0.25) * Math.sin(PI * u) * (1 - u * 0.4);
    }
    const lp = biquadCoeffs('lp', 700, 0.7); const st = [0, 0, 0, 0];
    biquad(evM, len, lp[0], lp[1], lp[2], lp[3], lp[4], st);
    addOwn(s0, len, 0.5, 0.14);
  }
  // quick stop at landings: a short downward pitch-drop chirp of the wing motor
  for (const tt of [CUES.LAND1, CUES.LAND2]) {
    const s0 = Math.floor(tt * SR), len = Math.floor(0.18 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len; const f = 230 * (1 - 0.55 * u);
      ph += TAU * f / SR;
      evM[i] = Math.sin(ph) * Math.exp(-4 * u) * 0.6 + (rnd() * 2 - 1) * 0.05 * Math.exp(-8 * u);
    }
    addOwn(s0, len, 0.5, 0.07);
  }
  normalizeWindows([[5.5, 7.5], [9, 20], [26.5, 37]], -20);
}

// =============================================================================
// 2. THE COLONY — hum of many hundred bees inside the box
// =============================================================================
function renderColony() {
  const H = LAY.HIVE;
  const NB = 90;
  const bees = [];
  for (let i = 0; i < NB; i++) {
    bees.push({
      x: lerp(H.x0 + 2, H.x1 - 2, rnd()),
      y: lerp(H.y0 + 1, H.y1 - 2, rnd()),
      z: lerp(H.z0 + 2, H.z1 - 2, rnd()),
      f: 190 + rnd() * 90,
      df: (rnd() - 0.5) * 6,
      ph: rnd() * TAU,
      am: 0.5 + rnd() * 0.5,
      amf: 0.3 + rnd() * 1.7,
      pm: 0.5 + rnd() * 1.5,
      pmf: 0.2 + rnd() * 0.9,
      h: 3 + Math.floor(rnd() * 4)
    });
  }
  // sum of detuned buzzers with slow wander, low-passed by wood and wax
  const rot = [];
  for (const b of bees) {
    const arr = [];
    for (let k = 1; k <= b.h; k++) arr.push({ x: 1, y: 0, c: Math.cos(TAU * b.f * k / SR), s: Math.sin(TAU * b.f * k / SR), a: 1 / k });
    rot.push(arr);
  }
  for (const arr of rot) for (const h of arr) { const p = rnd() * TAU; h.x = Math.cos(p); h.y = Math.sin(p); }
  const BL = 64;
  for (let i0 = 0; i0 < N; i0 += BL) {
    const t = i0 / SR, ins = HEAR[i0], o = i0 * 3, n = Math.min(BL, N - i0);
    if (ins < 0.002) continue;
    for (let b = 0; b < NB; b++) {
      const B = bees[b], arr = rot[b];
      const am = 0.55 + 0.45 * Math.sin(TAU * B.amf * t + B.ph), pm = 1 + 0.012 * Math.sin(TAU * B.pmf * t + B.ph * 2.3);
      const dx = B.x - P[o], dy = B.y - P[o + 1], dz = B.z - P[o + 2], d = Math.hypot(dx, dy, dz) + 1e-3;
      const side = (dx * RT[o] + dy * RT[o + 1] + dz * RT[o + 2]) / d, near = 14 / (d + 8), g = 0.012 * ins * am * B.am * near;
      const g1L = g * Math.sqrt(0.5 - 0.42 * side), g1R = g * Math.sqrt(0.5 + 0.42 * side), g0L = B.gL ?? g1L, g0R = B.gR ?? g1R;
      B.gL = g1L; B.gR = g1R;
      for (let k = 0; k < arr.length; k++) {
        const h = arr[k], ww = TAU * B.f * pm * (k + 1) / SR, c = Math.cos(ww), q = Math.sin(ww);
        let x = h.x, y = h.y;
        for (let i = 0; i < n; i++) {
          const nx = x * c - y * q; y = x * q + y * c; x = nx;
          const u = i / n, v = x * h.a;
          L[i0 + i] += v * (g0L + (g1L - g0L) * u); R[i0 + i] += v * (g0R + (g1R - g0R) * u);
        }
        const l = 1 / Math.hypot(x, y); h.x = x * l; h.y = y * l;
      }
    }
  }
  // the breath of the crowd: soft noise under the hum
  addBed(140, 900, 0.7, (t) => HEAR[Math.min(N - 1, Math.floor(t * SR))] * (0.8 + 0.2 * Math.sin(t * 1.7)), 0.5, 0.030);
  // rustle of thousands of feet: dense soft filtered ticks
  let t = 0; const rate = 900;
  while (t < DUR) {
    t += -Math.log(1 - rnd()) / rate;
    if (t >= DUR) break;
    const ins = insideAt(t); if (ins < 0.05) continue;
    const start = Math.floor(t * SR), len = Math.floor((0.002 + rnd() * 0.006) * SR);
    for (let i = 0; i < len; i++) { const u = i / len; evM[i] = (rnd() * 2 - 1) * Math.exp(-6 * u); }
    const bp = biquadCoeffs('bp', 2500 + rnd() * 3000, 0.8); const st = [0, 0, 0, 0];
    biquad(evM, len, bp[0], bp[1], bp[2], bp[3], bp[4], st);
    addOwn(start, len, rnd(), 0.05 * ins);
  }
  // nearby bees passing: closer buzz bursts with wing flicks
  for (const [a, b] of [[0.5, 7.4], [37.6, 44.5]]) {
    let tt = a;
    while (tt < b) {
      tt += 0.4 + rnd() * 1.6;
      if (tt >= b) break;
      const dur = 0.25 + rnd() * 0.7, len = Math.floor(dur * SR), start = Math.floor(tt * SR);
      const f0 = 200 + rnd() * 90;
      let ph = 0;
      for (let i = 0; i < len; i++) {
        const u = i / len; const f = f0 * (1 + 0.06 * Math.sin(TAU * 3 * u));
        ph += TAU * f / SR;
        const env = Math.sin(PI * u);
        evM[i] = (Math.sin(ph) * 0.7 + Math.sin(ph * 2.02) * 0.3 + (rnd() * 2 - 1) * 0.08) * env;
      }
      const pan = rnd();
      addOwn(start, len, pan, 0.10);
      // wing flick at the end
      const fl = Math.floor(0.06 * SR);
      for (let i = 0; i < fl; i++) { const u = i / fl; evM[i] = (rnd() * 2 - 1) * Math.exp(-5 * u) * 0.5; }
      const hp = biquadCoeffs('hp', 3000, 0.7); const st = [0, 0, 0, 0];
      biquad(evM, fl, hp[0], hp[1], hp[2], hp[3], hp[4], st);
      addOwn(start + len - fl, fl, pan, 0.05);
    }
  }
  // soft wooden box resonance: modes ~120, 210, 340 Hz, excited by the hum
  for (const [f, a] of [[120, 0.5], [210, 0.32], [340, 0.18]]) {
    const box = new Float32Array(N); let x = 1, y = 0; const w0 = TAU * f / SR, c = Math.cos(w0), q = Math.sin(w0);
    for (let i = 0; i < N; i++) {
      const nx = x * c - y * q; y = x * q + y * c; x = nx;
      box[i] = x * INSIDE[i] * (0.6 + 0.4 * Math.sin(TAU * 0.4 * i / SR + f)) * a * 0.012;
    }
    for (let i = 0; i < N; i++) { L[i] += box[i]; R[i] += box[i]; }
  }
  // level: -16 dBFS inside, heard faintly outside near the slot
  normalizeWindows([[0.5, 7.4], [39.5, 44.5]], -19);
}

// =============================================================================
// 3. OUR FEET — ticks at each tripod step from gait(t)
// =============================================================================
function renderFeet() {
  // gait(t) gives phase and contact; step events are derived from its phase
  const stepTimes = [];
  let last = null;
  for (let i = 0; i < N; i += 24) {
    const t = i / SR, g = gait(t), k = Math.floor(g.phase / (TAU / 2));
    if (last !== null && k !== last && g.power > 0.25) for (let j = 0; j < 3; j++) stepTimes.push(t + j * 0.006 + rnd() * 0.012);   // three feet, not quite together
    last = k;
  }
  // surface character: waxy comb inside, woody board/floor, papery sunflower
  for (const t of stepTimes) {
    const ins = insideAt(t);
    const onSunflower = t > 21.6 && t < 26.0;
    const start = Math.floor(t * SR);
    const pan = 0.5 + (rnd() - 0.5) * 0.25;
    if (onSunflower) {
      // soft papery tap
      const len = Math.floor((0.006 + rnd() * 0.008) * SR);
      for (let i = 0; i < len; i++) { const u = i / len; evM[i] = (rnd() * 2 - 1) * Math.exp(-7 * u); }
      const bp = biquadCoeffs('bp', 3500 + rnd() * 2000, 0.7); const st = [0, 0, 0, 0];
      biquad(evM, len, bp[0], bp[1], bp[2], bp[3], bp[4], st);
      addOwn(start, len, pan, 0.10);
    } else if (ins > 0.5) {
      // waxy tap on comb: short, slightly resonant 1.2 kHz
      const len = Math.floor((0.008 + rnd() * 0.010) * SR);
      let ph = rnd() * TAU; const w0 = TAU * (1100 + rnd() * 500) / SR;
      for (let i = 0; i < len; i++) { const u = i / len; ph += w0; evM[i] = Math.sin(ph) * Math.exp(-6 * u) + (rnd() * 2 - 1) * 0.3 * Math.exp(-9 * u); }
      addOwn(start, len, pan, 0.12);
    } else {
      // woody on the board and floor
      const len = Math.floor((0.012 + rnd() * 0.014) * SR);
      let ph = rnd() * TAU; const w0 = TAU * (300 + rnd() * 200) / SR;
      for (let i = 0; i < len; i++) { const u = i / len; ph += w0; evM[i] = Math.sin(ph) * Math.exp(-5 * u) + (rnd() * 2 - 1) * 0.25 * Math.exp(-8 * u); }
      addOwn(start, len, pan, 0.13);
    }
  }
  normalizeWindows([[0.5, 4.8], [22, 23.6], [38, 41]], -34);
}

// =============================================================================
// 4. OUTDOORS BED — wind in grass, airflow, swishes, leaves
// =============================================================================
function renderOutdoors() {
  // wind in grass: several bands of filtered noise with gusts, level by speed
  const gustFn = periodic(t => {
    const sp = SPEED[Math.floor(t * SR) % N];
    return (0.55 + 0.45 * Math.sin(TAU * t / 5.3 + 0.4) + 0.25 * Math.sin(TAU * t / 2.7 + 1.9)) * (0.5 + 0.5 * clamp(sp / 60, 0, 1));
  });
  addBed(300, 2400, 0.6, gustFn, 0.5, 0.10);
  addBed(1200, 6000, 0.7, t => gustFn(t) * 0.6, 0.5, 0.05);
  // airflow past our head growing with speed^1.5
  {
    const n = N + X;
    for (let i = 0; i < n; i++) { scratchL[i] = rnd() * 2 - 1; scratchR[i] = rnd() * 2 - 1; }
    const bp = biquadCoeffs('bp', 900, 0.5); const sL = [0, 0, 0, 0], sR = [0, 0, 0, 0];
    biquad(scratchL, n, bp[0], bp[1], bp[2], bp[3], bp[4], sL);
    biquad(scratchR, n, bp[0], bp[1], bp[2], bp[3], bp[4], sR);
    for (let i = 0; i < N; i++) {
      const sp = SPEED[i];
      const g = Math.pow(clamp(sp / 80, 0, 1.4), 1.5) * 0.16 * (1 - INSIDE[i]);
      L[i] += scratchL[i] * g; R[i] += scratchR[i] * g;
    }
  }
  // grass blades swishing by at 10-12.8: short band-passed whooshes, panned
  {
    let t = 10.0;
    while (t < 12.8) {
      t += 0.05 + rnd() * 0.16;
      if (t >= 12.8) break;
      const start = Math.floor(t * SR), len = Math.floor((0.05 + rnd() * 0.12) * SR);
      for (let i = 0; i < len; i++) { const u = i / len; evM[i] = (rnd() * 2 - 1) * Math.sin(PI * u) * Math.exp(-2 * u); }
      const bp = biquadCoeffs('bp', 1800 + rnd() * 2500, 0.8); const st = [0, 0, 0, 0];
      biquad(evM, len, bp[0], bp[1], bp[2], bp[3], bp[4], st);
      const pan = rnd() < 0.5 ? 0.1 + rnd() * 0.25 : 0.65 + rnd() * 0.25;
      addOwn(start, len, pan, 0.10);
    }
  }
  // leaves rustling at 13-15
  {
    let t = 13.0;
    while (t < 15.0) {
      t += 0.03 + rnd() * 0.10;
      if (t >= 15.0) break;
      const start = Math.floor(t * SR), len = Math.floor((0.03 + rnd() * 0.08) * SR);
      for (let i = 0; i < len; i++) { const u = i / len; evM[i] = (rnd() * 2 - 1) * Math.sin(PI * u); }
      const hp = biquadCoeffs('hp', 2500, 0.7); const st = [0, 0, 0, 0];
      biquad(evM, len, hp[0], hp[1], hp[2], hp[3], hp[4], st);
      addOwn(start, len, rnd(), 0.07);
    }
  }
  normalizeWindows([[9, 16], [26, 37]], -25);
  for (let i = 0; i < N; i++) { const g = 1 - INSIDE[i]; L[i] *= g; R[i] *= g; }
}

// =============================================================================
// 5. BIRDS AND INSECTS OF A SPRING DAWN
// =============================================================================
// FM/AM chirp with formants; a phrase is a sequence of chirps.
function chirp(f0, f1, dur, formant, amRate, amp) {
  const len = Math.max(8, Math.floor(dur * SR));
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const f = lerp(f0, f1, u) * (1 + 0.02 * Math.sin(TAU * amRate * u));
    ph += TAU * f / SR;
    const env = Math.sin(PI * Math.pow(u, 0.7)) * Math.exp(-1.5 * u);
    const form = 1 + 0.8 * Math.exp(-Math.pow((f - formant) / (formant * 0.3), 2));
    evM[i] = Math.sin(ph) * env * form * amp;
  }
  return len;
}
function phrase(t0, notes, pan, gain, dist) {
  let t = t0;
  for (const n of notes) {
    const len = chirp(n[0], n[1], n[2], n[3] || 2500, n[4] || 30, 1);
    const start = Math.floor(t * SR);
    // place in the world: 10-40 m away, in front-ish
    listenerAt(t, lis);
    const d = dist * 100;
    const wx = lis.px + lis.fx * d * 0.7 + lis.rx * d * (pan - 0.5) * 1.4;
    const wy = lis.py + 30 + rnd() * 60;
    const wz = lis.pz + lis.fz * d * 0.7 + lis.rz * d * (pan - 0.5) * 1.4;
    place(start, len, wx, wy, wz, gain, { hf: 0.5 });
    t += n[2] + (n[5] || 0.06);
  }
}
function renderBirds() {
  const env = t => smooth(7.6, 9.0, t) * (1 - smooth(37.0, 38.5, t));
  // blackbird-like phrases: rich, fluting, 2-4 kHz
  const blackbird = [
    [[1800, 2600, 0.18, 2400, 25], [2200, 1600, 0.22, 2400, 20], [2600, 3200, 0.14, 2600, 30]],
    [[1500, 2900, 0.30, 2200, 18], [2900, 2100, 0.16, 2600, 22]],
    [[2400, 1900, 0.12, 2500, 35], [1900, 2700, 0.12, 2500, 35], [2700, 3400, 0.20, 2800, 25]]
  ];
  for (const tt of [8.4, 11.2, 14.8, 19.5, 24.0, 28.5, 33.0, 36.2]) {
    if (rnd() < 0.25) continue;
    const p = blackbird[Math.floor(rnd() * blackbird.length)];
    phrase(tt + rnd() * 0.3, p, 0.2 + rnd() * 0.6, 0.05 * env(tt), 12 + rnd() * 20);
  }
  // warbler-like: fast high chirps, 4-7 kHz
  for (const tt of [9.6, 13.4, 17.2, 22.5, 27.0, 31.5, 35.0]) {
    const notes = [];
    const n = 4 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) notes.push([4000 + rnd() * 2500, 3500 + rnd() * 3000, 0.05 + rnd() * 0.06, 5000, 40, 0.03]);
    phrase(tt + rnd() * 0.5, notes, 0.3 + rnd() * 0.4, 0.035 * env(tt), 10 + rnd() * 15);
  }
  // distant cuckoo twice at most: two low hoots
  for (const tt of [12.0, 26.5]) {
    if (rnd() < 0.4) continue;
    const notes = [[700, 650, 0.35, 900, 8], [600, 560, 0.45, 800, 8]];
    phrase(tt, notes, 0.5, 0.03 * env(tt), 35);
  }
  // wood pigeon far away: low rumble trill
  for (const tt of [10.5, 21.0, 30.0]) {
    if (rnd() < 0.5) continue;
    const start = Math.floor(tt * SR), len = Math.floor(1.4 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const f = 180 + 30 * Math.sin(TAU * 5 * u);
      ph += TAU * f / SR;
      const env2 = Math.sin(PI * u) * (0.6 + 0.4 * Math.sin(TAU * 5 * u));
      evM[i] = Math.sin(ph) * env2 * 0.7 + Math.sin(ph * 2) * env2 * 0.2;
    }
    listenerAt(tt, lis);
    const d = 3000;
    place(start, len, lis.px + lis.fx * d, lis.py + 200, lis.pz + lis.fz * d, 0.05 * env(tt), { hf: 0.8 });
  }
  // skylark twitter high up: fast descending trill
  for (const tt of [15.5, 25.0, 34.0]) {
    const start = Math.floor(tt * SR), len = Math.floor(1.8 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const f = 5000 + 1500 * Math.sin(TAU * 12 * u) - 1500 * u;
      ph += TAU * f / SR;
      const env2 = Math.sin(PI * u) * (0.5 + 0.5 * Math.sin(TAU * 12 * u));
      evM[i] = Math.sin(ph) * env2 * 0.5;
    }
    listenerAt(tt, lis);
    const d = 2500;
    place(start, len, lis.px + lis.fx * d * 0.5, lis.py + 800, lis.pz + lis.fz * d * 0.5, 0.03 * env(tt), { hf: 1 });
  }
  // crickets sparse: 4.5 kHz pulses
  let t = 8.0;
  while (t < 38) {
    t += 0.8 + rnd() * 2.5;
    if (t >= 38) break;
    const start = Math.floor(t * SR), len = Math.floor(0.05 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) { const u = i / len; ph += TAU * 4500 / SR; evM[i] = Math.sin(ph) * Math.sin(PI * u) * (0.5 + 0.5 * Math.sin(TAU * 30 * u)); }
    listenerAt(t, lis);
    const d = 800 + rnd() * 1500;
    place(start, len, lis.px + lis.rx * d * (rnd() - 0.5) * 2, lis.py + 20, lis.pz + lis.fz * d * 0.5, 0.02 * env(t), { hf: 0.6 });
  }
  normalizeWindows([[8, 38]], -31);
  for (let i = 0; i < N; i++) { const g = 1 - INSIDE[i]; L[i] *= g; R[i] *= g; }
}

// =============================================================================
// 6. PASSING INSECTS — Doppler and pan
// =============================================================================
// A flying insect: buzz at f0 with harmonics, moving across the path.
function insect(t0, dur, f0, pan0, pan1, gain, dist, kind) {
  const start = Math.floor(t0 * SR), len = Math.floor(dur * SR);
  const H = kind === 'bumble' ? 5 : 7;
  let ph = 0, ph2 = 0;
  const w0 = TAU * f0 / SR;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    // Doppler: approaching -> higher, receding -> lower
    const dop = 1 + 0.10 * (1 - 2 * u);
    const f = f0 * dop * (1 + 0.03 * Math.sin(TAU * 4 * u));
    ph += TAU * f / SR;
    ph2 += TAU * f * 2.02 / SR;
    const env = Math.sin(PI * u);
    let v = Math.sin(ph) * 0.7 + Math.sin(ph2) * 0.25;
    if (kind === 'butterfly') v = (rnd() * 2 - 1) * 0.4 * (0.5 + 0.5 * Math.sin(TAU * 6 * u));
    if (kind === 'dragonfly') v = Math.sin(ph) * 0.5 + (rnd() * 2 - 1) * 0.3 * (0.5 + 0.5 * Math.sin(TAU * 25 * u));
    evM[i] = v * env;
  }
  // pan moves across the stereo field
  const pan = clamp(0.5 + (pan0 + (pan1 - pan0) * 0.5 - 0.5), 0, 1);
  listenerAt(t0 + dur * 0.5, lis);
  const d = dist * 100;
  const wx = lis.px + lis.rx * d * (pan - 0.5) * 2 + lis.fx * d * 0.3;
  const wy = lis.py + 10 + rnd() * 30;
  const wz = lis.pz + lis.rz * d * (pan - 0.5) * 2 + lis.fz * d * 0.3;
  place(start, len, wx, wy, wz, gain, { hf: 0.3 });
}
function renderInsects() {
  const env = t => smooth(7.6, 9, t) * (1 - smooth(37, 38.5, t));
  insect(11.8, 1.6, 230, 0.2, 0.8, 0.05 * env(11.8), 3, 'bee');
  insect(12.6, 2.2, 90, 0.7, 0.3, 0.04 * env(12.6), 2, 'butterfly');
  insect(14.6, 1.4, 240, 0.8, 0.2, 0.045 * env(14.6), 3, 'bee');
  insect(15.5, 1.8, 300, 0.3, 0.7, 0.04 * env(15.5), 2, 'dragonfly');
  insect(18.2, 2.4, 130, 0.15, 0.45, 0.06 * env(18.2), 2, 'bumble');
  // companions 31.2-36.8: 4 voices moving slowly in the stereo field
  for (let k = 0; k < 4; k++) {
    const t0 = 31.2 + k * 1.3 + rnd() * 0.4;
    insect(t0, 1.8 + rnd() * 1.2, 220 + rnd() * 40, 0.2 + rnd() * 0.6, 0.2 + rnd() * 0.6, 0.035 * env(t0), 2 + rnd() * 2, 'bee');
  }
  normalizeWindows([[11, 19], [31, 37]], -28);
  for (let i = 0; i < N; i++) { const g = 1 - INSIDE[i]; L[i] *= g; R[i] *= g; }
}

// =============================================================================
// 7. SUNFLOWER — landing thud, pollen crackle, lapping
// =============================================================================
function renderSunflower() {
  // landing thud soft at 21.6
  {
    const start = Math.floor(21.6 * SR), len = Math.floor(0.25 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len; const f = 180 * (1 - 0.5 * u);
      ph += TAU * f / SR;
      evM[i] = Math.sin(ph) * Math.exp(-6 * u) * 0.8 + (rnd() * 2 - 1) * 0.15 * Math.exp(-10 * u);
    }
    const lp = biquadCoeffs('lp', 900, 0.7); const st = [0, 0, 0, 0];
    biquad(evM, len, lp[0], lp[1], lp[2], lp[3], lp[4], st);
    addOwn(start, len, 0.5, 0.09);
  }
  // pollen crackle very fine 21.6-26
  {
    let t = 21.6;
    while (t < 26) {
      t += 0.01 + rnd() * 0.05;
      if (t >= 26) break;
      const start = Math.floor(t * SR), len = Math.floor((0.001 + rnd() * 0.003) * SR);
      for (let i = 0; i < len; i++) { const u = i / len; evM[i] = (rnd() * 2 - 1) * Math.exp(-8 * u); }
      const hp = biquadCoeffs('hp', 4000, 0.7); const st = [0, 0, 0, 0];
      biquad(evM, len, hp[0], hp[1], hp[2], hp[3], hp[4], st);
      addOwn(start, len, rnd(), 0.05);
    }
  }
  // lapping 5 Hz wet tiny ticks 23.75-25
  {
    let t = 23.75;
    while (t < 25.0) {
      const start = Math.floor(t * SR), len = Math.floor(0.02 * SR);
      let ph = rnd() * TAU; const w0 = TAU * (600 + rnd() * 400) / SR;
      for (let i = 0; i < len; i++) { const u = i / len; ph += w0; evM[i] = Math.sin(ph) * Math.exp(-8 * u) + (rnd() * 2 - 1) * 0.2 * Math.exp(-12 * u); }
      addOwn(start, len, 0.5 + (rnd() - 0.5) * 0.2, 0.10);
      t += 0.2;
    }
  }
  // air calm, bees humming in the distance: a faint bed
  addBed(200, 900, 0.7, t => smooth(21.6, 22.5, t) * (1 - smooth(25.5, 26.5, t)) * 0.5, 0.5, 0.03);
  normalizeWindows([[21.8, 25.9]], -33);
}

// =============================================================================
// 8. STREAM — running water, drops, the web
// =============================================================================
function renderStream() {
  // running water: thousands of small bubble chirps over filtered noise
  const env = t => smooth(26.5, 28.5, t) * (1 - smooth(31.0, 33.5, t));
  // filtered noise bed, stereo wide
  {
    const n = N + X;
    for (let i = 0; i < n; i++) { scratchL[i] = rnd() * 2 - 1; scratchR[i] = rnd() * 2 - 1; }
    const bp = biquadCoeffs('bp', 1200, 0.5); const sL = [0, 0, 0, 0], sR = [0, 0, 0, 0];
    biquad(scratchL, n, bp[0], bp[1], bp[2], bp[3], bp[4], sL);
    biquad(scratchR, n, bp[0], bp[1], bp[2], bp[3], bp[4], sR);
    for (let i = 0; i < N; i++) {
      const e = env(i / SR); if (e < 0.001) continue;
      L[i] += scratchL[i] * e * 0.10; R[i] += scratchR[i] * e * 0.10;
    }
  }
  // bubble chirps: rising sines 400-3500 Hz, exponential decay
  let t = 26.5;
  while (t < 33.5) {
    t += -Math.log(1 - rnd()) / 700;
    if (t >= 33.5) break;
    const e = env(t); if (e < 0.02) continue;
    const start = Math.floor(t * SR);
    const f0 = 400 + rnd() * 3100, rise = 0.1 + rnd() * 0.3, dur = 0.004 + rnd() * 0.02;
    const len = Math.floor(dur * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
    for (let i = 0; i < len; i++) { const u = i / len; ph += w0 * (1 + rise * u); evM[i] = Math.sin(ph) * Math.exp(-4 * u); }
    // place near the stream surface, below and to the sides
    listenerAt(t, lis);
    const d = 30 + rnd() * 120;
    const wx = lis.px + lis.rx * d * (rnd() - 0.5) * 2;
    const wy = lis.py - 20 - rnd() * 30;
    const wz = lis.pz + lis.rz * d * (rnd() - 0.5) * 2 + lis.fz * d * 0.3;
    place(start, len, wx, wy, wz, 0.06 * e, { hf: 0.4 });
  }
  // drops 29.9-31.1: plinks in water with bubble resonance
  for (let k = 0; k < 14; k++) {
    const t = 29.9 + rnd() * 1.2;
    const start = Math.floor(t * SR);
    const f0 = 500 + rnd() * 1500, rise = 0.05 + rnd() * 0.15, dur = 0.08 + rnd() * 0.15;
    const len = Math.floor(dur * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
    const f1 = f0 * (2.2 + rnd() * 0.8), w1 = TAU * f1 / SR;
    for (let i = 0; i < len; i++) {
      const u = i / len; ph += w0 * (1 + rise * u);
      evM[i] = Math.sin(ph) * Math.exp(-5 * u) + 0.4 * Math.sin(w1 * i) * Math.exp(-9 * u);
    }
    listenerAt(t, lis);
    const d = 40 + rnd() * 150;
    place(start, len, lis.px + lis.rx * d * (rnd() - 0.5) * 2, lis.py - 30, lis.pz + lis.fz * d * 0.4, 0.08, { hf: 0.3 });
  }
  // a few near passes with a tiny whoosh
  for (const tt of [30.1, 30.6, 30.9]) {
    const start = Math.floor(tt * SR), len = Math.floor(0.12 * SR);
    for (let i = 0; i < len; i++) { const u = i / len; evM[i] = (rnd() * 2 - 1) * Math.sin(PI * u) * Math.exp(-3 * u); }
    const bp = biquadCoeffs('bp', 2000, 0.6); const st = [0, 0, 0, 0];
    biquad(evM, len, bp[0], bp[1], bp[2], bp[3], bp[4], st);
    addOwn(start, len, rnd(), 0.06);
  }
  // the web at 29.6: a barely audible shimmer of a thread
  {
    const start = Math.floor(29.6 * SR), len = Math.floor(0.5 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const f = 3000 + 800 * Math.sin(TAU * 7 * u);
      ph += TAU * f / SR;
      evM[i] = Math.sin(ph) * Math.sin(PI * u) * 0.3 * (0.5 + 0.5 * Math.sin(TAU * 14 * u));
    }
    addOwn(start, len, 0.5, 0.012);
  }
  normalizeWindows([[27.5, 32]], -22);
  for (let i = 0; i < N; i++) { const g = 1 - INSIDE[i]; L[i] *= g; R[i] *= g; }
}

// =============================================================================
// 9. HOME — landing thud, acoustics change, mouth-to-mouth
// =============================================================================
function renderHome() {
  // landing at 37.45: small wooden thud
  {
    const start = Math.floor(37.45 * SR), len = Math.floor(0.2 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len; const f = 250 * (1 - 0.4 * u);
      ph += TAU * f / SR;
      evM[i] = Math.sin(ph) * Math.exp(-7 * u) * 0.8 + (rnd() * 2 - 1) * 0.2 * Math.exp(-12 * u);
    }
    const lp = biquadCoeffs('lp', 1200, 0.7); const st = [0, 0, 0, 0];
    biquad(evM, len, lp[0], lp[1], lp[2], lp[3], lp[4], st);
    addOwn(start, len, 0.5, 0.10);
  }
  // mouth-to-mouth 41.55-42.95: close soft wet ticks, antennae brushing
  {
    let t = 41.55;
    while (t < 42.95) {
      t += 0.04 + rnd() * 0.10;
      if (t >= 42.95) break;
      const start = Math.floor(t * SR), len = Math.floor((0.008 + rnd() * 0.012) * SR);
      let ph = rnd() * TAU; const w0 = TAU * (800 + rnd() * 600) / SR;
      for (let i = 0; i < len; i++) { const u = i / len; ph += w0; evM[i] = Math.sin(ph) * Math.exp(-7 * u) + (rnd() * 2 - 1) * 0.25 * Math.exp(-10 * u); }
      addOwn(start, len, 0.5 + (rnd() - 0.5) * 0.3, 0.08);
    }
    // antennae brushing: soft high noise
    let t2 = 41.6;
    while (t2 < 42.9) {
      t2 += 0.15 + rnd() * 0.3;
      const start = Math.floor(t2 * SR), len = Math.floor(0.05 * SR);
      for (let i = 0; i < len; i++) { const u = i / len; evM[i] = (rnd() * 2 - 1) * Math.sin(PI * u) * 0.5; }
      const hp = biquadCoeffs('hp', 3000, 0.7); const st = [0, 0, 0, 0];
      biquad(evM, len, hp[0], hp[1], hp[2], hp[3], hp[4], st);
      addOwn(start, len, 0.5, 0.03);
    }
  }
  normalizeWindows([[41.5, 43.0]], -31);
}

// =============================================================================
// STEREO REVERB — 8-line feedback delay network, two settings
// =============================================================================
function makeFdn(lengthsMs, rt60, dampHz) {
  const n = lengthsMs.length;
  const len = new Int32Array(n), idx = new Int32Array(n), lp = new Float32Array(n), g = new Float32Array(n);
  const inL = new Float32Array(n), inR = new Float32Array(n), outL = new Float32Array(n), outR = new Float32Array(n);
  const buf = new Array(n);
  const damp = 1 - Math.exp(-TAU * dampHz / SR);
  for (let i = 0; i < n; i++) {
    len[i] = Math.max(64, Math.round(lengthsMs[i] * SR / 1000));
    buf[i] = new Float32Array(len[i]);
    g[i] = Math.pow(10, -3 * len[i] / (SR * rt60));
    const a = i * 2.399963229728653;
    inL[i] = Math.cos(a); inR[i] = Math.sin(a);
    outL[i] = Math.cos(a + 1.2); outR[i] = Math.sin(a + 1.2);
  }
  return { n, len, idx, lp, g, inL, inR, outL, outR, buf, damp, damped: new Float32Array(n) };
}
const fdnOut = new Float32Array(4);
function fdnStepBoth(t, o, sL, sR) {
  let tl = 0, tr = 0, ol = 0, or = 0;
  let sumT = 0;
  for (let i = 0; i < 8; i++) {
    const w = t.idx[i], d = t.buf[i][w];
    t.lp[i] += t.damp * (d - t.lp[i]);
    t.damped[i] = t.lp[i] * t.g[i];
    sumT += t.damped[i];
    tl += d * t.outL[i]; tr += d * t.outR[i];
  }
  const fT = 0.25 * sumT;
  for (let i = 0; i < 8; i++) {
    const w = t.idx[i];
    t.buf[i][w] = t.damped[i] - fT + sL * t.inL[i] + sR * t.inR[i];
    t.idx[i] = (w + 1 === t.len[i]) ? 0 : w + 1;
  }
  let sumO = 0;
  for (let i = 0; i < 8; i++) {
    const w = o.idx[i], d = o.buf[i][w];
    o.lp[i] += o.damp * (d - o.lp[i]);
    o.damped[i] = o.lp[i] * o.g[i];
    sumO += o.damped[i];
    ol += d * o.outL[i]; or += d * o.outR[i];
  }
  const fO = 0.25 * sumO;
  for (let i = 0; i < 8; i++) {
    const w = o.idx[i];
    o.buf[i][w] = o.damped[i] - fO + sL * o.inL[i] + sR * o.inR[i];
    o.idx[i] = (w + 1 === o.len[i]) ? 0 : w + 1;
  }
  fdnOut[0] = tl; fdnOut[1] = tr; fdnOut[2] = ol; fdnOut[3] = or;
}
// The box is small and dead; open air is long and bright.  The crossfade
// weight is the smoothed inside/outside track, so the change at 7.6 s and
// 39 s is quick and exciting.
function processReverb(tight, open, sendL, sendR, masterL, masterR) {
  const primeLen = 4 * SR;
  for (let j = 0; j < primeLen; j++) {
    fdnStepBoth(tight, open, sendL[N - primeLen + j], sendR[N - primeLen + j]);
  }
  const revGain = 0.55;
  for (let i = 0; i < N; i++) {
    fdnStepBoth(tight, open, sendL[i], sendR[i]);
    const w = 1 - INSIDE[i], iw = 1 - w;
    masterL[i] += (fdnOut[0] * iw + fdnOut[2] * w) * revGain;
    masterR[i] += (fdnOut[1] * iw + fdnOut[3] * w) * revGain;
  }
}

// =============================================================================
// STATS / FINALISATION / WAV
// =============================================================================
function stats(bufL, bufR, t0, t1) {
  const s0 = Math.floor(t0 * SR), s1 = Math.floor(t1 * SR);
  let sum = 0, peak = 0;
  for (let i = s0; i < s1; i++) {
    const l = bufL[i], r = bufR[i];
    sum += l * l + r * r;
    const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  return [db(Math.sqrt(sum / ((s1 - s0) * 2))), db(peak)];
}
function statsRow(name, bufL, bufR) {
  let row = name.padEnd(10);
  for (let w = 0; w < 9; w++) {
    const [rms, peak] = stats(bufL, bufR, w * 5, w * 5 + 5);
    row += `${rms.toFixed(1)}/${peak.toFixed(1)}`.padStart(15);
  }
  return row;
}

function finalize(outPath, masterL, masterR) {
  // high-pass 28 Hz, primed with the loop tail so the filter state wraps
  const hp = biquadCoeffs('hp', 28, 0.707);
  const PRIME = Math.round(0.1 * SR);
  const tailL = new Float32Array(PRIME), tailR = new Float32Array(PRIME);
  for (let j = 0; j < PRIME; j++) { tailL[j] = masterL[N - PRIME + j]; tailR[j] = masterR[N - PRIME + j]; }
  const sL = [0, 0, 0, 0], sR = [0, 0, 0, 0];
  biquad(tailL, PRIME, hp[0], hp[1], hp[2], hp[3], hp[4], sL);
  biquad(tailR, PRIME, hp[0], hp[1], hp[2], hp[3], hp[4], sR);
  biquad(masterL, N, hp[0], hp[1], hp[2], hp[3], hp[4], sL);
  biquad(masterR, N, hp[0], hp[1], hp[2], hp[3], hp[4], sR);
  // gentle bus compression: soft-knee tanh, drive kept low so transients survive
  const DRIVE = 1.6;
  for (let i = 0; i < N; i++) {
    masterL[i] = Math.tanh(masterL[i] * DRIVE) / DRIVE;
    masterR[i] = Math.tanh(masterR[i] * DRIVE) / DRIVE;
  }
  // K-weighted loudness estimate: high-shelf + high-pass, then mean square.
  // Gain to about -16 LUFS integrated, then true-peak limit to -1.2 dBFS.
  let sum = 0;
  {
    const shelf = biquadCoeffs('lp', 1500, 0.707);   // rough K high-shelf tilt
    const khp = biquadCoeffs('hp', 60, 0.707);
    const aL = new Float32Array(N), aR = new Float32Array(N);
    aL.set(masterL); aR.set(masterR);
    const s1 = [0, 0, 0, 0], s2 = [0, 0, 0, 0];
    biquad(aL, N, shelf[0], shelf[1], shelf[2], shelf[3], shelf[4], s1);
    biquad(aR, N, shelf[0], shelf[1], shelf[2], shelf[3], shelf[4], s2);
    const s3 = [0, 0, 0, 0], s4 = [0, 0, 0, 0];
    biquad(aL, N, khp[0], khp[1], khp[2], khp[3], khp[4], s3);
    biquad(aR, N, khp[0], khp[1], khp[2], khp[3], khp[4], s4);
    for (let i = 0; i < N; i++) sum += aL[i] * aL[i] + aR[i] * aR[i];
  }
  const loud = Math.sqrt(sum / (N * 2));
  const target = Math.pow(10, -20.3 / 20);
  let gain = target / (loud + 1e-12);
  // true-peak estimate: 4x oversampled peak via simple interpolation
  let peak = 0;
  for (let i = 0; i < N; i++) {
    const l = masterL[i] * gain, r = masterR[i] * gain;
    const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
    if (i + 1 < N) {
      const l2 = masterL[i + 1] * gain, r2 = masterR[i + 1] * gain;
      const m = (l + l2) * 0.5, m2 = (r + r2) * 0.5;
      const am = m < 0 ? -m : m, am2 = m2 < 0 ? -m2 : m2;
      if (am > peak) peak = am;
      if (am2 > peak) peak = am2;
    }
  }
  const peakLimit = Math.pow(10, -1.2 / 20);
  if (peak > peakLimit) gain *= peakLimit / peak;
  for (let i = 0; i < N; i++) { masterL[i] *= gain; masterR[i] *= gain; }
  // fade-in over .4 s and fade-out over .5 s at the ends of the 45 s
  const FI = Math.floor(0.4 * SR), FO = Math.floor(0.5 * SR);
  for (let i = 0; i < FI; i++) { const g = i / FI; masterL[i] *= g; masterR[i] *= g; }
  for (let i = 0; i < FO; i++) { const g = 1 - i / FO; masterL[N - 1 - i] *= g; masterR[N - 1 - i] *= g; }

  console.log('\nMIX (final, after HP / compression / loudness / limit)');
  console.log(statsRow('mix', masterL, masterR));
  console.log(`overall RMS ${db(loud * gain).toFixed(2)} dBFS   peak ${db(peak * gain).toFixed(2)} dBFS`);

  // write 16-bit PCM WAV: last 0.25 s, whole loop, first 0.25 s
  const dataBytes = TOTAL * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  function writeSeg(start, count) {
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      const d1 = rnd() - rnd(), d2 = rnd() - rnd();   // TPDF dither
      let li = Math.round(masterL[idx] * 32767 + d1);
      let ri = Math.round(masterR[idx] * 32767 + d2);
      if (li > 32767) li = 32767; else if (li < -32768) li = -32768;
      if (ri > 32767) ri = 32767; else if (ri < -32768) ri = -32768;
      buf.writeInt16LE(li, off); buf.writeInt16LE(ri, off + 2); off += 4;
    }
  }
  writeSeg(N - TAIL, TAIL);
  writeSeg(0, N);
  writeSeg(0, TAIL);
  fs.writeFileSync(outPath, buf);
  console.log(`\nWrote ${outPath}  (${TOTAL} samples, ${(TOTAL / SR).toFixed(2)} s, ${(buf.length / 1048576).toFixed(2)} MB)`);
}

// =============================================================================
function main() {
  const outPath = process.argv[2];
  if (!outPath) { console.error('usage: node sound.mjs <out.wav>'); process.exit(1); }

  const masterL = new Float32Array(N), masterR = new Float32Array(N);
  const sendL = new Float32Array(N), sendR = new Float32Array(N);
  const layerL = new Float32Array(N), layerR = new Float32Array(N);

  const tight = makeFdn([11.3, 13.7, 17.1, 19.9, 23.3, 27.7, 31.1, 37.3], 0.45, 3500);
  const open = makeFdn([19.1, 23.3, 28.7, 33.7, 39.7, 46.3, 53.3, 61.7], 1.8, 2200);

  const layers = [
    ['wings', renderWings, 0.05],
    ['colony', renderColony, 0.30],
    ['feet', renderFeet, 0.10],
    ['outdoors', renderOutdoors, 0.25],
    ['birds', renderBirds, 0.35],
    ['insects', renderInsects, 0.20],
    ['sunflower', renderSunflower, 0.15],
    ['stream', renderStream, 0.30],
    ['home', renderHome, 0.20]
  ];

  console.log('layer      ' + Array.from({ length: 9 }, (_, w) => `${w * 5}-${w * 5 + 5}`.padStart(15)).join(''));
  console.log('           (RMS dBFS / peak dBFS per 5 s window)');
  for (const [name, fn, sg] of layers) {
    L = layerL; R = layerR;
    layerL.fill(0); layerR.fill(0);
    fn();
    if (LEVELS) console.log(statsRow(name, layerL, layerR));
    for (let i = 0; i < N; i++) {
      const l = layerL[i], r = layerR[i];
      masterL[i] += l; masterR[i] += r;
      sendL[i] += l * sg; sendR[i] += r * sg;
    }
  }

  // clear the reverb send of sub-150 Hz rumble
  const sendHp = biquadCoeffs('hp', 150, 0.707);
  const sLst = [0, 0, 0, 0], sRst = [0, 0, 0, 0];
  biquad(sendL, N, sendHp[0], sendHp[1], sendHp[2], sendHp[3], sendHp[4], sLst);
  biquad(sendR, N, sendHp[0], sendHp[1], sendHp[2], sendHp[3], sendHp[4], sRst);

  processReverb(tight, open, sendL, sendR, masterL, masterR);
  finalize(outPath, masterL, masterR);
}

main();
