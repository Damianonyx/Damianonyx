import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep, TAU } from '../core/math.js';
import { Rng } from '../core/rng.js';
import { valueNoise } from '../player/camera.js';
import { Bot } from './bot.js';

export const DURATION = 45;
export const SEGMENTS = [
  { id: 'arrival', start: 0, end: 6 },
  { id: 'supermarket', start: 6, end: 12 },
  { id: 'street_fight', start: 12, end: 22 },
  { id: 'rescue', start: 22, end: 29 },
  { id: 'interaction', start: 29, end: 32.5 },
  { id: 'boss', start: 32.5, end: 45 },
];

const FIXED_DT = 1 / 30;
const EMPTY = Object.freeze({});
// Per-segment time of day: exploration day, supermarket/combat late afternoon,
// rescue sunset, night street, boss night storm.
const SEGMENT_TOD = [0.05, 0.20, 0.20, 0.50, 0.85, 1.0];
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _subject = new THREE.Vector3();

function finite(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
function horiz(ax, az, bx, bz) { return Math.hypot(bx - ax, bz - az); }
function segmentAt(time) {
  for (let i = SEGMENTS.length - 1; i >= 0; i--) {
    if (time >= SEGMENTS[i].start) return i;
  }
  return 0;
}

export class Demo {
  constructor(G) {
    this.G = G;
    // record.mjs reads window.LX.demo.SEGMENTS off the instance.
    this.SEGMENTS = SEGMENTS;
    this.active = false;
    this.done = false;
    this.time = 0;
    this.segmentIndex = -1;
    this.segmentTime = 0;
    this.intent = null;
    this.bot = new Bot(G);
    this._botFn = () => this.intent;
    this.advance = (dt) => this._advance(dt);

    this._cine = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 55, blend: 0 };
    this._desiredPos = new THREE.Vector3();
    this._desiredLook = new THREE.Vector3();
    this._cinePos = new THREE.Vector3();
    this._cineLook = new THREE.Vector3();
    this._cineFov = 55;
    this._shotKey = '';
    this._cut = true;
    this._cueFlags = Object.create(null);
    this.tod = 0;
    this._overlay = { title: 0, end: 0, fade: 0, letterbox: 0 };
    this._saved = null;
    this._initial = null;
    this._hudOriginalDraw = null;
    this._hudWrapped = false;
    this._marketZombie = null;
    this._marketAmmo = null;
    this._marketMedkit = null;
    this._maya = null;
    this._rescueCut = false;
    this._survivorAnnounced = false;
    this._bossDeathAnnounced = false;
  }

  // -------------------------------------------------------------------------
  // lifecycle
  // -------------------------------------------------------------------------
  start() {
    if (this.active) return this;
    this._capture();
    this.active = true;
    this.done = false;
    this.time = 0;
    this.segmentIndex = -1;
    this.G.state = 'play';
    if (this.G.input && typeof this.G.input.setBot === 'function') this.G.input.setBot(this._botFn);
    this._installHudOverlay();
    this._enterSegment(0, true);
    return this;
  }

  stop() {
    this.active = false;
    this.done = true;
    if (this.G.input && typeof this.G.input.clearBot === 'function') this.G.input.clearBot();
    this.bot.dispose();
    this.intent = null;
    if (this.G.camCtl) {
      this.G.camCtl.setCine(null);
      this.G.camCtl.setMode(this._saved && this._saved.camMode ? this._saved.camMode : 'follow');
    }
    if (this.G.hud) { this.G.hud.visible = true; this.G.hud.opacity = 1; }
    if (this.G.gfx && this.G.gfx.cinema) {
      this.G.gfx.cinema.letterbox = 0;
      this.G.gfx.cinema.dof = 0;
      this.G.gfx.cinema.motionBlur = 0;
    }
    this._uninstallHudOverlay();
    this._restore();
    return this;
  }

  seekSegment(i) {
    i = clamp(i | 0, 0, SEGMENTS.length - 1);
    this.done = false;
    if (!this.active) {
      this._capture();
      this.active = true;
      this.done = false;
      this.G.state = 'play';
      if (this.G.input && typeof this.G.input.setBot === 'function') this.G.input.setBot(this._botFn);
      this._installHudOverlay();
    }
    this._enterSegment(i, true);
    return this;
  }

  update(dt) {
    if (!this.active) return this.intent;
    dt = clamp(finite(dt, 0), 0, FIXED_DT);
    if (dt <= 0) {
      this.intent = this.bot.update(0);
      this._updateCamera(0);
      this._updateOverlay();
      return this.intent;
    }
    this.time += dt;
    // Keep G.time pinned to the demo clock even between advances so cues and
    // the audio log are stamped with the exact demo time.
    this.G.time = this.time;
    if (this.time >= DURATION) {
      this.time = DURATION;
      this.segmentTime = DURATION - SEGMENTS[SEGMENTS.length - 1].start;
      const out = this.bot.update(dt);
      this.intent = out;
      this._updateCamera(dt);
      this._updateOverlay();
      // In manual mode (record.mjs / tests) freeze at the end instead of
      // restoring the pre-demo state: the audio log must stay at t=45.
      if (this.G.manual) { this.active = false; this.done = true; }
      else this.stop();
      return out;
    }
    const idx = segmentAt(this.time);
    if (idx !== this.segmentIndex) this._enterSegment(idx, false);
    this.segmentTime = this.time - SEGMENTS[this.segmentIndex].start;
    this.intent = this.bot.update(dt);
    this._segmentUpdate(dt);
    this._updateOverlay();
    return this.intent;
  }

  // -------------------------------------------------------------------------
  // segment setup — every segment is independently deterministic
  // -------------------------------------------------------------------------
  _enterSegment(i, resetTime) {
    const seg = SEGMENTS[i];
    this.segmentIndex = i;
    this.segmentTime = 0;
    if (resetTime) this.time = seg.start;
    this._cueFlags = Object.create(null);
    this._shotKey = '';
    this._cut = true;
    this._rescueCut = false;
    this._survivorAnnounced = false;
    this._bossDeathAnnounced = false;
    this._marketZombie = null;
    this._marketAmmo = null;
    this._marketMedkit = null;
    this._maya = null;

    this._applySegmentTod(i);
    this._setupSegment(i);
    this.bot.reset();
    this.bot.lookAhead();
    this.intent = this.bot.update(0);
    this._warmup(i);
    this._postSetupSegment(i);
    this.bot.reset();
    this.bot.script(this._scriptForSegment(i));
    this.intent = this.bot.update(0);
    this._updateCamera(0);
    this._updateOverlay();
  }

  _warmup(i) {
    const durations = [1.0, 0.8, 0.8, 0.8, 0.6, 0.8];
    const dur = durations[i] || 0.8;
    const steps = Math.max(1, Math.round(dur * 30));
    // Warm-up only settles the simulation; it must not pollute the audio log
    // (engine.js stamps G.time, which is pinned to the segment start here).
    const audio = this.G.audio;
    const savedLog = audio ? audio.log : null;
    if (audio) audio.log = null;
    for (let s = 0; s < steps; s++) this._advance(FIXED_DT);
    if (audio) audio.log = savedLog;
  }

  _advance(dt) {
    const G = this.G;
    G.dt = dt;
    // The demo clock is the master clock.  engine.js stamps every audio event
    // with G.time, and record.mjs renders the log from t0=0 for 45 s, so
    // G.time must equal demo time (SEGMENTS are contiguous 0..45).
    G.time = this.time;
    G.frame = (G.frame || 0) + 1;
    const it = this.intent || EMPTY;
    if (G.player && typeof G.player.update === 'function') G.player.update(dt, it);
    if (G.weapons && typeof G.weapons.update === 'function') G.weapons.update(dt, it);
    if (G.zombies && typeof G.zombies.update === 'function') G.zombies.update(dt);
    if (G.boss && typeof G.boss.update === 'function') G.boss.update(dt);
    if (G.civilians && typeof G.civilians.update === 'function') G.civilians.update(dt);
    if (G.props && typeof G.props.update === 'function') G.props.update(dt);
    if (G.pickups && typeof G.pickups.update === 'function') G.pickups.update(dt);
    if (G.city && typeof G.city.update === 'function') G.city.update(dt, G.time);
    if (G.dressing && typeof G.dressing.update === 'function') G.dressing.update(dt, G.time);
    if (G.mission && typeof G.mission.update === 'function') G.mission.update(dt);
    if (G.heli && typeof G.heli.update === 'function') G.heli.update(dt);
    if (G.fx && typeof G.fx.update === 'function') G.fx.update(dt);
    if (G.audio && typeof G.audio.update === 'function') G.audio.update(dt);
    if (G.weather && typeof G.weather.update === 'function') G.weather.update(dt);
    if (G.hud && typeof G.hud.update === 'function') G.hud.update(dt);
    // Camera cine is solved after the world has moved, then handed to the
    // follow camera so the same frame consumes it.
    this._updateCamera(dt);
    if (G.camCtl && typeof G.camCtl.update === 'function') G.camCtl.update(dt);
  }

  _ensureInitial() {
    if (this._initial) return;
    const G = this.G;
    this._initial = {
      props: G.props && typeof G.props.snapshot === 'function' ? G.props.snapshot() : null,
      civs: G.civilians && typeof G.civilians.snapshot === 'function' ? G.civilians.snapshot() : null,
      pickups: G.pickups && typeof G.pickups.snapshot === 'function' ? G.pickups.snapshot() : null,
    };
  }

  _setupCommon(stage) {
    const G = this.G;
    this._ensureInitial();
    G.state = 'play';
    const seed = (0x51ed270b ^ ((this.segmentIndex + 1) * 0x9e3779b9) ^ ((stage + 1) * 0x85ebca6b)) >>> 0;
    G.rng = new Rng(seed);
    G.rngFx = new Rng((seed ^ 0x2f6e2b1) >>> 0);
    if (G.mission && typeof G.mission.stageJump === 'function') G.mission.stageJump(stage);
    this._clearZombies();
    this._clearFx();
    if (G.director) {
      if (Array.isArray(G.director.waves)) G.director.waves.length = 0;
      G.director.dormantSpawned = true;
      G.director.intensity = 0;
      G.director.recentDamage = 0;
      G.director.recentKills = 0;
    }
    this._restoreProps();
    this._restoreCivs();
    this._restorePickups();
    if (G.boss) {
      G.boss.active = false;
      G.boss.state = 'hidden';
      if (G.boss.rig && G.boss.rig.root) G.boss.rig.root.visible = false;
    }
    if (G.heli && typeof G.heli.reset === 'function') G.heli.reset();
    this._setWeapons();
    this._setInventory();
    this._setCameraBase();
    if (G.gfx) {
      G.gfx.flash = 0;
      G.gfx.hurt = 0;
      if (!G.gfx.cinema) G.gfx.cinema = {};
      G.gfx.cinema.letterbox = 0;
      G.gfx.cinema.dof = 0;
      G.gfx.cinema.motionBlur = 0;
      G.gfx.cinema.focus = 4;
    }
  }

  _clearZombies() {
    const G = this.G, Z = G.zombies;
    if (!Z) return;
    const release = typeof Z._releaseRig === 'function' ? Z._releaseRig.bind(Z) : null;
    if (Array.isArray(Z.list)) {
      for (let i = 0; i < Z.list.length; i++) {
        const z = Z.list[i];
        if (z && z.rig) { if (release) release(z.rig); else if (typeof z.rig.dispose === 'function') z.rig.dispose(); }
      }
      Z.list.length = 0;
    }
    if (Array.isArray(Z.ragdolls)) {
      for (let i = 0; i < Z.ragdolls.length; i++) { const r = Z.ragdolls[i]; if (r && r.rig) { if (release) release(r.rig); else if (typeof r.rig.dispose === 'function') r.rig.dispose(); } }
      Z.ragdolls.length = 0;
    }
    if (Array.isArray(Z.bodies)) {
      for (let i = 0; i < Z.bodies.length; i++) { const b = Z.bodies[i]; if (b && b.rig) { if (release) release(b.rig); else if (typeof b.rig.dispose === 'function') b.rig.dispose(); } }
      Z.bodies.length = 0;
    }
    if (Array.isArray(Z.acid)) Z.acid.length = 0;
    if (Array.isArray(Z.acidPools)) Z.acidPools.length = 0;
    if (Z._hash) Z._hash.clear();
    if (Array.isArray(Z._hashUsed)) Z._hashUsed.length = 0;
    if (Array.isArray(Z._cand)) Z._cand.length = 0;
  }

  _clearFx() {
    const fx = this.G.fx;
    if (!fx) return;
    if (typeof fx.clear === 'function') { try { fx.clear(); return; } catch (e) { /* fall through */ } }
    const keys = ['particles', 'list', 'items', 'blood', 'decals', 'fires', 'smoke', 'glow', 'tracers', 'shells', 'debris', 'glass', 'acid', 'embers', 'splashes', 'rigid'];
    for (let i = 0; i < keys.length; i++) {
      const a = fx[keys[i]];
      if (Array.isArray(a)) a.length = 0;
    }
  }

  _restoreProps() {
    const G = this.G;
    if (G.props && typeof G.props.restore === 'function' && this._initial && this._initial.props) {
      G.props.restore(this._initial.props);
    }
  }

  _restoreCivs() {
    const G = this.G;
    if (G.civilians && typeof G.civilians.restore === 'function' && this._initial && this._initial.civs) {
      G.civilians.restore(this._initial.civs);
    } else if (G.civilians && typeof G.civilians.reset === 'function') {
      G.civilians.reset();
    }
  }

  _restorePickups() {
    const G = this.G;
    if (G.pickups && typeof G.pickups.restore === 'function') {
      G.pickups.restore(this._initial && this._initial.pickups ? this._initial.pickups : { taken: [], drops: [] });
    }
  }

  _setWeapons() {
    const W = this.G.weapons;
    if (!W) return;
    if (Array.isArray(W.slots)) {
      for (let i = 0; i < W.slots.length; i++) {
        const s = W.slots[i];
        if (!s) continue;
        s.owned = true;
        s.mag = s.magSize;
        s.reserve = s.reserveMax;
        s.cooldown = 0;
        s.pumpT = 0;
      }
    }
    W.current = 0;
    W.reloading = false;
    W.reloadT = 0;
    W.switchT = 0;
    W.grenadeCook = -1;
    W.bloom = 0;
    W.recoilHeat = 0;
    W.recoilImpulse.pitch = 0;
    W.recoilImpulse.yaw = 0;
    W._firePrev = false;
    W._reloadPrev = false;
    W._grenadePrev = false;
    W._switchPrev = null;
    if (Array.isArray(W.grenades)) {
      for (let i = 0; i < W.grenades.length; i++) { const g = W.grenades[i]; if (g && g.mesh && this.G.scene) this.G.scene.remove(g.mesh); }
      W.grenades.length = 0;
    }
  }

  _setInventory() {
    const inv = this.G.inventory;
    if (!inv) return;
    inv.medkits = 2;
    inv.grenades = 2;
    if (inv.items && typeof inv.items.clear === 'function') inv.items.clear();
  }

  _setCameraBase() {
    const G = this.G, c = G.camCtl, p = G.player;
    if (!c) return;
    c.setMode('follow');
    c.setCine(null);
    c.trauma = 0;
    c.recoil = 0;
    c.dip = 0;
    c.roll = 0;
    c.near = 0;
    c.dist = 2.55;
    c.desiredDist = 2.55;
    c.fov = 60;
    if (p) {
      c.pivot.copy(p.pos);
      c.pivot.y += 1.52;
      c.camPos.copy(c.pivot);
    }
  }

  _setPlayer(x, z, yaw, opts) {
    opts = opts || {};
    const G = this.G, p = G.player;
    if (!p) return;
    const y = G.physics && typeof G.physics.ground === 'function' ? G.physics.ground(x, z) : 0;
    p.pos.set(x, y, z);
    p.vel.set(0, 0, 0);
    p.yaw = yaw;
    p.aimYaw = yaw;
    p.aimPitch = finite(opts.pitch, 0);
    p.hp = 100;
    p.maxHp = 100;
    p.stamina = 100;
    p.mode = 'ground';
    p.grounded = true;
    p.dead = false;
    p.crouch = false;
    p.sprinting = false;
    p.aiming = false;
    p.firing = false;
    p.carrying = null;
    p.light = !!opts.light;
    p.healing = false;
    p.meleeActive = false;
    p.grenadeActive = false;
    p.grabbedBy = null;
    p.ragdoll = null;
    p.climb = null;
    p.ladder = null;
    p.putdown = null;
    p.hurt = 0;
    p.flinch = 0;
    p.nudge.set(0, 0, 0);
    if (p.rig) {
      if (typeof p.rig.reset === 'function') p.rig.reset();
      p.rig.root.visible = true;
      p.rig.root.position.copy(p.pos);
      p.rig.root.rotation.set(0, yaw, 0);
      p.rig.solve();
    }
    if (p.anim && typeof p.anim.update === 'function') p.anim.update(0);
  }

  _setEnvironment(storm, wet, rain, music) {
    const G = this.G;
    if (G.gfx) {
      G.gfx.storm = storm;
      G.gfx.wet = wet;
      G.gfx.rain = rain;
    }
    if (G.weather && G.weather.rain) {
      G.weather.rain.mesh.visible = rain > 0.01;
    }
    if (G.audio && typeof G.audio.music === 'function') G.audio.music(music);
  }

  _spawnZ(type, x, z, opts) {
    const G = this.G;
    if (!G.zombies || typeof G.zombies.spawn !== 'function') return null;
    const zz = G.zombies.spawn(type, x, z, opts || {});
    if (zz) {
      zz.pos.y = G.physics && typeof G.physics.ground === 'function' ? G.physics.ground(x, z) : 0;
      if (zz.rig && zz.rig.root) zz.rig.root.position.copy(zz.pos);
    }
    return zz;
  }

  _spawnPickup(type, x, z, n) {
    const G = this.G;
    if (!G.pickups || typeof G.pickups.dropItem !== 'function') return null;
    const y = G.physics && typeof G.physics.ground === 'function' ? G.physics.ground(x, z) : 0;
    return G.pickups.dropItem(type, x, y, z, n);
  }

  _addBarrel(x, z) {
    const P = this.G.props;
    if (!P) return null;
    if (typeof P._addBarrel === 'function') { P._addBarrel({ x: x, z: z, yaw: 0 }); return P.ents[P.ents.length - 1]; }
    if (typeof P._addProp === 'function') { P._addProp({ model: 'p_barrel', x: x, z: z, yaw: 0 }); return P.ents[P.ents.length - 1]; }
    return null;
  }

  _addWreck(x, z, yaw) {
    const P = this.G.props;
    if (!P || typeof P._addProp !== 'function') return null;
    P._addProp({ model: 'v_sedan', x: x, z: z, yaw: yaw || 0, tint: 0x4a4f55, tag: 'wreck' });
    return P.ents[P.ents.length - 1];
  }

  _findCiv(name) {
    const list = this.G.civilians && this.G.civilians.list;
    if (!list) return null;
    for (let i = 0; i < list.length; i++) if (list[i] && list[i].name === name) return list[i];
    return null;
  }

  _generatorEntity() {
    const ents = this.G.props && this.G.props.ents;
    if (!ents) return null;
    for (let i = 0; i < ents.length; i++) if (ents[i] && ents[i].kind === 'generator') return ents[i];
    return null;
  }

  _missionGeneratorTarget() {
    const G = this.G;
    if (G.mission && G.mission._genInteract) return G.mission._genInteract;
    if (G.mission && Array.isArray(G.mission.interactables)) {
      for (let i = 0; i < G.mission.interactables.length; i++) {
        const it = G.mission.interactables[i];
        if (it && /generator/i.test(it.label || '')) return it;
      }
    }
    const e = this._generatorEntity();
    if (e) {
      return {
        x: e.x, y: e.y + 1, z: e.z, r: 2.4, hold: 3, label: 'Start generator',
        fn: () => { if (G.mission && typeof G.mission.startGenerator === 'function') G.mission.startGenerator(); e.on = true; },
      };
    }
    return null;
  }

  _setCheckpointLights(on) {
    const ents = this.G.props && this.G.props.ents;
    if (!ents) return;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || e.kind !== 'light') continue;
      if (!(e.y > 4 && e.z > -30 && e.z < -10 && Math.abs(e.x) < 15)) continue;
      if (e._demoCol === undefined) {
        e._demoCol = e.mat && e.mat.emissive ? e.mat.emissive.getHex() : 0xffb066;
        e._demoInt = e.handle ? (e.handle.intensity || 12) : 12;
      }
      e.on = on;
      if (e.handle) e.handle.on = on;
      if (e.mat && e.mat.emissive) e.mat.emissive.setHex(on ? e._demoCol : 0x000000);
    }
  }

  // -------------------------------------------------------------------------
  // per-segment state
  // -------------------------------------------------------------------------
  _applySegmentTod(i) {
    const G = this.G;
    const tod = SEGMENT_TOD[i] !== undefined ? SEGMENT_TOD[i] : 0;
    this.tod = tod;
    if (G.gfx && typeof G.gfx.setTimeOfDay === 'function') G.gfx.setTimeOfDay(tod);
  }

  _setupSegment(i) {
    const id = SEGMENTS[i].id;
    if (id === 'arrival') this._setupArrival();
    else if (id === 'supermarket') this._setupSupermarket();
    else if (id === 'street_fight') this._setupStreet();
    else if (id === 'rescue') this._setupRescue();
    else if (id === 'interaction') this._setupInteraction();
    else if (id === 'boss') this._setupBoss();
  }

  _postSetupSegment(i) {
    const id = SEGMENTS[i].id;
    if (id === 'boss') this._postBoss();
  }

  _setupArrival() {
    this._setupCommon(0);
    this._setPlayer(1.5, 70, Math.PI, { pitch: -0.06, light: false });
    this._setEnvironment(0.25, 0.85, 0.55, 'music_tension');
    const a = this._spawnZ('walker_m', -2.5, 52, { yaw: 0.4, state: 'wander', alert: 0 });
    const b = this._spawnZ('walker_f', 3.0, 48, { yaw: -0.7, state: 'wander', alert: 0 });
    if (a) { a.wanderTarget.set(-7, 0, 46); a.wanderT = 9; a.baseSpeed = 0.55; }
    if (b) { b.wanderTarget.set(7, 0, 42); b.wanderT = 9; b.baseSpeed = 0.5; }
  }

  _setupSupermarket() {
    this._setupCommon(1);
    this._setPlayer(-16, 37.5, -Math.PI / 2, { pitch: -0.03, light: true });
    this._setEnvironment(0.2, 0.6, 0.3, 'music_tension');
    this._marketAmmo = this._spawnPickup('ammo_rifle', -19, 36.5, 30);
    this._marketMedkit = this._spawnPickup('medkit', -23, 35.0, 1);
    this._marketZombie = this._spawnZ('walker_m', -26, 36.2, { yaw: Math.PI / 2, state: 'dormant', alert: 0, pose: 'stand' });
  }

  _setupStreet() {
    this._setupCommon(2);
    this._setPlayer(0, 22, Math.PI, { pitch: 0, light: false });
    this._setEnvironment(0.45, 0.9, 0.7, 'music_combat');
    this._addWreck(5.2, 16, 0.25);
    this._addBarrel(2.5, 12);
    const walkers = [
      [1.5, 11], [3.5, 12], [2.5, 13.5], [-4, 10], [-2, 8], [0, 12],
      [4, 11], [-5, 6], [3, 5],
    ];
    for (let i = 0; i < walkers.length; i++) {
      const z = this._spawnZ(i % 3 === 0 ? 'walker_f' : 'walker_m', walkers[i][0], walkers[i][1], { yaw: Math.PI, state: 'chase', alert: 1 });
      if (z) { z.target = this.G.player; z.memory = 6; z.lastSeen.copy(this.G.player.pos); }
    }
    const r1 = this._spawnZ('runner', -3, 2, { yaw: Math.PI, state: 'chase', alert: 1 });
    const r2 = this._spawnZ('runner', 3, 0, { yaw: Math.PI, state: 'chase', alert: 1 });
    if (r1) { r1.target = this.G.player; r1.memory = 6; }
    if (r2) { r2.target = this.G.player; r2.memory = 6; }
  }

  _setupRescue() {
    this._setupCommon(2);
    this._setPlayer(-14, 37.5, -Math.PI / 2, { pitch: -0.1, light: true });
    this._setEnvironment(0.5, 0.8, 0.6, 'music_tension');
    const maya = this._findCiv('Maya Torres');
    this._maya = maya;
    if (maya) {
      maya.state = 'waiting';
      maya.hp = 100;
      maya.pos.set(-15.2, this.G.level.groundY(-15.2, 38.2), 38.2);
      maya.yaw = Math.PI / 2;
      if (maya.rig && maya.rig.root) maya.rig.root.position.copy(maya.pos);
    }
    this._spawnZ('walker_m', -10, -32, { yaw: 0, state: 'idle', alert: 0 });
    this._spawnZ('walker_f', -14, -36, { yaw: 0, state: 'idle', alert: 0 });
  }

  _setupInteraction() {
    this._setupCommon(4);
    this._setPlayer(-7.2, -19.5, -Math.PI / 2, { pitch: -0.05, light: true });
    this._setEnvironment(0.6, 0.9, 0.7, 'music_tension');
    if (this.G.mission) {
      this.G.mission.generatorOn = false;
      this.G.mission.holdRemaining = 75;
      this.G.mission.progress = 0;
    }
    this._setCheckpointLights(false);
    const gen = this._generatorEntity();
    if (gen) gen.on = false;
  }

  _setupBoss() {
    this._setupCommon(5);
    this._setPlayer(0, -45, Math.PI, { pitch: 0.05, light: false });
    this._setEnvironment(1, 1, 1, 'music_boss');
    if (this.G.mission) {
      this.G.mission.bossDead = false;
      this.G.mission.bossSpawned = false;
    }
  }

  _postBoss() {
    const G = this.G, b = G.boss;
    if (!b || typeof b.start !== 'function') return;
    b.start();
    b.maxHp = 1800;
    b.hp = 1250;
    b.phase = 1;
    b.state = 'intro';
    b.stateT = 4.25; // landing (intro t=5.55) lands at segment t=1.30 => 33.8 s
    b.time = 0;
    b.active = true;
    b.invulnerable = true;
    b.flying = true;
    b.grounded = false;
    b.deathT = -1;
    if (b.rig && b.rig.root) b.rig.root.visible = true;
  }

  // -------------------------------------------------------------------------
  // bot scripts — one generator step per frame, driven by Bot.update
  // -------------------------------------------------------------------------
  _scriptForSegment(i) {
    const id = SEGMENTS[i].id;
    if (id === 'arrival') return this._scriptArrival();
    if (id === 'supermarket') return this._scriptSupermarket();
    if (id === 'street_fight') return this._scriptStreet();
    if (id === 'rescue') return this._scriptRescue();
    if (id === 'interaction') return this._scriptInteraction();
    return this._scriptBoss();
  }

  *_scriptArrival() {
    const bot = this.bot;
    bot.setWeapon('rifle');
    bot.setLight(false);
    yield* bot.moveTo(1.5, 58, { stop: 0.45, run: false, timeout: 7 });
    yield* bot.idle(0.5);
  }

  *_scriptSupermarket() {
    const bot = this.bot;
    bot.setLight(true);
    bot.setWeapon('rifle');
    yield* bot.moveTo(-19, 36.5, { stop: 0.6, run: false, timeout: 2.2 });
    if (this._marketAmmo) yield* bot.use(this._marketAmmo, { hold: 0.2, timeout: 0.8, approach: false });
    yield* bot.moveTo(-23, 35.0, { stop: 0.6, run: false, timeout: 2.2 });
    if (this._marketMedkit) yield* bot.use(this._marketMedkit, { hold: 0.35, timeout: 1.0, approach: false });
    bot.setWeapon('shotgun');
    yield* bot.fight({ duration: 3.2, leash: { x: -23, z: 36, r: 4 } });
    yield* bot.idle(0.2);
  }

  *_scriptStreet() {
    const bot = this.bot;
    bot.setWeapon('rifle');
    bot.setLight(false);
    yield* bot.fight({ duration: 10, leash: { x: 0, z: 22, r: 3 } });
    yield* bot.idle(0.2);
  }

  *_scriptRescue() {
    const bot = this.bot, G = this.G, maya = this._maya;
    if (!maya) { yield* bot.idle(6); return; }
    bot.setWeapon('pistol');
    bot.setLight(true);
    yield* bot.moveTo(maya.pos.x, maya.pos.z, { stop: 0.75, run: false, timeout: 2.5 });
    yield* bot.crouch(true);
    yield* bot.use(maya, { hold: 0.55, timeout: 1.6, approach: false });
    yield* bot.crouch(false);
    yield* bot.waitUntil(() => G.player.carrying === maya, 1.2);
    bot.setWeapon('pistol');
    yield* bot.moveTo(-16, -40, { stop: 1.15, run: false, timeout: 6, fight: true });
    yield* bot.drop(1.4);
    yield* bot.idle(0.3);
  }

  *_scriptInteraction() {
    const bot = this.bot;
    bot.setLight(true);
    const target = this._missionGeneratorTarget();
    if (target) yield* bot.use(target, { hold: 3.05, timeout: 3.35, approach: false });
    else yield* bot.idle(3);
    yield* bot.idle(0.3);
  }

  *_scriptBoss() {
    const bot = this.bot, G = this.G;
    bot.setWeapon('rifle');
    bot.setLight(false);
    yield* bot.fight({ duration: 2.4, boss: true, leash: { x: 0, z: -52, r: 14 } });
    const b = G.boss;
    if (b && b.active && G.inventory && G.inventory.grenades > 0) {
      yield* bot.throwGrenade(() => b.pos);
    }
    yield* bot.fight({ duration: 8, boss: true, leash: { x: 0, z: -52, r: 14 } });
  }

  // -------------------------------------------------------------------------
  // per-frame segment direction
  // -------------------------------------------------------------------------
  _cue(name, cond, fn) {
    if (cond && !this._cueFlags[name]) {
      this._cueFlags[name] = 1;
      fn();
    }
  }

  _segmentUpdate(dt) {
    const G = this.G, id = SEGMENTS[this.segmentIndex].id, t = this.segmentTime;
    if (id === 'arrival') {
      if (t > 3.4) this.bot.setLight(true);
      this._cue('scream', t > 1.8, () => {
        if (G.audio) G.audio.play('scream_far1', { x: -10, y: 3, z: 40, vol: 0.5 });
      });
    } else if (id === 'supermarket') {
      this._cue('wake', t > 1.6, () => {
        const z = this._marketZombie;
        if (z && !z.dead) G.events.emit('noise', { x: z.pos.x, z: z.pos.z, r: 3 });
      });
    } else if (id === 'rescue') {
      if (t >= 2.2 && !this._rescueCut) {
        this._rescueCut = true;
        this._doRescueCut();
      }
      const maya = this._maya;
      if (maya && maya.state === 'saved' && !this._survivorAnnounced) {
        this._survivorAnnounced = true;
        if (G.hud) G.hud.banner('SURVIVOR SECURED', 'Maya Torres is safe', 2.5);
        if (G.audio) G.audio.play('civ_thanks', { x: maya.pos.x, y: maya.pos.y + 1.2, z: maya.pos.z, vol: 0.8 });
      }
    } else if (id === 'interaction') {
      if (G.mission && G.mission.generatorOn && !this._cueFlags.genOn) {
        this._cueFlags.genOn = 1;
        this._setCheckpointLights(true);
        const gen = this._generatorEntity();
        if (gen) { gen.on = true; gen.shakeT = 1.2; }
      }
    } else if (id === 'boss') {
      this._cue('lightning1', t > 0.35, () => this._lightning('thunder1'));
      this._cue('lightning2', t > 3.0, () => this._lightning('thunder2'));
      this._cue('lightning3', t > 6.6, () => this._lightning('thunder1'));
      this._cue('heli', t > 9.0, () => this._activateHeli());
      if (this._cueFlags.heli && G.heli) G.heli.yaw = Math.sin(t * 0.7) * 0.55;
      const b = G.boss, p = G.player;
      if (b && b.active && p) {
        const dist = horiz(p.pos.x, p.pos.z, b.pos.x, b.pos.z);
        if (t > 7.0 && b.hp > 0) this.bot.setWeapon(dist < 8 ? 'shotgun' : 'rifle');
        if (b.state === 'death' && !this._bossDeathAnnounced) {
          this._bossDeathAnnounced = true;
          if (G.hud) G.hud.banner('THE HARBINGER FALLS', '', 2.5);
        }
      }
    }
  }

  _lightning(name) {
    const G = this.G;
    if (G.gfx) G.gfx.flash = Math.max(G.gfx.flash || 0, 1);
    if (G.audio) G.audio.play(name, { x: 0, y: 20, z: -60, vol: 0.7 });
  }

  _doRescueCut() {
    const G = this.G, p = G.player, maya = this._maya;
    if (!p) return;
    const x = -12, z = -34;
    p.pos.set(x, G.physics && typeof G.physics.ground === 'function' ? G.physics.ground(x, z) : 0, z);
    p.vel.set(0, 0, 0);
    p.yaw = Math.PI;
    p.aimYaw = Math.PI;
    p.aimPitch = 0;
    p.crouch = false;
    p.mode = 'ground';
    p.grounded = true;
    p.carrying = maya || null;
    if (maya) {
      maya.state = 'carried';
      maya.blendLambda = 14;
      maya.firstPose = false;
      maya.pos.copy(p.pos);
    }
    if (p.rig && p.rig.root) {
      p.rig.root.position.copy(p.pos);
      p.rig.root.rotation.set(0, p.yaw, 0);
    }
    this.bot.path = null;
    this.bot.repath = 0;
    this.bot._stuckT = 0;
    this.bot._stuckTotal = 0;
    this.bot._lastPos.copy(p.pos);
    this.bot._aimInit = false;
    this.bot._aimVelYaw = 0;
    this.bot._aimVelPitch = 0;
  }

  _activateHeli() {
    const G = this.G, h = G.heli;
    if (!h) return;
    h.root.visible = true;
    h.state = 'hover';
    h.hoverT = 0;
    h.pos.set(0, 8, -60);
    h.prevPos.copy(h.pos);
    h.vel.set(0, 0, 0);
    h.rotorTarget = 22;
    h.rotorSpeed = Math.max(h.rotorSpeed, 12);
    h.root.position.copy(h.pos);
    h.root.rotation.set(0, 0, 0);
    if (h.cone) h.cone.visible = true;
    if (typeof h._startSound === 'function') { try { h._startSound(); } catch (e) { /* audio optional */ } }
  }

  // -------------------------------------------------------------------------
  // camera — real follow camera softened by the bot spring, blended with cine
  // -------------------------------------------------------------------------
  _updateCamera(dt) {
    const G = this.G, c = G.camCtl;
    if (!c || this.segmentIndex < 0) return;
    const id = SEGMENTS[this.segmentIndex].id, t = this.segmentTime;
    const p = G.player ? G.player.pos : _v1.set(0, 0, 0);
    const pos = this._desiredPos, look = this._desiredLook;
    let blend = 0, fov = 55, key = id;

    if (id === 'arrival') {
      if (t < 2.2) {
        key = 'arrival:low';
        blend = 1; fov = 52;
        const u = smoothstep(0, 2.2, t);
        pos.set(lerp(-6.4, -4.2, u), lerp(0.35, 1.45, u), lerp(75.5, 73.0, u));
        look.set(lerp(-2.5, p.x, u), lerp(0.7, 1.2, u), lerp(70, p.z - 2, u));
      } else {
        key = 'arrival:track';
        blend = 0.85; fov = 55;
        pos.set(p.x - 2.4, p.y + 1.55 + 0.12 * Math.sin(t * 0.7), p.z + 3.6);
        look.set(p.x + Math.sin(G.player.yaw) * 3.5, p.y + 1.25, p.z + Math.cos(G.player.yaw) * 3.5);
      }
    } else if (id === 'supermarket') {
      if (t < 3.0) {
        key = 'market:aisle';
        blend = 0.55; fov = 52;
        pos.set(p.x + 2.2, p.y + 1.45, p.z + 2.0);
        look.set(p.x + Math.sin(G.player.yaw) * 3, p.y + 1.2, p.z + Math.cos(G.player.yaw) * 3);
      } else {
        key = 'market:side';
        blend = 1; fov = 48;
        pos.set(-22.5, 0.85, 32.8);
        const z = this._marketZombie;
        if (z && !z.dead) look.set((p.x + z.pos.x) * 0.5, (p.y + z.pos.y) * 0.5 + 1.0, (p.z + z.pos.z) * 0.5);
        else look.set(p.x, p.y + 1.1, p.z);
      }
    } else if (id === 'street_fight') {
      if (t < 4.0) { key = 'street:ots'; blend = 0.18; fov = 58; }
      else if (t < 7.0) {
        key = 'street:front'; blend = 1; fov = 50;
        pos.set(p.x + 3.2, p.y + 0.75, p.z - 4.2);
        look.set(p.x, p.y + 1.2, p.z);
      } else if (t < 9.5) { key = 'street:ots2'; blend = 0.25; fov = 58; }
      else {
        key = 'street:low'; blend = 1; fov = 46;
        pos.set(p.x - 2.8, p.y + 0.55, p.z - 2.2);
        look.set(p.x, p.y + 1.25, p.z);
      }
    } else if (id === 'rescue') {
      if (t < 2.2) {
        key = 'rescue:kneel'; blend = 0.75; fov = 48;
        pos.set(p.x + 1.8, p.y + 1.1, p.z + 1.8);
        const m = this._maya;
        if (m) look.set((p.x + m.pos.x) * 0.5, (p.y + m.pos.y) * 0.5 + 0.8, (p.z + m.pos.z) * 0.5);
        else look.set(p.x, p.y + 0.9, p.z);
      } else {
        key = 'rescue:carry'; blend = 0.65; fov = 55;
        pos.set(p.x - 2.6, p.y + 1.7, p.z + 3.2);
        look.set(p.x + Math.sin(G.player.yaw) * 3, p.y + 1.2, p.z + Math.cos(G.player.yaw) * 3);
      }
    } else if (id === 'interaction') {
      if (t < 2.7) {
        key = 'gen:close'; blend = 0.8; fov = 45;
        pos.set(p.x + 1.4, p.y + 1.35, p.z + 1.6);
        look.set(-9, 1.0, -19.5);
      } else {
        key = 'gen:wide'; blend = 1; fov = 58;
        pos.set(-2.5, 1.0, -14.5);
        look.set(-9, 2.0, -20);
      }
    } else if (id === 'boss') {
      const b = G.boss;
      const bp = b ? b.pos : _v2.set(0, 0, -58);
      if (t < 1.3) {
        key = 'boss:dive'; blend = 1; fov = 55;
        pos.set(p.x + 1.5, p.y + 0.85, p.z + 6.5);
        look.copy(bp); look.y += 2.5;
      } else if (t < 4.0) {
        key = 'boss:land'; blend = 1; fov = 52;
        pos.set(p.x + 4.5, p.y + 0.55, p.z + 3.0);
        look.copy(bp); look.y += 2.0;
      } else if (t < 9.0) {
        key = 'boss:fight'; blend = 0.25; fov = 58;
      } else {
        key = 'boss:end'; blend = 1; fov = 55;
        pos.set(7, 1.4, -40);
        look.set(0, 2.5, -58);
      }
    }

    const snap = this._cut || key !== this._shotKey;
    this._shotKey = key;
    if (snap) {
      this._cinePos.copy(pos);
      this._cineLook.copy(look);
      this._cineFov = fov;
      this._cine.blend = blend;
    } else {
      const kp = 5.5, kl = 6.5;
      this._cinePos.x = damp(this._cinePos.x, pos.x, kp, dt);
      this._cinePos.y = damp(this._cinePos.y, pos.y, kp, dt);
      this._cinePos.z = damp(this._cinePos.z, pos.z, kp, dt);
      this._cineLook.x = damp(this._cineLook.x, look.x, kl, dt);
      this._cineLook.y = damp(this._cineLook.y, look.y, kl, dt);
      this._cineLook.z = damp(this._cineLook.z, look.z, kl, dt);
      this._cineFov = damp(this._cineFov, fov, 4, dt);
      this._cine.blend = damp(this._cine.blend, blend, 7, dt);
    }

    if (this._cine.blend > 0.001) {
      // keep the cine camera out of walls and above the ground
      _dir.subVectors(this._cinePos, this._cineLook);
      const len = _dir.length();
      if (len > 0.05 && G.physics && typeof G.physics.raycast === 'function') {
        _dir.multiplyScalar(1 / len);
        const hit = G.physics.raycast(this._cineLook.x, this._cineLook.y, this._cineLook.z, _dir.x, _dir.y, _dir.z, len, { sight: true });
        if (hit && hit.t < len) {
          const d = Math.max(0.25, hit.t - 0.25);
          this._cinePos.copy(this._cineLook).addScaledVector(_dir, d);
        }
      }
      if (G.physics && typeof G.physics.ground === 'function') {
        const gy = G.physics.ground(this._cinePos.x, this._cinePos.z);
        if (this._cinePos.y < gy + 0.18) this._cinePos.y = gy + 0.18;
      }
      // light handheld noise, deterministic value noise
      const n1 = valueNoise(G.time * 0.9 + 3.1) * 0.012;
      const n2 = valueNoise(G.time * 1.1 + 17.7) * 0.012;
      this._cinePos.x += n1;
      this._cinePos.y += n2;
      this._cineLook.x += n2 * 0.6;
      this._cineLook.y += n1 * 0.6;
      this._cine.pos.copy(this._cinePos);
      this._cine.look.copy(this._cineLook);
      this._cine.fov = this._cineFov;
      c.setCine(this._cine);
      c.setMode('cine');
    } else {
      c.setCine(null);
      c.setMode('follow');
    }
    this._cut = false;

    if (G.gfx && G.gfx.cinema) {
      const cine = G.gfx.cinema;
      cine.motionBlur = (id === 'street_fight' || id === 'boss') ? 1 : 0;
      cine.dof = (this._cine.blend > 0.5 && (id === 'supermarket' || id === 'rescue' || id === 'interaction')) ? 1 : 0;
      if (G.boss && G.boss.active && id === 'boss') _subject.copy(G.boss.pos);
      else _subject.copy(p);
      cine.focus = G.camera ? G.camera.position.distanceTo(_subject) : 4;
    }
  }

  // -------------------------------------------------------------------------
  // HUD opacity, title / end card / fade
  // -------------------------------------------------------------------------
  _updateOverlay() {
    const G = this.G, id = SEGMENTS[this.segmentIndex].id, t = this.segmentTime;
    let hudAlpha = 1;
    if (id === 'arrival') hudAlpha = 0.9;
    else if (id === 'interaction') hudAlpha = t < 2.7 ? 1 : 0;
    else if (id === 'boss') hudAlpha = t < 1.3 ? 0 : (t < 9.5 ? 1 : 0);
    if (G.hud) {
      G.hud.opacity = hudAlpha;
      G.hud.visible = hudAlpha > 0.01;
    }
    let title = 0, end = 0, fade = 0, lb = 0;
    if (id === 'arrival') {
      title = smoothstep(1.0, 1.45, t) * (1 - smoothstep(3.45, 3.8, t));
      lb = smoothstep(0, 0.4, t) * (1 - smoothstep(5.6, 6.0, t));
    } else if (id === 'boss') {
      end = smoothstep(11.1, 11.7, t);
      fade = smoothstep(12.0, 12.5, t);
      lb = smoothstep(11.0, 11.5, t);
    }
    this._overlay.title = title;
    this._overlay.end = end;
    this._overlay.fade = fade;
    this._overlay.letterbox = lb;
    if (G.gfx && G.gfx.cinema) G.gfx.cinema.letterbox = lb;
  }

  _installHudOverlay() {
    const hud = this.G.hud;
    if (!hud || typeof hud.draw !== 'function' || this._hudWrapped) return;
    this._hudOriginalDraw = hud.draw;
    const self = this;
    hud.draw = function () {
      const ctx = hud.ctx;
      if (ctx && (!hud.visible || hud.opacity <= 0.001)) {
        ctx.setTransform(hud.dpr, 0, 0, hud.dpr, 0, 0);
        ctx.clearRect(0, 0, hud.w, hud.h);
      }
      self._hudOriginalDraw.call(hud);
      self._drawOverlay(hud);
    };
    this._hudWrapped = true;
  }

  _uninstallHudOverlay() {
    const hud = this.G.hud;
    if (hud && this._hudWrapped && typeof this._hudOriginalDraw === 'function') hud.draw = this._hudOriginalDraw;
    this._hudWrapped = false;
    this._hudOriginalDraw = null;
  }

  _drawOverlay(hud) {
    const ctx = hud.ctx;
    if (!ctx) return;
    const w = hud.w, h = hud.h, s = hud.s, dpr = hud.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lb = this._overlay.letterbox;
    if (lb > 0.001) {
      const bh = h * 0.115 * lb;
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, bh);
      ctx.fillRect(0, h - bh, w, bh);
    }
    const title = this._overlay.title;
    if (title > 0.001) {
      ctx.globalAlpha = title;
      ctx.fillStyle = '#e8e4dc';
      ctx.font = '700 ' + Math.min(72 * s, w * 0.075) + 'px "Barlow Condensed","Arial Narrow",sans-serif';
      ctx.fillText('LAST EXTRACTION', w / 2, h * 0.42);
      ctx.globalAlpha = title * 0.7;
      ctx.fillStyle = '#e8a33d';
      ctx.font = '600 ' + Math.max(11, 14 * s) + 'px "Barlow Condensed","Arial Narrow",sans-serif';
      ctx.fillText('H A R L A N   A V E N U E', w / 2, h * 0.42 + 46 * s);
    }
    const end = this._overlay.end;
    if (end > 0.001) {
      ctx.globalAlpha = end;
      ctx.fillStyle = '#e8e4dc';
      ctx.font = '700 ' + Math.min(58 * s, w * 0.06) + 'px "Barlow Condensed","Arial Narrow",sans-serif';
      ctx.fillText('LAST EXTRACTION', w / 2, h * 0.44);
      ctx.globalAlpha = end * 0.8;
      ctx.fillStyle = '#e8a33d';
      ctx.font = '600 ' + Math.max(11, 15 * s) + 'px "Barlow Condensed","Arial Narrow",sans-serif';
      ctx.fillText('PLAYABLE IN YOUR BROWSER', w / 2, h * 0.44 + 40 * s);
    }
    const fade = this._overlay.fade;
    if (fade > 0.001) {
      ctx.globalAlpha = fade;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.globalAlpha = 1;
  }

  // -------------------------------------------------------------------------
  // save / restore for live menu playback
  // -------------------------------------------------------------------------
  _capture() {
    const G = this.G, p = G.player, c = G.camCtl;
    this._saved = {
      state: G.state,
      time: G.time,
      frame: G.frame,
      rng: G.rng,
      rngFx: G.rngFx,
      camMode: c ? c.mode : 'follow',
      hudVisible: G.hud ? G.hud.visible : true,
      hudOpacity: G.hud ? G.hud.opacity : 1,
      player: p ? {
        pos: p.pos.clone(), vel: p.vel.clone(), yaw: p.yaw, aimYaw: p.aimYaw, aimPitch: p.aimPitch,
        hp: p.hp, stamina: p.stamina, mode: p.mode, light: p.light, crouch: p.crouch,
      } : null,
      missionStage: G.mission ? G.mission.stage : 0,
    };
  }

  _restore() {
    const G = this.G, s = this._saved;
    if (!s) return;
    G.state = s.state;
    // G.time / G.frame are deliberately not restored: the audio log is stamped
    // with G.time and must stay monotonic across the 0..45 s demo.
    G.rng = s.rng;
    G.rngFx = s.rngFx;
    const p = G.player;
    if (p && s.player) {
      p.pos.copy(s.player.pos);
      p.vel.copy(s.player.vel);
      p.yaw = s.player.yaw;
      p.aimYaw = s.player.aimYaw;
      p.aimPitch = s.player.aimPitch;
      p.hp = s.player.hp;
      p.stamina = s.player.stamina;
      p.mode = s.player.mode;
      p.light = s.player.light;
      p.crouch = s.player.crouch;
      if (p.rig && p.rig.root) {
        p.rig.root.position.copy(p.pos);
        p.rig.root.rotation.set(0, p.yaw, 0);
      }
    }
    if (G.hud) { G.hud.visible = s.hudVisible; G.hud.opacity = s.hudOpacity; }
    this._saved = null;
  }
}

Demo.SEGMENTS = SEGMENTS;
export default Demo;
