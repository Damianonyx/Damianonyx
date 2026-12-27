import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, smoothstep, TAU } from '../core/math.js';
import { ik2, posOf, frameQuat, Spring } from './ik.js';

// ---------------------------------------------------------------------------
// scratch (module scope — ik.js has its own, no aliasing)
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion(), _q4 = new THREE.Quaternion();
const _e0 = new THREE.Euler(), _e1 = new THREE.Euler(), _e2 = new THREE.Euler();
const _e3 = new THREE.Euler(), _e4 = new THREE.Euler();

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// ZombieAnim — procedural infected animation.
//   update(dt, state) writes rig.q / rig.hipsPos and calls rig.solve().
//   state: { speed, localDir, turn, attackT, attackKind, hit[], alert,
//            crawl, getup, pose, lookYaw, lookPitch, reach, crouch, air, land }
// ---------------------------------------------------------------------------
export class ZombieAnim {
  constructor(rig, type, seed) {
    this.rig = rig;
    this.type = type;
    this.seed = seed | 0;
    this.G = rig.G;
    const rng = makeRng((this.seed * 2654435761 + 1013904223) | 0);
    this.rng = rng;

    const p = this.p = {};
    p.stride = type === 'runner' ? 1.55 : type === 'brute' ? 1.25 : type === 'spitter' ? 0.82 : type === 'stalker' ? 1.45 : 0.95;
    p.duty = type === 'runner' ? 0.55 : type === 'brute' ? 0.75 : 0.70;
    p.swingH = type === 'runner' ? 0.24 : type === 'brute' ? 0.16 : 0.12;
    p.hipSway = 0.05;
    p.hunch = type === 'brute' ? 0.38 : type === 'spitter' ? 0.28 : 0.16;
    p.headTilt = 0.17 + rng() * 0.32;          // 10..28 deg
    p.headTurn = (rng() - 0.5) * 0.42;
    p.spineTwist = (rng() - 0.5) * 0.30;
    p.shoulderDrop = (rng() - 0.5) * 0.10;
    p.limpSide = rng() < 0.5 ? 1 : -1;
    p.limpAmt = rng() < 0.62 ? 0.30 + rng() * 0.40 : 0.0;
    p.jawOpen = 0.10 + rng() * 0.20;
    p.twitchRate = 0.5 + rng() * 1.6;
    p.asym = rng();

    this.baseHips = rig.bindPos[0].clone();
    this.phase = rng() * TAU;
    this.t = rng() * 10;
    this.speedSmooth = 0;
    this.alert = 0;
    this.crawl = 0;
    this.getup = 1;
    this.reach = 0;
    // leap (airborne) blend for upright types — 0 unless st.air is driven
    this.airW = 0;

    const S = (f, d) => new Spring(0, f, d);
    this.s = {
      hipsY: S(11, 0.92), hipsX: S(11, 0.92), hipsZ: S(11, 0.92),
      jaw: S(13, 0.8),
    };

    this._stalker = type === 'stalker' &&
      rig.boneIndex.upperArmL !== undefined && rig.boneIndex.thighL !== undefined;

    // bind limb frames (dir + bend pole) derived from the bind pose
    this.limb = {
      legL: this._bindLimb('thighL', 'shinL', 'footL'),
      legR: this._bindLimb('thighR', 'shinR', 'footR'),
      armL: this._bindLimb('upperArmL', 'forearmL', 'handL'),
      armR: this._bindLimb('upperArmR', 'forearmR', 'handR'),
    };

    this._fL = new THREE.Vector3();
    this._fR = new THREE.Vector3();
    this._offs = [0, 0, 0, 0];

    // flinch springs (additive on the hit bone)
    this.flinch = [];
    this._flinchPool = [];

    // head twitch
    this.twitchT = 0.5 + rng();
    this.twitchAge = 10;
    this.twitchImp = { x: 0, y: 0, z: 0 };

    // root cache for ground sampling
    this._rx = 0; this._ry = 0; this._rz = 0;
    this._ryaw = 0; this._rscale = 1; this._rcos = 1; this._rsin = 0;

    this._updateRoot();
  }

  // -------------------------------------------------------------------------
  _bindLimb(upper, lower, end) {
    const bi = this.rig.boneIndex;
    const iu = bi[upper], il = bi[lower], ie = bi[end];
    if (iu === undefined || il === undefined || ie === undefined) return null;
    const pu = this.rig.bindPos[iu], pl = this.rig.bindPos[il], pe = this.rig.bindPos[ie];
    const up = new THREE.Vector3().subVectors(pl, pu);
    if (up.lengthSq() < 1e-10) up.set(0, -1, 0); else up.normalize();
    const lo = new THREE.Vector3().subVectors(pe, pl);
    if (lo.lengthSq() < 1e-10) lo.set(0, -1, 0); else lo.normalize();
    const mid = new THREE.Vector3().addVectors(pu, pe).multiplyScalar(0.5);
    const pole = new THREE.Vector3().subVectors(pl, mid);
    if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1); else pole.normalize();
    return { up: up, lo: lo, pole: pole };
  }

  _updateRoot() {
    const r = this.rig.root;
    this._rx = r.position.x; this._ry = r.position.y; this._rz = r.position.z;
    this._ryaw = r.rotation.y; this._rscale = this.rig.scale;
    this._rcos = Math.cos(this._ryaw); this._rsin = Math.sin(this._ryaw);
  }

  // world ground height under a model-space XZ offset, returned in model space
  _groundY(mx, mz) {
    const G = this.G;
    if (!G || !G.physics || typeof G.physics.supportY !== 'function') return 0;
    const c = this._rcos, s = this._rsin, sc = this._rscale;
    const wx = this._rx + (mx * c + mz * s) * sc;
    const wz = this._rz + (-mx * s + mz * c) * sc;
    const gy = G.physics.supportY(wx, wz, this._ry + 1.6 * sc, 0.22 * sc);
    if (!isFinite(gy)) return 0;
    return (gy - this._ry) / sc;
  }

  // -------------------------------------------------------------------------
  update(dt, st) {
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 1 / 30) dt = 1 / 30;
    this.t += dt;
    this._updateRoot();

    // consume hit events
    if (st.hit && st.hit.length) {
      for (let i = 0; i < st.hit.length; i++) this._addHit(st.hit[i]);
      st.hit.length = 0;
    }

    this.speedSmooth = damp(this.speedSmooth, st.speed || 0, 9, dt);
    this.alert = damp(this.alert, st.alert || 0, 6, dt);
    this.crawl = damp(this.crawl, st.crawl ? 1 : 0, 8, dt);
    this.getup = damp(this.getup, (st.getup === undefined ? 1 : st.getup), 7, dt);
    this.reach = damp(this.reach, st.reach || 0, 10, dt);

    // head twitch impulses
    this.twitchT -= dt;
    if (this.twitchT <= 0) {
      this.twitchT = 0.7 / this.p.twitchRate + this.rng() * 1.6;
      this.twitchAge = 0;
      this.twitchImp.x = (this.rng() - 0.5) * 0.7;
      this.twitchImp.y = (this.rng() - 0.5) * 0.9;
      this.twitchImp.z = (this.rng() - 0.5) * 0.5;
    }
    this.twitchAge += dt;

    if (this._stalker) this._stalkerPose(dt, st);
    else this._humanoidPose(dt, st);

    this._applyFlinch(dt);
    this.rig.solve();
  }

  // -------------------------------------------------------------------------
  _twitch() {
    const a = this.twitchAge;
    if (a > 0.6) return _v6.set(0, 0, 0);
    const e = Math.exp(-a * 6.5) * Math.sin(a * 38);
    return _v6.set(this.twitchImp.x * e, this.twitchImp.y * e, this.twitchImp.z * e);
  }

  _legTarget(ph, offset, duty, step, swingH, out, side, gy) {
    let lp = (ph / TAU + offset) % 1; if (lp < 0) lp += 1;
    let z, lift;
    if (lp < duty) {
      const u = lp / duty;
      z = step * 0.5 - step * u; lift = 0;
    } else {
      const u = (lp - duty) / (1 - duty);
      const e = u * u * (3 - 2 * u);
      z = -step * 0.5 + step * e;
      lift = swingH * Math.sin(Math.PI * u);
    }
    if (side === this.p.limpSide && this.p.limpAmt > 0) {
      z *= (1 - 0.25 * this.p.limpAmt);
      lift *= (1 - 0.40 * this.p.limpAmt);
    }
    const sway = this.s.hipsX.value * 0.5;
    out.set(side * 0.11 + sway, gy + lift, z);
  }

  // -------------------------------------------------------------------------
  _humanoidPose(dt, st) {
    const rig = this.rig, p = this.p, s = this.s;
    const speed = this.speedSmooth;
    const moving = speed > 0.05;
    const stride = p.stride, duty = p.duty;
    if (moving) this.phase += (speed / stride) * TAU * dt;
    const ph = this.phase, t = this.t;
    const getup = this.getup, prone = 1 - getup;
    const crawl = this.crawl, alert = this.alert;
    const turn = st.turn || 0;
    const pose = st.pose || '';
    const lookYaw = st.lookYaw || 0, lookPitch = st.lookPitch || 0;
    const reach = this.reach;
    const stCrouch = st.crouch || 0, stLand = st.land || 0;

    // ---- leap blend: only an airborne upright reads as a lunging leap ----
    const airRaw = clamp(st.air || 0, 0, 1) * 1.6;
    this.airW = damp(this.airW, airRaw > 1 ? 1 : airRaw, 18, dt);
    if (this.airW < 0.002) this.airW = 0;
    const w = this.airW;
    // short take-off / landing dips (crouch is already 0 by the time air is)
    const dipCrouch = stCrouch * (1 - w);
    const dipLand = stLand * (1 - w);

    const gy = this._groundY(0, 0);

    // ---- gait foot targets ----
    const step = stride * duty;
    const fL = this._fL, fR = this._fR;
    this._legTarget(ph, 0, duty, step, p.swingH, fL, 1, gy);
    this._legTarget(ph, 0.5, duty, step, p.swingH, fR, -1, gy);
    if (prone > 0.001) {
      fL.x = lerp(fL.x, 0.17, prone); fL.z = lerp(fL.z, -0.74, prone); fL.y = lerp(fL.y, gy + 0.06, prone);
      fR.x = lerp(fR.x, -0.17, prone); fR.z = lerp(fR.z, -0.74, prone); fR.y = lerp(fR.y, gy + 0.06, prone);
    }
    if (crawl > 0.001) {
      fL.x = lerp(fL.x, 0.24, crawl); fL.z = lerp(fL.z, -0.28, crawl); fL.y = lerp(fL.y, gy + 0.05, crawl);
      fR.x = lerp(fR.x, -0.24, crawl); fR.z = lerp(fR.z, -0.28, crawl); fR.y = lerp(fR.y, gy + 0.05, crawl);
    }
    // leap: feet stop reaching for the ground and tuck relative to the hips
    if (w > 0.001) {
      _v5.copy(rig.hipsPos);
      _v1.set(_v5.x + 0.11, _v5.y - 0.45, _v5.z + 0.25);   // front leg: knee up, foot ahead
      _v2.set(_v5.x - 0.11, _v5.y - 0.55, _v5.z - 0.55);   // rear leg: trailing behind
      fL.lerp(_v1, w);
      fR.lerp(_v2, w);
    }

    // ---- hips ----
    const bob = moving ? (0.025 * Math.sin(ph * 2) - 0.015) : (0.008 * Math.sin(t * 1.6));
    const sway = moving ? (p.hipSway * Math.sin(ph)) : (0.012 * Math.sin(t * 0.7));
    const lurch = moving ? (0.02 * Math.sin(ph + 0.6)) : 0;
    let hy = this.baseHips.y + bob - 0.52 * crawl;
    if (w > 0.001) hy -= w * (0.15 * dipCrouch + 0.18 * dipLand);
    hy = lerp(0.16, hy, getup);
    if (pose === 'feed') hy -= 0.34;
    s.hipsY.to(hy, dt); s.hipsX.to(sway, dt); s.hipsZ.to(lurch + crawl * 0.12, dt);
    rig.hipsPos.set(this.baseHips.x + s.hipsX.value, s.hipsY.value, this.baseHips.z + s.hipsZ.value);

    // ---- body rotation ----
    const bodyPitch = prone * (Math.PI / 2) + crawl * 0.9 + p.hunch * 0.25 +
      (pose === 'feed' ? 0.5 : 0) + (moving ? 0.06 : 0) + turn * 0.05 + 0.75 * w;
    const bodyYaw = turn * 0.12 + p.spineTwist * 0.3;
    const bodyRoll = sway * 0.6;
    _e0.set(bodyPitch, bodyYaw, bodyRoll, 'YXZ');
    rig.q.hips.setFromEuler(_e0);

    // ---- spine / chest / neck / head ----
    const breathe = Math.sin(t * 1.8) * 0.02;
    const spPitch = p.hunch * 0.5 + crawl * 0.4 + breathe + (pose === 'feed' ? 0.4 : 0) + 0.25 * w;
    _e1.set(spPitch, p.spineTwist + turn * 0.15, -sway * 0.4, 'YXZ');
    _q1.setFromEuler(_e1);
    rig.q.spine.copy(rig.q.hips).multiply(_q1);

    _e2.set(p.hunch * 0.3 - breathe * 0.5 + (pose === 'feed' ? 0.2 : 0) + 0.25 * w,
      -p.spineTwist * 0.5 + turn * 0.1, sway * 0.3, 'YXZ');
    _q2.setFromEuler(_e2);
    rig.q.chest.copy(rig.q.spine).multiply(_q2);

    _e3.set(-p.hunch * 0.2 + lookPitch * 0.3 + (pose === 'feed' ? 0.3 : 0) - 0.5 * w, lookYaw * 0.3, 0, 'YXZ');
    _q3.setFromEuler(_e3);
    rig.q.neck.copy(rig.q.chest).multiply(_q3);

    const tw = this._twitch();
    _e4.set(lookPitch + p.headTilt * 0.5 + tw.x + (pose === 'feed' ? 0.4 : 0) + prone * 0.2 - 0.5 * w,
      lookYaw + p.headTurn + tw.y + alert * 0.1,
      p.headTilt * 0.6 + tw.z, 'YXZ');
    _q4.setFromEuler(_e4);
    rig.q.head.copy(rig.q.neck).multiply(_q4);

    const jaw = p.jawOpen + alert * 0.2 + (st.attackT != null && st.attackT >= 0 ? 0.3 : 0) +
      Math.max(0, Math.sin(t * 0.9)) * 0.05;
    s.jaw.to(jaw, dt);
    _e1.set(s.jaw.value, 0, 0, 'YXZ'); _q1.setFromEuler(_e1);
    rig.q.jaw.copy(rig.q.head).multiply(_q1);

    _e1.set(0, 0, p.shoulderDrop, 'YXZ'); _q1.setFromEuler(_e1);
    rig.q.clavL.copy(rig.q.chest).multiply(_q1);
    _e1.set(0, 0, -p.shoulderDrop, 'YXZ'); _q1.setFromEuler(_e1);
    rig.q.clavR.copy(rig.q.chest).multiply(_q1);

    // ---- legs (IK) ----
    const limbL = this.limb.legL, limbR = this.limb.legR;
    if (limbL) ik2(rig, 'thighL', 'shinL', 'footL', fL, limbL.pole, { bindPole: limbL.pole });
    if (limbR) ik2(rig, 'thighR', 'shinR', 'footR', fR, limbR.pole, { bindPole: limbR.pole });
    const fyL = (p.limpSide === 1 ? 0.20 : 0.05) + (moving ? 0.06 * Math.sin(ph) : 0);
    const fyR = (p.limpSide === -1 ? -0.20 : -0.05) - (moving ? 0.06 * Math.sin(ph) : 0);
    const fp = 0.08 + 0.6 * w;                       // toes back while airborne
    _e1.set(fp, fyL, 0, 'YXZ'); rig.q.footL.setFromEuler(_e1); rig.q.toeL.copy(rig.q.footL);
    _e1.set(fp, fyR, 0, 'YXZ'); rig.q.footR.setFromEuler(_e1); rig.q.toeR.copy(rig.q.footR);

    // ---- arms ----
    this._armPose(1, st, dt, reach, prone, crawl, alert, moving, ph, t, w);
    this._armPose(-1, st, dt, reach, prone, crawl, alert, moving, ph, t, w);
  }

  // -------------------------------------------------------------------------
  _armPose(side, st, dt, reach, prone, crawl, alert, moving, ph, t, w) {
    const rig = this.rig;
    const name = side > 0 ? 'L' : 'R';
    const limb = side > 0 ? this.limb.armL : this.limb.armR;
    if (!limb) return;
    const swing = moving
      ? Math.sin(ph + (side > 0 ? 0 : Math.PI)) * (0.3 + 0.4 * Math.min(1, this.speedSmooth / 2))
      : Math.sin(t * 0.8 + side) * 0.03;

    // base hang -> reach blend
    let dx = lerp(side * 0.22, side * 0.12, reach);
    let dy = lerp(-1, -0.05, reach);
    let dz = lerp(swing * 0.6, 1, reach);
    if (crawl > 0.001) { dx = lerp(dx, side * 0.30, crawl); dy = lerp(dy, -0.6, crawl); dz = lerp(dz, 0.5, crawl); }
    if (prone > 0.001) { dx = lerp(dx, side * 0.25, prone); dy = lerp(dy, -0.1, prone); dz = lerp(dz, 0.9, prone); }

    let ldx = lerp(side * 0.18, side * 0.08, reach);
    let ldy = lerp(-1, -0.15, reach);
    let ldz = lerp(swing * 0.3 + 0.15, 1, reach);
    if (crawl > 0.001) { ldx = lerp(ldx, side * 0.2, crawl); ldy = lerp(ldy, -0.5, crawl); ldz = lerp(ldz, 0.4, crawl); }
    if (prone > 0.001) { ldx = lerp(ldx, side * 0.2, prone); ldy = lerp(ldy, -0.1, prone); ldz = lerp(ldz, 0.8, prone); }

    // attack overlay
    const atk = st.attackT;
    if (atk !== undefined && atk !== null && atk >= 0) {
      this._attackArm(side, st.attackKind, atk, _v1, _v2);
      const w = Math.min(1, atk * 5) * (1 - smoothstep(0.86, 1, atk));
      dx = lerp(dx, _v1.x, w); dy = lerp(dy, _v1.y, w); dz = lerp(dz, _v1.z, w);
      ldx = lerp(ldx, _v2.x, w); ldy = lerp(ldy, _v2.y, w); ldz = lerp(ldz, _v2.z, w);
    }

    // leap: both arms reach out in front, slightly raised and apart
    if (w > 0.001) {
      dx = lerp(dx, side * 0.25, w); dy = lerp(dy, 0.25, w); dz = lerp(dz, 1, w);
      ldx = lerp(ldx, side * 0.12, w); ldy = lerp(ldy, 0.35, w); ldz = lerp(ldz, 1, w);
    }

    _v3.set(dx, dy, dz);
    if (_v3.lengthSq() < 1e-8) _v3.set(0, -1, 0.1); else _v3.normalize();
    _v4.set(ldx, ldy, ldz);
    if (_v4.lengthSq() < 1e-8) _v4.set(0, -1, 0.2); else _v4.normalize();

    const pole = limb.pole;
    frameQuat(limb.up, pole, _v3, pole, _q1);
    rig.q['upperArm' + name].copy(_q1);
    frameQuat(limb.lo, pole, _v4, pole, _q2);
    rig.q['forearm' + name].copy(_q2);

    const curl = 0.2 + reach * 0.5 + (atk != null && atk >= 0 ? 0.4 : 0);
    _e1.set(curl, 0, side * 0.15, 'YXZ'); _q3.setFromEuler(_e1);
    rig.q['hand' + name].copy(_q2).multiply(_q3);
    _e1.set(curl * 1.2, 0, 0, 'YXZ'); _q3.setFromEuler(_e1);
    rig.q['fingers' + name].copy(rig.q['hand' + name]).multiply(_q3);
  }

  // keyed attack arm curves; writes desired upper/lower directions
  _attackArm(side, kind, atk, outUp, outLo) {
    const wind = smoothstep(0, 0.28, atk);
    const strike = smoothstep(0.28, 0.5, atk);
    const rec = smoothstep(0.55, 1, atk);
    const s = side > 0 ? 1 : -1;
    let ux = s * 0.12, uy = -0.05, uz = 1;
    let lx = s * 0.08, ly = -0.15, lz = 1;
    if (kind === 'bite' || kind === 'grab') {
      uz = 1 - 0.6 * rec + 0.2 * wind; uy = -0.05 - 0.2 * rec;
      lz = uz; ly = uy;
    } else if (kind === 'swipeL' || kind === 'swipeR') {
      const active = (kind === 'swipeL' && side > 0) || (kind === 'swipeR' && side < 0);
      if (active) {
        const sw = Math.sin(strike * Math.PI);
        ux = s * 0.1 + (side > 0 ? -0.6 : 0.6) * sw;
        uy = 0.1; uz = 0.8 - 0.3 * rec;
        lx = ux * 0.8; ly = 0.0; lz = 0.9;
      } else { ux = s * 0.2; uy = -0.3; uz = 0.4; lx = s * 0.15; ly = -0.4; lz = 0.5; }
    } else if (kind === 'slam') {
      const up = wind * (1 - strike);
      uy = lerp(-0.05, 1.0, up) - strike * 1.2;
      uz = 0.3 + 0.3 * up - 0.2 * strike; ux = s * 0.15;
      ly = uy - 0.1; lz = uz; lx = ux * 0.8;
    } else if (kind === 'spit') {
      ux = s * 0.25; uy = -0.4; uz = 0.3; lx = s * 0.2; ly = -0.5; lz = 0.4;
    } else if (kind === 'charge') {
      ux = s * 0.3; uy = -0.2; uz = -0.6; lx = s * 0.25; ly = -0.3; lz = -0.5;
    } else if (kind === 'pounce') {
      ux = s * 0.3; uy = 0.2; uz = 0.8; lx = s * 0.25; ly = 0.0; lz = 0.9;
    }
    outUp.set(ux, uy, uz); outLo.set(lx, ly, lz);
  }

  // -------------------------------------------------------------------------
  _stalkerPose(dt, st) {
    const rig = this.rig, p = this.p, s = this.s;
    const speed = this.speedSmooth;
    const moving = speed > 0.05;
    const stride = p.stride, duty = p.duty;
    if (moving) this.phase += (speed / stride) * TAU * dt;
    const ph = this.phase, t = this.t;
    const gallop = smoothstep(2.5, 4.5, speed);
    const gy = this._groundY(0, 0);

    let crouch = st.crouch || 0;
    let air = st.air || 0;
    let land = st.land || 0;
    const atk = st.attackT;
    if (atk !== undefined && atk !== null && atk >= 0 && st.attackKind === 'pounce') {
      const wind = smoothstep(0, 0.3, atk), strike = smoothstep(0.3, 0.5, atk), rec = smoothstep(0.6, 1, atk);
      crouch += wind * 0.6 * (1 - strike);
      air += strike * (1 - rec) * 0.8;
      land += rec * 0.5;
    }

    const bob = moving ? 0.03 * Math.sin(ph * 2) : 0.005 * Math.sin(t * 2);
    const hy = this.baseHips.y + bob - 0.25 * crouch - 0.15 * land + 0.10 * air;
    s.hipsY.to(hy, dt);
    rig.hipsPos.set(this.baseHips.x, s.hipsY.value, this.baseHips.z + (moving ? 0.02 * Math.sin(ph) : 0));

    const bodyPitch = 0.1 + gallop * 0.15 + crouch * 0.5 - air * 0.2 + land * 0.3 + Math.sin(ph) * 0.12 * gallop;
    const bodyRoll = moving ? 0.04 * Math.sin(ph) : 0.01 * Math.sin(t * 0.8);
    _e0.set(bodyPitch, 0, bodyRoll, 'YXZ');
    rig.q.hips.setFromEuler(_e0);

    const flex = Math.sin(ph + 0.5) * 0.32 * gallop + Math.sin(ph) * 0.08 * (1 - gallop);
    _e1.set(flex + p.hunch * 0.3, 0, 0, 'YXZ'); _q1.setFromEuler(_e1);
    rig.q.spine.copy(rig.q.hips).multiply(_q1);
    _e2.set(-flex * 0.6 + p.hunch * 0.2, 0, 0, 'YXZ'); _q2.setFromEuler(_e2);
    rig.q.chest.copy(rig.q.spine).multiply(_q2);

    const lookYaw = st.lookYaw || 0, lookPitch = st.lookPitch || 0;
    _e3.set(-p.hunch * 0.2 + lookPitch * 0.4, lookYaw * 0.4, 0, 'YXZ'); _q3.setFromEuler(_e3);
    rig.q.neck.copy(rig.q.chest).multiply(_q3);
    const tw = this._twitch();
    _e4.set(lookPitch + p.headTilt * 0.4 + tw.x, lookYaw + p.headTurn + tw.y, p.headTilt * 0.5 + tw.z, 'YXZ');
    _q4.setFromEuler(_e4);
    rig.q.head.copy(rig.q.neck).multiply(_q4);

    _e1.set(p.jawOpen + (atk != null && atk >= 0 ? 0.4 : 0), 0, 0, 'YXZ'); _q1.setFromEuler(_e1);
    rig.q.jaw.copy(rig.q.head).multiply(_q1);
    rig.q.clavL.copy(rig.q.chest); rig.q.clavR.copy(rig.q.chest);

    // four limbs
    const o = this._stalkerOffsets(gallop);
    this._quadLimb('upperArmL', 'forearmL', 'handL', 'fingersL', this.limb.armL, o[0], duty, stride, gy, ph, 1);
    this._quadLimb('upperArmR', 'forearmR', 'handR', 'fingersR', this.limb.armR, o[1], duty, stride, gy, ph, -1);
    this._quadLimb('thighL', 'shinL', 'footL', 'toeL', this.limb.legL, o[2], duty, stride, gy, ph, 1);
    this._quadLimb('thighR', 'shinR', 'footR', 'toeR', this.limb.legR, o[3], duty, stride, gy, ph, -1);
  }

  _stalkerOffsets(gallop) {
    const o = this._offs;
    o[0] = lerp(0, 0, gallop);       // FL
    o[1] = lerp(0.5, 0.1, gallop);   // FR
    o[2] = lerp(0.25, 0.5, gallop);  // HL
    o[3] = lerp(0.75, 0.6, gallop);  // HR
    return o;
  }

  _quadLimb(upName, loName, endName, toeName, limb, offset, duty, stride, gy, ph, side) {
    const rig = this.rig;
    if (!limb) return;
    posOf(rig, upName, _v1);
    const step = stride * duty;
    let lp = (ph / TAU + offset) % 1; if (lp < 0) lp += 1;
    let z, lift;
    if (lp < duty) { const u = lp / duty; z = step * 0.5 - step * u; lift = 0; }
    else { const u = (lp - duty) / (1 - duty); const e = u * u * (3 - 2 * u); z = -step * 0.5 + step * e; lift = 0.18 * Math.sin(Math.PI * u); }
    _v2.set(_v1.x + side * 0.04, gy + lift, _v1.z + z);
    ik2(rig, upName, loName, endName, _v2, limb.pole, { bindPole: limb.pole });
    _e1.set(0.1, side * 0.05, 0, 'YXZ');
    rig.q[endName].setFromEuler(_e1);
    if (rig.q[toeName]) rig.q[toeName].copy(rig.q[endName]);
  }

  // -------------------------------------------------------------------------
  _addHit(h) {
    if (!h) return;
    const bone = h.bone || this._boneForPart(h.part);
    if (!bone || !this.rig.q[bone]) return;
    let f = null;
    for (let i = 0; i < this.flinch.length; i++) if (this.flinch[i].bone === bone) { f = this.flinch[i]; break; }
    if (!f) {
      f = this._flinchPool.pop() || { bone: '', ax: new THREE.Vector3(), ang: new Spring(0, 13, 0.62), age: 0 };
      f.bone = bone; f.age = 0; f.ang.set(0);
      this.flinch.push(f);
    }
    const d = h.dir;
    if (d) {
      f.ax.set(d.x || 0, d.y || 0, d.z || 0);
      if (f.ax.lengthSq() < 1e-8) f.ax.set(1, 0, 0);
      else f.ax.normalize();
      // perpendicular axis for the flinch
      _v1.set(0, 1, 0);
      if (Math.abs(f.ax.y) > 0.9) _v1.set(1, 0, 0);
      f.ax.cross(_v1).normalize();
    } else f.ax.set(1, 0, 0);
    const mag = clamp((h.dmg || 20) / 45, 0.2, 2.2);
    f.ang.vel += mag * 3.2;
    f.age = 0;
  }

  _boneForPart(part) {
    if (part === 'head') return 'head';
    if (part === 'torso') return 'spine';
    if (part === 'arm') return this.rng() < 0.5 ? 'upperArmL' : 'upperArmR';
    if (part === 'leg') return this.rng() < 0.5 ? 'thighL' : 'thighR';
    return 'spine';
  }

  _applyFlinch(dt) {
    const rig = this.rig;
    for (let i = this.flinch.length - 1; i >= 0; i--) {
      const f = this.flinch[i];
      f.age += dt;
      if (f.age > 0.6) { this.flinch.splice(i, 1); this._flinchPool.push(f); continue; }
      f.ang.to(0, dt);
      const q = rig.q[f.bone];
      if (q && Math.abs(f.ang.value) > 1e-5) {
        _q1.setFromAxisAngle(f.ax, f.ang.value);
        q.multiply(_q1);
      }
    }
  }

  dispose() {
    this.flinch.length = 0;
    this._flinchPool.length = 0;
  }
}
