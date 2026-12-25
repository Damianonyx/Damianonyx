import * as THREE from 'three';
import { rng } from './util.js';
import { NEON } from './paint-neon.js';
import { PAPER } from './paint-paper.js';
import { SCENES } from './paint-scenes.js';

const SIZE = 4096;
const GUT = 8;
const SMEAR = 4;

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// Skyline bottom-left packer. Returns placements, or null when the set does not fit.
function pack(entries, scale) {
  const items = entries.map((e) => ({
    e,
    w: Math.max(1, Math.round(e.w * scale)),
    h: Math.max(1, Math.round(e.h * scale)),
  }));
  items.sort((a, b) => (b.h - a.h) || (b.w - a.w));
  const sky = [{ x0: 0, x1: SIZE, y: 0 }];
  const out = [];
  for (const it of items) {
    const cw = it.w + GUT;
    const ch = it.h + GUT;
    let best = null;
    for (let i = 0; i < sky.length; i++) {
      const x = sky[i].x0;
      if (x + cw > SIZE) continue;
      let y = sky[i].y;
      for (let j = i; j < sky.length && sky[j].x0 < x + cw; j++) {
        if (sky[j].y > y) y = sky[j].y;
      }
      if (y + ch > SIZE) continue;
      if (!best || y < best.y || (y === best.y && x < best.x)) best = { x, y };
    }
    if (!best) return null;
    out.push({ e: it.e, x: best.x + GUT / 2, y: best.y + GUT / 2, w: it.w, h: it.h });
    const x0 = best.x, x1 = best.x + cw, top = best.y + ch;
    const ns = [];
    for (const s of sky) {
      if (s.x1 <= x0 || s.x0 >= x1) { ns.push(s); continue; }
      if (s.x0 < x0) ns.push({ x0: s.x0, x1: x0, y: s.y });
      ns.push({ x0: Math.max(s.x0, x0), x1: Math.min(s.x1, x1), y: top });
      if (s.x1 > x1) ns.push({ x0: x1, x1: s.x1, y: s.y });
    }
    ns.sort((a, b) => a.x0 - b.x0);
    sky.length = 0;
    for (const s of ns) {
      const last = sky[sky.length - 1];
      if (last && last.y === s.y && last.x1 === s.x0) last.x1 = s.x1;
      else sky.push({ x0: s.x0, x1: s.x1, y: s.y });
    }
  }
  return out;
}

// Largest common scale in [0.4, 1] that fits, by binary search.
function place(entries) {
  const full = pack(entries, 1);
  if (full) return full;
  let lo = 0.4, hi = 1, best = null;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) * 0.5;
    const q = pack(entries, mid);
    if (q) { best = q; lo = mid; } else hi = mid;
  }
  if (!best) best = pack(entries, 0.4) || [];
  return best;
}

export function buildAtlas() {
  const entries = [...NEON, ...PAPER, ...SCENES];
  const placed = place(entries);

  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext('2d');
  g.fillStyle = '#000000';
  g.fillRect(0, 0, SIZE, SIZE);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';

  for (const p of placed) {
    const e = p.e;
    g.save();
    g.translate(p.x, p.y);
    g.scale(p.w / e.w, p.h / e.h);
    g.beginPath();
    g.rect(0, 0, e.w, e.h);
    g.clip();
    try {
      e.draw(g, e.w, e.h, rng(hashStr(e.name)));
    } catch (err) {
      console.error(e.name, err);
    }
    g.restore();
  }

  // Smear border pixels into the gutter so mipmaps do not bleed.
  // Drawing a canvas onto itself snapshots the whole 4096^2 backing store per call,
  // so take ONE copy and read every smear source from it.
  const src = document.createElement('canvas');
  src.width = SIZE;
  src.height = SIZE;
  const srcG = src.getContext('2d');
  srcG.drawImage(canvas, 0, 0);
  for (const p of placed) {
    const x = Math.round(p.x), y = Math.round(p.y), w = Math.round(p.w), h = Math.round(p.h);
    g.drawImage(src, x, y, w, 1, x, y - SMEAR, w, SMEAR);
    g.drawImage(src, x, y + h - 1, w, 1, x, y + h, w, SMEAR);
    g.drawImage(src, x, y, 1, h, x - SMEAR, y, SMEAR, h);
    g.drawImage(src, x + w - 1, y, 1, h, x + w, y, SMEAR, h);
    g.drawImage(src, x, y, 1, 1, x - SMEAR, y - SMEAR, SMEAR, SMEAR);
    g.drawImage(src, x + w - 1, y, 1, 1, x + w, y - SMEAR, SMEAR, SMEAR);
    g.drawImage(src, x, y + h - 1, 1, 1, x - SMEAR, y + h, SMEAR, SMEAR);
    g.drawImage(src, x + w - 1, y + h - 1, 1, 1, x + w, y + h, SMEAR, SMEAR);
  }
  src.width = 0;
  src.height = 0;

  // linear mean colour per entry, sampled from a 512 downscale
  const small = document.createElement('canvas');
  small.width = 512;
  small.height = 512;
  const sg = small.getContext('2d', { willReadFrequently: true });
  sg.imageSmoothingEnabled = true;
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(canvas, 0, 0, SIZE, SIZE, 0, 0, 512, 512);
  const img = sg.getImageData(0, 0, 512, 512).data;
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  const rects = {};
  for (const p of placed) {
    const e = p.e;
    const sx0 = Math.max(0, Math.floor((p.x * 512) / SIZE));
    const sx1 = Math.min(512, Math.ceil(((p.x + p.w) * 512) / SIZE));
    const sy0 = Math.max(0, Math.floor((p.y * 512) / SIZE));
    const sy1 = Math.min(512, Math.ceil(((p.y + p.h) * 512) / SIZE));
    let rr = 0, gg = 0, bb = 0, n = 0;
    for (let yy = sy0; yy < sy1; yy++) {
      let idx = (yy * 512 + sx0) * 4;
      for (let xx = sx0; xx < sx1; xx++, idx += 4) {
        rr += lut[img[idx]];
        gg += lut[img[idx + 1]];
        bb += lut[img[idx + 2]];
        n++;
      }
    }
    rects[e.name] = {
      u0: p.x / SIZE,
      u1: (p.x + p.w) / SIZE,
      v1: 1 - p.y / SIZE,
      v0: 1 - (p.y + p.h) / SIZE,
      aspect: e.w / e.h,
      avg: n > 0 ? [rr / n, gg / n, bb / n] : [0, 0, 0],
    };
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.flipY = true;
  tex.needsUpdate = true;
  return { texture: tex, rects };
}

export async function loadFonts(base) {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  const defs = [
    ['NotoSansJP', '400', 'noto-sans-400.woff2'],
    ['NotoSansJP', '900', 'noto-sans-900.woff2'],
    ['NotoSerifJP', '900', 'noto-serif-900.woff2'],
    ['YujiBoku', '400', 'yuji-boku.woff2'],
    ['YuseiMagic', '400', 'yusei-magic.woff2'],
    ['DelaGothic', '400', 'dela-gothic.woff2'],
    ['DotGothic', '400', 'dotgothic.woff2'],
    ['ReggaeOne', '400', 'reggae.woff2'],
  ];
  const jobs = defs.map(([family, weight, file]) => {
    try {
      const ff = new FontFace(family, `url("${base}/${file}")`, { weight, style: 'normal' });
      return ff.load()
        .then((f) => { document.fonts.add(f); })
        .catch((e) => { console.warn('atlas: font failed', family, file, e); });
    } catch (e) {
      console.warn('atlas: font failed', family, file, e);
      return Promise.resolve();
    }
  });
  await Promise.allSettled(jobs);
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  } catch (e) { /* never throw */ }
}
