// src/s7-rhythm.js — 34.0-40.0 s: bold 3D kinetic typography "RHYTHM"
// Groove alphabet built as stacked art-deco terraces, bent in the vertex shader.
import * as THREE from 'three';
import {
  W, H, CX, CY, TAU, C, clamp, lerp, smooth, mix, alpha, ease, seg, beat,
  spectrum, layer, circle, ring, star4, halftone, arcText, at, hash
} from './kit.js';
import { letterStrokes, letterWidth, STROKE } from './letters.js';
import { drawViolet } from './shared.js';
import { chrome, gloss, satin, col } from './stage3d.js';

/* ------------------------------------------------------------------ layout */
const S = 0.01;                                   // art px -> world units
const CHARS  = ['R', 'H', 'Y', 'T', 'H', 'M'];
const ACCENT = [C.blue, C.ivory, C.violet, C.ivory, C.sky, C.lilac];
const GAP = 22;
const LW = CHARS.map((ch) => letterWidth(ch));
const TOTAL = LW.reduce((a, b) => a + b, 0) + GAP * (CHARS.length - 1);   // 2190 px
const LX = [];
for (let i = 0, x = -TOTAL / 2; i < CHARS.length; i++) { LX.push((x + LW[i] / 2) * S); x += LW[i] + GAP; }

const LEVEL_W = [130, 104, 76, 48, 20];           // stroke widths per terrace
const LEVEL_Z = [0.30, 0.40, 0.50, 0.60, 0.68];   // front z per terrace
const FRONT = [4, 1, 2, 3, 4];                    // material bucket per level (0 = chrome side walls, 4 = printed ivory)
const CAM_HOME = 26.2;
const TALL = 1.32;                                // the word is set tall and condensed

/* ------------------------------------------------------------------ exports */
export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 300);
camera.position.set(0, 0, CAM_HOME);

let envMap = null;
const groups = [], U = [], keylines = [], echoes = [], echoU = [];
let rowUp = null, rowDn = null, spheres = [];

/* ================================================================== geometry */
function makeBucket() { return { p: [], n: [], t: [], i: [] }; }
function vtx(b, x, y, z, nx, ny, nz, tx, ty, tz) {
  const k = b.p.length / 3;
  b.p.push(x, y, z); b.n.push(nx, ny, nz); b.t.push(tx, ty, tz);
  return k;
}
function tri(b, a, c, d) {
  const P = b.p, N = b.n;
  const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
  const ux = P[c * 3] - ax, uy = P[c * 3 + 1] - ay, uz = P[c * 3 + 2] - az;
  const vx = P[d * 3] - ax, vy = P[d * 3 + 1] - ay, vz = P[d * 3 + 2] - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const gx = (N[a * 3] + N[c * 3] + N[d * 3]) / 3;
  const gy = (N[a * 3 + 1] + N[c * 3 + 1] + N[d * 3 + 1]) / 3;
  const gz = (N[a * 3 + 2] + N[c * 3 + 2] + N[d * 3 + 2]) / 3;
  if (nx * gx + ny * gy + nz * gz < 0) b.i.push(a, d, c); else b.i.push(a, c, d);
}
function quad(b, a, c, d, e) { tri(b, a, c, d); tri(b, a, d, e); }

function densify(pts, closed, maxLen) {
  const out = [], n = pts.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    out.push(a);
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.max(1, Math.ceil(d / maxLen));
    for (let j = 1; j < k; j++) out.push([lerp(a[0], b[0], j / k), lerp(a[1], b[1], j / k)]);
  }
  if (!closed) out.push(pts[n - 1]);
  return out;
}
/** mitre-offset a polyline into left/right rails + per-point normals and tangents */
function offset(pts, closed, hw) {
  const n = pts.length, m = closed ? n : n - 1;
  const dirs = [];
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    dirs.push([dx / l, dy / l]);
  }
  const L = new Array(n), R = new Array(n), N = new Array(n), T = new Array(n);
  for (let i = 0; i < n; i++) {
    const d0 = closed ? dirs[(i - 1 + n) % n] : dirs[Math.max(0, i - 1)];
    const d1 = closed ? dirs[i] : dirs[Math.min(m - 1, i)];
    const n0x = -d0[1], n0y = d0[0], n1x = -d1[1], n1y = d1[0];
    let mx = n0x + n1x, my = n0y + n1y, ml = Math.hypot(mx, my);
    if (ml < 1e-6) { mx = n0x; my = n0y; ml = 1; }
    mx /= ml; my /= ml;
    let cs = mx * n0x + my * n0y; if (cs < 0.35) cs = 0.35;
    const sc = Math.min(hw / cs, hw * 2.6);
    L[i] = [pts[i][0] + mx * sc, pts[i][1] + my * sc];
    R[i] = [pts[i][0] - mx * sc, pts[i][1] - my * sc];
    N[i] = [mx, my]; T[i] = [d1[0], d1[1]];
  }
  return { L, R, N, T, n };
}
/** sweep a rectangular section along a centre-line: front, side walls, caps, optional back */
function sweep(bF, bS, pts, closed, hw, zF, zB, ox, oy, oz, sc, back) {
  const dense = densify(pts, closed, 20);
  const n = dense.length, m = closed ? n : n - 1;
  const { L, R, N, T } = offset(dense, closed, hw);
  const X = (p) => p[0] * sc + ox, Y = (p) => p[1] * sc + oy, Z = (z) => z * sc + oz;
  const li = new Array(n), ri = new Array(n);
  for (let i = 0; i < n; i++) {
    const tx = T[i][0], ty = T[i][1];
    li[i] = vtx(bF, X(L[i]), Y(L[i]), Z(zF), 0, 0, 1, tx, ty, 0);
    ri[i] = vtx(bF, X(R[i]), Y(R[i]), Z(zF), 0, 0, 1, tx, ty, 0);
  }
  for (let i = 0; i < m; i++) { const j = (i + 1) % n; quad(bF, li[i], ri[i], ri[j], li[j]); }
  if (!bS) return;
  const lb = new Array(n), lt = new Array(n), rb = new Array(n), rt = new Array(n);
  for (let i = 0; i < n; i++) {
    const nx = N[i][0], ny = N[i][1], tx = T[i][0], ty = T[i][1];
    lb[i] = vtx(bS, X(L[i]), Y(L[i]), Z(zB), nx, ny, 0, tx, ty, 0);
    lt[i] = vtx(bS, X(L[i]), Y(L[i]), Z(zF), nx, ny, 0, tx, ty, 0);
    rb[i] = vtx(bS, X(R[i]), Y(R[i]), Z(zB), -nx, -ny, 0, tx, ty, 0);
    rt[i] = vtx(bS, X(R[i]), Y(R[i]), Z(zF), -nx, -ny, 0, tx, ty, 0);
  }
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % n;
    quad(bS, lb[i], lt[i], lt[j], lb[j]);
    quad(bS, rb[i], rt[i], rt[j], rb[j]);
  }
  if (!closed) {
    const cap = (idx, sgn) => {
      const d = T[idx], nx = -d[0] * sgn, ny = -d[1] * sgn;
      let tx = R[idx][0] - L[idx][0], ty = R[idx][1] - L[idx][1];
      const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      const a = vtx(bS, X(L[idx]), Y(L[idx]), Z(zB), nx, ny, 0, tx, ty, 0);
      const c = vtx(bS, X(R[idx]), Y(R[idx]), Z(zB), nx, ny, 0, tx, ty, 0);
      const e = vtx(bS, X(R[idx]), Y(R[idx]), Z(zF), nx, ny, 0, tx, ty, 0);
      const f = vtx(bS, X(L[idx]), Y(L[idx]), Z(zF), nx, ny, 0, tx, ty, 0);
      quad(bS, a, c, e, f);
    };
    cap(0, 1); cap(n - 1, -1);
  }
  if (back) {
    const b2 = new Array(n), r2 = new Array(n);
    for (let i = 0; i < n; i++) {
      const tx = T[i][0], ty = T[i][1];
      b2[i] = vtx(bS, X(L[i]), Y(L[i]), Z(zB), 0, 0, -1, tx, ty, 0);
      r2[i] = vtx(bS, X(R[i]), Y(R[i]), Z(zB), 0, 0, -1, tx, ty, 0);
    }
    for (let i = 0; i < m; i++) { const j = (i + 1) % n; quad(bS, b2[i], r2[i], r2[j], b2[j]); }
  }
}
function toGeometry(b) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3));
  g.setAttribute('aTan', new THREE.Float32BufferAttribute(b.t, 3));
  g.setIndex(b.i);
  g.computeBoundingSphere();
  return g;
}
function worldStrokes(ch) {
  const w = letterWidth(ch);
  return letterStrokes(ch, 500).map((s) => ({
    closed: !!s.closed,
    pts: s.pts.map((p) => [(p[0] - w / 2) * S, (250 - p[1]) * S])
  }));
}

/* ================================================================== shader */
const DEFORM_PREFIX = /* glsl */`
attribute vec3 aTan;
uniform float uBend; uniform float uTwist; uniform float uStretchY; uniform float uShearX;
uniform float uBulge; uniform float uWave; uniform float uTime; uniform float uPhase;
uniform float uHalfW; uniform float uHalfH;

vec3 s7deform(vec3 p){
  p.y *= uStretchY;
  p.x += uShearX * p.y;
  float hw = max(uHalfW, 0.001);
  float hh = max(uHalfH, 0.001);
  float rr = (p.x*p.x)/(hw*hw) + (p.y*p.y)/(hh*hh);
  p.z += uBulge * max(0.0, 1.0 - rr);
  if (uWave != 0.0) {
    float ph = p.y*1.7 + uTime*3.2 + uPhase;
    p.z += uWave * sin(ph);
    p.x += uWave * 0.35 * cos(ph*0.85);
  }
  float tw = uTwist * (p.y / hh);
  float ct = cos(tw), st = sin(tw);
  float nx = ct*p.x - st*p.z;
  float nz = st*p.x + ct*p.z;
  p.x = nx; p.z = nz;
  float k = uBend;
  if (abs(k) > 1e-5) {
    float a = k * p.x;
    p.x = sin(a)/k;
    p.z += (1.0 - cos(a))/k;
  }
  return p;
}
vec3 s7normal(vec3 p, vec3 n, vec3 tg){
  vec3 t1 = normalize(tg);
  vec3 t2 = normalize(cross(n, t1));
  float e = 0.02;
  vec3 p0 = s7deform(p);
  vec3 p1 = s7deform(p + e*t1);
  vec3 p2 = s7deform(p + e*t2);
  vec3 nn = cross(p1 - p0, p2 - p0);
  float l = length(nn);
  return l > 1e-9 ? nn/l : n;
}
`;
const NORMAL_CHUNK = /* glsl */`
vec3 objectNormal = vec3( normal );
{
  vec3 tg = aTan;
  float tl = length(tg);
  tg = tl > 1e-6 ? tg/tl : vec3(1.0, 0.0, 0.0);
  objectNormal = s7normal(position, objectNormal, tg);
}
`;
const BEGIN_CHUNK = 'vec3 transformed = s7deform( position );';

function patch(mat, uniforms, normals) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = DEFORM_PREFIX + shader.vertexShader;
    if (normals) shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', NORMAL_CHUNK);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', BEGIN_CHUNK);
  };
  mat.customProgramCacheKey = () => 's7deform' + (normals ? 'N' : 'B');
  mat.needsUpdate = true;
  return mat;
}
function makeUniforms(halfW) {
  return {
    uBend: { value: 0 }, uTwist: { value: 0 }, uStretchY: { value: 1 }, uShearX: { value: 0 },
    uBulge: { value: 0 }, uWave: { value: 0 }, uTime: { value: 0 }, uPhase: { value: 0 },
    uHalfW: { value: halfW }, uHalfH: { value: 2.5 }
  };
}
function setU(u, o, t, i) {
  u.uBend.value = o.bend; u.uTwist.value = o.twist; u.uStretchY.value = o.sy;
  u.uShearX.value = o.shear; u.uBulge.value = o.bulge; u.uWave.value = o.wave;
  u.uTime.value = t; u.uPhase.value = i * 0.9;
}

/* ================================================================== init */
export function init(env) {
  envMap = env && env.envMap ? env.envMap : null;
  scene.environment = envMap;
  scene.background = null;

  for (let i = 0; i < 6; i++) {
    const strokes = worldStrokes(CHARS[i]);
    const B = [makeBucket(), makeBucket(), makeBucket(), makeBucket(), makeBucket()];
    const sil = makeBucket();
    for (const st of strokes) {
      for (let lv = 0; lv < 5; lv++) {
        sweep(B[FRONT[lv]], B[0], st.pts, st.closed, LEVEL_W[lv] * S / 2,
          LEVEL_Z[lv], lv === 0 ? -0.30 : LEVEL_Z[lv - 1], 0, 0, 0, 1, lv === 0);
      }
      sweep(sil, null, st.pts, st.closed, STROKE * S / 2, 0, 0, 0, 0, 0, 1, false);
    }
    const geos = B.map(toGeometry);
    const silGeo = toGeometry(sil);
    const u = makeUniforms(LW[i] * S / 2);
    U.push(u);

    const g = new THREE.Group();
    const mats = [
      patch(chrome({ tint: C.chrome, rough: 0.07 }), u, true),
      patch(gloss({ color: C.ink, rough: 0.22, metal: 0.35 }), u, true),
      patch(gloss({ color: ACCENT[i], rough: 0.30, metal: 0.05, emissive: col(ACCENT[i]), emissiveIntensity: 0.42 }), u, true),
      patch(gloss({ color: C.ink, rough: 0.55, metal: 0.10 }), u, true),
      patch(satin({ color: C.ivory, rough: 0.40, metal: 0.0, emissive: col(C.ivory), emissiveIntensity: 0.66 }), u, true)
    ];
    mats.forEach((m, k) => {
      if (envMap) m.envMap = envMap;
      m.envMapIntensity = k === 0 ? 1.45 : (k === 1 || k === 3 ? 0.7 : 0.6);
      const mesh = new THREE.Mesh(geos[k], m);
      mesh.frustumCulled = false;
      g.add(mesh);
    });
    g.visible = false;
    scene.add(g);
    groups.push(g);

    // ink keyline silhouette behind the letter (readability on the ivory field)
    const km = patch(new THREE.MeshBasicMaterial({
      color: C.ink, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide
    }), u, false);
    const key = new THREE.Mesh(silGeo, km);
    key.frustumCulled = false; key.visible = false; key.renderOrder = 1;
    scene.add(key); keylines.push(key);

    // three colour-trail echoes
    const em = [], eu = [];
    for (let k = 0; k < 3; k++) {
      const uu = makeUniforms(LW[i] * S / 2);
      const col = k === 0 ? ACCENT[i] : (k === 1 ? mix(ACCENT[i], C.lilac, 0.55) : mix(ACCENT[i], C.ice, 0.6));
      const mm = patch(new THREE.MeshBasicMaterial({
        color: col, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide
      }), uu, false);
      const e = new THREE.Mesh(silGeo, mm);
      e.frustumCulled = false; e.visible = false; e.renderOrder = 2;
      scene.add(e); em.push(e); eu.push(uu);
    }
    echoes.push(em); echoU.push(eu);
  }

  // two merged echo rows (upper / lower) for the 38 s stack
  const up = makeBucket(), dn = makeBucket();
  for (let i = 0; i < 6; i++) {
    for (const st of worldStrokes(CHARS[i])) {
      sweep(up, null, st.pts, st.closed, STROKE * S / 2, 0, 0, LX[i], 0, 0, 1, false);
      sweep(dn, null, st.pts, st.closed, STROKE * S / 2, 0, 0, LX[i], 0, 0, 1, false);
    }
  }
  rowUp = new THREE.Mesh(toGeometry(up), new THREE.MeshBasicMaterial({
    color: C.ice, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide
  }));
  rowDn = new THREE.Mesh(toGeometry(dn), new THREE.MeshBasicMaterial({
    color: C.lilac, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide
  }));
  rowUp.frustumCulled = rowDn.frustumCulled = false;
  rowUp.visible = rowDn.visible = false;
  rowUp.renderOrder = rowDn.renderOrder = 0;
  scene.add(rowUp); scene.add(rowDn);

  // burst spheres
  const sg = new THREE.SphereGeometry(1, 28, 18);
  const sm = chrome({ tint: C.chrome, rough: 0.05 });
  if (envMap) sm.envMap = envMap;
  sm.envMapIntensity = 1.4;
  for (let i = 0; i < 6; i++) {
    const sp = new THREE.Mesh(sg, sm);
    sp.visible = false; sp.frustumCulled = false;
    scene.add(sp); spheres.push(sp);
  }

  buildLayers();
}

/* ================================================================== score */
export function score(tl, track) {
  const cam = track('s7.cam', { x: 0, y: 0, z: CAM_HOME, tx: 0, ty: 0, tz: 0, fov: 30 });
  tl.set(cam, { x: 0, y: 0, z: CAM_HOME, tx: 0, ty: 0, tz: 0, fov: 30 }, 0);
  tl.to(cam, { z: 25.0, y: 0.15, duration: 0.55, ease: 'power2.out' }, 34.0);
  tl.to(cam, { x: -14.0, y: -3.6, z: 15.2, tx: 1.6, ty: 0.9, tz: 0, fov: 33, duration: 1.0, ease: 'expo.inOut' }, 36.0);
  tl.to(cam, { x: 14.5, y: 3.2, z: 15.6, tx: -1.6, ty: -0.7, tz: 0, fov: 38, duration: 0.42, ease: 'power3.inOut' }, 37.0);
  tl.to(cam, { x: 0, y: 0, z: CAM_HOME, tx: 0, ty: 0, tz: 0, fov: 30, duration: 0.42, ease: 'expo.out' }, 37.55);
  tl.to(cam, { z: 21.5, duration: 0.8, ease: 'power2.in' }, 39.2);

  for (let i = 0; i < 6; i++) {
    const P = track('s7.L' + i, {
      x: LX[i], y: 0, z: 0, ry: 0, rz: 0, s: 0, sy: TALL,
      bend: 0, twist: 0, shear: 0, bulge: 0, wave: 0, spin: 0
    });
    tl.set(P, {
      x: LX[i], y: 0, z: 0, ry: 0, rz: 0, s: 0, sy: TALL,
      bend: 0, twist: 0, shear: 0, bulge: 0, wave: 0, spin: 0
    }, 0);
    tl.fromTo(P, { s: 0 }, { s: 1, duration: 0.62, ease: 'elastic.out(1,0.45)', immediateRender: false }, 34.10 + 0.06 * i);
    tl.to(P, { s: 0.82, sy: 1.0, duration: 0.5, ease: 'expo.out' }, 38.0);
    tl.to(P, { spin: TAU, duration: 0.55, ease: 'power3.inOut' }, 38.5 + 0.05 * i);
    tl.to(P, { s: 0, duration: 0.8, ease: 'power3.in' }, 39.2);
  }
}

/* ================================================================== pose */
function pose(i, t) {
  const P = at('s7.L' + i, t);
  const o = {
    x: P.x, y: P.y, z: P.z, ry: P.ry, rz: P.rz, s: P.s, sy: P.sy,
    bend: P.bend, twist: P.twist, shear: P.shear, bulge: P.bulge, wave: P.wave,
    spin: P.spin, echo: 0
  };
  // 34.5-36.0 : one letter jumps on every eighth, R H Y T H M
  const d = t - (34.5 + 0.25 * i);
  if (d >= 0 && d <= 0.55) {
    const env = smooth(0, 0.05, d) * (1 - smooth(0.32, 0.55, d));
    let sy;
    if (d < 0.10) sy = lerp(1, 1.55, ease('power3.out')(d / 0.10));
    else if (d < 0.26) sy = lerp(1.55, 0.80, ease('power2.inOut')((d - 0.10) / 0.16));
    else sy = lerp(0.80, 1, ease('elastic.out(1,0.5)')((d - 0.26) / 0.29));
    o.sy = P.sy * sy;
    o.z += (i === 0 || i === 5 ? 0.9 : 2.5) * env;
    if (i === 0) o.x += 0.5 * env; else if (i === 5) o.x -= 0.5 * env;
    o.twist += 0.5 * env;
    o.y += 0.55 * env;
    o.bulge += 0.25 * env;
    o.echo = Math.max(o.echo, env);
  }
  // idle breathing before the wave
  const idle = smooth(34.6, 34.9, t) * (1 - smooth(35.9, 36.1, t));
  if (idle > 0) {
    o.ry += 0.06 * idle * Math.sin(t * 2.0 + i);
    o.y += 0.05 * idle * Math.sin(t * 3.0 + i * 1.3);
  }
  // 36.0-38.0 : travelling wave, phase-shifted by index
  const wA = smooth(36.0, 36.45, t) * (1 - smooth(37.7, 38.0, t));
  if (wA > 0) {
    const ph = t * 2.6 - i * 0.75;
    o.bend += 0.30 * wA * Math.sin(ph);
    o.y += 0.95 * wA * Math.sin(ph + 1.1);
    o.wave += 0.22 * wA;
    o.twist += 0.18 * wA * Math.cos(ph);
    o.echo = Math.max(o.echo, 0.25 * wA);
  }
  // whip trails at 37.0
  o.echo = Math.max(o.echo, 0.75 * smooth(36.95, 37.05, t) * (1 - smooth(37.3, 37.6, t)));
  // 38.0-39.2 : equaliser pulse
  const eA = smooth(38.0, 38.25, t) * (1 - smooth(39.0, 39.2, t));
  if (eA > 0) {
    const sp = spectrum(i, 6, t);
    o.sy = P.sy * lerp(1, 0.72 + 0.95 * sp, eA);
    o.bulge += 0.18 * eA * sp;
    o.z += 0.6 * eA * sp;
    o.echo = Math.max(o.echo, 0.3 * eA * sp);
  }
  // 39.2-40.0 : contraction into a spinning ring
  const c = seg(t, 39.2, 40.0, 'power3.in');
  if (c > 0) {
    const m = smooth(39.2, 39.55, t);
    const a0 = (i / 6) * TAU + Math.PI * 0.5;
    const ang = a0 + TAU * (0.35 * c + 1.1 * c * c);
    const r = 6.0 * (1 - c);
    o.x = lerp(o.x, Math.cos(ang) * r, m);
    o.y = lerp(o.y, Math.sin(ang) * r * 0.72, m);
    o.z = lerp(o.z, 0.3 * Math.sin(ang), m);
    o.rz = lerp(o.rz, ang - Math.PI / 2, m);
    o.ry = lerp(o.ry, 0.6 * Math.sin(ang * 2.0), m) + TAU * 1.5 * c;
    o.spin += TAU * 2.0 * c;
    o.bend += 0.5 * c;
    o.echo = Math.max(o.echo, 0.6 * c);
  }
  return o;
}

/* ================================================================== update */
export function update(t) {
  const cam = at('s7.cam', t);
  camera.position.set(cam.x, cam.y, cam.z);
  camera.fov = cam.fov;
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  camera.lookAt(cam.tx, cam.ty, cam.tz);

  const keyA = smooth(36.05, 36.35, t) * (1 - smooth(37.85, 38.05, t));
  for (let i = 0; i < 6; i++) {
    const o = pose(i, t);
    const g = groups[i];
    const vis = o.s > 0.002;
    g.visible = vis;
    if (vis) {
      g.position.set(o.x, o.y, o.z);
      g.rotation.set(0, o.ry + o.spin, o.rz);
      g.scale.setScalar(o.s);
      setU(U[i], o, t, i);
    }
    const km = keylines[i];
    const ka = keyA * (vis ? 1 : 0);
    km.visible = ka > 0.01;
    if (km.visible) {
      km.position.set(o.x, o.y, o.z - 0.55 * o.s);
      km.rotation.set(0, o.ry + o.spin, o.rz);
      km.scale.setScalar(o.s * 1.07);
      km.material.opacity = 0.92 * ka;
    }
    for (let k = 0; k < 3; k++) {
      const em = echoes[i][k];
      if (o.echo < 0.02 || !vis) { em.visible = false; continue; }
      const tt = t - 0.03 * (k + 1);
      const p = pose(i, tt);
      em.visible = true;
      em.position.set(p.x, p.y, p.z - 0.6 * (k + 1));
      em.rotation.set(0, p.ry + p.spin, p.rz);
      em.scale.setScalar(p.s * (1 - 0.035 * (k + 1)));
      setU(echoU[i][k], p, tt, i);
      em.material.opacity = 0.36 * o.echo * (1 - (k + 1) / 4);
    }
  }

  // the two print rows run in from opposite sides and run out the other way
  const rIn = seg(t, 38.0, 38.42, 'expo.out'), rOut = seg(t, 38.95, 39.3, 'power3.in');
  rowUp.visible = rowDn.visible = t >= 38.0 && rOut < 1;
  if (rowUp.visible) {
    const sl = Math.sin((t - 38) * 1.15) * 1.9 + (1 - rIn) * -21 + rOut * 21;
    rowUp.position.set(-sl, 3.95, -0.7); rowUp.scale.setScalar(0.58);
    rowDn.position.set(sl, -3.95, -0.7); rowDn.scale.setScalar(0.58);
    rowUp.rotation.z = 0.02 * Math.sin(t * 0.8);
    rowDn.rotation.z = -0.02 * Math.sin(t * 0.8);
    rowUp.material.opacity = 0.95;
    rowDn.material.opacity = 0.95;
  }

  const sOn = t >= 33.999 && t <= 34.75;
  for (let i = 0; i < 6; i++) {
    const sp = spheres[i];
    if (!sOn) { sp.visible = false; continue; }
    const k = seg(t, 34.0, 34.30 + 0.03 * i, 'expo.out');
    const arc = Math.sin(k * Math.PI);
    const die = 1 - seg(t, 34.28 + 0.04 * i, 34.42 + 0.04 * i, 'power2.in');
    const flat = seg(t, 34.12, 34.32, 'power2.out');
    const r = 0.73 * (1 + 0.4 * arc) * die;
    sp.visible = r > 0.004;
    if (sp.visible) {
      sp.position.set(lerp(0, LX[i], k), arc * (1.0 + 0.22 * ((i % 3) - 1)), arc * 1.6);
      sp.scale.set(r * (1 + 0.35 * flat), r * (1 - 0.75 * flat), r * (1 - 0.9 * flat));
      sp.rotation.set(t * 0.7 + i, t * 1.1 + i * 0.5, 0);
    }
  }
}

/* ================================================================== fx */
/** decaying hit: 0 before its cue, 1 at the cue, then exp decay */
const hit = (t, t0, k) => (t < t0 ? 0 : Math.exp(-k * (t - t0)));

export function fx(t) {
  const b = beat(t, 6);
  const live = smooth(34.0, 34.3, t) * (1 - smooth(39.6, 40.0, t));
  return {
    zoom: clamp(0.8 * hit(t, 34, 9) + 0.35 * hit(t, 37, 9) + 0.6 * seg(t, 39.3, 39.95, 'power2.in')),
    zx: CX, zy: CY,
    chroma: clamp(0.9 * hit(t, 34, 6) + 0.6 * hit(t, 36, 7) + 0.6 * hit(t, 38, 7) + 0.3 * b * live),
    shake: clamp(0.5 * hit(t, 34, 7) + 0.3 * hit(t, 37, 8) + 0.12 * b * live),
    flash: clamp(0.6 * hit(t, 34, 12) + 0.18 * hit(t, 36, 12) + 0.25 * hit(t, 38, 12)),
    bloom: 0.4,
    print: 0.5,
    blur: clamp(0.35 + 0.65 * hit(t, 34, 5) + smooth(36.96, 37.06, t) * (1 - smooth(37.34, 37.62, t)) + 0.65 * smooth(39.25, 39.6, t))
  };
}

/* ================================================================== 2D backdrop */
let L = {}, checkerPat = null, checkerTile = null;

function buildLayers() {
  L.blue = layer(W, H, (c) => {
    const g = c.createRadialGradient(CX, CY, 80, CX, CY, 1150);
    g.addColorStop(0, mix(C.blue, C.violet, 0.38));
    g.addColorStop(0.55, C.blue);
    g.addColorStop(1, mix(C.blue, C.night, 0.74));
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.save(); c.globalAlpha = 0.06; c.strokeStyle = C.ice; c.lineWidth = 2;
    for (let x = -H; x < W + H; x += 26) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x + H * 0.45, H); c.stroke(); }
    c.restore();
  });
  L.ivory = layer(W, H, (c) => {
    c.fillStyle = C.ivory; c.fillRect(0, 0, W, H);
    c.save(); c.globalAlpha = 0.45; c.strokeStyle = C.cream; c.lineWidth = 3;
    for (let x = -H; x < W + H; x += 42) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x + H * 0.5, H); c.stroke(); }
    c.restore();
    c.save(); c.strokeStyle = alpha(C.sand, 0.32); c.lineWidth = 1.5;
    for (let r = 60; r < 1250; r += 34) { c.beginPath(); c.arc(CX, CY, r, 0, TAU); c.stroke(); }
    c.restore();
    c.save(); c.strokeStyle = alpha(C.ink, 0.5); c.lineWidth = 2;
    const m = 56;
    [[m, m], [W - m, m], [m, H - m], [W - m, H - m]].forEach(([x, y]) => {
      c.beginPath(); c.moveTo(x - 16, y); c.lineTo(x + 16, y); c.moveTo(x, y - 16); c.lineTo(x, y + 16); c.stroke();
      c.beginPath(); c.arc(x, y, 7, 0, TAU); c.stroke();
    });
    c.restore();
  });
  const dotField = (col, a) => layer(W, H, (c) => {
    halftone(c, 0, 0, W, H, 30, (u, v) => {
      const dx = (u - 0.5) * 2, dy = (v - 0.5) * 2;
      const d = Math.hypot(dx, dy * 0.62);
      return 1.2 + 6.4 * smooth(0.15, 1.05, d);
    }, alpha(col, a), 0.4);
  });
  L.dotsLight = dotField(C.cream, 0.55);
  L.dotsDark = dotField(C.sand, 0.5);
  L.ringsFine = layer(W, H, (c) => {
    c.lineWidth = 1;
    for (let r = 4; r < 1260; r += 5) {
      c.strokeStyle = alpha(C.ice, (r % 40 === 4) ? 0.17 : 0.07);
      c.beginPath(); c.arc(CX, CY, r, 0, TAU); c.stroke();
    }
  });
  L.disc = layer(W, H, (c) => {
    const g = c.createRadialGradient(CX, CY, 40, CX, CY, 1150);
    g.addColorStop(0, C.ink);
    g.addColorStop(0.6, mix(C.ink, C.night, 0.55));
    g.addColorStop(1, C.night);
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.drawImage(L.ringsFine, 0, 0);
  });
  checkerTile = layer(64, 32, (c) => {
    for (let j = 0; j < 2; j++) for (let i = 0; i < 4; i++) {
      c.fillStyle = ((i + j) & 1) ? C.ink : C.ivory;
      c.fillRect(i * 16, j * 16, 16, 16);
    }
  });
}

function rotRectPath(ctx, u0, u1, v0, v1, ca, sa, cx, cy) {
  const P = (u, v) => [cx + u * ca - v * sa, cy + u * sa + v * ca];
  const p0 = P(u0, v0), p1 = P(u1, v0), p2 = P(u1, v1), p3 = P(u0, v1);
  ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]);
  ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.closePath();
}
/** 8 diagonal stripes in blue / violet / ink leading an ivory wipe */
function drawIvoryWipe(ctx, k) {
  const a = -0.30, ca = Math.cos(a), sa = Math.sin(a);
  const BAND = 420, N = 8, X0 = -1700, V = 1700;
  const E = lerp(-1800, 1950, k);
  ctx.save();
  ctx.beginPath();
  for (let j = 0; j < N; j++) {
    const x0 = X0 + j * BAND, ej = E - j * 70;
    const u1 = Math.min(x0 + BAND, ej);
    if (u1 > x0) rotRectPath(ctx, x0, u1, -V, V, ca, sa, CX, CY);
  }
  ctx.clip();
  ctx.drawImage(L.ivory, 0, 0);
  ctx.restore();
  for (let j = 0; j < N; j++) {
    const ej = E - j * 70;
    const col = [C.blue, C.violet, C.ink][j % 3];
    ctx.save(); ctx.beginPath();
    rotRectPath(ctx, ej, ej + 54, -V, V, ca, sa, CX, CY); ctx.clip();
    ctx.fillStyle = col; ctx.fillRect(0, 0, W, H);
    ctx.restore();
    ctx.save(); ctx.beginPath();
    rotRectPath(ctx, ej + 54, ej + 60, -V, V, ca, sa, CX, CY); ctx.clip();
    ctx.fillStyle = C.chrome; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}
function shock(ctx, t, t0, n, dur, maxR, a0) {
  for (let k = 0; k < n; k++) {
    const tt = t - t0 - k * 0.09;
    if (tt <= 0 || tt >= dur) continue;
    const u = tt / dur;
    ring(ctx, CX, CY, 40 + u * maxR, 3 + 16 * (1 - u), alpha(C.chrome, a0 * (1 - u) * (1 - u)));
  }
}
function drawChecker(ctx, t) {
  if (!checkerPat) checkerPat = ctx.createPattern(checkerTile, 'repeat');
  const off = (t * 140) % 64;
  ctx.save();
  ctx.globalAlpha = 0.92;
  ctx.fillStyle = checkerPat;
  ctx.translate(-off, 0);
  ctx.fillRect(-64, 0, W + 128, 30);
  ctx.fillRect(-64, H - 30, W + 128, 30);
  ctx.restore();
  ctx.fillStyle = alpha(C.ink, 0.85);
  ctx.fillRect(0, 30, W, 3); ctx.fillRect(0, H - 33, W, 3);
}
function smallPrint(ctx, t, fg, fg2) {
  ctx.save();
  ctx.font = '500 21px Grotesk';
  ctx.fillStyle = alpha(fg, 0.92);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';  ctx.fillText('THE ART OF SOUND', 70, 68);
  ctx.textAlign = 'right'; ctx.fillText('SIDE A · 33 1/3 RPM · STEREO', W - 70, 68);
  ctx.textAlign = 'left';  ctx.fillText('120 BPM · DAMIANONYX', 70, H - 52);
  ctx.textAlign = 'right'; ctx.fillText('RHYTHM', W - 70, H - 52);
  ctx.textAlign = 'center'; ctx.font = '500 17px Grotesk'; ctx.fillStyle = alpha(fg2, 0.75);
  ctx.fillText('MOTION DESIGN', CX, H - 86);
  ctx.restore();
}
function graphics(ctx, t, disc) {
  const pIv = smooth(36.0, 36.62, t);
  const pPu = smooth(38.0, 38.34, t);
  const fg = mix(mix(C.ice, C.ink, pIv), C.ivory, pPu);
  const fg2 = mix(mix(C.ivory, C.purple, pIv), C.lilac, pPu);
  const rc = mix(mix(C.ice, C.sand, pIv), C.lilac, pPu);
  const fade = 1 - disc;

  const dots = (pIv > 0.5 && pPu < 0.5) ? L.dotsDark : L.dotsLight;
  ctx.save(); ctx.globalAlpha = 0.5 * fade; ctx.drawImage(dots, 0, 0); ctx.restore();

  ctx.save(); ctx.globalAlpha = 0.3 * fade;
  ctx.lineWidth = 1.5; ctx.strokeStyle = alpha(rc, 0.55);
  for (let k = 1; k <= 9; k++) { const r = 140 + k * 52; ctx.beginPath(); ctx.arc(CX, CY, r, 0, TAU); ctx.stroke(); }
  ctx.restore();

  const b = beat(t, 5);
  ctx.save(); ctx.globalAlpha = 0.55 * fade;
  for (let k = 0; k < 6; k++) {
    const r = 520 + k * 58 + b * 26;
    const a0 = t * 0.35 + k * 1.05;
    ctx.beginPath(); ctx.arc(CX, CY, r, a0, a0 + 1.15);
    ctx.lineWidth = 9 - k * 0.9;
    ctx.strokeStyle = alpha(k % 2 ? fg : rc, 0.55 - 0.06 * k);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save(); ctx.globalAlpha = 0.8 * fade;
  for (let k = 0; k < 7; k++) {
    const x = 120 + hash(k * 3.1) * 1680, y = 90 + hash(k * 7.7) * 900;
    star4(ctx, x, y, 6 + 16 * beat(t - k * 0.07, 6), alpha(k % 2 ? fg : rc, 0.7), 0.2, t * 0.4 + k);
  }
  ctx.restore();

  drawChecker(ctx, t);
  smallPrint(ctx, t, fg, fg2);
  ctx.save(); ctx.globalAlpha = 0.6 * fade;
  arcText(ctx, 'THE ART OF SOUND', CX, CY, 430, -Math.PI * 0.86 + t * 0.04,
    { font: '700 30px Grotesk', fill: alpha(fg, 0.95), spacing: 10 });
  ctx.restore();
}

export function draw(ctx, t) {
  ctx.save();
  if (t < 34.0) { drawViolet(ctx, t); ctx.restore(); return; }
  const flood = seg(t, 34.0, 34.5, 'expo.out');
  const wipe = seg(t, 36.0, 36.62, 'expo.out');
  const purp = seg(t, 38.0, 38.34, 'expo.out');
  const disc = seg(t, 39.0, 39.5, 'power3.inOut');

  if (flood < 1) {
    drawViolet(ctx, t);
    if (flood > 0) {
      const r = flood * 1300;
      ctx.save(); ctx.beginPath(); ctx.arc(CX, CY, r, 0, TAU); ctx.clip();
      ctx.drawImage(L.blue, 0, 0); ctx.restore();
      ring(ctx, CX, CY, r, 12, alpha(C.ice, 0.85 * (1 - flood)));
    }
  } else {
    ctx.drawImage(L.blue, 0, 0);
  }
  if (wipe > 0) drawIvoryWipe(ctx, wipe);
  if (purp > 0) {
    const h = purp * H;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, Math.max(0, h)); ctx.clip();
    drawViolet(ctx, t); ctx.restore();
    ctx.fillStyle = C.chrome; ctx.fillRect(0, Math.max(0, h - 7), W, 7);
    ctx.fillStyle = alpha(C.lilac, 0.6); ctx.fillRect(0, h, W, 12);
  }
  shock(ctx, t, 34.0, 3, 0.9, 1500, 0.75);
  shock(ctx, t, 36.0, 2, 0.6, 1100, 0.5);
  shock(ctx, t, 38.0, 2, 0.6, 1100, 0.5);
  graphics(ctx, t, 0);
  if (disc > 0) {                                   // a record grows out of the centre and swallows the poster
    const r = disc * 1130;
    ctx.save(); ctx.beginPath(); ctx.arc(CX, CY, r, 0, TAU); ctx.clip(); ctx.drawImage(L.disc, 0, 0); ctx.restore();
    ring(ctx, CX, CY, r + 9, 18, C.blue); ring(ctx, CX, CY, r + 25, 9, C.lilac);
  }
  ctx.restore();
}
