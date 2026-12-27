import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, angDamp, angDiff, smoothstep, TAU } from '../core/math.js';
import { Rig } from './rig.js';
import { BossAnim } from './bossAnim.js';

// ---------------------------------------------------------------------------
// THE HARBINGER — final boss.  5.2 m winged mutant, 5200 hp, 3 phases.
// Arena: Meridian Square, centre (0,-58), radius 24.
// ---------------------------------------------------------------------------

const ARENA = { x: 0, z: -58, r: 24 };
// 6500 hp: the demo overrides this with its own value, but the shipped fight
// is the long one.  4200 died in 40 s.
const BOSS_HP = 6500;
const PHASE_AT = [0.66, 0.33];

const ATK = {
  claw:    { windup: 0.85, active: 0.30, recover: 0.60, range: 6.5,  dmg: 24, cooldown: 1.4, kind: 'melee' },
  slam:    { windup: 0.95, active: 0.25, recover: 1.10, range: 8.0,  dmg: 30, cooldown: 2.6, kind: 'slam' },
  tail:    { windup: 0.85, active: 0.45, recover: 0.80, range: 9.0,  dmg: 24, cooldown: 2.2, kind: 'melee' },
  gust:    { windup: 0.85, active: 0.60, recover: 0.90, range: 15.0, dmg: 8,  cooldown: 3.2, kind: 'gust' },
  charge:  { windup: 1.00, active: 1.30, recover: 1.40, range: 34.0, dmg: 34, cooldown: 4.5, kind: 'charge' },
  leap:    { windup: 0.85, active: 1.10, recover: 1.00, range: 20.0, dmg: 28, cooldown: 3.8, kind: 'leap' },
  dive:    { windup: 1.30, active: 1.50, recover: 1.20, range: 44.0, dmg: 32, cooldown: 5.5, kind: 'dive' },
  breath:  { windup: 1.00, active: 2.20, recover: 1.20, range: 24.0, dmg: 18, cooldown: 4.8, kind: 'breath' },
  bomb:    { windup: 0.95, active: 1.70, recover: 1.00, range: 38.0, dmg: 20, cooldown: 4.2, kind: 'bomb' },
  screech: { windup: 1.20, active: 0.40, recover: 1.00, range: 60.0, dmg: 0,  cooldown: 9.0, kind: 'screech' },
  roar:    { windup: 0.85, active: 0.60, recover: 1.00, range: 60.0, dmg: 0,  cooldown: 99,  kind: 'roar' },
};

// Forced dive: in phases 2/3, once diveT exceeds this and the player is not
// point-blank, the boss dives whether or not 'dive' rolled into the option list.
// diveT is only zeroed in onActive (when the dive actually launches), so a dive
// interrupted by a stagger is retried as soon as the boss may attack again.
const DIVE_FORCE_T = 9;

const INTRO_KEYS = [
  { t: 0.0, x: 0, y: 24, z: -120 },
  { t: 1.0, x: 0, y: 20, z: -106 },
  { t: 2.2, x: 0, y: 7, z: -82 },
  { t: 3.0, x: -18, y: 9, z: -72 },
  { t: 3.8, x: -23, y: 11, z: -54 },
  { t: 4.6, x: -9, y: 9, z: -38 },
  { t: 5.2, x: 5, y: 4, z: -47 },
  { t: 5.6, x: 0, y: 0, z: -58 },
  { t: 6.0, x: 0, y: 0, z: -58 },
];

function sampleIntro(t, out) {
  const K = INTRO_KEYS;
  if (t <= K[0].t) { out.set(K[0].x, K[0].y, K[0].z); return out; }
  for (let i = 0; i < K.length - 1; i++) {
    if (t <= K[i + 1].t) {
      const u = (t - K[i].t) / (K[i + 1].t - K[i].t);
      const e = smoothstep(0, 1, u);
      out.set(lerp(K[i].x, K[i + 1].x, e), lerp(K[i].y, K[i + 1].y, e), lerp(K[i].z, K[i + 1].z, e));
      return out;
    }
  }
  const L = K[K.length - 1];
  out.set(L.x, L.y, L.z);
  return out;
}

function easeOut(t) { return 1 - (1 - t) * (1 - t); }
function easeIn(t) { return t * t; }

// ---------------------------------------------------------------------------
// ray / capsule
// ---------------------------------------------------------------------------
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

function rayCapsule(ox, oy, oz, dx, dy, dz, a, b, r) {
  let best = null;
  const t1 = raySphere(ox, oy, oz, dx, dy, dz, a.x, a.y, a.z, r);
  if (t1 !== null) best = t1;
  const t2 = raySphere(ox, oy, oz, dx, dy, dz, b.x, b.y, b.z, r);
  if (t2 !== null && (best === null || t2 < best)) best = t2;
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const L2 = abx * abx + aby * aby + abz * abz;
  if (L2 > 1e-10) {
    const L = Math.sqrt(L2);
    const ux = abx / L, uy = aby / L, uz = abz / L;
    const wx = ox - a.x, wy = oy - a.y, wz = oz - a.z;
    const P = wx * ux + wy * uy + wz * uz;
    const Q = dx * ux + dy * uy + dz * uz;
    const B = 2 * (wx * dx + wy * dy + wz * dz);
    const C = wx * wx + wy * wy + wz * wz;
    const A2 = 1 - Q * Q;
    const B2 = B - 2 * P * Q;
    const C2 = C - P * P - r * r;
    let t = null;
    if (Math.abs(A2) < 1e-8) {
      if (Math.abs(B2) > 1e-8) {
        const tt = -C2 / B2;
        if (tt >= 0) t = tt;
      }
    } else {
      const disc = B2 * B2 - 4 * A2 * C2;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        let tA = (-B2 - sq) / (2 * A2);
        let tB = (-B2 + sq) / (2 * A2);
        if (tA > tB) { const tmp = tA; tA = tB; tB = tmp; }
        if (tA >= 0) t = tA;
        else if (tB >= 0) t = tB;
      }
    }
    if (t !== null) {
      const proj = P + t * Q;
      if (proj >= 0 && proj <= L) {
        if (best === null || t < best) best = t;
      }
    }
  }
  return best;
}

// sweep a capsule from a to b against the player's vertical capsule
function sweepPlayer(player, a, b, radius) {
  if (!player) return false;
  const p = player.pos;
  const crouch = player.crouch ? 0.5 : 0;
  const y0 = p.y + 0.3, y1 = p.y + 1.6 - crouch;
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const z = a.z + (b.z - a.z) * t;
    const cy = clamp(y, y0, y1);
    const dx = x - p.x, dy = y - cy, dz = z - p.z;
    if (dx * dx + dy * dy + dz * dz < radius * radius) return true;
  }
  return false;
}

function trauma(G, amount) {
  const c = G.camCtl;
  if (!c) return;
  if (typeof c.addTrauma === 'function') c.addTrauma(amount);
  else if (typeof c.trauma === 'number') c.trauma = Math.min(1, c.trauma + amount);
  else if (c.trauma && typeof c.trauma.add === 'function') c.trauma.add(amount);
}

// ---------------------------------------------------------------------------
// hit capsule template (bones are resolved to world each frame)
// ---------------------------------------------------------------------------
const CAP_DEFS = [
  { a: 'hips', b: 'neck', r: 0.62, part: 'body', mult: 1.0 },
  { a: 'chest', b: 'neck', r: 0.55, part: 'body', mult: 1.0 },
  { a: 'upperArmL', b: 'forearmL', r: 0.24, part: 'arm', mult: 0.9 },
  { a: 'forearmL', b: 'handL', r: 0.20, part: 'arm', mult: 0.9 },
  { a: 'upperArmR', b: 'forearmR', r: 0.24, part: 'arm', mult: 0.9 },
  { a: 'forearmR', b: 'handR', r: 0.20, part: 'arm', mult: 0.9 },
  { a: 'thighL', b: 'shinL', r: 0.30, part: 'leg', mult: 0.9 },
  { a: 'shinL', b: 'footL', r: 0.24, part: 'leg', mult: 0.9 },
  { a: 'thighR', b: 'shinR', r: 0.30, part: 'leg', mult: 0.9 },
  { a: 'shinR', b: 'footR', r: 0.24, part: 'leg', mult: 0.9 },
  { a: 'wing1L', b: 'wing2L', r: 0.28, part: 'wing', mult: 0.7 },
  { a: 'wing2L', b: 'wing3L', r: 0.24, part: 'wing', mult: 0.7 },
  { a: 'wing3L', b: 'wingAL', r: 0.20, part: 'wing', mult: 0.7 },
  { a: 'wing1R', b: 'wing2R', r: 0.28, part: 'wing', mult: 0.7 },
  { a: 'wing2R', b: 'wing3R', r: 0.24, part: 'wing', mult: 0.7 },
  { a: 'wing3R', b: 'wingAR', r: 0.20, part: 'wing', mult: 0.7 },
  { a: 'tail1', b: 'tail2', r: 0.24, part: 'tail', mult: 0.8 },
  { a: 'tail2', b: 'tail3', r: 0.20, part: 'tail', mult: 0.8 },
  { a: 'tail3', b: 'tail4', r: 0.16, part: 'tail', mult: 0.8 },
];

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();

export class Boss {
  constructor(G) {
    this.G = G;
    this.rig = new Rig(G, 'boss', { lodBias: 0.6, shared: false });
    this.rig.root.visible = false;
    this.rig.root.rotation.order = 'YXZ';
    G.scene.add(this.rig.root);
    this.anim = new BossAnim(this.rig, G);

    this.pos = new THREE.Vector3(0, 0, -58);
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.hp = BOSS_HP;
    this.maxHp = BOSS_HP;
    this.phase = 1;
    this.state = 'hidden';
    this.active = false;
    this.invulnerable = true;
    this.time = 0;
    this.stateT = 0;
    this.action = 'none';
    this.actionT = 0;
    this.actionPhase = 'none';
    this.attack = null;
    this.attackCooldown = 1.5;
    this.cooldowns = Object.create(null);
    this.clawSide = 'R';
    this.wingDamage = 0;
    this.wingMax = 900;
    this.flying = false;
    this.grounded = true;
    this.deathT = -1;
    this.hurt = 0;
    this.heartExposed = false;
    this.playerDist = 99;
    this.speed = 4.5;
    this.turnRate = 2.2;
    this.preferredRange = 7.5;
    this.capCount = 0;
    this._hitPlayer = false;
    this._prevHand = new THREE.Vector3();
    this._prevTail = new THREE.Vector3();
    this._leapStarted = false;
    this._diveStarted = false;
    this._diveTarget = new THREE.Vector3();
    this._breathTick = 0;
    this._introFlags = 0;
    this._mercyT = 0;
    this.landedT = 0;
    this.windupCue = 0;
    this._ctx = {
      dt: 0, time: 0, state: 'hidden', action: 'none', actionT: 0, phase: 1,
      speed: 0, grounded: true, flying: false, stun: 0, hurt: 0, deathT: -1,
      lookTarget: null, glow: 1,
      lean: 0, roll: 0, twist: 0, rear: 0, crouch: 0, jaw: 0.12,
      tailSwing: 0, tailLift: 0,
      wingSpread: 0.15, wingFold: 0.85, wingFlap: 0, wingSweep: 0, wingFan: 0.2, wingTwist: 0, flapRate: 0,
      armL: null, armR: null,
    };
    this._armL = { x: 0.95, y: -1.15, z: 0.25, claw: 0.2 };
    this._armR = { x: -0.95, y: -1.15, z: 0.25, claw: 0.2 };
    this._ctx.armL = this._armL;
    this._ctx.armR = this._armR;

    this._staggerT = 0;
    // Seconds since the last dive. Phases 2/3 force a dive once this passes
    // DIVE_FORCE_T (see chooseAttack), so the boss cannot stay grounded.
    this.diveT = 4;
    this.shockwaves = [];
    this.bombs = [];
    this.caps = [];
    for (let i = 0; i < CAP_DEFS.length + 2; i++) {
      this.caps.push({ a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.3, part: 'body', mult: 1, active: false });
    }

    this.anim.onFootfall = (side, p, strength) => this.onFootfall(side, p, strength);
    this.anim.onWingBeat = (strength) => this.onWingBeat(strength);

    // The bot (and the HUD) need the wind-up before it happens: attacks are
    // chosen inside updateCombat(), so the cue is latched here, once per
    // attack, and consumed by whoever is watching.
    this._windupQueued = null;

    this.rig.solve();
    this.updateHitCapsules();
  }

  // -------------------------------------------------------------------------
  start() {
    if (this.active) return;
    this.active = true;
    this.invulnerable = true;
    this.state = 'intro';
    this.stateT = 0;
    this._introFlags = 0;
    this.rig.root.visible = true;
    this.pos.set(0, 24, -120);
    this.vel.set(0, 0, 0);
    this.yaw = 0;
    this.flying = true;
    this.grounded = false;
    this.hp = this.maxHp;
    this.phase = 1;
    this.deathT = -1;
    const G = this.G;
    G.audio.play('wind', { x: 0, y: 8, z: -70, vol: 1, loop: true });
    G.audio.play('boss_roar', { x: 0, y: 6, z: -80, vol: 0.55, delay: 0.8 });
    G.audio.music('boss');
    G.events.emit('bossStart', {});
  }

  // -------------------------------------------------------------------------
  update(dt) {
    if (this.state === 'hidden') return;
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 1 / 30) dt = 1 / 30;
    this.time += dt;
    this.stateT += dt;
    this.hurt = Math.max(0, this.hurt - dt * 2.2);
    this._mercyT = Math.max(0, this._mercyT - dt);
    this.windupCue = Math.max(0, this.windupCue - dt);
    if (this.landedT > 0) this.landedT = Math.min(2.0, this.landedT + dt);
    // Dive clock: only runs while the fight is live (combat/stagger/stun).
    if (this.state === 'combat' || this.state === 'stagger' || this.state === 'stun') this.diveT += dt;

    // root transform before anim (anim reads root position for foot planting)
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.y = this.yaw;
    this.rig.root.rotation.x = 0;

    if (this.state === 'intro') this.updateIntro(dt);
    else if (this.state === 'death') this.updateDeath(dt);
    else this.updateCombat(dt);

    // A wind-up that was latched this frame is published after the state
    // machine has run, so the cue always carries the real attack data.
    if (this._windupQueued) {
      const q = this._windupQueued;
      this._windupQueued = null;
      this.windupCue = 1;
      this.G.events.emit('bossWindup', q);
    }

    this.updateAnim(dt);

    // death root fall
    if (this.state === 'death') {
      const fall = smoothstep(0.4, 2.2, this.deathT);
      this.rig.root.rotation.x = fall * 1.35;
      this.rig.root.position.y -= fall * 0.7;
    }

    this.updateHitCapsules();
    if (this.state === 'combat' || this.state === 'stun') this.updateHitTests(dt);
    this.updateFx(dt);
  }

  // -------------------------------------------------------------------------
  // INTRO
  // -------------------------------------------------------------------------
  updateIntro(dt) {
    const G = this.G;
    const t = this.stateT;
    sampleIntro(t, _v1);
    this.pos.copy(_v1);
    // yaw from path tangent
    sampleIntro(t + 0.06, _v2);
    _v2.sub(_v1);
    if (_v2.lengthSq() > 1e-6) {
      const ty = Math.atan2(_v2.x, _v2.z);
      this.yaw = angDamp(this.yaw, ty, 4.5, dt);
    }
    if (t > 5.25 && G.player) {
      const dx = G.player.pos.x - this.pos.x, dz = G.player.pos.z - this.pos.z;
      this.yaw = angDamp(this.yaw, Math.atan2(dx, dz), 3.0, dt);
    }
    this.flying = t < 5.55;
    this.grounded = false;

    // scripted beats
    if (t > 0.05 && !(this._introFlags & 1)) {
      this._introFlags |= 1;
      G.fx.dust(0, 0.5, -70, 6);
      G.fx.dust(-10, 0.5, -78, 4);
      G.fx.dust(10, 0.5, -78, 4);
    }
    if (t > 1.0 && !(this._introFlags & 2)) {
      this._introFlags |= 2;
      G.audio.play('boss_wing', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 1, rate: 0.8 });
      G.audio.play('boss_wing', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 0.8, rate: 0.7, delay: 0.35 });
    }
    if (t > 2.2 && !(this._introFlags & 4)) {
      this._introFlags |= 4;
      G.audio.play('boss_screech', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 1 });
      G.gfx.flash = Math.max(G.gfx.flash || 0, 0.5);
    }
    if (t > 3.0 && !(this._introFlags & 8)) {
      this._introFlags |= 8;
      G.audio.play('boss_wing', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 1, rate: 0.9 });
    }
    if (t > 5.55 && !(this._introFlags & 16)) {
      this._introFlags |= 16;
      this.flying = false;
      this.grounded = true;
      this.pos.y = G.physics.ground(this.pos.x, this.pos.z);
      G.fx.debris('concrete', this.pos.x, this.pos.y + 0.4, this.pos.z, 26, 12);
      G.fx.dust(this.pos.x, this.pos.y + 0.5, this.pos.z, 8);
      trauma(G, 0.9);
      G.gfx.flash = 1;
      G.audio.play('boss_roar', { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, vol: 1 });
      G.audio.play('thunder1', { x: this.pos.x, y: 20, z: this.pos.z, vol: 0.8 });
    }
    if (t > 5.7 && !(this._introFlags & 32)) {
      this._introFlags |= 32;
      G.gfx.flash = 1;
      G.events.emit('message', { text: 'THE HARBINGER', sub: 'It has been waiting for you', time: 4 });
    }
    if (t >= 6.0) this.endIntro();
  }

  endIntro() {
    this.state = 'combat';
    this.stateT = 0;
    this.invulnerable = false;
    this.flying = false;
    this.grounded = true;
    // The fight proper starts here: no attack for a beat, and the director is
    // told to open the add clock (first add 8 s in, never during the intro).
    this.attackCooldown = 1.6;
    this.action = 'none';
    this.actionPhase = 'none';
    this.attack = null;
    const G = this.G;
    if (G.director && typeof G.director.onBossIntroEnd === 'function') G.director.onBossIntroEnd();
  }

  // True while the boss is still flying in / landing: nothing may be spawned
  // into the arena and the player is not expected to fight yet.
  get introActive() {
    return this.active && this.state === 'intro';
  }

  // -------------------------------------------------------------------------
  // COMBAT
  // -------------------------------------------------------------------------
  updateCombat(dt) {
    const G = this.G;
    const player = G.player;
    if (!player) return;
    const pp = player.pos;
    const dx = pp.x - this.pos.x, dz = pp.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    this.playerDist = dist;
    const desiredYaw = Math.atan2(dx, dz);
    const turn = this.turnRate * (this.flying ? 0.55 : 1) * (1 + (this.phase - 1) * 0.25);
    this.yaw = angDamp(this.yaw, desiredYaw, turn, dt);

    // Staggered / stunned: no attacks, no locomotion, just recover.  update()
    // routes these two states here, so they must not run the combat branch.
    if (this.state === 'stagger' || this.state === 'stun') {
      this._staggerT = Math.max(0, (this._staggerT || 0) - dt);
      this.vel.x = damp(this.vel.x, 0, 7, dt);
      this.vel.z = damp(this.vel.z, 0, 7, dt);
      if (this._staggerT <= 0) {
        this.state = 'combat';
        this.stateT = 0;
        this.attackCooldown = 0.7;
        this.action = 'none';
        this.actionPhase = 'none';
        this.attack = null;
      }
      this.integrate(dt);
      this.updateShockwaves(dt);
      this.updateBombs(dt);
      return;
    }

    if (this.action === 'none' || !this.attack) {
      if (this.action !== 'none') { this.action = 'none'; this.actionPhase = 'none'; }
      if (dist > this.preferredRange) this.moveToward(pp, dt);
      else {
        this.vel.x = damp(this.vel.x, 0, 6, dt);
        this.vel.z = damp(this.vel.z, 0, 6, dt);
      }
      this.attackCooldown -= dt;
      if (this.attackCooldown <= 0) this.chooseAttack(dist);
    } else {
      const a = this.attack;
      this.actionT += dt;
      if (this.actionPhase === 'windup' && this.actionT >= a.windup) {
        this.actionPhase = 'active';
        this.onActive();
      } else if (this.actionPhase === 'active' && this.actionT >= a.windup + a.active) {
        this.actionPhase = 'recover';
      } else if (this.actionPhase === 'recover' && this.actionT >= a.windup + a.active + a.recover) {
        this.endAttack();
      }
      // endAttack() nulls this.attack; only drive the action while it exists.
      if (this.attack) this.updateAction(dt, dist);
    }
    this.integrate(dt);
    this.updateShockwaves(dt);
    this.updateBombs(dt);
    this.pushPlayer();
  }

  moveToward(target, dt) {
    const dx = target.x - this.pos.x, dz = target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.01) return;
    const sp = this.speed * (1 + (this.phase - 1) * 0.22);
    this.vel.x = damp(this.vel.x, dx / d * sp, 4, dt);
    this.vel.z = damp(this.vel.z, dz / d * sp, 4, dt);
  }

  integrate(dt) {
    const G = this.G;
    if (this.flying) {
      const res = G.physics.moveCapsule(this.pos, this.vel, 1.2, 5.0, dt, 0.6);
      this.grounded = res.grounded;
    } else {
      this.vel.y -= 26 * dt;
      if (this.grounded && this.vel.y < 0) this.vel.y = -1;
      const res = G.physics.moveCapsule(this.pos, this.vel, 1.2, 5.0, dt, 0.6);
      this.grounded = res.grounded;
    }
    const dx = this.pos.x - ARENA.x, dz = this.pos.z - ARENA.z;
    const d = Math.hypot(dx, dz);
    if (d > ARENA.r) {
      this.pos.x = ARENA.x + dx / d * ARENA.r;
      this.pos.z = ARENA.z + dz / d * ARENA.r;
    }
    this.pos.x = clamp(this.pos.x, -60, 60);
    this.pos.z = clamp(this.pos.z, -84, 82);
  }

  pushPlayer() {
    const p = this.G.player;
    if (!p) return;
    const dx = p.pos.x - this.pos.x, dz = p.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.7 && Math.abs(p.pos.y - this.pos.y) < 4.5 && d > 1e-4) {
      const push = (1.7 - d);
      p.pos.x += dx / d * push;
      p.pos.z += dz / d * push;
    }
  }

  // -------------------------------------------------------------------------
  // attack selection
  // -------------------------------------------------------------------------
  chooseAttack(dist) {
    const G = this.G;
    const rng = G.rng;
    const phase = this.phase;
    // Forced dive (no rng drawn): once the clock runs out in phase 2/3 and the
    // player is not on top of him, the Harbinger takes off. diveT is only
    // zeroed in onActive, when the dive really launches, so an interrupted dive
    // is retried on the very next attack window.
    if (phase >= 2 && this.diveT > DIVE_FORCE_T && dist > 5) {
      this.startAttack('dive');
      return;
    }
    const opts = [];
    // Phase 1 is a ground fight: claws, tail sweeps, slams and leaps only.
    // Phase 2 takes off (dives, acid bombs, gusts). Phase 3 is the rage: the
    // same moves, faster, with the heart exposed for double damage.
    if (phase === 1) {
      if (dist < 6.5) { opts.push('claw', 'claw', 'slam', 'tail'); }
      else if (dist < 10) { opts.push('slam', 'tail', 'claw', 'leap'); }
      else if (dist < 18) { opts.push('leap', 'claw', 'slam'); }
      else { opts.push('leap', 'charge', 'slam'); }
    } else if (phase === 2) {
      if (dist < 6.5) { opts.push('claw', 'slam', 'tail'); }
      else if (dist < 10) { opts.push('slam', 'gust', 'claw'); }
      else if (dist < 18) { opts.push('charge', 'leap', 'gust', 'bomb'); }
      else { opts.push('dive', 'bomb', 'breath', 'charge'); }
    } else {
      if (dist < 6.5) { opts.push('claw', 'claw', 'slam', 'tail'); }
      else if (dist < 10) { opts.push('slam', 'tail', 'gust', 'claw'); }
      else if (dist < 18) { opts.push('charge', 'leap', 'bomb', 'gust'); }
      else { opts.push('dive', 'breath', 'bomb', 'charge'); }
    }
    const valid = [];
    for (let i = 0; i < opts.length; i++) {
      const id = opts[i];
      if ((this.cooldowns[id] || 0) <= 0) valid.push(id);
    }
    const id = valid.length ? rng.pick(valid) : 'claw';
    this.startAttack(id);
  }

  startAttack(id) {
    if (this.state === 'hidden' || this.state === 'intro' || this.state === 'death' ||
        this.state === 'stagger' || this.state === 'stun') return;
    if (!ATK[id]) return;
    this.attack = ATK[id];
    this.action = id;
    this.actionT = 0;
    this.actionPhase = 'windup';
    this._hitPlayer = false;
    this._prevHand.set(0, 0, 0);
    this._prevTail.set(0, 0, 0);
    this._leapStarted = false;
    this._diveStarted = false;
    this._breathTick = 0;
    if (id === 'claw') this.clawSide = this.clawSide === 'L' ? 'R' : 'L';
    const G = this.G;
    // Latched and published from update(): the bot reads this cue in the same
    // frame the wind-up begins, which is what its dodge roll keys off.
    this._windupQueued = { action: id, kind: ATK[id].kind, windup: ATK[id].windup, active: ATK[id].active };
    if (id === 'charge') G.audio.play('boss_roar', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 0.7, rate: 1.2 });
    if (id === 'dive') G.audio.play('boss_screech', { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, vol: 1 });
    if (id === 'breath') G.audio.play('spitter_gurgle', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 0.9, rate: 0.6 });
    if (id === 'screech') G.audio.play('boss_screech', { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, vol: 1 });
    if (id === 'roar') G.audio.play('boss_roar', { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, vol: 1 });
  }

  onActive() {
    const G = this.G;
    const id = this.action;
    if (id === 'slam') {
      this.shockwave(18, this.attack.dmg, 0.8);
      G.fx.debris('concrete', this.pos.x, this.pos.y + 0.3, this.pos.z, 18, 9);
    } else if (id === 'leap') {
      this._leapStarted = true;
      this.flying = true;
      const target = G.player.pos;
      const dx = target.x - this.pos.x, dz = target.z - this.pos.z;
      const T = 0.95;
      this.vel.x = dx / T;
      this.vel.z = dz / T;
      this.vel.y = 9.5;
      G.audio.play('boss_wing', { x: this.pos.x, y: this.pos.y, z: this.pos.z, vol: 1, rate: 1.1 });
      } else if (id === 'dive') {
      // The dive is aimed where the player stands right now: the mark goes
      // down there and the first active frame launches the boss at that
      // point, so running away is the dodge. This is the moment the dive
      // really happens, so the forced-dive clock restarts here (not in
      // startAttack) — a staggered dive is retried immediately.
      this.flying = true;
      this.diveT = 0;
      const p = G.player.pos;
      this._diveTarget.copy(p);
      G.fx.decal('scorch', p.x, G.physics.ground(p.x, p.z) + 0.03, p.z, 0, 1, 0, 5);
      G.audio.play('boss_screech', { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, vol: 1, rate: 1.3 });
    } else if (id === 'bomb') {
      this.flying = true;
      this.vel.y = 8;
      for (let i = 0; i < 3; i++) {
        const p = G.player.pos;
        const a = G.rngFx.range(0, TAU);
        const r = G.rngFx.range(0, 5);
        this.bombs.push({
          x: this.pos.x + Math.sin(a) * 1.5, y: this.pos.y + 4, z: this.pos.z + Math.cos(a) * 1.5,
          vx: (p.x + Math.sin(a) * r - this.pos.x) * 0.55,
          vy: G.rngFx.range(2, 5),
          vz: (p.z + Math.cos(a) * r - this.pos.z) * 0.55,
          t: 0,
        });
      }
      G.audio.play('acid_spit', { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, vol: 1, rate: 0.7 });
    } else if (id === 'screech') {
      this.summon();
    } else if (id === 'roar') {
      this.shockwave(14, 0, 0.9);
      G.gfx.flash = Math.max(G.gfx.flash || 0, 0.7);
      G.audio.play('boss_roar', { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, vol: 1 });
    } else if (id === 'gust') {
      G.audio.play('boss_wing', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 1, rate: 0.7 });
    } else if (id === 'breath') {
      G.audio.play('acid_spit', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 1, rate: 0.8 });
    }
  }

  endAttack() {
    const id = this.action;
    const a = this.attack;
    if (a) this.cooldowns[id] = a.cooldown * (1 - 0.15 * (this.phase - 1));
    this.attackCooldown = 0.35 + this.G.rng.range(0, 0.5);
    this.action = 'none';
    this.actionPhase = 'none';
    this.attack = null;
    this.flying = false;
    this.vel.y = Math.min(this.vel.y, 0);
  }

  // -------------------------------------------------------------------------
  // per-attack behaviour
  // -------------------------------------------------------------------------
  updateAction(dt, dist) {
    const G = this.G;
    const a = this.attack;
    if (!a) return;
    const kind = a.kind;
    // default: brake
    if (kind !== 'charge' && kind !== 'leap' && kind !== 'dive' && kind !== 'bomb') {
      this.vel.x = damp(this.vel.x, 0, 8, dt);
      this.vel.z = damp(this.vel.z, 0, 8, dt);
    }
    switch (kind) {
      case 'charge': this.updateCharge(dt); break;
      case 'leap': this.updateLeap(dt); break;
      case 'dive': this.updateDive(dt); break;
      case 'bomb': this.updateBomb(dt); break;
      case 'breath': this.updateBreath(dt); break;
      case 'gust': this.updateGust(dt); break;
      case 'slam': this.updateSlam(dt); break;
      default: break;
    }
  }

  updateCharge(dt) {
    const G = this.G;
    const a = this.attack;
    if (this.actionPhase === 'active') {
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      this.vel.x = fx * 13;
      this.vel.z = fz * 13;
      if (!this._hitPlayer) {
        const p = G.player.pos;
        const dx = p.x - this.pos.x, dz = p.z - this.pos.z;
        if (Math.hypot(dx, dz) < 2.6 && Math.abs(p.y - this.pos.y) < 4.5) {
          this._hitPlayer = true;
          this.damagePlayer(a.dmg, fx, fz, 'charge');
        }
      }
      this.breakProps(fx, fz);
      if (G.frame % 3 === 0) G.fx.dust(this.pos.x - fx * 2, this.pos.y + 0.4, this.pos.z - fz * 2, 2);
    }
  }

  breakProps(fx, fz) {
    const G = this.G;
    const ox = this.pos.x + fx * 2.5, oy = this.pos.y + 2.0, oz = this.pos.z + fz * 2.5;
    const hit = G.physics.raycast(ox, oy, oz, fx, 0, fz, 4.0, { sight: false });
    if (hit && hit.tag) {
      G.props.damage(hit.tag, 200, hit.x, hit.y, hit.z, fx, 0, fz);
      G.fx.debris('wood', hit.x, hit.y, hit.z, 8, 6);
      G.audio.play('wood_break', { x: hit.x, y: hit.y, z: hit.z, vol: 0.8 });
    } else if (hit && hit.mat && hit.mat !== 'asphalt' && hit.mat !== 'concrete') {
      G.fx.impact(hit.mat, hit.x, hit.y, hit.z, -fx, 0, -fz);
    }
  }

  updateLeap(dt) {
    const G = this.G;
    if (this.actionPhase === 'active') {
      this.vel.y -= 22 * dt;
      const gy = G.physics.ground(this.pos.x, this.pos.z);
      if (this.pos.y <= gy + 0.05 && this.vel.y < 0) {
        this.flying = false;
        this.pos.y = gy;
        this.vel.y = 0;
        this.landedT = 0.001;
        this.shockwave(8, this.attack.dmg, 0.7);
        G.fx.debris('concrete', this.pos.x, this.pos.y + 0.3, this.pos.z, 12, 7);
        this.actionPhase = 'recover';
        this.actionT = this.attack.windup + this.attack.active;
      }
    }
  }

  updateDive(dt) {
    const G = this.G;
    const a = this.attack;
    if (this.actionPhase === 'windup') {
      // It is on the ground when the wind-up starts: lift off for real.
      this.flying = true;
      this.vel.y = damp(this.vel.y, 7, 4, dt);
      this.vel.x = damp(this.vel.x, 0, 3, dt);
      this.vel.z = damp(this.vel.z, 0, 3, dt);
    } else if (this.actionPhase === 'active') {
      if (!this._diveStarted) {
        this._diveStarted = true;
        const t = this._diveTarget;
        const gy = G.physics.ground(t.x, t.z);
        const h = Math.max(0, this.pos.y - gy);
        const T = clamp(h / 16, 0.55, 1.4);
        const dx = t.x - this.pos.x, dz = t.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 1e-4) {
          const sp = Math.min(28, d / T);
          this.vel.x = dx / d * sp;
          this.vel.z = dz / d * sp;
        } else {
          this.vel.x = 0;
          this.vel.z = 0;
        }
        this.vel.y = -h / T;
      }
      if (!this._hitPlayer) {
        const p = G.player.pos;
        const dx = p.x - this.pos.x, dz = p.z - this.pos.z;
        if (Math.hypot(dx, dz) < 3.0 && Math.abs(p.y - this.pos.y) < 5) {
          this._hitPlayer = true;
          this.damagePlayer(a.dmg, this.vel.x, this.vel.z, 'dive');
        }
      }
      const gy = G.physics.ground(this.pos.x, this.pos.z);
      if (this.pos.y <= gy + 0.05) {
        this.flying = false;
        this.grounded = true;
        this.pos.y = gy;
        this.vel.set(0, 0, 0);
        this.landedT = 0.001;
        // The impact ring is half the direct hit.
        this.shockwave(14, a.dmg * 0.5, 0.9);
        G.fx.debris('concrete', this.pos.x, this.pos.y + 0.3, this.pos.z, 20, 10);
        trauma(G, 0.7);
        this.actionPhase = 'recover';
        this.actionT = a.windup + a.active;
      }
    }
  }

  updateBomb(dt) {
    const G = this.G;
    if (this.actionPhase === 'windup') {
      this.vel.y = damp(this.vel.y, 6, 4, dt);
    } else if (this.actionPhase === 'active') {
      this.vel.y = damp(this.vel.y, 1.5, 3, dt);
      this.vel.x = damp(this.vel.x, 0, 3, dt);
      this.vel.z = damp(this.vel.z, 0, 3, dt);
    }
  }

  updateBreath(dt) {
    const G = this.G;
    const a = this.attack;
    if (this.actionPhase !== 'active') return;
    this._breathTick += dt;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const sweep = Math.sin((this.actionT - a.windup) * 2.2) * 0.5;
    const cy = Math.cos(sweep), sy = Math.sin(sweep);
    const dx = fx * cy + fz * sy, dz = -fx * sy + fz * cy;
    const ox = this.pos.x + dx * 2.0, oy = this.pos.y + 3.4, oz = this.pos.z + dz * 2.0;
    if (G.frame % 2 === 0) {
      G.fx.acid(ox, oy, oz, dx, -0.12, dz, 1.4);
      G.fx.acid(ox + dx * 3, oy - 0.4, oz + dz * 3, dx, -0.2, dz, 1.1);
    }
    if (this._breathTick > 0.22) {
      this._breathTick = 0;
      const p = G.player.pos;
      const px = p.x - this.pos.x, pz = p.z - this.pos.z;
      const pd = Math.hypot(px, pz);
      if (pd < a.range && pd > 0.1) {
        const dot = (px / pd) * dx + (pz / pd) * dz;
        if (dot > 0.86) {
          this.damagePlayer(a.dmg * 0.5, dx, dz, 'breath');
          G.fx.acid(p.x, p.y + 1, p.z, dx, 0.2, dz, 1.2);
        }
      }
    }
    // burning pools
    if (G.frame % 24 === 0) {
      const gx = this.pos.x + dx * 9, gz = this.pos.z + dz * 9;
      G.fx.fire({ x: gx, y: G.physics.ground(gx, gz) + 0.1, z: gz, size: 2.2 });
    }
  }

  updateGust(dt) {
    const G = this.G;
    const a = this.attack;
    if (this.actionPhase !== 'active') return;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const p = G.player.pos;
    const px = p.x - this.pos.x, pz = p.z - this.pos.z;
    const pd = Math.hypot(px, pz);
    if (pd < a.range && pd > 0.1) {
      const dot = (px / pd) * fx + (pz / pd) * fz;
      if (dot > 0.5) {
        const force = (1 - pd / a.range) * 16;
        if (G.player.vel) {
          G.player.vel.x += fx * force * dt * 6;
          G.player.vel.z += fz * force * dt * 6;
          G.player.vel.y += force * dt * 2;
        }
        if (!this._hitPlayer) {
          this._hitPlayer = true;
          this.damagePlayer(a.dmg, fx, fz, 'gust');
        }
      }
    }
    if (G.frame % 3 === 0) {
      G.fx.dust(this.pos.x + fx * 4, this.pos.y + 0.5, this.pos.z + fz * 4, 2.5);
      G.fx.debris('dirt', this.pos.x + fx * 3, this.pos.y + 0.3, this.pos.z + fz * 3, 3, 5);
    }
  }

  updateSlam(dt) {
    // shockwave spawned in onActive; nothing per-frame
  }

  summon() {
    const G = this.G;
    const n = 4 + Math.floor(G.rng.range(0, 3));
    for (let i = 0; i < n; i++) {
      const a = G.rng.range(0, TAU);
      const r = G.rng.range(19, 23);
      const x = ARENA.x + Math.sin(a) * r;
      const z = ARENA.z + Math.cos(a) * r;
      const type = G.rng.chance(0.5) ? 'runner' : 'walker_m';
      G.zombies.spawn(type, x, z, { yaw: Math.atan2(G.player.pos.x - x, G.player.pos.z - z), state: 'chase', alert: true });
    }
    G.audio.play('growl1', { x: this.pos.x, y: this.pos.y + 2, z: this.pos.z, vol: 0.7 });
  }

  // -------------------------------------------------------------------------
  // shockwaves / bombs
  // -------------------------------------------------------------------------
  shockwave(maxR, dmg, height) {
    const G = this.G;
    this.shockwaves.push({
      x: this.pos.x, z: this.pos.z, r: 0, prevR: 0, speed: 11,
      maxR: maxR, dmg: dmg, height: height === undefined ? 0.8 : height, hit: false,
    });
    G.fx.dust(this.pos.x, this.pos.y + 0.3, this.pos.z, 5);
    G.events.emit('explosion', { x: this.pos.x, y: this.pos.y, z: this.pos.z, r: maxR });
    G.audio.play('explosion', { x: this.pos.x, y: this.pos.y + 1, z: this.pos.z, vol: 1 });
    trauma(G, 0.6);
    G.fx.decal('scorch', this.pos.x, G.physics.ground(this.pos.x, this.pos.z) + 0.02, this.pos.z, 0, 1, 0, 6);
  }

  updateShockwaves(dt) {
    const G = this.G;
    const p = G.player;
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.prevR = s.r;
      s.r += s.speed * dt;
      if (G.frame % 2 === 0) {
        const a = (s.r * 0.7) % TAU;
        G.fx.dust(s.x + Math.sin(a) * s.r, G.physics.ground(s.x, s.z) + 0.3, s.z + Math.cos(a) * s.r, 1.5);
      }
      if (!s.hit && p && s.dmg > 0) {
        const dx = p.pos.x - s.x, dz = p.pos.z - s.z;
        const d = Math.hypot(dx, dz);
        if (d >= s.prevR && d <= s.r + 0.5) {
          const gy = G.physics.ground(p.pos.x, p.pos.z);
          if (p.pos.y - gy < s.height) {
            s.hit = true;
            this.damagePlayer(s.dmg, s.x, s.z, 'shockwave');
          }
        }
      }
      if (s.r > s.maxR) this.shockwaves.splice(i, 1);
    }
  }

  updateBombs(dt) {
    const G = this.G;
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      b.t += dt;
      b.vy -= 20 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      const gy = G.physics.ground(b.x, b.z);
      if (b.y <= gy + 0.2 || b.t > 4) {
        G.fx.explosion(b.x, gy + 0.5, b.z, 3);
        G.fx.acid(b.x, gy + 0.4, b.z, 0, 1, 0, 2);
        G.audio.play('explosion', { x: b.x, y: gy + 1, z: b.z, vol: 0.9 });
        const p = G.player.pos;
        const d = Math.hypot(p.x - b.x, p.z - b.z);
        if (d < 5 && Math.abs(p.y - gy) < 3) {
          this.damagePlayer(20 * (1 - d / 5), b.x - p.x, b.z - p.z, 'boss');
        }
        G.fx.fire({ x: b.x, y: gy + 0.1, z: b.z, size: 2.0 });
        this.bombs.splice(i, 1);
      }
    }
  }

  // -------------------------------------------------------------------------
  // damage / death
  // -------------------------------------------------------------------------
  damagePlayer(dmg, fromX, fromZ, kind) {
    const G = this.G;
    const p = G.player;
    if (!p || p.hp <= 0) return;
    // One boss hit costs at most 25 health, and the boss waits 1.5 s before
    // it can hurt the player again (mercy window).
    if (this._mercyT > 0) return;
    dmg = Math.min(25, Math.max(0, dmg));
    if (!(dmg > 0)) return;
    this._mercyT = 1.5;
    // player.damage already emits playerHurt; do not double count it.
    p.damage(dmg, fromX, fromZ, kind || 'boss');
    G.gfx.hurt = Math.min(1, (G.gfx.hurt || 0) + 0.5);
    trauma(G, 0.35);
  }

  hit(dmg, part, dir, x, y, z) {
    if (this.state === 'hidden' || this.state === 'death') return;
    let mult = 1;
    if (part === 'heart') mult = this.heartExposed ? 2.0 : 0.5;
    else if (part === 'head') mult = 1.6;
    else if (part === 'wing') mult = 0.7;
    else if (part === 'tail') mult = 0.8;
    else if (part === 'arm' || part === 'leg') mult = 0.9;
    if (this.state === 'stun') mult *= 1.5;
    const final = dmg * mult;
    this.hp -= final;
    this.hurt = Math.min(1, this.hurt + 0.25);
    const G = this.G;
    if (x !== undefined) {
      this.rig.wound(x, y, z, 0.28);
      G.fx.blood(x, y, z, dir ? dir.x : 0, dir ? dir.y : 0, dir ? dir.z : 0, 0.6);
    }
    if (part === 'wing') {
      this.wingDamage += final;
      if (this.flying && this.wingDamage > this.wingMax) this.crash();
    }
    if (this.hp > 0 && this.state !== 'stun' && this.state !== 'intro') {
      if (final > 34 || G.rng.chance(0.12)) this.stagger(0.22);
    }
    this.checkPhase();
    if (this.hp <= 0) this.die();
  }

  explode(x, y, z, r, dmg) {
    if (this.state === 'hidden' || this.state === 'death') return;
    const d = Math.hypot(this.pos.x - x, this.pos.y + 2.5 - y, this.pos.z - z);
    if (d > r) return;
    const scale = 1 - d / r;
    _v1.set(this.pos.x - x, this.pos.y + 2.5 - y, this.pos.z - z).normalize();
    this.hit(dmg * scale, 'body', _v1, x, y, z);
  }

  checkPhase() {
    if (this.hp <= 0) return;
    const frac = this.hp / this.maxHp;
    const target = frac <= PHASE_AT[1] ? 3 : (frac <= PHASE_AT[0] ? 2 : 1);
    if (target > this.phase) {
      this.phase = target;
      // New phase: restart the dive clock at 4 s, so the first forced dive of
      // the phase lands about 13 s in (4 s clock + DIVE_FORCE_T window). The
      // clock only resets here and when a dive actually launches (onActive),
      // never when the attack is merely chosen.
      this.diveT = 4;
      this.speed = 4.5 + (this.phase - 1) * 1.1;
      this.turnRate = 2.2 + (this.phase - 1) * 0.4;
      this.G.events.emit('bossPhase', { phase: this.phase });
      this.G.audio.play('boss_roar', { x: this.pos.x, y: this.pos.y + 4, z: this.pos.z, vol: 1, rate: 0.9 + this.phase * 0.1 });
      this.G.gfx.flash = Math.max(this.G.gfx.flash || 0, 0.8);
      if (this.state === 'combat') this.startAttack('roar');
      if (target === 3) {
        // Rage: the heart is out for good and takes double damage.
        this.heartExposed = true;
        this.G.events.emit('message', { text: 'THE HEART IS EXPOSED', sub: 'Double damage — finish it', time: 3.5 });
      }
    }
  }

  stagger(t) {
    if (this.state === 'death' || this.state === 'stun' || this.state === 'stagger' || this.state === 'intro') return;
    this.state = 'stagger';
    this.stateT = 0;
    this._staggerT = t;
    this.action = 'none';
    this.actionPhase = 'none';
    this.attack = null;
    this.flying = false;
  }

  crash() {
    if (this.state === 'death') return;
    const G = this.G;
    this.state = 'stun';
    this.stateT = 0;
    this._staggerT = 3.2;
    this.action = 'none';
    this.actionPhase = 'none';
    this.attack = null;
    this.flying = false;
    this.wingDamage = 0;
    this.vel.set(0, 0, 0);
    this.shockwave(16, 0, 0.9);
    G.fx.debris('flesh', this.pos.x, this.pos.y + 2, this.pos.z, 20, 8);
    G.fx.blood(this.pos.x, this.pos.y + 2, this.pos.z, 0, 1, 0, 2);
    G.audio.play('boss_roar', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 1, rate: 0.7 });
    G.audio.play('boss_death', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 0.6, rate: 1.4 });
    trauma(G, 0.8);
    G.events.emit('message', { text: 'IT IS WOUNDED', sub: 'The heart is exposed — finish it', time: 3.5 });
  }

  die() {
    if (this.state === 'death') return;
    this.hp = 0;
    this.state = 'death';
    this.stateT = 0;
    this.deathT = 0;
    this.action = 'none';
    this.actionPhase = 'none';
    this.attack = null;
    this.flying = false;
    this.vel.set(0, 0, 0);
    const G = this.G;
    this.rig.socket('heart', _v1);
    G.fx.explosion(_v1.x, _v1.y, _v1.z, 4);
    G.fx.embers(_v1.x, _v1.y, _v1.z, 3);
    G.fx.blood(_v1.x, _v1.y, _v1.z, 0, 1, 0, 3);
    G.gfx.flash = 1;
    G.audio.play('boss_death', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 1 });
    G.audio.play('boss_roar', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 0.8, rate: 0.6 });
    trauma(G, 1.0);
    G.events.emit('bossDeath', { boss: this });
  }

  updateDeath(dt) {
    this.deathT += dt;
    const G = this.G;
    if (this.deathT > 0.4 && this.deathT < 2.4 && G.frame % 4 === 0) {
      G.fx.embers(this.pos.x + G.rngFx.range(-2, 2), this.pos.y + G.rngFx.range(0.5, 4), this.pos.z + G.rngFx.range(-2, 2), 0.6);
    }
    if (this.deathT > 5.0) {
      this.active = false;
      this.state = 'hidden';
      this.rig.root.visible = false;
    }
  }

  // -------------------------------------------------------------------------
  // hit tests (after anim.solve)
  // -------------------------------------------------------------------------
  updateHitTests(dt) {
    const G = this.G;
    const player = G.player;
    if (!player || this.action === 'none') return;
    const a = this.attack;
    if (!a) return;
    if (this.actionPhase !== 'active') return;
    if (a.kind === 'melee') {
      if (this.action === 'claw') {
        this.rig.bonePos('hand' + this.clawSide, _v1);
        if (this._prevHand.lengthSq() > 0) {
          if (!this._hitPlayer && sweepPlayer(player, this._prevHand, _v1, 0.8)) {
            this._hitPlayer = true;
            this.damagePlayer(a.dmg, _v1.x - player.pos.x, _v1.z - player.pos.z, 'claw');
            G.fx.blood(player.pos.x, player.pos.y + 1, player.pos.z, 0, 0.3, 0, 1);
          }
        }
        this._prevHand.copy(_v1);
      } else if (this.action === 'tail') {
        this.rig.bonePos('tail4', _v1);
        if (this._prevTail.lengthSq() > 0) {
          if (!this._hitPlayer && sweepPlayer(player, this._prevTail, _v1, 1.1)) {
            this._hitPlayer = true;
            this.damagePlayer(a.dmg, _v1.x - player.pos.x, _v1.z - player.pos.z, 'tail');
          }
        }
        this._prevTail.copy(_v1);
      }
    }
  }

  // -------------------------------------------------------------------------
  // raycast / capsules
  // -------------------------------------------------------------------------
  updateHitCapsules() {
    const rig = this.rig;
    const caps = this.caps;
    rig.root.updateMatrixWorld(true);
    let n = 0;
    for (let i = 0; i < CAP_DEFS.length; i++) {
      const d = CAP_DEFS[i];
      const c = caps[n++];
      rig.bonePos(d.a, c.a);
      rig.bonePos(d.b, c.b);
      c.r = d.r; c.part = d.part; c.mult = d.mult; c.active = true;
    }
    const hc = caps[n++];
    rig.socket('heart', hc.a);
    hc.b.copy(hc.a);
    hc.r = 0.60; hc.part = 'heart'; hc.mult = this.heartExposed ? 2.0 : 0.5; hc.active = true;
    const hdc = caps[n++];
    rig.bonePos('head', hdc.a);
    hdc.a.y += 0.12;
    hdc.b.copy(hdc.a);
    hdc.r = 0.48; hdc.part = 'head'; hdc.mult = 1.4; hdc.active = true;
    this.capCount = n;
  }

  raycast(ox, oy, oz, dx, dy, dz, max) {
    if (this.state === 'hidden' || !this.active) return null;
    let bestT = max, best = null;
    const caps = this.caps;
    const n = this.capCount;
    for (let i = 0; i < n; i++) {
      const c = caps[i];
      if (!c.active) continue;
      const t = rayCapsule(ox, oy, oz, dx, dy, dz, c.a, c.b, c.r);
      if (t !== null && t < bestT) { bestT = t; best = c; }
    }
    if (!best) return null;
    const hx = ox + dx * bestT, hy = oy + dy * bestT, hz = oz + dz * bestT;
    return { t: bestT, z: this, boss: this, part: best.part, mult: best.mult, x: hx, y: hy, zz: hz, pz: hz };
  }

  // -------------------------------------------------------------------------
  // animation targets
  // -------------------------------------------------------------------------
  updateAnim(dt) {
    const ctx = this._ctx;
    const G = this.G;
    const player = G.player;
    // Phase 3 rage keeps the heart open for the whole phase; the per-action
    // exposure below can only add to that, never close it again.
    if (this.phase >= 3) this.heartExposed = true;
    ctx.dt = dt;
    ctx.time = this.time;
    ctx.state = this.state;
    ctx.action = this.action;
    ctx.actionT = this.actionT;
    ctx.phase = this.phase;
    ctx.speed = Math.hypot(this.vel.x, this.vel.z);
    ctx.grounded = this.grounded;
    ctx.flying = this.flying;
    ctx.stun = this.state === 'stun' ? 1 : 0;
    ctx.hurt = this.hurt;
    ctx.deathT = this.deathT;
    ctx.lookTarget = player ? player.pos : null;
    ctx.glow = 1 + (this.phase - 1) * 0.55;
    ctx.lean = 0.05; ctx.roll = 0; ctx.twist = 0; ctx.rear = 0; ctx.crouch = 0;
    ctx.jaw = 0.12; ctx.tailSwing = 0.1 * Math.sin(this.time * 1.3); ctx.tailLift = 0;
    ctx.wingSpread = 0.15; ctx.wingFold = 0.85; ctx.wingFlap = 0; ctx.wingSweep = 0;
    ctx.wingFan = 0.2; ctx.wingTwist = 0; ctx.flapRate = 0;
    this._armL.x = 0.95; this._armL.y = -1.15; this._armL.z = 0.25; this._armL.claw = 0.2;
    this._armR.x = -0.95; this._armR.y = -1.15; this._armR.z = 0.25; this._armR.claw = 0.2;

    if (this.phase < 3) {
      this.heartExposed = (this.actionPhase === 'active') || this.state === 'stun' || this.action === 'roar';
    }

    if (this.state === 'intro') this.poseIntro(ctx);
    else if (this.state === 'death') this.poseDeath(ctx);
    else if (this.state === 'stun') this.poseStun(ctx);
    else if (this.state === 'stagger') this.poseStagger(ctx);
    else this.poseCombat(ctx);

    this.anim.update(dt, ctx);
  }

  poseIntro(ctx) {
    const t = this.stateT;
    ctx.flying = t < 5.55;
    ctx.wingSpread = 1; ctx.wingFold = 0; ctx.wingFan = 1;
    ctx.flapRate = 1.1; ctx.wingFlap = 1.25;
    ctx.lean = 0.15;
    if (t > 5.55) {
      ctx.rear = smoothstep(5.55, 5.85, t);
      ctx.wingSpread = 1; ctx.wingFold = 0; ctx.wingFan = 1;
      ctx.flapRate = 0; ctx.wingFlap = 0.1;
      ctx.jaw = 0.9; ctx.lean = -0.25;
      this._armL.x = 1.3; this._armL.y = 0.1; this._armL.z = 0.2; this._armL.claw = 0.8;
      this._armR.x = -1.3; this._armR.y = 0.1; this._armR.z = 0.2; this._armR.claw = 0.8;
    }
  }

  poseDeath(ctx) {
    const t = this.deathT;
    ctx.wingSpread = lerp(1, 0.1, smoothstep(0.2, 1.6, t));
    ctx.wingFold = lerp(0, 1, smoothstep(0.2, 1.6, t));
    ctx.wingFan = lerp(1, 0.1, smoothstep(0.2, 1.6, t));
    ctx.flapRate = 0; ctx.wingFlap = 0;
    ctx.jaw = 0.9;
    ctx.tailSwing = 0.4 * Math.sin(t * 3) * Math.exp(-t * 0.5);
    this._armL.x = 1.4; this._armL.y = -1.6; this._armL.z = 0.1; this._armL.claw = 0.9;
    this._armR.x = -1.4; this._armR.y = -1.6; this._armR.z = 0.1; this._armR.claw = 0.9;
  }

  poseStun(ctx) {
    ctx.crouch = 1; ctx.lean = 0.5; ctx.jaw = 0.7;
    ctx.wingSpread = 0.1; ctx.wingFold = 1; ctx.wingFan = 0.1; ctx.flapRate = 0; ctx.wingFlap = 0;
    ctx.tailSwing = 0.2; ctx.tailLift = -0.3;
    this._armL.x = 1.1; this._armL.y = -1.7; this._armL.z = 0.2; this._armL.claw = 0.6;
    this._armR.x = -1.1; this._armR.y = -1.7; this._armR.z = 0.2; this._armR.claw = 0.6;
  }

  poseStagger(ctx) {
    const t = this.stateT;
    const k = Math.exp(-t * 6);
    ctx.lean = 0.3 * k; ctx.roll = 0.2 * k * Math.sin(t * 20);
    ctx.wingSpread = 0.4; ctx.wingFold = 0.6; ctx.wingFan = 0.4;
    ctx.jaw = 0.5;
  }

  poseCombat(ctx) {
    const G = this.G;
    const a = this.attack;
    const t = this.actionT;
    const flying = this.flying;

    if (flying) {
      ctx.wingSpread = 1; ctx.wingFold = 0; ctx.wingFan = 1;
      ctx.flapRate = 1.1; ctx.wingFlap = 1.2;
      ctx.crouch = 0.25; ctx.lean = 0.15;
      this._armL.x = 1.2; this._armL.y = -0.6; this._armL.z = 0.3; this._armL.claw = 0.5;
      this._armR.x = -1.2; this._armR.y = -0.6; this._armR.z = 0.3; this._armR.claw = 0.5;
    }

    if (!a) {
      // idle / chase breathing
      ctx.tailSwing = 0.15 * Math.sin(this.time * 1.4);
      if (this.playerDist < 12) {
        ctx.wingSpread = 0.35; ctx.wingFold = 0.65; ctx.wingFan = 0.3;
      }
      return;
    }

    const kind = a.kind;
    const windup = a.windup, active = a.active, recover = a.recover;
    const total = windup + active + recover;

    if (kind === 'melee') {
      if (this.action === 'claw') {
        const side = this.clawSide;
        const arm = side === 'L' ? this._armL : this._armR;
        const sgn = side === 'L' ? 1 : -1;
        if (this.actionPhase === 'windup') {
          const u = smoothstep(0, 1, t / windup);
          arm.x = lerp(sgn * 0.95, sgn * 1.55, u);
          arm.y = lerp(-1.15, -0.05, u);
          arm.z = lerp(0.25, -0.75, u);
          arm.claw = lerp(0.2, 0.85, u);
          ctx.twist = -0.35 * u * sgn;
          ctx.lean = 0.1;
        } else if (this.actionPhase === 'active') {
          const u = easeOut(clamp((t - windup) / active, 0, 1));
          arm.x = lerp(sgn * 1.55, -sgn * 0.35, u);
          arm.y = lerp(-0.05, -0.85, u);
          arm.z = lerp(-0.75, 1.55, u);
          arm.claw = lerp(0.85, 1.0, u);
          ctx.twist = lerp(-0.35 * sgn, 0.55 * sgn, u);
          ctx.lean = 0.22;
        } else {
          const u = smoothstep(0, 1, (t - windup - active) / recover);
          arm.x = lerp(-sgn * 0.35, sgn * 0.95, u);
          arm.y = lerp(-0.85, -1.15, u);
          arm.z = lerp(1.55, 0.25, u);
          arm.claw = lerp(1.0, 0.2, u);
          ctx.twist = lerp(0.55 * sgn, 0, u);
        }
        ctx.wingSpread = 0.4; ctx.wingFold = 0.6; ctx.wingFan = 0.4;
      } else if (this.action === 'tail') {
        if (this.actionPhase === 'windup') {
          const u = smoothstep(0, 1, t / windup);
          ctx.twist = -0.6 * u; ctx.tailSwing = -0.9 * u;
        } else if (this.actionPhase === 'active') {
          const u = easeOut(clamp((t - windup) / active, 0, 1));
          ctx.twist = lerp(-0.6, 0.85, u); ctx.tailSwing = lerp(-0.9, 1.1, u);
        } else {
          const u = smoothstep(0, 1, (t - windup - active) / recover);
          ctx.twist = lerp(0.85, 0, u); ctx.tailSwing = lerp(1.1, 0, u);
        }
        ctx.wingSpread = 0.5; ctx.wingFold = 0.5; ctx.wingFan = 0.5;
      }
      return;
    }

    if (kind === 'slam') {
      if (this.actionPhase === 'windup') {
        const u = smoothstep(0, 1, t / windup);
        ctx.rear = u; ctx.lean = -0.3 * u; ctx.crouch = 0.15 * u;
        this._armL.x = lerp(0.95, 0.8, u); this._armL.y = lerp(-1.15, 0.3, u); this._armL.z = lerp(0.25, 0.3, u); this._armL.claw = 0.5;
        this._armR.x = lerp(-0.95, -0.8, u); this._armR.y = lerp(-1.15, 0.3, u); this._armR.z = lerp(0.25, 0.3, u); this._armR.claw = 0.5;
        ctx.wingSpread = 0.8; ctx.wingFold = 0.2; ctx.wingFan = 0.8;
      } else if (this.actionPhase === 'active') {
        const u = clamp((t - windup) / active, 0, 1);
        ctx.rear = 1 - u; ctx.lean = 0.45 * u; ctx.crouch = 0.5 * u;
        this._armL.x = 0.5; this._armL.y = -1.7; this._armL.z = 0.6; this._armL.claw = 1;
        this._armR.x = -0.5; this._armR.y = -1.7; this._armR.z = 0.6; this._armR.claw = 1;
        ctx.wingSpread = 1; ctx.wingFold = 0; ctx.wingFan = 1; ctx.wingFlap = 0.4;
      } else {
        const u = smoothstep(0, 1, (t - windup - active) / recover);
        ctx.rear = 0; ctx.lean = 0.45 * (1 - u); ctx.crouch = 0.5 * (1 - u);
        this._armL.x = lerp(0.5, 0.95, u); this._armL.y = lerp(-1.7, -1.15, u); this._armL.z = lerp(0.6, 0.25, u); this._armL.claw = lerp(1, 0.2, u);
        this._armR.x = lerp(-0.5, -0.95, u); this._armR.y = lerp(-1.7, -1.15, u); this._armR.z = lerp(0.6, 0.25, u); this._armR.claw = lerp(1, 0.2, u);
      }
      return;
    }

    if (kind === 'gust') {
      if (this.actionPhase === 'windup') {
        const u = smoothstep(0, 1, t / windup);
        ctx.rear = 0.35 * u; ctx.wingSpread = lerp(0.3, 1, u); ctx.wingFold = lerp(0.7, 0, u);
        ctx.wingFan = lerp(0.3, 1, u); ctx.wingSweep = -0.3 * u;
        this._armL.x = 1.3; this._armL.y = -0.4; this._armL.z = 0.4; this._armL.claw = 0.6;
        this._armR.x = -1.3; this._armR.y = -0.4; this._armR.z = 0.4; this._armR.claw = 0.6;
      } else if (this.actionPhase === 'active') {
        ctx.wingSpread = 1; ctx.wingFold = 0; ctx.wingFan = 1;
        ctx.flapRate = 2.2; ctx.wingFlap = 1.5; ctx.wingSweep = 0.2;
        ctx.rear = 0.2; ctx.lean = 0.1;
      } else {
        const u = smoothstep(0, 1, (t - windup - active) / recover);
        ctx.wingSpread = lerp(1, 0.3, u); ctx.wingFold = lerp(0, 0.7, u); ctx.wingFan = lerp(1, 0.3, u);
        ctx.flapRate = 0; ctx.wingFlap = 0; ctx.wingSweep = 0;
      }
      return;
    }

    if (kind === 'charge') {
      if (this.actionPhase === 'windup') {
        const u = smoothstep(0, 1, t / windup);
        ctx.crouch = 0.55 * u; ctx.lean = 0.35 * u;
        this._armL.x = 1.2; this._armL.y = -0.9; this._armL.z = -0.4; this._armL.claw = 0.7;
        this._armR.x = -1.2; this._armR.y = -0.9; this._armR.z = -0.4; this._armR.claw = 0.7;
        ctx.wingSpread = 0.5; ctx.wingFold = 0.5; ctx.wingFan = 0.5;
      } else if (this.actionPhase === 'active') {
        ctx.crouch = 0.35; ctx.lean = 0.55;
        this._armL.x = 1.3; this._armL.y = -0.7; this._armL.z = -0.5; this._armL.claw = 0.8;
        this._armR.x = -1.3; this._armR.y = -0.7; this._armR.z = -0.5; this._armR.claw = 0.8;
        ctx.wingSpread = 0.7; ctx.wingFold = 0.3; ctx.wingFan = 0.7; ctx.wingSweep = -0.4;
      } else {
        const u = smoothstep(0, 1, (t - windup - active) / recover);
        ctx.crouch = 0.35 * (1 - u); ctx.lean = 0.55 * (1 - u);
      }
      return;
    }

    if (kind === 'leap' || kind === 'dive' || kind === 'bomb') {
      ctx.wingSpread = 1; ctx.wingFold = 0; ctx.wingFan = 1;
      if (this.actionPhase === 'windup') {
        const u = smoothstep(0, 1, t / windup);
        ctx.crouch = 0.7 * u; ctx.lean = 0.2 * u;
        ctx.flapRate = 1.4; ctx.wingFlap = 1.3;
      } else if (this.actionPhase === 'active') {
        ctx.crouch = 0.2; ctx.lean = 0.3;
        if (kind === 'dive') { ctx.wingSweep = 0.5; ctx.wingFlap = 0.2; ctx.flapRate = 0; ctx.lean = 0.7; }
        else { ctx.flapRate = 1.2; ctx.wingFlap = 1.2; }
        this._armL.x = 1.4; this._armL.y = -0.3; this._armL.z = 0.5; this._armL.claw = 0.9;
        this._armR.x = -1.4; this._armR.y = -0.3; this._armR.z = 0.5; this._armR.claw = 0.9;
      } else {
        const u = smoothstep(0, 1, (t - windup - active) / recover);
        ctx.crouch = 0.4 * (1 - u); ctx.lean = 0.3 * (1 - u);
        ctx.flapRate = 0; ctx.wingFlap = 0;
      }
      return;
    }

    if (kind === 'breath') {
      if (this.actionPhase === 'windup') {
        const u = smoothstep(0, 1, t / windup);
        ctx.rear = 0.6 * u; ctx.lean = -0.2 * u; ctx.jaw = lerp(0.12, 0.95, u);
        ctx.wingSpread = 0.7; ctx.wingFold = 0.3; ctx.wingFan = 0.7;
        this._armL.x = 1.1; this._armL.y = -0.5; this._armL.z = 0.6; this._armL.claw = 0.6;
        this._armR.x = -1.1; this._armR.y = -0.5; this._armR.z = 0.6; this._armR.claw = 0.6;
      } else if (this.actionPhase === 'active') {
        const u = clamp((t - windup) / active, 0, 1);
        ctx.rear = 0.4; ctx.jaw = 0.95; ctx.lean = 0.1;
        ctx.twist = Math.sin(u * Math.PI * 2) * 0.35;
        ctx.wingSpread = 0.8; ctx.wingFold = 0.2; ctx.wingFan = 0.8;
      } else {
        const u = smoothstep(0, 1, (t - windup - active) / recover);
        ctx.rear = 0.4 * (1 - u); ctx.jaw = lerp(0.95, 0.12, u); ctx.twist = 0;
      }
      return;
    }

    if (kind === 'screech' || kind === 'roar') {
      if (this.actionPhase === 'windup') {
        const u = smoothstep(0, 1, t / windup);
        ctx.rear = u; ctx.lean = -0.3 * u; ctx.jaw = lerp(0.12, 1.0, u);
        ctx.wingSpread = lerp(0.3, 1, u); ctx.wingFold = lerp(0.7, 0, u); ctx.wingFan = lerp(0.3, 1, u);
        this._armL.x = 1.4; this._armL.y = 0.2; this._armL.z = 0.3; this._armL.claw = 0.9;
        this._armR.x = -1.4; this._armR.y = 0.2; this._armR.z = 0.3; this._armR.claw = 0.9;
      } else if (this.actionPhase === 'active') {
        ctx.rear = 1; ctx.jaw = 1.0; ctx.lean = -0.35;
        ctx.wingSpread = 1; ctx.wingFold = 0; ctx.wingFan = 1;
        ctx.wingFlap = 0.3; ctx.flapRate = 0;
        ctx.roll = Math.sin(t * 30) * 0.03;
      } else {
        const u = smoothstep(0, 1, (t - windup - active) / recover);
        ctx.rear = 1 - u; ctx.jaw = lerp(1.0, 0.12, u); ctx.lean = -0.35 * (1 - u);
        ctx.wingSpread = lerp(1, 0.3, u); ctx.wingFold = lerp(0, 0.7, u); ctx.wingFan = lerp(1, 0.3, u);
      }
      return;
    }
  }

  // -------------------------------------------------------------------------
  // fx / audio hooks
  // -------------------------------------------------------------------------
  onFootfall(side, p, strength) {
    const G = this.G;
    G.audio.play('boss_step', { x: p.x, y: p.y, z: p.z, vol: 0.7 + strength * 0.3, rate: 0.8 + strength * 0.2 });
    G.fx.dust(p.x, p.y + 0.1, p.z, 1.2 + strength);
    trauma(G, 0.06 + strength * 0.08);
  }

  onWingBeat(strength) {
    const G = this.G;
    const gy = G.physics.ground(this.pos.x, this.pos.z);
    G.audio.play('boss_wing', { x: this.pos.x, y: this.pos.y + 3, z: this.pos.z, vol: 0.8, rate: 0.9 });
    if (this.pos.y - gy < 14) {
      G.fx.dust(this.pos.x, gy + 0.2, this.pos.z, 2.5);
      G.fx.debris('dirt', this.pos.x, gy + 0.2, this.pos.z, 4, 4);
    }
    trauma(G, 0.05);
  }

  updateFx(dt) {
    // reserved for per-frame cosmetic hooks
  }

  // -------------------------------------------------------------------------
  focus(out) {
    this.rig.bonePos('chest', out);
    out.y += 0.9;
    return out;
  }

  reset() {
    this.active = false;
    this.state = 'hidden';
    this.stateT = 0;
    this.time = 0;
    this.invulnerable = true;
    this.hp = this.maxHp;
    this.phase = 1;
    this.deathT = -1;
    this.hurt = 0;
    this.action = 'none';
    this.actionPhase = 'none';
    this.attack = null;
    this.attackCooldown = 1.5;
    this.flying = false;
    this.grounded = true;
    this.vel.set(0, 0, 0);
    this.pos.set(0, 0, -58);
    this.yaw = 0;
    this.wingDamage = 0;
    this.heartExposed = false;
    this._windupQueued = null;
    this.playerDist = 99;
    this.speed = 4.5;
    this.turnRate = 2.2;
    this.shockwaves.length = 0;
    this.bombs.length = 0;
    this._introFlags = 0;
    this._hitPlayer = false;
    this._leapStarted = false;
    this._diveStarted = false;
    this._breathTick = 0;
    this._staggerT = 0;
    this._mercyT = 0;
    this.landedT = 0;
    this.windupCue = 0;
    this.diveT = 0;
    for (const k in this.cooldowns) this.cooldowns[k] = 0;
    this.rig.root.visible = false;
    this.rig.root.rotation.set(0, 0, 0);
    this.rig.root.position.copy(this.pos);
    this.rig.solve();
    this.updateHitCapsules();
  }

  dispose() {
    if (this.rig.root.parent) this.rig.root.parent.remove(this.rig.root);
    this.rig.dispose();
    this.shockwaves.length = 0;
    this.bombs.length = 0;
  }
}
