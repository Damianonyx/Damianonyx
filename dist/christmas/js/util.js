// Maths helpers. Everything in the film is a pure function of time, so all
// "randomness" comes from seeded generators and hashed noise.
import * as THREE from 'three';

export const TAU = Math.PI * 2, PI = Math.PI;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const smoother = t => { t = clamp(t); return t * t * t * (t * (t * 6 - 15) + 10); };
export const pulse = (a, b, c, d, x) => sstep(a, b, x) * (1 - sstep(c, d, x));
export const fract = x => x - Math.floor(x);
export const easeOutBack = t => { t = clamp(t); const c = 1.70158; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };
export const easeOut = t => 1 - (1 - clamp(t)) ** 3;
export const easeIn = t => clamp(t) ** 3;

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hash1 = n => fract(Math.sin(n * 127.1 + 11.7) * 43758.5453);
const hash3 = (x, y, z) => fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
export function noise1(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lerp(hash1(i), hash1(i + 1), u) * 2 - 1; }
export function noise3(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const s = t => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j), w = s(z - k);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(hash3(i, j, k), hash3(i + 1, j, k), u), l(hash3(i, j + 1, k), hash3(i + 1, j + 1, k), u), v),
    l(l(hash3(i, j, k + 1), hash3(i + 1, j, k + 1), u), l(hash3(i, j + 1, k + 1), hash3(i + 1, j + 1, k + 1), u), v), w) * 2 - 1;
}
export const fbm = (x, y, z = 0, o = 4) => { let a = .5, s = 0; for (let i = 0; i < o; i++) { s += a * noise3(x, y, z); x = x * 2.03 + 7.1; y = y * 2.03 + 3.7; z *= 2.03; a *= .5; } return s; };

// Keyframes: [[time, value], ...] where value is a number or an array.
// Interpolated with a monotone-ish Catmull-Rom so camera moves never jerk.
export function key(t, ks) {
  const n = ks.length;
  if (t <= ks[0][0]) return ks[0][1];
  if (t >= ks[n - 1][0]) return ks[n - 1][1];
  let i = 0; while (t > ks[i + 1][0]) i++;
  const [t1, a] = ks[i], [t2, b] = ks[i + 1], h = t2 - t1, u = (t - t1) / h;
  const f = (p1, p2, p0, p3) => {
    const m1 = p0 === null ? 0 : (p2 - p0) / (t2 - ks[i - 1][0]) * h;
    const m2 = p3 === null ? 0 : (p3 - p1) / (ks[i + 2][0] - t1) * h;
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
  };
  if (typeof a === 'number') return f(a, b, i ? ks[i - 1][1] : null, i + 2 < n ? ks[i + 2][1] : null);
  return a.map((_, k) => f(a[k], b[k], i ? ks[i - 1][1][k] : null, i + 2 < n ? ks[i + 2][1][k] : null));
}
// Plain eased keyframes (each segment smoothsteps to the next value).
export function ek(t, ks) {
  const n = ks.length;
  if (t <= ks[0][0]) return ks[0][1];
  if (t >= ks[n - 1][0]) return ks[n - 1][1];
  let i = 0; while (t > ks[i + 1][0]) i++;
  const u = sstep(ks[i][0], ks[i + 1][0], t), a = ks[i][1], b = ks[i + 1][1];
  return typeof a === 'number' ? lerp(a, b, u) : a.map((v, k) => lerp(v, b[k], u));
}
export const lin = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
export const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
