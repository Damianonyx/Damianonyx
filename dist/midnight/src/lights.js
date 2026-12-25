import * as THREE from 'three';
import { U } from './shared.js';
import { Kit, smooth, hash1 } from './util.js';

function cmpW(a, b) { return b._w - a._w; }

// float -> half, same bit twiddle as THREE.DataUtils.toHalfFloat, inlined for speed.
function packHalf(src, N, off, out) {
  const fv = new Float32Array(1);
  const iv = new Int32Array(fv.buffer);
  for (let i = 0; i < N; i++) {
    const o = i * 12 + off;
    const q = i * 4;
    for (let c = 0; c < 3; c++) {
      fv[0] = src[o + c];
      const x = iv[0];
      let bits = (x >> 16) & 0x8000;
      let m = (x >> 12) & 0x07ff;
      const e = (x >> 23) & 0xff;
      if (e < 103) {
        out[q + c] = bits;
      } else if (e > 142) {
        bits |= 0x7c00;
        bits |= (e === 255 ? 0 : 1) && (x & 0x007fffff);
        out[q + c] = bits;
      } else if (e < 113) {
        m |= 0x0800;
        out[q + c] = bits | ((m >> (114 - e)) + ((m >> (113 - e)) & 1));
      } else {
        bits |= ((e - 112) << 10) | (m >> 1);
        bits += m & 1;
        out[q + c] = bits;
      }
    }
    out[q + 3] = 0x3c00;
  }
}

function volTex(data, w, h, d) {
  const t = new THREE.Data3DTexture(data, w, h, d);
  t.format = THREE.RGBAFormat;
  t.type = THREE.HalfFloatType;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

function fluorescent(t, seed) {
  const sec = Math.floor(t);
  if (hash1(sec * 1.37 + seed * 11.0) < 0.3) {
    if (t - sec < 0.5) {
      const r = hash1(Math.floor(t * 24) * 0.731 + seed * 3.1);
      return r > 0.5 ? 1 : 0.08;
    }
  }
  return 1;
}

function dying(t) {
  let dmin = Math.abs(t - 32.2);
  const d2 = Math.abs(t - 34.1); if (d2 < dmin) dmin = d2;
  const d3 = Math.abs(t - 36.4); if (d3 < dmin) dmin = d3;
  if (dmin < 0.3) return hash1(Math.floor(t * 24) * 1.37 + 5.0) > 0.5 ? 1 : 0.06;
  if (t > 32.2 && t < 36.4) return 0.32 + 0.06 * Math.sin(t * 4.0);
  if (t >= 36.4) return 0.3;
  return 1;
}

export function flickers(t) {
  const f = U.uFlick.value;
  f[0] = 1;
  f[1] = fluorescent(t, 0.0);
  f[2] = 0.96 + 0.04 * (Math.sin(t * 5.7) * 0.5 + Math.sin(t * 13.1 + 1.7) * 0.3 + Math.sin(t * 2.3 + 0.4) * 0.2);
  f[3] = dying(t);
  f[4] = 0.965 + 0.085 * (Math.sin(t * 3.1 + Math.sin(t * 1.7) * 2.0) * 0.5 + Math.sin(t * 7.3 + 1.0) * 0.3 + Math.sin(t * 1.3) * 0.2);
  const p = t % 1.6;
  f[5] = smooth(0, 0.08, p) * (1 - smooth(1.02, 1.1, p));
  f[6] = fluorescent(t, 7.3);
  f[7] = 0.975 + 0.025 * Math.sin(t * 2.0 + Math.sin(t * 0.7) * 3.0);
}

export class Rig {
  constructor() {
    this.lights = [];
    this.keys = [];
    this.blocks = null;
    this._ord = [];
  }

  add(l) {
    const p = l.pos;
    const pos = Array.isArray(p) ? [p[0], p[1], p[2]] : [p.x, p.y, p.z];
    let col;
    if (typeof l.color === 'string') {
      const c = new THREE.Color(l.color);
      col = [c.r, c.g, c.b];
    } else {
      col = [l.color[0], l.color[1], l.color[2]];
    }
    let dir = null;
    if (l.dir) {
      const d = Array.isArray(l.dir) ? l.dir : [l.dir.x, l.dir.y, l.dir.z];
      const len = Math.hypot(d[0], d[1], d[2]) || 1;
      dir = [d[0] / len, d[1] / len, d[2] / len];
    }
    const light = {
      pos, col, dir,
      power: l.power === undefined ? 1 : l.power,
      size: l.size === undefined ? 0.2 : l.size,
      key: l.key === undefined ? 0 : l.key,
      flick: l.flick === undefined ? 0 : l.flick,
      from: l.from === undefined ? -1 : l.from,
      to: l.to === undefined ? 99 : l.to,
      _w: 0,
    };
    // soft knee: small lamps stay exact, huge far-bank signs are capped
    if (light.power > 8) light.power = 8 + 8 * (1 - Math.exp(-(light.power - 8) / 16));
    this.lights.push(light);
    if (light.key > 0) this.keys.push(light);
    return light;
  }

  sign(k, name, x, y, z, w, h, ry, opts = {}) {
    const rects = Kit.atlas ? Kit.atlas.rects : null;
    const rect = rects ? rects[name] : null;
    if (!rect) {
      // unknown atlas entry: let Kit.sign warn, never throw
      const so = {};
      if (opts.emit !== undefined) so.emit = opts.emit;
      if (opts.lit !== undefined) so.lit = opts.lit;
      if (opts.flick !== undefined) so.flick = opts.flick;
      if (opts.tint !== undefined) so.tint = opts.tint;
      if (opts.wet !== undefined) so.wet = opts.wet;
      if (opts.two !== undefined) so.two = opts.two;
      k.sign(name, x, y, z, w, h == null ? null : h, ry, so);
      return;
    }
    if (h === null || h === undefined) h = w / rect.aspect;
    const so = {};
    if (opts.emit !== undefined) so.emit = opts.emit;
    if (opts.lit !== undefined) so.lit = opts.lit;
    if (opts.flick !== undefined) so.flick = opts.flick;
    if (opts.tint !== undefined) so.tint = opts.tint;
    if (opts.wet !== undefined) so.wet = opts.wet;
    if (opts.two !== undefined) so.two = opts.two;
    k.sign(name, x, y, z, w, h, ry, so);

    const emit = opts.emit === undefined ? 1 : opts.emit;
    if (emit <= 0 || opts.light === false) return;

    const avg = rect.avg;
    const mx = Math.max(avg[0], avg[1], avg[2], 1e-6);
    const col = [avg[0] / mx, avg[1] / mx, avg[2] / mx];
    const power = opts.power === undefined ? emit * w * h * mx : opts.power;
    const size = 0.35 * Math.sqrt(w * h);

    const sy = Math.sin(ry), cy = Math.cos(ry);
    const wp = k.toWorld(x + sy * 0.12, y, z + cy * 0.12);
    const wpx = wp.x, wpy = wp.y, wpz = wp.z;
    const wn = k.dirToWorld(sy, 0, cy);
    const wnx = wn.x, wny = wn.y, wnz = wn.z;

    const long = Math.max(w, h);
    const n = long > 4 ? 3 : long > 2 ? 2 : 1;
    const ax = w >= h ? [cy, 0, -sy] : [0, 1, 0];
    const aw = k.dirToWorld(ax[0], ax[1], ax[2]);
    const awx = aw.x, awy = aw.y, awz = aw.z;
    const span = w >= h ? w : h;

    const key = opts.key === undefined ? 0 : opts.key;
    const flick = opts.flick === undefined ? 0 : opts.flick;
    const from = opts.from === undefined ? -1 : opts.from;
    const to = opts.to === undefined ? 99 : opts.to;

    for (let i = 0; i < n; i++) {
      const f = n === 1 ? 0 : (i / (n - 1) - 0.5);
      const off = f * span * 0.8;
      this.add({
        pos: [wpx + awx * off, wpy + awy * off, wpz + awz * off],
        color: col,
        power: power / n,
        dir: [wnx, wny, wnz],
        size, key, flick, from, to,
      });
    }
  }

  bake() {
    const min = [-24, -4, -34];
    const size = [104, 22, 70];
    const gx = 160, gy = 36, gz = 108;
    const vx = size[0] / gx, vy = size[1] / gy, vz = size[2] / gz;
    const N = gx * gy * gz;
    const acc = new Float32Array(N * 12);
    const voxel = (vx + vy + vz) / 3;
    const rawBlocks = this.blocks || [];
    const blocks = [];
    for (let bi = 0; bi < rawBlocks.length; bi++) {
      const b = rawBlocks[bi];
      if (!b || !b.min || !b.max) continue;
      const mn = b.min, mx = b.max;
      const m0 = Array.isArray(mn) ? mn[0] : mn.x;
      const m1 = Array.isArray(mn) ? mn[1] : mn.y;
      const m2 = Array.isArray(mn) ? mn[2] : mn.z;
      const x0 = Array.isArray(mx) ? mx[0] : mx.x;
      const x1 = Array.isArray(mx) ? mx[1] : mx.y;
      const x2 = Array.isArray(mx) ? mx[2] : mx.z;
      if (!Number.isFinite(m0) || !Number.isFinite(m1) || !Number.isFinite(m2) ||
          !Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(x2)) continue;
      blocks.push({
        min: [Math.min(m0, x0), Math.min(m1, x1), Math.min(m2, x2)],
        max: [Math.max(m0, x0), Math.max(m1, x1), Math.max(m2, x2)]
      });
    }
    const lights = this.lights;
    const THR = 0.0015;
    const CAP = 26;

    for (let li = 0; li < lights.length; li++) {
      const L = lights[li];
      const P = L.power;
      if (P <= 0) continue;
      const px = L.pos[0], py = L.pos[1], pz = L.pos[2];
      const s2 = L.size * L.size;
      let R2 = P / THR - s2;
      if (R2 <= 0) continue;
      let R = Math.sqrt(R2);
      if (R > CAP) R = CAP;
      R2 = R * R;

      const ix0 = Math.max(0, Math.ceil((px - R - min[0]) / vx - 0.5));
      const ix1 = Math.min(gx - 1, Math.floor((px + R - min[0]) / vx - 0.5));
      const iy0 = Math.max(0, Math.ceil((py - R - min[1]) / vy - 0.5));
      const iy1 = Math.min(gy - 1, Math.floor((py + R - min[1]) / vy - 0.5));
      const iz0 = Math.max(0, Math.ceil((pz - R - min[2]) / vz - 0.5));
      const iz1 = Math.min(gz - 1, Math.floor((pz + R - min[2]) / vz - 0.5));
      if (ix0 > ix1 || iy0 > iy1 || iz0 > iz1) continue;

      let nb = null;
      if (blocks) {
        nb = [];
        for (let bi = 0; bi < blocks.length; bi++) {
          const b = blocks[bi];
          const dx = Math.max(b.min[0] - px, 0, px - b.max[0]);
          const dy = Math.max(b.min[1] - py, 0, py - b.max[1]);
          const dz = Math.max(b.min[2] - pz, 0, pz - b.max[2]);
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > R2) continue;
          nb.push({
            d2,
            ox0: b.min[0] - px, oy0: b.min[1] - py, oz0: b.min[2] - pz,
            ox1: b.max[0] - px, oy1: b.max[1] - py, oz1: b.max[2] - pz,
          });
        }
        if (nb.length === 0) nb = null;
      }

      const cr = L.col[0], cg = L.col[1], cb = L.col[2];
      const dir = L.dir;
      const dxr = dir ? dir[0] : 0, dyr = dir ? dir[1] : 0, dzr = dir ? dir[2] : 0;

      for (let iz = iz0; iz <= iz1; iz++) {
        const wz = min[2] + (iz + 0.5) * vz;
        const dz = wz - pz;
        const dz2 = dz * dz;
        if (dz2 > R2) continue;
        const rz2 = R2 - dz2;
        for (let iy = iy0; iy <= iy1; iy++) {
          const wy = min[1] + (iy + 0.5) * vy;
          const dy = wy - py;
          const dy2 = dy * dy;
          if (dy2 > rz2) continue;
          const ry2 = rz2 - dy2;
          const rx = Math.sqrt(ry2);
          const ax0 = Math.max(ix0, Math.ceil((px - rx - min[0]) / vx - 0.5));
          const ax1 = Math.min(ix1, Math.floor((px + rx - min[0]) / vx - 0.5));
          const rowBase = ((iz * gy) + iy) * gx * 12;
          for (let ix = ax0; ix <= ax1; ix++) {
            const wx = min[0] + (ix + 0.5) * vx;
            const dx = wx - px;
            const d2 = dx * dx + dy2 + dz2;
            if (d2 > R2) continue;
            const d = Math.sqrt(d2);
            let E = P / (d2 + s2);
            if (dir) {
              const cos = (dxr * dx + dyr * dy + dzr * dz) / d;
              E *= Math.max(0, 0.15 + 0.85 * cos);
            }
            if (nb) {
              let hit = false;
              for (let bi = 0; bi < nb.length; bi++) {
                const b = nb[bi];
                if (d2 < b.d2) continue;
                let tmin = 0, tmax = 1;
                let inv = 1 / (dx === 0 ? 1e-12 : dx);
                let t1 = b.ox0 * inv, t2 = b.ox1 * inv;
                if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
                if (t1 > tmin) tmin = t1;
                if (t2 < tmax) tmax = t2;
                if (tmin > tmax) continue;
                inv = 1 / (dy === 0 ? 1e-12 : dy);
                t1 = b.oy0 * inv; t2 = b.oy1 * inv;
                if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
                if (t1 > tmin) tmin = t1;
                if (t2 < tmax) tmax = t2;
                if (tmin > tmax) continue;
                inv = 1 / (dz === 0 ? 1e-12 : dz);
                t1 = b.oz0 * inv; t2 = b.oz1 * inv;
                if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
                if (t1 > tmin) tmin = t1;
                if (t2 < tmax) tmax = t2;
                if (tmin > tmax) continue;
                hit = true;
                break;
              }
              if (hit) continue;
            }
            const inv = 1 / d;
            let wf = d / voxel;
            if (wf >= 1) wf = 1; else wf = wf * wf * (3 - 2 * wf);
            const wxs = -dx * inv * wf, wys = -dy * inv * wf, wzs = -dz * inv * wf;
            const k0 = 0.282095 * E, k1 = 0.488603 * E;
            const o = rowBase + ix * 12;
            acc[o] += k0 * cr; acc[o + 1] += k0 * cg; acc[o + 2] += k0 * cb;
            acc[o + 3] += k1 * cr * wxs; acc[o + 4] += k1 * cg * wxs; acc[o + 5] += k1 * cb * wxs;
            acc[o + 6] += k1 * cr * wys; acc[o + 7] += k1 * cg * wys; acc[o + 8] += k1 * cb * wys;
            acc[o + 9] += k1 * cr * wzs; acc[o + 10] += k1 * cg * wzs; acc[o + 11] += k1 * cb * wzs;
          }
        }
      }
    }

    for (let i = 0; i < N; i++) {
      const o = i * 12;
      acc[o] += 0.0075; acc[o + 1] += 0.0080; acc[o + 2] += 0.0150;
      acc[o + 6] += 0.004; acc[o + 7] += 0.0045; acc[o + 8] += 0.009;
    }

    const out0 = new Uint16Array(N * 4);
    const out1 = new Uint16Array(N * 4);
    const out2 = new Uint16Array(N * 4);
    const out3 = new Uint16Array(N * 4);
    packHalf(acc, N, 0, out0);
    packHalf(acc, N, 3, out1);
    packHalf(acc, N, 6, out2);
    packHalf(acc, N, 9, out3);

    U.tVol0.value = volTex(out0, gx, gy, gz);
    U.tVolX.value = volTex(out1, gx, gy, gz);
    U.tVolY.value = volTex(out2, gx, gy, gz);
    U.tVolZ.value = volTex(out3, gx, gy, gz);
    U.uVolMin.value.set(min[0], min[1], min[2]);
    U.uVolSize.value.set(size[0], size[1], size[2]);
  }

  update(t, camera) {
    const cp = camera.position;
    const ord = this._ord;
    const keys = this.keys;
    let n = 0;
    for (let i = 0; i < keys.length; i++) {
      const l = keys[i];
      if (t < l.from || t > l.to) continue;
      const dx = l.pos[0] - cp.x, dy = l.pos[1] - cp.y, dz = l.pos[2] - cp.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const w = l.key * l.power / (4 + d2);
      if (w <= 0) continue;
      l._w = w;
      ord[n++] = l;
    }
    ord.length = n;
    ord.sort(cmpW);
    const w9 = n > 8 ? ord[8]._w : 0;
    const kp = U.uKeyPos.value, kc = U.uKeyCol.value;
    const flick = U.uFlick.value;
    for (let i = 0; i < 8; i++) {
      const p = kp[i], c = kc[i];
      if (i < n) {
        const l = ord[i];
        let fade = 1;
        if (w9 > 0) fade = smooth(0, 1, (l._w - w9) / w9);
        const fl = flick[l.flick];
        const f = fade * (fl === undefined ? 1 : fl);
        p.set(l.pos[0], l.pos[1], l.pos[2], l.size);
        c.set(l.col[0] * l.power * f, l.col[1] * l.power * f, l.col[2] * l.power * f);
      } else {
        p.set(0, 0, 0, 0);
        c.set(0, 0, 0);
      }
    }
  }
}
