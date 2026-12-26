import { createFlight } from './flight.js';
import { createFlow } from './airfoil.js';
import { createStage } from './stage.js';
import { createLabels } from './labels.js';
import { createSection } from './section.js';
import { createInstruments } from './instruments.js';
import { createCharts } from './charts.js';
import { createPanels } from './panels.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const params = new URLSearchParams(location.search);
const recordMode = params.has('record');
const qualityLocked = params.has('ss');
const reducedMotion = typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const WEBGL_MESSAGE = 'This drawing needs WebGL 2, which this browser does not offer.';

const canvas = $('view');
const holder = $('stage');
const sectionEl = $('section');
const sectionCanvas = $('sec');
const sectionRead = $('sec-read');
const loadingEl = $('loading');
const playButton = $('play');
const playWord = $('play-word');
const resumeButton = $('resume');
const gearButton = $('c-gear');
const spoilerButton = $('c-spoiler');

let flight = null;
let flow = null;
let S = null;
let stage = null;
let labels = null;
let sectionView = null;
let instruments = null;
let charts = null;
let panels = null;

let booted = false;
let uiReady = false;
let ready = false;
let fontsReady = false;
let firstFrameDone = false;
let bootFailure = null;
let running = false;
let raf = 0;
let lastFrame = 0;
let qualitySum = 0;
let qualityCount = 0;
let resizing = false;
let resizeObserver = null;
let stageObserver = null;
let stageVisible = true;

const coarsePointer = typeof window.matchMedia === 'function'
  && window.matchMedia('(pointer: coarse)').matches;
let qualityLevel = coarsePointer || window.innerWidth < 700 ? 1 : 2;
const heldSliders = new Set();

const toggleDefs = [
  { key: 'airflow', button: $('t-airflow'), initial: true },
  { key: 'pressure', button: $('t-pressure'), initial: false },
  { key: 'forces', button: $('t-forces'), initial: true },
  { key: 'labels', button: $('t-labels'), initial: true },
  { key: 'section', button: $('t-section'), initial: false },
  { key: 'orbit', button: $('t-orbit'), initial: false }
];
const toggleByKey = {};
for (const def of toggleDefs) toggleByKey[def.key] = def;

function signedPercent(value) {
  const n = Math.round(value);
  if (n > 0) return '+' + n + '%';
  if (n < 0) return n + '%';
  return '0%';
}

function bankLabel(value) {
  const n = Math.round(value);
  if (n > 0) return n + '° R';
  if (n < 0) return (-n) + '° L';
  return '0°';
}

const sliderDefs = [
  {
    el: $('c-throttle'), out: $('v-throttle'), min: 0, max: 100,
    read: (s) => s.thr * 100,
    format: (v) => Math.round(v) + '%',
    input: (v) => { if (flight) flight.set('throttle', v / 100); },
    auto: (s) => !(s.manual && s.manual.throttle)
  },
  {
    el: $('c-elevator'), out: $('v-elevator'), min: -100, max: 100,
    read: (s) => s.elevCmd * 100,
    format: signedPercent,
    input: (v) => { if (flight) flight.set('elevator', v / 100); },
    auto: (s) => !(s.manual && s.manual.elevator),
    zero: () => { if (flight) flight.set('elevator', 0); }
  },
  {
    el: $('c-flaps'), out: $('v-flaps'), min: 0, max: 100,
    read: (s) => s.flapCmd * 100,
    format: (v) => Math.round(v) + '%',
    input: (v) => { if (flight) flight.set('flaps', v / 100); },
    auto: (s) => !(s.manual && s.manual.flap)
  },
  {
    el: $('c-weight'), out: $('v-weight'), min: 42, max: 78,
    read: (s) => s.mass / 1000,
    round: (v) => Math.round(v * 2) / 2,
    format: (v) => v.toFixed(1) + ' t',
    input: (v) => { if (flight) flight.setMass(v * 1000); }
  },
  {
    el: $('c-bank'), out: $('v-bank'), min: -25, max: 25,
    read: (s) => s.bankCmd * 180 / Math.PI,
    format: bankLabel,
    input: (v) => { if (flight) flight.set('bank', v * Math.PI / 180); },
    auto: (s) => !(s.manual && s.manual.bank),
    zero: () => { if (flight) flight.set('bank', 0); }
  }
];

const rateButtons = Array.from(document.querySelectorAll('#transport [data-rate]'));
const phaseButtons = Array.from(document.querySelectorAll('#p-list [data-phase]'));

function setText(el, value) {
  if (el && el.textContent !== value) el.textContent = value;
}

function setAttr(el, name, value) {
  if (el && el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function removeAttr(el, name) {
  if (el && el.hasAttribute(name)) el.removeAttribute(name);
}

function hasWebGL2() {
  try {
    const test = document.createElement('canvas');
    return Boolean(test.getContext('webgl2'));
  } catch (error) {
    return false;
  }
}

function applyInitialToggles() {
  if (!S) return;
  if (!S.show) S.show = {};
  for (const def of toggleDefs) {
    S.show[def.key] = def.initial;
    setAttr(def.button, 'aria-pressed', def.initial ? 'true' : 'false');
  }
  if (sectionEl) sectionEl.hidden = !S.show.section;
}

function syncSectionInset() {
  if (!stage) return;
  if (!S || !S.show || !S.show.section || window.innerWidth < 1101) {
    stage.setInset(0);
    return;
  }
  const height = sectionEl ? sectionEl.getBoundingClientRect().height : 0;
  stage.setInset(height);
}

function setToggle(key, value) {
  if (!S || !toggleByKey[key]) return;
  if (!S.show) S.show = {};
  const on = !!value;
  S.show[key] = on;
  setAttr(toggleByKey[key].button, 'aria-pressed', on ? 'true' : 'false');

  if (key === 'section') {
    if (sectionEl) sectionEl.hidden = !on;
    if (on && sectionView) sectionView.resize();
    syncSectionInset();
    if (charts) charts.resize();
  }
}

function paintSlider(cfg, value) {
  if (!cfg.el) return;
  const percent = clamp((value - cfg.min) / (cfg.max - cfg.min) * 100, 0, 100);
  const v = percent.toFixed(2) + '%';
  if (cfg.lastV !== v) {
    cfg.lastV = v;
    cfg.el.style.setProperty('--v', v);
  }
}

function roundedSliderValue(cfg, raw) {
  if (!Number.isFinite(raw)) return 0;
  return cfg.round ? cfg.round(raw) : Math.round(raw);
}

function inputSlider(cfg) {
  if (!flight || !cfg.el) return;
  const value = Number(cfg.el.value);
  if (!Number.isFinite(value)) return;
  cfg.input(value);
  const rounded = roundedSliderValue(cfg, value);
  cfg.lastValue = rounded;
  paintSlider(cfg, rounded);
}

function releaseSliders() {
  heldSliders.clear();
}

function updatePlayback() {
  if (!S) return;
  const paused = !!S.paused;
  setText(playWord, paused ? 'Play' : 'Pause');
  setAttr(playButton, 'aria-label', paused ? 'Play' : 'Pause');
  setAttr(playButton, 'data-playing', paused ? '0' : '1');
}

function updateRateButtons(value) {
  const current = Number.isFinite(value)
    ? value
    : (S && Number.isFinite(S.rate) ? S.rate : 1);
  for (const button of rateButtons) {
    const on = Number(button.dataset.rate) === current;
    setAttr(button, 'aria-pressed', on ? 'true' : 'false');
  }
}

function updateControls(s) {
  if (!s) return;

  for (const cfg of sliderDefs) {
    if (!cfg.el) continue;
    const rounded = roundedSliderValue(cfg, cfg.read(s));
    setText(cfg.out, cfg.format(rounded));

    if (cfg.auto && cfg.autoEl) {
      if (cfg.auto(s)) setAttr(cfg.autoEl, 'data-auto', '1');
      else removeAttr(cfg.autoEl, 'data-auto');
    } else if (cfg.autoEl) {
      removeAttr(cfg.autoEl, 'data-auto');
    }

    if (heldSliders.has(cfg.el)) continue;
    if (cfg.lastValue !== rounded) {
      cfg.lastValue = rounded;
      cfg.el.value = String(rounded);
    }
    paintSlider(cfg, rounded);
  }

  if (gearButton) setAttr(gearButton, 'aria-pressed', s.gearCmd > 0.5 ? 'true' : 'false');
  if (spoilerButton) setAttr(spoilerButton, 'aria-pressed', s.spoilerCmd > 0.05 ? 'true' : 'false');
  if (resumeButton) {
    const show = !!(s.manual && s.manual.any) || !s.autopilot;
    if (resumeButton.hidden === show) resumeButton.hidden = !show;
  }

  updatePlayback();
  updateRateButtons();
}

function chooseRate(rate) {
  if (!flight || !Number.isFinite(rate)) return;
  flight.setRate(rate);
  updateRateButtons(rate);
}

function changeRate(direction) {
  const rates = [0.1, 0.25, 1];
  const current = S && Number.isFinite(S.rate) ? S.rate : 1;
  let index = rates.indexOf(current);
  if (index < 0) index = 2;
  index = clamp(index + direction, 0, rates.length - 1);
  chooseRate(rates[index]);
}

function resetAll() {
  if (!flight) return;
  flight.reset();
  if (reducedMotion) {
    flight.seek(80, { blend: false });
    flight.pause();
  }
  applyInitialToggles();
  heldSliders.clear();
  if (stage) {
    stage.setInset(0);
    stage.setView('default', 0.8);
  }
  if (charts) charts.resize();
  tick(0);
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName ? target.tagName.toLowerCase() : '';
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable === true;
}

function isButtonTarget(target) {
  return !!(target && target.tagName && target.tagName.toLowerCase() === 'button');
}

const keyToggles = {
  a: 'airflow', p: 'pressure', f: 'forces',
  l: 'labels', w: 'section', o: 'orbit'
};

function onKeyDown(e) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (isTypingTarget(e.target)) return;
  const key = e.key || '';

  if (key === ' ' || e.code === 'Space') {
    if (isButtonTarget(e.target)) return;
    e.preventDefault();
    if (flight) {
      flight.toggle();
      tick(0);
    }
    return;
  }

  if (/^[1-6]$/.test(key)) {
    e.preventDefault();
    if (flight) flight.goPhase(Number(key) - 1);
    return;
  }

  if (key === '[') {
    e.preventDefault();
    changeRate(-1);
    return;
  }
  if (key === ']') {
    e.preventDefault();
    changeRate(1);
    return;
  }

  const toggle = keyToggles[key.toLowerCase()];
  if (toggle) {
    e.preventDefault();
    setToggle(toggle, !(S && S.show && S.show[toggle]));
  }
}

function setupUI() {
  if (uiReady) return;
  uiReady = true;

  for (const def of toggleDefs) {
    if (def.button) {
      def.button.addEventListener('click', () => {
        if (S) setToggle(def.key, !S.show[def.key]);
      });
    }
  }

  for (const cfg of sliderDefs) {
    if (!cfg.el) continue;
    cfg.lastValue = null;
    cfg.lastV = null;
    cfg.autoEl = cfg.el.closest('.ctl');
    cfg.el.addEventListener('input', () => inputSlider(cfg));
    cfg.el.addEventListener('pointerdown', () => heldSliders.add(cfg.el));
    if (cfg.zero) {
      cfg.el.addEventListener('dblclick', () => {
        cfg.zero();
        cfg.lastValue = 0;
        cfg.el.value = '0';
        paintSlider(cfg, 0);
      });
    }
  }

  window.addEventListener('pointerup', releaseSliders, { passive: true });
  window.addEventListener('pointercancel', releaseSliders, { passive: true });
  window.addEventListener('blur', releaseSliders);

  if (gearButton) {
    gearButton.addEventListener('click', () => {
      if (!flight || !S) return;
      if (S.onGround && S.gearCmd > 0.5) return;
      flight.set('gear', S.gearCmd > 0.5 ? 0 : 1);
    });
  }
  if (spoilerButton) {
    spoilerButton.addEventListener('click', () => {
      if (!flight || !S) return;
      flight.set('spoiler', S.spoilerCmd > 0.05 ? 0 : 1);
    });
  }
  if (resumeButton) {
    resumeButton.addEventListener('click', () => {
      if (!flight) return;
      flight.resume();
      tick(0);
    });
  }
  const resetButton = $('reset');
  if (resetButton) resetButton.addEventListener('click', resetAll);
  if (playButton) {
    playButton.addEventListener('click', () => {
      if (!flight) return;
      flight.toggle();
      tick(0);
    });
  }
  for (const button of rateButtons) {
    button.addEventListener('click', () => chooseRate(Number(button.dataset.rate)));
  }
  for (const button of phaseButtons) {
    button.addEventListener('click', () => {
      if (flight) flight.goPhase(Number(button.dataset.phase));
    });
  }

  document.addEventListener('keydown', onKeyDown);
  updateControls(S);
}

function tick(rdt) {
  if (!flight || !S) return;
  const dt = Number.isFinite(rdt) ? Math.max(0, rdt) : 0;
  flight.tick(dt);
  if (flow) flow.solve(S.alpha, S.flap, S.sep);
  if (stage) stage.update(S);
  if (labels) labels.update(S);
  if (sectionView && S.show.section) sectionView.update(S);
  if (instruments) instruments.update(S);
  if (charts) charts.update(S);
  if (panels) panels.update(S);
  updateControls(S);
}

function maybeReady() {
  if (ready || !booted || !firstFrameDone || !fontsReady) return;
  ready = true;
  document.documentElement.dataset.ready = '1';
  if (loadingEl && !bootFailure) loadingEl.style.display = 'none';
}

function draw() {
  if (stage) stage.render();
  firstFrameDone = true;
  maybeReady();
}

function setStageVisible(visible) {
  if (stageVisible === visible) return;
  stageVisible = visible;
  if (visible) {
    resizeAll();
  } else {
    qualitySum = 0;
    qualityCount = 0;
  }
}

function setupStageObserver() {
  if (recordMode || typeof IntersectionObserver !== 'function' || !holder) return;
  stageObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) setStageVisible(entry.isIntersecting);
  }, { threshold: 0 });
  stageObserver.observe(holder);
}

function sampleFrame(ms) {
  if (qualityLocked || recordMode || !stage) {
    qualitySum = 0;
    qualityCount = 0;
    return;
  }
  qualitySum += ms;
  qualityCount++;
  if (qualityCount < 60) return;
  const average = qualitySum / qualityCount;
  qualitySum = 0;
  qualityCount = 0;
  if (average > 24 && qualityLevel > 0) {
    qualityLevel--;
    stage.quality(qualityLevel);
    stage.setQualityParts(qualityLevel);
  }
}

function frame(now) {
  if (!running || document.hidden) {
    running = false;
    return;
  }
  const ms = lastFrame ? Math.max(0, now - lastFrame) : 16.6667;
  lastFrame = now;
  tick(clamp(ms / 1000, 0, 0.05));
  if (stageVisible || !firstFrameDone) {
    draw();
    sampleFrame(ms);
  } else {
    qualitySum = 0;
    qualityCount = 0;
  }
  raf = requestAnimationFrame(frame);
}

function startLoop() {
  if (recordMode || !booted || document.hidden || running) return;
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
  if (resizing) return;
  resizing = true;
  try {
    if (stage) stage.resize();
    if (labels) labels.layout();
    if (sectionView) sectionView.resize();
    if (charts) charts.resize();
    syncSectionInset();
    tick(0);
    draw();
  } finally {
    resizing = false;
  }
}

function onWindowResize() {
  if (resizeObserver) {
    if (charts) charts.resize();
    syncSectionInset();
  } else {
    resizeAll();
  }
}

function setupResize() {
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => resizeAll());
    if (holder) resizeObserver.observe(holder);
    if (sectionCanvas) resizeObserver.observe(sectionCanvas);
  }
  window.addEventListener('resize', onWindowResize, { passive: true });
}

function onContextRestored() {
  resizeAll();
  startLoop();
}

function onFontsReady() {
  if (fontsReady) return;
  fontsReady = true;
  if (charts) charts.resize();
  if (sectionView && S && S.show.section) sectionView.resize();
  syncSectionInset();
  maybeReady();
}

function boot() {
  if (booted) return;
  booted = true;

  try {
    flight = createFlight();
    flow = createFlow();
    S = flight.S;
    S.flow = flow;
    S.show = S.show || {};
    applyInitialToggles();

    panels = createPanels(document);
    instruments = createInstruments({ asi: $('asi'), horizon: $('horizon'), alti: $('alti') });
    charts = createCharts({
      polar: $('polar'), angles: $('angles'), timeline: $('timeline'),
      lw: $('g-lw'), td: $('g-td')
    }, flight);
    sectionView = createSection(sectionCanvas, sectionRead, {
      onAlpha: (deg) => flight.setAlphaTarget(deg)
    });

    setupUI();

    if (reducedMotion) {
      flight.seek(80, { blend: false });
      flight.pause();
    }

    if (!hasWebGL2()) throw new Error(WEBGL_MESSAGE);
    stage = createStage(canvas, holder);
    labels = createLabels(stage, {
      holder,
      svg: $('leaders'),
      balloons: $('balloons'),
      key: $('key'),
      tags: $('tags'),
      tip: $('tip')
    });
    stage.quality(qualityLevel);
    stage.setQualityParts(qualityLevel);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
  } catch (error) {
    bootFailure = error;
    console.error(error);
    document.documentElement.dataset.nogl = '1';
    if (loadingEl) {
      loadingEl.textContent = error && error.message === WEBGL_MESSAGE
        ? WEBGL_MESSAGE
        : 'The 3D drawing could not be started.';
      loadingEl.style.display = 'block';
    }
  }

  setupResize();
  setupStageObserver();
  window.sim = { tick, draw, state: S, flight, stage };
  resizeAll();
  startLoop();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopLoop();
  else startLoop();
});

if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(onFontsReady, onFontsReady);
} else {
  onFontsReady();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
