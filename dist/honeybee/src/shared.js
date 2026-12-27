// The light every surface stands in: one set of uniforms, one shading model,
// and a factory that gives each material a matching depth material.
// Units are centimetres, colour is linear HDR.
import * as THREE from 'three';
import { SUN, WIND } from './layout.js';

const f = (x) => ({ value: x });
const c = (r = 0, g = 0, b = 0) => ({ value: new THREE.Vector3(r, g, b) });

export const U = {
  uTime: f(0),
  // the sun: low sunrise, warm
  uSunDir: { value: new THREE.Vector3(...SUN).normalize() },
  uSunCol: c(8.4, 5.5, 2.75),
  uSkyAmb: c(0.60, 0.70, 0.92),
  uGndAmb: c(0.40, 0.36, 0.17),
  // sky
  uSkyTex: f(null),
  // air
  uFog: f(0.00013), uFogHeight: f(500),
  // wind
  uCam: { value: new THREE.Vector3() },
  uWindT: f(0), uWind: f(1), uWindDir: { value: new THREE.Vector2(...WIND).normalize() },
  // shadows
  uShN: f(null), uShF: f(null), uShH: f(null),
  uShNM: { value: new THREE.Matrix4() }, uShFM: { value: new THREE.Matrix4() }, uShHM: { value: new THREE.Matrix4() },
  uShNOn: f(0), uShFOn: f(0), uShHOn: f(0),
  // world size of one shadow texel (2r/size), set by shadows.js
  uShNT: f(0.06), uShFT: f(0.42), uShHT: f(0.03),
  uHiveDir: { value: new THREE.Vector3(0.10, 0.80, -0.60).normalize() },
  // the camera's depth inside the hive (0 outside, 1 deep in), and its shade
  uInside: f(0), uCamShade: f(1),
  // noise
  uNoise: f(null),
};

// The hive interior box and the entrance tunnel, in cm.
export const HIVE_BOX = { x0: -22, x1: 22, y0: 40, y1: 90, z0: -25, z1: 25 };
export const SLOT = { x0: -10, x1: 10, y0: 40, y1: 43.2, z0: -27, z1: -25 };

// Shared by the vertex and fragment stages: the noise texture and the clock.
// h12 is a hash for the per-pixel rotation of the shadow taps.
export const NOISE_GLSL = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }
`;

/* The sky without its clouds. Fog and reflections fade into this, so the
   horizon never shows a seam. */
export const SKY_GLSL = /* glsl */ `
uniform sampler2D uSkyTex;
uniform vec3 uSunDir, uSunCol;
vec3 skyBase(vec3 d){
  d = normalize(d);
  float y = max(d.y, 0.);
  float sd = max(dot(d, uSunDir), 0.);
  vec3 zen = vec3(.17, .36, .78);
  vec3 horSun = vec3(1.75, .98, .42);
  vec3 horAway = vec3(.80, .60, .60);
  float sunward = pow(sd, 2.0);
  vec3 hor = mix(horAway, horSun, sunward);
  vec3 c = mix(hor, zen, 1. - exp(-y*3.0 - y*y*2.));
  // warm glow around the sun, tight core plus broad halo
  c += vec3(1.0, .62, .30)*(.30*pow(sd, 6.) + .9*pow(sd, 48.));
  c += uSunCol*.28*pow(sd, 900.);
  // below the horizon fade to a dim warm ground haze
  c = mix(c, hor*.55, smoothstep(0., -.25, d.y));
  return c;
}
vec2 skyUv(vec3 d){ return vec2(atan(d.z, d.x)*0.15915494 + .5, asin(clamp(d.y, -1., 1.))*0.31830989 + .5); }
vec3 sky(vec3 d, float lod){ return textureLod(uSkyTex, skyUv(normalize(d)), lod).rgb; }
`;

// Where a point stands: inside the hive box or the entrance tunnel. No uniforms.
export const HIVE_GLSL = /* glsl */ `
// 1 in the interior box, 1 in the slot tunnel, blended over the last 1.5 cm of
// the tunnel's mouth so nothing pops.
float insideAt(vec3 w){
  float b = max(max(-22.-w.x, w.x-22.), max(40.-w.y, w.y-90.));
  b = max(b, max(-25.-w.z, w.z-25.));
  float inBox = 1. - smoothstep(-.2, .2, b);
  float t = max(max(-10.-w.x, w.x-10.), max(40.-w.y, w.y-43.2));
  t = max(t, max(-27.-w.z, w.z-25.));
  float inSlot = 1. - smoothstep(-.2, .2, t);
  inSlot *= smoothstep(-28.5, -27.0, w.z);
  return max(inBox, inSlot);
}
float insideHive(vec3 w){ return insideAt(w); }

// Total unshadowed fluence of the hive lights at a point (no normal). The post
// pass uses this for glow in the dusty air.
vec3 hiveIrr(vec3 w){
  // the entrance slot as an area light: closest point on the rectangle
  vec3 p = vec3(clamp(w.x, -10., 10.), clamp(w.y, 40., 43.2), -25.5);
  vec3 l = p - w; float d2 = dot(l, l);
  vec3 slot = vec3(1.0, .74, .46)*2.4/(d2*.08 + 1.);
  // the crack in the lid: a line along z from -12 to 20 at x=0, y=90
  vec3 q = vec3(0., 90., clamp(w.z, -12., 20.));
  vec3 lc = q - w; float dc = length(lc);
  vec3 crack = vec3(1.0, .66, .30)*10.5/(1. + dc/14.);
  return slot + crack;
}
`;

// The sun, the sky and the hive lights. shadeOut and shadeHive come before
// shade, which picks between them per fragment.
export const LIGHT_GLSL = /* glsl */ `
uniform vec3 uSkyAmb, uGndAmb, uHiveDir;
uniform float uFog, uFogHeight, uShNOn, uShFOn, uShHOn, uInside, uCamShade;
uniform float uShNT, uShFT, uShHT;
uniform highp sampler2DShadow uShN, uShF, uShH;
uniform mat4 uShNM, uShFM, uShHM;

float tap4(highp sampler2DShadow m, vec3 a, float r, float rot){
  vec2 r0 = vec2(cos(rot), sin(rot)), r1 = vec2(-r0.y, r0.x);
  float s = texture(m, vec3(a.xy + (r0*r + r1*.4*r), a.z)) + texture(m, vec3(a.xy + (-r0*.4*r + r1*r), a.z))
          + texture(m, vec3(a.xy + (-r0*r - r1*.4*r), a.z)) + texture(m, vec3(a.xy + (r0*.4*r - r1*r), a.z));
  return s*.25;
}
float rotAt(vec2 p){ return h12(p)*6.2831853; }

// Outside: the near map (fine texels, moves with the camera) then the far map
// (the whole meadow). The normal offset is a few texels of each map, so a
// surface never shadows itself.
float shadowOut(vec3 w, vec3 n){
  float rot = rotAt(gl_FragCoord.xy);
  if (uShNOn > .5) {
    vec3 a = (uShNM*vec4(w + n*uShNT*1.8, 1.)).xyz*.5 + .5;
    if (max(abs(a.x-.5), abs(a.y-.5)) < .49 && a.z < 1.)
      return tap4(uShN, vec3(a.xy, a.z - .0004), 1.5*uShNT, rot);
  }
  if (uShFOn > .5) {
    vec3 a = (uShFM*vec4(w + n*uShFT*1.8, 1.)).xyz*.5 + .5;
    if (max(abs(a.x-.5), abs(a.y-.5)) < .495 && a.z < 1.)
      return tap4(uShF, vec3(a.xy, a.z - .0004), 1.5*uShFT, rot);
  }
  return 1.;
}
float shadowAt(vec3 w, vec3 n){ return shadowOut(w, n); }

// Inside the hive: one wide, soft map, 8 taps.
float shadowHive(vec3 w, vec3 n){
  if (uShHOn < .5) return 1.;
  vec3 a = (uShHM*vec4(w + n*uShHT*1.8, 1.)).xyz*.5 + .5;
  if (max(abs(a.x-.5), abs(a.y-.5)) > .495 || a.z > 1.) return 1.;
  float rot = rotAt(gl_FragCoord.xy), s = 0.;
  s += texture(uShH, vec3(a.xy + vec2( 1.4,  .5)*uShHT*1.5, a.z - .0004));
  s += texture(uShH, vec3(a.xy + vec2(-1.4,  .5)*uShHT*1.5, a.z - .0004));
  s += texture(uShH, vec3(a.xy + vec2( 1.4, -.5)*uShHT*1.5, a.z - .0004));
  s += texture(uShH, vec3(a.xy + vec2(-1.4, -.5)*uShHT*1.5, a.z - .0004));
  s += texture(uShH, vec3(a.xy + vec2( .5,  1.4)*uShHT*1.5, a.z - .0004));
  s += texture(uShH, vec3(a.xy + vec2(-.5,  1.4)*uShHT*1.5, a.z - .0004));
  s += texture(uShH, vec3(a.xy + vec2( .5, -1.4)*uShHT*1.5, a.z - .0004));
  s += texture(uShH, vec3(a.xy + vec2(-.5, -1.4)*uShHT*1.5, a.z - .0004));
  return mix(1., s*.125, .75);
}

// GGX specular, clamped so no fireflies.
float ggx(float nh, float r){ float a = r*r, a2 = a*a, d = nh*nh*(a2-1.)+1.; return min(a2/(3.14159*d*d), 60.); }
float fresnel(float ndv, float f0){ return f0 + (1.-f0)*pow(clamp(1.-ndv, 0., 1.), 5.); }

struct Surf { vec3 alb; float a; vec3 n; float rough; float trans; vec3 transCol; float ao; vec3 emit; float spec; vec3 sheen; float coat; };

// Outside: sun with shadows, sky ambient, sky reflection.
vec3 shadeOut(Surf s, vec3 w, vec3 V, float wgt){
  vec3 n = s.n, L = uSunDir;
  float nl = dot(n, L), nv = clamp(dot(n, V), .05, 1.);
  float sh = shadowOut(w, n);
  vec3 sun = uSunCol*sh;
  // diffuse with slight wrap
  float wrap = max((nl + .25*s.trans)/(1. + .25*s.trans), 0.);
  vec3 c = s.alb*sun*wrap*.3183;
  // translucency: light from behind through thin tissue, tinted, blazing
  float back = max(-nl, 0.);
  float toward = pow(max(dot(-L, V), 0.), 3.);
  c += s.alb*s.transCol*sun*sh*s.trans*(.95*back + 1.1*toward)*.3183;
  // ambient: ground below, sky above, times ao, plus a little through tissue
  vec3 amb = mix(uGndAmb, uSkyAmb, n.y*.5 + .5)*s.ao;
  c += s.alb*amb*(1. + .5*s.trans);
  // sky reflection, Schlick fresnel, occluded by ao
  vec3 R = reflect(-V, n);
  float fr = fresnel(nv, s.spec)*(1. - .6*s.rough);
  c += fr*s.ao*s.ao*mix(uGndAmb, sky(R, s.rough*7.), smoothstep(-.3, .35, R.y))*(1. - .5*s.rough);
  // sun specular: GGX
  vec3 H = normalize(L + V);
  float nh = max(dot(n, H), 0.);
  c += sun*max(nl, 0.)*min(ggx(nh, s.rough)*fresnel(max(dot(V, H), 0.), s.spec)*.25/mix(nv, 1., .4), 6.);
  // sheen: fuzz rim light, glows from behind
  float rim = pow(1. - nv, 2.5);
  c += s.sheen*rim*(amb + sun*sh*(.35 + .65*pow(max(dot(-L, V), 0.), 2.)));
  // coat: a second sharp lobe for the sun and sky
  if (s.coat > .001) {
    vec3 Hc = normalize(L + V);
    float nhc = max(dot(n, Hc), 0.);
    c += s.coat*sun*max(nl, 0.)*min(ggx(nhc, .08)*fresnel(max(dot(V, Hc), 0.), .04)*.25, 6.);
    vec3 Rc = reflect(-V, n);
    c += s.coat*fresnel(nv, .04)*sky(Rc, .6);
  }
  return c*wgt;
}

// Inside the hive: the slot as an area light, the crack in the lid as a line
// light, warm amber bounce. Wax glows: light passes deep through it.
vec3 shadeHive(Surf s, vec3 w, vec3 V, float wgt){
  vec3 n = s.n;
  float nv = clamp(dot(n, V), .05, 1.);
  float sh = shadowHive(w, n);
  vec3 c = vec3(0.);
  // the slot: area light, closest point on the rectangle
  vec3 p = vec3(clamp(w.x, -10., 10.), clamp(w.y, 40., 43.2), -25.5);
  vec3 l = p - w; float d2 = dot(l, l); float dl = sqrt(max(d2, 1e-6)); l /= dl;
  vec3 slotCol = vec3(1.0, .74, .46)*2.4/(d2*.08 + 1.)*sh;
  float nl = dot(n, l);
  c += s.alb*slotCol*max((nl + .25)/(1. + .25), 0.)*.3183;
  c += s.alb*s.transCol*slotCol*s.trans*(.9*max(-nl, 0.) + .6*pow(max(dot(-l, V), 0.), 3.) + .25)*.3183;
  vec3 H = normalize(l + V);
  c += slotCol*max(nl, 0.)*min(ggx(max(dot(n, H), 0.), s.rough)*fresnel(max(dot(V, H), 0.), s.spec)*.25/mix(nv, 1., .4), 6.);
  // the crack in the lid: a line light raking across the cells
  vec3 q = vec3(0., 90., clamp(w.z, -12., 20.));
  vec3 lc = q - w; float dc = length(lc); vec3 ll = lc/max(dc, 1e-4);
  vec3 crackCol = vec3(1.0, .66, .30)*10.5/(1. + dc/14.)*sh;
  float nlc = dot(n, ll);
  c += s.alb*crackCol*max((nlc + .25)/(1. + .25), 0.)*.3183;
  c += s.alb*s.transCol*crackCol*s.trans*(.9*max(-nlc, 0.) + .6*pow(max(dot(-ll, V), 0.), 3.) + .25)*.3183;
  vec3 H2 = normalize(ll + V);
  c += crackCol*max(nlc, 0.)*min(ggx(max(dot(n, H2), 0.), s.rough)*fresnel(max(dot(V, H2), 0.), s.spec)*.25/mix(nv, 1., .4), 6.);
  // warm amber bounce, more from the lit side
  vec3 amb = vec3(.16, .095, .045)*(.6 + .4*max(dot(n, normalize(vec3(0., .3, -1.))), 0.))*s.ao;
  c += s.alb*amb*(1. + .5*s.trans);
  // sheen
  c += s.sheen*pow(1. - nv, 2.5)*(amb + (slotCol + crackCol)*(.35 + .65*pow(max(dot(-l, V), 0.), 2.)));
  // coat: the slot seen in the reflection as a bright window, the crack as a
  // thin long streak, plus a dim warm gradient so glossy surfaces are never
  // flat black. Honey shows clear window-like glints.
  if (s.coat > .001) {
    vec3 R = reflect(-V, n);
    float F = mix(.35, 1., fresnel(nv, .05));
    // window: the direction of the closest point of the slot rectangle
    vec3 cl = vec3(clamp(w.x + R.x*max(-R.z, .05)/max(-R.z, .05), -10., 10.), 0., 0.);
    vec3 cp = vec3(clamp(w.x, -10., 10.), clamp(w.y, 40., 43.2), -25.5);
    vec3 toSlot = cp - w; float sd2 = dot(toSlot, toSlot);
    vec3 sl = toSlot/sqrt(max(sd2, 1e-6));
    float win = smoothstep(.90, .985, dot(R, sl))*2.2/(1. + sd2*.004);
    // crack: the nearest point of the lid line to the reflected ray
    vec3 A = vec3(0., 90., -12.), B = vec3(0., 90., 20.);
    vec3 ab = B - A, aw = w - A;
    float tt = clamp(dot(R, ab), 0., dot(ab, ab));
    float ss = clamp(dot(aw, ab) + tt, 0., dot(ab, ab));
    vec3 near = A + ab*(ss/dot(ab, ab));
    vec3 toLine = near - w; float ld2 = dot(toLine, toLine);
    vec3 ln = toLine/sqrt(max(ld2, 1e-6));
    float streak = smoothstep(.93, .99, dot(R, ln))*2.6;
    // dim warm gradient by R.y
    vec3 grad = vec3(.05, .03, .015)*(.4 + .6*max(R.y, 0.));
    c += s.coat*F*(vec3(1., .74, .46)*win + vec3(1., .66, .30)*streak + grad);
    vec3 Hc = normalize(l + V);
    c += s.coat*slotCol*max(nl, 0.)*min(ggx(max(dot(n, Hc), 0.), .08)*fresnel(max(dot(V, Hc), 0.), .04)*.25, 6.);
  }
  return c*wgt;
}

// One light model per fragment: inside the hive, outside, or both near the
// tunnel mouth. Fog is outside only.
vec3 shade(Surf s, vec3 w){
  vec3 V = normalize(cameraPosition - w);
  float ins = insideAt(w);
  vec3 col = vec3(0.);
  if (ins > .002) col = shadeHive(s, w, V, 1.);
  if (ins < .998) col += shadeOut(s, w, V, 1. - ins);
  // fog: outside only, exponential, thinner high up, stronger towards the sun
  vec3 d = w - cameraPosition; float D = length(d); d /= max(D, 1e-4);
  float h = max(.5*(w.y + cameraPosition.y), 0.);
  float k = (1. - exp(-D*uFog*mix(1., exp(-h/uFogHeight), .7)))*(1. - ins);
  if (k > .0005) {
    vec3 fd = normalize(vec3(d.x, max(d.y, 0.) + .015, d.z));
    vec3 fc = skyBase(fd)*1.05;
    fc += uSunCol*.030*pow(max(dot(fd, uSunDir), 0.), 8.);
    col = mix(col, fc, k);
  }
  return col + s.emit;
}
`;

// Wind in the vertex stage: a gust front travelling along uWindDir, plus a
// quick flutter. Only the vertex stage reads aWind.
export const WIND_GLSL = /* glsl */ `
uniform float uWind, uWindT; uniform vec2 uWindDir; uniform vec3 uCam;
// A gust front travelling along uWindDir, plus a quick flutter. 0..1.
float gust(vec2 xz){
  float g = texture(uNoise, xz*.004 - uWindDir*uWindT*.055).r;
  float f = texture(uNoise, xz*.05 + uWindDir*uWindT*.4).g;
  return clamp(g*.75 + f*.35, 0., 1.);
}
// Wind offset for a vertex at world root, amount 0..1. Horizontal push with a
// small dip, so blades bend rather than slide.
vec3 sway(vec3 root, float amount){
  float g = gust(root.xz);
  float fl = sin(uWindT*7. + root.x*.7 + root.z*.5)*.12;
  float a = (g*.8 + fl)*uWind*amount;
  return vec3(uWindDir.x*a, -a*a*.35, uWindDir.y*a);
}
vec3 sway(vec4 root, float amount){ return sway(root.xyz, amount); }`;

const VERT = (extra, body) => /* glsl */ `
${NOISE_GLSL}
${WIND_GLSL}
attribute vec4 color;
varying vec3 vW, vN; varying vec2 vUv; varying vec4 vC; varying vec4 vS;
#ifdef USE_INSTANCING
attribute vec4 aSeed;
#endif
vec4 tex(vec2 p){ return textureLod(uNoise, p, 0.); }
vec4 tex(vec3 p){ return tex(p.xz + p.y*vec2(.71, .37)); }
${extra}
void main(){
  mat4 M = modelMatrix; vec4 seed = vec4(.5);
  #ifdef USE_INSTANCING
    M = modelMatrix*instanceMatrix; seed = aSeed;
  #endif
  vec4 w = M*vec4(position, 1.);
  mat3 M3 = mat3(M);
  vec3 n = normalize(M3*(normal/max(vec3(dot(M3[0],M3[0]), dot(M3[1],M3[1]), dot(M3[2],M3[2])), 1e-12)));
  vUv = uv; vC = color; vS = seed;
  ${body}
  vW = w.xyz; vN = n;
  gl_Position = projectionMatrix*viewMatrix*w;
}`;

// The fragment stage starts with the surface defaults, the view vector, the
// distance and the noise sampler. Modules then fill in `s`.
const FRAG = (extra, body) => /* glsl */ `
${NOISE_GLSL}
${SKY_GLSL}
${HIVE_GLSL}
${LIGHT_GLSL}
varying vec3 vW, vN; varying vec2 vUv; varying vec4 vC; varying vec4 vS;
// Perturb a normal from the screen derivatives of a height h (in cm), strength
// k. The perturbation is clamped so the normal never flips, even at steep
// grazing views.
vec3 bump(vec3 n, vec3 w, float h, float k){
  vec3 dpdx = dFdx(w), dpdy = dFdy(w);
  float dhdx = dFdx(h), dhdy = dFdy(h);
  vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 g = (r1*dhdx + r2*dhdy) / max(abs(det), 1e-7) * sign(det);
  // relief finer than a pixel would only sparkle in 2x2 blocks: let it go
  float gl = length(g), fp = max(length(dpdx), length(dpdy))*20.;
  k /= 1. + fp*fp;
  return normalize(n - g*k/(1. + k*gl*.9));
}
vec4 tex(vec2 p){ return texture(uNoise, p); }
vec4 tex(vec3 p){ return tex(p.xz + p.y*vec2(.71, .37)); }
${extra}
void main(){
  vec3 V = normalize(cameraPosition - vW);
  float dist = length(cameraPosition - vW);
  Surf s = Surf(vC.rgb, 1., normalize(vN)*(gl_FrontFacing ? 1. : -1.), .6, 0., vec3(1.), 1., vec3(0.), .04, vec3(0.), 0.);
  ${body}
  gl_FragColor = vec4(shade(s, vW), s.a);
  if (!(dot(abs(gl_FragColor.rgb), vec3(1.)) < 1e5)) gl_FragColor.rgb = vec3(0.);
}`;

const DEPTH_FRAG = (extra, cut) => /* glsl */ `
${NOISE_GLSL}
varying vec3 vW, vN; varying vec2 vUv; varying vec4 vC; varying vec4 vS;
vec4 tex(vec2 p){ return texture(uNoise, p); }
vec4 tex(vec3 p){ return tex(p.xz + p.y*vec2(.71, .37)); }
${extra}
void main(){ ${cut} gl_FragColor = vec4(1.); }`;

/**
 * A lit material. `vert` may move `w` (world position), `n`, `vUv`, `vC`;
 * `frag` fills in the surface `s`; `cut` discards holes in the shadow pass.
 * `blend` = alpha blended, no depth write, ordinary blending.
 * `rides` = travels with the camera, left out of motion blur (writes alpha 0).
 */
// Snippets may say smooth(a, b, x) as the scripts do: in GLSL that word is a
// reserved qualifier, and smoothstep is undefined when its edges run downhill.
const glsl = (s) => s.replace(/uniform\s+\w+\s+(uTime|uNoise|uSunDir|uSunCol|uSkyTex|uWindT|uWindDir|uWind|uCam)\s*;/g, '').replace(/\bsmooth\s*\(/g, 'sstep(').replace(/\blerp\s*\(/g, 'mix(');
const SSTEP = '#define TAU 6.2831853\n#define uSun uSunDir\nfloat hash11(float p){ return fract(sin(p*127.1)*43758.5453); }\nfloat hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }\nfloat sstep(float a, float b, float x){ x = clamp((x-a)/(b-a), 0., 1.); return x*x*(3.-2.*x); }\n';

export function lit({ uniforms = {}, vertHead = '', vert = '', fragHead = '', frag = '', cut = '', cutHead = '', side = THREE.FrontSide, blend = false, rides = false, defines = {} }) {
  if (/\baWind\b/.test(vert + vertHead) && !/attribute\s+vec3\s+aWind/.test(vertHead)) vertHead = 'attribute vec3 aWind;\n' + vertHead;
  vertHead = SSTEP + glsl(vertHead);
  vert = glsl(vert);
  fragHead = SSTEP + glsl(cutHead) + glsl(fragHead);
  frag = `{ ${glsl(cut)} }\n` + glsl(frag);   // holes are cut before the surface is worked out
  cutHead = SSTEP + glsl(cutHead);
  cut = glsl(cut);
  const defs = { ...defines, ...(rides ? { RIDES: 1 } : {}) };
  let m;
  if (blend) {
    m = new THREE.ShaderMaterial({
      uniforms: { ...U, ...uniforms }, vertexShader: VERT(vertHead, vert), fragmentShader: FRAG(fragHead, frag), side, defines: defs,
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.SrcAlphaFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
  } else {
    m = new THREE.ShaderMaterial({
      uniforms: { ...U, ...uniforms }, vertexShader: VERT(vertHead, vert), fragmentShader: FRAG(fragHead, frag), side, defines: defs,
    });
    // Opaque materials write alpha 1 (motion blur weight), rides write 0.
    m.fragmentShader = m.fragmentShader.replace('gl_FragColor = vec4(shade(s, vW), s.a);',
      `gl_FragColor = vec4(shade(s, vW), ${rides ? '0.' : '1.'});`);
  }
  m.userData.depth = new THREE.ShaderMaterial({
    uniforms: { ...U, ...uniforms }, vertexShader: VERT(vertHead, vert), fragmentShader: DEPTH_FRAG(cutHead, cut), side: THREE.DoubleSide, colorWrite: false, defines: defs,
  });
  return m;
}

/** Layer of everything that throws a shadow. */
export const CASTS = 1;
export const casts = (mesh) => (mesh.layers.enable(CASTS), mesh);
