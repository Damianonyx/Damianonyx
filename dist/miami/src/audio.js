// src/audio.js
// Every sound in Miami Velocity is synthesised with the Web Audio API.
// No samples, no external assets. The AudioContext is created lazily on the
// first user gesture (unlock()) and every method is defensive: nothing here
// ever throws, even if Web Audio is unavailable.

const TAU = Math.PI * 2;
const RPM_LOOPS = [1200, 3000, 5000, 7200, 8500];
const BPM = 118;
const SPB = 60 / BPM;          // seconds per beat
const STEP = SPB / 4;          // sixteenth note
const TOTAL_STEPS = 128;       // 8 bars

const CHORDS = [
  { notes: [57, 60, 64, 67, 71], bass: 33 }, // Am9  (A C E G B)
  { notes: [53, 57, 60, 64],     bass: 29 }, // Fmaj7 (F A C E)
  { notes: [48, 52, 55, 59],     bass: 36 }, // Cmaj7 (C E G B)
  { notes: [43, 47, 50, 52],     bass: 31 }, // G6   (G B D E)
];

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function midi2freq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.comp = null;
    this.musicBus = null;
    this.padGain = null;
    this.sfxBus = null;
    this.engineBus = null;
    this.oppBus = null;
    this.ambBus = null;

    this.muted = false;
    this.musicOn = true;
    this.ready = false;

    this.noiseBuf = null;

    // player engine
    this.engineSources = [];
    this.engineGains = [];
    this.engineFilter = null;
    this.engineGain = null;
    this.engineNoiseGain = null;
    this.turboOsc = null;
    this.turboGain = null;
    this.nitroGain = null;
    this.nitroLowGain = null;

    // opponents
    this.oppSources = [];
    this.oppGains = [];
    this.oppPans = [];

    // tyres / wind
    this.skidGain = null;
    this.windGain = null;
    this.windFilter = null;

    // ambience
    this.oceanGain = null;
    this.oceanFilter = null;
    this.crowdGain = null;

    // state
    this.prevThrottle = 0;
    this.prevCamPos = null;
    this._lastCrackle = 0;
    this._seagullTimer = 1.5;
    this._tickSec = -1;

    // music scheduler
    this.musicStep = 0;
    this.musicNextTime = 0;
    this.musicTimer = null;
  }

  // ---------------------------------------------------------------- unlock
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;

      // master -> limiter -> destination
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      this.comp = ctx.createDynamicsCompressor();
      this.comp.threshold.value = -8;
      this.comp.knee.value = 12;
      this.comp.ratio.value = 12;
      this.comp.attack.value = 0.004;
      this.comp.release.value = 0.22;
      this.master.connect(this.comp);
      this.comp.connect(ctx.destination);

      // buses
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = this.musicOn ? 0.2 : 0;
      this.musicBus.connect(this.master);

      this.padGain = ctx.createGain();
      this.padGain.gain.value = 1;
      this.padGain.connect(this.musicBus);

      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.9;
      this.sfxBus.connect(this.master);

      this.engineBus = ctx.createGain();
      this.engineBus.gain.value = 1;
      this.engineBus.connect(this.master);

      this.oppBus = ctx.createGain();
      this.oppBus.gain.value = 0.55;
      this.oppBus.connect(this.master);

      this.ambBus = ctx.createGain();
      this.ambBus.gain.value = 0.6;
      this.ambBus.connect(this.master);

      this.noiseBuf = this._makeNoise(2.0);

      this._buildEngine();
      this._buildOpponents();
      this._buildSkidWind();
      this._buildAmbience();

      this.ready = true;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      if (this.musicOn) this._startScheduler();
    } catch (e) { /* never throw */ }
  }

  // ------------------------------------------------------------- utilities
  _makeNoise(seconds) {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const n = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const white = Math.random() * 2 - 1;
      last = 0.96 * last + 0.04 * white; // slight pink tilt
      d[i] = white * 0.7 + last * 0.3;
    }
    return buf;
  }

  _makeEngineLoop(rpm) {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const N = Math.floor(sr * 1.0);
    const buf = ctx.createBuffer(1, N, sr);
    const d = buf.getChannelData(0);

    const rev = rpm / 60;
    const firing = rev * 5;      // 5 firings per revolution
    const f0 = rev * 0.5;        // rpm/120 : the "order" base
    const emph = [2.5 * f0, 5 * f0, 7.5 * f0, 10 * f0];

    const harm = [];
    for (let k = 1; k <= 20; k++) harm.push(Math.pow(1 / k, 1.15));

    for (let i = 0; i < N; i++) {
      const t = i / sr;
      let s = 0;
      for (let k = 1; k <= 16; k++) {
        s += harm[k - 1] * Math.sin(TAU * firing * k * t + k * 0.73);
      }
      for (let e = 0; e < emph.length; e++) {
        s += 0.55 * Math.sin(TAU * emph[e] * t + e * 1.31);
      }
      // per-cycle jitter (a V10 lope, not a perfect drone)
      const jit = Math.sin(TAU * firing * 0.5 * t) * 0.03;
      s *= 1 + jit;
      // soft clip
      d[i] = Math.tanh(s * 1.35) * 0.5;
    }

    // bake a short crossfade so the loop is seamless
    const F = Math.floor(sr * 0.02);
    for (let i = 0; i < F; i++) {
      const t = i / F;
      const a = d[N - F + i];
      const b = d[i];
      d[N - F + i] = a * (1 - t) + b * t;
    }
    // normalise
    let peak = 0;
    for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) {
      const g = 0.9 / peak;
      for (let i = 0; i < N; i++) d[i] *= g;
    }
    return buf;
  }

  // ---------------------------------------------------------- engine build
  _buildEngine() {
    const ctx = this.ctx;

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 1200;
    this.engineFilter.Q.value = 0.7;

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.engineBus);

    for (let i = 0; i < RPM_LOOPS.length; i++) {
      const buf = this._makeEngineLoop(RPM_LOOPS[i]);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = 1;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(g);
      g.connect(this.engineFilter);
      src.start();
      this.engineSources.push(src);
      this.engineGains.push(g);
    }

    // intake / exhaust noise layer
    const nsrc = ctx.createBufferSource();
    nsrc.buffer = this.noiseBuf;
    nsrc.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.9;
    this.engineNoiseGain = ctx.createGain();
    this.engineNoiseGain.gain.value = 0;
    nsrc.connect(bp);
    bp.connect(this.engineNoiseGain);
    this.engineNoiseGain.connect(this.engineFilter);
    nsrc.start();

    // turbo whistle
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 2400;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain);
    this.turboGain.connect(this.engineBus);
    this.turboOsc.start();

    // nitro roar: filtered noise + low boom
    const nsrc2 = ctx.createBufferSource();
    nsrc2.buffer = this.noiseBuf;
    nsrc2.loop = true;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 1400;
    nf.Q.value = 0.6;
    this.nitroGain = ctx.createGain();
    this.nitroGain.gain.value = 0;
    nsrc2.connect(nf);
    nf.connect(this.nitroGain);
    this.nitroGain.connect(this.engineBus);
    nsrc2.start();

    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.value = 55;
    this.nitroLowGain = ctx.createGain();
    this.nitroLowGain.gain.value = 0;
    boom.connect(this.nitroLowGain);
    this.nitroLowGain.connect(this.engineBus);
    boom.start();
  }

  _buildOpponents() {
    const ctx = this.ctx;
    const buf = this._makeEngineLoop(4200);
    for (let i = 0; i < 4; i++) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const g = ctx.createGain();
      g.gain.value = 0;
      let pan;
      if (ctx.createStereoPanner) {
        pan = ctx.createStereoPanner();
      } else {
        pan = ctx.createGain();
      }
      src.connect(g);
      g.connect(pan);
      pan.connect(this.oppBus);
      src.start();
      this.oppSources.push(src);
      this.oppGains.push(g);
      this.oppPans.push(pan);
    }
  }

  _buildSkidWind() {
    const ctx = this.ctx;

    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    this.skidGain.connect(this.sfxBus);

    // two detuned band-passed resonances around 900-1500 Hz
    const nsrc = ctx.createBufferSource();
    nsrc.buffer = this.noiseBuf;
    nsrc.loop = true;
    const bp1 = ctx.createBiquadFilter();
    bp1.type = 'bandpass'; bp1.frequency.value = 1050; bp1.Q.value = 9;
    const g1 = ctx.createGain(); g1.gain.value = 0.6;
    nsrc.connect(bp1); bp1.connect(g1); g1.connect(this.skidGain);
    nsrc.start();

    const saw1 = ctx.createOscillator(); saw1.type = 'sawtooth'; saw1.frequency.value = 940;
    const bp2 = ctx.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 1180; bp2.Q.value = 12;
    const g2 = ctx.createGain(); g2.gain.value = 0.25;
    saw1.connect(bp2); bp2.connect(g2); g2.connect(this.skidGain); saw1.start();

    const saw2 = ctx.createOscillator(); saw2.type = 'sawtooth'; saw2.frequency.value = 1075;
    const bp3 = ctx.createBiquadFilter(); bp3.type = 'bandpass'; bp3.frequency.value = 1420; bp3.Q.value = 11;
    const g3 = ctx.createGain(); g3.gain.value = 0.2;
    saw2.connect(bp3); bp3.connect(g3); g3.connect(this.skidGain); saw2.start();

    // wind
    const wsrc = ctx.createBufferSource();
    wsrc.buffer = this.noiseBuf;
    wsrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 400;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wsrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.sfxBus);
    wsrc.start();
  }

  _buildAmbience() {
    const ctx = this.ctx;

    // ocean waves: slow filtered noise
    const osrc = ctx.createBufferSource();
    osrc.buffer = this.noiseBuf;
    osrc.loop = true;
    this.oceanFilter = ctx.createBiquadFilter();
    this.oceanFilter.type = 'lowpass';
    this.oceanFilter.frequency.value = 500;
    this.oceanGain = ctx.createGain();
    this.oceanGain.gain.value = 0;
    osrc.connect(this.oceanFilter);
    this.oceanFilter.connect(this.oceanGain);
    this.oceanGain.connect(this.ambBus);
    osrc.start();

    // crowd
    const csrc = ctx.createBufferSource();
    csrc.buffer = this.noiseBuf;
    csrc.loop = true;
    const cbp = ctx.createBiquadFilter();
    cbp.type = 'bandpass'; cbp.frequency.value = 950; cbp.Q.value = 0.6;
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0;
    csrc.connect(cbp); cbp.connect(this.crowdGain); this.crowdGain.connect(this.ambBus);
    csrc.start();
  }

  // --------------------------------------------------------------- update
  update(dt, race, camera, active) {
    if (!this.ctx || !this.ready) return;
    const t = this.ctx.currentTime;
    const act = active ? 1 : 0;
    const p = (race && race.player) || {};

    const rpm = clamp(p.rpm || 0, 0, 9000);
    const thr = clamp(p.throttle || 0, 0, 1);
    const speed = Math.abs(p.speed || 0);
    const boost = p.boosting ? 1 : 0;

    // crossfade the five engine loops
    let sum = 0;
    const w = [0, 0, 0, 0, 0];
    for (let i = 0; i < RPM_LOOPS.length; i++) {
      const d = Math.abs(rpm - RPM_LOOPS[i]);
      w[i] = Math.max(0, 1 - d / 2200);
      sum += w[i];
    }
    if (sum <= 0.0001) { w[0] = 1; sum = 1; }
    for (let i = 0; i < RPM_LOOPS.length; i++) {
      this.engineGains[i].gain.setTargetAtTime((w[i] / sum) * 0.5 * act, t, 0.05);
      this.engineSources[i].playbackRate.setTargetAtTime(clamp(rpm / RPM_LOOPS[i], 0.2, 4), t, 0.05);
    }

    const lp = 700 + thr * 3500 + (rpm / 9000) * 1500;
    this.engineFilter.frequency.setTargetAtTime(lp, t, 0.08);
    this.engineGain.gain.setTargetAtTime(act * (0.22 + thr * 0.5), t, 0.08);
    this.engineNoiseGain.gain.setTargetAtTime(act * (0.02 + thr * 0.08), t, 0.1);

    this.turboGain.gain.setTargetAtTime(act * boost * 0.06 * (rpm / 9000), t, 0.1);
    this.turboOsc.frequency.setTargetAtTime(1800 + rpm * 0.25, t, 0.1);
    this.nitroGain.gain.setTargetAtTime(act * boost * 0.25, t, 0.08);
    this.nitroLowGain.gain.setTargetAtTime(act * boost * 0.2, t, 0.1);

    // exhaust crackle on lift-off
    if (this.prevThrottle > 0.35 && thr < 0.12 && rpm > 3500 && t - this._lastCrackle > 0.08) {
      this._crackle();
      this._lastCrackle = t;
    }
    this.prevThrottle = thr;

    this._updateOpponents(race, camera, act, dt, t);

    const skid = clamp(p.skid || 0, 0, 1);
    this.skidGain.gain.setTargetAtTime(act * skid * 0.35, t, 0.05);

    const wind = clamp(speed / 70, 0, 1);
    this.windGain.gain.setTargetAtTime(act * wind * wind * 0.25, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(300 + wind * 1800, t, 0.2);

    this._updateAmbience(race, act, dt, t);

    // time-low ticking
    const tl = race && race.timeLeft;
    if (typeof tl === 'number' && isFinite(tl) && tl > 0 && tl < 10) {
      const sec = Math.ceil(tl);
      if (sec !== this._tickSec) {
        this._tickSec = sec;
        this._tone(1400, 0.03, 0.08, 'square');
      }
    }
  }

  _updateOpponents(race, camera, act, dt, t) {
    const camPos = camera ? camera.position : null;
    let camVel = null;
    if (camPos) {
      if (this.prevCamPos) {
        const inv = 1 / Math.max(dt, 1e-3);
        camVel = { x: (camPos.x - this.prevCamPos.x) * inv, z: (camPos.z - this.prevCamPos.z) * inv };
      }
      this.prevCamPos = { x: camPos.x, z: camPos.z };
    }
    let right = { x: 1, z: 0 };
    if (camera && camera.matrixWorld) {
      const e = camera.matrixWorld.elements;
      right = { x: e[0], z: e[2] };
    }
    const opps = (race && race.opponents) || [];
    for (let i = 0; i < 4; i++) {
      const g = this.oppGains[i];
      const src = this.oppSources[i];
      const pan = this.oppPans[i];
      const o = opps[i];
      if (!o || !camPos) { g.gain.setTargetAtTime(0, t, 0.1); continue; }
      const dx = o.x - camPos.x;
      const dz = o.z - camPos.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      const att = clamp(1 - dist / 130, 0, 1);
      g.gain.setTargetAtTime(att * att * 0.25 * act, t, 0.08);
      if (pan.pan) {
        const dot = (dx * right.x + dz * right.z) / dist;
        pan.pan.setTargetAtTime(clamp(dot, -1, 1) * 0.8, t, 0.08);
      }
      let rate = clamp((o.rpm || 3000) / 4200, 0.3, 3);
      if (camVel) {
        const ovx = (o.speed || 0) * Math.sin(o.h || 0);
        const ovz = (o.speed || 0) * Math.cos(o.h || 0);
        const rel = ((ovx - camVel.x) * dx + (ovz - camVel.z) * dz) / dist;
        rate *= clamp(1 + rel / 343, 0.7, 1.4);
      }
      src.playbackRate.setTargetAtTime(rate, t, 0.08);
    }
  }

  _updateAmbience(race, act, dt, t) {
    const p = (race && race.player) || {};
    const s = p.s || 0;
    const swell = 0.5 + 0.5 * Math.sin(t * 0.4);
    this.oceanGain.gain.setTargetAtTime(act * (0.05 + 0.05 * swell), t, 0.3);
    this.oceanFilter.frequency.setTargetAtTime(400 + 200 * swell, t, 0.3);

    this._seagullTimer -= dt;
    if (this._seagullTimer <= 0) {
      this._seagullTimer = 2 + Math.random() * 4;
      if (s < 820 && act) this._seagull();
    }

    const nearStart = s < 70 || s > 2260;
    this.crowdGain.gain.setTargetAtTime(act * (nearStart ? 0.12 : 0), t, 0.4);
  }

  // ------------------------------------------------------------ one-shots
  _tone(freq, dur, vol, type) {
    if (!this.ctx || !this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfxBus);
    o.start(t); o.stop(t + dur + 0.02);
  }

  _noiseBurst(dur, vol, ftype, freq, q) {
    if (!this.ctx || !this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = ftype || 'bandpass';
    f.frequency.value = freq || 1000;
    f.Q.value = q || 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.sfxBus);
    src.start(t); src.stop(t + dur + 0.02);
  }

  _crackle() {
    if (!this.ctx || !this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const at = t + i * 0.03 + Math.random() * 0.02;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 700 + Math.random() * 1800;
      bp.Q.value = 2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.18, at + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
      src.connect(bp); bp.connect(g); g.connect(this.sfxBus);
      src.start(at); src.stop(at + 0.07);
    }
  }

  _thump(freq, vol, dur) {
    if (!this.ctx || !this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.5, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfxBus);
    o.start(t); o.stop(t + dur + 0.02);
  }

  _metallic(force) {
    if (!this.ctx || !this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const freqs = [1200, 1730, 2310, 3140];
    for (let i = 0; i < freqs.length; i++) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freqs[i] * (0.9 + Math.random() * 0.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(force * 0.12, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25 + i * 0.05);
      o.connect(g); g.connect(this.sfxBus);
      o.start(t); o.stop(t + 0.4);
    }
    this._noiseBurst(0.18, force * 0.3, 'bandpass', 2500, 0.8);
  }

  _seagull() {
    if (!this.ctx || !this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const at = t + i * 0.18;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(1800, at);
      o.frequency.linearRampToValueAtTime(2500, at + 0.08);
      o.frequency.linearRampToValueAtTime(1500, at + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.05, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
      o.connect(g); g.connect(this.ambBus);
      o.start(at); o.stop(at + 0.2);
    }
  }

  _crowdCheer() {
    if (!this.ctx || !this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.3, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    src.connect(bp); bp.connect(g); g.connect(this.ambBus);
    src.start(t); src.stop(t + 1.7);
  }

  // --------------------------------------------------------------- events
  event(e) {
    if (!this.ctx || !this.ready) return;
    if (!e || !e.type) return;
    switch (e.type) {
      case 'count':
        this._tone(330, 0.14, 0.25, 'square');
        break;
      case 'go':
        this._tone(880, 0.35, 0.3, 'square');
        this._tone(1320, 0.35, 0.15, 'square');
        break;
      case 'checkpoint':
        this._tone(660, 0.12, 0.2, 'triangle');
        this._tone(990, 0.18, 0.2, 'triangle');
        break;
      case 'lap':
        [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this._tone(f, 0.16, 0.2, 'triangle'), i * 70));
        break;
      case 'finallap':
        [659, 784, 988, 1318].forEach((f, i) => setTimeout(() => this._tone(f, 0.18, 0.22, 'sawtooth'), i * 80));
        break;
      case 'position':
        this._tone(520, 0.08, 0.14, 'triangle');
        break;
      case 'overtake': {
        if (!this.ctx) break;
        const ctx = this.ctx, t = ctx.currentTime;
        const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.5;
        bp.frequency.setValueAtTime(400, t);
        bp.frequency.exponentialRampToValueAtTime(3200, t + 0.3);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
        src.connect(bp); bp.connect(g); g.connect(this.sfxBus);
        src.start(t); src.stop(t + 0.35);
        break;
      }
      case 'hit': {
        const force = clamp(e.force || 0.5, 0.1, 1);
        if (e.kind === 'cone') {
          this._thump(180, 0.25 * force, 0.1);
          this._noiseBurst(0.06, 0.15 * force, 'bandpass', 900, 2);
        } else {
          this._noiseBurst(0.22, 0.35 * force, 'lowpass', 700, 0.7);
          this._metallic(force);
          this._thump(70, 0.4 * force, 0.2);
        }
        break;
      }
      case 'shift': {
        if (!this.ctx) break;
        const t = this.ctx.currentTime;
        const g = this.engineGain.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(g.value, t);
        g.linearRampToValueAtTime(g.value * 0.25, t + 0.03);
        g.linearRampToValueAtTime(0.5, t + 0.16);
        this._thump(70, 0.35, 0.14);
        this._noiseBurst(0.08, 0.12, 'bandpass', 500, 1);
        break;
      }
      case 'finish':
        this._crowdCheer();
        [523, 659, 784, 1046, 1318].forEach((f, i) => setTimeout(() => this._tone(f, 0.3, 0.22, 'sawtooth'), i * 110));
        break;
      case 'timeup':
        this._tone(180, 0.6, 0.3, 'sawtooth');
        break;
      case 'boost':
        this._thump(60, 0.4, 0.4);
        this._noiseBurst(0.4, 0.2, 'bandpass', 1200, 0.6);
        break;
    }
  }

  // ---------------------------------------------------------------- music
  _startScheduler() {
    if (this.musicTimer || !this.ctx) return;
    this.musicNextTime = this.ctx.currentTime + 0.1;
    this.musicStep = 0;
    this.musicTimer = setInterval(() => this._scheduleMusic(), 40);
  }

  _stopScheduler() {
    if (this.musicTimer) { clearInterval(this.musicTimer); this.musicTimer = null; }
  }

  _scheduleMusic() {
    if (!this.ctx || !this.musicOn || this.ctx.state !== 'running') return;
    const horizon = this.ctx.currentTime + 0.2;
    let guard = 0;
    while (this.musicNextTime < horizon && guard++ < 64) {
      this._scheduleStep(this.musicStep, this.musicNextTime);
      this.musicNextTime += STEP;
      this.musicStep = (this.musicStep + 1) % TOTAL_STEPS;
    }
  }

  _scheduleStep(step, time) {
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chordIdx = Math.floor(bar / 2) % 4;
    const chord = CHORDS[chordIdx];

    if (s % 4 === 0) { this._kick(time); this._duck(time); }
    if (s === 4 || s === 12) this._clap(time);
    if (s % 4 === 2) this._hat(time, false);
    if (s % 2 === 0) {
      const oct = (s % 4 === 0) ? 0 : 12;
      this._bass(time, midi2freq(chord.bass + oct), STEP * 1.8);
    }
    if (s === 0 && bar % 2 === 0) {
      this._chord(time, chord.notes.map(midi2freq), SPB * 8);
    }
    if (s % 2 === 0) {
      const n = chord.notes[(s / 2) % chord.notes.length] + 12;
      this._pluck(time, midi2freq(n));
    }
    if (bar >= 4) {
      const motif = [0, 2, 4, 2, 0, 3, 4, 3];
      if (s % 2 === 0) {
        const n = chord.notes[motif[s % 8] % chord.notes.length] + 12;
        this._lead(time, midi2freq(n), STEP * 1.6);
      }
    }
  }

  _duck(time) {
    const g = this.padGain.gain;
    g.cancelScheduledValues(time);
    g.setValueAtTime(g.value, time);
    g.linearRampToValueAtTime(0.3, time + 0.012);
    g.linearRampToValueAtTime(1.0, time + 0.24);
  }

  _kick(time) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(160, time);
    o.frequency.exponentialRampToValueAtTime(45, time + 0.12);
    g.gain.setValueAtTime(0.9, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.28);
    o.connect(g); g.connect(this.musicBus);
    o.start(time); o.stop(time + 0.3);
  }

  _clap(time) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1600; bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.32, time + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    src.connect(bp); bp.connect(g); g.connect(this.musicBus);
    src.start(time); src.stop(time + 0.16);
  }

  _hat(time, open) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7500;
    const g = ctx.createGain();
    const dur = open ? 0.16 : 0.04;
    g.gain.setValueAtTime(open ? 0.12 : 0.1, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(hp); hp.connect(g); g.connect(this.musicBus);
    src.start(time); src.stop(time + dur + 0.02);
  }

  _bass(time, freq, dur) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 1;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.28, time + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    for (let i = 0; i < 2; i++) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = i === 0 ? -6 : 6;
      o.connect(f);
      o.start(time); o.stop(time + dur + 0.02);
    }
    f.connect(g); g.connect(this.musicBus);
  }

  _chord(time, freqs, dur) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400; f.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.16, time + 0.04);
    g.gain.setValueAtTime(0.16, time + dur - 0.1);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    f.connect(g); g.connect(this.padGain);
    for (let i = 0; i < freqs.length; i++) {
      for (let d = 0; d < 2; d++) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = freqs[i];
        o.detune.value = d === 0 ? -7 : 7;
        o.connect(f);
        o.start(time); o.stop(time + dur + 0.05);
      }
    }
  }

  _pluck(time, freq) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = freq;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.12, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
    o.connect(f); f.connect(g); g.connect(this.musicBus);
    o.start(time); o.stop(time + 0.14);
  }

  _lead(time, freq, dur) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = freq;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1800; f.Q.value = 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.1, time + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    o.connect(f); f.connect(g); g.connect(this.padGain);
    o.start(time); o.stop(time + dur + 0.02);
  }

  // ----------------------------------------------------------- public api
  startMusic() {
    this.musicOn = true;
    if (this.ctx) {
      this.musicBus.gain.setTargetAtTime(0.2, this.ctx.currentTime, 0.2);
      this._startScheduler();
    }
  }

  stopMusic() {
    this.musicOn = false;
    if (this.ctx) this.musicBus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
    this._stopScheduler();
  }

  setMusic(b) { if (b) this.startMusic(); else this.stopMusic(); }

  setMuted(b) {
    this.muted = !!b;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.05);
    }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }
}
