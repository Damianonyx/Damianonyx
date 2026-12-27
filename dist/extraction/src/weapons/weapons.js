// weapons.js — LAST EXTRACTION
// Hitscan weapon system: rifle / shotgun / pistol, grenades, recoil, bloom,
// reload state machine, penetration, stats, checkpoint snapshot.
// Deterministic: all randomness from G.rng (gameplay) / G.rngFx (cosmetic).

import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp } from '../core/math.js';

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

// module-level scratch — no per-frame allocation
const _eye = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _target = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _sDir = new THREE.Vector3();
const _sRight = new THREE.Vector3();
const _sUp = new THREE.Vector3();
const _spreadOut = new THREE.Vector3();
const _hitDir = new THREE.Vector3();
const _shellPos = new THREE.Vector3();
const _shellVel = new THREE.Vector3();
const _gPos = new THREE.Vector3();
const _gVel = new THREE.Vector3();
const _tmpV = new THREE.Vector3();

const DEFS = {
  rifle: {
    id: 'rifle', name: 'Rifle', auto: true, rpm: 750, dmg: 34, magSize: 30,
    reserveStart: 180, reserveMax: 240, spreadHip: 2.6, spreadAim: 0.35,
    reloadTactical: 2.3, reloadEmpty: 2.9, range: 220, falloffStart: 45, falloffMin: 0.6,
    recoilPitch: 0.9, recoilYaw: 0.25, bloomPerShot: 0.10, bloomPerShotAim: 0.10,
    bloomMax: 2.4, bloomMaxAim: 0.65, bloomRecover: 6.0, bloomRecoverAim: 6.0,
    moveSpread: 0.30, moveSpreadAim: 0.30,
    kickPitch: 0.012, kickYaw: 0.004, shellKind: 'rifle',
  },
  shotgun: {
    id: 'shotgun', name: 'Shotgun', auto: false, rpm: 0, pump: 0.85, dmg: 17, pellets: 9,
    magSize: 7, reserveStart: 0, reserveMax: 42, spreadHip: 4.2, spreadAim: 3.0,
    reloadShell: 0.52, range: 60, falloffStart: 18, falloffMin: 0.35,
    recoilPitch: 2.6, recoilYaw: 0.5, bloomPerShot: 0.0, bloomPerShotAim: 0.0,
    bloomMax: 0.0, bloomMaxAim: 0.0, bloomRecover: 6.0, bloomRecoverAim: 6.0,
    moveSpread: 0.0, moveSpreadAim: 0.0,
    kickPitch: 0.03, kickYaw: 0.008, shellKind: 'shotgun',
  },
  pistol: {
    id: 'pistol', name: 'Pistol', auto: false, rpm: 0, semiRate: 6.5, dmg: 27, magSize: 15,
    reserveStart: 60, reserveMax: 120, spreadHip: 1.8, spreadAim: 0.3,
    reloadTactical: 1.7, reloadEmpty: 1.9, range: 120, falloffStart: 35, falloffMin: 0.7,
    recoilPitch: 0.7, recoilYaw: 0.2, bloomPerShot: 0.10, bloomPerShotAim: 0.10,
    bloomMax: 2.0, bloomMaxAim: 0.60, bloomRecover: 6.0, bloomRecoverAim: 6.0,
    moveSpread: 0.30, moveSpreadAim: 0.30,
    kickPitch: 0.008, kickYaw: 0.003, shellKind: 'pistol',
  },
};

// Hard ceilings on the *total* cone (base + bloom + movement) in degrees.
// Aiming is deliberately tight: the rifle never opens past 1.0 deg, so a
// 9 m target is never more than ~16 cm off the crosshair.
const SPREAD_CAP_AIM = { rifle: 1.0, pistol: 0.9, shotgun: 3.0 };
const SPREAD_CAP_HIP = { rifle: 3.6, pistol: 2.6, shotgun: 4.6 };

function makeSlot(def) {
  return {
    def: def, id: def.id, name: def.name,
    mag: def.magSize, magSize: def.magSize,
    reserve: def.reserveStart, reserveMax: def.reserveMax,
    owned: def.id !== 'shotgun',
    cooldown: 0, pumpT: 0,
  };
}

export class Weapons {
  constructor(G) {
    this.G = G;
    this.slots = [makeSlot(DEFS.rifle), makeSlot(DEFS.shotgun), makeSlot(DEFS.pistol)];
    this.current = 0;
    this.switchT = 0;
    this.switchDur = 0.32;
    this.switchFrom = 0;

    this.reloading = false;
    this.reloadT = 0;
    this.reloadDur = 0;
    this.reloadKind = '';
    this.reloadShellT = 0;
    this.reloadCue = 0;

    this.bloom = 0;
    this.spread = 0;
    this.moveSpread = 0;
    this._aimT = 0;
    this.recoilHeat = 0;
    this.recoilImpulse = { pitch: 0, yaw: 0 };
    this.raiseT = 0;

    this.grenadeCook = -1;
    this.grenades = [];
    this.grenadeGeo = new THREE.SphereGeometry(0.09, 10, 8);
    this.grenadeMat = new THREE.MeshStandardMaterial({ color: 0x3a4a2a, roughness: 0.6, metalness: 0.3 });
    const gm = this._model('w_grenade');
    if (gm && gm.lods && gm.lods[0]) this.grenadeGeo = gm.lods[0];

    this.stats = { shots: 0, hits: 0, headshots: 0, kills: 0 };
    // One trigger pull can trace many rays (shotgun pellets) and a single ray
    // can pass through several bodies. Accuracy is per shot, so a pull counts
    // at most one hit no matter how many rays connect.
    this._shotHit = false;

    this._firePrev = false;
    this._reloadPrev = false;
    this._grenadePrev = false;
    this._switchPrev = null;
    this._wheelCd = 0;

    this._shotOrigin = new THREE.Vector3();
    this._shotDir = new THREE.Vector3();

    this._offDeath = G.events.on('zombieDeath', () => { this.stats.kills++; });
  }

  _model(name) {
    const m = this.G.models;
    if (!m) return null;
    if (typeof m.get === 'function') return m.get(name) || null;
    return m[name] || null;
  }

  get slot() { return this.slots[this.current]; }
  get def() { return this.slot.def; }
  get recoil() { return clamp(this.recoilHeat / 6, 0, 1); }

  // ---------------- public API ----------------
  muzzle(out) {
    const p = this.G.player;
    if (p && p.anim && typeof p.anim.muzzleWorld === 'function') {
      try { p.anim.muzzleWorld(out); return out; } catch (e) { /* fall through */ }
    }
    this._eyeOut(out);
    const yaw = (p && p.aimYaw !== undefined) ? p.aimYaw : (p ? p.yaw : 0);
    out.x += Math.sin(yaw) * 0.55 - Math.cos(yaw) * 0.16;
    out.z += Math.cos(yaw) * 0.55 + Math.sin(yaw) * 0.16;
    out.y -= 0.12;
    return out;
  }

  _eyeOut(out) {
    const p = this.G.player;
    if (p && typeof p.eye === 'function') { p.eye(out); return out; }
    out.set(p ? p.pos.x : 0, (p ? p.pos.y : 0) + 1.6, p ? p.pos.z : 0);
    return out;
  }

  switchTo(i) {
    if (i === this.current || i < 0 || i >= this.slots.length) return;
    if (!this.slots[i].owned) return;
    this.cancelReload();
    this.switchFrom = this.current;
    this.current = i;
    this.switchT = this.switchDur;
    const p = this.G.player;
    this.G.audio.play('switch', { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z, vol: 0.5, rate: 0.95 + this.G.rngFx.range(-0.05, 0.05) });
    this.G.events.emit('switch', {});
  }

  wheel(delta) {
    const n = this.slots.length;
    let i = this.current;
    const step = delta > 0 ? 1 : -1;
    for (let k = 0; k < n; k++) {
      i = (i + step + n) % n;
      if (this.slots[i].owned) { this.switchTo(i); return; }
    }
  }

  // Player asked for a slot that has no weapon yet.  Dry click + a short
  // message so the UI can show "No shotgun yet" etc.
  _denySlot(i) {
    const G = this.G, p = G.player;
    const s = this.slots[i];
    const name = s && s.name ? s.name : 'weapon';
    G.audio.play('empty', { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z, vol: 0.4 });
    G.events.emit('message', { text: 'No ' + name.toLowerCase() + ' yet', sub: '', time: 1.6 });
  }

  addAmmo(type, n) {
    n = n | 0;
    if (n <= 0) return 0;
    let s = null;
    if (type === 'ammo_rifle' || type === 'rifle') s = this.slots[0];
    else if (type === 'ammo_shell' || type === 'shell') s = this.slots[1];
    else if (type === 'ammo_pistol' || type === 'pistol') s = this.slots[2];
    if (!s) return 0;
    const before = s.reserve;
    s.reserve = Math.min(s.reserveMax, s.reserve + n);
    return s.reserve - before;
  }

  give(id) {
    id = String(id || '');
    if (id.slice(0, 2) === 'w_') id = id.slice(2);
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.id !== id) continue;
      s.owned = true;
      if (s.mag <= 0) s.mag = s.magSize;
      if (s.reserve <= 0) s.reserve = s.def.reserveStart || 0;
      return;
    }
  }

  grenade() {
    const G = this.G, inv = G.inventory, p = G.player;
    if (this.grenadeCook >= 0) return;
    if (p.mode === 'dead' || G.state === 'dead') return;
    if (!inv || inv.grenades <= 0) {
      G.audio.play('empty', { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z, vol: 0.4 });
      return;
    }
    this.grenadeCook = 0;
  }

  getState() {
    const s = this.slot;
    return {
      name: s.name, id: s.id, mag: s.mag, magSize: s.magSize, reserve: s.reserve,
      owned: s.owned, reloading: this.reloading, reloadT: this.reloadT,
      reloadDur: this.reloadDur, reloadKind: this.reloadKind, spread: this.spread,
      switchT: this.switchT, current: this.current,
      slots: this.slots.map((x) => ({ id: x.id, owned: x.owned, mag: x.mag, magSize: x.magSize, reserve: x.reserve })),
    };
  }

  // ---------------- update ----------------
  update(dt, intent) {
    const G = this.G, p = G.player;
    intent = intent || {};

    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.cooldown > 0) s.cooldown -= dt;
      if (s.pumpT > 0) s.pumpT -= dt;
    }
    if (this.switchT > 0) this.switchT -= dt;

    const def = this.def;
    const aimT = p.aiming ? 1 : 0;
    this._aimT = aimT;
    // Bloom bleeds off at the aiming rate while the sights are up, so a
    // burst never leaves the cone wide open for long.
    const recover = lerp(def.bloomRecover, def.bloomRecoverAim, aimT);
    this.bloom = damp(this.bloom, 0, recover, dt);
    // Movement penalty: a fraction of the planar speed, hard capped per
    // weapon and per stance. Standing still is always exactly 0.
    const msDef = lerp(def.moveSpread, def.moveSpreadAim, aimT);
    const speed = Math.hypot(p.vel.x, p.vel.z);
    const msWant = clamp(speed * 0.075, 0, msDef);
    this.moveSpread = damp(this.moveSpread, msWant, 9, dt);
    this.recoilImpulse.pitch = damp(this.recoilImpulse.pitch, 0, 9, dt);
    this.recoilImpulse.yaw = damp(this.recoilImpulse.yaw, 0, 9, dt);
    this.recoilHeat = damp(this.recoilHeat, 0, 2.2, dt);

    const busy = p.mode === 'climb' || p.mode === 'dead' || p.sprinting || p.grabbedBy;
    if (!busy && this.switchT <= 0) this.raiseT = Math.min(0.3, this.raiseT + dt);
    else this.raiseT = 0;

    this._updateReload(dt);
    if (this.reloading && (p.sprinting || p.mode === 'climb')) this.cancelReload();

    // switch / wheel
    if (intent.wheel) {
      this._wheelCd -= dt;
      if (this._wheelCd <= 0) { this.wheel(intent.wheel); this._wheelCd = 0.18; }
    } else this._wheelCd = 0;

    // Direct slot selection.  `intent.switch` (number or boolean) is the
    // legacy spelling; `intent.slot` is the one Input publishes (-1 when
    // nothing was pressed, 0..2 for a digit key).  Both go through the same
    // edge check so holding the key does not re-trigger.
    let sw = intent.switch;
    if ((sw === undefined || sw === null) && typeof intent.slot === 'number' && intent.slot >= 0) {
      sw = intent.slot | 0;
    }
    if (sw !== undefined && sw !== null) {
      if (typeof sw === 'number') {
        const idx = sw | 0;
        if (idx !== this._switchPrev) {
          this._switchPrev = idx;
          if (idx >= 0 && idx < this.slots.length) {
            if (this.slots[idx].owned) this.switchTo(idx);
            else this._denySlot(idx);
          }
        }
      } else if (sw && !this._switchPrev) this.wheel(1);
      else if (!sw) this._switchPrev = null;
    } else this._switchPrev = null;

    // reload — level field, edge-triggered internally.
    const rl = !!intent.reload;
    if (rl && !this._reloadPrev) this.startReload();
    this._reloadPrev = rl;

    // grenade cook / throw
    this._updateGrenade(dt, intent);

    // fire — `fire` is the level, `firePressed` is the one-shot edge.  The
    // semi-auto weapons need the edge; the rifle only needs the level.
    const wantFire = !!intent.fire || !!intent.firePressed;
    const edge = !!intent.firePressed || (wantFire && !this._firePrev);
    this._firePrev = wantFire;
    if (wantFire) this._tryFire(edge);

    this._updateGrenades(dt);

    this.spread = this._spreadDeg(def, aimT);
  }

  // Total cone in degrees, clamped to the weapon's stance ceiling.
  _spreadDeg(def, aimT) {
    const base = lerp(def.spreadHip, def.spreadAim, aimT);
    const cap = (aimT ? SPREAD_CAP_AIM : SPREAD_CAP_HIP)[def.id];
    const total = base + this.bloom + this.moveSpread;
    return cap !== undefined ? Math.min(total, cap) : total;
  }

  _tryFire(edge) {
    const G = this.G, p = G.player, s = this.slot, def = s.def;
    if (p.mode === 'dead' || G.state === 'dead') return;
    if (this.switchT > 0) return;
    if (this.grenadeCook >= 0) return;
    if (p.mode === 'climb') return;
    // While grabbed the player may still fire the pistol (slot 2).
    if (p.grabbedBy && this.current !== 2) return;
    if (p.staggerT > 0) return;
    if (p.sprinting && this.raiseT < 0.22) return;
    if (this.reloading) {
      if (def.id === 'shotgun' && s.mag > 0) this.cancelReload();
      else return;
    }
    if (s.cooldown > 0) return;
    if (def.pump && s.pumpT > 0) return;
    if (s.mag <= 0) {
      if (edge || def.auto) {
        G.audio.play('empty', { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z, vol: 0.5 });
        s.cooldown = 0.25;
        this.startReload();
      }
      return;
    }
    if (!def.auto && !edge) return;
    this._fire();
  }

  _spreadRad(def) {
    const p = this.G.player;
    const aimT = p.aiming ? 1 : 0;
    // While the assist has a target locked the cone tightens: the player is
    // being steered onto the enemy, so the bloom must not throw the rounds
    // back off of him.
    const assist = p.assistTarget ? 0.3 : 1;
    return this._spreadDeg(def, aimT) * DEG * assist;
  }

  _aimDir() {
    const G = this.G, p = G.player;
    this._eyeOut(_eye);
    const tgt = (G.camCtl && typeof G.camCtl.target === 'function') ? G.camCtl.target() : null;
    if (tgt) _target.copy(tgt);
    else {
      const yaw = p.aimYaw !== undefined ? p.aimYaw : p.yaw;
      const pitch = p.aimPitch !== undefined ? p.aimPitch : 0;
      _target.set(
        _eye.x + Math.sin(yaw) * Math.cos(pitch) * 50,
        _eye.y + Math.sin(pitch) * 50,
        _eye.z + Math.cos(yaw) * Math.cos(pitch) * 50
      );
    }
    this.muzzle(_muzzle);
    _origin.copy(_muzzle);
    _dir.subVectors(_target, _muzzle);
    let len = _dir.length();
    if (len < 1e-4) { _dir.set(0, 0, 1); len = 1; }
    _dir.multiplyScalar(1 / len);

    let useEye = false;
    const dmx = _muzzle.x - _eye.x, dmy = _muzzle.y - _eye.y, dmz = _muzzle.z - _eye.z;
    const dml = Math.sqrt(dmx * dmx + dmy * dmy + dmz * dmz);
    if (dml > 0.05) {
      const hit = G.physics.raycast(_eye.x, _eye.y, _eye.z, dmx / dml, dmy / dml, dmz / dml, dml + 0.08);
      if (hit) useEye = true;
    } else useEye = true;
    if (!useEye) {
      const hit2 = G.physics.raycast(_muzzle.x, _muzzle.y, _muzzle.z, _dir.x, _dir.y, _dir.z, 0.3);
      if (hit2) useEye = true;
    }
    if (useEye) {
      _origin.copy(_eye);
      _dir.subVectors(_target, _eye);
      const l2 = _dir.length() || 1;
      _dir.multiplyScalar(1 / l2);
    }
    this._shotOrigin.copy(_origin);
    this._shotDir.copy(_dir);
  }

  _spreadDir(bx, by, bz, spreadRad, out) {
    const G = this.G;
    _sDir.set(bx, by, bz);
    _sRight.crossVectors(_sDir, UP);
    if (_sRight.lengthSq() < 1e-8) _sRight.set(1, 0, 0); else _sRight.normalize();
    _sUp.crossVectors(_sRight, _sDir).normalize();
    let sx = G.rng.gauss(); if (sx > 2.5) sx = 2.5; else if (sx < -2.5) sx = -2.5;
    let sy = G.rng.gauss(); if (sy > 2.5) sy = 2.5; else if (sy < -2.5) sy = -2.5;
    out.copy(_sDir).addScaledVector(_sRight, sx * spreadRad).addScaledVector(_sUp, sy * spreadRad).normalize();
  }

  _ejectShell(def, ox, oy, oz) {
    const G = this.G, p = G.player;
    const yaw = p.aimYaw !== undefined ? p.aimYaw : p.yaw;
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    _shellPos.set(ox + rx * 0.12, oy + 0.05, oz + rz * 0.12);
    _shellVel.set(
      rx * 1.8 + G.rngFx.range(-0.3, 0.3),
      1.4 + G.rngFx.range(-0.2, 0.2),
      rz * 1.8 + G.rngFx.range(-0.3, 0.3)
    );
    G.fx.shell(_shellPos.x, _shellPos.y, _shellPos.z, _shellVel.x, _shellVel.y, _shellVel.z, def.shellKind);
  }

  _fire() {
    const G = this.G, s = this.slot, def = s.def;
    s.mag--;
    s.cooldown = def.auto ? (60 / def.rpm) : (def.semiRate ? 1 / def.semiRate : 0.2);
    if (def.pump) s.pumpT = def.pump;
    this.stats.shots++;
    // Aiming bloom is a fraction of the hip value, so a sustained burst
    // converges on the tight ADS cone instead of spraying.
    const aimT = this.G.player.aiming ? 1 : 0;
    const perShot = lerp(def.bloomPerShot, def.bloomPerShotAim, aimT);
    const bloomCap = lerp(def.bloomMax, def.bloomMaxAim, aimT);
    this.bloom = Math.min(bloomCap, this.bloom + perShot);
    this.recoilHeat = Math.min(6, this.recoilHeat + 1);

    const rp = def.recoilPitch * (1 + this.recoilHeat * 0.12) * G.rng.range(0.85, 1.15);
    const ry = def.recoilYaw * G.rng.range(-1, 1) * (1 + this.recoilHeat * 0.1);
    this.recoilImpulse.pitch += rp;
    this.recoilImpulse.yaw += ry;
    if (G.camCtl && typeof G.camCtl.kick === 'function') {
      G.camCtl.kick(def.kickPitch * G.rng.range(0.85, 1.15), def.kickYaw * G.rng.range(-1, 1));
    }

    this._aimDir();
    const ox = this._shotOrigin.x, oy = this._shotOrigin.y, oz = this._shotOrigin.z;
    const bx = this._shotDir.x, by = this._shotDir.y, bz = this._shotDir.z;
    const rad = this._spreadRad(def);

    this._spreadDir(bx, by, bz, rad, _spreadOut);
    G.fx.muzzle(ox, oy, oz, _spreadOut.x, _spreadOut.y, _spreadOut.z, def.id);
    G.audio.play(def.id, { x: ox, y: oy, z: oz, vol: 1, rate: 0.94 + G.rngFx.range(-0.06, 0.06) });
    G.events.emit('shot', { x: ox, y: oy, z: oz, dx: _spreadOut.x, dy: _spreadOut.y, dz: _spreadOut.z, weapon: def.id });
    this._noise(ox, oz, def.id === 'rifle' ? 45 : def.id === 'shotgun' ? 50 : 30);
    this._ejectShell(def, ox, oy, oz);

    // Reset the per-shot hit flag before any pellet is traced: every ray of
    // this pull shares it, so stats.hits can never exceed stats.shots.
    this._shotHit = false;

    if (def.pellets) {
      for (let i = 0; i < def.pellets; i++) {
        this._spreadDir(bx, by, bz, rad, _spreadOut);
        const tr = (i === 0 && (this.stats.shots % 2 === 0));
        this._fireRay(ox, oy, oz, _spreadOut.x, _spreadOut.y, _spreadOut.z, def.dmg, def.range, def, tr);
      }
    } else {
      this._spreadDir(bx, by, bz, rad, _spreadOut);
      const tr = def.id === 'rifle' ? (this.stats.shots % 2 === 0) : true;
      this._fireRay(ox, oy, oz, _spreadOut.x, _spreadOut.y, _spreadOut.z, def.dmg, def.range, def, tr);
    }
  }

  _noise(x, z, r) {
    this.G.events.emit('noise', { x: x, z: z, r: r });
  }

  _isThin(mat, tag) {
    if (mat === 'glass' || mat === 'wood') return true;
    if (typeof tag === 'string') {
      if (tag === 'glass' || tag === 'pane' || tag === 'window' || tag === 'barricade' || tag === 'wood') return true;
    }
    const props = this.G.props;
    if (props && typeof props.isThin === 'function' && props.isThin(tag)) return true;
    return false;
  }

  _impactSound(mat, x, y, z) {
    const G = this.G;
    let name = 'impact_concrete';
    if (mat === 'metal') name = 'impact_metal';
    else if (mat === 'wood') name = 'impact_wood';
    else if (mat === 'glass') name = 'impact_glass';
    else if (mat === 'flesh') name = 'impact_flesh';
    G.audio.play(name, { x: x, y: y, z: z, vol: 0.35, rate: 0.92 + G.rngFx.range(-0.08, 0.08) });
  }

  _fireRay(ox, oy, oz, dx, dy, dz, dmg, range, def, doTracer) {
    const G = this.G;
    let px = ox, py = oy, pz = oz;
    let remaining = range;
    let penThin = 2;
    let bodyPen = false;
    let skipZ = null;
    let skipB = null;
    const startX = ox, startY = oy, startZ = oz;

    for (let iter = 0; iter < 8; iter++) {
      let phys = G.physics.raycast(px, py, pz, dx, dy, dz, remaining);
      let zom = G.zombies ? G.zombies.raycast(px, py, pz, dx, dy, dz, remaining) : null;
      if (zom && zom.z === skipZ) zom = null;
      let boss = (G.boss && G.boss.active && typeof G.boss.raycast === 'function') ? G.boss.raycast(px, py, pz, dx, dy, dz, remaining) : null;
      if (boss && boss === skipB) boss = null;

      let best = null, bestT = Infinity, kind = 0;
      if (phys && phys.t < bestT) { bestT = phys.t; best = phys; kind = 1; }
      if (zom && zom.t < bestT) { bestT = zom.t; best = zom; kind = 2; }
      if (boss && boss.t < bestT) { bestT = boss.t; best = boss; kind = 3; }

      if (!best) {
        if (doTracer) G.fx.tracer(startX, startY, startZ, px + dx * remaining, py + dy * remaining, pz + dz * remaining);
        break;
      }
      const hx = px + dx * bestT, hy = py + dy * bestT, hz = pz + dz * bestT;

      if (kind === 2) {
        const z = best.z;
        const part = best.part;
        const headshot = (part === 'head');
        const mult = headshot ? 2.2 : (part === 'arm' || part === 'leg' || part === 'limb' ? 0.8 : 1.0);
        _hitDir.set(dx, dy, dz);
        z.hit(dmg * mult, part, _hitDir, hx, hy, hz);
        G.fx.blood(hx, hy, hz, dx, dy, dz, headshot ? 1.4 : 1.0);
        // First connecting ray of this pull counts the shot as a hit; further
        // pellets and the pierced body behind it do not.
        if (!this._shotHit) { this._shotHit = true; this.stats.hits++; }
        if (headshot) this.stats.headshots++;
        if (!bodyPen) {
          bodyPen = true;
          skipZ = z;
          dmg *= 0.6;
          px = hx + dx * 0.06; py = hy + dy * 0.06; pz = hz + dz * 0.06;
          remaining -= bestT + 0.06;
          if (remaining <= 0) break;
          continue;
        }
        if (doTracer) G.fx.tracer(startX, startY, startZ, hx, hy, hz);
        break;
      } else if (kind === 3) {
        const part = best.part || 'body';
        const mult = part === 'head' ? 1.5 : 1.0;
        _hitDir.set(dx, dy, dz);
        G.boss.hit(dmg * mult, part, _hitDir, hx, hy, hz);
        G.fx.blood(hx, hy, hz, dx, dy, dz, 1.2);
        if (!this._shotHit) { this._shotHit = true; this.stats.hits++; }
        if (doTracer) G.fx.tracer(startX, startY, startZ, hx, hy, hz);
        break;
      } else {
        const mat = best.mat || 'concrete';
        const tag = best.tag;
        if (penThin > 0 && this._isThin(mat, tag)) {
          penThin--;
          dmg *= 0.85;
          if (tag !== undefined && tag !== null && G.props) G.props.damage(tag, dmg * 0.5, hx, hy, hz, dx, dy, dz);
          G.fx.impact(mat, hx, hy, hz, best.nx, best.ny, best.nz);
          px = hx + dx * 0.05; py = hy + dy * 0.05; pz = hz + dz * 0.05;
          remaining -= bestT + 0.05;
          if (remaining <= 0) break;
          continue;
        }
        G.fx.impact(mat, hx, hy, hz, best.nx, best.ny, best.nz);
        this._impactSound(mat, hx, hy, hz);
        if (tag !== undefined && tag !== null && G.props) G.props.damage(tag, dmg, hx, hy, hz, dx, dy, dz);
        if ((mat === 'concrete' || mat === 'metal') && G.rng.chance(0.12)) {
          G.audio.play('ricochet', { x: hx, y: hy, z: hz, vol: 0.5, rate: 0.9 + G.rngFx.range(-0.1, 0.1) });
        }
        if (doTracer) G.fx.tracer(startX, startY, startZ, hx, hy, hz);
        break;
      }
    }
  }

  // ---------------- reload ----------------
  startReload() {
    const G = this.G, s = this.slot, def = s.def, p = G.player;
    if (this.reloading || this.switchT > 0) return;
    if (s.mag >= s.magSize || s.reserve <= 0) return;
    if (p.mode === 'climb' || p.mode === 'dead') return;
    this.reloading = true;
    this.reloadT = 0;
    if (def.id === 'shotgun') {
      this.reloadKind = 'shell';
      this.reloadDur = 0;
      this.reloadShellT = 0;
      this.reloadCue = 0;
      G.audio.play('reload_out', { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z, vol: 0.5, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
    } else {
      this.reloadKind = (s.mag === 0) ? 'empty' : 'tactical';
      this.reloadDur = this.reloadKind === 'empty' ? def.reloadEmpty : def.reloadTactical;
      this.reloadCue = 0;
      G.audio.play('reload_out', { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z, vol: 0.6, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
    }
    G.events.emit('reload', {});
  }

  cancelReload() {
    this.reloading = false;
    this.reloadT = 0;
    this.reloadShellT = 0;
  }

  _updateReload(dt) {
    if (!this.reloading) return;
    const G = this.G, s = this.slot, def = s.def, p = G.player;
    this.reloadT += dt;
    if (this.reloadKind === 'shell') {
      this.reloadShellT += dt;
      if (this.reloadShellT >= def.reloadShell) {
        this.reloadShellT -= def.reloadShell;
        if (s.mag < s.magSize && s.reserve > 0) {
          s.mag++; s.reserve--;
          G.audio.play('reload_in', { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z, vol: 0.5, rate: 0.9 + G.rngFx.range(-0.06, 0.06) });
        }
        if (s.mag >= s.magSize || s.reserve <= 0) this.reloading = false;
      }
    } else {
      if (this.reloadCue === 0 && this.reloadT >= this.reloadDur * 0.45) {
        this.reloadCue = 1;
        G.audio.play('reload_in', { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z, vol: 0.6, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
      }
      if (this.reloadT >= this.reloadDur) {
        const need = s.magSize - s.mag;
        const take = Math.min(need, s.reserve);
        s.mag += take; s.reserve -= take;
        this.reloading = false;
        this.reloadT = 0;
      }
    }
  }

  // ---------------- grenades ----------------
  _updateGrenade(dt, intent) {
    const pressed = !!intent.grenade;
    const edge = pressed && !this._grenadePrev;
    const release = !pressed && this._grenadePrev;
    this._grenadePrev = pressed;
    if (edge) this.grenade();
    if (this.grenadeCook >= 0) {
      this.grenadeCook += dt;
      if (this.grenadeCook >= 0.7 || release) this._throwGrenade();
    }
  }

  // Exposed so the player can forward the one-shot `grenade` edge flag
  // without double-cooking when the level field is also held.
  grenadeEdge() { this.grenade(); }

  _throwGrenade() {
    const G = this.G, inv = G.inventory, p = G.player;
    const cook = this.grenadeCook;
    this.grenadeCook = -1;
    if (!inv || inv.grenades <= 0) return;
    inv.grenades--;
    const yaw = p.aimYaw !== undefined ? p.aimYaw : p.yaw;
    const pitch = p.aimPitch !== undefined ? p.aimPitch : 0;
    const fx = Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = Math.cos(yaw) * Math.cos(pitch);
    this._eyeOut(_eye);
    _gPos.set(_eye.x + fx * 0.35, _eye.y - 0.15, _eye.z + fz * 0.35);
    const speed = 13 + cook * 4;
    _gVel.set(fx * speed, fy * speed + 2.2, fz * speed);
    this._spawnGrenade(_gPos, _gVel);
    G.audio.play('switch', { x: _gPos.x, y: _gPos.y, z: _gPos.z, vol: 0.4, rate: 0.8 });
  }

  _spawnGrenade(pos, vel) {
    const G = this.G;
    const mesh = new THREE.Mesh(this.grenadeGeo, this.grenadeMat);
    mesh.position.copy(pos);
    mesh.castShadow = true;
    if (G.scene) G.scene.add(mesh);
    this.grenades.push({
      pos: new THREE.Vector3(pos.x, pos.y, pos.z),
      vel: new THREE.Vector3(vel.x, vel.y, vel.z),
      fuse: 2.6, mesh: mesh, spin: 6 + G.rngFx.range(-2, 2),
    });
  }

  _updateGrenades(dt) {
    const G = this.G;
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.fuse -= dt;
      g.vel.y -= 9.81 * dt;
      g.pos.addScaledVector(g.vel, dt);
      const touched = G.physics.pushSphere(g.pos, 0.12);
      if (touched) {
        const n = G.physics.n;
        const vn = g.vel.x * n.x + g.vel.y * n.y + g.vel.z * n.z;
        if (vn < 0) {
          const rest = 0.35;
          g.vel.x -= (1 + rest) * vn * n.x;
          g.vel.y -= (1 + rest) * vn * n.y;
          g.vel.z -= (1 + rest) * vn * n.z;
          g.vel.multiplyScalar(0.75);
          if (g.vel.lengthSq() < 0.4) g.vel.set(0, 0, 0);
        }
      }
      if (g.mesh) {
        g.mesh.position.copy(g.pos);
        g.mesh.rotation.x += dt * g.spin;
        g.mesh.rotation.z += dt * g.spin * 0.7;
      }
      if (g.fuse <= 0) {
        this._explode(g.pos.x, g.pos.y, g.pos.z, 6, 260);
        if (g.mesh && G.scene) G.scene.remove(g.mesh);
        this.grenades.splice(i, 1);
      }
    }
  }

  _explode(x, y, z, r, dmg) {
    const G = this.G;
    G.fx.explosion(x, y, z, r * 0.5);
    G.audio.play('explosion', { x: x, y: y, z: z, vol: 1, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
    G.events.emit('explosion', { x: x, y: y, z: z, r: r });
    if (G.zombies) G.zombies.explode(x, y, z, r, dmg);
    if (G.boss && G.boss.active && G.boss.pos) {
      const d = Math.hypot(G.boss.pos.x - x, G.boss.pos.y - y, G.boss.pos.z - z);
      if (d < r) {
        const f = 1 - (d / r) * 0.6;
        _hitDir.set(0, 1, 0);
        G.boss.hit(dmg * f, 'body', _hitDir, x, y, z);
      }
    }
    if (G.props && typeof G.props.explode === 'function') G.props.explode(x, y, z, r, dmg);
    const p = G.player;
    if (p && p.mode !== 'dead') {
      this._eyeOut(_eye);
      const d = Math.hypot(_eye.x - x, _eye.y - y, _eye.z - z);
      if (d < r) {
        const f = 1 - (d / r) * 0.7;
        p.damage(dmg * f * 0.6, x, z, 'explosion');
      }
    }
    if (G.camCtl && typeof G.camCtl.kick === 'function') G.camCtl.kick(0.02, 0);
  }

  // ---------------- checkpoint ----------------
  snapshot() {
    return {
      current: this.current,
      slots: this.slots.map((s) => ({ mag: s.mag, reserve: s.reserve, owned: s.owned })),
      stats: { shots: this.stats.shots, hits: this.stats.hits, headshots: this.stats.headshots, kills: this.stats.kills },
      _shotHit: this._shotHit,
      bloom: this.bloom,
      moveSpread: this.moveSpread,
    };
  }

  restore(s) {
    if (!s) return;
    this.current = s.current | 0;
    for (let i = 0; i < this.slots.length; i++) {
      const a = s.slots[i];
      if (a) { this.slots[i].mag = a.mag; this.slots[i].reserve = a.reserve; this.slots[i].owned = a.owned; }
    }
    if (s.stats) { this.stats.shots = s.stats.shots; this.stats.hits = s.stats.hits; this.stats.headshots = s.stats.headshots; this.stats.kills = s.stats.kills; }
    // Older checkpoints have no _shotHit field; default to "shot resolved".
    this._shotHit = !!s._shotHit;
    this.bloom = s.bloom || 0;
    this.moveSpread = s.moveSpread || 0;
    this.reloading = false;
    this.switchT = 0;
    this.grenadeCook = -1;
    for (let i = 0; i < this.grenades.length; i++) {
      if (this.grenades[i].mesh && this.G.scene) this.G.scene.remove(this.grenades[i].mesh);
    }
    this.grenades.length = 0;
  }

  dispose() {
    if (this._offDeath) this._offDeath();
  }
}
