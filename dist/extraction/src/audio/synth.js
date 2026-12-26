/* LAST EXTRACTION — procedural sound synthesis.
 * Pure DSP, no Web Audio, no browser APIs. Runs in Node 22.
 * Deterministic: every sound is seeded from its name.
 * Export: synth(name, sampleRate=44100) -> Float32Array (mono, peak-normalised,
 *         DC-free, faded ends, no clicks)
 *         SOUNDS  { name: {loop, gain, ref, max, bus, verb} }
 */

const TAU = Math.PI * 2;
const PI = Math.PI;

/* ------------------------------------------------------------------ */
/* deterministic RNG                                                   */
/* ------------------------------------------------------------------ */

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Rng {
  constructor(seed) { this.s = (seed >>> 0) || 1; }
  next() {
    let x = this.s;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    this.s = x;
    return x / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return a + Math.floor(this.next() * (b - a + 1)); }
  chance(p) { return this.next() < p; }
  gauss() { return (this.next() + this.next() + this.next() + this.next() - 2) * 1.2; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
}

function hash(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* ------------------------------------------------------------------ */
/* noise sources                                                       */
/* ------------------------------------------------------------------ */

function white(rng, n) {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = rng.next() * 2 - 1;
  return b;
}

function pink(rng, n) {
  const b = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = rng.next() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    b6 = w * 0.115926;
    b[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
  }
  return b;
}

function brown(rng, n) {
  const b = new Float32Array(n);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = rng.next() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    b[i] = last * 3.5;
  }
  return b;
}

/* ------------------------------------------------------------------ */
/* filters (block coefficient update every 32 samples)                 */
/* ------------------------------------------------------------------ */

function biquad(buf, sr, type, fAt, q, gainDb) {
  if (typeof fAt === 'number') { const v = fAt; fAt = () => v; }
  const n = buf.length, B = 32;
  const qv = Math.max(0.0001, q == null ? 0.707 : q);
  const A = Math.pow(10, (gainDb || 0) / 40);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  for (let i = 0; i < n; i += B) {
    const t = i / sr;
    let f = fAt(t);
    if (!(f > 0)) f = 10;
    if (f > sr * 0.45) f = sr * 0.45;
    if (f < 5) f = 5;
    const w0 = TAU * f / sr, cs = Math.cos(w0), sn = Math.sin(w0);
    const alpha = sn / (2 * qv);
    let a0;
    if (type === 'lp') { b0 = (1 - cs) * 0.5; b1 = 1 - cs; b2 = (1 - cs) * 0.5; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
    else if (type === 'hp') { b0 = (1 + cs) * 0.5; b1 = -(1 + cs); b2 = (1 + cs) * 0.5; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
    else if (type === 'bp') { b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
    else if (type === 'notch') { b0 = 1; b1 = -2 * cs; b2 = 1; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha; }
    else { b0 = 1 + alpha * A; b1 = -2 * cs; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cs; a2 = 1 - alpha / A; }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    const end = Math.min(n, i + B);
    for (let j = i; j < end; j++) {
      const x = buf[j];
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      buf[j] = y;
    }
  }
  return buf;
}

function onePole(buf, sr, fAt, mode) {
  if (typeof fAt === 'number') { const v = fAt; fAt = () => v; }
  const n = buf.length, B = 32;
  let y = 0;
  for (let i = 0; i < n; i += B) {
    const t = i / sr;
    let f = fAt(t);
    if (!(f > 0)) f = 10;
    if (f > sr * 0.45) f = sr * 0.45;
    const a = 1 - Math.exp(-TAU * f / sr);
    const end = Math.min(n, i + B);
    for (let j = i; j < end; j++) {
      const x = buf[j];
      y += a * (x - y);
      buf[j] = mode === 'hp' ? x - y : y;
    }
  }
  return buf;
}

function svf(buf, sr, fAt, q, type) {
  if (typeof fAt === 'number') { const v = fAt; fAt = () => v; }
  const n = buf.length, B = 32;
  let low = 0, band = 0;
  for (let i = 0; i < n; i += B) {
    const t = i / sr;
    let f = fAt(t);
    if (!(f > 0)) f = 10;
    if (f > sr * 0.24) f = sr * 0.24;
    const g = Math.tan(PI * f / sr);
    const damp = 1 / Math.max(0.001, q == null ? 0.7 : q);
    const end = Math.min(n, i + B);
    for (let j = i; j < end; j++) {
      const high = buf[j] - damp * band - low;
      low += g * band;
      band += g * high;
      buf[j] = type === 'lp' ? low : type === 'bp' ? band : high;
    }
  }
  return buf;
}

function shape(buf, amount) {
  const n = buf.length;
  for (let i = 0; i < n; i++) buf[i] = Math.tanh(buf[i] * amount);
  return buf;
}

/* ------------------------------------------------------------------ */
/* envelopes                                                           */
/* ------------------------------------------------------------------ */

function adsr(buf, sr, a, d, s, r, peak) {
  const n = buf.length;
  const na = Math.max(1, Math.floor(a * sr));
  const nd = Math.max(1, Math.floor(d * sr));
  const nr = Math.max(1, Math.floor(r * sr));
  const pk = peak == null ? 1 : peak;
  for (let i = 0; i < n; i++) {
    let e;
    if (i < na) e = i / na;
    else if (i < na + nd) e = 1 - (1 - s) * (i - na) / nd;
    else if (i < n - nr) e = s;
    else e = s * Math.max(0, (n - i) / nr);
    buf[i] *= e * pk;
  }
  return buf;
}

function expEnv(buf, sr, tau, attack) {
  const n = buf.length;
  const na = Math.max(1, Math.floor((attack == null ? 0.001 : attack) * sr));
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const e = i < na ? i / na : Math.exp(-(t - attack) / tau);
    buf[i] *= e;
  }
  return buf;
}

/* ------------------------------------------------------------------ */
/* Schroeder reverb (4 damped combs + 2 allpass)                       */
/* ------------------------------------------------------------------ */

function comb(buf, sr, delaySec, fb, damp, out) {
  const d = Math.max(1, Math.floor(delaySec * sr));
  const line = new Float32Array(d);
  let idx = 0, lp = 0;
  const n = buf.length;
  for (let i = 0; i < n; i++) {
    const y = line[idx];
    lp += damp * (y - lp);
    line[idx] = buf[i] + fb * lp;
    out[i] += y;
    idx++; if (idx >= d) idx = 0;
  }
}

function allpass(buf, sr, delaySec, g) {
  const d = Math.max(1, Math.floor(delaySec * sr));
  const xl = new Float32Array(d);
  const yl = new Float32Array(d);
  let xi = 0, yi = 0;
  const n = buf.length;
  for (let i = 0; i < n; i++) {
    const x = buf[i];
    const xd = xl[xi];
    const yd = yl[yi];
    const y = -g * x + xd + g * yd;
    xl[xi] = x; yl[yi] = y;
    buf[i] = y;
    xi++; if (xi >= d) xi = 0;
    yi++; if (yi >= d) yi = 0;
  }
}

function reverb(src, sr, opts) {
  const o = opts || {};
  const decay = o.decay == null ? 1.0 : o.decay;
  const mix = o.mix == null ? 0.3 : o.mix;
  const predelay = o.predelay == null ? 0.01 : o.predelay;
  const damp = o.damp == null ? 0.45 : o.damp;
  const tail = o.tail == null ? decay : o.tail;
  const n = src.length;
  const pre = Math.max(0, Math.floor(predelay * sr));
  const extra = Math.max(0, Math.floor(tail * sr));
  const total = n + pre + extra;
  const dry = new Float32Array(total);
  for (let i = 0; i < n; i++) dry[i + pre] = src[i];
  const wet = new Float32Array(total);
  const fb = Math.pow(10, -3 / (Math.max(0.05, decay) * sr));
  const tunings = [0.0297, 0.0371, 0.0411, 0.0437];
  const gains = [0.84, 0.82, 0.80, 0.78];
  for (let c = 0; c < 4; c++) {
    comb(dry, sr, tunings[c], fb * gains[c], damp, wet);
  }
  allpass(wet, sr, 0.005, 0.5);
  allpass(wet, sr, 0.0017, 0.5);
  const inv = 1 - mix;
  for (let i = 0; i < total; i++) dry[i] = dry[i] * inv + wet[i] * mix;
  return dry;
}

/* ------------------------------------------------------------------ */
/* modal resonators                                                    */
/* ------------------------------------------------------------------ */

function modal(buf, sr, modes, t0) {
  const n = buf.length;
  const start = Math.max(0, Math.floor((t0 || 0) * sr));
  for (let m = 0; m < modes.length; m++) {
    const md = modes[m];
    const w = TAU * md.f / sr;
    const cw = Math.cos(w), sw = Math.sin(w);
    const dec = Math.exp(-1 / (Math.max(0.001, md.d) * sr));
    let s = Math.sin(md.ph || 0), c = Math.cos(md.ph || 0);
    const g = md.g == null ? 1 : md.g;
    let env = 1;
    for (let i = start; i < n; i++) {
      buf[i] += s * env * g;
      const ns = s * cw + c * sw;
      c = c * cw - s * sw;
      s = ns;
      env *= dec;
      if (env < 1e-5) break;
    }
  }
  return buf;
}

/* ------------------------------------------------------------------ */
/* formant vocal tract (cascade of 5 two-pole resonators)              */
/* ------------------------------------------------------------------ */

function formants(buf, sr, F, BW, G) {
  const n = buf.length, B = 32, K = 5;
  const y1 = new Float64Array(K), y2 = new Float64Array(K);
  const a1 = new Float64Array(K), a2 = new Float64Array(K), gg = new Float64Array(K);
  for (let i = 0; i < n; i += B) {
    const t = i / sr;
    for (let k = 0; k < K; k++) {
      let f = F[k](t); if (!(f > 20)) f = 20;
      let bw = BW[k](t); if (!(bw > 10)) bw = 10;
      const r = Math.exp(-PI * bw / sr);
      const th = TAU * f / sr;
      a1[k] = 2 * r * Math.cos(th);
      a2[k] = -r * r;
      // Unit peak-gain normalisation of a two-pole resonator:
      //   |H(e^jth)| = gg / ((1-r) * |1 - r e^{-j2th}|)
      // so gg = (1-r) * |1 - r e^{-j2th}| places the formant peak at G.
      // The old (1-r)^2 gave a peak of only (1-r)/(2 sin th) ~ 0.01..0.03,
      // and five of those in cascade attenuated the glottal source by ~1e-14,
      // i.e. every formant voice came out digitally silent.
      const d = Math.sqrt(Math.max(1e-9, 1 - 2 * r * Math.cos(2 * th) + r * r));
      gg[k] = G[k](t) * (1 - r) * d;
    }
    const end = Math.min(n, i + B);
    for (let j = i; j < end; j++) {
      let x = buf[j];
      for (let k = 0; k < K; k++) {
        const y = gg[k] * x + a1[k] * y1[k] + a2[k] * y2[k];
        y2[k] = y1[k]; y1[k] = y; x = y;
      }
      buf[j] = x;
    }
  }
  // Even with unit peak gain per stage, five cascaded narrow resonators
  // attenuate by ~1e-5..1e-6 (each off-resonance stage costs 10..30 dB).
  // Restore a working level so the downstream drive / final normalisation
  // behave; the spectral shape is untouched by this single scale factor.
  let pk = 0;
  for (let i = 0; i < n; i++) { const v = buf[i] < 0 ? -buf[i] : buf[i]; if (v > pk) pk = v; }
  if (pk > 1e-9) {
    const g = 0.35 / pk;
    for (let i = 0; i < n; i++) buf[i] *= g;
  }
  return buf;
}

function glottalPulse(p) {
  const w = 0.4;
  let g = 0;
  if (p < w) g = 0.5 * (1 - Math.cos(TAU * p / w));
  const p2 = p - 0.5;
  if (p2 > 0 && p2 < 0.2) g -= 0.3 * 0.5 * (1 - Math.cos(TAU * p2 / 0.2));
  return g;
}

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

function kp(points) {
  return function (t) {
    if (t <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      if (t <= points[i][0]) {
        const t0 = points[i - 1][0], v0 = points[i - 1][1];
        const t1 = points[i][0], v1 = points[i][1];
        const u = (t - t0) / (t1 - t0);
        return v0 + (v1 - v0) * u;
      }
    }
    return points[points.length - 1][1];
  };
}

function constFn(v) { return function () { return v; }; }

function addClick(out, sr, rng, t0, gain, freq, q, dur) {
  const len = Math.max(4, Math.floor((dur == null ? 0.02 : dur) * sr));
  const nb = white(rng, len);
  biquad(nb, sr, 'bp', freq, q == null ? 1.5 : q);
  const st = Math.floor(t0 * sr);
  const n = out.length;
  const tau = (dur == null ? 0.02 : dur) * 0.25;
  for (let i = 0; i < len && st + i < n; i++) out[st + i] += nb[i] * Math.exp(-(i / sr) / tau) * gain;
}

function addTone(out, sr, t0, dur, f0, f1, gain, harm) {
  const len = Math.max(2, Math.floor(dur * sr));
  const st = Math.floor(t0 * sr);
  const n = out.length;
  let ph = 0;
  const h = harm || 0;
  for (let i = 0; i < len && st + i < n; i++) {
    const u = i / len;
    const f = f0 + (f1 - f0) * u;
    ph += TAU * f / sr;
    let v = Math.sin(ph);
    if (h) v += h * Math.sin(2 * ph);
    out[st + i] += v * Math.sin(PI * u) * gain;
  }
}

function addNoiseBurst(out, sr, rng, t0, dur, gain, type, f0, f1, q) {
  const len = Math.max(4, Math.floor(dur * sr));
  const nb = white(rng, len);
  const ff = f1 == null ? f0 : f1;
  biquad(nb, sr, type || 'bp', (t) => f0 + (ff - f0) * (t / dur), q == null ? 0.8 : q);
  const st = Math.floor(t0 * sr);
  const n = out.length;
  for (let i = 0; i < len && st + i < n; i++) {
    const u = i / len;
    out[st + i] += nb[i] * Math.sin(PI * u) * gain;
  }
}

function addGrain(out, sr, rng, t0, dur, gain, fn) {
  const len = Math.max(4, Math.floor(dur * sr));
  const scratch = new Float32Array(len);
  fn(scratch, sr, len, rng);
  const st = Math.floor(t0 * sr);
  const n = out.length;
  for (let i = 0; i < len && st + i < n; i++) out[st + i] += scratch[i] * gain;
}

function makeWave(kind, size) {
  size = size || 2048;
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const p = i / size;
    if (kind === 'saw') w[i] = 2 * p - 1;
    else if (kind === 'square') w[i] = p < 0.5 ? 1 : -1;
    else if (kind === 'tri') w[i] = 4 * Math.abs(p - 0.5) - 1;
    else w[i] = Math.sin(TAU * p);
  }
  return w;
}

/* ------------------------------------------------------------------ */
/* finalisation                                                        */
/* ------------------------------------------------------------------ */

function finalize(buf, sr, opts) {
  const o = opts || {};
  const n = buf.length;
  if (n === 0) return buf;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buf[i];
  mean /= n;
  for (let i = 0; i < n; i++) buf[i] -= mean;
  // Gentle high-pass at 18 Hz (removes DC drift).  One-pole HP derived from
  // the low-pass y += a * (x - y) with a = 1 - R / (1 + R) = 1 / (1 + R):
  //   y[n] = a * (y[n-1] + x[n] - x[n-1])
  // Using R / (1 + R) here (~0.0012 at 44.1 kHz) instead makes the filter a
  // differentiator (+6 dB/octave), which stripped the bass out of every
  // one-shot and left them hissing.
  const R = Math.tan(PI * 18 / sr);
  const a = 1 / (1 + R);
  let y = 0, x1 = 0;
  for (let i = 0; i < n; i++) {
    const x = buf[i];
    y = a * (y + x - x1);
    x1 = x;
    buf[i] = y;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) { const v = Math.abs(buf[i]); if (v > peak) peak = v; }
  const target = o.peak == null ? 0.9 : o.peak;
  if (peak > 1e-6) {
    const g = target / peak;
    for (let i = 0; i < n; i++) buf[i] *= g;
  }
  const fi = Math.min(n >> 1, Math.max(1, Math.floor((o.fadeIn == null ? 0.002 : o.fadeIn) * sr)));
  const fo = Math.min(n >> 1, Math.max(1, Math.floor((o.fadeOut == null ? 0.01 : o.fadeOut) * sr)));
  for (let i = 0; i < fi; i++) buf[i] *= i / fi;
  for (let i = 0; i < fo; i++) buf[n - 1 - i] *= i / fo;
  return buf;
}

function finalizeLoop(buf, sr) {
  const n = buf.length;
  if (n === 0) return buf;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buf[i];
  mean /= n;
  for (let i = 0; i < n; i++) buf[i] -= mean;
  let peak = 0;
  for (let i = 0; i < n; i++) { const v = Math.abs(buf[i]); if (v > peak) peak = v; }
  if (peak > 1e-6) {
    const g = 0.8 / peak;
    for (let i = 0; i < n; i++) buf[i] *= g;
  }
  return buf;
}

function loopify(buf, sr, fadeSec) {
  const f = Math.max(1, Math.floor(fadeSec * sr));
  const n = buf.length;
  if (n <= 2 * f) return buf;
  const L = n - f;
  const out = new Float32Array(L);
  for (let i = 0; i < L; i++) {
    if (i < f) {
      const w = i / f;
      out[i] = buf[i] * w + buf[n - f + i] * (1 - w);
    } else {
      out[i] = buf[i];
    }
  }
  // The crossfade above makes the wrap continuous, but the join still lands on
  // whatever sample pair happens to sit at the loop point.  Rotate the loop so
  // the seam falls on the flattest adjacent pair: a transient (e.g. a
  // helicopter blade slap) landing exactly on the wrap would otherwise click.
  let best = 0;
  let bestD = Math.abs(out[0] - out[L - 1]);
  for (let r = 1; r < L; r++) {
    const d = Math.abs(out[r] - out[r - 1]);
    if (d < bestD) { bestD = d; best = r; }
  }
  if (best > 0) {
    const rot = new Float32Array(L);
    rot.set(out.subarray(best));
    rot.set(out.subarray(0, best), L - best);
    return rot;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* vocal tract helpers                                                 */
/* ------------------------------------------------------------------ */

const VOWELS = {
  a: [730, 1090, 2440, 3400, 4300],
  o: [570, 840, 2410, 3400, 4300],
  u: [300, 870, 2240, 3400, 4300],
  e: [530, 1840, 2480, 3400, 4300],
  i: [270, 2290, 3010, 3400, 4300],
  ae: [660, 1720, 2410, 3400, 4300],
  er: [490, 1350, 1690, 3400, 4300],
};

function vowelTrack(points) {
  const F = [];
  for (let k = 0; k < 5; k++) {
    F.push(kp(points.map((p) => [p[0], VOWELS[p[1]][k]])));
  }
  return F;
}

function bwTrack(points) {
  // points: [[t, bw1..bw5]] -> array of 5 functions
  const BW = [];
  for (let k = 0; k < 5; k++) {
    BW.push(kp(points.map((p) => [p[0], p[1][k]])));
  }
  return BW;
}

const BW_DEFAULT = [80, 90, 100, 120, 150].map(constFn);
const G_DEFAULT = [1, 0.8, 0.6, 0.4, 0.3].map(constFn);

function vocal(sr, rng, o) {
  const dur = o.dur;
  const n = Math.max(16, Math.floor(dur * sr));
  const src = new Float32Array(n);
  const f0 = o.f0;
  const jitter = o.jitter == null ? 0.008 : o.jitter;
  const shimmer = o.shimmer == null ? 0.08 : o.shimmer;
  const sub = o.sub || 0;
  const breath = o.breath == null ? 0.08 : o.breath;
  let phase = 0, phase2 = 0, blp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = f0(t);
    const jit = 1 + jitter * rng.gauss();
    phase += f * jit / sr;
    if (phase >= 1) phase -= 1;
    let g = glottalPulse(phase);
    if (sub > 0) {
      phase2 += f * 0.5 * jit / sr;
      if (phase2 >= 1) phase2 -= 1;
      g += sub * glottalPulse(phase2);
    }
    g *= 1 + shimmer * rng.gauss();
    blp += 0.3 * ((rng.next() * 2 - 1) - blp);
    g += breath * blp;
    src[i] = g;
  }
  formants(src, sr, o.F, o.BW || BW_DEFAULT, o.G || G_DEFAULT);
  if (o.amFreq) {
    const af = o.amFreq, ad = o.amDepth == null ? 0.4 : o.amDepth;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      src[i] *= 1 + ad * Math.sin(TAU * af * t + 0.7 * Math.sin(TAU * 2.3 * t));
    }
  }
  if (o.drive) shape(src, o.drive);
  if (o.env) o.env(src, sr);
  else {
    const a = Math.max(1, Math.floor((o.attack == null ? 0.05 : o.attack) * sr));
    const r = Math.max(1, Math.floor((o.release == null ? 0.15 : o.release) * sr));
    for (let i = 0; i < n; i++) {
      let e = 1;
      if (i < a) e = i / a;
      else if (i > n - r) e = (n - i) / r;
      src[i] *= e;
    }
  }
  let out = src;
  if (o.verb) out = reverb(src, sr, { decay: o.verb, mix: o.verbMix == null ? 0.3 : o.verbMix, predelay: 0.01, damp: 0.5, tail: o.verb });
  return finalize(out, sr, { fadeOut: 0.05 });
}

/* ------------------------------------------------------------------ */
/* GUNS                                                                */
/* ------------------------------------------------------------------ */

function gunshot(sr, rng, o) {
  const dur = o.dur, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  // 1. supersonic N-wave crack (0.4 ms)
  const cn = Math.max(4, Math.floor(0.0004 * sr));
  for (let i = 0; i < cn; i++) {
    const p = i / cn;
    const v = Math.exp(-Math.pow((p - 0.22) / 0.10, 2)) - Math.exp(-Math.pow((p - 0.78) / 0.10, 2));
    out[i] += v * 1.3 * o.crack * 2.6;
  }
  // bright noise burst, 30 ms tail with a 6.5 ms decay
  const bn = Math.floor(0.030 * sr);
  const nb = white(rng, bn);
  biquad(nb, sr, 'hp', 2400, 0.7);
  for (let i = 0; i < bn; i++) out[i] += nb[i] * Math.exp(-(i / sr) / 0.0065) * 0.9 * o.crack * 2.6;
  // 2. body thump with pitch drop, saturated
  const bn2 = Math.floor(0.28 * sr);
  let ph = 0;
  for (let i = 0; i < bn2; i++) {
    const t = i / sr;
    const f = o.bodyF * (1 - o.bodyDrop * Math.min(1, t / 0.08));
    ph += TAU * f / sr;
    let v = Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.2 * Math.sin(3 * ph);
    v = Math.tanh(v * 2.2);
    out[i] += v * Math.exp(-t / 0.045) * o.body;
  }
  // 3. mechanical bolt clack at 25-60 ms
  if (o.boltT > 0) {
    addClick(out, sr, rng, o.boltT, 0.55, 2800, 1.2, 0.03);
    addClick(out, sr, rng, o.boltT + 0.022, 0.38, 3400, 1.4, 0.025);
    addClick(out, sr, rng, o.boltT + 0.05, 0.22, 2200, 1.0, 0.02);
  }
  // urban slap-back echoes, darker each time
  if (o.slap > 0) {
    const dryLen = Math.floor(0.09 * sr);
    const dry = new Float32Array(dryLen);
    for (let i = 0; i < dryLen; i++) dry[i] = out[i];
    const taps = [[0.09, 0.35, 2600], [0.17, 0.22, 1800], [0.26, 0.14, 1200]];
    for (let k = 0; k < taps.length; k++) {
      const c = new Float32Array(dryLen);
      for (let i = 0; i < dryLen; i++) c[i] = dry[i];
      biquad(c, sr, 'lp', taps[k][2], 0.7);
      const st = Math.floor(taps[k][0] * sr);
      for (let i = 0; i < dryLen && st + i < n; i++) out[st + i] += c[i] * taps[k][1] * o.slap;
    }
  }
  // The supersonic N-wave crack is a near-impulse: it sets the global peak and
  // the final normalisation scales everything to match, which buries the body
  // thump at ~-31 dB RMS.  Normalise to the buffer's own peak and run the whole
  // thing through a soft clipper before the reverb so the crack's crest is
  // shaved off and the body/mechanics ride up underneath it.
  let pk = 0;
  for (let i = 0; i < n; i++) { const v = Math.abs(out[i]); if (v > pk) pk = v; }
  if (pk > 1e-6) {
    const inv = 1 / pk;
    for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * inv * 3.2);
  }
  const rev = reverb(out, sr, { decay: o.verb, mix: 0.28, predelay: 0.012, damp: 0.5, tail: o.verb });
  return finalize(rev, sr, { fadeOut: 0.06 });
}

/* ------------------------------------------------------------------ */
/* IMPACTS / DESTRUCTION                                               */
/* ------------------------------------------------------------------ */

function impactFlesh(sr, rng) {
  const dur = 0.35, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.18, 120, 55, 0.7, 0.4);
  addNoiseBurst(out, sr, rng, 0, 0.12, 0.5, 'lp', 900, 300, 0.7);
  addNoiseBurst(out, sr, rng, 0.01, 0.2, 0.25, 'bp', 400, 200, 1.5);
  // wet squelch grains
  for (let k = 0; k < 8; k++) {
    const t = rng.range(0.01, 0.12);
    addGrain(out, sr, rng, t, rng.range(0.02, 0.06), 0.18, (b, s, l, r) => {
      let ph = 0; const f = r.range(150, 500);
      for (let i = 0; i < l; i++) { const u = i / l; ph += TAU * f * (1 - 0.6 * u) / s; b[i] = Math.sin(ph) * Math.sin(PI * u); }
    });
  }
  return finalize(out, sr, { fadeOut: 0.05 });
}

function impactConcrete(sr, rng) {
  const dur = 0.5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.05, 0.9, 'hp', 1800, 900, 0.7);
  addTone(out, sr, 0, 0.15, 180, 70, 0.5, 0.3);
  addNoiseBurst(out, sr, rng, 0.02, 0.3, 0.3, 'bp', 700, 300, 0.8);
  for (let k = 0; k < 6; k++) addClick(out, sr, rng, rng.range(0.01, 0.15), 0.2, rng.range(2000, 5000), 2, 0.01);
  return finalize(out, sr, { fadeOut: 0.08 });
}

function impactMetal(sr, rng) {
  const dur = 0.7, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.03, 0.7, 'bp', 3000, 1500, 1.0);
  modal(out, sr, [
    { f: 420, d: 0.5, g: 0.5 }, { f: 1130, d: 0.4, g: 0.3 },
    { f: 2370, d: 0.3, g: 0.2 }, { f: 3900, d: 0.2, g: 0.12 },
    { f: 5600, d: 0.12, g: 0.07 },
  ], 0);
  return finalize(out, sr, { fadeOut: 0.1 });
}

function impactWood(sr, rng) {
  const dur = 0.45, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.04, 0.7, 'bp', 1200, 600, 0.9);
  modal(out, sr, [
    { f: 180, d: 0.25, g: 0.6 }, { f: 420, d: 0.18, g: 0.35 },
    { f: 880, d: 0.12, g: 0.2 }, { f: 1600, d: 0.08, g: 0.1 },
  ], 0);
  return finalize(out, sr, { fadeOut: 0.06 });
}

function impactGlass(sr, rng) {
  const dur = 0.6, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.03, 0.8, 'hp', 3000, 2000, 0.7);
  modal(out, sr, [
    { f: 2600, d: 0.3, g: 0.3 }, { f: 4100, d: 0.25, g: 0.2 },
    { f: 6200, d: 0.18, g: 0.12 }, { f: 8300, d: 0.12, g: 0.08 },
  ], 0);
  for (let k = 0; k < 10; k++) {
    const t = rng.range(0.01, 0.2);
    addGrain(out, sr, rng, t, rng.range(0.02, 0.08), 0.15, (b, s, l, r) => {
      let ph = 0; const f = r.range(2500, 8000);
      for (let i = 0; i < l; i++) { const u = i / l; ph += TAU * f / s; b[i] = Math.sin(ph) * Math.exp(-u * 5); }
    });
  }
  return finalize(out, sr, { fadeOut: 0.1 });
}

function ricochet(sr, rng) {
  const dur = 0.9, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  // descending whistle
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 3200 * Math.exp(-t * 3) + 400;
    ph += TAU * f / sr;
    out[i] += Math.sin(ph) * Math.exp(-t / 0.25) * 0.35;
  }
  addNoiseBurst(out, sr, rng, 0, 0.05, 0.5, 'hp', 4000, 2000, 0.7);
  modal(out, sr, [{ f: 1800, d: 0.4, g: 0.2 }, { f: 3400, d: 0.3, g: 0.12 }], 0.02);
  const rev = reverb(out, sr, { decay: 0.8, mix: 0.3, predelay: 0.01, damp: 0.5, tail: 0.8 });
  return finalize(rev, sr, { fadeOut: 0.1 });
}

function explosion(sr, rng) {
  const dur = 2.6, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  // sub drop 70 -> 28 Hz
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 28 + 42 * Math.exp(-t * 2.2);
    ph += TAU * f / sr;
    let v = Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph);
    v = Math.tanh(v * 2.5);
    out[i] += v * Math.exp(-t / 0.5) * 0.9;
  }
  // broadband blast with closing lowpass
  const nb = white(rng, n);
  biquad(nb, sr, 'lp', (t) => 9000 * Math.exp(-t * 2.5) + 200, 0.6);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] += nb[i] * Math.exp(-t / 0.35) * 0.8 * 2.2;
  }
  // crackling debris grains
  for (let k = 0; k < 90; k++) {
    const t = rng.range(0.02, 2.2);
    const len = rng.range(0.01, 0.06);
    addGrain(out, sr, rng, t, len, rng.range(0.05, 0.25) * 2.2, (b, s, l, r) => {
      const w = white(r, l);
      biquad(w, s, 'bp', r.range(600, 5000), 1.2);
      for (let i = 0; i < l; i++) b[i] = w[i] * Math.exp(-(i / s) / (len * 0.3));
    });
  }
  // distortion
  shape(out, 1.6);
  // Same crest problem as the gunshot: the initial blast transient owns the
  // peak, so normalise to it and soft-clip at 2.2 to pull the sub drop and the
  // crackling debris up into a usable range before the reverb.
  let pk = 0;
  for (let i = 0; i < n; i++) { const v = Math.abs(out[i]); if (v > pk) pk = v; }
  if (pk > 1e-6) {
    const inv = 1 / pk;
    for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * inv * 2.2);
  }
  const rev = reverb(out, sr, { decay: 2.2, mix: 0.35, predelay: 0.015, damp: 0.55, tail: 2.2 });
  return finalize(rev, sr, { fadeOut: 0.3 });
}

function glassBreak(sr, rng) {
  const dur = 1.1, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.04, 0.9, 'hp', 3500, 2000, 0.7);
  modal(out, sr, [
    { f: 2800, d: 0.35, g: 0.3 }, { f: 4300, d: 0.3, g: 0.2 },
    { f: 6500, d: 0.2, g: 0.12 }, { f: 8800, d: 0.14, g: 0.08 },
  ], 0);
  // 25-40 shard grains with modal partials 2-9 kHz scattered over 0.9 s
  const count = rng.int(25, 40);
  for (let k = 0; k < count; k++) {
    const t = rng.range(0.01, 0.9);
    const len = rng.range(0.03, 0.14);
    addGrain(out, sr, rng, t, len, rng.range(0.08, 0.3), (b, s, l, r) => {
      const f0 = r.range(2000, 9000);
      const modes = [
        { f: f0, d: len * 0.5, g: 1 },
        { f: f0 * 1.51, d: len * 0.4, g: 0.5 },
        { f: f0 * 2.33, d: len * 0.3, g: 0.3 },
      ];
      modal(b, s, modes, 0);
    });
  }
  const rev = reverb(out, sr, { decay: 1.0, mix: 0.3, predelay: 0.01, damp: 0.5, tail: 1.0 });
  return finalize(rev, sr, { fadeOut: 0.15 });
}

function woodBreak(sr, rng) {
  const dur = 0.8, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.05, 0.9, 'bp', 1500, 700, 0.8);
  addTone(out, sr, 0, 0.2, 140, 60, 0.6, 0.4);
  for (let k = 0; k < 22; k++) {
    const t = rng.range(0.01, 0.5);
    addGrain(out, sr, rng, t, rng.range(0.02, 0.09), rng.range(0.08, 0.3), (b, s, l, r) => {
      const w = white(r, l);
      biquad(w, s, 'bp', r.range(800, 4000), 1.5);
      for (let i = 0; i < l; i++) b[i] = w[i] * Math.exp(-(i / s) / (l / s * 0.3));
    });
  }
  modal(out, sr, [{ f: 220, d: 0.3, g: 0.3 }, { f: 560, d: 0.2, g: 0.15 }], 0.01);
  return finalize(out, sr, { fadeOut: 0.1 });
}

function door(sr, rng) {
  const dur = 1.0, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  // creak
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 300 + 120 * Math.sin(TAU * 3 * t) + 40 * Math.sin(TAU * 11 * t);
    ph += TAU * f / sr;
    out[i] += Math.sin(ph) * Math.sin(PI * Math.min(1, t / 0.6)) * 0.12;
  }
  addNoiseBurst(out, sr, rng, 0, 0.6, 0.15, 'bp', 900, 500, 2.0);
  // thud at the end
  addTone(out, sr, 0.7, 0.2, 110, 50, 0.6, 0.3);
  addNoiseBurst(out, sr, rng, 0.7, 0.08, 0.4, 'lp', 600, 200, 0.7);
  return finalize(out, sr, { fadeOut: 0.1 });
}

/* ------------------------------------------------------------------ */
/* FOOTSTEPS / BODY                                                    */
/* ------------------------------------------------------------------ */

function footstep(sr, rng, kind) {
  const dur = 0.32, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const wet = kind === 'wet';
  const metal = kind === 'metal';
  const tile = kind === 'tile';
  const dirt = kind === 'dirt';
  // heel strike
  const heelT = 0;
  const ballT = 0.075;
  const heelGain = 0.8, ballGain = 0.55;
  const baseF = metal ? 220 : tile ? 180 : dirt ? 90 : 130;
  addTone(out, sr, heelT, 0.09, baseF, baseF * 0.5, heelGain, 0.3);
  addTone(out, sr, ballT, 0.08, baseF * 0.8, baseF * 0.4, ballGain, 0.2);
  // grit / noise
  const grit = (t0, dur2, gain, f0, f1, q) => addNoiseBurst(out, sr, rng, t0, dur2, gain, 'bp', f0, f1, q);
  grit(heelT, 0.05, 0.5, metal ? 3000 : 1800, metal ? 1500 : 700, 0.8);
  grit(ballT, 0.06, 0.35, metal ? 2500 : 1200, metal ? 1200 : 500, 0.8);
  if (wet) {
    // splash / squelch with bubbly resonances
    grit(0.0, 0.14, 0.4, 900, 300, 0.6);
    for (let k = 0; k < 7; k++) {
      const t = rng.range(0.0, 0.12);
      addGrain(out, sr, rng, t, rng.range(0.02, 0.07), 0.2, (b, s, l, r) => {
        let ph = 0; const f = r.range(200, 700);
        for (let i = 0; i < l; i++) { const u = i / l; ph += TAU * f * (1 - 0.5 * u) / s; b[i] = Math.sin(ph) * Math.sin(PI * u); }
      });
    }
  }
  if (dirt) grit(0.0, 0.1, 0.3, 500, 200, 0.7);
  if (metal) {
    modal(out, sr, [{ f: 900, d: 0.2, g: 0.2 }, { f: 2100, d: 0.15, g: 0.12 }, { f: 3600, d: 0.1, g: 0.07 }], 0);
  }
  if (tile) {
    modal(out, sr, [{ f: 1400, d: 0.12, g: 0.15 }, { f: 2800, d: 0.08, g: 0.08 }], 0);
  }
  // grit grains
  for (let k = 0; k < 6; k++) {
    addClick(out, sr, rng, rng.range(0, 0.12), 0.12, rng.range(1500, 5000), 2, 0.008);
  }
  return finalize(out, sr, { fadeOut: 0.05 });
}

function jump(sr, rng) {
  const dur = 0.35, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.12, 0.4, 'bp', 800, 400, 0.8);
  addTone(out, sr, 0, 0.15, 160, 90, 0.3, 0.2);
  return finalize(out, sr, { fadeOut: 0.05 });
}

function land(sr, rng) {
  const dur = 0.45, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.2, 110, 45, 0.8, 0.4);
  addNoiseBurst(out, sr, rng, 0, 0.12, 0.6, 'lp', 900, 300, 0.7);
  addNoiseBurst(out, sr, rng, 0.02, 0.2, 0.25, 'bp', 500, 200, 1.0);
  return finalize(out, sr, { fadeOut: 0.08 });
}

function cloth(sr, rng) {
  const dur = 0.3, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const nb = white(rng, n);
  biquad(nb, sr, 'bp', (t) => 1500 + 1500 * Math.sin(TAU * 4 * t), 0.6);
  for (let i = 0; i < n; i++) out[i] = nb[i] * Math.sin(PI * i / n) * 0.5;
  return finalize(out, sr, { fadeOut: 0.05 });
}

function climb(sr, rng) {
  const dur = 0.5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.15, 0.4, 'bp', 1200, 600, 0.8);
  addClick(out, sr, rng, 0.1, 0.4, 2500, 1.5, 0.03);
  addClick(out, sr, rng, 0.28, 0.35, 2000, 1.5, 0.03);
  addTone(out, sr, 0.05, 0.2, 140, 80, 0.25, 0.2);
  return finalize(out, sr, { fadeOut: 0.08 });
}

function hurt(sr, rng) {
  const dur = 0.5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.25, 220, 110, 0.4, 0.3);
  addNoiseBurst(out, sr, rng, 0, 0.2, 0.3, 'bp', 700, 300, 1.0);
  return finalize(out, sr, { fadeOut: 0.1 });
}

function breath(sr, rng) {
  const dur = 1.6, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const nb = pink(rng, n);
  biquad(nb, sr, 'bp', (t) => 700 + 400 * Math.sin(TAU * 0.6 * t), 0.5);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const e = Math.sin(PI * t / dur);
    out[i] = nb[i] * e * 0.6;
  }
  return finalize(out, sr, { fadeOut: 0.2 });
}

function heartbeat(sr, rng) {
  const dur = 0.9, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.18, 65, 38, 0.9, 0.3);
  addTone(out, sr, 0.22, 0.16, 58, 34, 0.6, 0.25);
  addNoiseBurst(out, sr, rng, 0, 0.05, 0.15, 'lp', 300, 150, 0.7);
  return finalize(out, sr, { fadeOut: 0.1 });
}

function heal(sr, rng) {
  const dur = 0.8, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.3, 520, 780, 0.25, 0.2);
  addTone(out, sr, 0.15, 0.3, 660, 990, 0.2, 0.2);
  addTone(out, sr, 0.3, 0.35, 880, 1320, 0.15, 0.2);
  addNoiseBurst(out, sr, rng, 0, 0.4, 0.08, 'bp', 2000, 3000, 1.0);
  return finalize(out, sr, { fadeOut: 0.15 });
}

function pickup(sr, rng) {
  const dur = 0.35, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.12, 880, 1320, 0.3, 0.2);
  addTone(out, sr, 0.08, 0.15, 1320, 1760, 0.2, 0.2);
  addClick(out, sr, rng, 0, 0.2, 4000, 2, 0.01);
  return finalize(out, sr, { fadeOut: 0.08 });
}

function ui(sr, rng) {
  const dur = 0.18, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.08, 1200, 1600, 0.3, 0.1);
  addClick(out, sr, rng, 0, 0.15, 5000, 2, 0.008);
  return finalize(out, sr, { fadeOut: 0.04 });
}

/* ------------------------------------------------------------------ */
/* ZOMBIE VOCALS                                                       */
/* ------------------------------------------------------------------ */

function growl(sr, rng, variant) {
  const dur = 1.4 + variant * 0.4;
  const base = 55 + variant * 12;
  const f0 = kp([[0, base * 0.9], [dur * 0.3, base * 1.12], [dur * 0.6, base * 0.95], [dur, base * 0.78]]);
  const F = vowelTrack([[0, 'a'], [dur * 0.35, 'o'], [dur * 0.7, 'u'], [dur, 'o']]);
  const BW = bwTrack([[0, [110, 130, 150, 180, 220]], [dur, [140, 160, 180, 200, 240]]]);
  const G = [1, 0.85, 0.65, 0.45, 0.3].map(constFn);
  // wet throat rattle layer
  const out = vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.02, shimmer: 0.18, sub: 0.55, breath: 0.22,
    amFreq: 24 + variant * 12, amDepth: 0.45, drive: 2.2,
    attack: 0.08, release: 0.25, verb: 0.9, verbMix: 0.3,
  });
  // rattle
  const n = out.length;
  const rattle = new Float32Array(n);
  const nb = white(rng, n);
  biquad(nb, sr, 'bp', 500, 1.2);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    rattle[i] = nb[i] * (0.5 + 0.5 * Math.sin(TAU * (28 + variant * 6) * t)) * 0.12;
  }
  for (let i = 0; i < n; i++) out[i] += rattle[i];
  biquad(out, sr, 'peak', 1500, 0.6, 9);
  biquad(out, sr, 'peak', 2900, 0.8, 5);
  return finalize(out, sr, { fadeOut: 0.06 });
}

function moan(sr, rng, variant) {
  const dur = 2.6 + variant * 0.5;
  const base = 70 + variant * 14;
  const f0 = kp([[0, base * 0.85], [dur * 0.35, base * 1.15], [dur * 0.7, base * 0.9], [dur, base * 0.7]]);
  const F = vowelTrack([[0, 'o'], [dur * 0.4, 'a'], [dur * 0.75, 'u'], [dur, 'o']]);
  const BW = bwTrack([[0, [100, 120, 140, 170, 200]], [dur, [130, 150, 170, 190, 220]]]);
  const G = [1, 0.8, 0.6, 0.4, 0.25].map(constFn);
  const out = vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.015, shimmer: 0.14, sub: 0.4, breath: 0.28,
    amFreq: 18 + variant * 5, amDepth: 0.3, drive: 1.6,
    attack: 0.2, release: 0.5, verb: 1.6, verbMix: 0.35,
  });
  biquad(out, sr, 'peak', 1500, 0.6, 9);
  biquad(out, sr, 'peak', 2900, 0.8, 5);
  return finalize(out, sr, { fadeOut: 0.06 });
}

function snarl(sr, rng, variant) {
  const dur = 0.55 + variant * 0.1;
  const base = 95 + variant * 18;
  const f0 = kp([[0, base * 1.2], [dur * 0.3, base * 0.9], [dur, base * 0.75]]);
  const F = vowelTrack([[0, 'a'], [dur * 0.5, 'a'], [dur, 'ae']]);
  const BW = bwTrack([[0, [140, 160, 180, 200, 240]], [dur, [160, 180, 200, 220, 260]]]);
  const G = [1, 0.9, 0.7, 0.5, 0.35].map(constFn);
  const out = vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.03, shimmer: 0.22, sub: 0.3, breath: 0.3,
    amFreq: 35 + variant * 10, amDepth: 0.5, drive: 3.0,
    attack: 0.02, release: 0.12, verb: 0.5, verbMix: 0.25,
  });
  // inhale
  const n = out.length;
  const inh = new Float32Array(n);
  const nb = white(rng, n);
  biquad(nb, sr, 'bp', 1800, 0.6);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    inh[i] = nb[i] * Math.exp(-t / 0.06) * 0.25;
  }
  for (let i = 0; i < n; i++) out[i] += inh[i];
  return finalize(out, sr, { fadeOut: 0.06 });
}

function zattack(sr, rng, variant) {
  const dur = 0.7 + variant * 0.1;
  const base = 85 + variant * 20;
  const f0 = kp([[0, base * 1.3], [dur * 0.25, base * 0.85], [dur, base * 0.65]]);
  const F = vowelTrack([[0, 'a'], [dur * 0.4, 'ae'], [dur, 'a']]);
  const BW = bwTrack([[0, [150, 170, 190, 210, 250]], [dur, [170, 190, 210, 230, 270]]]);
  const G = [1, 0.9, 0.7, 0.5, 0.35].map(constFn);
  return vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.035, shimmer: 0.25, sub: 0.35, breath: 0.32,
    amFreq: 40 + variant * 12, amDepth: 0.55, drive: 3.5,
    attack: 0.015, release: 0.15, verb: 0.6, verbMix: 0.28,
  });
}

function zdeath(sr, rng, variant) {
  const dur = 2.2 + variant * 0.4;
  const base = 80 + variant * 15;
  const f0 = kp([[0, base * 1.1], [dur * 0.3, base * 0.9], [dur * 0.7, base * 0.6], [dur, base * 0.4]]);
  const F = vowelTrack([[0, 'a'], [dur * 0.4, 'o'], [dur * 0.8, 'u'], [dur, 'u']]);
  const BW = bwTrack([[0, [120, 140, 160, 190, 220]], [dur, [160, 180, 200, 230, 260]]]);
  const G = [1, 0.8, 0.6, 0.4, 0.25].map(constFn);
  const out = vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.025, shimmer: 0.2, sub: 0.45, breath: 0.35,
    amFreq: 20 + variant * 6, amDepth: 0.4, drive: 2.0,
    attack: 0.05, release: 0.6, verb: 1.8, verbMix: 0.35,
  });
  biquad(out, sr, 'peak', 1500, 0.6, 9);
  biquad(out, sr, 'peak', 2900, 0.8, 5);
  return finalize(out, sr, { fadeOut: 0.06 });
}

function runnerScream(sr, rng) {
  const dur = 1.6;
  const base = 800;
  // chaos: jump between harmonics
  const f0 = (t) => {
    const seg = Math.floor(t * 7);
    const jump = [1, 1, 1.5, 1, 2, 1, 1.25][seg % 7];
    const vib = 1 + 0.06 * Math.sin(TAU * 6 * t) + 0.03 * Math.sin(TAU * 13 * t);
    return base * jump * vib * (1 - 0.25 * t / dur);
  };
  const F = vowelTrack([[0, 'i'], [dur * 0.4, 'a'], [dur * 0.8, 'e'], [dur, 'i']]);
  const BW = bwTrack([[0, [160, 180, 200, 230, 270]], [dur, [200, 220, 240, 270, 310]]]);
  const G = [1, 0.9, 0.75, 0.55, 0.4].map(constFn);
  return vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.04, shimmer: 0.3, sub: 0.15, breath: 0.35,
    amFreq: 28, amDepth: 0.5, drive: 2.8,
    attack: 0.03, release: 0.3, verb: 1.2, verbMix: 0.3,
  });
}

function bruteRoar(sr, rng) {
  const dur = 2.4;
  const base = 45;
  const f0 = kp([[0, base * 0.9], [dur * 0.3, base * 1.2], [dur * 0.6, base * 1.0], [dur, base * 0.7]]);
  const F = vowelTrack([[0, 'o'], [dur * 0.4, 'a'], [dur * 0.75, 'u'], [dur, 'o']]);
  const BW = bwTrack([[0, [130, 150, 170, 200, 240]], [dur, [170, 190, 210, 240, 280]]]);
  const G = [1, 0.85, 0.65, 0.45, 0.3].map(constFn);
  const out = vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.02, shimmer: 0.2, sub: 0.8, breath: 0.3,
    amFreq: 22, amDepth: 0.5, drive: 3.0,
    attack: 0.1, release: 0.5, verb: 1.8, verbMix: 0.35,
  });
  // second voice an octave up
  const n = out.length;
  const f0b = kp([[0, base * 2], [dur * 0.4, base * 2.4], [dur, base * 1.5]]);
  const src2 = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += f0b(t) / sr; if (ph >= 1) ph -= 1;
    src2[i] = glottalPulse(ph) * 0.4;
  }
  formants(src2, sr, F, BW, G);
  shape(src2, 2.0);
  for (let i = 0; i < n; i++) out[i] += src2[i] * 0.5;
  biquad(out, sr, 'peak', 1500, 0.6, 9);
  biquad(out, sr, 'peak', 2900, 0.8, 5);
  return finalize(out, sr, { fadeOut: 0.06 });
}

function spitterGurgle(sr, rng) {
  const dur = 1.2, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const f0 = kp([[0, 75], [dur * 0.5, 60], [dur, 45]]);
  const F = vowelTrack([[0, 'o'], [dur * 0.5, 'u'], [dur, 'o']]);
  const BW = bwTrack([[0, [120, 140, 160, 190, 220]], [dur, [150, 170, 190, 220, 250]]]);
  const G = [1, 0.8, 0.6, 0.4, 0.25].map(constFn);
  const v = vocal(sr, rng, {
    dur, f0, F, BW, G, jitter: 0.03, shimmer: 0.2, sub: 0.5, breath: 0.3,
    amFreq: 30, amDepth: 0.5, drive: 2.0, attack: 0.05, release: 0.2, verb: 0.6, verbMix: 0.25,
  });
  for (let i = 0; i < n; i++) out[i] = v[i];
  // bubbles
  for (let k = 0; k < 34; k++) {
    const t = rng.range(0, dur);
    const len = rng.range(0.02, 0.09);
    addGrain(out, sr, rng, t, len, rng.range(0.1, 0.3), (b, s, l, r) => {
      let ph = 0; const f = r.range(120, 600);
      for (let i = 0; i < l; i++) { const u = i / l; ph += TAU * f * (1 - 0.6 * u) / s; b[i] = Math.sin(ph) * Math.sin(PI * u); }
    });
  }
  addNoiseBurst(out, sr, rng, 0, dur, 0.12, 'bp', 500, 900, 1.0);
  return finalize(out, sr, { fadeOut: 0.1 });
}

function acidSpit(sr, rng) {
  const dur = 0.5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.12, 0.6, 'bp', 1500, 500, 0.8);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 900 * Math.exp(-t * 6) + 150;
    ph += TAU * f / sr;
    out[i] += Math.sin(ph) * Math.exp(-t / 0.12) * 0.3;
  }
  for (let k = 0; k < 10; k++) {
    addGrain(out, sr, rng, rng.range(0, 0.3), rng.range(0.02, 0.06), 0.15, (b, s, l, r) => {
      let p = 0; const f = r.range(300, 900);
      for (let i = 0; i < l; i++) { const u = i / l; p += TAU * f * (1 - 0.5 * u) / s; b[i] = Math.sin(p) * Math.sin(PI * u); }
    });
  }
  return finalize(out, sr, { fadeOut: 0.08 });
}

function acidHit(sr, rng) {
  const dur = 0.9, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0, 0.1, 0.7, 'bp', 2000, 800, 0.8);
  addTone(out, sr, 0, 0.2, 200, 80, 0.4, 0.3);
  // sizzle
  const nb = white(rng, n);
  biquad(nb, sr, 'hp', 3000, 0.6);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] += nb[i] * Math.exp(-t / 0.3) * 0.25;
  }
  for (let k = 0; k < 30; k++) {
    addClick(out, sr, rng, rng.range(0, 0.7), rng.range(0.05, 0.2), rng.range(3000, 8000), 2, 0.006);
  }
  return finalize(out, sr, { fadeOut: 0.15 });
}

function stalkerHiss(sr, rng) {
  const dur = 1.0, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const nb = white(rng, n);
  biquad(nb, sr, 'bp', (t) => 2500 + 1500 * Math.sin(TAU * 5 * t), 0.7);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const am = 0.5 + 0.5 * Math.sin(TAU * 40 * t);
    out[i] = nb[i] * am * Math.sin(PI * t / dur) * 0.5;
  }
  // clicking
  for (let k = 0; k < 24; k++) {
    addClick(out, sr, rng, rng.range(0, dur), rng.range(0.1, 0.35), rng.range(2000, 6000), 3, 0.005);
  }
  return finalize(out, sr, { fadeOut: 0.1 });
}

function bite(sr, rng) {
  const dur = 0.4, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.12, 150, 60, 0.7, 0.4);
  addNoiseBurst(out, sr, rng, 0, 0.08, 0.7, 'bp', 1800, 700, 0.9);
  addNoiseBurst(out, sr, rng, 0.03, 0.2, 0.35, 'bp', 500, 200, 1.2);
  for (let k = 0; k < 6; k++) addClick(out, sr, rng, rng.range(0, 0.1), 0.2, rng.range(1500, 4000), 2, 0.01);
  return finalize(out, sr, { fadeOut: 0.06 });
}

function screamFar(sr, rng, variant) {
  const dur = 2.0 + variant * 0.3;
  const base = 500 + variant * 80;
  const f0 = kp([[0, base * 0.9], [dur * 0.3, base * 1.2], [dur * 0.7, base * 0.8], [dur, base * 0.6]]);
  const F = vowelTrack([[0, 'a'], [dur * 0.4, 'e'], [dur * 0.8, 'i'], [dur, 'a']]);
  const BW = bwTrack([[0, [150, 170, 190, 220, 260]], [dur, [180, 200, 220, 250, 290]]]);
  const G = [1, 0.85, 0.65, 0.45, 0.3].map(constFn);
  const dry = vocal(sr, rng, {
    dur, f0, F, BW, G, jitter: 0.03, shimmer: 0.25, sub: 0.1, breath: 0.3,
    amFreq: 25, amDepth: 0.4, drive: 2.0, attack: 0.1, release: 0.5,
  });
  // heavily low-passed, dry nearly absent, long reverb
  biquad(dry, sr, 'lp', 800, 0.5);
  const rev = reverb(dry, sr, { decay: 2.8, mix: 0.85, predelay: 0.03, damp: 0.6, tail: 2.8 });
  return finalize(rev, sr, { fadeOut: 0.4 });
}

/* ------------------------------------------------------------------ */
/* HUMAN / CIV                                                         */
/* ------------------------------------------------------------------ */

function vocalize(sr, rng, seq, opts) {
  const total = seq.reduce((a, s) => a + s.dur, 0);
  const n = Math.floor(total * sr);
  const out = new Float32Array(n);
  let offset = 0;
  const f0base = (opts && opts.f0) || 120;
  for (let si = 0; si < seq.length; si++) {
    const s = seq[si];
    const len = Math.max(4, Math.floor(s.dur * sr));
    const st = offset;
    offset += len;
    if (s.ph === 'v') {
      const seg = new Float32Array(len);
      let phase = 0;
      const f0 = s.f0 || f0base;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        phase += f0 * (1 + 0.02 * rng.gauss()) / sr;
        if (phase >= 1) phase -= 1;
        seg[i] = glottalPulse(phase) * (1 + 0.1 * rng.gauss());
      }
      const F = s.f.map(constFn);
      const BW = [80, 90, 100, 120, 150].map(constFn);
      formants(seg, sr, F, BW, [1, 0.8, 0.6, 0.4, 0.3].map(constFn));
      for (let i = 0; i < len; i++) { const u = i / len; seg[i] *= Math.sin(PI * u) * 0.8 + 0.2; }
      for (let i = 0; i < len && st + i < n; i++) out[st + i] += seg[i] * (s.gain == null ? 1 : s.gain);
    } else if (s.ph === 'h') {
      const seg = white(rng, len);
      biquad(seg, sr, 'bp', 1200, 0.7);
      for (let i = 0; i < len; i++) { const u = i / len; seg[i] *= Math.sin(PI * u); }
      for (let i = 0; i < len && st + i < n; i++) out[st + i] += seg[i] * 0.5;
    } else if (s.ph === 'p') {
      const burst = Math.floor(0.02 * sr);
      const nb = white(rng, burst);
      biquad(nb, sr, 'bp', 2500, 1.0);
      for (let i = 0; i < burst && st + i < n; i++) out[st + i] += nb[i] * Math.exp(-(i / sr) / 0.004) * 0.6;
    } else if (s.ph === 's') {
      const seg = white(rng, len);
      biquad(seg, sr, 'hp', 4000, 0.7);
      for (let i = 0; i < len; i++) { const u = i / len; seg[i] *= Math.sin(PI * u); }
      for (let i = 0; i < len && st + i < n; i++) out[st + i] += seg[i] * 0.3;
    }
  }
  return out;
}

function civHelp(sr, rng, variant) {
  const f0 = 130 + variant * 20;
  const seq = [
    { ph: 'h', dur: 0.12 },
    { ph: 'v', dur: 0.22, f: VOWELS.e, f0: f0 * 1.05 },
    { ph: 'v', dur: 0.18, f: VOWELS.a, f0: f0 * 1.1 },
    { ph: 'v', dur: 0.16, f: VOWELS.er, f0: f0 * 1.15 },
    { ph: 'p', dur: 0.06 },
  ];
  const out = vocalize(sr, rng, seq, { f0 });
  const rev = reverb(out, sr, { decay: 0.9, mix: 0.3, predelay: 0.01, damp: 0.5, tail: 0.9 });
  return finalize(rev, sr, { fadeOut: 0.08 });
}

function civPain(sr, rng) {
  const f0 = 150;
  const seq = [
    { ph: 'v', dur: 0.3, f: VOWELS.a, f0: f0 * 1.1 },
    { ph: 'v', dur: 0.25, f: VOWELS.o, f0: f0 * 0.9 },
    { ph: 'v', dur: 0.2, f: VOWELS.u, f0: f0 * 0.8 },
  ];
  const out = vocalize(sr, rng, seq, { f0 });
  const rev = reverb(out, sr, { decay: 0.8, mix: 0.3, predelay: 0.01, damp: 0.5, tail: 0.8 });
  return finalize(rev, sr, { fadeOut: 0.1 });
}

function civThanks(sr, rng) {
  const f0 = 140;
  const seq = [
    { ph: 'v', dur: 0.15, f: VOWELS.e, f0: f0 * 1.0 },
    { ph: 'v', dur: 0.15, f: VOWELS.a, f0: f0 * 1.05 },
    { ph: 'v', dur: 0.15, f: VOWELS.er, f0: f0 * 1.1 },
    { ph: 'v', dur: 0.2, f: VOWELS.o, f0: f0 * 1.0 },
  ];
  const out = vocalize(sr, rng, seq, { f0 });
  const rev = reverb(out, sr, { decay: 0.7, mix: 0.25, predelay: 0.01, damp: 0.5, tail: 0.7 });
  return finalize(rev, sr, { fadeOut: 0.1 });
}

/* ------------------------------------------------------------------ */
/* AMBIENCE LOOPS                                                      */
/* ------------------------------------------------------------------ */

function windLoop(sr, rng) {
  const dur = 8, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  const p = pink(rng, n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const e = 0.5 + 0.3 * Math.sin(TAU * 0.07 * t) + 0.2 * Math.sin(TAU * 0.13 * t + 1.3);
    out[i] = p[i] * e;
  }
  biquad(out, sr, 'lp', (t) => 500 + 300 * Math.sin(TAU * 0.05 * t), 0.5);
  biquad(out, sr, 'hp', 60, 0.7);
  return loopify(finalizeLoop(out, sr), sr, fade);
}

function rainLoop(sr, rng) {
  const dur = 8, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  const w = white(rng, n);
  biquad(w, sr, 'hp', 800, 0.5);
  biquad(w, sr, 'lp', 6000, 0.5);
  for (let i = 0; i < n; i++) out[i] = w[i] * 0.15;
  // individual drops on asphalt and metal
  const count = Math.floor(dur * 140);
  for (let k = 0; k < count; k++) {
    const t = rng.next() * dur;
    const st = Math.floor(t * sr);
    const len = Math.floor(rng.range(0.002, 0.012) * sr);
    const f = rng.range(1500, 7000);
    const g = rng.range(0.04, 0.25);
    let ph = 0;
    for (let i = 0; i < len && st + i < n; i++) {
      const u = i / len;
      ph += TAU * f / sr;
      out[st + i] += Math.sin(ph) * Math.exp(-u * 6) * g;
    }
  }
  // metal tinks
  for (let k = 0; k < 30; k++) {
    const t = rng.next() * dur;
    const st = Math.floor(t * sr);
    const len = Math.floor(rng.range(0.01, 0.04) * sr);
    const f = rng.range(3000, 9000);
    let ph = 0;
    for (let i = 0; i < len && st + i < n; i++) {
      const u = i / len;
      ph += TAU * f / sr;
      out[st + i] += Math.sin(ph) * Math.exp(-u * 8) * 0.08;
    }
  }
  return loopify(finalizeLoop(out, sr), sr, fade);
}

function fireLoop(sr, rng) {
  const dur = 7, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  const b = brown(rng, n);
  biquad(b, sr, 'lp', 800, 0.5);
  for (let i = 0; i < n; i++) out[i] = b[i] * 0.5;
  const count = Math.floor(dur * 9);
  for (let k = 0; k < count; k++) {
    const t = rng.next() * dur;
    const st = Math.floor(t * sr);
    const len = Math.floor(rng.range(0.005, 0.05) * sr);
    const nb = white(rng, len);
    biquad(nb, sr, 'bp', rng.range(800, 4000), 1.0);
    const g = rng.range(0.1, 0.5);
    for (let i = 0; i < len && st + i < n; i++) out[st + i] += nb[i] * Math.exp(-(i / sr) / 0.01) * g;
  }
  return loopify(finalizeLoop(out, sr), sr, fade);
}

function cityLoop(sr, rng) {
  const dur = 10, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  const b = brown(rng, n);
  biquad(b, sr, 'lp', 120, 0.5);
  for (let i = 0; i < n; i++) out[i] = b[i] * 0.6;
  // distant traffic whoosh
  for (let k = 0; k < 5; k++) {
    const t = rng.range(0, dur);
    const len = Math.floor(rng.range(2, 4) * sr);
    const st = Math.floor(t * sr);
    const seg = brown(rng, len);
    biquad(seg, sr, 'lp', (tt) => 200 + 300 * Math.sin(PI * tt / (len / sr)), 0.6);
    for (let i = 0; i < len && st + i < n; i++) { const u = i / len; out[st + i] += seg[i] * Math.sin(PI * u) * 0.3; }
  }
  // creaking metal
  for (let k = 0; k < 6; k++) {
    const t = rng.range(0, dur);
    const len = Math.floor(rng.range(0.5, 1.5) * sr);
    const st = Math.floor(t * sr);
    let ph = 0;
    for (let i = 0; i < len && st + i < n; i++) {
      const u = i / len;
      const f = 400 + 200 * Math.sin(TAU * 3 * u) + 80 * Math.sin(TAU * 11 * u);
      ph += TAU * f / sr;
      out[st + i] += Math.sin(ph) * Math.sin(PI * u) * 0.05;
    }
  }
  // far alarm, barely there
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 600 + 150 * Math.sin(TAU * 0.2 * t);
    ph += TAU * f / sr;
    out[i] += Math.sin(ph) * 0.012;
  }
  return loopify(finalizeLoop(out, sr), sr, fade);
}

function heliLoop(sr, rng) {
  const dur = 8, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  // blade slap at 17 Hz
  const period = sr / 17;
  for (let k = 0; k * period < n; k++) {
    const st = Math.floor(k * period);
    const len = Math.floor(0.06 * sr);
    const nb = white(rng, len);
    biquad(nb, sr, 'lp', 600, 0.7);
    for (let i = 0; i < len && st + i < n; i++) out[st + i] += nb[i] * Math.exp(-(i / sr) / 0.015) * 0.5;
  }
  // turbine whine
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 1800 + 100 * Math.sin(TAU * 0.5 * t);
    ph += TAU * f / sr;
    out[i] += (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph)) * 0.06;
  }
  // low rumble
  const b = brown(rng, n);
  biquad(b, sr, 'lp', 200, 0.5);
  for (let i = 0; i < n; i++) out[i] += b[i] * 0.3;
  return loopify(finalizeLoop(out, sr), sr, fade);
}

function fliesLoop(sr, rng) {
  const dur = 7, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  const nflies = 5;
  for (let f = 0; f < nflies; f++) {
    let ph = 0, ph2 = 0;
    const base = rng.range(180, 320);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const w = Math.sin(TAU * 0.3 * t + f * 2.1) + 0.5 * Math.sin(TAU * 0.7 * t + f);
      const freq = base * (1 + 0.15 * w);
      ph += TAU * freq / sr;
      ph2 += TAU * freq * 2 / sr;
      const v = Math.sin(ph) * 0.5 + Math.sin(ph2) * 0.3;
      const am = 0.5 + 0.5 * Math.sin(TAU * 25 * t + f);
      out[i] += v * am * 0.05;
    }
  }
  return loopify(finalizeLoop(out, sr), sr, fade);
}

function buzzLoop(sr, rng) {
  const dur = 6, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += TAU * 120 / sr;
    let v = 0;
    for (let h = 1; h <= 8; h++) v += Math.sin(ph * h) / h;
    out[i] = v * 0.12;
  }
  for (let k = 0; k < 40; k++) {
    addClick(out, sr, rng, rng.next() * dur, rng.range(0.05, 0.2), rng.range(3000, 8000), 2, 0.005);
  }
  return loopify(finalizeLoop(out, sr), sr, fade);
}

function generatorLoop(sr, rng) {
  const dur = 8, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  // 50 Hz hum + harmonics
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += TAU * 50 / sr;
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(ph * h) / (h * h);
    // chug at 8 Hz
    const chug = 0.6 + 0.4 * Math.sin(TAU * 8 * t);
    out[i] = v * chug * 0.5;
  }
  // mechanical clatter
  for (let k = 0; k < 60; k++) {
    addClick(out, sr, rng, rng.next() * dur, rng.range(0.03, 0.12), rng.range(800, 3000), 2, 0.01);
  }
  const b = brown(rng, n);
  biquad(b, sr, 'lp', 300, 0.5);
  for (let i = 0; i < n; i++) out[i] += b[i] * 0.2;
  return loopify(finalizeLoop(out, sr), sr, fade);
}

/* ------------------------------------------------------------------ */
/* EVENTS                                                              */
/* ------------------------------------------------------------------ */

function thunder(sr, rng, variant) {
  const dur = 5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const b = brown(rng, n);
  const peaks = [[0.0, 1.0], [0.15, 0.6], [0.4, 0.8], [0.8, 0.5], [1.3, 0.7], [2.0, 0.4], [2.8, 0.5], [3.6, 0.3], [4.4, 0.2]];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let e = 0;
    for (let k = 0; k < peaks.length; k++) e += peaks[k][1] * Math.exp(-Math.pow((t - peaks[k][0]) / 0.25, 2));
    out[i] = b[i] * e;
  }
  biquad(out, sr, 'lp', (t) => 400 - 200 * Math.min(1, t / 3), 0.5);
  addNoiseBurst(out, sr, rng, 0, 0.08, 0.8, 'hp', 1500, 800, 0.7);
  const rev = reverb(out, sr, { decay: 2.5, mix: 0.4, predelay: 0.02, damp: 0.6, tail: 2.5 });
  return finalize(rev, sr, { fadeOut: 0.3 });
}

function sirenFar(sr, rng) {
  const dur = 9, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 600 + 200 * Math.sin(TAU * 0.15 * t);
    ph += TAU * f / sr;
    out[i] = (Math.sin(ph) + 0.3 * Math.sin(2 * ph)) * 0.3;
  }
  biquad(out, sr, 'lp', 1200, 0.5);
  const rev = reverb(out, sr, { decay: 2.0, mix: 0.5, predelay: 0.05, damp: 0.6, tail: 2.0 });
  return finalize(rev, sr, { fadeOut: 0.5 });
}

function radio(sr, rng) {
  const dur = 3.0, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  // squelch
  addNoiseBurst(out, sr, rng, 0, 0.06, 0.5, 'bp', 2500, 1500, 1.0);
  // garbled syllables via formants
  const syl = 6;
  for (let k = 0; k < syl; k++) {
    const t = 0.15 + k * 0.35 + rng.range(-0.05, 0.05);
    const len = Math.floor(rng.range(0.12, 0.25) * sr);
    const st = Math.floor(t * sr);
    const seg = new Float32Array(len);
    let phase = 0;
    const f0 = rng.range(100, 160);
    for (let i = 0; i < len; i++) {
      phase += f0 / sr; if (phase >= 1) phase -= 1;
      seg[i] = glottalPulse(phase);
    }
    const v = ['a', 'e', 'o', 'i', 'u'][rng.int(0, 4)];
    const F = VOWELS[v].map(constFn);
    const BW = [100, 120, 140, 170, 200].map(constFn);
    formants(seg, sr, F, BW, [1, 0.8, 0.6, 0.4, 0.3].map(constFn));
    biquad(seg, sr, 'bp', 1800, 0.8);
    for (let i = 0; i < len && st + i < n; i++) { const u = i / len; out[st + i] += seg[i] * Math.sin(PI * u) * 0.4; }
  }
  // beep
  addTone(out, sr, 2.6, 0.12, 1000, 1000, 0.25, 0.1);
  biquad(out, sr, 'bp', 1800, 0.6);
  return finalize(out, sr, { fadeOut: 0.1 });
}

function metalCreak(sr, rng) {
  const dur = 2.0, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 300 + 150 * Math.sin(TAU * 2 * t) + 60 * Math.sin(TAU * 9 * t) + 30 * Math.sin(TAU * 23 * t);
    ph += TAU * f / sr;
    out[i] += Math.sin(ph) * Math.sin(PI * t / dur) * 0.2;
  }
  addNoiseBurst(out, sr, rng, 0, dur, 0.1, 'bp', 1200, 600, 3.0);
  const rev = reverb(out, sr, { decay: 1.2, mix: 0.35, predelay: 0.02, damp: 0.5, tail: 1.2 });
  return finalize(rev, sr, { fadeOut: 0.2 });
}

/* ------------------------------------------------------------------ */
/* BOSS                                                                */
/* ------------------------------------------------------------------ */

function bossRoar(sr, rng) {
  const dur = 3.4;
  const base = 38;
  const f0 = kp([[0, base * 0.9], [dur * 0.25, base * 1.3], [dur * 0.55, base * 1.1], [dur * 0.8, base * 0.85], [dur, base * 0.6]]);
  const F = vowelTrack([[0, 'o'], [dur * 0.3, 'a'], [dur * 0.6, 'u'], [dur, 'o']]);
  const BW = bwTrack([[0, [140, 160, 180, 210, 250]], [dur, [180, 200, 220, 250, 290]]]);
  const G = [1, 0.85, 0.65, 0.45, 0.3].map(constFn);
  const out = vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.02, shimmer: 0.22, sub: 0.9, breath: 0.35,
    amFreq: 20, amDepth: 0.5, drive: 3.2,
    attack: 0.15, release: 0.7, verb: 2.2, verbMix: 0.4,
  });
  // whale-like layer (octave up, slow vibrato)
  const n = out.length;
  const f0b = kp([[0, base * 4], [dur * 0.4, base * 5], [dur, base * 3]]);
  const src2 = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const vib = 1 + 0.04 * Math.sin(TAU * 5 * t);
    ph += f0b(t) * vib / sr; if (ph >= 1) ph -= 1;
    src2[i] = glottalPulse(ph) * 0.35;
  }
  formants(src2, sr, F, BW, G);
  shape(src2, 2.5);
  for (let i = 0; i < n; i++) out[i] += src2[i] * 0.5;
  // octave screech
  const src3 = new Float32Array(n);
  let ph3 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 900 + 400 * Math.sin(TAU * 0.8 * t);
    ph3 += TAU * f / sr;
    src3[i] = Math.sin(ph3) * Math.exp(-t / 1.2) * 0.12;
  }
  for (let i = 0; i < n; i++) out[i] += src3[i];
  biquad(out, sr, 'peak', 1500, 0.6, 9);
  biquad(out, sr, 'peak', 2900, 0.8, 5);
  return finalize(out, sr, { fadeOut: 0.06 });
}

function bossScreech(sr, rng) {
  const dur = 2.2, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const u = t / dur;
    const f = 900 + 1700 * u + 200 * Math.sin(TAU * 9 * t) + 100 * Math.sin(TAU * 23 * t);
    ph += TAU * f / sr;
    const rough = 0.6 + 0.4 * Math.sin(TAU * 35 * t);
    out[i] += Math.sin(ph) * rough * Math.sin(PI * u) * 0.4;
  }
  // harmonic chaos
  let ph2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const u = t / dur;
    const f = 1800 + 3400 * u;
    ph2 += TAU * f / sr;
    out[i] += Math.sin(ph2) * 0.15 * Math.sin(PI * u);
  }
  addNoiseBurst(out, sr, rng, 0, dur, 0.15, 'bp', 3000, 5000, 1.0);
  const rev = reverb(out, sr, { decay: 1.8, mix: 0.4, predelay: 0.01, damp: 0.5, tail: 1.8 });
  return finalize(rev, sr, { fadeOut: 0.3 });
}

function bossWing(sr, rng) {
  const dur = 1.2, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  // heavy leathery whoosh
  const nb = pink(rng, n);
  biquad(nb, sr, 'bp', (t) => 300 + 500 * Math.sin(PI * t / dur), 0.6);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const u = t / dur;
    out[i] = nb[i] * Math.sin(PI * u) * 0.6;
  }
  // cloth flap
  for (let k = 0; k < 4; k++) {
    const t = 0.1 + k * 0.22;
    addNoiseBurst(out, sr, rng, t, 0.12, 0.3, 'bp', 800, 400, 0.8);
  }
  addTone(out, sr, 0, 0.4, 80, 40, 0.3, 0.2);
  return finalize(out, sr, { fadeOut: 0.15 });
}

function bossSlam(sr, rng) {
  const dur = 1.8, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.5, 90, 30, 1.0, 0.4);
  addNoiseBurst(out, sr, rng, 0, 0.3, 0.8, 'lp', 1500, 300, 0.6);
  // debris
  for (let k = 0; k < 40; k++) {
    const t = rng.range(0.02, 1.2);
    addGrain(out, sr, rng, t, rng.range(0.02, 0.1), rng.range(0.05, 0.25), (b, s, l, r) => {
      const w = white(r, l);
      biquad(w, s, 'bp', r.range(500, 4000), 1.2);
      for (let i = 0; i < l; i++) b[i] = w[i] * Math.exp(-(i / s) / (l / s * 0.3));
    });
  }
  shape(out, 1.5);
  const rev = reverb(out, sr, { decay: 1.8, mix: 0.35, predelay: 0.01, damp: 0.55, tail: 1.8 });
  return finalize(rev, sr, { fadeOut: 0.3 });
}

function bossStep(sr, rng) {
  const dur = 0.7, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addTone(out, sr, 0, 0.3, 70, 32, 0.9, 0.4);
  addNoiseBurst(out, sr, rng, 0, 0.15, 0.5, 'lp', 800, 250, 0.7);
  addNoiseBurst(out, sr, rng, 0.02, 0.3, 0.2, 'bp', 400, 150, 1.0);
  const rev = reverb(out, sr, { decay: 1.0, mix: 0.3, predelay: 0.01, damp: 0.5, tail: 1.0 });
  return finalize(rev, sr, { fadeOut: 0.15 });
}

function bossDeath(sr, rng) {
  const dur = 5.0;
  const base = 40;
  const f0 = kp([[0, base * 1.2], [dur * 0.2, base * 1.0], [dur * 0.5, base * 0.7], [dur * 0.8, base * 0.45], [dur, base * 0.25]]);
  const F = vowelTrack([[0, 'a'], [dur * 0.3, 'o'], [dur * 0.6, 'u'], [dur, 'u']]);
  const BW = bwTrack([[0, [150, 170, 190, 220, 260]], [dur, [200, 220, 240, 270, 310]]]);
  const G = [1, 0.85, 0.65, 0.45, 0.3].map(constFn);
  const out = vocal(sr, rng, {
    dur, f0, F, BW, G,
    jitter: 0.03, shimmer: 0.25, sub: 0.9, breath: 0.4,
    amFreq: 18, amDepth: 0.5, drive: 3.0,
    attack: 0.1, release: 1.2, verb: 2.8, verbMix: 0.4,
  });
  // collapsing debris
  const n = out.length;
  for (let k = 0; k < 60; k++) {
    const t = rng.range(0.5, 4.5);
    addGrain(out, sr, rng, t, rng.range(0.03, 0.15), rng.range(0.03, 0.15), (b, s, l, r) => {
      const w = white(r, l);
      biquad(w, s, 'bp', r.range(300, 3000), 1.2);
      for (let i = 0; i < l; i++) b[i] = w[i] * Math.exp(-(i / s) / (l / s * 0.3));
    });
  }
  return finalize(out, sr, { fadeOut: 0.5 });
}

/* ------------------------------------------------------------------ */
/* MUSIC                                                               */
/* ------------------------------------------------------------------ */

function musicTension(sr, rng) {
  const dur = 20, fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  const droneF = [55, 55.3, 82.5, 110, 110.5, 164.8];
  for (let k = 0; k < droneF.length; k++) {
    const f = droneF[k];
    let ph = rng.next();
    const g = 0.05 / (1 + k * 0.3);
    for (let i = 0; i < n; i++) {
      ph += f / sr; if (ph >= 1) ph -= 1;
      out[i] += Math.sin(TAU * ph) * g;
    }
  }
  biquad(out, sr, 'lp', (t) => 180 + 100 * Math.sin(TAU * 0.05 * t) + 50 * Math.sin(TAU * 0.11 * t + 1), 0.7);
  for (let k = 0; k < 10; k++) {
    const t = rng.range(0, dur);
    modal(out, sr, [
      { f: rng.range(300, 800), d: rng.range(0.8, 2.0), g: 0.25 },
      { f: rng.range(1200, 2600), d: rng.range(0.4, 1.0), g: 0.12 },
      { f: rng.range(3000, 6500), d: rng.range(0.15, 0.4), g: 0.06 },
    ], t);
  }
  for (let k = 0; k < 5; k++) {
    const t = rng.range(0, dur - 3);
    const len = Math.floor(rng.range(1.5, 3) * sr);
    const st = Math.floor(t * sr);
    const seg = white(rng, len);
    biquad(seg, sr, 'bp', (tt) => 400 + 2500 * (tt / (len / sr)), 1.2);
    for (let i = 0; i < len; i++) { const u = i / len; seg[i] *= u * u * 0.12; }
    for (let i = 0; i < len && st + i < n; i++) out[st + i] += seg[i];
  }
  for (let k = 0; k < 12; k++) {
    const t = rng.range(0, dur);
    addTone(out, sr, t, 0.35, 65, 42, 0.35, 0.3);
    addTone(out, sr, t + 0.2, 0.3, 58, 38, 0.22, 0.2);
  }
  const rev = reverb(out, sr, { decay: 2.5, mix: 0.35, predelay: 0.02, damp: 0.6, tail: 2.5 });
  return loopify(finalizeLoop(rev, sr), sr, fade);
}

function musicCombat(sr, rng) {
  const bpm = 120, beat = 60 / bpm, bars = 8;
  const dur = bars * 4 * beat;
  const fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  const saw = makeWave('saw');
  const pattern = [0, 0, 3, 0, 5, 0, 3, 0, 0, 0, 3, 0, 7, 5, 3, 0];
  const root = 55;
  for (let bar = 0; bar < bars; bar++) {
    for (let e = 0; e < 8; e++) {
      const t = bar * 4 * beat + e * beat / 2;
      const f = root * Math.pow(2, pattern[e] / 12);
      const len = Math.floor(beat / 2 * sr);
      const st = Math.floor(t * sr);
      let ph = 0;
      for (let i = 0; i < len && st + i < n; i++) {
        const u = i / len;
        ph += f / sr; if (ph >= 1) ph -= 1;
        const x = ph * saw.length;
        const i0 = x | 0;
        const fr = x - i0;
        const a = saw[i0], b = saw[i0 + 1 === saw.length ? 0 : i0 + 1];
        let v = a + (b - a) * fr;
        v = Math.tanh(v * 2.5);
        out[st + i] += v * Math.sin(PI * u) * 0.22;
      }
    }
  }
  for (let bar = 0; bar < bars; bar++) {
    for (let bi = 0; bi < 2; bi++) {
      const t = (bar * 4 + bi * 2) * beat;
      addTone(out, sr, t, 0.45, 95, 48, 0.55, 0.4);
      addNoiseBurst(out, sr, rng, t, 0.08, 0.18, 'lp', 500, 200, 0.7);
    }
    for (let e = 1; e < 8; e += 2) {
      const t = bar * 4 * beat + e * beat / 2;
      addClick(out, sr, rng, t, 0.12, 6000, 2, 0.01);
    }
  }
  for (let bar = 0; bar < bars; bar++) {
    const t = bar * 4 * beat;
    const len = Math.floor(4 * beat * sr);
    const st = Math.floor(t * sr);
    for (let k = 0; k < 4; k++) {
      const f = 220 * Math.pow(2, (k * 3 + bar) / 12);
      let ph = rng.next();
      for (let i = 0; i < len && st + i < n; i++) {
        const u = i / len;
        ph += f / sr; if (ph >= 1) ph -= 1;
        out[st + i] += Math.sin(TAU * ph) * Math.sin(PI * u) * 0.03;
      }
    }
  }
  const rev = reverb(out, sr, { decay: 1.8, mix: 0.3, predelay: 0.01, damp: 0.5, tail: 1.8 });
  return loopify(finalizeLoop(rev, sr), sr, fade);
}

function musicBoss(sr, rng) {
  const bpm = 128, beat = 60 / bpm, bars = 8;
  const dur = bars * 4 * beat;
  const fade = 2;
  const n = Math.floor((dur + fade) * sr);
  const out = new Float32Array(n);
  const saw = makeWave('saw');
  // D minor: D2 73.42, F2 87.31, A2 110, C2 65.41, D3 146.83
  const D2 = 73.42, F2 = 87.31, A2 = 110, C2 = 65.41;
  // ostinato strings (8th notes)
  const ost = [D2, D2, F2, D2, A2, D2, F2, C2];
  for (let bar = 0; bar < bars; bar++) {
    for (let e = 0; e < 8; e++) {
      const t = bar * 4 * beat + e * beat / 2;
      const f = ost[(e + bar * 2) % 8];
      const len = Math.floor(beat / 2 * sr);
      const st = Math.floor(t * sr);
      let ph = 0;
      for (let i = 0; i < len && st + i < n; i++) {
        const u = i / len;
        ph += f / sr; if (ph >= 1) ph -= 1;
        const x = ph * saw.length;
        const i0 = x | 0;
        const fr = x - i0;
        const a = saw[i0], b = saw[i0 + 1 === saw.length ? 0 : i0 + 1];
        out[st + i] += (a + (b - a) * fr) * Math.sin(PI * u) * 0.12;
      }
    }
  }
  // huge drums
  for (let bar = 0; bar < bars; bar++) {
    for (let b = 0; b < 4; b++) {
      const t = (bar * 4 + b) * beat;
      addTone(out, sr, t, 0.5, 100, 45, 0.7, 0.4);
      addNoiseBurst(out, sr, rng, t, 0.1, 0.25, 'lp', 600, 200, 0.7);
      if (b === 1 || b === 3) {
        addTone(out, sr, t, 0.3, 180, 90, 0.3, 0.3);
        addNoiseBurst(out, sr, rng, t, 0.15, 0.2, 'bp', 2000, 1000, 0.8);
      }
    }
  }
  // low brass stabs (saw stacks with formant)
  const stabs = [[0, D2], [1.5, F2], [2.5, A2], [3.5, C2]];
  for (let bar = 0; bar < bars; bar++) {
    for (let si = 0; si < stabs.length; si++) {
      const t = bar * 4 * beat + stabs[si][0] * beat;
      const f = stabs[si][1];
      const len = Math.floor(0.4 * beat * sr);
      const st = Math.floor(t * sr);
      for (let h = 0; h < 4; h++) {
        const ff = f * (1 + h * 0.003);
        let ph = rng.next();
        for (let i = 0; i < len && st + i < n; i++) {
          const u = i / len;
          ph += ff / sr; if (ph >= 1) ph -= 1;
          const x = ph * saw.length;
          const i0 = x | 0;
          const fr = x - i0;
          const a = saw[i0], b = saw[i0 + 1 === saw.length ? 0 : i0 + 1];
          out[st + i] += (a + (b - a) * fr) * Math.sin(PI * u) * 0.05;
        }
      }
    }
  }
  // choir-like formant pad
  const padF = [D2 * 2, F2 * 2, A2 * 2];
  for (let k = 0; k < padF.length; k++) {
    const f = padF[k];
    let ph = rng.next();
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const vib = 1 + 0.005 * Math.sin(TAU * 4 * t + k);
      ph += f * vib / sr; if (ph >= 1) ph -= 1;
      out[i] += glottalPulse(ph) * 0.04;
    }
  }
  biquad(out, sr, 'lp', 2500, 0.5);
  const rev = reverb(out, sr, { decay: 2.2, mix: 0.35, predelay: 0.015, damp: 0.55, tail: 2.2 });
  return loopify(finalizeLoop(rev, sr), sr, fade);
}

function sting(sr, rng) {
  const dur = 2.5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const freqs = [110, 116.5, 155.6, 164.8, 233.1, 246.9];
  for (let k = 0; k < freqs.length; k++) {
    const f = freqs[k];
    let ph = rng.next();
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += f / sr; if (ph >= 1) ph -= 1;
      out[i] += Math.sin(TAU * ph) * Math.exp(-t / 0.8) * 0.12;
    }
  }
  modal(out, sr, [
    { f: 800, d: 1.5, g: 0.3 }, { f: 1800, d: 1.0, g: 0.15 }, { f: 3200, d: 0.5, g: 0.08 },
  ], 0);
  addNoiseBurst(out, sr, rng, 0, 0.3, 0.3, 'bp', 2000, 500, 0.8);
  const rev = reverb(out, sr, { decay: 2.0, mix: 0.4, predelay: 0.01, damp: 0.5, tail: 2.0 });
  return finalize(rev, sr, { fadeOut: 0.3 });
}

/* ------------------------------------------------------------------ */
/* builder table                                                       */
/* ------------------------------------------------------------------ */

const B = {};

B.rifle = (sr, rng) => gunshot(sr, rng, { dur: 1.15, bodyF: 150, bodyDrop: 0.5, crack: 1.0, body: 0.9, boltT: 0.03, verb: 0.9, slap: 1.0 });
B.shotgun = (sr, rng) => gunshot(sr, rng, { dur: 1.6, bodyF: 90, bodyDrop: 0.6, crack: 1.2, body: 1.1, boltT: 0.04, verb: 1.4, slap: 1.2 });
B.pistol = (sr, rng) => gunshot(sr, rng, { dur: 0.7, bodyF: 200, bodyDrop: 0.45, crack: 0.9, body: 0.7, boltT: 0.025, verb: 0.45, slap: 0.5 });

B.empty = (sr, rng) => {
  const dur = 0.25, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addClick(out, sr, rng, 0.0, 0.8, 3000, 2.0, 0.02);
  addClick(out, sr, rng, 0.045, 0.6, 3500, 2.0, 0.02);
  addClick(out, sr, rng, 0.09, 0.4, 2500, 1.5, 0.02);
  return finalize(out, sr, { fadeOut: 0.02 });
};

B.reload_out = (sr, rng) => {
  const dur = 0.5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addClick(out, sr, rng, 0.0, 0.8, 3000, 1.5, 0.02);
  addTone(out, sr, 0.06, 0.3, 180, 580, 0.3, 0.2);
  addNoiseBurst(out, sr, rng, 0.05, 0.2, 0.2, 'bp', 1500, 800, 0.8);
  addClick(out, sr, rng, 0.3, 0.4, 2000, 1.5, 0.02);
  return finalize(out, sr, { fadeOut: 0.05 });
};

B.reload_in = (sr, rng) => {
  const dur = 0.6, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0.0, 0.15, 0.3, 'bp', 1200, 600, 0.8);
  addClick(out, sr, rng, 0.15, 0.7, 2500, 1.5, 0.02);
  addClick(out, sr, rng, 0.22, 0.5, 3000, 1.5, 0.02);
  addTone(out, sr, 0.3, 0.2, 400, 200, 0.3, 0.2);
  addClick(out, sr, rng, 0.45, 0.6, 1800, 1.5, 0.02);
  return finalize(out, sr, { fadeOut: 0.05 });
};

B.bolt = (sr, rng) => {
  const dur = 0.5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addClick(out, sr, rng, 0.0, 0.7, 2800, 1.5, 0.02);
  addClick(out, sr, rng, 0.08, 0.6, 3200, 1.5, 0.02);
  addNoiseBurst(out, sr, rng, 0.05, 0.1, 0.2, 'bp', 2000, 1000, 1.0);
  addClick(out, sr, rng, 0.2, 0.5, 2400, 1.5, 0.02);
  addClick(out, sr, rng, 0.3, 0.6, 2800, 1.5, 0.02);
  return finalize(out, sr, { fadeOut: 0.05 });
};

B.pump = (sr, rng) => {
  const dur = 0.5, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0.0, 0.12, 0.4, 'bp', 1000, 500, 0.8);
  addClick(out, sr, rng, 0.12, 0.6, 2200, 1.5, 0.02);
  addNoiseBurst(out, sr, rng, 0.15, 0.12, 0.35, 'bp', 900, 400, 0.8);
  addClick(out, sr, rng, 0.28, 0.5, 1800, 1.5, 0.02);
  return finalize(out, sr, { fadeOut: 0.05 });
};

B.switch = (sr, rng) => {
  const dur = 0.35, n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  addNoiseBurst(out, sr, rng, 0.0, 0.1, 0.3, 'bp', 1500, 800, 0.8);
  addClick(out, sr, rng, 0.1, 0.5, 2500, 1.5, 0.02);
  addClick(out, sr, rng, 0.2, 0.4, 2000, 1.5, 0.02);
  return finalize(out, sr, { fadeOut: 0.05 });
};

B.impact_flesh = impactFlesh;
B.impact_concrete = impactConcrete;
B.impact_metal = impactMetal;
B.impact_wood = impactWood;
B.impact_glass = impactGlass;
B.ricochet = ricochet;
B.explosion = explosion;
B.glass_break = glassBreak;
B.wood_break = woodBreak;
B.door = door;

B.step_concrete = (sr, rng) => footstep(sr, rng, 'concrete');
B.step_wet = (sr, rng) => footstep(sr, rng, 'wet');
B.step_metal = (sr, rng) => footstep(sr, rng, 'metal');
B.step_tile = (sr, rng) => footstep(sr, rng, 'tile');
B.step_dirt = (sr, rng) => footstep(sr, rng, 'dirt');

B.jump = jump;
B.land = land;
B.cloth = cloth;
B.climb = climb;
B.hurt = hurt;
B.breath = breath;
B.heartbeat = heartbeat;
B.heal = heal;
B.pickup = pickup;
B.ui = ui;

for (let i = 1; i <= 4; i++) B['growl' + i] = (sr, rng) => growl(sr, rng, i);
for (let i = 1; i <= 3; i++) B['moan' + i] = (sr, rng) => moan(sr, rng, i);
for (let i = 1; i <= 3; i++) B['snarl' + i] = (sr, rng) => snarl(sr, rng, i);
for (let i = 1; i <= 3; i++) B['zattack' + i] = (sr, rng) => zattack(sr, rng, i);
for (let i = 1; i <= 3; i++) B['zdeath' + i] = (sr, rng) => zdeath(sr, rng, i);
B.runner_scream = runnerScream;
B.brute_roar = bruteRoar;
B.spitter_gurgle = spitterGurgle;
B.acid_spit = acidSpit;
B.acid_hit = acidHit;
B.stalker_hiss = stalkerHiss;
B.bite = bite;
for (let i = 1; i <= 3; i++) B['scream_far' + i] = (sr, rng) => screamFar(sr, rng, i);
for (let i = 1; i <= 2; i++) B['thunder' + i] = (sr, rng) => thunder(sr, rng, i);

B.wind = windLoop;
B.rain = rainLoop;
B.fire = fireLoop;
B.city = cityLoop;
B.heli = heliLoop;
B.radio = radio;
B.siren_far = sirenFar;
B.flies = fliesLoop;
B.buzz = buzzLoop;
B.generator = generatorLoop;
B.metal_creak = metalCreak;

B.civ_help1 = (sr, rng) => civHelp(sr, rng, 1);
B.civ_help2 = (sr, rng) => civHelp(sr, rng, 2);
B.civ_pain = civPain;
B.civ_thanks = civThanks;

B.boss_roar = bossRoar;
B.boss_screech = bossScreech;
B.boss_wing = bossWing;
B.boss_slam = bossSlam;
B.boss_step = bossStep;
B.boss_death = bossDeath;

B.music_tension = musicTension;
B.music_combat = musicCombat;
B.music_boss = musicBoss;
B.sting = sting;

/* ------------------------------------------------------------------ */
/* SOUNDS metadata                                                     */
/* ------------------------------------------------------------------ */

function S(loop, gain, ref, max, bus, verb) {
  return { loop: !!loop, gain, ref, max, bus, verb: verb == null ? 0.2 : verb };
}

export const SOUNDS = {
  rifle: S(false, 1.0, 2, 150, 'sfx', 0.9),
  shotgun: S(false, 1.1, 2, 150, 'sfx', 1.4),
  pistol: S(false, 0.8, 2, 100, 'sfx', 0.45),
  empty: S(false, 0.4, 1.5, 30, 'sfx', 0.2),
  reload_out: S(false, 0.4, 1.5, 25, 'sfx', 0.2),
  reload_in: S(false, 0.4, 1.5, 25, 'sfx', 0.2),
  bolt: S(false, 0.4, 1.5, 30, 'sfx', 0.2),
  pump: S(false, 0.4, 1.5, 30, 'sfx', 0.2),
  switch: S(false, 0.3, 1.5, 20, 'sfx', 0.15),
  impact_flesh: S(false, 0.5, 1.5, 30, 'sfx', 0.2),
  impact_concrete: S(false, 0.6, 2, 60, 'sfx', 0.4),
  impact_metal: S(false, 0.5, 2, 60, 'sfx', 0.4),
  impact_wood: S(false, 0.5, 2, 50, 'sfx', 0.3),
  impact_glass: S(false, 0.5, 2, 50, 'sfx', 0.4),
  ricochet: S(false, 0.5, 2, 100, 'sfx', 0.8),
  explosion: S(false, 1.2, 4, 200, 'sfx', 2.2),
  glass_break: S(false, 0.7, 2, 80, 'sfx', 1.0),
  wood_break: S(false, 0.6, 2, 60, 'sfx', 0.5),
  door: S(false, 0.4, 2, 40, 'sfx', 0.5),
  step_concrete: S(false, 0.25, 1.2, 15, 'sfx', 0.1),
  step_wet: S(false, 0.28, 1.2, 15, 'sfx', 0.1),
  step_metal: S(false, 0.25, 1.2, 15, 'sfx', 0.15),
  step_tile: S(false, 0.25, 1.2, 15, 'sfx', 0.15),
  step_dirt: S(false, 0.25, 1.2, 15, 'sfx', 0.1),
  jump: S(false, 0.3, 1.5, 20, 'sfx', 0.1),
  land: S(false, 0.4, 1.5, 25, 'sfx', 0.2),
  cloth: S(false, 0.15, 1, 10, 'sfx', 0.05),
  climb: S(false, 0.25, 1.5, 20, 'sfx', 0.15),
  hurt: S(false, 0.4, 1.5, 20, 'voice', 0.3),
  breath: S(false, 0.2, 1, 10, 'voice', 0.1),
  heartbeat: S(false, 0.35, 1, 10, 'sfx', 0.05),
  heal: S(false, 0.3, 1.5, 15, 'sfx', 0.2),
  pickup: S(false, 0.3, 1.5, 15, 'sfx', 0.15),
  ui: S(false, 0.25, 1, 10, 'sfx', 0.05),
  growl1: S(false, 0.6, 3, 60, 'voice', 0.9),
  growl2: S(false, 0.6, 3, 60, 'voice', 0.9),
  growl3: S(false, 0.6, 3, 60, 'voice', 0.9),
  growl4: S(false, 0.6, 3, 60, 'voice', 0.9),
  moan1: S(false, 0.5, 3, 60, 'voice', 1.6),
  moan2: S(false, 0.5, 3, 60, 'voice', 1.6),
  moan3: S(false, 0.5, 3, 60, 'voice', 1.6),
  snarl1: S(false, 0.6, 3, 50, 'voice', 0.5),
  snarl2: S(false, 0.6, 3, 50, 'voice', 0.5),
  snarl3: S(false, 0.6, 3, 50, 'voice', 0.5),
  zattack1: S(false, 0.6, 3, 50, 'voice', 0.6),
  zattack2: S(false, 0.6, 3, 50, 'voice', 0.6),
  zattack3: S(false, 0.6, 3, 50, 'voice', 0.6),
  zdeath1: S(false, 0.5, 3, 60, 'voice', 1.8),
  zdeath2: S(false, 0.5, 3, 60, 'voice', 1.8),
  zdeath3: S(false, 0.5, 3, 60, 'voice', 1.8),
  runner_scream: S(false, 0.7, 4, 80, 'voice', 1.2),
  brute_roar: S(false, 0.9, 5, 120, 'voice', 1.8),
  spitter_gurgle: S(false, 0.5, 3, 50, 'voice', 0.6),
  acid_spit: S(false, 0.5, 2, 40, 'voice', 0.3),
  acid_hit: S(false, 0.5, 2, 40, 'sfx', 0.4),
  stalker_hiss: S(false, 0.5, 3, 50, 'voice', 0.5),
  bite: S(false, 0.5, 2, 30, 'voice', 0.2),
  scream_far1: S(false, 0.5, 10, 200, 'voice', 2.8),
  scream_far2: S(false, 0.5, 10, 200, 'voice', 2.8),
  scream_far3: S(false, 0.5, 10, 200, 'voice', 2.8),
  thunder1: S(false, 0.8, 20, 400, 'amb', 2.5),
  thunder2: S(false, 0.8, 20, 400, 'amb', 2.5),
  wind: S(true, 0.3, 1, 1, 'amb', 0.0),
  rain: S(true, 0.3, 1, 1, 'amb', 0.0),
  fire: S(true, 0.25, 1, 1, 'amb', 0.0),
  city: S(true, 0.25, 1, 1, 'amb', 0.0),
  heli: S(true, 0.6, 8, 200, 'amb', 0.3),
  radio: S(false, 0.3, 1.5, 20, 'sfx', 0.2),
  siren_far: S(false, 0.4, 20, 300, 'amb', 2.0),
  flies: S(true, 0.15, 1, 1, 'amb', 0.0),
  buzz: S(true, 0.15, 1, 1, 'amb', 0.0),
  civ_help1: S(false, 0.6, 3, 60, 'voice', 0.9),
  civ_help2: S(false, 0.6, 3, 60, 'voice', 0.9),
  civ_pain: S(false, 0.6, 3, 60, 'voice', 0.8),
  civ_thanks: S(false, 0.5, 3, 60, 'voice', 0.7),
  boss_roar: S(false, 1.0, 8, 200, 'voice', 2.2),
  boss_screech: S(false, 0.9, 8, 200, 'voice', 1.8),
  boss_wing: S(false, 0.7, 6, 150, 'sfx', 0.5),
  boss_slam: S(false, 1.0, 6, 200, 'sfx', 1.8),
  boss_step: S(false, 0.6, 5, 100, 'sfx', 1.0),
  boss_death: S(false, 1.0, 8, 200, 'voice', 2.8),
  generator: S(true, 0.3, 3, 60, 'amb', 0.2),
  metal_creak: S(false, 0.3, 5, 80, 'sfx', 1.2),
  music_tension: S(true, 0.5, 1, 1, 'music', 0.0),
  music_combat: S(true, 0.5, 1, 1, 'music', 0.0),
  music_boss: S(true, 0.5, 1, 1, 'music', 0.0),
  sting: S(false, 0.6, 1, 1, 'music', 2.0),
};

/* ------------------------------------------------------------------ */
/* entry point                                                         */
/* ------------------------------------------------------------------ */

export function synth(name, sampleRate) {
  const sr = sampleRate || 44100;
  const fn = B[name];
  if (!fn) return new Float32Array(0);
  const rng = new Rng(hash(name) ^ 0x9e3779b9);
  const out = fn(sr, rng);
  if (!(out instanceof Float32Array)) return new Float32Array(0);
  return out;
}

export default synth;
