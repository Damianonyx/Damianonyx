// src/instruments.js — baked instrument art + hand-built music glyphs for THE ART OF SOUND.
// Everything here is a pure function of its arguments: the seven illustrations are rendered
// once into offscreen canvases (1.5x supersampled) and every note is deterministic geometry,
// so any scene can read them at any t, in any order, any number of times.
import { layer } from './kit.js';

import * as guitarArt   from './art/guitar.js';
import * as saxArt      from './art/sax.js';
import * as trumpetArt  from './art/trumpet.js';
import * as violinArt   from './art/violin.js';
import * as synthArt    from './art/synth.js';
import * as drumsArt    from './art/drums.js';
import * as micArt      from './art/mic.js';
import { GUITAR }       from './art/guitar.js';

export { GUITAR };

/* ------------------------------------------------------------------ sources */
// Tolerate either named exports or a default-exported art object.
const asArt = (m) => (m && typeof m.draw === 'function' ? m : (m && m.default) || m);

const SOURCES = [
  asArt(guitarArt), asArt(saxArt), asArt(trumpetArt), asArt(violinArt),
  asArt(synthArt),  asArt(drumsArt), asArt(micArt)
];

/* ------------------------------------------------------------------ baking */
const SS = 1.5;                       // supersample factor for the flat illustrations

// Stable array: entries exist before init(), canvases are filled in by initInstruments().
export const INSTRUMENTS = SOURCES.map((a) => ({
  id: a.id, w: Math.max(1, a.w | 0), h: Math.max(1, a.h | 0), canvas: null
}));
const BY_ID = new Map(INSTRUMENTS.map((e, i) => [e.id, i]));

function bake(i) {
  const a = SOURCES[i], e = INSTRUMENTS[i];
  if (!a || typeof a.draw !== 'function') {
    console.error('[instruments] missing art module for "' + e.id + '"');
    return;
  }
  const w = Math.max(1, a.w | 0), h = Math.max(1, a.h | 0);
  e.w = w; e.h = h;
  e.canvas = layer(w * SS, h * SS, (ctx) => {
    ctx.scale(SS, SS);                       // art draws in its own w x h box, origin top-left
    try {
      a.draw(ctx);
    } catch (err) {
      // one broken illustration must never stop the film
      console.error('[instruments] draw() failed for "' + e.id + '":', err);
    }
  });
}

/** Render every instrument once. Idempotent. Returns INSTRUMENTS. */
export function initInstruments() {
  for (let i = 0; i < INSTRUMENTS.length; i++) {
    try { bake(i); }
    catch (err) { console.error('[instruments] bake failed for "' + INSTRUMENTS[i].id + '":', err); }
  }
  return INSTRUMENTS;
}

/** instrument('sax') -> { id, w, h, canvas } (bakes lazily if init was skipped). */
export function instrument(id) {
  const i = BY_ID.get(id);
  if (i === undefined) return null;
  if (!INSTRUMENTS[i].canvas) {
    try { bake(i); } catch (err) { console.error('[instruments] lazy bake failed for "' + id + '":', err); }
  }
  return INSTRUMENTS[i];
}

/** Convenience: blit a baked instrument centred on (x,y). opts {w,h,rot,sx,sy,alpha}. */
export function drawInstrument(ctx, id, x, y, opts) {
  const e = instrument(id);
  if (!e || !e.canvas) return;
  const o = opts || {};
  const w = o.w || e.w, h = o.h || e.h;
  ctx.save();
  ctx.translate(x, y);
  if (o.rot) ctx.rotate(o.rot);
  if (o.sx !== undefined || o.sy !== undefined) {
    ctx.scale(o.sx === undefined ? 1 : o.sx, o.sy === undefined ? 1 : o.sy);
  }
  if (o.alpha !== undefined && o.alpha < 1) ctx.globalAlpha *= Math.max(0, o.alpha);
  ctx.drawImage(e.canvas, -w / 2, -h / 2, w, h);
  ctx.restore();
}

/* ================================================================== notes */
// All glyphs are authored in a small local space, then normalised so that the drawn
// result is exactly `size` px tall and centred on (x,y).
const TAU = Math.PI * 2;
const HEAD_RX = 0.118, HEAD_RY = 0.084, HEAD_TILT = -0.36;   // up-stem head, right side up
const STEM_W = 0.030;
// half-extents of the tilted head ellipse (for exact bounding boxes)
const HEAD_HX = Math.hypot(HEAD_RX * Math.cos(HEAD_TILT), HEAD_RY * Math.sin(HEAD_TILT));
const HEAD_HY = Math.hypot(HEAD_RX * Math.sin(HEAD_TILT), HEAD_RY * Math.cos(HEAD_TILT));
const HEAD_DX = 0.107;                                       // stem offset from head centre

function noteHead(ctx, x, y, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, HEAD_RX, HEAD_RY, HEAD_TILT, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function noteStem(ctx, x, yTop, yBot, w, fill) {
  const h = w / 2;
  ctx.beginPath();
  ctx.moveTo(x - h, yBot);
  ctx.lineTo(x - h, yTop + h);
  ctx.arc(x, yTop + h, h, Math.PI, 0);        // round cap over the top
  ctx.lineTo(x + h, yBot);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

// Eighth flag: a curved blade, thick at the stem, sharp at the tip.
function noteFlag(ctx, x, fill) {
  ctx.beginPath();
  ctx.moveTo(x, -0.500);
  ctx.bezierCurveTo(x + 0.140, -0.475, x + 0.235, -0.375, x + 0.250, -0.240);
  ctx.bezierCurveTo(x + 0.255, -0.190, x + 0.250, -0.150, x + 0.235, -0.115);
  ctx.bezierCurveTo(x + 0.195, -0.200, x + 0.115, -0.290, x, -0.335);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/* ------------------------------------------------------------------ glyph builders */
function glyphQuarter() {
  const hx = -0.055, hy = 0.40, sx = hx + HEAD_DX;
  return {
    box: [hx - HEAD_HX, -0.50, Math.max(sx + STEM_W / 2, hx + HEAD_HX), hy + HEAD_HY],
    draw(c, f) {
      noteStem(c, sx, -0.50, hy + 0.04, STEM_W, f);
      noteHead(c, hx, hy, f);
    }
  };
}

function glyphEighth() {
  const g = glyphQuarter();
  const sx = -0.055 + HEAD_DX;
  return {
    box: [g.box[0], g.box[1], Math.max(g.box[2], sx + 0.258), g.box[3]],
    draw(c, f) {
      g.draw(c, f);
      noteFlag(c, sx, f);
    }
  };
}

function glyphBeamed() {
  const a = [-0.30, 0.40], b = [0.16, 0.30];        // second note a step higher
  const s1 = a[0] + HEAD_DX, s2 = b[0] + HEAD_DX;
  const t1 = -0.44, t2 = -0.52, bw = 0.105;         // slanted single beam
  return {
    box: [a[0] - HEAD_HX, t2, Math.max(s2 + STEM_W / 2, b[0] + HEAD_HX), a[1] + HEAD_HY],
    draw(c, f) {
      noteStem(c, s1, t1, a[1] + 0.04, STEM_W, f);
      noteStem(c, s2, t2, b[1] + 0.04, STEM_W, f);
      c.beginPath();
      c.moveTo(s1, t1); c.lineTo(s2, t2); c.lineTo(s2, t2 + bw); c.lineTo(s1, t1 + bw);
      c.closePath();
      c.fillStyle = f; c.fill();
      noteHead(c, a[0], a[1], f);
      noteHead(c, b[0], b[1], f);
    }
  };
}

/* ------------------------------------------------------------------ treble clef */
// Centre-line authored in "staff spaces" (y down, G line at y = 0), then normalised to
// height 1 and emitted as an SVG path. One continuous stroke: tail ball -> spine ->
// top hook -> upper bowl -> right shoulder -> inward spiral around the G line.
const CLEF_ANCHORS = [
  // tail ball and spine, drawn bottom to top
  [-0.62, 1.46], [-0.36, 1.58], [-0.04, 1.38], [0.10, 0.98],
  [0.12, 0.48], [0.10, 0.00], [0.06, -0.55], [0.06, -1.10],
  [0.10, -1.70], [0.16, -2.30], [0.24, -2.90], [0.30, -3.35],
  // top hook, curling over to the left
  [0.24, -3.72], [0.02, -3.92], [-0.26, -3.84], [-0.46, -3.56], [-0.54, -3.16],
  // upper bowl: down the left, then a long sweep to the right
  [-0.72, -2.78], [-0.86, -2.34], [-0.84, -2.02], [-0.62, -1.82],
  [-0.26, -1.76], [0.18, -1.75], [0.56, -1.76], [0.84, -1.70],
  // right shoulder, dropping into the spiral
  [0.98, -1.48], [1.02, -1.05], [1.03, -0.60], [1.02, -0.38]
];
const CLEF_SPIRAL = { cx: -0.06, cy: -0.12, r0: 1.06, r1: 0.15, turns: 2.55, n: 82 };
const CLEF_BALL_R = 0.26;
const CLEF_STROKE = 0.17;

const rnd4 = (v) => String(Math.round(v * 1e4) / 1e4);

// Catmull-Rom through the points, emitted as cubic Beziers (affine transform applied
// to the control points, which is exact for scale + translate).
function splinePath(pts, tf) {
  const n = pts.length;
  const at = (i) => pts[i < 0 ? 0 : i > n - 1 ? n - 1 : i];
  let d = 'M' + rnd4(tf(at(0))[0]) + ' ' + rnd4(tf(at(0))[1]);
  for (let i = 0; i < n - 1; i++) {
    const a = at(i - 1), b = at(i), c = at(i + 1), e = at(i + 2);
    const c1 = tf([b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6]);
    const c2 = tf([c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6]);
    const p = tf(c);
    d += 'C' + rnd4(c1[0]) + ' ' + rnd4(c1[1]) + ' ' + rnd4(c2[0]) + ' ' + rnd4(c2[1]) + ' ' + rnd4(p[0]) + ' ' + rnd4(p[1]);
  }
  return d;
}

function buildClef() {
  const pts = CLEF_ANCHORS.slice();
  const S = CLEF_SPIRAL;
  for (let i = 0; i <= S.n; i++) {
    const u = i / S.n;
    const a = TAU * S.turns * u;                       // clockwise on screen
    const r = S.r0 + (S.r1 - S.r0) * Math.pow(u, 1.5); // near-circular outer loop, tight core
    pts.push([S.cx + Math.cos(a) * r, S.cy + Math.sin(a) * r]);
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  // the tail ball and the round caps are part of the visible silhouette
  x0 = Math.min(x0, pts[0][0] - CLEF_BALL_R); x1 = Math.max(x1, pts[0][0] + CLEF_BALL_R);
  y0 = Math.min(y0, pts[0][1] - CLEF_BALL_R); y1 = Math.max(y1, pts[0][1] + CLEF_BALL_R);
  const pad = CLEF_STROKE / 2;
  x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;

  const s = 1 / (y1 - y0);                             // normalise: height == 1
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const tf = (p) => [(p[0] - mx) * s, (p[1] - my) * s];
  return {
    d: splinePath(pts, tf),
    ball: tf(pts[0]),
    br: CLEF_BALL_R * s,
    lw: CLEF_STROKE * s,
    w: (x1 - x0) * s
  };
}

const CLEF = buildClef();
const CLEF_PATH = (typeof Path2D !== 'undefined') ? new Path2D(CLEF.d) : null;

function glyphClef() {
  return {
    box: [-CLEF.w / 2, -0.5, CLEF.w / 2, 0.5],
    draw(c, f) {
      if (!CLEF_PATH) return;
      c.lineWidth = CLEF.lw;
      c.strokeStyle = f;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.stroke(CLEF_PATH);
      c.beginPath();
      c.arc(CLEF.ball[0], CLEF.ball[1], CLEF.br, 0, TAU);
      c.fillStyle = f;
      c.fill();
    }
  };
}

const GLYPHS = [glyphQuarter(), glyphEighth(), glyphBeamed(), glyphClef()];

/**
 * noteShape(ctx, x, y, size, kind, fill, rot)
 *   kind 0 quarter · 1 eighth (curved flag) · 2 beamed eighth pair · 3 treble clef
 *   size = total glyph height in px, centred on (x,y); rot in radians.
 */
export function noteShape(ctx, x, y, size, kind, fill, rot) {
  if (!(size > 0)) return;
  const k = ((kind | 0) % GLYPHS.length + GLYPHS.length) % GLYPHS.length;
  const g = GLYPHS[k];
  const b = g.box;
  const s = size / (b[3] - b[1]);
  const f = fill || '#fff6e4';
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.scale(s, s);
  ctx.translate(-(b[0] + b[2]) / 2, -(b[1] + b[3]) / 2);
  g.draw(ctx, f);
  ctx.restore();
}
