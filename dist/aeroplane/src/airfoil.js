export const NX = 48;
export const XS = new Float32Array(NX);
for (let i = 0; i < NX; i++) {
  XS[i] = 0.5 * (1 - Math.cos(Math.PI * i / (NX - 1)));
}
export const NL = 12;
export const NP = 128;

const A = 1;
const N = 1.93;
const R = 1.085;
const NA = N * A;
const R2 = R * R;
const TAU = Math.PI * 2;
const INV_TAU = 1 / TAU;
const LEVELS = new Float64Array([
  0.65, 0.46, 0.31, 0.19, 0.10, 0.035,
  -0.035, -0.10, -0.19, -0.31, -0.46, -0.65
]);

const U = 0;
const V = 1;
const DP = 2;
const DQ = 3;
const SPEED = 4;
const ZR = 5;
const ZI = 6;

const MAP_SCRATCH = new Float64Array(4);
const INV_SCRATCH = new Float64Array(2);
const VEL0 = new Float64Array(7);
const VEL1 = new Float64Array(7);
const SURFACE_SCRATCH = new Float64Array(7);
const SAMPLE_SCRATCH = new Float64Array(7);
const geometryCache = new Map();

function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function mapInto(p, q, out) {
  const ap = p + A;
  const am = p - A;
  const den = ap * ap + q * q;
  if (den < 1e-30) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    return;
  }

  const ar = (am * ap + q * q) / den;
  const ai = (2 * A * q) / den;
  const lnMag = 0.5 * Math.log(ar * ar + ai * ai);
  const lnArg = Math.atan2(ai, ar);
  const rm = Math.exp(N * lnMag);
  const ra = N * lnArg;
  const rr = rm * Math.cos(ra);
  const ri = rm * Math.sin(ra);

  const dr = 1 - rr;
  const di = -ri;
  const dd = dr * dr + ri * ri;
  out[0] = NA * (1 - rm * rm) / dd;
  out[1] = NA * 2 * ri / dd;

  if (rm === 0) {
    out[2] = 0;
    out[3] = 0;
    return;
  }

  const zr = p * p - q * q - A * A;
  const zi = 2 * A * p * q;
  const cr = dr * dr - ri * ri;
  const ci = -2 * dr * ri;
  const pr = zr * cr - zi * ci;
  const pi = zr * ci + zi * cr;
  const pd = pr * pr + pi * pi;

  if (pd < 1e-30) {
    out[2] = 0;
    out[3] = 0;
    return;
  }

  const nr = 4 * N * N * A * A * rr;
  const ni = 4 * N * N * A * A * ri;
  out[2] = (nr * pr + ni * pi) / pd;
  out[3] = (ni * pr - nr * pi) / pd;
}

function inverseInto(zr, zi, out) {
  const bp = zr + NA;
  const bm = zr - NA;
  const den = bp * bp + zi * zi;
  if (den < 1e-30) {
    out[0] = 0;
    out[1] = 0;
    return;
  }

  const br = (bm * bp + zi * zi) / den;
  const bi = (2 * NA * zi) / den;
  const lnMag = 0.5 * Math.log(br * br + bi * bi);
  const lnArg = Math.atan2(bi, br);
  const rm = Math.exp(lnMag / N);
  const ra = lnArg / N;
  const rr = rm * Math.cos(ra);
  const ri = rm * Math.sin(ra);
  const dr = 1 - rr;
  const dd = dr * dr + ri * ri;

  out[0] = A * (1 - rm * rm) / dd;
  out[1] = A * 2 * ri / dd;
}

function flowAt(p, q, geo, ca, sa, circ, out) {
  mapInto(p, q, MAP_SCRATCH);
  out[ZR] = MAP_SCRATCH[0];
  out[ZI] = MAP_SCRATCH[1];

  const teDistance = (p - A) * (p - A) + q * q;
  if (teDistance < 1e-8) {
    out[U] = 0;
    out[V] = 0;
    out[DP] = 0;
    out[DQ] = 0;
    out[SPEED] = 0;
    return;
  }

  const dzr = MAP_SCRATCH[2];
  const dzi = MAP_SCRATCH[3];
  const wr = p - geo.mx;
  const wi = q - geo.my;
  const w2 = wr * wr + wi * wi;
  const safeW2 = Math.max(w2, 1e-12);
  const invW = 1 / safeW2;
  const invW4 = 1 / Math.max(w2 * w2, 1e-24);

  const w2r = wr * wr - wi * wi;
  const w2i = 2 * wr * wi;
  const t2r = -R2 * (ca * w2r + sa * w2i) * invW4;
  const t2i = -R2 * (sa * w2r - ca * w2i) * invW4;
  const circFactor = circ * INV_TAU;
  const t3r = circFactor * wi * invW;
  const t3i = circFactor * wr * invW;

  const fr = ca + t2r + t3r;
  const fi = -sa + t2i + t3i;
  const den = Math.max(dzr * dzr + dzi * dzi, 1e-3);

  out[U] = (fr * dzr + fi * dzi) / den;
  out[V] = (fr * dzi - fi * dzr) / den;
  out[DP] = fr / den;
  out[DQ] = -fi / den;
  out[SPEED] = Math.sqrt(out[U] * out[U] + out[V] * out[V]);
}

function streamFunction(p, q, geo, ca, sa, circ) {
  const wr = p - geo.mx;
  const wi = q - geo.my;
  const w2 = wr * wr + wi * wi;
  const safeW2 = Math.max(w2, 1e-12);
  const first = wi * ca - wr * sa;
  const second = R2 * (sa * wr - ca * wi) / safeW2;
  const third = circ * INV_TAU * Math.log(Math.sqrt(safeW2) / R);
  return first + second + third;
}

function tableValue(table, x, component) {
  const last = table.length - 3;
  if (x <= table[0]) return table[component];
  if (x >= table[last]) return table[last + component];

  let lo = 0;
  let hi = last / 3;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (table[mid * 3] <= x) lo = mid;
    else hi = mid;
  }

  const i0 = lo * 3;
  const i1 = hi * 3;
  const dx = table[i1] - table[i0];
  const t = dx > 1e-14 ? (x - table[i0]) / dx : 0;
  return table[i0 + component] +
    (table[i1 + component] - table[i0 + component]) * t;
}

function surfU(geo, x) {
  return tableValue(geo.upper, x, 1);
}

function surfL(geo, x) {
  return tableValue(geo.lower, x, 1);
}

function thetaU(geo, x) {
  return tableValue(geo.upper, x, 2);
}

function thetaL(geo, x) {
  return tableValue(geo.lower, x, 2);
}

function circleReal(theta, mx, my) {
  mapInto(mx + R * Math.cos(theta), my + R * Math.sin(theta), MAP_SCRATCH);
  return MAP_SCRATCH[0];
}

function makeSide(theta0, theta1, mx, my, xLE, c) {
  const count = 400;
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const ts = new Float64Array(count);
  const order = new Array(count);

  for (let i = 0; i < count; i++) {
    const theta = theta0 + (theta1 - theta0) * i / (count - 1);
    mapInto(mx + R * Math.cos(theta), my + R * Math.sin(theta), MAP_SCRATCH);
    xs[i] = (MAP_SCRATCH[0] - xLE) / c;
    ys[i] = MAP_SCRATCH[1] / c;
    ts[i] = theta;
    order[i] = i;
  }

  order.sort((i, j) => xs[i] - xs[j]);
  const table = new Float64Array(count * 3);
  for (let k = 0; k < count; k++) {
    const i = order[k];
    const j = k * 3;
    table[j] = xs[i];
    table[j + 1] = ys[i];
    table[j + 2] = ts[i];
  }
  return table;
}

function buildGeometry(flap) {
  const beta = (3 + 9 * flap) * Math.PI / 180;
  const mx = A - R * Math.cos(beta);
  const my = R * Math.sin(beta);
  const start = -beta;
  const end = TAU - beta;

  let bestTheta = start;
  let bestValue = Infinity;
  for (let i = 0; i < 720; i++) {
    const theta = start + (end - start) * i / 719;
    const value = circleReal(theta, mx, my);
    if (value < bestValue) {
      bestValue = value;
      bestTheta = theta;
    }
  }

  const coarseStep = (end - start) / 719;
  let lo = Math.max(start, bestTheta - coarseStep);
  let hi = Math.min(end, bestTheta + coarseStep);
  const golden = (Math.sqrt(5) - 1) / 2;
  let gc = hi - golden * (hi - lo);
  let gd = lo + golden * (hi - lo);
  let fc = circleReal(gc, mx, my);
  let fd = circleReal(gd, mx, my);

  for (let i = 0; i < 42; i++) {
    if (fc < fd) {
      hi = gd;
      gd = gc;
      fd = fc;
      gc = hi - golden * (hi - lo);
      fc = circleReal(gc, mx, my);
    } else {
      lo = gc;
      gc = gd;
      fc = fd;
      gd = lo + golden * (hi - lo);
      fd = circleReal(gd, mx, my);
    }
  }

  const thetaLE = (lo + hi) * 0.5;
  mapInto(mx + R * Math.cos(thetaLE), my + R * Math.sin(thetaLE), MAP_SCRATCH);
  const xLE = MAP_SCRATCH[0];
  const c = NA - xLE;
  const upper = makeSide(start, thetaLE, mx, my, xLE, c);
  const lower = makeSide(thetaLE, end, mx, my, xLE, c);

  const geo = {
    mx,
    my,
    beta,
    xLE,
    c,
    thetaLE,
    upper,
    lower,
    gridX: new Float64Array(257),
    yu: new Float64Array(257),
    yl: new Float64Array(257)
  };

  for (let i = 0; i < 257; i++) {
    const x = 0.5 * (1 - Math.cos(Math.PI * i / 256));
    geo.gridX[i] = x;
    geo.yu[i] = surfU(geo, x);
    geo.yl[i] = surfL(geo, x);
  }
  return geo;
}

function getGeometry(flap) {
  const key = Math.round(flap * 200);
  let geo = geometryCache.get(key);
  if (!geo) {
    geo = buildGeometry(flap);
    if (geometryCache.size >= 201) {
      const oldest = geometryCache.keys().next();
      if (!oldest.done) geometryCache.delete(oldest.value);
    }
    geometryCache.set(key, geo);
  }
  return geo;
}

const cleanGeometry = getGeometry(0);
let thickness = 0;
for (let i = 0; i < 257; i++) {
  const value = cleanGeometry.yu[i] - cleanGeometry.yl[i];
  if (value > thickness) thickness = value;
}
export const THICKNESS = thickness;

function surfaceCp(geo, ca, sa, circ, x, upper) {
  if (x > 0.97) x = 0.97;
  const theta = upper ? thetaU(geo, x) : thetaL(geo, x);
  const p = geo.mx + R * Math.cos(theta);
  const q = geo.my + R * Math.sin(theta);
  flowAt(p, q, geo, ca, sa, circ, SURFACE_SCRATCH);
  const speed = Math.min(3, SURFACE_SCRATCH[SPEED]);
  return 1 - speed * speed;
}

export function createFlow() {
  const flow = {
    alpha: 0,
    flap: 0,
    f: 1,
    xs: 0.995,
    separated: 0,
    clSection: 0,
    version: 0,
    dt: 3.4 / (NP - 1),
    yu: new Float32Array(NX),
    yl: new Float32Array(NX),
    cpU: new Float32Array(NX),
    cpL: new Float32Array(NX),
    outline: new Float32Array(2 * 161),
    lines: new Float32Array(NL * NP * 4),
    plateau: 0,
    suction: 1,
    solve: null,
    sample: null,
    shear: null,
    wakeLow: null,
    boundary: null,
    surfU: null,
    surfL: null,
    thetaU: null,
    thetaL: null
  };

  let geo = getGeometry(0);
  let ready = false;
  let circulation = 0;
  let cosA = 1;
  let sinA = 0;
  let sepY0 = 0;
  let sepM0 = 0;
  let sepM1 = 0;
  let m1 = 0;
  let mS = 0;
  let gap1 = 0;
  let gap22 = 0;
  let prevAlpha = NaN;
  let prevFlap = NaN;
  let prevF = NaN;
  const rawU = new Float32Array(NX);

  function wakeLow(x) {
    if (x <= 1) return surfU(geo, x);
    const d = x - 1;
    return sepM1 * d + (m1 - sepM1) * 0.22 * (1 - Math.exp(-d / 0.22));
  }

  function shear(x) {
    if (x < flow.xs) return surfU(geo, x);
    if (x > 1) {
      const d = x - 1;
      return shear(1) + sepM1 * d + (mS - sepM1) * 0.5 * (1 - Math.exp(-d / 0.5));
    }

    const d = x - flow.xs;
    const e = 0.12 * (1 - Math.exp(-d / 0.12));
    const yFull = sepY0 + sepM1 * d + (sepM0 - sepM1) * e;
    const upper = surfU(geo, x);
    return upper + flow.separated * Math.max(0, yFull - upper);
  }

  function gapAt(x) {
    if (x < flow.xs) return 0;
    if (x > 2.2) return gap22;
    const g = shear(x) - wakeLow(x);
    return x > 1 ? gap1 + flow.separated * (g - gap1) : g;
  }

  function baseAt(x) {
    return x <= 1 ? surfU(geo, x) : wakeLow(x);
  }

  function boundary(x) {
    const a = flow.alpha / 0.25;
    return 0.006 + 0.030 * Math.pow(Math.max(0, x), 0.8) *
      (1 + 1.2 * a * a);
  }

  function storeStreamPoint(line, j, vel) {
    const x = (vel[ZR] - geo.xLE) / geo.c;
    let y = vel[ZI] / geo.c;

    if (line < 6) {
      if (x > flow.xs) {
        const base = baseAt(x);
        const gap = gapAt(x);
        y += gap * Math.exp(-Math.max(0, y - base) / 1.1);
      }
    } else if (x > 1 && flow.separated > 0) {
      const cap = wakeLow(x) - 0.004 * (line - 5);
      if (y > cap) y = cap;
    }

    const k = (line * NP + j) * 4;
    flow.lines[k] = x;
    flow.lines[k + 1] = y;
    flow.lines[k + 2] = vel[SPEED];

    let w = 0;
    if ((line === 4 || line === 5) && x > flow.xs) {
      w = flow.separated * smoothstep(flow.xs, flow.xs + 0.05, x);
    }
    flow.lines[k + 3] = w;
  }

  function integrate() {
    const c = geo.c;
    const h = c * flow.dt / 3;
    const halfH = h * 0.5;
    const frontX = 0.5 - 1.75 * cosA;
    const frontY = -1.75 * sinA;
    const dirX = -sinA;
    const dirY = cosA;

    for (let line = 0; line < NL; line++) {
      const level = LEVELS[line];
      let lo = -1.5;
      let hi = 1.5;

      for (let k = 0; k < 28; k++) {
        const s = (lo + hi) * 0.5;
        const zx = frontX + s * dirX;
        const zy = frontY + s * dirY;
        inverseInto(geo.xLE + c * zx, c * zy, INV_SCRATCH);
        const psi = streamFunction(
          INV_SCRATCH[0], INV_SCRATCH[1], geo, cosA, sinA, circulation
        );
        if (psi < level * c) lo = s;
        else hi = s;
      }

      const s = (lo + hi) * 0.5;
      const zx = frontX + s * dirX;
      const zy = frontY + s * dirY;
      inverseInto(geo.xLE + c * zx, c * zy, INV_SCRATCH);
      let p = INV_SCRATCH[0];
      let q = INV_SCRATCH[1];

      flowAt(p, q, geo, cosA, sinA, circulation, VEL0);
      storeStreamPoint(line, 0, VEL0);

      for (let j = 1; j < NP; j++) {
        for (let sub = 0; sub < 3; sub++) {
          if (sub !== 0) {
            flowAt(p, q, geo, cosA, sinA, circulation, VEL0);
          }
          const mp = p + halfH * VEL0[DP];
          const mq = q + halfH * VEL0[DQ];
          flowAt(mp, mq, geo, cosA, sinA, circulation, VEL1);
          p += h * VEL1[DP];
          q += h * VEL1[DQ];
        }
        flowAt(p, q, geo, cosA, sinA, circulation, VEL0);
        storeStreamPoint(line, j, VEL0);
      }
    }
  }

  function solve(alpha, flap, f) {
    const resting = alpha === prevAlpha && flap === prevFlap && f === prevF;
    prevAlpha = alpha;
    prevFlap = flap;
    prevF = f;
    if (ready) {
      const close = Math.abs(alpha - flow.alpha) <= 6e-4 &&
        Math.abs(flap - flow.flap) <= 1.5e-3 &&
        Math.abs(f - flow.f) <= 1.5e-3;
      const stale = resting &&
        (alpha !== flow.alpha || flap !== flow.flap || f !== flow.f);
      if (close && !stale) return false;
    }

    geo = getGeometry(flap);
    flow.alpha = alpha;
    flow.flap = flap;
    flow.f = f;
    flow.xs = clamp(f, 0.03, 0.995);
    flow.separated = 1 - smoothstep(0.80, 0.97, f);

    cosA = Math.cos(alpha);
    sinA = Math.sin(alpha);
    sepM1 = Math.tan(0.80 * alpha);
    sepY0 = surfU(geo, flow.xs);

    const h = 1e-4;
    const xa = Math.max(0, flow.xs - h);
    const xb = Math.min(1, flow.xs + h);
    sepM0 = (surfU(geo, xb) - surfU(geo, xa)) / (xb - xa);

    m1 = clamp((surfU(geo, 0.995) - surfU(geo, 0.985)) / 0.01, -0.6, 0);
    mS = (shear(0.995) - shear(0.985)) / 0.01;

    const fullGamma = 4 * Math.PI * R * Math.sin(alpha + geo.beta);
    const rootF = Math.sqrt(Math.max(0, f));
    const gammaFactor = (1 + rootF) * 0.5;
    circulation = fullGamma * gammaFactor * gammaFactor;
    flow.clSection = 2 * circulation / geo.c;

    gap1 = shear(1);
    gap22 = gapAt(2.2);

    for (let i = 0; i < 161; i++) {
      const theta = -geo.beta + TAU * i / 160;
      mapInto(
        geo.mx + R * Math.cos(theta),
        geo.my + R * Math.sin(theta),
        MAP_SCRATCH
      );
      flow.outline[2 * i] = (MAP_SCRATCH[0] - geo.xLE) / geo.c;
      flow.outline[2 * i + 1] = MAP_SCRATCH[1] / geo.c;
    }

    const cpU97 = surfaceCp(geo, cosA, sinA, circulation, 0.97, true);
    const cpL97 = surfaceCp(geo, cosA, sinA, circulation, 0.97, false);
    const cpXs = surfaceCp(geo, cosA, sinA, circulation, flow.xs, true);

    const sep = flow.separated;
    const xs = flow.xs;
    for (let i = 0; i < NX; i++) {
      const x = XS[i];
      flow.yu[i] = surfU(geo, x);
      flow.yl[i] = surfL(geo, x);
      rawU[i] = x > 0.97
        ? cpU97
        : surfaceCp(geo, cosA, sinA, circulation, x, true);
      const lowerCp = x > 0.97
        ? cpL97
        : surfaceCp(geo, cosA, sinA, circulation, x, false);
      flow.cpL[i] = clamp(lowerCp, -6, 1);
    }

    let k = 1;
    if (f < 0.97) {
      let lo = 0;
      let hi = 1;
      for (let step = 0; step < 12; step++) {
        const mid = (lo + hi) * 0.5;
        const plat = 0.55 * mid * cpXs - 0.12;
        let area = 0;
        for (let i = 0; i < NX - 1; i++) {
          const x0 = XS[i];
          const x1 = XS[i + 1];
          let u0 = rawU[i] < 0 ? rawU[i] * mid : rawU[i];
          let u1 = rawU[i + 1] < 0 ? rawU[i + 1] * mid : rawU[i + 1];
          if (sep !== 0) {
            u0 += (plat - u0) * sep * smoothstep(xs, xs + 0.08, x0);
            u1 += (plat - u1) * sep * smoothstep(xs, xs + 0.08, x1);
          }
          u0 = clamp(u0, -6, 1);
          u1 = clamp(u1, -6, 1);
          area += (flow.cpL[i] - u0 + flow.cpL[i + 1] - u1) *
            0.5 * (x1 - x0);
        }
        area *= cosA;
        if (area > flow.clSection) hi = mid;
        else lo = mid;
      }
      k = (lo + hi) * 0.5;
    }

    const w = 1 - smoothstep(0.93, 0.97, f);
    const kEff = 1 - (1 - k) * w;
    flow.suction = kEff;
    flow.plateau = 0.55 * kEff * cpXs - 0.12;

    for (let i = 0; i < NX; i++) {
      const x = XS[i];
      let upperCp = rawU[i] < 0 ? rawU[i] * kEff : rawU[i];
      if (sep !== 0) {
        const t = sep * smoothstep(xs, xs + 0.08, x);
        upperCp += (flow.plateau - upperCp) * t;
      }
      flow.cpU[i] = clamp(upperCp, -6, 1);
    }

    integrate();
    ready = true;
    flow.version += 1;
    return true;
  }

  function sample(x, y, out) {
    out.inside = false;
    out.dead = 0;
    out.u = 0;
    out.v = 0;
    out.speed = 0;
    out.cp = 1;

    if (x >= 0 && x <= 1) {
      const upper = surfU(geo, x);
      const lower = surfL(geo, x);
      if (y > lower && y < upper) {
        out.inside = true;
        return out;
      }
    }

    if (flow.separated > 0 && x > flow.xs && x < 2.2) {
      const base = baseAt(x);
      const upper = shear(x);
      if (y > base && y < upper) {
        out.dead = flow.separated;
        out.speed = 0.15;
        out.u = -0.15 * cosA;
        out.v = -0.15 * sinA;
        const fade = x <= 1 ? 1 : Math.max(0, 1 - (x - 1) / 1.2);
        out.cp = flow.plateau * fade;
        return out;
      }
    }

    let y0 = y;
    if (x > flow.xs) {
      const base = baseAt(x);
      if (y >= base) {
        const gap = gapAt(x);
        for (let i = 0; i < 3; i++) {
          y0 = y - gap * Math.exp(-(y0 - base) / 1.1);
        }
      }
    }

    inverseInto(geo.xLE + geo.c * x, geo.c * y0, INV_SCRATCH);
    flowAt(
      INV_SCRATCH[0], INV_SCRATCH[1], geo, cosA, sinA, circulation,
      SAMPLE_SCRATCH
    );
    out.u = SAMPLE_SCRATCH[U];
    out.v = SAMPLE_SCRATCH[V];
    out.speed = SAMPLE_SCRATCH[SPEED];
    out.cp = 1 - out.speed * out.speed;
    if (out.cp < 0 && flow.suction < 1) {
      let dist;
      if (x >= 0 && x <= 1) dist = y - surfU(geo, x);
      else if (x > 1) dist = y - shear(x);
      else dist = y - surfU(geo, 0);
      if (dist >= 0) {
        out.cp *= 1 - (1 - flow.suction) * Math.exp(-dist / 0.5);
      }
    }
    return out;
  }

  flow.solve = solve;
  flow.sample = sample;
  flow.shear = shear;
  flow.wakeLow = wakeLow;
  flow.boundary = boundary;
  flow.surfU = function (x) { return surfU(geo, x); };
  flow.surfL = function (x) { return surfL(geo, x); };
  flow.thetaU = function (x) { return thetaU(geo, x); };
  flow.thetaL = function (x) { return thetaL(geo, x); };
  return flow;
}
