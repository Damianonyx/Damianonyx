/* LAST EXTRACTION — extended film material.
 *
 * The six recorded scenes live in demo.js and never change.  This module adds
 * the five extra scenes of the long cut plus the two film orders.
 *
 * A scene descriptor is a plain object with:
 *   id      string, also used as the SEGMENTS id in demo.js
 *   dur     seconds of scene time
 *   tod     time of day applied on entry
 *   warmup  seconds of simulation settled before the scene starts
 *   setup(d)      one-shot state, called after _applySegmentTod
 *   post(d)       one-shot state, called after the warm-up
 *   script(d)     generator method, the bot's behaviour for the scene
 *   update(d,t,dt) per-frame segment direction (may be empty)
 *   shot(d,t,dt,c) per-frame camera; c is the reused object built by demo.js.
 *   In that object c.p is the smoothed position vector of the soldier and
 *   c.pl is the player object itself (the only place aimYaw lives), so aim
 *   reads must go through c.pl.aimYaw, never c.p.aimYaw.
 *   hud(t)      HUD opacity for this scene time
 *   overlay(t)  null, or { title, end, fade, lb } (lb is 0..1 bar strength)
 *
 * d is the Demo instance; everything it exposes is the same surface the six
 * built-in scenes use.
 */

import * as THREE from '../../vendor/three.module.js';
import { clamp, lerp, smoothstep } from '../core/math.js';

const DEG = Math.PI / 180;
const GROUND = { x: 0, y: 0, z: 0 };

/* -------------------------------------------------------------------------
 * shared helpers
 * ------------------------------------------------------------------------- */

// Per-scene state: one object per scene, created in setup(), reset on every
// entry so a seek back into the scene starts from a clean slate.
function xs(d, init) {
  const o = Object.assign({ cut: false, yaw: null, look: null }, init);
  d._xs = o;
  return o;
}

function groundY(d, x, z) {
  const G = d.G;
  if (G.physics && typeof G.physics.ground === 'function') {
    const y = G.physics.ground(x, z);
    return (typeof y === 'number' && isFinite(y)) ? y : 0;
  }
  if (G.level && typeof G.level.groundY === 'function') {
    const y = G.level.groundY(x, z);
    return (typeof y === 'number' && isFinite(y)) ? y : 0;
  }
  return 0;
}

// Hard relocation used by the mid-scene cuts.  Mirrors what demo.js
// _doRescueCut does for the player and the bot: the world position, the aim,
// the carried civilian and every piece of bot path/aim state are rebuilt so
// the next frame is already correct, and the camera is told to cut.
function teleport(d, x, z, yaw, carry) {
  const G = d.G, p = G.player, bot = d.bot;
  if (!p) return;
  const y = groundY(d, x, z);
  p.pos.set(x, y, z);
  p.vel.set(0, 0, 0);
  p.nudge.set(0, 0, 0);
  p.yaw = yaw;
  p.aimYaw = yaw;
  p.aimPitch = 0;
  p.mode = 'ground';
  p.grounded = true;
  p.crouch = false;
  p.climb = null;
  p.ladder = null;
  p.putdown = null;
  p.ragdoll = null;
  p.grabbedBy = null;
  p.healing = false;
  p.meleeActive = false;
  p.grenadeActive = false;
  p.hurt = 0;
  p.flinch = 0;
  p.carrying = carry || null;
  if (carry) {
    p.carryT = 1.4;
    p.carryAttached = true;
    carry.state = 'carried';
    if (typeof carry.blendLambda === 'number') carry.blendLambda = 14;
    if ('firstPose' in carry) carry.firstPose = false;
    if (carry.liftFromPos && carry.liftFromQuat) {
      carry.liftFromPos.copy(p.pos);
      carry.liftFromQuat.setFromAxisAngle(GROUND.vUp || (GROUND.vUp = new THREE.Vector3(0, 1, 0)), yaw);
    }
    if (carry.pos) carry.pos.copy(p.pos);
  } else {
    p.carryT = 0;
    p.carryAttached = false;
  }
  if (p.rig && p.rig.root) {
    if (typeof p.rig.reset === 'function') p.rig.reset();
    p.rig.root.visible = true;
    p.rig.root.position.copy(p.pos);
    p.rig.root.rotation.set(0, yaw, 0);
    if (typeof p.rig.solve === 'function') p.rig.solve();
  }
  if (p.anim && typeof p.anim.update === 'function') p.anim.update(0);
  if (bot) {
    bot.path = null;
    bot.repath = 0;
    bot._goalKey = '';
    bot._unstick = null;
    bot._stuckT = 0;
    bot._stuckTotal = 0;
    bot._stuckAction = 0;
    bot._lastPos.copy(p.pos);
    bot._aimInit = false;
    bot._aimVelYaw = 0;
    bot._aimVelPitch = 0;
    bot._aimYaw = yaw;
    bot._aimPitch = 0;
    bot.aimYaw = yaw;
    bot.aimPitch = 0;
    bot._prevTargetYaw = yaw;
    bot._prevTargetPitch = 0;
    bot._targetLockT = 0;
    bot._threat = null;
    bot._evadeAmount = 0;
    bot._evadeRun = false;
    bot._evadeT = 0;
    bot._pathHoldT = 0;
    bot._grenadeHold = 0;
    bot.aimOverride = null;
    bot._stopMove();
  }
  d._cut = true;
  d._shotKey = '';
}

// True when the soldier is actually on the climb solve for this frame.
function isClimbing(p) {
  return !!p && (p.mode === 'climb' || p.climb !== null && p.climb !== undefined);
}

// Put a freshly spawned infected into an aggressive, deterministic state.
function chase(z, p, hpMax) {
  if (!z) return z;
  z.state = 'chase';
  z.alert = 1;
  z.memory = 8;
  z.target = p;
  if (z.lastSeen && p) z.lastSeen.copy(p.pos);
  if (typeof hpMax === 'number' && isFinite(hpMax)) {
    z.hp = Math.min(z.hp, hpMax);
    z.maxHp = Math.min(z.maxHp, hpMax);
  }
  return z;
}

// Release a rig back to the pool exactly the way Demo._clearZombies does, so
// a mid-scene reset never leaks skeletons.
function releaseRig(d, z) {
  if (!z || !z.rig) return;
  const Z = d.G.zombies;
  if (Z && typeof Z._releaseRig === 'function') { try { Z._releaseRig(z.rig); } catch (e) { /* pool optional */ } }
  else if (typeof z.rig.dispose === 'function') { try { z.rig.dispose(); } catch (e) { /* optional */ } }
}

// Remove every living infected (optionally only those in a list) from the
// simulation and give their rigs back to the pool.  A rig that is back in the
// pool must not stay referenced by a zombie, so the entry is spliced out of
// Z.list instead of being marked dead in place.  Corpses and ragdolls are left
// alone: they are the evidence of the fight that just happened.
function killLiving(d, list) {
  const Z = d.G.zombies;
  if (!Z || !Array.isArray(Z.list)) return;
  for (let i = Z.list.length - 1; i >= 0; i--) {
    const z = Z.list[i];
    if (!z || z.dead) continue;
    if (list && list.indexOf(z) < 0) continue;
    Z.list.splice(i, 1);
    releaseRig(d, z);
    z.rig = null;
  }
}

// Smoothed framing yaw for an over-the-shoulder shot.  The value lives in the
// scene state, is captured on the first frame after a cut and then follows the
// wanted yaw at no more than 1.2 rad/s, so the soldier's fast aim snaps never
// whip the camera around.
function smoothYaw(s, want, dt) {
  const step = 1.2 * Math.max(0, Math.min(1 / 30, dt || 0));
  // A non-finite want (missing player, NaN aim) must never enter the state:
  // keep the previous value, or fall back to 0 on the very first frame.
  if (typeof want !== 'number' || !isFinite(want)) {
    s.yaw = (typeof s.yaw === 'number' && isFinite(s.yaw)) ? s.yaw : 0;
    return s.yaw;
  }
  if (s.yaw === null || s.yaw === undefined || !isFinite(s.yaw)) { s.yaw = want; return s.yaw; }
  let d = want - s.yaw;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  if (Math.abs(d) <= step) s.yaw = want;
  else s.yaw += (d > 0 ? 1 : -1) * step;
  return s.yaw;
}

// Over-the-shoulder framing.  yaw is the smoothed framing yaw, never the raw
// aimYaw.  forward = (sin yaw, cos yaw), right = (cos yaw, -sin yaw).
function ots(c, yaw, back, side, up, ahead) {
  const p = c.p;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  c.pos.set(p.x - fx * back + rx * side, p.y + up, p.z - fz * back + rz * side);
  c.look.set(p.x + fx * ahead, p.y + 1.3, p.z + fz * ahead);
  c.ots = true;
}

// -------------------------------------------------------------------------
// TRAVERSE — 8 s.  Alley run, hard cut, barrier vault, turn and fight.
// -------------------------------------------------------------------------

const TRAVERSE_START = { x: -38.9, z: 64, yaw: Math.PI };
const TRAVERSE_CUT = { x: -2.7, z: -17.4, yaw: Math.PI };
const TRAVERSE_RUNNERS_A = [[-39.4, 73.5], [-38.7, 75.0], [-39.2, 77.0]];
const TRAVERSE_RUNNERS_B = [[-2.0, -7.5], [-3.4, -6.5], [-0.6, -5.6]];
const TRAVERSE_VAULT_CAM = { x: -5.5, y: 2.15, z: -27.4 };

function traverseSetup(d) {
  const s = xs(d, {
    runnersA: [], runnersB: [], vaultLook: null, cutDone: false,
  });
  d._setupCommon(1);
  d._setPlayer(TRAVERSE_START.x, TRAVERSE_START.z, TRAVERSE_START.yaw, { light: false });
  d._setEnvironment(0.2, 0.8, 0.3, 'music_combat');
  const p = d.G.player;
  for (let i = 0; i < TRAVERSE_RUNNERS_A.length; i++) {
    const z = d._spawnZ('runner', TRAVERSE_RUNNERS_A[i][0], TRAVERSE_RUNNERS_A[i][1], { yaw: TRAVERSE_START.yaw, state: 'chase', alert: 1 });
    chase(z, p, 60);
    if (z) s.runnersA.push(z);
  }
}

function traverseUpdate(d, t, dt) {
  const s = d._xs;
  if (!s || s.cutDone || t < 4.0) return;
  s.cutDone = true;
  s.cut = true;
  s.yaw = null;
  // The alley runners are gone: this is a new piece of street, not a continuation.
  killLiving(d, s.runnersA);
  s.runnersA.length = 0;
  teleport(d, TRAVERSE_CUT.x, TRAVERSE_CUT.z, TRAVERSE_CUT.yaw, null);
  const p = d.G.player;
  for (let i = 0; i < TRAVERSE_RUNNERS_B.length; i++) {
    const z = d._spawnZ('runner', TRAVERSE_RUNNERS_B[i][0], TRAVERSE_RUNNERS_B[i][1], { yaw: 0, state: 'chase', alert: 1 });
    chase(z, p, 60);
    if (z) s.runnersB.push(z);
  }
}

function* traverseScript(d) {
  const s = d._xs, bot = d.bot;
  bot.setWeapon('rifle');
  bot.setLight(false);
  yield* bot.moveTo(-38.9, 42, { stop: 0.4, run: true, fight: false, peaceful: true, timeout: 4.0 });
  // The cut is fired by update() at t = 4.0; the script only waits for it.
  yield* bot.waitUntil(() => s.cut, 2.0);
  // The barrier's south face is at z -21.7 and the climb reach is 1.0 m, so
  // he has to stand at z -21.2 or closer: 1.15 m away only produces a hop.
  yield* bot.moveTo(-2.7, -21.2, { stop: 0.15, run: true, fight: false, peaceful: true, timeout: 1.4 });
  // Vault the 1.0 m concrete barrier at z -22.
  yield* bot.climb();
  // If the first attempt only hopped (still south of the barrier), try once
  // more from wherever he ended up.
  if (!isClimbing(d.G.player) && d.G.player && d.G.player.pos.z > -22) {
    yield* bot.climb();
  }
  yield* bot.moveTo(-2.4, -27.0, { stop: 0.4, run: true, fight: false, peaceful: true, timeout: 1.0 });
  yield* bot.fight({ duration: 2.5, leash: { x: -2.4, z: -27.0, r: 2.5 } });
}

function traverseShot(d, t, dt, c) {
  const s = d._xs, p = c.p;
  c.addSubj(c._chest.set(p.x, p.y + 1.3, p.z));
  if (t < 4.0) {
    // Running ahead of him, looking back: the three runners stay readable.
    c.key = 'traverse:lead';
    c.fov = 50;
    c.blend = 1;
    c.ots = false;
    const yaw = TRAVERSE_START.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    // Keep the camera on the wall side of the open dumpster (edge x -38.97,
    // z 46.8..49.0): with p.x drifting -38.90..-39.24, x = p.x - side stays
    // between -38.35 and -38.48, inside the brick wall at x = -38.0.
    const side = lerp(-0.55, -0.76, clamp(t / 4, 0, 1));
    c.pos.set(p.x + fx * 4.0 + rx * side, p.y + 1.15, p.z + fz * 4.0 + rz * side);
    c.look.set(p.x, p.y + 1.15, p.z);
  } else if (t < 6.4) {
    // Locked off north of the barrier while he vaults it.
    c.key = 'traverse:vault';
    c.fov = 44;
    c.blend = 1;
    c.ots = false;
    c.pos.set(TRAVERSE_VAULT_CAM.x, TRAVERSE_VAULT_CAM.y, TRAVERSE_VAULT_CAM.z);
    if (!s.vaultLook) s.vaultLook = new THREE.Vector3(p.x, p.y + 0.85, p.z);
    const k = 1 - Math.exp(-Math.max(dt, 0) / 0.18);
    s.vaultLook.x += (p.x - s.vaultLook.x) * k;
    s.vaultLook.y += (p.y + 0.85 - s.vaultLook.y) * k;
    s.vaultLook.z += (p.z - s.vaultLook.z) * k;
    c.look.copy(s.vaultLook);
  } else {
    // Over the shoulder into the street he just vaulted into.  The framing
    // yaw is not his aim: he still faces north when the shot starts, so the
    // camera is based on 0 (looking south at the barrier) and may only follow
    // his aim by +-0.35 rad around it.  s.yaw starts at 0 for this shot.
    c.key = 'traverse:turn';
    c.fov = 54;
    c.blend = 1;
    const aim = (c.pl && typeof c.pl.aimYaw === 'number' && isFinite(c.pl.aimYaw)) ? c.pl.aimYaw : 0;
    const want = clamp(aim, -0.35, 0.35);
    if (s.yaw === null || s.yaw === undefined || !isFinite(s.yaw)) s.yaw = 0;
    const yaw = smoothYaw(s, want, dt);
    ots(c, yaw, 3.0, 0.75, 1.6, 9);
  }
}

// -------------------------------------------------------------------------
// HOSPITAL — 10 s.  Corridor walk, the stalker wakes, cut, carry out.
// -------------------------------------------------------------------------

const HOSP_START = { x: 22.4, z: -10.0, yaw: Math.PI / 2 };
const HOSP_CUT = { x: 42.0, z: -10.0, yaw: -Math.PI / 2 };
const HOSP_WALK_END = 2.6;
const HOSP_CUT_T = 6.4;

function hospSetup(d) {
  const s = xs(d, { stalker: null, walker: null, carry: null, growled: false });
  d._setupCommon(3);
  d._setPlayer(HOSP_START.x, HOSP_START.z, HOSP_START.yaw, { light: true });
  d._setEnvironment(0.4, 0.6, 0.4, 'music_tension');
  const p = d.G.player;
  s.stalker = d._spawnZ('stalker', 42, -10.0, { yaw: -Math.PI / 2, state: 'dormant', alert: 0, pose: 'stand' });
  s.walker = d._spawnZ('walker', 35.5, -10.6, { yaw: -Math.PI / 2, state: 'dormant', alert: 0, pose: 'stand' });
  if (s.walker) { s.walker.hp = Math.min(s.walker.hp, 60); s.walker.maxHp = Math.min(s.walker.maxHp, 60); }
  s.carry = d._findCiv('Dr. Ellen Shaw') || d._findCiv('Ellen Shaw');
  if (p) p.hp = 100;
}

// The stalker wakes up.  The only stalker voice in the bank is the hiss, and
// it is stamped at the stalker itself so the corridor direction is right.
function hospGrowl(d) {
  const A = d.G.audio, s = d._xs;
  if (!A || typeof A.play !== 'function') return;
  const z = s && s.stalker;
  const x = (z && z.pos) ? z.pos.x : 42;
  const y = (z && z.pos) ? z.pos.y + 1.6 : 1.6;
  const zz = (z && z.pos) ? z.pos.z : -10;
  try { A.play('stalker_hiss', { x: x, y: y, z: zz, vol: 0.8 }); } catch (e) { /* audio optional */ }
}

function hospUpdate(d, t, dt) {
  const s = d._xs;
  if (!s) return;
  const p = d.G.player;
  if (t > 2.2 && s.stalker && !s.stalker.dead && s.stalker.state === 'dormant') {
    chase(s.stalker, p, 110);
    if (!s.growled) { s.growled = true; hospGrowl(d); }
  }
  if (t > 3.4 && s.walker && !s.walker.dead && s.walker.state === 'dormant') {
    chase(s.walker, p, 60);
  }
  if (!s.cut && t >= HOSP_CUT_T) {
    s.cut = true;
    s.yaw = null;
    // The corridor is cleared behind him: he is already out of the ward with
    // the doctor on his back.
    killLiving(d, null);
    s.stalker = null;
    s.walker = null;
    teleport(d, HOSP_CUT.x, HOSP_CUT.z, HOSP_CUT.yaw, s.carry);
    const z = d._spawnZ('walker', 32.5, -10.4, { yaw: Math.PI / 2, state: 'chase', alert: 1 });
    chase(z, p, 40);
  }
}

function* hospScript(d) {
  const s = d._xs, bot = d.bot;
  bot.setWeapon('shotgun');
  bot.setLight(true);
  d._holdAim = true;
  yield* bot.moveTo(27.5, -10.0, { stop: 0.4, run: false, fight: false, timeout: 2.6 });
  d._holdAim = false;
  // The stalker is the only target before the cut: the fight ends the moment
  // it is down (or after 1.7 s), and the tight leash keeps him from backing
  // off through the side door and out of the corridor shot.
  if (!s.cut) {
    yield* bot.fight({
      duration: 1.7,
      leash: { x: 27.5, z: -10.0, r: 0.8 },
      stopWhen: () => !s.stalker || s.stalker.dead,
    });
  }
  // Advance down the corridor while shooting the walker.
  if (!s.cut) {
    yield* bot.moveTo(33.0, -10.0, { stop: 0.4, run: false, fight: true, timeout: 2.4 });
  }
  yield* bot.waitUntil(() => s.cut, 3.0);
  bot.setWeapon('pistol');
  bot.setLight(true);
  yield* bot.moveTo(34.5, -10.0, { stop: 0.4, run: false, fight: true, timeout: 3.6 });
}

function hospShot(d, t, dt, c) {
  const s = d._xs, p = c.p;
  c.addSubj(c._chest.set(p.x, p.y + 1.3, p.z));
  if (t < HOSP_WALK_END) {
    // The corridor is 2.8 m wide: the framing yaw is fixed at PI/2 (the
    // corridor axis), never his aim, and the position is clamped inside the
    // walls so the camera can never end up in them.
    c.key = 'hosp:walk';
    c.fov = 54;
    c.blend = 1;
    ots(c, Math.PI / 2, 2.5, 0.45, 1.6, 8);
    c.pos.z = clamp(c.pos.z, -11.0, -9.0);
  } else if (t < 5.0) {
    c.key = 'hosp:aim';
    c.fov = 46;
    c.blend = 1;
    ots(c, Math.PI / 2, 2.2, 0.5, 1.55, 9);
    c.pos.z = clamp(c.pos.z, -11.0, -9.0);
  } else if (t < HOSP_CUT_T) {
    // In front of him and low.  The direction is his start direction (+x),
    // not his aim: he is turning to fight, the camera is not.
    c.key = 'hosp:front';
    c.fov = 48;
    c.blend = 1;
    c.ots = false;
    const yaw = HOSP_START.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    c.pos.set(p.x + fx * 2.7 - rx * 0.7, p.y + 1.05, p.z + fz * 2.7 - rz * 0.7);
    c.pos.z = clamp(c.pos.z, -11.0, -9.0);
    c.look.set(p.x, p.y + 1.25, p.z);
  } else {
    // Carrying the doctor out.  Direction fixed to -x, the way he walks.
    c.key = 'hosp:carry';
    c.fov = 52;
    c.blend = 1;
    c.ots = false;
    const yaw = HOSP_CUT.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    c.pos.set(p.x + fx * 3.1 - rx * 0.75, p.y + 1.45, p.z + fz * 3.1 - rz * 0.75);
    c.look.set(p.x, p.y + 1.2, p.z);
    const civ = s.carry;
    if (civ && civ.pos) c.addSubj(c._second.set(civ.pos.x, civ.pos.y + 1.0, civ.pos.z));
  }
}

// -------------------------------------------------------------------------
// SIEGE — 10 s.  The checkpoint is already powered; the horde is already
// pressing the barrier line.  One barrel is the only thing that changes it.
// -------------------------------------------------------------------------

const SIEGE_START = { x: 0, z: -33, yaw: 0 };
const SIEGE_BARREL = { x: 1.8, z: -25.5 };
const SIEGE_BRUTE = [0.4, -15.5, 260];
const SIEGE_SPITTER = [-4.5, -19.5, 80];
const SIEGE_RUNNERS = [[-3.5, -12, 50], [3.8, -11.5, 50]];
const SIEGE_WALKERS = [
  [5, -20, 60], [-5.5, -24, 60], [2.2, -17, 60],
  [-1.6, -18.5, 60], [4.4, -25, 60], [0, -12.5, 60],
];

function siegeSetup(d) {
  const s = xs(d, { barrel: null, barrelGone: false });
  d._setupCommon(4);
  d._setPlayer(SIEGE_START.x, SIEGE_START.z, SIEGE_START.yaw, { light: true });
  d._setEnvironment(0.7, 1.0, 0.7, 'music_combat');
  const G = d.G, p = G.player;
  // The generator is already running: the checkpoint floods are on and the
  // mission is in its real defence state before the first frame.  A zero
  // holdRemaining would end the hold at once and start the boss, so the
  // defence clock is left running with 42 s on it and a third of the bar.
  d._setCheckpointLights(true);
  if (G.mission) {
    G.mission.generatorOn = true;
    G.mission.holdRemaining = 42;
    G.mission.progress = 33;
  }
  const gen = d._generatorEntity();
  if (gen) gen.on = true;
  s.barrel = d._addBarrel(SIEGE_BARREL.x, SIEGE_BARREL.z);
  const b = d._spawnZ('brute', SIEGE_BRUTE[0], SIEGE_BRUTE[1], { yaw: 0, state: 'chase', alert: 1 });
  chase(b, p, SIEGE_BRUTE[2]);
  const sp = d._spawnZ('spitter', SIEGE_SPITTER[0], SIEGE_SPITTER[1], { yaw: 0, state: 'chase', alert: 1 });
  chase(sp, p, SIEGE_SPITTER[2]);
  for (let i = 0; i < SIEGE_RUNNERS.length; i++) {
    const z = d._spawnZ('runner', SIEGE_RUNNERS[i][0], SIEGE_RUNNERS[i][1], { yaw: 0, state: 'chase', alert: 1 });
    chase(z, p, SIEGE_RUNNERS[i][2]);
  }
  for (let i = 0; i < SIEGE_WALKERS.length; i++) {
    const z = d._spawnZ('walker', SIEGE_WALKERS[i][0], SIEGE_WALKERS[i][1], { yaw: 0, state: 'chase', alert: 1 });
    chase(z, p, SIEGE_WALKERS[i][2]);
  }
}

function* siegeScript(d) {
  const s = d._xs, bot = d.bot;
  bot.setWeapon('rifle');
  bot.setLight(true);
  yield* bot.fight({ duration: 3.6, leash: { x: 0, z: -33, r: 2 } });
  // The barrel is the only thing that breaks the line.  Shoot it until it is
  // gone, for at most 1.4 s, then go back to the horde.
  if (s.barrel && !s.barrel.dead && !s.barrelGone) {
    yield* bot.shootAt(() => {
      if (!s.barrel || s.barrel.dead || s.barrel.exploded) { s.barrelGone = true; return null; }
      return SIEGE_BARREL_POINT.set(SIEGE_BARREL.x, 0.6, SIEGE_BARREL.z);
    }, 1.4, 'rifle');
  }
  yield* bot.fight({ duration: 5.0, leash: { x: 0, z: -33, r: 2.5 } });
}
const SIEGE_BARREL_POINT = new THREE.Vector3();

function siegeShot(d, t, dt, c) {
  const s = d._xs, p = c.p;
  if (t < 3.6) {
    c.key = 'siege:ots';
    c.fov = 55;
    c.blend = 1;
    c.addSubj(c._chest.set(p.x, p.y + 1.3, p.z));
    ots(c, smoothYaw(s, c.pl.aimYaw, dt), 2.9, 0.75, 1.6, 9);
  } else if (t < 6.4) {
    // Locked wide: the whole barrier line, the barrel and the crush.  No
    // subject correction — the frame is the point.  The look point is the
    // damped (0.35 s) midpoint between the soldier's chest and the barrier.
    c.key = 'siege:wide';
    c.fov = 58;
    c.blend = 1;
    c.ots = false;
    c.pos.set(-5.6, 1.6, -37.2 + 0.3 * (t - 3.6));
    if (!s.wideLook) s.wideLook = new THREE.Vector3();
    if (!s.wideWant) s.wideWant = new THREE.Vector3();
    const want = s.wideWant;
    want.set((p.x + 0.3) * 0.5, (p.y + 1.3 + 1.3) * 0.5, (p.z - 27.0) * 0.5);
    if (!s.wideInit) { s.wideInit = true; s.wideLook.copy(want); }
    else {
      const k = 1 - Math.exp(-Math.max(dt, 0) / 0.35);
      s.wideLook.x += (want.x - s.wideLook.x) * k;
      s.wideLook.y += (want.y - s.wideLook.y) * k;
      s.wideLook.z += (want.z - s.wideLook.z) * k;
    }
    c.look.copy(s.wideLook);
  } else {
    c.key = 'siege:close';
    c.fov = 50;
    c.blend = 1;
    c.addSubj(c._chest.set(p.x, p.y + 1.3, p.z));
    ots(c, smoothYaw(s, c.pl.aimYaw, dt), 2.3, -0.7, 1.5, 9);
  }
}

// -------------------------------------------------------------------------
// BOSS AIR — 9 s.  First contact: the Harbinger is already airborne and it
// attacks from above.  Runs the real boss state machine in phase 2.
// -------------------------------------------------------------------------

const AIR_START = { x: 0, z: -40, yaw: Math.PI };
const AIR_BOSS = { x: 3, y: 14, z: -68 };
// Storm flashes: five fixed cue times, alternating thunder voices.  A single
// flash is gone in 0.1 s, so the same times drive a 1.2 s afterglow that keeps
// the boss lit between strikes.
const AIR_FLASH_T = [0.2, 1.55, 2.65, 4.65, 6.5];
const AIR_FLASH_CUE = ['thunder1', 'thunder2', 'thunder1', 'thunder2', 'thunder1'];
const AIR_FLASH_FLAGS = ['airFlash1', 'airFlash2', 'airFlash3', 'airFlash4', 'airFlash5'];

// Largest strength * exp(-2.6 * (t - T)) over the flashes that are still
// inside their 1.2 s afterglow window; 0 before the first strike and after
// the last one has faded.  Pure arithmetic, no allocation.
function flashGlow(t, times, strength) {
  let g = 0;
  for (let i = 0; i < times.length; i++) {
    const dt = t - times[i];
    if (dt >= 0 && dt < 1.2) {
      const v = strength * Math.exp(-2.6 * dt);
      if (v > g) g = v;
    }
  }
  return g;
}

// The boss-air storm: the five fixed strikes at 0.85 strength.
function airGlow(t) {
  return flashGlow(t, AIR_FLASH_T, 0.85);
}

// The leaving storm over the pad: one fixed strike, then two relative to the
// moment of boarding.  The relative times are written into extTimes only when
// boarding is first seen, so a frame never allocates.
const EXT_FLASH_T = [0.4, 0, 0];
const extState = { boardT: -1 };
function extGlow(t, s) {
  const bt = (s && typeof s.boardT === 'number') ? s.boardT : -1;
  if (bt >= 0) {
    if (extState.boardT !== bt) {
      extState.boardT = bt;
      EXT_FLASH_T[1] = bt + 0.75;
      EXT_FLASH_T[2] = bt + 2.1;
    }
  } else if (extState.boardT !== -1) {
    // Boarding was never seen (or the scene was re-entered): the two relative
    // strikes are not due yet, so park them far in the future.
    extState.boardT = -1;
    EXT_FLASH_T[1] = Infinity;
    EXT_FLASH_T[2] = Infinity;
  }
  return flashGlow(t, EXT_FLASH_T, 0.6);
}

function airSetup(d) {
  const s = xs(d, {
    dive: false, breath: false, airLook: null, airLookInit: false,
    brPos: null, brLook: null, airSide: null, airFrozen: false,
    airWant: null, breathDone: false,
  });
  // Same arena, same storm, same weapons as the boss scene: only the soldier
  // starts further out and the boss is already in the fight.
  d._setupBoss();
  // The default boss grade is too dark for a 14 m silhouette against the sky:
  // lift the ambient and the exposure so the wings read as a shape, not a
  // hole in the frame.
  d._setEnvironment(0.5, 1, 0.8, 'music_boss');
  d._setPlayer(AIR_START.x, AIR_START.z, AIR_START.yaw, { light: false });
}

function airPost(d) {
  const G = d.G, b = G.boss, p = G.player;
  d._postBoss();
  if (!b) return;
  // Directly in combat, phase 2: the intro is over before the first frame, so
  // no intro beat, no landing and no title card can fire.
  b.maxHp = 3200;
  b.hp = 2090;
  b.phase = 2;
  b.speed = 4.5 + (2 - 1) * 1.1;
  b.turnRate = 2.2 + (2 - 1) * 0.4;
  b.state = 'combat';
  b.stateT = 0;
  b.invulnerable = false;
  b.flying = true;
  b.grounded = false;
  b.action = 'none';
  b.actionPhase = 'none';
  b.attack = null;
  b.attackCooldown = 99;
  b.pos.set(AIR_BOSS.x, AIR_BOSS.y, AIR_BOSS.z);
  b.vel.set(0, 0, 0);
  if (p) b.yaw = Math.atan2(p.pos.x - b.pos.x, p.pos.z - b.pos.z);
  b._introFlags = 0xffffffff;
  b._windupQueued = null;
  b.deathT = -1;
  b.hurt = 0;
  b.wingDamage = 0;
  b.heartExposed = false;
  b._mercyT = 0;
  b.landedT = 0;
  b._staggerT = 0;
  b.shockwaves.length = 0;
  b.bombs.length = 0;
  if (b.rig && b.rig.root) {
    b.rig.root.visible = true;
    b.rig.root.position.copy(b.pos);
    b.rig.root.rotation.set(0, b.yaw, 0);
  }
  b.updateHitCapsules();
}

function airUpdate(d, t, dt) {
  const b = d.G.boss;
  if (!b) return;
  // The fight is scripted: nothing may choose an attack of its own, so the
  // cooldown is pinned for the whole scene.
  b.attackCooldown = 99;
  if (t > 0.25 && !d._xs.dive) {
    d._xs.dive = true;
    b.startAttack('dive');
  }
  // The breath is a cue, not a one-shot: a stagger cancels it, so it is
  // restarted whenever the boss is back in combat with no attack running.
  // It is never started after 7.6 s, so the scene cannot end on a wind-up.
  if (t > 4.6 && t < 7.6 && !d._xs.breathDone && b.state === 'combat' && !b.attack) {
    d._xs.breath = true;
    b.startAttack('breath');
  }
  // Five strikes, each once, alternating the thunder voices.
  for (let i = 0; i < AIR_FLASH_T.length; i++) {
    const f = AIR_FLASH_FLAGS[i];
    if (t > AIR_FLASH_T[i] && !d._cueFlags[f]) {
      d._cueFlags[f] = 1;
      d._lightning(AIR_FLASH_CUE[i]);
    }
  }
  // Afterglow: hold the storm light up between strikes so the wings read.
  const G = d.G;
  if (G && G.gfx) G.gfx.flash = Math.max(G.gfx.flash || 0, airGlow(t));
}

// Sheet lightning of the leaving storm: one strike early, then two anchored
// to the moment of boarding.  Each strike fires once through its cue flag.
const EXT_FLASH_FLAGS = ['extFlash1', 'extFlash2', 'extFlash3'];
function extLightning(d, t) {
  const s = d._xs;
  if (!s) return;
  const bt = s.boardT;
  if (t > 0.4 && !d._cueFlags[EXT_FLASH_FLAGS[0]]) {
    d._cueFlags[EXT_FLASH_FLAGS[0]] = 1;
    d._lightning('thunder2');
  }
  if (bt >= 0) {
    if (t > bt + 0.75 && !d._cueFlags[EXT_FLASH_FLAGS[1]]) {
      d._cueFlags[EXT_FLASH_FLAGS[1]] = 1;
      d._lightning('thunder2');
    }
    if (t > bt + 2.1 && !d._cueFlags[EXT_FLASH_FLAGS[2]]) {
      d._cueFlags[EXT_FLASH_FLAGS[2]] = 1;
      d._lightning('thunder2');
    }
  }
}

function* airScript(d) {
  const bot = d.bot, s = d._xs;
  bot.setWeapon('rifle');
  bot.setLight(false);
  // No shooting until the dive has passed: his rounds stagger the boss and
  // would cancel the dive and the breath before they land.
  yield* bot.idle(1.35);
  // He dives out of the way while the soldier runs for the west side.
  yield* bot.moveTo(-7.5, -36.0, { stop: 0.4, run: true, fight: false, peaceful: true, timeout: 1.6 });
  // A short burst of fire, then the breath cue takes over.
  yield* bot.fight({ duration: 1.5, boss: true, leash: { x: -7.5, z: -36.0, r: 3 } });
  // The breath sweeps after him: two short runs keep him in the cone.  Both
  // stay east of the evacuation tent (-19.5..-12.5, -42.5..-37.5), which the
  // breath camera would otherwise end up inside.
  yield* bot.moveTo(-6.5, -43.5, { stop: 0.4, run: true, fight: false, peaceful: true, timeout: 2.0 });
  yield* bot.moveTo(-5.0, -51.0, { stop: 0.4, run: true, fight: false, peaceful: true, timeout: 2.0 });
  yield* bot.fight({ duration: 9, boss: true, leash: { x: -5.0, z: -51.0, r: 3 } });
}

function airShot(d, t, dt, c) {
  const s = d._xs, p = c.p, G = d.G, b = G.boss;
  const bp = s.bp || (s.bp = new THREE.Vector3());
  if (b && b.pos) bp.copy(b.pos); else bp.set(AIR_BOSS.x, AIR_BOSS.y, AIR_BOSS.z);
  const chest = c._chest.set(p.x, p.y + 1.3, p.z);
  if (t < 3.1) {
    // Locked off south of the soldier: the dive crosses the frame from the
    // north and the look point rides 65 % on the boss.
    c.key = 'air:dive';
    c.fov = 60;
    c.blend = 1;
    c.ots = false;
    c.maxDeg = 72;
    c.maxMove = 6;
    c.pos.set(4.6, 1.25, -34.6);
    if (!s.airWant) s.airWant = new THREE.Vector3();
    if (!s.airLook) s.airLook = new THREE.Vector3();
    const want = s.airWant;
    want.set(
      chest.x * 0.35 + bp.x * 0.65,
      chest.y * 0.35 + (bp.y + 2.4) * 0.65,
      chest.z * 0.35 + bp.z * 0.65
    );
    // c.look is the caller's scratch vector and is overwritten every frame, so
    // the damped state lives in s.airLook and is copied out at the end.
    if (!s.airLookInit) { s.airLookInit = true; s.airLook.copy(want); }
    else {
      const k = 1 - Math.exp(-Math.max(dt, 0) / 0.3);
      s.airLook.x += (want.x - s.airLook.x) * k;
      s.airLook.y += (want.y - s.airLook.y) * k;
      s.airLook.z += (want.z - s.airLook.z) * k;
    }
    c.look.copy(s.airLook);
    c.addSubj(chest);
  } else if (t < 4.7) {
    // Behind the soldier over his left shoulder, looking up at the boss.
    c.key = 'air:impact';
    c.fov = 52;
    c.blend = 1;
    c.ots = true;
    c.maxDeg = 0;
    c.maxMove = 0;
    const yaw = smoothYaw(s, Math.atan2(bp.x - p.x, bp.z - p.z), dt);
    // p is the smoothed position vector here, so the aim reads come from c.pl.
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    c.pos.set(p.x - fx * 4.4 - rx * 1.7, p.y + 1.25, p.z - fz * 4.4 - rz * 1.7);
    c.look.set(bp.x, bp.y + 2.8, bp.z);
    c.addSubj(chest);
  } else {
    // Low behind the running soldier, the monster towering behind him: the
    // camera sits 3.6 m back along the boss -> soldier line and 1.5 m off it,
    // so both are in the frame with the soldier large in the foreground.
    c.key = 'air:breath';
    c.fov = 54;
    c.blend = 1;
    c.ots = false;
    c.maxDeg = 0;
    c.maxMove = 0;
    if (!s.brPos) s.brPos = new THREE.Vector3();
    if (!s.brLook) s.brLook = new THREE.Vector3();
    if (!s.airWant) s.airWant = new THREE.Vector3();
    // a runs from the boss to the soldier, r = (-az, ax) is the side vector.
    // The camera sits AHEAD of the runner, so he runs into the frame instead
    // of out of it.
    const dx = p.x - bp.x, dz = p.z - bp.z;
    const dl = Math.hypot(dx, dz);
    const ax = dl > 1e-4 ? dx / dl : 0, az = dl > 1e-4 ? dz / dl : 1;
    const want = s.airWant;
    want.set(p.x + ax * 3.4 - az * 1.9, 1.35, p.z + az * 3.4 + ax * 1.9);
    if (!s.brPosInit) { s.brPosInit = true; s.brPos.copy(want); }
    else {
      const k = 1 - Math.exp(-Math.max(dt, 0) / 0.2);
      s.brPos.x += (want.x - s.brPos.x) * k;
      s.brPos.y += (want.y - s.brPos.y) * k;
      s.brPos.z += (want.z - s.brPos.z) * k;
    }
    // The evacuation tent spans x -19.5..-12.5, z -42.5..-37.5: never let the
    // damped camera position fall inside its east wall.
    if (s.brPos.x < -11.6) s.brPos.x = -11.6;
    c.pos.copy(s.brPos);
    want.set((p.x + bp.x) * 0.5, (p.y + 1.3 + bp.y + 3.4) * 0.5, (p.z + bp.z) * 0.5);
    if (!s.brLookInit) { s.brLookInit = true; s.brLook.copy(want); }
    else {
      const k = 1 - Math.exp(-Math.max(dt, 0) / 0.3);
      s.brLook.x += (want.x - s.brLook.x) * k;
      s.brLook.y += (want.y - s.brLook.y) * k;
      s.brLook.z += (want.z - s.brLook.z) * k;
    }
    c.look.copy(s.brLook);
  }
}

// -------------------------------------------------------------------------
// EXTRACTION — 10 s.  The pad is hot, the helicopter is already on final, and
// boarding is the real mission action.
// -------------------------------------------------------------------------

const EXT_START = { x: 3.4, z: -41, yaw: Math.PI };
const EXT_RUNNERS = [[-6, -28], [9, -27]];
const EXT_WALKERS = [[-10, -49], [11, -50], [9, -40], [-6, -34]];
const EXT_RUN_TO = { x: 2.7, z: -57.4 };

function extSetup(d) {
  const s = xs(d, {
    boardT: -1, heliLook: null, doorLook: null, liftLook: null,
    liftPrev: null, liftVel: null,
  });
  d._setupCommon(6);
  // The aircraft is already over the pad during the warm-up, so the camera
  // never looks at an empty approach path for the first frames.
  d._activateHeli();
  d._setPlayer(EXT_START.x, EXT_START.z, EXT_START.yaw, { light: false });
  d._setEnvironment(0.3, 1.0, 0.15, 'music_tension');
  const G = d.G, p = G.player;
  if (G.mission) {
    // The Harbinger is down: the mission is already in its extraction stage
    // before the first frame, so the pad is the objective.
    G.mission.bossDead = true;
    G.mission.bossSpawned = true;
  }
  for (let i = 0; i < EXT_RUNNERS.length; i++) {
    const z = d._spawnZ('runner', EXT_RUNNERS[i][0], EXT_RUNNERS[i][1], { yaw: 0, state: 'chase', alert: 1 });
    chase(z, p, 60);
  }
  for (let i = 0; i < EXT_WALKERS.length; i++) {
    const z = d._spawnZ('walker', EXT_WALKERS[i][0], EXT_WALKERS[i][1], { yaw: 0, state: 'chase', alert: 1 });
    chase(z, p, 60);
  }
}

function extPost(d) {
  const s = d._xs, G = d.G;
  // The aircraft is on final already: 1.2 s of the 3.0 s landing is gone, so
  // it touches down 1.8 s into the scene (the 0.8 s warm-up is already spent).
  d._activateHeli();
  const h = G.heli;
  if (h) {
    const pad = (G.level && G.level.helipad) ? G.level.helipad : { x: 0, z: -60 };
    h.state = 'land';
    h.landT = 1.2;
    h.landFrom = 6;
    h.pos.set(pad.x, 6, pad.z);
    h.prevPos.copy(h.pos);
    h.vel.set(0, 0, 0);
    h.yaw = 0;
    h.root.position.copy(h.pos);
    h.root.rotation.set(0, 0, 0);
    h.rotorTarget = 20;
    h.rotorSpeed = Math.max(h.rotorSpeed, 14);
    h.root.visible = true;
    if (h.cone) h.cone.visible = true;
  }
  // The warm-up looked at the approach path; the first rendered frame is the
  // landing, so the damped look point and the shot key are reset here.
  s.heliLook = null;
  d._cut = true;
  d._shotKey = '';
}

function* extScript(d) {
  const bot = d.bot, G = d.G;
  bot.setWeapon('rifle');
  bot.setLight(false);
  // Peaceful: the infected stop him, and the run to the pad is a fight.
  yield* bot.moveTo(2.8, -56.6, { stop: 0.35, run: true, fight: false, peaceful: true, timeout: 3.6 });
  // Boarding is the mission action, not a pose.  bot.use() releases the key
  // after exactly its hold time and its approach stops short of the door, so
  // the real boarding step of the autoplay owns the frame instead: it walks
  // him the last metres to the door and holds interact until the mission
  // takes him.  It returns false while the aircraft is still in the air, and
  // then he simply stands on the pad.
  const M = G.mission;
  while (M && M.stage === 6) {
    bot._boardingStep();
    yield;
  }
  // Boarded (or the stage moved on): hands off the key and the movement.
  bot.intent.interact = false;
  bot.intent.interactPressed = false;
  bot._stopMove();
}

function extUpdate(d, t, dt) {
  const s = d._xs, G = d.G;
  if (s.boardT < 0 && G.mission && G.mission.stage === 7) s.boardT = t;
  // Sheet lightning of the leaving storm, with the same smooth afterglow the
  // boss-air scene uses, so the lift-off and the man in the door stay readable.
  extLightning(d, t);
  if (G && G.gfx) G.gfx.flash = Math.max(G.gfx.flash || 0, extGlow(t, s));
}

function extShot(d, t, dt, c) {
  const s = d._xs, p = c.p, G = d.G;
  const h = G.heli;
  const hp = h ? h.pos : c._second.set(0, 0, -60);
  const chest = c._chest.set(p.x, p.y + 1.3, p.z);
  const boardEnd = s.boardT >= 0 ? s.boardT + 0.5 : Infinity;
  if (t < 2.4) {
    // Running for the pad: fixed heading (0,-1), the aircraft ahead and low.
    c.key = 'ext:run';
    c.fov = 56;
    c.blend = 1;
    c.ots = false;
    c.maxDeg = 0;
    c.maxMove = 0;
    c.pos.set(p.x - 0.95, p.y + 1.2, p.z + 3.3);
    if (!s.heliLook) s.heliLook = new THREE.Vector3(hp.x, hp.y + 1.6, hp.z);
    const k = 1 - Math.exp(-Math.max(dt, 0) / 0.3);
    s.heliLook.x += (hp.x - s.heliLook.x) * k;
    s.heliLook.y += (hp.y + 1.6 - s.heliLook.y) * k;
    s.heliLook.z += (hp.z - s.heliLook.z) * k;
    c.look.copy(s.heliLook);
  } else if (t < boardEnd) {
    // The door: locked off outside the open right side while he steps in.
    c.key = 'ext:door';
    c.fov = 48;
    c.blend = 1;
    c.ots = false;
    c.maxDeg = 0;
    c.maxMove = 0;
    c.pos.set(6.4, 1.3, -63.6);
    if (!s.doorLook) s.doorLook = new THREE.Vector3(chest.x, chest.y, chest.z);
    const k = 1 - Math.exp(-Math.max(dt, 0) / 0.25);
    s.doorLook.x += (chest.x - s.doorLook.x) * k;
    s.doorLook.y += (chest.y - s.doorLook.y) * k;
    s.doorLook.z += (chest.z - s.doorLook.z) * k;
    c.look.copy(s.doorLook);
    c.addSubj(chest);
  } else {
    // Lift-off: the aircraft climbs away from a fixed camera on the apron.
    c.key = 'ext:lift';
    c.fov = 50;
    c.blend = 1;
    c.ots = false;
    c.maxDeg = 60;
    c.maxMove = 6;
    // The low apron camera only saw the wheel fairing: this one sits high and
    // in close, with the soldier in the open door in the foreground.  The look
    // point starts on him and swings over to the climbing aircraft.
    c.pos.set(4.8, 4.0, -51.8);
    if (typeof s.liftT0 !== 'number' || !isFinite(s.liftT0)) s.liftT0 = t;
    if (!s.liftLook) s.liftLook = new THREE.Vector3(p.x, p.y + 1.0, p.z);
    if (!s.liftWant) s.liftWant = new THREE.Vector3();
    if (!s.liftPrev) s.liftPrev = new THREE.Vector3(hp.x, hp.y, hp.z);
    if (!s.liftVel) s.liftVel = new THREE.Vector3();
    // The climb accelerates: the damped look point lags the aircraft and it
    // leaves the top of the frame.  Lead the target by the smoothed velocity.
    const dtSafe = Math.max(0, dt || 0);
    if (dtSafe > 0) {
      const vx = (hp.x - s.liftPrev.x) / dtSafe;
      const vy = (hp.y - s.liftPrev.y) / dtSafe;
      const vz = (hp.z - s.liftPrev.z) / dtSafe;
      s.liftPrev.set(hp.x, hp.y, hp.z);
      const kv = 1 - Math.exp(-dtSafe / 0.1);
      s.liftVel.x += (vx - s.liftVel.x) * kv;
      s.liftVel.y += (vy - s.liftVel.y) * kv;
      s.liftVel.z += (vz - s.liftVel.z) * kv;
    }
    const w = smoothstep(0.7, 1.7, t - s.liftT0);
    const want = s.liftWant;
    want.set(
      lerp(p.x, hp.x, w) + s.liftVel.x * 0.35,
      lerp(p.y + 1.0, hp.y + 1.8, w) + s.liftVel.y * 0.35,
      lerp(p.z, hp.z, w) + s.liftVel.z * 0.35
    );
    const k = 1 - Math.exp(-Math.max(dt, 0) / 0.35);
    s.liftLook.x += (want.x - s.liftLook.x) * k;
    s.liftLook.y += (want.y - s.liftLook.y) * k;
    s.liftLook.z += (want.z - s.liftLook.z) * k;
    c.look.copy(s.liftLook);
  }
}

export const EXTRA_SCENES = [
  {
    id: 'traverse',
    dur: 8,
    tod: 0.2,
    warmup: 0.8,
    setup: traverseSetup,
    post(d) {},
    script: traverseScript,
    update: traverseUpdate,
    shot: traverseShot,
    hud(t) { return 1; },
    overlay(t) { return null; },
  },
  {
    id: 'hospital',
    dur: 10,
    tod: 0.45,
    warmup: 0.8,
    setup: hospSetup,
    post(d) {},
    script: hospScript,
    update: hospUpdate,
    shot: hospShot,
    hud(t) { return 1; },
    overlay(t) { return null; },
  },
  {
    id: 'siege',
    dur: 10,
    tod: 0.57,
    warmup: 0.8,
    setup: siegeSetup,
    post(d) {},
    script: siegeScript,
    update(d, t, dt) {},
    shot: siegeShot,
    hud(t) { return 1; },
    overlay(t) { return null; },
  },
  {
    id: 'boss_air',
    dur: 9,
    tod: 1.0,
    warmup: 0.8,
    setup: airSetup,
    post: airPost,
    script: airScript,
    update: airUpdate,
    shot: airShot,
    hud(t) { return t < 0.6 ? 0 : 1; },
    overlay(t) {
      return { title: 0, end: 0, fade: 0, lb: smoothstep(0, 0.6, t) * (1 - smoothstep(2.6, 3.2, t)) };
    },
  },
  {
    id: 'extraction',
    dur: 10,
    tod: 1.0,
    warmup: 0.8,
    setup: extSetup,
    post: extPost,
    script: extScript,
    update: extUpdate,
    shot: extShot,
    hud(t, d) {
      const s = (d && d._xs) || null;
      const boardEnd = (s && s.boardT >= 0) ? s.boardT + 0.5 : Infinity;
      return t < boardEnd ? 1 : 0;
    },
    overlay(t) {
      return {
        title: 0,
        end: smoothstep(7.7, 8.4, t),
        fade: smoothstep(9.2, 9.9, t),
        lb: smoothstep(0, 0.6, t),
      };
    },
  },
];

/* Film orders.  A clip is { scene: <segment id>, to?: <seconds into scene> };
 * `to` ends the clip early (default: the whole scene). */
export const FILMS = {
  short: [
    { scene: 'arrival' },
    { scene: 'supermarket' },
    { scene: 'street_fight' },
    { scene: 'rescue' },
    { scene: 'interaction' },
    { scene: 'boss' },
  ],
  long: [
    { scene: 'arrival' },
    { scene: 'supermarket' },
    { scene: 'traverse' },
    { scene: 'street_fight' },
    { scene: 'rescue' },
    { scene: 'hospital' },
    { scene: 'interaction' },
    { scene: 'siege' },
    { scene: 'boss_air' },
    { scene: 'boss', to: 10.5 },
    { scene: 'extraction' },
  ],
};

export default EXTRA_SCENES;
