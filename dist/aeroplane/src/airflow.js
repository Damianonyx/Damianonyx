import * as THREE from 'three';
import { NX, NP, NL, XS } from './airfoil.js';
import { station } from './plan.js';

const SPANS = [3.3, 7.6, 10.4, 13.2, 15.8];
const LEVELS = [2, 4, 5, 6, 8];
const PARTICLE_LEVELS = [1, 3, 4, 5, 6, 7];
const TAU = Math.PI * 2;
const FLOW_SEGMENTS = 110;
const PARTICLE_COUNT = 1100;
const LOW_PARTICLE_COUNT = 420;
const EDDY_COUNT = 700;
const LOW_EDDY_COUNT = 300;
const VORTEX_SEGMENTS = 96;
const VORTEX_STRANDS = 5;
const VORTEX_PARTICLES_PER_TIP = 260;
const JET_STREAKS = 14;
const INTAKE_LINES = 6;
const INTAKE_SEGMENTS = 12;
const SURF_SIZE = 48;
const SURF_MAX_X = 2.2;

function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function sampleXS(values, x) {
  if (x <= 0) return values[0];
  if (x >= 1) return values[NX - 1];
  let lo = 0;
  let hi = NX - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (XS[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = (x - XS[lo]) / (XS[hi] - XS[lo]);
  return values[lo] + (values[hi] - values[lo]) * t;
}

function zeroPosition(geometry, count) {
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(count * 3), 3)
  );
}

function makeMaterial(vertexShader, fragmentShader, uniforms, side = THREE.DoubleSide) {
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side,
    blending: THREE.NormalBlending
  });
  material.forceSinglePass = true;
  material.toneMapped = false;
  return material;
}

const flowGLSL = `
uniform sampler2D uFlowTex;
uniform float uAoA;
uniform float uCL;
uniform float uSep;
uniform float uXs;
uniform float uTime;
uniform float uTravel;
uniform float uDown;
uniform float uVortex;

float flowSpeed;

vec4 tableAt(float index, int row) {
  float f = clamp(index, 0.0, 127.0);
  int i0 = int(floor(f));
  int i1 = min(i0 + 1, 127);
  float t = f - float(i0);
  vec4 a = texelFetch(uFlowTex, ivec2(i0, row), 0);
  vec4 b = texelFetch(uFlowTex, ivec2(i1, row), 0);
  return mix(a, b, t);
}

vec4 flowPos(float s, float level, float z) {
  float le = aWing.x;
  float c = max(aWing.y, 0.001);
  float y0 = aWing.z;
  float tau = s / c;
  int row = int(level + 0.5);
  row = clamp(row, 0, 11);

  float index = clamp(tau / 3.4, 0.0, 1.0) * 127.0;
  vec4 data = tableAt(index, row);
  float speed = data.z;
  float w = data.w;
  vec3 pos;

  float ca = cos(uAoA);
  float sa = sin(uAoA);
  vec3 dir = vec3(-ca, sa, 0.0);

  if (tau < 0.0) {
    vec4 first = tableAt(0.0, row);
    vec3 p0 = vec3(le - first.x * c, y0 + first.y * c, z);
    pos = p0 + s * dir;
    speed = first.z;
    w = 0.0;
  } else if (tau > 3.4) {
    vec4 last = tableAt(127.0, row);
    vec3 pe = vec3(le - last.x * c, y0 + last.y * c, z);
    pos = pe + (s - 3.4 * c) * dir;
    speed = last.z;
    w = last.w;
  } else {
    pos = vec3(le - data.x * c, y0 + data.y * c, z);
  }

  float xTE = le - c;
  float b = max(0.0, xTE - pos.x);
  float down = uDown * b * b / (b + 4.0);
  pos.y -= down;

  float sigma = z < 0.0 ? -1.0 : 1.0;
  float zc = sigma * 16.4;
  float yc = 0.17 + b * tan(uAoA) - 0.55 * uDown * b * b / (b + 4.0);
  float dy = pos.y - yc;
  float dz = pos.z - zc;
  float r2 = dy * dy + dz * dz;
  float omega = sigma * uVortex * b / (r2 + 1.3);
  float co = cos(omega);
  float si = sin(omega);
  float rz = dz * co - dy * si;
  float ry = dz * si + dy * co;
  pos.z = zc + rz;
  pos.y = yc + ry;

  w *= uSep;
  if (w > 0.0001) {
    float growth = smoothstep(0.0, 1.0, tau - (uXs + 1.25));
    float amp = 0.07 * c * w * growth;
    float ampZ = 0.05 * c * w * growth;
    float phase = 6.28318530718 * (s - uTravel) / (1.3 * c) + z * 0.73;
    float phase2 = 6.28318530718 * (s - uTravel) / (0.8 * c) + z * 1.17;
    pos.y += amp * (sin(phase) + 0.5 * sin(phase2));
    pos.z += ampZ * (sin(phase + 1.2) + 0.5 * sin(phase2 + 2.1));
  }

  flowSpeed = speed;
  return vec4(pos, w);
}
`;

const colorGLSL = `
vec3 flowColor(float speed, float w) {
  vec3 col = mix(
    vec3(0.603922, 0.647059, 0.678431),
    vec3(0.121569, 0.149020, 0.172549),
    clamp((speed - 0.8) / 0.9, 0.0, 1.0)
  );
  return mix(
    col,
    vec3(0.784314, 0.196078, 0.121569),
    smoothstep(0.3, 0.55, w)
  );
}
`;

const softDotGLSL = `
float softDot(vec2 p) {
  vec2 q = p * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  return 1.0 - smoothstep(0.10, 1.0, r2);
}
`;

const lineVertexShader = `
attribute vec4 aFlow;
attribute vec4 aWing;
attribute vec2 aRange;
uniform vec2 uResolution;
uniform float uPx;
varying float vSpeed;
varying float vW;
varying float vS;
varying float vSide;
varying float vFade;
${flowGLSL}
void main() {
  float s = aFlow.x;
  float ds = aWing.w;
  vec4 p = flowPos(s, aFlow.y, aFlow.z);
  float speed = flowSpeed;
  vec4 p2 = flowPos(s + ds, aFlow.y, aFlow.z);

  vec4 clip = projectionMatrix * modelViewMatrix * vec4(p.xyz, 1.0);
  vec4 clip2 = projectionMatrix * modelViewMatrix * vec4(p2.xyz, 1.0);
  vec2 ndc = clip.xy / max(clip.w, 0.0001);
  vec2 ndc2 = clip2.xy / max(clip2.w, 0.0001);
  vec2 delta = (ndc2 - ndc) * uResolution * 0.5;
  float len = length(delta);
  vec2 dir = len > 0.00001 ? delta / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  clip.xy += normal * aFlow.w * uPx * 0.5 * 2.0 / uResolution * clip.w;

  vSpeed = speed;
  vW = p.w;
  vS = s;
  vSide = aFlow.w;
  vFade = smoothstep(aRange.x, aRange.x + 3.0, s) *
    (1.0 - smoothstep(aRange.y - 9.0, aRange.y, s));
  gl_Position = clip;
}
`;

const lineFragmentShader = `
uniform float uTravel;
uniform float uOpacity;
varying float vSpeed;
varying float vW;
varying float vS;
varying float vSide;
varying float vFade;
${colorGLSL}
void main() {
  float phase = fract((vS - uTravel) / 7.0);
  float pulse = smoothstep(0.0, 0.08, phase) *
    (1.0 - smoothstep(0.08, 0.55, phase));
  vec3 col = flowColor(vSpeed, vW);
  float red = smoothstep(0.3, 0.55, vW);
  float alpha = (0.34 + 0.55 * pulse) * vFade * uOpacity *
    (1.0 - 0.18 * abs(vSide)) * mix(1.0, 0.55, red);
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

const particleVertexShader = `
attribute vec4 aFlow;
attribute vec4 aWing;
uniform float uDpr;
varying float vSpeed;
varying float vW;
varying float vFade;
${flowGLSL}
void main() {
  float c = max(aWing.y, 0.001);
  float L = 3.4 * c + 22.0;
  float start = -1.4 * c - 2.0;
  float q = fract(aFlow.x + uTravel / L);
  float s = start + q * L;
  vec4 p = flowPos(s, aFlow.y, aFlow.z);
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(p.xyz, 1.0);

  vSpeed = flowSpeed;
  vW = p.w;
  float travelled = q * L;
  vFade = smoothstep(0.0, 3.0, travelled) *
    (1.0 - smoothstep(L - 9.0, L, travelled));
  gl_PointSize = aFlow.w * uDpr;
  gl_Position = clip;
}
`;

const particleFragmentShader = `
uniform float uOpacity;
varying float vSpeed;
varying float vW;
varying float vFade;
${colorGLSL}
${softDotGLSL}
void main() {
  float soft = softDot(gl_PointCoord);
  float alpha = 0.9 * vFade * uOpacity * soft;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(flowColor(vSpeed, vW), alpha);
}
`;

const eddyVertexShader = `
attribute vec4 aEddy;
attribute vec4 aWing;
uniform sampler2D uSurfTex;
uniform float uTravel;
uniform float uSep;
uniform float uXs;
uniform float uDown;
uniform float uF;
uniform float uDpr;
varying float vAlpha;

vec4 surfAt(float x) {
  float f = clamp(x / 2.2, 0.0, 1.0) * 47.0;
  int i0 = int(floor(f));
  int i1 = min(i0 + 1, 47);
  float t = f - float(i0);
  vec4 a = texelFetch(uSurfTex, ivec2(i0, 0), 0);
  vec4 b = texelFetch(uSurfTex, ivec2(i1, 0), 0);
  return mix(a, b, t);
}

void main() {
  float c = max(aWing.y, 0.001);
  float le = aWing.x;
  float y0 = aWing.z;
  float seed = aEddy.x;
  float ringAngle = aEddy.z;
  float ringFraction = aEddy.w;
  float xc = uXs + fract(seed + uTravel * 0.35 / (1.6 * c)) * (2.0 - uXs);
  vec4 sf = surfAt(xc);
  float base = xc <= 1.0 ? sf.r : sf.g;
  float top = sf.b;
  float gap = max(0.0, top - base);
  float growth = clamp((xc - uXs) / max(2.0 - uXs, 0.001), 0.0, 1.0);
  float radius = gap * mix(0.12, 0.42, growth) * ringFraction;
  float angle = ringAngle - 9.0 * uTravel / c + seed * 6.28318530718;
  float X = xc + radius * cos(angle);
  float Y = 0.5 * (base + top) + radius * sin(angle);
  vec3 pos = vec3(le - X * c, y0 + Y * c, aEddy.y);

  float b = max(0.0, le - c - pos.x);
  pos.y -= uDown * b * b / (b + 4.0);

  float limit;
  if (uF <= 0.3) limit = 16.0;
  else if (uF < 0.6) limit = mix(16.0, 9.0, (uF - 0.3) / 0.3);
  else limit = 9.0 * (1.0 - smoothstep(0.6, 0.85, uF));
  float mask = 1.0 - smoothstep(limit, limit + 0.65, abs(aEddy.y));
  vAlpha = 0.8 * uSep * mask;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  gl_PointSize = 3.0 * uDpr;
}
`;

const eddyFragmentShader = `
uniform float uOpacity;
varying float vAlpha;
${softDotGLSL}
void main() {
  float soft = softDot(gl_PointCoord);
  float alpha = vAlpha * uOpacity * soft;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(0.784314, 0.196078, 0.121569, alpha);
}
`;

const vortexGLSL = `
uniform float uTravel;
uniform float uCL;
uniform float uDown;
uniform float uAoA;

vec3 vortexCore(float d, float tip) {
  float inward = smoothstep(0.0, 12.0, d);
  float z = tip * (16.9 - 0.9 * inward);
  return vec3(-4.6 - d, 0.19 + d * tan(uAoA) - 0.55 * uDown * d * d / (d + 4.0), z);
}

float vortexRadius(float d) {
  return 0.12 + 0.83 * sqrt(clamp(d / 46.0, 0.0, 1.0));
}

float vortexPhase(float d, float strand, float tip) {
  float cl = clamp(uCL, 0.0, 1.6);
  return strand * 1.256637061 + tip * 0.21 +
    d * (0.22 + 0.18 * cl) + uTravel * (0.18 + 0.12 * cl);
}
`;

const vortexRibbonVertexShader = `
attribute vec4 aVortex;
attribute float aDs;
uniform vec2 uResolution;
uniform float uPx;
varying float vAlpha;
varying float vSide;
${vortexGLSL}
void main() {
  float d = aVortex.x;
  float strand = aVortex.y;
  float tip = aVortex.z;
  float d2 = d + aDs;
  vec3 core = vortexCore(d, tip);
  vec3 core2 = vortexCore(d2, tip);
  float phase = vortexPhase(d, strand, tip);
  float phase2 = vortexPhase(d2, strand, tip);
  float r = vortexRadius(d);
  float r2 = vortexRadius(d2);
  vec3 pos = core + vec3(0.0, r * sin(phase), tip * r * cos(phase));
  vec3 pos2 = core2 + vec3(0.0, r2 * sin(phase2), tip * r2 * cos(phase2));

  vec4 clip = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  vec4 clip2 = projectionMatrix * modelViewMatrix * vec4(pos2, 1.0);
  vec2 ndc = clip.xy / max(clip.w, 0.0001);
  vec2 ndc2 = clip2.xy / max(clip2.w, 0.0001);
  vec2 delta = (ndc2 - ndc) * uResolution * 0.5;
  float len = length(delta);
  vec2 dir = len > 0.00001 ? delta / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  clip.xy += normal * aVortex.w * uPx * 0.5 * 2.0 / uResolution * clip.w;

  vAlpha = clamp(uCL / 1.3, 0.0, 1.0) * 0.75 *
    smoothstep(0.0, 1.2, d) * (1.0 - smoothstep(32.0, 46.0, d));
  vSide = aVortex.w;
  gl_Position = clip;
}
`;

const vortexRibbonFragmentShader = `
uniform float uOpacity;
varying float vAlpha;
varying float vSide;
void main() {
  float alpha = vAlpha * uOpacity * (1.0 - 0.20 * abs(vSide));
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(0.247059, 0.290196, 0.325490, alpha);
}
`;

const vortexParticleVertexShader = `
attribute vec4 aVortexParticle;
uniform float uDpr;
varying float vAlpha;
${vortexGLSL}
void main() {
  float seed = aVortexParticle.x;
  float tip = aVortexParticle.y;
  float d = fract(seed + uTravel / 38.0) * 46.0;
  float phase = vortexPhase(d, aVortexParticle.z * 5.0, tip);
  float r = vortexRadius(d) * (0.25 + 0.75 * fract(seed * 13.7));
  vec3 core = vortexCore(d, tip);
  vec3 pos = core + vec3(0.0, r * sin(phase), tip * r * cos(phase));
  vAlpha = clamp(uCL / 1.3, 0.0, 1.0) * 0.65 *
    smoothstep(0.0, 1.0, d) * (1.0 - smoothstep(34.0, 46.0, d));
  gl_PointSize = 2.2 * uDpr;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const vortexParticleFragmentShader = `
uniform float uOpacity;
varying float vAlpha;
${softDotGLSL}
void main() {
  float soft = softDot(gl_PointCoord);
  float alpha = vAlpha * uOpacity * soft;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(0.247059, 0.290196, 0.325490, alpha);
}
`;

const exhaustVertexShader = `
attribute vec4 aJet;
attribute vec4 aJetInfo;
uniform float uTravel;
varying float vAlpha;
void main() {
  float d = fract(aJet.z + uTravel / 8.0) * 10.0;
  float dd = d + aJet.w * aJetInfo.y;
  float radius = 0.10 + 0.055 * dd;
  float angle = aJetInfo.x + dd * 0.06;
  vec3 pos = vec3(
    -0.4 - dd,
    -2.2 + radius * cos(angle),
    aJet.x * 5.75 + radius * sin(angle)
  );
  vAlpha = (1.0 - smoothstep(7.0, 10.0, d)) * smoothstep(0.0, 0.35, d);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const exhaustFragmentShader = `
uniform float uN1;
uniform float uOpacity;
varying float vAlpha;
void main() {
  float strength = max(uN1 - 0.2, 0.0) * 0.5;
  float alpha = strength * vAlpha * uOpacity;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(0.180392, 0.545098, 0.290196, alpha);
}
`;

const intakeVertexShader = `
attribute vec4 aIntake;
uniform float uTravel;
uniform float uN1;
varying float vAlpha;
void main() {
  float t = aIntake.y;
  float radius = mix(0.62, 0.26, t);
  float angle = aIntake.z;
  vec3 pos = vec3(
    4.6 - 5.0 * t,
    -2.2 + radius * cos(angle),
    aIntake.x * 5.75 + radius * sin(angle)
  );
  float p = fract(t * 2.0 + uTravel / 5.0);
  float pulse = smoothstep(0.0, 0.08, p) * (1.0 - smoothstep(0.08, 0.55, p));
  vAlpha = (0.10 + 0.16 * uN1) * (0.55 + 0.45 * pulse);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const intakeFragmentShader = `
uniform float uOpacity;
varying float vAlpha;
void main() {
  float alpha = vAlpha * uOpacity;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(0.349020, 0.388235, 0.423529, alpha);
}
`;

export function buildAirflow() {
  const group = new THREE.Group();
  group.name = 'Airflow';

  const flowData = new Float32Array(NP * NL * 4);
  const surfData = new Float32Array(SURF_SIZE * 4);
  const flowTex = new THREE.DataTexture(
    flowData, NP, NL, THREE.RGBAFormat, THREE.FloatType
  );
  const surfTex = new THREE.DataTexture(
    surfData, SURF_SIZE, 1, THREE.RGBAFormat, THREE.FloatType
  );
  for (const tex of [flowTex, surfTex]) {
    tex.internalFormat = 'RGBA32F';
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
  }

  const resolution = new THREE.Vector2(1, 1);
  const common = {
    uFlowTex: { value: flowTex },
    uSurfTex: { value: surfTex },
    uAoA: { value: 0 },
    uCL: { value: 0 },
    uSep: { value: 0 },
    uXs: { value: 1 },
    uF: { value: 1 },
    uTime: { value: 0 },
    uTravel: { value: 0 },
    uDown: { value: 0 },
    uVortex: { value: 0 },
    uN1: { value: 0.2 },
    uOpacity: { value: 0 },
    uResolution: { value: resolution },
    uDpr: { value: 1 },
    uPx: { value: 1.5 }
  };
  const vortexPx = { value: 1.4 };
  function makeUniforms(extra) {
    return Object.assign({}, common, extra);
  }

  let randomState = 0x6d2b79f5;
  function random() {
    randomState = (randomState * 1664525 + 1013904223) >>> 0;
    return randomState / 4294967296;
  }

  const spanOrder = [1, 3, 0, 2, 4];
  const levelOrder = [4, 5, 6, 2, 8];
  const lineCount = spanOrder.length * 2 * LEVELS.length;
  const lineVertexCount = lineCount * (FLOW_SEGMENTS + 1) * 2;
  const lineIndexCount = lineCount * FLOW_SEGMENTS * 6;
  const lowLineIndexCount = 2 * 2 * 3 * FLOW_SEGMENTS * 6;
  const lineFlow = new Float32Array(lineVertexCount * 4);
  const lineWing = new Float32Array(lineVertexCount * 4);
  const lineRange = new Float32Array(lineVertexCount * 2);
  const lineIndices = new Uint32Array(lineIndexCount);
  const lineGeometry = new THREE.BufferGeometry();
  const sVals = new Float32Array(FLOW_SEGMENTS + 1);
  const buildStation = {};
  let lineV = 0;
  let lineI = 0;

  for (let oi = 0; oi < spanOrder.length; oi++) {
    const si = spanOrder[oi];
    for (let sideIndex = 0; sideIndex < 2; sideIndex++) {
      const side = sideIndex === 0 ? -1 : 1;
      const z = side * SPANS[si];
      station(z, buildStation);
      const le = buildStation.le;
      const c = buildStation.chord;
      const y0 = buildStation.y;

      for (let li = 0; li < LEVELS.length; li++) {
        const level = levelOrder[li];
        const start = -0.9 * c - 3.0;
        const extra = 18.0 + 8.0 * (
          0.5 + 0.5 * Math.sin(si * 1.73 + li * 2.17 + sideIndex * 0.91)
        );
        const end = 3.4 * c + extra;
        const mid = 3.4 * c + 2.0;
        const lineStart = lineV;

        for (let i = 0; i <= FLOW_SEGMENTS; i++) {
          if (i <= 72) {
            const u = i / 72;
            sVals[i] = start + (mid - start) * u;
          } else {
            const u = (i - 72) / (FLOW_SEGMENTS - 72);
            sVals[i] = mid + (end - mid) * u;
          }
        }

        for (let i = 0; i <= FLOW_SEGMENTS; i++) {
          const ds = i < FLOW_SEGMENTS
            ? sVals[i + 1] - sVals[i]
            : sVals[i] - sVals[i - 1];
          for (let k = 0; k < 2; k++) {
            const vi = lineV++;
            const j = vi * 4;
            lineFlow[j] = sVals[i];
            lineFlow[j + 1] = level;
            lineFlow[j + 2] = z;
            lineFlow[j + 3] = k === 0 ? -1 : 1;
            lineWing[j] = le;
            lineWing[j + 1] = c;
            lineWing[j + 2] = y0;
            lineWing[j + 3] = ds;
            lineRange[vi * 2] = start;
            lineRange[vi * 2 + 1] = end;
          }
          if (i < FLOW_SEGMENTS) {
            const a = lineStart + i * 2;
            lineIndices[lineI++] = a;
            lineIndices[lineI++] = a + 1;
            lineIndices[lineI++] = a + 2;
            lineIndices[lineI++] = a + 1;
            lineIndices[lineI++] = a + 3;
            lineIndices[lineI++] = a + 2;
          }
        }
      }
    }
  }

  zeroPosition(lineGeometry, lineVertexCount);
  lineGeometry.setAttribute('aFlow', new THREE.BufferAttribute(lineFlow, 4));
  lineGeometry.setAttribute('aWing', new THREE.BufferAttribute(lineWing, 4));
  lineGeometry.setAttribute('aRange', new THREE.BufferAttribute(lineRange, 2));
  lineGeometry.setIndex(new THREE.BufferAttribute(lineIndices, 1));
  lineGeometry.setDrawRange(0, lineIndexCount);

  const particleFlow = new Float32Array(PARTICLE_COUNT * 4);
  const particleWing = new Float32Array(PARTICLE_COUNT * 4);
  const particleGeometry = new THREE.BufferGeometry();
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const r0 = random();
    const r1 = random();
    const r2 = random();
    const r3 = random();
    const r4 = random();
    const r5 = random();
    const side = r0 < 0.5 ? -1 : 1;
    const span = SPANS[Math.floor(r1 * SPANS.length)];
    const z = side * (span + (r2 - 0.5) * 0.5);
    const level = PARTICLE_LEVELS[Math.floor(r3 * PARTICLE_LEVELS.length)];
    station(z, buildStation);
    const j = i * 4;
    particleFlow[j] = r4;
    particleFlow[j + 1] = level;
    particleFlow[j + 2] = z;
    particleFlow[j + 3] = 3.4 + 1.4 * r5;
    particleWing[j] = buildStation.le;
    particleWing[j + 1] = buildStation.chord;
    particleWing[j + 2] = buildStation.y;
    particleWing[j + 3] = 0;
  }
  zeroPosition(particleGeometry, PARTICLE_COUNT);
  particleGeometry.setAttribute('aFlow', new THREE.BufferAttribute(particleFlow, 4));
  particleGeometry.setAttribute('aWing', new THREE.BufferAttribute(particleWing, 4));
  particleGeometry.setDrawRange(0, PARTICLE_COUNT);

  const eddyData = new Float32Array(EDDY_COUNT * 4);
  const eddyWing = new Float32Array(EDDY_COUNT * 4);
  const eddyGeometry = new THREE.BufferGeometry();
  const eddyPerVortex = 14;
  const eddyVortices = EDDY_COUNT / eddyPerVortex;
  const eddyOrder = [];
  for (let k = 0; k < eddyVortices; k++) {
    eddyOrder.push((k * 7) % eddyVortices);
  }
  for (let oi = 0; oi < eddyVortices; oi++) {
    const v = eddyOrder[oi];
    const side = v % 2 === 0 ? -1 : 1;
    const rank = Math.floor(v / 2);
    const baseZ = 2.6 + 13.0 * rank / (eddyVortices / 2 - 1);
    const z = side * (baseZ + (random() - 0.5) * 0.36);
    const seed = random();
    station(z, buildStation);
    for (let p = 0; p < eddyPerVortex; p++) {
      let ringAngle = 0;
      let ringFraction = 0;
      if (p < 8) {
        ringAngle = p * TAU / 8;
        ringFraction = 1;
      } else if (p < 13) {
        ringAngle = (p - 8) * TAU / 5;
        ringFraction = 0.55;
      }
      const j = (oi * eddyPerVortex + p) * 4;
      eddyData[j] = seed;
      eddyData[j + 1] = z;
      eddyData[j + 2] = ringAngle;
      eddyData[j + 3] = ringFraction;
      eddyWing[j] = buildStation.le;
      eddyWing[j + 1] = buildStation.chord;
      eddyWing[j + 2] = buildStation.y;
      eddyWing[j + 3] = 0;
    }
  }
  zeroPosition(eddyGeometry, EDDY_COUNT);
  eddyGeometry.setAttribute('aEddy', new THREE.BufferAttribute(eddyData, 4));
  eddyGeometry.setAttribute('aWing', new THREE.BufferAttribute(eddyWing, 4));
  eddyGeometry.setDrawRange(0, EDDY_COUNT);

  const vortexRibbonCount = VORTEX_STRANDS * 2;
  const vortexRibbonVertices = vortexRibbonCount * (VORTEX_SEGMENTS + 1) * 2;
  const vortexRibbonIndices = new Uint32Array(vortexRibbonCount * VORTEX_SEGMENTS * 6);
  const lowVortexRibbonIndices = 3 * 2 * VORTEX_SEGMENTS * 6;
  const vortexData = new Float32Array(vortexRibbonVertices * 4);
  const vortexDs = new Float32Array(vortexRibbonVertices);
  const vortexRibbonGeometry = new THREE.BufferGeometry();
  let vv = 0;
  let vi = 0;
  for (let strand = 0; strand < VORTEX_STRANDS; strand++) {
    for (let tipIndex = 0; tipIndex < 2; tipIndex++) {
      const tip = tipIndex === 0 ? -1 : 1;
      const ribbonStart = vv;
      for (let i = 0; i <= VORTEX_SEGMENTS; i++) {
        const d = 46.0 * i / VORTEX_SEGMENTS;
        const ds = 46.0 / VORTEX_SEGMENTS;
        for (let k = 0; k < 2; k++) {
          const j = vv * 4;
          vortexData[j] = d;
          vortexData[j + 1] = strand;
          vortexData[j + 2] = tip;
          vortexData[j + 3] = k === 0 ? -1 : 1;
          vortexDs[vv] = ds;
          vv++;
        }
        if (i < VORTEX_SEGMENTS) {
          const a = ribbonStart + i * 2;
          vortexRibbonIndices[vi++] = a;
          vortexRibbonIndices[vi++] = a + 1;
          vortexRibbonIndices[vi++] = a + 2;
          vortexRibbonIndices[vi++] = a + 1;
          vortexRibbonIndices[vi++] = a + 3;
          vortexRibbonIndices[vi++] = a + 2;
        }
      }
    }
  }
  zeroPosition(vortexRibbonGeometry, vortexRibbonVertices);
  vortexRibbonGeometry.setAttribute('aVortex', new THREE.BufferAttribute(vortexData, 4));
  vortexRibbonGeometry.setAttribute('aDs', new THREE.BufferAttribute(vortexDs, 1));
  vortexRibbonGeometry.setIndex(new THREE.BufferAttribute(vortexRibbonIndices, 1));
  vortexRibbonGeometry.setDrawRange(0, vortexRibbonIndices.length);

  const vortexParticleCount = VORTEX_PARTICLES_PER_TIP * 2;
  const vortexParticleData = new Float32Array(vortexParticleCount * 4);
  const vortexParticleGeometry = new THREE.BufferGeometry();
  for (let i = 0; i < VORTEX_PARTICLES_PER_TIP; i++) {
    const seed = random();
    const rand = random();
    for (let tipIndex = 0; tipIndex < 2; tipIndex++) {
      const j = (i * 2 + tipIndex) * 4;
      vortexParticleData[j] = seed;
      vortexParticleData[j + 1] = tipIndex === 0 ? -1 : 1;
      vortexParticleData[j + 2] = rand;
      vortexParticleData[j + 3] = 2.2;
    }
  }
  zeroPosition(vortexParticleGeometry, vortexParticleCount);
  vortexParticleGeometry.setAttribute(
    'aVortexParticle',
    new THREE.BufferAttribute(vortexParticleData, 4)
  );
  vortexParticleGeometry.setDrawRange(0, vortexParticleCount);

  const exhaustCount = JET_STREAKS * 2 * 2;
  const exhaustData = new Float32Array(exhaustCount * 4);
  const exhaustInfo = new Float32Array(exhaustCount * 4);
  const exhaustGeometry = new THREE.BufferGeometry();
  let ej = 0;
  for (let i = 0; i < JET_STREAKS; i++) {
    const phase = random();
    const angle = random() * TAU;
    const length = 1.0 + random() * 1.8;
    for (let tipIndex = 0; tipIndex < 2; tipIndex++) {
      const tip = tipIndex === 0 ? -1 : 1;
      for (let end = 0; end < 2; end++) {
        const j = ej * 4;
        exhaustData[j] = tip;
        exhaustData[j + 1] = 0;
        exhaustData[j + 2] = phase;
        exhaustData[j + 3] = end;
        exhaustInfo[j] = angle;
        exhaustInfo[j + 1] = length;
        exhaustInfo[j + 2] = 0;
        exhaustInfo[j + 3] = 0;
        ej++;
      }
    }
  }
  zeroPosition(exhaustGeometry, exhaustCount);
  exhaustGeometry.setAttribute('aJet', new THREE.BufferAttribute(exhaustData, 4));
  exhaustGeometry.setAttribute('aJetInfo', new THREE.BufferAttribute(exhaustInfo, 4));
  exhaustGeometry.setDrawRange(0, exhaustCount);

  const intakeCount = INTAKE_LINES * 2 * INTAKE_SEGMENTS * 2;
  const intakeData = new Float32Array(intakeCount * 4);
  const intakeGeometry = new THREE.BufferGeometry();
  let ij = 0;
  for (let i = 0; i < INTAKE_LINES; i++) {
    const angle = i * TAU / INTAKE_LINES + (random() - 0.5) * 0.2;
    for (let tipIndex = 0; tipIndex < 2; tipIndex++) {
      const tip = tipIndex === 0 ? -1 : 1;
      for (let j = 0; j < INTAKE_SEGMENTS; j++) {
        for (let end = 0; end < 2; end++) {
          const k = ij * 4;
          intakeData[k] = tip;
          intakeData[k + 1] = (j + end) / INTAKE_SEGMENTS;
          intakeData[k + 2] = angle;
          intakeData[k + 3] = 0;
          ij++;
        }
      }
    }
  }
  zeroPosition(intakeGeometry, intakeCount);
  intakeGeometry.setAttribute('aIntake', new THREE.BufferAttribute(intakeData, 4));
  intakeGeometry.setDrawRange(0, intakeCount);

  const lineMesh = new THREE.Mesh(
    lineGeometry,
    makeMaterial(lineVertexShader, lineFragmentShader, makeUniforms())
  );
  lineMesh.frustumCulled = false;
  lineMesh.renderOrder = 2;
  lineMesh.name = 'Streamline ribbons';
  group.add(lineMesh);

  const particlePoints = new THREE.Points(
    particleGeometry,
    makeMaterial(particleVertexShader, particleFragmentShader, makeUniforms(), THREE.FrontSide)
  );
  particlePoints.frustumCulled = false;
  particlePoints.renderOrder = 3;
  particlePoints.name = 'Flow particles';
  group.add(particlePoints);

  const eddyPoints = new THREE.Points(
    eddyGeometry,
    makeMaterial(eddyVertexShader, eddyFragmentShader, makeUniforms(), THREE.FrontSide)
  );
  eddyPoints.frustumCulled = false;
  eddyPoints.renderOrder = 5;
  eddyPoints.name = 'Separated eddies';
  group.add(eddyPoints);

  const vortexGroup = new THREE.Group();
  vortexGroup.name = 'Wingtip vortices';
  group.add(vortexGroup);

  const vortexRibbons = new THREE.Mesh(
    vortexRibbonGeometry,
    makeMaterial(
      vortexRibbonVertexShader,
      vortexRibbonFragmentShader,
      makeUniforms({ uPx: vortexPx })
    )
  );
  vortexRibbons.frustumCulled = false;
  vortexRibbons.renderOrder = 2;
  vortexGroup.add(vortexRibbons);

  const vortexParticles = new THREE.Points(
    vortexParticleGeometry,
    makeMaterial(
      vortexParticleVertexShader,
      vortexParticleFragmentShader,
      makeUniforms(),
      THREE.FrontSide
    )
  );
  vortexParticles.frustumCulled = false;
  vortexParticles.renderOrder = 3;
  vortexGroup.add(vortexParticles);

  const exhaust = new THREE.LineSegments(
    exhaustGeometry,
    makeMaterial(exhaustVertexShader, exhaustFragmentShader, makeUniforms(), THREE.FrontSide)
  );
  exhaust.frustumCulled = false;
  exhaust.renderOrder = 4;
  exhaust.name = 'Engine exhaust streaks';
  group.add(exhaust);

  const intake = new THREE.LineSegments(
    intakeGeometry,
    makeMaterial(intakeVertexShader, intakeFragmentShader, makeUniforms(), THREE.FrontSide)
  );
  intake.frustumCulled = false;
  intake.renderOrder = 4;
  intake.name = 'Intake streamlines';
  group.add(intake);

  group.visible = false;

  let quality = 1;
  let showFade = 0;
  let travel = 0;
  let flowRef = null;
  let lastVersion = -1;
  let lastW = 0;
  let lastH = 0;
  let lastDpr = 0;
  let lastScale = 1;

  function setView(w, h, ratio, scale) {
    const s = scale === undefined ? 1 : scale;
    if (w === lastW && h === lastH && ratio === lastDpr && s === lastScale) return;
    resolution.set(w * ratio, h * ratio);
    common.uDpr.value = ratio * s;
    common.uPx.value = 1.5 * ratio;
    vortexPx.value = 1.4 * ratio;
    lastW = w;
    lastH = h;
    lastDpr = ratio;
    lastScale = s;
  }

  function update(S) {
    const flow = S.flow;
    const target = S.show && S.show.airflow ? 1 : 0;
    const step = Math.max(0, S.rdt) / 0.35;
    if (target > showFade) showFade = Math.min(1, showFade + step);
    else showFade = Math.max(target, showFade - step);

    const speedFade = smoothstep(0, 15, S.V);
    const opacity = showFade * speedFade;
    travel += S.dt * (0.15 * S.V);

    common.uTravel.value = travel;
    common.uTime.value = S.time;
    common.uAoA.value = S.alpha;
    common.uCL.value = S.CL;
    common.uSep.value = flow ? flow.separated : 0;
    common.uXs.value = flow ? flow.xs : 1;
    common.uF.value = flow ? (flow.f === undefined ? S.sep : flow.f) : S.sep;
    common.uDown.value = 1.8 * 2 * S.CL / (Math.PI * 9.5);
    common.uVortex.value = 0.55 * S.CL;
    common.uN1.value = S.n1;
    common.uOpacity.value = opacity;

    if (flow && (flow !== flowRef || flow.version !== lastVersion)) {
      flowData.set(flow.lines);
      for (let i = 0; i < SURF_SIZE; i++) {
        const X = SURF_MAX_X * i / (SURF_SIZE - 1);
        let yu;
        let yl;
        let shear;
        if (X <= 1) {
          yu = sampleXS(flow.yu, X);
          yl = sampleXS(flow.yl, X);
          shear = flow.shear(X);
        } else {
          yu = flow.shear(X);
          yl = flow.wakeLow(X);
          shear = yu;
        }
        const j = i * 4;
        surfData[j] = yu;
        surfData[j + 1] = yl;
        surfData[j + 2] = shear;
        surfData[j + 3] = 0;
      }
      flowTex.needsUpdate = true;
      surfTex.needsUpdate = true;
      flowRef = flow;
      lastVersion = flow.version;
    }

    group.visible = opacity > 0.0005;
    const active = group.visible;
    eddyPoints.visible = active && !!flow && flow.separated > 0.008;
    const vortices = active && !S.onGround && S.V >= 45 && S.CL > 0.02;
    vortexGroup.visible = vortices;
    exhaust.visible = active && S.n1 > 0.2;
    intake.visible = active;
  }

  function setQuality(level) {
    quality = (level === 0 || level === 'low') ? 0 : 1;
    lineGeometry.setDrawRange(0, quality ? lineIndexCount : lowLineIndexCount);
    particleGeometry.setDrawRange(0, quality ? PARTICLE_COUNT : LOW_PARTICLE_COUNT);
    eddyGeometry.setDrawRange(0, quality ? EDDY_COUNT : LOW_EDDY_COUNT);
    vortexRibbonGeometry.setDrawRange(
      0,
      quality ? vortexRibbonIndices.length : lowVortexRibbonIndices
    );
    vortexParticleGeometry.setDrawRange(0, quality ? vortexParticleCount : 260);
    exhaustGeometry.setDrawRange(0, quality ? exhaustCount : 28);
    intakeGeometry.setDrawRange(0, quality ? intakeCount : 144);
  }

  const tagStation = {};
  const tags = [
    {
      id: 'downwash',
      frame: 'body',
      cls: '',
      text: () => 'Downwash',
      pos: (S, out) => {
        station(-8.5, tagStation);
        const b = 11;
        const u = 1.8 * 2 * S.CL / (Math.PI * 9.5);
        out.set(
          tagStation.le - tagStation.chord - b,
          tagStation.y - u * b * b / (b + 4),
          -8.5
        );
        return out;
      },
      visible: (S) => !!(S.show && S.show.airflow) && S.CL > 0.3 && S.V > 40
    },
    {
      id: 'vortex',
      frame: 'body',
      cls: '',
      text: () => 'Wingtip vortex',
      pos: (S, out) => {
        const d = 9;
        const u = 1.8 * 2 * S.CL / (Math.PI * 9.5);
        const inward = smoothstep(0, 12, d);
        out.set(
          -4.6 - d,
          0.19 + d * Math.tan(S.alpha) - 0.55 * u * d * d / (d + 4),
          -(16.9 - 0.9 * inward)
        );
        return out;
      },
      visible: (S) => !!(S.show && S.show.airflow) && S.CL > 0.4 && S.V > 45
    },
    {
      id: 'separated',
      frame: 'body',
      cls: 'red',
      text: () => 'Separated flow',
      pos: (S, out) => {
        station(-7, tagStation);
        const flow = S.flow;
        const X = 0.8;
        const upper = sampleXS(flow.yu, X);
        const shear = flow.shear(X);
        const gap = Math.max(0, shear - upper);
        out.set(
          tagStation.le - X * tagStation.chord,
          tagStation.y + (upper + gap * 0.55 + 0.14) * tagStation.chord,
          -7
        );
        return out;
      },
      visible: (S) => !!(S.show && S.show.airflow) && S.flow.separated > 0.5
    }
  ];

  setQuality(1);
  return { group, update, setQuality, setView, tags };
}
