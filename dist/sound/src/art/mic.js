import { C, mix, alpha, smooth, halftone, star4, TAU } from '../kit.js';

/* ------------------------------------------------------------------ export */
export const id = 'mic';
export const w = 220;
export const h = 460;

/* ------------------------------------------------------------------ helpers */
const P = (d) => new Path2D(d);

function rr(x, y, ww, hh, r) {
  const p = new Path2D();
  r = Math.max(0, Math.min(r, ww / 2, hh / 2));
  p.moveTo(x + r, y);
  p.lineTo(x + ww - r, y); p.arcTo(x + ww, y, x + ww, y + r, r);
  p.lineTo(x + ww, y + hh - r); p.arcTo(x + ww, y + hh, x + ww - r, y + hh, r);
  p.lineTo(x + r, y + hh); p.arcTo(x, y + hh, x, y + hh - r, r);
  p.lineTo(x, y + r); p.arcTo(x, y, x + r, y, r);
  p.closePath();
  return p;
}
/** linear gradient with hard stops -> crisp cel bands */
function cel(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (let i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], stops[i][1]);
  return g;
}

/* ------------------------------------------------------------------ geometry plan
   head   : dome c(110,70) r56 -> top y14, sides x54..166 to y156, corners r20, bottom y176
   ribs   : 7 chrome ribs x=65..155 step 15, w9, tops follow the dome (+9 inset)
   band   : chamfered bar x46..174 y100..134, badge centred at (110,117)
   yoke   : U outer x36..184 / inner x52..168, pivots (48,164)+(172,164) r14, bottom y272
   stand  : block 88..132 / 266..292, stem 101..119 / 286..342, base bottom y387
   cable  : leaves base, 17px clockwise loop c(125,429), tail left into a jack at x13
----------------------------------------------------------------------------------- */
const HEAD    = P('M54 70A56 56 0 0 1 166 70L166 156Q166 176 146 176L74 176Q54 176 54 156Z');
const HEAD_IN = P('M61 70A49 49 0 0 1 159 70L159 155Q159 169 145 169L75 169Q61 169 61 155Z');
const BAND    = P('M46 108L54 100L166 100L174 108L174 126L166 134L54 134L46 126Z');
const YOKE    = P('M36 164L36 224C36 254 68 272 110 272C152 272 184 254 184 224L184 164L168 164L168 222C168 246 144 256 110 256C76 256 52 246 52 222L52 164Z');
const YOKE_IN = P('M52 164L52 222C52 246 76 256 110 256C144 256 168 246 168 222L168 164');
const BLOCK   = rr(88, 266, 44, 26, 6);
const STEM    = rr(101, 286, 18, 56, 4);
const COLLAR1 = rr(95, 300, 30, 13, 4);
const COLLAR2 = rr(96, 328, 28, 12, 4);
const BASE    = P('M101 336L119 336C121 352 142 362 158 368L158 376A48 11 0 0 1 62 376L62 368C78 362 99 352 101 336Z');
const BASE_COL= rr(96, 332, 28, 10, 4);
const CABLE   = P('M110 378C110 398 118 407 131.6 413.4A17 17 0 1 1 113.4 441.4C99 428 84 446 66 444C54 443 46 443 40 443');
const BADGE   = rr(86, 106, 48, 22, 4);
const PLUG_B  = rr(24, 437, 17, 12, 3);
const PLUG_R  = rr(20, 439, 4, 8, 1);
const PLUG_T  = rr(13, 440.5, 7, 5, 1.5);

const RIB_X = [65, 80, 95, 110, 125, 140, 155];
function ribPath(x) {
  const dx = Math.abs(x - 110) + 4.5;                 // outer edge keeps the rib inside the dome
  const top = 70 - Math.sqrt(Math.max(0, 3136 - dx * dx)) + 9;
  const p = new Path2D();
  p.moveTo(-4.5, top + 4.5);
  p.arc(0, top + 4.5, 4.5, Math.PI, TAU);
  p.lineTo(4.5, 161.5);
  p.arc(0, 161.5, 4.5, 0, Math.PI);
  p.closePath();
  return p;
}
const RIBS = RIB_X.map(ribPath);

/* ------------------------------------------------------------------ palette tones */
const DARK  = mix(C.steel, C.violet, 0.82);
const DARK2 = mix(C.steel, C.violet, 0.62);
const BLUE  = mix(C.silver, C.blue, 0.52);
const SKY   = mix(C.silver, C.sky, 0.62);

const CHROME_H = [                                    // a horizontal chrome cylinder, lit upper-left
  [0.00, DARK], [0.16, DARK], [0.16, C.chrome], [0.32, C.chrome],
  [0.32, C.cream], [0.44, C.cream], [0.44, C.silver], [0.62, C.silver],
  [0.62, SKY], [0.82, BLUE], [0.82, DARK], [1.00, DARK]
];

function makeGrads(ctx) {
  const g = {};
  g.rib = cel(ctx, -4.5, 0, 4.5, 0, CHROME_H);
  g.armL = cel(ctx, 36, 0, 52, 0, CHROME_H);
  g.armR = cel(ctx, 168, 0, 184, 0, CHROME_H);
  g.block = cel(ctx, 88, 0, 132, 0, CHROME_H);
  g.stem  = cel(ctx, 101, 0, 119, 0, CHROME_H);
  g.col1  = cel(ctx, 95, 0, 125, 0, CHROME_H);
  g.col2  = cel(ctx, 96, 0, 124, 0, CHROME_H);
  g.bcol  = cel(ctx, 96, 0, 124, 0, CHROME_H);
  g.knob  = cel(ctx, -14, 0, 14, 0, CHROME_H);
  g.face  = cel(ctx, -10.5, 0, 10.5, 0, [
    [0, mix(C.steel, C.violet, 0.6)], [0.28, C.chrome], [0.5, C.cream],
    [0.66, C.silver], [1, mix(C.steel, C.violet, 0.8)]
  ]);
  g.plug  = cel(ctx, 24, 0, 41, 0, CHROME_H);

  g.grille = cel(ctx, 0, 14, 0, 176, [
    [0, mix(C.purple, C.violet, 0.45)], [0.42, C.purple], [1, C.ink]
  ]);
  g.glow = ctx.createRadialGradient(110, 88, 6, 110, 88, 96);
  g.glow.addColorStop(0, alpha(C.violet, 0.55));
  g.glow.addColorStop(1, alpha(C.violet, 0));

  g.band = cel(ctx, 0, 100, 0, 134, [
    [0.00, DARK2], [0.14, DARK2], [0.14, C.silver], [0.26, C.chrome],
    [0.40, C.cream], [0.52, C.chrome], [0.72, C.silver], [0.72, BLUE],
    [0.90, DARK], [1.00, DARK]
  ]);
  g.yokeBot = cel(ctx, 0, 234, 0, 276, [
    [0, alpha(C.purple, 0)], [0.45, alpha(C.purple, 0.35)], [1, mix(C.steel, C.violet, 0.92)]
  ]);
  g.base = cel(ctx, 0, 336, 0, 388, [
    [0.00, C.chrome], [0.16, C.chrome], [0.16, C.silver], [0.44, C.silver],
    [0.44, mix(C.silver, C.lilac, 0.45)], [0.70, mix(C.steel, C.violet, 0.55)],
    [0.70, DARK2], [1.00, mix(C.purple, C.ink, 0.45)]
  ]);
  g.baseHi = cel(ctx, 62, 0, 104, 0, [[0, alpha(C.cream, 0.55)], [1, alpha(C.cream, 0)]]);
  g.baseBlue = cel(ctx, 118, 0, 160, 0, [[0, alpha(C.blue, 0)], [1, alpha(C.blue, 0.45)]]);
  g.baseShade = cel(ctx, 0, 370, 0, 390, [[0, alpha(C.purple, 0)], [1, alpha(C.purple, 0.72)]]);
  g.sheen = ctx.createRadialGradient(78, 40, 2, 78, 40, 82);
  g.sheen.addColorStop(0, alpha(C.cream, 0.42));
  g.sheen.addColorStop(1, alpha(C.cream, 0));
  g.headBlue = cel(ctx, 144, 0, 168, 0, [[0, alpha(C.sky, 0)], [1, alpha(C.blue, 0.42)]]);
  g.headViolet = cel(ctx, 52, 0, 84, 0, [[0, alpha(C.violet, 0.42)], [1, alpha(C.violet, 0)]]);
  return g;
}

/* ------------------------------------------------------------------ cable + jack */
function drawCable(ctx, g) {
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = C.ink; ctx.lineWidth = 12; ctx.stroke(CABLE);
  ctx.strokeStyle = mix(C.ink, C.purple, 0.55); ctx.lineWidth = 8; ctx.stroke(CABLE);
  ctx.strokeStyle = mix(C.violet, C.purple, 0.45); ctx.lineWidth = 4.6; ctx.stroke(CABLE);
  ctx.save(); ctx.translate(-1.3, -1.3);
  ctx.strokeStyle = alpha(C.lilac, 0.8); ctx.lineWidth = 1.7; ctx.stroke(CABLE); ctx.restore();
  ctx.save(); ctx.translate(1.3, 1.3);
  ctx.strokeStyle = alpha(C.blue, 0.55); ctx.lineWidth = 1.5; ctx.stroke(CABLE); ctx.restore();
  ctx.restore();

  // 1/4" jack: tip -> ring -> grip body
  ctx.fillStyle = C.silver; ctx.fill(PLUG_T);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 1.6; ctx.stroke(PLUG_T);
  ctx.fillStyle = C.ink; ctx.fill(PLUG_R);
  ctx.fillStyle = g.plug; ctx.fill(PLUG_B);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.6; ctx.stroke(PLUG_B);
  ctx.strokeStyle = alpha(C.ink, 0.5); ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.moveTo(29.5, 439); ctx.lineTo(29.5, 447); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(33.5, 439); ctx.lineTo(33.5, 447); ctx.stroke();
  ctx.strokeStyle = alpha(C.cream, 0.8); ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(26, 439.4); ctx.lineTo(39, 439.4); ctx.stroke();
}

/* ------------------------------------------------------------------ swivel yoke */
function drawYoke(ctx, g) {
  ctx.save();
  ctx.fillStyle = C.silver; ctx.fill(YOKE);
  ctx.clip(YOKE);
  ctx.fillStyle = g.armL; ctx.fillRect(34, 158, 20, 122);
  ctx.fillStyle = g.armR; ctx.fillRect(166, 158, 20, 122);
  ctx.fillStyle = g.yokeBot; ctx.fillRect(34, 234, 152, 42);
  ctx.fillStyle = alpha(C.blue, 0.22); ctx.fillRect(52, 247, 116, 8);
  ctx.fillStyle = alpha(C.lilac, 0.18); ctx.fillRect(52, 256, 116, 4);
  // crisp outer speculars
  ctx.strokeStyle = alpha(C.cream, 0.85); ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(39.5, 170); ctx.lineTo(39.5, 222);
  ctx.quadraticCurveTo(39.5, 251, 72, 265); ctx.stroke();
  ctx.strokeStyle = alpha(C.ice, 0.5); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(180.5, 170); ctx.lineTo(180.5, 222);
  ctx.quadraticCurveTo(180.5, 251, 148, 265); ctx.stroke();
  halftone(ctx, 40, 238, 72, 34, 6,
    (u, v) => 2.2 * smooth(0, 1, v) * (1 - 0.4 * u), alpha(C.lilac, 0.22), 0.6);
  ctx.restore();

  ctx.strokeStyle = alpha(C.ink, 0.55); ctx.lineWidth = 2; ctx.stroke(YOKE_IN);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.stroke(YOKE);
}

/* ------------------------------------------------------------------ stand */
function screw(ctx, x, y, r) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = mix(C.silver, C.steel, 0.5); ctx.fill();
  ctx.strokeStyle = alpha(C.ink, 0.7); ctx.lineWidth = 1.1; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - r * 0.6, y); ctx.lineTo(x + r * 0.6, y);
  ctx.strokeStyle = alpha(C.ink, 0.75); ctx.lineWidth = 1.1; ctx.stroke();
}

function drawStand(ctx, g) {
  // swivel block
  ctx.fillStyle = g.block; ctx.fill(BLOCK);
  ctx.strokeStyle = alpha(C.ink, 0.4); ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(91, 279); ctx.lineTo(129, 279); ctx.stroke();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.stroke(BLOCK);
  screw(ctx, 95, 279, 2.7); screw(ctx, 125, 279, 2.7);

  // stem
  ctx.fillStyle = g.stem; ctx.fill(STEM);
  ctx.strokeStyle = alpha(C.cream, 0.85); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(105.5, 291); ctx.lineTo(105.5, 337); ctx.stroke();
  ctx.strokeStyle = alpha(C.sky, 0.6); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(114.5, 291); ctx.lineTo(114.5, 337); ctx.stroke();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.stroke(STEM);

  // clutch collars
  ctx.fillStyle = g.col1; ctx.fill(COLLAR1);
  ctx.strokeStyle = alpha(C.ink, 0.45); ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(97.5, 306.5); ctx.lineTo(122.5, 306.5); ctx.stroke();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke(COLLAR1);
  ctx.fillStyle = g.col2; ctx.fill(COLLAR2);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke(COLLAR2);

  // flared desk base
  ctx.save();
  ctx.fillStyle = g.base; ctx.fill(BASE);
  ctx.clip(BASE);
  ctx.fillStyle = g.baseHi; ctx.fillRect(60, 334, 46, 56);
  ctx.fillStyle = g.baseBlue; ctx.fillRect(116, 338, 46, 52);
  ctx.fillStyle = g.baseShade; ctx.fillRect(58, 368, 104, 22);
  ctx.strokeStyle = alpha(C.ink, 0.5); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.ellipse(110, 376, 44, 9, 0, 0, Math.PI); ctx.stroke();
  ctx.strokeStyle = alpha(C.cream, 0.55); ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.moveTo(70, 372); ctx.quadraticCurveTo(86, 356, 100, 342); ctx.stroke();
  halftone(ctx, 118, 350, 42, 36, 6,
    (u, v) => 2.2 * smooth(0, 1, v) * (0.45 + 0.55 * u), alpha(C.lilac, 0.2), 0.5);
  ctx.restore();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.stroke(BASE);

  ctx.fillStyle = g.bcol; ctx.fill(BASE_COL);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke(BASE_COL);

  // cable grommet where the lead leaves the base
  ctx.beginPath(); ctx.ellipse(110, 383, 5.5, 3, 0, 0, TAU);
  ctx.fillStyle = C.ink; ctx.fill();
  ctx.strokeStyle = alpha(C.lilac, 0.5); ctx.lineWidth = 1; ctx.stroke();
}

/* ------------------------------------------------------------------ pivot knobs */
function pivot(ctx, g, x) {
  ctx.save(); ctx.translate(x, 164);
  ctx.beginPath(); ctx.arc(0, 0, 14, 0, TAU); ctx.fillStyle = g.knob; ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, 10.5, 0, TAU); ctx.fillStyle = g.face; ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, 4.2, 0, TAU); ctx.fillStyle = C.ink; ctx.fill();
  ctx.strokeStyle = alpha(C.lilac, 0.85); ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(-2.6, 0); ctx.lineTo(2.6, 0); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 12.2, Math.PI * 1.05, Math.PI * 1.55);
  ctx.strokeStyle = alpha(C.cream, 0.9); ctx.lineWidth = 2.2; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 10.5, 0, TAU);
  ctx.strokeStyle = alpha(C.ink, 0.5); ctx.lineWidth = 1.6; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 14, 0, TAU);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3.4; ctx.stroke();
  ctx.restore();
}

/* ------------------------------------------------------------------ head */
function drawHead(ctx, g) {
  /* --- grille bed: dark mesh behind the ribs --- */
  ctx.save();
  ctx.clip(HEAD);
  ctx.fillStyle = g.grille; ctx.fill(HEAD);
  ctx.fillStyle = g.glow; ctx.fillRect(40, 0, 140, 200);
  ctx.strokeStyle = alpha(C.ink, 0.45); ctx.lineWidth = 1.6; ctx.stroke(HEAD_IN);
  halftone(ctx, 54, 96, 112, 82, 7,
    (u, v) => 2.7 * smooth(0.05, 1, v) * (1 - 0.3 * u), alpha(C.lilac, 0.2), 0.5);
  ctx.strokeStyle = alpha(C.night, 0.55); ctx.lineWidth = 12; ctx.stroke(HEAD);
  ctx.restore();

  /* --- seven chrome ribs --- */
  for (let i = 0; i < RIBS.length; i++) {
    ctx.save();
    ctx.translate(RIB_X[i], 0);
    ctx.fillStyle = g.rib; ctx.fill(RIBS[i]);
    ctx.strokeStyle = alpha(C.cream, 0.75); ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(-2.4, 0); ctx.lineTo(-2.4, 0); ctx.stroke();
    ctx.strokeStyle = alpha(C.cream, 0.7); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(-2.3, 30); ctx.lineTo(-2.3, 158); ctx.stroke();
    ctx.strokeStyle = alpha(C.blue, 0.45); ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(2.7, 34); ctx.lineTo(2.7, 158); ctx.stroke();
    ctx.strokeStyle = alpha(C.ink, 0.5); ctx.lineWidth = 1.2; ctx.stroke(RIBS[i]);
    ctx.restore();
  }

  /* --- reflections over the ribs --- */
  ctx.save();
  ctx.clip(HEAD);
  ctx.fillStyle = g.sheen; ctx.fillRect(40, 0, 140, 200);
  ctx.fillStyle = g.headBlue; ctx.fillRect(144, 40, 26, 140);
  ctx.fillStyle = g.headViolet; ctx.fillRect(52, 112, 34, 66);
  ctx.beginPath(); ctx.arc(110, 70, 49, Math.PI * 1.08, Math.PI * 1.48);
  ctx.strokeStyle = alpha(C.cream, 0.85); ctx.lineWidth = 5; ctx.stroke();
  ctx.beginPath(); ctx.arc(110, 70, 44, Math.PI * 1.12, Math.PI * 1.34);
  ctx.strokeStyle = alpha(C.chrome, 0.6); ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.stroke(HEAD);

  /* --- central band --- */
  ctx.fillStyle = g.band; ctx.fill(BAND);
  ctx.strokeStyle = alpha(C.cream, 0.8); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(58, 102.6); ctx.lineTo(162, 102.6); ctx.stroke();
  ctx.strokeStyle = alpha(C.ink, 0.35); ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(58, 131.4); ctx.lineTo(162, 131.4); ctx.stroke();
  // vent ticks, mirrored
  ctx.fillStyle = alpha(C.ink, 0.38);
  for (let i = 0; i < 3; i++) {
    const x = 64 + i * 6;
    ctx.fillRect(x, 110, 2, 14);
    ctx.fillRect(156 - i * 6, 110, 2, 14);
  }
  screw(ctx, 58, 117, 2.6); screw(ctx, 162, 117, 2.6);
  // badge
  ctx.fillStyle = C.ink; ctx.fill(BADGE);
  ctx.strokeStyle = alpha(C.ice, 0.9); ctx.lineWidth = 1.4; ctx.stroke(BADGE);
  ctx.beginPath(); ctx.arc(110, 117, 8, 0, TAU);
  ctx.strokeStyle = alpha(C.ice, 0.85); ctx.lineWidth = 1.3; ctx.stroke();
  star4(ctx, 110, 117, 5.4, C.cream, 0.2, 0.2);
  ctx.beginPath(); ctx.arc(94, 117, 1.7, 0, TAU); ctx.fillStyle = C.lilac; ctx.fill();
  ctx.beginPath(); ctx.arc(126, 117, 1.7, 0, TAU); ctx.fillStyle = C.lilac; ctx.fill();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.stroke(BAND);

  /* --- glints --- */
  star4(ctx, 79, 31, 6.5, C.cream, 0.18, 0.2);
  star4(ctx, 140, 366, 5, C.cream, 0.18, 0.4);
}

/* ------------------------------------------------------------------ draw */
export function draw(ctx) {
  const g = makeGrads(ctx);
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  drawCable(ctx, g);      // lead runs behind the base
  drawYoke(ctx, g);       // U-yoke sits behind the capsule
  drawHead(ctx, g);       // grille, ribs, band, badge
  pivot(ctx, g, 48);      // swivel knobs in front of the capsule edge
  pivot(ctx, g, 172);
  drawStand(ctx, g);      // block, stem, collars, flared base
  ctx.restore();
}
