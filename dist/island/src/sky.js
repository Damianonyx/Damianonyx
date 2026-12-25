// The sky: air, sun, two kinds of cloud, storm, Milky Way, stars and moon.
import * as THREE from 'three';
import { U, NOISE_GLSL, SKY_GLSL } from './shared.js';
import { MOON } from './layout.js';
import { rng, TAU } from './util.js';
import { pass, drawTo } from './quad.js';

const CLOUDS = /* glsl */ `
uniform vec3 uCloudLit,uCloudDark,uMoon,uKeyCol; uniform float uCover,uCloudT;
float puff(vec2 p){ return texture2D(uNoise,p).r*.72 + (1.-texture2D(uNoise,p*2.6+.2).g)*.20 + (1.-texture2D(uNoise,p*6.7+.4).g)*.09; }
vec4 bigClouds(vec3 d){
  // cumulus standing on the horizon
  float az = atan(d.x,-d.z)/6.2831853;
  vec2 p = vec2(az*9. + uCloudT*.0033, d.y*1.55);
  float hump = texture2D(uNoise, vec2(az*2.+.13+uCloudT*.0007, .71)).r - .16*uNight;
  float n = puff(p) + texture2D(uNoise,p*17.).a*.035;
  float base = .022 + .02*hump, top = .035 + .27*smoothstep(.32,.8,hump);
  float e = (d.y-base)/top;
  float need = mix(.20, .82, pow(clamp(e,0.,1.),.8)), body = n - need + .05*uCover;
  // no crumbs: detail may only grow on a large mass
  float a = smoothstep(0.,.085,body)*smoothstep(-.10,.10,e)*smoothstep(-.05,.02,texture2D(uNoise,p).r*.72 + .13 - need);
  if (a < .003) return vec4(0.);
  // light from the sun's side: compare with the cloud a little way towards it
  float sunAz = atan(uKeyDir.x,-uKeyDir.z)/6.2831853, da = fract(sunAz-az+.5)-.5;
  vec2 l = normalize(vec2(da*6., max(uKeyDir.y-d.y,.1)))*vec2(.020,.024);
  vec2 q = p + l;
  float m = puff(q);
  float e2 = (q.y/1.55-base)/top, there = m + .025 - mix(.20,.82,pow(clamp(e2,0.,1.),.8));
  float lit = clamp(.62 + (body-there)*4.2, 0., 1.)*mix(.55,1.,smoothstep(0.,.55,e));
  vec3 c = mix(uCloudDark, uCloudLit, lit);
  c += uCloudLit*.55*pow(max(dot(d,uKeyDir),0.),6.)*(1.-a);
  c = mix(skyBase(d), c, .55 + .45*smoothstep(0.,.13,d.y)); // haze
  return vec4(c, a*(1.-uStorm));
}
float lay(vec2 p){
  vec2 w = p + mix(.10,.035,uStorm)*(texture2D(uNoise,p*.7).rb-.5);
  return texture2D(uNoise,w).r*.52 + texture2D(uNoise,w*2.17+.37).r*.26 + texture2D(uNoise,w*4.6+.71).g*.15 + texture2D(uNoise,w*10.3).a*.07;
}
vec4 highClouds(vec3 d){
  vec2 p = d.xz/(d.y+mix(.16,.30,uStorm))*mix(.085,.17,uStorm) + vec2(-.0038,.0012)*uCloudT;
  float n = lay(p), edge = 1. - uCover;
  float a = smoothstep(edge, edge+mix(.26,.20,uStorm), n);
  vec2 l = normalize(uKeyDir.xz)*.022;
  float m = lay(p + l*(1.-.5*uStorm));
  float lit = clamp(.55 + (n-m)*3.6, 0., 1.)*exp(-1.1*a*(1.-uStorm));
  // the storm's belly: hanging folds, lighter where it thins
  float mass = texture2D(uNoise, p*.31+.55).r, fold = smoothstep(.30,.72, n*.6 + mass*.5);
  lit = mix(lit, clamp(1.05 - .92*fold + (n-m)*2.6 + .35*exp(-d.y*7.), .05 + .3*n, 1.), uStorm);
  vec3 c = mix(uCloudDark, uCloudLit, lit);
  c += uKeyCol*.05*pow(max(dot(d,uKeyDir),0.),10.)*(1.-a);
  float glow = exp(-2.6*acos(clamp(dot(d, normalize(uFlashDir)),-1.,1.)));
  c += uFlash*vec3(.62,.72,1.)*(.10 + 3.2*glow)*(.25 + 1.3*lit*lit);
  a *= smoothstep(-.005, mix(.16,.05,uStorm), d.y);
  return vec4(c, a*mix(.8,1.,uStorm));
}
vec3 sky(vec3 d, float detail){
  vec3 c = skyBase(d);
  if (detail > .5) {
    // the Milky Way
    const vec3 ax = vec3(.7286,.6725,-.1282), e1 = vec3(0.,-.1873,-.9823), e2 = vec3(-.6846,.7157,-.1365); float band = dot(d,ax);
    vec2 g = vec2(atan(dot(d,e2),dot(d,e1))*.62, band*.95);
    float w = exp(-band*band*15.), dust = texture2D(uNoise,g*.8+.2).r*.55 + texture2D(uNoise,g*2.3).r*.3 + texture2D(uNoise,g*6.).r*.15;
    float lane = 1. - .75*exp(-pow((band + .10*(texture2D(uNoise,g*.7+.6).r-.5))*13.,2.))*smoothstep(.3,.6,texture2D(uNoise,g*1.7+.3).r);
    c += uNight*(1.-uStorm)*w*smoothstep(.02,.35,d.y)*mix(vec3(.030,.038,.075), vec3(.085,.075,.095), smoothstep(.35,.8,texture2D(uNoise,g*.6).r))*smoothstep(.30,.72,dust)*lane*2.6;
  }
  // the sun and the moon
  float s = dot(d,uKeyDir);
  c += (1.-uNight)*(1.-uStorm)*uKeyCol*(8.*smoothstep(.99985,.99993,s) + .22*exp((s-1.)*900.));
  float ml = acos(clamp(dot(d,uMoon),-1.,1.)); const float R = .021;
  if (ml < R) {
    vec3 mx = normalize(cross(uMoon,vec3(0.,1.,0.))), my = cross(mx,uMoon);
    vec2 q = vec2(dot(d,mx),dot(d,my))/R;
    float maria = texture2D(uNoise,q*.10+.42).r*.6 + texture2D(uNoise,q*.31+.1).r*.4;
    c = mix(c, vec3(1.,.97,.88)*mix(1.0,2.3,smoothstep(.40,.60,maria))*(1.-.35*dot(q,q)), smoothstep(R,R*.965,ml)*uNight);
  }
  c += uNight*vec3(.42,.52,.72)*(.55*exp(-ml*22.) + .16*exp(-ml*5.));
  vec4 a = bigClouds(d), b = highClouds(d);
  c = mix(c, a.rgb, a.a); c = mix(c, b.rgb, b.a);
  return c;
}`;

export function buildSky(renderer) {
  const moon = { value: new THREE.Vector3(...MOON).normalize() }, uniforms = { ...U, uMoon: moon };
  const group = new THREE.Group();

  /* what you see */
  const dome = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uInv: { value: new THREE.Matrix4() } },
      vertexShader: 'varying vec3 vD; uniform mat4 uInv; void main(){ vec4 a = uInv*vec4(position.xy,1.,1.); vD = a.xyz/a.w - cameraPosition; gl_Position = vec4(position.xy,1.,1.); }',
      fragmentShader: `${NOISE_GLSL}${SKY_GLSL}${CLOUDS} varying vec3 vD; void main(){ gl_FragColor = vec4(sky(normalize(vD),1.),1.); }`,
      depthWrite: false,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = 50;
  dome.onBeforeRender = (_, __, cam) => dome.material.uniforms.uInv.value.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);

  /* stars, brighter ones fewer and tinted by temperature */
  const N = 11000, r = rng(5), p = new Float32Array(N * 3), k = new Float32Array(N * 4), band = new THREE.Vector3(0.7286, 0.6725, -0.1282).normalize(), v = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    do v.set(r() * 2 - 1, r() * 1.02 - 0.02, r() * 2 - 1);
    while (v.lengthSq() > 1 || v.lengthSq() < 0.1 || (i % 2 && Math.abs(v.clone().normalize().dot(band)) > 0.22));
    v.normalize().toArray(p, i * 3);
    const m = Math.pow(r(), 9), T = r();
    k.set([0.2 + 0.25 * r() + 2.6 * m, T, r() * TAU, 1.0 + 1.9 * m], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('k', new THREE.BufferAttribute(k, 4));
  const px = { value: 1 };
  const stars = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uPx: px },
    vertexShader: /* glsl */ `attribute vec4 k; varying vec3 vC; uniform float uPx,uTime,uNight,uStorm; uniform sampler2D uNoise; uniform vec3 uMoon; uniform float uCloudT,uCover;
      void main(){
        vec4 q = projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position = q.xyww*vec4(1.,1.,.99999,1.);
        vec2 c = position.xz/(position.y+.16)*.085 + vec2(-.0038,.0012)*uCloudT;
        float veil = smoothstep(1.-uCover, 1.26-uCover, texture2D(uNoise,c).r);
        float tw = .78 + .3*sin(uTime*(4.+k.y*5.)+k.z)*smoothstep(.7,.1,position.y);
        vC = mix(vec3(1.,.80,.60), vec3(.66,.80,1.), smoothstep(.15,.8,k.y))*k.x*tw*pow(uNight,2.)*(1.-uStorm)*smoothstep(.0,.12,position.y)*(1.-.9*veil)*smoothstep(.022,.06,acos(clamp(dot(position,uMoon),-1.,1.)));
        gl_PointSize = k.w*uPx*1.5 + .5;
      }`,
    fragmentShader: 'varying vec3 vC; void main(){ vec2 q = gl_PointCoord*2.-1.; float d = exp(-dot(q,q)*3.2) - .04; if (d <= 0.) discard; gl_FragColor = vec4(vC*d*2.2, 0.); }',
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: false, depthWrite: false,
  }));
  stars.frustumCulled = false;
  stars.renderOrder = 51;
  group.add(dome, stars);

  /* the same sky, small and round, for the water to mirror */
  const map = new THREE.WebGLRenderTarget(512, 192, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping });
  const mapPass = pass(`${NOISE_GLSL}${SKY_GLSL}${CLOUDS} varying vec2 vUv; void main(){ float a = vUv.x*6.2831853, e = vUv.y*vUv.y*1.5708; vec3 d = vec3(sin(a)*cos(e), sin(e), -cos(a)*cos(e)); gl_FragColor = vec4(min(sky(d,0.),vec3(4.)),1.); }`, uniforms);
  U.uSky = { value: map.texture };

  return {
    group, stars, px, moon: moon.value,
    update(t) {
      stars.visible = U.uNight.value > 0.05;
      drawTo(renderer, mapPass, map);
    },
  };
}
export const SKYMAP_GLSL = /* glsl */ `
uniform sampler2D uSky;
vec3 mirrorSky(vec3 d, float lod){ return textureLod(uSky, vec2(atan(d.x,-d.z)/6.2831853, sqrt(max(asin(clamp(d.y,0.,1.)),0.)/1.5708)), lod).rgb; }`;
