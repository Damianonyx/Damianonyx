import * as THREE from 'three';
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
  }

  setStage(stage) {
    this.stage = stage;
    this.difficulty = clamp(stage * 0.18, 0, 1);
    this.aliveBudget = Math.round(12 + stage * 4);
    this.maxTokens = 2;
    this.phaseT = 8;
    this.dmgLog.length = 0;
    this.bossDmgLog.length = 0;
    if (stage === 0) {
      // Opening street: keep 6-8 infected closing in on the player.
      this.aliveBudget = 8;
      this.phaseT = 4;
    }
    if (stage === 5) {
      // Boss arena: two small adds at most, and nothing before the intro ends.
      this.aliveBudget = BOSS_ADD_MAX;
      this.maxTokens = 2;
      this.bossIntro = true;
      this.bossAddT = 0;
      this.bossAdds.length = 0;
    }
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

  _updateBossAdds(dt) {
    const G = this.G, p = G.player;
    if (!p || !G.zombies) return;
    if (this.bossIntro) return;
    this.bossAddT -= dt;
    if (this.bossAddT > 0) return;
    if (this._countAdds() >= BOSS_ADD_MAX) { this.bossAddT = 1.0; return; }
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

    let attackers = 0, alive = 0;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || z.state === 'dead' || z.state === 'dormant') continue;
      alive++;
      if (z.state === 'chase' || z.state === 'attack' || z.state === 'stagger') {
        const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
        if (dx * dx + dz * dz < 1600) attackers++;
      }
    }
    this.tokens = attackers;
    // Never more than two simultaneous attackers, whatever the intensity.
    this.maxTokens = 2;
    if (this.stage === 5) this.aliveBudget = Math.min(this.aliveBudget, BOSS_ADD_MAX);

    this.updateWaves(dt);
    this._updateBossAdds(dt);

    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = lerp(2.6, 0.7, this.intensity) * G.rng.range(0.7, 1.3);
      let nearCount = 0;
      if (this.stage === 0) {
        for (let i = 0; i < list.length; i++) {
          const z = list[i];
          if (!z || z.dead || z.state === 'dormant') continue;
          const dx = z.pos.x - p.pos.x, dz = z.pos.z - p.pos.z;
          if (dx * dx + dz * dz < 900) nearCount++;
        }
      }
      // The boss arena is driven by _updateBossAdds() alone: two adds, on its
      // own clock, never by the generic director spawn.
      if (this.stage !== 5) {
        if (alive < this.aliveBudget && attackers < this.maxTokens && this.phase !== 'relax') this.trySpawn();
        else if (this.stage === 0 && nearCount < 6) this.trySpawn();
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
    if (Math.hypot(dx, dz) < 14) return false;
    if (cam) {
      cam.getWorldDirection(_v1);
      _v2.set(x - cam.position.x, 0, z - cam.position.z);
      if (_v2.lengthSq() > 1e-6) {
        _v2.normalize();
        const dot = _v1.x * _v2.x + _v1.z * _v2.z;
        if (dot > 0.1 && G.physics.clear(cam.position.x, cam.position.y, cam.position.z, x, 1.2, z)) return false;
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

  trySpawn() {
    const G = this.G;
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
    const r = G.rng.next();
    let type = null;
    if (r < 0.06) type = 'medkit';
    else if (r < 0.16) type = 'ammo_rifle';
    else if (r < 0.22) type = 'ammo_shell';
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
      waves: this.waves.map((w) => ({ id: w.id, comp: w.comp.map((c) => [c.type, c.n]), zones: w.zones.slice(), over: w.over, t: w.t, spawned: w.spawned, total: w.total, list: w.list.slice() })),
      stats: { kills: this.stats.kills, spawned: this.stats.spawned, waves: this.stats.waves },
    };
  }

  restore(s) {
    if (!s) return;
    this.intensity = s.intensity; this.phase = s.phase; this.phaseT = s.phaseT;
    this.tokens = s.tokens; this.maxTokens = s.maxTokens; this.aliveBudget = s.aliveBudget;
    this.spawnTimer = s.spawnTimer; this.recentDamage = s.recentDamage; this.recentKills = s.recentKills;
    this.nearby = s.nearby; this.stage = s.stage; this.difficulty = s.difficulty;
    this.dormantSpawned = s.dormantSpawned;
    this.waves = s.waves.map((w) => ({ id: w.id, comp: w.comp.map((c) => [c.type, c.n]), zones: w.zones.slice(), over: w.over, t: w.t, spawned: w.spawned, total: w.total, list: w.list.slice() }));
    this.stats.kills = s.stats.kills; this.stats.spawned = s.stats.spawned; this.stats.waves = s.stats.waves;
  }

  reset() {
    this.waves.length = 0;
    this.dmgLog.length = 0;
    this.bossDmgLog.length = 0;
    this.intensity = 0; this.phase = 'build'; this.phaseT = 12;
    this.recentDamage = 0; this.recentKills = 0; this.nearby = 0;
    this.stats.kills = 0; this.stats.spawned = 0; this.stats.waves = 0;
    this.bossIntro = true; this.bossAddT = 0; this.bossAdds.length = 0;
  }
}
