// Builds the whole world once, then draws any moment of the 45-second film.
// Every frame is a pure function of the film time t in 0..45.
import * as THREE from 'three';
import { DURATION, pose, lens, wing, curtain } from './camera.js';
import { U } from './shared.js';
import { noiseTexture } from './textures.js';
import { buildSky } from './sky.js';
import { Shadows } from './shadows.js';
import { Post } from './post.js';
import { SUN, insideHive } from './layout.js';
import { lerp, smooth } from './util.js';

// Modules are imported dynamically so one failure is logged and skipped.
const MODULES = [
  ['hive', 'buildHive'],
  ['comb', 'buildComb'],
  ['colony', 'buildColony'],
  ['rig', 'buildRig'],
  ['terrain', 'buildTerrain'],
  ['grass', 'buildGrass'],
  ['wildflowers', 'buildWildflowers'],
  ['sunflower', 'buildSunflower'],
  ['tree', 'buildTree'],
  ['insects', 'buildInsects'],
  ['stream', 'buildStream'],
  ['web', 'buildWeb'],
  ['drops', 'buildDrops'],
  ['motes', 'buildMotes'],
  ['flight', 'buildFlight'],
];

// Shadow plan: which maps, where and how large. Sizes glide from key to key, so
// shadows never change their sharpness in one step.
const SUN_KEYS = [[7, 55, 45], [18.4, 55, 45], [19.4, 16, 10], [21, 16, 10], [21.7, 5, 2.2], [26, 5, 2.2], [26.8, 60, 50], [36.6, 60, 50], [37.4, 14, 6], [39.4, 14, 6]];
const HIVE_KEYS = [[0, 7], [4.9, 7], [5.8, 14], [8, 14], [37.6, 9], [39.2, 7], [41, 5], [45, 6]];
function at(keys, t) {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
  const u = smooth(keys[i][0], keys[i + 1][0], t);
  return keys[i].slice(1).map((v, k) => lerp(v, keys[i + 1][k + 1], u));
}
function shadowPlan(t, pos, fwd) {
  const plan = { sun: null, hive: null };
  if (t > 7 && t < 39.4) {
    const [r, k] = at(SUN_KEYS, t);
    plan.sun = { center: pos.clone().addScaledVector(fwd, k), r };
  }
  if (t < 8 || t > 37.6) plan.hive = { center: pos.clone().addScaledVector(fwd, 3), r: at(HIVE_KEYS, t)[0] };
  return plan;
}

/** Points a camera the way the bee looks at time t. */
function aim(camera, t) {
  const p = pose(t);
  camera.position.copy(p.pos);
  camera.quaternion.copy(p.quat);
  camera.fov = p.fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return p;
}

export async function createFilm(canvas, { samples = 4, only = null } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: false, alpha: false, depth: false, stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 1);
  renderer.info.autoReset = false;

  const breathe = async () => { await new Promise((r) => setTimeout(r)); };
  const ctx = { renderer, breathe };

  U.uNoise.value = noiseTexture();
  await breathe();

  const scene = new THREE.Scene();
  const over = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 30000);
  const before = camera.clone();

  const sky = buildSky(renderer);
  scene.add(sky.group);

  // Build content modules. Each one is optional: a failure is logged and the
  // film carries on without it.
  const parts = [];
  for (const [name, fn] of MODULES) {
    if (only && !only.includes(name)) continue;
    try {
      const mod = await import('./' + name + '.js');
      const built = await mod[fn](ctx);
      if (!built) continue;
      const part = { name, group: built.group, over: built.over || null, from: built.from ?? -1, to: built.to ?? 99, update: built.update, cull: built.cull, fixed: !!built.fixed };
      parts.push(part);
      scene.add(part.group);
      if (part.over) over.add(part.over);
    } catch (err) {
      console.error('module ' + name + ' failed', err);
    }
    await breathe();
  }

  const shadows = new Shadows(renderer, scene, [(cam, opts) => { for (const p of parts) if (p.group.visible) p.cull?.(cam, opts); }]);
  const post = new Post(renderer, canvas.width, canvas.height, samples);
  const back = new THREE.Matrix4();
  const look = {};
  const fwd = new THREE.Vector3();

  // The far shadow map is baked once at t=0 with calm wind, showing only fixed
  // parts, so it is identical whichever moment is drawn first.
  const calm = { uTime: 0, uWindT: 20, uWind: 0.16 };
  const stage = () => {
    const was = parts.map((p) => p.group.visible);
    const held = Object.keys(calm).map((k) => [k, U[k].value]);
    for (const p of parts) p.group.visible = !!p.fixed;
    for (const k in calm) U[k].value = calm[k];
    return () => {
      parts.forEach((p, i) => (p.group.visible = was[i]));
      for (const [k, v] of held) U[k].value = v;
    };
  };

  // Draw the far map once after building.
  shadows.drawFar(stage);

  function draw(time, override) {
    const t = ((time % DURATION) + DURATION) % DURATION;
    U.uTime.value = t;
    U.uWindT.value = 20 + t;

    const view = aim(camera, t);
    Object.assign(view, lens(t));
    view.wing = wing(t);
    if (override?.pos) {
      // a test view from anywhere; what moves still belongs to time t
      camera.position.fromArray(override.pos);
      camera.up.fromArray(override.up ?? [0, 1, 0]);
      camera.lookAt(...override.at);
      camera.fov = override.fov ?? 50;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      for (const k of ['focus', 'aperture', 'exposure']) view[k] = override[k] ?? view[k];
      back.identity();
    } else {
      // clip space now -> world -> clip space a third of a frame ago
      aim(before, t - 1 / 180);
      back.multiplyMatrices(before.projectionMatrix, before.matrixWorldInverse).multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
    }
    camera.getWorldDirection(fwd);
    U.uCam.value.copy(camera.position);

    for (const p of parts) {
      p.group.visible = (t >= p.from && t <= p.to) || !!override?.all;
      if (p.group.visible) p.update?.(t, camera, view);
      if (p.name === 'rig') {
        // our own face and feet hang on the camera
        for (const g of [p.group, p.over]) {
          g.matrixAutoUpdate = false;
          g.matrix.copy(camera.matrixWorld);
          g.matrixWorldNeedsUpdate = true;
        }
        p.group.visible = !override?.pos;
      }
      if (p.over) p.over.visible = p.group.visible;
    }
    sky.update(t, camera);

    const plan = shadowPlan(t, camera.position, fwd);
    if (override) {
      const center = new THREE.Vector3(...override.at), r = override.r ?? camera.position.distanceTo(center) * 0.9;
      if (plan.sun) plan.sun = { center, r };
      if (plan.hive) plan.hive = { center, r: Math.min(r, 14) };
    }
    shadows.update(t, camera, plan);

    renderer.info.reset();
    renderer.setRenderTarget(post.scene);
    renderer.clear();
    for (const p of parts) if (p.group.visible) p.cull?.(camera, {});
    renderer.render(scene, camera);
    renderer.setRenderTarget(post.scene);
    renderer.render(over, camera);

    const { x, y, z } = camera.position;
    const inside = insideHive(x, y, z);
    Object.assign(look, {
      t, fade: override ? 1 : curtain(t), focus: view.focus, aperture: view.aperture, exposure: view.exposure,
      bloom: 0.06, sat: 1.16, contrast: 0.42, warmth: 0.5, blur: 1,
      shafts: 1, dust: 1, inside, sun: sunOnScreen(camera),
    });
    post.finish(camera, look, back);
  }

  /** Where the sun stands in the picture; z is 0 when it is behind us. */
  const sunV = new THREE.Vector3();
  function sunOnScreen(cam) {
    const ahead = smooth(0, 0.3, fwd.dot(SUN));
    sunV.copy(SUN).multiplyScalar(10000).add(cam.position).project(cam);
    return sunV.set(sunV.x * 0.5 + 0.5, sunV.y * 0.5 + 0.5, ahead);
  }

  return {
    renderer, scene, over, camera, post, draw, look, parts, shadows, sky,
    setScale(s) { post.setSize(Math.round(canvas.width * s), Math.round(canvas.height * s)); },
  };
}
