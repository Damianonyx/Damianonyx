import * as THREE from 'three';

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export function mix3(a, b, t) {
  if (Array.isArray(a)) return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return a + (b - a) * t;
}
export function remap(x, a, b, c, d) {
  if (a === b) return c;
  return c + (d - c) * ((x - a) / (b - a));
}
export function smooth(a, b, x) {
  if (a === b) return x < a ? 0 : 1;
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export function pulse(a, b, c, d, x) {
  return smooth(a, b, x) * (1 - smooth(c, d, x));
}
export function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
export function rng(seed) {
  let a = (seed >>> 0) || 1;
  const r = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.chance = (p) => r() < p;
  r.sign = () => (r() < 0.5 ? -1 : 1);
  return r;
}

export const SURF = {
  concrete: 0, plaster: 1, wood: 2, woodfine: 3, tile: 4, corrugated: 5,
  shutter: 6, stone: 7, paving: 8, asphalt: 9, brick: 10, kawara: 11,
  metal: 12, cloth: 13, panel: 14, mosaic: 15, plain: 20, steel: 21, sign: 30, signLit: 31,
};

const TAU = Math.PI * 2;
const _col = new THREE.Color();
const _warned = new Set();
function warnOnce(name) {
  if (_warned.has(name)) return;
  _warned.add(name);
  console.warn('Kit: missing atlas entry', name);
}
function norm3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}
function insetPoly(poly, d) {
  const n = poly.length;
  const norms = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    norms.push([-dy / l, dx / l]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const n0 = norms[(i - 1 + n) % n], n1 = norms[i];
    let mx = n0[0] + n1[0], my = n0[1] + n1[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) { out.push([poly[i][0] + n1[0] * d, poly[i][1] + n1[1] * d]); continue; }
    mx /= ml; my /= ml;
    const dot = mx * n1[0] + my * n1[1];
    const s = d / Math.max(0.2, dot);
    out.push([poly[i][0] + mx * s, poly[i][1] + my * s]);
  }
  return out;
}

export class Kit {
  constructor() {
    this.vcap = 1 << 14; this.icap = 1 << 16;
    this.pos = new Float32Array(this.vcap * 3);
    this.nrm = new Float32Array(this.vcap * 3);
    this.uv = new Float32Array(this.vcap * 2);
    this.tint = new Float32Array(this.vcap * 3);
    this.mat = new Float32Array(this.vcap * 4);
    this.ext = new Float32Array(this.vcap * 2);
    this.idx = new Uint32Array(this.icap);
    this.vcount = 0; this.icount = 0; this.count = 0;
    this._stack = [new THREE.Matrix4()];
    this._surf = { layer: 0, tint: [1, 1, 1], emit: 0, wet: 0.5, rough: 0, flick: 0, scale: 1 };
    this._uoff = 0; this._voff = 0;
  }

  push(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) {
    const m = new THREE.Matrix4();
    m.makeRotationY(ry);
    m.multiply(new THREE.Matrix4().makeRotationX(rx));
    m.multiply(new THREE.Matrix4().makeRotationZ(rz));
    if (s !== 1) m.scale(new THREE.Matrix4().makeScale(s, s, s));
    m.setPosition(x, y, z);
    const parent = this._stack[this._stack.length - 1];
    this._stack.push(new THREE.Matrix4().multiplyMatrices(parent, m));
    return this;
  }
  pop() { this._stack.pop(); return this; }
  at(x, y, z, ry, fn) { this.push(x, y, z, ry); fn(); this.pop(); return this; }
  toWorld(x, y, z) { return new THREE.Vector3(x, y, z).applyMatrix4(this._stack[this._stack.length - 1]); }
  dirToWorld(x, y, z) { return new THREE.Vector3(x, y, z).transformDirection(this._stack[this._stack.length - 1]); }

  surf(name, tint = '#ffffff', { emit = 0, wet = 0.5, rough = 0, scale = null, flick = 0 } = {}) {
    let layer = 20;
    if (typeof name === 'number') layer = name;
    else if (name !== 'plain') {
      const l = SURF[name];
      if (l !== undefined) layer = l;
      else console.warn('Kit: unknown surface', name);
    }
    let tr, tg, tb;
    if (Array.isArray(tint)) { tr = tint[0]; tg = tint[1]; tb = tint[2]; }
    else { _col.set(tint); tr = _col.r; tg = _col.g; tb = _col.b; }
    // atlas layers carry their own UVs: kill any leftover hash offset from a previous primitive
    if (layer >= 30) { this._uoff = 0; this._voff = 0; }
    const sc = scale === null ? (layer >= 30 ? 0 : 1) : scale;
    this._surf = { layer, tint: [tr, tg, tb], emit, wet, rough, flick, scale: sc };
    return this;
  }

  _growV() {
    const nc = this.vcap * 2;
    const np = new Float32Array(nc * 3); np.set(this.pos); this.pos = np;
    const nn = new Float32Array(nc * 3); nn.set(this.nrm); this.nrm = nn;
    const nu = new Float32Array(nc * 2); nu.set(this.uv); this.uv = nu;
    const nt = new Float32Array(nc * 3); nt.set(this.tint); this.tint = nt;
    const nm = new Float32Array(nc * 4); nm.set(this.mat); this.mat = nm;
    const ne = new Float32Array(nc * 2); ne.set(this.ext); this.ext = ne;
    this.vcap = nc;
  }
  _growI() {
    const nc = this.icap * 2;
    const ni = new Uint32Array(nc); ni.set(this.idx); this.idx = ni; this.icap = nc;
  }
  _vert(px, py, pz, nx, ny, nz, u, v) {
    if (this.vcount >= this.vcap) this._growV();
    const e = this._stack[this._stack.length - 1].elements;
    const wx = e[0] * px + e[4] * py + e[8] * pz + e[12];
    const wy = e[1] * px + e[5] * py + e[9] * pz + e[13];
    const wz = e[2] * px + e[6] * py + e[10] * pz + e[14];
    let ox = e[0] * nx + e[4] * ny + e[8] * nz;
    let oy = e[1] * nx + e[5] * ny + e[9] * nz;
    let oz = e[2] * nx + e[6] * ny + e[10] * nz;
    const ol = Math.hypot(ox, oy, oz);
    if (ol < 1e-12) { ox = 0; oy = 1; oz = 0; } else { ox /= ol; oy /= ol; oz /= ol; }
    const i = this.vcount++;
    const o3 = i * 3, o2 = i * 2, o4 = i * 4;
    this.pos[o3] = wx; this.pos[o3 + 1] = wy; this.pos[o3 + 2] = wz;
    this.nrm[o3] = ox; this.nrm[o3 + 1] = oy; this.nrm[o3 + 2] = oz;
    this.uv[o2] = u + this._uoff; this.uv[o2 + 1] = v + this._voff;
    const s = this._surf;
    this.tint[o3] = s.tint[0]; this.tint[o3 + 1] = s.tint[1]; this.tint[o3 + 2] = s.tint[2];
    this.mat[o4] = s.layer; this.mat[o4 + 1] = s.emit; this.mat[o4 + 2] = s.wet; this.mat[o4 + 3] = s.rough;
    this.ext[o2] = s.flick; this.ext[o2 + 1] = s.scale;
    return i;
  }
  _tri(a, b, c) {
    if (a === b || b === c || a === c) return;
    const p = this.pos;
    const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    const ux = p[b * 3] - ax, uy = p[b * 3 + 1] - ay, uz = p[b * 3 + 2] - az;
    const vx = p[c * 3] - ax, vy = p[c * 3 + 1] - ay, vz = p[c * 3 + 2] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-14) return;
    if (this.icount + 3 > this.icap) this._growI();
    this.idx[this.icount++] = a; this.idx[this.icount++] = b; this.idx[this.icount++] = c;
    this.count++;
  }
  _quad(pa, pb, pc, pd, na, nb, nc, nd, ua, ub, uc, ud, ref) {
    const ex = pb[0] - pa[0], ey = pb[1] - pa[1], ez = pb[2] - pa[2];
    const fx = pc[0] - pa[0], fy = pc[1] - pa[1], fz = pc[2] - pa[2];
    const cx = ey * fz - ez * fy, cy = ez * fx - ex * fz, cz = ex * fy - ey * fx;
    if (cx * ref[0] + cy * ref[1] + cz * ref[2] < 0) {
      let t = pb; pb = pd; pd = t;
      t = nb; nb = nd; nd = t;
      t = ub; ub = ud; ud = t;
    }
    const i0 = this._vert(pa[0], pa[1], pa[2], na[0], na[1], na[2], ua[0], ua[1]);
    const i1 = this._vert(pb[0], pb[1], pb[2], nb[0], nb[1], nb[2], ub[0], ub[1]);
    const i2 = this._vert(pc[0], pc[1], pc[2], nc[0], nc[1], nc[2], uc[0], uc[1]);
    const i3 = this._vert(pd[0], pd[1], pd[2], nd[0], nd[1], nd[2], ud[0], ud[1]);
    this._tri(i0, i1, i2); this._tri(i0, i2, i3);
  }
  _tri3(pa, na, ua, pb, nb, ub, pc, nc, uc, ref) {
    const ex = pb[0] - pa[0], ey = pb[1] - pa[1], ez = pb[2] - pa[2];
    const fx = pc[0] - pa[0], fy = pc[1] - pa[1], fz = pc[2] - pa[2];
    const cx = ey * fz - ez * fy, cy = ez * fx - ex * fz, cz = ex * fy - ey * fx;
    if (cx * ref[0] + cy * ref[1] + cz * ref[2] < 0) {
      let t = pb; pb = pc; pc = t;
      t = nb; nb = nc; nc = t;
      t = ub; ub = uc; uc = t;
    }
    const i0 = this._vert(pa[0], pa[1], pa[2], na[0], na[1], na[2], ua[0], ua[1]);
    const i1 = this._vert(pb[0], pb[1], pb[2], nb[0], nb[1], nb[2], ub[0], ub[1]);
    const i2 = this._vert(pc[0], pc[1], pc[2], nc[0], nc[1], nc[2], uc[0], uc[1]);
    this._tri(i0, i1, i2);
  }

  box(cx, cy, cz, w, h, d, { bevel = 0, faces = 'xXyYzZ', grain = null, fixed = false } = {}) {
    if (!(w > 0) || !(h > 0) || !(d > 0)) return this;
    const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
    const x0 = cx - hw, x1 = cx + hw, y0 = cy - hh, y1 = cy + hh, z0 = cz - hd, z1 = cz + hd;
    if (fixed) { this._uoff = 0; this._voff = 0; }
    else {
      const seed = cx * 12.9898 + cy * 78.233 + cz * 37.719 + w * 0.71 + h * 1.37 + d * 2.13;
      this._uoff = hash1(seed) * 4; this._voff = hash1(seed + 1.7) * 4;
    }
    const layer = this._surf.layer;
    const emitFace = (cs, uvs, n, lu, lv) => {
      let sw = false;
      if (grain === 'v' || (grain === null && layer === SURF.woodfine)) sw = lu > lv;
      else if (grain === 'u') sw = lv > lu;
      let uu = uvs;
      if (sw) uu = [[uvs[0][1], uvs[0][0]], [uvs[1][1], uvs[1][0]], [uvs[2][1], uvs[2][0]], [uvs[3][1], uvs[3][0]]];
      this._quad(cs[0], cs[1], cs[2], cs[3], n, n, n, n, uu[0], uu[1], uu[2], uu[3], n);
    };
    const b = Math.min(bevel, 0.45 * Math.min(w, h, d));
    if (b > 1e-6) {
      const ix0 = x0 + b, ix1 = x1 - b, iy0 = y0 + b, iy1 = y1 - b, iz0 = z0 + b, iz1 = z1 - b;
      emitFace([[x0, iy0, iz0], [x0, iy0, iz1], [x0, iy1, iz1], [x0, iy1, iz0]], [[iz0, iy0], [iz1, iy0], [iz1, iy1], [iz0, iy1]], [-1, 0, 0], d - 2 * b, h - 2 * b);
      emitFace([[x1, iy0, iz1], [x1, iy0, iz0], [x1, iy1, iz0], [x1, iy1, iz1]], [[iz1, iy0], [iz0, iy0], [iz0, iy1], [iz1, iy1]], [1, 0, 0], d - 2 * b, h - 2 * b);
      emitFace([[ix0, y0, iz0], [ix1, y0, iz0], [ix1, y0, iz1], [ix0, y0, iz1]], [[ix0, iz0], [ix1, iz0], [ix1, iz1], [ix0, iz1]], [0, -1, 0], w - 2 * b, d - 2 * b);
      emitFace([[ix0, y1, iz1], [ix1, y1, iz1], [ix1, y1, iz0], [ix0, y1, iz0]], [[ix0, iz1], [ix1, iz1], [ix1, iz0], [ix0, iz0]], [0, 1, 0], w - 2 * b, d - 2 * b);
      emitFace([[ix1, iy0, z0], [ix0, iy0, z0], [ix0, iy1, z0], [ix1, iy1, z0]], [[ix1, iy0], [ix0, iy0], [ix0, iy1], [ix1, iy1]], [0, 0, -1], w - 2 * b, h - 2 * b);
      emitFace([[ix0, iy0, z1], [ix1, iy0, z1], [ix1, iy1, z1], [ix0, iy1, z1]], [[ix0, iy0], [ix1, iy0], [ix1, iy1], [ix0, iy1]], [0, 0, 1], w - 2 * b, h - 2 * b);
      const bs = b * Math.SQRT2;
      for (let a = 0; a < 2; a++) {
        const sx = a ? 1 : -1, xe = sx > 0 ? x1 : x0;
        for (let c = 0; c < 2; c++) {
          const sy = c ? 1 : -1, ye = sy > 0 ? y1 : y0;
          const n = norm3(sx, sy, 0);
          const p0 = [xe, sy > 0 ? iy1 : iy0, iz0], p1 = [xe, sy > 0 ? iy1 : iy0, iz1];
          const p2 = [sx > 0 ? ix1 : ix0, ye, iz1], p3 = [sx > 0 ? ix1 : ix0, ye, iz0];
          this._quad(p0, p1, p2, p3, n, n, n, n, [iz0, 0], [iz1, 0], [iz1, bs], [iz0, bs], n);
        }
      }
      for (let a = 0; a < 2; a++) {
        const sx = a ? 1 : -1, xe = sx > 0 ? x1 : x0;
        for (let c = 0; c < 2; c++) {
          const sz = c ? 1 : -1, ze = sz > 0 ? z1 : z0;
          const n = norm3(sx, 0, sz);
          const p0 = [xe, iy0, sz > 0 ? iz1 : iz0], p1 = [xe, iy1, sz > 0 ? iz1 : iz0];
          const p2 = [sx > 0 ? ix1 : ix0, iy1, ze], p3 = [sx > 0 ? ix1 : ix0, iy0, ze];
          this._quad(p0, p1, p2, p3, n, n, n, n, [iy0, 0], [iy1, 0], [iy1, bs], [iy0, bs], n);
        }
      }
      for (let a = 0; a < 2; a++) {
        const sy = a ? 1 : -1, ye = sy > 0 ? y1 : y0;
        for (let c = 0; c < 2; c++) {
          const sz = c ? 1 : -1, ze = sz > 0 ? z1 : z0;
          const n = norm3(0, sy, sz);
          const p0 = [ix0, ye, sz > 0 ? iz1 : iz0], p1 = [ix1, ye, sz > 0 ? iz1 : iz0];
          const p2 = [ix1, sy > 0 ? iy1 : iy0, ze], p3 = [ix0, sy > 0 ? iy1 : iy0, ze];
          this._quad(p0, p1, p2, p3, n, n, n, n, [ix0, 0], [ix1, 0], [ix1, bs], [ix0, bs], n);
        }
      }
      for (let a = 0; a < 2; a++) {
        const sx = a ? 1 : -1, xe = sx > 0 ? x1 : x0;
        for (let c = 0; c < 2; c++) {
          const sy = c ? 1 : -1, ye = sy > 0 ? y1 : y0;
          for (let e = 0; e < 2; e++) {
            const sz = e ? 1 : -1, ze = sz > 0 ? z1 : z0;
            const n = norm3(sx, sy, sz);
            const pa = [xe, sy > 0 ? iy1 : iy0, sz > 0 ? iz1 : iz0];
            const pb = [sx > 0 ? ix1 : ix0, ye, sz > 0 ? iz1 : iz0];
            const pc = [sx > 0 ? ix1 : ix0, sy > 0 ? iy1 : iy0, ze];
            this._tri3(pa, n, [(pa[0] + pa[1]) * 0.7071, pa[2]], pb, n, [(pb[0] + pb[1]) * 0.7071, pb[2]], pc, n, [(pc[0] + pc[1]) * 0.7071, pc[2]], n);
          }
        }
      }
    } else {
      const defs = [
        ['x', [-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [[z0, y0], [z1, y0], [z1, y1], [z0, y1]], d, h],
        ['X', [1, 0, 0], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [[z1, y0], [z0, y0], [z0, y1], [z1, y1]], d, h],
        ['y', [0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], w, d],
        ['Y', [0, 1, 0], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [[x0, z1], [x1, z1], [x1, z0], [x0, z0]], w, d],
        ['z', [0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [[x1, y0], [x0, y0], [x0, y1], [x1, y1]], w, h],
        ['Z', [0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], w, h],
      ];
      for (let i = 0; i < defs.length; i++) {
        const df = defs[i];
        if (!faces.includes(df[0])) continue;
        emitFace(df[2], df[3], df[1], df[4], df[5]);
      }
    }
    return this;
  }

  cyl(x, y, z, r0, r1, h, seg = 12, { caps = true } = {}) {
    if (seg < 3) seg = 3;
    const seed = x * 12.9898 + y * 78.233 + z * 37.719 + r0 * 3.1 + r1 * 5.7 + h * 7.3;
    this._uoff = hash1(seed) * 4; this._voff = hash1(seed + 2.3) * 4;
    const dr = r1 - r0;
    const slant = Math.hypot(h, dr);
    const nl = Math.hypot(h, dr) || 1;
    const rm = (r0 + r1) * 0.5;
    for (let i = 0; i < seg; i++) {
      const th0 = i / seg * TAU, th1 = (i + 1) / seg * TAU;
      const c0 = Math.cos(th0), s0 = Math.sin(th0), c1 = Math.cos(th1), s1 = Math.sin(th1);
      const n0 = [c0 * h / nl, -dr / nl, s0 * h / nl];
      const n1 = [c1 * h / nl, -dr / nl, s1 * h / nl];
      const p00 = [x + r0 * c0, y, z + r0 * s0], p01 = [x + r0 * c1, y, z + r0 * s1];
      const p10 = [x + r1 * c0, y + h, z + r1 * s0], p11 = [x + r1 * c1, y + h, z + r1 * s1];
      const u0 = th0 * rm, u1 = th1 * rm;
      const ref = [(n0[0] + n1[0]) * 0.5, (n0[1] + n1[1]) * 0.5, (n0[2] + n1[2]) * 0.5];
      this._quad(p00, p01, p11, p10, n0, n1, n1, n0, [u0, 0], [u1, 0], [u1, slant], [u0, slant], ref);
    }
    if (caps) {
      if (r0 > 1e-6) {
        const n = [0, -1, 0];
        for (let i = 0; i < seg; i++) {
          const th0 = i / seg * TAU, th1 = (i + 1) / seg * TAU;
          const c0 = Math.cos(th0), s0 = Math.sin(th0), c1 = Math.cos(th1), s1 = Math.sin(th1);
          const p0 = [x, y, z], p1 = [x + r0 * c0, y, z + r0 * s0], p2 = [x + r0 * c1, y, z + r0 * s1];
          this._tri3(p0, n, [0, 0], p1, n, [p1[0], p1[2]], p2, n, [p2[0], p2[2]], n);
        }
      }
      if (r1 > 1e-6) {
        const n = [0, 1, 0];
        for (let i = 0; i < seg; i++) {
          const th0 = i / seg * TAU, th1 = (i + 1) / seg * TAU;
          const c0 = Math.cos(th0), s0 = Math.sin(th0), c1 = Math.cos(th1), s1 = Math.sin(th1);
          const p0 = [x, y + h, z], p1 = [x + r1 * c0, y + h, z + r1 * s0], p2 = [x + r1 * c1, y + h, z + r1 * s1];
          this._tri3(p0, n, [0, 0], p1, n, [p1[0], p1[2]], p2, n, [p2[0], p2[2]], n);
        }
      }
    }
    return this;
  }

  _lathe(profile, seg, uvFn) {
    const n = profile.length;
    if (n < 2) return;
    const segN = [];
    for (let j = 0; j < n - 1; j++) {
      const dr = profile[j + 1][0] - profile[j][0];
      const dy = profile[j + 1][1] - profile[j][1];
      const l = Math.hypot(dr, dy) || 1;
      segN.push([dy / l, -dr / l]);
    }
    const cum = [0];
    for (let j = 1; j < n; j++) cum.push(cum[j - 1] + Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]));
    const norms = [];
    const crease = Math.cos(50 * Math.PI / 180);
    for (let j = 0; j < n; j++) {
      if (j === 0) norms.push([segN[0]]);
      else if (j === n - 1) norms.push([segN[n - 2]]);
      else {
        const a = segN[j - 1], b = segN[j];
        if (a[0] * b[0] + a[1] * b[1] < crease) norms.push([a, b]);
        else {
          let mx = a[0] + b[0], my = a[1] + b[1];
          const l = Math.hypot(mx, my) || 1;
          norms.push([[mx / l, my / l]]);
        }
      }
    }
    for (let j = 0; j < n - 1; j++) {
      const r0 = profile[j][0], y0 = profile[j][1];
      const r1 = profile[j + 1][0], y1 = profile[j + 1][1];
      const nb = norms[j][norms[j].length - 1];
      const nt = norms[j + 1][0];
      for (let i = 0; i < seg; i++) {
        const th0 = i / seg * TAU, th1 = (i + 1) / seg * TAU;
        const c0 = Math.cos(th0), s0 = Math.sin(th0), c1 = Math.cos(th1), s1 = Math.sin(th1);
        const p00 = [r0 * c0, y0, r0 * s0], p01 = [r0 * c1, y0, r0 * s1];
        const p10 = [r1 * c0, y1, r1 * s0], p11 = [r1 * c1, y1, r1 * s1];
        const n00 = [nb[0] * c0, nb[1], nb[0] * s0], n01 = [nb[0] * c1, nb[1], nb[0] * s1];
        const n10 = [nt[0] * c0, nt[1], nt[0] * s0], n11 = [nt[0] * c1, nt[1], nt[0] * s1];
        const uv00 = uvFn(j, i, th0, r0, y0, cum[j]);
        const uv01 = uvFn(j, i + 1, th1, r0, y0, cum[j]);
        const uv10 = uvFn(j + 1, i, th0, r1, y1, cum[j + 1]);
        const uv11 = uvFn(j + 1, i + 1, th1, r1, y1, cum[j + 1]);
        const ref = [(n00[0] + n11[0]) * 0.5, (n00[1] + n11[1]) * 0.5, (n00[2] + n11[2]) * 0.5];
        this._quad(p00, p01, p11, p10, n00, n01, n11, n10, uv00, uv01, uv11, uv10, ref);
      }
    }
  }
  lathe(profile, x, y, z, seg = 24) {
    this.at(x, y, z, 0, () => {
      this._lathe(profile, seg, (j, i, theta, r, yy, cum) => [theta * r, cum]);
    });
    return this;
  }

  tube(points, r, seg = 6, { closed = false, caps = true } = {}) {
    const n = points.length;
    if (n < 2 || seg < 3) return this;
    const seed = points[0][0] * 12.9898 + points[0][1] * 78.233 + points[0][2] * 37.719 + r * 5.1 + n * 0.37;
    this._uoff = hash1(seed) * 4; this._voff = hash1(seed + 2.9) * 4;
    const P = new Array(n);
    for (let i = 0; i < n; i++) P[i] = new THREE.Vector3(points[i][0], points[i][1], points[i][2]);
    const T = new Array(n);
    for (let i = 0; i < n; i++) {
      let t;
      if (closed) t = new THREE.Vector3().subVectors(P[(i + 1) % n], P[(i - 1 + n) % n]);
      else if (i === 0) t = new THREE.Vector3().subVectors(P[1], P[0]);
      else if (i === n - 1) t = new THREE.Vector3().subVectors(P[n - 1], P[n - 2]);
      else t = new THREE.Vector3().subVectors(P[i + 1], P[i - 1]);
      if (t.lengthSq() < 1e-12) t.set(0, 1, 0);
      T[i] = t.normalize();
    }
    const Ns = new Array(n);
    {
      const n0 = new THREE.Vector3(0, 1, 0);
      if (Math.abs(n0.dot(T[0])) > 0.9) n0.set(1, 0, 0);
      n0.addScaledVector(T[0], -n0.dot(T[0])).normalize();
      Ns[0] = n0;
    }
    const q = new THREE.Quaternion();
    for (let i = 1; i < n; i++) {
      q.setFromUnitVectors(T[i - 1], T[i]);
      const ni = Ns[i - 1].clone().applyQuaternion(q);
      ni.addScaledVector(T[i], -ni.dot(T[i])).normalize();
      Ns[i] = ni;
    }
    if (closed) {
      q.setFromUnitVectors(T[n - 1], T[0]);
      const ne = Ns[n - 1].clone().applyQuaternion(q);
      ne.addScaledVector(T[0], -ne.dot(T[0])).normalize();
      const cr = new THREE.Vector3().crossVectors(Ns[0], ne);
      const ang = Math.atan2(T[0].dot(cr), Ns[0].dot(ne));
      for (let i = 0; i < n; i++) {
        q.setFromAxisAngle(T[i], -ang * (i / n));
        Ns[i].applyQuaternion(q);
      }
    }
    const Bs = new Array(n);
    for (let i = 0; i < n; i++) Bs[i] = new THREE.Vector3().crossVectors(T[i], Ns[i]).normalize();
    const cum = new Array(n);
    cum[0] = 0;
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + P[i].distanceTo(P[i - 1]);
    const rings = new Array(n);
    for (let i = 0; i < n; i++) {
      const ring = new Array(seg + 1);
      for (let j = 0; j <= seg; j++) {
        const phi = j / seg * TAU, c = Math.cos(phi), s = Math.sin(phi);
        const nx = Ns[i].x * c + Bs[i].x * s, ny = Ns[i].y * c + Bs[i].y * s, nz = Ns[i].z * c + Bs[i].z * s;
        ring[j] = this._vert(P[i].x + r * nx, P[i].y + r * ny, P[i].z + r * nz, nx, ny, nz, phi * r, cum[i]);
      }
      rings[i] = ring;
    }
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = rings[i], b = rings[(i + 1) % n];
      for (let j = 0; j < seg; j++) {
        this._tri(a[j], a[j + 1], b[j + 1]);
        this._tri(a[j], b[j + 1], b[j]);
      }
    }
    if (caps && !closed) {
      const n0 = [-T[0].x, -T[0].y, -T[0].z];
      const ring0 = new Array(seg + 1);
      for (let j = 0; j <= seg; j++) {
        const phi = j / seg * TAU, c = Math.cos(phi), s = Math.sin(phi);
        const nx = Ns[0].x * c + Bs[0].x * s, ny = Ns[0].y * c + Bs[0].y * s, nz = Ns[0].z * c + Bs[0].z * s;
        ring0[j] = this._vert(P[0].x + r * nx, P[0].y + r * ny, P[0].z + r * nz, n0[0], n0[1], n0[2], c * r, s * r);
      }
      const ci0 = this._vert(P[0].x, P[0].y, P[0].z, n0[0], n0[1], n0[2], 0, 0);
      for (let j = 0; j < seg; j++) this._tri(ci0, ring0[j + 1], ring0[j]);
      const n1 = [T[n - 1].x, T[n - 1].y, T[n - 1].z];
      const ring1 = new Array(seg + 1);
      for (let j = 0; j <= seg; j++) {
        const phi = j / seg * TAU, c = Math.cos(phi), s = Math.sin(phi);
        const nx = Ns[n - 1].x * c + Bs[n - 1].x * s, ny = Ns[n - 1].y * c + Bs[n - 1].y * s, nz = Ns[n - 1].z * c + Bs[n - 1].z * s;
        ring1[j] = this._vert(P[n - 1].x + r * nx, P[n - 1].y + r * ny, P[n - 1].z + r * nz, n1[0], n1[1], n1[2], c * r, s * r);
      }
      const ci1 = this._vert(P[n - 1].x, P[n - 1].y, P[n - 1].z, n1[0], n1[1], n1[2], 0, 0);
      for (let j = 0; j < seg; j++) this._tri(ci1, ring1[j], ring1[j + 1]);
    }
    return this;
  }

  sphere(x, y, z, r, seg = 12, sy = 1) {
    if (seg < 3) seg = 3;
    const seed = x * 12.9898 + y * 78.233 + z * 37.719 + r * 3.7;
    this._uoff = hash1(seed) * 4; this._voff = hash1(seed + 1.1) * 4;
    const rings = [];
    for (let i = 0; i <= seg; i++) {
      const th = i / seg * Math.PI;
      const st = Math.sin(th), ct = Math.cos(th);
      const ring = [];
      for (let j = 0; j <= seg; j++) {
        const ph = j / seg * TAU;
        const cp = Math.cos(ph), sp = Math.sin(ph);
        const px = r * st * cp, py = r * sy * ct, pz = r * st * sp;
        let nx = px / (r * r), ny = py / ((r * sy) * (r * sy)), nz = pz / (r * r);
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        ring.push([x + px, y + py, z + pz, nx, ny, nz, ph * r, th * r]);
      }
      rings.push(ring);
    }
    for (let i = 0; i < seg; i++) {
      for (let j = 0; j < seg; j++) {
        const a = rings[i][j], b = rings[i][j + 1], c = rings[i + 1][j + 1], d = rings[i + 1][j];
        const ref = [(a[3] + c[3]) * 0.5, (a[4] + c[4]) * 0.5, (a[5] + c[5]) * 0.5];
        this._quad([a[0], a[1], a[2]], [b[0], b[1], b[2]], [c[0], c[1], c[2]], [d[0], d[1], d[2]],
          [a[3], a[4], a[5]], [b[3], b[4], b[5]], [c[3], c[4], c[5]], [d[3], d[4], d[5]],
          [a[6], a[7]], [b[6], b[7]], [c[6], c[7]], [d[6], d[7]], ref);
      }
    }
    return this;
  }

  torus(x, y, z, R, r, seg = 24, tseg = 8) {
    if (seg < 3) seg = 3;
    if (tseg < 3) tseg = 3;
    const seed = x * 12.9898 + y * 78.233 + z * 37.719 + R * 2.3 + r * 4.1;
    this._uoff = hash1(seed) * 4; this._voff = hash1(seed + 0.7) * 4;
    const pt = (th, ph) => {
      const ct = Math.cos(th), st = Math.sin(th), cp = Math.cos(ph), sp = Math.sin(ph);
      return { p: [x + (R + r * cp) * ct, y + (R + r * cp) * st, z + r * sp], n: [cp * ct, cp * st, sp] };
    };
    for (let i = 0; i < seg; i++) {
      const th0 = i / seg * TAU, th1 = (i + 1) / seg * TAU;
      for (let j = 0; j < tseg; j++) {
        const ph0 = j / tseg * TAU, ph1 = (j + 1) / tseg * TAU;
        const a = pt(th0, ph0), b = pt(th0, ph1), c = pt(th1, ph1), d = pt(th1, ph0);
        const ref = [(a.n[0] + c.n[0]) * 0.5, (a.n[1] + c.n[1]) * 0.5, (a.n[2] + c.n[2]) * 0.5];
        this._quad(a.p, b.p, c.p, d.p, a.n, b.n, c.n, d.n,
          [ph0 * r, th0 * R], [ph1 * r, th0 * R], [ph1 * r, th1 * R], [ph0 * r, th1 * R], ref);
      }
    }
    return this;
  }

  prism(poly, depth, { bevel = 0 } = {}) {
    const n = poly.length;
    if (n < 3 || !(depth > 0)) return this;
    const seed = poly[0][0] * 12.9898 + poly[0][1] * 78.233 + depth * 37.719 + n * 3.3;
    this._uoff = hash1(seed) * 4; this._voff = hash1(seed + 1.9) * 4;
    let bb = Math.max(0, bevel);
    if (bb > 0) {
      let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
      for (let i = 0; i < n; i++) {
        minx = Math.min(minx, poly[i][0]); maxx = Math.max(maxx, poly[i][0]);
        miny = Math.min(miny, poly[i][1]); maxy = Math.max(maxy, poly[i][1]);
      }
      bb = Math.min(bb, 0.45 * depth, 0.45 * (maxx - minx), 0.45 * (maxy - miny));
    }
    const tri = (p) => {
      let t = null;
      try { t = THREE.ShapeUtils.triangulateShape(p.map((q) => new THREE.Vector2(q[0], q[1])), []); } catch (e) { t = null; }
      if (!t) { t = []; for (let i = 1; i < p.length - 1; i++) t.push([0, i, i + 1]); }
      return t;
    };
    const face = (p, z, normal) => {
      const ts = tri(p);
      for (let i = 0; i < ts.length; i++) {
        const a = p[ts[i][0]], b = p[ts[i][1]], c = p[ts[i][2]];
        this._tri3([a[0], a[1], z], normal, [a[0], a[1]], [b[0], b[1], z], normal, [b[0], b[1]], [c[0], c[1], z], normal, [c[0], c[1]], normal);
      }
    };
    const edgeN = (a, b) => {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      return [dy / l, -dx / l, 0];
    };
    if (bb <= 1e-6) {
      face(poly, depth, [0, 0, 1]);
      face(poly, 0, [0, 0, -1]);
      for (let i = 0; i < n; i++) {
        const a = poly[i], b = poly[(i + 1) % n];
        const en = edgeN(a, b);
        const p0 = [a[0], a[1], 0], p1 = [b[0], b[1], 0], p2 = [b[0], b[1], depth], p3 = [a[0], a[1], depth];
        this._quad(p0, p1, p2, p3, en, en, en, en, [0, 0], [1, 0], [1, depth], [0, depth], en);
      }
    } else {
      const ins = insetPoly(poly, bb);
      face(ins, depth, [0, 0, 1]);
      face(ins, 0, [0, 0, -1]);
      const zf = depth - bb;
      for (let i = 0; i < n; i++) {
        const a = poly[i], b = poly[(i + 1) % n];
        const ia = ins[i], ib = ins[(i + 1) % n];
        const en = edgeN(a, b);
        const el = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        // main wall
        {
          const p0 = [a[0], a[1], bb], p1 = [b[0], b[1], bb], p2 = [b[0], b[1], zf], p3 = [a[0], a[1], zf];
          this._quad(p0, p1, p2, p3, en, en, en, en, [0, 0], [el, 0], [el, zf - bb], [0, zf - bb], en);
        }
        // front chamfer
        {
          const nf = norm3(en[0], en[1], 1);
          const p0 = [a[0], a[1], zf], p1 = [b[0], b[1], zf], p2 = [ib[0], ib[1], depth], p3 = [ia[0], ia[1], depth];
          this._quad(p0, p1, p2, p3, nf, nf, nf, nf, [0, 0], [el, 0], [el, bb * Math.SQRT2], [0, bb * Math.SQRT2], nf);
        }
        // back chamfer
        {
          const nb = norm3(en[0], en[1], -1);
          const p0 = [ia[0], ia[1], 0], p1 = [ib[0], ib[1], 0], p2 = [b[0], b[1], bb], p3 = [a[0], a[1], bb];
          this._quad(p0, p1, p2, p3, nb, nb, nb, nb, [0, 0], [el, 0], [el, bb * Math.SQRT2], [0, bb * Math.SQRT2], nb);
        }
      }
    }
    return this;
  }

  quad(a, b, c, d, { uv } = {}) {
    const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
    const fx = c[0] - a[0], fy = c[1] - a[1], fz = c[2] - a[2];
    const n = norm3(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx);
    const uvs = uv || [[0, 0], [1, 0], [1, 1], [0, 1]];
    this._quad(a, b, c, d, n, n, n, n, uvs[0], uvs[1], uvs[2], uvs[3], n);
    return this;
  }

  sign(name, x, y, z, w, h, ry = 0, { emit = 1, lit = false, flick = 0, tint = '#ffffff', wet = 0.3, two = false } = {}) {
    const rect = (Kit.atlas && Kit.atlas.rects) ? Kit.atlas.rects[name] : null;
    if (!rect) warnOnce(name);
    const u0 = rect ? rect.u0 : 0, u1 = rect ? rect.u1 : 0;
    const v0 = rect ? rect.v0 : 0, v1 = rect ? rect.v1 : 0;
    const aspect = rect ? rect.aspect : 1;
    if (h == null) h = w / (aspect || 1);
    this.surf('plain', tint, { emit, wet, rough: 0, scale: 0, flick });
    this._surf.layer = lit ? 31 : 30;
    this._uoff = 0; this._voff = 0;
    this.at(x, y, z, ry, () => {
      const hw = w * 0.5, hh = h * 0.5;
      const n = [0, 0, 1];
      this._quad([-hw, -hh, 0], [hw, -hh, 0], [hw, hh, 0], [-hw, hh, 0], n, n, n, n,
        [u0, v0], [u1, v0], [u1, v1], [u0, v1], n);
      if (two) {
        const zb = -0.004, bn = [0, 0, -1];
        this._quad([-hw, -hh, zb], [hw, -hh, zb], [hw, hh, zb], [-hw, hh, zb], bn, bn, bn, bn,
          [u1, v0], [u0, v0], [u0, v1], [u1, v1], bn);
      }
    });
    return this;
  }

  grid(name, nx, ny, fn, { emit = 0, lit = true, flick = 0, wet = 0.3, tint = '#ffffff', two = false, sway = null, uv = [0, 0, 1, 1] } = {}) {
    nx = Math.max(1, nx | 0); ny = Math.max(1, ny | 0);
    const rect = (Kit.atlas && Kit.atlas.rects) ? Kit.atlas.rects[name] : null;
    const isAtlas = !!rect;
    if (!isAtlas && SURF[name] === undefined) { warnOnce(name); return this; }
    let u0 = 0, v0 = 0, u1 = 1, v1 = 1;
    if (isAtlas) {
      this.surf('plain', tint, { emit, wet, rough: 0, scale: 0, flick });
      this._surf.layer = lit ? 31 : 30;
      this._uoff = 0; this._voff = 0;
      u0 = rect.u0; v0 = rect.v0; u1 = rect.u1; v1 = rect.v1;
    }
    const fu0 = uv[0], fv0 = uv[1], fu1 = uv[2], fv1 = uv[3];
    const eps = 1e-3;
    const cols = nx + 1, rows = ny + 1, nv = cols * rows;
    const pos = new Array(nv), nrm = new Array(nv), tuv = new Array(nv);
    const P = (u, v) => fn(u, v);
    const Nrm = (u, v) => {
      const a = P(Math.max(0, u - eps), v), b = P(Math.min(1, u + eps), v);
      const c = P(u, Math.max(0, v - eps)), d = P(u, Math.min(1, v + eps));
      const dux = b[0] - a[0], duy = b[1] - a[1], duz = b[2] - a[2];
      const dvx = d[0] - c[0], dvy = d[1] - c[1], dvz = d[2] - c[2];
      let x = duy * dvz - duz * dvy, y = duz * dvx - dux * dvz, z = dux * dvy - duy * dvx;
      const l = Math.hypot(x, y, z) || 1;
      return [x / l, y / l, z / l];
    };
    for (let j = 0; j < rows; j++) {
      const v = j / ny;
      for (let i = 0; i < cols; i++) {
        const u = i / nx;
        const k = j * cols + i;
        const p = P(u, v);
        pos[k] = [p[0], p[1], p[2]];
        nrm[k] = Nrm(u, v);
        tuv[k] = isAtlas
          ? [u0 + (u1 - u0) * (fu0 + (fu1 - fu0) * u), v0 + (v1 - v0) * (fv0 + (fv1 - fv0) * v)]
          : [0, 0];
      }
    }
    if (!isAtlas) {
      for (let j = 0; j < rows; j++) {
        let acc = 0;
        for (let i = 0; i < cols; i++) {
          const k = j * cols + i;
          if (i > 0) {
            const p0 = pos[k - 1], p1 = pos[k];
            acc += Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
          }
          tuv[k][0] = acc;
        }
      }
      for (let i = 0; i < cols; i++) {
        let acc = 0;
        for (let j = 0; j < rows; j++) {
          const k = j * cols + i;
          if (j > 0) {
            const p0 = pos[k - cols], p1 = pos[k];
            acc += Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
          }
          tuv[k][1] = acc;
        }
      }
    }
    const idx = new Int32Array(nv);
    for (let j = 0; j < rows; j++) {
      const v = j / ny;
      for (let i = 0; i < cols; i++) {
        const u = i / nx;
        const k = j * cols + i;
        const vi = this._vert(pos[k][0], pos[k][1], pos[k][2], nrm[k][0], nrm[k][1], nrm[k][2], tuv[k][0], tuv[k][1]);
        if (isAtlas) this.ext[vi * 2 + 1] = sway ? sway(u, v) : 0;
        idx[k] = vi;
      }
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = idx[j * cols + i], b = idx[j * cols + i + 1], c = idx[(j + 1) * cols + i + 1], d = idx[(j + 1) * cols + i];
        this._tri(a, b, c);
        this._tri(a, c, d);
      }
    }
    if (two) {
      const bidx = new Int32Array(nv);
      for (let j = 0; j < rows; j++) {
        const v = j / ny;
        for (let i = 0; i < cols; i++) {
          const u = i / nx;
          const k = j * cols + i;
          const p = pos[k], n = nrm[k];
          const vi = this._vert(p[0] - n[0] * 0.003, p[1] - n[1] * 0.003, p[2] - n[2] * 0.003, -n[0], -n[1], -n[2], tuv[k][0], tuv[k][1]);
          if (isAtlas) this.ext[vi * 2 + 1] = sway ? sway(u, v) : 0;
          bidx[k] = vi;
        }
      }
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const a = bidx[j * cols + i], b = bidx[j * cols + i + 1], c = bidx[(j + 1) * cols + i + 1], d = bidx[(j + 1) * cols + i];
          this._tri(a, c, b);
          this._tri(a, d, c);
        }
      }
    }
    return this;
  }

  lantern(x, y, z, r, h, name, { emit = 2.2, flick = 0, cap = '#111111' } = {}) {
    const rect = (Kit.atlas && Kit.atlas.rects) ? Kit.atlas.rects[name] : null;
    if (!rect) warnOnce(name);
    const u0 = rect ? rect.u0 : 0, u1 = rect ? rect.u1 : 0;
    const v0 = rect ? rect.v0 : 0, v1 = rect ? rect.v1 : 0;
    const N = 54, seg = 28;
    const rEnd = r * 0.28;
    const profile = [];
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      const yy = -h * 0.5 + t * h;
      const base = rEnd + (r - rEnd) * Math.sqrt(Math.max(0, 1 - Math.pow(2 * t - 1, 2)));
      const sc = 1 + 0.022 * Math.sin(2 * Math.PI * 9 * t);
      profile.push([base * sc, yy]);
    }
    this.surf('plain', '#ffffff', { emit: emit * 0.42, wet: 0.25, rough: 0, flick, scale: 0 });
    this._surf.layer = 30;
    this._uoff = 0; this._voff = 0;
    const vStart = this.vcount;
    this.at(x, y, z, 0, () => {
      this._lathe(profile, seg, (j, i, theta, rr, yy, cum) => {
        const u = u0 + (u1 - u0) * (1 - i / seg);
        const v = v0 + (v1 - v0) * ((yy + h * 0.5) / h);
        return [u, v];
      });
    });
    // emissive-only paper: shape the glow per vertex so it keeps colour instead of blowing out
    const yBot = y - h * 0.5;
    for (let i = vStart; i < this.vcount; i++) {
      const t = (this.pos[i * 3 + 1] - yBot) / h;
      const belly = 0.45 + 0.55 * Math.sin(Math.PI * clamp(t, 0, 1));
      const rib = 0.5 + 0.5 * Math.sin(2 * Math.PI * 9 * t);
      const f = belly * (0.8 + 0.2 * rib);
      this.tint[i * 3] *= f; this.tint[i * 3 + 1] *= f; this.tint[i * 3 + 2] *= f;
    }
    this.surf('plain', cap, { emit: 0, wet: 0.4, rough: 0, scale: 1 });
    const ringR = rEnd * 1.04;
    this.cyl(x, y - h * 0.5 - 0.015, z, ringR, ringR, 0.03, 16, { caps: true });
    this.cyl(x, y + h * 0.5 - 0.015, z, ringR, ringR, 0.03, 16, { caps: true });
    this.surf('plain', cap, { emit: 0, wet: 0.3, rough: 0, scale: 1 });
    this.tube([[x, y + h * 0.5 + 0.01, z], [x, y + h * 0.5 + 0.08, z], [x + 0.025, y + h * 0.5 + 0.11, z], [x + 0.05, y + h * 0.5 + 0.08, z]], 0.006, 5, { closed: false, caps: true });
    return this;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    const vc = this.vcount;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, vc * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.slice(0, vc * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, vc * 2), 2));
    g.setAttribute('aTint', new THREE.BufferAttribute(this.tint.slice(0, vc * 3), 3));
    g.setAttribute('aMat', new THREE.BufferAttribute(this.mat.slice(0, vc * 4), 4));
    g.setAttribute('aExtra', new THREE.BufferAttribute(this.ext.slice(0, vc * 2), 2));
    g.setIndex(new THREE.BufferAttribute(this.idx.slice(0, this.icount), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

Kit.atlas = null;
