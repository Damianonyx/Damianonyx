import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep, angDiff, TAU } from '../core/math.js';
import { Rng } from '../core/rng.js';
import { valueNoise } from '../player/camera.js';

const DEG = Math.PI / 180;
const MAX_LOOK_RATE = 260 * DEG;
const LOOK_OMEGA = 11.5;
const HAND_NOISE = 0.15 * DEG;
const FIXED_MAX_DT = 1 / 30;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _point = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

function wrap(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
function finite(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
function horiz(ax, az, bx, bz) { return Math.hypot(bx - ax, bz - az); }

function defineAlias(obj, name, value) {
  Object.defineProperty(obj, name, {
    value, writable: true, enumerable: false, configurable: true
  });
}

function makeIntent() {
  const it = {
    mx: 0, my: 0, lookX: 0, lookY: 0,
    fire: false, firePressed: false, aim: false, sprint: false,
    crouchPressed: false, jumpPressed: false, reload: false,
    interactPressed: false, interact: false, slot: -1, wheel: 0,
    melee: false, grenade: false, heal: false, light: false,
    pausePressed: false, assist: 0
  };
  // The current Player also accepts these direct movement/action aliases.
  // Non-enumerable keeps the public intent shape identical to Input.sample.
  defineAlias(it, 'moveX', 0);
  defineAlias(it, 'moveZ', 0);
  defineAlias(it, 'moveWorld', true);
  defineAlias(it, 'crouchToggle', false);
  defineAlias(it, 'flashlight', false);
  return it;
}

export class Bot {
  constructor(G) {
    this.G = G;
    this.intent = makeIntent();
    this.status = 'idle';
    this.log = [];
    this.time = 0;
    this.dt = 0;
    this.gen = null;
    this._genDone = false;

    this.lookMode = 'ahead';
    this.lookPoint = new THREE.Vector3();
    this.aimOverride = null;
    this._override = { yaw: 0, pitch: 0 };
    this.moveGoal = null;
    this.path = null;
    this.pathIndex = 0;
    this.repath = 0;
    this._goalKey = '';
    this._fightOpts = null;
    this._moving = false;
    this._lastMoveAmount = 0;
    this._lastPos = new THREE.Vector3();
    this._stuckT = 0;
    this._stuckTotal = 0;
    this._stuckAction = 0;
    this._strafeT = 0;
    this._strafeSign = 1;
    this._unstick = null;

    this._aimYaw = 0;
    this._aimPitch = 0;
    this._aimVelYaw = 0;
    this._aimVelPitch = 0;
    this._aimInit = false;
    this._targetYaw = 0;
    this._targetPitch = 0;
    this._aimError = 0;
    this.aimYaw = 0;
    this.aimPitch = 0;
    this._noiseSeed = 17.31;

    this._shotClock = 0;
    this._burstPause = 0;
    this._burstLeft = 0;
    this._reloadCd = 0;
    this._healCd = 0;
    this._meleeCd = 0;
    this._lightCd = 0;
    this._weaponCd = 0;
    this._grenadeCd = 0;
    this._autoGrenadeCd = 0;
    this._errorT = 0;
    this._errorYaw = 0;
    this._errorPitch = 0;
    this.lightDesired = null;
    this.weaponDesired = null;
    this._threat = null;
    this._barrelTarget = null;
    this._dodgeDir = new THREE.Vector3();
    this._dodgeAmount = 0;
    this._dodgeRun = false;
    this._jumpRequested = false;
    this._point = new THREE.Vector3();
    this._aimPt = new THREE.Vector3();
    this._lastStatus = '';
    this.reset();
  }

  reset() {
    this.gen = null;
    this._genDone = false;
    this.status = 'idle';
    this.time = 0;
    this.dt = 0;
    this.lookMode = 'ahead';
    this.aimOverride = null;
    this.moveGoal = null;
    this.path = null;
    this.pathIndex = 0;
    this.repath = 0;
    this._goalKey = '';
    this._fightOpts = null;
    this._moving = false;
    this._lastMoveAmount = 0;
    this._stuckT = 0;
    this._stuckTotal = 0;
    this._stuckAction = 0;
    this._strafeT = 0;
    this._unstick = null;
    this._aimInit = false;
    this._aimVelYaw = 0;
    this._aimVelPitch = 0;
    this._aimError = 0;
    this._shotClock = 0;
    this._burstPause = 0;
    this._burstLeft = 0;
    this._reloadCd = 0;
    this._healCd = 0;
    this._meleeCd = 0;
    this._lightCd = 0;
    this._weaponCd = 0;
    this._grenadeCd = 0;
    this._autoGrenadeCd = 0;
    this._errorT = 0;
    this._errorYaw = 0;
    this._errorPitch = 0;
    this.lightDesired = null;
    this.weaponDesired = null;
    this._threat = null;
    this._barrelTarget = null;
    this._dodgeAmount = 0;
    this._jumpRequested = false;
    const p = this.G.player;
    if (p) {
      this._lastPos.copy(p.pos);
      this._aimYaw = p.aimYaw;
      this._aimPitch = p.aimPitch;
      this.aimYaw = p.aimYaw;
      this.aimPitch = p.aimPitch;
    }
    this._resetFrame();
  }

  _log(message) {
    this.log.push({ t: this.G.time || 0, status: this.status, message: String(message) });
    if (this.log.length > 200) this.log.shift();
  }

  _setStatus(s) {
    if (s !== this._lastStatus) {
      this._lastStatus = s;
      this.status = s;
      this._log(s);
    } else this.status = s;
  }

  script(fn) {
    if (!fn) { this.gen = null; return this; }
    this.gen = typeof fn === 'function' ? fn.call(this) : fn;
    this._genDone = false;
    return this;
  }

  update(dt) {
    dt = clamp(finite(dt, 0), 0, FIXED_MAX_DT);
    this.dt = dt;
    this.time += dt;
    this._resetFrame();
    this._tick(dt);
    this._updateStuck(dt);
    if (this.gen) {
      try {
        const r = this.gen.next();
        if (r.done) {
          this.gen = null;
          this._genDone = true;
          this._fightOpts = null;
          this._moving = false;
          this._setStatus('idle');
        }
      } catch (err) {
        this._log('script error: ' + (err && err.message ? err.message : err));
        this.gen = null;
        this._fightOpts = null;
        this._moving = false;
        this._setStatus('idle');
      }
    } else {
      this.lookAhead();
    }
    this._updateLook(dt);
    this._buildIntent();
    return this.intent;
  }

  _resetFrame() {
    const it = this.intent;
    it.mx = 0; it.my = 0; it.lookX = 0; it.lookY = 0;
    it.fire = false; it.firePressed = false; it.aim = false; it.sprint = false;
    it.crouchPressed = false; it.jumpPressed = false; it.reload = false;
    it.interactPressed = false; it.interact = false; it.slot = -1; it.wheel = 0;
    it.melee = false; it.grenade = false; it.heal = false; it.light = false;
    it.pausePressed = false; it.assist = 0;
    it.moveX = 0; it.moveZ = 0; it.moveWorld = true;
    it.crouchToggle = false; it.flashlight = false;
    this._dodgeAmount = 0;
    this._dodgeRun = false;
    this._jumpRequested = false;
  }

  _tick(dt) {
    this._shotClock = Math.max(0, this._shotClock - dt);
    this._burstPause = Math.max(0, this._burstPause - dt);
    this._reloadCd = Math.max(0, this._reloadCd - dt);
    this._healCd = Math.max(0, this._healCd - dt);
    this._meleeCd = Math.max(0, this._meleeCd - dt);
    this._lightCd = Math.max(0, this._lightCd - dt);
    this._weaponCd = Math.max(0, this._weaponCd - dt);
    this._grenadeCd = Math.max(0, this._grenadeCd - dt);
    this._autoGrenadeCd = Math.max(0, this._autoGrenadeCd - dt);
    this._strafeT -= dt;
    this._stuckAction = Math.max(0, this._stuckAction - dt);
    this.repath -= dt;
    if (this._strafeT <= 0) {
      this._strafeT = 0.9 + this.G.rng.range(0, 0.8);
      if (this.G.rng.chance(0.35)) this._strafeSign *= -1;
    }
    this._errorT -= dt;
    if (this._errorT <= 0) {
      this._errorT = 0.16 + this.G.rng.range(0, 0.08);
      const skill = 0.8;
      this._errorYaw = this.G.rng.gauss() * (1 - skill) * 0.020;
      this._errorPitch = this.G.rng.gauss() * (1 - skill) * 0.014;
    }
  }

  _updateStuck(dt) {
    const p = this.G.player;
    if (!p) return;
    const moved = horiz(p.pos.x, p.pos.z, this._lastPos.x, this._lastPos.z);
    this._lastPos.copy(p.pos);
    if (this._moving && this._lastMoveAmount > 0.3 && moved < 0.012) {
      this._stuckT += dt;
      this._stuckTotal += dt;
    } else if (moved >= 0.012 || !this._moving) {
      this._stuckT = Math.max(0, this._stuckT - dt * 2);
      if (!this._moving) this._stuckTotal = 0;
    }
    if (this._stuckT > 0.6 && this._stuckAction <= 0) {
      this._stuckAction = 0.55;
      this._stuckT = 0;
      this._strafeSign = this.G.rng.chance(0.5) ? 1 : -1;
      const ahead = this._obstacleAhead();
      if (ahead || this.G.rng.chance(0.22)) this._jumpRequested = true;
    }
    if (this._stuckTotal > 3.0) {
      this._stuckTotal = 0;
      this.path = null;
      this.repath = 0;
      if (this.G.nav) {
        const n = this.G.nav.nearest(p.pos.x, p.pos.z);
        this._unstick = { x: n.x, z: n.z };
      }
      this._stuckAction = 0.8;
    }
    if (this._jumpRequested) {
      this.intent.jumpPressed = true;
      this._jumpRequested = false;
    }
  }

  _obstacleAhead() {
    const G = this.G, p = G.player;
    if (!G.physics || !G.physics.raycast) return false;
    const yaw = p.aimYaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const h = G.physics.raycast(p.pos.x, p.pos.y + 0.55, p.pos.z, fx, 0, fz, 1.25, { sight: true });
    return !!h && h.t < 1.1;
  }

  // -----------------------------------------------------------------------
  // looking: a critically damped spring, closed against the real player aim
  // -----------------------------------------------------------------------
  lookAt(x, y, z) {
    this.lookPoint.set(finite(x, 0), finite(y, 0), finite(z, 0));
    this.lookMode = 'point';
    return this;
  }

  lookAhead() {
    this.lookMode = 'ahead';
    return this;
  }

  _cameraPosition(out) {
    const G = this.G, p = G.player;
    const c = G.camera;
    if (c && c.position && p) {
      const d = c.position.distanceTo(p.pos);
      if (d < 30 && isFinite(c.position.x)) { out.copy(c.position); return out; }
    }
    if (p && typeof p.eye === 'function') { p.eye(out); return out; }
    out.set(p ? p.pos.x : 0, p ? p.pos.y + 1.55 : 1.55, p ? p.pos.z : 0);
    return out;
  }

  _updateLook(dt) {
    const G = this.G, p = G.player, it = this.intent;
    if (!p) return;
    if (!this._aimInit) {
      this._aimYaw = p.aimYaw;
      this._aimPitch = p.aimPitch;
      this._aimVelYaw = 0;
      this._aimVelPitch = 0;
      this._aimInit = true;
    }

    let targetYaw = this._aimYaw;
    let targetPitch = this._aimPitch;
    if (this.aimOverride) {
      targetYaw = this.aimOverride.yaw;
      targetPitch = this.aimOverride.pitch;
    } else if (this.lookMode === 'point') {
      this._cameraPosition(_cam);
      const dx = this.lookPoint.x - _cam.x;
      const dy = this.lookPoint.y - _cam.y;
      const dz = this.lookPoint.z - _cam.z;
      targetYaw = Math.atan2(dx, dz);
      targetPitch = Math.atan2(dy, Math.max(0.001, Math.hypot(dx, dz)));
    } else {
      const yaw = p.aimYaw;
      let fx = Math.sin(yaw), fz = Math.cos(yaw);
      if (this._moving && p.moveDirWorld) {
        fx = p.moveDirWorld.x; fz = p.moveDirWorld.z;
        const l = Math.hypot(fx, fz);
        if (l > 0.01) { fx /= l; fz /= l; }
      }
      const speed = Math.hypot(p.vel.x, p.vel.z);
      const ahead = 4.5 + Math.min(3, speed * 0.45);
      targetYaw = Math.atan2(fx, fz);
      targetPitch = -0.035;
      this.lookPoint.set(p.pos.x + fx * ahead, p.pos.y + 1.35, p.pos.z + fz * ahead);
    }

    // Low-frequency cosmetic hand noise; gameplay error is applied to the
    // target point separately and comes from G.rng.
    targetYaw += valueNoise(this.time * 0.61 + this._noiseSeed) * HAND_NOISE;
    targetPitch += valueNoise(this.time * 0.77 + this._noiseSeed * 1.7) * HAND_NOISE * 0.7;
    targetPitch = clamp(targetPitch, -1.30, 1.30);
    this._targetYaw = targetYaw;
    this._targetPitch = targetPitch;

    const ey = angDiff(this._aimYaw, targetYaw);
    const ep = targetPitch - this._aimPitch;
    const ay = LOOK_OMEGA * LOOK_OMEGA * ey - 2 * LOOK_OMEGA * this._aimVelYaw;
    const ap = LOOK_OMEGA * LOOK_OMEGA * ep - 2 * LOOK_OMEGA * this._aimVelPitch;
    this._aimVelYaw = clamp(this._aimVelYaw + ay * dt, -MAX_LOOK_RATE, MAX_LOOK_RATE);
    this._aimVelPitch = clamp(this._aimVelPitch + ap * dt, -MAX_LOOK_RATE, MAX_LOOK_RATE);
    this._aimYaw = wrap(this._aimYaw + this._aimVelYaw * dt);
    this._aimPitch = clamp(this._aimPitch + this._aimVelPitch * dt, -1.35, 1.35);

    // The spring is the desired angular velocity; the delta below closes the
    // loop on the actual aim every frame and never teleports the camera.
    const maxStep = MAX_LOOK_RATE * dt;
    const dy = clamp(angDiff(p.aimYaw, this._aimYaw), -maxStep, maxStep);
    const dp = clamp(this._aimPitch - p.aimPitch, -maxStep, maxStep);
    it.lookX = dy;
    it.lookY = -dp;
    this.aimYaw = wrap(p.aimYaw + dy);
    this.aimPitch = clamp(p.aimPitch + dp, -1.35, 1.35);
    this._aimError = Math.hypot(angDiff(this.aimYaw, targetYaw), this.aimPitch - targetPitch);
  }

  // -----------------------------------------------------------------------
  // movement and navigation
  // -----------------------------------------------------------------------
  _setMoveWorld(dx, dz, amount, run) {
    const it = this.intent, p = this.G.player;
    amount = clamp(finite(amount, 0), 0, 1);
    let l = Math.hypot(dx, dz);
    if (l < 1e-6 || amount <= 0) {
      it.mx = 0; it.my = 0; it.moveX = 0; it.moveZ = 0; it.sprint = false;
      this._lastMoveAmount = 0;
      return;
    }
    dx /= l; dz /= l;
    const yaw = p ? p.aimYaw : 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const mx = dx * rx + dz * rz;
    const my = dx * fx + dz * fz;
    it.mx = mx * amount;
    it.my = my * amount;
    it.moveX = dx * amount;
    it.moveZ = dz * amount;
    it.moveWorld = true;
    it.sprint = !!run && amount > 0.45;
    this._lastMoveAmount = amount;
  }

  _stopMove() {
    this._setMoveWorld(0, 0, 0, false);
    this._moving = false;
    this._lastMoveAmount = 0;
  }

  _goalSpec(x, z, opts) {
    opts = opts || {};
    if (x && typeof x === 'object') {
      const o = x; opts = z || {};
      return { x: finite(o.x, 0), z: finite(o.z, 0), stop: finite(opts.stop, 0.6), run: !!opts.run, timeout: finite(opts.timeout, 45), fight: !!opts.fight };
    }
    return { x: finite(x, 0), z: finite(z, 0), stop: finite(opts.stop, 0.6), run: !!opts.run, timeout: finite(opts.timeout, 45), fight: !!opts.fight };
  }

  *moveTo(x, z, opts) {
    opts = opts || {};
    const goal = this._goalSpec(x, z, opts);
    this.moveGoal = goal;
    this._moving = true;
    this._stuckT = 0;
    this._stuckTotal = 0;
    this._unstick = null;
    this.path = null;
    this.repath = 0;
    this._goalKey = goal.x.toFixed(2) + ',' + goal.z.toFixed(2);
    this._fightOpts = goal.fight ? { leash: { x: goal.x, z: goal.z, r: 9 }, keepGoal: true } : null;
    this._setStatus(goal.fight ? 'moving + fighting' : 'moving');
    let elapsed = 0;
    const timeout = goal.timeout;
    while (elapsed < timeout) {
      this._navStep();
      if (this._fightOpts) this._combatStep(this.dt, this._fightOpts);
      if (this._atGoal()) break;
      elapsed += this.dt;
      yield;
    }
    this._stopMove();
    this._fightOpts = null;
    this.moveGoal = null;
  }

  goTo(x, z, opts) { return this.moveTo(x, z, opts); }

  _atGoal() {
    const g = this.moveGoal, p = this.G.player;
    if (!g || !p) return true;
    return horiz(p.pos.x, p.pos.z, g.x, g.z) <= g.stop;
  }

  _navStep() {
    const G = this.G, p = G.player, g = this.moveGoal;
    if (!g || !p) { this._stopMove(); return; }
    const dxg = g.x - p.pos.x, dzg = g.z - p.pos.z;
    const distGoal = Math.hypot(dxg, dzg);
    if (distGoal <= g.stop) { this._stopMove(); return; }

    let tx = g.x, tz = g.z;
    if (this._unstick) {
      tx = this._unstick.x; tz = this._unstick.z;
      if (horiz(p.pos.x, p.pos.z, tx, tz) < 0.55) this._unstick = null;
    }

    if (G.nav && typeof G.nav.path === 'function' && !this._unstick) {
      const key = g.x.toFixed(2) + ',' + g.z.toFixed(2);
      if (!this.path || this.repath <= 0 || key !== this._goalKey) {
        this.path = G.nav.path(p.pos.x, p.pos.z, g.x, g.z);
        this.pathIndex = this.path && this.path.length > 1 ? 1 : 0;
        this.repath = 0.5;
        this._goalKey = key;
      }
    }
    if (this.path && this.path.length > 1 && !this._unstick) {
      let guard = 0;
      while (this.pathIndex < this.path.length - 1 && guard++ < 32) {
        const n = this.path[this.pathIndex];
        if (horiz(p.pos.x, p.pos.z, n.x, n.z) < 0.55) this.pathIndex++;
        else break;
      }
      if (this.pathIndex < this.path.length) {
        const n = this.path[this.pathIndex];
        tx = n.x; tz = n.z;
      }
    }

    // Direct steering for the last few metres avoids waypoint orbiting.
    if (!this.path && G.nav && typeof G.nav.walkable === 'function') {
      if (G.nav.walkable(g.x, g.z) && distGoal < 9) { tx = g.x; tz = g.z; }
    }
    if (this.path && this.pathIndex === this.path.length - 1) { tx = g.x; tz = g.z; }

    let dx = tx - p.pos.x, dz = tz - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-5) { this._stopMove(); return; }
    dx /= d; dz /= d;

    if (this._stuckAction > 0) {
      const sx = -dz * this._strafeSign, sz = dx * this._strafeSign;
      dx = sx; dz = sz;
    }
    let amount = 1;
    if (distGoal < Math.max(2.2, g.stop * 3)) {
      amount = clamp(distGoal / Math.max(0.5, g.stop * 2.2), 0.12, 1);
      amount = smoothstep(0, 1, amount);
    }
    if (this._stuckAction > 0) amount = 0.75;
    this._setMoveWorld(dx, dz, amount, g.run && distGoal > 2.0);
  }

  *wait(seconds) {
    let t = 0;
    const end = Math.max(0, finite(seconds, 0));
    while (t < end) { t += this.dt; yield; }
  }

  *waitUntil(fn, timeout = 5) {
    let t = 0;
    const end = Math.max(0, finite(timeout, 5));
    while (t < end) {
      let ok = false;
      try { ok = !!fn(); } catch (e) { ok = false; }
      if (ok) return true;
      t += this.dt;
      yield;
    }
    return false;
  }

  *idle(seconds = 1) {
    this.lookAhead();
    this._stopMove();
    yield* this.wait(seconds);
  }

  *jump() {
    this.intent.jumpPressed = true;
    yield;
    yield* this.wait(0.25);
  }

  *climb() {
    this.lookAhead();
    this.intent.jumpPressed = true;
    yield* this.waitUntil(() => this.G.player.mode === 'climb', 0.45);
    yield* this.waitUntil(() => this.G.player.mode !== 'climb', 2.0);
  }

  *crouch(on = true) {
    const p = this.G.player;
    if (p && !!p.crouch !== !!on) this.intent.crouchToggle = true;
    yield;
    yield* this.wait(0.12);
  }

  *reload() {
    this.intent.reload = true;
    yield;
    yield* this.waitUntil(() => !this.G.weapons || !this.G.weapons.reloading, 4.5);
  }

  *heal() {
    this.intent.heal = true;
    yield;
    yield* this.waitUntil(() => !this.G.player || !this.G.player.healing, 2.8);
  }

  setLight(on) {
    this.lightDesired = !!on;
    this._lightCd = 0;
  }

  *light(on = true) {
    this.setLight(on);
    yield* this.wait(0.2);
  }

  setWeapon(id) {
    this.weaponDesired = id;
    this._weaponCd = 0;
  }

  _weaponIndex(id) {
    if (id === 'rifle' || id === 0 || id === 'w_rifle') return 0;
    if (id === 'shotgun' || id === 1 || id === 'w_shotgun') return 1;
    if (id === 'pistol' || id === 2 || id === 'w_pistol') return 2;
    return -1;
  }

  _buildIntent() {
    const G = this.G, it = this.intent, p = G.player, W = G.weapons;
    if (W && this.weaponDesired !== null && this._weaponCd <= 0) {
      const idx = this._weaponIndex(this.weaponDesired);
      if (idx >= 0 && W.current !== idx && W.slots && W.slots[idx] && W.slots[idx].owned) {
        it.slot = idx;
        this._weaponCd = 0.28;
      }
    }
    if (p && this.lightDesired !== null && this._lightCd <= 0 && !!p.light !== this.lightDesired) {
      it.flashlight = true;
      it.light = true;
      this._lightCd = 0.25;
    }
  }

  // -----------------------------------------------------------------------
  // interactions and tasks
  // -----------------------------------------------------------------------
  _targetPos(target, out) {
    if (!target) return out.set(0, 0, 0);
    if (target.pos && typeof target.pos === 'object') {
      if (Array.isArray(target.pos)) out.fromArray(target.pos);
      else out.copy(target.pos);
      return out;
    }
    if (Array.isArray(target)) return out.set(finite(target[0], 0), finite(target[1], 0), finite(target[2], 0));
    return out.set(finite(target.x, 0), finite(target.y, 0), finite(target.z, 0));
  }

  *use(target, opts) {
    opts = opts || {};
    if (!target) return;
    const G = this.G, p = G.player;
    const pos = this._targetPos(target, _point);
    const r = finite(target.r, 1.6);
    const approach = opts.approach !== false;
    if (approach && p) {
      const stop = clamp(r * 0.62, 0.35, 1.25);
      yield* this.moveTo(pos.x, pos.z, { stop, run: !!opts.run, timeout: finite(opts.approachTimeout, 12), fight: !!opts.fight });
    }
    const hold = finite(opts.hold, finite(target.hold, 0.25));
    const timeout = finite(opts.timeout, hold + 3);
    let t = 0;
    let started = false;
    this._setStatus('interacting');
    while (t < timeout) {
      this._targetPos(target, pos);
      this.lookAt(pos.x, pos.y + (opts.lookY !== undefined ? opts.lookY : 0.35), pos.z);
      this.intent.interact = true;
      if (!started) { this.intent.interactPressed = true; started = true; }
      if (target.taken || target.enabled === false || target.state === 'saved' || target.state === 'carried') break;
      if (hold <= 0 && t >= this.dt * 1.5) break;
      if (t >= hold && hold > 0 && opts.release !== false && target.kind !== 'generator') break;
      t += this.dt;
      yield;
    }
    this.intent.interact = false;
    this._stopMove();
  }

  *drop(seconds = 1.5) {
    const p = this.G.player;
    if (!p || !p.carrying) return;
    this._setStatus('putting down');
    let t = 0;
    while (t < seconds && p.carrying) {
      this.intent.interact = true;
      this.lookAt(p.pos.x, p.pos.y + 0.6, p.pos.z + Math.cos(p.yaw));
      t += this.dt;
      yield;
    }
    this.intent.interact = false;
  }

  *carry(civ, x, z, opts) {
    opts = opts || {};
    if (!civ) return;
    const p = this.G.player;
    this._setStatus('rescuing ' + (civ.name || 'civilian'));
    yield* this.moveTo(civ.pos.x, civ.pos.z, { stop: 0.85, timeout: finite(opts.approachTimeout, 25), fight: true });
    if (civ.state !== 'carried') yield* this.use(civ, { hold: 0.55, timeout: 2.5, approach: false });
    yield* this.waitUntil(() => p.carrying === civ, 1.8);
    if (p.carrying !== civ) return;
    this.setWeapon('pistol');
    yield* this.moveTo(x, z, { stop: finite(opts.stop, 1.3), run: false, timeout: finite(opts.timeout, 35), fight: true });
    yield* this.waitUntil(() => civ.state === 'saved' || p.carrying !== civ, 2.5);
    if (p.carrying === civ) yield* this.drop(1.5);
    this._setStatus('civilian delivered');
  }

  *shootAt(pointFn, seconds, weapon) {
    if (weapon) this.setWeapon(weapon);
    const end = this.time + Math.max(0, finite(seconds, 1));
    this._setStatus('firing at point');
    while (this.time < end) {
      const pt = this._resolvePoint(pointFn);
      this.lookAt(pt.x, pt.y, pt.z);
      this.intent.aim = true;
      this._shootPointStep(pt, this.dt);
      yield;
    }
  }

  *throwGrenade(point, opts) {
    opts = opts || {};
    const G = this.G, p = G.player;
    if (!G.inventory || G.inventory.grenades <= 0 || p.mode === 'dead') return;
    this._setStatus('throwing grenade');
    const pt = this._resolvePoint(point);
    this._computeGrenadeAim(pt);
    this.aimOverride = this._override;
    this.intent.aim = true;
    yield* this.waitUntil(() => this._aimError < 0.028, 0.85);
    this.intent.grenade = true;
    this.intent.aim = true;
    let cook = 0;
    while (cook < 0.76) {
      this.intent.aim = true;
      cook += this.dt;
      yield;
    }
    this.aimOverride = null;
    this._grenadeCd = 2.5;
    yield* this.wait(1.9);
  }

  _resolvePoint(fn) {
    const out = this._point;
    if (!fn) return out.set(0, 0, 0);
    if (typeof fn !== 'function') return this._targetPos(fn, out);
    const r = fn();
    if (!r) return out;
    if (r.pos) return this._targetPos(r, out);
    if (Array.isArray(r)) return out.set(r[0], r[1], r[2]);
    return out.set(finite(r.x, out.x), finite(r.y, out.y), finite(r.z, out.z));
  }

  _computeGrenadeAim(pt) {
    const p = this.G.player;
    p.eye(_eye);
    const dx = pt.x - _eye.x, dz = pt.z - _eye.z;
    const dist = Math.max(0.2, Math.hypot(dx, dz));
    const yaw = Math.atan2(dx, dz);
    const speed = 15.8; // weapons.js: 13 + 0.7 cook * 4
    let lo = -0.35, hi = 1.28;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) * 0.5;
      const cp = Math.cos(mid);
      const t = dist / Math.max(0.5, speed * cp);
      const y = _eye.y + (speed * Math.sin(mid) + 2.2) * t - 4.905 * t * t;
      if (y < pt.y) lo = mid; else hi = mid;
    }
    this._override.yaw = yaw;
    this._override.pitch = clamp((lo + hi) * 0.5, -1.2, 1.25);
  }

  *fight(opts) {
    opts = opts || {};
    const duration = finite(opts.duration, 1);
    const end = this.time + duration;
    this._setStatus(opts.boss ? 'boss fight' : 'combat');
    while (this.time < end) {
      this._combatStep(this.dt, opts);
      if (opts.stopWhen) {
        let stop = false;
        try { stop = !!opts.stopWhen(); } catch (e) { stop = false; }
        if (stop) break;
      }
      yield;
    }
    this._stopMove();
  }

  combat(opts) { return this.fight(opts); }

  // -----------------------------------------------------------------------
  // combat
  // -----------------------------------------------------------------------
  _nearestZombie(maxDist = 60) {
    const G = this.G, p = G.player;
    if (!G.zombies || !G.zombies.list) return null;
    let best = null, bestScore = Infinity;
    const list = G.zombies.list;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead') continue;
      const d = horiz(p.pos.x, p.pos.z, z.pos.x, z.pos.z);
      if (d > maxDist) continue;
      if ((z.state === 'dormant' || z.alert < 0.2) && d > 4.5) continue;
      let score = d;
      if (z.type === 'runner') score -= 3.0;
      else if (z.type === 'spitter') score -= 1.2;
      else if (z.type === 'brute') score += 2.0;
      if (z.state === 'attack' || z.state === 'charge') score -= 4.0;
      if (z.state === 'pounce') score -= 2.0;
      if (score < bestScore) { bestScore = score; best = z; }
    }
    return best;
  }

  _threatNear(radius) {
    const G = this.G, p = G.player;
    if (!G.zombies || !G.zombies.list) return null;
    let best = null, bd = radius * radius;
    for (let i = 0; i < G.zombies.list.length; i++) {
      const z = G.zombies.list[i];
      if (!z || z.dead || z.hp <= 0) continue;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = z; }
    }
    return best;
  }

  _barrelOpportunity() {
    const G = this.G, p = G.player, props = G.props;
    this._barrelTarget = null;
    if (!props || !props.ents || !G.zombies || !G.zombies.list) return null;
    for (let i = 0; i < props.ents.length; i++) {
      const b = props.ents[i];
      if (!b || b.kind !== 'barrel' || b.dead || b.exploded) continue;
      const pd = horiz(p.pos.x, p.pos.z, b.x, b.z);
      if (pd <= 7 || pd > 32) continue;
      let n = 0;
      for (let k = 0; k < G.zombies.list.length; k++) {
        const z = G.zombies.list[k];
        if (!z || z.dead || z.hp <= 0) continue;
        if (horiz(b.x, b.z, z.pos.x, z.pos.z) < 4) n++;
      }
      if (n < 2) continue;
      if (!this._losTo(b.x, b.y + 0.5, b.z)) continue;
      this._barrelTarget = { x: b.x, y: b.y + 0.5, z: b.z, barrel: b, kind: 'barrel' };
      return this._barrelTarget;
    }
    return null;
  }

  _bossTarget() {
    const b = this.G.boss;
    if (!b || !b.active || b.state === 'hidden' || b.state === 'death') return null;
    return b;
  }

  _aimPointFor(target, dist, out) {
    const G = this.G;
    if (!target) return out.set(0, 0, 0);
    if (target.kind === 'barrel') return out.set(target.x, target.y, target.z);
    if (target === G.boss) {
      const b = target;
      if (b.heartExposed && b.rig && typeof b.rig.socket === 'function') {
        b.rig.socket('heart', out);
      } else if (b.rig && typeof b.rig.bonePos === 'function') {
        b.rig.bonePos(dist < 18 ? 'head' : 'chest', out);
        out.y += dist < 18 ? 0.15 : 0.5;
      } else out.copy(b.pos).setY(b.pos.y + 2.5);
      out.addScaledVector(b.vel, clamp(dist / 240, 0, 0.12));
      return out;
    }
    const z = target;
    const head = dist < 14;
    if (z.rig && typeof z.rig.bonePos === 'function') {
      z.rig.bonePos(head ? 'head' : 'chest', out);
      if (!head) out.y += 0.12;
    } else out.set(z.pos.x, z.pos.y + (head ? 1.55 : 1.05), z.pos.z);
    const lead = clamp(dist / (z.type === 'runner' ? 150 : 230), 0.025, 0.22);
    out.addScaledVector(z.vel, lead);
    // Deterministic human error, in metres at the target distance.
    if (head) {
      _right.set(Math.cos(this.aimYaw), 0, -Math.sin(this.aimYaw));
      out.addScaledVector(_right, this._errorYaw * dist);
      out.y += this._errorPitch * dist;
    }
    return out;
  }

  _losTo(x, y, z) {
    const G = this.G;
    if (!G.physics || !G.physics.clear) return true;
    this._cameraPosition(_cam);
    try { return !!G.physics.clear(_cam.x, _cam.y, _cam.z, x, y, z); }
    catch (e) { return true; }
  }

  _civilianBlock(x, y, z) {
    const G = this.G, civs = G.civilians;
    if (!civs || !civs.list) return false;
    this._cameraPosition(_cam);
    _dir.set(x - _cam.x, y - _cam.y, z - _cam.z);
    const len2 = _dir.lengthSq();
    if (len2 < 1e-6) return false;
    for (let i = 0; i < civs.list.length; i++) {
      const c = civs.list[i];
      if (!c || c.state === 'saved' || c.state === 'dead' || c.state === 'carried') continue;
      _v1.set(c.pos.x - _cam.x, c.pos.y + 0.9 - _cam.y, c.pos.z - _cam.z);
      const t = _v1.dot(_dir) / len2;
      if (t <= 0.08 || t >= 0.96) continue;
      _v2.copy(_cam).addScaledVector(_dir, t);
      _v3.set(c.pos.x, c.pos.y + 0.9, c.pos.z);
      if (_v2.distanceToSquared(_v3) < 0.32 * 0.32) return true;
    }
    return false;
  }

  _canFire() {
    const G = this.G, p = G.player, W = G.weapons;
    if (!p || p.mode === 'dead' || p.mode === 'climb' || p.healing || p.grabbedBy) return false;
    if (!W || W.reloading || W.switchT > 0 || W.grenadeCook >= 0) return false;
    if (this._aimError > 0.048) return false;
    return true;
  }

  _combatStep(dt, opts) {
    opts = opts || {};
    const G = this.G, p = G.player;
    if (!p || p.mode === 'dead') { this._stopMove(); return; }
    const boss = opts.boss ? this._bossTarget() : null;
    let target = this._barrelOpportunity();
    if (!target && boss) target = boss;
    if (!target && !opts.boss) target = this._nearestZombie(finite(opts.range, 42));
    this._threat = target;

    if (!target) {
      this._burstLeft = 0;
      if (opts.keepGoal) return;
      this.lookAhead();
      if (!opts.leash) this._stopMove();
      else this._moveTowardLeash(opts.leash, 0.35);
      this._maybeHeal();
      return;
    }

    const isBarrel = target.kind === 'barrel';
    const tp = isBarrel ? _v1.set(target.x, target.y, target.z) : target.pos;
    const dist = isBarrel ? horiz(p.pos.x, p.pos.z, target.x, target.z) : horiz(p.pos.x, p.pos.z, tp.x, tp.z);
    const aim = this._aimPointFor(target, dist, this._aimPt);
    this.lookAt(aim.x, aim.y, aim.z);
    this.intent.aim = true;

    if (isBarrel) {
      this._stopMove();
      this._shootPointStep(aim, dt, true);
      return;
    }

    const carrying = !!p.carrying;
    let weapon = 'rifle';
    if (carrying) weapon = 'pistol';
    else if (dist < 6.2 && this._weaponOwned(1)) weapon = 'shotgun';
    else if (dist > 24 && this._weaponOwned(0)) weapon = 'rifle';
    if (boss) weapon = this._weaponOwned(0) ? 'rifle' : (this._weaponOwned(2) ? 'pistol' : 'shotgun');
    this.setWeapon(weapon);

    const W = G.weapons;
    if (W && W.reloading) { this._stopMove(); this._maybeHeal(); return; }
    if (W && W.slots) {
      const s = W.slots[this._weaponIndex(weapon)];
      if (s && s.mag <= 0) this.intent.reload = true;
    }

    let dx = 0, dz = 0, amount = 0.45, run = false;
    const desired = boss ? 12.5 : (weapon === 'shotgun' ? 4.3 : 6.5);
    if (dist > desired + 1.4) {
      dx = tp.x - p.pos.x; dz = tp.z - p.pos.z;
      amount = 0.9; run = dist > 10 || (boss && dist > 16);
    } else if (dist < desired - 1.8) {
      dx = p.pos.x - tp.x; dz = p.pos.z - tp.z;
      amount = 0.75; run = dist < 2.2;
    } else {
      dx = -(tp.z - p.pos.z) * this._strafeSign;
      dz = (tp.x - p.pos.x) * this._strafeSign;
      amount = boss ? 0.65 : 0.42;
    }
    if (opts.leash) {
      const l = opts.leash;
      const ld = horiz(p.pos.x, p.pos.z, l.x, l.z);
      const lr = finite(l.r, 8);
      if (ld > lr) {
        dx = l.x - p.pos.x; dz = l.z - p.pos.z;
        amount = 1; run = ld > lr + 5;
      }
    }
    this._dodge(target, dist);
    if (this._dodgeAmount > 0) {
      dx = this._dodgeDir.x; dz = this._dodgeDir.z;
      amount = this._dodgeAmount; run = this._dodgeRun;
    }
    if (opts.noMove) this._stopMove();
    else this._setMoveWorld(dx, dz, amount, run);

    if (dist < 1.45 && this._meleeCd <= 0 && !boss) {
      this.intent.melee = true;
      this._meleeCd = 0.85;
      this._shotClock = Math.max(this._shotClock, 0.25);
    }
    this._maybeReload();
    this._maybeHeal();
    if (this._canFire() && this._losTo(aim.x, aim.y, aim.z) && !this._civilianBlock(aim.x, aim.y, aim.z)) {
      this._fireWeapon(dt, dist, target);
    }
  }

  _weaponOwned(i) {
    const W = this.G.weapons;
    return !!(W && W.slots && W.slots[i] && W.slots[i].owned);
  }

  _moveTowardLeash(leash, amount) {
    const p = this.G.player;
    if (!leash || !p) return;
    const dx = leash.x - p.pos.x, dz = leash.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > finite(leash.r, 6) * 0.7) this._setMoveWorld(dx, dz, amount, false);
    else this._stopMove();
  }

  _dodge(target, dist) {
    const G = this.G, p = G.player;
    // Acid projectiles: step across their velocity, never through them.
    if (G.zombies && G.zombies.acid) {
      for (let i = 0; i < G.zombies.acid.length; i++) {
        const a = G.zombies.acid[i];
        if (!a || !a.pos) continue;
        const d = a.pos.distanceTo(_v1.set(p.pos.x, p.pos.y + 0.8, p.pos.z));
        if (d < 2.4) {
          const l = Math.hypot(a.vel.x, a.vel.z) || 1;
          this._dodgeDir.set(-a.vel.z / l, 0, a.vel.x / l).multiplyScalar(this._strafeSign);
          this._dodgeAmount = 1;
          this._dodgeRun = true;
          if (d < 1.2 && p.grounded) this.intent.jumpPressed = true;
          return;
        }
      }
    }
    // Brute and boss charges are dodged sideways.
    if (target && target !== G.boss && target.state === 'charge' && dist < 13) {
      const c = target.chargeDir;
      this._dodgeDir.set(-c.z * this._strafeSign, 0, c.x * this._strafeSign);
      this._dodgeAmount = 1; this._dodgeRun = true;
      return;
    }
    const b = G.boss;
    if (b && b.active && (b.action === 'charge' || b.action === 'dive') && dist < 20) {
      const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
      this._dodgeDir.set(-fz * this._strafeSign, 0, fx * this._strafeSign);
      this._dodgeAmount = 1; this._dodgeRun = true;
      return;
    }
    // Jump a real boss shockwave when its leading edge is 1.5 m away.
    if (b && b.active && b.shockwaves) {
      for (let i = 0; i < b.shockwaves.length; i++) {
        const s = b.shockwaves[i];
        const d = horiz(p.pos.x, p.pos.z, s.x, s.z);
        const gap = d - s.r;
        if (gap > -0.2 && gap < 1.5 && p.grounded) {
          this.intent.jumpPressed = true;
          this._dodgeDir.set(p.pos.x - s.x, 0, p.pos.z - s.z);
          if (this._dodgeDir.lengthSq() < 1e-5) this._dodgeDir.set(1, 0, 0);
          this._dodgeDir.normalize();
          this._dodgeAmount = 0.8; this._dodgeRun = true;
          return;
        }
      }
    }
  }

  _maybeReload() {
    const G = this.G, W = G.weapons;
    if (!W || W.reloading || this._reloadCd > 0 || !W.slots) return;
    const s = W.slots[W.current];
    if (!s || !s.owned) return;
    if (s.mag <= 0) {
      this.intent.reload = true;
      this._reloadCd = 0.8;
      return;
    }
    if (s.mag < s.magSize * 0.25 && !this._threatNear(7)) {
      this.intent.reload = true;
      this._reloadCd = 1.0;
    }
  }

  _maybeHeal() {
    const G = this.G, p = G.player;
    if (!p || p.healing || this._healCd > 0 || p.hp >= 45 || p.hp <= 0) return;
    if (this._threatNear(10)) return;
    const inv = G.inventory;
    if (!inv || inv.medkits <= 0) return;
    this.intent.heal = true;
    this._healCd = 3.0;
  }

  _fireWeapon(dt, dist, target) {
    const G = this.G, W = G.weapons, it = this.intent;
    if (!W || this._shotClock > 0 || this._burstPause > 0) return;
    const idx = W.current;
    const s = W.slots[idx];
    if (!s || s.mag <= 0) { it.reload = true; return; }
    const id = s.id || (idx === 1 ? 'shotgun' : idx === 2 ? 'pistol' : 'rifle');
    if (id === 'shotgun') {
      it.fire = true; it.firePressed = true;
      this._shotClock = 0.72;
      this._burstPause = 0.20;
      this._burstLeft = 0;
    } else if (id === 'pistol') {
      if (this._burstLeft <= 0) this._burstLeft = 3;
      it.fire = true; it.firePressed = true;
      this._burstLeft--;
      this._shotClock = 0.18;
      if (this._burstLeft <= 0) this._burstPause = 0.22;
    } else {
      if (this._burstLeft <= 0) this._burstLeft = 3 + (G.rng.next() * 4 | 0);
      it.fire = true;
      if (this._burstLeft === (3 + 3)) it.firePressed = true;
      // The first shot of every burst is explicitly edged; weapons.js also
      // derives its own edge, so semi-auto weapons remain correct.
      if (this._burstLeft === 3 + 3 || this._burstLeft === 3 + 0) it.firePressed = true;
      this._burstLeft--;
      this._shotClock = 0.098;
      if (this._burstLeft <= 0) this._burstPause = 0.30 + G.rng.range(0, 0.18);
    }
    if (target === G.boss && dist > 20) this._shotClock += 0.025;
  }

  _shootPointStep(pt, dt, barrel) {
    const G = this.G, it = this.intent, W = G.weapons;
    if (!W || W.reloading || W.switchT > 0 || this._shotClock > 0) return;
    if (!this._canFire() || !this._losTo(pt.x, pt.y, pt.z) || this._civilianBlock(pt.x, pt.y, pt.z)) return;
    const s = W.slots[W.current];
    if (!s || s.mag <= 0) { it.reload = true; this._shotClock = 0.3; return; }
    it.fire = true; it.firePressed = true; it.aim = true;
    this._shotClock = barrel ? 0.34 : 0.22;
  }

  // -----------------------------------------------------------------------
  // full-mission autopilot, used by end-to-end tests
  // -----------------------------------------------------------------------
  *autoplay() {
    const G = this.G;
    this._setStatus('autoplay');
    let guard = 0;
    while (G.state === 'play' && guard++ < 60000) {
      const m = G.mission;
      if (!m) { yield* this.idle(1); continue; }
      const stage = m.stage;
      if (stage === 0) yield* this._autoStage0();
      else if (stage === 1) yield* this._autoStage1();
      else if (stage === 2) yield* this._autoStage2();
      else if (stage === 3) yield* this._autoStage3();
      else if (stage === 4) yield* this._autoStage4();
      else if (stage === 5) yield* this._autoStage5();
      else if (stage === 6) yield* this._autoStage6();
      else if (stage === 7) yield* this.idle(0.5);
      else {
        const o = m.objective;
        if (o) yield* this.moveTo(o.x, o.z, { run: true, fight: true, stop: 1.2, timeout: 20 });
        else yield* this.fight({ duration: 0.5 });
      }
      yield;
    }
    this._setStatus(G.state === 'won' ? 'mission complete' : 'autoplay stopped');
  }

  *_autoStage0() {
    const m = this.G.mission;
    yield* this.moveTo(-8.5, 36, { run: true, fight: true, stop: 1.0, timeout: 50 });
    if (m.stage === 0) yield* this.moveTo(-14, 37.5, { fight: true, stop: 1.0, timeout: 18 });
    yield* this.collectNearby('ammo_rifle', 10);
  }

  *_autoStage1() {
    const maya = this._findCiv('Maya Torres');
    if (!maya || maya.state === 'dead') { yield* this.idle(0.5); return; }
    if (maya.state === 'waiting') {
      yield* this.moveTo(maya.pos.x, maya.pos.z, { fight: true, stop: 0.8, timeout: 25 });
      yield* this.use(maya, { hold: 0.55, timeout: 3, approach: false });
    } else yield* this.idle(0.4);
  }

  *_autoStage2() {
    const maya = this._findCiv('Maya Torres');
    if (!maya) { yield* this.idle(0.5); return; }
    if (maya.state === 'waiting') {
      yield* this.use(maya, { hold: 0.55, timeout: 3 });
    } else if (maya.state === 'carried') {
      yield* this.carry(maya, -16, -40, { timeout: 45 });
    } else yield* this.idle(0.5);
  }

  *_autoStage3() {
    const G = this.G, m = G.mission;
    const civs = G.civilians.list;
    for (let i = 0; i < civs.length; i++) {
      const c = civs[i];
      if (!c || c.state === 'dead' || c.state === 'saved') continue;
      if (m.stage !== 3) break;
      if (c.state === 'waiting') {
        yield* this.moveTo(8.5, -10, { run: true, fight: true, stop: 1.2, timeout: 55 });
        yield* this.moveTo(c.pos.x, c.pos.z, { fight: true, stop: 0.85, timeout: 30 });
        yield* this.use(c, { hold: 0.55, timeout: 3, approach: false });
      }
      if (c.state === 'carried') yield* this.carry(c, -16, -40, { timeout: 50 });
      else yield* this.idle(0.4);
    }
    if (m.stage === 3) yield* this.fight({ duration: 0.5, leash: { x: -16, z: -40, r: 5 } });
  }

  *_autoStage4() {
    const G = this.G, m = G.mission;
    if (!m.generatorOn) {
      const target = this._generatorTarget();
      if (target) yield* this.use(target, { hold: 3.1, timeout: 9, fight: true });
      else yield* this.moveTo(-9, -19.5, { fight: true, stop: 1.4, timeout: 30 });
    } else {
      yield* this.fight({ duration: 0.55, leash: { x: -9, z: -19.5, r: 7 } });
      yield* this.collectNearby('medkit', 7);
    }
  }

  *_autoStage5() {
    const G = this.G, b = G.boss;
    if (!b || !b.active) {
      const o = G.mission.objective;
      if (o) yield* this.moveTo(o.x, o.z, { run: true, fight: true, stop: 2, timeout: 30 });
      else yield* this.idle(0.5);
      return;
    }
    yield* this.fight({ duration: 0.85, boss: true, leash: { x: b.pos.x, z: b.pos.z, r: 20 } });
    if (b.active && b.grounded && b.state === 'combat' && G.inventory.grenades > 0 && this._autoGrenadeCd <= 0) {
      yield* this.throwGrenade(() => b.pos);
      this._autoGrenadeCd = 6.5;
    }
    yield* this.collectNearby('medkit', 5);
  }

  *_autoStage6() {
    const G = this.G;
    if (G.heli && G.heli.state !== 'ground') {
      yield* this.fight({ duration: 0.5, leash: { x: 0, z: -60, r: 7 } });
      return;
    }
    const target = this._heliTarget();
    if (target) yield* this.use(target, { hold: 1.6, timeout: 6 });
    else yield* this.moveTo(0, -60, { fight: true, stop: 1.5, timeout: 25 });
  }

  _findCiv(name) {
    const list = this.G.civilians && this.G.civilians.list;
    if (!list) return null;
    for (let i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
    return null;
  }

  _generatorTarget() {
    const G = this.G, m = G.mission;
    if (m && m.interactables) {
      for (let i = 0; i < m.interactables.length; i++) {
        const it = m.interactables[i];
        if (it && /generator/i.test(it.label || '')) return it;
      }
    }
    const ents = G.props && G.props.ents;
    if (ents) for (let i = 0; i < ents.length; i++) if (ents[i] && ents[i].kind === 'generator') return ents[i];
    return null;
  }

  _heliTarget() {
    const G = this.G, m = G.mission;
    if (m && m.interactables) {
      for (let i = 0; i < m.interactables.length; i++) {
        const it = m.interactables[i];
        if (it && /helicopter|heli/i.test(it.label || '')) return it;
      }
    }
    return null;
  }

  *collectNearby(type, maxDist = 12) {
    const G = this.G, list = G.pickups && G.pickups.list;
    if (!list) return;
    const p = G.player;
    let best = null, bd = maxDist * maxDist;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || e.taken || (type && e.type !== type)) continue;
      const d = horiz(p.pos.x, p.pos.z, e.x, e.z);
      if (d * d < bd) { bd = d * d; best = e; }
    }
    if (best) yield* this.use(best, { hold: 0.3, timeout: 2.5, fight: true });
  }

  startAutoplay() {
    this.script(this.autoplay);
    return this;
  }

  dispose() {
    this.gen = null;
    this._fightOpts = null;
    this._stopMove();
  }
}

export default Bot;
