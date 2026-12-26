// src/s3-city.js — THE ART OF SOUND · scene 3 (10.0–16.0 s)
// Zoom through the vinyl into an illustrated night city by the water; the skyline
// becomes 48 audio bars at the hand-over. Pure function of t; all art pre-rendered.
import {
  W, H, CX, CY, TAU, BEAT, C, clamp, lerp, smooth, mix, alpha, rng, hash,
  seg, beat, layer, circle, ring, arcBand, star4, poly, halftone, roundRect, at
} from './kit.js';
import { N_BARS, barX, BAR_W, skylineH, barColor, drawNight } from './shared.js';
import { drawLabel, recordRot } from './vinyl.js';

const LW = 2400, BASE = CX - LW / 2;      // world -> screen offset (-240)
const MOON_X = 1220, MOON_Y = 345, MOON_R = 330;
const WATER_Y = 770;
const PAD_X = 26, PAD_T = 150, PAD_B = 10;

let S = null;                             // pre-rendered art + layout (built once)
const T = (n, t) => at('s3.' + n, t);

/* ================================================================== init */
export function init(env) {
  S = { buildings: [], bars: [], clouds: [] };
  buildSky();
  buildMoon();
  buildClouds();
  buildFarMid();
  buildBuildings();
  buildProps();
  buildQuay();
  buildBoat();
  buildStreaks();
  S.city = layer(W, H, () => {});
  S.cctx = S.city.getContext('2d');
}

/* ------------------------------------------------------------------ sky */
// posterised night -> ink -> purple -> blue-violet -> narrow blue/sky horizon glow
function skyColor(u) {
  if (u < 0.16) return mix(C.night, C.ink, u / 0.16);
  if (u < 0.34) return mix(C.ink, C.purple, (u - 0.16) / 0.18);
  if (u < 0.56) return mix(C.purple, mix(C.purple, C.blue, 0.40), (u - 0.34) / 0.22);
  if (u < 0.76) return mix(mix(C.purple, C.blue, 0.40), mix(C.blue, C.violet, 0.40), (u - 0.56) / 0.20);
  if (u < 0.90) return mix(mix(C.blue, C.violet, 0.40), C.blue, (u - 0.76) / 0.14);
  return mix(C.blue, C.sky, (u - 0.90) / 0.10);
}

function buildSky() {
  S.sky = layer(W, H, (g) => {
    // soft nebula haze blobs behind everything
    const nb = rng(41);
    for (let i = 0; i < 4; i++) {
      const x = nb() * W, y = 120 + nb() * 420, r = 300 + nb() * 420;
      const col = [C.violet, C.blue, C.purple, C.lilac][i % 4];
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, alpha(col, 0.10));
      gr.addColorStop(1, alpha(col, 0));
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // posterised bands: 16 tall + 5 narrow glow bands
    const heights = [];
    for (let i = 0; i < 16; i++) heights.push(44);
    heights.push(26, 20, 16, 12, 12);       // 704 .. 790
    const glow = [mix(C.blue, C.violet, 0.40), C.blue, mix(C.blue, C.sky, 0.5), C.sky, mix(C.sky, C.ice, 0.5)];
    let y = 0;
    for (let i = 0; i < heights.length; i++) {
      const h = heights[i];
      const col = i >= 16 ? glow[i - 16] : skyColor((i + 0.5) / 16 * 0.88);
      g.fillStyle = col;
      g.fillRect(0, y, W, h + 1);
      y += h;
    }
    g.fillStyle = mix(C.sky, C.ice, 0.5);
    g.fillRect(0, y, W, H - y);
    // horizon haze
    const hz = g.createLinearGradient(0, 640, 0, 790);
    hz.addColorStop(0, alpha(C.sky, 0));
    hz.addColorStop(1, alpha(C.ice, 0.16));
    g.fillStyle = hz; g.fillRect(0, 640, W, 150);
    // thin cirrus streaks
    g.strokeStyle = alpha(C.lilac, 0.16); g.lineWidth = 2;
    for (let i = 0; i < 7; i++) {
      const cy = 90 + i * 78 + hash(i * 3.1) * 30;
      const cx0 = hash(i * 7.7) * W * 0.7, cw = 260 + hash(i * 2.3) * 520;
      g.beginPath(); g.moveTo(cx0, cy); g.lineTo(cx0 + cw, cy - 4); g.stroke();
    }
    // print grain
    g.fillStyle = alpha(C.night, 0.05);
    for (let yy = 0; yy < H; yy += 5) g.fillRect(0, yy, W, 1);
    // stars
    const r = rng(99);
    for (let i = 0; i < 260; i++) {
      const x = r() * W, yy = r() * 690, s = 0.5 + r() * 1.5;
      const col = [C.ice, C.cream, C.silver, C.lilac][(r() * 4) | 0];
      g.fillStyle = alpha(col, 0.22 + r() * 0.6);
      g.beginPath(); g.arc(x, yy, s, 0, TAU); g.fill();
      if (r() > 0.94) star4(g, x, yy, 5 + r() * 6, alpha(C.ice, 0.8), 0.2, r() * TAU);
    }
    // two constellations
    const cons = [
      { x: 250, y: 200, s: 1.0, pts: [[0, 0], [70, -40], [150, -10], [210, -70], [280, -30], [330, -90]] },
      { x: 620, y: 120, s: 0.8, pts: [[0, 0], [60, 30], [130, 10], [180, 60], [250, 40], [300, 90], [360, 70]] }
    ];
    for (const c of cons) {
      g.strokeStyle = alpha(C.silver, 0.32); g.lineWidth = 1;
      g.beginPath();
      c.pts.forEach((p, i) => { const x = c.x + p[0] * c.s, yy = c.y + p[1] * c.s; i ? g.lineTo(x, yy) : g.moveTo(x, yy); });
      g.stroke();
      for (const p of c.pts) {
        const x = c.x + p[0] * c.s, yy = c.y + p[1] * c.s;
        circle(g, x, yy, 2.2, alpha(C.ice, 0.9));
        ring(g, x, yy, 5, 1, alpha(C.ice, 0.3));
      }
    }
  });
}

/* ------------------------------------------------------------------ moon */
function buildMoon() {
  const R = MOON_R, pad = 24, size = (R + pad) * 2;
  S.moon = layer(size, size, (g) => {
    const cx = R + pad, cy = R + pad;
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.clip();
    // bright lilac upper-left -> violet lower-right
    const gr = g.createRadialGradient(cx - R * 0.40, cy - R * 0.44, R * 0.04, cx + R * 0.10, cy + R * 0.10, R * 1.25);
    gr.addColorStop(0.00, mix(C.cream, C.lilac, 0.30));
    gr.addColorStop(0.28, C.lilac);
    gr.addColorStop(0.62, mix(C.lilac, C.violet, 0.55));
    gr.addColorStop(1.00, mix(C.violet, C.purple, 0.35));
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
    // maria: soft large patches
    const r = rng(17);
    for (let i = 0; i < 6; i++) {
      const a = r() * TAU, d = r() * R * 0.6;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d, rr = R * (0.18 + r() * 0.22);
      const mg = g.createRadialGradient(x, y, 0, x, y, rr);
      mg.addColorStop(0, alpha(mix(C.violet, C.purple, 0.5), 0.30));
      mg.addColorStop(1, alpha(C.violet, 0));
      g.fillStyle = mg; g.beginPath(); g.arc(x, y, rr, 0, TAU); g.fill();
    }
    // craters with clear rims
    for (let i = 0; i < 14; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * R * 0.82;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      const cr = 10 + r() * 30, sq = 0.72 + r() * 0.28, rot = a * 0.5;
      g.fillStyle = alpha(mix(C.violet, C.night, 0.42), 0.55);
      g.beginPath(); g.ellipse(x, y, cr, cr * sq, rot, 0, TAU); g.fill();
      g.fillStyle = alpha(mix(C.lilac, C.cream, 0.3), 0.25);
      g.beginPath(); g.ellipse(x - cr * 0.15, y - cr * 0.15, cr * 0.6, cr * sq * 0.6, rot, 0, TAU); g.fill();
      g.strokeStyle = alpha(mix(C.ice, C.cream, 0.4), 0.85); g.lineWidth = 2.4;
      g.beginPath(); g.ellipse(x, y, cr, cr * sq, rot, Math.PI * 0.75, Math.PI * 1.85); g.stroke();
      g.strokeStyle = alpha(C.purple, 0.5); g.lineWidth = 2;
      g.beginPath(); g.ellipse(x, y, cr, cr * sq, rot, Math.PI * 1.85, Math.PI * 2.75); g.stroke();
    }
    // bold halftone terminator (lower-right)
    halftone(g, cx - R, cy - R, R * 2, R * 2, 12, (u, v) => {
      const dx = u - 0.5, dy = v - 0.5;
      if (dx * dx + dy * dy > 0.25) return 0;
      return smooth(0.02, 0.46, dx * 0.85 + dy * 0.75) * 5.4;
    }, alpha(C.night, 0.42), 0.5);
    g.restore();
    // ice rim light, upper-left
    g.strokeStyle = alpha(mix(C.ice, C.cream, 0.5), 0.9); g.lineWidth = 3.5;
    g.beginPath(); g.arc(cx, cy, R - 2, Math.PI * 0.78, Math.PI * 1.62); g.stroke();
    g.strokeStyle = alpha(C.ice, 0.30); g.lineWidth = 9;
    g.beginPath(); g.arc(cx, cy, R - 7, Math.PI * 0.86, Math.PI * 1.48); g.stroke();
  });
  S.moonSize = size; S.moonPad = pad;
  // soft wide glow sprite (violet / lilac)
  S.moonGlow = layer(768, 768, (g) => {
    const c = 384;
    const gr = g.createRadialGradient(c, c, 0, c, c, 384);
    gr.addColorStop(0.00, alpha(C.lilac, 0.50));
    gr.addColorStop(0.22, alpha(C.lilac, 0.30));
    gr.addColorStop(0.45, alpha(C.violet, 0.18));
    gr.addColorStop(0.72, alpha(C.purple, 0.08));
    gr.addColorStop(1.00, alpha(C.night, 0));
    g.fillStyle = gr; g.fillRect(0, 0, 768, 768);
  });
}

/* ------------------------------------------------------------------ clouds */
function makeCloudBumps(w, h, r) {
  const n = 5 + ((r() * 3) | 0);            // 5..7
  const bumps = [];
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const br = h * (0.30 + r() * 0.22) * (0.55 + 0.45 * Math.sin(Math.PI * u)) + h * 0.10;
    bumps.push({ x: w * (0.06 + 0.88 * u) + (r() - 0.5) * w * 0.05, r: br, y: h * 0.55 - br * 0.35 });
  }
  return bumps;
}
// union path: flat bottom at y=h, bumpy top (nonzero fill unions the subpaths)
function cloudPath(g, w, h, bumps) {
  g.beginPath();
  const x0 = w * 0.02, x1 = w * 0.98, y1 = h, rr = h * 0.23, y0 = h - rr * 2;   // pill-shaped base
  g.moveTo(x0 + rr, y0); g.lineTo(x1 - rr, y0); g.arc(x1 - rr, y0 + rr, rr, -Math.PI / 2, Math.PI / 2);
  g.lineTo(x0 + rr, y1); g.arc(x0 + rr, y0 + rr, rr, Math.PI / 2, Math.PI * 1.5); g.closePath();
  for (const b of bumps) { g.moveTo(b.x + b.r, b.y); g.arc(b.x, b.y, b.r, 0, TAU); }
}

function buildClouds() {
  const CFG = [
    { w: 520, y: 140, x0: 180,  sp: 26, front: 0 },
    { w: 340, y: 290, x0: 1120, sp: 34, front: 1 },
    { w: 620, y: 80,  x0: 640,  sp: 18, front: 0 },
    { w: 260, y: 400, x0: 900,  sp: 44, front: 1 },
    { w: 430, y: 220, x0: -120, sp: 30, front: 0 },
    { w: 300, y: 340, x0: 1330, sp: 22, front: 1 },
    { w: 480, y: 170, x0: 1780, sp: 28, front: 0 }
  ];
  const r = rng(31);
  for (const c of CFG) {
    const h = Math.round(c.w * 0.30), pad = 14;
    const bumps = makeCloudBumps(c.w, h, r);
    const img = layer(c.w + pad * 2, h + pad * 2, (g) => {
      g.translate(pad, pad);
      // silver top edge: same union, offset, behind the body
      g.save(); g.translate(-3, -5);
      cloudPath(g, c.w, h, bumps); g.fillStyle = C.silver; g.fill();
      g.restore();
      // body, two-tone purple / violet
      cloudPath(g, c.w, h, bumps); g.fillStyle = mix(C.purple, C.violet, 0.25); g.fill();
      g.save();
      cloudPath(g, c.w, h, bumps); g.clip();
      g.fillStyle = mix(C.purple, C.violet, 0.70); g.fillRect(0, h * 0.55, c.w, h * 0.45);
      g.fillStyle = alpha(mix(C.lilac, C.silver, 0.4), 0.35); g.fillRect(0, 0, c.w, h * 0.30);
      // pill-shaped cut-in stripes at the lower edge
      g.globalCompositeOperation = 'destination-out';
      for (let s = 0; s < 3; s++) {
        const sy = h * (0.66 + s * 0.11);
        roundRect(g, c.w * (0.10 + 0.12 * s), sy, c.w * (0.55 - 0.10 * s), h * 0.055, h * 0.03);
        g.fill();
      }
      g.restore();
    });
    S.clouds.push({ img, w: c.w + pad * 2, h: h + pad * 2, x0: c.x0, y0: c.y, speed: c.sp, front: !!c.front });
  }
}

/* ------------------------------------------------------------------ far / mid skyline */
function moonDip(wx) {
  return smooth(960, 1120, wx) * (1 - smooth(1800, 1960, wx));
}
function buildFarMid() {
  // far: hazy sky-blue / lilac, low contrast
  S.far = layer(LW, 420, (g) => {
    const r = rng(5);
    const col = mix(C.sky, C.lilac, 0.45);
    let x = 0;
    while (x < LW) {
      const w = 50 + r() * 110;
      const h = (80 + r() * 170) * (1 - 0.55 * moonDip(x + w / 2));
      g.fillStyle = alpha(col, 0.40);
      g.fillRect(x, 420 - h, w, h);
      if (r() > 0.72) g.fillRect(x + w * 0.3, 420 - h - 16, w * 0.4, 16);
      x += w + 4 + r() * 12;
    }
    halftone(g, 0, 120, LW, 300, 11, (u, v) => 1.6 + v * 1.6, alpha(C.purple, 0.22), 0);
    // horizon haze lightens the base
    const hz = g.createLinearGradient(0, 300, 0, 420);
    hz.addColorStop(0, alpha(mix(C.sky, C.ice, 0.4), 0));
    hz.addColorStop(1, alpha(mix(C.sky, C.ice, 0.4), 0.30));
    g.fillStyle = hz; g.fillRect(0, 300, LW, 120);
  });
  // mid: blue-violet silhouettes with small cool windows
  S.mid = layer(LW, 560, (g) => {
    const r = rng(6);
    const col = mix(C.purple, C.blue, 0.42);
    const col2 = mix(C.violet, C.blue, 0.35);
    let x = 0;
    while (x < LW) {
      const w = 70 + r() * 130;
      const h = (130 + r() * 240) * (1 - 0.50 * moonDip(x + w / 2));
      g.fillStyle = col;
      g.fillRect(x, 560 - h, w, h);
      g.fillStyle = alpha(col2, 0.85);
      g.fillRect(x + w - 7, 560 - h, 7, h);
      g.fillStyle = alpha(mix(C.sky, C.ice, 0.4), 0.35);
      for (let wy = 560 - h + 12; wy < 545; wy += 20)
        for (let wx = x + 7; wx < x + w - 9; wx += 15)
          if (hash(wx * 0.13 + wy * 0.7) > 0.60) g.fillRect(wx, wy, 4, 6);
      x += w + 6 + r() * 16;
    }
  });
}

/* ------------------------------------------------------------------ front buildings */
// x, w, h, type, bars-owned  (left third tall · moon zone low · far right mid)
const LAYOUT = [
  [150, 410, 1, 3], [165, 470, 20, 4], [90, 340, 3, 3], [130, 405, 0, 3],
  [85, 315, 13, 2], [115, 275, 12, 3], [120, 235, 8, 3], [62, 200, 14, 1],
  [100, 165, 5, 3], [130, 180, 9, 3], [90, 150, 11, 3], [115, 225, 2, 3],
  [80, 175, 4, 2], [140, 300, 0, 3], [100, 340, 6, 3], [110, 280, 3, 3],
  [100, 320, 1, 3]
];
const TOP_EX = [95, 70, 20, 30, 80, 85, 120, 20, 20, 95, 40, 70, 20, 55, 135, 40, 0, 0, 0, 0, 150];
const WINPAL = [C.cream, C.ivory, C.cream, C.sand, C.ivory, C.cream, C.sky, C.ice, C.sand, C.cream];
const winColor = (v) => WINPAL[Math.floor(v * WINPAL.length) % WINPAL.length];

function buildBuildings() {
  const bodies = [C.ink, C.night, C.purple];
  let x = 200;
  for (let k = 0; k < LAYOUT.length; k++) {
    const [bw, bh, type, n] = LAYOUT[k];
    const body = bodies[k % 3];
    const seed = k + 1;
    const cw = Math.ceil(bw + PAD_X * 2), ch = Math.ceil(bh + PAD_T + PAD_B);
    const b = { w: bw, h: bh, type, seed, body, x, bw, bh, n, cx: x + bw / 2, k };
    const paint = (group) => layer(cw, ch, (g) => { g.translate(PAD_X, PAD_T); paintBuilding(g, b, group); });
    b.img = paint(0);
    b.l1 = paint(1); b.l2 = paint(2); b.l3 = paint(3);
    b.ax = PAD_X + bw / 2; b.ay = PAD_T + bh;
    b.cw = cw; b.ch = ch; b.fullH = PAD_T + bh;
    b.topExtra = TOP_EX[type] || 40;
    // pre-rendered blurred copy of the lit windows -> soft glow
    b.glow = layer(cw, ch, (g) => {
      g.filter = 'blur(7px)';
      g.drawImage(b.l1, 0, 0); g.drawImage(b.l2, 0, 0); g.drawImage(b.l3, 0, 0);
      g.filter = 'none';
    });
    if (type === 4) {
      const sr = Math.min(bw * 0.42, 46), sz = (sr + 8) * 2;
      b.spinR = sr; b.spinSize = sz;
      b.spin = layer(sz, sz, (g) => {
        g.translate(sz / 2, sz / 2);
        circle(g, 0, 0, sr * 0.32, C.violet);
        circle(g, 0, 0, sr * 0.10, C.cream);
        g.font = '700 9px Grotesk, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = C.cream;
        g.fillText('ART OF', 0, -sr * 0.19); g.fillText('SOUND', 0, sr * 0.19);
        g.strokeStyle = alpha(C.ice, 0.7); g.lineWidth = 2;
        g.beginPath(); g.arc(0, 0, sr * 0.72, -0.6, 0.5); g.stroke();
        g.strokeStyle = alpha(C.silver, 0.35); g.lineWidth = 1.5;
        g.beginPath(); g.arc(0, 0, sr * 0.90, 2.2, 2.9); g.stroke();
      });
    }
    S.buildings.push(b);
    for (let c = 0; c < n; c++) S.bars.push({ i: S.bars.length, b: k, col: c, count: n });
    x += bw + 20;
  }
}

function bodyPath(g, b) {
  const { w, h, type } = b;
  g.beginPath();
  if (type === 0) {                       // art-deco stepped tower
    g.moveTo(0, h); g.lineTo(0, h * 0.5); g.lineTo(w * 0.16, h * 0.5);
    g.lineTo(w * 0.16, h * 0.26); g.lineTo(w * 0.34, h * 0.26);
    g.lineTo(w * 0.34, 0); g.lineTo(w * 0.66, 0);
    g.lineTo(w * 0.66, h * 0.26); g.lineTo(w * 0.84, h * 0.26);
    g.lineTo(w * 0.84, h * 0.5); g.lineTo(w, h * 0.5); g.lineTo(w, h);
  } else if (type === 7) {                // sawtooth roof
    g.moveTo(0, h); g.lineTo(0, h * 0.32);
    for (let i = 0; i < 4; i++) {
      const x0 = (w * i) / 4;
      g.lineTo(x0 + w * 0.12, h * 0.06); g.lineTo(x0 + w * 0.25, h * 0.32);
    }
    g.lineTo(w, h * 0.32); g.lineTo(w, h);
  } else if (type === 10) {               // stepped ziggurat
    g.moveTo(0, h); g.lineTo(0, h * 0.62); g.lineTo(w * 0.14, h * 0.62);
    g.lineTo(w * 0.14, h * 0.4); g.lineTo(w * 0.3, h * 0.4);
    g.lineTo(w * 0.3, h * 0.18); g.lineTo(w * 0.44, h * 0.18);
    g.lineTo(w * 0.44, 0); g.lineTo(w * 0.56, 0);
    g.lineTo(w * 0.56, h * 0.18); g.lineTo(w * 0.7, h * 0.18);
    g.lineTo(w * 0.7, h * 0.4); g.lineTo(w * 0.86, h * 0.4);
    g.lineTo(w * 0.86, h * 0.62); g.lineTo(w, h * 0.62); g.lineTo(w, h);
  } else if (type === 14) {               // slim needle tower
    g.moveTo(w * 0.08, h); g.lineTo(w * 0.30, h * 0.24); g.lineTo(w * 0.30, 0);
    g.lineTo(w * 0.70, 0); g.lineTo(w * 0.70, h * 0.24); g.lineTo(w * 0.92, h);
  } else if (type === 20) {               // HERO art-deco: setbacks + crown
    g.moveTo(0, h); g.lineTo(0, h * 0.62); g.lineTo(w * 0.07, h * 0.62);
    g.lineTo(w * 0.07, h * 0.44); g.lineTo(w * 0.16, h * 0.44); g.lineTo(w * 0.16, h * 0.26);
    g.lineTo(w * 0.27, h * 0.26); g.lineTo(w * 0.27, h * 0.10); g.lineTo(w * 0.36, h * 0.10);
    g.lineTo(w * 0.36, 0); g.lineTo(w * 0.64, 0); g.lineTo(w * 0.64, h * 0.10);
    g.lineTo(w * 0.73, h * 0.10); g.lineTo(w * 0.73, h * 0.26); g.lineTo(w * 0.84, h * 0.26);
    g.lineTo(w * 0.84, h * 0.44); g.lineTo(w * 0.93, h * 0.44); g.lineTo(w * 0.93, h * 0.62);
    g.lineTo(w, h * 0.62); g.lineTo(w, h);
  } else {
    g.rect(0, 0, w, h);
  }
  g.closePath();
}

function paintWindows(g, b, group) {
  const cols = Math.max(2, Math.floor(b.w / 24));
  const rows = Math.max(3, Math.floor(b.h / 34));
  const cw = b.w / cols, rh = b.h / rows;
  const shape = b.type % 4;
  for (let rr = 0; rr < rows; rr++) {
    for (let cc = 0; cc < cols; cc++) {
      const idx = rr * cols + cc;
      const v = hash(b.seed * 131 + idx * 7.13);
      const grp = v < 0.45 ? 0 : v < 0.62 ? 1 : v < 0.78 ? 2 : 3;
      if (grp !== group) continue;
      const mx = cw * 0.3, my = rh * 0.28;
      const x = cc * cw + mx, y = rr * rh + my;
      const ww = cw - mx * 2, hh = rh - my * 2;
      g.fillStyle = alpha(winColor(hash(idx * 3.7 + b.seed)), 0.95);
      if (shape === 0) g.fillRect(x + ww * 0.25, y, ww * 0.5, hh);
      else if (shape === 1) g.fillRect(x, y, ww, hh);
      else if (shape === 2) {
        g.beginPath();
        g.moveTo(x, y + hh); g.lineTo(x, y + ww / 2);
        g.arc(x + ww / 2, y + ww / 2, ww / 2, Math.PI, 0);
        g.lineTo(x + ww, y + hh); g.closePath(); g.fill();
      } else g.fillRect(cc * cw + cw * 0.1, y + hh * 0.3, cw * 0.8, hh * 0.4);
      const d = hash(idx * 9.1 + b.seed * 2);
      if (d > 0.9) { g.fillStyle = alpha(C.night, 0.8); g.beginPath(); g.arc(x + ww / 2, y + hh * 0.6, Math.min(ww, hh) * 0.22, 0, TAU); g.fill(); }
      else if (d > 0.8) { g.fillStyle = alpha(C.sand, 0.7); g.fillRect(x, y, ww * 0.4, hh); }
    }
  }
}

function feature(g, b) {
  const { w, h, type, seed } = b;
  const body = b.body, lit = mix(body, C.violet, 0.5);
  const cx = w / 2;
  g.lineWidth = 2;
  if (type === 0) {
    g.strokeStyle = alpha(C.lilac, 0.8);
    g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, -80); g.stroke();
    circle(g, cx, -82, 3, alpha(C.ice, 0.9));
    poly(g, [[cx - 10, 0], [cx + 10, 0], [cx, -26]], lit);
  } else if (type === 1) {
    g.fillStyle = alpha(lit, 0.7);
    for (let y = h * 0.15; y < h; y += 34) g.fillRect(0, y, w, 4);
    g.fillStyle = mix(body, C.lilac, 0.35);
    g.beginPath(); g.ellipse(cx, 0, w / 2, 26, 0, Math.PI, 0); g.fill();
    g.strokeStyle = alpha(C.lilac, 0.7);
    g.beginPath(); g.ellipse(cx, 0, w / 2, 26, 0, Math.PI, 0); g.stroke();
  } else if (type === 2) {
    g.fillStyle = alpha(lit, 0.8);
    for (let x = 6; x < w; x += 18) g.fillRect(x, -6, 5, h + 6);
  } else if (type === 3) {
    g.fillStyle = body;
    g.fillRect(0, 0, w * 0.38, h); g.fillRect(w * 0.62, 0, w * 0.38, h);
    g.fillStyle = lit; g.fillRect(w * 0.3, h * 0.52, w * 0.4, 12);
    g.strokeStyle = alpha(C.lilac, 0.6); g.strokeRect(w * 0.3, h * 0.52, w * 0.4, 12);
    g.strokeStyle = alpha(C.lilac, 0.7);
    g.beginPath(); g.moveTo(w * 0.19, 0); g.lineTo(w * 0.19, -34); g.moveTo(w * 0.81, 0); g.lineTo(w * 0.81, -34); g.stroke();
  } else if (type === 4) {                // record sign (label spins at draw time)
    const sr = Math.min(w * 0.42, 46);
    circle(g, cx, -sr * 0.7, sr, C.night);
    for (let k = 1; k <= 5; k++) ring(g, cx, -sr * 0.7, sr * (k / 6), 1.2, alpha(C.silver, 0.45));
    circle(g, cx, -sr * 0.7, sr * 0.32, C.violet);
    g.fillStyle = lit; g.fillRect(cx - 4, -sr * 0.7, 8, sr * 0.7);
  } else if (type === 5) {                // water tower
    g.fillStyle = mix(body, C.lilac, 0.42);
    g.fillRect(cx - 26, -64, 52, 40);
    g.beginPath(); g.moveTo(cx - 30, -64); g.lineTo(cx, -84); g.lineTo(cx + 30, -64); g.closePath(); g.fill();
    g.strokeStyle = alpha(C.night, 0.6);
    g.beginPath(); g.moveTo(cx - 20, -24); g.lineTo(cx - 26, 0); g.moveTo(cx + 20, -24); g.lineTo(cx + 26, 0); g.stroke();
    g.strokeStyle = alpha(C.night, 0.45); g.beginPath(); g.moveTo(cx - 26, -52); g.lineTo(cx + 26, -52); g.moveTo(cx - 26, -37); g.lineTo(cx + 26, -37); g.stroke();
  } else if (type === 6) {                // antenna mast + guy wires
    g.strokeStyle = alpha(C.silver, 0.85); g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, -110); g.stroke();
    g.lineWidth = 1; g.strokeStyle = alpha(C.silver, 0.4);
    g.beginPath(); g.moveTo(cx, -90); g.lineTo(4, 0); g.moveTo(cx, -90); g.lineTo(w - 4, 0); g.stroke();
    for (let y = -30; y > -100; y -= 18) { g.beginPath(); g.moveTo(cx - 8, y); g.lineTo(cx + 8, y); g.stroke(); }
    circle(g, cx, -112, 3, alpha(C.ice, 0.9));
  } else if (type === 8) {
    g.fillStyle = lit; g.fillRect(-4, -10, w + 8, 10);
    g.fillStyle = alpha(C.lilac, 0.5); g.fillRect(-4, -12, w + 8, 3);
  } else if (type === 9) {                // googie disc restaurant
    g.fillStyle = body; g.fillRect(cx - w * 0.12, 0, w * 0.24, h);
    g.fillStyle = mix(C.silver, C.lilac, 0.3);
    g.beginPath(); g.moveTo(cx - 26, 0); g.lineTo(cx - 14, -34); g.lineTo(cx + 14, -34); g.lineTo(cx + 26, 0); g.fill();
    g.beginPath(); g.ellipse(cx, -38, w * 0.52, 13, 0, 0, TAU); g.fill();
    g.fillStyle = C.violet;
    g.beginPath(); g.ellipse(cx, -45, w * 0.34, 13, 0, Math.PI, 0); g.fill();
    for (let k = -3; k <= 3; k++) circle(g, cx + k * w * 0.13, -36, 2.4, lit);
    g.strokeStyle = alpha(C.lilac, 0.7);
    g.beginPath(); g.moveTo(cx, -57); g.lineTo(cx, -84); g.stroke();
    circle(g, cx, -86, 3, alpha(C.ice, 0.9));
  } else if (type === 11) {               // billboard equaliser
    g.fillStyle = C.night; g.fillRect(cx - w * 0.4, -58, w * 0.8, 46);
    g.strokeStyle = alpha(C.lilac, 0.6); g.strokeRect(cx - w * 0.4, -58, w * 0.8, 46);
    const n = 9;
    for (let k = 0; k < n; k++) {
      const bh = 6 + hash(seed * 3 + k) * 30;
      g.fillStyle = alpha([C.ice, C.sky, C.lilac, C.cream][k % 4], 0.9);
      g.fillRect(cx - w * 0.36 + k * (w * 0.72 / n), -14 - bh, w * 0.05, bh);
    }
    g.fillStyle = lit; g.fillRect(cx - 3, -12, 6, 12);
  } else if (type === 12) {               // vertical HI-FI neon
    const sw = 34, sx = w - sw - 6, sy = 18, sh = h * 0.72;
    const ng = g.createRadialGradient(sx + sw / 2, sy + sh / 2, 0, sx + sw / 2, sy + sh / 2, sh * 0.6);
    ng.addColorStop(0, alpha(C.sky, 0.22)); ng.addColorStop(1, alpha(C.sky, 0));
    g.fillStyle = ng; g.fillRect(sx - 30, sy - 30, sw + 60, sh + 60);
    g.fillStyle = C.ink; roundRect(g, sx, sy, sw, sh, 6); g.fill();
    g.strokeStyle = alpha(C.sky, 0.9); g.lineWidth = 2; roundRect(g, sx, sy, sw, sh, 6); g.stroke();
    g.strokeStyle = alpha(C.lilac, 0.5); g.lineWidth = 1; roundRect(g, sx + 3, sy + 3, sw - 6, sh - 6, 4); g.stroke();
    const letters = ['H', 'I', '-', 'F', 'I'];
    g.font = '700 24px Grotesk, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = C.ice;
    for (let i = 0; i < 5; i++) g.fillText(letters[i], sx + sw / 2, sy + sh * (i + 0.5) / 5);
  } else if (type === 13) {               // JAZZ roof letters
    g.font = '700 40px Grotesk, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const tx = w / 2, ty = -14;
    const ng = g.createRadialGradient(tx, ty - 16, 0, tx, ty - 16, 90);
    ng.addColorStop(0, alpha(C.sky, 0.30)); ng.addColorStop(1, alpha(C.sky, 0));
    g.fillStyle = ng; g.fillRect(tx - 90, ty - 80, 180, 120);
    g.fillStyle = C.cream; g.fillText('JAZZ', tx, ty);
    g.strokeStyle = alpha(C.sky, 0.8); g.lineWidth = 1; g.strokeText('JAZZ', tx, ty);
    g.strokeStyle = alpha(C.silver, 0.6); g.lineWidth = 2;
    g.beginPath(); g.moveTo(w * 0.2, 0); g.lineTo(w * 0.2, -10); g.moveTo(w * 0.8, 0); g.lineTo(w * 0.8, -10); g.stroke();
  } else if (type === 14) {               // needle: round restaurant + spire
    g.fillStyle = mix(body, C.silver, 0.35);
    g.beginPath(); g.ellipse(cx, h * 0.24, w * 0.78, 11, 0, 0, TAU); g.fill();
    g.fillStyle = alpha(C.ice, 0.8);
    g.beginPath(); g.ellipse(cx, h * 0.24, w * 0.78, 11, 0, Math.PI, TAU); g.fill();
    g.strokeStyle = alpha(C.sky, 0.8); g.lineWidth = 1.5;
    g.beginPath(); g.ellipse(cx, h * 0.24, w * 0.78, 11, 0, 0, TAU); g.stroke();
    g.fillStyle = alpha(C.cream, 0.9);
    for (let i = -2; i <= 2; i++) g.fillRect(cx + i * w * 0.26 - 2, h * 0.24 - 3, 4, 6);
    g.strokeStyle = alpha(C.silver, 0.9); g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, -130); g.stroke();
    g.lineWidth = 1; g.strokeStyle = alpha(C.silver, 0.4);
    for (let y = -20; y > -120; y -= 16) { g.beginPath(); g.moveTo(cx - 6, y); g.lineTo(cx + 6, y); g.stroke(); }
    circle(g, cx, -132, 3, C.ice);
    ring(g, cx, -132, 7, 1, alpha(C.ice, 0.4));
  } else if (type === 20) {               // HERO: piers, lit crown, spire
    g.save(); bodyPath(g, b); g.clip();
    g.strokeStyle = alpha(mix(body, C.lilac, 0.5), 0.55); g.lineWidth = 2;
    for (let i = 0; i <= 12; i++) {
      const px = (w * i) / 12;
      g.beginPath(); g.moveTo(px, 0); g.lineTo(px, h * 0.62); g.stroke();
    }
    g.strokeStyle = alpha(C.lilac, 0.4); g.lineWidth = 1.5;
    for (const yy of [h * 0.10, h * 0.26, h * 0.44, h * 0.62]) { g.beginPath(); g.moveTo(0, yy); g.lineTo(w, yy); g.stroke(); }
    g.restore();
    // lit crown
    const cg = g.createRadialGradient(w * 0.5, -8, 0, w * 0.5, -8, 64);
    cg.addColorStop(0, alpha(C.ice, 0.5)); cg.addColorStop(1, alpha(C.ice, 0));
    g.fillStyle = cg; g.fillRect(w * 0.5 - 64, -72, 128, 128);
    g.fillStyle = alpha(mix(C.cream, C.ice, 0.4), 0.9); g.fillRect(w * 0.36, 0, w * 0.28, 9);
    g.fillStyle = alpha(C.sky, 0.5); g.fillRect(w * 0.36, 9, w * 0.28, 4);
    g.fillStyle = alpha(C.cream, 0.9);
    for (let i = 0; i < 4; i++) g.fillRect(w * 0.38 + i * w * 0.07, 20, w * 0.045, 26);
    // crown pyramid + spire
    poly(g, [[w * 0.34, 0], [w * 0.66, 0], [w * 0.50, -34]], mix(body, C.lilac, 0.4));
    g.strokeStyle = alpha(C.ice, 0.7); g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(w * 0.34, 0); g.lineTo(w * 0.50, -34); g.lineTo(w * 0.66, 0); g.stroke();
    g.strokeStyle = alpha(C.silver, 0.9); g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(w * 0.50, -34); g.lineTo(w * 0.50, -140); g.stroke();
    circle(g, w * 0.50, -142, 3.5, C.ice);
    ring(g, w * 0.50, -142, 8, 1, alpha(C.ice, 0.4));
  }
}

function paintBuilding(g, b, group) {
  const { w, h, body } = b;
  if (group === 0) {
    bodyPath(g, b);
    g.fillStyle = body; g.fill();
    g.save(); bodyPath(g, b); g.clip();
    g.fillStyle = alpha(mix(body, C.violet, 0.45), 0.55); g.fillRect(w * 0.72, -160, w * 0.28, h + 160);
    g.fillStyle = alpha(C.night, 0.35); g.fillRect(-2, -160, w * 0.12, h + 160);
    // rim light on the moon side, in ice
    const rimRight = (b.cx + BASE) < MOON_X;
    const rx = rimRight ? w - 12 : 0;
    const rg = g.createLinearGradient(rx, 0, rx + 12, 0);
    if (rimRight) { rg.addColorStop(0, alpha(C.ice, 0)); rg.addColorStop(1, alpha(C.ice, 0.55)); }
    else { rg.addColorStop(0, alpha(C.ice, 0.55)); rg.addColorStop(1, alpha(C.ice, 0)); }
    g.fillStyle = rg; g.fillRect(rx, -160, 12, h + 160);
    paintWindows(g, b, 0);
    g.fillStyle = alpha(C.night, 0.05);
    for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
    g.restore();
    bodyPath(g, b);
    g.strokeStyle = alpha(mix(body, C.lilac, 0.3), 0.8); g.lineWidth = 1.5; g.stroke();
    g.strokeStyle = alpha(C.lilac, 0.7); g.lineWidth = 2;
    g.beginPath(); g.moveTo(w - 1, 2); g.lineTo(w - 1, h); g.stroke();
    feature(g, b);
  } else {
    g.save(); bodyPath(g, b); g.clip();
    paintWindows(g, b, group);
    g.restore();
  }
}

/* ------------------------------------------------------------------ props */
function buildProps() {
  S.train = layer(560, 96, (g) => {
    g.fillStyle = C.violet; roundRect(g, 10, 18, 540, 56, 14); g.fill();
    g.fillStyle = alpha(C.cream, 0.9); g.fillRect(10, 44, 540, 6);
    g.fillStyle = mix(C.violet, C.lilac, 0.4); roundRect(g, 10, 18, 540, 16, 14); g.fill();
    for (let i = 0; i < 12; i++) {
      g.fillStyle = alpha(i % 3 === 0 ? C.cream : C.ice, 0.95);
      roundRect(g, 26 + i * 44, 30, 28, 18, 4); g.fill();
    }
    g.fillStyle = C.night; roundRect(g, 520, 26, 22, 40, 6); g.fill();
    circle(g, 548, 60, 4, alpha(C.ivory, 0.95));
    g.fillStyle = C.steel; g.fillRect(30, 74, 60, 8); g.fillRect(460, 74, 60, 8);
  });
  S.blimp = layer(240, 90, (g) => {
    g.fillStyle = C.silver; g.beginPath(); g.ellipse(110, 40, 100, 30, 0, 0, TAU); g.fill();
    g.fillStyle = alpha(mix(C.silver, C.lilac, 0.5), 0.8);
    g.beginPath(); g.ellipse(110, 50, 96, 20, 0, 0, Math.PI); g.fill();
    g.fillStyle = C.violet; poly(g, [[196, 40], [232, 18], [232, 62]], C.violet);
    g.fillStyle = C.ink; roundRect(g, 92, 66, 40, 12, 4); g.fill();
    circle(g, 112, 80, 3, alpha(C.ice, 0.95));
    ring(g, 112, 80, 7, 1, alpha(C.ice, 0.4));
  });
}

function buildQuay() {
  const qw = 980, qh = 270, top = 150;
  S.quay = layer(qw, qh, (g) => {
    // stone quay that walks down into the water in five steps
    const nS = 6, sw = 24, sh = (qh - top) / nS, flat = qw - nS * sw;
    g.beginPath(); g.moveTo(0, top); g.lineTo(flat, top);
    for (let k = 0; k < nS; k++) { g.lineTo(flat + k * sw, top + (k + 1) * sh); g.lineTo(flat + (k + 1) * sw, top + (k + 1) * sh); }
    g.lineTo(qw, qh); g.lineTo(0, qh); g.closePath();
    g.save(); g.clip();
    g.fillStyle = C.night; g.fillRect(0, top, qw, qh - top);
    g.strokeStyle = alpha(C.violet, 0.42); g.lineWidth = 1.5;
    for (let y = top + 24, row = 0; y < qh; y += 24, row++) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(qw, y); g.stroke();
      for (let x = (row % 2) * 36; x < qw; x += 72) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 24); g.stroke(); }
    }
    g.restore();
    g.fillStyle = alpha(C.lilac, 0.55); g.fillRect(0, top, flat, 3);
    for (let k = 0; k < nS; k++) g.fillRect(flat + k * sw, top + (k + 1) * sh - 1, sw, 2.5);
    for (const lx of [130, 400, 690]) {
      g.strokeStyle = C.night; g.lineWidth = 5;
      g.beginPath(); g.moveTo(lx, top); g.lineTo(lx, top - 96); g.stroke();
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(lx - 14, top - 96); g.lineTo(lx + 14, top - 96); g.stroke();
      g.fillStyle = C.night; roundRect(g, lx - 10, top - 104, 20, 12, 4); g.fill();
      const lg = g.createRadialGradient(lx, top - 98, 0, lx, top - 98, 46);
      lg.addColorStop(0, alpha(C.cream, 0.85)); lg.addColorStop(0.25, alpha(C.ivory, 0.35)); lg.addColorStop(1, alpha(C.ivory, 0));
      g.fillStyle = lg; g.beginPath(); g.arc(lx, top - 98, 46, 0, TAU); g.fill();
      circle(g, lx, top - 98, 4, C.cream);
    }
    const tx = 850;
    g.strokeStyle = C.night; g.lineWidth = 7;
    g.beginPath(); g.moveTo(tx, top); g.lineTo(tx, top - 70); g.stroke();
    g.lineWidth = 4;
    g.beginPath(); g.moveTo(tx, top - 50); g.lineTo(tx - 22, top - 78); g.moveTo(tx, top - 58); g.lineTo(tx + 20, top - 86); g.stroke();
    g.fillStyle = C.night;
    circle(g, tx, top - 104, 34, C.night); circle(g, tx - 26, top - 86, 26, C.night); circle(g, tx + 26, top - 90, 28, C.night);
    for (const [fx, fh] of [[250, 46], [286, 42]]) {
      g.fillStyle = C.night;
      circle(g, fx, top - fh, 7, C.night);
      roundRect(g, fx - 7, top - fh + 8, 14, fh - 8, 5); g.fill();
    }
  });
  S.quayW = qw; S.quayH = qh; S.quayTop = top;
}

function buildBoat() {
  const bw = 150, bh = 150, wy = 104;
  S.boat = layer(bw, bh, (g) => {
    const cx = bw / 2;
    g.fillStyle = C.ink;
    g.beginPath();
    g.moveTo(cx - 46, wy - 14); g.lineTo(cx + 46, wy - 14); g.lineTo(cx + 34, wy + 8);
    g.quadraticCurveTo(cx, wy + 16, cx - 34, wy + 8); g.closePath(); g.fill();
    g.fillStyle = alpha(C.silver, 0.7); g.fillRect(cx - 46, wy - 14, 92, 3);
    g.strokeStyle = C.silver; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(cx, wy - 14); g.lineTo(cx, wy - 92); g.stroke();
    g.fillStyle = alpha(C.cream, 0.92);
    g.beginPath(); g.moveTo(cx + 3, wy - 88); g.lineTo(cx + 3, wy - 18); g.lineTo(cx + 40, wy - 18); g.closePath(); g.fill();
    g.fillStyle = alpha(C.ice, 0.85);
    g.beginPath(); g.moveTo(cx - 3, wy - 80); g.lineTo(cx - 3, wy - 20); g.lineTo(cx - 32, wy - 20); g.closePath(); g.fill();
    g.strokeStyle = alpha(C.sand, 0.6); g.lineWidth = 1;
    g.beginPath(); g.moveTo(cx + 3, wy - 60); g.lineTo(cx + 28, wy - 60); g.moveTo(cx + 3, wy - 40); g.lineTo(cx + 36, wy - 40); g.stroke();
    const lg = g.createRadialGradient(cx, wy - 96, 0, cx, wy - 96, 26);
    lg.addColorStop(0, alpha(C.cream, 0.9)); lg.addColorStop(1, alpha(C.cream, 0));
    g.fillStyle = lg; g.beginPath(); g.arc(cx, wy - 96, 26, 0, TAU); g.fill();
    circle(g, cx, wy - 96, 3.5, C.cream);
  });
  S.boatW = bw; S.boatH = bh; S.boatWY = wy;
}

function buildStreaks() {
  S.streak = {};
  for (const [name, col] of [['warm', C.cream], ['cool', C.ice], ['lilac', C.lilac]]) {
    S.streak[name] = layer(48, 280, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 280);
      gr.addColorStop(0, alpha(col, 0.55)); gr.addColorStop(0.35, alpha(col, 0.22)); gr.addColorStop(1, alpha(col, 0));
      g.fillStyle = gr; g.fillRect(0, 0, 48, 280);
      g.globalCompositeOperation = 'destination-in';
      const hg = g.createLinearGradient(0, 0, 48, 0);
      hg.addColorStop(0, 'rgba(0,0,0,0)'); hg.addColorStop(0.5, 'rgba(0,0,0,1)'); hg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = hg; g.fillRect(0, 0, 48, 280);
    });
  }
}

/* ================================================================== score */
export function score(tl, track) {
  const moon = track('s3.moon', { x: CX, y: CY, r: 440, ring: 0, a: 1 });
  tl.fromTo(moon, { x: CX, y: CY, r: 440, ring: 0, a: 1 },
    { x: MOON_X, y: MOON_Y, r: MOON_R, ring: 1, a: 1, duration: 1.3, ease: 'expo.out', immediateRender: false }, 10.0);
  tl.fromTo(moon, { y: MOON_Y }, { y: 900, duration: 0.9, ease: 'power2.in', immediateRender: false }, 15.0);

  const tun = track('s3.tunnel', { p: 0 });
  tl.fromTo(tun, { p: 0 }, { p: 1, duration: 1.2, ease: 'none', immediateRender: false }, 10.0);

  const rise = track('s3.rise', { far: 0, mid: 0 });
  tl.fromTo(rise, { far: 0 }, { far: 1, duration: 0.9, ease: 'expo.out', immediateRender: false }, 10.7);
  tl.fromTo(rise, { mid: 0 }, { mid: 1, duration: 1.0, ease: 'expo.out', immediateRender: false }, 10.9);

  const cam = track('s3.cam', { zoom: 1, truck: 0, horizon: WATER_Y });
  tl.fromTo(cam, { zoom: 1 }, { zoom: 1.04, duration: 2.6, ease: 'sine.inOut', immediateRender: false }, 12.4);
  tl.fromTo(cam, { zoom: 1.04 }, { zoom: 1, duration: 0.6, ease: 'power2.inOut', immediateRender: false }, 15.0);
  tl.fromTo(cam, { truck: 0 }, { truck: 110, duration: 2.4, ease: 'sine.inOut', immediateRender: false }, 12.4);
  tl.fromTo(cam, { horizon: WATER_Y }, { horizon: 540, duration: 0.9, ease: 'power3.inOut', immediateRender: false }, 15.0);

  const morph = track('s3.morph', { k: 0 });
  tl.fromTo(morph, { k: 0 }, { k: 1, duration: 1.0, ease: 'power2.inOut', immediateRender: false }, 15.0);

  const refl = track('s3.refl', { k: 0, full: 0 });
  tl.fromTo(refl, { k: 0 }, { k: 0.9, duration: 1.0, ease: 'power2.out', immediateRender: false }, 10.3);
  tl.fromTo(refl, { k: 0.9 }, { k: 1, duration: 0.6, ease: 'power2.inOut', immediateRender: false }, 15.2);
  tl.fromTo(refl, { full: 0 }, { full: 1, duration: 0.9, ease: 'power2.inOut', immediateRender: false }, 15.0);

  const water = track('s3.water', { a: 1 });
  tl.fromTo(water, { a: 1 }, { a: 0, duration: 0.4, ease: 'power2.in', immediateRender: false }, 15.6);

  const sink = track('s3.sink', { far: 0, mid: 0 });
  tl.fromTo(sink, { far: 0 }, { far: 1, duration: 0.6, ease: 'power2.in', immediateRender: false }, 15.0);
  tl.fromTo(sink, { mid: 0 }, { mid: 1, duration: 0.6, ease: 'power2.in', immediateRender: false }, 15.1);

  const sky = track('s3.sky', { a: 1, cloud: 1 });
  tl.fromTo(sky, { a: 1 }, { a: 0, duration: 0.55, ease: 'power2.in', immediateRender: false }, 15.4);
  tl.fromTo(sky, { cloud: 1 }, { cloud: 0, duration: 0.4, ease: 'power2.in', immediateRender: false }, 15.2);

  const train = track('s3.train', { x: -600, a: 0 });
  tl.fromTo(train, { x: -600 }, { x: 2600, duration: 2.0, ease: 'none', immediateRender: false }, 12.5);
  tl.fromTo(train, { a: 0 }, { a: 1, duration: 0.2, ease: 'power2.out', immediateRender: false }, 12.5);
  tl.fromTo(train, { a: 1 }, { a: 0, duration: 0.2, ease: 'power2.in', immediateRender: false }, 14.3);

  const blimp = track('s3.blimp', { x: -300, y: 200, a: 0 });
  tl.fromTo(blimp, { x: -300, y: 200 }, { x: 2200, y: 260, duration: 3.0, ease: 'sine.inOut', immediateRender: false }, 12.4);
  tl.fromTo(blimp, { a: 0 }, { a: 1, duration: 0.4, ease: 'power2.out', immediateRender: false }, 12.4);
  tl.fromTo(blimp, { a: 1 }, { a: 0, duration: 0.4, ease: 'power2.in', immediateRender: false }, 15.0);

  const beam = track('s3.beam', { a: 0 });
  tl.fromTo(beam, { a: 0 }, { a: 1, duration: 0.5, ease: 'power2.out', immediateRender: false }, 12.4);
  tl.fromTo(beam, { a: 1 }, { a: 0, duration: 0.3, ease: 'power2.in', immediateRender: false }, 15.0);

  const boat = track('s3.boat', { x: 1420 });
  tl.fromTo(boat, { x: 1420 }, { x: 1560, duration: 3.0, ease: 'sine.inOut', immediateRender: false }, 12.0);

  const quay = track('s3.quay', { y: 0 });
  tl.fromTo(quay, { y: 0 }, { y: 280, duration: 0.55, ease: 'power2.in', immediateRender: false }, 15.0);
}

/* ================================================================== backdrop */
export function drawBackdrop(ctx, t) {
  drawNight(ctx, t);
  const sky = T('sky', t);
  if (sky.a > 0.003) {
    ctx.save();
    ctx.globalAlpha = sky.a;
    const open = seg(t, 10.02, 10.55, 'power3.out');        // the light spreads out from the horizon
    if (open < 1) { ctx.beginPath(); ctx.rect(0, WATER_Y * (1 - open), W, WATER_Y * open + (H - WATER_Y) * open); ctx.clip(); }
    ctx.drawImage(S.sky, 0, 0);
    ctx.restore();
  }
}

/* ================================================================== draw */
export function draw(ctx, t) {
  if (!S) return;
  const moon = T('moon', t), tun = T('tunnel', t), rise = T('rise', t),
        cam = T('cam', t), morph = T('morph', t), refl = T('refl', t),
        water = T('water', t), sink = T('sink', t), sky = T('sky', t),
        train = T('train', t), blimp = T('blimp', t), beam = T('beam', t),
        boat = T('boat', t), quay = T('quay', t);
  const horizon = cam.horizon;

  drawBackdrop(ctx, t);

  // composite the whole world above the waterline
  const g = S.cctx;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W, H);
  buildCity(g, t, { moon, cam, rise, sink, train, blimp, beam, morph, horizon, sky });

  // water, then its mirror, then light streaks
  if (water.a > 0.003) drawWater(ctx, t, horizon, water.a);
  drawReflection(ctx, t, horizon, cam.zoom, refl, morph.k);
  drawStreaks(ctx, t, horizon, cam.zoom, BASE - cam.truck, water.a * (1 - morph.k));

  // the vinyl tunnel flies over the water, behind the city
  if (tun.p < 1) drawTunnel(ctx, t, tun.p);

  // upright composite
  ctx.save();
  ctx.translate(CX, horizon); ctx.scale(cam.zoom, cam.zoom); ctx.translate(-CX, -horizon);
  ctx.drawImage(S.city, 0, 0);
  ctx.restore();

  drawSurface(ctx, t, horizon, moon, water.a, boat, morph.k);
  drawQuay(ctx, quay.y, cam.truck);
}

/* ------------------------------------------------------------------ tunnel */
function drawTunnel(ctx, t, p) {
  ctx.save();
  for (let i = 0; i < 14; i++) {
    const r0 = 470 + i * 58;
    const start = 10.0 + (13 - i) * 0.03;
    const e = seg(t, start, start + 0.72, 'expo.in');
    if (e <= 0 && p > 0.02) continue;
    const r = r0 * (1 + 3.4 * e);
    if (r - 60 > 1500) continue;
    const w = 58 * (1 + 2.6 * e);
    const tilt = (i - 6.5) * 0.012 * p;
    const rot = i * 0.13 * p + t * 0.15 * p;
    ctx.save();
    ctx.translate(CX, CY);
    ctx.rotate(rot);
    ctx.scale(1, 1 - Math.abs(tilt));
    const body = mix(C.ink, C.purple, i / 13);
    arcBand(ctx, 0, 0, Math.max(0, r - w / 2), r + w / 2, 0, TAU, body);
    ctx.strokeStyle = alpha(C.silver, 0.12); ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) { ctx.beginPath(); ctx.arc(0, 0, r - w / 2 + (w * k) / 4, 0, TAU); ctx.stroke(); }
    ctx.strokeStyle = alpha(i % 3 === 0 ? C.sky : C.silver, 0.35); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, r + w / 2 - 1, Math.PI * 0.9, Math.PI * 1.7); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ moon + label */
function drawMoon(g, t, moon) {
  if (moon.a > 0.003) {
    const gd = moon.r * 4.6;
    g.save();
    g.globalAlpha = moon.a * 0.9;
    g.drawImage(S.moonGlow, moon.x - gd / 2, moon.y - gd / 2, gd, gd);
    g.restore();
  }
  const labA = 1 - moon.ring;
  if (labA > 0.003) {
    g.save();
    g.globalAlpha = labA;
    drawLabel(g, moon.x, moon.y, moon.r, recordRot(t));
    g.restore();
  }
  if (moon.a <= 0.003 || moon.ring <= 0.001) return;
  g.save();
  g.globalAlpha = moon.a * 0.18;
  ring(g, moon.x, moon.y, moon.r * 1.16, 1.5, C.lilac);
  ring(g, moon.x, moon.y, moon.r * 1.34, 1, C.silver);
  ring(g, moon.x, moon.y, moon.r * 1.58, 1, C.ice);
  ring(g, moon.x, moon.y, moon.r * 1.90, 1, C.violet);
  g.restore();
  const R = moon.r, sc = R / MOON_R;
  g.save();
  g.beginPath();
  for (let s = 0; s < 8; s++) {
    const inner = R * (s / 8);
    const reveal = clamp(moon.ring * 8 - s, 0, 1);
    const outer = inner + (R / 8) * reveal;
    if (outer <= inner + 0.5) continue;
    g.moveTo(moon.x + outer, moon.y); g.arc(moon.x, moon.y, outer, 0, TAU);
    g.moveTo(moon.x + inner, moon.y); g.arc(moon.x, moon.y, inner, 0, TAU, true);
  }
  g.clip();
  g.globalAlpha = moon.a;
  const dw = S.moonSize * sc;
  g.drawImage(S.moon, moon.x - dw / 2, moon.y - dw / 2, dw, dw);
  g.restore();
}

function drawCloud(g, c, t, a) {
  const span = W + 600;
  let x = (c.x0 + t * c.speed) % span;
  if (x < 0) x += span;
  x -= 300;
  g.save();
  g.globalAlpha = a * (c.front ? 0.96 : 0.82);
  g.drawImage(c.img, x, c.y0);
  g.restore();
}

/* ------------------------------------------------------------------ city composite */
function winAlpha(group, t) {
  const bn = Math.floor(t / BEAT);
  const gate = ((bn + group) % 4 === 0) ? 1 : 0.22;
  return clamp(0.1 + gate * beat(t, 6));
}

function buildCity(g, t, o) {
  const { moon, cam, rise, sink, train, blimp, beam, morph, horizon, sky } = o;
  // nothing below the waterline — except the still-huge label during the match cut
  const clipY = (t < 11.3) ? Math.max(horizon, moon.y + moon.r + 2) : horizon;
  g.save();
  g.beginPath(); g.rect(0, 0, W, Math.max(1, clipY)); g.clip();

  if (sky.cloud > 0.003) for (const c of S.clouds) if (!c.front) drawCloud(g, c, t, sky.cloud);
  drawMoon(g, t, moon);
  if (sky.cloud > 0.003) for (const c of S.clouds) if (c.front) drawCloud(g, c, t, sky.cloud);

  // skyline layers + elevated train: hard-clipped at the waterline at all times
  g.save();
  g.beginPath(); g.rect(0, 0, W, Math.max(1, horizon)); g.clip();
  if (rise.far > 0.001 && sink.far < 0.999) {
    const y = horizon - 420 + (1 - rise.far) * 540 + sink.far * 540;
    g.save();
    g.globalAlpha = smooth(0, 0.3, rise.far) * (1 - smooth(0.7, 1, sink.far));
    g.drawImage(S.far, BASE - cam.truck * 0.18, y);
    g.restore();
  }
  if (rise.mid > 0.001 && sink.mid < 0.999) {
    const y = horizon - 560 + (1 - rise.mid) * 680 + sink.mid * 680;
    g.save();
    g.globalAlpha = smooth(0, 0.3, rise.mid) * (1 - smooth(0.7, 1, sink.mid));
    g.drawImage(S.mid, BASE - cam.truck * 0.45, y);
    g.restore();
  }
  if (train.a > 0.003) {
    const yV = horizon - 180;
    g.save();
    g.globalAlpha = train.a;
    g.fillStyle = C.purple; g.fillRect(0, yV, W, 14);
    g.fillStyle = alpha(C.lilac, 0.5); g.fillRect(0, yV, W, 2);
    g.strokeStyle = alpha(C.silver, 0.4); g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, yV - 12); g.lineTo(W, yV - 12); g.stroke();
    g.fillStyle = C.ink;
    for (let x = 40; x < W; x += 160) g.fillRect(x, yV + 14, 12, 180);
    g.drawImage(S.train, train.x, yV - 78);
    g.restore();
  }
  g.restore();

  // searchlights
  if (beam.a > 0.003) {
    g.save();
    g.globalAlpha = beam.a * 0.16;
    const lamps = [[BASE + 320, horizon - 420, 0.6], [BASE + 1780, horizon - 320, 2.4]];
    for (const [lx, ly, ph] of lamps) {
      const a = -Math.PI / 2 + Math.sin(t * 0.6 + ph) * 0.55;
      const len = 760;
      const x1 = lx + Math.cos(a - 0.045) * len, y1 = ly + Math.sin(a - 0.045) * len;
      const x2 = lx + Math.cos(a + 0.045) * len, y2 = ly + Math.sin(a + 0.045) * len;
      poly(g, [[lx, ly], [x1, y1], [x2, y2]], alpha(C.ice, 0.9));
      circle(g, lx, ly, 4, alpha(C.ice, 1));
    }
    g.restore();
  }
  // blimp
  if (blimp.a > 0.003) {
    g.save();
    g.globalAlpha = blimp.a;
    g.drawImage(S.blimp, blimp.x, blimp.y + Math.sin(t * 0.8) * 6);
    g.restore();
  }

  const oxF = BASE - cam.truck;
  if (t >= 15.0) {
    drawColumns(g, t, o, oxF);
    // window glow left behind, fading as the architecture becomes bars
    const gf = 1 - seg(t, 15.0, 15.3, 'power2.out');
    if (gf > 0.01) {
      const ga = (0.14 + 0.20 * beat(t, 5)) * gf;
      g.save();
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = ga;
      for (const b of S.buildings) g.drawImage(b.glow, oxF + b.cx - b.ax, horizon - b.ay);
      g.restore();
    }
  } else {
    drawBuildings(g, t, o, oxF);
  }

  g.restore();
}

function drawBuildings(g, t, o, oxF) {
  const { horizon } = o;
  const nB = S.buildings.length;
  for (let k = 0; k < nB; k++) {
    const b = S.buildings[k];
    const order = Math.min(k, nB - 1 - k);
    const st = 10.95 + order * 0.125;
    const sy = seg(t, st, st + 0.5, 'back.out(2.2)');
    if (sy <= 0.001) continue;
    g.save();
    g.translate(oxF + b.cx, horizon);
    g.scale(1, sy);
    g.drawImage(b.img, -b.ax, -b.ay);
    for (let grp = 1; grp <= 3; grp++) {
      const a = winAlpha(grp, t);
      if (a > 0.02) { g.globalAlpha = a; g.drawImage(b['l' + grp], -b.ax, -b.ay); }
    }
    g.restore();
    const ga = (0.14 + 0.20 * beat(t, 5)) * smooth(0.6, 1, sy);
    if (ga > 0.02) {
      g.save();
      g.translate(oxF + b.cx, horizon); g.scale(1, sy);
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = ga;
      g.drawImage(b.glow, -b.ax, -b.ay);
      g.restore();
    }
    if (b.type === 4 && sy > 0.99) {
      g.save();
      g.translate(oxF + b.cx, horizon - (b.bh + b.spinR * 0.7));
      g.rotate(recordRot(t) * 3);
      g.drawImage(b.spin, -b.spinSize / 2, -b.spinSize / 2);
      g.restore();
    }
    if (sy > 0.9 && hash(k * 3.3) > 0.4) {
      const ba = beat(t, 9) * (0.4 + 0.6 * hash(k + Math.floor(t / BEAT)));
      if (ba > 0.05) {
        g.save(); g.globalAlpha = ba;
        circle(g, oxF + b.cx, horizon - (b.ay + b.topExtra) * sy, 2.6, C.ice);
        g.restore();
      }
    }
  }
}

// architecture -> bars: opaque sprite slices morph in x / width / height while a
// solid barColor wipe rises from the waterline over each slice. No fading.
function drawColumns(g, t, o, oxF) {
  const { horizon } = o;
  for (let n = 0; n < N_BARS; n++) {
    const info = S.bars[n];
    const b = S.buildings[info.b];
    const order = Math.abs(n - (N_BARS - 1) / 2);
    const start = 15.02 + order * 0.020;
    const k = seg(t, start, start + 0.48, 'power2.inOut');
    const w0 = b.bw / info.count;
    const ov = 0.6 * (1 - k);                       // hide slice seams at k = 0
    const srcX = PAD_X + info.col * w0 - ov;
    const srcW = w0 + 2 * ov;
    const srcCX = oxF + b.x + (info.col + 0.5) * w0;
    const dstCX = lerp(srcCX, barX(n), k);
    const dstW = lerp(w0, BAR_W, k);
    const dstH = lerp(b.fullH, skylineH(n), k);
    const dstY = horizon - dstH;
    const dx = dstCX - dstW / 2;
    const r = 12 * k;
    g.save();
    if (r > 0.5) { roundRect(g, dx, dstY, dstW, dstH, r); g.clip(); }
    const sprites = [b.img, b.l1, b.l2, b.l3];
    for (let s = 0; s < 4; s++) {
      const a = s === 0 ? 1 : winAlpha(s, t);
      if (a <= 0.02) continue;
      g.globalAlpha = a;
      g.drawImage(sprites[s], srcX, 0, srcW, b.fullH, dx, dstY, dstW, dstH);
    }
    const wk = clamp(k / 0.85);
    if (wk > 0.001) {
      g.globalAlpha = 1;
      g.fillStyle = barColor(n);
      const wh = wk * dstH;
      g.fillRect(dx, horizon - wh, dstW, wh);
    }
    g.restore();
  }
}

/* ------------------------------------------------------------------ water */
function drawWater(ctx, t, horizon, a) {
  ctx.save();
  ctx.globalAlpha = a;
  const gr = ctx.createLinearGradient(0, horizon, 0, H);
  gr.addColorStop(0, mix(C.blue, C.violet, 0.45));
  gr.addColorStop(0.22, mix(C.purple, C.blue, 0.35));
  gr.addColorStop(0.60, C.ink);
  gr.addColorStop(1, mix(C.night, C.purple, 0.45));
  ctx.fillStyle = gr;
  ctx.fillRect(0, horizon, W, H - horizon);
  const hg = ctx.createLinearGradient(0, horizon, 0, horizon + 40);
  hg.addColorStop(0, alpha(C.sky, 0.35)); hg.addColorStop(1, alpha(C.sky, 0));
  ctx.fillStyle = hg; ctx.fillRect(0, horizon, W, 40);
  ctx.restore();
}

function drawReflection(ctx, t, horizon, z, refl, morphK) {
  if (refl.k <= 0.003) return;
  const full = refl.full;
  const rs = lerp(0.55, 1, full);
  const amp = 30 * (1 - morphK);
  const N = 60, bandH = horizon / N;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, horizon, W, H - horizon); ctx.clip();
  ctx.translate(CX, horizon); ctx.scale(z, -z * rs); ctx.translate(-CX, -horizon);
  for (let j = 0; j < N; j++) {
    const sy = j * bandH;
    const d = (horizon - sy) / horizon;            // grows with depth below the line
    const shift = Math.sin(sy * 0.018 + t * 1.5 + j * 0.32) * amp * d;
    ctx.globalAlpha = clamp(refl.k * lerp(1 - d * 0.7, 1, full));
    ctx.drawImage(S.city, 0, sy, W, bandH + 1, shift, sy, W, bandH + 1);
  }
  ctx.restore();
  const tint = (1 - full) * 0.75;                  // darker + bluer with depth
  if (tint > 0.01) {
    ctx.save();
    const tg = ctx.createLinearGradient(0, horizon, 0, H);
    tg.addColorStop(0, alpha(mix(C.night, C.blue, 0.4), 0));
    tg.addColorStop(0.5, alpha(mix(C.night, C.blue, 0.4), 0.35 * tint));
    tg.addColorStop(1, alpha(C.night, 0.8 * tint));
    ctx.fillStyle = tg; ctx.fillRect(0, horizon, W, H - horizon);
    ctx.restore();
  }
}

function drawStreaks(ctx, t, horizon, z, oxF, strength) {
  if (strength <= 0.01) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const b of S.buildings) {
    const sx = CX + (oxF + b.cx - CX) * z;
    if (sx < -60 || sx > W + 60) continue;
    ctx.globalAlpha = clamp(strength * (0.10 + 0.10 * beat(t, 5)) * (b.bw / 120));
    ctx.drawImage(b.k % 3 === 0 ? S.streak.cool : S.streak.warm, sx - 24, horizon, 48, 280);
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ surface life */
function drawSurface(ctx, t, horizon, moon, waterA, boat, morphK) {
  const fade = 1 - seg(t, 15.6, 15.95, 'power2.in');
  // broad glittering moon path: ivory / lilac / ice dashes
  const gl = smooth(10.6, 11.6, t) * fade;
  if (gl > 0.003 && moon.a > 0.003) {
    ctx.save();
    for (let j = 0; j < 34; j++) {
      const y = horizon + 6 + j * 9;
      const flick = 0.35 + 0.65 * hash(j * 3 + Math.floor(t * 8));
      const w = (40 + j * 9) * flick;
      const x = moon.x + Math.sin(t * 1.1 + j * 0.7) * 26;
      ctx.globalAlpha = gl * (1 - j / 34) * 0.55;
      ctx.fillStyle = j % 3 === 0 ? C.ivory : j % 3 === 1 ? C.lilac : C.ice;
      ctx.fillRect(x - w / 2, y, w, 2.2);
    }
    ctx.restore();
  }
  // thin silver wave lines
  if (waterA > 0.003 && fade > 0.003) {
    ctx.save();
    ctx.strokeStyle = alpha(C.silver, 0.16 * fade); ctx.lineWidth = 1.2;
    for (let i = 0; i < 8; i++) {
      const y = horizon + 24 + i * 42;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 24) {
        const yy = y + Math.sin(x * 0.012 + t * 1.4 + i) * 3;
        x ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  // a few larger ripple ellipses, locked to the bar grid
  for (let i = 0; i < 3; i++) {
    const ph = ((t / 2.0 + i * 0.37) % 1);
    const a = (1 - ph) * 0.18 * fade * waterA;
    if (a > 0.004) {
      ctx.save(); ctx.globalAlpha = a;
      ctx.strokeStyle = i === 0 ? C.silver : C.lilac; ctx.lineWidth = 1.5;
      const r = ph * 260;
      ctx.beginPath(); ctx.ellipse(300 + i * 640, horizon + 90 + i * 40, r, r * 0.12, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }
  // sailing boat: hull, mast, two sails, lamp — and its own reflection
  const ba = smooth(11.8, 12.4, t) * (1 - seg(t, 15.4, 15.8, 'power2.in'));
  if (ba > 0.003) {
    const bx = boat.x, by = horizon + 120;
    const rock = Math.sin(t * 1.3) * 0.05;
    ctx.save();
    ctx.translate(bx, by + 0.8 * S.boatWY); ctx.scale(1, -0.8);
    ctx.beginPath(); ctx.rect(-S.boatW / 2, 0, S.boatW, S.boatWY); ctx.clip();
    ctx.globalAlpha = ba * 0.22;
    for (let j = 0; j < 8; j++) {
      const sy = j * (S.boatWY / 8), sh = S.boatWY / 8 + 1;
      const wob = Math.sin(j * 0.8 + t * 2.2) * 3;
      ctx.drawImage(S.boat, 0, sy, S.boatW, sh, -S.boatW / 2 + wob, sy, S.boatW, sh);
    }
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = ba;
    ctx.translate(bx, by); ctx.rotate(rock);
    ctx.drawImage(S.boat, -S.boatW / 2, -S.boatWY);
    ctx.restore();
  }
  // splash where the moon drops behind the bars
  if (t > 15.75) {
    const p = seg(t, 15.75, 16.0, 'expo.out');
    const a = (1 - p) * 0.6;
    if (a > 0.003) {
      ctx.save();
      ctx.globalAlpha = a;
      const r = p * 900;
      ctx.strokeStyle = C.ice; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(MOON_X, horizon, r, r * 0.1, 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha = a * 0.6;
      const r2 = Math.max(0, p - 0.15) * 900;
      ctx.beginPath(); ctx.ellipse(MOON_X, horizon, r2, r2 * 0.1, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }
}

function drawQuay(ctx, qy, truck) {
  if (qy >= 270) return;
  ctx.save();
  ctx.drawImage(S.quay, -70 - truck * 1.8, 810 + qy);
  ctx.restore();
}

/* ================================================================== fx */
export function fx(t) {
  const zoom = 1 - seg(t, 10.0, 10.5, 'expo.out');
  const chroma = 0.5 * (1 - seg(t, 10.0, 10.45, 'power2.out'));
  const blur = clamp(0.25 + 0.7 * zoom + 0.35 * smooth(15.0, 15.2, t));
  const print = 0.55 * (1 - seg(t, 15.7, 16.0, 'power2.in'));
  const bloom = 0.6 * (1 - 0.5 * seg(t, 11.0, 12.5, 'power2.out'));
  const shake = t >= 15.75 ? 0.3 * Math.exp(-6 * (t - 15.75)) : 0;
  return { zoom, zx: CX, zy: CY, chroma, print, bloom, shake, blur };
}
