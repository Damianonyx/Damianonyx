import * as THREE from '../../vendor/three.module.js';

/* ============================================================================
   LAST EXTRACTION — GeoBatch
   Collects static city geometry into per-(layer, 32 m cell) buckets of growing
   typed arrays, then emits one merged indexed BufferGeometry per bucket.
   Vertex layout matches gfx/materials.js WorldMaterials.world:
     position float32x3 | normal float32x3 | uv float32x2 (METRES)
     color uint8x4 normalized (sRGB tint, a = 1 - grime) | aLayer uint8 raw
   Signs / windows go to their own buckets (different materials).
   No Math.random / Date / timers.
   ========================================================================== */

const UP = [0, 1, 0];
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlen = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
const vnorm = (a) => { const l = vlen(a); return l < 1e-9 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l]; };
function uvAxes (n) { let u = vcross(n, UP); if (vlen(u) < 1e-4) u = [1, 0, 0]; u = vnorm(u); return [u, vnorm(vcross(u, n))]; }
function colOf (c) {
  /* Always returns LINEAR-FLOAT components in 0..1. Every emitter (box, cyl,
     prism, quad, poly, sweep, geom, sign) hands those floats to _vert, which is
     the single place that quantises them into the normalized Uint8 attribute. */
  if (c == null) return [1, 1, 1];
  if (typeof c === 'number') return [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
  return c;
}
/* float 0..1 -> byte. Called once per channel, from VBuf.vert only. */
const toByte = (x) => (x <= 0 ? 0 : x >= 1 ? 255 : (x * 255 + 0.5) | 0);

/* ------------------------------------------------------------------ VBuf -- */
class VBuf {
  constructor (cap = 4096) {
    this.cap = cap; this.n = 0; this.ni = 0;
    this.p = new Float32Array(cap * 3); this.nr = new Float32Array(cap * 3);
    this.u = new Float32Array(cap * 2); this.c = new Uint8Array(cap * 4);
    this.l = new Uint8Array(cap); this.ix = new Uint32Array(cap * 6);
  }
  _grow (nv, ni) {
    if (this.n + nv > this.cap) {
      let cap = this.cap; while (cap < this.n + nv) cap <<= 1;
      const p = new Float32Array(cap * 3); p.set(this.p.subarray(0, this.n * 3)); this.p = p;
      const nr = new Float32Array(cap * 3); nr.set(this.nr.subarray(0, this.n * 3)); this.nr = nr;
      const u = new Float32Array(cap * 2); u.set(this.u.subarray(0, this.n * 2)); this.u = u;
      const c = new Uint8Array(cap * 4); c.set(this.c.subarray(0, this.n * 4)); this.c = c;
      const l = new Uint8Array(cap); l.set(this.l.subarray(0, this.n)); this.l = l;
      this.cap = cap;
    }
    if (this.ni + ni > this.ix.length) {
      let ic = this.ix.length; while (ic < this.ni + ni) ic <<= 1;
      const ix = new Uint32Array(ic); ix.set(this.ix.subarray(0, this.ni)); this.ix = ix;
    }
  }
  vert (px, py, pz, nx, ny, nz, uu, vv, r, g, b, a, layer) {
    this._grow(1, 0);
    const i = this.n++;
    this.p[i * 3] = px; this.p[i * 3 + 1] = py; this.p[i * 3 + 2] = pz;
    this.nr[i * 3] = nx; this.nr[i * 3 + 1] = ny; this.nr[i * 3 + 2] = nz;
    this.u[i * 2] = uu; this.u[i * 2 + 1] = vv;
    /* r,g,b arrive as 0..1 floats (colOf) and a as 0..1 (clamp01(1-grime));
       the attribute is read normalized, so quantise exactly once, here. */
    this.c[i * 4] = toByte(r); this.c[i * 4 + 1] = toByte(g); this.c[i * 4 + 2] = toByte(b); this.c[i * 4 + 3] = toByte(a);
    this.l[i] = layer;
    return i;
  }
  tri (a, b, c) { this._grow(0, 3); this.ix[this.ni++] = a; this.ix[this.ni++] = b; this.ix[this.ni++] = c; }
  quad (a, b, c, d) {
    this._grow(0, 6);
    this.ix[this.ni++] = a; this.ix[this.ni++] = b; this.ix[this.ni++] = c;
    this.ix[this.ni++] = a; this.ix[this.ni++] = c; this.ix[this.ni++] = d;
  }
}

/* ------------------------------------------------------------------ SBuf -- */
class SBuf {
  constructor (cap = 256) {
    this.cap = cap; this.n = 0; this.ni = 0;
    this.p = new Float32Array(cap * 3); this.nr = new Float32Array(cap * 3);
    this.u = new Float32Array(cap * 2); this.s = new Float32Array(cap);
    this.ix = new Uint32Array(cap * 6);
  }
  _grow (nv, ni) {
    if (this.n + nv > this.cap) {
      let cap = this.cap; while (cap < this.n + nv) cap <<= 1;
      const p = new Float32Array(cap * 3); p.set(this.p.subarray(0, this.n * 3)); this.p = p;
      const nr = new Float32Array(cap * 3); nr.set(this.nr.subarray(0, this.n * 3)); this.nr = nr;
      const u = new Float32Array(cap * 2); u.set(this.u.subarray(0, this.n * 2)); this.u = u;
      const s = new Float32Array(cap); s.set(this.s.subarray(0, this.n)); this.s = s;
      this.cap = cap;
    }
    if (this.ni + ni > this.ix.length) {
      let ic = this.ix.length; while (ic < this.ni + ni) ic <<= 1;
      const ix = new Uint32Array(ic); ix.set(this.ix.subarray(0, this.ni)); this.ix = ix;
    }
  }
  vert (px, py, pz, nx, ny, nz, uu, vv, seed) {
    this._grow(1, 0);
    const i = this.n++;
    this.p[i * 3] = px; this.p[i * 3 + 1] = py; this.p[i * 3 + 2] = pz;
    this.nr[i * 3] = nx; this.nr[i * 3 + 1] = ny; this.nr[i * 3 + 2] = nz;
    this.u[i * 2] = uu; this.u[i * 2 + 1] = vv;
    this.s[i] = seed;
    return i;
  }
  quad (a, b, c, d) {
    this._grow(0, 6);
    this.ix[this.ni++] = a; this.ix[this.ni++] = b; this.ix[this.ni++] = c;
    this.ix[this.ni++] = a; this.ix[this.ni++] = c; this.ix[this.ni++] = d;
  }
}

/* ============================================================== GeoBatch == */
export class GeoBatch {
  constructor (cell = 32, signs = null) {
    this.cell = cell > 0 ? cell : 32;
    this.signs = signs;
    this.buckets = new Map();
    this.signBuckets = new Map();
    this.winBuckets = new Map();
    this.meshes = [];
    this.triangles = 0;
    this._glow = new Map();
    this._roofs = new Set();
  }
  setSigns (s) { this.signs = s; return this; }

  _b (layer, x, z) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    const key = layer + '|' + cx + '|' + cz;
    let b = this.buckets.get(key);
    if (!b) { b = { layer: layer, cx: cx, cz: cz, buf: new VBuf() }; this.buckets.set(key, b); }
    return b.buf;
  }
  _sb (name, glow, color, x, z) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    const key = (glow ? 'g' : 's') + '|' + name + '|' + color + '|' + cx + '|' + cz;
    let b = this.signBuckets.get(key);
    if (!b) { b = { name: name, glow: glow, color: color, buf: new SBuf() }; this.signBuckets.set(key, b); }
    return b.buf;
  }
  _wb (kind, x, z) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    const key = kind + '|' + cx + '|' + cz;
    let b = this.winBuckets.get(key);
    if (!b) { b = { kind: kind, buf: new SBuf() }; this.winBuckets.set(key, b); }
    return b.buf;
  }

  /* ---------------------------------------------------------- emitters -- */
  _vert (buf, pt, n, U, V, col, grime, layer, uvRot) {
    let uu = pt[0] * U[0] + pt[1] * U[1] + pt[2] * U[2];
    let vv = pt[0] * V[0] + pt[1] * V[1] + pt[2] * V[2];
    if (uvRot) {
      const cs = Math.cos(uvRot), sn = Math.sin(uvRot);
      const tu = uu * cs - vv * sn;
      vv = uu * sn + vv * cs; uu = tu;
    }
    return buf.vert(pt[0], pt[1], pt[2], n[0], n[1], n[2], uu, vv,
      col[0], col[1], col[2], clamp01(1 - grime), layer);
  }
  _quad (buf, p, n, col, grime, layer, uvRot) {
    const gn = vcross(vsub(p[1], p[0]), vsub(p[2], p[0]));
    let q = p;
    if (vdot(gn, n) < 0) q = [p[0], p[3], p[2], p[1]];
    const ax = uvAxes(n);
    const i0 = this._vert(buf, q[0], n, ax[0], ax[1], col, grime, layer, uvRot);
    const i1 = this._vert(buf, q[1], n, ax[0], ax[1], col, grime, layer, uvRot);
    const i2 = this._vert(buf, q[2], n, ax[0], ax[1], col, grime, layer, uvRot);
    const i3 = this._vert(buf, q[3], n, ax[0], ax[1], col, grime, layer, uvRot);
    buf.quad(i0, i1, i2, i3);
  }
  _tri (buf, p, n, col, grime, layer, uvRot) {
    const ax = uvAxes(n);
    const i0 = this._vert(buf, p[0], n, ax[0], ax[1], col, grime, layer, uvRot);
    const i1 = this._vert(buf, p[1], n, ax[0], ax[1], col, grime, layer, uvRot);
    const i2 = this._vert(buf, p[2], n, ax[0], ax[1], col, grime, layer, uvRot);
    buf.tri(i0, i1, i2);
  }

  /* ------------------------------------------------------------- box ---- */
  box (layer, cx, cy, cz, hx, hy, hz, o) {
    o = o || {};
    if (!(hx > 0) || !(hy > 0) || !(hz > 0)) return;
    const yaw = o.yaw || 0;
    const col = colOf(o.color);
    const grime = o.grime || 0;
    const uvRot = o.uvRot || 0;
    let bev = o.bevel || 0;
    let faces = null;
    if (o.faces) {
      faces = new Set();
      const parts = typeof o.faces === 'string' ? o.faces.split(/\s+/) : o.faces;
      for (let i = 0; i < parts.length; i++) if (parts[i]) faces.add(parts[i]);
      bev = 0;
    }
    bev = Math.min(bev, Math.min(hx, hy, hz) * 0.9);
    const H = [hx, hy, hz];
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const W = (p) => [cx + cs * p[0] + sn * p[2], cy + p[1], cz - sn * p[0] + cs * p[2]];
    const N = (p) => [cs * p[0] + sn * p[2], p[1], -sn * p[0] + cs * p[2]];
    const buf = this._b(layer, cx, cz);
    const has = (i, s) => !faces || faces.has(i === 0 ? (s > 0 ? 'px' : 'nx') : i === 1 ? (s > 0 ? 'py' : 'ny') : (s > 0 ? 'pz' : 'nz'));

    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3, k = (i + 2) % 3;
      for (let s = -1; s <= 1; s += 2) {
        if (!has(i, s)) continue;
        const pts = [];
        for (let t = 0; t < 4; t++) {
          const sj = (t === 0 || t === 3) ? -1 : 1;
          const sk = (t < 2) ? -1 : 1;
          const p = [0, 0, 0];
          p[i] = s * H[i]; p[j] = sj * (H[j] - bev); p[k] = sk * (H[k] - bev);
          pts.push(p);
        }
        const n = [0, 0, 0]; n[i] = s;
        this._quad(buf, [W(pts[0]), W(pts[1]), W(pts[2]), W(pts[3])], N(n), col, grime, layer, uvRot);
      }
    }
    if (bev > 0 && !faces) {
      for (let i = 0; i < 3; i++) {
        for (let j = i + 1; j < 3; j++) {
          const k = 3 - i - j;
          for (let si = -1; si <= 1; si += 2) {
            for (let sj = -1; sj <= 1; sj += 2) {
              const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0], D = [0, 0, 0];
              A[i] = si * H[i]; A[j] = sj * (H[j] - bev); A[k] = -(H[k] - bev);
              B[i] = si * H[i]; B[j] = sj * (H[j] - bev); B[k] = (H[k] - bev);
              C[j] = sj * H[j]; C[i] = si * (H[i] - bev); C[k] = (H[k] - bev);
              D[j] = sj * H[j]; D[i] = si * (H[i] - bev); D[k] = -(H[k] - bev);
              const n = [0, 0, 0]; n[i] = si; n[j] = sj;
              this._quad(buf, [W(A), W(B), W(C), W(D)], N(vnorm(n)), col, grime, layer, uvRot);
            }
          }
        }
      }
      for (let si = -1; si <= 1; si += 2) {
        for (let sj = -1; sj <= 1; sj += 2) {
          for (let sk = -1; sk <= 1; sk += 2) {
            const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
            A[0] = si * H[0]; A[1] = sj * (H[1] - bev); A[2] = sk * (H[2] - bev);
            B[0] = si * (H[0] - bev); B[1] = sj * H[1]; B[2] = sk * (H[2] - bev);
            C[0] = si * (H[0] - bev); C[1] = sj * (H[1] - bev); C[2] = sk * H[2];
            this._tri(buf, [W(A), W(B), W(C)], N(vnorm([si, sj, sk])), col, grime, layer, uvRot);
          }
        }
      }
    }
  }

  /* ------------------------------------------------------------ quad ---- */
  quad (layer, a, b, c, d, o) {
    o = o || {};
    /* o.n = desired world-space normal: force the winding to face it so callers
       that pass clockwise points still produce outward-facing geometry. */
    const n = o.n ? vnorm(o.n) : vnorm(vcross(vsub(b, a), vsub(c, a)));
    const buf = this._b(layer, (a[0] + c[0]) * 0.5, (a[2] + c[2]) * 0.5);
    const col = colOf(o.color), grime = o.grime || 0, uvRot = o.uvRot || 0;
    this._quad(buf, [a, b, c, d], n, col, grime, layer, uvRot);
    /* twoSided: emit the reversed winding too (thin cloth / posters / cards) */
    if (o.twoSided) this._quad(buf, [a, b, c, d], [-n[0], -n[1], -n[2]], col, grime, layer, uvRot);
  }

  /* ------------------------------------------------------------ poly ---- */
  poly (layer, points, o) {
    o = o || {};
    const n = points.length;
    if (n < 3) return;
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < n; i++) {
      const p = points[i], q = points[(i + 1) % n];
      nx += (p[1] - q[1]) * (p[2] + q[2]);
      ny += (p[2] - q[2]) * (p[0] + q[0]);
      nz += (p[0] - q[0]) * (p[1] + q[1]);
    }
    let nrm = vnorm([nx, ny, nz]);
    if (o.n) {
      /* desired normal: reverse the outline when its derived normal opposes it */
      const dn = vnorm(o.n);
      if (vdot(nrm, dn) < 0) points = points.slice().reverse();
      nrm = dn;
    }
    const buf = this._b(layer, points[0][0], points[0][2]);
    const col = colOf(o.color), grime = o.grime || 0, uvRot = o.uvRot || 0;
    for (let i = 1; i < n - 1; i++) {
      this._quad(buf, [points[0], points[i], points[i + 1], points[i + 1]], nrm, col, grime, layer, uvRot);
    }
  }

  /* ----------------------------------------------------------- prism ---- */
  prism (layer, pointsXZ, y0, y1, o) {
    o = o || {};
    let pts = pointsXZ;
    const n = pts.length;
    if (n < 3 || y1 <= y0) return;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      area += p[0] * q[1] - q[0] * p[1];
    }
    if (area < 0) pts = pts.slice().reverse();
    const col = colOf(o.color), grime = o.grime || 0;
    let sx = 0, sz = 0;
    for (let i = 0; i < n; i++) { sx += pts[i][0]; sz += pts[i][1]; }
    const buf = this._b(layer, sx / n, sz / n);
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      const ex = q[0] - p[0], ez = q[1] - p[1];
      const l = Math.hypot(ex, ez) || 1;
      this._quad(buf, [[p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]]],
        [ez / l, 0, -ex / l], col, grime, layer, 0);
    }
    const top = [], bot = [];
    for (let i = 0; i < n; i++) { top.push([pts[i][0], y1, pts[i][1]]); bot.push([pts[i][0], y0, pts[i][1]]); }
    for (let i = 1; i < n - 1; i++) {
      this._quad(buf, [top[0], top[i], top[i + 1], top[i + 1]], [0, 1, 0], col, grime, layer, 0);
      this._quad(buf, [bot[0], bot[i + 1], bot[i], bot[i]], [0, -1, 0], col, grime, layer, 0);
    }
  }

  /* ------------------------------------------------------------- cyl ---- */
  cyl (layer, a, b, r0, r1, seg, o) {
    o = o || {};
    seg = Math.max(3, seg | 0);
    const col = colOf(o.color), grime = o.grime || 0;
    const ax = vsub(b, a);
    const al = vlen(ax);
    if (al < 1e-6) return;
    const T = [ax[0] / al, ax[1] / al, ax[2] / al];
    const up = Math.abs(T[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const U = vnorm(vcross(up, T));
    const V = vnorm(vcross(T, U));
    const buf = this._b(layer, (a[0] + b[0]) * 0.5, (a[2] + b[2]) * 0.5);
    const ring = (c, r) => {
      const out = [];
      for (let i = 0; i < seg; i++) {
        const ang = (i / seg) * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        out.push([c[0] + (U[0] * ca + V[0] * sa) * r,
                  c[1] + (U[1] * ca + V[1] * sa) * r,
                  c[2] + (U[2] * ca + V[2] * sa) * r]);
      }
      return out;
    };
    const rA = ring(a, r0), rB = ring(b, r1);
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      const p0 = rA[i], p1 = rA[j], p2 = rB[j], p3 = rB[i];
      const n = vnorm(vcross(vsub(p1, p0), vsub(p3, p0)));
      this._quad(buf, [p0, p1, p2, p3], n, col, grime, layer, 0);
    }
    if (o.caps !== false) {
      for (let i = 1; i < seg - 1; i++) {
        this._quad(buf, [rB[0], rB[i], rB[i + 1], rB[i + 1]], T, col, grime, layer, 0);
        this._quad(buf, [rA[0], rA[i + 1], rA[i], rA[i]], [-T[0], -T[1], -T[2]], col, grime, layer, 0);
      }
    }
  }

  /* ----------------------------------------------------------- sweep ---- */
  sweep (layer, profile, path, o) {
    o = o || {};
    const n = path.length, m = profile.length;
    if (n < 2 || m < 2) return;
    const col = colOf(o.color), grime = o.grime || 0;
    const rings = [];
    for (let i = 0; i < n; i++) {
      const p = path[i];
      const pp = path[Math.max(0, i - 1)], pn = path[Math.min(n - 1, i + 1)];
      const t = vnorm([pn[0] - pp[0], pn[1] - pp[1], pn[2] - pp[2]]);
      const up = Math.abs(t[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
      const side = vnorm(vcross(up, t));
      const upv = vnorm(vcross(t, side));
      const ring = [];
      for (let j = 0; j < m; j++) {
        const a = profile[j][0], b = profile[j][1];
        ring.push([p[0] + side[0] * a + upv[0] * b,
                   p[1] + side[1] * a + upv[1] * b,
                   p[2] + side[2] * a + upv[2] * b]);
      }
      rings.push(ring);
    }
    const buf = this._b(layer, path[0][0], path[0][2]);
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < m; j++) {
        const j2 = (j + 1) % m;
        const a = rings[i][j], b = rings[i][j2], c = rings[i + 1][j2], d = rings[i + 1][j];
        const nrm = vnorm(vcross(vsub(b, a), vsub(d, a)));
        this._quad(buf, [a, b, c, d], nrm, col, grime, layer, 0);
      }
    }
  }

  /* ------------------------------------------------------------ geom ---- */
  geom (layer, geo, matrix, o) {
    o = o || {};
    const pos = geo.attributes.position;
    if (!pos) return;
    const nrm = geo.attributes.normal;
    const uv = geo.attributes.uv;
    const idx = geo.index;
    const col = colOf(o.color), grime = o.grime || 0;
    const uvScale = o.uvScale === undefined ? 1 : o.uvScale;
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3(), nv = new THREE.Vector3();
    const count = pos.count;
    const triCount = idx ? idx.count : count;
    let sx = 0, sz = 0, sc = 0;
    const stride = Math.max(1, Math.floor(count / 8));
    for (let i = 0; i < count; i += stride) {
      v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      sx += v.x; sz += v.z; sc++;
    }
    const buf = this._b(layer, sc ? sx / sc : 0, sc ? sz / sc : 0);
    const push = (i) => {
      v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      if (nrm) { nv.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize(); } else { nv.set(0, 1, 0); }
      let uu = 0, vv = 0;
      if (uv) { uu = uv.getX(i) * uvScale; vv = uv.getY(i) * uvScale; }
      return buf.vert(v.x, v.y, v.z, nv.x, nv.y, nv.z, uu, vv, col[0], col[1], col[2], clamp01(1 - grime), layer);
    };
    for (let i = 0; i < triCount; i += 3) {
      const a = idx ? idx.getX(i) : i;
      const b = idx ? idx.getX(i + 1) : i + 1;
      const c = idx ? idx.getX(i + 2) : i + 2;
      buf.tri(push(a), push(b), push(c));
    }
  }

  /* ------------------------------------------------------------ sign ---- */
  sign (name, x, y, z, nx, ny, nz, w, o) {
    o = o || {};
    const signs = this.signs;
    if (!signs || !signs.rects) return;
    const rect = signs.rects[name];
    if (!rect) return;
    const aspect = (signs.aspect && signs.aspect[name]) || 1;
    const h = w / (aspect > 0.01 ? aspect : 1);
    const n = vnorm([nx, ny, nz]);
    let u = vcross(UP, n);
    if (vlen(u) < 1e-4) u = [1, 0, 0];
    u = vnorm(u);
    let v = vnorm(vcross(n, u));
    const yaw = o.yaw || 0;
    if (yaw) {
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const u2 = [u[0] * cs + v[0] * sn, u[1] * cs + v[1] * sn, u[2] * cs + v[2] * sn];
      const v2 = [v[0] * cs - u[0] * sn, v[1] * cs - u[1] * sn, v[2] * cs - u[2] * sn];
      u = u2; v = v2;
    }
    const hw = w * 0.5, hh = h * 0.5;
    const p0 = [x - u[0] * hw - v[0] * hh, y - u[1] * hw - v[1] * hh, z - u[2] * hw - v[2] * hh];
    const p1 = [x + u[0] * hw - v[0] * hh, y + u[1] * hw - v[1] * hh, z + u[2] * hw - v[2] * hh];
    const p2 = [x + u[0] * hw + v[0] * hh, y + u[1] * hw + v[1] * hh, z + u[2] * hw + v[2] * hh];
    const p3 = [x - u[0] * hw + v[0] * hh, y - u[1] * hw + v[1] * hh, z - u[2] * hw + v[2] * hh];
    const glow = !!o.glow;
    const color = o.color === undefined ? 0xffffff : o.color;
    const buf = this._sb(name, glow, color, x, z);
    const u0 = rect[0], v0 = rect[1], u1 = rect[2], v1 = rect[3];
    const i0 = buf.vert(p0[0], p0[1], p0[2], n[0], n[1], n[2], u0, v0, 0);
    const i1 = buf.vert(p1[0], p1[1], p1[2], n[0], n[1], n[2], u1, v0, 0);
    const i2 = buf.vert(p2[0], p2[1], p2[2], n[0], n[1], n[2], u1, v1, 0);
    const i3 = buf.vert(p3[0], p3[1], p3[2], n[0], n[1], n[2], u0, v1, 0);
    buf.quad(i0, i1, i2, i3);
  }

  /* ---------------------------------------------------------- window ---- */
  window (kind, a, b, c, d, seed) {
    const buf = this._wb(kind, (a[0] + c[0]) * 0.5, (a[2] + c[2]) * 0.5);
    const n = vnorm(vcross(vsub(b, a), vsub(c, a)));
    const i0 = buf.vert(a[0], a[1], a[2], n[0], n[1], n[2], 0, 0, seed);
    const i1 = buf.vert(b[0], b[1], b[2], n[0], n[1], n[2], 1, 0, seed);
    const i2 = buf.vert(c[0], c[1], c[2], n[0], n[1], n[2], 1, 1, seed);
    const i3 = buf.vert(d[0], d[1], d[2], n[0], n[1], n[2], 0, 1, seed);
    buf.quad(i0, i1, i2, i3);
  }

  /* ------------------------------------------------------------ build -- */
  build (parent, materials) {
    const out = { meshes: this.meshes, triangles: 0 };
    if (!materials) return out;

    for (const b of this.buckets.values()) {
      const buf = b.buf;
      if (buf.n === 0 || buf.ni === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(buf.p.slice(0, buf.n * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(buf.nr.slice(0, buf.n * 3), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(buf.u.slice(0, buf.n * 2), 2));
      geo.setAttribute('color', new THREE.BufferAttribute(buf.c.slice(0, buf.n * 4), 4, true));
      geo.setAttribute('aLayer', new THREE.BufferAttribute(buf.l.slice(0, buf.n), 1, false));
      geo.setIndex(new THREE.BufferAttribute(buf.ix.slice(0, buf.ni), 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, materials.world);
      mesh.name = 'city-' + b.layer + '-' + b.cx + '-' + b.cz;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      parent.add(mesh);
      this.meshes.push(mesh);
      out.triangles += buf.ni / 3;
    }

    for (const b of this.signBuckets.values()) {
      const buf = b.buf;
      if (buf.n === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(buf.p.slice(0, buf.n * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(buf.nr.slice(0, buf.n * 3), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(buf.u.slice(0, buf.n * 2), 2));
      geo.setIndex(new THREE.BufferAttribute(buf.ix.slice(0, buf.ni), 1));
      geo.computeBoundingSphere();
      let mat;
      if (b.glow) {
        mat = this._glow.get(b.color);
        if (!mat) { mat = materials.signGlow(b.color); this._glow.set(b.color, mat); }
      } else {
        mat = materials.sign;
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'sign-' + b.name;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.renderOrder = 2;
      parent.add(mesh);
      this.meshes.push(mesh);
      out.triangles += buf.ni / 3;
    }

    for (const b of this.winBuckets.values()) {
      const buf = b.buf;
      if (buf.n === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(buf.p.slice(0, buf.n * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(buf.nr.slice(0, buf.n * 3), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(buf.u.slice(0, buf.n * 2), 2));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(buf.s.slice(0, buf.n), 1));
      geo.setIndex(new THREE.BufferAttribute(buf.ix.slice(0, buf.ni), 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, materials.window(b.kind));
      mesh.name = 'win-' + b.kind;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      parent.add(mesh);
      this.meshes.push(mesh);
      out.triangles += buf.ni / 3;
    }

    this.triangles = out.triangles;
    for (const b of this.buckets.values()) { const x = b.buf; x.p = x.nr = x.u = x.c = x.l = x.ix = null; }
    for (const b of this.signBuckets.values()) { const x = b.buf; x.p = x.nr = x.u = x.s = x.ix = null; }
    for (const b of this.winBuckets.values()) { const x = b.buf; x.p = x.nr = x.u = x.s = x.ix = null; }
    return out;
  }

  dispose () {
    for (const m of this.meshes) {
      if (m.parent) m.parent.remove(m);
      if (m.geometry) m.geometry.dispose();
    }
    this.meshes.length = 0;
  }
}
