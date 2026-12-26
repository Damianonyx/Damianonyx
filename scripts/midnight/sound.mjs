import fs from 'node:fs';

// ---------------------------------------------------------------------------
// Midnight Rain — 45 s circular stereo soundtrack, 48 kHz, 16-bit WAV.
// Everything is synthesised from a seeded PRNG; no recordings, no Math.random.
// ---------------------------------------------------------------------------

const SR = 48000, DUR = 45, N = SR * DUR, X = 2 * SR;
const TAIL = Math.round(0.25 * SR), TOTAL = N + 2 * TAIL;
const PI = Math.PI, TAU = 2 * PI;

// --- seeded PRNG (xorshift32) ------------------------------------------------
let _s = 0x2545F491 | 0;
function rnd() { _s ^= _s << 13; _s ^= _s >>> 17; _s ^= _s << 5; return (_s >>> 0) / 4294967296; }
function gauss() { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); }

const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
function smooth(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
const lerp = (a, b, t) => a + (b - a) * t;
const db = x => 20 * Math.log10(x + 1e-12);

// Measure stereo RMS over the given windows, then apply ONE gain to the whole
// layer (all N samples). Time-varying levels come only from a smooth envelope
// applied afterwards over the full length.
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
// scale a mono event so its panned stereo RMS hits targetDb (equal-power pan preserves energy)
function fitEvent(buf, len, targetDb) {
  let sum = 0;
  for (let i = 0; i < len; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / (2 * len));
  const g = Math.pow(10, targetDb / 20) / (rms + 1e-12);
  for (let i = 0; i < len; i++) buf[i] *= g;
}
// Periodic envelope: glides back to fn(0) over the last 1.6 s so the loop
// seam has no level step. fn(0) is captured once, at definition time.
const SEAM_A = 43.4, SEAM_B = 45.0;
function periodic(fn) {
  const e0 = fn(0);
  return t => t < SEAM_A ? fn(t) : lerp(fn(t), e0, smooth(SEAM_A, SEAM_B, t));
}
const rainEnv = periodic(t => lerp(1, 0.55, smooth(19, 25, t)));
const cityEnv = periodic(t => lerp(lerp(1, 1.5849, smooth(18, 25, t)), 1.9953, smooth(30, 39, t)));
const canalEnv = periodic(t => smooth(21, 25, t) * lerp(1, 0.7079, smooth(32, 35, t)));

// --- listener path (x, z) in metres -----------------------------------------
const POS = [
  [0, 0, 28], [10, 0, 14.6], [15, 1, 8], [19, 0.5, 3.9], [23, 0.2, -4],
  [26.6, 2.3, -9], [29, 3.1, -9], [32, 5.2, -5.4], [34, 7.2, -2.9],
  [38.6, 10.2, -2.9], [42.6, -5, -8.9], [45, -12, -9.7]
];
function posAt(t, out) {
  if (t <= POS[0][0]) { out[0] = POS[0][1]; out[1] = POS[0][2]; return; }
  const last = POS[POS.length - 1];
  if (t >= last[0]) { out[0] = last[1]; out[1] = last[2]; return; }
  for (let i = 0; i < POS.length - 1; i++) {
    const a = POS[i], b = POS[i + 1];
    if (t >= a[0] && t < b[0]) {
      const u = smooth(a[0], b[0], t);
      out[0] = lerp(a[1], b[1], u); out[1] = lerp(a[2], b[2], u); return;
    }
  }
}

// reverb crossfade: 0 = tight alley, 1 = open canal
const openW = new Float32Array(N);
{
  const p = [0, 0];
  posAt(0, p);
  const w0 = clamp((1 - p[1]) / 6, 0, 1);
  const w0s = w0 * w0 * (3 - 2 * w0);
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    posAt(t, p);
    const w = clamp((1 - p[1]) / 6, 0, 1);
    const ws = w * w * (3 - 2 * w);
    openW[i] = t < SEAM_A ? ws : lerp(ws, w0s, smooth(SEAM_A, SEAM_B, t));
  }
}

// --- biquad helpers ----------------------------------------------------------
function biquadCoeffs(type, fc, Q) {
  const w0 = TAU * fc / SR, cw = Math.cos(w0), sw = Math.sin(w0);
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

// --- shared scratch ----------------------------------------------------------
const scratchL = new Float32Array(N + X), scratchR = new Float32Array(N + X);
const evM = new Float32Array(10 * SR);          // mono event scratch
const xfCos = new Float32Array(X), xfSin = new Float32Array(X);
for (let i = 0; i < X; i++) { const th = (i / X) * PI / 2; xfCos[i] = Math.cos(th); xfSin[i] = Math.sin(th); }

let L, R;                                       // current layer buffers

// add mono event (evM[off..off+len)) to L/R with equal-power pan, wrapping at N
function addPanned(start, len, pan, gain, off = 0) {
  let s = start % N; if (s < 0) s += N;
  const gl = gain * Math.cos(pan * PI * 0.5);
  const gr = gain * Math.sin(pan * PI * 0.5);
  const first = len < N - s ? len : N - s;
  for (let i = 0; i < first; i++) { const v = evM[off + i]; L[s + i] += v * gl; R[s + i] += v * gr; }
  for (let i = first; i < len; i++) { const v = evM[off + i]; L[i - first] += v * gl; R[i - first] += v * gr; }
}

// circular band-limited noise bed: generate N+2 s, filter, equal-power crossfade tail into head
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
// add a circular noise bed with a time envelope and fixed pan
function addBed(hp, lp, Q, envFn, pan, gain) {
  envFn = periodic(envFn);   // every bed modulator is periodic: no seam step
  bandNoise(hp, lp, Q);
  const gl = gain * Math.cos(pan * PI * 0.5), gr = gain * Math.sin(pan * PI * 0.5);
  for (let i = 0; i < N; i += 256) {
    const e = envFn(i / SR), n = Math.min(256, N - i);
    const gll = gl * e, grr = gr * e;
    for (let j = 0; j < n; j++) { L[i + j] += scratchL[i + j] * gll; R[i + j] += scratchR[i + j] * grr; }
  }
}

// =============================================================================
// 1. RAIN BED
// =============================================================================
function renderRain() {
  // a) diffuse rain: pink-ish, 400 Hz–9 kHz, decorrelated L/R, slow level + tone
  const n = N + X;
  for (let i = 0; i < n; i++) { scratchL[i] = rnd() * 2 - 1; scratchR[i] = rnd() * 2 - 1; }
  const aTilt = 1 - Math.exp(-TAU * 2500 / SR);   // gentle pink tilt
  let tL = 0, tR = 0;
  for (let i = 0; i < n; i++) {
    tL += aTilt * (scratchL[i] - tL); scratchL[i] = tL;
    tR += aTilt * (scratchR[i] - tR); scratchR[i] = tR;
  }
  const hp = biquadCoeffs('hp', 400, 0.707); const sL = [0, 0, 0, 0], sR = [0, 0, 0, 0];
  biquad(scratchL, n, hp[0], hp[1], hp[2], hp[3], hp[4], sL);
  biquad(scratchR, n, hp[0], hp[1], hp[2], hp[3], hp[4], sR);
  // modulated low-pass 5–9 kHz, recomputed every 256 samples
  const fcMod = periodic(t => 7000 + 1800 * Math.sin(TAU * t / 6.7) + 900 * Math.sin(TAU * t / 4.3 + 1.2));
  let x1L = 0, x2L = 0, y1L = 0, y2L = 0, x1R = 0, x2R = 0, y1R = 0, y2R = 0;
  let b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 255) === 0) {
      const t = i / SR;
      const ow = i < N ? openW[i] : openW[N - 1];
      const fc = fcMod(t) - 1500 * ow;
      const c = biquadCoeffs('lp', fc, 0.707); b0 = c[0]; b1 = c[1]; b2 = c[2]; a1 = c[3]; a2 = c[4];
    }
    let x = scratchL[i]; let y = b0 * x + b1 * x1L + b2 * x2L - a1 * y1L - a2 * y2L;
    scratchL[i] = y; x2L = x1L; x1L = x; y2L = y1L; y1L = y;
    x = scratchR[i]; y = b0 * x + b1 * x1R + b2 * x2R - a1 * y1R - a2 * y2R;
    scratchR[i] = y; x2R = x1R; x1R = x; y2R = y1R; y1R = y;
  }
  for (let i = 0; i < X; i++) {
    const c = xfCos[i], s = xfSin[i];
    scratchL[i] = scratchL[N + i] * c + scratchL[i] * s;
    scratchR[i] = scratchR[N + i] * c + scratchR[i] * s;
  }
  const lvLf = periodic(t => 0.72 + 0.20 * Math.sin(TAU * t / 5.1 + 0.3) + 0.08 * Math.sin(TAU * t / 3.7 + 1.1));
  const lvRf = periodic(t => 0.72 + 0.20 * Math.sin(TAU * t / 6.3 + 2.0) + 0.08 * Math.sin(TAU * t / 4.1 + 0.5));
  for (let i = 0; i < N; i += 256) {
    const t = i / SR;
    const lvL = lvLf(t), lvR = lvRf(t);
    const nn = Math.min(256, N - i);
    for (let j = 0; j < nn; j++) { L[i + j] += scratchL[i + j] * lvL * 0.55; R[i + j] += scratchR[i + j] * lvR * 0.55; }
  }

  // b) granular drops: ~1100/s, log-normal levels, character follows the walk
  const alleyFn = periodic(t => 1 - smooth(18, 24, t));
  const canalFn = periodic(t => smooth(20, 26, t));
  let t = 0; const rate = 1100;
  while (t < DUR) {
    t += -Math.log(1 - rnd()) / rate;
    if (t >= DUR) break;
    const start = Math.floor(t * SR);
    const alley = alleyFn(t);
    const canal = canalFn(t);
    const r = rnd();
    const pPlip = 0.25 + 0.35 * canal;
    const pTin = 0.18 + 0.06 * alley;
    const pAw = 0.12 + 0.08 * alley;
    const pan = rnd();
    const amp = Math.min(3, Math.exp(gauss() * 0.65)) * 0.11;
    if (r < pPlip) {
      // water plip: damped sine, rising pitch 10–20 %, 8–25 ms
      const f0 = 900 + rnd() * 2100, rise = 0.10 + rnd() * 0.10, dur = 0.008 + rnd() * 0.017;
      const len = Math.max(8, Math.floor(dur * SR));
      let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
      for (let i = 0; i < len; i++) { const u = i / len; ph += w0 * (1 + rise * u); evM[i] = Math.sin(ph) * Math.exp(-3 * u); }
      addPanned(start, len, pan, amp);
    } else if (r < pPlip + pTin) {
      // metal / shutter: 2–3 inharmonic modes, 12–30 ms, rotator voices
      const dur = 0.012 + rnd() * 0.018; const len = Math.floor(dur * SR);
      const f0 = 700 + rnd() * 900; const M = rnd() < 0.3 ? 3 : 2;
      const fA = f0 * (1 + rnd() * 0.15), fB = f0 * (1.37 + rnd() * 0.15), fC = f0 * (1.74 + rnd() * 0.15);
      const mA = 0.6 + rnd() * 0.4, mB = (0.6 + rnd() * 0.4) * 0.5, mC = (0.6 + rnd() * 0.4) * 0.33;
      const dA = Math.exp(-1 / ((0.006 + rnd() * 0.015) * SR));
      const dB = Math.exp(-1 / ((0.006 + rnd() * 0.015) * SR));
      const dC = Math.exp(-1 / ((0.006 + rnd() * 0.015) * SR));
      const wA = TAU * fA / SR, cA = Math.cos(wA), sA = Math.sin(wA);
      const wB = TAU * fB / SR, cB = Math.cos(wB), sB = Math.sin(wB);
      const wC = TAU * fC / SR, cC = Math.cos(wC), sC = Math.sin(wC);
      let x0 = 1, y0 = 0, x1 = 1, y1 = 0, x2 = 1, y2 = 0, e0 = 1, e1 = 1, e2 = 1;
      if (M === 2) {
        for (let i = 0; i < len; i++) {
          let nx = x0 * cA - y0 * sA; y0 = x0 * sA + y0 * cA; x0 = nx;
          let v = x0 * mA * e0; e0 *= dA;
          nx = x1 * cB - y1 * sB; y1 = x1 * sB + y1 * cB; x1 = nx;
          v += x1 * mB * e1; e1 *= dB;
          evM[i] = v;
        }
      } else {
        for (let i = 0; i < len; i++) {
          let nx = x0 * cA - y0 * sA; y0 = x0 * sA + y0 * cA; x0 = nx;
          let v = x0 * mA * e0; e0 *= dA;
          nx = x1 * cB - y1 * sB; y1 = x1 * sB + y1 * cB; x1 = nx;
          v += x1 * mB * e1; e1 *= dB;
          nx = x2 * cC - y2 * sC; y2 = x2 * sC + y2 * cC; x2 = nx;
          v += x2 * mC * e2; e2 *= dC;
          evM[i] = v;
        }
      }
      addPanned(start, len, pan, amp * 0.8);
    } else if (r < pPlip + pTin + pAw) {
      // cloth awning: dull thud 200–600 Hz
      const f0 = 200 + rnd() * 400, dur = 0.015 + rnd() * 0.020; const len = Math.floor(dur * SR);
      let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
      for (let i = 0; i < len; i++) { const u = i / len; ph += w0; evM[i] = Math.sin(ph) * Math.exp(-4 * u); }
      addPanned(start, len, pan, amp * 0.7);
    } else {
      // dry asphalt tick: 1–6 ms noise burst
      const dur = 0.001 + rnd() * 0.005; const len = Math.max(4, Math.floor(dur * SR));
      for (let i = 0; i < len; i++) { const u = i / len; evM[i] = (rnd() * 2 - 1) * Math.exp(-5 * u); }
      addPanned(start, len, pan, amp * 0.6);
    }
  }
  // level: -19 dBFS in the alley, easing to -23 in the open
  normalizeWindows([[0, 18]], -19);
  for (let i = 0; i < N; i++) { const g = rainEnv(i / SR); L[i] *= g; R[i] *= g; }
}

// =============================================================================
// 2. EAVE DRIPS
// =============================================================================
function renderDrips() {
  let t = 0; const rate = 3.0;
  while (t < 20) {
    t += -Math.log(1 - rnd()) / rate;
    if (t >= 20) break;
    const start = Math.floor(t * SR);
    const f0 = 500 + rnd() * 1100, rise = 0.05 + rnd() * 0.10, dur = 0.03 + rnd() * 0.05;
    const len = Math.floor(dur * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
    for (let i = 0; i < len; i++) { const u = i / len; ph += w0 * (1 + rise * u); evM[i] = Math.sin(ph) * Math.exp(-2.5 * u); }
    for (let i = 0; i < Math.min(20, len); i++) evM[i] += (rnd() * 2 - 1) * 0.3 * Math.exp(-i / 5);
    const pan = rnd() < 0.5 ? 0.08 + rnd() * 0.22 : 0.70 + rnd() * 0.22;
    addPanned(start, len, pan, 0.22 * Math.exp(gauss() * 0.35));
  }
}

// =============================================================================
// 3. GUTTER TRICKLE (left, low, very quiet)
// =============================================================================
function renderGutter() {
  let t = 0; const rate = 180;
  while (t < 22) {
    t += -Math.log(1 - rnd()) / rate;
    if (t >= 22) break;
    const start = Math.floor(t * SR);
    const f0 = 400 + rnd() * 2100, dur = 0.005 + rnd() * 0.015; const len = Math.floor(dur * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR; const rise = (rnd() - 0.5) * 0.4;
    for (let i = 0; i < len; i++) { const u = i / len; ph += w0 * (1 + rise * u); evM[i] = Math.sin(ph) * Math.exp(-3 * u); }
    addPanned(start, len, 0.05 + rnd() * 0.15, 0.018 * Math.exp(gauss() * 0.5));
  }
}

// =============================================================================
// 4. DISTANT CITY
// =============================================================================
function renderCity() {
  // brown rumble below 160 Hz, slow swells, grows as the camera rises
  addBed(20, 160, 0.7,
    t => (0.8 + 0.2 * Math.sin(TAU * t / 7.3) + 0.1 * Math.sin(TAU * t / 11.1)) * (1 + 0.5 * smooth(38, 45, t)),
    0.5, 0.05);

  // slow, soft distant-traffic wash: 150–700 Hz, audible on small speakers
  addBed(150, 700, 0.7,
    t => 0.6 + 0.4 * Math.sin(TAU * t / 8.3) + 0.2 * Math.sin(TAU * t / 13.7),
    0.5, 0.03);

  // far traffic hiss on wet road, every ~9–14 s, slow stereo pan
  for (const tt of [2.5, 12, 22, 33, 41]) {
    const dur = 4 + rnd() * 2; const len = Math.floor(dur * SR);
    for (let i = 0; i < len; i++) evM[i] = rnd() * 2 - 1;
    const bp = biquadCoeffs('bp', 1000, 0.7); const st = [0, 0, 0, 0];
    biquad(evM, len, bp[0], bp[1], bp[2], bp[3], bp[4], st);
    const start = Math.floor(tt * SR);
    const dir = rnd() < 0.5 ? 1 : -1, phase = rnd() * TAU;
    const chunk = Math.floor(0.05 * SR);
    for (let off = 0; off < len; off += chunk) {
      const nn = Math.min(chunk, len - off);
      const u = off / len;
      const env = Math.sin(PI * u);
      const pan = clamp(0.5 + dir * 0.45 * Math.sin(TAU * u * 0.5 + phase), 0, 1);
      addPanned(start + off, nn, pan, env * 0.14, off);
    }
  }

  // far train crossing once at ~36 s: rhythmic low clacks through a heavy low-pass
  {
    const tt = 36, len = 5 * SR, start = Math.floor(tt * SR);
    const period = 0.22;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const ph = (t % period) / period;
      const clack = Math.exp(-ph * 8) * Math.sin(TAU * 90 * t);
      evM[i] = clack * 0.6 + (rnd() * 2 - 1) * 0.3;
    }
    const lp = biquadCoeffs('lp', 250, 0.707); const st = [0, 0, 0, 0];
    biquad(evM, len, lp[0], lp[1], lp[2], lp[3], lp[4], st);
    for (let i = 0; i < len; i++) evM[i] *= Math.sin(PI * i / len);
    addPanned(start, len, 0.5, 0.05);
  }

  // level: -29 dBFS in the alley, rising to -25 over the canal, -23 in the last 6 s
  normalizeWindows([[0, 18]], -29);
  for (let i = 0; i < N; i++) { const g = cityEnv(i / SR); L[i] *= g; R[i] *= g; }
}

// =============================================================================
// 5. NEON / TRANSFORMERS
// =============================================================================
function humEvent(t0, t1, f0, pan, amp) {
  const start = Math.floor(t0 * SR), len = Math.floor((t1 - t0) * SR);
  const H = 12;
  const x = new Float32Array(H), y = new Float32Array(H), c = new Float32Array(H), s = new Float32Array(H), a = new Float32Array(H);
  for (let k = 1; k <= H; k++) { const w = TAU * f0 * k / SR; c[k - 1] = Math.cos(w); s[k - 1] = Math.sin(w); a[k - 1] = 1 / k; x[k - 1] = 1; }
  for (let i = 0; i < len; i++) {
    let v = 0;
    for (let k = 0; k < H; k++) { const nx = x[k] * c[k] - y[k] * s[k]; y[k] = x[k] * s[k] + y[k] * c[k]; x[k] = nx; v += x[k] * a[k]; }
    if (rnd() < 0.002) v += (rnd() * 2 - 1) * 0.5;   // light crackle
    evM[i] = v;
  }
  for (let i = 0; i < len; i++) { const u = i / len; evM[i] *= smooth(0, 0.3, u) * (1 - smooth(0.7, 1, u)); }
  fitEvent(evM, len, -33);
  addPanned(start, len, pan, 1);
}
function compressorEvent(t0, t1, pan, amp) {
  const start = Math.floor(t0 * SR), len = Math.floor((t1 - t0) * SR);
  let x1 = 1, y1 = 0, x2 = 1, y2 = 0;
  const w1 = TAU * 98 / SR, c1 = Math.cos(w1), s1 = Math.sin(w1);
  const w2 = TAU * 147 / SR, c2 = Math.cos(w2), s2 = Math.sin(w2);
  for (let i = 0; i < len; i++) {
    let nx = x1 * c1 - y1 * s1; y1 = x1 * s1 + y1 * c1; x1 = nx;
    let v = x1 * 0.6;
    nx = x2 * c2 - y2 * s2; y2 = x2 * s2 + y2 * c2; x2 = nx;
    v += x2 * 0.4;
    evM[i] = v;
  }
  for (let i = 0; i < len; i++) { const u = i / len; evM[i] *= smooth(0, 0.2, u) * (1 - smooth(0.8, 1, u)); }
  fitEvent(evM, len, -32);
  addPanned(start, len, pan, 1);
}
function buzzEvent(t0, t1, pan, amp) {
  const start = Math.floor(t0 * SR), len = Math.floor((t1 - t0) * SR);
  let x = 1, y = 0; const w = TAU * 120 / SR, c = Math.cos(w), s = Math.sin(w);
  let stutter = 1;
  for (let i = 0; i < len; i++) {
    const nx = x * c - y * s; y = x * s + y * c; x = nx;
    if (i % 800 === 0) stutter = rnd() < 0.6 ? 1 : 0.05;   // dying-light stutter
    let v = x * stutter;
    if (rnd() < 0.001) v += (rnd() * 2 - 1) * 0.8;          // electric ticks
    evM[i] = v;
  }
  const bp = biquadCoeffs('bp', 1200, 0.7); const st = [0, 0, 0, 0];
  biquad(evM, len, bp[0], bp[1], bp[2], bp[3], bp[4], st);
  fitEvent(evM, len, -34);
  addPanned(start, len, pan, 1);
}
function renderNeon() {
  humEvent(4, 9, 100, 0.22, 0.06);        // neon hum, left side
  compressorEvent(18, 20.5, 0.8, 0.04);   // vending-machine compressor, right
  buzzEvent(34.1, 36.6, 0.65, 0.05);      // dying street light
}

// =============================================================================
// 6. RAMEN SHOP (right, 9–19 s, peak 14–17 s)
// =============================================================================
function renderRamen() {
  const env = t => smooth(9, 12, t) * (1 - smooth(17, 19, t));
  // boiling water: dense low bubbles
  let t = 9; const rate = 80;
  while (t < 19) {
    t += -Math.log(1 - rnd()) / rate;
    if (t >= 19) break;
    const e = env(t); if (e < 0.01) continue;
    const start = Math.floor(t * SR);
    const f0 = 150 + rnd() * 550, rise = 0.1 + rnd() * 0.2, dur = 0.01 + rnd() * 0.03; const len = Math.floor(dur * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
    for (let i = 0; i < len; i++) { const u = i / len; ph += w0 * (1 + rise * u); evM[i] = Math.sin(ph) * Math.exp(-3 * u); }
    addPanned(start, len, 0.75 + rnd() * 0.2, 0.05 * e * Math.exp(gauss() * 0.4));
  }
  // gas flame hiss
  addBed(2000, 8000, 0.7, t => env(t), 0.85, 0.02);
  // ceramic clinks
  for (const tt of [11.5, 16.2]) {
    const start = Math.floor(tt * SR), len = Math.floor(0.15 * SR);
    const f0 = 2500 + rnd() * 2000;
    let x = 1, y = 0; const w = TAU * f0 / SR, c = Math.cos(w), s = Math.sin(w);
    for (let i = 0; i < len; i++) { const nx = x * c - y * s; y = x * s + y * c; x = nx; evM[i] = x * Math.exp(-i / (0.03 * SR)); }
    addPanned(start, len, 0.8, 0.06);
  }
  // faint muffled radio: pentatonic koto-like plucks behind a 300–2500 Hz band
  const notes = [293.66, 349.23, 392, 440, 523.25, 587.33];
  const times = [10.2, 11.8, 13.5, 15.1, 16.8, 17.9];
  for (const tt of times) {
    const f = notes[Math.floor(rnd() * notes.length)];
    const start = Math.floor(tt * SR), len = Math.floor(0.8 * SR);
    for (let i = 0; i < len; i++) {
      const t = i / SR; let v = 0;
      for (let h = 1; h <= 4; h++) v += Math.sin(TAU * f * h * t) * Math.exp(-t * (2 + h * 2)) / h;
      evM[i] = v * Math.exp(-t * 4);
    }
    const bp = biquadCoeffs('bp', 1200, 0.6); const st = [0, 0, 0, 0];
    biquad(evM, len, bp[0], bp[1], bp[2], bp[3], bp[4], st);
    for (let i = 0; i < len; i++) evM[i] += (rnd() * 2 - 1) * 0.02 * Math.exp(-i / (0.1 * SR));
    addPanned(start, len, 0.8, 0.036);
  }
  // level: -27 dBFS, pot bubbling clearly on the right
  normalizeWindows([[10, 20]], -27);
}

// =============================================================================
// 7. FOOTSTEPS
// =============================================================================
function renderFootsteps() {
  for (const [a, b] of [[0.6, 19], [32, 39]]) {
    let t = a, side = 0;
    while (t < b) {
      t += (1 / 1.65) * (0.92 + rnd() * 0.16);
      if (t >= b) break;
      const start = Math.floor(t * SR);
      const pan = side ? 0.58 : 0.42; side ^= 1;
      // wet squelch: filtered noise 60–90 ms
      const slen = Math.floor((0.06 + rnd() * 0.03) * SR);
      for (let i = 0; i < slen; i++) { const u = i / slen; evM[i] = (rnd() * 2 - 1) * Math.exp(-3 * u); }
      const bp = biquadCoeffs('bp', 1800, 0.6); const st = [0, 0, 0, 0];
      biquad(evM, slen, bp[0], bp[1], bp[2], bp[3], bp[4], st);
      // heel thump: low dull sine
      const tlen = Math.floor(0.08 * SR);
      let ph = rnd() * TAU; const w0 = TAU * (60 + rnd() * 60) / SR;
      for (let i = 0; i < tlen; i++) { const u = i / tlen; ph += w0; evM[i] += Math.sin(ph) * Math.exp(-5 * u) * 0.8; }
      addPanned(start, Math.max(slen, tlen), pan, 0.09 * Math.exp(gauss() * 0.2));
    }
  }
  // level: footsteps -36 dBFS (one gain over the whole layer)
  normalizeWindows([[0.6, 19], [32, 39]], -36);
  // hollow wooden knocks on the bridge, 22.5–25 s. Rendered into their own
  // buffers so their -32 dBFS fit does not rescale the footsteps above.
  const kL = new Float32Array(N), kR = new Float32Array(N);
  const saveL = L, saveR = R;
  L = kL; R = kR;
  let t = 22.5, side = 0;
  while (t < 25) {
    t += (1 / 1.65) * (0.9 + rnd() * 0.2);
    if (t >= 25) break;
    const start = Math.floor(t * SR);
    const f0 = 120 + rnd() * 130, len = Math.floor(0.12 * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
    for (let i = 0; i < len; i++) {
      const u = i / len; ph += w0;
      evM[i] = Math.sin(ph) * Math.exp(-4 * u) + 0.3 * Math.sin(ph * 2.7) * Math.exp(-6 * u);
    }
    addPanned(start, len, side ? 0.55 : 0.45, 0.07); side ^= 1;
  }
  L = saveL; R = saveR;
  normalizeWindows([[22.5, 25]], -32, kL, kR);
  for (let i = 0; i < N; i++) { L[i] += kL[i]; R[i] += kR[i]; }
}

// =============================================================================
// 8. CANAL
// =============================================================================
function renderCanal() {
  // flat after the 21-25 s fade-in, so the -3 dB canalEnv step lands at
  // -26 dBFS after 35 s (the old 28 s bump also attenuated the tail)
  const env = t => smooth(21, 25, t);
  // water lapping against stone: slow AM band noise 200–900 Hz
  addBed(200, 900, 0.7,
    t => env(t) * (0.6 + 0.4 * Math.sin(TAU * t / 2.7) + 0.2 * Math.sin(TAU * t / 4.3)),
    0.5, 0.06);
  // rain on open water: hissy
  addBed(3000, 9000, 0.7, t => env(t), 0.5, 0.02);
  // dense soft plips on the water
  let t = 21; const rate = 600;
  while (t < DUR) {
    t += -Math.log(1 - rnd()) / rate;
    if (t >= DUR) break;
    const e = env(t); if (e < 0.02) continue;
    const start = Math.floor(t * SR);
    const f0 = 1000 + rnd() * 3000, dur = 0.005 + rnd() * 0.010; const len = Math.floor(dur * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
    for (let i = 0; i < len; i++) { const u = i / len; ph += w0; evM[i] = Math.sin(ph) * Math.exp(-4 * u); }
    addPanned(start, len, rnd(), 0.05 * e * Math.exp(gauss() * 0.5));
  }
  // individual soft gurgles: short damped sines, rising pitch, 250–900 Hz, 6–10/s
  let tg = 21; const rateG = 8;
  while (tg < DUR) {
    tg += -Math.log(1 - rnd()) / rateG;
    if (tg >= DUR) break;
    const e = env(tg); if (e < 0.02) continue;
    const start = Math.floor(tg * SR);
    const f0 = 250 + rnd() * 650, rise = 0.1 + rnd() * 0.25, dur = 0.04 + rnd() * 0.08;
    const len = Math.floor(dur * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
    for (let i = 0; i < len; i++) { const u = i / len; ph += w0 * (1 + rise * u); evM[i] = Math.sin(ph) * Math.exp(-3 * u); }
    addPanned(start, len, rnd(), 0.05 * e * Math.exp(gauss() * 0.4));
  }
  // a few larger single drops with a small resonance, every 1–2 s
  let td = 21; const rateD = 0.7;
  while (td < DUR) {
    td += -Math.log(1 - rnd()) / rateD;
    if (td >= DUR) break;
    const e = env(td); if (e < 0.02) continue;
    const start = Math.floor(td * SR);
    const f0 = 350 + rnd() * 450, rise = 0.05 + rnd() * 0.15, dur = 0.25 + rnd() * 0.35;
    const len = Math.floor(dur * SR);
    let ph = rnd() * TAU; const w0 = TAU * f0 / SR;
    const f1 = f0 * (2.4 + rnd() * 0.6), w1 = TAU * f1 / SR;
    let ph1 = rnd() * TAU;
    for (let i = 0; i < len; i++) {
      const u = i / len; ph += w0 * (1 + rise * u); ph1 += w1;
      evM[i] = Math.sin(ph) * Math.exp(-4 * u) + 0.4 * Math.sin(ph1) * Math.exp(-7 * u);
    }
    addPanned(start, len, rnd(), 0.09 * e * Math.exp(gauss() * 0.3));
  }
  // two gentle koi swirls: low bubble sweep 180→420 Hz + small splash
  for (const tt of [26.8, 29.0]) {
    const start = Math.floor(tt * SR), len = Math.floor(0.6 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len; const f = 180 + 240 * u; ph += TAU * f / SR;
      const e = Math.sin(PI * u) * Math.exp(-2 * u);
      evM[i] = Math.sin(ph) * e * 0.7 + (rnd() * 2 - 1) * 0.1 * Math.exp(-u * 5);
    }
    addPanned(start, len, 0.5, 0.15);
  }
  // level: -23 dBFS from 25–32 s, -26 dBFS from 32–45 s
  normalizeWindows([[25, 32]], -23);
  for (let i = 0; i < N; i++) { const g = canalEnv(i / SR); L[i] *= g; R[i] *= g; }
}

// =============================================================================
// 9. MYSTERY
// =============================================================================
function renderMystery() {
  // almost subliminal drone A1 E2 B2, slow beating, swells 24→44 s
  const freqs = [55, 82.41, 123.47];
  const rot = [];
  for (const f of freqs) for (const d of [-0.15, 0.15]) {
    const w = TAU * (f + d) / SR; rot.push({ x: 1, y: 0, c: Math.cos(w), s: Math.sin(w) });
  }
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const env = smooth(24, 44, t) * (1 - smooth(44, 45, t));
    if (env < 0.0001) continue;
    let v = 0;
    for (let k = 0; k < rot.length; k++) { const r = rot[k]; const nx = r.x * r.c - r.y * r.s; r.y = r.x * r.s + r.y * r.c; r.x = nx; v += r.x; }
    v *= 0.019 * env;
    L[i] += v; R[i] += v * 0.98;
  }
  // temple bell, once, very far, at 40.6 s: inharmonic partials of 110 Hz, 9 s decay
  {
    const start = Math.floor(40.6 * SR), len = 9 * SR;
    const partials = [1, 2.02, 2.76, 3.9], amps = [1, 0.6, 0.4, 0.25], decays = [0.35, 0.5, 0.7, 0.9];
    for (let i = 0; i < len; i++) {
      const t = i / SR; let v = 0;
      for (let k = 0; k < 4; k++) v += Math.sin(TAU * 110 * partials[k] * t) * amps[k] * Math.exp(-t * decays[k]);
      evM[i] = v;
    }
    addPanned(start, len, 0.5, 0.06);
  }
  // small glass furin at 12.4 s and 16.1 s, right side
  for (const tt of [12.4, 16.1]) {
    const start = Math.floor(tt * SR), len = Math.floor(1.2 * SR);
    const f0 = 1800 + rnd() * 600;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      evM[i] = Math.sin(TAU * f0 * t) * Math.exp(-t * 3)
        + 0.5 * Math.sin(TAU * f0 * 2.76 * t) * Math.exp(-t * 4)
        + 0.3 * Math.sin(TAU * f0 * 5.4 * t) * Math.exp(-t * 6);
    }
    addPanned(start, len, 0.85, 0.032);
  }
}

// =============================================================================
// STEREO REVERB — 8-line feedback delay network with damping, two settings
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
  // tight: read damped outputs, Householder mix, write back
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
  // open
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
function processReverb(tight, open, sendL, sendR, masterL, masterR) {
  const primeLen = 4 * SR;                 // prime with the loop tail so reverb wraps
  for (let j = 0; j < primeLen; j++) {
    fdnStepBoth(tight, open, sendL[N - primeLen + j], sendR[N - primeLen + j]);
  }
  const revGain = 0.7;
  for (let i = 0; i < N; i++) {
    fdnStepBoth(tight, open, sendL[i], sendR[i]);
    const w = openW[i], iw = 1 - w;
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
  // gentle bus saturation; drive raised so the louder -19.5 dBFS target fits under -2.5 dBFS
  const DRIVE = 2.5;
  for (let i = 0; i < N; i++) {
    masterL[i] = Math.tanh(masterL[i] * DRIVE) / DRIVE;
    masterR[i] = Math.tanh(masterR[i] * DRIVE) / DRIVE;
  }
  // loudness: RMS ≈ -19.5 dBFS, peaks under -2.5 dBFS
  let sum = 0, peak = 0;
  for (let i = 0; i < N; i++) {
    const l = masterL[i], r = masterR[i];
    sum += l * l + r * r;
    const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  const rms = Math.sqrt(sum / (N * 2));
  const target = Math.pow(10, -19.5 / 20);
  let gain = target / (rms + 1e-12);
  const peakLimit = Math.pow(10, -2.5 / 20);
  if (peak * gain > peakLimit) gain = peakLimit / peak;
  for (let i = 0; i < N; i++) { masterL[i] *= gain; masterR[i] *= gain; }

  console.log('\nMIX (final, after HP / saturation / gain)');
  console.log(statsRow('mix', masterL, masterR));
  console.log(`overall RMS ${db(rms * gain).toFixed(2)} dBFS   peak ${db(peak * gain).toFixed(2)} dBFS`);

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

  const tight = makeFdn([11.3, 13.7, 17.1, 19.9, 23.3, 27.7, 31.1, 37.3], 0.5, 3500);
  const open = makeFdn([19.1, 23.3, 28.7, 33.7, 39.7, 46.3, 53.3, 61.7], 1.8, 2200);

  const layers = [
    ['rain', renderRain, 0.12],
    ['drips', renderDrips, 0.35],
    ['gutter', renderGutter, 0.10],
    ['city', renderCity, 0.50],
    ['neon', renderNeon, 0.15],
    ['ramen', renderRamen, 0.20],
    ['steps', renderFootsteps, 0.08],
    ['canal', renderCanal, 0.25],
    ['mystery', renderMystery, 0.30]
  ];

  console.log('layer      ' + Array.from({ length: 9 }, (_, w) => `${w * 5}-${w * 5 + 5}`.padStart(15)).join(''));
  console.log('           (RMS dBFS / peak dBFS per 5 s window)');
  for (const [name, fn, sg] of layers) {
    L = layerL; R = layerR;
    layerL.fill(0); layerR.fill(0);
    fn();
    console.log(statsRow(name, layerL, layerR));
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
