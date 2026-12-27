import * as THREE from 'three';

const params = new URLSearchParams(location.search);
const still = params.has('still');
const only = params.get('only') ? params.get('only').split(',') : null;
const startTime = parseFloat(params.get('t') || '0') || 0;
const msaa = parseInt(params.get('msaa') || '4', 10) || 0;
const canvas = document.getElementById('film');

const DURATION = 60;

async function macrotask() { return new Promise(r => setTimeout(r, 0)); }

function logTime(label, t0) { console.log(`[${label}] ${(performance.now() - t0).toFixed(1)} ms`); }

async function boot() {
  const t0 = performance.now();
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true,
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  renderer.shadowMap.enabled = false;
  renderer.setClearColor(0x000000, 1);

  // size
  let cw, ch;
  const wParam = parseInt(params.get('w') || '0', 10);
  if (wParam > 0) { cw = wParam; ch = Math.round(wParam * 9 / 16); }
  else {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    cw = Math.min(1920, Math.round(rect.width * dpr));
    ch = Math.round(cw * 9 / 16);
  }
  renderer.setSize(cw, ch, false);
  canvas.width = cw; canvas.height = ch;
  logTime('renderer', t0); await macrotask();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 4000);
  camera.matrixAutoUpdate = false;

  // dynamic imports
  const tL = performance.now();
  const light = await import('./light.js');
  const { bakeTextures } = await import('./textures.js');
  logTime('import light/textures', tL); await macrotask();
  const tJ = performance.now();
  const journey = await import('./journey.js');
  const { buildColony } = await import('./colony.js');
  logTime('import journey/colony', tJ); await macrotask();

  const tI = performance.now();
  light.initLight(renderer);
  light.bakeCave();
  logTime('initLight+bakeCave', tI); await macrotask();
  const tT = performance.now();
  const T = bakeTextures(renderer);
  logTime('bakeTextures', tT); await macrotask();
  const tC = performance.now();
  const colony = buildColony();
  logTime('buildColony', tC); await macrotask();

  const ctx = { renderer, T, light, journey, colony, quality: 1 };
  const modules = [];
  const order = ['cave', 'ground', 'plants', 'brood', 'food', 'ants', 'viewer', 'fx'];
  for (const name of order) {
    if (only && !only.includes(name)) continue;
    const tM = performance.now();
    try {
      const mod = await import(`./${name}.js`);
      const m = mod.create(ctx);
      if (m && m.group) { scene.add(m.group); m.group.matrixAutoUpdate = false; m.group.updateMatrix(); }
      modules.push(m);
    } catch (e) { console.error(`[${name}] error`, e); }
    logTime(`module ${name}`, tM); await macrotask();
  }
  // sky
  try { if (light.createSky) { const sky = light.createSky(); if (sky) scene.add(sky); } } catch (e) { console.error('[sky] error', e); }

  const tP = performance.now();
  const { createPost } = await import('./post.js');
  const post = createPost(renderer, cw, ch, { samples: msaa });
  logTime('createPost', tP); await macrotask();

  const F0 = { eye: [0, 2.8, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, -1], fov: 60, exposure: 1, focus: 100, aperture: 0.35, indoor: 0, t: 0 };
  let F = F0;

  function draw(t) {
    t = Math.max(0, Math.min(DURATION, t));
    F = journey.at(t); if (film.view) F = film.view(F, t) || F;
    // camera from basis
    const e = F.eye, r = F.right, u = F.up, f = F.fwd;
    camera.matrix.set(r[0], u[0], -f[0], e[0], r[1], u[1], -f[1], e[1], r[2], u[2], -f[2], e[2], 0, 0, 0, 1);
    camera.position.set(e[0], e[1], e[2]); camera.matrixWorld.copy(camera.matrix); camera.matrixWorldInverse.copy(camera.matrix).invert();
    camera.fov = F.fov || 60;
    camera.aspect = 16 / 9;
    camera.updateProjectionMatrix();
    for (const m2 of modules) if (m2.update) m2.update(t, F);
    light.updateLight(F, camera);
    light.renderShadows(renderer, scene, F);
    post.render(scene, camera, F, light);
  }

  const film = window.film = { view: null, draw, duration: DURATION, frame: () => F, renderer, scene, camera, ctx, post, modules };

  // playback
  let audio = null, useAudio = false, playing = true, startTs = null, filmT = startTime;
  function startAudio() {
    if (audio) return;
    audio = new Audio('./assets/colony.mp3');
    audio.loop = true; audio.muted = true;
    audio.addEventListener('canplay', () => { useAudio = true; audio.currentTime = filmT % DURATION; audio.play().catch(() => {}); });
    audio.load();
  }
  function togglePause() {
    playing = !playing;
    if (audio) { if (playing) audio.play().catch(() => {}); else audio.pause(); }
  }
  window.addEventListener('pointerdown', () => { if (!audio) { startAudio(); if (audio && audio.readyState >= 2) { audio.muted = false; audio.currentTime = filmT % DURATION; audio.play().catch(() => {}); } } else togglePause(); });
  window.addEventListener('keydown', () => { if (!audio) { startAudio(); } else togglePause(); });

  document.documentElement.dataset.ready = '1';

  if (still) {
    // wait for external draw calls
    return;
  }

  let last = null;
  function tick(ts) {
    requestAnimationFrame(tick);
    if (startTs == null) startTs = ts;
    if (useAudio && audio && audio.readyState >= 2) {
      filmT = audio.currentTime;
    } else {
      if (last == null) last = ts;
      const dt = (ts - last) / 1000; last = ts;
      if (playing) filmT = (filmT + dt) % DURATION;
    }
    if (playing || still) draw(filmT);
  }
  requestAnimationFrame(tick);
}

boot().catch(e => { console.error('[boot] error', e); });
