// core.js — PURE deterministic math toolkit. No three, no DOM.

export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const sat = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
export const lerp = (a, b, t) => a + (b - a) * t;
export const mix = lerp;
export function smoothstep(a, b, x) { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); }
export function smoother(a, b, x) { const t = sat((x - a) / (b - a)); return t * t * t * (t * (t * 6 - 15) + 10); }
export const remap = (x, a, b, c, d) => c + (d - c) * ((x - a) / (b - a));
export function pulse(t, a, b, fade) { return smoothstep(a - fade, a + fade, t) * (1 - smoothstep(b - fade, b + fade, t)); }
export function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
export function smax(a, b, k) {
  if (k <= 0) return Math.max(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

// ---------- hashing ----------
function hashU32(n) {
  let x = n >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}
export function hash1(n) { return hashU32(n | 0) * 2.3283064365386963e-10; }
export function hash2(x, y) { return hashU32((x | 0) * 0x27d4eb2d ^ Math.imul(y | 0, 0x165667b1)) * 2.3283064365386963e-10; }
export function hash3(x, y, z) { return hashU32(Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x1b873593)) * 2.3283064365386963e-10; }

// ---------- gradient noise (no tables, any real coords) ----------
const GR2 = Float32Array.from([1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1]);
const GR3 = Float32Array.from([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1]);

export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const X0 = xi & 255, Y0 = yi & 255, X1 = (xi + 1) & 255, Y1 = (yi + 1) & 255;
  const a = ((hash2(X0, Y0) * 8) | 0) * 2, b = ((hash2(X1, Y0) * 8) | 0) * 2;
  const c = ((hash2(X0, Y1) * 8) | 0) * 2, d = ((hash2(X1, Y1) * 8) | 0) * 2;
  const d00 = GR2[a] * xf + GR2[a + 1] * yf;
  const d10 = GR2[b] * (xf - 1) + GR2[b + 1] * yf;
  const d01 = GR2[c] * xf + GR2[c + 1] * (yf - 1);
  const d11 = GR2[d] * (xf - 1) + GR2[d + 1] * (yf - 1);
  return (lerp(lerp(d00, d10, u), lerp(d01, d11, u), v)) * 1.4142;
}

export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const X0 = xi & 255, Y0 = yi & 255, Z0 = zi & 255;
  const X1 = (xi + 1) & 255, Y1 = (yi + 1) & 255, Z1 = (zi + 1) & 255;
  const a = ((hash3(X0, Y0, Z0) * 12) | 0) * 3, b = ((hash3(X1, Y0, Z0) * 12) | 0) * 3;
  const c = ((hash3(X0, Y1, Z0) * 12) | 0) * 3, d = ((hash3(X1, Y1, Z0) * 12) | 0) * 3;
  const e = ((hash3(X0, Y0, Z1) * 12) | 0) * 3, f = ((hash3(X1, Y0, Z1) * 12) | 0) * 3;
  const g = ((hash3(X0, Y1, Z1) * 12) | 0) * 3, h = ((hash3(X1, Y1, Z1) * 12) | 0) * 3;
  const d000 = GR3[a] * xf + GR3[a + 1] * yf + GR3[a + 2] * zf;
  const d100 = GR3[b] * (xf - 1) + GR3[b + 1] * yf + GR3[b + 2] * zf;
  const d010 = GR3[c] * xf + GR3[c + 1] * (yf - 1) + GR3[c + 2] * zf;
  const d110 = GR3[d] * (xf - 1) + GR3[d + 1] * (yf - 1) + GR3[d + 2] * zf;
  const d001 = GR3[e] * xf + GR3[e + 1] * yf + GR3[e + 2] * (zf - 1);
  const d101 = GR3[f] * (xf - 1) + GR3[f + 1] * yf + GR3[f + 2] * (zf - 1);
  const d011 = GR3[g] * xf + GR3[g + 1] * (yf - 1) + GR3[g + 2] * (zf - 1);
  const d111 = GR3[h] * (xf - 1) + GR3[h + 1] * (yf - 1) + GR3[h + 2] * (zf - 1);
  const x00 = lerp(d000, d100, u), x10 = lerp(d010, d110, u);
  const x01 = lerp(d001, d101, u), x11 = lerp(d011, d111, u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w) * 1.15;
}

export function fbm2(x, y, oct = 3) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise2(x * f, y * f); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}
export function fbm3(x, y, z, oct = 3) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise3(x * f, y * f, z * f); n += a; a *= 0.5; f *= 2.01; }
  return s / n;
}

// ---------- worley ----------
export const worleyOut = new Float32Array(3);
export function worley2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 1e9, f2 = 1e9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j;
    const h = hash2(cx, cy);
    const px = cx + hash2(cx + 17.13, cy - 3.7), py = cy + hash2(cx - 9.2, cy + 5.31);
    const dx = px - x, dy = py - y, d = Math.sqrt(dx * dx + dy * dy);
    if (d < f1) { f2 = f1; f1 = d; id = h; } else if (d < f2) f2 = d;
  }
  worleyOut[0] = f1; worleyOut[1] = f2; worleyOut[2] = id;
  return worleyOut;
}
export function worley3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let f1 = 1e9, f2 = 1e9, id = 0;
  for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j, cz = zi + k;
    const h = hash3(cx, cy, cz);
    const px = cx + hash3(cx + 11.3, cy - 7.1, cz + 3.9);
    const py = cy + hash3(cx - 5.7, cy + 2.2, cz - 8.8);
    const pz = cz + hash3(cx + 1.1, cy + 6.6, cz + 4.4);
    const dx = px - x, dy = py - y, dz = pz - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < f1) { f2 = f1; f1 = d; id = h; } else if (d < f2) f2 = d;
  }
  worleyOut[0] = f1; worleyOut[1] = f2; worleyOut[2] = id;
  return worleyOut;
}

// ---------- pchip / keys ----------
function pchipMonotone(xs, ys) {
  const n = ys.length;
  if (n === 0) return () => 0;
  if (n === 1) return () => ys[0];
  const h = new Float64Array(n - 1), dl = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; dl[i] = (ys[i + 1] - ys[i]) / h[i]; }
  const m = new Float64Array(n);
  m[0] = dl[0]; m[n - 1] = dl[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (dl[i - 1] * dl[i] <= 0) m[i] = 0;
    else {
      const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / dl[i - 1] + w2 / dl[i]);
    }
  }
  // hermite basis per interval
  return function (x) {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
    const i = lo, t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    return h00 * ys[i] + h10 * h[i] * m[i] + h01 * ys[i + 1] + h11 * h[i] * m[i + 1];
  };
}

export function pchip(xs, ys) {
  const f = pchipMonotone(xs, ys);
  return f;
}

// keys([[t,v],...]) smooth (pchip). v scalar or array. Flat outside.
export function keys(arr) {
  const n = arr.length;
  const ts = new Float64Array(n);
  let ch = 1, isArr = false;
  for (let i = 0; i < n; i++) {
    ts[i] = arr[i][0];
    const v = arr[i][1];
    if (Array.isArray(v) || ArrayBuffer.isView(v)) { isArr = true; ch = Math.max(ch, v.length); }
  }
  if (!isArr) {
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) ys[i] = arr[i][1];
    return pchipMonotone(ts, ys);
  }
  const chans = [];
  for (let c = 0; c < ch; c++) {
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const v = arr[i][1];
      ys[i] = (Array.isArray(v) || ArrayBuffer.isView(v)) ? (v[c] || 0) : v;
    }
    chans.push(pchipMonotone(ts, ys));
  }
  return function (t, out) {
    const o = out || new Array(ch);
    for (let c = 0; c < ch; c++) o[c] = chans[c](t);
    return o;
  };
}

// ---------- vector helpers (out first) ----------
export const V = {
  set(out, a, b, c) { out[0] = a; out[1] = b; out[2] = c; return out; },
  add(out, a, b) { out[0] = a[0] + b[0]; out[1] = a[1] + b[1]; out[2] = a[2] + b[2]; return out; },
  sub(out, a, b) { out[0] = a[0] - b[0]; out[1] = a[1] - b[1]; out[2] = a[2] - b[2]; return out; },
  scale(out, a, s) { out[0] = a[0] * s; out[1] = a[1] * s; out[2] = a[2] * s; return out; },
  addScaled(out, a, b, s) { out[0] = a[0] + b[0] * s; out[1] = a[1] + b[1] * s; out[2] = a[2] + b[2] * s; return out; },
  dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; },
  cross(out, a, b) {
    out[0] = a[1] * b[2] - a[2] * b[1];
    out[1] = a[2] * b[0] - a[0] * b[2];
    out[2] = a[0] * b[1] - a[1] * b[0];
    return out;
  },
  norm(out, a) {
    const l = Math.hypot(a[0], a[1], a[2]);
    if (l > 1e-12) { out[0] = a[0] / l; out[1] = a[1] / l; out[2] = a[2] / l; }
    else { out[0] = 0; out[1] = 0; out[2] = 0; }
    return out;
  },
  len(a) { return Math.hypot(a[0], a[1], a[2]); },
  dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); },
  lerp3(out, a, b, t) {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  },
};

// orthonormal basis: right = normalize(cross(fwd, up)); upOut = cross(right, fwd)
export function basis(fwd, up, right, upOut) {
  V.cross(right, fwd, up);
  const l = Math.hypot(right[0], right[1], right[2]);
  if (l > 1e-9) { right[0] /= l; right[1] /= l; right[2] /= l; }
  else { right[0] = 1; right[1] = 0; right[2] = 0; }
  V.cross(upOut, right, fwd);
}

// separable gaussian smoothing per channel, clamped ends, renormalised
export function gaussSmooth(array, stride, sigmaSamples) {
  const n = array.length / stride;
  if (sigmaSamples <= 0 || n === 0) return Float32Array.from(array);
  const r = Math.max(1, Math.ceil(sigmaSamples * 3));
  const w = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigmaSamples * sigmaSamples)); w[i + r] = v; sum += v; }
  for (let i = 0; i < w.length; i++) w[i] /= sum;
  const tmp = new Float64Array(array.length);
  const out = new Float32Array(array.length);
  for (let c = 0; c < stride; c++) {
    // horizontal (time) pass
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) {
        let j = i + k; if (j < 0) j = 0; else if (j >= n) j = n - 1;
        acc += array[j * stride + c] * w[k + r];
      }
      tmp[i * stride + c] = acc;
    }
    // renormalise ends (weights already renormalised by sum; clamp duplicates handled)
    for (let i = 0; i < n; i++) out[i * stride + c] = tmp[i * stride + c];
  }
  return out;
}

// ---------- rng ----------
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  const next = () => {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const f = () => next();
  f.range = (a, b) => a + (b - a) * next();
  f.int = (a, b) => a + Math.floor(next() * (b - a + 1));
  f.sign = () => (next() < 0.5 ? -1 : 1);
  f.gauss = () => {
    let u = 0, v = 0;
    while (u === 0) u = next();
    while (v === 0) v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  f.pick = (arr) => arr[Math.floor(next() * arr.length)];
  f.fork = (k) => rng(hashU32((seed | 0) ^ Math.imul(k | 0, 0x9e3779b9)));
  return f;
}
