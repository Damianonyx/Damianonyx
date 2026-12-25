// An old three-masted ship: a planked hull with a high stern, square sails,
// a lateen on the mizzen, and all her rigging. The bow points to -z.
import * as THREE from 'three';
import { Geo, V, at } from './geo.js';
import { beam } from './wood.js';
import { casts } from './shared.js';
import { lerp, smooth, clamp } from './util.js';
import { shipPose, swell } from './timeline.js';

const TAR = [0.13, 0.09, 0.06], OAK = [0.3, 0.185, 0.1], RED = [0.25, 0.07, 0.045], GOLD = [0.56, 0.37, 0.12], SPAR = [0.46, 0.32, 0.19], ROPE = [0.13, 0.1, 0.075];
const beamAt = (u) => 3.55 * (u < 0.45 ? lerp(0.72, 1, smooth(0, 0.42, u)) : Math.pow(Math.max(0, 1 - Math.pow((u - 0.45) / 0.55, 2.5)), 0.72));
const sheer = (u) => 2.35 + 2.75 * Math.pow(Math.max(0, (0.52 - u) / 0.52), 1.9) + 1.7 * Math.pow(Math.max(0, (u - 0.5) / 0.5), 2.1);
const hullPoint = (u, v) => {
  const top = sheer(u), keel = lerp(-1.9, -2.2, u) + 2.4 * Math.pow(Math.max(0, (u - 0.8) / 0.2), 2) + 1.5 * Math.pow(Math.max(0, (0.12 - u) / 0.12), 2), y = lerp(keel, top, v);
  const x = beamAt(u) * Math.pow(Math.sin((Math.min(1, v * 1.55) * Math.PI) / 2), 0.62) * (1 - 0.13 * smooth(0.62, 1, v));
  return V(x, y, lerp(12.4, -12.0, u) - Math.pow(u, 7) * Math.max(0, y + 1) * 0.42 + (1 - u) ** 8 * Math.max(0, y) * 0.14);
};

function hull() {
  const g = new Geo(), U = 40, W = 18;
  for (const s of [-1, 1]) {
    const rows = [];
    for (let i = 0; i <= U; i++) {
      const row = [], u = i / U;
      let run = 0;
      for (let j = 0; j <= W; j++) {
        const v = j / W, p = hullPoint(u, v), e = 0.004;
        const a = hullPoint(Math.min(1, u + e), v).sub(hullPoint(Math.max(0, u - e), v)), b = hullPoint(u, Math.min(1, v + e)).sub(hullPoint(u, Math.max(0, v - e)));
        const n = b.cross(a).normalize();
        if (n.x < 0 || (u > 0.99 && n.z > 0)) n.negate();
        if (j) run += p.distanceTo(hullPoint(u, (j - 1) / W));
        const above = p.y - (sheer(u) - 1.15), c = p.y < 0.35 ? TAR : above > 0 ? RED : OAK;
        row.push(g.vert(V(p.x * s, p.y, p.z), V(n.x * s, n.y, n.z), u * 25, p.y, [...c, 1]));
      }
      rows.push(row);
    }
    for (let i = 0; i < U; i++) for (let j = 0; j < W; j++) s > 0 ? g.quad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]) : g.quad(rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]);
    // inside of the bulwark
    for (let i = 0; i < U; i++) {
      const id = [[i, 1], [i + 1, 1], [i + 1, 0.8], [i, 0.8]].map(([k, v]) => {
        const p = hullPoint(k / U, v);
        return g.vert(V((p.x - 0.12) * s, p.y, p.z), V(-s, 0, 0), (k / U) * 25, p.y, [...OAK, 1]);
      });
      s > 0 ? g.quad(...id.reverse()) : g.quad(...id);
    }
    // wales and rails
    for (const [v, w, c] of [[0.56, 0.17, TAR], [0.73, 0.15, GOLD], [1, 0.2, SPAR], [0.665, 0.1, TAR]]) {
      const pts = [];
      for (let i = 0; i <= U; i++) {
        const p = hullPoint(i / U, v);
        pts.push(V((p.x + 0.03) * s, p.y, p.z));
      }
      for (let i = 0; i < U; i++) beam(g, pts[i], pts[i + 1], w, w, [...c, 0.5]);
    }
  }
  // transom and gallery
  const T = [];
  for (let j = 0; j <= W; j++) T.push(hullPoint(0, j / W));
  for (let j = 0; j < W; j++) {
    const a = T[j], b = T[j + 1], n = V(0, -0.1, 1).normalize(), c = [...(a.y < 0.4 ? TAR : a.y > 3.9 ? RED : OAK), 1];
    g.quad(g.vert(V(-a.x, a.y, a.z), n, -a.x, a.y, c), g.vert(V(a.x, a.y, a.z), n, a.x, a.y, c), g.vert(V(b.x, b.y, b.z), n, b.x, b.y, c), g.vert(V(-b.x, b.y, b.z), n, -b.x, b.y, c));
  }
  for (const [y, w] of [[2.0, 2.45], [3.05, 2.4], [4.1, 2.3], [5.15, 2.2]]) g.box(w * 2, 0.14, 0.34, at(0, y, 12.62 + y * 0.1), [...GOLD, 0.5]);
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.88;
    g.box(0.62, 0.78, 0.06, at(x, 3.58, 12.96), [1, 0.52, 0.17, 0]);
    for (const d of [-0.37, 0.37]) g.box(0.1, 0.95, 0.12, at(x + d, 3.58, 12.98), [...GOLD, 0.6]);
    g.box(0.05, 0.78, 0.1, at(x, 3.58, 12.99), [...SPAR, 0.4]);
    g.box(0.62, 0.05, 0.1, at(x, 3.6, 12.99), [...SPAR, 0.4]);
  }
  for (const x of [-1.7, 0, 1.7]) {
    g.box(0.08, 0.7, 0.08, at(x, 5.65, 12.9), [...TAR, 0.4]);
    g.box(0.3, 0.42, 0.3, at(x, 6.15, 12.9), [1, 0.5, 0.15, 0]);
    g.box(0.38, 0.07, 0.38, at(x, 6.4, 12.9), [...GOLD, 0.5]);
  }
  // decks, their breaks and rails
  const deck = (u0, u1, y) => {
    for (let i = 0; i < 14; i++) {
      const a = lerp(u0, u1, i / 14), b = lerp(u0, u1, (i + 1) / 14), P = hullPoint(a, 0.8), Q = hullPoint(b, 0.8), c = [0.55, 0.42, 0.28, 1], n = V(0, 1, 0);
      const wa = P.x, wb = Q.x;
      g.quad(g.vert(V(-wa, y, P.z), n, P.z, -wa, c), g.vert(V(wa, y, P.z), n, P.z, wa, c), g.vert(V(wb, y, Q.z), n, Q.z, wb, c), g.vert(V(-wb, y, Q.z), n, Q.z, -wb, c));
    }
  };
  deck(0, 0.3, 3.75);
  deck(0.28, 0.76, 1.45);
  deck(0.74, 0.98, 2.95);
  g.box(6.1, 2.4, 0.14, at(0, 2.6, 5.1), [...OAK, 1]);
  g.box(0.9, 1.6, 0.1, at(0, 2.3, 5.0), [...TAR, 0.5]);
  g.box(5.6, 1.6, 0.14, at(0, 2.2, -5.9), [...OAK, 1]);
  for (const [z, y, w] of [[5.1, 3.75, 2.9], [-5.9, 2.95, 2.75]]) {
    for (let i = 0; i <= 14; i++) g.box(0.07, 0.75, 0.07, at(lerp(-w, w, i / 14), y + 0.38, z), [...SPAR, 0.5]);
    g.box(w * 2, 0.1, 0.13, at(0, y + 0.8, z), [...SPAR, 0.6]);
  }
  g.box(1.6, 0.35, 2.4, at(0, 1.6, 1.8), [...OAK, 0.5]);
  // stem and beak
  g.tube([V(0, -1.6, -11.2), V(0, 0.8, -12.4), V(0, 2.6, -13.6), V(0, 3.9, -15.2), V(0, 4.9, -15.6)], (k) => 0.24 - 0.12 * k, 6, [...TAR, 0.5]);
  return g;
}

const MASTS = [
  { z: -7.2, h: 17.6, r: 0.27, foot: 2.9 },
  { z: 0.2, h: 20.6, r: 0.31, foot: 1.4 },
  { z: 7.6, h: 14.6, r: 0.21, foot: 3.7 },
];
const YARDS = [ // mast, height, width, drop
  [0, 10.4, 9.6, 6.0], [0, 15.4, 6.9, 4.5], [1, 11.9, 11.2, 7.4], [1, 18.0, 8.0, 5.5],
];

function rig() {
  const g = new Geo();
  for (const m of MASTS) {
    g.tube([V(0, m.foot - 0.4, m.z), V(0, m.h * 0.6, m.z + 0.08), V(0, m.h, m.z + 0.3)], (k) => m.r * (1 - 0.62 * k), 9, [...SPAR, 0.5]);
    const ty = m.h * 0.62;
    g.tube([V(0, ty - 0.35, m.z + 0.1), V(0, ty + 0.35, m.z + 0.1)], (k) => 0.45 + 0.42 * k, 10, [...SPAR, 0.35]);
    // shrouds with their ladders
    for (const s of [-1, 1]) {
      const lines = [];
      for (let i = 0; i < 6; i++) {
        const z = m.z + 0.5 + i * 0.52, p = hullPoint(clamp((12.4 - z) / 24.4), 0.97), a = V(s * (p.x + 0.1), p.y, z), b = V(s * 0.18, ty - 0.1, m.z + 0.12);
        lines.push([a, b]);
        beam(g, a, b, 0.045, 0.045, [...ROPE, 0.5]);
      }
      const rungs = Math.floor((ty - lines[0][0].y) / 0.42);
      for (let k = 1; k < rungs - 1; k++) beam(g, lines[0][0].clone().lerp(lines[0][1], k / rungs), lines[5][0].clone().lerp(lines[5][1], k / rungs), 0.026, 0.026, [...ROPE, 0.4]);
      for (let i = 0; i < 3; i++) beam(g, V(s * 0.8, ty + 0.35, m.z - 0.3 + i * 0.4), V(0, m.h - 0.7, m.z + 0.28), 0.035, 0.035, [...ROPE, 0.5]);
    }
  }
  const sprit = [V(0, 3.4, -10.8), V(0, 6.9, -20.2)];
  g.tube(sprit, (k) => 0.2 - 0.1 * k, 8, [...SPAR, 0.5]);
  for (const [a, b] of [
    [V(0, 17, -7), sprit[1]], [V(0, 11, -7.1), sprit[0].clone().lerp(sprit[1], 0.62)], [V(0, 20, 0.5), V(0, 11.2, -7)], [V(0, 12.8, 0.3), V(0, 3.4, -7)], [V(0, 14, 7.8), V(0, 12.4, 0.4)],
    [sprit[1], V(0, 0.9, -12.4)], [V(0, 14, 7.9), V(1.5, 5.4, 12.8)], [V(0, 14, 7.9), V(-1.5, 5.4, 12.8)],
  ]) beam(g, a, b, 0.04, 0.04, [...ROPE, 0.5]);
  for (const [m, y, w] of YARDS) {
    const z = MASTS[m].z - 0.42;
    g.tube([V(-w / 2, y, z), V(0, y + 0.05, z), V(w / 2, y, z)], (k) => 0.15 - 0.09 * Math.abs(k * 2 - 1), 7, [...SPAR, 0.55]);
    for (const s of [-1, 1]) {
      beam(g, V((s * w) / 2, y, z), V(0, y + w * 0.34, z + 0.4), 0.03, 0.03, [...ROPE, 0.5]);
      beam(g, V((s * w) / 2, y, z), V(s * 2.6, 3.6, z + 6.8), 0.028, 0.028, [...ROPE, 0.5]);
    }
  }
  beam(g, V(0, 6.0, 12.6), V(0, 14.8, 3.4), 0.14, 0.14, [...SPAR, 0.5]); // lateen yard
  return g;
}

const CANVAS = [0.86, 0.79, 0.64];
function sails() {
  const g = new Geo();
  const sheet = (fn, n, m, bulge) => {
    const rows = [];
    for (let j = 0; j <= m; j++) {
      const row = [];
      for (let i = 0; i <= n; i++) {
        const s = i / n, t = j / m, e = 0.01, p = fn(s, t), a = fn(Math.min(1, s + e), t).sub(fn(Math.max(0, s - e), t)), b = fn(s, Math.min(1, t + e)).sub(fn(s, Math.max(0, t - e)));
        row.push(g.vert(p, a.cross(b).normalize(), p.x + p.z * 0.7, p.y, [...CANVAS, lerp(0.8, 1, t)], [bulge * Math.sin(Math.PI * s) * t, 0, 0]));
      }
      rows.push(row);
    }
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) g.quad(rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
  };
  for (const [m, y, w, h] of YARDS) {
    const z = MASTS[m].z - 0.56;
    sheet((s, t) => {
      const x = (s - 0.5) * w * lerp(0.93, 1.1, t), arch = 0.11 * h * (1 - (2 * s - 1) ** 2) * t * t;
      return V(x, y - 0.12 - t * h + arch, z - 1.55 * (w / 10) * Math.pow(Math.sin(Math.PI * clamp(s, 0.001, 0.999)), 0.75) * Math.sin(Math.PI * (0.06 + 0.8 * t)));
    }, 14, 10, 1);
  }
  // lateen, then two jibs: triangles, as sheets that close to a point
  const tri = (a, b, c, belly) => sheet((s, t) => {
    const p = a.clone().lerp(b, t).lerp(a.clone().lerp(c, t), s);
    return p.add(V(belly * Math.sin(Math.PI * s) * Math.sin(Math.PI * t * 0.95), 0, 0));
  }, 10, 10, 0.8);
  tri(V(0, 14.4, 3.7), V(0, 5.0, 4.4), V(0, 6.2, 12.3), 0.9);
  tri(V(0, 15.4, -8.2), V(0, 6.9, -20), V(0.3, 5.0, -11.6), 1.0);
  tri(V(0, 10.6, -7.6), V(0, 5.6, -16.4), V(0.2, 4.2, -9.4), 0.7);
  return g;
}
function flags() {
  const g = new Geo();
  const flag = (x, y, z, len, h, c) => {
    let prev = null;
    for (let i = 0; i <= 10; i++) {
      const k = i / 10, row = [0, 1].map((j) => g.vert(V(x + len * k * 0.35, y - j * h * (1 - k * 0.5) - k * k * 0.2, z - len * k), V(1, 0, 0.3).normalize(), k * len, j * h, [...c, 1], [0.6 * k, k * 1.8, 0]));
      if (prev) g.quad(prev[0], prev[1], row[1], row[0]);
      prev = row;
    }
  };
  flag(0, 22.2, 0.35, 4.2, 0.62, [0.5, 0.05, 0.04]);
  flag(0, 18.9, -6.9, 3, 0.5, [0.5, 0.05, 0.04]);
  flag(0, 16, 7.9, 2.4, 1.3, [0.52, 0.06, 0.05]);
  return g;
}
/** Sails rolled up on their yards, once she lies at anchor. */
function furled() {
  const g = new Geo();
  for (const [m, y, w] of YARDS) {
    const z = MASTS[m].z - 0.42, pts = [];
    for (let i = 0; i <= 12; i++) pts.push(V((i / 12 - 0.5) * w * 0.9, y + 0.16 - 0.1 * Math.abs(Math.sin(i * 1.6)), z - 0.05));
    g.tube(pts, (k) => 0.13 + 0.17 * Math.sin(Math.PI * k) + 0.03 * Math.sin(k * 38), 8, [...CANVAS, 0.9]);
  }
  return g;
}

export function buildShip(wood, cloth) {
  const group = new THREE.Group();
  const mesh = (g, m) => casts(new THREE.Mesh(g.build(), m));
  const set = mesh(sails(), cloth), rolled = mesh(furled(), cloth);
  group.add(mesh(hull(), wood), mesh(rig(), wood), set, mesh(flags(), cloth), rolled);
  group.rotation.order = 'YXZ';
  return {
    group,
    update(t, camera, { ship, float }) {
      const s = float(ship.x, ship.z, t, 4.5), k = swell(t), c = Math.cos(ship.heading), q = Math.sin(ship.heading);
      // she rides the long waves: rises with them and leans down their slope
      const along = -(s.sx * q + s.sz * c), across = s.sx * c - s.sz * q;
      group.position.set(ship.x, s.y * 0.8 + 0.06 * Math.sin(t * 1.1), ship.z);
      group.rotation.set(along * 1.1 + 0.012 * Math.sin(t * 0.9), ship.heading, -across * 1.2 + (0.022 + 0.05 * k) * Math.sin(t * 0.72 + 1) - 0.03 * ship.speed);
      set.visible = t < 14;
      rolled.visible = !set.visible;
    },
  };
}
export { shipPose };
