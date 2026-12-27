import * as THREE from 'three';
import { Bees } from './beemodel.js';
import { clamp, lerp, smooth, rng, TAU, DEG } from './util.js';
import { SF, discHeight, sfPoint, HIVE, insideHive } from './layout.js';
import { pose } from './camera.js';
import { lit, casts, U } from './shared.js';
import { Geo, V, at } from './geo.js';

// ---------------------------------------------------------------------------
// Colony: a few hundred workers on the combs, the floor, the walls and the
// landing board.  A real agent simulation, stepped once at load with dt = 1/30
// over two windows (0..9 and 33.5..45.5, each with 4 s of unseen warm-up),
// tracks stored in flat arrays and interpolated at draw time.  Every frame of
// the film is therefore still a pure function of t.
// ---------------------------------------------------------------------------

const DT = 1 / 30;
const WARM = 4;
const WINDOWS = [[0, 9], [33.5, 45.5]];
const N = 640;                       // agents, fixed so the arrays never move
const H = 0.625, HR = 0.21;          // half body length / body radius (capsule)
const CELL = 1.3;                    // uniform grid size
const MAXV = 3.5;                    // fastest walk, cm/s
const PATCHES = 6;

// patch frames: origin, right (u), up (v), outward normal (n), bounds, density
const PATCH_DEF = [
  { o: [-2.6, 41, -20.5], u: [0, 0, 1], v: [0, 1, 0], n: [1, 0, 0], w: 41, h: 46, dens: 1 / 3.2, wgt: 250, name: 'L' },
  { o: [2.6, 41, -20.5], u: [0, 0, 1], v: [0, 1, 0], n: [-1, 0, 0], w: 41, h: 46, dens: 1 / 6.0, wgt: 230, name: 'R' },
  { o: [-13, 40, -24.5], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0], w: 26, h: 34.5, dens: 1 / 6.0, wgt: 55, name: 'F' },
  { o: [-13, 44, -25], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1], w: 26, h: 16, dens: 1 / 6.0, wgt: 26, name: 'W' },
  { o: [-12.5, 40, -39.5], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0], w: 25, h: 12, dens: 1 / 6.0, wgt: 26, name: 'B' },
  { o: [-13, 44, -27], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, -1], w: 26, h: 12, dens: 1 / 6.0, wgt: 22, name: 'O' },
];
// the board and the hive floor are one continuous patch through the slot tunnel
const TUNNEL = { x0: -9.4, x1: 9.4, z0: -27.6, z1: -24.4 };

function patchPoint(p, u, v, out) {
  out.set(p.o[0] + p.u[0] * u + p.v[0] * v, p.o[1] + p.u[1] * u + p.v[1] * v, p.o[2] + p.u[2] * u + p.v[2] * v);
  return out;
}
function patchUV(p, x, y, z) {
  const dx = x - p.o[0], dy = y - p.o[1], dz = z - p.o[2];
  return [dx * p.u[0] + dy * p.u[1] + dz * p.u[2], dx * p.v[0] + dy * p.v[1] + dz * p.v[2]];
}

// ---------------------------------------------------------------------------
// agent state (structure of arrays so the hot loop is cache friendly)
const A = {
  patch: new Uint8Array(N), u: new Float32Array(N), v: new Float32Array(N),
  hdg: new Float32Array(N), spd: new Float32Array(N), st: new Uint8Array(N),
  tm: new Float32Array(N), dur: new Float32Array(N), seed: new Float32Array(N * 4),
  size: new Float32Array(N), gait: new Float32Array(N), head: new Float32Array(N * 2),
  probe: new Float32Array(N), ant: new Float32Array(N * 2), pollen: new Float32Array(N),
  partner: new Uint8Array(N),
  // scratch
  ax: new Float32Array(N), av: new Float32Array(N),
};
// tracks: [window][step][agent] -> u, v, heading, speed, state, gait, headYaw, headPitch, probe, antA, antB
const TR = [];
const STEPS = [];

const STAND = 0, WALK = 1, INSPECT = 2, BEG = 3, FAN = 4, WAG = 5, PARTNER = 6;

function makeRng(seed) { const r = rng(seed); return r; }

function pickPatch(r) {
  let tot = 0; for (let i = 0; i < PATCHES; i++) tot += PATCH_DEF[i].wgt;
  let x = r() * tot;
  for (let i = 0; i < PATCHES; i++) { x -= PATCH_DEF[i].wgt; if (x <= 0) return i; }
  return 0;
}

// density-aware home: the corridor (patch 0, near the camera's crawl) is dense
function homeUV(p, r) {
  let u, v;
  if (p === 0) {
    // most of comb L's bees live along the opening crawl (z 14..-2, y 56..70) and
    // round the place where we stop at the end (z -20..-10, y 41..50)
    const q = r();
    if (q < 0.48) { u = r.range(16, 38); v = r.range(13, 29); }
    else if (q < 0.72) { u = r.range(0.6, 12.5); v = r.range(0.6, 11); }
    else { u = r.range(0.3, 40.7); v = r.range(0.3, 45.7); }
  } else if (p === 1) {
    if (r() < 0.35) { u = r.range(17, 24); v = r.range(12, 20); } // near the dancer
    else { u = r.range(0.3, 40.7); v = r.range(0.3, 45.7); }
  } else if (p === 4) {
    u = r.range(0.6, 24.4); v = r.range(0.4, 11.6);
  } else {
    u = r.range(0.4, PATCH_DEF[p].w - 0.4); v = r.range(0.4, PATCH_DEF[p].h - 0.4);
  }
  return [u, v];
}

function initAgents() {
  const r = makeRng(90210);
  for (let i = 0; i < N; i++) {
    const p = pickPatch(r);
    const [u, v] = homeUV(p, r);
    A.patch[i] = p; A.u[i] = u; A.v[i] = v;
    A.hdg[i] = r.range(0, TAU); A.spd[i] = 0;
    A.st[i] = r() < 0.55 ? STAND : WALK; A.tm[i] = 0; A.dur[i] = r.range(0.5, 4);
    A.seed[i * 4] = r(); A.seed[i * 4 + 1] = r(); A.seed[i * 4 + 2] = r(); A.seed[i * 4 + 3] = r();
    A.size[i] = r.range(0.9, 1.08);
    A.gait[i] = r.range(0, TAU);
    A.head[i * 2] = r.range(-0.4, 0.4); A.head[i * 2 + 1] = r.range(-0.2, 0.2);
    A.probe[i] = 0; A.ant[i * 2] = r.range(0, TAU); A.ant[i * 2 + 1] = r.range(0, TAU);
    A.pollen[i] = r() < 0.18 ? r.range(0.4, 1) : 0;
    A.partner[i] = 0;
  }
  // reserve a clear stage for the partner on comb L (patch 0) near the stop
  // camera stop (-2.16,43.6,-16.2) -> patch0 u = 16.2, v = 2.6
  for (let i = 0; i < N; i++) {
    if (A.patch[i] !== 0) continue;
    const du = A.u[i] - 4.3, dv = A.v[i] - 2.6;
    if (du * du + dv * dv < 3.2 * 3.2) { // move her away
      A.u[i] = clamp(A.u[i] + (du >= 0 ? 4.5 : -4.5), 0.5, 40.5);
      A.v[i] = clamp(A.v[i] + (dv >= 0 ? 3.5 : -3.5), 0.5, 45.5);
    }
  }
}

// ---------------------------------------------------------------------------
// uniform grid over agents, keyed by patch + cell
const GRID = new Map();
function gkey(p, cu, cv) { return p * 4096 + (cu + 64) * 128 + (cv + 64); }
function gridClear() { GRID.clear(); }
function gridInsert() {
  for (let i = 0; i < N; i++) {
    const cu = Math.floor(A.u[i] / CELL), cv = Math.floor(A.v[i] / CELL);
    const k = gkey(A.patch[i], cu, cv);
    let a = GRID.get(k); if (a === undefined) { a = []; GRID.set(k, a); }
    a.push(i);
  }
}

// camera obstacle in patch coordinates, refreshed once per step
const CAM = { p: -1, u: 0, v: 0, hu: 0, hv: 0, active: false };
const _cp = new THREE.Vector3(), _cq = new THREE.Quaternion(), _cf = new THREE.Vector3(), _cu = new THREE.Vector3();
function camObstacle(t) {
  CAM.active = false; CAM.p = -1;
  const view = pose(t);
  _cp.copy(view.pos);
  // which patch is the camera on / near?
  let best = -1, bestD = 1.2;
  for (let p = 0; p < PATCHES; p++) {
    const P = PATCH_DEF[p];
    const d = (_cp.x - P.o[0]) * P.n[0] + (_cp.y - P.o[1]) * P.n[1] + (_cp.z - P.o[2]) * P.n[2];
    if (Math.abs(d) < bestD) {
      const [u, v] = patchUV(P, _cp.x, _cp.y, _cp.z);
      if (u > -1 && u < P.w + 1 && v > -1 && v < P.h + 1) { bestD = Math.abs(d); best = p; }
    }
  }
  if (best < 0) return;
  const P = PATCH_DEF[best];
  const [u, v] = patchUV(P, _cp.x, _cp.y, _cp.z);
  CAM.p = best; CAM.u = u; CAM.v = v; CAM.active = true;
  // forward projected on the patch
  _cf.set(0, 0, -1).applyQuaternion(view.quat);
  _cu.set(P.u[0], P.u[1], P.u[2]);
  const fu = _cf.dot(_cu);
  _cu.set(P.v[0], P.v[1], P.v[2]);
  const fv = _cf.dot(_cu);
  const fl = Math.hypot(fu, fv) || 1;
  CAM.hu = fu / fl; CAM.hv = fv / fl;
}

// ---------------------------------------------------------------------------
// one simulation step
const _w = new THREE.Vector3();
function step(t, dt) {
  camObstacle(t);
  gridClear(); gridInsert();
  const r = Math.random; // never used for decisions below; all randomness is seeded per agent
  for (let i = 0; i < N; i++) {
    const p = A.patch[i];
    const P = PATCH_DEF[p];
    let u = A.u[i], v = A.v[i];
    let hdg = A.hdg[i], spd = A.spd[i];
    let st = A.st[i], tm = A.tm[i] + dt, dur = A.dur[i];
    const s1 = A.seed[i * 4], s2 = A.seed[i * 4 + 1], s3 = A.seed[i * 4 + 2], s4 = A.seed[i * 4 + 3];

    // ---- state machine ----
    if (tm > dur) {
      tm = 0;
      const q = hash01(i * 7 + Math.floor(t * 30) * 131);
      if (st === WALK) {
        st = q < 0.45 ? STAND : q < 0.62 ? INSPECT : q < 0.78 ? BEG : q < 0.86 ? FAN : q < 0.93 ? WAG : WALK;
        dur = st === WALK ? 1.5 + q * 4 : st === INSPECT ? 1 + q * 2 : st === BEG ? 1.2 + q * 2 : st === FAN ? 2 + q * 3 : 2 + q * 3;
      } else {
        st = q < 0.72 ? WALK : STAND;
        dur = st === WALK ? 1.5 + q * 5 : 0.8 + q * 3;
      }
      // fanning only near the slot / entrance
      if (st === FAN) {
        const nearSlot = (p === 3 && v < 6) || (p === 4 && v > 8) || (p === 5 && v < 8) || (p === 2 && u > 0 && u < 26 && v < 4);
        if (!nearSlot) { st = WALK; dur = 2 + q * 3; }
      }
      // waggle only on comb R near the dancer
      if (st === WAG && !(p === 1 && Math.abs(u - 20.5) < 6 && Math.abs(v - 16) < 6)) { st = WALK; dur = 2 + q * 3; }
    }

    // ---- desired velocity in patch (u,v) ----
    let du = 0, dv = 0, want = 0;
    if (st === WALK) {
      want = 0.8 + 2.7 * (0.5 + 0.5 * Math.sin(t * 0.7 + s1 * 20));
      // wander: smooth noise on heading
      const w = noise1(t * 0.9 + s2 * 100, i * 13) * 1.6;
      hdg += w * dt;
      du = Math.cos(hdg); dv = Math.sin(hdg);
    } else if (st === WAG) {
      // figure of eight around the dance centre (patch1 u 20.5 v 16)
      const cu = 20.5, cv = 16;
      const ph = t * 2.2 + s1 * 6;
      const tu = cu + Math.sin(ph) * 2.2;
      const tv = cv + Math.sin(ph * 2) * 1.4;
      const dx = tu - u, dy = tv - v; const l = Math.hypot(dx, dy) || 1;
      du = dx / l; dv = dy / l; want = 2.2;
      hdg = Math.atan2(dv, du);
    } else if (st === INSPECT) {
      want = 0; // head down into a cell
    } else if (st === BEG) {
      want = 0; // face a neighbour: turn toward nearest
      const nb = nearest(i, 1.6);
      if (nb >= 0) { const dx = A.u[nb] - u, dy = A.v[nb] - v; hdg = Math.atan2(dy, dx); }
    } else if (st === FAN) {
      want = 0; // body still, wings beating
    } else if (st === PARTNER) {
      want = 0;
    } else { want = 0; }

    // ---- separation + camera avoidance (same patch only) ----
    let sx = 0, sy = 0, slow = 0;
    const cu = Math.floor(u / CELL), cv = Math.floor(v / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const arr = GRID.get(gkey(p, cu + a, cv + b)); if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const j = arr[k]; if (j === i) continue;
        let dx = u - A.u[j], dy = v - A.v[j];
        const d2 = dx * dx + dy * dy;
        if (d2 > 1.44 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const overlap = 0.62 - d; // capsules 1.25 x .42 -> keep ~0.62 apart
        if (overlap > 0) { const f = overlap / d; sx += dx * f; sy += dy * f; }
        // slow and turn before touching
        if (d < 1.1) { slow = Math.max(slow, (1.1 - d) / 1.1); }
      }
    }
    // camera capsule: from .2 behind to 1.5 ahead of her eyes, radius .55, repulsion from 2.2
    if (CAM.active && CAM.p === p) {
      const rx = u - CAM.u, ry = v - CAM.v;
      const along = rx * CAM.hu + ry * CAM.hv;
      const across = -rx * CAM.hv + ry * CAM.hu;
      const cl = clamp(along, -0.2, 1.5);
      const cx = CAM.u + CAM.hu * cl, cy = CAM.v + CAM.hv * cl;
      let dx = u - cx, dy = v - cy; const d2 = dx * dx + dy * dy;
      if (d2 < 2.2 * 2.2 && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const f = (2.2 - d) / 2.2 * 2.4;
        sx += dx / d * f; sy += dy / d * f;
        slow = Math.max(slow, (2.2 - d) / 2.2 * 0.9);
      }
    }

    // turn away from the edges of the patch in good time
    const edge = (d) => (d < 1.6 ? (1.6 - d) / 1.6 * 2.2 : 0);
    const eu = edge(u) - edge(P.w - u), ev = edge(v) - edge(P.h - v);
    // steer: turn toward (desired + separation), rate <= 220 deg/s
    let tdu = du + sx * 1.6 + eu, tdv = dv + sy * 1.6 + ev;
    if (st === WALK || st === WAG) {
      if (tdu * tdu + tdv * tdv > 1e-5) {
        const want = Math.atan2(tdv, tdu);
        let dh = want - hdg;
        while (dh > Math.PI) dh -= TAU; while (dh < -Math.PI) dh += TAU;
        const maxTurn = 220 * DEG * dt;
        hdg += clamp(dh, -maxTurn, maxTurn);
      }
    }
    // speed: slow near obstacles, ease in/out
    let target = want * (1 - slow * 0.85);
    if (st === WAG) target = 2.2 * (1 - slow * 0.5);
    spd += clamp(target - spd, -6 * dt, 6 * dt);
    if (spd < 0) spd = 0;

    // integrate
    if (st === WALK || st === WAG) {
      u += Math.cos(hdg) * spd * dt;
      v += Math.sin(hdg) * spd * dt;
    }
    // bounds: soft turn back inside
    const m = 0.35;
    u = clamp(u, m, P.w - m); v = clamp(v, m * (p === 2 || p === 4 ? 0 : 1), p === 4 ? P.h : P.h - m);

    // tunnel: board (p4) bees may walk into the slot and onto the floor (p2)
    // handled by allowing p4 v>12 to switch to p2 when inside the tunnel x
    if (p === 4 && v > P.h - 0.05 && u > TUNNEL.x0 + 12.5 && u < TUNNEL.x1 + 12.5) {
      // cross into floor patch: floor u = x+13, v = z+24.5 ; board u = x+12.5, v = z+39.5
      const x = u - 12.5, z = -27.5; // at the mouth
      A.patch[i] = 2; A.u[i] = x + 13; A.v[i] = z + 24.5; A.hdg[i] = Math.atan2(1, 0); A.st[i] = WALK; A.tm[i] = 0; A.dur[i] = 2 + s1 * 3;
      continue;
    }
    if (p === 2 && v < 0.05 && u > TUNNEL.x0 && u < TUNNEL.x1) {
      const x = u - 13, z = -24.5;
      A.patch[i] = 4; A.u[i] = x + 12.5; A.v[i] = z + 39.5; A.hdg[i] = Math.atan2(-1, 0); A.st[i] = WALK; A.tm[i] = 0; A.dur[i] = 2 + s1 * 3;
      continue;
    }

    // store
    A.u[i] = u; A.v[i] = v; A.hdg[i] = hdg; A.spd[i] = spd; A.st[i] = st; A.tm[i] = tm; A.dur[i] = dur;
    // gait advances with distance walked (one cycle per .55 cm)
    A.gait[i] += spd * dt / 0.55 * TAU;
    // head / antennae / probe
    const hy = A.head[i * 2], hp = A.head[i * 2 + 1];
    if (st === INSPECT) { A.head[i * 2 + 1] = lerp(hp, -0.85, 0.2); A.head[i * 2] = lerp(hy, noise1(t * 2 + i, 9) * 0.3, 0.1); }
    else if (st === BEG) { A.head[i * 2] = lerp(hy, noise1(t * 3 + i, 11) * 0.5, 0.15); A.head[i * 2 + 1] = lerp(hp, 0.1, 0.1); }
    else if (st === FAN) { A.head[i * 2] = lerp(hy, 0, 0.1); A.head[i * 2 + 1] = lerp(hp, 0.15, 0.1); }
    else { A.head[i * 2] = lerp(hy, noise1(t * 1.3 + i, 12) * 0.4, 0.05); A.head[i * 2 + 1] = lerp(hp, noise1(t * 1.1 + i, 13) * 0.2, 0.05); }
    A.ant[i * 2] += dt * (2 + s3 * 3); A.ant[i * 2 + 1] += dt * (2 + s4 * 3);
    A.probe[i] = lerp(A.probe[i], st === INSPECT ? 0.6 : 0, 0.1);
  }
}

// small deterministic hash -> 0..1 (no Math.random in decisions)
function hash01(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
function noise1(x, seed) { const i = Math.floor(x), f = x - i; const a = hash01(i + seed * 57), b = hash01(i + 1 + seed * 57); const u = f * f * (3 - 2 * f); return (lerp(a, b, u) * 2 - 1); }

function nearest(i, maxD) {
  const p = A.patch[i], u = A.u[i], v = A.v[i];
  const cu = Math.floor(u / CELL), cv = Math.floor(v / CELL);
  let best = -1, bd = maxD * maxD;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    const arr = GRID.get(gkey(p, cu + a, cv + b)); if (!arr) continue;
    for (let k = 0; k < arr.length; k++) { const j = arr[k]; if (j === i) continue; let dx = u - A.u[j], dy = v - A.v[j]; const d2 = dx * dx + dy * dy; if (d2 < bd) { bd = d2; best = j; } }
  }
  return best;
}

// ---------------------------------------------------------------------------
// run the simulation once at load and store tracks
function simulate() {
  initAgents();
  for (let w = 0; w < WINDOWS.length; w++) {
    const [t0, t1] = WINDOWS[w];
    const start = t0 - WARM;
    const nSteps = Math.ceil((t1 - start) / DT) + 1;
    STEPS[w] = nSteps;
    const n = N;
    const tr = {
      u: new Float32Array(nSteps * n), v: new Float32Array(nSteps * n),
      hdg: new Float32Array(nSteps * n), spd: new Float32Array(nSteps * n),
      st: new Uint8Array(nSteps * n), gait: new Float32Array(nSteps * n),
      hy: new Float32Array(nSteps * n), hp: new Float32Array(nSteps * n),
      probe: new Float32Array(nSteps * n), antA: new Float32Array(nSteps * n), antB: new Float32Array(nSteps * n),
      patch: new Uint8Array(nSteps * n),
    };
    TR[w] = tr;
    for (let s = 0; s < nSteps; s++) {
      const t = start + s * DT;
      step(t, DT);
      const o = s * n;
      for (let i = 0; i < n; i++) {
        tr.u[o + i] = A.u[i]; tr.v[o + i] = A.v[i]; tr.hdg[o + i] = A.hdg[i]; tr.spd[o + i] = A.spd[i];
        tr.st[o + i] = A.st[i]; tr.gait[o + i] = A.gait[i]; tr.hy[o + i] = A.head[i * 2]; tr.hp[o + i] = A.head[i * 2 + 1];
        tr.probe[o + i] = A.probe[i]; tr.antA[o + i] = A.ant[i * 2]; tr.antB[o + i] = A.ant[i * 2 + 1]; tr.patch[o + i] = A.patch[i];
      }
    }
  }
}

// ---------------------------------------------------------------------------
// sampling tracks at film time t
const _pos = new THREE.Vector3(), _quat = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _up = new THREE.Vector3(), _right = new THREE.Vector3(), _fwd = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _e = new THREE.Euler();

function sample(t) {
  // choose window
  let w = -1;
  if (t >= WINDOWS[0][0] && t <= WINDOWS[0][1]) w = 0;
  else if (t >= WINDOWS[1][0] && t <= WINDOWS[1][1]) w = 1;
  if (w < 0) return null;
  const [t0] = WINDOWS[w];
  const start = t0 - WARM;
  const f = (t - start) / DT;
  const s0 = clamp(Math.floor(f), 0, STEPS[w] - 1);
  const s1 = clamp(s0 + 1, 0, STEPS[w] - 1);
  const a = clamp(f - s0, 0, 1);
  return { w, s0, s1, a };
}

function patchFrame(p, u, v, hdg, outPos, outQuat) {
  const P = PATCH_DEF[p];
  patchPoint(P, u, v, outPos);
  // body faces -z in model space; on the patch, forward = heading in (u,v)
  _fwd.set(P.u[0] * Math.cos(hdg) + P.v[0] * Math.sin(hdg), P.u[1] * Math.cos(hdg) + P.v[1] * Math.sin(hdg), P.u[2] * Math.cos(hdg) + P.v[2] * Math.sin(hdg)).normalize();
  _up.set(P.n[0], P.n[1], P.n[2]);
  _right.crossVectors(_fwd, _up).normalize();
  _up.crossVectors(_right, _fwd).normalize();
  _m.makeBasis(_right, _up, _fwd.clone().negate());
  outQuat.setFromRotationMatrix(_m);
}

// ---------------------------------------------------------------------------
// the partner (hero detail) and her nectar drop
function buildPartner(ctx) {
  const bees = new Bees({ count: 1, detail: 'hero', rides: false });
  const group = new THREE.Group(); group.add(bees.group);
  const over = new THREE.Group(); over.add(bees.over);

  // nectar drop: a small stretched glossy amber blob between the tongues
  const dropGeo = new THREE.SphereGeometry(1, 20, 14);
  const dropMat = lit({
    uniforms: { uSw: { value: 0 } },
    frag: `
      s.alb = vec3(0.55,0.30,0.06); s.rough = 0.05; s.coat = 1.0; s.trans = 0.55; s.transCol = vec3(1.0,0.7,0.3); s.spec = 0.6;
      s.a = 1.0;`,
    fragHead: '', vertHead: '', vert: '', cutHead: '', cut: '', side: THREE.FrontSide, blend: false, rides: false, defines: {},
  });
  const drop = new THREE.Mesh(dropGeo, dropMat);
  drop.frustumCulled = false;
  over.add(drop);

  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3();
  const _pp = new THREE.Vector3(), _pq = new THREE.Quaternion();
  const _dropP = new THREE.Vector3(), _dropS = new THREE.Vector3();

  function update(t, camera, view) {
    const on = t >= 39.5 && t <= 45;
    group.visible = on; over.visible = on;
    if (!on) return;
    // camera stop pose
    const stop = pose(43.6);
    _p.copy(stop.pos); _q.copy(stop.quat);
    _f.set(0, 0, -1).applyQuaternion(_q); // camera forward
    _u.set(0, 1, 0).applyQuaternion(_q);  // camera up
    _r.set(1, 0, 0).applyQuaternion(_q);  // camera right
    // partner stands on comb L (x=-2.6, up +x), face .78 in front of camera eyes
    // her body is behind her face on the wax; she looks back at the camera
    const faceDist = 0.78;
    const side = Math.sin(12 * DEG) * 0.78;
    // position of her face point
    const fx = _p.x + _f.x * faceDist + _r.x * side;
    const fy = _p.y + _f.y * faceDist + _r.y * side - 0.02;
    const fz = _p.z + _f.z * faceDist + _r.z * side;
    // her body centre: on the comb, behind the face along her own -forward
    // she faces roughly -cameraForward (looking back), 12 deg off
    const look = _f.clone().negate().applyAxisAngle(_u, 12 * DEG).normalize();
    // body sits on wax: x = -2.6 + body radius; place body so face is at (fx,fy,fz)
    const bodyX = -2.6 + 0.21;
    // project face onto comb plane along look to find body
    const tBody = (bodyX - fx) / (look.x || 1e-5);
    const bx = bodyX, by = fy + look.y * tBody, bz = fz + look.z * tBody;
    // walk in from .8 cm farther away 40.6-41.4
    const walkIn = smooth(40.6, 41.4, t);
    const back = (1 - walkIn) * 0.8;
    let px = bx, py = by - look.y * back, pz = bz - look.z * back;
    // orientation: up = +x, forward = look
    _up.set(1, 0, 0);
    _fwd.copy(look);
    _right.crossVectors(_fwd, _up).normalize();
    _up.crossVectors(_right, _fwd).normalize();
    _m.makeBasis(_right, _up, _fwd.clone().negate());
    _pq.setFromRotationMatrix(_m);
    // step back and turn aside 43.0-43.8, walk off to camera right
    const leave = smooth(43.0, 43.8, t);
    if (leave > 0) {
      const off = leave * 2.2;
      px += _r.x * off; py += _r.y * off; pz += _r.z * off;
      // turn aside
      _fwd.applyAxisAngle(_u, leave * 0.9);
      _right.crossVectors(_fwd, _up).normalize(); _up.crossVectors(_right, _fwd).normalize();
      _m.makeBasis(_right, _up, _fwd.clone().negate()); _pq.setFromRotationMatrix(_m);
    }
    // antennae fencing 3-5 Hz
    const antA = Math.sin(t * TAU * 3.4) * 0.5 + 0.5;
    const antB = Math.sin(t * TAU * 4.1 + 1.7) * 0.5 + 0.5;
    // proboscis 0->1 41.45..41.8, pump till 42.9, fold
    let probe = smooth(41.45, 41.8, t);
    if (t > 42.9) probe = 1 - smooth(42.9, 43.2, t);
    const pump = 1 + Math.sin(t * TAU * 2.2) * 0.06 * probe;
    bees.put(0, _pp.set(px, py, pz), _pq, {
      size: 1.0, gait: t * 6, walk: leave > 0 ? 0.6 : 0, fly: 0, wing: 0,
      head: [0, -0.12], probe: probe * pump, ant: [antA, antB], breathe: t * 1.5, pollen: 0.3, seed: 0.5,
    });
    bees.setCount(1); bees.commit();
    // nectar drop at camera + forward*.40 - up*.13
    _dropP.copy(_p).addScaledVector(_f, 0.40).addScaledVector(_u, -0.13);
    const swell = smooth(41.5, 42.0, t) * (1 - smooth(42.7, 43.1, t));
    const ds = 0.05 * swell;
    _dropS.set(ds * 1.4, ds * 0.8, ds * 1.4);
    drop.position.copy(_dropP); drop.scale.copy(_dropS);
    drop.visible = swell > 0.01;
    dropMat.uniforms.uSw.value = swell;
  }
  return { group, over, update };
}

// ---------------------------------------------------------------------------
// main builder
export async function buildColony(ctx) {
  const { breathe } = ctx;
  // run the agent simulation once
  simulate();
  await breathe();

  const bees = new Bees({ count: N, detail: 'far', rides: false });
  const group = new THREE.Group(); group.add(bees.group);
  const over = new THREE.Group(); over.add(bees.over);

  const partner = buildPartner(ctx);
  group.add(partner.group); over.add(partner.over);

  // near-detail pool for close bees
  const nearBees = new Bees({ count: 46, detail: 'near', rides: false });
  group.add(nearBees.group); over.add(nearBees.over);

  const _pos = new THREE.Vector3(), _quat = new THREE.Quaternion();
  const _cp = new THREE.Vector3();
  const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere(new THREE.Vector3(), 1.6);

  function update(t, camera, view) {
    // group visibility: colony visible t<8.8 or t>34
    const vis = (t < 8.8 || t > 34);
    group.visible = vis; over.visible = vis;
    partner.update(t, camera, view);
    if (!vis) return;

    const sm = sample(t);
    if (!sm) { bees.setCount(0); bees.commit(); nearBees.setCount(0); nearBees.commit(); return; }
    const { w, s0, s1, a } = sm;
    const tr = TR[w]; const n = N; const o0 = s0 * n, o1 = s1 * n;
    _cp.copy(camera.position);

    camera.updateMatrixWorld();
    _fr.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let nearCount = 0;
    let farCount = 0;
    // gather near candidates with distance
    const nearList = [];
    for (let i = 0; i < n; i++) {
      const p = tr.patch[o0 + i], b = tr.patch[o1 + i] === p ? a : 0;
      const u = lerp(tr.u[o0 + i], tr.u[o1 + i], b);
      const v = lerp(tr.v[o0 + i], tr.v[o1 + i], b);
      const P = PATCH_DEF[p];
      patchPoint(P, u, v, _pos);
      const d = _pos.distanceTo(_cp);
      if (d < 6) { nearList.push([d, i, p, u, v]); }
    }
    nearList.sort((x, y) => x[0] - y[0]);
    const nearSet = new Set();
    for (let k = 0; k < nearList.length && nearCount < 46; k++) {
      const [d, i, p, u, v] = nearList[k];
      nearSet.add(i);
      const hdg = lerp(tr.hdg[o0 + i], tr.hdg[o1 + i], a);
      patchFrame(p, u, v, hdg, _pos, _quat);
      const spd = lerp(tr.spd[o0 + i], tr.spd[o1 + i], a);
      const st = tr.st[o0 + i];
      const gait = lerp(tr.gait[o0 + i], tr.gait[o1 + i], a);
      const hy = lerp(tr.hy[o0 + i], tr.hy[o1 + i], a);
      const hp = lerp(tr.hp[o0 + i], tr.hp[o1 + i], a);
      const probe = lerp(tr.probe[o0 + i], tr.probe[o1 + i], a);
      const antA = lerp(tr.antA[o0 + i], tr.antA[o1 + i], a);
      const antB = lerp(tr.antB[o0 + i], tr.antB[o1 + i], a);
      const fly = st === FAN ? 0.9 : 0;
      nearBees.put(nearCount, _pos, _quat, {
        size: A.size[i], gait, walk: st === WALK || st === WAG ? clamp(spd / 2.5, 0, 1) : 0, fly, wing: fly,
        head: [hy, hp], probe, ant: [antA, antB], breathe: t * 1.5 + i, pollen: A.pollen[i], seed: A.seed[i * 4],
      });
      nearCount++;
    }
    nearBees.setCount(nearCount); nearBees.commit();

    // far bees
    for (let i = 0; i < n; i++) {
      if (nearSet.has(i)) continue;
      const p = tr.patch[o0 + i], b = tr.patch[o1 + i] === p ? a : 0;
      const u = lerp(tr.u[o0 + i], tr.u[o1 + i], b);
      const v = lerp(tr.v[o0 + i], tr.v[o1 + i], b);
      const P = PATCH_DEF[p];
      patchPoint(P, u, v, _pos);
      const d = _pos.distanceTo(_cp);
      _sph.center.copy(_pos);
      if (d > 160 || !_fr.intersectsSphere(_sph)) continue;
      const hdg = lerp(tr.hdg[o0 + i], tr.hdg[o1 + i], a);
      patchFrame(p, u, v, hdg, _pos, _quat);
      const spd = lerp(tr.spd[o0 + i], tr.spd[o1 + i], a);
      const st = tr.st[o0 + i];
      const gait = lerp(tr.gait[o0 + i], tr.gait[o1 + i], a);
      const hy = lerp(tr.hy[o0 + i], tr.hy[o1 + i], a);
      const hp = lerp(tr.hp[o0 + i], tr.hp[o1 + i], a);
      const probe = lerp(tr.probe[o0 + i], tr.probe[o1 + i], a);
      const antA = lerp(tr.antA[o0 + i], tr.antA[o1 + i], a);
      const antB = lerp(tr.antB[o0 + i], tr.antB[o1 + i], a);
      const fly = st === FAN ? 0.9 : 0;
      bees.put(farCount, _pos, _quat, {
        size: A.size[i], gait, walk: st === WALK || st === WAG ? clamp(spd / 2.5, 0, 1) : 0, fly, wing: fly,
        head: [hy, hp], probe, ant: [antA, antB], breathe: t * 1.5 + i, pollen: A.pollen[i], seed: A.seed[i * 4],
      });
      farCount++;
      if (farCount >= N) break;
    }
    bees.setCount(farCount); bees.commit();
  }

  return { group, over, from: -1, to: 46, update };
}
