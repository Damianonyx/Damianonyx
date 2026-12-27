import * as THREE from '../../vendor/three.module.js';

const TAU = Math.PI * 2;
const _tgt = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _d = new THREE.Vector3();
const _f = new THREE.Vector3();
// Fixed best-of-4 acquisition buffers: never allocated per frame, cleared after use.
const _be = [null, null, null, null];
const _bs = [0, 0, 0, 0];

function wrap(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

function finite3(v) {
  return v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

export class AimAssist {
  constructor(G) {
    this.G = G;
    this.friction = 1;
    this._lift = 0;
    this.target = null;
    this.loseT = 0;
    this.frame = 0;
    this.prevFire = false;
    this._dy = 0; this._dp = 0; this._err = 0; this._dist = 0;
  }

  // Target point for a candidate. Returns false when no usable point exists.
  _point(e, isBoss, out) {
    const rig = e.rig;
    if (isBoss) {
      if (e.heartExposed && rig && typeof rig.socket === 'function') {
        rig.socket('heart', out);
        if (finite3(out)) return true;
      }
      if (rig && typeof rig.bonePos === 'function') {
        rig.bonePos('chest', out);
        if (finite3(out)) return true;
      }
      out.copy(e.pos); out.y += 2.5;
      return true;
    }
    const sc = (e.cfg && e.cfg.scale) || 1;
    if (rig && typeof rig.bonePos === 'function') {
      rig.bonePos('chest', out);
      if (finite3(out)) {
        out.y -= 0.05 * sc;
        if (out.distanceToSquared(e.pos) <= 16) return true;
      }
    }
    out.copy(e.pos); out.y += 1.1 * sc;
    return true;
  }

  _clear(e, isBoss, out) {
    const G = this.G;
    const p = G.player;
    const phys = G.physics;
    if (!phys || typeof phys.raycast !== 'function' || !p) return true;
    if (typeof p.eye === 'function') p.eye(_eye);
    else _eye.set(p.pos.x, p.pos.y + 1.55, p.pos.z);
    _d.subVectors(out, _eye);
    const dist = _d.length();
    if (!(dist > 0.05)) return true;
    _d.divideScalar(dist);
    const h = phys.raycast(_eye.x, _eye.y, _eye.z, _d.x, _d.y, _d.z, dist, { sight: true });
    return !h || h.t > dist - 0.6;
  }

  // True when the enemy object is still a live member of its list.
  _alive(e) {
    if (!e || !e.pos) return false;
    if (e === this.G.boss) return !!(e.active && !e.dead);
    if (e.dead || !(e.hp > 0)) return false;
    const zl = this.G.zombies && this.G.zombies.list;
    return Array.isArray(zl) && zl.indexOf(e) !== -1;
  }

  // Fills _dy/_dp (wrapped wanted-current angles from the camera), _err, _dist.
  // Returns false when the enemy is out of range or has no usable point.
  _measure(e) {
    const G = this.G;
    const p = G.player;
    const cam = G.camera;
    if (!cam || !p || !p.pos) return false;
    const isBoss = e === G.boss;
    if (!this._point(e, isBoss, _tgt)) return false;
    const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (!(dist < 38)) return false;
    _d.subVectors(_tgt, cam.position);
    const wx = Math.atan2(_d.x, _d.z);
    const wp = Math.atan2(_d.y, Math.hypot(_d.x, _d.z));
    // Shots follow the centre of the view, which recoil lifts above aimPitch.
    // _lift (see update) is that lift at the moment a shot leaves.
    this._dy = wrap(wx - (p.aimYaw || 0));
    this._dp = wrap(wp - (p.aimPitch || 0) - this._lift);
    this._err = Math.sqrt(this._dy * this._dy + this._dp * this._dp);
    this._dist = dist;
    return true;
  }

  // Acquisition cone limit for an enemy: never smaller than its near radius.
  _limit(cone) {
    return Math.max(cone, Math.atan2(0.9, Math.max(this._dist, 0.5)));
  }

  update(dt, player, intent, lookX, lookY) {
    const G = this.G;
    if (!G || !player || !player.pos || !intent) return;
    if (typeof intent.aimYaw === 'number') {
      // Demo bot steers: hands off the aim entirely.
      player.assistTarget = null;
      this.target = null;
      return;
    }
    const p = player;
    const firing = !!p.firing;
    const aiming = !!p.aiming;
    const firePress = firing && !this.prevFire;
    this.prevFire = firing;
    this.frame++;
    const doLOS = (this.frame % 3) === 0 || firePress;

    // Every shot leaves just before its own kick, at the lowest point of the
    // recoil swing: follow the minimum down at once and upwards slowly.
    if (G.camera) {
      G.camera.getWorldDirection(_f);
      const lift = Math.asin(Math.max(-1, Math.min(1, _f.y))) - (p.aimPitch || 0);
      this._lift = Math.max(0, Math.min(lift, this._lift + 0.06 * dt, 0.12));
    }

    let cone = aiming ? 0.13 : 0.20;
    if (firePress) cone = 0.45;

    if (!(intent.assist > 0)) {
      // Mouse players get no assistance at all.
      this.target = null;
      p.assistTarget = null;
      this.friction = 1;
    } else {
      const boss = G.boss;
      const zl = G.zombies && G.zombies.list;

      // ---- keep the current target ----------------------------------------
      let t = this.target;
      if (t) {
        if (this._alive(t) && this._measure(t) &&
            this._err <= 1.6 * Math.max(0.20, this._limit(cone))) {
          if (doLOS) {
            const isB = t === boss;
            if (this._point(t, isB, _tgt) && this._clear(t, isB, _tgt)) this.loseT = 0;
            else this.loseT += 3 * dt;
          }
          if (this.loseT > 0.35) t = null;
        } else {
          t = null;
        }
        if (!t) this.loseT = 0;
      }

      // ---- acquire: only with no target, or on fire press outside the cone -
      if (doLOS && (!t || (firePress && (!this._alive(t) || !this._measure(t) || this._err > this._limit(cone))))) {
        let n = 0;
        const consider = (e) => {
          if (!this._alive(e) || !this._measure(e)) return;
          const lim = this._limit(cone);
          if (this._err > lim) return;
          const score = this._err + 0.004 * this._dist;
          if (n === 4 && score >= _bs[3]) return;
          let k = n < 4 ? n : 3;
          while (k > 0 && _bs[k - 1] > score) {
            _be[k] = _be[k - 1]; _bs[k] = _bs[k - 1]; k--;
          }
          _be[k] = e; _bs[k] = score;
          if (n < 4) n++;
        };
        if (Array.isArray(zl)) for (let i = 0; i < zl.length; i++) consider(zl[i]);
        if (boss) consider(boss);
        // Take the first of the best few that has a clear line of sight.
        t = null;
        for (let i = 0; i < n; i++) {
          const e = _be[i];
          const isB = e === boss;
          if (this._point(e, isB, _tgt) && this._clear(e, isB, _tgt)) { t = e; break; }
        }
        for (let i = 0; i < 4; i++) { _be[i] = null; _bs[i] = 0; }
        if (t) this.loseT = 0;
      }

      this.target = t;
      p.assistTarget = t;

      // ---- friction -------------------------------------------------------
      let fr = 1;
      if (t && this._measure(t) && this._err < 0.05) fr = 0.55;
      this.friction = fr;

      // ---- pull -----------------------------------------------------------
      if (t && (firing || aiming) && !p.carrying && !p.dead && this._measure(t)) {
        const swipe = Math.hypot(lookX || 0, lookY || 0) > 0.004;
        let k = firing ? 14 : 9;
        if (swipe) k *= 0.3;
        const f = 1 - Math.exp(-k * dt);
        let dy = this._dy * f, dp = this._dp * f;
        const step = Math.hypot(dy, dp);
        const maxStep = 4.5 * dt;
        if (step > maxStep && step > 1e-9) { const s = maxStep / step; dy *= s; dp *= s; }
        if (Number.isFinite(dy)) p.aimYaw = (p.aimYaw || 0) + dy;
        if (Number.isFinite(dp)) p.aimPitch = (p.aimPitch || 0) + dp;
      }
    }

    // ---- onEnemy: centre ray, touch and mouse ------------------------------
    if (this.frame % 3 === 0) {
      const cc = G.camCtl;
      if (cc && typeof cc.target === 'function') {
        try { cc.target(); } catch (e) { /* never throw */ }
        const h = cc.aimHit;
        p.onEnemy = !!(h && (h.zombie || (h.z && typeof h.z === 'object') ||
          (G.boss && G.boss.active && h.boss)));
      } else {
        p.onEnemy = false;
      }
    }
  }

  reset() {
    this.target = null;
    this.loseT = 0;
    this.friction = 1;
    this.prevFire = false;
  }
}
