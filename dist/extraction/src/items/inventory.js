// inventory.js — LAST EXTRACTION
// Medkits / grenades / generic item counts with checkpoint snapshot.

import { clamp } from '../core/math.js';

export class Inventory {
  constructor(G) {
    this.G = G;
    this.maxMedkits = 4;
    this.maxGrenades = 4;
    this.medkits = 1;
    this.grenades = 1;
    this.items = new Map();
  }

  count(type) {
    if (type === 'medkit') return this.medkits;
    if (type === 'grenade') return this.grenades;
    return this.items.get(type) || 0;
  }

  has(type) { return this.count(type) > 0; }

  add(type, n) {
    n = n | 0;
    if (n <= 0) return 0;
    if (type === 'medkit') {
      const before = this.medkits;
      this.medkits = Math.min(this.maxMedkits, this.medkits + n);
      return this.medkits - before;
    }
    if (type === 'grenade') {
      const before = this.grenades;
      this.grenades = Math.min(this.maxGrenades, this.grenades + n);
      return this.grenades - before;
    }
    const c = (this.items.get(type) || 0) + n;
    this.items.set(type, c);
    return n;
  }

  remove(type, n) {
    n = n | 0;
    if (n <= 0) return 0;
    if (type === 'medkit') {
      const before = this.medkits;
      this.medkits = clamp(this.medkits - n, 0, this.maxMedkits);
      return before - this.medkits;
    }
    if (type === 'grenade') {
      const before = this.grenades;
      this.grenades = clamp(this.grenades - n, 0, this.maxGrenades);
      return before - this.grenades;
    }
    const c = this.items.get(type) || 0;
    const take = Math.min(c, n);
    if (take <= 0) return 0;
    const left = c - take;
    if (left <= 0) this.items.delete(type); else this.items.set(type, left);
    return take;
  }

  useMedkit() {
    if (this.medkits <= 0) return false;
    this.medkits--;
    return true;
  }

  useGrenade() {
    if (this.grenades <= 0) return false;
    this.grenades--;
    return true;
  }

  // Heal the player with a medkit (called by pickups / HUD).
  heal() {
    const G = this.G, p = G.player;
    if (this.medkits <= 0) return false;
    if (!p || p.mode === 'dead') return false;
    if (p.hp >= p.maxHp) return false;
    this.medkits--;
    p.heal(50);
    G.audio.play('heal', { x: p.pos.x, y: p.pos.y, z: p.pos.z, vol: 0.7 });
    G.events.emit('message', { text: 'Medkit used', sub: '+50 HP', time: 2 });
    return true;
  }

  snapshot() {
    return {
      medkits: this.medkits,
      grenades: this.grenades,
      items: Array.from(this.items.entries()),
    };
  }

  restore(s) {
    if (!s) return;
    this.medkits = s.medkits | 0;
    this.grenades = s.grenades | 0;
    this.items = new Map(s.items || []);
  }
}
