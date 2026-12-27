#!/usr/bin/env node
/* =============================================================================
   scripts/sound/score.mjs
   "NEON NEEDLE" — 45.0 s premium nu-disco / french-touch / future-funk
   Fully synthesised in plain Node.js. Zero dependencies. Deterministic.
   Output: 48 kHz / stereo / 16-bit PCM WAV.
   Usage: node scripts/sound/score.mjs out.wav
   ========================================================================== */
import fs from 'node:fs';

/* ============================ 0. CONSTANTS ================================ */
const SR = 48000;
const DUR = 45.0;
const N = Math.round(SR * DUR);
const TAU = Math.PI * 2;
const BEAT = 0.5, BAR = 2.0, S16 = 0.125;
const SWING = 0.01;                                   // 54% swing on off-16ths
const s16  = n => n * S16;
const s16w = n => n * S16 + ((n & 1) ? SWING : 0);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, k) => a + (b - a) * k;
const dbv = x => Math.pow(10, x / 20);
const st = (f, s) => f * Math.pow(2, s / 12);

/* ------------------------------ seeded noise ------------------------------ */
let _seed = 0x51ed2701 | 0;
function rnd() {
  _seed = (_seed + 0x6D2B79F5) | 0;
  let t = Math.imul(_seed ^ (_seed >>> 15), 1 | _seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rn = () => rnd() * 2 - 1;

/* --------------------------------- notes --------------------------------- */
const SEMI = { C:0,'C#':1,Db:1,D:2,'D#':3,Eb:3,E:4,F:5,'F#':6,Gb:6,G:7,'G#':8,Ab:8,A:9,'A#':10,Bb:10,B:11 };
function note(name) {
  if (typeof name === 'number') return name;                 // already a frequency
  const m = /^([A-G])([#b]?)(-?\d+)$/.exec(name);
  if (!m) throw new Error('bad note: ' + name);
  return 440 * Math.pow(2, (SEMI[m[1] + m[2]] + (parseInt(m[3], 10) + 1) * 12 - 69) / 12);
}

/* -------- band-limited wavetables (harmonic-sum = polyBLEP-equivalent) ----- */
const TSIZE = 2048;
const NH = [1, 2, 3, 6, 12, 24, 48, 96, 192, 384];
const _tab = new Map();
function table(type, nh) {
  const key = type + nh;
  let t = _tab.get(key);
  if (t) return t;
  t = new Float32Array(TSIZE + 1);
  for (let i = 0; i < TSIZE; i++) {
    const ph = TAU * i / TSIZE;
    let s = 0;
    if (type === 'saw') { for (let h = 1; h <= nh; h++) s += Math.sin(ph * h) / h; s *= 2 / Math.PI; }
    else if (type === 'square') { for (let h = 1; h <= nh; h += 2) s += Math.sin(ph * h) / h; s *= 4 / Math.PI; }
    else if (type === 'tri') { let g = 1; for (let h = 1; h <= nh; h += 2) { s += g * Math.sin(ph * h) / (h * h); g = -g; } s *= 8 / (Math.PI * Math.PI); }
    else s = Math.sin(ph);
    t[i] = s;
  }
  t[TSIZE] = t[0];
  _tab.set(key, t);
  return t;
}
function tbl(type, f) {
  const mh = 17000 / Math.max(f, 1);
  let nh = 1;
  for (let i = 0; i < NH.length; i++) { if (NH[i] <= mh) nh = NH[i]; else break; }
  return table(type, nh);
}
function blep(ph, inc) {                              // polyBLEP discontinuity
  if (ph < inc) { const x = ph / inc; return 2 * x - x * x - 1; }
  if (ph > 1 - inc) { const x = (ph - 1) / inc; return x * x + 2 * x + 1; }
  return 0;
}

/* --------------------------------- biquad -------------------------------- */
class BQ {
  constructor() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0; }
  tune(type, f, q, gainDb) {
    f = clamp(f, 10, SR * 0.45);
    const w = TAU * f / SR, cw = Math.cos(w), sw = Math.sin(w);
    const A = Math.pow(10, (gainDb || 0) / 40);
    const al = sw / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'low') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === 'high') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === 'highshelf') {
      const aa = sw / 2 * Math.sqrt(2), sq = 2 * Math.sqrt(A) * aa;
      b0 = A * ((A + 1) + (A - 1) * cw + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - sq);
      a0 = (A + 1) - (A - 1) * cw + sq; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - sq;
    } else { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  set(type, f, q, g) { this.tune(type, f, q, g); this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/* ============================== 1. MIX BUSES ============================== */
const B = {
  dL: new Float32Array(N), dR: new Float32Array(N),   // drums
  bas: new Float32Array(N),                            // bass (mono)
  mL: new Float32Array(N), mR: new Float32Array(N),   // music
  fL: new Float32Array(N), fR: new Float32Array(N),   // fx
  pL: new Float32Array(N), pR: new Float32Array(N),   // pads (chorus)
  rev: new Float32Array(N),                            // reverb send (mono)
  dly: new Float32Array(N)                             // delay send (mono)
};
const duck = new Float32Array(N).fill(1);              // kick sidechain
const kickTimes = [];
// The sections run twice: first for the drums (which fill kickTimes for the sidechain),
// then renderTonal() plays every pitched part once, against the finished duck curve.
let TONAL = false;

/* ============================== 2. SCRATCH ================================ */
const MAXLEN = Math.ceil(SR * 8);
const SL = new Float32Array(MAXLEN);
const SRr = new Float32Array(MAXLEN);
function clearS(len) { SL.fill(0, 0, len); SRr.fill(0, 0, len); }
function addScratch(t0, len, gain, pan, OL, OR, duckAmt) {
  let s = Math.round(t0 * SR);
  if (s >= N) return;
  if (s + len > N) len = N - s;
  if (len <= 0) return;
  const gl = gain * (1 - Math.max(0, pan));
  const gr = gain * (1 + Math.min(0, pan));
  const mono = (OL === OR);
  if (duckAmt > 0) {
    const da = duckAmt;
    for (let i = 0; i < len; i++) {
      const j = s + i;
      const d = 1 - da * (1 - duck[j]);
      if (mono) OL[j] += (SL[i] + SRr[i]) * 0.5 * gl * d;
      else { OL[j] += SL[i] * gl * d; OR[j] += SRr[i] * gr * d; }
    }
  } else {
    for (let i = 0; i < len; i++) {
      const j = s + i;
      if (mono) OL[j] += (SL[i] + SRr[i]) * 0.5 * gl;
      else { OL[j] += SL[i] * gl; OR[j] += SRr[i] * gr; }
    }
  }
}
const addDrums = (t, l, g, p) => addScratch(t, l, g, p, B.dL, B.dR, 0);
const addBass  = (t, l, g)    => addScratch(t, l, g, 0, B.bas, B.bas, 1);
const addMusic = (t, l, g, p, d) => addScratch(t, l, g, p, B.mL, B.mR, d || 0);
const addFx    = (t, l, g, p) => addScratch(t, l, g, p, B.fL, B.fR, 0);
const addPad   = (t, l, g, p) => addScratch(t, l, g, p, B.pL, B.pR, 1);
const addRev   = (t, l, g)    => addScratch(t, l, g, 0, B.rev, B.rev, 0);
const addDly   = (t, l, g)    => addScratch(t, l, g, 0, B.dly, B.dly, 0);

/* ============================ 3. DRUM SYNTH =============================== */
function kick(t, g = 1, pan = 0, lp = 20000) {
  const len = Math.round(0.30 * SR);
  clearS(len);
  let ph = 0, lps = 0;
  const cl = Math.round(0.004 * SR);
  const a = 1 - Math.exp(-TAU * Math.min(lp, 20000) / SR);
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const f = 48 + 112 * Math.exp(-tt / 0.013);       // 160 -> 48 Hz sweep
    ph += f / SR; if (ph >= 1) ph -= 1;
    let v = Math.sin(TAU * ph) * Math.min(1, tt / 0.0012) * Math.exp(-tt / 0.085);
    if (i < cl) v += 0.45 * (1 - i / cl) * rn();       // click
    v = Math.tanh(v * 1.7) * 0.85;                     // saturation
    if (lp < 20000) { lps += (v - lps) * a; v = lps; }
    SL[i] = v; SRr[i] = v;
  }
  addDrums(t, len, g, pan);
  kickTimes.push(t);
}
function snare(t, g = 1, pan = 0) {
  const len = Math.round(0.18 * SR);
  clearS(len);
  const bp = new BQ(); bp.set('band', 1850, 0.8);
  const hp = new BQ(); hp.set('high', 800, 0.7);
  let body = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let v = hp.process(bp.process(rn())) * Math.min(1, tt / 0.001) * Math.exp(-tt / 0.055);
    body += 190 / SR; if (body >= 1) body -= 1;
    v += Math.sin(TAU * body) * Math.exp(-tt / 0.022) * 0.4;
    SL[i] = Math.tanh(v * 1.3) * 0.8; SRr[i] = SL[i];
  }
  addDrums(t, len, g, pan);
}
function clap(t, g = 1, pan = 0) {
  const len = Math.round(0.32 * SR);
  clearS(len);
  const bp = new BQ(); bp.set('band', 1750, 0.85);
  const hp = new BQ(); hp.set('high', 900, 0.7);
  const bursts = [0, 0.011, 0.022, 0.034];
  let body = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let e = 0;
    for (let b = 0; b < 4; b++) { const d = tt - bursts[b]; if (d >= 0) e += Math.exp(-d / 0.010); }
    e = Math.min(e, 1.5);
    const tail = Math.exp(-tt / 0.10) * 0.55;
    let v = hp.process(bp.process(rn())) * (e + tail);
    body += 190 / SR; if (body >= 1) body -= 1;
    v += Math.sin(TAU * body) * Math.exp(-tt / 0.020) * 0.35 * Math.min(1, tt / 0.001);
    v = Math.tanh(v * 1.3) * 0.8;
    SL[i] = v; SRr[i] = v;
  }
  addDrums(t, len, g, pan);
}
function hat(t, open, g, pan) {
  const dur = open ? 0.34 : 0.055;
  const len = Math.round(dur * SR);
  clearS(len);
  const hp = new BQ(); hp.set('high', 5200, 0.707);
  const lp = new BQ(); lp.set('low', 12500, 0.707);
  const ratios = [2500, 3350, 4175, 5250, 6900, 8500];
  const tabs = ratios.map(f => tbl('square', f));
  const phs = new Float64Array(6), incs = new Float64Array(6);
  for (let k = 0; k < 6; k++) incs[k] = ratios[k] / SR;
  const dec = open ? 0.10 : 0.012;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let v = 0;
    for (let k = 0; k < 6; k++) {
      let p = phs[k] + incs[k]; if (p >= 1) p -= 1; phs[k] = p;
      const x = p * TSIZE, j = x | 0, fr = x - j;
      v += tabs[k][j] + (tabs[k][j + 1] - tabs[k][j]) * fr;
    }
    v = v * 0.16 + rn() * 0.55;
    v = lp.process(hp.process(v));
    v *= Math.min(1, tt / 0.0015) * Math.exp(-tt / dec);
    SL[i] = v * 0.5; SRr[i] = SL[i];
  }
  addDrums(t, len, g * 1.7, pan);
}
function shaker(t, g, pan) {
  const len = Math.round(0.09 * SR);
  clearS(len);
  const bp = new BQ(); bp.set('band', 6500, 1.1);
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const e = Math.min(1, tt / 0.012) * Math.exp(-tt / 0.030);
    SL[i] = bp.process(rn()) * e * 0.5; SRr[i] = SL[i];
  }
  addDrums(t, len, g * 1.7, pan);
}
function rim(t, g, pan) {
  const len = Math.round(0.05 * SR);
  clearS(len);
  const bp = new BQ(); bp.set('band', 2600, 2.0);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    p += 1750 / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.006) * 0.7 + bp.process(rn()) * Math.exp(-tt / 0.004) * 0.8;
    SL[i] = v * Math.min(1, tt / 0.0005); SRr[i] = SL[i];
  }
  addDrums(t, len, g, pan);
}
function conga(t, f, g, pan) {
  const len = Math.round(0.22 * SR);
  clearS(len);
  const bp = new BQ(); bp.set('band', 1800, 1.0);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const fr = f * (1.35 - 0.35 * Math.min(1, tt / 0.03));
    p += fr / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.075);
    v += bp.process(rn()) * Math.exp(-tt / 0.006) * 0.35;
    SL[i] = Math.tanh(v * 1.4) * 0.7 * Math.min(1, tt / 0.001); SRr[i] = SL[i];
  }
  addDrums(t, len, g, pan);
}
function tom(t, f, g, pan) {
  const len = Math.round(0.34 * SR);
  clearS(len);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const fr = f * (1.7 - 0.7 * Math.min(1, tt / 0.09));
    p += fr / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.11);
    v += rn() * Math.exp(-tt / 0.008) * 0.25;
    SL[i] = Math.tanh(v * 1.3) * 0.7 * Math.min(1, tt / 0.001); SRr[i] = SL[i];
  }
  addDrums(t, len, g, pan);
}
function crash(t, g, pan, rev) {
  const dur = rev ? 1.6 : 1.8;
  const len = Math.round(dur * SR);
  clearS(len);
  const hp = new BQ(); hp.set('high', 4800, 0.707);
  const lp = new BQ(); lp.set('low', 13000, 0.707);
  const ratios = [3100, 4200, 5600, 7100, 8900, 10500];
  const tabs = ratios.map(f => tbl('square', f));
  const phs = new Float64Array(6), incs = new Float64Array(6);
  for (let k = 0; k < 6; k++) incs[k] = ratios[k] / SR;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let v = 0;
    for (let k = 0; k < 6; k++) {
      let p = phs[k] + incs[k]; if (p >= 1) p -= 1; phs[k] = p;
      const x = p * TSIZE, j = x | 0, fr = x - j;
      v += tabs[k][j] + (tabs[k][j + 1] - tabs[k][j]) * fr;
    }
    v = v * 0.10 + rn() * 0.7;
    v = lp.process(hp.process(v));
    let e;
    if (rev) { const u = tt / dur; e = u * u * (3 - 2 * u); }
    else e = Math.min(1, tt / 0.004) * Math.exp(-tt / 0.55);
    SL[i] = v * e * 0.4; SRr[i] = SL[i];
  }
  addDrums(t, len, g, pan);
}

/* ============================ 4. TONAL SYNTH ============================== */
function bassNote(t, f, dur, vel, o = {}) {
  if (!TONAL) return;
  const len = Math.max(64, Math.round(dur * SR));
  clearS(len);
  const fc0 = o.cutoff || 2400, fc1 = o.cutoffEnd || 320, q = o.q || 1.3;
  const atk = o.attack || 0.004, rel = o.release || 0.03;
  const slideFrom = o.slideFrom || f, slideT = o.slide || 0;
  const ghost = o.ghost ? 0.45 : 1;
  let ph = 0, ph2 = 0, sub = 0, low = 0, band = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let fr = f;
    if (slideT > 0 && tt < slideT) { const u = tt / slideT; fr = slideFrom + (f - slideFrom) * (u * u * (3 - 2 * u)); }
    const inc = fr / SR;
    ph += inc; if (ph >= 1) ph -= 1;
    ph2 += inc * 1.004; if (ph2 >= 1) ph2 -= 1;
    sub += inc; if (sub >= 1) sub -= 1;
    // polyBLEP saw + square (band-limited)
    let v = (2 * ph - 1 - blep(ph, inc)) * 0.55;
    const sq = (ph2 < 0.5 ? 1 : -1) + blep(ph2, inc) - blep(ph2 < 0.5 ? ph2 + 0.5 : ph2 - 0.5, inc);
    v += sq * 0.30;
    v += Math.sin(TAU * sub) * 0.85;                  // sine sub
    let e = Math.min(1, tt / atk);
    const rd = dur - tt; if (rd < rel) e *= Math.max(0, rd / rel);
    e *= Math.exp(-tt / (o.decay || dur * 1.4));
    const fc = fc1 + (fc0 - fc1) * Math.exp(-tt / 0.075);
    const F = 2 * Math.sin(Math.PI * Math.min(fc, 7000) / SR);
    low += F * band; const high = v - low - (1 / q) * band; band += F * high;
    v = Math.tanh(low * 1.2) * e * ghost;
    SL[i] = v; SRr[i] = v;
  }
  addBass(t, len, vel * 0.9);
}
function stab(t, notes, dur, vel, o = {}) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  const det = o.detune || [-12, -8, -4, 0, 4, 8, 12];
  const pans = o.pans || [-0.85, -0.6, -0.35, 0, 0.35, 0.6, 0.85];
  const nv = det.length;
  for (let n = 0; n < notes.length; n++) {
    const f0 = note(notes[n]);
    for (let v = 0; v < nv; v++) {
      const f = f0 * Math.pow(2, det[v] / 1200);
      const T = tbl('saw', f);
      const inc = f / SR;
      let p = rnd();
      const gl = vel * (1 - Math.max(0, pans[v])) * 0.15;
      const gr = vel * (1 + Math.min(0, pans[v])) * 0.15;
      for (let i = 0; i < len; i++) {
        p += inc; if (p >= 1) p -= 1;
        const x = p * TSIZE, j = x | 0, fr = x - j;
        const val = T[j] + (T[j + 1] - T[j]) * fr;
        SL[i] += val * gl; SRr[i] += val * gr;
      }
    }
  }
  const fc0 = o.cutoff || 5200, fc1 = o.cutoffEnd || 900, q = o.q || 1.1;
  const a = 1 - Math.exp(-TAU * 220 / SR);
  let lowL = 0, bandL = 0, lowR = 0, bandR = 0, hpL = 0, hpR = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const fc = fc1 + (fc0 - fc1) * Math.exp(-tt / 0.06);
    const F = 2 * Math.sin(Math.PI * Math.min(fc, 7000) / SR);
    let vl = SL[i], vr = SRr[i];
    lowL += F * bandL; let hL = vl - lowL - (1 / q) * bandL; bandL += F * hL; vl = lowL;
    lowR += F * bandR; let hR = vr - lowR - (1 / q) * bandR; bandR += F * hR; vr = lowR;
    hpL += a * (vl - hpL); vl -= hpL;
    hpR += a * (vr - hpR); vr -= hpR;
    let e = Math.min(1, tt / 0.002) * Math.exp(-tt / 0.13);
    const rd = dur - tt; if (rd < 0.04) e *= Math.max(0, rd / 0.04);
    SL[i] = vl * e; SRr[i] = vr * e;
  }
  addMusic(t, len, 1, 0, 1);
}
function rhodes(t, notes, dur, vel, o = {}) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  for (let n = 0; n < notes.length; n++) {
    const f = note(notes[n]);
    const pan = o.pans ? o.pans[n] : (notes.length > 1 ? (n / (notes.length - 1)) * 1.2 - 0.6 : 0);
    const gl = vel * (1 - Math.max(0, pan)) * 0.20;
    const gr = vel * (1 + Math.min(0, pan)) * 0.20;
    const inc = f / SR;
    let pc = 0, pm = 0, trem = 0;
    const lp = new BQ(); lp.set('low', 4600, 0.7);
    for (let i = 0; i < len; i++) {
      const tt = i / SR;
      pc += inc; if (pc >= 1) pc -= 1;
      pm += inc; if (pm >= 1) pm -= 1;
      const I = 4.0 * Math.exp(-tt / 0.045) + 0.55;   // tine index
      let v = Math.sin(TAU * pc + I * Math.sin(TAU * pm));
      v += 0.18 * Math.sin(TAU * pc * 2.0 + I * 0.5 * Math.sin(TAU * pm));
      v = lp.process(v);
      let e = Math.min(1, tt / 0.004) * Math.exp(-tt / 1.15);
      const rd = dur - tt; if (rd < 0.15) e *= Math.max(0, rd / 0.15);
      trem += 4.5 / SR;
      v *= e * (1 + 0.07 * Math.sin(TAU * trem));
      SL[i] += v * gl; SRr[i] += v * gr;
    }
  }
  addMusic(t, len, 1, 0, 0);
  addRev(t, len, 0.35);
}
function pluck(t, f, dur, vel, pan, o = {}) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  const T = tbl('saw', f), T2 = tbl('square', f);
  let p = 0, p2 = 0, low = 0, band = 0;
  const vib = o.vibrato || 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let fr = f;
    if (vib > 0 && tt > 0.12) fr = f * (1 + vib * Math.sin(TAU * 5.5 * (tt - 0.12)) * Math.min(1, (tt - 0.12) / 0.1));
    const inc = fr / SR;
    p += inc; if (p >= 1) p -= 1;
    p2 += inc * 1.002; if (p2 >= 1) p2 -= 1;
    const x = p * TSIZE, j = x | 0, f1 = x - j;
    const x2 = p2 * TSIZE, j2 = x2 | 0, f2 = x2 - j2;
    let v = (T[j] + (T[j + 1] - T[j]) * f1) * 0.7 + (T2[j2] + (T2[j2 + 1] - T2[j2]) * f2) * 0.3;
    const fc = 600 + 5200 * Math.exp(-tt / 0.055);
    const F = 2 * Math.sin(Math.PI * Math.min(fc, 7000) / SR);
    low += F * band; const high = v - low - band; band += F * high; v = low;
    let e = Math.min(1, tt / 0.002) * Math.exp(-tt / (o.decay || 0.16));
    const rd = dur - tt; if (rd < 0.03) e *= Math.max(0, rd / 0.03);
    v *= e;
    const gl = vel * (1 - Math.max(0, pan)), gr = vel * (1 + Math.min(0, pan));
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addMusic(t, len, 0.72, 0, 0.4);
  addDly(t, len, 0.40);
  addRev(t, len, 0.30);
}
function arpNote(t, f, dur, vel, pan) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  const T = tbl('tri', f);
  let p = 0, low = 0, band = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    p += f / SR; if (p >= 1) p -= 1;
    const x = p * TSIZE, j = x | 0, fr = x - j;
    let v = T[j] + (T[j + 1] - T[j]) * fr;
    const fc = 900 + 3000 * Math.exp(-tt / 0.09);
    const F = 2 * Math.sin(Math.PI * Math.min(fc, 7000) / SR);
    low += F * band; const high = v - low - band; band += F * high; v = low;
    let e = Math.min(1, tt / 0.003) * Math.exp(-tt / 0.22);
    const rd = dur - tt; if (rd < 0.05) e *= Math.max(0, rd / 0.05);
    v *= e;
    const gl = vel * (1 - Math.max(0, pan)), gr = vel * (1 + Math.min(0, pan));
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addMusic(t, len, 1, 0, 0);
  addDly(t, len, 0.85);
  addRev(t, len, 0.5);
}
function leadLine(t0, evs, o = {}) {
  if (!TONAL) return;
  const last = evs[evs.length - 1];
  const tEnd = last.t + last.d;
  const len = Math.max(64, Math.round((tEnd - t0) * SR));
  clearS(len);
  const T = tbl('saw', 440);
  let ph = 0, ph2 = 0.33, ph3 = 0.71, phSub = 0, cur = evs[0].f, ei = 0, low = 0, band = 0;
  const glide = o.glide || 0.05, vibD = o.vibrato || 0.006, vibR = o.vibRate || 5.5;
  const atk = o.attack || 0.008, rel = o.release || 0.05;
  const fc0 = o.cutoff || 3800, fc1 = o.cutoffEnd || 1200;
  const pan = o.pan || 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR, tab = t0 + tt;
    while (ei < evs.length - 1 && tab >= evs[ei + 1].t) ei++;
    const ev = evs[ei];
    cur += (ev.f - cur) * (1 - Math.exp(-1 / (SR * glide)));
    const vd = Math.max(0, tab - ev.t);
    const vib = 1 + vibD * Math.sin(TAU * vibR * tt) * Math.min(1, vd / 0.15);
    const inc = cur * vib / SR;
    ph += inc; if (ph >= 1) ph -= 1;
    phSub += inc * 0.5; if (phSub >= 1) phSub -= 1;
    const i2 = inc * 1.0065, i3 = inc * 0.9935;
    ph2 += i2; if (ph2 >= 1) ph2 -= 1;
    ph3 += i3; if (ph3 >= 1) ph3 -= 1;
    let v = 0.42 * ((2 * ph - 1 - blep(ph, inc)) + (2 * ph2 - 1 - blep(ph2, i2)) + (2 * ph3 - 1 - blep(ph3, i3)));
    v += (phSub < 0.5 ? 1 : -1) * 0.22;
    const fc = fc1 + (fc0 - fc1) * Math.exp(-tt / 0.25);
    const F = 2 * Math.sin(Math.PI * Math.min(fc, 7000) / SR);
    low += F * band; const high = v - low - (1 / 1.2) * band; band += F * high; v = low;
    let e = Math.min(1, tt / atk);
    const rd = tEnd - tab; if (rd < rel) e *= Math.max(0, rd / rel);
    e *= Math.exp(-(tab - ev.t) / (ev.d * 2 + 0.3));
    v *= e;
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addMusic(t0, len, 0.40, 0, 0.6);
  addDly(t0, len, 0.22);
  addRev(t0, len, 0.20);
}
function ks(t, f, dur, vel, pan, o = {}) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  const N0 = Math.max(8, Math.round(SR / f));
  const M = N0 + 8;
  const buf = new Float32Array(M);
  const src = new Float32Array(M);
  const pick = o.pick || 0.22;
  const pIdx = Math.max(1, Math.round(N0 * pick));
  for (let i = 0; i < M; i++) src[i] = rn();
  for (let i = 0; i < M; i++) buf[i] = (src[i] - 0.7 * src[(i - pIdx + M) % M]) * 0.5;
  const decay = o.decay || Math.exp(-1 / (SR * 1.2));
  const drive = o.drive || 2.2;
  const bend = o.bend || 0, bendTime = o.bendTime || 0.3;
  const vib = o.vibrato || 0;
  const cabHP = new BQ(); cabHP.set('high', 90, 0.707);
  const cabLP = new BQ(); cabLP.set('low', 4800, 0.707);
  const flange = o.flange || 0;
  const fbuf = new Float32Array(Math.round(0.006 * SR) + 4);
  let fi = 0, w = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let d = N0;
    if (bend) d = N0 * Math.pow(2, -bend * Math.min(1, tt / bendTime) / 12);
    if (vib) d *= 1 - vib * Math.sin(TAU * 5.8 * tt) * 0.004;
    let r = w - d; r -= Math.floor(r / M) * M;
    const r0 = Math.floor(r), fr = r - r0, r1 = (r0 + 1) % M, r2 = (r0 + 2) % M;
    const v = buf[r0] + (buf[r1] - buf[r0]) * fr;
    const v2 = buf[r1] + (buf[r2] - buf[r1]) * fr;
    buf[w] = (v + v2) * 0.5 * decay;
    w = (w + 1) % M;
    let out = Math.tanh(v * drive);
    out = cabLP.process(cabHP.process(out));
    if (flange > 0) {
      const fd = fbuf.length - 1;
      const g = 0.5 + 0.5 * Math.sin(TAU * 0.7 * tt);
      out += fbuf[fi] * flange * g;
      fbuf[fi] = out; fi = (fi + 1) % fbuf.length;
    }
    let e = Math.min(1, tt / 0.004);
    const rd = dur - tt; if (rd < 0.08) e *= Math.max(0, rd / 0.08);
    out *= e * vel;
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = out * gl; SRr[i] = out * gr;
  }
  addMusic(t, len, 1, 0, 0);
  addRev(t, len, 0.3);
}
function pad(t, notes, dur, vel, o = {}) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  for (let n = 0; n < notes.length; n++) {
    const f0 = note(notes[n]);
    const pan = notes.length > 1 ? (n / (notes.length - 1)) * 1.4 - 0.7 : 0;
    for (let v = 0; v < 3; v++) {
      const det = [-7, 0, 7][v];
      const f = f0 * Math.pow(2, det / 1200);
      const T = v === 2 ? tbl('tri', f) : tbl('saw', f);
      const inc = f / SR;
      let p = rnd();
      const gl = vel * (1 - Math.max(0, pan)) * 0.09;
      const gr = vel * (1 + Math.min(0, pan)) * 0.09;
      for (let i = 0; i < len; i++) {
        p += inc; if (p >= 1) p -= 1;
        const x = p * TSIZE, j = x | 0, fr = x - j;
        const val = T[j] + (T[j + 1] - T[j]) * fr;
        SL[i] += val * gl; SRr[i] += val * gr;
      }
    }
  }
  const a = 1 - Math.exp(-TAU * 300 / SR);
  let lpL = 0, lpR = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let e = Math.min(1, tt / 0.35);
    const rd = dur - tt; if (rd < 0.6) e *= Math.max(0, rd / 0.6);
    lpL += a * (SL[i] - lpL); lpR += a * (SRr[i] - lpR);
    SL[i] = lpL * e; SRr[i] = lpR * e;
  }
  addPad(t, len, 1, 0);
  addRev(t, len, 0.5);
}
function subDrop(t, g, f0 = 55, f1 = 32, dur = 1.2) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const fr = f1 + (f0 - f1) * Math.exp(-tt / 0.25);
    p += fr / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.min(1, tt / 0.008) * Math.exp(-tt / (dur * 0.45));
    v = Math.tanh(v * 1.4);
    SL[i] = v; SRr[i] = v;
  }
  addMusic(t, len, g, 0, 0);
}
function vinyl(t0, t1, level) {
  const s0 = Math.max(0, Math.round(t0 * SR)), s1 = Math.min(N, Math.round(t1 * SR));
  let lp = 0;
  for (let i = s0; i < s1; i++) {
    const n = rn();
    lp += 0.15 * (n - lp);
    B.fL[i] += lp * level * 0.12; B.fR[i] += lp * level * 0.12;
  }
  const count = Math.round((t1 - t0) * 80);
  for (let k = 0; k < count; k++) {
    const tt = t0 + rnd() * (t1 - t0);
    const s = Math.round(tt * SR);
    const L = Math.round((0.001 + rnd() * 0.004) * SR);
    const amp = (0.1 + rnd() * 0.5) * level;
    const pan = rnd() * 2 - 1;
    let e = 1;
    for (let i = 0; i < L && s + i < N; i++) {
      const v = rn() * amp * e;
      e *= 0.6;
      B.fL[s + i] += v * (1 - Math.max(0, pan)); B.fR[s + i] += v * (1 + Math.min(0, pan));
    }
  }
}

/* ============================= 5. FX SYNTH ================================ */
function noiseSweep(t, dur, f0, f1, q, g, pan, shape = 'up') {
  const len = Math.round(dur * SR);
  clearS(len);
  const bp = new BQ();
  for (let i = 0; i < len; i++) {
    const u = i / len;
    bp.tune('band', f0 * Math.pow(f1 / f0, u), q);
    let v = bp.process(rn());
    let e;
    if (shape === 'up') e = Math.pow(u, 1.5);
    else if (shape === 'down') e = Math.pow(1 - u, 1.2);
    else e = Math.sin(Math.PI * u);
    v *= e * g;
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, 1, 0);
}
function impact(t, g, pan = 0) {
  subDrop(t, g * 0.9, 70, 30, 0.9);
  noiseSweep(t, 0.5, 6000, 900, 0.8, g * 0.45, pan, 'down');
  const len = Math.round(0.25 * SR);
  clearS(len);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    p += (120 - 70 * Math.min(1, tt / 0.05)) / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.07) * Math.min(1, tt / 0.001);
    v += rn() * Math.exp(-tt / 0.004) * 0.3;
    SL[i] = Math.tanh(v * 1.5) * 0.8; SRr[i] = SL[i];
  }
  addDrums(t, len, g * 0.8, pan);
}
function boing(t, f, g, pan) {
  const len = Math.round(0.35 * SR);
  clearS(len);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const fr = f * (1.6 * Math.exp(-tt / 0.05) + 0.4 + 0.25 * Math.sin(TAU * 18 * tt) * Math.exp(-tt / 0.12));
    p += fr / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.09) * Math.min(1, tt / 0.002);
    v = Math.tanh(v * 1.5);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function pop(t, f, g, pan) {
  const len = Math.round(0.10 * SR);
  clearS(len);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const fr = f * (2.0 - 1.3 * Math.min(1, tt / 0.03));
    p += fr / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.022) * Math.min(1, tt / 0.001);
    v = Math.tanh(v * 1.6);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function marimba(t, f, g, pan) {
  const len = Math.round(0.35 * SR);
  clearS(len);
  let p = 0, p4 = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    p += f / SR; if (p >= 1) p -= 1;
    p4 += f * 4 / SR; if (p4 >= 1) p4 -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.09) + 0.4 * Math.sin(TAU * p4) * Math.exp(-tt / 0.02);
    v *= Math.min(1, tt / 0.001);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
  addRev(t, len, 0.3);
}
function tick(t, g, pan) {
  const len = Math.round(0.006 * SR);
  clearS(len);
  const hp = new BQ(); hp.set('high', 3000, 0.7);
  for (let i = 0; i < len; i++) {
    const v = hp.process(rn()) * Math.exp(-i / (SR * 0.0015));
    SL[i] = v; SRr[i] = v;
  }
  addFx(t, len, g, pan);
}
function whip(t, g, pan) {
  const len = Math.round(0.14 * SR);
  clearS(len);
  const bp = new BQ();
  for (let i = 0; i < len; i++) {
    const u = i / len;
    bp.tune('band', 8000 * Math.pow(500 / 8000, u), 1.2);
    let v = bp.process(rn()) * Math.pow(1 - u, 2) * Math.min(1, u / 0.02);
    if (i < 200) v += rn() * 0.5 * (1 - i / 200);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function zip(t, g, pan) {
  const len = Math.round(0.11 * SR);
  clearS(len);
  const bp = new BQ();
  for (let i = 0; i < len; i++) {
    const u = i / len;
    bp.tune('band', 1000 * Math.pow(7, u), 2.0);
    let v = bp.process(rn()) * Math.sin(Math.PI * u);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function clank(t, f, g, pan) {
  const len = Math.round(0.22 * SR);
  clearS(len);
  const hp = new BQ(); hp.set('high', 1500, 0.7);
  const ratios = [1, 2.76, 5.4, 8.9];
  const tabs = ratios.map(r => tbl('square', f * r));
  const phs = new Float64Array(4), incs = new Float64Array(4);
  for (let k = 0; k < 4; k++) incs[k] = f * ratios[k] / SR;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let v = 0;
    for (let k = 0; k < 4; k++) {
      let p = phs[k] + incs[k]; if (p >= 1) p -= 1; phs[k] = p;
      const x = p * TSIZE, j = x | 0, fr = x - j;
      v += tabs[k][j] + (tabs[k][j + 1] - tabs[k][j]) * fr;
    }
    v = hp.process(v * 0.2 + rn() * 0.3) * Math.exp(-tt / 0.05) * Math.min(1, tt / 0.0008);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function paper(t, dur, g, pan) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  const bp = new BQ(); bp.set('band', 2500, 0.7);
  for (let i = 0; i < len; i++) {
    const u = i / len;
    let v = bp.process(rn()) * Math.sin(Math.PI * u) * Math.sin(Math.PI * u);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function shimmer(t, dur, g, pan) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  const hp = new BQ(); hp.set('high', 7000, 0.7);
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let v = hp.process(rn()) * Math.exp(-tt / (dur * 0.4)) * 0.4;
    v += 0.15 * Math.sin(TAU * 8800 * tt) * Math.exp(-tt / (dur * 0.5));
    v += 0.12 * Math.sin(TAU * 11700 * tt) * Math.exp(-tt / (dur * 0.6));
    v *= Math.min(1, tt / 0.01);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function needleDrop(t, g) {
  const len = Math.round(0.12 * SR);
  clearS(len);
  const bp = new BQ(); bp.set('band', 3000, 0.8);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    p += (90 - 40 * Math.min(1, tt / 0.06)) / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.03) * 0.9;
    v += bp.process(rn()) * Math.exp(-tt / 0.012) * 0.7;
    SL[i] = Math.tanh(v * 1.4); SRr[i] = SL[i];
  }
  addFx(t, len, g, 0);
  for (let k = 0; k < 6; k++) tick(t + 0.01 + k * 0.012, g * 0.4, rnd() * 2 - 1);
}
function tonearmClick(t, g) {
  const len = Math.round(0.05 * SR);
  clearS(len);
  const hp = new BQ(); hp.set('high', 2000, 0.7);
  for (let i = 0; i < len; i++) {
    const v = hp.process(rn()) * Math.exp(-i / (SR * 0.004));
    SL[i] = v; SRr[i] = v;
  }
  addFx(t, len, g, 0.3);
}
function spinWhoosh(t, dur, g) {
  const len = Math.round(dur * SR);
  clearS(len);
  const bp = new BQ();
  for (let i = 0; i < len; i++) {
    const u = i / len;
    bp.tune('band', 500 * Math.pow(10, u) * (1 + 0.3 * Math.sin(TAU * 6 * u)), 1.0);
    let v = bp.process(rn()) * Math.sin(Math.PI * u);
    const pan = Math.sin(TAU * 5 * u);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function liquidMetal(t, dur, g, pan) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  let pc = 0, pm = 0;
  const fbuf = new Float32Array(Math.round(0.004 * SR) + 4);
  let fi = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const u = tt / dur;
    const f = 220 * Math.pow(0.5, u * 1.5);
    pc += f / SR; if (pc >= 1) pc -= 1;
    pm += f * 3.7 / SR; if (pm >= 1) pm -= 1;
    const I = 6 * Math.exp(-tt / 0.8) + 1.5;
    let v = Math.sin(TAU * pc + I * Math.sin(TAU * pm));
    v += 0.3 * Math.sin(TAU * pc * 2.01 + I * 0.5 * Math.sin(TAU * pm * 1.5));
    const fd = fbuf.length - 1;
    const fl = 0.5 + 0.5 * Math.sin(TAU * 0.9 * tt);
    v += fbuf[fi] * 0.6 * fl;
    fbuf[fi] = v; fi = (fi + 1) % fbuf.length;
    v *= Math.min(1, tt / 0.05) * Math.pow(1 - u, 1.5);
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl * 0.5; SRr[i] = v * gr * 0.5;
  }
  addFx(t, len, g, 0);
  addRev(t, len, 0.6);
}
function trainClatter(t0, dur, g) {
  const n = Math.round(dur / 0.085);
  for (let k = 0; k < n; k++) {
    const tt = t0 + k * 0.085 + rnd() * 0.01;
    const pan = -1 + 2 * (k / n);
    for (let b = 0; b < 2; b++) {
      const len = Math.round(0.04 * SR);
      clearS(len);
      const bp = new BQ(); bp.set('band', 1200 + b * 600, 1.5);
      for (let i = 0; i < len; i++) {
        const v = bp.process(rn()) * Math.exp(-i / (SR * 0.008));
        SL[i] = v; SRr[i] = v;
      }
      addFx(tt + b * 0.03, len, g * (b ? 0.35 : 0.5), pan);
    }
  }
}
function moonSplash(t, g) {
  const len = Math.round(0.3 * SR);
  clearS(len);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    p += (300 + 600 * Math.min(1, tt / 0.2)) / SR; if (p >= 1) p -= 1;
    let v = Math.sin(TAU * p) * Math.exp(-tt / 0.08) * Math.min(1, tt / 0.002);
    SL[i] = v; SRr[i] = v;
  }
  addFx(t, len, g, -0.2);
  shimmer(t + 0.05, 1.2, g * 0.7, 0.2);
}
function spiralSuction(t, dur, g) {
  const len = Math.round(dur * SR);
  clearS(len);
  const bp = new BQ();
  let p = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    bp.tune('band', 300 * Math.pow(40, u * u), 1.2);
    let v = bp.process(rn()) * Math.pow(u, 2);
    p += (400 * Math.pow(0.25, u)) / SR; if (p >= 1) p -= 1;
    v += 0.4 * Math.sin(TAU * p) * Math.pow(u, 1.5);
    const gl = 1 - Math.max(0, 0.3), gr = 1 + Math.min(0, 0.3);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function vocoderAh(t, f, dur, g, pan) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  const forms = [[700, 1.5, 1.0], [1150, 2.0, 0.7], [2900, 3.0, 0.35]];
  const bqs = forms.map(fm => { const b = new BQ(); b.set('band', fm[0], fm[1]); return b; });
  let p = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    p += f / SR; if (p >= 1) p -= 1;
    const src = (2 * p - 1 - blep(p, f / SR)) * 0.6;
    let v = 0;
    for (let k = 0; k < 3; k++) v += bqs[k].process(src) * forms[k][2];
    v *= Math.min(1, tt / 0.01) * Math.exp(-tt / (dur * 0.5));
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addFx(t, len, g, 0);
}
function saxLick(t0, evs, g, pan) {
  if (!TONAL) return;
  const last = evs[evs.length - 1];
  const tEnd = last.t + last.d;
  const len = Math.round((tEnd - t0) * SR);
  clearS(len);
  const T = tbl('square', 440);
  let p = 0, ei = 0, cur = evs[0].f, breath = 0;
  const bp = new BQ(); bp.set('band', 1300, 0.9);
  const lp = new BQ(); lp.set('low', 5200, 0.7);
  for (let i = 0; i < len; i++) {
    const tt = i / SR, tab = t0 + tt;
    while (ei < evs.length - 1 && tab >= evs[ei + 1].t) ei++;
    const ev = evs[ei];
    cur += (ev.f - cur) * (1 - Math.exp(-1 / (SR * 0.03)));
    const vib = 1 + 0.012 * Math.sin(TAU * 5.8 * tt) * Math.min(1, Math.max(0, tab - ev.t) / 0.1);
    p += cur * vib / SR; if (p >= 1) p -= 1;
    const x = p * TSIZE, j = x | 0, fr = x - j;
    let v = T[j] + (T[j + 1] - T[j]) * fr;
    v = lp.process(bp.process(v));
    breath += 0.3 * (rn() - breath);
    v += breath * 0.25;
    let e = Math.min(1, (tab - ev.t) / 0.02) * Math.exp(-(tab - ev.t) / (ev.d * 1.5));
    const rd = tEnd - tab; if (rd < 0.05) e *= Math.max(0, rd / 0.05);
    v *= e;
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addMusic(t0, len, g, 0, 0);
  addRev(t0, len, 0.3);
}
function brassStab(t, notes, dur, g, pan) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  for (let n = 0; n < notes.length; n++) {
    const f = note(notes[n]);
    const T = tbl('saw', f);
    const inc = f / SR;
    let p = 0;
    const gl = g * (1 - Math.max(0, pan)) * 0.2, gr = g * (1 + Math.min(0, pan)) * 0.2;
    for (let i = 0; i < len; i++) {
      const tt = i / SR;
      p += inc; if (p >= 1) p -= 1;
      const x = p * TSIZE, j = x | 0, fr = x - j;
      let v = T[j] + (T[j + 1] - T[j]) * fr;
      v = Math.tanh(v * 1.8);
      let e = Math.min(1, tt / 0.006) * Math.exp(-tt / 0.12);
      const rd = dur - tt; if (rd < 0.04) e *= Math.max(0, rd / 0.04);
      v *= e;
      SL[i] += v * gl; SRr[i] += v * gr;
    }
  }
  addMusic(t, len, 1, 0, 0);
  addRev(t, len, 0.3);
}
function violin(t, f, dur, g, pan) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  const T = tbl('saw', f);
  let p = 0, bow = 0;
  const lp = new BQ(); lp.set('low', 4200, 0.7);
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const vib = 1 + 0.008 * Math.sin(TAU * 5.5 * tt) * Math.min(1, tt / 0.2);
    p += f * vib / SR; if (p >= 1) p -= 1;
    const x = p * TSIZE, j = x | 0, fr = x - j;
    let v = T[j] + (T[j + 1] - T[j]) * fr;
    v = lp.process(v);
    bow += 0.2 * (rn() - bow);
    v += bow * 0.12;
    let e = Math.min(1, tt / 0.18);
    const rd = dur - tt; if (rd < 0.2) e *= Math.max(0, rd / 0.2);
    v *= e;
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addMusic(t, len, g, 0, 0);
  addRev(t, len, 0.5);
}
function fmBell(t, f, dur, g, pan) {
  if (!TONAL) return;
  const len = Math.round(dur * SR);
  clearS(len);
  let pc = 0, pm = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    pc += f / SR; if (pc >= 1) pc -= 1;
    pm += f * 3.5 / SR; if (pm >= 1) pm -= 1;
    const I = 8 * Math.exp(-tt / 0.4) + 0.5;
    let v = Math.sin(TAU * pc + I * Math.sin(TAU * pm));
    v *= Math.min(1, tt / 0.002) * Math.exp(-tt / (dur * 0.4));
    const gl = 1 - Math.max(0, pan), gr = 1 + Math.min(0, pan);
    SL[i] = v * gl; SRr[i] = v * gr;
  }
  addMusic(t, len, g, 0, 0);
  addRev(t, len, 0.6);
  addDly(t, len, 0.4);
}

/* ========================= 6. DRUM PATTERN ENGINE ========================= */
function drumSection(t0, t1, cfg) {
  const b0 = Math.floor(t0 / BAR), b1 = Math.ceil(t1 / BAR);
  for (let b = b0; b < b1; b++) {
    const bt = b * BAR;
    for (let s = 0; s < 16; s++) {
      const tt = bt + s * S16;
      if (tt < t0 - 1e-6 || tt >= t1 - 1e-6) continue;
      const beat = s >> 2, sub = s & 3;
      const kg = cfg.kickGain || 1;
      if (cfg.kick === '4f' && sub === 0) kick(tt, kg, 0, cfg.lp || 20000);
      else if (cfg.kick === 'half' && s === 0) kick(tt, kg, 0, cfg.lp || 20000);
      else if (cfg.kick === '4f' && sub === 2 && cfg.kickExtra && beat === 3) kick(tt, kg * 0.8, 0, cfg.lp || 20000);
      if (cfg.clap && sub === 0 && (beat === 1 || beat === 3)) clap(tt, cfg.clap, 0.05);
      if (cfg.clapEvery && sub === 0) clap(tt, 0.85, 0.05);
      if (cfg.hats === '8' && sub % 2 === 0) hat(tt, false, sub === 0 ? 0.9 : 0.6, -0.15);
      if (cfg.hats === '16') hat(tt, false, sub === 0 ? 0.85 : (sub === 2 ? 0.7 : 0.45), sub % 2 ? -0.25 : 0.1);
      if (cfg.hats === 'soft' && sub % 2 === 0) hat(tt, false, 0.35, -0.2);
      if (cfg.open && sub === 2 && (beat === 1 || beat === 3)) hat(tt, true, 0.55, 0.2);
      if (cfg.shaker) shaker(s16w(b * 16 + s), 0.5 * (sub === 0 ? 1 : 0.6) * cfg.shaker, 0.25);
      if (cfg.rim && sub === 0 && (beat === 1 || beat === 3)) rim(tt, 0.7, -0.1);
      if (cfg.conga) {
        if (sub === 0 && beat === 0) conga(tt, 260, 0.5 * cfg.conga, -0.3);
        if (sub === 2 && beat === 2) conga(tt, 330, 0.45 * cfg.conga, 0.3);
        if (sub === 3 && beat === 3) conga(tt, 220, 0.4 * cfg.conga, 0.1);
      }
    }
  }
}

/* ========================= 7. CHORD / NOTE DATA =========================== */
const CH = {
  'Am9':     { bass:'A1', stab:['A3','C4','E4','G4'],        pad:['A2','C4','E4','G4','B4'],   rh:['A3','C4','E4','G4','B4'],   arp:['A4','C5','E5','G5','B5'] },
  'Fmaj9':   { bass:'F1', stab:['F3','A3','C4','E4'],        pad:['F2','A3','C4','E4','G4'],   rh:['F3','A3','C4','E4','G4'],   arp:['F4','A4','C5','E5','G5'] },
  'E7sus4':  { bass:'E1', stab:['E3','A3','B3','D4'],        pad:['E2','A3','B3','D4','F#4'],  rh:['E3','A3','B3','D4','F#4'],  arp:['E4','A4','B4','D5','F#5'] },
  'G6':      { bass:'G1', stab:['G3','B3','D4','E4'],        pad:['G2','B3','D4','E4'],        rh:['G3','B3','D4','E4'],        arp:['G4','B4','D5','E5'] },
  'E7#9':    { bass:'E1', stab:['E3','G#3','B3','D4'],       pad:['E2','G#3','B3','D4','G4'],  rh:['E3','G#3','B3','D4','G4'],  arp:['E4','G#4','B4','D5','G5'] },
  'Cmaj9':   { bass:'C2', stab:['C3','E3','G3','B3'],        pad:['C3','E3','G3','B3','D4'],   rh:['C3','E3','G3','B3','D4'],   arp:['C4','E4','G4','B4','D5'] },
  'Cmaj9/E': { bass:'E1', stab:['C3','E3','G3','B3'],        pad:['C3','E3','G3','B3','D4'],   rh:['C3','E3','G3','B3','D4'],   arp:['C4','E4','G4','B4','D5'] },
  'Dm9':     { bass:'D2', stab:['D3','F3','A3','C4'],        pad:['D3','F3','A3','C4','E4'],   rh:['D3','F3','A3','C4','E4'],   arp:['D4','F4','A4','C5','E5'] },
  'Fmaj9/C': { bass:'C2', stab:['F3','A3','C4','E4'],        pad:['F3','A3','C4','E4','G4'],   rh:['F3','A3','C4','E4','G4'],   arp:['F4','A4','C5','E5','G5'] }
};
const PROG = [
  [0, 1, 'Am9'], [1, 3, 'Am9'], [3, 4, 'Fmaj9'], [4, 5, 'E7sus4'],
  [5, 6, 'Am9'], [6, 8, 'Fmaj9'], [8, 9, 'G6'], [9, 10, 'E7#9'],
  [10, 12, 'Am9'], [12, 14, 'Fmaj9'], [14, 15, 'Cmaj9'], [15, 16, 'G6'],
  [16, 18, 'Am9'], [18, 20, 'Fmaj9'], [20, 21, 'Dm9'], [21, 22, 'E7#9'],
  [22, 24, 'Am9'], [24, 26, 'Fmaj9'], [26, 27, 'G6'], [27, 28, 'E7#9'],
  [28, 30, 'Fmaj9'], [30, 32, 'Cmaj9/E'], [32, 33, 'Dm9'], [33, 34, 'E7#9'],
  [34, 36, 'Am9'], [36, 38, 'Fmaj9'], [38, 39, 'Cmaj9'], [39, 40, 'G6'],
  [40, 42, 'Cmaj9'], [42, 43.5, 'Fmaj9/C'], [43.5, 45, 'Cmaj9']
];
function chordAt(t) {
  for (let i = 0; i < PROG.length; i++) if (t >= PROG[i][0] && t < PROG[i][1]) return PROG[i][2];
  return 'Cmaj9';
}
/* The HOOK — 2-bar syncopated A-minor-pentatonic motif + chromatic C#5 */
const HOOK = [
  [0, 'A4', 1], [3, 'C5', 1], [6, 'D5', 2], [8, 'E5', 1], [10, 'D5', 1],
  [11, 'C5', 1], [13, 'A4', 1], [15, 'C#5', 1],
  [16, 'D5', 2], [19, 'E5', 1], [21, 'G5', 1], [22, 'E5', 1], [23, 'D5', 1],
  [25, 'C5', 1], [26, 'D5', 1], [27, 'E5', 1], [28, 'G5', 2], [30, 'E5', 1], [31, 'D5', 1]
];
function hookEvents(t0, speed = 1, oct = 0, steps = 32) {
  const evs = [];
  for (const [s, n, d] of HOOK) {
    if (s >= steps) continue;
    evs.push({ t: t0 + s * S16 / speed, f: st(note(n), oct), d: d * S16 / speed });
  }
  return evs;
}
function playHookPluck(t0, o = {}) {
  const speed = o.speed || 1, oct = o.oct || 0, vel = o.vel || 1;
  for (const [s, n, d] of HOOK) {
    if (o.steps && s >= o.steps) continue;
    const t = t0 + s * S16 / speed;
    const dd = d * S16 / speed * 0.92;
    pluck(t, st(note(n), oct), dd, vel * 0.55, o.pan || 0, { vibrato: 0.004, decay: 0.22 });
  }
}

/* ========================= 8. BASS PATTERNS =============================== */
const BPAT = [
  [0, 0, 3, 1.00], [3, 0, 1, 0.50], [6, 12, 2, 0.90], [8, 0, 2, 1.00],
  [10, 0, 1, 0.55], [11, 12, 1, 0.80, 1], [14, 0, 2, 0.95], [15, 12, 1, 0.60]
];
const BPAT2 = [
  [0, 0, 2, 1.00], [2, 0, 1, 0.60], [3, 12, 1, 0.70], [6, 0, 2, 0.90],
  [8, 12, 1, 0.80], [9, 0, 1, 0.60], [10, 12, 1, 0.80], [11, 0, 1, 0.60],
  [12, 0, 2, 0.90], [14, 12, 1, 0.80], [15, 0, 1, 0.70]
];
const BPATLONG = [[0, 0, 14, 0.90], [14, 12, 2, 0.60]];
function bassBar(t0, root, pat, o = {}) {
  const rf = note(root);
  let prevF = rf;
  for (const [s, semi, d, v, slide] of pat) {
    const f = st(rf, semi);
    bassNote(t0 + s * S16, f, d * S16 * (o.staccato || 0.92), v * (o.vel || 1), {
      slideFrom: slide ? prevF : f, slide: slide ? 0.045 : 0,
      cutoff: o.cutoff || 2400, cutoffEnd: o.cutoffEnd || 320,
      ghost: v < 0.6, decay: o.decay
    });
    prevF = f;
  }
}
function stabBar(t0, chord, o = {}) {
  const notes = CH[chord].stab;
  const pat = o.pat || [[2, 0.95, 0.22], [6, 0.75, 0.20], [10, 0.95, 0.22], [14, 0.70, 0.20]];
  for (const [s, v, d] of pat) stab(t0 + s * S16, notes, d, v * (o.vel || 1), o);
}
function padChord(t0, chord, dur, vel, o = {}) { pad(t0, CH[chord].pad, dur, vel, o); }
function rhodesChord(t0, chord, dur, vel, o = {}) { rhodes(t0, CH[chord].rh, dur, vel, o); }
function arpRun(t0, chord, dur, vel, o = {}) {
  const arp = CH[chord].arp;
  const pat = [0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 4, 3, 1, 3, 2, 4];
  const n = Math.round(dur / S16);
  for (let k = 0; k < n; k++) {
    const t = t0 + k * S16;
    const idx = pat[k % 16] % arp.length;
    arpNote(t, note(arp[idx]), S16 * 1.6, vel * (k % 4 === 0 ? 1 : 0.7), ((k % 4) - 1.5) * 0.3);
  }
}

/* ========================= 9. RENDER: INTRO =============================== */
function renderIntro() {
  const len = Math.round(1.0 * SR);
  clearS(len);
  const notes = ['A3', 'C4', 'E4'];
  const os = [];
  for (let n = 0; n < notes.length; n++) {
    const f0 = note(notes[n]);
    for (let v = 0; v < 3; v++) {
      const f = f0 * Math.pow(2, [-8, 0, 8][v] / 1200);
      os.push({ f, T: tbl('saw', f0), p: rnd(), pan: (v - 1) * 0.5 });
    }
  }
  const bassT = tbl('saw', note('A1'));
  let bp = 0, low = 0, band = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const pp = tt < 0.35 ? 0.35 + 0.65 * (tt / 0.35) : 1.0;   // spin-up 0.35 -> 1.0
    let v = 0;
    for (let k = 0; k < os.length; k++) {
      const o = os[k];
      o.p += o.f * pp / SR; if (o.p >= 1) o.p -= 1;
      const x = o.p * TSIZE, j = x | 0, fr = x - j;
      v += (o.T[j] + (o.T[j + 1] - o.T[j]) * fr) * 0.09;
    }
    bp += note('A1') * pp / SR; if (bp >= 1) bp -= 1;
    const x = bp * TSIZE, j = x | 0, fr = x - j;
    v += (bassT[j] + (bassT[j + 1] - bassT[j]) * fr) * 0.35;
    const fc = 300 + 14000 * Math.pow(tt, 2);
    const F = 2 * Math.sin(Math.PI * Math.min(fc, 7000) / SR);
    low += F * band; const high = v - low - band; band += F * high;
    const e = Math.min(1, tt / 0.01) * (1 - Math.pow(tt, 3));
    SL[i] = low * e; SRr[i] = low * e;
  }
  addMusic(0, len, 0.55, 0, 0);
  addRev(0, len, 0.4);
  noiseSweep(0, 0.35, 400, 5000, 0.8, 0.25, 0, 'up');
  kick(0.5, 0.45, 0, 900);
  rim(0.75, 0.3, 0.2);
}

/* ======================= 10. RENDER: SECTIONS ============================= */
function renderGroove() {                                   // 1 - 5
  drumSection(1, 5, { kick: '4f', clap: 1, hats: '8', open: 1, shaker: 1 });
  for (let b = 0; b < 2; b++) {
    const t0 = 1 + b * 2;
    const ch = chordAt(t0 + 0.01);
    bassBar(t0, CH[ch].bass, BPAT, { vel: 0.9 });
    stabBar(t0, ch, { vel: 0.8 });
    padChord(t0, ch, 2.0, 0.7);
    rhodesChord(t0, ch, 1.9, 0.5);
  }
  bassBar(4, CH['E7sus4'].bass, BPAT, { vel: 0.9, cutoff: 3000 });
  stabBar(4, 'E7sus4', { vel: 0.8 });
  padChord(4, 'E7sus4', 1.0, 0.7);
  // snare roll 16ths -> 32nds
  for (let k = 0; k < 8; k++) snare(4.0 + k * 0.125, 0.35 + k * 0.05, 0);
  for (let k = 0; k < 16; k++) snare(4.5 + k * 0.0625, 0.5 + k * 0.03, 0);
  crash(4.9, 0.7, 0, true);
}
function renderDrop1() {                                    // 5 - 10
  drumSection(5, 10, { kick: '4f', clap: 1, hats: '16', open: 1, shaker: 1, kickExtra: 1 });
  const bars = [[5, 'Am9'], [6, 'Fmaj9'], [8, 'G6'], [9, 'E7#9']];
  for (const [t0, ch] of bars) {
    const dur = (ch === 'Am9' ? 1 : ch === 'Fmaj9' ? 2 : 1);
    bassBar(t0, CH[ch].bass, BPAT, { vel: 1 });
    stabBar(t0, ch, { vel: 1 });
    padChord(t0, ch, dur, 0.8);
  }
  playHookPluck(5.0, { vel: 1.1 });
  playHookPluck(9.0, { vel: 0.9, steps: 16, oct: 0 });
  leadLine(5.0, hookEvents(5.0, 1, 12), { vel: 0.3, glide: 0.04, vibrato: 0.005, cutoff: 4200 });
  crash(5.0, 0.9, 0, false);
  noiseSweep(9.25, 0.75, 400, 9000, 1.0, 0.5, 0, 'up');
  crash(9.9, 0.6, 0, true);
}
function renderNight() {                                    // 10 - 16
  drumSection(10, 16, { kick: 'half', rim: 1, hats: 'soft', shaker: 0.5 });
  const bars = [[10, 'Am9', 2], [12, 'Fmaj9', 2], [14, 'Cmaj9', 1], [15, 'G6', 1]];
  for (const [t0, ch, d] of bars) {
    bassBar(t0, CH[ch].bass, BPATLONG, { vel: 0.8, cutoff: 1400, cutoffEnd: 260 });
    padChord(t0, ch, d, 1.0);
    rhodesChord(t0, ch, d * 0.95, 0.85);
    arpRun(t0, ch, d, 0.55);
  }
  playHookPluck(10.0, { vel: 0.6, oct: 12, steps: 16 });
  playHookPluck(14.0, { vel: 0.5, oct: 12, steps: 16 });
  for (let k = 0; k < 8; k++) tom(15.0 + k * 0.125, 200 - k * 12, 0.5 + k * 0.05, (k % 2 ? 0.3 : -0.3));
  noiseSweep(15.0, 1.0, 300, 8000, 1.0, 0.45, 0, 'up');
  crash(15.9, 0.6, 0, true);
}
function renderDrop2() {                                    // 16 - 22
  drumSection(16, 22, { kick: '4f', clap: 1, hats: '16', open: 1, shaker: 1, kickExtra: 1, conga: 0.5 });
  const bars = [[16, 'Am9', 2], [18, 'Fmaj9', 2], [20, 'Dm9', 1], [21, 'E7#9', 1]];
  for (const [t0, ch, d] of bars) {
    bassBar(t0, CH[ch].bass, BPAT2, { vel: 1.15, cutoff: 3200, cutoffEnd: 380 });
    stabBar(t0, ch, { vel: 1.05 });
    padChord(t0, ch, d, 0.85);
  }
  playHookPluck(16.0, { vel: 1.1 });
  leadLine(16.0, hookEvents(16.0, 1, 0), { glide: 0.05, vibrato: 0.007, cutoff: 4500 });
  // instrument introductions 19.0 - 20.5
  for (let k = 0; k < 4; k++) {                             // 19.0 guitar chug
    ks(19.0 + k * 0.125, note('A2'), 0.16, 0.7, -0.2, { pick: 0.3, drive: 2.6 });
    ks(19.0 + k * 0.125, note('E3'), 0.16, 0.5, 0.2, { pick: 0.3, drive: 2.6 });
  }
  saxLick(19.25, [
    { t: 19.25, f: note('A4'), d: 0.12 }, { t: 19.375, f: note('C5'), d: 0.12 },
    { t: 19.5, f: note('E5'), d: 0.15 }, { t: 19.65, f: note('D5'), d: 0.12 },
    { t: 19.77, f: note('C5'), d: 0.2 }
  ], 0.6, 0.15);
  brassStab(19.5, ['A3', 'C4', 'E4'], 0.3, 0.8, 0);
  for (let k = 0; k < 4; k++) arpNote(19.75 + k * 0.0625, note(['A4', 'C5', 'E5', 'A5'][k]), 0.09, 0.6, -0.4 + k * 0.25);
  violin(20.0, note('E5'), 0.5, 0.5, 0.2);
  for (let k = 0; k < 4; k++) tom(20.25 + k * 0.125, 240 - k * 30, 0.5 + k * 0.08, (k % 2 ? 0.35 : -0.35));
  vocoderAh(20.5, note('A3'), 0.22, 0.7, 0);
  spinWhoosh(21.4, 0.6, 0.6);
  crash(21.9, 0.6, 0, true);
}
function renderGuitar() {                                   // 22 - 28
  drumSection(22, 25.5, { kick: '4f', clap: 1, hats: '8', open: 1, shaker: 0.7 });
  drumSection(25.5, 28, { kick: '4f', kickGain: 0.8, lp: 1200, clap: 0.5, hats: 'soft', shaker: 0.4 });
  const bars = [[22, 'Am9', 2], [24, 'Fmaj9', 2], [26, 'G6', 1], [27, 'E7#9', 1]];
  for (const [t0, ch, d] of bars) {
    bassBar(t0, CH[ch].bass, BPAT, { vel: 0.95 });
    padChord(t0, ch, d, 0.9);
    rhodesChord(t0, ch, d * 0.9, 0.6);
  }
  // 22.0 power chord hit
  ks(22.0, note('A2'), 1.6, 0.9, -0.25, { pick: 0.28, drive: 2.8, decay: Math.exp(-1 / (SR * 1.6)) });
  ks(22.0, note('E3'), 1.6, 0.7, 0.25, { pick: 0.28, drive: 2.8, decay: Math.exp(-1 / (SR * 1.6)) });
  ks(22.0, note('A3'), 1.6, 0.5, 0.0, { pick: 0.28, drive: 2.8, decay: Math.exp(-1 / (SR * 1.6)) });
  // strums 23.0 / 23.5
  for (const st0 of [23.0, 23.5]) {
    const ch = ['A2', 'E3', 'A3', 'C4', 'E4'];
    for (let k = 0; k < ch.length; k++) ks(st0 + k * 0.012, note(ch[k]), 1.2, 0.55, -0.5 + k * 0.25, { pick: 0.25, drive: 2.4 });
  }
  // lead line 24.0 - 26
  const leadNotes = [['A4', 24.0], ['C5', 24.25], ['D5', 24.5], ['E5', 24.75], ['G5', 25.0], ['E5', 25.25]];
  for (const [n, t] of leadNotes) ks(t, note(n), 0.3, 0.8, 0.1, { pick: 0.2, drive: 2.6, vibrato: 0.004 });
  // 25.5 - 28 sustain + melt
  ks(25.5, note('A4'), 2.5, 0.9, 0.0, { pick: 0.2, drive: 2.8, bend: 12, bendTime: 1.0, vibrato: 0.006, flange: 0.5, decay: Math.exp(-1 / (SR * 2.2)) });
  liquidMetal(25.5, 2.5, 0.7, 0);
  playHookPluck(22.0, { vel: 0.35, oct: 0 });
}
function renderChrome() {                                   // 28 - 34
  drumSection(28, 34, { kick: '4f', hats: 'soft', shaker: 0.6 });
  const bars = [[28, 'Fmaj9', 2], [30, 'Cmaj9/E', 2], [32, 'Dm9', 1], [33, 'E7#9', 1]];
  for (const [t0, ch, d] of bars) {
    bassBar(t0, CH[ch].bass, BPATLONG, { vel: 0.9, cutoff: 1800, cutoffEnd: 200 });
    padChord(t0, ch, d, 1.0);
    rhodesChord(t0, ch, d * 0.9, 0.5);
  }
  subDrop(28.0, 0.5, 48, 30, 2.0);
  subDrop(30.0, 0.5, 48, 30, 2.0);
  subDrop(32.0, 0.5, 48, 30, 2.0);
  // orbiting FM bells
  for (let k = 0; k < 24; k++) {
    const t = 28.0 + k * 0.25;
    const ch = chordAt(t + 0.01);
    const arp = CH[ch].arp;
    const pan = Math.sin(TAU * k / 8);
    fmBell(t, note(arp[k % arp.length]) * 2, 1.2, 0.35, pan);
  }
  noiseSweep(32.0, 2.0, 300, 9000, 1.0, 0.4, 0, 'up');
  spinWhoosh(33.2, 0.8, 0.7);
  crash(33.9, 0.7, 0, true);
}
function renderDrop3() {                                    // 34 - 40
  drumSection(34, 38, { kick: '4f', clap: 1, hats: '16', open: 1, shaker: 1, kickExtra: 1, conga: 1 });
  drumSection(38, 40, { kick: '4f', clapEvery: 1, hats: '16', open: 1, shaker: 1, conga: 1 });
  const bars = [[34, 'Am9', 2], [36, 'Fmaj9', 2], [38, 'Cmaj9', 1], [39, 'G6', 1]];
  for (const [t0, ch, d] of bars) {
    bassBar(t0, CH[ch].bass, BPAT2, { vel: 1.2, cutoff: 3400, cutoffEnd: 400 });
    stabBar(t0, ch, { vel: 1.1 });
    padChord(t0, ch, d, 0.9);
  }
  playHookPluck(34.0, { vel: 1.1 });
  leadLine(34.0, hookEvents(34.0, 1, 0), { glide: 0.04, vibrato: 0.008, cutoff: 5000 });
  leadLine(34.0, hookEvents(34.0, 1, 12), { glide: 0.04, vibrato: 0.006, cutoff: 5200 });
  // R H Y T H M stutter edits 34.5 - 36
  const RHY = [['A4', -0.4], ['C5', -0.2], ['D5', 0.0], ['E5', 0.2], ['G5', 0.4], ['A5', 0.5]];
  for (let k = 0; k < 6; k++) {
    const t = 34.5 + k * 0.25;
    for (let g = 0; g < 4; g++) pluck(t + g * 0.055, note(RHY[k][0]), 0.05, 0.5, RHY[k][1], { decay: 0.05 });
  }
  // stacked harmonies 38 - 40
  for (const [t0, ch] of [[38, 'Cmaj9'], [39, 'G6']]) {
    stab(t0, CH[ch].stab, 1.8, 0.7, { cutoff: 6000, cutoffEnd: 1500 });
    stab(t0 + 0.5, CH[ch].stab, 1.4, 0.5, { cutoff: 5000, cutoffEnd: 1200 });
  }
  for (let k = 0; k < 8; k++) tom(39.0 + k * 0.125, 220 - k * 14, 0.5 + k * 0.06, (k % 2 ? 0.3 : -0.3));
  for (let k = 0; k < 16; k++) snare(39.5 + k * 0.03125, 0.4 + k * 0.03, 0);
  noiseSweep(39.0, 1.0, 400, 10000, 1.0, 0.5, 0, 'up');
  crash(39.9, 0.8, 0, true);
}
function renderEnd() {                                      // 40 - 45
  kick(40.0, 1.3, 0);
  crash(40.0, 1.1, 0, false);
  stab(40.0, CH['Cmaj9'].stab, 2.5, 1.0, { cutoff: 7000, cutoffEnd: 1800 });
  subDrop(40.0, 0.8, 60, 32, 1.5);
  rhodesChord(40.0, 'Cmaj9', 2.0, 0.9);
  padChord(40.0, 'Cmaj9', 2.0, 0.9);
  rhodesChord(42.0, 'Fmaj9/C', 1.5, 0.85);
  padChord(42.0, 'Fmaj9/C', 1.5, 0.85);
  rhodesChord(43.5, 'Cmaj9', 1.5, 0.9);
  padChord(43.5, 'Cmaj9', 1.5, 0.9);
  // 10 soft rising plucks (name letters)
  const letters = ['A4', 'C5', 'D5', 'E5', 'G5', 'A5', 'C6', 'D6', 'E6', 'G6'];
  for (let k = 0; k < 10; k++) {
    const t = 41.5 + k * 0.06;
    pluck(t, note(letters[k]), 1.2, 0.35, -0.5 + k * 0.11, { decay: 0.5 });
    paper(t, 0.08, 0.25, -0.5 + k * 0.11);
  }
  // soft hook reprise, slowed
  const evs = hookEvents(41.0, 0.8, 0, 16);
  for (const ev of evs) rhodes(ev.t, [ev.f], ev.d * 1.6, 0.4, {});
  playHookPluck(41.0, { vel: 0.3, speed: 0.8, steps: 16 });
  shimmer(42.8, 1.6, 0.5, 0.2);
  // needle lift click 44.6
  const len = Math.round(0.06 * SR);
  clearS(len);
  const hp = new BQ(); hp.set('high', 1800, 0.7);
  for (let i = 0; i < len; i++) {
    const v = hp.process(rn()) * Math.exp(-i / (SR * 0.006));
    SL[i] = v; SRr[i] = v;
  }
  addFx(44.6, len, 0.8, 0.1);
  vinyl(40, 45, 0.9);
}

/* ========================= 11. RENDER: FX ================================= */
function renderFx() {
  vinyl(0, 1.0, 1.0);
  vinyl(0, 45, 0.10);
  needleDrop(0.35, 1.0);
  noiseSweep(0.5, 0.8, 4000, 300, 0.8, 0.5, 0, 'down');   // whoosh down
  tonearmClick(4.0, 0.8);
  noiseSweep(4.2, 0.8, 300, 6000, 1.0, 0.6, 0, 'up');     // suction riser
  impact(5.0, 1.0, 0);
  boing(5.0, 220, 0.7, -0.3); boing(5.125, 277, 0.7, 0.3);
  boing(5.25, 330, 0.7, -0.2); boing(5.375, 440, 0.7, 0.2);
  for (let k = 0; k < 16; k++) tick(5.75 + k * 0.0625, 0.35, (k % 2 ? 0.3 : -0.3));
  for (const t of [6.0, 6.25, 6.5, 6.75, 7.0]) pop(t, 330 + (t - 6) * 400, 0.6, 0.2);
  noiseSweep(7.5, 0.25, 5000, 800, 1.0, 0.5, 0, 'down');  // swipe
  impact(7.5, 0.7, 0);
  for (const t of [8.0, 8.25, 8.5, 8.75, 9.0]) zip(t, 0.5, (t * 2 % 2) - 1);
  noiseSweep(9.25, 0.75, 400, 9000, 1.0, 0.55, 0, 'up');  // zoom riser
  subDrop(10.0, 0.9, 80, 28, 1.2);                          // sub drop
  shimmer(10.0, 1.0, 0.4, 0);                               // rings flutter
  for (let k = 0; k < 28; k++) {                            // marimba blips up
    const t = 10.7 + k * 0.0625;
    marimba(t, note(['A4', 'C5', 'D5', 'E5', 'G5', 'A5'][k % 6]) * (1 + k * 0.02), 0.4, -0.6 + 1.2 * (k / 28));
  }
  trainClatter(12.5, 2.0, 0.35);
  moonSplash(15.75, 0.8);
  impact(16.0, 0.9, 0);
  paper(18.5, 0.3, 0.6, 0);
  impact(18.5, 0.6, 0);
  for (let k = 0; k < 6; k++) pop(19.0 + k * 0.25, 260 + k * 60, 0.5, -0.4 + k * 0.16);
  spinWhoosh(21.4, 0.6, 0.7);
  whip(23.85, 0.7, 0.2);
  noiseSweep(23.85, 0.35, 6000, 500, 1.2, 0.5, 0, 'down');
  liquidMetal(25.5, 2.5, 0.7, 0);
  for (const t of [29.25, 29.5, 29.75, 30.0, 30.25, 30.5]) clank(t, 400 + (t - 29) * 300, 0.5, (t * 3 % 2) - 1);
  noiseSweep(33.2, 0.8, 300, 8000, 1.0, 0.6, 0, 'up');    // suction
  impact(34.0, 1.2, 0);
  whip(36.0, 0.7, -0.3); whip(37.0, 0.7, 0.3); whip(38.0, 0.7, 0);
  spiralSuction(39.2, 0.8, 0.8);
  impact(40.0, 1.2, 0);
  noiseSweep(41.2, 0.3, 3000, 8000, 0.8, 0.3, 0, 'up');   // line swish
  shimmer(42.8, 1.6, 0.5, 0.2);
}

/* ========================= 12. SIDECHAIN ================================== */
function buildDuck() {
  kickTimes.sort((a, b) => a - b);
  let d = 1, hold = 0, ki = 0;
  const rel = 1 - Math.exp(-1 / (SR * 0.18));
  for (let i = 0; i < N; i++) {
    while (ki < kickTimes.length && kickTimes[ki] * SR <= i) { d = 0.25; hold = Math.round(SR * 0.003); ki++; }
    if (hold > 0) { hold--; d += (0.25 - d) * 0.25; }
    else d += (1 - d) * rel;
    duck[i] = d;
  }
}

/* ========================= 13. EFFECTS ==================================== */
function lpSweep(L, R, t0, t1, f0, f1) {
  const s0 = Math.max(0, Math.round(t0 * SR)), s1 = Math.min(N, Math.round(t1 * SR));
  if (s1 <= s0) return;
  let aL = 0, bL = 0, aR = 0, bR = 0;
  for (let i = s0; i < s1; i++) {
    const u = (i - s0) / (s1 - s0);
    const fc = clamp(f0 * Math.pow(f1 / f0, u), 60, 20000);
    const a = 1 - Math.exp(-TAU * fc / SR);
    let vl = L[i], vr = R[i];
    aL += a * (vl - aL); vl = aL; aL += a * (vl - aL);
    aR += a * (vr - aR); vr = aR; aR += a * (vr - aR);
    L[i] = vl; R[i] = vr;
  }
}
function runChorus() {
  const base = Math.round(0.011 * SR), depth = Math.round(0.004 * SR);
  const size = base + depth + 4;
  const bL = new Float32Array(size), bR = new Float32Array(size);
  let w = 0;
  for (let i = 0; i < N; i++) {
    const l = B.pL[i], r = B.pR[i];
    bL[w] = l; bR[w] = r;
    const ph = TAU * 0.6 * i / SR;
    const d1 = base + depth * Math.sin(ph);
    const d2 = base + depth * Math.sin(ph + 2.1);
    let p1 = w - d1; p1 -= Math.floor(p1 / size) * size;
    let p2 = w - d2; p2 -= Math.floor(p2 / size) * size;
    const i1 = p1 | 0, f1 = p1 - i1, i2 = p2 | 0, f2 = p2 - i2;
    const rL = bL[i1] + (bL[(i1 + 1) % size] - bL[i1]) * f1;
    const rR = bR[i2] + (bR[(i2 + 1) % size] - bR[i2]) * f2;
    B.mL[i] += l * 0.45 + rL * 0.6 + rR * 0.25;
    B.mR[i] += r * 0.45 + rR * 0.6 + rL * 0.25;
    w = (w + 1) % size;
  }
}
function runDelay() {
  const d = Math.round(0.375 * SR);                        // dotted eighth
  const bL = new Float32Array(d + 1), bR = new Float32Array(d + 1);
  let iL = 0, iR = 0, fbl = 0, fbr = 0;
  const fb = 0.38, g = 0.55;
  const a = 1 - Math.exp(-TAU * 4200 / SR);
  for (let i = 0; i < N; i++) {
    const s = B.dly[i] * g;
    const l = bL[iL], r = bR[iR];
    fbl += a * (r - fbl); fbr += a * (l - fbr);
    bL[iL] = s + fbl * fb;
    bR[iR] = fbr * fb;
    iL++; if (iL > d) iL = 0;
    iR++; if (iR > d) iR = 0;
    B.mL[i] += l * 0.5; B.mR[i] += r * 0.5;
  }
}
function runReverb() {
  const LEN = [1379, 1723, 1913, 2111, 2411, 2657, 2963, 3299];
  const lines = LEN.map(l => new Float32Array(l));
  const idx = new Int32Array(8);
  const lp = new Float64Array(8);
  const out = new Float64Array(8);
  const damp = 0.22, fb = 0.86, sc = fb / Math.sqrt(8);
  const panL = [-0.7, -0.4, -0.15, 0.1, 0.35, 0.6, 0.8, 0.0];
  const panR = [0.7, 0.4, 0.15, -0.1, -0.35, -0.6, -0.8, 0.0];
  for (let i = 0; i < N; i++) {
    const inp = B.rev[i] * 0.5;
    for (let j = 0; j < 8; j++) {
      const b = lines[j], p = idx[j];
      const v = b[p];
      lp[j] += damp * (v - lp[j]);
      out[j] = v;
    }
    let a0 = lp[0], a1 = lp[1], a2 = lp[2], a3 = lp[3], a4 = lp[4], a5 = lp[5], a6 = lp[6], a7 = lp[7];
    let t0 = a0 + a1, t1 = a0 - a1, t2 = a2 + a3, t3 = a2 - a3, t4 = a4 + a5, t5 = a4 - a5, t6 = a6 + a7, t7 = a6 - a7;
    let b0 = t0 + t2, b1 = t1 + t3, b2 = t0 - t2, b3 = t1 - t3, b4 = t4 + t6, b5 = t5 + t7, b6 = t4 - t6, b7 = t5 - t7;
    let c0 = (b0 + b4) * sc + inp, c1 = (b1 + b5) * sc + inp, c2 = (b2 + b6) * sc + inp, c3 = (b3 + b7) * sc + inp;
    let c4 = (b0 - b4) * sc + inp, c5 = (b1 - b5) * sc + inp, c6 = (b2 - b6) * sc + inp, c7 = (b3 - b7) * sc + inp;
    const c = [c0, c1, c2, c3, c4, c5, c6, c7];
    for (let j = 0; j < 8; j++) {
      const b = lines[j], p = idx[j];
      b[p] = c[j];
      idx[j] = (p + 1 >= LEN[j]) ? 0 : p + 1;
    }
    let l = 0, r = 0;
    for (let j = 0; j < 8; j++) { l += out[j] * panL[j]; r += out[j] * panR[j]; }
    const d = duck[i];
    B.mL[i] += l * 0.5 * d; B.mR[i] += r * 0.5 * d;
  }
}

/* ========================= 14. MASTER ===================================== */
function measureLufs(L, R, t0, t1) {
  const s0 = Math.round(t0 * SR), s1 = Math.round(t1 * SR);
  const shL = new BQ(), shR = new BQ(), hpL = new BQ(), hpR = new BQ();
  shL.set('highshelf', 1500, 0.707, 4.0); shR.set('highshelf', 1500, 0.707, 4.0);
  hpL.set('high', 38, 0.505); hpR.set('high', 38, 0.505);
  const block = Math.round(0.4 * SR);
  const blocks = [];
  let acc = 0, cnt = 0;
  for (let i = s0; i < s1; i++) {
    const l = hpL.process(shL.process(L[i]));
    const r = hpR.process(shR.process(R[i]));
    acc += l * l + r * r; cnt++;
    if (cnt === block) { blocks.push(acc / (block * 2)); acc = 0; cnt = 0; }
  }
  if (!blocks.length) return -60;
  let total = 0; for (const b of blocks) total += b; total /= blocks.length;
  const gate = total * 0.1;
  let gs = 0, gn = 0;
  for (const b of blocks) if (b > gate) { gs += b; gn++; }
  if (!gn) return -60;
  return -0.691 + 10 * Math.log10(gs / gn);
}
function writeWav(file, L, R) {
  const n = L.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const l = clamp(L[i], -1, 1), r = clamp(R[i], -1, 1);
    buf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(r * 32767), 46 + i * 4);
  }
  fs.writeFileSync(file, buf);
}

/* ========================= 15. MAIN ======================================= */
function main() {
  const out = process.argv[2] || 'out.wav';
  const t0 = Date.now();

  /* ---- drums first (collect kick times for sidechain) ---- */
  renderIntro();
  renderGroove();
  renderDrop1();
  renderNight();
  renderDrop2();
  renderGuitar();
  renderChrome();
  renderDrop3();
  renderEnd();
  buildDuck();

  /* ---- tonal + fx (ducked) ---- */
  TONAL = true;
  renderTonal();

  renderFx();

  /* ---- filter sweeps ---- */
  lpSweep(B.dL, B.dR, 1, 5, 1800, 18000);
  lpSweep(B.mL, B.mR, 1, 5, 1800, 18000);
  lpSweep(B.dL, B.dR, 15, 16, 1500, 16000);
  lpSweep(B.mL, B.mR, 15, 16, 1500, 16000);
  lpSweep(B.dL, B.dR, 25.5, 28, 12000, 900);
  lpSweep(B.mL, B.mR, 25.5, 28, 12000, 1200);
  lpSweep(B.dL, B.dR, 21.4, 22, 12000, 800);
  lpSweep(B.mL, B.mR, 21.4, 22, 12000, 900);

  /* ---- 60 ms suction gaps ---- */
  suckGap(4.94, 5.0);
  suckGap(21.94, 22.0);
  suckGap(33.94, 34.0);

  /* ---- effects ---- */
  runChorus();
  runDelay();
  runReverb();

  /* ---- master sum ---- */
  const ML = new Float32Array(N), MR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    ML[i] = B.dL[i] * 0.92 + B.bas[i] * 0.88 + B.mL[i] * 0.80 + B.fL[i] * 0.55;
    MR[i] = B.dR[i] * 0.92 + B.bas[i] * 0.88 + B.mR[i] * 0.80 + B.fR[i] * 0.55;
  }
  /* high-pass 25 Hz + 80 Hz mono */
  const hp = new BQ(); hp.set('high', 25, 0.707);
  const lpL = new BQ(), lpR = new BQ();
  lpL.set('low', 80, 0.707); lpR.set('low', 80, 0.707);
  for (let i = 0; i < N; i++) {
    let l = hp.process(ML[i]), r = hp.process(MR[i]);
    const ll = lpL.process(l), rr = lpR.process(r);
    const low = (ll + rr) * 0.5;
    ML[i] = l - ll + low; MR[i] = r - rr + low;
  }
  /* glue compression */
  {
    let det = 0;
    const atk = 1 - Math.exp(-1 / (SR * 0.008)), rel = 1 - Math.exp(-1 / (SR * 0.18));
    const thrDb = -18, knee = 6, ratio = 2;
    for (let i = 0; i < N; i++) {
      const a = Math.max(Math.abs(ML[i]), Math.abs(MR[i]));
      det += (a - det) * (a > det ? atk : rel);
      const lvl = 20 * Math.log10(det + 1e-9);
      let g = 1;
      if (lvl > thrDb - knee / 2) {
        const x = lvl - thrDb + knee / 2;
        const y = x < knee ? (x * x) / (2 * knee) : x - knee / 2;
        g = Math.pow(10, -(y * (1 - 1 / ratio)) / 20);
      }
      ML[i] *= g; MR[i] *= g;
    }
  }
  /* loudness normalise to -12.5 LUFS (energetic parts) */
  const lufs = measureLufs(ML, MR, 5, 40);
  const gain = dbv(-12.5 - lufs);
  /* arrangement dynamics: the verses sit back so that the drops arrive */
  const RIDE = [[0, .90], [1, .80], [4.2, .86], [5, 1], [9.9, 1], [10.4, .70], [14, .74], [16, 1], [22, 1],
                [25.4, .92], [28, .72], [31, .76], [33.9, .92], [34, 1], [40, 1], [40.8, .78], [45, .70]];
  for (let i = 0, k = 0; i < N; i++) {
    const t = i / SR;
    while (k < RIDE.length - 2 && t >= RIDE[k + 1][0]) k++;
    const g = gain * lerp(RIDE[k][1], RIDE[k + 1][1], clamp((t - RIDE[k][0]) / (RIDE[k + 1][0] - RIDE[k][0]), 0, 1));
    ML[i] *= g; MR[i] *= g;
  }
  /* gentle soft clip */
  for (let i = 0; i < N; i++) {
    ML[i] = Math.tanh(ML[i] * 1.08) / 1.08;
    MR[i] = Math.tanh(MR[i] * 1.08) / 1.08;
  }
  /* look-ahead limiter to -1 dBFS */
  {
    const ceil = dbv(-1.0);
    const TRIM = dbv(-1.4);        // headroom, so that AAC and MP3 encoding never overshoot
    const LA = Math.round(0.005 * SR);
    const g = new Float32Array(N);
    let env = 1;
    const atk = 1 - Math.exp(-1 / (SR * 0.0005)), rel = 1 - Math.exp(-1 / (SR * 0.08));
    for (let i = 0; i < N; i++) {
      const p = Math.max(Math.abs(ML[i]), Math.abs(MR[i]));
      const target = p > ceil ? ceil / p : 1;
      if (target < env) env += (target - env) * atk;
      else env += (target - env) * rel;
      g[i] = env;
    }
    for (let i = 0; i < N; i++) {
      const gg = g[Math.min(N - 1, i + LA)] * TRIM;
      ML[i] *= gg; MR[i] *= gg;
    }
  }
  /* fade last 0.25 s to exactly zero */
  {
    const fs0 = N - Math.round(0.25 * SR);
    for (let i = fs0; i < N; i++) {
      const u = (i - fs0) / (N - 1 - fs0);
      const e = 0.5 * (1 + Math.cos(Math.PI * u));
      ML[i] *= e; MR[i] *= e;
    }
    ML[N - 1] = 0; MR[N - 1] = 0;
  }
  writeWav(out, ML, MR);

  /* ---- report ---- */
  const secs = [[0, 1, 'intro'], [1, 5, 'groove'], [5, 10, 'drop1'], [10, 16, 'night'],
                [16, 22, 'drop2'], [22, 28, 'guitar'], [28, 34, 'chrome'], [34, 40, 'drop3'], [40, 45, 'end']];
  console.log('=== NEON NEEDLE · ' + out + ' · ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s ===');
  let gpeak = 0;
  for (const [a, b, name] of secs) {
    const s0 = Math.round(a * SR), s1 = Math.round(b * SR);
    let pk = 0, sum = 0;
    for (let i = s0; i < s1; i++) {
      const l = Math.abs(ML[i]), r = Math.abs(MR[i]);
      if (l > pk) pk = l; if (r > pk) pk = r;
      sum += ML[i] * ML[i] + MR[i] * MR[i];
    }
    const rms = Math.sqrt(sum / ((s1 - s0) * 2));
    if (pk > gpeak) gpeak = pk;
    console.log(name.padEnd(8) + ' ' + a.toFixed(1).padStart(5) + '-' + b.toFixed(1).padEnd(5) +
      '  peak ' + (20 * Math.log10(pk + 1e-9)).toFixed(2).padStart(7) + ' dBFS' +
      '   rms ' + (20 * Math.log10(rms + 1e-9)).toFixed(2).padStart(7) + ' dBFS');
  }
  console.log('global peak ' + (20 * Math.log10(gpeak + 1e-9)).toFixed(2) + ' dBFS' +
    '   integrated (5-40s) ' + measureLufs(ML, MR, 5, 40).toFixed(2) + ' LUFS');
}
function suckGap(a, b) {
  const s0 = Math.round(a * SR), s1 = Math.round(b * SR);
  for (let i = s0; i < s1; i++) {
    const u = (i - s0) / (s1 - s0);
    const e = 0.02 + 0.98 * Math.pow(1 - u, 2);
    B.dL[i] *= e; B.dR[i] *= e; B.bas[i] *= e; B.mL[i] *= e; B.mR[i] *= e; B.fL[i] *= e; B.fR[i] *= e;
  }
}
/* tonal pass — rendered after duck is built so sidechain is accurate */
function renderTonal() {
  /* groove 1-5 */
  for (let b = 0; b < 2; b++) {
    const t0 = 1 + b * 2, ch = chordAt(t0 + 0.01);
    bassBar(t0, CH[ch].bass, BPAT, { vel: 0.9 });
    stabBar(t0, ch, { vel: 0.8 });
    padChord(t0, ch, 2.0, 0.7);
    rhodesChord(t0, ch, 1.9, 0.5);
  }
  bassBar(4, CH['E7sus4'].bass, BPAT, { vel: 0.9, cutoff: 3000 });
  stabBar(4, 'E7sus4', { vel: 0.8 });
  padChord(4, 'E7sus4', 1.0, 0.7);
  /* drop 1 */
  for (const [t0, ch, d] of [[5, 'Am9', 1], [6, 'Fmaj9', 2], [8, 'G6', 1], [9, 'E7#9', 1]]) {
    bassBar(t0, CH[ch].bass, BPAT, { vel: 1 });
    stabBar(t0, ch, { vel: 1 });
    padChord(t0, ch, d, 0.8);
  }
  playHookPluck(5.0, { vel: 1.1 });
  playHookPluck(9.0, { vel: 0.9, steps: 16 });
  leadLine(5.0, hookEvents(5.0, 1, 12), { glide: 0.04, vibrato: 0.005, cutoff: 4200 });
  /* night */
  for (const [t0, ch, d] of [[10, 'Am9', 2], [12, 'Fmaj9', 2], [14, 'Cmaj9', 1], [15, 'G6', 1]]) {
    bassBar(t0, CH[ch].bass, BPATLONG, { vel: 0.8, cutoff: 1400, cutoffEnd: 260 });
    padChord(t0, ch, d, 1.0);
    rhodesChord(t0, ch, d * 0.95, 0.85);
    arpRun(t0, ch, d, 0.55);
  }
  playHookPluck(10.0, { vel: 0.6, oct: 12, steps: 16 });
  playHookPluck(14.0, { vel: 0.5, oct: 12, steps: 16 });
  /* drop 2 */
  for (const [t0, ch, d] of [[16, 'Am9', 2], [18, 'Fmaj9', 2], [20, 'Dm9', 1], [21, 'E7#9', 1]]) {
    bassBar(t0, CH[ch].bass, BPAT2, { vel: 1.15, cutoff: 3200, cutoffEnd: 380 });
    stabBar(t0, ch, { vel: 1.05 });
    padChord(t0, ch, d, 0.85);
  }
  playHookPluck(16.0, { vel: 1.1 });
  leadLine(16.0, hookEvents(16.0, 1, 0), { glide: 0.05, vibrato: 0.007, cutoff: 4500 });
  for (let k = 0; k < 4; k++) {
    ks(19.0 + k * 0.125, note('A2'), 0.16, 0.7, -0.2, { pick: 0.3, drive: 2.6 });
    ks(19.0 + k * 0.125, note('E3'), 0.16, 0.5, 0.2, { pick: 0.3, drive: 2.6 });
  }
  saxLick(19.25, [
    { t: 19.25, f: note('A4'), d: 0.12 }, { t: 19.375, f: note('C5'), d: 0.12 },
    { t: 19.5, f: note('E5'), d: 0.15 }, { t: 19.65, f: note('D5'), d: 0.12 },
    { t: 19.77, f: note('C5'), d: 0.2 }
  ], 0.6, 0.15);
  brassStab(19.5, ['A3', 'C4', 'E4'], 0.3, 0.8, 0);
  for (let k = 0; k < 4; k++) arpNote(19.75 + k * 0.0625, note(['A4', 'C5', 'E5', 'A5'][k]), 0.09, 0.6, -0.4 + k * 0.25);
  violin(20.0, note('E5'), 0.5, 0.5, 0.2);
  vocoderAh(20.5, note('A3'), 0.22, 0.7, 0);
  /* guitar */
  for (const [t0, ch, d] of [[22, 'Am9', 2], [24, 'Fmaj9', 2], [26, 'G6', 1], [27, 'E7#9', 1]]) {
    bassBar(t0, CH[ch].bass, BPAT, { vel: 0.95 });
    padChord(t0, ch, d, 0.9);
    rhodesChord(t0, ch, d * 0.9, 0.6);
  }
  ks(22.0, note('A2'), 1.6, 0.9, -0.25, { pick: 0.28, drive: 2.8, decay: Math.exp(-1 / (SR * 1.6)) });
  ks(22.0, note('E3'), 1.6, 0.7, 0.25, { pick: 0.28, drive: 2.8, decay: Math.exp(-1 / (SR * 1.6)) });
  ks(22.0, note('A3'), 1.6, 0.5, 0.0, { pick: 0.28, drive: 2.8, decay: Math.exp(-1 / (SR * 1.6)) });
  for (const s0 of [23.0, 23.5]) {
    const ch = ['A2', 'E3', 'A3', 'C4', 'E4'];
    for (let k = 0; k < ch.length; k++) ks(s0 + k * 0.012, note(ch[k]), 1.2, 0.55, -0.5 + k * 0.25, { pick: 0.25, drive: 2.4 });
  }
  for (const [n, t] of [['A4', 24.0], ['C5', 24.25], ['D5', 24.5], ['E5', 24.75], ['G5', 25.0], ['E5', 25.25]])
    ks(t, note(n), 0.3, 0.8, 0.1, { pick: 0.2, drive: 2.6, vibrato: 0.004 });
  ks(25.5, note('A4'), 2.5, 0.9, 0.0, { pick: 0.2, drive: 2.8, bend: 12, bendTime: 1.0, vibrato: 0.006, flange: 0.5, decay: Math.exp(-1 / (SR * 2.2)) });
  playHookPluck(22.0, { vel: 0.35 });
  /* chrome */
  for (const [t0, ch, d] of [[28, 'Fmaj9', 2], [30, 'Cmaj9/E', 2], [32, 'Dm9', 1], [33, 'E7#9', 1]]) {
    bassBar(t0, CH[ch].bass, BPATLONG, { vel: 0.9, cutoff: 1800, cutoffEnd: 200 });
    padChord(t0, ch, d, 1.0);
    rhodesChord(t0, ch, d * 0.9, 0.5);
  }
  subDrop(28.0, 0.5, 48, 30, 2.0);
  subDrop(30.0, 0.5, 48, 30, 2.0);
  subDrop(32.0, 0.5, 48, 30, 2.0);
  for (let k = 0; k < 24; k++) {
    const t = 28.0 + k * 0.25;
    const arp = CH[chordAt(t + 0.01)].arp;
    fmBell(t, note(arp[k % arp.length]) * 2, 1.2, 0.35, Math.sin(TAU * k / 8));
  }
  /* drop 3 */
  for (const [t0, ch, d] of [[34, 'Am9', 2], [36, 'Fmaj9', 2], [38, 'Cmaj9', 1], [39, 'G6', 1]]) {
    bassBar(t0, CH[ch].bass, BPAT2, { vel: 1.2, cutoff: 3400, cutoffEnd: 400 });
    stabBar(t0, ch, { vel: 1.1 });
    padChord(t0, ch, d, 0.9);
  }
  playHookPluck(34.0, { vel: 1.1 });
  leadLine(34.0, hookEvents(34.0, 1, 0), { glide: 0.04, vibrato: 0.008, cutoff: 5000 });
  leadLine(34.0, hookEvents(34.0, 1, 12), { glide: 0.04, vibrato: 0.006, cutoff: 5200 });
  const RHY = [['A4', -0.4], ['C5', -0.2], ['D5', 0.0], ['E5', 0.2], ['G5', 0.4], ['A5', 0.5]];
  for (let k = 0; k < 6; k++) {
    const t = 34.5 + k * 0.25;
    for (let g = 0; g < 4; g++) pluck(t + g * 0.055, note(RHY[k][0]), 0.05, 0.5, RHY[k][1], { decay: 0.05 });
  }
  for (const [t0, ch] of [[38, 'Cmaj9'], [39, 'G6']]) {
    stab(t0, CH[ch].stab, 1.8, 0.7, { cutoff: 6000, cutoffEnd: 1500 });
    stab(t0 + 0.5, CH[ch].stab, 1.4, 0.5, { cutoff: 5000, cutoffEnd: 1200 });
  }
  /* end */
  stab(40.0, CH['Cmaj9'].stab, 2.5, 1.0, { cutoff: 7000, cutoffEnd: 1800 });
  subDrop(40.0, 0.8, 60, 32, 1.5);
  rhodesChord(40.0, 'Cmaj9', 2.0, 0.9);
  padChord(40.0, 'Cmaj9', 2.0, 0.9);
  rhodesChord(42.0, 'Fmaj9/C', 1.5, 0.85);
  padChord(42.0, 'Fmaj9/C', 1.5, 0.85);
  rhodesChord(43.5, 'Cmaj9', 1.5, 0.9);
  padChord(43.5, 'Cmaj9', 1.5, 0.9);
  const letters = ['A4', 'C5', 'D5', 'E5', 'G5', 'A5', 'C6', 'D6', 'E6', 'G6'];
  for (let k = 0; k < 10; k++) {
    const t = 41.5 + k * 0.06;
    pluck(t, note(letters[k]), 1.2, 0.35, -0.5 + k * 0.11, { decay: 0.5 });
    paper(t, 0.08, 0.25, -0.5 + k * 0.11);
  }
  const evs = hookEvents(41.0, 0.8, 0, 16);
  for (const ev of evs) rhodes(ev.t, [ev.f], ev.d * 1.6, 0.4, {});
  playHookPluck(41.0, { vel: 0.3, speed: 0.8, steps: 16 });
}
main();
