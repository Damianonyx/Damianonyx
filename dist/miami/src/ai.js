// src/ai.js
// Deterministic AI driver. Pure logic: no DOM, no three, runs in node.
// Follows the racing line + a personal lane offset, overtakes, avoids
// road-works, drifts tight corners and recovers when stuck.

import { clamp, lerp, smoothstep, wrapAngle } from './util.js';
import { TRACK } from './track.js';

const _atA = {};
const _atB = {};
const _pt = {};
const EMPTY = [];

const DRIFT_K = 1 / 62;        // enter drift above this curvature
const DRIFT_EXIT_K = 1 / 90;   // leave drift once the corner opens up
const DRIFT_SLIP = 0.22;       // rad of slip to hold while drifting
const WALL_D = 7.2;            // lateral limit the AI keeps to

export class Driver {
  constructor(car, opts = {}) {
    this.car = car;
    this.skill = clamp(opts.skill == null ? 0.9 : opts.skill, 0.5, 1.0);
    this.aggression = clamp(opts.aggression == null ? 0.5 : opts.aggression, 0, 1);
    this.lane = clamp(opts.lane == null ? 0 : opts.lane, -6, 6);
    const rng = opts.rng;
    this.preferSide = rng && typeof rng.chance === 'function'
      ? (rng.chance(0.5) ? 1 : -1)
      : ((car.id & 1) ? 1 : -1);

    this.bias = 0;
    this.gridD = null;

    this.passCar = null;
    this.passSide = 0;         // 0 none, +1 left, -1 right
    this.passT = 0;

    this.stuckT = 0;
    this.wrongT = 0;
    this.reverseT = 0;
    this.graceT = 2.5;          // don't trigger recovery during launch

    this.nitroTimer = 0;
    this.nitroCooldown = 0;

    this.driftState = 0;        // 0 none, 1 handbrake entry, 2 hold, 3 cooldown
    this.driftEntryT = 0;
    this.driftCooldown = 0;

    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
  }

  resetToLine() {
    const car = this.car;
    const s = Number.isFinite(car.s) ? car.s : 0;
    const a = TRACK.at(s);
    const d = a.line + this.lane;
    const p = TRACK.point(s, d);
    car.x = p.x; car.z = p.z; car.h = a.h;
    car.vx = 0; car.vz = 0; car.u = 0; car.v = 0;
    car.yawRate = 0; car.steer = 0; car.slip = 0;
    car.drifting = false; car.s = s; car.d = d;
    this.bias = 0;
    this.gridD = d;
    this.passCar = null;
    this.passSide = 0;
    this.passT = 0;
  }

  update(cars, dt, opts = {}) {
    const car = this.car;
    const list = cars || EMPTY;
    const pace = clamp(opts.pace == null ? 1 : opts.pace, 0.4, 1.6);
    const racing = opts.racing !== false;
    let driftEnabled = !!opts.drift;
    if (car.finished) driftEnabled = false;

    if (!Number.isFinite(car.s) || !Number.isFinite(car.d)) {
      const p = TRACK.project(car.x, car.z);
      car.s = p.s; car.d = p.d; car.idx = p.i;
    }
    const s = car.s;
    const d = car.d;
    const u = Number.isFinite(car.u) ? car.u : 0;
    const speed = u > 0 ? u : 0;
    const yawRate = Number.isFinite(car.yawRate) ? car.yawRate : 0;
    const slip = Number.isFinite(car.slip) ? car.slip : 0;
    const nitroLevel = Number.isFinite(car.nitro) ? car.nitro : 0;
    const progress = Number.isFinite(car.progress) ? car.progress : Infinity;
    const lap = Number.isFinite(car.lap) ? car.lap : 2;

    if (this.gridD == null) this.gridD = d;

    const a = TRACK.at(s, _atA);
    const k = a.k;
    const absK = k < 0 ? -k : k;

    const inp = this.input;
    let throttle = 0, brake = 0, steer = 0, handbrake = false, nitro = false;

    this.graceT = this.graceT > 0 ? this.graceT - dt : 0;

    // ---- stuck / wrong-way recovery ----
    if (this.graceT <= 0 && racing) {
      if (u < 2.0) this.stuckT += dt;
      else if (this.stuckT > 0) this.stuckT = Math.max(0, this.stuckT - dt * 3);
      const relH = wrapAngle(car.h - a.h);
      const wrongWay = relH > 2.0 || relH < -2.0;
      if (wrongWay && u < 4) this.wrongT += dt;
      else if (this.wrongT > 0) this.wrongT = Math.max(0, this.wrongT - dt * 3);
    }

    if (this.reverseT > 0) {
      this.reverseT -= dt;
      inp.throttle = 0; inp.brake = 1; inp.steer = 0;
      inp.handbrake = false; inp.nitro = false;
      if (this.reverseT <= 0) {
        const relH = wrapAngle(car.h - a.h);
        if (u < 2.0 || relH > 2.0 || relH < -2.0) this.resetToLine();
        this.stuckT = 0; this.wrongT = 0;
      }
      return inp;
    }
    if (this.graceT <= 0 && racing && (this.stuckT > 1.5 || this.wrongT > 1.0)) {
      this.reverseT = 1.0;
      this.stuckT = 0; this.wrongT = 0;
      inp.throttle = 0; inp.brake = 1; inp.steer = 0;
      inp.handbrake = false; inp.nitro = false;
      return inp;
    }

    // ---- look-ahead point and ideal (absolute) lateral target ----
    const look = clamp(7 + 0.38 * speed, 9, 38);
    const sLook = s + look;
    const aLook = TRACK.at(sLook, _atB);
    let idealD = clamp(aLook.line * 0.8 + this.lane, -6.3, 6.3);
    if (lap <= 1 && progress < 300) {
      idealD = lerp(this.gridD, idealD, smoothstep(70, 300, progress));
    }

    // ---- any car within 12 m suppresses the handbrake ----
    let nearCar = false;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === car) continue;
      const ox = o.x, oz = o.z;
      if (!Number.isFinite(ox) || !Number.isFinite(oz)) continue;
      const dx = ox - car.x, dz = oz - car.z;
      if (dx * dx + dz * dz < 144) { nearCar = true; break; }
    }

    // ---- lateral target: obstacles > pass > side-by-side > ideal ----
    let desiredD = idealD;
    let obstacleThreat = false;
    let bestObsDs = Infinity;
    const obs = TRACK.obstacles;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      const ds = TRACK.delta(s, o.s);
      if (ds > 0 && ds < 45) {
        const clear = 1.9 + o.r;
        const dd = d - o.d;
        const absDd = dd < 0 ? -dd : dd;
        if (absDd < clear + 1.0) {
          if (ds < bestObsDs) {
            bestObsDs = ds;
            let target = dd < 0 ? o.d - clear : o.d + clear;
            if (target < -7.0 || target > 7.0) {
              target = dd < 0 ? o.d + clear : o.d - clear;
            }
            target = clamp(target, -7.0, 7.0);
            desiredD = target;
            obstacleThreat = true;
          }
        }
      }
    }

    // ---- overtaking with hysteresis ----
    let passActive = false;
    if (this.passCar) {
      const pc = this.passCar;
      if (pc === car || !Number.isFinite(pc.s)) {
        this.passCar = null; this.passSide = 0; this.passT = 0;
      } else {
        const ds = TRACK.delta(s, pc.s);
        this.passT += dt;
        if (ds < -6 || this.passT > 4) {
          this.passCar = null; this.passSide = 0; this.passT = 0;
        } else {
          passActive = true;
          if (!obstacleThreat) {
            const side = this.passSide;
            desiredD = clamp(pc.d + (side === 1 ? -2.6 : 2.6), -7.0, 7.0);
          }
        }
      }
    }
    if (!obstacleThreat && !passActive) {
      let candidate = null;
      let bestDs = Infinity;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (o === car) continue;
        const os = o.s;
        if (!Number.isFinite(os)) continue;
        const ds = TRACK.delta(s, os);
        if (ds > 0 && ds < 26) {
          const lat = o.d - d;
          const absLat = lat < 0 ? -lat : lat;
          if (absLat < 2.3) {
            const ou = Number.isFinite(o.u) ? o.u : 0;
            if (ou < u - 0.3 && ds < bestDs) {
              bestDs = ds;
              candidate = o;
            }
          }
        }
      }
      if (candidate) {
        const od = candidate.d;
        let leftBlocked = false;
        let rightBlocked = false;
        for (let i = 0; i < list.length; i++) {
          const o = list[i];
          if (o === car || o === candidate) continue;
          const os = o.s;
          if (!Number.isFinite(os)) continue;
          const dsP = TRACK.delta(sLook, os);
          if (dsP > -10 && dsP < 10) {
            const odP = o.d;
            const latL = odP - (od - 2.6);
            const latR = odP - (od + 2.6);
            if ((latL < 0 ? -latL : latL) < 2.4) leftBlocked = true;
            if ((latR < 0 ? -latR : latR) < 2.4) rightBlocked = true;
          }
        }
        for (let i = 0; i < obs.length; i++) {
          const o = obs[i];
          const dsOb = TRACK.delta(s, o.s);
          if (dsOb > 0 && dsOb < 70) {
            if (o.d < od) leftBlocked = true;
            else if (o.d > od) rightBlocked = true;
          }
        }
        let side = 0;
        if (!leftBlocked && rightBlocked) side = 1;
        else if (!rightBlocked && leftBlocked) side = -1;
        else if (!leftBlocked && !rightBlocked) {
          const leftRoom = od + 4.4;
          const rightRoom = 4.4 - od;
          if (leftRoom > rightRoom + 0.4) side = 1;
          else if (rightRoom > leftRoom + 0.4) side = -1;
          else side = this.preferSide;
        }
        if (side !== 0) {
          this.passCar = candidate;
          this.passSide = side;
          this.passT = 0;
          passActive = true;
          desiredD = clamp(od + (side === 1 ? -2.6 : 2.6), -7.0, 7.0);
        }
      }
    }

    // ---- side-by-side (only when no obstacle / pass) ----
    if (!obstacleThreat && !passActive) {
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (o === car) continue;
        const os = o.s;
        if (!Number.isFinite(os)) continue;
        const ds = TRACK.delta(s, os);
        if (ds > -7 && ds < 7) {
          const lat = o.d - d;
          const absLat = lat < 0 ? -lat : lat;
          if (absLat < 2.2) {
            if (lat > 0) { const t = o.d - 2.4; if (t < desiredD) desiredD = t; }
            else { const t = o.d + 2.4; if (t > desiredD) desiredD = t; }
            desiredD = clamp(desiredD, -7.0, 7.0);
          }
        }
      }
    }

    // ---- rate-limited bias: target D = idealD + bias ----
    const biasTarget = desiredD - idealD;
    const maxRate = obstacleThreat ? 6 : 3.2;
    const biasDelta = biasTarget - this.bias;
    const maxStep = maxRate * dt;
    if (biasDelta > maxStep) this.bias += maxStep;
    else if (biasDelta < -maxStep) this.bias -= maxStep;
    else this.bias = biasTarget;
    const targetD = clamp(idealD + this.bias, -WALL_D, WALL_D);

    // ---- target speed from the braking-distance speed profile ----
    const skill = this.skill;
    const brakeDist = (speed * speed) / 42; // u^2 / (2 * 21)
    let vmin = Infinity;
    for (let i = 0; i <= 5; i++) {
      const ss = s + brakeDist * (i / 5);
      const aa = TRACK.at(ss, _atB);
      const vv = aa.vmax * skill;
      if (vv < vmin) vmin = vv;
    }
    let target = vmin * pace;
    const vHere = a.vmax * skill * pace;
    if (vHere < target) target = vHere;
    if (target > 90) target = 90;
    else if (target < 8) target = 8;
    if (car.finished && target > 15) target = 15;

    let trafficClose = false;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === car) continue;
      const os = o.s;
      if (!Number.isFinite(os)) continue;
      const ds = TRACK.delta(s, os);
      if (ds > 0 && ds < 16) {
        const lat = o.d - d;
        const absLat = lat < 0 ? -lat : lat;
        if (absLat < 2.5) trafficClose = true;
        if (absLat < 2.0) {
          const ou = Number.isFinite(o.u) ? o.u : 0;
          const blockTarget = ou + (ds - 6) * 0.4;
          if (blockTarget < target) target = blockTarget;
        }
      }
    }
    if (target < 5) target = 5;

    // ---- pure-pursuit steering ----
    const pLook = TRACK.point(sLook, targetD, _pt);
    const dx = pLook.x - car.x;
    const dz = pLook.z - car.z;
    const targetH = Math.atan2(dx, dz);
    const err = wrapAngle(targetH - car.h);
    const desiredYaw = 2 * Math.sin(err) * speed / look;
    const yawLimit = Math.min(speed / 8.5, (1.12 * 27) / Math.max(speed, 6));
    let steerCmd = -(desiredYaw) / Math.max(yawLimit, 0.15) + 0.12 * (yawRate - desiredYaw);

    // ---- drift state machine ----
    const driftCond = driftEnabled && absK > DRIFT_K && speed > 24 &&
      this.driftCooldown <= 0 && !trafficClose;
    if (this.driftState === 0) {
      if (driftCond) { this.driftState = 1; this.driftEntryT = 0.35; }
    } else if (this.driftState === 1) {
      this.driftEntryT -= dt;
      handbrake = !nearCar;
      if (this.driftEntryT <= 0) this.driftState = 2;
    } else if (this.driftState === 2) {
      const targetSlip = (k > 0 ? 1 : -1) * DRIFT_SLIP;
      steerCmd += 2.0 * (slip - targetSlip);
      if (absK < DRIFT_EXIT_K || speed < 18 || !driftEnabled ||
          slip > 0.55 || slip < -0.55 || d > 7.8 || d < -7.8) {
        this.driftState = 3;
        this.driftCooldown = 0.8;
      }
    }
    if (this.driftCooldown > 0) {
      this.driftCooldown -= dt;
      if (this.driftCooldown <= 0) {
        this.driftCooldown = 0;
        if (this.driftState === 3) this.driftState = 0;
      }
    }

    // ---- throttle / brake (proportional, dead-banded, no flutter) ----
    if (this.driftState === 1 || this.driftState === 2) {
      const minTarget = speed * 0.96;
      if (target < minTarget) target = minTarget;
    }
    const errSpeed = target - u;
    if (this.driftState === 1 || this.driftState === 2) {
      throttle = clamp(0.30 + errSpeed * 0.6, 0, 1);
      brake = 0;
    } else if (errSpeed > 0.5) {
      throttle = clamp(errSpeed * 0.55, 0, 1);
    } else if (errSpeed < -0.8) {
      throttle = 0;
      brake = clamp(-errSpeed * 0.32, 0, 1);
    } else {
      throttle = clamp(0.18 + errSpeed * 0.25, 0, 1);
    }

    // ---- nitro on straights, gated by aggression ----
    const onStraight = absK < 0.004 && slip < 0.05 && slip > -0.05;
    if (this.nitroTimer > 0) {
      this.nitroTimer -= dt;
      if (this.nitroTimer <= 0) this.nitroCooldown = 4 + (1 - this.aggression) * 5;
    } else if (onStraight && speed > 18 && nitroLevel > 0.2 &&
               this.nitroCooldown <= 0 && this.driftState === 0 &&
               !trafficClose && !car.finished) {
      this.nitroTimer = 1.0 + this.aggression * 1.8;
    }
    nitro = this.nitroTimer > 0 && onStraight && nitroLevel > 0.02 &&
            this.driftState === 0 && !car.finished;

    steer = clamp(steerCmd, -1, 1);
    if (!Number.isFinite(steer)) steer = 0;
    inp.throttle = throttle;
    inp.brake = brake;
    inp.steer = steer;
    inp.handbrake = handbrake;
    inp.nitro = nitro;
    return inp;
  }
}
