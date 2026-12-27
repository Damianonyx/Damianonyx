import * as THREE from 'three';
import * as core from './core.js';
import * as layout from './layout.js';
import * as light from './light.js';

const { rng, clamp, sat, lerp, smoothstep, mix } = core;
const G = 9810, DT = 1 / 120;
const TAU = Math.PI * 2;

/* ---------------------------------------------------------------- utils */
function hash1(n) { return core.hash1(n); }
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _n = new THREE.Vector3();
const _c = new THREE.Color();

function basis(fx, fy, fz, ux, uy, uz, out) { // out[0]=right out[1]=up (3 each)
  let rx = uy * fz - uz * fy, ry = uz * fx - ux * fz, rz = ux * fy - uy * fx;
  let l = Math.hypot(rx, ry, rz); if (l < 1e-6) { rx = 1; ry = 0; rz = 0; l = 1; }
  rx /= l; ry /= l; rz /= l;
  const u2x = fz * ry - fy * rz, u2y = fx * rz - fz * rx, u2z = fy * rx - fx * ry;
  out[0] = rx; out[1] = ry; out[2] = rz; out[3] = u2x; out[4] = u2y; out[5] = u2z;
}

// closed-form drift: slow sedimentation + curl-like wobble (deterministic, random access)
function drift(px, py, pz, i, t, amp, out) {
  const s = i * 0.7137;
  out[0] = px + amp * (Math.sin(t * 0.31 + s * 2.1 + py * 0.17) + 0.5 * Math.sin(t * 0.83 + s * 5.3));
  out[1] = py + amp * 0.7 * Math.sin(t * 0.27 + s * 3.7 + px * 0.13);
  out[2] = pz + amp * (Math.sin(t * 0.37 + s * 1.3 + px * 0.11) + 0.5 * Math.cos(t * 0.71 + s * 4.1));
}

/* ---------------------------------------------------------------- shaders */
const MOTE_VERT = /* glsl */`
attribute vec3 aOrigin;
attribute vec4 aInfo;   // size(mm), seed, shade, type(0 dust 1 pollen 2 seed)
attribute vec3 aAxis;
uniform float uTime, uIndoor, uMode;
uniform vec3 uEye, uDrift, uBox, uCamRight, uCamUp;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vN; varying vec2 vUvv;
varying vec4 vInfo; varying float vCamDist; varying float vCoc; varying float vType;
void main(){
  vUv = position.xy * 2.0;
  float t = uTime;
  vec3 o = aOrigin + uDrift * aInfo.y;
  // curl-like wobble
  float s = aInfo.y * 0.7137;
  o.x += 0.9 * (sin(t*0.31 + s*2.1 + o.y*0.17) + 0.5*sin(t*0.83 + s*5.3));
  o.y += 0.6 * sin(t*0.27 + s*3.7 + o.x*0.13);
  o.z += 0.9 * (sin(t*0.37 + s*1.3 + o.x*0.11) + 0.5*cos(t*0.71 + s*4.1));
  if (uMode < 0.5) {                       // indoor: settle slowly
    o.y -= 0.9 * t;
  } else {                                 // pollen rises, seeds rise more
    o.y += (aInfo.w > 1.5 ? 1.6 : 0.9) * t;
    o.x += 0.6 * sin(t*0.19 + s*7.1);
  }
  vec3 rel = o - uEye;
  vec3 cell = mod(rel, uBox) - 0.5 * uBox;
  float fade = 1.0 - smoothstep(0.40, 0.5, max(abs(cell.x)/uBox.x, max(abs(cell.y)/uBox.y, abs(cell.z)/uBox.z)));
  vec3 wp = uEye + cell;
  vec3 toCam = uEye - wp;
  float d = length(toCam);
  vec3 V = toCam / max(d, 1e-4);
  float coc = abs(1.0/max(d,0.6) - 1.0/uFocus) * uApK * aInfo.x * 40.0;
  coc = clamp(coc, 0.0, 14.0);
  float grow = 1.0 + coc * 3.0;
  float size = aInfo.x * grow * fade;
  // orientation: camera facing quad, optional tumble for seeds
  vec3 ax = aAxis;
  float ang = (aInfo.w > 1.5 ? 6.2831 * fract(s*0.37 + t*0.21) : 0.0);
  float ca = cos(ang), sa = sin(ang);
  vec3 r = normalize(uCamRight + ax * 0.001) * ca + normalize(cross(ax, uCamRight) + vec3(1e-4,0,0)) * sa;
  vec3 up = cross(V, r);
  r = normalize(cross(up, V));
  vWorld = wp + (r * position.x + up * position.y) * size;
  vN = V; vInfo = aInfo; vType = aInfo.w; vCamDist = d; vCoc = coc; vUvv = vec2(0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const MOTE_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vN; varying vec2 vUvv;
varying vec4 vInfo; varying float vCamDist; varying float vCoc; varying float vType;
uniform float uTime, uIndoor, uMode, uFocus;
uniform vec3 uSunDir, uSunCol, uSunOn, uCaveMin, uCaveSize, uEye;
uniform sampler3D uCaveAmb, uCaveVis, uCaveVis2;
uniform float uCaveOn;
uniform vec3 uVentPos[6]; uniform vec3 uVentCol[6];
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float h13(vec3 p3){ p3 = fract(p3*0.1031); p3 += dot(p3, p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
vec3 caveLight(vec3 p){
  vec3 u = (p - uCaveMin) / uCaveSize;
  vec3 a = textureLod(uCaveAmb, u, 0.0).rgb;
  vec4 v1 = textureLod(uCaveVis, u, 0.0);
  vec2 v2 = textureLod(uCaveVis2, u, 0.0).rg;
  a += v1.rgb * (v1.a * 2.4 + v1.r + v1.g + v1.b);
  a += vec3(1.0,0.78,0.48) * v2.r * 2.0 + vec3(1.0,0.70,0.38) * v2.g * 2.0;
  return a;
}
void main(){
  vec2 q = vUv;
  float r2 = dot(q,q);
  if (r2 > 1.0) discard;
  float soft = 1.0 - r2; soft *= soft;
  float rim = smoothstep(0.45, 0.95, r2) * (1.0 - smoothstep(0.95, 1.0, r2));
  vec3 V = normalize(uEye - vWorld);
  float seed = vInfo.y;
  vec3 col; float alpha;
  if (vType > 1.5) {                       // seed parachute: bright tuft with radial spokes
    float ang = atan(q.y, q.x);
    float sp = 0.6 + 0.4 * sin(ang * 14.0 + seed * 31.0);
    col = mix(vec3(0.55,0.46,0.30), vec3(1.35,1.28,1.05), soft * sp);
    alpha = soft * 0.55 + rim * 0.35;
  } else if (vType > 0.5) {                // pollen / spore: golden, glowing in backlight
    col = vec3(1.25, 0.86, 0.34);
    alpha = soft * 0.85 + rim * 0.25;
  } else {                                 // dust: cave lit or sun lit
    float sh = vInfo.z;
    if (uIndoor > 0.5) {
      col = caveLight(vWorld) * (0.55 + 0.9 * sh);
    } else {
      col = uSunCol * (0.35 + 0.85 * sh) * 0.5;
    }
    alpha = soft * 0.55 + rim * 0.30;
  }
  // forward scattering: bright when looking towards the light
  float fwd = 0.0;
  if (uIndoor < 0.5) {
    vec3 Ld = normalize(uSunDir);
    float mu = dot(V, Ld);
    fwd = 0.55 + 1.9 * pow(sat(0.5 + 0.5 * mu), 3.0) * uSunOn;
  } else {
    // backlight from vents: brighter when the mote sits between eye and a vent
    vec3 u = (vWorld - uCaveMin) / uCaveSize;
    vec4 v1 = textureLod(uCaveVis, u, 0.0);
    fwd = 0.8 + 1.6 * clamp(v1.a + v1.r + v1.g + v1.b, 0.0, 1.0);
  }
  col *= fwd;
  // circle of confusion: keep energy roughly constant
  float e = 1.0 / (1.0 + vCoc * 0.30);
  col *= e * mix(1.0, 0.85, sat(vCoc * 0.12));
  alpha *= mix(1.0, 0.5, sat(vCoc * 0.12));
  gl_FragColor = vec4(col, alpha);
}`;

const CRUMB_VERT = /* glsl */`
attribute vec3 aSeed;   // per-instance random axis
varying vec3 vWorld; varying vec3 vN; varying vec2 vUvv;
void main(){
  vUvv = uv;
  vec3 P = position;
  // small deformation so crumbs are not perfect spheres
  P += aSeed * 0.18 * (sin(P.x*21.0+aSeed.y*7.0) * sin(P.y*17.0+aSeed.z*5.0));
  vec4 wp4 = modelMatrix * instanceMatrix * vec4(P, 1.0);
  vWorld = wp4.xyz;
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp4;
}`;

const CRUMB_FRAG = /* glsl */`
precision highp float;
varying vec3 vWorld; varying vec3 vN; varying vec2 vUvv;
uniform vec3 uSunDir, uSunCol, uSunOn;
uniform vec3 uAlbedo; uniform float uRough;
uniform float uIndoor; uniform vec3 uCaveMin, uCaveSize;
uniform sampler3D uCaveAmb, uCaveVis, uCaveVis2; uniform float uCaveOn;
float h13(vec3 p3){ p3 = fract(p3*0.1031); p3 += dot(p3, p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndl = dot(N, uSunDir);
  float sh = 1.0;
  // cheap self shadow: nothing to sample per crumb; use hemisphere occlusion
  float ao = 0.65 + 0.35 * N.y;
  vec3 col = uAlbedo * (uSunCol * max(ndl, 0.0) * uSunOn * ao * 0.5);
  if (uIndoor > 0.5) {
    vec3 u = (vWorld - uCaveMin) / uCaveSize;
    vec3 a = textureLod(uCaveAmb, u, 0.0).rgb;
    vec4 v1 = textureLod(uCaveVis, u, 0.0);
    a += v1.rgb * (v1.a * 2.4 + v1.r + v1.g + v1.b);
    col = uAlbedo * a * ao;
  }
  // specular glint
  vec3 H = normalize(uSunDir + V);
  col += uSunCol * pow(max(dot(N,H),0.0), mix(90.0, 8.0, uRough)) * 0.05 * (1.0-uRough);
  gl_FragColor = vec4(col, 1.0);
}`;

const SPRITE_VERT = /* glsl */`
attribute vec3 aOrigin; attribute vec4 aInfo; // size, seed, birth, life
uniform float uTime; uniform vec3 uEye, uCamRight, uCamUp;
varying vec2 vUv; varying float vAge; varying float vSeed; varying float vCamDist;
void main(){
  vUv = position.xy * 2.0;
  float t = uTime - aInfo.z;
  float age = t / max(aInfo.w, 1e-3);
  vAge = age; vSeed = aInfo.y;
  vec3 wp = aOrigin;
  wp.y += 3.0 * sat(age) + 0.4 * sin(uTime*1.7 + aInfo.y*9.0);
  wp.x += 1.2 * sin(uTime*0.9 + aInfo.y*13.0) * sat(age);
  wp.z += 1.2 * cos(uTime*0.8 + aInfo.y*7.0) * sat(age);
  vec3 toCam = uEye - wp; float d = length(toCam);
  vec3 V = toCam / max(d, 1e-4);
  vec3 r = normalize(uCamRight - V * dot(uCamRight, V));
  vec3 up = cross(V, r);
  float size = aInfo.x * (0.6 + 1.6 * sat(age));
  vec3 w = wp + (r * position.x + up * position.y) * size;
  vCamDist = d;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const SPRITE_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; varying float vAge; varying float vSeed; varying float vCamDist;
uniform vec3 uCol; uniform float uIntensity;
void main(){
  if (vAge < 0.0 || vAge > 1.0) discard;
  float r2 = dot(vUv, vUv); if (r2 > 1.0) discard;
  float soft = 1.0 - r2; soft *= soft;
  float fade = sin(3.14159 * vAge);
  gl_FragColor = vec4(uCol * uIntensity * fade, soft * 0.22 * fade);
}`;

const GNAT_VERT = /* glsl */`
attribute vec3 aOrigin; attribute vec4 aInfo; // size, seed, kind(0 body 1 wing), phase
uniform float uTime; uniform vec3 uEye, uCamRight, uCamUp;
varying vec2 vUv; varying float vKind; varying float vSeed;
void main(){
  vUv = position.xy * 2.0; vKind = aInfo.z; vSeed = aInfo.y;
  float t = uTime;
  float s = aInfo.y;
  vec3 wp = aOrigin;
  // erratic loop: sum of incommensurate sines
  wp.x += 60.0*(sin(t*0.53+s*11.0)+0.4*sin(t*1.31+s*5.0));
  wp.y += 25.0*(sin(t*0.71+s*7.0)+0.3*sin(t*1.9+s*3.0));
  wp.z += 60.0*(cos(t*0.47+s*13.0)+0.4*sin(t*1.13+s*9.0));
  // one fly passes close at t=33.6
  float pass = exp(-pow((t-33.6)/1.6, 2.0));
  if (aInfo.w > 0.5) {
    wp = mix(wp, uEye + vec3(sin(t*3.1)*18.0, 6.0+3.0*sin(t*2.3), -35.0 + 10.0*cos(t*1.7)), pass);
  }
  vec3 toCam = uEye - wp; float d = length(toCam);
  vec3 V = toCam / max(d, 1e-4);
  vec3 r = normalize(uCamRight - V * dot(uCamRight, V));
  vec3 up = cross(V, r);
  float wing = aInfo.z > 0.5 ? (0.6 + 0.4*sin(t*90.0 + s*40.0)) : 1.0;
  float size = aInfo.x * (aInfo.z > 0.5 ? 1.6 : 1.0);
  vec3 w = wp + (r*position.x + up*position.y) * size * wing;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const GNAT_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; varying float vKind; varying float vSeed;
uniform float uTime;
void main(){
  float r2 = dot(vUv, vUv); if (r2 > 1.0) discard;
  if (vKind > 0.5) {
    // blurred bright wing
    float a = (1.0-r2) * 0.35 * (0.6 + 0.4*sin(uTime*90.0 + vSeed*40.0));
    gl_FragColor = vec4(vec3(0.9, 0.95, 1.0) * a, a);
  } else {
    float soft = 1.0 - r2;
    gl_FragColor = vec4(vec3(0.05, 0.04, 0.03) * (0.4+0.6*soft), 1.0);
  }
}`;

const LEAF_VERT = /* glsl */`
attribute vec3 aOrigin; attribute vec4 aInfo; // size, seed, birth, life
uniform float uTime; uniform vec3 uCamRight, uCamUp;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vN;
void main(){
  vUv = uv;
  float t = uTime - aInfo.z;
  float age = t / max(aInfo.w, 1e-3);
  float s = aInfo.y;
  // fall with sway, tumble
  vec3 wp = aOrigin;
  wp.y -= 22.0 * t + 0.5 * 300.0 * t * t;
  wp.x += 14.0 * sin(t*1.3 + s*9.0);
  wp.z += 14.0 * cos(t*1.1 + s*7.0);
  float ax = t*2.1 + s*6.0, ay = t*1.7 + s*3.0, az = t*1.3 + s*5.0;
  float cx=cos(ax), sx=sin(ax), cy=cos(ay), sy=sin(ay), cz=cos(az), sz=sin(az);
  vec3 p = position * aInfo.x;
  p = vec3(p.x*cz - p.y*sz, p.x*sz + p.y*cz, p.z);
  p = vec3(p.x*cy + p.z*sy, p.y, -p.x*sy + p.z*cy);
  p = vec3(p.x, p.y*cx - p.z*sx, p.y*sx + p.z*cx);
  vWorld = wp + p;
  vN = normalize(vec3(sx*0.4, cx*0.7, sz*0.4));
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const LEAF_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vN;
uniform vec3 uSunDir, uSunCol, uSunOn;
uniform sampler2D uMap;
void main(){
  vec4 t = texture2D(uMap, vUv);
  if (t.a < 0.4) discard;
  vec3 N = normalize(vN);
  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 col = t.rgb * (uSunCol * ndl * uSunOn * 0.35 + vec3(0.10,0.09,0.06));
  // backlight through thin leaf
  col += vec3(0.9,0.5,0.2) * pow(max(dot(N, uSunDir),0.0), 2.0) * 0.25;
  gl_FragColor = vec4(col, 1.0);
}`;

/* ---------------------------------------------------------------- build helpers */
function quadGeom() {
  const g = new THREE.InstancedBufferGeometry();
  const pos = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

function icoGeom(detail) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  return g;
}

function makeMoteMat(mode) {
  const m = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG,
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: light.U.uTime, uIndoor: { value: 0 }, uMode: { value: mode },
      uEye: { value: new THREE.Vector3() },
      uDrift: { value: new THREE.Vector3(0, 0, 0) },
      uBox: { value: new THREE.Vector3(60, 60, 60) },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uFocus: light.U.uFocus, uApK: light.U.uApK,
      uSunDir: light.U.uSunDir, uSunCol: light.U.uSunCol, uSunOn: light.U.uSunOn,
      uCaveMin: light.U.uCaveMin, uCaveSize: light.U.uCaveSize,
      uCaveAmb: light.U.uCaveAmb, uCaveVis: light.U.uCaveVis, uCaveVis2: light.U.uCaveVis2,
      uCaveOn: light.U.uCaveOn,
      uVentPos: light.U.uVentPos, uVentCol: light.U.uVentCol,
    },
  });
  return m;
}

function makeSpriteMat(col, intensity, additive) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SPRITE_VERT, fragmentShader: SPRITE_FRAG,
    transparent: true, depthWrite: false, depthTest: true,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: light.U.uTime,
      uEye: { value: new THREE.Vector3() },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCol: { value: new THREE.Vector3(col[0], col[1], col[2]) },
      uIntensity: { value: intensity },
    },
  });
}

function fillAttr(g, name, arr, itemSize) {
  g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(arr), itemSize));
}

/* ---------------------------------------------------------------- dust / pollen */
function buildMotes(ctx, indoor) {
  const N = indoor ? 1400 : 1440;
  const g = quadGeom();
  const org = new Float32Array(N * 3), info = new Float32Array(N * 4), axis = new Float32Array(N * 3);
  const r = rng(indoor ? 1001 : 2002);
  const box = indoor ? 60 : 160;
  for (let i = 0; i < N; i++) {
    const seed = r();
    if (indoor) {
      // dust: uniform in cube; sizes 0.02-0.10
      org[i * 3] = (r() - 0.5) * box; org[i * 3 + 1] = (r() - 0.5) * box; org[i * 3 + 2] = (r() - 0.5) * box;
      info[i * 4] = 0.02 + 0.08 * r(); info[i * 4 + 1] = seed; info[i * 4 + 2] = r(); info[i * 4 + 3] = 0;
    } else {
      const t = i / N;
      if (t < 0.97) { // pollen/spores 0.05-0.35
        org[i * 3] = (r() - 0.5) * box; org[i * 3 + 1] = r() * 90; org[i * 3 + 2] = (r() - 0.5) * box;
        info[i * 4] = 0.05 + 0.30 * r(); info[i * 4 + 1] = seed; info[i * 4 + 2] = r(); info[i * 4 + 3] = 1;
      } else { // 40 seed parachutes 4-7 mm far
        const a = r() * TAU, rad = 4 + 3 * r();
        org[i * 3] = Math.cos(a) * rad; org[i * 3 + 1] = 4 + 26 * r(); org[i * 3 + 2] = Math.sin(a) * rad - 6;
        info[i * 4] = 0.9 + 1.6 * r(); info[i * 4 + 1] = seed; info[i * 4 + 2] = r(); info[i * 4 + 3] = 2;
      }
    }
    const th = r() * TAU, ph = Math.acos(2 * r() - 1);
    axis[i * 3] = Math.sin(ph) * Math.cos(th); axis[i * 3 + 1] = Math.cos(ph); axis[i * 3 + 2] = Math.sin(ph) * Math.sin(th);
  }
  fillAttr(g, 'aOrigin', org, 3); fillAttr(g, 'aInfo', info, 4); fillAttr(g, 'aAxis', axis, 3);
  g.instanceCount = N;
  const mesh = new THREE.Mesh(g, makeMoteMat(indoor ? 0 : 1));
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return { mesh, N, box, indoor };
}

/* ---------------------------------------------------------------- ballistic crumbs */
// Precompute trajectory samples at 120 Hz. Each grain: pos(3), rot quaternion implicit
// via spin axis+angle stored per frame? keep simple: store pos + axis-angle (3+4=7 floats).
function simulateGrain(x0, y0, z0, vx, vy, vz, radius, rest, opts) {
  const out = [];
  let x = x0, y = y0, z = z0, vx_ = vx, vy_ = vy, vz_ = vz;
  let ax = 0, ay = 1, az = 0, ang = 0;
  const dragK = opts.dragK;            // 1/s
  const vterm = opts.vterm;
  let asleep = false, sleepT = 0;
  const proj = layout.project;
  const n = [0, 0, 0];
  const steps = Math.ceil(opts.life / DT);
  for (let s = 0; s < steps; s++) {
    const t = s * DT;
    out.push(x, y, z, ax, ay, az, ang);
    if (asleep) continue;
    // forces: gravity + linear drag (terminal velocity)
    const sp = Math.hypot(vx_, vy_, vz_);
    const drag = Math.min(1, (sp / vterm) * dragK * DT);
    vx_ -= vx_ * drag; vy_ -= vy_ * drag; vz_ -= vz_ * drag;
    vy_ -= G * DT * (1 - Math.min(0.95, sp / vterm));
    x += vx_ * DT; y += vy_ * DT; z += vz_ * DT;
    // spin from horizontal velocity
    const hs = Math.hypot(vx_, vz_);
    if (hs > 1e-4) { ax = vz_ / hs; az = -vx_ / hs; ay = 0.15; }
    ang += hs * DT / Math.max(radius, 0.05) * 0.4;
    // ground
    proj([x, y, z], _p, n, 2);
    const gy = _p[1];
    if (y - radius < gy) {
      y = gy + radius;
      // normal
      const nl = Math.hypot(n[0], n[1], n[2]) || 1;
      const nx = n[0] / nl, ny = n[1] / nl, nz = n[2] / nl;
      const vn = vx_ * nx + vy_ * ny + vz_ * nz;
      if (vn < 0) {
        // reflect with restitution, tangential friction
        vx_ -= (1 + rest) * vn * nx; vy_ -= (1 + rest) * vn * ny; vz_ -= (1 + rest) * vn * nz;
        const mu = 0.55;
        const vtx = vx_ - (vx_ * nx + vy_ * ny + vz_ * nz) * nx;
        const vty = vy_ - (vx_ * nx + vy_ * ny + vz_ * nz) * ny;
        const vtz = vz_ - (vx_ * nx + vy_ * ny + vz_ * nz) * nz;
        const vtl = Math.hypot(vtx, vty, vtz);
        if (vtl > 1e-5) {
          const f = Math.min(1, mu * Math.abs(vn) / vtl);
          vx_ -= vtx * f; vy_ -= vty * f; vz_ -= vtz * f;
        }
        // rolling: keep some tangential
        if (Math.abs(vn) < 18 && hs < 12) {
          sleepT += DT;
          if (sleepT > 0.35) { asleep = true; vx_ = vy_ = vz_ = 0; }
        } else sleepT = 0;
      } else sleepT = 0;
    }
    // safety: never below ground
    if (y < gy + radius * 0.5) y = gy + radius * 0.5;
  }
  return new Float32Array(out);
}

function buildCrumbs(ctx, kind) {
  // kind: 'dig' | 'deposit' | 'bread' | 'trickle'
  const R = rng({ dig: 3003, deposit: 4004, bread: 5005, trickle: 6006 }[kind]);
  const specs = [];
  const add = (x, y, z, vx, vy, vz, r, birth, life, col) => specs.push({ x, y, z, vx, vy, vz, r, birth, life, col });
  if (kind === 'dig') {
    // dig face around (74.5,-62,-34), bursts at bites and CLUMP_FREE
    const bursts = [10.75, 11.35, 11.95];
    for (let b = 0; b < bursts.length; b++) {
      const n = b === 2 ? 30 : 30;
      for (let i = 0; i < n; i++) {
        const a = R() * TAU, el = (R() - 0.3) * 1.2;
        const sp = 60 + 160 * R();
        add(74.5 + (R() - 0.5) * 6, -60 + R() * 4, -34 + (R() - 0.5) * 6,
          Math.cos(a) * Math.cos(el) * sp, Math.sin(el) * sp + 40, Math.sin(a) * Math.cos(el) * sp,
          0.12 + 0.38 * R(), bursts[b] + R() * 0.25, 2.2 + 2.5 * R());
      }
    }
  } else if (kind === 'deposit') {
    for (let i = 0; i < 40; i++) {
      const a = R() * TAU;
      add(-4.5 + Math.cos(a) * 3, 17 + R() * 2, -11 + Math.sin(a) * 3,
        Math.cos(a) * (30 + 60 * R()), 20 + 60 * R(), Math.sin(a) * (30 + 60 * R()),
        0.12 + 0.38 * R(), 18.85 + R() * 0.5, 3.0 + 2.0 * R());
    }
  } else if (kind === 'bread') {
    for (let i = 0; i < 60; i++) {
      const a = R() * TAU;
      add(63.2 + Math.cos(a) * 4, 4 + R() * 3, -146.2 + Math.sin(a) * 4,
        Math.cos(a) * (20 + 50 * R()), 30 + 70 * R(), Math.sin(a) * (20 + 50 * R()),
        0.15 + 0.45 * R(), 37.7 + R() * 1.6, 2.5 + 2.5 * R());
    }
  } else { // trickle: 14 spots x 10 grains near route, ceiling drips
    const times = [1.6, 6.9, 8.2, 14.2, 16.4, 52.0, 53.6];
    const spots = [[170, -76, 66], [150, -72, 56], [120, -66, 40], [95, -64, 20], [80, -58, -2],
    [60, -52, 10], [40, -40, 10], [20, -26, 8], [8, -10, 6], [2, 8, 2],
    [-4, 20, -2], [16, -16, 10], [30, -30, 14], [10, -44, 36]];
    for (let s = 0; s < 14; s++) {
      const tt = times[s % times.length] + 0.15 * s;
      const sp = spots[s];
      for (let i = 0; i < 10; i++) {
        add(sp[0] + (R() - 0.5) * 5, sp[1] + R() * 2, sp[2] + (R() - 0.5) * 5,
          (R() - 0.5) * 20, -10 - 30 * R(), (R() - 0.5) * 20,
          0.10 + 0.25 * R(), tt + i * 0.06 + R() * 0.1, 3.0 + 1.5 * R());
      }
    }
  }
  const N = specs.length;
  const maxLife = 5.5;
  const frames = Math.ceil(maxLife / DT) + 1;
  const traj = new Float32Array(N * frames * 7);
  const meta = new Float32Array(N * 4); // birth, life, radius, colKind
  for (let i = 0; i < N; i++) {
    const sp = specs[i];
    const isBread = kind === 'bread';
    const o = simulateGrain(sp.x, sp.y, sp.z, sp.vx, sp.vy, sp.vz, sp.r, 0.25, {
      dragK: 6.0, vterm: 150 + 250 * R(), life: maxLife,
    });
    traj.set(o, i * frames * 7);
    meta[i * 4] = sp.birth; meta[i * 4 + 1] = sp.life; meta[i * 4 + 2] = sp.r; meta[i * 4 + 3] = isBread ? 1 : 0;
  }
  const geo = icoGeom(0);
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: CRUMB_VERT, fragmentShader: CRUMB_FRAG,
    uniforms: {
      uSunDir: light.U.uSunDir, uSunCol: light.U.uSunCol, uSunOn: light.U.uSunOn,
      uAlbedo: { value: new THREE.Vector3(0.16, 0.12, 0.08) },
      uRough: { value: 0.85 },
      uIndoor: { value: 0 },
      uCaveMin: light.U.uCaveMin, uCaveSize: light.U.uCaveSize,
      uCaveAmb: light.U.uCaveAmb, uCaveVis: light.U.uCaveVis, uCaveVis2: light.U.uCaveVis2,
      uCaveOn: light.U.uCaveOn,
    },
  });
  if (kind === 'bread') mat.uniforms.uAlbedo.value.set(0.62, 0.52, 0.36);
  if (kind === 'trickle') mat.uniforms.uAlbedo.value.set(0.10, 0.08, 0.06);
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  const axis = new Float32Array(N * 3);
  for (let i = 0; i < N * 3; i++) axis[i] = (R() - 0.5) * 2;
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(axis, 3));
  return { mesh, N, frames, traj, meta, maxLife, mat, kind };
}

/* ---------------------------------------------------------------- pheromone trail */
// Build a seeded trail polyline on the ground passing near the outdoor route.
function buildTrail() {
  const r = rng(7007);
  const pts = [];
  // outdoor waypoints (x,z) from the journey, with slight wander
  const route = [
    [-22, -46], [-44, -70], [-52, -85], [-59, -104], [-54, -130], [-36, -154], [-10, -172],
    [12, -177], [30, -174], [47, -163], [59.6, -149.4], [50, -136], [41, -116], [31, -90],
    [20, -58], [9, -31], [4, -19], [1, 10], [-4, -30], [-10, -40], [-16, -50], [-24, -60],
    [-34, -68], [-44, -74], [-54, -78], [-64, -80], [-74, -78], [-84, -72], [-92, -62],
  ];
  let acc = 0;
  const out = [];
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i], b = route[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const L = Math.hypot(dx, dz);
    const steps = Math.max(2, Math.round(L / 1.4));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const x = a[0] + dx * t + (r() - 0.5) * 1.6;
      const z = a[1] + dz * t + (r() - 0.5) * 1.6;
      out.push([x, z]);
    }
  }
  return out;
}

function buildPheromone(ctx) {
  const r = rng(8008);
  const line = buildTrail();
  // two strands, wavering
  const drops = [];
  for (let strand = 0; strand < 2; strand++) {
    let s = 0.5 + strand * 0.5;
    while (s < line.length) {
      const i = Math.floor(s);
      const j = Math.min(line.length - 1, i + 1);
      const f = s - i;
      const x = mix(line[i][0], line[j][0], f) + (r() - 0.5) * 1.2 + strand * 1.1;
      const z = mix(line[i][1], line[j][1], f) + (r() - 0.5) * 1.2;
      // project onto walk
      layout.project([x, 50, z], _p, _n, 3);
      drops.push({ x: _p[0], y: _p[1], z: _p[2], s, r: 0.10 + 0.18 * r(), seed: r(), strand });
      s += 1.1 + 0.7 * r();
    }
  }
  // sort by arc position for visibility
  drops.sort((a, b) => a.s - b.s);
  const N = drops.length;
  const geo = new THREE.SphereGeometry(1, 8, 6, 0, TAU, 0, Math.PI * 0.55); // flattened dome
  geo.scale(1, 0.45, 1);
  const mat = light.litMaterial({
    name: 'pheromone',
    uniforms: { uWet: { value: 1 } },
    fragmentDecl: '',
    fragment: `
      s.albedo = vec3(0.55, 0.36, 0.12);
      s.rough = 0.08; s.spec = 0.6; s.clear = 1.0; s.ao = 0.9;
    `,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  // vapour sprites
  const VN = 140;
  const vg = quadGeom();
  const vor = new Float32Array(VN * 3), vinfo = new Float32Array(VN * 4);
  for (let i = 0; i < VN; i++) {
    const d = drops[Math.floor(r() * N)];
    vor[i * 3] = d.x; vor[i * 3 + 1] = d.y + 0.3; vor[i * 3 + 2] = d.z;
    vinfo[i * 4] = 1.2 + 1.3 * r(); vinfo[i * 4 + 1] = r(); vinfo[i * 4 + 2] = r() * 60; vinfo[i * 4 + 3] = 6 + 6 * r();
  }
  fillAttr(vg, 'aOrigin', vor, 3); fillAttr(vg, 'aInfo', vinfo, 4);
  vg.instanceCount = VN;
  const vap = new THREE.Mesh(vg, makeSpriteMat([1.0, 0.62, 0.22], 0.02, true));
  vap.frustumCulled = false; vap.renderOrder = 11;
  return { mesh, vap, drops, N, mat };
}

/* ---------------------------------------------------------------- gnats */
function buildGnats(ctx) {
  const N = 9;
  const g = quadGeom();
  const org = new Float32Array(N * 2 * 3), info = new Float32Array(N * 2 * 4);
  const r = rng(9009);
  for (let i = 0; i < N; i++) {
    const a = r() * TAU, rad = 60 + 190 * r();
    const x = Math.cos(a) * rad, y = 30 + 90 * r(), z = Math.sin(a) * rad - 40;
    for (let k = 0; k < 2; k++) {
      const j = i * 2 + k;
      org[j * 3] = x; org[j * 3 + 1] = y; org[j * 3 + 2] = z;
      info[j * 4] = k === 0 ? 0.35 : 0.5; info[j * 4 + 1] = r(); info[j * 4 + 2] = k; info[j * 4 + 3] = i === 0 ? 1 : 0;
    }
  }
  fillAttr(g, 'aOrigin', org, 3); fillAttr(g, 'aInfo', info, 4);
  g.instanceCount = N * 2;
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: GNAT_VERT, fragmentShader: GNAT_FRAG,
    transparent: true, depthWrite: false, depthTest: true,
    uniforms: { uTime: light.U.uTime, uEye: { value: new THREE.Vector3() }, uCamRight: { value: new THREE.Vector3(1, 0, 0) }, uCamUp: { value: new THREE.Vector3(0, 1, 0) } },
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 12;
  return { mesh, N };
}

/* ---------------------------------------------------------------- leaves */
function buildLeaves(ctx) {
  // simple leaf alpha texture generated on canvas
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
  const cx = cv.getContext('2d');
  cx.clearRect(0, 0, 64, 64);
  cx.fillStyle = '#8a5a2a';
  cx.beginPath();
  cx.moveTo(32, 4); cx.bezierCurveTo(56, 20, 56, 44, 32, 60); cx.bezierCurveTo(8, 44, 8, 20, 32, 4);
  cx.fill();
  cx.strokeStyle = '#6a421c'; cx.lineWidth = 1.5;
  cx.beginPath(); cx.moveTo(32, 6); cx.lineTo(32, 58); cx.stroke();
  for (let i = 0; i < 5; i++) {
    cx.beginPath(); cx.moveTo(32, 12 + i * 9); cx.lineTo(32 + (i % 2 ? 14 : -14), 8 + i * 9); cx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const N = 2;
  const g = new THREE.InstancedBufferGeometry();
  const pos = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const org = new Float32Array(N * 3), info = new Float32Array(N * 4);
  org[0] = -30; org[1] = 70; org[2] = -120; info[0] = 25; info[1] = 0.31; info[2] = 22.0; info[3] = 5.0;
  org[3] = 40; org[4] = 80; org[5] = -140; info[4] = 25; info[5] = 0.77; info[6] = 45.0; info[7] = 4.0;
  fillAttr(g, 'aOrigin', org, 3); fillAttr(g, 'aInfo', info, 4);
  g.instanceCount = N;
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: LEAF_VERT, fragmentShader: LEAF_FRAG,
    transparent: false, side: THREE.DoubleSide,
    uniforms: {
      uTime: light.U.uTime,
      uCamRight: { value: new THREE.Vector3(1, 0, 0) }, uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uSunDir: light.U.uSunDir, uSunCol: light.U.uSunCol, uSunOn: light.U.uSunOn,
      uMap: { value: tex },
    },
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  return { mesh, N };
}

/* ---------------------------------------------------------------- puffs */
function buildPuffs(ctx) {
  const spots = [
    { p: [74.5, -59, -34], t: 11.95, n: 12, s: 2.5 },
    { p: [-4.5, 18, -11], t: 18.85, n: 12, s: 3.0 },
  ];
  const N = 24;
  const g = quadGeom();
  const org = new Float32Array(N * 3), info = new Float32Array(N * 4);
  const r = rng(1111);
  for (let i = 0; i < N; i++) {
    const sp = spots[i < 12 ? 0 : 1];
    const a = r() * TAU, rr = r() * 3;
    org[i * 3] = sp.p[0] + Math.cos(a) * rr; org[i * 3 + 1] = sp.p[1] + r() * 2; org[i * 3 + 2] = sp.p[2] + Math.sin(a) * rr;
    info[i * 4] = sp.s * (0.7 + 0.6 * r()); info[i * 4 + 1] = r(); info[i * 4 + 2] = sp.t + r() * 0.3; info[i * 4 + 3] = 1.2 + 0.8 * r();
  }
  fillAttr(g, 'aOrigin', org, 3); fillAttr(g, 'aInfo', info, 4);
  g.instanceCount = N;
  const mesh = new THREE.Mesh(g, makeSpriteMat([0.45, 0.36, 0.24], 0.35, false));
  mesh.frustumCulled = false; mesh.renderOrder = 13;
  return { mesh, N };
}

/* ---------------------------------------------------------------- module */
export function create(ctx) {
  const group = new THREE.Group();
  group.name = 'fx';
  const T = ctx.T, L = ctx.light;

  const motesIn = buildMotes(ctx, true);
  const motesOut = buildMotes(ctx, false);
  const crumbsDig = buildCrumbs(ctx, 'dig');
  const crumbsDep = buildCrumbs(ctx, 'deposit');
  const crumbsBread = buildCrumbs(ctx, 'bread');
  const crumbsTrick = buildCrumbs(ctx, 'trickle');
  const phe = buildPheromone(ctx);
  const gnats = buildGnats(ctx);
  const leaves = buildLeaves(ctx);
  const puffs = buildPuffs(ctx);

  group.add(motesIn.mesh, motesOut.mesh, crumbsDig.mesh, crumbsDep.mesh, crumbsBread.mesh,
    crumbsTrick.mesh, phe.mesh, phe.vap, gnats.mesh, leaves.mesh, puffs.mesh);

  const _eye = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const basisOut = [0, 0, 0, 0, 0, 0];

  function setCamUniforms(mat, F) {
    mat.uniforms.uEye.value.set(F.eye[0], F.eye[1], F.eye[2]);
    mat.uniforms.uCamRight.value.set(F.right[0], F.right[1], F.right[2]);
    mat.uniforms.uCamUp.value.set(F.up[0], F.up[1], F.up[2]);
  }

  function updateCrumbs(sys, t, F) {
    const { N, frames, traj, meta, mesh } = sys;
    mesh.visible = true;
    sys.mat.uniforms.uIndoor.value = F.indoor;
    for (let i = 0; i < N; i++) {
      const birth = meta[i * 4], life = meta[i * 4 + 1], rad = meta[i * 4 + 2];
      const age = t - birth;
      if (age < 0 || age > life) {
        _m.makeScale(0, 0, 0);
        mesh.setMatrixAt(i, _m);
        continue;
      }
      const f = Math.min(frames - 1, Math.floor(age / DT));
      const o = (i * frames + f) * 7;
      const x = traj[o], y = traj[o + 1], z = traj[o + 2];
      const ax = traj[o + 3], ay = traj[o + 4], az = traj[o + 5], ang = traj[o + 6];
      const l = Math.hypot(ax, ay, az) || 1;
      _q.setFromAxisAngle(_n.set(ax / l, ay / l, az / l), ang);
      const fade = age > life - 0.4 ? (life - age) / 0.4 : 1;
      _m.compose(_p.set(x, y, z), _q, _s.set(rad * fade, rad * fade, rad * fade));
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  function update(t, F) {
    _eye.set(F.eye[0], F.eye[1], F.eye[2]);
    _right.set(F.right[0], F.right[1], F.right[2]);
    _up.set(F.up[0], F.up[1], F.up[2]);
    _fwd.set(F.fwd[0], F.fwd[1], F.fwd[2]);
    const indoor = F.indoor;

    // motes
    motesIn.mesh.visible = indoor > 0.02;
    motesOut.mesh.visible = indoor < 0.98;
    const mi = motesIn.mesh.material, mo = motesOut.mesh.material;
    setCamUniforms(mi, F); setCamUniforms(mo, F);
    mi.uniforms.uIndoor.value = 1; mo.uniforms.uIndoor.value = 0;
    // drift: indoor settles, outdoor rises
    mo.uniforms.uDrift.value.set(0.15, 0.55, 0.05);
    mi.uniforms.uDrift.value.set(0.05, -0.25, 0.03);
    // focus / aperture come from U (shared)
    L.U.uFocus.value = F.focus || 50;
    L.U.uApK.value = (F.aperture || 1) * 40;

    // crumbs
    updateCrumbs(crumbsDig, t, F);
    updateCrumbs(crumbsDep, t, F);
    updateCrumbs(crumbsBread, t, F);
    updateCrumbs(crumbsTrick, t, F);
    crumbsDig.mesh.visible = t > 10.0 && t < 15.5;
    crumbsDep.mesh.visible = t > 18.0 && t < 24.5;
    crumbsBread.mesh.visible = t > 37.0 && t < 43.0;
    crumbsTrick.mesh.visible = true;

    // pheromone: visibility by our passing (thorax behind eye by ~3.4 mm along -fwd)
    const thx = F.eye[0] - F.fwd[0] * 3.4, thz = F.eye[2] - F.fwd[2] * 3.4;
    const drops = phe.drops;
    for (let i = 0; i < phe.N; i++) {
      const d = drops[i];
      // older trail from t=33: 40% visible
      const older = (hash1(i * 3.7) < 0.4) && t > 33;
      // our passing: distance from thorax to drop < 6 mm and t > 33 (we lay from 33 on)
      const dx = thx - d.x, dz = thz - d.z;
      const passed = (t > 33) && (dx * dx + dz * dz < 36);
      let vis = older ? 1 : 0;
      if (passed) vis = 1;
      // grow in 0.2 s: use a pseudo-time from hash so growth is deterministic
      const grow = vis ? sat((t - 33) / 0.2 + hash1(i * 1.3)) : 0;
      const sc = d.r * grow;
      if (sc < 1e-4) { _m.makeScale(0, 0, 0); }
      else {
        _q.identity();
        _m.compose(_p.set(d.x, d.y + 0.02, d.z), _q, _s.set(sc, sc, sc));
      }
      phe.mesh.setMatrixAt(i, _m);
    }
    phe.mesh.instanceMatrix.needsUpdate = true;
    phe.mesh.visible = indoor < 0.5;
    setCamUniforms(phe.vap.material, F);
    phe.vap.visible = indoor < 0.5;

    // gnats
    setCamUniforms(gnats.mesh.material, F);
    gnats.mesh.visible = indoor < 0.5;

    // leaves
    leaves.mesh.material.uniforms.uCamRight.value.copy(_right);
    leaves.mesh.material.uniforms.uCamUp.value.copy(_up);
    leaves.mesh.visible = (t > 21 && t < 28) || (t > 44 && t < 50);

    // puffs
    setCamUniforms(puffs.mesh.material, F);
    puffs.mesh.visible = (t > 11.5 && t < 13.5) || (t > 18.5 && t < 20.5);
  }

  return { group, update };
}
