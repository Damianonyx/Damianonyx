// The camera's glass and film: ambient occlusion, depth of field, bloom, lens
// distortion, grade and grain. Everything runs in HDR until the last pass.
import * as THREE from '../vendor/three.module.min.js';

const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

const DEPTH = /* glsl */ `
uniform sampler2D tDepth; uniform vec2 uNF;
float viewZ(vec2 uv){
  float d = texture2D(tDepth, uv).x;
  return (uNF.x*uNF.y) / (uNF.y - d*(uNF.y - uNF.x));
}`;

const AO = /* glsl */ `
varying vec2 vUv; uniform vec2 uPx, uTan; uniform float uRadius, uStrength;
${DEPTH}
vec3 vp(vec2 uv){ float z = viewZ(uv); return vec3((uv*2.-1.)*uTan*z, z); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
void main(){
  vec3 p = vp(vUv);
  if (p.z > uNF.y*.6 || uStrength <= 0.) { gl_FragColor = vec4(1.); return; }
  vec3 r = vp(vUv+vec2(uPx.x,0.))-p, l = p-vp(vUv-vec2(uPx.x,0.));
  vec3 u = vp(vUv+vec2(0.,uPx.y))-p, d = p-vp(vUv-vec2(0.,uPx.y));
  vec3 dx = abs(r.z)<abs(l.z)?r:l, dy = abs(u.z)<abs(d.z)?u:d;
  vec3 n = normalize(cross(dy, dx)); if (n.z > 0.) n = -n;
  float rad = uRadius / p.z / uTan.y * .5;
  rad = min(rad, .12);
  float a0 = ign(gl_FragCoord.xy)*6.2831, occ = 0.;
  const int N = 12;
  for (int i=0;i<N;i++){
    float k = (float(i)+.5)/float(N);
    float a = a0 + float(i)*2.39996;
    vec2 o = vec2(cos(a),sin(a))*rad*k*vec2(uTan.y/uTan.x,1.);
    vec3 v = vp(vUv+o)-p;
    float vv = dot(v,v), vn = dot(v,n) - .004*p.z;
    float f = max(uRadius*uRadius - vv, 0.) / (uRadius*uRadius);
    occ += f*f * max(vn,0.) / (sqrt(vv)+.0001);
  }
  gl_FragColor = vec4(vec3(clamp(1. - uStrength*occ*2.2/float(N), 0., 1.)), 1.);
}`;

const COC = /* glsl */ `
uniform float uFocus, uAperture, uMaxCoc, uDeep;
// uDeep pulls the deep sky into focus, so stars stay points
float coc(float z){ return clamp(uAperture*(z-uFocus)/z, -uMaxCoc, uMaxCoc)*(1.-uDeep*smoothstep(.55,.9,z/uNF.y)); }`;

// Half-resolution colour with signed circle of confusion in alpha.
const HALF = /* glsl */ `
varying vec2 vUv; uniform sampler2D tColor, tAO; uniform vec2 uPx;
${DEPTH}${COC}
void main(){
  vec3 c = vec3(0.); float w = 0., nearest = 1e9, z;
  for (int i=0;i<4;i++){
    vec2 o = vec2(i<2?-.5:.5, (i==0||i==2)?-.5:.5)*uPx;
    vec3 s = min(texture2D(tColor, vUv+o).rgb, vec3(60.));
    float k = 1./(1.+max(s.r,max(s.g,s.b))*.25);
    c += s*k; w += k;
    z = viewZ(vUv+o); nearest = min(nearest, z);
  }
  gl_FragColor = vec4(c/w*texture2D(tAO, vUv).r, coc(nearest));
}`;

const BOKEH = /* glsl */ `
varying vec2 vUv; uniform sampler2D tHalf; uniform vec2 uPx; uniform float uMaxCoc;
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
void main(){
  vec4 c = texture2D(tHalf, vUv);
  float cs = abs(c.a)*.5, maxR = uMaxCoc*.5;
  vec3 col = c.rgb; float tot = 1., nearCover = 0.;
  float ang = ign(gl_FragCoord.xy)*.6, r = .7;
  for (int i=0;i<110;i++){
    if (r > maxR) break;
    vec4 s = texture2D(tHalf, vUv + vec2(cos(ang),sin(ang))*uPx*r);
    float ss = abs(s.a)*.5;
    if (s.a > c.a) ss = clamp(ss, 0., cs*2.);
    float m = smoothstep(r-.6, r+.6, ss);
    col += mix(col/tot, s.rgb, m); tot += 1.;
    if (s.a < -1.) nearCover += m;
    ang += 2.39996; r += .95/r;
  }
  gl_FragColor = vec4(col/tot, clamp(nearCover/tot*2.2, 0., 1.));
}`;

const RESOLVE = /* glsl */ `
varying vec2 vUv; uniform sampler2D tColor, tAO, tBokeh; uniform vec2 uPxHalf; uniform float uDof;
${DEPTH}${COC}
void main(){
  vec3 sharp = min(texture2D(tColor, vUv).rgb, vec3(60.));
  float ao = 0.;
  for (int x=0;x<2;x++) for (int y=0;y<2;y++) ao += texture2D(tAO, vUv + (vec2(x,y)*2.-1.)*uPxHalf).r;
  sharp *= ao*.25;
  // the gather is sparse on point lights; a one-texel tent closes the gaps
  vec4 b = vec4(0.);
  for (int x=0;x<2;x++) for (int y=0;y<2;y++) b += texture2D(tBokeh, vUv + (vec2(x,y)*2.-1.)*uPxHalf)*.25;
  float k = max(smoothstep(.7, 2.4, abs(coc(viewZ(vUv)))), smoothstep(.08,.6,b.a))*uDof;
  gl_FragColor = vec4(mix(sharp, b.rgb, k), 1.);
}`;

const DOWN = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; uniform float uFirst;
vec3 s(vec2 o){ return texture2D(tSrc, vUv+o*uPx).rgb; }
float w(vec3 c){ return uFirst>.5 ? 1./(1.+max(c.r,max(c.g,c.b))*.35) : 1.; }
void main(){
  vec3 a=s(vec2(-1,-1)),b=s(vec2(1,-1)),c=s(vec2(-1,1)),d=s(vec2(1,1)),e=s(vec2(0,0));
  vec3 f=s(vec2(-2,-2)),g=s(vec2(2,-2)),h=s(vec2(-2,2)),i=s(vec2(2,2));
  vec3 n=s(vec2(0,-2)),o=s(vec2(0,2)),p=s(vec2(-2,0)),q=s(vec2(2,0));
  vec3 g0=(a+b+c+d)*.25, g1=(f+n+p+e)*.25, g2=(n+g+e+q)*.25, g3=(p+e+h+o)*.25, g4=(e+q+o+i)*.25;
  float w0=.5*w(g0),w1=.125*w(g1),w2=.125*w(g2),w3=.125*w(g3),w4=.125*w(g4);
  vec3 r=(g0*w0+g1*w1+g2*w2+g3*w3+g4*w4)/(w0+w1+w2+w3+w4);
  if (uFirst>.5) { float l=max(r.r,max(r.g,r.b)); r *= smoothstep(.35, 2.2, l); }
  gl_FragColor=vec4(r,1.);
}`;

const UP = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc, tAdd; uniform vec2 uPx; uniform float uMix;
void main(){
  vec3 c = texture2D(tSrc, vUv).rgb*4.;
  c += (texture2D(tSrc, vUv+vec2(uPx.x,0.)).rgb+texture2D(tSrc, vUv-vec2(uPx.x,0.)).rgb+texture2D(tSrc, vUv+vec2(0.,uPx.y)).rgb+texture2D(tSrc, vUv-vec2(0.,uPx.y)).rgb)*2.;
  c += texture2D(tSrc, vUv+uPx).rgb+texture2D(tSrc, vUv-uPx).rgb+texture2D(tSrc, vUv+vec2(uPx.x,-uPx.y)).rgb+texture2D(tSrc, vUv+vec2(-uPx.x,uPx.y)).rgb;
  gl_FragColor = vec4(mix(texture2D(tAdd, vUv).rgb, c/16., uMix), 1.);
}`;

const FINAL = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor, tBloom, tStreak;
uniform float uBloom, uTime, uFade, uChroma, uWarpLens, uRadial, uExposure, uVignette, uAspect, uFlash, uCool;
float h12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
// ACES filmic fit (Hill), which rolls gold highlights off to warm white
vec3 aces(vec3 v){
  const mat3 A=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);
  const mat3 B=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  v=A*v; vec3 a=v*(v+.0245786)-.000090537, b=v*(.983729*v+.4329510)+.238081; return clamp(B*(a/b),0.,1.);
}
vec2 lens(vec2 uv, float k){
  vec2 p = (uv-.5)*vec2(uAspect,1.);
  float r = length(p);
  // a slow gravitational ripple rolling outwards from the axis
  float w = uWarpLens*(.055*sin(r*13. - uTime*3.1)*smoothstep(0.,.35,r) - .10*r*r);
  float a = uWarpLens*.10*sin(uTime*.7)*(1.-smoothstep(0.,1.1,r));
  p = mat2(cos(a),-sin(a),sin(a),cos(a))*p;
  p *= 1. + w + k;
  return p/vec2(uAspect,1.)+.5;
}
vec3 fetch(vec2 uv){ return texture2D(tColor, uv).rgb; }
void main(){
  vec2 c = vUv-.5; float r2 = dot(c,c);
  float ca = uChroma*r2;
  vec3 col = vec3(0.);
  if (uRadial > .001) {
    float j = h12(gl_FragCoord.xy+uTime*61.);
    for (int i=0;i<9;i++){
      float k = -uRadial*(float(i)+j)/9.*smoothstep(.0,.3,length(c));
      col += vec3(fetch(lens(vUv, k+ca)).r, fetch(lens(vUv, k)).g, fetch(lens(vUv, k-ca)).b);
    }
    col /= 9.;
  } else col = vec3(fetch(lens(vUv, ca)).r, fetch(lens(vUv, 0.)).g, fetch(lens(vUv, -ca)).b);
  vec3 bl = texture2D(tBloom, lens(vUv,0.)).rgb;
  col += bl*uBloom*vec3(1.05,.98,.95);
  col *= uExposure;
  col += 1.9*uFlash*exp(-r2*mix(16., .8, uFlash))*vec3(1.18,.90,.60);
  col *= mix(1., smoothstep(.95,.12,r2*1.55), uVignette);
  col = aces(col);
  // grade: lift shadows to blue, keep highlights warm
  float l = dot(col, vec3(.2126,.7152,.0722));
  col = mix(col, col*mix(vec3(.90,.97,1.12), vec3(1.03,1.,.965), smoothstep(0.,.55,l)), .8);
  col = mix(vec3(l), col, 1.05);
  col = mix(12.92*col, 1.055*pow(max(col,0.), vec3(1./2.4))-.055, step(.0031308, col));
  float g = h12(gl_FragCoord.xy + fract(uTime*7.31)*431.) + h12(gl_FragCoord.yx + fract(uTime*3.17)*173.) - 1.;
  col += g*(.013 + .012*(1.-l));
  gl_FragColor = vec4(col*uFade, 1.);
}`;

export class Post {
  constructor(renderer, width, height, samples = 4) {
    this.renderer = renderer;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.cam = new THREE.Camera();
    this.samples = samples;
    const u = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }]));
    const V2 = () => new THREE.Vector2();
    const mat = (fragmentShader, uniforms) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms: u(uniforms), depthTest: false, depthWrite: false, toneMapped: false });
    const depth = () => ({ tDepth: null, uNF: V2() });
    const dof = () => ({ uFocus: 10, uAperture: 0, uMaxCoc: 26, uDeep: 0 });
    this.m = {
      ao: mat(AO, { ...depth(), uPx: V2(), uTan: V2(), uRadius: 0.5, uStrength: 1 }),
      half: mat(HALF, { ...depth(), ...dof(), tColor: null, tAO: null, uPx: V2() }),
      bokeh: mat(BOKEH, { tHalf: null, uPx: V2(), uMaxCoc: 26 }),
      resolve: mat(RESOLVE, { ...depth(), ...dof(), tColor: null, tAO: null, tBokeh: null, uPxHalf: V2(), uDof: 1 }),
      down: mat(DOWN, { tSrc: null, uPx: V2(), uFirst: 0 }),
      up: mat(UP, { tSrc: null, tAdd: null, uPx: V2(), uMix: 0.5 }),
      final: mat(FINAL, {
        tColor: null, tBloom: null, uBloom: 0.2, uTime: 0, uFade: 1, uChroma: 0.012, uWarpLens: 0, uRadial: 0,
        uExposure: 1, uVignette: 1, uAspect: 16 / 9, uFlash: 0,
      }),
    };
    this.setSize(width, height);
  }

  setSize(w, h) {
    this.dispose();
    this.w = w;
    this.h = h;
    const opt = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rtScene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.samples, depthBuffer: true });
    this.rtScene.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    const hw = w >> 1, hh = h >> 1;
    this.rtAO = new THREE.WebGLRenderTarget(hw, hh, { depthBuffer: false });
    this.rtHalf = new THREE.WebGLRenderTarget(hw, hh, opt);
    this.rtBokeh = new THREE.WebGLRenderTarget(hw, hh, opt);
    this.rtFull = new THREE.WebGLRenderTarget(w, h, opt);
    this.mips = [];
    this.ups = [];
    let mw = hw, mh = hh;
    for (let i = 0; i < 7; i++) {
      this.mips.push(new THREE.WebGLRenderTarget(Math.max(2, mw), Math.max(2, mh), opt));
      this.ups.push(new THREE.WebGLRenderTarget(Math.max(2, mw), Math.max(2, mh), opt));
      mw >>= 1;
      mh >>= 1;
    }
  }

  dispose() {
    for (const rt of [this.rtScene, this.rtAO, this.rtHalf, this.rtBokeh, this.rtFull, ...(this.mips ?? []), ...(this.ups ?? [])]) rt?.dispose();
  }

  pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  }

  render(scene, camera, look) {
    const { m, renderer: r } = this;
    r.setRenderTarget(this.rtScene);
    r.clear();
    r.render(scene, camera);

    const scale = this.h / 1080;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    for (const k of ['ao', 'half', 'resolve']) {
      const u = m[k].uniforms;
      u.tDepth.value = this.rtScene.depthTexture;
      u.uNF.value.set(camera.near, camera.far);
      if (u.uFocus) {
        u.uFocus.value = look.focus;
        u.uAperture.value = look.aperture * scale;
        u.uMaxCoc.value = look.maxCoc * scale;
        u.uDeep.value = look.deep;
      }
    }
    const hx = 2 / this.w, hy = 2 / this.h;
    m.ao.uniforms.uPx.value.set(hx, hy);
    m.ao.uniforms.uTan.value.set(tan * camera.aspect, tan);
    m.ao.uniforms.uRadius.value = look.aoRadius;
    m.ao.uniforms.uStrength.value = look.ao;
    this.pass(m.ao, this.rtAO);

    m.half.uniforms.tColor.value = this.rtScene.texture;
    m.half.uniforms.tAO.value = this.rtAO.texture;
    m.half.uniforms.uPx.value.set(1 / this.w, 1 / this.h);
    this.pass(m.half, this.rtHalf);

    m.bokeh.uniforms.tHalf.value = this.rtHalf.texture;
    m.bokeh.uniforms.uPx.value.set(hx, hy);
    m.bokeh.uniforms.uMaxCoc.value = look.maxCoc * scale;
    this.pass(m.bokeh, this.rtBokeh);

    const ru = m.resolve.uniforms;
    ru.tColor.value = this.rtScene.texture;
    ru.tAO.value = this.rtAO.texture;
    ru.tBokeh.value = this.rtBokeh.texture;
    ru.uPxHalf.value.set(hx * 0.5, hy * 0.5);
    this.pass(m.resolve, this.rtFull);

    let src = this.rtFull;
    this.mips.forEach((rt, i) => {
      m.down.uniforms.tSrc.value = src.texture;
      m.down.uniforms.uPx.value.set(1 / src.width, 1 / src.height);
      m.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.pass(m.down, rt);
      src = rt;
    });
    for (let i = this.mips.length - 2; i >= 0; i--) {
      m.up.uniforms.tSrc.value = src.texture;
      m.up.uniforms.tAdd.value = this.mips[i].texture;
      m.up.uniforms.uPx.value.set(1 / src.width, 1 / src.height);
      m.up.uniforms.uMix.value = 0.62;
      this.pass(m.up, this.ups[i]);
      src = this.ups[i];
    }

    const f = m.final.uniforms;
    f.tColor.value = this.rtFull.texture;
    f.tBloom.value = src.texture;
    f.uBloom.value = look.bloom;
    f.uTime.value = look.time;
    f.uFade.value = look.fade;
    f.uChroma.value = look.chroma;
    f.uWarpLens.value = look.warp;
    f.uRadial.value = look.radial;
    f.uExposure.value = look.exposure;
    f.uVignette.value = look.vignette;
    f.uFlash.value = look.flash;
    this.pass(m.final, null);
  }
}
