// src/s8-emblem.js — THE ART OF SOUND · end card · 39.3 → 45.0 s
// Ivory iris closes over the contracted dark scene, becomes ONE minimalist
// record emblem, then Didone-italic credits. Pure function of t.
import {
  W, H, CX, CY, TAU, C, clamp, lerp, alpha, rng, seg, smooth, hash,
  layer, circle, ring, arcBand, roundRect, star4, poly, at, hasTrack
} from './kit.js';

/* ------------------------------------------------------------------ constants */
const INK = C.ink;
const DISC_R = 178, LABEL_R = 64;
const EMB_Y = 335;                 // final emblem centre
const PULSE = 40.55;               // one elastic squash + one ripple
const NAME = 'DAMIANONYX', SUB = 'MOTION DESIGN';
const NAME_SIZE = 200, NAME_LS = 0.05 * NAME_SIZE;
const SUB_SIZE = 58, SUB_LS0 = 0.10 * SUB_SIZE, SUB_LS1 = 0.44 * SUB_SIZE;
const NAME_BASE = 775, SUB_BASE = 885, RULE_Y = 572, RULE_W = 700, RULE_LW = 2.5;
const F_NAME = 'italic 500 208px Didone';
const F_SUB  = 'italic 500 58px Didone';
const F_SMALL = '500 20px Grotesk';
const RAYS = 2600;                 // offscreen sunburst (inscribed r=1300 covers frame)
const BAND = 150;                  // light-sweep band width
const ASC = 260, DESC = 100;       // name mask box (covers Didone swashes)
const PIECE_S = 150, PK = 2;       // contracting fragment sprites

const CORNERS = [
  { text: 'THE ART OF SOUND', x: 84,   y: 76,   align: 'left',  cx: 56,   cy: 69,   dir: -1 },
  { text: '33 1/3 RPM',       x: 1836, y: 76,   align: 'right', cx: 1864, cy: 69,   dir: 1 },
  { text: 'SIDE A',           x: 84,   y: 1016, align: 'left',  cx: 56,   cy: 1009, dir: -1 },
  { text: 'STEREO',           x: 1836, y: 1016, align: 'right', cx: 1864, cy: 1009, dir: 1 }
];

// five hairline groove rings, deliberate gaps, each its own slow spin
const RING_DEF = [
  { r: 160, lw: 2.6, sp:  0.160, a0: 0.0, segs: [[0.15, 2.05], [2.35, 4.30], [4.62, 6.10]] },
  { r: 142, lw: 2.2, sp: -0.110, a0: 0.7, segs: [[0.90, 3.40], [3.75, 5.90]] },
  { r: 124, lw: 2.6, sp:  0.085, a0: 1.9, segs: [[0.00, 1.50], [1.85, 3.90], [4.20, 6.28]] },
  { r: 106, lw: 2.0, sp: -0.060, a0: 2.6, segs: [[0.50, 2.60], [2.95, 5.20]] },
  { r:  88, lw: 2.4, sp:  0.045, a0: 3.4, segs: [[0.00, 2.20], [2.55, 4.40], [4.75, 6.28]] }
];
const TICK_COL = [C.blue, C.violet, C.lilac, C.sky, C.ink, C.silver];

/* ------------------------------------------------------------------ offscreen art */
let paper, raysC, sheenC, labelC, nameMask, sweepLayer, sweepCtx, sweepGrad;
let letters = [], subPrefix = [], rings = [], PIECES = [];
let maskW = 0, maskH = 0, maskX0 = 0, maskY0 = 0, SS = 2;

export async function init(env) {
  SS = (env && env.ss) || 2;
  buildPaper();
  buildRays();
  buildSheen();
  buildLabel();
  buildRings();
  buildPieces();
  measure();
  buildMask();
}

function buildPaper() {
  paper = layer(W, H, (c) => {
    c.fillStyle = C.ivory; c.fillRect(0, 0, W, H);
    const g = c.createRadialGradient(CX, CY, 0, CX, CY, 1150);
    g.addColorStop(0, alpha(C.cream, 0.55));
    g.addColorStop(0.5, alpha(C.cream, 0.10));
    g.addColorStop(1, alpha(C.sand, 0.20));
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.strokeStyle = alpha(C.sand, 0.14); c.lineWidth = 1;
    for (let r = 110; r < 1500; r += 92) { c.beginPath(); c.arc(CX, CY, r, 0, TAU); c.stroke(); }
    const R = rng(90210);
    c.fillStyle = alpha(C.sand, 0.22);
    for (let i = 0; i < 7000; i++) { const x = R() * W, y = R() * H, r = 0.5 + R() * 1.2; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
    c.fillStyle = alpha(C.cream, 0.5);
    for (let i = 0; i < 2500; i++) { const x = R() * W, y = R() * H, r = 0.5 + R() * 1.4; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
  });
}

// sunburst at ~35% of the previous contrast — a whisper, not a statement
function buildRays() {
  raysC = layer(RAYS, RAYS, (c) => {
    c.translate(RAYS / 2, RAYS / 2);
    const N = 24, R = RAYS / 2;
    for (let i = 0; i < N; i++) {
      const a0 = i / N * TAU, a1 = (i + 1) / N * TAU;
      c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R, a0, a1); c.closePath();
      c.fillStyle = (i % 2 === 0) ? alpha(C.cream, 0.14) : alpha(C.sand, 0.046);
      c.fill();
    }
  });
}

// static conic sheen, slightly more visible than before
function buildSheen() {
  const s = DISC_R, k = 2;
  sheenC = layer(s * 2 * k, s * 2 * k, (g) => {
    g.scale(k, k); g.translate(s, s);
    let grad = null;
    if (g.createConicGradient) grad = g.createConicGradient(-0.7, 0, 0);
    if (grad) {
      grad.addColorStop(0.00, alpha(C.ivory, 0));
      grad.addColorStop(0.03, alpha(C.ivory, 0.20));
      grad.addColorStop(0.10, alpha(C.ivory, 0));
      grad.addColorStop(0.46, alpha(C.ivory, 0));
      grad.addColorStop(0.50, alpha(C.ivory, 0.12));
      grad.addColorStop(0.56, alpha(C.ivory, 0));
      grad.addColorStop(1.00, alpha(C.ivory, 0));
      g.fillStyle = grad;
    } else {
      const rg = g.createRadialGradient(0, 0, 0, 0, 0, DISC_R);
      rg.addColorStop(0, alpha(C.ivory, 0.16)); rg.addColorStop(1, alpha(C.ivory, 0));
      g.fillStyle = rg;
    }
    g.beginPath(); g.arc(0, 0, DISC_R, 0, TAU); g.fill();
  });
}

function buildLabel() {
  const s = LABEL_R + 2, k = 3;
  labelC = layer(s * 2 * k, s * 2 * k, (g) => {
    g.scale(k, k); g.translate(s, s);
    circle(g, 0, 0, LABEL_R, C.blue);
    ring(g, 0, 0, LABEL_R * 0.86, 2.0, C.ivory);
    circle(g, 0, 0, 9, C.ivory);
  });
}

function buildRings() {
  const k = 3;
  rings = RING_DEF.map((d) => {
    const pad = d.lw + 2, s = d.r + pad;
    const c = layer(s * 2 * k, s * 2 * k, (g) => {
      g.scale(k, k); g.translate(s, s);
      g.lineCap = 'round'; g.strokeStyle = C.ivory; g.lineWidth = d.lw;
      for (const sg of d.segs) { g.beginPath(); g.arc(0, 0, d.r, sg[0], sg[1]); g.stroke(); }
    });
    return { r: d.r, pad, sp: d.sp, a0: d.a0, c };
  });
}

/* ------------------------------------------------------------------ contracting fragments */
function drawPieceArt(g, i) {
  g.lineCap = 'round'; g.lineJoin = 'round';
  switch (i) {
    case 0: // mini vinyl
      circle(g, 0, 0, 62, C.ink);
      for (const r of [52, 44, 36, 28]) ring(g, 0, 0, r, 1.6, alpha(C.lilac, 0.55));
      circle(g, 0, 0, 22, C.blue); circle(g, 0, 0, 4, C.ivory);
      break;
    case 1: // triangle
      poly(g, [[0, -58], [54, 38], [-54, 38]], C.violet);
      poly(g, [[0, -28], [27, 22], [-27, 22]], C.ivory);
      break;
    case 2: // groove tile
      roundRect(g, -52, -52, 104, 104, 12); g.fillStyle = C.ink; g.fill();
      for (let k = 0; k < 4; k++) {
        g.beginPath(); g.moveTo(-34, -24 + k * 16); g.lineTo(34, -24 + k * 16);
        g.lineWidth = 5; g.strokeStyle = (k === 1 ? C.sky : C.blue); g.stroke();
      }
      circle(g, 30, 34, 7, C.lilac);
      break;
    case 3: // note
      roundRect(g, -50, -50, 100, 100, 14); g.fillStyle = C.violet; g.fill();
      g.save(); g.translate(-12, 26); g.rotate(-0.35);
      g.beginPath(); g.ellipse(0, 0, 17, 12, 0, 0, TAU); g.fillStyle = C.ivory; g.fill();
      g.restore();
      g.beginPath(); g.moveTo(2, 22); g.lineTo(2, -34); g.lineWidth = 7; g.strokeStyle = C.ivory; g.stroke();
      g.beginPath(); g.moveTo(2, -34); g.quadraticCurveTo(30, -26, 26, -2); g.stroke();
      break;
    case 4: // sparkle
      star4(g, 0, 0, 58, C.sky, 0.18, 0);
      star4(g, 0, 0, 24, C.ivory, 0.20, 0.4);
      break;
    case 5: // equaliser tile
      roundRect(g, -52, -52, 104, 104, 12); g.fillStyle = C.ink; g.fill();
      { const hs = [30, 52, 40, 62, 34];
        for (let k = 0; k < 5; k++) { const h = hs[k], x = -36 + k * 18;
          roundRect(g, x, 40 - h, 10, h, 5); g.fillStyle = (k % 2 ? C.lilac : C.blue); g.fill(); } }
      break;
    case 6: // label disc
      circle(g, 0, 0, 56, C.blue);
      ring(g, 0, 0, 42, 3, C.ivory); circle(g, 0, 0, 9, C.ivory);
      circle(g, Math.cos(0.9) * 42, Math.sin(0.9) * 42, 6, C.violet);
      break;
    case 7: // diamond
      poly(g, [[0, -58], [58, 0], [0, 58], [-58, 0]], C.chrome);
      poly(g, [[0, -30], [30, 0], [0, 30], [-30, 0]], C.violet);
      break;
    case 8: // Didone S
      circle(g, 0, 0, 56, C.violet);
      g.font = 'italic 500 96px Didone'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = C.ivory; g.fillText('S', 0, 6);
      break;
    case 9: // broken groove arcs
      circle(g, 0, 0, 58, C.ink);
      g.lineWidth = 4; g.strokeStyle = C.chrome;
      for (const [r, a0, a1] of [[48, 0.2, 2.6], [36, 2.9, 5.6], [24, 0.6, 4.0]]) {
        g.beginPath(); g.arc(0, 0, r, a0, a1); g.stroke();
      }
      circle(g, 0, 0, 7, C.sky);
      break;
    case 10: // rotated square
      poly(g, [[0, -56], [56, 0], [0, 56], [-56, 0]], C.violet);
      ring(g, 0, 0, 40, 2.5, C.ivory); circle(g, 0, 0, 12, C.blue);
      break;
    default: // waveform tile
      roundRect(g, -52, -52, 104, 104, 12); g.fillStyle = C.ink; g.fill();
      { const pts = [[-38, 0], [-26, -26], [-14, 20], [-2, -34], [10, 26], [22, -18], [38, 0]];
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) g.lineTo(pts[k][0], pts[k][1]);
        g.lineWidth = 6; g.strokeStyle = C.sky; g.stroke();
        g.beginPath(); g.moveTo(-38, 34); g.lineTo(38, 34);
        g.lineWidth = 3; g.strokeStyle = alpha(C.lilac, 0.8); g.stroke(); }
      break;
  }
}

function buildPieces() {
  PIECES = [];
  for (let i = 0; i < 12; i++) {
    PIECES.push(layer(PIECE_S * PK, PIECE_S * PK, (g) => {
      g.scale(PK, PK); g.translate(PIECE_S / 2, PIECE_S / 2);
      drawPieceArt(g, i);
    }));
  }
}

/* ------------------------------------------------------------------ measurement */
// kerning-aware, optically centred: tracking is added BETWEEN letters only,
// so the trailing letter-space never shifts the block.
function measure() {
  const mc = document.createElement('canvas').getContext('2d');
  mc.textAlign = 'left'; mc.textBaseline = 'alphabetic';
  mc.font = F_NAME;
  const pre = [0];
  for (let i = 0; i < NAME.length; i++) pre.push(mc.measureText(NAME.slice(0, i + 1)).width);
  const total = pre[NAME.length] + NAME_LS * (NAME.length - 1);
  const x0 = CX - total / 2;
  letters = [];
  for (let i = 0; i < NAME.length; i++) letters.push({ ch: NAME[i], x: x0 + pre[i] + i * NAME_LS, w: pre[i + 1] - pre[i] });
  mc.font = F_SUB;
  subPrefix = [0];
  for (let i = 0; i < SUB.length; i++) subPrefix.push(mc.measureText(SUB.slice(0, i + 1)).width);
}

function buildMask() {
  const first = letters[0], last = letters[letters.length - 1];
  const totalW = (last.x + last.w) - first.x;
  const PAD = 48;
  maskW = Math.ceil(totalW) + PAD * 2;
  maskH = ASC + DESC;
  maskX0 = first.x - PAD;
  maskY0 = NAME_BASE - ASC;
  nameMask = layer(maskW * SS, maskH * SS, (c) => {
    c.scale(SS, SS);
    c.font = F_NAME; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.fillStyle = '#fff';
    for (const L of letters) c.fillText(L.ch, L.x - maskX0, ASC);
  });
  sweepLayer = layer(maskW * SS, maskH * SS, () => {});
  sweepCtx = sweepLayer.getContext('2d');
  sweepGrad = sweepCtx.createLinearGradient(-BAND / 2, 0, BAND / 2, 0);
  sweepGrad.addColorStop(0.00, alpha(C.blue, 0));
  sweepGrad.addColorStop(0.32, alpha(C.blue, 0.85));
  sweepGrad.addColorStop(0.50, alpha(C.ice, 0.95));
  sweepGrad.addColorStop(0.68, alpha(C.blue, 0.85));
  sweepGrad.addColorStop(1.00, alpha(C.blue, 0));
}

/* ------------------------------------------------------------------ score (baked tracks) */
// the iris edge chain, reused (delayed) by the three bold rim rings
function edgeChain(tl, proxy, d, elasticDur) {
  tl.to(proxy, { r: 170, duration: 0.92, ease: 'expo.inOut' }, 39.3 + d);
  tl.to(proxy, { r: 150, duration: 0.08, ease: 'power2.in' }, 40.22 + d);
  tl.to(proxy, { r: DISC_R, duration: elasticDur, ease: 'elastic.out(1,0.4)' }, 40.30 + d);
  tl.to(proxy, { r: 0, duration: 0.10, ease: 'expo.in' }, 40.45 + d);
}

export function score(tl, track) {
  // A · iris 1130 -> 170 -> 150 -> 178 (elastic settle) -> 0.
  // Once the emblem exists the hole is gone: ONE disc, ivory everywhere else.
  const hole = track('s8.hole', { r: 1130 });
  edgeChain(tl, hole, 0, 0.15);

  // A · three bold rim rings following the edge with elastic lag
  edgeChain(tl, track('s8.rimB', { r: 1130 }), 0.05, 0.22);
  edgeChain(tl, track('s8.rimV', { r: 1130 }), 0.10, 0.26);
  edgeChain(tl, track('s8.rimI', { r: 1130 }), 0.15, 0.30);

  // B · emblem glide up to (960,335) with a slight squash, slow spin
  const em = track('s8.emblem', { x: 960, y: 540, sx: 1, sy: 1, rot: 0 });
  tl.to(em, { rot: 0.32, duration: 4.55, ease: 'none' }, 40.45);
  tl.to(em, { y: EMB_Y, duration: 0.6, ease: 'expo.inOut' }, 40.9);
  tl.to(em, { sy: 0.94, sx: 1.045, duration: 0.28, ease: 'sine.out' }, 40.9);
  tl.to(em, { sy: 1, sx: 1, duration: 0.32, ease: 'sine.inOut' }, 41.18);

  // B · hairline stretches out, blue dot travels then rests at the centre
  const rule = track('s8.rule', { w: 0 });
  tl.to(rule, { w: RULE_W, duration: 0.5, ease: 'expo.out' }, 41.2);
  const dot = track('s8.dot', { x: CX - RULE_W / 2, a: 0 });
  tl.to(dot, { a: 1, duration: 0.15, ease: 'power2.out' }, 41.25);
  tl.to(dot, { x: CX + RULE_W / 2, duration: 0.9, ease: 'expo.out' }, 41.3);
  tl.to(dot, { x: CX, duration: 0.6, ease: 'sine.inOut' }, 42.2);

  // C · subtitle tracking expands 0.10em -> 0.44em, mask wipe
  const sub = track('s8.sub', { ls: SUB_LS0, wipe: 0 });
  tl.to(sub, { ls: SUB_LS1, duration: 0.8, ease: 'expo.out' }, 42.5);
  tl.to(sub, { wipe: 1, duration: 0.75, ease: 'expo.out' }, 42.5);

  // D · very slow push-in of the whole card
  const card = track('s8.card', { push: 1 });
  tl.to(card, { push: 1.02, duration: 1.6, ease: 'sine.inOut' }, 43.4);
}

/* ------------------------------------------------------------------ draw */
export function drawFront(ctx, t) {
  if (t < 39.3) return;
  const push = at('s8.card', t).push;
  ctx.save();
  if (push !== 1) { ctx.translate(CX, CY); ctx.scale(push, push); ctx.translate(-CX, -CY); }
  drawIris(ctx, t);
  drawBands(ctx, t);
  drawRim(ctx, t);
  drawTicks(ctx, t);
  drawPieces(ctx, t);
  drawEmblem(ctx, t);
  drawRipple(ctx, t);
  drawRule(ctx, t);
  drawName(ctx, t);
  drawSub(ctx, t);
  drawCorners(ctx, t);
  ctx.restore();
}

// A · warm ivory field with a circular hole; rays open from the emblem centre
function drawIris(ctx, t) {
  const h = Math.max(0, at('s8.hole', t).r);
  const e = at('s8.emblem', t);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  if (h > 0.6) { ctx.moveTo(CX + h, CY); ctx.arc(CX, CY, h, 0, TAU, true); }
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(paper, 0, 0);
  const sc = 1.0 + 0.12 * seg(t, 39.3, 40.6, 'expo.out');
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(t * 0.03);
  ctx.scale(sc, sc);
  ctx.drawImage(raysC, -RAYS / 2, -RAYS / 2);
  ctx.restore();
  ctx.restore();
  const fade = 1 - seg(t, 40.15, 40.4, 'expo.out');
  if (fade > 0.001 && h > 1 && h < 1600) ring(ctx, CX, CY, h, 2.0, alpha(C.cream, 0.5 * fade));
}

// A · ink ring bands snap inwards on sixteenths -> solid record (owned by the emblem after 40.44)
function drawBands(ctx, t) {
  if (t < 39.95) return;
  const h = Math.max(0.001, at('s8.hole', t).r);
  const rim0 = at('s8.hole', 39.95).r;
  ctx.save();
  ctx.beginPath(); ctx.arc(CX, CY, h, 0, TAU); ctx.clip();
  if (t >= 40.32) {
    circle(ctx, CX, CY, h, INK);
  } else {
    const N = 12;
    for (let i = N - 1; i >= 0; i--) {
      const ti = 39.95 + (N - 1 - i) * 0.025;
      const p = seg(t, ti, ti + 0.09, 'back.out(1.8)');
      if (p <= 0) continue;
      const rIn = lerp(rim0 - 3, h * i / N, p);
      const rOut = lerp(rim0, h * (i + 1) / N, p);
      const gap = Math.max(0, 1 - p) * 1.6;
      arcBand(ctx, CX, CY, rIn + gap * 0.5, rOut - gap * 0.5, 0, TAU, INK);
    }
  }
  ctx.restore();
}

// A · 3 bold rings (blue 14 / violet 9 / ink 5) straddling the closing edge
function drawRim(ctx, t) {
  if (t < 39.3) return;
  const a = 1 - seg(t, 40.2, 40.55, 'expo.out');
  if (a <= 0.002) return;
  const defs = [['s8.rimB', 14, C.blue, 0.95], ['s8.rimV', 9, C.violet, 0.90], ['s8.rimI', 5, C.ink, 0.90]];
  for (const [name, lw, col, al] of defs) {
    const r = at(name, t).r;
    if (r > 1 && r < 1600) ring(ctx, CX, CY, r, lw, alpha(col, al * a));
  }
}

// A · 24 short radial ticks spiral in and are swallowed by the rim
function drawTicks(ctx, t) {
  if (t < 39.35 || t > 40.6) return;
  const h = at('s8.hole', t).r;
  const N = 24;
  ctx.save(); ctx.lineCap = 'round';
  for (let i = 0; i < N; i++) {
    const ti = 39.35 + i * 0.022;
    const q = seg(t, ti, ti + 0.55, 'expo.inOut');
    if (q <= 0 || q >= 1) continue;
    const a = i / N * TAU + t * 0.16 + q * 0.9;
    const rOut = h + 26 + 96 * (1 - q);
    const rIn = rOut - 44 * (1 - 0.3 * q);
    const al = Math.pow(1 - q, 0.7) * 0.9 * seg(t, ti, ti + 0.08, 'power2.out');
    const ca = Math.cos(a), sa = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(CX + ca * rIn, CY + sa * rIn);
    ctx.lineTo(CX + ca * rOut, CY + sa * rOut);
    ctx.lineWidth = 5; ctx.strokeStyle = alpha(TICK_COL[i % TICK_COL.length], al); ctx.stroke();
  }
  ctx.restore();
}

// A · 12 fragments from the earlier scenes spiral into the disc and vanish
function drawPieces(ctx, t) {
  if (t < 39.3 || t > 40.6) return;
  for (let i = 0; i < 12; i++) {
    const t0 = 39.30 + i * 0.030, dur = 0.54;
    const u = (t - t0) / dur;
    if (u <= 0 || u >= 1) continue;
    const e = seg(u, 0, 1, 'expo.in');
    const R0 = 1450 + hash(i * 3.7) * 550;
    const r = R0 * (1 - e);
    const a0 = hash(i * 7.3 + 1) * TAU;
    const a = a0 + 2.6 * e;
    const x = CX + Math.cos(a) * r, y = CY + Math.sin(a) * r;
    const sc = lerp(1.0, 0.16, e) * (0.75 + 0.5 * hash(i * 1.9 + 2));
    const rot = a0 + e * 5.0 + i * 0.7;
    const al = smooth(0, 0.07, u) * (1 - smooth(0.8, 1, u));
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(sc, sc);
    ctx.globalAlpha = al;
    ctx.drawImage(PIECES[i], -PIECE_S / 2, -PIECE_S / 2, PIECE_S, PIECE_S);
    ctx.restore();
  }
}

// B · the ONE minimalist record emblem
function drawEmblem(ctx, t) {
  if (t < 40.44) return;
  const e = at('s8.emblem', t);
  const br = 1 + 0.004 * Math.sin(t * 1.7);
  let sx = 1, sy = 1;
  const dt = t - PULSE;                       // one elastic squash pulse
  if (dt > 0) { const w = Math.exp(-4.2 * dt) * Math.sin(dt * 17); sx = 1 + 0.20 * w; sy = 1 - 0.20 * w; }
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(e.rot);
  ctx.scale(e.sx * sx * br, e.sy * sy * br);
  circle(ctx, 0, 0, DISC_R, INK);
  ctx.drawImage(sheenC, -DISC_R, -DISC_R, DISC_R * 2, DISC_R * 2);   // static sheen
  const det = seg(t, 40.5, 40.95, 'expo.out');
  if (det > 0.001) {
    ctx.globalAlpha = det;
    for (const R of rings) {
      const s = R.r + R.pad;
      ctx.save();
      ctx.rotate(R.a0 + t * R.sp);
      ctx.drawImage(R.c, -s, -s, s * 2, s * 2);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  const lp = seg(t, 40.5, 40.85, 'back.out(2)');
  if (lp > 0.001) {
    ctx.save();
    ctx.scale(lp, lp);
    ctx.drawImage(labelC, -LABEL_R, -LABEL_R, LABEL_R * 2, LABEL_R * 2);
    ctx.restore();
  }
  ctx.restore();
}

// D · one clean ripple emitted with the squash pulse
function drawRipple(ctx, t) {
  const age = t - PULSE;
  if (age < 0 || age > 1.9) return;
  const k = age / 1.9;
  const r = DISC_R + 470 * age;
  const lw = 3.2 * Math.pow(1 - k, 1.2);
  if (lw < 0.05) return;
  ctx.beginPath(); ctx.arc(CX, CY, r, 0, TAU);
  ctx.lineWidth = lw; ctx.strokeStyle = alpha(C.blue, 0.55 * (1 - k)); ctx.stroke();
}

// B · thin ink hairline + travelling blue dot resting at the centre
function drawRule(ctx, t) {
  const r = at('s8.rule', t);
  if (r.w < 0.5) return;
  ctx.save();
  ctx.strokeStyle = INK; ctx.lineWidth = RULE_LW; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(CX - r.w / 2, RULE_Y); ctx.lineTo(CX + r.w / 2, RULE_Y); ctx.stroke();
  const d = at('s8.dot', t);
  if (d.a > 0.01) {
    circle(ctx, d.x, RULE_Y, 5, alpha(C.blue, d.a));
    ring(ctx, d.x, RULE_Y, 8.5, 1.2, alpha(C.ivory, 0.8 * d.a));
  }
  ctx.restore();
}

// C · DAMIANONYX — per-letter masked rise, blue/violet echoes, light sweep
function drawName(ctx, t) {
  if (t < 41.5) return;
  const T0 = 41.5, DUR = 0.9, STAG = 0.06;
  ctx.save();
  ctx.font = F_NAME; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  for (let i = 0; i < letters.length; i++) {
    const L = letters[i], st = T0 + i * STAG;
    const p = seg(t, st, st + DUR, 'expo.out');
    if (p <= 0) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(L.x - 70, NAME_BASE - ASC, L.w + 140, ASC + 8);   // invisible baseline mask
    ctx.clip();
    // echoes are exactly under the ink glyph at rest -> crisp, zero fringe
    const lp = clamp((t - st) / DUR), lp2 = clamp((t - 0.12 - st) / DUR);
    const ea = clamp((lp - lp2) * 5);
    if (ea > 0.01) {
      const p1 = seg(t - 0.055, st, st + DUR, 'expo.out');
      const p2 = seg(t - 0.110, st, st + DUR, 'expo.out');
      glyph(ctx, L, p2, C.violet, 0.50 * ea);
      glyph(ctx, L, p1, C.blue, 0.60 * ea);
    }
    glyph(ctx, L, p, INK, 1);
    ctx.restore();
  }
  ctx.restore();
  drawSweep(ctx, t);
}

function glyph(ctx, L, p, color, a) {
  if (p <= 0) return;
  const q = 1 - p;
  ctx.save();
  ctx.translate(L.x, NAME_BASE + 150 * q);
  ctx.rotate(0.12 * q);
  ctx.transform(1, 0, Math.tan(-0.35 * q), 1, 0, 0);
  ctx.fillStyle = alpha(color, a);
  ctx.fillText(L.ch, 0, 0);
  ctx.restore();
}

function drawSweep(ctx, t) {
  if (t < 42.8 || t > 43.45) return;
  const k = seg(t, 42.8, 43.4, 'sine.inOut');
  const bx = lerp(-140, maskW + 140, k);
  const c = sweepCtx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, sweepLayer.width, sweepLayer.height);
  c.setTransform(SS, 0, 0, SS, 0, 0);
  c.save();
  c.translate(bx, maskH / 2); c.rotate(-0.22);
  c.fillStyle = sweepGrad;
  c.fillRect(-BAND / 2, -maskH, BAND, maskH * 2);
  c.restore();
  c.globalCompositeOperation = 'destination-in';
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(nameMask, 0, 0);
  c.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.globalAlpha = 0.95;
  ctx.drawImage(sweepLayer, maskX0, maskY0, maskW, maskH);
  ctx.restore();
}

// C · MOTION DESIGN — alternating directions, expanding tracking, mask wipe
function drawSub(ctx, t) {
  if (t < 42.5) return;
  const s = at('s8.sub', t);
  const ls = s.ls, n = SUB.length;
  const total = subPrefix[n] + ls * (n - 1);   // no trailing space -> optically centred
  const x0 = CX - total / 2;
  const mw = (total + 160) * s.wipe;
  if (mw < 0.5) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(CX - mw / 2, SUB_BASE - 80, mw, 110);
  ctx.clip();
  ctx.font = F_SUB; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  for (let i = 0; i < n; i++) {
    const ch = SUB[i];
    if (ch === ' ') continue;
    const st = 42.5 + i * 0.03;
    const p = seg(t, st, st + 0.5, 'expo.out');
    if (p <= 0) continue;
    const dir = (i % 2) ? 1 : -1;
    const x = x0 + subPrefix[i] + i * ls + dir * 90 * (1 - p);
    const y = SUB_BASE + 20 * (1 - p);
    ctx.fillStyle = alpha(INK, clamp(p * 1.6));
    ctx.fillText(ch, x, y);
  }
  ctx.restore();
}

// C · corner small print with crosses, slide in
function drawCorners(ctx, t) {
  if (t < 43.0) return;
  ctx.save();
  ctx.font = F_SMALL; ctx.textBaseline = 'alphabetic';
  for (let i = 0; i < CORNERS.length; i++) {
    const c = CORNERS[i], st = 43.0 + i * 0.06;
    const p = seg(t, st, st + 0.4, 'expo.out');
    if (p <= 0) continue;
    const dx = c.dir * 46 * (1 - p), a = 0.55 * p;
    ctx.textAlign = c.align;
    ctx.fillStyle = alpha(INK, a);
    ctx.fillText(c.text, c.x + dx, c.y);
    const x = c.cx + dx, y = c.cy;
    ctx.strokeStyle = alpha(INK, a); ctx.lineWidth = 1.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y);
    ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6);
    ctx.stroke();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ fx */
export function fx(t) {
  const zx = CX, zy = CY;
  if (t < 39.3) return { zoom: 0, chroma: 0, shake: 0, print: 0, bloom: 0, blur: 0, zx, zy };
  const zoom = 0.5 * seg(t, 39.35, 39.7, 'expo.out') * (1 - seg(t, 39.7, 40.1, 'expo.inOut'));
  const chroma = t < 40 ? 0 : 0.04 + 0.46 * Math.exp(-(t - 40) * 3.0);
  const shake = t < 40 ? 0 : 0.35 * Math.exp(-(t - 40) * 7);
  let blur = 0;
  if (hasTrack('s8.hole')) {
    const dr = Math.abs(at('s8.hole', t).r - at('s8.hole', t - 1 / 60).r);
    blur = clamp(dr / 26);
  }
  blur = Math.max(blur, 0.4 * seg(t, 40.0, 40.08, 'expo.out') * (1 - seg(t, 40.3, 40.5, 'expo.out')));
  blur = Math.max(blur, 0.3 * seg(t, 41.5, 41.7, 'expo.out') * (1 - seg(t, 42.6, 43.0, 'expo.out')));
  return { zoom, chroma, shake, print: 0.5, bloom: 0.1, blur, zx, zy };
}
