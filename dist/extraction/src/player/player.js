import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, smoothstep, angDiff, angDamp, easeInOut, TAU } from '../core/math.js';
import { Rig } from '../actors/rig.js';
import { SoldierAnim } from './soldierAnim.js';
import { Ragdoll } from '../physics/ragdoll.js';
import { AimAssist } from './aimAssist.js';

const D2R = Math.PI / 180;
const EMPTY_INTENT = Object.freeze({});
const BUTTONS = ['jump', 'interact', 'melee', 'heal', 'grenade', 'flashlight', 'reload', 'aim', 'sprint', 'crouch', 'fire', 'switch'];
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _axisX = new THREE.Vector3(1, 0, 0);
const _torchDir = new THREE.Vector3();
const _torchPos = new THREE.Vector3();
const _torchHit = new THREE.Vector3();

function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
function wrapAngle(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
function down(intent, name) {
  if (!intent) return false;
  if (intent[name] !== undefined) return !!intent[name];
  const alt = name + 'Down';
  if (intent[alt] !== undefined) return !!intent[alt];
  return false;
}
function pressed(intent, name, previous) {
  if (!intent) return false;
  const explicit = name + 'Pressed';
  if (intent[explicit] !== undefined) return !!intent[explicit];
  return down(intent, name) && !previous[name];
}
// One-shot toggle: fires on an explicit edge (crouchTogglePressed /
// crouchToggle level) or on the alternate one-frame edge flag the input layer
// already publishes (`crouchPressed`, `light`).  Those alt fields are edges in
// their own right, so they are consumed directly and never re-tested as level
// fields -- otherwise a held key would re-fire every frame.
function toggleEdge(intent, name, altName, previous) {
  if (!intent) return false;
  return pressed(intent, name, previous) || !!(altName && intent[altName]);
}

export class Player {
  constructor(G) {
    this.G = G;
    this.pos = new THREE.Vector3(1.5, 0, 76);
    this.vel = new THREE.Vector3();
    this.yaw = Math.PI;
    this.aimYaw = Math.PI;
    this.aimPitch = 0;
    this.maxHp = 100;
    this.hp = 100;
    this.stamina = 100;
    this.mode = 'ground';
    this.crouch = false;
    this.sprinting = false;
    this.aiming = false;
    this.firing = false;
    this.carrying = null;
    this.light = false;
    this.invulnerable = false;
    this.dead = false;
    this.grounded = true;
    this.radius = 0.32;
    this.standHeight = 1.8;
    this.crouchHeight = 1.2;
    this.height = 1.8;
    this.speed = 0;
    this.frameDistance = 0;
    this.inputX = 0;
    this.inputZ = 0;
    this.inputAmount = 0;
    this.inputForward = 0;
    this.gait = 'stand';
    this.torsoTwist = 0;
    this.turnRate = 0;
    this.accelForward = 0;
    this.turnInPlace = false;
    this.combatTimer = 0;
    this.staminaDelay = 0;
    this.sprintLock = 0;
    this.regenDelay = 0;
    this.hurt = 0;
    this.flinch = 0;
    this.staggerT = 0;
    this.staggerCd = 0;
    this.landCrouch = 0;
    this.landingPulse = 0;
    this.lookVelYaw = 0;
    this.lookVelPitch = 0;
    this.meleeActive = false;
    this.meleeT = 0;
    this.meleeHitDone = false;
    this.healing = false;
    this.healT = 0;
    this.grenadeActive = false;
    this.grenadeT = 0;
    this.grabbedBy = null;
    this.struggle = 0;
    this.grabT = 0;
    this.grabPresses = 0;
    this.grabPressT = 0;
    this.grabInvuln = 0;
    this.hitInvuln = 0;
    this._grabOwner = null;
    this.carryT = 0;
    this.carryAttached = false;
    this.putdown = null;
    this.climb = null;
    this.ladder = null;
    this.ragdoll = null;
    this.time = 0;
    this.dt = 0;
    this.targetVel = new THREE.Vector3();
    this.inputDir = new THREE.Vector3(0, 0, 1);
    this.moveDirWorld = new THREE.Vector3(0, 0, -1);
    this.nudge = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._flashPos = new THREE.Vector3();
    this._flashTarget = new THREE.Vector3();
    this._prevButtons = Object.create(null);
    this._dropTarget = { kind: 'drop', label: 'Put down', hold: 1.2, enabled: true };
    this._carryQuat = new THREE.Quaternion().setFromAxisAngle(_axisX, Math.PI * 0.5);
    /* Damped spotlight intensity, so the torch never pops when the aim swings
       from a wall 1 m away to open street. */
    this._torchIntensity = 0;

    this.pos.y = G.physics && typeof G.physics.ground === 'function' ? G.physics.ground(this.pos.x, this.pos.z) : 0;
    this.rig = new Rig(G, 'soldier', { lodBias: 1 });
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.set(0, this.yaw, 0);
    G.scene.add(this.rig.root);
    this.assist = new AimAssist(G);
    this.assistTarget = null;
    this.onEnemy = false;
    this.anim = new SoldierAnim(G, this, this.rig);
    this.rig.solve();
    this.anim.update(0);
    this.interact = { label: '', hold: 0, progress: 0, target: null, kind: null, available: false };
  }

  update(dt, intent) {
    dt = clamp(num(dt, 0), 0, 1 / 30);
    this.dt = dt;
    intent = intent || EMPTY_INTENT;
    try {
      this._update(dt, intent);
    } finally {
      for (let i = 0; i < BUTTONS.length; i++) {
        const b = BUTTONS[i];
        this._prevButtons[b] = down(intent, b);
      }
    }
  }

  _update(dt, intent) {
    this.time += dt;
    this.frameDistance = 0;
    this.turnInPlace = false;
    this._tickTimers(dt);
    if (this.dead) {
      // A dead player has no aim to assist and must not leave a stale target
      // behind for the HUD or the weapons system.
      this.assistTarget = null;
      this.onEnemy = false;
      if (this.ragdoll) this.ragdoll.update(dt);
      this._updateFlashlight();
      return;
    }
    if (this.mode === 'climb') {
      this._updateClimb(dt, intent);
      this._syncRig();
      this.anim.update(dt);
      this._afterAnim(dt, intent);
      return;
    }
    this._readAim(dt, intent);
    this._updateMovement(dt, intent);
    if (this.dead) return;
    this._updateActions(dt, intent);
    if (this.dead) return;
    this._syncRig();
    this.anim.update(dt);
    this._afterAnim(dt, intent);
  }

  _tickTimers(dt) {
    this.combatTimer = Math.max(0, this.combatTimer - dt);
    this.sprintLock = Math.max(0, this.sprintLock - dt);
    this.staminaDelay = Math.max(0, this.staminaDelay - dt);
    this.regenDelay = Math.max(0, this.regenDelay - dt);
    this.hurt = Math.max(0, this.hurt - dt * 1.7);
    this.flinch = damp(this.flinch, 0, 9, dt);
    this.staggerT = Math.max(0, this.staggerT - dt);
    this.staggerCd = Math.max(0, this.staggerCd - dt);
    this.grabInvuln = Math.max(0, this.grabInvuln - dt);
    this.hitInvuln = Math.max(0, this.hitInvuln - dt);
    this.landCrouch = damp(this.landCrouch, 0, 5, dt);
    this.nudge.multiplyScalar(Math.exp(-8 * dt));
    if (this.grounded && this.mode === 'ground' && this.hp > 0 && this.hp < 40 && this.regenDelay <= 0) {
      this.hp = Math.min(40, this.hp + 3.0 * dt);
    }
    if (this.grabbedBy && (this.grabbedBy.dead || this.grabbedBy.hp <= 0 || this.grabbedBy.state === 'dead')) {
      this.grabbedBy = null;
      this._grabOwner = null;
      this.struggle = 0;
      this.grabT = 0;
      this.grabPresses = 0;
      this.grabPressT = 0;
      this.grabInvuln = 1.0;
    }
  }

  _cameraYaw() {
    return this.aimYaw;
  }

  // Aiming is only ever cancelled by the things that physically take the
  // weapon out of the player's hands: climbing, being dead, being grabbed or
  // the brief hit-stagger.  Healing, melee, low health and nearby props must
  // NOT drop the sights -- that is what stopped the autopilot firing.
  _canAim() {
    if (this.mode === 'climb' || this.dead) return false;
    // While grabbed the player may still fire the pistol.
    if (this.grabbedBy) return this._currentWeaponId() === 'pistol';
    return this.staggerT <= 0;
  }

  _readAim(dt, intent) {
    const oldYaw = this.aimYaw;
    const look = intent.look;
    const lx = num(intent.lookX, look ? num(look.x, 0) : 0);
    const ly = num(intent.lookY, look ? num(look.y, 0) : 0);
    if (intent.aimYaw !== undefined && typeof intent.aimYaw === 'number') {
      this.aimYaw = intent.aimYaw;
    } else if (lx !== 0 || ly !== 0) {
      const scale = num(intent.lookScale, 1);
      // Aim assist drags the stick: while it is pulling the aim toward a
      // target the player's own look input is scaled down so the two do not
      // fight.  `friction` is 1 when no assist is active.
      const fr = intent.assist > 0 ? (num(this.assist.friction, 1) || 1) : 1;
      this.aimYaw += lx * scale * fr;
      this.aimPitch -= ly * scale * fr;
    }
    if (intent.aimPitch !== undefined && typeof intent.aimPitch === 'number') this.aimPitch = intent.aimPitch;
    this.aimYaw = wrapAngle(this.aimYaw);
    this.aimPitch = clamp(num(this.aimPitch, 0), -1.35, 1.35);
    const dy = angDiff(oldYaw, this.aimYaw);
    this.lookVelYaw = damp(this.lookVelYaw, dt > 0 ? dy / dt : 0, 12, dt);
    this.lookVelPitch = damp(this.lookVelPitch, dt > 0 ? -ly / dt : 0, 12, dt);
    const W = this.G.weapons;
    const canAim = this._canAim();
    this.aiming = (down(intent, 'aim') || !!intent.aim) && canAim;
    this.firing = (down(intent, 'fire') || !!intent.fire || !!intent.firePressed) && canAim && !(W && W.reloading);
    if (this.carrying && this._currentWeaponId() !== 'pistol') this.firing = false;
    if (this.firing) this.combatTimer = Math.max(this.combatTimer, 1.5);
    const Z = this.G.zombies;
    if (Z && Z.list) {
      for (let i = 0; i < Z.list.length; i++) {
        const z = Z.list[i];
        if (!z || z.dead || z.hp <= 0) continue;
        if (z.state === 'chase' || z.state === 'attack') {
          const dx = z.pos.x - this.pos.x, dz = z.pos.z - this.pos.z;
          if (dx * dx + dz * dz < 400) { this.combatTimer = Math.max(this.combatTimer, 0.3); break; }
        }
      }
    }
    // Aim assist runs last: it needs the final aim angles, the settled
    // aiming/firing flags and the live enemy list, and it may steer the aim
    // before the weapons system traces its rays this frame.
    if (this.assist) {
      try {
        this.assist.update(dt, this, intent, lx, ly);
      } catch (e) { /* assist must never break the player */ }
    }
    this.aimYaw = wrapAngle(this.aimYaw);
    this.aimPitch = clamp(num(this.aimPitch, 0), -1.35, 1.35);
  }

  _readMoveInput(intent) {
    // Two spellings reach us: the camera-relative moveX/moveZ (or
    // strafe/forward) pair used by the bot and the older mx/my pair written
    // by Input.  Prefer the explicit pair when it is present so a caller can
    // override, otherwise fall back through strafe/forward to mx/my.
    let mx, mz;
    if (intent.moveX !== undefined || intent.moveZ !== undefined) {
      mx = num(intent.moveX, 0);
      mz = num(intent.moveZ, 0);
    } else if (intent.strafe !== undefined || intent.forward !== undefined) {
      mx = num(intent.strafe, 0);
      mz = num(intent.forward, 0);
    } else {
      mx = num(intent.mx, 0);
      mz = num(intent.my, 0);
    }
    const m = intent.move;
    if (m) {
      if (Array.isArray(m)) { mx = num(m[0], 0); mz = num(m[1], 0); }
      else { mx = num(m.x, mx); mz = num(m.z, mz); }
    }
    let world = !!intent.moveWorld;
    if (world) {
      this.inputDir.set(mx, 0, mz);
      const l = this.inputDir.length();
      if (l > 1) this.inputDir.multiplyScalar(1 / l);
      if (l > 1e-6) this.moveYaw = Math.atan2(this.inputDir.x, this.inputDir.z);
    } else {
      // Camera-relative basis.  +mz is forward along the view direction
      // (sin(yaw), 0, cos(yaw)); +mx is to the RIGHT of the view, which is
      // (-cos(yaw), 0, sin(yaw)).  At yaw = PI the view is -z and right is
      // +x, so strafe right must increase world x.
      const cy = this._cameraYaw();
      const fx = Math.sin(cy), fz = Math.cos(cy);
      const rx = -Math.cos(cy), rz = Math.sin(cy);
      this.inputDir.set(rx * mx + fx * mz, 0, rz * mx + fz * mz);
      const l = this.inputDir.length();
      if (l > 1) this.inputDir.multiplyScalar(1 / l);
      if (l > 1e-6) this.moveYaw = Math.atan2(this.inputDir.x, this.inputDir.z);
    }
    const amount = Math.min(1, Math.hypot(mx, mz));
    this.inputX = mx;
    this.inputZ = mz;
    this.inputForward = mz;
    this.inputAmount = amount;
    if (amount > 1e-5 && !world) {
      const cy = this._cameraYaw();
      const fx = Math.sin(cy), fz = Math.cos(cy), rx = -Math.cos(cy), rz = Math.sin(cy);
      this.inputDir.set(rx * mx + fx * mz, 0, rz * mx + fz * mz).normalize();
      this.moveYaw = Math.atan2(this.inputDir.x, this.inputDir.z);
    }
  }

  _currentWeaponId() {
    const W = this.G.weapons;
    if (!W) return 'rifle';
    let id = '';
    const c = W.current;
    if (typeof c === 'string') id = c;
    else if (c && typeof c === 'object' && c.id) id = c.id;
    else if (typeof c === 'number') {
      const w = W.slots && W.slots[c];
      if (w && w.id) id = w.id;
      else id = c === 1 ? 'shotgun' : (c === 2 ? 'pistol' : 'rifle');
    }
    if (id.slice(0, 2) === 'w_') id = id.slice(2);
    return id || 'rifle';
  }

  _updateMovement(dt, intent) {
    this._readMoveInput(intent);
    const W = this.G.weapons;
    const reloading = !!(W && W.reloading);
    if (pressed(intent, 'reload', this._prevButtons)) {
      this.sprintLock = 0.4;
      this.sprinting = false;
    }
    if (reloading) this.sprintLock = Math.max(this.sprintLock, 0.15);

    const wasCrouch = this.crouch;
    // Crouch is a toggle.  Accept either the level field (crouchToggle /
    // crouch) or the one-shot edge flags (crouchTogglePressed /
    // crouchPressed) -- but only ever flip once per frame.
    if (toggleEdge(intent, 'crouchToggle', 'crouchPressed', this._prevButtons)) this.crouch = !this.crouch;
    else if (intent.crouch !== undefined) this.crouch = down(intent, 'crouch');
    if (wasCrouch && !this.crouch && this.G.physics && typeof this.G.physics.overlapCapsule === 'function') {
      // Only the band of space that standing up would newly occupy needs to be
      // free.  Testing from the feet always hits the ground slab under us and
      // would lock the crouch on forever.
      if (this.G.physics.overlapCapsule(this.pos.x, this.pos.y + this.crouchHeight, this.pos.z, this.radius * 0.8, this.standHeight - this.crouchHeight)) this.crouch = true;
    }
    // The lift begins from a kneel.  The flag is derived from carryT so the
    // soldier rises by itself while the civilian is being blended onto his
    // shoulder, without fighting the crouch input after the lift.
    if (this.carrying && !this.carryAttached && this.carryT < 0.58) this.crouch = true;
    this.height = this.crouch ? this.crouchHeight : this.standHeight;

    const canSprint = !this.crouch && !this.carrying && !this.aiming && !this.firing && !reloading &&
      !this.healing && !this.meleeActive && !this.grabbedBy && this.grounded && this.sprintLock <= 0 &&
      this.stamina > 0.5 && !down(intent, 'walk') && intent.run !== false &&
      (down(intent, 'sprint') || !!intent.sprint) && this.inputAmount > 0.2 && this.inputForward > 0.25 &&
      Math.abs(this.inputX) < Math.max(0.8, this.inputForward * 1.5);
    this.sprinting = !!canSprint;
    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - 14 * dt);
      this.staminaDelay = 0.8;
      if (this.stamina <= 0) { this.sprinting = false; this.sprintLock = 0.25; }
    } else if (this.staminaDelay <= 0) {
      this.stamina = Math.min(100, this.stamina + 18 * dt);
    }

    let speed = down(intent, 'walk') || intent.run === false ? 2.1 : 3.6;
    if (this.sprinting) speed = 5.9;
    if (this.aiming) speed = 1.7;
    if (this.carrying) speed = 2.3;
    if (this.crouch) speed = 1.5;
    if (this.healing) speed *= 0.45;
    if (this.meleeActive) speed *= 0.65;
    if (this.grabbedBy) speed *= 0.2;
    if (this.carrying && !this.carryAttached) speed *= 0.55;
    if (this.putdown) speed *= 0.5;
    this.targetVel.copy(this.inputDir).multiplyScalar(speed * this.inputAmount);
    const lambda = this.grounded ? 16 : 3;
    this.vel.x = damp(this.vel.x, this.targetVel.x, lambda, dt);
    this.vel.z = damp(this.vel.z, this.targetVel.z, lambda, dt);

    const upper = this.aiming || this.firing || this.combatTimer > 0;
    const oldYaw = this.yaw;
    const moving = this.inputAmount > 0.08;
    if (upper) {
      let desired = this.aimYaw;
      if (moving) {
        const diff = angDiff(this.moveYaw, this.aimYaw);
        desired = Math.abs(diff) <= 80 * D2R ? this.moveYaw : this.aimYaw;
      }
      this.yaw = angDamp(this.yaw, desired, moving ? 12 : 10, dt);
    } else if (moving) {
      this.yaw = angDamp(this.yaw, this.moveYaw, 9, dt);
    }
    this.yaw = wrapAngle(this.yaw);
    this.turnRate = damp(this.turnRate, dt > 0 ? angDiff(oldYaw, this.yaw) / dt : 0, 10, dt);
    this.torsoTwist = upper ? clamp(angDiff(this.yaw, this.aimYaw), -80 * D2R, 80 * D2R) : 0;
    this.turnInPlace = upper && !moving && Math.abs(angDiff(this.yaw, this.aimYaw)) > 50 * D2R;
    this._forward.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.accelForward = damp(this.accelForward, this.targetVel.dot(this._forward) - this.speed, 8, dt);

    const jumpPressed = pressed(intent, 'jump', this._prevButtons) || !!intent.jumpPressed;
    if (jumpPressed && this.grounded && this.G.physics && typeof this.G.physics.ledge === 'function') {
      const facing = upper ? this.aimYaw : this.yaw;
      const ledge = this.G.physics.ledge(this.pos.x, this.pos.y, this.pos.z, facing, 1.0, 2.3);
      if (ledge && isFinite(ledge.y) && ledge.y - this.pos.y > 0.12) {
        this._startClimb(ledge, facing);
      }
    }
    if (this.mode !== 'climb') {
      if (jumpPressed && this.grounded) {
        this.vel.y = 4.4;
        this.grounded = false;
        if (this.G.audio) this.G.audio.play('jump', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.35 });
      }
      if (this.grounded) { if (this.vel.y < 0) this.vel.y = 0; }
      else this.vel.y -= 16 * dt;
      const wasGrounded = this.grounded;
      const impactVel = this.vel.y;
      const ox = this.pos.x, oz = this.pos.z;
      if (this.G.physics && typeof this.G.physics.moveCapsule === 'function') {
        const res = this.G.physics.moveCapsule(this.pos, this.vel, this.radius, this.height, dt, 0.4);
        this.grounded = !!res.grounded;
      } else {
        this.pos.addScaledVector(this.vel, dt);
        this.grounded = true;
        this.vel.y = 0;
      }
      this.mode = this.grounded ? 'ground' : 'air';
      if (this.grounded && !wasGrounded) {
        const impact = Math.max(0, -impactVel);
        this.landingPulse++;
        this.landCrouch = clamp((impact - 2) / 8, 0, 1);
        if (this.G.audio) this.G.audio.play('land', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: clamp(impact / 12, 0.15, 0.8) });
        if (this.G.camCtl && typeof this.G.camCtl.addTrauma === 'function') this.G.camCtl.addTrauma(clamp(impact / 30, 0, 0.35));
        if (impact > 7.5) this.damage((impact - 7.5) * 14, this.pos.x, this.pos.z, 'fall');
      }
      this.frameDistance = Math.hypot(this.pos.x - ox, this.pos.z - oz);
      if (this.dead) return;
    } else {
      this.frameDistance = 0;
    }
    this.speed = dt > 0 ? this.frameDistance / dt : 0;
    if (this.inputAmount > 0.01) this.moveDirWorld.copy(this.inputDir);
    else this.moveDirWorld.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.gait = this.mode === 'air' ? 'air' : (this.crouch ? 'crouch' : (this.sprinting ? 'sprint' : (this.speed > 2.45 ? 'run' : (this.speed > 0.08 ? 'walk' : 'stand'))));
  }

  _startClimb(ledge, facing) {
    const h = ledge.y - this.pos.y;
    const type = h < 1.15 ? 'vault' : 'mantle';
    this.climb = {
      type, t: 0, dur: type === 'vault' ? 0.55 : 1.15,
      start: this.pos.clone(), target: new THREE.Vector3(ledge.x, ledge.y, ledge.z),
      ledge, yaw: facing
    };
    this.mode = 'climb';
    this.grounded = false;
    this.vel.set(0, 0, 0);
    this.yaw = facing;
    this.torsoTwist = 0;
    this.sprinting = false;
    if (this.G.audio) this.G.audio.play('climb', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.45 });
    this.G.events.emit('noise', { x: this.pos.x, z: this.pos.z, r: 2.5 });
  }

  _updateClimb(dt, intent) {
    this._readMoveInput(intent);
    const ox = this.pos.x, oz = this.pos.z;
    if (this.ladder) {
      this._updateLadder(dt, intent);
    } else if (this.climb) {
      const c = this.climb;
      c.t += dt;
      const k = clamp(c.t / c.dur, 0, 1);
      const e = easeInOut(k);
      if (c.type === 'vault') {
        this.pos.x = lerp(c.start.x, c.target.x, e);
        this.pos.z = lerp(c.start.z, c.target.z, e);
        const lift = Math.max(0.18, Math.min(0.65, c.target.y - c.start.y + 0.25));
        this.pos.y = lerp(c.start.y, c.target.y, e) + Math.sin(Math.PI * k) * lift;
      } else {
        this.pos.x = lerp(c.start.x, c.target.x, e);
        this.pos.z = lerp(c.start.z, c.target.z, e);
        this.pos.y = lerp(c.start.y, c.target.y, smoothstep(0.18, 1, k)) + Math.sin(Math.PI * k) * 0.06;
      }
      if (k >= 1) {
        this.pos.copy(c.target);
        this.climb = null;
        this.mode = 'ground';
        this.grounded = true;
        this.vel.set(0, 0, 0);
        this.landingPulse++;
        this.landCrouch = 0.3;
        if (this.G.audio) this.G.audio.play('land', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.35 });
      }
    } else {
      this.mode = 'ground';
      this.grounded = true;
    }
    this.frameDistance = Math.hypot(this.pos.x - ox, this.pos.z - oz);
    this.speed = dt > 0 ? this.frameDistance / dt : 0;
    this.moveDirWorld.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.gait = 'climb';
  }

  startLadder(x, z, yaw, y0, y1) {
    let lo = num(y0, this.pos.y - 2), hi = num(y1, this.pos.y + 2);
    if (lo > hi) { const t = lo; lo = hi; hi = t; }
    this.ladder = { x, z, yaw, y0: lo, y1: hi, t: 0, move: 0 };
    this.climb = null;
    this.mode = 'climb';
    this.grounded = false;
    this.vel.set(0, 0, 0);
    this.pos.x = x;
    this.pos.z = z;
    this.pos.y = clamp(this.pos.y, lo, hi);
    this.yaw = yaw;
    this.aimYaw = yaw;
    this.torsoTwist = 0;
    this.sprinting = false;
    if (this.G.audio) this.G.audio.play('climb', { x, y: this.pos.y, z, vol: 0.4 });
  }

  _updateLadder(dt, intent) {
    const l = this.ladder;
    if (!l) return;
    l.t += dt;
    const up = clamp(this.inputZ, -1, 1);
    l.move = up;
    this.yaw = l.yaw;
    this.pos.x = l.x;
    this.pos.z = l.z;
    if (pressed(intent, 'jump', this._prevButtons) || !!intent.jumpPressed) {
      this.ladder = null;
      this.mode = 'air';
      this.grounded = false;
      this.vel.set(Math.sin(l.yaw) * 1.1, 2.1, Math.cos(l.yaw) * 1.1);
      return;
    }
    if ((up > 0.2 && this.pos.y >= l.y1 - 0.001) || (up > 0.2 && (pressed(intent, 'interact', this._prevButtons) || !!intent.interactPressed) && this.pos.y >= l.y1 - 0.08)) {
      this.pos.y = l.y1;
      this.pos.x += Math.sin(l.yaw) * 0.48;
      this.pos.z += Math.cos(l.yaw) * 0.48;
      this.ladder = null;
      this.mode = 'ground';
      this.grounded = true;
      this.vel.set(0, 0, 0);
      return;
    }
    if (up < -0.2 && this.pos.y <= l.y0 + 0.001) {
      this.pos.y = l.y0;
      this.pos.x -= Math.sin(l.yaw) * 0.4;
      this.pos.z -= Math.cos(l.yaw) * 0.4;
      this.ladder = null;
      this.mode = 'ground';
      this.grounded = true;
      this.vel.set(0, 0, 0);
      return;
    }
    this.pos.y = clamp(this.pos.y + up * 1.55 * dt, l.y0, l.y1);
    this.speed = Math.abs(up) * 1.55;
  }

  _syncRig() {
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.set(0, this.yaw, 0);
    this.rig.root.updateMatrixWorld(true);
  }

  _afterAnim(dt, intent) {
    if (this.anim.footContactL) this._footstep(false);
    if (this.anim.footContactR) this._footstep(true);
    this._updateInteraction(dt, intent);
    this._updateFlashlight();
    let dist = 10;
    if (this.G.camera && this.G.camera.position) dist = this.G.camera.position.distanceTo(this.pos);
    this.rig.setLod(dist);
    const c = this.G.camCtl;
    const near = c && c.near === true ? 1 : num(c && c.near, 0);
    /* Demo and cine shots never hide the body; normal play only hides it when
       the camera is genuinely inside the soldier (0.55 m). */
    const cine = !!(this.G.demo && this.G.demo.active) || (c && c.mode === 'cine');
    this.anim.keepVisible = cine;
    this.anim.setBodyHidden(!cine && near > 0.55);
  }

  _updateActions(dt, intent) {
    // Flashlight toggles on either the level field (flashlight) or the
    // one-shot edge flag (light).  Both are published by different input
    // layers; only flip once per press.
    if (toggleEdge(intent, 'flashlight', 'light', this._prevButtons)) this.light = !this.light;
    if (!this.grabbedBy) {
      if (pressed(intent, 'melee', this._prevButtons)) this._startMelee();
      if (pressed(intent, 'heal', this._prevButtons)) this._startHeal();
      // Grenade: the weapons system cooks on the level field, but the
      // keyboard/touch layer publishes a one-shot `grenade` edge.  Forward
      // the edge so a tap always throws even if the level was never seen.
      if (pressed(intent, 'grenade', this._prevButtons)) this._startGrenade();
      else if (intent.grenade && this.G.weapons && typeof this.G.weapons.grenadeEdge === 'function') {
        this.G.weapons.grenadeEdge();
      }
    }
    if (this.grabbedBy) {
      if (this._grabOwner !== this.grabbedBy) {
        this._grabOwner = this.grabbedBy;
        this.grabT = 0;
        this.grabPresses = 0;
        this.grabPressT = 0;
      }
      this.grabT += dt;
      this.grabPressT = Math.max(0, this.grabPressT - dt);
      if (this.grabPressT <= 0) this.grabPresses = 0;
      // Melee breaks the grab at once; three quick interact/jump presses too.
      const meleeEdge = pressed(intent, 'melee', this._prevButtons);
      const interactEdge = pressed(intent, 'interact', this._prevButtons) || !!intent.interactPressed;
      const jumpEdge = pressed(intent, 'jump', this._prevButtons) || !!intent.jumpPressed;
      if (meleeEdge) {
        this._endGrab(false);
      } else if (interactEdge || jumpEdge) {
        this.grabPresses++;
        this.grabPressT = 0.9;
        if (this.grabPresses >= 3) this._endGrab(false);
      }
      // A grab lasts at most 1.3 s and then deals 8 damage.
      if (this.grabbedBy && this.grabT >= 1.3) this._endGrab(true);
      this.struggle = Math.max(0, this.struggle - dt * 0.055);
      if (pressed(intent, 'interact', this._prevButtons) || !!intent.interactPressed ||
          pressed(intent, 'melee', this._prevButtons)) {
        this.struggle = clamp(this.struggle + 0.25, 0, 1);
        this.combatTimer = 1.5;
      }
      if (this.struggle >= 1) {
        const g = this.grabbedBy;
        this.grabbedBy = null;
        this.struggle = 0;
        if (g) {
          if (typeof g.releaseGrab === 'function') g.releaseGrab();
          else { g.grabbing = null; if (g.state === 'attack') g.state = 'chase'; }
        }
        this.G.events.emit('noise', { x: this.pos.x, z: this.pos.z, r: 6 });
      }
    }
    this._updateMelee(dt);
    this._updateHeal(dt);
    this._updateGrenade(dt);
    this._updateCarry(dt);
  }

  _endGrab(damage) {
    const g = this.grabbedBy;
    this.grabbedBy = null;
    this._grabOwner = null;
    this.struggle = 0;
    this.grabT = 0;
    this.grabPresses = 0;
    this.grabPressT = 0;
    if (g) {
      if (typeof g.releaseGrab === 'function') g.releaseGrab();
      else { g.grabbing = null; g.state = 'stagger'; g.staggerT = 1.2; }
    }
    if (damage) this.damage(8, g ? g.pos.x : this.pos.x, g ? g.pos.z : this.pos.z, 'grab');
    this.grabInvuln = 1.0;
    this.G.events.emit('noise', { x: this.pos.x, z: this.pos.z, r: 6 });
  }

  _startMelee() {
    if (this.meleeActive || this.stamina < 12 || this.healing) return;
    this.stamina = Math.max(0, this.stamina - 12);
    this.meleeActive = true;
    this.meleeT = 0;
    this.meleeHitDone = false;
    this.combatTimer = 1.5;
    if (this.G.audio) this.G.audio.play('cloth', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.3 });
    this.G.events.emit('noise', { x: this.pos.x, z: this.pos.z, r: 3 });
  }

  _updateMelee(dt) {
    if (!this.meleeActive) return;
    this.meleeT += dt;
    if (!this.meleeHitDone && this.meleeT >= 0.18) {
      this.meleeHitDone = true;
      this._performMelee();
    }
    if (this.meleeT >= 0.55) { this.meleeActive = false; this.meleeT = 0; }
  }

  _performMelee() {
    const Z = this.G.zombies;
    if (!Z || !Z.list) return;
    const yaw = this.aiming || this.firing ? this.aimYaw : this.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const cy = this.pos.y + (this.crouch ? 0.85 : 1.25);
    let best = null, bestD = Infinity;
    for (let i = 0; i < Z.list.length; i++) {
      const z = Z.list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead') continue;
      const dx = z.pos.x - this.pos.x, dz = z.pos.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 1.85 || d >= bestD) continue;
      const dot = d > 1e-5 ? (dx * fx + dz * fz) / d : 1;
      if (dot < 0.2) continue;
      const ty = z.pos.y + 1.0;
      if (this.G.physics && typeof this.G.physics.clear === 'function' && !this.G.physics.clear(this.pos.x, cy, this.pos.z, z.pos.x, ty, z.pos.z)) continue;
      best = z; bestD = d;
    }
    if (best) {
      const dir = _v1.set(best.pos.x - this.pos.x, 0, best.pos.z - this.pos.z);
      if (dir.lengthSq() < 1e-8) dir.set(fx, 0, fz); else dir.normalize();
      const part = this.aimPitch > 0.22 && best.type !== 'brute' ? 'head' : 'torso';
      best.hit(55, part, dir, best.pos.x, best.pos.y + 1.0, best.pos.z);
      if (best.hp > 0 && best.state !== 'dead') { best.state = 'stagger'; best.stagger = Math.max(best.stagger || 0, 0.45); }
      this.combatTimer = 2;
    }
  }

  medkitCount() { return this._medkitCount(); }
  _medkitCount() {
    const inv = this.G.inventory;
    if (!inv) return 0;
    const m = inv.medkits;
    if (typeof m === 'number') return m;
    if (m && typeof m.count === 'number') return m.count;
    if (Array.isArray(m)) return m.length;
    return 0;
  }
  _consumeMedkit() {
    const inv = this.G.inventory;
    if (!inv) return;
    if (typeof inv.medkits === 'number') inv.medkits = Math.max(0, inv.medkits - 1);
    else if (inv.medkits && typeof inv.medkits.count === 'number') inv.medkits.count = Math.max(0, inv.medkits.count - 1);
    else if (Array.isArray(inv.medkits)) inv.medkits.pop();
  }
  _startHeal() {
    if (this.healing || this._medkitCount() <= 0 || this.hp >= this.maxHp || this.carrying || this.grabbedBy) return;
    this.healing = true;
    this.healT = 0;
    this.sprinting = false;
    if (this.G.audio) this.G.audio.play('heal', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.35 });
  }
  _updateHeal(dt) {
    if (!this.healing) return;
    this.healT += dt;
    if (this.healT >= 2.2) {
      this.healing = false;
      this.healT = 0;
      this._consumeMedkit();
      this.hp = Math.min(this.maxHp, this.hp + 60);
      if (this.G.audio) this.G.audio.play('heal', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.6 });
      this.G.events.emit('message', { text: 'Patched up', sub: '+60 health', time: 2 });
    }
  }

  heal(n) {
    if (this.dead || !(n > 0)) return false;
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + n);
    return this.hp > before;
  }
  _startGrenade() {
    if (this.grenadeActive || this.healing || this.grabbedBy) return;
    this.grenadeActive = true;
    this.grenadeT = 0;
    this.combatTimer = 2;
    const W = this.G.weapons;
    if (W && typeof W.grenade === 'function') W.grenade();
    this.G.events.emit('noise', { x: this.pos.x, z: this.pos.z, r: 4 });
  }
  _updateGrenade(dt) {
    if (!this.grenadeActive) return;
    this.grenadeT += dt;
    if (this.grenadeT >= 0.85) { this.grenadeActive = false; this.grenadeT = 0; }
  }

  _startCarry(c) {
    if (!c || this.carrying || c.state === 'saved') return;
    this.carrying = c;
    this.carryT = 0;
    this.carryAttached = false;
    this.putdown = null;
    this.crouch = true;
    this.height = this.crouchHeight;
    c.state = 'carried';
    const W = this.G.weapons;
    if (W && typeof W.switchTo === 'function') W.switchTo(2);
    this.G.events.emit('civPickup', { c });
    if (this.G.audio) this.G.audio.play('cloth', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.45 });
  }
  _startPutdown() {
    if (!this.carrying || this.putdown) return;
    this.putdown = { t: 0, dur: 1.2, c: this.carrying };
  }
  _updateCarry(dt) {
    if (this.carrying && !this.carryAttached) {
      this.carryT += dt;
      if (this.carryT >= 1.4) {
        this.carryT = 1.4;
        this.carryAttached = true;
        if (this.G.audio) this.G.audio.play('cloth', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.3 });
      }
    }
    if (this.putdown) {
      this.putdown.t += dt;
      if (this.putdown.t >= this.putdown.dur) {
        const c = this.putdown.c;
        if (c) {
          c.state = 'dropped';
          const sx = Math.cos(this.yaw) * 0.65, sz = -Math.sin(this.yaw) * 0.65;
          if (c.pos) c.pos.set(this.pos.x + sx, this.G.physics ? this.G.physics.ground(this.pos.x + sx, this.pos.z + sz) : 0, this.pos.z + sz);
          c.yaw = this.yaw;
          this.G.events.emit('civDrop', { c });
        }
        this.putdown = null;
        this.carrying = null;
        this.carryAttached = false;
        this.carryT = 0;
        if (this.G.audio) this.G.audio.play('cloth', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.4 });
      }
    }
  }

  carryFrame(outPos, outQuat, civRig) {
    outPos = outPos || new THREE.Vector3();
    const rig = this.rig;
    rig.bonePos('clavL', outPos);
    rig.bonePos('upperArmL', _v1);
    outPos.lerp(_v1, 0.65);
    outPos.y += 0.16 * rig.scale;

    // poseCarried() already lays the civilian down in model space.  The carry
    // frame is therefore yaw only; an additional X rotation stood her up.
    rig.root.getWorldQuaternion(_q1);
    if (outQuat) outQuat.copy(_q1);

    // The civilian root is not her hips.  Subtract the rotated bind-hips
    // offset so her hips, rather than her root, land on the shoulder top.
    const cr = civRig || null;
    let hips = null;
    if (cr) {
      if (cr.bindPos && cr.bindPos[0]) hips = cr.bindPos[0];
      else if (cr.hipsPos) hips = cr.hipsPos;
    }
    if (hips) {
      const s = (typeof cr.scale === 'number' && cr.scale > 0) ? cr.scale : 1;
      _v2.copy(hips).multiplyScalar(s).applyQuaternion(_q1);
      outPos.sub(_v2);
    } else {
      outPos.y -= 0.9 * rig.scale;
    }
    return outPos;
  }

  _targetPos(o, out) {
    if (o.pos) {
      if (Array.isArray(o.pos)) out.fromArray(o.pos);
      else if (typeof o.pos.x === 'number') out.copy(o.pos);
      else out.set(num(o.x, 0), num(o.y, 0), num(o.z, 0));
    } else out.set(num(o.x, 0), num(o.y, 0), num(o.z, 0));
    return out;
  }
  _targetHold(o, kind) {
    if (kind === 'civ') return num(o.hold, 0.4);
    if (kind === 'pickup') return num(o.hold, 0.25);
    return num(o.hold, 0.25);
  }
  _interactScore(o, kind, eye, forward) {
    if (!o || o.enabled === false || o.taken) return Infinity;
    this._targetPos(o, _v3);
    if (kind === 'civ') _v3.y += 0.9;
    else if (kind === 'pickup') _v3.y += 0.25;
    const dx = _v3.x - eye.x, dy = _v3.y - eye.y, dz = _v3.z - eye.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // o.reach (a number) replaces both the 2.6 m hard cap and o.r: big props
    // such as the helicopter door need a reach their own collider would
    // otherwise make unreachable.
    const reach = o.reach !== undefined && typeof o.reach === 'number' && isFinite(o.reach)
      ? Math.max(0, o.reach)
      : Math.min(2.6, num(o.r, kind === 'civ' ? 2.3 : 2.1));
    if (d > reach) return Infinity;
    const hd = Math.hypot(dx, dz);
    const dot = hd > 1e-5 ? (dx * forward.x + dz * forward.z) / hd : 1;
    if (d > 1.05 && dot < 0.05) return Infinity;
    if (d > 1.1 && o.noLos !== true && this.G.physics && typeof this.G.physics.clear === 'function') {
      // Stop the visibility ray 0.45 m short of the target point for props and
      // pickups: their own collider otherwise blocks the ray and the object can
      // never be seen from the very spot it is meant to be used at.
      let ex = _v3.x, ey = _v3.y, ez = _v3.z;
      if (kind === 'prop' || kind === 'pickup') {
        const sx = _v3.x - eye.x, sy = _v3.y - eye.y, sz = _v3.z - eye.z;
        const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
        if (sl > 0.45) {
          const k = (sl - 0.45) / sl;
          ex = eye.x + sx * k; ey = eye.y + sy * k; ez = eye.z + sz * k;
        }
      }
      if (!this.G.physics.clear(eye.x, eye.y, eye.z, ex, ey, ez)) return Infinity;
    }
    return d - num(o.priority, 0);
  }
  _findInteractTarget() {
    const eye = this.eye(_v1);
    const forward = _v2.set(Math.sin(this.aimYaw), 0, Math.cos(this.aimYaw));
    let best = null, bestKind = null, bestScore = Infinity;
    const P = this.G.props;
    if (P && P.interactables) {
      const list = P.interactables;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        const s = this._interactScore(o, 'prop', eye, forward);
        if (s < bestScore) { best = o; bestKind = 'prop'; bestScore = s; }
      }
    }
    const C = this.G.civilians;
    if (C && C.list) {
      for (let i = 0; i < C.list.length; i++) {
        const o = C.list[i];
        if (o.state !== 'waiting') continue;
        const s = this._interactScore(o, 'civ', eye, forward);
        if (s < bestScore) { best = o; bestKind = 'civ'; bestScore = s; }
      }
    }
    const list = Array.isArray(this.G.pickups) ? this.G.pickups : (this.G.pickups && this.G.pickups.list) || [];
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      const s = this._interactScore(o, 'pickup', eye, forward);
      if (s < bestScore) { best = o; bestKind = 'pickup'; bestScore = s; }
    }
    if (best) best._interactKind = bestKind;
    return best ? { object: best, kind: bestKind } : null;
  }
  _updateInteraction(dt, intent) {
    const I = this.interact;
    if (this.mode === 'climb') {
      I.label = ''; I.hold = 0; I.progress = 0; I.target = null; I.kind = null; I.available = false;
      return;
    }
    if (this.grabbedBy) {
      I.label = 'Struggle'; I.hold = 1; I.progress = this.struggle; I.target = null; I.kind = 'struggle'; I.available = true;
      return;
    }
    if (this.putdown) {
      I.label = 'Putting down'; I.hold = 1.2; I.progress = clamp(this.putdown.t / 1.2, 0, 1); I.target = null; I.kind = 'putdown'; I.available = true;
      return;
    }
    if (this.carrying && !this.carryAttached) {
      I.label = 'Lifting'; I.hold = 1.4; I.progress = clamp(this.carryT / 1.4, 0, 1); I.target = null; I.kind = 'carry'; I.available = true;
      return;
    }
    let found = null;
    if (this.carrying) found = { object: this._dropTarget, kind: 'drop' };
    else found = this._findInteractTarget();
    if (!found) {
      I.label = ''; I.hold = 0; I.progress = 0; I.target = null; I.kind = null; I.available = false;
      return;
    }
    const o = found.object, kind = found.kind;
    if (I.target !== o || I.kind !== kind) { I.progress = 0; I.target = o; I.kind = kind; }
    const hold = kind === 'drop' ? 1.2 : this._targetHold(o, kind);
    I.hold = hold;
    I.available = true;
    I.label = typeof o.label === 'string' ? o.label : (kind === 'civ' ? 'Carry ' + (o.name || 'civilian') : (kind === 'drop' ? 'Put down' : (kind === 'pickup' ? 'Pick up' : 'Interact')));
    if (hold > 0) {
      if (down(intent, 'interact') || !!intent.interactPressed) I.progress += dt / hold;
      else I.progress = Math.max(0, I.progress - dt * 2);
      if (I.progress >= 1) {
        I.progress = 0;
        this._completeInteract(o, kind);
      }
    } else if (pressed(intent, 'interact', this._prevButtons) || !!intent.interactPressed) {
      this._completeInteract(o, kind);
    }
    I.progress = clamp(I.progress, 0, 1);
  }
  _completeInteract(o, kind) {
    if (kind === 'civ') this._startCarry(o);
    else if (kind === 'pickup') this._collect(o);
    else if (kind === 'drop') this._startPutdown();
    else if (kind === 'prop') {
      if (typeof o.fn === 'function') o.fn(o, this);
      else if (typeof o.interact === 'function') o.interact(o, this);
    }
  }
  _collect(o) {
    if (!o || o.taken) return;
    if (typeof o.fn === 'function') { o.fn(o, this); return; }
    if (typeof o.take === 'function') { o.take(this); return; }
    const inv = this.G.inventory, n = num(o.n, 1), type = o.type || 'item';
    if (inv && typeof inv.add === 'function') inv.add(type, n);
    o.taken = true;
    o.enabled = false;
    this.G.events.emit('pickup', { type, n, label: o.label || type });
    if (this.G.audio) this.G.audio.play('pickup', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.45 });
  }

  damage(n, fromX, fromZ, kind) {
    if (this.dead || this.invulnerable || !(n > 0)) return;
    // 0.45 s of invulnerability after any hit, 1.0 s after a grab.
    if (this.hitInvuln > 0 || this.grabInvuln > 0) return;
    // The director caps total damage: 22 per 3 s from normal infected,
    // 30 per 4 s from the boss.  Extra hits simply miss.
    if (this.G.director && typeof this.G.director.allowDamage === 'function') {
      if (!this.G.director.allowDamage(n, kind)) return;
    }
    this.hitInvuln = 0.45;
    this.hp = Math.max(0, this.hp - n);
    this.regenDelay = 6;
    if (this.staggerCd <= 0) { this.staggerT = 0.25; this.staggerCd = 1.2; }
    this.combatTimer = 2;
    this.hurt = Math.max(this.hurt, clamp(n / 35, 0.15, 1));
    this.flinch = 1;
    this.healing = false;
    this.sprinting = false;
    if (this.G.gfx) this.G.gfx.hurt = Math.max(this.G.gfx.hurt || 0, clamp(n / 40, 0.15, 1));
    let dx = this.pos.x - num(fromX, this.pos.x), dz = this.pos.z - num(fromZ, this.pos.z);
    const l = Math.hypot(dx, dz);
    if (l < 1e-5) { dx = Math.sin(this.yaw); dz = Math.cos(this.yaw); }
    else { dx /= l; dz /= l; }
    this.nudge.x += dx * Math.min(0.3, n * 0.008);
    this.nudge.z += dz * Math.min(0.3, n * 0.008);
    if (this.G.camCtl) {
      if (typeof this.G.camCtl.addTrauma === 'function') this.G.camCtl.addTrauma(clamp(n / 35, 0.08, 0.65));
      if (typeof this.G.camCtl.nudge === 'function') this.G.camCtl.nudge(dx * 0.12, 0.04, dz * 0.12);
    }
    this.G.events.emit('playerHurt', { dmg: n, fromX, fromZ });
    if (this.G.audio) this.G.audio.play('hurt', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.65 });
    if (this.hp <= 0) this._die(n, dx, dz);
  }
  _die(n, dx, dz) {
    if (this.dead) return;
    this.dead = true;
    this.mode = 'dead';
    this.hp = 0;
    this.staggerT = 0;
    this.staggerCd = 0;
    this.grabbedBy = null;
    this._grabOwner = null;
    this.grabT = 0;
    this.grabPresses = 0;
    this.grabPressT = 0;
    this.vel.set(0, 0, 0);
    this.sprinting = false;
    this.aiming = false;
    this.firing = false;
    const impulse = new THREE.Vector3(dx * (2.2 + n * 0.025), 2.4, dz * (2.2 + n * 0.025));
    const at = this.eye(new THREE.Vector3());
    this.ragdoll = new Ragdoll(this.G, this.rig, { impulse, at, power: clamp(n / 30, 0.5, 2) });
    this.G.events.emit('playerDeath', {});
  }

  snapshot() {
    return {
      x: this.pos.x, y: this.pos.y, z: this.pos.z,
      vx: this.vel.x, vy: this.vel.y, vz: this.vel.z,
      yaw: this.yaw, aimYaw: this.aimYaw, aimPitch: this.aimPitch,
      hp: this.hp, stamina: this.stamina, mode: this.mode,
      crouch: this.crouch, light: this.light, dead: this.dead,
      carrying: this.carrying ? this.carrying.name : null,
      grabbedBy: this.grabbedBy ? true : false,
      grabInvuln: this.grabInvuln,
      hitInvuln: this.hitInvuln,
    };
  }

  restore(s) {
    if (!s) return;
    this.pos.set(num(s.x, this.pos.x), num(s.y, this.pos.y), num(s.z, this.pos.z));
    this.vel.set(num(s.vx, 0), num(s.vy, 0), num(s.vz, 0));
    this.yaw = num(s.yaw, this.yaw);
    this.aimYaw = num(s.aimYaw, this.aimYaw);
    this.aimPitch = num(s.aimPitch, 0);
    this.hp = num(s.hp, this.maxHp);
    this.stamina = num(s.stamina, 100);
    this.mode = 'ground';
    this.dead = false;
    this.crouch = !!s.crouch;
    this.height = this.crouch ? this.crouchHeight : this.standHeight;
    this.grounded = true;
    this.carrying = null;
    this.putdown = null;
    this.climb = null;
    this.ladder = null;
    this.grabbedBy = null;
    this._grabOwner = null;
    this.grabT = 0;
    this.grabPresses = 0;
    this.grabPressT = 0;
    this.grabInvuln = 0;
    this.hitInvuln = 0;
    this.healing = false;
    this.meleeActive = false;
    this.grenadeActive = false;
    this.staggerT = 0;
    this.staggerCd = 0;
    this.regenDelay = 0;
    this.hurt = 0;
    this.flinch = 0;
    this.nudge.set(0, 0, 0);
    this.aiming = false;
    this.firing = false;
    this.sprinting = false;
    this.assistTarget = null;
    this.onEnemy = false;
    if (this.assist && typeof this.assist.reset === 'function') this.assist.reset();
    this._torchIntensity = 0;
    if (this.ragdoll) {
      if (typeof this.ragdoll.dispose === 'function') this.ragdoll.dispose();
      this.ragdoll = null;
    }
    for (const k in this._prevButtons) this._prevButtons[k] = false;
    this.interact.label = ''; this.interact.hold = 0; this.interact.progress = 0;
    this.interact.target = null; this.interact.kind = null; this.interact.available = false;
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.set(0, this.yaw, 0);
    this.rig.root.visible = true;
    this.rig.solve();
    this.anim.setBodyHidden(false);
    this.anim.update(0);
    this._syncRig();
  }

  headPos(out) {
    if (this.rig && this.rig.bones && this.rig.bones.head) return this.rig.bonePos('head', out);
    return out.set(this.pos.x, this.pos.y + (this.crouch ? 1.15 : 1.65), this.pos.z);
  }
  eye(out) {
    this.headPos(out);
    out.y += 0.105;
    out.x += Math.sin(this.aimYaw) * 0.055;
    out.z += Math.cos(this.aimYaw) * 0.055;
    return out;
  }
  aimDirection(out) {
    const cp = Math.cos(this.aimPitch);
    return out.set(Math.sin(this.aimYaw) * cp, Math.sin(this.aimPitch), Math.cos(this.aimYaw) * cp).normalize();
  }

  _updateFlashlight() {
    const G = this.G;
    if (!G.gfx) return;
    if (this.anim && typeof this.anim.flashlightWorld === 'function') this.anim.flashlightWorld(this._flashPos);
    else {
      this.rig.bonePos('chest', this._flashPos);
      this._flashPos.y += 0.1;
    }
    this.aimDirection(_v1);
    this._flashTarget.copy(this._flashPos).addScaledVector(_v1, 20);
    const fl = G.gfx.flashlight;
    if (fl && typeof fl === 'object') {
      if (fl.position) fl.position.copy(this._flashPos);
      if (fl.target) {
        if (fl.target.position) fl.target.position.copy(this._flashTarget);
        if (typeof fl.target.updateMatrixWorld === 'function') fl.target.updateMatrixWorld();
      }
      fl.visible = this.light;
      /* The spotlight is created with intensity 0 and nothing else ever sets
         it, so the torch would be a visible cone with no light in it.  The
         strength is derived from the distance to whatever the beam is pointing
         at: a wall 1.3 m away gets a soft bright patch instead of a white
         disc, and a far surface is still lit.  Damped at 10/s so an aim swing
         never pops, and forced to 0 when the light is off. */
      let want = 0;
      if (this.light) {
        _torchDir.copy(this._flashTarget).sub(this._flashPos);
        const len = _torchDir.length();
        if (len > 1e-5) {
          _torchDir.multiplyScalar(1 / len);
          let d = 20;
          const P = G.physics;
          if (P && typeof P.raycast === 'function') {
            _torchPos.copy(this._flashPos).addScaledVector(_torchDir, 0.12);
            const hit = P.raycast(_torchPos.x, _torchPos.y, _torchPos.z, _torchDir.x, _torchDir.y, _torchDir.z, 20);
            if (hit) {
              _torchHit.set(hit.x, hit.y, hit.z);
              d = _torchHit.sub(_torchPos).dot(_torchDir);
              if (!(d > 0)) d = 0;
              else if (d > 20) d = 20;
            }
          }
          /* A living target inside the beam is a closer surface than any wall:
             without this an infected 2 m away in front of a far building is
             lit at the wall's distance and burns out white.  Scalar maths only
             -- the beam test runs every frame and must not allocate. */
          const Z = G.zombies;
          if (Z && Z.list) {
            for (let i = 0; i < Z.list.length; i++) {
              const z = Z.list[i];
              if (!z || z.dead || z.hp <= 0 || z.state === 'dead' || z.state === 'dormant') continue;
              const zx = z.pos.x - this._flashPos.x;
              const zy = z.pos.y + 1.2 - this._flashPos.y;
              const zz = z.pos.z - this._flashPos.z;
              const along = zx * _torchDir.x + zy * _torchDir.y + zz * _torchDir.z;
              if (!(along > 0.3) || along >= d) continue;
              const px = zx - _torchDir.x * along;
              const py = zy - _torchDir.y * along;
              const pz = zz - _torchDir.z * along;
              const r = 0.35 + 0.22 * along;
              if (px * px + py * py + pz * pz < r * r) d = along;
            }
          }
          const B = G.boss;
          if (B && !B.dead && B.hp > 0 && B.pos && (B.active !== false || B.state === 'combat')) {
            const bx = B.pos.x - this._flashPos.x;
            const by = B.pos.y + 3 - this._flashPos.y;
            const bz = B.pos.z - this._flashPos.z;
            const along = bx * _torchDir.x + by * _torchDir.y + bz * _torchDir.z;
            if (along > 0.3 && along < d) {
              const px = bx - _torchDir.x * along;
              const py = by - _torchDir.y * along;
              const pz = bz - _torchDir.z * along;
              const r = 1.5 + 0.22 * along;
              if (px * px + py * py + pz * pz < r * r) d = along;
            }
          }
          want = clamp(7.5 * Math.pow(d, 1.6), 9, 60);
        }
      }
      this._torchIntensity = damp(this._torchIntensity, want, 10, this.dt || 0);
      if (this._torchIntensity < 0.01) this._torchIntensity = 0;
      fl.intensity = this._torchIntensity;
    }
  }

  _footstep(right) {
    if (!this.grounded || this.mode !== 'ground' || this.speed < 0.12) return;
    const x = this.pos.x + (right ? -0.1 : 0.1), z = this.pos.z;
    const y = this.G.physics && typeof this.G.physics.ground === 'function' ? this.G.physics.ground(x, z) : this.pos.y;
    const mat = this._surfaceAt(x, z);
    const stepMat = mat === 'asphalt' || mat === 'wet' ? 'wet' : mat;
    const run = this.sprinting || this.gait === 'run' || this.gait === 'sprint';
    this.G.events.emit('footstep', { who: 'player', x, y, z, mat, run });
    if (this.G.audio) this.G.audio.play('step_' + stepMat, { x, y, z, vol: this.crouch ? 0.25 : (run ? 0.75 : 0.48) });
    const r = this.crouch ? 1.5 : (this.sprinting ? 14 : (run ? 9 : 4));
    this.G.events.emit('noise', { x: this.pos.x, z: this.pos.z, r });
  }
  _surfaceAt(x, z) {
    const L = this.G.level;
    if (L && typeof L.surface === 'function') {
      const m = L.surface(x, z);
      if (m) return m;
    }
    if (this.G.physics && typeof this.G.physics._mat === 'function') {
      const m = this.G.physics._mat(x, z);
      if (m) return m;
    }
    return 'asphalt';
  }
}
