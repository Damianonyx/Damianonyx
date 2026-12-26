// src/s1-record.js — THE ART OF SOUND · scene 1 (0.0–5.0 s)
// A spinning illustrated record, alive: macro needle-drop, whip pull-back, beat groove, swallow.
import {
  W, H, CX, CY, TAU, BEAT, C, clamp, lerp, smooth, seg, ease, beat, spectrum, rng, hash,
  layer, circle, ring, arcBand, star4, poly, roundRect, halftone, alpha, mix, at, hasTrack
} from './kit.js';
import { drawVinyl, recordRot } from './vinyl.js';

const sq = (v) => v * v;

/* ------------------------------------------------------------------ static art */
let SUNBURST, GLOW, HALFTONE, VIGNETTE;
let ARM, ARM_SHADOW, PIVOT;
let ARM_W = 660, ARM_H = 210, ARM_OX = 200, ARM_OY = 96;
let ARM_L = 410.7, ARM_A0 = 2.6333, ARM_LIFT_K = 358;
const PIV = { x: 1530, y: 150 };                 // tonearm pivot (stage units)
const NEEDLE = { x: 1171, y: 350 };              // stylus contact: r=285, upper-right of platter
const HS_A = -0.35, HS_TIP = [100, 44];          // headshell angle + stylus tip in shell space
let HS_X = 301.7, HS_Y = -7.04;                  // headshell origin in arm space
const TILE = 90, TILE_PAD = 5, TILE_S = TILE + TILE_PAD * 2;
let TILES = [];
const STARS = [];
const SB_R = 1180;

const ARC_COLS = [C.blue, C.sky, C.ivory, C.silver, C.violet, C.purple];
const INNER_COLS = [C.ivory, C.sky, C.lilac, C.silver, C.blue, C.cream];
const SPIRAL_COLS = [C.lilac, C.silver, C.ice, C.sky];
const CORNERS = [[0, 0, 0], [W, 0, Math.PI / 2], [W, H, Math.PI], [0, H, Math.PI * 1.5]];
const PAIRS = [
  [C.blue, C.ivory], [C.ivory, C.blue], [C.sky, C.purple], [C.lilac, C.ink],
  [C.silver, C.violet], [C.cream, C.violet], [C.ice, C.blue], [C.sand, C.purple]
];
const WAVE_BASE = [375, 405, 440, 480, 525];
const WAVE_LW = [8, 6, 5, 4, 3];
const WAVE_COL = [C.blue, C.ivory, C.sky, C.lilac, C.silver];
const WAVE_AMP = [22, 26, 30, 34, 38];
const SHOCK_T = [1.0, 2.0, 4.0];

/* ------------------------------------------------------------------ init */
export function init(env) {
  ARM_L = Math.hypot(NEEDLE.x - PIV.x, NEEDLE.y - PIV.y);
  ARM_A0 = Math.atan2(NEEDLE.y - PIV.y, NEEDLE.x - PIV.x);
  ARM_LIFT_K = -ARM_L * Math.cos(ARM_A0);        // dy/dangle at the stylus
  const ca = Math.cos(HS_A), sa = Math.sin(HS_A);
  HS_X = ARM_L - (HS_TIP[0] * ca - HS_TIP[1] * sa);
  HS_Y = -(HS_TIP[0] * sa + HS_TIP[1] * ca);
  ARM_W = Math.ceil(ARM_OX + ARM_L + 34);

  // 1 · sunburst: 48 wedges, alternating ink / ink->purple
  SUNBURST = layer(SB_R * 2, SB_R * 2, (c) => {
    c.translate(SB_R, SB_R);
    const alt = mix(C.ink, C.purple, 0.62);
    for (let i = 0; i < 48; i++) {
      const a0 = i / 48 * TAU, a1 = (i + 1) / 48 * TAU;
      c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, SB_R, a0, a1); c.closePath();
      c.fillStyle = (i & 1) ? alt : C.ink; c.fill();
    }
  });

  // 2 · violet centre glow (pulsed at draw time)
  GLOW = layer(1600, 1600, (c) => {
    const g = c.createRadialGradient(800, 800, 0, 800, 800, 800);
    g.addColorStop(0, alpha(C.violet, 0.95));
    g.addColorStop(0.35, alpha(C.violet, 0.42));
    g.addColorStop(0.7, alpha(C.purple, 0.14));
    g.addColorStop(1, alpha(C.purple, 0));
    c.fillStyle = g; c.fillRect(0, 0, 1600, 1600);
  });

  // 3 · vignette
  VIGNETTE = layer(W, H, (c) => {
    const g = c.createRadialGradient(CX, CY, 380, CX, CY, 1180);
    g.addColorStop(0, alpha(C.night, 0));
    g.addColorStop(0.6, alpha(C.night, 0.35));
    g.addColorStop(1, alpha(C.night, 0.88));
    c.fillStyle = g; c.fillRect(0, 0, W, H);
  });

  // 4 · halftone dots growing toward the corners
  HALFTONE = layer(W, H, (c) => {
    halftone(c, 0, 0, W, H, 26, (u, v) => {
      const d = Math.hypot((u - 0.5) * W, (v - 0.5) * H) / 700;
      return smooth(0.34, 1.05, d) * 10.5;
    }, alpha(C.purple, 0.9), 0.4);
  });

  buildArm();
  buildTiles();
  buildStars();
}

/* ------------------------------------------------------------------ tonearm art */
function shellPath(c) {
  c.beginPath();
  c.moveTo(9, -26); c.lineTo(87, -19); c.quadraticCurveTo(96, -18, 96, -10);
  c.lineTo(96, 10); c.quadraticCurveTo(96, 18, 87, 19); c.lineTo(9, 26);
  c.quadraticCurveTo(0, 26, 0, 18); c.lineTo(0, -18); c.quadraticCurveTo(0, -26, 9, -26);
  c.closePath();
}

function buildArm() {
  const L = ARM_L;
  ARM = layer(ARM_W, ARM_H, (c) => {
    c.translate(ARM_OX, ARM_OY);
    c.lineJoin = 'round'; c.lineCap = 'round';

    /* -- counterweight: ridged cylinder behind the pivot -- */
    roundRect(c, -104, -14, 76, 28, 9); c.fillStyle = C.steel; c.fill();
    c.strokeStyle = alpha(C.ink, 0.5); c.lineWidth = 3; c.stroke();
    const cwPath = () => { roundRect(c, -170, -33, 98, 66, 15); };
    cwPath(); c.fillStyle = C.steel; c.fill();
    c.strokeStyle = alpha(C.ink, 0.65); c.lineWidth = 3.5; c.stroke();
    c.save(); cwPath(); c.clip();
    for (let x = -164; x < -78; x += 11) {
      c.beginPath(); c.moveTo(x, -34); c.lineTo(x, 34);
      c.strokeStyle = alpha(C.ink, 0.26); c.lineWidth = 4.5; c.stroke();
      c.beginPath(); c.moveTo(x + 4.5, -34); c.lineTo(x + 4.5, 34);
      c.strokeStyle = alpha(C.chrome, 0.30); c.lineWidth = 2; c.stroke();
    }
    c.fillStyle = alpha(C.chrome, 0.5); c.fillRect(-170, -31, 98, 11);
    c.fillStyle = alpha(C.violet, 0.38); c.fillRect(-170, 4, 98, 7);
    c.fillStyle = alpha(C.ink, 0.28); c.fillRect(-170, 17, 98, 16);
    c.restore();
    roundRect(c, -180, -25, 16, 50, 7); c.fillStyle = C.silver; c.fill();
    c.strokeStyle = alpha(C.ink, 0.5); c.lineWidth = 3; c.stroke();

    /* -- collar -- */
    roundRect(c, 2, -20, 42, 40, 9); c.fillStyle = C.silver; c.fill();
    c.strokeStyle = alpha(C.ink, 0.55); c.lineWidth = 3; c.stroke();
    c.fillStyle = alpha(C.chrome, 0.8); c.fillRect(6, -16, 34, 7);
    c.fillStyle = alpha(C.violet, 0.4); c.fillRect(6, 8, 34, 6);

    /* -- S-curved tube: ink edge, steel body, chrome highlight, violet reflection -- */
    const tube = () => {
      c.beginPath(); c.moveTo(36, 0);
      c.bezierCurveTo(94, -44, 150, 38, 208, 4);
      c.bezierCurveTo(246, -12, 274, -12, L - 96, -6);
    };
    c.strokeStyle = alpha(C.ink, 0.85); c.lineWidth = 25; tube(); c.stroke();
    c.strokeStyle = C.steel; c.lineWidth = 20; tube(); c.stroke();
    c.save(); c.translate(0, -4.5); c.strokeStyle = alpha(C.chrome, 0.95); c.lineWidth = 6; tube(); c.stroke(); c.restore();
    c.save(); c.translate(0, 5); c.strokeStyle = alpha(C.violet, 0.55); c.lineWidth = 3.5; tube(); c.stroke(); c.restore();
    c.save(); c.translate(0, 8); c.strokeStyle = alpha(C.ink, 0.30); c.lineWidth = 3; tube(); c.stroke(); c.restore();

    /* -- headshell, angled 20°: lift, cartridge, shell, stripe, screws, stylus -- */
    c.save(); c.translate(HS_X, HS_Y); c.rotate(HS_A);
    c.strokeStyle = C.steel; c.lineWidth = 8;
    c.beginPath(); c.moveTo(36, -18); c.quadraticCurveTo(12, -54, -24, -44); c.stroke();
    c.strokeStyle = alpha(C.chrome, 0.9); c.lineWidth = 3;
    c.beginPath(); c.moveTo(34, -21); c.quadraticCurveTo(10, -57, -24, -47); c.stroke();
    circle(c, -24, -44, 5, C.silver);
    roundRect(c, 20, 14, 64, 28, 7); c.fillStyle = C.ink; c.fill();
    roundRect(c, 74, 17, 12, 22, 4); c.fillStyle = C.silver; c.fill();
    c.fillStyle = alpha(C.lilac, 0.55); c.fillRect(26, 20, 40, 4);
    c.strokeStyle = C.chrome; c.lineWidth = 3.5;
    c.beginPath(); c.moveTo(78, 38); c.lineTo(98, 43); c.stroke();
    shellPath(c); c.fillStyle = C.ivory; c.fill();
    c.strokeStyle = alpha(C.ink, 0.7); c.lineWidth = 3.5; c.stroke();
    c.beginPath(); c.moveTo(10, -6.5); c.lineTo(90, -4.5); c.lineTo(90, 4.5); c.lineTo(10, 6.5); c.closePath();
    c.fillStyle = C.blue; c.fill();
    c.strokeStyle = alpha(C.cream, 0.9); c.lineWidth = 2;
    c.beginPath(); c.moveTo(11, 0); c.lineTo(89, 0); c.stroke();
    for (let s = 0; s < 2; s++) {
      const sy = s ? 16 : -16;
      circle(c, 16, sy, 5.2, C.chrome);
      ring(c, 16, sy, 5.2, 1.6, alpha(C.ink, 0.6));
      c.strokeStyle = alpha(C.ink, 0.7); c.lineWidth = 1.6;
      c.beginPath(); c.moveTo(12.5, sy); c.lineTo(19.5, sy); c.stroke();
    }
    circle(c, HS_TIP[0], HS_TIP[1], 3.4, C.ice);   // stylus tip = arm-space (L, 0)
    circle(c, HS_TIP[0], HS_TIP[1], 1.5, C.ink);
    c.restore();
  });

  ARM_SHADOW = layer(ARM_W, ARM_H, (c) => {
    c.drawImage(ARM, 0, 0);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = alpha(C.ink, 0.5); c.fillRect(0, 0, ARM_W, ARM_H);
  });

  /* -- big layered pivot base, radius 64, engraved torque scale -- */
  PIVOT = layer(200, 200, (c) => {
    c.translate(100, 100);
    c.lineJoin = 'round'; c.lineCap = 'round';
    circle(c, 7, 11, 70, alpha(C.ink, 0.45));
    circle(c, 0, 0, 64, C.silver);
    ring(c, 0, 0, 64, 3, alpha(C.ink, 0.5));
    circle(c, 0, 0, 57, C.steel);
    ring(c, 0, 0, 57, 2, alpha(C.ink, 0.35));
    for (let i = 0; i < 48; i++) {
      const a = i / 48 * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const major = i % 4 === 0;
      const r0 = major ? 42 : 47;
      c.beginPath(); c.moveTo(ca * r0, sa * r0); c.lineTo(ca * 54, sa * 54);
      c.strokeStyle = alpha(C.ink, major ? 0.7 : 0.42); c.lineWidth = major ? 2.6 : 1.4; c.stroke();
    }
    poly(c, [[0, -57], [5.5, -45], [-5.5, -45]], C.blue);
    circle(c, 0, 0, 38, C.chrome);
    ring(c, 0, 0, 38, 2, alpha(C.ink, 0.3));
    circle(c, 0, 0, 29, C.steel);
    circle(c, 0, 0, 20, C.ink);
    ring(c, 0, 0, 20, 2, alpha(C.lilac, 0.5));
    circle(c, 0, 0, 12, C.silver);
    ring(c, 0, 0, 12, 1.6, alpha(C.ink, 0.35));
    circle(c, 0, 0, 5, C.chrome);
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * TAU + 0.5;
      circle(c, Math.cos(a) * 60, Math.sin(a) * 60, 3.4, alpha(C.ink, 0.5));
    }
  });
}

/* ------------------------------------------------------------------ retro tiles */
function drawPattern(c, type, A, B) {
  c.save();
  c.translate(TILE_PAD, TILE_PAD);
  c.beginPath(); c.rect(0, 0, TILE, TILE); c.clip();
  c.lineJoin = 'round';
  const s = TILE / 4;
  switch (type) {
    case 0: // quarter circle
      c.fillStyle = A; c.fillRect(0, 0, TILE, TILE);
      c.fillStyle = B; c.beginPath(); c.moveTo(0, TILE); c.arc(0, TILE, TILE, -Math.PI / 2, 0); c.closePath(); c.fill();
      break;
    case 1: // half circle
      c.fillStyle = A; c.fillRect(0, 0, TILE, TILE);
      c.fillStyle = B; c.beginPath(); c.arc(TILE / 2, TILE / 2, TILE / 2, 0, Math.PI); c.closePath(); c.fill();
      break;
    case 2: // two triangles
      c.fillStyle = A; c.fillRect(0, 0, TILE, TILE);
      poly(c, [[0, 0], [TILE, 0], [0, TILE]], B);
      break;
    case 3: // diagonal stripes
      c.fillStyle = A; c.fillRect(0, 0, TILE, TILE);
      c.strokeStyle = B; c.lineWidth = TILE * 0.16;
      for (let k = -2; k < 6; k++) {
        const o = k * TILE * 0.324;
        c.beginPath(); c.moveTo(o - 20, TILE + 10); c.lineTo(o + TILE + 10, -10); c.stroke();
      }
      break;
    case 4: // concentric quarter arcs
      c.fillStyle = A; c.fillRect(0, 0, TILE, TILE);
      c.strokeStyle = B; c.lineWidth = TILE * 0.12;
      for (let r = TILE * 0.19; r <= TILE; r += TILE * 0.243) { c.beginPath(); c.arc(0, 0, r, 0, Math.PI / 2); c.stroke(); }
      break;
    case 5: // dot grid
      c.fillStyle = A; c.fillRect(0, 0, TILE, TILE);
      c.fillStyle = B;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) circle(c, TILE * (0.19 + 0.31 * i), TILE * (0.19 + 0.31 * j), TILE * 0.108, B);
      break;
    case 6: // plus
      c.fillStyle = A; c.fillRect(0, 0, TILE, TILE);
      c.fillStyle = B; c.fillRect(TILE * 0.35, TILE * 0.08, TILE * 0.30, TILE * 0.84);
      c.fillRect(TILE * 0.08, TILE * 0.35, TILE * 0.84, TILE * 0.30);
      break;
    default: // checker
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        c.fillStyle = ((i + j) & 1) ? A : B; c.fillRect(i * s, j * s, s + 0.5, s + 0.5);
      }
  }
  c.strokeStyle = alpha(C.night, 0.35); c.lineWidth = 3;
  c.strokeRect(0, 0, TILE, TILE);
  c.restore();
}
function buildTiles() {
  TILES = [];
  for (let i = 0; i < 24; i++) {
    const p = PAIRS[i % 8];
    TILES.push([
      layer(TILE_S, TILE_S, (c) => drawPattern(c, i % 8, p[0], p[1])),
      layer(TILE_S, TILE_S, (c) => drawPattern(c, i % 8, p[1], p[0]))
    ]);
  }
}

/* ------------------------------------------------------------------ stars */
function buildStars() {
  const R = rng(90210);
  STARS.length = 0;
  const cols = [C.ivory, C.ice, C.lilac, C.chrome, C.silver];
  for (let i = 0; i < 150; i++) {
    STARS.push({
      a: R() * TAU, r0: 360 + R() * 980, sp: 6 + R() * 22,
      size: 1.1 + R() * 2.4, kind: R() < 0.2 ? 1 : 0,
      col: cols[(R() * cols.length) | 0],
      ph: R() * TAU, rate: 0.7 + R() * 2.6,
      d: R() * 0.35, d2: 0.30 + R() * 0.35
    });
  }
}

/* ------------------------------------------------------------------ backdrop */
export function drawBackdrop(ctx, t) {
  ctx.save();
  ctx.fillStyle = C.night; ctx.fillRect(0, 0, W, H);
  const bp = beat(t, 4);
  ctx.save();
  ctx.translate(CX, CY); ctx.rotate(t * 0.022);
  const sc = 1 + 0.012 * bp;
  ctx.scale(sc, sc);
  ctx.drawImage(SUNBURST, -SB_R, -SB_R);
  ctx.restore();
  ctx.globalAlpha = 0.42 + 0.4 * bp;
  const gs = 1 + 0.05 * bp;
  ctx.drawImage(GLOW, CX - 800 * gs, CY - 800 * gs, 1600 * gs, 1600 * gs);
  ctx.globalAlpha = 1;
  ctx.drawImage(VIGNETTE, 0, 0);
  ctx.drawImage(HALFTONE, 0, 0);
  ctx.restore();
}

/* ------------------------------------------------------------------ helpers */
const _sa = { x: 0, y: 0 }, _sb = { x: 0, y: 0 };
/** spiral suck-in: from (x0,y0) into the record centre, accelerating with p */
function suck(x0, y0, p, spin, out) {
  const dx = x0 - CX, dy = y0 - CY;
  const r = Math.hypot(dx, dy) * (1 - p);
  const a = Math.atan2(dy, dx) + p * spin;
  out.x = CX + Math.cos(a) * r; out.y = CY + Math.sin(a) * r;
  return out;
}
/** per-element swallow progress: stagger d in 0..1, all finished by sk = 1 (t = 4.97) */
const swP = (sk, d) => seg(sk, d * 0.5, d * 0.5 + 0.5, 'expo.in');

/* ------------------------------------------------------------------ layers */
function drawStars(ctx, t, wk, sk) {
  for (let i = 0; i < STARS.length; i++) {
    const s = STARS[i];
    const e = seg(wk, s.d, s.d + 0.5, 'expo.out');
    if (e <= 0.001) continue;
    const p = swP(sk, s.d2);
    if (p >= 1) continue;
    let rr = 340 + ((s.r0 - 340 + t * s.sp) % 1000) * e;
    const x0 = CX + Math.cos(s.a) * rr, y0 = CY + Math.sin(s.a) * rr * 0.82;
    const tw = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * s.rate + s.ph));
    const base = e * (1 - p) * tw;
    if (base <= 0.012) continue;
    // streak echoes while flying in
    if (p > 0.03) {
      for (let tr = 2; tr >= 1; tr--) {
        const pe = p - tr * 0.07;
        if (pe <= 0) continue;
        suck(x0, y0, pe, 1.6, _sb);
        const ae = base * 0.30 / tr;
        if (s.kind) star4(ctx, _sb.x, _sb.y, s.size * 3.0, alpha(s.col, ae), 0.2, s.ph);
        else circle(ctx, _sb.x, _sb.y, s.size * 1.1, alpha(s.col, ae));
      }
    }
    suck(x0, y0, p, 1.6, _sa);
    if (s.kind) star4(ctx, _sa.x, _sa.y, s.size * 3.4 * (0.75 + 0.45 * tw), alpha(s.col, base), 0.2, s.ph + t * 0.3);
    else circle(ctx, _sa.x, _sa.y, s.size * (0.8 + 0.5 * tw), alpha(s.col, base));
  }
}

function drawCornerArcs(ctx, t, wk, sk) {
  const bi = Math.floor(t / BEAT);
  const fe = ease('back.out')(clamp((t - bi * BEAT) / 0.28));
  for (let ci = 0; ci < 4; ci++) {
    const cx0 = CORNERS[ci][0], cy0 = CORNERS[ci][1], a0 = CORNERS[ci][2];
    const sweep = seg(wk, 0.05 + ci * 0.06, 0.05 + ci * 0.06 + 0.5, 'expo.out');
    if (sweep <= 0.001) continue;
    const d = 0.55 + ci * 0.12;
    const p = swP(sk, d);
    if (p >= 1) continue;
    for (let tr = 2; tr >= 0; tr--) {
      const pe = Math.max(0, p - tr * 0.07);
      const al = (1 - pe) * (tr === 0 ? 1 : 0.32 / tr);
      if (al <= 0.012) continue;
      suck(cx0, cy0, pe, 1.0, _sa);
      const sc = 1 - 0.85 * pe;
      ctx.save();
      ctx.globalAlpha = al;
      ctx.translate(_sa.x, _sa.y);
      ctx.rotate(pe * 1.8 * (ci % 2 ? 1 : -1));
      ctx.scale(sc, sc);
      for (let k = 0; k < 6; k++) {
        const s = ((k + bi + fe) % 7 + 7) % 7;
        const a2 = smooth(0, 0.7, s) * (1 - smooth(6.0, 7.0, s));
        if (a2 <= 0.012) continue;
        const r = 150 + 46 * s;
        const col = ARC_COLS[((k - bi) % 6 + 6) % 6];
        arcBand(ctx, 0, 0, r, r + 26, a0, a0 + (Math.PI / 2) * sweep, alpha(col, a2 * 0.95));
      }
      ctx.restore();
    }
  }
}

function drawGeoRing(ctx, t, wk, sk) {
  const rot = -0.5 + t * 0.07;
  const bi = Math.floor(t / BEAT);
  const fe = ease('back.out(2)')(clamp((t - bi * BEAT) / 0.28));
  for (let i = 0; i < 24; i++) {
    const d = 0.45 + (i % 9) * 0.06;
    const p = swP(sk, d);
    if (p >= 1) continue;
    const e = seg(wk, i * 0.022, i * 0.022 + 0.55, 'expo.out');
    if (e <= 0.001) continue;
    const a = rot + i / 24 * TAU, ca = Math.cos(a), sa = Math.sin(a);
    const hx = CX + 760 * ca, hy = CY + 455 * sa;
    const x0 = lerp(CX + (hx - CX) * 0.22, hx, e);
    const y0 = lerp(CY + (hy - CY) * 0.22, hy, e);
    // flip counter: tiles where (i+beat)%3==0 flip 90° and swap colours
    const r3 = (3 - (i % 3)) % 3;
    const done = (bi - 1 >= r3) ? Math.floor((bi - 1 - r3) / 3) + 1 : 0;
    const flip = ((i + bi) % 3 === 0);
    const spin = (done + (flip ? fe : 0)) * Math.PI / 2;
    const scheme = (done + (flip ? 1 : 0)) & 1;
    const tang = Math.atan2(455 * ca, -760 * sa);
    const dir = (i & 1) ? 1 : -1;
    const sc = lerp(0.2, 1, e) * (1 - 0.8 * p);
    const al = e * (1 - p);
    for (let tr = 2; tr >= 0; tr--) {
      const pe = Math.max(0, p - tr * 0.07);
      suck(x0, y0, pe, 1.15, tr ? _sb : _sa);
      const q = tr ? _sb : _sa;
      ctx.save();
      ctx.globalAlpha = tr ? al * 0.30 / tr : al;
      ctx.translate(q.x, q.y);
      ctx.rotate(tang + spin + pe * 2.4 * dir);
      ctx.scale(sc, sc);
      if (!tr) { ctx.fillStyle = alpha(C.ink, 0.4); ctx.fillRect(-TILE / 2 + 5, -TILE / 2 + 7, TILE, TILE); }
      ctx.drawImage(TILES[i][scheme], -TILE_S / 2, -TILE_S / 2);
      ctx.restore();
    }
  }
}

/** second, inner ring: 36 small dots / triangles counter-rotating at 600 x 380 */
function drawInnerRing(ctx, t, wk, sk) {
  const rot = 0.6 - t * 0.11;
  for (let i = 0; i < 36; i++) {
    const d = 0.50 + (i % 12) * 0.04;
    const p = swP(sk, d);
    if (p >= 1) continue;
    const e = seg(wk, 0.10 + (i % 6) * 0.05, 0.10 + (i % 6) * 0.05 + 0.5, 'expo.out');
    if (e <= 0.001) continue;
    const a = rot + i / 36 * TAU, ca = Math.cos(a), sa = Math.sin(a);
    const hx = CX + 600 * ca, hy = CY + 380 * sa;
    const x0 = lerp(CX + (hx - CX) * 0.3, hx, e);
    const y0 = lerp(CY + (hy - CY) * 0.3, hy, e);
    const tang = Math.atan2(380 * ca, -600 * sa);
    const col = INNER_COLS[i % 6];
    const dot = (i & 1) === 0;
    const sc = lerp(0.2, 1, e) * (1 - 0.8 * p);
    const al = e * (1 - p);
    for (let tr = 2; tr >= 0; tr--) {
      const pe = Math.max(0, p - tr * 0.07);
      suck(x0, y0, pe, -1.3, tr ? _sb : _sa);
      const q = tr ? _sb : _sa;
      ctx.save();
      ctx.globalAlpha = tr ? al * 0.30 / tr : al;
      ctx.translate(q.x, q.y);
      ctx.rotate(tang + pe * 2.0);
      ctx.scale(sc, sc);
      if (dot) circle(ctx, 0, 0, 11, col);
      else poly(ctx, [[0, -15], [13.5, 8.5], [-13.5, 8.5]], col);
      ctx.restore();
    }
  }
}

function drawSpectrum(ctx, t, wk, sk) {
  const p = swP(sk, 0.15);
  if (p >= 1) return;
  const e = seg(wk, 0.15, 0.7, 'expo.out');
  if (e <= 0.001) return;
  const N = 144, n = 73;
  const vals = new Array(n);
  for (let j = 0; j < n; j++) vals[j] = spectrum(j, n, t);
  const bp = beat(t, 5);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = 6;
  const r0 = 352;
  for (let i = 0; i < N; i++) {
    const j = i <= 72 ? i : N - i;              // exact left/right mirror
    const rip = 0.5 + 0.5 * Math.sin(i * 0.42 - t * 9.0);   // travelling ripple
    const v = clamp(vals[j] * 0.9 + 0.35 * bp * (0.35 + 0.65 * rip));
    const len = (14 + 156 * v) * e * (1 - p);
    if (len < 0.8) continue;
    const a = -Math.PI / 2 + i / N * TAU;
    const ca = Math.cos(a), sa = Math.sin(a);
    const x0 = CX + ca * r0, y0 = CY + sa * r0;
    const col = v < 0.5 ? mix(C.blue, C.sky, v * 2) : mix(C.sky, C.ivory, (v - 0.5) * 2);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + ca * len, y0 + sa * len);
    ctx.strokeStyle = alpha(col, 0.9 * (1 - p));
    ctx.stroke();
    if (v > 0.8) {                              // silver peak dot
      const pk = (v - 0.8) / 0.2;
      circle(ctx, x0 + ca * (len + 7), y0 + sa * (len + 7), 4.2 * pk + 1, alpha(C.silver, pk * 0.9 * (1 - p)));
    }
  }
  ctx.restore();
}

function waveR(base, amp, i, th, t) {
  return base + amp * (Math.sin(3 * th + t * 1.3 + i * 1.7)
    + 0.6 * Math.sin(5 * th - t * 1.9 + i * 0.9)
    + 0.4 * Math.sin(8 * th + t * 2.6 + i * 2.3));
}

function drawWaves(ctx, t, wk, sk) {
  drawSpectrum(ctx, t, wk, sk);
  const N = 200;
  for (let i = 0; i < 5; i++) {
    const e = seg(wk, 0.1 + i * 0.05, 0.1 + i * 0.05 + 0.5, 'expo.out');
    if (e <= 0.001) continue;
    const p = swP(sk, 0.20 + i * 0.08);
    if (p >= 1) continue;
    const base = lerp(342, WAVE_BASE[i], e) * (1 - 0.9 * p);
    const amp = WAVE_AMP[i] * (0.6 + 1.4 * beat(t, 3.5)) * e * (1 - p);
    for (let tr = 2; tr >= 0; tr--) {              // chromatic trails behind the main line
      const tt = t - tr * 0.035;
      const col = tr === 0 ? WAVE_COL[i] : (tr === 1 ? C.violet : C.blue);
      const al = (tr === 0 ? 0.95 : (tr === 1 ? 0.36 : 0.22)) * (1 - p);
      ctx.beginPath();
      for (let j = 0; j <= N; j++) {
        const th = j / N * TAU;
        const r = waveR(base, amp, i, th, tt);
        const x = CX + Math.cos(th) * r, y = CY + Math.sin(th) * r;
        if (j) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath();
      ctx.lineWidth = WAVE_LW[i] * (tr === 0 ? 1 : 0.8);
      ctx.strokeStyle = alpha(col, al);
      ctx.stroke();
    }
  }
}

function drawRecord(ctx, t, rec) {
  const gate = smooth(1.3, 1.6, t) * (1 - smooth(4.2, 4.6, t));
  const p = beat(t, 6) * gate;
  const sx = rec.sx * (1 + 0.03 * p), sy = rec.sy * (1 - 0.03 * p);
  drawVinyl(ctx, CX, CY, rec.R, { rot: recordRot(t), sx, sy, tilt: 0, label: 1, sheen: 1 });
  if (gate > 0.01) {
    const ph = (t % BEAT) / BEAT;
    ring(ctx, CX, CY, rec.R + 8 + ph * 70, 3 * (1 - ph) + 0.6, alpha(C.lilac, (1 - ph) * 0.4 * gate));
    ring(ctx, CX, CY, rec.R + 5, 2, alpha(C.lilac, 0.16 + 0.26 * p));
  }
}

function armAngle(arm) {
  const hover = 40 * (1 - arm.drop) + 26 * arm.lift;   // 40 px hover -> 0 on the record
  return ARM_A0 + hover / ARM_LIFT_K - 0.10 * arm.track + 0.55 * arm.swing;
}
function needlePos(arm, out) {
  const a = armAngle(arm);
  out.x = PIV.x + ARM_L * Math.cos(a); out.y = PIV.y + ARM_L * Math.sin(a);
  return out;
}

function drawArmLayer(ctx, t, arm) {
  if (arm.alpha <= 0.005) return;
  const a = armAngle(arm);
  ctx.save();
  ctx.globalAlpha = clamp(arm.alpha);
  ctx.save();                                   // flat shadow, offset in stage space
  ctx.translate(PIV.x + 13, PIV.y + 19);
  ctx.rotate(a);
  ctx.drawImage(ARM_SHADOW, -ARM_OX, -ARM_OY);
  ctx.restore();
  ctx.translate(PIV.x, PIV.y);
  ctx.rotate(a);
  ctx.drawImage(ARM, -ARM_OX, -ARM_OY);
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = clamp(arm.alpha);
  ctx.drawImage(PIVOT, PIV.x - 100, PIV.y - 100);
  ctx.restore();
}

const _np = { x: 0, y: 0 };
function drawContact(ctx, t, con, arm) {
  if (con.k <= 0 || con.k >= 1) return;
  const k = con.k, al = 1 - k;
  needlePos(arm, _np);
  const nx = _np.x, ny = _np.y;
  const cols = [C.ivory, C.ice, C.sky];
  for (let i = 0; i < 3; i++) {
    const kk = clamp(k * 1.25 - i * 0.12);
    if (kk <= 0) continue;
    ring(ctx, nx, ny, 8 + kk * 230, 5 * (1 - kk) + 1, alpha(cols[i], (1 - kk) * 0.8));
  }
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const ang = i / 8 * TAU + 0.3;
    const r0 = 14 + k * 40, r1 = r0 + (1 - k) * 46 + 8;
    ctx.beginPath();
    ctx.moveTo(nx + Math.cos(ang) * r0, ny + Math.sin(ang) * r0);
    ctx.lineTo(nx + Math.cos(ang) * r1, ny + Math.sin(ang) * r1);
    ctx.lineWidth = 4 * al + 1;
    ctx.strokeStyle = alpha(C.chrome, al * 0.9);
    ctx.stroke();
  }
  ctx.restore();
  circle(ctx, nx, ny, 10 * al + 2, alpha(C.cream, al * 0.8));
}

/** bold ivory shockwave: record edge -> frame edge, 0.45 s, width 26 -> 0 */
function drawShock(ctx, t) {
  for (let i = 0; i < SHOCK_T.length; i++) {
    const k = (t - SHOCK_T[i]) / 0.45;
    if (k <= 0 || k >= 1) continue;
    const r = lerp(336, 1180, ease('power2.out')(k));
    const w = 26 * (1 - k);
    const al = (1 - k) * (1 - k) * 0.95;
    ring(ctx, CX, CY, r, Math.max(0.6, w), alpha(C.ivory, al));
    ring(ctx, CX, CY, r * 0.965, Math.max(0.5, w * 0.28), alpha(C.lilac, al * 0.6));
  }
}

/** thin spiral speed lines rotating into the record, 4.4 -> 5.0 */
function drawSpirals(ctx, t, recR) {
  if (t < 4.4 || t > 4.985) return;
  const fade = 1 - smooth(4.90, 4.97, t);
  if (fade <= 0) return;
  const g = seg(t, 4.4, 4.97, 'none');
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < 30; i++) {
    const d = hash(i * 3.7) * 0.45;
    const k = clamp((g - d) / (1 - d));
    if (k <= 0) continue;
    const ek = ease('expo.in')(k);
    const r0 = 780 + hash(i * 1.3) * 620;
    const rHead = lerp(r0, 318, ek);
    if (rHead < recR + 6) continue;             // swallowed by the platter
    const a0 = hash(i * 7.1) * TAU + t * (3.4 + hash(i * 2.2) * 1.6);
    const len = 70 + hash(i * 5.5) * 130;
    const al = smooth(0, 0.12, k) * fade * (0.35 + 0.5 * hash(i * 4.4));
    if (al <= 0.01) continue;
    ctx.beginPath();
    for (let j = 0; j <= 10; j++) {
      const u = j / 10;
      const r = rHead + u * len;                // tail trails behind the head
      const a = a0 - u * 0.55;
      const x = CX + Math.cos(a) * r, y = CY + Math.sin(a) * r;
      if (j) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.lineWidth = 1.4 + 1.6 * hash(i * 6.6);
    ctx.strokeStyle = alpha(SPIRAL_COLS[i % 4], al);
    ctx.stroke();
    if ((i & 1) === 0) circle(ctx, CX + Math.cos(a0) * rHead, CY + Math.sin(a0) * rHead, 2.2, alpha(C.ice, al * 1.1));
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ camera */
function camXform(ctx, cam, p, shx, shy) {
  const z = 1 + (cam.zoom - 1) * p;
  ctx.translate(CX + shx, CY + shy);
  ctx.rotate(cam.rot * p);
  ctx.scale(z, z);
  ctx.translate(-(CX + (cam.cx - CX) * p), -(CY + (cam.cy - CY) * p));
}
function tr(name, t, def) { return hasTrack(name) ? at(name, t) : def; }

// macro: stylus contact lands at 62% x / 42% y, zoom 2.5, label lower-left
const CAM0 = { zoom: 2.5, rot: -0.08, cx: 1076.4, cy: 377.1 };
const REC0 = { R: 330, sx: 1, sy: 1, tilt: 0 };
const ARM0 = { drop: 0, lift: 0, swing: 0, alpha: 1, track: 0 };

/* ------------------------------------------------------------------ draw */
export function draw(ctx, t) {
  drawBackdrop(ctx, t);
  const cam = tr('s1.cam', t, CAM0);
  const rec = tr('s1.rec', t, REC0);
  const arm = tr('s1.arm', t, ARM0);
  const wk = tr('s1.world', t, { k: 0 }).k;
  const sk = tr('s1.swallow', t, { k: 0 }).k;
  const con = tr('s1.contact', t, { k: 0 }).k;
  const f = fx(t);
  const shx = f.shake * (16 * Math.sin(t * 91.7) + 7 * Math.sin(t * 53.3 + 1.1));
  const shy = f.shake * (13 * Math.cos(t * 83.1) + 6 * Math.sin(t * 47.9 + 2.3));

  ctx.save();
  ctx.save(); camXform(ctx, cam, 0.60, shx, shy); drawStars(ctx, t, wk, sk); ctx.restore();
  ctx.save(); camXform(ctx, cam, 0.75, shx, shy); drawCornerArcs(ctx, t, wk, sk); ctx.restore();
  ctx.save(); camXform(ctx, cam, 0.85, shx, shy); drawGeoRing(ctx, t, wk, sk); drawInnerRing(ctx, t, wk, sk); ctx.restore();
  ctx.save(); camXform(ctx, cam, 0.95, shx, shy); drawWaves(ctx, t, wk, sk); ctx.restore();
  ctx.save(); camXform(ctx, cam, 1.00, shx, shy); drawRecord(ctx, t, rec); ctx.restore();
  ctx.save(); camXform(ctx, cam, 1.00, shx, shy); drawArmLayer(ctx, t, arm); drawContact(ctx, t, con, arm); ctx.restore();
  ctx.restore();
  drawShock(ctx, t);
  drawSpirals(ctx, t, rec.R);
}

/* ------------------------------------------------------------------ score */
export function score(tl, track) {
  const cam = track('s1.cam', { zoom: 2.5, rot: -0.08, cx: 1076.4, cy: 377.1 });
  const rec = track('s1.rec', { R: 330, sx: 1, sy: 1, tilt: 0 });
  const arm = track('s1.arm', { drop: 0, lift: 0, swing: 0, alpha: 1, track: 0 });
  const world = track('s1.world', { k: 0 });
  const sw = track('s1.swallow', { k: 0 });
  const con = track('s1.contact', { k: 0 });

  tl.set(cam, { zoom: 2.5, rot: -0.08, cx: 1076.4, cy: 377.1 }, 0);
  tl.set(rec, { R: 330, sx: 1, sy: 1, tilt: 0 }, 0);
  tl.set(arm, { drop: 0, lift: 0, swing: 0, alpha: 1, track: 0 }, 0);
  tl.set(world, { k: 0 }, 0);
  tl.set(sw, { k: 0 }, 0);
  tl.set(con, { k: 0 }, 0);

  // macro push on the stylus, needle-drop kick, whip pull-back, landing overshoot
  tl.to(cam, { zoom: 2.56, rot: -0.06, duration: 0.35, ease: 'sine.inOut' }, 0);
  tl.to(cam, { zoom: 2.44, duration: 0.08, ease: 'power3.out' }, 0.35);
  tl.to(cam, { zoom: 2.52, duration: 0.07, ease: 'power2.out' }, 0.43);
  tl.to(cam, { zoom: 0.965, rot: 0, cx: 960, cy: 540, duration: 0.62, ease: 'expo.inOut' }, 0.5);
  tl.to(cam, { zoom: 1, duration: 0.23, ease: 'back.out(1.7)' }, 1.12);

  // 2% zoom punches on every beat of the groove
  for (let b = 1.5; b < 4.0; b += 0.5) {
    tl.to(cam, { zoom: 1.02, duration: 0.06, ease: 'power3.out' }, b);
    tl.to(cam, { zoom: 1, duration: 0.44, ease: 'expo.out' }, b + 0.06);
  }
  // slow drift
  tl.to(cam, { rot: 0.03, duration: 1.05, ease: 'sine.inOut' }, 1.35);
  tl.to(cam, { rot: -0.03, duration: 2.1, ease: 'sine.inOut' }, 2.4);
  tl.to(cam, { cx: 968, cy: 532, duration: 1.65, ease: 'sine.inOut' }, 1.35);
  tl.to(cam, { cx: 960, cy: 540, duration: 1.5, ease: 'sine.inOut' }, 3.0);
  tl.to(cam, { zoom: 1, rot: 0, cx: 960, cy: 540, duration: 0.5, ease: 'power2.inOut' }, 4.5);

  // record swell -> snap back to exactly R=330 at t=5
  tl.to(rec, { R: 372, duration: 0.8, ease: 'power2.in' }, 4.0);
  tl.to(rec, { R: 330, duration: 0.2, ease: 'expo.out' }, 4.8);

  // tonearm: 40 px hover, drop at 0.35, bounce, tracking, lift + swing away 4.0-4.35
  tl.to(arm, { drop: 1, duration: 0.09, ease: 'power3.in' }, 0.26);
  tl.to(arm, { drop: 0.86, duration: 0.07, ease: 'power2.out' }, 0.35);
  tl.to(arm, { drop: 1, duration: 0.12, ease: 'sine.out' }, 0.42);
  tl.to(arm, { track: 1, duration: 3, ease: 'sine.inOut' }, 1.0);
  tl.to(arm, { lift: 1, duration: 0.14, ease: 'power3.out' }, 4.0);
  tl.to(arm, { swing: 1, duration: 0.20, ease: 'expo.in' }, 4.12);
  tl.to(arm, { alpha: 0, duration: 0.20, ease: 'power2.in' }, 4.14);

  // world explosion / swallow (raw 0..1, staggered inside the draw calls)
  tl.to(world, { k: 1, duration: 0.95, ease: 'none' }, 0.55);
  tl.to(sw, { k: 1, duration: 0.67, ease: 'none' }, 4.30);   // last piece vanishes 4.93-4.97
  tl.to(con, { k: 1, duration: 0.6, ease: 'none' }, 0.35);
}

/* ------------------------------------------------------------------ fx */
export function fx(t) {
  const pull = Math.exp(-sq((t - 0.9) / 0.30));
  const contact = Math.exp(-sq((t - 0.35) / 0.10));
  const groove = smooth(1.3, 1.6, t) * (1 - smooth(4.0, 4.5, t));
  const end = smooth(4.2, 5.0, t);
  let shock = 0;
  for (let i = 0; i < SHOCK_T.length; i++) shock += Math.exp(-sq((t - SHOCK_T[i]) / 0.09));
  return {
    zoom: 0.4 * pull + 0.25 * end * (1 - smooth(4.92, 5.0, t)),
    zx: CX, zy: CY,
    chroma: 0.5 * Math.exp(-sq((t - 1.0) / 0.07)) + 0.25 * beat(t, 8) * groove + 0.3 * shock,
    shake: 0.4 * contact + 0.05 * beat(t, 10) * groove + 0.22 * shock,
    flash: 0.2 * contact + 0.16 * shock,
    bloom: 0.35 + 0.25 * pull,
    print: 0.6,
    blur: 0.25 + 0.5 * pull + 0.75 * end
  };
}
