// A water drop is a ball lens: what you see in it is the world behind, upside
// down, with the sun drawn to a point. Follows the ray in and out of a sphere.
export const DROPLET = /* glsl */`
vec3 meadowGlow(vec3 d){
  vec3 far = sky(normalize(vec3(d.x, 0.03, d.z)), 3.0);
  vec3 near = mix(vec3(0.05, 0.075, 0.018), vec3(0.17, 0.20, 0.05), smooth(-0.9, -0.1, d.y));
  return mix(near, far * 0.62, smooth(-0.30, 0.0, d.y));
}
vec3 worldIn(vec3 d){ return mix(meadowGlow(d), sky(d, 1.0), smooth(-0.03, 0.05, d.y)); }
vec3 droplet(vec3 N, vec3 V){
  float c = max(dot(N, V), 0.0), F = 0.02 + 0.98 * pow(1.0 - c, 5.0);
  vec3 d1 = refract(-V, N, 0.7519);
  vec3 N2 = normalize(N - 2.0 * dot(N, d1) * d1);
  vec3 d2 = refract(d1, -N2, 1.33);
  if (dot(d2, d2) < 0.5) d2 = reflect(d1, -N2);
  vec3 R = reflect(-V, N);
  vec3 col = worldIn(d2) * mix(0.55, 1.0, smooth(0.05, 0.45, c)) * (1.0 - F) + worldIn(R) * F;
  float g = max(dot(d2, uSun), 0.0), h = max(dot(R, uSun), 0.0);
  col += uSunCol * (0.35 * pow(g, 24.0) + 5.0 * pow(g, 700.0)) + uSunCol * 9.0 * pow(h, 1800.0);
  return col;
}`;
