import * as THREE from 'three';
import { Kit, rng, clamp } from './util.js';
import { cityMaterial } from './material.js';
import * as P from './parts.js';

// far-bank neon sequence: warm - magenta - warm - cyan - warm - green - violet
const WARM = '#ffb066', MAG = '#ff2e7e', CYAN = '#27d7ff', GREEN = '#8dff5a', VIO = '#a06bff';
const SEQ = [WARM, MAG, WARM, CYAN, WARM, GREEN, VIO];
const NEAR_SPLIT = 24, FAR_SPLIT = 30;
const NEON4 = [MAG, CYAN, WARM, VIO];
const NEAR_NEON = [MAG, CYAN, WARM, GREEN, '#ff3b30'];
// one shared bag of sign names: no repeat until exhausted, so nothing repeats within 40 m
function makeSignQueue(seed) {
  // n_sake / n_gokuraku are reserved for the handpicked far fronts so they never repeat
  const names = ['n_dango', 'b_gyoza', 'b_curry', 'n_open', 'n_mahjong', 'bb_city', 'bb_wave', 'bb_drink', 'bb_eye', 'bb_sake'];
  let bag = [];
  return {
    next(r) {
      if (!bag.length) {
        bag = names.slice();
        for (let i = bag.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; const tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp; }
      }
      return bag.pop();
    }
  };
}

function aspectOf(name) {
  const a = Kit.atlas;
  const r = a && a.rects && a.rects[name];
  return r && r.aspect ? r.aspect : 0.5;
}

// one occluder box per row chunk, inset 0.4 m behind the facade plane
function occlude(ctx, bank, x0, x1, h, d) {
  const zA = bank === 'near' ? 0.4 : -20.4;
  const zB = bank === 'near' ? d : -20 - d;
  ctx.rig.blocks.push({
    min: new THREE.Vector3(Math.min(x0, x1), 0, Math.min(zA, zB)),
    max: new THREE.Vector3(Math.max(x0, x1), h, Math.max(zA, zB)),
  });
}

function addLight(ctx, k, x, y, z, o) {
  ctx.rig.add({
    pos: k.toWorld(x, y, z),
    color: o.color ?? WARM,
    power: o.power ?? 4,
    size: o.size ?? 0.4,
    key: o.key ?? 0,
    flick: o.flick ?? 0,
  });
}

// raw atlas sign + explicit coloured light so the canal picks up separate streaks
function neon(ctx, k, name, x, y, z, w, h, ry, o = {}) {
  const emit = o.emit ?? 4;
  k.sign(name, x, y, z, w, h, ry, {
    emit, lit: !!o.lit, flick: o.flick ?? 0,
    tint: o.tint ?? '#ffffff', wet: 0.25, two: !!o.two,
  });
  if (o.light === false) return;
  const n = k.dirToWorld(Math.sin(ry), 0, Math.cos(ry));
  const p = k.toWorld(x, y, z).addScaledVector(n, 0.5);
  const area = Math.max(0.25, w * h);
  ctx.rig.add({
    pos: p, color: o.color ?? WARM,
    power: o.power ?? clamp(emit * area * 0.85, 0.6, 140),
    size: o.size ?? clamp(Math.max(w, h) * 0.3, 0.2, 3.5),
    key: o.key ?? 0, flick: o.flick ?? 0,
  });
}

// sign standing perpendicular to the wall, seen along the street: case + both faces
function projSign(ctx, k, name, x, y, h, o = {}) {
  const proj = o.proj ?? 0;
  const w = o.w ?? (proj > 0 ? clamp(h * aspectOf(name), 0.4, proj - 0.14) : Math.min(h * aspectOf(name), 1.05));
  const z0 = o.z ?? (proj > 0 ? proj - w : 0.16), t = 0.14, emit = o.emit ?? 4;
  k.surf('metal', '#2b2b2e', { wet: 0.7, rough: 0.1 });
  k.box(x, y, z0 + w * 0.5, t, h + 0.1, w + 0.1);
  k.surf('metal', '#3a3a3e', { wet: 0.6 });
  k.box(x, y + h * 0.34, z0 * 0.5, 0.07, 0.07, z0 + 0.04);
  k.box(x, y - h * 0.34, z0 * 0.5, 0.07, 0.07, z0 + 0.04);
  k.sign(name, x + t * 0.5 + 0.006, y, z0 + w * 0.5, w, h, Math.PI / 2, { emit, flick: o.flick ?? 0 });
  k.sign(name, x - t * 0.5 - 0.006, y, z0 + w * 0.5, w, h, -Math.PI / 2, { emit, flick: o.flick ?? 0 });
  addLight(ctx, k, x, y, z0 + w * 0.5 + 0.3, {
    color: o.color ?? WARM, power: o.power ?? clamp(emit * w * h * 0.9, 0.6, 140),
    size: clamp(Math.max(w, h) * 0.3, 0.2, 3.5), key: o.key ?? 0.6, flick: o.flick ?? 0,
  });
}

// flat board on the wall with a thin case
function boardSign(ctx, k, name, x, y, w, o = {}) {
  const h = o.h ?? w / aspectOf(name);
  const z = o.z ?? 0.12, emit = o.emit ?? 4;
  k.surf('metal', '#232326', { wet: 0.7 });
  k.box(x, y, z * 0.5, w + 0.12, h + 0.12, z);
  k.sign(name, x, y, z + 0.006, w, h, 0, { emit, flick: o.flick ?? 0, lit: !!o.lit });
  addLight(ctx, k, x, y, z + 0.55, {
    color: o.color ?? WARM, power: o.power ?? clamp(emit * w * h * 0.85, 0.6, 140),
    size: clamp(Math.max(w, h) * 0.3, 0.2, 3.5), key: o.key ?? 0.6, flick: o.flick ?? 0,
  });
}

// roof truss carrying a big board
function roofBoard(ctx, k, name, w, yBase, h, o = {}) {
  const emit = o.emit ?? 4, cy = yBase + h * 0.5 + 0.5, px = w * 0.44;
  k.surf('metal', '#6a6e74', { wet: 0.7, rough: 0.1 });
  for (const s of [-1, 1]) {
    k.box(s * px, yBase + (h + 1.0) * 0.5, 0.55, 0.16, h + 1.0, 0.16);
    k.tube([[s * px, yBase, 0.55], [s * px * 0.5, yBase + h * 0.6, 0.55]], 0.05, 5);
  }
  k.box(0, yBase + h + 0.95, 0.55, w * 0.92, 0.14, 0.14);
  k.box(0, yBase + 0.1, 0.55, w * 0.92, 0.14, 0.14);
  k.surf('metal', '#232326', { wet: 0.7 });
  k.box(0, cy, 0.62, w + 0.1, h + 0.1, 0.16);
  k.sign(name, 0, cy, 0.71, w, h, 0, { emit, flick: o.flick ?? 0 });
  addLight(ctx, k, 0, cy, 1.25, {
    color: o.color ?? WARM, power: clamp(emit * w * h * 0.8, 1, 160),
    size: clamp(Math.max(w, h) * 0.3, 0.3, 4), key: o.key ?? 0.8, flick: o.flick ?? 0,
  });
}

// rooftop LED billboard on steel posts, facing -X (toward the canal end / final pull-back)
function roofBillboard(ctx, k, x, yBase, z, w, h, name, col) {
  k.at(x, yBase, z, -Math.PI / 2, () => {
    const cy = h * 0.5 + 0.6, px = w * 0.38;
    k.surf('metal', '#5a5e64', { wet: 0.7, rough: 0.1 });
    for (const s of [-1, 1]) {
      k.box(s * px, cy - 0.3, 0, 0.14, h + 0.6, 0.14);
      k.tube([[s * px, 0, 0], [s * px * 0.6, h * 0.5, 0]], 0.04, 5);
    }
    k.surf('metal', '#1a1a1e', { wet: 0.6 });
    k.box(0, cy, 0.05, w + 0.12, h + 0.12, 0.14);
    k.sign(name, 0, cy, 0.13, w, h, 0, { emit: 3 });
    k.surf('plain', col, { emit: 6, wet: 0.2 });
    const hw = w / 2 + 0.06, hh = h / 2 + 0.06;
    k.box(0, cy + hh, 0.14, w + 0.12, 0.05, 0.05);
    k.box(0, cy - hh, 0.14, w + 0.12, 0.05, 0.05);
    k.box(-hw, cy, 0.14, 0.05, h + 0.12, 0.05);
    k.box(hw, cy, 0.14, 0.05, h + 0.12, 0.05);
    addLight(ctx, k, 0, cy, 0.8, { color: col, power: 5, size: 1.4, key: 0.3 });
  });
}

// cool-lit glass stair tower projecting from a facade
function stairTower(ctx, k, x, y0, w, h) {
  const z1 = 1.7;
  k.surf('plain', '#0b0f14', { emit: 0.02, wet: 0.3 });
  k.box(x, y0 + h * 0.5, z1 * 0.5, w, h, z1);
  k.surf('plain', '#9fd8ff', { emit: 0.32, wet: 0.15 });
  k.quad([x - w / 2, y0, z1 + 0.01], [x + w / 2, y0, z1 + 0.01], [x + w / 2, y0 + h, z1 + 0.01], [x - w / 2, y0 + h, z1 + 0.01]);
  k.surf('metal', '#2a2e34', { wet: 0.6 });
  for (let i = 0; i <= 2; i++) k.box(x - w / 2 + i * w / 2, y0 + h * 0.5, z1 + 0.03, 0.06, h, 0.06);
  const nf = Math.max(2, Math.round(h / 3.1));
  for (let i = 1; i < nf; i++) k.box(x, y0 + i * h / nf, z1 + 0.03, w, 0.1, 0.08);
  addLight(ctx, k, x, y0 + h * 0.5, z1 + 0.7, { color: '#bfe4ff', power: 7, size: 1.3, key: 0.5 });
}

// timber terrace over the quay with a lantern row
function terrace(ctx, k, x, y, w) {
  k.surf('woodfine', '#6b4a30', { wet: 0.85 });
  k.box(x, y, 0.85, w, 0.12, 1.7);
  k.surf('metal', '#2a2a2c', { wet: 0.6 });
  k.box(x, y + 0.62, 1.66, w, 0.06, 0.06);
  const n = Math.max(4, Math.round(w / 0.35));
  for (let i = 0; i <= n; i++) k.box(x - w / 2 + i * w / n, y + 0.31, 1.66, 0.035, 0.62, 0.035);
  for (const s of [-1, 1]) k.box(x + s * (w / 2 - 0.05), y + 1.1, 1.5, 0.09, 2.2, 0.09);
  P.lanterns(ctx, k, 'l_red', x - w * 0.42, x + w * 0.42, y + 2.15, 1.45,
    Math.max(3, Math.round(w / 1.2)), { r: 0.13, h: 0.34, emit: 2.6, power: 0.9, key: 0.5 });
}

// alternating paper-lantern row under an eave: two interleaved P.lanterns calls so the names alternate
function lanternRow(ctx, k, x0, x1, y, z, step, o = {}) {
  const n = Math.max(2, Math.round((x1 - x0) / step) + 1);
  const s = (x1 - x0) / (n - 1);
  const opt = { r: 0.12, h: 0.3, emit: 6, power: 0.9, key: 0.4, ...o };
  const row = (name, first, count, zz) => {
    if (count <= 0) return;
    const a = count > 1 ? first : first - 0.03;
    const b = count > 1 ? first + (count - 1) * 2 * s : first + 0.03;
    P.lanterns(ctx, k, name, a, b, y, zz, count, opt);
  };
  row('l_white', x0, Math.ceil(n / 2), z);
  row('l_red', x0 + s, Math.floor(n / 2), z + 0.004);
}

// ---------------------------------------------------------------- near bank
// shared machiya shell: front wall with holes, body + roof, shopfront, hisashi eave
function nearShop(ctx, k, o) {
  const w = o.w, d = o.d, H = o.H;
  const sw = o.sw ?? (w - 1.2), sh = o.sh ?? 2.35, sx = o.sx ?? 0;
  const holes = [{ x: sx, y: 0, w: sw, h: sh }];
  const up = o.upper;
  if (up) {
    const n = up.n ?? 2, ww = up.ww ?? 1.0, wh = up.wh ?? 1.3, uy = up.y ?? 3.95;
    const gap = (w - n * ww) / (n + 1);
    for (let i = 0; i < n; i++) holes.push({ x: -w / 2 + gap + ww / 2 + i * (ww + gap), y: uy, w: ww, h: wh });
  }
  const surf = o.surf ?? 'plaster', tint = o.tint ?? '#ffffff';
  P.wall(k, w, 0, H, holes, { surf, tint, thick: 0.24, wet: 0.65 });
  k.at(0, 0, -0.05, 0, () => P.body(k, w - 0.1, H, d - 0.1, {
    surf, tint, roof: o.roof ?? 'tiled', parapet: 0.4, clutter: true, seed: o.seed ?? 1,
  }));
  P.shopfront(ctx, k, sx, sw, sh, {
    interior: o.interior ?? 'in_izakaya', emit: o.emit ?? 1.4, style: o.style ?? 'lattice',
    depth: o.depth ?? 1.0, frame: o.frame ?? '#1d1410', surf: o.shopSurf ?? 'woodfine',
    open: o.open ?? 0.4, light: true,
  });
  // warm spill from the doorway onto the wet pavement
  ctx.rig.add({ pos: k.toWorld(sx, 1.9, 0.7), color: '#ffb878', power: 5, size: 0.6, key: 0.4 });
  P.eave(k, 0, o.eaveY ?? 2.72, w + 0.24, o.eaveDepth ?? 0.95, {
    tint: o.eaveTint ?? '#ffffff', slope: 0.3, rafters: true, gutter: true, pipe: o.pipe ?? 1,
  });
  if (up) {
    const n = up.n ?? 2, ww = up.ww ?? 1.0, wh = up.wh ?? 1.3, uy = up.y ?? 3.95;
    const gap = (w - n * ww) / (n + 1);
    for (let i = 0; i < n; i++) P.windowUnit(ctx, k, -w / 2 + gap + ww / 2 + i * (ww + gap), uy, ww, wh, {
      glow: up.glow ?? 'win_shoji', emit: (up.emit ?? 1.8) * (i % 4 === 3 ? 0.12 : 1), style: up.style ?? 'sliding', light: up.light ?? false,
    });
  }
  if (o.noren) { const N = o.noren; P.noren(ctx, k, N[0], N[1] ?? 0, N[2], N[3], N[4], N[5] ?? {}); }
  if (o.lanterns) { const L = o.lanterns; P.lanterns(ctx, k, L[0], L[1], L[2], L[3], L[4], L[5], L[6] ?? {}); }
  if (o.sign) { const S = o.sign; P.wallSign(ctx, k, S[0], S[1] ?? 0, S[2], S[3], S[4] ?? {}); }
  if (o.props) o.props(ctx, k, w, d, H);
  P.clutterLow(k, -w / 2 + 0.3, w / 2 - 0.3, { seed: o.seed ?? 1, z: 0.42, density: o.clutter ?? 0.7 });
  P.pipes(k, -w / 2 + 0.22, 0, H, { n: 2, seed: o.seed ?? 1 });
  if (o.ac) P.acUnit(k, w / 2 - 0.65, H - 1.1, 0.34, { s: 1 });
}

function nearWagashi(ctx, k, w) {
  nearShop(ctx, k, {
    w, d: 3.4, H: 6.3, seed: 11, surf: 'plaster', tint: '#e9e3d7',
    interior: 'in_sweets', emit: 3.6, style: 'lattice', open: 0.5, depth: 1.0,
    upper: { n: 2, y: 4.15, ww: 1.0, wh: 1.25, style: 'lattice', glow: 'win_shoji', emit: 1.9 },
    eaveY: 2.75, eaveDepth: 1.0,
    sign: ['w_wagashi', 0, 3.18, 2.3, { emit: 0.85, lit: true, spots: 3, key: 0.5 }],
    noren: ['noren_plain', 0, 2.62, 2.6, 0.62, { panels: 4 }],
    lanterns: ['l_white', -1.5, 1.5, 2.5, 0.62, 2, { r: 0.15, h: 0.38, emit: 2.4, power: 0.8, key: 0.5 }],
    ac: true,
    props: (ctx, k, w) => {
      k.surf('woodfine', '#6a4a2e', { wet: 0.85 });
      k.box(0, 0.42, 0.74, 1.9, 0.07, 0.4);
      for (const s of [-1, 1]) k.box(s * 0.8, 0.21, 0.74, 0.08, 0.42, 0.34);
      k.surf('woodfine', '#4a3524', { wet: 0.7 });
      k.box(-w / 2 + 0.5, 1.55, 0.1, 0.55, 0.8, 0.05);
    },
  });
}

function nearTea(ctx, k, w) {
  nearShop(ctx, k, {
    w, d: 3.4, H: 6.6, seed: 12, surf: 'wood', tint: '#d6cbb6',
    interior: 'in_tea', emit: 3.4, style: 'glass', open: 0.3, depth: 1.1,
    upper: { n: 3, y: 4.0, ww: 0.85, wh: 1.3, style: 'lattice', glow: 'win_shoji', emit: 2.0 },
    eaveY: 2.8, eaveDepth: 1.05,
    sign: ['w_cha', 0, 3.22, 2.2, { emit: 0.8, lit: true, spots: 2 }],
    noren: ['noren_cha', 0, 2.66, 2.4, 0.7, { panels: 5 }],
    ac: true,
    props: (ctx, k, w) => {
      const bx = w / 2 - 0.75, bz = 0.62;
      k.surf('wood', '#7a5a38', { wet: 0.8 });
      k.lathe([[0, 0], [0.32, 0], [0.38, 0.12], [0.42, 0.45], [0.38, 0.78], [0.32, 0.9], [0, 0.9]], bx, 0, bz, 16);
      for (const hy of [0.16, 0.74]) {
        k.push(bx, hy, bz, 0, Math.PI / 2, 0);
        k.surf('metal', '#3a3a3a', { wet: 0.6 });
        k.torus(0, 0, 0, 0.4, 0.022, 16, 5);
        k.pop();
      }
      k.surf('woodfine', '#5a4028', { wet: 0.7 });
      k.box(-w / 2 + 0.7, 0.75, 0.45, 1.0, 0.06, 0.4);
      k.surf('metal', '#8a9a6a', { wet: 0.5 });
      for (let i = 0; i < 4; i++) k.cyl(-w / 2 + 0.35 + i * 0.22, 0.78, 0.45, 0.07, 0.07, 0.18, 8);
    },
  });
}

function nearSoba(ctx, k, w) {
  nearShop(ctx, k, {
    w, d: 6.4, H: 6.4, seed: 13, surf: 'plaster', tint: '#ded6c6',
    interior: 'in_izakaya', emit: 3.4, style: 'lattice', open: 0.55, depth: 1.1,
    upper: { n: 2, y: 4.1, ww: 1.0, wh: 1.25, style: 'sliding', glow: 'win_shoji', emit: 1.8 },
    eaveY: 2.7, eaveDepth: 1.1,
    noren: ['noren_plain', 0, 2.58, 2.8, 0.66, { panels: 5 }],
    lanterns: ['l_plain', -1.7, 1.7, 2.45, 0.72, 3, { r: 0.16, h: 0.4, emit: 2.6, power: 1.0, key: 0.6 }],
    ac: true,
    props: (ctx, k, w) => {
      const cx = 1.15, cz = 0.62;
      // dark timber display case: base, posts, two lit shelves of bowls, glazed front, cloth top
      k.surf('woodfine', '#241812', { wet: 0.7 });
      k.box(cx, 0.34, cz, 1.3, 0.68, 0.72);
      for (const sx of [-1, 1]) for (const sz of [-1, 1])
        k.box(cx + sx * 0.6, 1.06, cz + sz * 0.31, 0.07, 0.78, 0.07);
      k.surf('woodfine', '#3a2a1a', { wet: 0.6 });
      k.box(cx, 0.7, cz, 1.24, 0.05, 0.68);
      k.box(cx, 1.08, cz, 1.24, 0.04, 0.68);
      // lit display back: dark cavity, warm vertical slats, one thin light tube along the top of each shelf
      k.surf('plain', '#140e08', { emit: 0.05, wet: 0.2 });
      k.quad([cx - 0.56, 0.73, cz - 0.305], [cx + 0.56, 0.73, cz - 0.305], [cx + 0.56, 1.43, cz - 0.305], [cx - 0.56, 1.43, cz - 0.305]);
      k.surf('woodfine', '#7a5230', { wet: 0.5 });
      for (let i = 0; i < 13; i++) {
        const sx = cx - 0.54 + i * 0.09;
        k.box(sx, 0.89, cz - 0.29, 0.05, 0.32, 0.02);
        k.box(sx, 1.27, cz - 0.29, 0.05, 0.32, 0.02);
      }
      k.surf('plain', '#ffd9a8', { emit: 6, wet: 0 });
      k.box(cx, 1.04, cz - 0.285, 1.12, 0.02, 0.02);
      k.box(cx, 1.42, cz - 0.285, 1.12, 0.02, 0.02);
      const food = ['#b8a888', '#8a4a3a', '#5a6a4a', '#c8c0b0', '#7a5a3a'];
      for (let s = 0; s < 2; s++) {
        const sy = s === 0 ? 0.725 : 1.105;
        for (let i = 0; i < 5; i++) {
          const bx = cx - 0.48 + i * 0.24;
          k.surf('plain', food[(i + s) % 5], { wet: 0.4 });
          if (i % 2 === 0) k.lathe([[0, 0], [0.055, 0], [0.08, 0.035], [0.07, 0.065], [0, 0.065]], bx, sy, cz + 0.05, 8);
          else k.cyl(bx, sy, cz + 0.05, 0.085, 0.085, 0.018, 10);
          k.surf('plain', '#d8d0c0', { wet: 0.3 });
          k.sphere(bx, sy + 0.07, cz + 0.05, 0.035, 6, 0.6);
        }
      }
      // glazed front: dark glossy rails and mullions, contents stay visible between them
      k.surf('plain', '#07090c', { emit: 0.02, wet: 1.0, rough: -0.4 });
      k.box(cx, 0.72, cz + 0.345, 1.24, 0.05, 0.03);
      k.box(cx, 1.45, cz + 0.345, 1.24, 0.05, 0.03);
      k.box(cx, 1.08, cz + 0.345, 1.24, 0.03, 0.03);
      for (const mx of [-0.41, 0, 0.41]) k.box(cx + mx, 1.085, cz + 0.345, 0.035, 0.76, 0.03);
      // sloping cloth-covered top
      k.surf('cloth', '#2a3a5a', { wet: 0.6 });
      k.quad([cx - 0.68, 1.47, cz + 0.4], [cx + 0.68, 1.47, cz + 0.4], [cx + 0.68, 1.62, cz - 0.36], [cx - 0.68, 1.62, cz - 0.36]);
      k.surf('cloth', '#22304a', { wet: 0.6 });
      k.box(cx, 1.44, cz + 0.4, 1.36, 0.1, 0.04);
      addLight(ctx, k, cx, 1.1, cz + 0.55, { color: WARM, power: 3.0, size: 0.5, key: 0.4 });
      k.surf('woodfine', '#3a2a1a', { wet: 0.7 });
      k.box(-w / 2 + 0.5, 1.5, 0.12, 0.5, 0.9, 0.06);
    },
  });
  projSign(ctx, k, 'b_soba', -w / 2 + 1.8, 3.6, 1.9, { emit: 2.2, key: 0.8, color: WARM });
}

function nearSake(ctx, k, w) {
  nearShop(ctx, k, {
    w, d: 6.4, H: 7.2, seed: 14, surf: 'plaster', tint: '#f0ece2',
    interior: 'in_izakaya', emit: 3.2, style: 'lattice', open: 0.35, sw: 3.0, sx: -0.5, depth: 1.0,
    upper: { n: 2, y: 4.3, ww: 0.9, wh: 1.2, style: 'grille', glow: 'win_shoji', emit: 1.7 },
    eaveY: 2.85, eaveDepth: 1.0,
    sign: ['w_sakagura', 0, 3.35, 2.6, { emit: 0.9, lit: true, spots: 3, key: 0.5 }],
    noren: ['noren_sake', -0.5, 2.7, 2.4, 0.6, { panels: 4 }],
    lanterns: ['l_sake', -2.0, 1.6, 2.6, 0.66, 3, { r: 0.15, h: 0.4, emit: 2.4, power: 0.9, key: 0.5 }],
    ac: true,
    props: (ctx, k, w) => {
      k.surf('tile', '#1c1c22', { wet: 0.75 });
      k.box(-w / 2 + 0.62, 1.3, 0.035, 1.24, 2.6, 0.07);
      k.box(w / 2 - 0.62, 1.3, 0.035, 1.24, 2.6, 0.07);
      k.surf('woodfine', '#4a3524', { wet: 0.7 });
      k.box(-w / 2 + 0.55, 3.85, 0.5, 0.07, 0.07, 1.0);
      k.surf('wood', '#3a4a2a', { wet: 0.9 });
      k.sphere(-w / 2 + 0.55, 3.4, 0.95, 0.26, 10, 1.0);
      k.surf('wood', '#2e3a22', { wet: 0.9 });
      for (let i = 0; i < 6; i++) {
        const a = i / 6 * Math.PI * 2;
        k.tube([[-w / 2 + 0.55, 3.62, 0.95], [-w / 2 + 0.55 + Math.cos(a) * 0.24, 3.2 + Math.sin(a) * 0.1, 0.95 + Math.sin(a) * 0.24]], 0.02, 4);
      }
      for (let row = 0; row < 3; row++) {
        for (let i = 0; i < 3 - row; i++) {
          const bx = 1.3 + i * 0.6 + row * 0.3, by = 0.3 + row * 0.58;
          k.push(bx, by, 0.42, 0, Math.PI / 2, 0);
          k.surf('wood', '#c8b48a', { wet: 0.6 });
          k.cyl(0, -0.28, 0, 0.28, 0.28, 0.56, 12);
          k.surf('plain', row === 0 ? '#e8e2d0' : row === 1 ? '#9a2020' : '#1a1a1a', { wet: 0.4 });
          k.cyl(0, 0.28, 0, 0.26, 0.26, 0.02, 12);
          k.pop();
        }
      }
    },
  });
}

function nearGenerated(ctx, k, w, r, i, simple, row) {
  const floors = simple ? 2 : (r.chance(0.35) ? 3 : 2);
  const fH = 2.75;
  const H = 2.9 + fH * (floors - 1) + r.range(-0.15, 0.35);
  const d = 6.2;
  const surf = r.pick(['plaster', 'wood', 'brick', 'concrete', 'tile', 'mosaic']);
  const tint = r.pick(['#ffffff', '#e8e0d0', '#d8d0c0', '#c8c0b0', '#b8b0a0']);
  const isShop = !simple && r.chance(0.72);
  const sw = w - 1.2, sh = 2.35;
  const holes = isShop ? [{ x: 0, y: 0, w: sw, h: sh }] : [];
  const nUp = Math.max(1, Math.round(w / 1.9));
  const ww = 0.95, wh = 1.25, gap = (w - nUp * ww) / (nUp + 1), upY = 3.85;
  for (let f = 0; f < floors - 1; f++)
    for (let c = 0; c < nUp; c++)
      holes.push({ x: -w / 2 + gap + ww / 2 + c * (ww + gap), y: upY + f * fH, w: ww, h: wh });
  P.wall(k, w, 0, H, holes, { surf, tint, thick: 0.24, wet: 0.65 });
  k.at(0, 0, -0.05, 0, () => P.body(k, w - 0.1, H, d - 0.1, {
    surf, tint, roof: r.chance(0.6) ? 'tiled' : 'flat', parapet: 0.4, clutter: !simple, seed: i + 1,
  }));
  if (isShop) {
    P.shopfront(ctx, k, 0, sw, sh, {
      interior: r.pick(['in_izakaya', 'in_sweets', 'in_laundry']), emit: r.range(2.2, 3.2),
      style: r.pick(['lattice', 'glass', 'open']), depth: 1.0, open: r.range(0.2, 0.6), light: true,
    });
    P.eave(k, 0, 2.72, w + 0.2, 0.9, { slope: 0.3, pipe: r.sign() });
    if (row) lanternRow(ctx, k, -w / 2 + 0.4, w / 2 - 0.4, 2.35, 0.85, 1.2);
    if (r.chance(0.6)) P.noren(ctx, k, r.pick(['noren_plain', 'noren_cha', 'noren_sake']), 0, 2.6, sw * 0.8, 0.6, { panels: 4 });
  } else {
    P.shutter(k, 0, sw, sh, { tint: r.pick(['#6f7a80', '#5a6468', '#7a7060']) });
  }
  const coolWin = i % 5 === 0;
  for (let f = 0; f < floors - 1; f++) {
    for (let c = 0; c < nUp; c++) {
      const lit = r.chance(0.6);
      const g = r.chance(0.7);
      P.windowUnit(ctx, k, -w / 2 + gap + ww / 2 + c * (ww + gap), upY + f * fH, ww, wh, {
        glow: coolWin ? 'win_curtain' : (g ? 'win_shoji' : 'win_curtain'),
        emit: lit ? r.range(2.6, 3.4) : 0.0,
        style: r.pick(['sliding', 'sash', 'lattice']), light: lit && r.chance(0.25),
      });
    }
  }
  if (!simple && r.chance(0.8)) {
    const name = ctx.signQueue.next(r);
    const col = SEQ[i % 7];
    if (r.chance(0.5)) projSign(ctx, k, name, -w / 2 + 0.45, r.range(3.2, 4.2), r.range(1.2, 2.0), { emit: r.range(2.5, 4.5), key: 0.6, color: col });
    else P.wallSign(ctx, k, name, 0, 3.1, Math.min(w - 1.0, 2.4), { emit: r.range(0.8, 1.6), lit: r.chance(0.5), spots: r.int(0, 2), flick: r.chance(0.3) ? r.int(1, 7) : 0 });
  }
  // every second generated house: one two-sided vertical neon projecting 0.9 m over the quay
  if (!simple && i % 2 === 0) {
    const rn = rng(5000 + i);
    const nm = ctx.nearNeon.next(rn);
    const col = NEAR_NEON[i % NEAR_NEON.length];
    const h = rn.range(2.2, 3.4);
    const white = rn.chance(0.3);
    projSign(ctx, k, nm, w / 2 - 0.8, 3.2 + h * 0.5 + rn.range(0, 0.7), h, {
      emit: white ? 2.2 : 4.5, key: 0.3, color: col, proj: 0.9, power: rn.range(3, 6),
    });
  }
  // every third house: thin neon tube along the roof edge
  if (!simple && i % 3 === 0) {
    const col = NEON4[i % 4];
    k.surf('plain', col, { emit: 6, wet: 0.2 });
    k.box(0, H + 0.03, 0.07, w - 0.2, 0.05, 0.05);
    addLight(ctx, k, 0, H + 0.3, 0.9, { color: col, power: 3, size: 1.0, key: 0.3 });
  }
  if (!simple) {
    P.clutterLow(k, -w / 2 + 0.3, w / 2 - 0.3, { seed: i + 1, z: 0.42, density: 0.6 });
    P.pipes(k, -w / 2 + 0.22, 0, H, { n: 2, seed: i + 1 });
    if (r.chance(0.5)) P.acUnit(k, w / 2 - 0.6, H - 1.0, 0.34, { s: 1 });
  }
  return H;
}

// end-of-row houses seen in the final pull-back: lit shoji on both floors, lanterns, one tall sign
function nearEndHouse(ctx, k, w, r, i) {
  const H = 6.2, d = 5.2;
  const dx = -w / 2 + 0.7;
  const nG = Math.max(2, Math.round((w - 1.75) / 1.5));
  const gw = 0.95, gh = 1.65, gy = 0.6;
  const x0 = -w / 2 + 1.35, winW = w - 1.75;
  const gapG = Math.max(0.12, (winW - nG * gw) / (nG + 1));
  const nU = Math.max(2, Math.round(w / 1.8));
  const uw = 1.0, uh = 1.3, uy = 3.95;
  const gapU = (w - nU * uw) / (nU + 1);
  const holes = [{ x: dx, y: 0, w: 0.95, h: 2.1 }];
  for (let c = 0; c < nG; c++) holes.push({ x: x0 + gapG + gw / 2 + c * (gw + gapG), y: gy, w: gw, h: gh });
  for (let c = 0; c < nU; c++) holes.push({ x: -w / 2 + gapU + uw / 2 + c * (uw + gapU), y: uy, w: uw, h: uh });
  P.wall(k, w, 0, H, holes, { surf: 'plaster', tint: '#c9c2b4', thick: 0.24, wet: 0.65 });
  k.at(0, 0, -0.05, 0, () => P.body(k, w - 0.1, H, d - 0.1, {
    surf: 'plaster', tint: '#c9c2b4', roof: 'tiled', parapet: 0.35, clutter: true, seed: i + 1,
  }));
  // door: lit shoji panel in a dark timber frame
  k.surf('woodfine', '#241812', { wet: 0.4 });
  k.box(dx, 1.05, -0.07, 1.0, 2.1, 0.12);
  k.sign('win_shoji', dx, 1.12, 0.004, 0.8, 1.86, 0, { emit: 2.1, wet: 0.3 });
  k.surf('metal', '#8a9094', { wet: 0.4 });
  k.box(dx + 0.36, 1.05, 0.02, 0.03, 0.22, 0.03);
  for (let c = 0; c < nG; c++) {
    P.windowUnit(ctx, k, x0 + gapG + gw / 2 + c * (gw + gapG), gy, gw, gh, {
      glow: 'win_shoji', emit: r.range(1.7, 2.2), style: 'lattice', light: c === 0,
    });
  }
  for (let c = 0; c < nU; c++) {
    P.windowUnit(ctx, k, -w / 2 + gapU + uw / 2 + c * (uw + gapU), uy, uw, uh, {
      glow: 'win_shoji', emit: c === nU - 1 ? 0.15 : r.range(1.6, 2.2), style: 'lattice', light: c === 0,
    });
  }
  P.eave(k, 0, 2.78, w + 0.22, 0.95, { slope: 0.3, rafters: true, gutter: true, pipe: 1 });
  P.lanterns(ctx, k, 'l_red', -w / 2 + 0.45, w / 2 - 0.45, 2.52, 0.6, Math.max(3, Math.round(w / 1.1)),
    { r: 0.14, h: 0.36, emit: 2.6, power: 1.0, key: 0.6 });
  projSign(ctx, k, ctx.signQueue.next(r), -w / 2 + 0.42, 3.5, 2.7, { emit: 3.2, key: 0.8, color: WARM });
  P.clutterLow(k, -w / 2 + 0.3, w / 2 - 0.3, { seed: i + 1, z: 0.42, density: 0.6 });
  P.pipes(k, -w / 2 + 0.22, 0, H, { n: 2, seed: i + 1 });
  ctx.rig.add({ pos: k.toWorld(dx, 1.9, 0.7), color: '#ffb878', power: 5, size: 0.6, key: 0.4 });
  return H;
}

// ---------------------------------------------------------------- far bank
function farBlock(ctx, k, w, o) {
  const r = rng(o.seed | 0);
  const floors = o.floors ?? r.int(3, 6);
  const fH = o.fH ?? 3.15;
  const H = floors * fH;
  const d = o.d ?? 10;
  const surf = o.surf ?? r.pick(['concrete', 'panel', 'tile', 'brick', 'corrugated', 'mosaic', 'metal', 'plaster']);
  const tint = o.tint ?? r.pick(['#ffffff', '#d8d8dc', '#c0c4c8', '#b0b4b8', '#9a9ea4', '#e0dcd4']);
  const cols = o.cols ?? Math.max(2, Math.floor((w - 0.8) / 1.8));
  const g = 0.55;
  const ww = Math.max(0.6, (w - 0.9 - (cols - 1) * g) / cols);
  const wh = fH - 1.55;
  const gKind = o.gKind ?? r.pick(['shop', 'shop', 'shutter', 'glass']);
  const gw = w - 0.9, gh = 3.0;
  const holes = [];
  if (gKind !== 'solid') holes.push({ x: 0, y: 0, w: gw, h: gh });
  for (let f = 1; f < floors; f++)
    for (let c = 0; c < cols; c++)
      holes.push({ x: -w / 2 + 0.45 + ww / 2 + c * (ww + g), y: f * fH + 0.8, w: ww, h: wh });
  P.wall(k, w, 0, H, holes, { surf, tint, thick: 0.3, wet: 0.6 });
  k.at(0, 0, -0.06, 0, () => P.body(k, w - 0.12, H, d - 0.12, {
    surf, tint, roof: o.roof ?? 'flat', parapet: 0.5, clutter: true, seed: o.seed ?? 1,
  }));
  if (gKind === 'shop') {
    P.shopfront(ctx, k, 0, gw, gh, {
      interior: o.gInterior ?? r.pick(['in_izakaya', 'in_laundry', 'in_sweets']),
      emit: o.gEmit ?? r.range(1.2, 2.0), style: r.pick(['glass', 'open', 'lattice']),
      depth: 1.4, open: r.range(0.3, 0.7), light: true,
    });
  } else if (gKind === 'shutter') {
    P.shutter(k, 0, gw, gh, { tint: r.pick(['#6f7a80', '#5a6468', '#7a7060']) });
  } else if (gKind === 'glass') {
    k.surf('plain', '#0a0c10', { emit: 0.05, wet: 0.3 });
    k.quad([-gw / 2, 0.1, 0.02], [gw / 2, 0.1, 0.02], [gw / 2, gh - 0.1, 0.02], [-gw / 2, gh - 0.1, 0.02]);
    k.surf('metal', '#2a2a2e', { wet: 0.6 });
    for (let i = 0; i <= 4; i++) k.box(-gw / 2 + i * gw / 4, gh / 2, 0.06, 0.07, gh, 0.1);
    k.box(0, gh - 0.1, 0.06, gw, 0.12, 0.12);
    k.box(0, 0.08, 0.06, gw, 0.16, 0.14);
  }
  const winLit = o.winLit ?? 0.32, winEmit = o.winEmit ?? [0.45, 1.3];
  for (let f = 1; f < floors; f++) {
    for (let c = 0; c < cols; c++) {
      const lit = r.chance(winLit);
      P.windowUnit(ctx, k, -w / 2 + 0.45 + ww / 2 + c * (ww + g), f * fH + 0.8, ww, wh, {
        glow: r.chance(0.3) ? 'win_shoji' : 'win_curtain', emit: lit ? r.range(winEmit[0], winEmit[1]) : 0.0,
        style: r.pick(['sliding', 'sash', 'grille', 'lattice']), light: lit && r.chance(0.25),
      });
    }
  }
  if (o.props) o.props(ctx, k, w, H, r);
  if (o.signs) for (const s of o.signs) s(ctx, k, w, H, r);
  if (o.roof !== 'tiled' && r.chance(0.7)) {
    const sx = w * 0.22, sz = -d * 0.3;
    k.surf('concrete', '#b8b4ac', { wet: 0.5 });
    k.box(sx, H + 0.9, sz, 1.8, 1.8, 2.0);
    k.surf('plain', '#ffd9a0', { emit: 0.7, wet: 0.2 });
    k.quad([sx - 0.4, H + 0.3, sz + 1.01], [sx + 0.4, H + 0.3, sz + 1.01], [sx + 0.4, H + 1.3, sz + 1.01], [sx - 0.4, H + 1.3, sz + 1.01]);
  }
  if ((o.seed | 0) % 2 === 0) {
    const nc = NEON4[((o.seed | 0) >> 1) % 4];
    k.surf('plain', nc, { emit: 9, wet: 0.2 });
    k.box(0, H + 0.05, 0.08, w - 0.3, 0.05, 0.05);
    k.box(0, 3.42, 0.08, w - 0.3, 0.05, 0.05);
    addLight(ctx, k, 0, H + 0.4, 1.5, { color: nc, power: clamp(w * 2.5, 6, 90), size: 1.6, key: 0.9 });
    addLight(ctx, k, 0, 3.7, 1.2, { color: nc, power: clamp(w * 1.6, 4, 60), size: 1.2, key: 0.6 });
  }
  P.pipes(k, -w / 2 + 0.25, 0, H, { n: 3, seed: o.seed ?? 1 });
  if (r.chance(0.6)) P.acUnit(k, w / 2 - 0.7, H - 1.2, 0.36, { s: 1 });
  return H;
}

function farGenerated(ctx, k, w, r, i) {
  const floors = r.int(3, 7), fH = r.range(2.9, 3.4);
  const surf = r.pick(['concrete', 'panel', 'tile', 'brick', 'corrugated', 'mosaic', 'metal', 'plaster']);
  const tint = r.pick(['#ffffff', '#d8d8dc', '#c0c4c8', '#b0b4b8', '#9a9ea4', '#e0dcd4', '#8a8e94']);
  const col = SEQ[i % 7];
  const n1 = ctx.signQueue.next(r), n2 = ctx.signQueue.next(r);
  return farBlock(ctx, k, w, {
    seed: 100 + i, floors, fH, surf, tint,
    gKind: 'shop', gEmit: r.range(2.0, 2.8),
    gInterior: r.pick(['in_izakaya', 'in_laundry', 'in_sweets']),
    signs: [
      (ctx, k, w, H) => {
        const y = clamp(r.range(5, 10), 3.0, Math.max(3.2, H - 2.0));
        projSign(ctx, k, n1, -w / 2 + 0.5, y, r.range(3, 6), { emit: r.range(6, 9), key: 1.0, color: col });
      },
      (ctx, k, w, H) => {
        const y = clamp(r.range(3.5, H - 1.5), 3.2, Math.max(3.4, H - 1.2));
        boardSign(ctx, k, n2, r.range(-w / 4, w / 4), y, r.range(1.6, Math.min(w - 0.6, 3.2)), { emit: r.range(3.5, 6), color: col, key: 0.8 });
      },
    ],
    props: (ctx, k, w, H) => {
      if (r.chance(0.4)) P.balcony(k, 0, r.range(3.2, Math.max(3.4, H - 2)), w - 0.8, { depth: 0.7, rail: '#3a3a3c', laundry: r.chance(0.4), seed: i });
    },
  });
}

// handpicked far-bank fronts
function farA(ctx, k, w) {
  // two boards stacked on the right half, projecting sign on the left: no shared x or y
  const aR = aspectOf('n_rain');
  const hR = 4.2, wR = clamp(hR * aR, 1.0, 2.4);
  const topR = 3.3 + hR;
  const hB = clamp(12.6 - 0.4 - (topR + 0.6), 1.5, 3.8);
  const yB = topR + 0.6 + hB * 0.5;
  return farBlock(ctx, k, w, {
    seed: 201, floors: 4, fH: 3.15, surf: 'concrete', tint: '#c8c8cc', gKind: 'shop', gInterior: 'in_izakaya', gEmit: 2.4,
    signs: [
      (ctx, k) => projSign(ctx, k, ctx.signQueue.next(rng(301)), -1.2, 6.5, 4.5, { emit: 7, key: 1.0, color: WARM }),
      (ctx, k) => boardSign(ctx, k, 'n_rain', 1.0, 3.3 + hR * 0.5, wR, { emit: 0.85, lit: true, spots: 3, key: 0.5, h: hR }),
      (ctx, k) => boardSign(ctx, k, 'bb_travel', 1.0, yB, 2.4, { emit: 3.5, color: WARM, key: 0.8, h: hB }),
    ],
  });
}
function farB(ctx, k, w) {
  return farBlock(ctx, k, w, {
    seed: 202, floors: 3, fH: 3.6, surf: 'wood', tint: '#8a4a3a', gKind: 'shop', gInterior: 'in_izakaya', gEmit: 2.4,
    signs: [(ctx, k) => projSign(ctx, k, 'n_sake', -3.05, 7.5, 5.0, { emit: 7, key: 1.0, color: MAG })],
    props: (ctx, k, w) => {
      // balconies and lanterns kept right of the projecting sign, left of farC's board
      for (const y of [3.5, 7.1]) {
        P.balcony(k, 0.7, y, 3.2, { depth: 0.75, rail: '#8a1a1a', seed: 3 });
        P.lanterns(ctx, k, 'l_red', -2.3, 2.2, y + 2.3, 0.85, 6, { r: 0.14, h: 0.36, emit: 2.8, power: 1.1, key: 0.6 });
      }
    },
  });
}
function farC(ctx, k, w) {
  // n_gokuraku centred; balconies + red lanterns + warm lit windows flank it, violet roof tube
  return farBlock(ctx, k, w, {
    seed: 203, floors: 3, fH: 3.5, surf: 'panel', tint: '#3a3a40', gKind: 'shop', gInterior: 'in_izakaya', gEmit: 2.4,
    winLit: 0.85, winEmit: [2.6, 3.2],
    signs: [
      (ctx, k) => boardSign(ctx, k, 'n_gokuraku', 0, 7.5, 3.0, { emit: 4.2, color: WARM, key: 1.0 }),
    ],
    props: (ctx, k, w, H) => {
      for (const s of [-1, 1]) {
        const bx = s * 2.6;
        for (const by of [3.6, 7.1]) {
          P.balcony(k, bx, by, 1.4, { depth: 0.7, rail: '#8a1a1a', seed: 23 });
          P.lanterns(ctx, k, 'l_red', bx - 0.6, bx + 0.6, by + 2.3, 0.85, 3, { r: 0.14, h: 0.36, emit: 2.8, power: 1.1, key: 0.6 });
        }
      }
      k.surf('plain', VIO, { emit: 6, wet: 0.2 });
      k.box(0, H + 0.05, 0.08, w - 0.3, 0.05, 0.05);
      addLight(ctx, k, 0, H + 0.4, 1.5, { color: VIO, power: 6, size: 1.4, key: 0.3 });
    },
  });
}
function farD(ctx, k, w) {
  const aG = aspectOf('b_gyoza');
  const hG = 4.0, wG = clamp(hG * aG, 1.0, 2.0);
  return farBlock(ctx, k, w, {
    seed: 204, floors: 3, fH: 3.2, surf: 'tile', tint: '#d8d4c8', gKind: 'shop', gInterior: 'in_izakaya', gEmit: 2.4,
    signs: [
      (ctx, k) => projSign(ctx, k, 'n_sushi', -2.0, 6.2, 4.6, { emit: 7, key: 1.0, color: CYAN }),
      (ctx, k) => boardSign(ctx, k, 'b_gyoza', 0, 7.4, wG, { emit: 4.0, color: CYAN, h: hG }),
      // relocated tall LED board: right end of farD, >=0.5 m clear on every side
      (ctx, k) => projSign(ctx, k, ctx.signQueue.next(rng(303)), 2.0, 6.5, 4.5, { emit: 7, key: 1.0, color: MAG }),
    ],
  });
}
function farE(ctx, k, w) {
  return farBlock(ctx, k, w, {
    seed: 205, floors: 4, fH: 3.25, surf: 'concrete', tint: '#b0b0b8', gKind: 'shop', gInterior: 'in_laundry', gEmit: 2.4,
    signs: [
      (ctx, k) => projSign(ctx, k, ctx.signQueue.next(rng(305)), -3.0, 7.0, 5.0, { emit: 7, key: 1.0, color: WARM }),
      (ctx, k) => boardSign(ctx, k, 'bb_koi', 0.8, 10.0, 5.0, { emit: 2.2, color: WARM, key: 1.0, h: 3.9 }),
    ],
  });
}
function farF(ctx, k, w) {
  const aT = aspectOf('led_ticker');
  const wT = clamp(3.0 * aT, 1.5, 5.0);
  return farBlock(ctx, k, w, {
    seed: 206, floors: 3, fH: 3.3, surf: 'corrugated', tint: '#9aa0a8', gKind: 'shop', gInterior: 'in_laundry', gEmit: 2.4,
    signs: [
      (ctx, k) => projSign(ctx, k, ctx.signQueue.next(rng(306)), -3.5, 6.0, 4.5, { emit: 7, key: 1.0, color: GREEN }),
      (ctx, k) => boardSign(ctx, k, 'led_ticker', 1.0, 6.2, wT, { emit: 5.0, color: GREEN, key: 1.0 }),
    ],
    props: (ctx, k, w) => P.balcony(k, 1.2, 3.6, 5.0, { depth: 0.7, rail: '#3a3a3c', seed: 6 }),
  });
}
function farG(ctx, k, w) {
  return farBlock(ctx, k, w, {
    seed: 207, floors: 4, fH: 3.25, surf: 'brick', tint: '#a89888', gKind: 'shop', gInterior: 'in_izakaya', gEmit: 2.4,
    signs: [(ctx, k, w) => projSign(ctx, k, ctx.signQueue.next(rng(307)), -w / 2 + 0.5, 6.5, 5.0, { emit: 7, key: 1.0, color: VIO })],
    props: (ctx, k, w, H) => roofBoard(ctx, k, 'bb_future', 5.6, H, 3.0, { emit: 4.5, color: VIO, key: 1.0 }),
  });
}
function farH(ctx, k, w) {
  const aF = aspectOf('b_floors');
  const wF = clamp(4.0 * aF, 1.2, 2.4);
  return farBlock(ctx, k, w, {
    seed: 208, floors: 5, fH: 3.1, surf: 'panel', tint: '#c8ccd4', gKind: 'shop', gInterior: 'in_sweets', gEmit: 2.4,
    signs: [
      (ctx, k) => projSign(ctx, k, 'n_hotel', -2.45, 8.0, 5.0, { emit: 7, key: 1.0, color: WARM }),
      (ctx, k) => boardSign(ctx, k, 'b_floors', -0.6, 4.6, wF, { emit: 4.0, color: WARM }),
    ],
    props: (ctx, k, w, H) => stairTower(ctx, k, w / 2 - 0.9, 0, 1.6, H - 0.5),
  });
}
function farI(ctx, k, w) {
  return farBlock(ctx, k, w, {
    seed: 209, floors: 3, fH: 3.4, surf: 'wood', tint: '#7a5a44', gKind: 'shop', gInterior: 'in_izakaya', gEmit: 2.4,
    signs: [
      (ctx, k) => projSign(ctx, k, 'n_yokocho', -2.5, 7.0, 5.0, { emit: 7, key: 1.0, color: MAG }),
      (ctx, k) => {
        const nm = ctx.signQueue.next(rng(309));
        const wB = clamp(3.5 * aspectOf(nm), 1.0, 1.8);
        boardSign(ctx, k, nm, 2.0, 3.4, wB, { emit: 3.5, color: MAG });
      },
    ],
    // terraces narrowed and shifted left so the projecting sign and the board stay clear
    props: (ctx, k, w) => { terrace(ctx, k, -0.6, 4.0, 3.0); terrace(ctx, k, -0.6, 7.3, 2.6); },
  });
}
function farJ(ctx, k, w) {
  const aC = aspectOf('b_coin');
  const wC = clamp(3.5 * aC, 1.0, 2.0);
  return farBlock(ctx, k, w, {
    seed: 210, floors: 4, fH: 3.25, surf: 'metal', tint: '#b8bcc4', gKind: 'shop', gInterior: 'in_laundry', gEmit: 2.4,
    signs: [
      (ctx, k) => projSign(ctx, k, ctx.signQueue.next(rng(310)), -2.4, 6.0, 4.5, { emit: 7, key: 1.0, color: WARM }),
      (ctx, k) => boardSign(ctx, k, 'b_coin', 0, 3.6, wC, { emit: 3.0, color: WARM }),
    ],
    props: (ctx, k, w, H) => roofBoard(ctx, k, 'b_denki', 6.0, H, 2.5, { emit: 4.0, color: WARM, key: 1.0 }),
  });
}

// ---------------------------------------------------------------- assembly
export function build(ctx) {
  const { rig } = ctx;
  rig.blocks ??= [];
  ctx.signQueue = makeSignQueue(rng(4242));
  ctx.nearNeon = makeSignQueue(rng(9090));
  ctx.nearHouses = [];
  const kits = { nearA: new Kit(), nearB: new Kit(), farA: new Kit(), farB: new Kit() };
  const nk = x => (x < NEAR_SPLIT ? kits.nearA : kits.nearB);
  const fk = x => (x < FAR_SPLIT ? kits.farA : kits.farB);

  // near bank: four handpicked fronts
  const nearSpecs = [
    { x0: 3.2, x1: 7.9, fn: nearWagashi, h: 6.3, d: 3.4 },
    { x0: 7.9, x1: 12.5, fn: nearTea, h: 6.6, d: 3.4 },
    { x0: 12.5, x1: 17.4, fn: nearSoba, h: 6.4, d: 6.4 },
    { x0: 17.4, x1: 23.0, fn: nearSake, h: 7.2, d: 6.4 },
  ];
  for (const s of nearSpecs) {
    const xc = (s.x0 + s.x1) / 2, w = s.x1 - s.x0, k = nk(xc);
    k.at(xc, 0, 0, Math.PI, () => {
      s.fn(ctx, k, w);
      lanternRow(ctx, k, -w / 2 + 0.45, w / 2 - 0.45, 2.35, 0.92, 0.75);
    });
    occlude(ctx, 'near', s.x0, s.x1, s.h, s.d);
    ctx.nearHouses.push({ x0: s.x0, x1: s.x1, H: s.h });
  }

  // near bank: generated row 23..100
  {
    const r = rng(777);
    let x = 23.0, i = 0;
    while (x < 99) {
      const w = clamp(r.range(4.2, 7.0), 3.6, 100 - x);
      if (100 - x - w < 3.6) break;
      const xc = x + w / 2, k = nk(xc);
      let H = 6;
      const row = i % 2 === 0 && x < 60;
      k.at(xc, 0, 0, Math.PI, () => { H = nearGenerated(ctx, k, w, r, i, false, row); });
      occlude(ctx, 'near', x, x + w, H, 6.2);
      ctx.nearHouses.push({ x0: x, x1: x + w, H });
      x += w; i++;
    }
  }

  // rooftop LED billboards facing -X toward the final pull-back
  const roofAds = [
    [16, 'bb_city', MAG, 4.6, 2.8],
    [34, 'bb_wave', CYAN, 4.2, 2.6],
    [58, 'bb_future', VIO, 5.0, 3.0],
  ];
  for (const [tx, nm, col, bw, bh] of roofAds) {
    const hs = ctx.nearHouses.find(hh => tx >= hh.x0 && tx <= hh.x1);
    const H = hs ? hs.H : 7;
    roofBillboard(ctx, nk(tx), tx, H, 2.0, bw, bh, nm, col);
  }

  // near bank: simpler houses behind the alley, -3.2..-22
  {
    const r = rng(991);
    let x = -3.2, i = 0;
    while (x > -22) {
      const w = clamp(r.range(4.0, 6.0), 3.5, x + 22);
      if (x - w < -22) break;
      const xc = x - w / 2, k = nk(xc);
      let H = 6;
      k.at(xc, 0, 0, Math.PI, () => { H = nearEndHouse(ctx, k, w, r, i); });
      occlude(ctx, 'near', x - w, x, H, 6.2);
      x -= w; i++;
    }
  }

  // far bank: handpicked fronts -12..52
  const farSpecs = [
    { x0: -12, x1: -6.5, fn: farA }, { x0: -6.5, x1: 0.5, fn: farB },
    { x0: 0.5, x1: 7.5, fn: farC }, { x0: 7.5, x1: 12.5, fn: farD },
    { x0: 12.5, x1: 19.5, fn: farE }, { x0: 19.5, x1: 27.5, fn: farF },
    { x0: 27.5, x1: 33.5, fn: farG }, { x0: 33.5, x1: 39.5, fn: farH },
    { x0: 39.5, x1: 45.5, fn: farI }, { x0: 45.5, x1: 52.0, fn: farJ },
  ];
  for (const s of farSpecs) {
    const xc = (s.x0 + s.x1) / 2, k = fk(xc);
    let H = 10;
    k.at(xc, 0, -20, 0, () => { H = s.fn(ctx, k, s.x1 - s.x0); });
    occlude(ctx, 'far', s.x0, s.x1, H, 10);
  }

  // far bank: generated to the ends of the row
  const farRow = (x0, x1, seed, base) => {
    const r = rng(seed);
    let x = x0, i = base;
    while (x < x1 - 3.5) {
      const w = clamp(r.range(4.0, 7.5), 3.5, x1 - x);
      if (x1 - x - w < 3.5) break;
      const xc = x + w / 2, k = fk(xc);
      let H = 10;
      k.at(xc, 0, -20, 0, () => { H = farGenerated(ctx, k, w, r, i); });
      occlude(ctx, 'far', x, x + w, H, 10);
      x += w; i++;
    }
  };
  farRow(-40, -12, 555, 0);
  farRow(52, 100, 666, 40);

  const meshes = [];
  for (const [name, k] of Object.entries(kits)) {
    if (k.count === 0) continue;
    const m = new THREE.Mesh(k.geometry(), cityMaterial());
    m.name = name;
    meshes.push(m);
  }
  return { meshes };
}
