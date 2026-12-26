// src/ribbons.js — dynamic, capped, liquid-chrome ribbon sweeps.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const DEFAULT_UP = [0, 1, 0];
const DEFAULT_WIDTH = () => 0.12;
const DEFAULT_THICK = () => 0.025;
const DEFAULT_TWIST = () => 0;

/** Read a centre-line point into out; callbacks may either return or write out. */
function readPoint(fn, s, out) {
  const r = fn.length >= 2 ? fn(s, out) : fn(s);
  if (r) {
    if (typeof r.x === 'number') {
      out[0] = r.x; out[1] = r.y; out[2] = r.z;
    } else {
      out[0] = r[0]; out[1] = r[1]; out[2] = r[2];
    }
  }
  return out;
}

/** Blend two centre-line functions without allocating when an out array is passed. */
export function lerpCurve(a, b, k) {
  const pa = [0, 0, 0];
  const pb = [0, 0, 0];
  return function lerpCentre(s, out) {
    readPoint(a, s, pa);
    readPoint(b, s, pb);
    const o = out || [0, 0, 0];
    o[0] = pa[0] + (pb[0] - pa[0]) * k;
    o[1] = pa[1] + (pb[1] - pa[1]) * k;
    o[2] = pa[2] + (pb[2] - pa[2]) * k;
    return o;
  };
}

/**
 * A closed elliptical section swept along an open centre-line. The frame is
 * parallel transported with a double-reflection step, then twisted per ring.
 * All buffers and indices are allocated once; set() only writes into them.
 */
export class Ribbon {
  constructor(material, { segs: nSegs = 260, sides: nSides = 14 } = {}) {
    this.segs = Math.max(2, Math.floor(nSegs));
    this.sides = Math.max(3, Math.floor(nSides));
    const segs = this.segs;
    const sides = this.sides;
    const rings = segs + 1;
    const count = rings * sides;

    this.centers = new Float32Array(rings * 3);
    this.tangents = new Float32Array(rings * 3);
    this.frameN = new Float32Array(rings * 3);
    this.frameB = new Float32Array(rings * 3);
    this.widths = new Float32Array(rings);
    this.thicks = new Float32Array(rings);
    this.twists = new Float32Array(rings);
    this._q = [0, 0, 0];

    this.cos = new Float32Array(sides);
    this.sin = new Float32Array(sides);
    for (let j = 0; j < sides; j++) {
      this.cos[j] = Math.cos(j * TAU / sides);
      this.sin[j] = Math.sin(j * TAU / sides);
    }

    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const indexCount = segs * sides * 6;
    const indices = count > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    let ip = 0;
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < sides; j++) {
        const a = i * sides + j;
        const b = i * sides + (j + 1) % sides;
        const c = (i + 1) * sides + (j + 1) % sides;
        const d = (i + 1) * sides + j;
        indices[ip++] = a; indices[ip++] = b; indices[ip++] = c;
        indices[ip++] = a; indices[ip++] = c; indices[ip++] = d;
      }
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < sides; j++) {
        const n = i * sides + j;
        uvs[n * 2] = i / segs;
        uvs[n * 2 + 1] = j / sides;
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.normalAttr = new THREE.BufferAttribute(normals, 3).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.positionAttr);
    this.geometry.setAttribute('normal', this.normalAttr);
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = 'liquid-ribbon';
    this.mesh.frustumCulled = false;
  }

  /**
   * set(center(s), width(s), thickness(s), twist(s), upHint)
   * Centre callbacks can return [x,y,z]/Vector3, or accept (s,out) and write out.
   */
  set(fnCenter, fnWidth, fnThick, fnTwist, upHint) {
    const segs = this.segs;
    const sides = this.sides;
    const rings = segs + 1;
    const centers = this.centers;
    const tangents = this.tangents;
    const frameN = this.frameN;
    const frameB = this.frameB;
    const q = this._q;
    const widthFn = fnWidth || DEFAULT_WIDTH;
    const thickFn = fnThick || DEFAULT_THICK;
    const twistFn = fnTwist || DEFAULT_TWIST;

    // Sample the centre-line and scalar profiles.
    for (let i = 0; i < rings; i++) {
      const s = i / segs;
      readPoint(fnCenter, s, q);
      const k = i * 3;
      centers[k] = q[0]; centers[k + 1] = q[1]; centers[k + 2] = q[2];
      this.widths[i] = Math.max(0, +widthFn(s) || 0);
      this.thicks[i] = Math.max(0, +thickFn(s) || 0);
      this.twists[i] = +twistFn(s) || 0;
    }

    // Central-difference tangents, with stable end tangents.
    for (let i = 0; i < rings; i++) {
      const k = i * 3;
      let dx, dy, dz;
      if (i === 0) {
        dx = centers[3] - centers[0];
        dy = centers[4] - centers[1];
        dz = centers[5] - centers[2];
      } else if (i === segs) {
        const p = (segs - 1) * 3;
        dx = centers[k] - centers[p];
        dy = centers[k + 1] - centers[p + 1];
        dz = centers[k + 2] - centers[p + 2];
      } else {
        const a = (i - 1) * 3, b = (i + 1) * 3;
        dx = centers[b] - centers[a];
        dy = centers[b + 1] - centers[a + 1];
        dz = centers[b + 2] - centers[a + 2];
      }
      let len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-9) {
        const p = Math.max(0, i - 1) * 3;
        dx = tangents[p]; dy = tangents[p + 1]; dz = tangents[p + 2];
        len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      if (len < 1e-9) { dx = 0; dy = 1; dz = 0; len = 1; }
      const inv = 1 / len;
      tangents[k] = dx * inv; tangents[k + 1] = dy * inv; tangents[k + 2] = dz * inv;
    }

    // Initial normal: project the requested up hint onto the first tangent plane.
    const up = upHint || DEFAULT_UP;
    const ux = up.x !== undefined ? up.x : up[0];
    const uy = up.y !== undefined ? up.y : up[1];
    const uz = up.z !== undefined ? up.z : up[2];
    const t0x = tangents[0], t0y = tangents[1], t0z = tangents[2];
    const ud = ux * t0x + uy * t0y + uz * t0z;
    let nx = ux - ud * t0x, ny = uy - ud * t0y, nz = uz - ud * t0z;
    let nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (nl < 1e-6) {
      // Up was parallel to the tangent; choose the least aligned Cartesian axis.
      const ax = Math.abs(t0x) < 0.8 ? 1 : 0;
      const ay = ax ? 0 : 1;
      const az = ax || ay ? 0 : 1;
      nx = t0y * az - t0z * ay;
      ny = t0z * ax - t0x * az;
      nz = t0x * ay - t0y * ax;
      nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    }
    nx /= nl; ny /= nl; nz /= nl;
    frameN[0] = nx; frameN[1] = ny; frameN[2] = nz;
    frameB[0] = t0y * nz - t0z * ny;
    frameB[1] = t0z * nx - t0x * nz;
    frameB[2] = t0x * ny - t0y * nx;

    // Rotation-minimising transport. Two reflections (tangent plane, then the
    // bisector plane) compose to the minimal rotation from t0 to t1.
    for (let i = 1; i < rings; i++) {
      const p = (i - 1) * 3, k = i * 3;
      const ax = tangents[p], ay = tangents[p + 1], az = tangents[p + 2];
      const bx = tangents[k], by = tangents[k + 1], bz = tangents[k + 2];
      let rx = frameN[p], ry = frameN[p + 1], rz = frameN[p + 2];

      const d0 = rx * ax + ry * ay + rz * az;
      let r1x = rx - 2 * d0 * ax;
      let r1y = ry - 2 * d0 * ay;
      let r1z = rz - 2 * d0 * az;
      const hx = ax + bx, hy = ay + by, hz = az + bz;
      const hh = hx * hx + hy * hy + hz * hz;
      if (hh > 1e-12) {
        const f = 2 * (r1x * hx + r1y * hy + r1z * hz) / hh;
        r1x -= f * hx; r1y -= f * hy; r1z -= f * hz;
      }
      // Remove numerical drift and guarantee a perpendicular frame.
      const d1 = r1x * bx + r1y * by + r1z * bz;
      rx = r1x - d1 * bx; ry = r1y - d1 * by; rz = r1z - d1 * bz;
      let len = Math.sqrt(rx * rx + ry * ry + rz * rz);
      if (len < 1e-6) {
        let ux2 = 0, uy2 = 0, uz2 = 1;
        if (Math.abs(bz) > 0.85) { ux2 = 1; uy2 = 0; uz2 = 0; }
        rx = by * uz2 - bz * uy2;
        ry = bz * ux2 - bx * uz2;
        rz = bx * uy2 - by * ux2;
        len = Math.sqrt(rx * rx + ry * ry + rz * rz);
        if (len < 1e-6) { rx = 1; ry = 0; rz = 0; len = 1; }
      }
      const inv = 1 / len;
      rx *= inv; ry *= inv; rz *= inv;
      frameN[k] = rx; frameN[k + 1] = ry; frameN[k + 2] = rz;
      frameB[k] = by * rz - bz * ry;
      frameB[k + 1] = bz * rx - bx * rz;
      frameB[k + 2] = bx * ry - by * rx;
    }

    // Twist each transported frame about its tangent, in place.
    for (let i = 0; i < rings; i++) {
      const k = i * 3;
      const a = this.twists[i];
      const c = Math.cos(a), s = Math.sin(a);
      const nx0 = frameN[k], ny0 = frameN[k + 1], nz0 = frameN[k + 2];
      const bx0 = frameB[k], by0 = frameB[k + 1], bz0 = frameB[k + 2];
      frameN[k] = nx0 * c + bx0 * s;
      frameN[k + 1] = ny0 * c + by0 * s;
      frameN[k + 2] = nz0 * c + bz0 * s;
      frameB[k] = -nx0 * s + bx0 * c;
      frameB[k + 1] = -ny0 * s + by0 * c;
      frameB[k + 2] = -nz0 * s + bz0 * c;
    }

    // Sweep the ellipse and write analytic ellipse normals. The final 1.5%
    // at either end tapers both radii to zero, closing the mesh at a point.
    const pos = this.positionAttr.array;
    const nor = this.normalAttr.array;
    for (let i = 0; i < rings; i++) {
      const s = i / segs;
      const k = i * 3;
      let cap = Math.min(1, s / 0.015, (1 - s) / 0.015);
      cap = Math.max(0, cap);
      cap = cap * cap * (3 - 2 * cap);
      const capBlend = Math.pow(1 - cap, 0.65);
      const capSign = i < segs * 0.5 ? -1 : 1;
      const w = this.widths[i] * cap;
      const h = this.thicks[i] * cap;
      const cx = centers[k], cy = centers[k + 1], cz = centers[k + 2];
      const tx = tangents[k], ty = tangents[k + 1], tz = tangents[k + 2];
      const nx0 = frameN[k], ny0 = frameN[k + 1], nz0 = frameN[k + 2];
      const bx0 = frameB[k], by0 = frameB[k + 1], bz0 = frameB[k + 2];
      const tip = i === 0 || i === segs;

      for (let j = 0; j < sides; j++) {
        const c = this.cos[j], sn = this.sin[j];
        const n = (i * sides + j) * 3;
        if (tip || (w < 1e-8 && h < 1e-8)) {
          pos[n] = cx; pos[n + 1] = cy; pos[n + 2] = cz;
          const sign = tip ? (i === 0 ? -1 : 1) : capSign;
          nor[n] = tx * sign; nor[n + 1] = ty * sign; nor[n + 2] = tz * sign;
          continue;
        }
        const rw = w * c, rh = h * sn;
        pos[n] = cx + nx0 * rw + bx0 * rh;
        pos[n + 1] = cy + ny0 * rw + by0 * rh;
        pos[n + 2] = cz + nz0 * rw + bz0 * rh;

        const iw = 1 / Math.max(w, 1e-4);
        const ih = 1 / Math.max(h, 1e-4);
        let ex = nx0 * c * iw + bx0 * sn * ih;
        let ey = ny0 * c * iw + by0 * sn * ih;
        let ez = nz0 * c * iw + bz0 * sn * ih;
        if (capBlend > 0) {
          const e = 1 - capBlend;
          ex = ex * e + tx * capSign * capBlend;
          ey = ey * e + ty * capSign * capBlend;
          ez = ez * e + tz * capSign * capBlend;
        }
        const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (el > 1e-8) {
          const inv = 1 / el;
          nor[n] = ex * inv; nor[n + 1] = ey * inv; nor[n + 2] = ez * inv;
        } else {
          nor[n] = tx; nor[n + 1] = ty; nor[n + 2] = tz;
        }
      }
    }
    this.positionAttr.needsUpdate = true;
    this.normalAttr.needsUpdate = true;
    return this;
  }
}
