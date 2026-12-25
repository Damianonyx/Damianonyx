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
  eave(k, 0, 2.75, W, 0.85, { tint: '#ffffff', slope: 0.35, rafters: true, gutter: true, pipe: 1 });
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
  // serving shelf dressing
  bottle(k, -1.6, 1.22, -0.925, 0.16, 0.028, '#2a1a10');
  bottle(k, -1.45, 1.22, -0.925, 0.14, 0.026, '#3a2a18');
  k.surf('plain', '#c8b060', { wet: 0.4 });
  k.lathe([[0, 0], [0.05, 0], [0.06, 0.02], [0.05, 0.1], [0.03, 0.12], [0, 0.12]], 0.6, 1.22, -0.925, 12);

  // kitchen
  k.surf('metal', '#b8bcc0', { wet: 0.4, rough: -0.1 });
  k.box(0, 0.945, -1.7, 4.8, 0.05, 0.8, { bevel: 0.01 });
  for (const lx of [-2.3, 0, 2.3]) for (const lz of [-1.35, -2.05]) k.cyl(lx, 0, lz, 0.025, 0.025, 0.92, 8);
  k.sign('in_kitchen', 0, 1.225, -3.15, 5.3, 2.45, 0, { emit: 0.9, lit: false });

  const potX = [-1.4, -0.3, 0.8];
  for (let i = 0; i < 3; i++) {
    const px = potX[i], pz = -1.75, py = 1.02;
    k.surf('metal', '#4a4a4e', { wet: 0.3 });
    k.push(px, 0.99, pz, 0, Math.PI / 2, 0);
    k.torus(0, 0, 0, 0.12, 0.02, 16, 6);
    k.pop();
    k.surf('plain', '#3a6aff', { emit: 8, wet: 0 });
    k.cyl(px, 0.97, pz, 0.07, 0.02, 0.05, 10);
    k.surf('metal', '#d8dade', { wet: 0.3, rough: -0.15 });
    k.lathe([[0, 0], [0.2, 0], [0.22, 0.015], [0.22, 0.43], [0.235, 0.445], [0.22, 0.455], [0.2, 0.44], [0.2, 0.02], [0, 0.02]], px, py, pz, 22);
    for (const s of [-1, 1]) k.tube([[px + s * 0.22, py + 0.3, pz], [px + s * 0.28, py + 0.3, pz]], 0.012, 6);
    k.push(px + 0.05, py + 0.46, pz, 0.3, 0.25 + R.range(-0.05, 0.05), 0);
    k.lathe([[0, 0], [0.18, 0], [0.21, 0.015], [0.18, 0.03], [0, 0.03]], 0, 0, 0, 18);
    k.pop();
    const wp = k.toWorld(px, py + 0.5, pz);
    steam.push({ pos: [wp.x, wp.y, wp.z], radius: 0.32, rate: 1.0 });
    const bl = k.toWorld(px, 1.0, pz);
    rig.add({ pos: bl, color: '#3a6aff', power: 1.0, size: 0.2 });
  }
  // warm heat lamp hung under the hood, ~0.5 m above the pots
  k.surf('metal', '#5a5e62', { wet: 0.3 });
  k.tube([[-0.3, 1.99, -1.6], [-0.3, 1.9, -1.6]], 0.006, 5);
  k.surf('metal', '#9aa0a4', { wet: 0.3, rough: -0.1 });
  k.cyl(-0.3, 1.82, -1.6, 0.13, 0.05, 0.08, 16, { caps: false });
  k.surf('plain', '#ffc98a', { emit: 12, wet: 0 });
  k.sphere(-0.3, 1.82, -1.6, 0.045, 12);
  const hwp = k.toWorld(-0.3, 1.82, -1.6);
  rig.add({ pos: hwp, color: '#ffc98a', power: 3, key: 1.5, size: 0.15 });

  // noodle boiler
  const nx = 1.8, nz = -2.3;
  k.surf('metal', '#9aa0a4', { wet: 0.5, rough: -0.1 });
  k.box(nx, 0.2, nz, 0.7, 0.4, 0.5);
  k.box(nx, 0.675, nz, 0.8, 0.55, 0.6, { bevel: 0.01 });
  k.surf('plain', '#6a7a80', { wet: 1.0, rough: -0.3 });
  k.box(nx, 0.94, nz, 0.72, 0.01, 0.52);
  for (let i = 0; i < 6; i++) {
    const bx = nx - 0.25 + (i % 3) * 0.25;
    const bz = nz - 0.12 + Math.floor(i / 3) * 0.24;
    k.surf('metal', '#8a8e92', { wet: 0.4 });
    k.box(bx, 0.98, bz, 0.16, 0.1, 0.16);
    k.surf('woodfine', '#a88858', { wet: 0.3 });
    k.tube([[bx, 1.03, bz], [bx, 1.18, bz]], 0.012, 6);
  }
  const nwp = k.toWorld(nx, 1.05, nz);
  steam.push({ pos: [nwp.x, nwp.y, nwp.z], radius: 0.3, rate: 1.2 });

  // extractor hood + duct out above the eave
  k.surf('metal', '#b0b4b8', { wet: 0.4, rough: -0.1 });
  k.box(0, 2.05, -1.8, 3.6, 0.12, 0.9, { bevel: 0.01 });
  k.box(0, 1.95, -1.8, 3.4, 0.1, 0.8);
  k.surf('metal', '#7a7e82', { wet: 0.3 });
  for (let i = 0; i < 8; i++) k.box(-1.5 + i * 0.43, 1.9, -1.8, 0.36, 0.02, 0.7);
  k.surf('metal', '#a0a4a8', { wet: 0.4 });
  k.box(0, 2.65, -1.8, 0.5, 1.2, 0.5);
  k.box(0, 3.25, -0.6, 0.5, 0.35, 2.4);
  const ewp = k.toWorld(0, 3.3, 0.6);
  steam.push({ pos: [ewp.x, ewp.y, ewp.z], radius: 0.4, rate: 1.5 });

  // rail with ladles
  k.surf('metal', '#8a8e92', { wet: 0.4 });
  k.tube([[-2.2, 1.6, -2.6], [2.2, 1.6, -2.6]], 0.015, 6);
  for (let i = 0; i < 4; i++) {
    const lx = -1.8 + i * 1.2;
    k.tube([[lx, 1.6, -2.6], [lx, 1.45, -2.6]], 0.008, 5);
    k.surf('metal', '#c8ccd0', { wet: 0.5 });
    k.lathe([[0, 0], [0.05, 0], [0.06, 0.02], [0.05, 0.05], [0, 0.05]], lx, 1.38, -2.6, 12);
  }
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
  // serving-shelf colour: red + blue bowl stacks, sake bottles, lit jars, basket, towels
  {
    const sy = 1.22, sz = -0.925;
    k.surf('plain', '#c03028', { wet: 0.35, rough: -0.2 });
    for (let i = 0; i < 4; i++) k.lathe([[0, 0], [0.05, 0], [0.07, 0.015], [0.09, 0.05], [0.095, 0.08], [0.085, 0.085], [0.07, 0.05], [0.04, 0.02], [0, 0.018]], -1.9, sy + i * 0.05, sz, 14);
    k.surf('plain', '#2850a0', { wet: 0.35, rough: -0.2 });
    for (let i = 0; i < 4; i++) k.lathe([[0, 0], [0.05, 0], [0.07, 0.015], [0.09, 0.05], [0.095, 0.08], [0.085, 0.085], [0.07, 0.05], [0.04, 0.02], [0, 0.018]], -1.6, sy + i * 0.05, sz, 14);
    bottle(k, -0.9, sy, sz, 0.24, 0.032, '#2a6a3a');
    bottle(k, -0.72, sy, sz, 0.22, 0.03, '#3a7a4a');
    const jarCols = ['#ffb066', '#7ad04a', '#ff5a5a', '#27d7ff'];
    for (let i = 0; i < 4; i++) {
      const jx = 0.1 + i * 0.3;
      k.surf('plain', jarCols[i], { emit: 1.2, wet: 0.8, rough: -0.3 });
      k.lathe([[0, 0], [0.05, 0], [0.06, 0.01], [0.06, 0.14], [0.05, 0.16], [0.05, 0.17], [0, 0.17]], jx, sy, sz, 14);
      k.surf('metal', '#8a8e92', { wet: 0.4 });
      k.cyl(jx, sy + 0.17, sz, 0.055, 0.055, 0.02, 14);
    }
    k.surf('plain', '#e8c020', { wet: 0.4, rough: -0.1 });
    k.box(1.8, sy + 0.01, sz, 0.3, 0.02, 0.22);
    k.box(1.66, sy + 0.07, sz, 0.02, 0.12, 0.22);
    k.box(1.94, sy + 0.07, sz, 0.02, 0.12, 0.22);
    k.box(1.8, sy + 0.07, sz - 0.1, 0.3, 0.12, 0.02);
    k.box(1.8, sy + 0.07, sz + 0.1, 0.3, 0.12, 0.02);
    k.tube([[1.66, sy + 0.13, sz], [1.8, sy + 0.2, sz], [1.94, sy + 0.13, sz]], 0.008, 5);
    k.surf('cloth', '#e8e4dc', { wet: 0.2 });
    k.box(2.3, sy - 0.08, sz + 0.13, 0.16, 0.2, 0.015);
    k.box(2.5, sy - 0.06, sz + 0.13, 0.14, 0.16, 0.015);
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
  k.sign('m_strips', 0, 1.86, -2.95, 3.4, null, 0, { emit: 0.25, lit: true });
  k.sign('m_board', 2.55, 1.55, 0.12, 0.55, null, 0, { emit: 0.6, lit: true });
  k.sign('m_photo', 0.8, 0.7, -0.33, 0.4, null, 0, { emit: 0.3, lit: true });
  k.sign('m_hours', -2.5, 1.6, 0.1, 0.3, null, 0, { emit: 0.4, lit: true });
  k.sign('m_note', 2.4, 1.2, 0.1, 0.25, null, 0, { emit: 0.3, lit: true });

  noren(ctx, k, 'noren_ramen', 0, 1.92, 4.9, 0.48, { panels: 5, z: 0.10, rod: true, sway: 0.035 });
  lanterns(ctx, k, 'l_red', -2.0, 2.0, 2.42, 0.78, 5, { r: 0.17, h: 0.44, emit: 2.6, flick: 4, power: 0.9, key: 0.6 });
  lanterns(ctx, k, 'l_red', 2.62, 2.05, 0.62, 0.5, 1, { r: 0.27, h: 0.72, emit: 2.4, flick: 4, power: 3, key: 1.2 });

  // interior lamps
  for (const bx of [-1.8, -0.6, 0.6, 1.8]) {
    k.surf('plain', '#1a1a1a', { wet: 0.2 });
    k.tube([[bx, 2.5, -0.7], [bx, 2.1, -0.7]], 0.006, 5);
    k.surf('metal', '#c8c0b0', { wet: 0.3, rough: -0.1 });
    k.cyl(bx, 2.0, -0.7, 0.14, 0.04, 0.1, 16, { caps: false });
    k.surf('plain', '#ffbe78', { emit: 14, wet: 0 });
    k.sphere(bx, 1.95, -0.7, 0.045, 12);
    const wp = k.toWorld(bx, 1.95, -0.7);
    rig.add({ pos: wp, color: '#ffbe78', power: 5, key: 2, size: 0.1 });
  }
  k.surf('plain', '#ffe2b8', { emit: 6, wet: 0 });
  k.box(0, 2.3, -2.2, 3.0, 0.04, 0.06);
  k.surf('metal', '#8a8e92', { wet: 0.3 });
  k.box(0, 2.34, -2.2, 3.1, 0.05, 0.1);
  const fwp = k.toWorld(0, 2.3, -2.2);
  rig.add({ pos: fwp, color: '#ffe2b8', power: 5, key: 1.5, size: 0.3 });

  clutterLow(k, -2.7, -2.0, { seed: 3, z: 0.3, density: 0.8 });
  clutterLow(k, 2.2, 2.7, { seed: 4, z: 0.3, density: 0.6 });
}

function buildVendingBuilding(ctx, k, R) {
  const { rig } = ctx;
  const W = 3.6, H = 9.0, D = 8.0;
  body(k, W, H, D, { surf: 'concrete', tint: '#5a5a5e', roof: 'flat', parapet: 0.5, clutter: true, seed: 21 });
  wall(k, W, 0, H, [], { surf: 'concrete', tint: '#6a6a6e', thick: 0.2, wet: 0.5 });
  for (const wx of [-0.9, 0.9]) {
    windowUnit(ctx, k, wx, 2.3, 0.9, 1.2, { glow: 'win_curtain', emit: 0.8, frame: '#22201e', style: 'sash', sill: true, light: true });
    windowUnit(ctx, k, wx, 6.4, 0.9, 1.2, { glow: 'win_curtain', emit: 0.6, frame: '#22201e', style: 'sash', sill: true, light: false });
  }
  pipes(k, -1.6, 0, H, { n: 3, seed: 12 });
  pipes(k, 1.6, 0, H, { n: 2, seed: 13 });
  rig.sign(k, 'n_koi', 0, 4.3, 0.12, 2.6, null, 0, { emit: 5, key: 2, power: 6 });
  acUnit(k, -1.2, 7.9, 0.32, { s: 1 });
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
  // clear plastic umbrella leaning at the machines
  const ux = -0.8, uz = 0.5;
  k.surf('plain', '#c8e0e8', { wet: 0.8, rough: -0.3 });
  k.push(ux + 0.08, 0.95, uz + 0.04, 0.2, 0, 0.25);
  k.cyl(0, 0, 0, 0.35, 0.02, 0.25, 12, { caps: false });
  k.pop();
  k.surf('metal', '#a0a0a0', { wet: 0.4 });
  k.tube([[ux - 0.1, 0.05, uz - 0.05], [ux + 0.1, 1.0, uz + 0.05]], 0.012, 6);
  k.tube([[ux - 0.1, 0.05, uz - 0.05], [ux - 0.15, 0.0, uz - 0.1]], 0.012, 6);
  k.surf('plain', '#a8c0c8', { wet: 0.6 });
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    k.tube([[ux + 0.08, 1.07, uz + 0.04], [ux + 0.08 + Math.cos(a) * 0.33, 0.95, uz + 0.04 + Math.sin(a) * 0.33]], 0.004, 4);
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
  rig.blocks.push({ min: [3.2, 2.6, 3.6], max: [6.4, 6.9, 9.2] });
  rig.blocks.push({ min: [4.4, 0.0, 3.6], max: [6.4, 2.6, 9.2] });

  const geo = k.geometry();
  const mat = cityMaterial();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ramen';
  meshes.push(mesh);

  return { meshes, steam };
}
