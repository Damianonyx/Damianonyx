// Small maths helpers shared by every module. Everything is deterministic: the
// film is a pure function of t, so randomness only ever comes from rng(seed).
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;

/** Smoothstep of x between edges a and b; edges may run either way. */
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Rises between a and b, holds, falls between c and d. */
export const pulse = (a, b, c, d, x) => smooth(a, b, x) * (1 - smooth(c, d, x));

/** Deterministic random generator, so every load builds the same world. */
export function rng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (a, b) => a + (b - a) * next();
  next.pick = (list) => list[Math.floor(next() * list.length)];
  next.gauss = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(TAU * next());
  return next;
}

/** Running integral of a function of film time, so speeds can change without jumps. */
export function integral(fn, end, step = 0.05) {
  const table = [0];
  for (let t = 0; t < end; t += step) table.push(table.at(-1) + fn(t + step / 2) * step);
  return (t) => {
    const x = clamp(t / step, 0, table.length - 1.001), i = Math.floor(x);
    return lerp(table[i], table[i + 1], x - i);
  };
}

/** Natural cubic spline through [time, value] keys: continuous acceleration. */
export function spline(ts, ys) {
  const n = ts.length, m = new Float64Array(n), c = new Float64Array(n), d = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const h0 = ts[i] - ts[i - 1], h1 = ts[i + 1] - ts[i];
    const rhs = 6 * ((ys[i + 1] - ys[i]) / h1 - (ys[i] - ys[i - 1]) / h0);
    const w = 2 * (h0 + h1) - h0 * c[i - 1];
    c[i] = h1 / w;
    d[i] = (rhs - h0 * d[i - 1]) / w;
  }
  for (let i = n - 2; i > 0; i--) m[i] = d[i] - c[i] * m[i + 1];
  return (t) => {
    let i = 0;
    while (i < n - 2 && t > ts[i + 1]) i++;
    const h = ts[i + 1] - ts[i], a = (ts[i + 1] - t) / h, b = (t - ts[i]) / h;
    return a * ys[i] + b * ys[i + 1] + (((a ** 3 - a) * m[i] + (b ** 3 - b) * m[i + 1]) * h * h) / 6;
  };
}

// ---------------------------------------------------------------------------
// Value noise. groundY is called about a million times while the world is
// built, so this is a small integer hash with a quintic fade (C2 smooth)
// instead of anything that allocates.
// ---------------------------------------------------------------------------

function hash2(ix, iz, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in 0..1 on a lattice of the given cell size. */
export function vnoise(x, z, seed = 0, cell = 1) {
  const fx = x / cell, fz = z / cell;
  const ix = Math.floor(fx), iz = Math.floor(fz);
  let tx = fx - ix, tz = fz - iz;
  tx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
  tz = tz * tz * tz * (tz * (tz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}

/** Smooth value noise, -1..1. */
export function noise2(x, z, seed = 0, cell = 1) {
  return vnoise(x, z, seed, cell) * 2 - 1;
}

/** 1D smooth value noise, -1..1: for wing beats, gusts, anything over time. */
export function noise1(x, seed = 0) {
  const ix = Math.floor(x);
  let t = x - ix;
  t = t * t * t * (t * (t * 6 - 15) + 10);
  return (hash2(ix, 0, seed) + (hash2(ix + 1, 0, seed) - hash2(ix, 0, seed)) * t) * 2 - 1;
}

/** Sum of a few octaves of value noise, 0..1. Load-time only. */
export function fbm2(x, z, seed = 0, oct = 4, cell = 1) {
  let s = 0, a = 0.5, n = 0;
  for (let k = 0; k < oct; k++) {
    s += a * vnoise(x, z, seed + k * 131, cell);
    n += a;
    a *= 0.5;
    cell *= 0.5;
  }
  return s / n;
}
