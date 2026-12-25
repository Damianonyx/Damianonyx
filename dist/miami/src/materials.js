import * as THREE from 'three';

export const UNI = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.55, 0.62, -0.42).normalize() },
  uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85) }
};

function texRepeat(tex, rx, ry = rx) {
  if (!tex) return null;
  const t = tex.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / rx, 1 / ry);
  t.needsUpdate = true;
  return t;
}

function std(opts = {}) {
  return new THREE.MeshStandardMaterial(Object.assign({ vertexColors: true }, opts));
}

function injectWorldPos(shader) {
  if (shader.vertexShader.includes('varying vec3 vWorldPos;')) return;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;\n// WORLD_POS_END')
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 wN = objectNormal;\n#ifdef USE_INSTANCING\nwN = mat3(instanceMatrix) * wN;\n#endif\nvWorldNormal = normalize(mat3(modelMatrix) * wN);')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 wPos = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nwPos = instanceMatrix * wPos;\n#endif\nwPos = modelMatrix * wPos;\nvWorldPos = wPos.xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;\n// WORLD_POS_END');
}

function injectMacro(shader, noiseTex, strength) {
  injectWorldPos(shader);
  shader.uniforms.uNoise = { value: noiseTex };
  shader.uniforms.uMacroStrength = { value: strength };
  shader.fragmentShader = shader.fragmentShader
    .replace('// WORLD_POS_END', `
uniform sampler2D uNoise;
uniform float uMacroStrength;
// WORLD_POS_END`)
    .replace('#include <color_fragment>', '#include <color_fragment>\nfloat macroVar = (texture2D(uNoise, vWorldPos.xz * 0.013).r * 0.6 + texture2D(uNoise, vWorldPos.xz * 0.05).r * 0.4) * 2.0 - 1.0;\ndiffuseColor.rgb *= 1.0 + macroVar * uMacroStrength;\n// MACRO_END')
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= 1.0 + macroVar * 0.15;');
}

export function addMacro(material, noiseTex, strength) {
  material.onBeforeCompile = (shader) => {
    injectMacro(shader, noiseTex, strength);
  };
  material.customProgramCacheKey = () => 'macro' + strength;
}

function addPlasterGrime(material, noiseTex) {
  const base = material.onBeforeCompile;
  material.onBeforeCompile = (shader) => {
    if (base) base(shader);
    shader.fragmentShader = shader.fragmentShader.replace('// MACRO_END', `
  float grime = smoothstep(0.8, 0.0, vWorldPos.y);
  float streak = texture2D(uNoise, vec2(vWorldPos.x * 0.35 + vWorldPos.z * 0.35, vWorldPos.y * 0.08)).r;
  float grimeAmt = grime * (0.18 + 0.30 * streak);
  diffuseColor.rgb *= 1.0 - grimeAmt;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 0.94, 0.82), grime * 0.6);
// MACRO_END`);
  };
  material.customProgramCacheKey = () => 'plaster';
}

function addWindowVariation(material) {
  material.onBeforeCompile = (shader) => {
    injectWorldPos(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('// WORLD_POS_END', `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
// WORLD_POS_END`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec3 wCell = floor(vWorldPos / 1.6);
float wHash = hash13(wCell);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.50, 0.60) * (0.85 + 0.3 * wHash), 0.92);
// ~25% of panes get pale curtains / blinds in the lower or side part.
vec3 wNrm = normalize(vWorldNormal);
vec3 wTan = cross(vec3(0.0, 1.0, 0.0), wNrm);
float wTanL = length(wTan);
wTan = wTanL > 0.001 ? wTan / wTanL : vec3(1.0, 0.0, 0.0);
vec2 wPaneF = fract(vec2(dot(vWorldPos, wTan) / 1.6, vWorldPos.y / 1.6));
float curtainPane = step(0.75, wHash);
float curtainLower = 1.0 - smoothstep(0.40, 0.46, wPaneF.y);
float curtainSide = (1.0 - smoothstep(0.18, 0.24, wPaneF.x)) + smoothstep(0.76, 0.82, wPaneF.x);
float curtainMask = curtainPane * clamp(curtainLower + curtainSide, 0.0, 1.0);
float blindStripe = 0.5 + 0.5 * sin(wPaneF.y * 80.0);
vec3 cream = vec3(0.93, 0.89, 0.78) * (0.92 + 0.08 * blindStripe);
diffuseColor.rgb = mix(diffuseColor.rgb, cream, curtainMask * 0.55);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
metalnessFactor = mix(metalnessFactor, 0.0, curtainMask);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec3 wN = normal;
float h1 = hash13(wCell);
float h2 = hash13(wCell + vec3(1.0, 2.0, 3.0));
wN.xy += (vec2(h1, h2) - 0.5) * 0.04;
normal = normalize(wN);`);
  };
  material.customProgramCacheKey = () => 'window';
}

function addTowerVariation(material, glassTint) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFacadeUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacadeUv = uv;');
    let fs = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vFacadeUv;
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}`);
    if (glassTint) {
      // Bright sky-reflecting curtain wall: lift the diffuse of metallic texels
      // toward a light blue-green so the dark facade texture still reads as glass.
      fs = fs.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.62, 0.70), metalnessFactor * 0.75);`);
    }
    shader.fragmentShader = fs
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec2 fCell = floor(vFacadeUv * vec2(4.0 / 14.0, 4.0 / 13.2));
float fh = hash13(vec3(fCell, 0.0));
float fh2 = hash13(vec3(fCell + vec2(1.0, 2.0), 0.0));
vec3 fn = normal;
fn.xy += (vec2(fh, fh2) - 0.5) * 0.03;
normal = normalize(fn);`);
  };
  material.customProgramCacheKey = () => 'tower' + (glassTint ? 'A' : '');
}

function addShopInterior(material, noiseTex) {
  material.onBeforeCompile = (shader) => {
    injectWorldPos(shader);
    shader.uniforms.uNoise = { value: noiseTex };
    shader.fragmentShader = shader.fragmentShader
      .replace('// WORLD_POS_END', `
uniform sampler2D uNoise;
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
vec3 shopTint(float h) {
  if (h < 0.40) return vec3(0.95, 0.88, 0.72);
  if (h < 0.65) return vec3(0.86, 0.46, 0.38);
  if (h < 0.85) return vec3(0.36, 0.72, 0.70);
  return vec3(0.56, 0.38, 0.24);
}
// WORLD_POS_END`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
{
  vec3 N = normalize(vWorldNormal);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 T = cross(up, N);
  float tLen = length(T);
  T = tLen > 0.001 ? T / tLen : vec3(1.0, 0.0, 0.0);
  vec3 B = cross(N, T);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 D = -V;
  vec3 Dts = vec3(dot(D, T), dot(D, B), dot(D, N));

  // Per-pixel room coordinates: rooms are 4 m wide along the wall, 3.4 m tall.
  float along = dot(vWorldPos, T);
  float cell = floor(along / 4.0);
  float px = (fract(along / 4.0) - 0.5) * 4.0;
  float roomY = vWorldPos.y < 3.4 ? clamp(vWorldPos.y, 0.0, 3.4) : mod(vWorldPos.y, 3.4);
  float py = roomY - 1.7;
  vec3 origin = vec3(px, py, 0.0);

  // Sign-preserving epsilon so a zero direction component never divides by zero.
  vec3 dir = Dts;
  vec3 tiny = step(abs(dir), vec3(0.000001));
  dir = mix(dir, vec3(0.000001, 0.000001, -0.000001), tiny);
  vec3 invDir = 1.0 / dir;

  vec3 roomMin = vec3(-2.0, -1.7, -3.0);
  vec3 roomMax = vec3(2.0, 1.7, 0.0);
  vec3 t0 = (roomMin - origin) * invDir;
  vec3 t1 = (roomMax - origin) * invDir;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tEnter = max(max(tmin.x, tmin.y), tmin.z);
  float tExit = min(min(tmax.x, tmax.y), tmax.z);
  float t = max(tExit, 0.0);
  vec3 hit = origin + dir * t;

  float ch = hash13(vec3(cell, floor(vWorldPos.y / 3.4), 0.0));
  vec3 tint = shopTint(ch);
  vec3 col;
  float depth = t;

  float ez = abs(hit.z + 3.0);
  float ex = min(abs(hit.x - 2.0), abs(hit.x + 2.0));
  if (ez < 0.01) {
    // Back wall: warm cream tint per cell, 3 shelves 0.8 m apart, product blocks.
    float rowF = floor((hit.y + 0.9) / 0.8);
    float shelfBase = -0.9 + 0.8 * rowF;
    float ly = hit.y - shelfBase;
    float inRow = step(0.0, rowF) * step(rowF, 2.0);
    col = tint * (0.82 + 0.18 * texture2D(uNoise, hit.xy * 0.6).r);
    float shelfDark = (1.0 - smoothstep(0.0, 0.045, ly)) * inRow;
    col = mix(col, vec3(0.10, 0.08, 0.06), shelfDark * 0.9);
    vec2 pc = floor(vec2(hit.x, ly) / vec2(0.22, 0.30));
    float ph = hash13(vec3(pc, rowF));
    float filled = step(ph, 0.75) * inRow * step(0.03, ly) * step(ly, 0.33);
    vec3 prodCol = 0.5 + 0.5 * cos(6.2831853 * (ph + vec3(0.0, 0.33, 0.67)));
    prodCol *= 0.7 + 0.3 * hash13(vec3(pc + 7.0, rowF));
    col = mix(col, prodCol, filled);
    col *= 0.85 + 0.15 * smoothstep(-1.7, 0.6, hit.y);
  } else if (ex < 0.01) {
    // Side walls: plain.
    col = tint * 0.62;
  } else if (hit.y > 0.0) {
    // Ceiling: two bright strip lights (HDR 2.5).
    col = vec3(0.82, 0.80, 0.76);
    float strip = step(abs(hit.z + 1.0), 0.12) + step(abs(hit.z + 2.2), 0.12);
    col = mix(col, vec3(1.0, 0.96, 0.88) * 2.5, clamp(strip, 0.0, 1.0));
  } else {
    // Floor: wooden / tiled checker.
    vec2 fc = floor(vec2(hit.x, hit.z) / 0.5);
    float chk = mod(fc.x + fc.y, 2.0);
    col = mix(vec3(0.42, 0.28, 0.16), vec3(0.30, 0.19, 0.11), chk);
    col *= 0.85 + 0.15 * texture2D(uNoise, hit.xz * 1.5).r;
  }

  // Counter block silhouette across the lower back, tested as a plane at z = -1.7.
  float tCounter = (-1.7 - origin.z) * invDir.z;
  vec3 hitC = origin + dir * tCounter;
  if (tCounter > 0.0 && tCounter < t && hitC.y < -0.7) {
    col = mix(vec3(0.09, 0.06, 0.05), vec3(0.22, 0.15, 0.10), smoothstep(-0.95, -0.70, hitC.y));
    depth = tCounter;
  }

  // Darken with depth, then blend with the pane's own reflection.
  col *= 1.0 / (1.0 + 0.10 * depth);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 5.0);
  gl_FragColor.rgb = mix(col * 0.85, gl_FragColor.rgb, clamp(0.12 + fres, 0.0, 1.0));
}`);
  };
  material.customProgramCacheKey = () => 'shopglass';
}

function addTranslucency(material) {
  material.onBeforeCompile = (shader) => {
    injectWorldPos(shader);
    shader.uniforms.uSunDir = UNI.uSunDir;
    shader.uniforms.uSunColor = UNI.uSunColor;
    shader.fragmentShader = shader.fragmentShader
      .replace('// WORLD_POS_END', `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
// WORLD_POS_END`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
{
  vec3 N = normalize(vWorldNormal);
  float back = max(dot(-N, uSunDir), 0.0);
  gl_FragColor.rgb += diffuseColor.rgb * uSunColor * back * 0.25;
}`);
  };
  material.customProgramCacheKey = () => 'translucent';
}

export function patchWind(material, uTime, strength) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.uniforms.uWindStrength = { value: strength };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWindStrength;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec4 wPos = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    wPos = instanceMatrix * wPos;
  #endif
  wPos = modelMatrix * wPos;
  float weight = 1.0;
  #ifdef USE_UV
    weight = uv.y;
  #endif
  float sway = sin(uTime * 1.5 + wPos.x * 0.3 + wPos.z * 0.2) * 0.5 + sin(uTime * 2.3 + wPos.z * 0.4) * 0.5;
  transformed.x += sway * uWindStrength * weight;
  transformed.z += sway * uWindStrength * weight * 0.5;
}`);
  };
  material.customProgramCacheKey = () => 'wind' + strength;
}

export function createMaterials(tex) {
  const mats = {};
  const T = (t, rx, ry) => texRepeat(t, rx, ry);

  mats.asphalt = std({
    map: T(tex.asphalt.map, 8),
    normalMap: T(tex.asphalt.normal, 8),
    roughnessMap: T(tex.asphalt.rough, 8),
    roughness: 1.0,
    metalness: 0.0
  });
  addMacro(mats.asphalt, tex.noise, 0.10);

  mats.sidewalk = std({
    map: T(tex.sidewalk.map, 4),
    normalMap: T(tex.sidewalk.normal, 4),
    roughness: 0.9,
    metalness: 0.0
  });
  addMacro(mats.sidewalk, tex.noise, 0.14);

  mats.pavers = std({
    map: T(tex.pavers.map, 2),
    normalMap: T(tex.pavers.normal, 2),
    roughness: 0.85,
    metalness: 0.0
  });
  addMacro(mats.pavers, tex.noise, 0.12);

  mats.sand = std({
    map: T(tex.sand.map, 6),
    normalMap: T(tex.sand.normal, 6),
    roughness: 0.95,
    metalness: 0.0
  });
  addMacro(mats.sand, tex.noise, 0.14);

  mats.grass = std({
    map: T(tex.grass.map, 4),
    normalMap: T(tex.grass.normal, 4),
    roughness: 0.9,
    metalness: 0.0
  });
  addMacro(mats.grass, tex.noise, 0.14);

  mats.concrete = std({
    map: T(tex.concrete.map, 3),
    normalMap: T(tex.concrete.normal, 3),
    roughness: 0.9,
    metalness: 0.0
  });
  addMacro(mats.concrete, tex.noise, 0.10);

  mats.plaster = std({
    normalMap: T(tex.stucco.normal, 1.5),
    roughness: 0.8,
    metalness: 0.0
  });
  addMacro(mats.plaster, tex.noise, 0.14);
  addPlasterGrime(mats.plaster, tex.noise);

  mats.paint = std({ roughness: 0.45, metalness: 0.0 });
  mats.stone = std({ roughness: 0.9, metalness: 0.0 });

  mats.window = std({
    color: 0x0a1a1a,
    roughness: 0.09,
    metalness: 0.9,
    envMapIntensity: 1.5
  });
  addWindowVariation(mats.window);

  mats.shopglass = std({
    color: 0x1a2a2a,
    roughness: 0.1,
    metalness: 0.5,
    envMapIntensity: 1.2
  });
  addShopInterior(mats.shopglass, tex.noise);

  const towerOpts = (fac, envInt) => ({
    map: T(fac.map, 14, 13.2),
    roughnessMap: T(fac.rough, 14, 13.2),
    metalnessMap: T(fac.metal, 14, 13.2),
    emissiveMap: T(fac.emissive, 14, 13.2),
    emissive: 0xffffff,
    emissiveIntensity: 0.12,
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: envInt
  });
  mats.towerA = std(towerOpts(tex.facadeA, 1.7));
  mats.towerB = std(towerOpts(tex.facadeB, 1.4));
  mats.towerC = std(towerOpts(tex.facadeC, 1.4));
  addTowerVariation(mats.towerA, true);
  addTowerVariation(mats.towerB);
  addTowerVariation(mats.towerC);

  mats.chrome = std({ color: 0xffffff, roughness: 0.1, metalness: 1.0, envMapIntensity: 1.5 });
  mats.metal = std({ color: 0x888888, roughness: 0.4, metalness: 0.9, envMapIntensity: 1.0 });
  mats.darkmetal = std({ color: 0x333333, roughness: 0.5, metalness: 0.8, envMapIntensity: 0.8 });
  mats.rubber = std({ color: 0x111111, roughness: 0.95, metalness: 0.0 });
  mats.wood = std({ color: 0x8b5a2b, roughness: 0.7, metalness: 0.0 });

  mats.awning = std({
    map: T(tex.awning.map, 2),
    roughness: 0.8,
    metalness: 0.0,
    side: THREE.DoubleSide
  });
  addTranslucency(mats.awning);

  mats.fabric = std({
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.DoubleSide
  });
  addTranslucency(mats.fabric);

  mats.neon = new THREE.MeshBasicMaterial({
    vertexColors: true,
    color: new THREE.Color(3, 3, 3),
    fog: true,
    toneMapped: false
  });
  mats.lampglow = new THREE.MeshBasicMaterial({
    vertexColors: true,
    color: new THREE.Color(3, 3, 3),
    fog: true,
    toneMapped: false
  });

  mats.bark = std({
    map: T(tex.bark.map, 2),
    normalMap: T(tex.bark.normal, 2),
    roughness: 0.9,
    metalness: 0.0
  });
  mats.frond = std({
    map: tex.frond,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.8,
    metalness: 0.0
  });
  mats.tyre = std({
    map: T(tex.tyre.map, 1),
    normalMap: T(tex.tyre.normal, 1),
    roughness: 0.9,
    metalness: 0.0
  });
  mats.brake = std({
    map: T(tex.brakeDisc, 1),
    roughness: 0.3,
    metalness: 0.9,
    envMapIntensity: 1.0
  });

  mats.glass = mats.window;
  mats.light = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2, 2, 2), fog: true, toneMapped: false });
  mats.darkchrome = std({ color: 0x222222, roughness: 0.15, metalness: 1.0, envMapIntensity: 1.2 });
  mats.plastic = std({ roughness: 0.6, metalness: 0.0 });
  mats.carpaint = std({ roughness: 0.3, metalness: 0.6, envMapIntensity: 1.2 });
  mats.interior = std({ color: 0x2a2a2a, roughness: 0.9, metalness: 0.0 });
  mats.tiles = std({ roughness: 0.5, metalness: 0.0 });
  mats.marble = std({ roughness: 0.2, metalness: 0.0, envMapIntensity: 1.0 });
  mats.water = std({ color: 0x0a3a5a, roughness: 0.1, metalness: 0.8, envMapIntensity: 1.5 });
  mats.foam = std({ color: 0xffffff, roughness: 0.9, metalness: 0.0 });
  mats.glow = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2, 2, 2), fog: true, toneMapped: false });
  mats.smoke = std({ color: 0x888888, roughness: 1.0, metalness: 0.0, transparent: true, opacity: 0.5 });
  mats.flame = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(3, 2, 1), fog: true, toneMapped: false });
  mats.headlight = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(4, 4, 3.5), fog: true, toneMapped: false });
  mats.taillight = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(3, 0.5, 0.3), fog: true, toneMapped: false });
  mats.screen = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1.5, 1.5, 1.5), fog: true, toneMapped: false });
  mats.led = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2, 2, 2), fog: true, toneMapped: false });
  mats.cable = std({ color: 0x111111, roughness: 0.8, metalness: 0.0 });
  mats.rope = std({ color: 0x8b7355, roughness: 0.9, metalness: 0.0 });
  mats.canvas = std({ roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide });
  addTranslucency(mats.canvas);
  mats.leather = std({ color: 0x5a3a2a, roughness: 0.8, metalness: 0.0 });
  mats.metalDark = mats.darkmetal;
  mats.rust = std({ color: 0x8a4a2a, roughness: 0.95, metalness: 0.2 });
  mats.moss = std({ color: 0x3a5a2a, roughness: 0.95, metalness: 0.0 });
  mats.dirt = std({ color: 0x5a4a3a, roughness: 1.0, metalness: 0.0 });
  mats.gravel = std({ color: 0x777777, roughness: 1.0, metalness: 0.0 });
  mats.rock = std({ color: 0x666666, roughness: 0.95, metalness: 0.0 });
  mats.leaf = std({ color: 0x2a6a2a, roughness: 0.8, metalness: 0.0, side: THREE.DoubleSide });
  mats.flower = std({ color: 0xff66aa, roughness: 0.7, metalness: 0.0 });
  mats.trunk = mats.bark;
  mats.palm = mats.bark;
  mats.poster = std({ roughness: 0.8, metalness: 0.0 });
  mats.mural = std({ roughness: 0.8, metalness: 0.0 });
  mats.brick = std({ color: 0x8a4a3a, roughness: 0.9, metalness: 0.0 });
  mats.tile = mats.tiles;
  mats.granite = std({ color: 0x555555, roughness: 0.6, metalness: 0.0 });
  mats.gold = std({ color: 0xffd700, roughness: 0.2, metalness: 1.0, envMapIntensity: 1.5 });
  mats.brass = std({ color: 0xb5a642, roughness: 0.3, metalness: 1.0, envMapIntensity: 1.2 });
  mats.copper = std({ color: 0xb87333, roughness: 0.3, metalness: 1.0, envMapIntensity: 1.2 });
  mats.steel = std({ color: 0xaaaaaa, roughness: 0.3, metalness: 1.0, envMapIntensity: 1.2 });
  mats.aluminium = std({ color: 0xcccccc, roughness: 0.4, metalness: 1.0, envMapIntensity: 1.0 });
  mats.carbon = std({ color: 0x1a1a1a, roughness: 0.5, metalness: 0.3 });

  return mats;
}
