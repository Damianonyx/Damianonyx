#!/usr/bin/env node
// Builds the M4 walkthrough soundtrack from the recorder's log and joins it to
// the silent film:
//   node scripts/m4/sound.mjs m4-walkthrough-silent.json \
//       [--video m4-walkthrough-silent.mp4] [--out m4-walkthrough.mp4] [--wav-only]

import { readFile, writeFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { M4Synth } from '../../dist/m4/src/synth.js';

const SR = 48000;
const TAIL_S = 1.0;           // render one extra second past the last frame, then cut
const FADE_IN_S = 0.15;
const FADE_OUT_S = 0.6;
const PEAK_TARGET_DB = -1.5;  // final true peak must stay at or below this
const RMS_TARGET_DB = -18;    // final gated RMS aims for this
const ABS_GATE_DB = -70;      // gated-RMS absolute gate
const REL_GATE_DB = -10;      // gated-RMS relative gate, below the ungated mean
const USAGE = 'Usage: node scripts/m4/sound.mjs <log.json> [--video <silent.mp4>] [--out <film.mp4>] [--wav-only]';

const dbToLin = (db) => Math.pow(10, db / 20);
const linToDb = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const fmtDb = (db) => (Number.isFinite(db) ? db.toFixed(1) : '-inf');

function parseArgs(argv) {
  const o = { input: null, video: 'm4-walkthrough-silent.mp4', out: 'm4-walkthrough.mp4', wavOnly: false };
  const value = (i, name) => {
    if (i + 1 >= argv.length) throw new Error(`Missing value for ${name}\n${USAGE}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--video') {
      o.video = value(i, a);
      i++;
    } else if (a === '--out') {
      o.out = value(i, a);
      i++;
    } else if (a === '--wav-only') {
      o.wavOnly = true;
    } else if (a === '--help' || a === '-h') {
      console.log(USAGE);
      process.exit(0);
    } else if (a.startsWith('--')) {
      throw new Error(`Unknown option ${a}\n${USAGE}`);
    } else if (o.input === null) {
      o.input = a;
    } else {
      throw new Error(`Unexpected argument ${a}\n${USAGE}`);
    }
  }
  if (o.input === null) throw new Error(`Missing input log\n${USAGE}`);
  return o;
}

// Deterministic PRNG (fixed seed) so the dither -- and the WAV -- is bit-identical
// on every run.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function loadLog(file) {
  const raw = JSON.parse(await readFile(file, 'utf8'));
  let frames;
  let fps;
  if (Array.isArray(raw)) {
    frames = raw;
    fps = 60;
    console.log(`Log is a bare frame array; assuming ${fps} fps`);
  } else {
    frames = raw.frames;
    const f = raw.fps ?? raw.frameRate ?? raw.meta?.fps;
    if (f === undefined) {
      fps = 60;
      console.log(`Log has no fps field; assuming ${fps} fps`);
    } else {
      fps = Number(f);
    }
  }
  if (!Array.isArray(frames) || frames.length === 0) throw new Error('Log contains no frames');
  if (!Number.isFinite(fps) || fps <= 0) throw new Error(`Log has no usable fps (got ${fps})`);
  return { frames, fps };
}

// Frame index where the finale duck ends and engineGain rises: the first frame
// of the last contiguous cranking run (p.cranking === 1), or, when the log has
// no cranking, the first frame of the last contiguous run with p.on === 1.
function lastStartFrame(frames) {
  const key = (p) => (p && p.cranking === 1 ? 'crank' : p && (p.on === 1 || p.on === true) ? 'on' : null);
  let lastIdx = -1;
  let lastKey = null;
  for (let i = frames.length - 1; i >= 0; i--) {
    const k = key(frames[i].p);
    if (k) { lastIdx = i; lastKey = k; break; }
  }
  if (lastIdx < 0) return 0;
  while (lastIdx > 0 && key(frames[lastIdx - 1].p) === lastKey) lastIdx--;
  return lastIdx;
}

// Renders the log: set() and trigger() at each frame boundary, then process()
// exactly 48000/fps samples per frame (whole-sample boundaries, no drift),
// followed by 1.0 s of tail. The buffer is cut to the exact film length later.
// A quiet studio room tone is added after the synth render, before the fades and
// the level measurement, so the film is never digitally silent.
function render(frames, fps) {
  const synth = new M4Synth(SR);
  const filmN = Math.round((frames.length / fps) * SR);
  const tailN = Math.round(SR * TAIL_S);
  const L = new Float32Array(filmN + tailN);
  const R = new Float32Array(filmN + tailN);
  const step = SR / fps;

  // Finale mix: engineGain 1 before the last engine start, 1.9 from 0.1 s before
  // that frame to the end of the log.
  const finaleFrame = lastStartFrame(frames);
  const boostAt = Math.max(0, Math.round((finaleFrame / fps - 0.1) * SR));
  const boosted = new Uint8Array(frames.length);
  for (let i = 0; i < frames.length; i++) boosted[i] = Math.round(i * step) >= boostAt ? 1 : 0;

  let off = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    synth.set(f.p ?? {});
    synth.set({ sfxGain: 0.72, engineGain: boosted[i] ? 1.9 : 1 });
    const hits = Array.isArray(f.hits) ? f.hits : [];
    for (let h = 0; h < hits.length; h++) {
      const hit = hits[h];
      const type = Array.isArray(hit) ? hit[0] : hit;
      const opts = Array.isArray(hit) && hit[1] != null ? hit[1] : {};
      synth.trigger(type, opts); // opts (including delay) passed through unchanged
    }
    const target = Math.floor((i + 1) * step);
    const n = target - off;
    if (n > 0) {
      synth.process(L.subarray(off, off + n), R.subarray(off, off + n), n);
      off = target;
    }
  }
  synth.process(L.subarray(off, off + tailN), R.subarray(off, off + tailN), tailN);
  addRoomTone(L, R, filmN + tailN);
  return { L, R, filmN };
}

// Very quiet studio room tone: two independent seeded noise sources, each
// one-pole low-passed at 320 Hz and one-pole high-passed at 45 Hz, normalised to
// an RMS of -47 dBFS (measured on the generated tone once, then scaled) and
// faded in over the first 0.8 s.
const ROOM_TONE_DB = -47;
const ROOM_FADE_S = 0.8;
const ROOM_LP_HZ = 320;
const ROOM_HP_HZ = 45;

function onePoleLp(inp, out, n, a) {
  let y = 0;
  for (let i = 0; i < n; i++) { y += a * (inp[i] - y); out[i] = y; }
}

function onepHp(inp, out, n, a) {
  let y = 0;
  let x = 0;
  for (let i = 0; i < n; i++) {
    y = a * (y + inp[i] - x);
    x = inp[i];
    out[i] = y;
  }
}

function addRoomTone(L, R, n) {
  const aLp = 1 - Math.exp((-2 * Math.PI * ROOM_LP_HZ) / SR);
  const aHp = 1 - Math.exp((-2 * Math.PI * ROOM_HP_HZ) / SR);
  const rndL = mulberry32(0x334f4d34);
  const rndR = mulberry32(0x4d34524f);
  const rawL = new Float64Array(n);
  const rawR = new Float64Array(n);
  const tmp = new Float64Array(n);
  const chL = new Float64Array(n);
  const chR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rawL[i] = rndL() * 2 - 1;
    rawR[i] = rndR() * 2 - 1;
  }
  onePoleLp(rawL, tmp, n, aLp); onepHp(tmp, chL, n, aHp);
  onePoleLp(rawR, tmp, n, aLp); onepHp(tmp, chR, n, aHp);
  // Measure the tone once; the fade-in is short, so the measured RMS is the
  // steady-state level to within a fraction of a dB.
  let e = 0;
  for (let i = 0; i < n; i++) e += chL[i] * chL[i] + chR[i] * chR[i];
  const rms = Math.sqrt(e / (2 * Math.max(n, 1)));
  const scale = rms > 0 ? dbToLin(ROOM_TONE_DB) / rms : 0;
  const fadeN = Math.min(Math.round(ROOM_FADE_S * SR), n);
  for (let i = 0; i < n; i++) {
    const g = i < fadeN ? i / fadeN : 1;
    L[i] += chL[i] * scale * g;
    R[i] += chR[i] * scale * g;
  }
}

function applyFades(L, R, n) {
  const fi = Math.min(Math.round(FADE_IN_S * SR), n);
  const fo = Math.min(Math.round(FADE_OUT_S * SR), n);
  const foSpan = Math.max(fo - 1, 1);
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (fi > 0 && i < fi) g = i / fi;
    if (i >= n - fo) g = Math.min(g, (n - 1 - i) / foSpan);
    if (g !== 1) { L[i] *= g; R[i] *= g; }
  }
}

// Rough integrated loudness: RMS over 400 ms blocks, absolute gate at -70 dBFS,
// then a relative gate 10 dB below the ungated mean (EBU R128-style, no K-weighting).
function gatedRms(L, R, n) {
  const block = Math.round(0.4 * SR);
  const energies = [];
  if (n < block) {
    let e = 0;
    for (let i = 0; i < n; i++) e += L[i] * L[i] + R[i] * R[i];
    energies.push(e / (2 * Math.max(n, 1)));
  } else {
    for (let s = 0; s + block <= n; s += block) {
      let e = 0;
      for (let i = s; i < s + block; i++) e += L[i] * L[i] + R[i] * R[i];
      energies.push(e / (2 * block));
    }
  }
  const absGate = dbToLin(ABS_GATE_DB) ** 2;
  let kept = energies.filter((e) => e >= absGate);
  if (kept.length === 0) return 0;
  const mean = kept.reduce((a, b) => a + b, 0) / kept.length;
  kept = kept.filter((e) => e >= mean * dbToLin(REL_GATE_DB) ** 2);
  if (kept.length === 0) return 0;
  return Math.sqrt(kept.reduce((a, b) => a + b, 0) / kept.length);
}

// Catmull-Rom interpolation for a 4x-oversampled true-peak estimate.
function cr(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}
const CR_T = [0.25, 0.5, 0.75];

function truePeak(L, R, n) {
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(L[i]);
    const b = Math.abs(R[i]);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
  }
  if (peak <= 0) return 0;
  // Intervals whose endpoints are both below half the sample peak cannot hold
  // the true peak of band-limited audio; skipping them keeps the scan cheap.
  const thresh = peak * 0.5;
  let tp = peak;
  for (let c = 0; c < 2; c++) {
    const X = c === 0 ? L : R;
    for (let i = 0; i + 1 < n; i++) {
      if (Math.abs(X[i]) < thresh && Math.abs(X[i + 1]) < thresh) continue;
      const p0 = i > 0 ? X[i - 1] : X[i];
      const p1 = X[i];
      const p2 = X[i + 1];
      const p3 = i + 2 < n ? X[i + 2] : X[i + 1];
      for (let k = 0; k < 3; k++) {
        const v = Math.abs(cr(p0, p1, p2, p3, CR_T[k]));
        if (v > tp) tp = v;
      }
    }
  }
  return tp;
}

// Longest run of consecutive frames with the engine on (on = 1) and rpm > 0
// held constant.
function constantRpmStretch(frames) {
  let best = null;
  let cur = null;
  for (let i = 0; i < frames.length; i++) {
    const p = frames[i].p ?? {};
    const rpm = typeof p.rpm === 'number' ? p.rpm : NaN;
    const on = p.on === 1 || p.on === true;
    if (on && rpm > 0) {
      if (cur && cur.rpm === rpm) cur.end = i + 1;
      else cur = { rpm, start: i, end: i + 1 };
      if (!best || cur.end - cur.start > best.end - best.start) best = cur;
    } else {
      cur = null;
    }
  }
  return best;
}

// Strongest frequency near f0 by a Hann-windowed DFT (Goertzel) scan of the
// mono mix, coarse grid then a fine pass around the maximum.
function scanPeakHz(L, R, start, n, f0) {
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    x[i] = (L[start + i] + R[start + i]) * w;
  }
  const magnitude = (f) => {
    const c = 2 * Math.cos((2 * Math.PI * f) / SR);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < n; i++) {
      const s0 = x[i] + c * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    return s1 * s1 + s2 * s2 - c * s1 * s2;
  };
  const half = Math.max(10, 0.15 * f0);
  let bestF = f0;
  let bestM = -1;
  for (let f = Math.max(1, f0 - half); f <= f0 + half; f += 0.5) {
    const m = magnitude(f);
    if (m > bestM) { bestM = m; bestF = f; }
  }
  for (let f = Math.max(0.1, bestF - 0.5); f <= bestF + 0.5; f += 0.02) {
    const m = magnitude(f);
    if (m > bestM) { bestM = m; bestF = f; }
  }
  return bestF;
}

function checkEnginePitch(L, R, filmN, frames, fps) {
  const s = constantRpmStretch(frames);
  if (!s) {
    console.log('Engine pitch check: no stretch with constant rpm > 0 and on = 1');
    return;
  }
  const t0 = s.start / fps;
  const t1 = s.end / fps;
  const expected = s.rpm / 20; // inline six, four-stroke: three power strokes per revolution
  const pad = Math.min(0.08, (t1 - t0) * 0.1);
  const start = Math.max(Math.round((t0 + pad) * SR), Math.round((FADE_IN_S + 0.05) * SR));
  const end = Math.min(Math.round((t1 - pad) * SR), filmN, start + Math.round(1.5 * SR));
  const n = end - start;
  if (n < Math.round(0.2 * SR)) {
    console.log(`Engine pitch check: constant-rpm stretch ${t0.toFixed(2)}-${t1.toFixed(2)} s is too short to analyse`);
    return;
  }
  const measured = scanPeakHz(L, R, start, n, expected);
  const d = measured - expected;
  console.log(`Engine pitch check (${t0.toFixed(2)}-${t1.toFixed(2)} s, rpm ${s.rpm}): expected ${expected.toFixed(2)} Hz, measured ${measured.toFixed(2)} Hz (${d >= 0 ? '+' : ''}${d.toFixed(2)} Hz, ${((100 * d) / expected).toFixed(1)} %)`);
}

function printRmsTable(L, R, n) {
  const block = 5 * SR;
  console.log('RMS per 5 s block (dBFS, post-gain):');
  for (let s = 0; s < n; s += block) {
    const e = Math.min(s + block, n);
    let sum = 0;
    for (let i = s; i < e; i++) sum += L[i] * L[i] + R[i] * R[i];
    const rms = Math.sqrt(sum / (2 * (e - s)));
    const a = String(Math.round(s / SR)).padStart(4);
    const b = String(Math.round(e / SR)).padStart(4);
    console.log(`  ${a}-${b} s : ${fmtDb(linToDb(rms))}`);
  }
}

// 16-bit stereo PCM WAV with deterministic triangular dither ((u1 - u2) LSB).
function wavBuffer(L, R, n) {
  const dataBytes = n * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);        // PCM
  buf.writeUInt16LE(2, 22);        // stereo
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);   // byte rate
  buf.writeUInt16LE(4, 32);        // block align
  buf.writeUInt16LE(16, 34);       // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  const rnd = mulberry32(0x4d34534e); // fixed seed: identical WAV on every run
  let o = 44;
  for (let i = 0; i < n; i++) {
    let q = Math.round(L[i] * 32767 + (rnd() - rnd()));
    if (q < -32768) q = -32768; else if (q > 32767) q = 32767;
    const u = q & 0xffff;
    buf[o] = u & 0xff;
    buf[o + 1] = u >>> 8;
    o += 2;
    q = Math.round(R[i] * 32767 + (rnd() - rnd()));
    if (q < -32768) q = -32768; else if (q > 32767) q = 32767;
    const v = q & 0xffff;
    buf[o] = v & 0xff;
    buf[o + 1] = v >>> 8;
    o += 2;
  }
  return buf;
}

// Video stream copied, audio AAC 256k, faststart, no -shortest.
async function mux(video, wav, out) {
  const args = ['-nostdin', '-y', '-loglevel', 'error',
    '-i', video, '-i', wav,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k',
    '-movflags', '+faststart',
    out];
  await new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => reject(new Error(`cannot run ffmpeg: ${e.message}`)));
    p.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}:\n${err.split('\n').slice(-25).join('\n')}`));
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { frames, fps } = await loadLog(opts.input);
  const duration = frames.length / fps;
  console.log(`${opts.input}: ${frames.length} frames @ ${fps} fps -> ${duration.toFixed(3)} s (+${TAIL_S.toFixed(1)} s tail, cut to the exact film length)`);

  const { L, R, filmN } = render(frames, fps);
  applyFades(L, R, filmN);

  // One gain for both targets: the smaller of "reach -18 dBFS gated RMS" and
  // "stay at or below -1.5 dBFS true peak".
  const rms = gatedRms(L, R, filmN);
  const peak = truePeak(L, R, filmN);
  const rmsDb = linToDb(rms);
  const peakDb = linToDb(peak);
  let gain = 1;
  if (peak > 0) {
    gain = dbToLin(PEAK_TARGET_DB) / peak;
    if (rms > 0) gain = Math.min(gain, dbToLin(RMS_TARGET_DB) / rms);
  }
  const gainDb = linToDb(gain);
  for (let i = 0; i < filmN; i++) { L[i] *= gain; R[i] *= gain; }
  console.log(`Measured: gated RMS ${fmtDb(rmsDb)} dBFS, true peak ${fmtDb(peakDb)} dBFS`);
  console.log(`Gain ${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(2)} dB -> gated RMS ${fmtDb(rmsDb + gainDb)} dBFS, true peak ${fmtDb(peakDb + gainDb)} dBFS (targets: RMS ${RMS_TARGET_DB} dBFS, peak <= ${PEAK_TARGET_DB} dBFS)`);
  printRmsTable(L, R, filmN);
  checkEnginePitch(L, R, filmN, frames, fps);

  const wavPath = path.join(path.dirname(opts.out), path.basename(opts.out, path.extname(opts.out)) + '.wav');
  await writeFile(wavPath, wavBuffer(L, R, filmN));
  console.log(`Wrote ${wavPath} (16-bit PCM, ${SR} Hz, stereo, ${filmN} samples = ${(filmN / SR).toFixed(3)} s)`);

  if (!opts.wavOnly) {
    try {
      await stat(opts.video);
    } catch {
      throw new Error(`Silent film not found: ${opts.video}`);
    }
    console.log(`Muxing ${opts.video} + ${wavPath} -> ${opts.out} (video copy, AAC 256k, +faststart, no -shortest)`);
    await mux(opts.video, wavPath, opts.out);
    console.log('Done.');
  }
}

main().catch((err) => {
  console.error(`error: ${err && err.message ? err.message : err}`);
  process.exitCode = 1;
});
