// Draws one shader over a whole picture.
import * as THREE from 'three';

const scene = new THREE.Scene(), camera = new THREE.Camera();
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
quad.frustumCulled = false;
scene.add(quad);

export const QUAD_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
export const pass = (fragmentShader, uniforms, extra = {}) =>
  new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });
export function drawTo(renderer, material, target) {
  quad.material = material;
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
}
