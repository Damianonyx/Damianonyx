import * as THREE from 'three';
import { Kit, rng, lerp } from './util.js';
import { cityMaterial } from './material.js';
import * as P from './parts.js';

const D = 8; // building depth behind facade

// world-space occluder box for the light bake, inset 0.4 m behind the facade plane
function addBlock(k, ctx, w, h, d) {
  const mn = new THREE.Vector3(1e9, 1e9, 1e9);
  const mx = new THREE.Vector3(-1e9, -1e9, -1e9);
  for (const lx of [-w / 2, w / 2]) for (const ly of [0, h]) for (const lz of [-d, -0.4]) {
    const p = k.toWorld(lx, ly, lz);
    mn.min(p); mx.max(p);
  }
  if (!ctx.rig.blocks) ctx.rig.blocks = [];
  ctx.rig.blocks.push({ min: mn, max: mx });
}

function lamp(ctx, k, x, y, z, color, power, size = 0.15, key = 0, flick = 0) {
  ctx.rig.add({ pos: k.toWorld(x, y, z), color, power, size, key, flick });
}

function neon(ctx, k, x, y, z, name, power, key = 0, flick = 0) {
  const r = ctx.atlas.rects[name];
  lamp(ctx, k, x, y, z, r ? r.avg : [1, 1, 1], power, 0.25, key, flick);
}

// projecting blade sign: cap the reach out from the wall at 0.95 m by
// deriving height from the atlas aspect, and keep emit low (close to camera)
function proj(ctx, k, name, x, y, h, opts = {}) {
  const r = ctx.atlas.rects[name];
  const a = r && r.aspect ? r.aspect : 1;
  const hh = Math.min(h, 0.95 / a);
  const emit = name.startsWith('b_') ? 2.0 : 3.6;
  P.projectingSign(ctx, k, name, x, y, hh, { ...opts, emit });
}

function placeUnit(ctx, k, side, z0, z1, h, fn) {
  const zc = (z0 + z1) / 2, w = z1 - z0;
  const x = side === 'L' ? -3.2 : 3.2;
  const ry = side === 'L' ? Math.PI / 2 : -Math.PI / 2;
  k.at(x, 0, zc, ry, () => { fn(ctx, k, w, h); addBlock(k, ctx, w, h, D); });
}

function winGrid(ctx, k, holes, xs, ys, w, h, opts) {
  for (const y of ys) for (const x of xs) {
    holes.push({ x, y, w, h });
    P.windowUnit(ctx, k, x, y, w, h, opts);
  }
}

function cable(k, a, b, sag, r, seg = 12) {
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    pts.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t) - sag * 4 * t * (1 - t), lerp(a[2], b[2], t)]);
  }
  k.surf('plain', '#0a0a0c', { wet: 0.4 });
  k.tube(pts, r, 4);
}

// catenary string of small paper lanterns across the alley
function lanternString(ctx, k, x0, x1, y, z, n, sag, o = {}) {
  const r = o.r ?? 0.12, h = o.h ?? 0.3, emit = o.emit ?? 7.5, tint = o.tint ?? '#ffc27a';
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    pts.push([lerp(x0, x1, t), y - sag * 4 * t * (1 - t), z]);
  }
  k.surf('plain', '#0a0a0c', { wet: 0.4 });
  k.tube(pts, 0.006, 4);
  for (let j = 0; j < n; j++) {
    const t = (j + 0.5) / n;
    const lx = lerp(x0, x1, t);
    const ly = y - sag * 4 * t * (1 - t);
    k.at(lx, ly, z, 0, () => {
      k.surf('plain', '#1a1a1a');
      k.cyl(0, -0.22, 0, 0.006, 0.006, 0.22, 4, { caps: false });
      k.surf('plain', tint, { emit, wet: 0.2 });
      k.lathe([[0.02, -h / 2], [r * 0.75, -h * 0.32], [r, 0], [r * 0.75, h * 0.32], [0.02, h / 2]], 0, -0.22 - h / 2, 0, 12);
      k.surf('plain', '#3a2a1a');
      k.push(0, -0.22 - h / 2, 0, 0, Math.PI / 2, 0);
      k.torus(0, 0, 0, r * 0.99, 0.005, 12, 4);
      k.pop();
      k.cyl(0, -0.22, 0, 0.03, 0.03, 0.02, 6);
      k.cyl(0, -0.22 - h, 0, 0.03, 0.03, 0.02, 6);
    });
    ctx.rig.add({ pos: k.toWorld(lx, ly - 0.22 - h / 2, z), color: tint, power: o.power ?? 1.3, size: 0.12, key: o.key ?? 0.3, flick: o.flick ?? 4 });
  }
}

// open paper umbrella: ribbed canopy, bamboo handle
function paperUmbrella(k, x, z, tint, ry = 0) {
  k.at(x, 0, z, ry, () => {
    const r = 0.34, h = 0.26, top = 1.12;
    k.surf('plain', '#8a6a3a', { wet: 0.3 });
    k.cyl(0, 0, 0, 0.015, 0.015, top, 6);
    k.surf('plain', tint, { emit: 0.15, wet: 0.4 });
    k.lathe([[r, 0], [r * 0.85, h * 0.35], [r * 0.5, h * 0.75], [0.02, h]], 0, top - h, 0, 16);
    k.surf('plain', '#2a1a10');
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      k.tube([[0, top, 0], [Math.cos(a) * r, top - h, Math.sin(a) * r]], 0.004, 3, { caps: false });
    }
    k.cyl(0, top, 0, 0.02, 0.01, 0.06, 6);
  });
}

function bookCart(k, x, z, ry) {
  k.at(x, 0, z, ry, () => {
    k.surf('woodfine', '#3a2a1a', { wet: 0.4 });
    k.box(0, 0.35, 0, 0.7, 0.05, 0.4);
    k.box(0, 0.75, 0, 0.7, 0.05, 0.4);
    k.box(-0.33, 0.55, 0, 0.04, 0.8, 0.4);
    k.box(0.33, 0.55, 0, 0.04, 0.8, 0.4);
    k.surf('plain', '#1a1a1a');
    for (const sx of [-0.3, 0.3]) for (const sz of [-0.16, 0.16]) {
      k.push(sx, 0.12, sz, Math.PI / 2, 0, 0);
      k.torus(0, 0, 0, 0.12, 0.02, 8, 4);
      k.pop();
    }
    const r = rng(555);
    const tints = ['#8a2a2a', '#2a4a6a', '#4a6a2a', '#6a4a2a', '#3a3a3a'];
    for (let shelf = 0; shelf < 2; shelf++) {
      const y = shelf ? 0.78 : 0.38;
      for (let i = 0; i < 7; i++) {
        k.surf('plain', r.pick(tints), { wet: 0.3 });
        k.box(-0.27 + i * 0.09, y + 0.12, 0, 0.06, 0.24, 0.3);
      }
    }
  });
}

// karahafu-like curved gable over the bathhouse eave
function karahafu(k, x, y, w, h, depth) {
  const pts = [[-w / 2, 0], [w / 2, 0], [w / 2, h * 0.35]];
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([lerp(w / 2, -w / 2, t), h * 0.35 + h * 0.65 * Math.sin(Math.PI * t)]);
  }
  pts.push([-w / 2, h * 0.35]);
  k.push(x, y, 0.02);
  k.surf('tile', '#6a7a7a', { wet: 0.6 });
  k.prism(pts, depth, {});
  k.pop();
}

// standing A-frame light box, both faces lit, on small feet
function lightBox(ctx, k, x, z, name, tint, ry = 0) {
  k.at(x, 0, z, ry, () => {
    k.surf('metal', '#2a2a2c', { wet: 0.6 });
    k.box(-0.2, 0.03, 0, 0.06, 0.06, 0.5);
    k.box(0.2, 0.03, 0, 0.06, 0.06, 0.5);
    k.box(-0.24, 0.55, 0, 0.04, 1.1, 0.04);
    k.box(0.24, 0.55, 0, 0.04, 1.1, 0.04);
    k.box(0, 1.1, 0, 0.52, 0.04, 0.04);
    k.box(0, 0.06, 0, 0.52, 0.04, 0.04);
    k.box(0, 0.58, -0.05, 0.46, 1.0, 0.02);
    k.sign(name, 0, 0.58, 0.03, 0.42, 0.95, 0, { emit: 3.5, lit: false });
    k.sign(name, 0, 0.58, -0.03, 0.42, 0.95, Math.PI, { emit: 3.5, lit: false });
  });
  ctx.rig.add({ pos: k.toWorld(x, 0.6, z + 0.2), color: tint, power: 2, size: 0.2, key: 0.5 });
}

// folded convenience umbrellas leaning in a stand
function umbrellaStand(k, x, z) {
  k.at(x, 0, z, 0, () => {
    k.surf('metal', '#2a2a2c', { wet: 0.6 });
    k.cyl(0, 0, 0, 0.18, 0.16, 0.45, 12);
    const tints = ['#c83030', '#2a6ac8', '#e8e0d0'];
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * Math.PI * 2 + 0.4;
      k.push(Math.cos(a) * 0.08, 0.4, Math.sin(a) * 0.08, 0, 0, 0.12 * (i - 1));
      k.surf('plain', '#1a1a1a');
      k.cyl(0, 0, 0, 0.012, 0.012, 0.85, 6);
      k.surf('plain', tints[i], { emit: 0.15, wet: 0.5 });
      k.lathe([[0.02, 0], [0.05, 0.1], [0.03, 0.3], [0.01, 0.4]], 0, 0.45, 0, 8);
      k.pop();
    }
  });
}

// stack of plastic beer crates
function crateStack(k, x, z, n, seed) {
  const r = rng(seed);
  k.at(x, 0, z, r.range(-0.2, 0.2), () => {
    for (let i = 0; i < n; i++) {
      const y = 0.16 * i;
      k.surf('plain', i % 2 ? '#c8a020' : '#b03028', { wet: 0.5 });
      k.box(0, y + 0.08, 0, 0.4, 0.16, 0.3);
      k.surf('plain', '#1a1a1a');
      for (let j = 0; j < 3; j++) k.box(-0.12 + j * 0.12, y + 0.08, 0.151, 0.03, 0.12, 0.005);
    }
  });
}

// clipped box tree: pot, bare stem, canopy of small leaf clumps on a sphere
function boxTree(k, x, z, seed) {
  const r = rng(seed);
  k.at(x, 0, z, 0, () => {
    k.surf('plain', '#3a2a1a', { wet: 0.5 });
    k.cyl(0, 0, 0, 0.14, 0.11, 0.3, 10);
    k.surf('plain', '#241a12', { wet: 0.4 });
    k.cyl(0, 0.28, 0, 0.02, 0.014, 0.36, 6);
    const greens = ['#2c4a26', '#3c5a2c', '#203a1e'];
    const n = 52, R = 0.26, cy = 0.64, ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const phi = Math.acos(1 - 2 * t);
      const th = i * ga + r.range(-0.25, 0.25);
      const rr = R * r.range(0.8, 1.06);
      k.surf('plain', r.pick(greens), { wet: 0.35 });
      k.sphere(Math.sin(phi) * Math.cos(th) * rr, cy + Math.cos(phi) * rr,
        Math.sin(phi) * Math.sin(th) * rr, r.range(0.05, 0.09), 6, r.range(0.8, 1.15));
    }
  });
}

export function build(ctx) {
  const kLN = new Kit(), kLF = new Kit(), kR = new Kit(), kO = new Kit();
  const mat = cityMaterial();

  // ---- LEFT NEAR -------------------------------------------------------
  // L1 izakaya かもめ: 2-storey old wooden house
  placeUnit(ctx, kLN, 'L', 25.2, 30, 7.2, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'wood', tint: '#5a4a3a', roof: 'tiled', parapet: 0.4, clutter: true, seed: 101 });
    const holes = [
      { x: 0, y: 0, w: 3.4, h: 2.5 },
      { x: -1.2, y: 3.7, w: 1.0, h: 1.3 },
      { x: 1.2, y: 3.7, w: 1.0, h: 1.3 }
    ];
    P.wall(k, w, 0, h, holes, { surf: 'wood', tint: '#4e4034', wet: 0.6 });
    P.shopfront(ctx, k, 0, 3.4, 2.5, { interior: 'in_izakaya', emit: 4.32, style: 'lattice', open: 0.5, light: true });
    lamp(ctx, k, 0, 1.7, 0.6, '#ffb066', 4.5, 0.3);
    P.eave(k, 0, 2.75, w, 0.9, { tint: '#3a2f26', slope: 0.3, rafters: true, gutter: true, pipe: 0 });
    P.noren(ctx, k, 'noren_sake', 0, 2.55, 3.2, 0.7, { panels: 5, z: 0.14, sway: 0.03 });
    P.lanterns(ctx, k, 'l_red', -1.6, 1.6, 2.5, 0.5, 4, { r: 0.15, h: 0.38, emit: 4.8, flick: 4, power: 1.6, key: 0.5 });
    proj(ctx, k, 'n_izakaya', 1.8, 4.6, 2.4, { z: 0.4, key: 1 });
    P.windowUnit(ctx, k, -1.2, 3.7, 1.0, 1.3, { glow: 'win_curtain', emit: 1.0, style: 'sliding', light: false });
    P.windowUnit(ctx, k, 1.2, 3.7, 1.0, 1.3, { glow: 'win_curtain', emit: 0.9, style: 'sliding', light: false });
    P.poster(k, 'm_note', -2.0, 1.5, 0.45, { tilt: 0.02 });
    P.clutterLow(k, -2.2, 2.2, { seed: 101, z: 0.4, density: 0.8 });
    P.pipes(k, 2.2, 0, h, { n: 2, seed: 101 });
    P.acUnit(k, -1.6, 5.4, 0.32, { s: 0.9 });
  });

  // L2 4-storey stained concrete, shuttered manga shop
  placeUnit(ctx, kLN, 'L', 21.4, 25.2, 13, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'concrete', tint: '#6e6e6c', roof: 'flat', parapet: 0.5, clutter: true, seed: 102 });
    const holes = [{ x: 0, y: 0, w: 3.2, h: 2.6 }];
    const ys = [3.8, 6.8, 9.8];
    for (const y of ys) for (const x of [-0.9, 0.9]) holes.push({ x, y, w: 0.9, h: 1.2 });
    P.wall(k, w, 0, h, holes, { surf: 'concrete', tint: '#666664', wet: 0.7 });
    P.shutter(k, 0, 3.2, 2.6, { tint: '#6f7a80', box: true });
    P.poster(k, 'p_film', -0.8, 1.5, 0.5, { tilt: 0.03 });
    P.poster(k, 'p_music', 0.2, 1.2, 0.45, { tilt: -0.02 });
    P.poster(k, 'p_stickers', 0.9, 0.7, 0.4, { tilt: 0.05 });
    k.surf('plain', '#ffd9a0', { emit: 3 });
    k.box(-1.5, 2.9, 0.12, 0.12, 0.1, 0.12);
    lamp(ctx, k, -1.5, 2.9, 0.3, '#ffb066', 1.2, 0.15);
    proj(ctx, k, 'b_manga', -1.4, 5.6, 2.8, { z: 0.4, key: 1 });
    const glows = ['win_blinds', 'win_dark', 'win_tv'];
    let gi = 0;
    for (const y of ys) for (const x of [-0.9, 0.9]) {
      const g = glows[gi++ % 3];
      P.windowUnit(ctx, k, x, y, 0.9, 1.2, { glow: g, emit: g === 'win_dark' ? 0.15 : 1.0, style: 'sash', light: false });
    }
    P.acUnit(k, 1.4, 4.4, 0.32, { s: 1 });
    P.acUnit(k, -1.4, 7.4, 0.32, { s: 0.9 });
    P.acUnit(k, 1.4, 10.4, 0.32, { s: 1 });
    P.pipes(k, 1.7, 0, h, { n: 3, seed: 102 });
    P.wallSign(ctx, k, 'bb_drink', -0.7, 2.5, 1.8, { emit: 3.5, lit: false, key: 0.5 });
    lamp(ctx, k, -0.7, 2.5, 0.5, '#27d7ff', 2.5, 0.3, 0.5);
    proj(ctx, k, 'n_mahjong', 1.0, 3.3, 1.5, { z: 0.4, key: 1 });
    crateStack(k, 1.6, 0.5, 4, 71);
  });

  // L3 kissaten 月光: brick ground, tile above
  placeUnit(ctx, kLN, 'L', 17.6, 21.4, 10, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'tile', tint: '#8a8f8a', roof: 'flat', parapet: 0.4, clutter: true, seed: 103 });
    const holes = [{ x: 0, y: 0, w: 3.0, h: 2.4 }];
    const ys = [3.6, 6.6];
    for (const y of ys) for (const x of [-0.9, 0.9]) holes.push({ x, y, w: 0.9, h: 1.2 });
    P.wall(k, w, 0, 3.0, holes.filter(o => o.y < 3.0), { surf: 'brick', tint: '#7a5a4a', wet: 0.6 });
    P.wall(k, w, 3.0, h, holes.filter(o => o.y >= 3.0), { surf: 'tile', tint: '#8a8f8a', wet: 0.5 });
    P.shopfront(ctx, k, 0, 3.0, 2.4, { interior: 'in_tea', emit: 3.12, style: 'glass', light: true });
    lamp(ctx, k, 0, 1.7, 0.6, '#ffc890', 4.5, 0.3);
    P.awning(k, 0, 2.6, 3.4, 0.9, { tint: '#1f3a2a', stripes: null });
    proj(ctx, k, 'n_kissa', 1.5, 4.7, 2.7, { z: 0.4, key: 1 });
    P.wallSign(ctx, k, 'b_photo', -0.8, 6.5, 1.2, { emit: 1.5, lit: true, key: 0.5 });
    for (const y of ys) for (const x of [-0.9, 0.9])
      P.windowUnit(ctx, k, x, y, 0.9, 1.2, { glow: 'win_curtain', emit: 1.0, style: 'sliding', light: false });
    P.clutterLow(k, -1.8, 1.8, { seed: 103, z: 0.4, density: 0.6 });
    P.pipes(k, -1.7, 0, h, { n: 2, seed: 103 });
    P.wallSign(ctx, k, 'bb_travel', 0.7, 2.5, 2.0, { emit: 3.5, lit: false, key: 0.5 });
    lamp(ctx, k, 0.7, 2.5, 0.5, '#ff2e7e', 2.5, 0.3, 0.5);
    proj(ctx, k, 'n_sake', -1.2, 3.3, 1.6, { z: 0.4, key: 1 });
    lightBox(ctx, k, -1.6, 0.55, 'n_open', '#27d7ff');
    umbrellaStand(k, 1.9, 0.5);
  });

  // ---- LEFT FAR --------------------------------------------------------
  // L4 karaoke / arcade: 6-storey panel cladding
  placeUnit(ctx, kLF, 'L', 13.2, 17.6, 19, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'panel', tint: '#4e535e', roof: 'flat', parapet: 0.5, clutter: true, seed: 104 });
    const holes = [{ x: 0, y: 0, w: 3.6, h: 2.8 }];
    for (let f = 0; f < 5; f++) { const y = 3.6 + f * 3.0; for (const x of [-1.4, 0, 1.4]) holes.push({ x, y, w: 0.8, h: 1.1 }); }
    P.wall(k, w, 0, h, holes, { surf: 'panel', tint: '#464b56', wet: 0.7 });
    P.shopfront(ctx, k, 0, 3.6, 2.8, { interior: 'in_arcade', emit: 7.2, style: 'glass', light: true });
    lamp(ctx, k, 0, 1.7, 0.6, '#8ad0ff', 4.5, 0.3);
    P.wallSign(ctx, k, 'n_24', 0, 3.2, 0.8, { emit: 3, lit: false, key: 0.5 });
    proj(ctx, k, 'n_karaoke', -1.8, 5.8, 3.2, { z: 0.45, key: 2 });
    P.wallSign(ctx, k, 'bb_sake', 1.2, 6.4, 1.7, { emit: 2.4, flick: 7, key: 1, lit: false });
    let i = 0;
    for (let f = 0; f < 5; f++) {
      const y = 3.6 + f * 3.0;
      for (const x of [-1.4, 0, 1.4]) {
        const dark = (i++ % 3) !== 0;
        P.windowUnit(ctx, k, x, y, 0.8, 1.1, { glow: dark ? 'win_dark' : 'win_tv', emit: dark ? 0.1 : 1.2, style: 'grille', light: false });
      }
    }
    P.acUnit(k, 1.8, 4.6, 0.32, { s: 1 });
    P.acUnit(k, -1.8, 10.6, 0.32, { s: 1 });
    P.pipes(k, 2.0, 0, h, { n: 3, seed: 104 });
    proj(ctx, k, 'n_dango', 1.6, 3.4, 1.4, { z: 0.45, key: 2 });
    proj(ctx, k, 'n_open', -1.5, 2.6, 1.0, { z: 0.35, key: 1 });
    P.balcony(k, 0, 9.6, 3.0, { depth: 0.7, laundry: true, seed: 104 });
  });

  // L5 古書店 燈火: 2-storey wood bookshop
  placeUnit(ctx, kLF, 'L', 9.0, 13.2, 7, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'wood', tint: '#6a5a44', roof: 'tiled', parapet: 0.4, clutter: true, seed: 105 });
    const holes = [{ x: 0, y: 0, w: 3.2, h: 2.4 }, { x: 0, y: 3.7, w: 1.6, h: 1.3 }];
    P.wall(k, w, 0, h, holes, { surf: 'wood', tint: '#5e4e3a', wet: 0.6 });
    P.shopfront(ctx, k, 0, 3.2, 2.4, { interior: 'in_books', emit: 3.36, style: 'lattice', open: 0.4, light: true });
    lamp(ctx, k, 0, 1.7, 0.6, '#ffb066', 4.5, 0.3);
    P.wallSign(ctx, k, 'w_kosho', 0, 2.9, 2.4, { emit: 1.2, lit: true, spots: 3, key: 0.5 });
    P.eave(k, 0, 2.7, w, 0.8, { tint: '#3a2f26', slope: 0.3, rafters: true, gutter: true, pipe: 0 });
    P.windowUnit(ctx, k, 0, 3.7, 1.6, 1.3, { glow: 'win_shoji', emit: 0.8, style: 'lattice', light: false });
    P.lanterns(ctx, k, 'l_plain', 1.6, 1.6, 2.5, 0.4, 1, { r: 0.13, h: 0.34, emit: 4.0, flick: 4, power: 1.2, key: 0.4 });
    bookCart(k, 1.8, 0.45, 0.3);
    bookCart(k, -1.9, 0.45, -0.2);
    P.clutterLow(k, -2.0, 2.0, { seed: 105, z: 0.4, density: 0.7 });
    P.pipes(k, -2.0, 0, h, { n: 2, seed: 105 });
    proj(ctx, k, 'n_sushi', 1.9, 3.3, 1.5, { z: 0.4, key: 1 });
    proj(ctx, k, 'n_arrow', -1.9, 2.4, 1.0, { z: 0.35, key: 1 });
    lightBox(ctx, k, 0.9, 0.7, 'b_books', '#ffb066');
  });

  // L6 銭湯: tiled bathhouse with chimney and curved gable
  placeUnit(ctx, kLF, 'L', 4.6, 9.0, 8, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'tile', tint: '#7a8a8a', roof: 'flat', parapet: 0.4, clutter: true, seed: 106 });
    const holes = [{ x: 0, y: 0, w: 3.4, h: 2.4 }];
    P.wall(k, w, 0, h, holes, { surf: 'tile', tint: '#7a8a8a', wet: 0.7 });
    P.shopfront(ctx, k, 0, 3.4, 2.4, { interior: 'in_kitchen', emit: 1.92, style: 'lattice', open: 0.3, light: true });
    lamp(ctx, k, 0, 1.7, 0.6, '#ffb066', 4.5, 0.3);
    P.wallSign(ctx, k, 'w_yu', 0, 3.0, 2.6, { emit: 1.5, lit: true, spots: 3, key: 0.5 });
    P.noren(ctx, k, 'noren_yu', 0, 2.5, 3.2, 0.7, { panels: 5, z: 0.14 });
    P.wallSign(ctx, k, 'n_onsen', 1.6, 4.5, 0.8, { emit: 2, lit: false, key: 0.5 });
    P.eave(k, 0, 2.7, w, 0.85, { tint: '#3a3f3a', slope: 0.3, rafters: true, gutter: true, pipe: 0 });
    karahafu(k, 0, 2.75, 2.4, 0.7, 0.12);
    k.surf('concrete', '#5a5a58');
    k.cyl(1.2, h, -3, 0.25, 0.2, 3.5, 10);
    k.cyl(1.2, h + 3.5, -3, 0.3, 0.3, 0.15, 10);
    P.pipes(k, -1.8, 0, h, { n: 2, seed: 106 });
    proj(ctx, k, 'b_shichi', -1.9, 3.6, 1.3, { z: 0.4, key: 1 });
    lightBox(ctx, k, -1.8, 0.6, 'b_curry', '#7dff5a');
    P.acUnit(k, 1.6, 5.0, 0.32, { s: 0.9 });
  });

  // L7 corner tobacco shop, end wall faces the canal
  placeUnit(ctx, kLF, 'L', 0.4, 4.6, 6, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'corrugated', tint: '#8a8f92', roof: 'flat', parapet: 0.4, clutter: true, seed: 107 });
    const low = [{ x: -0.6, y: 0, w: 2.4, h: 2.2 }, { x: 1.2, y: 0, w: 0.9, h: 2.2 }];
    const up = [{ x: 0, y: 3.8, w: 1.0, h: 1.2 }];
    P.wall(k, w, 0, 3.0, low, { surf: 'plaster', tint: '#9a9a92', wet: 0.6 });
    P.wall(k, w, 3.0, h, up, { surf: 'corrugated', tint: '#8a8f92', wet: 0.5 });
    P.shopfront(ctx, k, -0.6, 2.4, 2.2, { interior: 'in_izakaya', emit: 2.4, style: 'glass', light: true });
    lamp(ctx, k, -0.6, 1.7, 0.6, '#ffb066', 4.5, 0.3);
    k.surf('woodfine', '#2a1a10');
    k.box(1.2, 1.1, -0.05, 0.9, 2.2, 0.06);
    k.surf('plain', '#ffd9a0', { emit: 0.6 });
    k.box(1.2, 1.6, 0.0, 0.5, 0.6, 0.02);
    P.wallSign(ctx, k, 'b_tobacco', 0.8, 2.8, 1.4, { emit: 1.5, lit: true, key: 0.5 });
    P.wallSign(ctx, k, 's_address', -1.8, 2.6, 0.3, { emit: 0.5, lit: false });
    P.wallSign(ctx, k, 's_arrow_bridge', 1.6, 2.4, 0.5, { emit: 1, lit: false });
    P.windowUnit(ctx, k, 0, 3.8, 1.0, 1.2, { glow: 'win_dark', emit: 0.1, style: 'sash', light: false });
    // end wall toward canal (local +X side)
    k.sign('win_dark', w / 2 + 0.02, 3.8, -2.0, 0.8, 1.2, Math.PI / 2, { emit: 0.5, lit: true });
    k.sign('win_dark', w / 2 + 0.02, 3.8, 0.5, 0.8, 1.2, Math.PI / 2, { emit: 0.1, lit: true });
    k.sign('p_film', w / 2 + 0.02, 1.6, -1.0, 0.6, 0.9, Math.PI / 2, { emit: 0.2, lit: true });
    P.pipes(k, -1.9, 0, h, { n: 2, seed: 107 });
  });

  // ---- RIGHT -----------------------------------------------------------
  // R1 snack building: narrow pink stair entrance
  placeUnit(ctx, kR, 'R', 25.5, 30, 16, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'concrete', tint: '#6a6a6e', roof: 'flat', parapet: 0.5, clutter: true, seed: 201 });
    const holes = [{ x: 1.2, y: 0, w: 1.0, h: 2.4 }];
    for (let f = 0; f < 4; f++) { const y = 3.6 + f * 3.0; for (const x of [-1.2, 0, 1.2]) holes.push({ x, y, w: 0.8, h: 1.1 }); }
    P.wall(k, w, 0, h, holes, { surf: 'concrete', tint: '#626266', wet: 0.6 });
    // pink stair entrance: 6 steps up to a recessed door, pink tube on the jambs
    k.surf('concrete', '#3a3a3e', { wet: 0.7 });
    for (let i = 0; i < 6; i++) {
      const sy = 0.18 * (i + 1);
      k.box(1.2, sy - 0.09, -0.05 - i * 0.22, 1.0, 0.18, 0.24);
    }
    k.surf('tile', '#2a2a30', { wet: 0.6 });
    k.box(0.68, 1.2, -1.0, 0.06, 2.4, 1.0);
    k.box(1.72, 1.2, -1.0, 0.06, 2.4, 1.0);
    k.box(1.2, 2.42, -1.0, 1.1, 0.06, 1.0);
    k.surf('plain', '#ffb0d0', { emit: 1.4 });
    k.box(1.2, 1.2, -1.4, 0.9, 2.2, 0.03);
    k.surf('metal', '#1a1a1e');
    k.box(0.72, 1.2, -1.38, 0.06, 2.26, 0.04);
    k.box(1.68, 1.2, -1.38, 0.06, 2.26, 0.04);
    k.box(1.2, 2.3, -1.38, 1.02, 0.06, 0.04);
    k.box(1.2, 0.1, -1.38, 1.02, 0.06, 0.04);
    k.surf('plain', '#ff2e7e', { emit: 6 });
    k.cyl(0.66, 0, 0.05, 0.015, 0.015, 2.4, 8);
    k.cyl(1.74, 0, 0.05, 0.015, 0.015, 2.4, 8);
    lamp(ctx, k, 1.2, 1.4, 0.3, '#ff2e7e', 3, 0.25, 1);
    P.wallSign(ctx, k, 'b_floors', 1.2, 2.8, 0.9, { emit: 1.5, lit: false, key: 0.5 });
    proj(ctx, k, 'b_snack', -1.5, 3.2, 1.2, { z: 0.4, key: 1 });
    proj(ctx, k, 'n_bar', -1.5, 4.6, 1.6, { z: 0.4, key: 1 });
    let i = 0;
    for (let f = 0; f < 4; f++) { const y = 3.6 + f * 3.0; for (const x of [-1.2, 0, 1.2]) {
      const pink = (i++ % 2 === 0);
      P.windowUnit(ctx, k, x, y, 0.8, 1.1, { glow: pink ? 'win_pink' : 'win_dark', emit: pink ? 1.2 : 0.1, style: 'sash', light: false });
    }}
    P.acUnit(k, 1.6, 5.0, 0.32, { s: 1 });
    P.pipes(k, -1.8, 0, h, { n: 3, seed: 201 });
    proj(ctx, k, 'b_parking', -0.2, 2.2, 1.1, { z: 0.4, key: 1 });
    proj(ctx, k, 'n_gokuraku', 0.4, 3.7, 1.2, { z: 0.45, key: 2 });
  });

  // R2 pharmacy: half-lowered shutter, cold fluorescent
  placeUnit(ctx, kR, 'R', 21, 25.5, 10, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'plaster', tint: '#9a9a92', roof: 'flat', parapet: 0.4, clutter: true, seed: 202 });
    const holes = [{ x: 0, y: 0, w: 3.4, h: 2.6 }];
    for (const y of [3.6, 6.6]) for (const x of [-0.9, 0.9]) holes.push({ x, y, w: 0.9, h: 1.2 });
    P.wall(k, w, 0, h, holes, { surf: 'plaster', tint: '#8e8e86', wet: 0.6 });
    k.push(0, 1.2, 0);
    P.shutter(k, 0, 3.4, 1.4, { tint: '#8a9298', box: true });
    k.pop();
    k.surf('plain', '#cfe8ff', { emit: 3 });
    k.box(0, 1.15, -0.1, 3.0, 0.06, 0.1);
    // lit room behind the half-lowered shutter: dark recess, picture on the back
    k.surf('plain', '#0e1216');
    k.box(0, 0.6, -0.5, 3.0, 1.2, 0.06);
    k.surf('metal', '#2a2e32', { wet: 0.5 });
    k.box(-1.48, 0.6, -0.28, 0.06, 1.2, 0.45);
    k.box(1.48, 0.6, -0.28, 0.06, 1.2, 0.45);
    const room = ctx.atlas.rects['in_tea'];
    let rw = 3.0, rh = room ? rw / room.aspect : 1.6;
    if (rh > 1.1) { rh = 1.1; rw = room ? rh * room.aspect : 1.7; }
    k.sign('in_tea', 0, 0.6, -0.44, rw, rh, 0, { emit: 1.4, lit: false });
    lamp(ctx, k, 0, 1.0, 0.3, '#cfe8ff', 1.5, 0.2, 0, 1);
    P.poster(k, 'p_sale', -1.5, 1.6, 0.5, { tilt: 0.02 });
    P.poster(k, 'p_missing', 1.5, 1.4, 0.45, { tilt: -0.03 });
    proj(ctx, k, 'n_kusuri', 1.6, 4.4, 1.0, { z: 0.4, key: 2 });
    for (const y of [3.6, 6.6]) for (const x of [-0.9, 0.9])
      P.windowUnit(ctx, k, x, y, 0.9, 1.2, { glow: 'win_curtain', emit: 1.0, style: 'sliding', light: false });
    P.acUnit(k, -1.5, 5.0, 0.32, { s: 1 });
    P.pipes(k, 1.7, 0, h, { n: 2, seed: 202 });
    P.wallSign(ctx, k, 'bb_future', -0.9, 2.5, 1.8, { emit: 3.5, lit: false, key: 0.5 });
    lamp(ctx, k, -0.9, 2.5, 0.5, '#8a5aff', 2.5, 0.3, 0.5);
    proj(ctx, k, 'b_dental', 0.9, 3.3, 1.4, { z: 0.4, key: 1 });
    lightBox(ctx, k, -1.8, 0.55, 'b_dental', '#27d7ff');
  });

  // R3 焼鳥: open warm shopfront, lanterns, standing menu
  placeUnit(ctx, kR, 'R', 16.6, 21, 7, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'wood', tint: '#5e4a36', roof: 'tiled', parapet: 0.4, clutter: true, seed: 203 });
    const holes = [{ x: 0, y: 0, w: 3.4, h: 2.5 }];
    P.wall(k, w, 0, h, holes, { surf: 'wood', tint: '#54422e', wet: 0.6 });
    P.shopfront(ctx, k, 0, 3.4, 2.5, { interior: 'in_izakaya', emit: 4.8, style: 'open', open: 0.6, light: true });
    lamp(ctx, k, 0, 1.7, 0.6, '#ffb066', 4.5, 0.3);
    P.eave(k, 0, 2.7, w, 0.85, { tint: '#3a2f26', slope: 0.3, rafters: true, gutter: true, pipe: 0 });
    proj(ctx, k, 'n_yakitori', -1.6, 4.5, 2.0, { z: 0.4, key: 1 });
    P.lanterns(ctx, k, 'l_sake', -1.6, 1.6, 2.5, 0.5, 5, { r: 0.14, h: 0.36, emit: 4.8, flick: 4, power: 1.4, key: 0.5 });
    k.at(1.8, 0, 0.5, 0.2, () => {
      k.surf('woodfine', '#3a2a1a');
      k.push(0, 0.5, 0, 0, 0, 0.18); k.box(0, 0, 0, 0.5, 1.0, 0.03); k.pop();
      k.push(0, 0.5, -0.12, 0, 0, -0.18); k.box(0, 0, 0, 0.5, 1.0, 0.03); k.pop();
      k.sign('m_board', 0, 0.55, 0.04, 0.44, 0.8, 0, { emit: 0.6, lit: true });
    });
    P.clutterLow(k, -2.0, 2.0, { seed: 203, z: 0.4, density: 0.9 });
    P.pipes(k, 1.8, 0, h, { n: 2, seed: 203 });
    P.wallSign(ctx, k, 'bb_city', 0.9, 2.5, 2.0, { emit: 3.5, lit: false, key: 0.5 });
    lamp(ctx, k, 0.9, 2.5, 0.5, '#27d7ff', 2.5, 0.3, 0.5);
    proj(ctx, k, 'b_books', 1.5, 3.5, 1.4, { z: 0.4, key: 1 });
    proj(ctx, k, 'n_yokocho', -0.2, 3.6, 1.2, { z: 0.45, key: 2 });
    lightBox(ctx, k, -1.9, 0.55, 'n_sushi', '#27d7ff');
  });

  // R4 hotel 夢: 7-storey tile front, blue-violet entrance
  placeUnit(ctx, kR, 'R', 12.6, 16.6, 22, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'tile', tint: '#5a6a72', roof: 'flat', parapet: 0.5, clutter: true, seed: 204 });
    const holes = [{ x: 0, y: 0, w: 1.6, h: 2.6 }];
    for (let f = 0; f < 6; f++) { const y = 3.4 + f * 3.0; for (const x of [-1.2, 0, 1.2]) holes.push({ x, y, w: 0.6, h: 0.9 }); }
    P.wall(k, w, 0, h, holes, { surf: 'tile', tint: '#52626a', wet: 0.7 });
    // hotel entrance: recessed tiled vestibule, frosted door, violet tube curtain
    k.surf('tile', '#2a2a32', { wet: 0.7 });
    k.box(-0.82, 1.3, -0.25, 0.06, 2.6, 0.5);
    k.box(0.82, 1.3, -0.25, 0.06, 2.6, 0.5);
    k.box(0, 2.62, -0.25, 1.7, 0.06, 0.5);
    k.box(0, 0.02, -0.25, 1.7, 0.04, 0.5);
    k.surf('metal', '#1a1a20', { wet: 0.5 });
    k.box(-0.63, 1.15, -0.40, 0.06, 2.3, 0.06);
    k.box(0.63, 1.15, -0.40, 0.06, 2.3, 0.06);
    k.box(0, 2.28, -0.40, 1.32, 0.06, 0.06);
    k.box(0, 0.03, -0.40, 1.32, 0.06, 0.06);
    k.surf('plain', '#5a48b8', { emit: 0.5, wet: 0.3 });
    k.box(0, 1.15, -0.42, 1.2, 2.2, 0.02);
    k.sign('win_curtain', 0, 1.15, -0.405, 1.1, 2.05, 0, { emit: 0.8, lit: false });
    k.surf('plain', '#141018');
    k.box(0, 1.15, -0.395, 1.2, 0.05, 0.02);
    k.surf('metal', '#d8d8e0', { wet: 0.4 });
    k.cyl(0.42, 0.7, -0.36, 0.015, 0.015, 0.9, 8);
    k.surf('plain', '#8a5aff', { emit: 6 });
    k.cyl(-0.84, 0, 0.06, 0.015, 0.015, 2.6, 8);
    k.cyl(0.84, 0, 0.06, 0.015, 0.015, 2.6, 8);
    k.push(0.84, 2.64, 0.06, 0, 0, Math.PI / 2);
    k.cyl(0, 0, 0, 0.015, 0.015, 1.68, 8);
    k.pop();
    boxTree(k, 1.15, 0.35, 2041);
    k.surf('metal', '#1a1a20');
    k.box(-1.15, 1.5, 0.08, 0.4, 0.6, 0.04);
    k.sign('m_hours', -1.15, 1.5, 0.11, 0.36, 0.54, 0, { emit: 2, lit: false });
    lamp(ctx, k, 0, 1.5, 0.3, '#8a5aff', 3, 0.25, 1);
    k.surf('metal', '#3a3a40');
    k.box(0, 2.75, 0.3, 1.8, 0.08, 0.6);
    proj(ctx, k, 'n_hotel', -1.6, 6.2, 3.6, { z: 0.45, key: 2 });
    let i = 0;
    for (let f = 0; f < 6; f++) { const y = 3.4 + f * 3.0; for (const x of [-1.2, 0, 1.2]) {
      const lit = (i++ % 5 === 0);
      P.windowUnit(ctx, k, x, y, 0.6, 0.9, { glow: lit ? 'win_pink' : 'win_dark', emit: lit ? 1.0 : 0.08, style: 'grille', light: false });
    }}
    P.acUnit(k, 1.6, 5.0, 0.32, { s: 0.9 });
    P.pipes(k, -1.7, 0, h, { n: 3, seed: 204 });
    P.wallSign(ctx, k, 'bb_eye', -0.9, 2.5, 1.6, { emit: 3.5, lit: false, key: 0.5 });
    lamp(ctx, k, -0.9, 2.5, 0.5, '#7dff5a', 2.5, 0.3, 0.5);
    proj(ctx, k, 'b_hair', 1.2, 3.4, 1.6, { z: 0.4, key: 1 });
    crateStack(k, -1.7, 0.5, 3, 72);
  });

  // R5 和傘 しぐれ: umbrella shop with two open paper umbrellas
  placeUnit(ctx, kR, 'R', 9.2, 12.6, 7, (ctx, k, w, h) => {
    P.body(k, w, h, D, { surf: 'wood', tint: '#6a5a44', roof: 'tiled', parapet: 0.4, clutter: true, seed: 205 });
    const holes = [{ x: 0, y: 0, w: 2.6, h: 2.4 }];
    P.wall(k, w, 0, h, holes, { surf: 'wood', tint: '#5e4e3a', wet: 0.6 });
    P.shopfront(ctx, k, 0, 2.6, 2.4, { interior: 'in_umbrella', emit: 3.36, style: 'glass', light: true });
    lamp(ctx, k, 0, 1.7, 0.6, '#ffd0a0', 4.5, 0.3);
    P.wallSign(ctx, k, 'w_kasa', 0, 2.9, 2.0, { emit: 1.3, lit: true, spots: 2, key: 0.5 });
    P.noren(ctx, k, 'noren_plain', 0, 2.5, 2.4, 0.6, { panels: 4, z: 0.12 });
    paperUmbrella(k, -1.0, 0.12, '#b03028', 0.3);
    paperUmbrella(k, 1.0, 0.12, '#e8dcc0', -0.2);
    P.clutterLow(k, -1.5, 1.5, { seed: 205, z: 0.4, density: 0.5 });
    P.pipes(k, 1.5, 0, h, { n: 2, seed: 205 });
    proj(ctx, k, 'b_curry', 1.5, 3.4, 1.2, { z: 0.4, key: 1 });
    lightBox(ctx, k, -1.4, 0.55, 'b_hair', '#8a5aff');
  });

  // ---- OVERHEAD --------------------------------------------------------
  // steel gate arch with 月見小路 neon
  const gz = 21.2;
  kO.surf('metal', '#3a3a3e', { wet: 0.6 });
  kO.box(-3.0, 2.3, gz, 0.14, 4.6, 0.14);
  kO.box(3.0, 2.3, gz, 0.14, 4.6, 0.14);
  kO.box(0, 4.6, gz, 6.2, 0.12, 0.12);
  kO.box(0, 4.0, gz, 6.2, 0.08, 0.08);
  for (let i = 0; i < 6; i++) {
    const x0 = -3.0 + i * 1.0, x1 = x0 + 1.0;
    kO.tube([[x0, 4.0, gz], [x1, 4.6, gz]], 0.025, 4);
    kO.tube([[x0, 4.6, gz], [x1, 4.0, gz]], 0.025, 4);
  }
  const grect = ctx.atlas.rects['n_gate'];
  const gw = 3.6, gh = grect ? gw / grect.aspect : 0.9;
  kO.sign('n_gate', 0, 4.35, gz + 0.15, gw, gh, 0, { emit: 5, lit: false });
  neon(ctx, kO, 0, 4.35, gz + 0.3, 'n_gate', 3.0, 2);

  // lantern strings zigzagging between the houses
  const strings = [[26, 4.3, 7], [23, 4.6, 6], [18.5, 4.2, 8], [15, 4.8, 6], [11.5, 4.4, 7]];
  for (const [z, y, n] of strings) lanternString(ctx, kO, -3.0, 3.0, y, z, n, 0.35, { power: 0.35, key: 0.3, flick: 4 });

  // sagging electric cables across and along
  const rc = rng(900);
  for (let i = 0; i < 25; i++) {
    const y = rc.range(5, 8), rad = rc.range(0.004, 0.014);
    if (rc.chance(0.6)) {
      const z = rc.range(0.5, 29);
      cable(kO, [-3.2, y, z], [3.2, y, z], rc.range(0.2, 0.6), rad);
    } else {
      const x = rc.chance(0.5) ? -3.0 : 3.0;
      const z0 = rc.range(0, 20), z1 = z0 + rc.range(6, 14);
      cable(kO, [x, y, z0], [x, y, z1], rc.range(0.2, 0.5), rad);
    }
  }

  // utility pole with transformers and bundled cables
  kO.surf('concrete', '#4a4a48');
  kO.cyl(-2.95, 0, 21.3, 0.12, 0.09, 9, 8);
  kO.surf('metal', '#3a3a3c');
  kO.box(-2.95, 8.2, 21.3, 1.2, 0.08, 0.08);
  kO.box(-2.95, 7.4, 21.3, 0.9, 0.08, 0.08);
  kO.cyl(-2.7, 6.5, 21.3, 0.18, 0.18, 0.5, 10);
  kO.cyl(-3.2, 6.5, 21.3, 0.18, 0.18, 0.5, 10);
  for (const dx of [-0.5, 0, 0.5]) kO.cyl(-2.95 + dx, 8.2, 21.3, 0.03, 0.03, 0.12, 6);
  cable(kO, [-2.95, 8.2, 21.3], [-3.2, 7.8, 26], 0.3, 0.008);
  cable(kO, [-2.95, 8.2, 21.3], [-3.2, 7.6, 16], 0.3, 0.008);
  cable(kO, [-2.95, 7.4, 21.3], [3.2, 7.0, 21.3], 0.4, 0.01);
  cable(kO, [-2.95, 6.5, 21.3], [-3.2, 6.0, 12], 0.3, 0.006);

  // small wall lamps with cones
  const lampSpots = [[-3.0, 3.0, 24], [3.0, 3.0, 22], [-3.0, 3.0, 16], [3.0, 3.0, 13], [-3.0, 3.0, 7]];
  for (const [x, y, z] of lampSpots) {
    kO.surf('plain', '#ffd9a0', { emit: 3 });
    kO.box(x, y, z, 0.12, 0.1, 0.12);
    kO.surf('metal', '#2a2a2a');
    kO.cyl(x, y + 0.05, z, 0.02, 0.12, 0.1, 8, { caps: false });
    lamp(ctx, kO, x, y - 0.05, z, '#ffb066', 0.8, 0.15);
  }

  // dripping AC hoses
  kO.surf('plain', '#1a1a1a');
  kO.tube([[-3.0, 4.4, 23.3], [-3.0, 4.0, 23.4], [-3.0, 0.1, 23.5]], 0.015, 4);
  kO.tube([[3.0, 5.0, 18.8], [3.0, 4.4, 18.9], [3.0, 0.1, 19.0]], 0.015, 4);
  kO.tube([[-3.0, 5.4, 11.1], [-3.0, 4.8, 11.2], [-3.0, 0.1, 11.3]], 0.012, 4);

  const meshes = [];
  for (const [name, k] of [['street_left_near', kLN], ['street_left_far', kLF], ['street_right', kR], ['street_overhead', kO]]) {
    const m = new THREE.Mesh(k.geometry(), mat);
    m.name = name;
    meshes.push(m);
  }
  return { meshes };
}
