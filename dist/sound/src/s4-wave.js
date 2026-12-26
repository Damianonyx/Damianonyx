// src/s4-wave.js — THE ART OF SOUND · scene 4 (16.0 – 22.0 s)
// skyline bars -> dancing full-frame waveform -> printed iris -> bundle equalisers ->
// illustrated instruments (strip reveal) -> edge-on guitar.
// The picture is a pure function of t: every envelope, echo and trail is derived from t (or a baked track).
import {
  W, H, CX, CY, TAU, BEAT, C, clamp, lerp, smooth, mix, alpha, hash, rng,
  seg, beat, layer, circle, ring, arcBand, star4, poly,
  at, hasTrack
} from './kit.js';
import { N_BARS, barX, BAR_W, skylineH, barColor, drawNight, drawIvory } from './shared.js';
import { initInstruments, instrument } from './instruments.js';

/* ------------------------------------------------------------------ layout */
const MID = (N_BARS - 1) / 2;
const ORDER = ['synth', 'drums', 'trumpet', 'violin', 'sax', 'mic', 'guitar']; // back -> front
const LAYOUT = {
  guitar:  { id: 'guitar',  cx: 960,  cy: 540, h: 930, rot: 0.00,  t0: 19.00 },
  sax:     { id: 'sax',     cx: 430,  cy: 575, h: 700, rot: -0.12, t0: 19.25 },
  trumpet: { id: 'trumpet', cx: 1470, cy: 265, w: 640, rot: -0.20, t0: 19.50 },
  violin:  { id: 'violin',  cx: 1430, cy: 690, h: 640, rot: 0.35,  t0: 20.00 },
  synth:   { id: 'synth',   cx: 360,  cy: 880, w: 700, rot: 0.06,  t0: 19.75 },
  drums:   { id: 'drums',   cx: 1620, cy: 850, w: 560, rot: 0.00,  t0: 20.25 },
  mic:     { id: 'mic',     cx: 700,  cy: 250, h: 420, rot: 0.30,  t0: 20.50 }
};
const NOTE_COLS = [C.ink, C.blue, C.violet, C.sand, C.silver, C.sky];

/* bundles: 48 bars -> 7 mini equalisers, left->right mapped to instruments sorted by cx */
const BARS_PER = 7;
const BUNDLE_SPACING = 26;
const BUNDLE_INST = ['synth', 'sax', 'mic', 'guitar', 'violin', 'trumpet', 'drums'];
const BUNDLE_OF_INST = {};
BUNDLE_INST.forEach((id, b) => { BUNDLE_OF_INST[id] = b; });
const PRINT_COLS = [C.violet, C.blue, C.sky, C.sand, C.silver];
const printColor = (i) => PRINT_COLS[Math.floor(i / 2) % 5];
const bundleOf = (i) => Math.min(6, Math.floor(i / BARS_PER));
const sq = (v) => v * v;

/* ------------------------------------------------------------------ state (built once) */
let READY = false;
let GLOW = null;
const INST = new Map();
const SPR = { note: {}, beam: {} };
let SHAPES = [];
let NOTES = [];
const STATES = Array.from({ length: N_BARS }, () => ({ x: 0, h: 0, w: 0, col: C.silver, off: 0 }));

/** baked-track reader with a pure fallback so the module also works un-baked */
function tk(name, t, fb) { return hasTrack(name) ? at(name, t) : fb; }

/* ------------------------------------------------------------------ score */
export function score(tl, track) {
  // camera: slow roll + push, beat punches, then settle to identity so the paper closes exactly
  const cam = track('s4.cam', { roll: 0, scale: 1, persp: 0 });
  tl.set(cam, { roll: 0, scale: 1, persp: 0 }, 0);
  tl.fromTo(cam, { roll: -0.06, scale: 1.0, persp: 0 },
    { roll: 0.05, scale: 1.12, persp: 1, duration: 2.3, ease: 'sine.inOut', immediateRender: false }, 16.0);
  tl.to(cam, { roll: 0, scale: 1, persp: 0, duration: 0.2, ease: 'power2.inOut' }, 18.3);

  // beat punches on the waveform (never on the paper close)
  const punch = track('s4.punch', { v: 0 });
  tl.set(punch, { v: 0 }, 0);
  for (let b = 33; b <= 36; b++) {
    tl.fromTo(punch, { v: 1 }, { v: 0, duration: 0.34, ease: 'expo.out', immediateRender: false }, b * BEAT);
  }

  // shock front (centre -> edges) at 16.0
  const shock = track('s4.shock', { v: 0 });
  tl.set(shock, { v: 0 }, 0);
  tl.fromTo(shock, { v: 0 }, { v: 1, duration: 0.5, ease: 'expo.out', immediateRender: false }, 16.0);

  // giant breathing sine, 4 lobes — moved to 18.0 – 18.4
  const br = track('s4.breathe', { v: 0 });
  tl.set(br, { v: 0 }, 0);
  tl.fromTo(br, { v: 0 }, { v: 1, duration: 0.15, ease: 'sine.inOut', immediateRender: false }, 17.95);
  tl.to(br, { v: 0, duration: 0.20, ease: 'sine.inOut' }, 18.30);

  // exit: everything flung, guitar spins about its vertical axis to exactly 4.5 pi
  const exit = track('s4.exit', { v: 0 });
  tl.set(exit, { v: 0 }, 0);
  tl.fromTo(exit, { v: 0 }, { v: 1, duration: 0.45, ease: 'expo.in', immediateRender: false }, 21.5);

  const spin = track('s4.spin', { a: 0 });
  tl.set(spin, { a: 0 }, 0);
  tl.fromTo(spin, { a: 0 }, { a: 4.5 * Math.PI, duration: 0.55, ease: 'power3.in', immediateRender: false }, 21.45);

  const gs = track('s4.gscale', { v: 1 });
  tl.set(gs, { v: 1 }, 0);
  tl.fromTo(gs, { v: 1 }, { v: 1.12, duration: 0.60, ease: 'power2.in', immediateRender: false }, 21.4);
}

/* ------------------------------------------------------------------ init */
export async function init(env) {
  await initInstruments();
  for (const id of Object.keys(LAYOUT)) {
    const src = instrument(id);
    if (src && src.canvas) INST.set(id, prepare(src, LAYOUT[id]));
  }
  buildSprites();
  buildShapes();
  buildNotes();
  GLOW = layer(1800, 1800, (c) => {
    const g = c.createRadialGradient(900, 900, 0, 900, 900, 900);
    g.addColorStop(0, alpha(C.blue, 0.55));
    g.addColorStop(0.45, alpha(C.violet, 0.35));
    g.addColorStop(1, alpha(C.violet, 0));
    c.fillStyle = g; c.fillRect(0, 0, 1800, 1800);
  });
  READY = true;
}

/** pre-render silhouette / shadow / echo sprites, sample the contour, and freeze the bundle start geometry */
function prepare(src, layout) {
  const cv = src.canvas, w = src.w, h = src.h;
  const S = cv.width / w;
  const g = cv.getContext('2d');
  const cw = cv.width, ch = cv.height;
  const d = g.getImageData(0, 0, cw, ch).data;

  // top / bottom opaque pixel per canvas column
  const top = new Int32Array(cw).fill(-1);
  const bot = new Int32Array(cw).fill(-1);
  for (let x = 0; x < cw; x++) {
    let a = -1, b = -1;
    for (let y = 0; y < ch; y++) { if (d[(y * cw + x) * 4 + 3] > 40) { a = y; break; } }
    if (a >= 0) for (let y = ch - 1; y >= a; y--) { if (d[(y * cw + x) * 4 + 3] > 40) { b = y; break; } }
    top[x] = a; bot[x] = b;
  }
  const near = new Int32Array(cw);
  let prev = -1;
  for (let x = 0; x < cw; x++) { if (top[x] >= 0) prev = x; near[x] = prev; }
  let next = -1;
  for (let x = cw - 1; x >= 0; x--) {
    if (top[x] >= 0) next = x;
    if (near[x] < 0) near[x] = next;
    else if (next >= 0 && (x - near[x]) > (next - x)) near[x] = next;
  }
  let any = false;
  for (let x = 0; x < cw; x++) {
    const j = near[x] >= 0 ? near[x] : 0;
    top[x] = top[j]; bot[x] = bot[j];
    if (top[j] >= 0) any = true;
  }
  if (!any) for (let x = 0; x < cw; x++) { top[x] = Math.round(ch * 0.25); bot[x] = Math.round(ch * 0.75); }

  // vertical strips: 6 contour samples each
  const n = clamp(Math.round(w / 52), 8, 14);
  const strips = [];
  for (let j = 0; j < n; j++) {
    const x0 = w * j / n, x1 = w * (j + 1) / n;
    const cols = [];
    for (let k = 0; k < 6; k++) {
      const fx = x0 + (k + 0.5) / 6 * (x1 - x0);
      const px = clamp(Math.round(fx * S), 0, cw - 1);
      cols.push({ x: fx, top: top[px] / S, bot: bot[px] / S });
    }
    strips.push({
      j, x0, x1, cx: (x0 + x1) / 2, cols,
      xs: new Float32Array(6), tops: new Float32Array(6), bots: new Float32Array(6),
      color: barColor((j * 3 + n * 2) % N_BARS),
      sx0: 0, sh0: 200, scol: C.violet
    });
  }

  // bundle start geometry: this instrument's mini equaliser frozen at its landing beat
  const b = BUNDLE_OF_INST[src.id];
  const first = b * BARS_PER, last = Math.min(N_BARS, first + BARS_PER), B = last - first;
  const t0 = layout.t0;
  for (let j = 0; j < n; j++) {
    const st = strips[j];
    const f = B > 1 ? j / (n - 1) * (B - 1) : 0;
    const f0 = Math.floor(f), f1 = Math.min(B - 1, f0 + 1), fr = f - f0;
    const off0 = (f0 - (B - 1) / 2) * BUNDLE_SPACING, off1 = (f1 - (B - 1) / 2) * BUNDLE_SPACING;
    const h0 = paperHeight(first + f0, t0), h1 = paperHeight(first + f1, t0);
    st.sx0 = lerp(off0, off1, fr);
    st.sh0 = lerp(h0, h1, fr);
    st.scol = printColor(first + Math.round(f));
    st.color = st.scol;
  }

  // half-resolution tinted sprites (shadow + trail echoes)
  const sw = Math.max(2, Math.round(cw / 2)), sh = Math.max(2, Math.round(ch / 2));
  const tint = (col, a) => layer(sw, sh, (c) => {
    c.drawImage(cv, 0, 0, sw, sh);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = alpha(col, a);
    c.fillRect(0, 0, sw, sh);
  });

  const scale = layout.h ? layout.h / h : layout.w / w;
  return {
    id: src.id, w, h, canvas: cv, S, n, strips, layout, scale,
    barW: 24 / scale,
    shadow: tint(C.ink, 0.25),
    echoA: tint(C.violet, 0.55),
    echoB: tint(C.blue, 0.45)
  };
}

function buildSprites() {
  for (const col of NOTE_COLS) { SPR.note[col] = noteSprite(col, false); SPR.beam[col] = noteSprite(col, true); }
}

/** a properly drawn eighth note / beamed pair, monochrome, centred in its canvas */
function noteSprite(color, beamed) {
  const w = beamed ? 260 : 150, h = 240;
  return layer(w, h, (c) => {
    c.fillStyle = color; c.strokeStyle = color; c.lineCap = 'round';
    if (!beamed) {
      c.save(); c.translate(46, 196); c.rotate(-0.32);
      c.beginPath(); c.ellipse(0, 0, 32, 23, 0, 0, TAU); c.fill(); c.restore();
      c.lineWidth = 11;
      c.beginPath(); c.moveTo(75, 188); c.lineTo(75, 42); c.stroke();
      c.beginPath();
      c.moveTo(75, 42);
      c.bezierCurveTo(130, 76, 122, 130, 92, 152);
      c.bezierCurveTo(114, 106, 106, 78, 75, 66);
      c.closePath(); c.fill();
    } else {
      c.save(); c.translate(52, 200); c.rotate(-0.32);
      c.beginPath(); c.ellipse(0, 0, 30, 22, 0, 0, TAU); c.fill(); c.restore();
      c.save(); c.translate(176, 186); c.rotate(-0.32);
      c.beginPath(); c.ellipse(0, 0, 30, 22, 0, 0, TAU); c.fill(); c.restore();
      c.lineWidth = 11;
      c.beginPath(); c.moveTo(80, 192); c.lineTo(80, 56); c.stroke();
      c.beginPath(); c.moveTo(204, 178); c.lineTo(204, 42); c.stroke();
      poly(c, [[80, 56], [204, 42], [204, 76], [80, 90]], color);
    }
  });
}

/* ------------------------------------------------------------------ poster furniture */
function buildShapes() {
  const S = (type, x, y, r, color, alt, t0, rot = 0, spin = 0.5, drift = 6, phase = 0) =>
    ({ type, x, y, r, color, alt, t0, rot, spin, drift, phase });
  // (central sun + violet ring are drawn earlier, behind the bars, by drawPaperFurniture)
  SHAPES = [
    S('disc',    250,  250, 200, C.blue,   C.ice,    19.25, 0.2,  0.60, 10),
    S('half',   1720,  430, 250, C.silver, C.chrome, 19.50, -0.4, 0.45, 12),
    S('stripes', 330,  980, 300, C.violet, C.lilac,  19.75, 0.1, -0.30, 8),
    S('disc',   1520,  930, 210, C.lilac,  C.cream,  20.00, 0.0,  0.55, 10),
    S('sun',    1760,  170, 160, C.chrome, C.sand,   20.25, 0.3, -0.70, 12),
    S('half',    600,  170, 180, C.sand,   C.cream,  20.50, 0.5,  0.40, 9),
    S('ring',   1120,  180, 130, C.sky,    C.ice,    19.40, 0.0,  0.80, 14),
    S('tri',     150,  700, 120, C.ink,    C.purple, 19.60, 0.2, -0.50, 12),
    S('arc',    1820,  700, 170, C.blue,   C.sky,    19.90, 0.4,  0.65, 10),
    S('disc',    760,  120,  92, C.silver, C.chrome,  20.10, 0.0,  0.90, 16),
    S('half',   1200, 1010, 150, C.blue,   C.ice,    20.30, Math.PI, -0.45, 8),
    S('ring',    420,  480, 110, C.cream,  C.sand,   20.40, 0.0,  0.70, 14),
    S('tri',    1300,  420, 100, C.sand,   C.cream,  20.60, -0.3, 0.55, 12),
    S('arc',     200, 1000, 140, C.lilac,  C.violet, 20.20, 0.6, -0.60, 10),
    S('stripes',1650,  560, 190, C.sky,    C.ice,    19.55, -0.2, 0.35, 12),
    S('disc',    900, 1010, 110, C.chrome, C.silver,  19.85, 0.0, 0.60, 12)
  ];
}

function buildNotes() {
  const r = rng(404);
  NOTES = [];
  for (let i = 0; i < 26; i++) {
    const kind = i % 5;
    NOTES.push({
      x: 90 + r() * 1740, y: 90 + r() * 900, kind,
      s: 0.45 + r() * 0.65,
      rot: (r() - 0.5) * 0.9,
      color: NOTE_COLS[(i * 3) % NOTE_COLS.length],
      t0: 19.0 + Math.floor(i / 4) * 0.25 + r() * 0.10,
      drift: 10 + r() * 26,
      phase: r() * TAU,
      spin: (r() - 0.5) * 4
    });
  }
}

/* ------------------------------------------------------------------ waveform maths */
const beatPhase = (t) => { const p = t / BEAT; return p - Math.floor(p); };
const eighthPhase = (t) => { const p = t / 0.25; return p - Math.floor(p); };
const isOffEighth = (t) => (Math.floor(t / 0.25) & 1) === 1;
const breatheVal = (t) => seg(t, 17.95, 18.10, 'sine.inOut') * (1 - seg(t, 18.30, 18.50, 'sine.inOut'));

/** the dancing spectrum target (90..470). Kick lobe left of centre, moving formants,
 *  group contrast, a left->right mexican wave per beat, smaller off-eighth hits from the right. */
function waveTarget(i, t) {
  const u = i / (N_BARS - 1);
  const pB = beatPhase(t), pE = eighthPhase(t), off = isOffEighth(t);
  const kick = Math.exp(-sq((u - 0.30) / 0.16));
  const f1u = 0.55 + 0.18 * Math.sin(t * 1.3);
  const f2u = 0.80 + 0.10 * Math.cos(t * 0.9);
  const f1 = Math.exp(-sq((u - f1u) / 0.10));
  const f2 = Math.exp(-sq((u - f2u) / 0.08));
  const tilt = 0.35 + 0.65 * Math.exp(-u * 0.9);
  const shape = (0.22 + 0.80 * kick + 0.55 * f1 + 0.42 * f2) * tilt;
  const g = Math.floor(i / 3);
  const gpat = 0.55 + 0.45 * hash(g * 1.7 + 3.1);
  const wc = (i % 3 === 1) ? 1.28 : (i % 3 === 0 ? 0.82 : 1.0);
  const w = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(TAU * (u - pB)));
  const wOff = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(TAU * (1 - u - pE)));
  const wave = off ? wOff : w;
  const envB = 0.45 + 0.55 * Math.exp(-3.4 * pB);          // >=45% of peak between beats
  const envO = off ? 0.62 * Math.exp(-6.0 * pE) : 0;
  const env = Math.max(envB, envO);
  const raw = shape * gpat * wc * wave * env;
  return 90 + 380 * (0.32 + 0.68 * clamp(raw));
}

/** scissor split 17.0–18.0: even bars one way, odd the other, swap at 17.5, lock at 18.0 */
function splitOff(i, t) {
  const amp = seg(t, 17.0, 17.12, 'expo.out') * (1 - seg(t, 17.86, 18.0, 'sine.inOut'));
  if (amp <= 0) return 0;
  const s = 1 - 2 * seg(t, 17.5, 17.62, 'sine.inOut');
  const dir = (i % 2 === 0) ? 1 : -1;
  return 120 * amp * s * dir;
}

/** half-height of bar i at time t. Exactly skylineH(i) at t <= 16. */
function barHeight(i, t, br) {
  const base = skylineH(i);
  if (t <= 16.0) return base;
  const d = Math.abs(i - MID) / MID;
  const arr = 16.0 + 0.30 * d;                 // shock front travels centre -> edges
  if (t < arr) return base;
  const dt = t - arr;
  const k = seg(t, arr, arr + 0.26, 'expo.out');
  let target = waveTarget(i, t) * contour(i, t);
  if (br > 0.0001) {                           // 18.0: one giant breathing sine, 4 lobes
    const lobe = Math.abs(Math.sin(Math.PI * 4 * (i + 0.5) / N_BARS));
    target = lerp(target, 70 + 400 * lobe * (0.75 + 0.25 * Math.sin(t * 5.0)), br);
  }
  let h = lerp(base, target, k);
  h *= 1 + 0.85 * Math.exp(-7 * dt) * (1 - 0.35 * d);   // the jump
  return clamp(h, 6, 520);
}

/** a rolling silhouette over the spectrum, so the wave never settles into a flat block */
function contour(i, t) {
  return clamp(0.70 + 0.31 * Math.sin(i * 0.40 - t * 5.0) + 0.15 * Math.sin(i * 1.13 + t * 3.1) + 0.14 * (hash(i * 3.3) - 0.5), 0.26, 1.12);
}

/** printed waveform on paper: 120..460, still dancing on the beat */
function paperHeight(i, t) {
  return 90 + 370 * clamp((waveTarget(i, t) - 60) / 400) * contour(i, t);
}

/** silver peak-hold: max of the last ~0.5 s, then it falls back */
function peakHold(i, t) {
  let best = -1, bt = t;
  for (let k = 0; k < 8; k++) {
    const tt = t - k * 0.06;
    const h = barHeight(i, tt, breatheVal(tt));
    if (h > best) { best = h; bt = tt; }
  }
  return { h: best, fall: smooth(0, 0.5, t - bt) };
}

/* ------------------------------------------------------------------ bundles */
function gatherK(i, t) {
  const b = bundleOf(i);
  const gs = 18.5 + 0.08 * Math.abs(b - 3);   // guitar (centre) gathers first
  return seg(t, gs, gs + 0.35, 'expo.out');
}
function bundleBarX(i) {
  const b = bundleOf(i), inst = BUNDLE_INST[b];
  const first = b * BARS_PER, B = Math.min(N_BARS, first + BARS_PER) - first;
  const k = i - first;
  return LAYOUT[inst].cx + (k - (B - 1) / 2) * BUNDLE_SPACING;
}

/* ------------------------------------------------------------------ night backdrop extras */
function drawStars(ctx, t, cam, gate) {
  const a = smooth(16.0, 16.4, t) * (1 - seg(t, 18.3, 18.5, t)) * gate;
  if (a <= 0) return;
  const roll = cam.roll * smooth(16.0, 16.2, t);
  ctx.save(); ctx.lineCap = 'round';
  for (let i = 0; i < 70; i++) {
    const x0 = hash(i * 1.37) * W, y0 = hash(i * 2.71) * H * 0.9;
    const sp = 0.5 + hash(i * 3.3);
    const x = ((x0 + roll * 400 * sp + t * 12 * sp) % W + W) % W;
    const len = 2 + Math.abs(roll) * 260 * sp;
    const r = 0.8 + hash(i * 4.1) * 1.4;
    ctx.strokeStyle = alpha([C.ice, C.silver, C.sky][i % 3], 0.5 * a);
    ctx.lineWidth = r;
    ctx.beginPath(); ctx.moveTo(x - len, y0); ctx.lineTo(x, y0); ctx.stroke();
  }
  ctx.restore();
}

function drawNightExtras(ctx, t) {
  const gate = smooth(16.0, 16.2, t) * (1 - seg(t, 18.3, 18.5, t));
  if (gate <= 0) return;
  const cam = tk('s4.cam', t, { roll: 0, scale: 1, persp: 0 });
  // big radial glow, blue -> violet, radius 900, pulsing on beats
  const ga = gate * (0.45 + 0.30 * beat(t, 5));
  ctx.save();
  ctx.globalAlpha = ga;
  const gs = 1 + 0.06 * beat(t, 5);
  ctx.translate(CX, CY); ctx.scale(gs, gs); ctx.drawImage(GLOW, -900, -900);
  ctx.restore();
  // 3 concentric rings radiating from the centre on every beat
  for (let tb = 16.0; tb < 18.5; tb += 0.5) {
    for (let k = 0; k < 3; k++) {
      const d = k * 0.07;
      const p = seg(t, tb + d, tb + d + 0.6, 'expo.out');
      if (p > 0 && p < 1) {
        ring(ctx, CX, CY, 1100 * p, lerp(3, 1, p),
          alpha([C.lilac, C.sky, C.violet][k], (1 - p) * 0.5 * gate));
      }
    }
  }
  drawStars(ctx, t, cam, gate);
}

/* ------------------------------------------------------------------ night waveform */
function nightBar(o, i, t, cam, br) {
  const dx = barX(i) - CX;
  const pitch = 1 + 0.05 * cam.persp * (dx / CX);
  const hf = 1 - 0.12 * cam.persp * Math.abs(dx) / CX;
  o.x = CX + dx * pitch; o.h = barHeight(i, t, br) * hf; o.w = BAR_W; o.col = barColor(i);
  o.off = splitOff(i, t);
}

function ribbon(ctx, t, phase, amp, color, lw, a, yBase) {
  if (a <= 0.001) return;
  ctx.save();
  ctx.beginPath();
  for (let x = -60; x <= W + 60; x += 24) {
    const u = x / W;
    const env = amp * (0.55 + 0.45 * Math.sin(u * 9.0 - t * 2.2 + phase));
    const y = yBase + env * Math.sin(u * TAU * 1.5 + t * 1.7 + phase)
                   + 26 * Math.sin(u * TAU * 4.0 - t * 3.1 + phase * 2);
    if (x === -60) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = alpha(color, a);
  ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

function drawDots(ctx, t) {
  const beats = [16.5, 17.0, 17.5];
  for (let b = 0; b < 3; b++) {
    const tb = beats[b], dt = t - tb;
    if (dt < 0 || dt > 0.95) continue;
    const fade = 1 - smooth(0.6, 0.95, dt);
    for (let i = 0; i < N_BARS; i += 2) {
      const r1 = hash(i * 7.13 + tb * 13.7), r2 = hash(i * 3.7 + tb * 5.1), r3 = hash(i * 9.1 + tb * 2.3);
      const x0 = barX(i) + (r1 - 0.5) * BAR_W;
      const y0 = CY - barHeight(i, tb, breatheVal(tb)) - 6;
      const vx = (r2 - 0.5) * 260, vy = -160 - 260 * r3, g = 900;
      const x = x0 + vx * dt, y = y0 + vy * dt + 0.5 * g * dt * dt;
      const rr = (2.5 + 4 * r1) * fade;
      if (rr <= 0.1) continue;
      circle(ctx, x, y, rr, alpha([C.ice, C.silver, C.sky][i % 3], 0.9 * fade));
    }
  }
}

function drawNightWave(ctx, t, cam, br) {
  const coreA = seg(t, 16.02, 16.25) * (1 - seg(t, 18.30, 18.50));
  const echoA = seg(t, 16.05, 16.30) * (1 - seg(t, 18.30, 18.50));
  const peakA = seg(t, 16.10, 16.40) * (1 - seg(t, 18.20, 18.45));
  const ribA = seg(t, 16.05, 16.35) * (1 - seg(t, 18.30, 18.50));
  const backA = seg(t, 16.10, 16.35) * (1 - seg(t, 18.30, 18.50));
  const reflA = seg(t, 16.20, 16.50) * (1 - seg(t, 18.30, 18.50));

  for (let i = 0; i < N_BARS; i++) nightBar(STATES[i], i, t, cam, br);

  // second, larger + darker copy behind (scale 1.6, parallax, read at t-0.08)
  if (backA > 0.001) {
    ctx.save(); ctx.lineCap = 'round';
    const par = cam.roll * 180;
    for (let i = 0; i < N_BARS; i++) {
      const h = barHeight(i, t - 0.08, breatheVal(t - 0.08)) * 1.6;
      const x = CX + (barX(i) - CX) * 1.6 + par;
      ctx.strokeStyle = alpha((i & 1) ? C.violet : C.blue, 0.35 * backA);
      ctx.lineWidth = BAR_W * 1.6;
      ctx.beginPath(); ctx.moveTo(x, CY - h); ctx.lineTo(x, CY + h); ctx.stroke();
    }
    ctx.restore();
  }

  // echo trails read at t-0.05 / t-0.10
  if (echoA > 0.001) {
    ctx.save(); ctx.lineCap = 'round';
    for (let i = 0; i < N_BARS; i++) {
      const x = STATES[i].x;
      const h1 = barHeight(i, t - 0.05, breatheVal(t - 0.05));
      const h2 = barHeight(i, t - 0.10, breatheVal(t - 0.10));
      ctx.strokeStyle = alpha(C.violet, 0.22 * echoA); ctx.lineWidth = BAR_W * 1.9;
      ctx.beginPath(); ctx.moveTo(x, CY - h1); ctx.lineTo(x, CY + h1); ctx.stroke();
      ctx.strokeStyle = alpha(C.blue, 0.13 * echoA); ctx.lineWidth = BAR_W * 2.8;
      ctx.beginPath(); ctx.moveTo(x, CY - h2); ctx.lineTo(x, CY + h2); ctx.stroke();
    }
    ctx.restore();
  }

  ribbon(ctx, t, 0.0, 300, C.lilac, 6, 0.50 * ribA, CY);   // behind the bars

  // the bars themselves (round caps = stadium strokes), with the scissor offset
  ctx.save(); ctx.lineCap = 'round';
  for (let i = 0; i < N_BARS; i++) {
    const s = STATES[i];
    ctx.strokeStyle = s.col; ctx.lineWidth = s.w;
    ctx.beginPath(); ctx.moveTo(s.x, CY - s.h + s.off); ctx.lineTo(s.x, CY + s.h + s.off); ctx.stroke();
  }
  ctx.restore();

  // lighter core line
  if (coreA > 0.001) {
    ctx.save(); ctx.lineCap = 'round';
    for (let i = 0; i < N_BARS; i++) {
      const s = STATES[i];
      ctx.strokeStyle = alpha(mix(s.col, C.chrome, 0.6), 0.85 * coreA);
      ctx.lineWidth = Math.max(2, s.w * 0.22);
      ctx.beginPath(); ctx.moveTo(s.x, CY - s.h * 0.92 + s.off); ctx.lineTo(s.x, CY + s.h * 0.92 + s.off); ctx.stroke();
    }
    ctx.restore();
  }

  // silver peak-hold caps — never more than 26 px above their bar
  if (peakA > 0.001) {
    ctx.save(); ctx.lineCap = 'round'; ctx.lineWidth = 6;
    for (let i = 0; i < N_BARS; i++) {
      const p = peakHold(i, t);
      const y = CY - p.h + STATES[i].off - 8 - 18 * p.fall;
      const x = STATES[i].x;
      ctx.strokeStyle = alpha(C.silver, 0.85 * peakA);
      ctx.beginPath(); ctx.moveTo(x - BAR_W * 0.45, y); ctx.lineTo(x + BAR_W * 0.45, y); ctx.stroke();
    }
    ctx.restore();
  }

  // reflection line + a faint compressed mirror about the axis
  if (reflA > 0.001) {
    ctx.save();
    ctx.strokeStyle = alpha(C.ice, 0.30 * reflA); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, CY); ctx.lineTo(W, CY); ctx.stroke();
    ctx.translate(CX, CY); ctx.scale(1, -0.45); ctx.lineCap = 'round';
    for (let i = 0; i < N_BARS; i++) {
      const s = STATES[i];
      ctx.strokeStyle = alpha(s.col, 0.10 * reflA); ctx.lineWidth = s.w * 0.9;
      ctx.beginPath(); ctx.moveTo(s.x - CX, -s.h * 0.9); ctx.lineTo(s.x - CX, s.h * 0.9); ctx.stroke();
    }
    ctx.restore();
  }

  ribbon(ctx, t, 2.1, 260, C.ivory, 5, 0.90 * ribA, CY - 40);  // in front
  ribbon(ctx, t, 4.2, 220, C.sky, 7, 0.80 * ribA, CY + 60);

  drawDots(ctx, t);
}

function drawBarsNight(ctx, t) {
  const cam = tk('s4.cam', t, { roll: 0, scale: 1, persp: 0 });
  const punch = tk('s4.punch', t, { v: 0 }).v;
  const br = tk('s4.breathe', t, { v: 0 }).v;
  const gate = smooth(16.0, 16.2, t);               // identity at exactly 16.0
  const roll = cam.roll * gate;
  const sc = 1 + (cam.scale - 1) * gate
    + 0.05 * punch * smooth(16.4, 16.6, t) * (1 - smooth(18.2, 18.4, t));
  ctx.save();
  ctx.translate(CX, CY); ctx.rotate(roll); ctx.scale(sc, sc); ctx.translate(-CX, -CY);
  drawNightWave(ctx, t, cam, br);
  ctx.restore();
}

/* ------------------------------------------------------------------ printed paper bars + iris */
function drawIrisRings(ctx, t, r) {
  if (r <= 0 || r > 1300) return;
  const a = 1 - seg(t, 18.8, 18.95, 'power2.out');
  if (a <= 0) return;
  ring(ctx, CX, CY, r + 14, 20, alpha(C.violet, 0.9 * a));
  ring(ctx, CX, CY, r + 44, 40, alpha(C.blue, 0.85 * a));
}

/** central sunburst + violet ring behind the guitar, growing from 18.75 (behind the bars) */
function drawPaperFurniture(ctx, t) {
  const ex = seg(t, 21.55, 21.99, 'power3.in');     // rings blow outwards with the instruments, the sun closes
  const k = seg(t, 18.75, 19.15, 'back.out(1.6)');
  if (k > 0 && ex < 0.999) {
    ctx.save(); ctx.translate(CX, CY); ctx.rotate(t * 0.03 + 1.2 * ex); ctx.scale(k * (1 - ex), k * (1 - ex));
    shapePath(ctx, { type: 'sun', r: 470, color: C.sand, alt: C.cream });
    ctx.restore();
  }
  const k2 = seg(t, 18.78, 19.20, 'back.out(1.6)');
  if (k2 > 0) {
    ctx.save(); ctx.translate(CX, CY); ctx.rotate(t * 0.05); ctx.scale(k2 * (1 + 2.6 * ex), k2 * (1 + 2.6 * ex));
    shapePath(ctx, { type: 'ring', r: 566, color: C.violet, alt: C.lilac });
    ctx.restore();
  }
}

/** the 48 bars on paper: ink-outlined print colours inside the iris, night colours outside;
 *  they gather into 7 bundles and wait (dancing) until their instrument takes over. */
function drawPaperBars(ctx, t) {
  const rIris = 1150 * seg(t, 18.5, 18.85, 'expo.out');
  ctx.save(); ctx.lineCap = 'round';
  for (let i = 0; i < N_BARS; i++) {
    const b = bundleOf(i), inst = BUNDLE_INST[b], t0 = LAYOUT[inst].t0;
    if (t >= t0) continue;                          // formed -> the instrument draws it
    const g = gatherK(i, t);
    const x = lerp(barX(i), bundleBarX(i), g);
    const h = paperHeight(i, t);
    const inside = Math.abs(x - CX) < rIris * 0.92;
    if (inside) {
      ctx.strokeStyle = alpha(C.ink, 0.9); ctx.lineWidth = BAR_W + 6;
      ctx.beginPath(); ctx.moveTo(x, CY - h); ctx.lineTo(x, CY + h); ctx.stroke();
      ctx.strokeStyle = printColor(i);
    } else {
      ctx.strokeStyle = barColor(i);
    }
    ctx.lineWidth = BAR_W;
    ctx.beginPath(); ctx.moveTo(x, CY - h); ctx.lineTo(x, CY + h); ctx.stroke();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ instruments */
/** two explicit band hops at 21.0 and 21.25 */
function hopEnv(t) {
  let h = 0;
  for (const ht of [21.0, 21.25]) {
    if (t >= ht) { const dt = t - ht; h = Math.max(h, dt < 0.03 ? dt / 0.03 : Math.exp(-8 * (dt - 0.03))); }
  }
  return h;
}

/** full transform of an instrument at time t. Entry = the bundle flies on an arc into place. */
function instXform(P, t) {
  const L = P.layout, t0 = L.t0;
  if (t < t0) return null;
  const e = seg(t, t0, t0 + 0.45, 'expo.out');      // bundle -> instrument flight
  let x = L.cx, y = L.cy, rot = L.rot, s = P.scale;

  // rhythmic hop / tilt, alternating direction every beat
  const active = smooth(t0 + 0.55, t0 + 0.85, t) * (1 - smooth(21.30, 21.45, t));
  const bi = Math.floor(t / BEAT), b = beat(t, 7), dir = (bi & 1) ? 1 : -1;
  y -= 20 * b * active;
  rot += dir * 0.045 * b * active;
  s *= 1 + 0.035 * b * active;

  // the whole band plays together: hop twice
  const hop = hopEnv(t) * (1 - smooth(21.4, 21.5, t));
  y -= 46 * hop; s *= 1 + 0.05 * hop;

  // anticipation dip at 21.4
  const dip = 0.03 * seg(t, 21.4, 21.5, 'power2.out') * (1 - seg(t, 21.5, 21.85, 'power2.out'));
  s *= (1 - dip);

  if (L.id === 'guitar') {
    s *= tk('s4.gscale', t, { v: 1 }).v;
    const a = tk('s4.spin', t, { a: 0 }).a;          // 0 -> 4.5 pi, cos() mirrors for us
    const fs = lerp(1, s, e);
    return { x, y, rot, sx: fs * Math.cos(a), sy: fs };
  }
  const ex = tk('s4.exit', t, { v: 0 }).v;           // expo.in fling
  const dl = Math.hypot(L.cx - CX, L.cy - CY) || 1, ux = (L.cx - CX) / dl, uy = (L.cy - CY) / dl;
  x += ux * ex * 3400; y += uy * ex * 3400;
  rot += ex * 3.4 * (ux < 0 ? -1 : 1);
  s *= 1 + 0.30 * ex;

  if (e < 1) {                                       // arc from the bundle (at CY) to the rest pose
    const bx = L.cx, by = CY;
    const dx = L.cx - bx, dy = L.cy - by, dd = Math.hypot(dx, dy) || 1;
    const px = -dy / dd, py = dx / dd, bow = 140 * Math.sin(Math.PI * e);
    const fx = lerp(bx, x, e) + px * bow, fy = lerp(by, y, e) + py * bow;
    const frot = lerp(0, rot, e) + 0.3 * Math.sin(Math.PI * e) * (dx < 0 ? -1 : 1);
    const fs = lerp(1, s, e);
    return { x: fx, y: fy, rot: frot, sx: fs, sy: fs };
  }
  return { x, y, rot, sx: s, sy: s };
}

function cull(P, tr) {
  if (Math.abs(tr.sx) < 0.002) return true;
  const r = Math.hypot(P.w, P.h) * 0.5 * Math.max(Math.abs(tr.sx), Math.abs(tr.sy));
  return tr.x < -r - 80 || tr.x > W + r + 80 || tr.y < -r - 80 || tr.y > H + r + 80;
}

function drawEcho(ctx, P, tr, a) {
  if (cull(P, tr)) return;
  ctx.save();
  ctx.translate(tr.x, tr.y); ctx.rotate(tr.rot); ctx.scale(tr.sx, tr.sy);
  ctx.globalAlpha = a;
  ctx.drawImage((a > 0.12) ? P.echoA : P.echoB, -P.w / 2, -P.h / 2, P.w, P.h);
  ctx.restore();
}

/** one strip: starts as the bundle's bar -> silhouette contour -> art wipe */
function drawStrip(ctx, P, j, mk, rk) {
  const st = P.strips[j], w = P.w, h = P.h;
  const xs = st.xs, tops = st.tops, bots = st.bots;
  for (let k = 0; k < 6; k++) {
    const c = st.cols[k];
    xs[k] = lerp(st.sx0 + (k / 5 - 0.5) * 24, c.x - w / 2, mk);
    tops[k] = lerp(-st.sh0, c.top - h / 2, mk);
    bots[k] = lerp(st.sh0, c.bot - h / 2, mk);
  }
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(xs[0], tops[0]);
    for (let k = 1; k < 6; k++) ctx.lineTo(xs[k], tops[k]);
    for (let k = 5; k >= 0; k--) ctx.lineTo(xs[k], bots[k]);
    ctx.closePath();
  };
  if (rk <= 0.0001) {
    ctx.fillStyle = st.color; path(); ctx.fill();
    ctx.strokeStyle = alpha(C.ink, 0.5); ctx.lineWidth = 2; path(); ctx.stroke();
    return;
  }

  let xl = Infinity, xr = -Infinity, yT = Infinity, yB = -Infinity;
  for (let k = 0; k < 6; k++) {
    if (xs[k] < xl) xl = xs[k];
    if (xs[k] > xr) xr = xs[k];
    if (tops[k] < yT) yT = tops[k];
    if (bots[k] > yB) yB = bots[k];
  }
  const wy = yT + (yB - yT) * rk;

  const ah = wy - yT;                                 // revealed art, top part
  if (ah > 0.5) {
    ctx.save();
    ctx.beginPath(); ctx.rect(xl, yT, xr - xl, ah); ctx.clip();
    ctx.drawImage(P.canvas, st.x0 * P.S, (yT + h / 2) * P.S, (st.x1 - st.x0) * P.S, ah * P.S,
      xl, yT, xr - xl, ah);
    ctx.restore();
  }
  const bh = yB - wy;                                 // flat print colour still to be developed
  if (bh > 0.5) {
    ctx.save();
    ctx.beginPath(); ctx.rect(xl, wy, xr - xl, bh); ctx.clip();
    ctx.fillStyle = st.color; path(); ctx.fill();
    ctx.strokeStyle = alpha(C.ink, 0.45); ctx.lineWidth = 2; path(); ctx.stroke();
    ctx.restore();
  }
  if (rk < 0.999) {
    ctx.strokeStyle = alpha(C.cream, 0.8 * (1 - rk));
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(xl, wy); ctx.lineTo(xr, wy); ctx.stroke();
  }
}

/** the whole instrument as one seamless image (or per-strip equaliser on the beats) */
function drawArt(ctx, P, t) {
  const w = P.w, h = P.h;
  const b = beat(t, 6);
  const eq = b > 0.32 && t > P.layout.t0 + 0.95 && t < 21.4;
  if (!eq) {
    ctx.drawImage(P.canvas, 0, 0, P.canvas.width, P.canvas.height, -w / 2, -h / 2, w, h);
    return;
  }
  const bi = Math.floor(t / BEAT);
  for (let j = 0; j < P.n; j++) {
    const st = P.strips[j];
    const shift = Math.sin(j * 0.85 + bi * 1.3) * b * 14;
    ctx.drawImage(P.canvas, st.x0 * P.S, 0, (st.x1 - st.x0) * P.S, P.canvas.height,
      st.x0 - w / 2, -h / 2 + shift, st.x1 - st.x0, h);
  }
}

function drawInst(ctx, P, tr, t) {
  if (cull(P, tr)) return;
  const L = P.layout, t0 = L.t0, w = P.w, h = P.h;
  ctx.save();
  ctx.translate(tr.x, tr.y); ctx.rotate(tr.rot); ctx.scale(tr.sx, tr.sy);

  const shA = seg(t, t0 + 0.55, t0 + 0.95);           // ink drop shadow, offset 14 px
  if (shA > 0.001) {
    ctx.save(); ctx.globalAlpha = shA;
    ctx.drawImage(P.shadow, -w / 2 + 14, -h / 2 + 14, w, h);
    ctx.restore();
  }

  const allDone = t >= t0 + (P.n - 1) * 0.007 + 0.38;
  if (!allDone) {
    for (let j = 0; j < P.n; j++) {
      const mStart = t0 + j * 0.007;
      const mk = seg(t, mStart, mStart + 0.20, 'back.out(1.6)');
      const rk = seg(t, mStart + 0.20, mStart + 0.36, 'power2.out');
      drawStrip(ctx, P, j, mk, rk);
    }
  } else {
    drawArt(ctx, P, t);
  }
  ctx.restore();
}

/** landing burst: a small ring + 5 stars/dots fly out from behind each instrument (0.35 s) */
function drawLandings(ctx, t) {
  for (const id of ORDER) {
    const L = LAYOUT[id], lt = L.t0 + 0.45, dt = t - lt;
    if (dt <= 0 || dt >= 0.35) continue;
    const p = dt / 0.35, e = seg(dt, 0, 0.35, 'expo.out'), a = 1 - p;
    ring(ctx, L.cx, L.cy, 60 + 240 * e, lerp(6, 1, p), alpha(C.lilac, 0.7 * a));
    for (let k = 0; k < 5; k++) {
      const ang = hash(id.length * 7 + k * 3.1) * TAU;
      const dist = 40 + 260 * e * (0.6 + 0.4 * hash(k * 1.7));
      const x = L.cx + Math.cos(ang) * dist, y = L.cy + Math.sin(ang) * dist;
      const r = (1 - p) * (8 + 6 * hash(k * 2.3));
      const col = [C.ice, C.silver, C.sky, C.cream, C.lilac][k];
      if (k % 2) star4(ctx, x, y, r * 1.6, col, 0.2, ang); else circle(ctx, x, y, r, col);
    }
  }
}

function drawInstruments(ctx, t) {
  drawLandings(ctx, t);
  const ex = tk('s4.exit', t, { v: 0 }).v;
  for (let i = 0; i < ORDER.length; i++) {
    const P = INST.get(ORDER[i]);
    if (!P) continue;
    if (ex > 0.001) {                               // three trail echoes, read off the baked exit track
      for (let e = 3; e >= 1; e--) {
        const trE = instXform(P, t - e * 0.03);
        if (trE) drawEcho(ctx, P, trE, [0.08, 0.14, 0.22][e - 1]);
      }
    }
    const trM = instXform(P, t);
    if (trM) drawInst(ctx, P, trM, t);
  }
}

/* ------------------------------------------------------------------ poster shapes + notes */
function shapePath(ctx, s) {
  const r = s.r;
  switch (s.type) {
    case 'disc':
      circle(ctx, 0, 0, r, s.color);
      ring(ctx, 0, 0, r * 0.78, r * 0.10, s.alt);
      circle(ctx, 0, 0, r * 0.30, s.alt);
      break;
    case 'ring':
      ring(ctx, 0, 0, r, r * 0.20, s.color);
      ring(ctx, 0, 0, r * 0.62, r * 0.06, s.alt);
      break;
    case 'half':
      arcBand(ctx, 0, 0, 0, r, 0, Math.PI, s.color);
      arcBand(ctx, 0, 0, r * 0.55, r * 0.72, 0, Math.PI, s.alt);
      break;
    case 'sun': {
      const n = 24;
      for (let i = 0; i < n; i++) {
        const a0 = i / n * TAU, a1 = (i + 0.55) / n * TAU;
        poly(ctx, [[0, 0], [Math.cos(a0) * r, Math.sin(a0) * r], [Math.cos(a1) * r, Math.sin(a1) * r]],
          (i & 1) ? s.alt : s.color);
      }
      circle(ctx, 0, 0, r * 0.40, s.color);
      ring(ctx, 0, 0, r * 0.40, r * 0.05, s.alt);
      break;
    }
    case 'stripes': {
      ctx.save();
      ctx.beginPath(); ctx.rect(-r, -r * 0.62, 2 * r, 1.24 * r); ctx.clip();
      ctx.fillStyle = s.color; ctx.fillRect(-r, -r * 0.62, 2 * r, 1.24 * r);
      ctx.strokeStyle = s.alt; ctx.lineWidth = r * 0.14;
      for (let i = -7; i <= 7; i++) {
        ctx.beginPath();
        ctx.moveTo(-r + i * r * 0.32, -r); ctx.lineTo(-r + i * r * 0.32 + r * 0.9, r);
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'tri':
      poly(ctx, [[0, -r], [r * 0.9, r * 0.7], [-r * 0.9, r * 0.7]], s.color);
      poly(ctx, [[0, -r * 0.45], [r * 0.4, r * 0.32], [-r * 0.4, r * 0.32]], s.alt);
      break;
    case 'arc':
      arcBand(ctx, 0, 0, r * 0.55, r, 0.3, Math.PI * 1.5, s.color);
      arcBand(ctx, 0, 0, r * 0.30, r * 0.45, 0.3, Math.PI * 1.5, s.alt);
      break;
  }
}

function drawShapes(ctx, t) {
  const ex = seg(t, 21.5, 21.95, 'expo.in');
  for (let i = 0; i < SHAPES.length; i++) {
    const s = SHAPES[i];
    const k = seg(t, s.t0, s.t0 + 0.40, 'back.out(2.0)');
    if (k <= 0.0001) continue;
    const dx = s.x - CX, dy = s.y - CY, dl = Math.hypot(dx, dy) || 1;
    const x = s.x + dx / dl * ex * 3400 + Math.sin(t * 0.7 + s.phase) * s.drift;
    const y = s.y + dy / dl * ex * 3400 + Math.cos(t * 0.6 + s.phase) * s.drift;
    if (x < -s.r * 2 || x > W + s.r * 2 || y < -s.r * 2 || y > H + s.r * 2) continue;
    const rot = s.rot + Math.sin(t * 0.5 + s.phase) * 0.05 + ex * s.spin * 3;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(k * (1 + 0.2 * ex), k * (1 + 0.2 * ex));
    shapePath(ctx, s);
    ctx.restore();
  }
}

function drawNotes(ctx, t) {
  const ex = seg(t, 21.5, 21.95, 'expo.in');
  const hop = hopEnv(t);
  for (let i = 0; i < NOTES.length; i++) {
    const n = NOTES[i];
    const k = seg(t, n.t0, n.t0 + 0.35, 'back.out(2.2)');
    if (k <= 0.0001) continue;
    const dx = n.x - CX, dy = n.y - CY, dl = Math.hypot(dx, dy) || 1;
    const x = n.x + dx / dl * ex * 3600 + Math.sin(t * 0.8 + n.phase) * n.drift;
    const y = n.y + dy / dl * ex * 3600 + Math.cos(t * 0.7 + n.phase) * n.drift * 0.8 - 70 * hop;
    if (x < -220 || x > W + 220 || y < -220 || y > H + 220) continue;
    const rot = n.rot + Math.sin(t * 0.6 + n.phase) * 0.12 + ex * n.spin;
    const sc = k * n.s * (1 + 0.3 * ex);
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(sc, sc);
    if (n.kind === 0) ctx.drawImage(SPR.note[n.color], -75, -120);
    else if (n.kind === 1) ctx.drawImage(SPR.beam[n.color], -130, -120);
    else if (n.kind === 2) star4(ctx, 0, 0, 60, n.color, 0.16, 0);
    else if (n.kind === 3) poly(ctx, [[0, -58], [52, 36], [-52, 36]], n.color);
    else circle(ctx, 0, 0, 16, n.color);
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ draw */
export function draw(ctx, t) {
  if (!READY) return;

  if (t < 18.5) {
    drawNight(ctx, t);
    drawNightExtras(ctx, t);
    drawBarsNight(ctx, t);
  } else {
    const rIris = 1150 * seg(t, 18.5, 18.85, 'expo.out');
    if (rIris < 1250) { drawNight(ctx, t); drawNightExtras(ctx, t); }
    // ivory iris opens from the centre; inside: paper + furniture, outside: night
    ctx.save();
    ctx.beginPath(); ctx.arc(CX, CY, Math.max(0.5, rIris), 0, TAU); ctx.clip();
    drawIvory(ctx, t);
    drawPaperFurniture(ctx, t);
    ctx.restore();
    drawIrisRings(ctx, t, rIris);
    drawPaperBars(ctx, t);
  }

  if (t >= 19.0) {
    drawShapes(ctx, t);
    drawNotes(ctx, t);
    drawInstruments(ctx, t);
  }
}

/* ------------------------------------------------------------------ fx */
export function fx(t) {
  const g16 = smooth(16.0, 16.12, t);               // nothing extra at the exact 16.0 hand-over
  const s16 = t >= 16.0 ? Math.exp(-3.2 * (t - 16.0)) : 0;
  const s185 = t >= 18.5 ? Math.exp(-3.5 * (t - 18.5)) : 0;
  const s19 = t >= 19.0 ? Math.exp(-4.0 * (t - 19.0)) : 0;
  const zoomK = t >= 21.4 ? seg(t, 21.4, 22.0, 'power2.in') : 0;
  const fling = t >= 21.5 ? seg(t, 21.5, 21.95, 'expo.in') : 0;
  return {
    zoom: 0.5 * zoomK, zx: CX, zy: CY,
    chroma: clamp(g16 * (0.35 * beat(t, 5) * (t < 21.4 ? 1 : 0) + 0.7 * s16 + 0.6 * s185 + 0.25 * s19)),
    shake: clamp(g16 * 0.4 * s16 + 0.4 * s19 + 0.25 * fling),
    flash: Math.min(0.2, 0.15 * s185 + 0.15 * seg(t, 21.9, 22.0, 'power2.in')),
    bloom: 0.15 * seg(t, 18.5, 19.2, 'power2.out'),
    print: 0.7 * seg(t, 18.5, 19.0, 'power2.out'),
    blur: clamp(0.25 + 0.45 * zoomK + 0.30 * g16 * s16 + 0.25 * fling)
  };
}
