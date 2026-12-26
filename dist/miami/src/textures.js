// Plan: every map is built from a few shared helpers — a periodic value-noise fbm on
// Float32Array fields, a wrap-around Sobel height→normal converter, canvas ImageData
// pixel fills, and cheap random-spot / crack / stain drawers. All RNG is mulberry32 so
// the whole set is deterministic. Facades are per-pixel style functions over a 4x4
// window grid. Total CPU target < 2.5 s.
import * as THREE from 'three';
import { createSigns } from './signs.js';

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep01(a, b, x) { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }
function hash2(i, j, seed) {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}
function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return { canvas, ctx };
}
function texFromCanvas(canvas, renderer, opts = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (opts.repeat === false) { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; }
  else { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = Math.min(opts.aniso || 8, renderer.capabilities.getMaxAnisotropy());
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/* tileable value-noise fbm on a Float32Array, normalised to 0..1 */
function fbm(w, h, cells, octaves, rng, gain = 0.5) {
  const out = new Float32Array(w * h);
  let amp = 1, total = 0;
  let cx = cells, cy = Math.max(1, Math.round(cells * h / w));
  for (let o = 0; o < octaves; o++) {
    const lat = new Float32Array(cx * cy);
    for (let i = 0; i < lat.length; i++) lat[i] = rng();
    const sx = cx / w, sy = cy / h;
    for (let y = 0; y < h; y++) {
      const fy = y * sy; let y0 = Math.floor(fy);
      const ty = fy - y0, syy = ty * ty * (3 - 2 * ty);
      const y0m = ((y0 % cy) + cy) % cy, y1m = (y0 + 1) % cy;
      const r0 = y0m * cx, r1 = y1m * cx;
      for (let x = 0; x < w; x++) {
        const fx = x * sx; let x0 = Math.floor(fx);
        const tx = fx - x0, sxx = tx * tx * (3 - 2 * tx);
        const x0m = ((x0 % cx) + cx) % cx, x1m = (x0 + 1) % cx;
        const a = lat[r0 + x0m], b = lat[r0 + x1m];
        const c = lat[r1 + x0m], d = lat[r1 + x1m];
        const top = a + (b - a) * sxx, bot = c + (d - c) * sxx;
        out[y * w + x] += (top + (bot - top) * syy) * amp;
      }
    }
    total += amp; amp *= gain; cx *= 2; cy *= 2;
  }
  const inv = 1 / total;
  for (let i = 0; i < out.length; i++) out[i] *= inv;
  return out;
}
function whiteNoise(n, rng) {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = rng();
  return a;
}

/* wrap-around Sobel height → tangent-space normal canvas */
function normalFromHeight(h, w, hgt, strength) {
  const { canvas, ctx } = makeCanvas(w, hgt);
  const img = ctx.createImageData(w, hgt);
  const d = img.data;
  for (let y = 0; y < hgt; y++) {
    const ym = (y - 1 + hgt) % hgt, yp = (y + 1) % hgt;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w, xp = (x + 1) % w;
      const i = y * w + x;
      const tl = h[ym * w + xm], t = h[ym * w + x], tr = h[ym * w + xp];
      const ml = h[y * w + xm], mr = h[y * w + xp];
      const bl = h[yp * w + xm], b = h[yp * w + x], br = h[yp * w + xp];
      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
      const gy = -tl - 2 * t - tr + bl + 2 * b + br;
      const nx = -gx * strength, ny = gy * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const o = i * 4;
      d[o] = (nx * inv * 0.5 + 0.5) * 255;
      d[o + 1] = (ny * inv * 0.5 + 0.5) * 255;
      d[o + 2] = (inv * 0.5 + 0.5) * 255;
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/* average RGB of the opaque pixels (for fringe-free alpha-test cards) */
function averageOpaque(ctx, w, h, fallback) {
  const img = ctx.getImageData(0, 0, w, h); const d = img.data;
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 0) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n++; }
  }
  if (n === 0) return [fallback[0], fallback[1], fallback[2]];
  return [sr / n, sg / n, sb / n];
}
/* fill the RGB of fully transparent texels so mipmaps do not dark-fringe */
function fillTransparent(ctx, w, h, rgb) {
  const img = ctx.getImageData(0, 0, w, h); const d = img.data;
  const r = rgb[0], g = rgb[1], b = rgb[2];
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) { d[i] = r; d[i + 1] = g; d[i + 2] = b; }
  }
  ctx.putImageData(img, 0, 0);
}

/* ------------------------------------------------------------------ */
/* canvas decoration helpers                                           */
/* ------------------------------------------------------------------ */
function drawCracks(ctx, S, rng, count, color, width) {
  ctx.save();
  ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let c = 0; c < count; c++) {
    let x = rng() * S, y = rng() * S, ang = rng() * Math.PI * 2;
    const steps = 18 + Math.floor(rng() * 36);
    ctx.lineWidth = width * (0.6 + rng() * 0.9);
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let s = 0; s < steps; s++) {
      ang += (rng() - 0.5) * 0.9;
      x += Math.cos(ang) * 7; y += Math.sin(ang) * 7;
      ctx.lineTo(x, y);
    }
    for (let ox = -S; ox <= S; ox += S) for (let oy = -S; oy <= S; oy += S) {
      ctx.save(); ctx.translate(ox, oy); ctx.stroke(); ctx.restore();
    }
  }
  ctx.restore();
}
function drawPatches(ctx, S, rng, count) {
  ctx.save();
  for (let i = 0; i < count; i++) {
    const x = rng() * S, y = rng() * S;
    const w = 40 + rng() * 120, h = 40 + rng() * 120;
    ctx.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.ellipse(x, y, w / 2, h / 2, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
function drawStains(ctx, S, rng, count) {
  ctx.save();
  for (let i = 0; i < count; i++) {
    const x = rng() * S, y = rng() * S, r = 20 + rng() * 60;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(0,0,0,0.08)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* asphalt 1024 / 8 m                                                  */
/* ------------------------------------------------------------------ */
function makeAsphalt(renderer, rng) {
  const S = 1024;
  const patch = fbm(S, S, 4, 4, rng, 0.55);
  const agg = whiteNoise(S * S, rng);
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = patch[i] * 0.5 + agg[i] * 0.5;

  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let i = 0; i < S * S; i++) {
    const p = patch[i], a = agg[i];
    let v = 0.36 + (p - 0.5) * 0.10 + (a - 0.5) * 0.12;
    if (a > 0.78) v += 0.06; else if (a < 0.22) v -= 0.07;
    const o = i * 4;
    // near-neutral warm grey, average sRGB ≈ (92, 91, 90); speckle preserved
    d[o] = clamp01(v * 1.005) * 255;
    d[o + 1] = clamp01(v * 0.995) * 255;
    d[o + 2] = clamp01(v * 0.975) * 255;
    d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  drawCracks(ctx, S, rng, 14, 'rgba(20,18,16,0.85)', 1.5);
  drawPatches(ctx, S, rng, 5);
  const map = texFromCanvas(canvas, renderer, { srgb: true });

  const worn = fbm(S, S, 3, 3, rng, 0.6);
  const rc = makeCanvas(S, S);
  const rimg = rc.ctx.createImageData(S, S); const rd = rimg.data;
  for (let i = 0; i < S * S; i++) {
    let r = 0.84 + (patch[i] - 0.5) * 0.10 - Math.max(0, worn[i] - 0.55) * 0.7 + (agg[i] - 0.5) * 0.06;
    r = clamp01(r); const v = r * 255; const o = i * 4;
    rd[o] = v; rd[o + 1] = v; rd[o + 2] = v; rd[o + 3] = 255;
  }
  rc.ctx.putImageData(rimg, 0, 0);
  const rough = texFromCanvas(rc.canvas, renderer, { srgb: false });
  const normal = texFromCanvas(normalFromHeight(h, S, S, 1.2), renderer, { srgb: false });
  return { map, normal, rough };
}

/* ------------------------------------------------------------------ */
/* sidewalk 512 / 4 m — warm cream-grey slabs, light salmon accents    */
/* ------------------------------------------------------------------ */
function makeSidewalk(renderer, rng) {
  const S = 512, slabs = 12, cell = S / slabs;
  // dedicated stream so the shared rng (and every later texture) is untouched
  const srng = mulberry32(4711);
  const cream = [0.800, 0.775, 0.735];
  const salmon = [0.815, 0.715, 0.675];
  const slabCol = [];
  for (let j = 0; j < slabs; j++) for (let i = 0; i < slabs; i++) {
    const base = srng() < 0.25 ? salmon : cream;
    const v = 0.99 + srng() * 0.02;
    slabCol.push([base[0] * v, base[1] * v, base[2] * v]);
  }
  const stain = fbm(S, S, 6, 3, rng, 0.5);
  const h = new Float32Array(S * S);
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let y = 0; y < S; y++) {
    const sy = y / cell, j = Math.floor(sy), fy = sy - j;
    for (let x = 0; x < S; x++) {
      const sx = x / cell, i = Math.floor(sx), fx = sx - i;
      const col = slabCol[j * slabs + i];
      const joint = (fx < 0.025 || fy < 0.025) ? 1 : 0;
      const edge = Math.min(fx, fy, 1 - fx, 1 - fy);
      const bevel = smoothstep01(0, 0.05, edge);
      const v = 0.985 + (stain[y * S + x] - 0.5) * 0.04;
      let r = col[0] * v, g = col[1] * v, b = col[2] * v;
      if (joint) { r *= 0.88; g *= 0.88; b *= 0.88; }
      else { const sh = 0.97 + bevel * 0.03; r *= sh; g *= sh; b *= sh; }
      const o = (y * S + x) * 4;
      d[o] = clamp01(r) * 255; d[o + 1] = clamp01(g) * 255; d[o + 2] = clamp01(b) * 255; d[o + 3] = 255;
      h[y * S + x] = joint ? 0.1 : 0.6 + bevel * 0.3 + (stain[y * S + x] - 0.5) * 0.1;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = texFromCanvas(canvas, renderer, { srgb: true });
  const normal = texFromCanvas(normalFromHeight(h, S, S, 1.5), renderer, { srgb: false });
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* pavers 512 / 2 m — correct axis-aligned 90° herringbone, 1x2 cells  */
/* ------------------------------------------------------------------ */
function makePavers(renderer, rng) {
  const S = 512, cells = 16, C = S / cells;          // 32 px cells; brick = 1 x 2 cells
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  const h = new Float32Array(S * S);
  const jointHalf = C * 0.06 * 0.5;                  // 6 % of a cell total joint (3 % per side)
  const mod = (a, n) => ((a % n) + n) % n;
  const L = 2 * C, W = C;
  for (let y = 0; y < S; y++) {
    const j = Math.floor(y / C);
    for (let x = 0; x < S; x++) {
      const i = Math.floor(x / C);
      const k = mod(i - j, 4);
      // k=0,1 horizontal (left/right half); k=2,3 vertical (bottom/top half)
      let ai, aj, orient;
      if (k === 0) { ai = i; aj = j; orient = 0; }
      else if (k === 1) { ai = i - 1; aj = j; orient = 0; }
      else if (k === 2) { ai = i; aj = j - 1; orient = 1; }
      else { ai = i; aj = j; orient = 1; }
      let along, across;
      if (orient === 0) { along = x - ai * C; across = y - aj * C; }
      else { along = y - aj * C; across = x - ai * C; }
      const edge = Math.min(along, L - along, across, W - across);
      const jm = 1 - smoothstep01(jointHalf * 0.45, jointHalf * 1.55, edge);
      // brick identity is periodic over the 16-cell tile → seamless wrap
      const a = mod(ai, cells), b = mod(aj, cells);
      const bid = a + orient * 64;
      const r = hash2(bid, b, 4241);
      const rv = hash2(bid + 7, b + 3, 919);
      let cr, cg, cb;
      if (r < 0.60) { const v = (rv - 0.5) * 0.07; cr = 0.80 + v; cg = 0.79 + v; cb = 0.76 + v; }
      else if (r < 0.90) { const v = (rv - 0.5) * 0.07; cr = 0.86 + v; cg = 0.80 + v; cb = 0.66 + v; }
      else { const v = (rv - 0.5) * 0.06; cr = 0.84 + v; cg = 0.67 + v; cb = 0.61 + v; }
      const jv = (hash2(x, y, 77) - 0.5) * 0.04;
      const jr = 0.66 + jv, jg = 0.61 + jv, jb = 0.50 + jv;   // low-contrast sandy joint
      const rn = rng();                                       // keeps the original S*S rng draw count
      const grain = (rn - 0.5) * 0.05;
      const bevel = 0.94 + 0.06 * smoothstep01(0, jointHalf * 4, edge);
      const rC = (cr + (jr - cr) * jm + grain) * bevel;
      const gC = (cg + (jg - cg) * jm + grain) * bevel;
      const bC = (cb + (jb - cb) * jm + grain) * bevel;
      const o = (y * S + x) * 4;
      d[o] = clamp01(rC) * 255; d[o + 1] = clamp01(gC) * 255; d[o + 2] = clamp01(bC) * 255; d[o + 3] = 255;
      h[y * S + x] = (1 - jm) * (0.62 + 0.28 * smoothstep01(0, jointHalf * 3, edge)) + jm * 0.12 + grain * 0.5;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = texFromCanvas(canvas, renderer, { srgb: true });
  const normal = texFromCanvas(normalFromHeight(h, S, S, 1.5), renderer, { srgb: false });
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* sand 512 / 6 m — wind ripples + dimples                             */
/* ------------------------------------------------------------------ */
function makeSand(renderer, rng) {
  const S = 512;
  const warp = fbm(S, S, 8, 3, rng, 0.5);
  const base = fbm(S, S, 4, 3, rng, 0.5);
  const ripple = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    ripple[i] = Math.sin(x * 0.35 + y * 0.12 + warp[i] * 8.0) * 0.5 + 0.5;
  }
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = ripple[i] * 0.4 + base[i] * 0.3;
  for (let d = 0; d < 40; d++) {
    const cx = rng() * S, cy = rng() * S, r = 4 + rng() * 10;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const dx = x - cx, dy = y - cy, dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < r) { const xx = ((x % S) + S) % S, yy = ((y % S) + S) % S; h[yy * S + xx] -= (1 - dist / r) * 0.3; }
    }
  }
  const grain = whiteNoise(S * S, rng);
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let i = 0; i < S * S; i++) {
    const v = 0.82 + (ripple[i] - 0.5) * 0.10 + (grain[i] - 0.5) * 0.08 + (h[i] - 0.5) * 0.05;
    const o = i * 4;
    d[o] = clamp01(v * 1.0) * 255; d[o + 1] = clamp01(v * 0.93) * 255; d[o + 2] = clamp01(v * 0.78) * 255; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const map = texFromCanvas(canvas, renderer, { srgb: true });
  const normal = texFromCanvas(normalFromHeight(h, S, S, 1.0), renderer, { srgb: false });
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* grass 512 / 4 m — lush blades                                       */
/* ------------------------------------------------------------------ */
function makeGrass(renderer, rng) {
  const S = 512;
  const base = fbm(S, S, 8, 4, rng, 0.5);
  const blade = whiteNoise(S * S, rng);
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = base[i] * 0.5 + blade[i] * 0.5;
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let i = 0; i < S * S; i++) {
    const b = base[i], bl = blade[i];
    let g = 0.30 + b * 0.18 + (bl - 0.5) * 0.12;
    let r = g * 0.55, gg = g, bb = g * 0.35;
    if (b > 0.6) { r += 0.05; gg += 0.05; }
    const o = i * 4;
    d[o] = clamp01(r) * 255; d[o + 1] = clamp01(gg) * 255; d[o + 2] = clamp01(bb) * 255; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const map = texFromCanvas(canvas, renderer, { srgb: true });
  const normal = texFromCanvas(normalFromHeight(h, S, S, 1.2), renderer, { srgb: false });
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* stucco normal 256                                                   */
/* ------------------------------------------------------------------ */
function makeStucco(renderer, rng) {
  const S = 256;
  const n1 = fbm(S, S, 16, 3, rng, 0.5);
  const n2 = fbm(S, S, 64, 2, rng, 0.5);
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = n1[i] * 0.6 + n2[i] * 0.4;
  const normal = texFromCanvas(normalFromHeight(h, S, S, 1.0), renderer, { srgb: false });
  return { normal };
}

/* ------------------------------------------------------------------ */
/* concrete 512                                                        */
/* ------------------------------------------------------------------ */
function makeConcrete(renderer, rng) {
  const S = 512;
  const base = fbm(S, S, 8, 4, rng, 0.5);
  const speck = whiteNoise(S * S, rng);
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = base[i] * 0.6 + speck[i] * 0.4;
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let i = 0; i < S * S; i++) {
    const v = 0.55 + (base[i] - 0.5) * 0.12 + (speck[i] - 0.5) * 0.08;
    const o = i * 4;
    d[o] = clamp01(v * 1.0) * 255; d[o + 1] = clamp01(v * 0.98) * 255; d[o + 2] = clamp01(v * 0.94) * 255; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  drawStains(ctx, S, rng, 8);
  const map = texFromCanvas(canvas, renderer, { srgb: true });
  const normal = texFromCanvas(normalFromHeight(h, S, S, 1.0), renderer, { srgb: false });
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* bark 256x512 — irregular palm ring scars, fibrous grey-tan          */
/* ------------------------------------------------------------------ */
function makeBark(renderer, rng) {
  const W = 256, H = 512;
  const fiber = fbm(W, H, 32, 3, rng, 0.5);
  // irregular ring-scar centres (horizontal bands), gaps 18..34 px
  const rings = [];
  let ry = -12, k = 0;
  while (ry < H + 20) { rings.push(ry); ry += 18 + hash2(k, 5, 91) * 16; k++; }
  const { canvas, ctx } = makeCanvas(W, H);
  const img = ctx.createImageData(W, H); const d = img.data;
  const h = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let best = 1e9, bc = 0;
    for (let r = 0; r < rings.length; r++) {
      const dd = Math.abs(y - rings[r]);
      if (dd < best) { best = dd; bc = rings[r]; }
    }
    const dy = y - bc, ad = Math.abs(dy);
    const groove = 1 - smoothstep01(0.5, 1.7, ad);                                  // thin dark groove
    const lip = dy > 0 ? smoothstep01(1.2, 2.6, dy) * (1 - smoothstep01(4.0, 7.0, dy)) : 0; // lighter lower lip
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const fib = fiber[i];
      const st = (hash2(x, 5, 11) - 0.5) * 0.12 + (hash2(x, y >> 5, 23) - 0.5) * 0.06; // vertical streaks
      const v = 0.655 + (fib - 0.5) * 0.16 + st - groove * 0.22 + lip * 0.10;        // grey-tan ≈ #a59a86
      const o = i * 4;
      d[o] = clamp01(v * 1.00) * 255;
      d[o + 1] = clamp01(v * 0.93) * 255;
      d[o + 2] = clamp01(v * 0.81) * 255;
      d[o + 3] = 255;
      h[i] = clamp01(0.5 + (fib - 0.5) * 0.5 - groove * 0.35 + lip * 0.22 + st * 0.6);
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = texFromCanvas(canvas, renderer, { srgb: true });
  const normal = texFromCanvas(normalFromHeight(h, W, H, 1.2), renderer, { srgb: false });
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* frond 256x1024 RGBA — lush coconut frond, alphaTest friendly        */
/* ------------------------------------------------------------------ */
function frondReach(t) {
  if (t <= 0.10) return 0.45;
  if (t < 0.25) return lerp(0.45, 1.0, smoothstep01(0.10, 0.25, t));
  if (t <= 0.65) return 1.0;
  return lerp(1.0, 0.25, smoothstep01(0.65, 1.0, t));
}
function drawFrondLeaflet(ctx, bx, by, dx, dy, px, py, L, maxHalf, bend, baseCol, tipCol, midCol) {
  const stations = 9;
  const tx = bx + dx * L, ty = by + dy * L;
  ctx.beginPath();
  for (let i = 0; i <= stations; i++) {           // one side, base → tip
    const u = i / stations;
    const curve = bend * Math.sin(Math.PI * u) * (0.3 + 0.7 * u);
    const cx = bx + dx * L * u + px * curve;
    const cy = by + dy * L * u + py * curve;
    const hw = maxHalf * Math.sin(Math.PI * Math.pow(u, 0.65)); // widest at the third, pointed ends
    const X = cx + px * hw, Y = cy + py * hw;
    if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
  }
  for (let i = stations; i >= 0; i--) {           // other side, tip → base
    const u = i / stations;
    const curve = bend * Math.sin(Math.PI * u) * (0.3 + 0.7 * u);
    const cx = bx + dx * L * u + px * curve;
    const cy = by + dy * L * u + py * curve;
    const hw = maxHalf * Math.sin(Math.PI * Math.pow(u, 0.65));
    ctx.lineTo(cx - px * hw, cy - py * hw);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient(bx, by, tx, ty);
  g.addColorStop(0, baseCol); g.addColorStop(0.70, baseCol); g.addColorStop(1, tipCol);
  ctx.fillStyle = g; ctx.fill();
  const mx = bx + dx * L * 0.5 + px * bend * 0.5;
  const my = by + dy * L * 0.5 + py * bend * 0.5;
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(mx, my, tx, ty);
  ctx.strokeStyle = midCol; ctx.lineWidth = 1.1; ctx.stroke();
}
function makeFrond(renderer, rng) {
  const W = 256, H = 1024;
  const { canvas, ctx } = makeCanvas(W, H);
  ctx.clearRect(0, 0, W, H);
  const rnds = new Float32Array(104);
  for (let i = 0; i < 104; i++) rnds[i] = rng();   // preserve the original rng stream
  const halfW = W / 2;
  const cx = (t) => W / 2 + Math.sin(t * Math.PI) * 6 - t * 3;
  // rachis: pale yellow-green, 7 px at the base → 2 px at the tip
  const rg = ctx.createLinearGradient(0, H, 0, 0);
  rg.addColorStop(0, '#9aa855'); rg.addColorStop(1, '#c6d47c');
  ctx.fillStyle = rg;
  ctx.beginPath();
  const rs = 24;
  for (let i = 0; i <= rs; i++) {
    const t = i / rs, hw = lerp(3.5, 1.0, t);
    const X = cx(t) - hw, Y = H - t * H;
    if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
  }
  for (let i = rs; i >= 0; i--) {
    const t = i / rs, hw = lerp(3.5, 1.0, t);
    ctx.lineTo(cx(t) + hw, H - t * H);
  }
  ctx.closePath(); ctx.fill();

  const N = 58, t0 = 0.10, t1 = 0.98;
  for (let side = -1; side <= 1; side += 2) {
    for (let n = 0; n < N; n++) {
      const f = n / (N - 1);
      const t = t0 + f * (t1 - t0);
      const y = H - t * H;
      const x = cx(t);
      const idx = (n * 2 + (side > 0 ? 1 : 0)) % 104;
      const r1 = rnds[idx];
      const r2 = rnds[(idx + 37) % 104];
      const r3 = rnds[(idx + 71) % 104];
      const theta = (35 + r1 * 15) * Math.PI / 180;        // forward 35..50° toward the tip
      const reach = frondReach(t) * halfW;                 // horizontal reach: 45 % → 100 % → 25 %
      const L = reach / Math.cos(theta);                   // plateau leaflets reach the canvas edge
      const dx = side * Math.cos(theta), dy = -Math.sin(theta);
      const px = -dy, py = dx;
      const width = 11 + r2 * 4;                           // 11..15 px at the widest third
      const maxHalf = width * 0.5;
      const bend = (r3 - 0.5) * 10;                        // slight curve
      const bx = x + side * 1.5, by = y;
      const tcol = clamp01(0.27 + (r2 - 0.5) * 1.6);       // base mid-green #4f7f2e on average
      const cr = Math.round(lerp(60, 143, tcol));          // #3c6b24 → #8fae48
      const cg = Math.round(lerp(107, 174, tcol));
      const cb = Math.round(lerp(36, 72, tcol));
      drawFrondLeaflet(ctx, bx, by, dx, dy, px, py, L, maxHalf, bend,
        'rgb(' + cr + ',' + cg + ',' + cb + ')', 'rgb(190,198,96)', 'rgba(205,218,135,0.55)');
    }
  }
  const avg = averageOpaque(ctx, W, H, [80, 120, 55]);
  fillTransparent(ctx, W, H, avg);
  return texFromCanvas(canvas, renderer, { srgb: true, repeat: false });
}

/* ------------------------------------------------------------------ */
/* waterNormal 512 — directional ripple octaves                        */
/* ------------------------------------------------------------------ */
function makeWaterNormal(renderer, rng) {
  const S = 512;
  const h = new Float32Array(S * S);
  const waves = [];
  for (let i = 0; i < 8; i++) {
    waves.push({
      fx: Math.round((rng() - 0.5) * 8), fy: Math.round((rng() - 0.5) * 8),
      amp: 1 / (1 + i * 0.7), phase: rng() * Math.PI * 2,
    });
  }
  let maxAbs = 0.0001;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    for (const w of waves) v += Math.sin(2 * Math.PI * (w.fx * x / S + w.fy * y / S) + w.phase) * w.amp;
    h[y * S + x] = v; if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
  }
  const n = fbm(S, S, 64, 2, rng, 0.5);
  const inv = 1 / maxAbs;
  for (let i = 0; i < S * S; i++) h[i] = h[i] * inv * 0.5 + 0.5 + (n[i] - 0.5) * 0.3;
  return texFromCanvas(normalFromHeight(h, S, S, 0.6), renderer, { srgb: false });
}

/* ------------------------------------------------------------------ */
/* facades A/B/C 1024 = 4 floors x 4 bays                              */
/* ------------------------------------------------------------------ */
function makeFacade(renderer, rng, style) {
  const S = 1024, C = 256;
  const mapC = makeCanvas(S, S), roughC = makeCanvas(S, S), metalC = makeCanvas(S, S), emisC = makeCanvas(S, S);
  const mapImg = mapC.ctx.createImageData(S, S), roughImg = roughC.ctx.createImageData(S, S);
  const metalImg = metalC.ctx.createImageData(S, S), emisImg = emisC.ctx.createImageData(S, S);
  const md = mapImg.data, rd = roughImg.data, metd = metalImg.data, ed = emisImg.data;
  const seed = style === 'A' ? 1 : style === 'B' ? 2 : 3;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const cx = Math.floor(x / C), cy = Math.floor(y / C);
      const u = (x - cx * C) / C, v = (y - cy * C) / C;
      const r1 = hash2(cx, cy, seed * 13 + 1), r2 = hash2(cx, cy, seed * 13 + 2), r3 = hash2(cx, cy, seed * 13 + 3);
      const grain = (hash2(x, y, seed * 7 + 99) - 0.5) * 0.06;
      let r = 0, g = 0, b = 0, rough = 0.5, metal = 0, emr = 0, emg = 0, emb = 0;

      if (style === 'A') {
        const inGlass = u > 0.03 && u < 0.97 && v > 0.03 && v < 0.97;
        const mullV = Math.abs(u - 0.5) < 0.012 || Math.abs(u - 0.03) < 0.01 || Math.abs(u - 0.97) < 0.01;
        const mullH = Math.abs(v - 0.5) < 0.012 || Math.abs(v - 0.03) < 0.01 || Math.abs(v - 0.97) < 0.01;
        if (mullV || mullH) { r = 0.16; g = 0.17; b = 0.18; rough = 0.45; metal = 0.7; }
        else if (inGlass) {
          const tint = r1;
          const grad = 1 - v;
          r = 0.30 + tint * 0.07 + grad * 0.06;
          g = 0.42 + tint * 0.08 + grad * 0.07;
          b = 0.47 + tint * 0.08 + grad * 0.08;
          if (r2 < 0.4) { const s = Math.sin(u * 40 + r3 * 6) * 0.5 + 0.5; const k = 0.86 + s * 0.22; r *= k; g *= k; b *= k; }
          else if (r2 < 0.6) { const s = Math.sin(v * 60) * 0.5 + 0.5; const k = 0.82 + s * 0.28; r *= k; g *= k; b *= k; }
          rough = 0.08; metal = 0.75;
          if (r3 > 0.9) { emr = 0.25; emg = 0.15; emb = 0.06; }
        } else { r = 0.2; g = 0.22; b = 0.24; rough = 0.6; metal = 0.2; }
      } else if (style === 'B') {
        // continuous white balcony slabs, glass balustrade, full-width sliding doors
        const pw = 0.05 + hash2(cx, cy, seed * 13 + 9) * 0.035;   // dividing wall thickness
        const pier = u < pw || u > 1 - pw;
        if (v >= 0.925) {
          // projecting slab fascia, continuous across the whole facade
          const arris = v < 0.945 ? 1.0 : 0.93;
          r = 0.90 * arris; g = 0.885 * arris; b = 0.845 * arris;
          rough = 0.72; metal = 0;
        } else if (v < 0.085) {
          // soft shadow under the slab above, fading into the recess
          const sh = 0.60 + 0.40 * smoothstep01(0.0, 0.085, v);
          r = 0.86 * sh; g = 0.845 * sh; b = 0.80 * sh;
          rough = 0.8; metal = 0;
        } else if (pier) {
          const edge = Math.min(u / pw, (1 - u) / pw);
          const sh = 0.86 + 0.14 * smoothstep01(0.0, 1.0, edge);
          r = 0.88 * sh; g = 0.865 * sh; b = 0.82 * sh;
          rough = 0.8; metal = 0;
        } else {
          // full-width sliding glass doors behind, mid blue-grey (never near-black)
          const du = (u - pw) / (1 - 2 * pw);
          const panel = Math.min(2, Math.floor(du * 3));
          const pu = du * 3 - panel;
          const frame = pu < 0.014 || pu > 0.986 || v < 0.105 || v > 0.905;
          if (frame) {
            r = 0.30; g = 0.31; b = 0.32; rough = 0.35; metal = 0.8;
          } else {
            const tint = hash2(cx * 3 + panel, cy, seed * 13 + 5);
            const grad = 1 - (v - 0.105) / 0.80;
            r = 0.31 + tint * 0.06 + grad * 0.05;
            g = 0.43 + tint * 0.07 + grad * 0.06;
            b = 0.48 + tint * 0.07 + grad * 0.07;
            const refl = smoothstep01(0.6, 1.0, grad) * 0.08;
            r += refl * 0.5; g += refl * 0.8; b += refl;
            rough = 0.08; metal = 0.75;
            if (r3 > 0.92) { emr = 0.22; emg = 0.14; emb = 0.07; }
          }
          // balcony floor strip, seen through the balustrade
          if (v > 0.86) {
            const f = smoothstep01(0.86, 0.905, v);
            r = lerp(r, 0.66, f); g = lerp(g, 0.645, f); b = lerp(b, 0.60, f);
            rough = lerp(rough, 0.75, f); metal *= 1 - f;
          }
          // a few balconies carry plants and loungers (tiny blobs)
          if (r2 < 0.40) {
            const px = 0.16 + r1 * 0.68, py = 0.505, pr = 0.052 + r3 * 0.028;
            const dx = u - px, dy = (v - py) * 1.05;
            const dd = Math.sqrt(dx * dx + dy * dy);
            if (dd < pr) {
              const leaf = hash2(x, y, seed * 31 + 7);
              const sh = 0.75 + leaf * 0.5;
              const a = smoothstep01(pr, pr * 0.55, dd) * 0.95;
              r = lerp(r, 0.20 * sh, a); g = lerp(g, 0.36 * sh, a); b = lerp(b, 0.13 * sh, a);
              rough = lerp(rough, 0.55, a); metal *= 1 - a;
            }
            if (v > 0.575 && v < 0.635 && Math.abs(u - px) < 0.030) {
              r = 0.42; g = 0.30; b = 0.22; rough = 0.8; metal = 0;
            }
          }
          if (r3 < 0.32) {
            const lx = 0.20 + r1 * 0.50, lu = u - lx, lv = v - 0.72;
            if (lu > 0 && lu < 0.20 && lv > 0 && lv < 0.10) {
              const a = (lu < 0.008 || lv < 0.008) ? 0.55 : 0.85;
              r = lerp(r, 0.82, a); g = lerp(g, 0.80, a); b = lerp(b, 0.74, a);
              rough = 0.6; metal = 0;
            }
          }
          // semi-reflective pale blue-green glass balustrade
          if (v >= 0.575 && v < 0.60) {
            r = 0.78; g = 0.79; b = 0.80; rough = 0.25; metal = 0.9;
          } else if (v >= 0.60 && v < 0.905) {
            const t = (v - 0.60) / 0.305;
            const gr = 0.60 + 0.05 * Math.sin(t * 3.0 + r1 * 6.0);
            const gg = 0.76 + 0.04 * Math.sin(t * 2.0 + r2 * 6.0);
            const gb = 0.76 + 0.04 * Math.sin(t * 2.5 + r3 * 6.0);
            const a = 0.52;
            r = lerp(r, gr, a); g = lerp(g, gg, a); b = lerp(b, gb, a);
            rough = lerp(rough, 0.12, 0.8); metal = lerp(metal, 0.5, 0.8);
            const streak = 1 - smoothstep01(0.0, 0.05, Math.abs(t - 0.16));
            r += streak * 0.10; g += streak * 0.12; b += streak * 0.12;
          } else if (v >= 0.905) {
            r = 0.42; g = 0.44; b = 0.45; rough = 0.4; metal = 0.8;
          }
        }
      } else {
        // warm white render, tall floor-to-ceiling windows, slim bronze frames
        const winU0 = 0.16, winU1 = 0.84;      // 68 % of the bay width
        const winV0 = 0.17, winV1 = 0.89;      // 72 % of the floor height
        const fx = 0.012;                      // slim bronze frame (~3 px)
        if (v < 0.055) {
          // thin projecting floor slab line
          const arris = v < 0.018 ? 1.0 : 0.93;
          r = 0.93 * arris; g = 0.915 * arris; b = 0.875 * arris;
          rough = 0.7; metal = 0;
        } else if (u < winU0 || u > winU1 || v < winV0 || v > winV1) {
          // render wall with the soft shadow beneath the slab
          let sh = 1.0;
          if (v < 0.17) sh = 0.80 + 0.20 * smoothstep01(0.055, 0.17, v);
          const streak = (hash2(x, 3, seed * 17 + 3) - 0.5) * 0.03;
          r = (0.87 + streak) * sh; g = (0.845 + streak) * sh; b = (0.79 + streak) * sh;
          rough = 0.85; metal = 0;
        } else if (u < winU0 + fx || u > winU1 - fx || v < winV0 + fx || v > winV1 - fx || Math.abs(u - 0.5) < 0.006) {
          // slim bronze frame + one central mullion
          r = 0.40; g = 0.30; b = 0.19; rough = 0.32; metal = 0.85;
        } else {
          // recess shadow on the top and left inner edges (2-3 px gradient)
          const du = (u - winU0 - fx) * C, dv = (v - winV0 - fx) * C;
          const sh = (0.76 + 0.24 * smoothstep01(0.0, 3.0, dv)) * (0.82 + 0.18 * smoothstep01(0.0, 3.0, du));
          const tint = r1;                     // blue-grey → teal
          const grad = 1 - (v - winV0) / (winV1 - winV0);
          let gr = 0.33 + tint * 0.05 + grad * 0.05;
          let gg = 0.45 + tint * 0.07 + grad * 0.06;
          let gb = 0.50 + tint * 0.07 + grad * 0.07;
          let rgh = 0.08, met = 0.75;
          if (r2 < 0.34) {
            // a third of the windows have pale curtains behind the glass
            const fold = Math.sin(u * 90 + r3 * 6) * 0.5 + 0.5;
            const a = 0.72;
            gr = lerp(gr, 0.80 + fold * 0.06, a);
            gg = lerp(gg, 0.78 + fold * 0.06, a);
            gb = lerp(gb, 0.72 + fold * 0.06, a);
            rgh = 0.35; met = 0.25;
          }
          r = gr * sh; g = gg * sh; b = gb * sh;
          rough = rgh; metal = met;
          if (r3 > 0.9 && r2 >= 0.34) { emr = 0.26; emg = 0.17; emb = 0.08; }
        }
      }
      r = clamp01(r + grain); g = clamp01(g + grain); b = clamp01(b + grain);
      const o = (y * S + x) * 4;
      md[o] = r * 255; md[o + 1] = g * 255; md[o + 2] = b * 255; md[o + 3] = 255;
      rd[o] = rough * 255; rd[o + 1] = rough * 255; rd[o + 2] = rough * 255; rd[o + 3] = 255;
      metd[o] = metal * 255; metd[o + 1] = metal * 255; metd[o + 2] = metal * 255; metd[o + 3] = 255;
      ed[o] = emr * 255; ed[o + 1] = emg * 255; ed[o + 2] = emb * 255; ed[o + 3] = 255;
    }
  }
  mapC.ctx.putImageData(mapImg, 0, 0);
  roughC.ctx.putImageData(roughImg, 0, 0);
  metalC.ctx.putImageData(metalImg, 0, 0);
  emisC.ctx.putImageData(emisImg, 0, 0);
  return {
    map: texFromCanvas(mapC.canvas, renderer, { srgb: true }),
    rough: texFromCanvas(roughC.canvas, renderer, { srgb: false }),
    metal: texFromCanvas(metalC.canvas, renderer, { srgb: false }),
    emissive: texFromCanvas(emisC.canvas, renderer, { srgb: false }),
  };
}

/* ------------------------------------------------------------------ */
/* noise 256 RGBA tileable                                             */
/* ------------------------------------------------------------------ */
function makeNoise(renderer, rng) {
  const S = 256;
  const n1 = fbm(S, S, 8, 3, rng, 0.5);
  const n2 = fbm(S, S, 32, 2, rng, 0.5);
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let i = 0; i < S * S; i++) {
    const o = i * 4;
    d[o] = clamp01(n1[i]) * 255; d[o + 1] = clamp01(n2[i]) * 255;
    d[o + 2] = clamp01((n1[i] + n2[i]) * 0.5) * 255; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return texFromCanvas(canvas, renderer, { srgb: false });
}

/* ------------------------------------------------------------------ */
/* smoke 256 — soft billowy puff, white, alpha                         */
/* ------------------------------------------------------------------ */
function makeSmoke(renderer, rng) {
  const S = 256;
  const n = fbm(S, S, 6, 4, rng, 0.55);
  const n2 = fbm(S, S, 24, 2, rng, 0.5);
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const dx = (x - S / 2) / (S / 2), dy = (y - S / 2) / (S / 2);
    const dist = Math.sqrt(dx * dx + dy * dy);
    let a = Math.max(0, 1 - dist); a = a * a * (3 - 2 * a);
    const noise = n[i] * 0.7 + n2[i] * 0.3;
    a *= smoothstep01(0.1, 0.6, noise + a * 0.5);
    a *= 0.6 + noise * 0.6;
    a = clamp01(a);
    const o = i * 4;
    d[o] = 255; d[o + 1] = 255; d[o + 2] = 255; d[o + 3] = a * 255;
  }
  ctx.putImageData(img, 0, 0);
  return texFromCanvas(canvas, renderer, { srgb: true, repeat: false });
}

/* ------------------------------------------------------------------ */
/* glow radial                                                         */
/* ------------------------------------------------------------------ */
function makeGlow(renderer) {
  const S = 128;
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x - S / 2) / (S / 2), dy = (y - S / 2) / (S / 2);
    let a = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy)); a = a * a * a;
    const o = (y * S + x) * 4;
    d[o] = 255; d[o + 1] = 255; d[o + 2] = 255; d[o + 3] = a * 255;
  }
  ctx.putImageData(img, 0, 0);
  return texFromCanvas(canvas, renderer, { srgb: true, repeat: false });
}

/* ------------------------------------------------------------------ */
/* awning map — greyscale stripes so vertex colour tints               */
/* ------------------------------------------------------------------ */
function makeAwning(renderer, rng) {
  const S = 256, stripes = 8;
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const stripe = Math.floor(x / S * stripes) % 2;
    let v = stripe === 0 ? 1.0 : 0.55;
    v += (Math.sin(x * 0.8) * Math.sin(y * 0.8)) * 0.05 + (rng() - 0.5) * 0.03;
    v = clamp01(v);
    const o = (y * S + x) * 4;
    d[o] = v * 255; d[o + 1] = v * 255; d[o + 2] = v * 255; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: texFromCanvas(canvas, renderer, { srgb: true }) };
}

/* ------------------------------------------------------------------ */
/* brakeDisc 256 — drilled disc                                        */
/* ------------------------------------------------------------------ */
function makeBrakeDisc(renderer, rng) {
  const S = 256, cx = S / 2, cy = S / 2;
  const { canvas, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S); const d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = x - cx, dy = y - cy;
    const r = Math.sqrt(dx * dx + dy * dy) / (S / 2);
    const ang = Math.atan2(dy, dx);
    let v = 0.5;
    if (r < 0.95) {
      v = 0.45 + Math.sin(ang * 80) * 0.05 + (rng() - 0.5) * 0.05;
      const hx = Math.floor(x / 16), hy = Math.floor(y / 16);
      const hxOff = (hy % 2) * 8;
      const hdx = x - hx * 16 - hxOff - 8, hdy = y - hy * 16 - 8;
      if (hdx * hdx + hdy * hdy < 9 && r > 0.25 && r < 0.85) v = 0.1;
      if (r > 0.9) v = 0.3;
    } else { v = 0.0; }
    const o = (y * S + x) * 4;
    d[o] = v * 255; d[o + 1] = v * 255; d[o + 2] = v * 255; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return texFromCanvas(canvas, renderer, { srgb: true });
}

/* ------------------------------------------------------------------ */
/* tyre 512x128 — tread blocks / grooves                               */
/* ------------------------------------------------------------------ */
function makeTyre(renderer, rng) {
  const W = 512, H = 128;
  const h = new Float32Array(W * H);
  const { canvas, ctx } = makeCanvas(W, H);
  const img = ctx.createImageData(W, H); const d = img.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const u = x / W, v = y / H;
    let r = 0.08, g = 0.08, b = 0.08, height = 0.3;
    const groove = Math.abs(v - 0.35) < 0.02 || Math.abs(v - 0.5) < 0.02 || Math.abs(v - 0.65) < 0.02;
    const lat = (u * 24 % 1) < 0.08;
    if (groove || lat) { height = 0.0; r *= 0.5; g *= 0.5; b *= 0.5; }
    else { height = 0.6 + (rng() - 0.5) * 0.1; r = 0.10; g = 0.10; b = 0.10; }
    if (v < 0.1 || v > 0.9) { height = 0.2; r = 0.06; g = 0.06; b = 0.06; }
    h[i] = height;
    const o = i * 4;
    d[o] = r * 255; d[o + 1] = g * 255; d[o + 2] = b * 255; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const map = texFromCanvas(canvas, renderer, { srgb: true });
  map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.ClampToEdgeWrapping;
  const normal = texFromCanvas(normalFromHeight(h, W, H, 1.5), renderer, { srgb: false });
  normal.wrapS = THREE.RepeatWrapping; normal.wrapT = THREE.ClampToEdgeWrapping;
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* leaves 512x512 RGBA — dense glossy broad-leaf clump card            */
/* ------------------------------------------------------------------ */
function drawBroadLeaf(ctx, x, y, ang, L, Wd, hue, sat, lig) {
  const dx = Math.cos(ang), dy = Math.sin(ang);
  const px = -dy, py = dx;
  const bx = x - dx * L * 0.5, by = y - dy * L * 0.5;
  const tx = x + dx * L * 0.5, ty = y + dy * L * 0.5;
  const hw = Wd * 0.5;
  const c1x = x + px * hw * 2.05, c1y = y + py * hw * 2.05;
  const c2x = x - px * hw * 1.85, c2y = y - py * hw * 1.85;
  const g = ctx.createLinearGradient(x - px * hw, y - py * hw, x + px * hw, y + py * hw);
  g.addColorStop(0, 'hsl(' + hue + ',' + sat + '%,' + (lig - 7) + '%)');
  g.addColorStop(0.45, 'hsl(' + hue + ',' + sat + '%,' + (lig + 6) + '%)');
  g.addColorStop(1, 'hsl(' + hue + ',' + sat + '%,' + (lig - 4) + '%)');
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.quadraticCurveTo(c1x, c1y, tx, ty);
  ctx.quadraticCurveTo(c2x, c2y, bx, by);
  ctx.closePath();
  ctx.fillStyle = g; ctx.fill();
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty);
  ctx.strokeStyle = 'hsla(' + (hue + 8) + ',' + sat + '%,' + (lig + 15) + '%,0.7)';
  ctx.lineWidth = 1.0; ctx.stroke();
}
function foliageRadius(a) {
  return 170 + 20 * Math.sin(a * 3 + 1.2) + 14 * Math.sin(a * 5 + 0.4) + 8 * Math.sin(a * 7 + 2.1);
}
function drawFoliageClump(ctx, rng, count) {
  const S = 512, cx = S / 2, cy = S / 2;
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const rr = foliageRadius(a) * Math.sqrt(rng());
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    const ang = a + (rng() - 0.5) * 0.9;                 // radiate outward from the centre
    const L = 46 + rng() * 34;                           // 46..80 px
    const Wd = L * (0.40 + rng() * 0.10);
    const t = clamp01(0.20 + 0.55 * (rr / 190) + 0.20 * (1 - y / S) + (rng() - 0.5) * 0.18);
    const hue = 96 + (rng() - 0.5) * 20;
    const sat = 42 + rng() * 18;
    const lig = 20 + 34 * t;                             // darker inside, brighter outer top
    drawBroadLeaf(ctx, x, y, ang, L, Wd, hue, sat, lig);
  }
}
function makeLeaves(renderer) {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);
  const rng = mulberry32(90210);
  drawFoliageClump(ctx, rng, 175);
  const avg = averageOpaque(ctx, S, S, [70, 110, 45]);
  fillTransparent(ctx, S, S, avg);
  return texFromCanvas(canvas, renderer, { srgb: true, repeat: false });
}

/* ------------------------------------------------------------------ */
/* flowers 512x512 RGBA — foliage clump + vivid magenta blossoms       */
/* ------------------------------------------------------------------ */
function drawBlossom(ctx, x, y, r, rot, rng) {
  const baseR = 224 + rng() * 31;   // #e0218a → #ff5fb0
  const baseG = 33 + rng() * 62;
  const baseB = 138 + rng() * 38;
  for (let p = 0; p < 5; p++) {
    const a = rot + p * Math.PI * 2 / 5;
    const dx = Math.cos(a), dy = Math.sin(a);
    const tipX = x + dx * r, tipY = y + dy * r;
    const baseX = x + dx * r * 0.15, baseY = y + dy * r * 0.15;
    const g = ctx.createLinearGradient(baseX, baseY, tipX, tipY);
    g.addColorStop(0, 'rgb(' + Math.round(baseR * 0.72) + ',' + Math.round(baseG * 0.6) + ',' + Math.round(baseB * 0.75) + ')');
    g.addColorStop(1, 'rgb(' + Math.round(baseR) + ',' + Math.round(baseG) + ',' + Math.round(baseB) + ')');
    ctx.beginPath();
    ctx.ellipse(x + dx * r * 0.55, y + dy * r * 0.55, r * 0.52, r * 0.34, a, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill();
  }
  ctx.beginPath(); ctx.arc(x, y, r * 0.16, 0, Math.PI * 2);
  ctx.fillStyle = 'rgb(150,18,95)'; ctx.fill();
}
function makeFlowers(renderer) {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);
  const rng = mulberry32(90311);
  drawFoliageClump(ctx, rng, 175);
  const avg = averageOpaque(ctx, S, S, [70, 110, 45]);   // foliage green keeps the fringe clean
  for (let i = 0; i < 60; i++) {
    const a = rng() * Math.PI * 2;
    const rr = foliageRadius(a) * (0.30 + 0.70 * Math.sqrt(rng()));
    const x = 256 + Math.cos(a) * rr;
    const y = 256 + Math.sin(a) * rr;
    const r = 13 + rng() * 8;
    drawBlossom(ctx, x, y, r, rng() * Math.PI * 2, rng);
  }
  fillTransparent(ctx, S, S, avg);
  return texFromCanvas(canvas, renderer, { srgb: true, repeat: false });
}

/* ------------------------------------------------------------------ */
/* public                                                              */
/* ------------------------------------------------------------------ */
export function createTextures(renderer) {
  const rng = mulberry32(1337);
  const sign = createSigns(renderer);
  return {
    asphalt: makeAsphalt(renderer, rng),
    sidewalk: makeSidewalk(renderer, rng),
    pavers: makePavers(renderer, rng),
    sand: makeSand(renderer, rng),
    grass: makeGrass(renderer, rng),
    stucco: makeStucco(renderer, rng),
    concrete: makeConcrete(renderer, rng),
    bark: makeBark(renderer, rng),
    frond: makeFrond(renderer, rng),
    leaves: makeLeaves(renderer),
    flowers: makeFlowers(renderer),
    waterNormal: makeWaterNormal(renderer, rng),
    facadeA: makeFacade(renderer, rng, 'A'),
    facadeB: makeFacade(renderer, rng, 'B'),
    facadeC: makeFacade(renderer, rng, 'C'),
    noise: makeNoise(renderer, rng),
    smoke: makeSmoke(renderer, rng),
    glow: makeGlow(renderer),
    awning: makeAwning(renderer, rng),
    brakeDisc: makeBrakeDisc(renderer, rng),
    tyre: makeTyre(renderer, rng),
    sign,
  };
}
