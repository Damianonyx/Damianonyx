// Atmosphere, aerodynamic coefficients and equations of motion.
// SI units, radians. No THREE, no DOM.

export const G = 9.80665;
export const S_WING = 122.6;
export const SPAN = 34.1;
export const CHORD = 4.2;
export const AR = 9.5;
export const OSWALD = 0.80;
export const MASS_MIN = 42000;
export const MASS_MAX = 78000;
export const MASS_DEFAULT = 64000;
export const THRUST_SL = 240000;
export const DEG = Math.PI / 180;

const CLA = 5.19;
const R_GAS = 287.053;
const T_SL = 288.15;
const P_SL = 101325;
const RHO_SL = 1.225;
const GAMMA_AIR = 1.4;
const T_TROP = 216.65;
const H_TROP = 11000;
const P_TROP = 22632;
const H_SCALE = 6341.6;
const LAPSE = 0.0065;
const P_EXP = 5.25588;
const TWO_PI = Math.PI * 2;
const BUFFET_OMEGA = TWO_PI * 6;

const _atm = {};
const _coef = {};
const _critCache = new Map();

export function atmosphere(h, out = {}) {
  if (h < -100) h = -100; else if (h > 16000) h = 16000;
  let temp, pressure;
  if (h <= H_TROP) {
    temp = T_SL - LAPSE * h;
    pressure = P_SL * Math.pow(temp / T_SL, P_EXP);
  } else {
    temp = T_TROP;
    pressure = P_TROP * Math.exp(-(h - H_TROP) / H_SCALE);
  }
  const rho = pressure / (R_GAS * temp);
  out.temp = temp;
  out.pressure = pressure;
  out.rho = rho;
  out.sound = Math.sqrt(GAMMA_AIR * R_GAS * temp);
  out.sigma = rho / RHO_SL;
  return out;
}

export function alphaZero(flap) {
  return -(3 + 9 * flap) * DEG;
}

export function sepSteady(alpha, flap) {
  const a1 = (15 - flap) * DEG;
  const S1 = 2.2 * DEG;
  const S2 = 2.6 * DEG;
  let f;
  if (alpha <= a1) f = 1 - 0.3 * Math.exp((alpha - a1) / S1);
  else f = 0.04 + 0.66 * Math.exp((a1 - alpha) / S2);
  if (alpha < -8 * DEG) {
    const a = -alpha;
    const an = 13 * DEG;
    const fn = a <= an
      ? 1 - 0.3 * Math.exp((a - an) / S1)
      : 0.04 + 0.66 * Math.exp((an - a) / S2);
    if (fn < f) f = fn;
  }
  if (f < 0.04) f = 0.04; else if (f > 1) f = 1;
  return f;
}

export function stallFactor(f) {
  const s = (1 + Math.sqrt(f)) * 0.5;
  return s * s;
}

export function steadyCL(alpha, flap) {
  return CLA * (1 + 0.15 * flap) * (alpha - alphaZero(flap)) * stallFactor(sepSteady(alpha, flap));
}

export function critical(flap) {
  const key = Math.round(flap * 100);
  let c = _critCache.get(key);
  if (c) return c;
  const f = key * 0.01;
  let bestA = 5 * DEG;
  let bestCL = -Infinity;
  for (let i = 0; i <= 340; i++) {
    const a = (5 + 0.05 * i) * DEG;
    const cl = steadyCL(a, f);
    if (cl > bestCL) { bestCL = cl; bestA = a; }
  }
  c = { alpha: bestA, CL: bestCL, flap: f };
  _critCache.set(key, c);
  return c;
}

export function coefficients(alpha, flap, gear, spoiler, f, hAGL, mach, out) {
  const a0 = alphaZero(flap);
  const cllin = CLA * (1 + 0.15 * flap) * (alpha - a0);
  const cl = cllin * stallFactor(f) * (1 - 0.12 * spoiler);
  const cd0 = 0.021 + 0.018 * gear + 0.012 * flap + 0.045 * flap * flap + 0.040 * spoiler;
  const r = (hAGL + 3.0) / SPAN;
  const k = 16 * r;
  const ge = (k * k) / (1 + k * k);
  const cdi = (cl * cl) / (Math.PI * AR * OSWALD) * ge;
  const dsa = Math.sin(alpha - a0);
  const cdsep = 1.5 * (1 - f) * dsa * dsa;
  const mw = mach - 0.80;
  const cdwave = mw > 0 ? 20 * mw * mw * mw * mw : 0;
  out.CL = cl;
  out.CLlin = cllin;
  out.CD = cd0 + cdi + cdsep + cdwave;
  out.CD0 = cd0;
  out.CDi = cdi;
  out.CDsep = cdsep;
  return out;
}

export function thrustOf(n1, sigma, mach) {
  let x = (n1 - 0.2) / 0.8;
  if (x < 0) x = 0; else if (x > 1) x = 1;
  const fraction = 0.045 + 0.955 * Math.pow(x, 1.7);
  return THRUST_SL * fraction * Math.pow(sigma, 0.75) * (1 - 0.55 * mach + 0.20 * mach * mach);
}

export function n1For(thrust, sigma, mach) {
  const denom = THRUST_SL * Math.pow(sigma, 0.75) * (1 - 0.55 * mach + 0.20 * mach * mach);
  let x = denom > 0 ? (thrust / denom - 0.045) / 0.955 : 0;
  if (x <= 0) return 0.2;
  if (x >= 1) return 1;
  return 0.2 + 0.8 * Math.pow(x, 1 / 1.7);
}

const STATE_KEYS = [
  't', 'x', 'h', 'V', 'gamma', 'theta', 'q', 'phi', 'p', 'r', 'psi', 'mass', 'n1', 'thr',
  'elevCmd', 'flapCmd', 'gearCmd', 'spoilerCmd', 'bankCmd', 'flap', 'gear', 'spoiler',
  'elev', 'ail', 'rud', 'sep', 'trim', 'roughness', 'alpha', 'L', 'D', 'T', 'W', 'CL', 'CD',
  'CDsep', 'rho', 'pressure', 'temp', 'sound', 'qbar', 'mach', 'ias', 'nz', 'vs', 'onGround',
  'stalled', 'alphaCrit'
];

export function createState(init = {}) {
  const s = {
    t: 0, x: 0, h: 0, V: 75, gamma: 0, theta: 0, q: 0, phi: 0, p: 0, r: 0, psi: 0,
    mass: MASS_DEFAULT, n1: 0.2, thr: 0, elevCmd: 0, flapCmd: 0, gearCmd: 0,
    spoilerCmd: 0, bankCmd: 0, flap: 0, gear: 0, spoiler: 0, elev: 0, ail: 0, rud: 0,
    sep: 1, trim: 0, roughness: 0,
    alpha: 0, L: 0, D: 0, T: 0, W: MASS_DEFAULT * G, CL: 0, CD: 0, CDsep: 0,
    rho: RHO_SL, pressure: P_SL, temp: T_SL, sound: 340.294, qbar: 0, mach: 0,
    ias: 0, nz: 0, vs: 0, onGround: true, stalled: false, alphaCrit: 0
  };
  Object.assign(s, init);
  refresh(s);
  return s;
}

export function copyState(from, to) {
  for (let i = 0; i < STATE_KEYS.length; i++) {
    const k = STATE_KEYS[i];
    to[k] = from[k];
  }
  return to;
}

export function refresh(s) {
  const atm = atmosphere(s.h, _atm);
  const V = s.V;
  const qbar = 0.5 * atm.rho * V * V;
  const mach = V / atm.sound;
  const alpha = s.theta - s.gamma;
  coefficients(alpha, s.flap, s.gear, s.spoiler, s.sep, s.h, mach, _coef);
  const L = qbar * S_WING * _coef.CL;
  const D = qbar * S_WING * _coef.CD;
  const T = thrustOf(s.n1, atm.sigma, mach);
  const W = s.mass * G;
  s.alpha = alpha;
  s.L = L;
  s.D = D;
  s.T = T;
  s.W = W;
  s.CL = _coef.CL;
  s.CD = _coef.CD;
  s.CDsep = _coef.CDsep;
  s.rho = atm.rho;
  s.pressure = atm.pressure;
  s.temp = atm.temp;
  s.sound = atm.sound;
  s.qbar = qbar;
  s.mach = mach;
  s.ias = V * Math.sqrt(atm.sigma);
  s.nz = W > 0 ? L / W : 0;
  s.vs = V * Math.sin(s.gamma);
  s.onGround = s.h <= 0.01 && L < W;
  s.alphaCrit = critical(s.flap).alpha;
  s.stalled = s.sep < 0.55 && !s.onGround;
  return s;
}

function _approach(v, target, maxDelta) {
  if (v < target) { v += maxDelta; if (v > target) v = target; }
  else if (v > target) { v -= maxDelta; if (v < target) v = target; }
  return v;
}

function _clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

export function step(s, dt) {
  if (!(dt > 0)) { refresh(s); return s; }
  const t = s.t + dt;
  const m = s.mass;

  // actuators
  const thrTarget = 0.2 + 0.8 * s.thr;
  const tau = 1.1 + 1.5 * (1 - s.thr);
  s.n1 += (thrTarget - s.n1) * (dt / tau);
  s.flap = _approach(s.flap, s.flapCmd, 0.10 * dt);
  s.gear = _approach(s.gear, s.gearCmd, 0.16 * dt);
  s.spoiler = _approach(s.spoiler, s.spoilerCmd, 0.8 * dt);
  const elevTarget = s.elevCmd >= 0 ? 0.44 * s.elevCmd : 0.26 * s.elevCmd;
  s.elev = _approach(s.elev, elevTarget, 0.9 * dt);

  // angle of attack and separation lag
  const alpha = s.theta - s.gamma;
  const fTarget = sepSteady(alpha, s.flap);
  const fTau = fTarget < s.sep ? 0.35 : 0.7;
  s.sep += (fTarget - s.sep) * (dt / fTau);
  const f = s.sep;

  // forces
  const atm = atmosphere(s.h, _atm);
  const rho = atm.rho, sigma = atm.sigma, sound = atm.sound;
  const V = s.V;
  const qbar = 0.5 * rho * V * V;
  const mach = V / sound;
  const gust = s.roughness * (0.0025 * Math.sin(1.3 * t) + 0.0018 * Math.sin(2.3 * t + 0.7))
    + (f < 0.55 ? (1 - f) * 0.004 * Math.sin(BUFFET_OMEGA * t) : 0);
  coefficients(alpha + gust, s.flap, s.gear, s.spoiler, f, s.h, mach, _coef);
  const CL = _coef.CL, CD = _coef.CD;
  const L = qbar * S_WING * CL;
  const D = qbar * S_WING * CD;
  const T = thrustOf(s.n1, sigma, mach);
  const W = m * G;
  const cosA = Math.cos(alpha), sinA = Math.sin(alpha);
  const sinG = Math.sin(s.gamma), cosG = Math.cos(s.gamma);
  const cosP = Math.cos(s.phi);
  const Vsafe = V > 20 ? V : 20;
  const liftEff = (L + T * sinA) * cosP;

  // motion
  const ground = s.h <= 0 && liftEff < W;
  if (ground) {
    s.gamma = 0;
    s.h = 0;
    const fric = 0.02 * (W - L);
    s.V = Math.max(0, V + ((T * cosA - D - fric) / m) * dt);
  } else {
    s.V = Math.max(0, V + ((T * cosA - D) / m - G * sinG) * dt);
    s.gamma += ((liftEff - W * cosG) / (m * Vsafe)) * dt;
  }
  s.h += s.V * Math.sin(s.gamma) * dt;
  s.x += s.V * Math.cos(s.gamma) * dt;
  if (s.h <= 0) { s.h = 0; s.gamma = 0; }

  // pitch
  const Iyy = 3.4e6 * (m / 64000);
  const Cm = -1.1 * (alpha - s.trim) + 1.1 * s.elev - 30 * s.q * CHORD / (2 * Vsafe) - 0.16 * (1 - f);
  // Weight behind the main wheels (0.45 m arm) pushes the nose down on the ground.
  s.q += ((qbar * S_WING * CHORD * Cm - (ground ? 0.45 * Math.max(0, W - liftEff) : 0)) / Iyy) * dt;
  s.theta += s.q * cosP * dt;
  if (ground) {
    if (s.theta < 0) { s.theta = 0; if (s.q < 0) s.q = 0; }
    else if (s.theta > 11.5 * DEG) { s.theta = 11.5 * DEG; if (s.q > 0) s.q = 0; }
  }

  // roll
  const ailTarget = _clamp(1.6 * (s.bankCmd - s.phi) - 1.3 * s.p, -0.40, 0.40);
  s.ail = _approach(s.ail, ailTarget, 1.5 * dt);
  const Vroll = _clamp(V / 110, 0.3, 1.2);
  const pg = s.roughness * (0.035 * Math.sin(0.9 * t + 0.4) + 0.028 * Math.sin(1.7 * t + 2.1) + 0.018 * Math.sin(3.1 * t))
    + (1 - f) * (0.10 * Math.sin(1.3 * t) + 0.05 * Math.sin(2.9 * t + 1));
  let pss = 1.15 * s.ail * Vroll * (0.35 + 0.65 * f) + pg;
  if (ground) pss = 0;
  s.p += (pss - s.p) * dt / 0.45;
  s.phi += s.p * dt;
  if (ground) {
    const k = 1 - Math.exp(-dt / 0.15);
    s.phi -= s.phi * k;
    s.p -= s.p * k;
  }

  // yaw
  const rTarget = ground ? 0 : G / Vsafe * Math.tan(s.phi);
  s.r += (rTarget - s.r) * dt / 0.5;
  s.psi += s.r * dt;
  const rudTarget = _clamp(
    2.5 * (rTarget - s.r) + 0.6 * s.ail * 0.35 + s.roughness * 0.05 * Math.sin(0.7 * t + 1.1) + (1 - f) * 0.12 * Math.sin(1.1 * t),
    -0.45, 0.45
  );
  s.rud = _approach(s.rud, rudTarget, 1 * dt);

  s.t = t;
  refresh(s);
  return s;
}

function _trimResidual(alpha, s, W, gamma, qbar, mach) {
  const f = sepSteady(alpha, s.flap);
  coefficients(alpha, s.flap, s.gear, s.spoiler, f, s.h, mach, _coef);
  const L = qbar * S_WING * _coef.CL;
  const D = qbar * S_WING * _coef.CD;
  const ca = Math.cos(alpha);
  return L + D * Math.tan(alpha) - W * Math.cos(gamma + alpha) / ca;
}

export function trimLevel(s, gamma) {
  const atm = atmosphere(s.h, _atm);
  const rho = atm.rho, sigma = atm.sigma, sound = atm.sound;
  const V = s.V;
  const mach = V / sound;
  const qbar = 0.5 * rho * V * V;
  const W = s.mass * G;
  let lo = -15 * DEG, hi = 35 * DEG;
  const flo = _trimResidual(lo, s, W, gamma, qbar, mach);
  const fhi = _trimResidual(hi, s, W, gamma, qbar, mach);
  let alpha;
  if (flo >= 0) alpha = lo;
  else if (fhi <= 0) alpha = hi;
  else {
    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      if (_trimResidual(mid, s, W, gamma, qbar, mach) > 0) hi = mid; else lo = mid;
    }
    alpha = 0.5 * (lo + hi);
  }
  const f = sepSteady(alpha, s.flap);
  coefficients(alpha, s.flap, s.gear, s.spoiler, f, s.h, mach, _coef);
  const D = qbar * S_WING * _coef.CD;
  const ca = Math.cos(alpha);
  const Tneed = (D + W * Math.sin(gamma)) / ca;
  const Tidle = thrustOf(0.2, sigma, mach);
  let n1, thr;
  if (Tneed <= Tidle) { n1 = 0.2; thr = 0; }
  else { n1 = n1For(Tneed, sigma, mach); thr = _clamp((n1 - 0.2) / 0.8, 0, 1); }
  s.alpha = alpha;
  s.gamma = gamma;
  s.theta = gamma + alpha;
  s.sep = f;
  s.n1 = n1;
  s.thr = thr;
  s.trim = alpha + 0.16 * (1 - f) / 1.1;
  s.elev = 0;
  s.elevCmd = 0;
  s.q = 0;
  s.p = 0;
  s.r = 0;
  s.phi = 0;
  refresh(s);
  return s;
}

export function stallSpeed(s, flap) {
  const atm = atmosphere(s.h, _atm);
  const cl = critical(flap).CL;
  if (cl <= 0) return 0;
  return Math.sqrt(2 * s.mass * G / (atm.rho * S_WING * cl));
}
