import * as THREE from 'three';
import { U, buildNoise } from './shared.js';
import { Rig, flickers } from './lights.js';
import { loadFonts, buildAtlas } from './atlas.js';
import { buildSurfaces } from './surfaces.js';
import { Kit, lerp, pulse, smooth } from './util.js';
import { groundMaterial, Mirror } from './material.js';
import { DURATION, poseCamera, lens, curtain } from './camera.js';
import { Post } from './post.js';
import { Water } from './water.js';
import * as street from './street.js';
import * as ramen from './ramen.js';
import * as props from './props.js';
import * as canal from './canal.js';
import * as banks from './banks.js';
import * as skyline from './skyline.js';
import * as koiMod from './koi.js';
import * as rain from './rain.js';
import * as steamMod from './steam.js';

const tick = () => new Promise(r => setTimeout(r));

function exposureAt(t) {
  let e = 1.9;
  e = lerp(e, 1.6, pulse(10, 12, 18, 20, t));
  e = lerp(e, 2.0, pulse(23, 25, 30, 32, t));
  e = lerp(e, 2.1, pulse(31, 32, 45, 46, t));
  e *= lerp(1.0, 1.22, smooth(40, 43, t));
  return e;
}

function fogAt(t) {
  let f = 1;
  f = lerp(f, 0.45, pulse(23, 24, 30, 31, t));
  f = lerp(f, 0.5, pulse(31, 32, 37.5, 39, t));
  f = lerp(f, 0.3, pulse(37.5, 41, 45, 46, t));
  return f;
}

export async function createFilm(canvas, { samples = 4, scale = 1, only = null } = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: false, alpha: false, depth: false, stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  renderer.info.autoReset = false;
  renderer.sortObjects = true;

  const camera = new THREE.PerspectiveCamera(50, canvas.width / canvas.height, 0.05, 900);
  camera.layers.enable(1);
  const scene = new THREE.Scene();
  const underScene = new THREE.Scene();
  const rig = new Rig();

  U.tNoise.value = buildNoise();
  U.uFogDen.value = 0.0095;
  await tick();
  const base = new URL('../assets/fonts', import.meta.url).href;
  await loadFonts(base);
  await tick();
  const atlas = buildAtlas();
  U.tAtlas.value = atlas.texture;
  Kit.atlas = atlas;
  await tick();
  const surf = buildSurfaces(renderer);
  U.tAlbedo.value = surf.albedo;
  U.tNormal.value = surf.normal;
  await tick();

  const ctx = { rig, atlas, U, layout: {}, steam: [] };
  const parts = {};
  const updates = [];
  const modelDefs = [
    ['street', street],
    ['ramen', ramen],
    ['props', props],
    ['canal', canal],
    ['banks', banks],
    ['skyline', skyline],
  ];
  for (const [name, mod] of modelDefs) {
    if (only && !only.includes(name)) continue;
    try {
      const r = mod.build(ctx);
      parts[name] = r;
      if (r.meshes) for (const m of r.meshes) { if (m !== r.bedMesh) scene.add(m); }
      if (r.update) updates.push(r.update);
      if (name === 'ramen' && r.steam) ctx.steam.push(...r.steam);
    } catch (e) { console.error(name, e); }
    await tick();
  }
  rig.bake();
  await tick();

  let postW = Math.max(2, Math.round(canvas.width * scale));
  let postH = Math.max(2, Math.round(canvas.height * scale));
  const streetMirror = new Mirror(0, Math.round(postW / 2), Math.round(postH / 2));
  const canalMirror = new Mirror(-1.7, Math.round(postW / 2), Math.round(postH / 2));

  const groundMat = groundMaterial(streetMirror);
  const rr = atlas.rects;
  if (rr.r_stop && rr.r_manhole && groundMat.uniforms && groundMat.uniforms.uDecalRect) {
    const v = groundMat.uniforms.uDecalRect.value;
    v[0].set(rr.r_stop.u0, rr.r_stop.v0, rr.r_stop.u1, rr.r_stop.v1);
    v[1].set(rr.r_manhole.u0, rr.r_manhole.v0, rr.r_manhole.u1, rr.r_manhole.v1);
  }
  const gk = new Kit();
  gk.surf('paving', '#ffffff', { wet: 1, rough: 0 });
  const tileGround = (x0, x1, z0, z1) => {
    for (let x = x0; x < x1 - 1e-3; x += 4) {
      const xe = Math.min(x + 4, x1);
      for (let z = z0; z < z1 - 1e-3; z += 4) {
        const ze = Math.min(z + 4, z1);
        gk.quad([x, 0, z], [x, 0, ze], [xe, 0, ze], [xe, 0, z]);
      }
    }
  };
  tileGround(-3.3, 3.3, 0, 36);
  tileGround(-60, 130, -4, 0);
  tileGround(-60, 130, -20, -16);
  const groundMesh = new THREE.Mesh(gk.geometry(), groundMat);
  groundMesh.layers.set(1);
  groundMesh.name = 'ground';
  scene.add(groundMesh);
  await tick();

  const underTarget = new THREE.WebGLRenderTarget(Math.round(postW / 2), Math.round(postH / 2), {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });

  let water = null;
  try {
    water = new Water(canalMirror);
    water.setUnder(underTarget.texture);
    scene.add(water.mesh);
  } catch (e) { console.error('water', e); }
  await tick();

  if (!only || only.includes('rain')) {
    try {
      const r = rain.build(ctx);
      parts.rain = r;
      if (r.meshes) for (const m of r.meshes) scene.add(m);
      if (r.update) updates.push(r.update);
    } catch (e) { console.error('rain', e); }
  }
  await tick();
  if (!only || only.includes('steam')) {
    try {
      const r = steamMod.build(ctx);
      parts.steam = r;
      if (r.meshes) for (const m of r.meshes) scene.add(m);
      if (r.update) updates.push(r.update);
    } catch (e) { console.error('steam', e); }
  }
  await tick();
  if (!only || only.includes('koi')) {
    try {
      const r = koiMod.build(ctx);
      parts.koi = r;
      if (r.group) underScene.add(r.group);
      if (r.update) updates.push(r.update);
    } catch (e) { console.error('koi', e); }
  }
  if (parts.canal && parts.canal.bedMesh) underScene.add(parts.canal.bedMesh);
  await tick();

  const post = new Post(renderer, postW, postH, samples);

  function setScale(s) {
    scale = s;
    postW = Math.max(2, Math.round(canvas.width * scale));
    postH = Math.max(2, Math.round(canvas.height * scale));
    post.setSize(postW, postH);
    streetMirror.setSize(Math.round(postW / 2), Math.round(postH / 2));
    canalMirror.setSize(Math.round(postW / 2), Math.round(postH / 2));
    underTarget.setSize(Math.round(postW / 2), Math.round(postH / 2));
  }

  scene.traverse(o => {
    if (!o.isMesh) return;
    if (o.name.startsWith('hologram') || o.userData.moves) return;
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  });
  if (parts.canal && parts.canal.bedMesh) {
    parts.canal.bedMesh.updateMatrix();
    parts.canal.bedMesh.matrixAutoUpdate = false;
  }
  renderer.compile(scene, camera);
  renderer.compile(underScene, camera);

  function draw(time, fade = 1) {
    const t = ((time % DURATION) + DURATION) % DURATION;
    flickers(t);
    poseCamera(camera, t);
    U.uTime.value = t;
    U.uFogDen.value = 0.0095 * lerp(1, 0.35, smooth(38.5, 41.5, t));
    U.uCam.value.copy(camera.position);
    U.uRes.value.set(postW, postH);
    rig.update(t, camera);
    for (const u of updates) u(t, camera);
    renderer.info.reset();

    if (t < 26.5 || t > 30.5) streetMirror.render(renderer, scene, camera);
    if (t > 18.5) canalMirror.render(renderer, scene, camera);

    if (t >= 22 && t < 34) {
      if (water) water.uniforms.uUnder.value = 1;
      renderer.setRenderTarget(underTarget);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(underScene, camera);
    } else {
      if (water) water.uniforms.uUnder.value = 0;
    }

    renderer.setRenderTarget(post.scene);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);

    const L = lens(t);
    const look = {
      time: t,
      fade: fade * curtain(t),
      focus: L.focus,
      aperture: L.aperture,
      exposure: exposureAt(t),
      bloom: 0.12,
      fog: fogAt(t),
      ao: 1,
      sat: 1.16,
      tint: [0.2, 0.45, 0.9],
    };
    renderer.setRenderTarget(null);
    post.finish(camera, look);
  }

  return { renderer, scene, camera, post, rig, draw, parts, setScale };
}
