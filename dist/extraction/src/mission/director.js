import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, TAU } from '../core/math.js';

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();

// Boss attack kinds are budgeted separately from normal infected damage.
const BOSS_KINDS = { boss: 1, claw: 1, tail: 1, charge: 1, dive: 1, gust: 1, shockwave: 1, breath: 1 };

// weighted composition per mission stage (weights sum to 1)
const COMP = [
  [['walker', 1.00]],
  [['walker', 0.80], ['runner', 0.20]],
  [['walker', 0.60], ['runner', 0.30], ['spitter', 0.10]],
  [['walker', 0.50], ['runner', 0.25], ['spitter', 0.15], ['brute', 0.10]],
  [['walker', 0.40], ['runner', 0.25], ['spitter', 0.15], ['stalker', 0.10], ['brute', 0.10]],
  [['walker', 0.35], ['runner', 0.25], ['spitter', 0.15], ['stalker', 0.15], ['brute', 0.10]],
  [['walker', 0.35], ['runner', 0.25], ['spitter', 0.15], ['stalker', 0.15], ['brute', 0.10]],
];

// Boss arena: two adds at most, walkers 70 % / runners 30 %.
const BOSS_COMP = [['walker', 0.70], ['runner', 0.30]];
const BOSS_ADD_MAX = 2;
const BOSS_ADD_FIRST = 8;      // s after the intro ends
const BOSS_ADD_RESPAWN = 9;    // s after an add dies
const BOSS_ADD_MIN_DIST = 18;  // m from the player
// Entering the arena: the two nearest infected are kept as the opening adds,
// everything else that is not already on top of the player is removed.
const BOSS_KEEP_NEAR = 9;

// Stage changes are a hard reset of the field: everything farther than this
// from the player is culled so a stage's alive cap counts what is actually
// around the player, not the whole map.
const STAGE_CULL_DIST = 45;
// The first wave of a stage never lands before this, so the player gets a
// beat to read the new area.
const STAGE_FIRST_WAVE = 8;
// A wave may not start unless the alive cap has room for the whole wave.
const WAVE_CAP_SLACK = 1.0;
// Absolute ceiling on living infected, independent of the stage plan.
const HARD_ALIVE_CAP = 16;

// ---------------------------------------------------------------------------
// Wave pacing.  Each stage is a finite budget of infected, delivered in
// waves, with 10-14 s of quiet between them.  When the budget is spent the
// stage only ever fields a single straggler every STRAGGLER_EVERY seconds.
// ---------------------------------------------------------------------------
const WAVE_GAP = [10, 14];     // s of quiet between waves
const STRAGGLER_EVERY = 25;    // s between lone stragglers once a stage is spent
const STRAGGLER_MAX_ALIVE = 1;

// stage -> { alive, total, waves: [[type, n], ...], gap }
// total is the number of infected the stage is allowed to put on the field;
// waves are the compositions in delivery order.
const STAGE_PLAN = [
  { alive: 5, total: 12, gap: [10, 14], waves: [
    [['walker', 3]],
    [['walker', 4]],
    [['walker', 5]],
  ] },
  { alive: 6, total: 18, gap: [10, 14], waves: [
    [['walker', 4]],
    [['walker', 3], ['runner', 1]],
    [['walker', 4], ['runner', 2]],
    [['walker', 2], ['runner', 2]],
  ] },
  { alive: 4, total: 10, gap: [10, 14], waves: [
    [['walker', 3]],
    [['walker', 3], ['runner', 1]],
    [['walker', 2], ['runner', 1]],
  ] },
  { alive: 9, total: 30, gap: [10, 14], waves: [
    [['walker', 5]],
    [['walker', 4], ['spitter', 1]],
    [['walker', 4], ['spitter', 1], ['runner', 1]],
    [['walker', 3], ['spitter', 2], ['brute', 1]],
    [['walker', 4], ['spitter', 1], ['runner', 2]],
    [['walker', 3], ['spitter', 1], ['brute', 1]],
  ] },
  { alive: 8, total: 22, gap: [10, 14], waves: [
    [['walker', 5]],
    [['walker', 4], ['stalker', 1]],
    [['walker', 4], ['stalker', 1], ['spitter', 1]],
    [['walker', 3], ['stalker', 2], ['brute', 1]],
    [['walker', 4], ['stalker', 1], ['spitter', 1], ['runner', 1]],
    [['walker', 3], ['stalker', 2], ['brute', 1]],
    [['walker', 4], ['stalker', 1], ['spitter', 2]],
  ] },
  null, // stage 5: boss arena, handled by _updateBossAdds()
  { alive: 7, total: Infinity, gap: [10, 14], slow: 0.75, waves: [
    [['walker', 5]],
    [['walker', 4], ['runner', 1]],
    [['walker', 4], ['spitter', 1], ['stalker', 1]],
    [['walker', 3], ['runner', 2], ['stalker', 1]],
    [['walker', 4], ['spitter', 2], ['brute', 1]],
  ] },
];

const MAX_ATTACKERS = [2, 2, 2, 3, 3, 2, 3];

export class Director {
  constructor(G) {
    this.G = G;
    this.intensity = 0;
    this.phase = 'build';
    this.phaseT = 12;
    this.tokens = 0;
    this.maxTokens = 4;
    this.aliveBudget = 14;
    this.spawnTimer = 2;
    this.recentDamage = 0;
    this.recentKills = 0;
    this.nearby = 0;
    this.stage = 0;
    this.difficulty = 0;
    this.waves = [];
    this.waveId = 0;
    this.stats = { kills: 0, spawned: 0, waves: 0 };
    this.dormantSpawned = false;
    this.dmgLog = [];
    this.bossDmgLog = [];
    // Wave pacing state.
    this.waveIndex = 0;        // next wave of STAGE_PLAN[stage] to deliver
    this.stageSpawned = 0;     // infected delivered this stage
    this.waveT = STAGE_FIRST_WAVE; // time until the next wave
    this.stragglerT = 0;       // time until the next lone straggler
    this.plan = null;          // cached STAGE_PLAN[stage]
    // Boss-arena add clock.
    this.bossIntro = true;
    this.bossAddT = 0;
    this.bossAdds = [];
    this._off = [];
    this._off.push(G.events.on('bossStart', () => this._onBossStart()));
    this._off.push(G.events.on('bossDeath', () => this._onBossEnd()));
    this._off.push(G.events.on('zombieDeath', (d) => this._onAddDeath(d)));
    this._off.push(G.events.on('zombieDeath', (d) => this._onZombieDeath(d)));
    this._off.push(G.events.on('playerHurt', (d) => { this.recentDamage = Math.min(3, this.recentDamage + (d.dmg || 0) * 0.02); }));
    this._off.push(G.events.on('shot', () => { this.recentDamage = Math.min(3, this.recentDamage + 0.05); }));
    this._off.push(G.events.on('stage', (d) => this._onStageEvent(d)));
    this._applyPlan(0);
  }

  setStage(stage) {
    const G = this.G, p = G.player;
    this.stage = stage;
    this.difficulty = clamp(stage * 0.18, 0, 1);
    // A stage change is a new fight: drop every wave already in flight, every
    // goal the old stage was driving, and the damage windows.
    this.waves.length = 0;
    this.dmgLog.length = 0;
    this.bossDmgLog.length = 0;
    this.bossAdds.length = 0;
    this.bossIntro = true;
    this.bossAddT = 0;
    this._applyPlan(stage);
    this.phase = 'build';
    this.phaseT = 8;
    // The first wave of a stage never lands before STAGE_FIRST_WAVE seconds.
    this.waveT = STAGE_FIRST_WAVE;
    this.stragglerT = 0;
    // Cull everything that is not part of this stage's fight.  The alive cap
    // is a cap on the whole field, so leftovers from the previous stage would
    // otherwise eat it before the first wave is even delivered.
    if (p) this._cullFar(p.pos.x, p.pos.z, STAGE_CULL_DIST);
    if (stage === 5) {
      // Boss arena: two small adds at most, and nothing before the intro ends.
      this.aliveBudget = BOSS_ADD_MAX;
      this.maxTokens = 2;
      this.bossIntro = true;
      this.bossAddT = 0;
      this.bossAdds.length = 0;
      this._trimForBoss();
    }
  }

  // The previous stage can leave a dozen infected standing next to the player;
  // they would eat the whole boss add budget and never be removed.  Keep the
  // two nearest (they become the opening adds) and drop everything else that
  // is not already within BOSS_KEEP_NEAR of the player.
  _trimForBoss() {
    const G = this.G, Z = G.zombies, p = G.player;
    if (!Z || !Z.list || !Array.isArray(Z.list) || !p) return;
    const near = [];
    for (let i = 0; i < Z.list.length; i++) {
      const z = Z.list[i];
      if (!z || !z.pos || z.dead || z.hp <= 0 || z.state === 'dead' || z.state === 'dormant') continue;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      near.push({ z: z, d2: dx * dx + dz * dz });
    }
    near.sort((a, b) => a.d2 - b.d2);
    const keep = new Set();
    for (let i = 0; i < near.length && i < BOSS_ADD_MAX; i++) keep.add(near[i].z);
    const r2 = BOSS_KEEP_NEAR * BOSS_KEEP_NEAR;
    for (let i = Z.list.length - 1; i >= 0; i--) {
      const z = Z.list[i];
      if (!z || !z.pos) { Z.list.splice(i, 1); continue; }
      if (keep.has(z)) continue;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      if (dx * dx + dz * dz <= r2) continue;
      if (z.rig && typeof Z._releaseRig === 'function') Z._releaseRig(z.rig);
      else if (z.rig && typeof z.rig.dispose === 'function') z.rig.dispose();
      Z.list.splice(i, 1);
    }
    // The survivors are the opening adds: they respawn on the add clock.
    this.bossAdds.length = 0;
    for (let i = 0; i < Z.list.length; i++) {
      const z = Z.list[i];
      if (z && z.pos && !z.dead && z.hp > 0 && z.state !== 'dead' && z.state !== 'dormant') this.bossAdds.push(z);
    }
  }

  // Remove every infected farther than r from (x, z).  Called on a stage
  // change so the new stage's alive budget is not spent on corpses of the
  // old one.
  _cullFar(x, z, r) {
    const G = this.G, Z = G.zombies;
    if (!Z || !Z.list || !Array.isArray(Z.list)) return 0;
    const r2 = r * r;
    let n = 0;
    for (let i = Z.list.length - 1; i >= 0; i--) {
      const zz = Z.list[i];
      if (!zz || !zz.pos) { Z.list.splice(i, 1); continue; }
      const dx = zz.pos.x - x, dz = zz.pos.z - z;
      if (dx * dx + dz * dz <= r2) continue;
      if (zz.rig && typeof Z._releaseRig === 'function') Z._releaseRig(zz.rig);
      else if (zz.rig && typeof zz.rig.dispose === 'function') zz.rig.dispose();
      Z.list.splice(i, 1);
      n++;
    }
    if (Z.ragdolls && Z.ragdolls.length) {
      for (let i = 0; i < Z.ragdolls.length; i++) {
        const rr = Z.ragdolls[i];
        if (rr && rr.rig && typeof Z._releaseRig === 'function') Z._releaseRig(rr.rig);
      }
      Z.ragdolls.length = 0;
    }
    if (Z.acid) Z.acid.length = 0;
    if (Z.acidPools) Z.acidPools.length = 0;
    return n;
  }

  // mission.js emits 'stage' when it changes stage; keep the field in sync
  // even when the change does not go through setStage() directly.
  _onStageEvent(d) {
    const id = d && typeof d.id === 'number' ? d.id : (d && typeof d.stage === 'number' ? d.stage : -1);
    if (id < 0 || id === this.stage) return;
    this.setStage(id);
  }

  // Bind the pacing table for a stage and reset its delivery counters.
  _applyPlan(stage) {
    this.plan = STAGE_PLAN[clamp(stage, 0, STAGE_PLAN.length - 1)] || null;
    this.waveIndex = 0;
    this.stageSpawned = 0;
    this.waveT = STAGE_FIRST_WAVE;
    this.stragglerT = 0;
    if (!this.plan) {
      // Boss arena: the add clock owns everything.
      this.aliveBudget = BOSS_ADD_MAX;
      this.maxTokens = 2;
      return;
    }
    this.aliveBudget = this.plan.alive;
    this.maxTokens = MAX_ATTACKERS[clamp(stage, 0, MAX_ATTACKERS.length - 1)] || 2;
  }

  // Remaining budget of the current stage, Infinity for the endless stage 6.
  _budgetLeft() {
    if (!this.plan) return 0;
    if (!isFinite(this.plan.total)) return Infinity;
    return Math.max(0, this.plan.total - this.stageSpawned);
  }

  // True when the stage has delivered every wave it has.
  _wavesDone() {
    if (!this.plan) return true;
    return this.waveIndex >= this.plan.waves.length;
  }

  // Deliver the next wave of the plan, if the budget and the alive cap allow
  // it.  Returns true when a wave was started this frame.
  _tickWaves(dt) {
    const G = this.G, plan = this.plan;
    if (!plan || this.stage === 5) return false;
    if (this._wavesDone()) return false;
    this.waveT -= dt;
    if (this.waveT > 0) return false;
    const wave = plan.waves[this.waveIndex];
    if (!wave) return false;
    // The alive cap counts every living infected in the area, including the
    // pre-placed dormant ones and anything left over from the previous stage.
    const alive = this._countAlive();
    if (alive >= plan.alive) { this.waveT = WAVE_CAP_SLACK; return false; }
    let n = 0;
    for (let i = 0; i < wave.length; i++) n += wave[i][1];
    // Never start a wave the field cannot hold: wait for it to thin out.
    if (alive + n > plan.alive) { this.waveT = WAVE_CAP_SLACK; return false; }
    // Trim the wave to the remaining budget.
    let left = this._budgetLeft();
    let comp = [];
    if (left < n) {
      const trimmed = [];
      for (let i = 0; i < wave.length && left > 0; i++) {
        const take = Math.min(wave[i][1], left);
        if (take > 0) { trimmed.push({ type: wave[i][0], n: take }); left -= take; }
      }
      comp = trimmed;
      n = 0;
      for (let i = 0; i < comp.length; i++) n += comp[i].n;
    } else {
      for (let i = 0; i < wave.length; i++) comp.push({ type: wave[i][0], n: wave[i][1] });
    }
    if (n <= 0) { this.waveIndex++; return false; }
    this.spawnWave('stage' + this.stage + 'w' + this.waveIndex, comp, this._waveZones(), 1.2);
    this.stageSpawned += n;
    this.waveIndex++;
    const gap = plan.gap || WAVE_GAP;
    this.waveT = G.rng.range(gap[0], gap[1]);
    this.phase = 'relax';
    this.phaseT = this.waveT;
    return true;
  }

  // Spawn zones for a wave: the normal pick, but never inside the player's
  // view and never closer than 16 m (canSpawn enforces the view test).
  _waveZones() {
    return this.pickZones();
  }

  // Once a stage's budget is spent, a single straggler every 25 s.
  _tickStraggler(dt) {
    const G = this.G, plan = this.plan;
    if (!plan || this.stage === 5) return;
    if (!this._wavesDone()) return;
    if (this._budgetLeft() > 0) return;
    if (this.stage === 6) return; // endless stage never straggles
    this.stragglerT -= dt;
    if (this.stragglerT > 0) return;
    this.stragglerT = STRAGGLER_EVERY;
    if (this._countAlive() >= STRAGGLER_MAX_ALIVE) return;
    this.trySpawn();
  }

  // -------------------------------------------------------------------------
  // boss arena adds
  // -------------------------------------------------------------------------
  _onBossStart() {
    this.bossIntro = true;
    this.bossAddT = 0;
    this.bossAdds.length = 0;
  }

  _onBossEnd() {
    this.bossAdds.length = 0;
  }

  // Called by Boss.endIntro(): the fight proper starts now, so the first add
  // lands BOSS_ADD_FIRST seconds later and never during the fly-in.
  onBossIntroEnd() {
    this.bossIntro = false;
    this.bossAddT = BOSS_ADD_FIRST;
  }

  _onAddDeath(d) {
    const z = d && d.z;
    if (!z) return;
    const i = this.bossAdds.indexOf(z);
    if (i >= 0) {
      this.bossAdds.splice(i, 1);
      // Respawn 9 s after a kill, not on the global spawn timer.
      if (!this.bossIntro) this.bossAddT = Math.min(this.bossAddT, BOSS_ADD_RESPAWN);
    }
  }

  _countAdds() {
    const G = this.G, p = G.player;
    let n = 0;
    const list = G.zombies && G.zombies.list;
    if (!list) return 0;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead' || z.state === 'dormant') continue;
      if (p && Math.hypot(z.pos.x - p.pos.x, z.pos.z - p.pos.z) < 40) n++;
    }
    return n;
  }

  // Alive infected anywhere on the field (the alive cap is global, not just
  // the 40 m ring around the player).
  _countAlive() {
    const list = this.G.zombies && this.G.zombies.list;
    if (!list) return 0;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.dead || z.hp <= 0 || z.state === 'dead' || z.state === 'dormant') continue;
      n++;
    }
    return n;
  }

  _updateBossAdds(dt) {
    const G = this.G, p = G.player;
    if (!p || !G.zombies) return;
    if (this.bossIntro) return;
    // Hard ceiling: the arena never fields more than BOSS_ADD_MAX infected,
    // including the ones carried over from the previous stage.
    if (this._countAlive() >= BOSS_ADD_MAX) { this.bossAddT = Math.max(this.bossAddT, 1.0); return; }
    this.bossAddT -= dt;
    if (this.bossAddT > 0) return;
    if (this._countAlive() >= BOSS_ADD_MAX) { this.bossAddT = 1.0; return; }
    if (this._spawnBossAdd()) this.bossAddT = BOSS_ADD_RESPAWN;
    else this.bossAddT = 1.5;
  }

  _spawnBossAdd() {
    const G = this.G, p = G.player, nav = G.nav;
    if (!p) return null;
    const type = G.rng.chance(BOSS_COMP[0][1]) ? BOSS_COMP[0][0] : BOSS_COMP[1][0];
    for (let attempt = 0; attempt < 14; attempt++) {
      const a = G.rng.range(0, TAU);
      const r = G.rng.range(BOSS_ADD_MIN_DIST, 26);
      let x = p.pos.x + Math.sin(a) * r;
      let z = p.pos.z + Math.cos(a) * r;
      if (nav && typeof nav.nearest === 'function') {
        const n = nav.nearest(x, z);
        x = n.x; z = n.z;
      }
      if (nav && typeof nav.walkable === 'function' && !nav.walkable(x, z)) continue;
      // Never on top of the player, never inside the camera.
      if (Math.hypot(x - p.pos.x, z - p.pos.z) < BOSS_ADD_MIN_DIST) continue;
      if (!this.canSpawn(x, z)) continue;
      const z0 = G.zombies.spawn(type, x, z, {
        yaw: Math.atan2(p.pos.x - x, p.pos.z - z),
        state: 'chase',
        alert: true,
      });
      if (z0) {
        this._alert(z0);
        this.bossAdds.push(z0);
        this.stats.spawned++;
        return z0;
      }
    }
    return null;
  }

  update(dt) {
    const G = this.G, p = G.player;
    if (!p) return;
    const list = G.zombies.list;
    let near = 0;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.state === 'dead' || z.state === 'dormant') continue;
      const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 900) near += 1 - Math.sqrt(d2) / 30;
    }
    this.nearby = damp(this.nearby, near, 2, dt);
    this.recentDamage = Math.max(0, this.recentDamage - dt * 0.12);
    this.recentKills = Math.max(0, this.recentKills - dt * 0.08);
    const target = clamp(this.nearby * 0.22 + this.recentDamage * 0.45 + this.recentKills * 0.18 + this.stage * 0.05, 0, 1);
    this.intensity = damp(this.intensity, target, 1.4, dt);

    this.phaseT -= dt;
    if (this.phase === 'build') {
      if (this.intensity > 0.62 || this.phaseT <= 0) { this.phase = 'peak'; this.phaseT = 18 + G.rng.range(0, 18); }
    } else if (this.phase === 'peak') {
      if (this.intensity < 0.34 || this.phaseT <= 0) { this.phase = 'relax'; this.phaseT = 10 + G.rng.range(0, 10); }
    } else if (this.phaseT <= 0) {
      this.phase = 'build'; this.phaseT = 14 + G.rng.range(0, 14);
    }

    let attackers = 0;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.state === 'dead' || z.state === 'dormant') continue;
      if (z.state === 'chase' || z.state === 'attack' || z.state === 'stagger') {
        const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
        if (dx * dx + dz * dz < 1600) attackers++;
      }
    }
    this.tokens = attackers;
    // Attacker cap per stage: 2 in stages 0-2, 3 later.
    this.maxTokens = MAX_ATTACKERS[clamp(this.stage, 0, MAX_ATTACKERS.length - 1)] || 2;
    if (this.stage === 5) this.aliveBudget = Math.min(this.aliveBudget, BOSS_ADD_MAX);
    // The alive cap is global: it counts dormant and idle infected too, and
    // it is never allowed to exceed the hard ceiling.
    const alive = this._countAlive();
    const cap = Math.min(this.aliveBudget, HARD_ALIVE_CAP);

    this.updateWaves(dt);
    this._tickWaves(dt);
    this._tickStraggler(dt);
    this._updateBossAdds(dt);

    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      // Stage 6 is endless but 25 % slower; every other stage is on the
      // wave clock and only uses this timer for the straggler.
      const slow = (this.plan && this.plan.slow) ? this.plan.slow : 1;
      this.spawnTimer = lerp(2.6, 0.7, this.intensity) * G.rng.range(0.7, 1.3) / slow;
      // The boss arena is driven by _updateBossAdds() alone: two adds, on its
      // own clock, never by the generic director spawn.
      if (this.stage !== 5) {
        // Waves own the field: the generic timer only tops up the endless
        // stage 6, and only while the alive cap has room.
        if (this.stage === 6 && alive < cap && attackers < this.maxTokens) this.trySpawn();
      }
    }

    if (!this.dormantSpawned && G.level && G.level.dormant) {
      this.dormantSpawned = true;
      this.spawnDormant();
    }
  }

  pickZones() {
    const G = this.G, p = G.player;
    const out = [];
    const spawns = G.level.spawns;
    for (const name in spawns) {
      const pts = spawns[name];
      let best = 1e9;
      for (let i = 0; i < pts.length; i++) {
        const dx = pts[i].x - p.pos.x, dz = pts[i].z - p.pos.z;
        const d = dx * dx + dz * dz;
        if (d < best) best = d;
      }
      if (best > 196 && best < 700) out.push(name);
    }
    return out;
  }

  _alert(z) {
    const G = this.G, p = G.player;
    if (!z || !p) return;
    z.alert = 1;
    z.state = 'chase';
    z.target = p;
    z.memory = 10;
    z.lastSeen.set(p.pos.x, 0, p.pos.z);
    if (z.dormantPose === 'lie') { z.getup = 1; z.pose = 'stand'; }
  }

  canSpawn(x, z) {
    const G = this.G, p = G.player, cam = G.camera;
    const dx = x - p.pos.x, dz = z - p.pos.z;
    const d = Math.hypot(dx, dz);
    // Never nearer than 16 m.
    if (d < 16) return false;
    if (cam) {
      cam.getWorldDirection(_v1);
      _v2.set(x - cam.position.x, 0, z - cam.position.z);
      if (_v2.lengthSq() > 1e-6) {
        _v2.normalize();
        const dot = _v1.x * _v2.x + _v1.z * _v2.z;
        // Never inside the player's view within 28 m.
        if (dot > 0.1 && d < 28 && G.physics.clear(cam.position.x, cam.position.y, cam.position.z, x, 1.2, z)) return false;
      }
    }
    return true;
  }

    pickType() {
    const G = this.G;
    if (this.stage === 5) {
      // Boss stage: only small infected, walkers 70 % / runners 30 %.
      return G.rng.chance(BOSS_COMP[0][1]) ? BOSS_COMP[0][0] : BOSS_COMP[1][0];
    }
    const comp = COMP[clamp(this.stage, 0, COMP.length - 1)];
    let r = G.rng.next();
    for (let i = 0; i < comp.length; i++) {
      if (r < comp[i][1]) return comp[i][0];
      r -= comp[i][1];
    }
    return comp[comp.length - 1][0];
  }

  // Weighted type pick for a wave composition (already flattened by the
  // caller into a list, so this is only used by the straggler).
  _pickFromComp(comp) {
    let total = 0;
    for (let i = 0; i < comp.length; i++) total += comp[i][1];
    let r = this.G.rng.next() * total;
    for (let i = 0; i < comp.length; i++) {
      if (r < comp[i][1]) return comp[i][0];
      r -= comp[i][1];
    }
    return comp[comp.length - 1][0];
  }

  trySpawn() {
    const G = this.G;
    if (this._countAlive() >= Math.min(this.aliveBudget, HARD_ALIVE_CAP)) return;
    const zones = this.pickZones();
    for (let attempt = 0; attempt < 6; attempt++) {
      if (!zones.length) return;
      const zone = zones[G.rng.int(0, zones.length - 1)];
      const pts = G.level.spawns[zone];
      if (!pts || !pts.length) continue;
      const pt = pts[G.rng.int(0, pts.length - 1)];
      if (!this.canSpawn(pt.x, pt.z)) continue;
      const z = G.zombies.spawn(this.pickType(), pt.x, pt.z, { yaw: G.rng.range(0, TAU), state: 'chase', alert: true });
      if (z) { this._alert(z); this.stats.spawned++; return; }
    }
  }

  spawnAtZones(type, zones) {
    const G = this.G;
    if (!zones || !zones.length) return null;
    if (this._countAlive() >= Math.min(this.aliveBudget, HARD_ALIVE_CAP)) return null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const zone = zones[G.rng.int(0, zones.length - 1)];
      const pts = G.level.spawns[zone];
      if (!pts || !pts.length) continue;
      const pt = pts[G.rng.int(0, pts.length - 1)];
      if (!this.canSpawn(pt.x, pt.z)) continue;
      const z = G.zombies.spawn(type, pt.x, pt.z, { yaw: G.rng.range(0, TAU), state: 'chase', alert: true });
      if (z) { this._alert(z); this.stats.spawned++; return z; }
    }
    return null;
  }

  spawnWave(id, comp, zones, overSeconds) {
    let total = 0;
    for (let i = 0; i < comp.length; i++) total += comp[i].n;
    this.waves.push({
      id: id || ('wave' + this.waveId++),
      comp: comp.map((c) => [c.type, c.n]),
      zones: zones.slice(),
      over: overSeconds || 1,
      t: 0, spawned: 0, total: total,
      list: this._flatten(comp),
    });
    this.stats.waves++;
  }

  _flatten(comp) {
    const out = [];
    for (let i = 0; i < comp.length; i++) for (let j = 0; j < comp[i].n; j++) out.push(comp[i].type);
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.G.rng.int(0, i);
      const t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return out;
  }

  updateWaves(dt) {
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      w.t += dt;
      const want = Math.min(w.total, Math.floor((w.t / w.over) * w.total) + 1);
      while (w.spawned < want) {
        this.spawnAtZones(w.list[w.spawned], w.zones);
        w.spawned++;
      }
      if (w.spawned >= w.total) this.waves.splice(i, 1);
    }
  }

  spawnDormant() {
    const G = this.G;
    const d = G.level.dormant;
    if (!d) return;
    for (let i = 0; i < d.length; i++) {
      const s = d[i];
      const z = G.zombies.spawn(s.type, s.x, s.z, { yaw: s.yaw || 0, state: 'dormant', alert: false });
      if (z && s.pose) { try { z.pose = s.pose; } catch (e) { /* cosmetic */ } }
    }
  }

  _onZombieDeath(d) {
    this.recentKills = Math.min(3, this.recentKills + 0.12);
    this.stats.kills++;
    const G = this.G;
    const z = d && d.z;
    if (!z) return;
    // Need-based drops: the rifle is the default weapon, so it is the one
    // that must never dry up.  Below 90 reserve rounds a magazine lands 30 %
    // of the time; below 30 it lands every time.
    const w = G.weapons;
    const rifleReserve = w && w.slots && w.slots[0] ? w.slots[0].reserve : 999;
    const r = G.rng.next();
    let type = null;
    if (rifleReserve < 30) type = 'ammo_rifle';
    else if (rifleReserve < 90 && r < 0.30) type = 'ammo_rifle';
    else if (r < 0.36) type = 'medkit';
    else if (r < 0.46) type = 'ammo_shell';
    if (type) this.drop(type, z.pos.x, z.pos.z);
  }

  drop(type, x, z) {
    const G = this.G;
    const pk = G.pickups;
    if (!pk || typeof pk.dropItem !== 'function') return;
    const y = G.physics ? G.physics.ground(x, z) : (G.level && typeof G.level.groundY === 'function' ? G.level.groundY(x, z) : 0);
    pk.dropItem(type, x, y, z, 1);
  }

  // Damage gate.  Normal infected: at most 22 damage in any 3 s window.
  // Boss: at most 30 damage in any 4 s window.  Extra hits miss entirely.
  allowDamage(n, kind) {
    if (!(n > 0)) return true;
    const t = this.G.time;
    const isBoss = BOSS_KINDS[kind] === 1;
    const log = isBoss ? this.bossDmgLog : this.dmgLog;
    const win = isBoss ? 4 : 3;
    const cap = isBoss ? 30 : 22;
    while (log.length && t - log[0].t > win) log.shift();
    let sum = 0;
    for (let i = 0; i < log.length; i++) sum += log[i].dmg;
    if (sum + n > cap) return false;
    log.push({ t: t, dmg: n });
    return true;
  }

  resetDamage() {
    this.dmgLog.length = 0;
    this.bossDmgLog.length = 0;
  }

  snapshot() {
    return {
      intensity: this.intensity, phase: this.phase, phaseT: this.phaseT,
      tokens: this.tokens, maxTokens: this.maxTokens, aliveBudget: this.aliveBudget,
      spawnTimer: this.spawnTimer, recentDamage: this.recentDamage, recentKills: this.recentKills,
      nearby: this.nearby, stage: this.stage, difficulty: this.difficulty,
      dormantSpawned: this.dormantSpawned,
      waveIndex: this.waveIndex, stageSpawned: this.stageSpawned,
      waveT: this.waveT, stragglerT: this.stragglerT,
      waves: this.waves.map((w) => ({ id: w.id, comp: w.comp.map((c) => [c.type, c.n]), zones: w.zones.slice(), over: w.over, t: w.t, spawned: w.spawned, total: w.total, list: w.list.slice() })),
      stats: { kills: this.stats.kills, spawned: this.stats.spawned, waves: this.stats.waves },
    };
  }

  restore(s) {
    if (!s) return;
    this.waves.length = 0;
    this.bossAdds.length = 0;
    this.intensity = s.intensity; this.phase = s.phase; this.phaseT = s.phaseT;
    this.tokens = s.tokens; this.maxTokens = s.maxTokens; this.aliveBudget = s.aliveBudget;
    this.spawnTimer = s.spawnTimer; this.recentDamage = s.recentDamage; this.recentKills = s.recentKills;
    this.nearby = s.nearby; this.stage = s.stage; this.difficulty = s.difficulty;
    this.dormantSpawned = s.dormantSpawned;
    this.waves = s.waves.map((w) => ({ id: w.id, comp: w.comp.map((c) => [c.type, c.n]), zones: w.zones.slice(), over: w.over, t: w.t, spawned: w.spawned, total: w.total, list: w.list.slice() }));
    this.stats.kills = s.stats.kills; this.stats.spawned = s.stats.spawned; this.stats.waves = s.stats.waves;
    this._applyPlan(this.stage);
    this.waveIndex = s.waveIndex || 0;
    this.stageSpawned = s.stageSpawned || 0;
    this.waveT = s.waveT || 0;
    this.stragglerT = s.stragglerT || 0;
  }

  reset() {
    this.waves.length = 0;
    this.dmgLog.length = 0;
    this.bossDmgLog.length = 0;
    this.intensity = 0; this.phase = 'build'; this.phaseT = 12;
    this.recentDamage = 0; this.recentKills = 0; this.nearby = 0;
    this.stats.kills = 0; this.stats.spawned = 0; this.stats.waves = 0;
    this.bossIntro = true; this.bossAddT = 0; this.bossAdds.length = 0;
    this._applyPlan(this.stage);
    this.waveT = STAGE_FIRST_WAVE;
    this.stragglerT = 0;
  }
}
