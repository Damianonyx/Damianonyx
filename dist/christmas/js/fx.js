// Sky, stars, moon, snowfall, fairy lights, smoke, sparkles and fireworks.
import * as THREE from 'three';
import { TAU, PI, rng, lin, lerp, clamp, V } from './util.js';
import { NOISE, LIGHT, U } from './materials.js';

export const MOON = new THREE.Vector3(-.30, .34, -.89).normalize();
export function buildSky(scene) {
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { uTime: U.uTime, uMoon: { value: MOON }, uFlash: U.uFlash, uStars: { value: 1 } },
    vertexShader: `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position=p.xyww; }`,
    fragmentShader: `varying vec3 vD; uniform float uTime,uStars; uniform vec3 uMoon,uFlash; ${NOISE}
    float fb(vec3 p){return vn(p)*.5+vn(p*2.1+3.)*.25+vn(p*4.3+7.)*.125+vn(p*8.7)*.0625;}
    vec3 stars(vec3 d,float s,float th){ vec3 p=d*s,i=floor(p),o=vec3(0.); vec3 q=fract(p)-.5; float h=h31(i); if(h>th){ vec3 r=vec3(h31(i+1.7),h31(i+4.1),h31(i+8.3))-.5; float l=length(q-r*.6); float b=pow((h-th)/(1.-th),3.)*2.+.25; float tw=.72+.28*sin(uTime*(1.5+4.*r.x)+h*90.); float w=fwidth(p.x)+fwidth(p.y)+.02; o=mix(vec3(.72,.82,1.),vec3(1.,.86,.70),step(.3,r.y))*b*tw*(smoothstep(.10+w*.6,.0,l)); } return o; }
    void main(){ vec3 d=normalize(vD); float y=max(d.y,0.);
      vec3 c=mix(vec3(.105,.155,.36),vec3(.022,.042,.150),smoothstep(0.,.32,y)); c=mix(c,vec3(.007,.013,.058),smoothstep(.25,.95,y)); c+=vec3(.16,.09,.16)*exp(-y*13.)*.55;
      float mk=exp(-pow(dot(d,normalize(vec3(.62,.30,.52)))*3.1,2.)); float cl=fb(d*5.+2.); c+=mk*(vec3(.050,.058,.115)*smoothstep(.22,.75,cl)*1.3+vec3(.05,.03,.05)*smoothstep(.5,.8,cl));
      float hz=smoothstep(.02,.16,d.y); c+=(stars(d,95.,.972)*1.5+stars(d,170.,.968)*.8+stars(d,46.,.985)*2.4+mk*stars(d,240.,.93)*.6)*hz*uStars;
      float md=acos(clamp(dot(d,uMoon),-1.,1.)); float R=.052; vec3 mn=vec3(0.); if(md<R*1.05){ vec3 x=normalize(cross(uMoon,vec3(0,1,0))),z=cross(x,uMoon); vec2 q=vec2(dot(d,x),dot(d,z))/R; float cr=fb(vec3(q*2.3,2.))*1.1; mn=mix(vec3(1.,.96,.86),vec3(.66,.68,.74),smoothstep(.42,.68,cr))*(1.-.25*dot(q,q)); float e=smoothstep(R,R*.975,md); c=mix(c,mn*1.9,e); }
      c+=vec3(.55,.62,.85)*(exp(-max(md-R,0.)*22.)*.30+exp(-max(md-R,0.)*5.)*.10);
      float cd=fb(vec3(d.xz/(d.y+.22)*1.5+uTime*.006,3.)); float ca=smoothstep(.50,.78,cd)*smoothstep(.03,.2,d.y)*.30; c=mix(c,vec3(.075,.10,.21)+vec3(.35,.38,.5)*exp(-md*5.)*.6,ca);
      c+=uFlash*.09*(.4+cl*.8)*smoothstep(1.2,.0,y); gl_FragColor=vec4(c,1.); }` });
  const s = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), m); s.renderOrder = -10; s.frustumCulled = false; scene.add(s); return s;
}

// Snow lives in boxes that wrap around the camera, so it falls everywhere.
export function buildSnow(scene) {
  const make = (n, box, size, seed, alpha) => {
    const r = rng(seed), p = new Float32Array(n * 3), a = new Float32Array(n * 4); for (let i = 0; i < n; i++) { p.set([r(), r(), r()], i * 3); a.set([r(), r(), r(), r()], i * 4); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aR', new THREE.BufferAttribute(a, 4));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...U, uBox: { value: new THREE.Vector3(...box) }, uSize: { value: size }, uH: { value: 1080 }, uA: { value: alpha }, uFocus: { value: 8 } },
      vertexShader: `attribute vec4 aR; uniform vec3 uBox; uniform float uSize,uH,uFocus,uA; varying vec4 vC; varying float vB; ${LIGHT}
      void main(){ float t=uTime; vec3 v=vec3(.35+.35*aR.x,-(.75+.75*aR.y),.12-.35*aR.z); vec3 p=position*uBox+v*t+vec3(sin(t*(.7+aR.x)+aR.w*40.),0.,cos(t*(.6+aR.y)+aR.z*40.))*(.22+.25*aR.z);
        p=mod(p-cameraPosition+uBox*.5,uBox)-uBox*.5+cameraPosition; vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; float d=-mv.z;
        float s=uSize*(.55+.9*aR.w*aR.w); float px=s*uH*projectionMatrix[1][1]*.5/max(d,.01); float coc=clamp(abs(d-uFocus)/max(d,.3)*uH*.0070*step(d,uFocus),0.,uH*.022);
        gl_PointSize=min(px+coc,uH*.055); vB=coc/(px+coc+.001); vec3 q=abs(p-cameraPosition)/(uBox*.5); float e=smoothstep(1.,.75,max(q.x,max(q.y,q.z)));
        float a=uA*e*smoothstep(.25,1.1,d)*clamp(px*px/(gl_PointSize*gl_PointSize)*1.6+.05,0.,1.)*min(1.,px*.9); gl_PointSize=max(gl_PointSize,1.6);
        vec3 E=lampField(p,vec3(0,1,0))+treeLight(p,normalize(vec3(0,4,0)-p))*1.1+keyLight(p,vec3(0,1,0))*.7+uFlash*.9; vC=vec4(vec3(.30,.38,.58)+E*1.0,a); if(p.y<.02) vC.a=0.; }`,
      fragmentShader: `varying vec4 vC; varying float vB; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=mix(exp(-r*r*3.2)*smoothstep(1.,.7,r),smoothstep(1.,.86,r)*(.72+.28*smoothstep(.55,.95,r)),vB); gl_FragColor=vec4(vC.rgb,vC.a*a); }` });
    const o = new THREE.Points(g, m); o.frustumCulled = false; o.renderOrder = 20; scene.add(o); return o;
  };
  return [make(5200, [26, 15, 26], .034, 1, .95), make(6500, [80, 40, 80], .075, 2, .8)];
}

export function buildBulbs(scene, bulbs) {
  const g = new THREE.IcosahedronGeometry(1, 1), n = bulbs.length, c = new Float32Array(n * 4), geo = new THREE.InstancedBufferGeometry(); geo.index = g.index; geo.setAttribute('position', g.attributes.position); geo.setAttribute('normal', g.attributes.normal);
  const o = new Float32Array(n * 4); bulbs.forEach((b, i) => { o.set([...b.p, .036 * b.s], i * 4); c.set([...b.c, b.tree ? 1 : 0], i * 4); }); geo.setAttribute('aP', new THREE.InstancedBufferAttribute(o, 4)); geo.setAttribute('aC', new THREE.InstancedBufferAttribute(c, 4)); geo.instanceCount = n;
  const m = new THREE.ShaderMaterial({ uniforms: { uTime: U.uTime, uTree: U.uTree }, vertexShader: `attribute vec4 aP,aC; varying vec3 vC; uniform float uTime,uTree; void main(){ vec4 mv=viewMatrix*vec4(aP.xyz,1.); float s=aP.w*max(1.,-mv.z*.030); vec3 n=normalMatrix*normal; mv.xyz+=mat3(viewMatrix)*(position*vec3(1.,1.35,1.))*s; gl_Position=projectionMatrix*mv;
    float k=fract(sin(dot(aP.xyz,vec3(12.9,78.2,37.7)))*43758.5); float tw=aC.w>.5?.45+.75*pow(.5+.5*sin(uTime*(1.6+3.*k)+k*60.),2.):.78+.25*sin(uTime*2.+k*50.); vC=(aC.rgb*(aC.w>.5?uTree:1.)*tw*3.1+aC.rgb*.2)*(.55+.6*max(n.z,0.))+vec3(.35)*pow(max(n.z,0.),6.)*tw; }`, fragmentShader: `varying vec3 vC; void main(){ gl_FragColor=vec4(vC,1.); }` });
  const x = new THREE.Mesh(geo, m); x.frustumCulled = false; scene.add(x); return x;
}

// Soft billboards: chimney smoke, snow bursts, breath, sleigh sparkle.
export class Puffs {
  constructor(scene, max = 700, additive = false) {
    this.max = max; this.n = 0; const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position);
    this.a = new Float32Array(max * 4); this.c = new Float32Array(max * 4); g.setAttribute('aP', this.pa = new THREE.InstancedBufferAttribute(this.a, 4)); g.setAttribute('aC', this.ca = new THREE.InstancedBufferAttribute(this.c, 4));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { ...U }, vertexShader: `attribute vec4 aP,aC; varying vec4 vC; varying vec2 vQ; ${LIGHT} void main(){ vQ=position.xy*2.; vec4 mv=viewMatrix*vec4(aP.xyz,1.); mv.xy+=position.xy*aP.w; mv.z+=aP.w*.15; gl_Position=projectionMatrix*mv; ${additive ? 'vC=aC;' : 'vec3 E=lampField(aP.xyz,vec3(0,1,0))+treeLight(aP.xyz,normalize(vec3(0,4,0)-aP.xyz))+keyLight(aP.xyz,vec3(0,1,0))+uFlash*.6; vC=vec4(aC.rgb*(vec3(.16,.21,.36)+E),aC.a);'} }`,
      fragmentShader: `varying vec4 vC; varying vec2 vQ; ${NOISE} void main(){ float r=length(vQ); ${additive ? 'float a=exp(-r*r*7.)+.35*exp(-r*r*60.)+.22*max(0.,1.-abs(vQ.x)*18.)*max(0.,1.-abs(vQ.y))+.22*max(0.,1.-abs(vQ.y)*18.)*max(0.,1.-abs(vQ.x)); a*=smoothstep(1.,.8,r); gl_FragColor=vec4(vC.rgb*a*vC.a,1.);' : 'float a=smoothstep(1.,.15,r); a*=a; gl_FragColor=vec4(vC.rgb,vC.a*a);'} }` });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 12 : 10; scene.add(this.mesh); this.g = g;
  }
  begin() { this.n = 0; }
  put(x, y, z, s, r, g, b, a) { if (this.n >= this.max || a <= .002) return; const k = this.n++ * 4; this.a[k] = x; this.a[k + 1] = y; this.a[k + 2] = z; this.a[k + 3] = s; this.c[k] = r; this.c[k + 1] = g; this.c[k + 2] = b; this.c[k + 3] = a; }
  end() { this.g.instanceCount = this.n; this.mesh.visible = this.n > 0; this.pa.needsUpdate = this.ca.needsUpdate = true; }
}

/* ------------------------------------------------------------ fireworks */
// {t: burst time, p: position, c: colour, c2, k: kind, s: speed}
export function buildFireworks(scene, list) {
  const N = 150, TR = 16, n = list.length * (N + TR), A = new Float32Array(n * 4), D = new Float32Array(n * 4), C = new Float32Array(n * 4), K = new Float32Array(n * 2); let k = 0; const r = rng(2025);
  for (const f of list) {
    const c = lin(f.c), c2 = lin(f.c2 ?? f.c), tilt = new THREE.Euler(r() * 1.2 - .6, r() * 6, r() * 1.2 - .6);
    for (let i = 0; i < N; i++, k++) {
      const y = 1 - 2 * (i + .5) / N, q = i * 2.399963, R = Math.sqrt(1 - y * y), d = new THREE.Vector3(Math.cos(q) * R, y, Math.sin(q) * R); let s = f.s * (.90 + .2 * r()), cc = c;
      if (f.k === 'ring') { if (i % 3) { d.set(Math.cos(q), (r() - .5) * .10, Math.sin(q)).applyEuler(tilt); } else { s *= .45; cc = c2; } } else if (f.k === 'double') { if (i % 2) { s *= .52; cc = c2; } } else if (f.k === 'willow') { s *= .82 + .3 * r(); } else if (f.k === 'star') { const a = q % TAU, w = .55 + .45 * Math.abs(Math.cos(a * 2.5)) ** 3; d.set(Math.cos(a + .314), Math.sin(a + .314), (r() - .5) * .08); s *= w; if (i % 4 === 0) cc = c2; } else if (i % 5 === 0) cc = c2;
      A.set([...f.p, f.t], k * 4); D.set([d.x * s, d.y * s, d.z * s, r()], k * 4); C.set([...cc, 1], k * 4); K.set([f.k === 'willow' ? 1 : 0, f.k === 'willow' ? 3.4 : 2.3 + r() * .5], k * 2);
    }
    for (let i = 0; i < TR; i++, k++) { A.set([...f.p, f.t], k * 4); D.set([i / TR, (r() - .5) * .6, (r() - .5) * .6, r()], k * 4); C.set([1, .75, .42, 0], k * 4); K.set([2, 1], k * 2); }
  }
  const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('aA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('aD', new THREE.InstancedBufferAttribute(D, 4)); g.setAttribute('aC', new THREE.InstancedBufferAttribute(C, 4)); g.setAttribute('aK', new THREE.InstancedBufferAttribute(K, 2)); g.instanceCount = n;
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime: U.uTime, uAsp: { value: 16 / 9 } }, vertexShader: `attribute vec4 aA,aD,aC; attribute vec2 aK; uniform float uTime,uAsp; varying vec3 vC; varying vec2 vQ;
    vec3 at(float s){ float k=aK.x>.5?1.05:1.65; vec3 p=aA.xyz+aD.xyz*(1.-exp(-k*s))/k; p.y-=(aK.x>.5?1.5:.9)*s*s*.5*(1.-.12*s); return p; }
    void main(){ float s=uTime-aA.w; vQ=position.xy*2.; vC=vec3(0.); gl_Position=vec4(2.,2.,2.,1.); vec3 a,b; float w,al;
      if(aK.x>1.5){ float u=s+1.15; if(u<0.||s>.05) return; float e=max(0.,u-aD.x*.45)/1.15; e=1.-(1.-e)*(1.-e); float y0=6.; a=vec3(aA.x+aD.y*(1.-e)*.0+sin(e*9.)*.25,mix(y0,aA.y,e),aA.z); b=a-vec3(0.,1.1*(1.-e)+.25,0.); w=.10*(1.-aD.x*.8); al=(1.-aD.x)*1.9*step(.001,e); }
      else { if(s<0.||s>aK.y) return; float tail=aK.x>.5?.34:.13; a=at(s); b=at(max(0.,s-tail-.05*s)); w=mix(.17,.09,s/aK.y); float f=1.-s/aK.y; float fl=s>aK.y*.45?.55+.65*step(.5,fract(sin(floor(uTime*24.+aD.w*50.)*12.9+aD.w*78.)*437.)):1.; al=pow(f,1.35)*3.4*fl+2.2*exp(-s*9.); }
      vec4 A=projectionMatrix*viewMatrix*vec4(a,1.),B=projectionMatrix*viewMatrix*vec4(b,1.); if(A.w<.1||B.w<.1) return; vec2 d=(A.xy/A.w-B.xy/B.w)*vec2(uAsp,1.); float L=length(d); d=L>1e-5?d/L:vec2(0.,1.); vec2 nn=vec2(-d.y,d.x); vec4 P=mix(B,A,position.y+.5); float hw=max(w*projectionMatrix[1][1]/P.w,.0021);
      vec2 o=(nn*position.x*2.*hw+d*sign(position.y)*hw)/vec2(uAsp,1.); P.xy+=o*P.w; gl_Position=P; float hot=exp(-s*5.); vC=mix(aC.rgb,vec3(1.,.95,.85),aK.x>1.5?0.:hot*.8)*al*(.25+.75*smoothstep(-.6,.5,position.y+.0)); }`,
    fragmentShader: `varying vec3 vC; varying vec2 vQ; void main(){ float a=exp(-vQ.x*vQ.x*4.)*smoothstep(1.,.6,abs(vQ.y)); gl_FragColor=vec4(vC*a,1.); }` });
  const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = 5; scene.add(o);
  return { mesh: o, update(t) { let R = 0, G = 0, B = 0, on = false; for (const f of list) { const s = t - f.t; if (s > -1.2 && s < 4) on = true; if (s < 0 || s > 2.5) continue; const c = lin(f.c), k = (Math.exp(-s * 3.2) * 1.25 + .22 * Math.max(0, 1 - s / 2.4)) * Math.min(1, s * 40) * Math.min(2, f.s / 11); R += c[0] * k; G += c[1] * k; B += c[2] * k; } const m = (R + G + B) / 3, z = .11 / (1 + m * .22); U.uFlash.value.setRGB(lerp(R, m, .78) * z, lerp(G, m, .78) * z, lerp(B, m, .72) * z); o.visible = on; } };
}
export { clamp, lerp, TAU, PI, V };
