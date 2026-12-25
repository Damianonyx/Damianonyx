// Small maths helpers shared by every module.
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

/** Deterministic random generator, so every load builds the same island. */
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
