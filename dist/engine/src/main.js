import { buildCycle, CYL, STROKES, strokeOf, theta, wrap } from './cycle.js';
import { createStage } from './stage.js';
import { createLabels } from './labels.js';
import { createPanels } from './panels.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const params = new URLSearchParams(window.location.search);
const recordMode = params.has('record');
const qualityLocked = params.has('ss');
const reducedMotion = typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const WEBGL_MESSAGE = 'This drawing needs WebGL 2, which this browser does not offer.';

const state = {
  A: 380, dA: 0, dt: 0, time: 0, rpm: 850, throttle: 0.18, load: 0,
  cycle: null, heat: 0.12, follow: 0, playing: true, slow: 200,
  scrubbing: false,
  show: { casing: true, gas: true, labels: true, orbit: false },
};

if (reducedMotion) {
  state.A = 396;
  state.playing = false;
  state.show.orbit = false;
}

const view = $('view');
const holder = $('stage');
const leaders = $('leaders');
const balloons = $('balloons');
const key = $('key');
const tags = $('cyltags');
const chart = $('chart');
const pv = $('pv');
const loading = $('loading');

let stage = null;
let labels = null;
let panels = null;
let glide = null;
let scrubResume = false;
let booted = false;
let raf = 0;
let running = false;
let lastFrame = 0;
let qualitySum = 0;
let qualityCount = 0;
let qualityLevel = 2;

let rpmBase = state.rpm;
let cycleRpm = state.rpm;
let cycleLoad = state.load;
state.cycle = buildCycle(state.rpm, state.load);

function currentStroke() {
  return glide ? glide.stroke : strokeOf(theta(state.A, state.follow));
}

function actionOrigin() {
  return glide ? glide.to : state.A;
}

function strictTarget(k, origin, direction) {
  const base = STROKES[k].key - CYL[state.follow].offset;
  const eps = 1e-7;
  let target;
  if (direction > 0) {
    target = base + Math.ceil((origin - base) / 720) * 720;
    if (target <= origin + eps) target += 720;
  } else {
    target = base + Math.floor((origin - base) / 720) * 720;
    if (target >= origin - eps) target -= 720;
  }
  return target;
}

function beginGlide(k, to) {
  state.playing = false;
  const from = state.A;
  if (Math.abs(to - from) < 1e-7) {
    state.A = to;
    glide = null;
  } else {
    glide = { from, to, stroke: k, elapsed: 0, duration: 0.85 };
  }
}

function stepStroke(direction) {
  const k = (currentStroke() + (direction > 0 ? 1 : 3)) % 4;
  const origin = actionOrigin();
  beginGlide(k, strictTarget(k, origin, direction));
}

function glideToStroke(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return;
  const k = ((n % 4) + 4) % 4;
  const origin = actionOrigin();
  const base = STROKES[k].key - CYL[state.follow].offset;
  const eps = 1e-7;
  let forward = base + Math.ceil((origin - base) / 720) * 720;
  if (Math.abs(forward - origin) < eps) forward = origin;
  let backward = base + Math.floor((origin - base) / 720) * 720;
  if (Math.abs(backward - origin) < eps) backward = origin;
  beginGlide(k, forward - origin <= 400 ? forward : backward);
}

const actions = {
  stroke(k) { glideToStroke(k); },
  next() { stepStroke(1); },
  back() { stepStroke(-1); },
  playPause() {
    if (state.playing) {
      state.playing = false;
    } else {
      state.playing = true;
      glide = null;
    }
  },
  slow(n) {
    const value = Number(n);
    if (!Number.isFinite(value) || value <= 0) return;
    state.slow = value;
    state.playing = true;
    glide = null;
  },
  toggle(name) {
    if (!(name in state.show)) return;
    state.show[name] = !state.show[name];
  },
  follow(i) {
    const n = Math.round(Number(i));
    if (!Number.isFinite(n)) return;
    state.follow = ((n % 4) + 4) % 4;
    glide = null;
  },
  pedal(v) {
    const n = Number(v);
    state.throttle = Number.isFinite(n) ? clamp(n, 0, 1) : state.throttle;
  },
  scrubStart() {
    if (state.scrubbing) return;
    scrubResume = state.playing;
    state.scrubbing = true;
    state.playing = false;
    glide = null;
  },
  scrub(deg) {
    const value = Number(deg);
    if (!Number.isFinite(value)) return;
    const d = value === 720 ? 719.9 : wrap(value, 720);
    state.A = d + Math.round((state.A - d) / 720) * 720;
  },
  scrubEnd() {
    if (!state.scrubbing) return;
    state.scrubbing = false;
    if (scrubResume) state.playing = true;
    scrubResume = false;
  },
};

const engine = { state, actions, stage: null, tick, draw };
window.engine = engine;

function advance(dt) {
  const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  const previousA = state.A;
  state.dt = step;
  state.time += step;

  const target = 850 + (6500 - 850) * Math.pow(state.throttle, 1.15);
  const tau = target > rpmBase ? 0.75 : 1.25;
  rpmBase += (target - rpmBase) / tau * step;
  rpmBase = clamp(rpmBase, 700, 6900);

  // Flutter is added on top of the integrated speed so it cannot feed back.
  const idleFade = clamp((2000 - rpmBase) / 400, 0, 1);
  const flutter = 4 * (
    Math.sin(state.time * 9.7) + Math.sin(state.time * 15.3 + 0.8)
  ) * idleFade;
  state.rpm = clamp(rpmBase + flutter, 700, 6900);

  const loadTarget = clamp(
    0.10 + 0.75 * state.throttle + 0.00045 * (target - state.rpm),
    0.02, 1,
  );
  state.load += (loadTarget - state.load) * (1 - Math.exp(-step / 0.15));
  state.load = clamp(state.load, 0.02, 1);

  const heatTarget = clamp(
    0.06 + 0.98 * Math.pow(state.rpm / 6500, 1.3) * (0.35 + 0.65 * state.load),
    0, 1,
  );
  const heatTau = heatTarget > state.heat ? 3.2 : 5;
  state.heat += (heatTarget - state.heat) * (1 - Math.exp(-step / heatTau));
  state.heat = clamp(state.heat, 0, 1);

  if (!state.cycle
    || Math.abs(state.rpm - cycleRpm) > 25
    || Math.abs(state.load - cycleLoad) > 0.01) {
    state.cycle = buildCycle(state.rpm, state.load);
    cycleRpm = state.rpm;
    cycleLoad = state.load;
  }

  if (glide) {
    glide.elapsed += step;
    const u = clamp(glide.elapsed / glide.duration, 0, 1);
    const eased = u * u * u * (u * (u * 6 - 15) + 10);
    state.A = glide.from + (glide.to - glide.from) * eased;
    if (u >= 1) {
      state.A = glide.to;
      glide = null;
    }
  } else if (state.playing && !state.scrubbing) {
    state.A += state.rpm * 6 * step / state.slow;
  }

  state.dA = state.A - previousA;
}

function tick(dt) {
  advance(dt);
  if (stage) stage.update(state);
  if (labels) labels.update(state, dt);
  if (panels) panels.update(state, dt);
}

function draw() {
  if (stage) stage.render();
}

function frame(now) {
  if (!running || document.hidden) {
    running = false;
    return;
  }
  const ms = lastFrame ? now - lastFrame : 16.6667;
  lastFrame = now;
  const dt = clamp(ms / 1000, 0, 0.05);
  tick(dt);
  draw();
  sampleFrame(ms);
  raf = requestAnimationFrame(frame);
}

function sampleFrame(ms) {
  if (qualityLocked || recordMode || !stage) {
    qualitySum = 0;
    qualityCount = 0;
    return;
  }
  qualitySum += ms;
  qualityCount += 1;
  if (qualityCount < 45) return;
  const average = qualitySum / qualityCount;
  qualitySum = 0;
  qualityCount = 0;
  if (average > 26 && qualityLevel > 0) {
    qualityLevel -= 1;
    stage.quality(qualityLevel);
  }
}

function startLoop() {
  if (recordMode || running || !booted || document.hidden) return;
  running = true;
  lastFrame = performance.now();
  raf = requestAnimationFrame(frame);
}

function stopLoop() {
  running = false;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  lastFrame = 0;
}

function resizeAll() {
  if (stage) stage.resize();
  if (labels) labels.layout();
  if (panels) panels.layout();
  state.dt = 0;
  state.dA = 0;
  if (stage) stage.update(state);
  if (labels) labels.update(state, 0);
  if (panels) panels.update(state, 0);
  draw();
}

function setupResize() {
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => resizeAll());
    if (holder) ro.observe(holder);
    if (chart) ro.observe(chart);
    if (pv) ro.observe(pv);
  } else {
    window.addEventListener('resize', resizeAll);
  }
}

function hasWebGL2() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch (error) {
    return false;
  }
}

function boot() {
  if (booted) return;
  booted = true;

  try {
    panels = createPanels({ state, actions });
  } catch (error) {
    console.error(error);
    panels = null;
  }

  let failure = null;
  if (!hasWebGL2()) {
    failure = new Error(WEBGL_MESSAGE);
  } else {
    try {
      stage = createStage(view, holder);
      engine.stage = stage;
      labels = createLabels(stage, { holder, svg: leaders, balloons, key, tags });
      resizeAll();
    } catch (error) {
      failure = error;
    }
  }

  if (failure) {
    console.error(failure);
    stage = null;
    labels = null;
    engine.stage = null;
    document.documentElement.dataset.nogl = '1';
    if (panels) {
      try {
        panels.layout();
        panels.update(state, 0);
      } catch (error) {
        console.error(error);
      }
    }
  }

  document.documentElement.dataset.ready = '1';
  if (failure && loading) {
    loading.textContent = WEBGL_MESSAGE;
    loading.style.display = 'block';
  }
  startLoop();
}

function startWhenReady() {
  let timer = 0;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, 1200); });
  const fonts = document.fonts && document.fonts.ready
    ? Promise.resolve(document.fonts.ready).catch(() => {})
    : Promise.resolve();
  Promise.race([fonts, timeout]).then(() => {
    clearTimeout(timer);
    try {
      boot();
    } catch (error) {
      console.error(error);
      document.documentElement.dataset.nogl = '1';
      document.documentElement.dataset.ready = '1';
      if (loading) {
        loading.textContent = WEBGL_MESSAGE;
        loading.style.display = 'block';
      }
    }
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopLoop();
  else startLoop();
});

if (holder) {
  holder.addEventListener('pickcylinder', (event) => {
    const index = event.detail && event.detail.index;
    if (typeof index === 'number' && Number.isFinite(index)) actions.follow(index);
  });
}

startWhenReady();
