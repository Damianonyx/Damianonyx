import * as THREE from 'three';
import { clamp, damp, smoothstep, wrapAngle } from './util.js';
import { TRACK } from './track.js';

const DEG = Math.PI / 180;

const BASE_FOV = 58;
const BASE_DIST = 5.4;
const BASE_HEIGHT = 1.75;
const LOOK_AHEAD = 7.0;
const LOOK_HEIGHT = 0.95;
const MAX_DRIFT_YAW = 20 * DEG;
const MAX_ROLL = 2.2 * DEG;
const WALL_CLAMP = 13.0;

// module-level temporaries — never allocate inside the update loop
const _look = new THREE.Vector3();

function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// Exact critically-damped spring step on a scalar {x, v} towards `target`.
function springTo(s, target, omega, dt) {
  if (dt <= 0) return;
  const e = Math.exp(-omega * dt);
  const x0 = s.x - target;
  const v0 = s.v;
  const nx = (x0 + (v0 + omega * x0) * dt) * e;
  const nv = (v0 - omega * (v0 + omega * x0) * dt) * e;
  s.x = target + nx;
  s.v = nv;
}

export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.yaw = 0;
    this.yawVel = 0;
    this.sDist = { x: BASE_DIST, v: 0 };
    this.sHeight = { x: BASE_HEIGHT, v: 0 };
    this.sFov = { x: BASE_FOV, v: 0 };
    this.sLat = { x: 0, v: 0 };
    this.roll = 0;
    this.shakeAmp = 0;
    this.prevSpeed = 0;
    this.accelSm = 0;
    this.time = 0;
    this.mode = 'chase';
    this.tvS = 0;
    this.orbitPhase = 0;
    this._camHint = -1;
    this._carHint = -1;
  }

  reset(car) {
    const cx = car.x ?? 0, cz = car.z ?? 0;
    const h = car.h ?? 0;
    const vx = car.vx ?? 0, vz = car.vz ?? 0;
    const speed = car.speed != null ? Math.abs(car.speed) : Math.hypot(vx, vz);
    this.yaw = h;
    this.yawVel = 0;
    this.sDist.x = BASE_DIST; this.sDist.v = 0;
    this.sHeight.x = BASE_HEIGHT; this.sHeight.v = 0;
    this.sFov.x = BASE_FOV; this.sFov.v = 0;
    this.sLat.x = 0; this.sLat.v = 0;
    this.roll = 0;
    this.shakeAmp = 0;
    this.prevSpeed = speed;
    this.accelSm = 0;
    this.time = 0;
    this.mode = 'chase';
    this.orbitPhase = 0;
    this._camHint = -1;
    this._carHint = -1;
    const carS = TRACK.project(cx, cz, this._carHint).s;
    this.tvS = TRACK.wrap(carS + 100);
    this.update(0, car, { mode: 'chase' });
  }

  addShake(a) {
    this.shakeAmp = Math.min(this.shakeAmp + a, 2.0);
  }

  _springYaw(target, omega, dt) {
    if (dt <= 0) return;
    const err = wrapAngle(target - this.yaw);
    const e = Math.exp(-omega * dt);
    const x0 = err;
    const v0 = this.yawVel;
    const nx = (x0 + (v0 + omega * x0) * dt) * e;
    const nv = (v0 - omega * (v0 + omega * x0) * dt) * e;
    this.yaw = target + nx;
    this.yawVel = nv;
  }

  _apply(x, y, z, look, roll, fov) {
    const cam = this.camera;
    cam.position.set(x, y, z);
    cam.up.set(0, 1, 0);
    cam.lookAt(look);
    if (roll !== 0) cam.rotateZ(roll);
    if (Math.abs(cam.fov - fov) > 1e-3) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }

  update(dt, car, opts = {}) {
    const mode = opts.mode || 'chase';
    const shakeScale = opts.shake == null ? 1 : opts.shake;
    const cx = car.x ?? 0, cz = car.z ?? 0;
    const h = car.h ?? 0;
    const vx = car.vx ?? 0, vz = car.vz ?? 0;
    const speed = car.speed != null ? Math.abs(car.speed) : Math.hypot(vx, vz);
    const nitro = !!car.nitro;
    const steer = car.steer ?? 0;

    if (dt > 0) this.time += dt;

    if (mode !== this.mode) {
      this.mode = mode;
      if (mode === 'tv') {
        const carS = TRACK.project(cx, cz, this._carHint).s;
        this.tvS = TRACK.wrap(carS + 100);
      }
    }

    const speedFactor = smoothstep(2, 14, speed);

    let accel = 0;
    if (dt > 0) {
      accel = (speed - this.prevSpeed) / dt;
      this.prevSpeed = speed;
    }
    this.accelSm = damp(this.accelSm, accel, 6, dt);

    if (mode === 'chase' || mode === 'close') {
      this._updateChase(dt, mode, cx, cz, h, vx, vz, speed, nitro, steer, speedFactor, shakeScale);
    } else if (mode === 'bonnet') {
      this._updateBonnet(dt, cx, cz, h);
    } else if (mode === 'orbit') {
      this._updateOrbit(dt, cx, cz);
    } else if (mode === 'tv') {
      this._updateTV(dt, cx, cz);
    }
  }

  _updateChase(dt, mode, cx, cz, h, vx, vz, speed, nitro, steer, speedFactor, shakeScale) {
    const baseDist = mode === 'close' ? 4.3 : BASE_DIST;
    const baseHeight = mode === 'close' ? 1.25 : BASE_HEIGHT;
    const lookAhead = mode === 'close' ? 6.0 : LOOK_AHEAD;

    // --- target yaw: blend of heading and velocity direction ---
    const velAngle = Math.atan2(vx, vz);
    const drift = wrapAngle(velAngle - h);
    const fwdSpeed = vx * Math.sin(h) + vz * Math.cos(h);
    const forwardFactor = smoothstep(-1, 2, fwdSpeed);
    const blend = 0.55 * speedFactor * forwardFactor;
    const off = clamp(drift * blend, -MAX_DRIFT_YAW, MAX_DRIFT_YAW);
    const targetYaw = h + off;
    this._springYaw(targetYaw, 7.0, dt);

    // --- fov / distance: keep the car's angular size roughly constant ---
    const speedKmh = speed * 3.6;
    const fovTarget = BASE_FOV + (nitro ? 22 : 14) * smoothstep(0, 300, speedKmh);
    let distTarget = baseDist * Math.tan(BASE_FOV * 0.5 * DEG) / Math.tan(fovTarget * 0.5 * DEG);
    distTarget += clamp(this.accelSm * 0.05, -0.7, 0.9);

    const latTarget = clamp(drift * 0.8 * speedFactor * forwardFactor, -0.8, 0.8);
    const rollTarget = clamp(-steer * MAX_ROLL * speedFactor, -MAX_ROLL, MAX_ROLL);

    springTo(this.sDist, distTarget, 6, dt);
    springTo(this.sHeight, baseHeight, 6, dt);
    springTo(this.sFov, fovTarget, 5, dt);
    springTo(this.sLat, latTarget, 5, dt);
    this.roll = damp(this.roll, rollTarget, 5, dt);

    // --- camera position in the car's frame ---
    const yaw = this.yaw;
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const fx = sy, fz = cy;
    const rx = -cy, rz = sy;
    const dist = this.sDist.x;
    const lat = this.sLat.x;
    const height = this.sHeight.x;
    const groundY = TRACK.groundY(cx, cz);

    let camX = cx - fx * dist + rx * lat;
    let camZ = cz - fz * dist + rz * lat;
    let camY = groundY + height;

    // high-speed micro vibration (smooth, tiny)
    const vib = speedFactor * 0.004;
    camX += Math.sin(this.time * 31.0) * vib;
    camY += Math.sin(this.time * 43.0 + 0.7) * vib * 0.6;
    camZ += Math.cos(this.time * 37.0) * vib;

    // impact shake (decays quickly)
    const s = this.shakeAmp * shakeScale;
    let roll = this.roll;
    if (s > 1e-4) {
      camX += Math.sin(this.time * 57.0) * s * 0.10;
      camY += Math.sin(this.time * 71.0 + 1.7) * s * 0.10;
      camZ += Math.cos(this.time * 63.0) * s * 0.10;
      roll += Math.sin(this.time * 49.0) * s * 0.03;
    }
    roll += Math.sin(this.time * 29.0) * speedFactor * 0.0006;
    this.shakeAmp = damp(this.shakeAmp, 0, 8, dt);

    camY = Math.max(camY, 0.6);

    // lateral clamp: never leave |d| > 13 of the track
    const proj = TRACK.project(camX, camZ, this._camHint);
    this._camHint = proj.i;
    if (Math.abs(proj.d) > WALL_CLAMP) {
      const cl = TRACK.point(proj.s, Math.sign(proj.d) * WALL_CLAMP);
      camX = cl.x; camZ = cl.z;
    }

    // look target: horizontal aim passes through the car (keeps it centred),
    // vertical aim at LOOK_HEIGHT (lower-middle of the frame)
    let dx = cx - camX, dz = cz - camZ;
    let len = Math.hypot(dx, dz);
    if (len < 1e-4) { dx = fx; dz = fz; len = 1; }
    const dirx = dx / len, dirz = dz / len;
    let lookY = LOOK_HEIGHT;
    lookY -= clamp(-this.accelSm * 0.015, 0, 0.12) * 4.0; // brake nose-dip
    _look.set(cx + dirx * lookAhead, lookY, cz + dirz * lookAhead);

    this._apply(camX, camY, camZ, _look, roll, this.sFov.x);
  }

  _updateBonnet(dt, cx, cz, h) {
    const fx = Math.sin(h), fz = Math.cos(h);
    const groundY = TRACK.groundY(cx, cz);
    const camX = cx + fx * 1.1;
    const camZ = cz + fz * 1.1;
    const camY = Math.max(groundY + 1.05, 0.6);
    _look.set(cx + fx * 40, 1.3, cz + fz * 40);
    this.roll = damp(this.roll, 0, 5, dt);
    this.sFov.x = damp(this.sFov.x, 70, 5, dt);
    this._apply(camX, camY, camZ, _look, this.roll, this.sFov.x);
  }

  _updateOrbit(dt, cx, cz) {
    const angle = this.time * 0.12 + this.orbitPhase;
    const radius = 6.5;
    const height = 1.75 + 0.45 * Math.sin(this.time * 0.25);
    const groundY = TRACK.groundY(cx, cz);
    const camX = cx + Math.sin(angle) * radius;
    const camZ = cz + Math.cos(angle) * radius;
    const camY = Math.max(groundY + height, 0.6);
    _look.set(cx, 0.8, cz);
    this.roll = damp(this.roll, 0, 5, dt);
    this.sFov.x = damp(this.sFov.x, 50, 5, dt);
    this._apply(camX, camY, camZ, _look, this.roll, this.sFov.x);
  }

  _updateTV(dt, cx, cz) {
    const carProj = TRACK.project(cx, cz, this._carHint);
    this._carHint = carProj.i;
    const carS = carProj.s;
    let guard = 0;
    while (TRACK.delta(this.tvS, carS) > 45 && guard++ < 32) {
      this.tvS = TRACK.wrap(this.tvS + 140);
    }
    const idx = Math.floor(this.tvS / 140);
    const side = hash(idx * 2 + 1) > 0.5 ? 1 : -1;
    const d = side * (9.3 + hash(idx * 2 + 2) * 0.6);
    const height = 1.2 + hash(idx * 3 + 5) * 2.8;
    const p = TRACK.point(this.tvS, d);
    const camX = p.x, camZ = p.z;
    const camY = Math.max(TRACK.groundY(p.x, p.z) + height, 0.6);
    _look.set(cx, 0.8, cz);
    const distToCar = Math.hypot(cx - camX, cz - camZ);
    const fovTarget = clamp(BASE_FOV * 12 / Math.max(distToCar, 12), 18, BASE_FOV);
    this.sFov.x = damp(this.sFov.x, fovTarget, 4, dt);
    this.roll = damp(this.roll, 0, 5, dt);
    this._apply(camX, camY, camZ, _look, this.roll, this.sFov.x);
  }
}
