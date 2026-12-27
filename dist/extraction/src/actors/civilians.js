import * as THREE from '../../vendor/three.module.js';
import { Rig } from './rig.js';
import { ik2 } from './ik.js';
import { clamp, TAU } from '../core/math.js';

// ---------------------------------------------------------------------------
// module scratch — nothing in the per-frame path allocates
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _vX = new THREE.Vector3(), _vY = new THREE.Vector3(), _vZ = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _eul = new THREE.Euler();
const _m4 = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _carryPos = new THREE.Vector3(), _carryQuat = new THREE.Quaternion();

const _chainIdx = new Array(32);
const _saveNames = new Array(32);
const _ikVals = [];
for (let i = 0; i < 32; i++) _ikVals.push(new THREE.Quaternion());
const _ikHead = new THREE.Vector3(), _ikDelta = new THREE.Vector3();
const _ikTarget = new THREE.Vector3(), _ikTmp = new THREE.Vector3();
const _d0 = new THREE.Vector3(), _dirV = new THREE.Vector3();
const _dirQ = new THREE.Quaternion(), _twistQ = new THREE.Quaternion();

function clearPose(rig) {
  for (const name in rig.q) rig.q[name].identity();
  rig.hipsPos.copy(rig.bindPos[0]);
}

function setEuler(rig, name, x, y, z, order) {
  if (rig.q[name] === undefined) return;
  _eul.set(x, y, z, order || 'XYZ');
  rig.q[name].setFromEuler(_eul);
}

function setBasis(rig, name, xAx, yAx, zAx) {
  if (rig.q[name] === undefined) return;
  _m4.makeBasis(xAx, yAx, zAx);
  rig.q[name].setFromRotationMatrix(_m4);
}

// Absolute model-space direction for a bone (bind tail -> desired direction).
function setDir(rig, name, dx, dy, dz, twist) {
  const i = rig.boneIndex[name];
  if (i === undefined) return;
  const tl = rig.bindTailLocal[i];
  if (!tl || tl.lengthSq() < 1e-10) return;
  _d0.copy(tl).normalize();
  _dirV.set(dx, dy, dz);
  if (_dirV.lengthSq() < 1e-10) return;
  _dirV.normalize();
  _dirQ.setFromUnitVectors(_d0, _dirV);
  if (twist) { _twistQ.setFromAxisAngle(_d0, twist); _dirQ.multiply(_twistQ); }
  rig.q[name].copy(_dirQ);
}

// Current model-space head position of a bone from hipsPos + q chain.
function modelHead(rig, name, out) {
  const i = rig.boneIndex[name];
  if (i === undefined) return out.set(0, 0, 0);
  let n = 0;
  for (let j = i; j >= 0; j = rig.parents[j]) { _chainIdx[n++] = j; if (n >= 32) break; }
  out.copy(rig.hipsPos);
  for (let k = n - 2; k >= 0; k--) {
    const idx = _chainIdx[k], pidx = _chainIdx[k + 1];
    out.add(_ikTmp.copy(rig.bindLocal[idx]).applyQuaternion(rig.q[rig.names[pidx]]));
  }
  return out;
}

// Two-bone IK that is robust to whether ik2 interprets its target against the
// bind joint or the currently posed joint: we solve in bind space (ancestors
// reset, hips at bind) and pre-compensate the target by the joint displacement.
function ikSolve(rig, upper, lower, end, desired, pole) {
  const ui = rig.boneIndex[upper];
  if (ui === undefined) return;
  modelHead(rig, upper, _ikHead);
  _ikDelta.copy(_ikHead).sub(rig.bindPos[ui]);
  let n = 0;
  for (let j = rig.parents[ui]; j >= 0; j = rig.parents[j]) {
    const nm = rig.names[j];
    _saveNames[n] = nm;
    _ikVals[n].copy(rig.q[nm]);
    n++;
    if (n >= 32) break;
  }
  const hx = rig.hipsPos.x, hy = rig.hipsPos.y, hz = rig.hipsPos.z;
  for (let k = 0; k < n; k++) rig.q[_saveNames[k]].identity();
  rig.hipsPos.copy(rig.bindPos[0]);
  if (rig.q[upper]) rig.q[upper].identity();
  if (rig.q[lower]) rig.q[lower].identity();
  _ikTarget.copy(desired).sub(_ikDelta);
  ik2(rig, upper, lower, end, _ikTarget, pole);
  for (let k = 0; k < n; k++) rig.q[_saveNames[k]].copy(_ikVals[k]);
  rig.hipsPos.set(hx, hy, hz);
}

// ---------------------------------------------------------------------------
// Civilians
// ---------------------------------------------------------------------------
export class Civilians {
  constructor(G) {
    this.G = G;
    this.list = [];
    this.defs = (G.level && G.level.civilians) || [];
    this.interactables = [];
    this.savedCount = 0;
    this.deadCount = 0;
    const tints = [0xb08a72, 0x8a7a66, 0x9a7f6a];
    for (let i = 0; i < this.defs.length; i++) {
      const d = this.defs[i];
      const model = d.sex === 'f' ? 'civ_f' : 'civ_m';
      const tint = tints[i % tints.length];
      const rig = new Rig(G, model, { tint: tint, bloodSeed: i * 17 + 3 });
      rig.root.name = 'civ_' + i;
      G.scene.add(rig.root);
      const c = {
        name: d.name, sex: d.sex, model: model, tint: tint,
        rig: rig,
        pos: new THREE.Vector3(d.x, G.level.groundY(d.x, d.z), d.z),
        yaw: d.yaw || 0,
        state: 'waiting',
        hp: 100, maxHp: 100,
        helpT: G.rng.range(4, 9),
        blendLambda: 10,
        firstPose: true,
        liftFromPos: new THREE.Vector3(),
        liftFromQuat: new THREE.Quaternion(),
        curQ: {}, desQ: {},
        curHips: rig.hipsPos.clone(),
        sway: new THREE.Vector3(), swayVel: new THREE.Vector3(), prevVel: new THREE.Vector3(),
        deadT: 0,
        savedSpot: i,
        interactable: { x: 0, y: 0, z: 0, r: 2.4, label: '', hold: 0, fn: null, enabled: true, _civ: true },
        blanket: null,
      };
      for (const name in rig.q) { c.curQ[name] = new THREE.Quaternion(); c.desQ[name] = new THREE.Quaternion(); }
      c.interactable.fn = () => { if (c.state === 'carried') this.putDown(c); else this.pickUp(c); };
      c.blanket = this._makeBlanket(c);
      this.list.push(c);
    }
  }

  _makeBlanket(c) {
    const g = new THREE.BoxGeometry(0.78, 0.10, 0.95, 1, 1, 1);
    const m = new THREE.MeshStandardMaterial({ color: 0x6f6a52, roughness: 0.95, metalness: 0.0 });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(0, 0.72, 0.28);
    mesh.rotation.x = -0.15;
    mesh.visible = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    c.rig.root.add(mesh);
    return mesh;
  }

  // -------------------------------------------------------------------------
  update(dt) {
    const G = this.G;
    const time = G.time;
    this.interactables.length = 0;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      this.updateState(c, dt, time);
      this.buildPose(c, time);
      this.blendPose(c, dt);
      this.applyRoot(c);
      c.rig.solve();
      this.updateInteractable(c);
    }
    this._syncProps();
  }

  updateState(c, dt, time) {
    const G = this.G;
    if (c.state === 'carried') {
      if (!G.player || G.player.carrying !== c) {
        this.putDown(c, true);
      } else {
        this.updateSway(c, dt);
      }
    }
    if (c.state === 'waiting') {
      c.helpT -= dt;
      if (c.helpT <= 0) {
        c.helpT = G.rng.range(7, 10);
        const p = G.player;
        if (p) {
          const dx = c.pos.x - p.pos.x, dz = c.pos.z - p.pos.z;
          if (dx * dx + dz * dz < 900) {
            const n = G.rng.int(1, 2);
            G.audio.play('civ_help' + n, { x: c.pos.x, y: c.pos.y + 1.2, z: c.pos.z, vol: 0.7, rate: G.rng.range(0.95, 1.05) });
          }
        }
      }
    }
    if (c.state === 'dead') c.deadT += dt;
  }

  updateSway(c, dt) {
    const p = this.G.player;
    if (!p || !p.vel) return;
    const inv = 1 / Math.max(dt, 1e-4);
    const ax = (p.vel.x - c.prevVel.x) * inv;
    const az = (p.vel.z - c.prevVel.z) * inv;
    c.prevVel.copy(p.vel);
    _v1.set(ax, 0, az).applyAxisAngle(_up, -(p.yaw || 0));
    const driveX = -_v1.z * 0.03;
    const driveZ = _v1.x * 0.03;
    c.swayVel.x += (-c.sway.x * 60 - c.swayVel.x * 9 + driveX) * dt;
    c.swayVel.z += (-c.sway.z * 60 - c.swayVel.z * 9 + driveZ) * dt;
    c.sway.x = clamp(c.sway.x + c.swayVel.x * dt, -0.5, 0.5);
    c.sway.z = clamp(c.sway.z + c.swayVel.z * dt, -0.5, 0.5);
  }

  buildPose(c, time) {
    switch (c.state) {
      case 'carried': this.poseCarried(c, time); break;
      case 'dropped': this.poseDropped(c, time); break;
      case 'saved': this.poseSaved(c, time); break;
      case 'dead': this.poseDead(c, time); break;
      default: this.poseWaiting(c, time); break;
    }
  }

  blendPose(c, dt) {
    const rig = c.rig;
    let t = 1 - Math.exp(-c.blendLambda * dt);
    if (c.firstPose) { t = 1; c.firstPose = false; }
    for (const name in rig.q) {
      const des = c.desQ[name], cur = c.curQ[name];
      if (!des || !cur) continue;
      des.copy(rig.q[name]);
      cur.slerp(des, t);
      rig.q[name].copy(cur);
    }
    c.curHips.lerp(rig.hipsPos, t);
    rig.hipsPos.copy(c.curHips);
  }

  applyRoot(c) {
    const G = this.G;
    const root = c.rig.root;
    if (c.state === 'carried') {
      const p = G.player;
      if (p && typeof p.carryFrame === 'function') {
        p.carryFrame(_carryPos, _carryQuat, c.rig);
        // pickUp() captures the real standing/kneeling transform.  Both the
        // position and the yaw-only carry rotation ease onto the shoulder over
        // the same 1.4 s that player.carryT uses to attach the carry.
        const liftT = (typeof p.carryT === 'number' && isFinite(p.carryT)) ? p.carryT : 1.4;
        const u = clamp(liftT / 1.4, 0, 1);
        const e = u * u * (3 - 2 * u);
        root.position.lerpVectors(c.liftFromPos, _carryPos, e);
        root.quaternion.slerpQuaternions(c.liftFromQuat, _carryQuat, e);
      } else if (p) {
        const yaw = p.yaw || 0;
        const lx = Math.cos(yaw), lz = -Math.sin(yaw);
        root.position.set(p.pos.x + lx * 0.35, p.pos.y + 1.45, p.pos.z + lz * 0.35);
        root.quaternion.setFromAxisAngle(_up, yaw);
      }
      c.pos.copy(root.position);
    } else {
      root.position.copy(c.pos);
      root.rotation.set(0, c.yaw, 0);
    }
  }

  updateInteractable(c) {
    const it = c.interactable;
    if (c.state === 'waiting' || c.state === 'dropped') {
      it.enabled = true;
      it.label = 'Carry ' + c.name;
      it.x = c.pos.x; it.y = c.pos.y + 1.0; it.z = c.pos.z;
      it.r = 2.4;
      this.interactables.push(it);
    } else if (c.state === 'carried') {
      it.enabled = true;
      it.label = 'Put down';
      it.x = c.pos.x; it.y = c.pos.y + 0.5; it.z = c.pos.z;
      it.r = 2.6;
      this.interactables.push(it);
    }
  }

  _syncProps() {
    const props = this.G.props;
    if (!props || !Array.isArray(props.interactables)) return;
    const arr = props.interactables;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i] && arr[i]._civ) arr.splice(i, 1);
    }
    for (let i = 0; i < this.interactables.length; i++) arr.push(this.interactables[i]);
  }

  // -------------------------------------------------------------------------
  // poses (all model space, absolute bone rotations)
  // -------------------------------------------------------------------------
  lookAtPlayer(c, rig, pitchOff) {
    const G = this.G, p = G.player;
    if (!p) { setEuler(rig, 'head', 0, 0, 0); return; }
    const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z;
    const eyeY = p.eye ? p.eye(_v1).y : 1.6;
    const dy = eyeY - (c.pos.y + 1.35);
    const dist = Math.hypot(dx, dz);
    let yawTo = Math.atan2(dx, dz) - c.yaw;
    while (yawTo > Math.PI) yawTo -= TAU;
    while (yawTo < -Math.PI) yawTo += TAU;
    const pitch = Math.atan2(dy, Math.max(dist, 0.001)) + (pitchOff || 0);
    const cy = clamp(yawTo, -1.15, 1.15);
    const cp = clamp(pitch, -0.55, 0.55);
    _eul.set(-cp, cy, 0, 'YXZ');
    rig.q.head.setFromEuler(_eul);
    _eul.set(-cp * 0.4, cy * 0.4, 0, 'YXZ');
    rig.q.neck.setFromEuler(_eul);
  }

  poseWaiting(c, time) {
    const G = this.G, rig = c.rig;
    clearPose(rig);
    const breathe = Math.sin(time * 2.1 + c.savedSpot) * 0.5 + 0.5;
    const hipsY = 0.30;
    rig.hipsPos.set(0, hipsY, 0);
    setEuler(rig, 'spine', -0.16 - breathe * 0.03, 0, 0);
    setEuler(rig, 'chest', -0.10 - breathe * 0.04, 0, 0);
    setEuler(rig, 'neck', 0.08, 0, 0);
    this.lookAtPlayer(c, rig, 0.0);
    setEuler(rig, 'clavL', 0, 0, -0.08);
    setEuler(rig, 'clavR', 0, 0, 0.08);
    setDir(rig, 'thighL', 0.10, 0.30, 0.95);
    setDir(rig, 'shinL', 0.02, -0.80, 0.60);
    setDir(rig, 'footL', 0, -0.15, 0.99);
    setDir(rig, 'thighR', 0.04, -0.55, 0.83);
    setDir(rig, 'shinR', 0.02, -0.95, 0.31);
    setDir(rig, 'footR', 0, -0.15, 0.99);
    const p = G.player;
    let near = false;
    if (p) { const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z; near = dx * dx + dz * dz < 20.25; }
    _v1.set(0.06, hipsY + 0.18, 0.22);
    _v2.set(1, -0.2, 0.5);
    ikSolve(rig, 'upperArmL', 'forearmL', 'handL', _v1, _v2);
    if (near) {
      const w = Math.sin(time * 5.0) * 0.10;
      _v3.set(-0.42 + w, hipsY + 0.72 + Math.sin(time * 3.0) * 0.04, 0.18);
    } else {
      _v3.set(-0.30, hipsY + 0.18, 0.34);
    }
    _v2.set(-1, -0.2, 0.5);
    ikSolve(rig, 'upperArmR', 'forearmR', 'handR', _v3, _v2);
    rig.q.fingersL.copy(rig.q.handL);
    rig.q.fingersR.copy(rig.q.handR);
  }

  poseDropped(c, time) {
    const rig = c.rig;
    clearPose(rig);
    rig.hipsPos.set(0, 0.20, 0);
    setBasis(rig, 'hips', _vX.set(0, 1, 0), _vY.set(0, 0, -1), _vZ.set(-1, 0, 0));
    const base = rig.q.hips;
    rig.q.spine.copy(base);
    rig.q.chest.copy(base);
    rig.q.neck.copy(base);
    _eul.set(-0.25, 0.3, 0, 'XYZ');
    _q1.setFromEuler(_eul);
    rig.q.head.copy(base).multiply(_q1);
    rig.q.jaw.copy(base);
    rig.q.clavL.copy(base);
    rig.q.clavR.copy(base);
    setDir(rig, 'thighL', 0.08, 0.10, 0.99);
    setDir(rig, 'shinL', 0.05, -0.35, 0.94);
    setDir(rig, 'footL', 0, -0.2, 0.98);
    setDir(rig, 'thighR', -0.08, 0.05, 0.99);
    setDir(rig, 'shinR', -0.05, -0.45, 0.89);
    setDir(rig, 'footR', 0, -0.2, 0.98);
    setDir(rig, 'upperArmL', -0.7, 0.2, 0.6);
    setDir(rig, 'forearmL', -0.8, 0.1, 0.5);
    setDir(rig, 'upperArmR', -0.7, -0.2, 0.6);
    setDir(rig, 'forearmR', -0.8, -0.1, 0.5);
    rig.q.fingersL.copy(rig.q.handL);
    rig.q.fingersR.copy(rig.q.handR);
    rig.q.toeL.copy(rig.q.footL);
    rig.q.toeR.copy(rig.q.footR);
  }

  poseDead(c, time) {
    this.poseDropped(c, time);
    const rig = c.rig;
    // limp: let the head and arms fall a little further
    rig.q.head.multiply(_q1.setFromAxisAngle(_vX.set(1, 0, 0), 0.25));
  }

  poseSaved(c, time) {
    const G = this.G, rig = c.rig;
    clearPose(rig);
    const breathe = Math.sin(time * 1.6 + c.savedSpot) * 0.5 + 0.5;
    rig.hipsPos.set(0, 0.62, 0);
    setEuler(rig, 'spine', 0.06 + breathe * 0.02, 0, 0);
    setEuler(rig, 'chest', 0.05 + breathe * 0.03, 0, 0);
    setEuler(rig, 'neck', -0.05, 0, 0);
    this.lookAtPlayer(c, rig, 0.05);
    setEuler(rig, 'clavL', 0, 0, -0.05);
    setEuler(rig, 'clavR', 0, 0, 0.05);
    setDir(rig, 'thighL', 0.08, -0.15, 0.98);
    setDir(rig, 'shinL', 0.02, -0.95, 0.30);
    setDir(rig, 'footL', 0, -0.10, 0.99);
    setDir(rig, 'thighR', -0.08, -0.15, 0.98);
    setDir(rig, 'shinR', -0.02, -0.95, 0.30);
    setDir(rig, 'footR', 0, -0.10, 0.99);
    const p = G.player;
    let near = false;
    if (p) { const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z; near = dx * dx + dz * dz < 16; }
    _v1.set(0.10, 0.74, 0.30);
    _v2.set(1, -0.3, 0.4);
    ikSolve(rig, 'upperArmL', 'forearmL', 'handL', _v1, _v2);
    if (near) _v3.set(-0.30, 1.08, 0.30);
    else _v3.set(-0.10, 0.74, 0.30);
    _v2.set(-1, -0.2, 0.4);
    ikSolve(rig, 'upperArmR', 'forearmR', 'handR', _v3, _v2);
    rig.q.fingersL.copy(rig.q.handL);
    rig.q.fingersR.copy(rig.q.handR);
  }

  poseCarried(c, time) {
    const rig = c.rig;
    clearPose(rig);
    // fireman's carry: belly on the shoulder, body horizontal, head to the back
    setBasis(rig, 'hips', _vX.set(-1, 0, 0), _vY.set(0, 0, -1), _vZ.set(0, -1, 0));
    const base = rig.q.hips;
    const sx = c.sway.x, sz = c.sway.z;
    // A little idle motion remains even when the soldier is standing still;
    // the acceleration-driven sway is layered on top of it.
    const hx = sx + Math.sin(time * 2.2 + c.savedSpot) * 0.035;
    const hz = sz + Math.sin(time * 1.7 + c.savedSpot * 1.31) * 0.025;
    // Progressive neck/upper-back droop puts her head behind his back and
    // below the hips instead of leaving the skull pointing along the body.
    _eul.set(sx + 0.08, 0, sz, 'XYZ');
    _q1.setFromEuler(_eul);
    rig.q.spine.copy(base).multiply(_q1);
    _eul.set(sx * 0.8 + 0.18, 0, sz * 0.8, 'XYZ');
    _q1.setFromEuler(_eul);
    rig.q.chest.copy(base).multiply(_q1);
    _eul.set(sx * 0.6 + 0.48, 0, sz * 0.6, 'XYZ');
    _q1.setFromEuler(_eul);
    rig.q.neck.copy(base).multiply(_q1);
    _eul.set(0.72 + hx * 0.6, 0, hz * 0.6, 'XYZ');
    _q2.setFromEuler(_eul);
    rig.q.head.copy(base).multiply(_q2);
    rig.q.jaw.copy(base);
    rig.q.clavL.copy(base);
    rig.q.clavR.copy(base);
    // arms hang down (model -Y == world down for a yaw-only carry frame)
    setDir(rig, 'upperArmL', 0.30 + hx * 0.3, -0.94, 0.20 + hz * 0.3);
    setDir(rig, 'forearmL', 0.20 + hx * 0.3, -0.98, 0.10 + hz * 0.3);
    setDir(rig, 'upperArmR', -0.30 + hx * 0.3, -0.94, 0.20 + hz * 0.3);
    setDir(rig, 'forearmR', -0.20 + hx * 0.3, -0.98, 0.10 + hz * 0.3);
    rig.q.fingersL.copy(rig.q.handL);
    rig.q.fingersR.copy(rig.q.handR);
    // Knees remain in front of his chest while the lower legs hang down.
    setDir(rig, 'thighL', 0.10 + sx * 0.2, -0.55, 0.83);
    setDir(rig, 'shinL', 0.05, -0.92, 0.39);
    setDir(rig, 'footL', 0, -0.15, 0.99);
    setDir(rig, 'thighR', -0.10 + sx * 0.2, -0.55, 0.83);
    setDir(rig, 'shinR', -0.05, -0.92, 0.39);
    setDir(rig, 'footR', 0, -0.15, 0.99);
    rig.q.toeL.copy(rig.q.footL);
    rig.q.toeR.copy(rig.q.footR);
  }

  // -------------------------------------------------------------------------
  // actions
  // -------------------------------------------------------------------------
  nearest(x, z, r) {
    let best = null, bd = r * r;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      if (c.state === 'dead' || c.state === 'saved' || c.state === 'carried') continue;
      const dx = c.pos.x - x, dz = c.pos.z - z, d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  pickUp(c) {
    if (!c || c.state === 'carried' || c.state === 'dead' || c.state === 'saved') return false;
    const p = this.G.player;
    if (!p || p.carrying) return false;
    c.liftFromPos.copy(c.pos);
    c.liftFromQuat.setFromAxisAngle(_up, c.yaw || 0);
    c.state = 'carried';
    c.blendLambda = 14;
    c.firstPose = false;
    p.carrying = c;
    this.G.events.emit('civPickup', { c: c });
    this.G.audio.play('cloth', { x: c.pos.x, y: c.pos.y + 1, z: c.pos.z, vol: 0.6 });
    return true;
  }

  putDown(c, silent) {
    if (!c || c.state !== 'carried') return;
    const p = this.G.player;
    c.state = 'dropped';
    c.blendLambda = 8;
    if (p) {
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      const x = clamp(p.pos.x + fx * 1.3, -60, 60);
      const z = clamp(p.pos.z + fz * 1.3, -84, 82);
      c.pos.set(x, this.G.level.groundY(x, z), z);
      c.yaw = p.yaw + Math.PI;
      if (p.carrying === c) p.carrying = null;
    }
    if (!silent) {
      this.G.events.emit('civDrop', { c: c });
      this.G.audio.play('cloth', { x: c.pos.x, y: c.pos.y + 0.5, z: c.pos.z, vol: 0.6 });
    }
  }

  save(c, silent) {
    if (!c || c.state === 'saved' || c.state === 'dead') return false;
    const G = this.G;
    c.state = 'saved';
    c.blendLambda = 6;
    c.hp = Math.max(c.hp, 1);
    const spots = [[-18.6, -40.2], [-13.4, -40.2], [-16, -42.6]];
    const s = spots[c.savedSpot % spots.length];
    c.pos.set(s[0], G.level.groundY(s[0], s[1]), s[1]);
    c.yaw = Math.atan2(-16 - s[0], -40 - s[1]);
    if (G.player && G.player.carrying === c) G.player.carrying = null;
    if (c.blanket) c.blanket.visible = true;
    this.savedCount++;
    if (!silent) {
      G.events.emit('civSaved', { c: c });
      G.audio.play('civ_thanks', { x: c.pos.x, y: c.pos.y + 1.2, z: c.pos.z, vol: 0.8 });
    }
    return true;
  }

  hurt(c, amount, fromX, fromZ) {
    if (!c || c.state === 'dead' || c.state === 'saved') return;
    c.hp -= amount;
    if (c.hp <= 0) this.kill(c);
  }

  kill(c) {
    if (c.state === 'dead') return;
    c.state = 'dead';
    c.hp = 0;
    c.deadT = 0;
    c.blendLambda = 4;
    this.deadCount++;
    if (this.G.player && this.G.player.carrying === c) this.G.player.carrying = null;
    this.G.events.emit('civDeath', { c: c });
    this.G.events.emit('message', { text: c.name + ' is dead', sub: 'The rescue fails.', time: 3.5 });
    this.G.audio.play('civ_pain', { x: c.pos.x, y: c.pos.y + 1, z: c.pos.z, vol: 0.8 });
  }

  damageFromPlayer(dmg, fromX, fromZ) {
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      if (c.state === 'carried' || c.state === 'dropped') this.hurt(c, dmg * 0.3, fromX, fromZ);
    }
  }

  // -------------------------------------------------------------------------
  reset() {
    const G = this.G;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i], d = this.defs[i];
      c.state = 'waiting'; c.hp = 100; c.deadT = 0;
      c.pos.set(d.x, G.level.groundY(d.x, d.z), d.z);
      c.yaw = d.yaw || 0;
      c.sway.set(0, 0, 0); c.swayVel.set(0, 0, 0); c.prevVel.set(0, 0, 0);
      c.liftFromPos.copy(c.pos);
      c.liftFromQuat.setFromAxisAngle(_up, c.yaw || 0);
      c.helpT = G.rng.range(4, 9);
      c.blendLambda = 10; c.firstPose = true;
      if (c.blanket) c.blanket.visible = false;
      c.rig.root.visible = true;
      c.rig.reset();
      for (const name in c.curQ) { c.curQ[name].identity(); c.desQ[name].identity(); }
      c.curHips.copy(c.rig.hipsPos);
    }
    this.savedCount = 0; this.deadCount = 0;
    if (G.player) G.player.carrying = null;
  }

  snapshot() {
    const out = [];
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      out.push({ name: c.name, state: c.state, hp: c.hp, x: c.pos.x, y: c.pos.y, z: c.pos.z, yaw: c.yaw, savedSpot: c.savedSpot });
    }
    return out;
  }

  restore(s) {
    if (!s) return;
    for (let i = 0; i < this.list.length && i < s.length; i++) {
      const c = this.list[i], d = s[i];
      c.state = d.state; c.hp = d.hp;
      c.pos.set(d.x, d.y, d.z); c.yaw = d.yaw; c.savedSpot = d.savedSpot;
      c.liftFromPos.copy(c.pos);
      c.liftFromQuat.setFromAxisAngle(_up, c.yaw || 0);
      if (c.blanket) c.blanket.visible = (c.state === 'saved');
      c.rig.root.visible = true;
      c.firstPose = true;
    }
    this.savedCount = 0; this.deadCount = 0;
    for (let i = 0; i < this.list.length; i++) {
      if (this.list[i].state === 'saved') this.savedCount++;
      if (this.list[i].state === 'dead') this.deadCount++;
    }
  }

  dispose() {
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      if (c.blanket) { c.rig.root.remove(c.blanket); c.blanket.geometry.dispose(); c.blanket.material.dispose(); }
      c.rig.dispose();
    }
    this.list.length = 0;
  }
}
