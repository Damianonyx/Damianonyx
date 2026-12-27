import * as THREE from 'three';
import { clamp, sat, lerp } from './core.js';
import { SUN, CAVE_BOX, VENTS, cave } from './layout.js';

// ---------------- shared uniforms ----------------
export const U = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(SUN[0], SUN[1], SUN[2]).normalize() },
  uSunCol: { value: new THREE.Vector3(4.9, 4.1, 3.05) }, // irradiance/pi
  uSunOn: { value: 1 },
  uCaveOn: { value: 0 },
  uEnv: { value: null },
  uShadowNear: { value: new THREE.Matrix4() },
  uShadowFar: { value: new THREE.Matrix4() },
  uShadowNearTexel: { value: 1 / 2048 },
  uShadowFarTexel: { value: 1 / 2048 },
  uShadowNearSize: { value: 70 },
  uShadowFarSize: { value: 420 },
  uShadowNearTex: { value: null },
  uShadowFarTex: { value: null },
  uCaveVis: { value: null },
  uCaveVis2: { value: null },
  uCaveAmb: { value: null },
  uCaveMin: { value: new THREE.Vector3() },
  uCaveSize: { value: new THREE.Vector3() },
  uCaveInv: { value: new THREE.Vector3() },
  uVentPos: { value: [] },
  uVentCol: { value: [] },
  uFill: { value: 0 },
  uCamPos: { value: new THREE.Vector3() },
  uCamFwd: { value: new THREE.Vector3(0, 0, -1) }
};
for (let i = 0; i < 6; i++) { U.uVentPos.value.push(new THREE.Vector3()); U.uVentCol.value.push(new THREE.Vector4()); }

// ---------------- noise ----------------
export const NOISE_GLSL = `
float h11(float p){ p=fract(p*0.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*0.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float h13(vec3 p3){ p3=fract(p3*0.1031); p3+=dot(p3,p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
vec2 h22(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
vec3 h33(vec3 p3){ p3=fract(p3*vec3(0.1031,0.1030,0.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xxy+p3.yxx)*p3.zyx); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(h12(i),h12(i+vec2(1,0)),u.x),mix(h12(i+vec2(0,1)),h12(i+vec2(1,1)),u.x),u.y)*2.0-1.0; }
float vnoise(vec3 p){ vec3 i=floor(p),f=fract(p); vec3 u=f*f*(3.0-2.0*f);
  float n000=h13(i),n100=h13(i+vec3(1,0,0)),n010=h13(i+vec3(0,1,0)),n110=h13(i+vec3(1,1,0));
  float n001=h13(i+vec3(0,0,1)),n101=h13(i+vec3(1,0,1)),n011=h13(i+vec3(0,1,1)),n111=h13(i+vec3(1,1,1));
  return mix(mix(mix(n000,n100,u.x),mix(n010,n110,u.x),u.y),mix(mix(n001,n101,u.x),mix(n011,n111,u.x),u.y),u.z)*2.0-1.0; }
float fbm3(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<3;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=0.5; } return s; }
float fbm3(vec3 p){ float a=0.5,s=0.0; for(int i=0;i<3;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=0.5; } return s; }
`;

// env sampler; assumes uniform sampler2D uEnv is declared by the includer
export const MOUTH_GLSL = `
// Underground the sun arrives only through the shaft: its ray has to pass every one of these openings above the point.
const vec4 SHAFT[5] = vec4[5](vec4(0.2,11.0,0.2,10.8), vec4(2.6,2.0,1.6,10.2), vec4(8.3,-7.0,5.6,10.4), vec4(15.4,-16.0,9.3,11.0), vec4(24.3,-25.0,11.6,11.8));
float mouthSun(vec3 p){
  if(p.y > 11.0 || (p.y > -4.0 && dot(p.xz, p.xz) > 676.0)) return 1.0;
  float k = 1.0; for(int i=0;i<5;i++){ vec4 d = SHAFT[i]; if(p.y < d.y) k *= 1.0 - smoothstep(d.w, d.w + 1.5, length(p.xz + uSunDir.xz*((d.y - p.y)/uSunDir.y) - d.xz)); }
  return k;
}
`;
export const ENV_GLSL = `
vec3 envLod(vec3 dir, float lod){
  float u = atan(dir.x, -dir.z)/(2.0*3.14159265)+0.5;
  float v = asin(clamp(dir.y,-1.0,1.0))/3.14159265+0.5;
  return textureLod(uEnv, vec2(u,v), lod).rgb;
}
`;

// declarations + helpers for other modules' own shaders
export const LIGHT_DECL = `
#define sat(x) clamp(x,0.0,1.0)
uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uSunOn; uniform float uCaveOn;
uniform sampler2D uEnv;
uniform sampler2DShadow uShadowNearTex; uniform sampler2DShadow uShadowFarTex;
uniform mat4 uShadowNear; uniform mat4 uShadowFar;
uniform float uShadowNearTexel; uniform float uShadowFarTexel; uniform float uShadowNearSize; uniform float uShadowFarSize;
uniform sampler3D uCaveVis; uniform sampler3D uCaveVis2; uniform sampler3D uCaveAmb;
uniform vec3 uCaveMin; uniform vec3 uCaveSize; uniform vec3 uCaveInv;
uniform vec3 uVentPos[6]; uniform vec4 uVentCol[6];
uniform float uFill; uniform vec3 uCamPos; uniform vec3 uCamFwd;
${NOISE_GLSL}
${ENV_GLSL}
`;

const PRE = LIGHT_DECL;

// ---------------- environment bake ----------------
const ENV_FRAG = `
precision highp float;
#define sat(x) clamp(x,0.0,1.0)
in vec2 vUv;
out vec4 o;
${NOISE_GLSL}
const vec3 SUN = vec3(${SUN.map((x) => x.toFixed(6)).join(',')});
void main(){
  vec2 uv = vUv*vec2(2.0*3.14159265, 3.14159265);
  float az = uv.x - 3.14159265;            // -pi..pi, 0 = -Z, grows toward +X
  float el = uv.y - 1.5707963;
  vec3 d = vec3(sin(az)*cos(el), sin(el), -cos(az)*cos(el));
  float s = sat(dot(d,SUN));
  // sky gradient
  vec3 zen = vec3(0.42,0.57,0.78)*1.5;
  vec3 hor = mix(vec3(0.42,0.55,0.38), vec3(1.25,1.05,0.62), pow(s,3.0));
  vec3 sky = mix(hor, zen, pow(sat(d.y),0.65));
  // canopy blobs 8..45 deg
  vec2 cp = vec2(az*3.0, el*5.0);
  float n  = fbm3(cp*1.3+vec2(4.0,1.0))*0.5+0.5;
  float n2 = fbm3(cp*3.1+vec2(11.0,7.0))*0.5+0.5;
  float canopy = smoothstep(0.10,0.30,d.y)*(1.0-smoothstep(0.62,0.95,d.y));
  vec3 leafLit = vec3(0.35,0.50,0.12), leafDark = vec3(0.03,0.06,0.015);
  vec3 canopyCol = mix(leafDark, leafLit, smoothstep(0.35,0.75,n*0.7+n2*0.5));
  float gap = smoothstep(0.62,0.78,n2*0.6+n*0.6);
  vec3 col = sky;
  col = mix(col, canopyCol, canopy*0.92);
  col = mix(col, sky*1.25+vec3(0.25,0.28,0.15), canopy*gap);
  // 46 bokeh discs, flat profile, brighter and denser toward the sun
  vec2 q = vec2(az, el);
  float sunAz = atan(SUN.x, -SUN.z);
  float sunEl = asin(SUN.y);
  for(int i=0;i<46;i++){
    float fi=float(i);
    float a = h12(vec2(fi,1.7))*6.2831853 - 3.14159265;
    float e = 0.12 + h12(vec2(fi,9.3))*0.73;
    vec2 c = vec2(a,e);
    float r = 0.015 + h12(vec2(fi,4.1))*0.035;
    vec2 dd = q-c; dd.x *= cos(c.y);
    float dist = length(dd);
    float disc = smoothstep(r, r*0.85, dist);
    float br = 0.3 + 1.3*h12(vec2(fi,6.6));
    vec2 cs = vec2(sunAz,sunEl)-c; cs.x *= cos(c.y);
    float toward = exp(-dot(cs,cs)/0.9);
    br *= 0.45 + 1.3*toward;
    col += vec3(1.0,0.95,0.72)*disc*br*(0.35+0.65*canopy);
  }
  // horizon grass: vertical streaks
  float gh = smoothstep(-0.02,0.06,d.y)*(1.0-smoothstep(0.10,0.42,d.y));
  float st = vnoise(vec2(az*34.0, 1.7))+0.5*vnoise(vec2(az*71.0,4.2));
  st = sat(0.55+0.45*st);
  vec3 grass = mix(vec3(0.05,0.09,0.02), vec3(0.30,0.42,0.10), st);
  grass *= 0.7+0.9*pow(s,4.0);
  col = mix(col, grass, gh*0.85);
  // ground below horizon
  vec3 gnd = vec3(0.10,0.075,0.05);
  col = mix(col, gnd*(0.6+0.6*sat(d.y*6.0+0.6)), smoothstep(0.02,-0.10,d.y));
  // sun disc + halo
  float ang = acos(clamp(s,-1.0,1.0));
  col += vec3(1.0,0.92,0.78)*(exp(-pow(ang/0.0436,2.0))*60.0 + exp(-pow(ang/0.436,2.0))*4.0);
  col += (h12(gl_FragCoord.xy)-0.5)*0.002;
  o = vec4(max(col,0.0),1.0);
}
`;

function makeEnv(renderer) {
  const w = 1024, h = 512;
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
    generateMipmaps: true, depthBuffer: false, stencilBuffer: false
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {},
    vertexShader: `out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
    fragmentShader: ENV_FRAG,
    depthTest: false, depthWrite: false
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const sc = new THREE.Scene(); sc.add(quad);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(sc, new THREE.Camera());
  renderer.setRenderTarget(prev);
  mat.dispose(); quad.geometry.dispose();
  rt.texture.needsUpdate = true;
  return rt.texture;
}

// ---------------- shared shading ----------------
const SHADING_GLSL = `
float igi(vec2 fc){ return fract(52.9829189*fract(0.06711056*fc.x+0.00583715*fc.y)); }
vec3 skyIrr(vec3 n){
  vec3 up = vec3(0.74,0.86,0.93)*1.35*0.55;
  vec3 horS = vec3(1.25,1.05,0.62)*0.55;
  vec3 horA = vec3(0.42,0.55,0.38)*0.55;
  vec3 dn = vec3(0.30,0.22,0.13)*0.55;
  float y = n.y;
  vec2 hxz = normalize(n.xz + vec2(1e-5,1e-5));
  vec3 hor = mix(horA, horS, pow(sat(dot(hxz, normalize(uSunDir.xz+vec2(1e-5,1e-5)))),3.0));
  return y >= 0.0 ? mix(hor, up, pow(y,0.6)) : mix(hor, dn, pow(-y,0.5));
}
${MOUTH_GLSL}
float sunShadow(vec3 wp, vec3 n){
  float nl = dot(n, uSunDir); n = n*(nl < 0.0 ? -1.0 : 1.0); vec3 lift = uSunDir*(1.0 - abs(nl));
  vec3 q = (uShadowNear*vec4(wp + n*0.10 + lift*0.14, 1.0)).xyz; vec2 e = abs(q.xy - 0.5);
  float rot = igi(gl_FragCoord.xy)*6.2831853, edge = max(e.x, e.y) + (igi(gl_FragCoord.xy + 7.0) - 0.5)*0.05, acc = 0.0; bool nearMap = edge < 0.465 && q.z < 1.0;
  float rad = nearMap ? 0.20/uShadowNearSize : 0.85/uShadowFarSize;
  if(!nearMap){ q = (uShadowFar*vec4(wp + n*0.7 + lift*0.9, 1.0)).xyz; e = abs(q.xy - 0.5); if(max(e.x, e.y) > 0.495 || q.z > 1.0) return 1.0; }
  // four samples tell light from shade; only where they disagree (the soft edge) twelve more follow
  float cnt = 0.0; for(int i=0;i<16;i++){ if(i == 4 && (acc < 0.001 || acc > 3.999)) break; float fi = float((i*7)%16) + 0.5, a = rot + fi*2.39996323; vec2 o = vec2(cos(a), sin(a))*sqrt(fi/16.0)*rad;
    acc += nearMap ? texture(uShadowNearTex, vec3(q.xy + o, q.z - 0.0005)) : texture(uShadowFarTex, vec3(q.xy + o, q.z - 0.0009)); cnt += 1.0; }
  return acc/cnt;
}
vec4 caveAmbAt(vec3 q){ return texture(uCaveAmb, q); }
float D_GGX(float NoH, float a){ float a2=a*a; float d=NoH*NoH*(a2-1.0)+1.0; return a2/(3.14159265*d*d); }
float V_Smith(float NoV, float NoL, float a){ float k=a*0.5; float gv=NoV/(NoV*(1.0-k)+k); float gl=NoL/(NoL*(1.0-k)+k); return gv*gl; }
vec3 F_Schlick(vec3 F0, float VoH){ return F0 + (1.0-F0)*pow(1.0-VoH,5.0); }
vec3 ggx(vec3 n, vec3 V, vec3 L, vec3 F0, float rough){
  vec3 H=normalize(V+L);
  float NoV=max(dot(n,V),1e-4), NoL=max(dot(n,L),0.0), NoH=max(dot(n,H),0.0), VoH=max(dot(V,H),0.0);
  if(NoL<=0.0) return vec3(0.0);
  float a=max(rough*rough,1e-4);
  vec3 F=F_Schlick(F0,VoH);
  float vis=V_Smith(NoV,NoL,a);
  return F*(D_GGX(NoH,a)*vis)*3.14159265; // BRDF * pi (uSunCol is irradiance/pi)
}
struct Surface { vec3 albedo; vec3 normal; float rough; float spec; float ao; vec3 trans; float wrap; float clear; float sheen; vec3 emissive; float alpha; };
vec3 shadeSurface(Surface s, vec3 wp, vec3 V){
  vec3 n = normalize(s.normal);
  float NoV = max(dot(n,V),1e-4);
  vec3 col = vec3(0.0);
  // ---- sky visibility / cave ambient ----
  float skyV = 1.0; vec4 amb = vec4(0.0); float caveIn = 1.0;
  if(uCaveOn>0.5){
    vec3 q = (wp + n*1.5 - uCaveMin)*uCaveInv;
    if(all(greaterThan(q,vec3(0.0))) && all(lessThan(q,vec3(1.0)))){
      amb = caveAmbAt(q);
      skyV = mix(amb.a, 1.0, smoothstep(17.0, 23.0, wp.y));
      float rXZ = length(wp.xz);
      if(rXZ>26.0 && wp.y>-4.0) skyV = 1.0;
      caveIn = 1.0 - step(26.0, rXZ)*step(-4.0, wp.y);
      amb *= caveIn;
    }
  }
  // ---- sun ----
  float sh = 1.0;
  if(uSunOn>0.5){
    vec3 L = uSunDir;
    float NoL = dot(n,L);
    float diff = sat((NoL + s.wrap)/(1.0 + s.wrap));
    float tr = max(max(s.trans.r, s.trans.g), s.trans.b);
    if(diff>0.0 || tr>0.0) { sh = mouthSun(wp); if(sh > 0.002) sh *= sunShadow(wp, n); }
    vec3 spec = ggx(n,V,L,vec3(s.spec),max(s.rough,0.045));
    if(s.clear>0.001) spec += s.clear*ggx(n,V,L,vec3(0.04),0.08);
    col += uSunCol*sh*(s.albedo*diff + spec*max(NoL,0.0));
    float back = sat(-NoL*0.7+0.3);
    float fwdS = pow(sat(dot(-V,L)),5.0);
    col += uSunCol*s.trans*sh*(back*0.8 + fwdS*1.6*sat(0.4-NoL));
  }
  // ---- sky diffuse + env specular ----
  vec3 irr = skyIrr(n);
  col += irr*s.albedo*s.ao*skyV + skyIrr(-n)*s.trans*0.35*s.ao*skyV;
  if(skyV>0.01){
    float rough = clamp(s.rough,0.04,1.0);
    vec3 R = reflect(-V,n);
    vec4 c0 = vec4(-1.0,-0.0275,-0.572,0.022);
    vec4 c1 = vec4( 1.0, 0.0425, 1.04, -0.04);
    vec4 rr = rough*c0 + c1;
    float a004 = min(rr.x*rr.x, exp2(-9.28*NoV))*rr.x + rr.y;
    vec2 AB = vec2(-1.04,1.04)*a004 + rr.zw;
    vec3 envF = vec3(s.spec)*AB.x + AB.y;
    float so = sat(pow(NoV + s.ao, exp2(-16.0*rough-1.0)) - 1.0 + s.ao);
    col += envLod(R, rough*7.0)*envF*so*skyV;
    if(s.clear>0.01){
      vec3 Fc = vec3(0.04) + 0.96*pow(1.0-NoV,5.0);
      col += envLod(R, 1.0)*Fc*s.clear*so*skyV;
    }
    // sheen uses sky too
    col += pow(1.0-NoV,3.0)*s.sheen*s.albedo*irr*skyV;
  }
  // ---- cave vents + bounce ----
  if(uCaveOn>0.5 && caveIn>0.5){
    vec3 q = (wp - uCaveMin)*uCaveInv;
    vec4 v1 = texture(uCaveVis, q);
    vec4 v2 = texture(uCaveVis2, q);
    float vis[6];
    vis[0]=v1.r; vis[1]=v1.g; vis[2]=v1.b; vis[3]=v1.a; vis[4]=v2.r; vis[5]=v2.g;
    vec3 F0 = vec3(s.spec);
    for(int i=0;i<6;i++){
      if(vis[i]<0.004) continue;
      vec3 Lv = uVentPos[i]-wp;
      float d = length(Lv); Lv /= max(d,1e-4);
      float reach = uVentCol[i].a;
      float dd = d/(0.28*reach);
      float att = 1.0/(1.0+dd*dd);
      vec3 rad = uVentCol[i].rgb*vis[i]*att;
      float NoL = dot(n,Lv);
      float diff = sat((NoL+0.25+s.wrap)/(1.25+s.wrap));
      float rs = max(s.rough, min(0.6, 4.0/max(d,1e-3)));
      vec3 sp = ggx(n,V,Lv,F0,rs);
      if(s.clear>0.001) sp += s.clear*ggx(n,V,Lv,vec3(0.04),0.18);
      col += rad*(s.albedo*diff + sp + s.trans*sat(-NoL*0.6+0.35));
    }
    // bounced light
    float NoV2 = NoV;
    vec4 c0b = vec4(-1.0,-0.0275,-0.572,0.022); vec4 c1b = vec4(1.0,0.0425,1.04,-0.04);
    float rgh = clamp(s.rough,0.04,1.0);
    vec4 rrb = rgh*c0b + c1b;
    float a004b = min(rrb.x*rrb.x, exp2(-9.28*NoV2))*rrb.x + rrb.y;
    vec2 ABb = vec2(-1.04,1.04)*a004b + rrb.zw;
    vec3 envFb = vec3(s.spec)*ABb.x + ABb.y;
    float sob = sat(pow(NoV2 + s.ao, exp2(-16.0*rgh-1.0)) - 1.0 + s.ao);
    col += amb.rgb*s.albedo*s.ao*(0.75+0.25*n.y) + amb.rgb*0.55*envFb*sob + amb.rgb*s.trans*0.3;
  }
  // ---- fill from camera ----
  if(uFill>0.0001){
    vec3 fp = uCamPos;
    vec3 Lf = fp-wp; float df=length(Lf); Lf/=max(df,1e-4);
    float att = 1.0/(1.0+pow(df/9.0,2.0));
    float diff = sat(dot(n,Lf));
    vec3 sp = ggx(n,V,Lf,vec3(s.spec),max(s.rough,0.1));
    col += vec3(1.0,0.85,0.7)*uFill*att*(s.albedo*diff + sp);
  }
  // ---- fog ----
  vec3 vd = -V;
  float dist = length(wp-uCamPos);
  float sunAmt = pow(sat(dot(vd,uSunDir)),3.0);
  vec3 horS = vec3(1.25,1.05,0.62), horA = vec3(0.42,0.55,0.38);
  vec3 outC = mix(horA, horS*1.2, sunAmt);
  float outDen = 1.0/900.0*exp(-max(wp.y,0.0)/140.0)+1.0/900.0*0.35;
  float fo = 1.0-exp(-outDen*dist);
  float f = fo*(1.0-skyV*0.0); // outdoor fog scaled by skyV below
  f = fo*skyV;
  vec3 fogC = outC;
  if(uCaveOn>0.5 && caveIn>0.5){
    float inDen = 1.0/230.0;
    float fi = 1.0-exp(-inDen*dist);
    vec3 inC = amb.rgb*0.42+vec3(0.0085,0.0062,0.0042);
    f = mix(fi, fo, skyV);
    fogC = mix(inC, outC, skyV);
  }
  col = mix(col, fogC, sat(f));
  col += s.emissive;
  col = max(col, vec3(0.0));
  return min(col, vec3(200.0));
}
`;

// ---------------- litMaterial ----------------
export function litMaterial(spec) {
  const uniforms = Object.assign({}, U, spec.uniforms || {});
  uniforms.uTime = U.uTime;
  const defines = Object.assign({}, spec.defines || {});
  if (spec.tint) defines.USE_TINT = '';
  const vertDecl = spec.vertexDecl || '';
  const vertBody = spec.vertex || '';
  const vertWorld = spec.vertexWorld || '';
  const vertexShader = `
#define sat(x) clamp(x,0.0,1.0)
uniform float uTime; uniform vec3 uCamPos;
${NOISE_GLSL}
${vertDecl}
invariant gl_Position;
out vec3 vWorld; out vec3 vN; out vec2 vUv; out float vTint;
#ifdef USE_TINT
in float aTint;
#endif
void main(){
  vec3 P = position; vec3 N = normalize(normal); vec2 uvv = uv;
  vec3 iPos = vec3(0.0);
  float iSeed = 0.0;
  #ifdef USE_INSTANCING
  iPos = instanceMatrix[3].xyz;
  #endif
  iPos += modelMatrix[3].xyz;
  iSeed = fract(dot(iPos, vec3(0.137,0.311,0.219)));
  vTint = 0.0;
  #ifdef USE_TINT
  vTint = aTint;
  #endif
  ${vertBody}
  vec3 wN0;
  #ifdef USE_INSTANCING
  vec4 ip = instanceMatrix*vec4(P,1.0);
  vec3 c0 = instanceMatrix[0].xyz, c1 = instanceMatrix[1].xyz, c2 = instanceMatrix[2].xyz;
  vec3 r0 = cross(c1,c2), r1 = cross(c2,c0), r2 = cross(c0,c1);
  wN0 = r0*N.x + r1*N.y + r2*N.z;
  #else
  vec4 ip = vec4(P,1.0);
  wN0 = N;
  #endif
  vec3 wP = (modelMatrix*ip).xyz;
  vec3 wN = normalize(mat3(modelMatrix)*wN0);
  ${vertWorld}
  vWorld = wP; vN = wN; vUv = uvv;
  gl_Position = projectionMatrix*viewMatrix*vec4(wP,1.0);
}
`;
  const frag = `
precision highp float;
#define sat(x) clamp(x,0.0,1.0)
in vec3 vWorld; in vec3 vN; in vec2 vUv; in float vTint;
out vec4 fragColor;
${PRE}
${SHADING_GLSL}
${spec.fragmentDecl || ''}
void main(){
  // holes were already cut in the depth pre-pass
  vec3 Ng = dot(vN, vN) > 1e-6 ? normalize(vN) : normalize(uCamPos - vWorld);
  #ifdef DOUBLE_SIDE
  if(!gl_FrontFacing) Ng = -Ng;
  #endif
  vec3 V = normalize(uCamPos - vWorld);
  Surface s;
  s.albedo = vec3(0.5); s.normal = Ng; s.rough = 0.7; s.spec = 0.04; s.ao = 1.0;
  s.trans = vec3(0.0); s.wrap = 0.0; s.clear = 0.0; s.sheen = 0.0; s.emissive = vec3(0.0); s.alpha = 1.0;
  ${spec.fragment || ''}
  vec3 rad = shadeSurface(s, vWorld, V);
  rad = max(rad, vec3(0.0));
  if(any(isnan(rad)) || any(isinf(rad))) rad = s.albedo*0.5;
  fragColor = vec4(min(rad, vec3(200.0)), s.alpha);
}
`;
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader,
    fragmentShader: frag,
    side: spec.side !== undefined ? spec.side : THREE.FrontSide,
    transparent: !!spec.transparent,
    depthWrite: spec.depthWrite !== undefined ? spec.depthWrite : true,
    defines
  });
  if (mat.side === THREE.DoubleSide) mat.defines.DOUBLE_SIDE = '';
  // depth material for shadow pass
  const depthMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: Object.assign({}, uniforms),
    vertexShader,
    fragmentShader: `
precision highp float;
in vec3 vWorld; in vec3 vN; in vec2 vUv; in float vTint;
out vec4 fragColor;
${PRE}
${spec.fragmentDecl || ''}
void main(){
  ${spec.discardCode || ''}
  fragColor = vec4(0.0);
}
`,
    side: THREE.DoubleSide,
    defines: Object.assign({}, defines)
  });
  depthMat.uniforms.uTime = uniforms.uTime;
  mat.userData.depthMaterial = depthMat;
  // pre-pass: depth first, so that every pixel is shaded only once
  if (!spec.transparent) {
    const pre = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: depthMat.uniforms, vertexShader, side: mat.side, colorWrite: false, defines: Object.assign({}, mat.defines),
      fragmentShader: spec.discardCode ? depthMat.fragmentShader : 'precision highp float; out vec4 fragColor; void main(){ fragColor = vec4(0.0); }' });
    mat.userData.pre = pre; mat.depthFunc = THREE.EqualDepth; mat.depthWrite = false;
  }
  mat.userData.name = spec.name || 'lit';
  return mat;
}

// ---------------- shadow maps ----------------
const NEAR_SIZE = 70, FAR_SIZE = 420, SMAP = 2048;
let shadowRT = null, shadowLightNear = null, shadowLightFar = null;
const _v = new THREE.Vector3(), _q = new THREE.Vector3(), _dir = new THREE.Vector3();
const _bias = new THREE.Matrix4().set(0.5,0,0,0.5, 0,0.5,0,0.5, 0,0,0.5,0.5, 0,0,0,1);

function makeShadowRT() {
  const rt = new THREE.WebGLRenderTarget(SMAP, SMAP, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
    depthBuffer: true, stencilBuffer: false, generateMipmaps: false
  });
  rt.depthTexture = new THREE.DepthTexture(SMAP, SMAP, THREE.UnsignedIntType);
  rt.depthTexture.compareFunction = THREE.LessEqualCompare;
  rt.depthTexture.minFilter = THREE.LinearFilter;
  rt.depthTexture.magFilter = THREE.LinearFilter;
  rt.texture.generateMipmaps = false;
  return rt;
}

function initShadows() {
  shadowRT = [makeShadowRT(), makeShadowRT()];
  shadowLightNear = new THREE.OrthographicCamera(-NEAR_SIZE/2, NEAR_SIZE/2, NEAR_SIZE/2, -NEAR_SIZE/2, 1, 400);
  shadowLightFar = new THREE.OrthographicCamera(-FAR_SIZE/2, FAR_SIZE/2, FAR_SIZE/2, -FAR_SIZE/2, 1, 900);
  U.uShadowNearTex.value = shadowRT[0].depthTexture; fresh = true;
  U.uShadowFarTex.value = shadowRT[1].depthTexture;
}

// light camera around a point, moved in whole texels so that edges do not crawl
function aim(cam, x, y, z, size, back, out) {
  const d = U.uSunDir.value; cam.up.set(0, 1, 0); cam.position.copy(d).multiplyScalar(back); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
  _v.set(x, y, z).applyQuaternion(_rq.copy(cam.quaternion).invert()); const t = size / SMAP; _v.x = Math.round(_v.x / t) * t; _v.y = Math.round(_v.y / t) * t; _v.applyQuaternion(cam.quaternion);
  cam.position.copy(_v).addScaledVector(d, back); cam.updateMatrixWorld(); cam.updateProjectionMatrix(); out.copy(_bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
}
const _rq = new THREE.Quaternion(), _clr = new THREE.Color();
let fresh = false;
let farKey = '', farCount = 0; const farAt = [0, 0];
const dynamic = (o) => { for (; o; o = o.parent) if (o.userData.dynamic) return true; return false; };
export function renderShadows(renderer, scene, F) {
  if (fresh) { fresh = false; const o = renderer.getRenderTarget(); for (const r of shadowRT) { renderer.setRenderTarget(r); renderer.clear(); } renderer.setRenderTarget(o); }
  if (U.uSunOn.value < 0.5) return;
  const e = F.eye, f = F.fwd, h = Math.hypot(f[0], f[2]) || 1, a = Math.min(1, h * 1.5), old = renderer.getRenderTarget(), al = renderer.getClearAlpha(); renderer.getClearColor(_clr); renderer.setClearColor(0xffffff, 1);
  const pass = (far, rt, cam) => {
    const undo = []; scene.traverse((o) => {
      if (o.isGroup || o === scene) { if (far && !o.visible) { undo.push([o, null, false]); o.visible = true; } return; } if (!o.isMesh && !o.isPoints) return; const dm = o.material?.userData?.depthMaterial, ok = (o.castShadow || o.userData.shadowOnly) && dm && !(far ? dynamic(o) : o.userData.farOnly);
      if (far ? ok : ok && o.visible) { undo.push([o, o.material, o.visible]); o.material = dm; o.visible = true; } else if (o.visible) { undo.push([o, o.material, true]); o.visible = false; } });
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); for (const [o, m, v] of undo) { if (m) o.material = m; o.visible = v; }
  };
  aim(shadowLightNear, e[0] + f[0] / h * 24 * a, e[1] - 1, e[2] + f[2] / h * 24 * a, NEAR_SIZE, 200, U.uShadowNear.value); pass(false, shadowRT[0], shadowLightNear);
  // the far map holds only things that stand still, so it is drawn again only when we have walked on
  const q = 45, cx = Math.round((e[0] + f[0] / h * 130 * a) / q) * q, cz = Math.round((e[2] + f[2] / h * 130 * a) / q) * q, key = cx + ',' + cz;
  if (key !== farKey) { farKey = key; farCount++; aim(shadowLightFar, cx, 10, cz, FAR_SIZE, 450, U.uShadowFar.value); const t = U.uTime.value; U.uTime.value = 0; pass(true, shadowRT[1], shadowLightFar); U.uTime.value = t; }
  renderer.setRenderTarget(old); renderer.setClearColor(_clr, al);
}

// ---------------- cave bake ----------------
const CELL = 2.75;
const DIMS = [
  Math.ceil((CAVE_BOX.max[0]-CAVE_BOX.min[0])/CELL),
  Math.ceil((CAVE_BOX.max[1]-CAVE_BOX.min[1])/CELL),
  Math.ceil((CAVE_BOX.max[2]-CAVE_BOX.min[2])/CELL)
];
const CAVE_N = DIMS[0]*DIMS[1]*DIMS[2];
const idx3 = (i,j,k) => (k*DIMS[1]+j)*DIMS[0]+i;
const cellPos = (i,j,k,out) => {
  out[0]=CAVE_BOX.min[0]+(i+0.5)*CELL;
  out[1]=CAVE_BOX.min[1]+(j+0.5)*CELL;
  out[2]=CAVE_BOX.min[2]+(k+0.5)*CELL;
};
function sampleCaveGrid() {
  const g = new Float32Array(CAVE_N);
  const p = [0,0,0];
  let n = 0;
  for (let k=0;k<DIMS[2];k++)
    for (let j=0;j<DIMS[1];j++)
      for (let i=0;i<DIMS[0];i++,n++) {
        cellPos(i,j,k,p);
        g[n] = cave(p[0],p[1],p[2]);
      }
  return g;
}
const _cs = new Float32Array(8);
function trilerp(g, x, y, z) {
  // x,y,z relative to CAVE_BOX.min
  const fx = clamp(x/CELL-0.5, 0, DIMS[0]-1.001);
  const fy = clamp(y/CELL-0.5, 0, DIMS[1]-1.001);
  const fz = clamp(z/CELL-0.5, 0, DIMS[2]-1.001);
  const i=Math.floor(fx), j=Math.floor(fy), k=Math.floor(fz);
  const tx=fx-i, ty=fy-j, tz=fz-k;
  const i1=Math.min(i+1,DIMS[0]-1), j1=Math.min(j+1,DIMS[1]-1), k1=Math.min(k+1,DIMS[2]-1);
  const a00=g[idx3(i,j,k)], a10=g[idx3(i1,j,k)], a01=g[idx3(i,j1,k)], a11=g[idx3(i1,j1,k)];
  const b00=g[idx3(i,j,k1)], b10=g[idx3(i1,j,k1)], b01=g[idx3(i,j1,k1)], b11=g[idx3(i1,j1,k1)];
  const x00=lerp(a00,a10,tx), x10=lerp(a01,a11,tx);
  const x01=lerp(b00,b10,tx), x11=lerp(b01,b11,tx);
  return lerp(lerp(x00,x10,ty), lerp(x01,x11,ty), tz);
}

export function bakeCave() {
  const t0 = (typeof performance!=='undefined') ? performance.now() : 0;
  const grid = sampleCaveGrid();
  const vents = [];
  for (let i=0;i<6;i++) vents.push({ p:VENTS[i].pos, reach:VENTS[i].reach, col:VENTS[i].col, power:VENTS[i].power });
  const skyT = [0,24,0];
  const vis = new Float32Array(CAVE_N*6);
  const air = new Uint8Array(CAVE_N);
  for (let n=0;n<CAVE_N;n++) air[n] = grid[n] < 0 ? 1 : 0;
  const p = [0,0,0];
  // sphere-trace visibility
  for (let k=0;k<DIMS[2];k++)
    for (let j=0;j<DIMS[1];j++)
      for (let i=0;i<DIMS[0];i++) {
        const n = idx3(i,j,k);
        if (grid[n] > 3.5) continue;
        cellPos(i,j,k,p);
        for (let vi=0;vi<6;vi++) {
          const v = vents[vi];
          const tp = vi===0 ? skyT : v.p;
          let dx=tp[0]-p[0], dy=tp[1]-p[1], dz=tp[2]-p[2];
          let d = Math.sqrt(dx*dx+dy*dy+dz*dz);
          if (d > v.reach*1.4 || d < 1e-3) { vis[n*6+vi]=0; continue; }
          dx/=d; dy/=d; dz/=d;
          // sphere trace from p toward tp
          let t = 2.0, res = 1.0;
          const px=p[0], py=p[1], pz=p[2];
          for (let s=0;s<28;s++) {
            if (t >= d-2.0) break;
            const x = px+dx*t - CAVE_BOX.min[0];
            const y = py+dy*t - CAVE_BOX.min[1];
            const z = pz+dz*t - CAVE_BOX.min[2];
            const cv = trilerp(grid, x, y, z);
            const airD = -cv;
            res = Math.min(res, 5.0*airD/t + 0.15);
            if (airD < -0.6) { res = 0; break; }
            t += Math.max(1.2, airD*0.8);
          }
          res = clamp(res, 0, 1);
          const window = 1 - (function(a,b,x){ const tt=clamp((x-a)/(b-a),0,1); return tt*tt*(3-2*tt); })(v.reach*0.9, v.reach*1.4, d);
          vis[n*6+vi] = res * window;
        }
      }
  // direct injection with att
  const direct = new Float32Array(CAVE_N*3);
  for (let n=0;n<CAVE_N;n++) {
    if (grid[n] > 0.5) continue;
    cellPos(n%DIMS[0], Math.floor(n/DIMS[0])%DIMS[1], Math.floor(n/(DIMS[0]*DIMS[1])), p);
    for (let vi=0;vi<6;vi++) {
      const v = vents[vi];
      const vv = vis[n*6+vi];
      if (vv <= 0) continue;
      let dx=v.p[0]-p[0], dy=v.p[1]-p[1], dz=v.p[2]-p[2];
      const d = Math.sqrt(dx*dx+dy*dy+dz*dz);
      const dd = d/(0.28*v.reach);
      const att = 1/(1+dd*dd);
      const s = v.power*vv*att;
      direct[n*3]   += v.col[0]*s;
      direct[n*3+1] += v.col[1]*s;
      direct[n*3+2] += v.col[2]*s;
    }
  }
  // sky source: air cells y>14 and r<22
  const skySrc = new Float32Array(CAVE_N);
  for (let k=0;k<DIMS[2];k++)
    for (let j=0;j<DIMS[1];j++)
      for (let i=0;i<DIMS[0];i++) {
        const n=idx3(i,j,k);
        if (!air[n]) continue;
        cellPos(i,j,k,p);
        const r = Math.sqrt(p[0]*p[0]+p[2]*p[2]);
        if (p[1]>14 && r<22) skySrc[n]=1;
      }
  // diffusion
  const bounce = new Float32Array(CAVE_N*3);
  const sky = new Float32Array(CAVE_N);
  const tmp = new Float32Array(CAVE_N*3);
  const tmpS = new Float32Array(CAVE_N);
  for (let n=0;n<CAVE_N;n++) {
    bounce[n*3]=direct[n*3]; bounce[n*3+1]=direct[n*3+1]; bounce[n*3+2]=direct[n*3+2];
    sky[n]=skySrc[n];
  }
  const D0=1, D1=DIMS[0], D2=DIMS[0]*DIMS[1], nb = new Int32Array(6);
  for (let it=0; it<60; it++) {
    for (let k=1;k<DIMS[2]-1;k++)
      for (let j=1;j<DIMS[1]-1;j++)
        for (let i=1;i<DIMS[0]-1;i++) {
          const n=idx3(i,j,k);
          if (!air[n]) { tmp[n*3]=0; tmp[n*3+1]=0; tmp[n*3+2]=0; tmpS[n]=0; continue; }
          let sr=0,sg=0,sb=0,ss=0;
          const own0=bounce[n*3], own1=bounce[n*3+1], own2=bounce[n*3+2], ownS=sky[n];
          // 6 neighbours; solid -> own*0.55
          nb[0]=n-D0; nb[1]=n+D0; nb[2]=n-D1; nb[3]=n+D1; nb[4]=n-D2; nb[5]=n+D2;
          for (let c=0;c<6;c++) {
            const ni=nb[c];
            if (air[ni]) { sr+=bounce[ni*3]; sg+=bounce[ni*3+1]; sb+=bounce[ni*3+2]; ss+=sky[ni]; }
            else { sr+=own0*0.55; sg+=own1*0.55; sb+=own2*0.55; ss+=ownS*0.55; }
          }
          const inv=1/6;
          tmp[n*3]   = 0.985*sr*inv + 0.12*direct[n*3];
          tmp[n*3+1] = 0.985*sg*inv + 0.12*direct[n*3+1];
          tmp[n*3+2] = 0.985*sb*inv + 0.12*direct[n*3+2];
          tmpS[n]    = skySrc[n]>0 ? 1.0 : 0.985*ss*inv;
        }
    bounce.set(tmp); sky.set(tmpS);
  }
  // scale bounce ~0.35 of mean direct, tint by soil
  const tintR=1.0, tintG=0.80, tintB=0.60;
  for (let n=0;n<CAVE_N;n++) {
    bounce[n*3]   = bounce[n*3]*0.35*tintR + 0.010;
    bounce[n*3+1] = bounce[n*3+1]*0.35*tintG + 0.0075;
    bounce[n*3+2] = bounce[n*3+2]*0.35*tintB + 0.0055;
  }
  // dilate vis (6ch) and bounce (3ch) and sky (1ch) into solid cells 2 cells
  const nbr=[-1,1,-DIMS[0],DIMS[0],-DIMS[0]*DIMS[1],DIMS[0]*DIMS[1]];
  const dilate = (arr, ch) => {
    for (let it=0; it<2; it++) {
      const src = arr.slice();
      for (let k=1;k<DIMS[2]-1;k++)
        for (let j=1;j<DIMS[1]-1;j++)
          for (let i=1;i<DIMS[0]-1;i++) {
            const n=idx3(i,j,k);
            if (air[n]) continue;
            let c=0; const acc=new Float32Array(ch);
            for (let q=0;q<6;q++) {
              const ni=n+nbr[q];
              if (ni<0||ni>=CAVE_N) continue;
              if (air[ni]) { for(let e=0;e<ch;e++) acc[e]+=src[ni*ch+e]; c++; }
            }
            if (c>0) for(let e=0;e<ch;e++) arr[n*ch+e]=acc[e]/c;
          }
    }
  };
  dilate(vis,6); dilate(bounce,3); dilate(sky,1);
  for (let n = 0; n < CAVE_N * 3; n++) bounce[n] *= 0.62; // deeper corners
  // build 3D textures
  const vis8 = new Uint8Array(CAVE_N*4);
  const vis28 = new Uint8Array(CAVE_N*4);
  const amb16 = new Uint16Array(CAVE_N*4);
  const hf = THREE.DataUtils.toHalfFloat;
  for (let n=0;n<CAVE_N;n++) {
    vis8[n*4]  = clamp(Math.round(vis[n*6]*255),0,255);
    vis8[n*4+1]= clamp(Math.round(vis[n*6+1]*255),0,255);
    vis8[n*4+2]= clamp(Math.round(vis[n*6+2]*255),0,255);
    vis8[n*4+3]= clamp(Math.round(vis[n*6+3]*255),0,255);
    vis28[n*4] = clamp(Math.round(vis[n*6+4]*255),0,255);
    vis28[n*4+1]=clamp(Math.round(vis[n*6+5]*255),0,255);
    vis28[n*4+2]=0; vis28[n*4+3]=255;
    amb16[n*4] = hf(bounce[n*3]); amb16[n*4+1]=hf(bounce[n*3+1]); amb16[n*4+2]=hf(bounce[n*3+2]);
    amb16[n*4+3]=hf(clamp(sky[n],0,1));
  }
  const mk3 = (data,type,format) => {
    const t = new THREE.Data3DTexture(data, DIMS[0],DIMS[1],DIMS[2]);
    t.format=format; t.type=type;
    t.minFilter=THREE.LinearFilter; t.magFilter=THREE.LinearFilter;
    t.wrapS=t.wrapT=t.wrapR=THREE.ClampToEdgeWrapping;
    t.unpackAlignment=1; t.generateMipmaps=false; t.needsUpdate=true;
    return t;
  };
  U.uCaveVis.value = mk3(vis8, THREE.UnsignedByteType, THREE.RGBAFormat);
  U.uCaveVis2.value = mk3(vis28, THREE.UnsignedByteType, THREE.RGBAFormat);
  U.uCaveAmb.value = mk3(amb16, THREE.HalfFloatType, THREE.RGBAFormat);
  U.uCaveMin.value.set(CAVE_BOX.min[0],CAVE_BOX.min[1],CAVE_BOX.min[2]);
  U.uCaveSize.value.set(DIMS[0]*CELL,DIMS[1]*CELL,DIMS[2]*CELL);
  U.uCaveInv.value.set(1/(DIMS[0]*CELL),1/(DIMS[1]*CELL),1/(DIMS[2]*CELL));
  for (let i=0;i<6;i++) {
    const v=VENTS[i];
    U.uVentPos.value[i].set(v.pos[0],v.pos[1],v.pos[2]);
    U.uVentCol.value[i].set(v.col[0]*v.power, v.col[1]*v.power, v.col[2]*v.power, v.reach);
  }
  if (typeof console!=='undefined') console.log('[light] cave bake', DIMS.join('x'), 'cells', CAVE_N, 'ms', ((typeof performance!=='undefined'?performance.now():0)-t0).toFixed(0));
}

// ---------------- update ----------------
export function updateLight(F, camera) {
  U.uTime.value = F.t;
  U.uCamPos.value.set(F.eye[0],F.eye[1],F.eye[2]);
  U.uCamFwd.value.set(F.fwd[0],F.fwd[1],F.fwd[2]);
  U.uSunOn.value = F.eye[1] < -90 ? 0 : 1;
  const r = Math.sqrt(F.eye[0]*F.eye[0]+F.eye[2]*F.eye[2]);
  U.uCaveOn.value = r < 80 || F.eye[1] < -6 ? 1 : 0;
  U.uFill.value = 0.075 * F.indoor;
}

// ---------------- init ----------------
export function initLight(renderer) {
  U.uEnv.value = makeEnv(renderer);
  initShadows();
}

// ---------------- sky ----------------
let skyMat = null, skyMesh = null;
export function createSky() {
  const geo = new THREE.SphereGeometry(3000, 32, 16);
  skyMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uEnv: U.uEnv, uSunOn: U.uSunOn },
    vertexShader: `
      out vec3 vDir;
      void main(){
        vDir = position;
        vec4 mv = vec4(mat3(viewMatrix)*position, 1.0);
        gl_Position = projectionMatrix*mv;
        gl_Position.z = gl_Position.w*0.99999;
      }
    `,
    fragmentShader: `
      precision highp float;
      #define sat(x) clamp(x,0.0,1.0)
      in vec3 vDir; out vec4 fragColor;
      uniform sampler2D uEnv; uniform float uSunOn;
      ${ENV_GLSL}
      void main(){
        if(uSunOn<0.5){ fragColor=vec4(0.0); return; }
        vec3 d = normalize(vDir);
        vec3 c = envLod(d, 1.0);
        c = max(c, vec3(0.0));
        if(any(isnan(c))) c=vec3(0.0);
        fragColor = vec4(min(c, vec3(200.0)), 1.0);
      }
    `,
    side: THREE.BackSide, depthWrite: false, depthTest: true
  });
  skyMesh = new THREE.Mesh(geo, skyMat);
  skyMesh.renderOrder = -10;
  skyMesh.frustumCulled = false;
  skyMesh.matrixAutoUpdate = false;
  return skyMesh;
}

export const shadowUniforms = U;
