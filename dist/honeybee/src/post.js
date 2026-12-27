// Post pipeline for HONEYBEE. Every pass is a pure function of (frame, look).
// Order: Air (volumetric, quarter res) -> Motion blur + air upsample -> DoF -> Bloom -> Final.
import * as THREE from 'three';
import { pass, drawTo } from './quad.js';
import { U, NOISE_GLSL, SKY_GLSL, LIGHT_GLSL, HIVE_GLSL } from './shared.js';

const DEPTH = /* glsl */`
float linZ(float d, vec2 nf) {
  float z = d * 2.0 - 1.0;
  return (2.0 * nf.x * nf.y) / (nf.y + nf.x - z * (nf.y - nf.x));
}
`;

const MATH = /* glsl */`
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float ign(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 sat3(vec3 c) { return clamp(c, 0.0, 1.0); }
`;

// ---------------------------------------------------------------- 1. AIR
// Quarter-res volumetric in-scatter: outdoors sun shafts through shadow maps,
// indoors warm hive glow with beams fanning from the entrance slot.
const AIR_FRAG = /* glsl */`
${MATH}
${DEPTH}
${NOISE_GLSL}
${SKY_GLSL}
${HIVE_GLSL}
${LIGHT_GLSL}
// two crossed slices of the noise texture stand in for a volume
float haze(vec3 p) { return 0.5 * (texture(uNoise, p.xy + p.z * 0.37).r + texture(uNoise, p.zx - p.y * 0.41).r); }
uniform sampler2D tDepth;
uniform mat4 uProjInv;
uniform mat4 uCamMat;
uniform vec2 uNearFar;
uniform vec3 uCamPos;
uniform vec3 uSun;
uniform float uT;
uniform float uShafts;
uniform float uDust;
uniform vec2 uQRes;
in vec2 vUv;
out vec4 outColor;

vec3 viewPos(float d, vec2 uv) {
  vec4 clip = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec4 vp = uProjInv * clip;
  return vp.xyz / vp.w;
}

void main() {
  vec2 uv = vUv;
  float d = texture(tDepth, uv).x;
  float sceneZ = (d >= 1.0) ? 1e5 : linZ(d, uNearFar);
  vec3 wp = (uCamMat * vec4(viewPos(d, uv), 1.0)).xyz;
  vec3 ro = uCamPos;
  vec3 rd = normalize(wp - ro);
  float jitter = ign(gl_FragCoord.xy);
  vec3 S = vec3(0.0);
  float trans = 1.0;
  if (uInside > 0.5) {
    // Hive: short march, dust density, beams fanning from the slot.
    float T = min(sceneZ, 30.0);
    vec3 slot = vec3(0.0, 41.6, -26.0);
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      float u0 = (fi + jitter) / 12.0;
      float u1 = (fi + 1.0 + jitter) / 12.0;
      float t0 = T * u0 * u0;
      float t1 = T * u1 * u1;
      float tm = (t0 + t1) * 0.5;
      float dt = t1 - t0;
      vec3 p = ro + rd * tm;
      float dens = 0.35 + 0.65 * haze(p * 0.11 + vec3(uT * 0.004, 0.0, uT * 0.003));
      vec3 dv = p - slot;
      float ang = atan(dv.y, dv.x);
      float streak = texture(uNoise, vec2(ang * 0.9 + uT * 0.006, 0.31)).r;
      dens *= 0.55 + 0.9 * streak;
      float od = dens * dt * 0.010 * uDust;
      float tr = exp(-od);
      vec3 src = hiveIrr(p) * dens * 0.55;
      S += trans * (1.0 - tr) * src;
      trans *= tr;
    }
  } else {
    // Outdoors: march up to 260 cm with quadratic spacing, sun shadow per step.
    float T = min(sceneZ, 260.0);
    float mu = dot(rd, uSun);
    float phase = 0.35 + 1.65 * pow(max(mu, 0.0), 6.0);
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      float u0 = (fi + jitter) / 12.0;
      float u1 = (fi + 1.0 + jitter) / 12.0;
      float t0 = T * u0 * u0;
      float t1 = T * u1 * u1;
      float tm = (t0 + t1) * 0.5;
      float dt = t1 - t0;
      vec3 p = ro + rd * tm;
      float h = max(p.y, 0.0);
      float hf = 0.30 + 0.70 * exp(-h / 22.0);
      float n = haze(p * 0.0035 + vec3(uT * 0.006, uT * 0.002, uT * 0.004));
      float dens = hf * (0.45 + 0.9 * n) * 0.0011 * uShafts;
      float od = dens * dt;
      float tr = exp(-od);
      float sh = shadowAt(p, -rd);
      vec3 src = uSunCol * sh * phase * 0.9 + sky(vec3(0.0, 1.0, 0.0), 6.0) * 0.05;
      S += trans * (1.0 - tr) * src;
      trans *= tr;
    }
  }
  outColor = vec4(S, trans);
}
`;

// Depth-aware 5x5 blur of the air, quarter res.
const AIR_BLUR_FRAG = /* glsl */`
${MATH}
${DEPTH}
uniform sampler2D tAir;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform vec2 uNearFar;
in vec2 vUv;
out vec4 outColor;
void main() {
  float dc = (texture(tDepth, vUv).x >= 1.0) ? 1e5 : linZ(texture(tDepth, vUv).x, uNearFar);
  vec4 sum = texture(tAir, vUv) * 0.4;
  float wsum = 0.4;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      if (x == 0 && y == 0) continue;
      float ax = abs(float(x));
      float ay = abs(float(y));
      float w = (ax + ay < 1.5) ? 0.25 : 0.05;
      vec2 uv = vUv + uDir * uTexel * vec2(float(x), float(y));
      float dd = texture(tDepth, uv).x;
      float dz = (dd >= 1.0) ? 1e5 : linZ(dd, uNearFar);
      float dw = 1.0 / (1.0 + abs(dz - dc) / dc * 20.0);
      sum += texture(tAir, uv) * w * dw;
      wsum += w * dw;
    }
  }
  outColor = sum / max(wsum, 1e-4);
}
`;

// ------------------------------------------- 2. MOTION BLUR + AIR UPSAMPLE
// 8 taps along screen velocity from depth and the previous-shutter matrix.
// Scene alpha 0 = rides with the camera: no blur. Air is bilaterally upsampled.
const MB_FRAG = /* glsl */`
${MATH}
${DEPTH}
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tAir;
uniform vec2 uNearFar;
uniform vec2 uFullRes;
uniform vec2 uQRes;
uniform mat4 uBack;
uniform float uBlur;
uniform float uExposure;
// one glinting pixel must not blow up into a glowing disc when it is blurred
vec3 tame(vec3 c) { float m = max(max(c.r, c.g), c.b) * uExposure; return max(c, vec3(0.0)) * (m > 24.0 ? 24.0 / m : 1.0); }
in vec2 vUv;
out vec4 outColor;

vec4 upAir(vec2 uv, float fd) {
  vec2 hpx = uv * uQRes;
  vec2 base = floor(hpx - 0.5);
  vec2 f = hpx - 0.5 - base;
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      vec2 off = vec2(float(x), float(y));
      vec2 tuv = (base + off + 0.5) / uQRes;
      tuv = clamp(tuv, vec2(0.0), vec2(1.0));
      float bw = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y);
      float hd = texture(tDepth, tuv).x;
      float hz = (hd >= 1.0) ? 1e5 : linZ(hd, uNearFar);
      float dw = 1.0 / (1.0 + abs(hz - fd) / fd * 30.0);
      float w = bw * dw;
      sum += texture(tAir, tuv) * w;
      wsum += w;
    }
  }
  // a hair against the sky has no neighbour at its own depth: then there is
  // hardly any air in front of it, so leave it clear
  return mix(vec4(0.0, 0.0, 0.0, 1.0), sum / max(wsum, 1e-9), max(smoothstep(0.0, 0.05, wsum), smoothstep(60.0, 300.0, fd)));
}

void main() {
  vec2 uv = vUv;
  vec4 c0 = texture(tScene, uv);
  vec3 col = c0.rgb;
  if (!(col.r < 1e4)) col = vec3(0.0);
  col = tame(col);
  float d = texture(tDepth, uv).x;
  float z = (d >= 1.0) ? 1e5 : linZ(d, uNearFar);
  vec4 clip = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec4 prev = uBack * clip;
  vec2 puv = prev.xy / max(prev.w, 1e-5) * 0.5 + 0.5;
  vec2 vel = (uv - puv) * uFullRes;
  float sp = length(vel);
  float amt = uBlur * c0.a;
  if (sp > 0.5 && amt > 0.001) {
    vec2 dir = vel / sp;
    float len = min(sp, uFullRes.x * 0.03) * amt;
    vec3 sum = col;
    float wsum = 1.0;
    for (int i = 1; i <= 8; i++) {
      float fi = float(i);
      float t = (fi - 0.5) / 8.0;
      vec2 suv = uv - dir * len * t / uFullRes;
      vec4 tap = texture(tScene, suv);
      if (tap.a < 0.5) continue; // ignore riding pixels
      float w = 1.0 - 0.5 * t;
      sum += tame(tap.rgb) * w;
      wsum += w;
    }
    col = sum / wsum;
  }
  vec4 air = upAir(uv, z);
  col = col * air.a + air.rgb;
  outColor = vec4(col, c0.a); // depth of field still needs to know what rides along
}
`;

// ------------------------------------------------------------- 3. DOF
// Signed CoC in pixels at 1080p. Half-res karis prefilter, golden-angle
// gather with scatter-as-gather weights, near-field dilation, small fill.
const DOF_PRE_FRAG = /* glsl */`
${MATH}
${DEPTH}
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uFullRes;
uniform vec2 uNearFar;
uniform float uFocus;
uniform float uAperture;
uniform float uScale;
in vec2 vUv;
out vec4 outColor;

float cocOf(float d, float world) {
  float z = (d >= 1.0) ? 1e5 : linZ(d, uNearFar);
  float c = uAperture * (z - uFocus) / max(z, 1e-3);
  return clamp(c, mix(-3.5, -16.0, step(0.5, world)), 18.0) * uScale;
}

void main() {
  vec2 o = 0.5 / uFullRes;
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  float coc = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 off = vec2(float(x), float(y)) * o;
      vec4 c4 = texture(tColor, vUv + off);
      vec3 c = c4.rgb;
      if (!(c.r < 1e4)) c = vec3(0.0);
      float d = texture(tDepth, vUv + off).x;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      float w = 1.0 / (1.0 + max(l, 0.0));
      sum += c * w;
      wsum += w;
      coc += cocOf(d, c4.a);
    }
  }
  outColor = vec4(sum / max(wsum, 1e-4), coc / 9.0);
}
`;

const DOF_GATHER_FRAG = /* glsl */`
${MATH}
uniform sampler2D tDof;
uniform vec2 uHalfRes;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 center = texture(tDof, vUv);
  vec2 tx = 1.0 / uHalfRes;
  float maxCoc = abs(center.a);
  maxCoc = max(maxCoc, abs(texture(tDof, vUv + vec2(tx.x, 0.0)).a));
  maxCoc = max(maxCoc, abs(texture(tDof, vUv - vec2(tx.x, 0.0)).a));
  maxCoc = max(maxCoc, abs(texture(tDof, vUv + vec2(0.0, tx.y)).a));
  maxCoc = max(maxCoc, abs(texture(tDof, vUv - vec2(0.0, tx.y)).a));
  // what is close and blurred spreads over its own edges: look for it around us
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996323, r = 2.0 + float(i) * 0.55;
    maxCoc = max(maxCoc, -texture(tDof, vUv + vec2(cos(a), sin(a)) * r * tx).a);
  }
  float radius = maxCoc * 0.5, near = 0.0;
  if (radius < 0.5) { outColor = vec4(center.rgb, 0.0); return; }
  vec3 sum = center.rgb;
  float wsum = 1.0;
  float rot = hash12(gl_FragCoord.xy) * 6.2831853;
  for (int i = 0; i < 40; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 40.0) * radius;
    float a = fi * 2.39996323 + rot;
    vec2 off = vec2(cos(a), sin(a)) * r;
    vec2 tuv = vUv + off * tx;
    vec4 tap = texture(tDof, tuv);
    float dFull = length(off) * 2.0;
    // scatter-as-gather: a tap contributes only if its own CoC reaches us
    // the background may not bleed over something sharper in front of it
    float reach = (tap.a > center.a && tap.a > 0.0) ? min(tap.a, abs(center.a)) : abs(tap.a);
    if (reach >= dFull) {
      sum += tap.rgb;
      wsum += 1.0;
      if (tap.a < -1.0) near += 1.0;
    }
  }
  outColor = vec4(sum / wsum, near / 40.0);
}
`;

const DOF_FILL_FRAG = /* glsl */`
uniform sampler2D tDof;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float wx = (x == 0) ? 2.0 : 1.0;
      float wy = (y == 0) ? 2.0 : 1.0;
      float ww = wx * wy;
      sum += texture(tDof, vUv + vec2(float(x), float(y)) * uTexel).rgb * ww;
      wsum += ww;
    }
  }
  outColor = vec4(sum / wsum, texture(tDof, vUv).a);
}
`;

const DOF_COMP_FRAG = /* glsl */`
${DEPTH}
uniform sampler2D tFull;
uniform sampler2D tDof;
uniform sampler2D tDepth;
uniform vec2 uNearFar;
uniform float uFocus;
uniform float uAperture;
uniform float uScale;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 full4 = texture(tFull, vUv);
  vec3 full = full4.rgb;
  if (!(full.r < 1e4)) full = vec3(0.0);
  float d = texture(tDepth, vUv).x;
  float z = (d >= 1.0) ? 1e5 : linZ(d, uNearFar);
  float c = uAperture * (z - uFocus) / max(z, 1e-3);
  // our own body (scene alpha 0) keeps a readable near blur
  c = clamp(c, mix(-3.5, -16.0, step(0.5, full4.a)), 18.0) * uScale;
  vec4 dof4 = texture(tDof, vUv);
  vec3 dof = dof4.rgb;
  float blend = max(smoothstep(0.6, 2.0, abs(c)), smoothstep(0.02, 0.5, dof4.a));
  outColor = vec4(mix(full, dof, blend), 1.0);
}
`;

// ------------------------------------------------------------- 4. BLOOM
const BLOOM_DOWN_FRAG = /* glsl */`
${MATH}
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uLevel;
in vec2 vUv;
out vec4 outColor;

const vec2 TAPS[13] = vec2[13](
  vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
  vec2(1.0, 1.0), vec2(-1.0, 1.0), vec2(1.0, -1.0), vec2(-1.0, -1.0),
  vec2(2.0, 0.0), vec2(-2.0, 0.0), vec2(0.0, 2.0), vec2(0.0, -2.0)
);

vec3 brightPass(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c * smoothstep(0.8, 1.6, l);
}

void main() {
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 13; i++) {
    vec2 off = TAPS[i] * uTexel;
    vec3 c = texture(tInput, vUv + off).rgb;
    if (!(c.r < 1e4)) c = vec3(0.0);
    float l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float w = 1.0 / (1.0 + l);
    if (uLevel < 0.5) c = brightPass(c);
    sum += c * w;
    wsum += w;
  }
  outColor = vec4(sum / max(wsum, 1e-4), 1.0);
}
`;

const BLOOM_UP_FRAG = /* glsl */`
uniform sampler2D tUp;
uniform sampler2D tDown;
uniform vec2 uTexelUp;
uniform float uLevel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float wx = (x == 0) ? 2.0 : 1.0;
      float wy = (y == 0) ? 2.0 : 1.0;
      float ww = wx * wy;
      vec2 off = vec2(float(x), float(y)) * 0.5 * uTexelUp;
      sum += texture(tUp, vUv + off).rgb * ww;
      wsum += ww;
    }
  }
  vec3 up = sum / wsum;
  vec3 down = texture(tDown, vUv).rgb;
  float lw = 1.0 - 0.07 * uLevel;
  vec3 hal = mix(vec3(1.0), vec3(1.12, 0.86, 0.82), (uLevel / 6.0) * 0.6);
  outColor = vec4(down * lw + up * hal, 1.0);
}
`;

// ------------------------------------------------------------- 5. FINAL
const FINAL_FRAG = /* glsl */`
${MATH}
uniform sampler2D tColor;
uniform sampler2D tBloom;
uniform vec2 uResolution;
uniform float uExposure;
uniform float uBloomAmt;
uniform float uSat;
uniform float uContrast;
uniform float uWarmth;
uniform float uFade;
uniform float uT;
uniform float uScale;
uniform float uGrain;
uniform vec3 uSunScr;
uniform float uShafts;
in vec2 vUv;
out vec4 outColor;

const mat3 ACESIn = mat3(
  0.59719, 0.07600, 0.02840,
  0.35458, 0.90834, 0.13383,
  0.04823, 0.01566, 0.83777
);
const mat3 ACESOut = mat3(
  1.60475, -0.10208, -0.00327,
  -0.53108, 1.10813, -0.07276,
  -0.07367, -0.00605, 1.07602
);
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 color) {
  color *= 0.75;
  color = ACESIn * color;
  color = RRTAndODTFit(color);
  color = ACESOut * color;
  return clamp(color, 0.0, 1.0);
}
vec3 srgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float ca = 0.6 * dot(q, q) * uScale;
  vec2 dir = normalize(q + vec2(1e-5)) * ca / uResolution;
  vec3 col;
  col.r = texture(tColor, vUv + dir).r;
  col.g = texture(tColor, vUv).g;
  col.b = texture(tColor, vUv - dir).b;
  if (!(col.r < 1e4) || !(col.g < 1e4) || !(col.b < 1e4)) col = vec3(0.0);
  vec3 bl = texture(tBloom, vUv).rgb;
  if (!(bl.r < 1e4)) bl = vec3(0.0);
  col += bl * uBloomAmt;
  // sun flare veil: very subtle warm veil when the sun is in view
  float sd = length((vUv - uSunScr.xy) * vec2(uResolution.x / uResolution.y, 1.0));
  float veil = uSunScr.z * uShafts * exp(-sd * sd * 3.0) * 0.10;
  col += vec3(1.0, 0.72, 0.42) * veil;
  col *= uExposure * uFade;
  col = aces(col);
  // gentle S-curve contrast
  col = mix(col, col * col * (3.0 - 2.0 * col), uContrast);
  // grade: warm highlights, slightly cool green shadows
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float hi = smoothstep(0.35, 0.95, lum);
  float lo = 1.0 - smoothstep(0.0, 0.45, lum);
  col *= mix(vec3(1.0), vec3(1.06, 1.0, 0.92), hi * uWarmth);
  col *= mix(vec3(1.0), vec3(0.94, 1.02, 0.98), lo * 0.6);
  col = mix(vec3(lum), col, uSat);
  // gentle vignette, faint compound-eye feeling only at the very edges
  float r = length(q);
  float vig = 1.0 - 0.20 * smoothstep(0.55, 1.6, r * r);
  vig *= 1.0 - 0.05 * smoothstep(1.15, 1.55, r);
  col *= vig;
  col = srgb(col);
  // fine grain that also dithers
  float dl = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float mid = 1.0 - abs(dl * 2.0 - 1.0);
  float g = hash12(gl_FragCoord.xy + floor(uT * 24.0) * 100.0) - 0.5;
  col += g * uGrain * (0.4 + 0.6 * mid);
  float d1 = hash12(gl_FragCoord.xy + 1.0);
  float d2 = hash12(gl_FragCoord.xy + 2.0);
  col += (d1 + d2 - 1.0) / 255.0;
  outColor = vec4(sat3(col), 1.0);
}
`;

export class Post {
  constructor(renderer, w, h, samples = 4) {
    this.renderer = renderer;
    this.samples = samples;
    this.w = w;
    this.h = h;
    this.camU = {
      uProjInv: { value: new THREE.Matrix4() },
      uCamMat: { value: new THREE.Matrix4() },
      uNearFar: { value: new THREE.Vector2(0.1, 500) },
      uCamPos: { value: new THREE.Vector3() },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uFullRes: { value: new THREE.Vector2(1, 1) },
      uHalfRes: { value: new THREE.Vector2(1, 1) },
      uQRes: { value: new THREE.Vector2(1, 1) },
      uT: { value: 0 },
      uBack: { value: new THREE.Matrix4() },
    };
    this.lookU = {
      uFocus: { value: 10 },
      uAperture: { value: 0 },
      uExposure: { value: 1 },
      uBloomAmt: { value: 0 },
      uSat: { value: 1 },
      uContrast: { value: 0.35 },
      uWarmth: { value: 1 },
      uFade: { value: 1 },
      uScale: { value: 1 },
      uGrain: { value: 0.004 },
      uShafts: { value: 0 },
      uDust: { value: 0 },
      uInside: { value: 0 },
      uBlur: { value: 0 },
      uSun: { value: new THREE.Vector3(-0.78, 0.30, -0.55).normalize() },
      uSunScr: { value: new THREE.Vector3(0.5, 0.5, 0) },
    };
    this._buildMaterials();
    this.setSize(w, h);
  }

  get scene() {
    return this.rtScene;
  }

  _rt(w, h, type = THREE.HalfFloatType) {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    });
    rt.texture.colorSpace = THREE.NoColorSpace;
    return rt;
  }

  _buildMaterials() {
    const mk = (frag, extra) => pass(frag, { ...U, ...this.camU, ...this.lookU, ...extra });
    this.matAir = mk(AIR_FRAG, { tDepth: { value: null } });
    this.matAirBlur = mk(AIR_BLUR_FRAG, {
      tAir: { value: null }, tDepth: { value: null },
      uTexel: { value: new THREE.Vector2(1, 1) }, uDir: { value: new THREE.Vector2(1, 0) },
    });
    this.matMB = mk(MB_FRAG, {
      tScene: { value: null }, tDepth: { value: null }, tAir: { value: null },
    });
    this.matDofPre = mk(DOF_PRE_FRAG, { tColor: { value: null }, tDepth: { value: null } });
    this.matDofGather = mk(DOF_GATHER_FRAG, { tDof: { value: null } });
    this.matDofFill = mk(DOF_FILL_FRAG, { tDof: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) } });
    this.matDofComp = mk(DOF_COMP_FRAG, { tFull: { value: null }, tDof: { value: null }, tDepth: { value: null } });
    this.matBloomDown = mk(BLOOM_DOWN_FRAG, {
      tInput: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) }, uLevel: { value: 0 },
    });
    this.matBloomUp = mk(BLOOM_UP_FRAG, {
      tUp: { value: null }, tDown: { value: null },
      uTexelUp: { value: new THREE.Vector2(1, 1) }, uLevel: { value: 0 },
    });
    this.matFinal = mk(FINAL_FRAG, { tColor: { value: null }, tBloom: { value: null } });
  }

  setSize(w, h) {
    this.w = w;
    this.h = h;
    const old = [
      this.rtScene, this.rtAir, this.rtAir2, this.rtComp, this.rtComp2,
      this.rtDofA, this.rtDofB,
      ...(this.bloomDown || []), ...(this.bloomUp || []),
    ];
    for (const rt of old) if (rt) rt.dispose();

    const hw = Math.max(1, Math.floor(w / 2));
    const hh = Math.max(1, Math.floor(h / 2));
    const qw = Math.max(1, Math.floor(w / 4));
    const qh = Math.max(1, Math.floor(h / 4));

    // Main scene: RGBA16F, MSAA, 32-bit float depth (standard perspective).
    this.rtScene = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: true,
      stencilBuffer: false,
      samples: this.samples,
    });
    this.rtScene.texture.colorSpace = THREE.NoColorSpace;
    this.rtScene.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    this.rtScene.depthTexture.format = THREE.DepthFormat;
    this.rtScene.depthTexture.minFilter = THREE.NearestFilter;
    this.rtScene.depthTexture.magFilter = THREE.NearestFilter;

    this.rtAir = this._rt(qw, qh);
    this.rtAir2 = this._rt(qw, qh);
    this.rtComp = this._rt(w, h);
    this.rtComp2 = this._rt(w, h);
    this.rtDofA = this._rt(hw, hh);
    this.rtDofB = this._rt(hw, hh);

    this.bloomDown = [];
    this.bloomUp = [];
    for (let i = 0; i < 5; i++) this.bloomDown.push(this._rt(Math.max(1, hw >> i), Math.max(1, hh >> i)));
    for (let i = 0; i < 4; i++) this.bloomUp.push(this._rt(Math.max(1, hw >> i), Math.max(1, hh >> i)));

    this.camU.uResolution.value.set(w, h);
    this.camU.uFullRes.value.set(w, h);
    this.camU.uHalfRes.value.set(hw, hh);
    this.camU.uQRes.value.set(qw, qh);
    this.lookU.uScale.value = h / 1080;

    const dt = this.rtScene.depthTexture;
    this.matAir.uniforms.tDepth.value = dt;
    this.matAirBlur.uniforms.tDepth.value = dt;
    this.matMB.uniforms.tDepth.value = dt;
    this.matDofPre.uniforms.tDepth.value = dt;
    this.matDofComp.uniforms.tDepth.value = dt;

    this.matAirBlur.uniforms.uTexel.value.set(1 / qw, 1 / qh);
    this.matDofFill.uniforms.uTexel.value.set(1 / hw, 1 / hh);

    this.fullColor = this.rtComp.texture;
    this.bloomTex = this.bloomDown[0].texture;
  }

  finish(camera, look, back) {
    const r = this.renderer;
    const oldAuto = r.autoClear;
    r.autoClear = false;

    U.uTime.value = look.t;
    if (U.uCam) U.uCam.value.copy(camera.position);
    if (U.uRes) U.uRes.value.set(this.w, this.h);
    if (U.uMirror) U.uMirror.value = 0;

    this.camU.uT.value = look.t;
    this.camU.uCamPos.value.copy(camera.position);
    this.camU.uProjInv.value.copy(camera.projectionMatrixInverse);
    this.camU.uCamMat.value.copy(camera.matrixWorld);
    this.camU.uNearFar.value.set(camera.near, camera.far);
    this.camU.uBack.value.copy(back);

    this.lookU.uFocus.value = look.focus;
    this.lookU.uAperture.value = look.aperture;
    this.lookU.uExposure.value = look.exposure;
    this.lookU.uBloomAmt.value = look.bloom;
    this.lookU.uSat.value = look.sat;
    this.lookU.uContrast.value = look.contrast;
    this.lookU.uWarmth.value = look.warmth;
    this.lookU.uFade.value = look.fade;
    this.lookU.uShafts.value = look.shafts;
    this.lookU.uDust.value = look.dust;
    this.lookU.uBlur.value = look.blur;
    this.lookU.uInside.value = look.inside ? 1 : 0;
    if (look.sun) this.lookU.uSunScr.value.copy(look.sun);

    this._air();
    this._motionBlur();
    this._dof();
    this._bloom();
    this._final();

    r.autoClear = oldAuto;
  }

  _air() {
    const r = this.renderer;
    drawTo(r, this.matAir, this.rtAir);
    this.matAirBlur.uniforms.tAir.value = this.rtAir.texture;
    this.matAirBlur.uniforms.uDir.value.set(1, 0);
    drawTo(r, this.matAirBlur, this.rtAir2);
    this.matAirBlur.uniforms.tAir.value = this.rtAir2.texture;
    this.matAirBlur.uniforms.uDir.value.set(0, 1);
    drawTo(r, this.matAirBlur, this.rtAir);
  }

  _motionBlur() {
    const r = this.renderer;
    this.matMB.uniforms.tScene.value = this.rtScene.texture;
    this.matMB.uniforms.tAir.value = this.rtAir.texture;
    drawTo(r, this.matMB, this.rtComp);
    this.fullColor = this.rtComp.texture;
  }

  _dof() {
    const r = this.renderer;
    if (this.lookU.uAperture.value < 0.3) return;
    this.matDofPre.uniforms.tColor.value = this.rtComp.texture;
    drawTo(r, this.matDofPre, this.rtDofA);
    this.matDofGather.uniforms.tDof.value = this.rtDofA.texture;
    drawTo(r, this.matDofGather, this.rtDofB);
    this.matDofFill.uniforms.tDof.value = this.rtDofB.texture;
    drawTo(r, this.matDofFill, this.rtDofA);
    this.matDofComp.uniforms.tFull.value = this.rtComp.texture;
    this.matDofComp.uniforms.tDof.value = this.rtDofA.texture;
    drawTo(r, this.matDofComp, this.rtComp2);
    this.fullColor = this.rtComp2.texture;
  }

  _bloom() {
    const r = this.renderer;
    let prevTex = this.fullColor;
    let prevW = this.w;
    let prevH = this.h;
    for (let i = 0; i < 5; i++) {
      const rt = this.bloomDown[i];
      this.matBloomDown.uniforms.tInput.value = prevTex;
      this.matBloomDown.uniforms.uTexel.value.set(1 / prevW, 1 / prevH);
      this.matBloomDown.uniforms.uLevel.value = i;
      drawTo(r, this.matBloomDown, rt);
      prevTex = rt.texture;
      prevW = rt.width;
      prevH = rt.height;
    }
    let upTex = this.bloomDown[4].texture;
    for (let i = 3; i >= 0; i--) {
      const rt = this.bloomUp[i];
      this.matBloomUp.uniforms.tUp.value = upTex;
      this.matBloomUp.uniforms.tDown.value = this.bloomDown[i].texture;
      this.matBloomUp.uniforms.uTexelUp.value.set(
        1 / this.bloomDown[i + 1].width, 1 / this.bloomDown[i + 1].height
      );
      this.matBloomUp.uniforms.uLevel.value = i;
      drawTo(r, this.matBloomUp, rt);
      upTex = rt.texture;
    }
    this.bloomTex = this.bloomUp[0].texture;
  }

  _final() {
    const r = this.renderer;
    this.matFinal.uniforms.tColor.value = this.fullColor;
    this.matFinal.uniforms.tBloom.value = this.bloomTex;
    drawTo(r, this.matFinal, null);
  }
}
