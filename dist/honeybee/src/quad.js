// Full-screen passes: one triangle, one shader, no depth.
import * as THREE from 'three';

const VS = /* glsl */`
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
const quad = new THREE.Mesh(geo, null);
quad.frustumCulled = false;
const scene = new THREE.Scene();
scene.add(quad);
const camera = new THREE.Camera();

// pass(fragmentShader, uniforms, extra) -> ShaderMaterial (GLSL3, no depth, no tone map)
export const pass = (fragmentShader, uniforms, extra = {}) =>
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VS,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    ...extra,
  });

// drawTo(renderer, material, target) draws the quad over the whole target (null = canvas)
export function drawTo(renderer, material, target) {
  quad.material = material;
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
}
