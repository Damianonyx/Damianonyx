import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, smoothstep, angDamp, angDiff, TAU } from '../core/math.js';
import { ik2, posOf, frameQuat, Spring } from './ik.js';

// ---------------------------------------------------------------------------
// THE HARBINGER — fully procedural boss animation.
// Digitigrade IK legs, springy spine/neck chain, 4-link tail follow-through,
// parametric bat wings (fold / spread / flap / glide / dive / shield), claw
// arms solved with ik2.  Everything is driven by weights + springs, never pops.
// ---------------------------------------------------------------------------

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3(), _v8 = new THREE.Vector3(), _v9 = new THREE.Vector3();
const _v10 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const _sdBind = new THREE.Vector3(), _sdQ = new THREE.Quaternion(), _sdQ2 = new THREE.Quaternion();

const _bindCache = new WeakMap();
function bindDir(rig, name, out) {
  let m = _bindCache.get(rig);
  if (!m) { m = Object.create(null); _bindCache.set(rig, m); }
  let v = m[name];
  if (!v) {
    const i = rig.boneIndex[name];
    v = new THREE.Vector3();
    if (i !== undefined) v.copy(rig.bindTailLocal[i]);
    if (v.lengthSq() < 1e-10) v.set(0, 0, 1);
    v.normalize();
    m[name] = v;
  }
  return out.copy(v);
}

function setBoneDir(rig, name, dirModel, bindPole, posedPole, twist) {
  const i = rig.boneIndex[name];
  if (i === undefined) return;
  bindDir(rig, name, _sdBind);
  frameQuat(_sdBind, bindPole, dirModel, posedPole, _sdQ);
  if (twist) {
    _sdQ2.setFromAxisAngle(_sdBind, twist);
    _sdQ.multiply(_sdQ2);
  }
  rig.q[name].copy(_sdQ);
}

function worldToModel(rig, v, out) {
  out.copy(v).sub(rig.root.position);
  const yaw = rig.root.rotation.y;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const x = out.x, z = out.z;
  out.x = x * c - z * s;
  out.z = x * s + z * c;
  const sc = rig.root.scale.x || 1;
  if (sc !== 1) out.multiplyScalar(1 / sc);
  return out;
}

// asymmetric flap: fast downstroke (0..0.4), slow recovery (0.4..1)
function flapCurve(ph) {
  let p;
  if (ph < 0.4) p = (ph / 0.4) * 0.5;
  else p = 0.5 + ((ph - 0.4) / 0.6) * 0.5;
  return Math.cos(p * TAU);
}

// wing joint positions in chest-bind space (metres, +x = character left)
const _wing = {
  R0: new THREE.Vector3(), E: new THREE.Vector3(), W: new THREE.Vector3(),
  A: new THREE.Vector3(), B: new THREE.Vector3(), C: new THREE.Vector3(),
};

function computeWing(side, spread, flapAngle, sweep, fan, out) {
  const s = side === 'L' ? 1 : -1;
  const sp = clamp(spread, 0, 1);
  const fn = clamp(fan, 0, 1);
  // spread configuration
  let Ex = s * 1.70, Ey = 1.45, Ez = -0.60;
  let Wx = s * 3.30, Wy = 2.00, Wz = -0.50;
  let Ax = s * 6.50, Ay = 1.60, Az = -0.80;
  let Bx = s * 5.60, By = 0.00, Bz = -1.05;
  let Cx = s * 3.60, Cy = -1.10, Cz = -1.05;
  // folded configuration (wrist high, fingers tucked back along the spine)
  const Efx = s * 0.55, Efy = 0.95, Efz = -0.55;
  const Wfx = s * 0.75, Wfy = 1.75, Wfz = -0.75;
  const Afx = s * 0.95, Afy = 1.35, Afz = -1.35;
  const Bfx = s * 0.85, Bfy = 0.55, Bfz = -1.45;
  const Cfx = s * 0.60, Cfy = 0.10, Cfz = -1.30;
  Ex = lerp(Efx, Ex, sp); Ey = lerp(Efy, Ey, sp); Ez = lerp(Efz, Ez, sp);
  Wx = lerp(Wfx, Wx, sp); Wy = lerp(Wfy, Wy, sp); Wz = lerp(Wfz, Wz, sp);
  Ax = lerp(Afx, Ax, fn); Ay = lerp(Afy, Ay, fn); Az = lerp(Afz, Az, fn);
  Bx = lerp(Bfx, Bx, fn); By = lerp(Bfy, By, fn); Bz = lerp(Bfz, Bz, fn);
  Cx = lerp(Cfx, Cx, fn); Cy = lerp(Cfy, Cy, fn); Cz = lerp(Cfz, Cz, fn);
  const R0x = s * 0.28, R0y = 0.50, R0z = -0.30;
  // flap about the body-forward (Z) axis through the shoulder
  const ca = Math.cos(flapAngle), sa = Math.sin(flapAngle);
  let dx = Ex - R0x, dy = Ey - R0y;
  Ex = R0x + dx * ca - dy * sa; Ey = R0y + dx * sa + dy * ca;
  dx = Wx - R0x; dy = Wy - R0y;
  Wx = R0x + dx * ca - dy * sa; Wy = R0y + dx * sa + dy * ca;
  dx = Ax - R0x; dy = Ay - R0y;
  Ax = R0x + dx * ca - dy * sa; Ay = R0y + dx * sa + dy * ca;
  dx = Bx - R0x; dy = By - R0y;
  Bx = R0x + dx * ca - dy * sa; By = R0y + dx * sa + dy * ca;
  dx = Cx - R0x; dy = Cy - R0y;
  Cx = R0x + dx * ca - dy * sa; Cy = R0y + dx * sa + dy * ca;
  // sweep about the body-up (Y) axis through the shoulder
  const cs = Math.cos(sweep), ss = Math.sin(sweep);
  let dz;
  dx = Ex - R0x; dz = Ez - R0z;
  Ex = R0x + dx * cs + dz * ss; Ez = R0z - dx * ss + dz * cs;
  dx = Wx - R0x; dz = Wz - R0z;
  Wx = R0x + dx * cs + dz * ss; Wz = R0z - dx * ss + dz * cs;
  dx = Ax - R0x; dz = Az - R0z;
  Ax = R0x + dx * cs + dz * ss; Az = R0z - dx * ss + dz * cs;
  dx = Bx - R0x; dz = Bz - R0z;
  Bx = R0x + dx * cs + dz * ss; Bz = R0z - dx * ss + dz * cs;
  dx = Cx - R0x; dz = Cz - R0z;
  Cx = R0x + dx * cs + dz * ss; Cz = R0z - dx * ss + dz * cs;
  out.R0.set(R0x, R0y, R0z);
  out.E.set(Ex, Ey, Ez);
  out.W.set(Wx, Wy, Wz);
  out.A.set(Ax, Ay, Az);
  out.B.set(Bx, By, Bz);
  out.C.set(Cx, Cy, Cz);
}

function setWingBones(rig, side, qChest, twist) {
  _v1.subVectors(_wing.E, _wing.R0);
  _v2.subVectors(_wing.W, _wing.E);
  _v3.subVectors(_wing.A, _wing.W);
  _v4.subVectors(_wing.B, _wing.W);
  _v5.subVectors(_wing.C, _wing.E);
  _v1.applyQuaternion(qChest).normalize();
  _v2.applyQuaternion(qChest).normalize();
  _v3.applyQuaternion(qChest).normalize();
  _v4.applyQuaternion(qChest).normalize();
  _v5.applyQuaternion(qChest).normalize();
  _v6.set(0, 0, 1).applyQuaternion(qChest).normalize();
  setBoneDir(rig, 'wing1' + side, _v1, Z_AXIS, _v6, twist * 0.25);
  setBoneDir(rig, 'wing2' + side, _v2, Z_AXIS, _v6, twist * 0.45);
  setBoneDir(rig, 'wing3' + side, _v3, Z_AXIS, _v6, twist * 0.65);
  setBoneDir(rig, 'wingA' + side, _v3, Z_AXIS, _v6, twist * 0.85);
  setBoneDir(rig, 'wingB' + side, _v4, Z_AXIS, _v6, twist * 0.75);
  setBoneDir(rig, 'wingC' + side, _v5, Z_AXIS, _v6, twist * 0.55);
}

export class BossAnim {
  constructor(rig, G) {
    this.rig = rig;
    this.G = G || null;
    this.time = 0;
    this.gaitPhase = 0;
    this.flapPhase = 0;
    this.prevFlapPhase = 0;
    this.prevLegPhase = [0, 0];
    this.tailDir = [
      new THREE.Vector3(0, -0.12, -1).normalize(),
      new THREE.Vector3(0, -0.12, -1).normalize(),
      new THREE.Vector3(0, -0.12, -1).normalize(),
      new THREE.Vector3(0, -0.12, -1).normalize(),
    ];
    this.onFootfall = null;
    this.onWingBeat = null;
    this.s = {
      lean: new Spring(0, 4, 0.9),
      roll: new Spring(0, 4, 0.9),
      twist: new Spring(0, 4, 0.9),
      rear: new Spring(0, 5, 0.85),
      crouch: new Spring(0, 5, 0.9),
      jaw: new Spring(0.12, 8, 0.7),
      lookYaw: new Spring(0, 6, 0.85),
      lookPitch: new Spring(0, 6, 0.85),
      tailSwing: new Spring(0, 3, 0.7),
      tailLift: new Spring(0, 3, 0.7),
      wingSpread: new Spring(0.15, 5, 0.8),
      wingFold: new Spring(0.85, 5, 0.8),
      wingFlap: new Spring(0, 8, 0.6),
      wingSweep: new Spring(0, 5, 0.8),
      wingFan: new Spring(0.2, 6, 0.7),
      wingTwist: new Spring(0, 5, 0.8),
      armLx: new Spring(0.95, 10, 0.75),
      armLy: new Spring(-1.15, 10, 0.75),
      armLz: new Spring(0.25, 10, 0.75),
      armLclaw: new Spring(0.2, 10, 0.75),
      armRx: new Spring(-0.95, 10, 0.75),
      armRy: new Spring(-1.15, 10, 0.75),
      armRz: new Spring(0.25, 10, 0.75),
      armRclaw: new Spring(0.2, 10, 0.75),
    };
    this._qAbs = [
      new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion(),
      new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion(),
    ];
    this.reset();
  }

  reset() {
    this.rig.reset();
    this.time = 0;
    this.gaitPhase = 0;
    this.flapPhase = 0;
    this.prevFlapPhase = 0;
    this.prevLegPhase[0] = 0; this.prevLegPhase[1] = 0;
    for (let i = 0; i < 4; i++) this.tailDir[i].set(0, -0.12, -1).normalize();
    for (const k in this.s) this.s[k].set(this.s[k].value);
    this.rig.solve();
  }

  // -------------------------------------------------------------------------
  update(dt, ctx) {
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 1 / 30) dt = 1 / 30;
    ctx = ctx || {};
    this.time += dt;
    const rig = this.rig;
    const G = this.G;
    const s = this.s;
    const t = this.time;

    const speed = ctx.speed || 0;
    const speedF = clamp(speed / 6, 0, 1);
    const flying = ctx.flying === true;
    const stun = clamp(ctx.stun || 0, 0, 1);
    const deathT = ctx.deathT === undefined ? -1 : ctx.deathT;
    const dying = deathT >= 0;
    const dFall = dying ? smoothstep(0.3, 1.9, deathT) : 0;
    const dSettle = dying ? smoothstep(1.6, 3.2, deathT) : 0;

    // ---------------- look-at (spring lag) ----------------
    let lookYawT = 0, lookPitchT = 0;
    if (ctx.lookTarget) {
      worldToModel(rig, ctx.lookTarget, _v1);
      posOf(rig, 'chest', _v2);
      _v1.sub(_v2);
      const l = _v1.length();
      if (l > 0.05) {
        lookYawT = clamp(Math.atan2(_v1.x, _v1.z), -1.25, 1.25);
        lookPitchT = clamp(Math.asin(clamp(_v1.y / l, -1, 1)), -0.65, 0.75);
      }
    }
    if (dying) { lookYawT = 0; lookPitchT = -0.45; }
    const lookYaw = s.lookYaw.to(lookYawT, dt);
    const lookPitch = s.lookPitch.to(lookPitchT, dt);

    // ---------------- body targets ----------------
    let leanT = ctx.lean || 0;
    let rollT = ctx.roll || 0;
    let twistT = ctx.twist || 0;
    let rearT = ctx.rear || 0;
    let crouchT = ctx.crouch || 0;
    let jawT = ctx.jaw === undefined ? 0.12 : ctx.jaw;
    let tailSwingT = ctx.tailSwing || 0;
    let tailLiftT = ctx.tailLift || 0;

    if (flying) leanT += 0.12;
    if (stun > 0) {
      leanT += 0.45 * stun;
      crouchT += 0.85 * stun;
      rearT *= (1 - stun);
      jawT = Math.max(jawT, 0.5 * stun);
    }
    if (dying) {
      leanT = lerp(leanT, 1.25, dFall);
      crouchT = lerp(crouchT, 0.9, dFall);
      rearT = 0;
      jawT = lerp(jawT, 0.9, dFall) * (1 - 0.4 * dSettle);
      tailSwingT = lerp(tailSwingT, 0.35, dFall);
      tailLiftT = lerp(tailLiftT, -0.3, dFall);
    }
    const breath = 0.5 + 0.5 * Math.sin(t * 1.7);
    leanT += breath * 0.015;

    const lean = s.lean.to(leanT, dt);
    const roll = s.roll.to(rollT, dt);
    const twist = s.twist.to(twistT, dt);
    const rear = s.rear.to(rearT, dt);
    const crouch = s.crouch.to(crouchT, dt);
    const jaw = s.jaw.to(jawT, dt);
    const tailSwing = s.tailSwing.to(tailSwingT, dt);
    const tailLift = s.tailLift.to(tailLiftT, dt);

    // ---------------- hips ----------------
    const bob = Math.sin(this.gaitPhase * TAU * 2) * 0.07 * speedF;
    const sway = Math.sin(this.gaitPhase * TAU) * 0.09 * speedF;
    const hipY = 2.35 + bob - crouch * 0.85 + rear * 0.55 - dFall * 0.55;
    const hipX = sway;
    const hipZ = -0.25 - rear * 0.55 + lean * 0.08;
    rig.hipsPos.set(hipX, hipY, hipZ);

    // ---------------- spine / neck / head chain ----------------
    const qa = this._qAbs;
    qa[0].setFromEuler(_e.set(lean * 0.25 - rear * 0.35, twist * 0.3, roll * 0.5, 'YXZ'));
    _q2.setFromEuler(_e.set(lean * 0.35, twist * 0.3, roll * 0.3, 'YXZ'));
    qa[1].copy(qa[0]).multiply(_q2);
    _q2.setFromEuler(_e.set(lean * 0.4 + lookPitch * 0.2, twist * 0.4 + lookYaw * 0.3, roll * 0.2, 'YXZ'));
    qa[2].copy(qa[1]).multiply(_q2);
    _q2.setFromEuler(_e.set(lookPitch * 0.3, lookYaw * 0.3, 0, 'YXZ'));
    qa[3].copy(qa[2]).multiply(_q2);
    _q2.setFromEuler(_e.set(lookPitch * 0.2, lookYaw * 0.2, 0, 'YXZ'));
    qa[4].copy(qa[3]).multiply(_q2);
    _q2.setFromEuler(_e.set(lookPitch * 0.3 - 0.06, lookYaw * 0.2, 0, 'YXZ'));
    qa[5].copy(qa[4]).multiply(_q2);
    rig.q.hips.copy(qa[0]);
    rig.q.spine.copy(qa[1]);
    rig.q.chest.copy(qa[2]);
    rig.q.neck.copy(qa[3]);
    rig.q.neck2.copy(qa[4]);
    rig.q.head.copy(qa[5]);
    _q2.setFromEuler(_e.set(jaw * 0.9, 0, 0, 'YXZ'));
    rig.q.jaw.copy(qa[5]).multiply(_q2);

    // ---------------- limbs ----------------
    this.updateLegs(dt, ctx, speedF, sway);
    this.updateArms(dt, ctx);
    this.updateWings(dt, ctx);
    this.updateTail(dt);

    rig.solve();

    // ---------------- heart glow pulse ----------------
    const u = rig.material && rig.material.uniforms && rig.material.uniforms.uGlow;
    if (u) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
      const base = ctx.glow === undefined ? 1 : ctx.glow;
      const g = base * (0.65 + 0.7 * pulse);
      if (typeof u.value === 'number') u.value = g;
      else if (u.value && typeof u.value.setScalar === 'function') u.value.setScalar(g);
    }
  }

  // -------------------------------------------------------------------------
  updateLegs(dt, ctx, speedF, sway) {
    const rig = this.rig;
    const G = this.G;
    const strideLen = 4.6;
    const stanceFrac = 0.62;
    const speed = ctx.speed || 0;
    this.gaitPhase = (this.gaitPhase + speed * dt / strideLen) % 1;
    const strideAmp = 2.6 * speedF;
    const liftH = 1.0 * speedF;
    const rootY = rig.root.position.y;
    const rootYaw = rig.root.rotation.y;
    for (let li = 0; li < 2; li++) {
      const side = li === 0 ? 'L' : 'R';
      const sgn = li === 0 ? 1 : -1;
      const off = li === 0 ? 0 : 0.5;
      const p = (this.gaitPhase + off) % 1;
      let fz, fy, swingU = -1;
      if (p < stanceFrac) {
        const u = p / stanceFrac;
        fz = lerp(strideAmp, -strideAmp, u);
        fy = 0;
      } else {
        swingU = (p - stanceFrac) / (1 - stanceFrac);
        fz = lerp(-strideAmp, strideAmp, smoothstep(0, 1, swingU));
        fy = Math.sin(swingU * Math.PI) * liftH;
      }
      const fx = sgn * (0.48 + 0.06 * speedF) + sway * 0.5;
      _v1.set(fx, 0.08 + fy, fz);
      let gy = rootY;
      if (G && G.physics && G.physics.ground) {
        _v2.copy(_v1).applyAxisAngle(Y_AXIS, rootYaw);
        _v2.x += rig.root.position.x; _v2.z += rig.root.position.z;
        gy = G.physics.ground(_v2.x, _v2.z);
      }
      _v1.y = gy - rootY + 0.08 + fy;
      const basePitch = 0.35;
      const pitch = basePitch + (swingU >= 0 ? -0.22 * Math.sin(swingU * Math.PI) : 0);
      this.solveLeg(side, sgn, _v1, pitch, swingU);
      if (p < this.prevLegPhase[li] && speedF > 0.05) {
        if (this.onFootfall) {
          _v2.copy(_v1).applyAxisAngle(Y_AXIS, rootYaw);
          _v2.x += rig.root.position.x; _v2.y += rig.root.position.y; _v2.z += rig.root.position.z;
          this.onFootfall(side, _v2, speedF);
        }
      }
      this.prevLegPhase[li] = p;
    }
  }

  solveLeg(side, sgn, footTarget, footPitch, swingU) {
    const rig = this.rig;
    const thigh = 'thigh' + side, shin = 'shin' + side, foot = 'foot' + side, toe = 'toe' + side;
    const footLen = rig.length(foot);
    const cp = Math.cos(footPitch), sp = Math.sin(footPitch);
    _v3.set(0, -cp, sp).normalize();
    _v4.copy(footTarget).addScaledVector(_v3, -footLen);
    _v5.set(sgn * 0.18, 0, 1).normalize();
    ik2(rig, thigh, shin, foot, _v4, _v5);
    bindDir(rig, foot, _v6);
    frameQuat(_v6, Z_AXIS, _v3, Z_AXIS, _q1);
    rig.q[foot].copy(_q1);
    const toePitch = swingU >= 0 ? 0.3 * Math.sin(swingU * Math.PI) : 0;
    _v7.set(0, Math.sin(toePitch), Math.cos(toePitch)).normalize();
    bindDir(rig, toe, _v8);
    frameQuat(_v8, Y_AXIS, _v7, Y_AXIS, _q1);
    rig.q[toe].copy(_q1);
  }

  // -------------------------------------------------------------------------
  updateArms(dt, ctx) {
    const s = this.s;
    const aL = ctx.armL || {}, aR = ctx.armR || {};
    const lx = s.armLx.to(aL.x === undefined ? 0.95 : aL.x, dt);
    const ly = s.armLy.to(aL.y === undefined ? -1.15 : aL.y, dt);
    const lz = s.armLz.to(aL.z === undefined ? 0.25 : aL.z, dt);
    const lc = s.armLclaw.to(aL.claw === undefined ? 0.2 : aL.claw, dt);
    const rx = s.armRx.to(aR.x === undefined ? -0.95 : aR.x, dt);
    const ry = s.armRy.to(aR.y === undefined ? -1.15 : aR.y, dt);
    const rz = s.armRz.to(aR.z === undefined ? 0.25 : aR.z, dt);
    const rc = s.armRclaw.to(aR.claw === undefined ? 0.2 : aR.claw, dt);
    _v9.set(lx, ly, lz);
    this.solveArm('L', 1, _v9, lc);
    _v9.set(rx, ry, rz);
    this.solveArm('R', -1, _v9, rc);
  }

  solveArm(side, sgn, target, claw) {
    const rig = this.rig;
    const upper = 'upperArm' + side, lower = 'forearm' + side, hand = 'hand' + side, fingers = 'fingers' + side;
    const qChest = rig.q.chest;
    posOf(rig, 'chest', _v1);
    _v2.copy(target).applyQuaternion(qChest).add(_v1);
    _v3.set(sgn * 0.6, -0.25, -0.75).applyQuaternion(qChest).normalize();
    ik2(rig, upper, lower, hand, _v2, _v3);
    posOf(rig, lower, _v4);
    posOf(rig, hand, _v5);
    _v6.subVectors(_v5, _v4);
    if (_v6.lengthSq() < 1e-8) _v6.set(0, -1, 0);
    _v6.normalize();
    _v7.copy(_v6).applyAxisAngle(X_AXIS, claw * 0.35);
    bindDir(rig, hand, _v8);
    frameQuat(_v8, Z_AXIS, _v7, Z_AXIS, _q1);
    rig.q[hand].copy(_q1);
    _v7.copy(_v6).applyAxisAngle(X_AXIS, claw * 1.25);
    bindDir(rig, fingers, _v8);
    frameQuat(_v8, Z_AXIS, _v7, Z_AXIS, _q1);
    rig.q[fingers].copy(_q1);
  }

  // -------------------------------------------------------------------------
  updateWings(dt, ctx) {
    const rig = this.rig;
    const s = this.s;
    const spread = s.wingSpread.to(ctx.wingSpread === undefined ? 0.15 : ctx.wingSpread, dt);
    const fold = s.wingFold.to(ctx.wingFold === undefined ? 0.85 : ctx.wingFold, dt);
    const flapAmp = s.wingFlap.to(ctx.wingFlap === undefined ? 0 : ctx.wingFlap, dt);
    const sweep = s.wingSweep.to(ctx.wingSweep === undefined ? 0 : ctx.wingSweep, dt);
    const fan = s.wingFan.to(ctx.wingFan === undefined ? 0.2 : ctx.wingFan, dt);
    const twist = s.wingTwist.to(ctx.wingTwist === undefined ? 0 : ctx.wingTwist, dt);
    const rate = ctx.flapRate === undefined ? 0 : ctx.flapRate;
    this.flapPhase = (this.flapPhase + rate * dt) % 1;
    const shape = flapCurve(this.flapPhase);
    if (this.prevFlapPhase < 0.4 && this.flapPhase >= 0.4 && rate > 0.1) {
      if (this.onWingBeat) this.onWingBeat(1);
    }
    this.prevFlapPhase = this.flapPhase;
    const qChest = rig.q.chest;
    const fanEff = fan * (1 - fold * 0.35);
    for (let li = 0; li < 2; li++) {
      const side = li === 0 ? 'L' : 'R';
      const sgn = li === 0 ? 1 : -1;
      computeWing(side, spread, flapAmp * shape * sgn, sweep * sgn, fanEff, _wing);
      setWingBones(rig, side, qChest, twist);
    }
  }

  // -------------------------------------------------------------------------
  updateTail(dt) {
    const rig = this.rig;
    const qHips = rig.q.hips;
    const swing = this.s.tailSwing.value;
    const lift = this.s.tailLift.value;
    _v1.set(0, -0.12, -1).normalize().applyQuaternion(qHips);
    for (let i = 0; i < 4; i++) {
      const lag = i * 0.55;
      const sw = swing * (0.55 + i * 0.22) + Math.sin(this.time * 2.2 - lag) * 0.05;
      const lf = lift * (0.4 + i * 0.2) + Math.sin(this.time * 1.7 - lag) * 0.04;
      _v2.copy(_v1).applyAxisAngle(Y_AXIS, sw).applyAxisAngle(X_AXIS, lf).normalize();
      const k = 1 - Math.exp(-9 * dt);
      this.tailDir[i].lerp(_v2, k);
      setBoneDir(rig, 'tail' + (i + 1), this.tailDir[i], Y_AXIS, Y_AXIS, 0);
      _v1.copy(this.tailDir[i]);
    }
  }
}
