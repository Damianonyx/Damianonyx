import * as THREE from 'three';
import { Kit, rng, lerp } from './util.js';
import { cityMaterial } from './material.js';
import {
  wall, body, windowUnit, eave, projectingSign, wallSign,
  noren, lanterns, pipes, balcony, clutterLow, acUnit
} from './parts.js';

// turned wooden stool, built at the origin then placed with k.at
function stool(k, x, z, ry) {
  k.at(x, 0, z, ry, () => {
    k.surf('woodfine', '#8a6a44', { wet: 0.3, rough: -0.05 });
    k.lathe([[0, 0], [0.16, 0], [0.185, 0.012], [0.185, 0.033], [0.16, 0.045], [0, 0.045]], 0, 0.635, 0, 24);
    const legs = [];
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + i * Math.PI / 2;
      const cx = Math.cos(a), sz = Math.sin(a);
      const top = [0.11 * cx, 0.635, 0.11 * sz];
      const bot = [0.20 * cx, 0.0, 0.20 * sz];
      k.tube([bot, top], 0.017, 6);
      legs.push({ top, bot });
    }
    k.surf('woodfine', '#6a4e30', { wet: 0.3 });
    for (let i = 0; i < 4; i++) {
      const a = legs[i], b = legs[(i + 1) % 4];
      const t = 0.2 / 0.635;
      const pa = [lerp(a.bot[0], a.top[0], t), 0.2, lerp(a.bot[2], a.top[2], t)];
      const pb = [lerp(b.bot[0], b.top[0], t), 0.2, lerp(b.bot[2], b.top[2], t)];
      k.tube([pa, pb], 0.011, 5);
    }
  });
}

// raised noren: one lit atlas quad (characters kept), panel splits, hem, bamboo rod
function norenCurtain(k, name, x, yTop, w, h, { panels = 5, z = 0.10 } = {}) {
  const yC = yTop - h / 2;
  k.sign(name, x, yC, z, w, h, 0, { emit: 0.30, lit: true, tint: [1.6, 1.55, 1.55], wet: 0.25 });
  k.surf('plain', '#160b09', { wet: 0.2 });
  for (let i = 1; i < panels; i++) {
    const gx = x - w / 2 + (w / panels) * i;
    k.box(gx, yC, z + 0.006, 0.016, h, 0.004);
  }
  k.surf('plain', '#2a1410', { wet: 0.2 });
  k.box(x, yTop - h + 0.012, z + 0.004, w, 0.024, 0.006);
  k.surf('woodfine', '#8a6a3a', { wet: 0.3 });
  k.push(x, yTop + 0.03, z, 0, 0, Math.PI / 2);
  k.cyl(0, -w / 2 - 0.08, 0, 0.018, 0.018, w + 0.16, 8);
  k.pop();
  k.surf('plain', '#3a2a18', { wet: 0.3 });
  k.sphere(x - w / 2 - 0.08, yTop + 0.03, z, 0.026, 8);
  k.sphere(x + w / 2 + 0.08, yTop + 0.03, z, 0.026, 8);
}

// ceramic ramen bowl; full adds broth, noodles, chashu, egg, nori, scallion
function bowl(k, x, y, z, opts = {}) {
  const { full = false, rim = '#c03028', r = 0.105 } = opts;
  k.surf('plain', '#e8e4dc', { wet: 0.35, rough: -0.2 });
  k.lathe([
    [0, 0], [0.055, 0], [0.075, 0.015], [0.095, 0.05], [r, 0.085],
    [r - 0.008, 0.09], [r - 0.018, 0.085], [0.075, 0.05], [0.05, 0.02], [0, 0.018]
  ], x, y, z, 20);
  k.surf('plain', rim, { wet: 0.3, rough: -0.2 });
  k.push(x, y + 0.086, z, 0, Math.PI / 2, 0);
  k.torus(0, 0, 0, r - 0.004, 0.005, 20, 6);
  k.pop();
  if (!full) return;
  k.surf('plain', '#b89050', { wet: 1.0, rough: -0.3 });
  k.cyl(x, y + 0.066, z, 0.082, 0.082, 0.004, 20);
  k.surf('plain', '#e8d8a0', { wet: 0.6 });
  for (let i = 0; i < 6; i++) {
    const a = i * 1.1;
    const pts = [];
    for (let j = 0; j <= 5; j++) {
      const t = j / 5;
      const rr = 0.05 * (0.4 + 0.6 * Math.sin(t * 3 + i));
      pts.push([x + Math.cos(a + t * 2.0) * rr, y + 0.071 + 0.004 * Math.sin(t * 6 + i), z + Math.sin(a + t * 2.0) * rr]);
    }
    k.tube(pts, 0.0035, 4);
  }
  k.surf('plain', '#c89070', { wet: 0.5 });
  for (const [dx, dz, rot] of [[-0.03, 0.02, 0.4], [0.035, -0.01, -0.3]]) {
    k.push(x + dx, y + 0.075, z + dz, rot, 0.2, 0);
    k.cyl(0, 0, 0, 0.034, 0.034, 0.006, 14);
    k.pop();
  }
  for (const [dx, dz] of [[0.0, -0.04], [0.05, 0.03]]) {
    k.surf('plain', '#f0e8d8', { wet: 0.4 });
    k.sphere(x + dx, y + 0.078, z + dz, 0.026, 10, 0.7);
    k.surf('plain', '#e8a020', { wet: 0.5 });
    k.sphere(x + dx, y + 0.082, z + dz, 0.012, 8, 0.6);
  }
  k.surf('plain', '#1a2a1a', { wet: 0.3 });
  k.box(x - 0.02, y + 0.1, z - 0.03, 0.05, 0.06, 0.004);
  k.surf('plain', '#4a8a3a', { wet: 0.5 });
  for (let i = 0; i < 8; i++) {
    const a = i * 0.9, rr = 0.02 + 0.05 * ((i * 37) % 10) / 10;
    k.cyl(x + Math.cos(a) * rr, y + 0.074, z + Math.sin(a) * rr, 0.004, 0.004, 0.004, 6);
  }
}

function bottle(k, x, y, z, h, r, tint) {
  k.surf('plain', tint, { wet: 0.6, rough: -0.3 });
  k.lathe([
    [0, 0], [r * 0.8, 0], [r, 0.02], [r, h * 0.6], [r * 0.5, h * 0.72],
    [r * 0.35, h * 0.8], [r * 0.35, h * 0.95], [r * 0.4, h * 0.96], [r * 0.4, h], [0, h]
  ], x, y, z, 14);
}

function maneki(k, x, y, z) {
  k.surf('plain', '#f0ece0', { wet: 0.3, rough: -0.1 });
  k.lathe([[0, 0], [0.05, 0], [0.06, 0.02], [0.055, 0.09], [0.04, 0.12], [0, 0.12]], x, y, z, 16);
  k.sphere(x, y + 0.15, z, 0.045, 14, 0.95);
  for (const s of [-1, 1]) {
    k.push(x + s * 0.03, y + 0.185, z, 0, 0, s * 0.3);
    k.cyl(0, 0, 0, 0.012, 0.0, 0.03, 6);
    k.pop();
  }
  k.sphere(x + 0.05, y + 0.13, z + 0.02, 0.02, 8);
  k.cyl(x + 0.05, y + 0.1, z + 0.02, 0.012, 0.012, 0.05, 8);
  k.surf('plain', '#c02020', { wet: 0.4 });
  k.push(x, y + 0.115, z, 0, Math.PI / 2, 0);
  k.torus(0, 0, 0, 0.042, 0.006, 16, 6);
  k.pop();
  k.surf('plain', '#d8b040', { wet: 0.4, rough: -0.2 });
  k.sphere(x, y + 0.1, z + 0.04, 0.012, 8);
}

function buildShop(ctx, k, R, steam) {
  const { rig } = ctx;
  const W = 5.6;

  body(k, W, 6.1, 3.2, { surf: 'wood', tint: '#6a5847', roof: 'tiled', parapet: 0, clutter: true, seed: 11 });

  k.surf('concrete', '#6a6a6a', { wet: 0.6, rough: 0.1 });
  k.box(0, 0.03, -1.6, W, 0.06, 3.2);
  k.surf('wood', '#241a12', { wet: 0.2 });
  k.box(0, 2.5, -1.6, W, 0.06, 3.2);

  k.surf('woodfine', '#3a2a1c', { wet: 0.35, rough: 0.05 });
  for (const px of [-2.7, 2.7]) k.box(px, 1.25, 0.06, 0.16, 2.5, 0.16, { bevel: 0.015 });
  k.box(0, 2.35, 0.06, W, 0.18, 0.16, { bevel: 0.01 });

  wall(k, W, 2.4, 6.1, [{ x: 0, y: 4.15, w: 2.6, h: 1.5 }], { surf: 'wood', tint: '#4a3a2c', thick: 0.2, wet: 0.4 });
  eave(k, 0, 2.75, W, 0.85, { tint: '#ffffff', slope: 0.35, rafters: true, gutter: false, pipe: 1 });
  // thin dark half-round gutter, raised and pushed outboard of the lantern line
  k.surf('metal', '#2a2624', { wet: 0.5, rough: 0.1 });
  k.push(0, 2.52, 0.90, 0, 0, Math.PI / 2);
  k.cyl(0, -W / 2 - 0.1, 0, 0.045, 0.045, W + 0.2, 10, { caps: false });
  k.pop();
  wallSign(ctx, k, 'w_ramen', 0, 3.45, 3.6, { emit: 1, lit: true, spots: 4, key: 1.2, z: 0.1 });
  rig.sign(k, 'n_ramen', -1.5, 3.05, 0.12, 2.3, null, 0, { emit: 5, key: 2, power: 6 });
  projectingSign(ctx, k, 'n_rain', -2.6, 4.6, 1.9, { emit: 4, key: 1.5, z: 0.35, box: true });
  windowUnit(ctx, k, 0, 4.15, 2.6, 1.5, { glow: 'win_shoji', emit: 1.0, frame: '#2a2018', style: 'lattice', sill: true, light: true });
  balcony(k, 0, 4.05, 3.2, { depth: 0.8, rail: '#2e2a26', laundry: false, seed: 5 });
  pipes(k, 2.62, 0, 6.0, { n: 3, seed: 9 });
  acUnit(k, -1.8, 5.0, 0.32, { s: 1 });

  // counter
  k.surf('woodfine', '#c8a878', { wet: 0.25, rough: -0.1 });
  k.box(0, 0.99, -0.575, 5.2, 0.06, 0.45, { bevel: 0.015 });
  k.surf('wood', '#2a1e14', { wet: 0.3 });
  for (let i = 0; i < 64; i++) {
    const sx = -2.6 + (i + 0.5) * (5.2 / 64);
    k.box(sx, 0.48, -0.36, 0.055, 0.96, 0.05);
  }
  // dark backing so no pale wall shows through the slat gaps
  k.surf('woodfine', '#2a1a10', { wet: 0.2 });
  k.box(0, 0.48, -0.40, 5.2, 0.96, 0.03);
  // warm strip light under the counter edge, full length, washing the slats down to the floor
  k.surf('plain', '#ffb878', { emit: 4, wet: 0 });
  k.box(0, 0.948, -0.325, 5.2, 0.015, 0.02);
  for (const lx of [-1.9, 0, 1.9]) {
    const lp = k.toWorld(lx, 0.90, -0.28);
    rig.add({ pos: lp, color: '#ffb878', power: 1.6, key: 0.3, size: 0.3 });
  }
  k.surf('metal', '#b08d4a', { wet: 0.4, rough: -0.2 });
  k.tube([[-2.6, 0.18, -0.15], [2.6, 0.18, -0.15]], 0.02, 8);
  for (const bx of [-2.4, 0, 2.4]) k.tube([[bx, 0.18, -0.15], [bx, 0.18, -0.34]], 0.012, 6);
  k.surf('woodfine', '#b89868', { wet: 0.25 });
  k.box(0, 1.20, -0.925, 5.2, 0.04, 0.25, { bevel: 0.01 });

  const stoolX = [-1.9, -0.95, 0, 0.95, 1.9];
  for (let i = 0; i < 5; i++) {
    const pushed = i === 3;
    stool(k, stoolX[i], pushed ? 0.55 : 0.35, pushed ? 0.3 + R.range(-0.1, 0.1) : 0);
  }

  // counter top dressing
  const cy = 1.02, cz = -0.55;
  for (const cx of [-2.2, -1.5, 0.7, 1.5]) {
    k.surf('woodfine', '#a88858', { wet: 0.3 });
    k.box(cx, cy + 0.015, cz, 0.14, 0.03, 0.05, { bevel: 0.005 });
    k.surf('woodfine', '#d8c090', { wet: 0.2 });
    k.tube([[cx - 0.05, cy + 0.035, cz], [cx + 0.05, cy + 0.035, cz]], 0.003, 4);
    k.tube([[cx - 0.05, cy + 0.035, cz + 0.012], [cx + 0.05, cy + 0.035, cz + 0.012]], 0.003, 4);
  }
  bottle(k, -1.0, cy, cz - 0.05, 0.22, 0.035, '#2a1a10');
  bottle(k, -0.85, cy, cz - 0.08, 0.18, 0.03, '#3a2a18');
  k.surf('plain', '#c03028', { wet: 0.4 });
  k.lathe([[0, 0], [0.04, 0], [0.045, 0.01], [0.045, 0.06], [0.04, 0.065], [0, 0.065]], 0.2, cy, cz - 0.05, 12);
  k.surf('plain', '#e8e4d8', { wet: 0.2 });
  k.box(1.0, cy + 0.03, cz - 0.05, 0.1, 0.06, 0.08);
  k.surf('plain', '#c8d8e0', { wet: 0.6, rough: -0.3 });
  k.lathe([[0, 0], [0.06, 0], [0.07, 0.02], [0.07, 0.14], [0.05, 0.16], [0.05, 0.18], [0, 0.18]], 2.0, cy, cz - 0.05, 14);
  for (const gx of [1.85, 2.15]) k.cyl(gx, cy, cz + 0.02, 0.025, 0.022, 0.07, 10);
  bowl(k, -1.0, cy, cz, { full: false, rim: '#c03028' });
  bowl(k, 0.0, cy, cz, { full: true, rim: '#2850a0' });
  bowl(k, 1.0, cy, cz, { full: false, rim: '#c03028' });
  maneki(k, 2.35, cy, cz - 0.05);
  k.surf('woodfine', '#6a4e30', { wet: 0.3 });
  k.push(-2.4, cy, cz - 0.05, 0, -0.3, 0);
  k.box(0, 0.06, 0, 0.12, 0.12, 0.01);
  k.pop();


  // kitchen: white glazed tile, steel stove behind the counter, pots, shelf, rail
  k.surf('tile', '#d9d3c4', { wet: 0.35, rough: -0.15 });
  k.box(0, 1.7, -3.17, 5.3, 3.4, 0.06);
  k.surf('metal', '#b8bcc0', { wet: 0.4, rough: -0.1 });
  k.box(0, 0.90, -2.3, 4.9, 0.06, 1.1, { bevel: 0.01 });
  k.surf('metal', '#8a8e92', { wet: 0.4 });
  for (const lx of [-2.3, 0, 2.3]) for (const lz of [-1.7, -2.9]) k.cyl(lx, 0, lz, 0.03, 0.03, 0.87, 8);
  // raised iron burner frame: three stock pots stand 1.12 -> 1.58 at z -1.55, clear of the serving shelf
  const potDefs = [[-1.0, -1.55], [0.1, -1.55], [1.1, -1.55]];
  k.surf('metal', '#3a3a3e', { wet: 0.3 });
  k.box(0.05, 1.075, -1.55, 2.95, 0.05, 0.50, { bevel: 0.008 });
  k.surf('metal', '#2a2a2e', { wet: 0.3 });
  for (const lx of [-1.38, 1.48]) for (const lz of [-1.70, -1.40]) k.cyl(lx, 0, lz, 0.028, 0.028, 1.05, 8);
  k.tube([[-1.38, 0.34, -1.40], [1.48, 0.34, -1.40]], 0.016, 6);
  k.tube([[-1.38, 0.34, -1.70], [1.48, 0.34, -1.70]], 0.016, 6);
  for (const [px, pz] of potDefs) {
    k.surf('metal', '#2a2a2e', { wet: 0.3 });
    k.cyl(px, 1.10, pz, 0.25, 0.25, 0.02, 18);
    k.push(px, 1.115, pz, 0, Math.PI / 2, 0);
    k.surf('plain', '#3a6aff', { emit: 7, wet: 0 });
    k.torus(0, 0, 0, 0.15, 0.010, 18, 6);
    k.surf('plain', '#ff7a20', { emit: 5, wet: 0 });
    k.torus(0, 0, 0, 0.08, 0.009, 14, 6);
    k.pop();
    const bl = k.toWorld(px, 1.12, pz);
    rig.add({ pos: bl, color: '#4a7aff', power: 0.6, size: 0.2 });
  }
  // three stock pots r0.23, bodies 1.12 -> 1.58, rims above the serving shelf
  for (const [px, pz] of potDefs) {
    const py = 1.12;
    k.surf('steel', '#d4d8dc', { wet: 0.2 });
    k.lathe([[0, 0], [0.23, 0], [0.23, 0.44], [0.245, 0.45], [0.23, 0.46], [0.215, 0.44], [0.215, 0.02], [0, 0.02]], px, py, pz, 24);
    k.surf('steel', '#8e9296', { wet: 0.2 });
    for (const s of [-1, 1]) k.tube([[px + s * 0.23, py + 0.32, pz], [px + s * 0.30, py + 0.32, pz]], 0.013, 6);
    k.surf('plain', '#c8b090', { wet: 1.0, rough: -0.3 });
    k.cyl(px, py + 0.42, pz, 0.215, 0.215, 0.006, 22);
    k.surf('wood', '#b08a58', { wet: 0.2 });
    k.push(px + 0.06, py + 0.46, pz, 0.3, 0.25, 0);
    k.lathe([[0, 0], [0.19, 0], [0.22, 0.015], [0.19, 0.03], [0, 0.03]], 0, 0, 0, 20);
    k.pop();
    const wp = k.toWorld(px, py + 0.46, pz);
    steam.push({ pos: [wp.x, wp.y, wp.z], radius: 0.45, rate: 1.0, kind: 'pot', hot: true });
  }
  // noodle boiler with strainer handles
  {
    const nx = 1.7, nz = -2.3;
    k.surf('metal', '#9aa0a4', { wet: 0.5, rough: -0.1 });
    k.box(nx, 0.93, nz, 0.8, 0.06, 0.6, { bevel: 0.01 });
    k.surf('plain', '#6a7a80', { wet: 1.0, rough: -0.3 });
    k.box(nx, 0.965, nz, 0.72, 0.01, 0.52);
    k.surf('plain', '#3a6aff', { emit: 7, wet: 0 });
    k.box(nx, 0.955, nz, 0.6, 0.006, 0.4);
    for (let i = 0; i < 3; i++) {
      const bx = nx - 0.22 + i * 0.22;
      k.surf('metal', '#c8ccd0', { wet: 0.5 });
      k.cyl(bx, 0.97, nz, 0.09, 0.09, 0.12, 12, { caps: false });
      k.tube([[bx, 1.09, nz], [bx, 1.24, nz + 0.06]], 0.010, 6);
      k.surf('woodfine', '#a88858', { wet: 0.3 });
      k.cyl(bx, 1.24, nz + 0.06, 0.016, 0.016, 0.08, 8);
    }
    const nwp = k.toWorld(nx, 1.05, nz);
    steam.push({ pos: [nwp.x, nwp.y, nwp.z], radius: 0.22, rate: 1.2, kind: 'pot', hot: true });
  }
  // steel shelf, six stacks of five white bowls
  k.surf('metal', '#b8bcc0', { wet: 0.4, rough: -0.1 });
  k.box(0, 1.52, -3.0, 4.6, 0.03, 0.26, { bevel: 0.005 });
  k.surf('metal', '#8a8e92', { wet: 0.4 });
  for (const bx of [-2.2, 0, 2.2]) k.tube([[bx, 1.52, -3.12], [bx, 1.52, -2.88]], 0.012, 6);
  k.surf('plain', '#f0ece2', { wet: 0.3, rough: -0.2 });
  for (let s = 0; s < 6; s++) {
    const sx = -2.0 + s * 0.8;
    for (let i = 0; i < 5; i++) {
      k.lathe([[0, 0], [0.035, 0], [0.05, 0.008], [0.062, 0.03], [0.065, 0.045], [0.058, 0.048], [0.045, 0.03], [0.025, 0.012], [0, 0.01]], sx, 1.535 + i * 0.032, -3.0, 12);
    }
  }
  // rail at 1.78 with ladles, strainers and pans
  k.surf('metal', '#8a8e92', { wet: 0.4 });
  k.tube([[-2.3, 1.78, -2.95], [2.3, 1.78, -2.95]], 0.014, 6);
  for (let i = 0; i < 7; i++) {
    const hx = -2.1 + i * 0.7;
    k.tube([[hx, 1.78, -2.95], [hx, 1.66, -2.95]], 0.006, 5);
    if (i % 3 === 0) {
      k.surf('metal', '#c8ccd0', { wet: 0.5 });
      k.lathe([[0, 0], [0.05, 0], [0.06, 0.02], [0.05, 0.06], [0, 0.06]], hx, 1.58, -2.95, 12);
    } else if (i % 3 === 1) {
      k.surf('metal', '#b8bcc0', { wet: 0.5 });
      k.torus(hx, 1.60, -2.95, 0.07, 0.008, 14, 6);
      k.surf('plain', '#9aa0a4', { wet: 0.6, rough: -0.2 });
      k.cyl(hx, 1.595, -2.95, 0.065, 0.065, 0.004, 14);
    } else {
      k.surf('metal', '#6a6e72', { wet: 0.4 });
      k.push(hx, 1.60, -2.95, 0, Math.PI / 2, 0);
      k.cyl(0, 0, 0, 0.09, 0.09, 0.03, 16);
      k.pop();
      k.tube([[hx + 0.09, 1.60, -2.95], [hx + 0.22, 1.60, -2.95]], 0.010, 6);
    }
  }
  // handwritten menu strip taped across the hood front, on a thin bamboo rod
  {
    const rect = Kit.atlas && Kit.atlas.rects && Kit.atlas.rects['m_strips'];
    const mw = 2.7, mh = rect && rect.aspect ? mw / rect.aspect : 0.36;
    const my = 1.99, mz = -1.27;
    k.sign('m_strips', 0, my, mz, mw, mh, 0, { emit: 0.9, lit: true });
    k.surf('woodfine', '#b89868', { wet: 0.3 });
    k.push(0, my + mh / 2 + 0.022, mz + 0.012, 0, 0, Math.PI / 2);
    k.cyl(0, -mw / 2 - 0.05, 0, 0.012, 0.012, mw + 0.1, 8);
    k.pop();
  }
  // four single paper strips of handwriting on the plank wall left of the counter
  for (const [sz, nm, sw] of [[-0.75, 'm_note', 0.32], [-1.15, 'm_board', 0.55], [-1.55, 'm_note', 0.32], [-1.95, 'm_board', 0.55]]) {
    k.sign(nm, -2.585, 1.75, sz, sw, null, Math.PI / 2, { emit: 0.7, lit: true });
  }
  k.sign('m_board', 2.15, 2.05, -3.10, 0.5, null, 0, { emit: 0.4, lit: true });
  k.sign('m_note', -2.55, 2.02, -3.10, 0.3, null, 0, { emit: 0.35, lit: true });
  // two warm bulbs over the counter
  for (const bx of [-1.2, 1.2]) {
    k.surf('plain', '#1a1a1a', { wet: 0.2 });
    k.tube([[bx, 2.5, -0.5], [bx, 2.12, -0.5]], 0.006, 5);
    k.surf('plain', '#ffcf98', { emit: 9, wet: 0 });
    k.sphere(bx, 2.08, -0.5, 0.045, 12);
    const wp = k.toWorld(bx, 2.08, -0.5);
    rig.add({ pos: wp, color: '#ffcf98', power: 4, key: 2, size: 0.1 });
  }
  // warm fill so tile and steel read bright from inside
  {
    const a = k.toWorld(-1.4, 2.2, -2.5);
    rig.add({ pos: a, color: '#ffcf98', power: 9.6, key: 1.5, size: 0.3 });
    const b = k.toWorld(1.4, 2.0, -2.6);
    rig.add({ pos: b, color: '#ffcf98', power: 8.0, key: 1.2, size: 0.3 });
  }
  // steam rising from the bowls on the counter
  for (const bx of [-1.0, 0.0, 1.0]) {
    const wp = k.toWorld(bx, 1.12, -0.55);
    steam.push({ pos: [wp.x, wp.y, wp.z], radius: 0.07, rate: 0.5, kind: 'bowl', hot: true });
  }

  // extractor hood: tapered stainless canopy, rolled rim, baffle bank, duct out over the eave
  {
    const steel = () => k.surf('steel', '#d4d8dc', { wet: 0.2 });
    const x0 = -1.8, x1 = 1.8, zb = -2.30, zf = -1.30, yb = 1.90, yt = 2.35;
    const zt = zf - (yt - yb) * Math.tan(25 * Math.PI / 180); // front face leans back 25 deg
    steel();
    k.quad([x0, yb, zf], [x1, yb, zf], [x1, yt, zt], [x0, yt, zt]);
    k.quad([x0, yt, zt], [x1, yt, zt], [x1, yt, zb], [x0, yt, zb]);
    k.quad([x0, yb, zb], [x1, yb, zb], [x1, yb, zf], [x0, yb, zf]);
    k.quad([x0, yb, zb], [x0, yb, zf], [x0, yt, zt], [x0, yt, zb]);
    k.quad([x1, yb, zf], [x1, yb, zb], [x1, yt, zb], [x1, yt, zt]);
    k.quad([x0, yt, zb], [x1, yt, zb], [x1, yb, zb], [x0, yb, zb]);
    k.surf('steel', '#8e9296', { wet: 0.2 });
    k.tube([[x0, yb, zf], [x1, yb, zf], [x1, yb, zb], [x0, yb, zb]], 0.018, 6, { closed: true });
    k.surf('steel', '#8e9296', { wet: 0.2 });
    k.box(0, yb - 0.006, -1.72, 3.4, 0.012, 0.62);
    k.surf('plain', '#4a4e52', { wet: 0.3, rough: -0.2 });
    for (let i = 0; i < 24; i++) k.box(-1.61 + i * 0.14, yb - 0.014, -1.72, 0.02, 0.008, 0.56);
    steel();
    k.box(0, 2.85, -1.85, 0.55, 1.0, 0.55, { bevel: 0.01 });
    k.box(0, 3.30, -0.70, 0.50, 0.34, 2.30, { bevel: 0.01 });
    k.surf('steel', '#8e9296', { wet: 0.2 });
    for (const dy of [2.55, 2.95]) k.box(0, dy, -1.85, 0.58, 0.03, 0.58);
    const ewp = k.toWorld(0, 3.3, 0.4);
    steam.push({ pos: [ewp.x, ewp.y, ewp.z], radius: 0.4, rate: 1.5 });
  }

  // (hanging rail now lives on the tile wall)
  // lit refrigerator, far left end
  {
    const fx = -2.3, fz = -2.6;
    k.surf('metal', '#c8ccd0', { wet: 0.4, rough: -0.1 });
    k.box(fx, 0.95, fz - 0.15, 0.66, 1.9, 0.04);
    k.box(fx - 0.31, 0.95, fz + 0.1, 0.04, 1.9, 0.5);
    k.box(fx + 0.31, 0.95, fz + 0.1, 0.04, 1.9, 0.5);
    k.box(fx, 1.88, fz + 0.1, 0.66, 0.04, 0.5);
    k.box(fx, 0.06, fz + 0.1, 0.66, 0.12, 0.5);
    k.surf('plain', '#dff2ff', { emit: 1.2, wet: 0 });
    k.box(fx, 1.0, fz - 0.12, 0.56, 1.5, 0.02);
    k.surf('metal', '#9aa0a4', { wet: 0.4 });
    for (const sy of [0.55, 0.95, 1.35]) k.box(fx, sy, fz + 0.05, 0.56, 0.02, 0.4);
    k.surf('plain', '#eaf6ff', { emit: 2.0, wet: 0 });
    k.box(fx, 1.72, fz + 0.05, 0.5, 0.03, 0.3);
    const bR = rng(77);
    for (const sy of [0.56, 0.96, 1.36]) {
      for (let i = 0; i < 4; i++) {
        const bx = fx - 0.2 + i * 0.13 + bR.range(-0.02, 0.02);
        bottle(k, bx, sy, fz + 0.02, 0.2 + bR.range(-0.03, 0.04), 0.03, bR.chance(0.5) ? '#2a6a3a' : '#5a3a1a');
      }
    }
    k.surf('metal', '#b8bcc0', { wet: 0.5, rough: -0.2 });
    k.box(fx - 0.29, 1.0, fz + 0.35, 0.06, 1.6, 0.04);
    k.box(fx + 0.29, 1.0, fz + 0.35, 0.06, 1.6, 0.04);
    k.box(fx, 1.78, fz + 0.35, 0.6, 0.06, 0.04);
    k.box(fx, 0.22, fz + 0.35, 0.6, 0.06, 0.04);
    k.box(fx + 0.24, 1.0, fz + 0.38, 0.03, 0.5, 0.03);
    const fwp2 = k.toWorld(fx, 1.0, fz + 0.6);
    rig.add({ pos: fwp2, color: '#cfe8ff', power: 1.5, key: 1.0, size: 0.3 });
  }
  // serving-shelf dressing: bottles, chopstick box, jars, towels, plates — nothing emits
  {
    const sy = 1.22, sz = -0.925;
    const bR = rng(404);
    const bottleCols = ['#2a1a10', '#4a1410', '#3a2412', '#5a1a14', '#241408'];
    const bottleX = [-2.30, -1.78, -1.42, -0.90, -0.46];
    for (let i = 0; i < 5; i++) {
      bottle(k, bottleX[i], sy, sz + bR.range(-0.03, 0.03), 0.20 + bR.range(-0.03, 0.06), 0.030 + bR.range(-0.004, 0.006), bottleCols[i]);
    }
    // small round wooden box of chopsticks
    k.surf('woodfine', '#8a6a44', { wet: 0.3 });
    k.lathe([[0, 0], [0.085, 0], [0.09, 0.01], [0.09, 0.07], [0.08, 0.075]], 0.02, sy, sz, 18);
    k.surf('woodfine', '#c8a878', { wet: 0.25 });
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7, rr = 0.02 + 0.05 * ((i * 37) % 10) / 10;
      const cx = 0.02 + Math.cos(a) * rr, cz = sz + Math.sin(a) * rr;
      k.tube([[cx, sy + 0.05, cz], [cx + 0.01, sy + 0.20 + 0.02 * ((i * 13) % 5) / 5, cz + 0.01]], 0.0035, 4);
    }
    // three ceramic jars: cream, ochre-brown, slate — no emission
    const jarDefs = [[0.52, 0.080, 0.15, '#e8dcc0'], [0.94, 0.100, 0.18, '#a87838'], [1.44, 0.120, 0.21, '#5a6068']];
    for (const [jx, jr, jh, jc] of jarDefs) {
      k.surf('plain', jc, { wet: 0.4, rough: -0.15 });
      k.lathe([[0, 0], [jr * 0.8, 0], [jr, jh * 0.25], [jr, jh * 0.72], [jr * 0.72, jh * 0.92], [jr * 0.78, jh], [0, jh]], jx, sy, sz, 18);
      k.cyl(jx, sy + jh + 0.007, sz, jr * 0.82, jr * 0.82, 0.014, 18);
    }
    // two folded white towels
    k.surf('cloth', '#ece8e0', { wet: 0.2 });
    k.box(1.92, sy + 0.03, sz, 0.20, 0.06, 0.16, { bevel: 0.01 });
    k.box(1.92, sy + 0.085, sz, 0.18, 0.05, 0.15, { bevel: 0.01 });
    k.box(2.16, sy + 0.025, sz + 0.01, 0.16, 0.05, 0.14, { bevel: 0.01 });
    k.box(2.16, sy + 0.07, sz + 0.01, 0.15, 0.04, 0.13, { bevel: 0.01 });
    // stack of four small dark plates
    k.surf('plain', '#2a2a30', { wet: 0.4, rough: -0.2 });
    for (let i = 0; i < 4; i++) {
      k.lathe([[0, 0], [0.03, 0], [0.065, 0.008], [0.07, 0.016], [0.062, 0.018], [0.03, 0.010], [0, 0.008]], 2.44, sy + i * 0.018, sz, 16);
    }
  }
  // hanging bunch of dried chillies on the back wall
  {
    const cx = 0.6, cz = -2.9;
    k.surf('metal', '#6a6e72', { wet: 0.3 });
    k.tube([[cx, 2.5, cz], [cx, 2.2, cz]], 0.005, 5);
    k.surf('plain', '#c02020', { wet: 0.3 });
    const cR = rng(31);
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7, rr = 0.03 + 0.05 * cR();
      const cy = 2.18 - 0.05 * i / 9;
      k.push(cx + Math.cos(a) * rr, cy, cz + Math.sin(a) * rr, a, 0.3, 0);
      k.lathe([[0, 0], [0.012, 0], [0.016, 0.03], [0.008, 0.07], [0, 0.09]], 0, 0, 0, 8);
      k.pop();
    }
  }
  // sacks, crates, cutting board
  k.surf('plain', '#c8b890', { wet: 0.2 });
  for (const [sx, sz] of [[2.3, -2.7], [2.0, -2.9]]) k.sphere(sx, 0.25, sz, 0.22, 10, 1.2);
  k.surf('wood', '#8a6a44', { wet: 0.3 });
  k.box(2.4, 0.2, -2.2, 0.5, 0.4, 0.4);
  k.box(2.4, 0.6, -2.2, 0.5, 0.4, 0.4);
  k.surf('woodfine', '#c8a878', { wet: 0.3 });
  k.box(-0.5, 0.92, -2.0, 0.5, 0.04, 0.35);
  k.surf('metal', '#d0d4d8', { wet: 0.4, rough: -0.2 });
  k.box(-0.5, 0.95, -2.0, 0.3, 0.005, 0.04);
  k.surf('woodfine', '#3a2a1c', { wet: 0.3 });
  k.box(-0.32, 0.95, -2.0, 0.1, 0.02, 0.03);
  k.surf('plain', '#4a8a3a', { wet: 0.5 });
  for (let i = 0; i < 6; i++) k.tube([[-0.6 + i * 0.04, 0.95, -1.95], [-0.55 + i * 0.04, 0.95, -1.9]], 0.004, 4);

  // clock 00:07, radio, towels, calendar
  k.surf('plain', '#e8e4d8', { wet: 0.2 });
  k.push(1.8, 2.0, -3.1, 0, Math.PI / 2, 0);
  k.cyl(0, 0, 0, 0.16, 0.16, 0.03, 20);
  k.pop();
  k.surf('plain', '#1a1a1a', { wet: 0.2 });
  k.tube([[1.8, 2.0, -3.08], [1.8, 2.1, -3.08]], 0.006, 4);
  const ma = 42 * Math.PI / 180;
  k.tube([[1.8, 2.0, -3.08], [1.8 + Math.sin(ma) * 0.12, 2.0 + Math.cos(ma) * 0.12, -3.08]], 0.005, 4);
  k.surf('plain', '#c02828', { wet: 0.3 });
  k.box(-1.8, 1.5, -3.05, 0.3, 0.18, 0.1, { bevel: 0.01 });
  k.surf('metal', '#2a2a2a', { wet: 0.3 });
  k.box(-1.8, 1.5, -2.99, 0.2, 0.1, 0.01);
  k.surf('cloth', '#d8d0c0', { wet: 0.2 });
  k.box(-1.0, 1.7, -2.9, 0.2, 0.3, 0.01);
  k.box(-0.7, 1.65, -2.9, 0.18, 0.28, 0.01);
  k.surf('plain', '#e8e0d0', { wet: 0.1 });
  k.quad([2.2, 1.6, -3.14], [2.5, 1.6, -3.14], [2.5, 1.9, -3.14], [2.2, 1.9, -3.14]);
  k.surf('plain', '#c02828', { wet: 0.1 });
  k.box(2.35, 1.85, -3.13, 0.2, 0.02, 0.005);

  // menus

  k.sign('m_board', 2.55, 1.55, 0.12, 0.55, null, 0, { emit: 0.6, lit: true });
  k.sign('m_photo', 0.8, 0.7, -0.33, 0.4, null, 0, { emit: 0.3, lit: true });
  k.sign('m_hours', -2.5, 1.6, 0.1, 0.3, null, 0, { emit: 0.4, lit: true });
  k.sign('m_note', 2.4, 1.2, 0.1, 0.25, null, 0, { emit: 0.3, lit: true });

  norenCurtain(k, 'noren_ramen', 0, 2.40, 4.9, 0.42, { panels: 5, z: 0.10 });
  lanterns(ctx, k, 'l_red', -2.0, 2.0, 2.10, 0.78, 5, { r: 0.17, h: 0.44, emit: 3.9, flick: 4, power: 0.9, key: 0.6 });
  lanterns(ctx, k, 'l_red', 2.62, 2.05, 0.62, 0.5, 1, { r: 0.27, h: 0.72, emit: 3.6, flick: 4, power: 3, key: 1.2 });
  // small black caps directly on each paper lantern's top and bottom
  k.surf('plain', '#14100e', { wet: 0.3 });
  for (let i = 0; i < 5; i++) {
    const lx = -2.0 + i;
    k.cyl(lx, 2.10 + 0.22 + 0.0125, 0.78, 0.09, 0.09, 0.025, 14);
    k.cyl(lx, 2.10 - 0.22 - 0.0125, 0.78, 0.09, 0.09, 0.025, 14);
  }
  k.cyl(2.335, 0.62 + 0.36 + 0.0125, 0.5, 0.09, 0.09, 0.025, 16);
  k.cyl(2.335, 0.62 - 0.36 - 0.0125, 0.5, 0.09, 0.09, 0.025, 16);

  // (counter bulbs are hung in the kitchen block above)
  k.surf('plain', '#ffcf98', { emit: 6, wet: 0 });
  k.box(0, 2.3, -2.2, 3.0, 0.04, 0.06);
  k.surf('metal', '#8a8e92', { wet: 0.3 });
  k.box(0, 2.34, -2.2, 3.1, 0.05, 0.1);
  const fwp = k.toWorld(0, 2.3, -2.2);
  rig.add({ pos: fwp, color: '#ffcf98', power: 6, key: 1.5, size: 0.3 });

  clutterLow(k, -2.7, -2.0, { seed: 3, z: 0.3, density: 0.8 });
  clutterLow(k, 2.2, 2.7, { seed: 4, z: 0.3, density: 0.6 });
}

function buildVendingBuilding(ctx, k, R) {
  const { rig } = ctx;
  const W = 3.6, H = 9.0, D = 8.0;
  body(k, W, H, D, { surf: 'concrete', tint: '#5a5a5e', roof: 'flat', parapet: 0.5, clutter: true, seed: 21 });
  wall(k, W, 0, H, [], { surf: 'concrete', tint: '#6a6a6e', thick: 0.2, wet: 0.5 });
  for (const wx of [-0.9, 0.9]) {
    windowUnit(ctx, k, wx, 2.3, 0.9, 1.2, { glow: 'win_curtain', emit: 2.4, frame: '#22201e', style: 'sash', sill: true, light: true });
    windowUnit(ctx, k, wx, 6.4, 0.9, 1.2, { glow: 'win_curtain', emit: 2.4, frame: '#22201e', style: 'sash', sill: true, light: true });
  }
  pipes(k, -1.6, 0, H, { n: 3, seed: 12 });
  pipes(k, 1.6, 0, H, { n: 2, seed: 13 });
  rig.sign(k, 'n_koi', 0, 4.3, 0.12, 2.6, null, 0, { emit: 5, key: 2, power: 6 });
  acUnit(k, -1.2, 7.9, 0.32, { s: 1 });
  // vertical banner high on the alley-facing wall, clear of the windows and the koi board
  {
    const sy = 7.4, sh = 2.4;
    const rect = Kit.atlas && Kit.atlas.rects && Kit.atlas.rects['b_hair'];
    const sw = Math.min(sh * (rect && rect.aspect ? rect.aspect : 0.4), 0.9);
    k.surf('metal', '#232326', { wet: 0.7 });
    k.box(0, sy, 0.06, sw + 0.1, sh + 0.1, 0.12);
    k.sign('b_hair', 0, sy, 0.126, sw, sh, 0, { emit: 4, wet: 0.25 });
    k.surf('metal', '#3a3a3e', { wet: 0.6 });
    for (const by of [-0.8, 0.8]) k.box(0, sy + by, 0.03, 0.05, 0.05, 0.1);
    rig.add({ pos: k.toWorld(0, sy, 0.7), color: '#ff5a8a', power: 5, key: 0.8, size: 0.5 });
  }
  // canopy over the vending bay, its fascia framed by two thin neon tubes
  k.surf('metal', '#2e2e32', { wet: 0.7, rough: 0.1 });
  k.box(0, 2.20, 0.5, 3.4, 0.06, 1.0);
  k.surf('metal', '#232326', { wet: 0.6 });
  k.box(0, 2.08, 0.98, 3.4, 0.18, 0.05);
  const tubes = [['#ff2e7e', 2.12], ['#27d7ff', 2.00]];
  for (const [col, ty] of tubes) {
    k.surf('plain', col, { emit: 7, wet: 0 });
    k.push(0, ty, 1.01, 0, 0, Math.PI / 2);
    k.cyl(0, -1.7, 0, 0.02, 0.02, 3.4, 8);
    k.pop();
    rig.add({ pos: k.toWorld(0, ty, 1.25), color: col, power: 2, key: 0.6, size: 0.3 });
  }
}

function buildMachine(ctx, k, R, name, lightCol) {
  const { rig } = ctx;
  const w = 0.78, h = 1.83, d = 0.62;
  const frontZ = 0.66;
  // feet
  k.surf('metal', '#3a3a3e', { wet: 0.3 });
  for (const fx of [-0.32, 0.32]) for (const fz of [0.12, 0.58]) k.cyl(fx, 0, fz, 0.03, 0.03, 0.06, 8);
  // beveled case
  k.surf('metal', '#8a8a90', { wet: 0.4, rough: -0.1 });
  k.box(0, 0.06 + (h - 0.06) / 2, 0.35, w, h - 0.06, d, { bevel: 0.02 });
  // the atlas picture IS the front face
  k.sign(name, 0, 0.98, frontZ + 0.004, 0.74, 1.385, 0, { emit: 1.5, lit: false });
  // thin raised frame round the product window (top 60% of the picture)
  const winTop = 1.6725, winBot = 0.8415, winX = 0.37;
  k.surf('metal', '#5a5a60', { wet: 0.4, rough: -0.1 });
  const fz2 = frontZ + 0.008, ft = 0.012, fd = 0.014;
  k.box(0, winTop, fz2, winX * 2 + ft, ft, fd);
  k.box(0, winBot, fz2, winX * 2 + ft, ft, fd);
  k.box(-winX, (winTop + winBot) / 2, fz2, ft, winTop - winBot, fd);
  k.box(winX, (winTop + winBot) / 2, fz2, ft, winTop - winBot, fd);
  // delivery-flap lip and coin-tray lip
  k.surf('metal', '#4a4a4e', { wet: 0.4 });
  k.box(0, 0.30, frontZ + 0.02, 0.34, 0.02, 0.05);
  k.box(0, 0.52, frontZ + 0.015, 0.2, 0.015, 0.03);
  // side vents
  k.surf('metal', '#6a6a70', { wet: 0.3 });
  for (let i = 0; i < 5; i++) k.box(0.395, 0.4 + i * 0.08, 0.35, 0.01, 0.04, 0.4);
  // power cable
  k.surf('plain', '#1a1a1a', { wet: 0.2 });
  k.tube([[0, 0.1, 0.05], [0, 0.05, -0.1], [0.2, 0.02, -0.2]], 0.01, 5);
  // forward throw onto the wet paving
  const lp = k.toWorld(0, 1.0, frontZ + 0.4);
  rig.add({ pos: lp, color: lightCol, power: 5, key: 1.5, size: 0.25 });
}

function buildBinAndUmbrella(ctx, k, R) {
  const bx = -1.25, bz = 0.4;
  k.surf('metal', '#4a6a4a', { wet: 0.4 });
  k.box(bx, 0.45, bz, 0.5, 0.9, 0.45, { bevel: 0.02 });
  k.surf('plain', '#1a2a1a', { wet: 0.3 });
  for (let i = 0; i < 3; i++) {
    k.push(bx - 0.12 + i * 0.12, 0.7, bz + 0.23, 0, Math.PI / 2, 0);
    k.cyl(0, 0, 0, 0.04, 0.04, 0.02, 10);
    k.pop();
  }
  k.surf('metal', '#c0c0c0', { wet: 0.5, rough: -0.2 });
  k.cyl(bx - 0.1, 0.9, bz, 0.03, 0.03, 0.12, 10);
  k.cyl(bx + 0.08, 0.9, bz + 0.05, 0.03, 0.03, 0.12, 10);
  // closed umbrella: tip on the wet paving 0.22 m out from the machine fronts and
  // just past the left edge of the first machine, so no product window is covered.
  // Shaft leans back 12 deg toward the machine's front-left corner; 0.86 m long,
  // highest point ~0.85 m. Built in a frame whose +Y is the shaft axis.
  {
    const lean = 12 * Math.PI / 180;
    const hx = 0.25, hz = -0.968; // horizontal lean direction in the facade frame
    k.push(-0.98, 0, 0.88, Math.atan2(hx, hz), lean, 0);
    // steel ferrule at the tip, then the thin shaft
    k.surf('metal', '#9aa0a4', { wet: 0.5, rough: -0.2 });
    k.lathe([[0, 0], [0.007, 0.004], [0.007, 0.10], [0.005, 0.14], [0, 0.145]], 0, 0, 0, 8);
    k.tube([[0, 0.10, 0], [0, 0.74, 0]], 0.008, 6);
    // folded canopy: slim pointed spindle, 0.55 m, never wider than 0.035 m
    k.surf('plain', '#aab8c4', { wet: 0.9, rough: -0.4 });
    k.lathe([
      [0.0, 0.0], [0.011, 0.02], [0.026, 0.10], [0.034, 0.22], [0.035, 0.30],
      [0.030, 0.40], [0.020, 0.48], [0.008, 0.53], [0.0, 0.55]
    ], 0, 0.14, 0, 10);
    // velcro strap pinching the folds
    k.surf('plain', '#2a2a30', { wet: 0.5 });
    k.push(0, 0.44, 0, 0, Math.PI / 2, 0);
    k.torus(0, 0, 0, 0.034, 0.005, 12, 5);
    k.pop();
    // white J handle: grip, hook over the top, short return
    k.surf('plain', '#e8e4dc', { wet: 0.4, rough: -0.1 });
    const hp = [[0, 0.70, 0], [0, 0.78, 0], [0, 0.825, 0]];
    for (let i = 1; i <= 6; i++) {
      const a = i * Math.PI / 12;
      hp.push([0, 0.825 + 0.03 * Math.sin(a), 0.03 - 0.03 * Math.cos(a)]);
    }
    hp.push([0, 0.80, 0.06], [0, 0.775, 0.06]);
    k.tube(hp, 0.011, 6);
    k.surf('metal', '#8a8e92', { wet: 0.4 });
    k.cyl(0, 0.695, 0, 0.013, 0.013, 0.02, 8);
    k.pop();
  }
}

export function build(ctx) {
  const { rig } = ctx;
  const k = new Kit();
  const R = rng(90210);
  const meshes = [];
  const steam = [];

  k.at(3.2, 0, 6.4, -Math.PI / 2, () => { buildShop(ctx, k, R, steam); });
  k.at(3.2, 0, 1.8, -Math.PI / 2, () => { buildVendingBuilding(ctx, k, R); });
  const machineZ = [1.3, 2.15, 3.0];
  const machineNames = ['v_ramen', 'v_drink1', 'v_drink2'];
  const machineLight = ['#ffd2a0', '#cfe0ff', '#d8ffe8'];
  for (let i = 0; i < 3; i++) {
    const zc = machineZ[i];
    k.at(3.2, 0, zc, -Math.PI / 2, () => { buildMachine(ctx, k, R, machineNames[i], machineLight[i]); });
  }
  k.at(3.2, 0, 1.8, -Math.PI / 2, () => { buildBinAndUmbrella(ctx, k, R); });

  rig.blocks ??= [];
  rig.blocks.push({ min: [3.2, 2.9, 3.6], max: [6.4, 6.9, 9.2] });
  rig.blocks.push({ min: [6.5, 0.0, 3.6], max: [8.5, 2.6, 9.2] });

  const geo = k.geometry();
  const mat = cityMaterial();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ramen';
  meshes.push(mesh);

  return { meshes, steam };
}
