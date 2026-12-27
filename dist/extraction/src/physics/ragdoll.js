import * as THREE from '../../vendor/three.module.js';
import { clamp } from '../core/math.js';
import { frameQuat } from '../actors/ik.js';

// ---------------------------------------------------------------------------
// scratch
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3(), _v8 = new THREE.Vector3(), _v9 = new THREE.Vector3();
const _v10 = new THREE.Vector3(), _v11 = new THREE.Vector3(), _v12 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion(), _q4 = new THREE.Quaternion();

const ARM_POLE = new THREE.Vector3(0, 0, -1);
const LEG_POLE = new THREE.Vector3(0, 0, 1);
const COS70 = Math.cos(70 * Math.PI / 180);
const MAX_THIGH_ANG = 70 * Math.PI / 180;
const ANKLE_MAX = 1.30;
const COS_ANKLE = Math.cos(ANKLE_MAX);
const H = 1 / 120;
const GRAV = 9.8;
const DAMP = 0.995;
const ITER = 8;
const MAX_START_H = 3.5;
const MAX_START_UP = 1.2;
const MAX_STEP_SPEED = 9.0;

const PARTICLE_DEFS = [
  { name: 'hipL', bone: 'thighL', r: 0.10, m: 2.2 },
  { name: 'hipR', bone: 'thighR', r: 0.10, m: 2.2 },
  { name: 'spine', bone: 'spine', r: 0.15, m: 5.0, upright: true },
  { name: 'shoulderL', bone: 'upperArmL', r: 0.09, m: 1.6, upright: true },
  { name: 'shoulderR', bone: 'upperArmR', r: 0.09, m: 1.6, upright: true },
  { name: 'neck', bone: 'neck', r: 0.09, m: 1.4, upright: true },
  { name: 'head', bone: 'head', r: 0.13, m: 2.6, offset: 0.10, upright: true },
  { name: 'elbowL', bone: 'forearmL', r: 0.07, m: 1.0, upright: true },
  { name: 'elbowR', bone: 'forearmR', r: 0.07, m: 1.0, upright: true },
  { name: 'wristL', bone: 'handL', r: 0.06, m: 0.7, upright: true },
  { name: 'wristR', bone: 'handR', r: 0.06, m: 0.7, upright: true },
  { name: 'kneeL', bone: 'shinL', r: 0.09, m: 1.6 },
  { name: 'kneeR', bone: 'shinR', r: 0.09, m: 1.6 },
  { name: 'ankleL', bone: 'footL', r: 0.07, m: 1.0 },
  { name: 'ankleR', bone: 'footR', r: 0.07, m: 1.0 },
  { name: 'toeL', bone: 'toeL', r: 0.05, m: 0.5 },
  { name: 'toeR', bone: 'toeR', r: 0.05, m: 0.5 },
];

const BONE_CONSTRAINTS = [
  ['hipL', 'spine'], ['hipR', 'spine'], ['hipL', 'hipR'],
  ['spine', 'neck'], ['neck', 'head'],
  ['neck', 'shoulderL'], ['neck', 'shoulderR'], ['shoulderL', 'shoulderR'],
  ['shoulderL', 'elbowL'], ['elbowL', 'wristL'],
  ['shoulderR', 'elbowR'], ['elbowR', 'wristR'],
  ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['ankleL', 'toeL'],
  ['hipR', 'kneeR'], ['kneeR', 'ankleR'], ['ankleR', 'toeR'],
];

const BRACE_CONSTRAINTS = [
  ['hipL', 'shoulderL', 0.6], ['hipR', 'shoulderR', 0.6],
  ['hipL', 'shoulderR', 0.6], ['hipR', 'shoulderL', 0.6],
  ['spine', 'shoulderL', 0.6], ['spine', 'shoulderR', 0.6],
];

export class Ragdoll {
  constructor(G, rig, opts) {
    opts = opts || {};
    this.G = G;
    this.rig = rig;
    this.power = opts.power === undefined ? 1 : opts.power;
    this.keepUpright = opts.keepUpright === undefined ? 0 : opts.keepUpright;
    this.sleeping = false;
    this._acc = 0;
    this._h = H;
    this._sleepT = 0;
    this._kinetic = 0;
    this.position = new THREE.Vector3();
    this._rootInv = new THREE.Matrix4();
    this._prevQ = Object.create(null);
    for (const name in rig.boneIndex) this._prevQ[name] = new THREE.Quaternion();
    this._particles = [];
    this._pIndex = Object.create(null);
    this._constraints = [];
    this._bindPos = [];
    this._bindHipMid = new THREE.Vector3();
    this._bindLeft = new THREE.Vector3();
    this._bindUp = new THREE.Vector3();
    this._bindChestLeft = new THREE.Vector3();
    this._bindChestUp = new THREE.Vector3();
    this._bindShoulderOffset = new THREE.Vector3();
    this._bindDir = Object.create(null);
    this._iSpine = rig.boneIndex.spine;
    this._iChest = rig.boneIndex.chest;
    this._iClavL = rig.boneIndex.clavL;
    this._iClavR = rig.boneIndex.clavR;
    this._build(opts);
  }

  // -------------------------------------------------------------------------
  _build(opts) {
    const rig = this.rig, G = this.G;
    rig.solve();
    const scale = rig.scale;

    // ---- particles ----
    for (let i = 0; i < PARTICLE_DEFS.length; i++) {
      const def = PARTICLE_DEFS[i];
      if (rig.boneIndex[def.bone] === undefined) continue;
      const p = {
        name: def.name, bone: def.bone,
        pos: new THREE.Vector3(), prev: new THREE.Vector3(), model: new THREE.Vector3(),
        radius: def.r * scale, mass: def.m, invMass: 1 / def.m,
        bindY: 0, upright: !!def.upright,
      };
      rig.bonePos(def.bone, p.pos);
      if (def.offset) {
        _v1.set(0, 1, 0).transformDirection(rig.bones[def.bone].matrixWorld);
        p.pos.addScaledVector(_v1, def.offset * scale);
      }
      p.prev.copy(p.pos);
      const bi = rig.boneIndex[def.bone];
      p.bindY = rig.bindPos[bi].y + (def.offset || 0);
      this._pIndex[def.name] = this._particles.length;
      this._particles.push(p);
      const bp = rig.bindPos[bi].clone();
      if (def.offset) bp.y += def.offset;
      this._bindPos.push(bp);
    }

    // ---- bind frames ----
    const bTL = rig.bindPos[rig.boneIndex.thighL], bTR = rig.bindPos[rig.boneIndex.thighR];
    this._bindLeft.subVectors(bTL, bTR).normalize();
    this._bindHipMid.addVectors(bTL, bTR).multiplyScalar(0.5);
    this._bindUp.subVectors(rig.bindPos[rig.boneIndex.spine], this._bindHipMid).normalize();
    const bSL = rig.bindPos[rig.boneIndex.upperArmL], bSR = rig.bindPos[rig.boneIndex.upperArmR];
    this._bindChestLeft.subVectors(bSL, bSR).normalize();
    _v1.addVectors(bSL, bSR).multiplyScalar(0.5);
    this._bindChestUp.subVectors(rig.bindPos[rig.boneIndex.neck], _v1).normalize();
    this._bindShoulderOffset.addVectors(rig.bindLocal[rig.boneIndex.upperArmL], rig.bindLocal[rig.boneIndex.upperArmR]).multiplyScalar(0.5);
    for (const name in rig.boneIndex) {
      const i = rig.boneIndex[name];
      this._bindDir[name] = rig.bindTailLocal[i].clone().normalize();
    }

    // ---- constraints ----
    const addC = (a, b, stiff, min, max) => {
      const ia = this._pIndex[a], ib = this._pIndex[b];
      if (ia === undefined || ib === undefined) return;
      const rest = this._bindPos[ia].distanceTo(this._bindPos[ib]) * scale;
      this._constraints.push({ a: ia, b: ib, rest: rest, stiff: stiff, min: !!min, max: !!max });
    };
    for (let i = 0; i < BONE_CONSTRAINTS.length; i++) addC(BONE_CONSTRAINTS[i][0], BONE_CONSTRAINTS[i][1], 1, false, false);
    for (let i = 0; i < BRACE_CONSTRAINTS.length; i++) addC(BRACE_CONSTRAINTS[i][0], BRACE_CONSTRAINTS[i][1], BRACE_CONSTRAINTS[i][2], false, false);

    // joint limits
    const thighLen = rig.bindPos[rig.boneIndex.shinL].distanceTo(rig.bindPos[rig.boneIndex.thighL]);
    const shinLen = rig.bindPos[rig.boneIndex.footL].distanceTo(rig.bindPos[rig.boneIndex.shinL]);
    const upLen = rig.bindPos[rig.boneIndex.forearmL].distanceTo(rig.bindPos[rig.boneIndex.upperArmL]);
    const foreLen = rig.bindPos[rig.boneIndex.handL].distanceTo(rig.bindPos[rig.boneIndex.forearmL]);
    const chestLen = rig.bindPos[rig.boneIndex.neck].distanceTo(rig.bindPos[rig.boneIndex.spine]);
    const neckLen = rig.bindPos[rig.boneIndex.head].distanceTo(rig.bindPos[rig.boneIndex.neck]);
    addC('hipL', 'ankleL', 0.5, true, false);
    addC('hipR', 'ankleR', 0.5, true, false);
    addC('shoulderL', 'wristL', 0.5, true, false);
    addC('shoulderR', 'wristR', 0.5, true, false);
    addC('spine', 'head', 0.8, true, false);
    // tighten the min-distance rests to the specified fractions
    const kneeRest = 0.45 * (thighLen + shinLen) * scale;
    const elbowRest = 0.45 * (upLen + foreLen) * scale;
    const headRest = 0.8 * (chestLen + neckLen) * scale;
    for (let i = this._constraints.length - 6; i < this._constraints.length; i++) {
      const c = this._constraints[i];
      const a = this._particles[c.a].name, b = this._particles[c.b].name;
      if ((a === 'hipL' && b === 'ankleL') || (a === 'hipR' && b === 'ankleR')) c.rest = kneeRest;
      else if ((a === 'shoulderL' && b === 'wristL') || (a === 'shoulderR' && b === 'wristR')) c.rest = elbowRest;
      else if (a === 'spine' && b === 'head') c.rest = headRest;
    }

    // ---- initial velocities ----
    const dt = G.dt || 1 / 60;
    const impulse = opts.impulse, at = opts.at;
    const n = this._particles.length;
    _v1.set(0, 0, 0);
    for (let i = 0; i < n; i++) _v1.add(this._particles[i].pos);
    _v1.multiplyScalar(1 / Math.max(1, n));
    const center = _v1;
    let tumbleSpeed = 0;
    if (impulse) {
      _v2.crossVectors(impulse, _v3.set(0, 1, 0));
      if (_v2.lengthSq() < 1e-6) _v2.set(1, 0, 0);
      _v2.normalize();
      tumbleSpeed = impulse.length() * this.power * 0.12;
    }
    for (let i = 0; i < n; i++) {
      const p = this._particles[i];
      let vx = 0, vy = 0, vz = 0;
      rig.prevBonePos(p.bone, _v3);
      if (p.pos.distanceTo(_v3) < 50) {
        vx = (p.pos.x - _v3.x) / dt; vy = (p.pos.y - _v3.y) / dt; vz = (p.pos.z - _v3.z) / dt;
      }
      if (impulse && at) {
        const d = p.pos.distanceTo(at);
        const w = clamp(1 - d / 0.5, 0, 1) * this.power;
        if (w > 0) { vx += impulse.x * w * p.invMass; vy += impulse.y * w * p.invMass; vz += impulse.z * w * p.invMass; }
      }
      if (tumbleSpeed > 0) {
        _v4.subVectors(p.pos, center);
        _v5.crossVectors(_v2, _v4).multiplyScalar(tumbleSpeed);
        vx += _v5.x; vy += _v5.y; vz += _v5.z;
      }
      // Animation LOD can make prevBonePos several frames old.  Neither that
      // difference nor impulse / invMass is allowed to launch a body into the
      // air: rifle hits sag, heavy hits retain a bounded throw.
      const startH = Math.hypot(vx, vz);
      if (startH > MAX_START_H) {
        const s = MAX_START_H / startH;
        vx *= s; vz *= s;
      }
      if (vy > MAX_START_UP) vy = MAX_START_UP;
      else if (vy < -MAX_START_H) vy = -MAX_START_H;
      p.prev.copy(p.pos);
      p.prev.x -= vx * H; p.prev.y -= vy * H; p.prev.z -= vz * H;
    }
  }

  // -------------------------------------------------------------------------
  update(dt) {
    if (this.sleeping) return;
    this._acc += dt;
    let steps = 0;
    while (this._acc >= H && steps < 8) { this._substep(H); this._acc -= H; steps++; }
    if (steps >= 8) this._acc = 0;
    this._writeBack();
    let k = 0;
    const ps = this._particles;
    for (let i = 0; i < ps.length; i++) {
      _v1.subVectors(ps[i].pos, ps[i].prev);
      k += _v1.lengthSq();
    }
    this._kinetic = k / Math.max(1, ps.length);
    if (this._kinetic < 1e-5) this._sleepT += dt; else this._sleepT = 0;
    if (this._sleepT > 0.6) this.sleeping = true;
  }

  apply(impulse, point) {
    this.sleeping = false; this._sleepT = 0;
    const ps = this._particles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const d = p.pos.distanceTo(point);
      const w = clamp(1 - d / 0.5, 0, 1);
      if (w <= 0) continue;
      _v1.copy(impulse).multiplyScalar(w * p.invMass * H);
      const impulseLen = _v1.length();
      const maxImpulse = MAX_STEP_SPEED * H;
      if (impulseLen > maxImpulse) _v1.multiplyScalar(maxImpulse / impulseLen);
      p.prev.sub(_v1);
    }
    return this;
  }

  // -------------------------------------------------------------------------
  _substep(h) {
    const ps = this._particles;
    const h2 = h * h;
    let hipMid = null;
    if (this.keepUpright > 0) {
      const hl = ps[this._pIndex.hipL], hr = ps[this._pIndex.hipR];
      if (hl && hr) hipMid = _v1.addVectors(hl.pos, hr.pos).multiplyScalar(0.5);
    }
    const maxStep = MAX_STEP_SPEED * h;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.invMass <= 0) continue;
      _v2.subVectors(p.pos, p.prev).multiplyScalar(DAMP);
      const stepLen = _v2.length();
      if (stepLen > maxStep) _v2.multiplyScalar(maxStep / stepLen);
      p.prev.copy(p.pos);
      p.pos.add(_v2);
      p.pos.y -= GRAV * h2;
      if (hipMid && p.upright) {
        _v3.set(hipMid.x, hipMid.y + (p.bindY - this._bindHipMid.y), hipMid.z);
        _v4.subVectors(_v3, p.pos);
        p.pos.addScaledVector(_v4, this.keepUpright * 0.02);
      }
    }
    for (let it = 0; it < ITER; it++) this._solveConstraints();
    this._collide();
    // Constraints and contacts can also create a large one-step displacement.
    // Clamp the final per-substep velocity as well as the integrator input.
    for (let i = 0; i < ps.length; i++) this._clampStep(ps[i], h);
  }

  _clampStep(p, h) {
    if (p.invMass <= 0) return;
    const dx = p.pos.x - p.prev.x;
    const dy = p.pos.y - p.prev.y;
    const dz = p.pos.z - p.prev.z;
    const max = MAX_STEP_SPEED * h;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (l > max) {
      const s = max / l;
      p.pos.set(p.prev.x + dx * s, p.prev.y + dy * s, p.prev.z + dz * s);
    }
  }

  _solveConstraints() {
    const ps = this._particles;
    for (let i = 0; i < this._constraints.length; i++) {
      const c = this._constraints[i];
      const pa = ps[c.a], pb = ps[c.b];
      _v1.subVectors(pb.pos, pa.pos);
      const d = _v1.length();
      if (d < 1e-8) continue;
      if (c.min) { if (d >= c.rest) continue; }
      else if (c.max) { if (d <= c.rest) continue; }
      const corr = (d - c.rest) / d;
      const wa = pa.invMass, wb = pb.invMass, wsum = wa + wb;
      if (wsum <= 0) continue;
      const k = c.stiff * corr / wsum;
      pa.pos.addScaledVector(_v1, k * wa);
      pb.pos.addScaledVector(_v1, -k * wb);
    }
    this._kneeHinge('L'); this._kneeHinge('R');
    this._elbowHinge('L'); this._elbowHinge('R');
    this._thighSplay();
    this._elbowTorso('L'); this._elbowTorso('R');
  }

  _pelvisForward(out) {
    const ps = this._particles;
    const hl = ps[this._pIndex.hipL], hr = ps[this._pIndex.hipR], sp = ps[this._pIndex.spine];
    if (!hl || !hr || !sp) return null;
    _v1.subVectors(hl.pos, hr.pos);
    _v2.addVectors(hl.pos, hr.pos).multiplyScalar(0.5);
    _v3.subVectors(sp.pos, _v2);
    out.crossVectors(_v1, _v3);
    if (out.lengthSq() < 1e-8) return null;
    return out.normalize();
  }

  _chestForward(out) {
    const ps = this._particles;
    const sl = ps[this._pIndex.shoulderL], sr = ps[this._pIndex.shoulderR], nk = ps[this._pIndex.neck];
    if (!sl || !sr || !nk) return null;
    _v1.subVectors(sl.pos, sr.pos);
    _v2.addVectors(sl.pos, sr.pos).multiplyScalar(0.5);
    _v3.subVectors(nk.pos, _v2);
    out.crossVectors(_v1, _v3);
    if (out.lengthSq() < 1e-8) return null;
    return out.normalize();
  }

  _hinge(hipName, kneeName, ankleName, fwd, frontSign) {
    const ps = this._particles;
    const hip = ps[this._pIndex[hipName]], knee = ps[this._pIndex[kneeName]], ankle = ps[this._pIndex[ankleName]];
    if (!hip || !knee || !ankle || !fwd) return;
    _v5.subVectors(ankle.pos, hip.pos);
    const l2 = _v5.lengthSq();
    if (l2 < 1e-8) return;
    _v6.subVectors(knee.pos, hip.pos);
    const t = clamp(_v6.dot(_v5) / l2, 0, 1);
    _v7.copy(hip.pos).addScaledVector(_v5, t);
    _v8.subVectors(knee.pos, _v7);
    if (_v8.dot(fwd) * frontSign < 0) knee.pos.copy(_v7).sub(_v8);
  }

  _kneeHinge(side) {
    const fwd = this._pelvisForward(_v4);
    this._hinge('hip' + side, 'knee' + side, 'ankle' + side, fwd, 1);
  }
  _elbowHinge(side) {
    const fwd = this._chestForward(_v4);
    this._hinge('shoulder' + side, 'elbow' + side, 'wrist' + side, fwd, -1);
  }

  _thighSplay() {
    const ps = this._particles;
    const hl = ps[this._pIndex.hipL], hr = ps[this._pIndex.hipR];
    const kl = ps[this._pIndex.kneeL], kr = ps[this._pIndex.kneeR];
    if (!hl || !hr || !kl || !kr) return;
    _v1.subVectors(kl.pos, hl.pos);
    const l1 = _v1.length(); if (l1 < 1e-6) return; _v1.multiplyScalar(1 / l1);
    _v2.subVectors(kr.pos, hr.pos);
    const l2 = _v2.length(); if (l2 < 1e-6) return; _v2.multiplyScalar(1 / l2);
    const cos = clamp(_v1.dot(_v2), -1, 1);
    if (cos >= COS70) return;
    const ang = Math.acos(cos);
    const half = (ang - MAX_THIGH_ANG) * 0.5;
    _v3.addVectors(_v1, _v2);
    if (_v3.lengthSq() < 1e-8) _v3.set(0, 1, 0); else _v3.normalize();
    _v4.crossVectors(_v1, _v3);
    if (_v4.lengthSq() > 1e-8) { _v4.normalize(); _q1.setFromAxisAngle(_v4, half); _v1.applyQuaternion(_q1); }
    _v4.crossVectors(_v2, _v3);
    if (_v4.lengthSq() > 1e-8) { _v4.normalize(); _q1.setFromAxisAngle(_v4, half); _v2.applyQuaternion(_q1); }
    kl.pos.copy(hl.pos).addScaledVector(_v1, l1);
    kr.pos.copy(hr.pos).addScaledVector(_v2, l2);
  }

  _elbowTorso(side) {
    const ps = this._particles;
    const elbow = ps[this._pIndex['elbow' + side]], sp = ps[this._pIndex.spine], nk = ps[this._pIndex.neck];
    if (!elbow || !sp || !nk) return;
    _v1.subVectors(nk.pos, sp.pos);
    const l2 = _v1.lengthSq();
    if (l2 < 1e-8) return;
    _v2.subVectors(elbow.pos, sp.pos);
    const t = clamp(_v2.dot(_v1) / l2, 0, 1);
    _v3.copy(sp.pos).addScaledVector(_v1, t);
    _v4.subVectors(elbow.pos, _v3);
    const d = _v4.length();
    const minD = 0.16 * this.rig.scale;
    if (d < minD) {
      if (d < 1e-6) _v4.set(1, 0, 0); else _v4.multiplyScalar(1 / d);
      elbow.pos.copy(_v3).addScaledVector(_v4, minD);
    }
  }

  _friction(p, n) {
    _v2.subVectors(p.pos, p.prev);
    const vn = _v2.dot(n);
    _v3.copy(_v2).addScaledVector(n, -vn).multiplyScalar(0.55);
    _v3.addScaledVector(n, vn);
    p.prev.copy(p.pos).sub(_v3);
  }

  _collide() {
    const G = this.G, ps = this._particles, phys = G.physics;
    if (!phys) return;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.invMass <= 0) continue;
      let touched = false;
      if (typeof phys.pushSphere === 'function') touched = phys.pushSphere(p.pos, p.radius);
      if (touched && phys.n) this._friction(p, phys.n);
      if (typeof phys.supportY === 'function') {
        const gy = phys.supportY(p.pos.x, p.pos.z, p.pos.y + 0.5, p.radius);
        const minY = gy + p.radius;
        if (p.pos.y < minY) {
          p.pos.y = minY;
          this._friction(p, _v1.set(0, 1, 0));
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  _writeBack() {
    const rig = this.rig, ps = this._particles, P = this._pIndex;
    rig.rootInverse(this._rootInv);
    for (let i = 0; i < ps.length; i++) ps[i].model.copy(ps[i].pos).applyMatrix4(this._rootInv);

    const hipL = ps[P.hipL].model, hipR = ps[P.hipR].model, spine = ps[P.spine].model;
    const shL = ps[P.shoulderL].model, shR = ps[P.shoulderR].model;
    const neck = ps[P.neck].model, head = ps[P.head].model;

    // pelvis
    _v1.subVectors(hipL, hipR);
    if (_v1.lengthSq() < 1e-8) _v1.set(1, 0, 0); else _v1.normalize();
    _v2.addVectors(hipL, hipR).multiplyScalar(0.5);
    _v3.subVectors(spine, _v2);
    if (_v3.lengthSq() < 1e-8) _v3.set(0, 1, 0); else _v3.normalize();
    frameQuat(this._bindLeft, this._bindUp, _v1, _v3, _q1);
    if (rig.q.hips) rig.q.hips.copy(_q1);
    _v4.subVectors(rig.bindPos[0], this._bindHipMid).applyQuaternion(_q1);
    rig.hipsPos.copy(_v2).add(_v4);

    // chest
    _v5.subVectors(shL, shR);
    if (_v5.lengthSq() < 1e-8) _v5.set(1, 0, 0); else _v5.normalize();
    _v6.addVectors(shL, shR).multiplyScalar(0.5);
    _v7.subVectors(neck, _v6);
    if (_v7.lengthSq() < 1e-8) _v7.set(0, 1, 0); else _v7.normalize();
    frameQuat(this._bindChestLeft, this._bindChestUp, _v5, _v7, _q2);
    if (rig.q.chest) rig.q.chest.copy(_q2);
    if (rig.q.spine) rig.q.spine.copy(_q1).slerp(_q2, 0.5);

    const chestLeft = _v5, chestUp = _v7;

    // neck / head
    _v8.copy(head).addScaledVector(chestUp, -0.10 * rig.scale);
    _v9.subVectors(_v8, neck);
    if (_v9.lengthSq() < 1e-8) _v9.copy(chestUp); else _v9.normalize();
    frameQuat(this._bindDir.neck, this._bindChestLeft, _v9, chestLeft, _q3);
    if (rig.q.neck) rig.q.neck.copy(_q3);
    if (rig.q.head) rig.q.head.copy(_q3);
    if (rig.q.jaw) rig.q.jaw.copy(_q3);

    // clavicles
    _v10.copy(this._bindShoulderOffset).applyQuaternion(_q2);
    _v11.copy(_v6).sub(_v10); // chest position
    if (rig.q.clavL) {
      _v12.copy(rig.bindLocal[this._iClavL]).applyQuaternion(_q2).add(_v11);
      _v9.subVectors(shL, _v12);
      if (_v9.lengthSq() < 1e-8) _v9.copy(this._bindDir.clavL); else _v9.normalize();
      frameQuat(this._bindDir.clavL, this._bindChestUp, _v9, chestUp, _q4);
      rig.q.clavL.copy(_q4);
    }
    if (rig.q.clavR) {
      _v12.copy(rig.bindLocal[this._iClavR]).applyQuaternion(_q2).add(_v11);
      _v9.subVectors(shR, _v12);
      if (_v9.lengthSq() < 1e-8) _v9.copy(this._bindDir.clavR); else _v9.normalize();
      frameQuat(this._bindDir.clavR, this._bindChestUp, _v9, chestUp, _q4);
      rig.q.clavR.copy(_q4);
    }

    // limbs
    this._limb('L', 'upperArmL', 'forearmL', 'handL', 'fingersL', 'elbowL', 'wristL', ARM_POLE, chestUp);
    this._limb('R', 'upperArmR', 'forearmR', 'handR', 'fingersR', 'elbowR', 'wristR', ARM_POLE, chestUp);
    this._leg('L', 'thighL', 'shinL', 'footL', 'toeL', 'kneeL', 'ankleL', 'toeL');
    this._leg('R', 'thighR', 'shinR', 'footR', 'toeR', 'kneeR', 'ankleR', 'toeR');

    rig.solve();

    for (const name in this._prevQ) this._prevQ[name].copy(rig.q[name]);
    rig.bonePos('thighL', _v1); rig.bonePos('thighR', _v2);
    this.position.addVectors(_v1, _v2).multiplyScalar(0.5);
  }

  _limb(side, upName, foName, handName, fingName, elbowName, wristName, bindPole, poleRef) {
    const rig = this.rig, ps = this._particles, P = this._pIndex;
    const sh = ps[P['shoulder' + side]].model;
    const el = ps[P[elbowName]].model;
    const wr = ps[P[wristName]].model;
    const bindUp = this._bindDir[upName], bindFo = this._bindDir[foName];
    _v1.subVectors(el, sh);
    if (_v1.lengthSq() < 1e-8) _v1.copy(bindUp); else _v1.normalize();
    _v2.copy(bindPole).applyQuaternion(this._prevQ[upName]);
    frameQuat(bindUp, bindPole, _v1, _v2, _q1);
    if (rig.q[upName]) rig.q[upName].copy(_q1);
    _v3.subVectors(wr, el);
    if (_v3.lengthSq() < 1e-8) _v3.copy(bindFo); else _v3.normalize();
    frameQuat(bindFo, bindPole, _v3, _v2, _q2);
    if (rig.q[foName]) rig.q[foName].copy(_q2);
    if (rig.q[handName]) rig.q[handName].copy(_q2);
    if (rig.q[fingName]) rig.q[fingName].copy(_q2);
  }

  _leg(side, thighName, shinName, footName, toeName, kneeName, ankleName, toePName) {
    const rig = this.rig, ps = this._particles, P = this._pIndex;
    const hip = ps[P['hip' + side]].model;
    const knee = ps[P[kneeName]].model;
    const ankle = ps[P[ankleName]].model;
    const toe = ps[P[toePName]].model;
    const bindTh = this._bindDir[thighName], bindSh = this._bindDir[shinName], bindFt = this._bindDir[footName];
    _v1.subVectors(knee, hip);
    if (_v1.lengthSq() < 1e-8) _v1.copy(bindTh); else _v1.normalize();
    _v2.copy(LEG_POLE).applyQuaternion(this._prevQ[thighName]);
    frameQuat(bindTh, LEG_POLE, _v1, _v2, _q1);
    if (rig.q[thighName]) rig.q[thighName].copy(_q1);
    _v3.subVectors(ankle, knee);
    if (_v3.lengthSq() < 1e-8) _v3.copy(bindSh); else _v3.normalize();
    frameQuat(bindSh, LEG_POLE, _v3, _v2, _q2);
    if (rig.q[shinName]) rig.q[shinName].copy(_q2);
    _v4.subVectors(toe, ankle);
    if (_v4.lengthSq() < 1e-8) _v4.copy(bindFt); else _v4.normalize();
    if (_v3.dot(_v4) < COS_ANKLE) {
      _v5.crossVectors(_v3, _v4);
      if (_v5.lengthSq() > 1e-8) { _v5.normalize(); _v4.copy(_v3).applyAxisAngle(_v5, ANKLE_MAX); }
    }
    frameQuat(bindFt, LEG_POLE, _v4, _v2, _q3);
    if (rig.q[footName]) rig.q[footName].copy(_q3);
    if (rig.q[toeName]) rig.q[toeName].copy(_q3);
  }
}
