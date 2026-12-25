import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep, wrapAngle } from './util.js';
import { TRACK } from './track.js';

const DEG = Math.PI / 180;

const BASE_FOV = 56;             // vertical fov at standstill (deg)
const BASE_DIST = 6.1;           // chase distance behind the car (m)
const BASE_HEIGHT = 2.05;        // chase camera height above ground (m)
const LOOK_AHEAD = 8.0;          // look target ahead of the car (m)
const LOOK_HEIGHT = 0.95;        // look target height (m)
const MAX_DRIFT_YAW = 9 * DEG;   // wanted lag: heading + clamp(0.40 * drift, ±9°)
const YAW_CLAMP = 16 * DEG;      // hard limit between camera yaw and car heading
const MAX_ROLL = 1.6 * DEG;
const MAX_LAT = 0.35;            // lateral camera offset (m)
const MIN_DIST = 4.9;            // never closer than this (chase)
const WALL_CLAMP = 13.0;
const WALL_LIFT = 0.35;          // rise instead of closing in when wall-clamped
const YAW_OMEGA = 11.0;          // yaw spring on the relative error (feed-forward)
const FOV_OMEGA = 4.0;
const DIST_OMEGA = 5.0;
const DIST_HIGH_KMH = 300;
const DIST_HIGH = 5.7;           // distance at 300 km/h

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
    this.yaw = 0;          // absolute camera yaw (rad)
    this.yawVel = 0;       // rate of the *relative* yaw error (rad/s)
    this.yawErr = 0;       // camera yaw - car heading (rad)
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
    this.yawErr = 0;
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

  // Critically damped spring on the *relative* yaw error (camera yaw - heading).
  // Integrating the difference instead of the absolute angle gives the
  // heading-rate feed-forward for free: the car's own rotation carries the
  // camera along, so it stays directly behind even in fast corners.
  _stepYawError(errTarget, omega, dt) {
    if (dt <= 0) return;
    const e = Math.exp(-omega * dt);
    const x0 = this.yawErr - errTarget;
    const v0 = this.yawVel;
    const nx = (x0 + (v0 + omega * x0) * dt) * e;
    const nv = (v0 - omega * (v0 + omega * x0) * dt) * e;
    this.yawErr = errTarget + nx;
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
    const menu = !!opts.menu;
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
      } else if (mode === 'chase' || mode === 'close') {
        // cut back behind the car without a jump: keep the current relative angle
        this.yawErr = clamp(wrapAngle(this.yaw - h), -YAW_CLAMP, YAW_CLAMP);
        this.yawVel = 0;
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
      this._updateOrbit(dt, cx, cz, h, menu);
    } else if (mode === 'tv') {
      this._updateTV(dt, cx, cz);
    }
  }

  _updateChase(dt, mode, cx, cz, h, vx, vz, speed, nitro, steer, speedFactor, shakeScale) {
    const close = mode === 'close';
    const baseDist = close ? BASE_DIST * 0.8 : BASE_DIST;
    const baseHeight = close ? 1.35 : BASE_HEIGHT;
    const lookAhead = close ? LOOK_AHEAD * 0.8 : LOOK_AHEAD;
    const minDist = Math.min(MIN_DIST, baseDist);

    // --- yaw: directly behind the car. Target is the heading plus a small,
    // clamped lag (0.40 * drift, max 9°) so a slice of flank stays visible. ---
    const velAngle = Math.atan2(vx, vz);
    const drift = wrapAngle(velAngle - h);
    const fwdSpeed = vx * Math.sin(h) + vz * Math.cos(h);
    const forwardFactor = smoothstep(-1, 2, fwdSpeed);
    const errTarget = clamp(0.40 * drift, -MAX_DRIFT_YAW, MAX_DRIFT_YAW);
    this._stepYawError(errTarget, YAW_OMEGA, dt);
    this.yaw = h + this.yawErr;
    // hard soft-clamp: the camera may never be more than 16° off the heading
    const relYaw = wrapAngle(this.yaw - h);
    if (Math.abs(relYaw) > YAW_CLAMP) {
      const lim = Math.sign(relYaw) * YAW_CLAMP;
      this.yaw = h + lim;
      this.yawErr = lim;
      this.yawVel = 0;
    }

    // --- fov: 56 at rest -> 66 at 300 km/h, +6 with nitro ---
    const speedKmh = speed * 3.6;
    const fovTarget = BASE_FOV + 10 * smoothstep(0, DIST_HIGH_KMH, speedKmh) + (nitro ? 6 : 0);

    // --- distance: mild speed pull-back plus acceleration / nitro pull-away ---
    const speedPull = lerp(1, DIST_HIGH / BASE_DIST, smoothstep(0, DIST_HIGH_KMH, speedKmh));
    const accelTerm = clamp(this.accelSm * 0.07 + (nitro ? 0.2 : 0), -0.7, 0.9);
    const distTarget = clamp(baseDist * speedPull + accelTerm, minDist, baseDist + 1.2);

    const latTarget = clamp(drift * 0.6 * speedFactor * forwardFactor, -MAX_LAT, MAX_LAT);
    const rollTarget = clamp(-steer * MAX_ROLL * speedFactor, -MAX_ROLL, MAX_ROLL);

    springTo(this.sDist, distTarget, DIST_OMEGA, dt);
    springTo(this.sHeight, baseHeight, 6, dt);
    springTo(this.sFov, fovTarget, FOV_OMEGA, dt);
    springTo(this.sLat, latTarget, 5, dt);
    this.roll = damp(this.roll, rollTarget, 5, dt);

    // --- camera position in the car's frame ---
    const yaw = this.yaw;
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const fx = sy, fz = cy;
    const rx = -cy, rz = sy;
    const dist = Math.max(minDist, this.sDist.x);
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

    // lateral clamp: never leave |d| > 13 of the track. If that would drag the
    // camera closer than minDist to the car, rise by WALL_LIFT instead.
    const proj = TRACK.project(camX, camZ, this._camHint);
    this._camHint = proj.i;
    if (Math.abs(proj.d) > WALL_CLAMP) {
      const cl = TRACK.point(proj.s, Math.sign(proj.d) * WALL_CLAMP);
      camX = cl.x; camZ = cl.z;
      if (Math.hypot(camX - cx, camZ - cz) < minDist) camY += WALL_LIFT;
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

  _updateOrbit(dt, cx, cz, h, menu) {
    let angle;
    let radius;
    let height;
    if (menu) {
      // Attract mode: swing between a front three-quarter and a side view
      // (camera in front of the car, looking back at it) so the nose and the
      // flank are always visible while the car drives.
      angle = h + 0.75 + 0.55 * Math.sin(this.time * 0.13);
      radius = 6.8;
      height = 1.25 + 0.3 * Math.sin(this.time * 0.21);
    } else {
      angle = this.time * 0.12 + this.orbitPhase;
      radius = 6.5;
      height = 1.75 + 0.45 * Math.sin(this.time * 0.25);
    }
    let camX = cx + Math.sin(angle) * radius;
    let camZ = cz + Math.cos(angle) * radius;
    if (menu) {
      // Never end up inside a barrier / building: clamp the camera to the road.
      const proj = TRACK.project(camX, camZ, this._camHint);
      this._camHint = proj.i;
      if (Math.abs(proj.d) > 8.5) {
        const cl = TRACK.point(proj.s, (proj.d > 0 ? 1 : -1) * 8.5);
        camX = cl.x;
        camZ = cl.z;
      }
    }
    const camY = Math.max(TRACK.groundY(camX, camZ) + height, 0.6);
    _look.set(cx, 0.8, cz);
    this.roll = damp(this.roll, 0, 5, dt);
    this.sFov.x = damp(this.sFov.x, 50, 5, dt);
    if (menu) {
      // Frame the car at ~70% of the picture width: aim the look point to the
      // LEFT of the viewing direction by 0.40 * tan(fov/2) * aspect * distance.
      const tanHalf = Math.tan(this.sFov.x * DEG * 0.5);
      const aspect = this.camera.aspect || 1;
      let dx = cx - camX;
      let dz = cz - camZ;
      let len = Math.hypot(dx, dz);
      if (len < 1e-4) {
        dx = Math.sin(h);
        dz = Math.cos(h);
        len = 1;
      }
      const dist = Math.hypot(dx, 0.8 - camY, dz);
      const shift = 0.40 * tanHalf * aspect * dist;
      // left of the viewing direction (dx, dz) is (dz, -dx)
      _look.x += (dz / len) * shift;
      _look.z += (-dx / len) * shift;
    }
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
