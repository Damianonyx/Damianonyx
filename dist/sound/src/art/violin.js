// src/art/violin.js — "THE ART OF SOUND" instrument plate 04: violin + bow.
// Flat vector, 1970s jazz-poster cel shading. Art space 260 x 680, origin top-left, 8 px margin.
// Real violin anatomy: narrow upper bout, four sharp corners, deep C-bout (58% waist),
// wide lower bout, slim italic f-holes, finely cut bridge, kidney chin rest, diagonal bow behind.
import { C, alpha, mix, TAU, halftone, star4, circle, poly } from '../kit.js';

export const id = 'violin';
export const w = 260;
export const h = 680;

/* ------------------------------------------------------------------ helpers */
const CX = 130;                       // instrument centre line
const TOP = 258, BOT = 650;           // body vertical extent
const BCY = (TOP + BOT) / 2;          // 454 — body centre (purfling scale origin)
const P = (d) => new Path2D(d);
const ln = (ctx, x0, y0, x1, y1, c, lw) => {
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
  ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.stroke();
};
/** body outline + a translated copy, filled even-odd -> an inner band that follows the edge */
const band = (dx, dy) => {
  const p = new Path2D();
  p.addPath(BODY);
  p.addPath(BODY, { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy });
  return p;
};
function spiralD(cx, cy, r0, r1, turns, phase, steps = 120) {
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const k = i / steps, a = phase + k * turns * TAU, r = r0 + (r1 - r0) * k;
    d += (i ? 'L' : 'M') + (cx + Math.cos(a) * r).toFixed(2) + ',' + (cy + Math.sin(a) * r).toFixed(2);
  }
  return d;
}
const bez = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
          u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
};
const bezTan = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return [3 * u * u * (p1[0] - p0[0]) + 6 * u * t * (p2[0] - p1[0]) + 3 * t * t * (p3[0] - p2[0]),
          3 * u * u * (p1[1] - p0[1]) + 6 * u * t * (p2[1] - p1[1]) + 3 * t * t * (p3[1] - p2[1])];
};

/* ------------------------------------------------------------------ body outline
   Right half in (dx from axis, y). Chained cubics, mirrored exactly for the left half.
   top block -> upper bout max (92,332) -> S-dip -> CORNER (88,398) -> concave C-bout
   waist (68,440) -> CORNER (102,492) -> lower bout max (118,560) -> bottom centre (0,650). */
const HALF = [
  [24, 257, 44, 259, 58, 264],        // top block
  [86, 272, 92, 300, 92, 332],        // upper bout, vertical tangent at max
  [92, 368, 72, 382, 88, 398],        // narrow, then flare into the upper corner point
  [76, 414, 68, 426, 68, 440],        // C-bout upper half -> waist (58% of lower bout)
  [68, 460, 84, 472, 94, 482],        // C-bout lower half
  [97, 486, 99, 489, 102, 492],       // corner edge -> lower corner point
  [6, 510, 118, 532, 118, 560],       // lower bout sweep out to max
  [118, 610, 86, 650, 0, 650]         // bottom, horizontal tangent on the axis
];
function bodyD() {
  const right = [];
  let p = [0, TOP];
  for (const s of HALF) { right.push([p, [s[0], s[1]], [s[2], s[3]], [s[4], s[5]]]); p = [s[4], s[5]]; }
  let d = 'M ' + CX + ',' + TOP;
  for (const [, c1, c2, b] of right) {
    d += ' C ' + (CX + c1[0]) + ',' + c1[1] + ' ' + (CX + c2[0]) + ',' + c2[1] + ' ' + (CX + b[0]) + ',' + b[1];
  }
  for (let i = right.length - 1; i >= 0; i--) {          // mirrored, reversed -> exact symmetry
    const [a, c1, c2] = right[i];
    d += ' C ' + (CX - c2[0]) + ',' + c2[1] + ' ' + (CX - c1[0]) + ',' + c1[1] + ' ' + (CX - a[0]) + ',' + a[1];
  }
  return d + ' Z';
}
const BODY = P(bodyD());
const bandR = band(-36, 0);           // right core shade
const bandL = band(26, 0);            // left light
const bandB = band(0, -30);           // bottom shade
const bandT = band(0, 20);            // top light
const bandHi = band(9, 0);            // crisp edge highlight

/* ------------------------------------------------------------------ furniture */
const FB = P('M 113,124 L 147,124 C 151,210 157,292 158,364 ' +
             'C 158,377 148,384 130,384 C 112,384 102,377 102,364 ' +
             'C 103,292 109,210 113,124 Z');
const NECK = P('M 111,116 L 149,116 L 151,258 Q 130,265 109,258 Z');
const PEGBOX = P('M 109,58 Q 130,52 151,58 L 148,120 Q 130,126 112,120 Z');
const SLOT = P('M 119,66 L 141,66 L 139,114 L 121,114 Z');
const SCROLL = P('M 130,10 C 154,10 165,25 165,39 C 165,55 152,66 130,66 ' +
                 'C 108,66 95,55 95,39 C 95,25 106,10 130,10 Z');
const NUT = P('M 110,119 Q 130,115 150,119 L 150,127 Q 130,123 110,127 Z');
const SADDLE = P('M 116,636 Q 130,632 144,636 L 144,645 Q 130,641 116,645 Z');
const TAIL = P('M 107,510 Q 130,503 153,510 L 146,586 Q 130,597 114,586 Z');
const SPIRAL = P(spiralD(130, 39, 26, 3.5, 2.25, -0.7));

/* bridge: 48 wide, crown 464, feet 504; top edge is one quadratic -> strings sit exactly on it */
const BRIDGE = P('M 106,504 L 106,476 Q 130,452 154,476 L 154,504 L 145,504 L 144,492 ' +
                 'Q 130,482 116,492 L 115,504 Z');
const HEART = P('M 130,482 C 124,477 123,472 126,471 C 128,470 130,472 130,473 ' +
                'C 130,472 132,470 134,471 C 137,472 136,477 130,482 Z');
const kidney = (x, y, rot) => { const p = new Path2D(); p.ellipse(x, y, 3.4, 2.6, rot, 0, TAU); return p; };
const KID_L = kidney(114, 480, -0.3), KID_R = kidney(146, 480, 0.3);
const BRIDGE_CUT = new Path2D();
BRIDGE_CUT.addPath(BRIDGE); BRIDGE_CUT.addPath(HEART); BRIDGE_CUT.addPath(KID_L); BRIDGE_CUT.addPath(KID_R);
const bridgeY = (x) => { const t = (x - 106) / 48; return 476 - 48 * t * (1 - t); };

/* chin rest: smooth ink kidney, concave side toward the tailpiece */
const CHIN = P('M -40,2 C -40,-16 -24,-28 -4,-28 C 14,-28 30,-20 36,-8 ' +
               'C 30,-12 18,-14 8,-10 C -4,-5 -12,2 -14,10 C -22,20 -34,18 -40,2 Z');

/* ------------------------------------------------------------------ f-holes
   Slim italic S of varying width (thin ends, fat middle), round eyes, one nick at the bridge line. */
const FH_SEG = [
  [[190, 426], [178, 442], [176, 462], [184, 478]],
  [[184, 478], [192, 494], [198, 506], [200, 521]]
];
function buildFHole() {
  const N = 26, pts = [], tan = [];
  for (const s of FH_SEG) {
    for (let i = 0; i < N; i++) {
      const t = i / N;
      pts.push(bez(s[0], s[1], s[2], s[3], t));
      tan.push(bezTan(s[0], s[1], s[2], s[3], t));
    }
  }
  const last = FH_SEG[FH_SEG.length - 1];
  pts.push([last[3][0], last[3][1]]);
  tan.push(bezTan(last[0], last[1], last[2], last[3], 1));
  const n = pts.length, cum = new Array(n), wid = new Array(n);
  cum[0] = 0;
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const L = cum[n - 1] || 1;
  const inner = [], outer = [], nor = [];
  let nickI = 0, best = 1e9;
  for (let i = 0; i < n; i++) {
    const s = cum[i] / L;
    const wv = 4 + 6.6 * Math.sin(Math.PI * Math.pow(s, 0.78));   // thin ends, thick middle
    wid[i] = wv;
    let tx = tan[i][0], ty = tan[i][1];
    const m = Math.hypot(tx, ty) || 1; tx /= m; ty /= m;
    const nx = -ty, ny = tx;                                      // +n = inner (toward the bridge)
    nor[i] = [nx, ny, tx, ty];
    inner.push([pts[i][0] + nx * wv / 2, pts[i][1] + ny * wv / 2]);
    outer.push([pts[i][0] - nx * wv / 2, pts[i][1] - ny * wv / 2]);
    const d = Math.abs(pts[i][1] - 470);
    if (d < best) { best = d; nickI = i; }
  }
  const [nx, ny, tx, ty] = nor[nickI], b = inner[nickI];
  inner.splice(nickI, 1,                                       // mitred nick jutting toward the bridge
    [b[0] - tx * 4, b[1] - ty * 4],
    [b[0] + nx * 8, b[1] + ny * 8],
    [b[0] + tx * 4, b[1] + ty * 4]);
  const p = new Path2D();
  p.moveTo(inner[0][0], inner[0][1]);
  for (let i = 1; i < inner.length; i++) p.lineTo(inner[i][0], inner[i][1]);
  for (let i = outer.length - 1; i >= 0; i--) p.lineTo(outer[i][0], outer[i][1]);
  p.closePath();
  return { path: p, top: pts[0], bot: pts[n - 1] };
}
const FH = buildFHole();

/* strings: nut x, bridge x, tailpiece x, gauge, colour, peg anchor */
const STR = [
  { nx: 119.0, bx: 114.0, tx: 118.0, g: 2.8, c: C.sand,   peg: [122, 96] },
  { nx: 126.3, bx: 125.0, tx: 126.0, g: 2.4, c: C.silver, peg: [124, 72] },
  { nx: 133.7, bx: 135.0, tx: 134.0, g: 1.9, c: C.silver, peg: [136, 84] },
  { nx: 141.0, bx: 146.0, tx: 142.0, g: 1.4, c: C.chrome, peg: [138, 108] }
];

/* ------------------------------------------------------------------ bow
   Behind everything, lower-left -> upper-right at 72 degrees. Frog clears the lower bout,
   stick disappears behind the plate and re-emerges above the top block, tip at the upper right. */
const BA = [34, 660], BB = [238, 32];
const BL = Math.hypot(BB[0] - BA[0], BB[1] - BA[1]);
const BAng = Math.atan2(BB[1] - BA[1], BB[0] - BA[0]);

function drawBow(ctx) {
  ctx.save();
  ctx.translate(BA[0], BA[1]);
  ctx.rotate(BAng);
  const L = BL;
  // ivory hair ribbon
  ctx.beginPath();
  ctx.moveTo(14, 11.5); ctx.lineTo(L - 26, 4.5); ctx.lineTo(L - 26, 8); ctx.lineTo(14, 15);
  ctx.closePath();
  ctx.fillStyle = C.ivory; ctx.fill();
  ln(ctx, 16, 13.4, L - 28, 6.4, alpha(C.sand, 0.9), 1);
  // camber, tapered stick
  ctx.beginPath();
  ctx.moveTo(-4, -4.6);
  ctx.bezierCurveTo(L * 0.33, -13, L * 0.66, -11, L, -1.6);
  ctx.lineTo(L, 1.6);
  ctx.bezierCurveTo(L * 0.66, -5.4, L * 0.33, -7, -4, 4.6);
  ctx.closePath();
  ctx.fillStyle = C.ink; ctx.fill();
  ctx.beginPath();
  ctx.moveTo(4, -3.2);
  ctx.bezierCurveTo(L * 0.33, -11, L * 0.66, -9, L - 8, -1.1);
  ctx.strokeStyle = alpha(C.violet, 0.95); ctx.lineWidth = 1.7; ctx.stroke();
  // pointed tip / head
  ctx.beginPath();
  ctx.moveTo(L - 30, -3); ctx.lineTo(L + 6, -1.5); ctx.lineTo(L + 6, 6);
  ctx.lineTo(L - 22, 9); ctx.closePath();
  ctx.fillStyle = C.ink; ctx.fill();
  poly(ctx, [[L - 26, 4.5], [L + 4, 3.2], [L + 4, 6], [L - 24, 8]], C.ivory);
  // frog
  ctx.beginPath();
  ctx.moveTo(-10, -6); ctx.lineTo(28, -7.5); ctx.lineTo(30, 12); ctx.lineTo(-10, 13);
  ctx.closePath();
  ctx.fillStyle = C.ink; ctx.fill();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.rect(-10, -6, 6, 19); ctx.fillStyle = C.steel; ctx.fill();   // screw
  ln(ctx, -8.5, -2, -6, -2, C.ink, 1); ln(ctx, -8.5, 2, -6, 2, C.ink, 1); ln(ctx, -8.5, 6, -6, 6, C.ink, 1);
  circle(ctx, 13, 3, 3.4, C.silver);                                                // frog eye
  circle(ctx, 13, 3, 1.4, C.ink);
  ctx.beginPath(); ctx.rect(20, -7, 8, 19); ctx.fillStyle = C.silver; ctx.fill();   // silver ferrule
  ctx.strokeStyle = C.ink; ctx.lineWidth = 1.4; ctx.stroke();
  ln(ctx, 24, -6, 24, 11, alpha(C.chrome, 0.9), 1.2);
  ctx.restore();
}

/* ------------------------------------------------------------------ body */
function drawBody(ctx) {
  ctx.save();
  ctx.clip(BODY);
  ctx.fillStyle = C.violet; ctx.fill(BODY);
  ctx.fillStyle = alpha(C.purple, 0.92); ctx.fill(bandR, 'evenodd');   // right core shade
  ctx.fillStyle = alpha(C.lilac, 0.95); ctx.fill(bandL, 'evenodd');    // left light
  ctx.fillStyle = alpha(C.purple, 0.5); ctx.fill(bandB, 'evenodd');    // bottom shade
  ctx.fillStyle = alpha(C.lilac, 0.4); ctx.fill(bandT, 'evenodd');     // top light

  // maple flame: wavy grain, clipped to the plate
  ctx.strokeStyle = alpha(C.purple, 0.22); ctx.lineWidth = 2.2;
  for (let i = 0; i < 8; i++) {
    const y0 = 512 + i * 15;
    ctx.beginPath();
    for (let x = 14; x <= 246; x += 8) {
      const y = y0 + Math.sin(x * 0.045 + i * 0.9) * 5 + Math.sin(x * 0.013 + i) * 3;
      if (x === 14) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = alpha(C.ink, 0.16); ctx.lineWidth = 2;
  for (let i = 0; i < 5; i++) {
    const y0 = 282 + i * 16;
    ctx.beginPath();
    for (let x = 14; x <= 246; x += 8) {
      const y = y0 + Math.sin(x * 0.05 + i * 1.3) * 4;
      if (x === 14) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // centre joint of the two-piece top
  ln(ctx, CX, 252, CX, 646, alpha(C.ink, 0.18), 1.4);

  // halftone in the shade
  halftone(ctx, 152, 500, 96, 140, 9, (u, v) => 3.4 * (1 - 0.55 * v), alpha(C.ink, 0.3), 0.5);
  halftone(ctx, 154, 286, 70, 104, 8, (u, v) => 2.8 * (1 - 0.5 * v), alpha(C.ink, 0.22), 0.5);

  // corner wedges: depth at the four projecting points
  const wedge = alpha(C.ink, 0.24);
  poly(ctx, [[218, 398], [203, 391], [203, 407]], wedge);
  poly(ctx, [[232, 492], [217, 486], [221, 503]], wedge);
  poly(ctx, [[42, 398], [57, 391], [57, 407]], wedge);
  poly(ctx, [[28, 492], [43, 486], [39, 503]], wedge);

  // cast shadows of the furniture onto the plate
  ctx.fillStyle = alpha(C.ink, 0.26);
  ctx.beginPath(); ctx.ellipse(CX, 390, 42, 9, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = alpha(C.ink, 0.2);
  ctx.beginPath(); ctx.ellipse(CX, 508, 34, 6, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(CX, 598, 26, 8, 0, 0, TAU); ctx.fill();
  ctx.restore();

  // crisp edge highlight + two painted crescents
  ctx.save();
  ctx.clip(BODY);
  ctx.fillStyle = alpha(C.cream, 0.8); ctx.fill(bandHi, 'evenodd');
  ctx.beginPath();
  ctx.moveTo(56, 300); ctx.bezierCurveTo(66, 272, 94, 256, 118, 252);
  ctx.bezierCurveTo(94, 266, 74, 284, 66, 306); ctx.closePath();
  ctx.fillStyle = alpha(C.cream, 0.85); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(34, 556); ctx.bezierCurveTo(40, 596, 68, 626, 104, 638);
  ctx.bezierCurveTo(72, 628, 48, 600, 44, 562); ctx.closePath();
  ctx.fillStyle = alpha(C.cream, 0.6); ctx.fill();
  star4(ctx, 74, 296, 11, alpha(C.cream, 0.9), 0.16, 0.3);
  ctx.restore();

  // purfling: ink / ivory / ink sandwich, inset by scaling about the body centre.
  // Scaling keeps the four corner points mitred, exactly on the outline's own angles.
  ctx.save();
  ctx.translate(CX, BCY);
  ctx.lineJoin = 'round';
  ctx.scale(0.950, 0.970); ctx.translate(-CX, -BCY);
  ctx.strokeStyle = alpha(C.ink, 0.75); ctx.lineWidth = 1.4; ctx.stroke(BODY);
  ctx.restore();
  ctx.save();
  ctx.translate(CX, BCY); ctx.scale(0.932, 0.958); ctx.translate(-CX, -BCY);
  ctx.strokeStyle = C.ivory; ctx.lineWidth = 2.8; ctx.stroke(BODY);
  ctx.restore();
  ctx.save();
  ctx.translate(CX, BCY); ctx.scale(0.914, 0.946); ctx.translate(-CX, -BCY);
  ctx.strokeStyle = alpha(C.ink, 0.75); ctx.lineWidth = 1.4; ctx.stroke(BODY);
  ctx.restore();

  // outer contour
  ctx.strokeStyle = C.ink; ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.stroke(BODY);
}

/* ------------------------------------------------------------------ f-holes */
function drawFHoles(ctx) {
  for (const s of [-1, 1]) {
    ctx.save();
    ctx.translate(CX, 0); ctx.scale(s, 1); ctx.translate(-CX, 0);
    ctx.fillStyle = C.ink;
    ctx.fill(FH.path);
    circle(ctx, FH.top[0], FH.top[1], 5.6, C.ink);      // upper eye
    circle(ctx, FH.bot[0], FH.bot[1], 6.6, C.ink);      // lower eye
    ctx.beginPath(); ctx.arc(FH.bot[0], FH.bot[1], 6.6, Math.PI * 0.15, Math.PI * 0.85);
    ctx.strokeStyle = alpha(C.violet, 0.9); ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.arc(FH.top[0], FH.top[1], 5.6, Math.PI * 1.1, Math.PI * 1.9);
    ctx.strokeStyle = alpha(C.lilac, 0.55); ctx.lineWidth = 1.6; ctx.stroke();
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ chin rest */
function drawChinRest(ctx) {
  ctx.save();
  ctx.clip(BODY);
  ctx.fillStyle = alpha(C.ink, 0.28);
  ctx.beginPath(); ctx.ellipse(64, 614, 40, 26, -0.3, 0, TAU); ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(60, 608); ctx.rotate(-0.3); ctx.scale(0.92, 0.92);
  // small chrome clamp gripping the plate edge
  ctx.save();
  ctx.translate(-26, 10); ctx.rotate(0.12);
  ctx.beginPath(); ctx.rect(-9, -5, 18, 10); ctx.fillStyle = C.silver; ctx.fill();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.rect(-9, -5, 18, 3.4); ctx.fillStyle = alpha(C.chrome, 0.9); ctx.fill();
  circle(ctx, 0, 1, 2.4, C.ink);
  circle(ctx, -0.7, 0.3, 0.9, C.chrome);
  ctx.restore();
  // smooth ink kidney cup
  ctx.fillStyle = C.ink; ctx.fill(CHIN);
  ctx.save();
  ctx.clip(CHIN);
  ctx.beginPath(); ctx.ellipse(-8, -8, 26, 15, -0.2, 0, TAU);
  ctx.fillStyle = mix(C.ink, C.purple, 0.55); ctx.fill();
  ctx.beginPath(); ctx.ellipse(-14, -12, 15, 8, -0.2, 0, TAU);
  ctx.fillStyle = alpha(C.violet, 0.55); ctx.fill();
  ctx.beginPath(); ctx.ellipse(6, 8, 24, 10, -0.2, 0, TAU);
  ctx.fillStyle = alpha(C.purple, 0.7); ctx.fill();
  ctx.restore();
  ctx.beginPath(); ctx.ellipse(-6, -6, 30, 18, -0.2, Math.PI * 1.05, Math.PI * 1.85);
  ctx.strokeStyle = alpha(C.steel, 0.8); ctx.lineWidth = 2.4; ctx.stroke();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.stroke(CHIN);
  ctx.restore();
}

/* ------------------------------------------------------------------ tailpiece + saddle */
function drawTailpiece(ctx) {
  // tailgut loop down to the saddle
  ctx.beginPath();
  ctx.moveTo(122, 590); ctx.lineTo(126, 638);
  ctx.moveTo(138, 590); ctx.lineTo(134, 638);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = C.ivory; ctx.fill(SADDLE);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.2; ctx.stroke(SADDLE);
  circle(ctx, CX, 652, 4.5, C.steel); ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.stroke();

  ctx.fillStyle = C.ink; ctx.fill(TAIL);
  ctx.save();
  ctx.clip(TAIL);
  ctx.beginPath(); ctx.moveTo(112, 506); ctx.bezierCurveTo(110, 540, 116, 570, 122, 592);
  ctx.strokeStyle = alpha(C.violet, 0.9); ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(146, 508); ctx.lineTo(142, 590);
  ctx.strokeStyle = alpha(C.purple, 0.9); ctx.lineWidth = 5; ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.stroke(TAIL);
  // inlay
  poly(ctx, [[CX, 542], [138, 554], [CX, 566], [122, 554]], alpha(C.ivory, 0.92));
  circle(ctx, CX, 554, 3, C.ink);
  // four fine tuners
  const tun = [[114, 519], [125, 516], [135, 516], [146, 519]];
  for (const [x, y] of tun) {
    circle(ctx, x, y, 3.4, C.silver);
    ctx.beginPath(); ctx.arc(x, y, 3.4, 0, TAU); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.4; ctx.stroke();
    circle(ctx, x, y, 1.2, C.ink);
  }
}

/* ------------------------------------------------------------------ bridge */
function drawBridge(ctx) {
  ctx.fillStyle = C.cream; ctx.fill(BRIDGE_CUT, 'evenodd');   // heart + kidneys show the plate
  ctx.save();
  ctx.clip(BRIDGE);
  ctx.fillStyle = alpha(C.sand, 0.7); ctx.fillRect(130, 450, 30, 60);
  ctx.fillStyle = alpha(C.ivory, 0.9); ctx.fillRect(106, 462, 8, 46);
  ctx.restore();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.stroke(BRIDGE);
  ctx.lineWidth = 1.5;
  ctx.stroke(HEART); ctx.stroke(KID_L); ctx.stroke(KID_R);
  ln(ctx, 108, 501, 114, 501, alpha(C.ink, 0.5), 1.2);
  ln(ctx, 146, 501, 152, 501, alpha(C.ink, 0.5), 1.2);
}

/* ------------------------------------------------------------------ neck + fingerboard */
function drawNeck(ctx) {
  ctx.fillStyle = C.purple; ctx.fill(NECK);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.stroke(NECK);
  ctx.fillStyle = C.ink; ctx.fill(FB);
  ctx.save();
  ctx.clip(FB);
  ctx.beginPath(); ctx.moveTo(117, 128); ctx.bezierCurveTo(113, 220, 107, 302, 107, 370);
  ctx.strokeStyle = alpha(C.steel, 0.55); ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(122, 128); ctx.bezierCurveTo(118, 220, 112, 302, 112, 370);
  ctx.strokeStyle = alpha(C.violet, 0.55); ctx.lineWidth = 1.6; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(152, 130); ctx.bezierCurveTo(155, 220, 158, 302, 157, 368);
  ctx.strokeStyle = alpha(C.purple, 0.9); ctx.lineWidth = 4; ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3.4; ctx.stroke(FB);
  ctx.fillStyle = C.ivory; ctx.fill(NUT);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.2; ctx.stroke(NUT);
}

/* ------------------------------------------------------------------ scroll + pegbox + pegs */
function drawPeg(ctx, y) {
  ctx.save();
  ctx.translate(CX, y);
  // shaft through the cheek into the slot
  ctx.beginPath(); ctx.rect(-7, -3.6, 51, 7.2); ctx.fillStyle = C.ink; ctx.fill();
  ctx.beginPath(); ctx.rect(27, -5.6, 7, 11.2); ctx.fillStyle = C.purple; ctx.fill();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 1.6; ctx.stroke();
  // head
  ctx.beginPath(); ctx.ellipse(50, 0, 14, 9.5, 0, 0, TAU); ctx.fillStyle = C.ink; ctx.fill();
  ctx.beginPath(); ctx.ellipse(47, -2, 9, 5, 0, 0, TAU); ctx.fillStyle = alpha(C.violet, 0.9); ctx.fill();
  ctx.beginPath(); ctx.ellipse(50, 0, 14, 9.5, 0, Math.PI * 1.08, Math.PI * 1.92);
  ctx.strokeStyle = alpha(C.steel, 0.8); ctx.lineWidth = 1.8; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(50, 0, 14, 9.5, 0, 0, TAU);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.restore();
}
function drawHead(ctx) {
  // pegbox
  ctx.fillStyle = C.violet; ctx.fill(PEGBOX);
  ctx.fillStyle = C.ink; ctx.fill(SLOT);
  ctx.save();
  ctx.clip(SLOT);
  ln(ctx, 121, 70, 139, 112, alpha(C.purple, 0.9), 3);
  ctx.restore();
  // pegs: two per side, staggered
  for (const [s, y] of [[-1, 72], [1, 84], [-1, 96], [1, 108]]) {
    ctx.save(); ctx.translate(CX, 0); ctx.scale(s, 1); ctx.translate(-CX, 0);
    drawPeg(ctx, y);
    ctx.restore();
  }
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3.6; ctx.lineJoin = 'round'; ctx.stroke(PEGBOX);
  // scroll volute
  ctx.fillStyle = C.violet; ctx.fill(SCROLL);
  ctx.save();
  ctx.clip(SCROLL);
  ctx.fillStyle = alpha(C.lilac, 0.55);
  ctx.beginPath(); ctx.ellipse(118, 26, 26, 18, -0.4, 0, TAU); ctx.fill();
  ctx.fillStyle = alpha(C.purple, 0.55);
  ctx.beginPath(); ctx.ellipse(146, 54, 26, 16, -0.4, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke(SPIRAL);
  circle(ctx, 130, 39, 3.2, C.ink);
  ctx.beginPath(); ctx.ellipse(130, 39, 30, 24, 0, Math.PI * 1.05, Math.PI * 1.72);
  ctx.strokeStyle = alpha(C.cream, 0.85); ctx.lineWidth = 3.4; ctx.stroke();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 4.2; ctx.stroke(SCROLL);
  star4(ctx, 106, 20, 7, alpha(C.cream, 0.85), 0.16, 0.2);
}

/* ------------------------------------------------------------------ strings */
function drawStrings(ctx) {
  ctx.lineCap = 'round';
  for (const s of STR) {
    const by = bridgeY(s.bx);
    ln(ctx, s.peg[0], s.peg[1], s.nx, 126, C.steel, 1.1);          // peg -> nut
    ln(ctx, s.nx, 126, s.bx, by, C.steel, s.g + 0.9);              // nut -> bridge
    ln(ctx, s.nx, 126, s.bx, by, s.c, s.g * 0.5);
    ln(ctx, s.bx, by, s.tx, 514, C.steel, s.g + 0.9);              // bridge -> tailpiece
    ln(ctx, s.bx, by, s.tx, 514, s.c, s.g * 0.5);
    circle(ctx, s.tx, 514, s.g * 0.7, C.chrome);
  }
  // winding marks on the lowest string
  ctx.strokeStyle = alpha(C.ink, 0.35); ctx.lineWidth = 0.9;
  for (let i = 0; i < 7; i++) {
    const k = 0.12 + i * 0.035;
    const x = 119 + (114 - 119) * k, y = 126 + (bridgeY(114) - 126) * k;
    ctx.beginPath(); ctx.moveTo(x - 2, y - 1.5); ctx.lineTo(x + 2, y + 1.5); ctx.stroke();
  }
}

/* ------------------------------------------------------------------ export */
export function draw(ctx) {
  ctx.save();
  ctx.lineJoin = 'round';
  drawBow(ctx);
  drawBody(ctx);
  drawFHoles(ctx);
  drawChinRest(ctx);
  drawTailpiece(ctx);
  drawBridge(ctx);
  drawNeck(ctx);
  drawHead(ctx);
  drawStrings(ctx);
  ctx.restore();
}
