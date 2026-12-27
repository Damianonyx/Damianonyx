import * as THREE from '../../vendor/three.module.js';
import { Rng } from '../core/rng.js';
import { clamp, lerp, smoothstep, TAU } from '../core/math.js';
import {
  ParticleSystem, bakeAtlas, FR, KIND,
  SMOKE_FRAMES, FLAME_FRAMES, BLOOD_FRAMES
} from './particles.js';

/* ================================================================== */
/*  Decal atlas — 1024x1024, 4x4 cells.                               */
/* ================================================================== */
const DS = 1024, DG = 4, DC = DS / DG;
function drect(col, row) {
  return [col / DG, 1 - (row + 1) / DG, (col + 1) / DG, 1 - row / DG];
}
const DF = {
  bulletConcrete: drect(0, 0), bulletMetal: drect(1, 0), bulletWood: drect(2, 0),
  blood1: drect(3, 0), blood2: drect(0, 1), blood3: drect(1, 1), blood4: drect(2, 1),
  bloodPool: drect(3, 1), scorch: drect(0, 2), acid: drect(1, 2),
  glass: drect(2, 2), dirt: drect(3, 2)
};
const BLOOD_DECALS = [DF.blood1, DF.blood2, DF.blood3, DF.blood4];

function dhash(x, y, s) {
  let h = Math.imul(x | 0, 2654435761) ^ Math.imul(y | 0, 40503) ^ Math.imul(s | 0, 668265263);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) * 2.3283064365386963e-10;
}
function dnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = dhash(xi, yi, s), b = dhash(xi + 1, yi, s);
  const c = dhash(xi, yi + 1, s), d = dhash(xi + 1, yi + 1, s);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
function dfbm(x, y, s, oct = 4) {
  let sum = 0, amp = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { sum += amp * dnoise(x * f, y * f, s + i * 97); n += amp; amp *= 0.5; f *= 2.07; }
  return sum / n;
}

function bakeDecalAtlas() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = DS;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(DS, DS);
  const D = img.data;
  const put = (col, row, fn) => {
    const x0 = col * DC, y0 = row * DC;
    for (let y = 0; y < DC; y++) {
      const v = (y + 0.5) / DC;
      for (let x = 0; x < DC; x++) {
        const u = (x + 0.5) / DC;
        const c = fn(u, v);
        const o = (((y0 + y) * DS) + (x0 + x)) << 2;
        D[o] = c[0] * 255; D[o + 1] = c[1] * 255; D[o + 2] = c[2] * 255; D[o + 3] = c[3] * 255;
      }
    }
  };
  const crater = (u, v, seed, metal) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const ang = Math.atan2(dy, dx);
    const n = dfbm(u * 10, v * 10, seed, 3);
    const crack = Math.pow(Math.abs(Math.sin(ang * 5.0 + n * 7.0)), 14.0) * smoothstep(0.95, 0.25, r) * smoothstep(0.10, 0.30, r);
    const hole = smoothstep(0.30, 0.04, r);
    const dust = smoothstep(0.85, 0.2, r) * 0.55 * n;
    let a = clamp(hole + crack * 0.85 + dust * 0.55, 0, 1);
    a *= smoothstep(1.0, 0.9, r);
    const base = metal ? [0.62, 0.60, 0.57] : [0.46, 0.44, 0.41];
    const hot = metal ? [0.95, 0.88, 0.72] : [0.20, 0.19, 0.18];
    const t = clamp(hole * 1.2 + crack * 0.4, 0, 1);
    return [
      lerp(base[0], hot[0], t) * (0.7 + 0.5 * n),
      lerp(base[1], hot[1], t) * (0.7 + 0.5 * n),
      lerp(base[2], hot[2], t) * (0.7 + 0.5 * n),
      a
    ];
  };
  put(0, 0, (u, v) => crater(u, v, 11, false));
  put(1, 0, (u, v) => crater(u, v, 23, true));
  put(2, 0, (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const n = dfbm(u * 8, v * 8, 37, 3);
    const hole = smoothstep(0.26, 0.03, r);
    const ring = smoothstep(0.55, 0.2, r) * 0.5 * n;
    const a = clamp(hole + ring, 0, 1) * smoothstep(1.0, 0.9, r);
    return [lerp(0.42, 0.10, hole) * (0.7 + 0.6 * n), lerp(0.28, 0.06, hole) * (0.7 + 0.6 * n), lerp(0.14, 0.03, hole) * (0.7 + 0.6 * n), a];
  });
  const blood = (seed, pool) => (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const ang = Math.atan2(dy, dx);
    const n = dfbm(u * 6, v * 6, seed, 4);
    const edge = (pool ? 0.62 : 0.44) + 0.26 * n + 0.10 * Math.sin(ang * 5 + seed);
    let a = smoothstep(edge, edge * 0.55, r);
    if (!pool) {
      for (let k = 0; k < 8; k++) {
        const a2 = dhash(k, seed, 7) * TAU;
        const rr = 0.45 + dhash(k, seed, 13) * 0.5;
        const cx = 0.5 + Math.cos(a2) * rr * 0.5;
        const cy = 0.5 + Math.sin(a2) * rr * 0.5;
        const rad = 0.02 + dhash(k, seed, 29) * 0.05;
        const d2 = Math.sqrt((u - cx) * (u - cx) + (v - cy) * (v - cy));
        a = Math.max(a, smoothstep(rad, rad * 0.4, d2));
      }
    }
    a *= 0.72 + 0.4 * n;
    a = clamp(a, 0, 1);
    const wet = 0.55 + 0.45 * n;
    return [0.30 * wet + 0.05, 0.030 * wet + 0.008, 0.032 * wet + 0.010, a];
  };
  put(3, 0, blood(51, false));
  put(0, 1, blood(67, false));
  put(1, 1, blood(83, false));
  put(2, 1, blood(97, false));
  put(3, 1, blood(113, true));
  put(0, 2, (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const n = dfbm(u * 7, v * 7, 131, 4);
    let a = smoothstep(0.95, 0.1, r) * (0.45 + 0.85 * n);
    a = clamp(a, 0, 1) * smoothstep(1.0, 0.85, r);
    const c = 0.06 + 0.10 * n;
    return [c * 1.1, c * 0.95, c * 0.85, a];
  });
  put(1, 2, (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const n = dfbm(u * 8, v * 8, 149, 3);
    let a = smoothstep(0.75, 0.15, r) * (0.5 + 0.8 * n);
    a = clamp(a, 0, 1) * smoothstep(1.0, 0.85, r);
    return [0.36 + 0.3 * n, 0.52 + 0.3 * n, 0.10 + 0.15 * n, a];
  });
  put(2, 2, (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const ang = Math.atan2(dy, dx);
    const n = dfbm(u * 9, v * 9, 163, 3);
    const cracks = Math.pow(Math.abs(Math.sin(ang * 6.0 + n * 9.0)), 18.0) * smoothstep(1.0, 0.1, r);
    const core = smoothstep(0.22, 0.0, r);
    let a = clamp(cracks * 0.9 + core, 0, 1) * smoothstep(1.0, 0.9, r);
    return [0.72 + 0.2 * n, 0.80 + 0.15 * n, 0.85 + 0.1 * n, a];
  });
  put(3, 2, (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2;
    const n = dfbm(u * 9, v * 9, 179, 3);
    let a = smoothstep(0.8, 0.2, r) * (0.4 + 0.8 * n);
    a = clamp(a, 0, 1) * smoothstep(1.0, 0.9, r);
    return [0.30 + 0.2 * n, 0.24 + 0.16 * n, 0.16 + 0.1 * n, a];
  });
  ctx.putImageData(img, 0, 0);
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return { texture, frames: DF };
}

/* ================================================================== */
/*  Decals — 260 projected quads in one InstancedMesh (layer 0).      */
/* ================================================================== */
class DecalSystem {
  constructor(G, atlas) {
    this.G = G;
    this.cap = 260;
    this.count = 0;
    this.cursor = 0;
    this.atlas = atlas;
    const geo = new THREE.PlaneGeometry(1, 1);
    const mk = (name, size) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
      return a;
    };
    this.aFrame = mk('iFrame', 4);
    this.aTint = mk('iTint', 3);
    this.aAlpha = mk('iAlpha', 1);
    this.aRough = mk('iRough', 1);
    this.items = [];
    for (let i = 0; i < this.cap; i++) {
      this.items.push({ alive: false, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, size: 1, grow: 0, t: 0, life: 0, frame: DF.blood1, tint: [1, 1, 1], alpha: 1, rough: 0.9, roll: 0 });
    }
    const mat = new THREE.MeshStandardMaterial({
      map: null,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -12,
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.FrontSide
    });
    const self = this;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uDecalAtlas = { value: atlas.texture };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 iFrame;
          attribute vec3 iTint;
          attribute float iAlpha;
          attribute float iRough;
          varying vec2 vDecalUv;
          varying vec3 vDecalTint;
          varying float vDecalAlpha;
          varying float vDecalRough;`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>
          vDecalUv = mix(iFrame.xy, iFrame.zw, uv);
          vDecalTint = iTint;
          vDecalAlpha = iAlpha;
          vDecalRough = iRough;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uDecalAtlas;
          varying vec2 vDecalUv;
          varying vec3 vDecalTint;
          varying float vDecalAlpha;
          varying float vDecalRough;`)
        .replace('#include <map_fragment>', `
          vec4 decalTex = texture2D(uDecalAtlas, vDecalUv);
          diffuseColor.rgb *= decalTex.rgb * vDecalTint;
          diffuseColor.a *= decalTex.a * vDecalAlpha;
          if (diffuseColor.a < 0.004) discard;`)
        .replace('#include <roughnessmap_fragment>', `
          float roughnessFactor = vDecalRough;`);
    };
    mat.customProgramCacheKey = () => 'fx-decal';
    this.material = mat;
    this.mesh = new THREE.InstancedMesh(geo, mat, this.cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.layers.set(0);
    this.mesh.renderOrder = 2;
    this.mesh.name = 'fx-decals';
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._n = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._z = new THREE.Vector3(0, 0, 1);
    this._rng = new Rng(0xdecafbad);
    for (let i = 0; i < this.cap; i++) {
      this._m.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(i, this._m);
      this.aFrame.array[i * 4] = 0; this.aFrame.array[i * 4 + 1] = 0;
      this.aFrame.array[i * 4 + 2] = 1; this.aFrame.array[i * 4 + 3] = 1;
      this.aTint.array[i * 3] = 1; this.aTint.array[i * 3 + 1] = 1; this.aTint.array[i * 3 + 2] = 1;
      this.aAlpha.array[i] = 0; this.aRough.array[i] = 0.9;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  add(kind, x, y, z, nx, ny, nz, size, opts) {
    opts = opts || {};
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.cap;
    const it = this.items[i];
    it.alive = true;
    it.x = x; it.y = y; it.z = z;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    it.nx = nx / l; it.ny = ny / l; it.nz = nz / l;
    it.size = size;
    it.grow = opts.grow || 0;
    it.t = 0;
    it.life = opts.life || 0;
    it.frame = opts.frame || DF.blood1;
    it.tint = opts.tint || [1, 1, 1];
    it.alpha = opts.alpha !== undefined ? opts.alpha : 1;
    it.rough = opts.rough !== undefined ? opts.rough : 0.9;
    it.roll = this._rng.range(0, TAU);
    this._write(i, it);
    this.count = Math.min(this.cap, this.count + 1);
  }

  _write(i, it) {
    const n = this._n.set(it.nx, it.ny, it.nz);
    const q = this._q.setFromUnitVectors(this._z, n);
    const roll = this._q2.setFromAxisAngle(this._z, it.roll);
    q.multiply(roll);
    const s = it.size * (it.grow > 0 ? lerp(0.15, 1, smoothstep(0, 1, it.t / it.grow)) : 1);
    this._p.set(it.x + it.nx * 0.012, it.y + it.ny * 0.012, it.z + it.nz * 0.012);
    this._s.set(s, s, s);
    this._m.compose(this._p, q, this._s);
    this.mesh.setMatrixAt(i, this._m);
    const f = it.frame;
    this.aFrame.array[i * 4] = f[0]; this.aFrame.array[i * 4 + 1] = f[1];
    this.aFrame.array[i * 4 + 2] = f[2]; this.aFrame.array[i * 4 + 3] = f[3];
    this.aTint.array[i * 3] = it.tint[0]; this.aTint.array[i * 3 + 1] = it.tint[1]; this.aTint.array[i * 3 + 2] = it.tint[2];
    this.aAlpha.array[i] = it.alpha;
    this.aRough.array[i] = it.rough;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aFrame.needsUpdate = true;
    this.aTint.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.aRough.needsUpdate = true;
  }

  update(dt) {
    let dirty = false;
    for (let i = 0; i < this.cap; i++) {
      const it = this.items[i];
      if (!it.alive) continue;
      if (it.grow > 0 && it.t < it.grow) {
        it.t += dt;
        this._write(i, it);
        dirty = true;
      }
      if (it.life > 0) {
        it.life -= dt;
        if (it.life <= 0) {
          it.alive = false;
          this._m.makeScale(0, 0, 0);
          this.mesh.setMatrixAt(i, this._m);
          this.aAlpha.array[i] = 0;
          this.aAlpha.needsUpdate = true;
          this.mesh.instanceMatrix.needsUpdate = true;
          dirty = true;
        }
      }
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ================================================================== */
/*  Instanced debris (shells / glass shards / chunks)                 */
/* ================================================================== */
class DebrisSystem {
  constructor(G, opts) {
    this.G = G;
    this.cap = opts.count;
    this.count = 0;
    this.cursor = 0;
    /* deterministic LCG state; Fx overwrites it with a per-pool seed */
    this._seed = 0x1234567;
    this.gravity = opts.gravity !== undefined ? opts.gravity : -9.81;
    this.rest = opts.restitution !== undefined ? opts.restitution : 0.35;
    this.friction = opts.friction !== undefined ? opts.friction : 0.7;
    this.life = opts.life || 12;
    this.restTime = opts.restTime || 6;
    this.fadeTime = opts.fadeTime || 1.2;
    this.items = [];
    for (let i = 0; i < this.cap; i++) {
      this.items.push({
        alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        qx: 0, qy: 0, qz: 0, qw: 1, ax: 0, ay: 0, az: 0,
        scale: 1, age: 0, rest: 0, settled: false
      });
    }
    this.mesh = new THREE.InstancedMesh(opts.geometry, opts.material, this.cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.layers.set(0);
    this.mesh.name = opts.name || 'fx-debris';
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.cap; i++) this.mesh.setMatrixAt(i, this._zero);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x, y, z, vx, vy, vz, scale, spin) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.cap;
    const it = this.items[i];
    it.alive = true;
    it.x = x; it.y = y; it.z = z;
    it.vx = vx; it.vy = vy; it.vz = vz;
    it.qx = 0; it.qy = 0; it.qz = 0; it.qw = 1;
    const s = spin || 1;
    it.ax = s * (this._r() - 0.5) * 18;
    it.ay = s * (this._r() - 0.5) * 18;
    it.az = s * (this._r() - 0.5) * 18;
    it.scale = scale;
    it.age = 0; it.rest = 0; it.settled = false;
    this.count = Math.min(this.cap, this.count + 1);
    return i;
  }
  _r() { return this._rngNext(); }
  _rngNext() {
    this._seed = (this._seed * 1664525 + 1013904223) >>> 0;
    return this._seed * 2.3283064365386963e-10;
  }

  update(dt) {
    const G = this.G;
    const phys = G.physics;
    let dirty = false;
    for (let i = 0; i < this.cap; i++) {
      const it = this.items[i];
      if (!it.alive) continue;
      it.age += dt;
      if (it.age > this.life) {
        it.alive = false;
        this.mesh.setMatrixAt(i, this._zero);
        dirty = true;
        continue;
      }
      if (!it.settled) {
        it.vy += this.gravity * dt;
        it.x += it.vx * dt; it.y += it.vy * dt; it.z += it.vz * dt;
        if (phys) {
          const gy = phys.supportY(it.x, it.z, it.y + 0.05, 0.05);
          if (it.y <= gy) {
            it.y = gy;
            if (it.vy < -1.2) {
              it.vy = -it.vy * this.rest;
              it.vx *= this.friction; it.vz *= this.friction;
              it.ax *= 0.5; it.ay *= 0.5; it.az *= 0.5;
            } else {
              it.vy = 0;
              it.vx *= 0.86; it.vz *= 0.86;
              it.ax *= 0.8; it.ay *= 0.8; it.az *= 0.8;
              it.rest += dt;
              if (it.rest > 0.35) { it.settled = true; it.vx = it.vy = it.vz = 0; it.ax = it.ay = it.az = 0; }
            }
          }
          this._p.set(it.x, it.y, it.z);
          if (phys.pushSphere(this._p, 0.05 * it.scale)) {
            const nn = phys.n;
            const d = it.vx * nn.x + it.vy * nn.y + it.vz * nn.z;
            if (d < 0) {
              it.vx -= 1.6 * d * nn.x; it.vy -= 1.6 * d * nn.y; it.vz -= 1.6 * d * nn.z;
              it.vx *= this.friction; it.vy *= this.friction; it.vz *= this.friction;
            }
            it.x = this._p.x; it.y = this._p.y; it.z = this._p.z;
          }
        }
        const al = Math.sqrt(it.ax * it.ax + it.ay * it.ay + it.az * it.az);
        if (al > 1e-5) {
          const h = al * dt * 0.5;
          const s = Math.sin(h) / al;
          const dqx = it.ax * s, dqy = it.ay * s, dqz = it.az * s, dqw = Math.cos(h);
          const qx = it.qx, qy = it.qy, qz = it.qz, qw = it.qw;
          it.qx = dqw * qx + dqx * qw + dqy * qz - dqz * qy;
          it.qy = dqw * qy - dqx * qz + dqy * qw + dqz * qx;
          it.qz = dqw * qz + dqx * qy - dqy * qx + dqz * qw;
          it.qw = dqw * qw - dqx * qx - dqy * qy - dqz * qz;
          const ql = Math.sqrt(it.qx * it.qx + it.qy * it.qy + it.qz * it.qz + it.qw * it.qw) || 1;
          it.qx /= ql; it.qy /= ql; it.qz /= ql; it.qw /= ql;
        }
      } else {
        it.rest += dt;
        if (it.rest > this.restTime) {
          it.alive = false;
          this.mesh.setMatrixAt(i, this._zero);
          dirty = true;
          continue;
        }
      }
      let sc = it.scale;
      const left = this.life - it.age;
      if (left < this.fadeTime) sc *= clamp(left / this.fadeTime, 0, 1);
      if (it.settled) {
        const rl = this.restTime - it.rest;
        if (rl < this.fadeTime) sc *= clamp(rl / this.fadeTime, 0, 1);
      }
      this._p.set(it.x, it.y, it.z);
      this._q.set(it.qx, it.qy, it.qz, it.qw);
      this._s.set(sc, sc, sc);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
      dirty = true;
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ================================================================== */
/*  Fx                                                                */
/* ================================================================== */
export class Fx {
  constructor(G) {
    this.G = G;
    this.rng = new Rng(0xf00dbabe);
    this.atlas = bakeAtlas();
    this.decalAtlas = bakeDecalAtlas();
    const q = G.quality;
    const high = q !== 'low';
    const smokeCap = high ? 1800 : 700;
    const glowCap = high ? 1200 : 500;
    this.smokeSys = new ParticleSystem(G, { capacity: smokeCap, mode: 'smoke', atlas: this.atlas, renderOrder: 20 });
    this.glow = new ParticleSystem(G, { capacity: glowCap, mode: 'glow', atlas: this.atlas, renderOrder: 21 });
    this.decals = new DecalSystem(G, this.decalAtlas);
    this.timers = [];
    this.fires = [];
    this._p = {};
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._c = new THREE.Color();
    // ParticleSystem.update() receives this as a bare function, so it must be
    // bound once here — otherwise `this` is undefined inside the callback.
    this._onLand = this._onLand.bind(this);
    /* Live handles of the one-shot lights this Fx registered.  clear() walks
       it so a scene change can never leave a flash burning. */
    this._fxLights = [];

    /* debris pools */
    const shellGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.045, 6, 1);
    shellGeo.rotateX(Math.PI / 2);
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xb08a3e, roughness: 0.32, metalness: 0.85 });
    this.shells = new DebrisSystem(G, { count: 60, geometry: shellGeo, material: shellMat, gravity: -9.81, restitution: 0.38, friction: 0.72, life: 14, restTime: 6, fadeTime: 1.0, name: 'fx-shells' });

    const shardGeo = new THREE.BufferGeometry();
    shardGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      -0.5, -0.3, 0, 0.5, -0.2, 0, 0.1, 0.6, 0,
      -0.5, -0.3, 0, 0.1, 0.6, 0, -0.2, 0.1, 0.05
    ], 3));
    shardGeo.computeVertexNormals();
    const shardMat = new THREE.MeshStandardMaterial({ color: 0x9fb6c4, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    this.shards = new DebrisSystem(G, { count: 120, geometry: shardGeo, material: shardMat, gravity: -9.81, restitution: 0.22, friction: 0.8, life: 10, restTime: 5, fadeTime: 1.0, name: 'fx-shards' });

    const chunkGeo = new THREE.IcosahedronGeometry(0.5, 0);
    const chunkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.0, flatShading: true });
    this.chunks = new DebrisSystem(G, { count: 160, geometry: chunkGeo, material: chunkMat, gravity: -9.81, restitution: 0.3, friction: 0.75, life: 12, restTime: 6, fadeTime: 1.2, name: 'fx-chunks' });

    this._chunkTint = {
      wood: 0x6b4a2a, concrete: 0x6b6459, metal: 0x8a8f96, flesh: 0x5a1414, glass: 0x9fb6c4, dirt: 0x4a3f30
    };
    this._chunkMat = chunkMat;

    /* DebrisSystem draws its random numbers from its own LCG seed.
       The pools must exist before their seed can be written. */
    this.shells._seed = 0x51ee1;
    this.shards._seed = 0x51ee2;
    this.chunks._seed = 0x51ee3;
    /* scratch particle description reused by every emitter (no per-frame alloc) */
    this._p = {
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      size: 1, size1: 1, life: 1, drag: 0, gx: 0, gy: 0, gz: 0,
      kind: KIND.SMOKE, color: [1, 1, 1], color1: [1, 1, 1], frame: FR.glow,
      alpha: 1, aIn: 0, aOut: 1, soft: 0.5, stretch: 0, rot: 0, rotV: 0,
      fire: 0, turb: 0
    };
  }

  /* ---------------- helpers ---------------- */
  _spawn(sys, o) { return sys.spawn(o); }

  /* One-shot dynamic light.  lights.add() builds its OWN record from the
     description and returns that record, so the returned handle is the only
     thing that may ever be removed — a local wrapper record would be marked
     dead while the registered light burned for ever.  The handle is removed
     exactly once, either here on the timer or by the pool's own life clock. */
  _light(x, y, z, color, intensity, radius, life) {
    const L = this.G.gfx && this.G.gfx.lights;
    if (!L || typeof L.add !== 'function') return null;
    const ttl = life !== undefined ? life : 0.1;
    const h = L.add({
      x, y, z, color,
      intensity: intensity !== undefined ? intensity : 10,
      radius: radius !== undefined ? radius : 8,
      flicker: 0,
      fog: 0.35,
      /* A 0.06 s flash would never fade in if its level started at 0 and was
         damped at 9/s, so it opens at full level and only fades out. */
      instant: true,
      /* The pool's own life clock is the backstop: if this timer never runs
         (cleared timers, a skipped frame) the light still dies on its own. */
      life: ttl
    });
    if (!h) return null;
    this._fxLights.push(h);
    this.timers.push({
      t: ttl,
      fn: () => {
        const i = this._fxLights.indexOf(h);
        if (i >= 0) this._fxLights.splice(i, 1);
        if (h.remove) h.remove();
      }
    });
    return h;
  }

  _after(t, fn) { this.timers.push({ t, fn }); }

  _trauma(amount) {
    const c = this.G.camCtl;
    if (c && c.addTrauma) c.addTrauma(amount);
  }

  /* ---------------- blood ---------------- */
  blood(x, y, z, dx, dy, dz, amount) {
    const G = this.G;
    const a = amount === undefined ? 1 : amount;
    const n = Math.min(26, Math.round(10 + a * 18));
    const p = this._p;
    for (let i = 0; i < n; i++) {
      const spread = 0.55;
      const vx = dx + (this.rng.next() - 0.5) * spread;
      const vy = dy + (this.rng.next() - 0.5) * spread;
      const vz = dz + (this.rng.next() - 0.5) * spread;
      const sp = 1.5 + this.rng.next() * 5.5 * a;
      const l = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
      p.size = 0.035 + this.rng.next() * 0.075;
      p.x = x; p.y = y; p.z = z;
      p.vx = vx / l * sp; p.vy = vy / l * sp; p.vz = vz / l * sp;
      p.kind = KIND.BLOOD;
      p.life = 1.4 + this.rng.next() * 1.4;
      p.drag = 0.55; p.gy = -9.81; p.gx = 0; p.gz = 0;
      p.color = [0.42, 0.035, 0.035]; p.color1 = [0.20, 0.015, 0.015];
      p.frame = BLOOD_FRAMES[(this.rng.int(0, 2))];
      p.alpha = 0.95; p.aIn = 0.02; p.aOut = 0.5;
      p.soft = 0.25; p.stretch = 0.85; p.rot = this.rng.range(0, TAU); p.rotV = (this.rng.next() - 0.5) * 8;
      p.fire = 0; p.turb = 0; p.size1 = p.size * 0.7;
      this.smokeSys.spawn(p);
    }
    /* mist */
    const mist = Math.round(3 + a * 5);
    for (let i = 0; i < mist; i++) {
      p.size = 0.22 + this.rng.next() * 0.4;
      p.size1 = p.size * 2.4;
      p.x = x + (this.rng.next() - 0.5) * 0.2;
      p.y = y + (this.rng.next() - 0.5) * 0.2;
      p.z = z + (this.rng.next() - 0.5) * 0.2;
      p.vx = dx * 1.2 + (this.rng.next() - 0.5) * 1.4;
      p.vy = dy * 1.2 + this.rng.next() * 0.8;
      p.vz = dz * 1.2 + (this.rng.next() - 0.5) * 1.4;
      p.kind = KIND.MIST;
      p.life = 0.5 + this.rng.next() * 0.5;
      p.drag = 2.4; p.gy = -0.4; p.gx = 0; p.gz = 0;
      p.color = [0.30, 0.03, 0.03]; p.color1 = [0.10, 0.01, 0.01];
      p.frame = FR.bloodA; p.alpha = 0.30; p.aIn = 0.1; p.aOut = 0.8;
      p.soft = 0.6; p.stretch = 0; p.rot = this.rng.range(0, TAU); p.rotV = (this.rng.next() - 0.5) * 2;
      p.fire = 0; p.turb = 0.3;
      this.smokeSys.spawn(p);
    }
    /* wall spray decal */
    if (G.physics) {
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const hit = G.physics.raycast(x, y, z, dx / l, dy / l, dz / l, 2.5);
      if (hit) {
        this.decals.add('blood', hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz,
          0.35 + a * 0.5, { frame: BLOOD_DECALS[this.rng.int(0, 3)], alpha: 0.9, rough: 0.25, grow: 0.35 });
      }
    }
  }

  /* ---------------- impact ---------------- */
  impact(mat, x, y, z, nx, ny, nz) {
    const G = this.G;
    const p = this._p;
    const r = this.rng;
    const spark = (n, power) => {
      for (let i = 0; i < n; i++) {
        const a = r.range(0, TAU), b = r.range(-1, 1);
        const s = Math.sqrt(1 - b * b);
        const sp = power * (0.4 + r.next() * 0.9);
        p.size = 0.02 + r.next() * 0.035;
        p.size1 = p.size * 0.4;
        p.x = x; p.y = y; p.z = z;
        p.vx = (Math.cos(a) * s + nx * 0.8) * sp;
        p.vy = (b + ny * 0.8 + 0.35) * sp;
        p.vz = (Math.sin(a) * s + nz * 0.8) * sp;
        p.kind = KIND.SPARK;
        p.life = 0.35 + r.next() * 0.7;
        p.drag = 0.7; p.gy = -9.81; p.gx = 0; p.gz = 0;
        p.color = [1.0, 0.85, 0.45]; p.color1 = [1.0, 0.25, 0.05];
        p.frame = FR.spark; p.alpha = 1; p.aIn = 0.01; p.aOut = 0.85;
        p.soft = 0.2; p.stretch = 1.0; p.rot = r.range(0, TAU); p.rotV = 0;
        p.fire = 0.6; p.turb = 0;
        this.glow.spawn(p);
      }
    };
    const puff = (n, size, col, col1, life, kind, frame) => {
      for (let i = 0; i < n; i++) {
        p.size = size * (0.6 + r.next() * 0.8);
        p.size1 = p.size * (1.8 + r.next());
        p.x = x + (r.next() - 0.5) * 0.1; p.y = y + (r.next() - 0.5) * 0.1; p.z = z + (r.next() - 0.5) * 0.1;
        p.vx = nx * (0.6 + r.next() * 1.4) + (r.next() - 0.5) * 1.2;
        p.vy = ny * (0.6 + r.next() * 1.4) + r.next() * 0.9;
        p.vz = nz * (0.6 + r.next() * 1.4) + (r.next() - 0.5) * 1.2;
        p.kind = kind;
        p.life = life * (0.7 + r.next() * 0.7);
        p.drag = 2.2; p.gy = 0.25; p.gx = 0; p.gz = 0;
        p.color = col; p.color1 = col1;
        p.frame = frame || FR.dust; p.alpha = 0.5; p.aIn = 0.08; p.aOut = 0.85;
        p.soft = 0.7; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 2;
        p.fire = 0; p.turb = 0.5;
        this.smokeSys.spawn(p);
      }
    };
    const chips = (n, kind, power) => {
      for (let i = 0; i < n; i++) {
        const a = r.range(0, TAU), b = r.range(-0.4, 1);
        const sp = power * (0.4 + r.next() * 0.8);
        p.size = 0.03 + r.next() * 0.05;
        p.size1 = p.size * 0.6;
        p.x = x; p.y = y; p.z = z;
        p.vx = (Math.cos(a) + nx * 0.9) * sp;
        p.vy = (b + ny * 0.9 + 0.5) * sp;
        p.vz = (Math.sin(a) + nz * 0.9) * sp;
        p.kind = kind;
        p.life = 0.8 + r.next() * 0.8;
        p.drag = 0.4; p.gy = -9.81; p.gx = 0; p.gz = 0;
        p.color = [0.5, 0.47, 0.42]; p.color1 = [0.3, 0.28, 0.25];
        p.frame = FR.shard; p.alpha = 1; p.aIn = 0.01; p.aOut = 0.6;
        p.soft = 0.2; p.stretch = 0.6; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 20;
        p.fire = 0; p.turb = 0;
        this.smokeSys.spawn(p);
      }
    };

    switch (mat) {
      case 'metal':
        spark(14, 7.5);
        puff(3, 0.16, [0.55, 0.55, 0.58], [0.2, 0.2, 0.22], 0.5, KIND.SMOKE, FR.dust);
        this.decals.add('bullet', x, y, z, nx, ny, nz, 0.16, { frame: DF.bulletMetal, alpha: 0.95, rough: 0.45 });
        break;
      case 'wood':
        chips(8, KIND.SPARK, 4.0);
        puff(3, 0.2, [0.45, 0.32, 0.18], [0.2, 0.14, 0.08], 0.6, KIND.DUST, FR.dust);
        this.decals.add('bullet', x, y, z, nx, ny, nz, 0.2, { frame: DF.bulletWood, alpha: 0.95, rough: 0.9 });
        break;
      case 'glass':
        this.glass(x, y, z, nx, nz, 0.7, 0.7, nx, ny, nz);
        this.decals.add('glass', x, y, z, nx, ny, nz, 0.5, { frame: DF.glass, alpha: 0.7, rough: 0.1 });
        break;
      case 'flesh':
        this.blood(x, y, z, nx, ny, nz, 1.0);
        break;
      case 'dirt':
        puff(7, 0.3, [0.32, 0.26, 0.18], [0.14, 0.11, 0.08], 0.9, KIND.DUST, FR.dust);
        chips(4, KIND.BLOOD, 3.0);
        this.decals.add('bullet', x, y, z, nx, ny, nz, 0.22, { frame: DF.dirt, alpha: 0.9, rough: 1.0 });
        break;
      case 'asphalt':
        puff(5, 0.22, [0.30, 0.30, 0.32], [0.12, 0.12, 0.13], 0.8, KIND.DUST, FR.dust);
        chips(5, KIND.SPARK, 3.2);
        this.decals.add('bullet', x, y, z, nx, ny, nz, 0.18, { frame: DF.bulletConcrete, alpha: 0.9, rough: 0.95 });
        break;
      case 'tile':
        puff(4, 0.2, [0.5, 0.5, 0.5], [0.25, 0.25, 0.25], 0.6, KIND.DUST, FR.dust);
        chips(6, KIND.SPARK, 3.6);
        this.decals.add('bullet', x, y, z, nx, ny, nz, 0.16, { frame: DF.bulletConcrete, alpha: 0.9, rough: 0.6 });
        break;
      case 'fabric':
        puff(4, 0.18, [0.35, 0.33, 0.3], [0.15, 0.14, 0.13], 0.6, KIND.DUST, FR.dust);
        break;
      case 'concrete':
      default:
        puff(6, 0.26, [0.42, 0.41, 0.39], [0.18, 0.17, 0.16], 0.9, KIND.DUST, FR.dust);
        chips(6, KIND.SPARK, 3.6);
        this.decals.add('bullet', x, y, z, nx, ny, nz, 0.18, { frame: DF.bulletConcrete, alpha: 0.95, rough: 0.95 });
        break;
    }
  }

  /* ---------------- muzzle ---------------- */
  muzzle(x, y, z, dx, dy, dz, kind) {
    const G = this.G;
    const p = this._p;
    const r = this.rng;
    const big = kind === 'shotgun' ? 1.6 : (kind === 'rifle' ? 1.0 : 0.7);
    /* star */
    p.size = 0.55 * big; p.size1 = p.size * 1.5;
    p.x = x; p.y = y; p.z = z;
    p.vx = 0; p.vy = 0; p.vz = 0;
    p.kind = KIND.GLOW; p.life = 0.045; p.drag = 0; p.gy = 0; p.gx = 0; p.gz = 0;
    p.color = [1.0, 0.86, 0.55]; p.color1 = [1.0, 0.5, 0.15];
    p.frame = FR.star; p.alpha = 1; p.aIn = 0.0; p.aOut = 0.9;
    p.soft = 0.3; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = 0;
    p.fire = 0; p.turb = 0;
    this.glow.spawn(p);
    /* forward plume */
    p.size = 0.42 * big; p.size1 = p.size * 2.2;
    p.x = x + dx * 0.25; p.y = y + dy * 0.25; p.z = z + dz * 0.25;
    p.vx = dx * 6; p.vy = dy * 6; p.vz = dz * 6;
    p.kind = KIND.GLOW; p.life = 0.07; p.drag = 3; p.gy = 0; p.gx = 0; p.gz = 0;
    p.color = [1.0, 0.78, 0.4]; p.color1 = [0.8, 0.25, 0.05];
    p.frame = FR.plume; p.alpha = 0.9; p.aIn = 0.0; p.aOut = 0.9;
    p.soft = 0.4; p.stretch = 0.6; p.rot = r.range(0, TAU); p.rotV = 0;
    p.fire = 0; p.turb = 0;
    this.glow.spawn(p);
    /* sparks */
    for (let i = 0; i < 5; i++) {
      p.size = 0.02 + r.next() * 0.03; p.size1 = p.size * 0.3;
      p.x = x; p.y = y; p.z = z;
      p.vx = dx * (10 + r.next() * 14) + (r.next() - 0.5) * 4;
      p.vy = dy * (10 + r.next() * 14) + (r.next() - 0.5) * 4;
      p.vz = dz * (10 + r.next() * 14) + (r.next() - 0.5) * 4;
      p.kind = KIND.SPARK; p.life = 0.12 + r.next() * 0.2; p.drag = 1.5; p.gy = -9.81; p.gx = 0; p.gz = 0;
      p.color = [1.0, 0.9, 0.6]; p.color1 = [1.0, 0.3, 0.05];
      p.frame = FR.spark; p.alpha = 1; p.aIn = 0.0; p.aOut = 0.9;
      p.soft = 0.2; p.stretch = 1; p.rot = 0; p.rotV = 0; p.fire = 0.8; p.turb = 0;
      this.glow.spawn(p);
    }
    /* smoke wisps */
    for (let i = 0; i < 3; i++) {
      p.size = 0.16 + r.next() * 0.14; p.size1 = p.size * 3.5;
      p.x = x + dx * 0.3; p.y = y + dy * 0.3; p.z = z + dz * 0.3;
      p.vx = dx * 2.5 + (r.next() - 0.5) * 0.8;
      p.vy = dy * 2.5 + 0.5 + r.next() * 0.6;
      p.vz = dz * 2.5 + (r.next() - 0.5) * 0.8;
      p.kind = KIND.SMOKE; p.life = 0.7 + r.next() * 0.6; p.drag = 1.8; p.gy = 0.5; p.gx = 0; p.gz = 0;
      p.color = [0.35, 0.34, 0.33]; p.color1 = [0.12, 0.12, 0.12];
      p.frame = SMOKE_FRAMES[r.int(0, 3)]; p.alpha = 0.35; p.aIn = 0.05; p.aOut = 0.9;
      p.soft = 0.8; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 3;
      p.fire = 0.4; p.turb = 0.6;
      this.smokeSys.spawn(p);
    }
    this._light(x + dx * 0.4, y + dy * 0.4, z + dz * 0.4, 0xffb066,
      Math.min(60, 14 * big), Math.min(18, 7 * big), 0.075);
  }

  /* ---------------- tracer ---------------- */
  tracer(ax, ay, az, bx, by, bz) {
    const p = this._p;
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    p.size = 0.035; p.size1 = 0.02;
    p.x = ax; p.y = ay; p.z = az;
    p.vx = dx / l * 400; p.vy = dy / l * 400; p.vz = dz / l * 400;
    p.kind = KIND.TRACER; p.life = 0.06; p.drag = 0; p.gy = 0; p.gx = 0; p.gz = 0;
    p.color = [1.0, 0.82, 0.42]; p.color1 = [1.0, 0.45, 0.12];
    p.frame = FR.streak; p.alpha = 0.9; p.aIn = 0.0; p.aOut = 0.7;
    p.soft = 0.3; p.stretch = 1.0; p.rot = 0; p.rotV = 0; p.fire = 0.5; p.turb = 0;
    this.glow.spawn(p);
  }

  /* ---------------- shell ---------------- */
  shell(x, y, z, vx, vy, vz, kind) {
    this.shells.spawn(x, y, z, vx, vy, vz, 1, 1);
  }

  /* ---------------- explosion ---------------- */
  explosion(x, y, z, size) {
    const G = this.G;
    const p = this._p;
    const r = this.rng;
    const s = size || 1;
    /* core flash */
    p.size = 1.6 * s; p.size1 = 3.2 * s;
    p.x = x; p.y = y; p.z = z; p.vx = 0; p.vy = 0; p.vz = 0;
    p.kind = KIND.GLOW; p.life = 0.1; p.drag = 0; p.gy = 0; p.gx = 0; p.gz = 0;
    p.color = [1.0, 0.95, 0.8]; p.color1 = [1.0, 0.6, 0.2];
    p.frame = FR.glow; p.alpha = 1; p.aIn = 0; p.aOut = 0.95;
    p.soft = 1.0; p.stretch = 0; p.rot = 0; p.rotV = 0; p.fire = 0; p.turb = 0;
    this.glow.spawn(p);
    this._light(x, y + 0.5, z, 0xffa040, Math.min(60, 90 * s), Math.min(18, 22 * s), Math.min(0.35, 0.18));
    this._light(x, y + 0.5, z, 0xff6020, Math.min(60, 40 * s), Math.min(18, 14 * s), Math.min(0.35, 0.5));
    /* stage 1: white-yellow core */
    this._after(0.0, () => {
      for (let i = 0; i < 14; i++) {
        const a = r.range(0, TAU), b = r.range(-1, 1);
        const sp = (2 + r.next() * 7) * s;
        p.size = (0.5 + r.next() * 0.7) * s; p.size1 = p.size * 2.2;
        p.x = x; p.y = y; p.z = z;
        p.vx = Math.cos(a) * Math.sqrt(1 - b * b) * sp;
        p.vy = b * sp + 2 * s;
        p.vz = Math.sin(a) * Math.sqrt(1 - b * b) * sp;
        p.kind = KIND.FLAME; p.life = 0.18 + r.next() * 0.2; p.drag = 2.5; p.gy = 1.5; p.gx = 0; p.gz = 0;
        p.color = [1.0, 0.95, 0.75]; p.color1 = [1.0, 0.55, 0.12];
        p.frame = FLAME_FRAMES[r.int(0, 3)]; p.alpha = 1; p.aIn = 0.02; p.aOut = 0.9;
        p.soft = 0.5; p.stretch = 0.5; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 6;
        p.fire = 1.0; p.turb = 1.5;
        this.glow.spawn(p);
      }
    });
    /* stage 2: turbulent orange fireball */
    this._after(0.06, () => {
      for (let i = 0; i < 26; i++) {
        const a = r.range(0, TAU), b = r.range(-1, 1);
        const sp = (1.5 + r.next() * 6) * s;
        p.size = (0.7 + r.next() * 1.0) * s; p.size1 = p.size * 2.6;
        p.x = x + (r.next() - 0.5) * 0.4 * s;
        p.y = y + (r.next() - 0.5) * 0.4 * s;
        p.z = z + (r.next() - 0.5) * 0.4 * s;
        p.vx = Math.cos(a) * Math.sqrt(1 - b * b) * sp;
        p.vy = b * sp + 2.5 * s;
        p.vz = Math.sin(a) * Math.sqrt(1 - b * b) * sp;
        p.kind = KIND.FLAME; p.life = 0.4 + r.next() * 0.4; p.drag = 1.8; p.gy = 2.0; p.gx = 0; p.gz = 0;
        p.color = [1.0, 0.55, 0.12]; p.color1 = [0.55, 0.08, 0.02];
        p.frame = FLAME_FRAMES[r.int(0, 3)]; p.alpha = 0.95; p.aIn = 0.05; p.aOut = 0.9;
        p.soft = 0.7; p.stretch = 0.6; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 5;
        p.fire = 1.0; p.turb = 2.2;
        this.glow.spawn(p);
      }
    });
    /* stage 3: rolling black smoke column for 5 s */
    this._after(0.14, () => {
      for (let i = 0; i < 34; i++) {
        const a = r.range(0, TAU);
        const rad = r.next() * 1.2 * s;
        p.size = (1.0 + r.next() * 1.6) * s; p.size1 = p.size * 3.0;
        p.x = x + Math.cos(a) * rad;
        p.y = y + r.next() * 0.8 * s;
        p.z = z + Math.sin(a) * rad;
        p.vx = Math.cos(a) * (0.5 + r.next() * 1.5);
        p.vy = 1.5 + r.next() * 3.0;
        p.vz = Math.sin(a) * (0.5 + r.next() * 1.5);
        p.kind = KIND.SMOKE; p.life = 3.5 + r.next() * 2.5; p.drag = 0.7; p.gy = 0.6; p.gx = 0; p.gz = 0;
        p.color = [0.10, 0.095, 0.09]; p.color1 = [0.035, 0.033, 0.032];
        p.frame = SMOKE_FRAMES[r.int(0, 3)]; p.alpha = 0.85; p.aIn = 0.06; p.aOut = 0.85;
        p.soft = 1.6; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 1.5;
        p.fire = 0.9; p.turb = 1.2;
        this.smokeSys.spawn(p);
      }
    });
    /* ground dust ring */
    const gy = G.physics ? G.physics.ground(x, z) : 0;
    for (let i = 0; i < 22; i++) {
      const a = i / 22 * TAU + r.range(-0.1, 0.1);
      const sp = (5 + r.next() * 9) * s;
      p.size = (0.8 + r.next() * 1.2) * s; p.size1 = p.size * 2.5;
      p.x = x + Math.cos(a) * 0.5 * s; p.y = gy + 0.2; p.z = z + Math.sin(a) * 0.5 * s;
      p.vx = Math.cos(a) * sp; p.vy = 0.6 + r.next() * 1.5; p.vz = Math.sin(a) * sp;
      p.kind = KIND.DUST; p.life = 1.4 + r.next() * 1.4; p.drag = 1.6; p.gy = -0.5; p.gx = 0; p.gz = 0;
      p.color = [0.38, 0.35, 0.31]; p.color1 = [0.14, 0.13, 0.12];
      p.frame = FR.dust; p.alpha = 0.55; p.aIn = 0.05; p.aOut = 0.9;
      p.soft = 1.2; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 2;
      p.fire = 0.3; p.turb = 0.8;
      this.smokeSys.spawn(p);
    }
    /* sparks / embers with arcs */
    for (let i = 0; i < 40; i++) {
      const a = r.range(0, TAU), b = r.range(-0.2, 1);
      const sp = (6 + r.next() * 18) * s;
      p.size = 0.03 + r.next() * 0.05; p.size1 = p.size * 0.4;
      p.x = x; p.y = y; p.z = z;
      p.vx = Math.cos(a) * Math.sqrt(1 - b * b) * sp;
      p.vy = b * sp + 4 * s;
      p.vz = Math.sin(a) * Math.sqrt(1 - b * b) * sp;
      p.kind = i % 3 === 0 ? KIND.EMBER : KIND.SPARK;
      p.life = 0.6 + r.next() * 1.6; p.drag = 0.35; p.gy = -9.81; p.gx = 0; p.gz = 0;
      p.color = [1.0, 0.8, 0.35]; p.color1 = [1.0, 0.15, 0.02];
      p.frame = i % 3 === 0 ? FR.ember : FR.spark; p.alpha = 1; p.aIn = 0.0; p.aOut = 0.85;
      p.soft = 0.3; p.stretch = 1; p.rot = r.range(0, TAU); p.rotV = 0;
      p.fire = 1.0; p.turb = 0.6;
      this.glow.spawn(p);
    }
    /* chunks */
    this.debris('concrete', x, y, z, 14, 9 * s);
    this.debris('metal', x, y, z, 6, 7 * s);
    /* scorch */
    this.decals.add('scorch', x, gy + 0.02, z, 0, 1, 0, 2.6 * s, { frame: DF.scorch, alpha: 0.95, rough: 1.0, grow: 0.4 });
    /* trauma + event */
    const cam = G.camera.position;
    const d = Math.sqrt((cam.x - x) ** 2 + (cam.y - y) ** 2 + (cam.z - z) ** 2);
    this._trauma(clamp(1.2 * s / (1 + d * 0.12), 0, 1.2));
    G.events.emit('explosion', { x, y, z, r: 6 * s });
  }

  /* ---------------- fire (continuous) ---------------- */
  /* Fires standing within 3 m of each other share ONE dynamic light: the
     cluster owner. Only the owner may destroy that light, and it is released
     as soon as the last fire of the group is gone. */
  _fireLight(h) {
    const fires = this.fires;
    for (let i = 0; i < fires.length; i++) {
      const o = fires[i];
      if (!o.on || !o.light) continue;
      const dx = o.x - h.x, dy = o.y - h.y, dz = o.z - h.z;
      if (dx * dx + dy * dy + dz * dz <= 9) {
        h.light = o.light;
        h.shared = true;
        h.owner = o.owner || o;
        return o.light;
      }
    }
    const L = this.G.gfx && this.G.gfx.lights;
    if (!L || !L.add) return null;
    const light = L.add({
      x: h.x, y: h.y + 0.5 * h.size, z: h.z,
      color: 0xff7a30,
      intensity: clamp(6 * h.size, 3, 14),
      radius: clamp(4 + 3 * h.size, 5, 14),
      flicker: 0,
      fog: 0.35
    });
    h.shared = false;
    h.owner = h;
    return light;
  }

  _releaseFireLight(h) {
    if (!h.light || h.shared) return;
    /* the owner is going away: hand the light to another fire of the group */
    const fires = this.fires;
    for (let i = 0; i < fires.length; i++) {
      const o = fires[i];
      if (o === h || !o.on || !o.light || o.light !== h.light) continue;
      o.shared = false;
      o.owner = o;
      return;
    }
    /* last one of the group: destroy it */
    if (h.light.remove) h.light.remove();
    else h.light.dead = true;
  }

  fire(opts) {
    const h = {
      x: opts.x, y: opts.y, z: opts.z, size: opts.size || 1,
      on: true, acc: 0, emberAcc: 0, smokeAcc: 0, light: null, shared: false, owner: null,
      phase: this.rng.range(0, TAU),
      remove: null
    };
    h.remove = () => {
      h.on = false;
      const i = this.fires.indexOf(h);
      if (i >= 0) this.fires.splice(i, 1);
      this._releaseFireLight(h);
    };
    h.light = this._fireLight(h);
    this.fires.push(h);
    return h;
  }

  _updateFires(dt) {
    const G = this.G;
    const cam = G.camera.position;
    const p = this._p;
    const r = this.rng;
    for (let fi = 0; fi < this.fires.length; fi++) {
      const h = this.fires[fi];
      if (!h.on) continue;
      const dx = h.x - cam.x, dy = h.y - cam.y, dz = h.z - cam.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > 60) continue;
      const lod = clamp(1 - (dist - 20) / 40, 0.15, 1);
      const s = h.size;
      const t = G.time + h.phase;
      /* tongues */
      h.acc += dt * 26 * s * lod;
      let n = h.acc | 0; h.acc -= n;
      for (let i = 0; i < n; i++) {
        const a = r.range(0, TAU);
        const rad = r.next() * 0.35 * s;
        p.size = (0.16 + r.next() * 0.22) * s; p.size1 = p.size * (1.6 + r.next());
        p.x = h.x + Math.cos(a) * rad;
        p.y = h.y + r.next() * 0.2 * s;
        p.z = h.z + Math.sin(a) * rad;
        p.vx = Math.cos(a) * 0.4 + Math.sin(t * 3 + a) * 0.5;
        p.vy = 1.6 + r.next() * 2.2;
        p.vz = Math.sin(a) * 0.4 + Math.cos(t * 2.6 + a) * 0.5;
        p.kind = KIND.FLAME; p.life = 0.35 + r.next() * 0.5; p.drag = 1.2; p.gy = 2.5; p.gx = 0; p.gz = 0;
        p.color = [1.0, 0.72, 0.28]; p.color1 = [0.7, 0.10, 0.02];
        p.frame = FLAME_FRAMES[r.int(0, 3)]; p.alpha = 0.9; p.aIn = 0.08; p.aOut = 0.85;
        p.soft = 0.5; p.stretch = 0.8; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 4;
        p.fire = 1.0; p.turb = 1.4;
        this.glow.spawn(p);
      }
      /* embers */
      h.emberAcc += dt * 7 * s * lod;
      n = h.emberAcc | 0; h.emberAcc -= n;
      for (let i = 0; i < n; i++) {
        const a = r.range(0, TAU);
        p.size = 0.02 + r.next() * 0.03; p.size1 = p.size * 0.5;
        p.x = h.x + Math.cos(a) * 0.3 * s; p.y = h.y + 0.2; p.z = h.z + Math.sin(a) * 0.3 * s;
        p.vx = Math.cos(a) * (0.5 + r.next()) + Math.sin(t * 2 + a) * 0.6;
        p.vy = 2.0 + r.next() * 3.0;
        p.vz = Math.sin(a) * (0.5 + r.next()) + Math.cos(t * 1.7 + a) * 0.6;
        p.kind = KIND.EMBER; p.life = 1.2 + r.next() * 2.0; p.drag = 0.5; p.gy = -1.2; p.gx = 0; p.gz = 0;
        p.color = [1.0, 0.65, 0.2]; p.color1 = [0.8, 0.08, 0.01];
        p.frame = FR.ember; p.alpha = 1; p.aIn = 0.05; p.aOut = 0.9;
        p.soft = 0.3; p.stretch = 0.6; p.rot = 0; p.rotV = 0; p.fire = 1.0; p.turb = 1.0;
        this.glow.spawn(p);
      }
      /* dark smoke */
      h.smokeAcc += dt * 9 * s * lod;
      n = h.smokeAcc | 0; h.smokeAcc -= n;
      for (let i = 0; i < n; i++) {
        const a = r.range(0, TAU);
        p.size = (0.5 + r.next() * 0.7) * s; p.size1 = p.size * 3.0;
        p.x = h.x + Math.cos(a) * 0.3 * s; p.y = h.y + 0.5 * s; p.z = h.z + Math.sin(a) * 0.3 * s;
        p.vx = Math.cos(a) * 0.4 + Math.sin(t * 1.3 + a) * 0.5;
        p.vy = 1.2 + r.next() * 1.6;
        p.vz = Math.sin(a) * 0.4 + Math.cos(t * 1.1 + a) * 0.5;
        p.kind = KIND.SMOKE; p.life = 2.0 + r.next() * 2.0; p.drag = 0.6; p.gy = 0.5; p.gx = 0; p.gz = 0;
        p.color = [0.09, 0.085, 0.08]; p.color1 = [0.03, 0.03, 0.03];
        p.frame = SMOKE_FRAMES[r.int(0, 3)]; p.alpha = 0.7; p.aIn = 0.08; p.aOut = 0.85;
        p.soft = 1.4; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 1.2;
        p.fire = 0.8; p.turb = 0.9;
        this.smokeSys.spawn(p);
      }
      /* flicker light — only the cluster owner drives the shared light */
      if (h.light && !h.shared) {
        const f = 0.75 + 0.25 * Math.sin(t * 11.3) * Math.sin(t * 7.1 + 1.3) + 0.12 * Math.sin(t * 23.7);
        h.light.intensity = clamp(6 * s, 3, 14) * clamp(f, 0.3, 1.4);
      }
    }
  }

  /* ---------------- glass ---------------- */
  glass(x, y, z, nx, nz, w, h, dx, dy, dz) {
    const area = Math.max(0.2, (w || 1) * (h || 1));
    const n = Math.min(120, Math.round(18 + area * 26));
    const r = this.rng;
    for (let i = 0; i < n; i++) {
      const ox = (r.next() - 0.5) * (w || 1);
      const oy = (r.next() - 0.5) * (h || 1);
      const sp = 1.5 + r.next() * 5;
      this.shards.spawn(
        x + ox * 0.2, y + oy * 0.2, z,
        (dx || 0) * sp + (r.next() - 0.5) * 3,
        (dy || 0) * sp + r.next() * 2.5,
        (dz || 0) * sp + (r.next() - 0.5) * 3,
        0.06 + r.next() * 0.12, 1
      );
    }
    /* a few glittering particles */
    const p = this._p;
    for (let i = 0; i < 8; i++) {
      p.size = 0.03 + r.next() * 0.05; p.size1 = p.size * 0.4;
      p.x = x; p.y = y; p.z = z;
      p.vx = (dx || 0) * 3 + (r.next() - 0.5) * 4;
      p.vy = (dy || 0) * 3 + r.next() * 3;
      p.vz = (dz || 0) * 3 + (r.next() - 0.5) * 4;
      p.kind = KIND.SPARK; p.life = 0.4 + r.next() * 0.5; p.drag = 0.6; p.gy = -9.81; p.gx = 0; p.gz = 0;
      p.color = [0.8, 0.9, 1.0]; p.color1 = [0.4, 0.5, 0.6];
      p.frame = FR.shard; p.alpha = 0.9; p.aIn = 0.0; p.aOut = 0.8;
      p.soft = 0.2; p.stretch = 0.8; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 20;
      p.fire = 0; p.turb = 0;
      this.smokeSys.spawn(p);
    }
  }

  /* ---------------- debris ---------------- */
  debris(kind, x, y, z, n, power) {
    const r = this.rng;
    const count = Math.min(40, n || 8);
    const pw = power || 5;
    for (let i = 0; i < count; i++) {
      const a = r.range(0, TAU), b = r.range(-0.3, 1);
      const sp = pw * (0.3 + r.next() * 0.9);
      /* per-instance tint: the chunk pool is shared by every material kind */
      const idx = this.chunks.spawn(
        x + (r.next() - 0.5) * 0.2, y + (r.next() - 0.5) * 0.2, z + (r.next() - 0.5) * 0.2,
        Math.cos(a) * Math.sqrt(1 - b * b) * sp,
        b * sp + pw * 0.35,
        Math.sin(a) * Math.sqrt(1 - b * b) * sp,
        0.05 + r.next() * 0.14, 1
      );
      this.chunks.mesh.setColorAt(idx, this._c.setHex(this._chunkTint[kind] || 0x6b6459));
    }
    if (this.chunks.mesh.instanceColor) this.chunks.mesh.instanceColor.needsUpdate = true;
  }

  /* ---------------- acid ---------------- */
  acid(x, y, z, dx, dy, dz, amount) {
    const p = this._p;
    const r = this.rng;
    const a = amount === undefined ? 1 : amount;
    const n = Math.round(8 + a * 14);
    for (let i = 0; i < n; i++) {
      p.size = 0.04 + r.next() * 0.07; p.size1 = p.size * 0.7;
      p.x = x; p.y = y; p.z = z;
      p.vx = dx + (r.next() - 0.5) * 3;
      p.vy = dy + (r.next() - 0.5) * 3;
      p.vz = dz + (r.next() - 0.5) * 3;
      p.kind = KIND.ACID; p.life = 1.2 + r.next() * 1.2; p.drag = 0.4; p.gy = -9.81; p.gx = 0; p.gz = 0;
      p.color = [0.55, 0.95, 0.15]; p.color1 = [0.25, 0.5, 0.05];
      p.frame = FR.drop; p.alpha = 1; p.aIn = 0.02; p.aOut = 0.6;
      p.soft = 0.25; p.stretch = 0.8; p.rot = r.range(0, TAU); p.rotV = 0;
      p.fire = 0.5; p.turb = 0;
      this.glow.spawn(p);
    }
  }

  /* ---------------- smoke / dust / embers ---------------- */
  smoke(x, y, z, size, life, rise) {
    const p = this._p;
    const r = this.rng;
    const s = size || 1;
    const l = life || 2;
    const n = 6;
    for (let i = 0; i < n; i++) {
      p.size = s * (0.5 + r.next() * 0.6); p.size1 = p.size * (2.0 + r.next());
      p.x = x + (r.next() - 0.5) * s * 0.4;
      p.y = y + (r.next() - 0.5) * s * 0.4;
      p.z = z + (r.next() - 0.5) * s * 0.4;
      p.vx = (r.next() - 0.5) * 0.6;
      p.vy = (rise || 1) * (0.6 + r.next() * 0.8);
      p.vz = (r.next() - 0.5) * 0.6;
      p.kind = KIND.SMOKE; p.life = l * (0.7 + r.next() * 0.6); p.drag = 0.7; p.gy = 0.3; p.gx = 0; p.gz = 0;
      p.color = [0.16, 0.155, 0.15]; p.color1 = [0.05, 0.05, 0.05];
      p.frame = SMOKE_FRAMES[r.int(0, 3)]; p.alpha = 0.55; p.aIn = 0.1; p.aOut = 0.85;
      p.soft = 1.2; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 1.2;
      p.fire = 0; p.turb = 0.7;
      this.smokeSys.spawn(p);
    }
  }

  dust(x, y, z, size) {
    const p = this._p;
    const r = this.rng;
    const s = size || 0.5;
    for (let i = 0; i < 5; i++) {
      p.size = s * (0.5 + r.next() * 0.7); p.size1 = p.size * 2.2;
      p.x = x + (r.next() - 0.5) * s; p.y = y + (r.next() - 0.5) * s * 0.5; p.z = z + (r.next() - 0.5) * s;
      p.vx = (r.next() - 0.5) * 1.2; p.vy = r.next() * 0.7; p.vz = (r.next() - 0.5) * 1.2;
      p.kind = KIND.DUST; p.life = 0.7 + r.next() * 0.7; p.drag = 2.0; p.gy = -0.2; p.gx = 0; p.gz = 0;
      p.color = [0.36, 0.34, 0.31]; p.color1 = [0.14, 0.13, 0.12];
      p.frame = FR.dust; p.alpha = 0.45; p.aIn = 0.08; p.aOut = 0.9;
      p.soft = 0.8; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = (r.next() - 0.5) * 2;
      p.fire = 0; p.turb = 0.5;
      this.smokeSys.spawn(p);
    }
  }

  embers(x, y, z, n, power) {
    const p = this._p;
    const r = this.rng;
    const count = n || 10;
    for (let i = 0; i < count; i++) {
      const a = r.range(0, TAU);
      p.size = 0.02 + r.next() * 0.03; p.size1 = p.size * 0.5;
      p.x = x; p.y = y; p.z = z;
      p.vx = Math.cos(a) * (0.5 + r.next() * 2);
      p.vy = 1.0 + r.next() * (power || 3);
      p.vz = Math.sin(a) * (0.5 + r.next() * 2);
      p.kind = KIND.EMBER; p.life = 1.0 + r.next() * 2.0; p.drag = 0.5; p.gy = -1.0; p.gx = 0; p.gz = 0;
      p.color = [1.0, 0.6, 0.18]; p.color1 = [0.7, 0.06, 0.01];
      p.frame = FR.ember; p.alpha = 1; p.aIn = 0.05; p.aOut = 0.9;
      p.soft = 0.3; p.stretch = 0.5; p.rot = 0; p.rotV = 0; p.fire = 1.0; p.turb = 0.8;
      this.glow.spawn(p);
    }
  }

  /* weather hook: rain splash crown */
  splash(x, y, z, size) {
    const p = this._p;
    const r = this.rng;
    const s = size || 0.1;
    p.size = s; p.size1 = s * 2.2;
    p.x = x; p.y = y + 0.01; p.z = z;
    p.vx = 0; p.vy = 0; p.vz = 0;
    p.kind = KIND.GLOW; p.life = 0.22; p.drag = 0; p.gy = 0; p.gx = 0; p.gz = 0;
    p.color = [0.55, 0.62, 0.72]; p.color1 = [0.2, 0.24, 0.3];
    p.frame = FR.crown; p.alpha = 0.5; p.aIn = 0.0; p.aOut = 0.9;
    p.soft = 0.3; p.stretch = 0; p.rot = r.range(0, TAU); p.rotV = 0; p.fire = 0; p.turb = 0;
    this.glow.spawn(p);
  }

  /* ---------------- decals ---------------- */
  decal(kind, x, y, z, nx, ny, nz, size) {
    let frame = DF.blood1, alpha = 0.9, rough = 0.9, grow = 0, tint = null;
    switch (kind) {
      case 'bullet': frame = DF.bulletConcrete; alpha = 0.95; rough = 0.95; break;
      case 'blood': frame = BLOOD_DECALS[this.rng.int(0, 3)]; alpha = 0.92; rough = 0.25; grow = 0.6; break;
      case 'scorch': frame = DF.scorch; alpha = 0.95; rough = 1.0; grow = 0.4; break;
      case 'acid': frame = DF.acid; alpha = 0.85; rough = 0.3; grow = 0.5; break;
      case 'glass': frame = DF.glass; alpha = 0.7; rough = 0.1; break;
      default: frame = DF.blood1;
    }
    this.decals.add(kind, x, y, z, nx, ny, nz, size || 0.5, { frame, alpha, rough, grow, tint });
  }

  /* ---------------- landing callback ---------------- */
  _onLand(L) {
    const G = this.G;
    if (L.kind === KIND.BLOOD) {
      const s = clamp(L.size * 6, 0.08, 0.5);
      this.decals.add('blood', L.x, L.y, L.z, 0, 1, 0, s, {
        frame: BLOOD_DECALS[this.rng.int(0, 3)], alpha: 0.85, rough: 0.25, grow: 1.6
      });
    } else if (L.kind === KIND.ACID) {
      this.decals.add('acid', L.x, L.y, L.z, 0, 1, 0, clamp(L.size * 5, 0.1, 0.4), {
        frame: DF.acid, alpha: 0.8, rough: 0.3, grow: 0.8
      });
      // smoke(x, y, z, size, life, rise) — signature verified on this class
      this.smoke(L.x, L.y + 0.05, L.z, 0.3, 0.8, 0.6);
    } else if (L.kind === KIND.SPARK) {
      /* tiny hot spot */
      const p = this._p;
      p.size = 0.05; p.size1 = 0.01;
      p.x = L.x; p.y = L.y + 0.01; p.z = L.z;
      p.vx = 0; p.vy = 0; p.vz = 0;
      p.kind = KIND.GLOW; p.life = 0.12; p.drag = 0; p.gy = 0; p.gx = 0; p.gz = 0;
      p.color = [1.0, 0.6, 0.2]; p.color1 = [0.5, 0.1, 0.0];
      p.frame = FR.glow; p.alpha = 0.8; p.aIn = 0; p.aOut = 0.9;
      p.soft = 0.2; p.stretch = 0; p.rot = 0; p.rotV = 0; p.fire = 0.8; p.turb = 0;
      this.glow.spawn(p);
    }
  }

  /* ---------------- update ---------------- */
  update(dt) {
    const G = this.G;
    const hooks = { physics: G.physics, onLand: this._onLand };
    this.smokeSys.update(dt, hooks);
    this.glow.update(dt, hooks);
    this.decals.update(dt);
    this.shells.update(dt);
    this.shards.update(dt);
    this.chunks.update(dt);
    this._updateFires(dt);
    /* timers */
    let n = this.timers.length;
    for (let i = 0; i < n; i++) {
      const t = this.timers[i];
      t.t -= dt;
      if (t.t <= 0) {
        t.fn();
        this.timers[i] = this.timers[n - 1];
        this.timers.pop();
        n--; i--;
      }
    }
  }

  clear() {
    const clearParticles = (sys) => {
      if (!sys) return;
      if (typeof sys.clear === 'function') { try { sys.clear(); return; } catch (e) { /* fall through */ } }
      if (Array.isArray(sys.items)) {
        for (let i = 0; i < sys.items.length; i++) {
          const it = sys.items[i];
          if (it) it.alive = false;
        }
      }
      if (typeof sys.count === 'number') sys.count = 0;
      if (typeof sys.cursor === 'number') sys.cursor = 0;
      if (sys.mesh && sys.mesh.isInstancedMesh) {
        const m = new THREE.Matrix4().makeScale(0, 0, 0);
        for (let i = 0; i < sys.mesh.count; i++) sys.mesh.setMatrixAt(i, m);
        sys.mesh.instanceMatrix.needsUpdate = true;
      }
    };
    clearParticles(this.smokeSys);
    clearParticles(this.glow);

    if (this.decals) {
      const d = this.decals;
      for (let i = 0; i < d.cap; i++) {
        const it = d.items[i];
        if (it && it.alive) {
          it.alive = false;
          d._m.makeScale(0, 0, 0);
          d.mesh.setMatrixAt(i, d._m);
          d.aAlpha.array[i] = 0;
        }
      }
      d.count = 0;
      d.cursor = 0;
      d.mesh.instanceMatrix.needsUpdate = true;
      d.aAlpha.needsUpdate = true;
    }

    if (this.fires) {
      for (let i = 0; i < this.fires.length; i++) {
        const h = this.fires[i];
        if (h && typeof h.remove === 'function') { try { h.remove(); } catch (e) { /* noop */ } }
      }
      this.fires.length = 0;
    }

    const clearDebris = (sys) => {
      if (!sys) return;
      for (let i = 0; i < sys.cap; i++) {
        const it = sys.items[i];
        if (it && it.alive) {
          it.alive = false;
          sys.mesh.setMatrixAt(i, sys._zero);
        }
      }
      sys.count = 0;
      sys.cursor = 0;
      sys.mesh.instanceMatrix.needsUpdate = true;
    };
    clearDebris(this.shells);
    clearDebris(this.shards);
    clearDebris(this.chunks);

    if (this.timers) this.timers.length = 0;

    /* The timers that would have removed the one-shot lights are gone, so the
       lights themselves have to be released here or they stay registered at
       full intensity for the rest of the session. */
    if (this._fxLights) {
      for (let i = 0; i < this._fxLights.length; i++) {
        const h = this._fxLights[i];
        if (h && typeof h.remove === 'function') { try { h.remove(); } catch (e) { /* already gone */ } }
      }
      this._fxLights.length = 0;
    }
  }

  dispose() {
    this.clear();
    this.smokeSys.dispose();
    this.glow.dispose();
    this.decals.mesh.geometry.dispose();
    this.decals.material.dispose();
    this.shells.mesh.geometry.dispose(); this.shells.mesh.material.dispose();
    this.shards.mesh.geometry.dispose(); this.shards.mesh.material.dispose();
    this.chunks.mesh.geometry.dispose(); this.chunks.mesh.material.dispose();
    this.atlas.texture.dispose();
    this.decalAtlas.texture.dispose();
  }
}
