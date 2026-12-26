import * as THREE from 'three';

THREE.ColorManagement.enabled = false;

export const PAPER = '#fdfdfb';
export const INK = '#16181c';
export const RED = '#c8321f';
export const LIFT = '#1f5fbf';
export const DRAG = '#c8321f';
export const THRUST = '#2e8b4a';
export const WEIGHT = '#d9781a';
export const LOW = '#7a4fc0';
export const HIGH = '#5c6672';

export const LAYER_SOLID = 1;
export const INK_FAR = 300;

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
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uPaper;
varying vec3 vW;
varying vec3 vN;
void main() {
  vec3 N;
  #ifdef FLAT
    N = normalize(cross(dFdx(vW), dFdy(vW)));
    if (!gl_FrontFacing) N = -N;
  #else
    N = normalize(vN);
    if (!gl_FrontFacing) N = -N;
  #endif
  vec3 V = normalize(cameraPosition - vW);
  vec3 L = normalize(vec3(0.35, 0.85, -0.50));
  float d = dot(N, L);
  float w = fwidth(d) + 0.004;
  vec3 mid = mix(uShade, uColor, 0.6);
  vec3 col = uShade;
  col = mix(col, mid, smoothstep(-0.05 - w, -0.05 + w, d));
  col = mix(col, uColor, smoothstep(0.45 - w, 0.45 + w, d));
  vec3 H = normalize(L + V);
  float nh = dot(N, H);
  float hw = fwidth(nh) + 0.002;
  col = mix(col, vec3(1.0), 0.6 * smoothstep(0.965 - hw, 0.965 + hw, nh));
  #ifdef FOG
    float fog = smoothstep(uFogNear, uFogFar, distance(cameraPosition, vW));
    col = mix(col, uPaper, fog);
  #endif
  gl_FragColor = vec4(col, 1.0);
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
    uFar: { value: INK_FAR },
  },
  vertexShader: ID_VERT,
  fragmentShader: ID_FRAG,
  side: THREE.DoubleSide,
  blending: THREE.NoBlending,
  depthTest: true,
  depthWrite: true,
});

function defaultShade(c) {
  const s = c.clone().multiplyScalar(0.84);
  s.b = Math.min(1, s.b * 1.015);
  return s;
}

export function toon({ color = '#e6e8ea', shade, side = THREE.FrontSide, flat = false, fog = false } = {}) {
  const c = new THREE.Color(color);
  const s = shade === undefined ? defaultShade(c) : new THREE.Color(shade);
  const defines = {};
  if (flat) defines.FLAT = 1;
  if (fog) defines.FOG = 1;
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: c },
      uShade: { value: s },
      uFogNear: { value: 170 },
      uFogFar: { value: 420 },
      uPaper: { value: new THREE.Color(PAPER) },
    },
    vertexShader: VERT,
    fragmentShader: TOON_FRAG,
    side,
    defines,
  });
}

let inkCounter = 0;
export function ink(mesh) {
  inkCounter += 1;
  const id = inkCounter;
  mesh.userData.inkId = id;
  mesh.layers.enable(LAYER_SOLID);
  mesh.onBeforeRender = (renderer, scene, camera, geometry, material) => {
    if (material === idMaterial) {
      material.uniforms.uId.value = id;
      material.uniformsNeedUpdate = true;
    }
  };
  return mesh;
}
