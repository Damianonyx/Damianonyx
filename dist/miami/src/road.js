import * as THREE from 'three';
import { TRACK } from './track.js';
import { clamp } from './util.js';
import { box, plane, ribbon } from './geo.js';

/* =========================================================================
   MIAMI VELOCITY — road.js
   Asphalt ribbon with SDF painted markings, kerbs, barriers, guard-rail,
   promenade / sea wall, city ground and grass parks.
   ========================================================================= */

// ---------------------------------------------------------------- helpers
function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// Sweep an open cross-section profile [[d,y],...] along the track.
// Produces position / uv / color / normal. Profile ordered left->right (increasing d)
// gives up-facing triangles.
function sweepOpen(track, s0, s1, stepM, profile, colorFn, uvScaleS = 1, uvScaleD = 1) {
  const nProf = profile.length;
  const nRows = Math.max(2, Math.ceil((s1 - s0) / stepM) + 1);
  const step = (s1 - s0) / (nRows - 1);
  const count = nRows * nProf;
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const col = new Float32Array(count * 3);
  const tmp = {};
  let p = 0;
  for (let i = 0; i < nRows; i++) {
    const s = s0 + i * step;
    const a = track.at(s, tmp);
    for (let j = 0; j < nProf; j++) {
      const d = profile[j][0], y = profile[j][1];
      pos[p * 3] = a.x + a.rx * d;
      pos[p * 3 + 1] = y;
      pos[p * 3 + 2] = a.z + a.rz * d;
      uv[p * 2] = d * uvScaleD;
      uv[p * 2 + 1] = s * uvScaleS;
      const c = colorFn(s, d, y);
      col[p * 3] = c[0]; col[p * 3 + 1] = c[1]; col[p * 3 + 2] = c[2];
      p++;
    }
  }
  const idx = new Uint32Array((nRows - 1) * (nProf - 1) * 6);
  let q = 0;
  for (let i = 0; i < nRows - 1; i++) {
    for (let j = 0; j < nProf - 1; j++) {
      const a = i * nProf + j;
      const b = a + 1;
      const c = a + nProf;
      const dd = c + 1;
      idx[q++] = a; idx[q++] = b; idx[q++] = c;
      idx[q++] = b; idx[q++] = dd; idx[q++] = c;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
}

// Jersey barrier cross-section extruded along Z (centred).
function makeJersey(length) {
  const shape = new THREE.Shape();
  const pts = [
    [-0.30, 0.00], [-0.30, 0.08], [-0.20, 0.22], [-0.10, 0.50], [-0.10, 0.82],
    [0.10, 0.82], [0.10, 0.50], [0.20, 0.22], [0.30, 0.08], [0.30, 0.00]
  ];
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: length, bevelEnabled: false, steps: 1, curveSegments: 1
  });
  geo.translate(0, 0, -length / 2);
  return geo;
}

// Closed asphalt ribbon with custom attributes trackS / trackD / lineD / cornerness.
function buildAsphaltGeometry(track) {
  const nAlong = Math.max(8, Math.round(track.length / 2));
  const step = track.length / nAlong;
  const nAcross = 11;
  const half = track.half;
  const rows = nAlong + 1;           // +1 so the s attribute is continuous (no seam jump)
  const cols = nAcross;
  const count = rows * cols;
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const aS = new Float32Array(count);
  const aD = new Float32Array(count);
  const aLine = new Float32Array(count);
  const aCorner = new Float32Array(count);
  const tmp = {};
  let p = 0;
  for (let i = 0; i < rows; i++) {
    const s = i * step;
    const a = track.at(s, tmp);
    const line = a.line;
    const k = a.k;
    const corner = clamp((Math.abs(k) - 1 / 600) / (1 / 150 - 1 / 600), 0, 1);
    for (let j = 0; j < cols; j++) {
      const d = -half + (2 * half) * j / (cols - 1);
      const x = a.x + a.rx * d;
      const z = a.z + a.rz * d;
      const y = 0.05 * (1 - (d / half) * (d / half)); // gentle crown 0..0.05
      pos[p * 3] = x; pos[p * 3 + 1] = y; pos[p * 3 + 2] = z;
      uv[p * 2] = d / 8; uv[p * 2 + 1] = s / 8;       // texture repeats every 8 m
      aS[p] = s; aD[p] = d; aLine[p] = d - line; aCorner[p] = corner;
      p++;
    }
  }
  const idx = new Uint32Array(nAlong * (cols - 1) * 6);
  let q = 0;
  for (let i = 0; i < nAlong; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const dd = c + 1;
      idx[q++] = a; idx[q++] = b; idx[q++] = c;
      idx[q++] = b; idx[q++] = dd; idx[q++] = c;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('trackS', new THREE.BufferAttribute(aS, 1));
  geo.setAttribute('trackD', new THREE.BufferAttribute(aD, 1));
  geo.setAttribute('lineD', new THREE.BufferAttribute(aLine, 1));
  geo.setAttribute('cornerness', new THREE.BufferAttribute(aCorner, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------- shaders
const VERT_DECL = `
attribute float trackS;
attribute float trackD;
attribute float lineD;
attribute float cornerness;
varying float vTrackS;
varying float vTrackD;
varying float vLineD;
varying float vCorner;
varying vec3 vRoadWorld;
`;
const VERT_ASSIGN = `
vTrackS = trackS;
vTrackD = trackD;
vLineD = lineD;
vCorner = cornerness;
vRoadWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

const FRAG_DECL = `
uniform sampler2D uNoise;
uniform vec3 uSunDir;
uniform float uDashPeriod;
uniform float uDashFrac;
uniform float uLength;
varying float vTrackS;
varying float vTrackD;
varying float vLineD;
varying float vCorner;
varying vec3 vRoadWorld;

float roadHash(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float roadLine(float d, float c, float hw, float fw){
  fw = clamp(fw, 1e-5, hw * 0.9);
  float a = abs(d - c);
  return 1.0 - smoothstep(hw - fw, hw + fw, a);
}
float roadSdArrow(vec2 p){
  float shaft = max(abs(p.x) - 0.09, max(-p.y, p.y - 1.5));
  float hw = 0.35 * (2.5 - p.y);
  float head = max(abs(p.x) - hw, max(1.5 - p.y, p.y - 2.5));
  return min(shaft, head);
}
`;

const FRAG_MAP = `
float rS = vTrackS;
float rD = vTrackD;
float fwD = fwidth(rD);
float fwS = fwidth(rS);
float mWhite = 0.0;
float mYellow = 0.0;
float mDark = 0.0;
float roadPaint = 0.0;
float roadRubber = 0.0;
float roadOil = 0.0;
float roadJoint = 0.0;

vec3 base = diffuseColor.rgb;

// large-scale tonal variation
float macro = texture2D(uNoise, vRoadWorld.xz * 0.006).r;
base *= mix(0.80, 1.14, macro);

// occasional oil stains
float oil = smoothstep(0.70, 0.88, texture2D(uNoise, vRoadWorld.xz * 0.017 + vec2(0.31, 0.77)).r);
base *= (1.0 - 0.40 * oil);
roadOil = oil;

// rubbered-in racing line: twin tyre tracks at +/-0.8 m from the line
float ld = abs(vLineD);
float rub = exp(-pow((ld - 0.8) / 0.32, 2.0));
rub *= (0.30 + 0.70 * vCorner);
base *= mix(1.0, 0.62, rub);
roadRubber = rub;

// expansion joints every 60 m
float js = mod(rS, 60.0);
float jd = min(js, 60.0 - js);
float joint = 1.0 - smoothstep(0.0, 0.055, jd);
base *= (1.0 - 0.45 * joint);
roadJoint = joint;

// manhole covers by hash
{
  vec2 mcell = floor(vec2(rS / 28.0, (rD + 8.5) / 5.0));
  float mh = roadHash(mcell);
  vec2 mcentre = (mcell + 0.5) * vec2(28.0, 5.0) + vec2(0.0, -8.5);
  mcentre += (vec2(roadHash(mcell + 7.1), roadHash(mcell + 3.7)) - 0.5) * vec2(12.0, 2.0);
  float mdist = length(vec2(rS, rD) - mcentre);
  float mring = (1.0 - smoothstep(0.30, 0.36, mdist)) * step(0.88, mh);
  float mrim = smoothstep(0.28, 0.30, mdist) * (1.0 - smoothstep(0.34, 0.36, mdist)) * step(0.88, mh);
  base *= (1.0 - 0.55 * mring);
  base += 0.06 * mrim;
}

// turquoise + coral run-off zigzags inside the final corner
{
  float fc = smoothstep(2150.0, 2165.0, rS) * (1.0 - smoothstep(2318.0, 2333.0, rS));
  float leftBand = (1.0 - smoothstep(-6.2, -5.8, rD)) * smoothstep(-8.6, -8.3, rD);
  float zp = (rS * 0.8 + rD * 1.2) / 2.5;
  float zig = abs(fract(zp + 0.5) - 0.5) * 2.0;
  vec3 zigCol = mix(vec3(0.10, 0.62, 0.60), vec3(0.95, 0.34, 0.28), smoothstep(0.4, 0.6, zig));
  float zigFade = 1.0 - smoothstep(0.15, 0.4, fwidth(zp));
  base = mix(base, zigCol, fc * leftBand * 0.8 * zigFade);
}

diffuseColor.rgb = base;

// ---------------- painted markings ----------------
float edge = max(roadLine(rD, 8.05, 0.075, fwD), roadLine(rD, -8.05, 0.075, fwD));
float centre = max(roadLine(rD, 0.14, 0.055, fwD), roadLine(rD, -0.14, 0.055, fwD));

// dashed lane lines (period adjusted so dash length divides the lap exactly)
float x = rS / uDashPeriod;
float fwx = fwidth(x);
float n = floor(x - uDashFrac * 0.5 + 0.5);
float c = n + uDashFrac * 0.5;
float dash = 1.0 - smoothstep(uDashFrac * 0.5 - fwx, uDashFrac * 0.5 + fwx, abs(x - c));
float lane = max(roadLine(rD, 4.05, 0.065, fwD), roadLine(rD, -4.05, 0.065, fwD)) * dash;

// start / finish chequered band (2 rows across the full road)
float sfWhite = 0.0;
float sfDark = 0.0;
{
  float cs = rS;
  float inBand = smoothstep(-0.02, 0.02, cs) * (1.0 - smoothstep(1.6 - 0.02, 1.6 + 0.02, cs));
  float rowF = cs / 0.8;
  float colF = (rD + 8.5) / 1.0;
  float chk = mod(floor(rowF) + floor(colF), 2.0);
  float sfFade = clamp(1.0 - (fwidth(rowF) + fwidth(colF)) * 1.5, 0.0, 1.0);
  sfWhite = inBand * step(chk, 0.5) * sfFade;
  sfDark = inBand * (1.0 - step(chk, 0.5)) * sfFade;
}

// five grid boxes behind the line (staggered d = +/-3.2, 9 m spacing)
float grid = 0.0;
if (rS > uLength - 55.0 || rS < 5.0) {
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float gs = -(6.0 + fi * 9.0);
    float gd = (mod(fi, 2.0) < 0.5) ? 3.2 : -3.2;
    float bs = abs(rS - gs);
    float bd = abs(rD - gd);
    float inS = 1.0 - smoothstep(2.2 - fwS, 2.2 + fwS, bs);
    float inD = 1.0 - smoothstep(1.1 - fwD, 1.1 + fwD, bd);
    float boxM = inS * inD;
    float innerS = 1.0 - smoothstep(2.0 - fwS, 2.0 + fwS, bs);
    float innerD = 1.0 - smoothstep(0.9 - fwD, 0.9 + fwD, bd);
    float inner = innerS * innerD;
    grid = max(grid, boxM * (1.0 - inner));
  }
}

// zebra pedestrian crossings (continental bars)
float zebra = 0.0;
for (int i = 0; i < 5; i++) {
  float s0 = (i == 0) ? 250.0 : ((i == 1) ? 520.0 : ((i == 2) ? 1180.0 : ((i == 3) ? 1500.0 : 1900.0)));
  float cs = rS - s0;
  if (abs(cs) < 4.0) {
    float inBand = smoothstep(-fwS, fwS, cs) * (1.0 - smoothstep(3.0 - fwS, 3.0 + fwS, cs));
    float kk = floor((rD + 7.1) / 1.2 + 0.5);
    float dc = -7.1 + kk * 1.2;
    float bar = 1.0 - smoothstep(0.3 - fwD, 0.3 + fwD, abs(rD - dc));
    zebra = max(zebra, inBand * bar);
  }
}

// white direction arrows (SDF) on the four lanes
float arrow = 0.0;
if ((rS > 690.0 && rS < 710.0) || (rS > 1030.0 && rS < 1050.0) || (rS > 2120.0 && rS < 2140.0)) {
  for (int i = 0; i < 3; i++) {
    float s0 = (i == 0) ? 700.0 : ((i == 1) ? 1040.0 : 2130.0);
    for (int j = 0; j < 4; j++) {
      float ld0 = (j == 0) ? -6.05 : ((j == 1) ? -2.05 : ((j == 2) ? 2.05 : 6.05));
      vec2 p = vec2(rD - ld0, rS - s0);
      float a = roadSdArrow(p);
      float fwA = fwidth(a);
      arrow = max(arrow, 1.0 - smoothstep(-fwA, fwA, a));
    }
  }
}

mWhite = max(max(edge, lane), max(grid, max(zebra, max(arrow, sfWhite))));
mYellow = centre;
mDark = sfDark;

// worn paint: asphalt shows through
float wearNoise = texture2D(uNoise, vec2(rS * 0.11, rD * 0.35)).r;
float paintWear = smoothstep(0.15, 0.55, wearNoise);
mWhite *= paintWear;
mYellow *= paintWear;

vec3 whiteCol = vec3(0.90, 0.90, 0.88);
vec3 yellowCol = vec3(0.95, 0.70, 0.10);
vec3 darkCol = vec3(0.05, 0.05, 0.055);
diffuseColor.rgb = mix(diffuseColor.rgb, whiteCol, mWhite);
diffuseColor.rgb = mix(diffuseColor.rgb, yellowCol, mYellow);
diffuseColor.rgb = mix(diffuseColor.rgb, darkCol, mDark);

roadPaint = max(mWhite, mYellow);
`;

const FRAG_ROUGH = `
roughnessFactor = mix(roughnessFactor, 0.55, roadPaint);
// rubbered-in racing line: only slightly smoother, never glossier than 0.62
float rubberRough = max(roughnessFactor * 0.90, 0.62);
roughnessFactor = mix(roughnessFactor, rubberRough, roadRubber);
roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.60, roadOil);
roughnessFactor = mix(roughnessFactor, 0.85, roadJoint);
`;

const FRAG_NORMAL = `
{
  vec3 wN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  vec3 vDirW = normalize(cameraPosition - vRoadWorld);
  float graze = pow(1.0 - clamp(abs(dot(wN, vDirW)), 0.0, 1.0), 3.0);
  vec3 refl = reflect(-vDirW, wN);
  float sunGlint = pow(max(dot(refl, uSunDir), 0.0), 6.0);
  float sheen = graze * (0.30 + 0.70 * sunGlint);
  // sheen strength reduced to 40% so the asphalt keeps its dark tone
  roughnessFactor = mix(roughnessFactor, 0.10, sheen * 0.34);
  // rubbered-in line stays matte even at grazing angles: never below 0.62
  roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.62), roadRubber);
}
`;

// ---------------------------------------------------------------- build
export function buildRoad(ctx) {
  const { scene, track, tex, mats, batch, sun } = ctx;
  const n = track.n;
  const step = track.step;
  const half = track.half;
  const tmp = {};

  // ---- precomputed masks -------------------------------------------------
  const cornerMask = new Uint8Array(n);
  const barrierMask = new Uint8Array(n);
  const ext25 = Math.round(25 / step);
  const ext30 = Math.round(30 / step);
  for (let i = 0; i < n; i++) {
    if (Math.abs(track.k[i]) > 1 / 170) {
      for (let e = -ext25; e <= ext25; e++) cornerMask[(i + e + n) % n] = 1;
      for (let e = -ext30; e <= ext30; e++) barrierMask[(i + e + n) % n] = 1;
    }
  }
  const i1100 = Math.floor(1100 / step);
  for (let i = i1100; i < n; i++) barrierMask[i] = 1;
  const barrierAt = (s) => barrierMask[Math.floor(track.wrap(s) / step) % n] > 0;
  const inCorner = (s) => cornerMask[Math.floor(track.wrap(s) / step) % n] > 0;

  // ---- 1. asphalt --------------------------------------------------------
  const dashPeriod = track.length / Math.max(1, Math.round(track.length / 9));
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: tex.asphalt.map,
    normalMap: tex.asphalt.normal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: tex.asphalt.rough,
    roughness: 1.0,
    metalness: 0.0,
    vertexColors: false
  });
  tex.asphalt.map.repeat.set(1, 1);
  tex.asphalt.normal.repeat.set(1, 1);
  tex.asphalt.rough.repeat.set(1, 1);
  asphaltMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNoise = { value: tex.noise };
    shader.uniforms.uSunDir = { value: sun };
    shader.uniforms.uDashPeriod = { value: dashPeriod };
    shader.uniforms.uDashFrac = { value: 1 / 3 };
    shader.uniforms.uLength = { value: track.length };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_DECL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_ASSIGN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_DECL)
      .replace('#include <map_fragment>', '#include <map_fragment>\n' + FRAG_MAP)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL);
  };
  asphaltMat.customProgramCacheKey = () => 'miami-road-asphalt-v1';

  const asphaltGeo = buildAsphaltGeometry(track);
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.receiveShadow = true;
  asphaltMesh.castShadow = false;
  asphaltMesh.frustumCulled = false;
  scene.add(asphaltMesh);

  // ---- 2. kerbs / pavers / sidewalk / promenade / sea wall / grass verge --
  const WHITE = [0.92, 0.92, 0.90];
  const CORAL = [0.95, 0.30, 0.24];
  const CONC = [0.78, 0.77, 0.74];
  const RAILGREY = [0.72, 0.74, 0.76];
  const kerbColor = (s) => {
    if (inCorner(s)) {
      const stripe = Math.floor(track.wrap(s) / 2) % 2;
      return stripe ? CORAL : WHITE;
    }
    return CONC;
  };

  const chunk = 40;
  for (let s0 = 0; s0 < track.length; s0 += chunk) {
    const s1 = Math.min(s0 + chunk, track.length);
    // kerbs (bevel up, flat top at 0.09)
    batch.add('concrete', sweepOpen(track, s0, s1, 4, [[8.5, 0], [8.6, 0.09], [8.9, 0.09]], kerbColor, 0.5, 0.5), { cast: false, receive: true });
    batch.add('concrete', sweepOpen(track, s0, s1, 4, [[-8.9, 0.09], [-8.6, 0.09], [-8.5, 0]], kerbColor, 0.5, 0.5), { cast: false, receive: true });
    // paver strips
    batch.add('pavers', ribbon(track, s0, s1, 4, [[8.9, 0.09], [10.35, 0.09]], { uvScaleS: 0.5, uvScaleD: 0.5 }), { color: 0xffffff, cast: false, receive: true });
    batch.add('pavers', ribbon(track, s0, s1, 4, [[-10.35, 0.09], [-8.9, 0.09]], { uvScaleS: 0.5, uvScaleD: 0.5 }), { color: 0xffffff, cast: false, receive: true });
    // gutter between pavers and sidewalk
    batch.add('concrete', sweepOpen(track, s0, s1, 4, [[10.35, 0.09], [10.65, 0.16]], () => CONC, 0.5, 0.5), { cast: false, receive: true });
    batch.add('concrete', sweepOpen(track, s0, s1, 4, [[-10.65, 0.16], [-10.35, 0.09]], () => CONC, 0.5, 0.5), { cast: false, receive: true });
  }

  // sidewalk / promenade
  const sidewalkRun = (s0, s1, side, outer) => {
    for (let a = s0; a < s1; a += chunk) {
      const b = Math.min(a + chunk, s1);
      if (side > 0) {
        batch.add('sidewalk', ribbon(track, a, b, 4, [[10.65, 0.16], [outer, 0.16]], { uvScaleS: 0.5, uvScaleD: 0.5 }), { color: 0xffffff, cast: false, receive: true });
      } else {
        batch.add('sidewalk', ribbon(track, a, b, 4, [[-outer, 0.16], [-10.65, 0.16]], { uvScaleS: 0.5, uvScaleD: 0.5 }), { color: 0xffffff, cast: false, receive: true });
      }
    }
  };
  sidewalkRun(0, 800, 1, 17.5);          // wide beach promenade
  sidewalkRun(800, track.length, 1, 16.5);
  sidewalkRun(0, track.length, -1, 16.5);

  // low white-coral wavy sea wall at d = 17.7 (right side, beach straight)
  for (let s = 0; s < 800; s += 4) {
    if ((s % 24) < 4) continue; // gaps
    const a = track.at(s + 2, tmp);
    const h = 0.55 + 0.08 * Math.sin(s * 0.5);
    const col = Math.sin(s * 0.3) > 0 ? 0xffffff : 0xff5544;
    batch.add('paint', box(1, 1, 1), {
      x: a.x + a.rx * 17.7, y: h / 2, z: a.z + a.rz * 17.7, ry: a.h,
      sx: 0.35, sy: h, sz: 4, color: col, cast: true, receive: true
    });
  }
  // grass verge beyond the sea wall
  batch.add('grass', ribbon(track, 0, 800, 4, [[17.9, 0.0], [22, 0.0]], { uvScaleS: 0.25, uvScaleD: 0.25 }), { color: 0xffffff, cast: false, receive: true });

  // ---- 3. barriers -------------------------------------------------------
  const jerseyGeo = makeJersey(4.0);
  const topBandGeo = box(0.2, 0.14, 3.9);
  const bannerGeo = new THREE.PlaneGeometry(3.6, 0.45);
  const adKeys = [];
  for (let i = 0; i < 6; i++) {
    const key = 'ad' + i;
    if (!mats[key]) {
      const t = tex.sign(key);
      mats[key] = new THREE.MeshStandardMaterial({
        map: t, roughness: 0.65, metalness: 0.0, vertexColors: true, side: THREE.DoubleSide
      });
    }
    adKeys.push(key);
  }

  const _xAx = new THREE.Vector3();
  const _yAx = new THREE.Vector3(0, 1, 0);
  const _zAx = new THREE.Vector3();
  const _m = new THREE.Matrix4();

  let segIndex = 0;
  for (let s = 0; s < track.length; s += 4.2) {
    const sm = s + 2.1;
    if (!barrierAt(sm)) continue;
    const a = track.at(sm, tmp);
    for (const side of [1, -1]) {
      const d = side * 10.5;
      const x = a.x + a.rx * d;
      const z = a.z + a.rz * d;
      // concrete jersey segment
      batch.add('concrete', jerseyGeo, { x, y: 0, z, ry: a.h, color: 0xffffff, cast: true, receive: true });
      if (segIndex % 2 === 0) {
        // sponsor banner on the road face, 0.03 m in front
        const key = adKeys[(segIndex + (side > 0 ? 0 : 3)) % 6];
        const bd = side * 10.17;
        const bx = a.x + a.rx * bd;
        const bz = a.z + a.rz * bd;
        const nx = side * a.tz, nz = -side * a.tx;
        _zAx.set(nx, 0, nz);
        _xAx.set(nz, 0, -nx);
        _m.makeBasis(_xAx, _yAx, _zAx);
        _m.setPosition(bx, 0.45, bz);
        batch.add(key, bannerGeo, { matrix: _m, color: 0xffffff, cast: false, receive: true });
      } else {
        // white / coral painted top band
        const col = (Math.floor(segIndex / 2) % 2 === 0) ? 0xffffff : 0xff5544;
        batch.add('paint', topBandGeo, { x, y: 0.77, z, ry: a.h, color: col, cast: true, receive: true });
      }
    }
    segIndex++;
  }

  // galvanised W-beam guard-rail on the beach straight (ocean stays visible)
  if (!mats.rail) {
    mats.rail = new THREE.MeshStandardMaterial({
      color: 0xffffff, metalness: 0.85, roughness: 0.35, vertexColors: true, side: THREE.DoubleSide
    });
  }
  const railProfile = [
    [10.44, 0.30], [10.56, 0.37], [10.44, 0.44],
    [10.56, 0.51], [10.44, 0.58], [10.56, 0.65]
  ];
  const railProfileL = railProfile.map(p => [-p[0], p[1]]);
  const postGeo = box(0.08, 0.75, 0.08);
  let runStart = -1;
  for (let s = 0; s <= 800; s += 2) {
    const ok = !barrierAt(s);
    if (ok && runStart < 0) runStart = s;
    if ((!ok || s + 2 > 800) && runStart >= 0) {
      const runEnd = ok ? s + 2 : s;
      for (const side of [1, -1]) {
        const prof = side > 0 ? railProfile : railProfileL;
        batch.add('rail', sweepOpen(track, runStart, runEnd, 2, prof, () => RAILGREY, 0.5, 0.5), { color: 0xffffff, cast: true, receive: true });
      }
      for (let ps = runStart; ps < runEnd; ps += 4) {
        const a = track.at(ps, tmp);
        for (const side of [1, -1]) {
          const d = side * 10.55;
          batch.add('metal', postGeo, {
            x: a.x + a.rx * d, y: 0.375, z: a.z + a.rz * d, ry: a.h,
            color: 0xffffff, cast: true, receive: true
          });
        }
      }
      runStart = -1;
    }
  }

  // three tightest corners: tyre stacks + chevron boards
  const tight = [];
  for (let i = 0; i < n; i++) {
    const k = track.k[i];
    const ak = Math.abs(k);
    if (ak > 1 / 120) {
      const prev = Math.abs(track.k[(i - 1 + n) % n]);
      const next = Math.abs(track.k[(i + 1) % n]);
      if (ak >= prev && ak >= next) tight.push({ i, k });
    }
  }
  tight.sort((a, b) => Math.abs(b.k) - Math.abs(a.k));
  const chosen = [];
  for (const t of tight) {
    if (chosen.length >= 3) break;
    if (chosen.every(c => Math.abs(c.i - t.i) > n / 10)) chosen.push(t);
  }

  const tyreGeo = new THREE.TorusGeometry(0.26, 0.10, 8, 16);
  tyreGeo.rotateX(Math.PI / 2);
  const TYRE_RED = 0xcc2222, TYRE_WHITE = 0xeeeeee;

  const chevGeo = new THREE.PlaneGeometry(1.6, 0.8);
  const chevPostGeo = box(0.07, 0.9, 0.07);
  for (const [key, signName] of [['chevL', 'curveLeft'], ['chevR', 'curveRight']]) {
    if (!mats[key]) {
      const t = tex.sign(signName);
      mats[key] = new THREE.MeshStandardMaterial({
        map: t, roughness: 0.6, metalness: 0.0, vertexColors: true, side: THREE.DoubleSide
      });
    }
  }

  for (const c of chosen) {
    const sApex = c.i * step;
    const outSign = c.k > 0 ? 1 : -1;
    // tyre stacks in front of the barrier (|d| 9.6..10.3)
    for (const off of [-8, -4, 0, 4, 8]) {
      const s = sApex + off;
      const a = track.at(s, tmp);
      const d = outSign * 9.9;
      const x = a.x + a.rx * d, z = a.z + a.rz * d;
      for (let t = 0; t < 3; t++) {
        const col = (t % 2 === 0) ? TYRE_RED : TYRE_WHITE;
        batch.add('rubber', tyreGeo, {
          x, y: 0.10 + t * 0.20, z, ry: a.h + t * 0.3,
          color: col, cast: true, receive: true
        });
      }
    }
    // chevron boards behind the barrier
    const key = c.k > 0 ? 'chevL' : 'chevR';
    for (let off = -20; off <= 20; off += 8) {
      const s = sApex + off;
      const a = track.at(s, tmp);
      const d = outSign * 11.4;
      const x = a.x + a.rx * d, z = a.z + a.rz * d;
      const nx = outSign * a.tz, nz = -outSign * a.tx;
      _zAx.set(nx, 0, nz);
      _xAx.set(nz, 0, -nx);
      _m.makeBasis(_xAx, _yAx, _zAx);
      _m.setPosition(x, 1.25, z);
      batch.add(key, chevGeo, { matrix: _m, color: 0xffffff, cast: true, receive: true });
      for (const px of [-0.6, 0.6]) {
        batch.add('metal', chevPostGeo, {
          x: x + _xAx.x * px, y: 0.45, z: z + _xAx.z * px, ry: a.h,
          color: 0xffffff, cast: true, receive: true
        });
      }
    }
  }

  // ---- 4. city ground ----------------------------------------------------
  const G = 1500, CELL = 20;
  const halfG = G / 2;
  const nCells = G / CELL;
  const vertsX = nCells + 1;
  const gCount = vertsX * vertsX;
  const gPos = new Float32Array(gCount * 3);
  const gUv = new Float32Array(gCount * 2);
  const gCol = new Float32Array(gCount * 3);
  const gCoast = new Float32Array(gCount);
  for (let iz = 0; iz < vertsX; iz++) {
    for (let ix = 0; ix < vertsX; ix++) {
      const x = -halfG + ix * CELL;
      const z = -halfG + iz * CELL;
      const idx = iz * vertsX + ix;
      const coast = track.coast(x, z);
      gCoast[idx] = coast;
      const y = coast > 30 ? -0.03 : track.groundY(x, z);
      gPos[idx * 3] = x; gPos[idx * 3 + 1] = y; gPos[idx * 3 + 2] = z;
      gUv[idx * 2] = x / 4; gUv[idx * 2 + 1] = z / 4;
      const h = hash2(x * 0.05, z * 0.05);
      const v = 0.55 + 0.10 * h + 0.04 * Math.sin(x * 0.01) * Math.cos(z * 0.013);
      gCol[idx * 3] = v; gCol[idx * 3 + 1] = v * 0.97; gCol[idx * 3 + 2] = v * 0.90;
    }
  }
  const gIdx = [];
  for (let iz = 0; iz < nCells; iz++) {
    for (let ix = 0; ix < nCells; ix++) {
      const i00 = iz * vertsX + ix;
      const i10 = i00 + 1;
      const i01 = i00 + vertsX;
      const i11 = i01 + 1;
      const maxCoast = Math.max(gCoast[i00], gCoast[i10], gCoast[i01], gCoast[i11]);
      if (maxCoast <= 30) continue;
      gIdx.push(i00, i01, i10);
      gIdx.push(i10, i01, i11);
    }
  }
  const groundGeo = new THREE.BufferGeometry();
  groundGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
  groundGeo.setAttribute('uv', new THREE.BufferAttribute(gUv, 2));
  groundGeo.setAttribute('color', new THREE.BufferAttribute(gCol, 3));
  groundGeo.setIndex(gIdx);
  groundGeo.computeVertexNormals();
  batch.add('concrete', groundGeo, { cast: false, receive: true });

  // grass: infield park near (110, 60) r = 60
  const parkGeo = new THREE.CircleGeometry(60, 48);
  parkGeo.rotateX(-Math.PI / 2);
  {
    const puv = parkGeo.attributes.uv;
    const ppos = parkGeo.attributes.position;
    for (let i = 0; i < puv.count; i++) puv.setXY(i, ppos.getX(i) / 4, ppos.getZ(i) / 4);
  }
  batch.add('grass', parkGeo, { x: 110, y: 0.0, z: 60, color: 0xffffff, cast: false, receive: true });

  // grass: beach park s 780..1100 right side d 18..45
  {
    const sSteps = 32, dSteps = 5;
    const bpCount = (sSteps + 1) * (dSteps + 1);
    const bpPos = new Float32Array(bpCount * 3);
    const bpUv = new Float32Array(bpCount * 2);
    const bpCol = new Float32Array(bpCount * 3);
    let p = 0;
    for (let i = 0; i <= sSteps; i++) {
      const s = 780 + (1100 - 780) * i / sSteps;
      const a = track.at(s, tmp);
      for (let j = 0; j <= dSteps; j++) {
        const d = 18 + (45 - 18) * j / dSteps;
        bpPos[p * 3] = a.x + a.rx * d;
        bpPos[p * 3 + 1] = 0.0;
        bpPos[p * 3 + 2] = a.z + a.rz * d;
        bpUv[p * 2] = d / 4; bpUv[p * 2 + 1] = s / 4;
        bpCol[p * 3] = 1; bpCol[p * 3 + 1] = 1; bpCol[p * 3 + 2] = 1;
        p++;
      }
    }
    const bpIdx = [];
    for (let i = 0; i < sSteps; i++) {
      for (let j = 0; j < dSteps; j++) {
        const a = i * (dSteps + 1) + j;
        const b = a + 1;
        const c = a + (dSteps + 1);
        const dd = c + 1;
        bpIdx.push(a, b, c, b, dd, c);
      }
    }
    const bpGeo = new THREE.BufferGeometry();
    bpGeo.setAttribute('position', new THREE.BufferAttribute(bpPos, 3));
    bpGeo.setAttribute('uv', new THREE.BufferAttribute(bpUv, 2));
    bpGeo.setAttribute('color', new THREE.BufferAttribute(bpCol, 3));
    bpGeo.setIndex(bpIdx);
    bpGeo.computeVertexNormals();
    batch.add('grass', bpGeo, { cast: false, receive: true });
  }

  // road is static — nothing to animate
  return { update() {} };
}
