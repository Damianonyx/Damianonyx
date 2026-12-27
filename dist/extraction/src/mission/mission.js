import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, TAU } from '../core/math.js';

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();

// Boss arena supply cache: four fixed points, medkit + rifle ammo each,
// respawning 20 s after being taken.
const ARENA_SUPPLY = [
  { x: -30, z: -58 }, { x: 30, z: -58 }, { x: 0, z: -80 }, { x: 0, z: -36 },
];
const ARENA_SUPPLY_RESPAWN = 16;
const ARENA_SUPPLY_FIRST = 1.5;

const STAGES = [
  { id: 'insertion', text: 'Find survivors in the Freshway supermarket', x: -8.5, z: 36, r: 6 },
  { id: 'market', text: 'Find Maya in the storeroom', x: -35.5, z: 44.5, r: 3.5 },
  { id: 'carry1', text: 'Carry Maya to the evacuation tent', x: -16, z: -40, r: 5 },
  { id: 'hospital', text: 'Rescue the two survivors in St. Mercy', x: 8.5, z: -10, r: 6 },
  { id: 'power', text: 'Start the checkpoint generator', x: -9, z: -19.5, r: 3 },
  { id: 'boss', text: 'Kill the Harbinger', x: 0, z: -60, r: 30 },
  { id: 'extract', text: 'Get aboard the helicopter', x: 0, z: -60, r: 7 },
  { id: 'won', text: 'Extraction complete', x: 0, z: -60, r: 0 },
];

// Time-of-day target per mission stage: day -> sunset -> dusk -> night.
const STAGE_TOD = [0.0, 0.15, 0.30, 0.45, 0.70, 1.0, 1.0, 1.0];

export class Mission {
  constructor(G) {
    this.G = G;
    this.stage = 0;
    this.stageId = 'insertion';
    this.objective = { text: STAGES[0].text, x: STAGES[0].x, y: 0, z: STAGES[0].z };
    this.progress = 0;
    this.progressMax = 0;
    this.stageTime = 0;
    this.totalTime = 0;
    this.checkpoints = {};
    this.lastCheckpoint = null;
    this.stats = { kills: 0, saved: 0, dead: 0, shots: 0, time: 0, damage: 0 };
    this.radioQueue = [];
    this.radioT = 0;
    this.subtitle = null;
    this.holdT = 0;
    this.generatorOn = false;
    this.holdRemaining = 75;
    this.powerWaveT = 0;
    this.powerWaveN = 0;
    this.powerBrute = false;
    this.bossSpawned = false;
    this.bossDead = false;
    this.heliState = 'idle';
    this.winT = 0;
    this.tod = 0;
    this.todTarget = 0;
    this.interactables = [];
    this.freeRoute = false;
    this.ambushDone = false;
    this.hospitalSpawnsDone = false;
    this.heli = G.heli || null;
    this._musicState = null;
    // reach / noLos: the generator and the helicopter are large colliders, so
    // the eye->target ray is always blocked by the object itself and the plain
    // 2.6 m cap is too tight to reach the door from the fuselage.
    this._genInteract = { x: -9, y: 1.0, z: -19.5, r: 2.5, reach: 2.8, noLos: true, label: 'Hold to start generator', hold: 3.0, fn: () => this.startGenerator(), enabled: true };
    this._heliInteract = { x: 0, y: 1.0, z: -60, r: 4.0, reach: 3.6, noLos: true, label: 'Board helicopter', hold: 1.5, fn: () => this.boardHeli(), enabled: true };
    this._off = [];
    this._off.push(G.events.on('playerHurt', (d) => this._onPlayerHurt(d)));
    // Set by boardHeli(): the extraction is scripted, so nothing may kill the
    // player once he is aboard. Cleared again on restart / checkpoint restore.
    this._winShield = false;
    this._off.push(G.events.on('playerDeath', () => this._onPlayerDeath()));
    this._off.push(G.events.on('zombieDeath', () => { this.stats.kills++; }));
    this._off.push(G.events.on('civSaved', (d) => this._onCivSaved(d)));
    this._off.push(G.events.on('civDeath', (d) => this._onCivDeath(d)));
    this._off.push(G.events.on('bossDeath', () => this._onBossDeath()));
    this._off.push(G.events.on('win', () => this._onWin()));
    // Accuracy is derived from the weapons system, which counts a hit at most
    // once per trigger pull (G.weapons.stats). This listener only mirrors the
    // shot count for the run summary; it never increments a hit counter.
    this._off.push(G.events.on('shot', () => { this.stats.shots++; }));
    this._populatedStage = -1;
    this.pendingRespawn = false;
    this.deathT = 0;
    // Boss arena supply caches. Four fixed points; each holds one medkit and
    // one rifle ammo box and comes back ARENA_SUPPLY_RESPAWN seconds after
    // the player takes it. Only active in the boss stage (5) and the
    // extraction stage (6); cleared everywhere else.
    this.arenaSupplyT = 0;
    this._supply = [];
    for (let i = 0; i < ARENA_SUPPLY.length; i++) {
      this._supply.push({ x: ARENA_SUPPLY[i].x, z: ARENA_SUPPLY[i].z, t: 0, active: false });
    }
    this._off.push(G.events.on('bossStart', () => this._resetArenaSupply()));
    this._off.push(G.events.on('bossDeath', () => this._clearArenaSupply()));
    this._resetArenaSupply();
    this.setStage(0, true);
  }

  // -------------------------------------------------------------------------
  setStage(id, silent) {
    const G = this.G;
    this.stage = id;
    this.stageId = STAGES[id].id;
    this.todTarget = STAGE_TOD[id] !== undefined ? STAGE_TOD[id] : 0;
    this.stageTime = 0;
    this.holdT = 0;
    this.generatorOn = false;
    this.holdRemaining = 75;
    this.powerWaveT = 0;
    this.powerBrute = false;
    this.bossSpawned = false;
    this.bossDead = false;
    this.winT = 0;
    // Leaving the win stage (restart, checkpoint restore, stage jump) drops the
    // extraction shield.  The demo may own its own invulnerability flag, so only
    // clear the field when this mission is the one that set it.
    if (id < 7 && this._winShield) {
      this._winShield = false;
      if (G.player) G.player.invulnerable = false;
    }
    if (id === 4 || id === 5 || id === 6) this._resetArenaSupply();
    else this._clearArenaSupply();
    const st = STAGES[id];
    this.objective = { text: st.text, x: st.x, y: G.level.groundY(st.x, st.z), z: st.z };
    this.progress = 0;
    this.progressMax = 0;
    if (id === 3) this.progressMax = 2;
    if (id === 4) this.progressMax = 75;
    if (id === 6) this.progressMax = 1;

    if (id === 0) {
      if (!silent) this.radio('Raven Six', 'Vanguard, you are clear to insert. Harlan Avenue is hot. Find the Freshway supermarket.', 5);
    } else if (id === 1) {
      if (!silent) this.radio('Vanguard', 'Freshway is secure. I have a survivor in the storeroom.', 4);
    } else if (id === 2) {
      if (!silent) this.radio('Raven Six', 'Copy. Get her to the evac tent on Meridian Square. We will lift from the pad.', 5);
      this.spawnAmbush();
    } else if (id === 3) {
      if (!silent) this.radio('Raven Six', 'St. Mercy has two more. Watch the corridor, Vanguard. Something big is in there.', 5);
      this.spawnHospital();
    } else if (id === 4) {
      if (!silent) this.radio('Raven Six', 'The beacon needs power. Start the generator at the checkpoint and hold for seventy-five seconds.', 5);
    } else if (id === 5) {
      if (!silent) this.radio('Raven Six', 'The Harbinger is here. Vanguard, you have to bring it down.', 5);
      this.spawnBoss();
    } else if (id === 6) {
      if (!silent) this.radio('Raven Six', 'Helicopter inbound. Helipad is hot. Get aboard.', 5);
      if (this.heli && typeof this.heli.arrive === 'function') this.heli.arrive();
    } else if (id === 7) {
      if (!silent) this.radio('Raven Six', 'Vanguard, aboard. Lifting. You did good.', 5);
      if (this.heli && typeof this.heli.board === 'function') this.heli.board();
    }
    this.updateMusic();
    this.updateStorm();
    this.populateStage(id);
    this.checkpoint();
  }

  // -------------------------------------------------------------------------
  // ambient population: the street, the store and the hospital are never empty
  // -------------------------------------------------------------------------
  populateStage(id) {
    const G = this.G, Z = G.zombies, p = G.player;
    if (!Z || !p || !G.level || !G.level.spawns) return;
    if (this._populatedStage === id) return;
    this._populatedStage = id;
    if (id === 0) {
      // 9 walkers + 2 runners idle/wandering on the avenue between z 60 and
      // z 20.  First contact lands about 6 s in; the director keeps 6-8 more
      // closing in while the player crosses to the supermarket.
      this._placeStreet(9, ['walker'], 60, 20, 7);
      this._placeStreet(2, ['runner'], 55, 25, 7);
      this._placeInRect(5, ['walker'], -38, -10.5, 26, 48, 8);
    } else if (id === 3) {
      // St. Mercy: a stalker in the corridor, two spitters in the ward and
      // eight walkers/runners between them.
      this._placeInRect(8, ['walker', 'runner'], 10.5, 46, -24, 4, 6);
      this._placeInRect(1, ['stalker'], 20, 46, -24, -8, 6);
      this._placeInRect(2, ['spitter'], 20, 46, -22, 2, 6);
    } else if (id === 4) {
      // Checkpoint: walkers plus the heavy pair that makes holding it a fight.
      this._placeInRect(4, ['walker'], -40, 40, -30, -10, 10);
      this._placeInRect(1, ['brute'], -40, 40, -30, -10, 14);
      this._placeInRect(1, ['spitter'], -40, 40, -30, -10, 14);
    } else if (id === 5) {
      // Boss arena: only three small infected at a time.
      this._placeInRect(3, ['walker', 'runner'], -40, 40, -86, -30, 12);
    }
  }

  _placeAvenue(count, types, z0, z1, minD) {
    const G = this.G, p = G.player;
    let n = 0;
    for (let i = 0; i < count && n < count; i++) {
      const z = z0 + (z1 - z0) * (i + 0.5) / count;
      for (let attempt = 0; attempt < 8; attempt++) {
        const x = (attempt % 2 ? 1 : -1) * G.rng.range(1.5, 7.0);
        const zz = z + G.rng.range(-1.5, 1.5);
        if (Math.hypot(x - p.pos.x, zz - p.pos.z) < minD) continue;
        if (this._spawnAt(x, zz, types[n % types.length])) { n++; break; }
      }
    }
  }

  _placeInRect(count, types, x0, x1, z0, z1, minD) {
    const G = this.G, p = G.player;
    let n = 0, guard = 0;
    while (n < count && guard++ < count * 80) {
      const x = x0 + (x1 - x0) * G.rng.next();
      const z = z0 + (z1 - z0) * G.rng.next();
      if (Math.hypot(x - p.pos.x, z - p.pos.z) < minD) continue;
      if (this._spawnAt(x, z, types[G.rng.int(0, types.length - 1)])) n++;
    }
  }

  _placeStreet(count, types, z0, z1, minD) {
    const G = this.G, p = G.player;
    let n = 0, guard = 0;
    while (n < count && guard++ < count * 60) {
      const x = G.rng.range(-6.0, 6.0);
      const z = z0 + (z1 - z0) * G.rng.next();
      if (p && Math.hypot(x - p.pos.x, z - p.pos.z) < minD) continue;
      if (this._spawnAt(x, z, types[G.rng.int(0, types.length - 1)], { idle: true })) n++;
    }
  }

  _spawnAt(x, z, type, opts) {
    opts = opts || {};
    const G = this.G, Z = G.zombies, nav = G.nav;
    let px = x, pz = z;
    if (nav && typeof nav.nearest === 'function') {
      const nn = nav.nearest(px, pz);
      px = nn.x; pz = nn.z;
    }
    if (nav && typeof nav.walkable === 'function' && !nav.walkable(px, pz)) return false;
    const feed = opts.idle ? false : G.rng.chance(0.4);
    const state = opts.idle ? (G.rng.chance(0.5) ? 'idle' : 'wander') : (feed ? 'dormant' : 'idle');
    const zz = Z.spawn(type, px, pz, {
      yaw: G.rng.range(0, TAU),
      state: state,
      alert: false,
      pose: feed ? 'feed' : 'stand',
    });
    if (!zz) return false;
    zz.alert = 0;
    zz.memory = 0;
    zz.placed = true;
    if (opts.idle) zz.wanderT = G.rng.range(1, 4);
    return true;
  }

  radio(speaker, text, time) {
    this.radioQueue.push({ speaker: speaker, text: text, time: time || 4 });
    if (this.radioQueue.length === 1) this._playRadio();
  }

  _playRadio() {
    const G = this.G;
    const r = this.radioQueue[0];
    if (!r) return;
    this.subtitle = { speaker: r.speaker, text: r.text, time: r.time };
    this.radioT = r.time;
    G.audio.play('radio', { vol: 0.7 });
    G.events.emit('message', { text: r.speaker + ': ' + r.text, sub: '', time: r.time });
  }

  // -------------------------------------------------------------------------
  update(dt) {
    const G = this.G, p = G.player;
    this.totalTime += dt;
    this.stageTime += dt;
    this.stats.time = this.totalTime;

    if (this.pendingRespawn) {
      this.deathT -= dt;
      if (this.deathT <= 0) {
        this.pendingRespawn = false;
        this.restart();
        return;
      }
    }

    if (this.radioT > 0) {
      this.radioT -= dt;
      if (this.radioT <= 0) {
        this.radioQueue.shift();
        if (this.radioQueue.length) this._playRadio();
        else this.subtitle = null;
      }
    }

    if (p) {
      // auto-deliver a carried survivor at the evac tent
      if (p.carrying) {
        const d = Math.hypot(p.pos.x - (-16), p.pos.z - (-40));
        if (d < 5) G.civilians.save(p.carrying);
      }
      this.updateStage(dt, p);
    }
    this.updateInteractables();
    const demoActive = !!(G._demoActive || (G.demo && G.demo.active));
    if (demoActive) {
      // The demo owns the time of day while it plays. Mirror its value so any
      // other consumer (HUD, audio, storm) reads the same clock, and never
      // damp or re-light the scene from here.
      if (G.demo && typeof G.demo.tod === 'number' && isFinite(G.demo.tod)) this.tod = G.demo.tod;
      this.todTarget = this.tod;
    } else {
      this.tod = damp(this.tod, this.todTarget, 0.12, dt);
      if (G.gfx && typeof G.gfx.setTimeOfDay === 'function') G.gfx.setTimeOfDay(this.tod);
      this.updateStorm();
    }
    this.updateMusic();
  }

  updateStage(dt, p) {
    const G = this.G;
    if (this.freeRoute) {
      const c = G.civilians.nearest(p.pos.x, p.pos.z, 200);
      if (c) { this.objective.x = c.pos.x; this.objective.z = c.pos.z; this.objective.y = G.level.groundY(c.pos.x, c.pos.z); this.objective.text = 'Rescue ' + c.name; }
      else this.objective.text = 'All survivors rescued';
    }
    switch (this.stage) {
      case 0: {
        const d = Math.hypot(p.pos.x - (-14), p.pos.z - 37.5);
        if (d < 6 || G.level.zone(p.pos.x, p.pos.z) === 'market') this.setStage(1);
        break;
      }
      case 1: {
        const maya = this.findCiv('Maya Torres');
        if (maya && maya.state === 'carried') this.setStage(2);
        break;
      }
      case 2: {
        const maya = this.findCiv('Maya Torres');
        if (maya && maya.state === 'saved') this.setStage(3);
        break;
      }
      case 3: {
        let saved = 0;
        for (let i = 0; i < G.civilians.list.length; i++) if (G.civilians.list[i].state === 'saved') saved++;
        this.progress = Math.max(0, saved - 1);
        if (this.progress >= 2) this.setStage(4);
        break;
      }
      case 4: {
        if (this.generatorOn) {
          this.holdRemaining -= dt;
          this.progress = 75 - this.holdRemaining;
          this.updatePowerWaves(dt);
          this._arenaSupplies(dt);
          if (this.holdRemaining <= 0) this.setStage(5);
        }
        break;
      }
      case 5: {
        this._arenaSupplies(dt);
        if (this.bossDead) this.setStage(6);
        break;
      }
      case 6: {
        this._arenaSupplies(dt);
        if (this.heli && this.heli.state === 'ground') {
          const d = Math.hypot(p.pos.x - 0, p.pos.z - (-60));
          if (d < 7) this._heliInteract.enabled = true;
        }
        break;
      }
      case 7: {
        // Six seconds: the whole climb-out is on screen before the card.
        this.winT += dt;
        if (this.winT > 6.0 && G.state !== 'won') {
          G.state = 'won';
          G.events.emit('win', {});
        }
        break;
      }
    }
  }

  updateInteractables() {
    const G = this.G, p = G.player;
    this.interactables.length = 0;
    if (!p) return;
    if (this.stage === 4 && !this.generatorOn) this.interactables.push(this._genInteract);
    if (this.stage === 6 && this.heli && this.heli.state === 'ground') {
      if (typeof this.heli.doorPos === 'function') this.heli.doorPos(_v1);
      else _v1.set(0, 1, -60);
      this._heliInteract.x = _v1.x; this._heliInteract.y = _v1.y; this._heliInteract.z = _v1.z;
      this.interactables.push(this._heliInteract);
    }
    this._syncProps();
  }

  _syncProps() {
    const props = this.G.props;
    if (!props || !Array.isArray(props.interactables)) return;
    const arr = props.interactables;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i] && arr[i]._mission) arr.splice(i, 1);
    }
    for (let i = 0; i < this.interactables.length; i++) { this.interactables[i]._mission = true; arr.push(this.interactables[i]); }
  }

  // -------------------------------------------------------------------------
  // stage set pieces
  // -------------------------------------------------------------------------
  spawnAmbush() {
    const G = this.G;
    G.director.spawnWave('ambush', [
      { type: 'walker_m', n: 4 }, { type: 'walker_f', n: 3 }, { type: 'runner', n: 2 },
    ], ['alley', 'street_mid'], 5);
  }

  spawnHospital() {
    const G = this.G;
    G.zombies.spawn('brute', 33, -10, { yaw: Math.PI, state: 'idle', alert: false });
    G.zombies.spawn('spitter', 42, -2, { yaw: Math.PI, state: 'idle', alert: false });
    G.director.spawnWave('hospital', [{ type: 'walker', n: 5 }], ['hospital'], 4);
  }

  spawnBoss() {
    const G = this.G;
    this.bossSpawned = true;
    if (G.boss && typeof G.boss.start === 'function') G.boss.start();
    G.events.emit('bossStart', {});
  }

  startGenerator() {
    if (this.generatorOn) return;
    this.generatorOn = true;
    this.holdRemaining = 75;
    const P = this.G.props;
    if (P && typeof P.startGenerator === 'function') {
      // Props owns the machine: it plays the loop, shakes the body, raises the
      // beacon and fires the 'generator' / 'noise' events.
      P.startGenerator();
    } else {
      this.G.audio.play('generator', { x: -9, y: 1, z: -19.5, vol: 0.8, loop: true });
    }
    this.G.events.emit('message', { text: 'Generator online', sub: 'Hold the checkpoint for 75 seconds.', time: 4 });
    this.G.events.emit('stage', { id: 'power' });
  }

  // The mission is the only owner of the generator interaction, so it is also
  // the only owner of the shutdown: restart / checkpoint restore before stage 4
  // must put the physical machine back to its off state.
  _stopPropsGenerator() {
    const P = this.G.props;
    if (P && typeof P.stopGenerator === 'function') P.stopGenerator();
  }

  updatePowerWaves(dt) {
    const G = this.G;
    this.powerWaveT -= dt;
    if (this.powerWaveT > 0) return;
    this.powerWaveT = 12;
    // The director already fields its own stage-4 plan; these defence waves are
    // a top-up, never an addition.  The whole stage is capped at 8 living
    // infected, otherwise the ammo economy is impossible to sustain.
    const D = G.director;
    const alive = (D && typeof D._countAlive === 'function') ? D._countAlive() : 0;
    const room = Math.max(0, 8 - alive);
    if (room < 2) return;
    const full = [{ type: 'walker', n: 3 }, { type: 'walker', n: 2 }, { type: 'runner', n: 2 }, { type: 'stalker', n: 1 }];
    let left = Math.min(8, room), comp = [];
    for (let i = 0; i < full.length && left > 0; i++) {
      const take = Math.min(full[i].n, left);
      if (take > 0) { comp.push({ type: full[i].type, n: take }); left -= take; }
    }
    if (comp.length) G.director.spawnWave('power' + this.powerWaveN++, comp, ['checkpoint', 'plaza_s', 'plaza_e', 'plaza_w'], 6);
    if (this.holdRemaining < 40 && !this.powerBrute && room >= 4) {
      this.powerBrute = true;
      G.director.spawnWave('power_brute', [{ type: 'brute', n: 1 }], ['plaza_n'], 1);
    }
  }

  // The caches are live in the boss arena and on the pad, and also at the
  // checkpoint once the generator is running (the defence needs the ammo).
  _supplyActive() {
    return this.stage === 5 || this.stage === 6 || (this.stage === 4 && this.generatorOn);
  }

  _resetArenaSupply() {
    this.arenaSupplyT = ARENA_SUPPLY_FIRST;
    for (let i = 0; i < this._supply.length; i++) {
      this._supply[i].t = 0;
      this._supply[i].active = false;
    }
  }

  _clearArenaSupply() {
    for (let i = 0; i < this._supply.length; i++) this._supply[i].active = false;
  }

  // Four fixed cache points. Each one holds a medkit and rifle ammo, and comes
  // back ARENA_SUPPLY_RESPAWN seconds after the player takes it.
  _arenaSupplies(dt) {
    const G = this.G, pk = G.pickups;
    if (!pk || typeof pk.dropItem !== 'function') return;
    if (!this._supplyActive()) { this._clearArenaSupply(); return; }
    for (let i = 0; i < this._supply.length; i++) {
      const s = this._supply[i];
      if (s.active) {
        // Still live: nothing to do until the player has taken it.
        if (!s.item || !s.item.taken) continue;
        s.active = false;
        s.item = null;
        s.t = ARENA_SUPPLY_RESPAWN;
        continue;
      }
      s.t -= dt;
      if (s.t > 0) continue;
      const y = G.level.groundY(s.x, s.z);
      s.item = pk.dropItem('medkit', s.x, y, s.z, 1);
      pk.dropItem('ammo_rifle', s.x + 1.2, y, s.z, 1);
      pk.dropItem('ammo_shell', s.x - 1.2, y, s.z, 1);
      s.active = true;
      G.events.emit('message', { text: 'Supplies dropped at the arena edge', sub: '', time: 2.5 });
    }
  }

  // Nearest live supply cache, for the bot: it walks to one when health is
  // below 50 or reserve rifle ammo is below 45.
  nearestSupply(x, z, maxDist) {
    let best = null, bd = (maxDist || 1e9) * (maxDist || 1e9);
    for (let i = 0; i < this._supply.length; i++) {
      const s = this._supply[i];
      if (!s.active) continue;
      if (s.item && s.item.taken) continue;
      const dx = s.x - x, dz = s.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = s; }
    }
    return best;
  }

  boardHeli() {
    if (this.stage !== 6) return;
    // The extraction is a cutscene: nothing may kill the player after he is
    // aboard, or the run ends 'dead' instead of 'won'.
    const p = this.G.player;
    if (p) {
      p.invulnerable = true;
      p.hp = Math.max(p.hp, 1);
    }
    this._winShield = true;
    // The soldier is aboard: the helicopter owns his transform from this frame
    // on, so the cabin (not the pad) is where he is drawn.
    if (this.heli) this.heli.passenger = p || null;
    this.setStage(7);
  }

  // -------------------------------------------------------------------------
  // events
  // -------------------------------------------------------------------------
  _onPlayerHurt(d) {
    this.stats.damage += (d.dmg || 0);
    if (this.G.civilians) this.G.civilians.damageFromPlayer(d.dmg || 0, d.fromX, d.fromZ);
  }

  _onPlayerDeath() {
    this.fail('Vanguard down');
    this.pendingRespawn = true;
    this.deathT = 3.0;
  }

  _onCivSaved(d) {
    this.stats.saved++;
    const c = d.c;
    if (c.name === 'Maya Torres' && this.stage === 2) { this.setStage(3); return; }
    if (this.stage === 3) {
      let saved = 0;
      for (let i = 0; i < this.G.civilians.list.length; i++) if (this.G.civilians.list[i].state === 'saved') saved++;
      this.progress = Math.max(0, saved - 1);
      if (this.progress >= 2) this.setStage(4);
    }
  }

  _onCivDeath(d) {
    this.stats.dead++;
    const allDead = this.G.civilians.list.every((c) => c.state === 'dead');
    if (allDead) this.fail('All survivors dead');
  }

  _onBossDeath() {
    this.bossDead = true;
    if (this.stage === 5) this.setStage(6);
  }

  _onWin() {
    if (this.G.state === 'won') return;
    this.G.state = 'won';
    this.G.events.emit('message', { text: 'Extraction complete', sub: 'Vanguard is aboard. Raven Six lifts.', time: 6 });
  }

  // Accuracy for the result screen, clamped to [0, 1]. The weapons system is
  // the authority: it increments stats.hits at most once per trigger pull, so
  // shotgun pellets and penetration can never push this above 100%.
  accuracy() {
    const w = this.G.weapons;
    const shots = (w && w.stats) ? w.stats.shots : this.stats.shots;
    const hits = (w && w.stats) ? w.stats.hits : 0;
    if (!shots || shots <= 0) return 0;
    return clamp(hits / shots, 0, 1);
  }

  fail(reason) {
    if (this.G.state === 'dead' || this.G.state === 'won') return;
    this.G.state = 'dead';
    this.G.events.emit('message', { text: 'Mission failed', sub: reason, time: 6 });
    this.G.audio.music('music_tension');
  }

  // -------------------------------------------------------------------------
  updateStorm() {
    const G = this.G;
    if (!G.gfx) return;
    const tod = this.tod;
    const boss = (this.stage === 5 || this.stage === 6);
    let rain = 0;
    if (tod < 0.3) rain = 0.0;
    else if (tod < 0.6) rain = 0.22;
    else if (tod < 0.85) rain = 0.15;
    else rain = 0.55;
    if (boss) rain = Math.max(rain, 0.7);
    G.gfx.rain = rain;
    G.gfx.storm = boss ? 1.0 : 0.12;
    G.gfx.wet = clamp(0.75 + tod * 0.25, 0, 1);
  }

  updateMusic() {
    const G = this.G;
    if (!G.audio || typeof G.audio.music !== 'function') return;
    // The demo drives the music itself while it is playing.
    if (G._demoActive || (G.demo && G.demo.active)) return;
    let state = 'music_tension';
    if (this.stage === 5) state = 'music_boss';
    else if (G.director && G.director.intensity > 0.55) state = 'music_combat';
    if (this._musicState !== state) { this._musicState = state; G.audio.music(state); }
  }

  // -------------------------------------------------------------------------
  // checkpoints / restart / stage jump
  // -------------------------------------------------------------------------
  checkpoint() {
    const G = this.G;
    const snap = (obj) => (obj && typeof obj.snapshot === 'function') ? obj.snapshot() : null;
    const cp = {
      stage: this.stage,
      tod: this.tod,
      todTarget: this.todTarget,
      player: snap(G.player),
      weapons: snap(G.weapons),
      inventory: snap(G.inventory),
      pickups: snap(G.pickups),
      props: snap(G.props),
      civilians: snap(G.civilians),
      director: snap(G.director),
    };
    this.checkpoints[this.stage] = cp;
    this.lastCheckpoint = cp;
  }

  restart() {
    const G = this.G;
    const cp = this.lastCheckpoint || this.checkpoints[0];
    if (!cp) { this.setStage(0, true); return; }
    const rest = (obj, s) => { if (obj && typeof obj.restore === 'function' && s) obj.restore(s); };
    // Infected within 25 m of the checkpoint are cleared so the restore is
    // authoritative and nothing from the dead run survives.
    this._clearNearby(25);
    if (G.boss && typeof G.boss.reset === 'function') G.boss.reset();
    if (G.civilians && typeof G.civilians.reset === 'function') G.civilians.reset();
    rest(G.player, cp.player);
    if (G.player) G.player.hp = G.player.maxHp || 100;
    if (G.director && typeof G.director.resetDamage === 'function') G.director.resetDamage();
    rest(G.weapons, cp.weapons);
    rest(G.inventory, cp.inventory);
    rest(G.pickups, cp.pickups);
    rest(G.props, cp.props);
    rest(G.civilians, cp.civilians);
    rest(G.director, cp.director);
    this.tod = cp.tod !== undefined ? cp.tod : this.tod;
    this.todTarget = cp.todTarget !== undefined ? cp.todTarget : this.todTarget;
    if (G.gfx && typeof G.gfx.setTimeOfDay === 'function') G.gfx.setTimeOfDay(this.tod);
    this.pendingRespawn = false;
    this.deathT = 0;
    if (this._winShield) {
      this._winShield = false;
      if (G.player) G.player.invulnerable = false;
    }
    this.bossDead = false;
    this.bossSpawned = false;
    this.generatorOn = false;
    this.holdRemaining = 75;
    this.winT = 0;
    this._populatedStage = -1;
    // The ride is over: the soldier is back on the pad, not in the cabin.
    if (this.heli) this.heli.passenger = null;
    // Restoring a checkpoint at or before the power stage: the machine must be
    // off again, otherwise props keeps its loop + beacon running while the
    // mission waits for the player to start it a second time. The stage-4
    // checkpoint is taken before the generator is started, so it needs the
    // shutdown too.
    if (cp.stage <= 4) this._stopPropsGenerator();
    this.setStage(cp.stage, true);
    if (G.player) {
      G.player.dead = false;
      G.player.mode = 'ground';
      G.player.hp = Math.max(1, G.player.hp);
      if (G.player.rig) G.player.rig.root.visible = true;
    }
    G.state = 'play';
    G.events.emit('message', { text: 'Checkpoint restored', sub: '', time: 2.5 });
  }

  clearEnemies() {
    const G = this.G;
    const z = G.zombies;
    if (!z) return;
    if (typeof z.clear === 'function') { z.clear(); return; }
    if (Array.isArray(z.list)) {
      for (let i = 0; i < z.list.length; i++) {
        const zz = z.list[i];
        if (zz && zz.rig && typeof zz.rig.dispose === 'function') zz.rig.dispose();
      }
      z.list.length = 0;
    }
  }

  _clearNearby(r) {
    const G = this.G, z = G.zombies;
    if (!z || !Array.isArray(z.list)) return;
    const p = G.player;
    const r2 = r * r;
    for (let i = z.list.length - 1; i >= 0; i--) {
      const zz = z.list[i];
      if (!zz) { z.list.splice(i, 1); continue; }
      if (p) {
        const dx = zz.pos.x - p.pos.x, dz = zz.pos.z - p.pos.z;
        if (dx * dx + dz * dz > r2) continue;
      }
      if (zz.rig && typeof z._releaseRig === 'function') z._releaseRig(zz.rig);
      else if (zz.rig && typeof zz.rig.dispose === 'function') zz.rig.dispose();
      z.list.splice(i, 1);
    }
    if (z.ragdolls) {
      for (let i = 0; i < z.ragdolls.length; i++) {
        const rr = z.ragdolls[i];
        if (rr.rig && typeof z._releaseRig === 'function') z._releaseRig(rr.rig);
      }
      z.ragdolls.length = 0;
    }
    if (z.bodies) {
      for (let i = 0; i < z.bodies.length; i++) {
        const b = z.bodies[i];
        if (b.rig && typeof z._releaseRig === 'function') z._releaseRig(b.rig);
      }
      z.bodies.length = 0;
    }
    if (z.acid) z.acid.length = 0;
    if (z.acidPools) z.acidPools.length = 0;
  }

  stageJump(id) {
    const G = this.G;
    id = clamp(id | 0, 0, 7);
    this.clearEnemies();
    if (G.civilians && typeof G.civilians.reset === 'function') G.civilians.reset();
    const savedNames = this.civsSavedByStage(id);
    for (let i = 0; i < G.civilians.list.length; i++) {
      const c = G.civilians.list[i];
      if (savedNames.indexOf(c.name) >= 0) G.civilians.save(c, true);
    }
    const wp = this.playerStartForStage(id);
    if (G.player) {
      G.player.pos.set(wp.x, G.level.groundY(wp.x, wp.z), wp.z);
      G.player.yaw = wp.yaw !== undefined ? wp.yaw : Math.PI;
      G.player.vel.set(0, 0, 0);
      G.player.hp = G.player.maxHp || 100;
      G.player.carrying = null;
    }
    this.giveWeaponsForStage(id);
    if (G.director) { G.director.setStage(id); G.director.dormantSpawned = true; }
    if (G.heli) {
      if (id >= 6) G.heli.arrive();
      else G.heli.reset();
      // A stage jump is a hard cut: whoever was riding the cabin stays on the
      // pad, and the aircraft is back to its own transform.
      G.heli.passenger = null;
    }
    if (G.boss && typeof G.boss.reset === 'function') G.boss.reset();
    // Stage jump back before the power stage: shut the physical generator down.
    if (id < 4) this._stopPropsGenerator();
    this.setStage(id, true);
    this.tod = this.todTarget;
    if (G.gfx && typeof G.gfx.setTimeOfDay === 'function') G.gfx.setTimeOfDay(this.tod);
    if (id === 3) this.spawnHospital();
    if (id === 4) { this.generatorOn = true; this.holdRemaining = 75; }
    if (id === 5) this.spawnBoss();
    // The demo drives its own overlays; a stage-jump banner would burn the
    // internal stage name into the film.
    if (!this.G._demoActive) G.events.emit('message', { text: 'Stage ' + id + ': ' + STAGES[id].id, sub: '', time: 2.5 });
  }

  civsSavedByStage(id) {
    if (id <= 2) return [];
    if (id === 3) return ['Maya Torres'];
    return ['Maya Torres', 'Daniel Reyes', 'Dr. Ellen Shaw'];
  }

  playerStartForStage(id) {
    switch (id) {
      case 0: return { x: 1.5, z: 76, yaw: Math.PI };
      case 1: return { x: -8.5, z: 36, yaw: Math.PI / 2 };
      case 2: return { x: -14, z: 37.5, yaw: Math.PI / 2 };
      case 3: return { x: 8.5, z: -10, yaw: Math.PI / 2 };
      case 4: return { x: -6, z: -20, yaw: Math.PI };
      case 5: return { x: 0, z: -45, yaw: Math.PI };
      case 6: return { x: 0, z: -55, yaw: Math.PI };
      case 7: return { x: 0, z: -60, yaw: Math.PI };
    }
    return { x: 1.5, z: 76, yaw: Math.PI };
  }

  giveWeaponsForStage(id) {
    const G = this.G;
    const w = G.weapons;
    if (!w) return;
    try {
      if (typeof w.give === 'function') {
        w.give('rifle');
        if (id >= 1) w.give('shotgun');
        w.give('pistol');
      }
    } catch (e) { /* weapons API differs */ }
    if (w.slots) {
      for (let i = 0; i < w.slots.length; i++) {
        const s = w.slots[i];
        if (s) { s.owned = true; if (!s.mag) s.mag = s.magSize || 30; }
      }
    }
  }

  findCiv(name) {
    const list = this.G.civilians.list;
    for (let i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
    return null;
  }

  setFreeRoute(v) { this.freeRoute = !!v; }
}
