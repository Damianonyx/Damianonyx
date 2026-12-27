import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, TAU } from '../core/math.js';

// ---------------------------------------------------------------------------
// scratch (module level, never allocated per frame)
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _one = new THREE.Vector3(1, 1, 1);

const LOD_DIST = [18, 40, 90, 200, 400];

// Static humanoid hit capsule template.  a/b are bone names; the capsule runs
// from the head of bone a to the head of bone b (or a sphere when b === null).
const HUMANOID_CAPSULES = [
  { part: 'head', a: 'head', b: null, r: 0.125, sphere: true, up: 0.10 },
  { part: 'torso', a: 'hips', b: 'neck', r: 0.19, bone: 'spine' },
  { part: 'arm', a: 'upperArmL', b: 'forearmL', r: 0.06, bone: 'upperArmL' },
  { part: 'arm', a: 'forearmL', b: 'handL', r: 0.05, bone: 'forearmL' },
  { part: 'arm', a: 'upperArmR', b: 'forearmR', r: 0.06, bone: 'upperArmR' },
  { part: 'arm', a: 'forearmR', b: 'handR', r: 0.05, bone: 'forearmR' },
  { part: 'leg', a: 'thighL', b: 'shinL', r: 0.09, bone: 'thighL' },
  { part: 'leg', a: 'shinL', b: 'footL', r: 0.065, bone: 'shinL' },
  { part: 'leg', a: 'thighR', b: 'shinR', r: 0.09, bone: 'thighR' },
  { part: 'leg', a: 'shinR', b: 'footR', r: 0.065, bone: 'shinR' },
];

const _matCache = new Map();

function makeCharMat(G, tint, bloodSeed) {
  const surf = G.gfx && G.gfx.surface;
  if (surf && typeof surf.character === 'function') {
    return surf.character({ skinned: true, tint: tint, bloodSeed: bloodSeed });
  }
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0 });
}

// Push a bind-space wound into the material's uWounds ring (8 entries).
function pushWound(mat, x, y, z, r) {
  if (!mat) return;
  const ud = mat.userData || (mat.userData = {});
  const idx = ud.woundCursor | 0;
  const u = mat.uniforms;
  if (u && u.uWounds) {
    const arr = u.uWounds.value;
    if (arr) {
      if (arr instanceof Float32Array) {
        const o = idx * 4;
        if (o + 3 < arr.length) { arr[o] = x; arr[o + 1] = y; arr[o + 2] = z; arr[o + 3] = r; }
      } else if (typeof arr.length === 'number') {
        const e = arr[idx];
        if (e) {
          if (typeof e.set === 'function') e.set(x, y, z, r);
          else { e[0] = x; e[1] = y; e[2] = z; e[3] = r; }
        }
      } else if (typeof arr.set === 'function') {
        arr.set(x, y, z, r);
      }
    }
    if (u.uWoundN) u.uWoundN.value = Math.min(8, (ud.woundCount | 0) + 1);
  }
  ud.woundCursor = (idx + 1) & 7;
  ud.woundCount = Math.min(8, (ud.woundCount | 0) + 1);
  if (!ud.wounds) ud.wounds = [];
  ud.wounds.push({ x: x, y: y, z: z, r: r });
  if (ud.wounds.length > 8) ud.wounds.shift();
}

function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const mx = ox - cx, my = oy - cy, mz = oz - cz;
  const b = mx * dx + my * dy + mz * dz;
  const c = mx * mx + my * my + mz * mz - r * r;
  if (c > 0 && b > 0) return null;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  let t = -b - sq;
  if (t < 0) t = -b + sq;
  if (t < 0) return null;
  return t;
}

const _cv1 = new THREE.Vector3(), _cv2 = new THREE.Vector3(), _cv3 = new THREE.Vector3();
function rayCapsule(ox, oy, oz, dx, dy, dz, a, b, r) {
  _cv1.subVectors(b, a);
  const len = _cv1.length();
  if (len < 1e-6) return raySphere(ox, oy, oz, dx, dy, dz, a.x, a.y, a.z, r);
  _cv1.multiplyScalar(1 / len);
  let best = raySphere(ox, oy, oz, dx, dy, dz, a.x, a.y, a.z, r);
  const t2 = raySphere(ox, oy, oz, dx, dy, dz, b.x, b.y, b.z, r);
  if (t2 !== null && (best === null || t2 < best)) best = t2;
  const wx = ox - a.x, wy = oy - a.y, wz = oz - a.z;
  const wd = wx * _cv1.x + wy * _cv1.y + wz * _cv1.z;
  const px = wx - _cv1.x * wd, py = wy - _cv1.y * wd, pz = wz - _cv1.z * wd;
  const dd = dx * _cv1.x + dy * _cv1.y + dz * _cv1.z;
  const qx = dx - _cv1.x * dd, qy = dy - _cv1.y * dd, qz = dz - _cv1.z * dd;
  const A = qx * qx + qy * qy + qz * qz;
  if (A > 1e-8) {
    const B = 2 * (px * qx + py * qy + pz * qz);
    const C = px * px + py * py + pz * pz - r * r;
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      let t = (-B - sq) / (2 * A);
      if (t < 0) t = (-B + sq) / (2 * A);
      if (t >= 0) {
        const hx = ox + dx * t - a.x, hy = oy + dy * t - a.y, hz = oz + dz * t - a.z;
        const proj = hx * _cv1.x + hy * _cv1.y + hz * _cv1.z;
        if (proj >= 0 && proj <= len) {
          if (best === null || t < best) best = t;
        }
      }
    }
  }
  return best;
}

function distPointSeg(px, py, pz, a, b, out) {
  out.subVectors(b, a);
  const l2 = out.lengthSq();
  if (l2 < 1e-12) {
    const dx = a.x - px, dy = a.y - py, dz = a.z - pz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  let t = ((px - a.x) * out.x + (py - a.y) * out.y + (pz - a.z) * out.z) / l2;
  t = clamp(t, 0, 1);
  const dx = a.x + out.x * t - px, dy = a.y + out.y * t - py, dz = a.z + out.z * t - pz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// ---------------------------------------------------------------------------
// Pose — a reusable snapshot of a rig's pose data.
// ---------------------------------------------------------------------------
export class Pose {
  constructor(rig) {
    this.rig = rig || null;
    this.q = Object.create(null);
    this.hipsPos = new THREE.Vector3();
    this.off = Object.create(null);
    this.boneScale = Object.create(null);
    this.version = -1;
    if (rig) {
      for (const name in rig.boneIndex) this.q[name] = new THREE.Quaternion();
      this.hipsPos.copy(rig.hipsPos);
    }
  }
  copy(rig) {
    const q = this.q;
    for (const name in q) q[name].copy(rig.q[name]);
    this.hipsPos.copy(rig.hipsPos);
    for (const name in this.off) delete this.off[name];
    for (const name in rig.off) {
      let v = this.off[name];
      if (!v) v = this.off[name] = new THREE.Vector3();
      v.copy(rig.off[name]);
    }
    for (const name in this.boneScale) delete this.boneScale[name];
    for (const name in rig.boneScale) this.boneScale[name] = rig.boneScale[name];
    this.version = rig.version;
    return this;
  }
  apply(rig) {
    for (const name in this.q) rig.q[name].copy(this.q[name]);
    rig.hipsPos.copy(this.hipsPos);
    for (const name in rig.off) delete rig.off[name];
    for (const name in this.off) {
      let v = rig.off[name];
      if (!v) v = rig.off[name] = new THREE.Vector3();
      v.copy(this.off[name]);
    }
    for (const name in rig.boneScale) delete rig.boneScale[name];
    for (const name in this.boneScale) rig.boneScale[name] = this.boneScale[name];
    return this;
  }
}

// ---------------------------------------------------------------------------
// Rig
// ---------------------------------------------------------------------------
export class Rig {
  constructor(G, modelName, opts) {
    opts = opts || {};
    this.G = G;
    this.modelName = modelName;
    this.model = G.models.get(modelName);
    if (!this.model) throw new Error('Rig: missing model "' + modelName + '"');
    const model = this.model;
    this.tint = opts.tint === undefined ? null : opts.tint;
    this.bloodSeed = opts.bloodSeed === undefined ? 0 : opts.bloodSeed;
    this.scale = opts.scale === undefined ? 1 : opts.scale;
    this.shared = !!opts.shared;
    this.lodBias = opts.lodBias === undefined ? 1 : opts.lodBias;
    this.hitScale = opts.hitScale === undefined ? 1 : opts.hitScale;

    const bones = model.bones || [];
    const n = bones.length;
    this.boneCount = n;
    this.names = new Array(n);
    this.parents = new Int16Array(n);
    this.bindPos = new Array(n);
    this.bindLocal = new Array(n);
    this.bindTailLocal = new Array(n);
    this.boneIndex = Object.create(null);
    this.bones = Object.create(null);
    this.boneList = new Array(n);

    this.root = new THREE.Object3D();
    this.root.name = 'rig_' + modelName;

    // ---- bones (bind rotations are identity) ----
    for (let i = 0; i < n; i++) {
      const b = bones[i];
      this.names[i] = b.name;
      this.parents[i] = b.parent;
      this.boneIndex[b.name] = i;
      const bone = new THREE.Bone();
      bone.name = b.name;
      this.bones[b.name] = bone;
      this.boneList[i] = bone;
      const bp = new THREE.Vector3(b.pos[0], b.pos[1], b.pos[2]);
      this.bindPos[i] = bp;
      if (b.parent >= 0 && bones[b.parent] && bones[b.parent].pos) {
        const pp = bones[b.parent].pos;
        this.bindLocal[i] = new THREE.Vector3(b.pos[0] - pp[0], b.pos[1] - pp[1], b.pos[2] - pp[2]);
      } else {
        this.bindLocal[i] = bp.clone();
      }
      if (b.tail && b.tail.length >= 3) {
        this.bindTailLocal[i] = new THREE.Vector3(b.tail[0] - b.pos[0], b.tail[1] - b.pos[1], b.tail[2] - b.pos[2]);
      } else {
        let child = -1;
        for (let j = 0; j < n; j++) { if (bones[j].parent === i) { child = j; break; } }
        if (child >= 0 && bones[child].pos) {
          const cp = bones[child].pos;
          this.bindTailLocal[i] = new THREE.Vector3(cp[0] - b.pos[0], cp[1] - b.pos[1], cp[2] - b.pos[2]);
        } else {
          this.bindTailLocal[i] = new THREE.Vector3(0, 0.1, 0);
        }
      }
      bone.position.copy(this.bindLocal[i]);
      bone.quaternion.identity();
      bone.scale.setScalar(1);
    }
    for (let i = 0; i < n; i++) {
      const p = this.parents[i];
      if (p >= 0) this.boneList[p].add(this.boneList[i]);
      else this.root.add(this.boneList[i]);
    }

    // ---- skeleton (bind inverses computed with root at identity) ----
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(this.boneList);

    // ---- material ----
    if (this.shared) {
      const key = (this.tint ? String(this.tint) : 'n') + '|' + this.bloodSeed;
      let m = _matCache.get(key);
      if (!m) { m = makeCharMat(G, this.tint, this.bloodSeed); _matCache.set(key, m); }
      this.material = m;
    } else {
      this.material = makeCharMat(G, this.tint, this.bloodSeed);
    }

    // ---- one SkinnedMesh per LOD, sharing the skeleton ----
    const bb = model.bbox;
    let height = 1.8;
    if (bb) {
      const mx = bb.max, mn = bb.min;
      const mxy = Array.isArray(mx) ? mx[1] : (mx && mx.y);
      const mny = Array.isArray(mn) ? mn[1] : (mn && mn.y);
      if (isFinite(mxy) && isFinite(mny)) height = Math.max(0.2, mxy - mny);
    }
    this.height = height;
    this.meshes = [];
    const lods = model.lods || [];
    const bindMat = _m1.identity();
    for (let i = 0; i < lods.length; i++) {
      if (!lods[i]) continue;
      const mesh = new THREE.SkinnedMesh(lods[i], this.material);
      mesh.name = modelName + '_lod' + i;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.bindMode = THREE.AttachedBindMode;
      mesh.bind(this.skeleton, bindMat);
      mesh.frustumCulled = true;
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, height * 0.5, 0), 1.6 * height);
      mesh.computeBoundingSphere = function () { };
      mesh.visible = (this.meshes.length === 0);
      this.root.add(mesh);
      this.meshes.push(mesh);
    }
    if (this.meshes.length === 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
      const mesh = new THREE.SkinnedMesh(g, this.material);
      mesh.name = modelName + '_lod0';
      mesh.bindMode = THREE.AttachedBindMode;
      mesh.bind(this.skeleton, bindMat);
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.meshes.push(mesh);
    }
    this.root.scale.setScalar(this.scale);

    // ---- pose data ----
    this.q = Object.create(null);
    for (const name in this.boneIndex) this.q[name] = new THREE.Quaternion();
    this.hipsPos = this.bindPos[0].clone();
    this.off = Object.create(null);
    this.boneScale = Object.create(null);
    this._ikStretch = Object.create(null);
    this.version = 0;
    this.lod = 0;

    this._boneWorld = new Array(n);
    this._boneWorldPrev = new Array(n);
    for (let i = 0; i < n; i++) {
      this._boneWorld[i] = new THREE.Vector3();
      this._boneWorldPrev[i] = new THREE.Vector3();
    }
    this._rootInv = new THREE.Matrix4();
    this._posePool = [];
    this._scratchPose = new Pose(this);

    // ---- hit capsules ----
    this.capsules = HUMANOID_CAPSULES.filter((c) =>
      this.boneIndex[c.a] !== undefined && (c.b === null || this.boneIndex[c.b] !== undefined));

    this.solve();
  }

  // -------------------------------------------------------------------------
  solve() {
    const bones = this.boneList, names = this.names, parents = this.parents, q = this.q;
    const off = this.off, bs = this.boneScale, ik = this._ikStretch;
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i], name = names[i], qq = q[name];
      const p = parents[i];
      if (p < 0) {
        b.quaternion.copy(qq);
        b.position.copy(this.hipsPos);
      } else {
        _q1.copy(q[names[p]]).invert();
        b.quaternion.copy(_q1).multiply(qq);
        b.position.copy(this.bindLocal[i]);
      }
      const o = off[name];
      if (o) b.position.add(o);
      const s = bs[name], k = ik[name];
      if (s === undefined) { if (k === undefined) b.scale.setScalar(1); else b.scale.setScalar(k); }
      else b.scale.setScalar(s * (k === undefined ? 1 : k));
    }
    this.root.updateMatrixWorld(true);
    const tmp = this._boneWorldPrev; this._boneWorldPrev = this._boneWorld; this._boneWorld = tmp;
    for (let i = 0; i < bones.length; i++) this._boneWorld[i].setFromMatrixPosition(bones[i].matrixWorld);
    this.version++;
    return this;
  }

  reset() {
    for (const name in this.q) this.q[name].identity();
    this.hipsPos.copy(this.bindPos[0]);
    for (const name in this.off) delete this.off[name];
    for (const name in this.boneScale) delete this.boneScale[name];
    for (const name in this._ikStretch) delete this._ikStretch[name];
    this.solve();
    return this;
  }

  bonePos(name, out) {
    const b = this.bones[name];
    if (!b) return out.set(0, 0, 0);
    return out.setFromMatrixPosition(b.matrixWorld);
  }

  prevBonePos(name, out) {
    const i = this.boneIndex[name];
    if (i === undefined) return out.set(0, 0, 0);
    return out.copy(this._boneWorldPrev[i]);
  }

  boneQuat(name, out) {
    const b = this.bones[name];
    if (!b) return out.identity();
    return b.getWorldQuaternion(out);
  }

  socket(name, out) {
    const s = this.model.sockets && this.model.sockets[name];
    if (!s || !s.pos) return out.set(0, 0, 0);
    const b = this.bones[s.bone];
    if (!b) return out.set(0, 0, 0);
    return out.fromArray(s.pos).applyMatrix4(b.matrixWorld);
  }

  _syncRoot() {
    const r = this.root;
    r.matrix.compose(r.position, r.quaternion, r.scale);
    if (r.parent) r.matrixWorld.multiplyMatrices(r.parent.matrixWorld, r.matrix);
    else r.matrixWorld.copy(r.matrix);
    this._rootInv.copy(r.matrixWorld).invert();
  }

  rootInverse(out) {
    this._syncRoot();
    return out.copy(this._rootInv);
  }

  toModel(vWorld, out) {
    this._syncRoot();
    return out.copy(vWorld).applyMatrix4(this._rootInv);
  }

  toWorld(vModel, out) {
    this._syncRoot();
    return out.copy(vModel).applyMatrix4(this.root.matrixWorld);
  }

  // Bind-space point currently occupying a world position, for a given bone.
  bindPoint(name, x, y, z, out) {
    if (typeof x !== 'number') { out = y || new THREE.Vector3(); z = x.z; y = x.y; x = x.x; }
    const b = this.bones[name];
    const bi = this.boneIndex[name];
    if (!b || bi === undefined) return out.set(x, y, z);
    this._syncRoot();
    _v1.set(x, y, z).applyMatrix4(this._rootInv);
    _m1.copy(b.matrixWorld).premultiply(this._rootInv).invert();
    _v1.applyMatrix4(_m1);
    return out.copy(_v1).add(this.bindPos[bi]);
  }

  wound(x, y, z, r) {
    let best = Infinity, bestName = null;
    for (let i = 0; i < this.boneCount; i++) {
      const b = this.boneList[i];
      _v1.setFromMatrixPosition(b.matrixWorld);
      _v2.copy(this.bindTailLocal[i]).applyMatrix4(b.matrixWorld);
      const d = distPointSeg(x, y, z, _v1, _v2, _v3);
      if (d < best) { best = d; bestName = this.names[i]; }
    }
    if (bestName) {
      this.bindPoint(bestName, x, y, z, _v4);
      pushWound(this.material, _v4.x, _v4.y, _v4.z, r);
    }
    return this;
  }

  // ---- pose snapshots / crossfades ----
  snapshot(pose) {
    if (!pose) pose = this._posePool.pop() || new Pose(this);
    pose.copy(this);
    return pose;
  }
  freePose(pose) {
    if (pose && this._posePool.length < 8) this._posePool.push(pose);
  }
  mix(poseA, poseB, t, mask) {
    const q = this.q;
    for (const name in q) {
      if (mask) {
        const on = mask[name] === true || (typeof mask.has === 'function' && mask.has(name));
        if (!on) continue;
      }
      q[name].copy(poseA.q[name]).slerp(poseB.q[name], t);
    }
    this.hipsPos.lerpVectors(poseA.hipsPos, poseB.hipsPos, t);
    return this;
  }
  blend(from, t) {
    this._scratchPose.copy(this);
    this.mix(from, this._scratchPose, t);
    return this;
  }

  // ---- misc ----
  setLod(distance) {
    const n = this.meshes.length;
    if (n <= 1) { this.lod = 0; if (n === 1) this.meshes[0].visible = true; return; }
    const d = distance * this.lodBias;
    let idx = 0;
    while (idx < n - 1 && d > LOD_DIST[idx]) idx++;
    if (idx !== this.lod) {
      this.lod = idx;
      for (let i = 0; i < n; i++) this.meshes[i].visible = (i === idx);
    }
  }

  length(boneName) {
    const i = this.boneIndex[boneName];
    if (i === undefined) return 0.1;
    return this.bindTailLocal[i].length();
  }

  scaleBone(name, s) { this.boneScale[name] = s; return this; }

  dispose() {
    if (this.root.parent) this.root.parent.remove(this.root);
    if (!this.shared && this.material) this.material.dispose();
    if (this.skeleton) this.skeleton.dispose();
    this.meshes.length = 0;
    this.boneList.length = 0;
  }

  // ---- hits ----
  raycast(ox, oy, oz, dx, dy, dz, max) {
    let dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dl > 0 && Math.abs(dl - 1) > 1e-6) { dx /= dl; dy /= dl; dz /= dl; }
    let bestT = max, bestPart = null, bestBone = null;
    const s = this.scale * this.hitScale;
    for (let i = 0; i < this.capsules.length; i++) {
      const c = this.capsules[i];
      if (c.sphere) {
        this.bonePos(c.a, _v1);
        _v2.set(0, 1, 0).transformDirection(this.bones[c.a].matrixWorld);
        _v1.addScaledVector(_v2, c.up * this.scale);
        const t = raySphere(ox, oy, oz, dx, dy, dz, _v1.x, _v1.y, _v1.z, c.r * s);
        if (t !== null && t < bestT) { bestT = t; bestPart = c.part; bestBone = c.a; }
      } else {
        this.bonePos(c.a, _v1);
        this.bonePos(c.b, _v2);
        const t = rayCapsule(ox, oy, oz, dx, dy, dz, _v1, _v2, c.r * s);
        if (t !== null && t < bestT) { bestT = t; bestPart = c.part; bestBone = c.bone; }
      }
    }
    if (bestPart === null) return null;
    return {
      t: bestT, part: bestPart, bone: bestBone,
      x: ox + dx * bestT, y: oy + dy * bestT, z: oz + dz * bestT,
    };
  }
}

Rig.hitCapsules = HUMANOID_CAPSULES;
