// Finishing: volumetric light, height fog, ambient occlusion, depth of field,
// bloom and a filmic grade.
import * as THREE from 'three';
import { U, LF_SIZE, NOISE } from './materials.js';

export const NL = 14;
const VS = `varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }`;
const pass = (u, fs) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: 'varying vec2 v;\n' + fs, depthTest: false, depthWrite: false });
const RECON = `uniform sampler2D tDepth; uniform mat4 uIP,uCW; uniform vec3 uCam;
vec3 viewPos(vec2 u){ vec2 sz=vec2(textureSize(tDepth,0)); u=(floor(u*sz+.25)+.5)/sz;  float d=texture2D(tDepth,u).r; vec4 p=uIP*vec4(vec3(u,d)*2.-1.,1.); return p.xyz/p.w; }`;

export class Post {
  constructor(r, w, h) {
    this.r = r; const T = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, ...o });
    this.main = T({ samples: 4, depthBuffer: true }); this.main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.vol = T(); this.vol2 = T(); this.lit = T(); this.dofA = T(); this.dofB = T(); this.down = Array.from({ length: 6 }, () => T()); this.up = Array.from({ length: 5 }, () => T());
    this.q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.q.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.q); this.qc = new THREE.Camera();
    const cam = this.cam = { tDepth: { value: this.main.depthTexture }, uIP: { value: new THREE.Matrix4() }, uCW: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() } };
    const px = { value: new THREE.Vector2() }; this.px = px;
    this.L = { uLP: { value: Array.from({ length: NL }, () => new THREE.Vector3()) }, uLC: { value: Array.from({ length: NL }, () => new THREE.Vector3()) } };
    this.mVol = pass({ ...cam, ...this.L, uLF: U.uLF, uTime: U.uTime, uP11: { value: 1 }, uFlash: U.uFlash, uHaze: { value: 1 } }, `${RECON} uniform vec3 uLP[${NL}],uLC[${NL}],uFlash; uniform sampler2D uLF; uniform float uTime,uP11,uHaze; ${NOISE}
      void main(){ vec3 P=viewPos(v); float dv=length(P); vec3 rd=normalize((uCW*vec4(P,0.)).xyz); float T=min(dv,140.); vec3 S=vec3(0.);
        for(int i=0;i<${NL};i++){ vec3 q=uCam-uLP[i]; float b=dot(rd,q),s2=max(dot(q,q)-b*b,0.)+.035,s=sqrt(s2); S+=uLC[i]*(atan((b+T)/s)-atan(b/s))/s*exp(-s*.38); }
        float j=h21(gl_FragCoord.xy+fract(uTime)*61.); vec3 H=vec3(0.); float TT=min(dv,70.); for(int i=0;i<6;i++){ float t=TT*pow((float(i)+j)/6.,1.5); vec3 p=uCam+rd*t; float w=exp(-max(p.y,0.)*.34); H+=texture2D(uLF,p.xz/${LF_SIZE.toFixed(1)}+.5).rgb*w*(.6+.8*vn(p*.22+vec3(uTime*.12,0.,0.)))*sqrt((float(i)+j)/6.+.02); }
        S=S*.052+H*TT*.00060*uHaze;
        float ao=1.; if(dv<60.){ vec3 N=normalize(cross(dFdx(P),dFdy(P))); float R=.38; ao=0.; float a0=h21(gl_FragCoord.xy)*6.2831; for(int i=0;i<9;i++){ float f=(float(i)+.5)/9.,a=a0+float(i)*2.39996; vec2 o=vec2(cos(a),sin(a))*sqrt(f)*R*uP11/dv*.5; o.x*=.5625; vec3 q=viewPos(v+o)-P; float l=length(q); ao+=max(0.,dot(N,q)/(l+.0001)-.12)*smoothstep(R*2.4,R*.4,l); } ao=clamp(1.-ao/9.*1.75,0.,1.); ao=mix(ao,1.,smoothstep(35.,60.,dv)); }
        gl_FragColor=vec4(S,ao); }`);
    this.mBlur = pass({ t: { value: null }, tDepth: cam.tDepth, uIP: cam.uIP, uPx: px }, `uniform sampler2D t,tDepth; uniform mat4 uIP; uniform vec2 uPx; float ld(vec2 u){ float d=texture2D(tDepth,u).r*2.-1.; return 1./(uIP[2][3]*d+uIP[3][3]); }
      void main(){ float d0=ld(v),w=0.; vec4 s=vec4(0.); for(int y=-2;y<2;y++)for(int x=-2;x<2;x++){ vec2 u=v+(vec2(x,y)+.5)*uPx; float k=exp(-abs(ld(u)-d0)/(.02*abs(d0)+.02))+1e-3; s+=texture2D(t,u)*k; w+=k; } gl_FragColor=s/w; }`);
    this.mLit = pass({ ...cam, t: { value: this.main.texture }, tV: { value: this.vol2.texture }, uFog: { value: .0052 }, uFogC: { value: new THREE.Color(.060, .098, .27) } }, `${RECON} uniform sampler2D t,tV; uniform float uFog; uniform vec3 uFogC;
      void main(){ vec3 c=max(texture2D(t,v).rgb,0.); vec4 V=texture2D(tV,v); float d=texture2D(tDepth,v).r; if(d<1.){ vec3 P=viewPos(v),rd=(uCW*vec4(P,0.)).xyz; float l=length(P); rd/=l; float k=.035,y=max(uCam.y,0.); float f=uFog*exp(-y*k)*(abs(rd.y)<.001?l:(1.-exp(-l*rd.y*k))/(rd.y*k)); float lum=dot(c,vec3(.3,.6,.1)); c*=mix(V.a,1.,smoothstep(.8,2.,lum)); c=mix(uFogC,c,exp(-max(f,0.))); }
        gl_FragColor=vec4(c+V.rgb,1.); }`);
    this.mCoc = pass({ ...cam, t: { value: this.lit.texture }, uPx: px, uF: { value: 8 }, uAp: { value: 1 } }, `${RECON} uniform sampler2D t; uniform vec2 uPx; uniform float uF,uAp;
      float coc(vec2 u){ float d=-viewPos(u).z; return clamp((1./uF-1./d)*uAp,-1.,1.); } void main(){ vec3 c=vec3(0.); float w=0.; for(int i=0;i<4;i++){ vec2 u=v+(vec2(i&1,i>>1)-.5)*uPx; vec3 s=min(texture2D(t,u).rgb,vec3(14.)); float k=1./(1.+max(s.r,max(s.g,s.b))*.15); c+=s*k; w+=k; } gl_FragColor=vec4(c/w,coc(v)); }`);
    this.mDof = pass({ t: { value: this.dofA.texture }, uPx: px, uR: { value: 11 } }, `uniform sampler2D t; uniform vec2 uPx; uniform float uR;
      void main(){ vec4 c0=texture2D(t,v); vec3 s=c0.rgb; float w=1.,far=0.,mx=abs(c0.a); /* gather no wider than the blur that can reach this pixel, so small blurs stay smooth */ for(int i=0;i<12;i++){ float a=float(i)*.7854+(i<8?0.:.39),r=uR*(i<8?.92:.5); if(i>7) a*=2.; float q=abs(texture2D(t,v+vec2(cos(a),sin(a))*r*uPx).a); mx=max(mx,q*step(r-1.5,q*uR)); }
        float R=clamp(mx*uR+1.,1.5,uR); for(int i=1;i<40;i++){ float f=float(i)/39.,a=float(i)*2.39996,r=sqrt(f)*R; vec4 q=texture2D(t,v+vec2(cos(a),sin(a))*r*uPx); float ck=abs(q.a)*uR; if(q.a>c0.a) ck=min(ck,abs(c0.a)*uR*1.6); float k=smoothstep(r-1.2,r+1.2,ck); s+=q.rgb*k; w+=k; far=max(far,q.a<0.?abs(q.a)*k:0.); } gl_FragColor=vec4(s/w,max(abs(c0.a),far)); }`);
    this.mDown = pass({ t: { value: null }, uPx: px, uTh: { value: 0 } }, `uniform sampler2D t; uniform vec2 uPx; uniform float uTh; vec3 g(vec2 o){ return texture2D(t,v+o*uPx).rgb; }
      void main(){ vec3 c=g(vec2(0))*.125+(g(vec2(-2,2))+g(vec2(2,2))+g(vec2(-2,-2))+g(vec2(2,-2)))*.03125+(g(vec2(0,2))+g(vec2(2,0))+g(vec2(-2,0))+g(vec2(0,-2)))*.0625+(g(vec2(-1,1))+g(vec2(1,1))+g(vec2(-1,-1))+g(vec2(1,-1)))*.125; if(uTh>0.){ float l=max(c.r,max(c.g,c.b)); c*=max(l-uTh,0.)/(l+.4); c=min(c,vec3(9.)); } gl_FragColor=vec4(c,1.); }`);
    this.mUp = pass({ t: { value: null }, tB: { value: null }, uPx: px, uK: { value: 1 } }, `uniform sampler2D t,tB; uniform vec2 uPx; uniform float uK; vec3 g(float x,float y){ return texture2D(t,v+vec2(x,y)*uPx).rgb; } void main(){ vec3 c=g(0.,0.)*4.+(g(1.,0.)+g(-1.,0.)+g(0.,1.)+g(0.,-1.))*2.+g(1.,1.)+g(-1.,1.)+g(1.,-1.)+g(-1.,-1.); gl_FragColor=vec4(c/16.*uK+texture2D(tB,v).rgb,1.); }`);
    this.mOut = pass({ t: { value: this.lit.texture }, tD: { value: this.dofB.texture }, tB: { value: this.up[0].texture }, uTime: U.uTime, uFade: { value: 1 }, uExp: { value: 1 }, uBloom: { value: .16 }, uDof: { value: 1 } }, `uniform sampler2D t,tD,tB; uniform float uTime,uFade,uExp,uBloom,uDof; ${NOISE}
      vec3 aces(vec3 c){ c=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*c; vec3 a=c*(c+.0245786)-.000090537,b=c*(.983729*c+.4329510)+.238081; return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*(a/b),0.,1.); }
      void main(){ vec3 c=texture2D(t,v).rgb; if(uDof>0.){ vec4 d=texture2D(tD,v); c=mix(c,d.rgb,smoothstep(.035,.16,d.a)); } c+=texture2D(tB,v).rgb*uBloom; vec2 q=(v-.5)*vec2(1.,.86); c*=1.-dot(q,q)*.95; c*=uExp;
        float l=dot(c,vec3(.25,.65,.1)); c=mix(vec3(l),c,1.14); c+=vec3(.001,.003,.010); c=aces(c); c=mix(c,c*c*(3.-2.*c),.34); c=pow(c,vec3(1./2.2));
        c+=(h21(gl_FragCoord.xy+fract(uTime*7.13)*vec2(311.,173.))-.5)*.012; gl_FragColor=vec4(c*uFade,1.); }`);
    this.size(w, h);
  }
  size(w, h) {
    this.w = w; this.h = h; this.mDof.uniforms.uR.value = 11.5 * h / 1080; const h2 = [Math.ceil(w / 2), Math.ceil(h / 2)]; this.main.setSize(w, h); this.lit.setSize(w, h); for (const t of [this.vol, this.vol2, this.dofA, this.dofB]) t.setSize(...h2);
    this.down.forEach((t, i) => t.setSize(Math.max(2, Math.ceil(w / 2 ** (i + 1))), Math.max(2, Math.ceil(h / 2 ** (i + 1))))); this.up.forEach((t, i) => t.setSize(this.down[i].width, this.down[i].height));
  }
  go(m, src, dst, texel) { this.q.material = m; if (texel) this.px.value.set(1 / texel.width, 1 / texel.height); if (src !== null && m.uniforms.t && src) m.uniforms.t.value = src.texture; this.r.setRenderTarget(dst); this.r.render(this.qs, this.qc); }
  render(scene, camera, o) {
    const r = this.r; r.setRenderTarget(this.main); r.clear(); r.render(scene, camera);
    this.cam.uIP.value.copy(camera.projectionMatrixInverse); this.cam.uCW.value.copy(camera.matrixWorld); this.cam.uCam.value.setFromMatrixPosition(camera.matrixWorld); this.mVol.uniforms.uP11.value = camera.projectionMatrix.elements[5];
    r.shadowMap.autoUpdate = false;
    this.go(this.mVol, null, this.vol); this.go(this.mBlur, this.vol, this.vol2, this.vol); this.go(this.mLit, null, this.lit);
    const dof = (o.aperture ?? 0) > 0; this.mOut.uniforms.uDof.value = dof ? 1 : 0;
    if (dof) { this.mCoc.uniforms.uF.value = o.focus; this.mCoc.uniforms.uAp.value = o.aperture; this.go(this.mCoc, null, this.dofA, this.lit); this.go(this.mDof, null, this.dofB, this.dofA); }
    let s = this.lit; this.down.forEach((d, i) => { this.mDown.uniforms.uTh.value = i ? 0 : .75; this.go(this.mDown, s, d, s); s = d; });
    for (let i = 4; i >= 0; i--) { this.mUp.uniforms.tB.value = this.down[i].texture; this.go(this.mUp, i === 4 ? this.down[5] : this.up[i + 1], this.up[i], i === 4 ? this.down[5] : this.up[i + 1]); }
    this.mOut.uniforms.uFade.value = o.fade ?? 1; this.mOut.uniforms.uExp.value = o.exposure ?? 1; this.mOut.uniforms.t.value = this.lit.texture; this.go(this.mOut, null, null);
    r.shadowMap.autoUpdate = true;
  }
}
