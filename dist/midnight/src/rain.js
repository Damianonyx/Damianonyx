import * as THREE from 'three';
import { rng, clamp } from './util.js';
import { uniforms, GLSL_MATH, GLSL_LIGHT } from './shared.js';

const RAIN_LIGHT = /* glsl */`
vec3 rainLight(vec3 p) {
  vec3 col = volAvg(p) * 1.1;
  vec3 dv = uCam - p;
  vec3 V = dv * inversesqrt(max(dot(dv, dv), 0.000001));
  const float g = 0.75;
  for (int i = 0; i < 8; i++) {
    vec4 kp = uKeyPos[i];
    float rad = kp.w;
    if (rad <= 0.0) continue;
    vec3 L = kp.xyz - p;
    float d2 = dot(L, L);
    vec3 l = L / sqrt(max(d2, 0.000001));
    float mu = dot(V, -l);
    float den = max(1.0 + g * g - 2.0 * g * mu, 0.002);
    float phase = (1.0 - g * g) / pow(den, 1.5);
    col += uKeyCol[i] * (phase / (d2 + rad * rad)) * 0.02;
  }
  return col;
}
`;

const CROWN_FRAG = /* glsl */`
in vec2 vUv;
in float vAge;
in vec3 vLight;
in float vAlpha;
in vec4 vSeed;
out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float a = vAge;
  float env = smoothstep(0.0, 0.10, a) * (1.0 - smoothstep(0.45, 1.0, a));
  vec2 rp = vec2(p.x, p.y * 1.9);
  float R = 0.14 + 0.60 * a;
  float rd = (length(rp) - R) * 26.0;
  float ring = exp(-rd * rd) * (1.0 - a) * (1.0 - a);
  float spikes = 0.0;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float ang = fi * 1.2566371 + vSeed.x * 6.2831853;
    vec2 dir = vec2(cos(ang), sin(ang));
    vec2 per = vec2(-dir.y, dir.x);
    float vr = 0.7 + 0.6 * fract(vSeed.y * 13.0 + fi * 0.41);
    float L = (0.22 + 0.55 * a) * vr;
    float w0 = 0.055 * (1.0 - 0.45 * a);
    vec2 q = p - dir * 0.08;
    float al = dot(q, dir);
    float pe = dot(q, per);
    float w = w0 * (1.0 - clamp(al / max(L, 0.001), 0.0, 1.0)) + 0.006;
    float body = exp(-pe * pe / (w * w));
    float ends = smoothstep(0.0, 0.05, al) * (1.0 - smoothstep(L * 0.6, L, al));
    spikes += body * ends;
  }
  float profile = (ring * 0.9 + spikes * 0.7) * env;
  float lum = dot(vLight, vec3(0.2126, 0.7152, 0.0722));
  vec3 ccol = mix(vLight, vec3(lum), 0.45);
  float alpha = profile * vAlpha * 0.20 * clamp(lum * 12.0, 0.0, 1.0);
  outColor = vec4(ccol * profile * vAlpha * 2.0, alpha);
}
`;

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

function makeMesh(geometry, material, name, order) {
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  m.frustumCulled = false;
  m.layers.set(1);
  m.renderOrder = order;
  return m;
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
  const meshes = [];

  // Three depth layers share one draw; the near quad has soft tails around the exposure core.
  const COUNT = 9000;
  const NEAR = 2600;
  const MID = 3000;
  const r = rng(0x51ea);
  const seeds = new Float32Array(COUNT * 4);
  const data = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    const layer = i < NEAR ? 0 : (i < NEAR + MID ? 1 : 2);
    seeds[i * 4] = r();
    seeds[i * 4 + 1] = r();
    seeds[i * 4 + 2] = r();
    seeds[i * 4 + 3] = r();
    data[i * 4] = layer;
    data[i * 4 + 1] = 8.0 + r();
    data[i * 4 + 2] = r();
    data[i * 4 + 3] = r();
  }
  const rainGeo = baseQuad();
  rainGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  rainGeo.setAttribute('aData', new THREE.InstancedBufferAttribute(data, 4));
  rainGeo.instanceCount = COUNT;

  const rainVS = /* glsl */`
${GLSL_MATH}
${GLSL_LIGHT}
${RAIN_LIGHT}
uniform float uTime;
uniform vec2 uRes;
in vec4 aSeed;
in vec4 aData;
out vec2 vUv;
out vec3 vLight;
out float vAlpha;
out float vSeed;
void main() {
  vUv = uv;
  vLight = vec3(0.0);
  vAlpha = 0.0;
  vSeed = 0.0;
  float layer = aData.x;
  float speed = aData.y;
  vec3 box = layer < 0.5 ? vec3(6.0) : (layer < 1.5 ? vec3(16.0, 12.0, 16.0) : vec3(40.0, 22.0, 40.0));
  vec3 vel = vec3(0.6 + (aData.z - 0.5) * 0.18, -speed, 0.25 + (aData.w - 0.5) * 0.18);
  vec3 q = aSeed.xyz * box - vel * uTime;
  vec3 p = uCam + mod(q - uCam, box) - box * 0.5;

  float vis = 1.0;
  if (p.x > 2.2 && p.z > 3.4 && p.z < 9.4 && p.y < 2.9) vis = 0.0;
  if (p.y < 2.6 && abs(p.x) > 2.5 && p.z > 0.0) vis = 0.0;
  if (abs(p.x) > 3.2 && p.z > 0.0) vis = 0.0;
  if (abs(p.x) > 3.3 && (p.z > 0.0 || p.z < -20.0)) vis = 0.0;
  if ((p.z > -4.0 || p.z < -16.0) && p.y < 0.0) vis = 0.0;
  if (p.z <= -4.0 && p.z >= -16.0 && p.y < -1.7) vis = 0.0;
  if (vis < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
  if (clip.w < 0.08) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float depth = clip.w;
  float pxPerM = uRes.y * projectionMatrix[1][1] / (2.0 * depth);
  float worldW = layer < 0.5 ? mix(0.0014, 0.0020, aData.z) : (layer < 1.5 ? mix(0.0022, 0.0032, aData.z) : mix(0.0040, 0.0070, aData.z));
  float minW = 2.6;
  float physW = worldW * pxPerM;
  float widthPx = max(minW, physW);
  float energy = clamp(physW / max(widthPx, 0.0001), 0.03, 1.0);
  float len = speed * (1.0 / 50.0);
  if (layer < 0.5) len = 0.30;
  else if (layer > 1.5) len *= 1.35;
  len *= mix(0.85, 1.15, aData.w);

  vec3 vn = normalize(vel);
  vec4 ca = projectionMatrix * viewMatrix * vec4(p - vn * len * 0.5, 1.0);
  vec4 cb = projectionMatrix * viewMatrix * vec4(p + vn * len * 0.5, 1.0);
  if (ca.w < 0.15 || cb.w < 0.15) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 sa = ca.xy / ca.w * uRes;
  vec2 sb = cb.xy / cb.w * uRes;
  vec2 d = sb - sa;
  float dl = length(d);
  vec2 dir = dl > 0.0001 ? d / dl : vec2(0.0, 1.0);
  float lenPx = max(2.0, dl);
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 ndc = (sa + sb) / uRes - 1.0;
  ndc += (perp * position.x * widthPx + dir * position.y * lenPx) * vec2(2.0 / uRes.x, 2.0 / uRes.y);
  gl_Position = vec4(ndc * clip.w, clip.z, clip.w);

  float baseA = layer < 0.5 ? 0.42 : (layer < 1.5 ? 0.38 : 0.22);
  float maxD = layer < 0.5 ? 5.5 : (layer < 1.5 ? 14.0 : 38.0);
  vAlpha = baseA * energy * mix(0.75, 1.15, aSeed.w) * (1.0 - smoothstep(maxD * 0.65, maxD, depth)) * smoothstep(0.7, 1.8, depth);
  vLight = rainLight(p);
  vSeed = aSeed.w;
}
`;

  const rainFS = /* glsl */`
${GLSL_MATH}
in vec2 vUv;
in vec3 vLight;
in float vAlpha;
in float vSeed;
out vec4 outColor;
void main() {
  float x = vUv.x * 2.0 - 1.0;
  float core = exp(-x * x * 3.5);
  float ends = pow(max(sin(PI * vUv.y), 0.0), 0.65);
  float profile = core * ends;
  float lum = dot(vLight, vec3(0.2126, 0.7152, 0.0722));
  float alpha = profile * vAlpha * 0.08 * clamp(lum * 16.0, 0.0, 1.0);
  outColor = vec4(vLight * profile * vAlpha * 2.16, alpha);
}
`;
  meshes.push(makeMesh(rainGeo, makeMaterial(uni, rainVS, rainFS), 'rain-streaks', 30));

  // Crowns re-hash every 0.22 s; the grid is world-anchored and wraps around the camera.
  const SC = 1400;
  const sr = rng(0x5eed);
  const sSeeds = new Float32Array(SC * 4);
  const sData = new Float32Array(SC * 4);
  for (let i = 0; i < SC; i++) {
    sSeeds[i * 4] = sr();
    sSeeds[i * 4 + 1] = sr();
    sSeeds[i * 4 + 2] = sr();
    sSeeds[i * 4 + 3] = sr();
    sData[i * 4] = 0.0;
    sData[i * 4 + 1] = sr();
    sData[i * 4 + 2] = sr();
    sData[i * 4 + 3] = sr();
  }
  const splashGeo = baseQuad();
  splashGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(sSeeds, 4));
  splashGeo.setAttribute('aData', new THREE.InstancedBufferAttribute(sData, 4));
  splashGeo.instanceCount = SC;

  const splashVS = /* glsl */`
${GLSL_MATH}
${GLSL_LIGHT}
${RAIN_LIGHT}
uniform float uTime;
uniform vec2 uRes;
in vec4 aSeed;
in vec4 aData;
out vec2 vUv;
out float vAge;
out vec3 vLight;
out float vAlpha;
out vec4 vSeed;
float deckHeight(float z) {
  float q = (z + 10.0) / 6.4;
  return max(0.0, 0.95 * (1.0 - q * q));
}
float surfaceHeight(vec2 xz) {
  float y = 0.0;
  if (xz.y > -16.0 && xz.y < -4.0) y = -1.7;
  if (abs(xz.x) < 1.7 && xz.y > -16.4 && xz.y < -3.6) y = max(y, deckHeight(xz.y));
  return y;
}
void main() {
  vUv = uv;
  vAge = 0.0;
  vLight = vec3(0.0);
  vAlpha = 0.0;
  vSeed = vec4(0.0);
  float ageN = fract(uTime / 0.22 + aSeed.w);
  float cycle = floor(uTime / 0.22 + aSeed.w);
  vec2 h = hash22(vec2(cycle * 1.13 + aSeed.z * 91.7, aSeed.x * 47.3 + aSeed.y * 11.9));
  vec2 grid = floor(aSeed.xy * 38.0);
  vec2 base = (grid + 0.15 + 0.7 * h) * (18.0 / 38.0);
  vec2 xz = uCam.xz + mod(base - uCam.xz, vec2(18.0)) - vec2(9.0);
  vec3 p = vec3(xz.x, surfaceHeight(xz), xz.y);
  if (p.x > 2.2 && p.z > 3.4 && p.z < 9.4 && p.y < 2.9) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  if (p.y < 2.6 && abs(p.x) > 2.5 && p.z > 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float dist = length(p - uCam);
  float nearFade = 1.0 - smoothstep(7.0, 9.0, dist);
  vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
  if (clip.w < 0.05 || nearFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float pxPerM = uRes.y * projectionMatrix[1][1] / (2.0 * clip.w);
  float size = mix(0.02, 0.05, ageN) * mix(0.8, 1.2, aData.z);
  float sizePx = max(1.0, size * pxPerM);
  vec2 ndc = clip.xy / clip.w;
  ndc += position.xy * sizePx * vec2(2.0 / uRes.x, 2.0 / uRes.y);
  gl_Position = vec4(ndc * clip.w, clip.z, clip.w);
  vAge = ageN;
  vAlpha = nearFade;
  vLight = rainLight(p) * 1.3;
  vSeed = aSeed;
}
`;
  const crownMat = makeMaterial(uni, splashVS, CROWN_FRAG);
  meshes.push(makeMesh(splashGeo, crownMat, 'rain-splashes', 31));

  // Eave drips are independent ballistic cycles, with a short crown after each landing.
  const DC = 260;
  const dr = rng(0xd21e);
  const dStart = new Float32Array(DC * 3);
  const dData = new Float32Array(DC * 4);
  const dSeeds = new Float32Array(DC * 4);
  for (let i = 0; i < DC; i++) {
    let x = 0, y = 0, z = 0, endY = 0;
    if (i < 90) {
      x = 2.30; y = 2.62; z = 3.7 + dr() * 5.4;
    } else if (i < 140) {
      x = -2.35; y = 2.60; z = 9.0 + dr() * 4.0;
    } else if (i < 180) {
      x = -2.35; y = 2.60; z = 25.0 + dr() * 5.0;
    } else if (i < 220) {
      x = 2.82; y = 2.34; z = 4.0 + dr() * 4.8;
    } else {
      const side = dr() < 0.5 ? -1 : 1;
      x = side * 1.62;
      z = -16.4 + dr() * 12.8;
      const q = (z + 10.0) / 6.4;
      endY = Math.max(0, 0.95 * (1 - q * q));
      y = endY + 0.95;
    }
    const h = y - endY;
    const fallT = Math.sqrt(2 * h / 9.8);
    const period = clamp(fallT + 0.18 + dr() * 1.5, 0.6, 2.5);
    dStart[i * 3] = x;
    dStart[i * 3 + 1] = y;
    dStart[i * 3 + 2] = z;
    dData[i * 4] = period;
    dData[i * 4 + 1] = dr();
    dData[i * 4 + 2] = endY;
    dData[i * 4 + 3] = dr();
    dSeeds[i * 4] = dr();
    dSeeds[i * 4 + 1] = dr();
    dSeeds[i * 4 + 2] = dr();
    dSeeds[i * 4 + 3] = dr();
  }
  const dripGeo = baseQuad();
  dripGeo.setAttribute('aStart', new THREE.InstancedBufferAttribute(dStart, 3));
  dripGeo.setAttribute('aData', new THREE.InstancedBufferAttribute(dData, 4));
  dripGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(dSeeds, 4));
  dripGeo.instanceCount = DC;

  const dripVS = /* glsl */`
${GLSL_MATH}
${GLSL_LIGHT}
${RAIN_LIGHT}
uniform float uTime;
uniform vec2 uRes;
in vec3 aStart;
in vec4 aData;
in vec4 aSeed;
out vec2 vUv;
out vec3 vLight;
out float vAlpha;
out float vSeed;
void main() {
  vUv = uv;
  vLight = vec3(0.0);
  vAlpha = 0.0;
  vSeed = 0.0;
  float h = max(aStart.y - aData.z, 0.0);
  float fallT = sqrt(2.0 * h / 9.8);
  float age = fract(uTime / aData.x + aData.y) * aData.x;
  if (age > fallT) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 p = vec3(aStart.x, aStart.y - 4.9 * age * age, aStart.z);
  if (p.x > 2.2 && p.z > 3.4 && p.z < 9.4 && p.y < 2.9) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  if (p.y < 2.6 && abs(p.x) > 2.5 && p.z > 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
  if (clip.w < 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float pxPerM = uRes.y * projectionMatrix[1][1] / (2.0 * clip.w);
  vec3 vel = vec3(0.0, -max(9.8 * age, 0.1), 0.0);
  vec3 vn = normalize(vel);
  vec4 ca = projectionMatrix * viewMatrix * vec4(p - vn * 0.2, 1.0);
  vec4 cb = projectionMatrix * viewMatrix * vec4(p + vn * 0.2, 1.0);
  vec2 dir = vec2(0.0, 1.0);
  if (ca.w > 0.0 && cb.w > 0.0) {
    vec2 sa = ca.xy / ca.w * uRes;
    vec2 sb = cb.xy / cb.w * uRes;
    vec2 d = sb - sa;
    if (dot(d, d) > 0.000001) dir = normalize(d);
  }
  vec2 perp = vec2(-dir.y, dir.x);
  float worldW = 0.004 * mix(0.85, 1.15, aData.w);
  float physW = worldW * pxPerM;
  float widthPx = max(2.6, physW);
  float energy = clamp(physW / widthPx, 0.03, 1.0);
  float len = 0.022 + 0.025 * clamp(age / max(fallT, 0.001), 0.0, 1.0);
  float lenPx = max(2.0, len * pxPerM);
  vec2 ndc = clip.xy / clip.w;
  ndc += (perp * position.x * widthPx + dir * position.y * lenPx) * vec2(2.0 / uRes.x, 2.0 / uRes.y);
  gl_Position = vec4(ndc * clip.w, clip.z, clip.w);
  vAlpha = (1.0 - smoothstep(7.0, 11.0, length(p - uCam))) * energy;
  vLight = rainLight(p) * 1.8;
  vSeed = aSeed.w;
}
`;

  const dripFS = /* glsl */`
${GLSL_MATH}
in vec2 vUv;
in vec3 vLight;
in float vAlpha;
in float vSeed;
out vec4 outColor;
void main() {
  float x = vUv.x * 2.0 - 1.0;
  float core = exp(-x * x * 3.5);
  float ends = pow(max(sin(PI * vUv.y), 0.0), 0.60);
  float profile = core * ends;
  float lum = dot(vLight, vec3(0.2126, 0.7152, 0.0722));
  float alpha = profile * vAlpha * 0.10 * clamp(lum * 14.0, 0.0, 1.0);
  outColor = vec4(vLight * profile * vAlpha * 3.2 * mix(0.85, 1.15, vSeed), alpha);
}
`;
  meshes.push(makeMesh(dripGeo, makeMaterial(uni, dripVS, dripFS), 'eave-drips', 32));

  const dripSplashVS = /* glsl */`
${GLSL_MATH}
${GLSL_LIGHT}
${RAIN_LIGHT}
uniform float uTime;
uniform vec2 uRes;
in vec3 aStart;
in vec4 aData;
in vec4 aSeed;
out vec2 vUv;
out float vAge;
out vec3 vLight;
out float vAlpha;
out vec4 vSeed;
void main() {
  vUv = uv;
  vAge = 0.0;
  vLight = vec3(0.0);
  vAlpha = 0.0;
  vSeed = vec4(0.0);
  float h = max(aStart.y - aData.z, 0.0);
  float fallT = sqrt(2.0 * h / 9.8);
  float age = fract(uTime / aData.x + aData.y) * aData.x;
  float sa = age - fallT;
  if (sa < 0.0 || sa > 0.16) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float sn = sa / 0.16;
  vec3 p = vec3(aStart.x, aData.z + 0.006, aStart.z);
  if (p.x > 2.2 && p.z > 3.4 && p.z < 9.4 && p.y < 2.9) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  if (p.y < 2.6 && abs(p.x) > 2.5 && p.z > 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float nearFade = 1.0 - smoothstep(6.0, 9.0, length(p - uCam));
  vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
  if (clip.w < 0.05 || nearFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float pxPerM = uRes.y * projectionMatrix[1][1] / (2.0 * clip.w);
  float size = mix(0.025, 0.065, sn);
  float sizePx = max(1.0, size * pxPerM);
  vec2 ndc = clip.xy / clip.w;
  ndc += position.xy * sizePx * vec2(2.0 / uRes.x, 2.0 / uRes.y);
  gl_Position = vec4(ndc * clip.w, clip.z, clip.w);
  vAge = sn;
  vAlpha = nearFade * (1.0 - sn);
  vLight = rainLight(p) * 1.5;
  vSeed = aSeed;
}
`;
  meshes.push(makeMesh(dripGeo, makeMaterial(uni, dripSplashVS, CROWN_FRAG), 'drip-splashes', 33));

  return {
    meshes,
    update(t, camera) {
      uni.uTime.value = t;
      camera.getWorldPosition(_cam);
      uni.uCam.value.copy(_cam);
    },
  };
}
