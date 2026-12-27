import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, smoothstep, angDiff, TAU } from '../core/math.js';
import { Rng } from '../core/rng.js';
import { Rig } from './rig.js';
import { ZombieAnim } from './zombieAnim.js';
import { Ragdoll } from '../physics/ragdoll.js';

// ---------------------------------------------------------------------------
// module scratch — never allocate in hot loops
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _sep = new THREE.Vector3();
const _slot = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _impulse = new THREE.Vector3();
const _at = new THREE.Vector3();
const _dir = new THREE.Vector3();

const HASH_CS = 1.5, HASH_INV = 1 / HASH_CS;
const FACE_TARGET = { attack: 1, spit: 1, charge: 1, pounce: 1, chase: 1, investigate: 1 };

function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const mx = ox - cx, my = oy - cy, mz = oz - cz;
  const b = mx * dx + my * dy + mz * dz;
  const c = mx * mx + my * my + mz * mz - r * r;
  if (c > 0 && b > 0) return null;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  let t = -b - sq;
  if (t < 0) t = -b + sq;
  if (t < 0) return null;
  return t;
}

let _sortRef = null;
function _byDist(a, b) {
  const p = _sortRef;
  const da = (a.pos.x - p.x) * (a.pos.x - p.x) + (a.pos.z - p.z) * (a.pos.z - p.z);
  const db = (b.pos.x - p.x) * (b.pos.x - p.x) + (b.pos.z - p.z) * (b.pos.z - p.z);
  return da - db;
}

// ---------------------------------------------------------------------------
// TYPES — the infected roster
// ---------------------------------------------------------------------------
export const TYPES = {
  walker: {
    id: 'walker',
    models: ['walker_m', 'walker_f'],
    // Light tints only: they multiply the whole body, so anything darker than
    // ~0.85 crushes the baked albedo and the infected read as grey statues.
    tints: [0xd8d0c4, 0xdcd8cc, 0xd4d8d2, 0xdcd0d4, 0xd0d4dc],
    hp: 100, speed: [0.8, 1.4], damage: 8, reach: 1.25, stop: 1.05,
    turn: 2.4, scale: 1.0, sight: 22, fov: 110 * Math.PI / 180,
    attackWind: 0.42, attackLunge: 0.22, attackRec: 0.55, attackCd: 1.15, lungeSpeed: 2.2,
    crawlSpeed: 0.55, legBreak: true, mass: 1.0,
  },
  runner: {
    id: 'runner',
    models: ['runner'],
    tints: [0xe4d4c8, 0xdcd0c4, 0xd8ccc0],
    hp: 70, speed: [4.8, 5.6], damage: 10, reach: 1.35, stop: 1.1,
    turn: 7.0, scale: 0.95, sight: 26, fov: 130 * Math.PI / 180,
    attackWind: 0.26, attackLunge: 0.16, attackRec: 0.34, attackCd: 0.8, lungeSpeed: 4.0,
    crawlSpeed: 0.55, legBreak: true, mass: 0.8,
  },
  brute: {
    id: 'brute',
    models: ['brute'],
    tints: [0xd8ccbe, 0xccc4b8],
    hp: 480, speed: [1.9, 1.9], damage: 26, reach: 2.1, stop: 1.9,
    turn: 1.6, scale: 1.35, sight: 24, fov: 120 * Math.PI / 180,
    attackWind: 0.6, attackLunge: 0.25, attackRec: 0.7, attackCd: 2.2, lungeSpeed: 2.0,
    crawlSpeed: 0, legBreak: false, mass: 4.0, staggerThreshold: 160,
  },
  spitter: {
    id: 'spitter',
    models: ['spitter'],
    tints: [0xd4dcc4, 0xc8d4bc],
    hp: 140, speed: [1.1, 1.1], damage: 7, reach: 1.2, stop: 6.0,
    turn: 2.0, scale: 1.0, sight: 24, fov: 120 * Math.PI / 180,
    attackWind: 0.5, attackLunge: 0.1, attackRec: 0.4, attackCd: 3.4, lungeSpeed: 0,
    crawlSpeed: 0, legBreak: false, mass: 1.0,
  },
  stalker: {
    id: 'stalker',
    models: ['stalker'],
    tints: [0xd0d0dc, 0xc8c8d4],
    hp: 160, speed: [6.2, 6.2], damage: 14, reach: 1.6, stop: 1.3,
    turn: 5.0, scale: 0.9, sight: 30, fov: 140 * Math.PI / 180,
    attackWind: 0.3, attackLunge: 0.2, attackRec: 0.4, attackCd: 2.0, lungeSpeed: 3.0,
    crawlSpeed: 0, legBreak: false, mass: 0.9,
  },
};

// ---------------------------------------------------------------------------
// Zombie
// ---------------------------------------------------------------------------
export class Zombie {
  constructor(zombies, type, rig, seed, x, z, opts) {
    opts = opts || {};
    this.zombies = zombies;
    this.G = zombies.G;
    this.type = type;
    this.cfg = TYPES[type];
    this.rig = rig;
    this.seed = seed | 0;
    this.rng = new Rng(seed);
    this.index = 0;

    const phys = this.G.physics;
    this.pos = new THREE.Vector3(x, phys ? phys.ground(x, z) : 0, z);
    this.vel = new THREE.Vector3();
    this.yaw = opts.yaw !== undefined ? opts.yaw : this.rng.range(0, TAU);
    this.hp = this.cfg.hp;
    this.maxHp = this.cfg.hp;
    this.dead = false;

    this.dormantPose = opts.pose || 'stand';
    this.state = opts.state || (opts.pose ? 'dormant' : 'idle');
    this.pose = this.dormantPose;
    this.getup = this.dormantPose === 'lie' ? 0 : 1;
    this.crawl = false;
    this.legHits = 0;
    this.alert = opts.alert ? 1 : 0;
    this.memory = opts.alert ? 8 : 0;
    this.lastSeen = new THREE.Vector3(x, 0, z);
    this.target = null;
    if (opts.alert && this.G.player) {
      // Wave / boss spawns are already hunting: know where the player is.
      this.target = this.G.player;
      this.lastSeen.set(this.G.player.pos.x, 0, this.G.player.pos.z);
    }

    this.desired = new THREE.Vector3();
    this.desiredSpeed = 0;
    this.speedMag = 0;
    this.grounded = true;
    this.wall = false;
    this.radius = 0.32 * this.cfg.scale;
    this.height = 1.75 * this.cfg.scale;
    this.baseSpeed = this.cfg.speed[0] + this.rng.next() * (this.cfg.speed[1] - this.cfg.speed[0]);
    this.chaseSpeed = this.baseSpeed;

    this.attackCd = this.rng.range(0, 0.5);
    this.attackT = -1;
    this.attackKind = 'bite';
    this.attackHit = false;
    this.attackDur = 1;
    this.staggerT = 0;
    this.slowT = 0;
    this.leapCd = this.rng.range(1, 3);
    this.spitCd = this.rng.range(0, 2);
    this.pounceCd = this.rng.range(1, 3);
    this.chargeCd = this.rng.range(2, 5);
    this.chargeT = 0;
    this.chargeDist = 0;
    this.chargeDir = new THREE.Vector3();
    this.pounceT = 0;
    this.pounceDur = 0.72;
    this.pounceStart = new THREE.Vector3();
    this.pounceEnd = new THREE.Vector3();
    this.pounceHeight = 1;
    this.knockT = 0;
    this.knockDur = 1.2;
    this.getupT = 0;
    this.getupDur = 2.2;

    this.perT = this.rng.range(0, 1 / 6);
    this.vocalT = this.rng.range(2, 8);
    this.wanderT = this.rng.range(1, 4);
    this.wanderTarget = new THREE.Vector3(x, 0, z);
    this.investigateT = 0;

    this.lookYaw = 0;
    this.lookPitch = 0;
    this.reach = 0;
    this.crouch = 0;
    this.air = 0;
    this.land = 0;
    this.turnNorm = 0;
    this.faceYaw = this.yaw;
    this.hitQueue = [];
    this.slot = zombies._slotCursor++ % 8;
    this._isAttacker = false;
    this._stuckT = 0;
    this._stuckTotal = 0;
    this._progressT = 0;
    this._lastPos = this.pos.clone();
    this._wantMove = false;
    this._navOut = { x: 0, z: 0 };
    this.t = this.rng.range(0, 10);

    this._st = {
      speed: 0, localDir: null, turn: 0, attackT: -1, attackKind: 'bite',
      hit: this.hitQueue, alert: 0, crawl: false, getup: 1, pose: 'stand',
      lookYaw: 0, lookPitch: 0, reach: 0, crouch: 0, air: 0, land: 0,
    };

    rig.root.position.copy(this.pos);
    rig.root.rotation.y = this.yaw;
    this.G.scene.add(rig.root);
    this.anim = new ZombieAnim(rig, type, seed);
    this.anim.getup = this.getup;
    this.anim.crawl = this.crawl;
    this.anim.alert = this.alert;
    this.rig.solve();
  }

  // -------------------------------------------------------------------------
  update(dt, doAnim) {
    if (this.dead) return;
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 1 / 30) dt = 1 / 30;
    this.t += dt;

    this.attackCd = Math.max(0, this.attackCd - dt);
    this.slowT = Math.max(0, this.slowT - dt);
    this.memory = Math.max(0, this.memory - dt);
    this.spitCd = Math.max(0, this.spitCd - dt);
    this.pounceCd = Math.max(0, this.pounceCd - dt);
    this.chargeCd = Math.max(0, this.chargeCd - dt);
    this.leapCd = Math.max(0, this.leapCd - dt);
    this.vocalT -= dt;
    this.wanderT -= dt;

    this.perT -= dt;
    if (this.perT <= 0) { this.perT += 1 / 6; this._perceive(); }

    switch (this.state) {
      case 'dormant': this._updateDormant(dt); break;
      case 'idle': this._updateIdle(dt); break;
      case 'wander': this._updateWander(dt); break;
      case 'investigate': this._updateInvestigate(dt); break;
      case 'chase': this._updateChase(dt); break;
      case 'attack': this._updateAttack(dt); break;
      case 'stagger': this._updateStagger(dt); break;
      case 'stunned': this._updateStunned(dt); break;
      case 'knockdown': this._updateKnockdown(dt); break;
      case 'getup': this._updateGetup(dt); break;
      case 'charge': this._updateCharge(dt); break;
      case 'pounce': this._updatePounce(dt); break;
      case 'spit': this._updateSpit(dt); break;
      default: this.state = 'idle'; break;
    }

    if (this.state !== 'pounce') this._integrate(dt);

    // landing dip: outside the pounce, decay the land value linearly to 0
    if (this.state !== 'pounce' && this.land > 0) {
      this.land = Math.max(0, this.land - dt / 0.18);
    }

    if (doAnim) this._animate(dt);
    else {
      this._syncRoot();
      if (this.hitQueue.length > 4) this.hitQueue.splice(0, this.hitQueue.length - 4);
    }
  }

  // -------------------------------------------------------------------------
  // perception — 6 Hz, staggered per zombie
  // -------------------------------------------------------------------------
  _perceive() {
    const G = this.G;
    const p = G.player;
    if (!p || p.mode === 'dead') { this.target = null; return; }

    // choose target: player, or a carried / dropped civilian that is closer
    let target = p;
    let bestD = Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z);
    const civs = G.civilians ? G.civilians.list : null;
    if (civs) {
      for (let i = 0; i < civs.length; i++) {
        const c = civs[i];
        if (c.state !== 'dropped' && c.state !== 'carried') continue;
        const d = Math.hypot(c.pos.x - this.pos.x, c.pos.z - this.pos.z);
        if (d < bestD && d < 10) { bestD = d; target = c; }
      }
    }
    this.target = target;

    const tp = target.pos;
    const dx = tp.x - this.pos.x, dz = tp.z - this.pos.z;
    const dist = Math.hypot(dx, dz);

    let sightRange = this.cfg.sight;
    if (p.crouch) sightRange = 12;
    if (p.light) sightRange = 28;
    const fov = this.cfg.fov;
    const ang = Math.atan2(dx, dz);
    const rel = angDiff(this.yaw, ang);
    const inCone = Math.abs(rel) < fov * 0.5;

    let seen = false;
    if (dist < 3.0) seen = true;                       // smell / bump
    else if (dist < 1.2) seen = true;
    else if (dist < sightRange && inCone) {
      if (G.physics) {
        seen = G.physics.clear(
          this.pos.x, this.pos.y + 1.5 * this.cfg.scale, this.pos.z,
          tp.x, tp.y + 1.0, tp.z);
      } else seen = true;
    }

    if (seen) {
      const wasAlert = this.alert;
      this.alert = 1;
      this.lastSeen.set(tp.x, 0, tp.z);
      this.memory = 5.0;
      if (wasAlert < 0.5) this._becomeAlert(true);
    }
  }

  _becomeAlert(scream) {
    if (this.state === 'dormant') {
      if (this.dormantPose === 'lie') {
        this.state = 'getup';
        this.getupT = 0;
        this.getupDur = 2.2;
      } else {
        this.state = 'chase';
      }
    } else if (this.state === 'idle' || this.state === 'wander' || this.state === 'investigate') {
      this.state = 'chase';
    }
    this.alert = 1;
    if (scream) {
      const radius = this.type === 'runner' ? 25 : 9;
      this.zombies._alertNear(this, radius);
      this._vocal(this.type === 'runner' ? 'runner_scream' : 'growl');
    }
  }

  // -------------------------------------------------------------------------
  // states
  // -------------------------------------------------------------------------
  _updateDormant(dt) {
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this.pose = this.dormantPose;
    this.getup = this.dormantPose === 'lie' ? 0 : 1;
    this.lookYaw = Math.sin(this.t * 0.4 + this.seed) * 0.4;
    this.lookPitch = this.dormantPose === 'feed' ? 0.5 : 0;
    if (this.vocalT <= 0) {
      this.vocalT = this.rng.range(5, 14);
      if (this.rng.chance(0.5)) this._vocal('moan');
    }
  }

  _updateIdle(dt) {
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this.pose = 'stand';
    this.getup = 1;
    this.alert = damp(this.alert, 0.2, 2, dt);
    this.lookYaw = Math.sin(this.t * 0.5 + this.seed) * 0.6;
    this.lookPitch = 0;
    if (this.vocalT <= 0) {
      this.vocalT = this.rng.range(4, 10);
      this._vocal('moan');
    }
    if (this.wanderT <= 0) this._startWander();
  }

  _startWander() {
    this.state = 'wander';
    const a = this.rng.range(0, TAU);
    const d = this.rng.range(2, 6);
    let x = this.pos.x + Math.sin(a) * d;
    let z = this.pos.z + Math.cos(a) * d;
    const nav = this.G.nav;
    if (nav) {
      if (!nav.walkable(x, z)) { const n = nav.nearest(x, z); x = n.x; z = n.z; }
    }
    this.wanderTarget.set(x, 0, z);
    this.wanderT = this.rng.range(3, 7);
  }

  _updateWander(dt) {
    this.pose = 'stand';
    this.getup = 1;
    const dx = this.wanderTarget.x - this.pos.x, dz = this.wanderTarget.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.7 || this.wanderT <= 0) {
      this.state = 'idle';
      this.wanderT = this.rng.range(2, 6);
      return;
    }
    this._steerTo(this.wanderTarget.x, this.wanderTarget.z, dt);
    this.desiredSpeed = this.baseSpeed * 0.55;
    if (this.vocalT <= 0) {
      this.vocalT = this.rng.range(4, 10);
      this._vocal('moan');
    }
  }

  _updateInvestigate(dt) {
    this.pose = 'stand';
    this.getup = 1;
    this.alert = damp(this.alert, 0.6, 2, dt);
    const dx = this.lastSeen.x - this.pos.x, dz = this.lastSeen.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.0) {
      this.investigateT += dt;
      this.desiredSpeed = 0;
      this.desired.set(0, 0, 0);
      this.lookYaw = Math.sin(this.t * 1.6) * 0.9;
      this.lookPitch = 0;
      if (this.investigateT > 3.5) {
        this.state = 'idle';
        this.alert = 0.2;
        this.wanderT = this.rng.range(1, 3);
      }
      return;
    }
    this.faceYaw = Math.atan2(dx, dz);
    this._steerTo(this.lastSeen.x, this.lastSeen.z, dt);
    this.desiredSpeed = this.baseSpeed * 0.85;
  }

  _updateChase(dt) {
    const G = this.G;
    const target = this.target;
    if (!target) { this.state = 'idle'; return; }
    const tp = target.pos;
    const dx = tp.x - this.pos.x, dz = tp.z - this.pos.z;
    const dist = Math.hypot(dx, dz) || 1e-4;
    this.distToTarget = dist;
    this.faceYaw = Math.atan2(dx, dz);
    this.lookYaw = 0;
    this.lookPitch = clamp((tp.y + 1.0 - (this.pos.y + 1.5 * this.cfg.scale)) / Math.max(dist, 0.5), -0.6, 0.6);
    this.reach = smoothstep(6, 2.5, dist);
    this.pose = 'stand';
    this.getup = 1;
    this.alert = 1;

    if (this.memory <= 0 && !this._losTo(tp.x, tp.z)) {
      this.state = 'investigate';
      this.investigateT = 0;
      return;
    }

    if (this.type === 'spitter') { this._chaseSpitter(dt, dist, dx, dz); return; }
    if (this.type === 'stalker') { this._chaseStalker(dt, dist, dx, dz); return; }
    if (this.type === 'brute') { this._chaseBrute(dt, dist, dx, dz); return; }

    // runner leap / grab
    if (this.type === 'runner' && !this.crawl && this.leapCd <= 0 &&
        dist > 2.5 && dist < 5.5 && this._losTo(tp.x, tp.z)) {
      this._startPounce();
      return;
    }

    const reach = this.cfg.reach;
    const stop = this.cfg.stop || 1.05;
    if (this._isAttacker && dist < reach + 0.2 && this.attackCd <= 0 &&
        this._facingTarget(0.3) && this._losTo(tp.x, tp.z)) {
      this._startAttack();
      return;
    }

    let gx, gz;
    if (this._isAttacker) {
      const slot = this._slotPos();
      gx = slot.x; gz = slot.z;
      if (dist < stop) {
        // Hold the attack ring: step back out instead of grinding into the
        // target (which is what put infected inside the player's capsule).
        const ax = this.pos.x - tp.x, az = this.pos.z - tp.z;
        const al = Math.hypot(ax, az);
        if (al > 1e-4) { gx = tp.x + ax / al * stop; gz = tp.z + az / al * stop; }
        else { gx = tp.x; gz = tp.z; }
      }
    } else {
      const hoverR = 2.8 + (this.index % 3) * 0.6;
      const baseAng = Math.atan2(this.pos.x - tp.x, this.pos.z - tp.z);
      const ang = baseAng + Math.sin(this.t * 0.6 + this.index * 1.7) * 0.5;
      gx = tp.x + Math.sin(ang) * hoverR;
      gz = tp.z + Math.cos(ang) * hoverR;
      if (this.vocalT <= 0) {
        this.vocalT = this.rng.range(2, 5);
        this._vocal('growl');
      }
    }
    this._steerTo(gx, gz, dt);
    // Alerted infected far from the target rush so waves actually close in.
    const rush = (this.alert > 0.5 && dist > 8) ? 2.0 : 1.0;
    this.desiredSpeed = (this.crawl ? this.cfg.crawlSpeed : this.baseSpeed) * rush;
  }

  _chaseBrute(dt, dist, dx, dz) {
    const t = this.target;
    if (!t) return;
    if (this.chargeCd <= 0 && dist > 5 && dist < 18 && this._losTo(t.pos.x, t.pos.z)) {
      this._startCharge();
      return;
    }
    if (dist < 3.4 && this.attackCd <= 0 && this._facingTarget(0.2)) { this._startAttack('slam'); return; }
    if (dist < this.cfg.reach + 0.6 && this.attackCd <= 0 && this._facingTarget(0.2)) { this._startAttack('swipeR'); return; }
    const stop = this.cfg.stop || 1.9;
    if (dist < stop) { this.desired.set(0, 0, 0); this.desiredSpeed = 0; return; }
    this._steerTo(t.pos.x, t.pos.z, dt);
    this.desiredSpeed = this.baseSpeed * ((this.alert > 0.5 && dist > 8) ? 1.6 : 1.0);
  }

  _chaseSpitter(dt, dist, dx, dz) {
    const t = this.target;
    if (!t) return;
    const los = this._losTo(t.pos.x, t.pos.z);
    if (dist < 6) {
      this.desired.set(-dx / dist, 0, -dz / dist);
      this.desiredSpeed = this.baseSpeed;
    } else if (dist > 9) {
      this._steerTo(t.pos.x, t.pos.z, dt);
      this.desiredSpeed = this.baseSpeed * 1.3;
    } else {
      const ang = Math.atan2(dx, dz) + (this.index % 2 ? 1 : -1) * 1.3;
      this.desired.set(Math.sin(ang), 0, Math.cos(ang));
      this.desiredSpeed = this.baseSpeed * 0.45;
    }
    if (los && dist < 20 && this.spitCd <= 0) this._startSpit();
  }

  _chaseStalker(dt, dist, dx, dz) {
    const t = this.target;
    if (!t) return;
    if (this.pounceCd <= 0 && dist < 9 && this._losTo(t.pos.x, t.pos.z)) {
      this._startPounce();
      return;
    }
    const stop = this.cfg.stop || 1.3;
    if (dist < stop) {
      const il = 1 / Math.max(dist, 1e-4);
      this.desired.set(-dx * il, 0, -dz * il);
      this.desiredSpeed = this.baseSpeed;
      return;
    }
    const ang = Math.atan2(dx, dz) + (this.index % 2 ? 1 : -1) * 1.1;
    const r = 7.5;
    const gx = t.pos.x + Math.sin(ang) * r;
    const gz = t.pos.z + Math.cos(ang) * r;
    this._steerTo(gx, gz, dt);
    this.desiredSpeed = this.baseSpeed * 0.8;
    this.crouch = 0.35;
  }

  _updateAttack(dt) {
    this.attackT += dt / this.attackDur;
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    const t = this.target;
    if (t) {
      this.faceYaw = Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
      this.lookPitch = clamp((t.pos.y + 1.0 - (this.pos.y + 1.5)) / Math.max(this.pos.distanceTo(t.pos), 0.5), -0.5, 0.5);
    }
    if (this.attackT > 0.28 && this.attackT < 0.55) {
      const f = Math.sin((this.attackT - 0.28) / 0.27 * Math.PI);
      this.desired.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      this.desiredSpeed = this.cfg.lungeSpeed * f;
    }
    if (!this.attackHit && this.attackT >= 0.42) {
      this.attackHit = true;
      this._attackHit();
    }
    if (this.attackT >= 1) { this.state = 'chase'; this.attackT = -1; }
  }

  _updateStagger(dt) {
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this.staggerT -= dt;
    this.lookYaw = 0;
    this.lookPitch = 0;
    if (this.staggerT <= 0) {
      this.attackT = -1;
      this.state = this.alert > 0.5 ? 'chase' : 'idle';
    }
  }

  _updateStunned(dt) {
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this.staggerT -= dt;
    this.getup = 0.35;
    if (this.staggerT <= 0) {
      this.attackT = -1;
      this.getup = 1;
      this.state = this.alert > 0.5 ? 'chase' : 'idle';
    }
  }

  _updateKnockdown(dt) {
    this.knockT += dt;
    this.getup = 1 - smoothstep(0, 0.4, this.knockT);
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    if (this.knockT >= 0.5) {
      this.state = 'getup';
      this.getupT = 0;
      this.getupDur = this.crawl ? 1.6 : 1.2;
    }
  }

  _updateGetup(dt) {
    this.getupT += dt;
    this.getup = smoothstep(0, this.getupDur, this.getupT);
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    if (this.getupT >= this.getupDur) {
      this.getup = 1;
      this.state = this.alert > 0.5 ? 'chase' : 'idle';
    }
  }

  _updateCharge(dt) {
    const speed = 6.5;
    this.desired.set(this.chargeDir.x, 0, this.chargeDir.z);
    this.desiredSpeed = speed;
    this.faceYaw = Math.atan2(this.chargeDir.x, this.chargeDir.z);
    this.chargeT += dt;
    this.chargeDist += speed * dt;
    const t = this.target;
    if (t) {
      const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
      if (d < 2.2) {
        this._bruteSlam();
        this.state = 'stunned';
        this.staggerT = 1.2;
        this.getup = 0.4;
        return;
      }
    }
    if (this.wall || this.chargeDist > 8 || this.chargeT > 1.5) {
      this._bruteSlam();
      this.state = 'stunned';
      this.staggerT = 1.2;
      this.getup = 0.4;
    }
  }

  _updatePounce(dt) {
    this.pounceT += dt;
    const u = clamp(this.pounceT / this.pounceDur, 0, 1);
    this.pos.x = lerp(this.pounceStart.x, this.pounceEnd.x, u);
    this.pos.z = lerp(this.pounceStart.z, this.pounceEnd.z, u);
    const baseY = lerp(this.pounceStart.y, this.pounceEnd.y, u);
    this.pos.y = baseY + Math.sin(Math.PI * u) * this.pounceHeight;
    this.air = Math.sin(Math.PI * u);
    this.crouch = 1 - u;
    this.land = u > 0.85 ? (u - 0.85) / 0.15 : 0;
    this.faceYaw = Math.atan2(this.pounceEnd.x - this.pounceStart.x, this.pounceEnd.z - this.pounceStart.z);
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this.speedMag = 6;
    if (u >= 1) {
      this.pos.copy(this.pounceEnd);
      this.air = 0; this.land = 1; this.crouch = 0;
      this.state = 'chase';
      this.attackCd = 0.6;
      this.speedMag = 0;
      const t = this.target;
      if (t) {
        const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
        if (d < 2.4) {
          this._damageTarget(t, this.cfg.damage, 'pounce');
          // The stalker's pounce is the only non-walker grab.
          if (this.type === 'stalker' && t === this.G.player && this.zombies.tryGrab(this)) {
            t.grabbedBy = this;
          }
        }
      }
      if (this.G.fx) this.G.fx.dust(this.pos.x, this.pos.y, this.pos.z, 1.2);
    }
  }

  _updateSpit(dt) {
    this.spitT += dt;
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    const t = this.target;
    if (t) {
      this.faceYaw = Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
      if (this.spitT < 0.55) this.lookPitch = lerp(0, 0.7, smoothstep(0, 0.5, this.spitT));
      else this.lookPitch = lerp(0.7, -0.3, smoothstep(0.55, 0.7, this.spitT));
    }
    this.attackT = this.spitT / this.spitDur;
    if (!this.spitDone && this.spitT > 0.55) {
      this.spitDone = true;
      this._fireAcid();
    }
    if (this.spitT >= this.spitDur) { this.state = 'chase'; this.attackT = -1; }
  }

  // -------------------------------------------------------------------------
  // attacks
  // -------------------------------------------------------------------------
  _startAttack(kind) {
    if (this.zombies && typeof this.zombies._takeAttackToken === 'function' && !this.zombies._takeAttackToken()) return;
    this.state = 'attack';
    this.attackT = 0;
    this.attackHit = false;
    if (kind) this.attackKind = kind;
    else if (this.type === 'runner') this.attackKind = this.rng.chance(0.5) ? 'swipeL' : 'swipeR';
    else this.attackKind = this.rng.chance(0.5) ? 'bite' : 'grab';
    this.attackDur = this.cfg.attackWind + this.cfg.attackLunge + this.cfg.attackRec;
    this.attackCd = this.cfg.attackCd;
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this._vocal('attack');
  }

  _attackHit() {
    const G = this.G, phys = G.physics;
    if (this.attackKind === 'slam') { this._bruteSlam(); return; }
    const t = this.target;
    const ox = this.pos.x, oy = this.pos.y + 1.2 * this.cfg.scale, oz = this.pos.z;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    if (t) {
      const tp = t.pos;
      const dx = tp.x - this.pos.x, dz = tp.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      const reach = this.cfg.reach + 0.15;
      const facing = (dx * fx + dz * fz) / Math.max(dist, 1e-4);
      if (dist <= reach && facing > 0.2 &&
          (!phys || phys.clear(ox, oy, oz, tp.x, tp.y + 1.0, tp.z))) {
        this._damageTarget(t, this.cfg.damage, this.attackKind);
        // Only walkers grab, only one grab per 9 s, never while another
        // infected is attacking.
        if (this.type === 'walker' && t === G.player && this.zombies.tryGrab(this)) {
          t.grabbedBy = this;
        }
        return;
      }
    }
    // doors / barricades / tagged props
    if (phys && G.props) {
      const ph = phys.raycast(ox, oy, oz, fx, 0, fz, this.cfg.reach + 0.6, { sight: false });
      if (ph && ph.tag) {
        G.props.damage(ph.tag, this.cfg.damage, ph.x, ph.y, ph.z, fx, 0, fz);
        this._vocal('attack');
      }
    }
  }

  _damageTarget(t, dmg, kind) {
    const G = this.G;
    if (t === G.player) {
      G.player.damage(dmg, this.pos.x, this.pos.z, kind);
      if (this.type === 'brute') {
        const p = G.player;
        const dx = p.pos.x - this.pos.x, dz = p.pos.z - this.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        p.vel.x += dx / d * 7; p.vel.y += 4.5; p.vel.z += dz / d * 7;
      }
    } else {
      t.hp -= dmg;
      G.events.emit('civPain', {});
      if (t.hp <= 0) { t.hp = 0; t.state = 'dead'; }
    }
  }

  // Every grab ends with the attacker shoved back 1.6 m and stunned 1.2 s.
  releaseGrab() {
    this.grabbing = null;
    const p = this.G.player;
    if (p) {
      let dx = this.pos.x - p.pos.x, dz = this.pos.z - p.pos.z;
      let d = Math.hypot(dx, dz);
      if (d < 1e-4) { dx = Math.sin(this.yaw); dz = Math.cos(this.yaw); d = 1; }
      this.pos.x = p.pos.x + dx / d * 1.6;
      this.pos.z = p.pos.z + dz / d * 1.6;
      this.vel.set(dx / d * 2.5, 0, dz / d * 2.5);
    }
    this.state = 'stagger';
    this.staggerT = 1.2;
    this.attackT = -1;
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this._wantMove = false;
  }

  _bruteSlam() {
    const G = this.G;
    if (G.fx) G.fx.explosion(this.pos.x, this.pos.y + 0.1, this.pos.z, 2.2);
    G.events.emit('noise', { x: this.pos.x, z: this.pos.z, r: 25 });
    const p = G.player;
    if (p && p.mode !== 'dead') {
      const d = Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z);
      if (d < 3.6) {
        p.damage(38, this.pos.x, this.pos.z, 'brute');
        const dx = p.pos.x - this.pos.x, dz = p.pos.z - this.pos.z;
        const dd = Math.hypot(dx, dz) || 1;
        p.vel.x += dx / dd * 8; p.vel.y += 5; p.vel.z += dz / dd * 8;
      }
    }
    this._vocal('brute_roar');
  }

  _startCharge() {
    this.state = 'charge';
    this.chargeT = 0;
    this.chargeDist = 0;
    this.chargeDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.attackCd = 4.5;
    this.chargeCd = this.rng.range(4, 8);
    this._vocal('brute_roar');
  }

  _startSpit() {
    this.state = 'spit';
    this.spitT = 0;
    this.spitDur = 1.0;
    this.spitCd = 3.4;
    this.spitDone = false;
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this._vocal('spitter_gurgle');
  }

  _fireAcid() {
    const G = this.G;
    const t = this.target;
    if (!t) return;
    const from = _v1.set(this.pos.x, this.pos.y + 1.5 * this.cfg.scale, this.pos.z);
    const tp = t.pos;
    const tx = tp.x, ty = tp.y + 0.9, tz = tp.z;
    const dx = tx - from.x, dz = tz - from.z;
    const dy = ty - from.y;
    const dist = Math.hypot(dx, dz);
    const speed = 14, g = 9.8;
    const vel = _v2.set(0, 0, 0);
    if (dist < 0.5) {
      vel.set(Math.sin(this.yaw) * speed, 0.2, Math.cos(this.yaw) * speed);
    } else {
      const v2 = speed * speed;
      const disc = v2 * v2 - g * (g * dist * dist + 2 * dy * v2);
      if (disc < 0) {
        const l = dist || 1;
        vel.set(dx / l * speed, 0.3, dz / l * speed);
      } else {
        const root = Math.sqrt(disc);
        const tanT = (v2 - root) / (g * dist);
        const ang = Math.atan(tanT);
        const horiz = speed * Math.cos(ang);
        vel.set(dx / dist * horiz, speed * Math.sin(ang), dz / dist * horiz);
      }
    }
    this.zombies._spawnAcid(from, vel);
  }

  _startPounce() {
    this.state = 'pounce';
    this.pounceT = 0;
    this.pounceStart.copy(this.pos);
    const t = this.target;
    if (t) this.pounceEnd.set(t.pos.x, t.pos.y, t.pos.z);
    else this.pounceEnd.copy(this.pos);
    const d = this.pounceStart.distanceTo(this.pounceEnd);
    if (this.type === 'runner') {
      this.pounceDur = 0.42;
      this.pounceHeight = 0.5 + d * 0.05;
      this.pounceCd = 2.5;
      this.leapCd = 2.5;
    } else {
      this.pounceDur = 0.72;
      this.pounceHeight = 1.0 + d * 0.12;
      this.pounceCd = 3.5;
    }
    this.air = 0; this.crouch = 1; this.land = 0;
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
    this._vocal(this.type === 'runner' ? 'runner_scream' : 'stalker_hiss');
  }

  _startKnockdown() {
    if (this.state === 'knockdown' || this.state === 'getup') return;
    this.state = 'knockdown';
    this.knockT = 0;
    this.knockDur = 1.2;
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
  }

  _startStagger(dur) {
    if (this.state === 'dead') return;
    this.state = 'stagger';
    this.staggerT = dur;
    this.attackT = -1;
    this.desiredSpeed = 0;
    this.desired.set(0, 0, 0);
  }

  // -------------------------------------------------------------------------
  // movement
  // -------------------------------------------------------------------------
  _integrate(dt) {
    const G = this.G, phys = G.physics;
    const pos = this.pos, vel = this.vel;
    const spd = this.desiredSpeed * (this.slowT > 0 ? 0.45 : 1);
    const tx = this.desired.x * spd, tz = this.desired.z * spd;
    const accel = this.grounded ? 14 : 4;
    vel.x = damp(vel.x, tx, accel, dt);
    vel.z = damp(vel.z, tz, accel, dt);
    if (this.grounded) { if (vel.y < 0) vel.y = 0; }
    else vel.y -= 9.8 * dt;

    // turning
    let fy;
    if (FACE_TARGET[this.state]) fy = this.faceYaw;
    else if (this.desired.x * this.desired.x + this.desired.z * this.desired.z > 0.01) {
      fy = Math.atan2(this.desired.x, this.desired.z);
    } else fy = this.yaw;
    const d = angDiff(this.yaw, fy);
    const turnRate = this.cfg.turn * (this.state === 'attack' ? 2.5 : 1);
    const step = turnRate * dt;
    this.yaw += clamp(d, -step, step);
    this.turnNorm = clamp(d / 1.2, -1, 1);

    if (phys) {
      const res = phys.moveCapsule(pos, vel, this.radius, this.height, dt, 0.4);
      this.grounded = !!res.grounded;
      this.wall = !!res.wall;
      if (res.grounded && vel.y < 0) vel.y = 0;
    } else {
      pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
    }
    const B = G.level && G.level.bounds;
    if (B) {
      pos.x = clamp(pos.x, B.x0 + 0.5, B.x1 - 0.5);
      pos.z = clamp(pos.z, B.z0 + 0.5, B.z1 - 0.5);
    }
    // Hard separation: never stand inside the player, a civilian or another
    // infected -- including while lunging.
    this._separateFromPlayer();
    this._separateFromCivilians();
    this._hardSeparate();
    this.speedMag = Math.hypot(vel.x, vel.z);

    // stuck detection
    this._progressT += dt;
    if (this._progressT >= 0.3) {
      const moved = pos.distanceTo(this._lastPos);
      this._lastPos.copy(pos);
      const want = this.desiredSpeed > 0.2;
      if (want && moved < 0.1) {
        this._stuckT += this._progressT;
        this._stuckTotal += this._progressT;
      } else {
        this._stuckT = 0;
        this._stuckTotal = 0;
      }
      this._progressT = 0;
      if (this._stuckT > 1.2) { this._stuckT = 0; this._replan(); }
      if (this._stuckTotal > 3.0) {
        this._stuckTotal = 0;
        if (!this._losToTarget()) this._teleportNearTarget();
      }
    }
  }

  _replan() {
    this.zombies._flowT = 0;
  }

  _losToTarget() {
    const t = this.target;
    if (!t) return true;
    return this._losTo(t.pos.x, t.pos.z);
  }

  _teleportNearTarget() {
    const t = this.target;
    const nav = this.G.nav;
    if (!t || !nav) return;
    const a = this.rng.range(0, TAU);
    const r = this.rng.range(4, 7);
    const x = t.pos.x + Math.sin(a) * r;
    const z = t.pos.z + Math.cos(a) * r;
    const n = nav.nearest(x, z);
    if (nav.walkable(n.x, n.z)) {
      this.pos.x = n.x; this.pos.z = n.z;
      this.pos.y = this.G.physics ? this.G.physics.ground(n.x, n.z) : 0;
      this.vel.set(0, 0, 0);
      this._lastPos.copy(this.pos);
    }
  }

  _steerTo(gx, gz, dt) {
    const dx = gx - this.pos.x, dz = gz - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) { this.desired.set(0, 0, 0); return; }
    let nx = dx / d, nz = dz / d;
    const los = this._losTo(gx, gz);
    if (!los && d > 2.0 && this.G.nav) {
      const ok = this.G.nav.dir(this.pos.x, this.pos.z, this._navOut);
      if (ok) {
        const ax = this._navOut.x - this.pos.x, az = this._navOut.z - this.pos.z;
        const al = Math.hypot(ax, az);
        if (al > 1e-4) { nx = ax / al; nz = az / al; }
      }
    }
    const sep = this.zombies._separation(this);
    nx += sep.x * 1.2; nz += sep.z * 1.2;
    const l = Math.hypot(nx, nz);
    if (l > 1e-4) { nx /= l; nz /= l; }
    this.desired.set(nx, 0, nz);
    this._wantMove = true;
  }

  _losTo(x, z) {
    const G = this.G;
    if (!G.physics) return true;
    return G.physics.clear(
      this.pos.x, this.pos.y + 1.3 * this.cfg.scale, this.pos.z,
      x, this.pos.y + 1.1, z);
  }

  _facingTarget(th) {
    const t = this.target;
    if (!t) return false;
    const dx = t.pos.x - this.pos.x, dz = t.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz) || 1e-4;
    return (dx * Math.sin(this.yaw) + dz * Math.cos(this.yaw)) / d > th;
  }

  _slotPos() {
    const t = this.target || this.G.player;
    const n = this.zombies._maxAttackers || 3;
    const slot = this.slot % n;
    const off = (slot - (n - 1) * 0.5) * 0.95;
    const yaw = t && t.yaw !== undefined ? t.yaw : 0;
    const ang = yaw + off;
    _slot.set(t.pos.x + Math.sin(ang) * 1.05, 0, t.pos.z + Math.cos(ang) * 1.05);
    return _slot;
  }

  // -------------------------------------------------------------------------
  // damage / death
  // -------------------------------------------------------------------------
  hit(dmg, part, dir, x, y, z, opts) {
    opts = opts || {};
    if (this.dead || !this.rig) return;
    const mult = part === 'head' ? 3.2 : part === 'arm' ? 0.6 : part === 'leg' ? 0.7 : 1.0;
    const actual = dmg * mult;
    this.hp -= actual;

    const bone = this._boneForPart(part);
    if (bone && this.hitQueue.length < 4) {
      this.hitQueue.push({
        bone: bone, part: part,
        dir: { x: dir ? dir.x : 0, y: dir ? dir.y : 0, z: dir ? dir.z : 0 },
        dmg: actual,
      });
    }

    this.slowT = 0.18;

    if (this.type === 'brute') {
      if (opts.explosion || actual >= 250) this._startStagger(opts.explosion ? 0.8 : 0.5);
    } else if (actual >= 22 || this.rng.chance(clamp(actual / 90, 0, 0.45))) {
      this._startStagger(0.3 + clamp(actual / 200, 0, 0.3));
    }

    if (part === 'leg' && (this.type === 'walker' || this.type === 'runner')) {
      this.legHits++;
      if (this.legHits >= 2 && !this.crawl) {
        this.crawl = true;
        this._startKnockdown();
      }
    }

    if (this.rig) this.rig.wound(x, y, z, part === 'head' ? 0.16 : 0.12);
    if (this.G.fx) this.G.fx.blood(x, y, z, dir ? dir.x : 0, dir ? dir.y : 0, dir ? dir.z : 0, part === 'head' ? 1.6 : 1.0);
    if (this.G.audio) {
      this.G.audio.play('impact_flesh', {
        x: x, y: y, z: z, vol: 0.7, rate: 0.9 + this.rng.range(-0.1, 0.1),
      });
    }
    this.G.events.emit('zombieHit', { z: this, part: part, dmg: actual, headshot: part === 'head' });

    if (this.hp <= 0) {
      const headshot = part === 'head';
      const big = headshot && (opts.shotgun || dmg > 60);
      if (big) {
        this.rig.scaleBone('head', 0.001);
        if (this.G.fx) {
          this.G.fx.blood(x, y, z, dir ? dir.x : 0, dir ? dir.y : 0, dir ? dir.z : 0, 3.0);
          this.G.fx.debris('bone', x, y, z, 6, 4);
          this.G.fx.debris('flesh', x, y, z, 8, 3);
        }
      }
      this._die(part, dir, opts, headshot);
    }
  }

  _boneForPart(part) {
    if (part === 'head') return 'head';
    if (part === 'torso') return 'spine';
    if (part === 'arm') return this.rng.chance(0.5) ? 'upperArmL' : 'upperArmR';
    if (part === 'leg') return this.rng.chance(0.5) ? 'thighL' : 'thighR';
    return 'spine';
  }

  _die(part, dir, opts, headshot) {
    if (this.dead) return;
    this.dead = true;
    this.state = 'dead';
    this.hp = 0;
    this._vocal('death');
    this.G.events.emit('zombieDeath', { z: this, headshot: !!headshot });
    this.zombies._kill(this, dir, opts);
  }

  // -------------------------------------------------------------------------
  // animation
  // -------------------------------------------------------------------------
  _animate(dt) {
    this._syncRoot();
    const st = this._st;
    st.speed = this.speedMag;
    st.turn = this.turnNorm;
    st.attackT = this.attackT;
    st.attackKind = this.attackKind;
    st.alert = this.alert;
    st.crawl = this.crawl;
    st.getup = this.getup;
    st.pose = this.pose;
    st.lookYaw = this.lookYaw;
    st.lookPitch = this.lookPitch;
    st.reach = this.reach;
    st.crouch = this.crouch;
    st.air = this.air;
    st.land = this.land;
    st.hit = this.hitQueue;
    this.anim.update(dt, st);
  }

  _separateFromPlayer() {
    const G = this.G, p = G.player;
    if (!p || p.mode === 'dead' || p.mode === 'climb') return;
    if (p.grabbedBy === this) return;               // do not push the grabber away
    const dy = this.pos.y - p.pos.y;
    if (dy > 2.4 || dy < -2.4) return;
    const dx = this.pos.x - p.pos.x, dz = this.pos.z - p.pos.z;
    const min = this.radius + (p.radius || 0.32) + 0.25;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) return;
    let d = Math.sqrt(d2), nx, nz;
    if (d < 1e-5) { nx = Math.sin(this.yaw); nz = Math.cos(this.yaw); d = 0; }
    else { nx = dx / d; nz = dz / d; }
    const push = min - d;
    this.pos.x += nx * push;
    this.pos.z += nz * push;
    const vn = this.vel.x * nx + this.vel.z * nz;
    if (vn < 0) { this.vel.x -= vn * nx; this.vel.z -= vn * nz; }
  }

  _separateFromCivilians() {
    const G = this.G, C = G.civilians;
    if (!C || !C.list) return;
    for (let i = 0; i < C.list.length; i++) {
      const c = C.list[i];
      if (!c || c.state === 'saved' || c.state === 'dead' || c.state === 'carried') continue;
      const dx = this.pos.x - c.pos.x, dz = this.pos.z - c.pos.z;
      const min = this.radius + 0.3 + 0.2;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min) continue;
      let d = Math.sqrt(d2), nx, nz;
      if (d < 1e-5) { nx = Math.sin(this.yaw); nz = Math.cos(this.yaw); d = 0; }
      else { nx = dx / d; nz = dz / d; }
      const push = min - d;
      this.pos.x += nx * push;
      this.pos.z += nz * push;
    }
  }

  _hardSeparate() {
    const zm = this.zombies;
    if (!zm || !zm._hash || typeof zm._hash.get !== 'function') return;
    const cx = Math.floor(this.pos.x * (1 / 1.5)) + 256;
    const cz = Math.floor(this.pos.z * (1 / 1.5)) + 256;
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const arr = zm._hash.get((cx + di) * 1024 + (cz + dj));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const o = arr[k];
          if (o === this || o.dead) continue;
          const dx = this.pos.x - o.pos.x, dz = this.pos.z - o.pos.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= 0.5625) continue;   // 0.75^2
          let d = Math.sqrt(d2), nx, nz;
          if (d < 1e-5) { nx = 1; nz = 0; d = 0; }
          else { nx = dx / d; nz = dz / d; }
          const push = (0.75 - d) * 0.5;
          this.pos.x += nx * push;
          this.pos.z += nz * push;
        }
      }
    }
  }

  _syncRoot() {
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.y = this.yaw;
  }

  // -------------------------------------------------------------------------
  _vocal(kind) {
    const G = this.G;
    if (!G.audio || !G.camera) return;
    const rate = 0.9 + this.rng.range(-0.1, 0.1);
    const vol = clamp(1 - this.pos.distanceTo(G.camera.position) / 40, 0, 1);
    if (vol <= 0.02) return;
    let name = null;
    switch (kind) {
      case 'moan': name = 'moan' + (1 + this.rng.int(0, 2)); break;
      case 'growl': name = 'growl' + (1 + this.rng.int(0, 3)); break;
      case 'attack': name = 'zattack' + (1 + this.rng.int(0, 2)); break;
      case 'death': name = 'zdeath' + (1 + this.rng.int(0, 2)); break;
      case 'runner_scream': name = 'runner_scream'; break;
      case 'brute_roar': name = 'brute_roar'; break;
      case 'spitter_gurgle': name = 'spitter_gurgle'; break;
      case 'stalker_hiss': name = 'stalker_hiss'; break;
      case 'bite': name = 'bite'; break;
    }
    if (name) {
      G.audio.play(name, {
        x: this.pos.x, y: this.pos.y + 1.2, z: this.pos.z, vol: vol, rate: rate,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Zombies — manager
// ---------------------------------------------------------------------------
export class Zombies {
  constructor(G) {
    this.G = G;
    this.list = [];
    this.rigPools = new Map();
    this.ragdolls = [];
    this.bodies = [];
    this.acid = [];
    this.acidPools = [];
    this.maxAlive = G.quality === 'low' ? 18 : G.quality === 'high' ? 28 : 24;
    this._maxAttackers = 3;
    this._attackTokenMax = 2;
    this._attackTokens = 2;
    this._attackTokenT = 0;
    this._grabCd = 0;
    this._grabber = null;
    this._slotCursor = 0;
    this._index = 0;
    this._hash = new Map();
    this._hashUsed = [];
    this._cand = [];
    this._flowT = 0;
    this._flowX = 1e9;
    this._flowZ = 1e9;
    this._noiseOff = null;
    if (G.events && typeof G.events.on === 'function') {
      this._onNoiseBound = this._onNoise.bind(this);
      this._noiseOff = G.events.on('noise', this._onNoiseBound);
    }
  }

  get alive() { return this.list.length; }

  // -------------------------------------------------------------------------
  update(dt) {
    const G = this.G;
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 1 / 30) dt = 1 / 30;

    this._updateAttackTokens(dt);
    this._updateGrabRules(dt);
    this._updateFlow(dt);
    this._buildHash();
    this._assignAttackers();

    const list = this.list;
    const frame = G.frame | 0;
    const cam = G.camera ? G.camera.position : null;
    for (let i = list.length - 1; i >= 0; i--) {
      const z = list[i];
      if (z.dead) continue;
      let dist = 0;
      if (cam) {
        const dx = z.pos.x - cam.x, dy = z.pos.y + 1 - cam.y, dz = z.pos.z - cam.z;
        dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      let skip = 1;
      if (dist > 45) skip = 4; else if (dist > 30) skip = 2;
      const doAnim = ((frame + z.index) % skip) === 0;
      if (z.rig) z.rig.setLod(dist);
      z.update(dt, doAnim);
    }

    // cull dead
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].dead) list.splice(i, 1);
    }

    this._updateRagdolls(dt);
    this._updateAcid(dt);
  }

  // -------------------------------------------------------------------------
  spawn(type, x, z, opts) {
    opts = opts || {};
    // Safety net: callers may name a walker variant ('walker_m' / 'walker_f').
    // The roster only has 'walker'; the variant pins the model instead.
    let modelPin = null;
    if (type === 'walker_m' || type === 'walker_f') { modelPin = type; type = 'walker'; }
    const cfg = TYPES[type];
    if (!cfg) return null;
    if (this.list.length >= this.maxAlive && !opts.force) {
      if (!this._makeRoom()) return null;
    }
    const G = this.G;
    const modelName = modelPin || cfg.models[G.rng.int(0, cfg.models.length - 1)];
    const tint = opts.tint !== undefined ? opts.tint : cfg.tints[G.rng.int(0, cfg.tints.length - 1)];
    const rig = this._getRig(modelName, tint, cfg.scale);
    const seed = G.rng.int(1, 0x7fffffff);
    const zz = new Zombie(this, type, rig, seed, x, z, opts);
    zz.index = this._index++;
    this.list.push(zz);
    return zz;
  }

  prewarm(counts) {
    if (typeof counts === 'number') {
      const per = Math.max(1, Math.ceil(counts / 5));
      counts = { walker: per * 3, runner: per, brute: Math.max(1, per >> 1), spitter: per, stalker: per };
    }
    if (!counts) return;
    for (const type in TYPES) {
      const n = counts[type] | 0;
      if (n <= 0) continue;
      const cfg = TYPES[type];
      for (let i = 0; i < n; i++) {
        const modelName = cfg.models[i % cfg.models.length];
        const tint = cfg.tints[i % cfg.tints.length];
        const rig = this._getRig(modelName, tint, cfg.scale);
        this._releaseRig(rig);
      }
    }
  }

  // -------------------------------------------------------------------------
  raycast(ox, oy, oz, dx, dy, dz, max) {
    let best = null, bestT = max;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (z.dead || !z.rig) continue;
      const cx = z.pos.x, cy = z.pos.y + 0.95 * z.cfg.scale, cz = z.pos.z;
      const r = 0.55 * z.cfg.scale;
      const t = raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r);
      if (t === null || t >= bestT) continue;
      const h = z.rig.raycast(ox, oy, oz, dx, dy, dz, bestT);
      if (h && h.t < bestT) {
        bestT = h.t;
        const out = { t: h.t, part: h.part, x: h.x, y: h.y, z: h.z };
        out.z = z;          // zombie (contract field)
        out.hz = h.z;       // hit-point z coordinate
        out.zombie = z;
        out.point = _pt.set(h.x, h.y, h.z);
        best = out;
      }
    }
    return best;
  }

  explode(x, y, z, r, dmg) {
    const G = this.G;
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const zz = list[i];
      if (zz.dead) continue;
      const cx = zz.pos.x, cy = zz.pos.y + 1.0 * zz.cfg.scale, cz = zz.pos.z;
      const dx = cx - x, dy = cy - y, dz = cz - z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > r) continue;
      let fall = 1 - dist / r;
      fall = fall * fall * (3 - 2 * fall);
      if (G.physics && !G.physics.clear(x, y, z, cx, cy, cz)) fall *= 0.35;
      const d = dmg * fall;
      if (d < 1) continue;
      _dir.set(dx, dy, dz);
      if (_dir.lengthSq() < 1e-6) _dir.set(0, 1, 0); else _dir.normalize();
      zz.hit(d, 'torso', _dir, cx, cy, cz, {
        explosion: true, dmg: d, power: clamp(2.2 + d * 0.05, 2.2, 7),
      });
    }
  }

  // -------------------------------------------------------------------------
  _makeRoom() {
    const p = this.G.player;
    if (!p) return false;
    let worst = -1, worstD = -1;
    for (let i = 0; i < this.list.length; i++) {
      const z = this.list[i];
      if (z.placed) continue;                       // mission population is permanent
      if (z.state !== 'dormant' && z.state !== 'idle') continue;
      const d = z.pos.distanceToSquared(p.pos);
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst >= 0 && worstD > 75 * 75) {
      const z = this.list[worst];
      this.list.splice(worst, 1);
      if (z.rig) this._releaseRig(z.rig);
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  _getRig(modelName, tint, scale) {
    const key = modelName + '|' + (tint === null || tint === undefined ? '' : String(tint));
    let pool = this.rigPools.get(key);
    let rig = null;
    if (pool && pool.length) rig = pool.pop();
    if (!rig) {
      rig = new Rig(this.G, modelName, {
        tint: tint, scale: scale, shared: false, bloodSeed: this.G.rng.int(0, 1e6),
      });
      this.G.scene.add(rig.root);
    }
    return rig;
  }

  _releaseRig(rig) {
    if (!rig) return;
    if (rig.root.parent) rig.root.parent.remove(rig.root);
    rig.reset();
    const mat = rig.material;
    if (mat) {
      const ud = mat.userData;
      if (ud) {
        ud.woundCursor = 0; ud.woundCount = 0;
        if (ud.wounds) ud.wounds.length = 0;
      }
      if (mat.uniforms) {
        if (mat.uniforms.uWoundCount) mat.uniforms.uWoundCount.value = 0;
        if (mat.uniforms.uWoundCursor) mat.uniforms.uWoundCursor.value = 0;
        if (mat.uniforms.uDissolve) mat.uniforms.uDissolve.value = 0;
      }
    }
    const key = rig.modelName + '|' + (rig.tint === null || rig.tint === undefined ? '' : String(rig.tint));
    let pool = this.rigPools.get(key);
    if (!pool) { pool = []; this.rigPools.set(key, pool); }
    if (pool.length < 40) pool.push(rig);
    else rig.dispose();
  }

  // -------------------------------------------------------------------------
  _kill(z, dir, opts) {
    if (!z.rig) return;
    const G = this.G;
    const hasPower = !!(opts && typeof opts.power === 'number' && isFinite(opts.power) && opts.power > 0);
    const heavy = !!(opts && (opts.explosion || opts.shotgun || opts.heavy || (hasPower && opts.power > 4)));
    let power = hasPower
      ? opts.power
      : clamp(2.2 + (opts && opts.dmg ? opts.dmg * 0.05 : 0), 2.2, 7);
    // Ordinary rifle hits transfer a short, sagging impulse.  Shotgun and
    // explosive hits keep their larger impulse; Ragdoll applies the hard
    // velocity ceilings to both cases.
    if (!heavy) power = Math.min(power, 2.0);
    _impulse.set(dir ? dir.x : 0, dir ? dir.y : 0, dir ? dir.z : 0);
    if (_impulse.lengthSq() < 1e-6) _impulse.set(0, 0, 1);
    _impulse.normalize().multiplyScalar(power);
    _impulse.y += power * 0.3;
    _at.set(z.pos.x, z.pos.y + 1.1 * z.cfg.scale, z.pos.z);
    if (this.ragdolls.length < 10) {
      const rag = new Ragdoll(G, z.rig, { impulse: _impulse, at: _at, power: 1 });
      this.ragdolls.push({ rag: rag, rig: z.rig, t: 0, z: z });
    } else {
      this._addBody(z.rig, z);
    }
    z.rig = null;
  }

  _addBody(rig, z) {
    this.bodies.push({ rig: rig, t: 0, dissolving: false, dissolveT: 0 });
    if (this.bodies.length > 16) {
      for (let i = 0; i < this.bodies.length; i++) {
        if (!this.bodies[i].dissolving) {
          this.bodies[i].dissolving = true;
          this.bodies[i].dissolveT = 0;
          break;
        }
      }
    }
  }

  _updateRagdolls(dt) {
    for (let i = this.ragdolls.length - 1; i >= 0; i--) {
      const r = this.ragdolls[i];
      r.t += dt;
      r.rag.update(dt);
      if (r.rag.sleeping) {
        this.ragdolls.splice(i, 1);
        this._addBody(r.rig, r.z);
      }
    }
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i];
      b.t += dt;
      if (b.dissolving) {
        b.dissolveT += dt;
        const u = clamp(b.dissolveT / 1.6, 0, 1);
        const mat = b.rig.material;
        if (mat && mat.uniforms && mat.uniforms.uDissolve) mat.uniforms.uDissolve.value = u;
        if (b.dissolveT >= 1.6) {
          this.bodies.splice(i, 1);
          this._releaseRig(b.rig);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // acid
  // -------------------------------------------------------------------------
  _spawnAcid(from, vel) {
    this.acid.push({
      pos: from.clone(), vel: vel.clone(), t: 0, dead: false,
    });
  }

  _updateAcid(dt) {
    const G = this.G, phys = G.physics;
    for (let i = this.acid.length - 1; i >= 0; i--) {
      const a = this.acid[i];
      a.t += dt;
      a.vel.y -= 9.8 * dt;
      let done = false;
      const steps = 2;
      for (let s = 0; s < steps && !done; s++) {
        a.pos.x += a.vel.x * dt / steps;
        a.pos.y += a.vel.y * dt / steps;
        a.pos.z += a.vel.z * dt / steps;
        const p = G.player;
        if (p && p.mode !== 'dead') {
          const dx = p.pos.x - a.pos.x, dy = (p.pos.y + 0.9) - a.pos.y, dz = p.pos.z - a.pos.z;
          if (dx * dx + dy * dy + dz * dz < 0.36) { this._acidHit(a, p); done = true; }
        }
        if (!done && phys) {
          const gy = phys.ground(a.pos.x, a.pos.z);
          if (a.pos.y <= gy + 0.05) { this._acidGround(a); done = true; }
        }
        if (!done && a.t > 4) { this._acidGround(a); done = true; }
      }
      if (done) this.acid.splice(i, 1);
    }

    for (let i = this.acidPools.length - 1; i >= 0; i--) {
      const p = this.acidPools[i];
      p.t -= dt;
      if (p.t <= 0) { this.acidPools.splice(i, 1); continue; }
      const pl = G.player;
      if (pl && pl.mode !== 'dead') {
        const d = Math.hypot(pl.pos.x - p.x, pl.pos.z - p.z);
        if (d < p.r) {
          p.dpsT += dt;
          if (p.dpsT > 0.25) {
            p.dpsT = 0;
            pl.damage(2, p.x, p.z, 'acid');
          }
        }
      }
    }
  }

  _acidHit(a, player) {
    const G = this.G;
    player.damage(7, a.pos.x, a.pos.z, 'acid');
    this._acidPool(a.pos.x, a.pos.z);
    if (G.fx) G.fx.acid(a.pos.x, a.pos.y, a.pos.z, 1.6, 3.0);
    if (G.audio) G.audio.play('acid_hit', { x: a.pos.x, y: a.pos.y, z: a.pos.z, vol: 0.8, rate: 1 });
  }

  _acidGround(a) {
    const G = this.G;
    this._acidPool(a.pos.x, a.pos.z);
    if (G.fx) G.fx.acid(a.pos.x, a.pos.y, a.pos.z, 1.6, 3.0);
    if (G.audio) G.audio.play('acid_hit', { x: a.pos.x, y: a.pos.y, z: a.pos.z, vol: 0.4, rate: 0.8 });
  }

  _acidPool(x, z) {
    const G = this.G;
    const y = G.physics ? G.physics.ground(x, z) : 0;
    this.acidPools.push({ x: x, z: z, y: y, r: 1.6, t: 3.0, dpsT: 0 });
  }

  // -------------------------------------------------------------------------
  // spatial hash + separation
  // -------------------------------------------------------------------------
  _buildHash() {
    const map = this._hash;
    for (let i = 0; i < this._hashUsed.length; i++) {
      const a = map.get(this._hashUsed[i]);
      if (a) a.length = 0;
    }
    this._hashUsed.length = 0;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (z.dead) continue;
      const cx = Math.floor(z.pos.x * HASH_INV) + 256;
      const cz = Math.floor(z.pos.z * HASH_INV) + 256;
      const key = cx * 1024 + cz;
      let arr = map.get(key);
      if (!arr) { arr = []; map.set(key, arr); }
      arr.push(z);
      this._hashUsed.push(key);
    }
  }

  _separation(z) {
    const cx = Math.floor(z.pos.x * HASH_INV) + 256;
    const cz = Math.floor(z.pos.z * HASH_INV) + 256;
    let sx = 0, sz = 0;
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const arr = this._hash.get((cx + di) * 1024 + (cz + dj));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const o = arr[k];
          if (o === z) continue;
          const dx = z.pos.x - o.pos.x, dz = z.pos.z - o.pos.z;
          const d2 = dx * dx + dz * dz;
          const r = Math.max(0.75, z.radius + o.radius);
          if (d2 < r * r && d2 > 1e-6) {
            const d = Math.sqrt(d2);
            const w = (r - d) / r;
            sx += dx / d * w; sz += dz / d * w;
          }
        }
      }
    }
    _sep.set(sx, 0, sz);
    return _sep;
  }

  // -------------------------------------------------------------------------
  // encirclement
  // -------------------------------------------------------------------------
  _assignAttackers() {
    const G = this.G;
    const p = G.player;
    if (!p) return;
    // At most two infected may close in and attack at once.  director.tokens is
    // the *current* attacker count, so it must never be used as the cap.
    let maxAtk = 2;
    if (G.quality === 'low') maxAtk = 1;
    const tok = G.director && G.director.maxTokens;
    if (typeof tok === 'number') maxAtk = Math.min(maxAtk, tok);
    this._maxAttackers = maxAtk;

    const list = this.list;
    for (let i = 0; i < list.length; i++) list[i]._isAttacker = false;

    const cand = this._cand;
    cand.length = 0;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (z.dead) continue;
      if (z.state !== 'chase' && z.state !== 'attack') continue;
      if (z.type === 'spitter' || z.type === 'stalker' || z.type === 'brute') continue;
      const d = z.pos.distanceToSquared(p.pos);
      if (d < 14 * 14) cand.push(z);
    }
    if (cand.length > 1) {
      _sortRef = p.pos;
      cand.sort(_byDist);
    }
    for (let i = 0; i < cand.length && i < maxAtk; i++) cand[i]._isAttacker = true;
  }

  // -------------------------------------------------------------------------
  // attack tokens: at most two infected may start an attack in one second
  // -------------------------------------------------------------------------
  _updateAttackTokens(dt) {
    this._attackTokenT += dt;
    if (this._attackTokenT >= 1) {
      this._attackTokenT -= 1;
      this._attackTokens = this._attackTokenMax;
    }
  }

  _takeAttackToken() {
    if (this._attackTokens <= 0) return false;
    this._attackTokens--;
    return true;
  }

  // -------------------------------------------------------------------------
  // grabs: one per 9 s globally, never while another infected is attacking
  // -------------------------------------------------------------------------
  _updateGrabRules(dt) {
    this._grabCd = Math.max(0, this._grabCd - dt);
    if (this._grabber && (this._grabber.dead || this._grabber.state === 'dead')) this._grabber = null;
  }

  canGrab(z) {
    if (!z || z.dead) return false;
    if (this._grabCd > 0 || this._grabber) return false;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === z || o.dead) continue;
      if (o.state === 'attack') return false;
    }
    return true;
  }

  tryGrab(z) {
    if (!this.canGrab(z)) return false;
    this._grabber = z;
    this._grabCd = 9;
    return true;
  }

  // -------------------------------------------------------------------------
  // flow field (owned here)
  // -------------------------------------------------------------------------
  _updateFlow(dt) {
    const G = this.G, nav = G.nav, p = G.player;
    if (!nav || !p) return;
    this._flowT -= dt;
    const moved = Math.hypot(p.pos.x - this._flowX, p.pos.z - this._flowZ);
    if (this._flowT <= 0 || moved > 1.0) {
      this._flowT = 0.25;
      this._flowX = p.pos.x;
      this._flowZ = p.pos.z;
      nav.flowTo(p.pos.x, p.pos.z);
    }
  }

  // -------------------------------------------------------------------------
  // alert spread
  // -------------------------------------------------------------------------
  _alertNear(z, radius) {
    const list = this.list;
    const r2 = radius * radius;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === z || o.dead) continue;
      if (o.state === 'chase' || o.state === 'attack') continue;
      const dx = o.pos.x - z.pos.x, dz = o.pos.z - z.pos.z;
      if (dx * dx + dz * dz > r2) continue;
      o.alert = 1;
      o.lastSeen.copy(z.lastSeen);
      o.memory = 4.0;
      o._becomeAlert(false);
    }
  }

  _onNoise(e) {
    if (!e) return;
    const G = this.G;
    const r = e.r || 0;
    if (r <= 0) return;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (z.dead || z.state === 'chase' || z.state === 'attack') continue;
      const dx = z.pos.x - e.x, dz = z.pos.z - e.z;
      const d = Math.hypot(dx, dz);
      if (d > r) continue;
      let los = true;
      if (G.physics) {
        los = G.physics.clear(z.pos.x, z.pos.y + 1.4, z.pos.z, e.x, 1.0, e.z);
      }
      if (!los && d > r * 0.6) continue;
      z.alert = Math.max(z.alert, 0.7);
      z.lastSeen.set(e.x, 0, e.z);
      z.memory = 3.0;
      if (z.state === 'dormant' || z.state === 'idle' || z.state === 'wander') {
        z._becomeAlert(false);
      } else if (z.state === 'investigate') {
        z.investigateT = 0;
      }
    }
  }

  // -------------------------------------------------------------------------
  clear() {
    this._grabCd = 0;
    this._grabber = null;
    for (let i = 0; i < this.list.length; i++) {
      const z = this.list[i];
      if (z && z.rig) this._releaseRig(z.rig);
    }
    this.list.length = 0;
    for (let i = 0; i < this.ragdolls.length; i++) this._releaseRig(this.ragdolls[i].rig);
    this.ragdolls.length = 0;
    for (let i = 0; i < this.bodies.length; i++) this._releaseRig(this.bodies[i].rig);
    this.bodies.length = 0;
    this.acid.length = 0;
    this.acidPools.length = 0;
  }

  dispose() {
    if (this._noiseOff) { this._noiseOff(); this._noiseOff = null; }
    for (let i = 0; i < this.list.length; i++) {
      const z = this.list[i];
      if (z.rig) this._releaseRig(z.rig);
    }
    this.list.length = 0;
    for (let i = 0; i < this.ragdolls.length; i++) this._releaseRig(this.ragdolls[i].rig);
    this.ragdolls.length = 0;
    for (let i = 0; i < this.bodies.length; i++) this._releaseRig(this.bodies[i].rig);
    this.bodies.length = 0;
    this.acid.length = 0;
    this.acidPools.length = 0;
    for (const pool of this.rigPools.values()) {
      for (let i = 0; i < pool.length; i++) pool[i].dispose();
    }
    this.rigPools.clear();
  }
}
