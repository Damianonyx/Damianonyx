// One physically based "uber" material shades almost everything. On top of
// MeshStandardMaterial it adds painted eyes and mouths, knit, fur, snow and
// window looks, plus a baked "light field" of every lamp and window so that
// anything moving through the village is warmed by the lights around it.
import * as THREE from 'three';
import { clamp, lerp } from './util.js';

export const LF_SIZE = 150, LF_RES = 384;
export const U = {                       // shared by every material in the scene
  uTime: { value: 0 }, uLF: { value: null },
  uTree: { value: 1 }, uTreeCol: { value: new THREE.Color(1.0, .62, .28) },
  uFlash: { value: new THREE.Color(0, 0, 0) }, uFlashDir: { value: new THREE.Vector3(0, 1, -.3).normalize() },
  uRim: { value: new THREE.Color(.30, .46, .95) }, uRimDir: { value: new THREE.Vector3(-.4, .5, -.75).normalize() },
  uKey: { value: new THREE.Color(0, 0, 0) }, uKeyPos: { value: new THREE.Vector3(0, 6, 8) },
};

export function bakeLightField(lights) {
  const N = LF_RES, d = new Float32Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = ((i + .5) / N - .5) * LF_SIZE, z = ((j + .5) / N - .5) * LF_SIZE; let r = 0, g = 0, b = 0;
    for (const L of lights) {
      const dx = x - L.p[0], dz = z - L.p[2], R = L.r, q = (dx * dx + dz * dz) / (R * R); if (q > 30) continue;
      const k = L.i / ((1 + q) * (1 + q)) * (1 - q / 30); r += L.c[0] * k; g += L.c[1] * k; b += L.c[2] * k;
    }
    const o = (j * N + i) * 4; d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 1;
  }
  const h = new Uint16Array(d.length); for (let k = 0; k < d.length; k++) h[k] = THREE.DataUtils.toHalfFloat(d[k]);
  const t = new THREE.DataTexture(h, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; U.uLF.value = t;
}

export const NOISE = /* glsl */`
float h31(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
float h21(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
 mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
vec4 vnd(vec3 p){ // value noise with analytic gradient
 vec3 i=floor(p),f=fract(p),u=f*f*(3.-2.*f),du=6.*f*(1.-f);
 float a=h31(i),b=h31(i+vec3(1,0,0)),c=h31(i+vec3(0,1,0)),d=h31(i+vec3(1,1,0)),e=h31(i+vec3(0,0,1)),g=h31(i+vec3(1,0,1)),h=h31(i+vec3(0,1,1)),j=h31(i+vec3(1,1,1));
 float k1=b-a,k2=c-a,k3=e-a,k4=a-b-c+d,k5=a-c-e+h,k6=a-b-e+g,k7=-a+b+c-d+e-g-h+j;
 return vec4(du*(vec3(k1,k2,k3)+u.yzx*vec3(k4,k5,k6)+u.zxy*vec3(k6,k4,k5)+k7*u.yzx*u.zxy),a+k1*u.x+k2*u.y+k3*u.z+k4*u.x*u.y+k5*u.y*u.z+k6*u.z*u.x+k7*u.x*u.y*u.z);}
float vn2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
`;
export const LIGHT = /* glsl */`
uniform sampler2D uLF; uniform float uTree,uTime; uniform vec3 uTreeCol,uFlash,uFlashDir,uRim,uRimDir,uKey,uKeyPos;
vec3 lampField(vec3 w,vec3 n){
  vec2 uv=w.xz/${LF_SIZE.toFixed(1)}+.5; float e=1.6/${LF_SIZE.toFixed(1)};
  vec3 c=texture2D(uLF,uv).rgb;
  float gx=dot(texture2D(uLF,uv+vec2(e,0)).rgb-texture2D(uLF,uv-vec2(e,0)).rgb,vec3(.5));
  float gz=dot(texture2D(uLF,uv+vec2(0,e)).rgb-texture2D(uLF,uv-vec2(0,e)).rgb,vec3(.5));
  float l=dot(c,vec3(.33))+.02; vec3 d=normalize(vec3(gx/l,.75,gz/l));
  return c*clamp(dot(n,d)*.62+.38,0.,1.)*exp(-max(w.y-1.,0.)*.17);
}
vec3 treeLight(vec3 w,vec3 n){
  vec3 d=vec3(0.,4.6,0.)-w; float r=length(d); d/=r; float q=r/8.5;
  return uTreeCol*uTree*clamp(dot(n,d)*.65+.35,0.,1.)*1.5/(1.+q*q*q*1.6);
}
vec3 keyLight(vec3 w,vec3 n){ vec3 d=uKeyPos-w; float r=length(d); d/=r; return uKey*clamp(dot(n,d)*.75+.25,0.,1.)*30./(8.+r*r); }
`;

const VS_HEAD = `attribute vec4 aMat; attribute vec3 aLoc; varying vec4 vMat; varying vec3 vLoc, vW;
uniform vec4 uMouth;`;
const VS_FACE = `vMat=aMat; vLoc=aLoc;
if(aMat.w>1.5&&aMat.w<2.5&&aLoc.z>0.){ // jaw drops, cheeks lift
  float j=smoothstep(-.1,-.75,aLoc.y)*smoothstep(-.1,.5,aLoc.z);
  transformed.y-=uMouth.x*.055*j; transformed.z+=uMouth.x*.008*j;
  float ck=exp(-dot(vec2(abs(aLoc.x)-.52,aLoc.y+.2),vec2(abs(aLoc.x)-.52,aLoc.y+.2))*14.);
  transformed+=objectNormal*ck*max(uMouth.y,0.)*.012;
}`;
const VS_WORLD = `vec4 wP4=vec4(transformed,1.);
#ifdef USE_INSTANCING
wP4=instanceMatrix*wP4;
#endif
vW=(modelMatrix*wP4).xyz;`;

const FS_HEAD = `varying vec4 vMat; varying vec3 vLoc, vW; uniform vec4 uMouth, uMouth2; uniform vec3 uIris, uLip; ${NOISE}${LIGHT}
vec3 gradN(vec3 n,vec3 g,float k){ g=(viewMatrix*vec4(g,0.)).xyz; return normalize(n-k*(g-dot(g,n)*n)); }
vec3 bumpN(vec3 n,float h,float k){ vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition); vec3 a=cross(dy,n),b=cross(n,dx); float det=dot(dx,a);
 vec3 g=sign(det)*(dFdx(h)*a+dFdy(h)*b); return normalize(abs(det)*n-k*g+1e-9); }`;
const FS_COLOR = `
float mR=vMat.x,mM=vMat.y,mE=vMat.z; int mT=int(vMat.w+.5); vec3 mGlow=vec3(0.); float mWrap=0.; vec4 mFur=vec4(0.); vec3 mGr=vec3(0.);
if(mT==1){ // eye: iris faces +Z
  vec3 d=normalize(vLoc); float a=acos(clamp(d.z,-1.,1.)),w=fwidth(a)+1e-4;
  vec3 s=mix(vec3(.93,.94,.97),vec3(.62,.66,.78),smoothstep(.15,.95,d.y));
  float ir=uMouth2.w, ang=atan(d.y,d.x);
  vec3 I=uIris*mix(.55,1.75,smoothstep(.5,-.75,d.y/ir))*(.85+.25*vn(vec3(ang*7.,a*3.,1.)));
  I=mix(I,uIris*.18,smoothstep(ir*.72,ir,a)); I=mix(vec3(.006),I,smoothstep(ir*.50-w,ir*.50+w,a));
  s=mix(I,s,smoothstep(ir-w,ir+w,a));
  float g1=length(d.xy-vec2(-.30,.36)*ir*1.35), g2=length(d.xy-vec2(.32,-.36)*ir*1.2);
  mGlow=vec3(1.)*(1.-smoothstep(ir*.20-w,ir*.20+w,g1))*1.25+vec3(.75,.85,1.)*(1.-smoothstep(ir*.10-w,ir*.10+w,g2))*.55;
  diffuseColor.rgb=s; mR=.12;
}else if(mT==2){ // face skin with a painted, expressive mouth
  vec2 q=vLoc.xy; float fz=step(0.,vLoc.z);
  float bl=exp(-dot(vec2((abs(q.x)-.56)*1.,(q.y+.24)*1.25),vec2((abs(q.x)-.56),(q.y+.24)*1.25))*13.)*fz;
  diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.05,.52,.5),bl*.6*uMouth2.z);
  float W=uMouth.z*(1.+.12*max(uMouth.y,0.)), x=(q.x-uMouth.w)/W, o=uMouth.x, k=max(0.,1.-x*x);
  float my=uMouth2.y+uMouth.y*.13*(x*x-.35), sk=.5+.5*uMouth.y;
  float up=my+o*mix(.16,.05,sk)*sqrt(k), lo=my-o*mix(.20,.40,sk)*pow(k,mix(.5,.62,sk)), y=q.y, w=fwidth(y)*1.2+1e-4;
  float line=.017*sqrt(k)+.004, md=max(y-up,lo-y), in_=(1.-smoothstep(-w,w,md))*step(abs(x),1.)*fz*step(.02,o);
  float lip=(1.-smoothstep(line-w,line+w,abs(md)))*step(abs(x),1.02)*fz; if(o<.02) lip=(1.-smoothstep(line-w,line+w,abs(y-my)))*step(abs(x),1.)*fz;
  diffuseColor.rgb=mix(diffuseColor.rgb,uLip,lip*.85);
  vec3 mi=mix(vec3(.20,.018,.022),vec3(.05,.004,.01),smoothstep(lo,up,y));
  float tg=length(vec2(x*.9,(y-lo)/(max(up-lo,.01))*1.15+.08)); mi=mix(vec3(.72,.16,.17),mi,smoothstep(.50,.60,tg));
  float th=min(.085,(up-lo)*.36)*min(uMouth2.x,1.)*(1.-.3*x*x); mi=mix(mi,vec3(.95,.94,.90),smoothstep(-w,w,y-(up-th))*step(.001,uMouth2.x));
  if(uMouth2.x>1.5){ // impish fangs
    float f=(up-y)/.15, fx=abs(abs(x)-.42)/.13; mi=mix(mi,vec3(.97,.95,.86),step(fx+f,1.)); }
  diffuseColor.rgb=mix(diffuseColor.rgb,mi,in_); mR=mix(mR,.35,in_); mWrap=1.-in_;
}else if(mT==3){ // snow
  diffuseColor.rgb*=.94+.09*vn(vLoc*3.1); mWrap=-1.;
}else if(mT==4){ // knitted wool, loc = (stitch u, stitch v)
  vec2 q=vLoc.xy; q.y+=abs(fract(q.x)-.5)*.9; float s=(.5-abs(fract(q.x)-.5))*2.*(.6+.4*sin(q.y*6.2832)); float f=clamp(1.4-fwidth(vLoc.x)*3.,0.,1.);
  diffuseColor.rgb*=mix(1.,.62+.5*s,f);
}else if(mT==5){ // lit window, loc = (u,v,seed)
  vec2 q=vLoc.xy; float fl=.93+.07*sin(uTime*(1.7+vLoc.z*2.)+vLoc.z*40.); float c=1.-smoothstep(.1,.85,length(q-vec2(.5,.42)));
  float cur=smoothstep(.30,.36,abs(q.x-.5)+.10*sin(q.y*3.)*step(.3,q.y))*step(.18,q.y);
  mGlow=diffuseColor.rgb*(.55+1.7*c)*fl*mix(vec3(1.),vec3(.85,.42,.32),cur*.75)*(.9+.2*vn(vec3(q*5.,vLoc.z*9.))); diffuseColor.rgb*=.1; mE=0.;
}else if(mT==6){ mFur=vnd(vLoc*vec3(95.,60.,95.)); diffuseColor.rgb*=.80+.28*mFur.w; }
else if(mT==7){ mWrap=1.; }
else if(mT==8){ float g=vn(vec3(vLoc.x*3.,vLoc.y*26.,vLoc.z*3.)); diffuseColor.rgb*=.78+.4*g; }
else if(mT==9){ float g=vn(vLoc*42.); diffuseColor.rgb*=mix(.97,.6+.75*g,smoothstep(30.,8.,length(vViewPosition))); }
else if(mT==11){ // wrapping paper, loc = (u,v,pattern)
  vec2 q=vLoc.xy; float k=vLoc.z,p=0.,w=fwidth(q.x+q.y)+1e-4; if(k<.5){ vec2 c=fract(q*vec2(1.,1.)+vec2(0.,0.))-.5; p=1.-smoothstep(.20-w,.20+w,length(c)); }
  else if(k<1.5) p=smoothstep(.25-w,.25+w,abs(fract((q.x+q.y)*.5)-.5)); else if(k<2.5) p=max(smoothstep(.36-w,.36+w,abs(fract(q.x)-.5)),smoothstep(.36-w,.36+w,abs(fract(q.y)-.5)))*.75;
  else if(k<3.5){ vec2 c=fract(q*.8)-.5; float a=atan(c.y,c.x),r=length(c); p=(1.-smoothstep(.03,.05,abs(sin(a*3.))*r))*step(r,.40)+(1.-smoothstep(.10,.13,r)); p=min(p,1.); }
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.93,.90,.84),p*.88);
}
else if(mT==12){ // trodden village ground, metal channel = path mask
  float ph=mM; mM=0.; mWrap=-1.; mGr=vnd(vec3(vLoc.xz*1.6,0.)).xyz*.10; vec2 fp=vLoc.xz*vec2(3.1,2.2); fp.x+=.5*mod(floor(fp.y),2.); float fa=h21(floor(fp)+5.7)*3.; vec2 fc=fract(fp)-.5+.46*(vec2(h21(floor(fp)),h21(floor(fp)+7.3))-.5); fc=mat2(cos(fa),-sin(fa),sin(fa),cos(fa))*fc; float fd=length(fc*vec2(1.75,1.05)),on=step(h21(floor(fp)+3.1),smoothstep(.35,.8,vn(vLoc*.55+3.))*.62)*(.4+.6*h21(floor(fp)+9.));
  mGr.xy+=vec2(fc.x,fc.y)/max(fd,.05)*-smoothstep(.34,.20,fd)*smoothstep(.06,.2,fd)*.75*on*ph; float dent=smoothstep(.32,.12,fd)*on*ph;
  float tr=0.; for(float s=-1.;s<2.;s+=2.){ float tx=abs(vLoc.x-s*.42-1.2-.5*sin(vLoc.z*.11)); tr=max(tr,smoothstep(.09,.05,tx)); mGr.x+=smoothstep(.11,.06,tx)*smoothstep(0.,.06,tx)*sign(vLoc.x-s*.42-1.2-.5*sin(vLoc.z*.11))*.7*step(9.,vLoc.z); } tr*=step(9.,vLoc.z)*smoothstep(80.,60.,vLoc.z);
  diffuseColor.rgb*=(.92+.1*vn(vLoc*.9))*(1.-.16*ph*vn(vLoc*2.3))*(1.-.22*dent)*(1.-.18*tr);
}
else if(mT==10){ vec2 q=vLoc.xy*vec2(1.,2.); q.x+=.5*mod(floor(q.y),2.); vec2 f=abs(fract(q)-.5); float m=smoothstep(.5,.42,max(f.x,f.y*1.02)); diffuseColor.rgb*=mix(.55,.82+.36*h21(floor(q)),m); }
`;
const FS_NORMAL = `
float mDs=length(vViewPosition);
if(mT==3) normal=gradN(normal,vnd(vLoc*7.).xyz*.13+vnd(vLoc*37.).xyz*.10*smoothstep(14.,3.,mDs),1.);
else if(mT==12) normal=gradN(normal,vec3(mGr.x,0.,mGr.y)*smoothstep(38.,8.,mDs)+vnd(vLoc*9.).xyz*.10*smoothstep(20.,5.,mDs)+vnd(vLoc*41.).xyz*.09*smoothstep(9.,2.,mDs),1.);
else if(mT==4){ vec2 q=vLoc.xy; q.y+=abs(fract(q.x)-.5)*.9; float f=clamp(1.3-fwidth(vLoc.x)*3.,0.,1.); normal=bumpN(normal,(.5-abs(fract(q.x)-.5))*(.7+.3*sin(q.y*6.2832))*.012*f,1.); }
else if(mT==6) normal=gradN(normal,mFur.xyz*.30+vnd(vLoc*230.).xyz*.22*smoothstep(7.,2.,mDs),1.);
else if(mT==8) normal=bumpN(normal,vn(vec3(vLoc.x*3.,vLoc.y*26.,vLoc.z*3.))*.006,1.);
`;
const FS_OUT = `
{ vec3 Nw=inverseTransformDirection(normal,viewMatrix), Vw=normalize(cameraPosition-vW), A=diffuseColor.rgb*(1.-mM*.6);
  vec3 E=lampField(vW,Nw)+treeLight(vW,Nw)+keyLight(vW,Nw); float nv=clamp(dot(Nw,Vw),0.,1.), fr=pow(1.-nv,3.);
  E+=uFlash*(.25+.75*clamp(dot(Nw,uFlashDir),0.,1.));
  outgoingLight+=A*E;
  float back=clamp(dot(Nw,uRimDir)*.6+.4,0.,1.);
  outgoingLight+=uRim*fr*back*(mT==1?0.:mT==6?.55:.34)*(.25+A);
  if(mWrap>0.) outgoingLight+=A*vec3(.20,.055,.03)*(E+.25)*mWrap*(1.-nv*.5);
  if(mWrap<0.){ // snow: blue subsurface and glitter
    outgoingLight+=vec3(.010,.022,.055)*(1.-nv*.4);
    vec3 cell=floor(vW*46.); float g=h31(cell), tw=h31(cell+floor(dot(Vw,vec3(31.,17.,23.))*3.)); float ds=length(cameraPosition-vW);
    outgoingLight+=(E*2.2+vec3(.18,.24,.40))*step(.9925,g)*smoothstep(.45,1.,tw)*smoothstep(26.,5.,ds)*2.4; }
  outgoingLight+=mGlow+diffuseColor.rgb*mE;
}`;

export function uber(opts = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: opts.env ?? .5, side: opts.side ?? THREE.FrontSide });
  const own = m.userData.u = {
    uMouth: { value: new THREE.Vector4(0, .5, .34, 0) },  // open, smile, width, skew
    uMouth2: { value: new THREE.Vector4(1, -.42, 1, .72) }, // teeth, y, blush, iris size
    uIris: { value: new THREE.Color(opts.iris ?? 0x4a2a12) }, uLip: { value: new THREE.Color(opts.lip ?? 0x7a2a24) },
  };
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, own);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + VS_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VS_FACE)
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + VS_WORLD);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + FS_HEAD)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + FS_COLOR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mR;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=mM;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FS_NORMAL)
      .replace('#include <opaque_fragment>', FS_OUT + '\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'uber';
  return m;
}
export { clamp, lerp };
