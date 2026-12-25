import * as THREE from 'three';
import { Kit, rng, lerp, hash1, clamp } from './util.js';
import { cityMaterial } from './material.js';

function arcShell(k, cx, cy, r, a0, a1, w, seg, z = 0) {
  for (let i = 0; i < seg; i++) {
    const a = lerp(a0, a1, i / seg), b = lerp(a0, a1, (i + 1) / seg);
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    const ro = r + 0.012, z0 = z - w / 2, z1 = z + w / 2;
    k.quad([cx + ca * ro, cy + sa * ro, z0], [cx + cb * ro, cy + sb * ro, z0], [cx + cb * ro, cy + sb * ro, z1], [cx + ca * ro, cy + sa * ro, z1]);
    k.quad([cx + ca * r, cy + sa * r, z0], [cx + cb * r, cy + sb * r, z0], [cx + cb * ro, cy + sb * ro, z0], [cx + ca * ro, cy + sa * ro, z0]);
    k.quad([cx + ca * ro, cy + sa * ro, z1], [cx + cb * ro, cy + sb * ro, z1], [cx + cb * r, cy + sb * r, z1], [cx + ca * r, cy + sa * r, z1]);
  }
}

function wireBasket(k, cx, cy, cz, w = 0.34, d = 0.26, h = 0.22) {
  const x0 = cx - d / 2, x1 = cx + d / 2, z0 = cz - w / 2, z1 = cz + w / 2, y0 = cy, y1 = cy + h;
  const nx = 6, nz = 10;
  for (let i = 0; i <= nx; i++) {
    const x = lerp(x0, x1, i / nx);
    k.tube([[x, y0, z0], [x, y1, z0]], 0.002, 4, { caps: false });
    k.tube([[x, y0, z1], [x, y1, z1]], 0.002, 4, { caps: false });
  }
  for (let i = 0; i <= nz; i++) {
    const z = lerp(z0, z1, i / nz);
    k.tube([[x0, y0, z], [x0, y1, z]], 0.002, 4, { caps: false });
    k.tube([[x1, y0, z], [x1, y1, z]], 0.002, 4, { caps: false });
  }
  for (const y of [y0, y0 + h * 0.5, y1]) {
    k.tube([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], 0.002, 4, { closed: true, caps: false });
  }
  for (let i = 0; i <= nx; i++) {
    const x = lerp(x0, x1, i / nx);
    k.tube([[x, y0, z0], [x, y0, z1]], 0.002, 4, { caps: false });
  }
  for (let i = 0; i <= nz; i++) {
    const z = lerp(z0, z1, i / nz);
    k.tube([[x0, y0, z], [x1, y0, z]], 0.002, 4, { caps: false });
  }
}

export function bicycle(k, { frame = '#5a1f22', basket = true, seed = 1 } = {}) {
  const M = (tint = '#8a8a8a', o = {}) => k.surf('metal', tint, { wet: 0.85, rough: -0.1, ...o });
  const P = (tint = '#101010', o = {}) => k.surf('plain', tint, { wet: 0.5, ...o });
  const wheel = (cx, steer = 0) => {
    k.at(cx, 0.33, 0, steer, () => {
      P('#141414', { wet: 0.7 });
      k.torus(0, 0, 0, 0.33, 0.018, 40, 10);
      M('#9a9a9a');
      k.torus(0, 0, 0, 0.30, 0.006, 40, 8);
      k.push(0, 0, 0, 0, Math.PI / 2, 0, 1);
      M('#777777');
      k.cyl(0, 0, -0.035, 0.02, 0.02, 0.07, 16, { caps: true });
      k.pop();
      M('#c0c0c0');
      for (let i = 0; i < 32; i++) {
        const a = i / 32 * Math.PI * 2;
        k.tube([[0, 0, 0], [Math.cos(a) * 0.30, Math.sin(a) * 0.30, 0]], 0.0012, 5, { caps: false });
      }
    });
  };
  wheel(-0.55, 0);
  M(frame, { wet: 0.8 });
  const bb = [0, 0.30, 0], rear = [-0.55, 0.33, 0], hl = [0.36, 0.72, 0], ht = [0.42, 0.95, 0], sad = [-0.18, 0.82, 0];
  k.tube([bb, hl], 0.018, 8);
  k.tube([bb, sad], 0.018, 8);
  k.tube([bb, rear], 0.012, 6);
  k.tube([sad, rear], 0.012, 6);
  k.tube([hl, ht], 0.02, 8);
  k.at(0.40, 0, 0, 0.14, () => {
    wheel(0.15, 0);
    M('#3a3a3a', { wet: 0.9 });
    arcShell(k, 0.15, 0.33, 0.345, -0.4, Math.PI + 0.4, 0.05, 16, 0);
    M('#555555');
    k.tube([[0.15, 0.33, 0.03], [0.15, 0.62, 0.03]], 0.004, 4, { caps: false });
    k.tube([[0.15, 0.33, -0.03], [0.15, 0.62, -0.03]], 0.004, 4, { caps: false });
    M(frame);
    k.tube([[0, 0.88, 0], [0.15, 0.33, 0]], 0.014, 6);
    k.tube([[0, 0.88, 0.03], [0.15, 0.33, 0.03]], 0.012, 6);
    k.tube([[0, 0.88, -0.03], [0.15, 0.33, -0.03]], 0.012, 6);
    M('#2a2a2a');
    k.tube([[0, 0.95, 0], [0.02, 1.02, 0]], 0.014, 8);
    k.tube([[0.02, 1.02, -0.26], [0.0, 1.02, -0.12], [0.0, 1.02, 0.12], [0.02, 1.02, 0.26]], 0.012, 8);
    P('#1a1a1a');
    k.tube([[0.02, 1.02, -0.26], [0.02, 1.02, -0.20]], 0.016, 8);
    k.tube([[0.02, 1.02, 0.20], [0.02, 1.02, 0.26]], 0.016, 8);
    M('#555555');
    k.box(0.04, 1.00, -0.22, 0.03, 0.02, 0.06);
    k.box(0.04, 1.00, 0.22, 0.03, 0.02, 0.06);
    M('#c8a24a');
    k.sphere(0.0, 1.04, 0.10, 0.02, 10);
    P('#0a0a0a');
    k.tube([[0.02, 1.00, -0.20], [0.10, 0.80, -0.10], [0.15, 0.40, -0.05]], 0.002, 4, { caps: false });
    k.tube([[0.02, 1.00, 0.20], [-0.10, 0.85, 0.10], [-0.40, 0.50, 0.05]], 0.002, 4, { caps: false });
    if (basket) {
      M('#6e6e6e');
      wireBasket(k, 0.30, 0.74, 0, 0.34, 0.26, 0.22);
    }
    M('#333333');
    k.cyl(0.10, 0.62, 0, 0.03, 0.03, 0.06, 10);
    P('#fff2cc', { emit: 3 });
    k.sphere(0.13, 0.62, 0, 0.025, 10);
  });
  M('#1c1c1c');
  k.box(-0.27, 0.30, 0.055, 0.52, 0.13, 0.015, { bevel: 0.01 });
  M('#888888');
  k.torus(0, 0.30, 0.06, 0.09, 0.008, 32, 8);
  k.tube([[0, 0.30, 0.07], [0.12, 0.22, 0.07]], 0.01, 6);
  k.tube([[0, 0.30, -0.07], [-0.12, 0.38, -0.07]], 0.01, 6);
  k.box(0.12, 0.22, 0.10, 0.09, 0.02, 0.06);
  k.box(-0.12, 0.38, -0.10, 0.09, 0.02, 0.06);
  M('#3a3a3a', { wet: 0.9 });
  arcShell(k, -0.55, 0.33, 0.345, -0.4, Math.PI + 0.4, 0.05, 16, 0);
  M('#555555');
  k.tube([[-0.55, 0.33, 0.03], [-0.55, 0.62, 0.03]], 0.004, 4, { caps: false });
  k.tube([[-0.55, 0.33, -0.03], [-0.55, 0.62, -0.03]], 0.004, 4, { caps: false });
  M('#444444');
  k.tube([[-0.72, 0.72, -0.10], [-0.38, 0.72, -0.10], [-0.38, 0.72, 0.10], [-0.72, 0.72, 0.10]], 0.008, 6, { closed: true });
  k.tube([[-0.72, 0.72, 0], [-0.55, 0.33, 0]], 0.006, 5);
  k.tube([[-0.38, 0.72, 0], [-0.30, 0.50, 0]], 0.006, 5);
  P('#2a1a12', { wet: 0.4 });
  k.box(-0.18, 0.84, 0, 0.26, 0.05, 0.14, { bevel: 0.02 });
  M('#888888');
  k.torus(-0.24, 0.80, 0.05, 0.02, 0.004, 12, 6);
  k.torus(-0.24, 0.80, -0.05, 0.02, 0.004, 12, 6);
  M('#333333');
  k.tube([[-0.05, 0.28, 0.06], [-0.10, 0.0, 0.14]], 0.008, 6);
  k.tube([[-0.05, 0.28, -0.06], [-0.10, 0.0, -0.14]], 0.008, 6);
  P('#ff2200', { emit: 2 });
  k.box(-0.74, 0.62, 0, 0.02, 0.06, 0.04);
  M('#666666');
  k.box(-0.62, 0.45, 0.04, 0.06, 0.10, 0.02);
}

export function utilityPole(k, h = 8.5, { transformer = true, seed = 1 } = {}) {
  const r = rng(seed);
  k.surf('concrete', '#8a8a86', { wet: 0.6, rough: 0.1 });
  k.cyl(0, 0, 0, 0.15, 0.12, h, 10, { caps: true });
  k.surf('metal', '#555555', { wet: 0.7 });
  for (let i = 0; i < 5; i++) k.box(0.13, 0.5 + i * 0.6, 0, 0.06, 0.04, 0.04);
  k.surf('plain', '#d8b020', { wet: 0.5 });
  k.cyl(0, 0.15, 0, 0.155, 0.155, 0.3, 10, { caps: false });
  k.surf('plain', '#111111', { wet: 0.5 });
  k.cyl(0, 0.30, 0, 0.155, 0.155, 0.15, 10, { caps: false });
  k.surf('metal', '#4a4a4a', { wet: 0.8 });
  k.box(0, h - 1.0, 0, 1.3, 0.08, 0.08);
  k.box(0, h - 2.0, 0, 1.0, 0.08, 0.08);
  k.surf('plain', '#e8e8e0', { wet: 0.3 });
  for (const x of [-0.55, 0, 0.55]) {
    k.cyl(x, h - 0.92, 0, 0.04, 0.04, 0.12, 8);
    k.sphere(x, h - 0.86, 0, 0.05, 8);
  }
  for (const x of [-0.4, 0.4]) k.cyl(x, h - 1.92, 0, 0.04, 0.04, 0.12, 8);
  if (transformer) {
    k.surf('metal', '#6a6a6a', { wet: 0.7, rough: 0.2 });
    k.cyl(0.28, h - 3.2, 0, 0.22, 0.22, 0.8, 12);
    k.cyl(-0.28, h - 3.6, 0, 0.18, 0.18, 0.6, 12);
    k.surf('plain', '#222222');
    k.cyl(0.28, h - 2.78, 0, 0.23, 0.23, 0.04, 12);
  }
  k.surf('metal', '#3a3a3a', { wet: 0.8 });
  k.box(0.16, h - 4.5, 0, 0.25, 0.35, 0.12);
  k.box(-0.16, h - 5.2, 0, 0.2, 0.25, 0.1);
  k.surf('plain', '#0a0a0a', { wet: 0.6 });
  for (let i = 0; i < 4; i++) k.torus(0.18, h - 4.0 + i * 0.06, 0, 0.12, 0.012, 16, 5);
  k.sign('s_address', 0, 1.6, 0.16, 0.22, 0.32, 0, { emit: 0.2, lit: true });
  const cols = ['#c23a3a', '#3a6ac2', '#d8d8d8', '#3ac26a'];
  for (let i = 0; i < 4; i++) {
    const a = r.range(0, Math.PI * 2), y = r.range(0.8, 3.5);
    k.surf('plain', cols[i % 4], { wet: 0.4 });
    k.quad([Math.cos(a) * 0.15, y, Math.sin(a) * 0.15], [Math.cos(a + 0.3) * 0.15, y, Math.sin(a + 0.3) * 0.15], [Math.cos(a + 0.3) * 0.15, y + 0.12, Math.sin(a + 0.3) * 0.15], [Math.cos(a) * 0.15, y + 0.12, Math.sin(a) * 0.15]);
  }
}

export function cable(k, a, b, sag, r = 0.008, n = 14) {
  k.surf('plain', '#050505', { wet: 0.7 });
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t) - sag * 4 * t * (1 - t), lerp(a[2], b[2], t)]);
  }
  k.tube(pts, r, 6, { caps: false });
}

export function streetLight(ctx, k, h, { style = 'modern', color = '#ffd2a0', power = 9, flick = 0, key = 2 } = {}) {
  if (style === 'modern') {
    k.surf('metal', '#3a3a3a', { wet: 0.8 });
    k.cyl(0, 0, 0, 0.07, 0.05, h, 10);
    k.box(0, 0.05, 0, 0.25, 0.1, 0.25);
    k.tube([[0, h - 0.2, 0], [0, h + 0.05, 0.4], [0, h, 0.8], [0, h - 0.05, 1.1]], 0.04, 8);
    k.surf('plain', color, { emit: 14 });
    k.box(0, h - 0.08, 1.1, 0.18, 0.06, 0.35);
    ctx.rig.add({ pos: k.toWorld(0, h - 0.12, 1.1), color, power, flick, key });
  } else {
    const cy = h + 0.33;
    const y0 = cy - 0.21, y1 = cy + 0.21;
    k.surf('metal', '#1a1a1a', { wet: 0.8 });
    k.cyl(0, 0, 0, 0.06, 0.045, h, 10);
    k.box(0, 0.06, 0, 0.22, 0.12, 0.22);
    k.cyl(0, h, 0, 0.05, 0.09, 0.12, 8);
    const rb = 0.10, rt = 0.14;
    k.surf('plain', '#ffd9a0', { emit: 11, wet: 0.2 });
    for (let i = 0; i < 6; i++) {
      const a0 = i / 6 * Math.PI * 2, a1 = (i + 1) / 6 * Math.PI * 2;
      k.quad([Math.cos(a0) * rb, y0, Math.sin(a0) * rb], [Math.cos(a0) * rt, y1, Math.sin(a0) * rt], [Math.cos(a1) * rt, y1, Math.sin(a1) * rt], [Math.cos(a1) * rb, y0, Math.sin(a1) * rb]);
    }
    k.surf('metal', '#141414', { wet: 0.8 });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      k.tube([[Math.cos(a) * rb, y0, Math.sin(a) * rb], [Math.cos(a) * rt, y1, Math.sin(a) * rt]], 0.008, 5);
    }
    for (const [y, rr] of [[y0, rb], [y1, rt]]) {
      const pts = [];
      for (let i = 0; i <= 6; i++) { const a = i / 6 * Math.PI * 2; pts.push([Math.cos(a) * rr, y, Math.sin(a) * rr]); }
      k.tube(pts, 0.008, 5, { closed: true, caps: false });
    }
    k.cyl(0, y1, 0, rt + 0.02, 0.02, 0.10, 6);
    k.cyl(0, y1 + 0.10, 0, 0.006, 0.006, 0.08, 6);
    k.sphere(0, y1 + 0.16, 0, 0.025, 8);
    ctx.rig.add({ pos: k.toWorld(0, cy, 0), color: '#ffd9a0', power, flick, key });
  }
}

export function willow(k, h, seed, { strands = 150, leafStep = 0.075, crown = 3.4 } = {}) {
  const r = rng(seed);
  const near = strands >= 120;
  const nStrands = strands;
  const seg = near ? 6 : 4;
  const R = crown * 0.5;
  const leanA = r.range(0, Math.PI * 2);
  const lx = Math.cos(leanA), lz = Math.sin(leanA);
  k.surf('wood', '#4a3a28', { wet: 0.6, rough: 0.1 });
  k.cyl(0, 0, 0, 0.17, 0.12, 0.4, 8);
  const trunkTop = [lx * 0.2, h * 0.52, lz * 0.2];
  k.tube([[0, 0.25, 0], [lx * 0.06, h * 0.2, lz * 0.06], [lx * 0.13, h * 0.37, lz * 0.13], trunkTop], 0.1, 7);
  const forkY = h * 0.8;
  const forks = [];
  for (const s of [-1, 1]) {
    const a = leanA + s * 1.9;
    const f = [lx * 0.2 + Math.cos(a) * 0.5, forkY * (s > 0 ? 1 : 0.94), lz * 0.2 + Math.sin(a) * 0.5];
    k.tube([trunkTop, [(trunkTop[0] + f[0]) * 0.5, (trunkTop[1] + f[1]) * 0.5 + 0.12, (trunkTop[2] + f[2]) * 0.5], f], 0.065, 6);
    forks.push(f);
  }
  const limbs = [];
  for (let fi = 0; fi < forks.length; fi++) {
    const f = forks[fi];
    for (let i = 0; i < 4; i++) {
      const a = leanA + fi * 1.9 + (i - 1.5) * 0.85 + r.range(-0.2, 0.2);
      const dx = Math.cos(a), dz = Math.sin(a);
      const reach = R * r.range(0.7, 1.05);
      const pts = [];
      for (let j = 0; j <= 4; j++) {
        const t = j / 4;
        pts.push([f[0] + dx * reach * t, f[1] + Math.sin(t * Math.PI * 0.55) * 0.7 - t * t * 0.28, f[2] + dz * reach * t]);
      }
      k.tube(pts, 0.026, 5);
      limbs.push(pts);
    }
  }
  const onPoly = (pts, t) => {
    const f = clamp(t, 0, 1) * (pts.length - 1);
    const j = Math.min(pts.length - 2, Math.floor(f));
    const u = f - j;
    return [lerp(pts[j][0], pts[j + 1][0], u), lerp(pts[j][1], pts[j + 1][1], u), lerp(pts[j][2], pts[j + 1][2], u)];
  };
  const cA = new THREE.Color('#6b8a48'), cB = new THREE.Color('#3c5a2c');
  const perLimb = nStrands / limbs.length;
  for (let i = 0; i < nStrands; i++) {
    const limb = limbs[i % limbs.length];
    const j = Math.floor(i / limbs.length);
    const t = 0.25 + 0.75 * clamp((j + r.range(0.15, 0.85)) / perLimb, 0, 1);
    const p0 = onPoly(limb, t);
    p0[0] += r.range(-0.03, 0.03); p0[2] += r.range(-0.03, 0.03);
    let L = r.range(1.2, 3.2);
    if (p0[1] - L < 0.7) L = Math.max(0.8, p0[1] - 0.7);
    let rx = p0[0] - trunkTop[0], rz = p0[2] - trunkTop[2];
    const rl = Math.hypot(rx, rz);
    if (rl < 0.05) { rx = Math.cos(leanA + i * 1.7); rz = Math.sin(leanA + i * 1.7); } else { rx /= rl; rz /= rl; }
    const tx = -rz, tz = rx;
    const bow = r.range(0.08, 0.3), amp = r.range(0.02, 0.08), phase = r.range(0, Math.PI * 2);
    const col = cA.clone().lerp(cB, r());
    const pts = [];
    for (let s = 0; s <= seg; s++) {
      const tt = s / seg;
      const sway = Math.sin(tt * Math.PI * 1.2 + phase) * amp * tt;
      pts.push([p0[0] + rx * bow * tt + tx * sway, p0[1] - L * tt, p0[2] + rz * bow * tt + tz * sway]);
    }
    k.surf('plain', [col.r * 0.45, col.g * 0.45, col.b * 0.45], { wet: 0.8, rough: 0.1 });
    const hw = 0.008;
    for (let s = 0; s < seg; s++) {
      const a = pts[s], b = pts[s + 1];
      k.quad([a[0] - tx * hw, a[1], a[2] - tz * hw], [a[0] + tx * hw, a[1], a[2] + tz * hw],
             [b[0] + tx * hw, b[1], b[2] + tz * hw], [b[0] - tx * hw, b[1], b[2] - tz * hw]);
    }
    k.surf('plain', [col.r, col.g, col.b], { wet: 0.8, rough: 0.1 });
    const nRows = Math.max(4, Math.floor(L / leafStep));
    const bw = near ? r.range(0.026, 0.036) : 0.05;
    const blen = near ? r.range(0.11, 0.17) : 0.2;
    for (let q = 0; q < nRows; q++) {
      if (r() < 0.1) continue;
      const tt = (q + r.range(0.15, 0.85)) / nRows;
      const p = onPoly(pts, tt);
      const a = r.range(0, Math.PI * 2);
      const droop = r.range(60, 85) * Math.PI / 180;
      const ca = Math.cos(a), sa = Math.sin(a), cd = Math.cos(droop), sd = Math.sin(droop);
      const dx = ca * cd, dy = -sd, dz = sa * cd;
      let sx = -dz, sz = dx;
      const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
      const bx = p[0], by = p[1], bz = p[2];
      const mx = bx + dx * blen * 0.4, my = by + dy * blen * 0.4, mz = bz + dz * blen * 0.4;
      const ex = bx + dx * blen, ey = by + dy * blen, ez = bz + dz * blen;
      const hw2 = bw * 0.5;
      k.quad([bx, by, bz],
             [mx + sx * hw2, my, mz + sz * hw2],
             [ex, ey, ez],
             [mx - sx * hw2, my, mz - sz * hw2]);
    }
  }
}

export function planter(k, { w = 0.9, h = 0.55, d = 0.5, seed = 1 } = {}) {
  const r = rng(seed);
  k.surf('concrete', '#6a6a66', { wet: 0.7 });
  k.box(0, h / 2, 0, w, h, d);
  k.surf('plain', '#1a1410', { wet: 0.9 });
  k.box(0, h - 0.04, 0, w - 0.08, 0.06, d - 0.08);
  k.surf('plain', '#26351c', { wet: 0.4 });
  for (let i = 0; i < 7; i++) k.sphere(r.range(-w * 0.3, w * 0.3), h + r.range(0.1, 0.3), r.range(-d * 0.3, d * 0.3), r.range(0.12, 0.22), 8);
  const cols = ['#c24a8a', '#6a8ac2', '#d8d8e8'];
  for (let i = 0; i < 10; i++) {
    k.surf('plain', cols[i % 3], { emit: 0.2 });
    k.sphere(r.range(-w * 0.35, w * 0.35), h + r.range(0.15, 0.4), r.range(-d * 0.35, d * 0.35), 0.03, 6);
  }
}

export function cone(k) {
  k.surf('plain', '#d85a1a', { wet: 0.6 });
  k.box(0, 0.02, 0, 0.36, 0.04, 0.36);
  k.cyl(0, 0.04, 0, 0.16, 0.02, 0.5, 10);
  k.surf('plain', '#e8e8e8', { wet: 0.5 });
  k.cyl(0, 0.24, 0, 0.10, 0.08, 0.08, 10, { caps: false });
}

export function bench(k) {
  k.surf('woodfine', '#5a4028', { wet: 0.7 });
  for (let i = 0; i < 4; i++) k.box(0, 0.45, -0.15 + i * 0.1, 1.6, 0.04, 0.08);
  for (let i = 0; i < 3; i++) k.box(0, 0.65 + i * 0.12, 0.22, 1.6, 0.08, 0.03);
  k.surf('metal', '#2a2a2a', { wet: 0.8 });
  for (const x of [-0.7, 0.7]) {
    k.tube([[x, 0, -0.15], [x, 0.45, -0.15]], 0.02, 6);
    k.tube([[x, 0, 0.15], [x, 0.45, 0.15]], 0.02, 6);
    k.tube([[x, 0.45, 0.15], [x, 0.9, 0.22]], 0.02, 6);
    k.tube([[x, 0.45, -0.15], [x, 0.45, 0.15]], 0.02, 6);
  }
}

export function drain(k) {
  k.surf('metal', '#1a1a1a', { wet: 0.9 });
  k.box(0, 0.01, 0, 0.6, 0.02, 0.4);
  k.surf('plain', '#050505');
  for (let i = 0; i < 6; i++) k.box(-0.25 + i * 0.1, 0.02, 0, 0.04, 0.01, 0.36);
}

export function bollard(k) {
  k.surf('metal', '#2a2a2a', { wet: 0.8 });
  k.cyl(0, 0, 0, 0.07, 0.06, 0.7, 10);
  k.sphere(0, 0.72, 0, 0.07, 10);
  k.push(0, 0.5, 0, 0, Math.PI / 2, 0, 1);
  k.torus(0, 0, 0, 0.08, 0.01, 12, 5);
  k.pop();
  k.push(0, 0.35, 0, 0, Math.PI / 2, 0, 1);
  k.torus(0, 0, 0, 0.08, 0.01, 12, 5);
  k.pop();
}

export function railing(k, x0, x1, z, lod = false) {
  const a = Math.min(x0, x1), b = Math.max(x0, x1);
  const n = Math.max(1, Math.round((b - a) / 1.6));
  for (let i = 0; i <= n; i++) {
    const x = lerp(a, b, i / n);
    const rust = hash1(x * 13.7) > 0.7;
    k.surf('metal', rust ? '#5a3a22' : '#2a2a2a', { wet: 0.8, rough: 0.2 });
    k.cyl(x, 0, z, 0.025, 0.022, 0.95, 8);
    k.surf('stone', '#6a6a66', { wet: 0.7 });
    k.box(x, 0.06, z, 0.18, 0.12, 0.18);
  }
  k.surf('metal', '#2a2a2a', { wet: 0.8 });
  k.tube([[a, 0.95, z], [b, 0.95, z]], 0.02, 6, { caps: false });
  if (!lod) k.tube([[a, 0.55, z], [b, 0.55, z]], 0.02, 6, { caps: false });
}

function flowerHead(k, cx, cy, cz, r, col, seed) {
  const rr = rng(seed);
  k.surf('plain', col, { emit: 0.12, wet: 0.5 });
  const n = 24;
  for (let i = 0; i < n; i++) {
    const u = rr.range(-1, 1), a = rr.range(0, Math.PI * 2);
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const nx = s * Math.cos(a), ny = u, nz = s * Math.sin(a);
    const px = cx + nx * r, py = cy + ny * r, pz = cz + nz * r;
    const upx = Math.abs(ny) > 0.9 ? 1 : 0, upy = Math.abs(ny) > 0.9 ? 0 : 1, upz = 0;
    let t1x = upy * nz - upz * ny, t1y = upz * nx - upx * nz, t1z = upx * ny - upy * nx;
    const t1l = Math.hypot(t1x, t1y, t1z) || 1;
    t1x /= t1l; t1y /= t1l; t1z /= t1l;
    const t2x = ny * t1z - nz * t1y, t2y = nz * t1x - nx * t1z, t2z = nx * t1y - ny * t1x;
    const hs = r * 0.30;
    k.quad([px - t1x * hs - t2x * hs, py - t1y * hs - t2y * hs, pz - t1z * hs - t2z * hs],
           [px + t1x * hs - t2x * hs, py + t1y * hs - t2y * hs, pz + t1z * hs - t2z * hs],
           [px + t1x * hs + t2x * hs, py + t1y * hs + t2y * hs, pz + t1z * hs + t2z * hs],
           [px - t1x * hs + t2x * hs, py - t1y * hs + t2y * hs, pz - t1z * hs + t2z * hs]);
  }
}

export function hydrangea(k, { seed = 1, s = 1 } = {}) {
  const r = rng(seed);
  k.surf('plain', '#1e2a16', { wet: 0.6 });
  for (let i = 0; i < 7; i++) {
    const a = r.range(0, Math.PI * 2), rad = r.range(0.05, 0.22) * s;
    k.sphere(Math.cos(a) * rad, r.range(0.15, 0.35) * s, Math.sin(a) * rad, r.range(0.10, 0.18) * s, 6, 0.6);
  }
  k.surf('plain', '#2a3a1e', { wet: 0.6 });
  const heads = [];
  const nh = r.int(9, 14);
  for (let i = 0; i < nh; i++) {
    const a = r.range(0, Math.PI * 2), rad = r.range(0.02, 0.20) * s;
    const hx = Math.cos(a) * rad, hz = Math.sin(a) * rad, hy = r.range(0.35, 0.62) * s;
    k.tube([[hx * 0.3, 0.1 * s, hz * 0.3], [hx, hy, hz]], 0.006 * s, 4);
    heads.push([hx, hy, hz]);
  }
  const cols = ['#5a7ac2', '#7a5ac2', '#d8c8e8', '#c2a8d8', '#e8d8f0'];
  for (let i = 0; i < heads.length; i++) {
    flowerHead(k, heads[i][0], heads[i][1], heads[i][2], r.range(0.05, 0.085) * s, cols[r.int(0, cols.length - 1)], seed * 100 + i);
  }
}

export function build(ctx) {
  const kNear = new Kit();
  const kNF = new Kit();
  const kFar = new Kit();
  const mat = cityMaterial();

  railing(kNear, 2.4, 20, -3.78);
  railing(kNF, 20, 45, -3.78);
  railing(kNF, 45, 100, -3.78, true);
  railing(kNear, -30, -2.4, -3.78);
  railing(kFar, -40, -2.3, -16.22);
  railing(kFar, 2.3, 100, -16.22);

  const nearLights = [[5.2, 0, 14], [12.6, 3, 14], [21, 0, 14], [29, 0, 14], [38, 0, 9], [48, 0, 9], [60, 0, 9], [74, 0, 9]];
  for (const [x, flick, power] of nearLights) {
    const k = x < 20 ? kNear : kNF;
    k.at(x, 0, -3.72, 0, () => streetLight(ctx, k, 2.97, { style: 'retro', color: '#ffb066', power, flick, key: 2 }));
  }
  for (let x = -36; x <= 96; x += 8) {
    const power = x >= -4 && x <= 20 ? 14 : 9;
    const flick = x === 12 ? 3 : 0;
    kFar.at(x, 0, -16.6, 0, () => streetLight(ctx, kFar, 2.97, { style: 'retro', color: '#ffb066', power, flick, key: 1 }));
  }

  const rowX = [6.4, 8.2, 10.0, 11.8];
  const frameCols = ['#5a1f22', '#1a3a5a', '#2a2a2a', '#6a6a2a'];
  const rowRy = [0.07, -0.05, 0.04, -0.06];
  const rowLean = [-0.07, -0.10, -0.06, -0.09];
  for (let i = 0; i < rowX.length; i++) {
    kNear.push(rowX[i], 0.02, -3.62, rowRy[i], rowLean[i], 0, 1);
    bicycle(kNear, { frame: frameCols[i], basket: i % 2 === 0, seed: 10 + i });
    kNear.pop();
  }
  kNear.push(17.6, 0.02, -0.7, 0.05, 0.12, 0, 1);
  bicycle(kNear, { frame: '#4a1a4a', basket: true, seed: 14 });
  kNear.pop();
  for (const [i, x] of [14.6, 15.5].entries()) {
    kNear.push(x, 0, -0.75, 0, 0.12, 0, 1);
    bicycle(kNear, { frame: i ? '#2a4a2a' : '#3a3a3a', basket: true, seed: 20 + i });
    kNear.pop();
  }
  for (const [i, x] of [-8, 6, 28].entries()) {
    kFar.push(x, 0, -19.2, i * 0.4, 0.08, 0, 1);
    bicycle(kFar, { frame: '#3a3a3a', basket: i === 1, seed: 30 + i });
    kFar.pop();
  }

  const poleX = [7.4, 16.8, 27, 38, 50, 64, 80];
  for (let i = 0; i < poleX.length; i++) {
    const x = poleX[i], k = x < 20 ? kNear : kNF;
    k.at(x, 0, -0.45, 0, () => utilityPole(k, 8.5, { seed: 40 + i }));
  }
  for (let i = 0; i < poleX.length - 1; i++) {
    const x0 = poleX[i], x1 = poleX[i + 1];
    const k = (x0 + x1) / 2 < 20 ? kNear : kNF;
    const cr = (x0 + x1) / 2 < 45 ? 0.012 : 0.02;
    for (let c = 0; c < 7; c++) {
      const y = 6.0 + c * 0.26, z = -0.45 + (c - 3) * 0.18;
      cable(k, [x0, y, z], [x1, y, z], 0.35, cr, 14);
    }
    cable(k, [x0, 6.2, -0.45], [x0 + 1.5, 4.0, 0], 0.3, x0 < 45 ? 0.012 : 0.02, 10);
  }
  for (const x of [27, 38, 50]) cable(kNF, [x, 7.5, -0.45], [x, 8.5, -16.9], 0.8, x < 45 ? 0.012 : 0.02, 18);
  for (let i = 0; i < 5; i++) {
    const t = 0.15 + i * 0.17;
    const y = lerp(7.5, 8.5, t) - 0.8 * 4 * t * (1 - t);
    const z = lerp(-0.45, -16.9, t);
    kNF.surf('plain', i % 2 ? '#ff3a3a' : '#ffe8d0', { emit: 8 });
    kNF.sphere(27, y, z, 0.07, 8);
  }

  for (const x of [4, 10, 16, 22, 28, 34, 40]) {
    const k = x < 20 ? kNear : kNF;
    k.at(x, 0, -0.5, 0, () => bollard(k));
  }
  for (const [i, x] of [5.5, 13, 19, 25, 31].entries()) {
    const k = x < 20 ? kNear : kNF;
    k.at(x, 0, -0.35, 0, () => planter(k, { seed: 50 + i }));
  }
  kNear.at(18.6, 0, -0.6, 0, () => bench(kNear));
  kNear.at(12.5, 0, -0.6, 0, () => cone(kNear));
  kNear.at(13.0, 0, -0.5, 0.3, () => cone(kNear));
  kNear.at(13.5, 0, -0.4, 0.2, () => {
    kNear.surf('woodfine', '#3a2a1a', { wet: 0.6 });
    kNear.push(0, 0.4, 0, 0, 0, 0.2, 1); kNear.box(0, 0, 0, 0.5, 0.8, 0.03); kNear.pop();
    kNear.push(0, 0.4, 0.12, 0, 0, -0.2, 1); kNear.box(0, 0, 0, 0.5, 0.8, 0.03); kNear.pop();
  });

  for (const [i, x] of [18, 26, 34].entries()) {
    const k = x < 20 ? kNear : kNF;
    k.at(x, 0, -3.4, 0, () => willow(k, 5.5 + i * 0.4, 60 + i));
  }
  const farWillowX = [-6, 5.5, 13.5, 24, 35, 46, 57, 68, 79, 90];
  for (let i = 0; i < farWillowX.length; i++) {
    kFar.at(farWillowX[i], 0, -16.9, 0, () => willow(kFar, 5.0 + hash1(i) * 2, 70 + i, { strands: 80, leafStep: 0.16 }));
  }
  kFar.at(-12, 0, -19.5, 0, () => bench(kFar));
  kFar.at(18, 0, -19.5, 0, () => bench(kFar));

  for (let i = 0; i < 5; i++) {
    const x = 11.5 + i * 2.0;
    kNear.at(x, 0, -0.35, 0, () => hydrangea(kNear, { seed: 80 + i, s: 0.9 + hash1(i) * 0.3 }));
  }
  for (let i = 0; i < 3; i++) {
    const x = [22.5, 28.5, 34][i];
    kNF.at(x, 0, -3.3, 0, () => hydrangea(kNF, { seed: 90 + i, s: 1.0 + hash1(i + 5) * 0.3 }));
  }

  kNear.at(9, 0.01, -2.0, 0, () => drain(kNear));
  kNF.at(25, 0.01, -2.0, 0, () => drain(kNF));

  const meshes = [];
  for (const [name, k] of [['near', kNear], ['nearFar', kNF], ['far', kFar]]) {
    const m = new THREE.Mesh(k.geometry(), mat);
    m.name = 'props-' + name;
    meshes.push(m);
  }
  return { meshes };
}
