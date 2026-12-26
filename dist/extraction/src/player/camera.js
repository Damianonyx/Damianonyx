import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/math.js';

const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function valueNoise(x) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash1(i), hash1(i + 1), u) * 2 - 1;
}

export function shakeOffset(t, out) {
  out.set(
    valueNoise(t * 1.7),
    valueNoise(t * 2.3 + 17.0),
    valueNoise(t * 1.9 + 41.0)
  );
  return out;
}

export class CameraCtl {
  constructor(G) {
    this.G = G;
    this.mode = 'follow';
    this.cine = null;
    this.pivot = new THREE.Vector3();
    this.pivotVel = new THREE.Vector3();
    this.camPos = new THREE.Vector3();
    this.camQuat = new THREE.Quaternion();
    this.dist = 2.55;
    this.desiredDist = 2.55;
    this.fov = 60;
    this.eyeH = 1.52;
    this.trauma = 0;
    this.yawKick = 0;
    this.nudgeOff = new THREE.Vector3();
    this.recoil = 0;
    this.dip = 0;
    this.roll = 0;
    this.near = 0;
    this.bobPhase = 0;
    this.prevGrounded = true;
    this.prevVy = 0;
    this.deathT = 0;
    this.menuT = 0;
    this.shakeAmp = 0.12;
    this.aimPoint = new THREE.Vector3();
    this.aimHit = null;
    this._initEvents();
    const p = G.player;
    if (p) {
      this.pivot.copy(p.pos);
      this.pivot.y += 1.52;
      this.camPos.copy(this.pivot);
    }
  }

  _initEvents() {
    const ev = this.G.events;
    if (!ev) return;
    ev.on('shot', (e) => {
      const w = e && e.weapon;
      this.addRecoil(w === 'shotgun' ? 1.7 : w === 'pistol' ? 0.8 : 1.0);
    });
    ev.on('playerHurt', () => this.addTrauma(0.45));
    ev.on('explosion', (e) => {
      const p = this.G.player;
      if (!p || !e) return;
      const dx = e.x - p.pos.x;
      const dy = (e.y || 0) - p.pos.y;
      const dz = e.z - p.pos.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      this.addTrauma(clamp(1 - d / 25, 0, 1) * 0.9);
    });
    ev.on('playerDeath', () => { this.mode = 'death'; this.deathT = 0; });
    ev.on('bossStart', () => this.addTrauma(0.3));
  }

  addTrauma(x) { this.trauma = clamp(this.trauma + x, 0, 1); }
  addRecoil(x) { this.recoil = Math.min(this.recoil + x * 0.035, 0.18); }
  kick(pitch, yaw) {
    this.addRecoil(pitch || 0);
    if (yaw) this.yawKick += yaw;
  }
  nudge(x, y, z) {
    this.nudgeOff.x += x || 0;
    this.nudgeOff.y += y || 0;
    this.nudgeOff.z += z || 0;
  }
  setMode(mode) { this.mode = mode; }
  setCine(cine) { this.cine = cine; }

  _spring(cur, vel, target, omega, dt) {
    const f = 1 + 2 * dt * omega;
    const oo = omega * omega;
    const hoo = dt * oo;
    const hhoo = dt * hoo;
    const detInv = 1 / (f + hhoo);
    const nx = (f * cur.x + dt * vel.x + hhoo * target.x) * detInv;
    const ny = (f * cur.y + dt * vel.y + hhoo * target.y) * detInv;
    const nz = (f * cur.z + dt * vel.z + hhoo * target.z) * detInv;
    vel.x = (vel.x + hoo * (target.x - cur.x)) * detInv;
    vel.y = (vel.y + hoo * (target.y - cur.y)) * detInv;
    vel.z = (vel.z + hoo * (target.z - cur.z)) * detInv;
    cur.x = nx; cur.y = ny; cur.z = nz;
  }

  update(dt) {
    const cam = this.G.camera;
    if (!cam) return;
    if (this.mode === 'menu') { this._updateMenu(dt); this._apply(); return; }
    if (this.mode === 'death') { this._updateDeath(dt); this._apply(); return; }
    this._updateFollow(dt);
    if (this.mode === 'cine' && this.cine) this._blendCine();
    this._apply();
  }

  _apply() {
    const cam = this.G.camera;
    if (!cam) return;
    cam.position.copy(this.camPos);
    cam.quaternion.copy(this.camQuat);
    if (Math.abs(cam.fov - this.fov) > 1e-4) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }

  _updateFollow(dt) {
    const G = this.G;
    const p = G.player;
    if (!p) { this._updateMenu(dt); return; }

    const yaw = p.aimYaw || 0;
    const pitch = clamp(p.aimPitch || 0, -1.15, 1.1);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    _v1.set(sy * cp, sp, cy * cp);          // aimDir
    _v2.set(-cy, 0, sy);                    // right
    _v3.crossVectors(_v2, _v1).normalize(); // camUp

    const targetEye = p.crouch ? 1.08 : 1.52;
    this.eyeH = damp(this.eyeH, targetEye, 14, dt);
    _v4.copy(p.pos); _v4.y += this.eyeH;
    this._spring(this.pivot, this.pivotVel, _v4, 14, dt);

    let desiredDist = 2.55;
    if (p.sprinting) desiredDist = 3.1;
    if (p.aiming) desiredDist = 1.25;
    if (p.carrying) desiredDist = 3.0;
    if (G.boss && G.boss.active) desiredDist = 3.4;
    this.desiredDist = desiredDist;

    let targetFov = 60;
    if (p.aiming) targetFov = 46;
    else if (p.sprinting) targetFov = 66;
    this.fov = damp(this.fov, targetFov, 8, dt);

    /* Over-shoulder framing: 0.62 m of side offset puts the soldier in the
       left third and leaves the centre of the frame free for the target. */
    let shoulderX = 0.62, shoulderY = 0.12;
    if (p.aiming) { shoulderX = 0.62; shoulderY = 0.10; }

    const phys = G.physics;
    _v5.copy(_v2).multiplyScalar(shoulderX).addScaledVector(_v3, shoulderY);
    const shLen = _v5.length();
    if (shLen > 0.02 && phys && phys.raycast) {
      _v6.copy(_v5).divideScalar(shLen);
      const hit = phys.raycast(this.pivot.x, this.pivot.y, this.pivot.z, _v6.x, _v6.y, _v6.z, shLen, { sight: true });
      if (hit && hit.t < shLen) {
        const f = Math.max(0, (hit.t - 0.06) / shLen);
        shoulderX *= f; shoulderY *= f;
      }
    }

    _v5.copy(this.pivot).addScaledVector(_v1, -desiredDist).addScaledVector(_v2, shoulderX).addScaledVector(_v3, shoulderY);
    _v6.copy(_v5).sub(this.pivot);
    const maxLen = _v6.length();
    let allowed = maxLen;
    if (maxLen > 1e-4 && phys && phys.raycast) {
      _v6.divideScalar(maxLen);
      for (let i = 0; i < 5; i++) {
        let ox = 0, oy = 0, oz = 0;
        if (i === 1) { ox = _v2.x * 0.18; oy = _v2.y * 0.18; oz = _v2.z * 0.18; }
        else if (i === 2) { ox = -_v2.x * 0.18; oy = -_v2.y * 0.18; oz = -_v2.z * 0.18; }
        else if (i === 3) { ox = _v3.x * 0.18; oy = _v3.y * 0.18; oz = _v3.z * 0.18; }
        else if (i === 4) { ox = -_v3.x * 0.18; oy = -_v3.y * 0.18; oz = -_v3.z * 0.18; }
        const h = phys.raycast(this.pivot.x + ox, this.pivot.y + oy, this.pivot.z + oz, _v6.x, _v6.y, _v6.z, maxLen, { sight: true });
        if (h && h.t < allowed) allowed = h.t;
      }
    }
    allowed = clamp(allowed - 0.18, 0.25, maxLen);
    this.dist = damp(this.dist, desiredDist, 8, dt);
    if (allowed < this.dist) this.dist = allowed;

    this.camPos.copy(this.pivot).addScaledVector(_v1, -this.dist).addScaledVector(_v2, shoulderX).addScaledVector(_v3, shoulderY);

    if (phys && phys.ground) {
      const gy = phys.ground(this.camPos.x, this.camPos.z);
      if (this.camPos.y < gy + 0.22) this.camPos.y = gy + 0.22;
    }
    this.camPos.add(this.nudgeOff);
    this.nudgeOff.multiplyScalar(Math.exp(-6 * dt));

    this.recoil = damp(this.recoil, 0, 12, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const shake = this.trauma * this.trauma;
    shakeOffset(G.time, _v7);
    if (shake > 1e-5) {
      this.camPos.addScaledVector(_v2, _v7.x * shake * this.shakeAmp);
      this.camPos.addScaledVector(_v3, _v7.y * shake * this.shakeAmp);
      this.camPos.addScaledVector(_v1, _v7.z * shake * this.shakeAmp * 0.5);
    }

    const anim = p.anim;
    let phase = 0, speed = 0;
    if (anim) { phase = anim.phase || 0; speed = p.speed || 0; }
    else { speed = Math.hypot(p.vel.x, p.vel.z); phase = G.time * (3 + speed * 1.6); }
    this.bobPhase = phase;
    const bobAmt = clamp(speed / 6, 0, 1) * (p.sprinting ? 0.05 : 0.025);
    this.camPos.addScaledVector(_v3, Math.sin(phase * 2) * bobAmt);
    this.camPos.addScaledVector(_v2, Math.sin(phase) * bobAmt * 0.6);

    const grounded = p.mode === 'ground' || p.mode === 'climb';
    if (!this.prevGrounded && grounded) {
      const impact = Math.max(0, -this.prevVy);
      this.dip = Math.min(this.dip + impact * 0.02, 0.25);
      this.addTrauma(clamp(impact * 0.02, 0, 0.2));
    }
    this.prevGrounded = grounded;
    this.prevVy = p.vel.y;
    this.dip = damp(this.dip, 0, 8, dt);
    this.camPos.y -= this.dip;

    if (p.aiming) {
      this.camPos.addScaledVector(_v3, Math.sin(G.time * 1.6) * 0.006);
      this.camPos.addScaledVector(_v2, Math.cos(G.time * 1.1) * 0.004);
    }

    const strafe = p.vel.x * _v2.x + p.vel.z * _v2.z;
    this.roll = damp(this.roll, clamp(-strafe * 0.012, -0.05, 0.05), 6, dt);

    _v4.copy(this.camPos).add(_v1);
    _m1.lookAt(this.camPos, _v4, UP);
    this.camQuat.setFromRotationMatrix(_m1);
    if (this.recoil > 1e-5) {
      _q1.setFromAxisAngle(X_AXIS, this.recoil);
      this.camQuat.multiply(_q1);
    }
    if (this.yawKick !== 0) {
      _q1.setFromAxisAngle(UP, this.yawKick);
      this.camQuat.multiply(_q1);
      this.yawKick = damp(this.yawKick, 0, 12, dt);
    }
    if (this.roll !== 0) {
      _q2.setFromAxisAngle(Z_AXIS, this.roll);
      this.camQuat.multiply(_q2);
    }
    if (shake > 1e-5) {
      _q1.setFromAxisAngle(X_AXIS, _v7.y * shake * 0.03);
      _q2.setFromAxisAngle(Z_AXIS, _v7.x * shake * 0.04);
      this.camQuat.multiply(_q1).multiply(_q2);
    }
    this.near = clamp((0.9 - this.dist) / 0.55, 0, 1);
    /* Cine shots are allowed to come closer than the follow camera's 0.25 m
       floor: the demo solver already keeps 1.3 m of clearance, and the old
       floor was fighting it and pushing the camera into walls. */
    if (this.mode === 'cine') this.dist = Math.max(this.dist, 0.35);
  }

  _updateMenu(dt) {
    this.menuT += dt;
    const t = this.menuT;
    const z = 70 - ((t * 1.4) % 110);
    _v1.set(Math.sin(t * 0.25) * 3.5, 2.1 + Math.sin(t * 0.4) * 0.25, z);
    const k = 1 - Math.exp(-2 * dt);
    this.camPos.lerp(_v1, k);
    _v2.set(0, 1.4, z - 25);
    _m1.lookAt(this.camPos, _v2, UP);
    this.camQuat.setFromRotationMatrix(_m1);
    this.fov = damp(this.fov, 55, 2, dt);
    this.near = 0;
  }

  _updateDeath(dt) {
    this.deathT += dt;
    const p = this.G.player;
    if (!p) return;
    const a = this.deathT * 0.35;
    _v1.set(p.pos.x + Math.sin(a) * 3.2, p.pos.y + 1.7, p.pos.z + Math.cos(a) * 3.2);
    const k = 1 - Math.exp(-3 * dt);
    this.camPos.lerp(_v1, k);
    _v2.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
    _m1.lookAt(this.camPos, _v2, UP);
    this.camQuat.setFromRotationMatrix(_m1);
    this.fov = damp(this.fov, 50, 2, dt);
    this.near = 0;
  }

  _blendCine() {
    const c = this.cine;
    const b = clamp(c.blend || 0, 0, 1);
    if (b <= 0) return;
    this.camPos.lerp(c.pos, b);
    _m1.lookAt(c.pos, c.look, UP);
    _q1.setFromRotationMatrix(_m1);
    this.camQuat.slerp(_q1, b);
    this.fov = lerp(this.fov, c.fov || 60, b);
  }

  aimRay(outOrigin, outDir) {
    const cam = this.G.camera;
    outOrigin.copy(cam.position);
    cam.getWorldDirection(outDir);
    return outDir;
  }

  target(maxDist = 200) {
    const G = this.G;
    const o = _v1, d = _v2;
    this.aimRay(o, d);
    let minT = 0;
    const p = G.player;
    if (p) {
      _v3.copy(p.pos); _v3.y += 1.0;
      minT = Math.max(0, _v3.sub(o).dot(d) - 0.25);
    }
    let bestT = maxDist, best = null;
    const phys = G.physics;
    if (phys && phys.raycast) {
      const h = phys.raycast(o.x, o.y, o.z, d.x, d.y, d.z, maxDist, { sight: true });
      if (h && h.t > minT && h.t < bestT) { bestT = h.t; best = h; }
    }
    if (G.zombies && G.zombies.raycast) {
      const h = G.zombies.raycast(o.x, o.y, o.z, d.x, d.y, d.z, maxDist);
      if (h && h.t > minT && h.t < bestT) { bestT = h.t; best = h; }
    }
    if (G.boss && G.boss.active && G.boss.raycast) {
      const h = G.boss.raycast(o.x, o.y, o.z, d.x, d.y, d.z, maxDist);
      if (h && h.t > minT && h.t < bestT) { bestT = h.t; best = h; }
    }
    this.aimHit = best;
    this.aimPoint.copy(o).addScaledVector(d, bestT);
    return this.aimPoint;
  }

  dispose() {
    this.cine = null;
  }
}
