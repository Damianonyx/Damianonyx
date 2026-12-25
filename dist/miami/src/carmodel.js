import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildCarBody } from './carbody.js';
import { buildWheel } from './wheels.js';

/* ============================================================
   MIAMI VELOCITY — hero mid-engine supercar
   Body shell + surf API from ./carbody.js, wheels from ./wheels.js.
   All geometry is built once (module cache) and shared by every car.
   Only paint / brake / number / reverse / boost materials differ.
   ============================================================ */

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------------- geometry normalisation ---------------- */
function norm(geo) {
  if (geo.index) geo = geo.toNonIndexed();
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') geo.deleteAttribute(name);
  }
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const n = geo.attributes.position.count;
  if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (!geo.attributes.color) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  for (const name of ['position', 'normal', 'uv', 'color']) {
    const a = geo.attributes[name];
    if (!(a.array instanceof Float32Array)) geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(a.array), a.itemSize));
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
function fixWinding(g, vi, dir) {
  const n = g.attributes.normal;
  const d = n.getX(vi) * dir.x + n.getY(vi) * dir.y + n.getZ(vi) * dir.z;
  if (d < 0) {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    g.index.needsUpdate = true; g.computeVertexNormals();
  }
  return g;
}

/* ---------------- tiny helpers ---------------- */
function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
function cyl(rt, rb, h, seg) { return new THREE.CylinderGeometry(rt, rb, h, seg); }
function plane(w, h) { return new THREE.PlaneGeometry(w, h); }
function mat4(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4();
  m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
  return m;
}
function remapUV(geo, u0, u1, v0, v1) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i));
  uv.needsUpdate = true; return geo;
}

/* ---------------- rounded rectangles ---------------- */
function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
function roundedRectRing(w, h, r, thickness, depth) {
  const outer = roundedRectShape(w, h, r);
  outer.holes.push(roundedRectShape(w - 2 * thickness, h - 2 * thickness, Math.max(0.001, r - thickness)));
  return new THREE.ExtrudeGeometry(outer, { depth, bevelEnabled: false, curveSegments: 6 });
}
function roundedRectExtrude(w, h, r, depth) {
  return new THREE.ExtrudeGeometry(roundedRectShape(w, h, r), { depth, bevelEnabled: false, curveSegments: 6 });
}

/* ---------------- surface patches (lie on the shell) ---------------- */
function surfPatch(surf, z0, z1, t0, t1, side, offset, nu, nv) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nu; i++) {
    const z = z0 + (z1 - z0) * i / nu;
    for (let j = 0; j <= nv; j++) {
      const t = t0 + (t1 - t0) * j / nv;
      const p = surf.bodyPoint(z, t, side), n = surf.bodyNormal(z, t, side);
      p.addScaledVector(n, offset);
      pos.push(p.x, p.y, p.z); uv.push(j / nv, i / nu);
    }
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * (nv + 1) + j, b = a + 1, c = a + nv + 2, d = a + nv + 1;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const nrm = g.attributes.normal;
  const ci = Math.floor(nu / 2) * (nv + 1) + Math.floor(nv / 2);
  const cz = (z0 + z1) / 2, ct = (t0 + t1) / 2;
  const sn = surf.bodyNormal(cz, ct, side);
  const gn = new THREE.Vector3(nrm.getX(ci), nrm.getY(ci), nrm.getZ(ci));
  if (gn.dot(sn) < 0) {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) { const t2 = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t2; }
    g.index.needsUpdate = true; g.computeVertexNormals();
  }
  return g;
}
function surfPoly(surf, pts, side, offset) {
  const contour = pts.map(p => new THREE.Vector2(p[0], p[1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < contour.length; i++) {
    const z = contour[i].x, t = contour[i].y;
    const p = surf.bodyPoint(z, t, side), n = surf.bodyNormal(z, t, side);
    p.addScaledVector(n, offset);
    pos.push(p.x, p.y, p.z); uv.push(z, t);
  }
  for (const tr of tris) idx.push(tr[0], tr[1], tr[2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const nrm = g.attributes.normal;
  const sn = surf.bodyNormal(pts[0][0], pts[0][1], side);
  const gn = new THREE.Vector3(nrm.getX(0), nrm.getY(0), nrm.getZ(0));
  if (gn.dot(sn) < 0) {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) { const t2 = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t2; }
    g.index.needsUpdate = true; g.computeVertexNormals();
  }
  return g;
}
function topPatch(surf, x0, x1, z0, z1, offset, nx, nz) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nz; i++) {
    const z = z0 + (z1 - z0) * i / nz;
    for (let j = 0; j <= nx; j++) {
      const x = x0 + (x1 - x0) * j / nx;
      const y = surf.topY(x, z) + offset;
      pos.push(x, y, z); uv.push(j / nx, i / nz);
    }
  }
  for (let i = 0; i < nz; i++) for (let j = 0; j < nx; j++) {
    const a = i * (nx + 1) + j, b = a + 1, c = a + nx + 2, d = a + nx + 1;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const nrm = g.attributes.normal;
  const ci = Math.floor(nz / 2) * (nx + 1) + Math.floor(nx / 2);
  if (nrm.getY(ci) < 0) {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) { const t2 = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t2; }
    g.index.needsUpdate = true; g.computeVertexNormals();
  }
  return g;
}
function roundelGeo(surf, side, cy, cz, r) {
  const seg = 24, rings = 4, pos = [], uv = [], idx = [];
  const cx = side * (surf.sideX(cy, cz) + 0.004);
  pos.push(cx, cy, cz); uv.push(0.5, 0.5);
  for (let ring = 1; ring <= rings; ring++) {
    const rr = r * ring / rings;
    for (let i = 0; i < seg; i++) {
      const a = i / seg * TAU;
      const y = cy + rr * Math.cos(a), z = cz + rr * Math.sin(a);
      const x = side * (surf.sideX(y, z) + 0.004);
      pos.push(x, y, z); uv.push(0.5 + 0.5 * (rr / r) * Math.cos(a), 0.5 + 0.5 * (rr / r) * Math.sin(a));
    }
  }
  for (let i = 0; i < seg; i++) { const a = 1 + i, b = 1 + (i + 1) % seg; idx.push(0, a, b); }
  for (let ring = 1; ring < rings; ring++) {
    const b0 = 1 + (ring - 1) * seg, b1 = 1 + ring * seg;
    for (let i = 0; i < seg; i++) {
      const i2 = (i + 1) % seg;
      const a = b0 + i, b = b0 + i2, c = b1 + i2, d = b1 + i;
      idx.push(a, b, c, a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const nrm = g.attributes.normal;
  if (nrm.getX(1) * side < 0) {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) { const t2 = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t2; }
    g.index.needsUpdate = true; g.computeVertexNormals();
  }
  return g;
}

/* ---------------- rear aero ---------------- */
function diffuserGeo() {
  const nx = 12, nz = 10, pos = [], uv = [], idx = [];
  for (let i = 0; i <= nz; i++) {
    const t = i / nz, z = -1.85 - 0.45 * t, yb = 0.13 + 0.20 * t;
    for (let j = 0; j <= nx; j++) {
      const u = j / nx, x = -0.66 + 1.32 * u;
      const y = yb - 0.02 * (1 - Math.pow(x / 0.66, 2));
      pos.push(x, y, z); uv.push(u, t);
    }
  }
  for (let i = 0; i < nz; i++) for (let j = 0; j < nx; j++) {
    const a = i * (nx + 1) + j, b = a + 1, c = a + nx + 2, d = a + nx + 1;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const nrm = g.attributes.normal;
  const ci = Math.floor(nz / 2) * (nx + 1) + Math.floor(nx / 2);
  if (nrm.getY(ci) > 0) {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) { const t2 = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t2; }
    g.index.needsUpdate = true; g.computeVertexNormals();
  }
  return g;
}
function finGeo(xc) {
  const s = new THREE.Shape();
  const N = 8;
  s.moveTo(-1.85, 0.13);
  for (let i = 1; i <= N; i++) { const t = i / N; s.lineTo(-1.85 - 0.45 * t, 0.13 + 0.20 * t); }
  s.lineTo(-2.30, 0.27);
  for (let i = N; i >= 0; i--) { const t = i / N; s.lineTo(-1.85 - 0.45 * t, 0.13 + 0.20 * t - 0.09 + 0.03 * t * t); }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false, curveSegments: 4 });
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
  g.translate(xc + 0.006, 0, 0);
  return g;
}
function roundedTriGeo() {
  const s = new THREE.Shape();
  s.moveTo(0, 0.035);
  s.quadraticCurveTo(0.04, -0.02, 0.02, -0.03);
  s.quadraticCurveTo(0, -0.04, -0.02, -0.03);
  s.quadraticCurveTo(-0.04, -0.02, 0, 0.035);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -0.006);
  return g;
}
function aerofoilSection(chord, thick, camber, n) {
  const m = camber, p = 0.4;
  const yt = (x) => 5 * thick * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1015 * x * x * x * x);
  const yc = (x) => x < p ? m / (p * p) * (2 * p * x - x * x) : m / ((1 - p) * (1 - p)) * ((1 - 2 * p) + 2 * p * x - x * x);
  const pts = [];
  const N = Math.floor(n / 2);
  for (let i = 0; i <= N; i++) { const x = i / N; pts.push([x, yc(x) + yt(x)]); }
  for (let i = N - 1; i >= 1; i--) { const x = i / N; pts.push([x, yc(x) - yt(x)]); }
  return pts;
}
function exhaustPipeGeo() {
  const rO = 0.058, rI = 0.048, len = 0.17, inner = 0.11;
  const prof = [
    [rO, 0], [rO, -len + 0.012], [rO + 0.004, -len + 0.006], [rO + 0.004, -len],
    [rI, -len], [rI, -len + inner]
  ];
  const cStraw = new THREE.Color('#c9a24a'), cPurp = new THREE.Color('#7a4a9a'), cBlue = new THREE.Color('#3a5ac8'), cBase = new THREE.Color('#b8bcc4');
  const tmp = new THREE.Color();
  const colorFn = (r, z) => {
    const t = clamp((-z - (len - 0.05)) / 0.05, 0, 1);
    if (t <= 0) return [cBase.r, cBase.g, cBase.b];
    if (t < 0.5) tmp.copy(cStraw).lerp(cPurp, t * 2); else tmp.copy(cPurp).lerp(cBlue, (t - 0.5) * 2);
    return [tmp.r, tmp.g, tmp.b];
  };
  return latheZ(prof, 24, colorFn);
}
function latheZ(profile, seg, colorFn) {
  const pos = [], col = [], uv = [], idx = [];
  const n = profile.length;
  for (let i = 0; i < n; i++) {
    const r = profile[i][0], z = profile[i][1];
    for (let j = 0; j <= seg; j++) {
      const a = j / seg * TAU;
      pos.push(r * Math.cos(a), r * Math.sin(a), z);
      uv.push(j / seg, i / (n - 1));
      const c = colorFn ? colorFn(r, z) : [1, 1, 1];
      col.push(c[0], c[1], c[2]);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * (seg + 1) + j, b = a + 1, c = a + seg + 2, d = a + seg + 1;
    idx.push(a, c, b, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  fixWinding(g, 0, new THREE.Vector3(1, 0, 0));
  return g;
}

/* ---------------- procedural textures ---------------- */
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
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeHoneycombTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#000000'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#ffffff';
  const hex = (cx, cy, r) => {
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 3 * i + Math.PI / 6;
      const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath(); g.fill();
  };
  for (let row = -1; row < 9; row++) for (let col = -1; col < 9; col++) {
    hex(col * 18 + (row % 2 ? 9 : 0), row * 15.6, 8);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 0.7);
  return t;
}
function makeDecalTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 1024, 256);
  g.font = 'bold 96px Arial'; g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('VELOCITY', 256, 128);
  g.fillStyle = '#f2f2ee'; g.fillRect(520, 40, 484, 176);
  g.strokeStyle = '#111111'; g.lineWidth = 8; g.strokeRect(520, 40, 484, 176);
  g.fillStyle = '#111111'; g.font = 'bold 64px Arial'; g.textAlign = 'center';
  g.fillText('MIAMI', 762, 108);
  g.font = 'bold 44px Arial'; g.fillText('VELOCITY', 762, 172);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function makeNumberTexture(number) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 256);
  g.beginPath(); g.arc(128, 128, 120, 0, Math.PI * 2);
  g.fillStyle = '#ffffff'; g.fill();
  g.lineWidth = 10; g.strokeStyle = '#111111'; g.stroke();
  g.font = 'bold 150px Arial'; g.fillStyle = '#111111';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(number), 128, 134);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------------- parts collector ---------------- */
class Parts {
  constructor() { this.map = new Map(); }
  add(key, geo, matrix) {
    if (matrix) geo.applyMatrix4(matrix);
    geo = norm(geo);
    let arr = this.map.get(key);
    if (!arr) { arr = []; this.map.set(key, arr); }
    arr.push(geo);
  }
  build() {
    const out = {};
    for (const [key, arr] of this.map) {
      if (arr.length === 1) out[key] = arr[0];
      else { out[key] = mergeGeometries(arr, false); for (const g of arr) g.dispose(); }
    }
    return out;
  }
}

/* ---------------- shared materials ---------------- */
let SHARED_MATS = null;
function createSharedMaterials(tex) {
  if (SHARED_MATS) return SHARED_MATS;
  const carbonTex = makeCarbonTexture();
  const honeyTex = makeHoneycombTexture();
  const decalTex = makeDecalTexture();
  const M = {};
  M.black = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.32, metalness: 0.5, envMapIntensity: 1.2 });
  M.carbon = new THREE.MeshPhysicalMaterial({ color: 0x0a0a0a, roughness: 0.35, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, map: carbonTex, envMapIntensity: 1.2 });
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0x0a1016, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.72, envMapIntensity: 2, side: THREE.DoubleSide });
  M.lens = new THREE.MeshPhysicalMaterial({ color: 0x2a0000, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.45, vertexColors: true, envMapIntensity: 2, side: THREE.DoubleSide, depthWrite: false });
  M.chrome = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 1, envMapIntensity: 2 });
  M.titanium = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.28, metalness: 1, vertexColors: true, envMapIntensity: 1.5, side: THREE.DoubleSide });
  M.grille = new THREE.MeshStandardMaterial({ color: 0x000000, alphaMap: honeyTex, transparent: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8, metalness: 0.2 });
  M.decal = new THREE.MeshStandardMaterial({ map: decalTex, transparent: true, roughness: 0.3, metalness: 0.6, envMapIntensity: 1.5 });
  M.white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.0 });
  M.tyre = new THREE.MeshStandardMaterial({ map: tex.tyre.map, normalMap: tex.tyre.normal, roughness: 0.9, metalness: 0 });
  M.rim = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.8, vertexColors: true, envMapIntensity: 1.5 });
  M.metal = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.9, vertexColors: true, envMapIntensity: 1.5 });
  M.accent = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.2 });
  M.caliper = new THREE.MeshStandardMaterial({ color: 0xffcc00, roughness: 0.4, metalness: 0.3 });
  SHARED_MATS = M;
  return M;
}

/* ---------------- paint ---------------- */
function createPaintMaterial(color, envIntensity) {
  const base = new THREE.Color(color).multiplyScalar(0.85);
  const paint = new THREE.MeshPhysicalMaterial({
    color: base, metalness: 0.25, roughness: 0.38,
    clearcoat: 1.0, clearcoatRoughness: 0.04,
    envMapIntensity: envIntensity || 1.0, sheen: 0
  });
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.uLiveEnv = { value: null };
    shader.uniforms.uLiveEnvEnabled = { value: 0 };
    shader.uniforms.uTime = { value: 0 };
    shader.vertexShader = 'varying vec3 vObjPos;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;');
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

/* ---------------- shared geometry ---------------- */
let SHARED = null;
function buildShared(tex) {
  const body = buildCarBody();
  const surf = body.surf;
  const P = new Parts();
  P.add('paint', body.paint);
  P.add('black', body.black);
  P.add('glass', body.glass);
  P.add('carbon', body.carbon);
  const add = (k, g, m) => P.add(k, g, m);
  const addBox = (k, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => P.add(k, box(w, h, d), mat4(x, y, z, rx, ry, rz));
  const exhaustTips = [];

  /* ================= REAR ================= */
  // tail-light housings, claw blades, lens, indicator
  for (const s of [1, -1]) {
    addBox('black', 0.46, 0.075, 0.03, s * 0.63, 0.665, -2.235);
    for (let k = 0; k < 3; k++) {
      const y0 = 0.665 - k * 0.020;
      const pts = [
        new THREE.Vector3(s * 0.42, y0, -2.25),
        new THREE.Vector3(s * 0.58, y0 + 0.012, -2.25),
        new THREE.Vector3(s * 0.72, y0 + 0.004, -2.25),
        new THREE.Vector3(s * 0.80, y0 - 0.018, -2.25),
        new THREE.Vector3(s * 0.845, y0 - 0.045, -2.25)
      ];
      add('tailLight', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.007, 5, false));
    }
    addBox('lens', 0.47, 0.08, 0.008, s * 0.63, 0.665, -2.262);
    const ind = box(0.44, 0.010, 0.006);
    setGeoColor(ind, 0xffaa22);
    add('lens', ind, mat4(s * 0.63, 0.622, -2.258));
  }
  addBox('tailLight', 1.72, 0.008, 0.006, 0, 0.70, -2.25);
  // VELOCITY script
  add('decal', remapUV(plane(0.42, 0.05), 0, 0.5, 0, 1), mat4(0, 0.655, -2.268, 0, Math.PI, 0));
  // honeycomb mesh + carbon frames
  addBox('black', 1.74, 0.22, 0.01, 0, 0.52, -2.235);
  add('grille', remapUV(plane(1.72, 0.20), 0, 1, 0, 1), mat4(0, 0.52, -2.245, 0, Math.PI, 0));
  for (const s of [1, -1]) add('carbon', roundedRectRing(0.84, 0.24, 0.05, 0.02, 0.02), mat4(s * 0.43, 0.52, -2.255));
  // quad exhausts
  for (const x of [-0.265, -0.115, 0.115, 0.265]) {
    add('titanium', exhaustPipeGeo(), mat4(x, 0.515, -2.16));
    const bez = new THREE.TorusGeometry(0.072, 0.012, 8, 24);
    bez.scale(1.25, 1, 1);
    add('carbon', bez, mat4(x, 0.515, -2.24));
    add('black', new THREE.CircleGeometry(0.05, 16), mat4(x, 0.515, -2.22, 0, Math.PI, 0));
    exhaustTips.push(new THREE.Vector3(x, 0.515, -2.33));
  }
  // number plate + lamps
  addBox('black', 0.34, 0.19, 0.02, 0, 0.375, -2.255);
  add('decal', remapUV(plane(0.30, 0.15), 0.5, 1, 0, 1), mat4(0, 0.375, -2.268, 0.14, Math.PI, 0));
  addBox('reverse', 0.03, 0.02, 0.01, 0.12, 0.44, -2.27);
  addBox('reverse', 0.03, 0.02, 0.01, -0.12, 0.44, -2.27);
  // painted bumper corners + vents + reflectors
  for (const s of [1, -1]) {
    addBox('paint', 0.31, 0.18, 0.012, s * 0.775, 0.33, -2.222);
    addBox('black', 0.03, 0.14, 0.014, s * 0.78, 0.33, -2.232);
    addBox('lens', 0.05, 0.02, 0.01, s * 0.80, 0.27, -2.236);
  }
  // diffuser + fins + rain light + winglets
  add('carbon', diffuserGeo());
  for (let i = 0; i < 7; i++) add('carbon', finGeo(-0.6 + i * 0.2));
  add('tailLight', roundedTriGeo(), mat4(0, 0.20, -2.31, 0, Math.PI, 0));
  addBox('carbon', 0.02, 0.06, 0.18, 0.66, 0.30, -2.18, 0, 0.2, 0);
  addBox('carbon', 0.02, 0.06, 0.18, -0.66, 0.30, -2.18, 0, -0.2, 0);

  // rear wing — real aerofoil loft
  {
    const sec = aerofoilSection(0.30, 0.11, 0.06, 24);
    const inc = -9 * Math.PI / 180, cI = Math.cos(inc), sI = Math.sin(inc);
    const NS = 17, span = 1.86, NP = sec.length;
    const wpos = [], uv = [], idx = [];
    for (let i = 0; i < NS; i++) {
      const u = i / (NS - 1), x = -span / 2 + span * u;
      const uu = x / 0.93, scale = 1 + 0.08 * (1 - uu * uu), droop = -0.03 * uu * uu;
      for (let j = 0; j < NP; j++) {
        const z0 = (0.5 - sec[j][0]) * 0.30, y0 = sec[j][1] * 0.30;
        const z1 = z0 * cI - y0 * sI, y1 = z0 * sI + y0 * cI;
        wpos.push(x, 1.10 + droop + y1 * scale, -1.98 + z1 * scale);
        uv.push(u, j / NP);
      }
    }
    for (let i = 0; i < NS - 1; i++) for (let j = 0; j < NP; j++) {
      const j2 = (j + 1) % NP;
      const a = i * NP + j, b = i * NP + j2, c = (i + 1) * NP + j2, d = (i + 1) * NP + j;
      idx.push(a, b, c, a, c, d);
    }
    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute('position', new THREE.Float32BufferAttribute(wpos, 3));
    wingGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    wingGeo.setIndex(idx); wingGeo.computeVertexNormals();
    fixWinding(wingGeo, 3, new THREE.Vector3(0, 1, 0));
    add('black', wingGeo);
    // gurney flap at trailing edge
    const te = sec[12];
    const zte = (0.5 - te[0]) * 0.30, yte = te[1] * 0.30;
    const zte1 = zte * cI - yte * sI, yte1 = zte * sI + yte * cI;
    addBox('black', 1.86, 0.018, 0.012, 0, 1.10 + yte1, -1.98 + zte1);
    // upper flap element
    addBox('black', 1.70, 0.012, 0.10, 0, 1.16, -2.08, -0.2, 0, 0);
    // swan-neck supports
    for (const s of [1, -1]) {
      const pts = [
        new THREE.Vector3(s * 0.42, 0.84, -1.78),
        new THREE.Vector3(s * 0.42, 1.00, -1.82),
        new THREE.Vector3(s * 0.42, 1.10, -1.90),
        new THREE.Vector3(s * 0.42, 1.10, -1.98)
      ];
      add('black', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.02, 8, false));
    }
    // endplates + orange stripe
    for (const s of [1, -1]) {
      const ep = roundedRectExtrude(0.30, 0.17, 0.04, 0.012);
      ep.applyMatrix4(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
      ep.translate(s * 0.93 + (s > 0 ? 0.006 : -0.006), 1.10, -1.98);
      add('black', ep);
      addBox('paint', 0.004, 0.02, 0.20, s * 0.936, 1.10, -1.98);
    }
  }
  // ducktail + engine-cover shut line + deck vents
  addBox('paint', 1.70, 0.03, 0.08, 0, 0.84, -2.14, 0.2, 0, 0);
  add('black', topPatch(surf, -0.5, 0.5, -0.62, -0.60, 0.002, 8, 1));
  add('black', topPatch(surf, -0.5, 0.5, -1.50, -1.48, 0.002, 8, 1));
  add('black', topPatch(surf, -0.52, -0.50, -1.50, -0.60, 0.002, 1, 8));
  add('black', topPatch(surf, 0.50, 0.52, -1.50, -0.60, 0.002, 1, 8));
  add('black', topPatch(surf, -0.45, -0.25, -1.40, -1.55, 0.002, 4, 3));
  add('black', topPatch(surf, 0.25, 0.45, -1.40, -1.55, 0.002, 4, 3));

  /* ================= FRONT ================= */
  {
    const hlPts = [[1.80, 0.46], [1.84, 0.55], [1.94, 0.60], [2.06, 0.60], [2.10, 0.55], [2.04, 0.52], [1.94, 0.50], [1.86, 0.44]];
    for (const s of [1, -1]) {
      add('black', surfPoly(surf, hlPts, s, 0.003));
      for (const [z, t] of [[1.86, 0.52], [1.96, 0.55], [2.05, 0.55]]) {
        const p = surf.bodyPoint(z, t, s), n = surf.bodyNormal(z, t, s);
        p.addScaledVector(n, 0.008);
        add('chrome', new THREE.SphereGeometry(0.014, 10, 8), mat4(p.x, p.y, p.z));
      }
    }
  }
  add('black', topPatch(surf, -0.42, -0.22, 1.20, 1.45, 0.002, 3, 4));
  add('black', topPatch(surf, 0.22, 0.42, 1.20, 1.45, 0.002, 3, 4));
  addBox('chrome', 0.06, 0.02, 0.06, 0, surf.topY(0, 1.6) + 0.006, 1.6);

  /* ================= SIDES ================= */
  for (const s of [1, -1]) {
    // mirrors
    const p = surf.bodyPoint(0.78, 0.55, s), n = surf.bodyNormal(0.78, 0.55, s);
    addBox('black', 0.12, 0.02, 0.03, p.x + n.x * 0.06, p.y + n.y * 0.06, p.z + n.z * 0.06);
    addBox('black', 0.03, 0.03, 0.03, p.x + n.x * 0.02, p.y + n.y * 0.02, p.z + n.z * 0.02);
    addBox('paint', 0.10, 0.06, 0.08, p.x + n.x * 0.15, p.y + n.y * 0.15 + 0.02, p.z + n.z * 0.15);
    // door shut lines + handle
    add('black', surfPatch(surf, 0.44, 0.46, 0.08, 0.62, s, 0.002, 1, 8));
    add('black', surfPatch(surf, -0.46, -0.44, 0.08, 0.62, s, 0.002, 1, 8));
    add('black', surfPatch(surf, -0.45, 0.45, 0.08, 0.10, s, 0.002, 8, 1));
    add('black', surfPatch(surf, 0.06, 0.16, 0.44, 0.47, s, 0.003, 3, 1));
    // carbon sill blade with upturned rear
    addBox('carbon', 0.05, 0.06, 2.0, s * 0.93, 0.13, 0.0);
    addBox('carbon', 0.05, 0.12, 0.25, s * 0.93, 0.16, -1.0, 0.3, 0, 0);
    // race number roundel
    add('number', roundelGeo(surf, s, 0.55, 0.05, 0.16));
    // fuel cap
    const fx = surf.sideX(0.70, -0.90);
    add('chrome', cyl(0.05, 0.05, 0.012, 16), mat4(s * (fx + 0.006), 0.70, -0.90, 0, 0, Math.PI / 2));
  }

  /* ================= INTERIOR ================= */
  addBox('black', 1.1, 0.2, 1.5, 0, 0.52, -0.2);
  for (const s of [1, -1]) {
    addBox('black', 0.35, 0.35, 0.4, s * 0.28, 0.62, -0.35, -0.2, 0, 0);
    addBox('black', 0.35, 0.4, 0.1, s * 0.28, 0.75, -0.55, -0.3, 0, 0);
  }
  addBox('black', 1.0, 0.15, 0.3, 0, 0.68, 0.45);
  add('black', new THREE.TorusGeometry(0.11, 0.018, 8, 20), mat4(0.28, 0.72, 0.30, -0.4, 0, 0));
  // helmeted driver on the LEFT (+X)
  add('white', new THREE.SphereGeometry(0.11, 16, 12), mat4(0.28, 0.86, -0.05));
  add('paint', new THREE.TorusGeometry(0.11, 0.012, 6, 20), mat4(0.28, 0.86, -0.05, Math.PI / 2, 0, 0));
  addBox('black', 0.14, 0.06, 0.04, 0.28, 0.87, 0.05);

  const merged = P.build();
  const wheelF = buildWheel({ rear: false });
  const wheelR = buildWheel({ rear: true });
  const mats = createSharedMaterials(tex);
  return { merged, wheelF, wheelR, mats, surf, exhaustTips };
}
function getShared(tex) { if (!SHARED) SHARED = buildShared(tex); return SHARED; }

/* ============================================================
   PUBLIC API
   ============================================================ */
export function createCar({ color, number, isPlayer, tex, envIntensity, liveEnv }) {
  const S = getShared(tex);
  const M = S.mats;
  const paintMaterial = createPaintMaterial(color, envIntensity);
  const brakeMat = new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 2.2, roughness: 0.2 });
  const numberMat = new THREE.MeshStandardMaterial({ map: makeNumberTexture(number), transparent: true, roughness: 0.5 });
  const reverseMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.1 });
  const boostMat = new THREE.MeshStandardMaterial({ color: 0x00aaff, emissive: 0x00aaff, emissiveIntensity: 0, transparent: true, opacity: 0.8 });

  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const matFor = (key) => {
    if (key === 'paint') return paintMaterial;
    if (key === 'tailLight') return brakeMat;
    if (key === 'number') return numberMat;
    if (key === 'reverse') return reverseMat;
    if (key === 'boost') return boostMat;
    return M[key];
  };
  const noCast = { glass: 1, lens: 1, tailLight: 1, decal: 1, number: 1, reverse: 1 };
  for (const key in S.merged) {
    const mesh = new THREE.Mesh(S.merged[key], matFor(key));
    mesh.castShadow = !noCast[key];
    mesh.receiveShadow = key !== 'glass' && key !== 'lens';
    body.add(mesh);
  }

  // boost flames (single merged mesh)
  {
    const parts = S.exhaustTips.map(tip => {
      const g = new THREE.ConeGeometry(0.05, 0.16, 8);
      g.rotateX(-Math.PI / 2);
      g.translate(tip.x, tip.y, tip.z - 0.08);
      return g;
    });
    const boostMesh = new THREE.Mesh(mergeGeometries(parts, false), boostMat);
    for (const g of parts) g.dispose();
    boostMesh.visible = false;
    body.add(boostMesh);
  }

  // wheels: outer steers, spin rolls, mirror inside spin, caliper on outer
  const wheels = {};
  const defs = [
    { name: 'fl', x: 0.84, y: 0.345, z: 1.36, steer: true, rear: false, side: 1 },
    { name: 'fr', x: -0.84, y: 0.345, z: 1.36, steer: true, rear: false, side: -1 },
    { name: 'rl', x: 0.825, y: 0.36, z: -1.32, steer: false, rear: true, side: 1 },
    { name: 'rr', x: -0.825, y: 0.36, z: -1.32, steer: false, rear: true, side: -1 }
  ];
  for (const d of defs) {
    const wg = d.rear ? S.wheelR : S.wheelF;
    const outer = new THREE.Group();
    outer.position.set(d.x, d.y, d.z);
    const spin = new THREE.Group();
    outer.add(spin);
    const mirror = new THREE.Group();
    mirror.rotation.y = d.side > 0 ? 0 : Math.PI;
    spin.add(mirror);
    const tyre = new THREE.Mesh(wg.tyre, M.tyre); tyre.castShadow = true; mirror.add(tyre);
    const rim = new THREE.Mesh(wg.rim, M.rim); rim.castShadow = true; mirror.add(rim);
    const metal = new THREE.Mesh(wg.metal, M.metal); metal.castShadow = true; mirror.add(metal);
    const accent = new THREE.Mesh(wg.accent, M.accent); accent.castShadow = true; mirror.add(accent);
    const caliper = new THREE.Mesh(wg.caliper, M.caliper); caliper.castShadow = true; outer.add(caliper);
    outer.userData.spin = spin;
    outer.userData.steer = d.steer;
    group.add(outer);
    wheels[d.name] = outer;
  }

  const api = {
    group, body, wheels, exhaustTips: S.exhaustTips, brakeLights: brakeMat, paintMaterial,
    setBrake(b) { brakeMat.emissiveIntensity = b ? 9 : 2.2; },
    setBoost(b) { boostMat.emissiveIntensity = b ? 5 : 0; const m = body.children[body.children.length - 1]; if (m && m.material === boostMat) m.visible = b; },
    setReverse(b) { reverseMat.emissiveIntensity = b ? 3 : 0; },
    setLiveEnv(t) { const sh = paintMaterial.userData.shader; if (sh) { sh.uniforms.uLiveEnv.value = t; sh.uniforms.uLiveEnvEnabled.value = t ? 1 : 0; } },
    update(dt) { const sh = paintMaterial.userData.shader; if (sh) sh.uniforms.uTime.value += dt; }
  };
  if (liveEnv) api.setLiveEnv(liveEnv);
  return api;
}
