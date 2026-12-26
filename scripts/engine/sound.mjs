/**
 * Engine sound synthesis for the walkthrough.
 *
 * Usage:
 *   node scripts/engine/sound.mjs [engine-walkthrough-silent.json] [out.mp4]
 *
 * Reads the recorded telemetry JSON, synthesizes the engine sound at the real
 * tachometer speed (48 kHz, 16-bit stereo WAV next to the JSON), and, when the
 * matching silent MP4 exists, muxes the WAV onto a copy of the video with ffmpeg.
 * All randomness is seeded, so the result is reproducible.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const SR = 48000;
const TAU = Math.PI * 2;

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

class Biquad {
  constructor() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
  }
  process(x) {
    const y =
      this.b0 * x +
      this.b1 * this.x1 +
      this.b2 * this.x2 -
      this.a1 * this.y1 -
      this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class FeedbackDelay {
  constructor(delaySamples, bufferSize) {
    this.delay = delaySamples;
    this.buf = new Float32Array(bufferSize);
    this.w = 0;
    this.lp = 0;
  }
  process(x, gain, lpAlpha) {
    const N = this.buf.length;
    const readPos = (this.w - this.delay + N) % N;
    const i0 = Math.floor(readPos);
    const frac = readPos - i0;
    const yd =
      this.buf[i0] * (1 - frac) + this.buf[(i0 + 1) % N] * frac;
    this.lp += lpAlpha * (yd - this.lp);
    const y = x + gain * this.lp;
    this.buf[this.w] = y;
    this.w = (this.w + 1) % N;
    return y;
  }
}

function setBandPass(bq, fc, Q, gain) {
  const w0 = (TAU * fc) / SR;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const alpha = sinw / (2 * Q);
  const a0 = 1 + alpha;
  bq.b0 = (gain * alpha) / a0;
  bq.b1 = 0;
  bq.b2 = (-gain * alpha) / a0;
  bq.a1 = (-2 * cosw) / a0;
  bq.a2 = (1 - alpha) / a0;
}

function setLowPass(bq, fc, Q) {
  const w0 = (TAU * fc) / SR;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const alpha = sinw / (2 * Q);
  const a0 = 1 + alpha;
  bq.b0 = (1 - cosw) / 2 / a0;
  bq.b1 = (1 - cosw) / a0;
  bq.b2 = (1 - cosw) / 2 / a0;
  bq.a1 = (-2 * cosw) / a0;
  bq.a2 = (1 - alpha) / a0;
}

function setHighPass(bq, fc, Q) {
  const w0 = (TAU * fc) / SR;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const alpha = sinw / (2 * Q);
  const a0 = 1 + alpha;
  bq.b0 = (1 + cosw) / 2 / a0;
  bq.b1 = -(1 + cosw) / a0;
  bq.b2 = (1 + cosw) / 2 / a0;
  bq.a1 = (-2 * cosw) / a0;
  bq.a2 = (1 - alpha) / a0;
}

function buildPulseTable() {
  const size = 1024;
  const table = new Float32Array(size);
  const maxAge = 180;
  for (let i = 0; i < size; i++) {
    const theta = (i / (size - 1)) * maxAge;
    const rise = theta < 6 ? theta / 6 : 1;
    const decay = Math.exp(-Math.max(0, theta - 6) / 55);
    const neg = 0.35 * Math.exp(-Math.pow((theta - 85) / 16, 2));
    table[i] = rise * decay - neg;
  }
  return table;
}

function pulseShapeFromTable(table, age) {
  const maxAge = 180;
  const x = clamp(age / maxAge, 0, 1) * (table.length - 1);
  const i0 = Math.floor(x);
  const i1 = i0 + 1 < table.length ? i0 + 1 : i0;
  const f = x - i0;
  return table[i0] * (1 - f) + table[i1] * f;
}

function readTelemetry(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.columns) || !Array.isArray(data.rows)) {
    throw new Error('Invalid telemetry JSON');
  }
  const col = {};
  data.columns.forEach((c, i) => {
    col[c] = i;
  });
  for (const k of ['rpm', 'throttle', 'load', 'playing']) {
    if (col[k] === undefined) throw new Error(`Missing column ${k}`);
  }
  const rows = data.rows;
  if (rows.length === 0) throw new Error('No telemetry rows');
  const fps = Number(data.fps) || 30;
  const len = rows.length;
  const times = new Float64Array(len);
  const rpms = new Float64Array(len);
  const throttles = new Float64Array(len);
  const loads = new Float64Array(len);
  const playings = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const r = rows[i];
    let t = col.t !== undefined ? Number(r[col.t]) : i / fps;
    if (!Number.isFinite(t)) t = i / fps;
    times[i] = t;
    rpms[i] = Number(r[col.rpm]) || 0;
    throttles[i] = Number(r[col.throttle]) || 0;
    loads[i] = Number(r[col.load]) || 0;
    playings[i] = Number(r[col.playing]) || 0;
  }
  let duration = Number(data.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    duration = Math.max(times[len - 1], len / fps);
  }
  return { fps, duration, times, rpms, throttles, loads, playings };
}

function findSteadyMoments(times, rpms, playings) {
  const windowSec = 0.5;
  const candidates = [];
  for (let i = 0; i < rpms.length; i++) {
    const t0 = times[i];
    const t1 = t0 + windowSec;
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let count = 0;
    let playingOk = true;
    let covered = false;
    for (let j = i; j < rpms.length; j++) {
      const tj = times[j];
      if (tj > t1 + 1e-9) {
        covered = true;
        break;
      }
      const r = rpms[j];
      if (!Number.isFinite(r)) {
        playingOk = false;
      } else {
        if (r < min) min = r;
        if (r > max) max = r;
        sum += r;
      }
      if (Math.abs(playings[j] - 1) > 1e-6) playingOk = false;
      count++;
    }
    if (
      !covered &&
      times.length > 0 &&
      times[times.length - 1] >= t1 - 1e-9
    ) {
      covered = true;
    }
    if (!covered || count < 2 || !playingOk) continue;
    const mean = sum / count;
    if (!(mean > 0)) continue;
    if (min < mean * 0.995 || max > mean * 1.005) continue;
    candidates.push({
      i,
      t: t0 + windowSec / 2,
      rpm: mean,
      range: max - min,
    });
  }

  candidates.sort((a, b) => a.range - b.range || a.t - b.t);
  const byBucket = new Map();
  for (const c of candidates) {
    const bucket = Math.floor(c.rpm / 250);
    if (!byBucket.has(bucket)) byBucket.set(bucket, c);
  }
  const bucketMoments = Array.from(byBucket.values());
  bucketMoments.sort((a, b) => a.rpm - b.rpm || a.t - b.t);

  const chosen = [];
  if (bucketMoments.length <= 8) {
    chosen.push(...bucketMoments);
  } else {
    for (let k = 0; k < 8; k++) {
      const index = Math.round((k * (bucketMoments.length - 1)) / 7);
      chosen.push(bucketMoments[index]);
    }
  }
  chosen.sort((a, b) => a.t - b.t);
  return chosen;
}

function estimateFundamental(data, start, N, expected) {
  if (!(expected > 0) || N < 2) return null;
  const weights = new Float64Array(5);
  for (let k = 1; k <= 5; k++) weights[k - 1] = 1 / Math.sqrt(k);

  const score = (f) => {
    let total = 0;
    for (let k = 1; k <= 5; k++) {
      const freq = k * f;
      if (freq <= 0 || freq >= SR / 2) return 0;
      const w = (TAU * freq) / SR;
      const coeff = 2 * Math.cos(w);
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < N; i++) {
        const s0 = data[start + i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      let power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
      if (power < 0) power = 0;
      total += Math.sqrt(power) * weights[k - 1];
    }
    return total;
  };

  const coarseSteps = Math.round((1.33 - 0.75) / 0.0025);
  let bestFactor = 0.75;
  let bestFreq = expected * bestFactor;
  let bestScore = -Infinity;
  for (let j = 0; j <= coarseSteps; j++) {
    const factor = 0.75 + j * 0.0025;
    const value = score(expected * factor);
    if (value > bestScore) {
      bestScore = value;
      bestFactor = factor;
      bestFreq = expected * factor;
    }
  }
  if (!(bestScore > 0)) return null;

  const centerFactor = bestFactor;
  for (let j = -5; j <= 5; j++) {
    const factor = clamp(centerFactor + j * 0.0005, 0.75, 1.33);
    const value = score(expected * factor);
    if (value > bestScore) {
      bestScore = value;
      bestFactor = factor;
      bestFreq = expected * factor;
    }
  }
  return bestFreq;
}

function measureSegment(win, mono, start, length, scale) {
  const fftSize = 1 << Math.ceil(Math.log2(length));
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  re.set(win);

  for (let i = 1, j = 0; i < fftSize; i++) {
    let bit = fftSize >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let size = 2; size <= fftSize; size <<= 1) {
    const half = size >> 1;
    const angle = -TAU / size;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (let i = 0; i < fftSize; i += size) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j;
        const b = a + half;
        const br = re[b] * wr - im[b] * wi;
        const bi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - br;
        im[b] = im[a] - bi;
        re[a] += br;
        im[a] += bi;
        const nextWr = wr * cos - wi * sin;
        wi = wr * sin + wi * cos;
        wr = nextWr;
      }
    }
  }

  let lowEnergy = 0;
  let totalEnergy = 0;
  for (let i = 1; i < fftSize / 2; i++) {
    const energy = re[i] * re[i] + im[i] * im[i];
    totalEnergy += energy;
    if ((i * SR) / fftSize < 120) lowEnergy += energy;
  }

  let sumSquares = 0;
  for (let i = 0; i < length; i++) {
    const x = mono[start + i] * scale;
    sumSquares += x * x;
  }
  const rms = Math.sqrt(sumSquares / length);
  return {
    rmsDb: rms > 0 ? 20 * Math.log10(rms) : -Infinity,
    lowPct: totalEnergy > 0 ? (100 * lowEnergy) / totalEnergy : 0,
  };
}

function analyze(mono, moments, scale = 1) {
  console.log(' rpm   expected Hz  measured Hz   diff %   RMS dB   % < 120 Hz');
  let warn = false;
  const segSec = 0.5;
  const Nseg = Math.round(segSec * SR);
  for (const m of moments) {
    const smoothRpm = m.smoothedRpm;
    if (!Number.isFinite(smoothRpm) || smoothRpm <= 0) continue;
    const expected = smoothRpm / 30;
    const start = Math.round((m.t - segSec / 2) * SR);
    if (start < 0 || start + Nseg > mono.length) continue;
    const win = new Float32Array(Nseg);
    for (let i = 0; i < Nseg; i++) {
      const w = 0.5 * (1 - Math.cos((TAU * i) / (Nseg - 1)));
      win[i] = mono[start + i] * w;
    }
    const measured = estimateFundamental(win, 0, Nseg, expected);
    if (measured == null) continue;
    const metrics = measureSegment(win, mono, start, Nseg, scale);
    const diff = ((measured - expected) / expected) * 100;
    const rmsText = metrics.rmsDb.toFixed(1).padStart(8);
    const lowText = metrics.lowPct.toFixed(1).padStart(12);
    console.log(
      `${m.rpm.toFixed(0).padStart(5)} ${expected
        .toFixed(1)
        .padStart(12)} ${measured.toFixed(1).padStart(12)} ${diff
        .toFixed(1)
        .padStart(7)} ${rmsText} ${lowText}`
    );
    if (Math.abs(diff) > 3) {
      warn = true;
      console.warn(
        `Warning: rpm ${m.rpm.toFixed(0)} expected ${expected.toFixed(
          1
        )} Hz measured ${measured.toFixed(1)} Hz (${diff.toFixed(1)}%)`
      );
    }
  }
  if (warn) {
    console.warn(
      'Warning: some measured frequencies differ by more than 3 percent.'
    );
  }
}

function writeWav(file, mono, d11, d17, gWidth, scale) {
  const N = mono.length;
  const dataSize = N * 4;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  let off = 44;
  for (let n = 0; n < N; n++) {
    const s = mono[n];
    const l = s + (n >= d11 ? gWidth * mono[n - d11] : 0);
    const r = s + (n >= d17 ? gWidth * mono[n - d17] : 0);
    let li = Math.round(l * scale * 32767);
    let ri = Math.round(r * scale * 32767);
    if (li > 32767) li = 32767;
    else if (li < -32768) li = -32768;
    if (ri > 32767) ri = 32767;
    else if (ri < -32768) ri = -32768;
    buf.writeInt16LE(li, off);
    off += 2;
    buf.writeInt16LE(ri, off);
    off += 2;
  }
  fs.writeFileSync(file, buf);
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}\n${stderr}`));
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error(
      'Usage: node scripts/engine/sound.mjs [engine-walkthrough-silent.json] [out.mp4]'
    );
    process.exit(1);
  }
  const inputJson = args[0];
  const outMp4 = args[1] || null;
  const ext = path.extname(inputJson);
  const base = path.basename(inputJson, ext);
  const dir = path.dirname(inputJson);
  const wavPath = path.join(dir, base + '.wav');
  const silentVideo = path.join(dir, base + '.mp4');
  let finalOut = outMp4;
  if (!finalOut) {
    finalOut = path.join(dir, base.replace(/-silent$/, '') + '.mp4');
    if (finalOut === silentVideo) {
      console.error(
        `Default output ${finalOut} would overwrite the silent video; specify out.mp4`
      );
      process.exit(1);
    }
  }

  const tele = readTelemetry(inputJson);
  const { fps, duration, times, rpms, throttles, loads, playings } = tele;
  const N = Math.round(duration * SR);
  if (N <= 0) throw new Error('duration must be positive');

  const mono = new Float32Array(N);
  const moments = findSteadyMoments(times, rpms, playings);
  const rpmProbes = new Map();
  for (const m of moments) {
    const mid =
      Math.round((m.t - 0.25) * SR) + Math.round(0.25 * SR);
    if (mid < 0 || mid >= N) continue;
    let probes = rpmProbes.get(mid);
    if (!probes) {
      probes = [];
      rpmProbes.set(mid, probes);
    }
    probes.push(m);
  }

  const ORDER = [0, 2, 3, 1];
  const CYL_AMP = [1.0, 0.93, 1.04, 0.9];
  const CYL_DELAY_MS = [0, 0.35, 0.9, 0.6];
  const MAX_PULSES = 8;
  const MAX_PULSE_AGE = 180;
  const pulseTable = buildPulseTable();
  const pulses = [];

  let rowIdx = 0;
  let sRpm = rpms[0] || 0;
  let sThrottle = throttles[0] || 0;
  let sLoad = loads[0] || 0;
  let sPlaying = playings[0] || 0;
  const alphaSmooth = 1 - Math.exp(-1 / (SR * 0.025));
  const alphaDuck = 1 - Math.exp(-1 / (SR * 0.18));
  let duck = 1;
  let rev = 0;
  let lastFireIndex = 0;
  let lastTickIndex = 0;
  let tickAge = 0;
  let beltPhase = 0;
  let throttle13 = Math.pow(clamp(sThrottle, 0, 1), 1.3);

  const d1 = new FeedbackDelay(6.1e-3 * SR, 1024);
  const d2 = new FeedbackDelay(3.7e-3 * SR, 1024);
  const alphaLp1 = 1 - Math.exp((-TAU * 2200) / SR);

  const bp95 = new Biquad();
  const bp190 = new Biquad();
  const bp420 = new Biquad();
  const bp880 = new Biquad();
  const bp1700 = new Biquad();
  const bodyLP = new Biquad();
  const intakeBP = new Biquad();
  const mechBP = new Biquad();
  const finalHP = new Biquad();
  const lowAlpha = 1 - Math.exp((-TAU * 110) / SR);
  const shelfCutMax = 1 - Math.pow(10, -7 / 20);
  let low = 0;

  const rngShot = mulberry32(0x12345678);
  const rngExhaust = mulberry32(0x9abcdef0);
  const rngIntake = mulberry32(0xdeadbeef);
  const rngTick = mulberry32(0xfeedface);

  const baseGains = [0.22, 1.3, 1.05, 0.9, 0.75];
  const idleLevel = Math.pow(10, -6 / 20);
  const levelRange = 1 - idleLevel;
  const biquads = [bp95, bp190, bp420, bp880, bp1700];
  const resFreqs = [95, 190, 420, 880, 1700];
  const resQs = [2, 2.5, 3, 3, 2.5];

  for (let n = 0; n < N; n++) {
    const t = n / SR;
    while (rowIdx + 1 < times.length && times[rowIdx + 1] <= t) rowIdx++;
    let rawRpm;
    let rawThrottle;
    let rawLoad;
    let rawPlaying;
    if (rowIdx + 1 < times.length) {
      const t0 = times[rowIdx];
      const t1 = times[rowIdx + 1];
      let f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      if (f < 0) f = 0;
      else if (f > 1) f = 1;
      rawRpm = rpms[rowIdx] + (rpms[rowIdx + 1] - rpms[rowIdx]) * f;
      rawThrottle =
        throttles[rowIdx] + (throttles[rowIdx + 1] - throttles[rowIdx]) * f;
      rawLoad = loads[rowIdx] + (loads[rowIdx + 1] - loads[rowIdx]) * f;
      rawPlaying =
        playings[rowIdx] + (playings[rowIdx + 1] - playings[rowIdx]) * f;
    } else {
      rawRpm = rpms[rowIdx] || 0;
      rawThrottle = throttles[rowIdx] || 0;
      rawLoad = loads[rowIdx] || 0;
      rawPlaying = playings[rowIdx] || 0;
    }
    sRpm += alphaSmooth * (rawRpm - sRpm);
    sThrottle += alphaSmooth * (rawThrottle - sThrottle);
    sLoad += alphaSmooth * (rawLoad - sLoad);
    sPlaying += alphaSmooth * (rawPlaying - sPlaying);

    const probeMoments = rpmProbes.get(n);
    if (probeMoments) {
      for (const m of probeMoments) m.smoothedRpm = sRpm;
    }

    const rpmNorm = clamp(sRpm / 6500, 0, 1);
    const load = clamp(sLoad, 0, 1);
    const throttle = clamp(sThrottle, 0, 1);

    rev += sRpm / 60 / SR;
    const firePhase = rev * 2;
    const fireIndex = Math.floor(firePhase);
    while (lastFireIndex < fireIndex) {
      lastFireIndex++;
      const cyl = ORDER[(lastFireIndex - 1) % 4];
      const varScale = 0.04 * (1 + 1.0 * (1 - rpmNorm));
      const variation = 1 + (rngShot() * 2 - 1) * varScale;
      const amp = (0.55 + 0.45 * load) * CYL_AMP[cyl] * variation;
      const delay = Math.round((CYL_DELAY_MS[cyl] * SR) / 1000);
      pulses.push({ age: 0, amp, delay });
      if (pulses.length > MAX_PULSES) pulses.shift();
    }

    const tickPhase = rev * 4;
    const tickIndex = Math.floor(tickPhase);
    while (lastTickIndex < tickIndex) {
      lastTickIndex++;
      tickAge = 0;
    }

    beltPhase += 19 * (sRpm / 60 / SR);
    if (beltPhase >= 1) beltPhase -= Math.floor(beltPhase);

    const duckTarget = 0.42 + 0.58 * sPlaying;
    duck += alphaDuck * (duckTarget - duck);
    const playBlend = clamp((duck - 0.42) / 0.58, 0, 1);

    if ((n & 31) === 0) {
      const bright = 0.5 + 0.5 * (0.5 * rpmNorm + 0.5 * load);
      for (let i = 0; i < 5; i++) {
        const resBoost =
          i === 2 || i === 3 ? 1.5 - 0.25 * rpmNorm : 1;
        const gain =
          baseGains[i] *
          (0.4 + 0.6 * bright) *
          (1 + 0.6 * bright * (i / 4)) *
          resBoost;
        setBandPass(biquads[i], resFreqs[i], resQs[i], gain);
      }
      const normalCutoff = 2200 + 5800 * throttle;
      const cutoff = 1000 + (normalCutoff - 1000) * playBlend;
      setLowPass(bodyLP, cutoff, 0.707);
      setBandPass(intakeBP, 380 + 0.12 * sRpm, 1.2, 1);
      setBandPass(mechBP, 4200, 2, 1);
      setHighPass(finalHP, 45, 0.707);
      throttle13 = Math.pow(throttle, 1.3);
    }

    let dry = 0;
    let noiseSum = 0;
    const crankDeg = (sRpm * 6) / SR;
    const noiseEx = rngExhaust() * 2 - 1;
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      if (p.delay > 0) {
        p.delay--;
        continue;
      }
      p.age += crankDeg;
      if (p.age > MAX_PULSE_AGE) {
        pulses.splice(i, 1);
        continue;
      }
      const shape = pulseShapeFromTable(pulseTable, p.age);
      dry += p.amp * shape;
      noiseSum += noiseEx * shape * (0.12 + 0.2 * load) * p.amp;
    }
    dry += noiseSum * 0.6;

    const y1 = d1.process(dry, -0.55, alphaLp1);
    const pipeOut = d2.process(y1, -0.35, 1);

    let body = pipeOut;
    body += bp95.process(pipeOut);
    body += bp190.process(pipeOut);
    body += bp420.process(pipeOut);
    body += bp880.process(pipeOut);
    body += bp1700.process(pipeOut);
    body = bodyLP.process(body);

    const noiseIn = rngIntake() * 2 - 1;
    const intakeEnv = 0.5 * (1 - Math.cos(TAU * firePhase));
    const intakeAmp = intakeEnv * throttle13 * rpmNorm * 0.5;
    const intake = intakeBP.process(noiseIn) * intakeAmp;

    let tickSignal = 0;
    if (tickAge < 72) {
      const env = Math.exp(-tickAge / (0.0005 * SR));
      tickSignal = (rngTick() * 2 - 1) * env;
      tickAge++;
    }
    const mechGain = 0.15 * (0.6 + 0.4 * rpmNorm);
    const tick = mechBP.process(tickSignal) * mechGain;
    const beltSin = Math.sin(TAU * beltPhase);
    const beltCos = Math.cos(TAU * beltPhase);
    const belt2 = 2 * beltSin * beltCos;
    const beltGain = 0.06 * (0.6 + 0.4 * rpmNorm);
    const belt = (beltSin + 0.3 * belt2) * beltGain;
    const mech = tick + belt;

    let mix = body + intake + mech;
    const levelBlend = 0.3 * rpmNorm + 0.7 * load;
    const level = idleLevel + levelRange * levelBlend * levelBlend;
    mix *= level * duck;

    low += lowAlpha * (mix - low);
    const shelfFade = clamp((rpmNorm - 0.35) / (0.6 - 0.35), 0, 1);
    const cut = shelfCutMax * (1 - shelfFade);
    mix -= cut * low;

    const drive = 1.2 + 0.6 * load;
    let s = Math.tanh(mix * drive);
    s = finalHP.process(s);

    const fadeIn = Math.min(1, n / (0.6 * SR));
    const fadeOut = Math.min(1, (N - 1 - n) / (1.2 * SR));
    s *= fadeIn * fadeOut;
    mono[n] = s;
  }

  const gWidth = Math.pow(10, -16 / 20);
  const d11 = Math.round(0.011 * SR);
  const d17 = Math.round(0.017 * SR);
  let peak = 0;
  for (let n = 0; n < N; n++) {
    const s = mono[n];
    const l = s + (n >= d11 ? gWidth * mono[n - d11] : 0);
    const r = s + (n >= d17 ? gWidth * mono[n - d17] : 0);
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  const target = Math.pow(10, -2 / 20);
  const scale = peak > 0 ? target / peak : 1;
  writeWav(wavPath, mono, d11, d17, gWidth, scale);
  console.log(`Wrote ${wavPath}`);

  analyze(mono, moments, scale);

  if (fs.existsSync(silentVideo)) {
    console.log(`Muxing ${silentVideo} + ${wavPath} -> ${finalOut}`);
    await runFfmpeg([
      '-y',
      '-i',
      silentVideo,
      '-i',
      wavPath,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '256k',
      '-movflags',
      '+faststart',
      finalOut,
    ]);
    console.log(`Wrote ${finalOut}`);
  } else {
    console.log(`Silent video not found at ${silentVideo}; wrote WAV only.`);
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
