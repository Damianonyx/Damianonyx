// src/art/guitar.js — "AOS 74": an ORIGINAL offset double-cutaway solid-body electric.
// Flat retro vector illustration: 1970s hi-fi sleeve + modern editorial.
// Art space 340 x 940, origin top-left, 8 px safe margin, transparent background.
// Static art: draw() runs once at load, so detail is free. Pure Path2D + primitives.
//
// KEY COORDINATES (planned before drawing)
//   neck centre x = 170 | nut y = 205 | bridge y = 800 | scale = 595
//   headstock y 44..206 (shield, 3+3 pegs) | neck wood 205..640 (38 -> 52 wide)
//   fretboard 205..640 (30 -> 46 wide), 21 frets from the equal-temperament law
//   body outline: CLOSED uniform Catmull-Rom (tension .5) through 27 anchors
//     x 15..327, y 530..932  -> bass horn crown (84,534), treble horn (291,570)
//     upper bouts x 42 (y630) / x 276 (y664), waists x 48 (y732) / x 290 (y712)
//     lower bouts x 16 (y846) / x 324 (y828), bottom (170,932)
//   pickguard: same spline through 22 anchors, x 84..298, y 592..872
//   neck + fretboard overlap the body down to y = 640 (the neck pocket)
//   every join is G1 by construction: c1 = p1+(p2-p0)/6, c2 = p2-(p3-p1)/6.

import { C, TAU, mix, alpha, lerp, clamp, halftone, star4, roundRect, circle, ring, samplePath }
  from '../kit.js';

export const id = 'guitar';
export const w = 340;
export const h = 940;

/* ------------------------------------------------------------------ fixed dims */
const NCX = 170;                                   // neck centre line
const NUT_Y = 205, BRIDGE_Y = 800;
const SCALE_LEN = BRIDGE_Y - NUT_Y;                // 595
const NECK_W0 = 38, NECK_W1 = 52, NECK_BOT = 640;
const FB_TOP = 205, FB_BOT = 640, FB_W0 = 30, FB_W1 = 46;
const HEAD_TOP = 44;
const N_FRETS = 21;

const stringXNut = [155, 161, 167, 173, 179, 185];
const stringXBridge = [144, 154.4, 164.8, 175.2, 185.6, 196];
const pickupsY = [660, 705, 750];
const PU_W = 92;
const knobs = [[232, 792], [254, 816], [272, 842]];
const KNOB_R = 13;
const JACK = [242, 884];
const PEG_Y = [92, 130, 168];
const PEG_X = 16;                                  // post offset from centre

/* ------------------------------------------------------------------ geometry */
const fretY = (n) => NUT_Y + SCALE_LEN * (1 - Math.pow(2, -n / 12));
const fbHalf = (y) => lerp(FB_W0, FB_W1, (y - FB_TOP) / (FB_BOT - FB_TOP)) / 2;
const neckHalf = (y) => lerp(NECK_W0, NECK_W1, clamp((y - NUT_Y) / (NECK_BOT - NUT_Y))) / 2;
const strX = (i, y) => lerp(stringXNut[i], stringXBridge[i], (y - NUT_Y) / SCALE_LEN);
const about = (s, cx, cy) => new DOMMatrix([s, 0, 0, s, cx * (1 - s), cy * (1 - s)]);
const scaledPath = (d, s, cx, cy) => { const p = new Path2D(); p.addPath(new Path2D(d), about(s, cx, cy)); return p; };
const shiftPath = (path, dx, dy) => { const p = new Path2D(); p.addPath(path, new DOMMatrix([1, 0, 0, 1, dx, dy])); return p; };
const joinPath = (a, b) => { const p = new Path2D(); p.addPath(a); p.addPath(b); return p; };

/* ------------------------------------------------------------------ splines */
const r2 = (v) => Math.round(v * 100) / 100;
/** closed uniform Catmull-Rom -> cubic beziers, tension 0.5 (G1 everywhere) */
function spline(pts) {
  const n = pts.length;
  const P = (i) => pts[((i % n) + n) % n];
  let d = 'M ' + r2(pts[0][0]) + ' ' + r2(pts[0][1]);
  for (let i = 0; i < n; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    d += ' C ' + r2(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + r2(p1[1] + (p2[1] - p0[1]) / 6)
       + ' ' + r2(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + r2(p2[1] - (p3[1] - p1[1]) / 6)
       + ' ' + r2(p2[0]) + ' ' + r2(p2[1]);
  }
  return d + ' Z';
}

/* clockwise from the neck pocket, bass side */
const BODY_PTS = [
  [146, 612], [122, 592], [104, 556], [84, 534], [60, 540], [46, 580], [42, 630],
  [52, 684], [48, 732], [26, 788], [16, 846], [40, 900], [96, 928], [170, 932],
  [242, 922], [298, 886], [324, 828], [318, 766], [290, 712], [276, 664],
  [286, 618], [294, 582], [278, 560], [254, 568], [228, 600], [196, 616], [170, 618]
];
const GUARD_PTS = [
  [146, 624], [114, 632], [88, 652], [84, 692], [98, 730], [112, 766], [134, 784],
  [206, 786], [226, 812], [240, 850], [266, 872], [292, 852], [298, 806], [288, 756],
  [264, 708], [254, 664], [262, 622], [264, 596], [250, 592], [228, 618], [198, 630], [170, 632]
];

export const bodyPath = spline(BODY_PTS);
export const guardPath = spline(GUARD_PTS);

/* ------------------------------------------------------------------ outlines */
const neckPath = 'M 151 205 C 149 340 146 480 144 640 L 196 640 C 194 480 191 340 189 205 Z';
const fbPath = 'M 155 205 L 147 640 L 193 640 L 185 205 Z';

const headPath =
  'M 151 206 C 147 186 141 168 137 146 C 133 124 133 104 138 86' +
  ' C 143 70 150 56 161 48 C 166 44.5 174 44.5 179 48' +
  ' C 190 56 197 70 202 86 C 207 104 207 124 203 146' +
  ' C 199 168 193 186 189 206 Z';

/* ------------------------------------------------------------------ path cache */
const BODY = new Path2D(bodyPath);
const GUARD = new Path2D(guardPath);
// cel bands: A \ (A translated) clipped to A -> a crescent hugging one side
const BODY_UP = shiftPath(BODY, -1, 0);            // placeholder replaced below
const SHADE_WIDE = joinPath(BODY, shiftPath(BODY, -46, -52));
const SHADE_CORE = joinPath(BODY, shiftPath(BODY, -17, -19));
const LIGHT_BAND = joinPath(BODY, shiftPath(BODY, 18, 20));
const GUARD_UP = shiftPath(GUARD, -20, -22);
const GUARD_DN = shiftPath(GUARD, 11, 12);
const PG_SHADE = joinPath(GUARD, GUARD_UP);
const PG_LIGHT = joinPath(GUARD, GUARD_DN);
const GUARD_SHADOW = shiftPath(GUARD, 2.5, 3.5);

const HEAD = new Path2D(headPath);
const HEAD_IN = scaledPath(headPath, 0.88, 170, 128);
const HEAD_PIN = scaledPath(headPath, 0.945, 170, 128);
const NECK = new Path2D(neckPath);
const FB = new Path2D(fbPath);

const HEAD_SHADE = 'M 170 36 L 224 36 L 224 214 L 186 214 C 197 160 197 92 170 36 Z';
const HEAD_LIGHT = 'M 118 36 L 152 36 C 138 92 136 160 146 214 L 118 214 Z';
const P_HEAD_SHADE = new Path2D(HEAD_SHADE), P_HEAD_LIGHT = new Path2D(HEAD_LIGHT);

const INLAY_FRETS = [3, 5, 7, 9, 12, 15, 17, 19, 21];
const STR_W = [2.8, 2.4, 2.0, 1.7, 1.4, 1.2];
const STR_C = [mix(C.silver, C.steel, 0.35), C.silver, C.silver, C.chrome, C.chrome, C.ice];
const POST_OF = [[154, 168], [154, 130], [154, 92], [186, 92], [186, 130], [186, 168]];

/* ------------------------------------------------------------------ guard screws */
function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
const blocked = (x, y) => {
  if (x > 134 && x < 206 && y < 652) return true;                 // neck pocket
  if (x > 116 && x < 224 && y > 774 && y < 828) return true;      // bridge
  for (const py of pickupsY) if (x > 114 && x < 226 && Math.abs(y - py) < 23) return true;
  for (const k of knobs) if (Math.hypot(x - k[0], y - k[1]) < 23) return true;
  if (Math.hypot(x - JACK[0], y - JACK[1]) < 21) return true;
  return false;
};
/** screws every ~70 px of guard perimeter, inset 13 px along the inward normal */
function computeScrews() {
  const N = 800;
  const pts = samplePath(guardPath, N);
  const ds = new Array(N);
  for (let i = 0; i < N; i++) {
    const a = pts[i], b = pts[(i + 1) % N];
    ds[i] = Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const sgn = signedArea(pts) > 0 ? 1 : -1;
  const out = [];
  const STEP = 70, INSET = 13;
  let target = 34, acc = 0;
  for (let i = 0; i < N; i++) {
    const d = ds[i];
    if (d < 1e-6) continue;
    const a = pts[i], b = pts[(i + 1) % N];
    while (acc + d >= target && out.length < 48) {
      const k = (target - acc) / d;
      const x = a[0] + (b[0] - a[0]) * k, y = a[1] + (b[1] - a[1]) * k;
      const tx = (b[0] - a[0]) / d, ty = (b[1] - a[1]) / d;
      const px = x - sgn * ty * INSET, py = y + sgn * tx * INSET;
      if (!blocked(px, py)) out.push([px, py]);
      target += STEP;
    }
    acc += d;
  }
  return out;
}
const SCREWS = computeScrews();

/* ================================================================== draw */
export function draw(ctx) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  /* ------------------------------------------------------------ helpers */
  const rr = (x, y, ww, hh, r, fill, stroke, lw) => {
    roundRect(ctx, x, y, ww, hh, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = lw || 2.5; ctx.strokeStyle = stroke; ctx.stroke(); }
  };
  const ln = (x0, y0, x1, y1, stroke, lw) => {
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
    ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke();
  };
  const clip = (path, fn) => { ctx.save(); ctx.clip(path); fn(); ctx.restore(); };
  const chrome = (y0, y1) => {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0.00, mix(C.steel, C.purple, 0.35));
    g.addColorStop(0.14, C.chrome);
    g.addColorStop(0.34, C.ice);
    g.addColorStop(0.52, C.silver);
    g.addColorStop(0.66, C.chrome);
    g.addColorStop(0.86, C.steel);
    g.addColorStop(1.00, mix(C.steel, C.purple, 0.45));
    return g;
  };
  const chromeX = (x0, x1) => {
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0.00, mix(C.steel, C.purple, 0.35));
    g.addColorStop(0.16, C.chrome);
    g.addColorStop(0.38, C.ice);
    g.addColorStop(0.56, C.silver);
    g.addColorStop(0.72, C.chrome);
    g.addColorStop(1.00, mix(C.steel, C.purple, 0.45));
    return g;
  };
  const knobG = (x, y, r) => {
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.42, r * 0.08, x, y, r);
    g.addColorStop(0, C.chrome); g.addColorStop(0.45, C.silver);
    g.addColorStop(0.80, C.steel); g.addColorStop(1, mix(C.steel, C.purple, 0.42));
    return g;
  };
  /** long soft specular: wide faint bed + core + hot line (no shadowBlur) */
  const spec = (d, w0, w1, w2) => {
    const p = new Path2D(d);
    ctx.lineWidth = w0; ctx.strokeStyle = alpha(C.ice, 0.13); ctx.stroke(p);
    ctx.lineWidth = w1; ctx.strokeStyle = alpha(C.ice, 0.34); ctx.stroke(p);
    ctx.lineWidth = w2; ctx.strokeStyle = alpha(C.cream, 0.55); ctx.stroke(p);
  };

  /* ------------------------------------------------------------ gradients */
  const gBody = ctx.createLinearGradient(34, 520, 150, 932);
  gBody.addColorStop(0.00, C.violet);
  gBody.addColorStop(0.42, mix(C.violet, C.purple, 0.55));
  gBody.addColorStop(1.00, C.purple);

  const gNeck = ctx.createLinearGradient(143, 0, 197, 0);
  gNeck.addColorStop(0, C.cream); gNeck.addColorStop(0.45, C.ivory); gNeck.addColorStop(1, C.sand);

  const gFB = ctx.createLinearGradient(0, FB_TOP, 0, FB_BOT);
  gFB.addColorStop(0, C.ink); gFB.addColorStop(1, mix(C.ink, C.purple, 0.55));

  const gHead = ctx.createLinearGradient(130, 0, 210, 0);
  gHead.addColorStop(0, C.cream); gHead.addColorStop(0.5, C.ivory); gHead.addColorStop(1, C.sand);

  const gPanel = ctx.createLinearGradient(0, 50, 0, 200);
  gPanel.addColorStop(0, C.violet); gPanel.addColorStop(1, C.purple);

  const gPG = ctx.createLinearGradient(92, 600, 292, 880);
  gPG.addColorStop(0, C.cream); gPG.addColorStop(0.55, C.ivory); gPG.addColorStop(1, C.sand);

  /* ============================================================ BODY ==== */
  ctx.fillStyle = gBody; ctx.fill(BODY);
  clip(BODY, () => {
    // cel light: crescent hugging the upper-left edge
    ctx.fillStyle = alpha(C.lilac, 0.26); ctx.fill(LIGHT_BAND, 'evenodd');
    // cel shade: two crescents hugging the lower-right edge (inner offset shape)
    ctx.fillStyle = alpha(C.purple, 0.40); ctx.fill(SHADE_WIDE, 'evenodd');
    ctx.fillStyle = alpha(mix(C.purple, C.ink, 0.50), 0.55); ctx.fill(SHADE_CORE, 'evenodd');
    // halftone screen inside the shade
    halftone(ctx, 168, 726, 176, 214, 13,
      (u, v) => 0.5 + 3.0 * (0.15 + 0.85 * v), alpha(C.ink, 0.30), 0.5);
    // electric-blue racing stripe pair sweeping diagonally across the lower bout
    ctx.save();
    ctx.translate(168, 872); ctx.rotate(-0.42);
    ctx.fillStyle = C.blue; ctx.fillRect(-330, -36, 660, 26);
    ctx.fillStyle = C.sky; ctx.fillRect(-330, 4, 660, 10);
    ctx.restore();
    // engraved retro arcs, lower left bout
    for (let k = 0; k < 3; k++) {
      ctx.beginPath(); ctx.arc(0, 940, 70 + k * 18, -1.35, -0.35);
      ctx.lineWidth = 2.2; ctx.strokeStyle = alpha(C.ivory, 0.24); ctx.stroke();
    }
    // long soft speculars: bass-side horn, bass flank, lower bout
    spec('M 80 552 C 64 560 56 584 55 612 C 54 636 58 656 62 672', 11, 4.2, 1.6);
    spec('M 66 664 C 60 724 52 782 48 832', 13, 4.6, 1.6);
    spec('M 30 838 C 26 872 44 902 84 916 C 110 924 140 926 168 926', 12, 4.4, 1.6);
    // thin rim on the treble horn shoulder
    ctx.beginPath(); ctx.moveTo(262, 578); ctx.bezierCurveTo(276, 570, 288, 574, 292, 590);
    ctx.lineWidth = 2.6; ctx.strokeStyle = alpha(C.lilac, 0.40); ctx.stroke();
  });

  // body graphic: sparkle on the lower left bout
  star4(ctx, 58, 806, 16, C.ink, 0.22, 0.15);
  star4(ctx, 58, 806, 13, C.ivory, 0.22, 0.15);
  star4(ctx, 58, 806, 5.5, C.blue, 0.22, 0.15);

  // ivory binding = inner half of a 12 px stroke -> a 6 px line inside the edge
  clip(BODY, () => { ctx.lineWidth = 12; ctx.strokeStyle = C.ivory; ctx.stroke(BODY); });
  // ink contour, 4.5 px, centred on the silhouette
  ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke(BODY);

  /* ========================================================= PICKGUARD ==== */
  ctx.fillStyle = alpha(C.ink, 0.30); ctx.fill(GUARD_SHADOW);
  ctx.fillStyle = gPG; ctx.fill(GUARD);
  clip(GUARD, () => {
    ctx.fillStyle = alpha(C.sand, 0.70); ctx.fill(PG_SHADE, 'evenodd');
    ctx.fillStyle = alpha(C.cream, 0.90); ctx.fill(PG_LIGHT, 'evenodd');
    // three-ply edge: ink / cream / ink
    ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.stroke(GUARD);
    ctx.lineWidth = 6; ctx.strokeStyle = C.cream; ctx.stroke(GUARD);
    ctx.lineWidth = 2.6; ctx.strokeStyle = C.ink; ctx.stroke(GUARD);
  });
  // thin ink contour
  ctx.lineWidth = 2.4; ctx.strokeStyle = C.ink; ctx.stroke(GUARD);
  // perimeter screws
  SCREWS.forEach(([sx, sy], i) => {
    circle(ctx, sx + 0.8, sy + 1.2, 4.6, alpha(C.ink, 0.22));
    circle(ctx, sx, sy, 4.3, chrome(sy - 4.3, sy + 4.3));
    ring(ctx, sx, sy, 4.3, 1.8, C.ink);
    const a = 0.6 + i * 1.13;
    ln(sx - Math.cos(a) * 2.6, sy - Math.sin(a) * 2.6,
       sx + Math.cos(a) * 2.6, sy + Math.sin(a) * 2.6, alpha(C.ink, 0.85), 1.4);
    circle(ctx, sx - 1.2, sy - 1.4, 1.1, alpha(C.cream, 0.9));
  });

  /* ============================================================ NECK ==== */
  ctx.fillStyle = gNeck; ctx.fill(NECK);
  clip(NECK, () => {
    ctx.fillStyle = alpha(C.sand, 0.85);
    ctx.fill(new Path2D('M 186 200 C 188 340 191 480 194 644 L 200 644 L 200 200 Z'));
    ctx.fillStyle = alpha(mix(C.sand, C.ink, 0.30), 0.9);
    ctx.fill(new Path2D('M 140 616 L 200 616 L 200 644 L 140 644 Z'));   // heel band
    ctx.fillStyle = alpha(C.cream, 0.8);
    ctx.fill(new Path2D('M 148 200 C 146 340 143 480 140 644 L 145 644 C 148 480 151 340 153 200 Z'));
  });
  ctx.lineWidth = 3; ctx.strokeStyle = C.ink; ctx.stroke(NECK);

  /* ------------------------------------------------------- fretboard */
  ctx.fillStyle = gFB; ctx.fill(FB);
  ctx.lineWidth = 2.4; ctx.strokeStyle = C.ink; ctx.stroke(FB);

  // 21 frets, spacing from  scale * (1 - 2^(-n/12))  -> correctly converging
  for (let n = 1; n <= N_FRETS; n++) {
    const y = fretY(n), hw = fbHalf(y) + 1.1;
    ln(170 - hw, y, 170 + hw, y, chrome(y - 2.4, y + 2.4), 4.6);
    ln(170 - hw + 1, y - 1.5, 170 + hw - 1, y - 1.5, alpha(C.chrome, 0.9), 1.3);
    ln(170 - hw + 1, y + 2.5, 170 + hw - 1, y + 2.5, alpha(C.ink, 0.55), 1.1);
  }
  // dot inlays (double at 12) + side dots
  for (const n of INLAY_FRETS) {
    const y = (fretY(n - 1) + fretY(n)) / 2;
    const xs = n === 12 ? [170 - 11, 170 + 11] : [170];
    for (const x of xs) {
      circle(ctx, x, y, 5.5, alpha(C.ink, 0.95));
      circle(ctx, x, y, 4.4, C.ivory);
      circle(ctx, x - 1.2, y - 1.4, 1.5, C.cream);
    }
    circle(ctx, 170 - fbHalf(y) - 1.5, y, 1.4, alpha(C.ivory, 0.9));
  }
  // nut
  rr(149, 196, 42, 10, 2.5, C.cream, C.ink, 2.4);
  for (let i = 0; i < 6; i++) ln(stringXNut[i], 197.5, stringXNut[i], 204.5, alpha(C.ink, 0.75), 2);

  /* ====================================================== HEADSTOCK ==== */
  ctx.fillStyle = gHead; ctx.fill(HEAD);
  clip(HEAD, () => {
    ctx.fillStyle = alpha(C.sand, 0.85); ctx.fill(P_HEAD_SHADE);
    ctx.fillStyle = alpha(C.cream, 0.9); ctx.fill(P_HEAD_LIGHT);
  });
  ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke(HEAD);
  // violet inset panel + blue pinstripe
  ctx.fillStyle = gPanel; ctx.fill(HEAD_IN);
  ctx.lineWidth = 2.4; ctx.strokeStyle = alpha(C.ink, 0.85); ctx.stroke(HEAD_IN);
  ctx.lineWidth = 1.8; ctx.strokeStyle = alpha(C.blue, 0.95); ctx.stroke(HEAD_PIN);
  // logo + wordmark, both above the tuner posts so no string ever crosses them
  star4(ctx, 170, 61, 12, C.ink, 0.20, 0);
  star4(ctx, 170, 61, 9.6, C.chrome, 0.20, 0);
  star4(ctx, 170, 61, 4, C.blue, 0.20, 0);
  ctx.fillStyle = C.ivory; ctx.font = '700 8px Grotesk, sans-serif';
  ctx.fillText('AOS', 170, 82);

  // 6 pegs: stem + button outside, gear housing + post inside
  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1;
    for (let r = 0; r < 3; r++) {
      const y = PEG_Y[r];
      const bx = 170 + side * 52, ex = 170 + side * 28;
      rr(Math.min(bx, ex), y - 3.6, Math.abs(ex - bx), 7.2, 3.6, chromeX(Math.min(bx, ex), Math.max(bx, ex)), C.ink, 2.2);
      rr(bx - 7, y - 9.5, 14, 19, 6.5, chrome(y - 9.5, y + 9.5), C.ink, 2.6);
      ln(bx - 3.4, y - 6, bx - 3.4, y + 5, alpha(C.cream, 0.85), 1.8);
      const px = 170 + side * PEG_X;
      circle(ctx, px, y, 8.6, mix(C.steel, C.purple, 0.35));
      ring(ctx, px, y, 8.6, 2.2, C.ink);
      circle(ctx, px, y, 5.2, chrome(y - 5.2, y + 5.2));
      ring(ctx, px, y, 5.2, 2.2, C.ink);
      circle(ctx, px, y, 1.7, alpha(C.ink, 0.85));
      for (let k = 0; k < 3; k++) {                       // string wraps on the post
        ctx.beginPath(); ctx.arc(px, y, 3.4 + k * 0.9, 0.5 + k * 0.5, 2.4 + k * 0.5);
        ctx.lineWidth = 1; ctx.strokeStyle = alpha(C.cream, 0.7); ctx.stroke();
      }
    }
  }
  // string runs: nut -> post (no crossings)
  for (let i = 0; i < 6; i++) {
    const [px, py] = POST_OF[i];
    ln(stringXNut[i] + 0.9, NUT_Y, px + 0.9, py, alpha(C.ink, 0.35), STR_W[i] + 1.2);
    ln(stringXNut[i], NUT_Y, px, py, STR_C[i], Math.max(1, STR_W[i] * 0.8));
  }

  /* ========================================================= PICKUPS ==== */
  pickupsY.forEach((y) => {
    const pw = PU_W, x0 = 170 - pw / 2, hh = 13;
    rr(x0 + 2, y - hh + 3.5, pw, hh * 2, 9, alpha(C.ink, 0.30));          // cast shadow
    rr(x0, y - hh, pw, hh * 2, 9, chrome(y - hh, y + hh), C.ink, 3);
    clip(new Path2D('M ' + x0 + ' ' + (y - hh) + ' h ' + pw + ' v ' + (hh * 2) + ' h ' + (-pw) + ' Z'), () => {
      ctx.fillStyle = alpha(C.purple, 0.28); ctx.fillRect(x0, y + 2.5, pw, hh);
      ctx.fillStyle = alpha(C.cream, 0.55); ctx.fillRect(x0, y - hh + 2, pw, 3);
    });
    ln(x0 + 6, y - hh + 4.2, x0 + pw - 6, y - hh + 4.2, alpha(C.chrome, 0.9), 1.8);
    for (let i = 0; i < 6; i++) {                                          // pole pieces
      const x = strX(i, y);
      circle(ctx, x, y, 3.7, knobG(x, y, 3.7));
      ring(ctx, x, y, 3.7, 1.5, alpha(C.ink, 0.9));
      circle(ctx, x, y, 1.35, alpha(C.ink, 0.9));
      circle(ctx, x - 1.1, y - 1.2, 0.8, alpha(C.cream, 0.9));
    }
    for (const sx of [x0 + 8, x0 + pw - 8]) {                              // mounting screws
      circle(ctx, sx, y, 3.2, chrome(y - 3.2, y + 3.2));
      ring(ctx, sx, y, 3.2, 1.6, C.ink);
      ln(sx - 1.8, y, sx + 1.8, y, alpha(C.ink, 0.8), 1.1);
    }
  });

  /* ========================================================== BRIDGE ==== */
  rr(130, 786, 84, 32, 6, alpha(C.ink, 0.30));
  rr(128, 784, 84, 32, 6, chrome(784, 816), C.ink, 3.2);
  clip(new Path2D('M 128 784 h 84 v 32 h -84 Z'), () => {
    ctx.fillStyle = alpha(C.purple, 0.30); ctx.fillRect(128, 800, 84, 16);
    ctx.fillStyle = alpha(C.cream, 0.5); ctx.fillRect(128, 786, 84, 3);
  });
  ln(133, 788.5, 207, 788.5, alpha(C.chrome, 0.9), 1.8);
  for (let i = 0; i < 6; i++) {                                            // saddles
    const x = stringXBridge[i];
    rr(x - 5.5, 790, 11, 15, 2.5, chrome(790, 805), C.ink, 2);
    ln(x - 3.6, 792.4, x + 3.6, 792.4, alpha(C.cream, 0.85), 1.3);
    circle(ctx, x, 800.5, 1.7, alpha(C.ink, 0.85));
  }
  for (const [sx, sy] of [[133, 790], [207, 790], [133, 810], [207, 810]]) {
    circle(ctx, sx, sy, 2.9, chrome(sy - 2.9, sy + 2.9));
    ring(ctx, sx, sy, 2.9, 1.5, C.ink);
  }
  // tremolo arm: from the bridge, curving to the lower left over the body
  const armD = new Path2D('M 140 810 C 120 826 102 850 92 876');
  ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.stroke(armD);
  ctx.lineWidth = 7; ctx.strokeStyle = chromeX(86, 146); ctx.stroke(armD);
  const armHi = new Path2D('M 138 807 C 118 823 101 847 91 873');
  ctx.lineWidth = 2; ctx.strokeStyle = alpha(C.cream, 0.9); ctx.stroke(armHi);
  circle(ctx, 140, 808, 7.4, chrome(800.6, 815.4));
  ring(ctx, 140, 808, 7.4, 2.6, C.ink);
  circle(ctx, 90, 882, 10.5, C.ink);
  circle(ctx, 90, 882, 8.4, knobG(90, 882, 8.4));
  circle(ctx, 87, 878.5, 2.6, alpha(C.cream, 0.9));

  /* ========================================================== STRINGS === */
  for (let i = 0; i < 6; i++) {
    const x0 = stringXBridge[i], x1 = stringXNut[i];
    ln(x0 + 1.2, BRIDGE_Y, x1 + 1.2, NUT_Y, alpha(C.ink, 0.35), STR_W[i] + 1.4);
    ln(x0, BRIDGE_Y, x1, NUT_Y, STR_C[i], STR_W[i]);
    if (i < 3) ln(x0 - 0.6, BRIDGE_Y, x1 - 0.6, NUT_Y, alpha(C.cream, 0.7), STR_W[i] * 0.34);
    circle(ctx, x0, 803, 1.9, alpha(C.ink, 0.9));
  }

  /* ============================================================= KNOBS === */
  knobs.forEach(([x, y], k) => {
    const r = KNOB_R;
    circle(ctx, x + 2, y + 3, r, alpha(C.ink, 0.28));
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = knobG(x, y, r); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = C.ink; ctx.stroke();
    for (let a = 0; a < 12; a++) {                                        // knurl
      const ang = a / 12 * TAU + 0.22 + k * 0.3;
      ln(x + Math.cos(ang) * (r - 4.4), y + Math.sin(ang) * (r - 4.4),
         x + Math.cos(ang) * (r - 1.5), y + Math.sin(ang) * (r - 1.5), alpha(C.ink, 0.32), 1.8);
    }
    circle(ctx, x, y, r * 0.62, chrome(y - r * 0.62, y + r * 0.62));
    ring(ctx, x, y, r * 0.62, 2, alpha(C.ink, 0.85));
    ln(x, y, x + Math.cos(-1.05) * r * 0.92, y + Math.sin(-1.05) * r * 0.92, C.violet, 3);
    circle(ctx, x, y, 2.2, C.ink);
    circle(ctx, x - r * 0.26, y - r * 0.30, r * 0.15, alpha(C.cream, 0.9));
  });

  /* =============================================================== JACK === */
  const [jx, jy] = JACK;
  circle(ctx, jx + 2, jy + 3, 13, alpha(C.ink, 0.28));
  circle(ctx, jx, jy, 12.5, chrome(jy - 12.5, jy + 12.5));
  ring(ctx, jx, jy, 12.5, 3, C.ink);
  circle(ctx, jx, jy, 7.4, mix(C.steel, C.purple, 0.5));
  ring(ctx, jx, jy, 7.4, 2, C.ink);
  circle(ctx, jx, jy, 3.7, C.ink);
  circle(ctx, jx - 2.5, jy - 3.5, 2.2, alpha(C.ice, 0.7));
  for (const [sx, sy] of [[jx, jy - 10], [jx, jy + 10]]) {
    circle(ctx, sx, sy, 2.2, C.chrome); ring(ctx, sx, sy, 2.2, 1.3, C.ink);
  }

  /* ========================================================= SPARKLES === */
  star4(ctx, 205, 786, 11, alpha(C.cream, 0.95), 0.16, 0.3);
  star4(ctx, 205, 786, 4, C.chrome, 0.16, 0.3);
  star4(ctx, 300, 862, 8, alpha(C.cream, 0.85), 0.16, 0.1);
  star4(ctx, 120, 668, 7, alpha(C.cream, 0.8), 0.16, 0.4);
  star4(ctx, 96, 566, 6, alpha(C.ice, 0.8), 0.16, 0.2);

  ctx.restore();
}

/* ================================================================== export */
export const GUITAR = {
  w, h, bodyPath, guardPath,
  dims: {
    bridgeY: BRIDGE_Y,
    nutY: NUT_Y,
    neckW0: NECK_W0,
    neckW1: NECK_W1,
    neckBottom: NECK_BOT,
    headTop: HEAD_TOP,
    stringXBridge: stringXBridge.slice(),
    stringXNut: stringXNut.slice(),
    pickupsY: pickupsY.slice(),
    pickupW: PU_W,
    knobs: knobs.map((p) => p.slice()),
    knobR: KNOB_R,
    jack: JACK.slice(),
    guardScrews: SCREWS.map((p) => p.slice()),
    // extras, handy for the 3D hand-off
    neckCX: NCX, scaleLen: SCALE_LEN, frets: N_FRETS,
    bodyTop: 530, bodyBottom: 932, fretboardBottom: FB_BOT,
    fretY: (n) => fretY(n), stringX: (i, y) => strX(i, y)
  }
};
