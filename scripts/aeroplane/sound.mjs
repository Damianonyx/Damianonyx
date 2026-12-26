/**
 * Aeroplane engine sound synthesis for the walkthrough.
 *
 * Usage:
 *   node scripts/aeroplane/sound.mjs [aeroplane-walkthrough-silent.json] [out.mp4]
 *
 * makeSound(telemetry, wavPath) synthesises synchronised turbofan sound at
 * 48 kHz from parsed telemetry and writes a 16-bit stereo WAV. When run
 * directly, the script reads the telemetry JSON, calls makeSound, and, when the
 * matching silent MP4 exists, muxes the WAV onto a copy of the video with
 * ffmpeg. All randomness is seeded, so the result is reproducible.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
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
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angle = -TAU / size;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (let i = 0; i < n; i += size) {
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
}

function buildBuzzTable() {
  const size = 2048;
  const table = new Float32Array(size);
  const rng = mulberry32(0xdeadbeef);
  const amps = new Float32Array(41);
  for (let k = 5; k <= 40; k++) amps[k] = 0.5 + rng();
  let max = 0;
  for (let i = 0; i < size; i++) {
    const x = i / size;
    let sum = 0;
    for (let k = 5; k <= 40; k++) {
      sum += amps[k] * Math.sin(TAU * k * x);
    }
    table[i] = sum;
    const a = Math.abs(sum);
    if (a > max) max = a;
  }
  if (max > 0) {
    for (let i = 0; i < size; i++) table[i] /= max;
  }
  return table;
}

function tableRead(table, phase) {
  const size = table.length;
  let x = (phase / TAU) * size;
  if (x < 0) x += size;
  const i0 = Math.floor(x);
  const frac = x - i0;
  const i1 = (i0 + 1) % size;
  return table[i0] * (1 - frac) + table[i1] * frac;
}

function parseTelemetry(data) {
  const required = [
    't', 'n1', 'thr', 'V', 'h', 'alpha', 'sep', 'stalled', 'onGround',
    'gear', 'flap', 'spoiler', 'qbar', 'nz', 'rate', 'blending',
  ];
  const columnar = data && !Array.isArray(data.columns) &&
    typeof data.columns === 'object' && data.columns !== null;
  let col = null;
  let rows = null;
  let len = 0;
  if (columnar) {
    col = data.columns;
    for (const k of required) {
      if (!Array.isArray(col[k])) throw new Error(`Missing column ${k}`);
    }
    len = Infinity;
    for (const k of required) {
      if (col[k].length < len) len = col[k].length;
    }
    if (len === 0) throw new Error('No telemetry rows');
  } else {
    if (!data || !Array.isArray(data.columns) || !Array.isArray(data.rows)) {
      throw new Error('Invalid telemetry JSON');
    }
    col = {};
    data.columns.forEach((c, i) => {
      col[c] = i;
    });
    for (const k of required) {
      if (col[k] === undefined) throw new Error(`Missing column ${k}`);
    }
    rows = data.rows;
    len = rows.length;
    if (len === 0) throw new Error('No telemetry rows');
  }
  const fps = Number(data.fps) || 60;
  const times = new Float64Array(len);
  const n1s = new Float64Array(len);
  const thrs = new Float64Array(len);
  const vels = new Float64Array(len);
  const hs = new Float64Array(len);
  const alphas = new Float64Array(len);
  const seps = new Float64Array(len);
  const stalleds = new Float64Array(len);
  const onGrounds = new Float64Array(len);
  const gears = new Float64Array(len);
  const flaps = new Float64Array(len);
  const spoilers = new Float64Array(len);
  const qbars = new Float64Array(len);
  const nzs = new Float64Array(len);
  const rates = new Float64Array(len);
  const blendings = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    let t;
    if (columnar) {
      t = Number(col.t[i]);
      n1s[i] = Number(col.n1[i]) || 0;
      thrs[i] = Number(col.thr[i]) || 0;
      vels[i] = Number(col.V[i]) || 0;
      hs[i] = Number(col.h[i]) || 0;
      alphas[i] = Number(col.alpha[i]) || 0;
      seps[i] = Number(col.sep[i]) || 0;
      stalleds[i] = Number(col.stalled[i]) || 0;
      onGrounds[i] = Number(col.onGround[i]) || 0;
      gears[i] = Number(col.gear[i]) || 0;
      flaps[i] = Number(col.flap[i]) || 0;
      spoilers[i] = Number(col.spoiler[i]) || 0;
      qbars[i] = Number(col.qbar[i]) || 0;
      nzs[i] = Number(col.nz[i]) || 0;
      rates[i] = Number(col.rate[i]) || 0;
      blendings[i] = Number(col.blending[i]) || 0;
    } else {
      const r = rows[i];
      t = col.t !== undefined ? Number(r[col.t]) : i / fps;
      n1s[i] = Number(r[col.n1]) || 0;
      thrs[i] = Number(r[col.thr]) || 0;
      vels[i] = Number(r[col.V]) || 0;
      hs[i] = Number(r[col.h]) || 0;
      alphas[i] = Number(r[col.alpha]) || 0;
      seps[i] = Number(r[col.sep]) || 0;
      stalleds[i] = Number(r[col.stalled]) || 0;
      onGrounds[i] = Number(r[col.onGround]) || 0;
      gears[i] = Number(r[col.gear]) || 0;
      flaps[i] = Number(r[col.flap]) || 0;
      spoilers[i] = Number(r[col.spoiler]) || 0;
      qbars[i] = Number(r[col.qbar]) || 0;
      nzs[i] = Number(r[col.nz]) || 0;
      rates[i] = Number(r[col.rate]) || 0;
      blendings[i] = Number(r[col.blending]) || 0;
    }
    if (!Number.isFinite(t)) t = i / fps;
    times[i] = t;
  }
  let duration = Number(data.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    duration = Math.max(times[len - 1], len / fps);
  }
  const clicks = Array.isArray(data.clicks)
    ? data.clicks.map(Number).filter(Number.isFinite)
    : [];
  const beats = Array.isArray(data.beats) ? data.beats : [];
  return {
    fps, duration, times, n1s, thrs, vels, hs, alphas, seps, stalleds,
    onGrounds, gears, flaps, spoilers, qbars, nzs, rates, blendings, clicks, beats,
  };
}

function findSteadyMoments(times, n1s, duration) {
  const windowSec = 0.5;
  const candidates = [];
  for (let i = 0; i < n1s.length; i++) {
    const t0 = times[i];
    if (t0 < 0.6 || t0 > duration - 0.6) continue;
    const t1 = t0 + windowSec;
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let count = 0;
    let covered = false;
    for (let j = i; j < n1s.length; j++) {
      const tj = times[j];
      if (tj > t1 + 1e-9) {
        covered = true;
        break;
      }
      const r = n1s[j];
      if (r < min) min = r;
      if (r > max) max = r;
      sum += r;
      count++;
    }
    if (!covered && times[times.length - 1] >= t1 - 1e-9) covered = true;
    if (!covered || count < 2) continue;
    const mean = sum / count;
    if (min < mean * 0.995 || max > mean * 1.005) continue;
    candidates.push({ i, t: t0 + windowSec / 2, n1: mean, range: max - min });
  }
  if (candidates.length === 0) return [];
  candidates.sort((a, b) => a.n1 - b.n1);
  const chosen = [];
  const add = (c) => {
    if (c && !chosen.includes(c)) chosen.push(c);
  };
  let high = null;
  for (const c of candidates) {
    if (c.n1 > 0.9 && (!high || c.n1 > high.n1)) high = c;
  }
  if (!high) high = candidates[candidates.length - 1];
  add(high);
  let cruise = null;
  for (const c of candidates) {
    if (!cruise || Math.abs(c.n1 - 0.77) < Math.abs(cruise.n1 - 0.77)) cruise = c;
  }
  add(cruise);
  let idle = null;
  for (const c of candidates) {
    if (!idle || c.n1 < idle.n1) idle = c;
  }
  add(idle);
  let fourth = null;
  for (const c of candidates) {
    if (chosen.includes(c)) continue;
    if (!fourth || Math.abs(c.n1 - 0.5) < Math.abs(fourth.n1 - 0.5)) fourth = c;
  }
  add(fourth);
  for (const c of candidates) {
    if (chosen.length >= 4) break;
    add(c);
  }
  chosen.sort((a, b) => a.t - b.t);
  return chosen.slice(0, 4);
}

function measureMoment(left, right, start, length, expected) {
  const fftSize = 1 << Math.ceil(Math.log2(length));
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  for (let i = 0; i < length; i++) {
    const w = 0.5 * (1 - Math.cos((TAU * i) / (length - 1)));
    re[i] = (left[start + i] + right[start + i]) * 0.5 * w;
  }
  fft(re, im);
  const lo = expected * 0.94;
  const hi = expected * 1.06;
  const binHz = SR / fftSize;
  const startBin = Math.max(1, Math.floor(lo / binHz));
  const endBin = Math.min(fftSize / 2 - 1, Math.ceil(hi / binHz));
  let bestBin = -1;
  let bestMag = -1;
  for (let i = startBin; i <= endBin; i++) {
    const mag = re[i] * re[i] + im[i] * im[i];
    if (mag > bestMag) {
      bestMag = mag;
      bestBin = i;
    }
  }
  let measured = expected;
  if (bestBin > 0 && bestBin < fftSize / 2 - 1) {
    const m0 = re[bestBin - 1] * re[bestBin - 1] + im[bestBin - 1] * im[bestBin - 1];
    const m1 = bestMag;
    const m2 = re[bestBin + 1] * re[bestBin + 1] + im[bestBin + 1] * im[bestBin + 1];
    const denom = m0 - 2 * m1 + m2;
    let delta = 0;
    if (Math.abs(denom) > 1e-12) delta = 0.5 * (m0 - m2) / denom;
    if (delta < -0.5) delta = -0.5;
    if (delta > 0.5) delta = 0.5;
    measured = (bestBin + delta) * binHz;
  }
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const l = left[start + i];
    const r = right[start + i];
    sum += l * l + r * r;
  }
  const rms = Math.sqrt(sum / (2 * length));
  const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -Infinity;
  return { measured, rmsDb };
}

function analyzeWindow(left, right, start, length, expectedFan) {
  const fftSize = 1 << Math.ceil(Math.log2(length));
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  for (let i = 0; i < length; i++) {
    const w = 0.5 * (1 - Math.cos((TAU * i) / (length - 1)));
    const l = left[start + i] || 0;
    const r = right[start + i] || 0;
    re[i] = (l + r) * 0.5 * w;
  }
  fft(re, im);
  const binHz = SR / fftSize;
  const bands = [
    [30, 120],
    [120, 500],
    [500, 2000],
    [2000, 8000],
  ];
  const bandE = new Float64Array(bands.length);
  let total = 0;
  let fanE = 0;
  for (let i = 1; i < fftSize / 2; i++) {
    const f = i * binHz;
    const p = re[i] * re[i] + im[i] * im[i];
    total += p;
    for (let b = 0; b < bands.length; b++) {
      if (f >= bands[b][0] && f < bands[b][1]) bandE[b] += p;
    }
    if (expectedFan > 0) {
      const tol = expectedFan * 0.01;
      if (Math.abs(f - expectedFan) < tol || Math.abs(f - 2 * expectedFan) < tol) {
        fanE += p;
      }
    }
  }
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const l = left[start + i] || 0;
    const r = right[start + i] || 0;
    sum += l * l + r * r;
  }
  const rms = Math.sqrt(sum / (2 * length));
  const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -Infinity;
  const shares = [];
  for (let b = 0; b < bands.length; b++) {
    shares.push(total > 0 ? bandE[b] / total : 0);
  }
  const fanShare = total > 0 ? fanE / total : 0;
  return { rmsDb, shares, fanShare };
}

function findAnalysisMoments(times, n1s, onGrounds, seps, duration) {
  let takeoffIdx = 0;
  let takeoffN1 = -1;
  let cruiseIdx = 0;
  let cruiseDiff = Infinity;
  let stallIdx = 0;
  let stallSep = Infinity;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t < 0.5 || t > duration - 0.5) continue;
    if (onGrounds[i] > 0.5 && n1s[i] > takeoffN1) {
      takeoffN1 = n1s[i];
      takeoffIdx = i;
    }
    if (onGrounds[i] < 0.5) {
      const d = Math.abs(n1s[i] - 0.77);
      if (d < cruiseDiff) {
        cruiseDiff = d;
        cruiseIdx = i;
      }
    }
    if (seps[i] < stallSep) {
      stallSep = seps[i];
      stallIdx = i;
    }
  }
  if (takeoffN1 < 0) {
    for (let i = 0; i < times.length; i++) {
      if (n1s[i] > takeoffN1) {
        takeoffN1 = n1s[i];
        takeoffIdx = i;
      }
    }
  }
  return {
    takeoff: times[takeoffIdx],
    cruise: times[cruiseIdx],
    stall: times[stallIdx],
    takeoffN1: n1s[takeoffIdx],
    cruiseN1: n1s[cruiseIdx],
    stallN1: n1s[stallIdx],
  };
}

function writeWav(file, left, right) {
  const N = left.length;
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
    let l = Math.round(left[n] * 32767);
    let r = Math.round(right[n] * 32767);
    if (l > 32767) l = 32767;
    else if (l < -32768) l = -32768;
    if (r > 32767) r = 32767;
    else if (r < -32768) r = -32768;
    buf.writeInt16LE(l, off);
    off += 2;
    buf.writeInt16LE(r, off);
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

export async function makeSound(telemetry, wavPath) {
  const {
    duration, times, n1s, thrs, vels, hs, alphas, seps, stalleds, onGrounds,
    gears, flaps, spoilers, qbars, nzs, rates, blendings, clicks,
  } = parseTelemetry(telemetry);
  const N = Math.round(duration * SR);
  if (N <= 0) throw new Error('duration must be positive');

  const left = new Float32Array(N);
  const right = new Float32Array(N);
  const clickTrack = new Float32Array(N);

  if (clicks.length) {
    const tickLen = Math.round(0.004 * SR);
    const tickWave = new Float32Array(tickLen);
    const rngClick = mulberry32(0xcccccccc);
    for (let i = 0; i < tickLen; i++) {
      const env = Math.exp(-i / (0.001 * SR));
      tickWave[i] = 0.05 * env * (rngClick() * 2 - 1);
    }
    for (const ct of clicks) {
      const idx = Math.round(Number(ct) * SR);
      if (idx < 0 || idx >= N) continue;
      for (let i = 0; i < tickLen; i++) {
        if (idx + i < N) clickTrack[idx + i] += tickWave[i];
      }
    }
  }

  const rngRoar1 = mulberry32(0x11111111);
  const rngRoar2 = mulberry32(0x22222222);
  const rngAir1 = mulberry32(0x33333333);
  const rngAir2 = mulberry32(0x44444444);
  const rngRun1 = mulberry32(0x55555555);
  const rngRun2 = mulberry32(0x66666666);
  const rngBuf1 = mulberry32(0x77777777);
  const rngBuf2 = mulberry32(0x88888888);
  const rngGear = mulberry32(0x99999999);
  const rngWobble = mulberry32(0xaaaaaaaa);
  const rngBuffet = mulberry32(0xbbbbbbbb);
  const rngBrown1 = mulberry32(0x12345678);
  const rngBrown2 = mulberry32(0x87654321);
  const rngHiss1 = mulberry32(0x13579bdf);
  const rngHiss2 = mulberry32(0x2468ace0);

  const roarBpL = new Biquad();
  const roarBpR = new Biquad();
  const roarLpL = new Biquad();
  const roarLpR = new Biquad();
  const airLpL = new Biquad();
  const airLpR = new Biquad();
  const runLpL = new Biquad();
  const runLpR = new Biquad();
  const bufBpL = new Biquad();
  const bufBpR = new Biquad();
  const gearLp = new Biquad();
  const roarHpL = new Biquad();
  const roarHpR = new Biquad();
  const roarLp2L = new Biquad();
  const roarLp2R = new Biquad();
  const rumbleBpL = new Biquad();
  const rumbleBpR = new Biquad();
  const midBpL = new Biquad();
  const midBpR = new Biquad();
  const hissMidBpL = new Biquad();
  const hissMidBpR = new Biquad();
  const hissHighBpL = new Biquad();
  const hissHighBpR = new Biquad();
  setLowPass(roarLpL, 90, 0.707);
  setLowPass(roarLpR, 90, 0.707);
  setLowPass(runLpL, 200, 0.707);
  setLowPass(runLpR, 200, 0.707);
  setBandPass(bufBpL, 140, 0.6, 1);
  setBandPass(bufBpR, 140, 0.6, 1);
  setBandPass(gearLp, 180, 1.0, 1);
  setHighPass(roarHpL, 80, 0.707);
  setHighPass(roarHpR, 80, 0.707);
  setLowPass(roarLp2L, 500, 0.707);
  setLowPass(roarLp2R, 500, 0.707);
  setBandPass(rumbleBpL, 70, 0.7, 1);
  setBandPass(rumbleBpR, 70, 0.7, 1);
  setBandPass(midBpL, 750, 0.7, 1);
  setBandPass(midBpR, 750, 0.7, 1);
  setBandPass(hissMidBpL, 1500, 0.5, 1);
  setBandPass(hissMidBpR, 1500, 0.5, 1);
  setBandPass(hissHighBpL, 3000, 0.5, 1);
  setBandPass(hissHighBpR, 3000, 0.5, 1);

  const buzzTable = buildBuzzTable();

  const panL = -0.35;
  const panR = 0.35;
  const angL = ((panL + 1) * Math.PI) / 4;
  const angR = ((panR + 1) * Math.PI) / 4;
  const cosL = Math.cos(angL);
  const sinL = Math.sin(angL);
  const cosR = Math.cos(angR);
  const sinR = Math.sin(angR);

  let sN1 = n1s[0] || 0;
  let sThr = thrs[0] || 0;
  let sV = vels[0] || 0;
  let sH = hs[0] || 0;
  let sAlpha = alphas[0] || 0;
  let sSep = seps[0] || 0;
  let sStalled = stalleds[0] || 0;
  let sOnGround = onGrounds[0] || 0;
  let sGear = gears[0] || 0;
  let sFlap = flaps[0] || 0;
  let sSpoiler = spoilers[0] || 0;
  let sQbar = qbars[0] || 0;
  let sNz = nzs[0] || 0;
  let sRate = rates[0] || 0;
  let sBlending = blendings[0] || 0;

  const dt = 1 / SR;
  const alpha30 = 1 - Math.exp(-dt / 0.03);
  let alphaMain = alpha30;
  const groundAlpha = 1 - Math.exp(-dt / 0.05);
  const thumpDecay = Math.exp(-dt / 0.05);
  const clunkDecay = Math.exp(-dt / 0.02);
  const bumpDecay = Math.exp(-dt / 0.05);

  let fanPhase0 = 0;
  let fanPhase1 = 0;
  let fanHarm0 = 0;
  let fanHarm1 = 0;
  let buzzPhase0 = 0;
  let buzzPhase1 = 0;
  let flutterPhase = 0;
  let buffetPhase = 0;
  let bumpPhase = 0;
  let bumpEnv = 0;
  let groundEnv = 0;
  let gearTimer = 0;
  let gearActive = false;
  let gearClunked = false;
  let thumpPhase = 0;
  let thumpEnv = 0;
  let humPhase = 0;
  let clunkEnv = 0;
  let prevGear = sGear;
  let wobble = 0;
  let wobbleTimer = 0;
  let buffetNoise = 0;
  let buffetTimer = 0;
  let roarLevel = 0;
  let brownL = 0;
  let brownR = 0;

  let rowIdx = 0;

  for (let n = 0; n < N; n++) {
    const t = n / SR;
    while (rowIdx + 1 < times.length && times[rowIdx + 1] <= t) rowIdx++;
    let rawN1, rawThr, rawV, rawH, rawAlpha, rawSep, rawStalled, rawOnGround;
    let rawGear, rawFlap, rawSpoiler, rawQbar, rawNz, rawRate, rawBlending;
    if (rowIdx + 1 < times.length) {
      const t0 = times[rowIdx];
      const t1 = times[rowIdx + 1];
      let f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      if (f < 0) f = 0;
      else if (f > 1) f = 1;
      rawN1 = n1s[rowIdx] + (n1s[rowIdx + 1] - n1s[rowIdx]) * f;
      rawThr = thrs[rowIdx] + (thrs[rowIdx + 1] - thrs[rowIdx]) * f;
      rawV = vels[rowIdx] + (vels[rowIdx + 1] - vels[rowIdx]) * f;
      rawH = hs[rowIdx] + (hs[rowIdx + 1] - hs[rowIdx]) * f;
      rawAlpha = alphas[rowIdx] + (alphas[rowIdx + 1] - alphas[rowIdx]) * f;
      rawSep = seps[rowIdx] + (seps[rowIdx + 1] - seps[rowIdx]) * f;
      rawStalled = stalleds[rowIdx] + (stalleds[rowIdx + 1] - stalleds[rowIdx]) * f;
      rawOnGround = onGrounds[rowIdx] + (onGrounds[rowIdx + 1] - onGrounds[rowIdx]) * f;
      rawGear = gears[rowIdx] + (gears[rowIdx + 1] - gears[rowIdx]) * f;
      rawFlap = flaps[rowIdx] + (flaps[rowIdx + 1] - flaps[rowIdx]) * f;
      rawSpoiler = spoilers[rowIdx] + (spoilers[rowIdx + 1] - spoilers[rowIdx]) * f;
      rawQbar = qbars[rowIdx] + (qbars[rowIdx + 1] - qbars[rowIdx]) * f;
      rawNz = nzs[rowIdx] + (nzs[rowIdx + 1] - nzs[rowIdx]) * f;
      rawRate = rates[rowIdx] + (rates[rowIdx + 1] - rates[rowIdx]) * f;
      rawBlending = blendings[rowIdx] + (blendings[rowIdx + 1] - blendings[rowIdx]) * f;
    } else {
      rawN1 = n1s[rowIdx] || 0;
      rawThr = thrs[rowIdx] || 0;
      rawV = vels[rowIdx] || 0;
      rawH = hs[rowIdx] || 0;
      rawAlpha = alphas[rowIdx] || 0;
      rawSep = seps[rowIdx] || 0;
      rawStalled = stalleds[rowIdx] || 0;
      rawOnGround = onGrounds[rowIdx] || 0;
      rawGear = gears[rowIdx] || 0;
      rawFlap = flaps[rowIdx] || 0;
      rawSpoiler = spoilers[rowIdx] || 0;
      rawQbar = qbars[rowIdx] || 0;
      rawNz = nzs[rowIdx] || 0;
      rawRate = rates[rowIdx] || 0;
      rawBlending = blendings[rowIdx] || 0;
    }

    sBlending += alpha30 * (rawBlending - sBlending);
    if ((n & 31) === 0) {
      const tauMain = 0.03 + 0.32 * sBlending;
      alphaMain = 1 - Math.exp(-dt / tauMain);
    }
    sN1 += alphaMain * (rawN1 - sN1);
    sV += alphaMain * (rawV - sV);
    sQbar += alphaMain * (rawQbar - sQbar);
    sThr += alpha30 * (rawThr - sThr);
    sH += alpha30 * (rawH - sH);
    sAlpha += alpha30 * (rawAlpha - sAlpha);
    sSep += alpha30 * (rawSep - sSep);
    sStalled += alpha30 * (rawStalled - sStalled);
    sOnGround += alpha30 * (rawOnGround - sOnGround);
    sGear += alpha30 * (rawGear - sGear);
    sFlap += alpha30 * (rawFlap - sFlap);
    sSpoiler += alpha30 * (rawSpoiler - sSpoiler);
    sNz += alpha30 * (rawNz - sNz);
    sRate += alpha30 * (rawRate - sRate);

    const n1 = clamp(sN1, 0, 1);
    const V = Math.max(0, sV);
    const qbar = Math.max(0, sQbar);
    const sep = clamp(sSep, 0, 1);
    const onGround = sOnGround > 0.5 ? 1 : 0;
    const gear = clamp(sGear, 0, 1);
    const flap = clamp(sFlap, 0, 1);
    const spoiler = clamp(sSpoiler, 0, 1);

    if ((n & 31) === 0) {
      const roarCenter = 250;
      setBandPass(roarBpL, roarCenter, 0.5, 1);
      setBandPass(roarBpR, roarCenter, 0.5, 1);
      const airCutoff = 500 + 9 * V;
      setLowPass(airLpL, airCutoff, 0.707);
      setLowPass(airLpR, airCutoff, 0.707);
      const fN1 = clamp((n1 - 0.2) / 0.8, 0, 1);
      roarLevel = 1.6 * (0.28 + 0.72 * Math.pow(fN1, 3.5));
    }

    wobbleTimer += dt;
    if (wobbleTimer >= 0.1) {
      wobbleTimer -= 0.1;
      wobble = rngWobble() * 2 - 1;
    }
    buffetTimer += dt;
    if (buffetTimer >= 0.1) {
      buffetTimer -= 0.1;
      buffetNoise = rngBuffet() * 2 - 1;
    }

    const f1 = 83.3 * n1;
    const fbp = 24 * f1;
    const wobbleFactor = 1 + 0.0015 * wobble;
    const freq0 = fbp * 1.002 * wobbleFactor;
    const freq1 = fbp * 0.998 * wobbleFactor;
    fanPhase0 += (TAU * freq0) / SR;
    fanPhase1 += (TAU * freq1) / SR;
    fanHarm0 += (TAU * 2 * freq0) / SR;
    fanHarm1 += (TAU * 2 * freq1) / SR;
    if (fanPhase0 >= TAU) fanPhase0 -= TAU;
    if (fanPhase1 >= TAU) fanPhase1 -= TAU;
    if (fanHarm0 >= TAU) fanHarm0 -= TAU;
    if (fanHarm1 >= TAU) fanHarm1 -= TAU;
    const fanGain = 0.045 * Math.pow(n1, 2.8);
    const fanAmpL = 1 + 0.25 * Math.sin(TAU * 0.7 * t + 0.3);
    const fanAmpR = 1 + 0.25 * Math.sin(TAU * 0.7 * t + 1.7);
    const fan0 = (Math.sin(fanPhase0) + 0.15 * Math.sin(fanHarm0)) * fanGain * fanAmpL;
    const fan1 = (Math.sin(fanPhase1) + 0.15 * Math.sin(fanHarm1)) * fanGain * fanAmpR;

    const buzzFade = clamp((n1 - 0.8) / 0.15, 0, 1);
    const buzzGain = 0.25 * buzzFade;
    let buzz0 = 0;
    let buzz1 = 0;
    if (buzzGain > 0) {
      buzzPhase0 += (TAU * f1 * 1.002) / SR;
      buzzPhase1 += (TAU * f1 * 0.998) / SR;
      if (buzzPhase0 >= TAU) buzzPhase0 -= TAU;
      if (buzzPhase1 >= TAU) buzzPhase1 -= TAU;
      buzz0 = tableRead(buzzTable, buzzPhase0) * buzzGain;
      buzz1 = tableRead(buzzTable, buzzPhase1) * buzzGain;
    }

    const eng0 = fan0 + buzz0;
    const eng1 = fan1 + buzz1;
    let engineL = eng0 * cosL + eng1 * cosR;
    let engineR = eng0 * sinL + eng1 * sinR;

    const swellRumble = 1 + 0.23 * Math.sin(TAU * 0.5 * t + 0.7);
    const swellRoar = 1 + 0.23 * Math.sin(TAU * 0.5 * t + 2.1);
    const wideLevel = 1.87 * roarLevel * swellRoar;
    const rumbleLevel = 0.6 * roarLevel * swellRumble;
    const midLevel = 0.354 * roarLevel * swellRoar;
    const hissMidLevel = 0.179 * roarLevel * swellRoar;
    const hissHighLevel = 0.071 * roarLevel * swellRoar;

    const r1 = rngRoar1() * 2 - 1;
    const r2 = rngRoar2() * 2 - 1;
    const wideInL = 0.7 * r1 + 0.3 * r2;
    const wideInR = 0.7 * r1 - 0.3 * r2;
    const wideHpL = roarHpL.process(wideInL);
    const wideHpR = roarHpR.process(wideInR);
    const wideL = roarLp2L.process(wideHpL) * wideLevel;
    const wideR = roarLp2R.process(wideHpR) * wideLevel;
    engineL += wideL;
    engineR += wideR;

    brownL += (rngBrown1() * 2 - 1) * 0.02;
    brownL *= 0.998;
    brownR += (rngBrown2() * 2 - 1) * 0.02;
    brownR *= 0.998;
    const rumbleL = rumbleBpL.process(brownL) * rumbleLevel;
    const rumbleR = rumbleBpR.process(brownR) * rumbleLevel;
    engineL += rumbleL;
    engineR += rumbleR;

    const m1 = rngHiss1() * 2 - 1;
    const m2 = rngHiss2() * 2 - 1;
    const midInL = 0.7 * m1 + 0.3 * m2;
    const midInR = 0.7 * m1 - 0.3 * m2;
    const midL = midBpL.process(midInL) * midLevel;
    const midR = midBpR.process(midInR) * midLevel;
    engineL += midL;
    engineR += midR;

    const h1 = rngHiss1() * 2 - 1;
    const h2 = rngHiss2() * 2 - 1;
    const hissInL = 0.7 * h1 + 0.3 * h2;
    const hissInR = 0.7 * h1 - 0.3 * h2;
    const hissMidL = hissMidBpL.process(hissInL) * hissMidLevel;
    const hissMidR = hissMidBpR.process(hissInR) * hissMidLevel;
    const hissHighL = hissHighBpL.process(hissInL) * hissHighLevel;
    const hissHighR = hissHighBpR.process(hissInR) * hissHighLevel;
    engineL += hissMidL + hissHighL;
    engineR += hissMidR + hissHighR;

    const airLevel = 0.15 * (qbar / 10000) * (1 + 0.8 * gear + 0.4 * flap + 0.6 * spoiler);
    flutterPhase += (TAU * 14) / SR;
    if (flutterPhase >= TAU) flutterPhase -= TAU;
    const flutter = 1 + 0.3 * spoiler * Math.sin(flutterPhase);
    const buffetLevel = sep < 0.9 ? (1 - sep) * 1.8 : 0;
    const buffetFreq = 6 + 3 * (0.5 + 0.5 * buffetNoise);
    buffetPhase += (TAU * buffetFreq) / SR;
    if (buffetPhase >= TAU) buffetPhase -= TAU;
    const buffetMod = 0.5 + 0.5 * Math.sin(buffetPhase);
    const rough = 1 + 0.5 * buffetLevel * buffetMod;
    const a1 = rngAir1() * 2 - 1;
    const a2 = rngAir2() * 2 - 1;
    const airInL = 0.7 * a1 + 0.3 * a2;
    const airInR = 0.7 * a1 - 0.3 * a2;
    const airL = airLpL.process(airInL) * airLevel * flutter * rough;
    const airR = airLpR.process(airInR) * airLevel * flutter * rough;
    engineL += airL;
    engineR += airR;

    const groundTarget = onGround && V > 1 ? 1 : 0;
    groundEnv += (groundTarget - groundEnv) * groundAlpha;
    bumpEnv *= bumpDecay;
    bumpPhase += (V * dt) / 7.5;
    if (bumpPhase >= 1) {
      bumpPhase -= 1;
      bumpEnv = 1;
    }
    const runLevel = 0.4 * groundEnv;
    const rn1 = rngRun1() * 2 - 1;
    const rn2 = rngRun2() * 2 - 1;
    const runInL = 0.7 * rn1 + 0.3 * rn2;
    const runInR = 0.7 * rn1 - 0.3 * rn2;
    const runL = runLpL.process(runInL) * runLevel * (0.3 + 0.7 * bumpEnv);
    const runR = runLpR.process(runInR) * runLevel * (0.3 + 0.7 * bumpEnv);
    engineL += runL;
    engineR += runR;

    const b1 = rngBuf1() * 2 - 1;
    const b2 = rngBuf2() * 2 - 1;
    const bufInL = 0.7 * b1 + 0.3 * b2;
    const bufInR = 0.7 * b1 - 0.3 * b2;
    const bufL = bufBpL.process(bufInL) * buffetLevel * buffetMod;
    const bufR = bufBpR.process(bufInR) * buffetLevel * buffetMod;
    engineL += bufL;
    engineR += bufR;

    let gearMono = 0;
    if (prevGear > 0.9 && gear <= 0.9 && !gearActive) {
      gearActive = true;
      gearTimer = 0;
      gearClunked = false;
      thumpEnv = 1;
      thumpPhase = 0;
    }
    prevGear = gear;
    if (gearActive) {
      gearTimer += dt;
      if (thumpEnv > 0.001) {
        thumpPhase += (TAU * 60) / SR;
        gearMono += Math.sin(thumpPhase) * thumpEnv * 0.5;
        thumpEnv *= thumpDecay;
      }
      if (gearTimer < 2.5) {
        humPhase += (TAU * 120) / SR;
        const humEnv =
          Math.min(1, gearTimer / 0.1) * Math.min(1, (2.5 - gearTimer) / 0.1);
        const humNoise = rngGear() * 2 - 1;
        gearMono += (Math.sin(humPhase) * 0.3 + humNoise * 0.2) * humEnv;
      } else if (!gearClunked) {
        gearClunked = true;
        clunkEnv = 1;
      }
      if (gearTimer >= 2.5 && clunkEnv < 0.001) gearActive = false;
    }
    if (clunkEnv > 0.001) {
      const clunkNoise = rngGear() * 2 - 1;
      gearMono += gearLp.process(clunkNoise) * clunkEnv * 0.5;
      clunkEnv *= clunkDecay;
    }
    engineL += gearMono * 0.05;
    engineR += gearMono * 0.05;

    left[n] = engineL;
    right[n] = engineR;
  }

  let peak = 0;
  const fadeInSamples = SR;
  const fadeOutSamples = 0.8 * SR;
  const fadeInStart = Math.pow(10, -20 / 20);
  for (let n = 0; n < N; n++) {
    let l = Math.tanh(left[n] * 1.5);
    let r = Math.tanh(right[n] * 1.5);
    let g = 1;
    if (n < fadeInSamples) {
      g *= fadeInStart + (1 - fadeInStart) * (n / fadeInSamples);
    }
    if (n > N - fadeOutSamples) {
      g *= (N - 1 - n) / fadeOutSamples;
    }
    l *= g;
    r *= g;
    l += clickTrack[n];
    r += clickTrack[n];
    left[n] = l;
    right[n] = r;
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  const target = Math.pow(10, -3 / 20);
  const scale = peak > 0 ? target / peak : 1;
  for (let n = 0; n < N; n++) {
    left[n] *= scale;
    right[n] *= scale;
  }

  const moments = findSteadyMoments(times, n1s, duration);
  console.log(' n1    expected Hz  measured Hz   diff %   RMS dB');
  for (const m of moments) {
    const expected = 24 * 83.3 * m.n1;
    const start = Math.round((m.t - 0.25) * SR);
    const length = Math.round(0.5 * SR);
    if (start < 0 || start + length > N) continue;
    const { measured, rmsDb } = measureMoment(left, right, start, length, expected);
    const diff = ((measured - expected) / expected) * 100;
    console.log(
      `${m.n1.toFixed(3).padStart(5)} ${expected.toFixed(1).padStart(12)} ${measured
        .toFixed(1)
        .padStart(12)} ${diff.toFixed(1).padStart(7)} ${rmsDb
        .toFixed(1)
        .padStart(8)}`
    );
  }

  const analysis = findAnalysisMoments(times, n1s, onGrounds, seps, duration);
  console.log(' phase    RMS dB   30-120  120-500  500-2k  2k-8k   fan');
  const phaseList = [
    ['takeoff', analysis.takeoff, analysis.takeoffN1],
    ['cruise', analysis.cruise, analysis.cruiseN1],
    ['stall', analysis.stall, analysis.stallN1],
  ];
  for (const [name, t, n1] of phaseList) {
    const start = Math.round((t - 0.25) * SR);
    const length = Math.round(0.5 * SR);
    if (start < 0 || start + length > N) continue;
    const expectedFan = 24 * 83.3 * n1;
    const a = analyzeWindow(left, right, start, length, expectedFan);
    const s0 = (a.shares[0] * 100).toFixed(1).padStart(7);
    const s1 = (a.shares[1] * 100).toFixed(1).padStart(7);
    const s2 = (a.shares[2] * 100).toFixed(1).padStart(7);
    const s3 = (a.shares[3] * 100).toFixed(1).padStart(7);
    const sf = (a.fanShare * 100).toFixed(1).padStart(7);
    console.log(
      `${name.padEnd(8)} ${a.rmsDb.toFixed(1).padStart(7)} ${s0} ${s1} ${s2} ${s3} ${sf}`
    );
  }

  writeWav(wavPath, left, right);
  console.log(`Wrote ${wavPath}`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error(
      'Usage: node scripts/aeroplane/sound.mjs [aeroplane-walkthrough-silent.json] [out.mp4]'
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

  const data = JSON.parse(fs.readFileSync(inputJson, 'utf8'));
  await makeSound(data, wavPath);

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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}


