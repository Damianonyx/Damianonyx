// The camera's glass and film: contact shade, light shafts, depth of field,
// motion blur, bloom, grade and grain. Everything is HDR until the last pass.
import * as THREE from 'three';
import { U, NOISE_GLSL } from './shared.js';
import { pass, drawTo } from './quad.js';

const DEPTH = /* glsl */ `
uniform sampler2D tDepth; uniform vec2 uNF;
float viewZ(vec2 uv){ float d = texture2D(tDepth, uv).x; return (uNF.x*uNF.y)/(uNF.y - d*(uNF.y-uNF.x)); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }`;

const AO = /* glsl */ `
varying vec2 vUv; uniform vec2 uPx,uTan; uniform float uRadius,uStrength;
${DEPTH}
vec3 vp(vec2 uv){ float z = viewZ(uv); return vec3((uv*2.-1.)*uTan*z, z); }
void main(){
  vec3 p = vp(vUv);
  float reach = smoothstep(90.,45.,p.z);
  if (reach <= 0. || uStrength <= 0.) { gl_FragColor = vec4(1.); return; }
  vec3 r = vp(vUv+vec2(uPx.x,0.))-p, l = p-vp(vUv-vec2(uPx.x,0.)), u = vp(vUv+vec2(0.,uPx.y))-p, d = p-vp(vUv-vec2(0.,uPx.y));
  vec3 n = normalize(cross(abs(u.z)<abs(d.z)?u:d, abs(r.z)<abs(l.z)?r:l)); if (n.z > 0.) n = -n;
  float rad = min(uRadius/p.z/uTan.y*.5, .1), a0 = ign(gl_FragCoord.xy)*6.2831, occ = 0.;
  const int N = 10;
  for (int i=0;i<N;i++){
    float k = (float(i)+.5)/float(N), a = a0 + float(i)*2.39996;
    vec3 v = vp(vUv + vec2(cos(a),sin(a))*rad*k*vec2(uTan.y/uTan.x,1.))-p;
    float vv = dot(v,v), vn = dot(v,n) - .006*p.z, f = max(uRadius*uRadius-vv,0.)/(uRadius*uRadius);
    occ += f*f*max(vn,0.)/(sqrt(vv)+.0001);
  }
  gl_FragColor = vec4(vec3(clamp(1. - reach*uStrength*occ*2./float(N), 0., 1.)), 1.);
}`;

// Light shafts: walk each ray and count how much of it stands in the light.
const SHAFTS = /* glsl */ `
varying vec2 vUv; ${NOISE_GLSL} ${DEPTH}
uniform vec2 uTan; uniform mat4 uCamW,uShNM,uShFM; uniform float uShNOn,uReach,uWindT; uniform vec2 uWindDir; uniform vec3 uKeyDir,uCam;
uniform highp sampler2DShadow uShN; uniform highp sampler2DShadow uShF;
float lit(vec3 w){
  vec3 a = (uShNM*vec4(w,1.)).xyz*.5+.5; vec2 e = abs(a.xy-.5);
  if (uShNOn > .5 && max(e.x,e.y) < .49) return texture(uShN, vec3(a.xy, a.z-.001));
  a = (uShFM*vec4(w,1.)).xyz*.5+.5; return texture(uShF, vec3(a.xy, a.z-.001));
}
void main(){
  float z = min(viewZ(vUv), uReach);
  vec3 d = mat3(uCamW)*vec3((vUv*2.-1.)*uTan, -1.);
  const int N = 18; float s = 0., j = ign(gl_FragCoord.xy);
  for (int i=0;i<N;i++){
    float k = (float(i)+j)/float(N); vec3 w = uCam + d*z*k;
    float mist = .45 + 1.1*texture2D(uNoise, w.xz*.021 + vec2(w.y*.03, uTime*.012)).r;
    s += lit(w)*mist*exp(-max(w.y-6.,0.)*.04);
  }
  float c = dot(normalize(d), uKeyDir), g = .45;
  gl_FragColor = vec4(vec3(s/float(N)*(1.-exp(-z*.045))*(1.-g*g)/pow(1.+g*g-2.*g*c, 1.5)*.55), 1.);
}`;
const BLUR = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; ${DEPTH}
void main(){
  float z = viewZ(vUv), w = 0.; vec3 s = vec3(0.);
  for (int y=-2;y<=1;y++) for (int x=-2;x<=1;x++){ vec2 u = vUv + (vec2(x,y)+.5)*uPx; float k = 1./(.05+abs(viewZ(u)-z)/z); s += texture2D(tSrc,u).rgb*k; w += k; }
  gl_FragColor = vec4(s/w, 1.);
}`;

const COC = /* glsl */ `
uniform float uFocus,uAperture,uMaxCoc;
// the open sky stays sharp, so stars remain points
float coc(float z){ return z > 3000. ? 0. : clamp(uAperture*(z-uFocus)/z*3., -uMaxCoc, uMaxCoc); }`;
// Half-size colour with the blur radius in alpha.
const HALF = /* glsl */ `
varying vec2 vUv; uniform sampler2D tColor; uniform vec2 uPx; ${DEPTH}${COC}
void main(){
  vec3 c = vec3(0.); float w = 0., nearest = 1e9;
  for (int i=0;i<4;i++){
    vec2 o = vec2(i<2?-.5:.5, (i==0||i==2)?-.5:.5)*uPx; vec3 s = min(texture2D(tColor, vUv+o).rgb, vec3(40.));
    float k = 1./(1.+max(s.r,max(s.g,s.b))*.25); c += s*k; w += k; nearest = min(nearest, viewZ(vUv+o));
  }
  gl_FragColor = vec4(c/w, coc(nearest));
}`;
const BOKEH = /* glsl */ `
varying vec2 vUv; uniform sampler2D tHalf; uniform vec2 uPx; uniform float uMaxCoc; ${DEPTH}
void main(){
  vec4 c = texture2D(tHalf, vUv); float cs = abs(c.a)*.5, maxR = uMaxCoc*.5, tot = 1., cover = 0.; vec3 col = c.rgb;
  float ang = ign(gl_FragCoord.xy)*.6, r = .7;
  for (int i=0;i<60;i++){
    if (r > maxR) break;
    vec4 s = texture2D(tHalf, vUv + vec2(cos(ang),sin(ang))*uPx*r); float ss = abs(s.a)*.5;
    if (s.a > c.a) ss = clamp(ss, 0., cs*2.);
    float m = smoothstep(r-.6, r+.6, ss); col += mix(col/tot, s.rgb, m); tot += 1.;
    if (s.a < -1.) cover += m;
    ang += 2.39996; r += .95/r;
  }
  gl_FragColor = vec4(col/tot, clamp(cover/tot*2.2, 0., 1.));
}`;
// Puts the picture back together, smeared along the camera's own movement.
const RESOLVE = /* glsl */ `
varying vec2 vUv; uniform sampler2D tColor,tAO,tBokeh,tShafts; uniform vec2 uPxHalf,uRes; uniform float uDof,uShaft; uniform vec3 uShaftCol; uniform mat4 uBack; ${DEPTH}${COC}
vec3 at(vec2 u, float ao){
  vec3 c = min(texture2D(tColor, u).rgb, vec3(40.))*ao;
  if (uDof > .01) {
    vec4 b = vec4(0.);
    for (int x=0;x<2;x++) for (int y=0;y<2;y++) b += texture2D(tBokeh, u + (vec2(x,y)*2.-1.)*uPxHalf)*.25;
    c = mix(c, b.rgb, max(smoothstep(.7,2.4,abs(coc(viewZ(u)))), smoothstep(.08,.6,b.a)));
  }
  return c;
}
void main(){
  float ao = 0.;
  for (int x=0;x<2;x++) for (int y=0;y<2;y++) ao += texture2D(tAO, vUv + (vec2(x,y)*2.-1.)*uPxHalf).r*.25;
  float d = texture2D(tDepth, vUv).x;
  vec4 p = uBack*vec4(vec3(vUv,d)*2.-1., 1.); vec2 v = (vUv - (p.xy/p.w*.5+.5));
  float len = length(v*uRes); v *= min(1., 46./max(len,1e-3));
  vec3 c;
  if (len < .8) c = at(vUv, ao);
  else {
    float j = ign(gl_FragCoord.xy + 3.7) - .5; c = vec3(0.);
    int n = len < 5. ? 4 : 8;
    for (int i=0;i<8;i++){ if (i >= n) break; c += at(vUv + v*((float(i)+.5+j)/float(n) - .5), ao); }
    c /= float(n);
  }
  if (uShaft > 0.) c += texture2D(tShafts, vUv).rgb*uShaftCol*uShaft*(viewZ(vUv) > 3000. ? .3 : 1.);
  gl_FragColor = vec4(c, 1.);
}`;
const DOWN = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; uniform float uFirst;
vec3 s(vec2 o){ return texture2D(tSrc, vUv+o*uPx).rgb; }
float w(vec3 c){ return uFirst>.5 ? 1./(1.+max(c.r,max(c.g,c.b))*.35) : 1.; }
void main(){
  vec3 a=s(vec2(-1,-1)),b=s(vec2(1,-1)),c=s(vec2(-1,1)),d=s(vec2(1,1)),e=s(vec2(0,0)),f=s(vec2(-2,-2)),g=s(vec2(2,-2)),h=s(vec2(-2,2)),i=s(vec2(2,2)),n=s(vec2(0,-2)),o=s(vec2(0,2)),p=s(vec2(-2,0)),q=s(vec2(2,0));
  vec3 g0=(a+b+c+d)*.25,g1=(f+n+p+e)*.25,g2=(n+g+e+q)*.25,g3=(p+e+h+o)*.25,g4=(e+q+o+i)*.25;
  float w0=.5*w(g0),w1=.125*w(g1),w2=.125*w(g2),w3=.125*w(g3),w4=.125*w(g4);
  vec3 r=(g0*w0+g1*w1+g2*w2+g3*w3+g4*w4)/(w0+w1+w2+w3+w4);
  if (uFirst>.5) r *= .12 + .88*smoothstep(.6, 2.6, max(r.r,max(r.g,r.b)));
  gl_FragColor=vec4(r,1.);
}`;
const UP = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc,tAdd; uniform vec2 uPx;
void main(){
  vec3 c = texture2D(tSrc,vUv).rgb*4.;
  c += (texture2D(tSrc,vUv+vec2(uPx.x,0.)).rgb+texture2D(tSrc,vUv-vec2(uPx.x,0.)).rgb+texture2D(tSrc,vUv+vec2(0.,uPx.y)).rgb+texture2D(tSrc,vUv-vec2(0.,uPx.y)).rgb)*2.;
  c += texture2D(tSrc,vUv+uPx).rgb+texture2D(tSrc,vUv-uPx).rgb+texture2D(tSrc,vUv+vec2(uPx.x,-uPx.y)).rgb+texture2D(tSrc,vUv+vec2(-uPx.x,uPx.y)).rgb;
  gl_FragColor = vec4(mix(texture2D(tAdd,vUv).rgb, c/16., .6), 1.);
}`;
const FINAL = /* glsl */ `
varying vec2 vUv; uniform sampler2D tColor,tBloom; uniform float uBloom,uTime,uFade,uExposure,uAspect,uSat,uCool;
float h12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 aces(vec3 v){
  const mat3 A=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), B=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  v=A*v; vec3 a=v*(v+.0245786)-.000090537, b=v*(.983729*v+.4329510)+.238081; return clamp(B*(a/b),0.,1.);
}
void main(){
  vec2 c = vUv-.5; float r2 = dot(c,c), ca = .0035*r2;
  vec3 col = vec3(texture2D(tColor,vUv+c*ca).r, texture2D(tColor,vUv).g, texture2D(tColor,vUv-c*ca).b);
  col = mix(col, texture2D(tBloom,vUv).rgb, uBloom);
  col *= uExposure*mix(1., smoothstep(1.05,.15,r2*1.5), .55);
  col = aces(col*1.35);
  float l = dot(col, vec3(.2126,.7152,.0722));
  col = mix(vec3(l), col, uSat);
  col *= mix(mix(vec3(.95,1.,1.06), vec3(.86,.96,1.14), uCool), vec3(1.025,1.,.97), smoothstep(0.,.5,l));
  col = clamp(col, 0., 1.);
  col = mix(12.92*col, 1.055*pow(col, vec3(1./2.4))-.055, step(.0031308, col));
  float g = h12(gl_FragCoord.xy + fract(uTime*7.31)*431.) + h12(gl_FragCoord.yx + fract(uTime*3.17)*173.) - 1.;
  col += g*(.008 + .009*(1.-l));
  gl_FragColor = vec4(col*uFade, 1.);
}`;

export class Post {
  constructor(renderer, w, h, samples) {
    this.renderer = renderer;
    this.samples = samples;
    const u = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }])), V2 = () => new THREE.Vector2();
    const depth = () => ({ tDepth: null, uNF: V2() }), dof = () => ({ uFocus: 10, uAperture: 0, uMaxCoc: 14 });
    this.m = {
      ao: pass(AO, u({ ...depth(), uPx: V2(), uTan: V2(), uRadius: 0.7, uStrength: 1 })),
      shafts: pass(SHAFTS, { ...U, ...u({ ...depth(), uTan: V2(), uCamW: new THREE.Matrix4(), uCam: new THREE.Vector3(), uReach: 40 }) }),
      blur: pass(BLUR, u({ ...depth(), tSrc: null, uPx: V2() })),
      half: pass(HALF, u({ ...depth(), ...dof(), tColor: null, uPx: V2() })),
      bokeh: pass(BOKEH, u({ ...depth(), tHalf: null, uPx: V2(), uMaxCoc: 14 })),
      resolve: pass(RESOLVE, u({ ...depth(), ...dof(), tColor: null, tAO: null, tBokeh: null, tShafts: null, uPxHalf: V2(), uRes: V2(), uDof: 1, uShaft: 0, uShaftCol: new THREE.Vector3(), uBack: new THREE.Matrix4() })),
      down: pass(DOWN, u({ tSrc: null, uPx: V2(), uFirst: 0 })),
      up: pass(UP, u({ tSrc: null, tAdd: null, uPx: V2() })),
      final: pass(FINAL, u({ tColor: null, tBloom: null, uBloom: 0.1, uTime: 0, uFade: 1, uExposure: 1, uAspect: 16 / 9, uSat: 1, uCool: 0 })),
    };
    this.setSize(w, h);
  }
  setSize(w, h) {
    this.dispose();
    this.w = w;
    this.h = h;
    const opt = { type: THREE.HalfFloatType, depthBuffer: false }, hw = w >> 1, hh = h >> 1;
    const rt = (a, b, o = opt) => new THREE.WebGLRenderTarget(Math.max(2, a), Math.max(2, b), o);
    this.scene = rt(w, h, { type: THREE.HalfFloatType, samples: this.samples, depthBuffer: true });
    this.scene.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    this.ao = rt(hw, hh, { depthBuffer: false });
    this.shafts = rt(w >> 2, h >> 2);
    this.shafts2 = rt(w >> 2, h >> 2);
    this.half = rt(hw, hh);
    this.bokeh = rt(hw, hh);
    this.full = rt(w, h);
    this.mips = [];
    this.ups = [];
    for (let i = 0, a = hw, b = hh; i < 6; i++, a >>= 1, b >>= 1) {
      this.mips.push(rt(a, b));
      this.ups.push(rt(a, b));
    }
  }
  dispose() {
    if (!this.scene) return;
    this.scene.depthTexture.dispose();
    for (const rt of [this.scene, this.ao, this.shafts, this.shafts2, this.half, this.bokeh, this.full, ...this.mips, ...this.ups]) rt.dispose();
  }
  /** Finishes the frame held in this.scene. `back` maps this picture's clip space to a moment earlier. */
  finish(camera, look, back) {
    const { m, renderer: r } = this, scale = this.h / 1080, tan = Math.tan((camera.fov * Math.PI) / 360), hx = 2 / this.w, hy = 2 / this.h;
    const go = (name, target, set) => {
      const u = m[name].uniforms;
      if (u.tDepth) {
        u.tDepth.value = this.scene.depthTexture;
        u.uNF.value.set(camera.near, camera.far);
      }
      if (u.uTan) u.uTan.value.set(tan * camera.aspect, tan);
      if (u.uFocus) {
        u.uFocus.value = look.focus;
        u.uAperture.value = look.aperture * scale;
      }
      if (u.uMaxCoc) u.uMaxCoc.value = 14 * scale;
      for (const [k, v] of Object.entries(set)) {
        if (Array.isArray(v)) u[k].value.set(...v);
        else u[k].value = v;
      }
      drawTo(r, m[name], target);
    };
    const dof = look.aperture > 0.05;
    go('ao', this.ao, { uPx: [hx, hy], uStrength: look.ao });
    if (look.shafts > 0.002) {
      m.shafts.uniforms.uCamW.value.copy(camera.matrixWorld);
      m.shafts.uniforms.uCam.value.copy(camera.position);
      go('shafts', this.shafts, { uReach: look.reach });
      go('blur', this.shafts2, { tSrc: this.shafts.texture, uPx: [hx * 2, hy * 2] });
    }
    if (dof) {
      go('half', this.half, { tColor: this.scene.texture, uPx: [1 / this.w, 1 / this.h] });
      go('bokeh', this.bokeh, { tHalf: this.half.texture, uPx: [hx, hy] });
    }
    m.resolve.uniforms.uBack.value.copy(back);
    go('resolve', this.full, {
      tColor: this.scene.texture, tAO: this.ao.texture, tBokeh: this.bokeh.texture, tShafts: this.shafts2.texture, uPxHalf: [hx / 2, hy / 2], uRes: [this.w, this.h],
      uDof: dof ? 1 : 0, uShaft: look.shafts > 0.002 ? look.shafts : 0, uShaftCol: U.uKeyCol.value,
    });
    let src = this.full;
    this.mips.forEach((rt, i) => {
      go('down', rt, { tSrc: src.texture, uPx: [1 / src.width, 1 / src.height], uFirst: i ? 0 : 1 });
      src = rt;
    });
    for (let i = this.mips.length - 2; i >= 0; i--) {
      go('up', this.ups[i], { tSrc: src.texture, tAdd: this.mips[i].texture, uPx: [1 / src.width, 1 / src.height] });
      src = this.ups[i];
    }
    go('final', null, { tColor: this.full.texture, tBloom: src.texture, uBloom: look.bloom, uTime: look.time, uFade: look.fade, uExposure: look.exposure, uSat: look.sat, uCool: look.cool });
  }
}
