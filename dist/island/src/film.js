// Builds the island and draws any moment of the film. Every frame depends only
// on the film time, so the live player and the video show the same thing.
import * as THREE from 'three';
import { DURATION, curtain, storm, night, shipPose, swell, rain } from './timeline.js';
import { U } from './shared.js';
import { noiseTexture, leafAtlas } from './textures.js';
import { buildTerrain, setWetline } from './terrain.js';
import { buildSky } from './sky.js';
import { buildOcean } from './ocean.js';
import { setLight, MOONRISE } from './light.js';
import { Shadows } from './shadows.js';
import { Post } from './post.js';
import { poseCamera, lens, eye } from './camera.js';
import { buildPlants } from './scatter.js';
import { woodMaterial, clothMaterial, buildBoardwalk } from './wood.js';
import { buildShip } from './ship.js';
import { buildHouse } from './house.js';
import { buildFalls } from './falls.js';
import { buildStorm } from './fx.js';
import { buildLife } from './life.js';
import { HOUSE } from './layout.js';
import { pulse, smooth, lerp } from './util.js';

export async function createFilm(canvas, { samples = 4 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 1);
  renderer.info.autoReset = false;
  const breathe = () => new Promise((r) => setTimeout(r));

  U.uNoise.value = noiseTexture();
  await breathe();
  const atlas = leafAtlas();
  await breathe();

  /** `scene` holds what stands behind the water, `over` the water and all that is see-through. */
  const scene = new THREE.Scene(), over = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.15, 8000), before = camera.clone();

  const terrain = await buildTerrain(breathe);
  scene.add(terrain.group);
  const sky = buildSky(renderer);
  scene.add(sky.group);
  const ocean = buildOcean(renderer);
  over.add(ocean.sea, ocean.lagoon);

  /** Everything else: { group, over?, update(t, camera), from, to } shown only between those times. */
  const parts = [];
  const plants = await buildPlants(terrain, atlas, breathe);
  parts.push(...plants.parts);
  await breathe();
  const wood = woodMaterial(), cloth = clothMaterial();
  parts.push({ group: buildBoardwalk(wood, terrain.ground), fixed: true }, buildShip(wood, cloth), { ...buildHouse(wood, plants.leaf, plants.crown, terrain.ground), fixed: true });
  await breathe();
  parts.push(buildFalls(), buildStorm(terrain, atlas, eye), ...buildLife(atlas, terrain.ground));
  await breathe();

  for (const p of parts) {
    scene.add(p.group);
    if (p.over) over.add(p.over);
  }

  const shadows = new Shadows(renderer, scene);
  const post = new Post(renderer, canvas.width, canvas.height, samples);
  const back = new THREE.Matrix4(), look = {};
  const resize = () => (sky.px.value = post.h / 1080);
  resize();

  // The far shadow map shows only what stays put, in a light breeze at time 0,
  // so it comes out the same whichever moment happens to be drawn first.
  const calm = { uTime: 0, uWindT: 0, uWind: 0.16 };
  const stage = () => {
    const was = parts.map((p) => p.group.visible), held = Object.keys(calm).map((k) => [k, U[k].value]);
    for (const p of parts) p.group.visible = !!p.fixed;
    for (const k in calm) U[k].value = calm[k];
    return () => {
      parts.forEach((p, i) => (p.group.visible = was[i]));
      for (const [k, v] of held) U[k].value = v;
    };
  };

  function draw(time, fade = 1) {
    const t = ((time % DURATION) + DURATION) % DURATION;
    const light = setLight(t);
    poseCamera(before, t - 1 / 200);
    poseCamera(camera, t);
    // clip space now -> world -> clip space a third of a frame ago
    back.multiplyMatrices(before.projectionMatrix, before.matrixWorldInverse).multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);

    ocean.update(t);
    setWetline(swell(t));
    sky.update(t);
    const ship = shipPose(t);
    ocean.uniforms.uShip.value.set(ship.x, 0, ship.z);
    ocean.uniforms.uHead.value.set(-Math.sin(ship.heading), -Math.cos(ship.heading));
    ocean.uniforms.uShipV.value = ship.speed;
    for (const p of parts) {
      p.group.visible = t >= (p.from ?? -1) && t <= (p.to ?? 99);
      if (p.over) p.over.visible = p.group.visible;
      if (p.group.visible) p.update?.(t, camera, { ship, float: ocean.float });
    }

    /* shadows: the ship, then the walk, later the treehouse */
    let near = null;
    if (t < 8.2) near = { x: ship.x, y: 8, z: ship.z, r: 24 };
    else if (t < 23) {
      const f = new THREE.Vector3(0, 0, -15).applyQuaternion(camera.quaternion).add(camera.position);
      near = { x: f.x, y: f.y, z: f.z, r: 25 };
    } else if (t > 31) near = { x: HOUSE.x - 2, y: HOUSE.deck - 2, z: HOUSE.z + 3, r: 22 };
    if (t > 23 && t < 31) near = null;
    shadows.update(t < MOONRISE ? 'sun' : 'moon', near, stage, plants.culler);

    /* picture */
    plants.culler.see(camera, 0.0009);
    renderer.info.reset();
    renderer.setRenderTarget(post.scene);
    renderer.clear();
    renderer.render(scene, camera);
    ocean.aim(camera, post.scene);
    ocean.uniforms.tScene.value = post.scene.texture;
    ocean.uniforms.tDepth.value = post.scene.depthTexture;
    ocean.lagoon.visible = (t > 5 && t < 24) || t > 40;
    renderer.setRenderTarget(post.scene);
    renderer.render(over, camera);

    const glass = lens(t);
    Object.assign(look, {
      time: t, fade: fade * curtain(t), focus: glass.focus, aperture: glass.aperture, ao: 1,
      exposure: light.exposure * lerp(1, 1.36, pulse(10.4, 12.2, 16.8, 20, t)),
      bloom: 0.055 + 0.05 * night(t),
      sat: 1.1 - 0.22 * storm(t), cool: Math.max(storm(t), night(t)),
      shafts: 0.05 * pulse(9.2, 11.2, 19.4, 21, t) + 0.028 * pulse(33.5, 35.5, 40, 41.5, t), reach: 42,
    });
    post.finish(camera, look, back);
  }

  return {
    renderer, scene, over, camera, post, draw, look, parts, shadows, terrain,
    setScale(s) {
      post.setSize(Math.round(canvas.width * s), Math.round(canvas.height * s));
      resize();
    },
  };
}
