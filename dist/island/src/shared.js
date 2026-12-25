// The light every surface stands in: one set of uniforms, one shading model,
// and a factory that gives each material a matching shadow material.
import * as THREE from 'three';
import { SUN, WIND } from './layout.js';

const f = (x) => ({ value: x });
const c = (r = 0, g = 0, b = 0) => ({ value: new THREE.Vector3(r, g, b) });

export const U = {
  uTime: f(0),
  // key light: the sun, later the moon
  uKeyDir: { value: new THREE.Vector3(...SUN).normalize() },
  uKeyCol: c(3, 2.8, 2.4),
  uAmbS: c(0.4, 0.6, 0.9),
  uAmbG: c(0.3, 0.3, 0.2),
  // sky
  uZenith: c(), uHorizon: c(), uGlow: c(), uDusk: c(), uCloudLit: c(), uCloudDark: c(),
  uCover: f(0.4), uStorm: f(0), uNight: f(0), uCloudT: f(0),
  uFlash: f(0), uFlashDir: c(1, 0.2, 0),
  // air
  uFog: f(0.0006), uFogTint: c(1, 1, 1),
  uWind: f(0.15), uWindDir: { value: new THREE.Vector2(...WIND).normalize() }, uWindT: f(0),
  uWet: f(0),
  // lanterns: xyz and strength
  uLan: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
  uLanOn: f(0), uLanCol: c(1, 0.56, 0.2),
  // shadows: a crisp map that follows the camera, and one for the whole island
  uShN: f(null), uShF: f(null), uShNM: { value: new THREE.Matrix4() }, uShFM: { value: new THREE.Matrix4() }, uShNOn: f(1),
  // baked maps
  uNoise: f(null), uMap: f(null), uMapN: f(null), uFar: f(null), uCaustic: f(null),
};

/** Metres covered by the island map and by the sea-floor map. */
export const SPAN = 320, FAR_SPAN = 1280;

export const NOISE_GLSL = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
float h12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
`;

/* The sky without its clouds. Fog and reflections fade into this too, so the
   horizon never shows a seam. */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uZenith,uHorizon,uGlow,uDusk,uKeyDir,uFlashDir; uniform float uFlash,uNight,uStorm;
vec3 skyBase(vec3 d){
  float y = max(d.y, 0.);
  vec3 c = mix(uHorizon, uZenith, 1. - exp(-y*3.6 - y*y*2.));
  float s = max(dot(d, uKeyDir), 0.);
  c += uGlow*(.16*pow(s, 5.) + .5*pow(s, 40.));
  float west = .5 + .5*dot(normalize(d.xz + 1e-5), normalize(vec2(-.93,-.36)));
  c += uDusk*exp(-y*6.5)*west*west*west;
  c += uDusk.bgr*.22*exp(-y*2.2)*west;
  c += uFlash*vec3(.36,.42,.62)*(.10 + .9*exp(-6.*acos(clamp(dot(d, normalize(uFlashDir)), -1., 1.))*.55));
  return c;
}`;

const LIGHT_GLSL = /* glsl */ `
uniform vec3 uKeyCol,uAmbS,uAmbG,uFogTint,uLanCol; uniform float uFog,uWet,uLanOn; uniform vec4 uLan[6];
uniform highp sampler2DShadow uShN; uniform highp sampler2DShadow uShF;
uniform mat4 uShNM,uShFM; uniform float uShNOn;
uniform sampler2D uMap;
float tap4(highp sampler2DShadow m, vec3 a, float r){
  float s = texture(m, vec3(a.xy + vec2( r, .4*r), a.z)) + texture(m, vec3(a.xy + vec2(-.4*r, r), a.z))
          + texture(m, vec3(a.xy + vec2(-r,-.4*r), a.z)) + texture(m, vec3(a.xy + vec2(.4*r,-r), a.z));
  return s*.25;
}
float shadowAt(vec3 w, vec3 n){
  if (uShNOn > .5) {
    vec3 a = (uShNM*vec4(w + n*.05, 1.)).xyz*.5 + .5;
    vec2 e = abs(a.xy - .5);
    if (max(e.x, e.y) < .49 && a.z < 1.) return tap4(uShN, vec3(a.xy, a.z - .0012), .0011);
  }
  vec3 a = (uShFM*vec4(w + n*.35, 1.)).xyz*.5 + .5;
  vec2 e = abs(a.xy - .5);
  if (max(e.x, e.y) > .495 || a.z > 1.) return 1.;
  return tap4(uShF, vec3(a.xy, a.z - .0016), .0008);
}
vec3 airlight(vec3 d){ return skyBase(normalize(vec3(d.x, max(d.y, 0.) + .015, d.z)))*uFogTint; }
vec3 fog(vec3 col, vec3 w){
  vec3 d = w - cameraPosition; float D = length(d); d /= D;
  float h = max(.5*(w.y + cameraPosition.y), 0.);
  float k = 1. - exp(-D*uFog*mix(1., exp(-h*.02), .7));
  return mix(col, airlight(d), k);
}
struct Surf { vec3 alb; float a; vec3 n; float rough; float trans; float ao; vec3 emit; float spec; };
float ggx(float nh, float r){ float a=r*r, a2=a*a, d=nh*nh*(a2-1.)+1.; return a2/(3.14159*d*d); }
vec3 shade(Surf s, vec3 w){
  vec3 V = normalize(cameraPosition - w), L = uKeyDir;
  // under the canopy the sky is mostly leaves
  vec4 m = texture(uMap, w.xz/${SPAN.toFixed(1)} + .5);
  float under = m.b*(1. - smoothstep(1., 9., w.y - m.r));
  float ao = s.ao*(1. - .50*under);
  float soak = uWet*smoothstep(-.1,.7,s.n.y)*(1. - .7*under);
  s.alb *= 1. - .42*soak; s.rough = mix(s.rough, .22, soak*.8); s.spec = mix(s.spec, .05, soak);
  float nl = dot(s.n, L), sh = shadowAt(w, s.n);
  vec3 key = uKeyCol*sh;
  float wrap = max((nl + .25*s.trans)/(1. + .25*s.trans), 0.);
  vec3 c = s.alb*key*wrap*.3183;
  // light coming through leaves and sails turns warmer and richer
  c += s.alb*vec3(1.25,1.15,.55)*key*s.trans*(.16*max(-nl,0.) + .30*pow(max(dot(-L,V),0.),4.)*(1.-.4*max(nl,0.)));
  vec3 amb = mix(uAmbG, uAmbS, s.n.y*.5+.5);
  amb = mix(amb, amb*vec3(.72,1.,.55), under*.8);
  c += s.alb*amb*ao;
  float nv = max(dot(s.n,V), .05);
  vec3 H = normalize(L+V);
  float fr = s.spec + (1.-s.spec)*pow(1.-max(dot(V,H),0.), 5.);
  c += key*max(nl,0.)*min(ggx(max(dot(s.n,H),0.), s.rough)*fr*.25/mix(nv,1.,.4), 6.);
  float frv = s.spec + (1.-s.spec)*pow(1.-nv, 5.)*(1.-s.rough);
  vec3 R = reflect(-V, s.n);
  c += frv*ao*ao*mix(uAmbG, skyBase(R), smoothstep(-.3,.35,R.y))*(1.-.6*s.rough);
  if (uFlash > .003) {
    vec3 F = normalize(vec3(uFlashDir.x, .55, uFlashDir.z));
    c += s.alb*vec3(.62,.74,1.)*uFlash*(.5 + 1.9*max(dot(s.n,F),0.) + .5*s.trans)*ao;
  }
  if (uLanOn > .003) for (int i=0;i<6;i++) {
    vec3 l = uLan[i].xyz - w; float d2 = dot(l,l);
    if (d2 > 700.) continue;
    l /= sqrt(d2);
    float a = uLan[i].w*uLanOn/(.35 + d2)*(1. - smoothstep(300.,700.,d2));
    c += uLanCol*a*(s.alb*(max(dot(s.n,l)*.8+.2,0.) + .35*s.trans) + .02*ggx(max(dot(s.n,normalize(l+V)),0.), max(s.rough,.3)));
  }
  return c*1. + s.emit;
}`;

const WIND_GLSL = /* glsl */ `
uniform float uWind,uWindT; uniform vec2 uWindDir;
float gust(vec2 p){ return texture2D(uNoise, p*.004 - uWindDir*uWindT*.055).r; }`;

const VERT = (extra, body) => /* glsl */ `
${NOISE_GLSL}${WIND_GLSL}
attribute vec4 color;
varying vec3 vW, vN; varying vec2 vUv; varying vec4 vC;
#ifdef USE_INSTANCING
attribute vec4 aSeed;
#endif
${extra}
void main(){
  mat4 M = modelMatrix; vec4 seed = vec4(.5);
  #ifdef USE_INSTANCING
    M = modelMatrix*instanceMatrix; seed = aSeed;
  #endif
  vec4 w = M*vec4(position, 1.);
  vec3 n = normalize(mat3(M)*normal);
  vUv = uv; vC = color;
  ${body}
  vW = w.xyz; vN = n;
  gl_Position = projectionMatrix*viewMatrix*w;
}`;

const FRAG = (extra, body) => /* glsl */ `
${NOISE_GLSL}${SKY_GLSL}${LIGHT_GLSL}
varying vec3 vW, vN; varying vec2 vUv; varying vec4 vC;
${extra}
void main(){
  Surf s = Surf(vC.rgb, 1., normalize(vN)*(gl_FrontFacing ? 1. : -1.), .8, 0., 1., vec3(0.), .04);
  ${body}
  gl_FragColor = vec4(fog(shade(s, vW), vW), s.a);
}`;

const DEPTH_FRAG = (extra, cut) => /* glsl */ `
${NOISE_GLSL}
varying vec3 vW, vN; varying vec2 vUv; varying vec4 vC;
${extra}
void main(){ ${cut} gl_FragColor = vec4(1.); }`;

/**
 * A lit material. `vert` may move `w` (world position), `n`, `vUv`, `vC`;
 * `frag` fills in the surface `s`; `cut` discards holes in the shadow pass.
 */
export function lit({ uniforms = {}, vertHead = '', vert = '', fragHead = '', frag = '', cut = '', cutHead = '', side = THREE.FrontSide, a2c = false, defines = {} }) {
  const m = new THREE.ShaderMaterial({
    uniforms: { ...U, ...uniforms }, vertexShader: VERT(vertHead, vert), fragmentShader: FRAG(fragHead, frag), side, defines: { ...defines },
  });
  m.alphaToCoverage = a2c;
  m.userData.depth = new THREE.ShaderMaterial({
    uniforms: { ...U, ...uniforms }, vertexShader: VERT(vertHead, vert), fragmentShader: DEPTH_FRAG(cutHead, cut), side: THREE.DoubleSide, colorWrite: false, defines: { ...defines },
  });
  return m;
}

export { LIGHT_GLSL, WIND_GLSL };
/** Layer of everything that throws a shadow. */
export const CASTS = 1;
export const casts = (mesh) => (mesh.layers.enable(CASTS), mesh);
