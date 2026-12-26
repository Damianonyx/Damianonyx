import * as THREE from 'three';
import { rng } from './util.js';
import { uniforms, GLSL_MATH, GLSL_FOG } from './shared.js';
import { buildGeometry, HEAD_Z, BODY_LEN } from './koi.js';

// ---------- merged-geometry builder for towers (world space, flat normals) ----------
class Geo {
  constructor() { this.p = []; this.n = []; this.uv = []; this.a = []; this.b = []; this.i = []; this.v = 0; }
  vert(x, y, z, nx, ny, nz, u, v, at, bt) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v);
    this.a.push(at[0], at[1], at[2], at[3]); this.b.push(bt[0], bt[1], bt[2], bt[3]);
    return this.v++;
  }
  quad(a, b, c, d, n, at, bt, uvs) {
    const au = (p) => Math.abs(n[0]) > 0.5 ? p[2] : p[0];
    const i0 = this.vert(a[0], a[1], a[2], n[0], n[1], n[2], uvs ? uvs[0][0] : au(a), uvs ? uvs[0][1] : a[1], at, bt);
    const i1 = this.vert(b[0], b[1], b[2], n[0], n[1], n[2], uvs ? uvs[1][0] : au(b), uvs ? uvs[1][1] : b[1], at, bt);
    const i2 = this.vert(c[0], c[1], c[2], n[0], n[1], n[2], uvs ? uvs[2][0] : au(c), uvs ? uvs[2][1] : c[1], at, bt);
    const i3 = this.vert(d[0], d[1], d[2], n[0], n[1], n[2], uvs ? uvs[3][0] : au(d), uvs ? uvs[3][1] : d[1], at, bt);
    this.i.push(i0, i1, i2, i0, i2, i3);
  }
  quadN(a, b, c, d, at, bt, uvs) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let nx = ab[1] * ac[2] - ab[2] * ac[1], ny = ab[2] * ac[0] - ab[0] * ac[2], nz = ab[0] * ac[1] - ab[1] * ac[0];
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.quad(a, b, c, d, [nx, ny, nz], at, bt, uvs);
  }
  box(cx, cy, cz, w, h, d, at, bt) {
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    this.quadN([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], at, bt);
    this.quadN([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], at, bt);
    this.quadN([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], at, bt);
    this.quadN([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], at, bt);
    this.quadN([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], at, bt);
    this.quadN([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], at, bt);
  }
  frustum(cx, y0, cz, w0, d0, w1, d1, h, at, bt) {
    const y1 = y0 + h;
    const bx0 = cx - w0 / 2, bx1 = cx + w0 / 2, bz0 = cz - d0 / 2, bz1 = cz + d0 / 2;
    const tx0 = cx - w1 / 2, tx1 = cx + w1 / 2, tz0 = cz - d1 / 2, tz1 = cz + d1 / 2;
    this.quadN([bx1, y0, bz1], [bx1, y0, bz0], [tx1, y1, tz0], [tx1, y1, tz1], at, bt);
    this.quadN([bx0, y0, bz0], [bx0, y0, bz1], [tx0, y1, tz1], [tx0, y1, tz0], at, bt);
    this.quadN([bx0, y0, bz1], [bx1, y0, bz1], [tx1, y1, tz1], [tx0, y1, tz1], at, bt);
    this.quadN([bx1, y0, bz0], [bx0, y0, bz0], [tx0, y1, tz0], [tx1, y1, tz0], at, bt);
    this.quadN([tx0, y1, tz0], [tx0, y1, tz1], [tx1, y1, tz1], [tx1, y1, tz0], at, bt);
  }
  cyl(cx, y0, cz, r0, r1, h, seg, at, bt, opts = {}) {
    const y1 = y0 + h, slant = opts.slant || 0, phase = opts.phase || 0;
    const topY = (a) => y1 + slant * Math.cos(a + phase);
    const rm = (r0 + r1) / 2;
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const b0 = [cx + r0 * c0, y0, cz + r0 * s0], b1 = [cx + r0 * c1, y0, cz + r0 * s1];
      const t0 = [cx + r1 * c0, topY(a0), cz + r1 * s0], t1 = [cx + r1 * c1, topY(a1), cz + r1 * s1];
      const u0 = a0 * rm, u1 = a1 * rm;
      this.quadN(b0, b1, t1, t0, at, bt, [[u0, y0], [u1, y0], [u1, t1[1]], [u0, t0[1]]]);
    }
    if (r1 > 1e-3) {
      for (let i = 0; i < seg; i++) {
        const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
        const p0 = [cx + r1 * Math.cos(a0), topY(a0), cz + r1 * Math.sin(a0)];
        const p1 = [cx + r1 * Math.cos(a1), topY(a1), cz + r1 * Math.sin(a1)];
        this.tri([cx, y1, cz], p1, p0, at, bt);
      }
    }
  }
  tri(a, b, c, at, bt) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let nx = ab[1] * ac[2] - ab[2] * ac[1], ny = ab[2] * ac[0] - ab[0] * ac[2], nz = ab[0] * ac[1] - ab[1] * ac[0];
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const au = (p) => Math.abs(nx) > 0.5 ? p[2] : p[0];
    const i0 = this.vert(a[0], a[1], a[2], nx, ny, nz, au(a), a[1], at, bt);
    const i1 = this.vert(b[0], b[1], b[2], nx, ny, nz, au(b), b[1], at, bt);
    const i2 = this.vert(c[0], c[1], c[2], nx, ny, nz, au(c), c[1], at, bt);
    this.i.push(i0, i1, i2);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aData', new THREE.Float32BufferAttribute(this.a, 4));
    g.setAttribute('aData2', new THREE.Float32BufferAttribute(this.b, 4));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

function addTower(g, t, r) {
  const at = [t.bay, t.h, t.seed, 0];
  const bt = [t.lit, t.ribbon, t.crown, t.kind];
  const atE = [t.bay, t.h, t.seed, 1];
  const atW = [t.bay, t.h, t.seed, 2];
  const fins = (cx, y0, cz, w, d, h) => {
    if (!t.hero) return;
    const th = 0.35;
    const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [sx, sz] of cs) g.box(cx + sx * (w / 2 - th / 2), y0 + h / 2, cz + sz * (d / 2 - th / 2), th, h, th, atE, bt);
  };
  const form = t.form;
  if (form === 0) {
    const steps = 3 + ((t.seed * 2) | 0);
    let cw = t.w, cd = t.d, y = 0;
    for (let s = 0; s < steps; s++) {
      const sh = t.h / steps;
      g.box(t.x, y + sh / 2, t.z, cw, sh, cd, at, bt);
      fins(t.x, y, t.z, cw, cd, sh);
      y += sh; cw *= 0.8; cd *= 0.8;
    }
  } else if (form === 1) {
    g.frustum(t.x, 0, t.z, t.w, t.d, t.w * 0.6, t.d * 0.6, t.h, at, bt);
    fins(t.x, 0, t.z, t.w, t.d, t.h);
  } else if (form === 2) {
    const off = t.w * 0.32;
    g.box(t.x - off, t.h / 2, t.z, t.w * 0.42, t.h, t.d, at, bt);
    g.box(t.x + off, t.h / 2, t.z, t.w * 0.42, t.h, t.d, at, bt);
    fins(t.x - off, 0, t.z, t.w * 0.42, t.d, t.h);
    fins(t.x + off, 0, t.z, t.w * 0.42, t.d, t.h);
    for (let b = 1; b <= 3; b++) g.box(t.x, t.h * b / 4, t.z, t.w * 0.95, 1.2, t.d * 0.5, at, bt);
  } else if (form === 3) {
    g.cyl(t.x, 0, t.z, t.w * 0.5, t.w * 0.42, t.h, 16, at, bt, { slant: t.h * 0.16, phase: t.seed * 6.28 });
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * Math.PI * 2 + t.seed;
      g.box(t.x + Math.cos(a) * t.w * 0.5, t.h / 2, t.z + Math.sin(a) * t.w * 0.5, 0.3, t.h, 0.3, atE, bt);
    }
  } else if (form === 4) {
    g.cyl(t.x, 0, t.z, t.w * 0.32, t.w * 0.22, t.h * 0.72, 12, at, bt);
    g.cyl(t.x, t.h * 0.72, t.z, t.w * 0.1, 0.02, t.h * 0.28, 8, at, bt);
    g.box(t.x, t.h + 0.4, t.z, 0.7, 0.7, 0.7, atW, bt);
  } else {
    g.box(t.x, t.h / 2, t.z, t.w, t.h, t.d, at, bt);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      g.box(t.x + Math.cos(a) * t.w * 0.55, t.h * 0.45, t.z + Math.sin(a) * t.d * 0.55, 1.1, t.h * 0.9, 1.1, atE, bt);
    }
  }
  if (r.chance(0.3)) {
    g.box(t.x, t.h + 3, t.z, 0.7, 6, 0.7, atE, bt);
    g.box(t.x + t.w * 0.3, t.h + 6, t.z, t.w * 0.8, 0.45, 0.45, atE, bt);
  }
  if (r.chance(0.25)) g.cyl(t.x, t.h, t.z, 2.6, 2.6, 0.4, 12, at, bt);
  if (t.seed < 0.14) g.box(t.x, t.h + 0.5, t.z, 0.8, 0.8, 0.8, atW, bt);
  if (t.hero) {
    g.box(t.x, t.h + 1.2, t.z, 0.5, 2.4, 0.5, atE, bt);
    g.box(t.x, t.h + 2.6, t.z, 0.7, 0.7, 0.7, atW, bt);
  }
}

function buildAdGeometry(ads) {
  const pos = [], nor = [], uv = [], rect = [], sed = [], idx = []; let v = 0;
  for (const ad of ads) {
    const base = v;
    const cs = [ad.a, ad.b, ad.c, ad.d];
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let k = 0; k < 4; k++) {
      pos.push(cs[k][0], cs[k][1], cs[k][2]);
      nor.push(ad.n[0], ad.n[1], ad.n[2]);
      uv.push(uvs[k][0], uvs[k][1]);
      rect.push(ad.rect[0], ad.rect[1], ad.rect[2], ad.rect[3]);
      sed.push(ad.seed); v++;
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aRect', new THREE.Float32BufferAttribute(rect, 4));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(sed, 1));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}





function buildTraffic(r) {
  const pos = [], lane = [], side = [], idx = []; let v = 0;
  for (let k = 0; k < 60; k++) {
    const ln = k % 5, phase = r(), speed = r.range(0.008, 0.02), yOff = r.range(-6, 6);
    for (const sd of [1, -1]) {
      const base = v, cs = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
      for (const c of cs) { pos.push(c[0], c[1], 0); lane.push(ln, phase, speed, yOff); side.push(sd); v++; }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aLane', new THREE.Float32BufferAttribute(lane, 4));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}

// ---------- shaders ----------
const towerVert = `
in vec4 aData;
in vec4 aData2;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out vec4 vData;
out vec4 vData2;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  vData = aData;
  vData2 = aData2;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const towerFrag = GLSL_MATH + '\n' + GLSL_FOG + `
uniform float uTime;
uniform float uMirror;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in vec4 vData;
in vec4 vData2;
out vec4 outColor;
void main(){
  vec3 n = normalize(vNormal);
  float side = 1.0 - abs(n.y);
  float bay = vData.x;
  float height = vData.y;
  float seed = vData.z;
  float edge = vData.w;
  float litRatio = vData2.x;
  float ribbon = vData2.y;
  float crownY = vData2.z;
  vec3 col = vec3(0.010, 0.012, 0.026);
  float panel = 0.5 + 0.5 * sin(vUv.x * 0.7 + seed * 6.283);
  col *= 0.7 + 0.3 * panel;
  col += vec3(0.004, 0.005, 0.010) * vnoise(vWorld.xz * 0.05 + seed);
  float low = 1.0 - smoothstep(0.0, 30.0, vWorld.y);
  col += vec3(0.9, 0.35, 0.5) * low * 0.035;
  col += vec3(0.1, 0.2, 0.4) * (1.0 - smoothstep(0.0, 12.0, vWorld.y)) * 0.02;
  float endT = step(105.0, vWorld.x);
  col *= 1.0 + 0.5 * endT;
  col += vec3(0.32, 0.22, 0.30) * exp(-max(vWorld.y, 0.0) * 0.05) * (0.30 + 0.55 * endT);
  if (side > 0.5) {
    float floorH = 3.2;
    vec2 cell = vec2(vUv.x / 1.2, vWorld.y / floorH);
    vec2 id = floor(cell);
    vec2 f = fract(cell);
    vec2 fw = fwidth(cell);
    float aa = max(fw.x, fw.y);
    float mx = smoothstep(0.06, 0.06 + aa * 0.6, f.x) * (1.0 - smoothstep(0.94 - aa * 0.6, 0.94, f.x));
    float my = smoothstep(0.20, 0.20 + aa * 0.6, f.y) * (1.0 - smoothstep(0.64 - aa * 0.6, 0.64, f.y));
    float win = mx * my;
    float fade = 1.0 - smoothstep(0.35, 1.1, max(fw.x, fw.y));
    float h1 = hash21(id + seed * 17.0);
    float floorC = step(hash21(vec2(id.y, seed * 13.0)), 0.30);
    float stripC = step(hash21(vec2(id.x, seed * 7.0)), 0.18);
    float lit = max(max(floorC, stripC) * step(h1, 0.85), step(h1, 0.05));
    float hc = hash21(id * 1.37 + seed * 7.0);
    vec3 warm = vec3(1.0, 0.72, 0.42);
    vec3 cool = vec3(0.62, 0.78, 1.0);
    vec3 wcol = mix(warm, cool, step(0.5, hash21(id + 3.1)));
    float rad = (0.2 + 0.8 * hash21(id + 9.2)) * 1.8;
    if (hc > 0.965) rad = (1.5 + 0.5 * hash21(id + 4.4)) * 1.8;
    if (hc > 0.94) wcol = vec3(0.15, 0.85, 1.0);
    else if (hc > 0.87) wcol = vec3(1.0, 0.18, 0.5);
    float sideDim = 0.55 + 0.45 * step(0.5, abs(n.z));
    float endBoost = 1.0 + 0.9 * step(105.0, vWorld.x);
    vec3 winCol = wcol * rad * lit * sideDim * endBoost;
    vec3 avgWin = vec3(0.55, 0.60, 0.72) * 0.35 * 1.8 * sideDim * endBoost;
    vec3 detail = winCol * win;
    vec3 avg = avgWin * 0.5;
    col += mix(avg, detail, fade);
  }
  if (edge > 0.5 && edge < 1.5) {
    vec3 edgeCol = mix(vec3(0.1, 0.7, 1.0), vec3(1.0, 0.2, 0.6), step(0.5, hash11(seed * 5.0)));
    float pulse = 0.7 + 0.3 * sin(uTime * 0.8 + vWorld.y * 0.05 + seed * 6.283);
    col = edgeCol * pulse * 1.5;
    col += edgeCol * smoothstep(crownY - 10.0, crownY, vWorld.y) * 0.8;
  }
  if (edge > 1.5) {
    float pulse = 0.5 + 0.5 * sin(uTime * 2.618 + seed * 6.283);
    col = vec3(1.0, 0.05, 0.05) * pulse * 2.5;
  }
  if (edge < 1.5) {
    float crown = smoothstep(crownY - 6.0, crownY, vWorld.y);
    vec3 crownCol = mix(vec3(0.2, 0.8, 1.0), vec3(1.0, 0.3, 0.7), step(0.5, hash11(seed * 9.0)));
    col += crownCol * crown * 0.6;
    float top = smoothstep(height - 2.0, height, vWorld.y);
    col += vec3(0.8, 0.9, 1.0) * top * 0.5;
  }
  if (uMirror > 0.5) col = applyFog(col, vWorld);
  outColor = vec4(col, 1.0);
}
`;

const adVert = `
in vec4 aRect;
in float aSeed;
out vec2 vUv;
out vec4 vRect;
out float vSeed;
out vec3 vWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vUv = uv;
  vRect = aRect;
  vSeed = aSeed;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const adFrag = GLSL_MATH + '\n' + GLSL_FOG + `
uniform sampler2D tAtlas;
uniform float uTime;
uniform float uMirror;
in vec2 vUv;
in vec4 vRect;
in float vSeed;
in vec3 vWorld;
out vec4 outColor;
void main(){
  vec2 auv = mix(vRect.xy, vRect.zw, vUv);
  vec4 tex = texture(tAtlas, auv);
  float scan = 0.85 + 0.15 * sin(vUv.y * 700.0 + uTime * 2.5);
  float br = 0.8 + 0.2 * sin(uTime * 0.4 + vSeed * 6.283);
  float emit = 5.0 + 3.0 * vSeed;
  vec3 col = tex.rgb * emit * scan * br;
  float bar = exp(-pow(fract(vUv.x * 0.5 + uTime * 0.07 + vSeed) - 0.5, 2.0) * 60.0);
  col += tex.rgb * bar * 3.0;
  float gl = step(0.96, hash21(vec2(floor(uTime * 3.0), vSeed * 91.0)));
  col = mix(col, col.gbr * 1.6 + 0.2, gl * 0.6);
  if (uMirror > 0.5) col = applyFog(col, vWorld);
  outColor = vec4(col, tex.a);
}
`;

// Hologram koi: the real fish model, bent slowly in the vertex shader.
const holoVert = `
uniform float uTime;
in float aPart;
in vec2 aData;
out vec3 vWorld;
out vec3 vNormalW;
out vec3 vLocal;
out float vPart;
void main(){
  vec3 p = position;
  float s = clamp((${HEAD_Z.toFixed(3)} - p.z) / ${BODY_LEN.toFixed(3)}, 0.0, 1.0);
  float omega = 6.2831853 / 3.4;
  float wave = sin(s * 5.2 - uTime * omega);
  p.x += (0.012 + 0.070 * pow(s, 1.7)) * wave;
  if (aPart > 0.5 && aPart < 4.5) {
    float v = aData.x;
    p.x += 0.020 * v * sin(uTime * 1.6 + p.z * 6.0 + aPart);
    p.y += 0.008 * v * sin(uTime * 1.1 + p.z * 4.0);
  }
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vLocal = position;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const holoFrag = GLSL_MATH + `
uniform float uTime;
in vec3 vWorld;
in vec3 vNormalW;
in vec3 vLocal;
in float vPart;
out vec4 outColor;
float blobMask(float s, float y, float cs, float cy, float rs, float ry){
  vec2 d = vec2((s - cs) / rs, (y - cy) / ry);
  float dist = length(d);
  float edge = 0.70 + 0.55 * fbm(vec2(s * 9.0, y * 34.0) + cs * 17.0);
  return 1.0 - smoothstep(edge - 0.18, edge + 0.18, dist);
}
void main(){
  vec3 N = normalize(vNormalW);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = max(dot(N, V), 0.0);
  vec3 p = vLocal;
  float s = clamp((${HEAD_Z.toFixed(3)} - p.z) / ${BODY_LEN.toFixed(3)}, 0.0, 1.0);
  // one patch on the head, four down the body, wrapping the flanks to the belly
  float kohaku = 0.0;
  kohaku = max(kohaku, blobMask(s, p.y, 0.07, 0.020, 0.085, 0.085));
  kohaku = max(kohaku, blobMask(s, p.y, 0.27, 0.015, 0.080, 0.090));
  kohaku = max(kohaku, blobMask(s, p.y, 0.46, 0.020, 0.085, 0.085));
  kohaku = max(kohaku, blobMask(s, p.y, 0.65, 0.010, 0.080, 0.090));
  kohaku = max(kohaku, blobMask(s, p.y, 0.84, 0.015, 0.075, 0.085));
  kohaku *= smoothstep(-0.075, -0.050, p.y);
  kohaku = clamp(kohaku, 0.0, 1.0);
  vec3 base = vec3(0.55, 0.92, 1.0) * 0.75;
  vec3 orange = vec3(1.0, 0.16, 0.03) * 1.9;
  vec3 col = mix(base, orange, kohaku);
  float rim = pow(1.0 - ndv, 2.0);
  col += vec3(0.30, 0.70, 1.0) * rim * 0.96;
  // dark round eye with a bright ring on both sides of the head
  float sideMask = smoothstep(0.012, 0.030, abs(p.x));
  float ed = length(vec2(p.y - 0.030, p.z - (${HEAD_Z.toFixed(3)} - 0.075)));
  float eyeDark = (1.0 - smoothstep(0.0115, 0.0140, ed)) * sideMask;
  float eyeRing = smoothstep(0.0130, 0.0145, ed) * (1.0 - smoothstep(0.0170, 0.0195, ed)) * sideMask;
  col = mix(col, vec3(0.01, 0.01, 0.02), eyeDark);
  col += vec3(0.7, 0.95, 1.0) * eyeRing * 1.4;
  // fine rays on fins and tail, 30 % contrast
  float fin = (vPart > 0.5 && vPart < 4.5) ? 1.0 : 0.0;
  float ray = 0.5 + 0.5 * sin(vLocal.z * 62.0 + vLocal.y * 24.0 + vLocal.x * 8.0);
  col *= 1.0 - 0.30 * fin * ray;
  col *= 1.0 - 0.25 * (0.5 + 0.5 * cos(vWorld.y * 17.952));
  outColor = vec4(col, mix(1.0, 0.5, fin));
}
`;



const trafficVert = `
uniform float uTime;
uniform vec3 uCam;
uniform vec2 uRes;
in vec4 aLane;
in float aSide;
out vec3 vColor;
vec3 laneA(int i){
  if (i == 0) return vec3(70.0, 55.0, -90.0);
  if (i == 1) return vec3(50.0, 95.0, -120.0);
  if (i == 2) return vec3(90.0, 120.0, -60.0);
  if (i == 3) return vec3(60.0, 45.0, -30.0);
  return vec3(110.0, 140.0, 20.0);
}
vec3 laneB(int i){
  if (i == 0) return vec3(300.0, 80.0, 30.0);
  if (i == 1) return vec3(280.0, 65.0, 60.0);
  if (i == 2) return vec3(320.0, 100.0, -20.0);
  if (i == 3) return vec3(290.0, 70.0, -100.0);
  return vec3(330.0, 110.0, 50.0);
}
void main(){
  int i = int(aLane.x + 0.5);
  float s = fract(aLane.y + uTime * aLane.z);
  vec3 a = laneA(i);
  vec3 b = laneB(i);
  vec3 dir = normalize(b - a);
  vec3 p = mix(a, b, s);
  p.y += sin(s * 6.283 + uTime * 0.1 + aLane.x) * 4.0 + aLane.w;
  p += dir * aSide * 1.5;
  float dist = length(p - uCam);
  float worldPerPx = 2.0 * dist / (projectionMatrix[1][1] * uRes.y);
  float size = max(1.3 * worldPerPx, 0.05);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = p + right * position.x * size + up * position.y * size;
  vColor = (aSide > 0.0) ? vec3(1.0, 0.95, 0.9) : vec3(1.0, 0.1, 0.08);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
const trafficFrag = `
in vec3 vColor;
out vec4 outColor;
void main(){
  outColor = vec4(vColor * 2.5, 1.0);
}
`;

const skyVert = `
out vec3 vDir;
void main(){
  float tanF = 1.0 / projectionMatrix[1][1];
  float aspect = projectionMatrix[1][1] / projectionMatrix[0][0];
  vec3 vd = normalize(vec3(position.x * tanF * aspect, position.y * tanF, -1.0));
  vDir = normalize((vec4(vd, 0.0) * viewMatrix).xyz);
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;
const skyFrag = GLSL_MATH + `
uniform float uTime;
in vec3 vDir;
out vec4 outColor;
void main(){
  vec3 dir = normalize(vDir);
  float h = exp(-abs(dir.y) * 5.0);
  vec3 col = vec3(0.008, 0.009, 0.018);
  col += vec3(0.022, 0.012, 0.034) * h;
  float warm = smoothstep(0.2, 1.0, dir.x) * h;
  col += vec3(0.09, 0.035, 0.02) * warm;
  vec2 cuv = dir.xz / (abs(dir.y) + 0.18);
  float cl = fbm(cuv * 1.4 + vec2(uTime * 0.004, uTime * 0.002));
  float cloud = smoothstep(0.45, 0.78, cl) * smoothstep(0.0, 0.25, dir.y);
  vec3 cloudCol = mix(vec3(0.018, 0.02, 0.04), vec3(0.10, 0.05, 0.13), h);
  col = mix(col, cloudCol, cloud * 0.75);
  float ang = atan(dir.z, dir.x);
  float b1 = pow(max(0.0, cos(ang - (0.6 + sin(uTime * 0.03) * 0.4))), 300.0);
  float b2 = pow(max(0.0, cos(ang - (2.4 + cos(uTime * 0.025) * 0.5))), 300.0);
  float bf = smoothstep(0.0, 0.3, dir.y) * (1.0 - smoothstep(0.5, 0.9, dir.y));
  col += vec3(0.4, 0.5, 0.7) * (b1 + b2) * bf * 0.10;
  outColor = vec4(col, 1.0);
}
`;

// ---------- build ----------
export function build(ctx) {
  const { atlas } = ctx;
  const r = rng(90210);
  const towers = [];
  const mk = (x, z, h) => ({
    x, z, w: r.range(12, 26), d: r.range(12, 26), h,
    form: r.int(0, 5), seed: r(), bay: r.range(1.6, 3.0),
    lit: r.range(0.12, 0.35), ribbon: r.chance(0.3) ? 1 : 0,
    crown: h - r.range(2, 8), kind: 0, hero: false
  });
  for (let row = 0; row < 5; row++) for (let col = 0; col < 6; col++) {
    const x = -110 + col * 42 + r.range(-10, 10);
    const z = -42 - row * 30 + r.range(-7, 7);
    towers.push(mk(x, z, r.range(50, 140) * (1 + row * 0.12)));
  }
  for (let i = 0; i < 10; i++) { const t = mk(r.range(115, 290), r.range(-100, 60), r.range(60, 180)); t.hero = i % 3 === 0; towers.push(t); }
  towers[9].hero = true; towers[22].hero = true;
  towers.push({ x: 150, z: -20, w: 16, d: 16, h: 260, form: 4, seed: r(), bay: r.range(1.6, 3), lit: r.range(0.12, 0.35), ribbon: 0, crown: 252, kind: 4, hero: true });
  towers.push({ x: 205, z: -45, w: 24, d: 20, h: 220, form: 0, seed: r(), bay: r.range(1.6, 3), lit: r.range(0.12, 0.35), ribbon: 1, crown: 212, kind: 0, hero: true });
  towers.push({ x: 255, z: 15, w: 22, d: 22, h: 195, form: 1, seed: r(), bay: r.range(1.6, 3), lit: r.range(0.12, 0.35), ribbon: 0, crown: 188, kind: 1, hero: true });
  for (let i = 0; i < 3; i++) towers.push(mk(r.range(-120, 160), r.range(-190, -40), r.range(80, 170)));

  const tg = new Geo();
  for (const t of towers) addTower(tg, t, r);
  const towerGeom = tg.build();
  const towerMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: uniforms(),
    vertexShader: towerVert, fragmentShader: towerFrag
  });
  const towerMesh = new THREE.Mesh(towerGeom, towerMat);
  towerMesh.name = 'skyline-towers'; towerMesh.frustumCulled = false;

  // ad screens on tower faces
  const names = ['bb_city', 'bb_wave', 'bb_eye', 'bb_future', 'bb_travel', 'bb_sake', 'bb_drink'];
  const heroes = towers.filter(t => t.hero);
  const ads = [];
  for (let i = 0; i < 5; i++) {
    const t = heroes[(i * 2 + 1) % heroes.length];
    const rect = atlas.rects[names[i]];
    const aspect = rect.aspect, seed = r();
    let a, b, c, d, n;
    if (t.z < -36) {
      const w = Math.min(r.range(14, 22), t.w * 0.9), h = w / aspect, yc = t.h * 0.55, zf = t.z + t.d / 2 + 0.3;
      a = [t.x - w / 2, yc - h / 2, zf]; b = [t.x + w / 2, yc - h / 2, zf];
      c = [t.x + w / 2, yc + h / 2, zf]; d = [t.x - w / 2, yc + h / 2, zf]; n = [0, 0, 1];
    } else {
      const w = Math.min(r.range(14, 22), t.d * 0.9), h = w / aspect, yc = t.h * 0.55, xf = t.x - t.w / 2 - 0.3;
      a = [xf, yc - h / 2, t.z - w / 2]; b = [xf, yc - h / 2, t.z + w / 2];
      c = [xf, yc + h / 2, t.z + w / 2]; d = [xf, yc + h / 2, t.z - w / 2]; n = [-1, 0, 0];
    }
    ads.push({ a, b, c, d, n, rect: [rect.u0, rect.v0, rect.u1, rect.v1], seed });
  }
  const adGeom = buildAdGeometry(ads);
  const adMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: uniforms(),
    vertexShader: adVert, fragmentShader: adFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const adMesh = new THREE.Mesh(adGeom, adMat);
  adMesh.name = 'skyline-ads'; adMesh.frustumCulled = false;

  // hologram koi: the real fish model, 17 m long, additive and depth-tested
  const koiGeom = buildGeometry();
  const koiMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: uniforms(),
    vertexShader: holoVert, fragmentShader: holoFrag,
    transparent: true, depthTest: true, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const koi = new THREE.Mesh(koiGeom, koiMat);
  koi.scale.setScalar(21);
  koi.name = 'hologram-koi'; koi.userData.moves = true; koi.frustumCulled = false;

  // flying traffic
  const trafficGeom = buildTraffic(r);
  const trafficMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: uniforms(),
    vertexShader: trafficVert, fragmentShader: trafficFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const traffic = new THREE.Mesh(trafficGeom, trafficMat);
  traffic.name = 'skyline-traffic'; traffic.frustumCulled = false;

  // sky dome (full-screen far quad, drawn first)
  const skyGeom = new THREE.PlaneGeometry(2, 2);
  const skyMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: uniforms(),
    vertexShader: skyVert, fragmentShader: skyFrag,
    depthTest: false, depthWrite: false, side: THREE.DoubleSide
  });
  const sky = new THREE.Mesh(skyGeom, skyMat);
  sky.name = 'skyline-sky'; sky.frustumCulled = false; sky.renderOrder = -1000;

  const meshes = [sky, towerMesh, adMesh, koi, traffic];
  return {
    meshes,
    update(t, camera) {
      // one slow ellipse above the canal, broadside to the final camera
      koi.visible = t >= 28;
      const a = t * 0.10472 + 0.314;
      koi.position.set(66 + 14 * Math.sin(a), 19 + 1.2 * Math.sin(a * 0.7), -10 + 9 * Math.cos(a));
      const yaw = Math.atan2(14 * Math.cos(a), -9 * Math.sin(a));
      koi.rotation.set(0, yaw, 0.8, 'YZX');
    }
  };
}
