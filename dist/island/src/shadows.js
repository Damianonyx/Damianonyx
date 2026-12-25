// Two shadow maps. The near one is redrawn every frame around the action; the
// far one covers the island and is drawn once for the sun and once for the moon.
import * as THREE from 'three';
import { U, CASTS } from './shared.js';

export class Shadows {
  constructor(renderer, scene, size = 2048) {
    this.renderer = renderer;
    this.scene = scene;
    const make = (n) => {
      const rt = new THREE.WebGLRenderTarget(n, n, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      const d = (rt.depthTexture = new THREE.DepthTexture(n, n, THREE.UnsignedIntType));
      d.compareFunction = THREE.LessEqualCompare;
      d.minFilter = d.magFilter = THREE.LinearFilter;
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 420);
      cam.layers.set(CASTS);
      return { rt, cam, n };
    };
    this.near = make(size);
    this.far = make(size);
    U.uShN.value = this.near.rt.depthTexture;
    U.uShF.value = this.far.rt.depthTexture;
    // a map must have been drawn to before anything may read it
    renderer.setRenderTarget(this.near.rt);
    renderer.clear();
    this.farKey = null;
  }
  shoot(map, center, radius, matrix, culler) {
    const { cam, rt, n } = map, d = U.uKeyDir.value;
    cam.left = cam.bottom = -radius;
    cam.right = cam.top = radius;
    cam.updateProjectionMatrix();
    cam.position.copy(center).addScaledVector(d, 200);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    // hold the grid of texels still while the view moves, or edges would crawl
    const texel = (2 * radius) / n, right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const x = cam.position.dot(right), y = cam.position.dot(up);
    cam.position.addScaledVector(right, Math.round(x / texel) * texel - x).addScaledVector(up, Math.round(y / texel) * texel - y);
    cam.updateMatrixWorld();
    matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    if (map === this.far) culler.all();
    else culler.see(cam);
    const swapped = [];
    this.scene.traverseVisible((o) => {
      if (!o.isMesh || !o.layers.isEnabled(CASTS) || !o.material.userData.depth) return;
      swapped.push(o, o.material);
      o.material = o.material.userData.depth;
    });
    this.renderer.setRenderTarget(rt);
    this.renderer.clear();
    this.renderer.render(this.scene, cam);
    for (let i = 0; i < swapped.length; i += 2) swapped[i].material = swapped[i + 1];
  }
  /** near: { x, y, z, r } or null when the light is too dim to matter. */
  update(key, near, stage, culler) {
    if (this.farKey !== key) {
      const restore = stage();
      U.uShNOn.value = 0;
      this.shoot(this.far, new THREE.Vector3(0, 8, 0), 138, U.uShFM.value, culler);
      restore();
      this.farKey = key;
    }
    U.uShNOn.value = near ? 1 : 0;
    if (near) this.shoot(this.near, new THREE.Vector3(near.x, near.y, near.z), near.r, U.uShNM.value, culler);
  }
}
