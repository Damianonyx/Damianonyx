import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* ============================================================
   MIAMI VELOCITY — hero mid-engine supercar
   Geometry built once, cached at module level, shared by all cars.
   Only paint / number / brake / boost / reverse materials differ.
   ============================================================ */

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------- monotone-ish Catmull-Rom over [z, value] tables ---------- */
function interp(z, keys) {
  const n = keys.length;
  if (z <= keys[0][0]) return keys[0][1];
  if (z >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (i < n - 1 && keys[i + 1][0] < z) i++;
  const z0 = keys[i][0], v0 = keys[i][1];
  const z1 = keys[i + 1][0], v1 = keys[i + 1][1];
  const t = (z - z0) / (z1 - z0);
  const p0 = keys[Math.max(0, i - 1)][1];
  const p1 = v0;
  const p2 = v1;
  const p3 = keys[Math.min(n - 1, i + 2)][1];
  let v = 0.5 * ((2 * p1) + (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  return clamp(v, Math.min(p1, p2), Math.max(p1, p2));
}

/* ---------- body key tables (z from tail -2.27 to nose +2.28) ---------- */
const K = {
  sill: [
    [-2.27, 0.90], [-2.0, 0.92], [-1.32, 0.94], [-0.5, 0.90],
    [0.0, 0.88], [0.5, 0.88], [0.95, 0.90], [1.36, 0.92],
    [1.8, 0.90], [2.28, 0.85]
  ],
  max: [
    [-2.27, 0.96], [-2.0, 0.98], [-1.32, 1.01], [-0.5, 0.98],
    [0.0, 0.95], [0.5, 0.95], [0.95, 0.97], [1.36, 1.00],
    [1.8, 0.98], [2.28, 0.93]
  ],
  shoulder: [
    [-2.27, 0.78], [-2.0, 0.79], [-1.32, 0.80], [-0.5, 0.70],
    [0.0, 0.66], [0.5, 0.66], [0.95, 0.64], [1.36, 0.60],
    [1.8, 0.55], [2.28, 0.45]
  ],
  center: [
    [-2.27, 0.80], [-2.0, 0.84], [-1.35, 0.86], [-0.5, 0.78],
    [0.0, 0.74], [0.5, 0.70], [0.95, 0.66], [1.36, 0.58],
    [1.8, 0.50], [2.28, 0.42]
  ],
  scallop: [
    [-2.27, 0.0], [-2.0, 0.02], [-1.32, 0.04], [-1.0, 0.10],
    [-0.8, 0.12], [-0.5, 0.08], [0.0, 0.05], [0.5, 0.04],
    [0.95, 0.03], [1.36, 0.02], [2.28, 0.0]
  ]
};
const ROOF_Y = [
  [-1.35, 0.86], [-1.0, 0.98], [-0.5, 1.10], [0.05, 1.14],
  [0.5, 0.95], [0.95, 0.66]
];
const CANOPY_W = [
  [-1.35, 0.72], [-1.0, 0.62], [-0.5, 0.55], [0.05, 0.52],
  [0.5, 0.68], [0.95, 0.72]
];

const AXLE_F = 1.36, AXLE_R = -1.32, ARCH_R = 0.385, ARCH_Y = 0.33;
const Y_SILL = 0.13;

/* half-width of the body side at height y for station z */
function sideX(y, z) {
  const ySh = interp(z, K.shoulder);
  const wSill = interp(z, K.sill);
  const wMax = interp(z, K.max);
  const sc = interp(z, K.scallop);
  const v = clamp((y - Y_SILL) / (ySh - Y_SILL), 0, 1);
  return lerp(wSill, wMax, v) - sc * Math.sin(Math.PI * v);
}

/* ---------- small geometry helpers ---------- */
function ensureAttrs(geo) {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) {
    const c = geo.attributes.position.count;
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c * 2), 2));
  }
  if (!geo.attributes.color) {
    const c = geo.attributes.position.count;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c * 3).fill(1), 3));
  }
  return geo;
}
function setGeoColor(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}
function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
function cyl(rt, rb, h, seg) { return new THREE.CylinderGeometry(rt, rb, h, seg); }
function plane(w, h) { return new THREE.PlaneGeometry(w, h); }
function mat4(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4();
  m.compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(sx, sy, sz)
  );
  return m;
}

/* ---------- procedural textures ---------- */
function makeCarbonTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#080808'; g.fillRect(0, 0, 64, 64);
  g.strokeStyle = '#1c1c1c'; g.lineWidth = 2;
  for (let i = 0; i < 64; i += 8) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 64); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(64, i); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeGrilleTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#000000';
  for (let y = 0; y < 128; y += 16) {
    for (let x = 0; x < 128; x += 16) {
      g.beginPath();
      g.moveTo(x + 8, y + 2); g.lineTo(x + 14, y + 8);
      g.lineTo(x + 8, y + 14); g.lineTo(x + 2, y + 8);
      g.closePath(); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function makeScriptTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 128);
  g.font = 'bold 78px Arial';
  g.fillStyle = '#ffffff';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('VELOCITY', 256, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeNumberTexture(number) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 256);
  g.beginPath(); g.arc(128, 128, 120, 0, Math.PI * 2);
  g.fillStyle = '#ffffff'; g.fill();
  g.lineWidth = 10; g.strokeStyle = '#111111'; g.stroke();
  g.font = 'bold 150px Arial';
  g.fillStyle = '#111111';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(number), 128, 134);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ============================================================
   SHARED GEOMETRY BUILD
   ============================================================ */
let SHARED = null;

function buildShared(tex) {
  const parts = {};
  function add(key, geo, matrix) {
    if (matrix) geo.applyMatrix4(matrix);
    ensureAttrs(geo);
    (parts[key] || (parts[key] = [])).push(geo);
  }

  /* ---------------- 1. LOWER BODY SHELL LOFT ---------------- */
  const zMin = -2.27, zMax = 2.28;
  const zList = [];
  const NBASE = 80;
  for (let i = 0; i <= NBASE; i++) zList.push(zMin + (zMax - zMin) * i / NBASE);
  for (const axle of [AXLE_F, AXLE_R]) {
    for (let i = 0; i <= 15; i++) zList.push(axle - 0.4 + 0.8 * i / 15);
  }
  zList.sort((a, b) => a - b);
  const zs = [];
  for (const z of zList) if (zs.length === 0 || z - zs[zs.length - 1] > 1e-4) zs.push(z);

  function halfSection(z) {
    let yStart = Y_SILL;
    for (const axle of [AXLE_F, AXLE_R]) {
      const dz = z - axle;
      if (Math.abs(dz) < ARCH_R) {
        const yArch = ARCH_Y + Math.sqrt(ARCH_R * ARCH_R - dz * dz);
        yStart = Math.max(yStart, yArch);
      }
    }
    const ySh = interp(z, K.shoulder);
    const yC = interp(z, K.center);
    const wSill = interp(z, K.sill);
    const wMax = interp(z, K.max);
    const sc = interp(z, K.scallop);
    const vStart = clamp((yStart - Y_SILL) / (ySh - Y_SILL), 0, 1);
    const NS = 15, NT = 20;
    const pts = [];
    for (let j = 0; j < NS; j++) {
      const v = vStart + (1 - vStart) * j / (NS - 1);
      const y = Y_SILL + (ySh - Y_SILL) * v;
      const x = lerp(wSill, wMax, v) - sc * Math.sin(Math.PI * v);
      pts.push({ x, y });
    }
    for (let k = 1; k < NT; k++) {
      const u = k / (NT - 1);
      const y = ySh + (yC - ySh) * u;
      const x = wMax * Math.pow(1 - Math.pow(u, 3), 1 / 3);
      pts.push({ x, y });
    }
    return pts;
  }

  const nSt = zs.length;
  const nHalf = halfSection(zs[0]).length;
  const nPts = nHalf * 2 - 1;
  const pos = new Float32Array(nSt * nPts * 3);
  const uv = new Float32Array(nSt * nPts * 2);
  const col = new Float32Array(nSt * nPts * 3).fill(1);
  const idx = [];
  for (let i = 0; i < nSt; i++) {
    const z = zs[i];
    const H = halfSection(z);
    const F = [];
    for (let j = 0; j < H.length; j++) F.push({ x: -H[j].x, y: H[j].y });
    for (let j = H.length - 2; j >= 0; j--) F.push({ x: H[j].x, y: H[j].y });
    for (let j = 0; j < nPts; j++) {
      const o = (i * nPts + j);
      pos[o * 3] = F[j].x; pos[o * 3 + 1] = F[j].y; pos[o * 3 + 2] = z;
      uv[o * 2] = j / (nPts - 1); uv[o * 2 + 1] = i / (nSt - 1);
    }
  }
  for (let i = 0; i < nSt - 1; i++) {
    for (let j = 0; j < nPts - 1; j++) {
      const a = i * nPts + j, b = (i + 1) * nPts + j;
      const c = (i + 1) * nPts + j + 1, d = i * nPts + j + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  const bodyGeo = new THREE.BufferGeometry();
  bodyGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  bodyGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  bodyGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  bodyGeo.setIndex(idx);
  bodyGeo.computeVertexNormals();
  // ensure outward normals
  {
    const nrm = bodyGeo.attributes.normal;
    const mid = Math.floor(nSt / 2) * nPts + Math.floor(nPts / 2);
    if (nrm.getY(mid) < 0) {
      const ix = bodyGeo.index.array;
      for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
      bodyGeo.index.needsUpdate = true;
      bodyGeo.computeVertexNormals();
    }
  }
  add('paint', bodyGeo);

  /* ---------------- wheel arch liners + lips ---------------- */
  function archLinerGeo(r, x0, x1, axleZ, seg) {
    const p = [], u = [], ix = [];
    const nT = seg + 1;
    for (let ix2 = 0; ix2 < 2; ix2++) {
      const x = ix2 === 0 ? x0 : x1;
      for (let it = 0; it < nT; it++) {
        const th = Math.PI * it / seg;
        p.push(x, ARCH_Y + r * Math.sin(th), axleZ + r * Math.cos(th));
        u.push(it / seg, ix2);
      }
    }
    for (let it = 0; it < seg; it++) {
      const a = it, b = it + 1, c = nT + it + 1, d = nT + it;
      ix.push(a, b, c, a, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix); g.computeVertexNormals();
    return g;
  }
  function archLipGeo(axleZ, side, seg) {
    const pts = [];
    for (let i = 0; i <= seg; i++) {
      const th = Math.PI * i / seg;
      const y = ARCH_Y + ARCH_R * Math.sin(th);
      const z = axleZ + ARCH_R * Math.cos(th);
      pts.push(new THREE.Vector3(side * sideX(y, z), y, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    return new THREE.TubeGeometry(curve, seg * 2, 0.016, 6, false);
  }
  for (const axle of [AXLE_F, AXLE_R]) {
    for (const side of [1, -1]) {
      const w = axle === AXLE_F ? 0.26 : 0.32;
      const xIn = side * 0.62, xOut = side * 0.98;
      add('black', archLinerGeo(ARCH_R, xIn, xOut, axle, 18));
      add('paint', archLipGeo(axle, side, 20));
    }
  }

  /* ---------------- 2. GREENHOUSE ---------------- */
  // glass canopy loft (windscreen + side windows + roof base)
  {
    const z0 = 0.95, z1 = -0.5, NS = 30;
    const zs2 = [];
    for (let i = 0; i <= NS; i++) zs2.push(z0 + (z1 - z0) * i / NS);
    const NH = 16;
    const p = [], u = [], ix = [];
    const nP = NH * 2 - 1;
    for (let i = 0; i <= NS; i++) {
      const z = zs2[i];
      const yB = interp(z, K.center);
      const yT = interp(z, ROOF_Y);
      const w = interp(z, CANOPY_W);
      const H = [];
      for (let j = 0; j < NH; j++) {
        const th = (Math.PI / 2) * j / (NH - 1);
        H.push({ x: w * Math.cos(th), y: yB + (yT - yB) * Math.sin(th) });
      }
      const F = [];
      for (let j = 0; j < H.length; j++) F.push({ x: -H[j].x, y: H[j].y });
      for (let j = H.length - 2; j >= 0; j--) F.push({ x: H[j].x, y: H[j].y });
      for (let j = 0; j < nP; j++) {
        const o = i * nP + j;
        p.push(F[j].x, F[j].y, z);
        u.push(j / (nP - 1), i / NS);
      }
    }
    for (let i = 0; i < NS; i++) {
      for (let j = 0; j < nP - 1; j++) {
        const a = i * nP + j, b = (i + 1) * nP + j;
        const c = (i + 1) * nP + j + 1, d = i * nP + j + 1;
        ix.push(a, b, c, a, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix); g.computeVertexNormals();
    add('glass', g);
  }
  // painted roof panel + scoop
  {
    const z0 = 0.5, z1 = -0.5, NS = 16;
    const p = [], u = [], ix = [];
    const NA = 10;
    for (let i = 0; i <= NS; i++) {
      const z = z0 + (z1 - z0) * i / NS;
      const yB = interp(z, K.center);
      const yT = interp(z, ROOF_Y);
      const w = interp(z, CANOPY_W);
      for (let j = 0; j < NA; j++) {
        const th = 0.35 + (Math.PI - 0.7) * j / (NA - 1);
        const x = w * Math.cos(th);
        const y = yB + (yT - yB) * Math.sin(th) + 0.012;
        p.push(x, y, z); u.push(j / (NA - 1), i / NS);
      }
    }
    for (let i = 0; i < NS; i++) {
      for (let j = 0; j < NA - 1; j++) {
        const a = i * NA + j, b = (i + 1) * NA + j;
        const c = (i + 1) * NA + j + 1, d = i * NA + j + 1;
        ix.push(a, b, c, a, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix); g.computeVertexNormals();
    add('paint', g);
    // roof scoop
    add('paint', box(0.22, 0.07, 0.5), mat4(0, 1.16, 0.0, 0, 0, 0));
    add('black', box(0.16, 0.04, 0.36), mat4(0, 1.19, 0.0, 0, 0, 0));
  }
  // A-pillars
  for (const side of [1, -1]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const z = lerp(0.95, 0.5, t);
      const yB = interp(z, K.center);
      const yT = interp(z, ROOF_Y);
      const w = interp(z, CANOPY_W);
      pts.push(new THREE.Vector3(side * w, yB + (yT - yB) * 0.85, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    add('black', new THREE.TubeGeometry(curve, 12, 0.025, 6, false));
  }
  // engine cover: dark bay + 6 louvres + silver engine hint
  {
    add('black', box(1.1, 0.18, 0.8), mat4(0, 0.82, -0.95, 0, 0, 0));
    add('chrome', box(0.5, 0.12, 0.4), mat4(0, 0.86, -0.9, 0, 0, 0));
    add('chrome', cyl(0.08, 0.08, 0.3, 12), mat4(0.2, 0.9, -0.9, 0, 0, Math.PI / 2));
    add('chrome', cyl(0.08, 0.08, 0.3, 12), mat4(-0.2, 0.9, -0.9, 0, 0, Math.PI / 2));
    for (let i = 0; i < 6; i++) {
      const z = -0.55 - i * 0.13;
      const yB = interp(z, K.center);
      const yT = interp(z, ROOF_Y);
      const w = interp(z, CANOPY_W);
      const p = [], u = [], ix = [];
      const NA = 12;
      for (let j = 0; j < NA; j++) {
        const th = 0.25 + (Math.PI - 0.5) * j / (NA - 1);
        const x = w * Math.cos(th);
        const y = yB + (yT - yB) * Math.sin(th) + 0.02;
        p.push(x, y, z); u.push(j / (NA - 1), 0);
        p.push(x, y, z - 0.07); u.push(j / (NA - 1), 1);
      }
      for (let j = 0; j < NA - 1; j++) {
        const a = j * 2, b = j * 2 + 1, c = (j + 1) * 2 + 1, d = (j + 1) * 2;
        ix.push(a, b, c, a, c, d);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
      g.setIndex(ix); g.computeVertexNormals();
      add('black', g);
    }
    // flying buttresses
    for (const side of [1, -1]) {
      add('paint', box(0.08, 0.06, 0.7), mat4(side * 0.62, 0.92, -0.95, 0.15, 0, side * 0.2));
    }
  }

  /* ---------------- 3. REAR FASCIA ---------------- */
  const ZR = -2.26;
  // mesh grille panel
  add('grille', plane(1.8, 0.42), mat4(0, 0.5, ZR, 0, Math.PI, 0));
  // tail-light housing + bar + lens + Y signatures
  add('black', box(1.84, 0.07, 0.04), mat4(0, 0.66, ZR - 0.01, 0, 0, 0));
  add('tailLight', box(1.78, 0.035, 0.02), mat4(0, 0.66, ZR - 0.03, 0, 0, 0));
  {
    const lens = box(1.8, 0.05, 0.01);
    setGeoColor(lens, 0xff2222);
    add('lens', lens, mat4(0, 0.66, ZR - 0.045, 0, 0, 0));
  }
  for (const side of [1, -1]) {
    for (let i = 0; i < 3; i++) {
      add('tailLight', box(0.02, 0.09, 0.02),
        mat4(side * (0.82 + i * 0.03), 0.66, ZR - 0.03, 0, 0, side * (0.5 - i * 0.3)));
    }
  }
  // rear bumper upper lip
  add('paint', box(1.9, 0.05, 0.08), mat4(0, 0.74, ZR + 0.02, 0, 0, 0));
  // number plate + lamps
  add('plate', plane(0.32, 0.16), mat4(0, 0.46, ZR - 0.02, 0, Math.PI, 0));
  for (const side of [1, -1]) {
    add('reverse', box(0.05, 0.03, 0.02), mat4(side * 0.22, 0.46, ZR - 0.02, 0, 0, 0));
  }
  // VELOCITY script
  add('script', plane(0.42, 0.1), mat4(0, 0.6, ZR - 0.02, 0, Math.PI, 0));
  // diffuser + fins + rain light
  add('carbon', box(1.7, 0.06, 0.4), mat4(0, 0.22, ZR + 0.1, 0.35, 0, 0));
  for (let i = 0; i < 6; i++) {
    const x = -0.7 + i * 0.28;
    add('carbon', box(0.02, 0.16, 0.36), mat4(x, 0.18, ZR + 0.1, 0.35, 0, 0));
  }
  add('tailLight', box(0.06, 0.04, 0.02), mat4(0, 0.2, ZR - 0.02, 0, 0, 0));
  // exhausts
  function exhaustGeo(rO, rI, len, seg) {
    const p = [], c = [], u = [], ix = [];
    const n = seg + 1;
    for (let i = 0; i < n; i++) {
      const th = 2 * Math.PI * i / seg;
      const x = rO * Math.cos(th), y = rO * Math.sin(th);
      p.push(x, y, 0); c.push(0.55, 0.55, 0.6); u.push(i / seg, 0);
      p.push(x, y, -len); c.push(0.45, 0.32, 0.75); u.push(i / seg, 1);
    }
    for (let i = 0; i < seg; i++) {
      const a = i * 2, b = i * 2 + 1, c2 = (i + 1) * 2 + 1, d = (i + 1) * 2;
      ix.push(a, b, c2, a, c2, d);
    }
    const off = n * 2;
    for (let i = 0; i < n; i++) {
      const th = 2 * Math.PI * i / seg;
      const x = rI * Math.cos(th), y = rI * Math.sin(th);
      p.push(x, y, 0); c.push(0.2, 0.2, 0.2); u.push(i / seg, 0);
      p.push(x, y, -len); c.push(0.1, 0.1, 0.1); u.push(i / seg, 1);
    }
    for (let i = 0; i < seg; i++) {
      const a = off + i * 2, b = off + i * 2 + 1, c2 = off + (i + 1) * 2 + 1, d = off + (i + 1) * 2;
      ix.push(a, c2, b, a, d, c2);
    }
    const lipOff = off + n * 2;
    for (let i = 0; i < n; i++) {
      const th = 2 * Math.PI * i / seg;
      const rM = (rO + rI) / 2;
      p.push(rM * Math.cos(th), rM * Math.sin(th), -len - 0.012);
      c.push(0.5, 0.4, 0.85); u.push(i / seg, 1);
    }
    for (let i = 0; i < seg; i++) {
      const a = i * 2 + 1, b = (i + 1) * 2 + 1;
      const c2 = lipOff + i, d = lipOff + (i + 1);
      ix.push(a, b, c2, b, d, c2);
      const e = off + i * 2 + 1, f = off + (i + 1) * 2 + 1;
      ix.push(e, c2, d, e, d, f);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix); g.computeVertexNormals();
    return g;
  }
  const exhaustXs = [-0.24, -0.11, 0.11, 0.24];
  const exhaustTips = [];
  for (const x of exhaustXs) {
    const g = exhaustGeo(0.062, 0.05, 0.16, 18);
    add('titanium', g, mat4(x, 0.55, ZR - 0.02, 0, 0, 0));
    const soot = new THREE.CircleGeometry(0.05, 16);
    add('black', soot, mat4(x, 0.55, ZR - 0.02 + 0.12, 0, Math.PI, 0));
    exhaustTips.push(new THREE.Vector3(x, 0.55, ZR - 0.18));
  }
  add('carbon', box(0.7, 0.16, 0.1), mat4(0, 0.55, ZR + 0.02, 0, 0, 0));

  /* ---------------- 4. REAR SPOILER ---------------- */
  {
    // aerofoil wing
    const span = 1.86, chord = 0.34, thick = 0.045, seg = 16;
    const p = [], u = [], ix = [];
    const NC = 12;
    for (let i = 0; i <= seg; i++) {
      const x = -span / 2 + span * i / seg;
      const sweep = 0.06 * Math.pow(Math.abs(x) / (span / 2), 2);
      for (let j = 0; j < NC; j++) {
        const t = j / (NC - 1);
        const z = -chord / 2 + chord * t;
        const yt = thick * 5 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t * t * t - 0.1015 * t * t * t * t);
        p.push(x, 1.12 + sweep + yt, -2.05 + z); u.push(i / seg, t);
        p.push(x, 1.12 + sweep - yt, -2.05 + z); u.push(i / seg, t);
      }
    }
    const nP = NC * 2;
    for (let i = 0; i < seg; i++) {
      for (let j = 0; j < NC - 1; j++) {
        const a = i * nP + j * 2, b = i * nP + j * 2 + 1;
        const c = (i + 1) * nP + j * 2 + 1, d = (i + 1) * nP + j * 2;
        ix.push(a, b, c, a, c, d);
        const a2 = a + 1, b2 = b + 1, c2 = c + 1, d2 = d + 1;
        ix.push(a2, c2, b2, a2, d2, c2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix); g.computeVertexNormals();
    add('carbon', g);
    // Gurney flap
    add('carbon', box(span, 0.02, 0.015), mat4(0, 1.15, -2.05 - chord / 2, 0, 0, 0));
    // swan-neck struts
    for (const side of [1, -1]) {
      const pts = [
        new THREE.Vector3(side * 0.5, 0.82, -1.9),
        new THREE.Vector3(side * 0.5, 1.0, -2.0),
        new THREE.Vector3(side * 0.5, 1.12, -2.05)
      ];
      const curve = new THREE.CatmullRomCurve3(pts);
      add('carbon', new THREE.TubeGeometry(curve, 10, 0.025, 6, false));
    }
    // endplates
    for (const side of [1, -1]) {
      add('carbon', box(0.02, 0.16, 0.4), mat4(side * span / 2, 1.12, -2.05, 0, 0, 0));
    }
    // ducktail lip
    add('paint', box(1.7, 0.03, 0.1), mat4(0, 0.82, -2.15, 0.2, 0, 0));
  }

  /* ---------------- 5. DETAILS ---------------- */
  // headlights
  for (const side of [1, -1]) {
    add('black', box(0.34, 0.1, 0.08), mat4(side * 0.62, 0.52, 2.2, 0, side * 0.2, 0));
    for (let i = 0; i < 3; i++) {
      add('headLight', box(0.06, 0.03, 0.02), mat4(side * (0.52 + i * 0.09), 0.52, 2.24, 0, side * 0.2, 0));
    }
    const hl = box(0.36, 0.12, 0.01);
    setGeoColor(hl, 0xffffff);
    add('lens', hl, mat4(side * 0.62, 0.52, 2.25, 0, side * 0.2, 0));
  }
  // front splitter + canards
  add('carbon', box(1.9, 0.04, 0.3), mat4(0, 0.12, 2.15, 0, 0, 0));
  for (const side of [1, -1]) {
    add('carbon', box(0.18, 0.02, 0.12), mat4(side * 0.85, 0.3, 2.1, 0, side * 0.3, side * 0.2));
  }
  // front intakes mesh
  for (const side of [1, -1]) {
    add('grille', plane(0.5, 0.22), mat4(side * 0.55, 0.35, 2.24, 0, side * 0.15, 0));
  }
  // side sills carbon blade
  for (const side of [1, -1]) {
    add('carbon', box(0.08, 0.06, 2.4), mat4(side * 0.92, 0.14, 0, 0, 0, 0));
  }
  // side intakes behind doors
  for (const side of [1, -1]) {
    add('black', box(0.06, 0.22, 0.4), mat4(side * 0.94, 0.55, -0.7, 0, 0, 0));
    for (let i = 0; i < 2; i++) {
      add('carbon', box(0.02, 0.18, 0.04), mat4(side * 0.97, 0.55, -0.6 - i * 0.15, 0, 0, 0));
    }
  }
  // door cut lines + bonnet shut lines + fuel cap
  for (const side of [1, -1]) {
    add('black', box(0.005, 0.3, 0.02), mat4(side * 0.95, 0.5, 0.4, 0, 0, 0));
    add('black', box(0.005, 0.3, 0.02), mat4(side * 0.95, 0.5, -0.4, 0, 0, 0));
  }
  add('black', box(0.005, 0.02, 0.8), mat4(0, 0.62, 1.5, 0, 0, 0));
  add('chrome', cyl(0.05, 0.05, 0.01, 16), mat4(0.7, 0.78, -1.0, Math.PI / 2, 0, 0));
  // mirrors
  for (const side of [1, -1]) {
    add('black', box(0.02, 0.02, 0.12), mat4(side * 0.95, 0.78, 0.6, 0, 0, 0));
    add('paint', box(0.1, 0.06, 0.08), mat4(side * 1.02, 0.8, 0.6, 0, 0, 0));
  }
  // wiper
  add('black', box(0.02, 0.01, 0.4), mat4(0.2, 0.72, 0.8, 0.3, 0, 0));
  // shark-fin antenna
  add('black', box(0.02, 0.06, 0.12), mat4(0, 1.18, -0.3, 0, 0, 0));
  // underbody
  add('black', box(1.7, 0.04, 4.3), mat4(0, 0.1, 0, 0, 0, 0));
  // driver interior
  add('black', box(0.4, 0.3, 0.4), mat4(0, 0.7, 0.1, 0, 0, 0));
  add('chrome', new THREE.TorusGeometry(0.12, 0.02, 8, 16), mat4(0, 0.85, 0.4, Math.PI / 2, 0, 0));
  add('paint', new THREE.SphereGeometry(0.11, 12, 10), mat4(0, 0.95, 0.15, 0, 0, 0));
  // twin black stripes (opponents only, hidden for player)
  for (const side of [1, -1]) {
    add('stripe', box(0.12, 0.005, 4.2), mat4(side * 0.2, 0.82, 0, 0, 0, 0));
  }

  /* ---------------- 6. WHEELS ---------------- */
  const wheelGeos = {};
  // tyre lathe
  {
    const pts = [];
    const R = 0.34, W = 0.13;
    pts.push(new THREE.Vector2(0.2, -W));
    pts.push(new THREE.Vector2(0.28, -W));
    pts.push(new THREE.Vector2(0.32, -W * 0.8));
    pts.push(new THREE.Vector2(R, -W * 0.5));
    pts.push(new THREE.Vector2(R, W * 0.5));
    pts.push(new THREE.Vector2(0.32, W * 0.8));
    pts.push(new THREE.Vector2(0.28, W));
    pts.push(new THREE.Vector2(0.2, W));
    const g = new THREE.LatheGeometry(pts, 32);
    g.rotateZ(Math.PI / 2);
    wheelGeos.tyre = ensureAttrs(g);
  }
  // rim: barrel + hub + 10 twin spokes + lip
  {
    const geos = [];
    const barrel = cyl(0.24, 0.24, 0.24, 24);
    barrel.rotateZ(Math.PI / 2);
    geos.push(barrel);
    const hub = cyl(0.07, 0.07, 0.26, 12);
    hub.rotateZ(Math.PI / 2);
    geos.push(hub);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      for (const off of [-0.03, 0.03]) {
        const sp = box(0.03, 0.2, 0.04);
        sp.translate(0, 0.14, 0);
        sp.rotateX(a + off);
        sp.rotateZ(Math.PI / 2);
        geos.push(sp);
      }
    }
    const lip = new THREE.TorusGeometry(0.24, 0.015, 8, 24);
    lip.rotateY(Math.PI / 2);
    geos.push(lip);
    const nut = cyl(0.04, 0.04, 0.04, 6);
    nut.rotateZ(Math.PI / 2);
    geos.push(nut);
    wheelGeos.rim = ensureAttrs(mergeGeometries(geos, false));
  }
  // brake disc
  {
    const g = cyl(0.22, 0.22, 0.03, 24);
    g.rotateZ(Math.PI / 2);
    wheelGeos.disc = ensureAttrs(g);
  }
  // caliper (does not spin)
  {
    const g = box(0.08, 0.14, 0.1);
    g.translate(0, 0.12, 0.08);
    wheelGeos.caliper = ensureAttrs(g);
  }

  /* ---------------- merge static parts ---------------- */
  const merged = {};
  for (const key in parts) {
    merged[key] = mergeGeometries(parts[key], false);
  }
  return { merged, wheelGeos, exhaustTips };
}

/* ============================================================
   MATERIALS
   ============================================================ */
let SHARED_MATS = null;
function createSharedMaterials(tex, envIntensity) {
  if (SHARED_MATS) return SHARED_MATS;
  const carbonTex = makeCarbonTexture();
  const grilleTex = makeGrilleTexture();
  const scriptTex = makeScriptTexture();
  const ei = envIntensity || 1.5;
  const M = {};
  M.carbon = new THREE.MeshPhysicalMaterial({
    color: 0x0a0a0a, roughness: 0.35, metalness: 0.1,
    clearcoat: 1, clearcoatRoughness: 0.05, map: carbonTex, envMapIntensity: ei
  });
  M.black = new THREE.MeshStandardMaterial({
    color: 0x050505, roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide
  });
  M.glass = new THREE.MeshPhysicalMaterial({
    color: 0x0a1016, roughness: 0.03, metalness: 0,
    transparent: true, opacity: 0.72, envMapIntensity: 2
  });
  M.chrome = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.05, metalness: 1, envMapIntensity: 2
  });
  M.titanium = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.25, metalness: 1, vertexColors: true, envMapIntensity: ei
  });
  M.tailLight = new THREE.MeshStandardMaterial({
    color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 2.2, roughness: 0.2
  });
  M.lens = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.03, metalness: 0,
    transparent: true, opacity: 0.35, vertexColors: true,
    envMapIntensity: 2, side: THREE.DoubleSide
  });
  M.headLight = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 3, roughness: 0.1
  });
  M.plate = new THREE.MeshStandardMaterial({ map: tex.sign('plate'), roughness: 0.5 });
  M.script = new THREE.MeshStandardMaterial({
    map: scriptTex, transparent: true, roughness: 0.2, metalness: 1, envMapIntensity: 2
  });
  M.grille = new THREE.MeshStandardMaterial({
    color: 0x000000, alphaMap: grilleTex, transparent: true, alphaTest: 0.5,
    side: THREE.DoubleSide, roughness: 0.8
  });
  M.tyre = new THREE.MeshStandardMaterial({
    map: tex.tyre.map, normalMap: tex.tyre.normal, roughness: 0.9, metalness: 0
  });
  M.rim = new THREE.MeshStandardMaterial({
    color: 0x2a2a2a, roughness: 0.3, metalness: 0.8, vertexColors: true, envMapIntensity: ei
  });
  M.disc = new THREE.MeshStandardMaterial({
    map: tex.brakeDisc, roughness: 0.4, metalness: 0.9
  });
  M.caliper = new THREE.MeshStandardMaterial({
    color: 0xffcc00, roughness: 0.4, metalness: 0.3
  });
  M.stripe = new THREE.MeshStandardMaterial({
    color: 0x000000, roughness: 0.4, metalness: 0.2
  });
  SHARED_MATS = M;
  return M;
}

function createPaintMaterial(color, envIntensity) {
  const paint = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color),
    metalness: 0.35, roughness: 0.32,
    clearcoat: 1, clearcoatRoughness: 0.03,
    envMapIntensity: envIntensity || 1.5
  });
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.uLiveEnv = { value: null };
    shader.uniforms.uLiveEnvEnabled = { value: 0 };
    shader.uniforms.uTime = { value: 0 };
    shader.vertexShader = 'varying vec3 vObjPos;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvObjPos = position;'
    );
    shader.fragmentShader = 'uniform samplerCube uLiveEnv;\nuniform float uLiveEnvEnabled;\nuniform float uTime;\nvarying vec3 vObjPos;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      vec3 cell = floor(vObjPos * 250.0);
      float h = fract(sin(dot(cell, vec3(12.9898,78.233,45.164))) * 43758.5453);
      float sparkle = step(0.995, h) * 0.5;
      normal = normalize(normal + vec3(h-0.5, h-0.5, h-0.5) * sparkle);`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `#include <opaque_fragment>
      if (uLiveEnvEnabled > 0.5) {
        vec3 viewDir = normalize(vViewPosition);
        vec3 reflectDir = reflect(-viewDir, normal);
        vec4 envColor = textureCube(uLiveEnv, reflectDir);
        float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 3.0);
        gl_FragColor.rgb += envColor.rgb * fresnel * 0.55;
      }`
    );
    paint.userData.shader = shader;
  };
  paint.customProgramCacheKey = () => 'car-paint-' + color;
  return paint;
}

/* ============================================================
   PUBLIC API
   ============================================================ */
export function createCar({ color, number, isPlayer, tex, envIntensity, liveEnv }) {
  if (!SHARED) SHARED = buildShared(tex);
  const M = createSharedMaterials(tex, envIntensity);
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const paintMaterial = createPaintMaterial(color, envIntensity);
  const numberTex = makeNumberTexture(number);
  const numberMat = new THREE.MeshStandardMaterial({
    map: numberTex, transparent: true, roughness: 0.5
  });
  const brakeMat = M.tailLight.clone();
  const boostMat = new THREE.MeshStandardMaterial({
    color: 0x00aaff, emissive: 0x00aaff, emissiveIntensity: 0,
    transparent: true, opacity: 0.8
  });
  const reverseMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.1
  });

  const matFor = (key) => {
    if (key === 'paint') return paintMaterial;
    if (key === 'tailLight') return brakeMat;
    if (key === 'reverse') return reverseMat;
    if (key === 'number') return numberMat;
    if (key === 'boost') return boostMat;
    return M[key];
  };

  for (const key in SHARED.merged) {
    if (key === 'stripe' && isPlayer) continue;
    if (key === 'number' || key === 'boost') continue;
    const mesh = new THREE.Mesh(SHARED.merged[key], matFor(key));
    mesh.castShadow = true; mesh.receiveShadow = true;
    body.add(mesh);
  }
  // number roundels on doors
  for (const side of [1, -1]) {
    const g = new THREE.CircleGeometry(0.16, 20);
    const m = new THREE.Mesh(g, numberMat);
    m.position.set(side * 0.96, 0.55, 0.1);
    m.rotation.y = side * Math.PI / 2;
    m.castShadow = true;
    body.add(m);
  }
  // boost flames at exhaust tips
  const boostMeshes = [];
  for (const tip of SHARED.exhaustTips) {
    const g = new THREE.ConeGeometry(0.04, 0.12, 8);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, boostMat);
    m.position.copy(tip);
    m.visible = false;
    body.add(m);
    boostMeshes.push(m);
  }

  /* wheels */
  const wheels = {};
  const wheelDefs = [
    { name: 'fl', x: 0.86, z: AXLE_F, steer: true, r: 0.34, w: 0.26 },
    { name: 'fr', x: -0.86, z: AXLE_F, steer: true, r: 0.34, w: 0.26 },
    { name: 'rl', x: 0.86, z: AXLE_R, steer: false, r: 0.355, w: 0.32 },
    { name: 'rr', x: -0.86, z: AXLE_R, steer: false, r: 0.355, w: 0.32 }
  ];
  for (const def of wheelDefs) {
    const outer = new THREE.Group();
    outer.position.set(def.x, 0, def.z);
    const spin = new THREE.Group();
    outer.add(spin);
    const tyre = new THREE.Mesh(SHARED.wheelGeos.tyre, M.tyre);
    tyre.scale.set(1, def.r / 0.34, def.w / 0.26);
    tyre.castShadow = true;
    spin.add(tyre);
    const rim = new THREE.Mesh(SHARED.wheelGeos.rim, M.rim);
    rim.scale.set(1, def.r / 0.34, def.w / 0.26);
    rim.castShadow = true;
    spin.add(rim);
    const disc = new THREE.Mesh(SHARED.wheelGeos.disc, M.disc);
    disc.castShadow = true;
    spin.add(disc);
    const caliper = new THREE.Mesh(SHARED.wheelGeos.caliper, M.caliper);
    caliper.castShadow = true;
    outer.add(caliper);
    body.add(outer);
    outer.userData.spin = spin;
    outer.userData.steer = def.steer;
    wheels[def.name] = outer;
  }

  const exhaustTips = SHARED.exhaustTips.map(v => v.clone());
  const brakeLights = brakeMat;

  const api = {
    group, body, wheels, exhaustTips, brakeLights, paintMaterial,
    setBrake(b) { brakeMat.emissiveIntensity = b ? 9 : 2.2; },
    setBoost(b) {
      boostMat.emissiveIntensity = b ? 5 : 0;
      for (const m of boostMeshes) m.visible = b;
    },
    setReverse(b) { reverseMat.emissiveIntensity = b ? 3 : 0; },
    setLiveEnv(t) {
      const sh = paintMaterial.userData.shader;
      if (sh) {
        sh.uniforms.uLiveEnv.value = t;
        sh.uniforms.uLiveEnvEnabled.value = t ? 1 : 0;
      }
    },
    update(dt) {
      const sh = paintMaterial.userData.shader;
      if (sh) sh.uniforms.uTime.value += dt;
    },
    lod: {
      // simplified opponent version shares all geometry
      shareGeometry: true
    }
  };
  if (liveEnv) api.setLiveEnv(liveEnv);
  return api;
}
