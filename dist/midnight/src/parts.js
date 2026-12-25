import { rng, clamp, lerp, Kit } from './util.js';

const PI = Math.PI;
const TAU = PI * 2;

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function seedOf(...ns) {
  let h = 2166136261;
  for (let i = 0; i < ns.length; i++) {
    h ^= (Math.floor(ns[i] * 997) & 0xffff) + i * 31;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1;
}

function rect(name) {
  const r = Kit.atlas && Kit.atlas.rects;
  return (r && r[name]) || { u0: 0, v0: 0, u1: 1, v1: 1, aspect: 1, avg: [1, 1, 1] };
}
function aspect(name) {
  const a = rect(name).aspect;
  return (a && a > 0.01) ? a : 1;
}
function normAvg(name, warm = 0) {
  const a = rect(name).avg || [1, 1, 1];
  const m = Math.max(a[0], a[1], a[2], 1e-4);
  let r = a[0] / m, g = a[1] / m, b = a[2] / m;
  if (warm > 0) {
    r = lerp(r, 1.0, warm); g = lerp(g, 0.60, warm); b = lerp(b, 0.32, warm);
  }
  return [r, g, b];
}
// 30/31 are the sign-atlas layers; some Kits only accept layer names.
function atlasSurf(k, lit, tint, opts) {
  try { k.surf(lit ? 31 : 30, tint, opts); }
  catch (e) { k.surf('cloth', tint, opts); }
}
function light(ctx, k, x, y, z, color, power, o = {}) {
  const p = k.toWorld(x, y, z);
  const e = {
    pos: [p.x, p.y, p.z], color, power,
    size: o.size === undefined ? 0.2 : o.size,
    key: o.key || 0, flick: o.flick || 0
  };
  if (o.dir) {
    const d = k.dirToWorld(o.dir[0], o.dir[1], o.dir[2]);
    e.dir = [d.x, d.y, d.z];
  }
  if (o.from !== undefined) e.from = o.from;
  if (o.to !== undefined) e.to = o.to;
  ctx.rig.add(e);
}

/* ------------------------------------------------------------------ */
/* wall / body                                                         */
/* ------------------------------------------------------------------ */

export function wall(k, w, y0, y1, holes = [], opts = {}) {
  const o = Object.assign({ surf: 'concrete', tint: '#ffffff', thick: 0.22, wet: 0.5, scale: 1 }, opts);
  k.surf(o.surf, o.tint, { wet: o.wet, scale: o.scale });
  const hw = w * 0.5;
  const xs = [-hw, hw];
  const hs = [];
  for (let i = 0; i < holes.length; i++) {
    const h = holes[i];
    const x0 = clamp(h.x - h.w * 0.5, -hw, hw);
    const x1 = clamp(h.x + h.w * 0.5, -hw, hw);
    const ya = clamp(h.y, y0, y1);
    const yb = clamp(h.y + h.h, y0, y1);
    if (x1 - x0 < 1e-3 || yb - ya < 1e-3) continue;
    hs.push({ x0, x1, y0: ya, y1: yb });
    xs.push(x0, x1);
  }
  xs.sort((a, b) => a - b);
  const ux = [];
  for (let i = 0; i < xs.length; i++) {
    if (!ux.length || xs[i] - ux[ux.length - 1] > 1e-3) ux.push(xs[i]);
  }
  // vertical strips between hole edges, then stacked segments inside each strip
  for (let i = 0; i < ux.length - 1; i++) {
    const xa = ux[i], xb = ux[i + 1];
    if (xb - xa < 1e-3) continue;
    const xm = (xa + xb) * 0.5;
    const cut = [];
    for (let j = 0; j < hs.length; j++) {
      const h = hs[j];
      if (h.x0 < xm && h.x1 > xm) cut.push(h);
    }
    cut.sort((a, b) => a.y0 - b.y0);
    let y = y0;
    for (let j = 0; j < cut.length; j++) {
      const h = cut[j];
      if (h.y0 > y + 1e-3) {
        k.box((xa + xb) * 0.5, (y + h.y0) * 0.5, -o.thick * 0.5, xb - xa, h.y0 - y, o.thick);
      }
      y = Math.max(y, h.y1);
    }
    if (y < y1 - 1e-3) {
      k.box((xa + xb) * 0.5, (y + y1) * 0.5, -o.thick * 0.5, xb - xa, y1 - y, o.thick);
    }
  }
  // coping stone along the top
  k.surf('concrete', '#9a978f', { wet: 0.4 });
  k.box(0, y1 + 0.035, -o.thick * 0.5 + 0.02, w + 0.05, 0.07, o.thick + 0.06, { bevel: 0.008 });
}

export function body(k, w, h, d, opts = {}) {
  const o = Object.assign({ surf: 'concrete', tint: '#ffffff', roof: 'flat', parapet: 0.5, clutter: true, seed: 1 }, opts);
  const r = rng(o.seed);
  const t = 0.2;
  k.surf(o.surf, o.tint, { wet: 0.45 });
  k.box(-w * 0.5 + t * 0.5, h * 0.5, -d * 0.5, t, h, d);
  k.box(w * 0.5 - t * 0.5, h * 0.5, -d * 0.5, t, h, d);
  k.box(0, h * 0.5, -d + t * 0.5, w, h, t);
  if (o.roof === 'none') return;
  if (o.roof === 'tiled') { tiledRoof(k, w, h, d, r); return; }

  const ry = h + 0.07;
  k.surf('concrete', '#b4b0a8', { wet: 0.3 });
  k.box(0, ry, -d * 0.5, w + 0.12, 0.14, d + 0.12, { bevel: 0.01 });
  const py = ry + 0.07 + o.parapet * 0.5;
  k.surf(o.surf, o.tint, { wet: 0.45 });
  k.box(0, py, -0.06, w + 0.12, o.parapet, 0.12);
  k.box(0, py, -d + 0.06, w + 0.12, o.parapet, 0.12);
  k.box(-w * 0.5, py, -d * 0.5, 0.12, o.parapet, d);
  k.box(w * 0.5, py, -d * 0.5, 0.12, o.parapet, d);
  if (o.clutter) roofClutter(k, w, d, r, ry + 0.07);
}

function slopeSlab(k, w, yEave, zEave, zRidge, rise, ov, surf, tint) {
  const dz = zRidge - zEave, dy = rise;
  const L = Math.hypot(dz, dy);
  const a = Math.atan2(-dy, dz);
  k.push(0, yEave + dy * 0.5, (zEave + zRidge) * 0.5, 0, a, 0, 1);
  k.surf(surf, tint, { wet: 0.35 });
  k.box(0, 0, 0, w + ov * 2, 0.12, L, { bevel: 0.006 });
  k.pop();
  return a;
}

function tiledRoof(k, w, h, d, r) {
  const rise = clamp(d * 0.3, 0.7, 1.9);
  const ov = 0.5;
  const aF = slopeSlab(k, w, h, ov, -d * 0.5, rise, ov, 'kawara', '#ffffff');
  slopeSlab(k, w, h, -d - ov, -d * 0.5, rise, ov, 'kawara', '#ffffff');

  // gable ends
  k.surf('plaster', '#c8c2b6', { wet: 0.3 });
  k.push(-w * 0.5 + 0.2, h, -d * 0.5, -PI / 2, 0, 0, 1);
  k.prism([[-d * 0.5, 0], [d * 0.5, 0], [0, rise]], 0.2);
  k.pop();
  k.push(w * 0.5 - 0.2, h, -d * 0.5, PI / 2, 0, 0, 1);
  k.prism([[-d * 0.5, 0], [d * 0.5, 0], [0, rise]], 0.2);
  k.pop();

  // ridge tiles + end ornaments
  k.surf('kawara', '#b8b4ac', { wet: 0.4 });
  k.push(0, h + rise + 0.03, -d * 0.5, 0, 0, -PI / 2, 1);
  k.cyl(0, 0, 0, 0.1, 0.1, w + ov * 2 + 0.1, 8);
  k.pop();
  for (const sx of [-1, 1]) {
    k.box(sx * (w * 0.5 + ov), h + rise + 0.1, -d * 0.5, 0.16, 0.3, 0.22, { bevel: 0.01 });
  }
  // fascia + rafter ends under the front eave
  k.surf('wood', '#6a4e34', { wet: 0.2 });
  k.box(0, h - 0.03, ov + 0.02, w + ov * 2, 0.16, 0.05, { bevel: 0.006 });
  const nr = Math.max(5, Math.round((w + ov * 2) / 0.45));
  for (let i = 0; i < nr; i++) {
    const rx = -w * 0.5 - ov + (i + 0.5) * (w + ov * 2) / nr;
    k.push(rx, h - 0.1, ov * 0.5, 0, aF, 0, 1);
    k.box(0, 0, 0, 0.07, 0.09, ov + 0.18);
    k.pop();
  }
  // a roof vent pipe
  k.surf('metal', '#8a9094', { wet: 0.4 });
  k.cyl(w * 0.22, h + rise * 0.5, -d * 0.6, 0.07, 0.07, 0.5, 8);
  k.cyl(w * 0.22, h + rise * 0.5 + 0.5, -d * 0.6, 0.11, 0.11, 0.05, 8);
}

function roofClutter(k, w, d, r, y) {
  // water tank on legs
  const tx = -w * 0.22 + r.range(-0.25, 0.25);
  const tz = -d * 0.55;
  k.surf('metal', '#6e7478', { wet: 0.4 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    k.box(tx + sx * 0.3, y + 0.12, tz + sz * 0.3, 0.05, 0.24, 0.05);
  }
  k.surf('metal', '#aeb4b8', { wet: 0.35 });
  k.cyl(tx, y + 0.24, tz, 0.42, 0.42, 0.8, 14);
  k.cyl(tx, y + 1.04, tz, 0.44, 0.44, 0.06, 14);
  k.surf('metal', '#7a8084', { wet: 0.4 });
  k.cyl(tx + 0.32, y + 0.24, tz + 0.2, 0.025, 0.025, 0.85, 6);
  // HVAC boxes
  k.surf('metal', '#b8bcc0', { wet: 0.4 });
  const hx = w * 0.24;
  k.box(hx, y + 0.22, -d * 0.35, 0.7, 0.44, 0.5, { bevel: 0.012 });
  k.surf('metal', '#8a9094', { wet: 0.4 });
  for (let i = 0; i < 4; i++) k.box(hx, y + 0.08 + i * 0.09, -d * 0.35 + 0.252, 0.6, 0.02, 0.01);
  k.box(hx + 0.5, y + 0.16, -d * 0.6, 0.45, 0.32, 0.4, { bevel: 0.01 });
  // antenna
  const ax = w * 0.36, az = -d * 0.25;
  k.surf('metal', '#8a9094', { wet: 0.4 });
  k.cyl(ax, y, az, 0.025, 0.016, 2.3, 6);
  for (let i = 0; i < 3; i++) {
    k.box(ax, y + 1.45 + i * 0.26, az, 0.72 - i * 0.16, 0.018, 0.018);
  }
  k.box(ax, y + 2.2, az, 0.018, 0.3, 0.018);
  // vent pipes
  k.cyl(-w * 0.05, y, -d * 0.72, 0.11, 0.11, 0.34, 8);
  k.cyl(-w * 0.05, y + 0.34, -d * 0.72, 0.15, 0.15, 0.05, 8);
  // short safety railing on one side
  k.surf('metal', '#5a5f64', { wet: 0.5 });
  const rx0 = -w * 0.5 + 0.1, rx1 = -w * 0.5 + 0.1 + Math.min(1.6, w * 0.4);
  k.tube([[rx0, y + 0.9, -0.12], [rx1, y + 0.9, -0.12]], 0.018, 5);
  for (let i = 0; i <= 3; i++) {
    const px = lerp(rx0, rx1, i / 3);
    k.cyl(px, y, -0.12, 0.016, 0.016, 0.9, 5);
  }
}

/* ------------------------------------------------------------------ */
/* windows / shops                                                     */
/* ------------------------------------------------------------------ */

export function windowUnit(ctx, k, x, y, w, h, opts = {}) {
  const o = Object.assign({ glow: 'win_curtain', emit: 1.2, frame: '#22201e', style: 'sliding', sill: true, light: true }, opts);
  const fw = 0.07, fd = 0.1;
  k.surf('woodfine', o.frame, { wet: 0.35, rough: 0.1 });
  k.box(x, y + h - fw * 0.5, -fd * 0.5 + 0.01, w, fw, fd, { bevel: 0.006 });
  k.box(x, y + fw * 0.5, -fd * 0.5 + 0.01, w, fw, fd, { bevel: 0.006 });
  k.box(x - w * 0.5 + fw * 0.5, y + h * 0.5, -fd * 0.5 + 0.01, fw, h - fw * 2, fd, { bevel: 0.006 });
  k.box(x + w * 0.5 - fw * 0.5, y + h * 0.5, -fd * 0.5 + 0.01, fw, h - fw * 2, fd, { bevel: 0.006 });

  const gw = w - fw * 2, gh = h - fw * 2;
  k.sign(o.glow, x, y + h * 0.5, -0.075, gw, gh, 0, { emit: o.emit, wet: 0.25 });

  k.surf('woodfine', o.frame, { wet: 0.35 });
  if (o.style === 'sliding') {
    k.box(x, y + h * 0.5, -0.055, 0.045, gh, 0.05);
    k.box(x, y + h * 0.5 + gh * 0.18, -0.055, gw, 0.04, 0.05);
  } else if (o.style === 'sash') {
    k.box(x, y + h * 0.5, -0.055, gw, 0.05, 0.05);
    k.box(x, y + h * 0.5, -0.055, 0.045, gh, 0.05);
  } else if (o.style === 'grille') {
    const n = Math.max(3, Math.round(gw / 0.16));
    for (let i = 1; i < n; i++) k.box(x - gw * 0.5 + gw * i / n, y + h * 0.5, -0.05, 0.018, gh, 0.03);
    for (let j = 1; j < 3; j++) k.box(x, y + h * 0.5 - gh * 0.5 + gh * j / 3, -0.05, gw, 0.018, 0.03);
  } else {
    const n = Math.max(4, Math.round(gw / 0.09));
    for (let i = 1; i < n; i++) k.box(x - gw * 0.5 + gw * i / n, y + h * 0.5, -0.05, 0.022, gh, 0.035);
    for (let j = 1; j < 4; j++) k.box(x, y + h * 0.5 - gh * 0.5 + gh * j / 4, -0.05, gw, 0.022, 0.035);
  }
  if (o.sill) {
    k.surf('stone', '#b8b4ac', { wet: 0.55 });
    k.box(x, y - 0.035, 0.03, w + 0.14, 0.07, 0.18, { bevel: 0.01 });
    k.box(x, y - 0.075, 0.1, w + 0.1, 0.02, 0.04);
  }
  if (o.light) {
    light(ctx, k, x, y + h * 0.5, 0.12, normAvg(o.glow), 0.25 * w * h * o.emit,
      { dir: [0, 0, 1], size: 0.35, key: 0 });
  }
}

function koshiLeaf(k, cx, y0, lw, lh, tint) {
  k.surf('woodfine', tint, { wet: 0.25 });
  const t = 0.035;
  k.box(cx - lw / 2 + t / 2, y0 + lh / 2, 0, t, lh, 0.05, { bevel: 0.004 });
  k.box(cx + lw / 2 - t / 2, y0 + lh / 2, 0, t, lh, 0.05, { bevel: 0.004 });
  k.box(cx, y0 + lh - t / 2, 0, lw, t, 0.05, { bevel: 0.004 });
  k.box(cx, y0 + 0.28, 0, lw, 0.05, 0.05);
  k.box(cx, y0 + 0.14, 0, lw - t * 2, 0.28, 0.03);
  const n = Math.max(6, Math.round((lw - t * 2) / 0.055));
  for (let i = 1; i < n; i++) {
    const bx = cx - lw / 2 + t + (lw - t * 2) * i / n;
    k.box(bx, y0 + 0.3 + (lh - 0.3 - t) * 0.5, 0, 0.016, lh - 0.3 - t, 0.03);
  }
  for (let j = 1; j < 3; j++) {
    k.box(cx, y0 + 0.3 + (lh - 0.3 - t) * j / 3, 0, lw - t * 2, 0.014, 0.025);
  }
}

function glazedLeaf(k, cx, y0, lw, lh, tint, interior, emit) {
  k.surf('woodfine', tint, { wet: 0.3 });
  const t = 0.05;
  k.box(cx - lw / 2 + t / 2, y0 + lh / 2, 0, t, lh, 0.06, { bevel: 0.005 });
  k.box(cx + lw / 2 - t / 2, y0 + lh / 2, 0, t, lh, 0.06, { bevel: 0.005 });
  k.box(cx, y0 + lh - t / 2, 0, lw, t, 0.06, { bevel: 0.005 });
  k.box(cx, y0 + t / 2, 0, lw, t, 0.06, { bevel: 0.005 });
  k.box(cx, y0 + lh * 0.62, 0, lw - t * 2, 0.035, 0.05);
  // the lit room seen through the pane
  k.sign(interior, cx, y0 + lh * 0.5, -0.02, lw - t * 2, lh - t * 2, 0, { emit: emit * 0.55, wet: 0.6 });
  // diagonal sheen
  k.surf('plain', '#2a3a4a', { emit: 0.05, wet: 0.9, rough: -0.6 });
  const z = 0.032;
  k.quad([cx - lw * 0.4, y0 + lh * 0.1, z], [cx - lw * 0.1, y0 + lh * 0.1, z],
    [cx + lw * 0.35, y0 + lh * 0.9, z], [cx + lw * 0.05, y0 + lh * 0.9, z]);
  // handle + sticker
  k.surf('metal', '#8a9094', { wet: 0.4 });
  k.box(cx + lw * 0.3, y0 + lh * 0.45, 0.045, 0.028, 0.18, 0.03, { bevel: 0.004 });
  k.surf('plain', '#d8d2c4', { wet: 0.3 });
  k.box(cx - lw * 0.25, y0 + lh * 0.6, 0.036, 0.12, 0.16, 0.004);
}

export function shopfront(ctx, k, x, w, h, opts = {}) {
  const o = Object.assign({ interior: 'in_izakaya', emit: 1.6, style: 'open', depth: 1.1, frame: '#1d1410', surf: 'woodfine', open: 0.4, light: true }, opts);
  const r = rng(seedOf(x, w, h, o.depth));
  const hw = w * 0.5, D = o.depth;

  k.surf('paving', '#6e6862', { wet: 0.3 });
  k.box(x, 0.02, -D * 0.5, w, 0.04, D);
  k.surf(o.surf, '#5a4632', { wet: 0.15 });
  k.box(x, h - 0.04, -D * 0.5, w, 0.08, D);
  k.box(x - hw + 0.03, h * 0.5, -D * 0.5, 0.06, h, D);
  k.box(x + hw - 0.03, h * 0.5, -D * 0.5, 0.06, h, D);
  k.sign(o.interior, x, h * 0.5, -D + 0.02, w - 0.14, h - 0.08, 0, { emit: o.emit * 1.8, wet: 0.2 });

  // counter, stools: real parallax in front of the picture
  k.surf('woodfine', '#4a3524', { wet: 0.2 });
  k.box(x, 0.45, -D * 0.62, w * 0.78, 0.9, 0.42, { bevel: 0.008 });
  k.box(x, 0.92, -D * 0.62, w * 0.82, 0.05, 0.48, { bevel: 0.008 });
  k.surf('metal', '#3a3a3c', { wet: 0.4 });
  for (let i = 0; i < 3; i++) {
    const sx = x - w * 0.28 + i * w * 0.28;
    k.cyl(sx, 0, -D * 0.3, 0.16, 0.16, 0.05, 10);
    k.cyl(sx, 0.05, -D * 0.3, 0.025, 0.025, 0.6, 6);
  }
  // a couple of bottles on the counter
  k.surf('plain', '#2a4a2a', { wet: 0.6, rough: -0.4 });
  for (let i = 0; i < 4; i++) {
    k.cyl(x - w * 0.3 + i * w * 0.18 + r.range(-0.02, 0.02), 0.945, -D * 0.62 + r.range(-0.1, 0.1), 0.03, 0.03, 0.22, 6);
  }

  // doors
  if (o.style === 'lattice') {
    const lw = w * 0.5;
    koshiLeaf(k, x - w * 0.25, 0.06, lw, h - 0.1, o.frame);
    koshiLeaf(k, x + w * 0.25 + o.open * (w * 0.5), 0.06, lw, h - 0.1, o.frame);
  } else if (o.style === 'glass') {
    const lw = w * 0.5;
    glazedLeaf(k, x - w * 0.25, 0.06, lw, h - 0.1, o.frame, o.interior, o.emit);
    // sliding leaf: parallel to the wall, 60% overlapped behind the left leaf, 0.05 m deeper
    k.push(0, 0, -0.05, 0, 0, 0, 1);
    glazedLeaf(k, x - w * 0.05, 0.06, lw, h - 0.1, o.frame, o.interior, o.emit);
    k.pop();
  } else {
    // folded leaf stacked against the jamb
    k.surf('woodfine', o.frame, { wet: 0.25 });
    for (let i = 0; i < 3; i++) k.box(x + hw - 0.06, 0.1 + i * 0.05, -0.06 - i * 0.02, 0.05, h - 0.2, 0.04);
  }

  // threshold + mat
  k.surf('stone', '#8a857c', { wet: 0.5 });
  k.box(x, 0.05, 0.07, w + 0.12, 0.1, 0.24, { bevel: 0.012 });
  k.surf('cloth', '#2a2620', { wet: 0.2 });
  k.box(x, 0.012, 0.3, w * 0.7, 0.02, 0.3);

  // downlight fixture
  k.surf('metal', '#2a2a2c', { wet: 0.3 });
  k.cyl(x, h - 0.1, -0.12, 0.06, 0.08, 0.06, 10);
  k.surf('plain', '#ffd9a0', { emit: 3.0, wet: 0 });
  k.cyl(x, h - 0.16, -0.12, 0.05, 0.05, 0.012, 10);
  if (o.light) {
    light(ctx, k, x, h - 0.18, -0.35, normAvg(o.interior, 0.25), 1.65 * w * o.emit,
      { dir: [0, -0.45, 1], size: 0.45, key: 0.4 });
  }
}

export function shutter(k, x, w, h, opts = {}) {
  const o = Object.assign({ tint: '#6f7a80', box: true }, opts);
  k.surf('shutter', o.tint, { wet: 0.55, rough: 0.1 });
  k.box(x, h * 0.5, 0.02, w, h, 0.05, { bevel: 0.004 });
  // real slat lips at the bottom so it reads at 2 m
  for (let i = 0; i < 4; i++) k.box(x, 0.12 + i * 0.075, 0.055, w, 0.02, 0.02);
  k.surf('metal', '#8a9096', { wet: 0.5 });
  k.box(x - w * 0.5 - 0.04, h * 0.5, 0.03, 0.08, h + 0.1, 0.09, { bevel: 0.005 });
  k.box(x + w * 0.5 + 0.04, h * 0.5, 0.03, 0.08, h + 0.1, 0.09, { bevel: 0.005 });
  k.box(x, 0.05, 0.05, w + 0.16, 0.1, 0.1, { bevel: 0.006 });
  k.box(x, h * 0.45, 0.08, 0.18, 0.04, 0.05, { bevel: 0.004 });
  if (o.box) {
    k.surf('metal', '#7c848a', { wet: 0.5 });
    k.box(x, h + 0.16, 0.12, w + 0.2, 0.32, 0.28, { bevel: 0.01 });
    k.box(x, h + 0.3, 0.12, w + 0.24, 0.04, 0.32, { bevel: 0.006 });
  }
}

/* ------------------------------------------------------------------ */
/* roof / fabric / signs                                               */
/* ------------------------------------------------------------------ */

export function eave(k, x, y, w, depth = 0.8, opts = {}) {
  const o = Object.assign({ tint: '#ffffff', slope: 0.35, rafters: true, gutter: true, pipe: 1 }, opts);
  const drop = o.slope * depth;
  const L = Math.hypot(depth, drop);
  const a = Math.atan2(drop, depth);

  k.push(x, y - drop * 0.5, depth * 0.5, 0, a, 0, 1);
  k.surf('kawara', o.tint, { wet: 0.35 });
  k.box(0, 0, 0, w, 0.1, L, { bevel: 0.006 });
  k.surf('wood', '#6a4e34', { wet: 0.2 });
  k.box(0, -0.05, 0, w - 0.04, 0.03, L - 0.02);

  // round end tiles along the eave
  k.surf('kawara', '#c8c4bc', { wet: 0.4 });
  const nt = Math.max(4, Math.round(w / 0.24));
  for (let i = 0; i < nt; i++) {
    const tx = -w * 0.5 + (i + 0.5) * w / nt;
    k.push(tx, 0.03, L * 0.5 - 0.02, 0, PI * 0.5, 0, 1);
    k.cyl(0, 0, 0, 0.045, 0.045, 0.1, 6);
    k.pop();
  }
  if (o.rafters) {
    k.surf('wood', '#7a5a3a', { wet: 0.2 });
    const nr = Math.max(4, Math.round(w / 0.42));
    for (let i = 0; i < nr; i++) {
      const rx = -w * 0.5 + (i + 0.5) * w / nr;
      k.box(rx, -0.1, 0, 0.07, 0.08, L - 0.05);
    }
  }
  k.surf('wood', '#5a4028', { wet: 0.25 });
  k.box(0, -0.06, L * 0.5, w, 0.18, 0.04, { bevel: 0.006 });

  if (o.gutter) {
    k.surf('metal', '#8a9096', { wet: 0.5 });
    k.push(-w * 0.5, -0.17, L * 0.5 + 0.05, 0, 0, -PI / 2, 1);
    k.cyl(0, 0, 0, 0.055, 0.055, w, 8, { caps: false });
    k.pop();
    for (let i = 0; i < 3; i++) {
      const bx = -w * 0.5 + (i + 0.5) * w / 3;
      k.box(bx, -0.14, L * 0.5 + 0.02, 0.03, 0.08, 0.06);
    }
  }
  k.pop();

  if (o.pipe) {
    const px = x + o.pipe * (w * 0.5 - 0.12);
    const pz = depth + 0.06;
    const top = y - drop - 0.05;
    k.surf('metal', '#7e848a', { wet: 0.5 });
    k.cyl(px, 0.05, pz, 0.045, 0.045, Math.max(0.2, top - 0.05), 8);
    k.tube([[px, top, pz], [px, top + 0.06, pz - 0.08], [px, top + 0.06, pz - 0.2]], 0.045, 6);
    for (let yy = 0.4; yy < top - 0.2; yy += 1.3) k.cyl(px, yy, pz, 0.055, 0.055, 0.04, 8);
    k.box(px, 0.06, pz + 0.05, 0.1, 0.12, 0.16, { bevel: 0.006 });
  }
}

export function awning(k, x, y, w, depth = 0.9, opts = {}) {
  const o = Object.assign({ tint: '#7a1f1c', stripes: null }, opts);
  const drop = 0.28, yF = y - drop;
  let cols = [o.tint];
  if (Array.isArray(o.stripes)) cols = o.stripes;
  else if (typeof o.stripes === 'number') {
    cols = [];
    for (let i = 0; i < o.stripes; i++) cols.push(i % 2 ? '#e8e2d6' : o.tint);
  }
  const n = Math.max(1, cols.length);
  for (let i = 0; i < n; i++) {
    const xa = x - w * 0.5 + w * i / n, xb = x - w * 0.5 + w * (i + 1) / n;
    k.surf('cloth', cols[i], { wet: 0.3, rough: 0.3 });
    // two rows with a slight sag
    const ym = y - drop * 0.5 - 0.03, zm = depth * 0.5;
    k.quad([xa, ym, zm], [xb, ym, zm], [xb, y, 0.02], [xa, y, 0.02]);
    k.quad([xa, yF, depth], [xb, yF, depth], [xb, ym, zm], [xa, ym, zm]);
  }
  // scalloped valance
  const nv = 0.16;
  const ns = Math.max(4, Math.round(w / 0.18));
  for (let i = 0; i < ns; i++) {
    const sx0 = x - w * 0.5 + w * i / ns, sx1 = sx0 + w / ns;
    const ci = Math.min(n - 1, Math.floor(i * n / ns));
    k.surf('cloth', cols[ci], { wet: 0.3, rough: 0.3 });
    const nc = 3;
    for (let c = 0; c < nc; c++) {
      const u0 = c / nc, u1 = (c + 1) / nc;
      const xa = lerp(sx0, sx1, u0), xb = lerp(sx0, sx1, u1);
      const ya = yF - nv * Math.sin(PI * (i + u0) / ns * 1.0) * 0.0 - nv * Math.sin(PI * ((i + u0) % 1)) * 0.0;
      const yb0 = yF - nv * Math.sin(PI * u0);
      const yb1 = yF - nv * Math.sin(PI * u1);
      k.quad([xa, yb0, depth], [xb, yb1, depth], [xb, ya, depth], [xa, ya, depth]);
    }
  }
  // frame
  k.surf('metal', '#5a5f64', { wet: 0.5 });
  for (const sx of [x - w * 0.5 + 0.05, x + w * 0.5 - 0.05]) {
    k.tube([[sx, y - 0.02, 0.02], [sx, yF - 0.02, depth]], 0.018, 5);
    k.tube([[sx, y - 0.5, 0.02], [sx, yF - 0.02, depth]], 0.014, 5);
    k.box(sx, y - 0.25, 0.02, 0.06, 0.5, 0.04);
  }
  k.tube([[x - w * 0.5, yF - 0.02, depth], [x + w * 0.5, yF - 0.02, depth]], 0.02, 5);
}

export function projectingSign(ctx, k, name, x, y, h, opts = {}) {
  const o = Object.assign({ emit: 5, z: 0.35, flick: 0, key: 1, box: true }, opts);
  const asp = aspect(name);
  const w = h * asp;
  const cz = o.z + w * 0.5;
  const pw = 0.15;
  if (o.box) {
    k.surf('metal', '#2a2c30', { wet: 0.5 });
    k.box(x, y, cz, pw, h, w, { bevel: 0.008 });
  }
  const power = o.emit * w * h * 0.3;
  ctx.rig.sign(k, name, x + pw * 0.5 + 0.003, y, cz, w, h, PI / 2,
    { emit: o.emit, flick: o.flick, key: o.key, power, wet: 0.25 });
  ctx.rig.sign(k, name, x - pw * 0.5 - 0.003, y, cz, w, h, -PI / 2,
    { emit: o.emit, flick: o.flick, key: 0, power, wet: 0.25 });

  k.surf('metal', '#3a3f44', { wet: 0.5 });
  for (const dy of [-h * 0.32, h * 0.32]) {
    k.tube([[x, y + dy, 0.02], [x, y + dy, cz - w * 0.3]], 0.016, 5);
    k.tube([[x, y + dy * 0.4, 0.02], [x, y + dy, cz - w * 0.5]], 0.01, 4);
  }
  k.surf('plain', '#1a1a1c', { wet: 0.3 });
  k.tube([[x, y + h * 0.5 + 0.02, cz], [x, y + h * 0.5 + 0.12, cz - w * 0.4], [x, y + h * 0.5 + 0.05, 0.03]], 0.006, 4);
}

export function wallSign(ctx, k, name, x, y, w, opts = {}) {
  const o = Object.assign({ emit: 1, lit: false, z: 0.08, depth: 0.08, frame: '#1a1816', spots: 0, flick: 0, key: 0 }, opts);
  const asp = aspect(name);
  const h = w / asp;
  k.surf('metal', o.frame, { wet: 0.4 });
  k.box(x, y, o.z - o.depth * 0.5, w + 0.06, h + 0.06, o.depth, { bevel: 0.006 });
  if (o.emit > 0) {
    ctx.rig.sign(k, name, x, y, o.z + 0.003, w, h, 0,
      { emit: o.emit, lit: o.lit, flick: o.flick, key: o.key, wet: 0.3 });
  } else {
    k.sign(name, x, y, o.z + 0.003, w, h, 0, { emit: 0, lit: true, wet: 0.4 });
  }
  for (let i = 0; i < o.spots; i++) {
    const t = o.spots === 1 ? 0.5 : i / (o.spots - 1);
    const sx = x + (t - 0.5) * w * 0.8;
    const sy = y + h * 0.5 + 0.22;
    k.surf('metal', '#3a3f44', { wet: 0.4 });
    k.tube([[sx, sy + 0.12, 0.02], [sx, sy + 0.16, 0.16], [sx, sy + 0.06, 0.26]], 0.012, 5);
    k.cyl(sx, sy + 0.02, 0.27, 0.07, 0.03, 0.07, 10, { caps: false });
    k.surf('plain', '#ffd9a0', { emit: 4, wet: 0 });
    k.sphere(sx, sy + 0.03, 0.27, 0.025, 8);
    light(ctx, k, sx, sy - 0.02, 0.3, '#ffc98a', 0.8, { dir: [0, -1, 0.25], size: 0.12, key: 0 });
  }
}

/* ------------------------------------------------------------------ */
/* cloth                                                               */
/* ------------------------------------------------------------------ */

export function noren(ctx, k, name, x, y, w, h, opts = {}) {
  const o = Object.assign({ panels: 5, z: 0.12, rod: true, sway: 0.03 }, opts);
  const R = rect(name);
  const r = rng(seedOf(x, y, w, h));
  if (o.rod) {
    k.surf('woodfine', '#6b4a2e', { wet: 0.2 });
    const L = w + 0.18;
    k.push(x + L * 0.5, y + 0.035, o.z, 0, 0, PI / 2, 1);
    k.cyl(0, 0, 0, 0.016, 0.016, L, 8);
    k.pop();
    k.surf('plain', '#3a2a1a', { wet: 0.2 });
    k.sphere(x - L * 0.5, y + 0.035, o.z, 0.026, 8);
    k.sphere(x + L * 0.5, y + 0.035, o.z, 0.026, 8);
  }
  atlasSurf(k, true, '#ffffff', { wet: 0.15, rough: 0.25 });
  const pw = w / o.panels;
  const gap = 0.014;
  const nu = 5, nv = 7;
  for (let p = 0; p < o.panels; p++) {
    const px0 = x - w * 0.5 + p * pw + gap * 0.5;
    const pwid = pw - gap;
    const ph = r.range(0, TAU);
    const u0 = lerp(R.u0, R.u1, p / o.panels);
    const u1 = lerp(R.u0, R.u1, (p + 1) / o.panels);
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const pts = [], uvs = [];
        // bottom-left, bottom-right, top-right, top-left (CCW from +Z)
        const corners = [[0, 1], [1, 1], [1, 0], [0, 0]];
        for (let c = 0; c < 4; c++) {
          const uu = corners[c][0], vv = corners[c][1];
          const fu = (i + uu) / nu, fv = (j + vv) / nv;
          const lx = px0 + pwid * fu;
          const ly = y - h * fv;
          const fold = 0.013 * Math.sin(lx * TAU / 0.12 + ph) + 0.006 * Math.sin(lx * TAU / 0.05 + ph * 2);
          const sw = o.sway * fv * fv * Math.sin(fv * 2.5 + ph);
          pts.push([lx + o.sway * 0.6 * fv * fv * Math.cos(fv * 2 + ph), ly, o.z + fold + sw]);
          uvs.push([lerp(u0, u1, fu), lerp(R.v1, R.v0, fv)]);
        }
        k.quad(pts[0], pts[1], pts[2], pts[3], { uv: uvs });
      }
    }
  }
}

export function poster(k, name, x, y, w, opts = {}) {
  const o = Object.assign({ tilt: 0, emit: 0 }, opts);
  const R = rect(name);
  const h = w / aspect(name);
  k.push(x, y, 0.012, 0, 0, o.tilt, 1);
  atlasSurf(k, o.emit > 0, '#ffffff', { wet: 0.25, rough: 0.1 });
  const nu = 4, nv = 5;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u0 = i / nu, u1 = (i + 1) / nu, v0 = j / nv, v1 = (j + 1) / nv;
      const pts = [], uvs = [];
      const cs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      for (let c = 0; c < 4; c++) {
        const uu = cs[c][0], vv = cs[c][1];
        const px = (uu - 0.5) * w, py = (vv - 0.5) * h;
        const cx = Math.abs(uu - 0.5) * 2, cy = Math.abs(vv - 0.5) * 2;
        const curl = 0.012 * Math.pow(cx * cy, 2) + 0.004 * Math.pow(cy, 3);
        pts.push([px, py, curl]);
        uvs.push([lerp(R.u0, R.u1, uu), lerp(R.v0, R.v1, vv)]);
      }
      k.quad(pts[0], pts[1], pts[2], pts[3], { uv: uvs });
    }
  }
  k.pop();
}

export function lanterns(ctx, k, name, x0, x1, y, z, n, opts = {}) {
  const o = Object.assign({ r: 0.17, h: 0.42, emit: 2.6, flick: 4, power: 0.9, key: 0.6 }, opts);
  const A = rect(name).avg || [1, 1, 1];
  const red = A[0] > A[1] * 1.25 && A[0] > A[2] * 1.5;
  const col = red ? '#ff9a4a' : '#ffb871';

  k.surf('plain', '#1a1a1c', { wet: 0.4 });
  const pts = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    pts.push([lerp(x0, x1, t), y + 0.06 - 0.05 * Math.sin(PI * t), z]);
  }
  k.tube(pts, 0.006, 4);

  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const lx = lerp(x0, x1, t);
    const hang = 0.1 + o.r * 0.25;
    const cy = y + 0.06 - 0.05 * Math.sin(PI * t) - hang;
    k.surf('plain', '#1a1a1c', { wet: 0.3 });
    k.cyl(lx, cy + o.h * 0.5, z, 0.005, 0.005, hang, 4);
    k.lantern(lx, cy, z, o.r, o.h, name, { emit: o.emit, flick: o.flick });
    light(ctx, k, lx, cy, z, col, o.power, { size: o.r, key: o.key, flick: o.flick });
  }
}

/* ------------------------------------------------------------------ */
/* hardware                                                            */
/* ------------------------------------------------------------------ */

export function acUnit(k, x, y, z = 0.32, opts = {}) {
  const s = opts.s || 1;
  const w = 0.82 * s, h = 0.56 * s, d = 0.32 * s;
  const cz = z;
  k.surf('metal', '#6a6f74', { wet: 0.5 });
  k.box(x - w * 0.3, y - 0.02, cz - d * 0.5 + 0.02, 0.05, 0.05, d * 0.9);
  k.box(x + w * 0.3, y - 0.02, cz - d * 0.5 + 0.02, 0.05, 0.05, d * 0.9);
  k.box(x - w * 0.3, y - 0.12, 0.06, 0.04, 0.2, 0.04);
  k.box(x + w * 0.3, y - 0.12, 0.06, 0.04, 0.2, 0.04);
  k.surf('metal', '#c2c6c8', { wet: 0.45, rough: 0.15 });
  k.box(x, y + h * 0.5, cz, w, h, d, { bevel: 0.012 });
  const fz = cz + d * 0.5;
  k.surf('metal', '#8a9094', { wet: 0.4 });
  k.box(x, y + h * 0.5, fz + 0.004, w * 0.92, h * 0.86, 0.012);
  k.surf('metal', '#5a6064', { wet: 0.4 });
  k.torus(x, y + h * 0.52, fz + 0.014, h * 0.3, 0.012 * s, 18, 5);
  k.surf('plain', '#3a3f44', { wet: 0.3 });
  for (let i = 0; i < 3; i++) {
    k.push(x, y + h * 0.52, fz + 0.012, 0, 0, i * TAU / 3, 1);
    k.box(0, h * 0.14, 0, h * 0.22, h * 0.26, 0.006);
    k.pop();
  }
  k.surf('metal', '#9aa0a4', { wet: 0.4 });
  for (let i = 0; i < 5; i++) k.box(x, y + h * 0.12 + i * h * 0.19, fz + 0.02, w * 0.9, 0.012, 0.008);
  k.surf('metal', '#a8aeb2', { wet: 0.4 });
  for (let i = 0; i < 4; i++) k.box(x + w * 0.5 + 0.002, y + h * 0.2 + i * h * 0.16, cz, 0.006, 0.03, d * 0.7);
  k.surf('plain', '#2a2a2c', { wet: 0.4 });
  k.tube([[x - w * 0.4, y + 0.05, cz - d * 0.3], [x - w * 0.55, y - 0.1, cz - d * 0.5], [x - w * 0.6, y - 0.3, 0.05]], 0.018, 5);
  k.tube([[x + w * 0.45, y + h * 0.8, cz - d * 0.2], [x + w * 0.6, y + h * 0.6, 0.04]], 0.01, 4);
  k.surf('metal', '#6a7074', { wet: 0.4 });
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    k.push(x + sx * w * 0.44, y + h * 0.5 + sy * h * 0.4, fz + 0.012, 0, PI / 2, 0, 1);
    k.cyl(0, 0, 0, 0.012, 0.012, 0.008, 6);
    k.pop();
  }
}

export function pipes(k, x, y0, y1, opts = {}) {
  const o = Object.assign({ n: 3, seed: 1 }, opts);
  const H = y1 - y0;
  k.surf('metal', '#7a7f84', { wet: 0.5 });
  const px = x - 0.14;
  k.cyl(px, y0, 0.1, 0.055, 0.055, H, 10);
  for (let yy = y0 + 0.5; yy < y1 - 0.2; yy += 1.25) {
    k.cyl(px, yy, 0.1, 0.066, 0.066, 0.05, 10);
    k.box(px, yy + 0.06, 0.05, 0.14, 0.03, 0.1);
  }
  k.surf('metal', '#9aa0a4', { wet: 0.45 });
  for (let i = 0; i < o.n; i++) {
    k.cyl(x + i * 0.045, y0, 0.05 + i * 0.012, 0.015, 0.015, H, 6);
  }
  k.surf('metal', '#8a9094', { wet: 0.5 });
  k.box(x + 0.05, y0 + H * 0.32, 0.1, 0.24, 0.32, 0.12, { bevel: 0.006 });
  k.surf('plain', '#2a2a2c', { wet: 0.3 });
  k.box(x + 0.05, y0 + H * 0.32, 0.162, 0.2, 0.28, 0.006);
  k.surf('metal', '#b0a060', { wet: 0.4 });
  k.cyl(x + 0.2, y0, 0.07, 0.02, 0.02, H, 8);
  k.surf('metal', '#c8ccd0', { wet: 0.4 });
  k.box(x + 0.2, y0 + H * 0.55, 0.12, 0.18, 0.24, 0.1, { bevel: 0.008 });
  k.push(x + 0.2, y0 + H * 0.58, 0.172, 0, PI / 2, 0, 1);
  k.cyl(0, 0, 0, 0.05, 0.05, 0.01, 12);
  k.pop();
  k.surf('plain', '#1a1a1c', { wet: 0.2 });
  k.push(x + 0.2, y0 + H * 0.58, 0.178, 0, PI / 2, 0, 1);
  k.cyl(0, 0, 0, 0.04, 0.04, 0.004, 12);
  k.pop();
  k.surf('metal', '#6a7074', { wet: 0.5 });
  for (let yy = y0 + 0.8; yy < y1; yy += 1.6) k.box(x + 0.05, yy, 0.04, 0.5, 0.04, 0.08);
}

export function balcony(k, x, y, w, opts = {}) {
  const o = Object.assign({ depth: 0.8, rail: '#3a3a3c', laundry: false, seed: 1 }, opts);
  const r = rng(o.seed);
  k.surf('concrete', '#b0aca6', { wet: 0.5 });
  k.box(x, y, o.depth * 0.5, w, 0.12, o.depth, { bevel: 0.008 });
  k.surf('metal', '#5a5f64', { wet: 0.5 });
  const nb = Math.max(2, Math.round(w / 0.7));
  for (let i = 0; i < nb; i++) {
    const bx = x - w * 0.5 + (i + 0.5) * w / nb;
    k.tube([[bx, y - 0.06, 0.02], [bx, y - 0.35, 0.02], [bx, y - 0.06, o.depth - 0.05]], 0.02, 5);
  }
  k.surf('metal', o.rail, { wet: 0.5 });
  const rh = 1.0, rz = o.depth - 0.03;
  k.tube([[x - w * 0.5, y + rh, rz], [x + w * 0.5, y + rh, rz]], 0.022, 6);
  k.tube([[x - w * 0.5, y + 0.5, rz], [x + w * 0.5, y + 0.5, rz]], 0.012, 5);
  for (const px of [x - w * 0.5 + 0.03, x, x + w * 0.5 - 0.03]) {
    k.cyl(px, y + 0.06, rz, 0.02, 0.02, rh, 6);
  }
  const nbal = Math.max(6, Math.round(w / 0.11));
  for (let i = 1; i < nbal; i++) {
    const bx = x - w * 0.5 + w * i / nbal;
    k.cyl(bx, y + 0.06, rz, 0.008, 0.008, rh - 0.06, 4);
  }
  for (const sx of [x - w * 0.5 + 0.03, x + w * 0.5 - 0.03]) {
    k.tube([[sx, y + rh, 0.02], [sx, y + rh, rz]], 0.02, 5);
  }
  if (o.laundry) {
    for (let i = 0; i < 2; i++) {
      const lx = x - w * 0.3 + i * w * 0.4 + r.range(-0.1, 0.1);
      const lw = r.range(0.25, 0.4), lh = r.range(0.4, 0.6);
      k.surf('cloth', i ? '#c8c2b4' : '#7a8a9a', { wet: 0.2 });
      const nu = 3, nv = 3;
      for (let j = 0; j < nv; j++) for (let ii = 0; ii < nu; ii++) {
        const pts = [];
        for (const [uu, vv] of [[0, 1], [1, 1], [1, 0], [0, 0]]) {
          const fx = (ii + uu) / nu, fy = (j + vv) / nv;
          pts.push([lx + (fx - 0.5) * lw, y + rh - 0.02 - fy * lh,
            rz + 0.02 + 0.03 * Math.sin(fx * TAU + i) * fy]);
        }
        k.quad(pts[0], pts[1], pts[2], pts[3]);
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* ground clutter                                                      */
/* ------------------------------------------------------------------ */

function crate(k, x, z, r) {
  const w = 0.42, h = 0.28, d = 0.3, cx = x + w * 0.5;
  const red = r.chance(0.5);
  k.surf('panel', red ? '#b8342a' : '#d8b23a', { wet: 0.4 });
  k.box(cx, h * 0.5, z, w, h, d, { bevel: 0.008 });
  k.surf('plain', '#1a1a1a', { wet: 0.3 });
  for (let i = 0; i < 3; i++) k.box(cx, 0.06 + i * 0.08, z + d * 0.5 + 0.002, w * 0.8, 0.03, 0.005);
  k.surf('plain', '#2a4a2a', { wet: 0.6, rough: -0.4 });
  for (let i = 0; i < 4; i++) k.cyl(x + 0.08 + i * 0.09, h - 0.02, z, 0.028, 0.028, 0.16, 6);
  return w;
}
function potPlant(k, x, z, r) {
  const w = 0.3, cx = x + w * 0.5;
  k.surf('tile', '#8a4a3a', { wet: 0.4 });
  k.lathe([[0.09, 0], [0.11, 0.02], [0.13, 0.22], [0.14, 0.24], [0.12, 0.24]], cx, 0, z, 10);
  k.surf('plain', '#2a4a22', { wet: 0.3 });
  const n = r.int(4, 6);
  for (let i = 0; i < n; i++) {
    const a = r.range(0, TAU), rr = r.range(0.02, 0.08);
    k.push(cx + Math.cos(a) * rr, 0.22, z + Math.sin(a) * rr, r.range(0, TAU), r.range(-0.5, 0.5), 0, 1);
    k.cyl(0, 0, 0, 0.03, 0.004, r.range(0.18, 0.3), 5);
    k.pop();
  }
  return w;
}
function bucket(k, x, z) {
  const w = 0.26, cx = x + w * 0.5;
  k.surf('metal', '#9aa0a4', { wet: 0.5 });
  k.lathe([[0.1, 0], [0.12, 0.02], [0.13, 0.24], [0.125, 0.25]], cx, 0, z, 10);
  k.surf('metal', '#6a7074', { wet: 0.5 });
  k.tube([[cx - 0.12, 0.24, z], [cx - 0.1, 0.34, z], [cx, 0.37, z], [cx + 0.1, 0.34, z], [cx + 0.12, 0.24, z]], 0.006, 4);
  return w;
}
function cardboard(k, x, z, r) {
  const w = 0.4, cx = x + w * 0.5;
  k.surf('wood', '#a88a5e', { wet: 0.3 });
  let y = 0;
  const n = r.int(2, 3);
  for (let i = 0; i < n; i++) {
    const h = r.range(0.12, 0.2), d = r.range(0.25, 0.35);
    k.box(cx + r.range(-0.03, 0.03), y + h * 0.5, z + r.range(-0.03, 0.03), w * r.range(0.85, 1), h, d, { bevel: 0.004 });
    k.surf('plain', '#d8d0c0', { wet: 0.2 });
    k.box(cx, y + h * 0.5, z + d * 0.5 + 0.002, 0.04, h * 0.9, 0.004);
    k.surf('wood', '#a88a5e', { wet: 0.3 });
    y += h;
  }
  return w;
}
function broom(k, x, z) {
  k.surf('wood', '#8a6a44', { wet: 0.3 });
  k.push(x + 0.05, 0, z, 0, -0.18, 0, 1);
  k.cyl(0, 0.05, 0, 0.014, 0.014, 1.3, 6);
  k.surf('plain', '#c8b070', { wet: 0.3 });
  k.cyl(0, 0.02, 0, 0.09, 0.03, 0.22, 6);
  k.pop();
  return 0.2;
}
function umbrellaStand(k, x, z, r) {
  const w = 0.3, cx = x + w * 0.5;
  k.surf('metal', '#3a3f44', { wet: 0.5 });
  k.cyl(cx, 0, z, 0.13, 0.13, 0.4, 10);
  k.surf('plain', '#22262a', { wet: 0.4 });
  for (let i = 0; i < 3; i++) {
    const a = r.range(0, TAU), rr = r.range(0.02, 0.07);
    k.push(cx + Math.cos(a) * rr, 0.1, z + Math.sin(a) * rr, r.range(-0.2, 0.2), r.range(-0.15, 0.15), 0, 1);
    k.cyl(0, 0, 0, 0.008, 0.008, 0.75, 5);
    k.cyl(0, 0.35, 0, 0.035, 0.006, 0.32, 6);
    k.pop();
  }
  return w;
}
function stool(k, x, z) {
  const w = 0.3, cx = x + w * 0.5;
  k.surf('panel', '#c84a3a', { wet: 0.4 });
  k.box(cx, 0.42, z, w, 0.05, w, { bevel: 0.01 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    k.box(cx + sx * (w * 0.5 - 0.04), 0.2, z + sz * (w * 0.5 - 0.04), 0.035, 0.4, 0.035);
  }
  return w;
}
function gasCyl(k, x, z) {
  const w = 0.3, cx = x + w * 0.5;
  k.surf('metal', '#6a7a6a', { wet: 0.5 });
  k.lathe([[0.1, 0], [0.13, 0.03], [0.13, 0.42], [0.1, 0.5], [0.05, 0.54], [0.03, 0.56]], cx, 0, z, 12);
  k.surf('metal', '#8a8f94', { wet: 0.5 });
  k.cyl(cx, 0.56, z, 0.02, 0.02, 0.08, 6);
  k.torus(cx, 0.5, z, 0.06, 0.012, 10, 4);
  return w;
}
function stepBox(k, x, z) {
  const w = 0.36, cx = x + w * 0.5;
  k.surf('metal', '#8a9094', { wet: 0.5 });
  k.box(cx, 0.09, z, w, 0.18, 0.3, { bevel: 0.008 });
  k.surf('plain', '#2a2a2a', { wet: 0.4 });
  k.box(cx, 0.185, z, w * 0.9, 0.01, 0.26);
  return w;
}

export function clutterLow(k, x0, x1, opts = {}) {
  const o = Object.assign({ seed: 1, z: 0.35, density: 1 }, opts);
  const r = rng(o.seed);
  const items = [crate, potPlant, bucket, cardboard, broom, umbrellaStand, stool, gasCyl, stepBox];
  let x = x0 + 0.12;
  let guard = 0;
  while (x < x1 - 0.15 && guard++ < 40) {
    const fn = items[r.int(0, items.length - 1)];
    const zz = o.z + r.range(-0.06, 0.06);
    const wdt = fn(k, x, zz, r);
    x += wdt + r.range(0.05, 0.25) / Math.max(0.2, o.density);
  }
}
