// Gradient noise on the CPU, for the terrain and for baked textures.
import { rng } from './util.js';

/** Returns noise(x, y, period) in about -1..1; it tiles when period is a power of two up to 256. */
export function perlin(seed) {
  const r = rng(seed), P = new Uint8Array(512), GX = new Float32Array(256), GY = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    P[i] = i;
    const a = r() * Math.PI * 2;
    GX[i] = Math.cos(a);
    GY[i] = Math.sin(a);
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1)), t = P[i];
    P[i] = P[j];
    P[j] = t;
  }
  for (let i = 0; i < 256; i++) P[i + 256] = P[i];
  return (x, y, period = 256) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, k = period - 1;
    const x0 = xi & k, x1 = (xi + 1) & k, y0 = yi & k, y1 = (yi + 1) & k;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = P[P[x0] + y0], b = P[P[x1] + y0], c = P[P[x0] + y1], d = P[P[x1] + y1];
    const p = GX[a] * fx + GY[a] * fy, q = GX[b] * (fx - 1) + GY[b] * fy;
    const s = GX[c] * fx + GY[c] * (fy - 1), w = GX[d] * (fx - 1) + GY[d] * (fy - 1);
    return (p + (q - p) * u + (s + (w - s) * u - p - (q - p) * u) * v) * 1.5;
  };
}

export function fbm(noise, x, y, octaves, gain = 0.5) {
  let sum = 0, amp = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x, y) * amp;
    norm += amp;
    amp *= gain;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 31.7;
  }
  return sum / norm;
}

/** Sharp crests, for rock and ridges: 0..1. */
export function ridged(noise, x, y, octaves) {
  let sum = 0, amp = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise(x, y));
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    x = x * 2.07 + 9.2;
    y = y * 2.07 + 4.7;
  }
  return sum / norm;
}
