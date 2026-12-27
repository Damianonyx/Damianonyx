import * as THREE from '../../vendor/three.module.js';
import { clamp } from '../core/math.js';

// ---------------------------------------------------------------------------
// scratch
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3(), _v8 = new THREE.Vector3(), _v9 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _one = new THREE.Vector3(1, 1, 1);
const _chain = new Int16Array(32);
const _pv = new THREE.Vector3();

const ARM_POLE = new THREE.Vector3(0, 0, -1);
const LEG_POLE = new THREE.Vector3(0, 0, 1);

const _fx = new THREE.Vector3(), _fy = new THREE.Vector3(), _fz = new THREE.Vector3();
const _gx = new THREE.Vector3(), _gy = new THREE.Vector3(), _gz = new THREE.Vector3();
const _mBind = new THREE.Matrix4(), _mPose = new THREE.Matrix4(), _mRes = new THREE.Matrix4();

const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);

// ---------------------------------------------------------------------------
// posOf — model-space position of a bone head, walking the chain with rig.q
// and rig.hipsPos.  Does not require solve().
// ---------------------------------------------------------------------------
export function posOf(rig, name, out) {
  const idx = rig.boneIndex[name];
  if (idx === undefined) return out.set(0, 0, 0);
  let n = 0, i = idx;
  while (i >= 0 && n < 32) { _chain[n++] = i; i = rig.parents[i]; }
  _m1.identity();
  for (let k = n - 1; k >= 0; k--) {
    const bi = _chain[k];
    const bname = rig.names[bi];
    const p = rig.parents[bi];
    _q1.copy(rig.q[bname]);
    if (p >= 0) { _q2.copy(rig.q[rig.names[p]]).invert(); _q1.premultiply(_q2); }
    _pv.copy(p < 0 ? rig.hipsPos : rig.bindLocal[bi]);
    const o = rig.off[bname];
    if (o) _pv.add(o);
    const s = rig.boneScale[bname];
    if (s === undefined) _m2.compose(_pv, _q1, _one);
    else _m2.compose(_pv, _q1, _v9.setScalar(s));
    _m1.multiply(_m2);
  }
  return out.setFromMatrixPosition(_m1);
}

// ---------------------------------------------------------------------------
// aimQuat — shortest-arc rotation from fromDir to toDir.
// ---------------------------------------------------------------------------
export function aimQuat(fromDir, toDir, out) {
  _v1.copy(fromDir).normalize();
  _v2.copy(toDir).normalize();
  const d = _v1.dot(_v2);
  if (d > 0.999999) return out.identity();
  if (d < -0.999999) {
    _v3.set(1, 0, 0);
    if (Math.abs(_v1.x) > 0.9) _v3.set(0, 1, 0);
    _v3.crossVectors(_v1, _v3).normalize();
    return out.setFromAxisAngle(_v3, Math.PI);
  }
  _v3.crossVectors(_v1, _v2);
  return out.set(_v3.x, _v3.y, _v3.z, 1 + d).normalize();
}

// ---------------------------------------------------------------------------
// lookQuat — model-space yaw/pitch/roll.  Forward is +Z, pitch up is positive
// about -X, roll about +Z.  Result = Ry(yaw) * Rx(-pitch) * Rz(roll).
// ---------------------------------------------------------------------------
export function lookQuat(yaw, pitch, roll, out) {
  out.setFromAxisAngle(_axisY, yaw);
  _q1.setFromAxisAngle(_axisX, -pitch);
  out.multiply(_q1);
  _q2.setFromAxisAngle(_axisZ, roll);
  out.multiply(_q2);
  return out;
}

// ---------------------------------------------------------------------------
// frameQuat — rotation mapping the bind frame (bindDir, bindPole) to the posed
// frame (posedDir, posedPole).  x = dir, y = pole perpendicular to dir,
// z = x cross y.  q = posedFrame * inverse(bindFrame).
// ---------------------------------------------------------------------------
export function frameQuat(bindDir, bindPole, posedDir, posedPole, out) {
  _fx.copy(bindDir).normalize();
  _fy.copy(bindPole).addScaledVector(_fx, -bindPole.dot(_fx));
  if (_fy.lengthSq() < 1e-10) {
    _fy.set(0, 1, 0).addScaledVector(_fx, -_fx.y);
    if (_fy.lengthSq() < 1e-10) _fy.set(1, 0, 0).addScaledVector(_fx, -_fx.x);
  }
  _fy.normalize();
  _fz.crossVectors(_fx, _fy);
  _mBind.makeBasis(_fx, _fy, _fz);

  _gx.copy(posedDir).normalize();
  _gy.copy(posedPole).addScaledVector(_gx, -posedPole.dot(_gx));
  if (_gy.lengthSq() < 1e-10) {
    _gy.set(0, 1, 0).addScaledVector(_gx, -_gx.y);
    if (_gy.lengthSq() < 1e-10) _gy.set(1, 0, 0).addScaledVector(_gx, -_gx.x);
  }
  _gy.normalize();
  _gz.crossVectors(_gx, _gy);
  _mPose.makeBasis(_gx, _gy, _gz);

  _mBind.transpose();
  _mRes.multiplyMatrices(_mPose, _mBind);
  out.setFromRotationMatrix(_mRes);
  return out;
}

function bindPoleFor(name) {
  if (name.startsWith('thigh') || name.startsWith('shin') || name.startsWith('foot') || name.startsWith('toe')) return LEG_POLE;
  return ARM_POLE;
}

// ---------------------------------------------------------------------------
// ik2 — two bone IK in model space.
//   rig.q[upper], rig.q[lower] are written as absolute model-space rotations.
//   target / pole are model-space.  endQ (optional) is written to rig.q[end].
// ---------------------------------------------------------------------------
export function ik2(rig, upper, lower, end, target, pole, opts) {
  opts = opts || {};
  const ui = rig.boneIndex[upper], li = rig.boneIndex[lower], ei = rig.boneIndex[end];
  if (ui === undefined || li === undefined || ei === undefined) return rig;
  const l1 = rig.bindLocal[li].length();
  const l2 = rig.bindLocal[ei].length();
  const full = l1 + l2;
  if (full < 1e-6) return rig;

  posOf(rig, upper, _v1);                       // upper joint (root of chain)
  _v2.subVectors(target, _v1);                  // root -> target
  let d = _v2.length();
  if (d < 1e-6) { _v2.set(0, 0, 1); d = 1e-6; } else _v2.multiplyScalar(1 / d);

  const stretch = opts.stretch === undefined ? 1.0 : opts.stretch;
  let s = 1, dEff = d;
  const maxReach = full * 0.998;
  if (d > maxReach) {
    if (stretch > 1.0) { s = Math.min(stretch, d / full); dEff = d / s; }
    else dEff = maxReach;
  }
  const minReach = Math.abs(l1 - l2) + 1e-4;
  if (dEff < minReach) dEff = minReach;

  const cosA = clamp((l1 * l1 + dEff * dEff - l2 * l2) / (2 * l1 * dEff), -1, 1);
  const alpha = Math.acos(cosA);

  _v3.copy(pole).addScaledVector(_v2, -pole.dot(_v2));
  if (_v3.lengthSq() < 1e-8) {
    _v3.set(0, 1, 0).addScaledVector(_v2, -_v2.y);
    if (_v3.lengthSq() < 1e-8) _v3.set(1, 0, 0).addScaledVector(_v2, -_v2.x);
  }
  _v3.normalize();

  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  _v4.copy(_v2).multiplyScalar(ca).addScaledVector(_v3, sa);   // upper segment dir
  _v5.copy(_v1).addScaledVector(_v4, l1);                      // joint position
  _v6.subVectors(target, _v5);                                 // lower segment dir
  if (_v6.lengthSq() < 1e-12) _v6.copy(_v4); else _v6.normalize();

  _v7.copy(rig.bindLocal[li]).normalize();   // bind upper dir
  _v8.copy(rig.bindLocal[ei]).normalize();   // bind lower dir
  const bindPole = opts.bindPole || bindPoleFor(upper);

  frameQuat(_v7, bindPole, _v4, pole, _q1);
  rig.q[upper].copy(_q1);
  frameQuat(_v8, bindPole, _v6, pole, _q2);
  rig.q[lower].copy(_q2);

  if (s !== 1) rig._ikStretch[upper] = s;
  else delete rig._ikStretch[upper];

  if (opts.endQ) rig.q[end].copy(opts.endQ);
  return rig;
}

// ---------------------------------------------------------------------------
// Springs — exact damped-harmonic solution, frame-rate independent.
// ---------------------------------------------------------------------------
export class Spring {
  constructor(value, freqHz, damping) {
    this.value = value === undefined ? 0 : value;
    this.vel = 0;
    this.freq = freqHz === undefined ? 1 : freqHz;
    this.damping = damping === undefined ? 1 : damping;
    this.target = this.value;
  }
  set(value) { this.value = value; this.vel = 0; this.target = value; return this; }
  to(target, dt) {
    this.target = target;
    if (dt <= 0) return this.value;
    const omega = 2 * Math.PI * this.freq;
    if (omega < 1e-6) { this.value = target; this.vel = 0; return this.value; }
    const zeta = this.damping;
    const x = this.value - target;
    const v = this.vel;
    if (zeta < 1) {
      const oz = omega * Math.sqrt(1 - zeta * zeta);
      const e = Math.exp(-zeta * omega * dt);
      const c = Math.cos(oz * dt), s = Math.sin(oz * dt);
      const c1 = x, c2 = (v + zeta * omega * x) / oz;
      this.value = target + e * (c1 * c + c2 * s);
      this.vel = e * ((c2 * oz - c1 * zeta * omega) * c - (c1 * oz + c2 * zeta * omega) * s);
    } else if (zeta === 1) {
      const e = Math.exp(-omega * dt);
      const c1 = x, c2 = v + omega * x;
      this.value = target + e * (c1 + c2 * dt);
      this.vel = e * (c2 - omega * (c1 + c2 * dt));
    } else {
      const sq = Math.sqrt(zeta * zeta - 1);
      const r1 = -omega * (zeta - sq), r2 = -omega * (zeta + sq);
      const e1 = Math.exp(r1 * dt), e2 = Math.exp(r2 * dt);
      const c1 = (v - r2 * x) / (r1 - r2), c2 = x - c1;
      this.value = target + c1 * e1 + c2 * e2;
      this.vel = c1 * r1 * e1 + c2 * r2 * e2;
    }
    return this.value;
  }
}

export class SpringV3 {
  constructor(value, freqHz, damping) {
    this.value = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    const v = value || { x: 0, y: 0, z: 0 };
    this.x = new Spring(v.x, freqHz, damping);
    this.y = new Spring(v.y, freqHz, damping);
    this.z = new Spring(v.z, freqHz, damping);
    this.value.set(v.x, v.y, v.z);
  }
  set(value) {
    this.x.set(value.x); this.y.set(value.y); this.z.set(value.z);
    this.value.copy(value); this.vel.set(0, 0, 0);
    return this;
  }
  to(target, dt) {
    this.value.set(this.x.to(target.x, dt), this.y.to(target.y, dt), this.z.to(target.z, dt));
    this.vel.set(this.x.vel, this.y.vel, this.z.vel);
    return this.value;
  }
}
