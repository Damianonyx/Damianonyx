import * as THREE from 'three';
import { rng } from './util.js';
import { uniforms, GLSL_MATH, GLSL_FOG } from './shared.js';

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
    for (let k = 1; k <= 4; k++) g.cyl(t.x, t.h * 0.72 * k / 5, t.z, t.w * 0.5, t.w * 0.5, 0.9, 16, atE, bt);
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

function makeKoi() {
  const prof = [[-17, 0.15], [-14, 0.5], [-10, 1.2], [-6, 2.2], [-2, 3.0], [2, 3.2], [6, 2.8], [10, 2.0], [13, 1.2], [15, 0.7], [17, 0.2]];
  const M = 16, pos = [], uv = [], part = [], idx = []; let v = 0;
  for (let i = 0; i < prof.length; i++) {
    const [x, rr] = prof[i];
    for (let j = 0; j <= M; j++) {
      const a = j / M * Math.PI * 2;
      pos.push(x, Math.cos(a) * rr * 1.1, Math.sin(a) * rr * 0.8);
      uv.push(i / (prof.length - 1), j / M); part.push(0); v++;
    }
  }
  const ring = M + 1;
  for (let i = 0; i < prof.length - 1; i++) for (let j = 0; j < M; j++) {
    const a = i * ring + j, b = a + 1, c = a + ring + 1, d = a + ring;
    idx.push(a, b, c, a, c, d);
  }
  const fin = (verts, uvs) => {
    const base = v;
    for (let k = 0; k < verts.length; k++) { pos.push(...verts[k]); uv.push(...uvs[k]); part.push(1); v++; }
    for (let k = 1; k < verts.length - 1; k++) idx.push(base, base + k, base + k + 1);
  };
  fin([[-17, 0, 0], [-21, 2.5, 0], [-21, -2.5, 0]], [[0, 0], [0.1, 0.5], [0.1, 0.5]]);
  fin([[-6, 3.0, 0], [2, 3.4, 0], [0, 6.5, 0]], [[0.3, 0], [0.6, 0], [0.45, 0.5]]);
  fin([[4, 0, 2.2], [8, 0, 2.0], [6, -2.5, 4.5]], [[0.5, 0], [0.7, 0], [0.6, 0.5]]);
  fin([[4, 0, -2.2], [8, 0, -2.0], [6, -2.5, -4.5]], [[0.5, 0], [0.7, 0], [0.6, 0.5]]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

function makeKanjiRing(R, H, na, nu) {
  const pos = [], nor = [], uv = [], idx = []; let v = 0;
  for (let i = 0; i < na; i++) for (let j = 0; j < nu; j++) {
    const a0 = i / na * Math.PI * 2, a1 = (i + 1) / na * Math.PI * 2;
    const y0 = j / nu * H, y1 = (j + 1) / nu * H;
    const p00 = [R * Math.cos(a0), y0, R * Math.sin(a0)], p10 = [R * Math.cos(a1), y0, R * Math.sin(a1)];
    const p11 = [R * Math.cos(a1), y1, R * Math.sin(a1)], p01 = [R * Math.cos(a0), y1, R * Math.sin(a0)];
    const n0 = [Math.cos(a0), 0, Math.sin(a0)];
    const base = v, cs = [p00, p10, p11, p01], uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let k = 0; k < 4; k++) { pos.push(...cs[k]); nor.push(...n0); uv.push(...uvs[k]); v++; }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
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
  if (side > 0.5) {
    float floorH = 3.4;
    vec2 cell = vec2(vUv.x / bay, vWorld.y / floorH);
    vec2 id = floor(cell);
    vec2 f = fract(cell);
    vec2 fw = fwidth(cell);
    float aa = max(fw.x, fw.y);
    float mx = smoothstep(0.20, 0.20 + aa * 0.6, f.x) * (1.0 - smoothstep(0.80 - aa * 0.6, 0.80, f.x));
    float my = smoothstep(0.28, 0.28 + aa * 0.6, f.y) * (1.0 - smoothstep(0.72 - aa * 0.6, 0.72, f.y));
    float win = mx * my;
    float fade = 1.0 - smoothstep(0.35, 1.1, max(fw.x, fw.y));
    float h1 = hash21(id + seed * 17.0);
    float h2 = hash21(vec2(floor(id.x / 5.0), floor(id.y / 3.0)) + seed * 31.0);
    float thr = litRatio * (0.35 + 0.65 * h2);
    float lit = step(h1, thr);
    float floorLit = step(hash21(vec2(id.y, seed * 13.0)), 0.12);
    lit = max(lit, floorLit * 0.85);
    float rib = step(0.5, ribbon) * (1.0 - step(0.5, fract(id.y / 5.0)));
    lit = max(lit, rib * 0.9);
    float hc = hash21(id * 1.37 + seed * 7.0);
    vec3 warm = vec3(1.0, 0.72, 0.42);
    vec3 cool = vec3(0.62, 0.78, 1.0);
    vec3 wcol = mix(warm, cool, step(0.5, hash21(id + 3.1)));
    float rad = 0.2 + 0.8 * hash21(id + 9.2);
    if (hc > 0.965) rad = 1.5 + 0.5 * hash21(id + 4.4);
    if (hc > 0.94) wcol = vec3(0.15, 0.85, 1.0);
    else if (hc > 0.87) wcol = vec3(1.0, 0.18, 0.5);
    vec3 winCol = wcol * rad * lit;
    vec3 avgWin = vec3(0.55, 0.60, 0.72) * litRatio * 0.35;
    vec3 detail = winCol * win;
    vec3 avg = avgWin * 0.5;
    col += mix(avg, detail, fade);
  }
  if (edge > 0.5 && edge < 1.5) {
    vec3 edgeCol = mix(vec3(0.1, 0.7, 1.0), vec3(1.0, 0.2, 0.6), step(0.5, hash11(seed * 5.0)));
    float pulse = 0.7 + 0.3 * sin(uTime * 0.8 + vWorld.y * 0.05 + seed * 6.283);
    col = edgeCol * pulse * 1.2;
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
  float emit = 1.2 + 0.8 * vSeed;
  vec3 col = tex.rgb * emit * scan * br;
  if (uMirror > 0.5) col = applyFog(col, vWorld);
  outColor = vec4(col, tex.a);
}
`;

const koiVert = `
uniform float uTime;
in float aPart;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out float vPart;
void main(){
  vec3 p = position;
  float x = p.x;
  float t = uTime;
  float wave = sin(x * 0.25 - t * 1.5) * 0.6;
  p.z += wave * (0.3 + 0.7 * smoothstep(-17.0, 17.0, x));
  if (aPart > 0.5) {
    float amp = 1.5;
    p.y += sin(t * 2.0 + x * 0.4) * amp * (0.5 + 0.5 * sin(x * 0.3));
    p.z += cos(t * 1.7 + x * 0.3) * amp * 0.5;
  }
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const koiFrag = GLSL_MATH + `
uniform vec3 uCam;
uniform float uTime;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in float vPart;
out vec4 outColor;
void main(){
  vec3 V = normalize(uCam - vWorld);
  vec3 N = normalize(vNormal);
  float fres = pow(1.0 - abs(dot(N, V)), 2.0);
  vec3 cyan = vec3(0.15, 0.85, 1.0);
  vec3 magenta = vec3(1.0, 0.2, 0.6);
  vec3 col = mix(cyan, magenta, vUv.x);
  col *= (0.10 + 0.25 * fres) * (0.8 + 0.2 * sin(vUv.y * 180.0 + uTime * 3.0));
  float n = fbm(vWorld.xz * 0.08 + vec2(uTime * 0.02, 0.0));
  float alpha = smoothstep(0.25, 0.65, n) * (0.30 + 0.40 * fres);
  alpha *= exp(-length(uCam - vWorld) * 0.006);
  outColor = vec4(col, alpha);
}
`;

const kanjiVert = `
out vec2 vUv;
out vec3 vWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const kanjiFrag = GLSL_MATH + '\n' + GLSL_FOG + `
uniform sampler2D tAtlas;
uniform vec4 uRect;
uniform float uTime;
uniform float uMirror;
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
void main(){
  vec2 auv = mix(uRect.xy, uRect.zw, vUv);
  vec4 tex = texture(tAtlas, auv);
  float scan = 0.8 + 0.2 * sin(vUv.y * 300.0 + uTime * 2.0);
  vec3 col = tex.rgb * vec3(0.3, 0.8, 1.0) * 0.35 * scan;
  float a = tex.a * 0.5 * exp(-length(uCam - vWorld) * 0.006);
  if (uMirror > 0.5) col = applyFog(col, vWorld);
  outColor = vec4(col, a);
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
    crown: h - r.range(2, 8), kind: 0
  });
  for (let row = 0; row < 5; row++) for (let col = 0; col < 6; col++) {
    const x = -110 + col * 42 + r.range(-10, 10);
    const z = -42 - row * 30 + r.range(-7, 7);
    towers.push(mk(x, z, r.range(50, 140) * (1 + row * 0.12)));
  }
  for (let i = 0; i < 10; i++) towers.push(mk(r.range(115, 290), r.range(-100, 60), r.range(60, 180)));
  towers.push({ x: 150, z: -20, w: 16, d: 16, h: 260, form: 4, seed: r(), bay: r.range(1.6, 3), lit: r.range(0.12, 0.35), ribbon: 0, crown: 252, kind: 4 });
  towers.push({ x: 205, z: -45, w: 24, d: 20, h: 220, form: 0, seed: r(), bay: r.range(1.6, 3), lit: r.range(0.12, 0.35), ribbon: 1, crown: 212, kind: 0 });
  towers.push({ x: 255, z: 15, w: 22, d: 22, h: 195, form: 1, seed: r(), bay: r.range(1.6, 3), lit: r.range(0.12, 0.35), ribbon: 0, crown: 188, kind: 1 });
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
  const picks = [2, 8, 15, 22, 30, 36, 42];
  const ads = [];
  for (let i = 0; i < 7; i++) {
    const t = towers[picks[i] % towers.length];
    const rect = atlas.rects[names[i]];
    const aspect = rect.aspect, seed = r();
    let a, b, c, d, n;
    if (t.z < -36) {
      const w = Math.min(t.w * 0.85, 40), h = w / aspect, yc = t.h * 0.55, zf = t.z + t.d / 2 + 0.3;
      a = [t.x - w / 2, yc - h / 2, zf]; b = [t.x + w / 2, yc - h / 2, zf];
      c = [t.x + w / 2, yc + h / 2, zf]; d = [t.x - w / 2, yc + h / 2, zf]; n = [0, 0, 1];
    } else {
      const w = Math.min(t.d * 0.85, 40), h = w / aspect, yc = t.h * 0.55, xf = t.x - t.w / 2 - 0.3;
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

  // hologram koi
  const koiGeom = makeKoi();
  const koiMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: uniforms(),
    vertexShader: koiVert, fragmentShader: koiFrag,
    transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const koi = new THREE.Mesh(koiGeom, koiMat);
  koi.scale.setScalar(0.9);
  koi.name = 'hologram-koi'; koi.frustumCulled = false;

  // rotating kanji ring around the needle tower
  const rr = atlas.rects['n_rain'];
  const kanjiGeom = makeKanjiRing(14, 90, 10, 10);
  const kanjiMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...uniforms(), uRect: { value: new THREE.Vector4(rr.u0, rr.v0, rr.u1, rr.v1) } },
    vertexShader: kanjiVert, fragmentShader: kanjiFrag,
    transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const kanji = new THREE.Mesh(kanjiGeom, kanjiMat);
  kanji.name = 'hologram-kanji'; kanji.frustumCulled = false;
  kanji.position.set(150, 110, -20);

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

  const meshes = [sky, towerMesh, adMesh, koi, kanji, traffic];
  return {
    meshes,
    update(t, camera) {
      const a = t * 0.05;
      koi.position.set(118, 46 + Math.sin(a) * 5, -14 + Math.cos(a) * 14);
      koi.rotation.set(0, Math.PI / 2 + Math.sin(a * 0.7) * 0.12, 0);
      kanji.rotation.y = t * 0.05;
    }
  };
}
