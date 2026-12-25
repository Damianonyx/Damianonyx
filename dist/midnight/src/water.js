import * as THREE from 'three';
import {
  uniforms,
  GLSL_MATH,
  GLSL_LIGHT,
  GLSL_RIPPLE,
  GLSL_FOG,
} from './shared.js';

const vertexShader = /* glsl */`
out vec3 vWorld;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragmentShader = /* glsl */`
precision highp sampler3D;

in vec3 vWorld;
out vec4 outColor;

uniform sampler3D tNoise;
uniform sampler2D tMirror;
uniform sampler2D tUnder;
uniform mat4 uMirrorMat;
uniform float uUnder;
uniform float uTime;
uniform vec2 uRes;

${GLSL_MATH}
${GLSL_LIGHT}
${GLSL_RIPPLE}
${GLSL_FOG}

vec2 waveSlope(vec2 p, vec2 dir, float lambda, float amp, float speed, float t) {
  float k = 6.2831853 / lambda;
  float phase = dot(dir, p) * k - t * k * speed;
  return dir * (amp * k * cos(phase));
}

vec2 noiseSlope(vec2 p, float scale, float t, float z) {
  vec3 q = vec3(p * scale - vec2(t * 0.035, 0.0), z);
  float n = texture(tNoise, q).r;
  float nx = texture(tNoise, q + vec3(0.018, 0.0, 0.0)).r;
  float nz = texture(tNoise, q + vec3(0.0, 0.018, 0.0)).r;
  return vec2(nx - n, nz - n) * (scale / 0.018);
}

float splashCrowns(vec2 p, float t) {
  float cs = 0.62;
  vec2 base = floor(p / cs);
  float sum = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 c = base + vec2(float(i), float(j));
      vec2 h = hash22(c + 11.7);
      if (h.x > 0.18) continue;
      vec2 h2 = hash22(c + 31.2);
      float period = 1.4 + h2.x * 1.8;
      float age = fract((t + h2.y * period) / period) * period;
      if (age > 0.10) continue;
      vec2 center = (c + vec2(0.15) + 0.7 * h2) * cs;
      float d = length(p - center);
      float radius = age * 1.4;
      float x = (d - radius) * 55.0;
      float ring = exp(-x * x);
      sum += ring * (1.0 - age / 0.10);
    }
  }
  return clamp(sum, 0.0, 1.5);
}

vec4 floatingDebris(vec2 p, float t) {
  float cs = 0.85;
  vec2 cell = floor(p / cs);
  vec2 h = hash22(cell + 4.7);
  if (h.x > 0.16) return vec4(0.0);
  vec2 h2 = hash22(cell + 19.3);
  float life = fract(t * (0.018 + 0.018 * h.y) + h2.x);
  float fade = smoothstep(0.0, 0.08, life) * (1.0 - smoothstep(0.92, 1.0, life));
  vec2 center = (cell + vec2(0.5) + (h2 - vec2(0.5)) * 0.55) * cs;
  center.x += (life - 0.5) * 0.55;
  center.y += sin(t * 0.11 + h.x * 6.283) * 0.05;
  vec2 d = p - center;
  float a = h2.y * 6.283;
  float csA = cos(a);
  float snA = sin(a);
  d = mat2(csA, -snA, snA, csA) * d;
  float sz = 0.015 + 0.015 * h.y;
  float shape = 1.0 - smoothstep(sz * 0.55, sz, length(d / vec2(1.0, 1.8)));
  shape *= fade;
  if (shape <= 0.0) return vec4(0.0);
  vec3 c = h.x < 0.08 ? vec3(0.11, 0.018, 0.035) : vec3(0.025, 0.045, 0.012);
  return vec4(c, shape);
}

void main() {
  vec2 p = vWorld.xz;
  float dist = length(vWorld - cameraPosition);
  float detail = 1.0 - smoothstep(9.0, 36.0, dist);
  float ringNear = 1.0 - smoothstep(5.0, 14.0, dist);
  float ringMid = 1.0 - smoothstep(9.0, 26.0, dist);

  vec2 slope = waveSlope(p, normalize(vec2(1.0, 0.28)), 2.20, 0.0060, 0.12, uTime);
  slope += waveSlope(p, normalize(vec2(0.80, -0.60)), 1.15, 0.0035, 0.12, uTime);
  slope += waveSlope(p, normalize(vec2(0.30, 1.00)), 0.62, 0.0015, 0.12, uTime);
  slope += noiseSlope(p, 0.38, uTime, 0.17) * 0.018;
  slope += noiseSlope(p, 2.40, uTime * 1.6, 0.43) * 0.0015;
  slope *= mix(0.4, 1.0, detail);

  if (ringNear > 0.001) {
    slope += rainRings(p, uTime, 1.0) * ringNear;
  }
  if (ringMid > 0.001) {
    slope += rainRings(p * 0.45, uTime, 0.34) * 0.45 * ringMid;
  }

  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 V = normalize(cameraPosition - vWorld);
  float blur = clamp(0.10 + (1.0 - detail) * 0.72 + (1.0 - ringNear) * 0.16, 0.0, 1.0);

  vec4 muv = uMirrorMat * vec4(vWorld, 1.0);
  vec2 ruv = muv.xy / max(muv.w, 0.0001);
  float k = max(0.055, clamp(2.2 / max(dist, 0.001), 0.03, 0.5));
  vec2 offset = vec2(slope.x, slope.y * 4.0) * k;
  if (uUnder > 0.5) offset *= 1.6;
  vec2 base = clamp(ruv, vec2(0.0), vec2(1.0)) + offset;
  float spacing = mix(0.0012, 0.010, blur);
  // interleaved gradient noise: per-pixel jitter, half a tap, no state
  float ign = fract(52.9829189 * fract(0.06711056 * gl_FragCoord.x + 0.00583715 * gl_FragCoord.y));
  vec3 reflection = vec3(0.0);
  float weightSum = 0.0;
  for (int ti = -8; ti <= 8; ti++) {
    float fi = float(ti);
    vec2 uv = base + vec2(0.0, (fi + (ign - 0.5)) * spacing);
    uv = clamp(uv, vec2(0.001), vec2(0.999));
    float lod = clamp(blur * 1.2 + abs(fi) * 0.25, 0.0, 1.0);
    float w = 1.0 / (1.0 + abs(fi) * 0.4);
    reflection += textureLod(tMirror, uv, lod).rgb * w;
    weightSum += w;
  }
  reflection /= weightSum;
  reflection *= 1.45; // artistic lift: the canal must read as black glass with neon ribbons
  float rl = dot(reflection, vec3(0.2126, 0.7152, 0.0722));
  reflection *= mix(0.22, 1.9, smoothstep(0.015, 0.45, rl));

  vec3 murk = vec3(0.0015, 0.004, 0.005) + 0.004 * volAvg(vWorld);
  vec3 underCol = murk;
  if (uUnder > 0.5) {
    vec2 screenUV = gl_FragCoord.xy / uRes;
    vec2 underUV = clamp(screenUV + vec2(slope.x, -slope.y) * 0.096, vec2(0.001), vec2(0.999));
    vec4 under = texture(tUnder, underUV);
    underCol = mix(murk, under.rgb, clamp(under.a, 0.0, 1.0));
  }

  float ndv = max(dot(N, V), 0.0);
  float F = 0.05 + 0.95 * pow(1.0 - ndv, 3.2);
  F = clamp(F * 1.5, 0.0, 1.0);
  vec3 col = underCol * (1.0 - F) + reflection * F;
  if (uUnder > 0.5) col += 0.32 * reflection * smoothstep(0.7, 0.9, ndv);
  col += keySpec(vWorld, N, V, 0.08, 0.02) * 0.65;

  if (dist < 13.0 && ringNear > 0.001) {
    float crown = splashCrowns(p, uTime) * ringNear;
    col += vec3(0.22, 0.32, 0.38) * crown * (0.25 + 0.75 * F);
  }

  float ez = min(abs(vWorld.z + 4.0), abs(vWorld.z + 16.0));
  float edge = 1.0 - smoothstep(0.02, 0.38, ez);
  float dirt = exp(-ez * 16.0) * (0.55 + 0.45 * texture(tNoise, vec3(p * 0.7, 0.31)).g);
  col *= 1.0 - 0.48 * edge;
  col += vec3(0.016, 0.014, 0.011) * dirt * (0.25 + 0.75 * F);

  float pd = length(vWorld.xz - vec2(1.4, -7.6));
  pd = min(pd, length(vWorld.xz - vec2(-1.4, -7.6)));
  pd = min(pd, length(vWorld.xz - vec2(1.4, -12.4)));
  pd = min(pd, length(vWorld.xz - vec2(-1.4, -12.4)));
  float post = 1.0 - smoothstep(0.10, 0.34, pd);
  float postLine = exp(-pow((pd - 0.17) * 20.0, 2.0));
  col *= 1.0 - 0.30 * post;
  col += vec3(0.020, 0.018, 0.014) * postLine * (0.3 + 0.7 * texture(tNoise, vec3(p * 1.3, 0.61)).g);

  vec4 debris = floatingDebris(p, uTime);
  col = mix(col, debris.rgb, clamp(debris.a * 0.85, 0.0, 1.0));


  if (any(isnan(col))) col = vec3(0.0);
  col = clamp(col, vec3(0.0), vec3(40.0));
  outColor = vec4(col, 1.0);
}
`;

export class Water {
  constructor(mirror) {
    const geometry = new THREE.PlaneGeometry(190, 12, 380, 24);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(35, -1.7, -10);

    const mu = mirror.uniforms;
    this.uniforms = uniforms({
      tMirror: mu.tMirror,
      uMirrorMat: mu.uMirrorMat,
      tUnder: { value: null },
      uUnder: { value: 0 },
    });

    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      glslVersion: THREE.GLSL3,
      side: THREE.FrontSide,
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'CanalWater';
    this.mesh.layers.set(1);
    this.mesh.renderOrder = 3;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
  }

  setUnder(texture) {
    this.uniforms.tUnder.value = texture;
    this.uniforms.uUnder.value = texture ? 1 : 0;
  }
}
