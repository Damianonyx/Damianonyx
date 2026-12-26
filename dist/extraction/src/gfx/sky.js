import * as THREE from 'three';

// Sun: 6 degrees west of north, 13 degrees elevation.
// North = -Z, West = -X.
export const SUN_AZIMUTH = 6 * Math.PI / 180;
export const SUN_ELEVATION = 13 * Math.PI / 180;
export const SUN_DIR = new THREE.Vector3(
  -Math.sin(SUN_AZIMUTH) * Math.cos(SUN_ELEVATION),
  Math.sin(SUN_ELEVATION),
  -Math.cos(SUN_AZIMUTH) * Math.cos(SUN_ELEVATION)
).normalize();

export const SKY_GLSL = `
uniform float uSkyTime;
uniform float uFlash;
uniform float uStorm;

const vec3 SUN_DIR = vec3(-0.101849, 0.224951, -0.969033);
const vec3 SUN_COL = vec3(1.0, 0.585, 0.30);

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
  vec3 zenith = vec3(0.045, 0.062, 0.088);
  vec3 horizon = vec3(0.160, 0.175, 0.195);
  vec3 col = mix(horizon, zenith, pow(h, 0.5));
  vec2 dh = normalize(d.xz + vec2(1e-5));
  vec2 sh = normalize(SUN_DIR.xz);
  float az = max(dot(dh, sh), 0.0);
  float low = exp(-max(y, 0.0) * 5.0);
  col += vec3(0.42, 0.20, 0.075) * pow(az, 3.0) * low;
  col += vec3(0.75, 0.36, 0.14) * pow(max(dot(d, SUN_DIR), 0.0), 6.0) * 0.35;
  col = mix(col, col * vec3(0.62, 0.70, 0.62) + vec3(0.0, 0.012, 0.0), uStorm * 0.75);
  col = mix(col, vec3(0.10, 0.105, 0.11), smoothstep(0.0, 0.25, -y));
  return max(col, vec3(0.0));
}

// Full overcast dusk sky with layered clouds, sun disc, lightning. Linear HDR.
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
    float cover = smoothstep(0.40, 0.72, dens);
    cover *= smoothstep(0.0, 0.22, y);
    float sunAmt = pow(max(dot(d, SUN_DIR), 0.0), 3.0);
    vec3 belly = mix(vec3(0.020, 0.026, 0.038), vec3(0.085, 0.095, 0.115), dens);
    vec3 lit = vec3(0.95, 0.46, 0.20) * (0.18 + 1.35 * sunAmt) * (0.35 + 0.65 * (1.0 - dens));
    vec3 ccol = belly + lit * 0.55;
    ccol += vec3(1.0, 0.62, 0.32) * pow(max(dot(d, SUN_DIR), 0.0), 12.0) * 0.6 * (1.0 - cover);
    ccol *= (1.0 - uStorm * 0.45) * vec3(1.0, 1.0 + uStorm * 0.10, 1.0 - uStorm * 0.10);
    col = mix(col, ccol, cover * 0.92);
    float cosS = dot(d, SUN_DIR);
    float ang = acos(clamp(cosS, -1.0, 1.0));
    float disc = exp(-ang * ang / (2.0 * 0.010 * 0.010));
    float haze = exp(-ang * ang / (2.0 * 0.09 * 0.09));
    col += SUN_COL * (disc * 18.0 + haze * 0.55) * (1.0 - cover * 0.85);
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
// street reflections are not pure sky.
export function makeEnv(renderer){
  const scene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(200, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uSkyTime: { value: 12.0 },
      uFlash: { value: 0.0 },
      uStorm: { value: 0.12 }
    },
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
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const cols = [0x14171a, 0x1a1d21, 0x0f1113, 0x20242a, 0x181b1e];
  const mats = cols.map(c => new THREE.MeshBasicMaterial({ color: c }));
  for (let i = 0; i < 26; i++){
    const a = rnd() * Math.PI * 2;
    const r = 40 + rnd() * 90;
    const w = 8 + rnd() * 22;
    const d = 8 + rnd() * 22;
    const h = 8 + rnd() * 45;
    const m = new THREE.Mesh(boxGeo, mats[i % mats.length]);
    m.position.set(Math.cos(a) * r, h * 0.5 - 2, Math.sin(a) * r);
    m.scale.set(w, h, d);
    m.rotation.y = rnd() * Math.PI;
    scene.add(m);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.04, 0.1, 1000);
  pmrem.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  boxGeo.dispose();
  for (const m of mats) m.dispose();
  rt.texture.name = 'gfx_env';
  return rt.texture;
}
