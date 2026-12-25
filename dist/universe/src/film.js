// Builds the world and draws any moment of the film. Every frame is a pure
// function of the loop time, which is what makes the loop seamless.
import * as THREE from '../vendor/three.module.min.js';
import { DURATION, CUE } from './timeline.js';
import { U } from './shared.js';
import { noiseTexture } from './textures.js';
import { buildEnvironments } from './env.js';
import { buildMaterials } from './materials.js';
import { buildWatch } from './watch.js';
import { buildEye } from './eye.js';
import { buildWings } from './wings.js';
import { buildTunnel } from './tunnel.js';
import { buildSpace } from './space.js';
import { buildSky } from './sky.js';
import { Post } from './post.js';
import { poseCamera, REBASE, WORLD_TO_LOCAL } from './camera.js';
import { lerp, smooth, smoother, pulse, TAU } from './util.js';

export const WIDTH = 1920;
export const HEIGHT = 1080;

export async function createFilm(canvas, { samples = 4, scale = 1 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 1);

  const breathe = () => new Promise((r) => setTimeout(r));
  U.uNoise.value = noiseTexture();
  const env = buildEnvironments(renderer);
  await breathe();
  const M = buildMaterials();
  await breathe();
  const scene = new THREE.Scene();
  scene.environment = env.studio;
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 400);

  const sky = buildSky(renderer);
  const watch = buildWatch(M);
  await breathe();
  const eye = buildEye(renderer);
  await breathe();
  const wings = buildWings();
  const tunnel = buildTunnel(M);
  await breathe();
  const space = buildSpace(M);
  scene.add(sky.group, sky.dust, watch.root, eye.group, wings.group, tunnel.group, space.group);
  await breathe();

  /* ---------- lamps ---------- */
  // one shadow-casting key: a studio lamp for the watch, the Sun for Saturn
  const key = new THREE.DirectionalLight(0xffffff, 3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 80;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 4;
  const rim = new THREE.DirectionalLight(0x9cc4ff, 1);
  const lampA = new THREE.PointLight(0xffc27a, 0, 60, 1.6);
  const lampB = new THREE.PointLight(0x7fb4ff, 0, 60, 1.6);
  scene.add(key, key.target, rim, rim.target, lampA, lampB);

  const post = new Post(renderer, Math.round(canvas.width * scale), Math.round(canvas.height * scale), samples);
  const resize = () => {
    sky.starU.uPx.value = post.h / 1080;
    sky.dustU.uH.value = post.h;
    tunnel.setHeight(post.h);
  };
  resize();

  const identity = new THREE.Matrix4();
  const warm = new THREE.Color(1.0, 0.9, 0.76), sun = new THREE.Color(1.0, 0.95, 0.87), v = new THREE.Vector3();
  const look = { bloom: 0.2, chroma: 0.02, warp: 0, radial: 0, exposure: 1, vignette: 1, flash: 0, fade: 1, ao: 1, aoRadius: 0.5, maxCoc: 26, deep: 0, time: 0 };

  function draw(time, fade = 1) {
    const t = ((time % DURATION) + DURATION) % DURATION;
    U.uTime.value = t;
    const lens = poseCamera(camera, t, watch);
    const inTunnel = t > CUE.portal - 0.5 && t < CUE.tunnelEnd + 1.6;
    const inSpace = t > 24 && t < 43.4;

    watch.root.visible = t < REBASE || t > CUE.sweepStart - 0.05;
    if (watch.root.visible) watch.update(t);
    eye.update(t);
    wings.update(t);
    tunnel.update(t, camera, inTunnel);
    space.update(t, camera, watch, renderer);

    // the tunnel is built in unrolled space; bring it into the current frame
    tunnel.group.matrix.copy(t >= REBASE ? WORLD_TO_LOCAL : identity);
    tunnel.group.matrixWorldNeedsUpdate = true;

    /* sky */
    const starry = smooth(CUE.portal, CUE.cross, t) * (1 - smooth(41.0, 43.6, t));
    sky.skyU.uSpace.value = starry;
    sky.skyU.uGain.value = lerp(1, smooth(25.6, 28.2, t), pulse(17.4, 18.2, 27.4, 28.3, t));
    sky.skyU.uGlow.value = 1 + 1.6 * pulse(10.5, 13.5, 16, 17.5, t);
    sky.dustU.uAmount.value = (t < 24 ? 1 - smooth(16.6, 17.8, t) : smooth(42.0, 44.6, t)) * 0.9;
    sky.dust.visible = sky.dustU.uAmount.value > 0.001;

    /* light */
    const inWatch = t < 24 ? 1 : smooth(39.0, 41.8, t);
    scene.environment = t > REBASE && t < 33 ? env.vortex : env.studio;
    // tunnel reflections stay put while the frame of reference turns
    scene.environmentRotation.set(t >= REBASE && t < 33 ? Math.PI / 2 : 0, 0, 0);
    if (t < REBASE || t > 33) scene.environmentRotation.set(0, 0.35 * Math.sin((TAU * t) / DURATION * 2), 0);
    const tunnelLight = pulse(17.5, 18.4, 27.4, 28.6, t);
    // studio and vortex reflections trade places while both are dim
    scene.environmentIntensity = t < REBASE ? lerp(0.92, 0.5, smooth(17.4, 18.1, t)) : t < 33 ? lerp(t < 20 ? 0.5 : 0, 1, t < 20 ? smooth(REBASE, 19, t) : tunnelLight) : 0.92 * smooth(39.2, 42.6, t) + 0.02;

    const spread = t < 24 ? smooth(9, 13, t) * (1 - smooth(15.6, 17.4, t)) : 1 - smooth(39.6, 42.8, t);
    if (t > REBASE && t < 39.6) {
      // sunlight, already glinting down the tunnel from its far end
      v.copy(U.uSun.value).multiplyScalar(30);
      key.position.copy(v);
      key.color.copy(sun);
      key.intensity = 7.5 * smooth(REBASE, 18.8, t);
    } else {
      const k = t < 24 ? 0 : 1 - smoother(39.6, 42.4, t);
      v.copy(U.uSun.value).multiplyScalar(30).lerp(new THREE.Vector3(-13, 17, 21), 1 - k);
      key.position.copy(v);
      key.color.copy(warm).lerp(sun, k);
      key.intensity = t < 24 ? 3.4 * (1 - smooth(17.4, 18.1, t)) : lerp(3.4, 7.5, k);
    }
    const S = lerp(6.6, 17, spread) * (t < 24 ? lerp(1, 0.55, smooth(4.4, 6.0, t) * (1 - smooth(7.6, 9.2, t))) : 1);
    const sc = key.shadow.camera;
    if (Math.abs(sc.right - S) > 1e-4) {
      sc.left = sc.bottom = -S;
      sc.right = sc.top = S;
      sc.updateProjectionMatrix();
    }
    key.castShadow = !(t > REBASE && t < 39);
    rim.position.set(9, 4, -12);
    rim.intensity = 1.9 * inWatch * (t < 24 ? 1 - smooth(17.2, 18, t) : 1);

    /* tunnel lamps ride with the camera */
    v.set(0, 0, -7).applyMatrix4(camera.matrixWorld);
    lampA.position.copy(v);
    lampA.intensity = 2.2 * tunnelLight;
    v.set(3.5, 2.5, -20).applyMatrix4(camera.matrixWorld);
    lampB.position.copy(v);
    lampB.intensity = 16 * tunnelLight;

    /* lens and grade */
    look.time = t;
    look.focus = lens.focus;
    look.aperture = lens.aperture;
    look.deep = pulse(27.2, 28.4, 41.8, 43.4, t);
    look.fade = fade;
    look.warp = pulse(18.1, 20.5, 25.8, 28.3, t);
    look.radial = 0.055 * pulse(17.3, 18.4, 19.4, 21.5, t) + 0.010 * pulse(19, 21, 26, 28, t) + 0.05 * pulse(26.4, 27.5, 27.9, 29.0, t);
    look.chroma = 0.010 + 0.012 * look.warp + 0.03 * pulse(17.4, 18.0, 18.2, 19, t);
    look.bloom = 0.2 + 0.12 * pulse(12, 14, 16, 17.5, t) + 0.12 * look.warp + 0.14 * pulse(39.0, 39.8, 41.4, 42.4, t);
    look.exposure = 1.0;
    look.vignette = 1;
    look.flash = pulse(27.3, 27.95, 27.95, 28.9, t) ** 3;
    look.ao = t > 28.5 && t < 38.6 ? 0.35 : 1;
    look.aoRadius = t > 33 && t < 38.6 ? 0.03 : lerp(0.55, 0.3, pulse(4, 5.5, 7.5, 9, t));

    renderer.shadowMap.autoUpdate = key.castShadow;
    post.render(scene, camera, look);
  }

  return {
    renderer, scene, camera, post, draw, look,
    setScale(s) {
      post.setSize(Math.round(canvas.width * s), Math.round(canvas.height * s));
      resize();
    },
  };
}
