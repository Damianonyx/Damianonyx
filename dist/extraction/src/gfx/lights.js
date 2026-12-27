import * as THREE from '../../vendor/three.module.js';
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
    /* Persistent fog slots: each keeps its emitter and a cross-fade weight so
       a rank swap between two emitters fades the haze instead of cutting it. */
    this._fogSlots = [];
    for (let i = 0; i < 6; i++) this._fogSlots.push({ L: null, w: 0 });
    this._fogFresh = true;
    this._fogCand = [];
    this._fogWanted = [];
    this._seed = 1;
    this._time = 0;
    /* Simulated-time cursor. Light life and fades are driven by the delta of
       the `time` argument, never by the render dt: a recording may render only
       every second or fourth simulation step, and a real dt would then burn a
       flash's life (and its fog contribution) in a couple of frames. */
    this._lastTime = null;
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
    /* A short flash has no time to fade in through the damped level, so it
       opens at full brightness and only fades out with its life envelope. */
    if (o.instant) L.level = 1;
    L.remove = () => { L.dead = true; };
    this.lights.push(L);
    return L;
  }

  flash(x, y, z, color, intensity, radius, life){
    return this.add({ x, y, z, color, intensity, radius, life, instant: true });
  }

  /* Drop every registered emitter and every real light slot.  Called when the
     world is torn down or a scene is cleared: without it the records (and the
     flashes still burning in them) outlive the scene that made them. */
  clear(){
    this.lights.length = 0;
    for (let i = 0; i < this.slots.length; i++){
      const s = this.slots[i];
      s.visible = false;
      s.intensity = 0;
    }
    this._fogPool.count = 0;
    for (let i = 0; i < this._fogSlots.length; i++){
      this._fogSlots[i].L = null;
      this._fogSlots[i].w = 0;
    }
    this._fogFresh = true;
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
    this._updateFogSlots(dt);
  }

  /* Re-picks the fog emitters into the persistent slots and moves their
     cross-fade weights one step. Runs after the damped levels are settled so
     the ranking sees the same levels the fog pass will read. */
  _updateFogSlots(dt){
    const list = this.lights;
    const slots = this._fogSlots;
    const nS = slots.length;
    const cand = this._fogCand;
    const wanted = this._fogWanted;
    cand.length = 0;
    wanted.length = 0;
    for (let i = 0; i < list.length; i++){
      const L = list[i];
      if (L.dead || !L.on || L.fog <= 0 || L.level <= 0.01) continue;
      let key = L.intensity * L.fog * L.level * (L.fixed ? 1 : this.level);
      for (let s = 0; s < nS; s++){
        if (slots[s].L === L){ key *= 1.3; break; } // hysteresis: keep incumbents
      }
      L._fogKey = key;
      cand.push(L);
    }
    /* Array.prototype.sort is stable: equal keys keep registration order. */
    cand.sort((a, b) => b._fogKey - a._fogKey);
    for (let i = 0; i < cand.length && wanted.length < nS; i++){
      const L = cand[i];
      /* Reject a light sitting almost on top of one already wanted: two
         co-located emitters would double the fog radiance for no visible gain. */
      let dup = false;
      for (let k = 0; k < wanted.length; k++){
        const o = wanted[k];
        const dx = L.x - o.x, dy = L.y - o.y, dz = L.z - o.z;
        if (dx * dx + dy * dy + dz * dz < 2.25){ dup = true; break; }
      }
      if (!dup) wanted.push(L);
    }
    for (let s = 0; s < nS; s++){
      const slot = slots[s];
      const L = slot.L;
      if (L === null) continue;
      if (L.dead || !L.on || list.indexOf(L) === -1){
        /* Gone from the world (or switched off): drop it at once. */
        slot.L = null;
        slot.w = 0;
        continue;
      }
      let isWanted = false;
      for (let k = 0; k < wanted.length; k++) if (wanted[k] === L){ isWanted = true; break; }
      if (isWanted){
        slot.w = damp(slot.w, 1, 8, dt);
      } else {
        slot.w = damp(slot.w, 0, 8, dt);
        if (slot.w < 0.02){ slot.L = null; slot.w = 0; }
      }
    }
    for (let i = 0; i < wanted.length; i++){
      const L = wanted[i];
      let has = false;
      for (let s = 0; s < nS; s++) if (slots[s].L === L){ has = true; break; }
      if (has) continue;
      let empty = -1;
      for (let s = 0; s < nS; s++) if (slots[s].L === null){ empty = s; break; }
      if (empty !== -1){
        /* A flash is short-lived: it must be at full weight on its first
           picture, or it would be a faint haze that only reaches full
           brightness after it has already died. */
        slots[empty].L = L;
        slots[empty].w = (this._fogFresh || L.maxLife > 0) ? 1 : 0;
      } else if (L.maxLife > 0){
        /* No room: a flash evicts the faintest fading emitter. */
        let weak = -1, ww = Infinity;
        for (let s = 0; s < nS; s++){
          let w = false;
          for (let k = 0; k < wanted.length; k++) if (wanted[k] === slots[s].L){ w = true; break; }
          if (!w && slots[s].w < ww){ ww = slots[s].w; weak = s; }
        }
        if (weak !== -1){ slots[weak].L = L; slots[weak].w = 1; }
      }
    }
    for (let s = 0; s < nS; s++) if (slots[s].L !== null){ this._fogFresh = false; break; }
  }

  // Emitters for the fog pass, straight from the persistent slots. Reused
  // array; read .count. Pure in the slots, so repeated calls agree.
  fogLights(max){
    const pool = this._fogPool;
    const slots = this._fogSlots;
    let used = 0;
    for (let s = 0; s < slots.length && used < max && used < pool.length; s++){
      const slot = slots[s];
      const L = slot.L;
      if (L === null) continue;
      const o = pool[used];
      o.x = L.x; o.y = L.y; o.z = L.z; o.r = L.radius;
      let fl = 1.0;
      if (L.flicker > 0) fl = this._flicker(L.seed, this._time, L.flicker);
      /* Same life envelope as update(): a dying flash must fade in the fog
         exactly as it fades in the light slots. */
      let lifeMul = 1.0;
      if (L.maxLife > 0) lifeMul = Math.min(1, L.life / (L.maxLife * 0.5));
      /* Explosions are short, very bright and already covered by the light
         slots — they only get a quarter weight in the volumetric pass. */
      const kind = L.maxLife > 0 ? 0.25 : 1.0;
      const mul = L.fixed ? 1.0 : this.level;
      let kk = L.intensity * L.level * fl * lifeMul * mul * L.fog * kind;
      /* Hard ceiling on the brightest channel so a big flash can never wash
         the whole fog volume out to a single flat colour. */
      const cr = L.color.r * kk, cg = L.color.g * kk, cb = L.color.b * kk;
      const peak = cr > cg ? (cr > cb ? cr : cb) : (cg > cb ? cg : cb);
      if (peak > 10) kk *= 10 / peak;
      /* The cross-fade weight goes on after the ceiling so a fading emitter
         dims towards nothing instead of being clamped back up to full. */
      const w = slot.w;
      o.cr = L.color.r * kk * w; o.cg = L.color.g * kk * w; o.cb = L.color.b * kk * w;
      used++;
    }
    pool.count = used;
    return pool;
  }
}
