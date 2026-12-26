import * as THREE from 'three';
import { damp } from '../core/math.js';

const _fwd = new THREE.Vector3();

// Persistent pool of point lights. Only the n most important emitters are
// written into real THREE.PointLights each frame, with hysteresis and fades.
export class LightPool {
  constructor(scene, n){
    this.scene = scene;
    this.n = Math.max(1, n | 0);
    this.lights = [];
    this.slots = [];
    this._fogPool = [];
    this._fogPool.count = 0;
    this._seed = 1;
    this._time = 0;
    this.level = 1;
    for (let i = 0; i < this.n; i++){
      const l = new THREE.PointLight(0xffffff, 0, 1, 2);
      l.castShadow = false;
      l.visible = false;
      scene.add(l);
      this.slots.push(l);
    }
    for (let i = 0; i < 8; i++){
      this._fogPool.push({ x: 0, y: 0, z: 0, r: 1, cr: 0, cg: 0, cb: 0 });
    }
  }

  add(o){
    const seed = (this._seed++ * 0.6180339887498949) % 1;
    const L = {
      x: o.x, y: o.y, z: o.z,
      color: new THREE.Color(o.color !== undefined ? o.color : 0xffffff),
      intensity: o.intensity !== undefined ? o.intensity : 1,
      radius: o.radius !== undefined ? o.radius : 8,
      flicker: o.flicker !== undefined ? o.flicker : 0,
      fog: o.fog !== undefined ? o.fog : 1,
      fixed: o.fixed !== undefined ? o.fixed : false,
      on: true,
      seed,
      level: 0,
      score: 0,
      selected: false,
      life: o.life !== undefined ? o.life : 0,
      maxLife: o.life !== undefined ? o.life : 0,
      dead: false
    };
    L.remove = () => { L.dead = true; };
    this.lights.push(L);
    return L;
  }

  flash(x, y, z, color, intensity, radius, life){
    return this.add({ x, y, z, color, intensity, radius, life });
  }

  _hash(x){
    const s = Math.sin(x * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  // Deterministic value-noise flicker. amount 1 = failing fluorescent, 0.3 = fire.
  _flicker(seed, t, amount){
    const f = t * (5.0 + amount * 9.0) + seed * 91.7;
    const i = Math.floor(f);
    const fr = f - i;
    const u = fr * fr * (3 - 2 * fr);
    const a = this._hash(i + seed * 13.0);
    const b = this._hash(i + 1 + seed * 13.0);
    let n = a + (b - a) * u;
    const f2 = t * (13.0 + amount * 20.0) + seed * 57.3;
    const i2 = Math.floor(f2);
    const fr2 = f2 - i2;
    const u2 = fr2 * fr2 * (3 - 2 * fr2);
    const c = this._hash(i2 + seed * 7.0);
    const d = this._hash(i2 + 1 + seed * 7.0);
    n = n * 0.7 + (c + (d - c) * u2) * 0.3;
    return 1.0 - amount * (1.0 - n) * 0.85;
  }

  update(camera, time, dt){
    this._time = time;
    camera.getWorldDirection(_fwd);
    const fx = camera.position.x + _fwd.x * 6;
    const fy = camera.position.y + _fwd.y * 6;
    const fz = camera.position.z + _fwd.z * 6;
    const list = this.lights;
    let dead = false;
    for (let i = 0; i < list.length; i++){
      const L = list[i];
      if (L.dead){ dead = true; continue; }
      if (L.maxLife > 0){
        L.life -= dt;
        if (L.life <= 0){ L.dead = true; dead = true; continue; }
      }
      if (!L.on){ L.score = 0; continue; }
      const dx = L.x - fx, dy = L.y - fy, dz = L.z - fz;
      const d2 = dx * dx + dy * dy + dz * dz;
      const r = L.radius;
      const fall = 1.0 / (1.0 + d2 / (r * r));
      let fl = 1.0;
      if (L.flicker > 0) fl = this._flicker(L.seed, time, L.flicker);
      let lifeMul = 1.0;
      if (L.maxLife > 0) lifeMul = Math.min(1, L.life / (L.maxLife * 0.5));
      const mul = L.fixed ? 1.0 : this.level;
      L.score = L.intensity * fall * fl * lifeMul * mul;
    }
    if (dead) this.lights = list.filter(L => !L.dead);
    for (let i = 0; i < this.lights.length; i++){
      const L = this.lights[i];
      if (L.selected) L.score *= 1.15; // hysteresis
    }
    this.lights.sort((a, b) => b.score - a.score);
    for (let i = 0; i < this.lights.length; i++) this.lights[i].selected = i < this.n;
    for (let i = 0; i < this.lights.length; i++){
      const L = this.lights[i];
      L.level = damp(L.level, L.selected ? 1 : 0, 9.0, dt);
      if (!L.selected && L.level < 0.002) L.level = 0;
    }
    for (let i = 0; i < this.n; i++){
      const slot = this.slots[i];
      const L = this.lights[i];
      if (!L || L.level <= 0.001 || L.score <= 0){
        slot.visible = false;
        slot.intensity = 0;
        continue;
      }
      let fl = 1.0;
      if (L.flicker > 0) fl = this._flicker(L.seed, time, L.flicker);
      let lifeMul = 1.0;
      if (L.maxLife > 0) lifeMul = Math.min(1, L.life / (L.maxLife * 0.5));
      const mul = L.fixed ? 1.0 : this.level;
      slot.visible = true;
      slot.position.set(L.x, L.y, L.z);
      slot.color.copy(L.color);
      slot.intensity = L.intensity * L.level * fl * lifeMul * mul;
      slot.distance = L.radius;
      slot.decay = 2;
    }
  }

  // Strongest emitters for the fog pass. Returns a reused array; read .count.
  fogLights(max){
    const pool = this._fogPool;
    const list = this.lights;
    const idx = [];
    for (let i = 0; i < list.length; i++){
      const L = list[i];
      if (L.dead || !L.on || L.fog <= 0 || L.level <= 0.01) continue;
      idx.push(i);
    }
    idx.sort((a, b) => {
      const ma = list[a].fixed ? 1 : this.level, mb = list[b].fixed ? 1 : this.level;
      return (list[b].intensity * list[b].fog * list[b].level * mb) - (list[a].intensity * list[a].fog * list[a].level * ma);
    });
    const cnt = Math.min(max, idx.length, pool.length);
    for (let k = 0; k < cnt; k++){
      const L = list[idx[k]];
      const o = pool[k];
      o.x = L.x; o.y = L.y; o.z = L.z; o.r = L.radius;
      let fl = 1.0;
      if (L.flicker > 0) fl = this._flicker(L.seed, this._time, L.flicker);
      const mul = L.fixed ? 1.0 : this.level;
      const kk = L.intensity * L.level * fl * mul;
      o.cr = L.color.r * kk; o.cg = L.color.g * kk; o.cb = L.color.b * kk;
    }
    pool.count = cnt;
    return pool;
  }
}
