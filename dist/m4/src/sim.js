import * as THREE from 'three';
import { clamp, lerp, pchip } from './geo.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const G = 9.81;
const RHO = 1.2;
const TWO_PI = Math.PI * 2;
const RPM_TO_RAD = TWO_PI / 60;
const RAD_TO_RPM = 60 / TWO_PI;
// visual impeller rate: ~9 rev/s at full boost (a real 165000 rpm would strobe)
const TURBO_VIS = (9 * 60) / 165000;

export const SPEC = Object.freeze({
  bore: 0.084, stroke: 0.090, rod: 0.148, cylinders: 6, displacement: 2993,
  firingOrder: [1, 5, 3, 6, 2, 4],
  idle: 750, redline: 7200, compression: 9.3,
  powerMax: 375, powerMaxRpm: 6250,
  torqueMax: 650, torqueMaxLow: 2750, torqueMaxHigh: 5500,
  mass: 1800, carMass: 1725, driverMass: 75,
  wheelbase: 2.857, trackF: 1.617, trackR: 1.605,
  cgHeight: 0.53, frontShare: 0.52,
  rF: 0.3375, rR: 0.3395,
  cd: 0.34, area: 2.27, crr: 0.012, mu: 1.15,
  finalDrive: 3.154, vMax: 290 / 3.6, slow: 1 / 40,
  TIME_RATE: 2.5, // vehicle time runs 2.5x the clock so a demo does not take 20 s
});

export const GEARS = { 1: 5.000, 2: 3.200, 3: 2.143, 4: 1.720, 5: 1.313, 6: 1.000, 7: 0.823, 8: 0.640, R: -3.478, N: 0, P: 0 };
export const SHIFT = { 1: 'ABC', 2: 'ABE', 3: 'BCE', 4: 'BDE', 5: 'BCD', 6: 'CDE', 7: 'ACD', 8: 'ADE', R: 'ABD', N: 'AB', P: 'AB' };

const GEAR_ORDER = ['P', 'R', 'N', 1, 2, 3, 4, 5, 6, 7, 8];
const CLUTCH_KEYS = ['A', 'B', 'C', 'D', 'E'];

// member indices: s12, r1, c1r4, c2, r2s3, c3, r3s4, c4
const M_S12 = 0, M_R1 = 1, M_C1R4 = 2, M_C2 = 3, M_R2S3 = 4, M_C3 = 5, M_R3S4 = 6, M_C4 = 7;

// full-load torque curve (monotone pchip)
const TORQUE_RPM = [500, 1000, 1500, 2000, 2750, 5500, 6250, 6800, 7200];
const TORQUE_NM = [120, 300, 430, 545, 650, 650, 573, 520, 480];
const fullLoadCurve = pchip(TORQUE_RPM, TORQUE_NM);

// scratch objects (shared, never exposed)
const _m4a = new THREE.Matrix4();
const _m4b = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v3 = new THREE.Vector3();

const WHEEL_POINTS = [
  new THREE.Vector3(1.4285, 0.3375, -0.8085),
  new THREE.Vector3(1.4285, 0.3375, 0.8085),
  new THREE.Vector3(-1.4285, 0.3395, -0.8025),
  new THREE.Vector3(-1.4285, 0.3395, 0.8025),
];
const FRONT_LOWER = [
  new THREE.Vector3(1.430, 0.205, -0.715),
  new THREE.Vector3(1.430, 0.205, 0.715),
];
const FRONT_AXIS = [
  new THREE.Vector3(1.405 - 1.430, 0.80 - 0.205, -0.58 - (-0.715)).normalize(),
  new THREE.Vector3(1.405 - 1.430, 0.80 - 0.205, 0.58 - 0.715).normalize(),
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function normGear(g) {
  if (g === 'R' || g === 'N' || g === 'P') return g;
  const n = Number(g);
  if (Number.isFinite(n) && n >= 1 && n <= 8) return Math.round(n);
  return 'N';
}
function isForwardGear(g) {
  return typeof g === 'number' && g >= 1 && g <= 8;
}
function needsLowSpeed(from, to) {
  return !isForwardGear(from) || !isForwardGear(to);
}
function isDownshift(from, to) {
  return isForwardGear(from) && isForwardGear(to) && to < from;
}
function stepGear(from, to) {
  const i = GEAR_ORDER.indexOf(from);
  const j = GEAR_ORDER.indexOf(to);
  if (i < 0 || j < 0 || i === j) return to;
  return GEAR_ORDER[i + Math.sign(j - i)];
}
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function wrap(a, m) {
  return a - m * Math.floor(a / m);
}
function springStep(S, name, target, wn, zeta, dt) {
  const x = S[name];
  const v = S[name + 'V'];
  const a = wn * wn * (target - x) - 2 * zeta * wn * v;
  const nv = v + a * dt;
  S[name] = x + nv * dt;
  S[name + 'V'] = nv;
}
function lagTemp(S, key, target, tau, dt) {
  const t = S.temp[key];
  S.temp[key] = t + (target - t) * (1 - Math.exp(-dt / tau));
}

// ---------------------------------------------------------------------------
// Eight-speed planetary gearset kinematics
// ---------------------------------------------------------------------------
function gauss(A, b) {
  for (let col = 0; col < 8; col++) {
    let piv = col;
    let max = Math.abs(A[col][col]);
    for (let r = col + 1; r < 8; r++) {
      const v = Math.abs(A[r][col]);
      if (v > max) { max = v; piv = r; }
    }
    if (max < 1e-12) continue;
    if (piv !== col) {
      const tmp = A[piv]; A[piv] = A[col]; A[col] = tmp;
      const tb = b[piv]; b[piv] = b[col]; b[col] = tb;
    }
    const inv = 1 / A[col][col];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = A[r][col] * inv;
      if (f !== 0) {
        const Ar = A[r], Ac = A[col];
        for (let c = col; c < 8; c++) Ar[c] -= f * Ac[c];
        b[r] -= f * b[col];
      }
    }
  }
  const x = new Float64Array(8);
  for (let i = 0; i < 8; i++) x[i] = b[i] / A[i][i];
  return x;
}

function buildAndSolve(gear) {
  const A = [];
  for (let i = 0; i < 8; i++) A.push(new Float64Array(8));
  const b = new Float64Array(8);
  // four planetary equations: zs*ws + zr*wr = (zs+zr)*wc
  A[0][M_S12] = 48; A[0][M_R1] = 96; A[0][M_C1R4] = -144;
  A[1][M_S12] = 54; A[1][M_R2S3] = 96; A[1][M_C2] = -150;
  A[2][M_R2S3] = 69; A[2][M_R3S4] = 111; A[2][M_C3] = -180;
  A[3][M_R3S4] = 24; A[3][M_C1R4] = 96; A[3][M_C4] = -120;
  // input: c2 = 1
  A[4][M_C2] = 1; b[4] = 1;
  // engaged shift elements
  const elems = SHIFT[gear];
  let row = 5;
  for (let k = 0; k < elems.length; k++) {
    const ch = elems[k];
    if (ch === 'A') A[row][M_S12] = 1;
    else if (ch === 'B') A[row][M_R1] = 1;
    else if (ch === 'C') { A[row][M_C2] = 1; A[row][M_R3S4] = -1; }
    else if (ch === 'D') { A[row][M_C3] = 1; A[row][M_C4] = -1; }
    else if (ch === 'E') { A[row][M_R2S3] = 1; A[row][M_R3S4] = -1; }
    row++;
  }
  // parked output for N/P
  if (gear === 'N' || gear === 'P') {
    A[row][M_C4] = 1;
    row++;
  }
  return gauss(A, b);
}

const unitCache = new Map();
function getUnit(gear) {
  let u = unitCache.get(gear);
  if (u) return u;
  const x = buildAndSolve(gear);
  u = {
    s12: x[M_S12], r1: x[M_R1], c1r4: x[M_C1R4], c2: x[M_C2],
    r2s3: x[M_R2S3], c3: x[M_C3], r3s4: x[M_R3S4], c4: x[M_C4],
    planets: [
      -(x[M_S12] - x[M_C1R4]) * (48 / 24),
      -(x[M_S12] - x[M_C2]) * (54 / 21),
      -(x[M_R2S3] - x[M_C3]) * (69 / 21),
      -(x[M_R3S4] - x[M_C4]) * (24 / 36),
    ],
  };
  unitCache.set(gear, u);
  return u;
}

export function solveGearset(gear, wIn) {
  const g = normGear(gear);
  const u = getUnit(g);
  const w = Number.isFinite(wIn) ? wIn : 0;
  return {
    s12: u.s12 * w, r1: u.r1 * w, c1r4: u.c1r4 * w, c2: u.c2 * w,
    r2s3: u.r2s3 * w, c3: u.c3 * w, r3s4: u.r3s4 * w, c4: u.c4 * w,
    planets: [u.planets[0] * w, u.planets[1] * w, u.planets[2] * w, u.planets[3] * w],
  };
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------
export function createSim() {
  const C = { rpm: SPEC.idle, gear: 'P', steer: 0, susp: 0, brake: 0 };

  const S = {
    // engine
    engine: 'running', rpm: SPEC.idle, throttle: 0, load: 0, torque: 0, power: 0, boost: 0, turboRpm: 9000,
    // vehicle
    v: 0, dir: 1, speedKmh: 0, wheelRpm: 0, accel: 0, accelG: 0, tc: false, lockup: 0, time: 0, shiftCount: 0,
    // gears
    shifting: false, shift: 0, gearFrom: 'P', gearTo: 'P', gear: 'P', gearReq: 'P',
    // brakes
    autoBrake: 0, brake: 0, brakeTorque: [0, 0, 0, 0], brakeTemp: [60, 60, 60, 60], padGap: 0.0006,
    // chassis
    loads: [0, 0, 0, 0], steer: [0, 0], handwheel: 0, turnRadius: Infinity, rack: 0, ay: 0,
    heave: 0, heaveV: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0,
    sprung: new THREE.Matrix4(), travel: [0, 0, 0, 0],
    hub: [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()],
    // visual angles
    wheelRoll: [0, 0, 0, 0], crank: 0, crankSign: -1, turbine: 0,
    gs: { s12: 0, r1: 0, c1r4: 0, c2: 0, r2s3: 0, c3: 0, r3s4: 0, c4: 0, planets: [0, 0, 0, 0] },
    prop: 0, turboAngle: 0,
    w: { crank: 0, input: 0, prop: 0, wheelF: 0, wheelR: 0 },
    // heat
    temp: { gas: 455, manifold: 395, turbine: 435, downpipe: 335, midpipe: 255, silencer: 120, tips: 80, head: 95, block: 90, oil: 90, coolant: 90, gearbox: 80, diff: 80 },
    flow: { engine: 0, converter: 0, gearbox: 0, prop: 0, diff: 0, wheel: 0 },
    clutch: { A: 0, B: 0, C: 0, D: 0, E: 0 },
    // internal timers
    engineTimer: 0, flareTime: 10, stopTimer: 0, stopRpm0: 0, waitingLow: false,
  };

  // S.crank is a time-like positive angle (0..4*pi). Every other powertrain angle
  // (S.gs.*, S.turbine, S.prop, S.wheelRoll) is a real rotation about +X. The
  // engine turns clockwise seen from the front, i.e. a NEGATIVE rotation about
  // +X, so those angles accumulate with the visual sign crankSign = -1.
  function reset() {
    S.engine = 'running';
    S.rpm = SPEC.idle;
    S.throttle = 0;
    S.load = 0;
    S.torque = 0;
    S.power = 0;
    S.boost = 0;
    S.turboRpm = 9000;
    S.v = 0;
    S.dir = 1;
    S.speedKmh = 0;
    S.wheelRpm = 0;
    S.accel = 0;
    S.accelG = 0;
    S.tc = false;
    S.lockup = 0;
    S.time = 0;
    S.shiftCount = 0;
    S.shifting = false;
    S.shift = 0;
    S.gearFrom = 'P';
    S.gearTo = 'P';
    S.gear = 'P';
    S.gearReq = 'P';
    S.autoBrake = 0;
    S.brake = 0;
    for (let i = 0; i < 4; i++) {
      S.brakeTorque[i] = 0;
      S.brakeTemp[i] = 60;
      S.loads[i] = 0;
      S.steer[i] = 0;
      S.travel[i] = 0;
      S.wheelRoll[i] = 0;
      S.hub[i].identity();
    }
    S.padGap = 0.0006;
    S.handwheel = 0;
    S.turnRadius = Infinity;
    S.rack = 0;
    S.ay = 0;
    S.heave = 0; S.heaveV = 0;
    S.pitch = 0; S.pitchV = 0;
    S.roll = 0; S.rollV = 0;
    S.sprung.identity();
    S.crank = 0;
    S.turbine = 0;
    S.prop = 0;
    S.turboAngle = 0;
    S.gs.s12 = 0; S.gs.r1 = 0; S.gs.c1r4 = 0; S.gs.c2 = 0;
    S.gs.r2s3 = 0; S.gs.c3 = 0; S.gs.r3s4 = 0; S.gs.c4 = 0;
    for (let i = 0; i < 4; i++) S.gs.planets[i] = 0;
    S.w.crank = 0; S.w.input = 0; S.w.prop = 0; S.w.wheelF = 0; S.w.wheelR = 0;
    S.temp.gas = 455; S.temp.manifold = 395; S.temp.turbine = 435;
    S.temp.downpipe = 335; S.temp.midpipe = 255; S.temp.silencer = 120;
    S.temp.tips = 80; S.temp.head = 95; S.temp.block = 90; S.temp.oil = 90;
    S.temp.coolant = 90; S.temp.gearbox = 80; S.temp.diff = 80;
    S.flow.engine = 0; S.flow.converter = 0; S.flow.gearbox = 0;
    S.flow.prop = 0; S.flow.diff = 0; S.flow.wheel = 0;
    S.clutch.A = 1; S.clutch.B = 1; S.clutch.C = 0; S.clutch.D = 0; S.clutch.E = 0;
    S.engineTimer = 0; S.flareTime = 10; S.stopTimer = 0; S.stopRpm0 = 0; S.waitingLow = false;
    const W = SPEC.mass * G;
    S.loads[0] = S.loads[1] = W * SPEC.frontShare / 2;
    S.loads[2] = S.loads[3] = W * (1 - SPEC.frontShare) / 2;
  }

  function start() {
    if (S.engine === 'off') {
      S.engine = 'cranking';
      S.engineTimer = 0.9;
      S.rpm = 240;
      S.throttle = 0;
    }
  }

  function stop() {
    if (S.engine !== 'off') {
      S.engine = 'off';
      S.stopTimer = 0.8;
      S.stopRpm0 = S.rpm;
    }
  }

  function step(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (dt > 0.1) dt = 0.1;
    const maxH = 1 / 240;
    let n = Math.ceil(dt / maxH);
    if (n < 1) n = 1;
    const h = dt / n;
    for (let i = 0; i < n; i++) substep(h);
  }

  function substep(dt) {
    const dtV = dt * SPEC.TIME_RATE;
    S.time += dtV;

    // --- engine state machine ---
    if (S.engine === 'cranking') {
      S.engineTimer -= dtV;
      S.rpm = 240;
      S.throttle = 0;
      if (S.engineTimer <= 0) {
        S.engine = 'running';
        S.flareTime = 0;
      }
    } else if (S.engine === 'off') {
      if (S.stopTimer > 0) {
        S.stopTimer -= dtV;
        S.rpm = Math.max(0, S.stopRpm0 * (S.stopTimer / 0.8));
      } else {
        S.rpm = 0;
      }
      S.throttle = 0;
    } else {
      S.flareTime += dtV;
    }

    // --- gear request and shift scheduling ---
    S.autoBrake = 0;
    S.waitingLow = false;
    const req = normGear(C.gear);
    S.gearReq = req;
    if (!S.shifting && S.gear !== req) {
      const next = stepGear(S.gear, req);
      let allowed = true;
      if (needsLowSpeed(S.gear, next) && S.v >= 1) allowed = false;
      if (allowed && isDownshift(S.gear, next)) {
        const lockedNext = S.v / SPEC.rR * Math.abs(GEARS[next]) * SPEC.finalDrive * RAD_TO_RPM;
        if (lockedNext > 7000) allowed = false;
      }
      if (allowed) {
        S.shifting = true;
        S.shift = 0;
        S.gearFrom = S.gear;
        S.gearTo = next;
      } else if (needsLowSpeed(S.gear, next) && S.v >= 1) {
        S.autoBrake = Math.max(S.autoBrake, 0.5);
        S.waitingLow = true;
      } else if (isDownshift(S.gear, next)) {
        S.autoBrake = Math.max(S.autoBrake, 0.35);
      }
    }
    // idle release: coast down with at most 0.25 auto-brake
    if ((isForwardGear(S.gear) || S.gear === 'R') && C.rpm <= 800 && S.v > 0) {
      S.autoBrake = Math.max(S.autoBrake, 0.25);
    }

    // --- shift progress ---
    if (S.shifting) {
      S.shift += dtV / 0.24;
      if (S.shift >= 1) {
        S.shift = 1;
        S.gear = S.gearTo;
        S.shifting = false;
        S.shiftCount++;
        S.gearFrom = S.gear;
        S.gearTo = S.gear;
        S.shift = 0;
      }
    }

    // --- clutch crossfade ---
    const fromElems = SHIFT[S.gearFrom];
    const toElems = SHIFT[S.gearTo];
    const tShift = S.shifting ? S.shift : 0;
    for (let k = 0; k < CLUTCH_KEYS.length; k++) {
      const ch = CLUTCH_KEYS[k];
      const a = fromElems.indexOf(ch) >= 0 ? 1 : 0;
      const b = toElems.indexOf(ch) >= 0 ? 1 : 0;
      S.clutch[ch] = a + (b - a) * tShift;
    }

    // --- driver model and engine speed ---
    const inGear = isForwardGear(S.gear) || S.gear === 'R';
    const ratioEff = S.shifting ? lerp(GEARS[S.gearFrom], GEARS[S.gearTo], S.shift) : GEARS[S.gear];
    if (S.engine === 'running') {
      let targetRpm = C.rpm;
      if (S.flareTime < 0.35) {
        targetRpm = lerp(240, 1500, S.flareTime / 0.35);
      } else if (S.flareTime < 1.35) {
        targetRpm = lerp(1500, C.rpm, (S.flareTime - 0.35) / 1.0);
      }
      if (!inGear) {
        // free revving in P/N
        if (S.waitingLow) targetRpm = SPEC.idle;
        const err = targetRpm - S.rpm;
        const tau = err > 0 ? 0.22 : 0.5;
        S.rpm += (targetRpm - S.rpm) * (1 - Math.exp(-dtV / tau));
        S.throttle = clamp(0.06 + (targetRpm - S.rpm) / 600, 0, 1);
      } else {
        let throttle = 0;
        if (!(C.brake > 0.02 || S.shifting || C.rpm <= 800 || S.waitingLow)) {
          const F_res = 0.5 * RHO * SPEC.cd * SPEC.area * S.v * S.v + SPEC.crr * SPEC.mass * G;
          const T_ff = F_res * SPEC.rR / (Math.abs(ratioEff) * SPEC.finalDrive * 0.92);
          const curveNow = fullLoadCurve(clamp(S.rpm, 500, 7200));
          const boostFactor = 0.5 + 0.5 * clamp(S.boost / 1.7, 0, 1);
          const T_max = Math.max(1, curveNow * boostFactor);
          const ff = T_ff / T_max;
          throttle = clamp(ff + (C.rpm - S.rpm) / 500, 0, 1);
        }
        S.throttle = throttle;
        const lockedRpm = S.v / SPEC.rR * Math.abs(ratioEff) * SPEC.finalDrive * RAD_TO_RPM;
        const lockup = smoothstep(900, 1600, lockedRpm);
        S.lockup = lockup;
        const slipTarget = SPEC.idle + 1500 * throttle * (1 - lockup);
        let rpm = Math.max(lockedRpm, slipTarget);
        if (lockedRpm > SPEC.redline) {
          rpm = SPEC.redline;
          S.throttle = 0;
        }
        S.rpm = clamp(rpm, SPEC.idle, SPEC.redline);
      }
    } else {
      S.throttle = 0;
      S.lockup = 0;
    }

    // --- turbocharger ---
    if (S.engine === 'running' || S.engine === 'cranking') {
      const turboTarget = 165000 * Math.sqrt(clamp(S.throttle * S.rpm / 3000, 0, 1));
      const tauT = turboTarget > S.turboRpm ? 0.35 : 0.7;
      S.turboRpm += (turboTarget - S.turboRpm) * (1 - Math.exp(-dtV / tauT));
      if (S.engine === 'running') S.turboRpm = Math.max(9000, S.turboRpm);
    } else {
      S.turboRpm += (0 - S.turboRpm) * (1 - Math.exp(-dtV / 0.7));
    }
    S.boost = 1.7 * Math.pow(S.turboRpm / 165000, 2);

    // --- engine torque / power / load ---
    if (S.engine === 'running') {
      const curve = fullLoadCurve(clamp(S.rpm, 500, 7200));
      const boostFactor = 0.5 + 0.5 * clamp(S.boost / 1.7, 0, 1);
      if (inGear && S.throttle < 0.02 && S.rpm > 900) {
        S.torque = -45 * clamp(S.rpm / 3000, 0, 1);
      } else {
        S.torque = curve * S.throttle * boostFactor;
      }
      S.power = S.torque * S.rpm * RPM_TO_RAD / 1000;
      S.load = clamp(S.torque / 650, 0, 1);
    } else {
      S.torque = 0;
      S.power = 0;
      S.load = 0;
    }

    // --- longitudinal vehicle dynamics ---
    const F_eng = S.torque * Math.abs(ratioEff) * SPEC.finalDrive * 0.92 / SPEC.rR;
    const rearLoad = S.loads[2] + S.loads[3];
    const F_max = SPEC.mu * rearLoad;
    let F_trac = F_eng;
    S.tc = false;
    if (F_trac > F_max) { F_trac = F_max; S.tc = true; }
    else if (F_trac < -F_max) { F_trac = -F_max; S.tc = true; }
    const F_res = 0.5 * RHO * SPEC.cd * SPEC.area * S.v * S.v + SPEC.crr * SPEC.mass * G;
    const bDemand = Math.max(C.brake, S.autoBrake);
    S.brake += (bDemand - S.brake) * (1 - Math.exp(-dtV / 0.06));
    const aBrake = Math.min(S.brake * 1.15 * G, SPEC.mu * G);
    let a;
    if (S.v > 0.001) {
      a = F_trac / SPEC.mass - F_res / SPEC.mass - aBrake;
    } else if (F_trac > 0) {
      a = F_trac / SPEC.mass - SPEC.crr * G;
      if (a < 0) a = 0;
    } else {
      a = 0;
    }
    S.v += a * dtV;
    if (S.v < 0) S.v = 0;
    if (S.v > SPEC.vMax) S.v = SPEC.vMax;
    S.dir = (S.gear === 'R') ? -1 : 1;
    S.accel = a * S.dir;
    S.accelG = S.accel / G;

    // --- steering / Ackermann ---
    const handTarget = C.steer * 420;
    S.handwheel += (handTarget - S.handwheel) * (1 - Math.exp(-dtV / 0.12));
    const meanDeg = S.handwheel / 15.0; // overall steering ratio 15.0:1
    const meanRad = meanDeg * Math.PI / 180;
    if (Math.abs(meanRad) > 1e-6) {
      const sign = Math.sign(meanRad);
      const aMean = Math.abs(meanRad);
      const R = SPEC.wheelbase / Math.tan(aMean);
      const track = SPEC.trackF;
      const inner = Math.atan(SPEC.wheelbase / (R - track / 2));
      const outer = Math.atan(SPEC.wheelbase / (R + track / 2));
      if (sign >= 0) {
        S.steer[0] = sign * outer;
        S.steer[1] = sign * inner;
      } else {
        S.steer[0] = sign * inner;
        S.steer[1] = sign * outer;
      }
      S.turnRadius = R * sign;
    } else {
      S.steer[0] = 0;
      S.steer[1] = 0;
      S.turnRadius = Infinity;
    }
    S.rack = 0.135 * Math.sin(meanRad);
    if (isFinite(S.turnRadius) && Math.abs(S.turnRadius) > 1e-6) {
      S.ay = clamp(S.v * S.v / S.turnRadius, -8.5, 8.5);
    } else {
      S.ay = 0;
    }

    // --- wheel loads ---
    const W = SPEC.mass * G;
    const F_static = W * SPEC.frontShare / 2;
    const R_static = W * (1 - SPEC.frontShare) / 2;
    const dLong = SPEC.mass * S.accel * SPEC.cgHeight / SPEC.wheelbase;
    const dLatF = SPEC.mass * S.ay * SPEC.cgHeight / SPEC.trackF;
    const dLatR = SPEC.mass * S.ay * SPEC.cgHeight / SPEC.trackR;
    S.loads[0] = Math.max(0, F_static - dLong / 2 + dLatF / 2);
    S.loads[1] = Math.max(0, F_static - dLong / 2 - dLatF / 2);
    S.loads[2] = Math.max(0, R_static + dLong / 2 + dLatR / 2);
    S.loads[3] = Math.max(0, R_static + dLong / 2 - dLatR / 2);

    // --- body spring-damper ---
    const deflF = ((S.loads[0] - F_static) + (S.loads[1] - F_static)) / 2 / 45000;
    const deflR = ((S.loads[2] - R_static) + (S.loads[3] - R_static)) / 2 / 60000;
    const pitchTarget = (deflR - deflF) / SPEC.wheelbase;
    const deflLeft = ((S.loads[0] - F_static) / 45000 + (S.loads[2] - R_static) / 60000) / 2;
    const deflRight = ((S.loads[1] - F_static) / 45000 + (S.loads[3] - R_static) / 60000) / 2;
    const trackAvg = (SPEC.trackF + SPEC.trackR) / 2;
    const rollTarget = (deflLeft - deflRight) / trackAvg;
    const heaveTarget = C.susp > 0 ? -0.045 * C.susp : -0.030 * C.susp;
    const wn = 2 * Math.PI * 1.6;
    const zeta = 0.45;
    springStep(S, 'heave', heaveTarget, wn, zeta, dtV);
    springStep(S, 'pitch', pitchTarget, wn, zeta, dtV);
    springStep(S, 'roll', rollTarget, wn, zeta, dtV);

    // --- sprung body matrix ---
    _m4a.makeTranslation(0, 0.53, 0);
    _m4b.makeRotationZ(S.pitch);
    _m4a.multiply(_m4b);
    _m4b.makeRotationX(S.roll);
    _m4a.multiply(_m4b);
    _m4b.makeTranslation(0, -0.53, 0);
    _m4a.multiply(_m4b);
    S.sprung.makeTranslation(0, S.heave, 0);
    S.sprung.multiply(_m4a);
    for (let i = 0; i < 4; i++) {
      _v3.copy(WHEEL_POINTS[i]).applyMatrix4(S.sprung);
      S.travel[i] = WHEEL_POINTS[i].y - _v3.y;
    }

    // --- hub matrices ---
    for (let i = 0; i < 4; i++) {
      if (i < 2) {
        const lower = FRONT_LOWER[i];
        const axis = FRONT_AXIS[i];
        _q.setFromAxisAngle(axis, -S.steer[i]);
        _m4a.makeRotationFromQuaternion(_q);
        _m4b.makeTranslation(-lower.x, -lower.y, -lower.z);
        _m4a.multiply(_m4b);
        _m4b.makeTranslation(lower.x, lower.y, lower.z);
        _m4a.premultiply(_m4b);
        S.hub[i].copy(_m4a);
      } else {
        S.hub[i].identity();
      }
    }

    // --- speeds ---
    const dir = S.dir;
    S.w.wheelR = (S.v / SPEC.rR) * dir;
    S.w.wheelF = (S.v / SPEC.rF) * dir;
    S.w.prop = S.w.wheelR * SPEC.finalDrive;
    S.w.input = S.w.prop * ratioEff;
    S.w.crank = S.rpm * RPM_TO_RAD;
    S.speedKmh = S.v * 3.6;
    S.wheelRpm = Math.abs(S.w.wheelR) * RAD_TO_RPM;

    // --- visual angles ---
    const visDt = dtV * SPEC.slow;
    S.crank += S.w.crank * visDt;
    S.crank = wrap(S.crank, 4 * Math.PI);
    const wIn = S.w.input;
    const uFrom = getUnit(S.gearFrom);
    const uTo = getUnit(S.gearTo);
    const tS = S.shifting ? S.shift : 0;
    const wFrom = wIn * (1 - tS);
    const wTo = wIn * tS;
    // clock-wise seen from the front = negative rotation about +X
    const VX = -1;
    S.gs.s12 += VX * (uFrom.s12 * wFrom + uTo.s12 * wTo) * visDt;
    S.gs.r1 += VX * (uFrom.r1 * wFrom + uTo.r1 * wTo) * visDt;
    S.gs.c1r4 += VX * (uFrom.c1r4 * wFrom + uTo.c1r4 * wTo) * visDt;
    S.gs.c2 += VX * (uFrom.c2 * wFrom + uTo.c2 * wTo) * visDt;
    S.gs.r2s3 += VX * (uFrom.r2s3 * wFrom + uTo.r2s3 * wTo) * visDt;
    S.gs.c3 += VX * (uFrom.c3 * wFrom + uTo.c3 * wTo) * visDt;
    S.gs.r3s4 += VX * (uFrom.r3s4 * wFrom + uTo.r3s4 * wTo) * visDt;
    // carrier member c4 is the output: it must track the propshaft exactly, even
    // mid-shift, so that the pinion keeps meshing with the crown wheel
    S.gs.c4 += VX * S.w.prop * visDt;
    S.gs.s12 = wrap(S.gs.s12, TWO_PI);
    S.gs.r1 = wrap(S.gs.r1, TWO_PI);
    S.gs.c1r4 = wrap(S.gs.c1r4, TWO_PI);
    S.gs.c2 = wrap(S.gs.c2, TWO_PI);
    S.gs.r2s3 = wrap(S.gs.r2s3, TWO_PI);
    S.gs.c3 = wrap(S.gs.c3, TWO_PI);
    S.gs.r3s4 = wrap(S.gs.r3s4, TWO_PI);
    S.gs.c4 = wrap(S.gs.c4, TWO_PI);
    for (let i = 0; i < 4; i++) {
      S.gs.planets[i] += VX * (uFrom.planets[i] * wFrom + uTo.planets[i] * wTo) * visDt;
      S.gs.planets[i] = wrap(S.gs.planets[i], TWO_PI);
    }
    S.turbine = S.gs.c2;
    S.prop = S.gs.c4;
    S.wheelRoll[0] += S.w.wheelF * visDt;
    S.wheelRoll[1] += S.w.wheelF * visDt;
    S.wheelRoll[2] += S.w.wheelR * visDt;
    S.wheelRoll[3] += S.w.wheelR * visDt;
    for (let i = 0; i < 4; i++) S.wheelRoll[i] = wrap(S.wheelRoll[i], TWO_PI);
    S.turboAngle += S.turboRpm * RPM_TO_RAD * TURBO_VIS * dt;
    S.turboAngle = wrap(S.turboAngle, TWO_PI);

    // --- brakes ---
    const totalBrake = S.brake * 1.15 * G * SPEC.mass;
    const frontBrake = totalBrake * 0.70 / 2;
    const rearBrake = totalBrake * 0.30 / 2;
    if (S.v < 0.01) {
      S.brakeTorque[0] = 0; S.brakeTorque[1] = 0; S.brakeTorque[2] = 0; S.brakeTorque[3] = 0;
    } else {
      S.brakeTorque[0] = Math.min(frontBrake * SPEC.rF, SPEC.mu * S.loads[0] * SPEC.rF);
      S.brakeTorque[1] = Math.min(frontBrake * SPEC.rF, SPEC.mu * S.loads[1] * SPEC.rF);
      S.brakeTorque[2] = Math.min(rearBrake * SPEC.rR, SPEC.mu * S.loads[2] * SPEC.rR);
      S.brakeTorque[3] = Math.min(rearBrake * SPEC.rR, SPEC.mu * S.loads[3] * SPEC.rR);
    }
    S.padGap = lerp(0.0006, 0, S.brake);
    for (let i = 0; i < 4; i++) {
      const rad = i < 2 ? SPEC.rF : SPEC.rR;
      const mass = i < 2 ? 11.5 : 9.5;
      const force = S.brakeTorque[i] / rad;
      const P = force * S.v;
      const heat = P * dtV / (mass * 520);
      const cool = (S.brakeTemp[i] - 25) * (0.004 + 0.0012 * S.v) * dtV;
      S.brakeTemp[i] = clamp(S.brakeTemp[i] + heat - cool, 25, 1200);
    }

    // --- heat ---
    const load = S.load;
    const rpmN = S.rpm / SPEC.redline;
    const gasT = 420 + 510 * clamp(0.75 * load + 0.25 * rpmN, 0, 1);
    lagTemp(S, 'gas', gasT, 1.5, dtV);
    lagTemp(S, 'manifold', gasT - 60, 2.0, dtV);
    lagTemp(S, 'turbine', gasT - 20, 2.5, dtV);
    lagTemp(S, 'downpipe', gasT - 120, 3.0, dtV);
    lagTemp(S, 'midpipe', gasT - 200, 4.0, dtV);
    lagTemp(S, 'silencer', 120 + 250 * load, 5.0, dtV);
    lagTemp(S, 'tips', 80 + 150 * load, 6.0, dtV);
    lagTemp(S, 'head', 90 + 80 * load, 4.0, dtV);
    lagTemp(S, 'block', 90 + 40 * load, 5.0, dtV);
    lagTemp(S, 'oil', 90 + 50 * load, 6.0, dtV);
    lagTemp(S, 'coolant', 90, 6.0, dtV);
    lagTemp(S, 'gearbox', 80 + 50 * load, 5.0, dtV);
    lagTemp(S, 'diff', 80 + 60 * load, 5.0, dtV);

    // --- torque path ---
    S.flow.engine = S.torque;
    S.flow.converter = S.torque * 0.95;
    S.flow.gearbox = S.torque * ratioEff;
    S.flow.prop = S.flow.gearbox * 0.98;
    S.flow.diff = S.flow.prop * SPEC.finalDrive;
    S.flow.wheel = S.flow.diff * 0.5;
  }

  reset();
  return { C, S, step, reset, start, stop };
}
