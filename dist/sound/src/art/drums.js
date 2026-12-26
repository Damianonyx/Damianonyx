// src/art/drums.js — THE ART OF SOUND · art plate: the drum kit, front view
// 600 x 480 art units, 8 px margin, transparent background. Drawn once at load.
// Method per part: base -> shade (clipped) -> light -> highlights -> details -> contour.
import { C, TAU, alpha, mix, clamp, circle, ring, halftone, roundRect, star4 } from '../kit.js';

export const id = 'drums';
export const w = 600;
export const h = 480;

/* ------------------------------------------------------------------ palette */
const INK = C.ink;
const CHROME = C.chrome, SILVER = C.silver, STEEL = C.steel;
const CHROME_D = mix(C.steel, C.ink, 0.30);
const BLUE = C.blue, BLUE_D = mix(C.blue, C.ink, 0.58), BLUE_L = mix(C.blue, C.sky, 0.62);
const VIO = C.violet, VIO_D = mix(C.violet, C.ink, 0.58), VIO_L = mix(C.violet, C.lilac, 0.55);
const SAND = C.sand, SAND_D = mix(C.sand, C.steel, 0.45), SAND_X = mix(C.sand, C.ink, 0.45);
const HEAD = C.cream, LILAC = C.lilac, SKY = C.sky;

const f = (n) => Math.round(n * 10) / 10;
const P = (d) => new Path2D(d);

/* ------------------------------------------------------------------ primitives */
function line(ctx, x0, y0, x1, y1, col, lw) {
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
  ctx.lineCap = 'round'; ctx.lineWidth = lw; ctx.strokeStyle = col; ctx.stroke();
}
function ell(ctx, x, y, rx, ry, fill) {
  if (rx <= 0 || ry <= 0) return;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
}
function ellLine(ctx, x, y, rx, ry, col, lw, a0, a1, ccw) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, a0 === undefined ? 0 : a0, a1 === undefined ? TAU : a1, !!ccw);
  ctx.lineWidth = lw; ctx.strokeStyle = col; ctx.stroke();
}
function rrect(ctx, x, y, ww, hh, r, fill, stroke, lw) {
  roundRect(ctx, x, y, ww, hh, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; ctx.stroke(); }
}
function shape(ctx, p, fill, stroke, lw) {
  if (fill) { ctx.fillStyle = fill; ctx.fill(p); }
  if (stroke) { ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke(p); }
}
/** chrome tube: ink contour + dark body + silver core + specular */
function tube(ctx, x0, y0, x1, y1, wd) {
  line(ctx, x0, y0, x1, y1, INK, wd + 3.4);
  line(ctx, x0, y0, x1, y1, CHROME_D, wd);
  line(ctx, x0, y0, x1, y1, SILVER, wd * 0.56);
  line(ctx, x0 - wd * 0.2, y0, x1 - wd * 0.2, y1, CHROME, wd * 0.18);
}
function foot(ctx, x, y) { ell(ctx, x, y, 7.5, 3.6, STEEL); ellLine(ctx, x, y, 7.5, 3.6, INK, 2.2); }
/** four-point star with concave sides, as a Path2D (so it can be stroked) */
function starPath(cx, cy, r, pinch) {
  const pts = [];
  for (let k = 0; k < 4; k++) {
    const a = -Math.PI / 2 + k * Math.PI / 2, b = a + Math.PI / 4;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    pts.push([cx + Math.cos(b) * r * pinch, cy + Math.sin(b) * r * pinch]);
  }
  let d = `M ${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let k = 1; k <= 4; k++) {
    const c = pts[(2 * k - 1) % 8], n = pts[(2 * k) % 8];
    d += ` Q ${f(c[0])} ${f(c[1])} ${f(n[0])} ${f(n[1])}`;
  }
  return P(d + ' Z');
}

/* ================================================================== cymbals */
/** cymbal = thin disc seen from above-front: edge sliver, grooved top, raised bell */
function cymbal(ctx, cx, cy, rx, ry, o = {}) {
  const rot = o.rot || 0, dark = !!o.dark;
  const base = dark ? SAND_D : SAND;
  const lite = dark ? mix(C.sand, C.steel, 0.18) : C.cream;
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(rot);
  // edge / thickness sliver
  ell(ctx, 0, 3.4, rx, ry, dark ? SAND_X : SAND_D);
  ellLine(ctx, 0, 3.4, rx, ry, INK, 4);
  // top surface
  ell(ctx, 0, 0, rx, ry, base);
  // fine lathe grooves
  for (let k = 1; k <= 6; k++) {
    const q = 1 - k * 0.115;
    ellLine(ctx, 0, 0, rx * q, ry * q, alpha(dark ? CHROME_D : SAND_D, dark ? 0.32 : 0.5), 1.3);
  }
  ellLine(ctx, 0, 0, rx * 0.965, ry * 0.965, alpha(lite, 0.85), 2);
  // bell (dome)
  const br = rx * 0.23, bh = ry * 0.8;
  ell(ctx, 0, -ry * 0.34, br, bh, lite);
  ellLine(ctx, 0, -ry * 0.34, br, bh, INK, 3);
  ell(ctx, -br * 0.28, -ry * 0.62, br * 0.34, bh * 0.36, alpha(C.chrome, 0.9));
  ell(ctx, 0, -ry * 0.34, 3.4, 2.4, INK);
  // crisp highlight, upper left
  ctx.beginPath(); ctx.ellipse(0, 0, rx * 0.8, ry * 0.8, 0, Math.PI * 1.06, Math.PI * 1.62);
  ctx.lineWidth = 3; ctx.strokeStyle = alpha(lite, 0.9); ctx.stroke();
  // contour
  ellLine(ctx, 0, 0, rx, ry, INK, 4);
  ctx.restore();
}
/** wing nut + felt on top of a cymbal bell */
function nut(ctx, x, y) {
  rrect(ctx, x - 5, y - 9, 10, 9, 2.5, SILVER, INK, 2);
  line(ctx, x - 8, y - 5, x + 8, y - 5, CHROME, 3);
  line(ctx, x - 8, y - 5, x + 8, y - 5, INK, 1);
  ell(ctx, x, y + 1.5, 6, 2.6, CHROME_D);
}

/* ================================================================== stands */
function tripod(ctx, x, y, spread, drop) {
  tube(ctx, x, y, x, y + drop + 5, 5.5);
  tube(ctx, x, y, x - spread, y + drop, 5.5);
  tube(ctx, x, y, x + spread, y + drop, 5.5);
  foot(ctx, x, y + drop + 6);
  foot(ctx, x - spread, y + drop + 1);
  foot(ctx, x + spread, y + drop + 1);
}
/** hi-hat: tube, pedal, clutch, two cymbals */
function hihat(ctx) {
  const x = 58;
  tube(ctx, x, 244, x, 436, 7);
  rrect(ctx, x - 6, 298, 12, 12, 3, SILVER, INK, 2);
  rrect(ctx, x - 5, 352, 10, 9, 2.5, CHROME_D, INK, 2);
  tripod(ctx, x, 436, 24, 17);
  // pedal footboard
  ctx.save(); ctx.translate(x + 2, 447); ctx.rotate(-0.16);
  rrect(ctx, -18, -5, 36, 10, 4, SILVER, INK, 2.4);
  line(ctx, -12, -1.6, 12, -1.6, alpha(C.chrome, 0.95), 2);
  line(ctx, -12, 2, 12, 2, CHROME_D, 1.4);
  ctx.restore();
  ell(ctx, x - 17, 452, 5, 3, CHROME_D); ellLine(ctx, x - 17, 452, 5, 3, INK, 1.8);
  // cymbals (bottom one in shade)
  cymbal(ctx, x, 252, 46, 10, { dark: true, rot: 0.02 });
  cymbal(ctx, x, 232, 46, 10, { rot: -0.02 });
  // clutch + rod + wing nut
  tube(ctx, x, 232, x, 208, 4);
  rrect(ctx, x - 6, 214, 12, 13, 3, SILVER, INK, 2);
  line(ctx, x - 3, 217, x - 3, 224, alpha(C.chrome, 0.9), 1.6);
  nut(ctx, x, 206);
}
/** crash: straight tube + boom arm reaching up-left over the kit */
function crash(ctx) {
  const bx = 222, by = 436;
  tube(ctx, bx, 250, bx, by, 7);
  rrect(ctx, bx - 6, 408, 12, 12, 3, SILVER, INK, 2);
  tripod(ctx, bx, by, 26, 18);
  tube(ctx, bx, 252, 150, 98, 6);
  ell(ctx, bx, 252, 8, 8, SILVER); ellLine(ctx, bx, 252, 8, 8, INK, 2.5);
  ell(ctx, bx, 252, 3, 3, CHROME_D);
  cymbal(ctx, 150, 86, 76, 18, { rot: -0.05 });
  nut(ctx, 150, 64);
}
/** ride: tall straight stand behind the floor tom */
function ride(ctx) {
  const x = 496;
  tube(ctx, x, 116, x, 436, 8);
  rrect(ctx, x - 7, 176, 14, 13, 3, SILVER, INK, 2);
  rrect(ctx, x - 6, 212, 12, 10, 3, CHROME_D, INK, 2);
  tripod(ctx, x, 436, 28, 18);
  cymbal(ctx, 496, 104, 86, 20, { rot: 0.03 });
  nut(ctx, 496, 80);
}
/** snare basket stand */
function snareStand(ctx) {
  const x = 142;
  tube(ctx, x, 344, x, 430, 6);
  tube(ctx, x, 348, 96, 334, 4.5);
  tube(ctx, x, 348, 188, 334, 4.5);
  ell(ctx, x, 348, 6.5, 6.5, SILVER); ellLine(ctx, x, 348, 6.5, 6.5, INK, 2.2);
  ell(ctx, x, 348, 2.4, 2.4, CHROME_D);
  tripod(ctx, x, 430, 24, 17);
}
/** floor-tom legs (two front legs, third hidden behind the shell) */
function floorLegs(ctx) {
  tube(ctx, 454, 370, 438, 452, 6);
  tube(ctx, 538, 370, 554, 452, 6);
  foot(ctx, 438, 453); foot(ctx, 554, 453);
}

/* ================================================================== drums */
/**
 * One drum: shell silhouette -> clipped cel shade + light -> hoops -> lugs/rods
 *           -> head -> head rings -> contour.
 * o: {cx, top, bot, rx, ry, base, dark, light, lugs[], lugH, badge, ht}
 */
function drum(ctx, o) {
  const cx = o.cx, top = o.top, bot = o.bot, rx = o.rx, ry = o.ry;
  const hh = bot - top;
  const mid = top + hh * 0.5 + ry * 0.85;
  const lugH = o.lugH || clamp(hh * 0.34, 13, 24);
  const lugW = o.lugW || 11;
  const R = rx + 4, RY = ry + 4;
  const rimY = (xx, yy) => yy + RY * Math.sqrt(Math.max(0, 1 - ((xx - cx) / R) ** 2));

  // ---- base shell
  const shell = P(`M ${f(cx - rx)} ${f(top)} L ${f(cx - rx)} ${f(bot)} A ${f(rx)} ${f(ry)} 0 0 0 ${f(cx + rx)} ${f(bot)} L ${f(cx + rx)} ${f(top)} Z`);
  ctx.fillStyle = o.base; ctx.fill(shell);

  // ---- shade + light, clipped to the shell
  ctx.save(); ctx.clip(shell);
  const sx = cx + rx * 0.24;
  shape(ctx, P(`M ${f(sx)} ${f(top - ry)} C ${f(cx + rx * 0.02)} ${f(top + hh * 0.34)} ${f(cx + rx * 0.02)} ${f(bot - hh * 0.34)} ${f(sx)} ${f(bot + ry)} L ${f(cx + rx + 8)} ${f(bot + ry)} L ${f(cx + rx + 8)} ${f(top - ry)} Z`), o.dark);
  ctx.fillStyle = alpha(C.ink, 0.16); ctx.fillRect(cx + rx * 0.8, top - ry, rx * 0.3 + 8, hh + ry * 2);
  const lx0 = cx - rx * 0.70, lx1 = cx - rx * 0.36;
  shape(ctx, P(`M ${f(lx0)} ${f(top - ry)} C ${f(cx - rx * 0.94)} ${f(top + hh * 0.4)} ${f(cx - rx * 0.94)} ${f(bot - hh * 0.4)} ${f(lx0)} ${f(bot + ry)} L ${f(lx1)} ${f(bot + ry)} C ${f(cx - rx * 0.56)} ${f(bot - hh * 0.4)} ${f(cx - rx * 0.56)} ${f(top + hh * 0.4)} ${f(lx1)} ${f(top - ry)} Z`), o.light);
  ctx.fillStyle = alpha(C.chrome, 0.5); ctx.fillRect(cx - rx * 0.60, top - ry, 2.6, hh + ry * 2);
  ctx.fillStyle = alpha(C.ink, 0.20); ctx.fillRect(cx - rx, bot - 3, rx * 2, ry + 6);
  if (o.ht) halftone(ctx, cx + rx * 0.28, top + 2, rx * 0.72, hh - 4, 8.5,
    (u, v) => 2.5 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v), alpha(C.ink, 0.32), 0.45);
  ctx.restore();

  // ---- shell contour
  ctx.lineWidth = 4.5; ctx.strokeStyle = INK; ctx.stroke(shell);

  // ---- bottom hoop (front half only)
  ctx.beginPath(); ctx.ellipse(cx, bot, R, RY, 0, Math.PI, 0, true);
  ctx.lineWidth = 9; ctx.strokeStyle = INK; ctx.stroke();
  ctx.lineWidth = 5; ctx.strokeStyle = SILVER; ctx.stroke();
  ctx.lineWidth = 1.6; ctx.strokeStyle = alpha(C.chrome, 0.95); ctx.stroke();

  // ---- lugs + tension rods
  for (const q of o.lugs) {
    const x = cx + q * rx;
    const yT = rimY(x, top), yB = rimY(x, bot);
    line(ctx, x, yT - 1, x, mid - lugH / 2, INK, 4.2);
    line(ctx, x, yT - 1, x, mid - lugH / 2, SILVER, 2.2);
    line(ctx, x, mid + lugH / 2, x, yB + 1, INK, 4.2);
    line(ctx, x, mid + lugH / 2, x, yB + 1, SILVER, 2.2);
    rrect(ctx, x - lugW / 2, mid - lugH / 2, lugW, lugH, 3.5, SILVER, INK, 2.4);
    line(ctx, x - lugW * 0.22, mid - lugH * 0.3, x - lugW * 0.22, mid + lugH * 0.3, alpha(C.chrome, 0.95), 2);
    line(ctx, x + lugW * 0.2, mid - lugH * 0.3, x + lugW * 0.2, mid + lugH * 0.3, CHROME_D, 1.6);
  }

  // ---- maker's badge
  if (o.badge) {
    rrect(ctx, cx - 14, mid - 10, 28, 20, 3, HEAD, INK, 2.2);
    line(ctx, cx - 9, mid - 3.5, cx + 9, mid - 3.5, VIO, 2.2);
    line(ctx, cx - 9, mid + 2, cx + 4, mid + 2, BLUE, 2.2);
  }

  // ---- top hoop (full ellipse, we look slightly down)
  ellLine(ctx, cx, top, R, RY, INK, 9);
  ellLine(ctx, cx, top, R, RY, SILVER, 5);
  ctx.beginPath(); ctx.ellipse(cx, top, R, RY, 0, Math.PI * 1.05, Math.PI * 1.75);
  ctx.lineWidth = 2; ctx.strokeStyle = alpha(C.chrome, 0.95); ctx.stroke();

  // ---- head
  const hx = rx - 1.5, hy = ry - 1.5;
  ell(ctx, cx, top, hx, hy, HEAD);
  ctx.save();
  ctx.beginPath(); ctx.ellipse(cx, top, hx, hy, 0, 0, TAU); ctx.clip();
  ctx.beginPath(); ctx.ellipse(cx, top, hx - 1, hy - 1, 0, Math.PI * 0.12, Math.PI * 0.88);
  ctx.lineWidth = ry * 0.95; ctx.strokeStyle = alpha(C.steel, 0.30); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(cx, top, hx - 1, hy - 1, 0, Math.PI * 1.12, Math.PI * 1.88);
  ctx.lineWidth = ry * 0.5; ctx.strokeStyle = alpha(C.chrome, 0.8); ctx.stroke();
  ctx.restore();
  ellLine(ctx, cx, top, hx, hy, INK, 3);
  ellLine(ctx, cx, top, hx * 0.74, hy * 0.74, alpha(C.silver, 0.9), 1.5);
  ell(ctx, cx, top, 3.2, 1.8, alpha(C.violet, 0.45));
}

/* ================================================================== bass drum */
function bass(ctx) {
  const cx = 300, cy = 336, R = 118;
  // shell depth: offset back circle, halftone in its shade, rim light
  ctx.save();
  circle(ctx, cx + 15, cy + 8, R, VIO_D);
  ctx.save();
  ctx.beginPath(); ctx.arc(cx + 15, cy + 8, R, 0, TAU); ctx.clip();
  halftone(ctx, cx + 20, cy - 74, 104, 176, 8,
    (u, v) => 2.3 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v), alpha(C.ink, 0.34), 0.35);
  ctx.beginPath(); ctx.arc(cx + 15, cy + 8, R - 6, -1.15, 1.15);
  ctx.lineWidth = 5; ctx.strokeStyle = alpha(VIO_L, 0.75); ctx.stroke();
  ctx.restore();
  ring(ctx, cx + 15, cy + 8, R, 5, INK);
  ctx.restore();

  // spurs (legs) down to the floor
  tube(ctx, cx - 97, cy + 68, cx - 124, cy + 114, 7);
  tube(ctx, cx + 97, cy + 68, cx + 116, cy + 114, 7);
  foot(ctx, cx - 124, cy + 115); foot(ctx, cx + 116, cy + 115);

  // chrome hoop + head
  circle(ctx, cx, cy, R, SILVER); ring(ctx, cx, cy, R, 5, INK);
  circle(ctx, cx, cy, R - 8, CHROME_D);
  circle(ctx, cx, cy, R - 13, HEAD); ring(ctx, cx, cy, R - 13, 3, INK);

  // cel shade crescent along the bottom of the head + top-left highlight
  const hr = R - 13;
  const ax = cx - hr * 0.94, ay = cy + hr * 0.34;
  const bx = cx + hr * 0.34, by = cy + hr * 0.94;
  shape(ctx, P(`M ${f(ax)} ${f(ay)} A ${f(hr)} ${f(hr)} 0 0 0 ${f(bx)} ${f(by)} Q ${f(cx + hr * 0.05)} ${f(cy + hr * 0.30)} ${f(ax)} ${f(ay)} Z`), alpha(C.steel, 0.26));
  ctx.beginPath(); ctx.arc(cx, cy, hr - 7, Math.PI * 1.06, Math.PI * 1.66);
  ctx.lineWidth = 7; ctx.strokeStyle = alpha(C.chrome, 0.55); ctx.stroke();
  ring(ctx, cx, cy, hr - 3, 4, alpha(C.steel, 0.30));

  // ---- front-head graphic: concentric rings + star
  ring(ctx, cx, cy, 96, 9, VIO);
  ring(ctx, cx, cy, 86, 5, BLUE);
  ring(ctx, cx, cy, 79, 2.5, LILAC);
  for (let k = 0; k < 24; k++) {                       // tick ring
    const a = k * TAU / 24;
    line(ctx, cx + Math.cos(a) * 71, cy + Math.sin(a) * 71,
         cx + Math.cos(a) * 75, cy + Math.sin(a) * 75, alpha(C.violet, 0.55), 2);
  }
  circle(ctx, cx, cy, 66, VIO); ring(ctx, cx, cy, 66, 3, INK);
  ring(ctx, cx, cy, 56, 3, HEAD);
  ring(ctx, cx, cy, 48, 2, LILAC);
  for (let k = 0; k < 4; k++) {                        // four dots on the diagonals
    const a = Math.PI / 4 + k * Math.PI / 2;
    circle(ctx, cx + Math.cos(a) * 51.5, cy + Math.sin(a) * 51.5, 3.2, HEAD);
  }
  shape(ctx, starPath(cx, cy, 40, 0.22), HEAD, INK, 3.5);
  circle(ctx, cx, cy, 8.5, BLUE); ring(ctx, cx, cy, 8.5, 2, INK);
  circle(ctx, cx - 2.5, cy - 2.5, 2.4, alpha(C.ice, 0.9));

  // ---- eight chrome lugs around the hoop
  for (let k = 0; k < 8; k++) {
    const a = -Math.PI / 2 + k * TAU / 8;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * 114, cy + Math.sin(a) * 114);
    ctx.rotate(a + Math.PI / 2);
    rrect(ctx, -8, -4.5, 16, 9, 3, CHROME, INK, 2);
    line(ctx, -5, -1.4, 5, -1.4, alpha(C.chrome, 0.95), 1.6);
    ctx.restore();
  }
  // hoop specular
  ctx.beginPath(); ctx.arc(cx, cy, R - 3, Math.PI * 1.08, Math.PI * 1.62);
  ctx.lineWidth = 3; ctx.strokeStyle = alpha(C.chrome, 0.95); ctx.stroke();
}

/* ================================================================== assembly */
function ground(ctx) {
  ell(ctx, 300, 461, 262, 12, alpha(C.ink, 0.13));
  ell(ctx, 300, 461, 176, 7, alpha(C.ink, 0.10));
}
function decor(ctx) {
  // sound arcs off the hi-hat and the crash
  const arcs = (x, y, r0, step, a0, a1, col) => {
    for (let k = 0; k < 3; k++) {
      ctx.beginPath(); ctx.arc(x, y, r0 + k * step, a0, a1);
      ctx.lineWidth = 3.4 - k * 0.7; ctx.lineCap = 'round';
      ctx.strokeStyle = alpha(col, 0.8 - k * 0.2); ctx.stroke();
    }
  };
  arcs(58, 232, 58, 10, -Math.PI * 0.66, -Math.PI * 0.34, LILAC);
  arcs(150, 86, 86, 9, Math.PI * 1.08, Math.PI * 1.25, SKY);
  // sparkles
  star4(ctx, 36, 32, 14, LILAC, 0.2, 0.2);
  star4(ctx, 96, 26, 7, C.cream, 0.2, 0.6);
  star4(ctx, 300, 26, 9, C.cream, 0.2, 0.1);
  star4(ctx, 556, 40, 12, SKY, 0.2, 0.35);
  star4(ctx, 520, 22, 6, C.cream, 0.2, 0.8);
  star4(ctx, 250, 150, 6, alpha(C.lilac, 0.85), 0.2, 0.4);
  ring(ctx, 556, 40, 19, 2, alpha(C.sky, 0.5));
  ring(ctx, 36, 32, 21, 2, alpha(C.lilac, 0.45));
}

export function draw(ctx) {
  ctx.save();
  ground(ctx);
  // ---- behind everything: stands, legs
  hihat(ctx);
  crash(ctx);
  ride(ctx);
  snareStand(ctx);
  floorLegs(ctx);
  // ---- shells, back to front
  bass(ctx);
  drum(ctx, { cx: 496, top: 272, bot: 372, rx: 60, ry: 17, base: BLUE, dark: BLUE_D, light: BLUE_L,
              lugs: [-0.66, 0.66], badge: true, ht: true });
  drum(ctx, { cx: 232, top: 214, bot: 276, rx: 54, ry: 15, base: BLUE, dark: BLUE_D, light: BLUE_L,
              lugs: [-0.66, 0, 0.66] });
  drum(ctx, { cx: 368, top: 206, bot: 272, rx: 60, ry: 16, base: VIO, dark: VIO_D, light: VIO_L,
              lugs: [-0.66, 0, 0.66] });
  // ---- snare in front of the bass drum edge
  drum(ctx, { cx: 142, top: 296, bot: 332, rx: 52, ry: 14, base: SILVER, dark: mix(C.steel, C.ink, 0.22),
              light: CHROME, lugs: [-0.62, -0.22, 0.22, 0.62], lugH: 13, lugW: 9 });
  // ---- snare wires hint under the bottom hoop
  for (let k = 0; k < 3; k++) {
    line(ctx, 118, 349 + k * 3, 166, 349 + k * 3, alpha(C.steel, 0.75), 1.4);
  }
  decor(ctx);
  ctx.restore();
}
