import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, smoothstep, angDiff, TAU } from '../core/math.js';
import { Rng } from '../core/rng.js';
import { valueNoise } from '../player/camera.js';

const DEG = Math.PI / 180;
const MAX_LOOK_RATE = 260 * DEG;
const LOOK_OMEGA = 11.5;
// Combat uses a stiffer spring and a much higher angular rate so a close
// target that moves faster than the soft spring can track is still hit.
const COMBAT_LOOK_OMEGA = 18;
const COMBAT_MAX_LOOK_RATE = 12;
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
// Heli.doorPos(out) writes into the argument; the boarding code must never
// call it without one.  Module scratch so no per-frame allocation.
const _door = new THREE.Vector3();
const _stand = new THREE.Vector3();
// Autoplay-only tuning: how long the evasive step away from a close target is
// allowed to own the movement before the path takes it back.
const EVADE_MAX = 0.7;
const PATH_HOLD = 1.6;
const KEEP_GOAL_FIRE_RANGE = 18;
const KEEP_GOAL_FIGHT_RANGE = 3.2;
const KEEP_GOAL_LOOSE_FIRE = 14;
const SHOTGUN_RANGE = 5;
const SHOTGUN_RIFLE_RESERVE = 60;
const SHOTGUN_RIFLE_DIST = 4;

function wrap(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
function finite(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
function horiz(ax, az, bx, bz) { return Math.hypot(bx - ax, bz - az); }

// Script errors are logged once per distinct message so a broken generator
// cannot spam the console every frame, but is still visible in the log.
const _scriptErrors = new Set();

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
    this._deadT = 0;
    this._combatFrame = false;
    this._prevTargetYaw = 0;
    this._prevTargetPitch = 0;
    this._grenadeHold = 0;
    this._grabMeleeT = 0;
    this._retries = 0;
    this._losCache = new Map();
    this._targetLockT = 0;
    this._bossWasFlying = false;
    this._coverT = 0;
    this._threatPos = new THREE.Vector3();
    this._evadePos = new THREE.Vector3();
    this._evadeDir = new THREE.Vector3();
    this._evadeAmount = 0;
    this._evadeRun = false;
    this._meleeKickT = 0;
    this._nearestGroup = null;
    this._nearestGroupD = 0;
    this._lastThreat = null;
    // Goal focus: outside a required fight the bot only engages what is
    // already on top of it (or what is physically blocking the path).
    this._focus = false;
    this._burstMove = false;
    this._lowHp = false;
    this._safePos = new THREE.Vector3();
    this._safeT = 0;
    this._retreat = null;
    this._medCd = 0;
    // Boss-stage supply run.
    this._supplyGoal = null;
    this._supplyCd = 0;
    // Boss wind-up / active attack, latched from the bossWindup event.
    this._bossWindup = null;
    this._bossWindupT = 0;
    this._bossActive = null;
    this._bossActiveT = 0;
    this._bossDodgeCd = 0;
    // Boarding the extraction helicopter: latched when the heli lands so the
    // bot stops fighting and walks straight to the door.
    this._boardGoal = null;
    this._boardHeli = false;
    this._offBoss = [];
    this._offBoss.push(G.events.on('bossWindup', (d) => this._onBossWindup(d)));
    this._offBoss.push(G.events.on('bossPhase', (d) => this._onBossPhase(d)));
    this._offBoss.push(G.events.on('playerHurt', () => { this._interactHurt = true; }));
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
    this._deadT = 0;
    this._combatFrame = false;
    this._grenadeHold = 0;
    this._grabMeleeT = 0;
    this._retries = 0;
    this._losCache.clear();
    this._targetLockT = 0;
    this._bossWasFlying = false;
    this._coverT = 0;
    this._evadeAmount = 0;
    this._evadeRun = false;
    this._meleeKickT = 0;
    this._nearestGroup = null;
    this._nearestGroupD = 0;
    this._lastThreat = null;
    this._focus = false;
    this._burstMove = false;
    this._lowHp = false;
    if (this.G.player) this._safePos.copy(this.G.player.pos);
    this._safeT = 0;
    this._retreat = null;
    this._medCd = 0;
    this._supplyGoal = null;
    this._supplyCd = 0;
    this._bossWindup = null;
    this._bossWindupT = 0;
    this._bossActive = null;
    this._bossActiveT = 0;
    this._bossDodgeCd = 0;
    this._boardGoal = null;
    this._boardHeli = false;
    this._autoplay = false;
    this._evadeT = 0;
    this._pathHoldT = 0;
    this._interactHurt = false;
    this._watchT = 0;
    this._watchLastTrigger = -100;
    if (!this._watchPos) this._watchPos = new THREE.Vector3();
    if (this.G.player) this._watchPos.copy(this.G.player.pos);
    const p = this.G.player;
    if (p) {
      this._prevTargetYaw = p.aimYaw;
      this._prevTargetPitch = p.aimPitch;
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
        const msg = 'script error: ' + (err && err.message ? err.message : err);
        this._log(msg);
        if (!_scriptErrors.has(msg)) {
          _scriptErrors.add(msg);
          console.warn('[bot] script error', (err && err.stack) || err);
        }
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
    // Autoplay only: the script layer must never leave the bot dry.  A
    // scripted use()/moveTo() sequence does not run a combat step, so the
    // reload, the empty-weapon swap and the low-health heal are enforced here
    // once per frame, after the script and its combat steps have run.  The
    // directed demo never sets _autoplay and is untouched.
    if (this._autoplay) {
      if (!this.intent.fire) this._maybeReload();
      this._autoSwapEmpty();
      const pl = this.G.player;
      if (pl && pl.hp > 0 && pl.hp < (pl.maxHp || 100) * 0.45) this._maybeHeal();
    }
    this._updateWatchdog(dt);
    return this.intent;
  }

  // Autoplay: the weapon in the hands is empty and another owned slot still
  // has rounds -- point the intent at that slot this frame.  Runs after
  // _buildIntent() so it wins over any slot the script asked for.
  _autoSwapEmpty() {
    const W = this.G.weapons;
    if (!W || !W.slots || W.switchT > 0) return;
    const cur = W.slots[W.current];
    if (!cur || (finite(cur.mag, 0) + finite(cur.reserve, 0)) > 0) return;
    for (let i = 0; i < W.slots.length; i++) {
      if (i === W.current) continue;
      const s = W.slots[i];
      if (!s || !s.owned) continue;
      if ((finite(s.mag, 0) + finite(s.reserve, 0)) > 0) { this.intent.slot = i; return; }
    }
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
    this._combatFrame = false;
    this._evadeAmount = 0;
    this._evadeRun = false;
    this._forceCombat = false;
  }

  _tick(dt) {
    if (this._grenadeHold > 0) {
      this._grenadeHold -= dt;
      if (this._grenadeHold <= 0) {
        this._grenadeHold = 0;
        this.aimOverride = null;
        this._grenadeCd = 4.5;
      }
    }
    // While grabbed, pulse melee so the grab breaks at once.
    const pl = this.G.player;
    if (pl && pl.grabbedBy) {
      this._grabMeleeT -= dt;
      if (this._grabMeleeT <= 0) { this._grabMeleeT = 0.12; this.intent.melee = true; }
    } else this._grabMeleeT = 0;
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
    this._targetLockT = Math.max(0, this._targetLockT - dt);
    this._coverT = Math.max(0, this._coverT - dt);
    this._meleeKickT = Math.max(0, this._meleeKickT - dt);
    if (this._pathHoldT > 0) this._pathHoldT = Math.max(0, this._pathHoldT - dt);
    this._supplyCd = Math.max(0, this._supplyCd - dt);
    this._bossDodgeCd = Math.max(0, this._bossDodgeCd - dt);
    this._medCd = Math.max(0, this._medCd - dt);
    this._updateBoarding();
    this._updateSafety(dt);
    if (this._bossWindupT > 0) {
      this._bossWindupT -= dt;
      if (this._bossWindupT <= 0) this._bossWindup = null;
    }
    if (this._bossActiveT > 0) {
      this._bossActiveT -= dt;
      if (this._bossActiveT <= 0) this._bossActive = null;
    }
    if (this._losCache.size > 64) this._losCache.clear();
    // A forced combat step (path blocker) is a required fight for one frame.
    if (this._forceCombat) this._focus = true;
  }

  // -----------------------------------------------------------------------
  // extraction boarding
  // -----------------------------------------------------------------------
  // The helicopter is a scripted interaction, not a fight: once it is on the
  // ground the bot walks to the door and holds the interact key until the
  // mission takes it.  Enemies farther than 3 m are ignored while boarding.
  _updateBoarding() {
    const G = this.G, m = G.mission, h = G.heli;
    if (!m || !h || m.stage !== 6 || h.state !== 'ground') {
      if (this._boardHeli) { this._boardHeli = false; this._boardGoal = null; }
      return;
    }
    if (this._boardHeli) return;
    this._boardHeli = true;
    this._boardGoal = this._heliDoor();
    this.path = null;
    this.repath = 0;
    this._goalKey = '';
    this._setStatus('boarding');
  }

  _heliDoor() {
    const G = this.G, h = G.heli, m = G.mission;
    if (h && typeof h.doorPos === 'function') {
      try {
        // doorPos(out) is required: it writes into the vector it is given.
        const v = h.doorPos(_door);
        if (v && isFinite(v.x) && isFinite(v.z)) return { x: v.x, z: v.z };
      } catch (e) { /* fall through */ }
    }
    if (m && m._heliInteract && isFinite(m._heliInteract.x) && isFinite(m._heliInteract.z)) {
      return { x: m._heliInteract.x, z: m._heliInteract.z };
    }
    return { x: 0, z: -60 };
  }

  // Where the bot stands to reach the door: 1.3 m outside the door, along the
  // horizontal direction from the fuselage centre to the door.
  _heliStand() {
    const G = this.G, h = G.heli;
    const door = this._heliDoor();
    let dx = 0, dz = 0;
    if (h && h.root && h.root.position) {
      dx = door.x - h.root.position.x;
      dz = door.z - h.root.position.z;
    }
    const l = Math.hypot(dx, dz);
    if (l > 1e-4) { dx /= l; dz /= l; }
    else { dx = 1; dz = 0; }
    _stand.set(door.x + dx * 1.3, 0, door.z + dz * 1.3);
    return { x: _stand.x, z: _stand.z };
  }

  // True while the boarding script owns movement this frame.
  _boardingStep() {
    const G = this.G, p = G.player, m = G.mission, h = G.heli;
    if (!this._boardHeli || !p || !m || !h) return false;
    if (m.stage !== 6 || h.state !== 'ground') return false;
    // The door is recomputed every frame: the helicopter settles on the pad
    // and its door world position moves with the root.
    const goal = this._heliDoor();
    this._boardGoal = goal;
    const dx = goal.x - p.pos.x, dz = goal.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    this.lookAt(goal.x, p.pos.y + 1.2, goal.z);
    // The fuselage stops the player ~1.66 m from the door, so the old 1.5 m
    // test could never be met: the bot stood in front of the door until it
    // died.  Hold interact as soon as the world interaction is the helicopter,
    // or when we are close enough that the door is reachable, and keep walking
    // towards the door at the same time while d > 1.2.
    const it = this.intent;
    const onHeli = this._interactIsHeli();
    if (onHeli || d <= 2.8) {
      if (it.interact !== true) it.interactPressed = true;
      it.interact = true;
    } else {
      it.interact = false;
    }
    if (d > 1.2) {
      this._setMoveWorld(dx, dz, 1, true);
      return true;
    }
    this._stopMove();
    it.interact = true;
    if (!onHeli) it.interactPressed = true;
    return true;
  }

  // True when the player's current world interaction target is the mission's
  // helicopter boarding interaction.
  _interactIsHeli() {
    const G = this.G, p = G.player, m = G.mission;
    if (!p || !m || !m._heliInteract) return false;
    const it = p.interact;
    if (!it) return false;
    if (!it.label) return false;
    return it.target === m._heliInteract || it.obj === m._heliInteract || it.ent === m._heliInteract;
  }

  // -----------------------------------------------------------------------
  // goal focus + low-health retreat
  // -----------------------------------------------------------------------
  // A fight is *required* when the mission is explicitly in one: the boss
  // arena, the generator defence, or a scripted fight()/moveTo({fight:true}).
  _requiredFight() {
    const G = this.G, m = G.mission;
    if (this._bossStage()) return true;
    if (this._fightOpts) return true;
    if (this._forceCombat) return true;
    if (m && (m.defend || m.defendGenerator)) return true;
    return false;
  }

  // While boarding, only what is inside 3 m is a threat: the helicopter is
  // the objective and everything else can wait.
  _combatRange(maxDist) {
    if (this._boardHeli) return Math.min(maxDist, 3);
    return maxDist;
  }

  // Nearest live infected, used for the "am I actually in trouble" test.
  _nearestThreat(maxDist) {
    const G = this.G, p = G.player;
    if (!G.zombies || !G.zombies.list || !p) return null;
    let best = null, bd = maxDist * maxDist;
    const list = G.zombies.list;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead' || z.state === 'dormant') continue;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = z; }
    }
    return best;
  }

  _countThreats(r) {
    const G = this.G, p = G.player;
    if (!G.zombies || !G.zombies.list || !p) return 0;
    const r2 = r * r;
    let n = 0;
    for (let i = 0; i < G.zombies.list.length; i++) {
      const z = G.zombies.list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead' || z.state === 'dormant') continue;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      if (dx * dx + dz * dz <= r2) {
        if (this._losVisible(z) || this._losRecent(z)) n++;
      }
    }
    return n;
  }

  // Remember where the bot was last unharmed: the retreat target after a
  // medkit-less collapse is the last place it could stand and shoot.
  _updateSafety(dt) {
    const G = this.G, p = G.player;
    if (!p) return;
    this._lowHp = p.hp > 0 && p.hp < 45;
    if (p.mode === 'dead' || p.hp <= 0) return;
    this._safeT -= dt;
    if (this._safeT <= 0) {
      this._safeT = 0.5;
      const near = this._nearestThreat(9);
      if (!near && !p.grabbedBy && p.mode !== 'climb') this._safePos.copy(p.pos);
    }
  }

  // Below 45 hp with no medkit: fall back to the last safe point and pull the
  // nearest medical pickup on the way. Returns true while the retreat owns
  // the movement this frame.
  _lowHpRetreat() {
    const G = this.G, p = G.player, inv = G.inventory;
    if (!this._lowHp || !p || p.mode === 'dead') return false;
    if (inv && inv.medkits > 0) return false; // _maybeHeal handles it
    if (p.healing) return false;
    let med = null;
    const list = G.pickups && G.pickups.list;
    if (list) {
      let bd = Infinity;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e || e.taken || (e.type !== 'medkit' && e.type !== 'medkit_large')) continue;
        const dx = e.x - p.pos.x, dz = e.z - p.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; med = e; }
      }
    }
    if (med) {
      const d = Math.hypot(med.x - p.pos.x, med.z - p.pos.z);
      if (d > 1.1) {
        this._setMoveWorld(med.x - p.pos.x, med.z - p.pos.z, 1, true);
        this._retreat = med;
        return true;
      }
      this._retreat = null;
      return false;
    }
    // No medical pickup anywhere: back off to the last safe ground and hold
    // it, fighting only what is inside 9 m.
    const d = Math.hypot(this._safePos.x - p.pos.x, this._safePos.z - p.pos.z);
    if (d > 1.4) {
      this._setMoveWorld(this._safePos.x - p.pos.x, this._safePos.z - p.pos.z, 1, true);
      this._retreat = this._safePos;
      return true;
    }
    this._retreat = null;
    return false;
  }

  // -----------------------------------------------------------------------
  // boss-stage hooks
  // -----------------------------------------------------------------------
  _onBossWindup(d) {
    if (!d || !d.action) return;
    this._bossWindup = d;
    this._bossWindupT = (d.windup || 0.9) + 0.15;
  }

  _onBossPhase() {
    // A phase change is a full reset of the fight: drop any cached supply run
    // and re-evaluate the arena on the next frame.
    this._supplyGoal = null;
    this._supplyCd = 0.5;
  }

  _bossStage() {
    const G = this.G, m = G.mission;
    return !!(m && (m.stage === 5 || m.stage === 6));
  }

  // The boss is about to hurt us: sprint directly away from it for the whole
  // wind-up, then dodge roll sideways across the attack line when it fires.
  _bossEvade(target, dist) {
    const G = this.G, p = G.player;
    if (!p || !target) return false;
    const b = G.boss;
    const windup = this._bossWindup;
    const active = this._bossActive;
    if (!windup && !active) return false;
    const w = windup || active;
    const kind = w.kind || (w.action && ({ claw: 'melee', tail: 'melee', slam: 'slam', gust: 'gust', charge: 'charge', leap: 'leap', dive: 'dive', bomb: 'bomb', breath: 'breath', screech: 'screech', roar: 'roar' })[w.action]) || 'melee';
    if (kind === 'screech' || kind === 'roar') return false;
    // Only the attacks that can actually reach us matter.
    const reach = { melee: 7.0, slam: 9.0, gust: 16.0, charge: 34.0, leap: 20.0, dive: 44.0, bomb: 38.0, breath: 24.0 }[kind] || 8;
    if (dist > reach + 4) return false;

    if (windup && this._bossWindupT > 0) {
      // Sprint away from the boss while it winds up.
      const ax = p.pos.x - b.pos.x, az = p.pos.z - b.pos.z;
      const al = Math.hypot(ax, az) || 1;
      this._setMoveWorld(ax / al, az / al, 1, true);
      return true;
    }
    if (active && this._bossActiveT > 0 && this._bossDodgeCd <= 0) {
      // Dodge roll across the attack line, never away from it.
      const ax = p.pos.x - b.pos.x, az = p.pos.z - b.pos.z;
      const al = Math.hypot(ax, az) || 1;
      const sx = -az / al * this._strafeSign, sz = ax / al * this._strafeSign;
      this._setMoveWorld(sx, sz, 1, true);
      this._bossDodgeCd = 0.55;
      if (p.grounded) this.intent.jumpPressed = true;
      return true;
    }
    return false;
  }

  // Nearest live supply cache, when we need one.
  _supplyTarget() {
    const G = this.G, m = G.mission, p = G.player;
    if (!m || !p || typeof m.nearestSupply !== 'function') return null;
    if (this._supplyCd > 0) return this._supplyGoal;
    const hp = p.hp || 0;
    const reserve = (G.weapons && G.weapons.slots && G.weapons.slots[0]) ? (G.weapons.slots[0].reserve || 0) : 0;
    if (hp >= 50 && reserve >= 45) { this._supplyGoal = null; return null; }
    const s = m.nearestSupply(p.pos.x, p.pos.z, 60);
    if (!s) { this._supplyGoal = null; return null; }
    this._supplyGoal = s;
    return s;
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

  // Watchdog: if we have been trying to move for 6 s without shooting or
  // interacting and have covered less than 1.5 m, repath through a different
  // approach point.  If that fails after another 6 s, take the next waypoint.
  _updateWatchdog(dt) {
    const G = this.G, p = G.player;
    if (!p || !this._moving) {
      this._watchT = 0;
      if (p) this._watchPos.copy(p.pos);
      return;
    }
    const it = this.intent;
    if (it.fire || it.firePressed || it.interact || it.interactPressed) {
      this._watchT = 0;
      this._watchPos.copy(p.pos);
      return;
    }
    this._watchT += dt;
    if (this._watchT < 6) return;
    const moved = horiz(p.pos.x, p.pos.z, this._watchPos.x, this._watchPos.z);
    this._watchPos.copy(p.pos);
    this._watchT = 0;
    if (moved >= 1.5) return;
    const now = this.time;
    if (now - this._watchLastTrigger > 12) {
      this._watchLastTrigger = now;
      this._watchRepath();
    } else {
      this._watchLastTrigger = now;
      this._watchSkipWaypoint();
    }
  }

  _watchRepath() {
    const G = this.G, p = G.player;
    if (!p) return;
    this.path = null;
    this.repath = 0;
    this._goalKey = '';
    let gx = this.moveGoal ? this.moveGoal.x - p.pos.x : Math.sin(p.aimYaw);
    let gz = this.moveGoal ? this.moveGoal.z - p.pos.z : Math.cos(p.aimYaw);
    let gl = Math.hypot(gx, gz) || 1;
    gx /= gl; gz /= gl;
    const side = G.rng.chance(0.5) ? 1 : -1;
    const sx = -gz * side, sz = gx * side;
    let ax = p.pos.x + sx * 4, az = p.pos.z + sz * 4;
    const nav = G.nav;
    if (nav && typeof nav.walkable === 'function' && !nav.walkable(ax, az)) {
      ax = p.pos.x - sx * 4;
      az = p.pos.z - sz * 4;
    }
    this._unstick = { x: ax, z: az };
    this._stuckAction = 0.4;
  }

  _watchSkipWaypoint() {
    const G = this.G, p = G.player;
    if (!p) return;
    if (this.path && this.path.length > 1 && this.pathIndex < this.path.length - 1) {
      this.pathIndex++;
      this.repath = 0.5;
      return;
    }
    if (this.moveGoal) {
      this.path = null;
      this.repath = 0;
      this._goalKey = '';
      this._unstick = { x: this.moveGoal.x, z: this.moveGoal.z };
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
    const ctl = G.camCtl;
    // Demo aim decoupling: the aim ray starts at the soldier's eye, never at
    // the rendered (stabilised, blended) camera.
    if (ctl && ctl.aimFromPlayer) {
      if (p && typeof p.eye === 'function') { p.eye(out); return out; }
      out.set(p ? p.pos.x : 0, p ? p.pos.y + 1.55 : 1.55, p ? p.pos.z : 0);
      return out;
    }
    const c = G.camera;
    if (c && c.position && p) {
      const d = c.position.distanceTo(p.pos);
      if (d < 30 && isFinite(c.position.x)) { out.copy(c.position); return out; }
    }
    if (p && typeof p.eye === 'function') { p.eye(out); return out; }
    out.set(p ? p.pos.x : 0, p ? p.pos.y + 1.55 : 1.55, p ? p.pos.z : 0);
    return out;
  }

  _cameraRayDir(out) {
    const G = this.G, cam = G.camera;
    const ctl = G.camCtl;
    if (ctl && ctl.aimFromPlayer) {
      const p = G.player;
      const yaw = (p && p.aimYaw) || 0;
      const pitch = (p && p.aimPitch) || 0;
      const cp = Math.cos(pitch);
      return out.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
    }
    const tgt = (ctl && typeof ctl.target === 'function') ? ctl.target() : null;
    if (tgt && cam && cam.position) {
      out.set(tgt.x - cam.position.x, tgt.y - cam.position.y, tgt.z - cam.position.z);
      if (out.lengthSq() > 1e-8) return out.normalize();
    }
    if (cam && typeof cam.getWorldDirection === 'function') return cam.getWorldDirection(out);
    return out.set(0, 0, 1);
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
    targetPitch = clamp(targetPitch, -0.85, 1.30);
    const combat = this._combatFrame;
    const omega = combat ? COMBAT_LOOK_OMEGA : LOOK_OMEGA;
    const maxRate = combat ? COMBAT_MAX_LOOK_RATE : MAX_LOOK_RATE;
    this._targetYaw = targetYaw;
    this._targetPitch = targetPitch;

    // Feed forward the target's angular velocity so a close target that moves
    // faster than the spring can track does not lag behind.
    const dtSafe = Math.max(dt, 1e-4);
    const ffYaw = clamp(angDiff(this._prevTargetYaw, targetYaw) / dtSafe, -maxRate, maxRate);
    const ffPitch = clamp((targetPitch - this._prevTargetPitch) / dtSafe, -maxRate, maxRate);
    this._prevTargetYaw = targetYaw;
    this._prevTargetPitch = targetPitch;
    this._aimYaw = wrap(this._aimYaw + ffYaw * dt * 0.85);
    this._aimPitch = clamp(this._aimPitch + ffPitch * dt * 0.85, -1.35, 1.35);

    const ey = angDiff(this._aimYaw, targetYaw);
    const ep = targetPitch - this._aimPitch;
    const ay = omega * omega * ey - 2 * omega * this._aimVelYaw;
    const ap = omega * omega * ep - 2 * omega * this._aimVelPitch;
    this._aimVelYaw = clamp(this._aimVelYaw + ay * dt, -maxRate, maxRate);
    this._aimVelPitch = clamp(this._aimVelPitch + ap * dt, -maxRate, maxRate);
    this._aimYaw = wrap(this._aimYaw + this._aimVelYaw * dt);
    this._aimPitch = clamp(this._aimPitch + this._aimVelPitch * dt, -1.35, 1.35);

    // The spring is the desired angular velocity; the delta below closes the
    // loop on the actual aim every frame and never teleports the camera.
    const maxStep = (combat ? maxRate : MAX_LOOK_RATE) * dt;
    const dy = clamp(angDiff(p.aimYaw, this._aimYaw), -maxStep, maxStep);
    const dp = clamp(this._aimPitch - p.aimPitch, -maxStep, maxStep);
    it.lookX = dy;
    it.lookY = -dp;
    this.aimYaw = wrap(p.aimYaw + dy);
    this.aimPitch = clamp(p.aimPitch + dp, -1.35, 1.35);
    // Error is measured on the camera ray weapons.js really uses: the ray
    // through camCtl.target() (or the camera forward) versus the ray to the
    // point we want to hit.
    if (this.aimOverride) {
      this._aimError = 0;
    } else if (this.lookMode === 'point' && G.camera && G.camera.position) {
      this._cameraRayDir(_dir);
      // The error is measured from the same origin the aim ray really starts
      // at: the soldier's eye while the demo decouples aiming from the
      // rendered camera, the camera otherwise.
      this._cameraPosition(_cam);
      _v1.set(this.lookPoint.x - _cam.x, this.lookPoint.y - _cam.y, this.lookPoint.z - _cam.z);
      const l = _v1.length();
      if (l > 1e-4) {
        _v1.multiplyScalar(1 / l);
        this._aimError = Math.acos(clamp(_dir.dot(_v1), -1, 1));
      } else this._aimError = 0;
    } else {
      this._aimError = Math.hypot(angDiff(this.aimYaw, targetYaw), this.aimPitch - targetPitch);
    }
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

  // Move along a direction, but never into a wall: if the straight line is
  // blocked, try the two perpendiculars, otherwise stop.
  _moveDir(dx, dz, amount, run) {
    const p = this.G.player, nav = this.G.nav;
    const l = Math.hypot(dx, dz);
    if (l < 1e-5 || amount <= 0) { this._stopMove(); return; }
    let nx = dx / l, nz = dz / l;
    if (nav && typeof nav.walkable === 'function' && p) {
      const px = p.pos.x, pz = p.pos.z;
      if (!nav.walkable(px + nx * 1.1, pz + nz * 1.1)) {
        const sx = -nz, sz = nx;
        if (nav.walkable(px + sx * 1.1, pz + sz * 1.1)) { nx = sx; nz = sz; }
        else if (nav.walkable(px - sx * 1.1, pz - sz * 1.1)) { nx = -sx; nz = -sz; }
        else { this._stopMove(); return; }
      }
    }
    this._setMoveWorld(nx, nz, amount, run);
  }

  _goalSpec(x, z, opts) {
    opts = opts || {};
    if (x && typeof x === 'object') {
      const o = x; opts = z || {};
      return { x: finite(o.x, 0), z: finite(o.z, 0), stop: finite(opts.stop, 0.6), run: !!opts.run, timeout: finite(opts.timeout, 0), fight: !!opts.fight };
    }
    return { x: finite(x, 0), z: finite(z, 0), stop: finite(opts.stop, 0.6), run: !!opts.run, timeout: finite(opts.timeout, 0), fight: !!opts.fight };
  }

  *moveTo(x, z, opts) {
    opts = opts || {};
    const goal = this._goalSpec(x, z, opts);
    // peaceful: a pure traversal leg.  Nothing in the loop may start a fight,
    // not a nearby group, not a path blocker; the stuck handling inside
    // _navStep() is untouched so the bot still gets around geometry.
    const peaceful = !!opts.peaceful;
    this.moveGoal = goal;
    this._moving = true;
    this._stuckT = 0;
    this._stuckTotal = 0;
    this._unstick = null;
    this.path = null;
    this.repath = 0;
    this._goalKey = goal.x.toFixed(2) + ',' + goal.z.toFixed(2);
    this._fightOpts = (goal.fight && !peaceful) ? { leash: { x: goal.x, z: goal.z, r: 9 }, keepGoal: true } : null;
    this._setStatus(goal.fight ? 'moving + fighting' : 'moving');
    let elapsed = 0;
    const timeout = goal.timeout > 0 ? goal.timeout : this._travelTime(goal.x, goal.z);
    while (elapsed < timeout) {
      this._navStep();
      if (peaceful) {
        // No combat branch at all: the leg is walked no matter what is near.
      } else if (this._fightOpts) this._combatStep(this.dt, this._fightOpts);
      else if (this._stuckT > 0.2 || this._stuckTotal > 0.4) {
        // Something is in the way: stop and shoot it instead of grinding.
        // This is the *only* long-range engagement outside a required fight:
        // the target is literally blocking the path.
        this._combatStep(this.dt, { keepGoal: true, range: 16, force: true });
      } else if (!this._requiredFight()) {
        // Goal focus: engage only what is already inside 9 m, and only
        // while there are at least two of them.  Otherwise keep walking.
        const close = this._countThreats(9);
        if (close >= 2) this._combatStep(this.dt, { keepGoal: true, range: 9 });
        else if (close === 1 && this._lowHp) this._combatStep(this.dt, { keepGoal: true, range: 9 });
      }
      if (this._atGoal()) break;
      elapsed += this.dt;
      yield;
    }
    this._stopMove();
    this._fightOpts = null;
    this.moveGoal = null;
  }

  goTo(x, z, opts) { return this.moveTo(x, z, opts); }

  // Path-length aware timeout: length / 1.6 m/s + 15 s of slack.
  _travelTime(x, z) {
    const G = this.G, p = G.player;
    if (!p) return 30;
    let len = 0, ok = false;
    if (G.nav && typeof G.nav.path === 'function') {
      try {
        const path = G.nav.path(p.pos.x, p.pos.z, x, z);
        if (path && path.length > 1) {
          let px = p.pos.x, pz = p.pos.z;
          for (let i = 0; i < path.length; i++) {
            len += Math.hypot(path[i].x - px, path[i].z - pz);
            px = path[i].x; pz = path[i].z;
          }
          ok = true;
        }
      } catch (e) { ok = false; }
    }
    if (!ok) len = Math.hypot(x - p.pos.x, z - p.pos.z);
    return len / 1.6 + 15;
  }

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
        this.repath = 0.7;
        this._goalKey = key;
      }
    }
    if (this.path && this.path.length > 1 && !this._unstick) {
      let guard = 0;
      while (this.pathIndex < this.path.length - 1 && guard++ < 32) {
        const n = this.path[this.pathIndex];
        if (horiz(p.pos.x, p.pos.z, n.x, n.z) < 0.5) this.pathIndex++;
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
    if (this._grenadeHold > 0) it.grenade = true;
    // A target that is already inside 3.5 m must be engaged this frame even
    // if the target lock has not expired yet.
    if (!it.fire && this._combatFrame) {
      const t = this._threat;
      if (t && t.pos && t !== this.G.boss) {
        const p = this.G.player;
        if (p) {
          const d = horiz(p.pos.x, p.pos.z, t.pos.x, t.pos.z);
          if (d < 3.5) this._targetLockT = Math.max(this._targetLockT, 0.12);
        }
      }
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
    // A generic interaction must never put a carried civilian down.
    if (target.state === 'carried' && !opts.putDown) return;
    const G = this.G, p = G.player;
    const pos = this._targetPos(target, _point);
    const r = finite(target.r, 1.6);
    const approach = opts.approach !== false;
    if (approach && p) {
      const stop = clamp(r * 0.62, 0.35, 1.25);
      // Autoplay: an enemy already inside 5 m gets cleared before the walk
      // to the pickup starts, and the approach itself fights (a pickup is
      // not worth dying for).  The directed demo keeps the old order.
      if (this._autoplay && this._nearestThreat(5)) yield* this._clearNearbyThreat(5);
      yield* this.moveTo(pos.x, pos.z, { stop, run: !!opts.run, timeout: finite(opts.approachTimeout, 12), fight: !!opts.fight || !!this._autoplay });
    }
    const hold = finite(opts.hold, finite(target.hold, 0.25));
    const timeout = finite(opts.timeout, hold + 3);
    let t = 0;
    let total = 0;
    let started = false;
    this._setStatus('interacting');
    while (true) {
      total += this.dt;
      if (total > timeout + 12) break;
      // An enemy inside 3.5 m, or any damage, breaks the hold immediately:
      // fight first, then start the interaction again from zero.
      if (this._interactionThreat()) {
        this.intent.interact = false;
        this._stopMove();
        yield* this._clearNearbyThreat(3.5);
        t = 0;
        started = false;
        continue;
      }
      this._targetPos(target, pos);
      this.lookAt(pos.x, pos.y + (opts.lookY !== undefined ? opts.lookY : 0.35), pos.z);
      this.intent.interact = true;
      if (opts.fight) {
        // shove anything that gets inside arm's reach without breaking the hold
        const th = this._threatNear(2.6);
        if (th && this._meleeCd <= 0) { this.intent.melee = true; this._meleeCd = 0.9; }
      }
      if (!started) { this.intent.interactPressed = true; started = true; }
      if (target.taken || target.enabled === false || target.state === 'saved' || target.state === 'carried') break;
      if (hold <= 0 && t >= this.dt * 1.5) break;
      if (t >= hold && hold > 0 && opts.release !== false && target.kind !== 'generator') break;
      t += this.dt;
      if (t >= timeout) break;
      yield;
    }
    this.intent.interact = false;
    this._stopMove();
  }

  // Real delivery zone: mission.js auto-delivers a carried survivor inside
  // 5 m of (-16, -40); civilians.js parks them under the evac tent.
  _deliveryZone() {
    const G = this.G;
    let x = -16, z = -40, r = 5;
    if (G.level && G.level.evac) {
      x = G.level.evac.x; z = G.level.evac.z;
      r = Math.max(5, G.level.evac.r || 5);
    }
    return { x: x, z: z, r: r };
  }

  _inDeliveryZone(pos) {
    if (!pos) return false;
    const zone = this._deliveryZone();
    return Math.hypot(pos.x - zone.x, pos.z - zone.z) <= zone.r;
  }

  _deliveryReady(civ) {
    const G = this.G, p = G.player;
    if (!p || !civ || p.carrying !== civ) return false;
    if (civ.state === 'saved' || civ.state === 'dead') return false;
    const zone = this._deliveryZone();
    const d = Math.hypot(p.pos.x - zone.x, p.pos.z - zone.z);
    if (d > zone.r) return false;
    if (G.mission && G.mission.stage !== undefined) {
      if (G.mission.stage !== 2 && G.mission.stage !== 3) return false;
    }
    return true;
  }

  *_waitClearForPickup(radius) {
    let t = 0;
    while (t < 12) {
      if (!this._nearestThreat(radius)) return;
      this._combatStep(this.dt, { duration: 0.2, range: 18, force: true });
      t += this.dt;
      yield;
    }
  }

  *_clearNearbyThreat(radius) {
    let t = 0;
    while (t < 8) {
      if (!this._nearestThreat(radius)) return;
      this._combatStep(this.dt, { duration: 0.2, range: 18, force: true });
      t += this.dt;
      yield;
    }
  }

  _interactionThreat() {
    const G = this.G, p = G.player;
    if (!p) return false;
    if (this._interactHurt) { this._interactHurt = false; return true; }
    if (p.hurt > 0) return true;
    if (this._nearestThreat(3.5)) return true;
    return false;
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
    const G = this.G, p = G.player;
    if (!p) return;
    this._setStatus('rescuing ' + (civ.name || 'civilian'));
    // Pick her up first if we are not already carrying her.
    if (p.carrying !== civ) {
      if (civ.state === 'dead' || civ.state === 'saved') return;
      // If she was dropped outside the delivery zone, wait until no enemy is
      // within 6 m before going back for her.
      if (civ.state === 'dropped' && !this._inDeliveryZone(civ.pos)) {
        yield* this._waitClearForPickup(6);
      }
      yield* this.moveTo(civ.pos.x, civ.pos.z, { stop: 0.85, timeout: finite(opts.approachTimeout, 25), fight: true });
      yield* this.use(civ, { hold: 0.55, timeout: 2.5, approach: false, fight: true });
      yield* this.waitUntil(() => p.carrying === civ, 1.8);
    }
    if (p.carrying !== civ) return;
    this.setWeapon('pistol');
    // Deliver to the real zone centre, not to a nearby approximation.
    const zone = this._deliveryZone();
    const gx = zone.x, gz = zone.z;
    yield* this.moveTo(gx, gz, { stop: 0.35, run: false, timeout: finite(opts.timeout, 0) || this._travelTime(gx, gz), fight: true });
    // Check the real delivery condition before touching the put-down key.
    let ready = this._deliveryReady(civ);
    let t = 0;
    while (!ready && t < 2.5) {
      t += this.dt;
      ready = this._deliveryReady(civ);
      if (p.carrying !== civ || civ.state === 'saved') break;
      yield;
    }
    if (p.carrying === civ && civ.state !== 'saved' && this._deliveryReady(civ)) {
      let h = 0;
      while (h < 1.2 && p.carrying === civ && civ.state !== 'saved') {
        this.intent.interact = true;
        if (h === 0) this.intent.interactPressed = true;
        h += this.dt;
        yield;
      }
      this.intent.interact = false;
    }
    yield* this.waitUntil(() => civ.state === 'saved' || p.carrying !== civ, 2.5);
    if (p.carrying === civ && this._deliveryReady(civ)) {
      this.intent.interact = true;
      yield;
      this.intent.interact = false;
    }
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
    yield* this.waitUntil(() => this._aimError < this._aimTolerance() * 1.3, 0.85);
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

  // Cached line of sight: refreshed at most every 0.15 s per target so the
  // bot does not re-raycast the whole street every frame.
  _losVisible(z) {
    const G = this.G;
    if (!z || !z.pos) return false;
    const now = G.time || 0;
    let e = this._losCache.get(z);
    if (e && now - e.t < 0.15) return e.ok;
    let ok = true;
    if (G.physics && typeof G.physics.clear === 'function') {
      const pp = G.player;
      let ox, oy, oz;
      if (pp && typeof pp.eye === 'function') { pp.eye(_eye); ox = _eye.x; oy = _eye.y; oz = _eye.z; }
      else { this._cameraPosition(_cam); ox = _cam.x; oy = _cam.y; oz = _cam.z; }
      const ty = z.pos.y + (z.type === 'brute' ? 1.6 : 1.1);
      try { ok = !!G.physics.clear(ox, oy, oz, z.pos.x, ty, z.pos.z); }
      catch (err) { ok = true; }
    }
    const vis = ok ? now : (e && e.vis !== undefined ? e.vis : (e && e.ok ? e.t : -Infinity));
    this._losCache.set(z, { t: now, ok, vis });
    return ok;
  }

  // An enemy is a valid fight target if it is visible now, or was visible
  // within the last 3 s.  Anything else is ignored so the bot keeps moving.
  _losRecent(z) {
    const e = this._losCache.get(z);
    if (!e) return false;
    const now = this.G.time || 0;
    const vis = e.vis !== undefined ? e.vis : (e.ok ? e.t : -Infinity);
    return now - vis < 3;
  }

  _targetRadius(t) {
    if (!t) return 0.22;
    if (t.kind === 'barrel') return 0.35;
    if (t === this.G.boss) return 1.1;
    const s = (t.cfg && t.cfg.scale) ? t.cfg.scale : 1;
    return 0.5 * s;
  }

  // Visible first, then distance, then angle.  The current target is held for
  // at least 0.5 s so the bot does not flick between infected every frame.
  _selectTarget(maxDist = 42, optsKeepGoal) {
    const G = this.G, p = G.player;
    if (!G.zombies || !G.zombies.list || !p) return null;
    // Boarding: the helicopter is the objective, only point-blank threats
    // are worth a shot.
    maxDist = this._combatRange(maxDist);
    // Goal focus: outside a required fight, only engage what is within 9 m.
    // The path-blocker case is handled by moveTo()'s stuck combat step, which
    // calls _combatStep() with a tight range of its own.
    if (!this._requiredFight()) maxDist = Math.min(maxDist, 9);
    // Autoplay with a goal to keep: only what is inside 18 m is worth
    // stopping the path for.  Anything further is left for the objective.
    if (this._autoplay && optsKeepGoal) maxDist = Math.min(maxDist, KEEP_GOAL_FIRE_RANGE);
    const cur = this._threat;
    if (cur && cur.type && cur.pos && !cur.dead && cur.hp > 0 &&
        cur.state !== 'dead' && this._targetLockT > 0) {
      return cur;
    }
    let camX = 0, camY = 0, camZ = 1;
    if (G.camera) {
      this._cameraRayDir(_dir);
      camX = _dir.x; camY = _dir.y; camZ = _dir.z;
    }
    let best = null, bestScore = Infinity;
    let urgent = null, urgentD = Infinity;
    const list = G.zombies.list;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead') continue;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > maxDist) continue;
      if ((z.state === 'dormant' || z.alert < 0.2) && d > 4.5) continue;
      const vis = this._losVisible(z);
      if (!vis && !this._losRecent(z)) continue;
      // Immediate danger: anything inside 3.5 m, or inside 6 m and already
      // attacking / pouncing / closing, outranks whatever we were shooting.
      if (d < 3.5 || (d < 6.0 && (z.state === 'attack' || z.state === 'pounce' || z.state === 'charge' || z.state === 'chase'))) {
        if (d < urgentD) { urgentD = d; urgent = z; }
      }
      let ang = 0;
      if (d > 0.01) {
        const inv = 1 / d;
        const dot = (dx * inv) * camX + (dz * inv) * camZ;
        ang = Math.acos(clamp(dot, -1, 1));
      }
      let score = d + ang * 6;
      if (z.type === 'runner') score -= 3.0;
      else if (z.type === 'spitter') score -= 1.2;
      else if (z.type === 'brute') score += 2.0;
      if (z.state === 'attack' || z.state === 'charge') score -= 4.0;
      if (z.state === 'pounce') score -= 2.0;
      if (score < bestScore) { bestScore = score; best = z; }
    }
    if (urgent) { best = urgent; bestScore = -1e9; }
    if (best) this._targetLockT = 0.5;
    return best;
  }

  // Nearest infected and how many friends it has within 3 m.  Used to step
  // away from the group instead of standing in the middle of it.
  _findNearestGroup() {
    const G = this.G, p = G.player;
    this._nearestGroup = null;
    this._nearestGroupD = 0;
    if (!G.zombies || !G.zombies.list || !p) return null;
    let best = null, bd = Infinity;
    const list = G.zombies.list;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead') continue;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = z; }
    }
    if (!best) return null;
    let n = 0;
    const r2 = 3 * 3;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead') continue;
      const dx = z.pos.x - best.pos.x, dz = z.pos.z - best.pos.z;
      if (dx * dx + dz * dz <= r2) n++;
    }
    this._nearestGroup = best;
    this._nearestGroupD = Math.sqrt(bd);
    return best;
  }

  // Step back and sideways away from the nearest group.  Returns true when an
  // evade direction was applied this frame.
  _evadeFromGroup(target, dist) {
    const G = this.G, p = G.player;
    this._evadeAmount = 0;
    this._evadeRun = false;
    if (!p) return false;
    const g = this._findNearestGroup();
    if (!g) return false;
    const gd = this._nearestGroupD;
    // Only when the group is actually on top of us, or when we are busy
    // shooting something else (the boss) and a runner is closing in.
    const busy = target && target !== g && (target === G.boss || dist > 6);
    if (gd > 4.2 && !busy) return false;
    if (gd > 6.5) return false;
    let ax = p.pos.x - g.pos.x, az = p.pos.z - g.pos.z;
    let al = Math.hypot(ax, az);
    if (al < 1e-4) { ax = -Math.sin(p.aimYaw); az = -Math.cos(p.aimYaw); al = 1; }
    else { ax /= al; az /= al; }
    // back away from the group, plus a sideways component so we do not
    // simply retreat into the rest of the horde
    const sx = -az * this._strafeSign, sz = ax * this._strafeSign;
    let dx = ax * 0.85 + sx * 0.55;
    let dz = az * 0.85 + sz * 0.55;
    const l = Math.hypot(dx, dz);
    if (l < 1e-5) return false;
    this._evadeDir.set(dx / l, 0, dz / l);
    this._evadeAmount = gd < 2.2 ? 1.0 : 0.7;
    this._evadeRun = gd < 1.8;
    return true;
  }

  // A melee kick when something is inside 1.4 m and the gun is reloading.
  _meleeKick(target, dist) {
    const G = this.G, p = G.player, W = G.weapons;
    if (!p || !target || target === G.boss) return;
    if (dist > 1.4) return;
    if (!W || !W.reloading) return;
    if (this._meleeKickT > 0) return;
    this.intent.melee = true;
    this._meleeKickT = 0.55;
  }

  _moveToObjective(amount) {
    const G = this.G, p = G.player;
    const o = G.mission && G.mission.objective;
    if (!o || !p) { this._stopMove(); return; }
    const dx = o.x - p.pos.x, dz = o.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 2.0) { this._stopMove(); return; }
    this._setMoveWorld(dx, dz, amount, false);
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

  _groupCount(x, z, r) {
    const G = this.G;
    if (!G.zombies || !G.zombies.list) return 0;
    const r2 = r * r;
    let n = 0;
    for (let i = 0; i < G.zombies.list.length; i++) {
      const zz = G.zombies.list[i];
      if (!zz || zz.dead || zz.hp <= 0) continue;
      const dx = zz.pos.x - x, dz = zz.pos.z - z;
      if (dx * dx + dz * dz <= r2) n++;
    }
    return n;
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
        // Weak points: the exposed heart, otherwise the head.
        b.rig.bonePos('head', out);
        out.y += 0.08;
      } else out.copy(b.pos).setY(b.pos.y + 2.5);
      out.addScaledVector(b.vel, clamp(dist / 240, 0, 0.12));
      return out;
    }
    const z = target;
    const p = this.G.player;
    const scale = (z.cfg && z.cfg.scale) ? z.cfg.scale : 1;
    // Only walkers at knife range get the head; everything else gets the
    // chest.  The old "head beyond 14 m" rule put the ray 0.46 m above the
    // chest of a hunched walker and over the skull entirely.
    const head = z.type === 'walker' && dist < 6;
    let usedBone = false;
    if (z.rig && typeof z.rig.bonePos === 'function') {
      const bone = head ? 'head' : 'chest';
      try {
        z.rig.bonePos(bone, out);
        // A live bone is authoritative; a stale/zero socket falls back to the
        // body-space estimate below.
        if (isFinite(out.x) && isFinite(out.y) && isFinite(out.z) && out.lengthSq() > 1e-6) {
          usedBone = true;
          if (!head) out.y -= 0.05 * scale; // centre of the chest, not its top
        }
      } catch (e) { usedBone = false; }
    }
    if (!usedBone) {
      out.set(z.pos.x, z.pos.y + (head ? 1.55 * scale : 1.15 * scale), z.pos.z);
    }
    // Close range: the target can be inside the player's own capsule, which
    // would pitch the aim straight down.  Aim at chest height along the
    // horizontal direction to the target instead.
    if (dist < 2.2) {
      let ax = z.pos.x - p.pos.x, az = z.pos.z - p.pos.z;
      let al = Math.hypot(ax, az);
      if (al < 0.3) { ax = Math.sin(p.aimYaw); az = Math.cos(p.aimYaw); al = 1; }
      else { ax /= al; az /= al; }
      const push = Math.max(0, 1.4 - al);
      out.set(z.pos.x + ax * push, z.pos.y + (head ? 1.45 * scale : 1.15 * scale), z.pos.z + az * push);
    }
    const lead = clamp(dist / (z.type === 'runner' ? 130 : 200), 0.03, 0.25);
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

  // Allowed angular error scales with the target's apparent size: a close
  // target may be missed by a larger angle than a far one.
  _aimTolerance() {
    const t = this._threat;
    if (!t) return 0.021;
    const p = this.G.player;
    if (!p) return 0.021;
    let dist;
    if (t.kind === 'barrel') dist = horiz(p.pos.x, p.pos.z, t.x, t.z);
    else if (t.pos) dist = horiz(p.pos.x, p.pos.z, t.pos.x, t.pos.z);
    else return 0.021;
    const r = this._targetRadius(t) + 0.05;
    return Math.max(0.012, Math.atan(r / Math.max(0.5, dist)));
  }

  _canFire() {
    const G = this.G, p = G.player, W = G.weapons;
    if (!p || p.mode === 'dead' || p.mode === 'climb' || p.healing || p.grabbedBy) return false;
    if (!W || W.reloading || W.switchT > 0 || W.grenadeCook >= 0) return false;
    if (this._aimError > this._aimTolerance()) return false;
    return true;
  }

  _combatStep(dt, opts) {
    opts = opts || {};
    const G = this.G, p = G.player;
    // Boarding owns the frame: walk to the door, hold interact, shoot only
    // what is inside 3 m.
    if (this._boardingStep()) { this._combatFrame = true; return; }
    this._combatFrame = true;
    this._burstMove = false;
    this._forceCombat = !!opts.force;
    if (!p || p.mode === 'dead') { this._stopMove(); return; }
    const bossStage = this._bossStage();
    const boss = opts.boss ? this._bossTarget() : null;
    let target = p.carrying ? null : this._barrelOpportunity();
    if (!target && boss) target = boss;
    if (!target && !opts.boss) target = this._selectTarget(finite(opts.range, 42), !!opts.keepGoal);
    // Boss stage: any add inside 7 m is shot first, then the boss.
    if (bossStage && boss && (!target || target === boss)) {
      const add = this._selectTarget(7);
      if (add && add !== boss) target = add;
    }
    this._threat = target;

    // Goal focus: with fewer than two infected inside 9 m and no required
    // fight, keep moving to the objective instead of trading shots at range.
    if (!this._requiredFight() && !opts.keepGoal && !boss) {
      const close = this._countThreats(9);
      if (close < 2 && (!target || this._threatDist(target) > 9)) {
        this._burstLeft = 0;
        this._moveToObjective(0.6);
        this._maybeHeal();
        return;
      }
    }

    if (!target) {
      this._burstLeft = 0;
      if (opts.keepGoal) return;
      this.lookAhead();
      if (opts.noMove) this._stopMove();
      else if (opts.leash) this._moveTowardLeash(opts.leash, 0.35);
      else this._moveToObjective(0.5);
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
    const W = G.weapons;
    // A weapon with an empty magazine AND an empty reserve is dead weight: the
    // bot used to hold an empty shotgun for minutes while the rifle was full.
    // Pick by distance, then fall back through rifle -> shotgun -> pistol until
    // something actually has ammunition.
    let weapon = null;
    if (this._autoplay) {
      // Autoplay: shotgun only inside 5 m, and never while the rifle still
      // holds more than 60 rounds at anything past 4 m.
      weapon = this._autoplayWeapon(dist, carrying);
    } else if (carrying) {
      if (this._weaponLoaded(2)) weapon = 'pistol';
      else weapon = this._fallbackWeapon();
    } else if (dist < 6.0 && this._weaponLoaded(1)) {
      weapon = 'shotgun';
    } else if (dist > 24 && this._weaponLoaded(0)) {
      weapon = 'rifle';
    }
    if (!weapon && boss) weapon = this._weaponLoaded(0) ? 'rifle' : (this._weaponLoaded(2) ? 'pistol' : (this._weaponLoaded(1) ? 'shotgun' : null));
    if (!weapon) weapon = this._fallbackWeapon();
    if (p.grabbedBy) weapon = this._weaponLoaded(2) ? 'pistol' : weapon;
    // Whatever is in the hands right now is empty and something else is not:
    // switch this frame, not at the next target.
    if (weapon && this._currentEmpty() && this._weaponLoaded(this._weaponIndex(weapon))) {
      this._switchNow(weapon);
    } else if (!weapon) {
      // Nothing to shoot with at all: drop the gun, shove, and walk to the
      // nearest ammo pickup instead of standing there dry-firing.
      this._emptyHandsStep(dt, tp);
      this._maybeHeal();
      return;
    }
    this.setWeapon(weapon);

    if (W && W.reloading) {
      // keep backing off while the magazine goes in, and kick anything that
      // is already inside arm's reach
      const bx = p.pos.x - tp.x, bz = p.pos.z - tp.z;
      this._moveDir(bx, bz, 0.8, false);
      this._meleeKick(target, dist);
      this._maybeHeal();
      return;
    }
    if (W && W.slots) {
      const s = W.slots[this._weaponIndex(weapon)];
      if (s && s.mag <= 0) this.intent.reload = true;
    }
    // Stand still for the length of a burst: the rifle is accurate enough
    // while aiming that movement is pure loss at anything past 6 m.
    if (dist > 6 && this._burstLeft > 0) this._burstMove = true;

    // Grenade groups of four or more within 6 m of the aim point.
    if (this._grenadeHold <= 0 && this._grenadeCd <= 0 && G.inventory && G.inventory.grenades > 0 && !boss && !p.carrying) {
      const n = this._groupCount(aim.x, aim.z, 6.0);
      if (n >= 4) {
        this._computeGrenadeAim(_v1.set(aim.x, aim.y, aim.z));
        this.aimOverride = this._override;
        this._grenadeHold = 0.75;
        this._grenadeCd = 5.0;
      }
    }

    // Keep 9..14 m from the boss, 5..9 m from infected: advance past the far
    // edge, retreat inside the near edge, circle in between.
    let dx = 0, dz = 0, amount = 0.45, run = false;
    const desired = boss ? 11.5 : 7.0;
    const far = boss ? 14.0 : desired + 2.0;
    const near = boss ? 9.0 : desired - 2.0;
    if (dist > far) {
      dx = tp.x - p.pos.x; dz = tp.z - p.pos.z;
      amount = 0.9; run = dist > 12 || (boss && dist > 16);
    } else if (dist < near) {
      dx = p.pos.x - tp.x; dz = p.pos.z - tp.z;
      amount = 0.8; run = dist < 2.2;
    } else {
      dx = -(tp.z - p.pos.z) * this._strafeSign;
      dz = (tp.x - p.pos.x) * this._strafeSign;
      amount = boss ? 0.6 : 0.42;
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
    } else if (this._bossEvade(target, dist)) {
      // Boss wind-up: sprint away; active phase: dodge roll across the line.
      dx = 0; dz = 0; amount = 0; run = false;
      if (opts.noMove) this._stopMove();
    } else if (this._burstMove) {
      // Plant the feet for the burst.
      dx = 0; dz = 0; amount = 0; run = false;
    } else if (this._evadeFromGroup(target, dist)) {
      // step back and sideways away from the nearest group while shooting
      dx = this._evadeDir.x; dz = this._evadeDir.z;
      amount = this._evadeAmount; run = this._evadeRun;
    }
    // While carrying we never plant the feet for a burst and never stop to
    // fight: keep moving toward the objective and shoot the pistol on the
    // way.  This is the only safe way to move a survivor through the horde.
    if (carrying) {
      this._burstMove = false;
      if (this.moveGoal) {
        const gx = this.moveGoal.x - p.pos.x, gz = this.moveGoal.z - p.pos.z;
        const gl = Math.hypot(gx, gz);
        if (gl > 0.5) {
          dx = gx / gl; dz = gz / gl;
          amount = Math.max(amount, 0.75); run = false;
        }
      } else if (target) {
        const ax = p.pos.x - tp.x, az = p.pos.z - tp.z;
        const al = Math.hypot(ax, az) || 1;
        dx = ax / al; dz = az / al;
        amount = Math.max(amount, 0.6); run = false;
      }
    }
    // Autoplay with a goal to keep: the path owns the movement.  A target
    // further than 3.2 m never gets to overwrite _navStep(); a closer one
    // gets at most 0.7 s of evasive movement before the path takes over for
    // at least 1.6 s.  Without this the bot strafes in place forever and the
    // path index never advances.
    let keepPath = false;
    if (this._autoplay && opts.keepGoal && this.moveGoal && !boss) {
      if (dist > KEEP_GOAL_FIGHT_RANGE) {
        keepPath = true;
        this._evadeT = 0;
      } else if (this._pathHoldT > 0) {
        keepPath = true;
      } else {
        this._evadeT += dt;
        if (this._evadeT >= EVADE_MAX) {
          this._evadeT = 0;
          this._pathHoldT = PATH_HOLD;
          keepPath = true;
        }
      }
    }
    if (keepPath) {
      // Re-assert the path movement that _combatStep was about to overwrite.
      this._navStep();
    } else if (opts.noMove) this._stopMove();
    else if (amount > 0) this._moveDir(dx, dz, amount, run);
    else this._stopMove();

    // Shove first when something is inside arm's reach, then back off and shoot.
    if (dist < 1.3 && this._meleeCd <= 0 && !boss) {
      this.intent.melee = true;
      this._meleeCd = 0.9;
    }
    this._meleeKick(target, dist);
    this._maybeReload();
    if (boss && boss.actionPhase !== 'active') this._maybeHeal(true);
    else this._maybeHeal();
    if (this._canFire() && this._losTo(aim.x, aim.y, aim.z) && !this._civilianBlock(aim.x, aim.y, aim.z)) {
      // Autoplay with a goal to keep: only shoot what is close or what is
      // walking towards us.  Everything else is left alone until the path
      // has done its job.
      if (this._autoplay && opts.keepGoal && !this._autoplayWorthShot(dist, target)) {
        this._burstLeft = 0;
      } else {
        this._fireWeapon(dt, dist, target);
      }
    }
  }

  _weaponOwned(i) {
    const W = this.G.weapons;
    return !!(W && W.slots && W.slots[i] && W.slots[i].owned);
  }

  _weaponIdOf(i) {
    const W = this.G.weapons;
    if (!W || !W.slots || !W.slots[i]) return '';
    const s = W.slots[i];
    return s.id || (i === 1 ? 'shotgun' : i === 2 ? 'pistol' : 'rifle');
  }

  // A slot counts as usable only when it is owned and holds at least one round
  // in the magazine or in the reserve.
  _weaponLoaded(i) {
    const W = this.G.weapons;
    if (!W || !W.slots || !W.slots[i]) return false;
    const s = W.slots[i];
    if (!s.owned) return false;
    return (finite(s.mag, 0) + finite(s.reserve, 0)) > 0;
  }

  // The weapon currently in the hands, if it has nothing left to fire.
  _currentEmpty() {
    const W = this.G.weapons;
    if (!W || !W.slots) return false;
    const s = W.slots[W.current];
    if (!s || !s.owned) return false;
    return (finite(s.mag, 0) + finite(s.reserve, 0)) <= 0;
  }

  // Preferred order when the distance-based choice is empty: rifle, shotgun,
  // pistol.  Returns the id of the first loaded one, or null.
  _fallbackWeapon() {
    if (this._weaponLoaded(0)) return 'rifle';
    if (this._weaponLoaded(1)) return 'shotgun';
    if (this._weaponLoaded(2)) return 'pistol';
    return null;
  }

  // Switch immediately: the intent slot field is consumed by _buildIntent on
  // the same frame, so the swap is not deferred to the next target.
  _switchNow(id) {
    const idx = this._weaponIndex(id);
    const W = this.G.weapons;
    if (idx < 0 || !W || !W.slots || !W.slots[idx] || !W.slots[idx].owned) return;
    if (W.current === idx) return;
    this.weaponDesired = id;
    this._weaponCd = 0;
    this.intent.slot = idx;
    this._weaponCd = 0.28;
  }

  // No ammunition anywhere: shove what is close and walk to the nearest ammo
  // pickup.  Returns true when the frame was owned by this fallback.
  _emptyHandsStep(dt, tp) {
    const G = this.G, p = G.player;
    if (!p) return true;
    this.lookAhead();
    const close = this._threatNear(1.4);
    if (close && this._meleeCd <= 0) {
      this.intent.melee = true;
      this._meleeCd = 0.9;
    }
    const ammo = this._nearestAmmo();
    if (ammo) {
      const dx = ammo.x - p.pos.x, dz = ammo.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.9) {
        this._setMoveWorld(dx, dz, 1, true);
        this._setStatus('seeking ammo');
        return true;
      }
      this._stopMove();
      this.intent.interact = true;
      this.intent.interactPressed = true;
      return true;
    }
    // No ammo on the ground either: back off from the target and shove.
    if (tp) {
      const ax = p.pos.x - tp.x, az = p.pos.z - tp.z;
      const al = Math.hypot(ax, az) || 1;
      this._setMoveWorld(ax / al, az / al, 0.6, false);
    } else this._stopMove();
    return true;
  }

  // Nearest live ammo pickup of any kind, optionally limited to maxDist.
  _nearestAmmo(maxDist) {
    const G = this.G, p = G.player;
    const list = G.pickups && G.pickups.list;
    if (!list || !p) return null;
    const lim = maxDist > 0 ? maxDist : Infinity;
    let best = null, bd = lim * lim;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || e.taken) continue;
      const t = e.type || '';
      if (t !== 'ammo_rifle' && t !== 'ammo_shell' && t !== 'ammo_pistol' && t !== 'ammo') continue;
      const dx = e.x - p.pos.x, dz = e.z - p.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = e; }
    }
    return best;
  }

  // Rifle rounds in the magazine plus the reserve.
  _rifleRounds() {
    const W = this.G.weapons;
    if (!W || !W.slots || !W.slots[0]) return 0;
    const s = W.slots[0];
    return finite(s.mag, 0) + finite(s.reserve, 0);
  }

  // Autoplay ammunition discipline: never fire at a target that is walking
  // away beyond KEEP_GOAL_LOOSE_FIRE metres.  Close targets and anything
  // closing on us are always worth a round.
  _autoplayWorthShot(dist, target) {
    if (dist < KEEP_GOAL_LOOSE_FIRE) return true;
    if (!target || !target.pos || !target.vel) return true;
    const p = this.G.player;
    if (!p) return true;
    const tx = p.pos.x - target.pos.x, tz = p.pos.z - target.pos.z;
    const l = Math.hypot(tx, tz);
    if (l < 1e-4) return true;
    // Positive dot product: the target's velocity points at us.
    return (target.vel.x * tx + target.vel.z * tz) / l > 0;
  }

  // Autoplay weapon choice: the shotgun is a point-blank weapon only.  It is
  // never drawn while the rifle still holds more than 60 rounds and the
  // target is further than 4 m.
  _autoplayWeapon(dist, carrying) {
    if (carrying) return this._weaponLoaded(2) ? 'pistol' : this._fallbackWeapon();
    const rifleLoaded = this._weaponLoaded(0);
    const rifleRounds = this._rifleRounds();
    if (dist < SHOTGUN_RANGE && this._weaponLoaded(1)) return 'shotgun';
    if (dist > 24 && rifleLoaded) return 'rifle';
    if (rifleLoaded) return 'rifle';
    if (this._weaponLoaded(2)) return 'pistol';
    if (this._weaponLoaded(1)) return 'shotgun';
    return null;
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
    // Boss wind-up: roll sideways across the attack line, never away from it.
    const b0 = G.boss;
    if (b0 && b0.active && b0.state === 'combat' && b0.actionPhase === 'windup' &&
        b0.action && b0.action.kind !== 'screech' && b0.action.kind !== 'roar') {
      const bx = p.pos.x - b0.pos.x, bz = p.pos.z - b0.pos.z;
      const bl = Math.hypot(bx, bz) || 1;
      this._dodgeDir.set(-bz / bl * this._strafeSign, 0, bx / bl * this._strafeSign);
      this._dodgeAmount = 1; this._dodgeRun = true;
      return;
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

  _maybeHeal(force) {
    const G = this.G, p = G.player;
    if (!p || p.healing || this._healCd > 0 || p.hp >= 45 || p.hp <= 0) return;
    // Heal below 45 as soon as nothing is nearer than 5 m, unless the boss
    // fight forces it (the bot would otherwise never break off to heal).
    if (!force && this._threatNear(5)) return;
    const inv = G.inventory;
    if (!inv || inv.medkits <= 0) {
      // No medkit: retreat toward the last safe point / nearest medical
      // pickup instead of standing in the open at 30 hp.
      if (this._medCd <= 0) { this._medCd = 1.0; this._lowHpRetreat(); }
      return;
    }
    this.intent.heal = true;
    this._healCd = 3.0;
  }

  _fireWeapon(dt, dist, target) {
    const G = this.G, W = G.weapons, it = this.intent;
    if (!W || this._shotClock > 0 || this._burstPause > 0) return;
    const idx = W.current;
    const s = W.slots[idx];
    if (!s || s.mag <= 0) {
      // The weapon in the hands is dry: swap to a loaded one immediately.
      const alt = this._fallbackWeapon();
      if (alt && alt !== (s.id || (idx === 1 ? 'shotgun' : idx === 2 ? 'pistol' : 'rifle'))) {
        this._switchNow(alt);
        this._shotClock = 0.2;
        return;
      }
      it.reload = true; return;
    }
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
      this._shotClock = 0.16;
      if (this._burstLeft <= 0) this._burstPause = 0.18;
    } else {
      const first = this._burstLeft <= 0;
      // Autoplay: fixed 3 round bursts.  The random 3..5 burst lets the bloom
      // stack on the last rounds of a burst for no benefit.
      if (first) this._burstLeft = this._autoplay ? 3 : (3 + (G.rng.next() * 3 | 0));
      it.fire = true;
      it.firePressed = first;
      this._burstLeft--;
      this._shotClock = 0.098;
      if (this._burstLeft <= 0) this._burstPause = 0.18 + (this._autoplay ? 0 : G.rng.range(0, 0.06));
    }
    if (target === G.boss && dist > 20) this._shotClock += 0.025;
  }

  _threatDist(t) {
    const p = this.G.player;
    if (!t || !p) return Infinity;
    if (t.kind === 'barrel') return Math.hypot(t.x - p.pos.x, t.z - p.pos.z);
    if (t.pos) return Math.hypot(t.pos.x - p.pos.x, t.pos.z - p.pos.z);
    return Infinity;
  }

  _shootPointStep(pt, dt, barrel) {
    const G = this.G, it = this.intent, W = G.weapons;
    if (!W || W.reloading || W.switchT > 0 || this._shotClock > 0) return;
    if (!this._canFire() || !this._losTo(pt.x, pt.y, pt.z) || this._civilianBlock(pt.x, pt.y, pt.z)) return;
    const s = W.slots[W.current];
    if (!s || s.mag <= 0) {
      // Empty in hand: switch to whatever is loaded right now instead of
      // reloading a weapon that has no reserve left.
      const alt = this._fallbackWeapon();
      if (alt && alt !== this._weaponIdOf(W.current)) { this._switchNow(alt); this._shotClock = 0.2; return; }
      it.reload = true; this._shotClock = 0.3; return;
    }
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
    this._deadT = 0;
    while (guard++ < 60000) {
      if (G.state === 'won') break;
      if (G.state === 'dead') {
        // Retry from the checkpoint after 2 s, exactly like the menu button.
        this._deadT += this.dt;
        this._stopMove();
        this.lookAhead();
        if (this._deadT > 2.0) {
          this._deadT = 0;
          this._retries++;
          if (this._retries > 12) {
            this._setStatus('retries exhausted');
            this.gen = null;
            this._fightOpts = null;
            this._moving = false;
            return;
          }
          this._retryCheckpoint();
        }
        yield;
        continue;
      }
      this._deadT = 0;
      if (G.state !== 'play') { yield; continue; }
      const m = G.mission;
      if (!m) { yield* this.idle(1); continue; }
      const stage = m.stage;
      // A new stage is a new objective: drop every goal, path and fight the
      // previous stage was driving, or the bot keeps walking to the old one.
      if (this._autoStage !== stage) {
        this._autoStage = stage;
        this.moveGoal = null;
        this.path = null;
        this.pathIndex = 0;
        this.repath = 0;
        this._goalKey = '';
        this._fightOpts = null;
        this._unstick = null;
      this._boardGoal = null;
      this._boardHeli = false;
      this._forceCombat = false;
      this._evadeT = 0;
      this._pathHoldT = 0;
      this._setStatus('stage ' + stage);
      }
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
        if (o) yield* this.moveTo(o.x, o.z, { run: true, fight: true, stop: 1.2, timeout: this._travelTime(o.x, o.z) });
        else yield* this.fight({ duration: 0.5 });
      }
      yield;
    }
    this._setStatus(G.state === 'won' ? 'mission complete' : 'autoplay stopped');
  }

  *_autoStage0() {
    const m = this.G.mission;
    yield* this.moveTo(-8.5, 36, { run: true, fight: true, stop: 1.0, timeout: this._travelTime(-8.5, 36) });
    if (m.stage === 0) yield* this.moveTo(-14, 37.5, { fight: true, stop: 1.0, timeout: this._travelTime(-14, 37.5) });
    yield* this.collectNearby('ammo_rifle', 10);
  }

  *_autoStage1() {
    const maya = this._findCiv('Maya Torres');
    if (!maya || maya.state === 'dead' || maya.state === 'saved') { yield* this.idle(0.5); return; }
    if (maya.state === 'waiting' || maya.state === 'dropped') {
      if (maya.state === 'dropped' && !this._inDeliveryZone(maya.pos)) {
        yield* this._waitClearForPickup(6);
      }
      yield* this.moveTo(maya.pos.x, maya.pos.z, { fight: true, stop: 0.8, timeout: this._travelTime(maya.pos.x, maya.pos.z) });
      yield* this.use(maya, { hold: 0.55, timeout: 3, approach: false, fight: true });
    } else yield* this.idle(0.4);
  }

  *_autoStage2() {
    const G = this.G;
    const maya = this._findCiv('Maya Torres');
    if (!maya) { yield* this.idle(0.5); return; }
    if (maya.state === 'saved' || maya.state === 'dead') { yield* this.idle(0.5); return; }
    yield* this.carry(maya, -16, -40, { timeout: this._travelTime(-16, -40) });
  }

  *_autoStage3() {
    const G = this.G, m = G.mission;
    // If we are already carrying a survivor, deliver them first.
    if (G.player.carrying) {
      const c = G.player.carrying;
      yield* this.carry(c, -16, -40, { timeout: this._travelTime(-16, -40) });
      return;
    }
    // Below 40 rifle rounds in total, ammunition comes before the next
    // rescue: walk to the nearest ammo pickup inside 25 m and take it.
    if (this._autoplay && this._rifleRounds() < 40) {
      const ammo = this._nearestAmmo(25);
      if (ammo) {
        const ad = Math.hypot(ammo.x - G.player.pos.x, ammo.z - G.player.pos.z);
        if (ad > 1.1) {
          yield* this.moveTo(ammo.x, ammo.z, { stop: 0.9, run: true, timeout: this._travelTime(ammo.x, ammo.z), fight: true });
        }
        yield* this.use(ammo, { hold: 0.3, timeout: 2.5, approach: false, fight: true });
      }
    }
    // Grab medical supplies on the way, but never at the cost of a rescue.
    if (G.inventory && G.inventory.medkits < 2) yield* this.collectNearby('medkit', 14);
    let target = null;
    const civs = G.civilians.list;
    for (let i = 0; i < civs.length; i++) {
      const c = civs[i];
      if (!c || c.state === 'saved' || c.state === 'dead' || c.state === 'carried') continue;
      if (c.name === 'Maya Torres') continue;
      target = c;
      break;
    }
    if (!target) {
      yield* this.fight({ duration: 0.5, leash: { x: 8.5, z: -10, r: 12 } });
      return;
    }
    // carry() picks up, waits for a clear moment if she was dropped, and
    // delivers to the real evac zone centre.
    yield* this.carry(target, -16, -40, { timeout: this._travelTime(-16, -40) });
  }

  *_autoStage4() {
    const G = this.G, m = G.mission;
    if (!m.generatorOn) {
      const target = this._generatorTarget();
      if (target) {
        // press it as soon as it is reachable, and keep fighting on the way
        yield* this.use(target, { hold: 3.1, timeout: 18, fight: true, approachTimeout: this._travelTime(target.x, target.z) });
      } else {
        yield* this.moveTo(-9, -19.5, { fight: true, stop: 1.4, timeout: this._travelTime(-9, -19.5) });
      }
    } else {
      // defend the checkpoint: fight, grab medkits, do not stand still
      yield* this.fight({ duration: 0.55, leash: { x: -9, z: -19.5, r: 9 } });
      if (G.inventory && G.inventory.medkits < 2) yield* this.collectNearby('medkit', 10);
      yield* this.collectNearby('ammo_rifle', 10);
      yield* this.collectNearby('ammo_shell', 10);
    }
  }

  *_autoStage5() {
    const G = this.G, b = G.boss, m = G.mission, p = G.player;
    if (!b || !b.active) {
      const o = m.objective;
      if (o) yield* this.moveTo(o.x, o.z, { run: true, fight: true, stop: 2, timeout: this._travelTime(o.x, o.z) });
      else yield* this.idle(0.5);
      return;
    }
    // The intro is not a fight: hold position, keep the camera on the boss,
    // and let the director open the add clock when the landing lands.
    if (b.introActive) {
      this.lookAt(b.pos.x, b.pos.y + 3.2, b.pos.z);
      this._stopMove();
      yield;
      return;
    }
    // Supply run: below 50 hp or below 45 reserve rifle rounds, walk to the
    // nearest live cache.  The cache is re-evaluated every frame so a taken
    // one is dropped immediately.
    const supply = this._supplyTarget();
    if (supply) {
      const d = Math.hypot(p.pos.x - supply.x, p.pos.z - supply.z);
      if (d > 1.6) {
        yield* this.moveTo(supply.x, supply.z, { run: true, fight: true, stop: 1.4, timeout: 6 });
      } else {
        // Stand on the cache: the pickups are taken by walking over them.
        this._stopMove();
        yield* this.fight({ duration: 0.4, boss: true, leash: { x: supply.x, z: supply.z, r: 3 } });
      }
      return;
    }
    // Fight: adds inside 7 m first (handled in _combatStep), then the boss.
    yield* this.fight({ duration: 0.85, boss: true, leash: { x: 0, z: -58, r: 22 } });
    // Throw at the boss when it lands from a dive/leap, and whenever it is
    // grounded and we have a grenade ready.
    const landed = b.landedT > 0 && b.landedT < 1.4;
    if (b.active && b.grounded && b.state === 'combat' && G.inventory.grenades > 0 &&
        this._autoGrenadeCd <= 0 && (landed || this._bossWasFlying)) {
      yield* this.throwGrenade(() => b.pos);
      this._autoGrenadeCd = 6.5;
    }
    this._bossWasFlying = !!b.flying;
    if (p.hp < 45 && G.inventory && G.inventory.medkits > 0) yield* this.heal();
    yield* this.collectNearby('medkit', 7);
    yield* this.collectNearby('ammo_rifle', 7);
  }

  *_autoStage6() {
    const G = this.G, h = G.heli, p = G.player;
    if (!h) { yield* this.idle(0.5); return; }
    if (h.state !== 'ground') {
      // The helicopter is still inbound: hold the pad and fight off what
      // comes, but never walk away from it.
      yield* this.fight({ duration: 0.5, leash: { x: 0, z: -60, r: 9 } });
      return;
    }
    // On the ground: walk to the standing point beside the door first, then
    // let _boardingStep() own the frame (it looks at the door and holds the
    // interact key).  The door moves with the settling helicopter, so the
    // standing point is recomputed every frame.
    this._updateBoarding();
    let t = 0;
    while (t < 20 && G.mission && G.mission.stage === 6) {
      const stand = this._heliStand();
      const sd = Math.hypot(stand.x - p.pos.x, stand.z - p.pos.z);
      if (sd > 0.7) {
        yield* this.moveTo(stand.x, stand.z, { stop: 0.7, run: true, timeout: 14 });
        continue;
      }
      this._boardingStep();
      t += this.dt;
      yield;
    }
    this.intent.interact = false;
    this._stopMove();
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

  _retryCheckpoint() {
    const G = this.G;
    if (G.mission) {
      G.mission.pendingRespawn = false;
      G.mission.deathT = 0;
      if (typeof G.mission.restart === 'function') G.mission.restart();
    }
    const p = G.player;
    if (p) {
      p.dead = false;
      p.mode = 'ground';
      p.hp = p.maxHp || 100;
      p.vel.set(0, 0, 0);
      p.ragdoll = null;
      p.grabbedBy = null;
      p.carrying = null;
      p.healing = false;
      p.meleeActive = false;
      p.grenadeActive = false;
      p.putdown = null;
      p.climb = null;
      p.ladder = null;
      p.invulnerable = false;
      p.stamina = 100;
      p.hurt = 0;
      p.flinch = 0;
      p.hitInvuln = 0;
      p.grabInvuln = 0;
      if (p.rig) {
        p.rig.reset();
        p.rig.root.visible = true;
        if (!p.rig.root.parent && G.scene) G.scene.add(p.rig.root);
      }
      if (p.anim && typeof p.anim.setBodyHidden === 'function') p.anim.setBodyHidden(false);
    }
    G.state = 'play';
    G.timeScale = 1;
    G._deathT = 0;
    G._deathMenuShown = true;
  }

  startAutoplay() {
    this._retries = 0;
    this._deadT = 0;
    this._autoStage = -1;
    this._boardHeli = false;
    this._boardGoal = null;
    this._autoplay = true;
    this._evadeT = 0;
    this._pathHoldT = 0;
    this.script(this.autoplay);
    return this;
  }

  dispose() {
    this.gen = null;
    this._fightOpts = null;
    this._stopMove();
    for (let i = 0; i < this._offBoss.length; i++) {
      try { this._offBoss[i](); } catch (e) { /* already torn down */ }
    }
    this._offBoss.length = 0;
  }
}

export default Bot;
