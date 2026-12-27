import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, smoothstep, angDiff, TAU } from '../core/math.js';
import { Rng } from '../core/rng.js';
import { valueNoise } from '../player/camera.js';
import { KIND, FR } from '../fx/particles.js';
import { Bot } from './bot.js';
import { EXTRA_SCENES, FILMS } from './scenesLong.js';

export const DURATION = 45;
// The six recorded scenes keep their exact timeline (0..45).  Every extra
// scene continues the same clock, so the SEGMENTS timeline is 0..92 and the
// short film is exactly its first BASE_COUNT entries.
export const BASE_COUNT = 6;
export const SEGMENTS = [
  { id: 'arrival', start: 0, end: 6 },
  { id: 'supermarket', start: 6, end: 12 },
  { id: 'street_fight', start: 12, end: 22 },
  { id: 'rescue', start: 22, end: 29 },
  { id: 'interaction', start: 29, end: 32.5 },
  { id: 'boss', start: 32.5, end: 45 },
];
for (let _i = 0, _t = DURATION; _i < EXTRA_SCENES.length; _i++) {
  const _sc = EXTRA_SCENES[_i];
  SEGMENTS.push({ id: _sc.id, start: _t, end: _t + _sc.dur });
  _t += _sc.dur;
}

const FIXED_DT = 1 / 30;
const EMPTY = Object.freeze({});
const DEG = Math.PI / 180;
// Per-segment time of day: exploration day, supermarket/combat late afternoon,
// rescue sunset, night street, boss night storm.
const SEGMENT_TOD = [0.05, 0.15, 0.32, 0.48, 0.85, 1.0];
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _subject = new THREE.Vector3();
const _chest = new THREE.Vector3();
const _bossC = new THREE.Vector3();
const _mayaC = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _axisOff = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
// Intensity of the two cold-white generator bay floods. 260 blew the frame
// out to white; 62 keeps the bay readable without clipping the soldier.
const GEN_FLOOD = 62;

function finite(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
function horiz(ax, az, bx, bz) { return Math.hypot(bx - ax, bz - az); }
function segmentAt(time) {
  // Only the six recorded scenes roll over on their own: an extra scene runs
  // until it is told to stop, exactly like holdSegment.
  for (let i = BASE_COUNT - 1; i >= 0; i--) {
    if (time >= SEGMENTS[i].start) return i;
  }
  return 0;
}

export class Demo {
  constructor(G) {
    this.G = G;
    // record.mjs reads window.LX.demo.SEGMENTS off the instance.
    this.SEGMENTS = SEGMENTS;
    this.FILMS = FILMS;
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
    this.holdSegment = false; // true = never roll into the next scene; the current one runs on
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

    // --- cine camera solver -------------------------------------------------
    this._holdAim = false;
    this._camChoice = 0;
    this._camChoiceT = 0;
    // Eight candidates: wanted, mirrored, raised, lowered and the four
    // 45-degree diagonals. _camCandFree/_camPickCandidate index 0..7.
    this._camCand = [];
    for (let i = 0; i < 8; i++) this._camCand.push(new THREE.Vector3());
    this._camPick = new THREE.Vector3();
    this._camMinD = 1.8;
    this._subjects = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this._lookAdj = new THREE.Vector3();
    this._cineShake = 0;
    this._clusterPt = new THREE.Vector3();
    this._offDemo = [];
    // Module-level scratch is shared with every Demo instance (tests create
    // several), so per-instance scratch for anything _updateCamera touches.
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._v3 = new THREE.Vector3();
    this._subject = new THREE.Vector3();
    this._chest = new THREE.Vector3();
    this._bossC = new THREE.Vector3();
    this._mayaC = new THREE.Vector3();
    this._mid = new THREE.Vector3();
    // Per-instance boss position scratch: _updateCamera must never alias or
    // mutate G.boss.pos (look.copy(bp); look.y += ... used to).
    this._bossPos = new THREE.Vector3();
    this._focusPoint = new THREE.Vector3();
    this._focusDist = -1;
    this._camConeActive = false;
    this._camConeLook = new THREE.Vector3();
    // Generator bay: flood flicker timer, warm hold lamp, carry-shot fill.
    this._genFlicker = 0;
    this._genWarm = null;
    this._carryFill = null;
    // Street-fight framing: the bus on the west kerb must never own the shot.
    this._bus = null;
    this._busR = 3;
    this._busCands = [];
    for (let i = 0; i < 10; i++) this._busCands.push(new THREE.Vector3());
    this._busPts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this._busSide = 1;
    this._grenadeCueT = 6.55;
    this._grenadeFired = false;
    // street:ots2 framing yaw: captured at the cut, then slewed at most
    // 0.5 rad/s towards the living-infected centroid direction.
    this._ots2Yaw = null;
    this._genOnT = 0;
    this._usePt = new THREE.Vector3();
    this._usePrev = false;
    this._useRelease = 0;
    // Shot-local smoothed framing yaws and stored world offsets. These never
    // feed back into the simulation: player.aimYaw / the bot are untouched.
    this._stYaw = null;
    this._wideOff = new THREE.Vector3();
    this._wideValid = false;
    this._wideOrbit = 0;
    this._bossLook = new THREE.Vector3();
    this._bossLookInit = false;
    // boss:fight framing yaw: the direction from the soldier to the boss,
    // captured at the cut and slewed at most 0.7 rad/s.
    this._bossYaw = null;
    this._landPt = new THREE.Vector3(0, 0, -58);
    this._stabCfg = { maxDeg: 48, maxMove: 4.8 };
    // Extra-scene camera contract: one reused object handed to scene.shot().
    this._xc = {
      p: new THREE.Vector3(), pl: null,
      pos: new THREE.Vector3(), look: new THREE.Vector3(),
      _chest: new THREE.Vector3(), _second: new THREE.Vector3(),
      addSubj: null, key: '', fov: 55, blend: 0, ots: false,
      maxDeg: 0, maxMove: 0,
    };
    if (G.events && typeof G.events.on === 'function') {
      this._offDemo.push(G.events.on('explosion', () => { this._cineShake = 1; }));
    }
  }

  // The EXTRA_SCENES descriptor for the current segment, or null while one of
  // the six recorded scenes is running.
  _extra() {
    const i = this.segmentIndex - BASE_COUNT;
    if (i < 0 || i >= EXTRA_SCENES.length) return null;
    return EXTRA_SCENES[i];
  }

  // -------------------------------------------------------------------------
  // lifecycle
  // -------------------------------------------------------------------------
  start() {
    if (this.active) return this;
    this._capture();
    this.active = true;
    this.done = false;
    this.holdSegment = false;
    this.time = 0;
    this.segmentIndex = -1;
    this.G.state = 'play';
    this.G._demoActive = true;
    if (this.G.camCtl) this.G.camCtl.aimFromPlayer = true;
    if (this.G.input && typeof this.G.input.setBot === 'function') this.G.input.setBot(this._botFn);
    this._installHudOverlay();
    this._enterSegment(0, true);
    return this;
  }

  stop() {
    this.active = false;
    this.done = true;
    this.holdSegment = false;
    this.G._demoActive = false;
    if (this.G.input && typeof this.G.input.clearBot === 'function') this.G.input.clearBot();
    this.bot.dispose();
    this.intent = null;
    if (this.G.camCtl) {
      this.G.camCtl.setCine(null);
      this.G.camCtl.stab = null;
      this.G.camCtl.stabCut = true;
      this.G.camCtl.aimFromPlayer = false;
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
      this.G._demoActive = true;
      if (this.G.camCtl) this.G.camCtl.aimFromPlayer = true;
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
      this._applyHoldAim();
      this._updateCamera(0);
      this._updateOverlay();
      return this.intent;
    }
    this.time += dt;
    // Keep G.time pinned to the demo clock even between advances so cues and
    // the audio log are stamped with the exact demo time.
    this.G.time = this.time;
    // An extra scene never rolls over into the next one: it runs on until it
    // is seeked away, exactly like holdSegment.
    const held = this.holdSegment || this.segmentIndex >= BASE_COUNT;
    if (this.time >= DURATION && !held) {
      this.time = DURATION;
      this.segmentTime = DURATION - SEGMENTS[BASE_COUNT - 1].start;
      const out = this.bot.update(dt);
      this.intent = out;
      this._applyHoldAim();
      this._updateCamera(dt);
      this._updateOverlay();
      // In manual mode (record.mjs / tests) freeze at the end instead of
      // restoring the pre-demo state: the audio log must stay at t=45.
      if (this.G.manual) {
        this.active = false;
        this.done = true;
        if (this.G.camCtl) { this.G.camCtl.stab = null; this.G.camCtl.aimFromPlayer = false; }
      } else this.stop();
      return out;
    }
    const idx = segmentAt(this.time);
    if (idx !== this.segmentIndex && !held) this._enterSegment(idx, false);
    this.segmentTime = this.time - SEGMENTS[this.segmentIndex].start;
    this.intent = this.bot.update(dt);
    this._applyHoldAim();
    this._segmentUpdate(dt);
    this._updateUsePose(dt);
    this._updateOverlay();
    return this.intent;
  }

  // Machine work: while the generator hold runs, the soldier stands on the
  // control side of the machine, faces it, leans in and puts both hands on the
  // panel. Released the moment the engine catches so he can step back.
  _updateUsePose(dt) {
    const G = this.G, p = G.player;
    const anim = p && p.anim;
    if (!anim || typeof anim.setUseTarget !== 'function') return;
    const seg = SEGMENTS[this.segmentIndex];
    const id = seg ? seg.id : '';
    const on = id === 'interaction' && G.mission && !G.mission.generatorOn && this.segmentTime < 3.05;
    if (on) {
      const gen = this._generatorEntity();
      if (gen) {
        this._usePt.set(gen.x + 0.65, gen.y + 0.95, gen.z);
        anim.setUseTarget(this._usePt);
        this._usePrev = true;
        this._useRelease = 0;
        return;
      }
    }
    if (this._usePrev) {
      // Ease out over 0.35 s instead of snapping the arms down.
      this._useRelease += dt || 0;
      if (this._useRelease < 0.35) { anim.setUseTarget(this._usePt); return; }
    }
    this._usePrev = false;
    anim.setUseTarget(null);
  }

  _applyHoldAim() {
    if (this._holdAim && this.intent) this.intent.aim = true;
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
    this._grenadeFired = false;
    this._genOnT = 0;
    this._marketZombie = null;
    this._marketAmmo = null;
    this._marketMedkit = null;
    this._maya = null;
    this._holdAim = false;
    this._camChoice = 0;
    this._camChoiceT = 0;
    this._cineShake = 0;
    this._genFlicker = 0;
    this._grenadeFired = false;
    this._genOnT = 0;
    this._usePrev = false;
    this._useRelease = 0;
    this._ots2Yaw = null;
    this._stYaw = null;
    this._wideValid = false;
    this._wideOrbit = 0;
    this._bossLookInit = false;
    this._bossYaw = null;

    this._applySegmentTod(i);
    this._setupSegment(i);
    if (this.G.camCtl) { this.G.camCtl.stab = this._stabCfg; this.G.camCtl.aimFromPlayer = true; }
    this.bot.reset();
    this.bot.lookAhead();
    this.intent = this.bot.update(0);
    if (i === 4) {
      // GENERATOR pre-roll: install the script BEFORE the warm-up and keep the
      // bot state across it, so the first 1.7 s of the 3.05 s hold are already
      // done when recording starts. The engine therefore catches at segment
      // t = 1.35 s and the floods get ~2 s of lit footage.
      this.bot.script(this._scriptForSegment(i));
      this.intent = this.bot.update(0);
      this._warmup(i);
      this._postSetupSegment(i);
      this.intent = this.bot.update(0);
    } else {
      this._warmup(i);
      this._postSetupSegment(i);
      this.bot.reset();
      this.bot.script(this._scriptForSegment(i));
      this.intent = this.bot.update(0);
    }
    // The warm-up above may have fired messages (stage banners, radio); none
    // of it belongs on screen at the head of the scene.
    if (this.G.hud && typeof this.G.hud.clearMessages === 'function') this.G.hud.clearMessages();
    this._applyHoldAim();
    this._updateCamera(0);
    this._updateOverlay();
  }

  _warmup(i) {
    // Interaction pre-rolls 1.7 s of the 3.05 s generator hold (see
    // _enterSegment), so the engine catches at segment t = 1.35 s.
    const x = this._extra();
    const durations = [1.0, 0.8, 0.8, 0.8, 1.7, 0.8];
    const dur = x ? x.warmup : (durations[i] || 0.8);
    const steps = Math.max(1, Math.round(dur * 30));
    // Warm-up only settles the simulation; it must not pollute the audio log
    // (engine.js stamps G.time, which is pinned to the segment start here).
    const audio = this.G.audio;
    const savedLog = audio ? audio.log : null;
    if (audio) audio.log = null;
    for (let s = 0; s < steps; s++) this._advance(FIXED_DT);
    if (audio) audio.log = savedLog;
    // Looped voices (wind, rain, city, fires) that started while the log was
    // detached are now written at the current time so renderLog() knows them.
    if (audio && savedLog && typeof audio.resync === 'function') audio.resync();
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
    // Demo damage must never wash the frame red: clamp the hurt overlay and
    // bleed it off in well under half a second.
    if (G.gfx && G.gfx.hurt > 0) {
      if (G.gfx.hurt > 0.35) G.gfx.hurt = 0.35;
      G.gfx.hurt = Math.max(0, G.gfx.hurt - dt * 2.4);
    }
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
    this._setGenWarm(false);
    if (G.player && G.player.anim && typeof G.player.anim.setUseTarget === 'function') G.player.anim.setUseTarget(null);
    this._usePrev = false;
    this._useRelease = 0;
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
    const G = this.G;
    const ents = G.props && G.props.ents;
    if (ents) {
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
    /* Two strong cold-white spot lights that actually light the generator
       bay. The old code only flipped the emissive on the lamp props, which
       left the whole bay at ambient. */
    if (!this._genFloods) {
      this._genFloods = [];
      const mk = (x, y, z) => {
        const s = new THREE.SpotLight(0xdfeaff, 0, 26, Math.PI / 3.4, 0.55, 1.4);
        s.position.set(x, y, z);
        s.target = new THREE.Object3D();
        s.target.position.set(-9, 0.8, -19.5);
        s.castShadow = false;
        s.visible = false;
        if (G.scene) { G.scene.add(s); G.scene.add(s.target); }
        this._genFloods.push(s);
      };
      mk(-6.2, 4.6, -16.2);
      mk(-11.8, 4.6, -22.8);
    }
    for (let i = 0; i < this._genFloods.length; i++) {
      const f = this._genFloods[i];
      f.visible = on;
      f.intensity = on ? GEN_FLOOD : 0;
    }
    if (on) {
      const gen = this._generatorEntity();
      const gx = gen ? gen.x : -9, gy = gen ? gen.y + 1.0 : 1.0, gz = gen ? gen.z : -19.5;
      this._sparks(gx, gy, gz, 26);
      if (G.audio) G.audio.play('generator', { x: gx, y: gy, z: gz, vol: 0.7 });
    }
  }

  // -------------------------------------------------------------------------
  // per-segment state
  // -------------------------------------------------------------------------
  _applySegmentTod(i) {
    const G = this.G;
    const x = this._extra();
    const tod = x ? x.tod : (SEGMENT_TOD[i] !== undefined ? SEGMENT_TOD[i] : 0);
    this.tod = tod;
    // The demo owns the clock: mirror it into the mission so nothing else
    // re-lights the scene from a stale stage time of day.
    if (G.mission) { G.mission.tod = tod; G.mission.todTarget = tod; }
    if (G.gfx && typeof G.gfx.setTimeOfDay === 'function') G.gfx.setTimeOfDay(tod);
  }

  _setupSegment(i) {
    const x = this._extra();
    // x.setup() runs _setupCommon(), whose mission.stageJump() re-lights the
    // scene from the stage time of day; re-apply the scene's own tod after it.
    if (x) { x.setup(this); this._applySegmentTod(i); return; }
    // The six recorded scenes keep their exact look: their tod is applied once
    // by _applySegmentTod(i) before this call and must not be re-applied.
    const id = SEGMENTS[i].id;
    if (id === 'arrival') this._setupArrival();
    else if (id === 'supermarket') this._setupSupermarket();
    else if (id === 'street_fight') this._setupStreet();
    else if (id === 'rescue') this._setupRescue();
    else if (id === 'interaction') this._setupInteraction();
    else if (id === 'boss') this._setupBoss();
  }

  _postSetupSegment(i) {
    const x = this._extra();
    if (x) { x.post(this); return; }
    const id = SEGMENTS[i].id;
    if (id === 'boss') this._postBoss();
  }

  _setupArrival() {
    this._setupCommon(0);
    this._setPlayer(1.5, 70, Math.PI, { pitch: -0.06, light: false });
    this._setEnvironment(0.25, 0.85, 0.55, 'music_tension');
    const a = this._spawnZ('walker', -2.5, 52, { yaw: 0.4, state: 'wander', alert: 0 });
    const b = this._spawnZ('walker', 3.0, 48, { yaw: -0.7, state: 'wander', alert: 0 });
    if (a) { a.wanderTarget.set(-7, 0, 46); a.wanderT = 9; a.baseSpeed = 0.55; }
    if (b) { b.wanderTarget.set(7, 0, 42); b.wanderT = 9; b.baseSpeed = 0.5; }
  }

  _setupSupermarket() {
    this._setupCommon(1);
    // Aisle between the gondola rows at z 35.2 and 38.3 (aisle centre 36.75).
    this._setPlayer(-16, 36.75, -Math.PI / 2, { pitch: -0.02, light: true });
    this._setEnvironment(0.2, 0.6, 0.3, 'music_tension');
    this._marketAmmo = this._spawnPickup('ammo_rifle', -18.5, 36.75, 30);
    this._marketMedkit = this._spawnPickup('medkit', -24.0, 36.75, 1);
    // Dormant at the far end of the aisle, just past the shelf ends (x -31).
    this._marketZombie = this._spawnZ('walker', -32.5, 36.75, { yaw: Math.PI / 2, state: 'dormant', alert: 0, pose: 'stand' });
    if (this._marketZombie) { this._marketZombie.hp = 40; this._marketZombie.maxHp = 40; }
  }

  _setupStreet() {
    this._setupCommon(2);
    this._setPlayer(0, 22, Math.PI, { pitch: 0, light: false });
    this._setEnvironment(0.45, 0.9, 0.7, 'music_combat');
    this._addWreck(5.2, 16, 0.25);
    this._addBarrel(2.5, 12);
    // 3-8 m in front of the camera, spread across the avenue.
    const walkers = [
      [1.5, 17], [3.5, 16], [2.5, 18.5], [-4, 15], [-2, 13], [0, 17],
      [4, 14], [-5, 11], [3, 10], [-1, 19], [5, 12], [-3, 17],
    ];
    for (let i = 0; i < walkers.length; i++) {
      const z = this._spawnZ('walker', walkers[i][0], walkers[i][1], { yaw: Math.PI, state: 'chase', alert: 1 });
      if (z) {
        z.target = this.G.player; z.memory = 8; z.lastSeen.copy(this.G.player.pos);
        if (z.hp > 60) { z.hp = 60; z.maxHp = 60; }
      }
    }
    const r1 = this._spawnZ('runner', -3, 14, { yaw: Math.PI, state: 'chase', alert: 1 });
    const r2 = this._spawnZ('runner', 3, 12, { yaw: Math.PI, state: 'chase', alert: 1 });
    if (r1) { r1.target = this.G.player; r1.memory = 8; if (r1.hp > 50) { r1.hp = 50; r1.maxHp = 50; } }
    if (r2) { r2.target = this.G.player; r2.memory = 8; if (r2.hp > 50) { r2.hp = 50; r2.maxHp = 50; } }
  }

  _setupRescue() {
    this._setupCommon(2);
    // Storeroom x -38..-33, z 38..48. Maya waits in the middle under the lamp.
    this._setPlayer(-34.4, 44.5, -Math.PI / 2, { pitch: -0.05, light: true });
    this._setEnvironment(0.5, 0.8, 0.6, 'music_tension');
    const maya = this._findCiv('Maya Torres');
    this._maya = maya;
    if (maya) {
      maya.state = 'waiting';
      maya.hp = 100;
      maya.pos.set(-35.6, this.G.level.groundY(-35.6, 44.5), 44.5);
      maya.yaw = Math.PI / 2;
      if (maya.rig && maya.rig.root) maya.rig.root.position.copy(maya.pos);
    }
  }

  _setupInteraction() {
    this._setupCommon(4);
    const G = this.G;
    const gen = this._generatorEntity();
    if (gen) {
      // Control side is +x: the soldier works the panel 0.65 m out from the
      // machine, facing it, leaning in with both hands on it.
      const px = gen.x + 0.65, pz = gen.z;
      const gy = G.physics && typeof G.physics.ground === 'function' ? G.physics.ground(px, pz) : 0;
      this._setPlayer(px, pz, -Math.PI / 2, { pitch: -0.30, light: true });
      if (G.player) {
        G.player.pos.y = gy;
        if (G.player.rig && G.player.rig.root) G.player.rig.root.position.copy(G.player.pos);
      }
    } else {
      this._setPlayer(-7.0, -19.5, -Math.PI / 2, { pitch: -0.05, light: true });
    }
    this._setEnvironment(0.6, 0.9, 0.7, 'music_tension');
    if (this.G.mission) {
      this.G.mission.generatorOn = false;
      this.G.mission.holdRemaining = 75;
      this.G.mission.progress = 0;
    }
    this._setCheckpointLights(false);
    if (gen) gen.on = false;
    // Warm lamp at the machine so hands, face and the generator are readable
    // during the hold, before the cold floods catch.
    this._setGenWarm(true);
    /* The generator bay at dusk is otherwise too dark to read: a cold ambient
       lift over the bay so the soldier and the machine are visible before the
       floods come on. */
    if (this.G.gfx && this.G.gfx.hemi) {
      this.G.gfx.hemi.intensity = Math.max(this.G.gfx.hemi.intensity, 1.1);
    }
    // The first frame of the segment is already the hold, not a walk-up.
    this._updateUsePose(0);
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
    b.maxHp = 3200;
    b.hp = 1500;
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
    const x = this._extra();
    if (x) return x.script(this);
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
    // Weapon raised for the whole aisle walk; the bot keeps it up while fighting.
    this._holdAim = true;
    bot.setLight(true);
    bot.setWeapon('rifle');
    yield* bot.moveTo(-22.0, 36.75, { stop: 0.35, run: false, timeout: 3.0 });
    this._holdAim = false;
    const z = this._marketZombie;
    if (z && !z.dead) {
      yield* bot.fight({ duration: 3.0, leash: { x: -22, z: 36.75, r: 2.5 }, stopWhen: () => z.dead });
    }
    yield* bot.idle(0.4);
  }

  *_scriptStreet() {
    const bot = this.bot;
    bot.setWeapon('rifle');
    bot.setLight(false);
    yield* bot.fight({ duration: 5.8, leash: { x: 0, z: 22, r: 3 } });
    // The grenade is thrown on a fixed cue (segment t = 6.55) so the blast
    // lands at t = 8.2, inside the wide shot, instead of drifting with the
    // bot's fight timer.
    yield* bot.waitUntil(() => this._grenadeFired, 1.6);
    // Second wave: the grenade cluster, spawned after the rifle burst so it
    // is still alive when the grenade goes off.
    const walkers2 = [
      [4, 14], [-5, 11], [3, 10], [-1, 19], [5, 12], [-3, 17],
    ];
    for (let i = 0; i < walkers2.length; i++) {
      const z = this._spawnZ('walker', walkers2[i][0], walkers2[i][1], { yaw: Math.PI, state: 'chase', alert: 1 });
      if (z) { z.target = this.G.player; z.memory = 8; z.lastSeen.copy(this.G.player.pos); }
    }
    yield* bot.fight({ duration: 3.6, leash: { x: 0, z: 22, r: 3 } });
    yield* bot.idle(0.2);
  }

  *_scriptRescue() {
    const bot = this.bot, G = this.G, maya = this._maya;
    if (!maya) { yield* bot.idle(7); return; }
    bot.setWeapon('pistol');
    bot.setLight(true);
    yield* bot.crouch(true);
    yield* bot.use(maya, { hold: 0.55, timeout: 1.6, approach: false });
    yield* bot.crouch(false);
    yield* bot.waitUntil(() => G.player.carrying === maya, 1.0);
    // The cut to the evac tent is fired by _segmentUpdate at t = 3.0.
    yield* bot.waitUntil(() => this._rescueCut, 4.0);
    bot.setWeapon('pistol');
    // 7.1 m at the 2.3 m/s carry speed takes about three seconds.  Do not
    // aim/fire during this walk: aiming would silently reduce that speed.
    yield* bot.moveTo(-16, -36.6, { stop: 0.30, run: false, timeout: 3.0, fight: false });
    yield* bot.waitUntil(() => this.segmentTime >= 6.15, 0.6);
    yield* bot.drop(1.2);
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
    const bot = this.bot, G = this.G, b = G.boss;
    bot.setWeapon('rifle');
    bot.setLight(false);
    // Hold position for the landing, then fight.
    yield* bot.waitUntil(() => !b || b.state === 'combat' || b.state === 'death', 4.2);
    yield* bot.fight({ duration: 2.4, boss: true, leash: { x: 0, z: -52, r: 14 } });
    if (b && b.active && G.inventory && G.inventory.grenades > 0) {
      yield* bot.throwGrenade(() => b.pos);
    }
    yield* bot.fight({ duration: 8, boss: true, leash: { x: 0, z: -52, r: 14 } });
  }

  // Bus exclusion volume. The bus sits at the west kerb; a candidate camera
  // inside it (or within 3 m of its axis) is never used.
  _findBus() {
    if (this._bus) return this._bus;
    const ents = this.G.props && this.G.props.ents;
    if (!ents) return null;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e) continue;
      const m = e.model || e.kind || '';
      if (!/bus|coach/i.test(m)) continue;
      this._bus = e;
      this._busR = Math.max(2.2, Math.min(6, e.radius || e.half || 3));
      return e;
    }
    return null;
  }

  _busClear(c) {
    const b = this._findBus();
    if (!b) return true;
    const dx = c.x - b.x, dz = c.z - b.z;
    return Math.hypot(dx, dz) >= this._busR + 3.0;
  }

  // Count living enemies visible from a candidate camera: physics.raycast from
  // the camera to each live zombie's chest, blocked by world geometry only.
  _visibleEnemies(c, outList) {
    const G = this.G, Z = G.zombies, phys = G.physics;
    let n = 0;
    if (!Z || !Z.list) return 0;
    for (let i = 0; i < Z.list.length; i++) {
      const z = Z.list[i];
      if (!z || z.dead || z.hp <= 0 || !z.pos) continue;
      const tx = z.pos.x, ty = z.pos.y + 1.0, tz = z.pos.z;
      const dx = tx - c.x, dy = ty - c.y, dz = tz - c.z;
      const len = Math.hypot(dx, dy, dz);
      if (len < 0.5) continue;
      if (phys && typeof phys.raycast === 'function') {
        const h = phys.raycast(c.x, c.y, c.z, dx / len, dy / len, dz / len, len, { sight: true });
        if (h && h.t < len - 0.35) continue;
      }
      if (outList && n < outList.length) outList[n].set(tx, ty, tz);
      n++;
    }
    return n;
  }

  // Pick the wide-shot side: free line to the player and to >= 2 living
  // enemies, outside the bus. Scores ten candidates around the player and
  // keeps the best. The choice is made ONCE, on the first frame of the shot,
  // and stored as a world offset from the player; afterwards the camera only
  // rides with the player plus a slow 0.06 rad/s orbit, so it can never race
  // around the soldier when the bot's aimYaw turns.
  _streetWide(pl, outPos, outLook) {
    const p = pl.pos;
    const dt = Math.max(0, Math.min(1 / 30, this.G.dt || 0));
    if (!this._wideValid) {
      const yaw0 = pl.aimYaw;
      const fx0 = Math.sin(yaw0), fz0 = Math.cos(yaw0);
      const rx0 = Math.cos(yaw0), rz0 = -Math.sin(yaw0);
      const C0 = this._busCands;
      const R0 = 6.2;
      C0[0].set(p.x + rx0 * R0, p.y + 2.2, p.z + rz0 * R0);
      C0[1].set(p.x - rx0 * R0, p.y + 2.2, p.z - rz0 * R0);
      C0[2].set(p.x + rx0 * R0 * 0.7 + fx0 * R0 * 0.7, p.y + 2.2, p.z + rz0 * R0 * 0.7 + fz0 * R0 * 0.7);
      C0[3].set(p.x - rx0 * R0 * 0.7 + fx0 * R0 * 0.7, p.y + 2.2, p.z - rz0 * R0 * 0.7 + fz0 * R0 * 0.7);
      C0[4].set(p.x + rx0 * R0 * 0.7 - fx0 * R0 * 0.7, p.y + 2.2, p.z + rz0 * R0 * 0.7 - fz0 * R0 * 0.7);
      C0[5].set(p.x - rx0 * R0 * 0.7 - fx0 * R0 * 0.7, p.y + 2.2, p.z - rz0 * R0 * 0.7 - fz0 * R0 * 0.7);
      C0[6].set(p.x + fx0 * R0, p.y + 2.4, p.z + fz0 * R0);
      C0[7].set(p.x - fx0 * R0, p.y + 2.4, p.z - fz0 * R0);
      C0[8].set(p.x + rx0 * R0 * 0.45 + fx0 * R0 * 0.9, p.y + 2.3, p.z + rz0 * R0 * 0.45 + fz0 * R0 * 0.9);
      C0[9].set(p.x - rx0 * R0 * 0.45 + fx0 * R0 * 0.9, p.y + 2.3, p.z - rz0 * R0 * 0.45 + fz0 * R0 * 0.9);
      const chest0 = this._busPts[0].set(p.x, p.y + 1.35, p.z);
      let best0 = -1, bestScore0 = -1;
      for (let i = 0; i < 10; i++) {
        const c = C0[i];
        if (!this._busClear(c)) continue;
        if (!this._sphereClear(chest0.x, chest0.y, chest0.z, c.x, c.y, c.z, 0.25)) continue;
        const n = this._visibleEnemies(c, null);
        if (n < 2) continue;
        const dx = c.x - p.x, dz = c.z - p.z;
        const side = Math.abs(dx * rx0 + dz * rz0) / (Math.hypot(dx, dz) || 1);
        const score = n * 10 + side * 4;
        if (score > bestScore0) { bestScore0 = score; best0 = i; }
      }
      if (best0 < 0) best0 = this._busClear(C0[0]) ? 0 : 1;
      this._busSide = (best0 === 0 || best0 === 2 || best0 === 4 || best0 === 8) ? 1 : -1;
      this._wideOff.copy(C0[best0]).sub(p);
      this._wideOrbit = 0;
      this._wideValid = true;
    }
    this._wideOrbit += 0.06 * dt;
    const ca = Math.cos(this._wideOrbit), sa = Math.sin(this._wideOrbit);
    const ox = this._wideOff.x * ca + this._wideOff.z * sa;
    const oz = -this._wideOff.x * sa + this._wideOff.z * ca;
    outPos.set(p.x + ox, p.y + this._wideOff.y, p.z + oz);
    // Never above the soldier's head: looking down from a high camera put him
    // at the top edge of the frame with the pack filling the foreground.
    if (outPos.y > p.y + 1.9) outPos.y = p.y + 1.9;
    // Final look point: 65 % soldier chest, 35 % centre of the visible group,
    // so the soldier is framed with the infected instead of above them.
    const n = this._visibleEnemies(outPos, this._busPts);
    if (n >= 1) {
      let sx = 0, sy = 0, sz = 0, cnt = 0;
      for (let i = 1; i < this._busPts.length; i++) {
        const v = this._busPts[i];
        if (!isFinite(v.x + v.y + v.z)) continue;
        sx += v.x; sy += v.y; sz += v.z; cnt++;
      }
      if (cnt > 0) {
        outLook.set(
          p.x * 0.65 + (sx / cnt) * 0.35,
          (p.y + 1.35) * 0.65 + sy / cnt * 0.35,
          p.z * 0.65 + (sz / cnt) * 0.35
        );
        return;
      }
    }
    outLook.set(p.x + fx * 5, p.y + 1.1, p.z + fz * 5);
  }

  _streetCluster() {
    const G = this.G, Z = G.zombies, p = G.player;
    const out = this._clusterPt;
    if (!Z || !Z.list || !p) return null;
    let n = 0, sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < Z.list.length; i++) {
      const z = Z.list[i];
      if (!z || z.dead || z.hp <= 0) continue;
      if (horiz(p.pos.x, p.pos.z, z.pos.x, z.pos.z) > 14) continue;
      sx += z.pos.x; sy += z.pos.y + 0.8; sz += z.pos.z; n++;
    }
    if (n < 2) return null;
    return out.set(sx / n, sy / n, sz / n);
  }

  // Horizontal direction from the player to the centroid of the living
  // infected within 14 m. Returns null when there is nothing to frame.
  _clusterYaw() {
    const G = this.G, Z = G.zombies, p = G.player;
    if (!Z || !Z.list || !p) return null;
    let n = 0, sx = 0, sz = 0;
    for (let i = 0; i < Z.list.length; i++) {
      const z = Z.list[i];
      if (!z || z.dead || z.hp <= 0) continue;
      if (horiz(p.pos.x, p.pos.z, z.pos.x, z.pos.z) > 14) continue;
      sx += z.pos.x; sz += z.pos.z; n++;
    }
    if (n === 0) return null;
    return Math.atan2(sx / n - p.pos.x, sz / n - p.pos.z);
  }

  // Smoothed framing yaw for the over-shoulder street shots. Captured at the
  // cut, then moved along the shortest angle towards the soldier's aim with a
  // 0.35 s time constant and at most 0.8 rad/s. The soldier may turn faster
  // than the camera; that looks natural and never whips the shot around.
  _stYawFor(dt, aimYaw) {
    if (this._stYaw === null || this._stYaw === undefined || !isFinite(this._stYaw)) {
      this._stYaw = aimYaw;
      return this._stYaw;
    }
    const d = angDiff(this._stYaw, aimYaw);
    const step = Math.min(Math.abs(d), 0.8 * (dt || 0), Math.abs(d) * (1 - Math.exp(-(dt || 0) / 0.35)));
    this._stYaw += (d > 0 ? 1 : -1) * step;
    return this._stYaw;
  }

  // boss:fight framing yaw: at the cut capture the direction from the soldier
  // to the boss; afterwards slew towards the current direction at no more than
  // 0.7 rad/s so the shot never whips around when the boss circles.
  _bossYawFor(dt) {
    const G = this.G, p = G.player, b = G.boss;
    let want = null;
    if (p && b && b.pos) want = Math.atan2(b.pos.x - p.pos.x, b.pos.z - p.pos.z);
    if (this._bossYaw === null || this._bossYaw === undefined || !isFinite(this._bossYaw)) {
      this._bossYaw = (want !== null) ? want : (p ? p.aimYaw : 0);
      return this._bossYaw;
    }
    if (want !== null) {
      const d = angDiff(this._bossYaw, want);
      const maxStep = 0.7 * (dt || 0);
      if (Math.abs(d) <= maxStep) this._bossYaw = want;
      else this._bossYaw += (d > 0 ? 1 : -1) * maxStep;
    }
    return this._bossYaw;
  }

  // Keep the soldier inside the frame: if the horizontal angle between the
  // view direction and the direction to his chest is larger than 17 deg, the
  // look point is turned towards the chest until it is exactly 17 deg.
  _keepSubjectInFrame(pos, look, chest, limitDeg) {
    let vx = look.x - pos.x, vz = look.z - pos.z;
    const vl = Math.hypot(vx, vz);
    if (vl < 1e-4) return;
    vx /= vl; vz /= vl;
    let cx = chest.x - pos.x, cz = chest.z - pos.z;
    const cl = Math.hypot(cx, cz);
    if (cl < 1e-4) return;
    cx /= cl; cz /= cl;
    const dot = clamp(vx * cx + vz * cz, -1, 1);
    const ang = Math.acos(dot);
    const LIMIT = (limitDeg === undefined ? 17 : limitDeg) * DEG;
    if (ang <= LIMIT) return;
    const cross = vx * cz - vz * cx;
    const a = ang - LIMIT;
    const s = Math.sin(a), co = Math.cos(a);
    const sign = cross >= 0 ? 1 : -1;
    const rx = vx * co + cz * s * sign;
    const rz = vz * co - vx * s * sign;
    look.x = pos.x + rx * vl;
    look.z = pos.z + rz * vl;
  }

  // street:ots2 yaw: at the cut (or when the shot starts) capture the
  // direction to the infected centroid; afterwards slew towards the current
  // centroid direction at no more than 0.5 rad/s so the camera never whips
  // around with the bot's aimYaw.
  _ots2YawFor(dt) {
    const p = this.G.player;
    const want = this._clusterYaw();
    if (this._ots2Yaw === null || this._ots2Yaw === undefined || !isFinite(this._ots2Yaw)) {
      this._ots2Yaw = (want !== null && want !== undefined) ? want : p.aimYaw;
      return this._ots2Yaw;
    }
    if (want !== null && want !== undefined) {
      const d = angDiff(this._ots2Yaw, want);
      const maxStep = 0.5 * (dt || 0);
      if (Math.abs(d) <= maxStep) this._ots2Yaw = want;
      else this._ots2Yaw += (d > 0 ? 1 : -1) * maxStep;
    }
    return this._ots2Yaw;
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
    const x = this._extra();
    if (x) { x.update(this, t, dt); return; }
    if (id === 'arrival') {
      if (t > 3.4) this.bot.setLight(true);
      this._cue('scream', t > 1.8, () => {
        if (G.audio) G.audio.play('scream_far1', { x: -10, y: 3, z: 40, vol: 0.5 });
      });
    } else if (id === 'supermarket') {
      this._cue('wake', t > 3.05, () => {
        const z = this._marketZombie;
        if (z && !z.dead) {
          z.state = 'chase'; z.alert = 1; z.memory = 8;
          z.target = G.player;
          if (z.lastSeen) z.lastSeen.copy(G.player.pos);
        }
      });
    } else if (id === 'rescue') {
      if (t >= 3.0 && !this._rescueCut) {
        this._rescueCut = true;
        this._doRescueCut();
      }
      const maya = this._maya;
      if (maya && maya.state === 'saved' && !this._survivorAnnounced) {
        this._survivorAnnounced = true;
        if (G.hud) G.hud.banner('SURVIVOR SECURED', 'Maya Torres is safe', 2.5);
        if (G.audio) G.audio.play('civ_thanks', { x: maya.pos.x, y: maya.pos.y + 1.2, z: maya.pos.z, vol: 0.8 });
      }
    } else if (id === 'street_fight') {
      // Fixed grenade cue: the throw starts at 6.55 s and the 1.65 s fuse puts
      // the blast at 8.2 s, dead centre of the wide shot.
      if (t >= this._grenadeCueT && !this._grenadeFired) {
        this._grenadeFired = true;
        const g = this._streetCluster();
        if (g && G.inventory && G.inventory.grenades > 0 && this.bot && typeof this.bot.throwGrenade === 'function') {
          const it = this.bot.throwGrenade(() => g);
          if (it && typeof it.next === 'function') { try { it.next(); } catch (e) { /* bot optional */ } }
        }
      }
    } else if (id === 'interaction') {
      this._cue('spark1', t > 0.9, () => this._sparks(-9, 1.0, -19.5, 10));
      this._cue('spark2', t > 1.6, () => this._sparks(-9, 1.1, -19.5, 12));
      this._cue('spark3', t > 2.3, () => this._sparks(-9, 1.0, -19.5, 14));
      if (G.mission && G.mission.generatorOn && !this._cueFlags.genOn) {
        this._cueFlags.genOn = 1;
        this._genOnT = t;
        this._setCheckpointLights(true);
        this._setGenWarm(false);
        this._genFlicker = 0.5;
        const gen = this._generatorEntity();
        if (gen) {
          gen.on = true; gen.shakeT = 1.2;
          this._sparks(gen.x, gen.y + 1.0, gen.z, 24);
          this._exhaustPuff(gen.x, gen.y + 1.1, gen.z, 14);
          this._exhaustPuff(gen.x, gen.y + 1.2, gen.z, 8);
        }
      }
      // Short flicker on the two cold floods as the generator catches, so the
      // bay reads as powered rather than snapping on.
      if (this._genFlicker > 0) {
        this._genFlicker = Math.max(0, this._genFlicker - dt);
        const u = 1 - this._genFlicker / 0.5;
        const fl = 0.30 + 0.70 * Math.abs(Math.sin(u * 43.0) * Math.sin(u * 19.0 + 1.7));
        if (this._genFloods) {
          for (let i = 0; i < this._genFloods.length; i++) this._genFloods[i].intensity = GEN_FLOOD * fl;
        }
      }
    } else if (id === 'boss') {
      this._cue('lightning1', t > 0.35, () => this._lightning('thunder1'));
      this._cue('lightning2', t > 3.0, () => this._lightning('thunder2'));
      this._cue('lightning3', t > 6.6, () => this._lightning('thunder1'));
      // The helicopter only comes in once the boss is down (or at 11 s at the
      // latest, so the extraction beat is never lost if the fight runs long).
      this._cue('heli', (t > 9.0 && G.boss && (G.boss.hp <= 0 || G.boss.state === 'death')) || t > 11.0, () => this._activateHeli());
      if (this._cueFlags.heli && G.heli) G.heli.yaw = Math.sin(t * 0.7) * 0.55;
      const b = G.boss, p = G.player;
      if (b && b.active && p) {
        const dist = horiz(p.pos.x, p.pos.z, b.pos.x, b.pos.z);
        if (t > 7.0 && b.hp > 0) this.bot.setWeapon(dist < 8 ? 'shotgun' : 'rifle');
        if (b.state === 'death' && !this._bossDeathAnnounced) {
          this._bossDeathAnnounced = true;
          // Short, gentle slow motion on the kill so the collapse reads,
          // then back to full speed for the end card.
          G.timeScale = 0.45;
          G._slowT = 0.9;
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

  _sparks(x, y, z, n) {
    const G = this.G, fx = G.fx;
    if (!fx) return;
    if (typeof fx.sparks === 'function') {
      try { fx.sparks(x, y, z, n || 14); return; } catch (e) { /* fall through */ }
    }
    const pool = fx.glow;
    const tpl = fx._p;
    if (!pool || typeof pool.spawn !== 'function' || !tpl) return;
    const r = G.rngFx || G.rng;
    const ember = (KIND && KIND.EMBER !== undefined) ? KIND.EMBER : 3;
    const frame = (FR && FR.ember !== undefined) ? FR.ember : 0;
    const count = n || 14;
    for (let i = 0; i < count; i++) {
      const a = r.range(0, TAU);
      const sp = r.range(1.2, 4.5);
      tpl.size = 0.016 + r.next() * 0.018;
      tpl.size1 = tpl.size * 0.35;
      tpl.x = x + r.range(-0.12, 0.12);
      tpl.y = y + r.range(-0.08, 0.18);
      tpl.z = z + r.range(-0.12, 0.12);
      tpl.vx = Math.cos(a) * sp;
      tpl.vy = r.range(1.0, 4.0);
      tpl.vz = Math.sin(a) * sp;
      tpl.kind = ember;
      tpl.life = 0.3 + r.next() * 0.45;
      tpl.drag = 0.7;
      tpl.gy = -9.0; tpl.gx = 0; tpl.gz = 0;
      tpl.color = [1.0, 0.95, 0.72];
      tpl.color1 = [1.0, 0.32, 0.04];
      tpl.frame = frame;
      tpl.alpha = 1.0; tpl.aIn = 0.02; tpl.aOut = 0.55;
      tpl.soft = 0.12; tpl.stretch = 0.7; tpl.rot = 0; tpl.rotV = 0;
      tpl.fire = 1.0; tpl.turb = 0.4;
      pool.spawn(tpl);
    }
  }

  // Warm work lamp clipped to the generator during the hold. Created lazily so
  // segments that never visit the bay pay nothing.
  _setGenWarm(on) {
    const G = this.G;
    if (!this._genWarm) {
      if (!G.scene) return;
      const l = new THREE.PointLight(0xffc98a, 0, 8, 1.6);
      l.position.set(-9, 1.7, -18.4);
      l.castShadow = false;
      l.visible = false;
      G.scene.add(l);
      this._genWarm = l;
    }
    const l = this._genWarm;
    l.visible = !!on;
    l.intensity = on ? 10 : 0;
  }

  // Grey exhaust puff from the generator when it catches. Uses the smoke pool
  // when fx exposes one, otherwise the glow pool with a smoke frame.
  _exhaustPuff(x, y, z, n) {
    const G = this.G, fx = G.fx;
    if (!fx) return;
    const pool = (fx.smoke && typeof fx.smoke.spawn === 'function') ? fx.smoke
      : (fx.glow && typeof fx.glow.spawn === 'function') ? fx.glow : null;
    const tpl = fx._p;
    if (!pool || !tpl) return;
    const r = G.rngFx || G.rng;
    const kind = (KIND && KIND.SMOKE !== undefined) ? KIND.SMOKE : 1;
    const frame = (FR && FR.smoke0 !== undefined) ? FR.smoke0 : 0;
    const count = n || 12;
    for (let i = 0; i < count; i++) {
      const s = 0.22 + r.next() * 0.26;
      tpl.size = s; tpl.size1 = s * 2.4;
      tpl.x = x + r.range(-0.10, 0.10);
      tpl.y = y + r.range(0.0, 0.15);
      tpl.z = z + r.range(-0.10, 0.10);
      tpl.vx = r.range(-0.35, 0.35);
      tpl.vy = r.range(0.9, 1.8);
      tpl.vz = r.range(-0.35, 0.35);
      tpl.kind = kind;
      tpl.life = 0.9 + r.next() * 0.9;
      tpl.drag = 1.3;
      tpl.gy = 0.5; tpl.gx = 0; tpl.gz = 0;
      tpl.color = [0.38, 0.39, 0.41];
      tpl.color1 = [0.12, 0.12, 0.13];
      tpl.frame = frame;
      tpl.alpha = 0.55; tpl.aIn = 0.08; tpl.aOut = 0.85;
      tpl.soft = 0.45; tpl.stretch = 0; tpl.rot = r.range(0, TAU); tpl.rotV = r.range(-1.2, 1.2);
      tpl.fire = 0; tpl.turb = 0.9;
      pool.spawn(tpl);
    }
  }

  // Soft warm camera-side fill for the carry shot only (rescue t 3..7). The
  // evac-tent approach sits in building shade at sunset; this spot lifts the
  // soldier and the carried civilian without touching any other shot.
  _ensureCarryFill() {
    if (this._carryFill) return this._carryFill;
    const G = this.G;
    if (!G.scene) return null;
      const s = new THREE.SpotLight(0xffd2a0, 0, 18, Math.PI / 2.2, 1.0, 1.2);
    s.castShadow = false;
    s.visible = false;
    s.target = new THREE.Object3D();
    G.scene.add(s); G.scene.add(s.target);
    this._carryFill = s;
    return s;
  }

  // Hard corridor for the supermarket aisle: the solved cine pose may never
  // leave the free volume between the shelf fronts (z 35.65 / 37.85), under the
  // 3.4 m ceiling, or closer than 2 m in front of the soldier once the OTS shot
  // is running. The damped state is clamped too so it does not fight the clamp.
  _clampMarketCam(pl) {
    const cp = this._cinePos;
    cp.z = clamp(cp.z, 36.0, 37.5);
    cp.y = clamp(cp.y, 1.35, 1.9);
    if (this.segmentTime >= 2.0 && pl) {
      const minX = pl.pos.x + 2.0;
      if (cp.x < minX) cp.x = minX;
    }
  }

  _doRescueCut() {
    const G = this.G, p = G.player, maya = this._maya;
    if (!p) return;
    // Cut to the evac tent approach: the player is already carrying Maya and
    // walks the last few metres north to the tent and its sign.
    const x = -16, z = -29.5;
    p.pos.set(x, G.physics && typeof G.physics.ground === 'function' ? G.physics.ground(x, z) : 0, z);
    p.vel.set(0, 0, 0);
    p.yaw = Math.PI;
    p.aimYaw = Math.PI;
    p.aimPitch = 0;
    p.crouch = false;
    p.mode = 'ground';
    p.grounded = true;
    p.carrying = maya || null;
    // The lift was completed before the cut.  In particular, do not restart
    // the 1.4 s lift blend here and do not halve the carry walk speed.
    p.carryT = 1.4;
    p.carryAttached = true;
    p.putdown = null;
    if (maya) {
      maya.state = 'carried';
      maya.blendLambda = 14;
      maya.firstPose = false;
      maya.liftFromPos.copy(p.pos);
      maya.liftFromQuat.setFromAxisAngle(_v1.set(0, 1, 0), p.yaw);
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
    this.bot._aimYaw = p.aimYaw;
    this.bot._aimPitch = p.aimPitch;
    this.bot.aimYaw = p.aimYaw;
    this.bot.aimPitch = p.aimPitch;
    this._cut = true;
    this._shotKey = '';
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
  // camera — one solver for every cine shot
  // -------------------------------------------------------------------------
  // Sphere sweep from the subject's chest to a wanted camera position. Uses a
  // native sphere cast when physics exposes one, otherwise a 6-ray capsule
  // approximation with the same radius.
  _sphereClear(ax, ay, az, bx, by, bz, r) {
    const G = this.G, phys = G.physics;
    if (!phys) return true;
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return true;
    const nx = dx / len, ny = dy / len, nz = dz / len;
    if (typeof phys.sphereCast === 'function') {
      try {
        const h = phys.sphereCast(ax, ay, az, nx, ny, nz, len, r, { sight: true });
        return !(h && h.t < len - 0.06);
      } catch (e) { /* fall through to the ray approximation */ }
    }
    if (typeof phys.raycast !== 'function') return true;
    for (let i = 0; i < 6; i++) {
      const ox = _axisOff[i][0], oy = _axisOff[i][1], oz = _axisOff[i][2];
      const dot = ox * nx + oy * ny + oz * nz;
      let px = ox - nx * dot, py = oy - ny * dot, pz = oz - nz * dot;
      const pl = Math.hypot(px, py, pz);
      if (pl < 1e-4) continue;
      px = px / pl * r; py = py / pl * r; pz = pz / pl * r;
      const h = phys.raycast(ax + px, ay + py, az + pz, nx, ny, nz, len, { sight: true });
      if (h && h.t < len - 0.06) return false;
    }
    return true;
  }

  _camCandClear(c, chest) {
    const G = this.G, phys = G.physics;
    const dx = c.x - chest.x, dy = c.y - chest.y, dz = c.z - chest.z;
    const d = Math.hypot(dx, dy, dz);
    /* Cine shots: 1.8 m minimum. Over-shoulder shots (the caller passes a
       chest that is already offset) get 1.5 m. */
    const minD = this._camMinD !== undefined ? this._camMinD : 1.8;
    if (d < minD) return false;
    if (phys && typeof phys.ground === 'function') {
      const gy = phys.ground(c.x, c.z);
      if (c.y < gy + 0.2) return false;
    }
    return this._sphereClear(chest.x, chest.y, chest.z, c.x, c.y, c.z, 0.25);
  }

  /* Eight candidate positions around the wanted one: the wanted position,
     mirrored across the subject, raised, lowered, and the four 45-degree
     diagonals. The first candidate with a free line to chest, head and feet
     of the primary subject and to the second subject (enemy / civilian /
     boss chest) wins. This is what keeps the camera out of the planter at
     t=34.5 and out of the lantern at t=23.5. */
  _camCandFree(c, chest, second) {
    const G = this.G;
    if (this._camConeActive && !this._camViewConeClear(c)) return false;
    if (!this._camCandClear(c, chest)) return false;
    /* Free line to chest, head and feet of the primary subject. */
    if (!this._sphereClear(chest.x, chest.y, chest.z, c.x, c.y, c.z, 0.22)) return false;
    if (!this._sphereClear(chest.x, chest.y + 0.62, chest.z, c.x, c.y, c.z, 0.22)) return false;
    if (!this._sphereClear(chest.x, chest.y - 0.62, chest.z, c.x, c.y, c.z, 0.22)) return false;
    if (second) {
      if (!this._sphereClear(second.x, second.y, second.z, c.x, c.y, c.z, 0.22)) return false;
    }
    /* Hanging props (lanterns, signs, wires) sit between the camera and the
       subject at head height; a second ray from the camera to the subject's
       head catches them. */
    if (G.physics && typeof G.physics.raycast === 'function') {
      const hx = chest.x, hy = chest.y + 0.62, hz = chest.z;
      const dx = hx - c.x, dy = hy - c.y, dz = hz - c.z;
      const len = Math.hypot(dx, dy, dz);
      if (len > 0.1) {
        const hit = G.physics.raycast(c.x, c.y, c.z, dx / len, dy / len, dz / len, len, { sight: true });
        if (hit && hit.t < len - 0.15) return false;
      }
    }
    return true;
  }

  // Reject a camera when any physics collider enters the first 1.2 m of a
  // 15-degree cone about the intended view axis.  The centre ray plus an
  // eight-ray ring catches the planter edges that a single centre ray misses.
  _camViewConeClear(c) {
    const G = this.G, phys = G.physics;
    if (!phys || typeof phys.raycast !== 'function') return true;
    const look = this._camConeLook;
    _v1.subVectors(look, c);
    if (_v1.lengthSq() < 1e-8) return true;
    _v1.normalize();
    _v2.set(0, 1, 0);
    if (Math.abs(_v1.y) > 0.95) _v2.set(1, 0, 0);
    _v3.crossVectors(_v1, _v2);
    if (_v3.lengthSq() < 1e-8) return true;
    _v3.normalize();
    _v2.crossVectors(_v1, _v3).normalize();
    const range = 1.2;
    const tan = Math.tan(15 * DEG);
    if (this._coneRay(c, _v1.x, _v1.y, _v1.z, range)) return false;
    for (let i = 0; i < 8; i++) {
      const a = i * TAU / 8;
      const ca = Math.cos(a) * tan, sa = Math.sin(a) * tan;
      _dir.set(
        _v1.x + _v3.x * ca + _v2.x * sa,
        _v1.y + _v3.y * ca + _v2.y * sa,
        _v1.z + _v3.z * ca + _v2.z * sa
      ).normalize();
      if (this._coneRay(c, _dir.x, _dir.y, _dir.z, range)) return false;
    }
    return true;
  }

  _coneRay(c, dx, dy, dz, max) {
    const phys = this.G.physics;
    if (!phys || typeof phys.raycast !== 'function') return false;
    const h = phys.raycast(c.x, c.y, c.z, dx, dy, dz, max, { sight: false });
    return !!(h && h.t < max);
  }

  _camPickCandidate(wantPos, chest, second, out) {
    const G = this.G;
    if (!out) out = this._camPick;
    const yaw = G.player ? G.player.aimYaw : 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const dx = wantPos.x - chest.x, dz = wantPos.z - chest.z;
    const lat = dx * rx + dz * rz;
    const fwd = dx * fx + dz * fz;
    const C = this._camCand;
    /* 0 wanted, 1 mirrored, 2 raised, 3 lowered, 4-7 diagonals. */
    C[0].set(wantPos.x, wantPos.y, wantPos.z);
    C[1].set(chest.x + fx * fwd - rx * lat, wantPos.y, chest.z + fz * fwd - rz * lat);
    C[2].set(wantPos.x, wantPos.y + 0.6, wantPos.z);
    C[3].set(wantPos.x, wantPos.y - 0.35, wantPos.z);
    const d = Math.hypot(dx, dz) || 1;
    const ux = dx / d, uz = dz / d;
    const px = -uz, pz = ux;
    C[4].set(wantPos.x + px * 0.9, wantPos.y, wantPos.z + pz * 0.9);
    C[5].set(wantPos.x - px * 0.9, wantPos.y, wantPos.z - pz * 0.9);
    C[6].set(wantPos.x + ux * 0.9, wantPos.y, wantPos.z + uz * 0.9);
    C[7].set(wantPos.x - ux * 0.9, wantPos.y, wantPos.z - uz * 0.9);
    for (let i = 0; i < 8; i++) {
      if (this._camCandFree(C[i], chest, second)) { out.copy(C[i]); return true; }
    }
    out.copy(C[0]);
    return false;
  }

  // Keep every named subject inside 62 % of the half-frame. Returns the
  // adjusted look point in this._lookAdj.
  _frameLook(camPos, wantLook, subjects, n, fov) {
    const G = this.G;
    const aspect = (G.camera && G.camera.aspect) ? G.camera.aspect : 1.777;
    const halfH = Math.tan(fov * 0.5 * DEG);
    const halfW = halfH * aspect;
    let fx = wantLook.x - camPos.x, fy = wantLook.y - camPos.y, fz = wantLook.z - camPos.z;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    let rx = -fz, ry = 0, rz = fx;
    const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
    const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
    let need = false, accX = 0, accY = 0, accZ = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      const s = subjects[i];
      const dx = s.x - camPos.x, dy = s.y - camPos.y, dz = s.z - camPos.z;
      const z = dx * fx + dy * fy + dz * fz;
      if (z < 0.8) continue;
      const x = dx * rx + dy * ry + dz * rz;
      const y = dx * ux + dy * uy + dz * uz;
      const limX = 0.62 * halfW * z;
      const limY = 0.62 * halfH * z;
      if (Math.abs(x) > limX || Math.abs(y) > limY) {
        need = true;
        const cx = clamp(x, -limX, limX);
        const cy = clamp(y, -limY, limY);
        accX += fx * z + rx * cx + ux * cy;
        accY += fy * z + ry * cx + uy * cy;
        accZ += fz * z + rz * cx + uz * cy;
        cnt++;
      }
    }
    if (need && cnt > 0) {
      const k = 0.8;
      this._lookAdj.set(
        lerp(wantLook.x, camPos.x + accX / cnt, k),
        lerp(wantLook.y, camPos.y + accY / cnt, k),
        lerp(wantLook.z, camPos.z + accZ / cnt, k)
      );
    } else {
      this._lookAdj.copy(wantLook);
    }
  }

  // The single cine camera solver. Candidates, in priority order:
  //   0 wanted side, 1 mirrored side, 2 raised +0.6 m, 3 shortened.
  // The current choice is held for at least 1.2 s unless it is blocked.
  _solveCine(subjects, n, wantPos, wantLook, fov, blend, dt, snap, viewCone, ots) {
    const G = this.G;
    const chest = subjects[0];
    const second = n > 1 ? subjects[1] : null;
    this._camConeActive = !!viewCone;
    this._camConeLook.copy(wantLook);
    const dx = wantPos.x - chest.x, dy = wantPos.y - chest.y, dz = wantPos.z - chest.z;
    const dist = Math.hypot(dx, dy, dz) || 0.001;
    const yaw = G.player ? G.player.aimYaw : 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const lat = dx * rx + dz * rz;
    const fwd = dx * fx + dz * fz;
    const C = this._camCand;
    /* Over-shoulder shots get a 1.5 m floor and a 0.62 m side offset so the
       soldier sits in the left third; full cine shots get 1.8 m. The caller
       names the shot class explicitly: a full-blend OTS shot (street:ots,
       street:aim, boss:fight) must not be treated as a cine shot. */
    const isOts = !!ots;
    this._camMinD = isOts ? 1.5 : 1.8;
    C[0].set(wantPos.x, wantPos.y, wantPos.z);
    C[1].set(chest.x + fx * fwd - rx * lat, wantPos.y, chest.z + fz * fwd - rz * lat);
    C[2].set(wantPos.x, wantPos.y + 0.6, wantPos.z);
    C[3].set(wantPos.x, wantPos.y - 0.35, wantPos.z);
    if (viewCone) {
      // A high behind-the-subject fallback is safer than shortening a low
      // boss-entrance shot into the planter that caused the original block.
      C[4].set(chest.x - fx * 4.4, chest.y + 2.2, chest.z - fz * 4.4);
    } else {
      const shortD = Math.max(1.3, dist * 0.62);
      const inv = shortD / dist;
      C[4].set(chest.x + dx * inv, chest.y + dy * inv, chest.z + dz * inv);
    }
    const d = Math.hypot(dx, dz) || 1;
    const ux = dx / d, uz = dz / d;
    const px = -uz, pz = ux;
    C[5].set(wantPos.x + px * 0.9, wantPos.y, wantPos.z + pz * 0.9);
    C[6].set(wantPos.x - px * 0.9, wantPos.y, wantPos.z - pz * 0.9);
    C[7].set(wantPos.x + ux * 0.9, wantPos.y, wantPos.z + uz * 0.9);

    if (snap) this._camChoiceT = 99; else this._camChoiceT += dt;
    let choice = this._camChoice;
    if (choice < 0 || choice > 4) choice = 0;
    const curClear = this._camCandFree(C[choice], chest, second);
    if (snap || !curClear || this._camChoiceT > 1.2) {
      let found = -1;
      for (let i = 0; i < 5; i++) {
        if (this._camCandFree(C[i], chest, second)) { found = i; break; }
      }
      if (found < 0) {
        /* Fall back to the 8-candidate sweep around the wanted position. */
        const picked = this._camPickCandidate(wantPos, chest, second, this._camPick);
        if (picked) { C[0].copy(this._camPick); found = 0; }
        else {
          // _camPickCandidate overwrites the candidate array, so restore the
          // safe high fallback rather than accepting its blocked diagonal.
          if (viewCone) C[4].set(chest.x - fx * 4.4, chest.y + 2.2, chest.z - fz * 4.4);
          found = 4;
        }
      }
      if (found !== this._camChoice || snap) { this._camChoice = found; this._camChoiceT = 0; }
    }
    const target = C[this._camChoice];
    if (snap) {
      this._cinePos.copy(target);
    } else {
      const k = 7.5;
      this._cinePos.x = damp(this._cinePos.x, target.x, k, dt);
      this._cinePos.y = damp(this._cinePos.y, target.y, k, dt);
      this._cinePos.z = damp(this._cinePos.z, target.z, k, dt);
    }
    const phys = G.physics;
    if (phys && typeof phys.ground === 'function') {
      const gy = phys.ground(this._cinePos.x, this._cinePos.z);
      if (this._cinePos.y < gy + 0.22) this._cinePos.y = gy + 0.22;
    }
    // Never closer than 1.3 m to the subject.
    let cdx = this._cinePos.x - chest.x, cdy = this._cinePos.y - chest.y, cdz = this._cinePos.z - chest.z;
    let cd = Math.hypot(cdx, cdy, cdz);
    if (cd < 1.3) {
      if (cd < 1e-4) { cdx = 0; cdy = 0.2; cdz = 1.0; }
      const l = Math.hypot(cdx, cdy, cdz) || 1;
      const s = 1.3 / l;
      this._cinePos.set(chest.x + cdx * s, chest.y + cdy * s, chest.z + cdz * s);
    }
    this._frameLook(this._cinePos, wantLook, subjects, n, fov);
    if (snap) {
      this._cineLook.copy(this._lookAdj);
      this._cineFov = fov;
      this._cine.blend = blend;
    } else {
      const kl = 9.0;
      this._cineLook.x = damp(this._cineLook.x, this._lookAdj.x, kl, dt);
      this._cineLook.y = damp(this._cineLook.y, this._lookAdj.y, kl, dt);
      this._cineLook.z = damp(this._cineLook.z, this._lookAdj.z, kl, dt);
      this._cineFov = damp(this._cineFov, fov, 5, dt);
      this._cine.blend = damp(this._cine.blend, blend, 7, dt);
    }
  }

  _updateCamera(dt) {
    const G = this.G, c = G.camCtl;
    if (!c || this.segmentIndex < 0) return;
    const id = SEGMENTS[this.segmentIndex].id, t = this.segmentTime;
    const pl = G.player;
    if (!pl) return;
    const p = pl.pos;
    const pos = this._desiredPos, look = this._desiredLook;
    const S = this._subjects;
    let nS = 0;
    const addSubj = (v) => { if (nS < 4) { S[nS].copy(v); nS++; } };
    let blend = 0, fov = 55, key = id;

    if (id === 'arrival') {
      addSubj(this._chest.set(p.x, p.y + 1.35, p.z));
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
        look.set(p.x + Math.sin(pl.yaw) * 3.5, p.y + 1.25, p.z + Math.cos(pl.yaw) * 3.5);
      }
    } else if (id === 'supermarket') {
      addSubj(this._chest.set(p.x, p.y + 1.30, p.z));
      const z = this._marketZombie;
      if (t < 2.0) {
        // Front shot: camera west of the soldier looking back east at him and
        // the bright entrance behind. Hard corridor z 36.0..37.5, y 1.35..1.9.
        key = 'market:front'; blend = 0.9; fov = 50;
        pos.set(p.x - 3.2, 1.62, 37.2);
        look.set(p.x + 0.6, p.y + 1.30, 36.85);
      } else {
        // Over the right shoulder: soldier on the left third, the zombie that
        // steps out at the far end readable in the centre. Camera stays >= 2 m
        // behind (east of) the soldier and inside the aisle corridor.
        key = 'market:ots'; blend = 1; fov = 52;
        pos.set(p.x + 2.4, 1.62, 36.35);
        look.set(p.x - 6.5, p.y + 1.28, 36.95);
        if (z && !z.dead && z.pos) addSubj(this._mid.set(z.pos.x, z.pos.y + 1.1, z.pos.z));
      }
    } else if (id === 'street_fight') {
      addSubj(this._chest.set(p.x, p.y + 1.35, p.z));
      const yaw = pl.aimYaw;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const rx = Math.cos(yaw), rz = -Math.sin(yaw);
      if (t < 3.5) {
        key = 'street:ots'; blend = 1; fov = 55;
        // Smoothed framing yaw: the camera never inherits the soldier's fast
        // aim turns, so the shot cannot jump when he snaps onto a target.
        const sy = this._stYawFor(dt, yaw);
        const sfx = Math.sin(sy), sfz = Math.cos(sy);
        const srx = Math.cos(sy), srz = -Math.sin(sy);
        // 0.5 m further back and 0.25 m further out: the pack no longer
        // fills 40 % of the frame.
        pos.set(p.x - sfx * 2.8 + srx * 0.80, p.y + 1.62, p.z - sfz * 2.8 + srz * 0.80);
        look.set(p.x + sfx * 8, p.y + 1.30, p.z + sfz * 8);
        this._keepSubjectInFrame(pos, look, S[0]);
      } else if (t < 6.0) {
        key = 'street:aim'; blend = 1; fov = 45;
        const sy = this._stYawFor(dt, yaw);
        const sfx = Math.sin(sy), sfz = Math.cos(sy);
        const srx = Math.cos(sy), srz = -Math.sin(sy);
        pos.set(p.x - sfx * 2.0 + srx * 0.67, p.y + 1.55, p.z - sfz * 2.0 + srz * 0.67);
        look.set(p.x + sfx * 12, p.y + 1.35, p.z + sfz * 12);
        this._keepSubjectInFrame(pos, look, S[0]);
      } else if (t < 8.6) {
        // Side-wide: the side is chosen by free view to the player AND at
        // least two living enemies, and never from inside the bus.
        key = 'street:wide'; blend = 1; fov = 58;
        this._streetWide(pl, pos, look);
      } else {
        // Hard cut to a locked framing: the yaw is captured at the cut from
        // the infected centroid and only ever slewed at 0.5 rad/s, so the
        // soldier stays in frame instead of the camera hanging above the horde.
        key = 'street:ots2'; blend = 1; fov = 55;
        const oy = this._ots2YawFor(dt);
        const ofx = Math.sin(oy), ofz = Math.cos(oy);
        const orx = Math.cos(oy), orz = -Math.sin(oy);
        pos.set(p.x - ofx * 3.3 + orx * 0.95, p.y + 1.62, p.z - ofz * 3.3 + orz * 0.95);
        look.set(p.x + ofx * 4.5, p.y + 1.15, p.z + ofz * 4.5);
        this._keepSubjectInFrame(pos, look, S[0]);
      }
    } else if (id === 'rescue') {
      const m = this._maya;
      if (t < 3.0) {
        // A 2.9 m orbit around the midpoint leaves room for both complete
        // bodies while the kneel, lift and shoulder blend are visible.
        key = 'rescue:kneel'; blend = 1; fov = 50;
        const cx = (p.x + ((m && m.pos) ? m.pos.x : p.x - 1.2)) * 0.5;
        const cz = (p.z + ((m && m.pos) ? m.pos.z : p.z)) * 0.5;
        const a = Math.PI + (t / 3.0 - 0.5) * 1.1;
        const R = 2.9;
        pos.set(cx + Math.cos(a) * R, p.y + 1.30, cz + Math.sin(a) * R);
        look.set(cx, p.y + 1.02, cz);
        addSubj(this._chest.set(p.x, p.y + 1.15, p.z));
        if (m && m.pos) addSubj(this._mayaC.set(m.pos.x, m.pos.y + 1.0, m.pos.z));
      } else if (t < 4.5) {
        // Front-left at sqrt(3.0^2 + 1.6^2) = 3.4 m.  The camera travels
        // backwards with the soldier, facing him and the sunset behind it.
        // Ends at 4.5 s: running longer walks the camera into the blue
        // evacuation tent and its roof fills the top half of the frame.
        key = 'rescue:carry'; blend = 1; fov = 55;
        const yaw = pl.yaw;
        const fx = Math.sin(yaw), fz = Math.cos(yaw);
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        pos.set(p.x + fx * 3.0 - rx * 1.6, p.y + 1.55, p.z + fz * 3.0 - rz * 1.6);
        look.set(p.x - fx * 0.20, p.y + 1.22, p.z - fz * 0.20);
        addSubj(this._chest.set(p.x, p.y + 1.20, p.z));
        if (m && m.pos) addSubj(this._mayaC.set(m.pos.x, m.pos.y + 1.0, m.pos.z));
      } else {
        // The final 1.5 s cut behind the pair looks down the street to the
        // evacuation sign instead of hiding it behind the camera.
        key = 'rescue:carryBehind'; blend = 1; fov = 56;
        const yaw = pl.yaw;
        const fx = Math.sin(yaw), fz = Math.cos(yaw);
        pos.set(p.x - fx * 3.4, p.y + 1.65, p.z - fz * 3.4);
        look.set(p.x + fx * 2.4, p.y + 1.25, p.z + fz * 2.4);
        addSubj(this._chest.set(p.x, p.y + 1.20, p.z));
        if (m && m.pos) addSubj(this._mayaC.set(m.pos.x, m.pos.y + 1.0, m.pos.z));
      }
    } else if (id === 'interaction') {
      addSubj(this._chest.set(p.x, p.y + 1.30, p.z));
      const gen = this._generatorEntity();
      if (gen) addSubj(this._mid.set(gen.x, gen.y + 0.9, gen.z));
      // Hold: 2.8 m side-on at (-9.6, 1.45, -17.0). When the engine catches
      // (~t 1.35) pull back smoothly to (-7.4, 1.95, -15.7) so the floods and
      // the whole bay read. Both ends are >= 1.5 m clear of the crate / fire /
      // barrel cluster that sits south of z -18, and the pull-back stops short
      // of the lamp post and the wall behind it.
      const u = smoothstep(1.35, 2.3, t);
      key = 'gen'; blend = 1; fov = lerp(50, 56, u);
      pos.set(lerp(-9.6, -7.4, u), lerp(1.45, 1.95, u), lerp(-17.0, -15.7, u));
      look.set(lerp(-8.0, -9.0, u), lerp(1.1, 1.2, u), -19.5);
      // After the generator catches he steps back off the panel and looks up
      // at the floods. The camera position is left alone; only the look point
      // rises, and only to y 2.0 so the frame still holds the machine.
      if (G.mission && G.mission.generatorOn) {
        const k = smoothstep(0.0, 0.7, t - this._genOnT);
        if (k > 0) {
          look.set(lerp(look.x, -9.0, k), lerp(look.y, 2.0, k), -19.5);
        }
      }
    } else if (id === 'boss_air' || id === 'traverse' || id === 'hospital' || id === 'siege' || id === 'extraction') {
      // Extra scenes own their framing: the descriptor writes pos/look (and
      // may add subjects) through the reused contract object.
      const x = this._extra();
      const xc = this._xc;
      xc.p = p;
      xc.pl = pl;
      xc.pos = pos;
      xc.look = look;
      xc.addSubj = addSubj;
      xc.key = id;
      xc.fov = 55;
      xc.blend = 1;
      xc.ots = false;
      xc.maxDeg = 0;
      xc.maxMove = 0;
      x.shot(this, t, dt, xc);
      key = xc.key || id;
      fov = xc.fov;
      blend = xc.blend;
    } else if (id === 'boss') {
      const b = G.boss;
      // Never alias the boss's live position vector: look.copy(bp) followed by
      // look.y += ... would mutate b.pos and corrupt the simulation.
      const bp = this._bossPos;
      if (b && b.pos) bp.copy(b.pos);
      else bp.set(0, 0, -58);
      addSubj(this._chest.set(p.x, p.y + 1.35, p.z));
      if (b) addSubj(this._bossC.set(bp.x, bp.y + 2.6, bp.z));
      const yaw = pl.aimYaw;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const act = b ? b.action : null;
      const kind = typeof act === 'string' ? act : (act && (act.kind || act.name)) || '';
      if (t < 3.0) {
        // Low behind the soldier: small soldier, huge boss, both in frame.
        key = 'boss:dive'; blend = 1; fov = 62;
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        pos.set(p.x - fx * 3.4 + rx * 1.1, p.y + 1.1, p.z - fz * 3.4 + rz * 1.1);
        // Damped look point: the boss flies over the camera, and aiming
        // straight at it would swing the shot up to 29 deg in one frame.
        if (!this._bossLookInit) {
          this._bossLook.set(bp.x, Math.max(bp.y + 2.6, 4), bp.z);
          this._bossLookInit = true;
        } else if (dt > 0) {
          const k = 1 - Math.exp(-dt / 0.35);
          this._bossLook.x += (bp.x - this._bossLook.x) * k;
          this._bossLook.y += (Math.max(bp.y + 2.6, 4) - this._bossLook.y) * k;
          this._bossLook.z += (bp.z - this._bossLook.z) * k;
        }
        look.copy(this._bossLook);
        // Never let the look point come closer than 6 m horizontally to the
        // camera: push it out along the camera -> landing point direction.
        let ldx = look.x - pos.x, ldz = look.z - pos.z;
        const lh = Math.hypot(ldx, ldz);
        if (lh < 6) {
          let gx = this._landPt.x - pos.x, gz = this._landPt.z - pos.z;
          const gl = Math.hypot(gx, gz);
          if (gl < 1e-4) { gx = 0; gz = -1; } else { gx /= gl; gz /= gl; }
          if (lh < 1e-4) { ldx = gx; ldz = gz; } else { ldx /= lh; ldz /= lh; }
          look.x = pos.x + ldx * 6;
          look.z = pos.z + ldz * 6;
        }
      } else if (t < 10.5) {
        if (b && b.actionPhase === 'windup' && /wing|sweep|slam/i.test(kind)) {
          key = 'boss:sweep'; blend = 1; fov = 58;
          this._mid.set((p.x + bp.x) * 0.5, (p.y + bp.y) * 0.5 + 1.5, (p.z + bp.z) * 0.5);
          const dx = bp.x - p.x, dz = bp.z - p.z;
          const dl = Math.hypot(dx, dz) || 1;
          pos.set(this._mid.x - dz / dl * 9, this._mid.y + 1.5, this._mid.z + dx / dl * 9);
          look.copy(this._mid);
      } else {
        // Low three-quarter: the camera sits behind the soldier and to his
        // right, so he occupies the left third and never hides the boss's
        // legs. The side offset grows 1.7 -> 2.5 m and the distance shrinks
        // 4.6 -> 3.9 m over 3..10 s (slow push-in). The framing yaw is the
        // smoothed soldier->boss direction, never the raw aimYaw, so the shot
        // holds while the boss circles.
        key = 'boss:fight'; blend = 1; fov = 50;
        const by = this._bossYawFor(dt);
        const bfx = Math.sin(by), bfz = Math.cos(by);
        const brx = Math.cos(by), brz = -Math.sin(by);
        const u = smoothstep(3.0, 10.0, t);
        const side = lerp(1.7, 2.5, u);
        const back = lerp(4.6, 3.9, u);
        pos.set(p.x - bfx * back + brx * side, p.y + 1.25, p.z - bfz * back + brz * side);
        // Look at the boss chest, shifted 0.9 m to the camera's left: the boss
        // lands about 10 % of the frame width right of centre at fov 50.
        look.set(bp.x - brx * 0.9, bp.y + 2.9, bp.z - brz * 0.9);
        this._keepSubjectInFrame(pos, look, S[0], 21);
      }
      } else {
        // Slow orbit while it screams. The start angle continues on the same
        // side as the fight shot (behind the soldier, to his right) so the cut
        // at 10.5 s does not swing around the pair.
        key = 'boss:end'; blend = 1; fov = 55;
        const cx = (p.x + bp.x) * 0.5, cz = (p.z + bp.z) * 0.5;
        const R = 8.0;
        const by = this._bossYawFor(dt);
        const brx = Math.cos(by), brz = -Math.sin(by);
        let a0 = Math.atan2(p.x - cx + brx * 2.1, p.z - cz + brz * 2.1);
        if (!isFinite(a0)) a0 = 0;
        const a = a0 + (t - 10.5) * 0.22;
        pos.set(cx + Math.sin(a) * R, p.y + 1.7, cz + Math.cos(a) * R);
        look.set(cx, bp.y + 1.6, cz);
      }
    }

    // The wide shot is re-solved after the world has moved so the enemy count
    // and the bus exclusion use this frame's positions.
    if (id === 'street_fight' && t >= 6.0 && t < 8.6) this._streetWide(pl, pos, look);
    const snap = this._cut || key !== this._shotKey;
    this._shotKey = key;
    const xc = this._xc;
    const otsShot = xc.ots === true || key === 'street:ots' || key === 'street:aim' || key === 'boss:fight';
    this._solveCine(S, nS, pos, look, fov, blend, dt, snap, id === 'boss' && t < 3.0, otsShot);
    if (id === 'supermarket') this._clampMarketCam(pl);
    this._cut = false;
    // Stabiliser: the demo owns the camera, so the final output transform is
    // rate limited. A cut (snap) takes the new transform unchanged.
    if (c && c.stab) {
      if (id === 'boss' && t < 3.0) { c.stab.maxDeg = 72; c.stab.maxMove = 6; }
      else { c.stab.maxDeg = 48; c.stab.maxMove = 4.8; }
      // An extra scene may tighten (or loosen) the rate limit for its shot.
      if (xc.maxDeg > 0) c.stab.maxDeg = xc.maxDeg;
      if (xc.maxMove > 0) c.stab.maxMove = xc.maxMove;
      if (snap) c.stabCut = true;
    }

    // Light handheld noise, deterministic value noise, plus explosion shake.
    const n1 = valueNoise(G.time * 0.9 + 3.1) * 0.012;
    const n2 = valueNoise(G.time * 1.1 + 17.7) * 0.012;
    this._cine.pos.copy(this._cinePos);
    this._cine.look.copy(this._cineLook);
    this._cine.pos.x += n1;
    this._cine.pos.y += n2;
    this._cine.look.x += n2 * 0.6;
    this._cine.look.y += n1 * 0.6;
    this._cine.fov = this._cineFov;
    if (this._cineShake > 0) {
      this._cineShake = Math.max(0, this._cineShake - dt * 2.2);
      const s = this._cineShake * this._cineShake * 0.14;
      this._cine.pos.x += valueNoise(G.time * 43.0) * s;
      this._cine.pos.y += valueNoise(G.time * 51.0 + 7.0) * s;
    }
    // CARRY FILL: the evac-tent approach at sunset puts the pair in building
    // shade. A soft warm camera-side spot (no shadow) lifts the soldier and the
    // carried civilian for this shot only (rescue t 3..7).
    if (id === 'rescue' && t >= 3.0 && t < 7.0) {
      const cf = this._ensureCarryFill();
      if (cf) {
        cf.visible = true;
        cf.position.copy(this._cine.pos);
        cf.position.y += 0.9;
        const mp = this._maya && this._maya.pos ? this._maya.pos : p;
        cf.target.position.set((p.x + mp.x) * 0.5, p.y + 1.0, (p.z + mp.z) * 0.5);
        // 30 % of the old 55: the sunset key already carries the pair.
        cf.intensity = 16.5;
      }
    } else if (this._carryFill) {
      this._carryFill.visible = false;
    }
    if (this._cine.blend > 0.001) {
      c.setCine(this._cine);
      c.setMode('cine');
    } else {
      c.setCine(null);
      c.setMode('follow');
    }

    if (G.gfx && G.gfx.cinema) {
      const cine = G.gfx.cinema;
      cine.motionBlur = (id === 'street_fight' || id === 'boss') ? 1 : 0;
      cine.dof = (this._cine.blend > 0.5 && (id === 'supermarket' || id === 'rescue' || id === 'interaction')) ? 0.6 : 0;

      // Focus is the subject of the shot, not the soldier's feet.  Shot cuts
      // snap; ordinary motion has a 0.4 s time constant so rack focus does
      // not pump while a zombie or a carried civilian moves.
      const fp = this._focusPoint;
      let focusSet = false;
      if (id === 'supermarket' && this._marketZombie && !this._marketZombie.dead) {
        fp.copy(this._marketZombie.pos); fp.y += 1.0; focusSet = true;
      } else if (id === 'rescue' && this._maya && this._maya.pos) {
        fp.copy(this._maya.pos); fp.y += 1.0; focusSet = true;
      } else if (id === 'interaction') {
        const gen = this._generatorEntity();
        if (gen) { fp.set(gen.x, gen.y + 0.9, gen.z); focusSet = true; }
      } else if (id === 'boss' && G.boss && G.boss.pos) {
        fp.copy(G.boss.pos); fp.y += 2.4; focusSet = true;
      } else if (id === 'street_fight' && G.zombies && G.zombies.list) {
        let bd = Infinity, bz = null;
        const zl = G.zombies.list;
        for (let i = 0; i < zl.length; i++) {
          const z = zl[i];
          if (!z || z.dead) continue;
          const dx = z.pos.x - p.x, dz = z.pos.z - p.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bd) { bd = d2; bz = z; }
        }
        if (bz) { fp.copy(bz.pos); fp.y += 1.0; focusSet = true; }
      }
      if (!focusSet) fp.set(p.x, p.y + 1.25, p.z);
      const fd = G.camera ? G.camera.position.distanceTo(fp) : 4;
      if (snap || this._focusDist < 0 || !isFinite(this._focusDist)) this._focusDist = fd;
      else if (dt > 0) this._focusDist += (fd - this._focusDist) * (1 - Math.exp(-dt / 0.4));
      cine.focus = this._focusDist;
    }
    /* The demo owns the camera: make sure the soldier body is never hidden by
       the follow-camera near test while a shot is running. */
    if (G.player && G.player.anim) G.player.anim.keepVisible = true;
  }

  // -------------------------------------------------------------------------
  // HUD opacity, title / end card / fade
  // -------------------------------------------------------------------------
  _updateOverlay() {
    const G = this.G, id = SEGMENTS[this.segmentIndex].id, t = this.segmentTime;
    const x = this._extra();
    let hudAlpha = 1;
    if (x) hudAlpha = x.hud(t, this);
    else if (id === 'arrival') hudAlpha = 0.9;
    else if (id === 'interaction') hudAlpha = t < 2.7 ? 1 : 0;
    else if (id === 'boss') hudAlpha = t < 1.3 ? 0 : (t < 9.5 ? 1 : 0);
    if (G.hud) {
      G.hud.opacity = hudAlpha;
      G.hud.visible = hudAlpha > 0.01;
    }
    let title = 0, end = 0, fade = 0, lb = 0;
    if (x) {
      const o = x.overlay(t, this);
      if (o) {
        title = o.title || 0;
        end = o.end || 0;
        fade = o.fade || 0;
        lb = o.lb || 0;
      }
    } else if (id === 'arrival') {
      title = smoothstep(1.0, 1.45, t) * (1 - smoothstep(3.45, 3.8, t));
      // 6 % bars, eased in and out over 0.8 s.
      lb = smoothstep(0, 0.8, t) * (1 - smoothstep(5.2, 6.0, t));
    } else if (id === 'boss') {
      end = smoothstep(11.1, 11.7, t);
      fade = smoothstep(12.0, 12.5, t);
      lb = smoothstep(0, 0.8, t) * (1 - smoothstep(3.2, 4.0, t));
    }
    this._overlay.title = title;
    this._overlay.end = end;
    this._overlay.fade = fade;
    this._overlay.letterbox = lb;
    // pipeline.js multiplies uLetterbox by 0.15; 0.4 -> 6 % per bar.
    if (G.gfx && G.gfx.cinema) G.gfx.cinema.letterbox = lb * 0.4;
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
      const bh = h * 0.06 * lb;
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, bh);
      ctx.fillRect(0, h - bh, w, bh);
    }
    const title = this._overlay.title;
    if (title > 0.001) {
      // Soft horizontal dark band behind the title so it stays readable in
      // front of a bright building facade.
      const y0 = h * 0.42 - 95 * s;
      const y1 = h * 0.42 + 105 * s;
      const band = ctx.createLinearGradient(0, y0, 0, y1);
      band.addColorStop(0, 'rgba(8,9,10,0)');
      band.addColorStop(0.3, 'rgba(8,9,10,0.34)');
      band.addColorStop(0.7, 'rgba(8,9,10,0.34)');
      band.addColorStop(1, 'rgba(8,9,10,0)');
      ctx.globalAlpha = title;
      ctx.fillStyle = band;
      ctx.fillRect(0, y0, w, y1 - y0);
      ctx.globalAlpha = title;
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 18 * s;
      ctx.fillStyle = '#e8e4dc';
      ctx.font = '700 ' + Math.min(72 * s, w * 0.075) + 'px "Barlow Condensed","Arial Narrow",sans-serif';
      ctx.fillText('LAST EXTRACTION', w / 2, h * 0.42);
      ctx.globalAlpha = title * 0.7;
      ctx.fillStyle = '#e8a33d';
      ctx.font = '600 ' + Math.max(11, 14 * s) + 'px "Barlow Condensed","Arial Narrow",sans-serif';
      ctx.fillText('H A R L A N   A V E N U E', w / 2, h * 0.42 + 46 * s);
      ctx.shadowBlur = 0;
    }
    const end = this._overlay.end;
    if (end > 0.001) {
      ctx.globalAlpha = end;
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 18 * s;
      ctx.fillStyle = '#e8e4dc';
      ctx.font = '700 ' + Math.min(58 * s, w * 0.06) + 'px "Barlow Condensed","Arial Narrow",sans-serif';
      ctx.fillText('LAST EXTRACTION', w / 2, h * 0.44);
      ctx.globalAlpha = end * 0.8;
      ctx.fillStyle = '#e8a33d';
      ctx.font = '600 ' + Math.max(11, 15 * s) + 'px "Barlow Condensed","Arial Narrow",sans-serif';
      ctx.fillText('PLAYABLE IN YOUR BROWSER', w / 2, h * 0.44 + 40 * s);
      ctx.shadowBlur = 0;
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
