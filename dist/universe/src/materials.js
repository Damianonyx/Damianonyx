import * as THREE from '../vendor/three.module.min.js';
import { U, NOISE_TEX } from './shared.js';
import { guillocheNormal, perlageNormal, brushedNormal, scrollNormal } from './textures.js';

/**
 * Adds the shared behaviour of this film's surfaces to a stock material:
 *  - worn metal: roughness breaks up with noise, so highlights are never clean
 *  - recess:     reflections die away deep inside the closed case
 *  - reveal:     the surface only exists behind the reassembly sweep
 *  - warp:       tunnel space-time distortion, in view space
 */
export function finish(mat, { wear = 0.5, wearScale = 0.55, recess = false, reveal = false, warp = false, gem = 0 } = {}) {
  const key = `chronos-${wear}-${wearScale}-${recess}-${reveal}-${warp}-${gem}`;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vWp; varying vec3 vOp;
${warp ? WARP_VERT : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
{ vec4 cw = vec4(transformed, 1.);
  #ifdef USE_INSTANCING
    cw = instanceMatrix * cw;
  #endif
  vWp = (modelMatrix * cw).xyz; }
vOp = position;
${warp ? 'mvPosition.xyz = warpView(mvPosition.xyz); gl_Position = projectionMatrix * mvPosition;' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWp; varying vec3 vOp;
uniform float uReveal, uRecess, uTime, uTunnel;
${NOISE_TEX}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
${reveal ? REVEAL_FRAG : ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
{ vec2 wp = vOp.xy*${wearScale.toFixed(3)} + vOp.z*vec2(.37,.61);
  float wear = nfbm(wp)*.65 + nz(wp*7.3)*.35;
  roughnessFactor = clamp(roughnessFactor*(1. + ${wear.toFixed(3)}*(wear-.42)*2.6), .02, 1.); }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
${recess ? RECESS_FRAG : ''}
${gem ? GEM_FRAG.replace('GEM', gem.toFixed(3)) : ''}`)
      .replace('#include <opaque_fragment>', `${reveal ? 'outgoingLight += revealGlow;' : ''}
${warp ? HAZE_FRAG : ''}
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

export const WARP_VERT = /* glsl */ `
uniform float uWarp, uTime;
vec3 warpView(vec3 p){
  float d = -p.z;
  float k = uWarp * smoothstep(3., 26., d);
  float a = k * (.55*sin(d*.085 - uTime*.9) + d*.011);
  float c = cos(a), s = sin(a);
  p.xy = mat2(c,-s,s,c) * p.xy * (1. + k*.16*sin(d*.32 - uTime*2.6));
  return p;
}`;

const REVEAL_FRAG = /* glsl */ `
vec3 revealGlow = vec3(0.);
if (uReveal < 6.2831) {
  float ang = atan(vWp.x, vWp.y); if (ang < 0.) ang += 6.28318530718;
  ang += (nz(vWp.xy*.5+vWp.z)-.5)*.10;
  float behind = uReveal - ang;
  if (behind < 0.) discard;
  revealGlow = vec3(7.,3.4,1.1) * exp(-behind*26.) + vec3(1.6,.62,.14)*exp(-behind*5.);
}`;

// Distance swallows the tunnel into indigo, so the rings read as depth.
const HAZE_FRAG = /* glsl */ `
{ float dist = length(vViewPosition);
  float hz = 1. - exp(-pow(dist*.034, 1.7));
  float face = abs(dot(normalize(vViewPosition), normalize(vNormal)));
  outgoingLight = mix(outgoingLight, vec3(.006,.011,.034) + outgoingLight*vec3(.05,.045,.07), hz);
  outgoingLight *= uTunnel * smoothstep(.5, 2.2, dist); }`;

const RECESS_FRAG = /* glsl */ `
{ float deep = smoothstep(.12, -.95, vWp.z);
  float rim = smoothstep(1.7, 2.75, length(vWp.xy));
  float occ = 1. - uRecess * clamp(deep*.62 + deep*rim*.5, 0., .93);
  reflectedLight.indirectSpecular *= occ;
  reflectedLight.indirectDiffuse *= occ; }`;

// Light entering a cut stone, bouncing off the pavilion and coming back out.
const GEM_FRAG = /* glsl */ `
#ifdef ENVMAP_TYPE_CUBE_UV
{ vec3 gv = -geometryViewDir;
  vec3 gn = normalize(normal);
  vec3 r1 = refract(gv, gn, 1./1.77);
  vec3 f1 = normalize(floor(vOp*9.+.5) + vec3(.13,.31,.7));
  vec3 r2 = reflect(r1, normalize(mix(-gn, f1*sign(dot(f1,r1))*-1., .55)));
  vec3 rw = inverseTransformDirection(r2, viewMatrix);
  vec3 e = textureCubeUV(envMap, envMapRotation * rw, .06).rgb;
  vec3 rb = inverseTransformDirection(reflect(r1, gn.zxy), viewMatrix);
  e += textureCubeUV(envMap, envMapRotation * rb, .12).rgb*.6;
  e = e*e/(e+vec3(1.1));   // facets either blaze or go dark
  totalEmissiveRadiance += diffuseColor.rgb * e * GEM; }
#endif`;

export function buildMaterials() {
  const guilloche = guillocheNormal();
  const perlage = perlageNormal();
  const brushed = brushedNormal();
  const scroll = scrollNormal();
  const n = (x) => new THREE.Vector2(x, x);
  const GOLD = new THREE.Color(1.0, 0.66, 0.27);
  const ROSE = new THREE.Color(0.98, 0.53, 0.33);
  const PALE = new THREE.Color(1.0, 0.8, 0.5);
  const std = (p) => new THREE.MeshStandardMaterial({ metalness: 1, ...p });

  const M = {
    textures: { guilloche, perlage, brushed, scroll },
    // case and dial
    goldPolished: finish(std({ color: GOLD, roughness: 0.13 }), { wear: 0.7, reveal: true }),
    goldSatin: finish(std({ color: GOLD, roughness: 0.34 }), { wear: 0.4, reveal: true }),
    goldEngraved: finish(std({ color: GOLD, roughness: 0.2, normalMap: scroll, normalScale: n(1.15) }), { wear: 0.6, reveal: true }),
    // parts that fly in whole
    gold: finish(std({ color: GOLD, roughness: 0.15 }), { wear: 0.6 }),
    goldNumeral: finish(std({ color: PALE, roughness: 0.27 }), { wear: 0.16 }),
    goldScroll: finish(std({ color: GOLD, roughness: 0.22, normalMap: scroll, normalScale: n(1.1) }), { wear: 0.6 }),
    enamel: finish(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0.012, 0.045, 0.2),
        metalness: 0.62,
        roughness: 0.3,
        normalMap: guilloche,
        normalScale: n(0.75),
        clearcoat: 1,
        clearcoatRoughness: 0.05,
      }),
      { wear: 0.2 },
    ),
    // movement
    wheel: finish(std({ color: GOLD, roughness: 0.27, normalMap: brushed, normalScale: n(0.3) }), { wear: 0.55, recess: true }),
    wheelRose: finish(std({ color: ROSE, roughness: 0.24, normalMap: brushed, normalScale: n(0.3) }), { wear: 0.55, recess: true }),
    wheelPale: finish(std({ color: PALE, roughness: 0.22 }), { wear: 0.6, recess: true }),
    steel: finish(std({ color: new THREE.Color(0.72, 0.74, 0.78), roughness: 0.16 }), { wear: 0.6, recess: true }),
    blued: finish(std({ color: new THREE.Color(0.05, 0.13, 0.52), roughness: 0.16 }), { wear: 0.4, recess: true }),
    plate: finish(std({ color: new THREE.Color(0.86, 0.6, 0.3), roughness: 0.36, normalMap: perlage, normalScale: n(0.55) }), { wear: 0.4, recess: true }),
    bridge: finish(std({ color: GOLD, roughness: 0.25, normalMap: scroll, normalScale: n(0.8) }), { wear: 0.5, recess: true }),
    sapphire: finish(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0.012, 0.055, 0.5),
        metalness: 0.45,
        roughness: 0.03,
        clearcoat: 1,
        clearcoatRoughness: 0.01,
        flatShading: true,
      }),
      { wear: 0, gem: 0.85 },
    ),
    // tunnel
    tunnelGold: finish(std({ color: new THREE.Color(1.0, 0.58, 0.19), roughness: 0.25, normalMap: scroll, normalScale: n(0.9) }), { wear: 0.8, warp: true, wearScale: 0.16 }),
    tunnelRose: finish(std({ color: new THREE.Color(0.86, 0.36, 0.15), roughness: 0.27, normalMap: scroll, normalScale: n(0.8) }), { wear: 0.8, warp: true, wearScale: 0.16 }),
    tunnelDark: finish(std({ color: new THREE.Color(0.42, 0.33, 0.27), roughness: 0.3, normalMap: scroll, normalScale: n(0.7) }), { wear: 0.8, warp: true, wearScale: 0.16 }),
  };
  return M;
}
