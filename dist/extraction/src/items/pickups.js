// pickups.js — LAST EXTRACTION
// Baked-model pickups with a subtle rim glint, auto ammo pickup, prompts,
// need-based zombie drops, toast events, checkpoint snapshot.

import * as THREE from '../../vendor/three.module.js';
import { clamp } from '../core/math.js';

function makeGlowTexture () {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(190,225,255,0.85)');
    g.addColorStop(0.25, 'rgba(150,205,255,0.32)');
    g.addColorStop(1, 'rgba(120,180,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

const PICKUP_DEFS = {
  medkit: { model: 'p_medkit', label: 'Medkit', auto: false, prompt: 'Take medkit', kind: 'medkit' },
  ammo_rifle: { model: 'p_ammo', label: 'Rifle ammo', auto: true, kind: 'ammo', ammo: 'ammo_rifle', n: 30 },
  ammo_shell: { model: 'p_ammo', label: 'Shells', auto: true, kind: 'ammo', ammo: 'ammo_shell', n: 6 },
  ammo_pistol: { model: 'p_ammo', label: 'Pistol ammo', auto: true, kind: 'ammo', ammo: 'ammo_pistol', n: 24 },
  shotgun: { model: 'w_shotgun', label: 'Shotgun', auto: false, prompt: 'Take shotgun', kind: 'weapon', weapon: 1 },
  grenade: { model: 'w_grenade', label: 'Grenade', auto: false, prompt: 'Take grenade', kind: 'grenade', n: 1 },
  guncase: { model: 'p_guncase', label: 'Gun case', auto: false, prompt: 'Open gun case', kind: 'guncase' },
};

function modelMaterial(G, model) {
  const gfx = G.gfx;
  if (!gfx || !gfx.surface) return null;
  if (typeof gfx.surface.get !== 'function') return null;
  return gfx.surface.get({ skinned: false });
}

export class Pickups {
  constructor(G) {
    this.G = G;
    this.list = [];
    this.prompt = null;
    this.group = new THREE.Object3D();
    this.group.name = 'pickups';
    if (G.scene) G.scene.add(this.group);

    this.matModel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.08 });
    this.rimGeo = new THREE.RingGeometry(0.27, 0.31, 24);
    this.rimGeo.rotateX(-Math.PI / 2);
    this.glowGeo = new THREE.PlaneGeometry(1.15, 1.15);
    this.glowGeo.rotateX(-Math.PI / 2);
    this.glowTex = makeGlowTexture();

    this._offDeath = G.events.on('zombieDeath', (e) => this._onZombieDeath(e));

    this._buildFromLevel();
  }

  _model(name) {
    const m = this.G.models;
    if (!m) return null;
    if (typeof m.get === 'function') return m.get(name) || null;
    return m[name] || null;
  }

  _groundAt(x, z) {
    const G = this.G;
    let y = G.physics.ground(x, z);
    const sy = G.physics.supportY(x, z, y + 0.6, 0.25);
    if (sy > y) y = sy;
    return y;
  }

  _buildFromLevel() {
    const L = this.G.level;
    if (!L || !L.pickups) return;
    for (let i = 0; i < L.pickups.length; i++) {
      const p = L.pickups[i];
      if (!PICKUP_DEFS[p.type]) continue;
      const y = (p.y !== undefined) ? p.y : this._groundAt(p.x, p.z);
      this._spawn(p.type, p.x, y, p.z, { yaw: p.yaw || 0, dynamic: false });
    }
  }

  _spawn(type, x, y, z, opts) {
    opts = opts || {};
    const G = this.G;
    const def = PICKUP_DEFS[type];
    if (!def) return null;
    const model = this._model(def.model);
    let mesh;
    if (model && model.lods && model.lods[0]) {
      let mat = modelMaterial(G, model) || this.matModel;
      mesh = new THREE.Mesh(model.lods[0], mat);
    } else {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), this.matModel);
      mesh.position.y = 0.15;
    }
    mesh.position.set(x, y, z);
    mesh.rotation.y = opts.yaw || 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    const rimMat = new THREE.MeshBasicMaterial({
      color: 0x9fd8ff, transparent: true, opacity: 0.08,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
      side: THREE.DoubleSide, toneMapped: false,
    });
    const glint = new THREE.Mesh(this.rimGeo, rimMat);
    glint.position.set(x, y + 0.035, z);
    this.group.add(glint);
    const glowMat = new THREE.MeshBasicMaterial({
      map: this.glowTex, color: 0x9fd8ff, transparent: true, opacity: 0.06,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
      side: THREE.DoubleSide, toneMapped: false,
    });
    const glow = new THREE.Mesh(this.glowGeo, glowMat);
    glow.position.set(x, y + 0.025, z);
    this.group.add(glow);

    const e = {
      type: type, def: def, x: x, y: y, z: z, yaw: opts.yaw || 0,
      mesh: mesh, glint: glint, glow: glow, taken: false,
      phase: (this.list.length * 1.37) % 6.283,
      dynamic: !!opts.dynamic,
      n: opts.n || def.n || 1,
      label: def.prompt || def.label || type,
      r: 1.9,
    };
    e.fn = () => this._collect(e);
    this.list.push(e);
    return e;
  }

  // Called by props (gun case) and zombie drops.
  dropItem(type, x, y, z, n) {
    return this._spawn(type, x, y, z, { yaw: this.G.rng.range(0, 6.283), dynamic: true, n: n });
  }

  spawnDrop(type, x, y, z, n) { return this.dropItem(type, x, y, z, n); }

  _remove(e) {
    if (e.mesh) this.group.remove(e.mesh);
    if (e.glint) { this.group.remove(e.glint); if (e.glint.material) e.glint.material.dispose(); }
    if (e.glow) { this.group.remove(e.glow); if (e.glow.material) e.glow.material.dispose(); }
    const i = this.list.indexOf(e);
    if (i >= 0) this.list.splice(i, 1);
  }

  _onZombieDeath(ev) {
    const z = ev && ev.z;
    if (!z || !z.pos) return;
    this._dropFromZombie(z);
  }

  _dropFromZombie(z) {
    const G = this.G, p = G.player;
    const x = z.pos.x, zz = z.pos.z;
    const y = G.physics.ground(x, zz);
    const w = G.weapons;
    // The rifle is the default weapon: its reserve is what the run lives on,
    // so it is the one that must never dry up.  Below 90 reserve rounds a
    // magazine lands 30 % of the time; below 30 it lands every time.
    const rifleReserve = w ? w.slots[0].reserve : 999;
    const rifleAmmo = w ? (w.slots[0].mag + w.slots[0].reserve) : 999;
    const shellAmmo = w ? (w.slots[1].mag + w.slots[1].reserve) : 999;
    const lowHp = p && p.hp < 45;
    const r = G.rng.next();
    let type = null, n = 0;
    if (lowHp && r < 0.14) { type = 'medkit'; n = 1; }
    else if (rifleReserve < 30) { type = 'ammo_rifle'; n = 30; }
    else if (rifleReserve < 90 && r < 0.30) { type = 'ammo_rifle'; n = 30; }
    else if (w && w.slots[1].owned && shellAmmo < 14 && r < 0.45) { type = 'ammo_shell'; n = 6; }
    else if (rifleAmmo < 70 && r < 0.62) { type = 'ammo_rifle'; n = 30; }
    else if (r < 0.74) { type = 'ammo_pistol'; n = 24; }
    else if (r < 0.78) { type = 'grenade'; n = 1; }
    if (!type) return;
    this._spawn(type,
      x + G.rng.range(-0.4, 0.4), y,
      zz + G.rng.range(-0.4, 0.4),
      { yaw: G.rng.range(0, 6.283), dynamic: true, n: n });
  }

  _collect(e) {
    if (!e || e.taken) return;
    const G = this.G;
    e.taken = true;
    if (e.mesh) e.mesh.visible = false;
    if (e.glint) e.glint.visible = false;
    if (e.glow) e.glow.visible = false;
    const def = e.def;
    let n = e.n || def.n || 1;
    const label = def.label;
    if (def.kind === 'ammo') {
      n = G.weapons.addAmmo(def.ammo, n);
    } else if (def.kind === 'medkit') {
      n = G.inventory.add('medkit', 1);
    } else if (def.kind === 'grenade') {
      n = G.inventory.add('grenade', 1);
    } else if (def.kind === 'weapon') {
      G.weapons.slots[def.weapon].owned = true;
      G.weapons.addAmmo('ammo_shell', 6);
      n = 1;
    } else if (def.kind === 'guncase') {
      G.weapons.addAmmo('ammo_rifle', 60);
      G.inventory.add('grenade', 1);
      n = 1;
    }
    G.audio.play('pickup', { x: e.x, y: e.y, z: e.z, vol: 0.6, rate: 0.95 + G.rngFx.range(-0.05, 0.05) });
    G.events.emit('pickup', { type: e.type, n: n, label: label });
    G.events.emit('message', { text: label, sub: n > 1 ? ('+' + n) : '', time: 2 });
    this.prompt = null;
  }

  update(dt) {
    const G = this.G, p = G.player;
    const t = G.time;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (e.taken || !e.glint) continue;
      const k = 0.5 + 0.5 * Math.sin(t * 2.2 + e.phase);
      e.glint.material.opacity = 0.035 + 0.085 * k;
      const s = 0.85 + 0.20 * k;
      e.glint.scale.set(s, s, s);
      if (e.glow) {
        e.glow.material.opacity = 0.025 + 0.075 * k;
        const gs = 0.90 + 0.16 * k;
        e.glow.scale.set(gs, gs, gs);
      }
    }
    if (G.state !== 'play' || !p || p.mode === 'dead') {
      this.prompt = null;
      return;
    }
    let best = null, bestD = Infinity;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (e.taken) continue;
      const dx = p.pos.x - e.x, dz = p.pos.z - e.z;
      const d2 = dx * dx + dz * dz;
      const dy = Math.abs((p.pos.y + 0.9) - e.y);
      if (dy > 2.2) continue;
      if (e.def.auto) {
        if (d2 < 1.1 * 1.1) this._collect(e);
      } else if (d2 < 1.9 * 1.9 && d2 < bestD) {
        bestD = d2; best = e;
      }
    }
    this.prompt = best ? { label: best.def.prompt || ('Take ' + best.def.label), x: best.x, y: best.y, z: best.z, fn: () => this._collect(best) } : null;
  }

  snapshot() {
    const taken = [];
    const drops = [];
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (e.dynamic) {
        if (!e.taken) drops.push({ type: e.type, x: e.x, y: e.y, z: e.z, yaw: e.yaw, n: e.n });
      } else {
        taken.push(e.taken ? 1 : 0);
      }
    }
    return { taken: taken, drops: drops };
  }

  restore(s) {
    if (!s) return;
    for (let i = this.list.length - 1; i >= 0; i--) {
      if (this.list[i].dynamic) this._remove(this.list[i]);
    }
    let k = 0;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (e.dynamic) continue;
      const tk = !!s.taken[k]; k++;
      e.taken = tk;
      if (e.mesh) e.mesh.visible = !tk;
      if (e.glint) e.glint.visible = !tk;
      if (e.glow) e.glow.visible = !tk;
    }
    const drops = s.drops || [];
    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      this._spawn(d.type, d.x, d.y, d.z, { yaw: d.yaw || 0, dynamic: true, n: d.n });
    }
    this.prompt = null;
  }

  dispose() {
    if (this._offDeath) this._offDeath();
    if (this.glowTex) this.glowTex.dispose();
  }
}
