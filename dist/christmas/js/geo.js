// A small geometry kit. Shapes are parametric grids with shared vertices, so
// closed surfaces have no shading seams. They are merged into one mesh carrying
// per-vertex colour, material (rough, metal, emissive, type), local coords and skin.
import * as THREE from 'three';
import { TAU, PI, lin, clamp, lerp, noise3, sstep } from './util.js';

export const T = { PLAIN: 0, EYE: 1, FACE: 2, SNOW: 3, KNIT: 4, WINDOW: 5, FUR: 6, SKIN: 7, WOOD: 8, NEEDLE: 9, STONE: 10, WRAP: 11, GROUND: 12 };

export function grid(nu, nv, fn, closeU = true, closeV = false) {
  const cu = closeU ? nu : nu + 1, cv = closeV ? nv : nv + 1, p = [], uv = [], idx = [];
  for (let j = 0; j < cv; j++) for (let i = 0; i < cu; i++) { const q = fn(i / nu, j / nv); p.push(q[0], q[1], q[2]); uv.push(i / nu, j / nv); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * cu + i, b = j * cu + (i + 1) % cu, c = ((j + 1) % cv) * cu + (i + 1) % cu, d = ((j + 1) % cv) * cu + i;
    idx.push(a, d, b, b, d, c);
  }
  const g = { p, uv, i: idx }; normals(g);
  // Collapse pole normals.
  if (closeU) for (const j of [0, cv - 1]) {
    const k = j * cu * 3; let same = true, s = [0, 0, 0];
    for (let i = 0; i < cu; i++) { for (let c = 0; c < 3; c++) { if (Math.abs(p[k + i * 3 + c] - p[k + c]) > 1e-6) same = false; s[c] += g.n[k + i * 3 + c]; } }
    if (same) { const l = Math.hypot(...s) || 1; for (let i = 0; i < cu; i++) for (let c = 0; c < 3; c++) g.n[k + i * 3 + c] = s[c] / l; }
  }
  return g;
}
export function normals(g) {
  const { p, i: ix } = g, n = new Array(p.length).fill(0);
  for (let k = 0; k < ix.length; k += 3) {
    const a = ix[k] * 3, b = ix[k + 1] * 3, c = ix[k + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const q of [a, b, c]) { n[q] += nx; n[q + 1] += ny; n[q + 2] += nz; }
  }
  for (let k = 0; k < n.length; k += 3) { const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1; n[k] /= l; n[k + 1] /= l; n[k + 2] /= l; }
  g.n = n; return g;
}
// Angles start at the back (-Z) so texture seams stay out of sight.
export const ellipsoid = (rx, ry = rx, rz = rx, nu = 20, nv = 14, warp) => grid(nu, nv, (u, v) => {
  const a = u * TAU + PI, b = v * PI, d = [Math.sin(b) * Math.sin(a), Math.cos(b), Math.sin(b) * Math.cos(a)];
  const k = warp ? warp(d) : 1; return [d[0] * rx * k, d[1] * ry * k, d[2] * rz * k];
});
// Part of a sphere from the +Y pole down to angle `th`.
export const cap = (r, th, nu = 18, nv = 8, warp) => grid(nu, nv, (u, v) => {
  const a = u * TAU + PI, b = v * th, d = [Math.sin(b) * Math.sin(a), Math.cos(b), Math.sin(b) * Math.cos(a)], k = warp ? warp(d) : 1;
  return [d[0] * r * k, d[1] * r * k, d[2] * r * k];
});
const cr = (a, b, c, d, t) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
export function along(pts, t) {
  const n = pts.length - 1, f = clamp(t) * n, i = Math.min(n - 1, Math.floor(f)), u = f - i;
  const g = k => pts[clamp(k, 0, n)];
  return pts[0].length ? pts[0].map((_, c) => cr(g(i - 1)[c], g(i)[c], g(i + 1)[c], g(i + 2)[c], u)) : cr(g(i - 1), g(i), g(i + 1), g(i + 2), u);
}
// Surface of revolution through [radius, y] points, listed top to bottom.
export const lathe = (pts, nu = 24, nv = 20, sx = 1, sz = 1, warp) => grid(nu, nv, (u, v) => {
  const [r0, y] = along(pts, v), a = u * TAU + PI, r = Math.max(0, r0) * (warp ? warp(a, y, v) : 1);
  return [Math.sin(a) * r * sx, y, Math.cos(a) * r * sz];
});
// Round-capped tube along a smooth path; r is a number, a list, or a function of v.
export function tube(pts, r, nu = 10, nv = 14, flat = 1, warp, c0 = .9) {
  const rad = typeof r === 'function' ? r : Array.isArray(r) ? v => along(r, v) : () => r;
  const C = [], F = [], capN = 3, N = nv;
  let up = new THREE.Vector3(0, 0, 1); const t0 = new THREE.Vector3(), q = new THREE.Vector3();
  const P = v => new THREE.Vector3(...along(pts, v));
  for (let j = 0; j <= N; j++) {
    const v = j / N, c = P(v); t0.copy(P(Math.min(1, v + .004))).sub(P(Math.max(0, v - .004))).normalize();
    if (j === 0 && Math.abs(t0.dot(up)) > .9) up.set(1, 0, 0);
    const x = new THREE.Vector3().crossVectors(up, t0).normalize(), y = new THREE.Vector3().crossVectors(t0, x).normalize(); up.copy(y);
    C.push(c); F.push([x, y, t0.clone()]);
  }
  const rows = [];
  for (let k = capN; k > 0; k--) { const a = k / capN * PI / 2; rows.push([0, Math.cos(a), -Math.sin(a)]); }
  for (let j = 0; j <= N; j++) rows.push([j / N, 1, 0]);
  for (let k = 1; k <= capN; k++) { const a = k / capN * PI / 2; rows.push([1, Math.cos(a), Math.sin(a)]); }
  const M = rows.length - 1;
  return grid(nu, M, (u, w) => {
    const [v, s, e] = rows[Math.round(w * M)], j = Math.round(v * N), R = rad(v), a = -u * TAU, k = warp ? warp(a, v) : 1;
    const [x, y, z] = F[j]; q.copy(C[j]).addScaledVector(x, Math.cos(a) * R * s * k).addScaledVector(y, Math.sin(a) * R * s * flat * k).addScaledVector(z, e * R * (e < 0 ? c0 : .9));
    return [q.x, q.y, q.z];
  });
}
export const torus = (R, r, nu = 28, nv = 10, warp, sx = 1, sz = 1) => grid(nu, nv, (u, v) => {
  const a = u * TAU + PI, b = -v * TAU, k = warp ? warp(a, b) : 1;
  return [Math.sin(a) * (R + Math.cos(b) * r * k) * sx, Math.sin(b) * r * k, Math.cos(a) * (R + Math.cos(b) * r * k) * sz];
}, true, true);
export function box(w, h, d) { return fromThree(new THREE.BoxGeometry(w, h, d)); }
export function rbox(w, h, d, r = .03, s = 3) { // box with rounded edges
  const N = s * 2 + 1, g = new THREE.BoxGeometry(1, 1, 1, N, N, N), P = g.attributes.position, p = [], n = [], e = [w / 2 - r, h / 2 - r, d / 2 - r];
  for (let i = 0; i < P.count; i++) {
    const raw = [P.getX(i), P.getY(i), P.getZ(i)], dir = raw.map(v => { const k = Math.round((v + .5) * N), t = k <= s ? 1 - k / s : 1 - (N - k) / s; return Math.sign(v) * Math.tan(t * PI / 4); });
    const l = Math.hypot(...dir) || 1;
    raw.forEach((v, c) => { p.push(Math.sign(v) * e[c] + dir[c] / l * r); n.push(dir[c] / l); });
  }
  return { p, n, uv: Array.from(g.attributes.uv.array), i: Array.from(g.index.array) };
}
export function fromThree(g) {
  if (!g.index) { const n = g.attributes.position.count; g.setIndex([...Array(n).keys()]); }
  return { p: Array.from(g.attributes.position.array), n: Array.from(g.attributes.normal.array), uv: Array.from((g.attributes.uv || { array: new Float32Array(g.attributes.position.count * 2) }).array), i: Array.from(g.index.array) };
}
export function extrude(pts, depth, bevel = .02, curve = 12) {
  const s = new THREE.Shape(); s.moveTo(...pts[0]); s.splineThru(pts.slice(1).map(q => new THREE.Vector2(...q))); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: curve }); g.translate(0, 0, -depth / 2); return fromThree(g);
}
export function poly(pts, depth, bevel = 0) { // straight-edged prism, profile in XY, extruded along Z
  const s = new THREE.Shape(pts.map(q => new THREE.Vector2(...q)));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 }); g.translate(0, 0, -depth / 2); return fromThree(g);
}
export const X = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

export class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; this.m = []; this.l = []; this.si = []; this.sw = []; this.i = []; }
  // o: { at: Matrix4, c: colour|fn(p,uv), r: rough, m: metal, e: emissive, t: type, loc: fn(p,uv,rawP), bone: n | fn(p)->[[b,w]...] }
  add(g, o = {}) {
    const base = this.p.length / 3, v = new THREE.Vector3(), M = o.at, N = M && new THREE.Matrix3().getNormalMatrix(M), flip = M && M.determinant() < 0;
    const cst = typeof o.c === 'function' ? null : Array.isArray(o.c) ? o.c : lin(o.c ?? 0xffffff);
    for (let k = 0; k < g.p.length; k += 3) {
      const raw = [g.p[k], g.p[k + 1], g.p[k + 2]], uv = [g.uv[k / 3 * 2], g.uv[k / 3 * 2 + 1]];
      v.set(...raw); if (M) v.applyMatrix4(M); const q = [v.x, v.y, v.z]; this.p.push(...q);
      v.set(g.n[k], g.n[k + 1], g.n[k + 2]); if (M) v.applyMatrix3(N).normalize(); this.n.push(v.x, v.y, v.z);
      let c = cst; if (!c) { c = o.c(q, uv, raw, v); if (typeof c === 'number') c = lin(c); } this.c.push(c[0], c[1], c[2]);
      this.m.push(o.r ?? .75, o.m ?? 0, o.e ?? 0, o.t ?? 0);
      const l = o.loc ? o.loc(q, uv, raw) : q; this.l.push(l[0], l[1], l[2]);
      let b = typeof o.bone === 'function' ? o.bone(q, uv) : [[o.bone ?? 0, 1]];
      this.si.push(b[0][0], b[1] ? b[1][0] : 0, 0, 0); this.sw.push(b[0][1], b[1] ? b[1][1] : 0, 0, 0);
    }
    for (let k = 0; k < g.i.length; k += 3) this.i.push(base + g.i[k], base + g.i[k + (flip ? 2 : 1)], base + g.i[k + (flip ? 1 : 2)]);
    return this;
  }
  build(skinned = false) {
    const g = new THREE.BufferGeometry(), F = (a, n) => new THREE.BufferAttribute(new Float32Array(a), n);
    g.setAttribute('position', F(this.p, 3)); g.setAttribute('normal', F(this.n, 3)); g.setAttribute('color', F(this.c, 3));
    g.setAttribute('aMat', F(this.m, 4)); g.setAttribute('aLoc', F(this.l, 3));
    if (skinned) { g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(this.si), 4)); g.setAttribute('skinWeight', F(this.sw, 4)); }
    g.setIndex(this.p.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.i), 1) : new THREE.BufferAttribute(new Uint16Array(this.i), 1));
    g.computeBoundingSphere(); return g;
  }
}
export const lumpy = (f, a, s = 0) => (p, q) => 1 + a * noise3(Math.sin(p) * f + s, Math.cos(p) * f + 5, Math.sin(q) * f * .5 + Math.cos(q) * 2);
export const lumpyD = (f, a, s = 0) => d => 1 + a * noise3(d[0] * f + s, d[1] * f + 3.3, d[2] * f + 9.1);
export { sstep, lerp };
