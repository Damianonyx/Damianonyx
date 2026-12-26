// src/art/sax.js — ALTO SAXOPHONE · retro-futuristic flat vector illustration
// 460 x 720 art units, 8 px safe margin, transparent background, palette only.
//
// Method: the whole instrument is ONE continuous centre-line (neck crook -> conical
// body -> bow -> bell tube -> bell flare) carrying a radius profile. The silhouette
// and every cel-shade band are offset ribbons of that line, so the shading wraps
// correctly around the bow and the flare. Light is upper-left and slightly frontal:
// the terminator is solved per sample from the surface normal, so the shadow sweeps
// across the bow exactly where a real curved tube would turn away from the key light.
import { C, alpha, clamp, lerp, smooth, halftone, roundRect, star4 } from '../kit.js';

export const id = 'sax';
export const w = 460;
export const h = 720;

const TAU = Math.PI * 2;
const LX = -0.6, LY = -0.8, LZ = 0.25;      // key light direction (toward the light)

/* ------------------------------------------------------------------ layout */
const BODY_X = 200, BODY_TOP = 178, BODY_BOT = 545;
const BOWX = 270, BOWY = 545, BOWR = 70, BOWT = 48;
const NECK_P = [[148, 86], [195, 96], [200, 120], [200, 178]];
const BELL_P = [[340, 360], [340, 300], [352, 250], [372, 232]];
const RIM_K = 0.44;                          // rim ellipse foreshortening
const NECK_N = 30, BODY_N = 72, BOW_N = 46, BELL_N = 22, FLARE_N = 44;

// mouthpiece frame: axis runs tip -> neck, p is the "up" perpendicular
const MP = { ax: 0.976, ay: 0.222, px: 0.222, py: -0.976, bx: 156, by: 88, len: 92, hb: 13, ht: 6 };

/* ------------------------------------------------------------------ helpers */
const bez = (p, t) => {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0],
          a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
};
const bodyR = (y) => (y <= 196 ? lerp(23, 30, smooth(178, 196, y))
                               : 30 + 18 * (y - 196) / (BODY_BOT - 196));
const bellR = (y) => lerp(48, 52, clamp((BOWY - y) / (BOWY - 360)));

const pathStr = (pts, close) => {
  let d = 'M' + pts[0][0].toFixed(2) + ' ' + pts[0][1].toFixed(2);
  for (let i = 1; i < pts.length; i++) d += 'L' + pts[i][0].toFixed(2) + ' ' + pts[i][1].toFixed(2);
  return close ? d + 'Z' : d;
};
const strokePts = (ctx, pts, lw, col) => {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.lineWidth = lw; ctx.strokeStyle = col; ctx.stroke();
};
const ell = (ctx, x, y, rx, ry, rot, fill, stroke, lw) => {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; ctx.stroke(); }
};
// tapered bar between two points (levers, arms, braces)
const bar = (ctx, x0, y0, x1, y1, w0, w1, fill, lw) => {
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L, ny = dx / L;
  ctx.beginPath();
  ctx.moveTo(x0 + nx * w0, y0 + ny * w0);
  ctx.lineTo(x1 + nx * w1, y1 + ny * w1);
  ctx.lineTo(x1 - nx * w1, y1 - ny * w1);
  ctx.lineTo(x0 - nx * w0, y0 - ny * w0);
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  ctx.lineWidth = lw || 2; ctx.strokeStyle = C.ink; ctx.stroke();
};
// parametric ellipse points in a (u,w) frame — used for rim, throat and crescents
const ePts = (E, u, w, th0, th1, n) => {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const th = lerp(th0, th1, i / n), c = Math.cos(th), s = Math.sin(th);
    out.push([E.cx + E.a * c * u[0] + E.b * s * w[0], E.cy + E.a * c * u[1] + E.b * s * w[1]]);
  }
  return out;
};

/* ------------------------------------------------------------------ geometry */
function buildSamples() {
  const S = [];
  const add = (x, y, r) => S.push({ x, y, r });
  for (let i = 0; i < NECK_N; i++) {                 // neck crook
    const t = i / NECK_N, p = bez(NECK_P, t);
    add(p[0], p[1], lerp(19, 23, t));
  }
  for (let i = 0; i <= BODY_N; i++) {                // conical body
    const y = lerp(BODY_TOP, BODY_BOT, i / BODY_N);
    add(BODY_X, y, bodyR(y));
  }
  for (let i = 1; i < BOW_N; i++) {                  // the bow (half annulus)
    const th = Math.PI * (1 - i / BOW_N);
    add(BOWX + BOWR * Math.cos(th), BOWY + BOWR * Math.sin(th), BOWT);
  }
  for (let i = 0; i <= BELL_N; i++) {                // bell tube
    const y = lerp(BOWY, 360, i / BELL_N);
    add(340, y, bellR(y));
  }
  const flareStart = S.length;
  for (let i = 1; i <= FLARE_N; i++) {               // bell flare
    const t = i / FLARE_N, p = bez(BELL_P, t);
    add(p[0], p[1], 52 * (1 + 0.77 * t * t * t));
  }
  // tangents, normals, and the shading solution
  for (let i = 0; i < S.length; i++) {
    const a = S[Math.max(0, i - 1)], b = S[Math.min(S.length - 1, i + 1)];
    let dx = b.x - a.x, dy = b.y - a.y;
    const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const s = S[i];
    s.tx = dx; s.ty = dy; s.nx = dy; s.ny = -dx;
    const al = s.nx * LX + s.ny * LY;                // normal . light (screen)
    s.a = al;
    s.sgn = al >= 0 ? 1 : -1;
    s.uT = clamp(-LZ / Math.hypot(al, LZ), -0.96, -0.04);   // terminator in lit-side coords
  }
  return { S, flareStart, flareEnd: S.length - 1 };
}

function ribbon(S, fA, fB) {
  const A = [], B = [];
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    const ka = s.sgn * fA(i, s), kb = s.sgn * fB(i, s);
    A.push([s.x + s.nx * ka * s.r, s.y + s.ny * ka * s.r]);
    B.push([s.x + s.nx * kb * s.r, s.y + s.ny * kb * s.r]);
  }
  B.reverse();
  return new Path2D(pathStr(A.concat(B), true));
}

function build() {
  const { S, flareStart, flareEnd } = buildSamples();
  const last = S[S.length - 1];
  const u = [last.nx, last.ny], wv = [last.tx, last.ty];
  const rim = { cx: last.x, cy: last.y, a: last.r, b: last.r * RIM_K };
  const rot = Math.atan2(u[1], u[0]);
  const rimE = { ...rim, rot };
  const throat = { cx: rim.cx - 14 * wv[0], cy: rim.cy - 14 * wv[1], a: 44, b: 19, rot };
  const deep = { cx: rim.cx - 23 * wv[0], cy: rim.cy - 23 * wv[1], a: 29, b: 12.5, rot };
  const lip = { cx: rim.cx, cy: rim.cy, a: rim.a * 0.84, b: rim.b * 0.84, rot };

  // silhouette: left offset -> far half of the rim -> right offset
  const pts = S.map(s => [s.x + s.nx * s.r, s.y + s.ny * s.r]);
  for (let i = 1; i < 26; i++) {
    const th = Math.PI * i / 26, c = Math.cos(th), s = Math.sin(th);
    pts.push([rim.cx + rim.a * c * u[0] + rim.b * s * wv[0], rim.cy + rim.a * c * u[1] + rim.b * s * wv[1]]);
  }
  for (let i = S.length - 1; i >= 0; i--) {
    const s = S[i];
    pts.push([s.x - s.nx * s.r, s.y - s.ny * s.r]);
  }
  const sil = new Path2D(pathStr(pts, true));

  // cel bands, in lit-side coordinates u (+1 = lit edge, -1 = dark edge)
  const W = (s) => s.uT + 1;
  const bands = [
    { p: ribbon(S, () => 0.10, () => 1), f: C.ivory },
    { p: ribbon(S, () => 0.72, () => 1), f: C.cream },
    { p: ribbon(S, () => 0.46, () => 0.57), f: C.chrome },   // crisp specular stripe
    { p: ribbon(S, (i, s) => s.uT, (i, s) => s.uT - 0.42 * W(s)), f: C.violet },
    { p: ribbon(S, (i, s) => s.uT - 0.42 * W(s), (i, s) => s.uT - 0.78 * W(s)), f: C.purple },
    { p: ribbon(S, (i, s) => s.uT - 0.78 * W(s), () => -1), f: C.sky }  // cool bounce
  ];
  const shade = ribbon(S, (i, s) => s.uT, () => -1);

  // bell interior pieces
  const farCres = new Path2D(pathStr(
    ePts(rim, u, wv, 0, Math.PI, 26).concat(ePts(throat, u, wv, Math.PI, 0, 26)), true));
  const nearCres = new Path2D(pathStr(
    ePts(rim, u, wv, Math.PI, TAU, 26).concat(ePts(throat, u, wv, TAU, Math.PI, 26)), true));
  const lipCres = new Path2D(pathStr(
    ePts(rim, u, wv, Math.PI, TAU, 26).concat(ePts(lip, u, wv, TAU, Math.PI, 26)), true));

  return { S, sil, bands, shade, rim, rimE, throat, deep, lip, farCres, nearCres, lipCres,
           u, wv, rot, flareStart, flareEnd };
}

let GEO = null;
const geo = () => (GEO || (GEO = build()));

/* ------------------------------------------------------------------ parts */
// metal key cup with a dark pad (palm / side / low / bell keys)
function padCup(ctx, x, y, r, rot) {
  ell(ctx, x + 3, y + 4, r * 1.03, r * 0.95, rot, alpha(C.purple, 0.45));
  ell(ctx, x, y, r, r * 0.92, rot, C.silver, C.ink, 2.4);
  ell(ctx, x, y, r * 0.74, r * 0.68, rot, C.purple, alpha(C.ink, 0.55), 1.4);
  ell(ctx, x, y, r * 0.48, r * 0.43, rot, C.ink);
  ctx.beginPath();
  ctx.ellipse(x, y, r * 0.9, r * 0.83, rot, Math.PI * 0.86, Math.PI * 1.86);
  ctx.lineWidth = 2.2; ctx.strokeStyle = C.chrome; ctx.stroke();
  ell(ctx, x - r * 0.2, y - r * 0.22, r * 0.13, r * 0.12, rot, C.cream);
}

// pearl-inlaid key cup (the six front keys)
function pearlKey(ctx, x, y, r) {
  ell(ctx, x + 3.5, y + 4.5, r * 1.03, r * 0.95, 0, alpha(C.purple, 0.45));
  ell(ctx, x, y, r, r * 0.94, 0, C.silver, C.ink, 2.4);
  const ix = x - 1, iy = y - 1.2, rx = r * 0.78, ry = r * 0.72;
  ell(ctx, ix, iy, rx, ry, 0, C.chrome);
  ctx.beginPath();                                   // form shadow, lower right
  ctx.ellipse(ix, iy, rx, ry, 0, -0.15 * Math.PI, 0.85 * Math.PI);
  ctx.ellipse(ix - 1.5, iy - 1.5, rx * 0.8, ry * 0.8, 0, 0.85 * Math.PI, -0.15 * Math.PI, true);
  ctx.closePath(); ctx.fillStyle = C.steel; ctx.fill();
  ctx.beginPath();                                   // crisp highlight, upper left
  ctx.ellipse(ix, iy, rx, ry, 0, 0.85 * Math.PI, 1.85 * Math.PI);
  ctx.ellipse(ix - 1.5, iy - 1.5, rx * 0.82, ry * 0.82, 0, 1.85 * Math.PI, 0.85 * Math.PI, true);
  ctx.closePath(); ctx.fillStyle = C.cream; ctx.fill();
  ell(ctx, x - 2, y - 2, r * 0.36, r * 0.34, 0, C.cream, C.ink, 1.8);
  ell(ctx, x - 2 - r * 0.09, y - 2 - r * 0.11, r * 0.12, r * 0.11, 0, C.chrome);
}

// a band wrapped around the vertical body tube (receiver ring, seams)
function tubeBand(ctx, y0, y1, fill, lw) {
  const r0 = bodyR(y0), r1 = bodyR(y1), b = 4.5;
  ctx.beginPath();
  ctx.moveTo(BODY_X - r0, y0);
  ctx.quadraticCurveTo(BODY_X, y0 + b, BODY_X + r0, y0);
  ctx.lineTo(BODY_X + r1, y1);
  ctx.quadraticCurveTo(BODY_X, y1 + b, BODY_X - r1, y1);
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  if (lw) { ctx.lineWidth = lw; ctx.strokeStyle = C.ink; ctx.stroke(); }
}

function drawMouthpiece(ctx) {
  const { ax, ay, px, py, bx, by, len, hb, ht } = MP;
  const tx = bx - len * ax, ty = by - len * ay;
  const top = (s, h) => [bx - len * s * ax + h * px, by - len * s * ay + h * py];
  const tab = (s, h) => [bx - len * s * ax - h * px, by - len * s * ay - h * py];
  const tT = top(1, ht), tB = tab(1, ht), bT = top(0, hb), bB = tab(0, hb);
  const ang = Math.atan2(ay, ax);

  // reed (under the ligature, on the table)
  const heel = 0.78;
  const hT = tab(heel, 0), h0 = tab(1, 1.5), h1 = tab(heel, 5);
  ctx.beginPath();
  ctx.moveTo(tB[0], tB[1]); ctx.lineTo(hT[0], hT[1]); ctx.lineTo(h1[0], h1[1]); ctx.lineTo(h0[0], h0[1]);
  ctx.closePath();
  ctx.fillStyle = C.sand; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
  strokePts(ctx, [tab(0.98, 2.6), tab(0.5, 3.2), tab(0.1, 2.2)], 1.1, alpha(C.cream, 0.8));
  strokePts(ctx, [tab(0.9, 4.1), tab(0.45, 4.4), tab(0.08, 3.2)], 0.9, alpha(C.ink, 0.25));

  // hard-rubber mouthpiece
  ctx.beginPath();
  ctx.moveTo(tT[0], tT[1]);
  ctx.bezierCurveTo(tT[0] + 33 * ax + 3 * px, tT[1] + 33 * ay + 3 * py,
                    bT[0] - 30 * ax + 2 * px, bT[1] - 30 * ay + 2 * py, bT[0], bT[1]);
  ctx.lineTo(bB[0], bB[1]); ctx.lineTo(tB[0], tB[1]);
  ctx.quadraticCurveTo(tB[0] - 2.6 * ax - 1.5 * px, tB[1] - 2.6 * ay - 1.5 * py, tT[0], tT[1]);
  ctx.closePath();
  ctx.fillStyle = C.ink; ctx.fill();
  // violet form light along the top, night core underneath
  ctx.beginPath();
  ctx.moveTo(tT[0] + 2 * ax, tT[1] + 2 * ay);
  ctx.bezierCurveTo(tT[0] + 33 * ax + 3 * px, tT[1] + 33 * ay + 3 * py,
                    bT[0] - 30 * ax + 2 * px, bT[1] - 30 * ay + 2 * py, bT[0] - 1 * ax, bT[1] - 1 * ay);
  ctx.lineTo(bT[0] - 5 * ax - 4 * px, bT[1] - 5 * ay - 4 * py);
  ctx.bezierCurveTo(bT[0] - 32 * ax - 2 * px, bT[1] - 32 * ay - 2 * py,
                    tT[0] + 30 * ax - 1 * px, tT[1] + 30 * ay - 1 * py, tT[0] + 2 * ax, tT[1] + 2 * ay);
  ctx.closePath(); ctx.fillStyle = C.violet; ctx.fill();
  strokePts(ctx, [top(0.97, ht * 0.55), top(0.6, lerp(ht, hb, 0.6) * 0.62), top(0.12, lerp(ht, hb, 0.12) * 0.6)],
            1.8, alpha(C.lilac, 0.9));
  strokePts(ctx, [tab(0.95, hb * 0.5), tab(0.5, lerp(ht, hb, 0.5) * 0.55), tab(0.08, ht * 0.5)],
            2.2, alpha(C.night, 0.85));

  // ligature: two bands with screws
  for (const s of [0.60, 0.78]) {
    const cx = bx - len * s * ax, cy = by - len * s * ay, hh = lerp(ht, hb, s);
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(ang);
    ctx.beginPath(); roundRect(ctx, -4.6, -hh - 2.6, 9.2, 2 * hh + 8.4, 2.2);
    ctx.fillStyle = C.silver; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); roundRect(ctx, -3.0, -hh - 1.2, 2.4, 2 * hh + 5.6, 1.2);
    ctx.fillStyle = C.chrome; ctx.fill();
    ell(ctx, 0, hh + 3.4, 2.7, 2.7, 0, C.chrome, C.ink, 1.3);
    ctx.beginPath(); ctx.moveTo(-1.6, hh + 3.4); ctx.lineTo(1.6, hh + 3.4);
    ctx.lineWidth = 1; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.restore();
  }
}

function drawNeckKey(ctx, G) {
  const S = G.S;
  const rod = [], hi = [];
  for (let i = 3; i <= 27; i++) {
    const s = S[i], k = 1.16 * s.r;
    rod.push([s.x + s.nx * k, s.y + s.ny * k]);
    hi.push([s.x + s.nx * (k + 1.2), s.y + s.ny * (k + 1.2)]);
  }
  strokePts(ctx, rod, 6.4, C.ink);
  strokePts(ctx, rod, 3.6, C.steel);
  strokePts(ctx, hi, 1.2, C.silver);
  // octave cup at the body end of the crook
  const e = S[27], k = 1.16 * e.r;
  const ex = e.x + e.nx * k, ey = e.y + e.ny * k, ra = Math.atan2(e.ty, e.tx);
  ell(ctx, ex + 2, ey + 3, 8.5, 6.4, ra, alpha(C.purple, 0.45));
  ell(ctx, ex, ey, 8.5, 6.4, ra, C.silver, C.ink, 2.2);
  ell(ctx, ex - 0.8, ey - 0.8, 5.4, 3.9, ra, C.chrome);
  ell(ctx, ex - 1.6, ey - 1.6, 2.6, 1.9, ra, C.cream);
  // thumb lever near the mouthpiece end
  const a = S[4], b = S[9];
  bar(ctx, a.x + a.nx * 1.5 * a.r, a.y + a.ny * 1.5 * a.r,
         b.x + b.nx * 1.5 * b.r, b.y + b.ny * 1.5 * b.r, 3.4, 2.6, C.silver, 1.8);
  ell(ctx, a.x + a.nx * 1.5 * a.r - 2, a.y + a.ny * 1.5 * a.r - 2, 4.2, 3.2, ra, C.chrome, C.ink, 1.6);
}

function drawBodyBands(ctx) {
  tubeBand(ctx, 179, 195, C.silver, 2.4);            // neck receiver ring
  tubeBand(ctx, 183, 189, C.chrome);
  tubeBand(ctx, 200, 203, alpha(C.ink, 0.30));       // engraved seam
  tubeBand(ctx, 528, 531, alpha(C.ink, 0.22));
}

function drawKeywork(ctx, G) {
  /* ---------------- right stack rod + pillars ---------------- */
  const rod = [];
  for (let y = 224; y <= 510; y += 7) rod.push([BODY_X + bodyR(y) - 9, y]);
  strokePts(ctx, rod, 8.5, C.ink);
  strokePts(ctx, rod, 5, C.steel);
  strokePts(ctx, rod.map(p => [p[0] - 1.3, p[1]]), 1.6, C.silver);
  for (const y of [236, 314, 392, 470]) {
    const x = BODY_X + bodyR(y) - 9;
    ctx.beginPath(); roundRect(ctx, x - 4.5, y - 7, 13.5, 14, 3);
    ctx.fillStyle = C.silver; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
    ell(ctx, x + 1.5, y, 2.2, 2.2, 0, C.chrome, C.ink, 1.2);
  }
  /* ---------------- six pearl keys ---------------- */
  const CUPS = [[197, 250, 17], [203, 298, 18.5], [197, 346, 20],
                [203, 394, 21.5], [197, 440, 23], [203, 484, 24]];
  for (const [x, y, r] of CUPS) {
    const rx = BODY_X + bodyR(y) - 9;
    bar(ctx, x + r * 0.5, y, rx + 1, y, 4.2, 3.2, C.silver, 2);
    ell(ctx, rx + 1, y, 4, 4, 0, C.chrome, C.ink, 1.6);
    pearlKey(ctx, x, y, r);
  }

  /* ---------------- left rod, palm keys, side keys ---------------- */
  const lrod = [];
  for (let y = 196; y <= 392; y += 7) lrod.push([BODY_X - bodyR(y) + 8, y]);
  strokePts(ctx, lrod, 7.5, C.ink);
  strokePts(ctx, lrod, 4.2, C.steel);
  strokePts(ctx, lrod.map(p => [p[0] - 1.1, p[1]]), 1.4, C.silver);
  for (const y of [206, 276, 348, 386]) {
    const x = BODY_X - bodyR(y) + 8;
    ctx.beginPath(); roundRect(ctx, x - 8.5, y - 6.5, 13, 13, 3);
    ctx.fillStyle = C.silver; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
  }
  const LEFT = [[212, 10], [240, 10.5], [268, 11], [296, 11.5], [330, 10], [362, 10.5]];
  for (const [y, r] of LEFT) {
    const rx = BODY_X - bodyR(y) + 8, x = rx - 14;
    bar(ctx, x + r * 0.6, y, rx - 1, y, 3.4, 2.8, C.silver, 1.8);
    padCup(ctx, x, y, r, 0);
  }
  /* ---------------- neck-strap ring ---------------- */
  const sy = 430, sx = BODY_X - bodyR(sy) + 8;
  ctx.beginPath(); roundRect(ctx, sx - 12, sy - 4, 14, 8, 2.5);
  ctx.fillStyle = C.silver; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(sx - 15, sy, 7.5, 0, TAU);
  ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(sx - 15, sy, 7.5, 0, TAU);
  ctx.lineWidth = 3.4; ctx.strokeStyle = C.silver; ctx.stroke();
  ctx.beginPath(); ctx.arc(sx - 16.4, sy - 1.4, 7.5, Math.PI * 0.9, Math.PI * 1.7);
  ctx.lineWidth = 1.3; ctx.strokeStyle = C.chrome; ctx.stroke();

  /* ---------------- low keys on the bow ---------------- */
  const brod = [];
  for (let y = 440; y <= BOWY; y += 7) brod.push([BODY_X - bodyR(y) + 9, y]);
  for (let i = 1; i <= 12; i++) {
    const th = Math.PI - Math.PI * 0.34 * (i / 12), R = BOWR + 0.82 * BOWT;
    brod.push([BOWX + R * Math.cos(th), BOWY + R * Math.sin(th)]);
  }
  strokePts(ctx, brod, 7.5, C.ink);
  strokePts(ctx, brod, 4.2, C.steel);
  strokePts(ctx, brod.map(p => [p[0] - 1.1, p[1]]), 1.4, C.silver);
  const LOW = [[146, 505, 13, 163], [142, 545, 14, 160.6], [146, 580, 14.5, 166.4], [158, 612, 15, 183.5]];
  for (const [x, y, r, rx] of LOW) {
    bar(ctx, x + r * 0.6, y, rx, y, 3.6, 2.8, C.silver, 1.8);
    padCup(ctx, x, y, r, 0);
  }
  // key guards: wires arching over the cups, both ends anchored on the body
  for (const d of [
    'M162 486 C104 508 106 566 170 580',
    'M174 566 C120 592 124 634 198 642'
  ]) {
    const p = new Path2D(d);
    ctx.lineWidth = 6.4; ctx.strokeStyle = C.ink; ctx.stroke(p);
    ctx.lineWidth = 3.4; ctx.strokeStyle = C.steel; ctx.stroke(p);
    ctx.lineWidth = 1.2; ctx.strokeStyle = C.silver; ctx.stroke(p);
  }

  /* ---------------- bell keys + guard ---------------- */
  const brod2 = [];
  for (let y = 392; y <= 524; y += 7) brod2.push([340 + bellR(y) - 8, y]);
  strokePts(ctx, brod2, 7.5, C.ink);
  strokePts(ctx, brod2, 4.2, C.steel);
  strokePts(ctx, brod2.map(p => [p[0] + 1.1, p[1]]), 1.4, C.silver);
  for (const y of [400, 452, 508]) {
    const x = 340 + bellR(y) - 8;
    ctx.beginPath(); roundRect(ctx, x - 8, y - 6.5, 13, 13, 3);
    ctx.fillStyle = C.silver; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = C.ink; ctx.stroke();
  }
  const BELL = [[400, 415, 14, 381.4], [404, 458, 15, 381], [400, 500, 15, 380.4]];
  for (const [x, y, r, rx] of BELL) {
    bar(ctx, x - r * 0.6, y, rx, y, 3.6, 2.8, C.silver, 1.8);
    padCup(ctx, x, y, r, 0);
  }
  for (const d of [
    'M384 396 C434 420 436 486 386 520',
    'M386 402 C424 428 426 480 388 512'
  ]) {
    const p = new Path2D(d);
    ctx.lineWidth = 6.4; ctx.strokeStyle = C.ink; ctx.stroke(p);
    ctx.lineWidth = 3.4; ctx.strokeStyle = C.steel; ctx.stroke(p);
    ctx.lineWidth = 1.2; ctx.strokeStyle = C.silver; ctx.stroke(p);
  }
}

function drawBell(ctx, G) {
  const { rimE, throat, deep, lip, u, wv, rot, farCres, nearCres, lipCres, S, flareStart, flareEnd } = G;
  // opening
  ell(ctx, rimE.cx, rimE.cy, rimE.a, rimE.b, rot, C.violet);
  ctx.fillStyle = C.purple; ctx.fill(farCres);        // far inner wall, in shadow
  ctx.fillStyle = C.lilac; ctx.fill(nearCres);        // near inner wall, catches the key
  ctx.fillStyle = C.chrome; ctx.fill(lipCres);        // bright inner lip
  ell(ctx, throat.cx, throat.cy, throat.a, throat.b, rot, C.ink);
  ell(ctx, deep.cx, deep.cy, deep.a, deep.b, rot, C.night);
  // halftone print texture inside the far wall
  ctx.save(); ctx.clip(farCres);
  halftone(ctx, rimE.cx - 70, rimE.cy - 60, 140, 110, 7,
    (a, b) => 1.9 * smooth(0, 0.15, b) * smooth(1, 0.85, b), alpha(C.violet, 0.55), 0.4);
  ctx.restore();
  // rim lip
  ctx.beginPath(); ctx.ellipse(rimE.cx, rimE.cy, rimE.a, rimE.b, rot, 0, TAU);
  ctx.lineWidth = 6.5; ctx.strokeStyle = C.chrome; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(rimE.cx, rimE.cy, rimE.a, rimE.b, rot, -0.36 * Math.PI, 0.36 * Math.PI);
  ctx.lineWidth = 3.4; ctx.strokeStyle = C.cream; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(rimE.cx, rimE.cy, rimE.a - 3.4, rimE.b - 3.4, rot, 0, TAU);
  ctx.lineWidth = 1.6; ctx.strokeStyle = alpha(C.ink, 0.5); ctx.stroke();
  // engraved scroll lines following the flare
  for (const k of [0.52, 0.66]) {
    const pts = [];
    for (let i = flareStart + 8; i <= flareEnd - 5; i++) {
      const s = S[i];
      pts.push([s.x + s.nx * k * s.r, s.y + s.ny * k * s.r]);
    }
    strokePts(ctx, pts, 1.2, alpha(C.purple, 0.35));
  }
  // engraved maker's line on the lit flank of the flare
  ctx.save();
  ctx.translate(318, 316); ctx.rotate(-0.09);
  ctx.font = '500 7.5px Grotesk, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = alpha(C.purple, 0.85);
  ctx.fillText('ART OF SOUND', 0, 0);
  ctx.fillRect(-26, 6, 52, 0.9);
  ctx.restore();
}

/* ------------------------------------------------------------------ draw */
export function draw(ctx) {
  const G = geo();
  ctx.save();
  ctx.translate(-20, 0);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';

  /* base tone + cel bands, clipped to the silhouette */
  ctx.fillStyle = C.sand; ctx.fill(G.sil);
  ctx.save();
  ctx.clip(G.sil);
  for (const b of G.bands) { ctx.fillStyle = b.f; ctx.fill(b.p); }
  // small halftone areas in the shade
  const dots = (x, y, w, h, step, f) => halftone(ctx, x, y, w, h, step, f, alpha(C.lilac, 0.32), 0.5);
  ctx.save(); ctx.clip(G.shade);
  dots(200, 200, 70, 340, 9, (u, v) => 2.4 * smooth(0, 0.1, v) * smooth(1, 0.9, v) * (0.55 + 0.45 * u));
  dots(150, 552, 250, 116, 9, (u, v) => 2.5 * smooth(0, 0.14, v) * smooth(1, 0.86, v) * (0.5 + 0.5 * u));
  dots(348, 300, 62, 244, 9, (u, v) => 2.2 * smooth(0, 0.12, v) * smooth(1, 0.88, v));
  dots(150, 88, 74, 96, 8, (u, v) => 2.1 * smooth(0, 0.15, v) * smooth(1, 0.85, v));
  ctx.restore();
  ctx.restore();

  /* bell interior + rim */
  drawBell(ctx, G);

  /* neck end cap, mouthpiece, octave mechanism */
  const s0 = G.S[0];
  ell(ctx, s0.x, s0.y, s0.r, 6.5, Math.atan2(s0.ny, s0.nx), C.ivory, C.ink, 2.2);
  drawMouthpiece(ctx);
  drawNeckKey(ctx, G);

  /* body hardware */
  drawBodyBands(ctx);
  drawKeywork(ctx, G);

  /* outer contour */
  ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke(G.sil);

  /* two crisp glints */
  star4(ctx, 306, 168, 12, alpha(C.cream, 0.95), 0.16, 0.2);
  star4(ctx, 424, 456, 7.5, alpha(C.ice, 0.9), 0.16, 0.5);
  star4(ctx, 195, 246, 5, alpha(C.cream, 0.9), 0.16, 0.1);

  ctx.restore();
}
