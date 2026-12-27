// Pure functions of position + time. Used by the road material and the
// reflection pass, so they must not depend on any render state.
export const WET_GLSL = `
uniform float uWet;

float wetHash(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float wetNoise(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = wetHash(i);
  float b = wetHash(i + vec2(1.0, 0.0));
  float c = wetHash(i + vec2(0.0, 1.0));
  float d = wetHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Standing water mask 0..1. Organic pools 1-5 m wide, kerb lines, tyre tracks.
float puddle(vec2 xz){
  float n = wetNoise(xz * 0.42) * 0.62 + wetNoise(xz * 1.35 + 17.0) * 0.38;
  float pool = smoothstep(0.50, 0.70, n);
  // avenue kerbs |x| ~ 6.2..7
  float da = (abs(xz.x) - 6.6) / 0.55;
  float kA = exp(-da * da);
  // Kessler Street kerbs z ~ 9.05 and 19.0
  float dk1 = (xz.y - 9.05) / 0.5;
  float dk2 = (xz.y - 19.0) / 0.5;
  float kK = exp(-dk1 * dk1) + exp(-dk2 * dk2);
  // tyre tracks
  float ta = (abs(xz.x) - 1.85) / 0.32;
  float tA = exp(-ta * ta);
  float tk = (abs(xz.y - 14.0) - 1.85) / 0.32;
  float tK = exp(-tk * tk);
  float kerb = max(kA, kK * 0.9);
  float track = max(tA, tK) * 0.55;
  float m = pool * 0.85 + kerb * 0.55 + track * 0.35;
  m *= smoothstep(0.0, 0.35, uWet);
  return clamp(m, 0.0, 1.0);
}

// Small normal perturbation: expanding rain rings (0.35 m cells) + wind ripples.
vec2 ripple(vec2 xz, float t){
  vec2 g = vec2(0.0);
  float w1 = wetNoise(xz * 2.6 + vec2(t * 0.55, t * 0.31));
  float w2 = wetNoise(xz * 2.6 + vec2(5.2 - t * 0.42, 1.7 + t * 0.37));
  g += (vec2(w1, w2) - 0.5) * 0.10;
  vec2 cell = floor(xz / 0.35);
  vec2 f = fract(xz / 0.35);
  float ph = wetHash(cell);
  float age = fract(t * 0.85 + ph);
  vec2 c = vec2(wetHash(cell + 1.37), wetHash(cell + 7.11));
  vec2 dv = f - c;
  float d = length(dv);
  float ring = sin((d - age * 0.55) * 42.0) * exp(-d * 5.0) * (1.0 - age) * smoothstep(0.0, 0.08, age);
  g += (dv / max(d, 1e-4)) * ring * 0.16;
  return g;
}
`;
