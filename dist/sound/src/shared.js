// src/shared.js — skyline, bar palette and the three full-screen backdrops
// shared by scenes 3–7. Everything static is pre-rendered once in initShared();
// draw() only blits layers and rotates two of them, so it is a pure function of t.
import {
  W, H, CX, CY, TAU, C, clamp, lerp, smooth, mix, alpha,
  rng, hash, noise1, layer, star4, beat
} from './kit.js';

/* ------------------------------------------------------------------ the 48 bars */
export const N_BARS = 48;
export const BAR_W = 24;
export const barX = (i) => 40 * i + 20;

/** a building spike: full height on the centre bar, soft shoulders, gone by w+1.4 */
const tower = (i, c, h, w) => {
  const d = Math.abs(i - c);
  const k = 1 - smooth(w, w + 1.4, d);
  return h * (0.86 + 0.14 * k) * k;
};

/** believable skyline rhythm: slow clusters + block variation + two hero towers */
const SKY = (() => {
  const out = new Array(N_BARS);
  for (let i = 0; i < N_BARS; i++) {
    let h = 168
      + 70 * noise1(i * 0.23 + 3.1, 21)      // slow clusters
      + 46 * noise1(i * 0.62 + 11.7, 5)      // building blocks
      + 18 * noise1(i * 1.90 + 2.3, 13);     // fine detail
    const cl = smooth(0.55, 0.95, 0.5 + 0.5 * noise1(i * 0.21 + 5.0, 21));
    h = lerp(h, h * 1.18 + 22, cl);          // some clusters stand taller
    h = Math.max(h, tower(i, 30, 330, 0.62)); // the tall tower
    h = Math.max(h, tower(i, 12, 288, 0.55)); // the second tower
    h = Math.max(h, tower(i, 41, 244, 0.50));
    h = Math.max(h, tower(i, 21, 222, 0.50));
    const edge = 0.78 + 0.22 * smooth(0, 5, i) * smooth(0, 5, N_BARS - 1 - i);
    out[i] = Math.round(clamp(h * edge, 90, 330));
  }
  return out;
})();

/** half-height of bar i, 90..330 px */
export function skylineH(i) {
  return SKY[clamp(Math.round(i), 0, N_BARS - 1)];
}

/* ------------------------------------------------------------------ bar palette */
// a smooth walk through the six hues, one pass across the 48 bars
const WALK = [C.blue, C.sky, C.ivory, C.lilac, C.violet, C.silver];
const walkColor = (p) => {
  const n = WALK.length, i0 = Math.floor(p), f = p - i0;
  const a = WALK[((i0 % n) + n) % n], b = WALK[(((i0 + 1) % n) + n) % n];
  return mix(a, b, smooth(f));
};
const computeBarColor = (i) => {
  const p = i * 0.118 + 0.22 * noise1(i * 0.35 + 1.7, 9);
  const col = walkColor(p);
  const l = (hash(i * 7.31 + 0.5) - 0.5) * 0.22;   // neighbours differ a little in lightness
  return l >= 0 ? mix(col, C.cream, l) : mix(col, C.purple, -l);
};
const BAR_COLORS = Array.from({ length: N_BARS }, (_, i) => computeBarColor(i));
/** colour of bar i (cached for integers) */
export function barColor(i) {
  const k = Math.round(i);
  return (k === i && k >= 0 && k < N_BARS) ? BAR_COLORS[k] : computeBarColor(i);
}

/* ------------------------------------------------------------------ small helpers */
let built = false;
const ensure = () => { if (!built) initShared(); };

function grain(g, w, h, seed, n, cols, aMax = 0.06) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    g.globalAlpha = 0.015 + r() * aMax;
    g.fillStyle = cols[(r() * cols.length) | 0];
    g.fillRect(r() * w, r() * h, 1.5, 1.5);
  }
  g.globalAlpha = 1;
}

/** letter-spaced small print, aligned left / center / right */
function tracked(g, str, x, y, o = {}) {
  const { font = '500 20px Grotesk', fill = C.purple, spacing = 4, align = 'left' } = o;
  g.save();
  g.font = font; g.fillStyle = fill; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  const chars = [...str];
  const ws = chars.map((c) => g.measureText(c).width);
  let total = -spacing;
  for (const w of ws) total += w + spacing;
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  for (let i = 0; i < chars.length; i++) { g.fillText(chars[i], cx, y); cx += ws[i] + spacing; }
  g.restore();
}

/** frame, ticks, registration marks, crosses, edge copy and swatch dots */
function printDetails(g, o) {
  const line = alpha(o.line, o.la), txt = alpha(o.text, o.ta);
  g.save();
  g.strokeStyle = line; g.lineWidth = 2;
  g.strokeRect(44, 44, W - 88, H - 88);
  g.globalAlpha = 0.5; g.lineWidth = 1;
  g.strokeRect(58, 58, W - 116, H - 116);
  g.globalAlpha = 1;

  // ruler ticks on all four edges
  g.lineWidth = 1.5;
  for (let x = 100; x <= W - 100; x += 40) {
    const h = ((x - 100) / 40) % 5 === 0 ? 13 : 7;
    g.beginPath(); g.moveTo(x, 44); g.lineTo(x, 44 + h); g.moveTo(x, H - 44); g.lineTo(x, H - 44 - h); g.stroke();
  }
  for (let y = 100; y <= H - 100; y += 40) {
    const h = ((y - 100) / 40) % 5 === 0 ? 13 : 7;
    g.beginPath(); g.moveTo(44, y); g.lineTo(44 + h, y); g.moveTo(W - 44, y); g.lineTo(W - 44 - h, y); g.stroke();
  }
  // corner registration marks
  const rm = (x, y) => {
    g.beginPath(); g.arc(x, y, 13, 0, TAU);
    g.moveTo(x - 25, y); g.lineTo(x + 25, y); g.moveTo(x, y - 25); g.lineTo(x, y + 25); g.stroke();
  };
  rm(96, 96); rm(W - 96, 96); rm(96, H - 96); rm(W - 96, H - 96);
  // crosses at the mid-edges
  const cr = (x, y, s = 9) => {
    g.beginPath(); g.moveTo(x - s, y); g.lineTo(x + s, y); g.moveTo(x, y - s); g.lineTo(x, y + s); g.stroke();
  };
  cr(CX, 44); cr(CX, H - 44); cr(44, CY); cr(W - 44, CY);

  // small print
  const f1 = '700 22px Grotesk', f2 = '500 18px Grotesk', f3 = '500 15px Grotesk';
  tracked(g, 'THE ART OF SOUND', 150, 104, { font: f1, fill: txt, spacing: 6 });
  tracked(g, 'STEREO', W - 150, 104, { font: f1, fill: txt, spacing: 6, align: 'right' });
  tracked(g, 'TAS·001', CX, 104, { font: f2, fill: txt, spacing: 5, align: 'center' });
  tracked(g, '33 1/3 RPM', 150, H - 88, { font: f2, fill: txt, spacing: 5 });
  tracked(g, 'SIDE A', W - 150, H - 88, { font: f2, fill: txt, spacing: 5, align: 'right' });
  g.save(); g.translate(74, CY); g.rotate(-Math.PI / 2);
  tracked(g, o.left, 0, 0, { font: f3, fill: txt, spacing: 5, align: 'center' });
  g.restore();
  g.save(); g.translate(W - 74, CY); g.rotate(Math.PI / 2);
  tracked(g, o.right, 0, 0, { font: f3, fill: txt, spacing: 5, align: 'center' });
  g.restore();

  // swatch dots
  const y = H - 96, step = 26;
  for (let i = 0; i < WALK.length; i++) {
    const x = CX - (WALK.length - 1) * step / 2 + i * step;
    g.beginPath(); g.arc(x, y, 8, 0, TAU);
    g.fillStyle = WALK[i]; g.fill();
    g.lineWidth = 1.5; g.strokeStyle = line; g.stroke();
  }
  g.restore();
}

/* ------------------------------------------------------------------ layers */
let nightBase, nightGlow, starsA, starsB;
let ivoryBase, ivoryRays, ivoryRings, ivoryPrint;
let violetBase, violetRingsA, violetRingsB, violetPrint;

const SQ = 2300, HALF = SQ / 2;   // big square layers: the frame diagonal is 2203

function buildNight() {
  nightBase = layer(W, H, (g) => {
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0.000, C.night);
    grd.addColorStop(0.220, mix(C.night, C.ink, 0.75));
    grd.addColorStop(0.400, C.ink);
    grd.addColorStop(0.485, mix(C.ink, C.purple, 0.72));
    grd.addColorStop(0.500, mix(C.purple, C.violet, 0.25));   // horizon
    grd.addColorStop(0.515, mix(C.purple, C.ink, 0.55));      // mirrored, darker
    grd.addColorStop(0.640, mix(C.ink, C.night, 0.55));
    grd.addColorStop(0.830, mix(C.night, C.ink, 0.35));
    grd.addColorStop(1.000, C.night);
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    const v = g.createRadialGradient(CX, CY, 180, CX, CY, 1180);
    v.addColorStop(0, alpha(C.night, 0));
    v.addColorStop(1, alpha(C.night, 0.62));
    g.fillStyle = v; g.fillRect(0, 0, W, H);
    grain(g, W, H, 1974, 5200, [C.chrome, C.lilac, C.night], 0.05);
  });

  // horizon glow, kept in a short strip so the blit is cheap
  nightGlow = layer(W, 560, (g) => {
    const cy = 280;                       // local y of the horizon (540 - 260)
    g.save(); g.translate(CX, cy); g.scale(1, 0.26);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1150);
    gr.addColorStop(0.00, alpha(C.violet, 0.55));
    gr.addColorStop(0.35, alpha(C.blue, 0.22));
    gr.addColorStop(1.00, alpha(C.blue, 0));
    g.fillStyle = gr; g.fillRect(-1200, -1200, 2400, 2400);
    g.restore();
    const lg = g.createLinearGradient(0, cy - 14, 0, cy + 14);
    lg.addColorStop(0, alpha(C.lilac, 0));
    lg.addColorStop(0.5, alpha(C.lilac, 0.30));
    lg.addColorStop(1, alpha(C.lilac, 0));
    g.fillStyle = lg; g.fillRect(0, cy - 14, W, 28);
  });

  // ~140 tiny stars, split into a steady field and a twinkling field
  const r = rng(1968), a = [], b = [];
  for (let i = 0; i < 140; i++) {
    const up = i < 112;
    const x = r() * W;
    const y = up ? Math.pow(r(), 1.3) * 505 : 575 + Math.pow(r(), 0.85) * 490;
    const q = r();
    const rad = 0.7 + q * q * 2.1;
    const col = [C.ice, C.chrome, C.lilac, C.silver][(r() * 4) | 0];
    const al = up ? 0.30 + 0.55 * r() : 0.10 + 0.22 * r();
    (q > 0.93 ? b : a).push({ x, y, rad, col, al, spark: q > 0.965 });
  }
  const paint = (list) => layer(W, H, (g) => {
    for (const s of list) {
      if (s.spark) star4(g, s.x, s.y, s.rad * 3.4, alpha(s.col, s.al), 0.22, 0.3);
      else { g.fillStyle = alpha(s.col, s.al); g.beginPath(); g.arc(s.x, s.y, s.rad, 0, TAU); g.fill(); }
    }
  });
  starsA = paint(a); starsB = paint(b);
}

function buildIvory() {
  ivoryBase = layer(W, H, (g) => {
    const grd = g.createLinearGradient(0, 0, W, H);
    grd.addColorStop(0, C.cream);
    grd.addColorStop(0.45, C.ivory);
    grd.addColorStop(1, mix(C.ivory, C.sand, 0.35));
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    const v = g.createRadialGradient(CX, CY, 60, CX, CY, 1250);
    v.addColorStop(0, alpha(C.cream, 0.85));
    v.addColorStop(1, alpha(C.sand, 0.28));
    g.fillStyle = v; g.fillRect(0, 0, W, H);
    grain(g, W, H, 1970, 7000, [C.sand, C.cream], 0.05);
  });

  // sunburst rays, faded toward the rim so they stay subtle
  ivoryRays = layer(SQ, SQ, (g) => {
    const c = HALF;
    g.translate(c, c);
    const N = 48;
    for (let i = 0; i < N; i++) {
      const a0 = i / N * TAU, a1 = (i + 1) / N * TAU;
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 1160, a0, a1); g.closePath();
      g.fillStyle = (i % 2 === 0) ? alpha(C.cream, 0.90) : alpha(C.sand, 0.30);
      g.fill();
    }
    const halo = g.createRadialGradient(0, 0, 0, 0, 0, 760);
    halo.addColorStop(0, alpha(C.cream, 0.75));
    halo.addColorStop(1, alpha(C.cream, 0));
    g.fillStyle = halo; g.beginPath(); g.arc(0, 0, 760, 0, TAU); g.fill();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    const f = g.createRadialGradient(c, c, 0, c, c, c);
    f.addColorStop(0.00, alpha(C.chrome, 1));
    f.addColorStop(0.42, alpha(C.chrome, 1));
    f.addColorStop(0.78, alpha(C.chrome, 0.75));
    f.addColorStop(1.00, alpha(C.chrome, 0.18));
    g.fillStyle = f; g.fillRect(0, 0, SQ, SQ);
    g.globalCompositeOperation = 'source-over';
  });

  // concentric thin rings, a few dashed so the slow rotation reads
  ivoryRings = layer(SQ, SQ, (g) => {
    const c = HALF;
    g.translate(c, c);
    let k = 0;
    for (let r = 90; r <= 1140; r += 46, k++) {
      const dashed = k % 3 === 0;
      g.beginPath(); g.arc(0, 0, r, 0, TAU);
      g.lineWidth = dashed ? 2.2 : 1.2;
      g.strokeStyle = alpha(C.sand, dashed ? 0.55 : 0.32);
      g.setLineDash(dashed ? [10, 16] : []);
      g.stroke();
    }
    g.setLineDash([]);
    const accents = [C.blue, C.violet, C.lilac, C.sky];
    for (let i = 0; i < 10; i++) {
      const r = 140 + i * 96, a0 = i * 1.7, a1 = a0 + 0.5 + 0.9 * hash(i * 3.1);
      g.beginPath(); g.arc(0, 0, r, a0, a1);
      g.lineWidth = 3.5; g.strokeStyle = alpha(accents[i % 4], 0.30); g.stroke();
    }
    g.beginPath(); g.arc(0, 0, 1120, 0, TAU);
    g.lineWidth = 6; g.strokeStyle = alpha(C.purple, 0.18); g.stroke();
  });

  ivoryPrint = layer(W, H, (g) => printDetails(g, {
    line: C.purple, text: C.purple, la: 0.20, ta: 0.50,
    left: 'MOTION DESIGN · DAMIANONYX', right: 'FORTY FIVE SECONDS'
  }));
}

function buildViolet() {
  violetBase = layer(W, H, (g) => {
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, C.ink);
    grd.addColorStop(0.5, C.purple);
    grd.addColorStop(1, C.ink);
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    const v = g.createRadialGradient(CX, CY, 40, CX, CY, 1150);
    v.addColorStop(0.00, alpha(C.violet, 0.95));
    v.addColorStop(0.35, alpha(C.violet, 0.45));
    v.addColorStop(0.70, alpha(C.purple, 0.15));
    v.addColorStop(1.00, alpha(C.night, 0.55));
    g.fillStyle = v; g.fillRect(0, 0, W, H);
    grain(g, W, H, 1976, 4200, [C.lilac, C.violet, C.ink], 0.05);
  });

  violetRingsA = layer(SQ, SQ, (g) => {
    const c = HALF;
    g.translate(c, c);
    let k = 0;
    for (let r = 70; r <= 1140; r += 34, k++) {
      const dashed = k % 4 === 1;
      g.beginPath(); g.arc(0, 0, r, 0, TAU);
      g.lineWidth = dashed ? 1.8 : 1.0;
      g.strokeStyle = alpha(C.lilac, dashed ? 0.30 : 0.16);
      g.setLineDash(dashed ? [6, 20] : []);
      g.stroke();
    }
    g.setLineDash([]);
    const accents = [C.lilac, C.sky, C.silver, C.violet];
    for (let i = 0; i < 12; i++) {
      const r = 110 + i * 84, a0 = i * 2.399, a1 = a0 + 0.35 + 0.8 * hash(i * 5.7);
      g.beginPath(); g.arc(0, 0, r, a0, a1);
      g.lineWidth = 2.6; g.strokeStyle = alpha(accents[i % 4], 0.35); g.stroke();
    }
  });

  violetRingsB = layer(SQ, SQ, (g) => {
    const c = HALF;
    g.translate(c, c);
    for (let i = 0; i < 5; i++) {
      const r = 300 + i * 180;
      g.beginPath(); g.arc(0, 0, r, 0, TAU);
      g.lineWidth = 1.2; g.strokeStyle = alpha(C.silver, 0.14);
      g.setLineDash([2, 14]); g.stroke();
    }
    g.setLineDash([]);
    for (let i = 0; i < 6; i++) {
      const r = 200 + i * 150, a0 = i * 1.1 + 0.4;
      g.beginPath(); g.arc(0, 0, r, a0, a0 + 0.55);
      g.lineWidth = 10; g.strokeStyle = alpha(i % 2 ? C.lilac : C.blue, 0.18); g.stroke();
    }
    g.beginPath(); g.arc(0, 0, 1130, 0, TAU);
    g.lineWidth = 2; g.strokeStyle = alpha(C.silver, 0.20); g.stroke();
  });

  violetPrint = layer(W, H, (g) => printDetails(g, {
    line: C.lilac, text: C.lilac, la: 0.22, ta: 0.50,
    left: 'STUDIO SESSION · SIDE B', right: 'THE ART OF SOUND'
  }));
}

/** pre-render every static layer (call once, after fonts are ready) */
export function initShared() {
  if (built) return;
  built = true;
  buildNight();
  buildIvory();
  buildViolet();
}

/* ------------------------------------------------------------------ backdrops */
/** deep night sky, horizon at y = 540 (t = 15 .. 18.5) */
export function drawNight(ctx, t) {
  ensure();
  ctx.save();
  ctx.drawImage(nightBase, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.62 + 0.38 * beat(t, 4.5);
  ctx.drawImage(nightGlow, 0, 260);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 0.80 + 0.20 * Math.sin(t * 0.8);
  ctx.drawImage(starsA, 0, 0);
  ctx.globalAlpha = 0.30 + 0.70 * (0.5 + 0.5 * Math.sin(t * 2.1 + 0.7));
  ctx.drawImage(starsB, 0, 0);
  ctx.restore();
}

/** warm retro paper with a slow turning sunburst (t = 18.5 .. 24) */
export function drawIvory(ctx, t) {
  ensure();
  ctx.save();
  ctx.drawImage(ivoryBase, 0, 0);
  ctx.save(); ctx.translate(CX, CY); ctx.rotate(t * 0.055);
  ctx.drawImage(ivoryRays, -HALF, -HALF); ctx.restore();
  ctx.save(); ctx.translate(CX, CY); ctx.rotate(-t * 0.032);
  ctx.drawImage(ivoryRings, -HALF, -HALF); ctx.restore();
  ctx.drawImage(ivoryPrint, 0, 0);
  ctx.restore();
}

/** deep purple studio with a radial glow and slow thin rings (t = 24 .. 34) */
export function drawViolet(ctx, t) {
  ensure();
  ctx.save();
  ctx.drawImage(violetBase, 0, 0);
  ctx.save(); ctx.translate(CX, CY); ctx.rotate(-t * 0.028);
  ctx.drawImage(violetRingsA, -HALF, -HALF); ctx.restore();
  ctx.save(); ctx.translate(CX, CY); ctx.rotate(t * 0.045);
  ctx.globalAlpha = 0.80 + 0.20 * beat(t, 4);
  ctx.drawImage(violetRingsB, -HALF, -HALF); ctx.restore();
  ctx.drawImage(violetPrint, 0, 0);
  ctx.restore();
}
