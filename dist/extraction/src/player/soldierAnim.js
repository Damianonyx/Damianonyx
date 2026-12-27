import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, smoothstep, angDiff, easeInOut, TAU } from '../core/math.js';
import { posOf, aimQuat, lookQuat, frameQuat, ik2, Spring, SpringV3 } from '../actors/ik.js';

const D2R = Math.PI / 180;
const POSE_NAMES = ['ready', 'hip', 'aim', 'sprint', 'reload', 'switch', 'carry', 'grenade', 'melee', 'climb', 'heal', 'use'];
const WEAPON_IDS = ['rifle', 'shotgun', 'pistol'];
const _one = new THREE.Vector3(1, 1, 1);
const _axisX = new THREE.Vector3(1, 0, 0), _axisY = new THREE.Vector3(0, 1, 0), _axisZ = new THREE.Vector3(0, 0, 1);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3(), _v8 = new THREE.Vector3(), _v9 = new THREE.Vector3();
const _v10 = new THREE.Vector3(), _v11 = new THREE.Vector3(), _v12 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4();

const _fuX = new THREE.Vector3(), _fuY = new THREE.Vector3(), _fuZ = new THREE.Vector3(), _fuM = new THREE.Matrix4();
const _bAxis = new THREE.Vector3(), _bForward = new THREE.Vector3(), _bPalm = new THREE.Vector3();
const _bAxis2 = new THREE.Vector3(), _bForward2 = new THREE.Vector3(), _bPalm2 = new THREE.Vector3();
const _bMat = new THREE.Matrix4(), _bMat2 = new THREE.Matrix4(), _bMat3 = new THREE.Matrix4();
const _mqChain = new Int16Array(32);
const _mqA = new THREE.Quaternion(), _mqB = new THREE.Quaternion(), _mqP = new THREE.Vector3(), _mqM = new THREE.Matrix4(), _mqOut = new THREE.Matrix4();

const DEFAULT_SOCKETS = {
  gripR: [-0.035, -0.055, 0.015], gripL: [0.035, -0.035, 0.16],
  muzzle: [0, 0, 0.55], eject: [0.03, 0.04, 0.08], stock: [0, 0.02, -0.22],
  sight: [0, 0.09, 0.05], mag: [0, -0.09, 0.02]
};

function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
function vecFrom(v, out) {
  if (!v) return out.set(0, 0, 0);
  if (Array.isArray(v) && v.length >= 3) return out.set(num(v[0], 0), num(v[1], 0), num(v[2], 0));
  if (typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number') return out.set(num(v.x, 0), num(v.y, 0), num(v.z, 0));
  return out.set(0, 0, 0);
}
function quatFromForwardUp(forward, up, out) {
  _fuZ.copy(forward);
  if (_fuZ.lengthSq() < 1e-10) _fuZ.set(0, 0, 1);
  _fuZ.normalize();
  _fuX.crossVectors(up, _fuZ);
  if (_fuX.lengthSq() < 1e-9) {
    _fuX.set(0, 1, 0);
    if (Math.abs(_fuZ.y) > 0.9) _fuX.set(1, 0, 0);
    _fuX.crossVectors(_fuX, _fuZ);
  }
  if (_fuX.lengthSq() < 1e-9) _fuX.set(1, 0, 0);
  _fuX.normalize();
  _fuY.crossVectors(_fuZ, _fuX).normalize();
  _fuM.makeBasis(_fuX, _fuY, _fuZ);
  return out.setFromRotationMatrix(_fuM);
}
function modelQuat(rig, name, out) {
  let i = rig.boneIndex[name];
  if (i === undefined) return out.identity();
  let n = 0;
  while (i >= 0 && n < 32) { _mqChain[n++] = i; i = rig.parents[i]; }
  _mqOut.identity();
  for (let k = n - 1; k >= 0; k--) {
    const bi = _mqChain[k], bn = rig.names[bi], p = rig.parents[bi];
    _mqA.copy(rig.q[bn]);
    if (p >= 0) { _mqB.copy(rig.q[rig.names[p]]).invert(); _mqA.premultiply(_mqB); }
    _mqP.copy(p < 0 ? rig.hipsPos : rig.bindLocal[bi]);
    const o = rig.off[bn]; if (o) _mqP.add(o);
    _mqM.compose(_mqP, _mqA, _one);
    _mqOut.multiply(_mqM);
  }
  return out.setFromRotationMatrix(_mqOut);
}
function basisFrom3(axis, forward, palm, out) {
  _bAxis.copy(axis);
  if (_bAxis.lengthSq() < 1e-10) _bAxis.set(1, 0, 0);
  _bAxis.normalize();
  _bPalm.copy(palm).addScaledVector(_bAxis, -palm.dot(_bAxis));
  if (_bPalm.lengthSq() < 1e-9) {
    _bPalm.copy(forward).addScaledVector(_bAxis, -forward.dot(_bAxis));
  }
  if (_bPalm.lengthSq() < 1e-9) {
    _bPalm.set(0, 1, 0).addScaledVector(_bAxis, -_bAxis.y);
    if (_bPalm.lengthSq() < 1e-9) _bPalm.set(0, 0, 1).addScaledVector(_bAxis, -_bAxis.z);
  }
  _bPalm.normalize();
  _bForward.crossVectors(_bPalm, _bAxis).normalize();
  out.makeBasis(_bAxis, _bForward, _bPalm);
  return out;
}
function mapBasis(a, af, ap, b, bf, bp, out) {
  basisFrom3(a, af, ap, _bMat);
  basisFrom3(b, bf, bp, _bMat2);
  _bMat.transpose();
  _bMat3.multiplyMatrices(_bMat2, _bMat);
  return out.setFromRotationMatrix(_bMat3);
}

class QuatSpring {
  constructor(value, freq, damping) {
    this.value = value.clone();
    this.parts = [new Spring(value.x, freq, damping), new Spring(value.y, freq, damping), new Spring(value.z, freq, damping), new Spring(value.w, freq, damping)];
    this.target = new THREE.Quaternion();
  }
  set(value) {
    this.value.copy(value);
    this.parts[0].set(value.x); this.parts[1].set(value.y); this.parts[2].set(value.z); this.parts[3].set(value.w);
    return this;
  }
  to(value, dt) {
    const sign = this.value.dot(value) < 0 ? -1 : 1;
    this.target.set(value.x * sign, value.y * sign, value.z * sign, value.w * sign);
    const p = this.parts;
    p[0].to(this.target.x, dt); p[1].to(this.target.y, dt); p[2].to(this.target.z, dt); p[3].to(this.target.w, dt);
    this.value.set(p[0].value, p[1].value, p[2].value, p[3].value);
    const l = this.value.length();
    if (!isFinite(l) || l < 1e-8) this.value.identity(); else this.value.normalize();
    return this.value;
  }
}

export class SoldierAnim {
  constructor(G, player, rig) {
    this.G = G;
    this.player = player;
    this.rig = rig;
    this.model = rig.model;
    this.phase = 0;
    this.stride = 1.45;
    this.gait = 'stand';
    this.duty = 0.62;
    this.cycle = 0;
    this.moveFactor = 0;
    this.lastDistance = 0;
    this.footContactL = false;
    this.footContactR = false;
    this.prevFootPhase = [0, 0];
    this.footGround = [0, 0];
    this.footTarget = [new THREE.Vector3(), new THREE.Vector3()];
    this.footQuat = [new THREE.Quaternion(), new THREE.Quaternion()];
    this.footPitch = [0, 0];
    this.localDir = new THREE.Vector3(0, 0, 1);
    this.gaitDir = new THREE.Vector3(0, 0, 1);
    this.hipYawTarget = 0;
    this.groundComp = 0;
    this.airK = 0;
    this.standK = 1;
    this.climbK = 0;
    this.crouchK = 0;
    this.turnPhase = 0;
    this.time = 0;
    this.landSpring = new Spring(0, 9, 0.75);
    this.lastLandingPulse = -1;
    this.poseW = Object.create(null);
    for (let i = 0; i < POSE_NAMES.length; i++) this.poseW[POSE_NAMES[i]] = POSE_NAMES[i] === 'ready' ? 1 : 0;
    this.poseName = 'ready';
    this.weaponId = 'rifle';
    this.weaponModel = null;
    this.weaponRoot = new THREE.Object3D();
    this.weaponRoot.name = 'soldier_weapon';
    rig.root.add(this.weaponRoot);
    /* Set by the demo / cine camera: the body and the held weapon are never
       hidden while a cinematic shot is running, even if the camera is close. */
    this.keepVisible = false;
    this.slungRoot = new THREE.Object3D();
    this.slungRoot.name = 'soldier_slung_weapons';
    rig.root.add(this.slungRoot);
    this.weaponGroups = Object.create(null);
    this.slungGroups = Object.create(null);
    this.weaponMaterial = this._makeWeaponMaterial();
    this._buildWeapons();
    this.weaponPosSpring = new SpringV3(new THREE.Vector3(0, 1, 0), 16, 0.82);
    this.weaponQuatSpring = new QuatSpring(new THREE.Quaternion(), 16, 0.82);
    this.swaySpring = new SpringV3(new THREE.Vector3(), 10, 0.8);
    this.recoilKick = new Spring(0, 18, 0.7);
    this.recoilPitch = new Spring(0, 16, 0.72);
    this.lastRecoil = 0;
    this.pumpT = 0;
    this.bodyHidden = false;
    this._initialized = false;
    this._weaponMatrix = new THREE.Matrix4();
    this._weaponPos = new THREE.Vector3();
    this._weaponQuat = new THREE.Quaternion();
    this._accPos = new THREE.Vector3();
    this._accQuat = new THREE.Quaternion();
    this._samplePos = new THREE.Vector3();
    this._sampleQuat = new THREE.Quaternion();
    this._basePos = new THREE.Vector3();
    this._baseQuat = new THREE.Quaternion();
    this._swayTarget = new THREE.Vector3();
    this._chestPos = new THREE.Vector3();
    this._chestQ = new THREE.Quaternion();
    this._chestRight = new THREE.Vector3(1, 0, 0);
    this._chestUp = new THREE.Vector3(0, 1, 0);
    this._chestForward = new THREE.Vector3(0, 0, 1);
    this._headBonePos = new THREE.Vector3();
    this._headBoneQ = new THREE.Quaternion();
    this._eyePos = new THREE.Vector3();
    this._shoulderR = new THREE.Vector3();
    this._shoulderL = new THREE.Vector3();
    this._aimDir = new THREE.Vector3(0, 0, 1);
    this._leftTarget = new THREE.Vector3();
    this._rightTarget = new THREE.Vector3();
    this._handTarget = new THREE.Vector3();
    this._handQ = { L: new THREE.Quaternion(), R: new THREE.Quaternion() };
    this._poleL = new THREE.Vector3();
    this._poleR = new THREE.Vector3();
    this._footWorld = new THREE.Vector3();
    this._climbTarget = new THREE.Vector3();
    this._restTarget = new THREE.Vector3();
    this._spPos = new THREE.Vector3();
    this._spQuat = new THREE.Quaternion();
    this._spForward = new THREE.Vector3();
    this._spUp = new THREE.Vector3();
    this._spOffset = new THREE.Vector3();
    this._spVec = new THREE.Vector3();
    this._spVec2 = new THREE.Vector3();
    this._spVec3 = new THREE.Vector3();
    this._leftOverride = false;
    this._rightOverride = false;
    /* Set by the demo while the soldier works a machine: both hands reach
       forward to the panel instead of the right hand holding the rifle. */
    this.useTarget = null;
    this.useBlend = 0;
    this._useAim = new THREE.Vector3(0, 0, 1);
    this._breath = 0;
    this._chestPitch = 0;
    this._headRoll = 0;
    this._tmpQ = new THREE.Quaternion();
    this._tmpV = new THREE.Vector3();
    this._tmpV2 = new THREE.Vector3();
    this._tmpV3 = new THREE.Vector3();
    this._updateCurrentWeapon();
  }

  _makeWeaponMaterial() {
    const surf = this.G.gfx && this.G.gfx.surface;
    if (surf && typeof surf.get === 'function') {
      try { return surf.get({ skinned: false }); } catch (e) { /* fall through */ }
    }
    return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.42 });
  }
  _buildWeapons() {
    for (let i = 0; i < WEAPON_IDS.length; i++) {
      const id = WEAPON_IDS[i];
      const model = this.G.models.get('w_' + id);
      if (!model || !model.lods || !model.lods[0]) continue;
      const geo = model.lods[0];
      const group = new THREE.Object3D();
      group.name = 'held_' + id;
      const mesh = new THREE.Mesh(geo, this.weaponMaterial);
      mesh.name = 'held_' + id + '_mesh';
      mesh.castShadow = true; mesh.receiveShadow = true;
      group.add(mesh);
      this.weaponRoot.add(group);
      this.weaponGroups[id] = group;
      const sg = new THREE.Object3D();
      sg.name = 'slung_' + id;
      const sm = new THREE.Mesh(geo, this.weaponMaterial);
      sm.castShadow = true; sm.receiveShadow = true;
      sg.add(sm);
      if (id === 'pistol') {
        sg.position.set(-0.19, 0.88, -0.035);
        _v1.set(0, 0, 1); _v2.set(-0.12, -0.95, -0.28).normalize();
        aimQuat(_v1, _v2, sg.quaternion);
      } else {
        sg.position.set(id === 'rifle' ? 0.09 : -0.035, 1.25, -0.19);
        _v1.set(0, 0, 1); _v2.set(id === 'rifle' ? 0.24 : -0.2, -0.96, -0.12).normalize();
        aimQuat(_v1, _v2, sg.quaternion);
        sg.rotateZ(id === 'rifle' ? -0.12 : 0.12);
      }
      sg.visible = false;
      this.slungRoot.add(sg);
      this.slungGroups[id] = sg;
    }
  }

  update(dt) {
    dt = clamp(num(dt, 0), 0, 1 / 30);
    this.time += dt;
    this.footContactL = false;
    this.footContactR = false;
    this._updateGait(dt);
    this._updatePoseWeights(dt);
    this._updateCurrentWeapon();
    this._updateRecoil(dt);
    if (!this._initialized) this._prevFiring = !!this.player.firing;
    this._clearPose();
    this._updateLocalMove();
    this._poseBody(dt);
    this._poseLegs(dt);
    this._updateChestFrame();
    this._updateWeapon(dt);
    this._solveArms(dt);
    this._finalizeBones();
    this.rig.solve();
    this._initialized = true;
    return this;
  }

  _updateCurrentWeapon() {
    let id = this.weaponId;
    const W = this.G.weapons;
    if (this.player.carrying) id = 'pistol';
    else if (W) {
      const c = W.current;
      if (typeof c === 'string') id = c;
      else if (c && typeof c === 'object' && c.id) id = c.id;
      else if (typeof c === 'number') {
        const w = W.slots && W.slots[c];
        if (w && w.id) id = w.id;
        else id = c === 1 ? 'shotgun' : (c === 2 ? 'pistol' : 'rifle');
      }
    }
    if (id.slice(0, 2) === 'w_') id = id.slice(2);
    let valid = false;
    for (let i = 0; i < WEAPON_IDS.length; i++) if (WEAPON_IDS[i] === id) valid = true;
    if (!valid) id = this.weaponId;
    if (id !== this.weaponId) {
      this.weaponId = id;
      this.weaponModel = this.G.models.get('w_' + id) || null;
    } else if (!this.weaponModel) this.weaponModel = this.G.models.get('w_' + id) || null;
  }

  _updateGait(dt) {
    const p = this.player;
    const speed = Math.max(0, num(p.speed, 0));
    let gait = 'stand';
    if (p.mode === 'air') gait = 'air';
    else if (p.mode === 'climb') gait = 'climb';
    else if (p.crouch) gait = 'crouch';
    else if (p.sprinting) gait = 'sprint';
    else if (speed > 2.45) gait = 'run';
    else if (speed > 0.08) gait = 'walk';
    this.gait = gait;
    this.stride = gait === 'sprint' ? 3.4 : (gait === 'run' ? 2.5 : (gait === 'crouch' ? 1.2 : 1.45));
    this.duty = gait === 'sprint' ? 0.30 : (gait === 'run' ? 0.38 : (gait === 'crouch' ? 0.64 : 0.62));
    const dist = Math.max(0, num(p.frameDistance, speed * dt));
    this.lastDistance = dist;
    if (dt > 0 && dist > 0 && (gait === 'walk' || gait === 'run' || gait === 'sprint' || gait === 'crouch')) {
      this.phase += dist / Math.max(0.1, this.stride) * TAU;
    }
    if (dt > 0 && p.turnInPlace && gait === 'stand') this.phase += dt * TAU * 0.45;
    this.phase = ((this.phase % TAU) + TAU) % TAU;
    this.cycle = this.phase / TAU;
    this.moveFactor = damp(this.moveFactor, clamp(speed / 3.6, 0, 1), 10, dt);
    this.airK = damp(this.airK, p.mode === 'air' ? 1 : 0, 8, dt);
    this.standK = damp(this.standK, gait === 'stand' && p.mode === 'ground' ? 1 : 0, 8, dt);
    this.climbK = damp(this.climbK, p.mode === 'climb' ? 1 : 0, 10, dt);
    this.crouchK = damp(this.crouchK, p.crouch ? 1 : 0, 12, dt);
    const pulse = num(p.landingPulse, 0);
    if (pulse !== this.lastLandingPulse) {
      if (pulse > 0) this.landSpring.value = Math.max(this.landSpring.value, 0.35 + num(p.landCrouch, 0) * 0.65);
      this.lastLandingPulse = pulse;
    }
    this.landSpring.to(0, dt);
  }

  _updatePoseWeights(dt) {
    const p = this.player, W = this.G.weapons;
    let primary = 'ready';
    if (p.mode === 'climb') primary = 'climb';
    else if (p.healing) primary = 'heal';
    else if (p.meleeActive) primary = 'melee';
    else if (p.grenadeActive) primary = 'grenade';
    else if (p.carrying) primary = 'carry';
    else if (this.useTarget) primary = 'use';
    else if (W && W.reloading) primary = 'reload';
    else if (W && num(W.switchT, 0) > 0 && num(W.switchT, 0) < 1) primary = 'switch';
    else if (p.sprinting && !p.aiming) primary = 'sprint';
    else if (p.aiming) primary = 'aim';
    else if (p.firing || num(p.combatTimer, 0) > 0) primary = 'hip';
    this.poseName = primary;
    /* A shot must be on target in the very first frame: blend fast towards the
       shooting poses and snap outright when a tap starts from a low pose. */
    const rate = (primary === 'hip' || primary === 'aim') ? 40 : 18;
    const hipAimW = this.poseW.hip + this.poseW.aim;
    this._snapWeapon = !!(p.firing && !this._prevFiring && hipAimW < 0.5);
    this._prevFiring = !!p.firing;
    for (let i = 0; i < POSE_NAMES.length; i++) {
      const n = POSE_NAMES[i];
      const target = n === primary ? 1 : 0;
      this.poseW[n] = (this._initialized && !this._snapWeapon) ? damp(this.poseW[n], target, rate, dt) : target;
    }
    let sum = 0;
    for (let i = 0; i < POSE_NAMES.length; i++) sum += this.poseW[POSE_NAMES[i]];
    if (sum > 1e-6) for (let i = 0; i < POSE_NAMES.length; i++) this.poseW[POSE_NAMES[i]] /= sum;
  }

  _updateRecoil(dt) {
    const W = this.G.weapons;
    let imp = 0;
    if (W && W.recoilImpulse) {
      imp = Math.hypot(num(W.recoilImpulse.pitch, 0), num(W.recoilImpulse.yaw, 0));
    }
    if (isFinite(imp) && imp !== this.lastRecoil) {
      if (imp > 0 && (this.lastRecoil <= 0 || imp > this.lastRecoil + 1e-5)) {
        const k = clamp(imp, 0, 1);
        this.recoilKick.value = Math.min(0.09, this.recoilKick.value + 0.015 + k * 0.025);
        this.recoilPitch.value = Math.min(0.16, this.recoilPitch.value + 0.03 + k * 0.05);
        if (this.weaponId === 'shotgun') this.pumpT = 0.38;
      }
      this.lastRecoil = imp;
    }
    this.pumpT = Math.max(0, this.pumpT - dt);
    this.recoilKick.to(0, dt);
    this.recoilPitch.to(0, dt);
  }

  _clearPose() {
    const rig = this.rig;
    for (const n in rig.q) rig.q[n].identity();
    for (const n in rig.off) { const v = rig.off[n]; if (v && typeof v.set === 'function') v.set(0, 0, 0); }
    for (const n in rig.boneScale) delete rig.boneScale[n];
    for (const n in rig._ikStretch) delete rig._ikStretch[n];
    rig.hipsPos.copy(rig.bindPos[0]);
    this._leftOverride = false;
    this._rightOverride = false;
    this._prevFiring = false;
    this._snapWeapon = false;
  }

  _updateLocalMove() {
    const p = this.player;
    if (p.mode === 'climb') {
      this.localDir.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    } else {
      const v = (p.moveDirWorld && p.speed > 0.02) ? p.moveDirWorld : p.vel;
      const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
      this.localDir.set(c * v.x - s * v.z, 0, s * v.x + c * v.z);
    }
    const l = this.localDir.length();
    if (l > 1e-6) this.localDir.multiplyScalar(1 / l);
    else if (this.localDir.lengthSq() < 1e-8) this.localDir.set(0, 0, 1);
    const a = Math.atan2(this.localDir.x, this.localDir.z);
    if (Math.abs(a) > 80 * D2R) this.gaitDir.copy(this.localDir).multiplyScalar(-1);
    else this.gaitDir.copy(this.localDir);
    const ga = Math.atan2(this.gaitDir.x, this.gaitDir.z);
    this.hipYawTarget = clamp(ga, -10 * D2R, 10 * D2R) * 0.65;
  }

  _poseBody(dt) {
    const p = this.player, rig = this.rig, bind = rig.bindPos[0];
    const move = this.moveFactor;
    let lean = this.gait === 'sprint' ? 18 * D2R : (this.gait === 'run' ? 9 * D2R : (this.gait === 'walk' ? 3 * D2R : 0));
    if (p.crouch) lean = lerp(lean, 22 * D2R, this.crouchK);
    if (p.mode === 'climb') lean = lerp(lean, 15 * D2R, this.climbK);
    if (p.mode === 'air') lean = lerp(lean, 5 * D2R, this.airK);
    lean += clamp(num(p.accelForward, 0) * 0.006, -0.06, 0.1);
    lean += clamp(num(p.turnRate, 0) * 0.008, -0.05, 0.05);
    this.lean = lean;
    let drop = this.gait === 'sprint' ? 0.05 : (this.gait === 'run' ? 0.04 : (this.gait === 'walk' ? 0.025 : 0.012));
    if (p.crouch) drop = 0.36 * this.crouchK;
    if (p.mode === 'air') drop = 0.02;
    if (p.mode === 'climb') drop = 0.18 * this.climbK;
    const bob = (this.gait === 'walk' ? 0.012 : (this.gait === 'run' ? 0.02 : 0.025)) * Math.cos(this.phase * 2) * move;
    const weight = Math.sin(this.time * 0.55) * 0.5 + 0.5;
    const lateral = (this.gait === 'stand' ? (weight - 0.5) * 0.035 : Math.sin(this.phase) * 0.025 * move);
    rig.hipsPos.set(bind.x + lateral, bind.y - drop + bob + this.groundComp - this.landSpring.value * 0.1, bind.z + move * 0.015 + this.climbK * 0.025);
    const hipYaw = this.hipYawTarget + num(p.torsoTwist, 0) * 0.06;
    const hipRoll = (this.gait === 'stand' ? (weight - 0.5) * 2 : Math.sin(this.phase) * 3 * move) * D2R;
    rig.q.hips.copy(lookQuat(hipYaw, -lean * 0.18, hipRoll, _q3));
    const torsoYaw = clamp(num(p.torsoTwist, 0), -80 * D2R, 80 * D2R);
    const aimW = clamp(this.poseW.aim + this.poseW.hip + this.poseW.reload * 0.7 + this.poseW.switch * 0.5, 0, 1);
    const pitch = num(p.aimPitch, 0) * aimW;
    /* Working a machine: lean the whole spine chain over the panel. */
    const useK = this.poseW.use || 0;
    const usePitch = -13 * D2R * useK;
    const breath = Math.sin(this.time * 1.7) * 0.5 + 0.5;
    this._breath = breath;
    const chestPitch = -lean * 0.72 + pitch * 0.78 + usePitch + (breath - 0.5) * 1 * D2R;
    this._chestPitch = chestPitch;
    rig.q.spine.copy(lookQuat(torsoYaw * 0.35 - hipYaw * 0.35, -lean * 0.42 + pitch * 0.32 + usePitch * 0.55, -hipRoll * 0.25, _q3));
    rig.q.chest.copy(lookQuat(torsoYaw - hipYaw * 0.08, chestPitch, -hipRoll * 0.15, _q3));
    const headYawTotal = clamp(angDiff(p.yaw, p.aimYaw), -65 * D2R, 65 * D2R);
    const resYaw = clamp(headYawTotal - torsoYaw, -65 * D2R, 65 * D2R);
    const lookPitch = num(p.aimPitch, 0) * (0.35 + 0.65 * aimW);
    const resPitch = clamp(lookPitch - chestPitch, -65 * D2R, 65 * D2R);
    const headRoll = -12 * D2R * this.poseW.aim + Math.sin(this.phase) * 1 * D2R * move + num(p.flinch, 0) * 0.04;
    this._headRoll = headRoll;
    rig.q.neck.copy(lookQuat(torsoYaw + resYaw * 0.4, chestPitch + resPitch * 0.4, headRoll * 0.35, _q3));
    rig.q.head.copy(lookQuat(torsoYaw + resYaw, chestPitch + resPitch, headRoll, _q3));
    const jawOpen = 0.025 + 0.035 * move + 0.06 * num(p.hurt, 0);
    _q1.setFromAxisAngle(_axisX, jawOpen);
    rig.q.jaw.copy(rig.q.head).multiply(_q1);
  }

  _modelToWorld(x, y, z, out) {
    const p = this.player, c = Math.cos(p.yaw), s = Math.sin(p.yaw), sc = this.rig.scale || 1;
    return out.set(p.pos.x + (c * x + s * z) * sc, p.pos.y + y * sc, p.pos.z + (-s * x + c * z) * sc);
  }
  _worldToModel(x, y, z, out) {
    const p = this.player, c = Math.cos(p.yaw), s = Math.sin(p.yaw), sc = this.rig.scale || 1;
    const dx = (x - p.pos.x) / sc, dy = (y - p.pos.y) / sc, dz = (z - p.pos.z) / sc;
    return out.set(c * dx - s * dz, dy, s * dx + c * dz);
  }

  _poseLegs(dt) {
    const p = this.player, rig = this.rig;
    const dir = this.localDir;
    const stepLength = (this.gait === 'stand' || this.gait === 'air' || this.gait === 'climb') ? 0 : this.stride * this.duty;
    const weight = Math.sin(this.time * 0.55) * 0.5 + 0.5;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const upper = i === 0 ? 'thighL' : 'thighR';
      const lower = i === 0 ? 'shinL' : 'shinR';
      const foot = i === 0 ? 'footL' : 'footR';
      const toe = i === 0 ? 'toeL' : 'toeR';
      const fi = rig.boneIndex[foot];
      const bp = rig.bindPos[fi];
      const target = this.footTarget[i];
      const fp = ((this.cycle + i * 0.5) % 1 + 1) % 1;
      const prev = this.prevFootPhase[i];
      const moving = this.lastDistance > 0.00001 && (this.gait === 'walk' || this.gait === 'run' || this.gait === 'sprint' || this.gait === 'crouch');
      if (moving && fp < prev) { if (i === 0) this.footContactL = true; else this.footContactR = true; }
      this.prevFootPhase[i] = fp;
      let stance = fp < this.duty;
      let s = stance ? fp / Math.max(0.001, this.duty) : (fp - this.duty) / Math.max(0.001, 1 - this.duty);
      s = clamp(s, 0, 1);
      let offset = 0, arc = 0, pitch = 0, swing = 0;
      if (this.gait !== 'stand' && this.gait !== 'air' && this.gait !== 'climb') {
        if (stance) {
          offset = stepLength * (0.5 - s);
          const heel = smoothstep(0.7, 1, s);
          arc = heel * (this.gait === 'walk' || this.gait === 'crouch' ? 0.05 : 0.09);
          pitch = 45 * D2R * heel;
        } else {
          swing = Math.sin(Math.PI * s);
          offset = stepLength * (-0.5 + smoothstep(0, 1, s));
          arc = (this.gait === 'sprint' ? 0.32 : (this.gait === 'run' ? 0.20 : 0.08)) * swing;
          pitch = -18 * D2R * smoothstep(0.65, 1, s);
        }
      }
      target.set(bp.x + dir.x * offset + side * 0.006 * Math.sin(this.phase) * this.moveFactor, bp.y + arc, bp.z + dir.z * offset);
      if (p.mode === 'ground' && this.G.physics && typeof this.G.physics.supportY === 'function') {
        this._modelToWorld(target.x, target.y, target.z, this._footWorld);
        const sy = this.G.physics.supportY(this._footWorld.x, this._footWorld.z, p.pos.y + 0.7, 0.13);
        const off = isFinite(sy) ? clamp(sy - p.pos.y, -0.35, 0.35) : 0;
        this.footGround[i] = damp(this.footGround[i], off, 12, dt);
      } else this.footGround[i] = damp(this.footGround[i], 0, 12, dt);
      target.y += this.footGround[i];
      if (this.standK > 0.001) {
        this._restTarget.set(bp.x, bp.y + this.footGround[i] - (i === 0 ? (1 - weight) * 0.006 : weight * 0.006), bp.z);
        target.lerp(this._restTarget, this.standK);
        pitch *= 1 - this.standK;
      }
      if (this.airK > 0.001) {
        this._restTarget.set(bp.x + side * 0.02, bp.y + 0.16 + i * 0.055, bp.z + (i === 0 ? 0.14 : -0.08));
        target.lerp(this._restTarget, this.airK);
        pitch = lerp(pitch, -10 * D2R, this.airK);
      }
      if (p.mode === 'climb' && this.climbK > 0.001) {
        let k = 0;
        if (p.ladder) {
          const mv = num(p.ladder.move, 0);
          const step = Math.sin(this.time * 5 + i * Math.PI) * 0.11 * Math.abs(mv);
          this._climbTarget.set(bp.x, bp.y + 0.08 + step, bp.z + 0.08 + step * 0.4);
        } else if (p.climb) {
          k = clamp(p.climb.t / p.climb.dur, 0, 1);
          const sw = Math.sin(Math.PI * k);
          if (p.climb.type === 'vault') this._climbTarget.set(bp.x + side * 0.01, bp.y + 0.18 * sw, bp.z + (i === 0 ? 0.16 : -0.12) + sw * 0.08);
          else this._climbTarget.set(bp.x, bp.y + (i === 0 ? 0.16 : 0.08) * sw + 0.08 * k, bp.z + (i === 0 ? 0.12 : -0.08) * sw);
        } else this._climbTarget.copy(target);
        target.lerp(this._climbTarget, this.climbK);
        pitch = lerp(pitch, -8 * D2R, this.climbK);
      }
      if (this.standK > 0.5 && p.turnInPlace) {
        this.turnPhase += dt * 2.4;
        const f = ((this.turnPhase + i * 0.5) % 1 + 1) % 1;
        const sign = angDiff(p.yaw, p.aimYaw) >= 0 ? 1 : -1;
        target.z += Math.sin(Math.PI * f) * 0.075 * sign;
        target.y += Math.sin(Math.PI * f) * 0.035;
        pitch += Math.sin(Math.PI * f) * -8 * D2R;
      }
      let footYaw = Math.atan2(dir.x, dir.z) + side * 5 * D2R;
      if (this.standK > 0.5) footYaw = lerp(footYaw, side * 5 * D2R, this.standK);
      const footRoll = Math.sin(this.phase + i * Math.PI) * 1.5 * D2R * this.moveFactor;
      this.footQuat[i].copy(lookQuat(footYaw, -pitch, footRoll, _q3));
      this.footPitch[i] = pitch;
      const pole = _v1.set(side * 0.08, 0, 1);
      if (swing > 0) pole.y = 0.16 * swing;
      if (p.crouch) pole.y += 0.08 * this.crouchK;
      ik2(rig, upper, lower, foot, target, pole, { endQ: this.footQuat[i], stretch: 1.015 });
      const toeBend = -pitch * 0.7 + (stance ? 0 : 0.08);
      _q1.setFromAxisAngle(_axisX, toeBend);
      rig.q[toe].copy(rig.q[foot]).multiply(_q1);
    }
    this.groundComp = damp(this.groundComp, (this.footGround[0] + this.footGround[1]) * 0.5, 8, dt);
  }

  _updateChestFrame() {
    const rig = this.rig, p = this.player;
    posOf(rig, 'chest', this._chestPos);
    modelQuat(rig, 'chest', this._chestQ);
    this._chestRight.set(1, 0, 0).applyQuaternion(this._chestQ);
    this._chestUp.set(0, 1, 0).applyQuaternion(this._chestQ);
    this._chestForward.set(0, 0, 1).applyQuaternion(this._chestQ);
    posOf(rig, 'head', this._headBonePos);
    modelQuat(rig, 'head', this._headBoneQ);
    this._eyePos.set(0, 0.105, 0.055).applyQuaternion(this._headBoneQ).add(this._headBonePos);
    posOf(rig, 'upperArmR', this._shoulderR);
    posOf(rig, 'upperArmL', this._shoulderL);
    const a = angDiff(p.yaw, p.aimYaw), cp = Math.cos(num(p.aimPitch, 0));
    this._aimDir.set(Math.sin(a) * cp, Math.sin(num(p.aimPitch, 0)), Math.cos(a) * cp);
    if (this._aimDir.lengthSq() < 1e-8) this._aimDir.set(0, 0, 1); else this._aimDir.normalize();
  }

  _placeChest(outPos, outQuat, offset, forward) {
    outPos.copy(offset).applyQuaternion(this._chestQ).add(this._chestPos);
    quatFromForwardUp(forward, this._chestUp, outQuat);
  }
  _samplePose(name, outPos, outQuat) {
    const p = this.player, W = this.G.weapons;
    if (name === 'ready') {
      this._spOffset.set(this.weaponId === 'pistol' ? -0.16 : -0.10, -0.23, this.weaponId === 'pistol' ? 0.12 : 0.18);
      this._spForward.set(0.30, -0.25, 0.92).normalize();
      this._placeChest(outPos, outQuat, this._spOffset, this._spForward);
    } else if (name === 'hip') {
      this._spOffset.set(-0.17, -0.18, 0.12);
      this._placeChest(outPos, outQuat, this._spOffset, this._aimDir);
    } else if (name === 'aim') {
      quatFromForwardUp(this._aimDir, this._chestUp, outQuat);
      this._socketLocal('sight', this._spVec);
      outPos.copy(this._eyePos).sub(this._spVec.applyQuaternion(outQuat));
      if (this.weaponId !== 'pistol') {
        this._socketLocal('stock', this._spVec2);
        this._spVec2.applyQuaternion(outQuat);
        this._spVec3.copy(this._shoulderR).addScaledVector(this._chestUp, 0.035).sub(this._spVec2);
        outPos.lerp(this._spVec3, 0.28);
      } else outPos.addScaledVector(this._chestRight, -0.025);
    } else if (name === 'sprint') {
      const sw = Math.sin(this.phase) * 0.045 * this.moveFactor;
      this._spOffset.set(0.02 + sw, -0.12 + Math.abs(sw) * 0.3, 0.25);
      this._spForward.set(-0.45, 0.28, 0.85).normalize();
      this._placeChest(outPos, outQuat, this._spOffset, this._spForward);
    } else if (name === 'reload') {
      const base = p.aiming ? 'aim' : 'ready';
      this._samplePose(base, this._basePos, this._baseQuat);
      outPos.copy(this._basePos); outQuat.copy(this._baseQuat);
      const t = clamp(num(W && W.reloadT, 0), 0, 1);
      if (this.weaponId === 'rifle') {
        outQuat.multiply(_q1.setFromAxisAngle(_axisY, 0.61));
        outQuat.multiply(_q2.setFromAxisAngle(_axisX, -0.25));
        outPos.addScaledVector(this._chestUp, -0.08).addScaledVector(this._chestRight, 0.04 * Math.sin(t * Math.PI));
      } else if (this.weaponId === 'shotgun') {
        outQuat.multiply(_q1.setFromAxisAngle(_axisY, 0.28));
        outPos.addScaledVector(this._chestUp, -0.12).addScaledVector(this._chestRight, 0.08);
      } else {
        outPos.addScaledVector(this._chestUp, -0.25).addScaledVector(this._chestRight, -0.08);
        outQuat.multiply(_q1.setFromAxisAngle(_axisX, 0.35));
      }
    } else if (name === 'switch') {
      const base = p.aiming ? 'aim' : 'ready';
      this._samplePose(base, this._basePos, this._baseQuat);
      outPos.copy(this._basePos); outQuat.copy(this._baseQuat);
      const k = smoothstep(0, 1, clamp(num(W && W.switchT, 0), 0, 1));
      outPos.addScaledVector(this._chestUp, -0.35 * (1 - k));
      outQuat.multiply(_q1.setFromAxisAngle(_axisX, 0.5 * (1 - k)));
    } else if (name === 'carry') {
      this._spOffset.set(-0.20, -0.28, 0.10);
      this._spForward.set(0, -0.25, 0.97).normalize();
      this._placeChest(outPos, outQuat, this._spOffset, this._spForward);
    } else if (name === 'grenade') {
      this._spOffset.set(-0.15, -0.30, 0.10);
      this._spForward.set(0.1, -0.65, 0.75).normalize();
      this._placeChest(outPos, outQuat, this._spOffset, this._spForward);
    } else if (name === 'melee') {
      const k = clamp(num(p.meleeT, 0) / 0.55, 0, 1);
      const a = (k - 0.2) * 2.5;
      this._spOffset.set(-0.25, -0.20, 0.25);
      this._spForward.set(Math.sin(a) * 0.8, -0.15 + Math.sin(k * Math.PI) * 0.3, Math.cos(a)).normalize();
      this._placeChest(outPos, outQuat, this._spOffset, this._spForward);
    } else if (name === 'climb') {
      this._spOffset.set(0, -0.35, -0.10);
      this._spForward.set(0, -0.8, 0.6).normalize();
      this._placeChest(outPos, outQuat, this._spOffset, this._spForward);
    } else if (name === 'heal') {
      const k = clamp(num(p.healT, 0) / 2.2, 0, 1);
      this._spOffset.set(-0.20, -0.35 + Math.sin(k * Math.PI) * 0.03, 0.05);
      this._spForward.set(0.1, -0.75, 0.65).normalize();
      this._placeChest(outPos, outQuat, this._spOffset, this._spForward);
    } else if (name === 'use') {
      /* Both hands on a machine panel. The rifle is parked at the hip
         (right-hand override below) and the chest faces the work point. */
      const u = this.useTarget;
      if (u && isFinite(u.x + u.y + u.z)) {
        this._useAim.set(u.x - this._chestPos.x, u.y - this._chestPos.y, u.z - this._chestPos.z);
        if (this._useAim.lengthSq() < 1e-8) this._useAim.set(0, -0.2, 1);
        else this._useAim.normalize();
      } else this._useAim.set(0, -0.2, 1);
      quatFromForwardUp(this._useAim, this._chestUp, outQuat);
      this._spOffset.set(-0.02, -0.24, 0.14);
      outPos.copy(this._spOffset).applyQuaternion(outQuat).add(this._chestPos);
    } else {
      outPos.copy(this._chestPos); outQuat.identity();
    }
  }

  _computeWeaponTarget() {
    this._accPos.set(0, 0, 0);
    this._accQuat.set(0, 0, 0, 0);
    let sum = 0;
    for (let i = 0; i < POSE_NAMES.length; i++) {
      const n = POSE_NAMES[i], w = this.poseW[n];
      if (w < 0.0001) continue;
      this._samplePose(n, this._samplePos, this._sampleQuat);
      const sign = this._accQuat.lengthSq() > 1e-8 && this._accQuat.dot(this._sampleQuat) < 0 ? -1 : 1;
      this._accPos.addScaledVector(this._samplePos, w);
      this._accQuat.x += this._sampleQuat.x * w * sign;
      this._accQuat.y += this._sampleQuat.y * w * sign;
      this._accQuat.z += this._sampleQuat.z * w * sign;
      this._accQuat.w += this._sampleQuat.w * w * sign;
      sum += w;
    }
    if (sum <= 0) { this._samplePose('ready', this._accPos, this._accQuat); sum = 1; }
    else this._accPos.multiplyScalar(1 / sum);
    if (this._accQuat.lengthSq() < 1e-8) this._accQuat.identity(); else this._accQuat.normalize();
    if (!isFinite(this._accPos.x + this._accPos.y + this._accPos.z)) this._accPos.copy(this._chestPos);
  }

  _updateWeapon(dt) {
    this._computeWeaponTarget();
    if (!this._initialized || this._snapWeapon) { this.weaponPosSpring.set(this._accPos); this.weaponQuatSpring.set(this._accQuat); }
    this._snapWeapon = false;
    this.weaponPosSpring.to(this._accPos, dt);
    this.weaponQuatSpring.to(this._accQuat, dt);
    const p = this.player;
    const lookX = clamp(-num(p.lookVelYaw, 0) * 0.004, -0.04, 0.04);
    const lookY = clamp(num(p.lookVelPitch, 0) * 0.003, -0.03, 0.03);
    const bob = Math.sin(this.phase * 2) * 0.006 * this.moveFactor;
    this._swayTarget.set(lookX + bob * 0.3, lookY + bob, 0);
    this.swaySpring.to(this._swayTarget, dt);
    this._weaponPos.copy(this.weaponPosSpring.value).add(this.swaySpring.value);
    this._weaponQuat.copy(this.weaponQuatSpring.value);
    const kick = this.recoilKick.value;
    if (Math.abs(kick) > 1e-7) this._weaponPos.addScaledVector(this._aimDir, -kick);
    const rise = this.recoilPitch.value;
    if (Math.abs(rise) > 1e-7) this._weaponQuat.multiply(_q1.setFromAxisAngle(_axisX, -rise));
    if (!isFinite(this._weaponPos.x + this._weaponPos.y + this._weaponPos.z)) this._weaponPos.copy(this._chestPos);
    this._weaponQuat.normalize();
    this.weaponRoot.position.copy(this._weaponPos);
    this.weaponRoot.quaternion.copy(this._weaponQuat);
    this.weaponRoot.updateMatrix();
    this._weaponMatrix.compose(this.weaponRoot.position, this.weaponRoot.quaternion, _one);
    const slungMode = p.mode === 'climb';
    this.weaponRoot.visible = !slungMode && !this.bodyHidden;
    for (let i = 0; i < WEAPON_IDS.length; i++) {
      const id = WEAPON_IDS[i];
      const g = this.weaponGroups[id];
      if (g) g.visible = !slungMode && id === this.weaponId;
      const sg = this.slungGroups[id];
      if (sg) sg.visible = !this.bodyHidden && (slungMode ? id === this.weaponId : id !== this.weaponId);
    }
    this.slungRoot.visible = !this.bodyHidden;
  }

  _socketLocal(name, out) {
    const m = this.weaponModel;
    const s = m && m.sockets && m.sockets[name];
    if (s && s.pos && s.pos.length >= 3) return out.fromArray(s.pos);
    const d = DEFAULT_SOCKETS[name];
    if (d) return out.fromArray(d);
    return out.set(0, 0, 0);
  }
  _socketModel(name, out) {
    this._socketLocal(name, out);
    return out.applyMatrix4(this._weaponMatrix);
  }
  _soldierGrip(side) {
    const e = this.model && this.model.extra;
    if (!e || !e.grip) return null;
    return e.grip[side] || e.grip[side.toLowerCase()] || null;
  }
  _weaponAxis(side, out) {
    const e = this.weaponModel && this.weaponModel.extra;
    const key = side === 'L' ? 'gripLAxis' : 'gripRAxis';
    if (e && e[key]) { vecFrom(e[key], out); return out; }
    return out.set(0, 1, 0);
  }
  _weaponPalm(side, out) {
    const e = this.weaponModel && this.weaponModel.extra;
    const key = side === 'L' ? 'gripLPalm' : 'gripRPalm';
    if (e && e[key]) { vecFrom(e[key], out); return out; }
    return out.set(side === 'L' ? -1 : 1, 0, 0);
  }
  _gripQuat(side, out) {
    if (!this.weaponModel) return out.identity();
    const g = this._soldierGrip(side);
    this._weaponAxis(side, _v1).applyQuaternion(this.weaponRoot.quaternion);
    _v2.set(0, 0, 1).applyQuaternion(this.weaponRoot.quaternion);
    this._weaponPalm(side, _v3).applyQuaternion(this.weaponRoot.quaternion);
    if (g && (g.axis || g.forward || g.palm)) {
      vecFrom(g.axis, _v4); vecFrom(g.forward, _v5); vecFrom(g.palm, _v6);
      if (_v4.lengthSq() < 1e-8) _v4.set(0, 1, 0);
      if (_v5.lengthSq() < 1e-8) _v5.set(0, 0, 1);
      if (_v6.lengthSq() < 1e-8) _v6.set(side === 'L' ? -1 : 1, 0, 0);
      return mapBasis(_v4, _v5, _v6, _v1, _v2, _v3, out);
    }
    const ei = this.rig.boneIndex[side === 'L' ? 'fingersL' : 'fingersR'];
    const hi = this.rig.boneIndex[side === 'L' ? 'handL' : 'handR'];
    if (ei !== undefined && hi !== undefined) {
      _v4.copy(this.rig.bindLocal[ei]).normalize();
      _v5.set(0, 0, 1);
      _v6.set(side === 'L' ? -1 : 1, 0, 0);
      return frameQuat(_v4, _v6, _v1, _v3, out);
    }
    return out.identity();
  }
  _gripTarget(side, out) {
    if (!this.weaponModel) {
      out.copy(this._chestPos).addScaledVector(this._chestRight, side === 'L' ? 0.12 : -0.12).addScaledVector(this._chestUp, -0.15).addScaledVector(this._chestForward, 0.15);
      return out;
    }
    this._socketModel(side === 'L' ? 'gripL' : 'gripR', out);
    const g = this._soldierGrip(side);
    if (g && g.center) {
      const ei = this.rig.boneIndex[side === 'L' ? 'handL' : 'handR'];
      if (ei !== undefined) {
        vecFrom(g.center, _v1);
        _v1.sub(this.rig.bindPos[ei]).applyQuaternion(this._handQ[side]);
        out.sub(_v1);
      }
    }
    return out;
  }

  _setupClavicles() {
    const rig = this.rig;
    this._socketModel('gripR', _v1);
    this._socketModel('gripL', _v2);
    posOf(rig, 'upperArmR', _v3);
    posOf(rig, 'upperArmL', _v4);
    const reachR = _v3.distanceTo(_v1), reachL = _v4.distanceTo(_v2);
    const raiseR = clamp(smoothstep(0.42, 0.85, reachR) * 25 * D2R + this.poseW.aim * 2 * D2R, 0, 25 * D2R);
    const raiseL = clamp(smoothstep(0.42, 0.85, reachL) * 25 * D2R + this.poseW.aim * 2 * D2R, 0, 25 * D2R);
    const proR = smoothstep(0.5, 0.9, reachR) * 10 * D2R, proL = smoothstep(0.5, 0.9, reachL) * 10 * D2R;
    rig.q.clavR.copy(this._chestQ).multiply(_q1.setFromAxisAngle(_axisZ, -raiseR)).multiply(_q2.setFromAxisAngle(_axisY, -proR));
    rig.q.clavL.copy(this._chestQ).multiply(_q1.setFromAxisAngle(_axisZ, raiseL)).multiply(_q2.setFromAxisAngle(_axisY, proL));
    if (!rig.off.clavR) rig.off.clavR = new THREE.Vector3();
    if (!rig.off.clavL) rig.off.clavL = new THREE.Vector3();
    rig.off.clavR.set(0, this._breath * 0.003, 0);
    rig.off.clavL.set(0, this._breath * 0.003, 0);
  }

  _climbHandTarget(side, out) {
    const p = this.player;
    const sign = side === 'L' ? 1 : -1;
    if (p.ladder) {
      out.set(sign * 0.2, 1.25 + Math.sin(this.time * 5 + (side === 'L' ? 0 : Math.PI)) * 0.06, 0.28);
      return out;
    }
    if (p.climb && p.climb.ledge) {
      const l = p.climb.ledge;
      const ex = l.x + num(l.nx, 0) * 0.35, ey = l.y + 0.04, ez = l.z + num(l.nz, 0) * 0.35;
      const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
      this._worldToModel(ex + c * sign * 0.18, ey, ez - s * sign * 0.18, out);
      return out;
    }
    out.set(sign * 0.2, 1.25, 0.3);
    return out;
  }
  _reloadLeftTarget(out) {
    const W = this.G.weapons, t = clamp(num(W && W.reloadT, 0), 0, 1);
    this._socketModel('gripL', _v1);
    if (this.weaponId === 'rifle') {
      this._socketModel('mag', _v2);
      this._spVec.copy(this._chestPos).addScaledVector(this._chestRight, 0.12).addScaledVector(this._chestUp, -0.28).addScaledVector(this._chestForward, 0.05);
      if (t < 0.16) out.copy(_v1).lerp(_v2, smoothstep(0, 0.16, t));
      else if (t < 0.34) out.copy(_v2).lerp(this._spVec, smoothstep(0.16, 0.34, t));
      else if (t < 0.52) out.copy(this._spVec).lerp(_v2, smoothstep(0.34, 0.52, t));
      else if (t < 0.72) {
        out.copy(_v2);
        out.addScaledVector(this._chestUp, -0.035 * Math.sin((t - 0.52) / 0.2 * Math.PI));
      } else {
        this._socketModel('eject', _v3);
        out.copy(_v2).lerp(_v3, smoothstep(0.72, 0.9, t));
      }
    } else if (this.weaponId === 'shotgun') {
      this._socketModel('eject', _v2);
      this._spVec.copy(this._chestPos).addScaledVector(this._chestRight, 0.22).addScaledVector(this._chestUp, -0.12).addScaledVector(this._chestForward, 0.12);
      if (t < 0.78) {
        const f = (t / 0.78 * 3) % 1;
        out.copy(this._spVec).lerp(_v2, Math.sin(Math.PI * f));
      } else {
        this._socketModel('gripL', _v3);
        out.copy(_v3).addScaledVector(this._aimDir, -0.09 * Math.sin((t - 0.78) / 0.22 * Math.PI));
      }
    } else {
      this._spVec.copy(this._chestPos).addScaledVector(this._chestRight, -0.18).addScaledVector(this._chestUp, -0.38);
      this._socketModel('mag', _v2);
      if (t < 0.35) out.copy(_v1).lerp(this._spVec, smoothstep(0, 0.35, t));
      else if (t < 0.65) out.copy(this._spVec).lerp(_v2, smoothstep(0.35, 0.65, t));
      else { this._socketModel('eject', _v3); out.copy(_v2).lerp(_v3, smoothstep(0.65, 0.9, t)); }
    }
    return out;
  }
  _prepareHandOverrides() {
    const p = this.player, W = this.G.weapons;
    this._leftOverride = false; this._rightOverride = false;
    if (this.useTarget && this.poseW.use > 0.02) {
      /* Panel work: both palms on the machine 0.45 m forward of the chest at
         0.95 m, right hand 0.13 m right of the left. The rifle stays at the
         hip because the right hand no longer solves to its grip. */
      const u = this.useTarget;
      const a = Math.atan2(this._useAim.x, this._useAim.z);
      const fx = Math.sin(a), fz = Math.cos(a);
      const rx = Math.cos(a), rz = -Math.sin(a);
      const px = p.pos.x + fx * 0.45, pz = p.pos.z + fz * 0.45;
      const py = 0.95;
      this._leftTarget.set(px - rx * 0.065, py, pz - rz * 0.065);
      this._rightTarget.set(px + rx * 0.065, py + 0.02, pz + rz * 0.065);
      this._leftOverride = this._rightOverride = true;
      return;
    }
    if (p.mode === 'climb') {
      this._climbHandTarget('L', this._leftTarget); this._climbHandTarget('R', this._rightTarget);
      this._leftOverride = this._rightOverride = true;
      return;
    }
    if (p.healing) {
      posOf(this.rig, 'forearmR', this._leftTarget);
      this._leftTarget.addScaledVector(this._chestRight, -0.03).addScaledVector(this._chestUp, 0.02);
      this._leftOverride = true;
    } else if (p.grenadeActive) {
      this._socketModel('gripL', this._leftTarget);
      const k = clamp(p.grenadeT / 0.85, 0, 1);
      this._leftTarget.addScaledVector(this._chestUp, 0.04 + Math.sin(k * Math.PI) * 0.18).addScaledVector(this._chestForward, Math.sin(k * Math.PI) * 0.16);
      this._leftOverride = true;
    } else if (p.carrying) {
      posOf(this.rig, 'upperArmL', this._leftTarget);
      this._leftTarget.addScaledVector(this._chestUp, 0.12).addScaledVector(this._chestForward, 0.08);
      if (p.putdown) this._leftTarget.addScaledVector(this._chestUp, -0.25);
      this._leftOverride = true;
    } else if (W && W.reloading) {
      this._reloadLeftTarget(this._leftTarget);
      this._leftOverride = true;
    } else if (this.pumpT > 0 && this.weaponId === 'shotgun') {
      this._socketModel('gripL', this._leftTarget);
      const f = 1 - this.pumpT / 0.38;
      this._leftTarget.addScaledVector(this._aimDir, -0.09 * Math.sin(f * Math.PI * 2));
      this._leftOverride = true;
    }
  }

  _solveArm(side) {
    const rig = this.rig;
    const isL = side === 'L';
    const upper = isL ? 'upperArmL' : 'upperArmR';
    const lower = isL ? 'forearmL' : 'forearmR';
    const end = isL ? 'handL' : 'handR';
    const target = this._handTarget;
    if (isL && this._leftOverride) target.copy(this._leftTarget);
    else if (!isL && this._rightOverride) target.copy(this._rightTarget);
    else this._gripTarget(side, target);
    const q = this._gripQuat(side, this._handQ[side]);
    const pole = isL ? this._poleL : this._poleR;
    if (this.player.mode === 'climb') pole.set(isL ? 0.2 : -0.2, -0.3, 0.8);
    else pole.set(isL ? 0.35 : -0.55, -0.9, -0.12);
    ik2(rig, upper, lower, end, target, pole, { endQ: q, stretch: 1.02 });
  }
  _solveArms(dt) {
    this._setupClavicles();
    this._prepareHandOverrides();
    this._solveArm('R');
    this._solveArm('L');
    const curl = 0.28 + 0.2 * this.poseW.aim + (this.G.weapons && this.G.weapons.reloading ? 0.15 : 0);
    _q1.setFromAxisAngle(_axisX, curl);
    this.rig.q.fingersR.copy(this._handQ.R).multiply(_q1);
    this.rig.q.fingersL.copy(this._handQ.L).multiply(_q1);
  }

  /* Demo hook: while `pt` (world space) is set the soldier faces it, leans in
     and puts both hands on it. Pass null to release. */
  setUseTarget(pt) {
    if (pt && isFinite(pt.x + pt.y + pt.z)) {
      if (!this.useTarget) this.useTarget = new THREE.Vector3();
      this.useTarget.copy(pt);
      const p = this.player;
      p.aimYaw = Math.atan2(pt.x - p.pos.x, pt.z - p.pos.z);
      p.aimPitch = clamp(Math.atan2(pt.y - (p.pos.y + 1.35), Math.hypot(pt.x - p.pos.x, pt.z - p.pos.z)), -0.6, 0.6);
      p.aiming = false;
      p.firing = false;
    } else {
      this.useTarget = null;
    }
    return this;
  }

  _finalizeBones() {
    const rig = this.rig;
    for (const n in rig.q) {
      const q = rig.q[n];
      if (!isFinite(q.x + q.y + q.z + q.w)) q.identity();
    }
    if (!isFinite(rig.hipsPos.x + rig.hipsPos.y + rig.hipsPos.z)) rig.hipsPos.copy(rig.bindPos[0]);
  }

  setBodyHidden(hidden) {
    /* Demo and cine shots: never hide the body. The old threshold hid the
       soldier whenever the camera came within ~0.7 m, which in a cine shot
       left only the rifle floating in the air. */
    if (this.keepVisible) hidden = false;
    this.bodyHidden = !!hidden;
    for (let i = 0; i < this.rig.meshes.length; i++) this.rig.meshes[i].visible = !hidden && i === this.rig.lod;
    this.slungRoot.visible = !hidden;
    /* The held weapon is hidden together with the body: a floating rifle with
       no soldier behind it is the single worst read in the game. */
    this.weaponRoot.visible = !hidden && this.weaponRoot.visible;
  }
  flashlightWorld(out) {
    const m = this.weaponModel;
    if (m && m.sockets && this.weaponRoot.visible) {
      const s = m.sockets.flash || m.sockets.muzzle;
      if (s && s.pos) {
        out.fromArray(s.pos).applyMatrix4(this.weaponRoot.matrixWorld);
        if (!m.sockets.flash) out.y -= 0.035;
        return out;
      }
    }
    this.rig.bonePos('chest', out);
    out.y += 0.1;
    return out;
  }
  muzzleWorld(out) {
    if (this.weaponModel && this.weaponModel.sockets && this.weaponModel.sockets.muzzle) {
      out.fromArray(this.weaponModel.sockets.muzzle.pos).applyMatrix4(this.weaponRoot.matrixWorld);
      return out;
    }
    return this.rig.bonePos('chest', out);
  }
  dispose() {
    if (this.weaponRoot.parent) this.weaponRoot.parent.remove(this.weaponRoot);
    if (this.slungRoot.parent) this.slungRoot.parent.remove(this.slungRoot);
  }
}
