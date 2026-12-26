// src/letters.js — the "Groove" alphabet.
// Monoline letters drawn as nested concentric lines, like record grooves (Mexico-68).
// Geometry is given as CENTRE-LINES: STROKE = 130 (half = 65). Box = letterWidth x h,
// origin top-left, y down. Top centre-line y = 65, bottom centre-line y = h - 65, m = h/2.
// Only the vertical parts grow with h, so letters stretch like a variable font at constant
// stroke width. Arcs are flattened at <= 4 degrees per point.
import { TAU } from './kit.js';

export const STROKE = 130;
const STEP = 4 * Math.PI / 180;                 // max arc flattening step (radians)
const MIN_H = 200;                              // defensive floor (contract says 300)
const DEFAULT_WIDTHS = [130, 112, 84, 66, 40, 22, 6];

/* ------------------------------------------------------------------ advances */
const WIDTHS = {
  S: 300, U: 320, N: 320, D: 330, O: 500, R: 330, H: 320, Y: 320,
  T: 300, M: 490, A: 320, E: 300, F: 280, ' ': 200
};
export function letterWidth(ch) {
  const w = WIDTHS[ch];
  return w === undefined ? 0 : w;
}

/* ------------------------------------------------------------------ path building */
function lineTo(p, x, y) { p.push([x, y]); }

/** append a flattened elliptical arc (start point must already be the last point) */
function arcTo(p, cx, cy, rx, ry, a0, a1) {
  const span = a1 - a0;
  const n = Math.max(1, Math.ceil(Math.abs(span) / STEP));
  for (let i = 1; i <= n; i++) {
    const a = a0 + span * i / n;
    p.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
}
/* ------------------------------------------------------------------ S — w 300 */
function sStrokes(h) {
  const m = h / 2;
  const r = h > 500 ? 92.5 : Math.max(8, (m - 65) / 2);   // vertical radius
  const rx = 85;                                          // both bowls share x = 150, so the spine is one smooth curve
  const p = [[300, 65]];
  lineTo(p, 150, 65);
  arcTo(p, 150, 65 + r, rx, r, -Math.PI / 2, -Math.PI); // top bowl: up -> left -> down
  if (h > 500) lineTo(p, 65, m - 92.5);
  arcTo(p, 150, m - r, rx, r, Math.PI, Math.PI / 2);    // left -> bottom of the spine
  arcTo(p, 150, m + r, rx, r, -Math.PI / 2, 0);         // lower bowl: up -> right
  if (h > 500) lineTo(p, 235, h - 157.5);
  arcTo(p, 150, h - 65 - r, rx, r, 0, Math.PI / 2);     // right -> bottom
  lineTo(p, 0, h - 65);
  return [{ pts: p, closed: false }];
}

/* ------------------------------------------------------------------ U — w 320 */
function uStrokes(h) {
  const y = h - 160;
  const p = [[65, 0]];
  lineTo(p, 65, y);
  arcTo(p, 160, y, 95, 95, Math.PI, 0);                   // left -> bottom -> right
  lineTo(p, 255, 0);
  return [{ pts: p, closed: false }];
}

/* ------------------------------------------------------------------ N — w 320 */
function nStrokes(h) {
  const p = [[65, h]];
  lineTo(p, 65, 65);
  lineTo(p, 160, 65);                                     // sharp corner
  arcTo(p, 160, 160, 95, 95, -Math.PI / 2, 0);            // top -> right
  lineTo(p, 255, h);
  return [{ pts: p, closed: false }];
}

/* ------------------------------------------------------------------ D — w 330 */
function dStrokes(h) {
  const r = h > 500 ? 115 : Math.max(8, (h / 2 - 65) / 2);
  const p = [[65, 65]];
  lineTo(p, 150, 65);
  arcTo(p, 150, 65 + r, 115, r, -Math.PI / 2, 0);         // top -> right (x = 265)
  if (h > 500) lineTo(p, 265, h - 65 - r);
  arcTo(p, 150, h - 65 - r, 115, r, 0, Math.PI / 2);      // right -> bottom
  lineTo(p, 65, h - 65);
  return [{ pts: p, closed: true }];                      // sharp corners on the left
}

/* ------------------------------------------------------------------ O — w 500 */
function oStrokes(h) {
  const r = h > 500 ? 185 : Math.max(8, (h - 130) / 2);   // ry; rx stays 185 -> width 500
  const cx = 250, cyT = 65 + r, cyB = h - 65 - r;
  const straight = cyB > cyT + 0.5;
  const p = [[65, cyT]];
  arcTo(p, cx, cyT, 185, r, Math.PI, TAU);                // left -> top -> right
  if (straight) lineTo(p, 435, cyB);
  arcTo(p, cx, cyB, 185, r, 0, Math.PI);                  // right -> bottom -> left
  if (straight) lineTo(p, 65, cyT);
  return [{ pts: p, closed: true }];
}

/* ------------------------------------------------------------------ R — w 330 */
function rStrokes(h) {
  const m = h / 2;
  const r = h > 500 ? 92.5 : Math.max(8, (m - 65) / 2);
  const bowlB = m;                                        // bowl bottom centre-line
  const p1 = [[65, h]];
  lineTo(p1, 65, 65);
  lineTo(p1, 172.5, 65);
  arcTo(p1, 172.5, 65 + r, 92.5, r, -Math.PI / 2, 0);     // top -> right (x = 265)
  if (bowlB - r > 65 + r + 0.5) lineTo(p1, 265, bowlB - r); // bowl becomes a stadium
  arcTo(p1, 172.5, bowlB - r, 92.5, r, 0, Math.PI / 2);   // right -> bottom
  lineTo(p1, 65, bowlB);
  const p2 = [[172.5, bowlB]];                            // leg
  lineTo(p2, 180, bowlB);
  arcTo(p2, 180, bowlB + 85, 85, 85, -Math.PI / 2, 0);
  lineTo(p2, 265, h);
  return [{ pts: p1, closed: false }, { pts: p2, closed: false }];
}

/* ------------------------------------------------------------------ H — w 320 */
function hStrokes(h) {
  const m = h / 2;
  return [
    { pts: [[65, 0], [65, h]], closed: false },
    { pts: [[255, 0], [255, h]], closed: false },
    { pts: [[65, m], [255, m]], closed: false }
  ];
}

/* ------------------------------------------------------------------ Y — w 320 */
function yStrokes(h) {
  const k = Math.max(24, 130 + (h - 500) / 2);
  const p1 = [[65, 0]];
  lineTo(p1, 65, k);
  arcTo(p1, 160, k, 95, 95, Math.PI, 0);                  // left -> bottom -> right
  lineTo(p1, 255, 0);
  const p2 = [[160, k + 95], [160, h]];                   // stem
  return [{ pts: p1, closed: false }, { pts: p2, closed: false }];
}

/* ------------------------------------------------------------------ T — w 300 */
function tStrokes(h) {
  return [
    { pts: [[0, 65], [300, 65]], closed: false },
    { pts: [[150, 65], [150, h]], closed: false }
  ];
}

/* ------------------------------------------------------------------ M — w 490 */
function mStrokes(h) {
  const p1 = [[65, h]];
  lineTo(p1, 65, 65);
  lineTo(p1, 345, 65);
  arcTo(p1, 345, 145, 80, 80, -Math.PI / 2, 0);           // top -> right (x = 425)
  lineTo(p1, 425, h);
  const p2 = [[165, 65]];                                 // centre stem, rounded shoulder
  arcTo(p2, 165, 145, 80, 80, -Math.PI / 2, 0);           // top -> right (x = 245)
  lineTo(p2, 245, h);
  return [{ pts: p1, closed: false }, { pts: p2, closed: false }];
}

/* ------------------------------------------------------------------ A — w 320 */
function aStrokes(h) {
  const p1 = [[65, h]];
  lineTo(p1, 130, 65);                                    // flat apex, outer top edge y = 0
  lineTo(p1, 190, 65);
  lineTo(p1, 255, h);
  const cy = h * 0.62;                                    // crossbar
  const dx = 65 * (h - cy) / (h - 65);
  const p2 = [[65 + dx, cy], [255 - dx, cy]];
  return [{ pts: p1, closed: false }, { pts: p2, closed: false }];
}

/* ------------------------------------------------------------------ E — w 300 */
function eStrokes(h) {
  const m = h / 2;
  return [
    { pts: [[65, 0], [65, h]], closed: false },
    { pts: [[65, 65], [300, 65]], closed: false },
    { pts: [[65, m], [250, m]], closed: false },
    { pts: [[65, h - 65], [300, h - 65]], closed: false }
  ];
}

/* ------------------------------------------------------------------ F — w 280 */
function fStrokes(h) {
  const m = h / 2;
  return [
    { pts: [[65, 0], [65, h]], closed: false },
    { pts: [[65, 65], [280, 65]], closed: false },
    { pts: [[65, m], [240, m]], closed: false }
  ];
}

const BUILD = {
  S: sStrokes, U: uStrokes, N: nStrokes, D: dStrokes, O: oStrokes, R: rStrokes,
  H: hStrokes, Y: yStrokes, T: tStrokes, M: mStrokes, A: aStrokes, E: eStrokes, F: fStrokes
};

/** centre-lines of one glyph: [{pts:[[x,y],...], closed}] in a letterWidth x h box */
export function letterStrokes(ch, h) {
  const build = BUILD[ch];
  if (!build) return [];
  const hh = Math.max(MIN_H, +h || 500);
  return build(hh);
}

/* ------------------------------------------------------------------ Path2D cache */
const HAS_PATH2D = typeof Path2D === 'function';
const _cache = new Map();
const CACHE_MAX = 512;

function entry(ch, h) {
  h = Math.round(h * 4) / 4;                                // the cached path must not depend on who asked first
  const key = ch + '|' + h;
  let e = _cache.get(key);
  if (e !== undefined) return e;
  const strokes = letterStrokes(ch, h);
  let path = null;
  if (HAS_PATH2D && strokes.length) {
    path = new Path2D();
    for (let s = 0; s < strokes.length; s++) {
      const pts = strokes[s].pts;
      path.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1]);
      if (strokes[s].closed) path.closePath();
    }
  }
  e = { path, strokes };
  if (_cache.size >= CACHE_MAX) _cache.clear();           // hard bound, no unbounded growth
  _cache.set(key, e);
  return e;
}

function resolveWidths(n, widths) {
  if (Array.isArray(widths) && widths.length) {
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = widths[Math.min(i, widths.length - 1)];
    return out;
  }
  if (n === DEFAULT_WIDTHS.length) return DEFAULT_WIDTHS;
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = n === 1 ? STROKE : STROKE + (6 - STROKE) * (i / (n - 1));
  return out;
}

/**
 * drawLetter(ctx, ch, h, colors, {widths})
 * Draws at the current transform, origin = top-left of the glyph box.
 * colors = [outermost, next, ..., innermost]; every stroke of the glyph lives in ONE Path2D
 * and is stroked once per colour with a decreasing lineWidth, so junctions merge cleanly.
 */
export function drawLetter(ctx, ch, h, colors, opts) {
  if (typeof colors === 'string') colors = [colors];
  if (!colors || !colors.length || !BUILD[ch]) return;
  const hh = Math.max(MIN_H, +h || 500);
  const e = entry(ch, hh);
  if (!e.strokes.length) return;
  const widths = resolveWidths(colors.length, opts && opts.widths);

  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 8;
  for (let i = 0; i < colors.length; i++) {
    const w = widths[i];
    if (!(w > 0)) continue;
    ctx.lineWidth = w;
    ctx.strokeStyle = colors[i];
    if (e.path) {
      ctx.stroke(e.path);
    } else {
      ctx.beginPath();
      for (let s = 0; s < e.strokes.length; s++) {
        const pts = e.strokes[s].pts;
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
        if (e.strokes[s].closed) ctx.closePath();
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}
