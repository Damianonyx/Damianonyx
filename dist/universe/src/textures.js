// Procedural textures: no image files are loaded anywhere in this piece.
import * as THREE from '../vendor/three.module.min.js';
import { rng, TAU } from './util.js';

/** Tileable gradient noise, RGBA = coarse fbm, finer fbm, ridged, white. */
export function noiseTexture(size = 256) {
  const lattice = (period, seed) => {
    const r = rng(seed);
    const g = Array.from({ length: period * period }, () => {
      const a = r() * TAU;
      return [Math.cos(a), Math.sin(a)];
    });
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    return (x, y) => {
      x *= period;
      y *= period;
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const at = (i, j) => {
        const v = g[(((yi + j) % period) * period + ((xi + i) % period)) | 0];
        return v[0] * (xf - i) + v[1] * (yf - j);
      };
      const u = fade(xf), v = fade(yf);
      const a = at(0, 0) + u * (at(1, 0) - at(0, 0));
      const b = at(0, 1) + u * (at(1, 1) - at(0, 1));
      return a + v * (b - a);
    };
  };
  const stack = (base, seed) => [1, 2, 4, 8, 16].map((m, i) => lattice(base * m, seed + i));
  const A = stack(4, 11), B = stack(6, 47), C = stack(5, 91);
  const data = new Uint8Array(size * size * 4);
  const w = rng(5);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      let a = 0, b = 0, c = 0, amp = 0.5;
      for (let i = 0; i < 5; i++) {
        a += A[i](u, v) * amp;
        b += B[i](u, v) * amp;
        c += (1 - Math.abs(C[i](u, v)) * 2.4) * amp;
        amp *= 0.5;
      }
      const k = (y * size + x) * 4;
      data[k] = Math.max(0, Math.min(255, (0.5 + a * 1.25) * 255));
      data[k + 1] = Math.max(0, Math.min(255, (0.5 + b * 1.25) * 255));
      data[k + 2] = Math.max(0, Math.min(255, c * 255));
      data[k + 3] = w() * 255;
    }
  }
  return finish(new THREE.DataTexture(data, size, size));
}

function finish(tex, srgb = false) {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Tangent-space normal map from a tiling height field (Float32Array, 0..1). */
function normalFromHeight(h, w, ht, strength) {
  const out = new Uint8Array(w * ht * 4);
  for (let y = 0; y < ht; y++) {
    const yp = ((y + 1) % ht) * w, ym = ((y + ht - 1) % ht) * w;
    for (let x = 0; x < w; x++) {
      const dx = (h[y * w + ((x + w - 1) % w)] - h[y * w + ((x + 1) % w)]) * strength;
      const dy = (h[ym + x] - h[yp + x]) * strength;
      const l = 1 / Math.hypot(dx, dy, 1);
      const k = (y * w + x) * 4;
      out[k] = (dx * l * 0.5 + 0.5) * 255;
      out[k + 1] = (dy * l * 0.5 + 0.5) * 255;
      out[k + 2] = (l * 0.5 + 0.5) * 255;
      out[k + 3] = h[y * w + x] * 255;
    }
  }
  return finish(new THREE.DataTexture(out, w, ht));
}

function heightField(w, h, fn) {
  const f = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f[y * w + x] = fn(x / w, y / h);
  return f;
}

/** Engine-turned guilloche: scalloped rays crossed by a barleycorn wave. */
export function guillocheNormal() {
  const s = 512;
  return normalFromHeight(
    heightField(s, s, (u, v) => {
      const a = Math.abs(Math.sin(Math.PI * (u * 6 + 0.22 * Math.sin(TAU * v * 3))));
      const b = Math.abs(Math.sin(Math.PI * (u * 6 - 0.22 * Math.sin(TAU * v * 3))));
      return Math.pow(a * b, 0.6);
    }),
    s, s, 7,
  );
}

/** Perlage: overlapping spotted graining for the base plate. */
export function perlageNormal() {
  const s = 512, n = 4;
  return normalFromHeight(
    heightField(s, s, (u, v) => {
      // the last-ground spot wins, as on a real plate
      let best = -1, val = 0;
      for (let j = -1; j <= n; j++) {
        for (let i = -1; i <= n; i++) {
          const cx = (i + (((j % 2) + 2) % 2) * 0.5 + 0.25) / n, cy = (j + 0.5) / n;
          const d = Math.hypot(u - cx, v - cy) * n;
          const order = (((j + n) % n) * n + ((i + n) % n)) + 1;
          if (d < 0.74 && order > best) {
            best = order;
            val = 0.5 + 0.18 * Math.sin(d * 58) + 0.12 * Math.sin(d * 131) - 0.35 * Math.pow(d / 0.74, 8);
          }
        }
      }
      return val;
    }),
    s, s, 2.6,
  );
}

/** Fine circular graining for wheel faces, in object xy. */
export function brushedNormal() {
  const w = 256, r = rng(77);
  const cols = Float32Array.from({ length: w }, () => r());
  const f = heightField(w, 256, (u, v) => {
    const x = Math.floor(u * w);
    return cols[x] * 0.7 + 0.3 * cols[(x * 7 + Math.floor(v * 8) * 31) % w];
  });
  return normalFromHeight(f, w, 256, 0.55);
}

/** Hand-engraved scrollwork, tiling along u. */
export function scrollNormal() {
  const W = 1024, H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  const spiral = (x, y, r0, turns, dir, start, width) => {
    const n = 90;
    let px = 0, py = 0;
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const rad = r0 * Math.pow(1 - k, 0.85) + 2;
      const a = start + dir * k * turns * TAU;
      const nx = x + Math.cos(a) * rad, ny = y + Math.sin(a) * rad;
      if (i) {
        g.lineWidth = width * (1 - k * 0.6);
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(nx, ny);
        g.stroke();
      }
      px = nx;
      py = ny;
    }
    g.beginPath();
    g.arc(px, py, width * 0.75, 0, TAU);
    g.fill();
  };
  const leaf = (x, y, a, len, w) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(len * 0.25, -w, len * 0.7, -w * 0.9, len, 0);
    g.bezierCurveTo(len * 0.65, w * 0.35, len * 0.3, w * 0.5, 0, 0);
    g.fill();
    g.restore();
  };
  g.strokeStyle = g.fillStyle = '#fff';
  for (const ox of [-W, 0, W]) {
    // main vine
    g.lineWidth = 15;
    g.beginPath();
    for (let i = 0; i <= 120; i++) {
      const u = i / 120;
      const x = ox + u * W, y = H / 2 + Math.sin(u * TAU * 2) * 96;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
    for (let k = 0; k < 4; k++) {
      const up = k % 2 ? -1 : 1;
      const x = ox + ((k + 0.5) / 4) * W;
      const y = H / 2 - up * 62;
      spiral(x, y, 104, 1.9, up, up > 0 ? Math.PI * 0.55 : -Math.PI * 0.55, 14);
      spiral(x + 118, H / 2 + up * 128, 50, 1.6, -up, up > 0 ? -1.2 : 1.2, 9);
      for (let j = 0; j < 7; j++) {
        const a = up * (-2.6 + j * 0.52);
        leaf(x + Math.cos(a) * 106, y + Math.sin(a) * 106, a + up * 0.7, 58 - Math.abs(j - 3) * 7, 17);
      }
      for (let j = 0; j < 3; j++) leaf(x + 118, H / 2 + up * 185, up * (0.4 + j * 0.75), 48, 12);
    }
  }
  for (const y of [9, H - 9]) {
    g.lineWidth = 10;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  const src = g.getImageData(0, 0, W, H).data;
  let f = new Float32Array(W * H);
  for (let i = 0; i < f.length; i++) f[i] = src[i * 4] / 255;
  f = boxBlur(boxBlur(f, W, H, 3), W, H, 3);
  const r = rng(3);
  for (let i = 0; i < f.length; i++) f[i] = Math.pow(f[i], 0.7) + (1 - f[i]) * r() * 0.16;
  return normalFromHeight(f, W, H, 4.2);
}

function boxBlur(src, w, h, rad) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const k = 1 / (rad * 2 + 1);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -rad; i <= rad; i++) s += src[y * w + ((x + i + w) % w)];
      tmp[y * w + x] = s * k;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -rad; i <= rad; i++) s += tmp[((y + i + h) % h) * w + x];
      out[y * w + x] = s * k;
    }
  return out;
}

/**
 * One feather. RGB is a neutral shade, A the outline. A second texture carries
 * the barb relief as normals plus the shaft mask in its alpha channel.
 */
export function featherTextures() {
  const W = 256, H = 1024;
  const col = new Uint8Array(W * H * 4);
  const hgt = new Float32Array(W * H);
  const r = rng(21);
  // splits where barbs have come unzipped
  const splits = Array.from({ length: 11 }, () => ({
    side: r() < 0.5 ? -1 : 1,
    v: r.range(0.16, 0.95),
    w: r.range(0.002, 0.006),
    depth: r.range(0.25, 0.75),
  }));
  const jitter = Float32Array.from({ length: 512 }, () => r());
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1); // 0 at the quill, 1 at the tip
    for (let x = 0; x < W; x++) {
      const u = (x / (W - 1)) * 2 - 1;
      const side = u < 0 ? -1 : 1;
      const au = Math.abs(u);
      // the leading vane is narrower than the trailing one
      const wide = side < 0 ? 0.62 : 0.97;
      const base = Math.pow(Math.min(1, Math.max(0, (v - 0.055) / 0.16)), 0.6);
      const tip = Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (v - 0.55) / 0.45), 2.6)), 0.55);
      // coordinate along a barb: barbs leave the shaft and sweep to the tip
      const barb = v - au * 0.115;
      const j = jitter[Math.floor(Math.max(0, barb) * 180) % 512];
      let edge = wide * base * tip * (0.965 + 0.035 * j);
      let a = au < edge ? 1 : 0;
      for (const s of splits) {
        if (s.side !== side) continue;
        const d = Math.abs(barb - s.v);
        if (au > edge * (1 - s.depth) && d < s.w * ((au / Math.max(edge, 0.01) - 1 + s.depth) / s.depth)) a = 0;
      }
      const shaftW = 0.055 * (1 - v * 0.82) + 0.006;
      const shaft = au < shaftW ? 1 : 0;
      if (shaft && v < 0.985) a = 1;
      // soft down at the base
      const down = v < 0.2 && !shaft ? 1 - (0.2 - v) * 2.2 : 1;
      const fine = 0.5 + 0.5 * Math.sin(barb * TAU * 150);
      const clump = jitter[Math.floor(Math.max(0, barb) * 64) % 512];
      const shade = shaft ? 0.93 : (0.8 + 0.12 * fine + 0.08 * clump) * down * (1 - 0.12 * Math.exp(-au * 12));
      const k = (y * W + x) * 4;
      col[k] = col[k + 1] = col[k + 2] = Math.min(255, shade * 255);
      col[k + 3] = a * 255;
      hgt[y * W + x] = shaft ? 1.1 + 0.6 * Math.sqrt(Math.max(0, 1 - Math.pow(au / shaftW, 2))) : fine * 0.35 + clump * 0.5;
    }
  }
  const map = finish(new THREE.DataTexture(col, W, H), true);
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  const normal = normalFromHeight(hgt, W, H, 1.5);
  normal.wrapS = normal.wrapT = THREE.ClampToEdgeWrapping;
  return { map, normal };
}
