import * as THREE from 'three';
import { U, uniforms, GLSL_MATH, GLSL_LIGHT, GLSL_FOG } from './shared.js';

const VERT = /* glsl */`
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const DEPTH = /* glsl */`
float linZ(float d, vec2 nf) {
  float z = d * 2.0 - 1.0;
  return (2.0 * nf.x * nf.y) / (nf.y + nf.x - z * (nf.y - nf.x));
}
`;

const AO_FRAG = /* glsl */`
${GLSL_MATH}
${DEPTH}
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform mat4 uViewProj;
uniform mat4 uProjInv;
uniform mat4 uCamMat;
uniform vec2 uNearFar;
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
  if (d >= 1.0) { outColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
  vec2 texel = 1.0 / uResolution;
  float dL = texture(tDepth, uv - vec2(texel.x, 0.0)).x;
  float dR = texture(tDepth, uv + vec2(texel.x, 0.0)).x;
  float dD = texture(tDepth, uv - vec2(0.0, texel.y)).x;
  float dU = texture(tDepth, uv + vec2(0.0, texel.y)).x;
  vec3 pC = viewPos(d, uv);
  vec3 pR = viewPos(dR, uv + vec2(texel.x, 0.0));
  vec3 pU = viewPos(dU, uv + vec2(0.0, texel.y));
  vec3 pL = viewPos(dL, uv - vec2(texel.x, 0.0));
  vec3 pD = viewPos(dD, uv - vec2(0.0, texel.y));
  vec3 n1 = cross(pR - pC, pU - pC);
  vec3 n2 = cross(pC - pL, pC - pD);
  float e1 = abs(dR - d) + abs(dU - d);
  float e2 = abs(dL - d) + abs(dD - d);
  vec3 n = (e1 < e2) ? n1 : n2;
  float nl = length(n);
  if (nl < 1e-7) { outColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
  n /= nl;
  if (n.z < 0.0) n = -n;
  vec3 wn = normalize((uCamMat * vec4(n, 0.0)).xyz);
  vec3 wp = (uCamMat * vec4(pC, 1.0)).xyz;
  vec3 t = normalize(abs(wn.x) < 0.9 ? cross(vec3(1.0, 0.0, 0.0), wn) : cross(vec3(0.0, 1.0, 0.0), wn));
  vec3 b = cross(wn, t);
  float R = 0.45;
  float rot = ign(gl_FragCoord.xy) * 6.2831853;
  float occ = 0.0;
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 14.0);
    float a = fi * 2.39996323 + rot;
    float z = sqrt(max(0.0, 1.0 - r * r));
    vec3 sp = wp + (t * cos(a) + b * sin(a)) * r * R + wn * z * R;
    vec4 cp = uViewProj * vec4(sp, 1.0);
    if (cp.w <= 0.0) continue;
    vec2 suv = cp.xy / cp.w * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;
    float sd = texture(tDepth, suv).x;
    if (sd >= 1.0) continue;
    float sz = linZ(sd, uNearFar);
    float diff = cp.w - sz;
    occ += smoothstep(0.0, 0.05, diff) * (1.0 - smoothstep(0.0, R, diff));
  }
  float ao = clamp(1.0 - (occ / 14.0) * 0.9, 0.0, 1.0);
  outColor = vec4(ao, 0.0, 0.0, 1.0);
}
`;

const AO_BLUR_FRAG = /* glsl */`
${GLSL_MATH}
${DEPTH}
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform vec2 uNearFar;
in vec2 vUv;
out vec4 outColor;
void main() {
  float dc = linZ(texture(tDepth, vUv).x, uNearFar);
  float sum = 0.0;
  float wsum = 0.0;
  for (int i = -2; i <= 2; i++) {
    float fi = float(i);
    float af = abs(fi);
    float w = (af < 0.5) ? 0.4 : ((af < 1.5) ? 0.25 : 0.05);
    vec2 uv = vUv + uDir * uTexel * fi;
    float d = linZ(texture(tDepth, uv).x, uNearFar);
    float dw = 1.0 / (1.0 + abs(d - dc) * 30.0);
    float ww = w * dw;
    sum += texture(tAO, uv).r * ww;
    wsum += ww;
  }
  outColor = vec4(sum / max(wsum, 1e-4), 0.0, 0.0, 1.0);
}
`;

const FOG_FRAG = /* glsl */`
precision highp sampler3D;
${GLSL_MATH}
${GLSL_LIGHT}
${GLSL_FOG}
${DEPTH}
uniform sampler2D tDepth;
uniform sampler3D tNoise;
uniform mat4 uProjInv;
uniform mat4 uCamMat;
uniform vec2 uNearFar;
uniform vec3 uCamPos;
uniform float uT;
uniform float uFogMul;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec2 uv = vUv;
  float d = texture(tDepth, uv).x;
  float sceneZ = (d >= 1.0) ? 400.0 : linZ(d, uNearFar);
  vec4 clip = vec4(uv * 2.0 - 1.0, (d >= 1.0 ? 1.0 : d * 2.0 - 1.0), 1.0);
  vec4 vp = uProjInv * clip;
  vp /= vp.w;
  vec3 wp = (uCamMat * vec4(vp.xyz, 1.0)).xyz;
  vec3 ro = uCamPos;
  vec3 rd = normalize(wp - ro);
  float T = min(sceneZ, 110.0);
  float jitter = ign(gl_FragCoord.xy);
  vec3 S = vec3(0.0);
  float trans = 1.0;
  for (int i = 0; i < 30; i++) {
    float u0 = (float(i) + jitter) / 30.0;
    float u1 = (float(i + 1) + jitter) / 30.0;
    float t0 = T * u0 * u0;
    float t1 = T * u1 * u1;
    float tm = (t0 + t1) * 0.5;
    float dt = t1 - t0;
    vec3 p = ro + rd * tm;
    float h = max(p.y + 1.7, 0.0);
    float hf = 0.35 + 0.65 * exp(-h / 5.0);
    vec3 np = p * 0.045 + vec3(uT * 0.010, uT * 0.005, uT * 0.008);
    float n = texture(tNoise, np).r;
    float density = uFogDen * uFogMul * hf * (0.55 + 0.9 * n);
    float od = density * dt;
    float tr = exp(-od);
    float phase = 0.6 + 0.4 * saturate(dot(rd, normalize(vec3(0.6, 0.2, -0.8))));
    vec3 src = volAvg(p) * 9.0 * phase + uFogCol;
    S += trans * (1.0 - tr) * src;
    trans *= tr;
  }
  if (sceneZ > 110.0) {
    float fd = sceneZ - 110.0;
    float farDensity = uFogDen * uFogMul * 0.25;
    float farTrans = exp(-farDensity * fd);
    float up = smoothstep(-0.05, 0.5, rd.y);
    vec3 glow = mix(vec3(0.013, 0.010, 0.030), uFogCol * 0.5, up);
    S += trans * (1.0 - farTrans) * glow;
    trans *= farTrans;
  }
  outColor = vec4(S, trans);
}
`;

const FOG_BLUR_FRAG = /* glsl */`
${GLSL_MATH}
${DEPTH}
uniform sampler2D tFog;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uRadius;
uniform vec2 uNearFar;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 c = texture(tFog, vUv);
  float dc = linZ(texture(tDepth, vUv).x, uNearFar);
  vec2 o = uTexel * uRadius;
  vec4 n0 = texture(tFog, vUv + vec2(o.x, 0.0));
  vec4 n1 = texture(tFog, vUv - vec2(o.x, 0.0));
  vec4 n2 = texture(tFog, vUv + vec2(0.0, o.y));
  vec4 n3 = texture(tFog, vUv - vec2(0.0, o.y));
  float d0 = linZ(texture(tDepth, vUv + vec2(o.x, 0.0)).x, uNearFar);
  float d1 = linZ(texture(tDepth, vUv - vec2(o.x, 0.0)).x, uNearFar);
  float d2 = linZ(texture(tDepth, vUv + vec2(0.0, o.y)).x, uNearFar);
  float d3 = linZ(texture(tDepth, vUv - vec2(0.0, o.y)).x, uNearFar);
  float w0 = 0.15 / (1.0 + abs(d0 - dc) * 40.0);
  float w1 = 0.15 / (1.0 + abs(d1 - dc) * 40.0);
  float w2 = 0.15 / (1.0 + abs(d2 - dc) * 40.0);
  float w3 = 0.15 / (1.0 + abs(d3 - dc) * 40.0);
  vec4 sum = c * 0.4 + n0 * w0 + n1 * w1 + n2 * w2 + n3 * w3;
  float wsum = 0.4 + w0 + w1 + w2 + w3;
  outColor = sum / max(wsum, 1e-4);
}
`;

const COMP_FRAG = /* glsl */`
${GLSL_MATH}
${DEPTH}
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tAO;
uniform sampler2D tFog;
uniform vec2 uHalfRes;
uniform vec2 uNearFar;
uniform float uAO;
in vec2 vUv;
out vec4 outColor;

vec4 upsample(sampler2D tex, vec2 uv, float fullD) {
  vec2 hpx = uv * uHalfRes;
  vec2 base = floor(hpx - 0.5);
  vec2 f = hpx - 0.5 - base;
  float fd = linZ(fullD, uNearFar);
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      vec2 off = vec2(float(x), float(y));
      vec2 tuv = (base + off + 0.5) / uHalfRes;
      tuv = clamp(tuv, vec2(0.0), vec2(1.0));
      float bw = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y);
      float hd = texture(tDepth, tuv).x;
      float dw = 1.0 / (1.0 + abs(linZ(hd, uNearFar) - fd) * 40.0);
      float w = bw * dw;
      sum += texture(tex, tuv) * w;
      wsum += w;
    }
  }
  return sum / max(wsum, 1e-4);
}

void main() {
  vec3 scene = texture(tScene, vUv).rgb;
  if (!(scene.r < 1e4)) scene = vec3(0.0);
  float d = texture(tDepth, vUv).x;
  float ao = upsample(tAO, vUv, d).r;
  vec4 fog = upsample(tFog, vUv, d);
  float lum = dot(scene, vec3(0.2126, 0.7152, 0.0722));
  float aoAmt = uAO * (1.0 - smoothstep(0.35, 1.5, lum));
  float aoF = mix(1.0, ao, aoAmt);
  vec3 col = scene * aoF * fog.a + fog.rgb;
  outColor = vec4(col, 1.0);
}
`;

const DOF_PRE_FRAG = /* glsl */`
${GLSL_MATH}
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

float cocOf(float d) {
  float z = (d >= 1.0) ? 1e5 : linZ(d, uNearFar);
  float c = uAperture * (z - uFocus) / max(z, 1e-3);
  return clamp(c, -14.0, 14.0) * uScale;
}

void main() {
  vec2 o = 0.5 / uFullRes;
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  float coc = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 off = vec2(float(x), float(y)) * o;
      vec3 c = texture(tColor, vUv + off).rgb;
      float d = texture(tDepth, vUv + off).x;
      float w = 1.0 / (1.0 + max(dot(c, c), 0.0));
      sum += c * w;
      wsum += w;
      coc += cocOf(d);
    }
  }
  outColor = vec4(sum / max(wsum, 1e-4), coc / 9.0);
}
`;

const DOF_GATHER_FRAG = /* glsl */`
${GLSL_MATH}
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
  float radius = maxCoc * 0.5;
  if (radius < 0.5) { outColor = center; return; }
  vec3 sum = center.rgb;
  float wsum = 1.0;
  float rot = hash21(gl_FragCoord.xy) * 6.2831853;
  for (int i = 0; i < 36; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 36.0) * radius;
    float a = fi * 2.39996323 + rot;
    vec2 off = vec2(cos(a), sin(a)) * r;
    vec2 tuv = vUv + off * tx;
    vec4 tap = texture(tDof, tuv);
    float dFull = length(off) * 2.0;
    if (abs(tap.a) >= dFull) {
      sum += tap.rgb;
      wsum += 1.0;
    }
  }
  outColor = vec4(sum / wsum, center.a);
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
  vec3 full = texture(tFull, vUv).rgb;
  float d = texture(tDepth, vUv).x;
  float z = (d >= 1.0) ? 1e5 : linZ(d, uNearFar);
  float c = uAperture * (z - uFocus) / max(z, 1e-3);
  c = clamp(c, -14.0, 14.0) * uScale;
  float blend = smoothstep(0.6, 2.0, abs(c));
  if (blend <= 0.0) { outColor = vec4(full, 1.0); return; }
  vec3 dof = texture(tDof, vUv).rgb;
  outColor = vec4(mix(full, dof, blend), 1.0);
}
`;

const BLOOM_DOWN_FRAG = /* glsl */`
${GLSL_MATH}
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
  return c * smoothstep(1.0, 1.6, l);
}

void main() {
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 13; i++) {
    vec2 off = TAPS[i] * uTexel;
    vec3 c = texture(tInput, vUv + off).rgb;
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

const FINAL_FRAG = /* glsl */`
${GLSL_MATH}
uniform sampler2D tColor;
uniform sampler2D tBloom;
uniform vec2 uResolution;
uniform float uExposure;
uniform float uBloomAmt;
uniform float uSat;
uniform vec3 uTint;
uniform float uFade;
uniform float uT;
uniform float uScale;
uniform float uGrain;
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
  if (!(col.r < 1e4)) col = vec3(0.0);
  vec3 bl = texture(tBloom, vUv).rgb;
  col = mix(col, bl, uBloomAmt);
  col *= uExposure * uFade;
  col = aces(col);
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += uTint * 0.012 * (1.0 - smoothstep(0.0, 0.6, lum));
  lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(lum), col, uSat);
  float vig = 1.0 - 0.22 * smoothstep(0.4, 1.5, dot(q, q));
  col *= vig;
  col = srgb(col);
  float dl = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float mid = 1.0 - abs(dl * 2.0 - 1.0);
  float g = hash21(gl_FragCoord.xy + floor(uT * 24.0) * 100.0) - 0.5;
  col += g * uGrain * (0.4 + 0.6 * mid);
  float d1 = hash21(gl_FragCoord.xy + 1.0);
  float d2 = hash21(gl_FragCoord.xy + 2.0);
  col += (d1 + d2 - 1.0) / 255.0;
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const FXAA_FRAG = /* glsl */`
uniform sampler2D tInput;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 rgbNW = texture(tInput, vUv + vec2(-1.0, -1.0) * uTexel).rgb;
  vec3 rgbNE = texture(tInput, vUv + vec2( 1.0, -1.0) * uTexel).rgb;
  vec3 rgbSW = texture(tInput, vUv + vec2(-1.0,  1.0) * uTexel).rgb;
  vec3 rgbSE = texture(tInput, vUv + vec2( 1.0,  1.0) * uTexel).rgb;
  vec3 rgbM  = texture(tInput, vUv).rgb;
  vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  float lumaNW = dot(rgbNW, luma);
  float lumaNE = dot(rgbNE, luma);
  float lumaSW = dot(rgbSW, luma);
  float lumaSE = dot(rgbSE, luma);
  float lumaM  = dot(rgbM, luma);
  float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
  float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
  float nMax = max(max(lumaNW, lumaNE), max(lumaSW, lumaSE));
  if ((lumaM > 0.72 && lumaM > nMax + 0.20) ||
      (nMax > 0.72 && nMax > lumaM + 0.20 && lumaMin < 0.12)) {
    outColor = vec4(rgbM, 1.0);
    return;
  }
  if (lumaMax - lumaMin < max(0.0312, lumaMax * 0.125)) {
    outColor = vec4(rgbM, 1.0);
    return;
  }
  vec2 dir;
  dir.x = -((lumaNW + lumaNE) - (lumaSW + lumaSE));
  dir.y =  ((lumaNW + lumaSW) - (lumaNE + lumaSE));
  float dirReduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * 0.03125, 1.0 / 128.0);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, vec2(-8.0), vec2(8.0)) * uTexel;
  vec3 rgbA = 0.5 * (texture(tInput, vUv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(tInput, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 rgbB = rgbA * 0.5 + 0.25 * (texture(tInput, vUv + dir * -0.5).rgb + texture(tInput, vUv + dir * 0.5).rgb);
  float lumaB = dot(rgbB, luma);
  if (lumaB < lumaMin || lumaB > lumaMax) outColor = vec4(rgbA, 1.0);
  else outColor = vec4(rgbB, 1.0);
}
`;

export class Post {
  constructor(renderer, w, h, samples = 4) {
    this.renderer = renderer;
    this.samples = samples;
    this.w = w;
    this.h = h;
    this.camU = {
      uViewProj: { value: new THREE.Matrix4() },
      uCamMat: { value: new THREE.Matrix4() },
      uProjInv: { value: new THREE.Matrix4() },
      uNearFar: { value: new THREE.Vector2(0.1, 500) },
      uCamPos: { value: new THREE.Vector3() },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uFullRes: { value: new THREE.Vector2(1, 1) },
      uHalfRes: { value: new THREE.Vector2(1, 1) },
      uT: { value: 0 },
    };
    this.lookU = {
      uFocus: { value: 10 },
      uAperture: { value: 0 },
      uExposure: { value: 1 },
      uBloomAmt: { value: 0 },
      uFogMul: { value: 1 },
      uAO: { value: 1 },
      uSat: { value: 1 },
      uTint: { value: new THREE.Vector3(1, 1, 1) },
      uFade: { value: 1 },
      uScale: { value: 1 },
      uGrain: { value: 0.022 },
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.quad = new THREE.Mesh(g, null);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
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
    const mk = (frag, extra) => new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: frag,
      uniforms: uniforms({ ...this.camU, ...this.lookU, ...extra }),
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.matAO = mk(AO_FRAG, { tDepth: { value: null } });
    this.matAOBlur = mk(AO_BLUR_FRAG, {
      tAO: { value: null }, tDepth: { value: null },
      uTexel: { value: new THREE.Vector2(1, 1) }, uDir: { value: new THREE.Vector2(1, 0) },
    });
    this.matFog = mk(FOG_FRAG, { tDepth: { value: null }, tNoise: { value: null } });
    this.matFogBlur = mk(FOG_BLUR_FRAG, {
      tFog: { value: null }, tDepth: { value: null },
      uTexel: { value: new THREE.Vector2(1, 1) }, uRadius: { value: 1 },
    });
    this.matComp = mk(COMP_FRAG, {
      tScene: { value: null }, tDepth: { value: null }, tAO: { value: null }, tFog: { value: null },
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
    this.matFXAA = mk(FXAA_FRAG, { tInput: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) } });
  }

  setSize(w, h) {
    this.w = w;
    this.h = h;
    const old = [
      this.rtScene, this.rtAO, this.rtAO2, this.rtFog, this.rtFog2,
      this.rtComp, this.rtComp2, this.rtDofA, this.rtDofB, this.rtLDR,
      ...(this.bloomDown || []), ...(this.bloomUp || []),
    ];
    for (const rt of old) if (rt) rt.dispose();

    const hw = Math.max(1, Math.floor(w / 2));
    const hh = Math.max(1, Math.floor(h / 2));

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
    this.rtScene.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.rtScene.depthTexture.format = THREE.DepthFormat;
    this.rtScene.depthTexture.minFilter = THREE.NearestFilter;
    this.rtScene.depthTexture.magFilter = THREE.NearestFilter;

    this.rtAO = this._rt(hw, hh);
    this.rtAO2 = this._rt(hw, hh);
    this.rtFog = this._rt(hw, hh);
    this.rtFog2 = this._rt(hw, hh);
    this.rtComp = this._rt(w, h);
    this.rtComp2 = this._rt(w, h);
    this.rtDofA = this._rt(hw, hh);
    this.rtDofB = this._rt(hw, hh);
    this.rtLDR = this._rt(w, h, THREE.UnsignedByteType);

    this.bloomDown = [];
    this.bloomUp = [];
    for (let i = 0; i < 7; i++) {
      this.bloomDown.push(this._rt(Math.max(1, hw >> i), Math.max(1, hh >> i)));
    }
    for (let i = 0; i < 6; i++) {
      this.bloomUp.push(this._rt(Math.max(1, hw >> i), Math.max(1, hh >> i)));
    }
    for (const rt of [...this.bloomDown, ...this.bloomUp]) {
      rt.texture.minFilter = THREE.LinearFilter;
      rt.texture.magFilter = THREE.LinearFilter;
      rt.texture.generateMipmaps = false;
    }

    this.camU.uResolution.value.set(w, h);
    this.camU.uFullRes.value.set(w, h);
    this.camU.uHalfRes.value.set(hw, hh);
    this.lookU.uScale.value = h / 1080;

    const dt = this.rtScene.depthTexture;
    this.matAO.uniforms.tDepth.value = dt;
    this.matAOBlur.uniforms.tDepth.value = dt;
    this.matFog.uniforms.tDepth.value = dt;
    this.matFogBlur.uniforms.tDepth.value = dt;
    this.matComp.uniforms.tDepth.value = dt;
    this.matComp.uniforms.tScene.value = this.rtScene.texture;
    this.matDofPre.uniforms.tDepth.value = dt;
    this.matDofComp.uniforms.tDepth.value = dt;

    this.matAOBlur.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.matFogBlur.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.matDofFill.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.matFXAA.uniforms.uTexel.value.set(1 / w, 1 / h);

    this.fullColor = this.rtComp.texture;
    this.bloomTex = this.bloomDown[0].texture;
  }

  finish(camera, look, target = null) {
    const r = this.renderer;
    const oldAuto = r.autoClear;
    r.autoClear = false;

    U.uTime.value = look.time;
    U.uCam.value.copy(camera.position);
    U.uRes.value.set(this.w, this.h);
    U.uMirror.value = 0;

    this.camU.uT.value = look.time;
    this.camU.uCamPos.value.copy(camera.position);
    this.camU.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.camU.uCamMat.value.copy(camera.matrixWorld);
    this.camU.uProjInv.value.copy(camera.projectionMatrixInverse);
    this.camU.uNearFar.value.set(camera.near, camera.far);

    this.lookU.uFocus.value = look.focus;
    this.lookU.uAperture.value = look.aperture;
    this.lookU.uExposure.value = look.exposure;
    this.lookU.uBloomAmt.value = look.bloom;
    this.lookU.uFogMul.value = look.fog;
    this.lookU.uAO.value = look.ao;
    this.lookU.uSat.value = look.sat;
    this.lookU.uTint.value.set(look.tint[0], look.tint[1], look.tint[2]);
    this.lookU.uFade.value = look.fade;

    this._ao();
    this._fog();
    this._composite();
    this._dof();
    this._bloom();
    this._final();
    this._fxaa(target);

    r.autoClear = oldAuto;
  }

  _ao() {
    const r = this.renderer;
    this.quad.material = this.matAO;
    r.setRenderTarget(this.rtAO);
    r.render(this.quadScene, this.quadCam);

    this.quad.material = this.matAOBlur;
    this.matAOBlur.uniforms.tAO.value = this.rtAO.texture;
    this.matAOBlur.uniforms.uDir.value.set(1, 0);
    r.setRenderTarget(this.rtAO2);
    r.render(this.quadScene, this.quadCam);

    this.matAOBlur.uniforms.tAO.value = this.rtAO2.texture;
    this.matAOBlur.uniforms.uDir.value.set(0, 1);
    r.setRenderTarget(this.rtAO);
    r.render(this.quadScene, this.quadCam);
  }

  _fog() {
    const r = this.renderer;
    this.quad.material = this.matFog;
    r.setRenderTarget(this.rtFog);
    r.render(this.quadScene, this.quadCam);

    this.quad.material = this.matFogBlur;
    this.matFogBlur.uniforms.tFog.value = this.rtFog.texture;
    this.matFogBlur.uniforms.uRadius.value = 1.0;
    r.setRenderTarget(this.rtFog2);
    r.render(this.quadScene, this.quadCam);

    this.matFogBlur.uniforms.tFog.value = this.rtFog2.texture;
    this.matFogBlur.uniforms.uRadius.value = 2.0;
    r.setRenderTarget(this.rtFog);
    r.render(this.quadScene, this.quadCam);
  }

  _composite() {
    const r = this.renderer;
    this.quad.material = this.matComp;
    this.matComp.uniforms.tAO.value = this.rtAO.texture;
    this.matComp.uniforms.tFog.value = this.rtFog.texture;
    r.setRenderTarget(this.rtComp);
    r.render(this.quadScene, this.quadCam);
  }

  _dof() {
    const r = this.renderer;
    if (this.lookU.uAperture.value < 0.3) {
      this.fullColor = this.rtComp.texture;
      return;
    }
    this.quad.material = this.matDofPre;
    this.matDofPre.uniforms.tColor.value = this.rtComp.texture;
    r.setRenderTarget(this.rtDofA);
    r.render(this.quadScene, this.quadCam);

    this.quad.material = this.matDofGather;
    this.matDofGather.uniforms.tDof.value = this.rtDofA.texture;
    r.setRenderTarget(this.rtDofB);
    r.render(this.quadScene, this.quadCam);

    this.quad.material = this.matDofFill;
    this.matDofFill.uniforms.tDof.value = this.rtDofB.texture;
    r.setRenderTarget(this.rtDofA);
    r.render(this.quadScene, this.quadCam);

    this.quad.material = this.matDofComp;
    this.matDofComp.uniforms.tFull.value = this.rtComp.texture;
    this.matDofComp.uniforms.tDof.value = this.rtDofA.texture;
    r.setRenderTarget(this.rtComp2);
    r.render(this.quadScene, this.quadCam);
    this.fullColor = this.rtComp2.texture;
  }

  _bloom() {
    const r = this.renderer;
    this.quad.material = this.matBloomDown;
    let prevTex = this.fullColor;
    let prevW = this.w;
    let prevH = this.h;
    for (let i = 0; i < 7; i++) {
      const rt = this.bloomDown[i];
      this.matBloomDown.uniforms.tInput.value = prevTex;
      this.matBloomDown.uniforms.uTexel.value.set(1 / prevW, 1 / prevH);
      this.matBloomDown.uniforms.uLevel.value = i;
      r.setRenderTarget(rt);
      r.render(this.quadScene, this.quadCam);
      prevTex = rt.texture;
      prevW = rt.width;
      prevH = rt.height;
    }

    this.quad.material = this.matBloomUp;
    let upTex = this.bloomDown[6].texture;
    for (let i = 5; i >= 0; i--) {
      const rt = this.bloomUp[i];
      this.matBloomUp.uniforms.tUp.value = upTex;
      this.matBloomUp.uniforms.tDown.value = this.bloomDown[i].texture;
      this.matBloomUp.uniforms.uTexelUp.value.set(
        1 / this.bloomDown[i + 1].width, 1 / this.bloomDown[i + 1].height
      );
      this.matBloomUp.uniforms.uLevel.value = i;
      r.setRenderTarget(rt);
      r.render(this.quadScene, this.quadCam);
      upTex = rt.texture;
    }
    this.bloomTex = this.bloomUp[0].texture;
  }

  _final() {
    const r = this.renderer;
    this.quad.material = this.matFinal;
    this.matFinal.uniforms.tColor.value = this.fullColor;
    this.matFinal.uniforms.tBloom.value = this.bloomTex;
    r.setRenderTarget(this.rtLDR);
    r.render(this.quadScene, this.quadCam);
  }

  _fxaa(target) {
    const r = this.renderer;
    this.quad.material = this.matFXAA;
    this.matFXAA.uniforms.tInput.value = this.rtLDR.texture;
    r.setRenderTarget(target || null);
    r.render(this.quadScene, this.quadCam);
  }
}
