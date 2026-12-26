// src/art/trumpet.js — flat vector trumpet, side view: bell right, mouthpiece left.
// Silver/chrome body, blue + violet reflections, 3-tone cel shading, ink contour.
// Art space 660 x 280, origin top-left, transparent background.
import { C, TAU, alpha, halftone, circle, ring, star4 } from '../kit.js';

export const id = 'trumpet';
export const w = 660;
export const h = 280;

const INK = C.ink;
const OUT = 4.5;              // outer silhouette contour
const IN = 2.5;               // inner detail line

/* ------------------------------------------------------------------ helpers */
const path = (d) => new Path2D(d);

function rr(x, y, ww, hh, r) {
  const p = new Path2D();
  const q = Math.max(0, Math.min(r || 0, Math.abs(ww) / 2, Math.abs(hh) / 2));
  if (q < 0.5) { p.rect(x, y, ww, hh); return p; }
  p.moveTo(x + q, y);
  p.lineTo(x + ww - q, y); p.arcTo(x + ww, y, x + ww, y + q, q);
  p.lineTo(x + ww, y + hh - q); p.arcTo(x + ww, y + hh, x + ww - q, y + hh, q);
  p.lineTo(x + q, y + hh); p.arcTo(x, y + hh, x, y + hh - q, q);
  p.lineTo(x, y + q); p.arcTo(x, y, x + ww, y, q);
  p.closePath();
  return p;
}
function ell(x, y, rx, ry) {
  const p = new Path2D();
  p.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU);
  return p;
}
const fill = (ctx, p, c) => { ctx.fillStyle = c; ctx.fill(p); };
const line = (ctx, p, c, lw) => { ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.stroke(p); };
const clipped = (ctx, p, fn) => { ctx.save(); ctx.clip(p); fn(); ctx.restore(); };
/** outlined tube segment: ink under-stroke then a lighter core */
function tube(ctx, x0, y0, x1, y1, lw, core) {
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
  ctx.lineWidth = lw + 4; ctx.strokeStyle = INK; ctx.stroke();
  ctx.lineWidth = lw; ctx.strokeStyle = core; ctx.stroke();
}

/* ------------------------------------------------------------------ geometry
   bell axis y=106 · rim x=640 ry=62 · throat x=470 r=12
   valve casings x = 255 / 296 / 337, w 34, y 90..190
   leadpipe 88..258 (r7 -> r9) · mouthpiece rim x=20
   main tuning slide U at left (x108) · 3rd slide long U (x176) · 1st slide right (x440)
-------------------------------------------------------------------------------- */
let A = null;

function build() {
  const VX = [255, 296, 337], VC = [272, 313, 354];
  const o = { VX, VC };

  /* ---- bell + bell pipe, one silhouette ---- */
  o.bell = path('M 371 94 L 470 94 C 512 91 548 84 580 72 C 610 61 626 52 640 44 L 640 168 C 626 160 610 151 580 140 C 548 128 512 121 470 118 L 371 118 Z');
  o.bellLight = path('M 371 94 L 470 94 C 512 91 548 84 580 72 C 610 61 626 52 640 44 L 640 81 C 626 87 610 91 580 92 C 548 100 512 100 470 101 L 371 101 Z');
  o.bellShade = path('M 371 110 L 470 110 C 512 111 548 113 580 116 C 610 120 626 122 640 125 L 640 168 C 626 160 610 151 580 140 C 548 128 512 121 470 118 L 371 118 Z');
  o.bellDeep = path('M 371 114 L 470 113 C 512 114 548 119 580 126 C 610 134 626 139 640 143 L 640 168 C 626 160 610 151 580 140 C 548 128 512 121 470 118 L 371 118 Z');
  o.bellHi = path('M 384 100 L 470 100 C 512 97 548 90 580 78 C 608 68 624 59 636 51');
  o.bellSeam = path('M 384 116 L 470 116 C 512 117 548 120 580 128 C 608 136 624 143 636 150');
  o.rim = ell(640, 106, 8, 62);
  o.rimIn = ell(640, 106, 5.5, 56);
  o.rimHole = ell(640, 106, 3, 49);
  o.eng1 = ell(598, 106, 6, 41);
  o.eng2 = ell(618, 106, 6, 50);
  o.eng3 = ell(630, 106, 6, 57);
  o.engBand = path('M 598 65 L 618 56 L 618 156 L 598 147 Z');

  /* ---- main tuning slide: U-bend left, two legs into valve 1 ---- */
  o.main = path('M 255 136 L 138 136 C 118 136 108 146 108 162 C 108 178 118 188 138 188 L 255 188 L 255 172 L 138 172 C 130 172 126 168 126 162 C 126 156 130 152 138 152 L 255 152 Z');

  /* ---- 3rd valve slide: long U, left bend, two risers into valves 2 & 3 ---- */
  o.third = path('M 310 190 L 310 224 L 204 224 C 186 224 176 233 176 244 C 176 255 186 264 204 264 L 358 264 L 358 190 L 344 190 L 344 250 L 204 250 C 198 250 194 248 194 244 C 194 240 198 238 204 238 L 324 238 L 324 190 Z');

  /* ---- 2nd valve slide: short U under valve 1 ---- */
  o.second = path('M 257 190 L 257 202 C 257 212 263 218 273 218 C 283 218 289 212 289 202 L 289 190 L 277 190 L 277 202 C 277 206 276 208 273 208 C 270 208 269 206 269 202 L 269 190 Z');

  /* ---- 1st valve slide: U opening left, bend to the right ---- */
  o.first = path('M 371 154 L 424 154 C 434 154 440 162 440 176 C 440 190 434 198 424 198 L 371 198 L 371 184 L 424 184 C 430 184 432 182 432 176 C 432 170 430 168 424 168 L 371 168 Z');

  /* ---- leadpipe ---- */
  o.lead = path('M 88 85 C 145 86 205 94 258 97 L 258 115 C 205 112 145 104 88 99 Z');
  o.leadLight = path('M 88 85 C 145 86 205 94 258 97 L 258 101 C 205 98 145 90 88 89 Z');
  o.leadShade = path('M 88 95 C 145 100 205 108 258 111 L 258 115 C 205 112 145 104 88 99 Z');
  o.leadRefl = path('M 88 91 C 145 92 205 100 258 103 L 258 106 C 205 103 145 95 88 94 Z');
  o.leadHi = path('M 96 87 C 150 88 208 96 254 99');

  /* ---- mouthpiece ---- */
  o.mpBody = path('M 20 74 C 26 74 29 77 34 82 L 56 88 L 56 96 L 34 102 C 29 107 26 110 20 110 Z');
  o.mpShank = path('M 56 88 L 82 88 L 82 96 L 56 96 Z');
  o.mpRim = ell(20, 92, 7, 18);
  o.mpCollar = rr(74, 82, 18, 20, 4);

  /* ---- braces ---- */
  o.braceA = rr(196, 104, 14, 34, 3);
  o.braceB = rr(396, 114, 14, 42, 3);

  /* ---- valve hardware ---- */
  o.casing = VX.map((x) => rr(x, 90, 34, 100, 7));
  o.capTop = VX.map((x) => rr(x - 1, 76, 36, 18, 6));
  o.capBot = VX.map((x) => rr(x - 1, 184, 36, 18, 6));
  o.stem = VC.map((cx) => rr(cx - 5.5, 56, 11, 26, 3));
  o.button = VC.map((cx) => rr(cx - 21, 40, 42, 18, 9));
  o.pearl = VC.map((cx) => ell(cx, 46, 16, 5));
  return o;
}

/* ------------------------------------------------------------------ parts */

function mainSlide(ctx) {
  const p = A.main;
  fill(ctx, p, C.silver);
  clipped(ctx, p, () => {
    ctx.fillStyle = C.chrome; ctx.fillRect(100, 136, 160, 5); ctx.fillRect(100, 172, 160, 5);
    ctx.fillStyle = alpha(C.sky, 0.5); ctx.fillRect(100, 141, 160, 2); ctx.fillRect(100, 177, 160, 2);
    ctx.fillStyle = C.steel; ctx.fillRect(100, 147, 160, 5); ctx.fillRect(100, 183, 160, 5);
    ctx.fillStyle = alpha(C.violet, 0.45); ctx.fillRect(100, 150, 160, 2); ctx.fillRect(100, 186, 160, 2);
    halftone(ctx, 112, 176, 140, 14, 8, (u, v) => 1.7 * v, alpha(C.ink, 0.3), 0.5);
  });
  // ferrules on both legs
  for (const fy of [134, 170]) {
    const f = rr(230, fy, 9, 20, 2);
    fill(ctx, f, C.chrome); line(ctx, f, INK, IN);
    ctx.fillStyle = alpha(C.steel, 0.65); ctx.fillRect(236, fy + 2, 2, 16);
  }
  // water key on the bend
  const wk = rr(90, 154, 22, 14, 5);
  fill(ctx, wk, C.silver); line(ctx, wk, INK, 3);
  tube(ctx, 100, 158, 90, 141, 4.5, C.chrome);
  circle(ctx, 90, 140, 4, C.chrome); ring(ctx, 90, 140, 4, 2.5, INK);
  circle(ctx, 99, 161, 2.2, alpha(C.ink, 0.7));
  line(ctx, p, INK, OUT);
}

function thirdSlide(ctx) {
  // finger ring, tucked behind the tube
  ring(ctx, 222, 214, 14, 9, INK);
  ring(ctx, 222, 214, 14, 5, C.silver);
  ctx.beginPath(); ctx.arc(222, 214, 14, Math.PI * 0.95, Math.PI * 1.85);
  ctx.lineWidth = 2; ctx.strokeStyle = alpha(C.cream, 0.9); ctx.stroke();

  const p = A.third;
  fill(ctx, p, C.silver);
  clipped(ctx, p, () => {
    ctx.fillStyle = C.chrome; ctx.fillRect(170, 224, 156, 5); ctx.fillRect(170, 250, 190, 5);
    ctx.fillStyle = alpha(C.sky, 0.45); ctx.fillRect(170, 229, 156, 2); ctx.fillRect(170, 255, 190, 2);
    ctx.fillStyle = C.steel; ctx.fillRect(170, 233, 156, 5); ctx.fillRect(170, 259, 190, 5);
    ctx.fillStyle = alpha(C.violet, 0.42); ctx.fillRect(170, 236, 156, 2); ctx.fillRect(170, 262, 190, 2);
    // risers: light left, shade right
    ctx.fillStyle = C.chrome; ctx.fillRect(310, 188, 5, 40); ctx.fillRect(344, 188, 5, 78);
    ctx.fillStyle = C.steel; ctx.fillRect(319, 188, 5, 40); ctx.fillRect(353, 188, 5, 78);
    ctx.fillStyle = alpha(C.lilac, 0.4); ctx.fillRect(315, 188, 4, 40); ctx.fillRect(349, 188, 4, 78);
    halftone(ctx, 210, 252, 140, 13, 8, (u, v) => 1.6 * (0.3 + 0.7 * v), alpha(C.ink, 0.28), 0.4);
  });
  // ferrules near the risers
  for (const [fx, fy] of [[288, 222], [328, 248]]) {
    const f = rr(fx, fy, 9, 18, 2);
    fill(ctx, f, C.chrome); line(ctx, f, INK, IN);
    ctx.fillStyle = alpha(C.steel, 0.6); ctx.fillRect(fx + 6, fy + 2, 2, 14);
  }
  line(ctx, p, INK, OUT);
}

function secondSlide(ctx) {
  const p = A.second;
  fill(ctx, p, C.silver);
  clipped(ctx, p, () => {
    ctx.fillStyle = C.chrome; ctx.fillRect(255, 190, 5, 30); ctx.fillRect(277, 190, 5, 30);
    ctx.fillStyle = C.steel; ctx.fillRect(265, 190, 4, 30); ctx.fillRect(285, 190, 4, 30);
    ctx.fillStyle = alpha(C.violet, 0.4); ctx.fillRect(255, 212, 36, 6);
  });
  line(ctx, p, INK, 3.5);
}

function firstSlide(ctx) {
  // small ring on the upper leg
  ring(ctx, 420, 146, 8, 7, INK);
  ring(ctx, 420, 146, 8, 3.5, C.silver);

  const p = A.first;
  fill(ctx, p, C.silver);
  clipped(ctx, p, () => {
    ctx.fillStyle = C.chrome; ctx.fillRect(365, 154, 78, 5); ctx.fillRect(365, 184, 78, 5);
    ctx.fillStyle = alpha(C.sky, 0.45); ctx.fillRect(365, 159, 78, 2); ctx.fillRect(365, 189, 78, 2);
    ctx.fillStyle = C.steel; ctx.fillRect(365, 163, 78, 5); ctx.fillRect(365, 193, 78, 5);
    ctx.fillStyle = alpha(C.violet, 0.42); ctx.fillRect(365, 166, 78, 2); ctx.fillRect(365, 196, 78, 2);
    ctx.fillStyle = C.steel; ctx.fillRect(432, 150, 9, 52);
    ctx.fillStyle = C.chrome; ctx.fillRect(424, 150, 4, 52);
  });
  const f = rr(380, 152, 9, 48, 2);
  fill(ctx, f, C.chrome); line(ctx, f, INK, IN);
  ctx.fillStyle = alpha(C.steel, 0.6); ctx.fillRect(386, 154, 2, 44);
  line(ctx, p, INK, OUT);
}

function bell(ctx) {
  const p = A.bell;
  fill(ctx, p, C.silver);
  clipped(ctx, p, () => {
    fill(ctx, A.bellLight, C.chrome);
    fill(ctx, A.bellShade, C.steel);
    fill(ctx, A.bellDeep, alpha(C.violet, 0.5));
    // horizontal environment reflections across the chrome
    ctx.fillStyle = alpha(C.sky, 0.45); ctx.fillRect(365, 99, 280, 7);
    ctx.fillStyle = alpha(C.blue, 0.26); ctx.fillRect(365, 108, 280, 6);
    ctx.fillStyle = alpha(C.lilac, 0.34); ctx.fillRect(365, 128, 280, 9);
    ctx.fillStyle = alpha(C.blue, 0.22); ctx.fillRect(365, 150, 280, 5);
    // engraved band near the rim
    fill(ctx, A.engBand, alpha(C.ink, 0.07));
    line(ctx, A.eng1, alpha(C.ink, 0.45), 2);
    line(ctx, A.eng2, alpha(C.ink, 0.45), 2);
    line(ctx, A.eng3, alpha(C.ink, 0.28), 1.6);
    line(ctx, ell(634, 106, 6, 60), alpha(C.cream, 0.55), 1.6);
    // engraving motif
    star4(ctx, 608, 78, 8, alpha(C.cream, 0.9), 0.22, 0.3);
    star4(ctx, 608, 134, 6, alpha(C.cream, 0.75), 0.22, 0.8);
    for (let k = 0; k < 5; k++) circle(ctx, 603 + k * 7, 106, 1.7, alpha(C.ink, 0.45));
    ctx.fillStyle = alpha(C.ink, 0.35); ctx.fillRect(596, 92, 26, 1.6); ctx.fillRect(596, 119, 26, 1.6);
    // halftone sitting in the shade
    halftone(ctx, 470, 120, 172, 48, 10, (u, v) => 2.6 * v, alpha(C.ink, 0.3), 0.5);
    // crisp highlights
    line(ctx, A.bellHi, alpha(C.cream, 0.92), 5);
    line(ctx, A.bellSeam, alpha(C.ink, 0.3), 2);
    ctx.beginPath(); ctx.moveTo(600, 74); ctx.lineTo(632, 55);
    ctx.lineWidth = 3; ctx.strokeStyle = alpha(C.cream, 0.85); ctx.stroke();
  });
  line(ctx, p, INK, OUT);

  // bell rim: polished lip, dark bore
  fill(ctx, A.rim, C.chrome);
  clipped(ctx, A.rim, () => {
    ctx.fillStyle = alpha(C.steel, 0.55); ctx.fillRect(640, 40, 12, 132);
    ctx.fillStyle = alpha(C.sky, 0.5); ctx.fillRect(632, 96, 16, 8);
  });
  fill(ctx, A.rimIn, C.violet);
  fill(ctx, A.rimHole, C.ink);
  ctx.beginPath(); ctx.ellipse(640, 106, 6.5, 59, 0, Math.PI * 0.55, Math.PI * 1.45);
  ctx.lineWidth = 2.4; ctx.strokeStyle = alpha(C.cream, 0.95); ctx.stroke();
  line(ctx, A.rim, INK, OUT);
  line(ctx, A.rimIn, alpha(C.ink, 0.6), 2);

  // sparkle on the flare
  star4(ctx, 596, 62, 11, alpha(C.cream, 0.95), 0.16, 0.2);
  star4(ctx, 566, 84, 5, alpha(C.ice, 0.8), 0.2, 0.6);
}

function leadpipe(ctx) {
  const p = A.lead;
  fill(ctx, p, C.silver);
  clipped(ctx, p, () => {
    fill(ctx, A.leadLight, C.chrome);
    fill(ctx, A.leadRefl, alpha(C.sky, 0.45));
    fill(ctx, A.leadShade, C.steel);
    ctx.fillStyle = alpha(C.violet, 0.4); ctx.fillRect(88, 97, 175, 3);
  });
  line(ctx, A.leadHi, alpha(C.cream, 0.85), 3);
  line(ctx, p, INK, OUT);
  // receiver rings
  for (const x of [112, 120]) {
    ctx.beginPath(); ctx.moveTo(x, 86); ctx.lineTo(x, 101);
    ctx.lineWidth = 2.2; ctx.strokeStyle = alpha(C.ink, 0.55); ctx.stroke();
  }

  // mouthpiece: cup, shank, rim, receiver collar
  const sh = A.mpShank;
  fill(ctx, sh, C.silver);
  clipped(ctx, sh, () => {
    ctx.fillStyle = C.chrome; ctx.fillRect(56, 88, 26, 3);
    ctx.fillStyle = C.steel; ctx.fillRect(56, 93, 26, 3);
  });
  line(ctx, sh, INK, 3);

  const bd = A.mpBody;
  fill(ctx, bd, C.chrome);
  clipped(ctx, bd, () => {
    ctx.fillStyle = C.cream; ctx.fillRect(18, 72, 40, 6);
    ctx.fillStyle = alpha(C.sky, 0.4); ctx.fillRect(18, 90, 40, 3);
    ctx.fillStyle = C.steel; ctx.fillRect(18, 100, 40, 12);
    ctx.fillStyle = alpha(C.violet, 0.45); ctx.fillRect(18, 105, 40, 7);
  });
  line(ctx, bd, INK, 3.5);

  const rim = A.mpRim;
  fill(ctx, rim, C.chrome);
  clipped(ctx, rim, () => {
    ctx.fillStyle = alpha(C.steel, 0.5); ctx.fillRect(20, 72, 10, 40);
    ctx.fillStyle = alpha(C.cream, 0.9); ctx.fillRect(14, 78, 3, 28);
  });
  line(ctx, rim, INK, 4);

  const co = A.mpCollar;
  fill(ctx, co, C.chrome);
  clipped(ctx, co, () => {
    ctx.fillStyle = C.steel; ctx.fillRect(74, 96, 18, 6);
    ctx.fillStyle = alpha(C.sky, 0.4); ctx.fillRect(74, 88, 18, 3);
  });
  line(ctx, co, INK, 3.5);
  ctx.beginPath(); ctx.moveTo(82, 84); ctx.lineTo(82, 100);
  ctx.lineWidth = 2.2; ctx.strokeStyle = alpha(C.ink, 0.6); ctx.stroke();
}

function braces(ctx) {
  for (const [b, bx] of [[A.braceA, 196], [A.braceB, 396]]) {
    fill(ctx, b, C.silver);
    clipped(ctx, b, () => {
      ctx.fillStyle = C.chrome; ctx.fillRect(bx, 100, 5, 60);
      ctx.fillStyle = C.steel; ctx.fillRect(bx + 9, 100, 5, 60);
    });
    line(ctx, b, INK, 3);
  }
  circle(ctx, 203, 112, 2.2, INK); circle(ctx, 203, 130, 2.2, INK);
  circle(ctx, 403, 122, 2.2, INK); circle(ctx, 403, 148, 2.2, INK);
}

function valveBlock(ctx) {
  for (let i = 0; i < 3; i++) {
    const x = A.VX[i], cx = A.VC[i];

    /* casing */
    const c = A.casing[i];
    fill(ctx, c, C.silver);
    clipped(ctx, c, () => {
      ctx.fillStyle = C.chrome; ctx.fillRect(x, 90, 9, 100);
      ctx.fillStyle = alpha(C.sky, 0.35); ctx.fillRect(x + 9, 90, 4, 100);
      ctx.fillStyle = alpha(C.cream, 0.85); ctx.fillRect(x + 13, 90, 4, 100);
      ctx.fillStyle = C.steel; ctx.fillRect(x + 25, 90, 9, 100);
      ctx.fillStyle = alpha(C.violet, 0.42); ctx.fillRect(x, 176, 34, 14);
      halftone(ctx, x + 25, 98, 9, 78, 7, (u, v) => 1.9 * (0.35 + 0.65 * v), alpha(C.ink, 0.32), 0.5);
    });
    line(ctx, c, INK, 3.5);

    /* top cap + knurling */
    const tc = A.capTop[i];
    fill(ctx, tc, C.silver);
    clipped(ctx, tc, () => {
      ctx.fillStyle = C.chrome; ctx.fillRect(x - 1, 76, 36, 6);
      ctx.fillStyle = C.steel; ctx.fillRect(x - 1, 88, 36, 6);
      ctx.fillStyle = alpha(C.violet, 0.32); ctx.fillRect(x - 1, 91, 36, 3);
    });
    ctx.strokeStyle = alpha(C.ink, 0.5); ctx.lineWidth = 1.6;
    for (let k = 0; k < 5; k++) {
      const kx = x + 4 + k * 6.5;
      ctx.beginPath(); ctx.moveTo(kx, 79); ctx.lineTo(kx, 91); ctx.stroke();
    }
    line(ctx, tc, INK, 3);

    /* bottom cap + knurling */
    const bc = A.capBot[i];
    fill(ctx, bc, C.silver);
    clipped(ctx, bc, () => {
      ctx.fillStyle = C.chrome; ctx.fillRect(x - 1, 184, 36, 5);
      ctx.fillStyle = C.steel; ctx.fillRect(x - 1, 194, 36, 8);
      ctx.fillStyle = alpha(C.violet, 0.4); ctx.fillRect(x - 1, 198, 36, 4);
    });
    ctx.strokeStyle = alpha(C.ink, 0.5); ctx.lineWidth = 1.6;
    for (let k = 0; k < 5; k++) {
      const kx = x + 4 + k * 6.5;
      ctx.beginPath(); ctx.moveTo(kx, 187); ctx.lineTo(kx, 199); ctx.stroke();
    }
    line(ctx, bc, INK, 3);

    /* stem */
    const st = A.stem[i];
    fill(ctx, st, C.chrome);
    ctx.fillStyle = alpha(C.steel, 0.7); ctx.fillRect(cx + 1, 58, 3, 22);
    line(ctx, st, INK, 3);

    /* finger button + pearl */
    const bt = A.button[i];
    fill(ctx, bt, C.chrome);
    clipped(ctx, bt, () => {
      ctx.fillStyle = C.cream; ctx.fillRect(cx - 21, 40, 42, 6);
      ctx.fillStyle = C.steel; ctx.fillRect(cx - 21, 52, 42, 6);
      ctx.fillStyle = alpha(C.sky, 0.35); ctx.fillRect(cx - 21, 47, 42, 3);
    });
    line(ctx, bt, INK, 3.5);
    const pe = A.pearl[i];
    fill(ctx, pe, C.ivory); line(ctx, pe, INK, 2.5);
    ctx.beginPath(); ctx.ellipse(cx - 4, 44.5, 6, 2.1, 0, 0, TAU);
    ctx.fillStyle = alpha(C.cream, 0.95); ctx.fill();
  }
  // sparkle on the middle button
  star4(ctx, 313, 36, 7, alpha(C.cream, 0.9), 0.18, 0.4);
}

/* ------------------------------------------------------------------ export */
export function draw(ctx) {
  if (!A) A = build();
  ctx.save();
  ctx.translate(0, -8);            // optical centring inside the 660x280 plate
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  mainSlide(ctx);                  // back tubing first …
  thirdSlide(ctx);
  secondSlide(ctx);
  firstSlide(ctx);
  bell(ctx);
  leadpipe(ctx);
  braces(ctx);
  valveBlock(ctx);                 // … valve block in front, hiding every joint
  ctx.restore();
}
