// src/kit.js — shared math, colour, drawing and baked-track utilities for THE ART OF SOUND.
// Everything here is a pure function of its arguments: no Date, no Math.random, no frame state.
import { gsap } from 'gsap';

/* ------------------------------------------------------------------ stage */
export const W = 1920, H = 1080, CX = 960, CY = 540;
export const TAU = Math.PI * 2;
export const BEAT = 0.5;            // 120 bpm
export const BAR = 2.0;             // four beats

export const C = {
  night:  '#0d0620', ink:    '#160a2e', purple: '#2a1259', violet: '#5b2fc0', lilac:  '#a78bf0',
  blue:   '#1f5cff', sky:    '#5fb0ff', ice:    '#cfe6ff',
  steel:  '#7d879b', silver: '#c3cad6', chrome: '#eef1f6',
  ivory:  '#f6ead2', cream:  '#fff6e4', sand:   '#d8c39b'
};

/* ------------------------------------------------------------------ math */
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, k) => a + (b - a) * k;
export const inv = (a, b, v) => (v - a) / (b - a);                 // unclamped inverse lerp
export const remap = (v, a, b, c, d, clampIt = false) => {
  const k = (v - a) / (b - a);
  return clampIt ? c + (d - c) * clamp(k) : c + (d - c) * k;
};
/** smoothstep. smooth(a,b,x) or smooth(x) -> 0..1 */
export function smooth(a, b, x) {
  if (x === undefined) { x = a; a = 0; b = 1; }
  if (a === b) return x >= b ? 1 : 0;
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
}
const sq = (v) => v * v;

/* ------------------------------------------------------------------ colour */
// sRGB <-> linear LUTs: cheap, deterministic "linear-ish" mixing.
const S2L = new Float32Array(256);
const L2S = new Uint8Array(1024);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  S2L[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
for (let i = 0; i < 1024; i++) {
  const c = i / 1023;
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  L2S[i] = Math.max(0, Math.min(255, Math.round(v * 255)));
}
const lin2 = (x) => L2S[x <= 0 ? 0 : x >= 1 ? 1023 : (x * 1023) | 0];

const _parse = new Map();
function parseColor(c) {
  if (typeof c !== 'string') return null;
  const hit = _parse.get(c);
  if (hit) return hit;
  let r = 0, g = 0, b = 0;
  const s = c.trim();
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    else if (h.length === 4) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
    const n = parseInt(h.slice(0, 6), 16);
    if (!Number.isNaN(n)) { r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255; }
  } else {
    const m = /rgba?\(([^)]+)\)/i.exec(s);
    if (m) {
      const p = m[1].split(/[,\s\/]+/).filter(Boolean);
      r = +p[0] | 0; g = +p[1] | 0; b = +p[2] | 0;
    }
  }
  const v = [r, g, b];
  if (_parse.size > 4096) _parse.clear();
  _parse.set(c, v);
  return v;
}
/** mix two '#rrggbb' / 'rgb()' colours in linear light -> 'rgb(r,g,b)' */
export function mix(a, b, k) {
  const A = parseColor(a), B = parseColor(b);
  if (!A || !B) return a;
  k = clamp(k);
  if (k === 0) return 'rgb(' + A[0] + ',' + A[1] + ',' + A[2] + ')';
  if (k === 1) return 'rgb(' + B[0] + ',' + B[1] + ',' + B[2] + ')';
  return 'rgb(' + lin2(lerp(S2L[A[0]], S2L[B[0]], k)) + ',' +
                 lin2(lerp(S2L[A[1]], S2L[B[1]], k)) + ',' +
                 lin2(lerp(S2L[A[2]], S2L[B[2]], k)) + ')';
}
export const lerpColor = mix;
const _alpha = new Map();
/** alpha(c,a) -> 'rgba(r,g,b,a)' (cached) */
export function alpha(c, a) {
  const A = parseColor(c);
  if (!A) return c;
  a = clamp(+a || 0);
  const key = c + '|' + a.toFixed(3);
  let s = _alpha.get(key);
  if (s === undefined) {
    s = 'rgba(' + A[0] + ',' + A[1] + ',' + A[2] + ',' + a.toFixed(3) + ')';
    if (_alpha.size > 8192) _alpha.clear();
    _alpha.set(key, s);
  }
  return s;
}

/* ------------------------------------------------------------------ deterministic noise */
/** mulberry32 */
export function rng(seed = 1) {
  let a = (seed >>> 0) || 1;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** hash(n) -> 0..1, stable for ints and floats */
export function hash(n) {
  let x = +n || 0;
  const ip = Math.floor(x);
  const fp = Math.round((x - ip) * 1e6) | 0;
  let h = (ip ^ Math.imul(fp, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** smooth value noise, -1..1 */
export function noise1(x, seed = 0) {
  const xi = Math.floor(x), f = x - xi;
  const u = f * f * (3 - 2 * f);
  const o = seed * 131.713;
  return lerp(hash(xi + o), hash(xi + 1 + o), u) * 2 - 1;
}

/* ------------------------------------------------------------------ easing / time */
const _ease = new Map();
export function ease(name = 'power2.out') {
  if (typeof name === 'function') return name;
  let e = _ease.get(name);
  if (!e) {
    try { e = gsap.parseEase(name); } catch (_) { e = null; }
    if (!e) e = gsap.parseEase('power2.out');
    _ease.set(name, e);
  }
  return e;
}
/** seg(t,a,b,easeName) -> eased 0..1 progress of t between a and b */
export function seg(t, a, b, name = 'none') {
  if (b === a) return t >= b ? 1 : 0;
  const k = (t - a) / (b - a);
  if (k <= 0) return 0;
  if (k >= 1) return 1;
  return ease(name)(k);
}
/** beat(t,decay) -> 1 at a beat, exp decay to 0 at the next one */
export const beat = (t, decay = 7) => {
  const p = t - Math.floor(t / BEAT) * BEAT;
  return Math.exp(-decay * (p < 0 ? p + BEAT : p));
};
export const beatN = (t) => Math.floor(t / BEAT);
export const bars = (t) => t / BAR;

/* ------------------------------------------------------------------ fake FFT, locked to the grid */
// amplitude patterns (index = step index inside the grid)
const KICK_AMP = (i) => (i % 4 === 0 ? 1 : 0.82);                       // every beat, accent on 1
const MID_AMP = (i) => {                                                // eighths, snare on 2 & 4
  if ((i & 1) === 0) { const b = i >> 1; return (b % 4 === 1 || b % 4 === 3) ? 1 : 0.42; }
  return 0.45 + 0.35 * hash(i * 1.37);
};
const HI_AMP = (i) => {                                                 // sixteenths, 1 s pattern
  const s = i & 7;
  if (s === 0) return 1;
  if ((i & 1) === 0) return 0.55;
  return hash(i * 2.11) > 0.42 ? 0.34 : 0;
};
/** last triggering step at or before t, with its accent; attack then exponential release */
function pulseAt(t, period, ampFn, len, release, attack) {
  const idx = Math.floor(t / period + 1e-7);
  let j = idx, amp = 0;
  for (let k = 0; k < len; k++) {
    const a = ampFn(idx - k);
    if (a > 0) { j = idx - k; amp = a; break; }
  }
  if (amp <= 0) return 0;
  const dt = t - j * period;
  return amp * (dt < attack ? dt / attack : Math.exp(-release * (dt - attack)));
}
/** spectrum(i,n,t) -> 0..1. Kick lows, snare mids, hats highs; per-band noise keeps neighbours distinct. */
export function spectrum(i, n, t) {
  const u = n > 1 ? i / (n - 1) : 0;
  const wk = Math.pow(clamp(1 - u / 0.30), 1.5);
  const wm = clamp(1 - Math.abs(u - 0.40) / 0.45);
  const wh = Math.pow(smooth(0.42, 0.92, u), 1.3);
  const kick = pulseAt(t, 0.5, KICK_AMP, 1, 9, 0.020);
  const mid = pulseAt(t, 0.25, MID_AMP, 1, 13, 0.025);
  const hi = pulseAt(t, 0.125, HI_AMP, 8, 20, 0.015);
  const band = 0.55 + 0.45 * (0.5 + 0.5 * noise1(u * 6.7 + t * 0.25, 11));
  const drift = 0.5 + 0.5 * noise1(u * 3.1 - t * 0.12, 47);
  const shape = 0.30 + 0.70 * Math.exp(-u * 1.15)
              + 0.22 * Math.exp(-sq((u - 0.60) / 0.16)) + 0.10 * drift;
  let v = (kick * wk + mid * wm * 0.85 + hi * wh * 0.62) * band * shape;
  v += 0.05 + 0.09 * (0.5 + 0.5 * noise1(u * 9.3 + t * 0.5, 29));
  return clamp(v);
}

/* ------------------------------------------------------------------ offscreen art */
export function layer(w, h, fn) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d');
  fn(ctx, c.width, c.height);
  return c;
}

/* ------------------------------------------------------------------ drawing helpers (ctx first) */
export function circle(ctx, x, y, r, fill) {
  if (r <= 0) return;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  if (fill !== undefined && fill !== null) { ctx.fillStyle = fill; ctx.fill(); }
}
export function ring(ctx, x, y, r, lineWidth, stroke) {
  if (r <= 0) return;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}
export function arcBand(ctx, x, y, rInner, rOuter, a0, a1, fill) {
  const ri = Math.max(0, rInner), ro = Math.max(0, rOuter);
  if (ro <= 0 || ro <= ri) return;
  ctx.beginPath();
  ctx.arc(x, y, ro, a0, a1);
  ctx.arc(x, y, ri, a1, a0, true);
  ctx.closePath();
  if (fill !== undefined && fill !== null) { ctx.fillStyle = fill; ctx.fill(); }
}
/** four-pointed sparkle with concave sides */
export function star4(ctx, x, y, r, fill, pinch = 0.18, rot = 0) {
  if (r <= 0) return;
  const tx = [0, 0, 0, 0], ty = [0, 0, 0, 0], cx = [0, 0, 0, 0], cy = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) {
    const a = rot + k * Math.PI / 2, b = a + Math.PI / 4;
    tx[k] = x + Math.cos(a) * r; ty[k] = y + Math.sin(a) * r;
    cx[k] = x + Math.cos(b) * r * pinch; cy[k] = y + Math.sin(b) * r * pinch;
  }
  ctx.beginPath();
  ctx.moveTo(tx[0], ty[0]);
  for (let k = 0; k < 4; k++) {
    const n = (k + 1) & 3;
    ctx.quadraticCurveTo(cx[k], cy[k], tx[n], ty[n]);
  }
  ctx.closePath();
  if (fill !== undefined && fill !== null) { ctx.fillStyle = fill; ctx.fill(); }
}
export function poly(ctx, points, fill) {
  if (!points || points.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  if (fill !== undefined && fill !== null) { ctx.fillStyle = fill; ctx.fill(); }
}
/** dot screen on a rotated grid; rFn(u,v) -> radius in stage units */
export function halftone(ctx, x, y, w, h, step, rFn, fill, angle = 0.4) {
  if (step <= 0 || w <= 0 || h <= 0) return;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(angle);
  const n = Math.ceil(Math.hypot(w, h) / 2 / step) + 1;
  ctx.fillStyle = fill;
  for (let j = -n; j <= n; j++) {
    const py = j * step;
    for (let i = -n; i <= n; i++) {
      const px = i * step;
      const qx = px * ca + py * sa, qy = -px * sa + py * ca;   // back to unrotated rect space
      const u = (qx + w / 2) / w, v = (qy + h / 2) / h;
      if (u < -0.02 || u > 1.02 || v < -0.02 || v > 1.02) continue;
      const r = rFn(u, v);
      if (!(r > 0.05)) continue;
      ctx.beginPath(); ctx.arc(px, py, r, 0, TAU); ctx.fill();
    }
  }
  ctx.restore();
}
/** rounded-rect path only (no fill / stroke) */
export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(+r || 0, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (rr < 0.5) { ctx.rect(x, y, w, h); return; }
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y); ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr); ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h); ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr); ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}
/** letters set around a circle, each rotated to the tangent */
export function arcText(ctx, str, x, y, r, startAngle, opts = {}) {
  const { font = '700 40px sans-serif', fill = C.cream, spacing = 0, inward = false, baseline = 'alphabetic' } = opts;
  if (r <= 0) return startAngle;
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = fill;
  ctx.textAlign = 'center';
  ctx.textBaseline = baseline;
  const dir = inward ? -1 : 1;
  let a = startAngle;
  for (const ch of String(str)) {
    const w = ctx.measureText(ch).width;
    const step = (w + spacing) / r;
    const mid = a + dir * step * 0.5;
    if (ch !== ' ') {
      ctx.save();
      ctx.translate(x + Math.cos(mid) * r, y + Math.sin(mid) * r);
      ctx.rotate(mid + (inward ? -Math.PI / 2 : Math.PI / 2));
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    }
    a += dir * step;
  }
  ctx.restore();
  return a;
}

/* ------------------------------------------------------------------ geometry */
/** interpolated polygon, a and b must have equal length */
export function polyMorph(a, b, k) {
  const n = Math.min(a.length, b.length);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const p = a[i], q = b[i];
    out[i] = [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  }
  return out;
}
const _pathEl = (typeof document !== 'undefined')
  ? document.createElementNS('http://www.w3.org/2000/svg', 'path') : null;
const _samples = new Map();
/** n points evenly spaced by arc length along an SVG path string (cached by d+n) */
export function samplePath(d, n) {
  const key = d + '|' + n;
  const hit = _samples.get(key);
  if (hit) return hit;
  const out = new Array(n);
  if (_pathEl && n > 0) {
    _pathEl.setAttribute('d', d);
    const L = _pathEl.getTotalLength();
    for (let i = 0; i < n; i++) {
      const p = _pathEl.getPointAtLength(n === 1 ? 0 : L * i / (n - 1));
      out[i] = [p.x, p.y];
    }
  } else if (n > 0) {
    out[0] = [0, 0];
  }
  if (_samples.size > 256) _samples.clear();
  _samples.set(key, out);
  return out;
}
/** rotate (and optionally reverse) b so its start index best matches a */
export function alignPoly(a, b) {
  const n = a.length;
  if (n < 2 || b.length !== n) return b.slice();
  let best = Infinity, bestS = 0, bestR = false;
  for (let rev = 0; rev < 2; rev++) {
    for (let s = 0; s < n; s++) {
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + s) % n;
        const q = rev ? b[n - 1 - j] : b[j];
        const dx = a[i][0] - q[0], dy = a[i][1] - q[1];
        sum += dx * dx + dy * dy;
        if (sum >= best) break;
      }
      if (sum < best) { best = sum; bestS = s; bestR = !!rev; }
    }
  }
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + bestS) % n;
    out[i] = bestR ? b[n - 1 - j] : b[j];
  }
  return out;
}

/* ------------------------------------------------------------------ baked tracks */
const _tracks = new Map();
/** internal: called by timeline.js once the master timeline has been baked */
export function bakeInto(name, props, data, rate, count) {
  const clean = [];
  for (const p of props) if (data[p] && data[p].length) clean.push(p);
  const n = clean.length ? data[clean[0]].length : 0;
  _tracks.set(name, { props: clean, data, rate: rate || 1, count, n });
}
export function clearTracks() { _tracks.clear(); }
export function hasTrack(name) { return _tracks.has(name); }
export function trackNames() { return [..._tracks.keys()]; }
/** at(name,t) -> fresh {prop:value}, linear interpolation, clamped at both ends */
export function at(name, t) {
  const tr = _tracks.get(name);
  if (!tr) {
    const keys = [..._tracks.keys()];
    throw new Error('[kit] at(): unknown track "' + name + '". Known tracks: ' +
      (keys.length ? keys.slice(0, 16).join(', ') + (keys.length > 16 ? ', …' : '') : '(none baked yet)'));
  }
  const n = tr.n;
  const out = {};
  if (!n) return out;
  let x = (+t || 0) * tr.rate;
  if (!(x > 0)) x = 0;
  const last = n - 1;
  if (x > last) x = last;
  const i0 = x | 0, i1 = i0 < last ? i0 + 1 : last, f = x - i0;
  const props = tr.props, data = tr.data;
  for (let k = 0; k < props.length; k++) {
    const p = props[k], arr = data[p];
    out[p] = f === 0 ? arr[i0] : arr[i0] + (arr[i1] - arr[i0]) * f;
  }
  return out;
}
