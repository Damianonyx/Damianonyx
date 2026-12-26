// Dense surface-nets mesher + Meshopt simplification + LXM1 writer.
// Node 22 ESM. No DOM, no three.js.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { clamp } from './sdf.mjs';
import { partEvalActive, partEvalActiveAttr, partPrune } from './sculpt.mjs';
import { radiusFor } from './skeleton.mjs';

// ---------------------------------------------------------------------------
// meshoptimizer loader: try the bare specifier, then $MESHOPT/index.js
let _meshopt = null;
export async function getMeshopt() {
  if (_meshopt) return _meshopt;
  let mod = null;
  try { mod = await import('meshoptimizer'); } catch (e) { mod = null; }
  if (!mod) {
    const p = process.env.MESHOPT;
    if (!p) throw new Error('meshoptimizer not found; set MESHOPT to the directory containing index.js');
    mod = await import(pathToFileURL(path.resolve(p, 'index.js')).href);
  }
  const Enc = mod.MeshoptEncoder, Simp = mod.MeshoptSimplifier;
  if (!Enc || !Simp) throw new Error('meshoptimizer must export MeshoptEncoder and MeshoptSimplifier');
  await Promise.all([Enc.ready, Simp.ready]);
  _meshopt = { Enc, Simp };
  return _meshopt;
}

function prepareSkeletonRadii(sculpt) {
  const sk = sculpt.skeleton;
  if (!sk || !sk.bones) return;
  for (let i = 0; i < sk.bones.length; i++) {
    const b = sk.bones[i];
    if (!Number.isFinite(b.radius)) b.radius = radiusFor(b.name, sculpt.boneRadius);
  }
}
function computeAllBounds(sculpt) {
  // AO must not depend on which part happened to be meshed first.
  for (let i = 0; i < sculpt.parts.length; i++) sculpt.parts[i].computeBounds();
}

// ---------------------------------------------------------------------------
// 14 fixed hemisphere directions (local +Y = surface normal), c >= 0.2
const AO_RAW = [
  [0, 1, 0],
  [0.57735, 0.57735, 0.57735], [-0.57735, 0.57735, 0.57735], [0.57735, 0.57735, -0.57735], [-0.57735, 0.57735, -0.57735],
  [0.70711, 0.5, 0.5], [-0.70711, 0.5, 0.5], [0.70711, 0.5, -0.5], [-0.70711, 0.5, -0.5],
  [0.8, 0.3, 0.52], [-0.8, 0.3, 0.52], [0.8, 0.3, -0.52], [-0.8, 0.3, -0.52],
  [0, 0.2, 0.98],
];
const AO_DIRS = AO_RAW.map((v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
});
const AO_STEPS = [0.015, 0.05, 0.12];
const AO_GAIN = 1.0; // flat open surface -> 1.0, fully occluded hemisphere -> ~0.5
const AO_FLOOR = 0.25; // never let baked AO crush a surface to black

const EDGE_A = [0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3];
const EDGE_B = [1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7];

const _cv = new Float64Array(8);
const _nearScratch = [];
const _diScratch = new Float64Array(64);
const _wScratch = new Float64Array(64);
const _orderScratch = new Int32Array(64);
const _vertScratch = {
  x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, ao: 1, curv: 0,
  mat: 21, r: 0.5, g: 0.5, b: 0.5, rough: 0.7, metal: 0, emit: 0, tag: '', bone: -1,
};

function nearbyParts(sculpt, x, y, z, r) {
  const out = _nearScratch; out.length = 0;
  for (let i = 0; i < sculpt.parts.length; i++) {
    const p = sculpt.parts[i];
    const bb = p.bounds;
    if (!bb) continue;
    if (x > bb[0] - r && x < bb[3] + r && y > bb[1] - r && y < bb[4] + r && z > bb[2] - r && z < bb[5] + r) out.push(p);
  }
  return out;
}

function computeAO(nearParts, x, y, z, nx, ny, nz, aoScale) {
  if (!nearParts.length) return 1;
  // tangent frame
  let tx, ty, tz;
  if (Math.abs(ny) < 0.9) { tx = 0; ty = 0; tz = 1; } else { tx = 1; ty = 0; tz = 0; }
  let cx = ny * tz - nz * ty, cy = nz * tx - nx * tz, cz = nx * ty - ny * tx;
  const cl = Math.hypot(cx, cy, cz) || 1; cx /= cl; cy /= cl; cz /= cl;
  const bx = ny * cz - nz * cy, by = nz * cx - nx * cz, bz = nx * cy - ny * cx;
  let sum = 0, wsum = 0;
  const s0 = AO_STEPS[0] * aoScale, s1 = AO_STEPS[1] * aoScale, s2 = AO_STEPS[2] * aoScale;
  for (let i = 0; i < AO_DIRS.length; i++) {
    const d = AO_DIRS[i];
    const c = d[1];
    if (c <= 0.05) continue;
    const dx = cx * d[0] + bx * d[2] + nx * c;
    const dy = cy * d[0] + by * d[2] + ny * c;
    const dz = cz * d[0] + bz * d[2] + nz * c;
    const expected = c; // step * c, divided through by step below
    for (let s = 0; s < 3; s++) {
      const st = s === 0 ? s0 : s === 1 ? s1 : s2;
      const px = x + dx * st, py = y + dy * st, pz = z + dz * st;
      let dd = Infinity;
      for (let p = 0; p < nearParts.length; p++) {
        const np = nearParts[p];
        const v = partEvalActive(np.part, np.active, px, py, pz);
        if (v < dd) dd = v;
      }
      let o = 1 - dd / (st * expected);
      if (o < 0) o = 0; else if (o > 1) o = 1;
      sum += o * c; wsum += c;
    }
  }
  if (wsum <= 0) return 1;
  const ao = 1 - AO_GAIN * (sum / wsum);
  return ao < AO_FLOOR ? AO_FLOOR : ao > 1 ? 1 : ao;
}

function computeCurv(nearParts, x, y, z, aoScale) {
  if (!nearParts.length) return 0;
  const e = 0.006 * aoScale;
  let sum = 0;
  for (let i = 0; i < 6; i++) {
    const ox = i === 0 ? e : i === 1 ? -e : 0;
    const oy = i === 2 ? e : i === 3 ? -e : 0;
    const oz = i === 4 ? e : i === 5 ? -e : 0;
    let dd = Infinity;
    for (let p = 0; p < nearParts.length; p++) {
      const np = nearParts[p];
      const v = partEvalActive(np.part, np.active, x + ox, y + oy, z + oz);
      if (v < dd) dd = v;
    }
    sum += dd;
  }
  const meanD = sum / 6;
  let curv = meanD / (e * 0.5);
  return curv < -1 ? -1 : curv > 1 ? 1 : curv;
}

function boneDist(b, x, y, z) {
  const ax = b.pos[0], ay = b.pos[1], az = b.pos[2];
  const dx = b.tail[0] - ax, dy = b.tail[1] - ay, dz = b.tail[2] - az;
  const l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 1e-12 ? ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const px = ax + dx * t - x, py = ay + dy * t - y, pz = az + dz * t - z;
  let radius = b.radius;
  if (!Number.isFinite(radius)) radius = b.radius = radiusFor(b.name);
  return Math.sqrt(px * px + py * py + pz * pz) - radius;
}
function sideOf(name) {
  if (name.endsWith('L')) return 1;
  if (name.endsWith('R')) return -1;
  return 0;
}
function limbOf(name) {
  if (name.startsWith('clav') || name.startsWith('upperArm') || name.startsWith('forearm') ||
      name.startsWith('hand') || name.startsWith('fingers')) return 'arm';
  if (name.startsWith('thigh') || name.startsWith('shin') || name.startsWith('foot') || name.startsWith('toe')) return 'leg';
  return 'body';
}
function boneBlendAllowed(bestName, name) {
  const lb = limbOf(bestName), ls = limbOf(name);
  if (lb !== 'body' && ls === lb) {
    const sb = sideOf(bestName), ss = sideOf(name);
    if (sb !== 0 && ss !== 0 && sb !== ss) return false;
  }
  if ((lb === 'arm' && ls === 'leg') || (lb === 'leg' && ls === 'arm')) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Garment skinning.
//
// A garment part carries NO rigid `bone` (see _human.mjs clothLayer): every
// vertex is auto-weighted, so a sleeve follows upperArm -> forearm and a
// trouser leg follows thigh -> shin.  A rigid bone name would freeze the whole
// garment to one bone and the legs would walk out of the cloth.
//
// Garment weights are distance based like the body, but with three hard rules
// that stop cloth bleeding onto the wrong limb:
//   * below the crotch a trouser vertex can only ever be weighted by the leg
//     on its own side, and hips only fades back in within 0.10 m of the joint;
//   * outside the shoulder joint a sleeve gets no spine/chest weight beyond
//     0.09 m along the upper arm;
//   * a skirt is a blend of both thighs plus hips, mixed by x (softness 0.06).
// weightSoft defaults to 0.030 for cloth so the blend is tight enough that a
// sleeve never drags the torso with it.
// ---------------------------------------------------------------------------
const CLOTH_SOFT = 0.030;
const CLOTH_HIPS_R = 0.10;   // hips fade-in radius around the hip joint
const CLOTH_ARM_R = 0.09;    // spine/chest reach along the upper arm
const CLOTH_SKIRT_SOFT = 0.06;
const CLOTH_CROTCH = 0.06;   // crotch sits this far below the hip joint
const CLOTH_MID_X = 0.02;    // |x| below this: side is decided by the nearer leg
const CLOTH_HIPS_DROP = 0.12;// hips carry no weight this far below the hip joint

function clothKind(part) {
  const k = part.clothKind;
  if (k) return k;
  const n = (part.name || '').toLowerCase();
  if (n.indexOf('skirt') >= 0 || n.indexOf('dress') >= 0) return 'skirt';
  if (n.indexOf('trouser') >= 0 || n.indexOf('jean') >= 0 || n.indexOf('pant') >= 0) return 'trousers';
  if (n.indexOf('jacket') >= 0 || n.indexOf('shirt') >= 0 || n.indexOf('sweater') >= 0 ||
      n.indexOf('cardigan') >= 0 || n.indexOf('coverall') >= 0 || n.indexOf('coat') >= 0 ||
      n.indexOf('sleeve') >= 0 || n.indexOf('cuff') >= 0 || n.indexOf('hem') >= 0 ||
      n.indexOf('ragged') >= 0 || n.indexOf('cloth') >= 0 || n.indexOf('base') >= 0) return 'garment';
  return null;
}
function boneByName(sk, name) {
  const bones = sk.bones;
  for (let i = 0; i < bones.length; i++) if (bones[i].name === name) return bones[i];
  return null;
}
// the leg chain of one side, named from the skeleton rather than assumed
function legBones(sk, side) {
  const out = [];
  for (const n of ['thigh', 'shin', 'foot', 'toe']) {
    const b = boneByName(sk, n + side);
    if (b) out.push(b.name);
  }
  return out;
}
function boneIndexByName(sk, name) {
  const bones = sk.bones;
  for (let i = 0; i < bones.length; i++) if (bones[i].name === name) return i;
  return -1;
}
// distance from p to the segment a->b, and the projection t along it
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 1e-12 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = a[0] + dx * t - p[0], qy = a[1] + dy * t - p[1], qz = a[2] + dz * t - p[2];
  return { d: Math.sqrt(qx * qx + qy * qy + qz * qz), t };
}

// Zero out weights that belong to the wrong limb for this garment vertex.
function clothMask(kind, sk, x, y, z, bones, w, n) {
  if (kind === 'trousers') {
    const hips = sk.hips;
    if (!hips) return;
    const crotchY = hips.pos[1] - CLOTH_CROTCH;
    if (y < crotchY) {
      // Below the crotch a trouser vertex belongs to ONE leg: its own side.
      // Sign of x decides; within CLOTH_MID_X of the centre line the nearer
      // leg wins, so a hem vertex that straddles the gap can never be pulled
      // across to the other leg (that is what stretched the hem spikes).
      let side = x >= 0 ? 1 : -1;
      if (Math.abs(x) < CLOTH_MID_X) {
        const thL = boneByName(sk, 'thighL'), thR = boneByName(sk, 'thighR');
        if (thL && thR) {
          const dL = boneDist(thL, x, y, z), dR = boneDist(thR, x, y, z);
          side = dL <= dR ? 1 : -1;
        }
      }
      const own = legBones(sk, side > 0 ? 'L' : 'R');
      // hips carry nothing at all once the vertex is CLOTH_HIPS_DROP below the
      // hip joint; above that they fade in over CLOTH_HIPS_R around the joint.
      const drop = hips.pos[1] - y;
      const hipFade = drop > CLOTH_HIPS_DROP ? 0
        : 1 - clamp(Math.hypot(x - hips.pos[0], y - hips.pos[1], z - hips.pos[2]) / CLOTH_HIPS_R, 0, 1);
      for (let i = 0; i < n; i++) {
        const nm = bones[i].name;
        if (nm === 'hips') { w[i] *= hipFade; continue; }
        if (limbOf(nm) === 'leg') {
          // hard rule: only the leg bones of this vertex's own side survive
          let ok = false;
          for (let q = 0; q < own.length; q++) if (own[q] === nm) { ok = true; break; }
          if (!ok) w[i] = 0;
        } else if (nm !== 'spine' && nm !== 'chest') {
          // spine/chest are allowed to fade near the crotch only
          w[i] *= hipFade;
        }
      }
    }
    return;
  }
  if (kind === 'skirt') {
    // handled by clothSkirt below
    return;
  }
  // garment (jacket / shirt / sleeves)
  const hips = sk.hips;
  if (!hips) return;
  // outside the shoulder joint: no spine/chest weight beyond 0.09 m along the upper arm
  for (const side of ['L', 'R']) {
    const ua = boneByName(sk, 'upperArm' + side);
    if (!ua) continue;
    const sd = segDist([x, y, z], ua.pos, ua.tail);
    const sideSign = side === 'L' ? 1 : -1;
    // only apply on this side of the body, outside the shoulder ball
    const outside = (x * sideSign) > (ua.pos[0] * sideSign) && sd.d > 0.02;
    if (!outside) continue;
    const along = sd.t; // 0 at shoulder, 1 at elbow
    const reach = CLOTH_ARM_R;
    const fade = 1 - clamp((along * Math.sqrt(Math.max(0, 0)) + sd.d) / reach, 0, 1);
    // fade spine/chest out with distance from the shoulder joint
    const jd = Math.hypot(x - ua.pos[0], y - ua.pos[1], z - ua.pos[2]);
    const f = 1 - clamp((jd - 0.02) / reach, 0, 1);
    for (let i = 0; i < n; i++) {
      const nm = bones[i].name;
      if (nm === 'spine' || nm === 'chest' || nm === 'hips' || nm === 'neck') w[i] *= f;
    }
  }
}

// Skirt / dress: both thighs plus hips, blended by x with softness 0.06.
function clothSkirt(sk, x, y, z, outIdx, outW) {
  const bones = sk.bones;
  const n = bones.length;
  const thL = boneByName(sk, 'thighL'), thR = boneByName(sk, 'thighR');
  const hips = sk.hips;
  const iL = boneIndexByName(sk, 'thighL'), iR = boneIndexByName(sk, 'thighR'), iH = boneIndexByName(sk, 'hips');
  outIdx[0] = 0; outIdx[1] = 0; outIdx[2] = 0; outIdx[3] = 0;
  outW[0] = 1; outW[1] = 0; outW[2] = 0; outW[3] = 0;
  if (!thL || !thR || !hips || iL < 0 || iR < 0 || iH < 0) return;
  const dL = boneDist(thL, x, y, z);
  const dR = boneDist(thR, x, y, z);
  const dH = boneDist(hips, x, y, z);
  // softness 0.06: exponential blend of the two thighs, hips by height
  const soft = CLOTH_SKIRT_SOFT;
  let wL = Math.exp(-dL / soft);
  let wR = Math.exp(-dR / soft);
  // hips only near the waistband
  const waistY = hips.pos[1] + 0.02;
  const hipAmt = clamp((y - (waistY - 0.10)) / 0.10, 0, 1);
  let wH = Math.exp(-dH / soft) * hipAmt;
  // blend thighs by x so the skirt follows both legs
  const sum = wL + wR + wH;
  if (sum <= 0) { outIdx[0] = iH; return; }
  wL /= sum; wR /= sum; wH /= sum;
  // pack into 4 influences (thighL, thighR, hips, + best other)
  outIdx[0] = iL; outW[0] = wL;
  outIdx[1] = iR; outW[1] = wR;
  outIdx[2] = iH; outW[2] = wH;
  outIdx[3] = 0; outW[3] = 0;
}

function computeSkin(sculpt, part, x, y, z, rigidBone, outIdx, outW) {
  outIdx[0] = 0; outIdx[1] = 0; outIdx[2] = 0; outIdx[3] = 0;
  outW[0] = 1; outW[1] = 0; outW[2] = 0; outW[3] = 0;
  const sk = sculpt.skeleton;
  if (!sk) return;
  if (rigidBone >= 0) { outIdx[0] = rigidBone; return; }
  const bones = sk.bones;
  const n = bones.length;
  if (n === 0) return;

  const kind = clothKind(part);
  if (kind === 'skirt') { clothSkirt(sk, x, y, z, outIdx, outW); return; }
  // A ragged flap / hem / patch is a single rigid primitive, so it is normally
  // pinned to one bone. Below the crotch that bone must be the SHIN of the
  // vertex's own side -- a flap pinned to the hips or to the wrong leg is what
  // tore the trouser hems into long spikes between the two legs.
  if (rigidBone >= 0 && y < sk.hips.pos[1] - CLOTH_CROTCH) {
    const rb = bones[rigidBone];
    if (rb && limbOf(rb.name) === 'leg') {
      let side = x >= 0 ? 1 : -1;
      if (Math.abs(x) < CLOTH_MID_X) {
        const thL = boneByName(sk, 'thighL'), thR = boneByName(sk, 'thighR');
        if (thL && thR) side = boneDist(thL, x, y, z) <= boneDist(thR, x, y, z) ? 1 : -1;
      }
      if (sideOf(rb.name) !== side) {
        const shin = boneIndexByName(sk, 'shin' + (side > 0 ? 'L' : 'R'));
        if (shin >= 0) { outIdx[0] = shin; return; }
      }
    }
  }

  const di = n <= _diScratch.length ? _diScratch : new Float64Array(n);
  const w = n <= _wScratch.length ? _wScratch : new Float64Array(n);
  const order = n <= _orderScratch.length ? _orderScratch : new Int32Array(n);
  let dmin = Infinity, best = -1;
  for (let i = 0; i < n; i++) {
    const d = boneDist(bones[i], x, y, z);
    di[i] = d;
    if (d < dmin) { dmin = d; best = i; }
  }
  if (best < 0) return;
  const ws = kind ? CLOTH_SOFT : part.weightSoft;
  for (let i = 0; i < n; i++) w[i] = Math.exp(-(di[i] - dmin) / ws);
  const bestName = bones[best].name;
  for (let i = 0; i < n; i++) {
    if (i !== best && !boneBlendAllowed(bestName, bones[i].name)) w[i] = 0;
  }
  if (kind) clothMask(kind, sk, x, y, z, bones, w, n);
  for (let i = 0; i < n; i++) order[i] = i;
  const k4 = n < 4 ? n : 4;
  for (let k = 0; k < k4; k++) {
    let bi = k;
    for (let i = k + 1; i < n; i++) if (w[order[i]] > w[order[bi]]) bi = i;
    const t = order[k]; order[k] = order[bi]; order[bi] = t;
  }
  let sum = 0;
  for (let k = 0; k < k4; k++) sum += w[order[k]];
  if (sum <= 0) { outIdx[0] = best; return; }
  for (let k = 0; k < k4; k++) { outIdx[k] = order[k]; outW[k] = w[order[k]] / sum; }
}

// ---------------------------------------------------------------------------
// meshoptimizer 1.3 wrappers — exact published signatures, no try/catch.
// A wrong call must throw loudly so the bake fails instead of silently
// emitting full-density LODs.
//
//   Simp.simplify(indices, positions, posStride, targetIndexCount, targetError, flags)
//   Simp.simplifyWithAttributes(indices, positions, posStride, attrs, attrStride,
//                               weights, vertexLock, targetIndexCount, targetError, flags)
//   Enc.reorderMesh(indices, triangles, optsize) -> [remap, unique]  (remap[old] = new)
//   Enc.encodeVertexBuffer(source, count, size) -> Uint8Array
//   Enc.encodeIndexBuffer(source, count, size)   -> Uint8Array
//
// flags is an ARRAY OF STRINGS, weights a plain Array, vertexLock null.
const SIMP_FLAGS = ['ErrorAbsolute', 'Prune'];
const ATTR_WEIGHTS = [0.4, 0.4, 0.4];

// Simplify `indices` over `positions` (Float32Array, stride 3 floats), optionally
// guided by per-vertex `attrs` (Float32Array, stride 3). Returns Uint32Array.
// Target index count is clamped to the input count and kept a multiple of 3.
// Retries with a looser error limit (1x, 3x, 10x) until within 1.15x of target.
function simplifyTo(Simp, indices, positions, targetTris, error, attrs) {
  const target = Math.min(Math.max(3, Math.floor(targetTris) * 3), indices.length);
  const errors = [error, error * 3, error * 10];
  let out = indices;
  for (let a = 0; a < errors.length; a++) {
    const res = attrs
      ? Simp.simplifyWithAttributes(indices, positions, 3, attrs, 3, ATTR_WEIGHTS, null, target, errors[a], SIMP_FLAGS)
      : Simp.simplify(indices, positions, 3, target, errors[a], SIMP_FLAGS);
    out = res[0];
    if (!(out instanceof Uint32Array)) throw new Error('meshopt simplify returned a non-Uint32Array');
    if (out.length <= target * 1.15) break;
  }
  return out;
}

// Reorder vertices for GPU vertex-cache locality. Enc.reorderMesh may rewrite the
// index array in place, so we snapshot it first and always apply remap[old]=new
// to the snapshot. Compacts the vertex buffers down to the `unique` used vertices.
function reorderVertices(Enc, indices, vcount, positions, normals) {
  const snapshot = indices.slice();
  const res = Enc.reorderMesh(indices, true, true);
  const remap = res[0];
  const unique = res[1];
  if (!(remap instanceof Uint32Array)) throw new Error('reorderMesh did not return a remap table');
  if (typeof unique !== 'number' || unique < 0) throw new Error('reorderMesh did not return a unique count');
  const rl = remap.length;
  const used = new Uint8Array(vcount);
  for (let i = 0; i < snapshot.length; i++) {
    const old = snapshot[i];
    if (old >= vcount) throw new Error('reorderMesh: index out of range');
    used[old] = 1;
  }
  const newIndices = new Uint32Array(snapshot.length);
  for (let i = 0; i < snapshot.length; i++) {
    const old = snapshot[i];
    if (old >= rl) throw new Error('reorderMesh remap is shorter than the index range');
    newIndices[i] = remap[old];
  }
  const newPos = new Float32Array(unique * 3);
  const newNrm = new Float32Array(unique * 3);
  for (let i = 0; i < vcount; i++) {
    if (!used[i]) continue;
    if (i >= rl) throw new Error('reorderMesh remap is missing a used vertex');
    const j = remap[i];
    if (j < 0 || j >= unique) throw new Error('reorderMesh remap out of range');
    newPos[j * 3] = positions[i * 3];
    newPos[j * 3 + 1] = positions[i * 3 + 1];
    newPos[j * 3 + 2] = positions[i * 3 + 2];
    newNrm[j * 3] = normals[i * 3];
    newNrm[j * 3 + 1] = normals[i * 3 + 1];
    newNrm[j * 3 + 2] = normals[i * 3 + 2];
  }
  return { indices: newIndices, position: newPos, normal: newNrm, count: unique };
}

function encVertex(Enc, src, count, stride) {
  return Enc.encodeVertexBuffer(src, count, stride);
}
function encIndex(Enc, src, count, size) {
  return Enc.encodeIndexBuffer(src, count, size);
}

// ---------------------------------------------------------------------------
export async function meshPart(sculpt, part) {
  prepareSkeletonRadii(sculpt);
  const bb = part.computeBounds();
  const res = part.res;
  const aoScale = sculpt.aoScale;
  const empty = {
    vertexCount: 0, position: new Float32Array(0), normal: new Float32Array(0),
    color: new Float32Array(0), ao: new Float32Array(0), mat: new Uint8Array(0),
    rough: new Float32Array(0), metal: new Float32Array(0), emit: new Float32Array(0),
    skinIndex: new Uint8Array(0), skinWeight: new Float32Array(0),
    lodIndices: [new Uint32Array(0), new Uint32Array(0), new Uint32Array(0)],
    bounds: bb, skinned: !!sculpt.skeleton,
  };

  // 1. bounds grown by 3 cells
  const grow = 3 * res;
  const minx = bb[0] - grow, miny = bb[1] - grow, minz = bb[2] - grow;
  const maxx = bb[3] + grow, maxy = bb[4] + grow, maxz = bb[5] + grow;
  const nx = Math.max(1, Math.ceil((maxx - minx) / res));
  const ny = Math.max(1, Math.ceil((maxy - miny) / res));
  const nz = Math.max(1, Math.ceil((maxz - minz) / res));
  const nbx = Math.ceil(nx / 8), nby = Math.ceil(ny / 8), nbz = Math.ceil(nz / 8);
  const h = 4 * res * Math.sqrt(3) * 1.25 + part.maxAmp;

  // 2. sparse sampling: 8x8x8 cell blocks, corners owned by exactly one block
  const blocks = new Map();
  for (let bz = 0; bz < nbz; bz++) {
    for (let by = 0; by < nby; by++) {
      for (let bx = 0; bx < nbx; bx++) {
        const cx = minx + (bx * 8 + 4) * res;
        const cy = miny + (by * 8 + 4) * res;
        const cz = minz + (bz * 8 + 4) * res;
        const pr = partPrune(part, cx, cy, cz, h);
        if (!pr) continue;
        const data = new Float32Array(512);
        const baseX = bx * 8, baseY = by * 8, baseZ = bz * 8;
        for (let k = 0; k < 8; k++) {
          const z = minz + (baseZ + k) * res;
          for (let j = 0; j < 8; j++) {
            const y = miny + (baseY + j) * res;
            for (let i = 0; i < 8; i++) {
              const x = minx + (baseX + i) * res;
              data[i + j * 8 + k * 64] = partEvalActive(part, pr.active, x, y, z);
            }
          }
        }
        blocks.set(bx + by * nbx + bz * nbx * nby, { data, active: pr.active });
      }
    }
  }
  if (blocks.size === 0) return empty;

  // 3. naive surface nets
  const verts = [];
  const nrmArr = [];
  const indArr = [];
  const cellVert = new Map();
  const cellKey = (i, j, k) => i + j * nx + k * nx * ny;
  const pushQuad = (a, b, c, d) => { indArr.push(a, b, c, a, c, d); };

  for (const [bkey, bentry] of blocks) {
    const bz = Math.floor(bkey / (nbx * nby));
    const rem = bkey - bz * nbx * nby;
    const by = Math.floor(rem / nbx);
    const bx = rem - by * nbx;
    const baseX = bx * 8, baseY = by * 8, baseZ = bz * 8;
    for (let k = 0; k < 8; k++) {
      const ck = baseZ + k;
      for (let j = 0; j < 8; j++) {
        const cj = baseY + j;
        for (let i = 0; i < 8; i++) {
          const ci = baseX + i;
          // gather the 8 corners (each from its owning block)
          let ok = true;
          gather:
          for (let dk = 0; dk < 2; dk++) {
            const gz = ck + dk, obz = gz >> 3, lz = gz & 7;
            for (let dj = 0; dj < 2; dj++) {
              const gy = cj + dj, oby = gy >> 3, ly = gy & 7;
              for (let di = 0; di < 2; di++) {
                const gx = ci + di, obx = gx >> 3, lx = gx & 7;
                const oblk = blocks.get(obx + oby * nbx + obz * nbx * nby);
                if (oblk === undefined) { ok = false; break gather; }
                _cv[di + dj * 2 + dk * 4] = oblk.data[lx + ly * 8 + lz * 64];
              }
            }
          }
          if (!ok) continue;
          let mn = Infinity, mx = -Infinity;
          for (let q = 0; q < 8; q++) { const v = _cv[q]; if (v < mn) mn = v; if (v > mx) mx = v; }
          if (!(mn < 0 && mx > 0)) continue;
          // mean of edge crossings
          let sx = 0, sy = 0, sz = 0, cnt = 0;
          for (let e = 0; e < 12; e++) {
            const a = EDGE_A[e], b = EDGE_B[e];
            const da = _cv[a], db = _cv[b];
            if ((da < 0) === (db < 0)) continue;
            const t = da / (da - db);
            const ax = ci + (a & 1), ay = cj + ((a >> 1) & 1), az = ck + ((a >> 2) & 1);
            const bx2 = ci + (b & 1), by2 = cj + ((b >> 1) & 1), bz2 = ck + ((b >> 2) & 1);
            sx += ax + t * (bx2 - ax); sy += ay + t * (by2 - ay); sz += az + t * (bz2 - az);
            cnt++;
          }
          if (cnt === 0) continue;
          let vx = minx + (sx / cnt) * res;
          let vy = miny + (sy / cnt) * res;
          let vz = minz + (sz / cnt) * res;
          // 3 Newton steps, limited to one cell
          for (let it = 0; it < 3; it++) {
            const d = partEvalActive(part, bentry.active, vx, vy, vz);
            if (!isFinite(d)) break;
            const e = res * 0.5;
            const gx = (partEvalActive(part, bentry.active, vx + e, vy, vz) - partEvalActive(part, bentry.active, vx - e, vy, vz)) / (2 * e);
            const gy = (partEvalActive(part, bentry.active, vx, vy + e, vz) - partEvalActive(part, bentry.active, vx, vy - e, vz)) / (2 * e);
            const gz = (partEvalActive(part, bentry.active, vx, vy, vz + e) - partEvalActive(part, bentry.active, vx, vy, vz - e)) / (2 * e);
            const g2 = gx * gx + gy * gy + gz * gz;
            if (g2 < 1e-12) break;
            let kk = d / g2;
            const gl = Math.sqrt(g2);
            const stepLen = Math.abs(kk) * gl;
            if (stepLen > res) kk *= res / stepLen;
            vx -= kk * gx; vy -= kk * gy; vz -= kk * gz;
          }
          // normal from gradient (eps = res*0.6)
          {
            const e = res * 0.6;
            const gx = (partEvalActive(part, bentry.active, vx + e, vy, vz) - partEvalActive(part, bentry.active, vx - e, vy, vz)) / (2 * e);
            const gy = (partEvalActive(part, bentry.active, vx, vy + e, vz) - partEvalActive(part, bentry.active, vx, vy - e, vz)) / (2 * e);
            const gz = (partEvalActive(part, bentry.active, vx, vy, vz + e) - partEvalActive(part, bentry.active, vx, vy, vz - e)) / (2 * e);
            const l = Math.hypot(gx, gy, gz);
            if (l > 1e-9) nrmArr.push(gx / l, gy / l, gz / l);
            else nrmArr.push(0, 1, 0);
          }
          const vi = verts.length / 3;
          verts.push(vx, vy, vz);
          cellVert.set(cellKey(ci, cj, ck), vi);
          // quads for the three positive edges of that cell
          {
            const d0 = _cv[0], d1 = _cv[1];
            if ((d0 < 0) !== (d1 < 0)) {
              const v0 = cellVert.get(cellKey(ci, cj - 1, ck - 1));
              const v1 = cellVert.get(cellKey(ci, cj, ck - 1));
              const v3 = cellVert.get(cellKey(ci, cj - 1, ck));
              if (v0 !== undefined && v1 !== undefined && v3 !== undefined) {
                if (d0 < 0) pushQuad(v0, v1, vi, v3); else pushQuad(v3, vi, v1, v0);
              }
            }
          }
          {
            const d0 = _cv[0], d1 = _cv[2];
            if ((d0 < 0) !== (d1 < 0)) {
              const v0 = cellVert.get(cellKey(ci - 1, cj, ck - 1));
              const v1 = cellVert.get(cellKey(ci - 1, cj, ck));
              const v3 = cellVert.get(cellKey(ci, cj, ck - 1));
              if (v0 !== undefined && v1 !== undefined && v3 !== undefined) {
                if (d0 < 0) pushQuad(v0, v1, vi, v3); else pushQuad(v3, vi, v1, v0);
              }
            }
          }
          {
            const d0 = _cv[0], d1 = _cv[4];
            if ((d0 < 0) !== (d1 < 0)) {
              const v0 = cellVert.get(cellKey(ci - 1, cj - 1, ck));
              const v1 = cellVert.get(cellKey(ci, cj - 1, ck));
              const v3 = cellVert.get(cellKey(ci - 1, cj, ck));
              if (v0 !== undefined && v1 !== undefined && v3 !== undefined) {
                if (d0 < 0) pushQuad(v0, v1, vi, v3); else pushQuad(v3, vi, v1, v0);
              }
            }
          }
        }
      }
    }
  }
  const n = verts.length / 3;
  if (n === 0) return empty;
  const pos = Float32Array.from(verts);
  const rawIndices = Uint32Array.from(indArr);

  // normals were computed during meshing using the block active lists
  const nrm = Float32Array.from(nrmArr);

  // 4. simplification to LOD0, then compaction
  const { Enc, Simp } = await getMeshopt();
  setEncoder(Enc);
  const targetTris = Math.max(4, Math.floor(part.tris));
  const lod0 = simplifyTo(Simp, rawIndices, pos, targetTris, part.simplifyError, nrm);

  const remap = new Int32Array(n).fill(-1);
  let cnt = 0;
  for (let i = 0; i < lod0.length; i++) {
    const v = lod0[i];
    if (remap[v] < 0) remap[v] = cnt++;
  }
  if (cnt === 0) return empty;
  let cpos = new Float32Array(cnt * 3);
  let cnrm = new Float32Array(cnt * 3);
  for (let i = 0; i < n; i++) {
    const j = remap[i];
    if (j >= 0) {
      cpos[j * 3] = pos[i * 3]; cpos[j * 3 + 1] = pos[i * 3 + 1]; cpos[j * 3 + 2] = pos[i * 3 + 2];
      cnrm[j * 3] = nrm[i * 3]; cnrm[j * 3 + 1] = nrm[i * 3 + 1]; cnrm[j * 3 + 2] = nrm[i * 3 + 2];
    }
  }
  let cindices = new Uint32Array(lod0.length);
  for (let i = 0; i < lod0.length; i++) cindices[i] = remap[lod0[i]];

  // vertex reorder for LOD0 (all LODs are derived afterwards, so they stay consistent)
  const reordered = reorderVertices(Enc, cindices, cnt, cpos, cnrm);
  cindices = reordered.indices;
  cpos = reordered.position;
  cnrm = reordered.normal;
  cnt = reordered.count;

  // LOD1 (28%) / LOD2 (7%), min 24 triangles per part
  const lod0Tris = cindices.length / 3;
  const t1 = Math.min(lod0Tris, Math.max(24, Math.floor(lod0Tris * 0.28)));
  const t2 = Math.min(lod0Tris, Math.max(24, Math.floor(lod0Tris * 0.07)));
  const lod1 = simplifyTo(Simp, cindices, cpos, t1, part.simplifyError * 2, cnrm);
  const lod2 = simplifyTo(Simp, cindices, cpos, t2, part.simplifyError * 4, cnrm);

  // 5. per-vertex attributes, AO, curvature, paint, skin
  const color = new Float32Array(cnt * 3);
  const ao = new Float32Array(cnt);
  const mat = new Uint8Array(cnt);
  const rough = new Float32Array(cnt);
  const metal = new Float32Array(cnt);
  const emit = new Float32Array(cnt);
  const skinned = !!sculpt.skeleton;
  const skinIndex = new Uint8Array(cnt * 4);
  const skinWeight = new Float32Array(cnt * 4);
  const v = _vertScratch;
  const si = [0, 0, 0, 0], sw = [0, 0, 0, 0];

  // sort final vertices into 6 cm cells
  const cellSize = 0.06;
  const invCell = 1 / cellSize;
  const cellMap = new Map();
  for (let i = 0; i < cnt; i++) {
    const x = cpos[i * 3], y = cpos[i * 3 + 1], z = cpos[i * 3 + 2];
    const cx = Math.floor(x * invCell), cy = Math.floor(y * invCell), cz = Math.floor(z * invCell);
    const key = cx + ',' + cy + ',' + cz;
    let cell = cellMap.get(key);
    if (cell === undefined) {
      cell = { cx, cy, cz, indices: [] };
      cellMap.set(key, cell);
    }
    cell.indices.push(i);
  }

  const halfDiag = cellSize * Math.sqrt(3) / 2;
  const aoMax = 0.12 * aoScale + 0.05;
  const nearR = halfDiag + aoMax;
  const nearR2 = nearR * nearR;

  for (const cell of cellMap.values()) {
    const ccx = (cell.cx + 0.5) * cellSize;
    const ccy = (cell.cy + 0.5) * cellSize;
    const ccz = (cell.cz + 0.5) * cellSize;
    // build active lists for all nearby parts
    const nearParts = [];
    for (let pi = 0; pi < sculpt.parts.length; pi++) {
      const p = sculpt.parts[pi];
      const bb = p.bounds;
      if (!bb) continue;
      // aoFar guard: skip parts whose bounds are farther than AO distance from the cell
      const dx = Math.max(bb[0] - ccx, 0, ccx - bb[3]);
      const dy = Math.max(bb[1] - ccy, 0, ccy - bb[4]);
      const dz = Math.max(bb[2] - ccz, 0, ccz - bb[5]);
      if (dx * dx + dy * dy + dz * dz > nearR2) continue;
      const h = halfDiag * 1.25 + aoMax + p.maxAmp;
      const pr = partPrune(p, ccx, ccy, ccz, h);
      if (!pr) continue;
      nearParts.push({ part: p, active: pr.active });
    }
    // find active list for the part being meshed
    let myActive = null;
    for (let ni = 0; ni < nearParts.length; ni++) {
      if (nearParts[ni].part === part) { myActive = nearParts[ni].active; break; }
    }
    const indices = cell.indices;
    for (let ii = 0; ii < indices.length; ii++) {
      const i = indices[ii];
      const x = cpos[i * 3], y = cpos[i * 3 + 1], z = cpos[i * 3 + 2];
      v.x = x; v.y = y; v.z = z;
      v.nx = cnrm[i * 3]; v.ny = cnrm[i * 3 + 1]; v.nz = cnrm[i * 3 + 2];
      v.ao = 1; v.curv = 0;
      v.mat = 21; v.r = 0.5; v.g = 0.5; v.b = 0.5; v.rough = 0.7; v.metal = 0; v.emit = 0; v.tag = ''; v.bone = -1;
      if (myActive !== null) {
        partEvalActiveAttr(part, myActive, x, y, z, v);
      } else {
        part.distAt(x, y, z, v);
      }
      v.ao = computeAO(nearParts, x, y, z, v.nx, v.ny, v.nz, aoScale);
      v.curv = computeCurv(nearParts, x, y, z, aoScale);
      for (let p = 0; p < part.paints.length; p++) part.paints[p](v);
      // clamp
      let r = v.r; if (r < 0) r = 0; else if (r > 1) r = 1;
      let g = v.g; if (g < 0) g = 0; else if (g > 1) g = 1;
      let b = v.b; if (b < 0) b = 0; else if (b > 1) b = 1;
      let ro = v.rough; if (ro < 0) ro = 0; else if (ro > 1) ro = 1;
      let me = v.metal; if (me < 0) me = 0; else if (me > 1) me = 1;
      let em = v.emit; if (em < 0) em = 0; else if (em > 1) em = 1;
      let a = v.ao; if (a < 0) a = 0; else if (a > 1) a = 1;
      color[i * 3] = r; color[i * 3 + 1] = g; color[i * 3 + 2] = b;
      rough[i] = ro; metal[i] = me; emit[i] = em; ao[i] = a;
      mat[i] = v.mat & 255;
      if (skinned) {
        computeSkin(sculpt, part, x, y, z, v.bone, si, sw);
        skinIndex[i * 4] = si[0]; skinIndex[i * 4 + 1] = si[1]; skinIndex[i * 4 + 2] = si[2]; skinIndex[i * 4 + 3] = si[3];
        skinWeight[i * 4] = sw[0]; skinWeight[i * 4 + 1] = sw[1]; skinWeight[i * 4 + 2] = sw[2]; skinWeight[i * 4 + 3] = sw[3];
      }
    }
  }

  return {
    vertexCount: cnt, position: cpos, normal: cnrm, color, ao, mat, rough, metal, emit,
    skinIndex, skinWeight, skinned,
    lodIndices: [cindices, lod1, lod2],
    bounds: bb,
  };
}

export async function meshSculpt(sculpt) {
  prepareSkeletonRadii(sculpt);
  computeAllBounds(sculpt);
  const { Enc } = await getMeshopt();
  setEncoder(Enc);
  const parts = sculpt.parts;
  const results = [];
  for (let i = 0; i < parts.length; i++) results.push(await meshPart(sculpt, parts[i]));
  let total = 0;
  for (let i = 0; i < results.length; i++) total += results[i].vertexCount;
  const skinned = !!sculpt.skeleton;
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const color = new Float32Array(total * 3);
  const ao = new Float32Array(total);
  const mat = new Uint8Array(total);
  const rough = new Float32Array(total);
  const metal = new Float32Array(total);
  const emit = new Float32Array(total);
  const skinIndex = skinned ? new Uint8Array(total * 4) : new Uint8Array(0);
  const skinWeight = skinned ? new Float32Array(total * 4) : new Float32Array(0);
  const lodArrays = [[], [], []];
  let vbase = 0;
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const n = r.vertexCount;
    if (n === 0) continue;
    position.set(r.position, vbase * 3);
    normal.set(r.normal, vbase * 3);
    color.set(r.color, vbase * 3);
    ao.set(r.ao, vbase);
    mat.set(r.mat, vbase);
    rough.set(r.rough, vbase);
    metal.set(r.metal, vbase);
    emit.set(r.emit, vbase);
    if (skinned) { skinIndex.set(r.skinIndex, vbase * 4); skinWeight.set(r.skinWeight, vbase * 4); }
    for (let l = 0; l < 3; l++) {
      const src = r.lodIndices[l];
      const dst = new Uint32Array(src.length);
      for (let j = 0; j < src.length; j++) dst[j] = src[j] + vbase;
      lodArrays[l].push(dst);
    }
    for (let j = 0; j < n; j++) {
      const x = r.position[j * 3], y = r.position[j * 3 + 1], z = r.position[j * 3 + 2];
      if (x < mnx) mnx = x; if (x > mxx) mxx = x;
      if (y < mny) mny = y; if (y > mxy) mxy = y;
      if (z < mnz) mnz = z; if (z > mxz) mxz = z;
    }
    vbase += n;
  }
  if (!isFinite(mnx)) { mnx = mny = mnz = 0; mxx = mxy = mxz = 0; }
  const lodIndices = [0, 1, 2].map((l) => {
    let len = 0;
    for (const a of lodArrays[l]) len += a.length;
    const out = new Uint32Array(len);
    let o = 0;
    for (const a of lodArrays[l]) { out.set(a, o); o += a.length; }
    return out;
  });
  const mesh = {
    name: sculpt.name, skinned,
    bones: sculpt.skeleton ? sculpt.skeleton.bones : [],
    sockets: sculpt.sockets, extra: sculpt.extra,
    vertexCount: total,
    position, normal, color, ao, mat, rough, metal, emit, skinIndex, skinWeight,
    lodIndices,
    bbox: { min: [mnx, mny, mnz], max: [mxx, mxy, mxz] },
  };
  mesh._enc = Enc;
  return mesh;
}

// ---------------------------------------------------------------------------
// LXM1 binary writer
// Vertex color bytes are sRGB-encoded (the game shader applies wxToLinear);
// mesh.color itself is linear, straight from the parts / paint hooks.
function linearToSrgb(c) {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function writeModel(sculpt, mesh, file) {
  const n = mesh.vertexCount;
  const skinned = !!mesh.skinned;
  const stride = skinned ? 24 : 16;
  const vbytes = new Uint8Array(n * stride);
  const dv = new DataView(vbytes.buffer);
  const bmin = mesh.bbox.min, bmax = mesh.bbox.max;
  const sx = (bmax[0] - bmin[0]) || 1, sy = (bmax[1] - bmin[1]) || 1, sz = (bmax[2] - bmin[2]) || 1;
  const ix = 1 / sx, iy = 1 / sy, iz = 1 / sz;
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    let u = Math.round(clamp((mesh.position[i * 3] - bmin[0]) * ix, 0, 1) * 65535);
    dv.setUint16(o, u, true);
    u = Math.round(clamp((mesh.position[i * 3 + 1] - bmin[1]) * iy, 0, 1) * 65535);
    dv.setUint16(o + 2, u, true);
    u = Math.round(clamp((mesh.position[i * 3 + 2] - bmin[2]) * iz, 0, 1) * 65535);
    dv.setUint16(o + 4, u, true);
    vbytes[o + 6] = mesh.mat[i] & 255;
    vbytes[o + 7] = Math.round(clamp(mesh.emit[i], 0, 1) * 255);
    dv.setInt8(o + 8, Math.round(clamp(mesh.normal[i * 3], -1, 1) * 127));
    dv.setInt8(o + 9, Math.round(clamp(mesh.normal[i * 3 + 1], -1, 1) * 127));
    dv.setInt8(o + 10, Math.round(clamp(mesh.normal[i * 3 + 2], -1, 1) * 127));
    vbytes[o + 11] = Math.round(clamp(mesh.ao[i], 0, 1) * 255);
    vbytes[o + 12] = Math.round(clamp(linearToSrgb(mesh.color[i * 3]), 0, 1) * 255);
    vbytes[o + 13] = Math.round(clamp(linearToSrgb(mesh.color[i * 3 + 1]), 0, 1) * 255);
    vbytes[o + 14] = Math.round(clamp(linearToSrgb(mesh.color[i * 3 + 2]), 0, 1) * 255);
    vbytes[o + 15] = (Math.round(clamp(mesh.rough[i], 0, 1) * 31) << 3) | Math.round(clamp(mesh.metal[i], 0, 1) * 7);
    if (skinned) {
      vbytes[o + 16] = mesh.skinIndex[i * 4];
      vbytes[o + 17] = mesh.skinIndex[i * 4 + 1];
      vbytes[o + 18] = mesh.skinIndex[i * 4 + 2];
      vbytes[o + 19] = mesh.skinIndex[i * 4 + 3];
      let w0 = Math.round(clamp(mesh.skinWeight[i * 4], 0, 1) * 255);
      let w1 = Math.round(clamp(mesh.skinWeight[i * 4 + 1], 0, 1) * 255);
      let w2 = Math.round(clamp(mesh.skinWeight[i * 4 + 2], 0, 1) * 255);
      let w3 = Math.round(clamp(mesh.skinWeight[i * 4 + 3], 0, 1) * 255);
      const sum = w0 + w1 + w2 + w3;
      if (sum !== 255) {
        const arr = [w0, w1, w2, w3];
        let bi = 0;
        for (let k = 1; k < 4; k++) if (arr[k] > arr[bi]) bi = k;
        arr[bi] += 255 - sum;
        w0 = arr[0]; w1 = arr[1]; w2 = arr[2]; w3 = arr[3];
      }
      vbytes[o + 20] = w0; vbytes[o + 21] = w1; vbytes[o + 22] = w2; vbytes[o + 23] = w3;
    }
  }

  const Enc = mesh._enc || getEncoder() || null;
  const vbuf = encVertex(Enc, vbytes, n, stride);
  const ibufs = [];
  for (let l = 0; l < 3; l++) ibufs.push(encIndex(Enc, mesh.lodIndices[l], mesh.lodIndices[l].length, 4));

  // binary layout
  let off = 0;
  const vOff = off; off += vbuf.length;
  const lodInfo = [];
  for (let l = 0; l < 3; l++) {
    off = (off + 3) & ~3;
    lodInfo.push({ off, len: ibufs[l].length, indexCount: mesh.lodIndices[l].length });
    off += ibufs[l].length;
  }
  const binLen = off;

  const bones = (mesh.bones || []).map((b) => ({ name: b.name, parent: b.parent, pos: b.pos, tail: b.tail }));
  const json = {
    name: mesh.name, skinned, bones, sockets: mesh.sockets || {},
    bbox: { min: bmin, max: bmax }, stride, vertexCount: n,
    vertices: { off: vOff, len: vbuf.length },
    lods: lodInfo, extra: mesh.extra || {},
  };
  let js = JSON.stringify(json);
  while ((8 + js.length) % 4 !== 0) js += ' ';
  const J = js.length;
  const headerLen = 8 + J;
  const buf = Buffer.alloc(headerLen + binLen);
  buf.write('LXM1', 0, 'ascii');
  buf.writeUInt32LE(J, 4);
  buf.write(js, 8, 'ascii');
  buf.set(vbuf, headerLen + vOff);
  for (let l = 0; l < 3; l++) buf.set(ibufs[l], headerLen + lodInfo[l].off);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, buf);
  return buf.length;
}

// encode with the encoder instance attached by bake.mjs (so writeModel stays sync)
export function setEncoder(Enc) { _encoder = Enc; }
let _encoder = null;
export function getEncoder() { return _encoder; }
