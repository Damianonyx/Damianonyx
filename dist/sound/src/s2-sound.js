// src/s2-sound.js — THE ART OF SOUND · scene 2 · 5.0–10.0 s
// The vinyl becomes the O of an oversized SOUND set in the Groove alphabet.
// Pure function of t: all motion lives on baked GSAP tracks, echoes read them back in time.
import {
  W, H, CX, CY, TAU, BEAT, C, clamp, lerp, smooth, seg, ease, at, layer,
  alpha, ring, star4, halftone, mix, spectrum, rng, hash
} from './kit.js';
import { drawVinyl, recordRot } from './vinyl.js';
import { letterWidth, drawLetter } from './letters.js';
import { drawBackdrop } from './s1-record.js';

/* ------------------------------------------------------------------ layout */
const OX = 609, OY = 580;                 // O / record centre in lockup space
const REST_H = 500;                       // cap height at rest (record R = 250)
const LEFT = 43, RIGHT = 1877, SPAN = RIGHT - LEFT;
const TRAVEL = Math.atan2(OY - CY, OX - CX);   // record flight direction (~173.5°)

const GLYPHS = [
  { ch: 'S', x: 193 },
  { ch: 'O', x: OX },
  { ch: 'U', x: 1035 },
  { ch: 'N', x: 1371 },
  { ch: 'D', x: 1712 }
];
const WAVE_LETTERS = ['S', 'U', 'N', 'D'];      // height wave runs left -> right
const WAVE_TS = [8.0, 8.25, 8.5, 8.75, 9.0];    // every beat + off-beat

// "THE ART OF" set as three words: THE flush left, ART centred, OF flush right.
const TOP_WORDS = [
  { text: 'THE', align: 'left',   x: LEFT },
  { text: 'ART', align: 'center', x: CX },
  { text: 'OF',  align: 'right',  x: RIGHT }
];
const TOP_FONT = '700 104px Grotesk';
const TOP_TRACK = 0.18 * 104;               // ~0.18em tracking inside words
const TOP_BASE = 235;                       // baseline y of the top line

const BAND_ITEMS = ['STEREO', 'SIDE A', '33 1/3 RPM', 'HIGH FIDELITY'];

// hop schedule (also drives the landing dust)
const HOPS = [
  { ch: 'S', th: 6.0,  dur: 0.24, amp: 1 },
  { ch: 'O', th: 6.25, dur: 0.24, amp: 1 },
  { ch: 'U', th: 6.5,  dur: 0.24, amp: 1 },
  { ch: 'N', th: 6.75, dur: 0.24, amp: 1 },
  { ch: 'D', th: 7.0,  dur: 0.24, amp: 1 },
  { ch: '*', th: 7.25, dur: 0.50, amp: 1.25 }
];
const HOP_T = HOPS.map(h => h.th);

// three colour echoes, back (sky) -> front (lilac)
const ECHO_COL = [C.sky, C.ice, C.lilac];
const ECHO_A = [0.55, 0.70, 0.85];
const ECHO_DT = 0.03;

const PAL = {
  A: {
    key: 'A',
    cols: [C.ivory, C.ink, C.ivory, C.blue, C.ivory, C.ink, C.ivory],
    top: C.ivory, band: C.ivory,
    rule: alpha(C.ivory, 0.60), tick: alpha(C.ivory, 0.85),
    eq: [C.sky, C.ice, C.lilac, C.cream]
  },
  B: {
    key: 'B',
    cols: [C.ink, C.ivory, C.blue, C.ivory, C.violet, C.ivory, C.ink],
    top: C.ink, band: C.ink,
    rule: alpha(C.ink, 0.55), tick: alpha(C.ink, 0.85),
    eq: [C.violet, C.blue, C.lilac, C.sand]
  }
};

const BLUE_RING_COLS = [mix(C.blue, C.night, 0.45), mix(C.blue, C.sky, 0.5)];
const IVORY_RING_COLS = [C.sand, mix(C.sand, C.cream, 0.6)];

/* ------------------------------------------------------------------ art cache */
let MEAS = null;
let TOP_SPR = [], BAND_SPR = [], EQ_BARS = [];
let TOP_LETTERS = [], GAPS = [], TOP_ASC = 74;
let BLUE_ART = null, IVORY_STATIC = null, IVORY_SUN = null;
let POP_STARS = [], DUST = [];

function sprite(text, font, color, pad) {
  const m = MEAS;
  m.font = font;
  const mt = m.measureText(text);
  const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)[1]);
  const asc = Math.ceil(mt.actualBoundingBoxAscent || size * 0.78);
  const desc = Math.ceil(mt.actualBoundingBoxDescent || size * 0.24);
  const tw = Math.max(1, Math.ceil(mt.width));
  const w = tw + pad * 2, h = asc + desc + pad * 2;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.font = font; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillStyle = color;
  x.fillText(text, w / 2, pad + asc);
  return { c, w, h, ax: pad + asc, pad, tw };
}

/* ---- pre-rendered tone-on-tone backdrops -------------------------------- */
function buildBlueArt() {
  BLUE_ART = layer(W, H, (x) => {
    // halftone dot field growing toward the right edge and the bottom
    halftone(x, 0, 0, W, H, 26, (u, v) => {
      const g = Math.pow(Math.max(u, v), 1.6);
      return 2 + 15 * g;
    }, mix(C.blue, C.sky, 0.35), 0.4);
    // 70s stripes entering from the top-right corner
    x.save();
    x.beginPath(); x.moveTo(W, 0); x.lineTo(W - 780, 0); x.lineTo(W, 780); x.closePath(); x.clip();
    const sc = [C.violet, C.lilac, C.sky, C.blue];
    for (let k = 0; k < 16; k++) {
      const o = k * 52;
      x.fillStyle = alpha(sc[k % 4], 0.5);
      x.beginPath();
      x.moveTo(W - o, 0); x.lineTo(W - o + 52, 0); x.lineTo(W, o + 52); x.lineTo(W, o);
      x.closePath(); x.fill();
    }
    x.restore();
  });
}

function cornerArcs(x, cx, cy, col, sx, sy) {
  sx = sx || 1; sy = sy || 1;
  x.save(); x.translate(cx, cy); x.scale(sx, sy);
  const cols = [col, mix(col, C.cream, 0.4), mix(col, C.night, 0.25)];
  for (let i = 0; i < 4; i++) {
    const r0 = 40 + i * 46, r1 = r0 + 20;
    x.fillStyle = alpha(cols[i % 3], 0.7);
    x.beginPath(); x.arc(0, 0, r1, 0, Math.PI / 2); x.arc(0, 0, r0, Math.PI / 2, 0, true);
    x.closePath(); x.fill();
  }
  x.restore();
}

function buildIvoryArt() {
  IVORY_STATIC = layer(W, H, (x) => {
    // large flat half circle in sand, kept below the word
    x.fillStyle = C.sand;
    x.beginPath(); x.arc(CX, H + 520, 760, Math.PI, TAU); x.closePath(); x.fill();
    // quarter arcs in the corners
    cornerArcs(x, 0, 0, C.blue, 1, 1);
    cornerArcs(x, W, 0, C.violet, -1, 1);
    cornerArcs(x, 0, H, C.silver, 1, -1);
    cornerArcs(x, W, H, C.blue, -1, -1);
    // thin concentric rings centred on the record
    for (let i = 1; i <= 5; i++) ring(x, OX, OY, 300 + i * 130, 1.5, alpha(C.sand, 0.35));
  });
  // rotating sunburst rays (cream / sand), centred on the record
  const S = 3000, c = S / 2, rays = 36;
  IVORY_SUN = layer(S, S, (x) => {
    for (let i = 0; i < rays; i++) {
      const a0 = i / rays * TAU, a1 = (i + 0.5) / rays * TAU;
      x.fillStyle = i % 2 ? alpha(C.cream, 0.55) : alpha(C.sand, 0.5);
      x.beginPath(); x.moveTo(c, c); x.arc(c, c, c * 0.99, a0, a1); x.closePath(); x.fill();
    }
  });
}

function buildPopStars() {
  const R = rng(77);
  const cols = [C.violet, C.blue, C.sand, C.lilac];
  POP_STARS = [];
  let guard = 0;
  while (POP_STARS.length < 18 && guard++ < 300) {
    const x = R() * W, y = R() * H;
    if (x > 220 && x < 1700 && y > 300 && y < 880) continue;   // keep the word clear
    POP_STARS.push({ x, y, ph: R(), size: 6 + R() * 10, col: cols[(R() * 4) | 0], star: R() > 0.4, rot: R() * TAU });
  }
}

function buildDust() {
  DUST = [];
  for (const h of HOPS) {
    const targets = h.ch === '*' ? GLYPHS.map(g => g.ch) : [h.ch];
    for (const ch of targets) {
      const x = ch === 'O' ? OX : GLYPHS.find(g => g.ch === ch).x;
      const t0 = h.th + h.dur * 0.70;                          // landing moment
      const dir = hash(t0 * 97.3 + x) > 0.5 ? 1 : -1;
      DUST.push({ x, t0, dir });
    }
  }
  DUST.sort((a, b) => a.t0 - b.t0);
}

/* ------------------------------------------------------------------ init */
export function init(env) {
  MEAS = layer(8, 8, () => {}).getContext('2d');

  // measure + lay out the three top words
  MEAS.font = TOP_FONT;
  TOP_LETTERS = [];
  const bounds = [];
  for (const w of TOP_WORDS) {
    const chars = Array.from(w.text);
    const widths = chars.map(ch => MEAS.measureText(ch).width);
    const total = widths.reduce((a, b) => a + b, 0) + TOP_TRACK * (chars.length - 1);
    let start = w.align === 'left' ? w.x : w.align === 'center' ? w.x - total / 2 : w.x - total;
    bounds.push({ x0: start, x1: start + total });
    let cx = start;
    for (let i = 0; i < chars.length; i++) {
      TOP_LETTERS.push({ ch: chars[i], x: cx + widths[i] / 2 });
      cx += widths[i] + TOP_TRACK;
    }
  }
  GAPS = [
    { x0: bounds[0].x1, x1: bounds[1].x0 },
    { x0: bounds[1].x1, x1: bounds[2].x0 }
  ];
  const mt = MEAS.measureText('THE');
  TOP_ASC = Math.ceil(mt.actualBoundingBoxAscent || 74);

  TOP_SPR = TOP_LETTERS.map(L => ({
    x: L.x,
    A: sprite(L.ch, TOP_FONT, PAL.A.top, 12),
    B: sprite(L.ch, TOP_FONT, PAL.B.top, 12)
  }));

  // small-print band + live equaliser bars (unchanged)
  const fBand = '700 28px Grotesk';
  BAND_SPR = BAND_ITEMS.map(s => ({
    A: sprite(s, fBand, PAL.A.band, 4),
    B: sprite(s, fBand, PAL.B.band, 4),
    x: 0
  }));
  const tw = BAND_SPR.map(s => s.A.tw);
  const gap = (SPAN - tw.reduce((a, b) => a + b, 0)) / 3;
  let x = LEFT, idx = 0;
  EQ_BARS = [];
  for (let j = 0; j < BAND_SPR.length; j++) {
    BAND_SPR[j].x = x;
    x += tw[j];
    if (j < BAND_SPR.length - 1) {
      const inner = gap - 34;
      const n = clamp(Math.floor(inner / 9), 3, 18);
      const step = inner / n;
      for (let b = 0; b < n; b++) EQ_BARS.push({ x: x + 17 + step * (b + 0.5), w: Math.max(2, step * 0.5), idx: idx++ });
      x += gap;
    }
  }

  buildBlueArt();
  buildIvoryArt();
  buildPopStars();
  buildDust();
}

/* ------------------------------------------------------------------ score */
function hop(tl, p, th, dur, amp) {
  const up = 110 * amp;
  tl.to(p, { h: REST_H - 78 * amp, sx: 1 + 0.16 * amp, y: OY, duration: dur * 0.18, ease: 'power2.in' }, th);
  tl.to(p, { h: REST_H + 175 * amp, sx: 1 - 0.09 * amp, y: OY - up, duration: dur * 0.34, ease: 'expo.out' }, th + dur * 0.18);
  tl.to(p, { h: REST_H - 46 * amp, sx: 1 + 0.13 * amp, y: OY, duration: dur * 0.18, ease: 'power2.in' }, th + dur * 0.52);
  tl.to(p, { h: REST_H, sx: 1, y: OY, duration: dur * 0.30, ease: 'elastic.out(1,0.6)' }, th + dur * 0.70);
}

const sxFor = (h) => clamp(1 - (h - 500) * 0.0006, 0.72, 1.12);

// one variable-font height wave: 500 -> up/down -> 500, elastic, ~0.24 s
function addWave(tl, p, start, phase, sign) {
  const H = phase === 0 ? [900, 360, 620] : [360, 900, 620];   // alternate letters opposite phase
  const offs = [0, 0.05, 0.12, 0.18];
  const durs = [0.05, 0.07, 0.06, 0.06];
  const eases = ['back.out(2.5)', 'elastic.out(1,0.5)', 'elastic.out(1,0.5)', 'elastic.out(1,0.35)'];
  for (let k = 0; k < 4; k++) {
    const h = k === 3 ? 500 : H[k];
    tl.to(p, {
      h, sx: sxFor(h), rot: sign * (h - 500) * 0.0001,
      duration: durs[k], ease: eases[k]
    }, start + offs[k]);
  }
}

export function score(tl, track) {
  const G = {};
  for (const g of GLYPHS) {
    G[g.ch] = track('s2.' + g.ch, g.ch === 'O'
      ? { x: CX, y: CY, h: 660, sx: 1, sy: 1, rot: 0, tilt: TRAVEL, a: 1 }   // perfect circle R330 at 5.0
      : { x: CX, y: CY, h: 1050, sx: 0.1, sy: 1, rot: 0, tilt: 0, a: 0 });
  }
  const cam = track('s2.cam', { cx: OX, cy: OY, k: 1, roll: 0 });
  const f1 = track('s2.flood1', { r: 0 });
  const f2 = track('s2.flood2', { r: 0, x: OX, y: OY });
  const top = track('s2.top', { dy: 0, a: 1 });
  const rul = track('s2.rules', { a: 0, sx: 0 });
  const band = track('s2.band', { dy: 260, a: 0 });
  const TP = [];
  for (let i = 0; i < 8; i++) TP.push(track('s2.T' + i, { dy: -900, sc: 1.3 }));

  /* ---- 5.0 HIT : blue flood + record flies into the O slot ---- */
  tl.to(f1, { r: 1250, duration: 0.45, ease: 'expo.out' }, 5.0);
  tl.to(G.O, { x: OX, y: OY, h: REST_H, duration: 0.5, ease: 'back.out(1.8)' }, 5.0);
  // squash starts from a perfect circle (1) and reaches impact at 5.05, then elastic recovery
  tl.to(G.O, { sx: 1.34, sy: 0.72, duration: 0.05, ease: 'power2.in' }, 5.0);
  tl.to(G.O, { sx: 1, sy: 1, tilt: 0, duration: 0.60, ease: 'elastic.out(1,0.4)' }, 5.05);

  /* ---- letters pulled out of the record ---- */
  const SPAWN = [5.0, 5.125, 5.25, 5.375];
  const H_START = [1050, 1100, 980, 1060];
  const eBack = ease('back.out(1.8)');
  let si = 0;
  for (const g of GLYPHS) {
    if (g.ch === 'O') continue;
    const ts = SPAWN[si], p = G[g.ch], sgn = si % 2 === 0 ? 1 : -1;
    const k = eBack((ts - 5.0) / 0.5);
    const x0 = lerp(CX, OX, k), y0 = lerp(CY, OY, k);
    tl.set(p, { x: x0, y: y0, h: H_START[si], sx: 0.1, sy: 1, rot: 0.15 * sgn, tilt: 0, a: 0 }, ts);
    tl.fromTo(p, { a: 0 }, { a: 1, duration: 0.07, ease: 'power2.out', immediateRender: false }, ts);
    tl.to(p, { x: g.x, y: OY, duration: 0.55, ease: 'back.out(1.8)' }, ts);
    tl.to(p, { h: 420, duration: 0.26, ease: 'power3.in' }, ts);
    tl.to(p, { h: 560, duration: 0.16, ease: 'expo.out' }, ts + 0.26);
    tl.to(p, { h: REST_H, duration: 0.30, ease: 'elastic.out(1,0.35)' }, ts + 0.42);
    tl.to(p, { sx: 1, duration: 0.60, ease: 'elastic.out(1,0.5)' }, ts);
    tl.to(p, { rot: 0, duration: 0.60, ease: 'elastic.out(1,0.3)' }, ts);
    si++;
  }

  /* ---- 6.0–7.6 bounce : one letter per eighth, then everybody ---- */
  for (const h of HOPS) {
    if (h.ch === '*') { for (const g of GLYPHS) hop(tl, G[g.ch], h.th, h.dur, h.amp); }
    else hop(tl, G[h.ch], h.th, h.dur, h.amp);
  }

  /* ---- 7.5 flip : ivory wipe (colour is handled in draw) ---- */
  tl.to(f2, { r: 1350, duration: 0.40, ease: 'expo.out' }, 7.5);

  /* ---- 8.0–9.24 the big variable-font wave : every letter, all the time ---- */
  for (const T of WAVE_TS) {
    for (let j = 0; j < WAVE_LETTERS.length; j++) {
      const ch = WAVE_LETTERS[j];
      addWave(tl, G[ch], T + j * 0.05, j % 2, j % 2 ? -1 : 1);   // 0.05 s stagger, opposite phase
    }
    // the record answers: R 250 -> 290 and a hop
    tl.to(G.O, { h: 580, y: OY - 45, duration: 0.07, ease: 'back.out(2.5)' }, T);
    tl.to(G.O, { h: 500, y: OY, duration: 0.17, ease: 'elastic.out(1,0.4)' }, T + 0.07);
  }

  /* ---- 9.25–10.0 zoom through the record ---- */
  for (const g of GLYPHS) {
    const p = G[g.ch];
    tl.to(p, { h: REST_H, sx: 1, rot: 0, y: OY, duration: 0.20, ease: 'expo.out' }, 9.42);
    if (g.ch !== 'O') tl.to(p, { x: g.x + (g.x - OX) * 0.30, duration: 0.75, ease: 'power3.in' }, 9.25);
  }
  tl.to(cam, { k: 0.94, duration: 0.15, ease: 'power2.in' }, 9.1);
  tl.to(cam, { cx: CX, cy: CY, k: 1222 / 250, roll: 0.35, duration: 0.75, ease: 'power3.in' }, 9.25);

  /* ---- furniture : rules, THE ART OF, small-print band ---- */
  tl.to(rul, { a: 1, sx: 1, duration: 0.45, ease: 'expo.out' }, 5.3);
  tl.to(band, { dy: 0, a: 1, duration: 0.50, ease: 'expo.out' }, 5.35);
  for (let i = 0; i < 8; i++) {
    const t0 = 5.75 + i * 0.125;
    tl.to(TP[i], { dy: 0, duration: 0.55, ease: 'bounce.out' }, t0);
    tl.to(TP[i], { sc: 1, duration: 0.50, ease: 'elastic.out(1,0.4)' }, t0);
  }
  tl.to(top, { dy: -520, a: 0, duration: 0.45, ease: 'back.in(1.6)' }, 8.0);
  tl.to(band, { dy: 320, a: 0, duration: 0.45, ease: 'back.in(1.6)' }, 8.0);
}

/* ------------------------------------------------------------------ draw */
function applyCam(ctx, cam) {
  ctx.translate(cam.cx, cam.cy);
  ctx.scale(cam.k, cam.k);
  ctx.translate(-OX, -OY);
}

function drawBlueFlood(ctx, t) {
  const f = at('s2.flood1', t);
  const r = f.r;
  if (r <= 0.5) return;
  ctx.save();
  ctx.fillStyle = C.blue;
  ctx.beginPath(); ctx.arc(CX, CY, r, 0, TAU); ctx.fill();
  ring(ctx, CX, CY, r, 18, C.ivory);
  ring(ctx, CX, CY, Math.max(0, r - 38), 12, C.violet);
  ring(ctx, CX, CY, Math.max(0, r - 72), 8, C.sky);
  ctx.restore();
}

function drawWipeRings(ctx, f) {
  const r = f.r;
  if (r <= 0.5) return;
  ctx.save();
  ring(ctx, f.x, f.y, r, 18, C.blue);
  ring(ctx, f.x, f.y, Math.max(0, r - 38), 12, C.violet);
  ring(ctx, f.x, f.y, Math.max(0, r - 72), 8, C.sky);
  ring(ctx, f.x, f.y, Math.max(0, r - 104), 4, alpha(C.ink, 0.5));
  ctx.restore();
}

// rings that emit on every beat and travel outward from the record
function drawTravelRings(ctx, t, cx, cy, cols, amax) {
  const bp = t - Math.floor(t / BEAT) * BEAT;
  const N = 6, SPEED = 470;
  for (let i = 0; i < N; i++) {
    const age = bp + i * BEAT;
    const r = age * SPEED;
    if (r < 3) continue;
    const a = amax * (1 - age / (N * BEAT));
    if (a <= 0.012) continue;
    ring(ctx, cx, cy, r, 7 + i * 1.4, alpha(cols[i % cols.length], a));
  }
}

function drawPopStars(ctx, t) {
  for (const s of POP_STARS) {
    const u = ((t / BEAT) + s.ph) % 1;
    const age = u * BEAT;
    const sc = age < 0.12 ? age / 0.12 : Math.exp(-(age - 0.12) * 9);
    if (sc <= 0.02) continue;
    const r = s.size * sc;
    if (s.star) star4(ctx, s.x, s.y, r, alpha(s.col, 0.8 * sc), 0.2, s.rot);
    else { ctx.fillStyle = alpha(s.col, 0.8 * sc); ctx.beginPath(); ctx.arc(s.x, s.y, r * 0.6, 0, TAU); ctx.fill(); }
  }
}

function drawBlueArt(ctx, t) {
  const fa = smooth(5.05, 5.4, t);                 // only after the flood covers the night
  if (fa <= 0.003) return;
  const o = at('s2.O', t);
  ctx.save();
  ctx.globalAlpha = fa;
  ctx.drawImage(BLUE_ART, 0, 0);
  drawTravelRings(ctx, t, o.x, o.y, BLUE_RING_COLS, 0.5);
  ctx.restore();
}

function drawIvoryArt(ctx, t) {
  const o = at('s2.O', t);
  ctx.save();
  ctx.translate(OX, OY); ctx.rotate(t * 0.12);
  ctx.drawImage(IVORY_SUN, -IVORY_SUN.width / 2, -IVORY_SUN.height / 2);
  ctx.restore();
  ctx.drawImage(IVORY_STATIC, 0, 0);
  drawTravelRings(ctx, t, o.x, o.y, IVORY_RING_COLS, 0.5);
  drawPopStars(ctx, t);
}

function drawBackdropArt(ctx, t, pal) {
  if (pal.key === 'A') drawBlueArt(ctx, t);
  else drawIvoryArt(ctx, t);
}

function drawRecord(ctx, t) {
  const o = at('s2.O', t);
  const R = o.h * 0.5;
  if (R < 1) return;
  drawVinyl(ctx, o.x, o.y, R, {
    rot: recordRot(t), sx: o.sx, sy: o.sy, tilt: o.tilt, label: 1, sheen: 1
  });
}

function drawGlyph(ctx, g, s, cols, ga) {
  if (ga <= 0.004) return;
  const w = letterWidth(g.ch);
  ctx.save();
  ctx.globalAlpha = ga;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.translate(s.x, s.y);
  ctx.rotate(s.rot);
  ctx.scale(s.sx, s.sy);
  ctx.translate(-w / 2, -s.h / 2);
  drawLetter(ctx, g.ch, s.h, cols);
  ctx.restore();
}

function drawLetters(ctx, t, pal) {
  for (const g of GLYPHS) {
    if (g.ch === 'O') continue;                 // the record is the O
    const name = 's2.' + g.ch;
    const a = at(name, t);
    if (a.a <= 0.004) continue;
    for (let k = 3; k >= 1; k--) {              // three colour echoes, back -> front
      const b = at(name, t - ECHO_DT * k);
      if (b.a <= 0.004) continue;
      const d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.h - b.h) * 0.6
              + Math.abs(a.sx - b.sx) * 120 + Math.abs(a.rot - b.rot) * 260;
      if (d < 1) continue;
      const j = 3 - k;
      drawGlyph(ctx, g, b, [alpha(ECHO_COL[j], ECHO_A[j])], clamp(b.a));
    }
    drawGlyph(ctx, g, a, pal.cols, clamp(a.a));
  }
}

// landing dust: 5 small flat dots thrown sideways at the baseline
function drawDust(ctx, t, pal) {
  const baseY = OY + REST_H / 2;
  for (const e of DUST) {
    const p = (t - e.t0) / 0.34;
    if (p < 0 || p > 1) continue;
    const eo = ease('expo.out')(p);
    ctx.fillStyle = alpha(pal.band, (1 - p) * 0.85);
    for (let k = 0; k < 5; k++) {
      const spread = k - 2;
      const px = e.x + e.dir * (24 + k * 20) * eo + spread * 9;
      const py = baseY - Math.sin(p * Math.PI) * (6 + k * 3) + 3;
      const r = Math.max(0.5, (5 - k * 0.7) * (1 - p * 0.5));
      ctx.beginPath(); ctx.ellipse(px, py, r * 1.7, r * 0.7, 0, 0, TAU); ctx.fill();
    }
  }
}

function drawTopBand(ctx, t, pal) {
  const top = at('s2.top', t);
  const ta = clamp(top.a);
  if (ta <= 0.004) return;
  const dy = top.dy;
  const rul = at('s2.rules', t);
  ctx.save();
  ctx.globalAlpha = ta;
  if (rul.a > 0.004) {
    ctx.save();
    ctx.globalAlpha = ta * clamp(rul.a);
    ctx.strokeStyle = pal.rule; ctx.lineWidth = 3; ctx.lineCap = 'round';
    const half = (SPAN / 2) * rul.sx;
    for (let i = 0; i < 2; i++) {
      const y = (i ? 280 : 130) + dy;
      ctx.beginPath(); ctx.moveTo(CX - half, y); ctx.lineTo(CX + half, y); ctx.stroke();
    }
    ctx.fillStyle = pal.tick;
    for (const y of [130 + dy, 280 + dy]) {
      for (const x of [CX - half, CX + half]) ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
    }
    // inter-word separators: a fine rule with a four-point star in the middle
    const ry = TOP_BASE - TOP_ASC / 2 + dy;
    ctx.lineWidth = 2;
    for (const g of GAPS) {
      const cx = (g.x0 + g.x1) / 2;
      const half2 = Math.max(0, (g.x1 - g.x0) / 2 - 20) * rul.sx;
      ctx.beginPath(); ctx.moveTo(cx - half2, ry); ctx.lineTo(cx + half2, ry); ctx.stroke();
      star4(ctx, cx, ry, 9 * Math.max(0.001, rul.sx), pal.tick, 0.2, 0);
    }
    ctx.restore();
  }
  for (let i = 0; i < TOP_SPR.length; i++) {
    const s = at('s2.T' + i, t);
    const spr = TOP_SPR[i][pal.key];
    ctx.save();
    ctx.translate(TOP_SPR[i].x, TOP_BASE + dy + s.dy);
    ctx.scale(s.sc, s.sc);
    ctx.drawImage(spr.c, -spr.w / 2, -spr.ax);
    ctx.restore();
  }
  ctx.restore();

  const b = at('s2.band', t);
  if (b.a <= 0.004) return;
  ctx.save();
  ctx.globalAlpha = clamp(b.a);
  ctx.translate(0, b.dy);
  ctx.strokeStyle = pal.rule; ctx.lineWidth = 2; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(LEFT, 905); ctx.lineTo(RIGHT, 905); ctx.stroke();
  ctx.fillStyle = pal.tick;
  ctx.fillRect(LEFT - 3, 902, 6, 6); ctx.fillRect(RIGHT - 3, 902, 6, 6);
  for (let j = 0; j < BAND_SPR.length; j++) {
    const spr = BAND_SPR[j][pal.key];
    ctx.drawImage(spr.c, BAND_SPR[j].x - spr.pad, 957 - spr.ax);
  }
  const n = EQ_BARS.length;
  for (let i = 0; i < n; i++) {
    const e = EQ_BARS[i];
    const hh = 4 + 22 * spectrum(e.idx, n, t);
    ctx.strokeStyle = pal.eq[i % pal.eq.length];
    ctx.lineWidth = e.w;
    ctx.beginPath(); ctx.moveTo(e.x, 947 - hh); ctx.lineTo(e.x, 947 + hh); ctx.stroke();
  }
  ctx.restore();
}

// radial speed lines for the zoom (screen space)
function drawSpeedLines(ctx, t) {
  const k = seg(t, 9.3, 9.95, 'power2.in');
  if (k <= 0.001) return;
  ctx.save();
  ctx.translate(CX, CY);
  const N = 44;
  const cols = [C.ink, C.violet, C.lilac, C.blue];
  for (let i = 0; i < N; i++) {
    const a = i / N * TAU + hash(i) * 0.1;
    const r0 = 180 + hash(i * 7.7) * 120;
    const r1 = r0 + (200 + hash(i * 3.1) * 1500) * k;
    ctx.strokeStyle = alpha(cols[i % 4], k * 0.7 * (0.4 + hash(i * 1.3) * 0.6));
    ctx.lineWidth = 2 + hash(i * 2.2) * 6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();
}

function picture(ctx, t, pal) {
  drawBackdropArt(ctx, t, pal);
  drawTopBand(ctx, t, pal);
  drawRecord(ctx, t);
  const cam = at('s2.cam', t);
  ctx.save();                                   // camera roll touches letters only
  ctx.translate(OX, OY); ctx.rotate(cam.roll); ctx.translate(-OX, -OY);
  drawLetters(ctx, t, pal);
  ctx.restore();
  drawDust(ctx, t, pal);
}

export function draw(ctx, t) {
  ctx.save();
  drawBackdrop(ctx, t);
  drawBlueFlood(ctx, t);
  const after = t >= 7.9;
  if (after) { ctx.fillStyle = C.ivory; ctx.fillRect(0, 0, W, H); }
  const cam = at('s2.cam', t);
  ctx.save();
  applyCam(ctx, cam);
  if (t >= 7.5 && !after) {
    // circular wipe: draw the lockup twice, the ivory side clipped to the flood
    const f2 = at('s2.flood2', t);
    picture(ctx, t, PAL.A);
    ctx.save();
    ctx.beginPath(); ctx.arc(f2.x, f2.y, Math.max(0, f2.r), 0, TAU); ctx.clip();
    ctx.fillStyle = C.ivory; ctx.fillRect(-600, -600, W + 1200, H + 1200);
    picture(ctx, t, PAL.B);
    ctx.restore();
    drawWipeRings(ctx, f2);
  } else {
    picture(ctx, t, after ? PAL.B : PAL.A);
  }
  ctx.restore();
  drawSpeedLines(ctx, t);
  ctx.restore();
}

/* ------------------------------------------------------------------ fx */
export function fx(t) {
  const cam = at('s2.cam', t);
  const o = at('s2.O', t);
  const zx = cam.cx + (o.x - OX) * cam.k;
  const zy = cam.cy + (o.y - OY) * cam.k;
  let chroma = 0, shake = 0, flash = 0;
  if (t >= 5.0) { const d = t - 5.0; chroma += 0.80 * Math.exp(-d * 5.5); shake += 0.60 * Math.exp(-d * 7); flash += 0.45 * Math.exp(-d * 16); }
  if (t >= 7.5) { const d = t - 7.5; chroma += 0.80 * Math.exp(-d * 5.5); shake += 0.35 * Math.exp(-d * 8); flash += 0.35 * Math.exp(-d * 16); }
  if (t >= 9.25) { const d = t - 9.25; chroma += 0.35 * Math.exp(-d * 6); shake += 0.30 * Math.exp(-d * 7); }
  let pulse = 0;
  for (const th of HOP_T) if (t >= th) pulse = Math.max(pulse, Math.exp(-(t - th) * 11));
  for (const T of WAVE_TS) if (t >= T) pulse = Math.max(pulse, 0.7 * Math.exp(-(t - T) * 9));
  chroma = clamp(chroma + 0.30 * pulse);
  shake = clamp(shake + 0.12 * pulse);
  const zoom = smooth(9.4, 10.0, t);
  let mv = 0;
  for (const g of GLYPHS) {
    const a = at('s2.' + g.ch, t), b = at('s2.' + g.ch, t - 0.05);
    const d = Math.hypot(a.x - b.x, a.y - b.y) / 40 + Math.abs(a.h - b.h) / 220 + Math.abs(a.sx - b.sx) * 6;
    if (d > mv) mv = d;
  }
  const blur = clamp(0.12 + mv * 0.5 + zoom * 0.85);
  const bloom = clamp(0.25 * smooth(8.0, 8.4, t) * (1 - smooth(9.05, 9.3, t)) + 0.30 * zoom);
  return { zoom, zx, zy, chroma, shake, flash: clamp(flash), bloom, print: 0.7, blur };
}
