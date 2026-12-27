/* LAST EXTRACTION — audio engine.
 * Works on any BaseAudioContext (live AudioContext or OfflineAudioContext).
 * If no AudioContext exists (Node tests) every method is a silent no-op.
 * Recording: when G.audioLog is an array, every play/stop/volume/position
 * change, music change and per-update listener pose is pushed as plain JSON.
 * renderLog(log, duration, t0, sampleRate) replays that log into an
 * OfflineAudioContext stereo mix using the exact same graph + voice builder.
 */

import { synth, SOUNDS } from './synth.js';

const TAU = Math.PI * 2;
const YIELD = () => new Promise((r) => setTimeout(r, 0));

/* ------------------------------------------------------------------ */
/* tiny deterministic RNG (for impulse responses)                      */
/* ------------------------------------------------------------------ */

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
}

/* ------------------------------------------------------------------ */
/* procedural impulse responses                                        */
/* ------------------------------------------------------------------ */

function makeIR(ctx, kind) {
  const sr = ctx.sampleRate;
  const dur = kind === 'street' ? 1.6 : 0.7;
  const n = Math.max(16, Math.floor(dur * sr));
  const buf = ctx.createBuffer(2, n, sr);
  const rng = new Rng(kind === 'street' ? 0x51ed270b : 0x2f6e2b1);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    if (kind === 'street') {
      const taps = [0.009, 0.017, 0.029, 0.043, 0.061, 0.083, 0.11, 0.15, 0.21];
      for (let k = 0; k < taps.length; k++) {
        const i = Math.floor(taps[k] * sr);
        if (i < n) d[i] += (rng.next() * 2 - 1) * 0.7 * Math.exp(-taps[k] * 6);
      }
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const w = rng.next() * 2 - 1;
        lp += 0.3 * (w - lp);
        d[i] += lp * 0.22 * Math.exp(-t * 3.0);
      }
    } else {
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const w = rng.next() * 2 - 1;
        lp += 0.5 * (w - lp);
        d[i] += (w * 0.4 + lp * 0.6) * 0.25 * Math.exp(-t * 6);
      }
    }
    let peak = 0;
    for (let i = 0; i < n; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
    if (peak > 0) { const g = 0.9 / peak; for (let i = 0; i < n; i++) d[i] *= g; }
  }
  return buf;
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function insideLevel(level) {
  if (!level) return false;
  const I = level.interiors;
  if (!I) return false;
  if (typeof I === 'boolean') return I;
  if (typeof I === 'function') { try { return !!I(); } catch (e) { return false; } }
  if (I.inside != null) return !!I.inside;
  if (I.active != null) return !!I.active;
  if (I.current != null) return !!I.current;
  return false;
}

function setPannerPos(p, x, y, z, when) {
  if (p.positionX) {
    p.positionX.setValueAtTime(x, when);
    p.positionY.setValueAtTime(y, when);
    p.positionZ.setValueAtTime(z, when);
  } else if (p.setPosition) {
    p.setPosition(x, y, z);
  }
}

function cameraPose(cam) {
  if (!cam) return null;
  const p = cam.position;
  if (!p) return null;
  const out = { px: p.x, py: p.y, pz: p.z, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0 };
  const e = cam.matrixWorld && cam.matrixWorld.elements;
  if (e && e.length >= 16) {
    out.fx = -e[8]; out.fy = -e[9]; out.fz = -e[10];
    out.ux = e[4]; out.uy = e[5]; out.uz = e[6];
  } else if (cam.getWorldDirection) {
    const v = { x: 0, y: 0, z: 0 };
    cam.getWorldDirection(v);
    out.fx = v.x; out.fy = v.y; out.fz = v.z;
  }
  // normalise
  let l = Math.hypot(out.fx, out.fy, out.fz) || 1;
  out.fx /= l; out.fy /= l; out.fz /= l;
  l = Math.hypot(out.ux, out.uy, out.uz) || 1;
  out.ux /= l; out.uy /= l; out.uz /= l;
  return out;
}

/* ------------------------------------------------------------------ */
/* Voice — one playing sound. Shared by live play and log replay.      */
/* ------------------------------------------------------------------ */

class Voice {
  constructor(sys, ctx, name, opts, when) {
    this.sys = sys;
    this.ctx = ctx;
    this.name = name;
    this.opts = opts || {};
    this.id = opts.id;
    this.when = when;
    this.meta = SOUNDS[name];
    this.vol = opts.vol == null ? 1 : opts.vol;
    this.occ = opts.occ ? 1 : 0;
    this.stopped = false;
    this.lastGain = 0;
    this.dead = false;
    if (!ctx || !this.meta) { this.dead = true; return; }
    const buffer = sys.buffers.get(name);
    if (!buffer) { this.dead = true; return; }
    const g = sys.graphs.get(ctx);
    if (!g) { this.dead = true; return; }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = !!this.meta.loop;
    src.playbackRate.value = opts.rate == null ? 1 : opts.rate;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.4;
    lp.frequency.setValueAtTime(this.occ ? 900 : 18000, when);

    const gain = ctx.createGain();
    const g0 = this.targetGain();
    this.lastGain = g0;
    const fadeIn = opts.fadeIn == null ? 0.008 : opts.fadeIn;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(g0, when + fadeIn);

    let panner = null;
    if (opts.x != null) {
      panner = ctx.createPanner();
      panner.panningModel = sys.pannerModel;
      panner.distanceModel = 'inverse';
      panner.refDistance = this.meta.ref;
      panner.maxDistance = this.meta.max;
      panner.rolloffFactor = 1.0;
      setPannerPos(panner, opts.x, opts.y == null ? 0 : opts.y, opts.z == null ? 0 : opts.z, when);
    }

    src.connect(lp);
    lp.connect(gain);
    const bus = g.buses[this.meta.bus] || g.buses.sfx;
    if (panner) { gain.connect(panner); panner.connect(bus); }
    else gain.connect(bus);

    const verb = this.meta.verb == null ? 0.2 : this.meta.verb;
    if (verb > 0) {
      const send = ctx.createGain();
      send.gain.value = verb;
      gain.connect(send);
      send.connect(g.send);
    }

    src.start(when, opts.offset || 0);
    this.src = src; this.gain = gain; this.lp = lp; this.panner = panner;
  }

  targetGain() {
    return this.vol * (this.occ ? 0.5623 : 1) * (this.meta ? (this.meta.gain == null ? 1 : this.meta.gain) : 1);
  }

  setVol(v, when) {
    this.vol = v;
    if (this.dead || !this.gain) return;
    const t = when == null ? this.ctx.currentTime : when;
    const g = this.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(this.lastGain, t);
    const target = this.targetGain();
    this.lastGain = target;
    g.linearRampToValueAtTime(target, t + 0.03);
    this.log('vol', { id: this.id, v });
  }

  setPos(x, y, z, when) {
    if (this.dead || !this.panner) return;
    const t = when == null ? this.ctx.currentTime : when;
    setPannerPos(this.panner, x, y, z, t);
    this.log('pos', { id: this.id, x, y, z });
  }

  setOcc(v, when) {
    this.occ = v ? 1 : 0;
    if (this.dead || !this.lp) return;
    const t = when == null ? this.ctx.currentTime : when;
    const f = this.lp.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(f.value, t);
    f.linearRampToValueAtTime(this.occ ? 900 : 18000, t + 0.08);
    const g = this.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(this.lastGain, t);
    const target = this.targetGain();
    this.lastGain = target;
    g.linearRampToValueAtTime(target, t + 0.08);
    this.log('occ', { id: this.id, v: this.occ });
  }

  stop(when, fade) {
    if (this.stopped) return;
    this.stopped = true;
    this.log('stop', { id: this.id, fade: fade == null ? 0.06 : fade });
    if (this.dead || !this.src) return;
    const t = when == null ? this.ctx.currentTime : when;
    const f = fade == null ? 0.06 : fade;
    const g = this.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(this.lastGain, t);
    g.linearRampToValueAtTime(0, t + f);
    try { this.src.stop(t + f + 0.01); } catch (e) { /* already stopped */ }
  }

  log(op, data) {
    const sys = this.sys;
    if (!sys.log) return;
    const e = { t: sys.now() };
    e.op = op;
    for (const k in data) e[k] = data[k];
    sys.log.push(e);
  }
}

/* ------------------------------------------------------------------ */
/* AudioSys                                                            */
/* ------------------------------------------------------------------ */

export class AudioSys {
  constructor(G, opts) {
    opts = opts || {};
    this.G = G || {};
    this.ctx = opts.offline || (typeof AudioContext !== 'undefined' ? new AudioContext() : null);
    this.graphs = new Map();
    this.graph = null;
    this.buffers = new Map();
    this.voices = new Map();
    this.musicVoices = [];
    this.ambVoices = new Map();
    this.nextId = 1;
    this.ready = false;
    this.muted = false;
    this.volume = 1;
    this.musicState = 'none';
    this.duckT = 0;
    this.heartbeatT = 0;
    this.breathT = 0;
    this.eventT = 9;
    this.pannerModel = (this.G.quality === 'high') ? 'HRTF' : 'equalpower';
    this.log = (G && Array.isArray(G.audioLog)) ? G.audioLog : null;
    this._pose = null;
    this._roomInside = null;
    // Looped voices that were already written to the log and then stopped
    // while the log was detached (segment warm-up) still need their 'stop'
    // event in the soundtrack. { id, fade } entries, drained by resync().
    this._pendingStops = [];
    // Last ambience volume per key, so ambGain() only writes a 'vol' event
    // when the target actually changes.
    this._ambVol = new Map();
    this._bindEvents();
  }

  /* ---------------- lifecycle ---------------- */

  async init(onProgress) {
    if (this.ready) return;
    if (!this.ctx) { this.ready = true; return; }
    this.graph = this.buildGraph(this.ctx);
    const names = Object.keys(SOUNDS);
    const sr = this.ctx.sampleRate;
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const data = synth(name, sr);
      const b = this.ctx.createBuffer(1, Math.max(1, data.length), sr);
      if (data.length) b.copyToChannel(data, 0);
      this.buffers.set(name, b);
      if (onProgress) onProgress((i + 1) / names.length, name);
      if ((i & 3) === 3) await YIELD();
    }
    this.ready = true;
  }

  resume() {
    if (this.ctx && this.ctx.resume) { try { this.ctx.resume(); } catch (e) { /* ignore */ } }
  }

  buildGraph(ctx) {
    const g = { ctx };
    g.master = ctx.createGain();
    g.master.gain.value = this.muted ? 0 : this.volume;
    g.limiter = ctx.createDynamicsCompressor();
    g.limiter.threshold.value = -3;
    g.limiter.knee.value = 0;
    g.limiter.ratio.value = 20;
    g.limiter.attack.value = 0.002;
    g.limiter.release.value = 0.12;
    g.limiter.connect(g.master);
    g.master.connect(ctx.destination);

    g.buses = {};
    const busGain = { sfx: 0.9, voice: 0.9, amb: 0.55, music: 0.5 };
    g.duck = ctx.createGain();
    g.duck.gain.value = 1;
    g.duck.connect(g.limiter);
    for (const k in busGain) {
      const n = ctx.createGain();
      n.gain.value = busGain[k];
      if (k === 'music' || k === 'amb') n.connect(g.duck);
      else n.connect(g.limiter);
      g.buses[k] = n;
    }

    g.send = ctx.createGain();
    g.send.gain.value = 1;
    g.sendStreet = ctx.createGain();
    g.sendStreet.gain.value = 1;
    g.sendInt = ctx.createGain();
    g.sendInt.gain.value = 0;
    g.send.connect(g.sendStreet);
    g.send.connect(g.sendInt);
    g.convStreet = ctx.createConvolver();
    g.convStreet.buffer = makeIR(ctx, 'street');
    g.convInt = ctx.createConvolver();
    g.convInt.buffer = makeIR(ctx, 'interior');
    g.sendStreet.connect(g.convStreet);
    g.sendInt.connect(g.convInt);
    g.convStreet.connect(g.limiter);
    g.convInt.connect(g.limiter);

    this.graphs.set(ctx, g);
    return g;
  }

  /* ---------------- voice building (shared live + replay) ---------------- */

  voice(ctx, name, opts, when) {
    return new Voice(this, ctx, name, opts, when);
  }

  /* ---------------- public API ---------------- */

  now() { return this.G.time || 0; }

  play(name, o) {
    o = o || {};
    const meta = SOUNDS[name];
    const id = this.nextId++;
    const t = this.now() + (o.delay || 0);
    if (!meta) {
      const h = { stop() { }, setVol() { }, setPos() { } };
      return h;
    }
    // audibility check
    let aud = (o.vol == null ? 1 : o.vol) * (meta.gain == null ? 1 : meta.gain);
    if (o.x != null && this.G.camera && this.G.camera.position) {
      const cp = this.G.camera.position;
      const d = Math.hypot(o.x - cp.x, (o.y || 0) - cp.y, (o.z || 0) - cp.z);
      aud *= meta.ref / (meta.ref + d);
    }
    if (aud < 0.0015) {
      const h = { stop() { }, setVol() { }, setPos() { } };
      return h;
    }
    // voice stealing
    if (this.voices.size >= 40) {
      let quietest = null, qv = Infinity;
      for (const v of this.voices.values()) {
        if (v.meta && v.meta.loop) continue;
        const g = v.vol * (v.meta ? (v.meta.gain == null ? 1 : v.meta.gain) : 1);
        if (g < qv) { qv = g; quietest = v; }
      }
      if (quietest) quietest.stop();
    }
    // occlusion
    let occ = 0;
    if (o.x != null && this.G.physics && this.G.physics.clear && this.G.camera && this.G.camera.position) {
      const cp = this.G.camera.position;
      const dx = o.x - cp.x, dy = (o.y || 0) - cp.y, dz = (o.z || 0) - cp.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 1.5) {
        try { occ = this.G.physics.clear(cp.x, cp.y, cp.z, o.x, o.y || 0, o.z || 0) ? 0 : 1; } catch (e) { occ = 0; }
      }
    }
    const when = this.ctx ? this.ctx.currentTime + (o.delay || 0) + 0.001 : 0;
    let v = null;
    if (this.ctx && this.ready) {
      v = this.voice(this.ctx, name, {
        x: o.x, y: o.y, z: o.z, vol: o.vol, rate: o.rate, loop: o.loop, occ, id,
      }, when);
    }
    const rec = v || { id, name, meta, vol: o.vol == null ? 1 : o.vol, stopped: false, dead: true };
    rec.id = id; rec.name = name; rec.meta = meta;
    rec.vol = o.vol == null ? 1 : o.vol;
    rec.stopped = false;
    // Everything renderLog() needs to rebuild this voice later, even when the
    // 'play' event could not be written (log detached during a warm-up).
    rec.loop = !!o.loop;
    rec.x = o.x == null ? null : o.x;
    rec.y = o.y == null ? null : o.y;
    rec.z = o.z == null ? null : o.z;
    rec.rate = o.rate == null ? 1 : o.rate;
    rec.occ = occ ? 1 : 0;
    rec.logged = false;
    this.voices.set(id, rec);
    if (this.log) {
      this.log.push({
        t, op: 'play', id, name,
        x: o.x == null ? null : o.x,
        y: o.y == null ? null : o.y,
        z: o.z == null ? null : o.z,
        vol: o.vol == null ? 1 : o.vol,
        rate: o.rate == null ? 1 : o.rate,
        loop: !!o.loop, occ,
      });
      rec.logged = true;
    }
    const self = this;
    const handle = {
      id,
      stop() { self.stopVoice(id); },
      setVol(v2) { const vv = self.voices.get(id); if (vv) vv.setVol(v2); },
      setPos(x, y, z) { const vv = self.voices.get(id); if (vv) vv.setPos(x, y, z); },
    };
    // Keep the handle in sync with the record it names: ambGain() probes
    // .stopped/.dead on the handle to notice a stopAll()/reset(), and the
    // record is the only place those flags really live.
    try {
      Object.defineProperties(handle, {
        stopped: {
          configurable: true,
          enumerable: false,
          get() { const r = self.voices.get(id); return !!(r && r.stopped); },
        },
        dead: {
          configurable: true,
          enumerable: false,
          get() { const r = self.voices.get(id); return !!(r && r.dead); },
        },
      });
    } catch (e) { /* non-extensible host object: the getters above are best effort */ }
    return handle;
  }

  stopVoice(id) {
    const v = this.voices.get(id);
    if (!v) return;
    // A logged loop stopped while the log is detached would otherwise be left
    // playing forever in the rendered soundtrack: queue the stop for resync().
    if (!this.log && v.logged && !v.stopped) {
      this._pendingStops.push({ id, fade: 0.06 });
    }
    v.stop();
  }

  /* Re-attach the log after a detached warm-up: every looped voice that is
   * still alive but was never written (or was stopped while detached) gets
   * its event now, at the current time, so renderLog() knows the id. */
  resync() {
    if (!this.log) return;
    const t = this.now();
    for (const v of this.voices.values()) {
      if (!v || !v.loop || v.stopped || v.logged) continue;
      this.log.push({
        t, op: 'play', id: v.id, name: v.name,
        x: v.x == null ? null : v.x,
        y: v.y == null ? null : v.y,
        z: v.z == null ? null : v.z,
        vol: v.vol == null ? 1 : v.vol,
        rate: v.rate == null ? 1 : v.rate,
        loop: true, occ: v.occ || 0,
      });
      v.logged = true;
    }
    if (this._pendingStops.length) {
      for (let i = 0; i < this._pendingStops.length; i++) {
        const s = this._pendingStops[i];
        this.log.push({ t, op: 'stop', id: s.id, fade: s.fade == null ? 0.06 : s.fade });
      }
      this._pendingStops.length = 0;
    }
    if (this._roomInside != null) {
      this.log.push({ t, op: 'room', inside: this._roomInside });
    }
  }

  stopAll() {
    for (const v of this.voices.values()) v.stop();
    this.voices.clear();
    this.ambVoices.clear();
    for (let i = 0; i < this.musicVoices.length; i++) this.musicVoices[i].stop();
    this.musicVoices.length = 0;
    if (this.log) this.log.push({ t: this.now(), op: 'stopall' });
  }

  reset() {
    this.stopAll();
    this.musicState = 'none';
    this._roomInside = null;
    this.duckT = 0;
    this.heartbeatT = 0;
    this.breathT = 0;
    this.eventT = 9;
  }

  setVolume(v) {
    this.volume = v;
    if (this.graph) this.graph.master.gain.value = this.muted ? 0 : v;
    if (this.log) this.log.push({ t: this.now(), op: 'setvol', v });
  }

  setMute(m) {
    this.muted = !!m;
    if (this.graph) this.graph.master.gain.value = this.muted ? 0 : this.volume;
    if (this.log) this.log.push({ t: this.now(), op: 'mute', v: this.muted ? 1 : 0 });
  }

  duck(db, dur) {
    this.duckT = dur == null ? 0.6 : dur;
    if (this.graph && this.ctx) {
      const g = this.graph.duck.gain;
      const t = this.ctx.currentTime;
      const target = Math.pow(10, db / 20);
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(target, t + 0.02);
      g.linearRampToValueAtTime(1, t + this.duckT);
    }
    if (this.log) this.log.push({ t: this.now(), op: 'duck', db, dur: this.duckT });
  }

  music(state) {
    if (state === this.musicState) return;
    this.musicState = state;
    if (this.log) this.log.push({ t: this.now(), op: 'music', state });
    this.scheduleMusic(this.ctx, this.ctx ? this.ctx.currentTime : 0);
  }

  scheduleMusic(ctx, when) {
    for (let i = 0; i < this.musicVoices.length; i++) this.musicVoices[i].stop(when, 1.5);
    this.musicVoices.length = 0;
    if (this.musicState === 'none' || !ctx || !this.ready) return;
    const name = 'music_' + this.musicState;
    if (!SOUNDS[name]) return;
    const v = this.voice(ctx, name, { vol: 1, loop: true, id: 'music', fadeIn: 1.5 }, when + 0.01);
    this.musicVoices.push(v);
  }

  /* ---------------- per-frame ---------------- */

  update(dt) {
    const G = this.G;
    const t = G.time || 0;
    // listener
    const pose = cameraPose(G.camera);
    if (pose) {
      this._pose = pose;
      if (this.ctx && this.ready) this.applyListenerPose(this.ctx, pose, this.ctx.currentTime);
      if (this.log) {
        this.log.push({
          t, op: 'listener',
          px: +pose.px.toFixed(3), py: +pose.py.toFixed(3), pz: +pose.pz.toFixed(3),
          fx: +pose.fx.toFixed(4), fy: +pose.fy.toFixed(4), fz: +pose.fz.toFixed(4),
          ux: +pose.ux.toFixed(4), uy: +pose.uy.toFixed(4), uz: +pose.uz.toFixed(4),
        });
      }
    }
    // duck decay
    if (this.duckT > 0) this.duckT -= dt;
    // ambience
    this.updateAmbience(dt);
    // random distant events
    this.eventT -= dt;
    if (this.eventT <= 0) {
      this.eventT = 9 + (G.rngFx ? G.rngFx.range(0, 13) : 12);
      this.randomEvent();
    }
    // heartbeat + breath
    const hp = G.player ? G.player.hp : 100;
    if (hp < 35 && G.state === 'play') {
      this.heartbeatT -= dt;
      if (this.heartbeatT <= 0) { this.heartbeatT = 0.85; this.play('heartbeat', { vol: 0.5 }); }
      this.breathT -= dt;
      if (this.breathT <= 0) { this.breathT = 2.4; this.play('breath', { vol: 0.45 }); }
    }
    // cleanup
    if (this.ctx) {
      const now = this.ctx.currentTime;
      for (const [id, v] of this.voices) {
        if (v.stopped && v._stopAt == null) v._stopAt = now;
        if (v._stopAt != null && now > v._stopAt + 0.5) this.voices.delete(id);
      }
    }
  }

  updateAmbience(dt) {
    const G = this.G;
    const gfx = G.gfx || {};
    const wet = gfx.wet == null ? 0.5 : gfx.wet;
    const storm = gfx.storm == null ? 0 : gfx.storm;
    const inside = insideLevel(G.level);
    this.ambGain('wind', inside ? 0.12 : 0.22 + 0.15 * storm);
    this.ambGain('rain', inside ? 0.03 : 0.12 + 0.35 * wet + 0.25 * storm);
    this.ambGain('city', inside ? 0.08 : 0.18);
    if (this.graph && this.ctx) {
      const now = this.ctx.currentTime;
      const target = inside ? 0 : 1;
      this.graph.sendStreet.gain.setTargetAtTime(target, now, 0.3);
      this.graph.sendInt.gain.setTargetAtTime(1 - target, now, 0.3);
    }
    if (this.log && this._roomInside !== (inside ? 1 : 0)) {
      this._roomInside = inside ? 1 : 0;
      this.log.push({ t: this.now(), op: 'room', inside: this._roomInside });
    }
  }

  ambGain(name, vol) {
    const key = 'amb_' + name;
    let v = this.ambVoices.get(key);
    if (v) {
      // The handle only carries its id: the authoritative flags live on the
      // voice record. A record that is gone (stopAll()/reset() cleared the
      // map), or that is flagged stopped, means the loop is over for good.
      // With a live ctx a dead record (missing buffer/graph) is over too;
      // without one — pure log mode — records are created with dead: true
      // on purpose and must keep running.
      const rec = this.voices.get(v.id);
      const dead = !!(rec && rec.dead) && !!this.ctx;
      if (!rec || rec.stopped || dead) {
        this.ambVoices.delete(key);
        this._ambVol.delete(key);
        v = null;
      }
    }
    if (!v) {
      if (!this.ready && !this.log) return;
      // play() writes the 'play' event itself, or resync() picks the loop up
      // when the log happens to be detached right now.
      v = this.play(name, { loop: true, vol });
      this.ambVoices.set(key, v);
      this._ambVol.set(key, vol);
      return;
    }
    const last = this._ambVol.has(key) ? this._ambVol.get(key) : (v.vol == null ? 0 : v.vol);
    if (Math.abs(last - vol) > 0.01) {
      this._ambVol.set(key, vol);
      // setVol() already writes the 'vol' event; never duplicate it.
      v.setVol(vol);
    }
  }

  randomEvent() {
    const G = this.G;
    const r = G.rngFx;
    if (!r) return;
    const p = r.next();
    let name;
    if (p < 0.3) name = 'scream_far' + r.int(1, 3);
    else if (p < 0.5) name = 'siren_far';
    else if (p < 0.7) name = 'thunder' + r.int(1, 2);
    else name = 'metal_creak';
    const a = r.range(0, TAU);
    const d = r.range(30, 90);
    const px = (G.player && G.player.pos ? G.player.pos.x : 0) + Math.sin(a) * d;
    const pz = (G.player && G.player.pos ? G.player.pos.z : 0) + Math.cos(a) * d;
    this.play(name, { x: px, y: 3, z: pz, vol: 0.8 });
  }

  applyListenerPose(ctx, pose, when) {
    const l = ctx.listener;
    if (!l) return;
    if (l.positionX) {
      l.positionX.setValueAtTime(pose.px, when);
      l.positionY.setValueAtTime(pose.py, when);
      l.positionZ.setValueAtTime(pose.pz, when);
      l.forwardX.setValueAtTime(pose.fx, when);
      l.forwardY.setValueAtTime(pose.fy, when);
      l.forwardZ.setValueAtTime(pose.fz, when);
      l.upX.setValueAtTime(pose.ux, when);
      l.upY.setValueAtTime(pose.uy, when);
      l.upZ.setValueAtTime(pose.uz, when);
    } else if (l.setPosition) {
      l.setPosition(pose.px, pose.py, pose.pz);
      if (l.setOrientation) l.setOrientation(pose.fx, pose.fy, pose.fz, pose.ux, pose.uy, pose.uz);
    }
  }

  /* ---------------- replay-only helpers ---------------- */

  musicAt(ctx, state, when) {
    this.musicState = state;
    this.scheduleMusic(ctx, when);
  }

  listenerAt(ctx, e, when) {
    this.applyListenerPose(ctx, {
      px: e.px, py: e.py, pz: e.pz,
      fx: e.fx, fy: e.fy, fz: e.fz,
      ux: e.ux, uy: e.uy, uz: e.uz,
    }, when);
  }

  duckAt(ctx, db, dur, when) {
    const g = this.graphs.get(ctx);
    if (!g) return;
    const gain = g.duck.gain;
    const target = Math.pow(10, db / 20);
    gain.setValueAtTime(1, when);
    gain.linearRampToValueAtTime(target, when + 0.02);
    gain.linearRampToValueAtTime(1, when + (dur == null ? 0.6 : dur));
  }

  roomAt(ctx, inside, when) {
    const g = this.graphs.get(ctx);
    if (!g) return;
    const target = inside ? 0 : 1;
    g.sendStreet.gain.setTargetAtTime(target, when, 0.3);
    g.sendInt.gain.setTargetAtTime(1 - target, when, 0.3);
  }

  setVolumeAt(ctx, v, when) {
    const g = this.graphs.get(ctx);
    if (g) g.master.gain.setValueAtTime(this.muted ? 0 : v, when);
  }

  setMuteAt(ctx, v, when) {
    this.muted = !!v;
    const g = this.graphs.get(ctx);
    if (g) g.master.gain.setValueAtTime(this.muted ? 0 : this.volume, when);
  }

  /* ---------------- event hooks ---------------- */

  _bindEvents() {
    const ev = this.G.events;
    if (!ev || !ev.on) return;
    const duck = () => this.duck(-5, 0.6);
    const duckBig = () => this.duck(-5, 0.8);
    try {
      ev.on('explosion', duck);
      ev.on('bossStart', duckBig);
      ev.on('bossPhase', duckBig);
      ev.on('bossRoar', duckBig);
    } catch (e) { /* ignore */ }
  }
}

/* ------------------------------------------------------------------ */
/* offline log replay                                                  */
/* ------------------------------------------------------------------ */

export async function renderLog(log, duration, t0, sampleRate) {
  sampleRate = sampleRate || 48000;
  t0 = t0 || 0;
  const OfflineCtx = (typeof OfflineAudioContext !== 'undefined') ? OfflineAudioContext
    : (typeof webkitOfflineAudioContext !== 'undefined' ? webkitOfflineAudioContext : null);
  if (!OfflineCtx) throw new Error('OfflineAudioContext unavailable');
  const ctx = new OfflineCtx(2, Math.max(1, Math.ceil(duration * sampleRate)), sampleRate);
  const G = {
    quality: 'high', time: 0, camera: null, physics: null, level: null,
    gfx: {}, rngFx: null, player: null, state: 'play', events: null,
  };
  const sys = new AudioSys(G, { offline: ctx });
  await sys.init();
  const evs = log.slice().sort((a, b) => a.t - b.t);
  const voices = new Map();
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const w = e.t - t0;
    if (w < -0.001) continue;
    const when = Math.max(0, w);
    switch (e.op) {
      case 'play': {
        const v = sys.voice(ctx, e.name, {
          x: e.x, y: e.y, z: e.z, vol: e.vol, rate: e.rate, loop: e.loop, occ: e.occ, id: e.id,
        }, when);
        if (v && !v.dead) voices.set(e.id, v);
        break;
      }
      case 'pos': { const v = voices.get(e.id); if (v) v.setPos(e.x, e.y, e.z, when); break; }
      case 'vol': { const v = voices.get(e.id); if (v) v.setVol(e.v, when); break; }
      case 'occ': { const v = voices.get(e.id); if (v) v.setOcc(e.v, when); break; }
      case 'stop': { const v = voices.get(e.id); if (v) v.stop(when, e.fade); break; }
      case 'music': { sys.musicAt(ctx, e.state, when); break; }
      case 'listener': { sys.listenerAt(ctx, e, when); break; }
      case 'duck': { sys.duckAt(ctx, e.db, e.dur, when); break; }
      case 'room': { sys.roomAt(ctx, e.inside, when); break; }
      case 'setvol': { sys.setVolumeAt(ctx, e.v, when); break; }
      case 'mute': { sys.setMuteAt(ctx, e.v, when); break; }
      default: break;
    }
  }
  return await ctx.startRendering();
}

export default AudioSys;
