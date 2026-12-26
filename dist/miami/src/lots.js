import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// src/lots.js — shared city-lot utilities used by the three builder modules.
//
//   * Lots.reserve  : oriented-footprint reservation (road corridor / beach /
//                     other lots) with a 2D OBB SAT test.
//   * Lots.walk     : enumerate front-centre points along one side of the road.
//   * makePart      : lot-local geometry placement helper (local +Z = road).
//   * lotToWorld    : lot-local (lx,lz) -> world (x,z).
//   * signQuad / flushSigns : textured sign quads merged per texture.
// ---------------------------------------------------------------------------

const SIGN_STORAGE = new WeakMap();

function signStore(ctx) {
  let store = SIGN_STORAGE.get(ctx);
  if (!store) {
    store = new Map();
    SIGN_STORAGE.set(ctx, store);
  }
  return store;
}

// Local axes for a heading h. three's rotation.y = h maps local +Z to
// (sin h, cos h) and local +X to (cos h, -sin h). Local +Z is the facing
// normal (towards the road); local +X runs along the frontage.
function axesFor(h) {
  const sh = Math.sin(h);
  const ch = Math.cos(h);
  return { nx: sh, nz: ch, ax: ch, az: -sh };
}

function pushEdge(x0, z0, x1, z1, step, out) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.sqrt(dx * dx + dz * dz);
  const n = Math.max(1, Math.ceil(len / step));
  for (let j = 0; j < n; j++) {
    const t = j / n;
    out.push(x0 + dx * t, z0 + dz * t);
  }
}

// Push the perimeter of an oriented box, sampled every ~step metres.
function perimeterSamples(box, step, out) {
  out.length = 0;
  const { cx, cz, ax, az, nx, nz, hw, hd } = box;
  const axw = ax * hw, azw = az * hw;
  const nxh = nx * hd, nzh = nz * hd;
  const c0x = cx - axw - nxh, c0z = cz - azw - nzh;
  const c1x = cx + axw - nxh, c1z = cz + azw - nzh;
  const c2x = cx + axw + nxh, c2z = cz + azw + nzh;
  const c3x = cx - axw + nxh, c3z = cz - azw + nzh;
  pushEdge(c0x, c0z, c1x, c1z, step, out);
  pushEdge(c1x, c1z, c2x, c2z, step, out);
  pushEdge(c2x, c2z, c3x, c3z, step, out);
  pushEdge(c3x, c3z, c0x, c0z, step, out);
  return out;
}

function axisSeparates(a, b, ux, uz) {
  const ra = a.hw * Math.abs(a.ax * ux + a.az * uz) + a.hd * Math.abs(a.nx * ux + a.nz * uz);
  const rb = b.hw * Math.abs(b.ax * ux + b.az * uz) + b.hd * Math.abs(b.nx * ux + b.nz * uz);
  const dist = Math.abs((a.cx - b.cx) * ux + (a.cz - b.cz) * uz);
  return dist >= ra + rb;
}

function boxesOverlap(a, b) {
  if (axisSeparates(a, b, a.ax, a.az)) return false;
  if (axisSeparates(a, b, a.nx, a.nz)) return false;
  if (axisSeparates(a, b, b.ax, b.az)) return false;
  if (axisSeparates(a, b, b.nx, b.nz)) return false;
  return true;
}

export class Lots {
  constructor(ctx) {
    this.ctx = ctx;
    this.boxes = [];
    this._samples = [];
  }

  // x,z = FRONT-CENTRE of the lot, h = heading of the normal that faces the
  // road. The lot body extends backwards (away from the road) by `depth`.
  reserve(x, z, h, width, depth, opts = {}) {
    const minD = opts.minD !== undefined ? opts.minD : 16.8;
    const margin = opts.margin !== undefined ? opts.margin : 0;
    if (!(width > 0) || !(depth > 0)) return false;

    const track = this.ctx.track;
    const hw = width * 0.5 + margin;
    const hd = depth * 0.5 + margin;
    const { nx, nz, ax, az } = axesFor(h);
    const cx = x - nx * depth * 0.5;
    const cz = z - nz * depth * 0.5;
    const box = { cx, cz, nx, nz, ax, az, hw, hd };

    for (let i = 0; i < this.boxes.length; i++) {
      if (boxesOverlap(box, this.boxes[i])) return false;
    }

    const samples = this._samples;
    perimeterSamples(box, 4, samples);
    samples.push(cx, cz);
    for (let i = 0; i < samples.length; i += 2) {
      const px = samples[i];
      const pz = samples[i + 1];
      const pr = track.project(px, pz); // global: whole lap
      if (Math.abs(pr.d) < minD) return false;
      if (track.coast(px, pz) < 36) return false;
    }

    this.boxes.push(box);
    return true;
  }

  // Walk one side of the road from s0 to s1 (forward, wrapping). cb receives
  // {s, side, x, z, h, w} where (x,z) is the front-centre at lateral distance
  // d and h is the heading of the road-facing normal.
  walk(s0, s1, side, d, widthFn, gap, cb) {
    const track = this.ctx.track;
    const L = track.length;
    let span = (s1 - s0) % L;
    if (span < 0) span += L;
    if (span <= 1e-6) {
      if (s0 === s1) return;
      span = L;
    }
    const dd = side >= 0 ? Math.abs(d) : -Math.abs(d);
    const g = Math.max(0, gap);
    let s = track.wrap(s0);
    let travelled = 0;
    let guard = 0;
    while (travelled < span - 1e-6 && guard++ < 6000) {
      const info = track.at(s);
      const w = typeof widthFn === 'function' ? widthFn(s) : widthFn;
      if (w > 0.5) {
        const p = track.point(s, dd);
        // side +1 (right of road): road-facing normal = -right = (tz, -tx)
        // side -1 (left of road) : road-facing normal = +right = (-tz, tx)
        const nx = side >= 0 ? info.tz : -info.tz;
        const nz = side >= 0 ? -info.tx : info.tx;
        cb({ s, side, x: p.x, z: p.z, h: Math.atan2(nx, nz), w });
      }
      const adv = (w > 0.5 ? w : 0) + g;
      // arc length at lateral offset d is (1 + k*d) * ds
      const comp = 1 + info.k * dd;
      const step = adv / Math.min(3, Math.max(0.3, comp));
      s = track.wrap(s + step);
      travelled += step;
    }
  }
}

// Lot-local placement: local +Z = toward the road, local +X along the
// frontage, y up. Returns part(lx, ly, lz, geometry, matKey, opts).
export function makePart(batch, x, z, h) {
  const base = new THREE.Matrix4().makeRotationY(h);
  base.setPosition(x, 0, z);
  const local = new THREE.Matrix4();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  return function part(lx, ly, lz, geometry, matKey, opts = {}) {
    euler.set(opts.rx || 0, opts.ry || 0, opts.rz || 0, 'YXZ');
    quat.setFromEuler(euler);
    pos.set(lx, ly, lz);
    const s = opts.s !== undefined ? opts.s : 1;
    scl.set(
      opts.sx !== undefined ? opts.sx : s,
      opts.sy !== undefined ? opts.sy : s,
      opts.sz !== undefined ? opts.sz : s
    );
    local.compose(pos, quat, scl);
    local.premultiply(base);
    batch.add(matKey, geometry, {
      matrix: local,
      color: opts.color,
      cast: opts.cast,
      receive: opts.receive,
      layer: opts.layer,
    });
  };
}

// Lot-local (lx,lz) -> world (x,z). (x,z,h) is the front-centre / heading.
export function lotToWorld(x, z, h, lx, lz) {
  const sh = Math.sin(h);
  const ch = Math.cos(h);
  return { x: x + lx * ch + lz * sh, z: z - lx * sh + lz * ch };
}

// Queue a textured quad facing heading h at a WORLD position. The caller is
// responsible for the 2 cm offset off the wall. Merged per texture on flush.
export function signQuad(ctx, textureName, width, height, x, y, z, h, opts = {}) {
  const emissive = opts.emissive !== undefined ? opts.emissive : 0;
  const transparent = !!opts.transparent;
  const doubleSide = !!opts.doubleSide;
  const store = signStore(ctx);
  let entry = store.get(textureName);
  if (!entry) {
    entry = { geos: [], emissive: 0, transparent: false, doubleSide: false };
    store.set(textureName, entry);
  }
  const sh = Math.sin(h);
  const ch = Math.cos(h);
  const hw = width * 0.5;
  const hh = height * 0.5;
  // local +X -> (cos h, 0, -sin h); normal (local +Z) -> (sin h, 0, cos h)
  const ax = ch, az = -sh;
  const positions = new Float32Array(12);
  const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  for (let i = 0; i < 4; i++) {
    const cx = corners[i][0];
    const cy = corners[i][1];
    positions[i * 3 + 0] = x + ax * cx;
    positions[i * 3 + 1] = y + cy;
    positions[i * 3 + 2] = z + az * cx;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(
    new Float32Array([sh, 0, ch, sh, 0, ch, sh, 0, ch, sh, 0, ch]), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(
    new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  entry.geos.push(g);
  if (emissive > entry.emissive) entry.emissive = emissive;
  entry.transparent = entry.transparent || transparent;
  entry.doubleSide = entry.doubleSide || doubleSide;
}

// Called once at the end by buildings.js: one merged mesh per sign texture.
export function flushSigns(ctx) {
  const store = SIGN_STORAGE.get(ctx);
  if (!store) return;
  SIGN_STORAGE.delete(ctx);
  for (const [name, entry] of store) {
    if (!entry.geos.length) continue;
    const merged = mergeGeometries(entry.geos, false);
    for (let i = 0; i < entry.geos.length; i++) entry.geos[i].dispose();
    entry.geos.length = 0;
    if (!merged) continue;
    merged.computeBoundingSphere();
    const tex = ctx.tex.sign(name);
    if (tex && tex.colorSpace === THREE.NoColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      name: 'sign-' + name,
      map: tex,
      roughness: 0.5,
      metalness: 0.0,
      emissive: 0xffffff,
      emissiveIntensity: entry.emissive,
      emissiveMap: tex,
      transparent: entry.transparent,
      alphaTest: entry.transparent ? 0.05 : 0,
      side: entry.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    });
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'signs-' + name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    ctx.scene.add(mesh);
  }
}
