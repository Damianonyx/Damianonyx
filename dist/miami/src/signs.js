import * as THREE from 'three';

/* =========================================================================
   MIAMI VELOCITY — procedural sign textures
   Every sign is painted with the 2D canvas API: typography, colour schemes,
   weathering (scratches + faint dirt) and layout are all hand-tuned.
   System font stacks only. No external assets, no real brands.
   ========================================================================= */

/* ----------------------------- tiny utils ----------------------------- */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* Draw text with manual letter-spacing (canvas letterSpacing is not universal). */
function drawSpaced(ctx, text, x, y, spacing = 0, align = 'center') {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  let total = 0;
  for (let i = 0; i < widths.length; i++) total += widths[i];
  total += spacing * Math.max(0, chars.length - 1);
  let cx = x;
  if (align === 'center') cx = x - total / 2;
  else if (align === 'right') cx = x - total;
  const prev = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cx, y);
    cx += widths[i] + spacing;
  }
  ctx.textAlign = prev;
}

/* Shrink a 900-weight font until `text` fits `maxWidth` (via measureText). */
function fitText(g, text, maxWidth, sizePx, fontTail) {
  let size = sizePx;
  g.font = `900 ${size}px ${fontTail}`;
  while (size > 8 && g.measureText(text).width > maxWidth) {
    size -= 2;
    g.font = `900 ${size}px ${fontTail}`;
  }
  return size;
}

/* Weathering: tiny scratches + faint dirt spots. */
function weather(ctx, w, h, rng, opts = {}) {
  const {
    scratches = 16, dirt = 8, alpha = 0.05,
    dirtColor = '60,40,20', scratchColor = '255,255,255',
  } = opts;
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = 0; i < scratches; i++) {
    const x = rng() * w, y = rng() * h;
    const len = 8 + rng() * 70;
    const ang = rng() * Math.PI * 2;
    ctx.strokeStyle = `rgba(${scratchColor},${(alpha * (0.4 + rng() * 0.8)).toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  for (let i = 0; i < dirt; i++) {
    const x = rng() * w, y = rng() * h;
    const r = 6 + rng() * 34;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${dirtColor},${(alpha * 0.9).toFixed(3)})`);
    g.addColorStop(1, `rgba(${dirtColor},0)`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/* ----------------------------- traffic signs ----------------------------- */

function drawSpeed50() {
  const w = 512, h = 640;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('speed50'));
  rr(ctx, 16, 16, w - 32, h - 32, 28);
  ctx.fillStyle = '#f8fafc'; ctx.fill();
  ctx.lineWidth = 14; ctx.strokeStyle = '#0f172a'; ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = "900 76px 'Arial Black', sans-serif";
  drawSpaced(ctx, 'SPEED', w / 2, 150, 4);
  drawSpaced(ctx, 'LIMIT', w / 2, 240, 4);
  ctx.font = "900 230px 'Arial Black', sans-serif";
  drawSpaced(ctx, '50', w / 2, 430, 2);
  weather(ctx, w, h, rng, { scratches: 20, dirt: 10, alpha: 0.05 });
  return c;
}

function drawOneway() {
  const w = 512, h = 256;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('oneway'));
  rr(ctx, 16, 16, w - 32, h - 32, 22);
  ctx.fillStyle = '#f8fafc'; ctx.fill();
  ctx.lineWidth = 12; ctx.strokeStyle = '#0f172a'; ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = "900 64px 'Arial Black', sans-serif";
  drawSpaced(ctx, 'ONE WAY', w / 2, 78, 3);
  ctx.beginPath();
  ctx.moveTo(90, 150); ctx.lineTo(300, 150); ctx.lineTo(300, 120);
  ctx.lineTo(430, 178); ctx.lineTo(300, 236); ctx.lineTo(300, 206);
  ctx.lineTo(90, 206); ctx.closePath(); ctx.fill();
  weather(ctx, w, h, rng, { scratches: 14, dirt: 6, alpha: 0.05 });
  return c;
}

function drawStop() {
  const w = 512, h = 512;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('stop'));
  const cx = w / 2, cy = h / 2, r = 232;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + i * Math.PI / 4;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#c8102e'; ctx.fill();
  ctx.lineWidth = 22; ctx.strokeStyle = '#ffffff'; ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const stopSize = fitText(ctx, 'STOP', w * 0.62 - 4 * 3, 170, "'Arial Black', sans-serif");
  ctx.font = `900 ${stopSize}px 'Arial Black', sans-serif`;
  drawSpaced(ctx, 'STOP', cx, cy + 10, 4);
  weather(ctx, w, h, rng, { scratches: 18, dirt: 8, alpha: 0.05 });
  return c;
}

function drawNoParking() {
  const w = 512, h = 512;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('noparking'));
  rr(ctx, 16, 16, w - 32, h - 32, 26);
  ctx.fillStyle = '#f8fafc'; ctx.fill();
  ctx.lineWidth = 14; ctx.strokeStyle = '#c8102e'; ctx.stroke();
  const cx = w / 2, cy = 200, r = 110;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = 22; ctx.strokeStyle = '#c8102e'; ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = "900 150px 'Arial Black', sans-serif";
  drawSpaced(ctx, 'P', cx, cy + 6, 0);
  ctx.strokeStyle = '#c8102e'; ctx.lineWidth = 22; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.7, cy - r * 0.7);
  ctx.lineTo(cx + r * 0.7, cy + r * 0.7);
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.font = "900 62px 'Arial Black', sans-serif";
  drawSpaced(ctx, 'NO PARKING', cx, 400, 2);
  weather(ctx, w, h, rng, { scratches: 16, dirt: 8, alpha: 0.05 });
  return c;
}

function drawCurve(left) {
  const w = 512, h = 256;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr(left ? 'curveLeft' : 'curveRight'));
  rr(ctx, 16, 16, w - 32, h - 32, 22);
  ctx.fillStyle = '#facc15'; ctx.fill();
  ctx.lineWidth = 14; ctx.strokeStyle = '#0f172a'; ctx.stroke();
  ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 46;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  if (left) {
    ctx.moveTo(360, 60); ctx.lineTo(180, 128); ctx.lineTo(360, 196);
  } else {
    ctx.moveTo(152, 60); ctx.lineTo(332, 128); ctx.lineTo(152, 196);
  }
  ctx.stroke();
  weather(ctx, w, h, rng, { scratches: 14, dirt: 6, alpha: 0.05 });
  return c;
}

function drawExit(title, subtitle, opts = {}) {
  const w = 1024, h = 256;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr(title));
  rr(ctx, 16, 16, w - 32, h - 32, 26);
  ctx.fillStyle = '#00703c'; ctx.fill();
  ctx.lineWidth = 12; ctx.strokeStyle = '#ffffff'; ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const ax = opts.arrowX ?? (w - 120);
  const ay = opts.arrowY ?? 88;
  const left = 48;
  const right = opts.arrow ? ax - 70 : w - 48;
  const areaW = right - left;
  const cx = left + areaW / 2;
  if (subtitle) {
    const tSize = fitText(ctx, title, areaW - 3 * (title.length - 1), 78, "'Arial Black', sans-serif");
    ctx.font = `900 ${tSize}px 'Arial Black', sans-serif`;
    drawSpaced(ctx, title, cx, 88, 3);
    const sSize = fitText(ctx, subtitle, areaW - 3 * (subtitle.length - 1), 66, "'Arial Black', sans-serif");
    ctx.font = `900 ${sSize}px 'Arial Black', sans-serif`;
    drawSpaced(ctx, subtitle, cx, 180, 3);
  } else {
    const tSize = fitText(ctx, title, areaW - 4 * (title.length - 1), 110, "'Arial Black', sans-serif");
    ctx.font = `900 ${tSize}px 'Arial Black', sans-serif`;
    drawSpaced(ctx, title, cx, h / 2, 4);
  }
  if (opts.arrow) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(ax, ay - 40); ctx.lineTo(ax + 28, ay); ctx.lineTo(ax + 12, ay);
    ctx.lineTo(ax + 12, ay + 40); ctx.lineTo(ax - 12, ay + 40); ctx.lineTo(ax - 12, ay);
    ctx.lineTo(ax - 28, ay); ctx.closePath(); ctx.fill();
  }
  weather(ctx, w, h, rng, { scratches: 20, dirt: 10, alpha: 0.04 });
  return c;
}

function drawRoadwork() {
  const w = 512, h = 512;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('roadwork'));
  const cx = w / 2, cy = h / 2, r = 232;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath();
  ctx.fillStyle = '#f97316'; ctx.fill();
  ctx.lineWidth = 16; ctx.strokeStyle = '#0f172a'; ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const rwSize = fitText(ctx, 'ROAD', w * 0.48 - 3 * 3, 96, "'Arial Black', sans-serif");
  ctx.font = `900 ${rwSize}px 'Arial Black', sans-serif`;
  drawSpaced(ctx, 'ROAD', cx, cy - 60, 3);
  drawSpaced(ctx, 'WORK', cx, cy + 60, 3);
  weather(ctx, w, h, rng, { scratches: 18, dirt: 8, alpha: 0.05 });
  return c;
}

/* ----------------------------- shop signs ----------------------------- */

const SHOPS = [
  { text: 'SURF SHACK', bg: ['#38bdf8', '#0369a1'], color: '#ffffff', accent: '#fef08a', font: "'Arial Black', sans-serif", size: 96, style: 'shadow', deco: 'wave', spacing: 3 },
  { text: 'CAFÉ CUBANO', bg: '#7c2d12', color: '#fef3c7', accent: '#ef4444', font: 'Georgia, serif', size: 88, style: 'italic', deco: 'stripe', spacing: 2 },
  { text: 'SOL RECORDS', bg: '#111111', color: '#ff2d95', accent: '#a855f7', font: "'Arial Black', sans-serif", size: 92, style: 'glow', deco: 'vinyl', spacing: 3 },
  { text: 'PALMA PHARMACY', bg: '#ecfdf5', color: '#065f46', accent: '#10b981', font: "'Trebuchet MS', sans-serif", size: 84, style: 'plain', deco: 'cross', spacing: 2 },
  { text: 'NEON DONUTS', bg: '#fdf2f8', color: '#be185d', accent: '#f472b6', font: "'Brush Script MT', cursive", size: 100, style: 'shadow', deco: 'donut', spacing: 1 },
  { text: 'VICE SNEAKERS', bg: '#1f2937', color: '#ffffff', accent: '#f97316', font: 'Impact, sans-serif', size: 96, style: 'italic', deco: 'bolt', spacing: 3 },
  { text: 'GELATO ROMA', bg: '#fffbeb', color: '#166534', accent: '#dc2626', font: 'Georgia, serif', size: 90, style: 'italic', deco: 'flag', spacing: 2 },
  { text: 'MARLIN DELI', bg: '#1e3a8a', color: '#fde047', accent: '#ffffff', font: "'Arial Black', sans-serif", size: 92, style: 'shadow', deco: 'fish', spacing: 3 },
  { text: 'CORAL BOOKS', bg: '#ea580c', color: '#fffbeb', accent: '#fbbf24', font: 'Georgia, serif', size: 90, style: 'plain', deco: 'book', spacing: 2 },
  { text: 'TIKI BAR', bg: '#134e4a', color: '#5eead4', accent: '#fb923c', font: "'Brush Script MT', cursive", size: 104, style: 'glow', deco: 'tiki', spacing: 1 },
  { text: 'EL PELICANO', bg: '#e0f2fe', color: '#0c4a6e', accent: '#0ea5e9', font: "'Arial Black', sans-serif", size: 88, style: 'shadow', deco: 'bird', spacing: 2 },
  { text: 'SUNSET VINYL', bg: ['#f97316', '#7c3aed'], color: '#ffffff', accent: '#fde047', font: 'Impact, sans-serif', size: 92, style: 'glow', deco: 'sun', spacing: 3 },
];

function drawWaveDeco(ctx, w, h, cfg) {
  ctx.save();
  ctx.strokeStyle = cfg.accent; ctx.lineWidth = 6; ctx.globalAlpha = 0.7; ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const y = h - 26 - i * 16;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const yy = y + Math.sin(x * 0.02 + i) * 6;
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawStripeDeco(ctx, w, h, cfg) {
  ctx.save();
  ctx.fillStyle = cfg.accent; ctx.globalAlpha = 0.85;
  ctx.fillRect(0, 0, w, 14);
  ctx.fillRect(0, h - 14, w, 14);
  ctx.fillStyle = '#ffffff'; ctx.globalAlpha = 0.5;
  ctx.fillRect(0, 14, w, 4);
  ctx.fillRect(0, h - 18, w, 4);
  ctx.restore();
}

function drawVinyl(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = '#111111';
  ctx.beginPath(); ctx.arc(cx, cy, s, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2;
  for (let r = s * 0.3; r < s * 0.9; r += 6) {
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.fillStyle = cfg.accent;
  ctx.beginPath(); ctx.arc(cx, cy, s * 0.28, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#111111';
  ctx.beginPath(); ctx.arc(cx, cy, s * 0.08, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawCross(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = cfg.accent;
  const t = s * 0.34;
  rr(ctx, cx - t / 2, cy - s, t, s * 2, t * 0.3); ctx.fill();
  rr(ctx, cx - s, cy - t / 2, s * 2, t, t * 0.3); ctx.fill();
  ctx.restore();
}

function drawDonut(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.strokeStyle = '#f472b6'; ctx.lineWidth = s * 0.5;
  ctx.beginPath(); ctx.arc(cx, cy, s * 0.55, 0, Math.PI * 2); ctx.stroke();
  const cols = ['#fde047', '#4ade80', '#60a5fa', '#f87171', '#c084fc'];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const r = s * 0.55;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    ctx.save(); ctx.translate(x, y); ctx.rotate(a + 0.5);
    ctx.fillStyle = cols[i % cols.length];
    ctx.fillRect(-4, -1.5, 8, 3);
    ctx.restore();
  }
  ctx.restore();
}

function drawBolt(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = cfg.accent;
  ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx + s * 0.15, cy - s);
  ctx.lineTo(cx - s * 0.45, cy + s * 0.1);
  ctx.lineTo(cx - s * 0.05, cy + s * 0.1);
  ctx.lineTo(cx - s * 0.2, cy + s);
  ctx.lineTo(cx + s * 0.45, cy - s * 0.1);
  ctx.lineTo(cx + s * 0.05, cy - s * 0.1);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}

function drawFlag(ctx, cx, cy, s, cfg) {
  ctx.save();
  const w = s * 1.3, h = s * 0.9;
  const x = cx - w / 2, y = cy - h / 2;
  ctx.fillStyle = '#16a34a'; ctx.fillRect(x, y, w / 3, h);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x + w / 3, y, w / 3, h);
  ctx.fillStyle = '#dc2626'; ctx.fillRect(x + (2 * w) / 3, y, w / 3, h);
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function drawFish(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = cfg.accent;
  ctx.strokeStyle = '#0c4a6e'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(cx, cy, s * 0.7, s * 0.4, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.6, cy); ctx.lineTo(cx - s * 1.0, cy - s * 0.4);
  ctx.lineTo(cx - s * 1.0, cy + s * 0.4); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(cx + s * 0.35, cy - s * 0.08, s * 0.1, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath(); ctx.arc(cx + s * 0.38, cy - s * 0.08, s * 0.05, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawBook(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = '#fffbeb'; ctx.strokeStyle = '#7c2d12'; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.6); ctx.lineTo(cx - s * 0.7, cy - s * 0.45);
  ctx.lineTo(cx - s * 0.7, cy + s * 0.55); ctx.lineTo(cx, cy + s * 0.4);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.6); ctx.lineTo(cx + s * 0.7, cy - s * 0.45);
  ctx.lineTo(cx + s * 0.7, cy + s * 0.55); ctx.lineTo(cx, cy + s * 0.4);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(124,45,18,0.4)'; ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    const y = cy - s * 0.2 + i * s * 0.2;
    ctx.beginPath(); ctx.moveTo(cx - s * 0.55, y); ctx.lineTo(cx - s * 0.1, y + 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + s * 0.1, y + 2); ctx.lineTo(cx + s * 0.55, y); ctx.stroke();
  }
  ctx.restore();
}

function drawTiki(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = cfg.accent; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
  rr(ctx, cx - s * 0.5, cy - s * 0.7, s, s * 1.4, s * 0.2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(cx - s * 0.2, cy - s * 0.25, s * 0.12, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + s * 0.2, cy - s * 0.25, s * 0.12, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath(); ctx.arc(cx - s * 0.2, cy - s * 0.25, s * 0.06, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + s * 0.2, cy - s * 0.25, s * 0.06, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.05); ctx.lineTo(cx - s * 0.08, cy + s * 0.15);
  ctx.lineTo(cx + s * 0.08, cy + s * 0.15); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#0f172a';
  rr(ctx, cx - s * 0.25, cy + s * 0.3, s * 0.5, s * 0.15, 3); ctx.fill();
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 4; i++) ctx.fillRect(cx - s * 0.2 + i * s * 0.12, cy + s * 0.32, s * 0.06, s * 0.1);
  ctx.restore();
}

function drawBird(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = cfg.accent; ctx.strokeStyle = '#0c4a6e'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.1, s * 0.55, s * 0.35, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx + s * 0.45, cy - s * 0.25, s * 0.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + s * 0.6, cy - s * 0.28); ctx.lineTo(cx + s * 0.95, cy - s * 0.15);
  ctx.lineTo(cx + s * 0.6, cy - s * 0.1); ctx.closePath();
  ctx.fillStyle = '#f97316'; ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#0c4a6e'; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.2, cy);
  ctx.quadraticCurveTo(cx + s * 0.1, cy - s * 0.3, cx + s * 0.3, cy + s * 0.1);
  ctx.stroke();
  ctx.restore();
}

function drawSun(ctx, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = cfg.accent;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * s * 0.5, cy + Math.sin(a) * s * 0.5);
    ctx.lineTo(cx + Math.cos(a - 0.12) * s * 0.9, cy + Math.sin(a - 0.12) * s * 0.9);
    ctx.lineTo(cx + Math.cos(a + 0.12) * s * 0.9, cy + Math.sin(a + 0.12) * s * 0.9);
    ctx.closePath(); ctx.fill();
  }
  ctx.beginPath(); ctx.arc(cx, cy, s * 0.45, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawShopDeco(ctx, w, h, cfg) {
  const cx = 100, cy = h / 2, s = 70;
  switch (cfg.deco) {
    case 'wave': drawWaveDeco(ctx, w, h, cfg); break;
    case 'stripe': drawStripeDeco(ctx, w, h, cfg); break;
    case 'vinyl': drawVinyl(ctx, cx, cy, s, cfg); break;
    case 'cross': drawCross(ctx, cx, cy, s, cfg); break;
    case 'donut': drawDonut(ctx, cx, cy, s, cfg); break;
    case 'bolt': drawBolt(ctx, cx, cy, s, cfg); break;
    case 'flag': drawFlag(ctx, cx, cy, s, cfg); break;
    case 'fish': drawFish(ctx, cx, cy, s, cfg); break;
    case 'book': drawBook(ctx, cx, cy, s, cfg); break;
    case 'tiki': drawTiki(ctx, cx, cy, s, cfg); break;
    case 'bird': drawBird(ctx, cx, cy, s, cfg); break;
    case 'sun': drawSun(ctx, cx, cy, s, cfg); break;
    default: break;
  }
}

function drawShop(index) {
  const cfg = SHOPS[index % SHOPS.length];
  const w = 1024, h = 192;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('shop' + index));
  if (Array.isArray(cfg.bg)) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, cfg.bg[0]); g.addColorStop(1, cfg.bg[1]);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = cfg.bg;
  }
  ctx.fillRect(0, 0, w, h);
  const sheen = ctx.createLinearGradient(0, 0, 0, h);
  sheen.addColorStop(0, 'rgba(255,255,255,0.18)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = sheen; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = cfg.accent; ctx.lineWidth = 6;
  rr(ctx, 8, 8, w - 16, h - 16, 14); ctx.stroke();
  drawShopDeco(ctx, w, h, cfg);
  const hasIcon = !['wave', 'stripe'].includes(cfg.deco);
  const textCx = hasIcon ? 180 + (w - 180 - 40) / 2 : w / 2;
  const availW = hasIcon ? (w - 180 - 40) : (w - 80);
  const spacing = cfg.spacing ?? 2;
  const fontStyle = cfg.style === 'italic' ? 'italic ' : '';
  const fitSize = fitText(ctx, cfg.text, availW - spacing * (cfg.text.length - 1), cfg.size, cfg.font);
  ctx.font = `${fontStyle}900 ${fitSize}px ${cfg.font}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = cfg.color;
  if (cfg.style === 'shadow') {
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 5;
  } else if (cfg.style === 'glow') {
    ctx.shadowColor = cfg.color; ctx.shadowBlur = 26;
  }
  drawSpaced(ctx, cfg.text, textCx, h / 2 + 2, cfg.spacing ?? 2);
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = cfg.accent; ctx.lineWidth = 5; ctx.lineCap = 'round';
  const uw = Math.min(420, w * 0.4);
  const uy = h / 2 + fitSize * 0.62;
  ctx.beginPath(); ctx.moveTo(textCx - uw / 2, uy); ctx.lineTo(textCx + uw / 2, uy); ctx.stroke();
  weather(ctx, w, h, rng, { scratches: 12, dirt: 6, alpha: 0.04 });
  return c;
}

/* ----------------------------- hotel signs ----------------------------- */

const HOTELS = [
  { text: 'THE FLAMINGO', font: "'Brush Script MT', cursive", size: 110, accent: '#ff6b9d', style: 'script' },
  { text: 'OCEANA', font: "'Arial Black', sans-serif", size: 120, accent: '#22d3ee', style: 'block' },
  { text: 'CORAL CREST', font: 'Georgia, serif', size: 100, accent: '#fb7185', style: 'serif' },
  { text: 'THE MARLIN', font: 'Impact, sans-serif', size: 110, accent: '#60a5fa', style: 'block' },
  { text: 'PALM ROYALE', font: "'Trebuchet MS', sans-serif", size: 100, accent: '#4ade80', style: 'elegant' },
  { text: 'SEABREEZE', font: "'Brush Script MT', cursive", size: 115, accent: '#2dd4bf', style: 'script' },
  { text: 'THE DELMAR', font: 'Georgia, serif', size: 105, accent: '#c084fc', style: 'italic' },
  { text: 'CAVALIER', font: 'Impact, sans-serif', size: 120, accent: '#fbbf24', style: 'block' },
];

function drawHotel(index) {
  const cfg = HOTELS[index % HOTELS.length];
  const w = 1024, h = 192;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('hotel' + index));
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const fontStyle = cfg.style === 'italic' ? 'italic ' : '';
  ctx.font = `${fontStyle}900 ${cfg.size}px ${cfg.font}`;
  ctx.shadowColor = cfg.accent; ctx.shadowBlur = 40;
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  drawSpaced(ctx, cfg.text, w / 2, h / 2, 3);
  ctx.shadowColor = 'rgba(255,255,255,0.95)'; ctx.shadowBlur = 22;
  ctx.fillStyle = '#ffffff';
  drawSpaced(ctx, cfg.text, w / 2, h / 2, 3);
  ctx.shadowBlur = 6;
  ctx.fillStyle = '#ffffff';
  drawSpaced(ctx, cfg.text, w / 2, h / 2, 3);
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
  if (cfg.style === 'script' || cfg.style === 'elegant') {
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    const uw = Math.min(500, w * 0.5);
    const uy = h / 2 + cfg.size * 0.6;
    ctx.beginPath(); ctx.moveTo(w / 2 - uw / 2, uy); ctx.lineTo(w / 2 + uw / 2, uy); ctx.stroke();
  }
  weather(ctx, w, h, rng, { scratches: 8, dirt: 4, alpha: 0.03, dirtColor: '255,255,255', scratchColor: '255,255,255' });
  return c;
}

/* ----------------------------- ad banners ----------------------------- */

const ADS = [
  { name: 'VELOCITY FUEL', tag: 'HIGH OCTANE', bg: ['#dc2626', '#7f1d1d'], color: '#ffffff', accent: '#fde047', font: 'Impact, sans-serif', logo: 'flame' },
  { name: 'SOLARA TYRES', tag: 'GRIP THE SUN', bg: ['#111111', '#000000'], color: '#facc15', accent: '#ffffff', font: "'Arial Black', sans-serif", logo: 'sun' },
  { name: 'OCEAN 8 RADIO', tag: '88.8 FM', bg: ['#0ea5e9', '#0c4a6e'], color: '#ffffff', accent: '#67e8f9', font: "'Trebuchet MS', sans-serif", logo: 'radio' },
  { name: 'TURBO COLA', tag: 'ICE COLD', bg: ['#dc2626', '#0f172a'], color: '#ffffff', accent: '#f87171', font: 'Impact, sans-serif', logo: 'cola' },
  { name: 'MAREA WATCHES', tag: 'PRECISION', bg: ['#1e3a8a', '#0f172a'], color: '#ffffff', accent: '#cbd5e1', font: 'Georgia, serif', logo: 'watch' },
  { name: 'PALMTECH', tag: 'FUTURE NOW', bg: ['#16a34a', '#052e16'], color: '#ffffff', accent: '#86efac', font: "'Arial Black', sans-serif", logo: 'palm' },
];

function drawAdLogo(ctx, type, cx, cy, s, cfg) {
  ctx.save();
  ctx.fillStyle = cfg.accent; ctx.strokeStyle = cfg.accent;
  ctx.lineWidth = 4; ctx.lineCap = 'round';
  switch (type) {
    case 'flame': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - s);
      ctx.bezierCurveTo(cx + s * 0.7, cy - s * 0.3, cx + s * 0.5, cy + s * 0.6, cx, cy + s);
      ctx.bezierCurveTo(cx - s * 0.5, cy + s * 0.6, cx - s * 0.7, cy - s * 0.3, cx, cy - s);
      ctx.fill();
      break;
    }
    case 'sun': {
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.5, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * s * 0.6, cy + Math.sin(a) * s * 0.6);
        ctx.lineTo(cx + Math.cos(a) * s, cy + Math.sin(a) * s);
        ctx.stroke();
      }
      break;
    }
    case 'radio': {
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2); ctx.fill();
      for (let i = 1; i <= 3; i++) {
        const r = s * 0.3 + i * s * 0.2;
        ctx.beginPath(); ctx.arc(cx, cy, r, -0.6, 0.6); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI - 0.6, Math.PI + 0.6); ctx.stroke();
      }
      break;
    }
    case 'cola': {
      rr(ctx, cx - s * 0.3, cy - s * 0.7, s * 0.6, s * 1.4, s * 0.2); ctx.fill();
      ctx.fillStyle = cfg.bg[0];
      ctx.fillRect(cx - s * 0.3, cy - s * 0.1, s * 0.6, s * 0.2);
      break;
    }
    case 'watch': {
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.7, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.55, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = cfg.bg[0]; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - s * 0.35); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + s * 0.25, cy + s * 0.1); ctx.stroke();
      break;
    }
    case 'palm': {
      ctx.beginPath();
      ctx.moveTo(cx, cy + s);
      ctx.quadraticCurveTo(cx - s * 0.1, cy, cx, cy - s * 0.3);
      ctx.stroke();
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i - 2) * 0.5;
        ctx.beginPath();
        ctx.moveTo(cx, cy - s * 0.3);
        ctx.quadraticCurveTo(
          cx + Math.cos(a) * s * 0.5, cy - s * 0.3 + Math.sin(a) * s * 0.5,
          cx + Math.cos(a) * s * 0.8, cy - s * 0.3 + Math.sin(a) * s * 0.8,
        );
        ctx.stroke();
      }
      break;
    }
    default: break;
  }
  ctx.restore();
}

function drawAd(index) {
  const cfg = ADS[index % ADS.length];
  const w = 1024, h = 128;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('ad' + index));
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, cfg.bg[0]); g.addColorStop(1, cfg.bg[1]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.save(); ctx.globalAlpha = 0.08; ctx.fillStyle = '#ffffff';
  for (let x = -h; x < w; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, 0); ctx.lineTo(x + 30, 0);
    ctx.lineTo(x + 30 - h, h); ctx.lineTo(x - h, h);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = cfg.accent; ctx.lineWidth = 4; ctx.strokeRect(4, 4, w - 8, h - 8);
  drawAdLogo(ctx, cfg.logo, 80, h / 2, 44, cfg);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = cfg.color;
  ctx.font = `900 54px ${cfg.font}`;
  drawSpaced(ctx, cfg.name, 150, 50, 2, 'left');
  ctx.fillStyle = cfg.accent;
  ctx.font = "700 24px 'Trebuchet MS', sans-serif";
  drawSpaced(ctx, cfg.tag, 152, 94, 3, 'left');
  ctx.save(); ctx.globalAlpha = 0.5; ctx.fillStyle = cfg.accent;
  for (let i = 0; i < 5; i++) ctx.fillRect(w - 120 + i * 18, 40, 8, 48);
  ctx.restore();
  weather(ctx, w, h, rng, { scratches: 10, dirt: 5, alpha: 0.04 });
  return c;
}

/* ----------------------------- finish gantry ----------------------------- */

function drawFinish() {
  const w = 1024, h = 256;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('finish'));
  ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, w, h);
  const cell = 16;
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      const inBand = y < 32 || y >= h - 32;
      if (inBand) {
        const odd = ((x / cell) | 0) + ((y / cell) | 0);
        ctx.fillStyle = (odd & 1) ? '#ffffff' : '#0f172a';
        ctx.fillRect(x, y, cell, cell);
      }
    }
  }
  ctx.fillStyle = '#fde047';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = "900 84px 'Arial Black', sans-serif";
  drawSpaced(ctx, 'MIAMI VELOCITY GP', w / 2, h / 2, 3);
  ctx.strokeStyle = '#fde047'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(80, h / 2 - 60); ctx.lineTo(w - 80, h / 2 - 60); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(80, h / 2 + 60); ctx.lineTo(w - 80, h / 2 + 60); ctx.stroke();
  weather(ctx, w, h, rng, { scratches: 14, dirt: 6, alpha: 0.04 });
  return c;
}

/* ----------------------------- murals ----------------------------- */

function drawFlamingo(ctx, x, y, s, color) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.ellipse(0, 0, 60, 40, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(40, -20);
  ctx.bezierCurveTo(80, -60, 60, -120, 90, -150);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(95, -155, 18, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.moveTo(108, -160); ctx.lineTo(130, -150); ctx.lineTo(108, -145);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(-10, 35); ctx.lineTo(-15, 110); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(15, 35); ctx.lineTo(20, 110); ctx.stroke();
  ctx.restore();
}

function drawLeaf(ctx, x, y, s, rot) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.beginPath(); ctx.ellipse(0, 0, s, s * 0.4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawMural0() {
  const w = 512, h = 512;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('mural0'));
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#fbcfe8'); g.addColorStop(1, '#f472b6');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.beginPath(); ctx.arc(400, 100, 80, 0, Math.PI * 2); ctx.fill();
  drawFlamingo(ctx, 180, 300, 1.0, '#be185d');
  drawFlamingo(ctx, 340, 340, 0.8, '#9d174d');
  ctx.fillStyle = 'rgba(22,163,74,0.5)';
  drawLeaf(ctx, 60, 420, 60, 0.5);
  drawLeaf(ctx, 450, 430, 70, -0.4);
  weather(ctx, w, h, rng, { scratches: 10, dirt: 6, alpha: 0.05 });
  return c;
}

function drawMural1() {
  const w = 512, h = 512;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('mural1'));
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#f97316'); g.addColorStop(1, '#fbbf24');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const cx = w / 2, cy = 200;
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a - 0.08) * 600, cy + Math.sin(a - 0.08) * 600);
    ctx.lineTo(cx + Math.cos(a + 0.08) * 600, cy + Math.sin(a + 0.08) * 600);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#fde047';
  ctx.beginPath(); ctx.arc(cx, cy, 90, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f97316';
  ctx.beginPath(); ctx.arc(cx, cy, 60, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(124,45,18,0.4)';
  ctx.fillRect(0, 400, w, 112);
  weather(ctx, w, h, rng, { scratches: 10, dirt: 6, alpha: 0.05 });
  return c;
}

function drawMural2() {
  const w = 512, h = 512;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('mural2'));
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0ea5e9'); g.addColorStop(1, '#0c4a6e');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const cols = ['#ffffff', '#67e8f9', '#0ea5e9', '#0369a1'];
  for (let i = 0; i < 5; i++) {
    const y = 120 + i * 80;
    ctx.fillStyle = cols[i % cols.length];
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= w; x += 8) {
      ctx.lineTo(x, y + Math.sin(x * 0.02 + i * 1.5) * 30);
    }
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  for (let i = 0; i < 20; i++) {
    const x = rng() * w, y = 100 + rng() * 300;
    ctx.beginPath(); ctx.arc(x, y, 3 + rng() * 6, 0, Math.PI * 2); ctx.fill();
  }
  weather(ctx, w, h, rng, { scratches: 10, dirt: 6, alpha: 0.05 });
  return c;
}

function drawMonstera(ctx, x, y, s, dark, light) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.moveTo(0, -120);
  ctx.bezierCurveTo(100, -120, 120, -20, 80, 60);
  ctx.bezierCurveTo(50, 120, -50, 120, -80, 60);
  ctx.bezierCurveTo(-120, -20, -100, -120, 0, -120);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = light; ctx.globalAlpha = 0.4;
  ctx.beginPath();
  ctx.moveTo(0, -90);
  ctx.bezierCurveTo(70, -90, 85, -15, 55, 45);
  ctx.bezierCurveTo(35, 90, -35, 90, -55, 45);
  ctx.bezierCurveTo(-85, -15, -70, -90, 0, -90);
  ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(5,46,22,0.8)';
  for (let i = 0; i < 4; i++) {
    const yy = -60 + i * 40;
    ctx.beginPath(); ctx.ellipse(-40, yy, 18, 8, 0.3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(40, yy, 18, 8, -0.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = light; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(0, -110); ctx.lineTo(0, 100); ctx.stroke();
  ctx.restore();
}

function drawMural3() {
  const w = 512, h = 512;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('mural3'));
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#16a34a'); g.addColorStop(1, '#052e16');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  drawMonstera(ctx, 160, 200, 1.0, '#15803d', '#22c55e');
  drawMonstera(ctx, 360, 320, 0.8, '#166534', '#4ade80');
  drawMonstera(ctx, 100, 400, 0.6, '#14532d', '#16a34a');
  weather(ctx, w, h, rng, { scratches: 10, dirt: 6, alpha: 0.05 });
  return c;
}

function drawMural(index) {
  switch (index % 4) {
    case 0: return drawMural0();
    case 1: return drawMural1();
    case 2: return drawMural2();
    default: return drawMural3();
  }
}

/* ----------------------------- license plate ----------------------------- */

function drawPlate() {
  const w = 256, h = 128;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  const rng = mulberry32(hashStr('plate'));
  rr(ctx, 6, 6, w - 12, h - 12, 12);
  ctx.fillStyle = '#f8fafc'; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = '#1e40af'; ctx.stroke();
  ctx.fillStyle = '#1e40af';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = "900 20px 'Arial Black', sans-serif";
  drawSpaced(ctx, 'FLORIDA', w / 2, 26, 2);
  ctx.font = "900 56px 'Arial Black', sans-serif";
  drawSpaced(ctx, 'VELO 7', w / 2, 68, 2);
  ctx.font = "700 14px 'Trebuchet MS', sans-serif";
  drawSpaced(ctx, 'SUNSHINE STATE', w / 2, 104, 1);
  weather(ctx, w, h, rng, { scratches: 8, dirt: 4, alpha: 0.04 });
  return c;
}

/* ----------------------------- fallback ----------------------------- */

function drawFallback(name) {
  const w = 512, h = 256;
  const c = makeCanvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = '#334155'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = "900 48px 'Arial Black', sans-serif";
  drawSpaced(ctx, name.toUpperCase(), w / 2, h / 2, 2);
  return c;
}

/* ============================== public API ============================== */

export function createSigns(renderer) {
  const cache = new Map();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const aniso = Math.min(8, maxAniso);

  function makeTexture(canvas) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = aniso;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  function sign(name) {
    if (cache.has(name)) return cache.get(name);
    let canvas;
    switch (name) {
      case 'speed50': canvas = drawSpeed50(); break;
      case 'oneway': canvas = drawOneway(); break;
      case 'stop': canvas = drawStop(); break;
      case 'noparking': canvas = drawNoParking(); break;
      case 'curveLeft': canvas = drawCurve(true); break;
      case 'curveRight': canvas = drawCurve(false); break;
      case 'exitBeach': canvas = drawExit('MIAMI BEACH', 'OCEAN DR', { arrow: true, arrowX: 900, arrowY: 88 }); break;
      case 'exitDowntown': canvas = drawExit('BISCAYNE BLVD', 'DOWNTOWN', {}); break;
      case 'exitCalle': canvas = drawExit('CALLE OCHO', null, { arrow: true, arrowX: 900, arrowY: 128 }); break;
      case 'roadwork': canvas = drawRoadwork(); break;
      case 'finish': canvas = drawFinish(); break;
      case 'plate': canvas = drawPlate(); break;
      default:
        if (name.startsWith('shop')) {
          canvas = drawShop(parseInt(name.slice(4), 10) || 0);
        } else if (name.startsWith('hotel')) {
          canvas = drawHotel(parseInt(name.slice(5), 10) || 0);
        } else if (name.startsWith('ad')) {
          canvas = drawAd(parseInt(name.slice(2), 10) || 0);
        } else if (name.startsWith('mural')) {
          canvas = drawMural(parseInt(name.slice(5), 10) || 0);
        } else {
          canvas = drawFallback(name);
        }
    }
    const tex = makeTexture(canvas);
    cache.set(name, tex);
    return tex;
  }

  return sign;
}
