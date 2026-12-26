import * as THREE from 'three';

THREE.ColorManagement.enabled = false;

export const PAPER = '#fdfdfb';
export const INK = '#16181c';
export const RED = '#c8321f';
export const LAYER_SOLID = 1;
export const LAYER_GHOST = 2;

const VERT = `
varying vec3 vW;
varying vec3 vN;
void main() {
  vec4 p = vec4(position, 1.0);
  vec3 n = normal;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
    n = mat3(instanceMatrix) * n;
  #endif
  vec4 w = modelMatrix * p;
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const TOON_FRAG = `
uniform vec3 uColor;
uniform vec3 uShade;
varying vec3 vW;
varying vec3 vN;
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW);
  vec3 L = normalize(vec3(-0.45, 0.80, 0.62));
  float d = dot(N, L);
  float w = fwidth(d) + 0.004;
  vec3 mid = mix(uShade, uColor, 0.55);
  vec3 col = uShade;
  col = mix(col, mid, smoothstep(-0.05 - w, -0.05 + w, d));
  col = mix(col, uColor, smoothstep(0.45 - w, 0.45 + w, d));
  vec3 H = normalize(L + V);
  float nh = dot(N, H);
  float hw = fwidth(nh) + 0.002;
  col = mix(col, vec3(1.0), 0.6 * smoothstep(0.965 - hw, 0.965 + hw, nh));
  gl_FragColor = vec4(col, 1.0);
}
`;

const HATCH_FRAG = `
uniform vec3 uColor;
varying vec3 vW;
void main() {
  float q = (vW.x + vW.y + vW.z * 0.5) * 7.0;
  float f = abs(fract(q) - 0.5);
  float w = fwidth(q) + 0.0001;
  float line = 1.0 - smoothstep(0.07 - w, 0.07 + w, f);
  vec3 col = mix(uColor, vec3(0.0863, 0.0941, 0.1098), line * 0.55);
  gl_FragColor = vec4(col, 1.0);
}
`;

const GHOST_VERT = `
varying vec3 vW;
varying vec3 vN;
#ifdef HEAT
attribute float aHeat;
varying float vHeat;
#endif
void main() {
  vec4 p = vec4(position, 1.0);
  vec3 n = normal;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
    n = mat3(instanceMatrix) * n;
  #endif
  vec4 w = modelMatrix * p;
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * n);
  #ifdef HEAT
  vHeat = aHeat;
  #endif
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const GHOST_FRAG = `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uHeat;
varying vec3 vW;
varying vec3 vN;
#ifdef HEAT
varying float vHeat;
#endif
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW);
  vec3 L = normalize(vec3(-0.45, 0.80, 0.62));
  float d = dot(N, L);
  float w = fwidth(d) + 0.02;
  vec3 shade = uColor * 0.74;
  shade.r = min(1.0, shade.r * 0.99);
  shade.b = min(1.0, shade.b * 1.05 + 0.012);
  vec3 mid = mix(shade, uColor, 0.55);
  vec3 col = shade;
  col = mix(col, mid, smoothstep(-0.05 - w, -0.05 + w, d));
  col = mix(col, uColor, smoothstep(0.45 - w, 0.45 + w, d));
  vec3 H = normalize(L + V);
  float nh = dot(N, H);
  float hw = fwidth(nh) + 0.004;
  col = mix(col, vec3(1.0), 0.35 * smoothstep(0.965 - hw, 0.965 + hw, nh));
  float alpha = uOpacity + 0.30 * pow(1.0 - abs(dot(N, V)), 2.0);
  #ifdef HEAT
  float h = uHeat * vHeat;
  vec3 glow = mix(vec3(0.62, 0.62, 0.63), vec3(0.478, 0.102, 0.063), smoothstep(0.0, 0.25, h));
  glow = mix(glow, vec3(0.847, 0.188, 0.102), smoothstep(0.25, 0.6, h));
  glow = mix(glow, vec3(1.0, 0.541, 0.227), smoothstep(0.6, 1.0, h));
  col = mix(col, glow, smoothstep(0.05, 0.35, h));
  alpha = mix(alpha, 0.78, smoothstep(0.05, 1.0, h));
  #endif
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

const ID_VERT = `
varying vec3 vN;
varying float vInstance;
varying vec3 vViewPosition;
void main() {
  vec4 p = vec4(position, 1.0);
  vec3 n = normal;
  float inst = 0.0;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
    n = mat3(instanceMatrix) * n;
    inst = float(gl_InstanceID);
  #endif
  vec4 w = modelMatrix * p;
  vec4 vp = viewMatrix * w;
  vViewPosition = vp.xyz;
  vN = normalize(mat3(modelMatrix) * n);
  vInstance = inst;
  gl_Position = projectionMatrix * vp;
}
`;

const ID_FRAG = `
uniform float uId;
uniform float uFar;
varying vec3 vN;
varying float vInstance;
varying vec3 vViewPosition;
void main() {
  vec3 vn = normalize((viewMatrix * vec4(vN, 0.0)).xyz);
  if (!gl_FrontFacing) vn = -vn;
  float idValue = (mod(uId * 37.0 + vInstance * 11.0, 253.0) + 1.0) / 255.0;
  float linearDepth = -vViewPosition.z / uFar;
  gl_FragColor = vec4(vn.xy * 0.5 + 0.5, idValue, linearDepth);
}
`;

export const idMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uId: { value: 0 },
    uFar: { value: 100 },
  },
  vertexShader: ID_VERT,
  fragmentShader: ID_FRAG,
  side: THREE.DoubleSide,
  blending: THREE.NoBlending,
  depthTest: true,
  depthWrite: true,
});

function defaultShade(c) {
  const s = c.clone().multiplyScalar(0.74);
  s.r = Math.min(1, s.r * 0.99);
  s.b = Math.min(1, s.b * 1.05 + 0.012);
  return s;
}

export function toon({ color = '#e6e8ea', shade, side = THREE.FrontSide, hatch = false } = {}) {
  const c = new THREE.Color(color);
  const s = shade === undefined ? defaultShade(c) : new THREE.Color(shade);
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: c },
      uShade: { value: s },
    },
    vertexShader: VERT,
    fragmentShader: hatch ? HATCH_FRAG : TOON_FRAG,
    side,
  });
}

export function ghost({ color = '#dfe3e6', opacity = 0.28, heat = false } = {}) {
  const c = new THREE.Color(color);
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: c },
      uOpacity: { value: opacity },
      uHeat: { value: 0 },
    },
    vertexShader: GHOST_VERT,
    fragmentShader: GHOST_FRAG,
    defines: heat ? { HEAT: 1 } : {},
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

let inkCounter = 0;
export function ink(mesh, kind = 'solid') {
  inkCounter += 1;
  const id = inkCounter;
  mesh.userData.inkId = id;
  mesh.layers.enable(kind === 'ghost' ? LAYER_GHOST : LAYER_SOLID);
  mesh.onBeforeRender = (renderer, scene, camera, geometry, material) => {
    if (material === idMaterial) {
      material.uniforms.uId.value = id;
      material.uniformsNeedUpdate = true;
    }
  };
  return mesh;
}
