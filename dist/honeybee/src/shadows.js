// Three shadow maps. The far one covers the whole meadow and is drawn once;
// the near one moves with the camera; the hive one moves with the action and
// starts only ~14 cm from its centre so walls and lid do not block it.
import * as THREE from 'three';
import { U, CASTS } from './shared.js';

export class Shadows {
  constructor(renderer, scene, culls) {
    this.renderer = renderer;
    this.scene = scene;
    this.culls = culls || [];
    const make = (n) => {
      const rt = new THREE.WebGLRenderTarget(n, n, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      const d = (rt.depthTexture = new THREE.DepthTexture(n, n, THREE.UnsignedIntType));
      d.compareFunction = THREE.LessEqualCompare;
      d.minFilter = d.magFilter = THREE.LinearFilter;
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 420);
      cam.layers.set(CASTS);
      return { rt, cam, n, drawn: false };
    };
    this.far = make(4096);
    this.near = make(2048);
    this.hive = make(2048);
    U.uShN.value = this.near.rt.depthTexture;
    U.uShF.value = this.far.rt.depthTexture;
    U.uShH.value = this.hive.rt.depthTexture;
    // a map that has not been drawn yet reads as fully lit: clear to far depth
    for (const m of [this.near, this.far, this.hive]) {
      renderer.setRenderTarget(m.rt);
      renderer.clear(true, true, false);
    }
    this.farDone = false;
  }

  // Position a shadow camera, snap it to its texel grid so edges do not crawl,
  // then draw every shadow caster into it with depth materials. Only depth is
  // written: colour is not used, so it is never cleared.
  shoot(map, center, radius, near, far, dir, matrix, cullOpts) {
    const { cam, rt, n } = map;
    cam.left = cam.bottom = -radius;
    cam.right = cam.top = radius;
    cam.near = near; cam.far = far;
    cam.updateProjectionMatrix();
    cam.position.copy(center).addScaledVector(dir, (near + far) * 0.5);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    const texel = (2 * radius) / n;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const x = cam.position.dot(right), y = cam.position.dot(up);
    cam.position.addScaledVector(right, Math.round(x / texel) * texel - x)
              .addScaledVector(up, Math.round(y / texel) * texel - y);
    cam.updateMatrixWorld();
    matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    // the world size of one texel, for the normal offset and the PCF radius
    if (map === this.near) U.uShNT.value = texel;
    else if (map === this.far) U.uShFT.value = texel;
    else U.uShHT.value = texel;
    // let every module cull for this shadow camera
    for (const c of this.culls) c(cam, cullOpts);
    const swapped = [];
    this.scene.traverseVisible((o) => {
      if (!o.isMesh || !o.layers.isEnabled(CASTS) || !o.material.userData.depth) return;
      swapped.push(o, o.material);
      o.material = o.material.userData.depth;
    });
    this.renderer.setRenderTarget(rt);
    this.renderer.clear(false, true, false);
    this.renderer.render(this.scene, cam);
    for (let i = 0; i < swapped.length; i += 2) swapped[i].material = swapped[i + 1];
    map.drawn = true;
  }

  // plan = { sun: {center, r} | null, hive: {center, r} | null }. A map is
  // redrawn only when its plan is given.
  update(t, camera, plan) {
    const sun = plan && plan.sun, hive = plan && plan.hive;
    // far: static, drawn once
    if (!this.farDone) {
      this.shoot(this.far, new THREE.Vector3(0, 0, -700), 860, 1, 4000, U.uSunDir.value, U.uShFM.value, { from: camera.position });
      this.farDone = true;
    }
    U.uShFOn.value = this.far.drawn ? 1 : 0;
    // near: moves with the camera. Depth range 1..600 with the camera 300 cm
    // from the centre, so the camera sits in the middle of the range.
    if (sun) {
      this.shoot(this.near, sun.center, sun.r, 1, 600, U.uSunDir.value, U.uShNM.value, { from: camera.position });
      U.uShNOn.value = 1;
    } else U.uShNOn.value = 0;
    // hive: starts only ~14 cm from the centre along uHiveDir, depth ~28 cm
    if (hive) {
      this.shoot(this.hive, hive.center, hive.r, 1, 29, U.uHiveDir.value, U.uShHM.value, { from: camera.position });
      U.uShHOn.value = 1;
    } else U.uShHOn.value = 0;
  }

  // The far map, drawn once at load. stage() may set up the frame.
  drawFar(stage) {
    if (this.farDone) return;
    const restore = stage ? stage() : null;
    this.shoot(this.far, new THREE.Vector3(0, 0, -700), 860, 1, 4000, U.uSunDir.value, U.uShFM.value, { from: new THREE.Vector3() });
    if (restore) restore();
    this.farDone = true;
  }
}
