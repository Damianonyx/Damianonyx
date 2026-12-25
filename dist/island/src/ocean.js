// The sea. Three bands of waves are summed on the graphics card each frame, each
// moving at the speed real deep-water waves of its length move (w^2 = g k).
// Near land they hand over to breakers that follow the coastline. The surface
// bends what lies beneath it and soaks up red light first, as clear water does.
import * as THREE from 'three';
import { U, SPAN, FAR_SPAN, NOISE_GLSL, SKY_GLSL, LIGHT_GLSL } from './shared.js';
import { SKYMAP_GLSL } from './sky.js';
import { LAGOON, FALL, WIND } from './layout.js';
import { SHORE_K, swell, rain, shoreTravel } from './timeline.js';
import { rng, lerp, clamp, smooth, TAU } from './util.js';
import { pass, drawTo } from './quad.js';

const G = 9.81, N = 256;
/** tile size, shortest and longest wave, waves, slope when calm and in the storm */
const BANDS = [
  { L: 173, lo: 9, hi: 62, n: 44, calm: 0.026, wild: 0.17, spread: 0.55 },
  { L: 41, lo: 1.9, hi: 9, n: 44, calm: 0.062, wild: 0.13, spread: 0.9 },
  { L: 9.7, lo: 0.24, hi: 1.9, n: 48, calm: 0.088, wild: 0.12, spread: 1.4 },
];
const MAX = 48;

function spectrum(b, seed) {
  const r = rng(seed), waves = [];
  for (let i = 0; i < b.n; i++) {
    const len = b.lo * Math.pow(b.hi / b.lo, (i + r()) / b.n);
    // half the long waves belong to the calm sea, half to the storm
    const stormy = b.L > 100 ? i % 2 === 1 : r() < 0.5;
    const dir = stormy ? Math.atan2(WIND[1], WIND[0]) : -1.75, a = dir + r.gauss() * b.spread * 0.5;
    const k = b.L / len, x = Math.round(Math.cos(a) * k), z = Math.round(Math.sin(a) * k);
    if (!x && !z) continue;
    const l = b.L / Math.hypot(x, z), unit = (l / TAU) * Math.sqrt(2 / b.n) * r.range(0.6, 1.4);
    waves.push({ x, z, unit, stormy, phase: r() * TAU, om: Math.sqrt((G * TAU) / l) });
  }
  return waves;
}

const SUM = /* glsl */ `
precision highp float;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
in vec2 vUv; uniform vec4 uW[${MAX}]; uniform float uL,uOm[${MAX}],uChop;
void main(){
  vec3 D = vec3(0.); vec2 S = vec2(0.); float xx=0.,zz=0.,xz=0.;
  for (int i=0;i<${MAX};i++){
    vec4 w = uW[i]; if (w.z == 0.) continue;
    vec2 k = w.xy*6.2831853/uL; float kl = length(k); vec2 d = k/kl;
    float p = dot(w.xy, vUv)*6.2831853 - uOm[i] + w.w, c = cos(p), s = sin(p);
    D += vec3(-d.x*s*uChop, c, -d.y*s*uChop)*w.z;
    S -= k*w.z*s;
    float q = w.z*c*uChop*kl; xx -= d.x*d.x*q; zz -= d.y*d.y*q; xz -= d.x*d.y*q;
  }
  o0 = vec4(D, (1.+xx)*(1.+zz) - xz*xz);
  o1 = vec4(S, 0., 1.);
}`;

const CAUSTIC = /* glsl */ `
varying vec2 vUv; uniform float uTime;
void main(){
  // light folded by the surface, tiling, after a well-known iterative pattern
  vec2 p = mod(vUv*6.2831853, 6.2831853) - 250.; vec2 i = p; float c = 1., t = uTime*.62 + 23.;
  for (int n=0;n<5;n++){
    float q = t*(1. - 3.5/float(n+1));
    i = p + vec2(cos(q-i.x)+sin(q+i.y), sin(q-i.y)+cos(q+i.x));
    c += 1./length(vec2(p.x/(sin(i.x+q)/.005), p.y/(cos(i.y+q)/.005)));
  }
  c = 1.17 - pow(c/5., 1.4);
  gl_FragColor = vec4(vec3(clamp(pow(abs(c), 7.), 0., 3.)), 1.);
}`;

const SHORE = /* glsl */ `
uniform float uTravel,uSwell;
float shorePhi(vec2 p){ return 1.1*sin(p.x*.045+p.y*.021+1.) + .8*sin(p.y*.067-p.x*.038) + .4*sin(p.x*.13+p.y*.11); }
// height of the breakers and how much foam they carry; s is metres offshore
vec2 shore(vec2 p, float s){
  float ph = ${SHORE_K.toFixed(3)}*s + uTravel + shorePhi(p);
  float m = mod(ph, 6.2831853), c = .5 + .5*cos(ph + .6*sin(ph));
  float env = smoothstep(-1.,7.,s)*(1.-smoothstep(20.,66.,s));
  float h = mix(.26, 2.3, uSwell)*env*(pow(c, 2.6) - .2);
  h += smoothstep(9.,0.,s)*mix(.09,.42,uSwell)*(.45 + .95*cos(ph-.8));
  float reach = mix(9., 42., uSwell);
  float f = smoothstep(.80,.99,c)*smoothstep(reach*1.2, 3., s)*.95;
  f = max(f, exp(-m*mix(.95,.5,uSwell))*smoothstep(reach, 0., s)*mix(.62,.9,uSwell));
  return vec2(h, f);
}`;

const VERT = /* glsl */ `
${NOISE_GLSL}${SHORE}
varying vec3 vW; varying vec2 vQ; varying vec2 vS; varying float vAtt;
uniform sampler2D uMap,uFar,uD0,uD1,uD2; uniform vec3 uL; uniform vec2 uTan; uniform mat4 uCamW; uniform float uTop,uLevel;
#ifdef LAGOON
void main(){
  vec4 w = modelMatrix*vec4(position,1.);
  vQ = w.xz; vAtt = 0.; vS = vec2(0.);
  vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w;
}
#else
vec2 land(vec2 p){ return max(abs(p.x),abs(p.y)) < ${(SPAN / 2 - 3).toFixed(1)} ? textureLod(uMap, p/${SPAN.toFixed(1)}+.5, 0.).rg : textureLod(uFar, clamp(p/${FAR_SPAN.toFixed(1)}+.5,0.,1.), 0.).rg; }
void main(){
  // a grid laid over the picture and dropped onto the water
  float ny = mix(-1.3, uTop, 1.-pow(1.-position.y, 1.7));
  vec3 d = mat3(uCamW)*vec3(position.x*1.22*uTan.x, ny*uTan.y, -1.);
  float h = max(cameraPosition.y, .4), t = d.y < -1e-5 ? h/-d.y : 1e9;
  t = min(t, 7000./length(d.xz));
  vec2 q = cameraPosition.xz + d.xz*t;
  float dist = length(d)*t, gap = max(dist*.0075, dist*dist/h*.0036);
  vec2 g = land(q); float depth = -g.x;
  vAtt = clamp(depth/6., .06, 1.);
  float far = 1.-smoothstep(500., 2600., dist);
  vec3 D = textureLod(uD0, q/uL.x, max(log2(gap*${N}./uL.x),0.)).xyz*vAtt
         + textureLod(uD1, q/uL.y, max(log2(gap*${N}./uL.y),0.)).xyz*mix(.3,1.,vAtt)
         + textureLod(uD2, q/uL.z, max(log2(gap*${N}./uL.z),0.)).xyz*smoothstep(60.,10.,dist);
  D *= far;
  vec2 a = shore(q, g.y);
  // slope of the breakers, from their neighbours
  float e = 1.2; vec2 gx = land(q+vec2(e,0.)), gz = land(q+vec2(0.,e));
  vS = g.y < 70. ? vec2(shore(q+vec2(e,0.),gx.y).x - a.x, shore(q+vec2(0.,e),gz.y).x - a.x)/e : vec2(0.);
  vec3 w = vec3(q.x, 0., q.y) + D; w.y += a.x;
  vQ = q; vW = w;
  gl_Position = projectionMatrix*viewMatrix*vec4(w,1.);
}
#endif`;

const FRAG = /* glsl */ `
${NOISE_GLSL}${SKY_GLSL}${LIGHT_GLSL}${SKYMAP_GLSL}${SHORE}
varying vec3 vW; varying vec2 vQ; varying vec2 vS; varying float vAtt;
uniform mat4 projectionMatrix; uniform sampler2D uD0,uD1,uS0,uS1,uS2,tScene,tDepth,uFar; uniform vec3 uL,uSigma,uScatter,uShip; uniform vec2 uRes,uNF,uHead; uniform float uRain,uShipV,uFoamLit;
float viewZ(vec2 uv){ float d = texture2D(tDepth, uv).x; return uNF.x*uNF.y/(uNF.y - d*(uNF.y-uNF.x)); }
vec2 rings(vec2 p){
  // raindrops: one ring per cell, reborn at a new spot each time
  vec2 s = vec2(0.);
  for (int k=0;k<2;k++){
    vec2 q = p*(k==0?2.1:3.4) + float(k)*17.3, c = floor(q);
    float r = h12(c+3.7), t = uTime*(1.4+r*.6) + r*9., n = floor(t), a = fract(t);
    vec2 o = q - c - .5 - (vec2(h12(c+n*1.7), h12(c.yx+n*2.3))-.5)*.5; float l = length(o);
    s += o/(l+.001)*sin((l-a*.5)*42.)*smoothstep(.09,0.,abs(l-a*.5))*(1.-a)*step(r, .85);
  }
  return s;
}
// could a ray from p towards r meet something of radius a and height h at c?
bool near(vec3 p, vec3 r, vec2 c, float a, float h){
  vec2 o = c - p.xz; float l = length(r.xz) + 1e-4, s = max(dot(o, r.xz)/l, 0.);
  return length(o - r.xz/l*s) < a && p.y + r.y/l*max(s-a,0.) < h;
}
void main(){
  vec2 suv = gl_FragCoord.xy/uRes;
  vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
  vec2 q = vQ; float foam = 0., foamSoft = 0.; vec2 sl;
  mat2 R1 = mat2(.80,.60,-.60,.80);
#ifdef LAGOON
  vec2 o = vW.xz - vec2(${FALL.x.toFixed(2)},${(FALL.z + 1.6).toFixed(2)}); o.x *= .55; float r = length(o);
  sl = texture2D(uS2, q/uL.z*1.3).xy*.30 + texture2D(uS2, R1*q/uL.z*2.9).xy*.28 + texture2D(uS1, q/uL.y).xy*.10;
  sl *= 1. + 2.4*exp(-r*.22);
  sl += o/(r+.01)*(cos(r*3.1-uTime*6.8) + .6*cos(r*5.3-uTime*9.1+1.))*.13*exp(-r*.24);
  foam = smoothstep(5.2, .8, r + 1.6*(texture2D(uNoise, q*.16-vec2(0.,uTime*.10)).r-.5));
  foamSoft = exp(-r*.34)*.75;
  float att = .3, depthFade = 1.;
#else
  float att = vAtt;
  float slick = texture2D(uNoise, q*.0061 + uTime*.0015).r;
  sl = texture2D(uS0, q/uL.x).xy*att + texture2D(uS1, q/uL.y).xy*mix(.35,1.,att);
  sl += texture2D(uS2, q/uL.z).xy*mix(.55,1.1,slick) + texture2D(uS2, R1*q/(uL.z*.29)).xy*.55*exp(-dist*.03);
  sl += vS;
  vec4 d0 = texture2D(uD0, q/uL.x), d1 = texture2D(uD1, q/uL.y);
  float s = max(abs(q.x),abs(q.y)) < ${(SPAN / 2 - 3).toFixed(1)} ? texture2D(uMap, q/${SPAN.toFixed(1)}+.5).g : texture2D(uFar, clamp(q/${FAR_SPAN.toFixed(1)}+.5,0.,1.)).g;
  // whitecaps where the surface folds over itself
  float fold = (1.-d0.w)*att + (1.-d1.w)*.8;
  foam = smoothstep(.34,.95, fold)*uSwell;
  foamSoft = smoothstep(.1,.8, fold)*uSwell*.55;
  vec2 sh = shore(q, s);
  foam = max(foam, sh.y); foamSoft = max(foamSoft, sh.y*.7);
  // the ship's wake: churned water astern and the two arms of a V
  vec2 b = q - uShip.xz; float back = -dot(b, uHead), side = dot(b, vec2(-uHead.y, uHead.x));
  if (back > -14. && back < 90.) {
    float bow = back + 12., arm = abs(abs(side) - max(bow,0.)*.30 - .8), w1 = 1.1 + max(back,0.)*.05;
    float churn = smoothstep(w1+1.4, w1-.8, abs(side))*smoothstep(9.,12.,back)*exp(-max(back-11.,0.)*.035);
    float arms = smoothstep(.9 + bow*.035, 0., arm)*smoothstep(0.,3.,bow)*exp(-bow*.045);
    foam = max(foam, uShipV*max(churn*.78, arms*.72)); foamSoft = max(foamSoft, uShipV*churn);
    sl += uShipV*vec2(-uHead.y,uHead.x)*sign(side)*arms*.28*sin(bow*1.7+side*2.);
  }
#endif
  if (uRain > .01 && dist < 60.) sl += rings(vW.xz)*.34*uRain*exp(-dist*.05);
  vec3 Nn = normalize(vec3(-sl.x, 1., -sl.y));
  float nv = dot(Nn,V); if (nv < .04) { Nn = normalize(Nn + V*(.04-nv)); nv = .04; }

  /* what lies below, bent by the surface */
  float zw = -(viewMatrix*vec4(vW,1.)).z, k = dist/zw;
  float z0 = viewZ(suv), thick = (z0-zw)*k;
  vec2 bend = (viewMatrix*vec4(Nn.x,0.,Nn.z,0.)).xy*vec2(uRes.y/uRes.x,1.)*(.30*clamp(thick*.6,0.,1.)/(1.+zw*.06));
  float z1 = viewZ(suv+bend); if (z1 < zw) { bend = vec2(0.); z1 = z0; }
  thick = max((z1-zw)*k, 0.);
  vec3 floorCol = texture2D(tScene, suv+bend).rgb;
  float down = thick*max(V.y,.06), path = thick + down*.7;
  vec3 T = exp(-uSigma*path);
  vec3 key = uKeyCol*mix(.45,1.,shadowAt(vW, vec3(0.,1.,0.)));
  vec3 lightIn = key*max(uKeyDir.y,.05)*.32 + uAmbS + uFlash*vec3(.4,.5,.7);
  vec3 below = floorCol*T + uScatter*lightIn*(1.-exp(-uSigma.zyz*path*vec3(2.2,2.,2.2)));
#ifndef LAGOON
  // sunlight glowing through the thin backs of the waves
  below += vec3(.02,.30,.27)*lightIn*clamp(vW.y*.35+length(vS)*.55,0.,1.4)*pow(1.-nv,1.5)*(.35+.65*max(dot(V,-uKeyDir),0.))*mix(.7,.9,uSwell);
#endif

  /* what lies above, mirrored */
  float far = clamp(dist/420.,0.,1.), F = .02 + .98*pow(1.-nv, 5.)*mix(1.,.62,far);
  vec3 R = reflect(-V,Nn); R.y = abs(R.y);
  vec3 refl = mirrorSky(normalize(R + vec3(0.,.02+.10*far,0.)), 1.5+2.5*far);
#ifdef SSR
#ifdef LAGOON
  if (F > .03) {
#else
  if (F > .03 && (near(vW,R,vec2(0.),124.,48.) || near(vW,R,uShip.xz,20.,34.))) {
#endif
    vec3 p = (viewMatrix*vec4(vW,1.)).xyz, dr = (viewMatrix*vec4(R,0.)).xyz; float st = .35 + dist*.012, tr = st*(.6+.8*h12(gl_FragCoord.xy));
    for (int i=0;i<SSR;i++){
      vec3 h = p + dr*tr; if (h.z > -.2) break;
      vec4 c = projectionMatrix*vec4(h,1.); vec2 u = c.xy/c.w*.5+.5;
      if (u.x<0.||u.x>1.||u.y>1.||u.y<0.) break;
      float z = viewZ(u), gapz = -h.z - z;
      if (gapz > 0. && gapz < st*2.6+1.) {
        vec2 e = smoothstep(vec2(0.),vec2(.08),u)*smoothstep(vec2(1.),vec2(.94),u);
        refl = mix(refl, min(texture2D(tScene,u).rgb, vec3(4.)), e.x*e.y); break;
      }
      st *= 1.38; tr += st;
    }
  }
#endif
  vec3 col = mix(below, refl, F);
  // the sun's or the moon's glitter; distant ripples blur into a broad path of light
  vec3 H = normalize(uKeyDir+V);
  vec3 Nf = normalize(mix(Nn, vec3(0.,1.,0.), far*.35));
  float a = mix(.075, .30, sqrt(far)) + .05*uSwell, nh = max(dot(Nf,H),0.);
  col += key*min(ggx(nh, a)*(.02+.98*pow(1.-max(dot(V,H),0.),5.))*.25/max(nv,.12), 14.)*max(uKeyDir.y,.12)*1.5;

  /* foam, lit like snow */
  vec4 f1 = texture2D(uNoise, q*.135+vec2(uTime*.006,0.)+sl*.03), f2 = texture2D(uNoise, R1*q*.41-vec2(0.,uTime*.011));
  float lace = f1.b*.50 + f2.b*.34 + f2.a*.22;
  float amt = smoothstep(1.02-foam, 1.32-foam*.72, lace+.18*foam)*clamp(foam*1.6,0.,1.);
  amt = max(amt, foam*foam*.72);
  // a bright hem where water meets sand and stone
  float hem = smoothstep(.16,.02, down)*smoothstep(0.,.012,down)*(.35+.65*smoothstep(.35,.6,lace));
#ifdef LAGOON
  hem *= .22;
#endif
  amt = clamp(max(amt, hem*.85), 0., 1.);
  col = mix(col, uScatter*lightIn*1.6 + col*.6, clamp(foamSoft,0.,1.)*.5);
  vec3 fl = key*(.26+.10*max(dot(Nn,uKeyDir),0.)) + uAmbS*.95 + uFlash*vec3(.62,.74,1.)*1.2;
  if (uLanOn > .01) for (int i=0;i<6;i++){ vec3 l = uLan[i].xyz-vW; fl += uLanCol*uLan[i].w*uLanOn*.3/(1.+dot(l,l)); }
  col = mix(col, vec3(.90,.94,.95)*fl*(.72+.4*f2.r), amt*.94);
  col = fog(col, vW);
  gl_FragColor = vec4(mix(texture2D(tScene,suv).rgb, col, smoothstep(0.,.035,thick)), 1.);
}`;

export function buildOcean(renderer) {
  const rts = [], bands = BANDS.map((b, k) => {
    const rt = new THREE.WebGLRenderTarget(N, N, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    for (const t of rt.textures) t.anisotropy = 2;
    rts.push(rt);
    const u = { uW: { value: Array.from({ length: MAX }, () => new THREE.Vector4()) }, uOm: { value: new Array(MAX).fill(0) }, uL: { value: b.L }, uChop: { value: 1 } };
    const m = pass(SUM, u, { glslVersion: THREE.GLSL3 });
    m.vertexShader = 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }';
    return { ...b, waves: spectrum(b, 40 + k), u, m, rt };
  });
  const caustic = new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  U.uCaustic.value = caustic.texture;
  const causticPass = pass(CAUSTIC, U);

  const own = {
    uD0: { value: rts[0].textures[0] }, uD1: { value: rts[1].textures[0] }, uD2: { value: rts[2].textures[0] },
    uS0: { value: rts[0].textures[1] }, uS1: { value: rts[1].textures[1] }, uS2: { value: rts[2].textures[1] },
    uL: { value: new THREE.Vector3(...BANDS.map((b) => b.L)) }, uTan: { value: new THREE.Vector2() }, uCamW: { value: new THREE.Matrix4() },
    uTop: { value: 1 }, uLevel: { value: 0 }, uTravel: { value: 0 }, uSwell: { value: 0 }, uRain: { value: 0 },
    tScene: { value: null }, tDepth: { value: null }, uRes: { value: new THREE.Vector2() }, uNF: { value: new THREE.Vector2() },
    uSigma: { value: new THREE.Vector3() }, uScatter: { value: new THREE.Vector3() },
    uShip: { value: new THREE.Vector3() }, uHead: { value: new THREE.Vector2(0, -1) }, uShipV: { value: 0 },
  };
  const uniforms = { ...U, ...own };
  const mat = (defines) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, defines, side: THREE.DoubleSide });

  const X = 300, Y = 210, p = new Float32Array((X + 1) * (Y + 1) * 3), id = [];
  for (let j = 0; j <= Y; j++)
    for (let i = 0; i <= X; i++) {
      const k = j * (X + 1) + i;
      p[k * 3] = (i / X) * 2 - 1;
      p[k * 3 + 1] = j / Y;
      if (i < X && j < Y) id.push(k, k + 1, k + X + 2, k, k + X + 2, k + X + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setIndex(id);
  const sea = new THREE.Mesh(g, mat({ SSR: 14 }));
  sea.frustumCulled = false;

  const disc = new THREE.CircleGeometry(1, 72);
  disc.rotateX(-Math.PI / 2);
  const lagoon = new THREE.Mesh(disc, mat({ LAGOON: 1, SSR: 18 }));
  lagoon.position.set(LAGOON.x, LAGOON.y, LAGOON.z + 0.4);
  lagoon.scale.set(LAGOON.rx * 1.22, 1, LAGOON.rz * 1.2);

  const amp = (b, w, k) => w.unit * (w.stormy ? lerp(b.calm * 0.55, b.wild * 1.25, k) : lerp(b.calm * 1.2, b.wild * 0.5, k));
  const fwd = new THREE.Vector3();
  return {
    sea, lagoon, uniforms: own,
    /** Height and slope of the long waves at a point, for whatever floats there. */
    float(x, z, t, depth) {
      const b = bands[0], k = swell(t), att = clamp(depth / 6, 0.06, 1);
      let y = 0, sx = 0, sz = 0;
      for (const w of b.waves) {
        const a = amp(b, w, k) * att, kx = (w.x * TAU) / b.L, kz = (w.z * TAU) / b.L, q = kx * x + kz * z - w.om * t + w.phase;
        y += a * Math.cos(q);
        sx -= a * kx * Math.sin(q);
        sz -= a * kz * Math.sin(q);
      }
      return { y, sx, sz };
    },
    update(t) {
      const k = swell(t);
      for (const b of bands) {
        b.waves.forEach((w, i) => {
          b.u.uW.value[i].set(w.x, w.z, amp(b, w, k), w.phase);
          b.u.uOm.value[i] = (w.om * t) % TAU;
        });
        b.u.uChop.value = lerp(0.9, 1.15, k);
        drawTo(renderer, b.m, b.rt);
      }
      drawTo(renderer, causticPass, caustic);
      own.uTravel.value = shoreTravel(t);
      own.uSwell.value = k;
      own.uRain.value = rain(t);
      const murk = Math.max(k, 0.0);
      own.uSigma.value.set(0.36, 0.05, 0.036).lerp(new THREE.Vector3(0.5, 0.15, 0.15), murk);
      own.uScatter.value.set(0.004, 0.20, 0.245).lerp(new THREE.Vector3(0.022, 0.075, 0.08), murk);
    },
    /** Points the grid at whatever the camera sees. */
    aim(camera, target) {
      const tan = Math.tan((camera.fov * Math.PI) / 360);
      own.uTan.value.set(tan * camera.aspect, tan);
      own.uCamW.value.copy(camera.matrixWorld);
      camera.getWorldDirection(fwd);
      own.uTop.value = clamp(-fwd.y / Math.hypot(fwd.x, fwd.z) / tan + 0.03, -1.25, 1.3);
      own.uRes.value.set(target.width, target.height);
      own.uNF.value.set(camera.near, camera.far);
    },
  };
}
