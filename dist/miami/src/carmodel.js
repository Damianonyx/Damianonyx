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
/* ---------------- front skin patches ---------------- */
function noseZ(x, y, surf) {
  const ax = Math.abs(x);
  const inside = (z) => {
    const sx = surf.sideX(y, z);
    return sx > 1e-6 && ax <= sx && y <= surf.topY(ax, z);
  };
  for (let k = 0; k <= 95; k++) {
    const z = 2.35 - k * 0.01;
    if (inside(z)) {
      let lo = z, hi = Math.min(2.35, z + 0.01);
      if (hi > lo && !inside(hi)) {
        for (let i = 0; i < 5; i++) {
          const mid = (lo + hi) * 0.5;
          if (inside(mid)) lo = mid; else hi = mid;
        }
      }
      return lo;
    }
  }
  return null;
}

function nosePatch(surf, x0, x1, y0, y1, offset, nx = 12, ny = 4, round = 0) {
  const pos = [], uv = [], idx = [], hits = [];
  const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;
  const hx = Math.max(1e-6, Math.abs(x1 - x0) * 0.5);
  const hy = Math.max(1e-6, Math.abs(y1 - y0) * 0.5);
  for (let j = 0; j <= ny; j++) {
    const y = y0 + (y1 - y0) * j / ny;
    for (let i = 0; i <= nx; i++) {
      const x = x0 + (x1 - x0) * i / nx;
      let shaped = true;
      if (round > 0) {
        const u = Math.abs((x - cx) / hx), v = Math.abs((y - cy) / hy);
        shaped = Math.pow(u, round) + Math.pow(v, round) <= 1.0;
      }
      const z = shaped ? noseZ(x, y, surf) : null;
      hits.push(z);
      pos.push(x, y, z === null ? 2.29 : z + offset);
      uv.push(i / nx, j / ny);
    }
  }
  const stride = nx + 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride + 1, d = a + stride;
      if (hits[a] === null || hits[b] === null || hits[c] === null || hits[d] === null) continue;
      idx.push(a, b, c, a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.index) fixWinding(g, Math.floor(ny / 2) * stride + Math.floor(nx / 2), new THREE.Vector3(0, 0, 1));
  return g;
}

const EYE_UPPER = [[0.40, 2.02], [0.52, 2.03], [0.74, 1.90], [0.82, 1.70]];
const EYE_LOWER = [[0.40, 2.02], [0.44, 1.95], [0.64, 1.82], [0.78, 1.66], [0.82, 1.70]];
function eyeEdgeZ(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    if (x <= b[0]) {
      const f = (x - a[0]) / (b[0] - a[0]);
      return lerp(a[1], b[1], f);
    }
  }
  return points[points.length - 1][1];
}
function eyeZ(x, t) {
  return lerp(eyeEdgeZ(EYE_LOWER, x), eyeEdgeZ(EYE_UPPER, x), t);
}
function eyeGeo(surf, side) {
  const nx = 14, nv = 6, pos = [], uv = [], idx = [];
  for (let i = 0; i <= nx; i++) {
    const px = 0.40 + 0.42 * i / nx;
    for (let j = 0; j <= nv; j++) {
      const t = j / nv, z = eyeZ(px, t);
      pos.push(side * px, surf.topY(px, z) + 0.005, z);
      uv.push(i / nx, t);
    }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j, b = a + 1, c = a + nv + 2, d = a + nv + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.index) fixWinding(g, Math.floor(nx / 2) * (nv + 1) + Math.floor(nv / 2), new THREE.Vector3(0, 1, 0));
  return g;
}
function eyeLedGeo(surf, side, tLine) {
  const n = 28, pos = [], uv = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const px = 0.40 + 0.42 * i / n;
    const zc = eyeZ(px, tLine);
    for (let k = 0; k < 2; k++) {
      const z = zc + (k === 0 ? -0.008 : 0.008);
      pos.push(side * px, surf.topY(px, z) + 0.010, z);
      uv.push(i / n, k);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2, b = a + 1, c = a + 3, d = a + 2;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.index) fixWinding(g, Math.floor(n / 2) * 2, new THREE.Vector3(0, 1, 0));
  return g;
}

function sideSurfacePoint(surf, side, y, z, offset) {
  const x = surf.sideX(y, z), e = 0.002;
  const sy = (surf.sideX(y + e, z) - surf.sideX(y - e, z)) / (2 * e);
  const sz = (surf.sideX(y, z + e) - surf.sideX(y, z - e)) / (2 * e);
  const n = new THREE.Vector3(side, -sy, -sz).normalize();
  return new THREE.Vector3(side * x, y, z).addScaledVector(n, offset);
}

function roundelGeo(surf, side, cy, cz, r) {
  const seg = 24, rings = 4, pos = [], uv = [], idx = [];
  const cp = sideSurfacePoint(surf, side, cy, cz, 0.006);
  pos.push(cp.x, cp.y, cp.z); uv.push(0.5, 0.5);
  for (let ring = 1; ring <= rings; ring++) {
    const rr = r * ring / rings;
    for (let i = 0; i < seg; i++) {
      const a = i / seg * TAU;
      const y = cy + rr * Math.cos(a), z = cz + rr * Math.sin(a);
      const p = sideSurfacePoint(surf, side, y, z, 0.006);
      const zn = (rr / r) * Math.sin(a), yn = (rr / r) * Math.cos(a);
      const u = 0.5 + (side > 0 ? -0.5 : 0.5) * zn, v = 0.5 + 0.5 * yn;
      pos.push(p.x, p.y, p.z); uv.push(u, v);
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
    const t = i / nz, z = -1.70 - 0.54 * t, yb = 0.13 + 0.17 * t;
    for (let j = 0; j <= nx; j++) {
      const u = j / nx, x = -0.80 + 1.60 * u;
      const y = yb - 0.02 * (1 - Math.pow(x / 0.80, 2));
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
  const zF = -1.80, zR = -2.25, yB = 0.15;
  const rampY = (z) => 0.13 + 0.17 * ((-z - 1.70) / 0.54);
  s.moveTo(zF, yB);
  s.lineTo(zR, yB);
  s.lineTo(zR, rampY(zR));
  s.lineTo(zF, rampY(zF));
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
  const cBase = [0.62, 0.60, 0.57], cStraw = [0.60, 0.50, 0.32], cPurp = [0.42, 0.34, 0.46], cBlue = [0.34, 0.42, 0.56], cIn = [0.05, 0.05, 0.05], cLip = [0.90, 0.90, 0.92];
  const colorFn = (r, z) => {
    if (z <= -len + 1e-6) return cLip;
    if (r <= rI + 1e-6) return cIn;
    const t = clamp((-z) / len, 0, 1);
    if (t < 0.85) return cBase;
    const u = (t - 0.85) / 0.15;
    if (u < 0.5) { const k = u * 2; return [lerp(cStraw[0], cPurp[0], k), lerp(cStraw[1], cPurp[1], k), lerp(cStraw[2], cPurp[2], k)]; }
    const k = (u - 0.5) * 2; return [lerp(cPurp[0], cBlue[0], k), lerp(cPurp[1], cBlue[1], k), lerp(cPurp[2], cBlue[2], k)];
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
  g.lineWidth = 5; g.strokeStyle = '#111111'; g.stroke();
  g.font = 'bold 132px Arial'; g.fillStyle = '#111111';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(number), 128, 134);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------------- atlas + trim helpers ---------------- */
const ATLAS_W = 1024, ATLAS_H = 512;
function uvRect(x, y, w, h) {
  return [x / ATLAS_W, (x + w) / ATLAS_W, 1 - (y + h) / ATLAS_H, 1 - y / ATLAS_H];
}
const ATLAS_RECTS = {
  script: uvRect(0, 0, 512, 128),
  plate: uvRect(512, 0, 512, 128),
  number: uvRect(0, 128, 256, 256),
  grille: uvRect(256, 128, 768, 128)
};
const TRIM_KEYS = new Set(['black', 'chrome', 'white', 'metal', 'titanium', 'carbon', 'lens', 'indicator', 'accent', 'caliper', 'rim']);
const TRIM_PROPS = {
  black:     { color: [0.012, 0.012, 0.013], rm: [0.5, 0.0] },
  carbon:    { color: [0.012, 0.012, 0.012], rm: [0.65, 0.0] },
  chrome:    { color: [1, 1, 1], rm: [0.06, 1.0] },
  white:     { color: [1, 1, 1], rm: [0.35, 0.0] },
  metal:     { color: [0.62, 0.63, 0.66], rm: [0.35, 0.9] },
  titanium:  { color: [0.62, 0.60, 0.57], rm: [0.28, 1.0] },
  lens:      { color: [0.10, 0.005, 0.005], rm: [0.1, 0.0] },
  indicator: { color: [1.0, 0.55, 0.08], rm: [0.3, 0.0] },
  accent:    { color: [1, 1, 1], rm: [0.3, 0.2] },
  caliper:   { color: [1.0, 0.82, 0.10], rm: [0.4, 0.3] },
  rim:       { color: [0.27, 0.24, 0.20], rm: [0.3, 0.8] }
};
function drawHoneycomb(g, x0, y0, w, h, r) {
  const dx = Math.sqrt(3) * r, dy = 1.5 * r;
  g.beginPath();
  for (let row = -1; row * dy < h + r; row++) {
    for (let col = -1; col * dx < w + r; col++) {
      const cx = x0 + col * dx + (row % 2 ? dx / 2 : 0);
      const cy = y0 + row * dy;
      if (cx < x0 - r || cx > x0 + w + r || cy < y0 - r || cy > y0 + h + r) continue;
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 3 * i + Math.PI / 6;
        const px = cx + r * Math.cos(a), py = cy + r * Math.sin(a);
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath();
    }
  }
  g.stroke();
}
function makeAtlas(number) {
  const c = document.createElement('canvas'); c.width = ATLAS_W; c.height = ATLAS_H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, ATLAS_W, ATLAS_H);
  g.font = 'bold 96px Arial'; g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('VELOCITY', 256, 64);
  g.fillStyle = '#f2f2ee'; g.fillRect(528, 16, 480, 96);
  g.strokeStyle = '#111111'; g.lineWidth = 6; g.strokeRect(528, 16, 480, 96);
  g.fillStyle = '#111111'; g.font = 'bold 64px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('V-10 MIA', 768, 64);
  g.beginPath(); g.arc(128, 256, 120, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
  g.lineWidth = 5; g.strokeStyle = '#111111'; g.stroke();
  g.fillStyle = '#111111'; g.font = 'bold 132px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(number), 128, 262);
  g.fillStyle = '#050505'; g.fillRect(256, 128, 768, 128);
  g.strokeStyle = '#3a3a3e'; g.lineWidth = 2;
  drawHoneycomb(g, 256, 128, 768, 128, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function orientClosed(g) {
  const pos = g.attributes.position, ix = g.index.array;
  let vol = 0;
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i], b = ix[i + 1], c = ix[i + 2];
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  if (vol < 0) {
    for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    g.index.needsUpdate = true; g.computeVertexNormals();
  }
  return g;
}
function bumperGeo() {
  const xs = [-0.86, -0.80, -0.74, -0.40, 0, 0.40, 0.74, 0.80, 0.86];
  const y0 = 0.24, y1 = 0.43, zF = -1.95, P = 4;
  const pos = [], uv = [], idx = [];
  const stations = xs.map(x => {
    const ax = Math.abs(x); let zR = -2.235;
    if (ax > 0.74) zR += 0.10 * (ax - 0.74) / 0.12;
    return { x, zR };
  });
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const pts = [[y0, zF], [y1, zF], [y1, st.zR], [y0, st.zR]];
    for (let j = 0; j < P; j++) { pos.push(st.x, pts[j][0], pts[j][1]); uv.push(i / (stations.length - 1), j / P); }
  }
  for (let i = 0; i < stations.length - 1; i++) for (let j = 0; j < P; j++) {
    const j2 = (j + 1) % P;
    const a = i * P + j, b = i * P + j2, c = (i + 1) * P + j2, d = (i + 1) * P + j;
    idx.push(a, b, c, a, c, d);
  }
  for (const end of [0, stations.length - 1]) {
    const st = stations[end];
    const ci = pos.length / 3; pos.push(st.x, (y0 + y1) / 2, (zF + st.zR) / 2); uv.push(0.5, 0.5);
    const base = end * P;
    for (let j = 0; j < P; j++) { const j2 = (j + 1) % P; if (end === 0) idx.push(ci, base + j2, base + j); else idx.push(ci, base + j, base + j2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return orientClosed(g);
}
function ducktailGeo(surf) {
  const nx = 8, P = 4, pos = [], uv = [], idx = [];
  const z0 = -2.18, z1 = -2.11, h = 0.035;
  const xs = []; for (let i = 0; i <= nx; i++) xs.push(-0.85 + 1.70 * i / nx);
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], yb = surf.topY(x, -2.145) - 0.012;
    const pts = [[yb, z0], [yb, z1], [yb + h, z1], [yb + h, z0]];
    for (let j = 0; j < P; j++) { pos.push(x, pts[j][0], pts[j][1]); uv.push(i / nx, j / P); }
  }
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < P; j++) {
    const j2 = (j + 1) % P;
    const a = i * P + j, b = i * P + j2, c = (i + 1) * P + j2, d = (i + 1) * P + j;
    idx.push(a, b, c, a, c, d);
  }
  for (const end of [0, xs.length - 1]) {
    const x = xs[end], yb = surf.topY(x, -2.145) - 0.012;
    const ci = pos.length / 3; pos.push(x, yb + h / 2, (z0 + z1) / 2); uv.push(0.5, 0.5);
    const base = end * P;
    for (let j = 0; j < P; j++) { const j2 = (j + 1) % P; if (end === 0) idx.push(ci, base + j2, base + j); else idx.push(ci, base + j, base + j2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return orientClosed(g);
}
function withoutOldSplitter(geo) {
  if (!geo.index) return geo;
  const p = geo.attributes.position, src = geo.index.array, keep = [];
  for (let i = 0; i < src.length; i += 3) {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) {
      const v = src[i + k];
      cx += p.getX(v); cy += p.getY(v); cz += p.getZ(v);
    }
    cx /= 3; cy /= 3; cz /= 3;
    if (cz > 1.99 && cy > 0.08 && cy < 0.12 && Math.abs(cx) < 0.61) continue;
    keep.push(src[i], src[i + 1], src[i + 2]);
  }
  geo.setIndex(keep);
  geo.computeVertexNormals();
  return geo;
}

function splitterGeo() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.82, 1.96);
  shape.lineTo(0.82, 1.96);
  shape.lineTo(0.78, 2.08);
  shape.lineTo(0.68, 2.18);
  shape.lineTo(0.50, 2.25);
  for (let i = 1; i <= 32; i++) {
    const u = 1 - 2 * i / 32;
    shape.lineTo(0.50 * u, 2.35 - 0.10 * u * u);
  }
  shape.lineTo(-0.68, 2.18);
  shape.lineTo(-0.78, 2.08);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(Math.PI / 2);
  g.translate(0, 0.105, 0);
  return g;
}

function chinGeo() {
  const nx = 20, ny = 4, pos = [], uv = [], idx = [];
  for (let j = 0; j <= ny; j++) {
    const v = j / ny, y = 0.10 + 0.16 * v;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx, x = -0.80 + 1.60 * u, q = x / 0.80;
      const z = 2.28 - 0.32 * q * q - 0.015 * v;
      pos.push(x, y, z); uv.push(u, v);
    }
  }
  const stride = nx + 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride + 1, d = a + stride;
      idx.push(a, b, c, a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.index) fixWinding(g, Math.floor(ny / 2) * stride + Math.floor(nx / 2), new THREE.Vector3(0, 0, 1));
  return g;
}

function withRM(geo, rm) {
  const n = geo.attributes.position.count;
  if (!geo.attributes.color) { const a = new Float32Array(n * 3).fill(1); geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
  const b = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { b[i * 2] = rm[0]; b[i * 2 + 1] = rm[1]; }
  geo.setAttribute('aRM', new THREE.BufferAttribute(b, 2));
  return geo;
}
function mergeWheelTrim(w) {
  const parts = [];
  for (const [g, key] of [[w.rim, 'rim'], [w.metal, 'metal'], [w.accent, 'accent']]) {
    const gg = norm(g);
    withRM(gg, TRIM_PROPS[key].rm);
    parts.push(gg);
  }
  return mergeGeometries(parts, false);
}
/* ---------------- parts collector ---------------- */
class Parts {
  constructor() { this.map = new Map(); }
  add(key, geo, matrix) {
    if (matrix) geo.applyMatrix4(matrix);
    const hadColor = !!geo.attributes.color;
    geo = norm(geo);
    const orig = key;
    if (TRIM_KEYS.has(key)) key = 'trim';
    if (key === 'trim') {
      const props = TRIM_PROPS[orig] || TRIM_PROPS.black;
      const n = geo.attributes.position.count;
      if (!(orig === 'titanium' && hadColor)) {
        const arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { arr[i * 3] = props.color[0]; arr[i * 3 + 1] = props.color[1]; arr[i * 3 + 2] = props.color[2]; }
        geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      }
      const rm = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { rm[i * 2] = props.rm[0]; rm[i * 2 + 1] = props.rm[1]; }
      geo.setAttribute('aRM', new THREE.BufferAttribute(rm, 2));
    }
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
  const M = {};
  M.trim = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.9 });
  M.trim.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec2 aRM;\nvarying vec2 vRM;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
    shader.fragmentShader = 'varying vec2 vRM;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;');
  };
  M.trim.customProgramCacheKey = () => 'car-trim';
  M.drl = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeaf4ff, emissiveIntensity: 3, roughness: 0.2, metalness: 0 });
  M.tyre = new THREE.MeshStandardMaterial({ map: tex.tyre.map, normalMap: tex.tyre.normal, roughness: 0.9, metalness: 0 });
  M.glass = new THREE.MeshPhysicalMaterial({ color: 0x0a1016, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.72, envMapIntensity: 2, side: THREE.DoubleSide });
  M.black = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.45, metalness: 0.0, envMapIntensity: 0.5 });
  M.carbon = new THREE.MeshPhysicalMaterial({ color: 0x0b0b0c, roughness: 0.55, metalness: 0.1, clearcoat: 0.35, clearcoatRoughness: 0.35, envMapIntensity: 0.45 });
  SHARED_MATS = M;
  return M;
}

/* ---------------- paint ---------------- */
function createPaintMaterial(color, envIntensity) {
  const c = new THREE.Color(color);
  const srgb = c.clone().convertLinearToSRGB();
  const maxS = Math.max(srgb.r, srgb.g, srgb.b);
  const minS = Math.min(srgb.r, srgb.g, srgb.b);
  if (maxS > 1e-6 && (maxS - minS) / maxS > 0.22) {
    srgb.g *= 0.80;
    srgb.b *= 0.80;
  }
  const base = srgb.convertSRGBToLinear();
  const lum = 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b;
  base.multiplyScalar(0.85 * (lum > 0.7 ? 0.72 : 1.0));
  const tint = base.clone().multiplyScalar(1 / Math.max(base.r, base.g, base.b, 1e-4));
  const envInt = Math.min(0.45, envIntensity || 0.45);
  const paint = new THREE.MeshPhysicalMaterial({
    color: base, metalness: 0.15, roughness: 0.38,
    clearcoat: 0.8, clearcoatRoughness: 0.04,
    envMapIntensity: envInt, sheen: 0
  });
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.uLiveEnv = { value: null };
    shader.uniforms.uLiveEnvEnabled = { value: 0 };
    shader.uniforms.uTime = { value: 0 };
    shader.uniforms.uPaintTint = { value: tint };
    shader.vertexShader = 'varying vec3 vObjPos;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;');
    shader.fragmentShader = 'uniform samplerCube uLiveEnv;\nuniform float uLiveEnvEnabled;\nuniform float uTime;\nuniform vec3 uPaintTint;\nvarying vec3 vObjPos;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_fragment>',
      `#include <lights_physical_fragment>
      material.specularColor *= mix(vec3(1.0), uPaintTint, 0.85);`
    );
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
        vec3 worldReflect = inverseTransformDirection(reflectDir, viewMatrix);
        vec4 envColor = textureCube(uLiveEnv, vec3(-worldReflect.x, worldReflect.y, worldReflect.z));
        float ndv = max(dot(normal, viewDir), 0.0);
        float fresnel = 0.03 + 0.55 * pow(1.0 - ndv, 4.0);
        vec3 liveTint = mix(vec3(1.0), uPaintTint, 0.80);
        gl_FragColor.rgb += envColor.rgb * fresnel * liveTint;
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
  P.add('carbon', withoutOldSplitter(body.carbon));
  const add = (k, g, m) => P.add(k, g, m);
  const addBox = (k, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => P.add(k, box(w, h, d), mat4(x, y, z, rx, ry, rz));
  add('carbon', splitterGeo());
  add('black', chinGeo());
  const exhaustTips = [];

  /* ================= REAR ================= */
  // signature LED tail lights
  for (const s of [1, -1]) {
    const z = -2.262;
    const pts = [
      new THREE.Vector3(s * 0.40, 0.600, z),
      new THREE.Vector3(s * 0.86, 0.585, z),
      new THREE.Vector3(s * 0.88, 0.700, z),
      new THREE.Vector3(s * 0.42, 0.715, z)
    ];
    const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
    add('tailLight', new THREE.TubeGeometry(curve, 40, 0.013, 6, true));
    for (let k = 0; k < 3; k++) {
      addBox('tailLight', 0.10, 0.022, 0.020, s * 0.64, 0.620 + k * 0.030, z, 0, 0, s * 0.35);
    }
    addBox('indicator', 0.30, 0.008, 0.006, s * 0.64, 0.600, -2.258);
  }
  addBox('tailLight', 1.10, 0.018, 0.012, 0, 0.735, -2.272);
  // VELOCITY script
  add('decal', remapUV(plane(0.42, 0.05), ...ATLAS_RECTS.script), mat4(0, 0.655, -2.268, 0, Math.PI, 0));
  // black tail panel + honeycomb grilles + paint blades
  addBox('black', 1.74, 0.22, 0.01, 0, 0.52, -2.235);
  for (const s of [1, -1]) {
    add('decal', remapUV(plane(0.46, 0.20), ...ATLAS_RECTS.grille), mat4(s * 0.63, 0.52, -2.245, 0, Math.PI, 0));
    add('carbon', roundedRectRing(0.50, 0.24, 0.05, 0.02, 0.02), mat4(s * 0.63, 0.52, -2.255));
    addBox('paint', 0.46, 0.018, 0.012, s * 0.63, 0.475, -2.262);
  }
  // quad exhausts (brushed titanium, polished lip)
  for (const x of [-0.265, -0.115, 0.115, 0.265]) {
    add('titanium', exhaustPipeGeo(), mat4(x, 0.515, -2.16));
    add('chrome', new THREE.TorusGeometry(0.058, 0.004, 6, 20), mat4(x, 0.515, -2.325));
    const bez = new THREE.TorusGeometry(0.072, 0.012, 8, 24);
    bez.scale(1.25, 1, 1);
    add('carbon', bez, mat4(x, 0.515, -2.24));
    add('black', new THREE.CircleGeometry(0.05, 16), mat4(x, 0.515, -2.22, 0, Math.PI, 0));
    exhaustTips.push(new THREE.Vector3(x, 0.515, -2.33));
  }
  // number plate + reverse lamps, mounted outside the lower bumper
  const plateZ = -2.235 - 0.012;
  addBox('black', 0.34, 0.10, 0.02, 0, 0.36, plateZ + 0.012);
  add('decal', remapUV(plane(0.34, 0.10), ...ATLAS_RECTS.plate), mat4(0, 0.36, plateZ - 0.002, 0, Math.PI, 0));
  addBox('drl', 0.03, 0.02, 0.01, 0.12, 0.44, plateZ - 0.004);
  addBox('drl', 0.03, 0.02, 0.01, -0.12, 0.44, plateZ - 0.004);
  // solid lower bumper loft
  add('carbon', bumperGeo());
  // diffuser + fins + rain light
  add('carbon', diffuserGeo());
  for (let i = 0; i < 7; i++) add('carbon', finGeo(-0.6 + i * 0.2));
  {
    const rl = roundedRectExtrude(0.12, 0.035, 0.012, 0.012);
    rl.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI));
    rl.translate(0, 0.27, -2.25);
    add('tailLight', rl);
  }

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
  add('paint', ducktailGeo(surf));
  add('black', topPatch(surf, -0.5, 0.5, -0.62, -0.60, 0.002, 8, 1));
  add('black', topPatch(surf, -0.5, 0.5, -1.50, -1.48, 0.002, 8, 1));
  add('black', topPatch(surf, -0.52, -0.50, -1.50, -0.60, 0.002, 1, 8));
  add('black', topPatch(surf, 0.50, 0.52, -1.50, -0.60, 0.002, 1, 8));
  add('black', topPatch(surf, -0.45, -0.25, -1.40, -1.55, 0.002, 4, 3));
  add('black', topPatch(surf, 0.25, 0.45, -1.40, -1.55, 0.002, 4, 3));

  /* ================= FRONT ================= */
  for (const s of [1, -1]) {
    add('black', eyeGeo(surf, s));
    add('drl', eyeLedGeo(surf, s, 0.30));
    add('drl', eyeLedGeo(surf, s, 0.70));
    for (const px of [0.50, 0.62, 0.74]) {
      const z = eyeZ(px, 0.50);
      add('chrome', new THREE.SphereGeometry(0.022, 12, 8), mat4(s * px, surf.topY(px, z), z));
    }
  }
  const intakeSpecs = [
    [-0.46, 0.46, 0.24, 0.36, 18, 6],
    [0.58, 0.80, 0.24, 0.40, 8, 6],
    [-0.80, -0.58, 0.24, 0.40, 8, 6]
  ];
  for (const [x0, x1, y0, y1, nx, ny] of intakeSpecs) {
    add('black', nosePatch(surf, x0, x1, y0, y1, 0.006, nx, ny, 4));
    const grille = nosePatch(surf, x0, x1, y0, y1, 0.010, nx, ny, 4);
    remapUV(grille, ...ATLAS_RECTS.grille);
    add('decal', grille);
    const mid = (y0 + y1) * 0.5;
    add('carbon', nosePatch(surf, x0, x1, mid - 0.006, mid + 0.006, 0.016, nx, 1, 0));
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
    // race number roundel (atlas, mirrored to read left-to-right)
    {
      const rg = roundelGeo(surf, s, 0.55, 0.05, 0.16);
      remapUV(rg, ...ATLAS_RECTS.number);
      add('decal', rg);
    }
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
  const trimF = mergeWheelTrim(wheelF);
  const trimR = mergeWheelTrim(wheelR);
  const caliper = withRM(norm(wheelF.caliper), TRIM_PROPS.caliper.rm);
  return {
    merged,
    wheelF: { tyre: wheelF.tyre, trim: trimF },
    wheelR: { tyre: wheelR.tyre, trim: trimR },
    caliper, mats, surf, exhaustTips
  };
}
function getShared(tex) { if (!SHARED) SHARED = buildShared(tex); return SHARED; }

/* ============================================================
   PUBLIC API
   ============================================================ */
export function createCar({ color, number, isPlayer, tex, envIntensity, liveEnv }) {
  const S = getShared(tex);
  const M = S.mats;
  const envInt = liveEnv ? 0.55 : (envIntensity || 1.0);
  const paintMaterial = createPaintMaterial(color, envInt);
  const brakeMat = new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff1408, emissiveIntensity: 3.0, roughness: 0.2, metalness: 0 });
  const atlasTex = makeAtlas(number);
  const decalMat = new THREE.MeshStandardMaterial({ map: atlasTex, transparent: true, alphaTest: 0.4, roughness: 0.4, metalness: 0.3, envMapIntensity: 1.2, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const boostMat = new THREE.MeshStandardMaterial({ color: 0x00aaff, emissive: 0x00aaff, emissiveIntensity: 0, transparent: true, opacity: 0.8 });

  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  let boostMesh = null;

  const matFor = (key) => {
    if (key === 'paint') return paintMaterial;
    if (key === 'tailLight') return brakeMat;
    if (key === 'decal') return decalMat;
    if (key === 'drl') return M.drl;
    if (key === 'trim') return M.trim;
    if (key === 'glass') return M.glass;
    return M.trim;
  };
  const castKeys = { paint: 1, trim: 1 };
  for (const key in S.merged) {
    const mesh = new THREE.Mesh(S.merged[key], matFor(key));
    mesh.castShadow = !!castKeys[key];
    mesh.receiveShadow = (key === 'paint' || key === 'trim' || key === 'glass');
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
    boostMesh = new THREE.Mesh(mergeGeometries(parts, false), boostMat);
    for (const g of parts) g.dispose();
    boostMesh.visible = false;
    body.add(boostMesh);
  }

  // wheels: outer steers, spin rolls, mirror inside spin, caliper on non-spinning mount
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
    const trim = new THREE.Mesh(wg.trim, M.trim); mirror.add(trim);
    const caliperMount = new THREE.Group();
    if (d.side < 0) caliperMount.rotation.y = Math.PI;
    outer.add(caliperMount);
    const caliper = new THREE.Mesh(S.caliper, M.trim); caliperMount.add(caliper);
    outer.userData.spin = spin;
    outer.userData.steer = d.steer;
    group.add(outer);
    wheels[d.name] = outer;
  }

  const api = {
    group, body, wheels, exhaustTips: S.exhaustTips, brakeLights: brakeMat, paintMaterial,
    setBrake(b) { brakeMat.emissiveIntensity = b ? 11 : 3.0; },
    setBoost(b) { boostMat.emissiveIntensity = b ? 5 : 0; if (boostMesh) boostMesh.visible = b; },
    setReverse(b) { /* merged into drl */ },
    setLiveEnv(t) { const sh = paintMaterial.userData.shader; if (sh) { sh.uniforms.uLiveEnv.value = t; sh.uniforms.uLiveEnvEnabled.value = t ? 1 : 0; } },
    update(dt) { const sh = paintMaterial.userData.shader; if (sh) sh.uniforms.uTime.value += dt; }
  };
  if (liveEnv) api.setLiveEnv(liveEnv);
  return api;
}
