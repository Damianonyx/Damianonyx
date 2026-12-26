import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Time of day.  Four keyframes: late morning -> sunset -> dusk -> night.
// Colours are authored in sRGB and converted to linear once at module load.
// Azimuth is measured west of north (positive = -X), elevation from horizon.
// ---------------------------------------------------------------------------
function lc(hex){ return new THREE.Color().setHex(hex, THREE.SRGBColorSpace); }
function dirFromAzEl(azDeg, elDeg, out){
  const az = azDeg * Math.PI / 180, el = elDeg * Math.PI / 180;
  return out.set(-Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
}

export const TOD_KEYS = [
  { t: 0.0, sunAz: 60, sunEl: 26, sunColor: lc(0xffe9c8), sunIntensity: 4.2,
    moonAz: -40, moonEl: 40, moonColor: lc(0xa8c4ff), moonIntensity: 0.0,
    lightColor: lc(0xffe9c8), lightIntensity: 4.2,
    zenith: lc(0x8fb4dc), horizon: lc(0xc2d4e6), glow: lc(0xe8eef4),
    cloudLit: lc(0xffffff), cloudBelly: lc(0xb8c2cc), cover: 0.30, stars: 0.0, moon: 0.0,
    fogColor: lc(0xb9c8d8), fogDensity: 0.0018,
    hemiSky: lc(0xb4bcc6), hemiGround: lc(0x6e6456), hemiIntensity: 0.7,
    envIntensity: 0.75, exposure: 0.95, lampLevel: 0.0, windowLevel: 0.0 },
  { t: 0.5, sunAz: 85, sunEl: 9, sunColor: lc(0xff8a4a), sunIntensity: 2.4,
    moonAz: -40, moonEl: 40, moonColor: lc(0xa8c4ff), moonIntensity: 0.0,
    lightColor: lc(0xff8a4a), lightIntensity: 2.4,
    zenith: lc(0x3a4a7a), horizon: lc(0xff9a5a), glow: lc(0xff6a3a),
    cloudLit: lc(0xffb070), cloudBelly: lc(0x4a3a5a), cover: 0.55, stars: 0.05, moon: 0.0,
    fogColor: lc(0x8a6a7a), fogDensity: 0.004,
    hemiSky: lc(0x6a5a8a), hemiGround: lc(0x4a3a34), hemiIntensity: 0.70,
    envIntensity: 0.85, exposure: 1.05, lampLevel: 0.35, windowLevel: 0.40 },
  { t: 0.75, sunAz: 100, sunEl: -6, sunColor: lc(0xff6a3a), sunIntensity: 0.0,
    moonAz: -40, moonEl: 40, moonColor: lc(0xa8c4ff), moonIntensity: 0.0,
    lightColor: lc(0x6a7ab0), lightIntensity: 0.0,
    zenith: lc(0x1a1f4a), horizon: lc(0x4a3a6a), glow: lc(0x6a3a5a),
    cloudLit: lc(0x6a4a6a), cloudBelly: lc(0x1a1a2e), cover: 0.60, stars: 0.30, moon: 0.10,
    fogColor: lc(0x2a2a4a), fogDensity: 0.008,
    hemiSky: lc(0x3a3a6a), hemiGround: lc(0x1a1620), hemiIntensity: 0.45,
    envIntensity: 0.55, exposure: 1.3, lampLevel: 0.85, windowLevel: 0.80 },
  { t: 1.0, sunAz: 110, sunEl: -20, sunColor: lc(0x9ab8ff), sunIntensity: 0.0,
    moonAz: -40, moonEl: 40, moonColor: lc(0xa8c4ff), moonIntensity: 0.60,
    lightColor: lc(0xa8c4ff), lightIntensity: 0.60,
    zenith: lc(0x0a1030), horizon: lc(0x1a2a5a), glow: lc(0x2a3a6a),
    cloudLit: lc(0x3a4a7a), cloudBelly: lc(0x0a0e1e), cover: 0.45, stars: 1.0, moon: 1.0,
    fogColor: lc(0x101a3a), fogDensity: 0.005,
    hemiSky: lc(0x2a3a6a), hemiGround: lc(0x0a0a14), hemiIntensity: 0.30,
    envIntensity: 0.35, exposure: 1.6, lampLevel: 1.0, windowLevel: 1.0 },
];

// Precompute key directions (no per-frame allocation).
for (let i = 0; i < TOD_KEYS.length; i++){
  const k = TOD_KEYS[i];
  k.sunDir = dirFromAzEl(k.sunAz, k.sunEl, new THREE.Vector3());
  k.moonDir = dirFromAzEl(k.moonAz, k.moonEl, new THREE.Vector3());
}

// Back-compat: the day sun direction.
export const SUN_DIR = TOD_KEYS[0].sunDir.clone();
export const SUN_AZIMUTH = TOD_KEYS[0].sunAz * Math.PI / 180;
export const SUN_ELEVATION = TOD_KEYS[0].sunEl * Math.PI / 180;

export function makeTodState(){
  return {
    t: 0,
    sunDir: new THREE.Vector3(), moonDir: new THREE.Vector3(), lightDir: new THREE.Vector3(),
    sunColor: new THREE.Color(), moonColor: new THREE.Color(), lightColor: new THREE.Color(),
    zenith: new THREE.Color(), horizon: new THREE.Color(), glow: new THREE.Color(),
    cloudLit: new THREE.Color(), cloudBelly: new THREE.Color(),
    fogColor: new THREE.Color(), hemiSky: new THREE.Color(), hemiGround: new THREE.Color(),
    sunIntensity: 0, moonIntensity: 0, lightIntensity: 0,
    cover: 0, stars: 0, moon: 0, fogDensity: 0, hemiIntensity: 0,
    envIntensity: 0, exposure: 0, lampLevel: 0, windowLevel: 0, storm: 0
  };
}

const _slerpA = new THREE.Vector3(), _slerpB = new THREE.Vector3();
function slerpDir(a, b, u, out){
  const d = a.dot(b);
  if (d > 0.9995){ out.copy(a).lerp(b, u).normalize(); return out; }
  if (d < -0.9995){ out.copy(a).negate().lerp(b, u).normalize(); return out; }
  const theta = Math.acos(d);
  const st = Math.sin(theta);
  const wa = Math.sin((1 - u) * theta) / st;
  const wb = Math.sin(u * theta) / st;
  out.set(a.x * wa + b.x * wb, a.y * wa + b.y * wb, a.z * wa + b.z * wb).normalize();
  return out;
}

// Interpolate the whole parameter set.  Sun direction is slerped on the sphere;
// the directional light follows the sun while it is up and the moon once it has
// set, and the intensity passes through zero at the hand-off so it never swings.
export function evalTod(t, out){
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const K = TOD_KEYS;
  let i = 0;
  while (i < K.length - 2 && t > K[i + 1].t) i++;
  const a = K[i], b = K[i + 1];
  let u = (t - a.t) / Math.max(1e-6, b.t - a.t);
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  const s = u * u * (3 - 2 * u);
  out.t = t;
  slerpDir(a.sunDir, b.sunDir, s, out.sunDir);
  slerpDir(a.moonDir, b.moonDir, s, out.moonDir);
  out.sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * s;
  out.moonIntensity = a.moonIntensity + (b.moonIntensity - a.moonIntensity) * s;
  out.lightIntensity = a.lightIntensity + (b.lightIntensity - a.lightIntensity) * s;
  out.sunColor.copy(a.sunColor).lerp(b.sunColor, s);
  out.moonColor.copy(a.moonColor).lerp(b.moonColor, s);
  out.lightColor.copy(a.lightColor).lerp(b.lightColor, s);
  out.zenith.copy(a.zenith).lerp(b.zenith, s);
  out.horizon.copy(a.horizon).lerp(b.horizon, s);
  out.glow.copy(a.glow).lerp(b.glow, s);
  out.cloudLit.copy(a.cloudLit).lerp(b.cloudLit, s);
  out.cloudBelly.copy(a.cloudBelly).lerp(b.cloudBelly, s);
  out.fogColor.copy(a.fogColor).lerp(b.fogColor, s);
  out.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, s);
  out.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, s);
  out.cover = a.cover + (b.cover - a.cover) * s;
  out.stars = a.stars + (b.stars - a.stars) * s;
  out.moon = a.moon + (b.moon - a.moon) * s;
  out.fogDensity = a.fogDensity + (b.fogDensity - a.fogDensity) * s;
  out.hemiIntensity = a.hemiIntensity + (b.hemiIntensity - a.hemiIntensity) * s;
  out.envIntensity = a.envIntensity + (b.envIntensity - a.envIntensity) * s;
  out.exposure = a.exposure + (b.exposure - a.exposure) * s;
  out.lampLevel = a.lampLevel + (b.lampLevel - a.lampLevel) * s;
  out.windowLevel = a.windowLevel + (b.windowLevel - a.windowLevel) * s;
  if (out.sunIntensity >= out.moonIntensity) out.lightDir.copy(out.sunDir);
  else out.lightDir.copy(out.moonDir);
  return out;
}

// Shared uniform objects.  Every material that includes SKY_GLSL receives these
// exact objects so a single write updates sky, reflections and volumetric fog.
export function makeTodUniforms(){
  return {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunCol: { value: new THREE.Color(1, 1, 1) },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonCol: { value: new THREE.Color(1, 1, 1) },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uLightCol: { value: new THREE.Color(1, 1, 1) },
    uZenith: { value: new THREE.Color(1, 1, 1) },
    uHorizon: { value: new THREE.Color(1, 1, 1) },
    uGlow: { value: new THREE.Color(1, 1, 1) },
    uCloudLit: { value: new THREE.Color(1, 1, 1) },
    uCloudBelly: { value: new THREE.Color(1, 1, 1) },
    uCover: { value: 0.5 },
    uStars: { value: 0 },
    uMoon: { value: 0 },
    uFogColor: { value: new THREE.Color(1, 1, 1) },
    uFogDensity: { value: 0.01 },
    uHemiSky: { value: new THREE.Color(1, 1, 1) },
    uHemiGround: { value: new THREE.Color(1, 1, 1) },
    uHemiIntensity: { value: 1 },
    uEnvIntensity: { value: 1 },
    uExposure: { value: 1 },
    uLampLevel: { value: 0 },
    uWindowLevel: { value: 0 }
  };
}

export const SKY_GLSL = `
uniform float uSkyTime;
uniform float uFlash;
uniform float uStorm;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uMoonDir;
uniform vec3 uMoonCol;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uCloudLit;
uniform vec3 uCloudBelly;
uniform float uCover;
uniform float uStars;
uniform float uMoon;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uHemiSky;
uniform vec3 uHemiGround;
uniform float uHemiIntensity;
uniform float uEnvIntensity;
uniform float uExposure;
uniform float uLampLevel;
uniform float uWindowLevel;

float sk_hash12(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float sk_hash13(vec3 p3){
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float sk_vnoise(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = sk_hash12(i);
  float b = sk_hash12(i + vec2(1.0, 0.0));
  float c = sk_hash12(i + vec2(0.0, 1.0));
  float d = sk_hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float sk_fbm(vec2 p){
  float s = 0.0;
  float a = 0.5;
  mat2 m = mat2(1.62, 1.18, -1.18, 1.62);
  for (int i = 0; i < 5; i++){
    s += a * sk_vnoise(p);
    p = m * p;
    a *= 0.5;
  }
  return s;
}

// Low frequency sky/fog colour, no clouds. Linear HDR.
vec3 skyFog(vec3 d){
  d = normalize(d);
  float y = d.y;
  float h = clamp(y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.45));
  vec2 dh = normalize(d.xz + vec2(1e-5));
  vec2 sh = normalize(uSunDir.xz + vec2(1e-5));
  float az = max(dot(dh, sh), 0.0);
  float low = exp(-max(y, 0.0) * 6.0);
  col += uGlow * pow(az, 4.0) * low * 0.16;
  col += uSunCol * pow(max(dot(d, uSunDir), 0.0), 8.0) * 0.18;
  float cosM = dot(d, uMoonDir);
  col += uMoonCol * pow(max(cosM, 0.0), 8.0) * 0.25;
  col = mix(col, col * vec3(0.62, 0.70, 0.62) + vec3(0.0, 0.012, 0.0), uStorm * 0.75);
  col = mix(col, uFogColor, smoothstep(0.0, 0.25, -y));
  return max(col, vec3(0.0));
}

// Full sky with layered clouds, sun disc, moon, stars and lightning. Linear HDR.
vec3 skyColor(vec3 d){
  d = normalize(d);
  vec3 col = skyFog(d);
  float y = d.y;
  if (y > 0.0){
    vec2 cp = d.xz / (y + 0.08);
    cp = cp * 0.42 + vec2(uSkyTime * 0.0035, uSkyTime * 0.0018);
    float f = sk_fbm(cp);
    float det = sk_vnoise(cp * 3.7 + 11.0);
    float dens = f * 0.82 + det * 0.18;
    float shift = (0.35 - uCover) * 0.6;
    float cover = smoothstep(0.40 + shift, 0.72 + shift, dens);
    cover *= smoothstep(0.0, 0.22, y);
    float sunAmt = pow(max(dot(d, uSunDir), 0.0), 3.0);
    vec3 belly = mix(uCloudBelly * 0.55, uCloudBelly, dens);
    vec3 lit = uCloudLit * (0.18 + 1.35 * sunAmt) * (0.35 + 0.65 * (1.0 - dens));
    vec3 ccol = belly + lit * 0.55;
    ccol += uSunCol * pow(max(dot(d, uSunDir), 0.0), 12.0) * 0.6 * (1.0 - cover);
    ccol *= (1.0 - uStorm * 0.45) * vec3(1.0, 1.0 + uStorm * 0.10, 1.0 - uStorm * 0.10);
    col = mix(col, ccol, cover * 0.92);
    float cosS = dot(d, uSunDir);
    float ang = acos(clamp(cosS, -1.0, 1.0));
    float disc = exp(-ang * ang / (2.0 * 0.010 * 0.010));
    float haze = exp(-ang * ang / (2.0 * 0.09 * 0.09));
    col += uSunCol * (disc * 18.0 + haze * 0.55) * (1.0 - cover * 0.85);
    float cosM = dot(d, uMoonDir);
    float angM = acos(clamp(cosM, -1.0, 1.0));
    float mdisc = exp(-angM * angM / (2.0 * 0.012 * 0.012));
    float mhaze = exp(-angM * angM / (2.0 * 0.10 * 0.10));
    col += uMoonCol * (mdisc * 6.0 + mhaze * 0.25) * uMoon;
    if (uStars > 0.001){
      vec3 sd = d * 220.0;
      vec3 scell = floor(sd);
      float sh = sk_hash13(scell);
      float star = step(0.9975, sh);
      float tw = 0.6 + 0.4 * sin(uSkyTime * 2.0 + sh * 100.0);
      col += vec3(0.8, 0.88, 1.0) * star * tw * uStars * smoothstep(0.0, 0.25, y) * (1.0 - cover);
    }
    if (uFlash > 0.001){
      float cell = sk_vnoise(cp * 1.3 + 3.0);
      col += vec3(0.72, 0.82, 1.0) * uFlash * (0.25 + 2.2 * cell) * (0.35 + cover);
    }
  }
  col = mix(col, skyFog(d), smoothstep(0.0, 0.05, -y));
  return max(col, vec3(0.0));
}
`;

// Bake a PMREM environment from a sky dome plus crude dark building masses so
// street reflections are not pure sky.  One bake per time-of-day keyframe.
export function makeEnv(renderer, state, storm, pmrem){
  const scene = new THREE.Scene();
  /* The visible sky dome stays fully saturated, but the probe that lights every
     PBR surface must not: a blue zenith bakes a royal-blue wash into all shade.
     For the day key only, pull the probe colours 45 % toward their own luma so
     the environment contributes neutral daylight while the sky keeps its hue. */
  const envGrey = (c) => {
    const g = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    return c.clone().lerp(new THREE.Color(g, g, g), 0.45);
  };
  const dayKey = Math.abs((state.t !== undefined ? state.t : 0) - TOD_KEYS[0].t) < 1e-4;
  const eZenith = dayKey ? envGrey(state.zenith) : state.zenith.clone();
  const eHorizon = dayKey ? envGrey(state.horizon) : state.horizon.clone();
  const eGlow = dayKey ? envGrey(state.glow) : state.glow.clone();
  const eCloudLit = dayKey ? envGrey(state.cloudLit) : state.cloudLit.clone();
  const eCloudBelly = dayKey ? envGrey(state.cloudBelly) : state.cloudBelly.clone();
  const eHemiSky = dayKey ? envGrey(state.hemiSky) : state.hemiSky.clone();
  const skyGeo = new THREE.SphereGeometry(200, 24, 12);
  const U = {
    uSkyTime: { value: 12.0 },
    uFlash: { value: 0.0 },
    uStorm: { value: storm !== undefined ? storm : 0.12 },
    uSunDir: { value: state.sunDir.clone() },
    uSunCol: { value: state.sunColor.clone().multiplyScalar(state.sunIntensity) },
    uMoonDir: { value: state.moonDir.clone() },
    uMoonCol: { value: state.moonColor.clone().multiplyScalar(state.moonIntensity) },
    uLightDir: { value: state.lightDir.clone() },
    uLightCol: { value: state.lightColor.clone().multiplyScalar(state.lightIntensity) },
    uZenith: { value: eZenith },
    uHorizon: { value: eHorizon },
    uGlow: { value: eGlow },
    uCloudLit: { value: eCloudLit },
    uCloudBelly: { value: eCloudBelly },
    uCover: { value: state.cover },
    uStars: { value: state.stars },
    uMoon: { value: state.moon },
    uFogColor: { value: state.fogColor.clone() },
    uFogDensity: { value: state.fogDensity },
    uHemiSky: { value: eHemiSky },
    uHemiGround: { value: state.hemiGround.clone() },
    uHemiIntensity: { value: state.hemiIntensity },
    uEnvIntensity: { value: state.envIntensity },
    uExposure: { value: state.exposure },
    uLampLevel: { value: state.lampLevel },
    uWindowLevel: { value: state.windowLevel }
  };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: `
      out vec3 vDir;
      void main(){
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: SKY_GLSL + `
      in vec3 vDir;
      out vec4 fragColor;
      void main(){
        fragColor = vec4(skyColor(normalize(vDir)), 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    glslVersion: THREE.GLSL3
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  // deterministic LCG, never Math.random
  let s = 987654321 >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };

  // Plausible facades for the reflection probe: sunlit faces warm and bright,
  // shaded faces = albedo * sky irradiance, tops kept below ~14 deg elevation so
  // the sky still dominates the probe.  Colours are linear HDR.
  const skyIrr = state.hemiSky.clone().multiplyScalar(state.hemiIntensity * 0.9)
    .add(state.horizon.clone().multiplyScalar(0.25));
  const sunIrr = state.sunColor.clone().multiplyScalar(state.sunIntensity * 0.35);
  const gndIrr = state.hemiGround.clone().multiplyScalar(state.hemiIntensity * 0.35);
  const sunDir = state.sunDir;
  const winLevel = state.windowLevel || 0;
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const boxMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const albedos = [0.22, 0.26, 0.18, 0.30, 0.24];
  const geos = [];
  for (let i = 0; i < 22; i++){
    const a = rnd() * Math.PI * 2;
    const r = 46 + rnd() * 80;
    const w = 8 + rnd() * 20;
    const d = 8 + rnd() * 20;
    const h = 3 + rnd() * (r * 0.16); // top stays below ~9 deg elevation
    const alb = albedos[i % albedos.length];
    const g = boxGeo.clone();
    const nor = g.attributes.normal;
    const col = new Float32Array(g.attributes.position.count * 3);
    for (let v = 0; v < g.attributes.position.count; v++){
      const nx = nor.getX(v), ny = nor.getY(v), nz = nor.getZ(v);
      const sun = Math.max(nx * sunDir.x + ny * sunDir.y + nz * sunDir.z, 0.0);
      const skyW = 0.55 + 0.45 * Math.max(ny, 0.0);
      const dn = Math.max(-ny, 0.0);
      let cr = alb * (skyIrr.r * skyW + sunIrr.r * sun) + alb * gndIrr.r * dn;
      let cg = alb * (skyIrr.g * skyW + sunIrr.g * sun) + alb * gndIrr.g * dn;
      let cb = alb * (skyIrr.b * skyW + sunIrr.b * sun) + alb * gndIrr.b * dn;
      if (winLevel > 0.01 && Math.abs(ny) < 0.5){
        const fh = Math.floor((v / 4) % 6);
        const wh = ((i * 7 + fh * 13) % 11) / 11;
        if (wh < winLevel * 0.5){
          const warm = 0.6 + 0.4 * ((i + fh) % 3) / 2;
          cr += warm * 0.9; cg += warm * 0.62; cb += warm * 0.32;
        }
      }
      col[v*3] = cr; col[v*3+1] = cg; col[v*3+2] = cb;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, boxMat);
    m.position.set(Math.cos(a) * r, h * 0.5 - 1.5, Math.sin(a) * r);
    m.scale.set(w, h, d);
    m.rotation.y = rnd() * Math.PI;
    scene.add(m);
    geos.push(g);
  }
  // lit ground disc: albedo 0.2, sky + sun + bounce
  const gndGeo = new THREE.CircleGeometry(220, 40);
  const gndCol = new Float32Array(gndGeo.attributes.position.count * 3);
  const gAlb = 0.2;
  const gSun = Math.max(sunDir.y, 0.0);
  const gr = gAlb * (skyIrr.r * 0.7 + sunIrr.r * gSun + gndIrr.r * 0.3);
  const gg = gAlb * (skyIrr.g * 0.7 + sunIrr.g * gSun + gndIrr.g * 0.3);
  const gb = gAlb * (skyIrr.b * 0.7 + sunIrr.b * gSun + gndIrr.b * 0.3);
  for (let v = 0; v < gndGeo.attributes.position.count; v++){ gndCol[v*3]=gr; gndCol[v*3+1]=gg; gndCol[v*3+2]=gb; }
  gndGeo.setAttribute('color', new THREE.BufferAttribute(gndCol, 3));
  const gndMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const gnd = new THREE.Mesh(gndGeo, gndMat);
  gnd.rotation.x = -Math.PI / 2;
  gnd.position.y = -0.05;
  scene.add(gnd);

  const gen = pmrem || new THREE.PMREMGenerator(renderer);
  const rt = gen.fromScene(scene, 0.04, 0.1, 1000);
  if (!pmrem) gen.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  boxGeo.dispose();
  for (const g of geos) g.dispose();
  boxMat.dispose();
  gndGeo.dispose();
  gndMat.dispose();
  rt.texture.name = 'gfx_env';
  return rt.texture;
}
