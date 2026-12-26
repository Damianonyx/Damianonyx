// src/buildings.js — glass condo towers, distant skyline, causeway silhouette,
// blinking aviation lights. Hotels/shops are built by their own modules into the
// shared Lots reservation; this file owns everything taller / further out.
import * as THREE from 'three';
import { box, cyl } from './geo.js';
import { Lots, makePart, lotToWorld, flushSigns } from './lots.js';
import { buildHotels } from './hotels.js';
import { buildShops } from './shops.js';

const FACADES = ['towerA', 'towerB', 'towerC'];
const FLOOR_H = 3.3;
const NEON_COLORS = [0x66ccff, 0xff66aa, 0x99ff66, 0xffcc44, 0xff8844];

// Rows of tower lots. First row (17..34 m) belongs to hotels/shops, so towers
// start at 48 m+; NORTH POINT left also gets a near-road row at d = 26.
const TOWER_ROWS = [
  { s0: 1100, s1: 1750, sides: [1, -1], rows: [56, 100], gap: 34, wMin: 28, wMax: 38 },
  { s0: 1750, s1: 2150, sides: [1, -1], rows: [56], gap: 28, wMin: 22, wMax: 32 },
  { s0: 0, s1: 760, sides: [-1], rows: [56, 106], gap: 40, wMin: 28, wMax: 38 },
  { s0: 780, s1: 1090, sides: [-1], rows: [26, 68], gap: 30, wMin: 22, wMax: 30 },
];

/* ------------------------------------------------------------------ */
/* small deterministic helpers                                         */
/* ------------------------------------------------------------------ */
function hash01(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function fixWinding(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  if (a < 0) pts.reverse();
  return pts;
}

/* ------------------------------------------------------------------ */
/* plan polygons (local X = frontage, local Z = toward road, front z=0) */
/* ------------------------------------------------------------------ */
function roundedPlan(w, d, r, seg, over) {
  over = over || 0;
  const hw = w * 0.5 + over;
  const zf = over;
  const zb = -d - over;
  const rr = Math.max(0, Math.min(r + over, hw * 0.95, (zf - zb) * 0.45));
  if (rr < 1e-3 || hw < 1e-3 || (zf - zb) < 1e-3) {
    return fixWinding([[-hw, zf], [hw, zf], [hw, zb], [-hw, zb]]);
  }
  const pts = [];
  const corners = [
    [hw - rr, zf - rr, 0],
    [-hw + rr, zf - rr, Math.PI * 0.5],
    [-hw + rr, zb + rr, Math.PI],
    [hw - rr, zb + rr, Math.PI * 1.5],
  ];
  for (let c = 0; c < 4; c++) {
    const cx = corners[c][0], cz = corners[c][1], a0 = corners[c][2];
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (Math.PI * 0.5) * (i / seg);
      pts.push([cx + rr * Math.cos(a), cz + rr * Math.sin(a)]);
    }
  }
  return fixWinding(pts);
}

function curvedFrontPlan(w, d, bulge, seg, over) {
  over = over || 0;
  const hw = w * 0.5 + over;
  const zf = over;
  const zb = -d - over;
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const x = -hw + 2 * hw * t;
    const z = zf + bulge * (1 - (2 * t - 1) * (2 * t - 1));
    pts.push([x, z]);
  }
  pts.push([hw, zb]);
  pts.push([-hw, zb]);
  return fixWinding(pts);
}

/* ------------------------------------------------------------------ */
/* vertical prism with facade UVs in metres (u = perimeter, v = height) */
/* ------------------------------------------------------------------ */
function planPrism(pts, h, opts) {
  opts = opts || {};
  const top = opts.top !== false;
  const bottom = !!opts.bottom;
  const n = pts.length;
  const pos = [], nor = [], uvs = [];
  const us = new Array(n + 1);
  us[0] = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    us[i + 1] = us[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const push = (x, y, z, nx, ny, nz, u, v) => {
    pos.push(x, y, z); nor.push(nx, ny, nz); uvs.push(u, v);
  };
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1e-6;
    const nx = dz / len, nz = -dx / len;
    const u0 = us[i], u1 = us[i + 1];
    push(a[0], 0, a[1], nx, 0, nz, u0, 0);
    push(a[0], h, a[1], nx, 0, nz, u0, h);
    push(b[0], h, b[1], nx, 0, nz, u1, h);
    push(a[0], 0, a[1], nx, 0, nz, u0, 0);
    push(b[0], h, b[1], nx, 0, nz, u1, h);
    push(b[0], 0, b[1], nx, 0, nz, u1, 0);
  }
  if (top) {
    for (let i = 1; i < n - 1; i++) {
      const p0 = pts[0], p1 = pts[i + 1], p2 = pts[i];
      push(p0[0], h, p0[1], 0, 1, 0, p0[0], p0[1]);
      push(p1[0], h, p1[1], 0, 1, 0, p1[0], p1[1]);
      push(p2[0], h, p2[1], 0, 1, 0, p2[0], p2[1]);
    }
  }
  if (bottom) {
    for (let i = 1; i < n - 1; i++) {
      const p0 = pts[0], p1 = pts[i], p2 = pts[i + 1];
      push(p0[0], 0, p0[1], 0, -1, 0, p0[0], p0[1]);
      push(p1[0], 0, p1[1], 0, -1, 0, p1[0], p1[1]);
      push(p2[0], 0, p2[1], 0, -1, 0, p2[0], p2[1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

function makeSeg(w, d, r, sg, y, h, z, curved, bulge) {
  return {
    w, d, y, h, z,
    plan: (over) => (curved ? curvedFrontPlan(w, d, bulge, 6, over) : roundedPlan(w, d, r, sg, over)),
    planLow: (over) => (curved ? curvedFrontPlan(w, d, bulge, 4, over) : roundedPlan(w, d, r, 2, over)),
  };
}

/* ------------------------------------------------------------------ */
/* one glass condo tower                                               */
/* ------------------------------------------------------------------ */
function addHelipad(part, top, roofY) {
  const padR = Math.min(top.w, top.d) * 0.36;
  const padY = roofY + 0.6;
  const cz = top.z - top.d * 0.5;
  part(0, padY, cz, cyl(padR, padR, 0.5, 24), 'metal', { color: 0x2a2a2a });
  part(0, padY + 0.5, cz, new THREE.TorusGeometry(padR * 0.8, 0.22, 4, 24), 'concrete', { color: 0xffffff, rx: -Math.PI / 2 });
  part(-padR * 0.26, padY + 0.57, cz, box(0.7, 0.14, padR * 0.95), 'concrete', { color: 0xffffff });
  part(padR * 0.26, padY + 0.57, cz, box(0.7, 0.14, padR * 0.95), 'concrete', { color: 0xffffff });
  part(0, padY + 0.57, cz, box(padR * 0.52, 0.14, 0.7), 'concrete', { color: 0xffffff });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    part(Math.cos(a) * padR * 0.92, padY + 0.55, cz + Math.sin(a) * padR * 0.92, box(0.35, 0.3, 0.35), 'neon', { color: 0x66ff88 });
  }
}

function buildTower(ctx, lot, rng, lights, balcony) {
  const { x, z, h, w, depth } = lot;
  const part = makePart(ctx.batch, x, z, h);
  const facade = rng.pick(FACADES);
  const floors = Math.round(rng.range(18, 45));
  const H = floors * FLOOR_H;
  const style = rng.int(0, 5);
  const roundR = rng.chance(0.5) ? rng.range(2.5, 6.5) : 0;
  const sg = 3;

  // retail podium: concrete base, warm shopglass band, thin canopy
  const podH = (rng.chance(0.55) ? 1 : 2) * FLOOR_H;
  const podOver = 1.4;
  part(0, 0, 0, planPrism(roundedPlan(w, depth, roundR, sg, podOver), podH, { top: true }), 'concrete', {});
  part(0, 0.25, 0, planPrism(roundedPlan(w, depth, roundR, sg, podOver + 0.08), 2.7, { top: false }), 'shopglass', {});
  part(0, 3.1, 0, planPrism(roundedPlan(w, depth, roundR, sg, podOver + 0.9), 0.35, { top: true, bottom: true }), 'metal', {});

  // stacked masses (setbacks / podium tower)
  const segs = [];
  const baseY = podH;
  const curved = style === 1;
  const bulge = curved ? rng.range(2, 5) : 0;
  if (style === 2 || style === 3) {
    const split = style === 3 ? rng.range(0.2, 0.32) : rng.range(0.4, 0.55);
    const lowerH = H * split;
    segs.push(makeSeg(w, depth, roundR, sg, baseY, lowerH, 0, curved, bulge));
    const inset = rng.range(2, 4.5);
    segs.push(makeSeg(w - inset * 2, depth - inset * 2, Math.max(0, roundR - inset * 0.5), sg, baseY + lowerH, H - lowerH, -inset, false, 0));
  } else {
    segs.push(makeSeg(w, depth, roundR, sg, baseY, H, 0, curved, bulge));
  }

  for (let si = 0; si < segs.length; si++) {
    const s = segs[si];
    const p0 = s.plan(0), pBand = s.planLow(0.35), pBalc = s.planLow(0.75);
    part(0, s.y, s.z, planPrism(p0, s.h, { top: false }), facade, {});
    for (let b = 1; b * FLOOR_H * 5 < s.h; b++) {
      part(0, s.y + b * FLOOR_H * 5, s.z, planPrism(pBand, 0.45, { top: true, bottom: true }), 'concrete', {});
    }
    if (balcony) {
      for (let f = 1; f * FLOOR_H < s.h; f++) {
        part(0, s.y + f * FLOOR_H - 0.15, s.z, planPrism(pBalc, 0.28, { top: true, bottom: true }), 'concrete', { color: 0xf2f0ea });
      }
    }
    for (const fx of [-s.w * 0.5 + 0.4, s.w * 0.5 - 0.4]) {
      part(fx, s.y + s.h * 0.5, s.z + 0.3, box(0.5, s.h, 0.7), 'metal', {});
    }
  }

  const top = segs[segs.length - 1];
  const roofY = top.y + top.h;
  part(0, roofY, top.z, planPrism(top.plan(0), 0.6, { top: true }), 'concrete', {});

  if (lot.helipad) {
    addHelipad(part, top, roofY);
    return;
  }

  // crown block, neon accent, mechanical penthouse, spire + aviation light
  const crownY = roofY + 0.6;
  const crownH = rng.range(3, 6);
  const crownZ = top.z - top.d * 0.18;
  part(0, crownY, crownZ, planPrism(top.plan(-2.5), crownH, { top: true }), 'metal', {});
  part(0, crownY + crownH * 0.5, crownZ, planPrism(top.plan(-2.1), 0.35, { top: true, bottom: true }), 'neon', { color: rng.pick(NEON_COLORS) });
  const mechTop = crownY + crownH;
  part(0, mechTop + 0.7, top.z - top.d * 0.5, box(top.w * 0.3, 1.4, top.d * 0.3), 'metal', { color: 0x3a3a3a });
  const spireH = rng.range(6, 18);
  part(0, mechTop, crownZ, cyl(0.12, 0.45, spireH, 6), 'metal', {});
  const wp = lotToWorld(x, z, h, 0, crownZ);
  lights.push({ x: wp.x, y: mechTop + spireH, z: wp.z, phase: rng.chance(0.5) ? 0 : 1 });
}

/* ------------------------------------------------------------------ */
/* tower placement                                                     */
/* ------------------------------------------------------------------ */
function buildTowers(ctx, lots, lights) {
  const { rng, quality } = ctx;
  const maxTowers = quality.level === 0 ? 40 : quality.level === 1 ? 55 : 70;
  const collected = [];
  for (let si = 0; si < TOWER_ROWS.length; si++) {
    const sec = TOWER_ROWS[si];
    for (let k = 0; k < sec.sides.length; k++) {
      const side = sec.sides[k];
      for (let ri = 0; ri < sec.rows.length; ri++) {
        const d = sec.rows[ri];
        lots.walk(sec.s0, sec.s1, side, d, (s) => {
          const t = (typeof s === 'number' && isFinite(s)) ? s : 0;
          return sec.wMin + (sec.wMax - sec.wMin) * hash01(t * 0.37 + d * 1.7 + si * 3.1);
        }, sec.gap, (lot) => {
          const depth = rng.range(20, 32);
          // reserve the footprint centre (robust to either Lots convention)
          const cx = lot.x - Math.sin(lot.h) * depth * 0.5;
          const cz = lot.z - Math.cos(lot.h) * depth * 0.5;
          if (!lots.reserve(cx, cz, lot.h, lot.w, depth, { minD: 16.8, margin: 1.5 })) return;
          collected.push({ x: lot.x, z: lot.z, h: lot.h, w: lot.w, s: lot.s, side: lot.side, d, depth });
        });
      }
    }
  }
  if (collected.length > maxTowers) {
    for (let i = collected.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = collected[i]; collected[i] = collected[j]; collected[j] = t;
    }
    collected.length = maxTowers;
  }
  // biggest footprint gets the helipad
  let hi = 0;
  for (let i = 1; i < collected.length; i++) {
    if (collected[i].w * collected[i].depth > collected[hi].w * collected[hi].depth) hi = i;
  }
  if (collected.length) collected[hi].helipad = true;
  // nearest 8 towers to the start line get the expensive balcony slabs
  const start = ctx.track.at(0);
  const sx = start.x, sz = start.z;
  collected.sort((a, b) => {
    const da = (a.x - sx) * (a.x - sx) + (a.z - sz) * (a.z - sz);
    const db = (b.x - sx) * (b.x - sx) + (b.z - sz) * (b.z - sz);
    return da - db;
  });
  for (let i = 0; i < collected.length; i++) {
    buildTower(ctx, collected[i], rng, lights, i < 8);
  }
}

/* ------------------------------------------------------------------ */
/* distant skyline + causeway                                          */
/* ------------------------------------------------------------------ */
const _sv1 = new THREE.Vector3(), _sv2 = new THREE.Vector3();
const _sq = new THREE.Quaternion(), _sm = new THREE.Matrix4();
const _ss = new THREE.Vector3(1, 1, 1), _sup = new THREE.Vector3(0, 1, 0);

function strut(batch, mat, ax, ay, az, bx, by, bz, thick) {
  _sv1.set(ax, ay, az);
  _sv2.set(bx, by, bz);
  const len = _sv1.distanceTo(_sv2);
  if (len < 1e-4) return;
  _sv2.sub(_sv1).multiplyScalar(1 / len);
  _sq.setFromUnitVectors(_sup, _sv2);
  _sv2.multiplyScalar(len * 0.5).add(_sv1);
  _sm.compose(_sv2, _sq, _ss);
  batch.add(mat, box(thick, len, thick), { matrix: _sm, cast: false, receive: false });
}

function buildCauseway(ctx) {
  const { batch } = ctx;
  const x = 40, z0 = 560, z1 = 1080, deckY = 8;
  batch.add('concrete', box(16, 1.4, z1 - z0), { x, y: deckY, z: (z0 + z1) * 0.5, cast: false, receive: false });
  for (let z = z0 + 20; z < z1; z += 48) {
    batch.add('concrete', box(3.5, deckY + 1.2, 3.5), { x, y: (deckY + 1.2) * 0.5 - 1.2, z, cast: false, receive: false });
  }
  const pz = [820, 900];
  for (let i = 0; i < pz.length; i++) {
    const z = pz[i];
    batch.add('metal', box(5, 36, 5), { x, y: deckY + 18, z, color: 0x444444, cast: false, receive: false });
    for (let k = 1; k <= 5; k++) {
      const dz = k * 18;
      strut(batch, 'metal', x, deckY + 36, z, x, deckY + 0.8, z - dz, 0.28);
      strut(batch, 'metal', x, deckY + 36, z, x, deckY + 0.8, z + dz, 0.28);
    }
  }
}

function buildSkyline(ctx, lights) {
  const { batch, track, rng, quality } = ctx;
  const N = quality.level === 0 ? 40 : quality.level === 1 ? 55 : 70;
  const cx = 150, cz = 30;
  const seX = Math.SQRT1_2, seZ = -Math.SQRT1_2;
  let placed = 0;
  for (let i = 0; i < N * 4 && placed < N; i++) {
    const a = rng.range(0, Math.PI * 2);
    const dx = Math.sin(a), dz = Math.cos(a);
    const align = dx * seX + dz * seZ;
    const peak = Math.max(0, align);
    const r = rng.range(260, 900) * (1 - 0.22 * peak);
    const x = cx + dx * r;
    const z = cz + dz * r;
    if (track.coast(x, z) < 60) continue;
    const pr = track.project(x, z);
    if (Math.abs(pr.d) < 130) continue;
    const h = 40 + 150 * Math.pow(rng(), 1.6) * (0.45 + 0.55 * peak);
    const w = rng.range(16, 34);
    const d = rng.range(16, 34);
    const facade = rng.pick(FACADES);
    const ry = rng.range(0, Math.PI);
    batch.add(facade, box(w, h, d), { x, y: h * 0.5, z, ry, cast: false, receive: false });
    if (rng.chance(0.5)) {
      batch.add('metal', box(w * 0.5, rng.range(3, 8), d * 0.5), { x, y: h + 2.5, z, ry, cast: false, receive: false });
    }
    if (rng.chance(0.35)) {
      const ah = rng.range(8, 22);
      batch.add('metal', cyl(0.3, 0.6, ah, 5), { x, y: h + 4, z, cast: false, receive: false });
      if (h > 120) lights.push({ x, y: h + 4 + ah, z, phase: rng.chance(0.5) ? 0 : 1 });
    }
    placed++;
  }
  buildCauseway(ctx);
}

/* ------------------------------------------------------------------ */
/* aviation lights (two blink phases, HDR red -> bloom)                */
/* ------------------------------------------------------------------ */
function makeLightMeshes(ctx, lights) {
  const out = [];
  if (!lights.length) return out;
  const geo = new THREE.SphereGeometry(0.85, 6, 4);
  const groups = [[], []];
  for (let i = 0; i < lights.length; i++) {
    const l = lights[i];
    groups[l.phase ? 1 : 0].push(l);
  }
  for (let g = 0; g < 2; g++) {
    const arr = groups[g];
    if (!arr.length) continue;
    const mat = new THREE.MeshBasicMaterial({ color: 0xff2200, fog: false });
    const mesh = new THREE.InstancedMesh(geo, mat, arr.length);
    const m = new THREE.Matrix4();
    for (let i = 0; i < arr.length; i++) {
      m.makeTranslation(arr[i].x, arr[i].y, arr[i].z);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    ctx.scene.add(mesh);
    out.push({ mat, phase: g * Math.PI });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* entry point                                                         */
/* ------------------------------------------------------------------ */
export function buildBuildings(ctx) {
  const lots = new Lots(ctx);
  try {
    buildHotels(ctx, lots);
  } catch (e) {
    console.error('buildHotels failed', e);
  }
  try {
    buildShops(ctx, lots);
  } catch (e) {
    console.error('buildShops failed', e);
  }
  const lights = [];
  try {
    buildTowers(ctx, lots, lights);
  } catch (e) {
    console.error('buildTowers failed', e);
  }
  try {
    buildSkyline(ctx, lights);
  } catch (e) {
    console.error('buildSkyline failed', e);
  }
  flushSigns(ctx);
  const lightMeshes = makeLightMeshes(ctx, lights);
  return {
    update(dt, time, focus) {
      for (let i = 0; i < lightMeshes.length; i++) {
        const L = lightMeshes[i];
        const s = Math.sin(time * 3.0 + L.phase);
        const b = s > 0 ? s * s * s * s * s * s : 0;
        const k = 0.25 + 4.5 * b;
        L.mat.color.setRGB(k, k * 0.10, k * 0.05);
      }
    },
  };
}
