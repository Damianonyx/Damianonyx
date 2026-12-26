// src/main.js
// Miami Velocity — application entry point.
// Boots the renderer, builds the procedural city step by step, owns the
// fixed-step simulation loop, the race/demo/replay state machine, the HUD,
// audio, post-processing, adaptive resolution and the automated-test hooks.

import * as THREE from 'three';
import { clamp, lerp, damp, wrapAngle, makeRng } from './util.js';
import { TRACK } from './track.js';
import { Race } from './race.js';
import { DEMO_LENGTH } from './demo.js';
import { createTextures } from './textures.js';
import { createMaterials, UNI } from './materials.js';
import { Batch } from './geo.js';
import { buildSky } from './sky.js';
import { buildOcean } from './ocean.js';
import { buildRoad } from './road.js';
import { buildBuildings } from './buildings.js';
import { buildPalms } from './palms.js';
import { buildProps, buildObstacles, setStartLights } from './props.js';
import { buildPeople } from './people.js';
import { buildBeach } from './beach.js';
import { createCar } from './carmodel.js';
import { createFx } from './fx.js';
import { ChaseCamera } from './camera.js';
import { createPost } from './post.js';
import { GameAudio } from './audio.js';
import { Hud } from './hud.js';
import { Input } from './input.js';

// ---------------------------------------------------------------------------
// constants
// ---------------------------------------------------------------------------
const SIM_DT = 1 / 120;
const MAX_FRAME_DT = 0.1;
const STAGE_ASPECT = 16 / 9;
const MAX_INTERNAL_W = 1920;
const MAX_INTERNAL_H = 1080;
const SNAPSHOT_CHUNK_SIZE = 600;      // 10 s at 60 Hz
const REPLAY_MIN_SNAPSHOTS = 120;     // 2 s

// ---------------------------------------------------------------------------
// globals
// ---------------------------------------------------------------------------
let renderer = null;
let scene = null;
let camera = null;
let chaseCam = null;
let post = null;
let hud = null;
let input = null;
let audio = null;
let fx = null;
let batch = null;
let tex = null;
let mats = null;
let ctx = null;
let sun = null;
let sunLight = null;
let cubeCamera = null;
let cubeRenderTarget = null;

let stage = null;
let canvas = null;
let stageW = 1920;
let stageH = 1080;
let dpr = 1;
let internalW = 1920;
let internalH = 1080;
let adaptiveScale = 1;
let adaptiveEnabled = true;

let frameTimeSum = 0;
let frameTimeCount = 0;
let lastRaiseTime = 0;
let lastFailedRaise = 0;
let pendingRaiseCheck = false;
let adaptiveFrames = 0;
let adaptiveLastMode = null;

let accumulator = 0;
let simTime = 0;
let renderTime = 0;
let lastTime = 0;
let rafId = null;
let running = false;

let mode = 'menu';
let overlay = null; // 'paused' | 'results'
let race = null;
let carModels = [];
let world = {};
let worldUpdaters = [];
let focus = { x: 0, z: 0 };
let currentInput = null;
let zeroInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false, respawn: false };

let hitFlash = 0;
let raceFinishHandled = false;
let demoResultsShown = false;

let cameraMode = 'chase';
const cameraModes = ['chase', 'close', 'tv', 'orbit'];
let cameraModeIndex = 0;

let liveEnvFace = 0;
let liveEnvFrame = 0;
let liveEnvHidden = [];
let liveEnvPrevVis = [];
let liveEnvCarPrev = [];

let recording = false;
let snapshotStride = 0;
let snapshotCounter = 0;
let replayCount = 0;
let snapshotChunks = [];
let snapshotCurrent = null;
let snapshotCurrentCount = 0;
let replayData = null;
let replayTime = 0;
let replayPlaying = false;
let replayAutoCam = false;
let replayCamTimer = 0;
let goTime = null;
let snapshotTimes = [];

let quality = { level: 2, shadow: 2048, density: 1 };
let settings = { difficulty: 1, quality: 'auto', music: true, sound: true };
let bestLap = 0;

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------
function nextFrame() {
  return new Promise((r) => setTimeout(r, 0));
}

function setLoading(pct, text) {
  const bar = document.getElementById('loading-bar');
  const txt = document.getElementById('loading-text');
  if (bar) bar.style.width = pct + '%';
  if (txt) txt.textContent = text;
}

function hideLoading() {
  const el = document.getElementById('loading');
  if (el) el.style.display = 'none';
}

function showNogl() {
  const el = document.getElementById('nogl');
  if (el) el.classList.remove('hidden');
  hideLoading();
}

function setButtonText(id, text) {
  const btn = document.getElementById(id);
  if (!btn) return;
  const main = btn.querySelector('.btn-main');
  if (main) main.textContent = text;
}

function hideMenu() {
  const el = document.getElementById('menu');
  if (el) el.classList.add('hidden');
}

function showMenuOverlay() {
  const el = document.getElementById('menu');
  if (el) el.classList.remove('hidden');
}

function hideResults() {
  const el = document.getElementById('results');
  if (el) el.classList.add('hidden');
}

function hidePause() {
  const el = document.getElementById('pause');
  if (el) el.classList.add('hidden');
}

function showResultsOverlay() {
  const el = document.getElementById('results');
  if (el) el.classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// stage / body state classes
// ---------------------------------------------------------------------------
const MODE_NAMES = ['menu', 'race', 'demo', 'replay'];

function isCoarsePointer() {
  try { return window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; }
}

// Keeps #stage and document.body in sync with the current mode and with the
// presence of a blocking overlay (menu, pause, results). #touch lives outside
// #stage, hence the body classes.
function setStageClasses() {
  if (!stage) stage = document.getElementById('stage');
  const overlayOpen = mode === 'menu' || overlay === 'paused' || overlay === 'results';
  const modeClass = 'mode-' + mode;
  const targets = [stage, document.body];
  for (let i = 0; i < targets.length; i++) {
    const el = targets[i];
    if (!el || !el.classList) continue;
    el.classList.toggle('overlay-open', overlayOpen);
    for (let j = 0; j < MODE_NAMES.length; j++) {
      const c = 'mode-' + MODE_NAMES[j];
      el.classList.toggle(c, c === modeClass);
    }
  }
}

// ---------------------------------------------------------------------------
// settings / persistence
// ---------------------------------------------------------------------------
function loadSettings() {
  try {
    const raw = localStorage.getItem('mv-settings');
    if (raw) {
      const o = JSON.parse(raw);
      if (o && typeof o === 'object') {
        if (typeof o.difficulty === 'number') settings.difficulty = o.difficulty;
        if (typeof o.quality === 'string') settings.quality = o.quality;
        if (typeof o.music === 'boolean') settings.music = o.music;
        if (typeof o.sound === 'boolean') settings.sound = o.sound;
      }
    }
    const b = localStorage.getItem('mv-bestlap');
    if (b) bestLap = parseFloat(b) || 0;
  } catch (e) { /* ignore */ }
}

function saveSettings() {
  try { localStorage.setItem('mv-settings', JSON.stringify(settings)); } catch (e) { /* ignore */ }
}

function saveBestLap() {
  try { localStorage.setItem('mv-bestlap', String(bestLap)); } catch (e) { /* ignore */ }
}

function difficultyToSelect(d) {
  if (d <= 0.85) return 'rookie';
  if (d >= 1.15) return 'legend';
  return 'pro';
}

function selectToDifficulty(v) {
  if (v === 'rookie') return 0.8;
  if (v === 'legend') return 1.2;
  return 1;
}

// ---------------------------------------------------------------------------
// renderer / scene
// ---------------------------------------------------------------------------
function setupRenderer() {
  canvas = document.getElementById('view');
  if (!canvas) throw new Error('canvas #view missing');
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance'
    });
  } catch (e) {
    console.error('WebGLRenderer creation failed', e);
    showNogl();
    throw e;
  }
  if (!renderer.capabilities.isWebGL2) {
    showNogl();
    throw new Error('WebGL2 required');
  }
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = false;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
}

function setupScene() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(58, STAGE_ASPECT, 0.1, 2000);

  sun = new THREE.Vector3(-0.55, 0.62, -0.42).normalize();

  // The sun (a shadow-casting DirectionalLight) and the hemisphere light are
  // created by buildSky(); main only keeps a reference to world.sky.sunLight.
  sunLight = null;

  chaseCam = new ChaseCamera(camera);
  batch = new Batch();

  ctx = {
    scene,
    track: TRACK,
    tex: null,
    mats: null,
    batch,
    rng: makeRng(1),
    sun,
    quality,
    renderer,
    camera
  };
}

function setupInput() {
  const touchRoot = document.getElementById('touch');
  input = new Input(canvas, touchRoot);
  input.onAction(handleAction);
}

function setupHud() {
  const root = document.getElementById('hud');
  hud = new Hud(root, TRACK);
  hud.show(false);
}

function setupAudio() {
  audio = new GameAudio();
  audio.setMusic(settings.music);
  audio.setMuted(!settings.sound);
}

function setupLiveEnv() {
  cubeRenderTarget = new THREE.WebGLCubeRenderTarget(128, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter
  });
  cubeCamera = new THREE.CubeCamera(0.5, 420, cubeRenderTarget);
  // CubeCamera children start with an identity orientation; without this the
  // six faces all look down +Z and the reflection is garbage.
  cubeCamera.coordinateSystem = renderer.coordinateSystem;
  cubeCamera.updateCoordinateSystem();
  scene.add(cubeCamera);
}

// Objects that must never appear in the cheap live reflection cube: small
// props, people, fx, cars and any group. Built once after the world, the car
// models and the fx system exist.
function buildLiveEnvHidden() {
  liveEnvHidden = [];
  if (!scene) return;
  const children = scene.children;
  for (let i = 0; i < children.length; i++) {
    const o = children[i];
    if (o === cubeCamera) continue;
    if (o.isLight) continue;
    const keep = (o.isMesh && !o.isInstancedMesh) ||
      (o.isInstancedMesh && o.castShadow && o.count < 80);
    if (!keep) liveEnvHidden.push(o);
  }
}

function setupPost() {
  post = createPost(renderer, scene, camera, quality);
}

// ---------------------------------------------------------------------------
// world building
// ---------------------------------------------------------------------------
function buildModule(name, fn, seed) {
  ctx.rng = makeRng(seed);
  try {
    return fn(ctx);
  } catch (e) {
    console.error('[MiamiVelocity] ' + name + ' failed:', e);
    return null;
  }
}

function collectUpdaters() {
  worldUpdaters = [];
  const names = ['sky', 'road', 'ocean', 'buildings', 'palms', 'props', 'people', 'beach'];
  for (let i = 0; i < names.length; i++) {
    const mod = world[names[i]];
    if (mod && typeof mod.update === 'function') worldUpdaters.push(mod);
  }
}

async function buildWorld() {
  setLoading(5, 'Textures…');
  await nextFrame();
  tex = createTextures(renderer);
  ctx.tex = tex;

  setLoading(10, 'Materials…');
  await nextFrame();
  mats = createMaterials(tex);
  ctx.mats = mats;

  setLoading(15, 'Sky…');
  await nextFrame();
  world.sky = buildModule('sky', buildSky, 101);
  sunLight = (world.sky && world.sky.sunLight) || null;

  setLoading(22, 'Road…');
  await nextFrame();
  world.road = buildModule('road', buildRoad, 102);

  setLoading(30, 'Ocean…');
  await nextFrame();
  world.ocean = buildModule('ocean', buildOcean, 103);

  setLoading(38, 'Buildings…');
  await nextFrame();
  world.buildings = buildModule('buildings', buildBuildings, 104);

  setLoading(46, 'Palms…');
  await nextFrame();
  world.palms = buildModule('palms', buildPalms, 105);

  setLoading(54, 'Props…');
  await nextFrame();
  world.props = buildModule('props', buildProps, 106);

  setLoading(62, 'People…');
  await nextFrame();
  world.people = buildModule('people', buildPeople, 107);

  setLoading(70, 'Beach…');
  await nextFrame();
  world.beach = buildModule('beach', buildBeach, 108);

  setLoading(78, 'Obstacles…');
  await nextFrame();
  world.obstacles = buildModule('obstacles', buildObstacles, 109);

  setLoading(84, 'Flushing geometry…');
  await nextFrame();
  batch.flush(scene, mats);
  collectUpdaters();

  setLoading(90, 'Effects…');
  await nextFrame();
  ctx.rng = makeRng(200);
  fx = createFx(ctx);
}

// ---------------------------------------------------------------------------
// layout / quality / adaptive resolution
// ---------------------------------------------------------------------------
function layout() {
  if (!stage) stage = document.getElementById('stage');
  if (!stage) return;
  const winW = window.innerWidth || 1920;
  const winH = window.innerHeight || 1080;
  let w = winW;
  let h = w / STAGE_ASPECT;
  if (h > winH) {
    h = winH;
    w = h * STAGE_ASPECT;
  }
  stageW = Math.max(2, w);
  stageH = Math.max(2, h);
  // Portrait phones: the 16:9 stage sits at the very top (below the notch) so
  // the touch controls can use the free space underneath it.
  const portrait = winH > winW * 1.15 && isCoarsePointer();
  document.body.classList.toggle('portrait', portrait);
  document.body.style.setProperty('--stage-h', stageH + 'px');
  stage.style.position = 'absolute';
  stage.style.width = stageW + 'px';
  stage.style.height = stageH + 'px';
  if (portrait) {
    stage.style.left = '0px';
    stage.style.top = 'env(safe-area-inset-top, 0px)';
  } else {
    stage.style.left = ((winW - stageW) / 2) + 'px';
    stage.style.top = ((winH - stageH) / 2) + 'px';
  }
  stage.style.transform = 'none';
  stage.style.setProperty('--u', (stageW / 1920) + 'px');
  dpr = window.devicePixelRatio || 1;
  applySize();
  setStageClasses();
}

function applySize() {
  if (!renderer) return;
  const baseW = Math.min(MAX_INTERNAL_W, Math.round(stageW * dpr));
  let baseH = Math.round(baseW * 9 / 16);
  if (baseH > MAX_INTERNAL_H) baseH = MAX_INTERNAL_H;
  internalW = Math.max(2, Math.round(baseW * adaptiveScale));
  internalH = Math.max(2, Math.round(baseH * adaptiveScale));
  renderer.setSize(internalW, internalH, false);
  if (post) post.setSize(internalW, internalH);
  if (camera) {
    camera.aspect = internalW / internalH;
    camera.updateProjectionMatrix();
  }
}

function applyQuality(level) {
  quality.level = level;
  quality.shadow = level >= 2 ? 2048 : level >= 1 ? 1024 : 512;
  quality.density = level >= 2 ? 1 : level >= 1 ? 0.7 : 0.45;
  if (post) post.setQuality(level);
  if (sunLight && sunLight.shadow) {
    sunLight.shadow.mapSize.set(quality.shadow, quality.shadow);
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
  }
}

function applyQualitySetting() {
  if (settings.quality === 'auto') {
    let coarse = false;
    try { coarse = window.matchMedia('(pointer: coarse)').matches; } catch (e) { /* ignore */ }
    applyQuality(coarse ? 1 : 2);
  } else {
    const lvl = settings.quality === 'high' ? 2 : settings.quality === 'medium' ? 1 : 0;
    applyQuality(lvl);
  }
}

function updateAdaptive(dt) {
  if (!adaptiveEnabled || settings.quality !== 'auto') return;
  // Shader compilation hiccups right after a mode change must not be
  // mistaken for a slow machine.
  if (adaptiveLastMode !== mode) {
    adaptiveLastMode = mode;
    adaptiveFrames = 0;
    frameTimeSum = 0;
    frameTimeCount = 0;
  }
  adaptiveFrames++;
  if (adaptiveFrames <= 60) return;
  const ms = dt * 1000;
  // Ignore single long frames (tab switch, GC, compile hitch). dt is clamped
  // to 100 ms in the main loop, so anything at the ceiling is a long frame.
  if (ms >= 100) return;
  frameTimeSum += ms;
  frameTimeCount++;
  if (frameTimeCount < 45) return;
  const avg = frameTimeSum / frameTimeCount;
  frameTimeSum = 0;
  frameTimeCount = 0;
  const now = performance.now();
  if (avg > 19) {
    if (adaptiveScale > 0.6) {
      adaptiveScale = Math.max(0.6, adaptiveScale - 0.1);
      applySize();
    } else if (quality.level > 0) {
      // Resolution floor reached on this tier: drop a quality level and give
      // the resolution some headroom again.
      applyQuality(quality.level - 1);
      adaptiveScale = 0.85;
      applySize();
    } else if (adaptiveScale > 0.5) {
      adaptiveScale = 0.5;
      applySize();
    }
    if (pendingRaiseCheck) {
      lastFailedRaise = now;
      pendingRaiseCheck = false;
    }
  } else if (avg < 14.5 && adaptiveScale < 1 && now - lastRaiseTime > 2000 && now - lastFailedRaise > 20000) {
    adaptiveScale = Math.min(1, adaptiveScale + 0.1);
    lastRaiseTime = now;
    pendingRaiseCheck = true;
    applySize();
  }
}

// ---------------------------------------------------------------------------
// car models
// ---------------------------------------------------------------------------
function initCarModels() {
  carModels = [];
  if (!race) return;
  const cars = race.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    const model = createCar({
      color: c.color,
      number: c.number,
      isPlayer: i === 0,
      tex: tex,
      envIntensity: i === 0 ? 1.0 : 0.6
    });
    scene.add(model.group);
    carModels.push(model);
  }
  buildLiveEnvHidden();
}

function initCarPrevState() {
  if (!race) return;
  const cars = race.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    c._prevX = c.x; c._prevZ = c.z; c._prevH = c.h;
    c._prevWheelRot = c.wheelRot; c._prevPitch = c.pitch; c._prevRoll = c.roll;
    c._prevWheelSteer = c.wheelSteer;
  }
}

function savePrevState() {
  if (!race) return;
  const cars = race.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    c._prevX = c.x; c._prevZ = c.z; c._prevH = c.h;
    c._prevWheelRot = c.wheelRot; c._prevPitch = c.pitch; c._prevRoll = c.roll;
    c._prevWheelSteer = c.wheelSteer;
  }
}

function setSpin(wheel, rot) {
  if (!wheel) return;
  const spin = wheel.spin || (wheel.children && wheel.children.find((c) => c.name === 'spin'));
  if (spin) spin.rotation.x = rot;
}

function updateCarMeshes(alpha, dt) {
  if (!race || !carModels.length) return;
  const cars = race.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    const m = carModels[i];
    if (!m) continue;
    const px = c._prevX == null ? c.x : c._prevX;
    const pz = c._prevZ == null ? c.z : c._prevZ;
    const ph = c._prevH == null ? c.h : c._prevH;
    const x = lerp(px, c.x, alpha);
    const z = lerp(pz, c.z, alpha);
    const h = wrapAngle(ph + wrapAngle(c.h - ph) * alpha);
    m.group.position.set(x, 0.05 + (c.heave || 0), z);
    m.group.rotation.y = h;
    const pitch = lerp(c._prevPitch == null ? c.pitch : c._prevPitch, c.pitch, alpha);
    const roll = lerp(c._prevRoll == null ? c.roll : c._prevRoll, c.roll, alpha);
    m.body.rotation.x = -pitch;
    m.body.rotation.z = roll;
    const wheelSteer = lerp(c._prevWheelSteer == null ? c.wheelSteer : c._prevWheelSteer, c.wheelSteer, alpha);
    const wheelRot = lerp(c._prevWheelRot == null ? c.wheelRot : c._prevWheelRot, c.wheelRot, alpha);
    const wheels = m.wheels;
    if (wheels) {
      if (wheels.fl) { wheels.fl.rotation.y = wheelSteer; setSpin(wheels.fl, wheelRot); }
      if (wheels.fr) { wheels.fr.rotation.y = wheelSteer; setSpin(wheels.fr, wheelRot); }
      if (wheels.rl) { wheels.rl.rotation.y = 0; setSpin(wheels.rl, wheelRot); }
      if (wheels.rr) { wheels.rr.rotation.y = 0; setSpin(wheels.rr, wheelRot); }
    }
    m.setBrake(c.brake > 0.05);
    m.setBoost(c.boosting);
    m.update(dt);
  }
}

// ---------------------------------------------------------------------------
// recording / replay
// ---------------------------------------------------------------------------
function resetRecording() {
  recording = true;
  snapshotChunks = [];
  snapshotCurrent = null;
  snapshotCurrentCount = 0;
  snapshotCounter = 0;
  replayCount = 0;
  snapshotTimes = [];
  goTime = null;
  snapshotStride = race ? race.STRIDE : 0;
  recordSnapshot();
}

function recordSnapshot() {
  if (!recording || !race || !snapshotStride) return;
  if (!snapshotCurrent || snapshotCurrentCount >= SNAPSHOT_CHUNK_SIZE) {
    snapshotCurrent = new Float32Array(snapshotStride * SNAPSHOT_CHUNK_SIZE);
    snapshotChunks.push(snapshotCurrent);
    snapshotCurrentCount = 0;
  }
  const offset = snapshotCurrentCount * snapshotStride;
  race.snapshot(snapshotCurrent, offset);
  snapshotCurrentCount++;
  replayCount++;
  snapshotTimes.push(race.time);
}

function finalizeRecording() {
  recording = false;
  let startIndex = 0;
  let count = replayCount;
  // Trim a race replay to the interesting part: from 2 s before the 'go'
  // signal to 3 s after the player crosses the line. Demos (and races without
  // a finish) keep the whole buffer.
  if (race && race.mode === 'race' && goTime != null && race.player &&
      race.player.finishTime != null && snapshotTimes.length > 1) {
    const wantStart = goTime - 2;
    const wantEnd = race.player.finishTime + 3;
    const last = snapshotTimes.length - 1;
    let si = 0;
    while (si < last && snapshotTimes[si] < wantStart) si++;
    let ei = last;
    while (ei > si && snapshotTimes[ei] > wantEnd) ei--;
    startIndex = si;
    count = Math.max(2, ei - si + 1);
  }
  replayData = {
    chunks: snapshotChunks,
    stride: snapshotStride,
    count: count,
    chunkSize: SNAPSHOT_CHUNK_SIZE,
    race: race,
    startIndex: startIndex
  };
}

function getSnapshot(index) {
  const ci = Math.floor(index / SNAPSHOT_CHUNK_SIZE);
  const oi = index % SNAPSHOT_CHUNK_SIZE;
  return { arr: replayData.chunks[ci], offset: oi * replayData.stride };
}

// ---------------------------------------------------------------------------
// race management
// ---------------------------------------------------------------------------
function resetForRace() {
  accumulator = 0;
  simTime = 0;
  hitFlash = 0;
  raceFinishHandled = false;
  demoResultsShown = false;
  replayTime = 0;
  replayPlaying = false;
  initCarPrevState();
}

function startRace(difficulty) {
  if (audio) audio.unlock();
  mode = 'race';
  overlay = null;
  race = new Race({ mode: 'race', laps: 3, seed: 7, difficulty: difficulty == null ? settings.difficulty : difficulty });
  resetForRace();
  resetRecording();
  hideMenu();
  hideResults();
  hidePause();
  if (hud) { hud.show(true); hud.reset(race); }
  if (fx) fx.reset();
  cameraMode = 'chase';
  cameraModeIndex = 0;
  if (chaseCam) chaseCam.reset(race.player);
  if (typeof setStartLights === 'function') setStartLights(3, false);
  updateCarMeshes(1, 0);
  setStageClasses();
}

function startDemo() {
  if (audio) audio.unlock();
  mode = 'demo';
  overlay = null;
  race = new Race({ mode: 'demo' });
  resetForRace();
  resetRecording();
  hideMenu();
  hideResults();
  hidePause();
  if (hud) { hud.show(true); hud.reset(race); }
  if (fx) fx.reset();
  cameraMode = 'chase';
  cameraModeIndex = 0;
  if (chaseCam) chaseCam.reset(race.player);
  if (typeof setStartLights === 'function') setStartLights(3, false);
  updateCarMeshes(1, 0);
  setStageClasses();
}

function startReplay() {
  if (!replayData || replayData.count < REPLAY_MIN_SNAPSHOTS) {
    console.warn('Not enough replay data');
    return;
  }
  if (audio) audio.unlock();
  mode = 'replay';
  overlay = null;
  race = replayData.race;
  replayTime = 0;
  replayPlaying = true;
  replayAutoCam = true;
  replayCamTimer = 0;
  hideMenu();
  hideResults();
  hidePause();
  if (hud) { hud.show(true); hud.reset(race); }
  if (fx) fx.reset();
  cameraMode = 'chase';
  cameraModeIndex = 0;
  if (chaseCam) chaseCam.reset(race.player);
  if (typeof setStartLights === 'function') setStartLights(0, false);
  updateCarMeshes(1, 0);
  setStageClasses();
}

function restart() {
  if (mode === 'race') startRace(settings.difficulty);
  else if (mode === 'demo') startDemo();
  else if (mode === 'replay') startRace(settings.difficulty);
  else startRace(settings.difficulty);
}

// (Re)creates the attract-mode background race. Shared by showMenu() and by the
// menu loop, which restarts the demo when it gets old — without touching the
// menu DOM.
function resetMenuDemo() {
  race = new Race({ mode: 'demo' });
  recording = false;
  initCarPrevState();
  if (chaseCam) chaseCam.reset(race.player);
  if (fx) fx.reset();
  if (hud) { hud.reset(race); hud.show(false); }
  cameraMode = 'orbit';
  cameraModeIndex = 3;
  if (typeof setStartLights === 'function') setStartLights(0, false);
  updateCarMeshes(1, 0);
}

function showMenu() {
  mode = 'menu';
  overlay = null;
  resetMenuDemo();
  hideResults();
  hidePause();
  showMenuOverlay();
  setStageClasses();
}

function pauseGame() {
  if (overlay === 'paused' || overlay === 'results') return;
  overlay = 'paused';
  const el = document.getElementById('pause');
  if (el) el.classList.remove('hidden');
  if (audio) audio.suspend();
  setStageClasses();
}

function resumeGame() {
  if (overlay !== 'paused') return;
  overlay = null;
  hidePause();
  if (audio) audio.resume();
  // First frame after the pause must not integrate a stale timestamp.
  lastTime = 0;
  setStageClasses();
}

function togglePause() {
  if (overlay === 'paused') resumeGame();
  else if (mode === 'race' || mode === 'demo' || mode === 'replay') pauseGame();
}

function cycleCamera() {
  // The demo keeps its third-person view throughout.
  if (mode === 'demo') return;
  cameraModeIndex = (cameraModeIndex + 1) % cameraModes.length;
  cameraMode = cameraModes[cameraModeIndex];
  // A manual camera choice overrides the automatic replay director.
  if (mode === 'replay') replayAutoCam = false;
}

function syncMuteButton() {
  const btn = document.getElementById('tool-mute');
  if (!btn) return;
  const muted = !settings.sound;
  btn.classList.toggle('is-muted', muted);
  const label = muted ? 'Unmute (M)' : 'Mute (M)';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
}

function toggleMute() {
  settings.sound = !settings.sound;
  if (audio) audio.setMuted(!settings.sound);
  const chk = document.getElementById('chk-sound');
  if (chk) chk.checked = settings.sound;
  saveSettings();
  syncMuteButton();
}

function toggleFullscreen() {
  const el = document.getElementById('stage');
  if (!el) return;
  const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
  if (!isFull) {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) {
      try {
        const p = req.call(el);
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* ignore */ }
    }
    if (screen && screen.orientation && screen.orientation.lock) {
      try {
        const p = screen.orientation.lock('landscape');
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* ignore */ }
    }
  } else {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) {
      try {
        const p = exit.call(document);
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* ignore */ }
    }
  }
}

// ---------------------------------------------------------------------------
// results
// ---------------------------------------------------------------------------
function showRaceResults() {
  overlay = 'results';
  finalizeRecording();
  showResultsOverlay();
  hidePause();
  setButtonText('btn-again', 'Restart');
  setButtonText('btn-replay', 'Replay');
  setButtonText('btn-results-menu', 'Menu');
  if (hud) {
    hud._race = race;
    hud.event({
      type: 'finish',
      place: race.player.place,
      time: race.player.finishTime || race.raceTime,
      best: race.player.bestLap
    });
  }
  if (race.player.bestLap > 0 && (bestLap === 0 || race.player.bestLap < bestLap)) {
    bestLap = race.player.bestLap;
    saveBestLap();
  }
  setStageClasses();
}

function showDemoResults() {
  overlay = 'results';
  finalizeRecording();
  showResultsOverlay();
  hidePause();
  setButtonText('btn-again', 'Race now');
  setButtonText('btn-replay', 'Watch again');
  setButtonText('btn-results-menu', 'Menu');
  if (hud) {
    // hud.event('finish') only shows a message in demo mode; fill the panel
    // directly from race.standings() instead.
    hud._race = race;
    hud._isDemo = true;
    hud._showResults({
      place: race.player.place,
      time: race.player.finishTime || race.raceTime
    });
  }
  setStageClasses();
}

function showReplayResults() {
  overlay = 'results';
  showResultsOverlay();
  hidePause();
  setButtonText('btn-again', 'Restart');
  setButtonText('btn-replay', 'Replay');
  setButtonText('btn-results-menu', 'Menu');
  if (hud) {
    // Fill the panel directly: a replay is not a demo, so clear the flags the
    // per-frame hud.update() would otherwise have left set.
    hud._race = race;
    hud._isDemo = false;
    hud._isReplay = false;
    hud._showResults({
      place: race.player.place,
      time: race.player.finishTime || race.raceTime
    });
  }
  setStageClasses();
}

// ---------------------------------------------------------------------------
// events
// ---------------------------------------------------------------------------
function handleEvent(e) {
  if (!e || !e.type) return;
  // The HUD reads the Race instance directly and understands the raw race
  // events. In demo mode a 'finish' event only shows the "WINNER!" message;
  // the results panel is opened explicitly by showDemoResults().
  if (hud) hud.event(e);
  // Shift/boost events are emitted for all five cars; only the player's may
  // reach the audio engine, otherwise opponents duck the player's engine at
  // full volume. Every other event type is passed on unchanged.
  if (audio && (e.type !== 'shift' && e.type !== 'boost' || e.car === undefined || e.car === (race && race.player))) {
    audio.event(e);
  }
  switch (e.type) {
    case 'hit': {
      const p = race ? race.player : null;
      if (!p) break;
      // Only react to hits that involve the player or happen close to it:
      // sparks for nearby cars, camera shake and the red flash for the player.
      const isPlayer = e.car === undefined || e.car === p;
      let near = isPlayer;
      if (!near && typeof e.x === 'number' && typeof e.z === 'number') {
        const dx = e.x - p.x;
        const dz = e.z - p.z;
        near = dx * dx + dz * dz <= 625; // 25 m
      }
      if (!near) break;
      const force = clamp(e.force || 0, 0, 1);
      if (fx) fx.burst('sparks', e.x || 0, 0.5, e.z || 0, force || 1);
      if (isPlayer) {
        if (chaseCam) chaseCam.addShake(force * 0.6);
        hitFlash = Math.max(hitFlash, force);
      }
      break;
    }
    case 'finish':
      if (fx && race) fx.burst('confetti', race.player.x, 1, race.player.z, 1);
      break;
    case 'go':
      if (race) goTime = race.time;
      if (typeof setStartLights === 'function') setStartLights(0, true);
      break;
    case 'count':
      if (typeof setStartLights === 'function') setStartLights(3, false);
      break;
    default:
      break;
  }
}

function processEvents() {
  if (!race) return;
  const events = race.drain();
  for (let i = 0; i < events.length; i++) handleEvent(events[i]);
}

// ---------------------------------------------------------------------------
// simulation
// ---------------------------------------------------------------------------
function stepSimOnce(inp) {
  if (!race) return;
  savePrevState();
  race.step(SIM_DT, inp);
  simTime += SIM_DT;
  snapshotCounter++;
  if (recording && snapshotCounter % 2 === 0) recordSnapshot();
}

// ---------------------------------------------------------------------------
// per-frame update
// ---------------------------------------------------------------------------
function updateWorld(dt) {
  if (!race) return;
  const p = race.player;
  focus.x = p.x + Math.sin(p.h) * 35;
  focus.z = p.z + Math.cos(p.h) * 35;
  for (let i = 0; i < worldUpdaters.length; i++) {
    const u = worldUpdaters[i];
    try { u.update(dt, renderTime, focus, camera); } catch (e) { console.error(e); }
  }
  if (world.obstacles && typeof world.obstacles.update === 'function') {
    try { world.obstacles.update(race.obstacleState); } catch (e) { console.error(e); }
  }
  // The sky module snaps and follows the sun light with its own focus.
}

function updateReplay(dt) {
  if (!replayData || !race) return;
  replayTime += dt;
  const start = replayData.startIndex || 0;
  const count = replayData.count;
  const duration = (count - 1) / 60;
  if (replayTime >= duration) {
    replayTime = duration;
    replayPlaying = false;
    showReplayResults();
    return;
  }
  // Automatic director: 12 s of chase, then 7 s of TV, alternating, until the
  // player takes over with the camera button.
  if (replayAutoCam) {
    replayCamTimer += dt;
    const limit = cameraMode === 'tv' ? 7 : 12;
    if (replayCamTimer >= limit) {
      replayCamTimer = 0;
      if (cameraMode === 'tv') {
        cameraMode = 'chase';
        cameraModeIndex = 0;
      } else {
        cameraMode = 'tv';
        cameraModeIndex = 2;
      }
    }
  }
  const f = replayTime * 60;
  const i0 = Math.floor(f);
  const t = f - i0;
  const a = getSnapshot(start + i0);
  const b = getSnapshot(Math.min(start + i0 + 1, start + count - 1));
  Race.applySnapshot(race, a.arr, a.offset, b.arr, b.offset, t);
}

function updateLiveEnv() {
  if (!cubeCamera || !cubeRenderTarget || !carModels.length || quality.level < 2 || !race) return;
  // One face every second frame: a full six-face refresh every 12 frames.
  liveEnvFrame++;
  if (liveEnvFrame % 2 !== 0) return;
  const p = race.player;
  cubeCamera.position.set(p.x, 1.0, p.z);
  cubeCamera.updateMatrixWorld(true);
  const face = liveEnvFace;
  liveEnvFace = (liveEnvFace + 1) % 6;
  const prevAuto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  const hidden = liveEnvHidden;
  const prevVis = liveEnvPrevVis;
  for (let i = 0; i < hidden.length; i++) {
    prevVis[i] = hidden[i].visible;
    hidden[i].visible = false;
  }
  // Car models can be re-created on restart, so take their groups live.
  const carPrev = liveEnvCarPrev;
  for (let i = 0; i < carModels.length; i++) {
    const g = carModels[i] && carModels[i].group;
    if (g) {
      carPrev[i] = g.visible;
      g.visible = false;
    } else {
      carPrev[i] = false;
    }
  }
  renderer.setRenderTarget(cubeRenderTarget, face);
  renderer.render(scene, cubeCamera.children[face]);
  renderer.setRenderTarget(null);
  for (let i = 0; i < carModels.length; i++) {
    const g = carModels[i] && carModels[i].group;
    if (g) g.visible = carPrev[i];
  }
  for (let i = 0; i < hidden.length; i++) hidden[i].visible = prevVis[i];
  renderer.shadowMap.autoUpdate = prevAuto;
  // setLiveEnv is a no-op until the paint shader exists, so it is safe to
  // call on every rendered face.
  carModels[0].setLiveEnv(cubeRenderTarget.texture);
}

function activeAudio() {
  return (mode === 'race' || mode === 'demo' || mode === 'replay') && overlay === null;
}

function fadeValue() {
  if (mode === 'demo' && race) {
    if (demoResultsShown) return 0.55;
    if (race.time < 0.5) return 1 - race.time / 0.5;
    if (race.time > DEMO_LENGTH - 0.5) return clamp((race.time - (DEMO_LENGTH - 0.5)) / 0.5, 0, 1);
  }
  return 0;
}

function getPostParams() {
  const p = race ? race.player : null;
  return {
    speed01: p ? clamp(p.speed / 95, 0, 1) : 0,
    boost01: p && p.boosting ? 1 : 0,
    hit01: hitFlash,
    time: renderTime,
    fade: fadeValue()
  };
}

function updateVisuals(dt, alpha) {
  if (!race) return;
  updateCarMeshes(alpha, dt);
  updateWorld(dt);
  if (fx) fx.update(dt, race, camera);
  if (chaseCam) chaseCam.update(dt, race.player, { mode: cameraMode, menu: mode === 'menu' });
  if (hud) hud.update(race, dt, { demo: mode === 'demo', replay: mode === 'replay' });
  if (audio) audio.update(dt, race, camera, activeAudio());
  if (UNI && UNI.uTime) UNI.uTime.value = renderTime;
  hitFlash = damp(hitFlash, 0, 6, dt);
  renderTime += dt;
}

function update(dt) {
  if (!race) return;
  if (mode === 'demo') {
    if (race.time >= DEMO_LENGTH && !demoResultsShown) {
      demoResultsShown = true;
      showDemoResults();
    }
  } else if (mode === 'race') {
    if (race.state === 'finished' && !raceFinishHandled) {
      raceFinishHandled = true;
      showRaceResults();
    }
  }
  const alpha = mode === 'replay' ? 1 : accumulator / SIM_DT;
  updateVisuals(dt, alpha);
}

// ---------------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------------
function renderFrame() {
  if (!post) return;
  renderer.info.reset();
  updateLiveEnv();
  post.render(1 / 60, getPostParams());
}

function draw() {
  if (!post) return;
  renderer.info.reset();
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  updateLiveEnv();
  post.render(0, getPostParams());
}

// ---------------------------------------------------------------------------
// main loop
// ---------------------------------------------------------------------------
function loop(now) {
  rafId = requestAnimationFrame(loop);
  if (!running) return;
  // rAF timestamps can be older than a performance.now() stored during a long
  // blocking load, so dt must never go negative: exp(-k*dt) would explode.
  let dt = 0;
  if (lastTime !== 0) dt = Math.max(0, Math.min(MAX_FRAME_DT, (now - lastTime) / 1000 || 0));
  lastTime = now;

  if (overlay === 'paused' || overlay === 'results') {
    updateVisuals(dt, mode === 'replay' ? 1 : accumulator / SIM_DT);
    renderFrame();
    return;
  }

  updateAdaptive(dt);
  currentInput = input ? input.read(dt) : zeroInput;

  if (mode === 'replay') {
    updateReplay(dt);
  } else {
    accumulator += dt;
    let steps = 0;
    while (accumulator >= SIM_DT && steps < 12) {
      stepSimOnce(currentInput);
      accumulator -= SIM_DT;
      steps++;
    }
    if (steps >= 12) accumulator = 0;
    processEvents();
  }

  update(dt);
  renderFrame();
}

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------
function handleAction(name) {
  if (audio) audio.unlock();
  switch (name) {
    case 'any':
      // Any key/pointer press must not kill the demo; only Enter/Space or a
      // canvas tap (wired in wireUI) leaves the attract mode.
      break;
    case 'restart': restart(); break;
    case 'camera': cycleCamera(); break;
    case 'pause': togglePause(); break;
    case 'fullscreen': toggleFullscreen(); break;
    case 'mute': toggleMute(); break;
    case 'replay': startReplay(); break;
    default: break;
  }
}

function wireUI() {
  const on = (id, ev, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(ev, fn);
  };

  on('btn-start', 'click', () => startRace(settings.difficulty));
  on('btn-demo', 'click', () => startDemo());

  on('tool-camera', 'click', () => cycleCamera());
  on('tool-mute', 'click', () => toggleMute());
  on('tool-full', 'click', () => toggleFullscreen());
  on('tool-restart', 'click', () => restart());
  on('tool-pause', 'click', () => togglePause());

  on('btn-resume', 'click', () => resumeGame());
  on('btn-restart', 'click', () => restart());
  on('btn-menu', 'click', () => showMenu());

  on('btn-replay', 'click', () => {
    if (mode === 'demo' || demoResultsShown) startDemo();
    else startReplay();
  });
  on('btn-again', 'click', () => {
    if (mode === 'demo' || demoResultsShown) startRace(settings.difficulty);
    else restart();
  });
  on('btn-results-menu', 'click', () => showMenu());

  const selDiff = document.getElementById('sel-difficulty');
  if (selDiff) {
    selDiff.value = difficultyToSelect(settings.difficulty);
    selDiff.addEventListener('change', () => {
      settings.difficulty = selectToDifficulty(selDiff.value);
      saveSettings();
    });
  }
  const selQ = document.getElementById('sel-quality');
  if (selQ) {
    selQ.value = settings.quality;
    selQ.addEventListener('change', () => {
      settings.quality = selQ.value;
      applyQualitySetting();
      saveSettings();
    });
  }
  const chkMusic = document.getElementById('chk-music');
  if (chkMusic) {
    chkMusic.checked = settings.music;
    chkMusic.addEventListener('change', () => {
      settings.music = chkMusic.checked;
      if (audio) audio.setMusic(settings.music);
      saveSettings();
    });
  }
  const chkSound = document.getElementById('chk-sound');
  if (chkSound) {
    chkSound.checked = settings.sound;
    chkSound.addEventListener('change', () => {
      settings.sound = chkSound.checked;
      if (audio) audio.setMuted(!settings.sound);
      saveSettings();
      syncMuteButton();
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && mode === 'race' && overlay !== 'results') pauseGame();
  });
  window.addEventListener('resize', () => layout());
  window.addEventListener('orientationchange', () => setTimeout(layout, 100));

  // Leaving the attract demo: Enter / Space on the keyboard, or a tap on the
  // canvas / the demo tag. input.js only emits a generic 'any' action, which
  // must not be able to kill the demo (F, M, C, P, R, toolbar clicks...).
  const leaveDemo = (e) => {
    // Skipping a replay: jump straight to the results panel.
    if (mode === 'replay' && overlay === null) {
      if (e && e.preventDefault) e.preventDefault();
      replayPlaying = false;
      showReplayResults();
      return;
    }
    if (mode !== 'demo' || overlay !== null) return;
    if (!race || race.time < 1) return;
    if (e && e.preventDefault) e.preventDefault();
    startRace(settings.difficulty);
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' || e.code === 'Space') leaveDemo(e);
  });
  if (canvas) canvas.addEventListener('pointerdown', leaveDemo);
  const demoTag = document.getElementById('demo-tag');
  if (demoTag) {
    demoTag.style.pointerEvents = 'auto';
    demoTag.addEventListener('pointerdown', leaveDemo);
  }
}

// ---------------------------------------------------------------------------
// test hooks
// ---------------------------------------------------------------------------
function setMode(m) {
  if (m === 'race') startRace(settings.difficulty);
  else if (m === 'demo') startDemo();
  else if (m === 'menu') showMenu();
  else if (m === 'replay') startReplay();
}

function advance(seconds, dtRender) {
  if (dtRender == null) dtRender = 1 / 60;
  const steps = Math.max(1, Math.ceil(seconds / dtRender));
  for (let i = 0; i < steps; i++) {
    if (mode === 'replay') {
      updateReplay(dtRender);
    } else {
      accumulator += dtRender;
      let s = 0;
      while (accumulator >= SIM_DT && s < 12) {
        stepSimOnce(zeroInput);
        accumulator -= SIM_DT;
        s++;
      }
      if (s >= 12) accumulator = 0;
      processEvents();
    }
    update(dtRender);
  }
}

function stop() {
  if (rafId != null) cancelAnimationFrame(rafId);
  rafId = null;
  running = false;
}

function resumeLoop() {
  if (!running) {
    running = true;
    lastTime = 0;
    rafId = requestAnimationFrame(loop);
  }
}

function setSize(w, h) {
  adaptiveEnabled = false;
  internalW = Math.max(2, w | 0);
  internalH = Math.max(2, h | 0);
  if (renderer) renderer.setSize(internalW, internalH, false);
  if (post) post.setSize(internalW, internalH);
  if (camera) {
    camera.aspect = internalW / internalH;
    camera.updateProjectionMatrix();
  }
}

function info() {
  return {
    calls: renderer ? renderer.info.render.calls : 0,
    triangles: renderer ? renderer.info.render.triangles : 0
  };
}

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------
async function init() {
  try {
    setupRenderer();
    setupScene();
    setupInput();
    setupHud();
    setupAudio();
    setupLiveEnv();

    await buildWorld();

    setupPost();
    wireUI();
    loadSettings();
    syncMuteButton();
    applyQualitySetting();
    layout();

    race = new Race({ mode: 'demo' });
    initCarModels();
    showMenu();

    setLoading(97, 'Compiling shaders…');
    await nextFrame();
    try {
      await renderer.compileAsync(scene, camera);
    } catch (e) {
      console.error('compileAsync failed', e);
    }

    setLoading(100, 'Ready');
    chaseCam.reset(race.player);
    updateCarMeshes(1, 0);
    try { post.render(0, { fade: 1 }); } catch (e) { console.error(e); }
    hideLoading();

    window.game = {
      get state() { return mode; },
      get race() { return race; },
      renderer,
      scene,
      camera,
      startRace,
      startDemo,
      setMode,
      advance,
      draw,
      stop,
      resumeLoop,
      setSize,
      info
    };

    running = true;
    lastTime = 0;
    rafId = requestAnimationFrame(loop);

    const hash = location.hash;
    if (hash === '#demo') startDemo();
    else if (hash === '#race') startRace(settings.difficulty);
  } catch (e) {
    console.error('Init failed', e);
    showNogl();
  }
}

window.addEventListener('unhandledrejection', (e) => {
  e.preventDefault();
  console.error('Unhandled rejection', e.reason);
});

init();
