// src/vinyl.js — the hero object: a 1970s jazz record, pre-rendered as sprites at three sizes.
// Everything here is a pure function of its arguments; all art is baked in initVinyl().
import {
  TAU, C, clamp, lerp, mix, alpha, rng, hash, layer,
  circle, ring, arcBand, star4, arcText
} from './kit.js';

export const LABEL_R = 0.36;                       // label radius / disc radius
export const HOLE_R = 0.022;                       // spindle hole radius / disc radius
export const recordRot = (t) => t * 3.4907;        // 33 1/3 rpm in rad/s

const SIZES = [2560, 1200, 600];                   // sprite diameters (px)
const G0 = 0.40, G1 = 0.96;                        // groove field, fractions of R
const NTRACK = 5, NGROOVE = 14, GAP = 0.014;       // 5 tracks x 14 grooves = 70
const FONT = (w, px) => w + ' ' + px.toFixed(2) + 'px Grotesk, sans-serif';

let SET = null;
let SHADOW = null;

/* ------------------------------------------------------------------ init */
export function initVinyl() {
  if (SET) return SET;
  SET = SIZES.map(buildSize);
  SHADOW = layer(512, 512, (ctx) => {
    const g = ctx.createRadialGradient(256, 256, 0, 256, 256, 256);
    g.addColorStop(0.00, alpha(C.night, 0.62));
    g.addColorStop(0.55, alpha(C.night, 0.54));
    g.addColorStop(0.78, alpha(C.night, 0.30));
    g.addColorStop(0.92, alpha(C.night, 0.10));
    g.addColorStop(1.00, alpha(C.night, 0.00));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
  });
  return SET;
}
function ensure() { return SET || initVinyl(); }

function buildSize(D) {
  const Rs = D / 2 - 2;                            // disc radius inside the sprite
  const u = D / 1200;                              // hairline unit
  const L = Math.max(64, Math.round(D * LABEL_R * 2));
  const Ls = L / 2 - 2;                            // label radius inside its sprite
  const disc = layer(D, D, (ctx) => discArt(ctx, D / 2, D / 2, Rs, u));
  const label = layer(L, L, (ctx) => labelArt(ctx, L / 2, L / 2, Ls));
  const sheen = layer(D, D, (ctx) => sheenArt(ctx, D / 2, D / 2, Rs, u));
  return { D, Rs, L, Ls, disc, label, sheen };
}

/** smallest sprite whose disc is not upscaled */
function pick(R) {
  const S = ensure();
  for (const s of S) if (s.Rs >= R) return s;
  return S[S.length - 1];
}
/** smallest sprite whose label is not upscaled */
function pickLabel(r) {
  const S = ensure();
  for (const s of S) if (s.Ls >= r) return s;
  return S[S.length - 1];
}

/* ------------------------------------------------------------------ disc */
function discArt(ctx, cx, cy, R, u) {
  const rand = rng(20250607);
  const box = [cx - R, cy - R, R * 2, R * 2];
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.clip();

  // base: ink heart falling away to night
  const base = ctx.createRadialGradient(cx, cy, R * 0.02, cx, cy, R);
  base.addColorStop(0.00, C.ink);
  base.addColorStop(0.34, C.ink);
  base.addColorStop(0.43, C.night);
  base.addColorStop(0.90, C.night);
  base.addColorStop(1.00, mix(C.night, C.ink, 0.55));
  ctx.fillStyle = base; ctx.fillRect(box[0], box[1], box[2], box[3]);

  // violet bloom where the label meets the vinyl
  const bloom = ctx.createRadialGradient(cx, cy, R * 0.30, cx, cy, R * 0.54);
  bloom.addColorStop(0.00, alpha(C.violet, 0.00));
  bloom.addColorStop(0.55, alpha(C.violet, 0.17));
  bloom.addColorStop(1.00, alpha(C.violet, 0.00));
  ctx.fillStyle = bloom; ctx.fillRect(box[0], box[1], box[2], box[3]);

  // groove field tint
  const field = ctx.createRadialGradient(cx, cy, G0 * R, cx, cy, G1 * R);
  field.addColorStop(0.00, alpha(C.purple, 0.30));
  field.addColorStop(0.45, alpha(C.ink, 0.18));
  field.addColorStop(1.00, alpha(C.night, 0.00));
  ctx.fillStyle = field; ctx.fillRect(box[0], box[1], box[2], box[3]);

  // ---- 70 grooves in 5 tracks
  const span = (G1 - G0) - GAP * (NTRACK - 1);
  const tw = span / NTRACK;
  const tints = [C.violet, C.blue, C.steel, C.violet, C.blue];
  const grooves = [];
  for (let k = 0; k < NTRACK; k++) {
    const a = G0 + k * (tw + GAP), b = a + tw;
    if (k > 0) {
      // smooth dark band between tracks
      arcBand(ctx, cx, cy, (a - GAP) * R, (a - 0.001) * R, 0, TAU, alpha(C.night, 0.85));
      const bg = ctx.createRadialGradient(cx, cy, (a - GAP * 1.5) * R, cx, cy, (a + 0.008) * R);
      bg.addColorStop(0.00, alpha(C.night, 0.00));
      bg.addColorStop(0.45, alpha(C.night, 0.90));
      bg.addColorStop(1.00, alpha(C.night, 0.00));
      ctx.fillStyle = bg; ctx.fillRect(box[0], box[1], box[2], box[3]);
    }
    const step = (b - a) * R / NGROOVE;
    for (let j = 0; j < NGROOVE; j++) {
      const rr = (a + ((j + 0.5) / NGROOVE) * (b - a)) * R;
      const t = rand();
      let col = mix(tints[k], C.silver, 0.10 + 0.45 * t);
      if (t > 0.90) col = mix(col, C.ice, 0.55);
      const al = clamp(0.10 + 0.36 * rand() * rand() + (j === 0 ? 0.18 : 0), 0, 0.85);
      const lw = Math.max(0.55 * u, step * (0.20 + 0.34 * rand()));
      ring(ctx, cx, cy, rr, lw, alpha(col, al));
      grooves.push({ r: rr, step, al });
    }
    ring(ctx, cx, cy, a * R, Math.max(0.7 * u, step * 0.22), alpha(mix(tints[k], C.ice, 0.45), 0.30));
  }

  // ---- sound engraved in the vinyl: a few grooves carry a waveform wobble
  const wob = [3, 12, 23, 34, 47, 61];
  for (let i = 0; i < wob.length; i++) {
    const g = grooves[wob[i] % grooves.length];
    const amp = R * (0.0013 + 0.0016 * hash(i * 3.7));
    const kk = 34 + 96 * hash(i * 7.1 + 2);
    const ph = hash(i * 1.3) * TAU;
    const N = 1080;
    ctx.beginPath();
    for (let s = 0; s <= N; s++) {
      const th = (s / N) * TAU;
      const rr = g.r + amp * Math.sin(kk * th + ph);
      const x = cx + Math.cos(th) * rr, y = cy + Math.sin(th) * rr;
      if (s) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.lineWidth = Math.max(0.7 * u, g.step * 0.30);
    ctx.strokeStyle = alpha(i % 2 ? C.lilac : C.sky, 0.55);
    ctx.stroke();
  }

  // ---- dead wax: pressed rings, run-out spiral, engraved catalogue text
  ring(ctx, cx, cy, 0.362 * R, 1.0 * u, alpha(C.steel, 0.30));
  ring(ctx, cx, cy, 0.398 * R, 1.0 * u, alpha(C.steel, 0.22));
  ctx.beginPath();
  const turns = 1.6, N2 = 420;
  for (let s = 0; s <= N2; s++) {
    const f = s / N2;
    const rr = lerp(0.396, 0.366, f) * R;
    const th = f * turns * TAU + 0.6;
    const x = cx + Math.cos(th) * rr, y = cy + Math.sin(th) * rr;
    if (s) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.lineWidth = 0.9 * u; ctx.strokeStyle = alpha(C.steel, 0.22); ctx.stroke();

  const dead = 'TAOS-A   33 1/3   STEREO';
  const deadR = 0.382 * R;
  const deadFont = FONT(500, 0.017 * R);
  const deadSp = 0.004 * R;
  const deadA = arcSpan(ctx, dead, deadFont, deadR, deadSp);
  arcText(ctx, dead, cx, cy, deadR, -Math.PI / 2 - deadA / 2,
    { font: deadFont, fill: alpha(C.steel, 0.50), spacing: deadSp });

  // ---- outer rim bevel
  const bev = ctx.createRadialGradient(cx, cy, 0.955 * R, cx, cy, R);
  bev.addColorStop(0.00, alpha(C.ice, 0.00));
  bev.addColorStop(0.72, alpha(C.ice, 0.05));
  bev.addColorStop(0.93, alpha(C.silver, 0.10));
  bev.addColorStop(1.00, alpha(C.night, 0.55));
  ctx.fillStyle = bev; ctx.fillRect(box[0], box[1], box[2], box[3]);
  ring(ctx, cx, cy, 0.995 * R, 1.3 * u, alpha(C.silver, 0.60));
  ring(ctx, cx, cy, 0.984 * R, 3.2 * u, alpha(C.night, 0.95));
  ring(ctx, cx, cy, 0.970 * R, 1.3 * u, alpha(C.violet, 0.55));

  // ---- tiny print irregularities: scuffs, a seam, dust
  for (let i = 0; i < 9; i++) {
    const rr = lerp(0.42, 0.95, rand()) * R;
    const a0 = rand() * TAU, sw = 0.15 + 0.8 * rand();
    ctx.beginPath(); ctx.arc(cx, cy, rr, a0, a0 + sw);
    ctx.lineWidth = (0.8 + 1.6 * rand()) * u;
    ctx.strokeStyle = alpha(i % 3 ? C.ice : C.lilac, 0.035 + 0.03 * rand());
    ctx.stroke();
  }
  const sa = 1.1;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(sa) * G0 * R, cy + Math.sin(sa) * G0 * R);
  ctx.lineTo(cx + Math.cos(sa) * 0.99 * R, cy + Math.sin(sa) * 0.99 * R);
  ctx.lineWidth = 1.1 * u; ctx.strokeStyle = alpha(C.ice, 0.035); ctx.stroke();
  for (let i = 0; i < 70; i++) {
    const a = rand() * TAU, rr = Math.sqrt(rand()) * 0.98 * R;
    circle(ctx, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr,
      (0.4 + 0.9 * rand()) * u, alpha(C.silver, 0.05 + 0.05 * rand()));
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ label */
function labelArt(ctx, cx, cy, r) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.clip();

  // ivory ground with a warm paper falloff
  const g = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.35, r * 0.05, cx, cy, r * 1.02);
  g.addColorStop(0.00, C.cream);
  g.addColorStop(0.52, C.ivory);
  g.addColorStop(1.00, C.sand);
  ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  ctx.translate(cx, cy);

  // ---- off-centre sun: concentric half-circle bands
  const sx = 0.08 * r, sy = 0.16 * r;
  const bands = [[0.560, C.blue], [0.455, C.violet], [0.350, C.silver], [0.245, C.ivory], [0.140, C.ink]];
  for (const b of bands) {
    ctx.beginPath(); ctx.arc(sx, sy, b[0] * r, Math.PI, TAU); ctx.closePath();
    ctx.fillStyle = b[1]; ctx.fill();
  }
  ctx.lineWidth = 0.006 * r; ctx.strokeStyle = alpha(C.ink, 0.16);
  for (const b of bands) { ctx.beginPath(); ctx.arc(sx, sy, b[0] * r, Math.PI, TAU); ctx.stroke(); }

  // ---- horizon
  ctx.fillStyle = alpha(C.ink, 0.92);
  ctx.fillRect(-r, sy - 0.008 * r, 2 * r, 0.016 * r);

  // ---- five stripes thinning downwards
  const st = [[0.075, C.ink], [0.055, C.violet], [0.040, C.blue], [0.028, C.steel], [0.018, C.silver]];
  const gaps = [0.026, 0.022, 0.018, 0.014];
  let y = sy + 0.045 * r;
  for (let i = 0; i < st.length; i++) {
    ctx.fillStyle = st[i][1];
    ctx.fillRect(-r, y, 2 * r, st[i][0] * r);
    y += st[i][0] * r + (gaps[i] || 0) * r;
  }

  // ---- tiny four-point stars above the horizon
  const stars = [
    [-0.50, -0.40, 0.050, C.violet, 0.10],
    [-0.16, -0.62, 0.042, C.blue, 0.42],
    [0.56, -0.34, 0.036, C.ink, 0.20],
    [0.30, -0.60, 0.030, C.steel, 0.65],
    [-0.62, -0.16, 0.028, C.blue, 0.30]
  ];
  for (const s of stars) star4(ctx, s[0] * r, s[1] * r, s[2] * r, s[3], 0.22, s[4]);

  // ---- paper vignette + a breath of top light
  const vg = ctx.createRadialGradient(0, 0, r * 0.70, 0, 0, r);
  vg.addColorStop(0.00, alpha(C.sand, 0.00));
  vg.addColorStop(1.00, alpha(C.sand, 0.45));
  ctx.fillStyle = vg; ctx.fillRect(-r, -r, 2 * r, 2 * r);
  const tl = ctx.createLinearGradient(-r, -r, r * 0.4, r * 0.6);
  tl.addColorStop(0.00, alpha(C.cream, 0.30));
  tl.addColorStop(0.55, alpha(C.cream, 0.00));
  ctx.fillStyle = tl; ctx.fillRect(-r, -r, 2 * r, 2 * r);

  // ---- thin double rule rings + silver pressed ring
  ring(ctx, 0, 0, 0.965 * r, 0.012 * r, alpha(C.ink, 0.85));
  ring(ctx, 0, 0, 0.935 * r, 0.006 * r, alpha(C.ink, 0.70));
  ring(ctx, 0, 0, 0.990 * r, 0.008 * r, alpha(C.sand, 0.90));
  ring(ctx, 0, 0, 0.720 * r, 0.016 * r, alpha(C.silver, 0.90));
  ring(ctx, 0, 0, 0.720 * r, 0.006 * r, alpha(C.chrome, 0.70));
  ring(ctx, 0, 0, 0.706 * r, 0.004 * r, alpha(C.ink, 0.16));
  ring(ctx, 0, 0, 0.734 * r, 0.004 * r, alpha(C.ink, 0.12));

  // ---- lettering
  const top = 'THE ART OF SOUND';
  const fTop = FONT(700, 0.170 * r), sTop = 0.020 * r, rTop = 0.780 * r;
  const aTop = arcSpan(ctx, top, fTop, rTop, sTop);
  arcText(ctx, top, 0, 0, rTop, -Math.PI / 2 - aTop / 2,
    { font: fTop, fill: C.ink, spacing: sTop });

  const bot = 'SIDE A · STEREO · 33 1/3 RPM';
  const fBot = FONT(500, 0.072 * r), sBot = 0.012 * r, rBot = 0.820 * r;
  const aBot = arcSpan(ctx, bot, fBot, rBot, sBot);
  arcText(ctx, bot, 0, 0, rBot, Math.PI / 2 + aBot / 2,
    { font: fBot, fill: alpha(C.ink, 0.88), spacing: sBot, inward: true });

  // ---- spindle hole: shadow, silver rim, dark bore
  const hr = (HOLE_R / LABEL_R) * r;
  circle(ctx, 0, hr * 0.20, hr * 1.45, alpha(C.night, 0.28));
  circle(ctx, 0, 0, hr * 1.20, C.silver);
  circle(ctx, 0, 0, hr, C.night);
  circle(ctx, 0, 0, hr * 0.80, C.ink);
  ctx.beginPath(); ctx.arc(0, 0, hr * 1.20, -Math.PI * 0.92, -Math.PI * 0.18);
  ctx.lineWidth = 0.006 * r; ctx.strokeStyle = alpha(C.chrome, 0.85); ctx.stroke();

  ctx.restore();
}

/* ------------------------------------------------------------------ sheen */
function sheenArt(ctx, cx, cy, R, u) {
  const r0 = G0 * R, r1 = 0.965 * R;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r1, 0, TAU);
  ctx.arc(cx, cy, r0, 0, TAU, true);
  ctx.clip();
  const x = cx - r1, y = cy - r1, w = r1 * 2;
  const A = -0.95;

  if (typeof ctx.createConicGradient === 'function') {
    // main bow-tie: ice core, lilac / violet / blue shoulders, twice around
    const g1 = ctx.createConicGradient(A - Math.PI / 2, cx, cy);
    const s1 = [
      [0.000, C.blue, 0.00], [0.100, C.blue, 0.00],
      [0.170, C.blue, 0.05], [0.210, C.violet, 0.10], [0.235, C.lilac, 0.17],
      [0.250, C.ice, 0.34],
      [0.265, C.lilac, 0.17], [0.290, C.violet, 0.10], [0.330, C.blue, 0.05],
      [0.400, C.blue, 0.00], [0.600, C.blue, 0.00],
      [0.670, C.blue, 0.05], [0.710, C.violet, 0.10], [0.735, C.lilac, 0.17],
      [0.750, C.ice, 0.34],
      [0.765, C.lilac, 0.17], [0.790, C.violet, 0.10], [0.830, C.blue, 0.05],
      [0.900, C.blue, 0.00], [1.000, C.blue, 0.00]
    ];
    for (const s of s1) g1.addColorStop(s[0], alpha(s[1], s[2]));
    ctx.fillStyle = g1; ctx.fillRect(x, y, w, w);

    // thinner secondary pair, a quarter turn away
    const g2 = ctx.createConicGradient(A, cx, cy);
    const s2 = [
      [0.000, C.sky, 0.00], [0.190, C.sky, 0.00],
      [0.225, C.sky, 0.05], [0.250, C.cream, 0.14], [0.275, C.sky, 0.05], [0.310, C.sky, 0.00],
      [0.690, C.sky, 0.00],
      [0.725, C.sky, 0.05], [0.750, C.cream, 0.14], [0.775, C.sky, 0.05], [0.810, C.sky, 0.00],
      [1.000, C.sky, 0.00]
    ];
    for (const s of s2) g2.addColorStop(s[0], alpha(s[1], s[2]));
    ctx.fillStyle = g2; ctx.fillRect(x, y, w, w);
  } else {
    // graceful fallback: a soft directional highlight
    const g = ctx.createRadialGradient(cx - r1 * 0.4, cy - r1 * 0.4, r0, cx, cy, r1);
    g.addColorStop(0.00, alpha(C.ice, 0.16));
    g.addColorStop(0.55, alpha(C.lilac, 0.07));
    g.addColorStop(1.00, alpha(C.blue, 0.00));
    ctx.fillStyle = g; ctx.fillRect(x, y, w, w);
  }

  // broad, very soft light from the upper left
  const lg = ctx.createLinearGradient(cx - r1, cy - r1, cx + r1, cy + r1);
  lg.addColorStop(0.00, alpha(C.ice, 0.05));
  lg.addColorStop(0.45, alpha(C.ice, 0.00));
  lg.addColorStop(1.00, alpha(C.ice, 0.00));
  ctx.fillStyle = lg; ctx.fillRect(x, y, w, w);
  ctx.restore();

  // mask to the groove area with soft inner / outer edges
  ctx.globalCompositeOperation = 'destination-in';
  const m = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
  m.addColorStop(0.00, 'rgba(0,0,0,0)');
  m.addColorStop(0.07, 'rgba(0,0,0,1)');
  m.addColorStop(0.90, 'rgba(0,0,0,1)');
  m.addColorStop(1.00, 'rgba(0,0,0,0)');
  ctx.fillStyle = m;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalCompositeOperation = 'source-over';
}

/* ------------------------------------------------------------------ draw */
/** drawLabel(ctx, x, y, r, rot) — the illustrated label alone, spinning by rot. */
export function drawLabel(ctx, x, y, r, rot = 0) {
  if (!(r > 0)) return;
  const S = pickLabel(r);
  const sc = r / S.Ls;
  const dw = S.L * sc;
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(S.label, -dw / 2, -dw / 2, dw, dw);
  ctx.restore();
}

/**
 * drawVinyl(ctx, x, y, R, {rot, sx, sy, tilt, label, sheen})
 * tilt rotates the squash axis; the sheen never rotates with rot (the light stays still).
 */
export function drawVinyl(ctx, x, y, R, opts = {}) {
  if (!(R > 0.4)) return;
  const rot = opts.rot || 0;
  const sx = opts.sx === undefined ? 1 : opts.sx;
  const sy = opts.sy === undefined ? 1 : opts.sy;
  const tilt = opts.tilt || 0;
  const lab = opts.label === undefined ? 1 : opts.label;
  const shn = opts.sheen === undefined ? 1 : opts.sheen;
  if (sx === 0 || sy === 0) return;

  const S = pick(R);
  const sc = R / S.Rs;
  const dw = S.D * sc;

  ctx.save();
  ctx.translate(x, y);
  if (tilt) ctx.rotate(tilt);
  if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
  if (tilt) ctx.rotate(-tilt);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // soft drop shadow
  if (SHADOW) {
    const sw = dw * 1.24;
    ctx.drawImage(SHADOW, -sw / 2, -sw / 2 + R * 0.045, sw, sw);
  }
  // disc (radially symmetric: no rotation needed)
  ctx.drawImage(S.disc, -dw / 2, -dw / 2, dw, dw);
  // label, spinning
  if (lab > 0) {
    ctx.save();
    ctx.globalAlpha = clamp(lab, 0, 1);
    drawLabel(ctx, 0, 0, LABEL_R * R, rot);
    ctx.restore();
  }
  // sheen: fixed light, screen-blended
  if (shn > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = clamp(shn, 0, 1);
    ctx.drawImage(S.sheen, -dw / 2, -dw / 2, dw, dw);
    ctx.restore();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ util */
/** total angle (rad) swept by a string set on a circle of radius r */
function arcSpan(ctx, str, font, r, spacing) {
  ctx.save();
  ctx.font = font;
  let w = 0;
  for (const ch of String(str)) w += ctx.measureText(ch).width + spacing;
  ctx.restore();
  return r > 0 ? w / r : 0;
}
