// src/art/synth.js — "POLY-88", retro analogue synthesiser.
// Flat vector illustration in art units 720x300, origin top-left, 8 px margin, transparent bg.
// Runs once at load: base -> shade (clipped) -> light -> highlights -> details -> contour.
import { C, alpha, mix, halftone, star4, noise1, hash, TAU } from '../kit.js';

export const id = 'synth';
export const w = 720;
export const h = 300;

/* --------------------------------------------------------------- path kit */
const _pc = new Map();
const P = (d) => { let p = _pc.get(d); if (!p) { p = new Path2D(d); _pc.set(d, p); } return p; };
const F = (ctx, d, c) => { ctx.fillStyle = c; ctx.fill(P(d)); };
const S = (ctx, d, c, lw) => { ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.stroke(P(d)); };
const n2 = (v) => v.toFixed(2);
const cp = (x, y, r) => { const R = n2(r); return `M${n2(x - r)},${n2(y)}A${R},${R} 0 1 0 ${n2(x + r)},${n2(y)}A${R},${R} 0 1 0 ${n2(x - r)},${n2(y)}Z`; };
function rr(x, y, ww, hh, r) {
  r = Math.max(0, Math.min(r, ww / 2, hh / 2));
  const X = x + ww, Y = y + hh;
  return `M${n2(x + r)},${n2(y)}H${n2(X - r)}A${n2(r)},${n2(r)} 0 0 1 ${n2(X)},${n2(y + r)}V${n2(Y - r)}` +
         `A${n2(r)},${n2(r)} 0 0 1 ${n2(X - r)},${n2(Y)}H${n2(x + r)}A${n2(r)},${n2(r)} 0 0 1 ${n2(x)},${n2(Y - r)}` +
         `V${n2(y + r)}A${n2(r)},${n2(r)} 0 0 1 ${n2(x + r)},${n2(y)}Z`;
}
function txt(ctx, s, x, y, o = {}) {
  const { size = 6, weight = 700, fill = C.cream, align = 'left', spacing = 0, italic = false } = o;
  ctx.save();
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px Grotesk, sans-serif`;
  ctx.fillStyle = fill;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  if (spacing && 'letterSpacing' in ctx) ctx.letterSpacing = spacing + 'px';
  ctx.fillText(s, x, y);
  ctx.restore();
}
/** chrome screw head with slot */
function screw(ctx, x, y, r = 3.5, ang = 0.6) {
  F(ctx, cp(x + 0.8, y + 1.1, r), alpha(C.ink, 0.35));
  F(ctx, cp(x, y, r), C.silver);
  ctx.save(); ctx.clip(P(cp(x, y, r)));
  F(ctx, `M${n2(x)},${n2(y - r)}A${n2(r)},${n2(r)} 0 0 1 ${n2(x + r)},${n2(y)}V${n2(y + r)}H${n2(x)}Z`, mix(C.silver, C.steel, 0.85));
  F(ctx, `M${n2(x - r)},${n2(y - r)}H${n2(x)}V${n2(y)}A${n2(r)},${n2(r)} 0 0 0 ${n2(x - r)},${n2(y - r * 0.4)}Z`, C.chrome);
  ctx.restore();
  S(ctx, cp(x, y, r), C.ink, 1.5);
  const ca = Math.cos(ang), sa = Math.sin(ang);
  S(ctx, `M${n2(x - ca * r * 0.62)},${n2(y - sa * r * 0.62)}L${n2(x + ca * r * 0.62)},${n2(y + sa * r * 0.62)}`, alpha(C.ink, 0.8), 1.3);
}

/* --------------------------------------------------------------- geometry */
const CASE = rr(52, 20, 616, 260, 10);
const BEZEL = rr(66, 30, 588, 132, 7);
const FACE = rr(72, 36, 576, 120, 4);
const BED = rr(66, 166, 588, 88, 6);
const KX = 74, KW = 26, NW = 22, KY = 171, KB = 250;      // 22 white keys = 3 octaves C..C
const KNOB_X = [218, 248, 278, 308, 338, 368];
const JACK_X = [502, 540, 578, 616];
const SLIDER_X = [400, 422, 444, 466];

/* ================================================================== draw */
export function draw(ctx) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawShadow(ctx);
  drawCheek(ctx, -1);
  drawCheek(ctx, 1);
  drawCase(ctx);
  drawPanel(ctx);
  drawKeyboard(ctx);
  drawLip(ctx);
  drawCaseOutline(ctx);
  ctx.restore();
}

/* --------------------------------------------------------------- shadow */
function drawShadow(ctx) {
  ctx.save();
  ctx.fillStyle = alpha(C.ink, 0.15);
  ctx.beginPath(); ctx.ellipse(360, 287, 322, 5, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = alpha(C.ink, 0.13);
  ctx.beginPath(); ctx.ellipse(360, 286, 248, 3.4, 0, 0, TAU); ctx.fill();
  ctx.restore();
}

/* --------------------------------------------------------------- cheeks */
// Violet wooden end cheeks; the right one is a mirror of the left (perfect symmetry).
function drawCheek(ctx, side) {
  ctx.save();
  if (side > 0) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  const base = rr(10, 12, 52, 276, 12);
  F(ctx, base, C.violet);
  ctx.save(); ctx.clip(P(base));
  // cel bands: light edge -> body -> shade -> deep shade
  F(ctx, 'M10,12H20V288H10Z', mix(C.violet, C.lilac, 0.55));
  F(ctx, 'M20,12H26V288H20Z', mix(C.violet, C.lilac, 0.22));
  F(ctx, 'M42,12H62V288H42Z', mix(C.violet, C.ink, 0.40));
  F(ctx, 'M53,12H62V288H53Z', mix(C.violet, C.ink, 0.66));
  F(ctx, 'M10,12H62V24H10Z', mix(C.violet, C.lilac, 0.72));   // top bevel
  F(ctx, 'M10,274H62V288H10Z', mix(C.violet, C.ink, 0.50));   // bottom
  // wood grain
  for (let i = 0; i < 7; i++) {
    const gx = 18 + i * 6.4;
    let d = `M${n2(gx)},10`;
    for (let y = 10; y <= 290; y += 20) {
      d += `L${n2(gx + noise1(y * 0.018 + i * 2.7, 5) * 3.2)},${y}`;
    }
    S(ctx, d, i % 2 ? alpha(C.ink, 0.16) : alpha(C.lilac, 0.20), 1.3);
  }
  // halftone sitting in the shade
  halftone(ctx, 40, 18, 22, 264, 6, (u, v) => 1.5 + 0.5 * Math.sin(v * 7), alpha(C.ink, 0.30), Math.PI / 2);
  ctx.restore();
  S(ctx, base, C.ink, 4.5);                                  // outer contour
  S(ctx, rr(17, 19, 38, 262, 8), alpha(C.ink, 0.32), 2);     // inner line
  S(ctx, 'M14,20V280', alpha(C.lilac, 0.35), 1.6);           // crisp light edge
  screw(ctx, 36, 36, 4.6, 0.5);
  screw(ctx, 36, 264, 4.6, -0.4);
  ctx.restore();
}

/* --------------------------------------------------------------- case */
function drawCase(ctx) {
  F(ctx, CASE, C.ivory);
  ctx.save(); ctx.clip(P(CASE));
  F(ctx, 'M52,20H668V32H52Z', C.cream);
  F(ctx, 'M52,20H60V280H52Z', mix(C.ivory, C.cream, 0.7));
  F(ctx, 'M636,20H668V280H636Z', mix(C.ivory, C.sand, 0.8));
  F(ctx, 'M52,262H668V280H52Z', mix(C.ivory, C.sand, 0.95));
  halftone(ctx, 52, 244, 132, 36, 6, (u, v) => 1.6 * (1 - v * 0.8), alpha(C.ink, 0.15), 0.35);
  ctx.restore();
  // blue pinstripes + rim screws on the exposed ivory rails
  S(ctx, 'M56,44V236', alpha(C.blue, 0.55), 2);
  S(ctx, 'M664,44V236', alpha(C.blue, 0.55), 2);
  screw(ctx, 61, 70, 3.4, 0.7); screw(ctx, 61, 210, 3.4, -0.5);
  screw(ctx, 659, 70, 3.4, -0.7); screw(ctx, 659, 210, 3.4, 0.5);
}

function drawCaseOutline(ctx) {
  S(ctx, CASE, C.ink, 4.5);
  S(ctx, 'M64,23.6H656', alpha(C.cream, 0.75), 1.6);
}

/* --------------------------------------------------------------- panel */
function drawPanel(ctx) {
  F(ctx, BEZEL, C.purple);
  ctx.save(); ctx.clip(P(BEZEL));
  F(ctx, 'M66,30H654V40H66Z', mix(C.purple, C.violet, 0.55));
  F(ctx, 'M66,150H654V162H66Z', mix(C.purple, C.ink, 0.5));
  F(ctx, 'M630,30H654V162H630Z', mix(C.purple, C.ink, 0.35));
  ctx.restore();
  S(ctx, BEZEL, alpha(C.ink, 0.6), 2);

  F(ctx, FACE, C.ink);
  ctx.save(); ctx.clip(P(FACE));
  // panel cel shading
  F(ctx, 'M72,36H648V52H72Z', mix(C.ink, C.purple, 0.35));
  F(ctx, 'M72,140H648V156H72Z', mix(C.ink, C.night, 0.5));
  F(ctx, 'M600,36H648V156H600Z', mix(C.ink, C.night, 0.35));
  S(ctx, rr(75, 39, 570, 114, 3), alpha(C.lilac, 0.13), 1);
  // header rail
  F(ctx, 'M72,40A4,4 0 0 1 76,36H644A4,4 0 0 1 648,40V48H72Z', C.purple);
  F(ctx, 'M72,48H648V49.5H72Z', C.blue);
  star4(ctx, 84, 42, 5.2, C.cream, 0.2, 0.2);
  txt(ctx, 'POLY-88', 94, 45, { size: 8, fill: C.cream, spacing: 1.2 });
  txt(ctx, 'THE ART OF SOUND · ANALOGUE SYNTHESISER', 640, 44.5, { size: 6, fill: alpha(C.sand, 0.9), align: 'right', spacing: 1 });
  // section dividers
  for (const dx of [202, 386, 480]) {
    S(ctx, `M${dx},54V150`, alpha(C.lilac, 0.16), 1.2);
    F(ctx, `M${dx - 1.5},52h3v3h-3Z`, alpha(C.lilac, 0.3));
  }
  drawScreen(ctx);
  drawMeters(ctx);
  drawKnobBank(ctx);
  drawSliders(ctx);
  drawPatch(ctx);
  ctx.restore();
  S(ctx, FACE, alpha(C.ink, 0.85), 2);
  screw(ctx, 69, 33, 2.6, 0.4); screw(ctx, 651, 33, 2.6, -0.4);
  screw(ctx, 69, 159, 2.6, -0.4); screw(ctx, 651, 159, 2.6, 0.4);
}

/* --------------------------------------------------------------- screen */
function trace(ctx, gx, gy, gw, gh, dy, ph, col, lw) {
  const mid = gy + gh / 2 + dy;
  let d = '';
  const N = 72;
  for (let i = 0; i <= N; i++) {
    const u = i / N, x = gx + 4 + u * (gw - 8);
    const env = 0.5 + 0.5 * Math.sin(u * Math.PI);
    const y = mid + env * (9 * Math.sin(u * TAU * 2.5 + ph) + 4 * Math.sin(u * TAU * 6 + 0.7 + ph * 2));
    d += (i ? 'L' : 'M') + n2(x) + ',' + n2(y);
  }
  S(ctx, d, col, lw);
}
function drawScreen(ctx) {
  const bx = 78, by = 52, bw = 118, bh = 60;
  F(ctx, rr(bx + 1, by + 2, bw, bh, 5), alpha(C.ink, 0.5));
  F(ctx, rr(bx, by, bw, bh, 5), C.steel);
  ctx.save(); ctx.clip(P(rr(bx, by, bw, bh, 5)));
  F(ctx, `M${bx},${by}H${bx + bw}V${by + 8}H${bx}Z`, C.silver);
  F(ctx, `M${bx},${by + bh - 8}H${bx + bw}V${by + bh}H${bx}Z`, mix(C.steel, C.ink, 0.5));
  ctx.restore();
  S(ctx, rr(bx, by, bw, bh, 5), C.ink, 2.5);
  const gx = 82, gy = 56, gw = 110, gh = 52;
  F(ctx, rr(gx, gy, gw, gh, 3), C.night);
  ctx.save(); ctx.clip(P(rr(gx, gy, gw, gh, 3)));
  for (let i = 1; i < 10; i++) S(ctx, `M${gx + i * 11},${gy}V${gy + gh}`, alpha(C.lilac, 0.13), 1);
  for (let j = 1; j < 4; j++) S(ctx, `M${gx},${gy + j * 13}H${gx + gw}`, alpha(C.lilac, 0.13), 1);
  S(ctx, `M${gx},${gy + gh / 2}H${gx + gw}`, alpha(C.lilac, 0.28), 1);
  trace(ctx, gx, gy, gw, gh, 3.4, 0.9, alpha(C.lilac, 0.35), 1.4);
  trace(ctx, gx, gy, gw, gh, 0, 0, alpha(C.sky, 0.22), 5);
  trace(ctx, gx, gy, gw, gh, 0, 0, C.ice, 2);
  F(ctx, `M${gx},${gy}H${gx + gw}V${gy + 12}H${gx}Z`, alpha(C.ice, 0.06));
  F(ctx, `M${gx},${gy + gh - 10}H${gx + gw}V${gy + gh}H${gx}Z`, alpha(C.night, 0.35));
  ctx.restore();
  S(ctx, rr(gx, gy, gw, gh, 3), alpha(C.ink, 0.9), 1.6);
  txt(ctx, 'VCO 1', gx + 5, gy + 9, { size: 5.5, fill: alpha(C.ice, 0.65), spacing: 0.4 });
  txt(ctx, 'dB', gx + gw - 5, gy + 9, { size: 5, fill: alpha(C.ice, 0.45), align: 'right' });
}

/* --------------------------------------------------------------- LEDs + fine knobs */
function drawMeters(ctx) {
  const cols = [C.sky, C.lilac, C.ice, C.blue, C.sky, C.lilac, C.ice, C.blue];
  for (let i = 0; i < 8; i++) {
    const x = 86 + i * 14.5, y = 121, lit = hash(i * 3.7 + 1) > 0.32;
    F(ctx, cp(x, y, 6), alpha(C.ink, 0.7));
    S(ctx, cp(x, y, 5.4), alpha(C.silver, 0.5), 1.2);
    if (lit) {
      F(ctx, cp(x, y, 6.8), alpha(cols[i], 0.18));
      F(ctx, cp(x, y, 4.4), cols[i]);
      F(ctx, cp(x - 1.2, y - 1.2, 1.5), alpha(C.cream, 0.85));
    } else {
      F(ctx, cp(x, y, 4.4), mix(C.ink, C.purple, 0.7));
      F(ctx, cp(x - 1.2, y - 1.2, 1.2), alpha(C.silver, 0.25));
    }
  }
  txt(ctx, 'SIGNAL', 78, 134, { size: 5, fill: alpha(C.silver, 0.6), spacing: 0.6 });
  txt(ctx, 'MODULATION', 196, 134, { size: 5, fill: alpha(C.silver, 0.6), align: 'right', spacing: 0.6 });
  for (let i = 0; i < 6; i++) {
    drawKnob(ctx, 86 + i * 20, 146, 7, -2.1 + hash(i * 5.1 + 2) * 4.2, i % 2 ? C.lilac : C.sky, false);
  }
}

/* --------------------------------------------------------------- knobs */
function drawKnob(ctx, x, y, r, ang, accent, ticks = true) {
  F(ctx, cp(x + 1.4, y + 2.2, r + 2), alpha(C.ink, 0.5));
  F(ctx, cp(x, y, r + 2), mix(C.purple, C.ink, 0.45));
  S(ctx, cp(x, y, r + 2), alpha(C.ink, 0.8), 1.4);
  if (ticks) {
    for (let k = 0; k < 7; k++) {
      const a = -Math.PI * 0.75 + k * (Math.PI * 1.5 / 6);
      const ca = Math.sin(a), sa = -Math.cos(a);
      S(ctx, `M${n2(x + ca * (r + 3))},${n2(y + sa * (r + 3))}L${n2(x + ca * (r + 5.5))},${n2(y + sa * (r + 5.5))}`, alpha(C.silver, 0.4), 1.1);
    }
  }
  const body = cp(x, y, r);
  F(ctx, body, C.violet);
  ctx.save(); ctx.clip(P(body));
  ctx.beginPath(); ctx.arc(x, y, r, -0.1 * Math.PI, 1.05 * Math.PI); ctx.lineTo(x, y); ctx.closePath();
  ctx.fillStyle = mix(C.violet, C.ink, 0.42); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, 0.35 * Math.PI, 1.05 * Math.PI); ctx.lineTo(x, y); ctx.closePath();
  ctx.fillStyle = mix(C.violet, C.ink, 0.62); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, 0.95 * Math.PI, 1.75 * Math.PI); ctx.lineTo(x, y); ctx.closePath();
  ctx.fillStyle = mix(C.violet, C.lilac, 0.45); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r - 1.1, Math.PI, Math.PI * 1.7);
  ctx.strokeStyle = alpha(C.cream, 0.45); ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
  S(ctx, body, C.ink, 2);
  F(ctx, cp(x, y, r * 0.5), mix(C.ink, C.purple, 0.55));
  S(ctx, cp(x, y, r * 0.5), alpha(C.silver, 0.55), 1.2);
  const ca = Math.sin(ang), sa = -Math.cos(ang);
  S(ctx, `M${n2(x + ca * r * 0.16)},${n2(y + sa * r * 0.16)}L${n2(x + ca * r * 0.9)},${n2(y + sa * r * 0.9)}`, C.cream, Math.max(1.6, r * 0.17));
  F(ctx, cp(x + ca * r * 0.9, y + sa * r * 0.9, Math.max(1.1, r * 0.11)), accent);
}
function drawKnobBank(ctx) {
  const LA = ['VCO 1', 'VCO 2', 'VCF', 'VCA', 'ENV 1', 'ENV 2'];
  const VA = ['440', '880', '1.2k', '0.7', '0.4', '0.9'];
  const LB = ['CUTOFF', 'RESON', 'ATTACK', 'DECAY', 'SUSTAIN', 'RELEASE'];
  const VB = ['6.2k', '42%', '18ms', '240ms', '65%', '1.4s'];
  for (let i = 0; i < 6; i++) {
    const x = KNOB_X[i];
    txt(ctx, LA[i], x, 57, { size: 5.5, fill: alpha(C.silver, 0.85), align: 'center', spacing: 0.3 });
    drawKnob(ctx, x, 78, 12.5, -2.2 + hash(i * 1.7) * 4.4, C.sky);
    txt(ctx, VA[i], x, 100, { size: 5, fill: alpha(C.sand, 0.75), align: 'center' });
    txt(ctx, LB[i], x, 111, { size: 5, fill: alpha(C.silver, 0.8), align: 'center', spacing: 0.2 });
    drawKnob(ctx, x, 131, 11, -2.2 + hash(i * 2.3 + 5) * 4.4, C.lilac);
    txt(ctx, VB[i], x, 152, { size: 5, fill: alpha(C.sand, 0.7), align: 'center' });
  }
}

/* --------------------------------------------------------------- sliders */
function drawSliders(ctx) {
  txt(ctx, 'ENVELOPE', 392, 57, { size: 5, fill: alpha(C.silver, 0.6), spacing: 0.5 });
  const V = [0.72, 0.34, 0.56, 0.86], L = ['A', 'D', 'S', 'R'];
  for (let i = 0; i < 4; i++) {
    const x = SLIDER_X[i], y0 = 62, y1 = 138, hy = y1 - V[i] * (y1 - y0);
    F(ctx, rr(x - 3.5, y0, 7, y1 - y0, 3.5), mix(C.ink, C.night, 0.55));
    S(ctx, rr(x - 3.5, y0, 7, y1 - y0, 3.5), alpha(C.lilac, 0.28), 1.2);
    F(ctx, rr(x - 1.3, y0 + 4, 2.6, y1 - y0 - 8, 1.3), C.night);
    for (let k = 0; k <= 4; k++) {
      const ty = y0 + k * (y1 - y0) / 4;
      S(ctx, `M${x - 9},${n2(ty)}h3.5`, alpha(C.silver, 0.35), 1);
    }
    const hd = rr(x - 8, hy - 5.5, 16, 11, 2.5);
    F(ctx, hd, C.chrome);
    ctx.save(); ctx.clip(P(hd));
    F(ctx, `M${n2(x - 8)},${n2(hy + 1.5)}h16v5h-16Z`, mix(C.chrome, C.steel, 0.75));
    F(ctx, `M${n2(x - 8)},${n2(hy - 5.5)}h16v3.2h-16Z`, C.cream);
    ctx.restore();
    S(ctx, hd, C.ink, 2);
    S(ctx, `M${n2(x - 5.5)},${n2(hy)}h11`, C.blue, 1.6);
    txt(ctx, L[i], x, 152, { size: 5.5, fill: alpha(C.silver, 0.8), align: 'center' });
  }
}

/* --------------------------------------------------------------- patch bay */
const CABLES = [
  { d: 'M502,87C478,93 476,116 506,116C536,116 552,102 578,118', c: C.blue, a: 0, b: 2 },
  { d: 'M540,87C520,97 516,112 544,112C572,112 592,104 616,118', c: C.sky, a: 1, b: 3 },
  { d: 'M578,87C602,93 604,116 574,116C544,116 528,102 502,118', c: C.lilac, a: 2, b: 0 },
  { d: 'M616,87C636,97 640,112 612,112C584,112 566,104 540,118', c: C.sand, a: 3, b: 1 }
];
function plug(ctx, x, y, col, dir) {
  const ny = dir > 0 ? y + 2 : y - 8;
  const by = dir > 0 ? y + 8 : y - 20;
  F(ctx, rr(x - 5, ny, 10, 6, 1.5), C.chrome);
  S(ctx, rr(x - 5, ny, 10, 6, 1.5), C.ink, 1.6);
  S(ctx, `M${x - 3},${ny + 3}h6`, alpha(C.steel, 0.9), 1.2);
  F(ctx, rr(x - 4.5, by, 9, 12, 2.5), mix(col, C.ink, 0.35));
  S(ctx, rr(x - 4.5, by, 9, 12, 2.5), C.ink, 1.8);
  F(ctx, rr(x - 4.5, by + (dir > 0 ? 1 : 8), 9, 3, 1.5), alpha(C.cream, 0.25));
  S(ctx, `M${x - 2.5},${by + 4}h5`, alpha(C.ink, 0.4), 1);
}
function drawPatch(ctx) {
  const TOP = ['VCO', 'VCF', 'ENV', 'LFO'], BOT = ['OUT', 'IN', 'CV', 'GATE'];
  for (let i = 0; i < 4; i++) {
    txt(ctx, TOP[i], JACK_X[i], 57, { size: 5, fill: alpha(C.silver, 0.75), align: 'center', spacing: 0.3 });
    txt(ctx, BOT[i], JACK_X[i], 152, { size: 5, fill: alpha(C.silver, 0.75), align: 'center', spacing: 0.3 });
  }
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 4; i++) {
      const x = JACK_X[i], y = r ? 137 : 67;
      F(ctx, cp(x + 1, y + 1.5, 8.6), alpha(C.ink, 0.5));
      F(ctx, cp(x, y, 8), C.silver);
      ctx.save(); ctx.clip(P(cp(x, y, 8)));
      F(ctx, `M${x},${y}A8,8 0 0 1 ${x + 8},${y}V${y + 8}H${x}Z`, mix(C.silver, C.steel, 0.8));
      F(ctx, `M${x - 8},${y - 8}H${x}V${y}A8,8 0 0 0 ${x - 8},${y - 3}Z`, C.chrome);
      ctx.restore();
      S(ctx, cp(x, y, 8), C.ink, 2);
      F(ctx, cp(x, y, 4.2), C.night);
      S(ctx, cp(x, y, 4.2), alpha(C.ink, 0.9), 1.2);
      F(ctx, cp(x - 1.2, y - 1.4, 1.2), alpha(C.lilac, 0.35));
    }
  }
  for (const cb of CABLES) {
    ctx.save(); ctx.translate(1.6, 2.2); S(ctx, cb.d, alpha(C.ink, 0.4), 7); ctx.restore();
    S(ctx, cb.d, mix(cb.c, C.ink, 0.6), 6.4);
    S(ctx, cb.d, cb.c, 4.4);
    ctx.save(); ctx.translate(-0.7, -1.1); S(ctx, cb.d, alpha(C.cream, 0.4), 1.3); ctx.restore();
  }
  for (const cb of CABLES) {
    plug(ctx, JACK_X[cb.a], 67, cb.c, 1);
    plug(ctx, JACK_X[cb.b], 137, cb.c, -1);
  }
}

/* --------------------------------------------------------------- keyboard */
function drawKeyboard(ctx) {
  F(ctx, BED, mix(C.purple, C.ink, 0.45));
  ctx.save(); ctx.clip(P(BED));
  F(ctx, 'M66,166H654V176H66Z', alpha(C.ink, 0.55));
  F(ctx, 'M66,240H654V254H66Z', alpha(C.ink, 0.4));
  F(ctx, 'M66,166H74V254H66Z', alpha(C.lilac, 0.12));
  ctx.restore();
  S(ctx, BED, C.ink, 3.5);
  S(ctx, rr(69, 169, 582, 82, 4), alpha(C.lilac, 0.14), 1.2);
  // felt strip + C marker
  F(ctx, 'M74,166H646V171H74Z', C.violet);
  F(ctx, 'M74,166H100V171H74Z', C.blue);
  S(ctx, 'M74,167.4H646', alpha(C.lilac, 0.5), 1.2);
  // 22 white keys
  for (let i = 0; i < NW; i++) {
    const x = KX + i * KW;
    const kp = `M${x},${KY}H${x + KW}V${KB - 3}A3,3 0 0 1 ${x + KW - 3},${KB}H${x + 3}A3,3 0 0 1 ${x},${KB - 3}Z`;
    F(ctx, kp, C.ivory);
    ctx.save(); ctx.clip(P(kp));
    F(ctx, `M${x},${KY}H${x + KW}V${KY + 5}H${x}Z`, C.cream);
    F(ctx, `M${x + KW - 3.5},${KY}H${x + KW}V${KB}H${x + KW - 3.5}Z`, mix(C.ivory, C.sand, 0.7));
    F(ctx, `M${x},${KB - 13}H${x + KW}V${KB}H${x}Z`, mix(C.ivory, C.sand, 0.85));
    if (i % 3 === 0) halftone(ctx, x, KB - 16, KW, 16, 5, (u, v) => 1.1 * (1 - v), alpha(C.ink, 0.16), 0.5);
    ctx.restore();
    S(ctx, kp, C.ink, 1.8);
    if (i % 7 === 0) F(ctx, cp(x + KW / 2, 244, 1.7), C.blue);
  }
  // 15 black keys, correct pattern (no E#, no B#)
  for (let i = 0; i < NW - 1; i++) {
    const note = i % 7;
    if (!(note === 0 || note === 1 || note === 3 || note === 4 || note === 5)) continue;
    const bx = KX + (i + 1) * KW - 7.5;
    F(ctx, `M${n2(bx)},222h15v5h-15Z`, alpha(C.ink, 0.22));
    const kp = `M${n2(bx)},${KY}H${n2(bx + 15)}V218A3,3 0 0 1 ${n2(bx + 12)},222H${n2(bx + 3)}A3,3 0 0 1 ${n2(bx)},218Z`;
    F(ctx, kp, C.ink);
    ctx.save(); ctx.clip(P(kp));
    F(ctx, `M${n2(bx)},${KY}H${n2(bx + 3.5)}V222H${n2(bx)}Z`, mix(C.ink, C.lilac, 0.32));
    F(ctx, `M${n2(bx)},${KY}H${n2(bx + 15)}V${KY + 6}H${n2(bx)}Z`, mix(C.ink, C.purple, 0.5));
    F(ctx, `M${n2(bx)},208H${n2(bx + 15)}V222H${n2(bx)}Z`, mix(C.ink, C.purple, 0.6));
    F(ctx, `M${n2(bx + 11)},${KY}H${n2(bx + 15)}V222H${n2(bx + 11)}Z`, alpha(C.night, 0.6));
    ctx.restore();
    S(ctx, kp, C.ink, 2);
    S(ctx, `M${n2(bx + 1)},208H${n2(bx + 14)}`, alpha(C.silver, 0.45), 1.2);
    S(ctx, `M${n2(bx + 2)},${KY + 2}V206`, alpha(C.lilac, 0.35), 1.2);
  }
}

/* --------------------------------------------------------------- front lip */
function drawLip(ctx) {
  const lip = 'M52,254H668V270A10,10 0 0 1 658,280H62A10,10 0 0 1 52,270Z';
  F(ctx, lip, C.blue);
  ctx.save(); ctx.clip(P(lip));
  F(ctx, 'M52,254H668V257H52Z', mix(C.blue, C.sky, 0.7));
  F(ctx, 'M52,257H668V259H52Z', alpha(C.ice, 0.35));
  F(ctx, 'M52,266H668V280H52Z', mix(C.blue, C.ink, 0.45));
  F(ctx, 'M600,254H668V280H600Z', mix(C.blue, C.ink, 0.25));
  halftone(ctx, 540, 256, 110, 22, 6, (u, v) => 1.3 * (0.4 + v), alpha(C.ink, 0.22), 0.4);
  ctx.restore();
  screw(ctx, 78, 267, 4, 0.5);
  screw(ctx, 642, 267, 4, -0.5);
  // headphone jack
  F(ctx, cp(606, 267, 5.5), C.chrome);
  S(ctx, cp(606, 267, 5.5), C.ink, 1.8);
  F(ctx, cp(606, 267, 2.6), C.night);
  S(ctx, 'M602.5,264.5A5,5 0 0 1 609,263', alpha(C.cream, 0.7), 1.3);
  txt(ctx, 'POLY-88', 96, 271, { size: 8, fill: C.cream, spacing: 1 });
  txt(ctx, 'THE ART OF SOUND', 360, 271, { size: 8.5, fill: C.cream, align: 'center', spacing: 2.6 });
  txt(ctx, 'ANALOGUE · STEREO', 578, 270, { size: 6, fill: alpha(C.ice, 0.8), align: 'right', spacing: 0.8 });
}
