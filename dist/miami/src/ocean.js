import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRACK, SEA_Y } from './track.js';
import { UNI } from './materials.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// module temporaries (never allocate inside update)
// ---------------------------------------------------------------------------
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _col = new THREE.Color();

// ---------------------------------------------------------------------------
// shaders
// ---------------------------------------------------------------------------
const OCEAN_VERT = /* glsl */ `
uniform float uTime;
attribute float coast;
varying vec3 vWorldPos;
varying float vCoast;
varying float vWaveH;

void main() {
  vec3 pos = position;
  vec2 xz = pos.xz;
  float off = max(coast, 0.0);
  float shoreFade = mix(0.25, 1.0, smoothstep(0.0, 40.0, off));

  float h = 0.0;
  vec2 horiz = vec2(0.0);

  { // wave 1 - long swell
    vec2 d = normalize(vec2(0.8, 0.6));
    float A = 0.16; float L = 38.0; float k = 6.2831853 / L;
    float w = sqrt(9.8 * k);
    float f = k * dot(d, xz) + w * uTime;
    h += A * sin(f);
    horiz += d * A * 0.6 * cos(f);
  }
  { // wave 2
    vec2 d = normalize(vec2(-0.5, 0.86));
    float A = 0.11; float L = 21.0; float k = 6.2831853 / L;
    float w = sqrt(9.8 * k);
    float f = k * dot(d, xz) + w * uTime * 1.1;
    h += A * sin(f);
    horiz += d * A * 0.6 * cos(f);
  }
  { // wave 3
    vec2 d = normalize(vec2(0.2, -0.98));
    float A = 0.08; float L = 12.0; float k = 6.2831853 / L;
    float w = sqrt(9.8 * k);
    float f = k * dot(d, xz) + w * uTime * 1.2;
    h += A * sin(f);
    horiz += d * A * 0.5 * cos(f);
  }
  { // wave 4 - chop
    vec2 d = normalize(vec2(-0.9, -0.4));
    float A = 0.05; float L = 7.0; float k = 6.2831853 / L;
    float w = sqrt(9.8 * k);
    float f = k * dot(d, xz) + w * uTime * 1.3;
    h += A * sin(f);
    horiz += d * A * 0.5 * cos(f);
  }

  pos.y += h * shoreFade;
  pos.xz += horiz * shoreFade;

  // lapping rise over the wet sand
  float lapMask = 1.0 - smoothstep(0.0, 6.0, abs(coast));
  float lap = 0.12 * sin(uTime * 1.2 + coast * 0.9 + xz.x * 0.05 + xz.y * 0.03) * lapMask;
  pos.y += lap;

  vWaveH = h * shoreFade;
  vCoast = coast;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const OCEAN_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSun;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform sampler2D uWaterNormal;
varying vec3 vWorldPos;
varying float vCoast;
varying float vWaveH;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
vec3 skyColor(vec3 dir) {
  float t = clamp(dir.y, 0.0, 1.0);
  vec3 horizon = vec3(0.62, 0.76, 0.86);
  vec3 zenith = vec3(0.12, 0.30, 0.66);
  vec3 c = mix(horizon, zenith, pow(t, 0.55));
  float sd = max(dot(dir, uSun), 0.0);
  c += vec3(1.0, 0.85, 0.6) * pow(sd, 8.0) * 0.5;
  c += vec3(1.0, 0.9, 0.7) * pow(sd, 300.0) * 3.0;
  return c;
}
void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  float dist = length(cameraPosition - vWorldPos);
  float detailFade = 1.0 - smoothstep(80.0, 700.0, dist);

  // scrolling normal maps: two scales + one long wave
  vec2 uv1 = vWorldPos.xz * 0.045 + vec2(uTime * 0.018, uTime * 0.012);
  vec2 uv2 = vWorldPos.xz * 0.16 - vec2(uTime * 0.03, uTime * 0.02);
  vec2 uv3 = vWorldPos.xz * 0.008 + vec2(uTime * 0.004, uTime * 0.003);
  vec3 t1 = texture2D(uWaterNormal, uv1).xyz * 2.0 - 1.0;
  vec3 t2 = texture2D(uWaterNormal, uv2).xyz * 2.0 - 1.0;
  vec3 t3 = texture2D(uWaterNormal, uv3).xyz * 2.0 - 1.0;
  vec2 slope = (t1.xy * 0.55 + t2.xy * 0.45) * detailFade + t3.xy * 0.7;
  vec3 N = normalize(vec3(slope.x, 1.0, slope.y));
  vec3 Nh = normalize(vec3(t2.xy * 1.6, 1.0));

  // Schlick fresnel
  float NdV = max(dot(N, V), 0.0);
  float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);

  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 refl = skyColor(R);

  // refraction colour by depth
  float depth = max(vCoast, 0.0);
  vec3 shallow = vec3(0.33, 0.78, 0.74);
  vec3 mid = vec3(0.05, 0.52, 0.58);
  vec3 deep = vec3(0.012, 0.15, 0.34);
  vec3 refr = mix(shallow, mid, clamp(depth / 25.0, 0.0, 1.0));
  refr = mix(refr, deep, clamp((depth - 25.0) / 115.0, 0.0, 1.0));
  float crest = smoothstep(0.02, 0.16, vWaveH);
  float away = pow(max(dot(V, -uSun), 0.0), 2.0);
  refr += vec3(0.03, 0.14, 0.12) * crest * away;

  vec3 col = mix(refr, refl, F);

  // sharp sun glitter (HDR, blooms)
  vec3 H = normalize(uSun + V);
  float spec = pow(max(dot(N, H), 0.0), 700.0);
  col += vec3(1.0, 0.95, 0.82) * spec * 14.0;
  float sunGlow = pow(max(dot(R, uSun), 0.0), 60.0);
  col += vec3(1.0, 0.8, 0.5) * sunGlow * 0.7;

  // twinkling sparkles in 0.5 m cells
  vec2 cell = floor(vWorldPos.xz / 0.5);
  float h = hash21(cell);
  float tw = 0.5 + 0.5 * sin(uTime * 3.0 + h * 6.2831);
  float align = pow(max(dot(Nh, H), 0.0), 120.0);
  float sparkle = step(0.982, h) * tw * align * 10.0;
  col += vec3(1.0, 0.98, 0.9) * sparkle;

  // foam: breaking wave lines rolling shoreward
  float cd = max(vCoast, 0.0);
  float foam = 0.0;
  float n = vnoise(vWorldPos.xz * 0.06 + uTime * 0.02);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float phase = cd * 0.45 + uTime * 0.9 + fi * 2.3 + n * 1.8;
    float line = sin(phase);
    float band = smoothstep(0.55, 1.0, line);
    float mask = 1.0 - smoothstep(0.0, 45.0, cd);
    foam += band * mask * (0.55 - fi * 0.13);
  }
  float fn = texture2D(uWaterNormal, vWorldPos.xz * 0.09 + uTime * 0.01).r;
  foam *= smoothstep(0.25, 0.75, fn);
  foam *= 1.0 + (1.0 - smoothstep(0.0, 12.0, cd)) * 0.8;
  // lapping foam edge at the waterline
  float lap = sin(uTime * 1.1 + vWorldPos.x * 0.04 + vWorldPos.z * 0.04);
  float lapEdge = 1.0 - smoothstep(0.0, 2.5, abs(cd - 1.2 - lap * 1.2));
  foam += lapEdge * 0.7 * (1.0 - smoothstep(0.0, 8.0, cd));
  // sparse whitecaps offshore
  float cap = smoothstep(0.8, 1.0, sin(cd * 0.08 + uTime * 0.4 + n * 4.0)) * smoothstep(40.0, 120.0, cd) * 0.25;
  foam += cap;
  foam = clamp(foam, 0.0, 1.0);
  col = mix(col, vec3(0.92, 0.96, 1.0), foam);

  // shallow water fades to transparent at the very edge
  float alpha = smoothstep(-2.5, 1.5, vCoast);
  alpha = max(alpha, foam * 0.95);

  // exp2 fog matching the scene
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

  gl_FragColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// axis generators (fine near the waterline, coarse toward the horizon)
// ---------------------------------------------------------------------------
function axisShore(min, max, center, fine, coarse, width) {
  const left = [];
  let x = center;
  let guard = 0;
  while (x > min && guard++ < 20000) {
    left.push(x);
    const d = center - x;
    const t = clamp(d / width, 0, 1);
    const step = lerp(fine, coarse, t * t * (3 - 2 * t));
    x -= step;
  }
  left.push(min);
  const right = [];
  x = center;
  guard = 0;
  while (x < max && guard++ < 20000) {
    right.push(x);
    const d = x - center;
    const t = clamp(d / width, 0, 1);
    const step = lerp(fine, coarse, t * t * (3 - 2 * t));
    x += step;
  }
  right.push(max);
  const out = left.reverse().concat(right.slice(1));
  const res = [];
  for (let i = 0; i < out.length; i++) {
    if (i === 0 || out[i] - out[i - 1] > 1e-3) res.push(out[i]);
  }
  return res;
}

function axisBand(min, max, a, b, fine, coarse) {
  const out = [];
  let x = min;
  let guard = 0;
  while (x < max && guard++ < 40000) {
    out.push(x);
    let step;
    if (x < a) step = coarse;
    else if (x <= b) step = fine;
    else step = coarse;
    x += step;
  }
  out.push(max);
  return out;
}

// ---------------------------------------------------------------------------
// terrain (beach / shore)
// ---------------------------------------------------------------------------
function makeSandMaterial(ctx) {
  const base = ctx.mats.sand;
  const mat = base.clone();
  mat.vertexColors = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = function (shader, renderer) {
    if (prev) prev.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float wet;\nvarying float vWet;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWet = wet;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWet;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.10, vWet);');
  };
  mat.customProgramCacheKey = function () { return 'ocean-sand-wet-v1'; };
  return mat;
}

function buildTerrainGrid(xs, zs) {
  const nx = xs.length;
  const nz = zs.length;
  const count = nx * nz;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const col = new Float32Array(count * 3);
  const wet = new Float32Array(count);
  const coastV = new Float32Array(count);
  const dV = new Float32Array(count);
  const dry = new THREE.Color(0xf3e2c0);

  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      const x = xs[i];
      const z = zs[j];
      const y = TRACK.groundY(x, z);
      const c = TRACK.coast(x, z);
      const p = TRACK.project(x, z);
      pos[idx * 3] = x;
      pos[idx * 3 + 1] = y;
      pos[idx * 3 + 2] = z;
      nor[idx * 3 + 1] = 1;
      uv[idx * 2] = x;
      uv[idx * 2 + 1] = z;
      const w = clamp(1 - Math.abs(c) / 5, 0, 1);
      wet[idx] = w;
      coastV[idx] = c;
      dV[idx] = p.d;
      const tint = lerp(1, 0.62, w);
      col[idx * 3] = dry.r * tint;
      col[idx * 3 + 1] = dry.g * tint;
      col[idx * 3 + 2] = dry.b * tint;
    }
  }

  const indices = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      if (emit(a, c, b)) indices.push(a, c, b);
      if (emit(b, c, d)) indices.push(b, c, d);
    }
  }
  function emit(a, b, c) {
    if (coastV[a] < -35 && coastV[b] < -35 && coastV[c] < -35) return false;
    if (Math.abs(dV[a]) < 15 || Math.abs(dV[b]) < 15 || Math.abs(dV[c]) < 15) return false;
    return true;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('wet', new THREE.BufferAttribute(wet, 1));
  g.setIndex(indices);
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------------------
// ocean surface
// ---------------------------------------------------------------------------
function buildOceanGrid(xs, zs) {
  const nx = xs.length;
  const nz = zs.length;
  const count = nx * nz;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const coast = new Float32Array(count);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      const x = xs[i];
      const z = zs[j];
      pos[idx * 3] = x;
      pos[idx * 3 + 1] = SEA_Y;
      pos[idx * 3 + 2] = z;
      nor[idx * 3 + 1] = 1;
      uv[idx * 2] = x * 0.01;
      uv[idx * 2 + 1] = z * 0.01;
      coast[idx] = clamp(-TRACK.coast(x, z), -5, 200);
    }
  }
  const indices = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  return { pos, nor, uv, coast, indices, count };
}

function mergeOceanGrids(grids) {
  let totalCount = 0;
  let totalIdx = 0;
  for (const g of grids) {
    totalCount += g.count;
    totalIdx += g.indices.length;
  }
  const pos = new Float32Array(totalCount * 3);
  const nor = new Float32Array(totalCount * 3);
  const uv = new Float32Array(totalCount * 2);
  const coast = new Float32Array(totalCount);
  const indices = new Uint32Array(totalIdx);
  let vo = 0;
  let io = 0;
  for (const g of grids) {
    pos.set(g.pos, vo * 3);
    nor.set(g.nor, vo * 3);
    uv.set(g.uv, vo * 2);
    coast.set(g.coast, vo);
    for (let i = 0; i < g.indices.length; i++) indices[io + i] = g.indices[i] + vo;
    io += g.indices.length;
    vo += g.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('coast', new THREE.BufferAttribute(coast, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------------------
// boats
// ---------------------------------------------------------------------------
function colorize(geo, hex) {
  let g = geo;
  if (g.index) g = g.toNonIndexed();
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  _col.set(hex);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = _col.r;
    arr[i * 3 + 1] = _col.g;
    arr[i * 3 + 2] = _col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
  return g;
}

function part(list, geo, hex, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  _v.set(x, y, z);
  _s.set(sx, sy, sz);
  _m.compose(_v, _q, _s);
  geo.applyMatrix4(_m);
  list.push(colorize(geo, hex));
}

function hullGeometry(beam, depth, length, taper) {
  const g = new THREE.BoxGeometry(beam, depth, length, 1, 1, 6);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const t = z / length + 0.5;
    const s = 1.0 - taper * Math.pow(t, 2.0);
    pos.setX(i, pos.getX(i) * s);
    pos.setY(i, pos.getY(i) + 0.12 * Math.pow(t, 2.0));
  }
  g.computeVertexNormals();
  return g;
}

function makeSail(H, L, bulge, segU = 8, segV = 6) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const y = u * H;
    const width = (1 - u) * L + 0.0001;
    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      const z = -v * width;
      const x = bulge * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      positions.push(x, y, z);
      uvs.push(v, u);
    }
  }
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * (segV + 1) + j;
      const b = a + 1;
      const c = a + (segV + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function mergeParts(parts) {
  const g = mergeGeometries(parts, false);
  g.computeBoundingSphere();
  return g;
}

function buildSailboat() {
  const parts = [];
  const white = 0xf2f2ee;
  const deck = 0xe6e6df;
  const dark = 0x141c24;
  const metal = 0xc8ccd2;
  const sailC = 0xf6f3e8;
  part(parts, hullGeometry(3.0, 1.1, 10.5, 0.5), white, 0, 0.25, 0);
  part(parts, new THREE.BoxGeometry(2.6, 0.12, 9.0), deck, 0, 0.82, -0.2);
  part(parts, new THREE.BoxGeometry(2.0, 0.8, 3.2), white, 0, 1.25, -0.6);
  part(parts, new THREE.BoxGeometry(2.04, 0.3, 2.8), dark, 0, 1.35, -0.6);
  part(parts, new THREE.CylinderGeometry(0.07, 0.1, 12, 6), metal, 0, 6.8, 0.6);
  part(parts, new THREE.CylinderGeometry(0.05, 0.05, 4.0, 5), metal, 0, 1.6, -1.4, Math.PI / 2, 0, 0);
  part(parts, makeSail(10.5, 4.2, 0.5), sailC, 0, 1.6, 0.6);
  part(parts, makeSail(8.5, -3.5, -0.4), sailC, 0, 1.8, 0.6);
  part(parts, new THREE.BoxGeometry(0.05, 0.05, 2.0), metal, 1.3, 0.95, 4.0);
  part(parts, new THREE.BoxGeometry(0.05, 0.05, 2.0), metal, -1.3, 0.95, 4.0);
  return mergeParts(parts);
}

function buildYacht() {
  const parts = [];
  const white = 0xf4f4f0;
  const deck = 0xe8e8e2;
  const dark = 0x101820;
  const metal = 0xc8ccd2;
  const glass = 0x1a2a38;
  part(parts, hullGeometry(4.6, 1.6, 16, 0.35), white, 0, 0.5, 0);
  part(parts, new THREE.BoxGeometry(4.2, 0.15, 14), deck, 0, 1.35, -0.5);
  part(parts, new THREE.BoxGeometry(3.8, 1.4, 8.5), white, 0, 2.1, -1.0);
  part(parts, new THREE.BoxGeometry(3.84, 0.5, 7.5), glass, 0, 2.3, -1.0);
  part(parts, new THREE.BoxGeometry(3.2, 1.2, 5.5), white, 0, 3.4, -1.5);
  part(parts, new THREE.BoxGeometry(3.24, 0.5, 4.8), glass, 0, 3.6, -1.5);
  part(parts, new THREE.BoxGeometry(2.6, 0.7, 3.2), white, 0, 4.4, -2.0);
  part(parts, new THREE.BoxGeometry(2.64, 0.3, 2.6), glass, 0, 4.5, -2.0);
  part(parts, new THREE.CylinderGeometry(0.3, 0.35, 1.2, 8), dark, 0, 4.0, 1.5);
  part(parts, new THREE.BoxGeometry(0.1, 1.0, 0.1), metal, 1.2, 4.9, -2.0);
  part(parts, new THREE.BoxGeometry(0.1, 1.0, 0.1), metal, -1.2, 4.9, -2.0);
  part(parts, new THREE.BoxGeometry(2.5, 0.1, 0.1), metal, 0, 5.4, -2.0);
  part(parts, new THREE.BoxGeometry(0.06, 0.06, 3.0), metal, 2.0, 1.5, 5.5);
  part(parts, new THREE.BoxGeometry(0.06, 0.06, 3.0), metal, -2.0, 1.5, 5.5);
  return mergeParts(parts);
}

function buildCruise() {
  const parts = [];
  const white = 0xf0f0ea;
  const dark = 0x1a2634;
  const red = 0xb03030;
  const glass = 0x16222e;
  part(parts, new THREE.BoxGeometry(22, 8, 160), white, 0, 4, 0);
  part(parts, new THREE.BoxGeometry(22, 3, 160), dark, 0, -0.5, 0);
  const decks = [
    [20, 3, 120, 9.5],
    [18, 3, 100, 12.5],
    [16, 3, 80, 15.5],
    [14, 2.5, 60, 18.0],
  ];
  for (let i = 0; i < decks.length; i++) {
    const w = decks[i][0];
    const h = decks[i][1];
    const d = decks[i][2];
    const y = decks[i][3];
    part(parts, new THREE.BoxGeometry(w, h, d), white, 0, y, 0);
    part(parts, new THREE.BoxGeometry(w + 0.1, 0.7, d - 2), glass, 0, y, 0);
  }
  part(parts, new THREE.BoxGeometry(6, 8, 10), red, 0, 21, -20);
  part(parts, new THREE.BoxGeometry(6.2, 1.5, 10.2), dark, 0, 25, -20);
  part(parts, new THREE.CylinderGeometry(0.3, 0.4, 10, 6), white, 0, 24, 20);
  return mergeParts(parts);
}

function buildJetski() {
  const parts = [];
  const red = 0xd0342c;
  const white = 0xf2f2f0;
  const dark = 0x141a20;
  const skin = 0xd8a070;
  part(parts, hullGeometry(1.2, 0.6, 2.6, 0.6), red, 0, 0.2, 0);
  part(parts, new THREE.BoxGeometry(0.9, 0.15, 1.6), white, 0, 0.5, 0.2);
  part(parts, new THREE.BoxGeometry(0.5, 0.3, 1.0), dark, 0, 0.62, -0.3);
  part(parts, new THREE.CylinderGeometry(0.03, 0.03, 0.6, 5), dark, 0, 0.85, 0.5, 0, 0, Math.PI / 2);
  part(parts, new THREE.BoxGeometry(0.4, 0.6, 0.3), dark, 0, 0.95, 0.0);
  part(parts, new THREE.SphereGeometry(0.14, 8, 6), skin, 0, 1.35, 0.0);
  return mergeParts(parts);
}

function makeWake(ctx) {
  const g = new THREE.PlaneGeometry(3.5, 45, 1, 8);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, -22.5);
  const tex = ctx.tex.smoke.clone();
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 10);
  tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    color: 0xffffff,
    side: THREE.DoubleSide,
  });
  const m = new THREE.Mesh(g, mat);
  m.position.y = 0.2;
  m.renderOrder = 2;
  m.frustumCulled = false;
  return m;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
export function buildOcean(ctx) {
  const scene = ctx.scene;
  const rng = ctx.rng;

  // ---- beach / shore terrain -------------------------------------------------
  const sandMat = makeSandMaterial(ctx);

  const westXs = axisShore(-140, -10, -58, 2.5, 12, 40);
  const westZs = axisBand(-900, 640, -400, 600, 4, 15);
  const westGeo = buildTerrainGrid(westXs, westZs);
  const westMesh = new THREE.Mesh(westGeo, sandMat);
  westMesh.receiveShadow = true;
  westMesh.castShadow = false;
  scene.add(westMesh);

  const northXs = axisBand(-140, 700, -100, 400, 4, 15);
  const northZs = axisShore(500, 660, 585, 2.5, 12, 40);
  const northGeo = buildTerrainGrid(northXs, northZs);
  const northMesh = new THREE.Mesh(northGeo, sandMat);
  northMesh.receiveShadow = true;
  northMesh.castShadow = false;
  scene.add(northMesh);

  // ---- ocean surface ---------------------------------------------------------
  const fog = scene.fog;
  const uniforms = {
    uTime: UNI.uTime,
    uSun: { value: ctx.sun.clone().normalize() },
    uFogColor: { value: fog ? fog.color : new THREE.Color(0x9fc4e0) },
    uFogDensity: { value: fog && fog.isFogExp2 ? fog.density : 0.0008 },
    uWaterNormal: { value: ctx.tex.waterNormal },
  };
  const oceanMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: OCEAN_VERT,
    fragmentShader: OCEAN_FRAG,
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
    fog: false,
  });

  const oceanWestXs = axisShore(-3500, 20, -58, 3, 120, 250);
  const oceanWestZs = axisBand(-900, 3500, -500, 700, 5, 25);
  const oceanNorthXs = axisBand(-3500, 3500, -200, 800, 6, 30);
  const oceanNorthZs = axisShore(500, 3500, 585, 3, 120, 250);
  const oceanGeo = mergeOceanGrids([
    buildOceanGrid(oceanWestXs, oceanWestZs),
    buildOceanGrid(oceanNorthXs, oceanNorthZs),
  ]);
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.frustumCulled = false;
  oceanMesh.renderOrder = 1;
  scene.add(oceanMesh);

  // ---- boats -----------------------------------------------------------------
  const boatMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.5,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const boats = [];
  const wakes = [];

  function addBoat(kind, x, z, heading, scale) {
    let geo;
    if (kind === 'sail') geo = buildSailboat();
    else if (kind === 'yacht') geo = buildYacht();
    else if (kind === 'cruise') geo = buildCruise();
    else geo = buildJetski();
    const mesh = new THREE.Mesh(geo, boatMat);
    mesh.position.set(x, SEA_Y, z);
    mesh.rotation.y = heading;
    mesh.scale.setScalar(scale);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    scene.add(mesh);
    const b = {
      mesh,
      kind,
      phase: rng.range(0, Math.PI * 2),
      baseX: x,
      baseZ: z,
      speed: 0,
    };
    if (kind === 'jetski') {
      b.speed = (heading === 0 ? 1 : -1) * rng.range(7, 10);
      const wake = makeWake(ctx);
      mesh.add(wake);
      wakes.push(wake.material.map);
    }
    boats.push(b);
    return b;
  }

  for (let i = 0; i < 6; i++) {
    let x = -58 - rng.range(150, 600);
    const z = rng.range(-800, 600);
    if (TRACK.coast(x, z) > -100) x -= 150;
    const heading = rng.range(-0.6, 0.6) + (rng.chance(0.5) ? 0 : Math.PI);
    addBoat('sail', x, z, heading, rng.range(0.9, 1.15));
  }
  for (let i = 0; i < 3; i++) {
    let x = -58 - rng.range(120, 350);
    const z = rng.range(-700, 500);
    if (TRACK.coast(x, z) > -80) x -= 120;
    const heading = rng.range(-0.5, 0.5) + (rng.chance(0.5) ? 0 : Math.PI);
    addBoat('yacht', x, z, heading, rng.range(0.9, 1.1));
  }
  addBoat('cruise', -1600, 1500, Math.PI * 0.5, 1.0);
  addBoat('jetski', -98, -200, 0, 1.0);
  addBoat('jetski', -98, 200, Math.PI, 1.0);

  // ---- update ----------------------------------------------------------------
  const boatDist2 = new Float32Array(16);
  const nearest4 = new Int32Array(4);
  const usedFlag = new Uint8Array(16);

  function update(dt, time, focus) {
    const N = boats.length;
    // distances for nearest-4 bobbing
    for (let i = 0; i < N; i++) {
      const b = boats[i];
      const dx = b.mesh.position.x - focus.x;
      const dz = b.mesh.position.z - focus.z;
      boatDist2[i] = dx * dx + dz * dz;
    }
    for (let k = 0; k < 4; k++) {
      let best = -1;
      let bd = Infinity;
      for (let i = 0; i < N; i++) {
        if (usedFlag[i]) continue;
        if (boatDist2[i] < bd) {
          bd = boatDist2[i];
          best = i;
        }
      }
      nearest4[k] = best;
      if (best >= 0) usedFlag[best] = 1;
    }
    for (let k = 0; k < 4; k++) {
      const i = nearest4[k];
      if (i < 0) continue;
      const b = boats[i];
      if (b.kind === 'jetski') continue;
      const bob = Math.sin(time * 0.7 + b.phase) * 0.12;
      b.mesh.position.y = SEA_Y + bob;
      b.mesh.rotation.x = Math.sin(time * 0.5 + b.phase) * 0.02;
      b.mesh.rotation.z = Math.cos(time * 0.6 + b.phase) * 0.03;
    }
    for (let i = 0; i < N; i++) usedFlag[i] = 0;

    // jet-skis always run
    for (let i = 0; i < N; i++) {
      const b = boats[i];
      if (b.kind !== 'jetski') continue;
      b.baseZ += b.speed * dt;
      if (b.baseZ > 700) b.baseZ = -900;
      if (b.baseZ < -900) b.baseZ = 700;
      b.mesh.position.z = b.baseZ;
      b.mesh.position.y = SEA_Y + Math.sin(time * 1.5 + b.phase) * 0.08;
      b.mesh.rotation.z = Math.sin(time * 1.2 + b.phase) * 0.05;
    }

    // flow the wake texture
    for (let i = 0; i < wakes.length; i++) {
      wakes[i].offset.y -= dt * 1.5;
    }
  }

  return { update };
}
