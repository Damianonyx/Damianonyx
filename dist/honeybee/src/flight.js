import * as THREE from 'three';
import { Bees } from './beemodel.js';
import { clamp, lerp, smooth, rng, TAU, DEG, noise1 } from './util.js';
import { SF, discHeight, sfPoint, HIVE, groundY, streamDist, streamS, streamPoint, WEB, DRIP } from './layout.js';
import { pose, pathNear, CUES } from './camera.js';
import { lit, casts, U } from './shared.js';
import { Geo, V, at } from './geo.js';

// ---------------------------------------------------------------------------
// Flight: bees in the air.  Closed-form paths (no per-frame simulation) so every
// frame is a pure function of t.  Three populations:
//  - hive front traffic (arriving / departing / orientation flights)
//  - the return company of 9 that flies home alongside the camera
//  - flower-field workers and two outbound crossers
// ---------------------------------------------------------------------------

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3(), _bank = new THREE.Vector3();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _look = new THREE.Matrix4();
const _e = new THREE.Euler();

// ---------------------------------------------------------------------------
// helpers
function faceDir(dir, up, bank, outQ) {
  // body faces -z; build a basis with forward = dir, up ~ up, then bank about forward
  _f.copy(dir).normalize();
  _r.crossVectors(_f, up);
  if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0);
  _r.normalize();
  _u.crossVectors(_r, _f).normalize();
  _m.makeBasis(_r, _u, _f.clone().negate());
  outQ.setFromRotationMatrix(_m);
  if (bank !== 0) {
    _bank.set(0, 0, 1).applyQuaternion(outQ); // local forward
    _e.set(0, 0, bank);
    const bq = new THREE.Quaternion().setFromEuler(_e);
    outQ.multiply(bq);
  }
  return outQ;
}

// pitch: abdomen lower when slow (-15 deg about local right), level when fast
function pitchQuat(base, pitch, outQ) {
  _e.set(pitch, 0, 0);
  const pq = new THREE.Quaternion().setFromEuler(_e);
  outQ.copy(base).multiply(pq);
  return outQ;
}

// ---------------------------------------------------------------------------
// 1) Hive-front traffic: a set of closed-form loops around the hive front.
// Each bee has a seed; its path is a small arc / hover / landing blend.
const HIVE_FRONT = { count: 26, seed: 4242 };
const hiveBees = [];
function initHiveBees() {
  const r = rng(HIVE_FRONT.seed);
  for (let i = 0; i < HIVE_FRONT.count; i++) {
    const kind = r.pick(['arrive', 'depart', 'hover', 'land']);
    hiveBees.push({
      kind,
      phase: r.range(0, TAU),
      speed: r.range(0.5, 1.1),
      radius: r.range(6, 26),
      height: r.range(38, 60),
      cx: r.range(-14, 14),
      cz: r.range(-46, -30),
      arc: r.range(0.6, 1.8),
      seed: r(),
      landT: r.range(0, 1),
      size: r.range(0.9, 1.08),
    });
  }
}

// evaluate one hive-front bee at time t -> position, quaternion, fly, wing
function evalHive(b, t, outP, outQ) {
  const tt = t * b.speed + b.phase;
  let fly = 1, wing = 1;
  if (b.kind === 'hover') {
    // small sweeping arc in front of the board, facing the hive
    const a = tt * 0.7;
    outP.set(b.cx + Math.cos(a) * b.radius * 0.4, b.height + Math.sin(a * 1.3) * 1.5, b.cz + Math.sin(a) * b.radius * 0.4);
    _v.set(0, b.height, -30).sub(outP).normalize(); // face the hive
    faceDir(_v, _u.set(0, 1, 0), Math.sin(a) * 0.2, outQ);
    fly = 1; wing = 1;
  } else if (b.kind === 'arrive') {
    // come from the meadow toward the board, then land
    const cyc = (tt * 0.12 + b.landT) % 1;
    const approach = smooth(0, 0.7, cyc);
    const land = smooth(0.7, 0.95, cyc);
    const start = _v.set(b.cx + 60, b.height + 20, b.cz - 90);
    const end = _v2.set(b.cx, 40.2, b.cz + 4);
    outP.lerpVectors(start, end, approach);
    outP.y += Math.sin(approach * Math.PI) * 6;
    // direction of travel
    const dir = _v2.clone().sub(start).normalize();
    faceDir(dir, _u.set(0, 1, 0), Math.sin(tt) * 0.15, outQ);
    fly = 1 - land; wing = 1 - land * 0.9;
    if (land > 0.9) { outP.y = 40.05; }
  } else if (b.kind === 'depart') {
    const cyc = (tt * 0.12 + b.landT) % 1;
    const takeoff = smooth(0, 0.3, cyc);
    const out = _v.set(b.cx, 40.2, b.cz + 4);
    const away = _v2.set(b.cx + 50, b.height + 24, b.cz - 80);
    outP.lerpVectors(out, away, takeoff);
    outP.y += Math.sin(takeoff * Math.PI) * 4;
    const dir = away.clone().sub(out).normalize();
    faceDir(dir, _u.set(0, 1, 0), Math.sin(tt * 1.3) * 0.2, outQ);
    fly = takeoff; wing = takeoff;
  } else { // land
    const cyc = (tt * 0.1 + b.landT) % 1;
    const a = cyc * TAU;
    outP.set(b.cx + Math.cos(a) * b.radius * 0.3, b.height + Math.sin(a * 2) * 2, b.cz + Math.sin(a) * b.radius * 0.3);
    const dir = _v.set(-Math.sin(a), 0, Math.cos(a)).normalize();
    faceDir(dir, _u.set(0, 1, 0), 0.1 * Math.sin(a * 2), outQ);
    fly = 1; wing = 1;
  }
  return { fly, wing };
}

// ---------------------------------------------------------------------------
// 2) Return company: 9 bees following pose(t+dt) with offsets, thinning out
// before the landing.  Two ride close (rides:true).
const COMPANY = { count: 9, seed: 777 };
const company = [];
function initCompany() {
  const r = rng(COMPANY.seed);
  for (let i = 0; i < COMPANY.count; i++) {
    company.push({
      ahead: r.range(12, 70),
      side: r.range(6, 40) * (r() < 0.5 ? -1 : 1),
      vert: r.range(3, 18) * (r() < 0.5 ? -1 : 1),
      rhythm: r.range(0.3, 0.9),
      phase: r.range(0, TAU),
      wander: r.range(0.5, 1.5),
      close: i < 2,
      size: r.range(0.9, 1.08),
      seed: r(),
      landSpot: r.range(0, 1),
    });
  }
}

const _cp = new THREE.Vector3(), _cq = new THREE.Quaternion(), _cf = new THREE.Vector3(), _cr = new THREE.Vector3(), _cu = new THREE.Vector3();
function evalCompany(b, t, outP, outQ) {
  // follow the camera's own path a little ahead
  const tt = clamp(t + b.ahead / 120, 0, 45);
  const view = pose(tt);
  _cp.copy(view.pos); _cq.copy(view.quat);
  _cf.set(0, 0, -1).applyQuaternion(_cq);
  _cr.set(1, 0, 0).applyQuaternion(_cq);
  _cu.set(0, 1, 0).applyQuaternion(_cq);
  // slow relative wandering
  const w = t * b.rhythm + b.phase;
  const wx = noise1(w, b.seed * 91) * b.wander;
  const wy = noise1(w * 1.2, b.seed * 57) * b.wander * 0.6;
  const wz = noise1(w * 0.8, b.seed * 33) * b.wander;
  outP.copy(_cp)
    .addScaledVector(_cf, b.ahead + wx * 6)
    .addScaledVector(_cr, b.side + wz * 5)
    .addScaledVector(_cu, b.vert + wy * 4);
  // thin out before landing (t>36): spread toward the board
  const thin = smooth(36, 37.4, t);
  if (thin > 0) {
    const bx = -12 + b.landSpot * 24;
    outP.lerp(_v.set(bx, 40.3, -34 - b.landSpot * 4), thin);
  }
  // orientation: face travel direction (camera forward), bank with wandering
  const dir = _cf.clone().addScaledVector(_cr, wx * 0.3).normalize();
  const bank = clamp(wx * 0.4 + wz * 0.2, -0.6, 0.6);
  faceDir(dir, _cu, bank, outQ);
  const speed = 1;
  pitchQuat(outQ, lerp(-15 * DEG, 0, clamp(speed / 3, 0, 1)), outQ);
  return { fly: 1, wing: 1 };
}

// ---------------------------------------------------------------------------
// 3) Flower-field workers: ~14 bees working flowers 1-5 m away, crossing now
// and then 25-60 cm in front of the camera.
const FIELD = { count: 14, seed: 31337 };
const fieldBees = [];
function initField() {
  const r = rng(FIELD.seed);
  for (let i = 0; i < FIELD.count; i++) {
    // pick a flower near the field
    const fx = r.range(40, 460), fz = r.range(-1330, -880);
    fieldBees.push({
      fx, fz, fy: groundY(fx, fz) + r.range(8, 30),
      radius: r.range(4, 16),
      speed: r.range(0.4, 1.0),
      phase: r.range(0, TAU),
      cross: r() < 0.4,
      crossPhase: r.range(0, TAU),
      size: r.range(0.9, 1.08),
      seed: r(),
    });
  }
}

function evalField(b, t, outP, outQ) {
  const tt = t * b.speed + b.phase;
  if (b.cross) {
    // cross in front of the camera: a straight line through a point 25-60 cm ahead
    const view = pose(t);
    _cp.copy(view.pos); _cq.copy(view.quat);
    _cf.set(0, 0, -1).applyQuaternion(_cq);
    _cr.set(1, 0, 0).applyQuaternion(_cq);
    const ahead = 25 + (b.seed * 35);
    const centre = _v.copy(_cp).addScaledVector(_cf, ahead);
    const a = (t * 0.5 + b.crossPhase) % TAU;
    const off = Math.cos(a) * 40;
    outP.copy(centre).addScaledVector(_cr, off).addScaledVector(_cu.set(0, 1, 0), Math.sin(a * 1.3) * 6);
    const dir = _cr.clone().multiplyScalar(-Math.sin(a)).add(_cu.set(0, 1, 0).multiplyScalar(Math.cos(a * 1.3) * 0.3)).normalize();
    faceDir(dir, _cu.set(0, 1, 0), Math.sin(a) * 0.3, outQ);
    return { fly: 1, wing: 1 };
  }
  // orbit a flower
  const a = tt * 0.8;
  outP.set(b.fx + Math.cos(a) * b.radius, b.fy + Math.sin(a * 1.7) * 3, b.fz + Math.sin(a) * b.radius);
  const dir = _v.set(-Math.sin(a), Math.cos(a * 1.7) * 0.3, Math.cos(a)).normalize();
  faceDir(dir, _u.set(0, 1, 0), Math.sin(a) * 0.25, outQ);
  return { fly: 1, wing: 1 };
}

// ---------------------------------------------------------------------------
// 4) Two outbound crossers at ~11.8 and ~14.6, passing with 20 cm to spare
const CROSSERS = [
  { t0: 11.8, seed: 11 },
  { t0: 14.6, seed: 22 },
];
function evalCrosser(c, t, outP, outQ) {
  const dt = t - c.t0;
  const view = pose(c.t0);
  _cp.copy(view.pos); _cq.copy(view.quat);
  _cf.set(0, 0, -1).applyQuaternion(_cq);
  _cr.set(1, 0, 0).applyQuaternion(_cq);
  _cu.set(0, 1, 0).applyQuaternion(_cq);
  // approach from the side, pass 20 cm to the right, leave
  const span = 3.0; // seconds around the crossing
  const k = clamp(dt / span + 0.5, 0, 1);
  const side = 20;
  const along = lerp(-60, 60, k);
  const across = side + Math.sin(k * Math.PI) * 4;
  outP.copy(_cp)
    .addScaledVector(_cf, along)
    .addScaledVector(_cr, across)
    .addScaledVector(_cu, Math.sin(k * Math.PI) * 3);
  const dir = _cf.clone().multiplyScalar(1).addScaledVector(_cr, 0.2).normalize();
  faceDir(dir, _cu, Math.sin(k * Math.PI) * 0.3, outQ);
  return { fly: 1, wing: 1 };
}

// ---------------------------------------------------------------------------
// main builder
export async function buildFlight(ctx) {
  const { breathe } = ctx;
  initHiveBees(); initCompany(); initField();
  await breathe();

  const nearBees = new Bees({ count: 10, detail: 'near', rides: true });
  const farBees = new Bees({ count: 60, detail: 'far', rides: true });
  const group = new THREE.Group(); group.add(nearBees.group); group.add(farBees.group);
  const over = new THREE.Group(); over.add(nearBees.over); over.add(farBees.over);

  const _pos = new THREE.Vector3(), _quat = new THREE.Quaternion();
  const _cp = new THREE.Vector3();

  function update(t, camera, view) {
    const vis = t >= 5 && t <= 39.6;
    group.visible = vis; over.visible = vis;
    if (!vis) return;
    _cp.copy(view.pos);

    let nearCount = 0, farCount = 0;
    const nearList = [];

    function consider(p, q, fly, wing, size, seed, rides, gait) {
      const d = p.distanceTo(_cp);
      if (d > 900) return; // skip beyond 9 m
      if (d < 45 && nearCount < 10) { nearList.push([d, p.clone(), q.clone(), fly, wing, size, seed, rides, gait]); }
      else if (farCount < 60) {
        farBees.put(farCount, p, q, { size, gait: gait || 0, walk: 0, fly, wing, head: [0, 0], probe: 0, ant: [0, 0], breathe: t * 2 + seed * 10, pollen: 0, seed });
        farCount++;
      }
    }

    // hive front traffic (t 5..12 and 32..39.6)
    if ((t >= 5 && t <= 12) || (t >= 32 && t <= 39.6)) {
      for (let i = 0; i < hiveBees.length; i++) {
        const b = hiveBees[i];
        const r = evalHive(b, t, _pos, _quat);
        consider(_pos, _quat, r.fly, r.wing, b.size, b.seed, false, 0);
      }
    }
    // return company (31.2..36.8)
    if (t >= 31.2 && t <= 36.8) {
      for (let i = 0; i < company.length; i++) {
        const b = company[i];
        const r = evalCompany(b, t, _pos, _quat);
        consider(_pos, _quat, r.fly, r.wing, b.size, b.seed, b.close, 0);
      }
    }
    // flower field (16..27)
    if (t >= 16 && t <= 27) {
      for (let i = 0; i < fieldBees.length; i++) {
        const b = fieldBees[i];
        const r = evalField(b, t, _pos, _quat);
        consider(_pos, _quat, r.fly, r.wing, b.size, b.seed, false, 0);
      }
    }
    // crossers
    for (let i = 0; i < CROSSERS.length; i++) {
      const c = CROSSERS[i];
      if (Math.abs(t - c.t0) < 1.6) {
        const r = evalCrosser(c, t, _pos, _quat);
        consider(_pos, _quat, r.fly, r.wing, 1.0, c.seed, false, 0);
      }
    }

    // near pool: nearest first
    nearList.sort((a, b) => a[0] - b[0]);
    for (let k = 0; k < nearList.length && nearCount < 10; k++) {
      const [d, p, q, fly, wing, size, seed, rides, gait] = nearList[k];
      nearBees.put(nearCount, p, q, { size, gait, walk: 0, fly, wing, head: [0, 0], probe: 0, ant: [0, 0], breathe: t * 2 + seed * 10, pollen: 0, seed });
      nearCount++;
    }
    nearBees.setCount(nearCount); nearBees.commit();
    farBees.setCount(farCount); farBees.commit();
  }

  return { group, over, from: 5, to: 39.6, update };
}
