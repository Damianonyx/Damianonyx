// main.js — puts the page together: loading, state, the frame loop, actions for
// the UI, picking, sections, effects and the film. Everything else is a module.
import * as THREE from 'three';
import { clamp, lerp, smooth, setQuality } from './geo.js';
import { CATALOG, CATALOG_BY_ID, SECTIONS, STAGES, stageAt } from './catalog.js';
import { createAssembly } from './assembly.js';
import { createStage } from './stage.js';
import { createLabels } from './labels.js';
import { createUI } from './ui.js';
import { createAirflow } from './airflow.js';
import { createPowerFlow, POWER_LEGEND } from './powerflow.js';
import { createMarks } from './marks.js';
import { createAudio, SOUND_OF, panOf } from './audio.js';
import { DEMOS, restControls } from './demos.js';

/* ------------------------------------------------------------------ data */

const $ = (id) => document.getElementById(id);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
const QS = new URLSearchParams(location.search);
const RECORD = QS.has('record');
if (RECORD) document.documentElement.dataset.record = '1';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

const ALL_IDS = CATALOG.map((c) => c.id);
const SECTION_BY_ID = new Map(SECTIONS.map((s) => [s.id, s]));
const WHEELS = new Set(['front-wheels', 'rear-wheels']);
const GLASS = new Set(['windscreen', 'rear-window']);
const HEAT_SECTIONS = new Set(['engine', 'braking']);
const HEAT_IDS = new Set(['torque-converter', 'gear-train', 'gearbox-casing', 'differential', 'half-shafts', 'propshaft']);
// Every catalogue id that the heat view keeps: the heated parts themselves plus
// everything whose section is a heat section. Built once at load.
const HEAT_SET = new Set([...HEAT_IDS, ...CATALOG.filter((e) => HEAT_SECTIONS.has(e.section)).map((e) => e.id)]);
const GROUND_SECTIONS = new Set(['bodywork', 'suspension', 'braking', 'steering']);
// Parts that the closed body hides completely: they are culled until something
// (the open drawing, a section, x-ray, power/heat, a selection) shows them.
const ENCLOSED = ['crankshaft', 'pistons', 'valvetrain', 'cam-cover', 'cylinder-head', 'engine-block', 'intake', 'turbochargers', 'accessories', 'torque-converter', 'gear-train', 'mechatronics'];
const HEAT_SOURCE = {
  turbochargers: 'turbine', exhaust: 'midpipe', 'cylinder-head': 'head', valvetrain: 'head',
  'cam-cover': 'head', 'engine-block': 'block', pistons: 'block', crankshaft: 'oil', sump: 'oil',
  accessories: 'oil', intake: 'head', cooling: 'block', 'torque-converter': 'gearbox',
  'gear-train': 'gearbox', 'gearbox-casing': 'gearbox', mechatronics: 'gearbox',
  differential: 'diff', propshaft: 'diff', 'half-shafts': 'diff',
};

const SPEC = {
  model: 'BMW M4 Competition', engine: '3.0 L twin-turbo inline six',
  power: '375 kW (510 PS) at 6,250 rpm', torque: '650 Nm from 2,750 rpm',
  gearbox: '8-speed automatic', drive: 'Rear-wheel drive', weight: '1,725 kg (DIN)',
  wheelbase: '2,857 mm', length: '4,794 mm', width: '1,887 mm', height: '1,393 mm',
  tyres: '275/35 R19 front · 285/30 R20 rear', acceleration: '3.5 s (0–100 km/h)',
};

// Full-load torque in Nm; the power curve is derived from it by ui.js.
function torqueCurve(rpm) {
  if (rpm <= 2750) return lerp(300, 650, sstep(900, 2750, rpm));
  if (rpm <= 4500) return 650;
  return lerp(650, 560, sstep(4500, 7000, rpm));
}

const HEAT_STOPS = [[0, '#12306e'], [0.22, '#1f6fd6'], [0.45, '#2f9e5b'], [0.65, '#e8c020'], [0.82, '#e2552b'], [1, '#ffe0b0']];
function heatPalette(t) {
  t = clamp(t, 0, 1);
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    if (t <= HEAT_STOPS[i][0]) {
      const [t0, c0] = HEAT_STOPS[i - 1], [t1, c1] = HEAT_STOPS[i];
      const k = (t - t0) / (t1 - t0);
      const a = parseInt(c0.slice(1), 16), b = parseInt(c1.slice(1), 16);
      const r = Math.round(lerp(a >> 16, b >> 16, k)), g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, k)), bl = Math.round(lerp(a & 255, b & 255, k));
      return 'rgb(' + r + ',' + g + ',' + bl + ')';
    }
  }
  return HEAT_STOPS[HEAT_STOPS.length - 1][1];
}

// Baked per-vertex heat for the heat shader (0 cool .. 1 hot).
function heatAt(id, x, y, z) {
  if (id === 'turbochargers') return lerp(0.25, 1, sstep(0.0, 0.22, z));
  if (id === 'exhaust') return lerp(0.35, 0.9, sstep(-2.47, 0.97, x));
  if (id === 'cylinder-head' || id === 'valvetrain') return lerp(0.3, 0.55, sstep(-0.3, 0.3, z));
  if (id === 'engine-block' || id === 'pistons') return lerp(0.25, 0.4, sstep(0.17, 0.56, y));
  return 0.25;
}

const MODULES = [
  ['./chassis.js', 'buildChassis', 'Drawing the floor structure'],
  ['./subframes.js', 'buildSubframes', 'Drawing the subframes'],
  ['./engine-core.js', 'buildEngineCore', 'Drawing the crank and block'],
  ['./engine-top.js', 'buildEngineTop', 'Drawing the cylinder head'],
  ['./induction.js', 'buildInduction', 'Drawing the turbochargers'],
  ['./gearbox.js', 'buildGearbox', 'Drawing the gearbox'],
  ['./driveline.js', 'buildDriveline', 'Drawing the propeller shaft'],
  ['./suspension.js', 'buildSuspension', 'Drawing the suspension'],
  ['./steering.js', 'buildSteering', 'Drawing the steering'],
  ['./brakes.js', 'buildBrakes', 'Drawing the brakes'],
  ['./wheels.js', 'buildWheels', 'Drawing the wheels'],
  ['./interior.js', 'buildInterior', 'Drawing the interior'],
  ['./body-front.js', 'buildBodyFront', 'Drawing the nose'],
  ['./body-side.js', 'buildBodySide', 'Drawing the body sides'],
  ['./body-rear.js', 'buildBodyRear', 'Drawing the tail'],
];

/* ----------------------------------------------------------------- state */

const state = {
  section: null, body: true, xray: false, power: false, air: false, heat: false,
  labels: true, orbit: false, sound: false, film: false, playing: 0,
  p: 1, spread: 0, speed: 1, demo: false, part: null, axes: 0, dims: 0,
};
const app = { state, controls: null, do: doAction };

let sim = null, stage = null, assembly = null, labels = null, marks = null;
let airflow = null, powerflow = null, audio = null, ui = null;
let host = null, canvas = null, viewW = 1, viewH = 1, insets = { left: 0, right: 0, top: 0, bottom: 0 };
let sectionSet = null, powerIds = new Set(), hoverId = null;
let spreadE = 0, isoE = 0, isoTarget = 0, dimsE = 0, airK = 0, powK = 0;
let pGlide = null, quickApart = false, blip = 0, demoT = 0, heatAcc = 0;
let film = null, filmT = 0, focusIds = null, focusXray = null, focusGhost = 0;
let raf = 0, last = 0, ready = null, firstFrame = true, muteFits = false;
let lastHide = null, lastShadowMode = null; // last culling / shadow state applied

const carBox = new THREE.Box3(), secBox = new THREE.Box3(), tmpBox = new THREE.Box3();
const startTarget = new THREE.Vector3(), tmpV = new THREE.Vector3();
// Opening-follow: keep the drawing framed as it opens without touching the
// user's angle or zoom. Nothing here allocates per frame.
const followBox = new THREE.Box3();
const prevCentre = new THREE.Vector3(), boxCentre = new THREE.Vector3();
let prevFit = 0, prevKey = null;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
const marksView = { axes: 0, loads: 0, steering: 0 };
const live = { scale: '1 : 18', stateText: 'Complete' };
const audioView = { motion: 0, air: 0, engineGain: 1 };
const tagPool = [];
for (let i = 0; i < 6; i++) tagPool.push({ pos: new THREE.Vector3(), text: '', tone: 'ink' });
const tags = []; // view array: tags[i] === tagPool[i], rebuilt each frame
const labelView = {
  on: true, mode: 'names', free: insets, selected: null, filter: null,
  showInner: false, dims: 0, tags, maxLabels: 60,
};
const vt = { fade: 0, xray: 0, heat: 0, hi: 0 };
const lastView = new Map();

/* -------------------------------------------------------------- recording */

const m4 = {
  ready: null, app, stage: null, assembly: null, sim: null, log: [],
  startFilm: () => toggleFilm(true),
  advance: (dt, draw = true) => { step(dt, draw); if (draw && stage) stage.render(); },
  get filmTime() { return filmT; },
};
window.m4 = m4;

let logP = null;
const logHits = [];
const logAudio = {
  enabled: false, enable() {}, disable() {}, tick() {},
  update(S, view) {
    logP = {
      rpm: num(S.rpm), load: num(S.load), throttle: num(S.throttle), boost: num(S.boost),
      turboRpm: num(S.turboRpm), on: S.engine === 'running' ? 1 : 0,
      cranking: S.engine === 'cranking' ? 1 : 0, speed: num(S.v), brake: num(S.brake),
      motion: num(view && view.motion), air: num(view && view.air),
      engineGain: view && view.engineGain === undefined ? 1 : num(view.engineGain),
    };
  },
  hit(type, opts) { logHits.push([type, opts || {}]); },
};

/* ---------------------------------------------------------------- helpers */

function quality() {
  const q = QS.get('q');
  if (q !== null) return clamp(parseFloat(q) || 1, 0.3, 1);
  const small = Math.min(innerWidth, innerHeight) < 700;
  const weak = (navigator.hardwareConcurrency || 8) <= 4 && matchMedia('(pointer: coarse)').matches;
  return small || weak ? 0.62 : 1;
}

async function loadSim() {
  const m = await import('./sim.js');
  const make = m.createSim || m.createSimulation || m.create || m.default;
  return make();
}

function stateText() {
  if (state.section) { const s = SECTION_BY_ID.get(state.section); return s ? s.name : ''; }
  if (state.p >= 0.999) return 'Complete';
  if (state.p <= 0.001) return 'Exploded';
  return 'Stage ' + stageAt(state.p) + ' of 12';
}

function updateLive() {
  const cam = stage.camera;
  const d = cam.position.distanceTo(stage.controls.target);
  const h = 2 * d * Math.tan((cam.fov * Math.PI) / 360);
  let r = clamp(h / Math.max(1, viewH) / 0.0002646, 5, 60);
  r = r < 10 ? Math.round(r) : Math.round(r / 2) * 2;
  const s = '1 : ' + clamp(r, 5, 60);
  if (isFinite(r) && s !== live.scale) live.scale = s; // keep the last good text
  const t = stateText();
  if (t !== live.stateText) live.stateText = t;
}

/* ------------------------------------------------------------------ views */

function applyViews() {
  const sec = state.section ? SECTION_BY_ID.get(state.section) : null;
  const ghost = !!(sec && sec.ghost);
  // Fades to 0 as the drawing opens, so hidden internals are only shaded
  // while the body actually hides them.
  const closed = 1 - smooth(0, 0.10, Math.max(1 - state.p, spreadE));
  for (let i = 0; i < CATALOG.length; i++) {
    const e = CATALOG[i];
    let fade = 0, xray = 0, heat = 0, hi = 0, shade = 0;
    const inSec = !sec || sec.parts.includes(e.id);
    if (sec) {
      if (!inSec) fade = 1;
      if (ghost && e.section === 'bodywork' && !GLASS.has(e.id)) { fade = 0.72; xray = 1; }
    } else if (!state.body && e.section === 'bodywork') fade = 1;

    if (focusIds) {
      if (focusIds.has(e.id)) { fade = 0; xray = focusXray && focusXray.has(e.id) ? 1 : 0; }
      else { fade = 1 - focusGhost; xray = focusGhost > 0 ? 1 : 0; }
    }

    if (state.power) { if (!powerIds.has(e.id) && !WHEELS.has(e.id)) { xray = 1; fade = Math.max(fade, e.section === 'bodywork' ? 0.70 : 0.93); } }
    else if (state.heat) { if (HEAT_SECTIONS.has(e.section) || HEAT_IDS.has(e.id)) heat = 1; else { xray = 1; fade = Math.max(fade, e.section === 'bodywork' ? 0.70 : 0.93); } }
    else if (state.xray && (e.section === 'bodywork' || e.section === 'chassis' || e.section === 'interior' || WHEELS.has(e.id))) xray = 1;

    if (sec && sec.xray && sec.xray.includes(e.id)) xray = 1;
    if (state.part === e.id) hi = 1; else if (hoverId === e.id) hi = 0.6;

    // Shading for parts hidden inside the closed body. Brakes are partly
    // visible through the spokes, so they get a lighter touch.
    if (e.section !== 'bodywork' && !WHEELS.has(e.id) && !sec && !focusIds &&
        state.body && !state.xray && !state.power && !state.heat) {
      shade = closed;
      if (e.id === 'front-discs' || e.id === 'rear-discs' || e.id === 'calipers') shade *= 0.35;
      if (e.id === 'safety-cell') shade = closed * 1.18;
    }

    // Quantised so the dirty check is stable and setView is not called needlessly.
    const qFade = Math.round(fade * 50) / 50, qXray = Math.round(xray * 50) / 50;
    const qHeat = Math.round(heat * 50) / 50, qHi = Math.round(hi * 50) / 50;
    const qShade = Math.round(shade * 50) / 50;

    vt.fade = fade; vt.xray = xray; vt.heat = heat; vt.hi = hi; vt.shade = shade;
    const prev = lastView.get(e.id);
    if (!prev || Math.abs(prev[0] - qFade) > 0.004 || Math.abs(prev[1] - qXray) > 0.004 ||
        Math.abs(prev[2] - qHeat) > 0.004 || Math.abs(prev[3] - qHi) > 0.004 ||
        Math.abs(prev[4] - qShade) > 0.004) {
      if (!prev) lastView.set(e.id, [qFade, qXray, qHeat, qHi, qShade]);
      else { prev[0] = qFade; prev[1] = qXray; prev[2] = qHeat; prev[3] = qHi; prev[4] = qShade; }
      assembly.setView(e.id, vt);
    }
  }
  // Culling: what the closed body hides is not drawn at all.
  const closedNow = state.p >= 0.9999 && spreadE < 0.001 && isoE < 0.001;
  const hide = closedNow && !sec && !focusIds && state.body && !state.xray && !state.power && !state.heat && !state.part && stage.camera.position.y > 0.2;
  if (hide !== lastHide) { lastHide = hide; for (let i = 0; i < ENCLOSED.length; i++) assembly.setCulled(ENCLOSED[i], hide); }
  const shadowMode = closedNow || (!RECORD && Math.min(innerWidth, innerHeight) < 700) ? 1 : 0;
  if (shadowMode !== lastShadowMode) { lastShadowMode = shadowMode; assembly.setShadowMode(shadowMode); }
}

function applyHeat() {
  const T = sim.S.temp || {};
  for (const id in HEAT_SOURCE) {
    const v = num(T[HEAT_SOURCE[id]]) || 90;
    let glow = 0;
    if (id === 'turbochargers') glow = sstep(620, 900, v);
    else if (id === 'exhaust') glow = 0.35 * sstep(500, 900, v);
    assembly.setHeat(id, clamp(v / 950, 0, 1), glow);
  }
}

function updateLabelView(S) {
  labelView.on = state.labels;
  labelView.selected = state.part;
  // In the power and heat views, only the subject's own labels are drawn;
  // otherwise the non-subject labels pile up and become unreadable.
  labelView.filter = !state.section && state.power ? powerIds
    : (!state.section && state.heat ? HEAT_SET : sectionSet);
  labelView.showInner = !!state.section || !state.body || state.xray || state.power || state.heat;
  labelView.dims = dimsE;
  labelView.mode = viewW - insets.left - insets.right > 640 ? 'names' : 'numbers';
  let n = 0;
  if (state.section === 'braking' || state.section === 'chassis') {
    for (let i = 0; i < 4 && i < marks.loadPoints.length; i++) {
      const t = tagPool[n++];
      t.pos.copy(marks.loadPoints[i]);
      t.text = (num(S.loads[i]) / 1000).toFixed(1) + ' kN';
      t.tone = 'blue';
    }
    const t = tagPool[n++];
    t.pos.copy(marks.loadPoints[4]);
    t.text = (num(S.accel) / 9.81).toFixed(2) + ' g';
    t.tone = 'red';
  }
  if (state.section === 'steering' && isFinite(S.turnRadius)) {
    const t = tagPool[n++];
    t.pos.copy(marks.turnPoint);
    t.text = 'R ' + Math.abs(S.turnRadius).toFixed(1) + ' m';
    t.tone = 'blue';
  }
  tags.length = n;
  for (let i = 0; i < n; i++) tags[i] = tagPool[i];
}

/* ---------------------------------------------------------------- actions */

function glideP(to, dur) { pGlide = { from: state.p, to, t: 0, dur: dur || 1.2 }; }

function setSound(on) {
  state.sound = !!on;
  if (state.sound) audio.enable(); else audio.disable();
  ui.sync();
}

function setSection(id) {
  const sec = id ? SECTION_BY_ID.get(id) : null;
  state.section = sec ? sec.id : null;
  state.part = null;
  sectionSet = sec ? new Set(sec.parts) : null;
  ui.setInfo(null);
  if (sec) {
    state.demo = !!sec.demo; demoT = 0;
    isoTarget = 1;
    restControls(sim.C);
    glideP(1, 0.8);
    assembly.bounds(sec.frame || sec.parts, secBox);
    stage.glideTo(secBox, sec.view.az, sec.view.el, 1.2, 1.1);
  } else {
    state.demo = false; isoTarget = 0; pGlide = null;
    restControls(sim.C); sim.stop();
    startView(false);
  }
  ui.setSection(sec);
  ui.sync();
}

function selectPart(id) {
  state.part = id || null;
  ui.setInfo(state.part ? CATALOG_BY_ID.get(state.part) : null);
  ui.sync();
}

function focusPart(id) {
  if (!id) return;
  assembly.bounds([id], tmpBox);
  const c = stage.cam();
  stage.glideTo(tmpBox, c.az, c.el, 1.1, 1.25);
}

function setFocus(ids, opts) {
  opts = opts || {};
  focusIds = ids ? new Set(ids) : null;
  focusXray = opts.xray ? new Set(opts.xray) : null;
  focusGhost = opts.ghost || 0;
}

function reset() {
  state.film = false; film = null; filmT = 0;
  delete document.body.dataset.film;
  state.section = null; sectionSet = null; state.part = null; state.demo = false;
  state.playing = 0; state.p = 1; state.spread = 0; state.speed = 1; state.axes = 0;
  state.body = true; state.xray = false; state.power = false; state.air = false;
  state.heat = false; state.labels = true; state.orbit = false;
  quickApart = false; pGlide = null; blip = 0; demoT = 0;
  spreadE = 0; isoE = 0; isoTarget = 0; dimsE = 0; airK = 0; powK = 0;
  focusIds = null; focusXray = null; focusGhost = 0; hoverId = null;
  state.dims = 0;
  muteFits = true; // skip the fit/release sounds of the frame reset() itself triggers
  stage.orbit = false;
  restControls(sim.C); sim.stop();
  setCaption(null);
  ui.setInfo(null); ui.setSection(null); ui.sync();
  startView(false);
}

function doAction(name, value) {
  switch (name) {
    case 'play':
      if (state.film) return;
      if (state.playing === 1) { state.playing = 0; break; }
      if (state.p >= 0.999) { quickApart = true; state.playing = -1; }
      else { quickApart = false; state.playing = 1; }
      state.demo = false; pGlide = null;
      break;
    case 'pause': state.playing = 0; break;
    case 'reverse': state.playing = -1; quickApart = false; state.demo = false; pGlide = null; break;
    case 'reset': reset(); break;
    case 'film': toggleFilm(false); break;
    case 'sound': setSound(!state.sound); break;
    case 'toggle': {
      const k = value;
      if (!(k in state)) break;
      state[k] = !state[k];
      if (k === 'orbit') stage.orbit = state.orbit && !REDUCED;
      ui.sync();
      break;
    }
    case 'section': setSection(value || null); break;
    case 'part': selectPart(value || null); break;
    case 'focus': focusPart(value || state.part); break;
    case 'progress':
      state.playing = 0; quickApart = false; pGlide = null;
      state.p = clamp(value, 0, 1);
      break;
    case 'stage': state.playing = 0; glideP(clamp(value, 0, 12) / 12, 1.2); break;
    case 'spread': state.spread = clamp(value, 0, 1); break;
    case 'speed': state.speed = clamp(value, 0.25, 3); ui.sync(); break;
    case 'control':
      if (value && value.key) { sim.C[value.key] = value.value; state.demo = false; }
      break;
    case 'demo':
      state.demo = !!value; demoT = 0;
      if (state.demo) restControls(sim.C);
      ui.sync();
      break;
    default: break;
  }
}

/* ------------------------------------------------------------------ film */

async function toggleFilm(force) {
  if (state.film) { exitFilm(true); return; }
  if (force === false && state.film) return;
  try {
    const m = await import('./film.js');
    film = m.createFilm({
      state, sim, stage, assembly, marks,
      focus: setFocus,
      hit: (t, o) => audio.hit(t, o),
      caption: setCaption,
    });
    film.start();
    filmT = 0;
    state.film = true;
    state.playing = 0;
    document.body.dataset.film = '1';
    Object.assign(filmInsets, insets, { top: 70, bottom: 175 });
    labelView.free = filmInsets;
    if (labels) labels.layout(filmInsets);
    ui.sync();
  } catch (err) {
    console.error('Film could not start:', err);
    state.film = false;
    delete document.body.dataset.film;
    if (RECORD) throw err;
  }
}

function exitFilm(doReset) {
  if (!state.film) return;
  state.film = false; film = null; filmT = 0;
  delete document.body.dataset.film;
  labelView.free = insets;
  if (labels) labels.layout(insets);
  setFocus(null); setCaption(null);
  if (doReset) reset();
}

let filmBox = null, filmNo = null, filmTitle = null, filmText = null, filmBar = null;
// Label insets during the film; kept as one object so labelView.free and the
// layout agree, and so labels.update() reads the widened margins.
const filmInsets = { left: 0, right: 0, top: 70, bottom: 175 };
function ensureCaption() {
  const el = $('film');
  if (!el) return;
  const boxEl = $('film-box');
  filmNo = $('film-no'); filmTitle = $('film-title'); filmText = $('film-text');
  filmBar = el.querySelector('#film-bar > i');
  filmBox = boxEl;
}
function setCaption(c, k = 1) {
  if (!filmBox) return;
  if (!c || k <= 0.001) { filmBox.style.opacity = '0'; return; }
  if (filmNo.textContent !== String(c.no)) filmNo.textContent = c.no;
  if (filmTitle.textContent !== c.title) filmTitle.textContent = c.title;
  if (filmText.textContent !== c.text) filmText.textContent = c.text;
  filmBox.style.opacity = k.toFixed(3);
}

/* ---------------------------------------------------------------- picking */

let downX = 0, downY = 0, downT = 0, downId = -1, lastHover = 0;
const finePointer = matchMedia('(pointer: fine)').matches;

function pickAt(cx, cy) {
  const r = canvas.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, stage.camera);
  return assembly.pick(ray);
}

function setHover(id) {
  if (id === hoverId) return;
  hoverId = id;
  canvas.style.cursor = id ? 'pointer' : '';
}

// Hover picking is deferred until the pointer rests, so the pointermove flood
// costs one raycast at most (the scene is ~600k triangles).
let hoverX = 0, hoverY = 0, hoverTimer = 0;

function queueHover(cx, cy) {
  hoverX = cx; hoverY = cy;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => { hoverTimer = 0; setHover(pickAt(hoverX, hoverY)); }, 70);
}

function cancelHover() {
  clearTimeout(hoverTimer);
  hoverTimer = 0;
}

function bindPicking() {
  canvas.addEventListener('pointerdown', (e) => {
    downX = e.clientX; downY = e.clientY; downT = e.timeStamp; downId = e.pointerId;
    cancelHover();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId !== downId) return;
    downId = -1;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6 || e.timeStamp - downT > 400) return;
    const id = pickAt(e.clientX, e.clientY);
    if (!id) { selectPart(null); return; }
    if (state.part === id) focusPart(id); else selectPart(id);
  });
  canvas.addEventListener('pointerleave', () => { cancelHover(); setHover(null); });
  canvas.addEventListener('pointermove', (e) => {
    if (!finePointer || e.buttons !== 0 || state.film) return;
    queueHover(e.clientX, e.clientY);
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-focus], #part-focus');
    if (b && state.part) focusPart(state.part);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'f' || e.key === 'F') { if (state.part) focusPart(state.part); }
  });
  window.addEventListener('keydown', (e) => {
    if (state.film) { exitFilm(true); e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener('pointerdown', (e) => {
    if (state.film) { exitFilm(true); e.stopPropagation(); }
  }, true);
}

/* ------------------------------------------------------------------- boot */

// Scale the camera distance by the ratio of the drawing's fit this frame to
// last frame's, and translate with the centre. Runs after the pose, so the
// opening/closing car stays framed while the user keeps their own view.
function followOpening() {
  if (state.film) return;
  const key = state.section || 'car';
  const sec = state.section ? SECTION_BY_ID.get(state.section) : null;
  const ids = sec ? (sec.frame || sec.parts) : ALL_IDS;
  assembly.bounds(ids, followBox);
  followBox.getCenter(boxCentre);
  const opening = smooth(0, 1, Math.max(1 - state.p, spreadE));
  const f = stage.fitDistance(followBox, 38, 13, 1) * lerp(1, state.section ? 0.9 : 0.74, opening);

  if (prevKey !== key || !(prevFit > 0)) {
    // New subject (or first frame): nothing to compare against, just record.
    prevKey = key;
    prevFit = f;
    prevCentre.copy(boxCentre);
    return;
  }

  const ratio = f / prevFit;
  const dx = boxCentre.x - prevCentre.x;
  const dy = boxCentre.y - prevCentre.y;
  const dz = boxCentre.z - prevCentre.z;
  const moved = dx * dx + dy * dy + dz * dz > 1e-12;

  if (Math.abs(ratio - 1) > 1e-5 || moved) stage.follow(ratio, dx, dy, dz);

  prevFit = f;
  prevCentre.copy(boxCentre);
}

function startView(immediate) {
  assembly.bounds(ALL_IDS, carBox);
  carBox.getCenter(startTarget);
  const az = 38, el = 13;
  const dist = stage.fitDistance(carBox, az, el, 1.24);
  if (immediate || REDUCED) stage.place({ target: startTarget, az, el, dist });
  else {
    stage.place({ target: startTarget, az: 18, el: 27, dist: dist * 1.32 });
    stage.glide({ target: startTarget, az, el, dist }, 1.6);
  }
}

function onResize() {
  if (!stage || !ui) return;
  stage.resize();
  viewW = host.clientWidth || 1;
  viewH = host.clientHeight || 1;
  insets = ui.insets();
  labelView.free = insets;
  stage.setInsets(insets);
  if (labels) labels.layout(insets);
}

async function boot() {
  host = $('stage');
  canvas = host && host.querySelector('canvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'view';
    (host || document.body).appendChild(canvas);
  }
  const svg = $('leaders') || (() => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.id = 'leaders'; (host || document.body).appendChild(s); return s; })();
  const box = $('balloons') || (() => { const d = document.createElement('div'); d.id = 'balloons'; (host || document.body).appendChild(d); return d; })();

  sim = await loadSim();
  m4.sim = sim;
  app.controls = sim.C;
  stage = createStage({ canvas, host, record: RECORD });
  m4.stage = stage;
  if (RECORD) {
    const ss = clamp(parseFloat(QS.get('ss')) || 1, 0.5, 4);
    if (stage.setSize) stage.setSize(host.clientWidth || 1280, host.clientHeight || 720, ss);
  }
  ui = createUI({ app, sections: SECTIONS, stages: STAGES, spec: SPEC, torqueCurve, powerLegend: POWER_LEGEND, heatPalette });
  ui.setLoading(0.02, 'Starting the drawing');
  setQuality(quality());

  const parts = [];
  for (let i = 0; i < MODULES.length; i++) {
    const m = await import(MODULES[i][0]);
    const built = m[MODULES[i][1]]();
    for (let k = 0; k < built.length; k++) parts.push(built[k]);
    ui.setLoading(0.05 + 0.78 * (i + 1) / MODULES.length, MODULES[i][2]);
    await new Promise((r) => setTimeout(r, 0));
  }
  ui.setLoading(0.88, 'Assembling the car');
  assembly = createAssembly({ root: stage.root, sprungRoot: stage.sprungRoot, parts, heatAt });
  m4.assembly = assembly;
  assembly.measure(sim.S);
  powerflow = createPowerFlow(assembly);
  powerIds = new Set(Object.keys(powerflow.parts));
  marks = createMarks({ scene: stage.scene, assembly });
  airflow = createAirflow();
  stage.scene.add(airflow.group);
  labels = createLabels({ host, svg, box, stage, assembly, onPick: (id) => selectPart(id), onHover: setHover });
  audio = RECORD ? logAudio : createAudio();

  viewW = host.clientWidth || 1; viewH = host.clientHeight || 1;
  onResize();
  window.addEventListener('resize', onResize);
  if (typeof ResizeObserver !== 'undefined' && host) new ResizeObserver(onResize).observe(host);
  bindPicking();
  ensureCaption();
  ui.setSection(null);
  ui.sync();
  startView(true);
  ui.setLoading(1, 'Ready');
  ui.hideLoading();
  ready = true;
  m4.ready = Promise.resolve(true);
  if (!RECORD) { last = performance.now(); raf = requestAnimationFrame(loop); }
}

// One quiet frame after load: the fitted state is the baseline, no sounds yet.
firstFrame = false;

/* -------------------------------------------------------------- frame loop */

// Assembly fit/release sounds for the parts whose fitted state changed this frame.
function fitSounds(S) {
  if (firstFrame || muteFits) return;
  let n = 0;
  const fits = assembly.justFitted;
  for (let i = 0; i < fits.length && n < 5; i++) {
    const part = assembly.get(fits[i]);
    if (!part || !part.anchor) continue;
    const pan = panOf(part.anchor.z, part.anchor.x);
    audio.hit(SOUND_OF[fits[i]] || 'click', { pan }); n++;
  }
  const frees = assembly.justFreed;
  for (let i = 0; i < frees.length && n < 5; i++) {
    const part = assembly.get(frees[i]);
    if (!part || !part.anchor) continue;
    const pan = panOf(part.anchor.z, part.anchor.x);
    audio.hit('release', { gain: 0.5, pan }); n++;
  }
}

function playback(dt) {
  if (state.playing === 0) return;
  const sp = state.speed;
  if (state.playing === 1) {
    state.p = Math.min(1, state.p + (dt * sp) / 22);
    if (state.p >= 1) { state.playing = 0; sim.start(); blip = 0.7; }
  } else {
    state.p = Math.max(0, state.p - dt * (quickApart ? sp / 4 : sp / 22));
    if (state.p <= 0) {
      if (quickApart) { quickApart = false; state.playing = 1; }
      else { state.playing = 0; sim.stop(); }
    }
  }
}

function engineRule() {
  if (state.playing !== 0) { if (sim.S.engine === 'running') sim.stop(); return; }
  if (sim.S.engine !== 'running') sim.start();
}

function step(dt, draw) {
  const S = sim.S, C = sim.C;
  muteFits = false;

  // 1. choreography: film, section demonstration, assembly playback
  if (state.film && film) {
    filmT += dt;
    film.apply(filmT, dt);
    if (filmBar) filmBar.style.setProperty('--p', (filmT / film.length * 100).toFixed(2) + '%');
    if (filmT >= film.length) exitFilm(true);
  } else {
    if (state.demo && state.section) {
      const d = DEMOS[SECTION_BY_ID.get(state.section).demo];
      if (d) { demoT += dt; d.run(demoT, C, S); }
    }
    playback(dt);
    if (pGlide) {
      pGlide.t += dt;
      const u = clamp(pGlide.t / pGlide.dur, 0, 1);
      state.p = lerp(pGlide.from, pGlide.to, smooth(0, 1, u));
      if (u >= 1) pGlide = null;
    }
    if (blip > 0) { blip -= dt; C.rpm = blip > 0 ? 2600 : 750; }
    engineRule();
  }

  // 2. eased channels
  spreadE = lerp(spreadE, state.spread, 1 - Math.exp(-dt / 0.04));
  isoE = lerp(isoE, isoTarget, 1 - Math.exp(-dt / 0.2));

  // 3. physics, then the body transform
  sim.step(dt);
  if (S.sprung) {
    if (S.sprung.isMatrix4) stage.sprungRoot.matrix.copy(S.sprung);
    else stage.sprungRoot.matrix.fromArray(S.sprung);
    stage.sprungRoot.matrixWorldNeedsUpdate = true;
  }

  // 4. pose, views, heat
  assembly.setPose(state.p, spreadE, isoE);
  followOpening();
  fitSounds(S);
  applyViews();
  heatAcc += dt;
  if (heatAcc >= 0.1) { heatAcc = 0; applyHeat(); }

  // 5. effects
  const opening = Math.max(1 - state.p, spreadE);
  const groundK = state.section && !GROUND_SECTIONS.has(state.section) ? 0 : 1 - smooth(0, 0.12, opening);
  stage.setGround(groundK, state.section && state.section !== 'bodywork' ? 0 : 1);
  const airOn = (state.air || state.section === 'bodywork') && state.p > 0.995 && spreadE < 0.02;
  airK = lerp(airK, airOn ? 1 : 0, 1 - Math.exp(-dt / 0.13));
  airflow.update(dt, S, airK);
  powK = lerp(powK, state.power ? 1 : 0, 1 - Math.exp(-dt / 0.13));
  powerflow.update(dt, S, powK);
  marksView.axes = state.film ? state.axes : (state.axes ? 1 : (!state.section && state.p < 0.985 ? 0.8 : 0));
  marksView.loads = state.section === 'braking' || state.section === 'chassis' ? 1 : 0;
  marksView.steering = state.section === 'steering' ? 1 : 0;
  marks.update(dt, S, marksView);
  const dimsTarget = state.film ? state.dims
    : (state.labels && state.p > 0.995 && !state.section && !state.part && airK < 0.05 && !state.power && !state.heat && !state.xray ? 1 : 0);
  dimsE = lerp(dimsE, dimsTarget, 1 - Math.exp(-dt / 0.13));

  // 6. visual state of every part, then the camera
  assembly.update(dt, S);
  stage.update(dt);

  // 7. overlays, readouts, sound
  updateLive();
  updateLabelView(S);
  if (draw || RECORD) labels.update(dt, labelView);
  ui.update(S, live);
  audioView.motion = clamp(assembly.moving * 40, 0, 1);
  audioView.air = airK;
  audio.update(S, audioView);
  audio.tick();
  if (RECORD) { m4.log.push({ p: logP, hits: logHits.slice() }); logHits.length = 0; }
  stage.adapt(dt * 1000);
}

function loop(now) {
  raf = requestAnimationFrame(loop);
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (document.hidden) return;
  step(dt, true);
  stage.render();
}

/* ------------------------------------------------------------------ start */

m4.ready = boot().catch((err) => {
  const t = $('loading-text');
  if (t) t.textContent = 'This drawing needs WebGL 2 and a browser with ES modules. (' + (err && err.message ? err.message : err) + ')';
  const l = $('loading');
  if (l) l.classList.add('error');
  m4.ready = Promise.resolve(false);
  return false;
});
