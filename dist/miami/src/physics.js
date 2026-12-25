// src/physics.js
// Deterministic arcade vehicle model, car-car and obstacle collision.
// Pure logic: no DOM, no three, runs in node. Safe at dt = 1/120.

import { clamp, lerp, damp, smoothstep, wrapAngle } from './util.js';
import { TRACK } from './track.js';

const GEAR_TOP = [17, 28, 40, 53, 66, 79, 104];
const GEAR_N = GEAR_TOP.length;
const REDLINE = 8500;
const IDLE_RPM = 900;
const MAX_RPM = 8600;
const CIRCLE_R = 1.02;
const CIRCLE_OFF = 1.2;
const GRAVITY = 9.81;
const WALL_REST = 0.22;

// Reused track sample (TRACK.at writes into it).
const _at = { x: 0, z: 0, tx: 0, tz: 0, rx: 0, rz: 0, h: 0, k: 0, line: 0, vmax: 0 };

function num(x, d) {
  return (typeof x === 'number' && isFinite(x)) ? x : d;
}

// Exact critically damped spring, velocity stored on the object.
function springTo(obj, key, velKey, target, omega, dt) {
  const x = obj[key];
  const v = obj[velKey];
  const A = x - target;
  const B = v + omega * A;
  const e = Math.exp(-omega * dt);
  const t = A + B * dt;
  obj[key] = target + t * e;
  obj[velKey] = (B - omega * t) * e;
}

export function makeCar(id, spec) {
  const sp = spec || {};
  return {
    id: id,
    name: sp.name || ('CAR ' + id),
    color: sp.color === undefined ? 0xffffff : sp.color,
    number: sp.number === undefined ? id : sp.number,
    x: 0, z: 0, h: 0, vx: 0, vz: 0, yawRate: 0, steer: 0,
    throttle: 0, brake: 0, u: 0, v: 0, speed: 0, slip: 0,
    drifting: false, driftTime: 0, driftScore: 0,
    nitro: 1, boosting: false,
    rpm: IDLE_RPM, gear: 1, shiftT: 0,
    wheelRot: 0, wheelSteer: 0,
    pitch: 0, roll: 0, heave: 0,
    s: 0, d: 0, idx: 0, lap: 0, progress: 0, nextCp: 0,
    finished: false, finishTime: 0, bestLap: 0, lapStart: 0, wrongWay: false,
    spec: {
      power: Math.max(0.2, num(sp.power, 1)),
      grip: Math.max(0.2, num(sp.grip, 1)),
      top: Math.max(0.2, num(sp.top, 1)),
      handling: Math.max(0.2, num(sp.handling, 1))
    },
    hitT: 0, slipstream: 0, skid: 0,
    // internal
    _gripBlend: 0, _driftExit: 0, _lastS: -1, _wrongT: 0, _wallT: 0,
    _pitchV: 0, _rollV: 0, _heaveV: 0, _accel: 0
  };
}

// Teleport / grid placement. Keeps lap bookkeeping untouched.
export function placeCar(car, x, z, h) {
  car.x = x; car.z = z; car.h = wrapAngle(h);
  car.vx = 0; car.vz = 0; car.yawRate = 0;
  car.u = 0; car.v = 0; car.speed = 0; car.slip = 0;
  car.steer = 0; car.throttle = 0; car.brake = 0;
  car.drifting = false; car.driftTime = 0; car._gripBlend = 0; car._driftExit = 0;
  car.pitch = 0; car.roll = 0; car.heave = 0;
  car._pitchV = 0; car._rollV = 0; car._heaveV = 0;
  car.wrongWay = false; car._wrongT = 0;
  car.boosting = false; car.skid = 0; car.hitT = 0; car._wallT = 0;
  const p = TRACK.project(x, z, -1);
  car.s = p.s; car.d = p.d; car.idx = p.i; car._lastS = p.s;
}

export function stepCar(car, input, dt, env) {
  if (!(dt > 0)) return;
  if (dt > 0.05) dt = 0.05;
  const spec = car.spec;
  const inp = input || {};
  const thr = clamp(num(inp.throttle, 0), 0, 1);
  const brk = clamp(num(inp.brake, 0), 0, 1);
  const stIn = clamp(num(inp.steer, 0), -1, 1);
  const hb = !!inp.handbrake;
  const nit = !!inp.nitro;
  const assist = clamp(num(inp.assist, 0), 0, 1);
  // AI cars (no steering assist) take half the wall-contact penalties.
  const wallPenalty = assist > 0 ? 1 : 0.5;
  const onHit = (env && env.onHit) || null;
  const others = (env && env.cars) || null;

  car.throttle = thr;
  car.brake = brk;
  car.hitT = Math.max(0, car.hitT - dt);
  car._wallT = Math.max(0, car._wallT - dt);
  if (car.shiftT > 0) car.shiftT = Math.max(0, car.shiftT - dt);

  // ---- steering ------------------------------------------------------
  let steerLambda = Math.abs(stIn) < 1e-4 ? 13 : 9;
  if (assist > 0) {
    // Counter-steer help: releasing the keys kills yaw quickly.
    if (Math.abs(stIn) < 0.05) steerLambda = 13;
    // Less nervous steering at high speed.
    else if (car.speed > 40) steerLambda = 7;
  }
  car.steer = damp(car.steer, stIn, steerLambda, dt);
  const steer = car.steer;

  // ---- decompose velocity into the car frame -------------------------
  let sh = Math.sin(car.h);
  let ch = Math.cos(car.h);
  let u = car.vx * sh + car.vz * ch;
  let v = car.vx * -ch + car.vz * sh;
  if (!isFinite(u)) u = 0;
  if (!isFinite(v)) v = 0;
  const u0 = u;
  const slip0 = Math.atan2(v, Math.max(u, 2));
  const uMag = Math.abs(u);

  // ---- yaw target ----------------------------------------------------
  const aLat = 27 * spec.grip;
  let yawTarget = -steer * Math.min(uMag / 8.5, 1.12 * aLat / Math.max(uMag, 6));
  if (u < -0.5) yawTarget = -yawTarget * 0.7; // reverse steering
  // Understeer limit: tyres cannot make more than aLat of lateral accel.
  const yawCap = (aLat * 0.98) / Math.max(uMag, 1.5);
  if (yawTarget > yawCap) yawTarget = yawCap;
  else if (yawTarget < -yawCap) yawTarget = -yawCap;

  // ---- drift state machine ------------------------------------------
  const wantDrift = u > 15 && Math.abs(steer) > 0.2 &&
    (hb || (brk > 0.7 && Math.abs(steer) > 0.75 && u > 25));
  if (!car.drifting && wantDrift) {
    car.drifting = true;
    car.driftTime = 0;
    car._driftExit = 0;
  }
  if (car.drifting) {
    car.driftTime += dt;
    if (Math.abs(slip0) < 0.07 && !hb) car._driftExit += dt;
    else car._driftExit = 0;
    if (car._driftExit > 0.15 || u < 11) {
      car.drifting = false;
      car.driftTime = 0;
      car._driftExit = 0;
    }
  }
  car._gripBlend = damp(car._gripBlend, car.drifting ? 1 : 0, 8, dt);
  const gb = car._gripBlend;

  if (car.drifting) {
    yawTarget *= 1.5;
    const a = Math.abs(slip0);
    if (a > 0.34) {
      const fade = 1 - smoothstep(0.34, 0.60, a);
      if ((yawTarget > 0 && slip0 > 0) || (yawTarget < 0 && slip0 < 0)) {
        yawTarget *= fade;
      }
    }
  }

  // ---- arcade steering assist (human player only) --------------------
  // Gentle corner preview / lane keeping plus wall avoidance. Only active
  // when the player is not drifting, not handbraking and moving forward.
  if (assist > 0 && !car.drifting && !hb && u > 8) {
    TRACK.at(car.s, _at);
    const baseH = _at.h;
    const baseRx = _at.rx;
    const baseRz = _at.rz;
    // Look ahead: average curvature at 0.25u and 0.5u down the track.
    const k1 = TRACK.at(car.s + 0.25 * u, _at).k;
    const k2 = TRACK.at(car.s + 0.5 * u, _at).k;
    const kAhead = (k1 + k2) * 0.5;
    const rel = wrapAngle(car.h - baseH);
    const free = (1 - Math.abs(steer)) * (1 - Math.abs(steer));
    if (Math.abs(rel) < 0.9) {
      yawTarget += assist * free * (0.85 * u * kAhead - 2.2 * rel);
      // Re-apply the understeer cap after the assist correction.
      if (yawTarget > yawCap) yawTarget = yawCap;
      else if (yawTarget < -yawCap) yawTarget = -yawCap;
    }
    // Wall avoidance: nudge the nose away when close to a barrier and
    // closing on it. Active even while steering, at half weight.
    const dAbs = Math.abs(car.d);
    if (dAbs > TRACK.wall - 3.0) {
      const side = car.d >= 0 ? 1 : -1;
      const vLat = car.vx * baseRx + car.vz * baseRz;
      const closing = vLat * side;
      if (closing > 0) {
        const scale = clamp((dAbs - (TRACK.wall - 3.0)) / 2.0, 0, 1) *
          clamp(closing / 6, 0, 1);
        const w = 1 - 0.5 * clamp(Math.abs(steer) * 4, 0, 1);
        // d > 0 is the right side; turning away from it is a left turn
        // (positive yaw), so the subtracted sign is -side.
        const awaySign = -side;
        yawTarget -= assist * 1.2 * scale * w * awaySign;
      }
    }
  }

  // Less nervous steering for the assisted player: scale the yaw rate.
  if (assist > 0) yawTarget *= lerp(1, 0.86, assist);
  const yawLambda = (assist > 0 && Math.abs(stIn) < 0.05) ? 13 : 9;
  car.yawRate = damp(car.yawRate, yawTarget, yawLambda * spec.handling, dt);

  // ---- slipstream ----------------------------------------------------
  let slipT = 0;
  if (others) {
    for (let i = 0; i < others.length; i++) {
      const o = others[i];
      if (o === car) continue;
      const dx = o.x - car.x;
      const dz = o.z - car.z;
      const fd = dx * sh + dz * ch;
      if (fd > 5 && fd < 28) {
        const ld = dx * -ch + dz * sh;
        if (ld > -2.2 && ld < 2.2) { slipT = 1; break; }
      }
    }
  }
  car.slipstream = damp(car.slipstream, slipT, 3.5, dt);

  // ---- longitudinal forces ------------------------------------------
  let aE = Math.min(11.5, 620 * spec.power / (Math.max(u, 0) + 1)) * thr;
  if (car.shiftT > 0) aE *= 0.65;
  car.boosting = nit && car.nitro > 0.02 && u > 8;
  if (car.boosting) aE += 8.5;

  let drag = 0.0007 * u * u * (1 / (spec.top * spec.top)) + 0.25;
  if (car.boosting) drag *= 0.72;
  drag *= 1 - 0.2 * car.slipstream;

  u += aE * dt;
  u -= Math.sign(u) * drag * dt;

  if (brk > 0.01) {
    if (u > 0.8) u = Math.max(0, u - 24 * brk * dt);
    else u = Math.max(-9, u - 5.0 * brk * dt);
  }
  if (thr < 0.05 && Math.abs(u) > 0.05) {
    u -= Math.sign(u) * 1.6 * dt * (1 - thr);
  }

  // ---- nitro ---------------------------------------------------------
  if (car.boosting) {
    car.nitro = Math.max(0, car.nitro - 0.24 * dt);
  } else {
    let regen = 0.018;
    if (car.drifting) regen += 0.13 * Math.min(1, Math.abs(slip0) / 0.45);
    regen += 0.05 * car.slipstream;
    car.nitro = Math.min(1, car.nitro + regen * dt);
  }

  // ---- drift drag (along the velocity vector) ------------------------
  if (gb > 0.001) {
    const spd = Math.hypot(u, v);
    if (spd > 0.1) {
      const k = 1 - Math.min(0.5, 3.2 * Math.abs(Math.sin(slip0)) * gb * dt / spd);
      u *= k;
      v *= k;
    }
  }

  // ---- lateral grip --------------------------------------------------
  const spBefore = Math.hypot(u, v);
  let decay = lerp(9, 1.75, gb);
  const latAcc = decay * Math.abs(v);
  if (latAcc > aLat) decay *= aLat / latAcc;
  v *= Math.exp(-decay * dt);
  if (gb > 0.001 && spBefore > 1e-4) {
    // Rotate the velocity toward the nose instead of killing speed.
    const uu = Math.sqrt(Math.max(spBefore * spBefore - v * v, 0)) * (u < 0 ? -1 : 1);
    u = lerp(u, uu, gb);
  }

  // ---- recompose velocity in the OLD frame, then rotate the heading --
  car.vx = u * sh - v * ch;
  car.vz = u * ch + v * sh;
  car.h = wrapAngle(car.h + car.yawRate * dt);
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // ---- wheels --------------------------------------------------------
  car.wheelRot += (u / 0.34) * dt;
  car.wheelSteer = -steer * 0.5 * (1 - 0.55 * clamp(u / 60, 0, 1)) + slip0 * 0.7;

  // ---- gearbox -------------------------------------------------------
  const uAbs = Math.abs(u);
  let g = car.gear - 1;
  if (g < 0) g = 0; else if (g >= GEAR_N) g = GEAR_N - 1;
  let lo = g === 0 ? 0 : GEAR_TOP[g - 1];
  let hi = GEAR_TOP[g];
  let frac = (uAbs - lo) / (hi - lo);
  if (frac > 0.97 && car.gear < GEAR_N) {
    car.gear++;
    car.shiftT = 0.09;
    g++;
  } else if (frac < 0.55 && car.gear > 1) {
    car.gear--;
    car.shiftT = 0.09;
    g--;
  }
  lo = g === 0 ? 0 : GEAR_TOP[g - 1];
  hi = GEAR_TOP[g];
  frac = clamp((uAbs - lo) / (hi - lo), 0, 1);
  const moving = clamp(uAbs / 3, 0, 1);
  const flare = thr * (1 - clamp(uAbs / 10, 0, 1)) * 2200;
  const idleRpm = IDLE_RPM + flare + (car.boosting ? 700 : 0);
  const rpmTarget = lerp(idleRpm, REDLINE * (0.45 + 0.55 * frac), moving);
  car.rpm = clamp(damp(car.rpm, rpmTarget, 18, dt), IDLE_RPM, MAX_RPM);

  // ---- body attitude -------------------------------------------------
  const accel = (u - u0) / dt;
  car._accel = accel;
  const pitchT = accel >= 0 ? (accel / 11.5) * 0.022 : (accel / 24) * 0.034;
  springTo(car, 'pitch', '_pitchV', pitchT, 9, dt);
  springTo(car, 'roll', '_rollV', u * car.yawRate * 0.0016, 8, dt);
  springTo(car, 'heave', '_heaveV', -Math.abs(accel) * 0.0009, 12, dt);

  // ---- walls ---------------------------------------------------------
  let proj = TRACK.project(car.x, car.z, car.idx);
  let wallHit = false;
  let scraped = false;
  for (let iter = 0; iter < 2; iter++) {
    TRACK.at(proj.s, _at);
    const rel = wrapAngle(car.h - _at.h);
    let e = Math.abs(Math.cos(rel)) + 2.25 * Math.abs(Math.sin(rel));
    if (e > 1.7) e = 1.7;
    const over = Math.abs(proj.d) + e - TRACK.wall;
    if (over <= 0) break;
    // Scraping friction: 5 m/s^2 along the tangent while in contact.
    if (!scraped) {
      scraped = true;
      const tx = _at.tx;
      const tz = _at.tz;
      const vt = car.vx * tx + car.vz * tz;
      const dv = Math.min(Math.abs(vt), 5 * dt * wallPenalty);
      const sgn = vt < 0 ? -1 : 1;
      car.vx -= sgn * dv * tx;
      car.vz -= sgn * dv * tz;
    }
    const side = proj.d >= 0 ? 1 : -1;
    car.x -= _at.rx * side * over;
    car.z -= _at.rz * side * over;
    const nx = _at.rx * side;
    const nz = _at.rz * side;
    const vn = car.vx * nx + car.vz * nz;
    if (vn > 0) {
      car.vx -= (1 + WALL_REST) * vn * nx;
      car.vz -= (1 + WALL_REST) * vn * nz;
      const vt = car.vx * _at.tx + car.vz * _at.tz;
      // Small-angle contact is a scrape: barely any tangential speed loss.
      const k = vn < 5 ? 1 - 0.010 * vn : 1 - Math.min(0.35, 0.018 * vn);
      car.vx -= vt * (1 - k) * _at.tx;
      car.vz -= vt * (1 - k) * _at.tz;
      const impact = Math.min(1, vn / 8);
      const vt0 = car.vx * _at.tx + car.vz * _at.tz;
      const targetH = _at.h + (vt0 < 0 ? Math.PI : 0);
      const dh = wrapAngle(targetH - car.h);
      car.h = wrapAngle(car.h + dh * Math.min(1, dt * (2.5 + 11 * impact)));
      car.yawRate *= 1 - 0.6 * impact;
      if (vn > 6) {
        car.drifting = false;
        car.driftTime = 0;
        car._gripBlend = 0;
        car._driftExit = 0;
      }
      car.hitT = 0.3;
      if (vn > 1.2 && onHit && !wallHit && car._wallT <= 0) {
        wallHit = true;
        car._wallT = 0.35;
        // Extra penalty for a solid wall hit: tangential speed loss and
        // nitro drain (halved for AI cars).
        const pen = clamp(0.03 + 0.012 * vn, 0, 0.16) * wallPenalty;
        car.vx -= vt0 * pen * _at.tx;
        car.vz -= vt0 * pen * _at.tz;
        car.nitro = Math.max(0, car.nitro - 0.05 * wallPenalty);
        onHit({ type: 'wall', x: car.x, z: car.z, force: vn, side: side });
      }
    }
    proj = TRACK.project(car.x, car.z, car.idx);
  }
  car.s = proj.s; car.d = proj.d; car.idx = proj.i;

  // ---- progress / wrong way -----------------------------------------
  if (car._lastS < 0) car._lastS = proj.s;
  let ds = TRACK.delta(car._lastS, proj.s);
  if (!isFinite(ds) || Math.abs(ds) > 60) ds = 0;
  car.progress += ds;
  car._lastS = proj.s;
  const fwdAlong = car.vx * _at.tx + car.vz * _at.tz;
  if (fwdAlong < -2 && car.speed > 4) car._wrongT += dt;
  else car._wrongT = Math.max(0, car._wrongT - dt * 2);
  car.wrongWay = car._wrongT > 0.4;

  // ---- final state ---------------------------------------------------
  sh = Math.sin(car.h);
  ch = Math.cos(car.h);
  car.u = car.vx * sh + car.vz * ch;
  car.v = car.vx * -ch + car.vz * sh;
  car.speed = Math.hypot(car.vx, car.vz);
  car.slip = Math.atan2(car.v, Math.max(car.u, 2));
  if (car.drifting) car.driftScore += car.speed * Math.abs(car.slip) * dt * 10;

  const skidT = clamp(Math.abs(car.slip) / 0.30, 0, 1) * clamp(car.u / 8, 0, 1) +
    (hb && car.speed > 3 ? 0.45 : 0);
  car.skid = damp(car.skid, clamp(skidT, 0, 1), 10, dt);

  // ---- numerical safety ---------------------------------------------
  if (!isFinite(car.x)) car.x = 0;
  if (!isFinite(car.z)) car.z = 0;
  if (!isFinite(car.h)) car.h = 0;
  if (!isFinite(car.vx)) car.vx = 0;
  if (!isFinite(car.vz)) car.vz = 0;
  if (!isFinite(car.yawRate)) car.yawRate = 0;
  if (!isFinite(car.nitro)) car.nitro = 1;
  if (!isFinite(car.rpm)) car.rpm = IDLE_RPM;
  if (!isFinite(car.progress)) car.progress = 0;
  if (!isFinite(car.driftScore)) car.driftScore = 0;
  if (car.speed > 160) {
    const k = 160 / car.speed;
    car.vx *= k; car.vz *= k; car.speed = 160;
  }
  if (car.gear < 1) car.gear = 1; else if (car.gear > GEAR_N) car.gear = GEAR_N;
}

// ---------------------------------------------------------------------
// Car-car: two circles of r = 1.02 at +/- 1.2 m along the heading.
export function collideCars(cars, dt, onHit) {
  if (!cars) return;
  const n = cars.length;
  for (let i = 0; i < n; i++) {
    const a = cars[i];
    const ax0 = a.x, az0 = a.z;
    const asx = Math.sin(a.h), acx = Math.cos(a.h);
    for (let j = i + 1; j < n; j++) {
      const b = cars[j];
      const dx0 = b.x - ax0, dz0 = b.z - az0;
      if (dx0 * dx0 + dz0 * dz0 > 42.25) continue;
      const bsx = Math.sin(b.h), bcx = Math.cos(b.h);
      let hitForce = 0, hx = 0, hz = 0;
      for (let ca = 0; ca < 2; ca++) {
        const oa = ca === 0 ? -CIRCLE_OFF : CIRCLE_OFF;
        const ax = ax0 + asx * oa, az = az0 + acx * oa;
        for (let cb = 0; cb < 2; cb++) {
          const ob = cb === 0 ? -CIRCLE_OFF : CIRCLE_OFF;
          const bx = b.x + bsx * ob, bz = b.z + bcx * ob;
          let dx = bx - ax, dz = bz - az;
          let d2 = dx * dx + dz * dz;
          const rr = CIRCLE_R * 2;
          if (d2 >= rr * rr) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-4) { dx = 1; dz = 0; d = 1; }
          const inv = 1 / d;
          const nx = dx * inv, nz = dz * inv;
          const pen = rr - d;
          a.x -= nx * pen * 0.5; a.z -= nz * pen * 0.5;
          b.x += nx * pen * 0.5; b.z += nz * pen * 0.5;
          const rvx = b.vx - a.vx, rvz = b.vz - a.vz;
          const vn = rvx * nx + rvz * nz;
          if (vn < 0) {
            const jimp = -(1 + 0.35) * vn * 0.5;
            a.vx -= jimp * nx; a.vz -= jimp * nz;
            b.vx += jimp * nx; b.vz += jimp * nz;
            const leverA = oa * (asx * nz - acx * nx);
            const leverB = ob * (bsx * nz - bcx * nx);
            a.yawRate += jimp * leverA * 0.45;
            b.yawRate -= jimp * leverB * 0.45;
            const f = -vn;
            if (f > hitForce) {
              hitForce = f;
              hx = (ax + bx) * 0.5;
              hz = (az + bz) * 0.5;
            }
          }
        }
      }
      if (hitForce > 1.2) {
        a.hitT = 0.25; b.hitT = 0.25;
        if (onHit) onHit({ type: 'car', a: a, b: b, x: hx, z: hz, force: hitForce });
      }
    }
  }
}

// ---------------------------------------------------------------------
// Scripted road-works obstacles. state[i] mirrors obstacles[i].
export function collideObstacles(car, obstacles, state, onHit) {
  if (!obstacles || !state) return;
  const n = obstacles.length;
  for (let i = 0; i < n; i++) {
    const ob = obstacles[i];
    const s = state[i];
    if (!s) continue;
    if (s.moved && (s.y || 0) > 0.25) continue;
    const dx = s.x - car.x, dz = s.z - car.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > 64) continue;

    if (ob.type === 'barrier') {
      const rr = ob.r + 1.0;
      if (d2 >= rr * rr) continue;
      let d = Math.sqrt(d2);
      if (d < 1e-4) d = 1e-4;
      const nx = dx / d, nz = dz / d;
      const pen = rr - d;
      car.x -= nx * pen;
      car.z -= nz * pen;
      const vn = car.vx * nx + car.vz * nz;
      if (vn < 0) {
        car.vx -= 1.2 * vn * nx;
        car.vz -= 1.2 * vn * nz;
        const tx = -nz, tz = nx;
        const vt = car.vx * tx + car.vz * tz;
        const loss = Math.min(0.35, Math.abs(vn) * 0.06);
        car.vx -= vt * loss * tx;
        car.vz -= vt * loss * tz;
        car.hitT = 0.3;
        if (onHit) onHit({ type: 'barrier', x: car.x, z: car.z, force: -vn });
      }
      continue;
    }

    const rr = ob.r + 1.05;
    if (d2 >= rr * rr) continue;
    let d = Math.sqrt(d2);
    if (d < 1e-4) d = 1e-4;
    const nx = dx / d, nz = dz / d;
    if (!s.moved) { s.ox = s.x; s.oz = s.z; s.ory = s.ry || 0; }
    const sp1 = Math.sin(i * 12.9898) * 2.6;
    const sp2 = Math.cos(i * 78.233) * 2.6;
    if (ob.type === 'barrel') {
      s.vx = car.vx * 0.45 + nx * 1.5 + sp1 * 0.5;
      s.vz = car.vz * 0.45 + nz * 1.5 + sp2 * 0.5;
      s.vy = 2.0 + Math.abs(Math.sin(i * 2.9)) * 1.5;
      s.wx = Math.sin(i * 0.9) * 6;
      s.wz = Math.cos(i * 1.7) * 6;
      s.wy = Math.sin(i * 4.1) * 5;
      car.vx = car.vx * 0.86 - nx * 2.0;
      car.vz = car.vz * 0.86 - nz * 2.0;
      if (onHit) onHit({ type: 'barrel', x: s.x, z: s.z, force: car.speed });
    } else {
      s.vx = car.vx * 0.6 + nx * 2.5 + sp1;
      s.vz = car.vz * 0.6 + nz * 2.5 + sp2;
      s.vy = 3.2 + Math.abs(Math.sin(i * 3.71)) * 2.8;
      s.wx = Math.sin(i * 1.37) * 10;
      s.wz = Math.cos(i * 2.11) * 10;
      s.wy = Math.sin(i * 5.3) * 8;
      car.vx *= 0.98;
      car.vz *= 0.98;
      if (onHit) onHit({ type: 'cone', x: s.x, z: s.z, force: car.speed });
    }
    s.moved = true;
    s.resetT = 0;
  }
}

// ---------------------------------------------------------------------
export function stepObstacles(state, dt, cars) {
  if (!state || !(dt > 0)) return;
  for (let i = 0; i < state.length; i++) {
    const s = state[i];
    if (!s || !s.moved) continue;
    s.resetT = (s.resetT || 0) + dt;
    s.vy = (s.vy || 0) - GRAVITY * dt;
    s.x += (s.vx || 0) * dt;
    s.y = (s.y || 0) + s.vy * dt;
    s.z += (s.vz || 0) * dt;
    if (s.y < 0) {
      s.y = 0;
      if (s.vy < 0) s.vy = -s.vy * 0.32;
      if (Math.abs(s.vy) < 0.7) s.vy = 0;
      const f = Math.exp(-3.2 * dt);
      s.vx = (s.vx || 0) * f;
      s.vz = (s.vz || 0) * f;
      const w = Math.exp(-4 * dt);
      s.wx = (s.wx || 0) * w;
      s.wy = (s.wy || 0) * w;
      s.wz = (s.wz || 0) * w;
    }
    s.rx = (s.rx || 0) + (s.wx || 0) * dt;
    s.ry = (s.ry || 0) + (s.wy || 0) * dt;
    s.rz = (s.rz || 0) + (s.wz || 0) * dt;

    if (s.resetT > 12) {
      let clear = true;
      if (cars) {
        for (let j = 0; j < cars.length; j++) {
          const c = cars[j];
          const dx = c.x - s.x, dz = c.z - s.z;
          if (dx * dx + dz * dz < 3600) { clear = false; break; }
        }
      }
      if (clear) {
        s.x = s.ox === undefined ? s.x : s.ox;
        s.z = s.oz === undefined ? s.z : s.oz;
        s.y = 0;
        s.rx = 0; s.ry = s.ory || 0; s.rz = 0;
        s.vx = 0; s.vy = 0; s.vz = 0;
        s.wx = 0; s.wy = 0; s.wz = 0;
        s.moved = false;
        s.resetT = 0;
      }
    }
  }
}
