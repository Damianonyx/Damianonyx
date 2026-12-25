import * as THREE from 'three';
import { Kit, rng } from './util.js';
import { cityMaterial } from './material.js';

// Parabolic arch, clamped flat where it meets the quays.
export function deckY(z) {
  const u = (z + 10) / 6.4;
  const v = 1 - u * u;
  return v > 0 ? 0.95 * v : 0;
}

const BZ0 = -3.6, BZ1 = -16.4;      // bridge ends (deck y = 0 here)
const BLEN = BZ0 - BZ1;             // 12.8
const BRX = 1.62;                   // railing x
const WX0 = -60, WX1 = 130;         // canal extent along X
const WZN = -4, WZF = -16;          // wall faces at quay level
const WBAT = 0.12;                  // batter: base pushed 12 cm into the canal
const WY1 = -3.2;                   // bed
const WATER = -1.7;

// Bronze giboshi (onion finial), bottom to top.
const GIB = [
  [0.0, 0.0], [0.045, 0.005], [0.07, 0.03], [0.082, 0.075],
  [0.075, 0.12], [0.05, 0.165], [0.028, 0.19], [0.032, 0.215],
  [0.02, 0.235], [0.0, 0.245],
];

function slopeAt(z) {
  return (deckY(z + 0.02) - deckY(z - 0.02)) / 0.04;
}

// Battered wall face z at height y (near wall faces -Z, far wall +Z).
function wallZ(y, near) {
  const t = -y / 3.2;
  return near ? WZN - WBAT * t : WZF + WBAT * t;
}

// ------------------------------------------------------------------ walls
function buildWalls(ctx) {
  const k = new Kit();
  const r = rng(90210);
  const rig = ctx.rig;

  // Battered stone faces in 2 m strips so the metre UVs stay continuous.
  k.surf('stone', '#ffffff', { wet: 0.9, scale: 1 });
  for (let x = WX0; x < WX1; x += 2) {
    const x1 = Math.min(x + 2, WX1);
    k.quad([x, 0, WZN], [x1, 0, WZN], [x1, WY1, WZN - WBAT], [x, WY1, WZN - WBAT]);
    k.quad([x1, 0, WZF], [x, 0, WZF], [x, WY1, WZF + WBAT], [x1, WY1, WZF + WBAT]);
  }

  // Coping: 1.2 m granite blocks, 5 cm overhang, rounded edges, slight jitter.
  for (const near of [true, false]) {
    const cz = near ? WZN - 0.05 + 0.225 : WZF + 0.05 - 0.225;
    for (let x = WX0; x < WX1; x += 1.22) {
      const len = Math.min(1.2, WX1 - x);
      k.surf('stone', '#b0b4ac', { wet: 0.85, rough: 0.05 });
      k.push(x + len / 2 + r.range(-0.008, 0.008),
        0.05 + r.range(-0.004, 0.004),
        cz + r.range(-0.006, 0.006),
        r.range(-0.012, 0.012), 0, 0, 1);
      k.box(0, 0, 0, len, 0.22, 0.45, { bevel: 0.018 });
      k.pop();
    }
  }

  // Iron mooring rings.
  const ringX = [-20, -8, 6, 14, 30, 48, 70, 95, 115];
  for (const near of [true, false]) {
    const s = near ? -1 : 1;
    for (const x of ringX) {
      const y = -0.55;
      const zf = wallZ(y, near);
      k.surf('metal', '#2a2c30', { wet: 0.7 });
      k.box(x, y + 0.06, zf + s * 0.015, 0.16, 0.22, 0.03);
      k.surf('metal', '#3a3c40', { wet: 0.6, rough: 0.1 });
      k.torus(x, y - 0.02, zf + s * 0.05, 0.09, 0.016, 16, 6);
      k.box(x, y + 0.14, zf + s * 0.03, 0.05, 0.05, 0.06);
    }
  }

  // Drain outlets: pipe, dark mouth, drip stain down the batter.
  const drainX = [-14, 10, 36, 64, 100];
  for (const near of [true, false]) {
    const s = near ? -1 : 1;
    for (const x of drainX) {
      const y = -0.95;
      const zf = wallZ(y, near);
      k.surf('metal', '#4a4c48', { wet: 0.8, rough: 0.1 });
      k.push(x, y, zf - s * 0.05, 0, s > 0 ? Math.PI / 2 : -Math.PI / 2, 0, 1);
      k.cyl(0, 0, 0, 0.09, 0.09, 0.35, 10);
      k.pop();
      k.surf('plain', '#05070a', { wet: 1 });
      k.push(x, y, zf + s * 0.30, 0, s > 0 ? Math.PI / 2 : -Math.PI / 2, 0, 1);
      k.cyl(0, 0, 0, 0.075, 0.075, 0.012, 10);
      k.pop();
      // stain
      const y0 = y - 0.05, y1 = y - 1.6;
      const z0 = wallZ(y0, near) + s * 0.006;
      const z1 = wallZ(y1, near) + s * 0.006;
      k.surf('stone', '#1c2022', { wet: 1, rough: 0.1, scale: 0.5 });
      if (near) {
        k.quad([x - 0.16, y0, z0], [x + 0.16, y0, z0], [x + 0.07, y1, z1], [x - 0.07, y1, z1]);
      } else {
        k.quad([x + 0.16, y0, z0], [x - 0.16, y0, z0], [x - 0.07, y1, z1], [x + 0.07, y1, z1]);
      }
    }
  }

  // Two flights of stone steps down to the water.
  function steps(x0, x1, near) {
    const cx = (x0 + x1) / 2, w = x1 - x0;
    const n = 8, rise = 0.21, tread = 0.30;
    const s = near ? -1 : 1;
    const front0 = near ? WZN - 0.15 : WZF + 0.15;
    const back = near ? WZN + 0.4 : WZF - 0.4;
    for (let i = 0; i < n; i++) {
      const top = -rise * (i + 1);
      const front = front0 + s * tread * i;
      k.surf('stone', '#9a9e96', { wet: 0.9, rough: 0.05 });
      k.box(cx, (top + WY1) / 2, (front + back) / 2, w, top - WY1, Math.abs(back - front));
      for (const sx of [x0 - 0.13, x1 + 0.13]) {
        k.surf('stone', '#8e928a', { wet: 0.9 });
        k.box(sx, (WY1 + top + 0.5) / 2, front + s * 0.15, 0.26, top + 0.5 - WY1, 0.32);
      }
    }
  }
  steps(20, 23, true);
  steps(-9, -6, false);

  // Wooden landing stage on the near bank, piles into the bed.
  {
    const x0 = 14.2, x1 = 19.8, z0 = -4.15, z1 = -4.85, dy = -0.32;
    k.surf('wood', '#6a5a48', { wet: 0.9 });
    const n = 6;
    for (let i = 0; i < n; i++) {
      const z = z0 - (i + 0.5) * (z0 - z1) / n;
      k.box((x0 + x1) / 2, dy, z, x1 - x0, 0.06, (z0 - z1) / n - 0.01);
    }
    k.surf('wood', '#5a4a3a', { wet: 0.95 });
    for (const px of [14.5, 17.0, 19.5]) {
      for (const pz of [-4.3, -4.7]) {
        k.cyl(px, WY1, pz, 0.10, 0.09, dy - WY1, 8);
      }
    }
    k.tube([[14.5, WY1 + 0.3, -4.3], [17.0, dy - 0.1, -4.7]], 0.05, 5);
    k.tube([[19.5, WY1 + 0.3, -4.3], [17.0, dy - 0.1, -4.7]], 0.05, 5);
    k.surf('wood', '#4a3a2a', { wet: 0.9 });
    k.cyl(14.5, dy, -4.5, 0.07, 0.06, 0.35, 8);
    k.cyl(19.5, dy, -4.5, 0.07, 0.06, 0.35, 8);
    k.surf('plain', '#8a7a5a', { wet: 0.8 });
    k.tube([[19.5, dy + 0.3, -4.5], [19.3, -0.9, -5.0], [19.0, -1.35, -5.55]], 0.015, 5);
  }

  // Tenma-bune: flat-bottomed cargo boat, lofted from cross sections.
  {
    const cx = 16.8, cz = -5.6, wl = WATER;
    const secs = [
      [-2.5, 0.04, -0.02, 0.46], [-2.1, 0.34, -0.16, 0.40],
      [-1.5, 0.55, -0.28, 0.34], [-0.7, 0.66, -0.34, 0.30],
      [0.0, 0.70, -0.36, 0.29], [0.7, 0.66, -0.34, 0.30],
      [1.5, 0.55, -0.28, 0.34], [2.1, 0.34, -0.16, 0.40],
      [2.5, 0.04, -0.02, 0.46],
    ];
    const pts = secs.map(([x, w, b, t]) => [
      [x, t, -w], [x, b + 0.10, -w * 0.92], [x, b, -w * 0.55],
      [x, b, w * 0.55], [x, b + 0.10, w * 0.92], [x, t, w],
    ]);
    k.surf('woodfine', '#5a4a3a', { wet: 0.9 });
    for (let i = 0; i < pts.length - 1; i++) {
      const A = pts[i], B = pts[i + 1];
      for (let j = 0; j < 5; j++) {
        const a = A[j + 1], b = A[j], c = B[j], d = B[j + 1];
        k.quad(
          [cx + a[0], wl + a[1], cz + a[2]], [cx + b[0], wl + b[1], cz + b[2]],
          [cx + c[0], wl + c[1], cz + c[2]], [cx + d[0], wl + d[1], cz + d[2]]);
      }
    }
    // stem / stern posts and gunwales
    k.surf('woodfine', '#4a3a2a', { wet: 0.9 });
    k.box(cx - 2.5, wl + 0.22, cz, 0.07, 0.5, 0.09);
    k.box(cx + 2.5, wl + 0.22, cz, 0.07, 0.5, 0.09);
    k.tube(pts.map(p => [cx + p[0][0], wl + p[0][1], cz + p[0][2]]), 0.035, 5);
    k.tube(pts.map(p => [cx + p[5][0], wl + p[5][1], cz + p[5][2]]), 0.035, 5);
    // decks fore and aft, dark hold amidships
    k.surf('woodfine', '#6a5a48', { wet: 0.9 });
    k.box(cx + 1.75, wl + 0.24, cz, 1.1, 0.04, 0.8);
    k.box(cx - 1.75, wl + 0.24, cz, 1.1, 0.04, 0.8);
    k.surf('plain', '#0a0c10', { wet: 1 });
    k.box(cx, wl + 0.1, cz, 2.6, 0.3, 1.1);
    // tarp over the hold
    const tarp = [-1.3, -0.7, 0, 0.7, 1.3].map(x => {
      const row = [];
      for (let j = 0; j <= 4; j++) {
        const u = j / 4;
        row.push([x, 0.22 + 0.33 * Math.sin(Math.PI * u), -0.6 + 1.2 * u]);
      }
      return row;
    });
    k.surf('cloth', '#2a3038', { wet: 0.8 });
    for (let i = 0; i < tarp.length - 1; i++) {
      const A = tarp[i], B = tarp[i + 1];
      for (let j = 0; j < 4; j++) {
        const a = A[j], b = A[j + 1], c = B[j + 1], d = B[j];
        k.quad(
          [cx + a[0], wl + a[1], cz + a[2]], [cx + b[0], wl + b[1], cz + b[2]],
          [cx + c[0], wl + c[1], cz + c[2]], [cx + d[0], wl + d[1], cz + d[2]]);
      }
    }
    // rope net over the tarp
    k.surf('plain', '#6a5a40', { wet: 0.8 });
    for (const nx of [-1.0, -0.4, 0.4, 1.0]) {
      k.tube([[cx + nx, wl + 0.24, cz - 0.6], [cx + nx, wl + 0.56, cz], [cx + nx, wl + 0.24, cz + 0.6]], 0.012, 4);
    }
    // bow lantern (chochin) at x ~ 19
    chochin(k, rig, cx + 2.2, wl + 0.55, cz);
  }

  return k;
}

// Paper chochin: octagonal l_plain skin, ribs, caps, hook, light.
function chochin(k, rig, x, y, z) {
  const n = 8, R = 0.10, h = 0.22;
  const ap = R * Math.cos(Math.PI / n), side = 2 * R * Math.sin(Math.PI / n);
  for (let i = 0; i < n; i++) {
    const a = (i + 0.5) / n * Math.PI * 2;
    k.sign('l_plain', x + Math.sin(a) * ap, y, z + Math.cos(a) * ap, side, h, a,
      { emit: 3, lit: true, two: true });
  }
  k.surf('woodfine', '#2a2018', { wet: 0.7 });
  for (const ry of [-h / 2 + 0.02, 0, h / 2 - 0.02]) {
    k.push(x, y + ry, z, 0, Math.PI / 2, 0, 1);
    k.torus(0, 0, 0, R, 0.006, 12, 4);
    k.pop();
  }
  k.cyl(x, y + h / 2, z, 0.05, 0.05, 0.02, 8);
  k.cyl(x, y - h / 2 - 0.02, z, 0.05, 0.05, 0.02, 8);
  k.tube([[x, y + h / 2 + 0.02, z], [x, y + h / 2 + 0.10, z], [x + 0.03, y + h / 2 + 0.13, z]], 0.008, 4);
  rig.add({ pos: [x, y, z], color: '#ffb066', power: 1.2, size: 0.2, key: 1.0 });
}

// ------------------------------------------------------------------ bridge
function buildBridge(ctx) {
  const k = new Kit();
  const r = rng(1357);
  const rig = ctx.rig;
  const sideTints = ['#c9a27c', '#bd9670', '#b08a66', '#c49a74'];
  const midTints = ['#d8b896', '#d2b08c', '#dcbe9e', '#cfa884'];
  const railTints = ['#c8402a', '#c8402a', '#c8402a', '#a83824'];

  // Deck: transverse planks, tilted to the arch, worn strip down the middle.
  const nP = 64, pitch = BLEN / nP;
  for (let i = 0; i < nP; i++) {
    const z = BZ0 - (i + 0.5) * pitch;
    const y = deckY(z);
    const rx = -Math.atan(slopeAt(z));
    const t = r.pick(sideTints), tm = r.pick(midTints);
    k.push(0, y - 0.025, z, 0, rx, 0, 1);
    k.surf('woodfine', t, { wet: 0.95, rough: -0.3 });
    k.box(-1.125, 0, 0, 1.15, 0.05, pitch - 0.008);
    k.surf('woodfine', tm, { wet: 0.95, rough: -0.3 });
    k.box(0, 0, 0, 1.1, 0.05, pitch - 0.008);
    k.surf('woodfine', t, { wet: 0.95, rough: -0.3 });
    k.box(1.125, 0, 0, 1.15, 0.05, pitch - 0.008);
    k.pop();
  }

  // Three curved main beams, 14 bent segments each.
  const nSeg = 14;
  for (const bx of [-1.35, 0, 1.35]) {
    for (let j = 0; j < nSeg; j++) {
      const z0 = BZ0 - j * BLEN / nSeg, z1 = BZ0 - (j + 1) * BLEN / nSeg;
      const zm = (z0 + z1) / 2;
      const dy = deckY(z1) - deckY(z0), dz = z1 - z0;
      k.surf('wood', '#6a4a38', { wet: 0.9 });
      k.push(bx, deckY(zm) - 0.15, zm, 0, Math.atan2(dy, -dz), 0, 1);
      k.box(0, 0, 0, 0.28, 0.2, Math.hypot(dy, dz) + 0.02);
      k.pop();
    }
  }

  // Cross beams.
  for (let i = 0; i <= 12; i++) {
    const z = BZ0 - i * BLEN / 12;
    k.surf('wood', '#5e4030', { wet: 0.9 });
    k.push(0, deckY(z) - 0.32, z, 0, -Math.atan(slopeAt(z)), 0, 1);
    k.box(0, 0, 0, 3.2, 0.16, 0.14);
    k.pop();
  }

  // Two bents standing in the water: footings, posts, cap, tie, X braces.
  for (const bz of [-7.6, -12.4]) {
    const dy = deckY(bz);
    k.surf('stone', '#8a8e86', { wet: 0.9 });
    for (const px of [-1.35, 1.35]) k.box(px, -2.8, bz, 0.6, 0.8, 0.6);
    k.surf('wood', '#5a3e2e', { wet: 0.95 });
    for (const px of [-1.35, 1.35]) {
      k.box(px, (-2.4 + dy - 0.42) / 2, bz, 0.22, dy - 0.42 + 2.4, 0.22);
    }
    k.box(0, dy - 0.42, bz, 3.0, 0.2, 0.24);
    k.box(0, -1.0, bz, 2.7, 0.14, 0.14);
    k.tube([[-1.35, -1.6, bz], [1.35, dy - 0.5, bz]], 0.07, 6);
    k.tube([[1.35, -1.6, bz], [-1.35, dy - 0.5, bz]], 0.07, 6);
  }

  // Railing posts every ~1.35 m, giboshi on ends and every third.
  const postZ = [];
  for (let z = BZ0; z > BZ1 + 0.01; z -= 1.35) postZ.push(z);
  postZ.push(BZ1);
  for (let i = 0; i < postZ.length; i++) {
    const z = postZ[i];
    const y = deckY(z);
    for (const sx of [-BRX, BRX]) {
      k.surf('woodfine', r.chance(0.25) ? '#a83824' : '#c8402a', { wet: 0.85, rough: -0.05 });
      k.box(sx, y + 0.48, z, 0.13, 1.08, 0.13);
      if (i % 3 === 0 || i === postZ.length - 1) {
        k.surf('metal', '#6f7a5a', { wet: 0.6, rough: 0.1 });
        k.cyl(sx, y + 1.02, z, 0.05, 0.05, 0.02, 10);
        k.lathe(GIB, sx, y + 1.04, z, 16);
      }
      if (i % 2 === 0) {
        k.surf('metal', '#2a2a2e', { wet: 0.7 });
        for (const sy of [0.12, 0.86]) {
          k.box(sx, y + sy, z, 0.15, 0.03, 0.15);
          k.box(sx + 0.05, y + sy, z + 0.065, 0.024, 0.024, 0.02);
          k.box(sx - 0.05, y + sy, z - 0.065, 0.024, 0.024, 0.02);
        }
      }
    }
  }

  // Rails: many short segments so the arch reads as bent timber.
  function railRun(x, yOff, rad, seg) {
    const N = 40;
    for (let i = 0; i < N; i++) {
      const z0 = BZ0 - i * BLEN / N, z1 = BZ0 - (i + 1) * BLEN / N;
      k.surf('woodfine', r.pick(railTints), { wet: 0.85, rough: -0.05 });
      k.tube([[x, deckY(z0) + yOff, z0], [x, deckY(z1) + yOff, z1]], rad, seg, { caps: true });
    }
  }
  for (const sx of [-BRX, BRX]) {
    railRun(sx, 0.93, 0.055, 8);
    railRun(sx, 0.50, 0.04, 4);
    railRun(sx, 0.16, 0.035, 4);
  }

  // Andon box lanterns on short posts along both rails. The -9.9 pair is shifted
  // off -9.0 so the camera never comes within 0.45 m of a lantern on its way over the rail.
  // Second pair at -5.9: 0.4 m clear of the posts at -4.95 and -6.3 (no nudge needed), and
  // far enough from the camera's line at t = 24.6 that it no longer whites out the frame.
  for (const lz of [-4.6, -5.9, -9.9, -11.0, -12.8, -15.4]) {
    for (const sx of [-BRX, BRX]) {
      const base = deckY(lz);
      k.surf('woodfine', '#8e2f1c', { wet: 0.85 });
      k.box(sx, base + 1.08, lz, 0.1, 0.3, 0.1);
      k.box(sx, base + 1.24, lz, 0.16, 0.02, 0.16);
      const cy = base + 1.40;
      k.surf('woodfine', '#3a2a20', { wet: 0.7 });
      for (const dx of [-0.09, 0.09]) for (const dz of [-0.09, 0.09]) {
        k.box(sx + dx, cy, lz + dz, 0.02, 0.3, 0.02);
      }
      k.box(sx, cy + 0.15, lz, 0.22, 0.02, 0.22);
      k.box(sx, cy - 0.15, lz, 0.22, 0.02, 0.22);
      k.sign('l_plain', sx + 0.10, cy, lz, 0.18, 0.26, Math.PI / 2, { emit: 6.5, lit: true, two: true });
      k.sign('l_plain', sx - 0.10, cy, lz, 0.18, 0.26, -Math.PI / 2, { emit: 6.5, lit: true, two: true });
      k.sign('l_plain', sx, cy, lz + 0.10, 0.18, 0.26, 0, { emit: 6.5, lit: true, two: true });
      k.sign('l_plain', sx, cy, lz - 0.10, 0.18, 0.26, Math.PI, { emit: 6.5, lit: true, two: true });
      rig.add({ pos: [sx, cy, lz], color: '#ffb066', power: 6, size: 0.25, key: 1.2 });
    }
  }

  // Tiny warm foot lights on the inner face of both lower rails: every 1.2 m,
  // skipped where a railing post stands, so the planks catch pools of warm light.
  const nFoot = Math.floor(BLEN / 1.2);
  for (let i = 0; i <= nFoot; i++) {
    const z = BZ0 - 0.6 - i * 1.2;
    if (z < BZ1 + 0.2) break;
    if (postZ.some(pz => Math.abs(pz - z) < 0.14)) continue;
    const y = deckY(z);
    for (const sx of [-BRX, BRX]) {
      const fx = Math.sign(sx) * (BRX - 0.06);
      k.surf('plain', '#ffb060', { emit: 6 });
      k.box(fx, y + 0.20, z, 0.05, 0.03, 0.05);
      rig.add({ pos: [fx, y + 0.24, z], color: '#ffb060', power: 0.7, size: 0.15, key: 0.15 });
    }
  }

  // Stone toro at each end of the bridge.
  for (const [tx, tz] of [[-2.35, -3.2], [2.35, -3.2], [-2.35, -16.9], [2.35, -16.9]]) {
    toro(k, rig, tx, tz);
  }

  // Name plate on the near end post.
  k.sign('s_arrow_bridge', BRX, deckY(BZ0) + 0.7, BZ0 + 0.075, 0.22, 0.3, 0,
    { emit: 0.35, lit: true });

  // Granite thresholds, top flush at y = 0.004 with no bevel: a proud slab would
  // poke through the y = 0 mirror plane and cut bright triangles out of the reflection.
  k.surf('stone', '#9a9e96', { wet: 0.9 });
  k.box(0, -0.036, -3.15, 3.3, 0.08, 0.9);
  k.box(0, -0.036, -16.85, 3.3, 0.08, 0.9);

  return k;
}

// Granite toro, 1.5 m, lit fire box.
function toro(k, rig, x, z) {
  const g = '#8a8a86';
  k.surf('stone', g, { wet: 0.7, rough: 0.05 });
  k.cyl(x, 0, z, 0.34, 0.32, 0.14, 6);          // base
  k.cyl(x, 0.14, z, 0.12, 0.10, 0.48, 6);       // shaft
  k.cyl(x, 0.62, z, 0.28, 0.26, 0.12, 6);       // platform
  const R = 0.19;
  for (let i = 0; i < 6; i++) {                  // fire box corner posts
    const a = i / 6 * Math.PI * 2 + Math.PI / 6;
    k.push(x + Math.sin(a) * R, 0.74, z + Math.cos(a) * R, a, 0, 0, 1);
    k.box(0, 0.17, 0, 0.045, 0.34, 0.045);
    k.pop();
  }
  k.cyl(x, 0.74, z, 0.21, 0.21, 0.03, 6);
  k.cyl(x, 1.05, z, 0.22, 0.22, 0.04, 6);
  k.surf('plain', '#ffb066', { emit: 5 });       // glowing interior
  k.box(x, 0.91, z, 0.16, 0.24, 0.16);
  k.surf('stone', g, { wet: 0.7 });
  k.cyl(x, 1.09, z, 0.46, 0.44, 0.04, 6);        // eave
  k.cyl(x, 1.13, z, 0.44, 0.08, 0.18, 6);        // roof
  k.sphere(x, 1.36, z, 0.08, 10);                // finial
  k.cyl(x, 1.42, z, 0.03, 0.0, 0.08, 6);
  rig.add({ pos: [x, 0.91, z], color: '#ffb066', power: 4.4, size: 0.3, key: 1.5 });
}

// ------------------------------------------------------------------ bed
function buildBed() {
  const k = new Kit();
  const r = rng(777);

  // perfectly flat silt: one large quad per 5 m so every normal is +Y
  k.surf('concrete', '#0d1210', { wet: 0, rough: 0.8, scale: 2.5 });
  const nx = Math.ceil((WX1 - WX0) / 5);
  for (let i = 0; i < nx; i++) {
    const x0 = WX0 + i * 5;
    const x1 = Math.min(x0 + 5, WX1);
    k.quad([x0, -3.2, -16], [x0, -3.2, -4], [x1, -3.2, -4], [x1, -3.2, -16]);
  }

  // stones in irregular clusters, dry and matte, 40 % darker
  const stoneA = new THREE.Color('#20261f').multiplyScalar(0.6);
  const stoneB = new THREE.Color('#2c322a').multiplyScalar(0.6);
  const tint = new THREE.Color();
  for (let cIdx = 0; cIdx < 14; cIdx++) {
    const cx = r.range(WX0 + 2, WX1 - 2);
    const cz = r.range(-15.4, -4.6);
    const n = r.int(4, 9);
    for (let s = 0; s < n; s++) {
      const x = cx + r.range(-0.9, 0.9);
      const z = cz + r.range(-0.7, 0.7);
      const rad = r.range(0.06, 0.30) * (r.chance(0.2) ? 1.6 : 1);
      tint.copy(stoneA).lerp(stoneB, r());
      k.surf('concrete', [tint.r, tint.g, tint.b], { wet: 0, rough: 0.5, scale: 0.4 });
      k.sphere(x, -3.2 + rad * 0.30, z, rad, 8, r.range(0.4, 0.65));
    }
  }

  // 60 thin dark leaves lying flat on the silt, 40 % darker
  const leafCol = new THREE.Color('#3a2a18').multiplyScalar(0.6);
  for (let i = 0; i < 60; i++) {
    const x = r.range(WX0 + 1, WX1 - 1);
    const z = r.range(-15.5, -4.5);
    const y = -3.2 + 0.012;
    const ang = r.range(0, Math.PI * 2);
    const len = r.range(0.07, 0.16);
    const wid = len * r.range(0.35, 0.55);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const px = -sa, pz = ca;
    const base = [x - ca * len, y, z - sa * len];
    const tip = [x + ca * len, y + 0.006, z + sa * len];
    const l = [x + px * wid, y + 0.003, z + pz * wid];
    const rr = [x - px * wid, y + 0.003, z - pz * wid];
    k.surf('concrete', [leafCol.r, leafCol.g, leafCol.b], { wet: 0, rough: 0.6, scale: 0.3 });
    k.quad(base, l, tip, rr);
  }
  return k;
}

// ------------------------------------------------------------------ entry
export function build(ctx) {
  const mat = cityMaterial();
  const wallsMesh = new THREE.Mesh(buildWalls(ctx).geometry(), mat);
  wallsMesh.name = 'canalWalls';
  const bridgeMesh = new THREE.Mesh(buildBridge(ctx).geometry(), mat);
  bridgeMesh.name = 'bridge';
  const bedMesh = new THREE.Mesh(buildBed().geometry(), mat);
  bedMesh.name = 'canalBed';
  return { meshes: [bridgeMesh, wallsMesh], bedMesh };
}
