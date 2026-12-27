// main.js — LAST EXTRACTION
// Boot, integration and the frame loop.  Every other module is written against
// the shared contract; this file wires them together and adapts the handful of
// places where two modules disagree (see NOTES at the bottom of this file).

import * as THREE from '../vendor/three.module.js';
import { Rng } from './core/rng.js';
import { Events } from './core/events.js';
import { loadModels } from './core/models.js';
import { Input } from './core/input.js';
import { pickQuality, loadStoredQuality, saveStoredQuality } from './core/quality.js';
import { Gfx } from './gfx/pipeline.js';
import { WorldMaterials } from './gfx/materials.js';
import { SurfaceMaterials } from './gfx/surface.js';
import { bakeTextures, bakeDetail, bakeSigns, LAYER, DETAIL_SIZE } from './gfx/textures.js';
import { PhysWorld } from './physics/world.js';
import { NavGrid } from './nav/grid.js';
import { GeoBatch } from './world/geo.js';
import { buildCity } from './world/city.js';
import { buildInteriors } from './world/interiors.js';
import { buildDressing, placeProps } from './world/dressing.js';
import { LEVEL } from './world/layout.js';
import { AudioSys } from './audio/engine.js';
import { Fx } from './fx/fx.js';
import { Weather } from './fx/weather.js';
import { Props } from './props/props.js';
import { Pickups } from './items/pickups.js';
import { Inventory } from './items/inventory.js';
import { Weapons } from './weapons/weapons.js';
import { Player } from './player/player.js';
import { CameraCtl } from './player/camera.js';
import { Zombies } from './actors/zombies.js';
import { Civilians } from './actors/civilians.js';
import { Boss } from './actors/boss.js';
import { Heli } from './actors/heli.js';
import { Director } from './mission/director.js';
import { Mission } from './mission/mission.js';
import { Hud } from './ui/hud.js';
import { Menus } from './ui/menus.js';
import { TouchControls } from './ui/touch.js';
import { Bot } from './demo/bot.js';

// ---------------------------------------------------------------------------
// Model roster (contract: characters / weapons / vehicles / props)
// ---------------------------------------------------------------------------
const MODEL_NAMES = [
  'soldier', 'walker_m', 'walker_f', 'runner', 'brute', 'spitter', 'stalker', 'boss', 'civ_f', 'civ_m',
  'w_rifle', 'w_shotgun', 'w_pistol', 'w_grenade',
  'v_sedan', 'v_suv', 'v_ambulance', 'v_bus', 'v_humvee', 'v_heli', 'v_heli_rotor', 'v_heli_tail',
  'p_barrel', 'p_barrier', 'p_dumpster', 'p_sandbags', 'p_bags', 'p_bed', 'p_cart', 'p_crate',
  'p_generator', 'p_medkit', 'p_ammo', 'p_lamp', 'p_hydrant', 'p_guncase'
];

// ---------------------------------------------------------------------------
// URL parameters
// ---------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const urlQuality = params.get('quality');
const fixedW = parseInt(params.get('w'), 10);
const fixedH = parseInt(params.get('h'), 10);
const fixedSize = (fixedW > 0 && fixedH > 0) ? { w: fixedW, h: fixedH } : null;
const autoStart = params.has('auto');
const stageParam = params.get('stage');
const demoParam = params.has('demo');
const botParam = params.has('bot');
const manual = params.has('manual');
const muteParam = params.has('mute');
const seedParam = params.get('seed');
const texParam = params.get('tex');
const scaleParam = params.get('scale');

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------
let G = null;
let menus = null;
let viewCanvas = null;
let hudCanvas = null;
let preset = null;
let running = false;
let rafId = 0;
let lastTime = 0;
let frameTimes = [];
let adaptT = 0;
let hadLock = false;
let demoStarting = null;
// Real time (ms) at which the play/pause state last flipped.  Esc leaves
// pointer lock, which pauses through pointerlockchange; the very same key
// press must not immediately resume, so pausePressed is ignored for a short
// window after any state change.
let stateChangeMs = -1e9;
const PAUSE_GUARD_MS = 250;
const _logged = new Set();

// ---------------------------------------------------------------------------
// Boot stage timing — a stage that takes long is logged so slow loads and slow
// devices can be diagnosed from the console.
// ---------------------------------------------------------------------------
let _stageName = '';
let _stageStart = 0;
function nowMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
}
function markStateChange() {
  stateChangeMs = nowMs();
}
function pauseGuardElapsed() {
  return (nowMs() - stateChangeMs) >= PAUSE_GUARD_MS;
}
function stage(name) {
  const t = nowMs();
  if (_stageName) {
    const ms = t - _stageStart;
    if (ms >= 200) console.info('[LX] stage', _stageName, Math.round(ms));
  }
  _stageName = name;
  _stageStart = t;
  // The boot screen / test harness reads the in-flight stage so it can report
  // where a failure happened (webglcontextlost, compile timeout, ...).
  LX.stage = name;
}
function bootApi() {
  return (typeof window !== 'undefined' && window.__boot && typeof window.__boot === 'object') ? window.__boot : null;
}

const LX = {
  G: null, ready: false, error: null,
  step: null, render: null,
  hudCanvas: null, viewCanvas: null,
  startMission: null, startDemo: null, startBot: null,
  bot: null
};
window.LX = LX;
// LX.demo is a live getter: record.mjs reads window.LX.demo.SEGMENTS and calls
// window.LX.demo.seekSegment() after boot, possibly before startDemo() has
// finished importing the module.
Object.defineProperty(LX, 'demo', {
  configurable: true,
  get: function () { return G ? G.demo : null; }
});

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function tick() {
  return new Promise(function (resolve) {
    let done = false;
    const finish = function () { if (!done) { done = true; resolve(); } };
    // rAF fires before the browser paints, so a following long synchronous
    // stage would start with nothing on screen yet.  Resolve on a later task
    // *inside* the frame callback instead, which is after the paint.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { setTimeout(finish, 0); });
    } else {
      setTimeout(finish, 0);
    }
    // rAF never fires in a hidden / throttled tab: never stall the boot there.
    setTimeout(finish, 400);
  });
}

function prog(p, label) {
  const api = bootApi();
  if (api) {
    // The static boot screen exists from the first byte of HTML, unlike
    // `menus` (created at stage 14), so it is the primary progress sink.
    if (typeof api.set === 'function') { try { api.set(p, label); } catch (e) { /* ignore */ } }
    return;
  }
  if (menus) { try { menus.showLoading(p, label); } catch (e) { /* ignore */ } }
}

function safe(name, fn) {
  try { fn(); } catch (e) {
    if (manual) throw e;
    if (!_logged.has(name)) {
      _logged.add(name);
      console.error('[LX] ' + name + ' error:', e);
    }
  }
}

function texBundle(t) {
  if (!t) return { albedo: null, detail: null, sizes: null, count: 0 };
  if (t.isTexture) return { albedo: t, detail: null, sizes: null, count: 0 };
  return {
    albedo: t.albedo || t.albedoArray || t.color || t.diffuse || t.texture || null,
    detail: t.detail || t.detailArray || t.normal || null,
    sizes: t.sizes || t.size || t.tileSize || t.tile || null,
    count: t.count || t.layers || 0
  };
}

// GeoBatch stores the layer index in a Uint8Array.  city.js passes LAYER
// numbers, but interiors.js / dressing.js pass layer *names* as strings, which
// would silently coerce to 0.  This adapter maps names -> LAYER indices.
function makeLayerAdapter(batch, L) {
  const cache = new Map();
  const alias = {
    ceiling_tile: 'plaster', ceiling: 'plaster', tile: 'floor_vinyl', vinyl: 'floor_vinyl',
    rust: 'metal_paint', rusty: 'metal_paint', metal: 'metal_paint', paint: 'metal_paint',
    wood: 'wood_planks', planks: 'wood_planks', cloth: 'fabric', fabric: 'fabric',
    dirt: 'soil', ground: 'soil', grass: 'soil', soil: 'soil', brick: 'brick_red',
    concrete: 'concrete', plaster: 'plaster', stone: 'stone', asphalt: 'asphalt',
    sidewalk: 'sidewalk', pavers: 'pavers', plywood: 'plywood', rubble: 'rubble',
    drywall: 'drywall', roof: 'roof_tar', corrugated: 'corrugated', panel: 'concrete_panel',
    steel: 'steel', glass: 'glass', wood_planks: 'wood_planks', brick_red: 'brick_red',
    metal_paint: 'metal_paint', floor_vinyl: 'floor_vinyl', wall_tile: 'wall_tile',
    concrete_panel: 'concrete_panel', roof_tar: 'roof_tar', asphalt_broken: 'asphalt_broken',
    brick_brown: 'brick_brown'
  };
  function resolve(name) {
    if (typeof name !== 'string') return name;
    let v = cache.get(name);
    if (v !== undefined) return v;
    if (L && L[name] !== undefined) v = L[name];
    else {
      const a = alias[name];
      if (a && L && L[a] !== undefined) v = L[a];
      else v = (L && L.concrete !== undefined) ? L.concrete : 0;
    }
    cache.set(name, v);
    return v;
  }
  return {
    box: function (l) { const a = arguments; batch.box(resolve(l), a[1], a[2], a[3], a[4], a[5], a[6], a[7]); },
    quad: function (l) { const a = arguments; batch.quad(resolve(l), a[1], a[2], a[3], a[4], a[5], a[6]); },
    poly: function (l) { const a = arguments; batch.poly(resolve(l), a[1], a[2], a[3], a[4]); },
    prism: function (l) { const a = arguments; batch.prism(resolve(l), a[1], a[2], a[3], a[4], a[5]); },
    cyl: function (l) { const a = arguments; batch.cyl(resolve(l), a[1], a[2], a[3], a[4], a[5], a[6], a[7]); },
    sweep: function (l) { const a = arguments; batch.sweep(resolve(l), a[1], a[2], a[3], a[4]); },
    geom: function (l) { const a = arguments; batch.geom(resolve(l), a[1], a[2], a[3], a[4]); },
    sign: function () { return batch.sign.apply(batch, arguments); },
    window: function () { return batch.window.apply(batch, arguments); },
    setSigns: function (s) { return batch.setSigns(s); },
    build: function (p, m) { return batch.build(p, m); },
    dispose: function () { return batch.dispose(); }
  };
}

function makeLevel() {
  const L = LEVEL;
  const level = Object.create(L);
  if (!level.bounds) level.bounds = { x0: -62, x1: 62, z0: -86, z1: 84 };
  if (typeof level.groundY !== 'function') level.groundY = function () { return 0; };
  if (typeof level.surface !== 'function') level.surface = function () { return 'asphalt'; };
  if (typeof level.zone !== 'function') level.zone = function () { return 'street'; };
  return level;
}

// ---------------------------------------------------------------------------
// Audio: worker synthesis with main-thread fallback
// ---------------------------------------------------------------------------
function synthWithWorker(sampleRate, onProgress) {
  return new Promise(function (resolve) {
    let worker = null;
    try {
      worker = new Worker(new URL('./audio/worker.js', import.meta.url), { type: 'module' });
    } catch (e) { resolve(null); return; }
    let done = false;
    const finish = function (v) {
      if (done) return;
      done = true;
      try { worker.terminate(); } catch (e) { /* ignore */ }
      resolve(v);
    };
    const timer = setTimeout(function () { finish(null); }, 25000);
    worker.onmessage = function (e) {
      const d = e.data || {};
      if (d.type === 'progress') { if (onProgress) onProgress(d.done / Math.max(1, d.total)); return; }
      if (d.type === 'done') { clearTimeout(timer); finish(d.buffers || null); }
    };
    worker.onerror = function () { clearTimeout(timer); finish(null); };
    try { worker.postMessage({ sampleRate: sampleRate }); } catch (e) { clearTimeout(timer); finish(null); }
  });
}

async function initAudio(onProgress) {
  const audio = new AudioSys(G);
  G.audio = audio;
  if (muteParam) audio.setMute(true);
  const sr = audio.ctx ? audio.ctx.sampleRate : 48000;
  let bufs = null;
  try { bufs = await synthWithWorker(sr, onProgress); } catch (e) { bufs = null; }
  if (bufs && audio.ctx) {
    audio.graph = audio.buildGraph(audio.ctx);
    for (let i = 0; i < bufs.length; i++) {
      const name = bufs[i][0];
      const data = bufs[i][1];
      const b = audio.ctx.createBuffer(1, Math.max(1, data.length), sr);
      if (data.length) b.copyToChannel(data, 0);
      audio.buffers.set(name, b);
    }
    audio.ready = true;
  } else {
    await audio.init(onProgress);
  }
  audio.resume();
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function boot() {
  stage('boot');
  viewCanvas = document.getElementById('view');
  hudCanvas = document.getElementById('hud');
  if (!viewCanvas) throw new Error('Missing #view canvas');
  if (!hudCanvas) throw new Error('Missing #hud canvas');
  // record.mjs reads these off LX after boot; the module-level assignments run
  // before boot() so they would still be null.
  LX.viewCanvas = viewCanvas;
  LX.hudCanvas = hudCanvas;
  // A lost context is fatal during boot (the GPU process died / was reset) and
  // only a message once the game is live.  Registered here so it is armed
  // before the first real GL work, not at stage 14.
  viewCanvas.addEventListener('webglcontextlost', function (e) {
    e.preventDefault();
    if (LX.ready !== true) {
      const name = _stageName || 'boot';
      LX.error = 'context lost during ' + name;
      fail(new Error('The graphics chip ran out of memory or was reset (stage: ' + name + ')'));
    } else {
      showMessage('Graphics context lost. Please reload the page.');
    }
  });

  // 1. WebGL2 -------------------------------------------------------------
  const testCanvas = document.createElement('canvas');
  const gl = testCanvas.getContext('webgl2');
  if (!gl) throw new Error('WebGL 2 is not available. Enable hardware acceleration or try a recent Chrome, Edge, Firefox or Safari.');

  // 2. Renderer -----------------------------------------------------------
  stage('renderer');
  const renderer = new THREE.WebGLRenderer({
    canvas: viewCanvas, antialias: false, alpha: false, stencil: false, depth: true,
    powerPreference: 'high-performance', preserveDrawingBuffer: false
  });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setPixelRatio(1);

  // 3. Quality ------------------------------------------------------------
  preset = pickQuality({ urlQuality: urlQuality, stored: loadStoredQuality(), tex: texParam, scale: scaleParam });
  G = {
    THREE: THREE,
    time: 0, dt: 0, frame: 0, timeScale: 1, recording: false,
    quality: preset.name, qualityPreset: preset,
    rng: new Rng(seedParam !== null ? (parseInt(seedParam, 10) >>> 0) : ((Date.now() ^ 0x9e3779b9) >>> 0)),
    rngFx: new Rng(seedParam !== null ? ((parseInt(seedParam, 10) ^ 0x51ed270b) >>> 0) : ((Date.now() ^ 0x2f6e2b1) >>> 0)),
    events: new Events(),
    renderer: renderer,
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(60, 16 / 9, 0.08, 500),
    state: 'menu', intent: {}, demo: null,
    level: null, physics: null, nav: null, gfx: null, models: null,
    audio: null, fx: null, weather: null, props: null, pickups: null,
    inventory: null, weapons: null, player: null, zombies: null, civilians: null,
    boss: null, heli: null, director: null, mission: null, camCtl: null,
    input: null, touch: null, hud: null, menus: null, city: null, dressing: null,
    interiors: null, placedProps: null, signs: null
  };
  G.manual = manual;
  G.bot = null;
  // record.mjs injects window.LX_AUDIO_LOG before boot; AudioSys reads it in
  // its constructor, so it must be on G before initAudio() runs.
  if (typeof window !== 'undefined' && Array.isArray(window.LX_AUDIO_LOG)) G.audioLog = window.LX_AUDIO_LOG;
  G.camera.position.set(0, 2, 70);
  G.camera.lookAt(0, 1.4, 40);
  LX.G = G;

  // 4. Gfx ---------------------------------------------------------------
  stage('gfx');
  G.gfx = new Gfx(renderer, G.quality, { msaa: preset.msaa });
  G.gfx.setScale(preset.scale);
  G.gfx.aoEnabled = preset.ao;
  G.gfx._setupScene(G);
  G.gfx._ready = true;
  /* The demo and the cine camera need a real light pool for the generator
     floods; make sure the pool exists before the first frame. */
  if (G.gfx.lights && typeof G.gfx.lights.set === 'function') {
    try { G.gfx.lights.set(0, 0, 0, 0, 0, 0, 0, 0); } catch (e) { /* optional */ }
  }

  // 5. Textures + materials ----------------------------------------------
  stage('textures');
  prog(0.06, 'Baking textures');
  await tick();
  const texSize = preset.textureSize;
  const detSize = preset.detailSize;
  const tex = await bakeTextures(renderer, texSize, {
    tick: tick,
    onProgress: function (p) { prog(0.06 + 0.07 * p, 'Building textures'); }
  });
  const det = await bakeDetail(renderer, detSize, {
    tick: tick,
    onProgress: function (p) { prog(0.13 + 0.05 * p, 'Building textures'); }
  });
  await tick();
  const signs = await bakeSigns(renderer);
  const tb = texBundle(tex);
  const albedo = tb.albedo;
  /* Two different arrays: the WORLD layers (asphalt, brick, tile, ...) belong
     to WorldMaterials; the CHARACTER layers (0 SKIN, 1 ROT, 2 FLESH, 3 RIPSTOP
     ... 21 CLOTH) come from bakeDetail() and belong to SurfaceMaterials.  They
     are never interchangeable. */
  const worldDetail = tb.detail || tex;
  const worldSizes = tb.sizes || null;
  const worldCount = tb.count || 0;
  /* bakeDetail() returns the bare RGBA8 array texture; its per-layer tile
     sizes and layer count are the DETAIL_SIZE table exported by textures.js. */
  const charDetail = det;
  const charSizes = DETAIL_SIZE;
  const charCount = DETAIL_SIZE.length;
  G.gfx.world = new WorldMaterials(G.gfx, { albedo: albedo, detail: worldDetail, sizes: worldSizes, count: worldCount }, signs);
  G.gfx.surface = new SurfaceMaterials(G.gfx, charDetail, charSizes, charCount, detSize);
  G.gfx.signs = signs;
  G.gfx.materials = G.gfx.world;
  G.gfx.worldMaterials = G.gfx.world;
  G.signs = signs;
  // Weather reads the shared uniform block from here; it is created before
  // the first frame so the rain shader never sees an undefined uniform.
  if (!G.gfx.fxUniforms) G.gfx.fxUniforms = G.gfx.shared || {};

  // 6. Models -------------------------------------------------------------
  stage('models');
  prog(0.18, 'Loading models');
  await tick();
  G.models = await loadModels(MODEL_NAMES, function (p, name) {
    prog(0.18 + 0.24 * p, 'Loading ' + name);
  });

  // 7. Level + physics + nav ---------------------------------------------
  stage('level');
  prog(0.44, 'Building level');
  await tick();
  G.level = makeLevel();
  G.physics = new PhysWorld(G);
  G.nav = new NavGrid(G);
  const interiors = [];
  if (Array.isArray(LEVEL.interiors)) {
    for (let i = 0; i < LEVEL.interiors.length; i++) {
      const r = LEVEL.interiors[i];
      if (r && r.x0 !== undefined) interiors.push({ min: [r.x0, r.y0 || 0, r.z0], max: [r.x1, r.y1 || 3, r.z1] });
    }
  }
  // Gfx exposes setInteriors() on some builds only; the interior fog / eye
  // adaptation path is optional, so never let a missing hook abort boot.
  if (G.gfx && typeof G.gfx.setInteriors === 'function') {
    try { G.gfx.setInteriors(interiors); } catch (e) { /* optional */ }
  }

  // 8. Fx + audio ---------------------------------------------------------
  stage('audio');
  prog(0.44, 'Preparing effects');
  await tick();
  G.fx = new Fx(G);
  prog(0.46, 'Synthesising audio');
  await tick();
  await initAudio(function (p) { prog(0.46 + 0.06 * p, 'Synthesising audio'); });

  // 9. City + interiors + dressing + props -------------------------------
  stage('city');
  prog(0.54, 'Building city');
  await tick();
  const group = new THREE.Group();
  group.name = 'world';
  G.scene.add(group);
  G.city = buildCity(G, group);
  prog(0.60, 'Building interiors');
  await tick();
  const batch = new GeoBatch(32, signs);
  const ab = makeLayerAdapter(batch, LAYER);
  G.interiors = buildInteriors(G, ab, group);
  prog(0.64, 'Dressing streets');
  await tick();
  G.dressing = buildDressing(G, ab, group);
  ab.build(group, G.gfx.world);
  prog(0.68, 'Placing props');
  await tick();
  G.placedProps = placeProps(G, group);
  G.props = new Props(G);
  G.nav.build();

  // 10. Weather + items ---------------------------------------------------
  stage('weather');
  prog(0.71, 'Starting weather');
  await tick();
  G.weather = new Weather(G);
  G.pickups = new Pickups(G);
  G.inventory = new Inventory(G);
  G.weapons = new Weapons(G);
  // The rain shader needs the shared uniform block; make sure it exists even
  // if the pipeline was built without one.
  if (G.gfx && !G.gfx.fxUniforms) G.gfx.fxUniforms = G.gfx.shared || {};

  // 11. Actors ------------------------------------------------------------
  stage('actors');
  prog(0.75, 'Spawning player');
  await tick();
  G.player = new Player(G);
  G.zombies = new Zombies(G);
  G.zombies.prewarm(12);
  G.civilians = new Civilians(G);
  G.boss = new Boss(G);
  G.heli = new Heli(G);

  // 12. Mission -----------------------------------------------------------
  stage('mission');
  prog(0.82, 'Briefing');
  await tick();
  G.director = new Director(G);
  G.mission = new Mission(G);
  G.camCtl = new CameraCtl(G);

  // 13. Input / UI --------------------------------------------------------
  stage('input');
  prog(0.86, 'Wiring input');
  await tick();
  G.input = new Input(G, viewCanvas);
  G.touch = new TouchControls(G, G.input);
  G.hud = new Hud(G, hudCanvas);
  // The touch layer owns the device switch and has already told the input
  // whether touch is active; make sure the flag and the lock agree with it.
  if (G.touch) G.input.setTouchActive(!!G.touch.active);
  const hooks = {
    onStart: function () { startMission(); },
    onDemo: function () { startDemo(); },
    onResume: function () { resumeGame(); },
    onRestart: function () { if (G.state === 'won') restartFull(); else restartCheckpoint(); },
    onQuit: function () { quitToTitle(); }
  };
  G.menus = new Menus(G, hooks);
  menus = G.menus;
  menus.settings.quality = G.quality;
  menus._syncSettings();
  menus._apply(false);
  saveStoredQuality(G.quality);

  // 14. Sizing ------------------------------------------------------------
  stage('sizing');
  onResize();
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', function () {
    // Demo and bot modes are unattended: never pause on tab hide.
    if (document.hidden && G.state === 'play' && !manual && !G.demo && !G.bot) pauseGame();
  });
  const fsBtn = document.querySelector('[data-act="fullscreen"]');
  if (fsBtn) fsBtn.addEventListener('click', toggleFullscreen);

  // 15. Events ------------------------------------------------------------
  stage('events');
  G.events.on('lock', function (locked) {
    if (locked) hadLock = true;
    else if (hadLock && G.state === 'play' && !manual && !G.demo && !G.bot) { hadLock = false; pauseGame(); }
  });
  G.events.on('playerDeath', function () {
    G._deathT = 0; G._deathMenuShown = false; G._deathCause = 'Killed in action';
    if (G.state !== 'dead') { G.state = 'dead'; markStateChange(); }
  });
  G.events.on('win', function () {
    G._winT = 0; G._winMenuShown = false; G._victoryStats = computeVictoryStats();
    if (G.state !== 'won') { G.state = 'won'; markStateChange(); }
  });
  G.events.on('bossDeath', function () { G.timeScale = 0.25; G._slowT = 3.0; });

  // 16. Warm-up -----------------------------------------------------------
  stage('warmup');
  prog(0.90, 'Compiling shaders');
  await tick();
  try { G.camCtl.update(0.016); } catch (e) { /* ignore */ }
  try {
    if (typeof renderer.compileAsync === 'function') {
      // Parallel shader compilation: never block boot longer than 20 s on it.
      await Promise.race([
        renderer.compileAsync(G.scene, G.camera),
        new Promise(function (resolve) { setTimeout(resolve, 20000); })
      ]);
    } else {
      renderer.compile(G.scene, G.camera);
    }
  } catch (e) { console.warn('[LX] compile', e); }
  await tick();
  try {
    G.dt = 1 / 60; G.time = 0; G.frame = 0;
    G.gfx.render(G);
  } catch (e) { console.warn('[LX] warm-up render', e); }
  // Demo mode is driven by the demo clock; make sure the demo module is
  // imported before the first frame so seekSegment() is available.
  if (demoParam && !G.demo) {
    try { await import('./demo/demo.js'); } catch (e) { /* demo optional */ }
  }

  // 17. Ready -------------------------------------------------------------
  stage('ready');
  prog(0.98, 'Ready');
  await tick();
  stage('done');
  LX.ready = true;
  document.documentElement.dataset.ready = '1';
  if (autoStart || botParam) {
    startMission();
    if (stageParam !== null) { const s = parseInt(stageParam, 10); if (s >= 0) G.mission.stageJump(s); }
    if (botParam) startBot();
  } else if (demoParam) {
    startDemo();
  } else {
    G.state = 'menu';
    G.camCtl.setMode('menu');
    menus.showTitle();
  }
  /* One sync after the state has been chosen, so the controls are correct from
     the very first frame (and in manual mode, where no loop runs). */
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
  // The boot screen fades out only now: the title / demo / mission is up.
  const api = bootApi();
  if (api && typeof api.done === 'function') { try { api.done(); } catch (e) { /* ignore */ } }
  if (!manual) startLoop();
}

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------
function startLoop() {
  if (running || manual) return;
  running = true;
  lastTime = 0;
  rafId = requestAnimationFrame(frame);
}

function frame(now) {
  if (!running) return;
  rafId = requestAnimationFrame(frame);
  if (!lastTime) lastTime = now;
  let delta = (now - lastTime) / 1000;
  lastTime = now;
  if (!(delta > 0)) delta = 1 / 60;
  if (delta > 0.1) delta = 0.1;
  adapt(delta);
  let n = 1;
  if (delta > 1 / 30) n = Math.min(3, Math.ceil(delta / (1 / 30)));
  const sub = delta / n;
  for (let i = 0; i < n; i++) step(sub);
  render();
}

function adapt(dtReal) {
  if (manual || G.recording) return;
  frameTimes.push(dtReal * 1000);
  if (frameTimes.length > 30) frameTimes.shift();
  adaptT += dtReal;
  if (adaptT < 1.0) return;
  adaptT = 0;
  let sum = 0;
  for (let i = 0; i < frameTimes.length; i++) sum += frameTimes[i];
  const avg = sum / Math.max(1, frameTimes.length);
  if (avg > 20) {
    if (G.gfx.scale > 0.6) G.gfx.setScale(Math.max(0.6, G.gfx.scale - 0.1));
    else if (G.gfx.aoEnabled) G.gfx.aoEnabled = false;
    else if (G.gfx.sun && G.gfx.sun.castShadow) G.gfx.sun.castShadow = false;
  } else if (avg < 14) {
    if (G.gfx.sun && !G.gfx.sun.castShadow) G.gfx.sun.castShadow = true;
    else if (!G.gfx.aoEnabled) G.gfx.aoEnabled = true;
    else if (G.gfx.scale < preset.scale) G.gfx.setScale(Math.min(preset.scale, G.gfx.scale + 0.05));
  }
}

function step(rawDt) {
  if (G.timeScale !== 1) {
    G._slowT = (G._slowT || 0) - rawDt;
    if (G._slowT <= 0) G.timeScale = 1;
  }
  const dt = rawDt * G.timeScale;
  // Demo mode owns the clock and the whole tick.  demo.update() advances the
  // demo clock by dt exactly once and produces the bot intent; demo.advance()
  // ticks the world with it (and stamps G.time = demo time for the audio log).
  if (G.demo && G.demo.active) {
    G.demo.update(dt);
    G.intent = G.demo.intent || G.intent;
    if (G.demo.active) G.demo.advance(dt);
    if (G.demo.done && !manual) quitToTitle();
    return;
  }
  G.dt = dt;
  G.time += dt;
  G.frame++;
  let intent;
  if (G.bot) { G.bot.update(dt); intent = G.bot.intent; }
  else intent = G.input.sample(dt);
  G.intent = intent;
  const st = G.state;
  /* Pause is a UI-level action, so it is handled here -- after the intent has
     been sampled from the real input layer (never from the bot or the demo)
     and before any system is ticked.  While paused the world is not stepped,
     but the input is still sampled every frame so Esc / P can resume. */
  if (st === 'play' || st === 'paused') {
    if (intent && intent.pausePressed && pauseGuardElapsed()) {
      if (st === 'play') pauseGame();
      else resumeFromPause();
      return;
    }
  }
  if (st === 'play') {
    /* The controls are only visible while they can be used.  This is here (and
       not only in the rAF loop) so the manual test hook LX.step() keeps them in
       sync with the world. */
    if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
    G.player.update(dt, intent);
    G.weapons.update(dt, intent);
    G.zombies.update(dt);
    G.civilians.update(dt);
    G.boss.update(dt);
    G.props.update(dt);
    G.pickups.update(dt);
    G.director.update(dt);
    G.mission.update(dt);
    G.heli.update(dt);
    G.camCtl.update(dt);
    G.city.update(dt, G.time);
    G.dressing.update(dt, G.time);
    safe('fx', function () { G.fx.update(dt); });
    safe('weather', function () { G.weather.update(dt); });
    safe('audio', function () { G.audio.update(dt); });
    safe('hud', function () { G.hud.update(dt); });
  } else if (st === 'menu') {
    G.camCtl.update(dt);
    G.city.update(dt, G.time);
    G.dressing.update(dt, G.time);
    G.civilians.update(dt);
    G.props.update(dt);
    G.pickups.update(dt);
    safe('fx', function () { G.fx.update(dt); });
    safe('weather', function () { G.weather.update(dt); });
    safe('audio', function () { G.audio.update(dt); });
    safe('hud', function () { G.hud.update(dt); });
  } else if (st === 'dead') {
    G.player.update(dt, intent);
    G.camCtl.update(dt);
    G.city.update(dt, G.time);
    G.dressing.update(dt, G.time);
    safe('fx', function () { G.fx.update(dt); });
    safe('weather', function () { G.weather.update(dt); });
    safe('audio', function () { G.audio.update(dt); });
    safe('hud', function () { G.hud.update(dt); });
    G._deathT = (G._deathT || 0) + dt;
    if (G._deathT > 2.5 && !G._deathMenuShown) {
      G._deathMenuShown = true;
      try { G.menus.showDeath(G._deathCause || 'unknown'); } catch (e) { /* ignore */ }
      G.input.exitLock();
    }
  } else if (st === 'won') {
    G.camCtl.update(dt);
    G.city.update(dt, G.time);
    G.dressing.update(dt, G.time);
    safe('fx', function () { G.fx.update(dt); });
    safe('weather', function () { G.weather.update(dt); });
    safe('audio', function () { G.audio.update(dt); });
    safe('hud', function () { G.hud.update(dt); });
    G._winT = (G._winT || 0) + dt;
    if (G._winT > 1.5 && !G._winMenuShown) {
      G._winMenuShown = true;
      try { G.menus.showVictory(G._victoryStats || {}); } catch (e) { /* ignore */ }
      G.input.exitLock();
    }
  } else if (st === 'paused') {
    /* Nothing in the world advances while paused, but the input must keep
       being sampled (it is, above) and the pause screen needs its own tick so
       its buttons / settings stay live. */
    safe('hud', function () { G.hud.update(dt); });
    if (G.menus && typeof G.menus.update === 'function') safe('menus', function () { G.menus.update(dt); });
  }
  /* The controls must hide over every non-play screen (pause, death, victory,
     title) and reappear on resume, including in manual mode where no rAF loop
     runs.  sync() is a no-op when nothing changed. */
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
}

function render() {
  if (!G || !G.gfx || !G.hud) return;
  /* The touch layer is synced here as well as in step(): the manual test hook
     (LX.step / LX.render) and the menu states never run the play branch, but
     the controls must still hide over a menu and reappear on resume. */
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
  /* Lightning decay lives in Gfx.render(): it is driven by the simulated
     clock (G.time) so the demo's 30 Hz tick and a paused/seeking clock both
     decay at the same rate. Nothing to do here but draw. */
  G.gfx.render(G);
  G.hud.draw();
}

// ---------------------------------------------------------------------------
// Sizing
// ---------------------------------------------------------------------------
function onResize() {
  if (!G || !G.gfx) return;
  let w, h, dpr;
  if (fixedSize) {
    w = fixedSize.w; h = fixedSize.h; dpr = 1;
    viewCanvas.width = w; viewCanvas.height = h;
    viewCanvas.style.width = '100%'; viewCanvas.style.height = '100%';
    hudCanvas.style.width = '100%'; hudCanvas.style.height = '100%';
  } else {
    const cw = Math.max(2, window.innerWidth || 1280);
    const ch = Math.max(2, window.innerHeight || 720);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.round(cw * dpr); h = Math.round(ch * dpr);
    viewCanvas.width = w; viewCanvas.height = h;
    viewCanvas.style.width = cw + 'px'; viewCanvas.style.height = ch + 'px';
  }
  G.renderer.setSize(w, h, false);
  G.gfx.setSize(w, h);
  if (G.camera) { G.camera.aspect = w / h; G.camera.updateProjectionMatrix(); }
  if (G.hud) G.hud.resize(fixedSize ? w : Math.round(w / dpr), fixedSize ? h : Math.round(h / dpr), dpr);
}

// ---------------------------------------------------------------------------
// State transitions
// ---------------------------------------------------------------------------
function placePlayerAtStart() {
  const p = G.player;
  if (!p) return;
  const gy = G.physics ? G.physics.ground(1.5, 76) : 0;
  p.pos.set(1.5, gy, 76);
  p.vel.set(0, 0, 0);
  p.yaw = Math.PI; p.aimYaw = Math.PI; p.aimPitch = 0;
  p.rig.root.position.copy(p.pos);
  p.rig.root.rotation.set(0, p.yaw, 0);
  p.rig.solve();
}

function revivePlayer() {
  const p = G.player;
  if (!p) return;
  p.dead = false;
  p.mode = 'ground';
  p.hp = p.maxHp;
  p.vel.set(0, 0, 0);
  p.ragdoll = null;
  p.grabbedBy = null;
  p.carrying = null;
  p.healing = false;
  p.meleeActive = false;
  p.grenadeActive = false;
  p.putdown = null;
  p.climb = null;
  p.ladder = null;
  p.invulnerable = false;
  p.stamina = 100;
  p.hurt = 0;
  p.flinch = 0;
  p.rig.reset();
  p.rig.root.visible = true;
  if (!p.rig.root.parent) G.scene.add(p.rig.root);
  if (p.anim && p.anim.setBodyHidden) p.anim.setBodyHidden(false);
  placePlayerAtStart();
}

function startMission() {
  if (!G) return;
  G.state = 'play';
  markStateChange();
  G._deathT = 0; G._deathMenuShown = false; G._winT = 0; G._winMenuShown = false;
  G.timeScale = 1;
  if (G.menus) G.menus.hide();
  if (G.camCtl) G.camCtl.setMode('follow');
  if (G.audio) { G.audio.resume(); G.audio.music('music_tension'); }
  if (G.mission) G.mission.setStage(0, true);
  revivePlayer();
  /* The controls must be in their final state before the lock is requested:
     on a phone the lock must never be taken at all. */
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
  if (!manual && !botParam && !demoParam && G.input) G.input.requestLock();
}

function resumeGame() {
  if (!G || G.state !== 'paused') return;
  G.state = 'play';
  markStateChange();
  if (G.menus) G.menus.hide();
  if (G.audio) G.audio.resume();
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
  if (!manual && G.input) G.input.requestLock();
}

// Esc / P while the pause screen (or one of its sub-screens) is up.  On a
// sub-screen the press goes back to the pause screen instead of resuming.
function resumeFromPause() {
  if (!G || G.state !== 'paused') return;
  const m = G.menus;
  if (m && m.isSubScreen && m.isSubScreen()) {
    if (typeof m.closeSubScreen === 'function') m.closeSubScreen();
    else if (typeof m.showPause === 'function') m.showPause();
    markStateChange();
    return;
  }
  resumeGame();
}

function pauseGame() {
  if (!G || G.state !== 'play') return;
  G.state = 'paused';
  markStateChange();
  if (G.menus) G.menus.showPause();
  if (G.input) G.input.exitLock();
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
}

function restartCheckpoint() {
  if (!G) return;
  if (G.mission) G.mission.restart();
  revivePlayer();
  G.state = 'play';
  markStateChange();
  G._deathT = 0; G._deathMenuShown = false; G._winT = 0; G._winMenuShown = false;
  G.timeScale = 1;
  if (G.menus) G.menus.hide();
  if (G.camCtl) G.camCtl.setMode('follow');
  if (G.audio) G.audio.resume();
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
  if (!manual && G.input) G.input.requestLock();
}

function restartFull() {
  if (!G) return;
  if (G.mission) G.mission.stageJump(0);
  revivePlayer();
  G.state = 'play';
  markStateChange();
  G._deathT = 0; G._deathMenuShown = false; G._winT = 0; G._winMenuShown = false;
  G.timeScale = 1;
  if (G.menus) G.menus.hide();
  if (G.camCtl) G.camCtl.setMode('follow');
  if (G.audio) G.audio.resume();
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
  if (!manual && G.input) G.input.requestLock();
}

function quitToTitle() {
  if (!G) return;
  G.state = 'menu';
  markStateChange();
  G.timeScale = 1;
  if (G.camCtl) G.camCtl.setMode('menu');
  if (G.menus) G.menus.showTitle();
  if (G.input) G.input.exitLock();
  if (G.touch && typeof G.touch.sync === 'function') G.touch.sync();
}

function startBot() {
  if (!G || G.bot) return G ? G.bot : null;
  const bot = new Bot(G);
  G.bot = bot;
  LX.bot = bot;
  if (G.input && typeof G.input.setBot === 'function') {
    G.input.setBot(function () { return bot.intent; });
  }
  // Drive the full-mission autopilot generator one frame per Bot.update().
  bot.startAutoplay();
  return bot;
}

async function startDemo() {
  if (!G) return null;
  if (G.demo) {
    if (typeof G.demo.start === 'function') G.demo.start();
    return G.demo;
  }
  // Boot and record.mjs can both ask for the demo in the same tick; share one
  // promise so the HUD overlay / input bot are never installed twice.
  if (demoStarting) return demoStarting;
  demoStarting = (async function () {
    try {
      const mod = await import('./demo/demo.js');
      const Demo = mod.Demo || mod.default;
      if (Demo) {
        G.state = 'play';
        if (G.menus) G.menus.hide();
        if (G.camCtl) G.camCtl.setMode('follow');
        const d = new Demo(G);
        G.demo = d;
        markStateChange();
        if (typeof d.start === 'function') d.start();
        if (!manual) startLoop();
        return d;
      }
    } catch (e) {
      console.warn('[LX] demo unavailable, starting mission', e);
    }
    startMission();
    return null;
  })();
  return demoStarting;
}

function computeVictoryStats() {
  const m = G.mission, w = G.weapons;
  const time = m ? m.totalTime : 0;
  const kills = m ? m.stats.kills : 0;
  const shots = w ? w.stats.shots : 0;
  const hits = w ? w.stats.hits : 0;
  const accuracy = shots > 0 ? hits / shots : 0;
  const headshots = w ? w.stats.headshots : 0;
  const civs = G.civilians ? G.civilians.savedCount : 0;
  return { time: time, kills: kills, accuracy: accuracy, headshots: headshots, civilians: civs };
}

function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
    } else if (document.exitFullscreen) document.exitFullscreen();
  } catch (e) { /* ignore */ }
}

function showMessage(text) {
  let el = document.getElementById('lx-message');
  if (!el) {
    el = document.createElement('div');
    el.id = 'lx-message';
    el.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:9999;' +
      'background:rgba(8,10,13,.9);color:#e8e4dc;font:600 16px/1.4 system-ui,sans-serif;' +
      'padding:18px 26px;border:1px solid #e8a33d;border-radius:4px;max-width:80vw;text-align:center';
    document.body.appendChild(el);
  }
  el.textContent = text;
}

function fail(err) {
  const stack = err && err.stack ? err.stack : String(err);
  LX.error = stack;
  console.error('[LX] boot failed:', err);
  const msg = err && err.message ? err.message : String(err);
  const api = bootApi();
  if (api && typeof api.fail === 'function') {
    // The static boot screen reports the failure itself.
    try { api.fail(stack || msg); } catch (e) { /* ignore */ }
  } else {
    if (menus) { try { menus.showLoading(0, 'Error: ' + msg); } catch (e) { /* ignore */ } }
    showMessage('Failed to start: ' + msg);
  }
  document.documentElement.dataset.ready = 'error';
}

// ---------------------------------------------------------------------------
// Public test hooks
// ---------------------------------------------------------------------------
LX.step = function (dt, n) {
  dt = (typeof dt === 'number' && dt > 0) ? dt : 1 / 60;
  n = (typeof n === 'number' && n > 0) ? n : 1;
  for (let i = 0; i < n; i++) step(dt);
  if (G && G.touch && typeof G.touch.sync === 'function') G.touch.sync();
};
LX.render = function () { render(); };
LX.hudCanvas = hudCanvas;
LX.viewCanvas = viewCanvas;
LX.startMission = function () { startMission(); };
LX.startDemo = function () { return startDemo(); };
LX.startBot = function () { return startBot(); };

// ---------------------------------------------------------------------------
// Go
// ---------------------------------------------------------------------------
boot().catch(fail);

/* NOTES — real contradictions found while integrating
   1. world/city.js creates and *builds* its own GeoBatch internally, then
      returns it spent (buffers nulled).  main therefore uses a second shared
      GeoBatch for buildInteriors + buildDressing and builds that once.
   2. world/interiors.js and world/dressing.js pass layer *names* ('plaster',
      'ceiling_tile', ...) to GeoBatch, whose VBuf stores the layer in a
      Uint8Array.  city.js passes LAYER numbers.  main wraps the shared batch
      in makeLayerAdapter() to map names -> LAYER indices (with fallbacks for
      names LAYER does not define, e.g. ceiling_tile -> plaster).
   3. gfx/pipeline.js Gfx.shared exposes uBoxA/uBoxB/uBoxN (min/max semantics,
      8 boxes) while gfx/materials.js INTERIOR_GLSL expects uBoxA/uBoxB/
      uBoxCount (centre+half-extent semantics, 16 boxes).  main calls
      Gfx.setInteriors() for the fog/eye-adaptation path and leaves the
      material uBoxCount at 0 (no interior darkening in world materials).
   4. ui/menus.js _apply() overwrites G.quality from localStorage.  main
      re-syncs menus.settings.quality to the device-picked preset after
      construction so the renderer and every system agree.
   5. player/player.js has no snapshot()/restore(); mission.checkpoint()
      therefore stores null for the player.  main revives the player explicitly
      (revivePlayer) on checkpoint restart instead of relying on restore.
   6. gfx/materials.js WorldMaterials has no .metal; dressing.js already falls
      back to .cable, so no alias is required.
   7. Pause is a UI action, not a world action: step() handles intent.pausePressed
      after sampling the real input (never the bot / demo intent) and before any
      system is ticked.  While paused the world is skipped but the input is still
      sampled, so Esc / P resumes.  pauseGuardElapsed() (250 ms of real time after
      any state change) stops the Esc that leaves pointer lock -- which pauses via
      pointerlockchange -- from instantly resuming on the same press.
*/
