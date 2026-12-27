// The sunrise sky: baked once into an equirectangular HDR texture (real fbm
// clouds, golden rims near the low sun, mauve bases), then drawn every frame by
// a cheap dome shader that adds the sun disc. No sun disc in the texture.
import * as THREE from 'three';
import { U, SKY_GLSL } from './shared.js';
import { SUN } from './layout.js';

const EQ_W = 4096, EQ_H = 2048;

// One-off bake: full fbm is fine here because it runs once, not per frame.
const BAKE_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BAKE_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform vec3 uSun;
${SKY_GLSL}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.7); a *= 0.5; }
  return s;
}

void main() {
  // The inverse of skyUv() in shared.js.
  float phi = (vUv.x - 0.5) * 6.28318530718, lat = (vUv.y - 0.5) * 3.14159265359;
  vec3 d = vec3(cos(lat) * cos(phi), sin(lat), cos(lat) * sin(phi));
  float el = d.y;

  vec3 col = skyBase(d);

  float sd = max(dot(d, uSun), 0.0);
  float horiz = 1.0 - abs(el);

  // Thin high cirrus: stretched fbm, only well above the horizon.
  if (el > 0.015) {
    vec2 cp = d.xz / (el + 0.18);
    float cir = fbm(cp * vec2(0.55, 1.9) + vec2(3.1, 8.7));
    cir = smoothstep(0.52, 0.86, cir) * smoothstep(0.02, 0.22, el);
    vec3 cirCol = mix(vec3(0.30, 0.26, 0.34), vec3(1.15, 0.72, 0.55), pow(sd, 3.0));
    col = mix(col, cirCol, cir * 0.35);
  }

  // Soft broken cumulus on a virtual plane above the viewer.
  if (el > 0.004) {
    vec2 p = d.xz / (el + 0.10);
    p *= 0.55;
    float base = fbm(p * 0.5 + vec2(11.3, 4.9));
    float det = fbm(p * 1.7 + vec2(31.7, 17.2));
    float dens = base * 0.72 + det * 0.28;
    float cover = smoothstep(0.50, 0.78, dens);
    // Fake self-shadowing: sample the cloud field slightly toward the sun.
    vec2 sp = p + uSun.xz * (0.10 / max(uSun.y, 0.05));
    float lit = fbm(sp * 0.5 + vec2(11.3, 4.9)) * 0.72 + fbm(sp * 1.7 + vec2(31.7, 17.2)) * 0.28;
    float thick = clamp((dens - lit) * 6.0 + 0.45, 0.0, 1.0);
    float rim = pow(sd, 5.0) * (1.0 - thick);
    vec3 shadowCol = mix(vec3(0.34, 0.28, 0.38), vec3(0.55, 0.38, 0.42), pow(sd, 2.0));
    vec3 litCol = mix(vec3(0.95, 0.80, 0.72), vec3(1.35, 0.85, 0.55), pow(sd, 3.0));
    vec3 cloud = mix(shadowCol, litCol, 1.0 - thick);
    cloud += vec3(1.3, 0.65, 0.35) * rim * 0.9;
    // Fade the deck out at the horizon into the haze.
    float fade = smoothstep(0.004, 0.09, el);
    col = mix(col, cloud, cover * fade * 0.85);
  }

  // Warm glow around the sun (the disc itself is drawn by the dome).
  col += vec3(1.0, 0.55, 0.28) * pow(sd, 24.0) * 0.55;
  col += vec3(1.0, 0.62, 0.38) * pow(sd, 6.0) * 0.18 * horiz;

  // Below the horizon: dark green-brown ground, fading from the horizon haze.
  vec3 gnd = mix(vec3(0.10, 0.115, 0.07), vec3(0.035, 0.045, 0.028), smoothstep(0.0, -0.4, el));
  col = mix(col, gnd, smoothstep(0.004, -0.03, el));

  gl_FragColor = vec4(min(col, vec3(12.0)), 1.0);
}
`;

// Per-frame dome: one texture fetch plus the analytic sun disc.
const DOME_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const DOME_FRAG = /* glsl */`
precision highp float;
varying vec3 vDir;
uniform sampler2D uSkyTex;
uniform vec3 uSun;
void main() {
  vec3 d = normalize(vDir);
  vec3 col = textureLod(uSkyTex, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5), 0.0).rgb;
  float sd = dot(d, uSun);
  // Sun disc: ~2.6x real angular size, soft limb, HDR 60.
  float disc = smoothstep(0.99955, 0.99975, sd);
  col += vec3(1.0, 0.86, 0.66) * disc * 60.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

export function buildSky(renderer) {
  // Bake the equirect sky once. A bare scene with a fullscreen triangle.
  const bakeScene = new THREE.Scene();
  const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  const bakeMat = new THREE.ShaderMaterial({
    vertexShader: BAKE_VERT,
    fragmentShader: BAKE_FRAG,
    uniforms: { uSun: { value: SUN.clone() }, uSunDir: U.uSunDir, uSunCol: U.uSunCol, uSkyTex: { value: null } },
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(tri, bakeMat);
  quad.frustumCulled = false;
  bakeScene.add(quad);

  const target = new THREE.WebGLRenderTarget(EQ_W, EQ_H, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    wrapS: THREE.RepeatWrapping,
    depthBuffer: false,
    stencilBuffer: false,
  });
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.clear(true, false, false);
  renderer.render(bakeScene, bakeCam);
  renderer.setRenderTarget(prev);
  bakeMat.dispose();
  tri.dispose();

  U.uSkyTex.value = target.texture;

  const domeMat = new THREE.ShaderMaterial({
    vertexShader: DOME_VERT,
    fragmentShader: DOME_FRAG,
    uniforms: {
      uSkyTex: U.uSkyTex,
      uSun: { value: SUN.clone() },
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(20000, 32, 16), domeMat);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  dome.matrixAutoUpdate = true;

  const group = new THREE.Group();
  group.add(dome);

  return {
    group,
    target,
    update(t, camera) {
      // The dome rides with the camera so the sky is always at infinity.
      dome.position.copy(camera.position);
    },
  };
}
