import * as THREE from '../../vendor/three.module.js';
import { clamp, damp } from '../core/math.js';
import { SKY_GLSL, makeEnv, evalTod, makeTodState, makeTodUniforms, TOD_KEYS } from './sky.js';
import { WET_GLSL } from './wet.js';
import { INTERIOR_GLSL } from './materials.js';
import { LightPool } from './lights.js';
import { HORIZON_GLSL } from './sky.js';

// ---------------------------------------------------------------------------
// Shared GLSL chunks
// ---------------------------------------------------------------------------

const FS_VERT = `
out vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const DEPTH_GLSL = `
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform mat4 uProjView;
uniform mat4 uView;
uniform vec3 uCamPos;

float linZ(float d){
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}
vec3 viewPos(float d, vec2 uv){
  vec4 clip = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec4 v = uInvProj * clip;
  return v.xyz / v.w;
}
vec3 worldPos(float d, vec2 uv){
  return (uCamWorld * vec4(viewPos(d, uv), 1.0)).xyz;
}
`;

const NORMAL_GLSL = `
vec3 reconNormal(vec2 uv, vec3 vp, vec2 texel){
  vec2 t = texel;
  vec3 pR = viewPos(texture(tDepth, uv + vec2(t.x, 0.0)).x, uv + vec2(t.x, 0.0));
  vec3 pL = viewPos(texture(tDepth, uv - vec2(t.x, 0.0)).x, uv - vec2(t.x, 0.0));
  vec3 pU = viewPos(texture(tDepth, uv + vec2(0.0, t.y)).x, uv + vec2(0.0, t.y));
  vec3 pD = viewPos(texture(tDepth, uv - vec2(0.0, t.y)).x, uv - vec2(0.0, t.y));
  vec3 n0 = cross(pR - vp, pU - vp);
  vec3 n1 = cross(pU - vp, pL - vp);
  vec3 n2 = cross(pL - vp, pD - vp);
  vec3 n3 = cross(pD - vp, pR - vp);
  vec3 n = n0;
  float b = dot(n0, n0);
  float b1 = dot(n1, n1); if (b1 > b){ n = n1; b = b1; }
  float b2 = dot(n2, n2); if (b2 > b){ n = n2; b = b2; }
  float b3 = dot(n3, n3); if (b3 > b){ n = n3; }
  n = normalize(n + vec3(1e-6));
  if (dot(n, -vp) < 0.0) n = -n;
  return n;
}
`;

// INTERIOR_GLSL is shared from materials.js (centre/half + open flags + uBoxCount).

// Soft-depth helpers consumed by fx materials through gfx.fxUniforms.
export const FX_DEPTH_GLSL = `
uniform sampler2D tDepth;
uniform vec2 uRes;
uniform float uNear;
uniform float uFar;
uniform vec3 uFogColor;
uniform float uFogDensity;

float sceneViewZ(){
  float d = texture(tDepth, gl_FragCoord.xy / uRes).x;
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}
float softFade(float viewZ, float range){
  float sz = sceneViewZ();
  return clamp((sz - viewZ) / max(range, 1e-4), 0.0, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Pass shaders
// ---------------------------------------------------------------------------

const SKY_FRAG = SKY_GLSL + `
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
in vec2 vUv;
out vec4 fragColor;
void main(){
  vec4 clip = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 v = uInvProj * clip;
  v /= v.w;
  vec3 dir = normalize((uCamWorld * vec4(v.xyz, 0.0)).xyz);
  fragColor = vec4(skyColor(dir), 1.0);
}
`;

const AO_FRAG = DEPTH_GLSL + NORMAL_GLSL + `
uniform vec2 uRes;
in vec2 vUv;
out vec4 fragColor;

float computeOcc(vec3 wp, vec3 nW, float radius, int samples){
  vec3 T = normalize(cross(abs(nW.x) < 0.9 ? vec3(0.0,1.0,0.0) : vec3(1.0,0.0,0.0), nW));
  vec3 B = cross(nW, T);
  float occ = 0.0;
  for (int i = 0; i < 10; i++){
    if (i >= samples) break;
    float fi = float(i);
    float r = radius * sqrt((fi + 0.5) / float(samples));
    float a = fi * 2.39996323;
    vec3 off = (T * cos(a) + B * sin(a)) * r + nW * (0.06 + 0.30 * r);
    vec3 sp = wp + off;
    vec4 cp = uProjView * vec4(sp, 1.0);
    vec2 suv = cp.xy / cp.w * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;
    float sd = texture(tDepth, suv).x;
    float sz = linZ(sd);
    float szp = -(uView * vec4(sp, 1.0)).z;
    float diff = szp - sz;
    occ += step(0.0, diff) * (1.0 - smoothstep(0.0, radius * 0.9, diff));
  }
  return occ / float(samples);
}

void main(){
  vec2 uv = vUv;
  float d = texture(tDepth, uv).x;
  if (d > 0.99999){ fragColor = vec4(1.0); return; }
  vec3 vp = viewPos(d, uv);
  vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
  vec2 texel = 1.0 / uRes;
  vec3 nV = reconNormal(uv, vp, texel);
  vec3 nW = normalize((uCamWorld * vec4(nV, 0.0)).xyz);
  float occN = computeOcc(wp, nW, 0.55, 10);
  float occW = computeOcc(wp, nW, 1.6, 4);
  float ao = 1.0 - occN * 0.8 - occW * 0.2;
  ao = mix(ao, 1.0, smoothstep(30.0, 80.0, linZ(d)));
  fragColor = vec4(vec3(clamp(ao, 0.0, 1.0)), 1.0);
}
`;

const AO_BLUR_FRAG = `
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 uDir;
uniform float uNear;
uniform float uFar;
in vec2 vUv;
out vec4 fragColor;
float linZ(float d){
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}
void main(){
  float d0 = texture(tDepth, vUv).x;
  float z0 = linZ(d0);
  vec4 sum = texture(tAO, vUv) * 0.4;
  float wsum = 0.4;
  for (int i = 1; i <= 2; i++){
    float fi = float(i);
    vec2 off = uDir * fi;
    float d1 = texture(tDepth, vUv + off).x;
    float z1 = linZ(d1);
    float w = exp(-abs(z1 - z0) / 1.5);
    sum += texture(tAO, vUv + off) * w;
    wsum += w;
    float d2 = texture(tDepth, vUv - off).x;
    float z2 = linZ(d2);
    float w2 = exp(-abs(z2 - z0) / 1.5);
    sum += texture(tAO, vUv - off) * w2;
    wsum += w2;
  }
  fragColor = sum / wsum;
}
`;

const REFL_FRAG = SKY_GLSL + DEPTH_GLSL + NORMAL_GLSL + INTERIOR_GLSL + WET_GLSL + `
uniform sampler2D tMain;
uniform vec2 uRes;
uniform float uTime;
in vec2 vUv;
out vec4 fragColor;

void main(){
  vec2 uv = vUv;
  float d = texture(tDepth, uv).x;
  if (d > 0.99999){ fragColor = vec4(0.0); return; }
  vec3 vp = viewPos(d, uv);
  vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
  if (wp.y > 0.22){ fragColor = vec4(0.0); return; }
  if (insideInterior(wp)){ fragColor = vec4(0.0); return; }
  vec2 texel = 1.0 / uRes;
  vec3 nV = reconNormal(uv, vp, texel);
  vec3 nW = normalize((uCamWorld * vec4(nV, 0.0)).xyz);
  if (nW.y < 0.0) nW = -nW;
  if (nW.y < 0.30){ fragColor = vec4(0.0); return; }
  float pud = puddle(wp.xz);
  float wet = uWet * (0.30 + 0.70 * pud);
  if (wet < 0.02){ fragColor = vec4(0.0); return; }
  vec3 V = normalize(wp - uCamPos);
  vec2 rp = ripple(wp.xz, uTime);
  nW = normalize(nW + vec3(rp.x, 0.0, rp.y) * 0.55);
  vec3 R = reflect(V, nW);
  R.y = abs(R.y) + 0.02;
  R = normalize(R);
  vec4 cp = uProjView * vec4(wp, 1.0);
  vec3 ndc = cp.xyz / cp.w;
  vec4 cp2 = uProjView * vec4(wp + R, 1.0);
  vec3 ndc2 = cp2.xyz / cp2.w;
  vec3 stepN = (ndc2 - ndc) / 22.0;
  vec3 p = ndc;
  vec3 pPrev = ndc;
  float stride = 1.0;
  bool hit = false;
  for (int i = 0; i < 22; i++){
    pPrev = p;
    p += stepN * stride;
    stride *= 1.06;
    vec2 suv = p.xy * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) break;
    float sd = texture(tDepth, suv).x;
    float sz = linZ(sd);
    float pz = linZ(p.z * 0.5 + 0.5);
    if (sz < pz - 0.03 && sz > pz - 0.9){ hit = true; break; }
  }
  if (hit){
    vec3 a = pPrev, b = p;
    for (int k = 0; k < 4; k++){
      vec3 m = (a + b) * 0.5;
      vec2 suv = m.xy * 0.5 + 0.5;
      float sd = texture(tDepth, suv).x;
      float sz = linZ(sd);
      float mz = linZ(m.z * 0.5 + 0.5);
      if (sz < mz - 0.03) b = m; else a = m;
    }
    p = b;
  }
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-V, nW), 0.0), 5.0);
  /* Puddles are capped at 60 % reflection: at full strength a shaded puddle
     mirrors the bright zenith as a hard blue patch that reads as a hole in
     the asphalt. Damp asphalt keeps its old 0.35. */
  float surf = pud > 0.5 ? 0.60 : 0.35;
  float strength = fres * surf * wet;
  vec3 reflCol;
  if (hit){
    vec2 suv = clamp(p.xy * 0.5 + 0.5, 0.002, 0.998);
    reflCol = texture(tMain, suv).rgb;
    float edge = smoothstep(0.0, 0.06, suv.x) * smoothstep(1.0, 0.94, suv.x)
               * smoothstep(0.0, 0.06, suv.y) * smoothstep(1.0, 0.94, suv.y);
    float distFade = 1.0 - smoothstep(0.4, 1.0, length(p.xy - ndc.xy));
    strength *= edge * distFade;
  } else {
    reflCol = skyColor(R);
    strength *= 0.5;
  }
  strength *= 1.0 - smoothstep(25.0, 70.0, length(wp - uCamPos));
  /* Desaturate the reflected sky by 40 %: a shaded puddle should read as
     wet grey asphalt, not as a blue decal. */
  float rl = dot(reflCol, vec3(0.2126, 0.7152, 0.0722));
  reflCol = mix(reflCol, vec3(rl), 0.40);
  fragColor = vec4(max(reflCol, vec3(0.0)), clamp(strength, 0.0, 1.0));
}
`;

const REFL_BLUR_FRAG = DEPTH_GLSL + WET_GLSL + `
uniform sampler2D tRefl;
uniform vec2 uDir;
in vec2 vUv;
out vec4 fragColor;
void main(){
  float d = texture(tDepth, vUv).x;
  vec3 wp = worldPos(d, vUv);
  float pud = puddle(wp.xz);
  float wide = mix(2.5, 0.6, pud);
  vec4 sum = texture(tRefl, vUv) * 0.4;
  float wsum = 0.4;
  for (int i = 1; i <= 2; i++){
    float fi = float(i);
    vec2 off = uDir * fi * wide;
    float w = 0.2 / fi;
    sum += texture(tRefl, vUv + off) * w;
    sum += texture(tRefl, vUv - off) * w;
    wsum += w * 2.0;
  }
  fragColor = sum / wsum;
}
`;

const FOG_FRAG = SKY_GLSL + DEPTH_GLSL + INTERIOR_GLSL + `
uniform float uTime;
uniform float uFogMaxDist;
uniform int uFogSteps;
uniform sampler2D uSunShadowMap;
uniform mat4 uSunShadowMat;
uniform float uSunShadowPacked;
uniform float uSunShadowOn;
uniform vec2 uSunShadowTexel;
uniform vec3 uSunColor;
uniform vec4 uFogLights[6];
uniform vec4 uFogLightCol[6];
uniform int uFogLightN;
uniform vec3 uTorchPos;
uniform vec3 uTorchDir;
uniform float uTorchCosOuter;
uniform float uTorchCosInner;
uniform float uTorchIntensity;
uniform float uTorchRange;
uniform float uTorchOn;
in vec2 vUv;
out vec4 fragColor;

float unpackRGBAToDepth(vec4 v){
  return dot(v, (255.0 / 256.0) / vec4(16777216.0, 65536.0, 256.0, 1.0));
}
float ign(vec2 p){
  return fract(52.9829189 * fract(0.06711056 * p.x + 0.00583715 * p.y));
}
float hash31(vec3 p){
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 p){
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0,0.0,0.0));
  float n010 = hash31(i + vec3(0.0,1.0,0.0));
  float n110 = hash31(i + vec3(1.0,1.0,0.0));
  float n001 = hash31(i + vec3(0.0,0.0,1.0));
  float n101 = hash31(i + vec3(1.0,0.0,1.0));
  float n011 = hash31(i + vec3(0.0,1.0,1.0));
  float n111 = hash31(i + vec3(1.0,1.0,1.0));
  return mix(mix(mix(n000,n100,f.x), mix(n010,n110,f.x), f.y),
             mix(mix(n001,n101,f.x), mix(n011,n111,f.x), f.y), f.z);
}
float fogDensity(vec3 p){
  float h = max(p.y, 0.0);
  float sigma = uFogDensity * exp(-h / 6.0);
  float n = noise3(p * 0.09 + vec3(uTime * 0.03, uTime * 0.012, uTime * 0.02));
  sigma *= 0.7 + 0.6 * n;
  /* Storm may thicken the air by at most 30 %: past that the whole frame
     whites out and the street reads as soup. Wet is already folded into
     uFogDensity by the keyframe table, so it is not added here. */
  sigma *= 1.0 + 0.30 * clamp(uStorm, 0.0, 1.0);
  if (insideInterior(p)) sigma *= 0.25;
  return sigma;
}
float sunShadow(vec3 wp){
  if (uSunShadowOn < 0.5) return 1.0;
  vec4 sc = uSunShadowMat * vec4(wp, 1.0);
  vec3 scn = sc.xyz / sc.w;
  if (scn.x < 0.0 || scn.x > 1.0 || scn.y < 0.0 || scn.y > 1.0 || scn.z > 1.0) return 1.0;
  float occ = 0.0;
  for (int x = -1; x <= 1; x += 2){
    for (int y = -1; y <= 1; y += 2){
      vec2 o = vec2(float(x), float(y)) * uSunShadowTexel;
      vec4 s = texture(uSunShadowMap, scn.xy + o);
      float sd = uSunShadowPacked > 0.5 ? unpackRGBAToDepth(s) : s.x;
      occ += step(scn.z - 0.002, sd);
    }
  }
  return occ * 0.25;
}
float hg(float cosT, float g){
  float g2 = g * g;
  return (1.0 - g2) / (12.56637 * pow(max(1.0 + g2 - 2.0 * g * cosT, 1e-4), 1.5));
}
  vec3 pointFog(vec3 ro, vec3 rd, float t0, float t1, vec3 lp, vec3 lc, float radius, float sigma){
    vec3 toL = lp - ro;
    float tca = dot(toL, rd);
    float d2 = max(dot(toL, toL) - tca * tca, 0.09);
    float d = sqrt(d2);
    float u0 = max(t0, tca - radius) - tca;
    float u1 = min(t1, tca + radius) - tca;
    if (u1 <= u0) return vec3(0.0);
    float ang = (atan(u1 / d) - atan(u0 / d)) / d;
    float trans = exp(-sigma * max(tca, 0.0));
    /* A street fire or lamp the camera is standing next to has almost its whole
       scattering chord inside the view ray, so the analytic integral returns a
       huge flat beige blob in one corner. Fade the source out over the last 3 m
       and hard-clamp the contribution: a near light may light the air it stands
       in, never white out the frame. */
    float camD = length(toL);
    float nearFade = smoothstep(0.6, 3.0, camD);
    if (nearFade < 0.002) return vec3(0.0);
    /* The in-scattered radiance of a lamp is lc * ang, and it only exists
       because there is something to scatter: the coefficient is the fog
       density. Without that factor six lamps add ~0.9 of beige over the whole
       frame in every scene that has lamps lit. */
    vec3 c = lc * ang * trans * nearFade * (uFogDensity * 1.6);
    float cm = max(max(c.r, c.g), c.b);
    if (cm > 0.05) c *= 0.05 / cm;
    return c;
  }
vec3 torchFog(vec3 ro, vec3 rd, float t0, float t1, float sigma){
  if (uTorchOn < 0.5) return vec3(0.0);
  vec3 sum = vec3(0.0);
  float len = t1 - t0;
  for (int i = 0; i < 4; i++){
    float t = t0 + len * (float(i) + 0.5) / 4.0;
    vec3 p = ro + rd * t;
    vec3 toP = p - uTorchPos;
    float dist = length(toP);
    if (dist > uTorchRange) continue;
    float c = dot(toP / max(dist, 1e-4), uTorchDir);
    float cone = smoothstep(uTorchCosOuter, uTorchCosInner, c);
    float atten = uTorchIntensity * cone / (1.0 + dist * dist * 0.02);
    sum += atten * exp(-sigma * t);
  }
  /* Same scattering coefficient as pointFog: the cone integral is a solid
     angle, not a radiance, so it has to be scaled by what is in the air. */
  return sum * len * 0.25 * 0.012 * (uFogDensity * 1.6);
}

void main(){
  vec2 uv = vUv;
  float d = texture(tDepth, uv).x;
  float z = linZ(d);
  float maxDist = min(uFogMaxDist, z);
  if (maxDist < 0.5){ fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 wp = worldPos(d, uv);
  vec3 rd = normalize(wp - uCamPos);
  float jitter = ign(gl_FragCoord.xy);
  float stepLen = maxDist / float(uFogSteps);
  float t = jitter * stepLen;
  vec3 sum = vec3(0.0);
  float trans = 1.0;
  float cosT = dot(rd, uLightDir);
  /* Phase: half isotropic, half HG(0.6). The old HG(0.76) put 2.4 into the
     forward lobe, so looking down the street at sunset multiplied the whole
     60 m column by a near-sun phase and turned the frame orange-white. */
  float phase = mix(1.0 / 12.56637, hg(cosT, 0.6), 0.5);
  /* In-scattered sun is scaled right down: a glow around the disc and visible
     shafts are wanted, not a 3.0 additive wash. The extra 0.5 keeps the
     forward-scatter lobe from stacking with the ambient inscatter term when
     the camera looks straight down the sun axis. */
  vec3 sunIn = uSunColor * phase * 0.35 * 0.5;
  /* Ambient inscatter is the keyframe fog colour at 0.6, not the full sky
     radiance: the sky term alone was enough to lift shaded geometry to grey
     and it double-counted the horizon glow. */
  vec3 ambIn = uFogColor * 0.6;
  vec3 lightSum = vec3(0.0);
  for (int k = 0; k < 6; k++){
    if (k >= uFogLightN) break;
    lightSum += pointFog(uCamPos, rd, 0.0, maxDist, uFogLights[k].xyz, uFogLightCol[k].rgb, uFogLights[k].w, 0.012);
  }
  vec3 torchIn = torchFog(uCamPos, rd, 0.0, maxDist, 0.012);
  float torchM = max(max(torchIn.r, torchIn.g), torchIn.b);
  if (torchM > 0.05) torchIn *= 0.05 / torchM;
  /* All local emitters together share one budget. Per-lamp clamps alone still
     let six lamps stack to 0.30, which is a white frame. */
  float lampM = max(max(lightSum.r, lightSum.g), lightSum.b);
  if (lampM > 0.10) lightSum *= 0.10 / lampM;
  lightSum += torchIn;
  lampM = max(max(lightSum.r, lightSum.g), lightSum.b);
  if (lampM > 0.10) lightSum *= 0.10 / lampM;
  /* Near-field extinction is what makes the first 25 m read as clear air
     instead of soup: the day key's density is already low, but the height
     falloff stacks the whole near column on top of itself. */
  float nearFade = smoothstep(2.0, 26.0, t);
  for (int i = 0; i < 14; i++){
    if (i >= uFogSteps) break;
    vec3 p = uCamPos + rd * t;
    float sigma = fogDensity(p) * nearFade;
    float atten = exp(-sigma * stepLen);
    float sh = sunShadow(p);
    vec3 L = sunIn * sh + ambIn;
    sum += trans * L * (1.0 - atten);
    trans *= atten;
    t += stepLen;
    nearFade = smoothstep(2.0, 26.0, t);
  }
  /* Soft ceiling on the accumulated inscatter: x / (1 + x / 0.35) asymptotes
     at 0.35, so no matter how long the ray or how bright the key, the fog can
     never add more than a third of a stop of light. Objects at 30 m keep
     ~80 % of their contrast and the sun stays a glow instead of a white-out. */
  sum = sum / (vec3(1.0) + sum / 0.35);
  sum += lightSum;
  fragColor = vec4(max(sum, vec3(0.0)), trans);
}
`;

const BILAT_UP_FRAG = `
uniform sampler2D tSrc;
uniform sampler2D tDepth;
uniform vec2 uSrcTexel;
uniform float uNear;
uniform float uFar;
in vec2 vUv;
out vec4 fragColor;
float bilLinZ(float d){
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}
void main(){
  vec2 uv = vUv;
  float d0 = texture(tDepth, uv).x;
  float z0 = bilLinZ(d0);
  float zc = max(z0, 0.1);
  vec2 f = uv / uSrcTexel - 0.5;
  vec2 i0 = floor(f);
  vec2 fr = f - i0;
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int y = 0; y <= 1; y++){
    for (int x = 0; x <= 1; x++){
      vec2 off = vec2(float(x), float(y));
      vec2 luv = (i0 + off + 0.5) * uSrcTexel;
      float d1 = texture(tDepth, luv).x;
      float z1 = bilLinZ(d1);
      float bw = (x == 0 ? 1.0 - fr.x : fr.x) * (y == 0 ? 1.0 - fr.y : fr.y);
      float w = bw * exp(-abs(z1 - z0) / (0.05 * zc));
      sum += texture(tSrc, luv) * w;
      wsum += w;
    }
  }
  if (wsum < 1e-4){
    vec2 nuv = (floor(f) + 0.5) * uSrcTexel;
    sum = texture(tSrc, nuv);
    wsum = 1.0;
  }
  fragColor = sum / wsum;
}
`;

const COMP_FRAG = `
uniform sampler2D tMain;
uniform sampler2D tAO;
uniform sampler2D tRefl;
uniform sampler2D tFog;
in vec2 vUv;
out vec4 fragColor;
void main(){
  vec2 uv = vUv;
  vec3 col = texture(tMain, uv).rgb;
  float ao = texture(tAO, uv).r;
  ao = mix(1.0, ao, 0.8);
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  ao = mix(ao, 1.0, smoothstep(2.0, 8.0, lum) * 0.5);
  col *= ao;
  vec4 refl = texture(tRefl, uv);
  col += refl.rgb * refl.a;
  vec4 fog = texture(tFog, uv);
  col = col * fog.a + fog.rgb;
  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

const CINEMA_FRAG = DEPTH_GLSL + `
uniform sampler2D tColor;
uniform mat4 uPrevProjView;
uniform float uDof;
uniform float uFocus;
uniform float uMotionBlur;
uniform float uMaxRadius;
in vec2 vUv;
out vec4 fragColor;
void main(){
  vec2 uv = vUv;
  float d = texture(tDepth, uv).x;
  vec3 vp = viewPos(d, uv);
  vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
  vec4 prevClip = uPrevProjView * vec4(wp, 1.0);
  vec2 prevUv = prevClip.xy / prevClip.w * 0.5 + 0.5;
  vec2 motion = (uv - prevUv) * uMotionBlur;
  float ml = length(motion);
  if (ml > 0.05) motion *= 0.05 / ml;
  vec3 mb = vec3(0.0);
  for (int i = 0; i < 8; i++){
    float fi = float(i) / 7.0 - 0.5;
    mb += texture(tColor, clamp(uv + motion * fi, 0.001, 0.999)).rgb;
  }
  mb /= 8.0;
  float z = linZ(d);
  // Normalise defocus by the fragment's own depth.  The old focus-relative
  // formula gave full blur to everything past 2 * focus, making a 4 m enemy
  // unreadable with a 2 m focus.  A 12 % depth dead zone keeps the subject
  // sharp; near field is slightly gentler than far field.
  float coc = clamp((abs(z - uFocus) / max(z, 0.1) - 0.12) * 0.55, 0.0, 1.0);
  if (z < uFocus) coc *= 0.7;
  coc *= uDof;
  float radius = coc * uMaxRadius;
  vec3 dof = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 16; i++){
    float fi = float(i);
    float a = fi * 2.39996323;
    float r = sqrt((fi + 0.5) / 16.0) * radius;
    vec2 off = vec2(cos(a), sin(a)) * r;
    vec2 suv = clamp(uv + off, 0.001, 0.999);
    float sd = texture(tDepth, suv).x;
    float sz = linZ(sd);
    float w = 1.0;
    if (sz < z - 0.5) w = 0.15;
    dof += texture(tColor, suv).rgb * w;
    wsum += w;
  }
  dof /= wsum;
  vec3 col = mix(mb, dof, clamp(uDof, 0.0, 1.0));
  fragColor = vec4(col, 1.0);
}
`;

const BLOOM_DOWN0_FRAG = `
uniform sampler2D tInput;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 fragColor;
vec3 karis(vec3 c){
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c / (1.0 + l);
}
void main(){
  vec2 t = uTexel;
  vec3 s = vec3(0.0);
  s += karis(texture(tInput, vUv + vec2(-1.0, 0.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2( 1.0, 0.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2( 0.0,-1.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2( 0.0, 1.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2(-1.0,-1.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2( 1.0,-1.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2(-1.0, 1.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2( 1.0, 1.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2(-2.0, 0.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2( 2.0, 0.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2( 0.0,-2.0) * t).rgb);
  s += karis(texture(tInput, vUv + vec2( 0.0, 2.0) * t).rgb);
  s += karis(texture(tInput, vUv).rgb);
  s /= 13.0;
  float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
  s *= (1.0 + l);
  fragColor = vec4(max(s, vec3(0.0)), 1.0);
}
`;

const BLOOM_DOWN_FRAG = `
uniform sampler2D tInput;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 fragColor;
void main(){
  vec2 t = uTexel;
  vec3 s = texture(tInput, vUv + vec2(-0.5,-0.5) * t).rgb
         + texture(tInput, vUv + vec2( 0.5,-0.5) * t).rgb
         + texture(tInput, vUv + vec2(-0.5, 0.5) * t).rgb
         + texture(tInput, vUv + vec2( 0.5, 0.5) * t).rgb;
  fragColor = vec4(s * 0.25, 1.0);
}
`;

const BLOOM_UP_FRAG = `
uniform sampler2D tInput;
uniform sampler2D tBase;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 fragColor;
void main(){
  vec2 t = uTexel;
  vec3 s = texture(tInput, vUv + vec2(-0.5,-0.5) * t).rgb
         + texture(tInput, vUv + vec2( 0.5,-0.5) * t).rgb
         + texture(tInput, vUv + vec2(-0.5, 0.5) * t).rgb
         + texture(tInput, vUv + vec2( 0.5, 0.5) * t).rgb;
  s *= 0.25;
  vec3 base = texture(tBase, vUv).rgb;
  fragColor = vec4(base + s, 1.0);
}
`;

const STREAK_FRAG = `
uniform sampler2D tInput;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 fragColor;
void main(){
  vec2 t = uTexel;
  vec3 s = texture(tInput, vUv).rgb * 0.227027;
  s += texture(tInput, vUv + vec2(1.0,0.0) * t).rgb * 0.1945946;
  s += texture(tInput, vUv - vec2(1.0,0.0) * t).rgb * 0.1945946;
  s += texture(tInput, vUv + vec2(2.0,0.0) * t).rgb * 0.1216216;
  s += texture(tInput, vUv - vec2(2.0,0.0) * t).rgb * 0.1216216;
  s += texture(tInput, vUv + vec2(3.0,0.0) * t).rgb * 0.054054;
  s += texture(tInput, vUv - vec2(3.0,0.0) * t).rgb * 0.054054;
  s += texture(tInput, vUv + vec2(4.0,0.0) * t).rgb * 0.016216;
  s += texture(tInput, vUv - vec2(4.0,0.0) * t).rgb * 0.016216;
  fragColor = vec4(s, 1.0);
}
`;

const FINAL_FRAG = `
uniform sampler2D tBase;
uniform sampler2D tBloom;
uniform sampler2D tWarm;
uniform sampler2D tStreak;
uniform vec2 uTexel;
uniform vec2 uRes;
uniform float uExposure;
uniform float uTime;
uniform float uFrame;
uniform float uHurt;
uniform float uFade;
uniform float uLetterbox;
uniform float uChromatic;
uniform float uSharpen;
uniform float uGrain;
uniform float uSaturation;
uniform float uContrast;
in vec2 vUv;
out vec4 fragColor;

float hash12(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
/* Narkowicz ACES with a lifted toe: the stock curve's 0.03/0.14 offsets crush
   the first stop so hard that a 1:4.5 colour ratio becomes 1:45 and every muted
   albedo reads as neon. Raising the toe keeps linear 0.01 at ~0.011 while the
   shoulder is unchanged. */
vec3 toneMap(vec3 c){
  c = max(c, vec3(0.0));
  vec3 a = c * (2.51 * c + 0.09);
  vec3 b = c * (2.43 * c + 0.69) + 0.14;
  return clamp(a / b, 0.0, 1.0);
}
/* Hue-preserving composite: the per-channel curve above is what kills muted
   colours, so the bulk of the response is driven by luminance only and the
   original chroma ratio is restored, then re-mixed with the per-channel result
   for a little filmic colour roll-off. */
vec3 toneMapHue(vec3 c){
  c = max(c, vec3(0.0));
  vec3 pc = toneMap(c);
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float Lt = toneMap(vec3(L)).x;
  vec3 lc = c * (Lt / max(L, 1e-4));
  float lmax = max(lc.r, max(lc.g, lc.b));
  lc = lc / max(1.0, lmax);
  return mix(lc, pc, 0.35);
}
/* Black point. The lifted toe below already keeps the darkest shade off the
   floor, so the pivot is much lower than it used to be: 0.06 pulled the whole
   bottom 1 % of the histogram down to 0.02 and that is what turned shaded
   asphalt and enemies into silhouettes. 0.012 -> 0.006 only deepens true
   blacks; everything above ~0.02 is untouched. */
vec3 blackPoint(vec3 c){
  const float PIV = 0.012;
  const float OUT = 0.006;
  vec3 lo = c * (OUT / PIV);
  vec3 hi = OUT + (c - PIV) * ((1.0 - OUT) / (1.0 - PIV));
  return clamp(mix(lo, hi, smoothstep(PIV * 0.55, PIV * 1.45, c)), 0.0, 1.0);
}
/* Toe lift. The Narkowicz curve above still floors out near 0.03 for the
   darkest lit shade, so a linear 0.02 came back at sRGB ~0.10 and read as
   black. This adds a soft shoulder under the pivot: linear 0.02 now lands at
   sRGB ~0.19, which is the "shade is clearly readable" floor, while the
   shoulder and everything above mid-grey are unchanged. */
vec3 liftToe(vec3 c){
  const float PIV = 0.10;
  const float OUT = 0.030;
  vec3 lo = c * (OUT / PIV);
  vec3 hi = OUT + (c - PIV) * ((1.0 - OUT) / (1.0 - PIV));
  return clamp(mix(lo, hi, smoothstep(PIV * 0.55, PIV * 1.45, c)), 0.0, 1.0);
}
vec3 toSRGB(vec3 c){
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0/2.4)) - 0.055, step(0.0031308, c));
}
void main(){
  vec2 uv = vUv;
  vec2 ca = (uv - 0.5) * uChromatic;
  vec3 base;
  base.r = texture(tBase, uv + ca).r;
  base.g = texture(tBase, uv).g;
  base.b = texture(tBase, uv - ca).b;
  vec3 blur = (texture(tBase, uv + vec2(uTexel.x, 0.0)).rgb
             + texture(tBase, uv - vec2(uTexel.x, 0.0)).rgb
             + texture(tBase, uv + vec2(0.0, uTexel.y)).rgb
             + texture(tBase, uv - vec2(0.0, uTexel.y)).rgb) * 0.25;
  base = max(base + (base - blur) * uSharpen, vec3(0.0));
  vec3 bloom = texture(tBloom, uv).rgb;
  vec3 warm = texture(tWarm, uv).rgb;
  vec3 streak = texture(tStreak, uv).rgb;
  vec3 col = base + bloom * 0.06 + warm * vec3(1.0, 0.72, 0.42) * 0.035 + streak * vec3(1.0, 0.85, 0.6) * 0.03;
  col *= uExposure;
  col = toneMapHue(col);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 shadowTint = vec3(0.98, 1.0, 1.02);
  vec3 highTint = vec3(1.05, 1.0, 0.95);
  col *= mix(shadowTint, highTint, smoothstep(0.0, 1.0, l));
  col = col * 0.985 + 0.004; // tiny lift so only small areas hit true black
  l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSaturation);
  col = blackPoint(col);
  col = liftToe(col);
  /* contrast is applied AFTER the sRGB transfer as a smooth S-curve that can
     never clip: c = mix(c, c*c*(3-2c), amt). uContrast 1.12 -> amt 0.216. */
  col = toSRGB(clamp(col, 0.0, 1.0));
  float cAmt = clamp((uContrast - 1.0) * 1.8, 0.0, 0.6);
  col = mix(col, col * col * (3.0 - 2.0 * col), cAmt);
  col = clamp(col, 0.0, 1.0);
  vec2 q = uv - 0.5;
  float vig = 1.0 - dot(q, q) * 0.45;
  col *= clamp(vig, 0.0, 1.0);
  if (uHurt > 0.001){
    float pulse = 0.5 + 0.5 * sin(uTime * 8.0);
    float hv = smoothstep(0.15, 0.75, length(q) * 1.4) * uHurt * (0.6 + 0.4 * pulse);
    float gl = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(gl), uHurt * 0.5);
    col = mix(col, vec3(0.55, 0.02, 0.02), hv * 0.8);
  }
  float bar = uLetterbox * 0.15;
  if (uv.y < bar || uv.y > 1.0 - bar) col = vec3(0.0);
  col *= (1.0 - uFade);
  float g = hash12(gl_FragCoord.xy + uFrame * 0.1);
  col += (g - 0.5) * uGrain;
  float d1 = hash12(gl_FragCoord.xy) - 0.5;
  float d2 = hash12(gl_FragCoord.xy + 17.0) - 0.5;
  col += (d1 + d2) / 255.0;
  fragColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Scratch
// ---------------------------------------------------------------------------
const _fwd = new THREE.Vector3();
const _focus = new THREE.Vector3();
const _v = new THREE.Vector3();
const _delta = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _lx = new THREE.Vector3();
const _ly = new THREE.Vector3();
const _lz = new THREE.Vector3();
const _viewMat = new THREE.Matrix4();
const _worldMat = new THREE.Matrix4();
const _torchPos = new THREE.Vector3();
const _torchTgt = new THREE.Vector3();
const _torchDir = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Gfx
// ---------------------------------------------------------------------------
export class Gfx {
  constructor(renderer, quality = 'high', opts = {}){
    this.renderer = renderer;
    this.quality = quality;
    this.width = 2;
    this.height = 2;
    this.scale = 1;
    this._appliedScale = -1;
    this.msaa = opts.msaa !== undefined ? opts.msaa : (quality === 'high' ? 4 : quality === 'medium' ? 2 : 0);
    this.aoEnabled = quality !== 'low';

    this.flash = 0;
    this.storm = 0;
    this.wet = 1;
    this.rain = 0;
    this.exposure = 1.0;
    this.tod = 0;
    this._todTarget = 0;
    this._todState = makeTodState();
    this.envMaps = [];
    this._envKey = -1;
    this._pmrem = null;
    this.hurt = 0;
    this.fade = 0;
    this.cinema = { dof: 0, focus: 12, motionBlur: 0, letterbox: 0 };
    this.cutHistory = true; // true = the camera was cut, so there is no valid previous frame
    this.target = null;
    this._eyeAdapt = 1;
    this._frame = 0;
    this._ready = false;

    this.shared = {
      uTime: { value: 0 },
      uWet: { value: 1 },
      uFlash: { value: 0 },
      uStorm: { value: 0 },
      uBoxA: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) },
      uBoxB: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) },
      uBoxCount: { value: 0 }
    };
    Object.assign(this.shared, makeTodUniforms());

    this.fxUniforms = {
      tDepth: { value: null },
      uRes: { value: new THREE.Vector2(2, 2) },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uFogColor: { value: new THREE.Color(0.16, 0.175, 0.195) },
      uFogDensity: { value: 0.012 }
    };

    this.U = {
      tDepth: { value: null },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uInvProj: { value: new THREE.Matrix4() },
      uCamWorld: { value: new THREE.Matrix4() },
      uProjView: { value: new THREE.Matrix4() },
      uView: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uRes: { value: new THREE.Vector2(2, 2) },
      uTexel: { value: new THREE.Vector2(1, 1) },
      uTime: this.shared.uTime,
      uWet: this.shared.uWet,
      uFlash: this.shared.uFlash,
      uStorm: this.shared.uStorm,
      uBoxA: this.shared.uBoxA,
      uBoxB: this.shared.uBoxB,
      uBoxCount: this.shared.uBoxCount
    };
    Object.assign(this.U, this.shared);

    // fullscreen triangle
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.fsGeo = geo;
    this.fsMesh = new THREE.Mesh(geo, null);
    this.fsMesh.frustumCulled = false;
    this.fsScene = new THREE.Scene();
    this.fsScene.add(this.fsMesh);
    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    this.whiteTex.needsUpdate = true;

    this._pmrem = new THREE.PMREMGenerator(renderer);
    this._bakeEnv(0);
    this.env = this.envMaps[0];
    if (quality !== 'low') {
      for (let i = 1; i < TOD_KEYS.length; i++) this._bakeEnv(i);
    }

    this._setupLights();
    this.setTimeOfDay(0);
    this._buildMaterials();
    this._resize();
  }

  // -- setup ---------------------------------------------------------------
  _setupLights(){
    const q = this.quality;
    const shadowSize = q === 'high' ? 3072 : q === 'medium' ? 2048 : 1024;

    this.sun = new THREE.DirectionalLight(0xffc58a, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    /* The street canyon is 21 m wide and the houses are 18-22 m tall, so the
       ortho box has to be tall enough to hold a full house height plus the
       45 m of street we care about, and deep enough that a 120 m light
       distance still puts the far house inside the frustum. */
    const sc = this.sun.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 60; sc.bottom = -60; sc.near = 1; sc.far = 400;
    sc.updateProjectionMatrix();
    /* Contact shadows under feet and car chassis: bias small enough that a
       2 cm gap does not open up, normalBias 0.03 keeps the shadow attached
       to the geometry that casts it. */
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2;
    this.sun.target = new THREE.Object3D();

    this.hemi = new THREE.HemisphereLight(0x7f93a8, 0x2b2723, 0.26);
    this.flashLight = new THREE.DirectionalLight(0xbfd4ff, 0);

    /* Moon key. It is the only light at night that gives a character a lit
       side and a shadow side, so it has to be a real directional with a
       shadow map and it has to come from behind-left of the player: the sun
       key is parked at the moon direction by _applyTod once the sun sets, and
       this one is offset from it so the two never fight. */
    this.moonKey = new THREE.DirectionalLight(0xa8c4ff, 0);
    this.moonKey.castShadow = q !== 'low';
    this.moonKey.shadow.mapSize.set(2048, 2048);
    const mc = this.moonKey.shadow.camera;
    mc.left = -30; mc.right = 30; mc.top = 40; mc.bottom = -40; mc.near = 1; mc.far = 300;
    mc.updateProjectionMatrix();
    this.moonKey.shadow.bias = -0.0004;
    this.moonKey.shadow.normalBias = 0.04;
    this.moonKey.shadow.radius = 2;
    this.moonKey.target = new THREE.Object3D();

    this.flashlight = new THREE.SpotLight(0xfff0d8, 0, 45, Math.PI / 7, 0.55, 1.6);
    this.flashlight.castShadow = q !== 'low';
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.camera.near = 0.3;
    this.flashlight.shadow.camera.far = 45;
    this.flashlight.shadow.bias = -0.0005;
    this.flashlight.shadow.normalBias = 0.02;
    this.flashlight.target = new THREE.Object3D();
    this.flashlight.visible = false;

    this._lightPoolN = q === 'high' ? 8 : q === 'medium' ? 6 : 4;
  }

  _mat(frag, uniforms){
    return new THREE.ShaderMaterial({
      uniforms: Object.assign({}, this.U, uniforms),
      vertexShader: FS_VERT,
      fragmentShader: frag,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      glslVersion: THREE.GLSL3
    });
  }

  _buildMaterials(){
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({
        uInvProj: this.U.uInvProj,
        uCamWorld: this.U.uCamWorld,
        uSkyTime: this.shared.uTime,
        uFlash: this.shared.uFlash,
        uStorm: this.shared.uStorm
      }, this.shared),
      vertexShader: FS_VERT,
      fragmentShader: SKY_FRAG,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      glslVersion: THREE.GLSL3
    });

    this.aoMat = this._mat(AO_FRAG, {});
    this.aoBlurMat = this._mat(AO_BLUR_FRAG, { tAO: { value: null }, uDir: { value: new THREE.Vector2() } });

    this.reflMat = this._mat(REFL_FRAG, {
      tMain: { value: null },
      uSkyTime: this.shared.uTime
    });
    this.reflBlurMat = this._mat(REFL_BLUR_FRAG, { tRefl: { value: null }, uDir: { value: new THREE.Vector2() } });

    this.fogMat = this._mat(FOG_FRAG, {
      uSkyTime: this.shared.uTime,
      uSunShadowMap: { value: null },
      uSunShadowMat: { value: new THREE.Matrix4() },
      uSunShadowPacked: { value: 1 },
      uSunShadowOn: { value: 0 },
      uSunShadowTexel: { value: new THREE.Vector2(1, 1) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uFogLights: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
      uFogLightCol: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
      uFogLightN: { value: 0 },
      uTorchPos: { value: new THREE.Vector3() },
      uTorchDir: { value: new THREE.Vector3(0, 0, 1) },
      uTorchCosOuter: { value: 0.9 },
      uTorchCosInner: { value: 0.95 },
      uTorchIntensity: { value: 0 },
      uTorchRange: { value: 45 },
      uTorchOn: { value: 0 },
      uFogMaxDist: { value: 160 },
      uFogSteps: { value: 14 }
    });
    this.bilatMat = this._mat(BILAT_UP_FRAG, {
      tSrc: { value: null },
      tDepth: { value: null },
      uSrcTexel: { value: new THREE.Vector2() }
    });

    this.compMat = this._mat(COMP_FRAG, {
      tMain: { value: null }, tAO: { value: null }, tRefl: { value: null }, tFog: { value: null }
    });

    this.cinemaMat = this._mat(CINEMA_FRAG, {
      tColor: { value: null },
      uPrevProjView: { value: new THREE.Matrix4() },
      uDof: { value: 0 },
      uFocus: { value: 12 },
      uMotionBlur: { value: 0 },
      uMaxRadius: { value: 0.02 }
    });

    this.bloomDown0Mat = this._mat(BLOOM_DOWN0_FRAG, { tInput: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.bloomDownMat = this._mat(BLOOM_DOWN_FRAG, { tInput: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.bloomUpMat = this._mat(BLOOM_UP_FRAG, { tInput: { value: null }, tBase: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.streakMat = this._mat(STREAK_FRAG, { tInput: { value: null }, uTexel: { value: new THREE.Vector2() } });

    this.finalMat = this._mat(FINAL_FRAG, {
      tBase: { value: null },
      tBloom: { value: null },
      tWarm: { value: null },
      tStreak: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uRes: { value: new THREE.Vector2() },
      uExposure: { value: 1 },
      uTime: this.shared.uTime,
      uFrame: { value: 0 },
      uHurt: { value: 0 },
      uFade: { value: 0 },
      uLetterbox: { value: 0 },
      uChromatic: { value: 0.0012 },
      uSharpen: { value: 0.30 },
      uGrain: { value: 0.012 },
      uSaturation: { value: 0.80 },
      uContrast: { value: 1.12 }
    });
  }

  _setupScene(G){
    const scene = G.scene;
    this._scene = scene;
    scene.add(this.sun, this.sun.target, this.hemi, this.flashLight, this.moonKey, this.moonKey.target,
      this.flashlight, this.flashlight.target);
    scene.environment = this.env;
    scene.environmentIntensity = this._todState.envIntensity;
    this.lights = new LightPool(scene, this._lightPoolN);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this._patchHorizon(scene);
  }

  /* Ground planes are the only surfaces that end inside the view, so they are
     the only ones that get the horizon fade. Detected by a large horizontal
     extent with no (or negligible) height, which no wall or facade has. */
  _patchHorizon(scene){
    const U = this.U;
    const seen = new Set();
    scene.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const g = o.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox;
      if (!bb) return;
      const sx = bb.max.x - bb.min.x, sz = bb.max.z - bb.min.z, sy = bb.max.y - bb.min.y;
      if (sx < 40 || sz < 40 || sy > 4) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats){
        if (!m || seen.has(m) || !m.isShaderMaterial || !m.fragmentShader) continue;
        seen.add(m);
        m.uniforms.uFogColor = U.uFogColor;
        m.uniforms.uFogDensity = U.uFogDensity;
        m.fragmentShader = m.fragmentShader.replace(
          /#include <fog_fragment>/,
          '#include <fog_fragment>\n' + HORIZON_GLSL
        );
        /* HORIZON_GLSL reads vWorldPosition, which the standard vertex
           shader only defines when the material has fog or envmap enabled.
           Force it on so the varying exists. */
        if (!m.fog){ m.fog = true; m.needsUpdate = true; }
        m.needsUpdate = true;
      }
    });
  }

  // -- sizing --------------------------------------------------------------
  setSize(w, h){
    this.width = Math.max(2, Math.floor(w));
    this.height = Math.max(2, Math.floor(h));
    this._resize();
  }

  setScale(s){
    this.scale = clamp(s, 0.5, 1);
  }

  setInteriors(list){
    const n = Math.min(16, list ? list.length : 0);
    for (let i = 0; i < n; i++){
      const b = list[i];
      let minx, miny, minz, maxx, maxy, maxz;
      if (b.min && b.max){
        minx = b.min[0]; miny = b.min[1]; minz = b.min[2];
        maxx = b.max[0]; maxy = b.max[1]; maxz = b.max[2];
      } else {
        minx = b.x - b.hx; miny = b.y - b.hy; minz = b.z - b.hz;
        maxx = b.x + b.hx; maxy = b.y + b.hy; maxz = b.z + b.hz;
      }
      const cx = (minx + maxx) * 0.5, cy = (miny + maxy) * 0.5, cz = (minz + maxz) * 0.5;
      const hx = Math.max(0.01, (maxx - minx) * 0.5);
      const hy = Math.max(0.01, (maxy - miny) * 0.5);
      const hz = Math.max(0.01, (maxz - minz) * 0.5);
      this.shared.uBoxA.value[i].set(cx, cy, cz, hx);
      this.shared.uBoxB.value[i].set(hy, hz, b.openX !== undefined ? b.openX : 1, b.openZ !== undefined ? b.openZ : 1);
    }
    this.shared.uBoxCount.value = n;
  }

  _disposeTargets(){
    const list = [this.rtMain, this.rtAO, this.rtAOTmp, this.rtAOUp, this.rtRefl, this.rtReflBlur, this.rtReflUp,
      this.rtFog, this.rtFogHalf, this.rtFogUp, this.rtComposite, this.rtCinema, this.rtStreak];
    if (this.rtBloom) for (const t of this.rtBloom) list.push(t);
    if (this.rtBloomU) for (const t of this.rtBloomU) list.push(t);
    for (const t of list) if (t) t.dispose();
  }

  _resize(){
    const w = Math.max(2, Math.floor(this.width * this.scale));
    const h = Math.max(2, Math.floor(this.height * this.scale));
    this.mainW = w; this.mainH = h;
    const hw = Math.max(2, Math.floor(w / 2)), hh = Math.max(2, Math.floor(h / 2));
    const qw = Math.max(2, Math.floor(w / 4)), qh = Math.max(2, Math.floor(h / 4));
    this.aoW = hw; this.aoH = hh;
    this.reflW = hw; this.reflH = hh;
    this.fogW = qw; this.fogH = qh;
    this.baseW = w; this.baseH = h;

    this._disposeTargets();

    const hf = THREE.HalfFloatType;
    const mk = (ww, hh2) => new THREE.WebGLRenderTarget(ww, hh2, {
      type: hf, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false
    });

    const dt = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    dt.minFilter = THREE.NearestFilter;
    dt.magFilter = THREE.NearestFilter;
    this.rtMain = new THREE.WebGLRenderTarget(w, h, {
      type: hf, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthTexture: dt, depthBuffer: true, stencilBuffer: false,
      samples: this.msaa, resolveDepthBuffer: true
    });

    this.rtAO = mk(hw, hh);
    this.rtAOTmp = mk(hw, hh);
    this.rtAOUp = mk(w, h);
    this.rtRefl = mk(hw, hh);
    this.rtReflBlur = mk(hw, hh);
    this.rtReflUp = mk(w, h);
    this.rtFog = mk(qw, qh);
    this.rtFogHalf = mk(hw, hh);
    this.rtFogUp = mk(w, h);
    this.rtComposite = mk(w, h);
    this.rtCinema = mk(w, h);

    this.rtBloom = [];
    this.bloomW = []; this.bloomH = [];
    let bw = Math.max(2, Math.floor(w / 2)), bh = Math.max(2, Math.floor(h / 2));
    for (let i = 0; i < 5; i++){
      this.rtBloom.push(mk(bw, bh));
      this.bloomW.push(bw); this.bloomH.push(bh);
      bw = Math.max(2, Math.floor(bw / 2)); bh = Math.max(2, Math.floor(bh / 2));
    }
    this.rtBloomU = [];
    for (let i = 0; i < 4; i++) this.rtBloomU.push(mk(this.bloomW[i], this.bloomH[i]));
    this.rtBloomU.push(this.rtBloom[4]);

    this.rtStreak = mk(qw, qh);
    this._appliedScale = this.scale;
  }

  // -- per-frame -----------------------------------------------------------
  _updateSun(G){
    const cam = G.camera;
    const sun = this.sun;
    const ld = this._todState.lightDir;
    cam.getWorldDirection(_fwd);
    /* Centre the shadow volume 45 m ahead of the camera along the street so
       the whole visible canyon plus the next block is inside the ortho box. */
    _focus.copy(cam.position).addScaledVector(_fwd, 45);
    _focus.y = Math.max(_focus.y, 0);
    /* 120 m back along the light direction: far enough that a 22 m house at
       the near edge of the box is still in front of the light near plane,
       close enough that the depth range stays tight for bias. */
    sun.position.copy(_focus).addScaledVector(ld, 120);
    sun.target.position.copy(_focus);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();

    // light-space basis follows the current sun / moon direction
    _lz.copy(ld).normalize();
    _lx.crossVectors(_up, _lz);
    if (_lx.lengthSq() < 1e-6) _lx.set(1, 0, 0); else _lx.normalize();
    _ly.crossVectors(_lz, _lx);

    // snap to texels in light space (matches the 90 x 120 ortho box above)
    const texelX = 90 / sun.shadow.mapSize.x;
    const texelY = 120 / sun.shadow.mapSize.y;
    _viewMat.makeBasis(_lx, _ly, _lz);
    _viewMat.setPosition(
      -(_lx.x * sun.position.x + _lx.y * sun.position.y + _lx.z * sun.position.z),
      -(_ly.x * sun.position.x + _ly.y * sun.position.y + _ly.z * sun.position.z),
      -(_lz.x * sun.position.x + _lz.y * sun.position.y + _lz.z * sun.position.z)
    );
    _worldMat.makeBasis(_lx, _ly, _lz);
    _worldMat.setPosition(sun.position);
    _v.copy(_focus).applyMatrix4(_viewMat);
    _v.x = Math.round(_v.x / texelX) * texelX;
    _v.y = Math.round(_v.y / texelY) * texelY;
    _v.applyMatrix4(_worldMat);
    _delta.copy(_v).sub(_focus);
    sun.position.add(_delta);
    sun.target.position.add(_delta);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  _updateFlashlight(){
    const fl = this.flashlight;
    if (!fl.visible) return;
    fl.updateMatrixWorld();
    fl.target.updateMatrixWorld();
  }

  _updateEyeAdapt(G, dt){
    const cp = G.camera.position;
    let interior = 0;
    const n = this.shared.uBoxCount.value;
    for (let i = 0; i < n; i++){
      const a = this.shared.uBoxA.value[i], b = this.shared.uBoxB.value[i];
      const hx = a.w, hy = b.x, hz = b.y;
      if (Math.abs(cp.x - a.x) < hx && Math.abs(cp.y - a.y) < hy && Math.abs(cp.z - a.z) < hz){ interior = 1; break; }
    }
    this._eyeAdapt = damp(this._eyeAdapt, 1 + 0.9 * interior, 3.0, dt);
  }

  _blit(mat){
    this.fsMesh.material = mat;
    this.renderer.render(this.fsScene, this.orthoCam);
  }

  _renderAO(){
    const r = this.renderer;
    this.aoMat.uniforms.tDepth.value = this.rtMain.depthTexture;
    r.setRenderTarget(this.rtAO);
    this._blit(this.aoMat);

    this.aoBlurMat.uniforms.tAO.value = this.rtAO.texture;
    this.aoBlurMat.uniforms.tDepth.value = this.rtMain.depthTexture;
    this.aoBlurMat.uniforms.uDir.value.set(1 / this.aoW, 0);
    r.setRenderTarget(this.rtAOTmp);
    this._blit(this.aoBlurMat);

    this.aoBlurMat.uniforms.tAO.value = this.rtAOTmp.texture;
    this.aoBlurMat.uniforms.uDir.value.set(0, 1 / this.aoH);
    r.setRenderTarget(this.rtAO);
    this._blit(this.aoBlurMat);

    this.bilatMat.uniforms.tSrc.value = this.rtAO.texture;
    this.bilatMat.uniforms.tDepth.value = this.rtMain.depthTexture;
    this.bilatMat.uniforms.uSrcTexel.value.set(1 / this.aoW, 1 / this.aoH);
    r.setRenderTarget(this.rtAOUp);
    this._blit(this.bilatMat);
  }

  _renderReflection(){
    const r = this.renderer;
    this.reflMat.uniforms.tDepth.value = this.rtMain.depthTexture;
    this.reflMat.uniforms.tMain.value = this.rtMain.texture;
    r.setRenderTarget(this.rtRefl);
    this._blit(this.reflMat);

    this.reflBlurMat.uniforms.tRefl.value = this.rtRefl.texture;
    this.reflBlurMat.uniforms.tDepth.value = this.rtMain.depthTexture;
    this.reflBlurMat.uniforms.uDir.value.set(0, 1 / this.reflH);
    r.setRenderTarget(this.rtReflBlur);
    this._blit(this.reflBlurMat);

    this.bilatMat.uniforms.tSrc.value = this.rtReflBlur.texture;
    this.bilatMat.uniforms.tDepth.value = this.rtMain.depthTexture;
    this.bilatMat.uniforms.uSrcTexel.value.set(1 / this.reflW, 1 / this.reflH);
    r.setRenderTarget(this.rtReflUp);
    this._blit(this.bilatMat);
  }

  _renderFog(G){
    const r = this.renderer;
    const sun = this.sun;
    const u = this.fogMat.uniforms;
    u.tDepth.value = this.rtMain.depthTexture;

    const sm = sun.shadow.map;
    if (sm){
      u.uSunShadowMap.value = sm.texture;
      u.uSunShadowOn.value = 1;
      u.uSunShadowMat.value.copy(sun.shadow.matrix);
      u.uSunShadowPacked.value = (sm.texture && sm.texture.isDepthTexture) ? 0 : 1;
      u.uSunShadowTexel.value.set(1 / sm.width, 1 / sm.height);
    } else {
      u.uSunShadowOn.value = 0;
    }
    u.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity);

    const fl = this.lights.fogLights(6);
    const n = fl.count;
    for (let i = 0; i < n; i++){
      u.uFogLights.value[i].set(fl[i].x, fl[i].y, fl[i].z, fl[i].r);
      u.uFogLightCol.value[i].set(fl[i].cr, fl[i].cg, fl[i].cb, 0);
    }
    u.uFogLightN.value = n;

    const torch = this.flashlight;
    if (torch.visible){
      torch.getWorldPosition(_torchPos);
      torch.target.getWorldPosition(_torchTgt);
      _torchDir.copy(_torchTgt).sub(_torchPos).normalize();
      u.uTorchOn.value = 1;
      u.uTorchPos.value.copy(_torchPos);
      u.uTorchDir.value.copy(_torchDir);
      u.uTorchCosOuter.value = Math.cos(torch.angle);
      u.uTorchCosInner.value = Math.cos(torch.angle * (1.0 - torch.penumbra));
      u.uTorchIntensity.value = torch.intensity;
      u.uTorchRange.value = torch.distance;
    } else {
      u.uTorchOn.value = 0;
    }

    r.setRenderTarget(this.rtFog);
    this._blit(this.fogMat);

    // joint-bilateral upsample: quarter -> half -> full, depth-relative weights
    this.bilatMat.uniforms.tSrc.value = this.rtFog.texture;
    this.bilatMat.uniforms.tDepth.value = this.rtMain.depthTexture;
    this.bilatMat.uniforms.uSrcTexel.value.set(1 / this.fogW, 1 / this.fogH);
    r.setRenderTarget(this.rtFogHalf);
    this._blit(this.bilatMat);

    this.bilatMat.uniforms.tSrc.value = this.rtFogHalf.texture;
    this.bilatMat.uniforms.tDepth.value = this.rtMain.depthTexture;
    this.bilatMat.uniforms.uSrcTexel.value.set(1 / this.reflW, 1 / this.reflH);
    r.setRenderTarget(this.rtFogUp);
    this._blit(this.bilatMat);
  }

  _renderComposite(){
    const r = this.renderer;
    const u = this.compMat.uniforms;
    u.tMain.value = this.rtMain.texture;
    u.tAO.value = this.aoEnabled ? this.rtAOUp.texture : this.whiteTex;
    u.tRefl.value = this.rtReflUp.texture;
    u.tFog.value = this.rtFogUp.texture;
    r.setRenderTarget(this.rtComposite);
    this._blit(this.compMat);
  }

  _renderFX(G){
    const r = this.renderer;
    const cam = G.camera;
    const scene = G.scene;
    this.fxUniforms.tDepth.value = this.rtMain.depthTexture;
    this.fxUniforms.uRes.value.set(this.mainW, this.mainH);
    this.fxUniforms.uNear.value = cam.near;
    this.fxUniforms.uFar.value = cam.far;
    const oldMask = cam.layers.mask;
    const oldBg = scene.background;
    cam.layers.set(1);
    scene.background = null;
    r.setRenderTarget(this.rtComposite);
    r.autoClear = false;
    r.render(scene, cam);
    scene.background = oldBg;
    cam.layers.mask = oldMask;
  }

  _renderCinema(){
    const r = this.renderer;
    const u = this.cinemaMat.uniforms;
    u.tColor.value = this.rtComposite.texture;
    u.tDepth.value = this.rtMain.depthTexture;
    if (this.cutHistory) u.uPrevProjView.value.copy(this.U.uProjView.value);
    else u.uPrevProjView.value.copy(this.prevProjView);
    u.uDof.value = this.cinema.dof;
    u.uFocus.value = this.cinema.focus;
    u.uMotionBlur.value = this.cinema.motionBlur;
    r.setRenderTarget(this.rtCinema);
    this._blit(this.cinemaMat);
  }

  _renderBloom(baseTex){
    const r = this.renderer;
    this.bloomDown0Mat.uniforms.tInput.value = baseTex;
    this.bloomDown0Mat.uniforms.uTexel.value.set(1 / this.baseW, 1 / this.baseH);
    r.setRenderTarget(this.rtBloom[0]);
    this._blit(this.bloomDown0Mat);

    for (let i = 1; i < 5; i++){
      this.bloomDownMat.uniforms.tInput.value = this.rtBloom[i - 1].texture;
      this.bloomDownMat.uniforms.uTexel.value.set(1 / this.bloomW[i - 1], 1 / this.bloomH[i - 1]);
      r.setRenderTarget(this.rtBloom[i]);
      this._blit(this.bloomDownMat);
    }
    for (let i = 3; i >= 0; i--){
      this.bloomUpMat.uniforms.tInput.value = this.rtBloomU[i + 1].texture;
      this.bloomUpMat.uniforms.tBase.value = this.rtBloom[i].texture;
      this.bloomUpMat.uniforms.uTexel.value.set(1 / this.bloomW[i + 1], 1 / this.bloomH[i + 1]);
      r.setRenderTarget(this.rtBloomU[i]);
      this._blit(this.bloomUpMat);
    }
    this.streakMat.uniforms.tInput.value = this.rtBloom[1].texture;
    this.streakMat.uniforms.uTexel.value.set(1 / this.bloomW[1], 1 / this.bloomH[1]);
    r.setRenderTarget(this.rtStreak);
    this._blit(this.streakMat);
  }

  _renderFinal(baseTex){
    const r = this.renderer;
    const u = this.finalMat.uniforms;
    u.tBase.value = baseTex;
    u.tBloom.value = this.rtBloomU[0].texture;
    u.tWarm.value = this.rtBloomU[2].texture;
    u.tStreak.value = this.rtStreak.texture;
    u.uTexel.value.set(1 / this.baseW, 1 / this.baseH);
    u.uRes.value.set(this.baseW, this.baseH);
    u.uExposure.value = this.exposure * this._eyeAdapt;
    u.uTime.value = this.shared.uTime.value;
    u.uFrame.value = this._frame;
    u.uHurt.value = this.hurt;
    u.uFade.value = this.fade;
    u.uLetterbox.value = this.cinema.letterbox;
    r.setRenderTarget(this.target || null);
    this._blit(this.finalMat);
  }

  // -- time of day ---------------------------------------------------------
  setTimeOfDay(t){
    this._todTarget = clamp(t, 0, 1);
    this.tod = this._todTarget;
    this._applyTod(this.tod);
  }

  _applyTod(t){
    evalTod(t, this._todState);
    const s = this._todState;
    const sh = this.shared;
    sh.uSunDir.value.copy(s.sunDir);
    sh.uSunCol.value.copy(s.sunColor).multiplyScalar(s.sunIntensity);
    sh.uMoonDir.value.copy(s.moonDir);
    sh.uMoonCol.value.copy(s.moonColor).multiplyScalar(s.moonIntensity);
    sh.uLightDir.value.copy(s.lightDir);
    sh.uLightCol.value.copy(s.lightColor).multiplyScalar(s.lightIntensity);
    sh.uZenith.value.copy(s.zenith);
    sh.uHorizon.value.copy(s.horizon);
    sh.uGlow.value.copy(s.glow);
    sh.uCloudLit.value.copy(s.cloudLit);
    sh.uCloudBelly.value.copy(s.cloudBelly);
    sh.uCover.value = s.cover;
    sh.uStars.value = s.stars;
    sh.uMoon.value = s.moon;
    sh.uFogColor.value.copy(s.fogColor);
    sh.uFogDensity.value = s.fogDensity;
    sh.uHemiSky.value.copy(s.hemiSky);
    sh.uHemiGround.value.copy(s.hemiGround);
    sh.uHemiIntensity.value = s.hemiIntensity;
    sh.uEnvIntensity.value = s.envIntensity;
    sh.uExposure.value = s.exposure;
    sh.uLampLevel.value = s.lampLevel;
    sh.uWindowLevel.value = s.windowLevel;
    this.fxUniforms.uFogColor.value.copy(s.fogColor);
    this.fxUniforms.uFogDensity.value = s.fogDensity;
    if (this.sun){
      this.sun.color.copy(s.lightColor);
      this.sun.intensity = s.lightIntensity;
    }
    if (this.hemi){
      this.hemi.color.copy(s.hemiSky);
      this.hemi.groundColor.copy(s.hemiGround);
      this.hemi.intensity = s.hemiIntensity;
    }
    if (this.moonKey){
      /* Night only. The moon key is the character separation at t = 1: a rim
         from behind-left plus a shadowed side, which a hemisphere alone can
         never produce. */
      const night = clamp((s.moon - 0.05) / 0.95, 0, 1);
      this.moonKey.intensity = 1.15 * night;
      this.moonKey.color.copy(s.moonColor);
      this.moonKey.visible = night > 0.01;
    }
    this.exposure = s.exposure;
    this._switchEnv(t);
  }

  /* Place the moon key behind-left of the camera and keep its shadow volume
     centred on the same focus point as the sun key. */
  _updateMoonKey(G){
    const mk = this.moonKey;
    if (!mk || !mk.visible) return;
    const cam = G.camera;
    cam.getWorldDirection(_fwd);
    _focus.copy(cam.position).addScaledVector(_fwd, 24);
    _focus.y = Math.max(_focus.y, 0);
    /* behind = -forward, left = -right; the key sits up and behind-left. */
    _lx.set(_fwd.z, 0, -_fwd.x);
    if (_lx.lengthSq() < 1e-6) _lx.set(1, 0, 0); else _lx.normalize();
    mk.position.copy(_focus)
      .addScaledVector(_fwd, -26)
      .addScaledVector(_lx, -20);
    mk.position.y += 30;
    mk.target.position.copy(_focus);
    mk.target.updateMatrixWorld();
    mk.updateMatrixWorld();
  }

  _bakeEnv(i){
    if (this.envMaps[i]) return this.envMaps[i];
    const st = makeTodState();
    evalTod(TOD_KEYS[i].t, st);
    const tex = makeEnv(this.renderer, st, this.storm, this._pmrem);
    this.envMaps[i] = tex;
    return tex;
  }

  _switchEnv(t){
    let best = 0, bd = 1e9;
    for (let i = 0; i < TOD_KEYS.length; i++){
      const d = Math.abs(TOD_KEYS[i].t - t);
      if (d < bd){ bd = d; best = i; }
    }
    if (best !== this._envKey){
      this._envKey = best;
      this.env = this._bakeEnv(best);
      if (this._scene) this._scene.environment = this.env;
    }
  }

  _updateTodShared(cam){
    const s = this._todState;
    const sh = this.shared;
    if (sh.uSunView){
      _v.copy(s.lightDir).transformDirection(cam.matrixWorldInverse);
      sh.uSunView.value.copy(_v);
    }
    if (sh.uSunColor){
      sh.uSunColor.value.set(s.lightColor.r * s.lightIntensity, s.lightColor.g * s.lightIntensity, s.lightColor.b * s.lightIntensity);
    }
    if (sh.uSkyReflect){
      sh.uSkyReflect.value.set(s.horizon.r * 0.6, s.horizon.g * 0.6, s.horizon.b * 0.6);
    }
    if (this.lights) this.lights.level = s.lampLevel;
    if (this._scene) this._scene.environmentIntensity = s.envIntensity;
  }

  /* Advance only the time-dependent part of render() for one picture that is
     not drawn. The recorder fast-forwards to the start of a chunk without
     rendering; without this, state that render() advances per picture (eye
     adaptation, local light fades, lightning flash decay) would be missing
     there and the chunk would open too dark. */
  advance(G){
    if (!this._ready) return;
    // Order mirrors render().
    this._decayFlash(G);
    G.camera.updateMatrixWorld();
    this._updateSun(G);
    this._updateMoonKey(G);
    this.lights.update(G.camera, G.time, G.dt);
    this._updateFlashlight();
    this._updateEyeAdapt(G, G.dt);
    this._updateTodShared(G.camera);
    /* Nothing is drawn here, so renderer.render() never refreshes the model
       matrices that moving-model lights read their position from. */
    G.scene.updateMatrixWorld();
  }

  /* Lightning decay, shared by advance() and render(). Driven by simulated
     time, not by the render rate: the demo ticks at 30 Hz and a per-frame
     constant made a 0.1 s sheet linger for a second. G.time is stamped by the
     demo clock, so the delta is the simulated time since the previous picture
     (clamped so a pause or a seek cannot zero the flash in one step). */
  _decayFlash(G){
    if (this._lastSimT === undefined) this._lastSimT = G.time;
    let simDt = G.time - this._lastSimT;
    this._lastSimT = G.time;
    if (!(simDt > 0)) simDt = 0;
    else if (simDt > 0.25) simDt = 0.25;
    this.flash *= Math.exp(-9.0 * simDt);
  }

  render(G){
    const r = this.renderer;
    const cam = G.camera;
    const scene = G.scene;
    const dt = G.dt;
    const time = G.time;
    this._frame = G.frame;

    if (this._appliedScale !== this.scale) this._resize();
    if (!this._ready){
      this._setupScene(G);
      this._ready = true;
    }

    /* Lightning decay is driven by simulated time, not by the render rate:
       the demo ticks at 30 Hz and a per-frame constant made a 0.1 s sheet
       linger for a second. G.time is stamped by the demo clock, so the delta
       is the simulated time since the previous render (clamped so a pause or
       a seek cannot zero the flash in one step). */
    this._decayFlash(G);

    cam.updateMatrixWorld();

    const U = this.U;
    U.uTime.value = time;
    U.uWet.value = this.wet;
    U.uFlash.value = this.flash;
    U.uStorm.value = this.storm;
    U.uNear.value = cam.near;
    U.uFar.value = cam.far;
    U.uInvProj.value.copy(cam.projectionMatrixInverse);
    U.uCamWorld.value.copy(cam.matrixWorld);
    U.uProjView.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    U.uView.value.copy(cam.matrixWorldInverse);
    U.uCamPos.value.copy(cam.position);
    U.uRes.value.set(this.mainW, this.mainH);
    U.uTexel.value.set(1 / this.mainW, 1 / this.mainH);

    this._updateSun(G);
    this._updateMoonKey(G);
    this.lights.update(cam, time, dt);
    const fogU = this.fogMat.uniforms;
    fogU.uFogMaxDist.value = this.quality === 'low' ? 90 : 160;
    fogU.uFogSteps.value = this.quality === 'low' ? 8 : (this.quality === 'medium' ? 11 : 14);
    this._updateFlashlight();
    this._updateEyeAdapt(G, dt);
    this._updateTodShared(cam);

    const oldAutoClear = r.autoClear;
    r.autoClear = false;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = true;
    r.toneMapping = THREE.NoToneMapping;

    // 2. main pass: sky fullscreen triangle at far depth, then the scene.
    const oldMask = cam.layers.mask;
    const oldBg = scene.background;
    cam.layers.set(0);
    scene.background = null;
    r.setRenderTarget(this.rtMain);
    r.clear(true, true, false);
    this._blit(this.skyMat);
    r.render(scene, cam);
    scene.background = oldBg;
    cam.layers.mask = oldMask;

    // 3. AO
    if (this.aoEnabled) this._renderAO();

    // 4. reflection
    this._renderReflection();

    // 5. fog volume
    this._renderFog(G);

    // 6. composite
    this._renderComposite();

    // 7. FX layer
    this._renderFX(G);

    // 8. cinema
    let baseTex = this.rtComposite.texture;
    if (this.cinema.dof > 0.001 || this.cinema.motionBlur > 0.001){
      this._renderCinema();
      baseTex = this.rtCinema.texture;
    }

    // 9. bloom
    this._renderBloom(baseTex);

    // 10. final
    this._renderFinal(baseTex);

    r.autoClear = oldAutoClear;
    r.setRenderTarget(null);

    this.prevProjView = this.prevProjView || new THREE.Matrix4();
    this.prevProjView.copy(U.uProjView.value);
    this.cutHistory = false;
  }

  dispose(){
    this._disposeTargets();
    this.fsGeo.dispose();
    this.whiteTex.dispose();
    if (this._pmrem) this._pmrem.dispose();
    for (let i = 0; i < this.envMaps.length; i++) if (this.envMaps[i]) this.envMaps[i].dispose();
    const mats = ['skyMat', 'aoMat', 'aoBlurMat', 'reflMat', 'reflBlurMat', 'fogMat', 'bilatMat',
      'compMat', 'cinemaMat', 'bloomDown0Mat', 'bloomDownMat', 'bloomUpMat', 'streakMat', 'finalMat'];
    for (const k of mats) if (this[k]) this[k].dispose();
    if (this.sun) this.sun.dispose();
    if (this.moonKey) this.moonKey.dispose();
    if (this.hemi) this.hemi.dispose();
    if (this.flashLight) this.flashLight.dispose();
    if (this.flashlight) this.flashlight.dispose();
  }
}
