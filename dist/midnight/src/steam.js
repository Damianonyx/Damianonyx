import * as THREE from 'three';
import { rng, clamp } from './util.js';
import { uniforms, GLSL_MATH, GLSL_LIGHT } from './shared.js';

const _cam = new THREE.Vector3();

function baseQuad() {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
  ], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
  ], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([
    0, 0, 1, 0, 1, 1, 0, 1,
  ], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

function makeMaterial(uni, vertexShader, fragmentShader) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: uni,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendEquationAlpha: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
}

export function build(ctx) {
  const uni = uniforms();
  const list = (ctx.steam || []).slice();
  list.push({ pos: [-1.9, 0.03, 18.4], radius: 0.275, rate: 0.35, kind: 'grate', rise: 1.2, opacity: 0.065, lean: 0.30 });
  list.push({ pos: [2.9, 3.2, 18.8], radius: 0.22, rate: 1.20, kind: 'vent', rise: 0.65, opacity: 0.14 });

  // The canal mist is a set of long-lived, very faint sources rather than a screen overlay.
  const r = rng(0x57ea);
  for (let i = 0; i < 24; i++) {
    list.push({
      pos: [-32 + i * 5.5 + r() * 2.0, -1.55 + r() * 1.10, -14.0 + r() * 8.0],
      radius: 3.5 + r() * 3.0,
      rate: 0.04,
      kind: 'mist',
      rise: 0.015 + r() * 0.02,
      opacity: 0.0036 + r() * 0.0028,
    });
  }

  const PER = 26;
  const count = list.length * PER;
  const aPos = new Float32Array(count * 4);
  const aSeed = new Float32Array(count * 4);
  const aParams = new Float32Array(count * 4);
  const aStyle = new Float32Array(count * 4);
  const aStyle2 = new Float32Array(count * 4);
  let n = 0;
  for (let s = 0; s < list.length; s++) {
    const src = list[s];
    const kind = src.kind || (src.mist ? 'mist' : 'normal');
    const mist = kind === 'mist';
    const pot = kind === 'pot';
    const bowl = kind === 'bowl';
    const hot = src.hot || pot || bowl ||
      (src.pos[0] > 3.15 && src.pos[2] > 3.4 && src.pos[2] < 9.4 && src.pos[1] < 3.2);
    const lean = src.lean !== undefined ? src.lean : 0.0;
    const rate = src.rate === undefined ? 0.5 : src.rate;
    for (let j = 0; j < PER; j++) {
      const life = mist ? 16 + r() * 8 :
        (pot ? 4.5 + r() * 2.5 : (bowl ? 2.6 + r() * 1.4 : clamp(26 / Math.max(rate, 0.5), 3, 12) * (0.85 + r() * 0.3)));
      const offset = (j + r() * 0.85) / PER;
      const rise = src.rise !== undefined ? src.rise :
        (mist ? 0.015 + r() * 0.02 : (kind === 'grate' ? 0.22 + r() * 0.18 :
          (pot ? 0.55 + r() * 0.20 : (bowl ? 0.22 + r() * 0.10 : 0.5 + r() * 0.4))));
      const expand = mist ? 1.2 + r() * 0.6 :
        (pot ? 1.3 + r() * 0.4 : (bowl ? 1.6 + r() * 0.5 : 4.2 + r() * 1.2));
      const opacity = src.opacity !== undefined ? src.opacity :
        (mist ? 0.0036 + r() * 0.0028 : (pot ? 0.55 + r() * 0.25 : (bowl ? 0.15 + r() * 0.075 : 0.10 + r() * 0.10)));
      const drift = mist ? 0.08 + r() * 0.16 : 0.02 + r() * 0.05;
      aPos[n * 4] = src.pos[0];
      aPos[n * 4 + 1] = src.pos[1];
      aPos[n * 4 + 2] = src.pos[2];
      aPos[n * 4 + 3] = src.radius;
      aSeed[n * 4] = r();
      aSeed[n * 4 + 1] = r();
      aSeed[n * 4 + 2] = r();
      aSeed[n * 4 + 3] = r();
      aParams[n * 4] = life;
      aParams[n * 4 + 1] = offset;
      aParams[n * 4 + 2] = rise;
      aParams[n * 4 + 3] = expand;
      aStyle[n * 4] = opacity;
      aStyle[n * 4 + 1] = hot ? 1.0 : 0.0;
      aStyle[n * 4 + 2] = drift;
      aStyle[n * 4 + 3] = mist ? 1.0 : 0.0;
      aStyle2[n * 4] = pot ? 1.0 : 0.0;
      aStyle2[n * 4 + 1] = lean;
      aStyle2[n * 4 + 2] = mist ? 1.0 : 0.0;
      aStyle2[n * 4 + 3] = 0.0;
      n++;
    }
  }

  const geo = baseQuad();
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(aPos, 4));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 4));
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(aParams, 4));
  geo.setAttribute('aStyle', new THREE.InstancedBufferAttribute(aStyle, 4));
  geo.setAttribute('aStyle2', new THREE.InstancedBufferAttribute(aStyle2, 4));
  geo.instanceCount = count;

  const vs = /* glsl */`
${GLSL_MATH}
${GLSL_LIGHT}
uniform float uTime;
uniform vec2 uRes;
in vec4 aPos;
in vec4 aSeed;
in vec4 aParams;
in vec4 aStyle;
in vec4 aStyle2;
out vec2 vUv;
out vec4 vSeed;
out float vOpacity;
out vec3 vLight;
out vec3 vWorld;
out vec4 vStyle2;
vec3 steamLight(vec3 p, float hot) {
  vec3 col = volAvg(p) * 3.0 * 1.2;
  vec3 dv = uCam - p;
  vec3 n = dv * inversesqrt(max(dot(dv, dv), 0.000001));
  for (int i = 0; i < 8; i++) {
    vec4 kp = uKeyPos[i];
    float rad = kp.w;
    if (rad <= 0.0) continue;
    vec3 L = kp.xyz - p;
    float d2 = dot(L, L);
    vec3 l = L / sqrt(max(d2, 0.000001));
    float ndl = dot(n, l);
    float wrap = clamp((ndl + 0.65) / 1.65, 0.0, 1.0);
    col += uKeyCol[i] * wrap / (d2 + rad * rad) * 0.10;
  }
  if (hot > 0.5) {
    col += vec3(0.10, 0.075, 0.05);
    vec3 lp = vec3(3.1, 1.7, 6.4) - p;
    float ld2 = dot(lp, lp);
    float back = clamp(dot(-n, lp * inversesqrt(max(ld2, 0.000001))), 0.0, 1.0);
    back *= back;
    col += vec3(1.0, 0.38, 0.12) * (0.35 / (ld2 + 0.5)) * (0.35 + 0.65 * back);
  }
  return col;
}
void main() {
  vUv = uv;
  vSeed = aSeed;
  vStyle2 = aStyle2;
  vOpacity = 0.0;
  vLight = vec3(0.0);
  vWorld = vec3(0.0);
  float pot = aStyle2.x;
  float mist = aStyle.w;
  float ageN = fract(uTime / aParams.x + aParams.y);
  float age = ageN * aParams.x;
  float k = pot > 0.5 ? 0.55 + 0.20 * aSeed.x : 0.35 + 0.30 * aSeed.x;
  float h = aParams.z / k * (1.0 - exp(-k * age));
  if (pot > 0.5) h = min(h, 1.0);
  float ex = pow(ageN, 0.7);
  float rad = aPos.w * mix(1.0, aParams.w, ex);
  float n1 = fbm(vec2(age * 0.32 + aSeed.x * 8.0, aSeed.y * 11.0));
  float n2 = fbm(vec2(age * 0.32 + aSeed.z * 8.0 + 4.7, aSeed.w * 11.0));
  vec3 p = aPos.xyz;
  p.y += h;
  p.x += (n1 - 0.5) * rad * 0.85;
  p.z += (n2 - 0.5) * rad * 0.85;
  if (mist > 0.5) {
    p.x += age * aStyle.z;
    p.z += sin(age * 0.12 + aSeed.y * 6.2831853) * rad * 0.15;
    p.y += sin(age * 0.18 + aSeed.x * 6.2831853) * 0.08;
  } else if (pot > 0.5) {
    float outShop = smoothstep(1.1, 2.2, h);
    p.x -= outShop * (0.40 + age * 0.18);
    p.z += outShop * (0.28 + age * 0.14);
    p.z += sin(age * 0.8 + aSeed.y * 6.2831853) * 0.12 * outShop;
    p.x += sin(age * 1.6 + aSeed.z * 6.2831853) * 0.06;
  } else {
    p.x += age * aStyle.z * 0.25 + aStyle2.y * h;
    if (aStyle.y > 0.5) {
      float outShop = smoothstep(1.3, 2.3, h);
      p.x -= outShop * (0.35 + age * 0.22);
    }
  }
  if (aStyle2.y > 0.001) {
    rad *= mix(1.0, 0.55, smoothstep(0.0, 2.0, p.y));
  }
  float dist = length(p - uCam);
  float fade = smoothstep(0.0, 0.07, ageN) * (1.0 - smoothstep(0.45, 1.0, ageN));
  fade *= smoothstep(0.7, 1.4, dist);
  fade *= 1.0 - smoothstep(45.0, 80.0, dist);
  if (mist > 0.5) fade *= smoothstep(9.0, 18.0, dist);
  if (aStyle2.y > 0.001) fade *= 1.0 - smoothstep(1.1, 2.0, p.y);
  vOpacity = aStyle.x * fade;
  vec3 lit = steamLight(p, aStyle.y);
  lit = lit / (1.0 + lit * 0.9);
  vLight = min(lit, vec3(0.8)) * vec3(1.0, 0.86, 0.68);
  vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
  if (clip.w < 0.05 || vOpacity <= 0.0001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float pxPerM = uRes.y * projectionMatrix[1][1] / (2.0 * clip.w);
  float sizePx = min(rad * pxPerM, 4000.0);
  vec2 ndc = clip.xy / clip.w;
  vec2 ndcOff = position.xy * (2.0 * sizePx) * vec2(2.0 / uRes.x, 2.0 / uRes.y);
  ndc += ndcOff;
  gl_Position = vec4(ndc * clip.w, clip.z, clip.w);
  float depth = max(clip.w, 0.0001);
  vWorld = p + transpose(mat3(viewMatrix)) * vec3(ndcOff.x * depth / projectionMatrix[0][0], ndcOff.y * depth / projectionMatrix[1][1], 0.0);
}
`;

  const fs = /* glsl */`
precision highp sampler3D;
uniform sampler3D tNoise;
uniform float uTime;
in vec2 vUv;
in vec4 vSeed;
in float vOpacity;
in vec3 vLight;
in vec3 vWorld;
in vec4 vStyle2;
out vec4 outColor;
void main() {
  if (vOpacity <= 0.0001) discard;
  float pot = vStyle2.x;
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q * mix(vec2(1.0), vec2(1.0, 0.72), pot));
  if (r > 1.0) discard;
  float a;
  if (pot > 0.5) {
    // soft vapour: two low-frequency octaves, gaussian core, no hard erosion
    vec3 np = vec3(q * 0.13 + vSeed.xy, vSeed.z + uTime * 0.010);
    float n = texture(tNoise, np).r * 0.62;
    n += texture(tNoise, np * 2.0 + vec3(0.31, 0.57, uTime * 0.004)).g * 0.38;
    n = smoothstep(0.15, 0.95, n);
    float g = exp(-r * r * 2.4) * (1.0 - smoothstep(0.5, 1.0, r));
    a = g * n * vOpacity * 0.7;
  } else {
    vec3 np = vec3(q * 0.42 + vSeed.xy, vSeed.z + uTime * 0.018);
    float n0 = texture(tNoise, np).r;
    vec3 wp = np + vec3(n0 - 0.5, n0 * 0.35 - 0.2, 0.0) * 0.45;
    float n = n0 * 0.55;
    n += texture(tNoise, wp * 2.03 + vec3(0.13, 0.27, 0.0)).g * 0.30;
    n += texture(tNoise, wp * 4.01 + vec3(0.41, 0.11, uTime * 0.006)).b * 0.15;
    float radial = exp(-r * r * 2.0) * (1.0 - smoothstep(0.45, 1.0, r));
    float erode = smoothstep(0.26, 0.80, n + radial * 0.26);
    a = min(pow(radial, 1.25) * erode * vOpacity, 0.55);
  }
  float gy = mix(0.0, -1.7, vStyle2.z);
  float gw = mix(0.45, 0.50, vStyle2.z);
  a *= smoothstep(gy, gy + gw, vWorld.y);
  if (a <= 0.0001) discard;
  outColor = vec4(vLight * a, a);
}
`;

  const mesh = new THREE.Mesh(geo, makeMaterial(uni, vs, fs));
  mesh.name = 'steam';
  mesh.frustumCulled = false;
  mesh.layers.set(1);
  mesh.renderOrder = 20;

  return {
    meshes: [mesh],
    update(t, camera) {
      uni.uTime.value = t;
      camera.getWorldPosition(_cam);
      uni.uCam.value.copy(_cam);
    },
  };
}
