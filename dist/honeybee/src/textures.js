// One tiling noise texture, sampled everywhere instead of computing fbm per fragment.
// r: soft fbm (4 cells, 5 octaves)  g: fine fbm (16 cells, 4 octaves)
// b: Worley F1 distance (24x24 cells)  a: high-passed white noise (blue-ish)
import * as THREE from 'three';

const N = 512;

// Integer lattice hash -> [0,1). Deterministic, no Math.random.
function h2(x, y, s) {
  let n = (x | 0) * 374761393 + (y | 0) * 668265263 + (s | 0) * 1442695041;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967296;
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// Tiling gradient noise on a period-P lattice.
function gnoise(x, y, P, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const x0 = ((xi % P) + P) % P, y0 = ((yi % P) + P) % P;
  const x1 = (x0 + 1) % P, y1 = (y0 + 1) % P;
  const a = h2(x0, y0, s), b = h2(x1, y0, s), c = h2(x0, y1, s), d = h2(x1, y1, s);
  const e = h2(x0, y0, s + 101), f = h2(x1, y0, s + 101), g = h2(x0, y1, s + 101), hh = h2(x1, y1, s + 101);
  const u = fade(fx), v = fade(fy);
  const n00 = (e * 2 - 1) * fx + (g * 2 - 1) * fy;
  const n10 = (f * 2 - 1) * (fx - 1) + (g * 2 - 1) * fy;
  const n01 = (e * 2 - 1) * fx + (hh * 2 - 1) * (fy - 1);
  const n11 = (f * 2 - 1) * (fx - 1) + (hh * 2 - 1) * (fy - 1);
  const nx0 = n00 + (n10 - n00) * u, nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

function fbm(u, v, cells, oct, s) {
  let a = 0.5, sum = 0, norm = 0, P = cells;
  for (let o = 0; o < oct; o++) {
    sum += a * gnoise(u * P, v * P, P, s + o * 7);
    norm += a; a *= 0.5; P *= 2;
  }
  return sum / norm;
}

// Tiling Worley F1: distance to the nearest feature point, 0 at points, ~1 far.
function worley(u, v, cells) {
  const x = u * cells, y = v * cells;
  const xi = Math.floor(x), yi = Math.floor(y);
  let best = 1e9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j;
    const wx = ((cx % cells) + cells) % cells, wy = ((cy % cells) + cells) % cells;
    const px = cx + h2(wx, wy, 31), py = cy + h2(wx, wy, 57);
    const dx = px - x, dy = py - y, d = dx * dx + dy * dy;
    if (d < best) best = d;
  }
  return Math.sqrt(best) / cells;
}

// Normalise a channel to mean .5 and full 0..1 range.
function norm(src) {
  let mn = 1e9, mx = -1e9, sum = 0;
  for (let i = 0; i < N * N; i++) { const v = src[i]; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }
  const mean = sum / (N * N), k = 0.5 / Math.max(mean - mn, mx - mean, 1e-6);
  const out = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    let q = (src[i] - mean) * k + 0.5;
    out[i] = q <= 0 ? 0 : q >= 1 ? 255 : (q * 255 + 0.5) | 0;
  }
  return out;
}

export function noiseTexture() {
  const R = new Float32Array(N * N), G = new Float32Array(N * N), B = new Float32Array(N * N), W = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, i = y * N + x;
      R[i] = fbm(u, v, 4, 5, 11);
      G[i] = fbm(u, v, 16, 4, 23);
      B[i] = worley(u, v, 24);
      // high-passed white noise: subtract the local 3x3 mean so it reads as blue noise
      W[i] = h2(x, y, 91) - 0.5 * (h2(x - 1, y, 91) + h2(x + 1, y, 91) + h2(x, y - 1, 91) + h2(x, y + 1, 91)) * 0.5;
    }
  }
  const r = norm(R), g = norm(G), b = norm(B), a = norm(W);
  const data = new Uint8Array(N * N * 4);
  for (let i = 0, j = 0; i < N * N; i++, j += 4) { data[j] = r[i]; data[j + 1] = g[i]; data[j + 2] = b[i]; data[j + 3] = a[i]; }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}
