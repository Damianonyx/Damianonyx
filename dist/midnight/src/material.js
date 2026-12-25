import * as THREE from 'three';
import { U, uniforms, GLSL_MATH, GLSL_LIGHT, GLSL_RIPPLE, GLSL_FOG } from './shared.js';

/* ------------------------------------------------------------------ */
/* city: one merged surface shader for every static mesh               */
/* ------------------------------------------------------------------ */

const CITY_VERT = /* glsl */`
uniform float uTime;
in vec3 aTint;
in vec4 aMat;
in vec2 aExtra;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out vec3 vTint;
flat out vec4 vMat;
flat out vec2 vExtra;
void main() {
  vec3 pos = position;
  vec3 nrm = normal;
  #ifdef USE_INSTANCING
    pos = (instanceMatrix * vec4(pos, 1.0)).xyz;
    nrm = (instanceMatrix * vec4(nrm, 0.0)).xyz;
  #endif
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vec3 wn = normalize(mat3(modelMatrix) * nrm);
  if (aMat.x > 29.5 && aExtra.y > 0.0) {
    vec3 hn = wn;
    hn.y = 0.0;
    float hl = length(hn);
    if (hl > 1e-4) {
      hn /= hl;
      float sw = aExtra.y * (0.6 * sin(uTime * 1.3 + wp.x * 1.7 + wp.z * 2.3) + 0.4 * sin(uTime * 2.1 + wp.z * 3.1 + wp.x * 2.7 + 1.3));
      wp.xyz += hn * sw;
    }
  }
  vWorld = wp.xyz;
  vNormal = wn;
  vUv = uv;
  vTint = aTint;
  vMat = aMat;
  vExtra = aExtra;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CITY_FRAG = /* glsl */`
precision highp sampler2DArray;
precision highp sampler3D;

in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in vec3 vTint;
flat in vec4 vMat;
flat in vec2 vExtra;
out vec4 outColor;

uniform float uTime;
uniform sampler2DArray tAlbedo;
uniform sampler2DArray tNormal;
uniform sampler2D tAtlas;
uniform sampler3D tNoise;
uniform float uFlick[8];
uniform float uMirror;

${GLSL_MATH}
${GLSL_LIGHT}
${GLSL_RIPPLE}
${GLSL_FOG}

// Karis mobile GGX+Smith fit: returns (scale, bias) so F = scale*f0 + bias
vec2 brdfAB(float NoV, float rough) {
  vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = vec4(rough) * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a004 + r.zw;
}

vec3 safeCol(vec3 c) {
  if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);
  return clamp(c, vec3(0.0), vec3(40.0));
}

void main() {
  vec3 p = vWorld;
  vec3 n = normalize(vNormal);
  vec3 V = normalize(cameraPosition - p);
  float layer = vMat.x;
  float emit = vMat.y;
  float wet = vMat.z;
  float radd = vMat.w;
  float flick = vExtra.x;
  float tsc = max(vExtra.y, 0.001);
  vec3 tint = vTint;
  int fi = int(flick + 0.5);
  float fl = (fi > 0 && fi < 8) ? uFlick[fi] : 1.0;
  bool refl = uMirror > 0.5;

  vec3 albedo = tint;
  float rough = 0.45;
  float ao = 1.0;
  vec3 emis = vec3(0.0);
  vec2 txy = vec2(0.0);
  bool hasMap = false;
  bool emissiveOnly = false;

  if (layer > 29.5) {
    // sign atlas: hardware sRGB decode, so .rgb is already linear
    vec3 tex = texture(tAtlas, vUv).rgb * tint;
    emis = tex * emit * fl;
    if (layer < 30.5) {
      emissiveOnly = true;
      albedo = vec3(0.0);
    } else {
      albedo = tex * 0.8;
      rough = 0.62;
    }
  } else if (layer > 19.5) {
    albedo = tint;
    rough = 0.45;
    if (layer > 20.5) {
      // steel: brushed, mostly specular; fine roughness banding along world y
      albedo *= 0.22;
      rough = 0.32 + 0.05 * (0.6 * sin(p.y * 95.0 + p.x * 3.0) + 0.4 * sin(p.y * 23.0 + p.z * 5.0));
    }
  } else {
    vec2 uvT = vUv / (2.0 * tsc);
    vec4 ta = texture(tAlbedo, vec3(uvT, layer));
    vec4 tn = texture(tNormal, vec3(uvT, layer));
    albedo = ta.rgb * ta.rgb * tint;
    txy = tn.rg * 2.0 - 1.0;
    hasMap = true;
    rough = clamp(tn.b + radd, 0.04, 1.0);
    ao = mix(1.0, tn.a, 0.85);
    // break the 2 m tile: two world-space octaves, 3-7 m period
    float n1 = texture(tNoise, p * 0.145).r;
    float n2 = texture(tNoise, p * 0.31 + vec3(0.37, 0.11, 0.53)).g;
    albedo *= 0.75 + 0.4 * mix(n1, n2, 0.5);
    // grime: splash at the foot, streaks under ledges, vertical drip noise
    float gnd = 1.0 - smoothstep(0.0, 0.55, p.y);
    float under = smoothstep(0.15, 0.85, -n.y);
    float streak = texture(tNoise, vec3(p.x * 0.55, p.y * 0.05, p.z * 0.55)).b;
    float dirt = clamp(0.75 * gnd + 0.55 * under * streak + 0.18 * streak, 0.0, 1.0);
    albedo *= 1.0 - 0.5 * dirt;
    ao *= 1.0 - 0.35 * dirt;
    if (emit > 0.0) emis = tint * emit * fl;
  }

  if (emissiveOnly) {
    vec3 c = refl ? applyFog(emis, p) : emis;
    outColor = vec4(safeCol(c), 1.0);
    return;
  }

  // rain wetness: patchy, stronger on upward faces
  float wn = texture(tNoise, p * 0.23 + vec3(0.13, 0.71, 0.37)).a;
  float up = clamp(n.y, 0.0, 1.0);
  float w = clamp(wet * (0.55 + 0.45 * wn) * (0.7 + 0.3 * up), 0.0, 1.0);
  albedo *= mix(1.0, 0.5, w);
  rough = mix(rough, 0.12, w * 0.85);

  vec3 N = n;
  if (hasMap && !refl) {
    txy *= mix(1.0, 0.3, w);
    // cotangent frame from screen-space derivatives of world pos / uv
    vec3 q0 = dFdx(p);
    vec3 q1 = dFdy(p);
    vec2 s0 = dFdx(vUv);
    vec2 s1 = dFdy(vUv);
    vec3 S = q0 * s1.y - q1 * s0.y;
    vec3 T = -q0 * s1.x + q1 * s0.x;
    float sl = length(S);
    float tl = length(T);
    S = sl > 1e-6 ? S / sl : vec3(1.0, 0.0, 0.0);
    T = tl > 1e-6 ? T / tl : vec3(0.0, 1.0, 0.0);
    vec3 Sd = S - n * dot(n, S);
    vec3 Td = T - n * dot(n, T);
    if (dot(Sd, Sd) > 1e-8) S = normalize(Sd);
    if (dot(Td, Td) > 1e-8) T = normalize(Td);
    if (dot(cross(S, T), n) < 0.0) S = -S;
    vec3 mn = vec3(txy, sqrt(max(0.0, 1.0 - dot(txy, txy))));
    N = normalize(S * mn.x + T * mn.y + n * mn.z);
  }

  // running rivulets on near-vertical wet faces: 6 cm hashed columns, a third live
  if (hasMap && !refl && w > 0.02) {
    float rvAmt = smoothstep(0.6, 0.95, 1.0 - abs(n.y)) * w;
    if (rvAmt > 0.001) {
      bool alongZ = abs(n.x) > 0.5;
      float hc = alongZ ? p.z : p.x;
      float col = floor(hc / 0.06);
      float h1 = hash11(col);
      float h2 = hash11(col + 19.7);
      float alive = step(0.6667, h1);
      float speed = 0.3 + 0.5 * h2;
      float ph = fract((p.y + uTime * speed) * (0.25 + 0.35 * h1) + h2);
      float drop = exp(-ph * 9.0);
      float fx = fract(hc / 0.06);
      float lat = 1.0 - abs(fx * 2.0 - 1.0);
      lat *= lat;
      float riv = alive * lat * drop * rvAmt;
      rough = mix(rough, 0.05, clamp(riv * 1.5, 0.0, 1.0));
      vec3 sideDir = alongZ ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      N = normalize(N + sideDir * (0.5 - fx) * 1.6 * riv);
    }
  }

  // rain rings on upward wet faces
  if (!refl && up > 0.05 && w > 0.02) {
    vec2 rr = rainRings(p.xz, uTime, 0.7) * 0.4 * up * w;
    N = normalize(N + vec3(rr.x, 0.0, rr.y));
  }

  // canal walls: algae green-black, shiny, noisy tide line at the water
  float inz = (1.0 - smoothstep(-4.15, -3.85, p.z)) * smoothstep(-16.15, -15.85, p.z);
  if (inz > 0.001 && p.y < -0.5) {
    float ym = 1.0 - smoothstep(-0.75, -0.55, p.y);
    float tl = texture(tNoise, vec3(p.x * 0.22, p.y * 0.5, p.z * 0.22)).g;
    float tide = clamp((1.0 - smoothstep(-1.75, -0.6, p.y)) + (tl - 0.5) * 0.4, 0.0, 1.0);
    float k = inz * ym * tide;
    vec3 algae = vec3(0.010, 0.020, 0.013) * (0.5 + 1.1 * tl);
    albedo = mix(albedo, algae, k);
    rough = mix(rough, 0.15, k);
    ao *= 1.0 - 0.4 * k;
  }

  float f0 = 0.04;
  if (abs(layer - 12.0) < 0.5) f0 = clamp(0.3 + 0.5 * dot(albedo, vec3(0.3333)), 0.04, 1.0);
  if (abs(layer - 21.0) < 0.5) f0 = 0.62;

  vec3 irr = shIrr(p, N);
  vec3 diff = albedo / PI * irr * ao;
  vec3 r = reflect(-V, N);
  vec2 ab = brdfAB(clamp(dot(N, V), 0.0, 1.0), rough);
  vec3 spec = (ab.x * f0 + ab.y) * shRad(p + r * 1.2, r) * ao;
  if (!refl) spec += keySpec(p, N, V, rough, f0);
  vec3 col = diff + spec + emis;
  if (refl) col = applyFog(col, p);
  outColor = vec4(safeCol(col), 1.0);
}
`;

let _city = null;
export function cityMaterial() {
  if (_city) return _city;
  _city = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: uniforms(),
    vertexShader: CITY_VERT,
    fragmentShader: CITY_FRAG,
    side: THREE.FrontSide,
    transparent: false,
    depthTest: true,
    depthWrite: true
  });
  _city.name = 'city';
  return _city;
}

/* ------------------------------------------------------------------ */
/* ground: wet alley asphalt + quay paving, puddles, planar mirror     */
/* ------------------------------------------------------------------ */

const GROUND_VERT = /* glsl */`
out vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const GROUND_FRAG = /* glsl */`
precision highp sampler2DArray;
precision highp sampler3D;

in vec3 vWorld;
out vec4 outColor;

uniform float uTime;
uniform sampler2DArray tAlbedo;
uniform sampler2DArray tNormal;
uniform sampler2D tAtlas;
uniform sampler3D tNoise;
uniform sampler2D tMirror;
uniform mat4 uMirrorMat;
uniform vec4 uDecalRect[2];
uniform vec4 uDecalPos[2];

${GLSL_MATH}
${GLSL_LIGHT}
${GLSL_RIPPLE}

float bandMask(float x, float a, float b, float soft) {
  return smoothstep(a - soft, a + soft, x) * (1.0 - smoothstep(b - soft, b + soft, x));
}

void surfSample(float layer, vec2 uv, out vec3 alb, out vec2 txy, out float rgh, out float cav, out float hgt) {
  vec4 a = texture(tAlbedo, vec3(uv, layer));
  vec4 n = texture(tNormal, vec3(uv, layer));
  alb = a.rgb * a.rgb;
  hgt = a.a;
  txy = n.rg * 2.0 - 1.0;
  rgh = n.b;
  cav = n.a;
}

vec3 reflFilm(vec2 ruv, float spread, float lod) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    float f = float(i) * (1.0 / 6.0) - 0.5;
    acc += textureLod(tMirror, ruv + vec2(0.0, f * spread), lod + abs(f) * 2.0).rgb;
  }
  return acc * (1.0 / 7.0);
}

vec3 reflPuddle(vec2 ruv) {
  vec3 r0 = textureLod(tMirror, ruv, 0.6).rgb;
  vec3 r1 = textureLod(tMirror, ruv + vec2(0.0, 0.0015), 1.2).rgb;
  return mix(r0, r1, 0.45);
}

vec3 safeCol(vec3 c) {
  if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);
  return clamp(c, vec3(0.0), vec3(40.0));
}

void main() {
  vec3 p = vWorld;
  vec2 xz = p.xz;
  vec3 V = normalize(cameraPosition - p);
  float dist = max(length(cameraPosition - p), 0.001);
  float ax = abs(p.x);
  float az = smoothstep(-0.012, 0.012, p.z);

  // alley: asphalt |x|<2.35, 0.22 m stone gutter, 0.6 m paving strip to the wall
  float s = smoothstep(2.33, 2.37, ax);
  float t = smoothstep(2.55, 2.59, ax);
  float mAsph = 1.0 - s;
  float mGut = s - t;
  float mPave = t;
  // quay: paving with a 0.45 m granite kerb along both canal edges
  float kerb = clamp(bandMask(p.z, -4.0, -3.55, 0.012) + bandMask(p.z, -16.45, -16.0, 0.012), 0.0, 1.0);
  float wAsph = mAsph * az;
  float wGut = mGut * az;
  float wPave = mPave * az + (1.0 - az) * (1.0 - kerb);
  float wStone = (1.0 - az) * kerb;

  vec2 uv = xz * 0.5;
  vec3 alb = vec3(0.0);
  vec2 txy = vec2(0.0);
  float rgh = 0.0, cav = 0.0, hgt = 0.0, wsum = 0.0;
  vec3 a2; vec2 n2; float r2, c2, h2;
  if (wAsph > 0.002) { surfSample(9.0, uv, a2, n2, r2, c2, h2); alb += a2 * wAsph; txy += n2 * wAsph; rgh += r2 * wAsph; cav += c2 * wAsph; hgt += h2 * wAsph; wsum += wAsph; }
  if (wGut > 0.002) { surfSample(7.0, uv, a2, n2, r2, c2, h2); alb += a2 * wGut; txy += n2 * wGut; rgh += r2 * wGut; cav += c2 * wGut; hgt += h2 * wGut; wsum += wGut; }
  if (wPave > 0.002) { surfSample(8.0, uv, a2, n2, r2, c2, h2); alb += a2 * wPave; txy += n2 * wPave; rgh += r2 * wPave; cav += c2 * wPave; hgt += h2 * wPave; wsum += wPave; }
  if (wStone > 0.002) { surfSample(7.0, uv, a2, n2, r2, c2, h2); alb += a2 * wStone; txy += n2 * wStone; rgh += r2 * wStone; cav += c2 * wStone; hgt += h2 * wStone; wsum += wStone; }
  wsum = max(wsum, 1e-4);
  alb /= wsum; txy /= wsum; rgh /= wsum; cav /= wsum; hgt /= wsum;

  // gutter grating: dark slots, shiny bars
  if (wGut > 0.01) {
    float bar = step(0.32, fract(p.z * 8.0));
    alb *= mix(1.0, mix(0.22, 1.0, bar), wGut);
    rgh = mix(rgh, mix(0.55, 0.18, bar), wGut);
  }

  // second rotated / rescaled sample of the dominant layer hides the tiling
  float dom = 8.0;
  if (wAsph >= wPave && wAsph >= wStone) dom = 9.0;
  else if (wStone >= wPave) dom = 7.0;
  float nb = texture(tNoise, vec3(xz * 0.085, 0.5)).b;
  float blend2 = smoothstep(0.32, 0.78, nb) * 0.5;
  if (blend2 > 0.01) {
    vec2 uv2 = mat2(0.86, -0.51, 0.51, 0.86) * (xz * 0.61) + vec2(0.37, 0.71);
    vec4 a3 = texture(tAlbedo, vec3(uv2, dom));
    alb = mix(alb, a3.rgb * a3.rgb, blend2);
  }

  // decals: worn stop line paint, iron manhole cover
  float cov0 = 0.0, cov1 = 0.0;
  {
    vec4 rp = uDecalPos[0];
    vec4 rc = uDecalRect[0];
    vec2 d = vec2((p.x - rp.x) / max(rp.z, 1e-3), (p.z - rp.y) / max(rp.w, 1e-3));
    float inside = (1.0 - smoothstep(0.48, 0.5, abs(d.x))) * (1.0 - smoothstep(0.48, 0.5, abs(d.y)));
    if (inside > 0.001) {
      vec2 auv = vec2(mix(rc.x, rc.z, d.x + 0.5), mix(rc.w, rc.y, d.y + 0.5));
      vec3 dt = texture(tAtlas, auv).rgb;
      float lum = dot(dt, vec3(0.2126, 0.7152, 0.0722));
      float wear = texture(tNoise, vec3(xz * 2.3, 0.5)).g;
      cov0 = inside * smoothstep(0.25, 0.6, lum) * smoothstep(0.25, 0.55, wear);
      alb = mix(alb, vec3(0.42, 0.42, 0.40) * (0.6 + 0.6 * lum), cov0);
      rgh = mix(rgh, 0.35, cov0);
    }
  }
  {
    vec4 rp = uDecalPos[1];
    vec4 rc = uDecalRect[1];
    vec2 d = vec2((p.x - rp.x) / max(rp.z, 1e-3), (p.z - rp.y) / max(rp.w, 1e-3));
    float inside = (1.0 - smoothstep(0.46, 0.5, abs(d.x))) * (1.0 - smoothstep(0.46, 0.5, abs(d.y)));
    if (inside > 0.001) {
      vec2 auv = vec2(mix(rc.x, rc.z, d.x + 0.5), mix(rc.w, rc.y, d.y + 0.5));
      vec3 dt = texture(tAtlas, auv).rgb;
      float lum = dot(dt, vec3(0.2126, 0.7152, 0.0722));
      alb = mix(alb, vec3(0.045, 0.047, 0.05) * (0.35 + 1.3 * lum), inside);
      rgh = mix(rgh, 0.22 + 0.2 * (1.0 - lum), inside);
      hgt = mix(hgt, 0.6 + 0.4 * lum, inside);
      cov1 = inside;
      float edge = max(abs(d.x), abs(d.y));
      float rim = smoothstep(0.40, 0.5, edge) * (1.0 - smoothstep(0.5, 0.52, edge));
      txy += d * rim * 1.5;
    }
  }

  // puddles: low-frequency field + height + gutter / rut / joint bias
  float pn = texture(tNoise, vec3(xz * 0.33, 0.0)).r;
  float pn2 = texture(tNoise, vec3(xz * 1.15 + vec2(0.31, 0.77), 0.5)).g;
  float pf = pn * 0.72 + pn2 * 0.28;
  pf += 0.16 * (0.5 - hgt);
  pf += 0.16 * wGut;
  float rut = (1.0 - smoothstep(0.0, 0.26, abs(ax - 0.8))) * az;
  pf += 0.12 * rut;
  pf += 0.10 * (1.0 - smoothstep(0.0, 0.25, hgt)) * wPave;
  pf -= 0.12 * cov1;
  float puddle = smoothstep(0.52, 0.62, pf);

  float filmRough = mix(0.16, 0.38, 1.0 - hgt);
  float rough = mix(filmRough, 0.05, puddle);
  vec3 albedo = alb * mix(0.5, 0.22, puddle);

  // normal: texture where wet film, flat + rings + breeze in standing water
  vec3 N = normalize(vec3(txy.x * 0.85, 1.0, txy.y * 0.85));
  vec2 rr = rainRings(xz, uTime, 0.8);
  vec2 br = (texture(tNoise, vec3(xz * 0.6, uTime * 0.015)).rg - 0.5) * 0.03;
  vec3 Np = normalize(vec3(rr.x + br.x, 1.0, rr.y + br.y));
  N = normalize(mix(N, Np, puddle));

  // contact shadow at the walls and quay edges
  float contact = 1.0;
  contact *= 1.0 - 0.72 * smoothstep(2.7, 3.2, ax) * az;
  float side = smoothstep(3.2, 3.7, ax);
  contact *= 1.0 - 0.7 * smoothstep(-0.5, 0.0, p.z) * side * (1.0 - az);
  contact *= 1.0 - 0.7 * (1.0 - smoothstep(-20.0, -19.5, p.z));
  contact = clamp(contact, 0.0, 1.0);
  float ao = cav * contact;

  // planar reflection, distorted by the surface slope
  vec4 mp = uMirrorMat * vec4(p, 1.0);
  vec2 muv = mp.xy / max(mp.w, 1e-4);
  vec2 off = N.xz * (0.35 / max(dist, 1.0));
  off.y *= 3.0;
  vec2 ruv = clamp(muv + off, vec2(0.002), vec2(0.998));
  float spread = 0.004 + filmRough * 0.02;
  float lod = filmRough * 5.0;
  vec3 refl;
  if (puddle <= 0.02) {
    refl = reflFilm(ruv, spread, lod);
  } else if (puddle >= 0.98) {
    refl = reflPuddle(ruv);
  } else {
    refl = mix(reflFilm(ruv, spread, lod), reflPuddle(ruv), puddle);
  }
  refl = min(refl, vec3(12.0));

  float NoV = clamp(dot(N, V), 0.0, 1.0);
  float f0 = mix(0.045, 0.02, puddle);
  float F = clamp((f0 + (1.0 - f0) * pow(1.0 - NoV, 5.0)) * 1.6, 0.0, 1.0);

  vec3 diff = albedo / PI * shIrr(p, N) * ao;
  vec3 spec = keySpec(p, N, V, rough, 0.04) * ao;
  vec3 col = diff + spec + refl * F;
  outColor = vec4(safeCol(col), 1.0);
}
`;

export function groundMaterial(mirror) {
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: uniforms({
      tMirror: mirror.uniforms.tMirror,
      uMirrorMat: mirror.uniforms.uMirrorMat,
      uDecalRect: { value: [new THREE.Vector4(0, 0, 1, 1), new THREE.Vector4(0, 0, 1, 1)] },
      uDecalPos: { value: [new THREE.Vector4(0, 11.6, 1.9, 3.4), new THREE.Vector4(-0.9, 20.5, 0.68, 0.68)] }
    }),
    vertexShader: GROUND_VERT,
    fragmentShader: GROUND_FRAG,
    side: THREE.FrontSide,
    transparent: false,
    depthTest: true,
    depthWrite: true
  });
  mat.name = 'ground';
  return mat;
}

/* ------------------------------------------------------------------ */
/* Mirror: horizontal planar reflection with oblique near-plane clip   */
/* ------------------------------------------------------------------ */

export class Mirror {
  constructor(planeY, width, height) {
    this.planeY = planeY;
    this.width = width | 0;
    this.height = height | 0;
    this.target = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0
    });
    this.target.texture.name = 'mirror';
    this.uniforms = {
      tMirror: { value: this.target.texture },
      uMirrorMat: { value: new THREE.Matrix4() }
    };
    this.virtualCamera = new THREE.PerspectiveCamera();
    this.virtualCamera.matrixAutoUpdate = false;
    this.virtualCamera.matrixWorldAutoUpdate = false;
    this.virtualCamera.layers.set(0);

    this._camPos = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._tgt = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._rot = new THREE.Matrix4();
    this._m1 = new THREE.Matrix4();
    this._plane = new THREE.Plane();
    this._normal = new THREE.Vector3();
    this._point = new THREE.Vector3();
    this._clip = new THREE.Vector4();
    this._q = new THREE.Vector4();
    this._tex = new THREE.Matrix4();
    this._savedCam = new THREE.Vector3();
    this._prevClear = new THREE.Color();
    this._fogColor = new THREE.Color();
  }

  get texture() { return this.target.texture; }

  setSize(w, h) {
    this.width = w | 0;
    this.height = h | 0;
    this.target.setSize(this.width, this.height);
  }

  render(renderer, scene, camera) {
    const vc = this.virtualCamera;
    const py = this.planeY;

    // reflect eye, look-at and up across y = planeY
    this._camPos.setFromMatrixPosition(camera.matrixWorld);
    this._eye.set(this._camPos.x, 2 * py - this._camPos.y, this._camPos.z);
    this._rot.extractRotation(camera.matrixWorld);
    this._look.set(0, 0, -1).applyMatrix4(this._rot).add(this._camPos);
    this._tgt.set(this._look.x, 2 * py - this._look.y, this._look.z);
    this._up.set(0, 1, 0).applyMatrix4(this._rot);
    this._up.y *= -1;

    this._m1.lookAt(this._eye, this._tgt, this._up);
    vc.quaternion.setFromRotationMatrix(this._m1);
    vc.position.copy(this._eye);
    vc.scale.set(1, 1, 1);
    vc.updateMatrix();
    vc.matrixWorld.copy(vc.matrix);
    vc.matrixWorldInverse.copy(vc.matrixWorld).invert();
    vc.matrixWorldNeedsUpdate = false;
    vc.near = camera.near;
    vc.far = camera.far;
    vc.projectionMatrix.copy(camera.projectionMatrix);
    vc.projectionMatrixInverse.copy(camera.projectionMatrixInverse);

    // oblique near plane at planeY - 0.02 so nothing below the water is drawn
    this._normal.set(0, 1, 0);
    this._point.set(0, py - 0.02, 0);
    this._plane.setFromNormalAndCoplanarPoint(this._normal, this._point);
    this._plane.applyMatrix4(vc.matrixWorldInverse);
    this._clip.set(this._plane.normal.x, this._plane.normal.y, this._plane.normal.z, this._plane.constant);
    const e = vc.projectionMatrix.elements;
    this._q.set(
      (Math.sign(this._clip.x) + e[8]) / e[0],
      (Math.sign(this._clip.y) + e[9]) / e[5],
      -1.0,
      (1.0 + e[10]) / e[14]
    );
    this._clip.multiplyScalar(2.0 / this._clip.dot(this._q));
    e[2] = this._clip.x;
    e[6] = this._clip.y;
    e[10] = this._clip.z + 1.0 - 0.003;
    e[14] = this._clip.w;
    vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();

    // world -> mirror uv (no model matrix: the ground is world-space)
    this._tex.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    this._tex.multiply(vc.projectionMatrix);
    this._tex.multiply(vc.matrixWorldInverse);
    this.uniforms.uMirrorMat.value.copy(this._tex);

    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;
    const prevShadow = renderer.shadowMap.autoUpdate;
    const prevMirror = U.uMirror.value;
    const prevCam = this._savedCam.copy(U.uCam.value);
    const prevClear = renderer.getClearColor(this._prevClear);
    const prevAlpha = renderer.getClearAlpha();
    const fog = U.uFogCol.value;
    this._fogColor.setRGB(fog.x, fog.y, fog.z);

    renderer.setClearColor(this._fogColor, 1);
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    U.uMirror.value = 1;
    U.uCam.value.copy(this._eye);
    camera.layers.enable(1);
    renderer.autoClear = true;
    renderer.setRenderTarget(this.target);
    renderer.state.buffers.depth.setMask(true);
    renderer.render(scene, vc);

    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
    renderer.xr.enabled = prevXr;
    renderer.shadowMap.autoUpdate = prevShadow;
    renderer.setClearColor(prevClear, prevAlpha);
    U.uMirror.value = prevMirror;
    U.uCam.value.copy(prevCam);
  }

  dispose() {
    this.target.dispose();
  }
}
