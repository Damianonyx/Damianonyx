// audio.js — live playback of the procedural M4 engine synth (synth.js).
//
// The DSP lives in synth.js and normally runs on the audio worklet thread through
// synth-worklet.js (processor name 'm4-synth'). This module owns the AudioContext,
// the master gain, the message plumbing and the browser fallbacks, and exposes:
//
//   const audio = createAudio();
//   audio.enable();                  // call from a user gesture
//   audio.update(S, view);           // once per frame
//   audio.hit('clunk', { pan: 0 });  // on demand
//   audio.tick();                    // once per frame, keeps a suspended context alive
//   audio.disable();
//
// The only wall-clock reads are the real-time rate limits on the message pipe and the
// master-gain fades; simulation time never enters this module.

import { M4Synth } from './synth.js';

/* ------------------------------------------------------------------ sounds */

// Component id -> one-shot sound family, used when a part is seated or clicked.
export const SOUND_OF = {
  'floor': 'clunk',
  'crankshaft': 'clunk',
  'engine-block': 'clunk',
  'pistons': 'clack',
  'sump': 'clack',
  'cylinder-head': 'clunk',
  'valvetrain': 'click',
  'cam-cover': 'clack',
  'turbochargers': 'clunk',
  'intake': 'clack',
  'accessories': 'click',
  'torque-converter': 'clunk',
  'gear-train': 'click',
  'gearbox-casing': 'clunk',
  'mechatronics': 'click',
  'rear-subframe': 'clunk',
  'differential': 'clunk',
  'half-shafts': 'clack',
  'propshaft': 'clack',
  'steering-rack': 'clack',
  'front-subframe': 'clunk',
  'front-links': 'click',
  'front-struts': 'clack',
  'rear-springs': 'clack',
  'rear-links': 'click',
  'exhaust': 'clunk',
  'cooling': 'clack',
  'front-discs': 'clack',
  'rear-discs': 'clack',
  'calipers': 'click',
  'console': 'thud',
  'dashboard': 'thud',
  'rear-bench': 'thud',
  'steering-wheel': 'click',
  'seats': 'latch',
  'safety-cell': 'clunk',
  'body-sides': 'clunk',
  'rear-window': 'glass',
  'windscreen': 'glass',
  'roof': 'clack',
  'sills': 'click',
  'doors': 'latch',
  'front-wings': 'clack',
  'bootlid': 'latch',
  'bonnet': 'latch',
  'tail-lights': 'click',
  'headlights': 'click',
  'rear-bumper': 'clack',
  'front-bumper': 'clack',
  'grille': 'click',
  'front-wheels': 'ratchet',
  'rear-wheels': 'ratchet',
};

/* ----------------------------------------------------------------- panning */

// Stereo pan for a part from its car coordinates: +Z is the car's right, +X is
// forward. The lateral offset dominates, with a small fore/aft term so the nose
// and tail do not collapse into the centre. Clamped to +-0.7 to keep the middle
// of the image clear for the engine itself.
export function panOf(offsetZ, x) {
  const lateral = clamp(num(offsetZ) / 0.9, -1, 1);          // body half width ~0.94 m
  const longitudinal = clamp((num(x) - 0.2) / 2.0, -1, 1);   // nose +2.29, tail -2.50
  return clamp(0.8 * lateral + 0.2 * longitudinal, -0.7, 0.7);
}

/* ----------------------------------------------------------------- helpers */

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }
function noop() {}
function clock() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
function hidden() { return typeof document !== 'undefined' && document.hidden === true; }

/* -------------------------------------------------------------- constants */

const FADE_TIME = 0.25;       // s, master gain fade in and out
const PARAM_PERIOD = 16;      // ms, minimum gap between parameter posts
const HIT_MAX = 14;           // one-shots allowed ...
const HIT_PERIOD = 100;       // ... inside this window (ms)
const FALLBACK_BUFFER = 2048; // ScriptProcessorNode buffer size
const RESUME_PERIOD = 250;    // ms, retry period for a blocked resume

/* ------------------------------------------------------------------ state */

function newState() {
  return {
    ctx: null, master: null, node: null, synth: null,
    ready: false, worklet: false, enabled: false, initPromise: null,
    lastPost: -1e9, lastShift: null, lastResume: -1e9,
    hitTimes: [], suspendTimer: 0, suspendAt: 0,
    scratchL: new Float32Array(FALLBACK_BUFFER),
    scratchR: new Float32Array(FALLBACK_BUFFER),
  };
}

// One visibility listener for every instance created by this module.
const instances = new Set();
let visibilityBound = false;

function bindVisibility() {
  if (visibilityBound || typeof document === 'undefined' || !document.addEventListener) return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    for (const st of instances) onVisibility(st);
  });
}

function onVisibility(st) {
  const ctx = st.ctx;
  if (!ctx) return;
  if (hidden()) {
    if (ctx.state === 'running') ctx.suspend().catch(noop);
  } else if (st.enabled && ctx.state === 'suspended') {
    ctx.resume().catch(noop);
  }
}

/* ------------------------------------------------------------- public API */

export function createAudio() {
  const st = newState();
  instances.add(st);
  bindVisibility();

  return {
    get enabled() { return st.enabled; },
    enable() { return enable(st); },
    disable() { disable(st); },
    update(S, view) { update(st, S, view); },
    hit(type, opts) { hit(st, type, opts); },
    tick() { tick(st); },
  };
}

async function enable(st) {
  if (!st.ready) {
    if (!st.initPromise) st.initPromise = init(st).catch(() => false);
    const ok = await st.initPromise;
    if (!ok || !st.ctx) { st.enabled = false; return; }
  }
  const first = !st.enabled;
  st.enabled = true;
  st.suspendAt = 0;
  if (st.suspendTimer) { clearTimeout(st.suspendTimer); st.suspendTimer = 0; }
  if (first) fade(st, 1, FADE_TIME);
  const ctx = st.ctx;
  if (!hidden() && ctx.state === 'suspended') {
    st.lastResume = clock();
    try { await ctx.resume(); } catch (err) { /* tick() retries */ }
  }
}

function disable(st) {
  st.enabled = false;
  st.lastShift = null;                 // do not fire a stale shift on the next enable
  if (!st.ctx) return;
  fade(st, 0, FADE_TIME);
  if (st.suspendTimer) clearTimeout(st.suspendTimer);
  st.suspendAt = clock() + (FADE_TIME + 0.1) * 1000;
  st.suspendTimer = setTimeout(() => {
    st.suspendTimer = 0;
    if (!st.enabled) suspendNow(st);
  }, (FADE_TIME + 0.1) * 1000);
}

function update(st, S, view) {
  if (!S) return;
  // A gear shift is an event, not a parameter: fire it as soon as it is seen.
  if (S.shiftCount !== undefined && S.shiftCount !== null) {
    if (st.lastShift === null) {
      st.lastShift = S.shiftCount;
    } else if (S.shiftCount !== st.lastShift) {
      st.lastShift = S.shiftCount;
      if (st.enabled) post(st, { hit: ['shift', {}] });
    }
  }
  if (!st.enabled) return;
  const now = clock();
  if (now - st.lastPost < PARAM_PERIOD) return;
  st.lastPost = now;
  post(st, { set: params(S, view) });
}

function hit(st, type, opts) {
  if (!st.enabled || !type) return;
  const now = clock();
  const times = st.hitTimes;
  while (times.length && now - times[0] >= HIT_PERIOD) times.shift();
  if (times.length >= HIT_MAX) return;
  times.push(now);
  post(st, { hit: [type, opts || {}] });
}

function tick(st) {
  const ctx = st.ctx;
  if (!ctx) return;
  const now = clock();
  if (st.enabled) {
    if (hidden()) {
      if (ctx.state === 'running') ctx.suspend().catch(noop);
    } else if (ctx.state === 'suspended' && now - st.lastResume >= RESUME_PERIOD) {
      st.lastResume = now;
      ctx.resume().catch(noop);
    }
  } else if (st.suspendAt && now >= st.suspendAt) {
    // setTimeout can be throttled in a background tab; finish the fade-out here too.
    suspendNow(st);
  }
}

/* --------------------------------------------------------------- internal */

async function init(st) {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return false;

  let ctx;
  try {
    ctx = new AC({ latencyHint: 'interactive' });
  } catch (err) {
    try { ctx = new AC(); } catch (err2) { return false; }
  }
  st.ctx = ctx;

  const master = ctx.createGain();
  master.gain.value = 0;               // faded in by enable()
  master.connect(ctx.destination);
  st.master = master;

  // Preferred path: the synth runs on the worklet thread.
  if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function') {
    try {
      const url = new URL('./synth-worklet.js', import.meta.url).href;
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, 'm4-synth', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      node.onprocessorerror = () => console.error('The engine sound stopped after an error in the audio thread.');
      node.connect(master);
      st.node = node;
      st.worklet = true;
      st.ready = true;
      return true;
    } catch (err) {
      // No worklet support, or the module failed to load: use the fallback below.
      st.worklet = false;
    }
  }

  return initFallback(st, ctx);
}

// Main-thread fallback for browsers without AudioWorklet: the same M4Synth is
// driven from a ScriptProcessorNode.
function initFallback(st, ctx) {
  let synth;
  try {
    synth = new M4Synth(ctx.sampleRate);
  } catch (err) {
    return false;
  }
  st.synth = synth;

  let sp = null;
  try {
    sp = ctx.createScriptProcessor(FALLBACK_BUFFER, 1, 2);
  } catch (err) {
    try { sp = ctx.createScriptProcessor(FALLBACK_BUFFER, 2, 2); } catch (err2) { sp = null; }
  }
  if (!sp) return false;

  sp.onaudioprocess = (ev) => {
    const out = ev.outputBuffer;
    const n = out.length;
    if (st.scratchL.length < n) {
      st.scratchL = new Float32Array(n);
      st.scratchR = new Float32Array(n);
    }
    const L = st.scratchL;
    const R = st.scratchR;
    synth.process(L, R, n);
    out.getChannelData(0).set(L.subarray(0, n));
    if (out.numberOfChannels > 1) out.getChannelData(1).set(R.subarray(0, n));
  };
  sp.connect(st.master);
  st.node = sp;
  st.ready = true;
  return true;
}

// Single exit point for every message: worklet port, or the local synth instance.
function post(st, msg) {
  if (st.worklet) {
    if (st.node && st.node.port) {
      try { st.node.port.postMessage(msg); } catch (err) { /* port closed: drop */ }
    }
    return;
  }
  if (!st.synth) return;
  if (msg.set) st.synth.set(msg.set);
  else if (msg.hit) st.synth.trigger(msg.hit[0], msg.hit[1]);
}

function params(S, view) {
  const v = view || {};
  return {
    rpm: num(S.rpm),
    load: num(S.load),
    throttle: num(S.throttle),
    boost: num(S.boost),
    turboRpm: num(S.turboRpm),
    on: S.engine === 'running' ? 1 : 0,
    cranking: S.engine === 'cranking' ? 1 : 0,
    speed: num(S.v),
    brake: num(S.brake),
    motion: num(v.motion),
    air: num(v.air),
    engineGain: (v.engineGain === undefined || v.engineGain === null) ? 1 : num(v.engineGain),
  };
}

function fade(st, value, seconds) {
  const ctx = st.ctx;
  if (!ctx || !st.master) return;
  const t = ctx.currentTime;
  const g = st.master.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(value, t + seconds);
}

function suspendNow(st) {
  st.suspendAt = 0;
  const ctx = st.ctx;
  if (ctx && ctx.state === 'running') ctx.suspend().catch(noop);
}
