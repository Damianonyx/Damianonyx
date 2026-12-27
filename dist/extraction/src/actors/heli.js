import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, damp, TAU } from '../core/math.js';

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
// Door-gunner scratch: the burst direction is a module-level Vector3 because
// Zombie.hit() expects one and must never allocate inside the fire loop.
const _gunDir = new THREE.Vector3();
// Door-light placement scratch: written by _updateDoorLight() every frame, so
// it must never be a fresh vector inside the update.
const _doorLight = new THREE.Vector3();
const GUNNER_RANGE = 16;      // m from the helicopter
const GUNNER_PLAYER_SAFE = 1.2; // m of clearance around the line to the player
const GUNNER_BURST = 3;
const GUNNER_INTERVAL = 0.9;  // s between bursts
const GUNNER_DMG = 45;
// Cabin floor height in the model's own space.  The hull mesh is translated by
// -minY in _build(), so the floor sits at this height above the root (the
// skids) and the soldier standing on it has his feet on the cabin floor.
const FLOOR = 0.95;
// Rider seat height: 0.2 m below the floor so the helmet clears the upper
// door frame instead of poking through it.
const RIDER_Y = FLOOR - 0.2;
// Departure vector of the take-off: metres travelled on x and z at t = 1.  Used
// for both the position and the heading so the two can never disagree.
const HELI_DEPART_DX = -120;
const HELI_DEPART_DZ = 80;

function makeVehMat(G, tint) {
  const surf = G.gfx && G.gfx.surface;
  if (surf && typeof surf.get === 'function') {
    try {
      let t = null;
      if (tint !== undefined && tint !== null) {
        const c = new THREE.Color(tint);
        t = [c.r, c.g, c.b];
      }
      return surf.get({ skinned: false, tint: t });
    } catch (e) { /* fall through */ }
  }
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
}

export class Heli {
  constructor(G) {
    this.G = G;
    this.root = new THREE.Group();
    this.root.name = 'heli';
    this.root.visible = false;
    G.scene.add(this.root);
    this.state = 'idle';
    this.t = 0;
    this.rotorSpeed = 0;
    this.rotorTarget = 0;
    this.pos = new THREE.Vector3();
    this.prevPos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.prevVel = new THREE.Vector3();
    this.acc = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.path = null;
    this.pathT = 0;
    this.pathDur = 14;
    this.hoverT = 0;
    this.landT = 0;
    this.landFrom = 0;
    this.takeoffT = 0;
    this.padX = 0;
    this.padZ = -60;
    this.flyT = 0;
    this.flyDur = 18;
    this.blinkT = 0;
    this.washT = 0;
    this.gunnerT = 0;
    this.gunnerLeft = 0;
    this.gunnerShotT = 0;
    this.sound = null;
    this.light = null;
    this.doorLight = null;
    this.cone = null;
    this.discMain = null;
    this.discTail = null;
    this.navLights = [];
    // Set by Mission.boardHeli(): the soldier is aboard and rides the cabin
    // during take-off.  Cleared by reset() and by the mission on restore.
    this.passenger = null;
    this._build();
  }

  _build() {
    const G = this.G;
    const model = G.models.get('v_heli');
    this.model = model;
    const mat = makeVehMat(G, 0x3a4038);
    let min = [-1.2, 0, -4.5], max = [1.2, 2.4, 4.5];
    if (model && model.bbox) { min = model.bbox.min; max = model.bbox.max; }
    const minY = Array.isArray(min) ? min[1] : min.y;
    const maxY = Array.isArray(max) ? max[1] : max.y;
    const backZ = Array.isArray(min) ? min[2] : min.z;
    const h = maxY - minY;
    if (model && model.lods && model.lods[0]) {
      const mesh = new THREE.Mesh(model.lods[0], mat);
      mesh.position.y = -minY;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.body = mesh;
      this.root.add(mesh);
    }
    // main rotor
    this.rotor = new THREE.Group();
    this.rotor.position.set(0, h + 0.25, 0);
    const rmodel = G.models.get('v_heli_rotor');
    if (rmodel && rmodel.lods && rmodel.lods[0]) {
      const rm = new THREE.Mesh(rmodel.lods[0], mat);
      rm.castShadow = true;
      this.rotor.add(rm);
    }
    this.root.add(this.rotor);
    // tail rotor
    this.tail = new THREE.Group();
    this.tail.position.set(0.15, h * 0.6, backZ + 0.2);
    const tmodel = G.models.get('v_heli_tail');
    if (tmodel && tmodel.lods && tmodel.lods[0]) {
      const tm = new THREE.Mesh(tmodel.lods[0], mat);
      tm.castShadow = true;
      this.tail.add(tm);
    }
    this.root.add(this.tail);
    // motion-blur discs
    const discMat = new THREE.MeshBasicMaterial({ color: 0x14181a, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
    this.discMain = new THREE.Mesh(new THREE.CircleGeometry(5.2, 28), discMat);
    this.discMain.rotation.x = -Math.PI / 2;
    this.discMain.position.copy(this.rotor.position);
    this.discMain.visible = false;
    this.root.add(this.discMain);
    this.discTail = new THREE.Mesh(new THREE.CircleGeometry(1.1, 18), discMat.clone());
    this.discTail.rotation.y = Math.PI / 2;
    this.discTail.position.copy(this.tail.position);
    this.discTail.visible = false;
    this.root.add(this.discTail);
    // searchlight cone (additive, no SpotLight)
    const coneMat = new THREE.MeshBasicMaterial({ color: 0xfff0c0, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, vertexColors: true });
    const coneGeo = new THREE.ConeGeometry(4.5, 18, 20, 1, true);
    {
      // Apex vertices (y > 0) stay full white, base vertices (y < 0) go black;
      // with additive blending the black end fades the beam out instead of
      // ending in a hard-edged triangle.
      const pos = coneGeo.attributes.position;
      const col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const k = pos.getY(i) > 0 ? 1 : 0;
        col[i * 3] = k; col[i * 3 + 1] = k; col[i * 3 + 2] = k;
      }
      coneGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    this.cone = new THREE.Mesh(coneGeo, coneMat);
    this.cone.position.set(0, -9, 2.5);
    this.cone.visible = false;
    this.root.add(this.cone);
    // nav lights
    const navGeo = new THREE.SphereGeometry(0.05, 8, 6);
    const navL = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: 0xff2222 }));
    const navR = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: 0x22ff44 }));
    const navT = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
    navL.position.set(-1.24, 2.5, -1.6);
    navR.position.set(1.24, 2.5, -1.6);
    navT.position.set(0, h * 0.5, backZ);
    this.root.add(navL, navR, navT);
    this.navLights = [navL, navR, navT];
    // lights
    if (G.gfx && G.gfx.lights && typeof G.gfx.lights.add === 'function') {
      this.light = G.gfx.lights.add({ x: 0, y: 0, z: 0, color: 0xfff0c0, intensity: 0, radius: 18, flicker: 0, fog: 0.5 });
      this.doorLight = G.gfx.lights.add({ x: 0, y: 0, z: 0, color: 0xffe0a0, intensity: 0, radius: 6, flicker: 0, fog: 1 });
    }
  }

  _makeApproachPath() {
    const pad = this.G.level.helipad;
    const px = pad.x, pz = pad.z;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(px - 140, 70, pz + 90),
      new THREE.Vector3(px - 80, 45, pz + 40),
      new THREE.Vector3(px - 35, 22, pz + 10),
      new THREE.Vector3(px - 8, 8, pz + 2),
      new THREE.Vector3(px, 0.0, pz),
    ], false, 'catmullrom', 0.5);
  }

  // -------------------------------------------------------------------------
  update(dt) {
    const G = this.G;
    this.t += dt;
    this.blinkT += dt;
    this.rotorSpeed = damp(this.rotorSpeed, this.rotorTarget, 1.5, dt);
    if (this.rotor) this.rotor.rotation.y += this.rotorSpeed * dt;
    if (this.tail) this.tail.rotation.x += this.rotorSpeed * 1.6 * dt;
    const spinning = this.rotorSpeed > 2;
    if (this.discMain) this.discMain.visible = this.rotorSpeed > 8;
    if (this.discTail) this.discTail.visible = this.rotorSpeed > 8;
    const blink = (Math.sin(this.blinkT * 6) > 0.2);
    for (let i = 0; i < this.navLights.length; i++) this.navLights[i].visible = blink || i === 2;

    switch (this.state) {
      case 'flyover': this._updateFlyover(dt); break;
      case 'approach': this._updateApproach(dt); break;
      case 'hover': this._updateHover(dt); break;
      case 'land': this._updateLand(dt); break;
      case 'ground': this._updateGround(dt); break;
      case 'takeoff': this._updateTakeoff(dt); break;
      default: break;
    }

    if (this.sound) {
      this.sound.setPos(this.root.position.x, this.root.position.y, this.root.position.z);
      this.sound.setVol(this.state === 'idle' || this.state === 'gone' ? 0 : 0.8);
    }
    if (this.light) {
      const on = this.state === 'approach' || this.state === 'hover' || this.state === 'land' || this.state === 'ground';
      this.light.intensity = on ? 30 : 0;
      this.light.x = this.root.position.x;
      this.light.y = 0.5;
      this.light.z = this.root.position.z + 2;
    }
    if (this.state !== 'takeoff') this._updateDoorLight();
    if (spinning && this.root.position.y < 10 && this.state !== 'idle' && this.state !== 'gone') {
      this.washT -= dt;
      if (this.washT <= 0) { this.washT = 0.08; this._wash(); }
    }
  }

  _updateApproach(dt) {
    this.pathT += dt / this.pathDur;
    const t = clamp(this.pathT, 0, 1);
    this.path.getPoint(t, this.pos);
    this.path.getTangent(t, _v1);
    this.yaw = Math.atan2(_v1.x, _v1.z);
    this.vel.subVectors(this.pos, this.prevPos).divideScalar(Math.max(dt, 1e-4));
    this.acc.subVectors(this.vel, this.prevVel).divideScalar(Math.max(dt, 1e-4));
    this.prevPos.copy(this.pos);
    this.prevVel.copy(this.vel);
    const targetPitch = clamp(-this.acc.z * 0.01, -0.3, 0.3);
    const targetRoll = clamp(this.acc.x * 0.01, -0.3, 0.3);
    this.pitch = damp(this.pitch, targetPitch, 3, dt);
    this.roll = damp(this.roll, targetRoll, 3, dt);
    this.root.position.copy(this.pos);
    this.root.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');
    if (this.pathT >= 1) { this.state = 'hover'; this.hoverT = 0; }
  }

  _updateHover(dt) {
    this.hoverT += dt;
    const pad = this.G.level.helipad;
    this.pos.set(pad.x, 6 + Math.sin(this.t * 1.5) * 0.3, pad.z);
    this.yaw = damp(this.yaw, 0, 1, dt);
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.yaw, 0);
    if (this.hoverT > 2.5) { this.state = 'land'; this.landT = 0; this.landFrom = this.pos.y; }
  }

  _updateLand(dt) {
    this.landT += dt;
    const t = clamp(this.landT / 3.0, 0, 1);
    const e = t * t * (3 - 2 * t);
    this.pos.y = lerp(this.landFrom, 0, e);
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.yaw, 0);
    if (t >= 1) { this.state = 'ground'; this.waitT = 0; this.rotorTarget = 12; }
  }

  _updateGround(dt) {
    this.waitT += dt;
    this.pos.y = 0;
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.yaw, 0);
    this._updateGunner(dt);
  }

  // Door gunner: while the helicopter is on the pad it defends the pad by
  // itself.  A burst every GUNNER_INTERVAL seconds at the nearest living
  // infected inside GUNNER_RANGE, as long as it is not standing on the line
  // between the helicopter and the player.
  _updateGunner(dt) {
    const G = this.G, Z = G.zombies;
    if (!Z || !Z.list || !Array.isArray(Z.list) || !G.player) return;
    const ax = this.root.position.x, ay = this.root.position.y + 1.35, az = this.root.position.z;
    const px = G.player.pos.x, pz = G.player.pos.z;
    const pdx = px - ax, pdz = pz - az;
    const plen2 = pdx * pdx + pdz * pdz;
    this.gunnerT -= dt;
    if (this.gunnerLeft > 0) {
      this.gunnerShotT -= dt;
      if (this.gunnerShotT <= 0) {
        this.gunnerShotT = 0.11;
        this.gunnerLeft--;
        const z = this._gunnerTarget(ax, az, px, pz, pdx, pdz, plen2);
        if (z) this._gunnerFire(z, ax, ay, az);
      }
      return;
    }
    if (this.gunnerT > 0) return;
    const z = this._gunnerTarget(ax, az, px, pz, pdx, pdz, plen2);
    if (!z) { this.gunnerT = 0.25; return; }
    this.gunnerT = GUNNER_INTERVAL;
    this.gunnerLeft = GUNNER_BURST;
    this.gunnerShotT = 0;
  }

  // Nearest living infected inside GUNNER_RANGE that is not within
  // GUNNER_PLAYER_SAFE of the helicopter -> player line.
  _gunnerTarget(ax, az, px, pz, pdx, pdz, plen2) {
    const list = this.G.zombies.list;
    let best = null, bd = GUNNER_RANGE * GUNNER_RANGE;
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z || !z.pos || z.dead || z.hp <= 0 || z.state === 'dead' || z.state === 'dormant') continue;
      const dx = z.pos.x - ax, dz = z.pos.z - az;
      const d2 = dx * dx + dz * dz;
      if (d2 > bd) continue;
      if (plen2 > 1e-6) {
        // Distance from the target to the segment helicopter -> player.
        let t = (dx * pdx + dz * pdz) / plen2;
        t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const cx = ax + pdx * t, cz = az + pdz * t;
        const ex = z.pos.x - cx, ez = z.pos.z - cz;
        if (ex * ex + ez * ez < GUNNER_PLAYER_SAFE * GUNNER_PLAYER_SAFE) continue;
      }
      bd = d2;
      best = z;
    }
    return best;
  }

  _gunnerFire(z, ax, ay, az) {
    const G = this.G;
    const bx = z.pos.x, by = z.pos.y + 1.2, bz = z.pos.z;
    _gunDir.set(bx - ax, by - ay, bz - az);
    if (_gunDir.lengthSq() < 1e-8) _gunDir.set(0, 0, 1);
    else _gunDir.normalize();
    if (typeof z.hit === 'function') {
      try { z.hit(GUNNER_DMG, 'body', _gunDir, bx, by, bz); } catch (e) { /* target died mid-burst */ }
    }
    if (G.fx) {
      if (typeof G.fx.tracer === 'function') {
        try { G.fx.tracer(ax, ay, az, bx, by, bz); } catch (e) { /* cosmetic */ }
      }
      if (typeof G.fx.muzzle === 'function') {
        try { G.fx.muzzle(ax, ay, az, _gunDir.x, _gunDir.y, _gunDir.z, 'rifle'); } catch (e) { /* cosmetic */ }
      }
    }
    // No 'shot' event on purpose: that event feeds the player's shot counter
    // and the director's recent-damage pressure, neither of which may see the
    // gunner's rounds.
  }

  _updateTakeoff(dt) {
    this.takeoffT += dt;
    const t = clamp(this.takeoffT / 6.0, 0, 1);
    // Climb first, then leave: the aircraft is already at 60 m when it has
    // travelled most of the way off the pad, so the pad is never swept at
    // knee height.  t^3 on the horizontal axes keeps the first second on the
    // pad while the rotor is still pulling the weight off the skids.
    const t2 = t * t;
    const t3 = t2 * t;
    this.pos.y = 60 * t2;
    this.pos.x = this.padX + HELI_DEPART_DX * t3;
    this.pos.z = this.padZ + HELI_DEPART_DZ * t3;
    // The aircraft leaves nose first: the target heading is the direction it
    // really travels in, not an arbitrary turn away from the pad.
    this.yaw = damp(this.yaw, Math.atan2(HELI_DEPART_DX, HELI_DEPART_DZ), 1, dt);
    // A negative Euler x lifts the nose, so accelerating away is a positive
    // pitch; the roll is into the turn, on the same sine curve.
    const pitch = 0.04 + 0.12 * t;
    const roll = 0.06 * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5);
    this.root.position.copy(this.pos);
    this.root.rotation.set(pitch, this.yaw, roll, 'YXZ');
    // The passenger is parented here, at the very end of the helicopter's own
    // update, so the cabin transform used is this frame's — the mission may
    // well have run before the helicopter in the update order.
    if (this.passenger) this._carryPassenger();
    // After the passenger: the door light rides the cabin while he is aboard,
    // so it is placed from this frame's transform, not the one above.
    this._updateDoorLight();
    if (t >= 1) { this.state = 'gone'; this.root.visible = false; this._stopSound(); }
  }

  // Door light: on at 5 while the aircraft is on the pad, at 7 whenever a
  // passenger is aboard.  With a rider it is carried by the cabin — 0.6 m
  // outside the open right door, 1.9 m above the cabin floor — so the soldier
  // in the doorway is lit from the front while the aircraft turns and climbs.
  // Without a rider it stays at the pad, where the door gunner covers it.
  _updateDoorLight() {
    const L = this.doorLight;
    if (!L) return;
    if (this.passenger) {
      L.intensity = 7;
      // Same transform as doorPos(): the root quaternion carries the climb
      // pitch and the roll into the turn.  Scratch vector, no allocation.
      _doorLight.set(1.4, FLOOR + 1.9, 1.3)
        .applyQuaternion(this.root.quaternion)
        .add(this.root.position);
      L.x = _doorLight.x; L.y = _doorLight.y; L.z = _doorLight.z;
    } else {
      L.intensity = this.state === 'ground' ? 5 : 0;
      L.x = this.root.position.x + 1.4;
      L.y = this.root.position.y + 1.2;
      L.z = this.root.position.z;
    }
  }

  // Cabin point at the open right door, in the helicopter's own space.  The
  // same transform as doorPos(): the root quaternion carries the climb pitch
  // and the roll into the turn, so the rider leans with the aircraft.
  cabinPos(out) {
    out.set(0.85, RIDER_Y, 1.0).applyQuaternion(this.root.quaternion).add(this.root.position);
    return out;
  }

  _carryPassenger() {
    const p = this.passenger;
    if (!p || !p.pos) return;
    this.cabinPos(p.pos);
    if (p.vel) p.vel.set(0, 0, 0);
    p.grounded = true;
    p.mode = 'ground';
    p.crouch = true;
    const yaw = this.yaw + Math.PI / 2;
    p.yaw = yaw;
    p.aimYaw = yaw;
    if (p.rig && p.rig.root) {
      p.rig.root.position.copy(p.pos);
      p.rig.root.rotation.set(0, yaw, 0);
    }
  }

  _updateFlyover(dt) {
    this.flyT += dt;
    const t = clamp(this.flyT / this.flyDur, 0, 1);
    this.pos.set(lerp(-160, 160, t), 55 + Math.sin(t * Math.PI) * 10, lerp(120, -120, t));
    this.yaw = Math.atan2(320, -240);
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.yaw, 0);
    if (t >= 1) { this.state = 'idle'; this.root.visible = false; this._stopSound(); }
  }

  _wash() {
    const G = this.G;
    if (!G.fx) return;
    const x = this.root.position.x, z = this.root.position.z;
    const r = G.rngFx;
    if (typeof G.fx.dust === 'function') G.fx.dust(x + r.range(-3, 3), 0.2, z + r.range(-3, 3), r.range(1.5, 3));
    if (typeof G.fx.debris === 'function' && r.chance(0.3)) G.fx.debris('paper', x + r.range(-4, 4), 0.3, z + r.range(-4, 4), 1, 2);
    if (typeof G.fx.dust === 'function' && r.chance(0.5)) G.fx.dust(x + r.range(-5, 5), 0.5, z + r.range(-5, 5), r.range(2, 4));
  }

  // -------------------------------------------------------------------------
  arrive() {
    this.root.visible = true;
    this.state = 'approach';
    this.path = this._makeApproachPath();
    this.pathT = 0;
    this.pathDur = 14;
    this.rotorTarget = 20;
    this.path.getPoint(0, this.pos);
    this.prevPos.copy(this.pos);
    this.prevVel.set(0, 0, 0);
    this.root.position.copy(this.pos);
    this._startSound();
    if (this.cone) this.cone.visible = true;
  }

  board() {
    if (this.state !== 'ground') this.state = 'ground';
    this.state = 'takeoff';
    this.takeoffT = 0;
    this.padX = this.pos.x;
    this.padZ = this.pos.z;
    this.rotorTarget = 24;
    if (this.cone) this.cone.visible = false;
  }

  flyover() {
    this.root.visible = true;
    this.state = 'flyover';
    this.flyT = 0;
    this.flyDur = 18;
    this.rotorTarget = 22;
    this._startSound();
    if (this.cone) this.cone.visible = false;
  }

  reset() {
    this.state = 'idle';
    this.root.visible = false;
    this.rotorTarget = 0;
    this.rotorSpeed = 0;
    this.gunnerT = 0;
    this.gunnerLeft = 0;
    this.gunnerShotT = 0;
    this.passenger = null;
    this._stopSound();
    if (this.doorLight) {
      this.doorLight.intensity = 0;
      this.doorLight.x = this.root.position.x + 1.4;
      this.doorLight.y = this.root.position.y + 1.2;
      this.doorLight.z = this.root.position.z;
    }
    if (this.cone) this.cone.visible = false;
    if (this.light) this.light.intensity = 0;
    if (this.doorLight) this.doorLight.intensity = 0;
  }

  doorPos(out) {
    out.set(1.4, 1.2, 0.5).applyQuaternion(this.root.quaternion).add(this.root.position);
    return out;
  }

  _startSound() {
    const G = this.G;
    if (!G.audio || typeof G.audio.play !== 'function') return;
    this._stopSound();
    try {
      this.sound = G.audio.play('heli', { x: this.root.position.x, y: this.root.position.y, z: this.root.position.z, vol: 0.8, rate: 1, loop: true });
    } catch (e) { this.sound = null; }
  }

  _stopSound() {
    if (this.sound) { try { this.sound.stop(); } catch (e) { /* already stopped */ } this.sound = null; }
  }
}
