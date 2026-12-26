// synth.js — pure sample-level DSP for the M4 engineering film.
// No imports, no Web Audio, no DOM. Runs in an AudioWorklet or Node.
// Deterministic: own mulberry32 noise, no Math.random, no clock reads.

'use strict';

const TWO_PI = Math.PI * 2;
const ENGINE_SCALE = 0.5;   // internal trim so idle ~ -26 dBFS RMS
const SFX_SCALE = 0.15;     // internal trim so assembly clicks peak ~ -12 dBFS
const SFX_TRIM = 0.30;      // extra trim so assembly voices stay under the limiter
const SIN_SIZE = 4096;
const EMPTY_OPTS = {};

// ---------------------------------------------------------------- utilities

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // [0,1)
  };
}

// White noise stream, [-1,1), own seeded state.
class Noise {
  constructor(seed) { this.a = seed | 0; }
  next() {
    let a = (this.a + 0x6D2B79F5) | 0; this.a = a;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  }
}

// RBJ biquad. Coefficients are only recomputed when the caller asks
// (the synth does that at most every 32 samples).
class Biquad {
  constructor(sr) {
    this.sr = sr;
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
  }
  _set(type, freq, Q) {
    const sr = this.sr;
    let f = freq; if (f < 10) f = 10; if (f > sr * 0.45) f = sr * 0.45;
    let q = Q; if (q < 0.1) q = 0.1; if (q > 10) q = 10;
    const w0 = TWO_PI * f / sr;
    const cw = Math.cos(w0), sw = Math.sin(w0);
    const alpha = sw / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 0) {            // lowpass
      b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else if (type === 1) {     // highpass
      b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    } else {                     // bandpass (constant 0 dB)
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    }
    const inv = 1 / a0;
    this.b0 = b0 * inv; this.b1 = b1 * inv; this.b2 = b2 * inv;
    this.a1 = a1 * inv; this.a2 = a2 * inv;
  }
  setLowpass(f, q) { this._set(0, f, q); }
  setHighpass(f, q) { this._set(1, f, q); }
  setBandpass(f, q) { this._set(2, f, q); }
  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2
            - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
  reset() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
}

// Exhaust bank: fractional-delay waveguide with a damped reflection.
class WaveGuide {
  constructor(sr, delayMs) {
    this.sr = sr;
    this.delaySamples = delayMs * sr / 1000;
    this.base = Math.floor(this.delaySamples);
    this.frac = this.delaySamples - this.base;
    this.N = this.base + 2;
    this.buf = new Float32Array(this.N);
    this.pos = 0;
    this.lp = 0;
    this.lpCoef = 1 - Math.exp(-TWO_PI * 3000 / sr);
    this.out = 0;
    // pulse envelope states (recursive, no exp in the loop)
    this.e1 = 0; this.e2 = 0; this.attack = 0; this.attackInc = 0.1;
    this.c1 = 0.9; this.c2 = 0.99;
    this.raspEnv = 0; this.raspCoef = 0.9;
    this.pulseAmp = 0; this.raspAmp = 0;
  }
}

// ---------------------------------------------------------------- synth

export class M4Synth {
  constructor(sampleRate = 48000, seed = 7) {
    this.sr = sampleRate;
    this.invSr = 1 / sampleRate;
    this.seed = seed;
    this.smoothCoef = 1 - Math.exp(-1 / (0.015 * sampleRate)); // ~15 ms
    this.rng = mulberry32(seed);

    // ---- parameters (targets t, smoothed p)
    const def = { rpm: 0, load: 0, throttle: 0, boost: 0, turboRpm: 0, on: 0,
      cranking: 0, speed: 0, brake: 0, motion: 0, air: 0, slowmo: 0,
      engineGain: 1, sfxGain: 1, master: 1 };
    this.t = Object.assign({}, def);
    this.p = Object.assign({}, def);

    // ---- noise streams
    this.noiseRasp    = new Noise(seed + 11);
    this.noiseIntake  = new Noise(seed + 12);
    this.noiseTick    = new Noise(seed + 13);
    this.noiseTurbo   = new Noise(seed + 14);
    this.noiseBlow    = new Noise(seed + 15);
    this.noiseRoad    = new Noise(seed + 16);
    this.noiseBrake   = new Noise(seed + 17);
    this.noiseMotionL = new Noise(seed + 18);
    this.noiseMotionR = new Noise(seed + 19);
    this.noiseAirL    = new Noise(seed + 20);
    this.noiseAirR    = new Noise(seed + 21);
    this.noiseSfx     = new Noise(seed + 22);
    this.noisePop     = new Noise(seed + 23);
    this.noiseDither  = new Noise(seed + 24);

    // ---- engine state
    this.crankAngle = 0; this.firePhase = 0; this.fireIndex = 0;
    this.fireCyl = [1, 5, 3, 6, 2, 4];
    this.cylVar = new Float32Array(6);
    for (let i = 0; i < 6; i++) this.cylVar[i] = 0.93 + 0.14 * this.rng();
    this.tickPhase = 0; this.tickEnv = 0; this.injEnv = 0;
    this.tickCoef = Math.exp(-1 / (0.002 * sampleRate));
    this.injCoef  = Math.exp(-1 / (0.001 * sampleRate));
    this.popCoef  = Math.exp(-1 / (0.05 * sampleRate));

    // ---- exhaust banks (cyl 1-3 -> bank 0, cyl 4-6 -> bank 1)
    this.banks = [new WaveGuide(sampleRate, 5.6), new WaveGuide(sampleRate, 6.1)];

    // ---- filters
    this.bp95      = new Biquad(sampleRate); this.bp95.setBandpass(95, 1.0);
    this.bp210     = new Biquad(sampleRate); this.bp210.setBandpass(210, 1.0);
    this.bp720     = new Biquad(sampleRate); this.bp720.setBandpass(720, 1.5);
    this.bp1900    = new Biquad(sampleRate); this.bp1900.setBandpass(1900, 2.0);
    this.lpSilencer= new Biquad(sampleRate);
    this.bpIntake  = new Biquad(sampleRate); this.bpIntake.setBandpass(900, 1.0);
    this.hpTick    = new Biquad(sampleRate); this.hpTick.setHighpass(2000, 0.707);
    this.bpTurboHiss=new Biquad(sampleRate); this.bpTurboHiss.setBandpass(4500, 0.7);
    this.bpBlowoff = new Biquad(sampleRate);
    this.lpRoad    = new Biquad(sampleRate); this.lpRoad.setLowpass(120, 0.707);
    this.bpBrake   = new Biquad(sampleRate); this.bpBrake.setBandpass(3000, 0.8);
    this.bpMotion1 = new Biquad(sampleRate); this.bpMotion1.setBandpass(300, 0.8);
    this.bpMotion2 = new Biquad(sampleRate); this.bpMotion2.setBandpass(1100, 0.8);
    this.hpAirL    = new Biquad(sampleRate); this.hpAirL.setHighpass(180, 0.707);
    this.lpAirL    = new Biquad(sampleRate); this.lpAirL.setLowpass(2000, 0.707);
    this.hpAirR    = new Biquad(sampleRate); this.hpAirR.setHighpass(180, 0.707);
    this.lpAirR    = new Biquad(sampleRate); this.lpAirR.setLowpass(2000, 0.707);
    this.lpFlare   = new Biquad(sampleRate); this.lpFlare.setLowpass(500, 0.707);
    this.lpPop     = new Biquad(sampleRate); this.lpPop.setLowpass(400, 0.707);

    // ---- DC blocker / soft clip state
    this.dcX1 = 0; this.dcY1 = 0;
    this.dcR = 1 - TWO_PI * 20 / sampleRate;

    // ---- assembly voices
    this.voices = [];
    for (let i = 0; i < 32; i++) this.voices.push(this._makeVoice());
    this.voiceCursor = 0;
    this.specs = {
      click:  { n: 5, fmin: 1800, fmax: 7000, decay: 0.06, noise: 0.5, noiseDecay: 0.01 },
      clack:  { n: 6, fmin: 700,  fmax: 3500, decay: 0.14, noise: 0.6, noiseDecay: 0.02 },
      clunk:  { n: 6, fmin: 120,  fmax: 900,  decay: 0.26, noise: 0.7, noiseDecay: 0.03, thump: 70, thumpDecay: 0.2 },
      glass:  { n: 5, fmin: 1100, fmax: 4000, decay: 0.03, noise: 0.3, noiseDecay: 0.005 },
      thud:   { n: 5, fmin: 80,   fmax: 400,  decay: 0.18, noise: 0.4, noiseDecay: 0.02 },
      shift:  { n: 5, fmin: 100,  fmax: 600,  decay: 0.12, noise: 0.5, noiseDecay: 0.04 },
      tick:   { n: 4, fmin: 2000, fmax: 6000, decay: 0.03, noise: 0.3, noiseDecay: 0.005 },
      swell:  { n: 0, fmin: 1,    fmax: 2,    decay: 0.01, noise: 1.0, noiseDecay: 0.08, swell: 0.08 },
      spark:  { n: 4, fmin: 2000, fmax: 6000, decay: 0.02, noise: 0.5, noiseDecay: 0.005, thump: 60, thumpDecay: 0.18 }
    };

    // ---- pending (delayed) events
    this.pending = [];
    for (let i = 0; i < 256; i++) this.pending.push({ t: 0, type: '', gain: 0, pan: 0, pitch: 1 });
    this.pendingCount = 0;

    // ---- sine table for modal voices
    this.sinTable = new Float32Array(SIN_SIZE);
    for (let i = 0; i < SIN_SIZE; i++) this.sinTable[i] = Math.sin(i / SIN_SIZE * TWO_PI);
    this.sinScale = SIN_SIZE / TWO_PI;
    this.sinMask = SIN_SIZE - 1;

    // ---- time / event state
    this.time = 0;
    this.prevThrottle = 0; this.prevCranking = 0; this.prevOn = 0;
    this.blowAge = 1; this.blowLevel = 0;
    this.popWindow = 0; this.popNext = 0; this.popEnv = 0;
    this.flareAge = 1;

    // ---- oscillator phases
    this.vibPhase = 0;
    this.whistlePhase1 = 0; this.whistlePhase2 = 0; this.whistlePhaseH = 0;
    this.starterPhase = 0; this.gearPhase = 0; this.brakeTonePhase = 0;

    // ---- limiter (3 ms look-ahead)
    this.limLen = Math.max(1, Math.round(0.003 * sampleRate));
    this.limBufL = new Float32Array(this.limLen);
    this.limBufR = new Float32Array(this.limLen);
    this.limPos = 0; this.limEnv = 0; this.limGain = 1;
    this.limRelease = Math.exp(-1 / (0.1 * sampleRate));
    this.limSmooth = 1 - Math.exp(-1 / (0.0005 * sampleRate));

    // ---- room FDN
    this._initFDN();

    // ---- control-rate counter
    this.ctrlCount = 0;
    this.updateFilters();
  }

  // ---------------------------------------------------------------- public API

  set(params) {
    if (!params) return;
    const t = this.t;
    for (const k in params) {
      if (!(k in t)) continue;
      const v = +params[k];
      if (Number.isFinite(v)) t[k] = v;
    }
  }

  trigger(type, opts) {
    if (!type) return;
    opts = opts || EMPTY_OPTS;
    // only accept finite numbers from outside; anything else keeps the default
    const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
    const gain  = isNum(opts.gain)  ? opts.gain  : 1;
    const pan   = isNum(opts.pan)   ? opts.pan   : 0;
    const pitch = isNum(opts.pitch) ? opts.pitch : 1;
    const delay = isNum(opts.delay) && opts.delay >= 0 ? opts.delay : 0;
    this._schedule(type, gain, pan, pitch, delay);
  }

  process(left, right, n = left.length) {
    const sr = this.sr, invSr = this.invSr, smooth = this.smoothCoef;
    const p = this.p, t = this.t;

    // preload hot references (no allocation)
    const nRasp = this.noiseRasp, nIntake = this.noiseIntake, nTick = this.noiseTick,
          nTurbo = this.noiseTurbo, nBlow = this.noiseBlow, nRoad = this.noiseRoad,
          nBrake = this.noiseBrake, nMotL = this.noiseMotionL, nMotR = this.noiseMotionR,
          nAirL = this.noiseAirL, nAirR = this.noiseAirR, nSfx = this.noiseSfx,
          nPop = this.noisePop, nDith = this.noiseDither;
    const bp95 = this.bp95, bp210 = this.bp210, bp720 = this.bp720, bp1900 = this.bp1900,
          lpSil = this.lpSilencer, bpInt = this.bpIntake, hpTick = this.hpTick,
          bpTurb = this.bpTurboHiss, bpBlow = this.bpBlowoff, lpRoad = this.lpRoad,
          bpBrake = this.bpBrake, bpMot1 = this.bpMotion1, bpMot2 = this.bpMotion2,
          hpAirL = this.hpAirL, lpAirL = this.lpAirL, hpAirR = this.hpAirR, lpAirR = this.lpAirR,
          lpFlare = this.lpFlare, lpPop = this.lpPop;
    const b0 = this.banks[0], b1 = this.banks[1];
    const sinTable = this.sinTable, sinScale = this.sinScale, sinMask = this.sinMask;
    const voices = this.voices;
    const limBufL = this.limBufL, limBufR = this.limBufR, limLen = this.limLen;
    let limPos = this.limPos, limEnv = this.limEnv, limGain = this.limGain;
    const limRelease = this.limRelease, limSmooth = this.limSmooth;
    const dcR = this.dcR;
    const rng = this.rng;

    for (let i = 0; i < n; i++) {
      // ---- smooth parameters (~15 ms)
      p.rpm       += (t.rpm       - p.rpm)       * smooth;
      p.load      += (t.load      - p.load)      * smooth;
      p.throttle  += (t.throttle  - p.throttle)  * smooth;
      p.boost     += (t.boost     - p.boost)     * smooth;
      p.turboRpm  += (t.turboRpm  - p.turboRpm)  * smooth;
      p.on        += (t.on        - p.on)        * smooth;
      p.cranking  += (t.cranking  - p.cranking)  * smooth;
      p.speed     += (t.speed     - p.speed)     * smooth;
      p.brake     += (t.brake     - p.brake)     * smooth;
      p.motion    += (t.motion    - p.motion)    * smooth;
      p.air       += (t.air       - p.air)       * smooth;
      p.slowmo    += (t.slowmo    - p.slowmo)    * smooth;
      p.engineGain+= (t.engineGain- p.engineGain)* smooth;
      p.sfxGain   += (t.sfxGain   - p.sfxGain)   * smooth;
      p.master    += (t.master    - p.master)    * smooth;

      this.time += invSr;

      // ---- delayed events due now
      if (this.pendingCount > 0) {
        for (let k = this.pendingCount - 1; k >= 0; k--) {
          const ev = this.pending[k];
          if (ev.t <= this.time) {
            this.spawnVoice(ev.type, ev.gain, ev.pan, ev.pitch);
            this.pending[k] = this.pending[this.pendingCount - 1];
            this.pendingCount--;
          }
        }
      }

      // ---- read smoothed params
      const rpm = p.rpm, load = p.load, throttle = p.throttle, boost = p.boost,
            turboRpm = p.turboRpm, on = p.on, cranking = p.cranking, speed = p.speed,
            brake = p.brake, motion = p.motion, air = p.air, slowmo = p.slowmo;
      const slow = 1 - 0.7 * slowmo;
      const erpm = rpm * slow;

      // ---- crank phase & firing order 1-5-3-6-2-4 every 120 deg
      const dAng = erpm * 6 * invSr; // degrees per sample
      this.crankAngle += dAng;
      if (this.crankAngle >= 720) this.crankAngle -= 720;
      this.firePhase += dAng * (1 / 120);
      while (this.firePhase >= 1) {
        this.firePhase -= 1;
        if (on > 0.001) this.fireCylinder(this.fireIndex);
        this.fireIndex = (this.fireIndex + 1) % 6;
      }

      // ---- valve train: 12 ticks per cam rev = every 60 crank deg
      this.tickPhase += dAng * (1 / 60);
      while (this.tickPhase >= 1) { this.tickPhase -= 1; this.tickEnv = 1; }

      // ---- exhaust banks (waveguides)
      // bank 0 (cyl 1-3)
      b0.e1 *= b0.c1; b0.e2 *= b0.c2;
      if (b0.attack < 1) { b0.attack += b0.attackInc; if (b0.attack > 1) b0.attack = 1; }
      let env = b0.attack * (b0.e1 - b0.e2);
      b0.raspEnv *= b0.raspCoef;
      let input = b0.pulseAmp * env + b0.raspAmp * b0.raspEnv * nRasp.next();
      let N = b0.N, pos = b0.pos;
      let idx = pos - b0.base; if (idx < 0) idx += N;
      let idx2 = idx - 1; if (idx2 < 0) idx2 += N;
      let delayed = (1 - b0.frac) * b0.buf[idx] + b0.frac * b0.buf[idx2];
      b0.lp += b0.lpCoef * (delayed - b0.lp);
      let y = input - 0.55 * b0.lp;
      b0.buf[pos] = y; pos++; if (pos >= N) pos = 0; b0.pos = pos; b0.out = y;
      // bank 1 (cyl 4-6)
      b1.e1 *= b1.c1; b1.e2 *= b1.c2;
      if (b1.attack < 1) { b1.attack += b1.attackInc; if (b1.attack > 1) b1.attack = 1; }
      env = b1.attack * (b1.e1 - b1.e2);
      b1.raspEnv *= b1.raspCoef;
      input = b1.pulseAmp * env + b1.raspAmp * b1.raspEnv * nRasp.next();
      N = b1.N; pos = b1.pos;
      idx = pos - b1.base; if (idx < 0) idx += N;
      idx2 = idx - 1; if (idx2 < 0) idx2 += N;
      delayed = (1 - b1.frac) * b1.buf[idx] + b1.frac * b1.buf[idx2];
      b1.lp += b1.lpCoef * (delayed - b1.lp);
      y = input - 0.55 * b1.lp;
      b1.buf[pos] = y; pos++; if (pos >= N) pos = 0; b1.pos = pos; b1.out = y;

      // ---- silencer: 80/20 mix, resonators, presence, rasp, lowpass, clip, DC
      const mixed = 0.8 * b0.out + 0.2 * b1.out;
      const s95 = bp95.process(mixed), s210 = bp210.process(mixed),
            s720 = bp720.process(mixed), s1900 = bp1900.process(mixed);
      const open = Math.min(1, load * Math.min(1, erpm / 6500));
      let sil = 0.55 * mixed + s95 + s210 + 0.9 * s720 * (0.4 + 0.6 * open) + 1.4 * s1900 * open;
      sil = lpSil.process(sil);
      const kPos = 1 + load * 2, kNeg = 1 + load * 3;
      const ax = sil < 0 ? -sil : sil;
      const kk = sil < 0 ? kNeg : kPos;
      sil = sil / (1 + ax * kk);                       // mild asymmetric soft clip
      const dcY = sil - this.dcX1 + dcR * this.dcY1;   // DC blocker
      this.dcX1 = sil; this.dcY1 = dcY; sil = dcY;
      const sub = Math.sin(TWO_PI * this.crankAngle / 240) * load * load * 0.08 * on;
      sil += sub;                                      // 1.5th-order warmth
      let engineMono = sil * ENGINE_SCALE * (1.9 + 0.5 * load);

      // ---- intake: band-passed noise AM'd by 3rd order
      const intakeBP = bpInt.process(nIntake.next());
      const lfo3 = Math.sin(TWO_PI * this.crankAngle / 120);
      const intakeLevel = throttle * Math.min(1, erpm / 6000) * (0.5 + 0.5 * lfo3) * 0.35 * on;
      engineMono += intakeBP * intakeLevel;

      // ---- mechanics: valve train + injector ticks
      const tn = nTick.next();
      const mech = hpTick.process(this.tickEnv * tn * 0.06 + this.injEnv * tn * 0.10) * on;
      engineMono += mech;
      this.tickEnv *= this.tickCoef;
      this.injEnv *= this.injCoef;

      // ---- turbochargers: whistle + hiss
      const tf = Math.min(turboRpm / 60 * slow, sr * 0.4);
      this.vibPhase += 5 * invSr; if (this.vibPhase >= 1) this.vibPhase -= 1;
      const vib = Math.sin(TWO_PI * this.vibPhase) * 0.005;
      const f1 = tf * (1 + vib), f2 = tf * 1.003 * (1 - vib);
      this.whistlePhase1 += TWO_PI * f1 * invSr; if (this.whistlePhase1 >= TWO_PI) this.whistlePhase1 -= TWO_PI;
      this.whistlePhase2 += TWO_PI * f2 * invSr; if (this.whistlePhase2 >= TWO_PI) this.whistlePhase2 -= TWO_PI;
      this.whistlePhaseH += TWO_PI * 2 * f1 * invSr; if (this.whistlePhaseH >= TWO_PI) this.whistlePhaseH -= TWO_PI;
      const w = Math.sin(this.whistlePhase1) + Math.sin(this.whistlePhase2);
      const wh = Math.sin(this.whistlePhaseH) * 0.3;
      const bn = Math.min(1, boost / 1.7);
      engineMono += (w + wh) * bn * bn * 0.010;
      engineMono += bpTurb.process(nTurbo.next()) * bn * 0.05;

      // ---- blow-off valve
      if (this.prevThrottle - throttle > 0.05 && boost > 0.5 && this.blowAge >= 0.35) {
        this.blowAge = 0; this.blowLevel = Math.min(1, boost / 1.7);
      }
      if (this.blowAge < 0.35) {
        this.blowAge += invSr;
        const benv = Math.exp(-this.blowAge / 0.15);
        const flut = 0.7 + 0.3 * Math.sin(TWO_PI * 22 * this.time);
        engineMono += bpBlow.process(nBlow.next()) * benv * flut * this.blowLevel * 0.35;
      }

      // ---- starter
      if (cranking > 0.5) {
        if (this.prevCranking <= 0.5) this.spawnVoice('clunk', 0.6, 0, 0.8);
        const base = 410 * slow;
        this.starterPhase += TWO_PI * base * invSr;
        if (this.starterPhase >= TWO_PI) this.starterPhase -= TWO_PI;
        const p1 = Math.sin(this.starterPhase),
              p2 = Math.sin(2 * this.starterPhase) * 0.5,
              p3 = Math.sin(3 * this.starterPhase) * 0.33;
        const am = 0.5 + 0.5 * Math.sin(TWO_PI * 12.5 * this.time);
        engineMono += (p1 + p2 + p3) * am * 0.05 * cranking;
      }

      // ---- first-firing flare
      if (on > 0.5 && this.prevOn <= 0.5) this.flareAge = 0;
      if (this.flareAge < 0.6) {
        this.flareAge += invSr;
        const fenv = Math.exp(-this.flareAge / 0.2);
        engineMono += lpFlare.process(nBlow.next()) * fenv * 0.16;
        engineMono *= (1 + fenv * 0.5);
      }

      // ---- gearbox / driveline
      const gearFreq = Math.min(14 * speed * slow, sr * 0.4);
      this.gearPhase += TWO_PI * gearFreq * invSr;
      if (this.gearPhase >= TWO_PI) this.gearPhase -= TWO_PI;
      engineMono += Math.sin(this.gearPhase) * 0.02 * Math.min(1, speed / 10);
      engineMono += lpRoad.process(nRoad.next()) * Math.min(1, speed / 30) * 0.15;
      engineMono += bpBrake.process(nBrake.next()) * brake * 0.15;
      const lowSpeed = Math.max(0, 1 - speed / 10);
      this.brakeTonePhase += TWO_PI * 2100 * slow * invSr;
      if (this.brakeTonePhase >= TWO_PI) this.brakeTonePhase -= TWO_PI;
      engineMono += Math.sin(this.brakeTonePhase) * brake * lowSpeed * 0.05;

      // ---- overrun pops
      if (this.popWindow > 0) {
        this.popWindow -= invSr; this.popNext -= invSr;
        if (this.popNext <= 0) { this.popEnv = 1; this.popNext = 0.143 + rng() * 0.2; }
      }
      this.popEnv *= this.popCoef;
      if (this.popEnv > 0.001) engineMono += lpPop.process(nPop.next() * this.popEnv) * 0.4;
      if (this.popWindow <= 0 && throttle < this.prevThrottle - 0.02 && erpm > 3500) {
        this.popWindow = 0.7; this.popNext = 0;
      }

      // ---- motion & air (stereo ambience)
      let sfxL = 0, sfxR = 0;
      const mLevel = motion * 0.3;
      sfxL += bpMot1.process(nMotL.next()) * mLevel * (0.5 + 0.5 * Math.sin(TWO_PI * 0.3 * this.time));
      sfxR += bpMot2.process(nMotR.next()) * mLevel * (0.5 + 0.5 * Math.sin(TWO_PI * 0.27 * this.time + 1));
      const aLevel = air * 0.4;
      sfxL += hpAirL.process(lpAirL.process(nAirL.next())) * aLevel * (0.6 + 0.4 * Math.sin(TWO_PI * 0.1 * this.time));
      sfxR += hpAirR.process(lpAirR.process(nAirR.next())) * aLevel * (0.6 + 0.4 * Math.sin(TWO_PI * 0.13 * this.time + 2));

      // ---- assembly voices (modal synthesis)
      for (let v = 0; v < 32; v++) {
        const voice = voices[v];
        if (!voice.active) continue;
        voice.age += invSr;
        if (voice.age > voice.life) { voice.active = false; continue; }
        let out = 0;
        const np = voice.nPartials;
        for (let pi = 0; pi < np; pi++) {
          const ph = voice.phase[pi];
          const x = ph * sinScale;
          const ii = (x | 0) & sinMask;
          const fr = x - (x | 0);
          const s = sinTable[ii] + (sinTable[(ii + 1) & sinMask] - sinTable[ii]) * fr;
          out += voice.amp[pi] * voice.env[pi] * s;
          voice.env[pi] *= voice.coef[pi];
          let nph = ph + voice.inc[pi]; if (nph >= TWO_PI) nph -= TWO_PI;
          voice.phase[pi] = nph;
        }
        if (voice.rise > 0) {
          if (voice.age < voice.rise) voice.noiseEnv = voice.age / voice.rise;
          else voice.noiseEnv *= voice.noiseCoef;
        } else {
          voice.noiseEnv *= voice.noiseCoef;
        }
        out += voice.noiseAmp * voice.noiseEnv * nSfx.next();
        sfxL += out * voice.gl * SFX_TRIM;
        sfxR += out * voice.gr * SFX_TRIM;
      }

      // ---- gains, room send, master
      const eng = engineMono * p.engineGain;
      const sL = sfxL * p.sfxGain;
      const sR = sfxR * p.sfxGain;
      const roomInL = eng * 0.10 + sL * 0.22;
      const roomInR = eng * 0.10 + sR * 0.22;

      // ---- 4-line feedback delay network (Hadamard mix, damped)
      const fb0 = this.fdnBuf[0], fn0 = this.fdnLen[0], fp0 = this.fdnPos[0];
      const y0 = fb0[fp0];
      const d0 = this.fdnDamp[0] + this.fdnDampCoef[0] * (y0 - this.fdnDamp[0]); this.fdnDamp[0] = d0;
      const fb1 = this.fdnBuf[1], fn1 = this.fdnLen[1], fp1 = this.fdnPos[1];
      const y1 = fb1[fp1];
      const d1 = this.fdnDamp[1] + this.fdnDampCoef[1] * (y1 - this.fdnDamp[1]); this.fdnDamp[1] = d1;
      const fb2 = this.fdnBuf[2], fn2 = this.fdnLen[2], fp2 = this.fdnPos[2];
      const y2 = fb2[fp2];
      const d2 = this.fdnDamp[2] + this.fdnDampCoef[2] * (y2 - this.fdnDamp[2]); this.fdnDamp[2] = d2;
      const fb3 = this.fdnBuf[3], fn3 = this.fdnLen[3], fp3 = this.fdnPos[3];
      const y3 = fb3[fp3];
      const d3 = this.fdnDamp[3] + this.fdnDampCoef[3] * (y3 - this.fdnDamp[3]); this.fdnDamp[3] = d3;
      const g = this.fdnGain;
      const h0 = 0.5 * (d0 + d1 + d2 + d3), h1 = 0.5 * (d0 - d1 + d2 - d3),
            h2 = 0.5 * (d0 + d1 - d2 - d3), h3 = 0.5 * (d0 - d1 - d2 + d3);
      fb0[fp0] = g * h0 + roomInL * 0.5; let fq0 = fp0 + 1; if (fq0 >= fn0) fq0 = 0; this.fdnPos[0] = fq0;
      fb1[fp1] = g * h1 + roomInR * 0.5; let fq1 = fp1 + 1; if (fq1 >= fn1) fq1 = 0; this.fdnPos[1] = fq1;
      fb2[fp2] = g * h2 + roomInL * 0.5; let fq2 = fp2 + 1; if (fq2 >= fn2) fq2 = 0; this.fdnPos[2] = fq2;
      fb3[fp3] = g * h3 + roomInR * 0.5; let fq3 = fp3 + 1; if (fq3 >= fn3) fq3 = 0; this.fdnPos[3] = fq3;
      const roomL = 0.5 * (y0 + y1), roomR = 0.5 * (y2 + y3);

      const mixL = (eng + sL + roomL) * p.master;
      const mixR = (eng + sR + roomR) * p.master;

      // ---- look-ahead limiter (peaks < 0.95)
      const aL = Math.abs(mixL), aR = Math.abs(mixR);
      const a = aL > aR ? aL : aR;
      if (a > limEnv) limEnv = a; else limEnv *= limRelease;
      const target = limEnv > 0.9 ? 0.9 / limEnv : 1;
      limGain += (target - limGain) * limSmooth;
      const dL = limBufL[limPos], dR = limBufR[limPos];
      limBufL[limPos] = mixL; limBufR[limPos] = mixR;
      limPos++; if (limPos >= limLen) limPos = 0;
      let outL = dL * limGain, outR = dR * limGain;
      if (outL > 0.95) outL = 0.95; else if (outL < -0.95) outL = -0.95;
      if (outR > 0.95) outR = 0.95; else if (outR < -0.95) outR = -0.95;
      const dith = nDith.next() * 1e-9; // denormal protection
      left[i] = outL + dith;
      right[i] = outR - dith;

      // ---- edge detectors for next sample
      this.prevThrottle = throttle;
      this.prevCranking = cranking;
      this.prevOn = on;

      // ---- control-rate filter updates (every 32 samples)
      this.ctrlCount++;
      if (this.ctrlCount >= 32) { this.ctrlCount = 0; this.updateFilters(); }
    }

    this.limPos = limPos; this.limEnv = limEnv; this.limGain = limGain;
  }

  // ---------------------------------------------------------------- internals

  _makeVoice() {
    return {
      active: false, age: 0, life: 0, gain: 1, pan: 0, pitch: 1, type: '',
      nPartials: 0, noiseAmp: 0, noiseCoef: 1, noiseEnv: 0, rise: 0, gl: 1, gr: 0,
      freq: new Float32Array(8), amp: new Float32Array(8), decay: new Float32Array(8),
      phase: new Float32Array(8), env: new Float32Array(8),
      coef: new Float32Array(8), inc: new Float32Array(8)
    };
  }

  _initFDN() {
    const sr = this.sr;
    const delays = [0.029, 0.033, 0.039, 0.047];
    this.fdnBuf = []; this.fdnLen = []; this.fdnPos = [];
    this.fdnDamp = []; this.fdnDampCoef = [];
    this.fdnGain = 0.78;
    const dc = 1 - Math.exp(-TWO_PI * 3200 / sr);
    for (let i = 0; i < 4; i++) {
      const N = Math.max(2, Math.round(delays[i] * sr));
      this.fdnBuf.push(new Float32Array(N));
      this.fdnLen.push(N);
      this.fdnPos.push(0);
      this.fdnDamp.push(0);
      this.fdnDampCoef.push(dc);
    }
  }

  updateFilters() {
    const sr = this.sr, p = this.p;
    const slow = 1 - 0.7 * p.slowmo;
    const erpm = Math.max(p.rpm * slow, 1);
    const load = p.load;
    const rpmNorm = Math.min(1, erpm / 6500);
    // silencer lowpass: 900 Hz idle -> 7 kHz full load high rpm
    this.lpSilencer.setLowpass(900 + 6100 * load * rpmNorm, 0.707);
    // bank pulse envelopes
    const fallT = 11.6667 / Math.max(erpm, 300);
    const c1 = Math.exp(-1 / (fallT * sr));
    const c2 = Math.exp(-1 / (5 * fallT * sr));
    const attackInc = 1 / Math.max(1, (2 / Math.max(erpm, 300)) * sr);
    const raspCoef = Math.exp(-1 / (0.008 * sr));
    for (let i = 0; i < 2; i++) {
      const b = this.banks[i];
      b.c1 = c1; b.c2 = c2; b.attackInc = attackInc; b.raspCoef = raspCoef;
    }
    // blow-off centre falls 3.2 kHz -> 700 Hz over 0.35 s
    let bfc = 3200;
    if (this.blowAge < 0.35) bfc = 3200 - 2500 * (this.blowAge / 0.35);
    this.bpBlowoff.setBandpass(bfc, 1.0);
  }

  fireCylinder(idx) {
    const cyl = this.fireCyl[idx];
    const b = this.banks[idx & 1]; // 0 -> cyl 1-3, 1 -> cyl 4-6
    const cylVar = this.cylVar[cyl - 1];
    const randVar = 1 + (this.rng() * 2 - 1) * 0.03;
    const amp = (0.25 + 0.75 * this.p.load) * cylVar * randVar * this.p.on;
    b.pulseAmp = amp;
    b.e1 = 1; b.e2 = 0.18; b.attack = 0;
    b.raspEnv = 1;
    b.raspAmp = this.p.load * Math.min(1, this.p.rpm / 6000) * 0.9 * this.p.on;
    this.injEnv = 1;
  }

  spawnVoice(type, gain, pan, pitch) {
    const spec = this.specs[type];
    if (!spec) return;
    const sr = this.sr;
    let v = -1;
    for (let i = 0; i < 32; i++) {
      const idx = (this.voiceCursor + i) % 32;
      if (!this.voices[idx].active) { v = idx; break; }
    }
    if (v < 0) { // steal oldest
      let maxAge = -1; v = 0;
      for (let i = 0; i < 32; i++) {
        const a = this.voices[i].age;
        if (a > maxAge) { maxAge = a; v = i; }
      }
    }
    this.voiceCursor = (v + 1) % 32;
    const voice = this.voices[v];
    voice.active = true; voice.age = 0; voice.gain = gain;
    voice.pan = pan < -1 ? -1 : (pan > 1 ? 1 : pan);
    voice.pitch = pitch; voice.type = type;

    const n = spec.n, fmin = spec.fmin, fmax = spec.fmax;
    const ratio = fmax / fmin;
    let np = n;
    for (let i = 0; i < n; i++) {
      const tt = n > 1 ? i / (n - 1) : 0.5;
      let f = fmin * Math.pow(ratio, tt);
      f *= 0.96 + 0.08 * this.rng();
      f *= pitch;
      voice.freq[i] = f;
      voice.amp[i] = (0.4 + 0.6 * this.rng()) * (1 - 0.4 * tt);
      const dec = spec.decay * (0.7 + 0.6 * this.rng());
      voice.decay[i] = dec;
      voice.coef[i] = Math.exp(-1 / (dec * sr));
      voice.phase[i] = this.rng() * TWO_PI;
      voice.inc[i] = TWO_PI * f / sr;
      voice.env[i] = 1;
    }
    if (spec.thump) {
      const f = spec.thump * pitch * (0.97 + 0.06 * this.rng());
      voice.freq[np] = f; voice.amp[np] = 0.9;
      const dec = spec.thumpDecay || spec.decay * 1.5;
      voice.decay[np] = dec; voice.coef[np] = Math.exp(-1 / (dec * sr));
      voice.phase[np] = this.rng() * TWO_PI; voice.inc[np] = TWO_PI * f / sr; voice.env[np] = 1;
      np++;
    }
    voice.nPartials = np;
    voice.noiseAmp = spec.noise * (0.8 + 0.4 * this.rng());
    voice.noiseCoef = Math.exp(-1 / (spec.noiseDecay * sr));
    voice.noiseEnv = spec.swell ? 0 : 1;
    voice.rise = spec.swell || 0;
    voice.life = Math.max(spec.decay || 0, spec.noiseDecay) * 6 + (spec.swell || 0) + 0.05;
    const ang = (voice.pan + 1) * Math.PI / 4;
    voice.gl = Math.cos(ang) * gain;
    voice.gr = Math.sin(ang) * gain;
  }

  _schedule(type, gain, pan, pitch, delay) {
    const t = this.time + delay;
    if (type === 'latch') {
      this._pushPending('click', gain, pan, pitch, t);
      this._pushPending('click', gain, pan, pitch, t + 0.045);
      this._pushPending('thud', gain * 0.8, pan, pitch, t + 0.09);
      return;
    }
    if (type === 'ratchet') {
      for (let i = 0; i < 8; i++) this._pushPending('click', gain * 0.7, pan, pitch, t + i * 0.028);
      return;
    }
    if (type === 'release') {
      this._pushPending('swell', gain, pan, pitch, t);
      this._pushPending('click', gain, pan, pitch, t + 0.08);
      return;
    }
    this._pushPending(type, gain, pan, pitch, t);
  }

  _pushPending(type, gain, pan, pitch, t) {
    if (this.pendingCount >= this.pending.length) return;
    const ev = this.pending[this.pendingCount];
    ev.t = t; ev.type = type; ev.gain = gain; ev.pan = pan; ev.pitch = pitch;
    this.pendingCount++;
  }
}
