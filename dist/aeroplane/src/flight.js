// Flight plan, autopilot and live simulation. SI units, radians. No THREE, no DOM.
import {
  DEG, G, MASS_MIN, MASS_MAX, MASS_DEFAULT, S_WING,
  createState, copyState, refresh, step, trimLevel, stallSpeed, n1For
} from './physics.js';

const H = 1 / 120;
export const DURATION = 176;
const SNAP_DT = 0.1;
const CAP = 400;
const D = DEG;
const CHORD = 3.9;

export const PHASES = [
  { name: 'Takeoff', t0: 0, t1: 42, cut: false },
  { name: 'Climb', t0: 42, t1: 72, cut: false },
  { name: 'Cruise', t0: 72, t1: 96, cut: true },
  { name: 'Descent', t0: 96, t1: 122, cut: true },
  { name: 'Stall', t0: 122, t1: 146, cut: true },
  { name: 'Recovery', t0: 146, t1: 176, cut: false }
];
const CUTS = [72, 96, 122];

function cl(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function slew(v, target, maxDelta) {
  if (v < target) { v += maxDelta; if (v > target) v = target; }
  else if (v > target) { v -= maxDelta; if (v < target) v = target; }
  return v;
}
function smoothstep(x) {
  if (x < 0) x = 0; else if (x > 1) x = 1;
  return x * x * (3 - 2 * x);
}
function phaseAt(t) {
  for (let i = PHASES.length - 1; i >= 0; i--) {
    if (t >= PHASES[i].t0 - 1e-9) return i;
  }
  return 0;
}
function resetElev(mem, s) {
  mem.i = 0;
  mem.e = s.elevCmd;
}

function createMem() {
  return {
    i: 0, e: 0, th: 0, gc: 0, ac: 0, st: 0, air: false, rot: false,
    hr: 0, Vref: 0, thr: 0, thrTrim: 0, Vhold: 0,
    thetaCmd: 0, gammaHold: 0, hRef: 0, altHold: false, holdCaptured: false,
    stallCaptured: false, stallThrStart: 0, stallHRef: 0,
    recCaptured: false
  };
}
function createGoal() {
  return { mode: 'plan', phase: 0, t0: 0, t: 0, manual: null, autopilot: true, sub: '' };
}

function w(s, manual, cmd, val) {
  if (cmd === 'thr' && manual.throttle) return;
  if (cmd === 'elevCmd' && manual.elevator) return;
  if (cmd === 'flapCmd' && manual.flap) return;
  if (cmd === 'bankCmd' && manual.bank) return;
  if (cmd === 'gearCmd' && manual.gear) return;
  if (cmd === 'spoilerCmd' && manual.spoiler) return;
  s[cmd] = val;
}

function alphaHold(s, mem, ac, dt) {
  const err = ac - s.alpha;
  mem.i = cl(mem.i + 0.8 * err * dt, -0.3, 0.3);
  const V = s.V;
  const qff = (s.L / s.mass - G * Math.cos(s.gamma)) / Math.max(V, 30);
  const de = (ac - s.trim) + 2.0 * err + mem.i - 1.6 * (s.q - qff)
    + 30 * s.q * CHORD / (2 * Math.max(V, 20)) / 1.1
    + 0.16 * (1 - s.sep) / 1.1;
  const e = cl(de >= 0 ? de / 0.44 : de / 0.26, -1, 1);
  mem.e = slew(mem.e, e, 1.5 * dt);
  s.elevCmd = mem.e;
}

function pathHold(s, mem, gc, dt, amax, rmax) {
  if (rmax === undefined) rmax = 1.6 * D;
  const Q = Math.max(s.qbar, 500) * S_WING * 5.0;
  const need = (s.W * Math.cos(s.gamma) - s.L - s.T * Math.sin(s.alpha)) / Q;
  const dg = cl((gc - s.gamma) / 2, -rmax, rmax) * s.mass * s.V / Q;
  const hi = (amax === null || amax === undefined) ? 90 * D : amax;
  const ac = cl(s.alpha + need + dg, -7 * D, hi);
  alphaHold(s, mem, ac, dt);
}

function altitudeHold(s, mem, hRef, dt, amax) {
  const gc = cl((hRef - s.h) / (s.V * 8), -3 * D, 3 * D);
  pathHold(s, mem, gc, dt, amax);
}

function speedHold(s, mem, Vref, dt, thrMax) {
  if (thrMax === undefined) thrMax = 0.92;
  const Tn = s.D + s.W * Math.sin(s.gamma) + s.mass * cl(0.15 * (Vref - s.V), -1, 1.2);
  const n = Tn > 0 ? n1For(Tn, s.rho / 1.225, s.mach) : 0.2;
  const target = cl((n - 0.2) / 0.8, 0, thrMax);
  s.thr = slew(s.thr, target, 0.35 * dt);
}

function pilotTakeoffClimb(s, mem, goal, dt, manual, phase) {
  const t = goal.t, t0 = goal.t0;
  let sub;
  const amax = s.alphaCrit - 3.5 * D;
  if (phase === 1 && !s.onGround) {
    const gt = 7 * D;
    const dg = 2.2 * D * dt;
    if (mem.gc < gt) mem.gc = Math.min(gt, mem.gc + dg);
    else mem.gc = Math.max(gt, mem.gc - 1.5 * D * dt);
    if (!manual.elevator) pathHold(s, mem, mem.gc, dt, amax);
    w(s, manual, 'flapCmd', s.V > 98 ? 0 : (s.V > 92 ? 0.15 : 0.375));
    sub = (s.V < 98 && s.flap > 0.02) ? 'accelerate' : 'climb';
    if (!manual.throttle) speedHold(s, mem, 130, dt, 0.92);
    w(s, manual, 'gearCmd', 0);
    w(s, manual, 'spoilerCmd', 0);
    w(s, manual, 'bankCmd', 0);
    return sub;
  }
  if (phase === 0) {
    const ramp = Math.min(1, (t - t0) / 2.5);
    const thrTarget = 0.97 * ramp;
    w(s, manual, 'thr', thrTarget);
    mem.thr = thrTarget;
  } else {
    w(s, manual, 'thr', 0.97);
    mem.thr = 0.97;
  }
  const Vr = 1.05 * stallSpeed(s, s.flap);
  if (s.V < Vr) {
    sub = 'roll';
    if (!manual.elevator) {
      mem.e = 0;
      s.elevCmd = 0;
      mem.i = 0;
    }
  } else if (!mem.air) {
    if (s.h > 1.5) {
      mem.air = true;
      mem.gc = s.gamma;
      mem.i = 0;
      sub = 'airborne';
    } else {
      sub = 'rotate';
      if (!mem.rot) { mem.rot = true; mem.th = s.theta; }
      mem.th = Math.min(mem.th + 3 * D * dt, 8.5 * D);
      if (!manual.elevator) {
        const err = mem.th - s.theta;
        mem.i = cl(mem.i + 0.3 * err * dt, -0.2, 0.2);
        const qff = mem.th < 8.5 * D ? 3 * D : 0;
        const hold = s.onGround ? 0.45 * Math.max(0, s.W - s.L) / (1.1 * Math.max(s.qbar, 500) * S_WING * CHORD) : 0;
        const de = (s.alpha - s.trim) + 1.6 * err + mem.i - 3 * (s.q - qff) + hold + 30 * s.q * CHORD / (2.2 * Math.max(s.V, 20));
        const e = cl(de >= 0 ? de / 0.44 : de / 0.26, -1, 1);
        mem.e = slew(mem.e, e, 1.5 * dt);
        s.elevCmd = mem.e;
      }
    }
  } else {
    sub = 'airborne';
    const vs = stallSpeed(s, s.flap);
    const gt = s.V > 1.13 * vs ? 8 * D : 5 * D;
    const dg = 2.2 * D * dt;
    if (mem.gc < gt) mem.gc = Math.min(gt, mem.gc + dg);
    else mem.gc = Math.max(gt, mem.gc - 1.5 * D * dt);
    if (!manual.elevator) pathHold(s, mem, mem.gc, dt, amax);
  }
  if (s.h > 12 && s.gamma > 0) w(s, manual, 'gearCmd', 0);
  w(s, manual, 'flapCmd', 0.375);
  w(s, manual, 'spoilerCmd', 0);
  w(s, manual, 'bankCmd', 0);
  return sub;
}

function pilotCruise(s, mem, goal, dt, manual) {
  const amax = s.alphaCrit - 3.5 * D;
  if (!manual.elevator) altitudeHold(s, mem, 11000, dt, amax);
  if (!manual.throttle) speedHold(s, mem, 230, dt, 0.92);
  w(s, manual, 'flapCmd', 0);
  w(s, manual, 'gearCmd', 0);
  w(s, manual, 'spoilerCmd', 0);
  w(s, manual, 'bankCmd', 0);
  return 'cruise';
}

function pilotDescent(s, mem, goal, dt, manual) {
  const t = goal.t, t0 = goal.t0;
  w(s, manual, 'thr', 0);
  mem.thr = 0;
  if (!manual.elevator) pathHold(s, mem, -3.2 * D, dt, s.alphaCrit - 3.5 * D);
  const dtPhase = t - t0;
  const spoilerCmd = (dtPhase >= 6 && dtPhase <= 17) ? 0.55 : 0;
  w(s, manual, 'spoilerCmd', spoilerCmd);
  w(s, manual, 'flapCmd', 0);
  w(s, manual, 'gearCmd', 0);
  w(s, manual, 'bankCmd', 0);
  return 'descent';
}

function pilotStall(s, mem, goal, dt, manual) {
  const t = goal.t, t0 = goal.t0;
  if (!mem.stallCaptured) {
    mem.stallCaptured = true;
    mem.stallThrStart = s.thr;
    mem.stallHRef = s.h;
    mem.st = 0;
  }
  const ramp = Math.min(1, (t - t0) / 1.5);
  const thrTarget = mem.stallThrStart * (1 - ramp);
  w(s, manual, 'thr', thrTarget);
  mem.thr = thrTarget;

  const tr = t - t0;
  if (mem.st === 0) {
    if (tr < 5) {
      if (!manual.elevator) altitudeHold(s, mem, 4600, dt, null);
    } else {
      mem.st = 1;
      mem.th = s.theta;
    }
  }
  if (mem.st === 1) {
    mem.th += 1.1 * D * dt;
    if (!manual.elevator) alphaHold(s, mem, s.alpha + (mem.th - s.theta), dt);
    if (s.sep < 0.55) mem.st = 2;
  } else if (mem.st === 2) {
    mem.th = Math.max(7 * D, mem.th - 0.9 * D * dt);
    if (!manual.elevator) alphaHold(s, mem, Math.min(s.alpha + (mem.th - s.theta), 22 * D), dt);
  }
  let sub;
  if (s.sep < 0.55) sub = 'stalled';
  else if (s.alpha > s.alphaCrit - 2.5 * D) sub = 'buffet';
  else sub = 'slowing';
  w(s, manual, 'flapCmd', 0);
  w(s, manual, 'gearCmd', 0);
  w(s, manual, 'spoilerCmd', 0);
  w(s, manual, 'bankCmd', 0);
  return sub;
}

function pilotRecovery(s, mem, goal, dt, manual) {
  const t = goal.t, t0 = goal.t0;
  const tr = t - t0;
  if (!mem.recCaptured) {
    mem.recCaptured = true;
    mem.st = 0;
    mem.ac = s.alpha;
    mem.gc = s.gamma;
    mem.hr = s.h;
    mem.Vref = s.V;
  }
  let sub;
  if (mem.st === 0 || mem.st === 1) {
    const acTarget = 6 * D;
    if (mem.ac < acTarget) mem.ac = Math.min(acTarget, mem.ac + 7 * D * dt);
    else mem.ac = Math.max(acTarget, mem.ac - 7 * D * dt);
    if (!manual.elevator) alphaHold(s, mem, mem.ac, dt);
    sub = mem.st === 0 ? 'unload' : 'power';
    if (mem.st === 0 && s.sep > 0.85) {
      mem.st = 1;
      sub = 'power';
    }
    if (mem.st === 1 && s.V > 1.18 * stallSpeed(s, 0)) {
      mem.st = 2;
      mem.gc = s.gamma;
      sub = 'pullout';
    }
  } else if (mem.st === 2) {
    mem.gc = Math.min(0, mem.gc + 3.2 * D * dt, s.gamma + 5 * D);
    if (!manual.elevator) pathHold(s, mem, mem.gc, dt, s.alphaCrit - 4 * D, 3.2 * D);
    sub = 'pullout';
    if (s.gamma > -1.5 * D) {
      mem.st = 3;
      mem.hr = s.h;
      mem.Vref = s.V;
      sub = 'level';
    }
  } else {
    if (!manual.elevator) altitudeHold(s, mem, mem.hr, dt, s.alphaCrit - 4 * D);
    if (!manual.throttle) speedHold(s, mem, mem.Vref, dt, 0.92);
    sub = 'level';
  }
  if (tr > 1 && mem.st < 3) {
    const thr = slew(s.thr, 0.92, 0.35 * dt);
    w(s, manual, 'thr', thr);
  }
  w(s, manual, 'flapCmd', 0);
  w(s, manual, 'gearCmd', 0);
  w(s, manual, 'spoilerCmd', 0);
  w(s, manual, 'bankCmd', 0);
  return sub;
}

function pilotHold(s, mem, goal, dt) {
  const manual = goal.manual;
  let sub = '';
  if (!mem.holdCaptured) {
    mem.holdCaptured = true;
    let g = s.gamma;
    if (g < -4 * D) g = -4 * D;
    if (g > 7 * D) g = 7 * D;
    if (s.onGround && g > 6 * D) g = 6 * D;
    mem.gammaHold = g;
    mem.Vhold = s.V;
    mem.hr = s.h;
    mem.altHold = Math.abs(s.gamma) < 1 * D;
    mem.thrTrim = s.thr;
    mem.i = 0;
    mem.e = s.elevCmd;
    mem.thetaCmd = s.theta;
    mem.thr = s.thr;
  }
  const onGround = s.onGround;
  const rotateOnGround = onGround && manual.throttle && !manual.elevator;
  const amax = s.alphaCrit - 3.5 * D;
  if (rotateOnGround) {
    return pilotTakeoffClimb(s, mem, goal, dt, manual, 0);
  }
  if (!manual.elevator) {
    if (mem.altHold) altitudeHold(s, mem, mem.hr, dt, amax);
    else pathHold(s, mem, mem.gammaHold, dt, amax);
  }
  if (!manual.throttle) speedHold(s, mem, mem.Vhold, dt, 0.92);
  return sub;
}

function pilotPlan(s, mem, goal, dt) {
  const phase = goal.phase, manual = goal.manual;
  let sub = '';
  if (phase === 0 || phase === 1) {
    sub = pilotTakeoffClimb(s, mem, goal, dt, manual, phase);
  } else if (phase === 2) {
    sub = pilotCruise(s, mem, goal, dt, manual);
  } else if (phase === 3) {
    sub = pilotDescent(s, mem, goal, dt, manual);
  } else if (phase === 4) {
    sub = pilotStall(s, mem, goal, dt, manual);
  } else if (phase === 5) {
    sub = pilotRecovery(s, mem, goal, dt, manual);
  }
  return sub;
}

export function pilot(s, mem, goal, dt) {
  if (goal.mode === 'hold') goal.sub = pilotHold(s, mem, goal, dt);
  else goal.sub = pilotPlan(s, mem, goal, dt);
}

export function initial(i, mass) {
  const s = createState();
  s.mass = mass;
  s.t = PHASES[i].t0;
  if (i === 0) {
    s.h = 0; s.V = 0;
    s.flap = 0.375; s.flapCmd = 0.375;
    s.gear = 1; s.gearCmd = 1;
    s.thr = 0; s.n1 = 0.2;
    s.trim = 0.045;
    s.roughness = 0.15;
    s.spoiler = 0; s.spoilerCmd = 0;
    s.elev = 0; s.elevCmd = 0;
    s.bankCmd = 0; s.phi = 0;
    s.gamma = 0; s.theta = 0; s.q = 0;
    s.sep = 1;
  } else if (i === 2) {
    s.h = 11000; s.V = 230;
    s.flap = 0; s.flapCmd = 0;
    s.gear = 0; s.gearCmd = 0;
    s.spoiler = 0; s.spoilerCmd = 0;
    s.roughness = 0.25;
    trimLevel(s, 0);
  } else if (i === 3) {
    s.h = 3600; s.V = 150;
    s.flap = 0; s.flapCmd = 0;
    s.gear = 0; s.gearCmd = 0;
    s.spoiler = 0; s.spoilerCmd = 0;
    s.roughness = 0.5;
    trimLevel(s, -3.2 * D);
  } else if (i === 4) {
    s.h = 4600;
    s.flap = 0; s.flapCmd = 0;
    s.gear = 0; s.gearCmd = 0;
    s.spoiler = 0; s.spoilerCmd = 0;
    s.roughness = 0.1;
    s.V = 100;
    const vs = stallSpeed(s, 0);
    s.V = 1.09 * vs;
    trimLevel(s, 0);
  }
  s.gearCmd = s.gear;
  s.flapCmd = s.flap;
  s.spoilerCmd = s.spoiler;
  s.t = PHASES[i].t0;
  refresh(s);
  return s;
}

export function buildPlan(mass) {
  const n = Math.round(DURATION / SNAP_DT) + 1;
  const snaps = new Array(n);
  const series = {
    t: new Float32Array(n), h: new Float32Array(n), V: new Float32Array(n),
    alpha: new Float32Array(n), theta: new Float32Array(n), gamma: new Float32Array(n),
    L: new Float32Array(n), D: new Float32Array(n), T: new Float32Array(n),
    W: new Float32Array(n), sep: new Float32Array(n)
  };
  const manual = { throttle: false, elevator: false, flap: false, bank: false, gear: false, spoiler: false, any: false };
  let s = initial(0, mass);
  let mem = createMem();
  const goal = createGoal();
  goal.mode = 'plan';
  goal.manual = manual;
  goal.autopilot = true;

  let snapIdx = 0;
  let nextSnapT = 0;
  let currentPhase = 0;

  function record(t, phase, sub) {
    const snap = {};
    for (const k in s) snap[k] = s[k];
    const m = {};
    for (const k in mem) m[k] = mem[k];
    snap.mem = m;
    snap.sub = sub;
    snap.phase = phase;
    snaps[snapIdx] = snap;
    const i = snapIdx;
    series.t[i] = t;
    series.h[i] = s.h;
    series.V[i] = s.V;
    series.alpha[i] = s.alpha;
    series.theta[i] = s.theta;
    series.gamma[i] = s.gamma;
    series.L[i] = s.L;
    series.D[i] = s.D;
    series.T[i] = s.T;
    series.W[i] = s.W;
    series.sep[i] = s.sep;
    snapIdx++;
  }

  goal.phase = 0; goal.t0 = 0; goal.t = 0; goal.sub = '';
  pilot(s, mem, goal, 0);
  record(0, 0, goal.sub);
  nextSnapT = SNAP_DT;

  const totalSteps = Math.round(DURATION / H);
  for (let stepIdx = 1; stepIdx <= totalSteps; stepIdx++) {
    const t = stepIdx * H;
    const newPhase = phaseAt(t);
    if (newPhase !== currentPhase) {
      if (PHASES[newPhase].cut) {
        s = initial(newPhase, mass);
        mem = createMem();
        resetElev(mem, s);
        currentPhase = newPhase;
        goal.phase = currentPhase;
        goal.t0 = PHASES[currentPhase].t0;
        goal.t = s.t;
        goal.sub = '';
        pilot(s, mem, goal, 0);
        if (Math.abs(t - nextSnapT) < 1e-9) {
          record(t, currentPhase, goal.sub);
          nextSnapT += SNAP_DT;
        }
        continue;
      } else {
        currentPhase = newPhase;
      }
    }
    goal.phase = currentPhase;
    goal.t0 = PHASES[currentPhase].t0;
    goal.t = s.t;
    goal.sub = '';
    pilot(s, mem, goal, H);
    step(s, H);
    if (Math.abs(t - nextSnapT) < 1e-9) {
      record(t, currentPhase, goal.sub);
      nextSnapT += SNAP_DT;
    }
  }
  return { duration: DURATION, mass, dt: SNAP_DT, n, snaps, series };
}

export function createFlight() {
  let _s = createState();
  let _prev = createState();
  let _mem = createMem();
  const _goal = createGoal();
  let _plan = null;
  let _planMass = MASS_DEFAULT;
  let _mass = MASS_DEFAULT;
  let _massTarget = MASS_DEFAULT;
  let _lastPlanBuild = 0;
  let _lastMassSet = 0;
  let _realTime = 0;
  let _planT = 13;
  let _departureT = 13;
  let _acc = 0;
  let _time = 0;
  let _paused = false;
  let _rate = 1;
  let _blending = false;
  let _blendProgress = 0;
  let _blendStart = null;
  let _autopilot = true;
  let _manual = { throttle: false, elevator: false, flap: false, bank: false, gear: false, spoiler: false, any: false };
  let _holdCaptured = false;
  let _stallTime = -1;
  let _phase = 0;
  let _sub = 'roll';
  let _phaseHoldPhase = 0;
  let _phaseHoldSub = 'roll';
  let _candPhase = 0;
  let _candSub = 'roll';
  let _candTime = 0;
  let _nextCutIdx = 0;
  let _nextHistT = 0;
  let _dt = 0;
  let _rdt = 0;
  let _alphaTarget = null;
  let _alphaUsed = 0;

  const S = {};
  S.show = { airflow: true, pressure: true, forces: true, labels: true, section: true, orbit: false };
  S.alphaTarget = null;

  const hist = {
    t: new Float32Array(CAP), L: new Float32Array(CAP), W: new Float32Array(CAP),
    T: new Float32Array(CAP), D: new Float32Array(CAP), gap: new Float32Array(CAP),
    count: 0, head: 0, at: histAt
  };

  const flight = {
    S, history: hist, plan: null, planVersion: 0, historyVersion: 0,
    tick, set, resume, seek, goPhase, setMass, play, pause, toggle, setRate, reset,
    setAlphaTarget
  };

  function updateNextCut() {
    _nextCutIdx = 0;
    while (_nextCutIdx < CUTS.length && CUTS[_nextCutIdx] <= _planT + 1e-9) _nextCutIdx++;
  }
  function copyStateFromSnap(snap, s) {
    for (const k in s) if (k in snap) s[k] = snap[k];
  }
  function copyMemFromSnap(snap, mem) {
    const m = snap.mem;
    for (const k in mem) if (k in m) mem[k] = m[k];
  }
  function lerpState(s0, s1, frac, out) {
    for (const k in out) {
      const a = s0[k], b = s1[k];
      if (typeof a === 'number' && typeof b === 'number') out[k] = a + (b - a) * frac;
      else out[k] = b;
    }
  }
  function writeExtra() {
    S.sub = _sub;
    S.phase = _phase;
    S.plan = _plan;
    S.manual = _manual;
    S.paused = _paused;
    S.rate = _rate;
    S.blending = _blending;
    S.autopilot = _autopilot;
    S.dt = _dt;
    S.rdt = _rdt;
    S.time = _time;
    S.t = _planT;
    S.alphaTarget = _alphaTarget;
  }
  function updateS() {
    for (const k in _s) S[k] = _s[k];
    writeExtra();
  }
  function startBlend() {
    _blending = true;
    _blendProgress = 0;
    _acc = 0;
    if (!_blendStart) _blendStart = {};
    for (const k in S) _blendStart[k] = S[k];
  }
  function updateBlend(rdt) {
    _blendProgress += rdt / 0.9;
    if (_blendProgress >= 1) { _blendProgress = 1; _blending = false; }
    const f = smoothstep(_blendProgress);
    for (const k in _s) {
      const a = _blendStart[k], b = _s[k];
      if (typeof a === 'number' && typeof b === 'number') S[k] = a + (b - a) * f;
      else S[k] = b;
    }
    writeExtra();
  }
  function loadPlanAt(t, blend) {
    const n = _plan.n;
    let f = t / SNAP_DT;
    let i0 = Math.floor(f);
    let i1 = i0 + 1;
    let frac = f - i0;
    if (i0 < 0) { i0 = 0; i1 = 0; frac = 0; }
    if (i1 >= n) { i1 = n - 1; i0 = n - 1; frac = 0; }
    const s0 = _plan.snaps[i0];
    const s1 = _plan.snaps[i1];
    if (s0.phase === s1.phase && frac > 1e-9) lerpState(s0, s1, frac, _s);
    else copyStateFromSnap(s0, _s);
    copyMemFromSnap(s0, _mem);
    _planT = t;
    _departureT = t;
    _phase = s0.phase;
    _sub = s0.sub;
    updateNextCut();
    if (blend) startBlend();
    updateS();
  }
  function pushHist(t, L, W, T, D) {
    const i = hist.head;
    hist.t[i] = t; hist.L[i] = L; hist.W[i] = W; hist.T[i] = T; hist.D[i] = D;
    hist.gap[i] = L - W;
    hist.head = (i + 1) % CAP;
    if (hist.count < CAP) hist.count++;
  }
  function histAt(k, out) {
    if (k < 0 || k >= hist.count) return false;
    const i = (hist.head - 1 - k + CAP) % CAP;
    out.t = hist.t[i]; out.L = hist.L[i]; out.W = hist.W[i];
    out.T = hist.T[i]; out.D = hist.D[i]; out.gap = hist.gap[i];
    return true;
  }
  function refillHistory() {
    hist.count = 0; hist.head = 0;
    let startT = 0;
    for (let i = CUTS.length - 1; i >= 0; i--) {
      if (CUTS[i] <= _planT + 1e-9) { startT = CUTS[i]; break; }
    }
    const t0 = Math.max(startT, _planT - 40);
    const i0 = Math.round(t0 / SNAP_DT);
    const i1 = Math.round(_planT / SNAP_DT);
    for (let i = i0; i <= i1; i++) {
      const snap = _plan.snaps[i];
      if (snap) {
        const simT = _time - (_planT - snap.t);
        pushHist(simT, snap.L, snap.W, snap.T, snap.D);
      }
    }
    _nextHistT = _time + SNAP_DT;
    flight.historyVersion++;
  }
  function rebuildPlan() {
    _plan = buildPlan(_massTarget);
    _planMass = _massTarget;
    _lastPlanBuild = _realTime;
    flight.planVersion++;
    flight.plan = _plan;
  }
  function checkCut() {
    while (_nextCutIdx < CUTS.length && _planT >= CUTS[_nextCutIdx] - 1e-9) {
      const cutT = CUTS[_nextCutIdx];
      _nextCutIdx++;
      loadPlanAt(cutT, true);
      break;
    }
  }
  function classifyManual() {
    const s = _s;
    if (s.stalled) {
      _stallTime = _time;
      _phaseHoldPhase = 4; _phaseHoldSub = 'stalled';
      _candPhase = 4; _candSub = 'stalled'; _candTime = _time;
      _phase = 4; _sub = 'stalled';
      return;
    }
    let cPhase, cSub;
    if (s.onGround) {
      cPhase = 0;
      cSub = s.theta > 1.5 * DEG ? 'rotate' : 'roll';
    } else {
      const sinceStall = _stallTime >= 0 ? _time - _stallTime : Infinity;
      const vStall = stallSpeed(s, s.flap);
      if (sinceStall < 6 && (s.V < 1.25 * vStall || s.gamma < -8 * DEG)) {
        cPhase = 5;
        cSub = s.sep < 0.85 ? 'unload' : 'power';
      } else if (s.alpha > s.alphaCrit - 2.5 * DEG) {
        cPhase = 4; cSub = 'buffet';
      } else if (s.gamma > 1.2 * DEG) {
        cPhase = 1; cSub = 'climb';
      } else if (s.gamma < -1.2 * DEG) {
        cPhase = 3; cSub = 'descent';
      } else {
        cPhase = 2; cSub = 'cruise';
      }
    }
    if (cPhase !== _candPhase || cSub !== _candSub) {
      _candPhase = cPhase; _candSub = cSub; _candTime = _time;
    }
    if (_time - _candTime > 0.6) {
      _phaseHoldPhase = _candPhase;
      _phaseHoldSub = _candSub;
    }
    _phase = _phaseHoldPhase;
    _sub = _phaseHoldSub;
  }
  function stepOnce(dt) {
    if (_mass !== _massTarget) {
      const dm = _massTarget - _mass;
      const maxDm = 20000 * dt;
      if (Math.abs(dm) <= maxDm) _mass = _massTarget;
      else _mass += (dm > 0 ? maxDm : -maxDm);
    }
    _s.mass = _mass;
    copyState(_s, _prev);

    _goal.mode = _manual.any ? 'hold' : 'plan';
    _goal.manual = _manual;
    _goal.autopilot = _autopilot;

    let alphaActive = false;
    if (_alphaTarget !== null) {
      const maxD = 12 * D * dt;
      if (_alphaUsed < _alphaTarget) _alphaUsed = Math.min(_alphaTarget, _alphaUsed + maxD);
      else _alphaUsed = Math.max(_alphaTarget, _alphaUsed - maxD);
      alphaActive = true;
    }

    if (_goal.mode === 'plan') {
      const phase = phaseAt(_planT);
      if (phase !== _phase) _autopilot = true;
      _goal.phase = phase;
      _goal.t0 = PHASES[phase].t0;
      _goal.t = _planT;
      _goal.sub = '';
      _phase = phase;
      if (_autopilot) pilot(_s, _mem, _goal, dt);
      else if (!_manual.elevator) _s.elevCmd = slew(_s.elevCmd, 0, 0.6 * dt);
      _sub = _goal.sub;
      _planT += dt;
      if (_planT > DURATION) _planT = DURATION;
      checkCut();
    } else {
      _goal.phase = _phase;
      _goal.t0 = 0;
      _goal.t = _planT;
      _goal.sub = '';
      if (_autopilot) {
        pilot(_s, _mem, _goal, dt);
        if (_s.alpha > _s.alphaCrit - 0.5 * D || _s.stalled) _autopilot = false;
      } else if (!_manual.elevator) {
        _s.elevCmd = slew(_s.elevCmd, 0, 0.6 * dt);
      }
      classifyManual();
    }

    if (alphaActive && !_s.onGround) {
      alphaHold(_s, _mem, _alphaUsed, dt);
    }

    step(_s, dt);
  }
  function tick(rdt) {
    if (rdt > 0.1) rdt = 0.1;
    if (rdt < 0) rdt = 0;
    _rdt = rdt;
    _realTime += rdt;
    const simAdvance = _paused ? 0 : rdt * _rate;
    _dt = simAdvance;
    _time += simAdvance;

    if (_massTarget !== _planMass) {
      if (_realTime - _lastMassSet > 0.15 || _realTime - _lastPlanBuild > 0.5) rebuildPlan();
    }

    if (_blending) {
      updateBlend(rdt);
    } else {
      if (!_paused) {
        _acc += simAdvance;
        let steps = 0;
        while (_acc >= H && steps < 20) {
          stepOnce(H);
          _acc -= H;
          steps++;
          if (_blending) break;
        }
        if (!_blending) {
          const f = _acc / H;
          for (const k in _s) {
            const a = _prev[k], b = _s[k];
            if (typeof a === 'number' && typeof b === 'number') S[k] = a + (b - a) * f;
            else S[k] = b;
          }
        }
      } else {
        for (const k in _s) S[k] = _s[k];
      }
      writeExtra();
    }

    if (!_paused && !_blending && _time >= _nextHistT) {
      pushHist(_time, _s.L, _s.W, _s.T, _s.D);
      _nextHistT = Math.floor(_time / SNAP_DT) * SNAP_DT + SNAP_DT;
    }
    S.plan = _plan;
  }
  function set(name, value) {
    if (name === 'throttle') { _manual.throttle = true; _s.thr = value; }
    else if (name === 'elevator') {
      _manual.elevator = true;
      _s.elevCmd = value;
      _alphaTarget = null;
      S.alphaTarget = null;
    }
    else if (name === 'flaps') { _manual.flap = true; _s.flapCmd = value; }
    else if (name === 'bank') { _manual.bank = true; _s.bankCmd = value; }
    else if (name === 'gear') { _manual.gear = true; _s.gearCmd = value; }
    else if (name === 'spoiler') { _manual.spoiler = true; _s.spoilerCmd = value; }
    else return;
    const wasAny = _manual.any;
    _manual.any = true;
    if (!wasAny) resetElev(_mem, _s);
    if (!_holdCaptured) {
      _holdCaptured = true;
      let g = _s.gamma;
      if (g < -4 * D) g = -4 * D;
      if (g > 7 * D) g = 7 * D;
      if (_s.onGround && g > 6 * D) g = 6 * D;
      _mem.gammaHold = g;
      _mem.Vhold = _s.V;
      _mem.hr = _s.h;
      _mem.altHold = Math.abs(_s.gamma) < 1 * D;
      _mem.thrTrim = _s.thr;
      _mem.i = 0;
      _mem.e = _s.elevCmd;
      _mem.thetaCmd = _s.theta;
      _mem.thr = _s.thr;
      _mem.holdCaptured = true;
    }
    _departureT = _planT;
  }
  function setAlphaTarget(deg) {
    if (deg === null || deg === undefined) {
      _alphaTarget = null;
      S.alphaTarget = null;
      return;
    }
    const target = cl(deg * D, -6 * D, 24 * D);
    if (_alphaTarget === null) _alphaUsed = _s.alpha;
    _alphaTarget = target;
    S.alphaTarget = _alphaTarget;
    _manual.elevator = true;
    _manual.any = true;
    resetElev(_mem, _s);
    if (!_holdCaptured) {
      _holdCaptured = true;
      let g = _s.gamma;
      if (g < -4 * D) g = -4 * D;
      if (g > 7 * D) g = 7 * D;
      if (_s.onGround && g > 6 * D) g = 6 * D;
      _mem.gammaHold = g;
      _mem.Vhold = _s.V;
      _mem.hr = _s.h;
      _mem.altHold = Math.abs(_s.gamma) < 1 * D;
      _mem.thrTrim = _s.thr;
      _mem.thetaCmd = _s.theta;
      _mem.thr = _s.thr;
      _mem.holdCaptured = true;
    }
    _departureT = _planT;
  }
  function resume() {
    _manual.throttle = false; _manual.elevator = false; _manual.flap = false;
    _manual.bank = false; _manual.gear = false; _manual.spoiler = false; _manual.any = false;
    _autopilot = true;
    _holdCaptured = false;
    _alphaTarget = null;
    S.alphaTarget = null;
    loadPlanAt(_departureT, true);
    resetElev(_mem, _s);
    refillHistory();
  }
  function seek(t, opts) {
    opts = opts || {};
    const blend = opts.blend || false;
    _manual.throttle = false; _manual.elevator = false; _manual.flap = false;
    _manual.bank = false; _manual.gear = false; _manual.spoiler = false; _manual.any = false;
    _autopilot = true;
    _holdCaptured = false;
    _stallTime = -1;
    _alphaTarget = null;
    S.alphaTarget = null;
    loadPlanAt(t, blend);
    refillHistory();
  }
  function goPhase(i) {
    const t = (i === 0) ? 0 : PHASES[i].t0 + 0.01;
    seek(t, { blend: true });
    _paused = false;
  }
  function setMass(kg) {
    if (kg < MASS_MIN) kg = MASS_MIN;
    if (kg > MASS_MAX) kg = MASS_MAX;
    _massTarget = kg;
    _lastMassSet = _realTime;
  }
  function play() { _paused = false; }
  function pause() { _paused = true; }
  function toggle() { _paused = !_paused; }
  function setRate(rate) { _rate = rate; }
  function reset() {
    _massTarget = MASS_DEFAULT;
    _mass = MASS_DEFAULT;
    _rate = 1;
    _paused = false;
    _plan = buildPlan(MASS_DEFAULT);
    _planMass = MASS_DEFAULT;
    flight.planVersion++;
    flight.plan = _plan;
    _alphaTarget = null;
    S.alphaTarget = null;
    seek(0, { blend: true });
  }

  _plan = buildPlan(MASS_DEFAULT);
  _planMass = MASS_DEFAULT;
  flight.plan = _plan;
  flight.planVersion = 1;
  seek(13, { blend: false });
  _paused = false;
  return flight;
}
