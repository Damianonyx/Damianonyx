import * as THREE from 'three';
import { Rng } from '../core/rng.js';
import { LEVEL } from './layout.js';
import { GeoBatch } from './geo.js';
import { buildFacade } from './facade.js';
import { LAYER } from '../gfx/textures.js';

/* ============================================================================
   LAST EXTRACTION — outdoor city builder
   Turns LEVEL (pure data) into merged static geometry + physics colliders.
   Everything is seeded: same seed => identical city. No Math.random.
   ========================================================================== */

const L = {
  asphalt: LAYER.asphalt, asphalt_broken: LAYER.asphalt_broken, sidewalk: LAYER.sidewalk,
  pavers: LAYER.pavers, brick_red: LAYER.brick_red, brick_brown: LAYER.brick_brown,
  concrete: LAYER.concrete, concrete_panel: LAYER.concrete_panel, plaster: LAYER.plaster,
  stone: LAYER.stone, corrugated: LAYER.corrugated, metal_paint: LAYER.metal_paint,
  steel: LAYER.steel, roof_tar: LAYER.roof_tar, floor_vinyl: LAYER.floor_vinyl,
  wall_tile: LAYER.wall_tile, wood: LAYER.wood_planks, plywood: LAYER.plywood,
  rubble: LAYER.rubble, soil: LAYER.soil, drywall: LAYER.drywall, fabric: LAYER.fabric
};

const PI = Math.PI;
const TAU = PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;

/* deterministic value noise (no Math.random) */
function hash2i (x, y) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise (x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2i(xi, yi), b = hash2i(xi + 1, yi), c = hash2i(xi, yi + 1), d = hash2i(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function fbm (x, y, oct) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x, y); n += a; x *= 2.03; y *= 2.03; a *= 0.5; }
  return s / n;
}

/* Watertight ground: every cell edge is sampled from ONE global height field on
   ONE global edge subdivision, so neighbours share bit-identical vertex
   positions (no T-junctions, no cracks, no puddle depressions on the seams). */
const GSTEP = 1.5;          // cell size
const GSUB = 4;             // sub-quads per cell edge (shared by every cell)
const GINV = 1 / GSUB;
const GSTEP_S = GSTEP * GINV;
const GGRID = 1 / GSTEP;    // world -> global grid index

function groundH (x, z) {
  let h = (fbm(x * 0.9, z * 0.9, 2) - 0.5) * 0.030;
  if (x > -7 && x < 7 && z > -30 && z < 84) h += 0.022 * (1 - Math.min(1, Math.abs(x) / 7));
  if (x > -62 && x < 62 && z > 8.5 && z < 19.5) h += 0.018 * (1 - Math.min(1, Math.abs(z - 14) / 5.5));
  return h;
}
/* Snap a world coordinate onto the global ground lattice so a shared edge is
   evaluated at exactly the same float on both sides. */
function gSnap (v) { return Math.round(v * GGRID) / GGRID; }

function groundLayer (x, z, n) {
  if (x >= -40 && x <= 40 && z >= -86 && z <= -30) return L.pavers;
  if (x >= -40 && x <= 46 && z >= -30 && z <= -24) return L.pavers;
  if (x >= -7 && x <= 7 && z >= -30 && z <= 84) return n > 0.62 ? L.asphalt_broken : L.asphalt;
  if (x >= -62 && x <= 62 && z >= 8.5 && z <= 19.5) return n > 0.66 ? L.asphalt_broken : L.asphalt;
  if (x >= -43 && x <= -38 && z >= 22 && z <= 80) return L.concrete;
  if (x >= -43 && x <= -10.5 && z >= 48 && z <= 52) return L.concrete;
  if (x >= 7 && x <= 10.5 && z >= -30 && z <= 84) return L.sidewalk;
  if (x >= -10.5 && x <= -7 && z >= -30 && z <= 84) return L.sidewalk;
  if (x >= -62 && x <= 62 && z >= 6 && z <= 8.5) return L.sidewalk;
  if (x >= -62 && x <= 62 && z >= 19.5 && z <= 22) return L.sidewalk;
  return L.soil;
}

function findSigns (G) {
  const g = G && G.gfx;
  if (g) {
    if (g.signs) return g.signs;
    if (g.materials && g.materials.signs) return g.materials.signs;
    if (g.worldMaterials && g.worldMaterials.signs) return g.worldMaterials.signs;
  }
  return (G && G.signs) || null;
}
function findMaterials (G) {
  const g = G && G.gfx;
  if (g) {
    if (g.materials) return g.materials;
    if (g.worldMaterials) return g.worldMaterials;
  }
  return (G && (G.materials || G.worldMaterials)) || null;
}

/* decal name -> atlas name baked in gfx/textures.js */
const SIGN_ALIAS = {
  ROAD_DASH: 'STOPLINE', ROAD_CROSS: 'CROSSWALK', ROAD_ARROW: 'ARROW', ROAD_ARROW_N: 'ARROW',
  ROAD_HELIPAD_H: 'HELI_H', ROAD_HELIPAD_CIRCLE: 'HELI_H', ROAD_EVAC: 'EVAC', ROAD_CHECKPOINT: 'MILITARY',
  BLOOD1: 'BLOOD1', BLOOD2: 'BLOOD2', BLOOD3: 'BLOOD3', BLOOD4: 'BLOOD4', BLOOD5: 'BLOOD1', BLOOD6: 'BLOOD2',
  DRAG1: 'LEAK1', DRAG2: 'LEAK1', DRAG3: 'LEAK1',
  SCORCH1: 'CRACK1', SCORCH2: 'CRACK1', SCORCH3: 'CRACK1',
  CRACK1: 'CRACK1', CRACK2: 'CRACK1', CRACK3: 'CRACK1',
  RUBBLE1: 'CRACK1', RUBBLE2: 'CRACK1', RUBBLE3: 'CRACK1',
  SIGN_FRESHWAY: 'FRESHWAY', SIGN_FRESHWAY_SIDE: 'FRESHWAY',
  GRAF1: 'GRAF1', GRAF2: 'GRAF2', GRAF3: 'GRAF3', GRAF4: 'GRAF4',
  GRAF5: 'GRAF1', GRAF6: 'GRAF2', GRAF7: 'GRAF3', GRAF8: 'GRAF4',
  POST1: 'POSTER1', POST2: 'POSTER2', POST3: 'POSTER3', POST4: 'POSTER4', POST5: 'POSTER1', POST6: 'POSTER2',
  SIGN_BANK: 'BANK', SIGN_STMERCY: 'HOSPITAL', SIGN_STMERCY_N: 'HOSPITAL',
  SIGN_PHARMACY: 'PHARMACY', SIGN_OFFICES: 'BANK', SIGN_PARK: 'EMERGENCY',
  SIGN_CHECKPOINT: 'MILITARY', SIGN_EVAC: 'EVAC'
};

/* ============================================================================ */
export function buildCity (G, group) {
  const rng = new Rng(0x5EEDC17);
  const batch = new GeoBatch(32, findSigns(G));
  const phys = G.physics;
  const B = LEVEL.bounds;
  const dynamic = [];

  const addBox = (x, y, z, hx, hy, hz, o) => {
    if (!phys) return;
    const oo = o || {};
    phys.addBox({
      x: x, y: y, z: z, hx: hx, hy: hy, hz: hz,
      yaw: oo.yaw || 0, mat: oo.mat || 'concrete',
      climb: !!oo.climb, see: oo.see !== false, nav: oo.nav !== false, tag: oo.tag || null
    });
  };

  /* ====================================================================== */
  /* 1. GROUND                                                             */
  /* ====================================================================== */
  function buildGround () {
    const step = GSTEP;
    /* safety net: one dark asphalt slab 0.12 m under the lowest street level,
       spanning the whole city, so a stray ray can never fall through a seam. */
    {
      const cx = (B.x0 + B.x1) * 0.5, cz = (B.z0 + B.z1) * 0.5;
      const hx = (B.x1 - B.x0) * 0.5 + 2, hz = (B.z1 - B.z0) * 0.5 + 2;
      batch.box(L.asphalt, cx, -0.18, cz, hx, 0.06, hz, { color: [0.16, 0.16, 0.17], grime: 0.2 });
      if (phys) addBox(cx, -0.18, cz, hx, 0.06, hz, { mat: 'asphalt', climb: true, see: false });
    }
    for (let z = B.z0; z < B.z1 - 0.01; z += step) {
      for (let x = B.x0; x < B.x1 - 0.01; x += step) {
        const cx = x + step * 0.5, cz = z + step * 0.5;
        const n = fbm(cx * 0.11, cz * 0.11, 3);
        const layer = groundLayer(cx, cz, n);
        const grime = 0.10 + 0.25 * fbm(cx * 0.3, cz * 0.3, 2);
        /* lattice-aligned corners; interior vertices come from the same global
           height function on the same global subdivision as the neighbour. */
        const x0 = gSnap(x), x1 = gSnap(x + step);
        const z0 = gSnap(z), z1 = gSnap(z + step);
        for (let sz = 0; sz < GSUB; sz++) {
          const za = z0 + sz * GSTEP_S, zb = z0 + (sz + 1) * GSTEP_S;
          for (let sx = 0; sx < GSUB; sx++) {
            const xa = x0 + sx * GSTEP_S, xb = x0 + (sx + 1) * GSTEP_S;
            const h00 = groundH(xa, za), h10 = groundH(xb, za);
            const h11 = groundH(xb, zb), h01 = groundH(xa, zb);
            batch.quad(layer, [xa, h00, za], [xb, h10, za], [xb, h11, zb], [xa, h01, zb], { grime: grime, n: [0, 1, 0] });
          }
        }
      }
    }
  }

  /* ====================================================================== */
  /* 2. SIDEWALKS, KERBS, GUTTERS, ALLEYS, INTERIOR FLOORS                 */
  /* ====================================================================== */
  function kerbRun (x0, z0, x1, z1, side) {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) return;
    const ux = dx / len, uz = dz / len;
    const n = Math.max(1, Math.round(len / 1.0));
    const seg = len / n;
    const yaw = Math.atan2(ux, uz);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * seg;
      const px = x0 + ux * t, pz = z0 + uz * t;
      const broken = rng.chance(0.06);
      const h = broken ? 0.10 : 0.15 + rng.range(-0.008, 0.008);
      batch.box(L.stone, px, h * 0.5, pz, 0.075, h * 0.5, seg * 0.5 - 0.012,
        { yaw: yaw, bevel: 0.022, color: [0.86, 0.84, 0.80], grime: 0.18 + (broken ? 0.3 : 0) });
      if (rng.chance(0.05)) {
        batch.box(L.concrete, px, 0.035, pz, 0.075, 0.035, seg * 0.5,
          { yaw: yaw, bevel: 0.02, color: [0.7, 0.68, 0.64], grime: 0.3 });
      }
      if (phys && !broken) addBox(px, h * 0.5, pz, 0.075, h * 0.5, seg * 0.5, { yaw: yaw, mat: 'concrete', climb: true });
    }
    /* gutter strip */
    let nx = 0, nz = 0;
    if (side === 'n') nz = -1; else if (side === 's') nz = 1; else if (side === 'e') nx = 1; else nx = -1;
    const gx = (x0 + x1) * 0.5 + nx * 0.22, gz = (z0 + z1) * 0.5 + nz * 0.22;
    batch.box(L.asphalt_broken, gx, 0.006, gz,
      Math.abs(ux) > 0.5 ? len * 0.5 : 0.22, 0.006, Math.abs(uz) > 0.5 ? len * 0.5 : 0.22,
      { yaw: yaw, color: [0.7, 0.7, 0.72], grime: 0.45 });
  }

  function sidewalkRect (x0, z0, x1, z1, kerbSide) {
    const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
    const hx = (x1 - x0) * 0.5, hz = (z1 - z0) * 0.5;
    batch.box(L.sidewalk, cx, 0.075, cz, hx, 0.075, hz, { bevel: 0.02, color: [0.92, 0.90, 0.86], grime: 0.16 });
    if (phys) addBox(cx, 0.075, cz, hx, 0.075, hz, { mat: 'concrete', climb: true });
    if (kerbSide === 'w') kerbRun(x0, z0, x0, z1, 'w');
    else if (kerbSide === 'e') kerbRun(x1, z0, x1, z1, 'e');
    else if (kerbSide === 'n') kerbRun(x0, z0, x1, z0, 'n');
    else if (kerbSide === 's') kerbRun(x0, z1, x1, z1, 's');
  }

  function buildSidewalks () {
    sidewalkRect(7, -30, 10.5, 84, 'w');
    sidewalkRect(-10.5, -30, -7, 84, 'e');
    sidewalkRect(-62, 6, 62, 8.5, 's');
    sidewalkRect(-62, 19.5, 62, 22, 'n');
    const alleys = [[-43, 22, -38, 80], [-43, 48, -10.5, 52]];
    for (const a of alleys) {
      const cx = (a[0] + a[2]) * 0.5, cz = (a[1] + a[3]) * 0.5;
      batch.box(L.concrete, cx, 0.025, cz, (a[2] - a[0]) * 0.5, 0.025, (a[3] - a[1]) * 0.5,
        { bevel: 0.015, color: [0.8, 0.78, 0.74], grime: 0.3 });
    }
    for (const f of LEVEL.floors) {
      const cx = (f.x0 + f.x1) * 0.5, cz = (f.z0 + f.z1) * 0.5;
      const lay = f.mat === 'tile' ? L.floor_vinyl : L.concrete;
      batch.box(lay, cx, f.y - 0.05, cz, (f.x1 - f.x0) * 0.5, 0.05, (f.z1 - f.z0) * 0.5,
        { bevel: 0.01, color: [0.9, 0.9, 0.88], grime: 0.12 });
    }
    const manholes = [[0, 70], [0, 44], [0, 18], [0, -8], [3, -34], [-3, -52], [-30, 14], [26, 14], [-20, -40], [20, -60]];
    for (const m of manholes) {
      batch.cyl(L.steel, [m[0], 0.012, m[1]], [m[0], 0.03, m[1]], 0.42, 0.42, 14, { caps: true, color: [0.42, 0.42, 0.44], grime: 0.4 });
      batch.cyl(L.steel, [m[0], 0.03, m[1]], [m[0], 0.036, m[1]], 0.34, 0.34, 14, { caps: true, color: [0.3, 0.3, 0.32], grime: 0.5 });
    }
    for (let i = 0; i < 26; i++) {
      const z = 78 - i * 4.4;
      const side = (i % 2) ? 1 : -1;
      const x = side * 6.7;
      batch.box(L.steel, x, 0.012, z, 0.32, 0.012, 0.22, { bevel: 0.01, color: [0.3, 0.3, 0.32], grime: 0.5 });
      for (let s = 0; s < 4; s++) batch.box(L.steel, x - 0.24 + s * 0.16, 0.026, z, 0.03, 0.008, 0.20, { color: [0.18, 0.18, 0.2] });
    }
    const pots = [[-3, 62], [4, 38], [-1, 22], [2, -4], [-4, -16], [1, -44], [-2, -66], [5, 52]];
    for (const p of pots) {
      const r = rng.range(0.5, 1.1);
      batch.cyl(L.asphalt_broken, [p[0], 0.004, p[1]], [p[0], 0.012, p[1]], r, r * 0.8, 10, { caps: true, color: [0.55, 0.53, 0.5], grime: 0.6 });
      const n = 5 + Math.floor(rng.range(0, 6));
      for (let i = 0; i < n; i++) {
        const a = rng.range(0, TAU), d = rng.range(0, r);
        const s = rng.range(0.06, 0.18);
        batch.box(L.rubble, p[0] + Math.cos(a) * d, s * 0.3, p[1] + Math.sin(a) * d, s * 0.5, s * 0.3, s * 0.5,
          { yaw: rng.range(0, TAU), bevel: 0.02, color: [0.6, 0.58, 0.54], grime: 0.4 });
      }
    }
  }

  /* ====================================================================== */
  /* 3. PLAZA                                                              */
  /* ====================================================================== */
  function buildPlaza () {
    const planters = [
      [-34, -36, 6, 3], [34, -36, 6, 3], [-34, -74, 6, 3], [34, -74, 6, 3],
      [-20, -82, 8, 3], [20, -82, 8, 3], [-38, -55, 3, 8], [38, -55, 3, 8]
    ];
    for (const p of planters) {
      const x = p[0], z = p[1], w = p[2], d = p[3];
      const h = 0.45;
      batch.box(L.stone, x, h * 0.5, z, w * 0.5, h * 0.5, d * 0.5, { bevel: 0.04, color: [0.82, 0.80, 0.76], grime: 0.25 });
      batch.box(L.soil, x, h - 0.06, z, w * 0.5 - 0.18, 0.06, d * 0.5 - 0.18, { bevel: 0.02, color: [0.55, 0.48, 0.38], grime: 0.4 });
      if (phys) addBox(x, h * 0.5, z, w * 0.5, h * 0.5, d * 0.5, { mat: 'concrete', climb: true });
      const n = 6 + Math.floor(rng.range(0, 8));
      for (let i = 0; i < n; i++) {
        const wx = x + rng.range(-w * 0.4, w * 0.4), wz = z + rng.range(-d * 0.4, d * 0.4);
        const s = rng.range(0.15, 0.4);
        batch.box(L.soil, wx, h + s * 0.4, wz, s * 0.3, s * 0.4, s * 0.3, { yaw: rng.range(0, TAU), bevel: 0.02, color: [0.4, 0.5, 0.28], grime: 0.3 });
      }
    }
    /* dry fountain / monument at the plaza's west edge, out of the arena */
    const fx = -30, fz = -58;
    batch.box(L.stone, fx, 0.25, fz, 4.2, 0.25, 4.2, { bevel: 0.05, color: [0.84, 0.82, 0.78], grime: 0.2 });
    batch.box(L.stone, fx, 0.65, fz, 3.4, 0.40, 3.4, { bevel: 0.05, color: [0.80, 0.78, 0.74], grime: 0.25 });
    batch.box(L.stone, fx, 1.15, fz, 2.4, 0.50, 2.4, { bevel: 0.05, color: [0.78, 0.76, 0.72], grime: 0.3 });
    batch.cyl(L.stone, [fx, 1.40, fz], [fx, 1.55, fz], 2.0, 2.0, 20, { caps: true, color: [0.72, 0.70, 0.66], grime: 0.35 });
    batch.cyl(L.concrete, [fx, 1.55, fz], [fx, 1.56, fz], 1.75, 1.75, 20, { caps: true, color: [0.35, 0.34, 0.32], grime: 0.6 });
    batch.box(L.stone, fx, 1.9, fz, 0.7, 0.35, 0.7, { bevel: 0.04, color: [0.8, 0.78, 0.74], grime: 0.35 });
    batch.cyl(L.stone, [fx, 2.25, fz], [fx, 3.1, fz], 0.32, 0.22, 8, { caps: true, color: [0.78, 0.76, 0.72], grime: 0.4 });
    if (phys) {
      addBox(fx, 0.25, fz, 4.2, 0.25, 4.2, { mat: 'concrete', climb: true });
      addBox(fx, 0.85, fz, 3.4, 0.40, 3.4, { mat: 'concrete', climb: true });
      addBox(fx, 1.4, fz, 2.4, 0.50, 2.4, { mat: 'concrete', climb: true });
    }
    /* 6 broken columns / planters as cover at radius 14-20 from (0,-58) */
    const cols = [[14, -58, 0.9], [-14, -58, 0.9], [0, -44, 0.9], [0, -72, 0.9], [10, -48, 0.8], [-10, -68, 0.8]];
    for (const c of cols) {
      const x = c[0], z = c[1], r = c[2];
      const h = rng.range(0.7, 1.5);
      batch.cyl(L.stone, [x, 0, z], [x, h, z], r, r * 0.92, 12, { caps: true, color: [0.8, 0.78, 0.74], grime: 0.3 });
      batch.cyl(L.stone, [x, h, z], [x, h + 0.12, z], r * 1.12, r * 1.12, 12, { caps: true, color: [0.84, 0.82, 0.78], grime: 0.25 });
      for (let i = 0; i < 4; i++) {
        const a = rng.range(0, TAU), d = rng.range(0, r);
        const s = rng.range(0.1, 0.25);
        batch.box(L.rubble, x + Math.cos(a) * d, h + s * 0.3, z + Math.sin(a) * d, s * 0.5, s * 0.3, s * 0.5,
          { yaw: rng.range(0, TAU), bevel: 0.02, color: [0.7, 0.68, 0.64], grime: 0.4 });
      }
      if (phys) addBox(x, h * 0.5, z, r, h * 0.5, r, { mat: 'concrete', climb: true });
    }
    batch.cyl(L.stone, [0, 0.0, -60], [0, 0.06, -60], 7.4, 7.4, 28, { caps: false, color: [0.7, 0.68, 0.64], grime: 0.3 });
  }

  /* ====================================================================== */
  /* 4. BUILDINGS                                                          */
  /* ====================================================================== */
  function buildBuildings () {
    for (const b of LEVEL.buildings) {
      const base = b.y0 | 0;
      const floors = b.floors | 0;
      const FH = b.floorH || 3.2;
      const top = base + (floors > 0 ? floors * FH : 0.3);
      const cx = (b.x0 + b.x1) * 0.5, cz = (b.z0 + b.z1) * 0.5;
      const hx = (b.x1 - b.x0) * 0.5, hz = (b.z1 - b.z0) * 0.5;
      const sides = ['N', 'S', 'E', 'W'];
      for (let i = 0; i < sides.length; i++) buildFacade(batch, b, sides[i], rng);
      if (phys && top > base + 0.05) addBox(cx, (base + top) * 0.5, cz, hx, (top - base) * 0.5, hz, { mat: 'concrete', tag: b.id });
      if (phys) addBox(cx, top - 0.15, cz, hx, 0.15, hz, { mat: 'concrete', climb: true, tag: b.id + '_roof' });
    }
  }

  /* ====================================================================== */
  /* 5. SKYLINE — tiered towers with window grids, setbacks, roof plant     */
  /* ====================================================================== */
  function buildSkyline () {
    for (const t of LEVEL.skyline) {
      const seed = hash2i(t.x | 0, t.z | 0);
      const tint = [0.24 + seed * 0.22, 0.25 + seed * 0.20, 0.28 + seed * 0.18];
      const tiers = seed > 0.72 ? 3 : seed > 0.38 ? 2 : 1;
      /* split the height into tiers */
      const hs = [];
      let rem = t.h;
      for (let i = 0; i < tiers; i++) {
        if (i === tiers - 1) { hs.push(Math.max(2, rem)); break; }
        const f = 0.42 + hash2i(i * 13 + (t.x | 0), (t.z | 0)) * 0.26;
        const th = t.h * f;
        hs.push(th); rem -= th;
      }
      let y = 0, w = t.w, d = t.d;
      for (let i = 0; i < tiers; i++) {
        const th = hs[i];
        batch.box(L.concrete_panel, t.x, y + th * 0.5, t.z, w * 0.5, th * 0.5, d * 0.5,
          { bevel: 0.35, color: tint, grime: 0.35 });
        addTowerWindows(t.x, t.z, w, d, y, th, seed * 97 + i);
        if (i < tiers - 1) {
          batch.box(L.concrete, t.x, y + th + 0.18, t.z, w * 0.5 + 0.3, 0.18, d * 0.5 + 0.3,
            { bevel: 0.06, color: [0.38, 0.38, 0.40], grime: 0.4 });
        }
        y += th; w *= 0.70; d *= 0.70;
      }
      /* roof plant */
      const rw = Math.max(1.2, t.w * 0.22), rd = Math.max(1.2, t.d * 0.22);
      batch.box(L.metal_paint, t.x + t.w * 0.14, y + 0.7, t.z - t.d * 0.12, rw * 0.5, 0.7, rd * 0.5,
        { bevel: 0.06, color: [0.44, 0.44, 0.46], grime: 0.4 });
      batch.box(L.metal_paint, t.x - t.w * 0.18, y + 0.45, t.z + t.d * 0.16, rw * 0.35, 0.45, rd * 0.35,
        { bevel: 0.05, color: [0.36, 0.37, 0.38], grime: 0.45 });
      batch.cyl(L.steel, [t.x - t.w * 0.22, y, t.z + t.d * 0.22], [t.x - t.w * 0.22, y + 3.6, t.z + t.d * 0.22],
        0.06, 0.035, 5, { caps: false, color: [0.40, 0.40, 0.42] });
      for (let k = 0; k < 3; k++) {
        const yy = y + 1.4 + k * 0.8;
        batch.cyl(L.steel, [t.x - t.w * 0.22 - 0.5, yy, t.z + t.d * 0.22], [t.x - t.w * 0.22 + 0.5, yy, t.z + t.d * 0.22],
          0.02, 0.02, 4, { caps: false, color: [0.40, 0.40, 0.42] });
      }
      if (t.broken) {
        batch.box(L.rubble, t.x, y + 0.55, t.z, t.w * 0.34, 0.55, t.d * 0.34,
          { yaw: 0.3, bevel: 0.3, color: [0.40, 0.38, 0.36], grime: 0.5 });
        for (let k = 0; k < 6; k++) {
          const a = hash2i(k * 7 + (t.x | 0), (t.z | 0)) * TAU;
          const rx = t.x + Math.cos(a) * t.w * 0.22, rz = t.z + Math.sin(a) * t.d * 0.22;
          batch.cyl(L.metal_paint, [rx, y, rz], [rx + 0.3, y + 0.7 + hash2i(k, 3) * 1.3, rz + 0.2],
            0.02, 0.02, 4, { caps: false, color: [0.45, 0.30, 0.20] });
        }
      }
    }
  }

  /* window grid on the four faces of a skyline tier (batch.window quads) */
  function addTowerWindows (cx, cz, w, d, y0, h, seed) {
    const rows = clamp(Math.floor(h / 3.4), 3, 10);
    const rh = h / rows;
    const faces = [
      { n: [0, 0, 1], len: w, ax: 0, fixed: cz + d * 0.5 + 0.04 },
      { n: [0, 0, -1], len: w, ax: 0, fixed: cz - d * 0.5 - 0.04 },
      { n: [1, 0, 0], len: d, ax: 1, fixed: cx + w * 0.5 + 0.04 },
      { n: [-1, 0, 0], len: d, ax: 1, fixed: cx - w * 0.5 - 0.04 }
    ];
    for (let fi = 0; fi < 4; fi++) {
      const f = faces[fi];
      const cols = clamp(Math.floor(f.len / 2.8), 2, 8);
      const cw = f.len / cols;
      for (let r = 0; r < rows; r++) {
        const wy = y0 + r * rh + rh * 0.5;
        for (let c = 0; c < cols; c++) {
          const s = hash2i(r * 31 + c * 7 + (seed | 0), (cx * 3 + cz) | 0);
          if (s < 0.16) continue;
          const u = -f.len * 0.5 + (c + 0.5) * cw;
          const ww = cw * 0.62, wh = rh * 0.55;
          let a, b, cc, dd;
          if (f.ax === 0) {
            const x = cx + u;
            a = [x - ww * 0.5, wy - wh * 0.5, f.fixed];
            b = [x + ww * 0.5, wy - wh * 0.5, f.fixed];
            cc = [x + ww * 0.5, wy + wh * 0.5, f.fixed];
            dd = [x - ww * 0.5, wy + wh * 0.5, f.fixed];
          } else {
            const z = cz + u;
            a = [f.fixed, wy - wh * 0.5, z - ww * 0.5];
            b = [f.fixed, wy - wh * 0.5, z + ww * 0.5];
            cc = [f.fixed, wy + wh * 0.5, z + ww * 0.5];
            dd = [f.fixed, wy + wh * 0.5, z - ww * 0.5];
          }
          /* winding must face outward: batch.window derives the normal from it */
          const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          const e2 = [cc[0] - a[0], cc[1] - a[1], cc[2] - a[2]];
          const gn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          if (gn[0] * f.n[0] + gn[1] * f.n[1] + gn[2] * f.n[2] < 0) { const tmp = b; b = dd; dd = tmp; }
          batch.window('office', a, b, cc, dd, s);
        }
      }
    }
  }

  /* ====================================================================== */
  /* 6. COLLAPSED OVERPASS + BOUNDARY BLOCKERS                             */
  /* ====================================================================== */
  function buildOverpass () {
    const deckY = 9.0;
    const slabs = [
      [-11, 82.5, 4.0, 3.0, 0.0], [-6.5, 82.5, 4.0, 3.0, 0.06], [-2, 82.5, 4.0, 3.0, -0.04],
      [2.5, 82.5, 4.0, 3.0, 0.03], [7, 82.5, 4.0, 3.0, -0.05], [11, 82.5, 3.0, 3.0, 0.08]
    ];
    for (const s of slabs) {
      batch.box(L.concrete, s[0], deckY, s[1], s[2] * 0.5, 0.45, s[3] * 0.5,
        { yaw: s[4], bevel: 0.06, color: [0.78, 0.76, 0.72], grime: 0.35 });
      batch.box(L.concrete, s[0], deckY + 0.75, s[1] - s[3] * 0.5 + 0.15, s[2] * 0.5, 0.35, 0.15,
        { yaw: s[4], bevel: 0.03, color: [0.74, 0.72, 0.68], grime: 0.4 });
      for (let r = 0; r < 4; r++) {
        const rx = s[0] + s[2] * 0.5 - 0.1;
        const rz = s[1] - s[3] * 0.4 + r * s[3] * 0.26;
        batch.cyl(L.metal_paint, [rx, deckY, rz], [rx + rng.range(0.3, 0.9), deckY + rng.range(-0.2, 0.3), rz + rng.range(-0.2, 0.2)],
          0.018, 0.018, 4, { caps: false, color: [0.45, 0.3, 0.2] });
      }
    }
    for (const c of [[-9, 82.5], [-3, 82.5], [3, 82.5], [9, 82.5]]) {
      batch.cyl(L.concrete, [c[0], 0, c[1]], [c[0], deckY - 0.45, c[1]], 0.75, 0.7, 10, { caps: true, color: [0.76, 0.74, 0.70], grime: 0.4 });
      if (phys) addBox(c[0], (deckY - 0.45) * 0.5, c[1], 0.75, (deckY - 0.45) * 0.5, 0.75, { mat: 'concrete' });
    }
    batch.box(L.concrete, -1.5, 1.2, 79.5, 3.2, 0.5, 2.2, { yaw: 0.4, bevel: 0.08, color: [0.72, 0.70, 0.66], grime: 0.5 });
    batch.box(L.rubble, -1.5, 0.4, 79.5, 3.6, 0.4, 2.6, { yaw: 0.4, bevel: 0.1, color: [0.6, 0.58, 0.54], grime: 0.5 });
    if (phys) {
      addBox(-1.5, 1.2, 79.5, 3.2, 0.5, 2.2, { yaw: 0.4, mat: 'concrete', climb: true });
      addBox(0, deckY, 82.5, 13, 0.45, 1.5, { mat: 'concrete' });
    }
    for (let i = 0; i < 26; i++) {
      const x = -14 + i * 1.1 + rng.range(-0.3, 0.3);
      const h = rng.range(1.0, 3.2);
      const s = rng.range(0.8, 1.8);
      batch.box(L.rubble, x, h * 0.5, 83.5 + rng.range(-0.6, 0.6), s * 0.5, h * 0.5, s * 0.5,
        { yaw: rng.range(0, TAU), bevel: 0.12, color: [0.62, 0.60, 0.56], grime: 0.5 });
    }
    if (phys) addBox(0, 1.5, 83.5, 15, 1.5, 1.5, { mat: 'concrete' });
  }

  function buildBoundary () {
    const edges = [
      { x: -61, z: 0, axis: 'z' }, { x: 61, z: 0, axis: 'z' }, { x: 0, z: -85, axis: 'x' }
    ];
    for (const e of edges) {
      const total = e.axis === 'z' ? 170 : 124;
      const n = Math.floor(total / 6);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const x = e.axis === 'z' ? e.x : -62 + t * 124;
        const z = e.axis === 'z' ? -85 + t * 170 : e.z;
        const r = rng.next();
        if (r < 0.45) {
          const h = 2.6, w = 2.4, d = 6.0;
          const yaw = e.axis === 'z' ? 0 : PI * 0.5;
          const col = rng.chance(0.5) ? [0.42, 0.30, 0.24] : [0.28, 0.34, 0.40];
          batch.box(L.corrugated, x, h * 0.5, z, (e.axis === 'z' ? w : d) * 0.5, h * 0.5, (e.axis === 'z' ? d : w) * 0.5,
            { yaw: yaw, bevel: 0.04, color: col, grime: 0.45 });
          if (rng.chance(0.5)) batch.box(L.corrugated, x, h + h * 0.5, z, (e.axis === 'z' ? w : d) * 0.5, h * 0.5, (e.axis === 'z' ? d : w) * 0.5,
            { yaw: yaw + 0.05, bevel: 0.04, color: [0.36, 0.38, 0.30], grime: 0.5 });
          if (phys) addBox(x, h, z, (e.axis === 'z' ? w : d) * 0.5, h, (e.axis === 'z' ? d : w) * 0.5, { yaw: yaw, mat: 'metal' });
        } else if (r < 0.8) {
          const s = rng.range(1.5, 3.0);
          batch.box(L.rubble, x, s * 0.4, z, s * 0.6, s * 0.4, s * 0.6, { yaw: rng.range(0, TAU), bevel: 0.2, color: [0.6, 0.58, 0.54], grime: 0.5 });
          if (phys) addBox(x, s * 0.4, z, s * 0.6, s * 0.4, s * 0.6, { mat: 'concrete', climb: true });
        } else {
          const h = 2.4;
          const w = e.axis === 'z' ? 0.1 : 6.0, d = e.axis === 'z' ? 6.0 : 0.1;
          batch.box(L.steel, x, h * 0.5, z, w * 0.5, h * 0.5, d * 0.5, { bevel: 0.01, color: [0.4, 0.4, 0.42], grime: 0.4 });
          for (let p = 0; p < 4; p++) {
            const t2 = (p + 0.5) / 4;
            const px = e.axis === 'z' ? x : -62 + t2 * 124;
            const pz = e.axis === 'z' ? -85 + t2 * 170 : z;
            batch.box(L.steel, px, h * 0.5, pz, 0.06, h * 0.5, 0.06, { color: [0.35, 0.35, 0.37] });
          }
          if (phys) addBox(x, h * 0.5, z, w * 0.5, h * 0.5, d * 0.5, { mat: 'metal', see: false });
        }
      }
    }
  }

  /* ====================================================================== */
  /* 7. OUTDOOR FURNITURE (LEVEL.furniture)                                */
  /* ====================================================================== */
  function furniture (f) {
    const x = f.x, z = f.z, yaw = f.yaw || 0;
    const w = f.w || 1, d = f.d || 1, h = f.h || 1;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const W = (lx, ly, lz) => [x + cs * lx + sn * lz, ly, z - sn * lx + cs * lz];
    const box = (layer, lx, ly, lz, hx, hy, hz, o) => {
      const oo = o || {};
      oo.yaw = yaw + (oo.yaw || 0);
      const p = W(lx, ly, lz);
      batch.box(layer, p[0], p[1], p[2], hx, hy, hz, oo);
    };
    const coll = (ly, hy, mat, climb, tag) => {
      if (!phys) return;
      addBox(x, ly, z, w * 0.5, hy, d * 0.5, { yaw: yaw, mat: mat || 'concrete', climb: !!climb, tag: tag || null });
    };

    switch (f.kind) {
      case 'container': {
        box(L.corrugated, 0, h * 0.5, 0, w * 0.5, h * 0.5, d * 0.5, { bevel: 0.05, color: [0.40, 0.30, 0.24], grime: 0.45 });
        const n = Math.floor(w / 0.28);
        for (let i = 0; i < n; i++) {
          const lx = -w * 0.5 + 0.14 + i * 0.28;
          box(L.corrugated, lx, h * 0.5, d * 0.5 + 0.02, 0.05, h * 0.5 - 0.1, 0.02, { color: [0.34, 0.25, 0.20], grime: 0.5 });
          box(L.corrugated, lx, h * 0.5, -d * 0.5 - 0.02, 0.05, h * 0.5 - 0.1, 0.02, { color: [0.34, 0.25, 0.20], grime: 0.5 });
        }
        box(L.corrugated, w * 0.5 + 0.02, h * 0.5, 0, 0.02, h * 0.5 - 0.1, d * 0.5 - 0.1, { color: [0.36, 0.27, 0.22], grime: 0.5 });
        box(L.steel, w * 0.5 + 0.05, h * 0.5, 0, 0.03, 0.04, 0.04, { color: [0.3, 0.3, 0.3] });
        coll(h * 0.5, h * 0.5, 'metal', true, 'container');
        break;
      }
      case 'watchtower': {
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          box(L.steel, sx * w * 0.42, h * 0.5, sz * d * 0.42, 0.09, h * 0.5, 0.09, { bevel: 0.01, color: [0.42, 0.40, 0.36], grime: 0.4 });
        }
        for (let i = 0; i < 4; i++) {
          const y = 1.0 + i * (h - 2.0) / 4;
          box(L.steel, 0, y, d * 0.42, w * 0.42, 0.04, 0.04, { color: [0.38, 0.36, 0.33] });
          box(L.steel, w * 0.42, y, 0, 0.04, 0.04, d * 0.42, { color: [0.38, 0.36, 0.33] });
        }
        box(L.wood, 0, h - 0.15, 0, w * 0.5, 0.15, d * 0.5, { bevel: 0.02, color: [0.55, 0.48, 0.38], grime: 0.4 });
        box(L.corrugated, 0, h + 1.0, 0, w * 0.46, 1.0, d * 0.46, { bevel: 0.03, color: [0.36, 0.38, 0.32], grime: 0.4 });
        box(L.metal_paint, 0, h + 2.1, 0, w * 0.55, 0.10, d * 0.55, { bevel: 0.03, color: [0.3, 0.32, 0.28], grime: 0.4 });
        for (const s of [-1, 1]) {
          box(L.steel, 0, h + 0.55, s * d * 0.5, w * 0.5, 0.03, 0.03, { color: [0.4, 0.38, 0.35] });
          box(L.steel, s * w * 0.5, h + 0.55, 0, 0.03, 0.03, d * 0.5, { color: [0.4, 0.38, 0.35] });
        }
        for (let i = 0; i < 12; i++) box(L.steel, -w * 0.5 - 0.05, 0.4 + i * 0.6, 0, 0.03, 0.03, 0.25, { color: [0.4, 0.38, 0.35] });
        coll(h * 0.5, h * 0.5, 'metal', true, 'watchtower');
        break;
      }
      case 'floodlight': {
        box(L.steel, 0, h * 0.5, 0, 0.10, h * 0.5, 0.10, { bevel: 0.01, color: [0.45, 0.44, 0.42], grime: 0.4 });
        box(L.concrete, 0, 0.25, 0, 0.5, 0.25, 0.5, { bevel: 0.04, color: [0.7, 0.68, 0.64], grime: 0.4 });
        box(L.metal_paint, 0, h, 0, 0.55, 0.22, 0.35, { bevel: 0.03, color: [0.35, 0.35, 0.36], grime: 0.3 });
        box(L.steel, 0, h - 0.02, 0.36, 0.48, 0.16, 0.02, { color: [0.9, 0.88, 0.8] });
        box(L.steel, 0, h - 0.3, 0, 0.06, 0.3, 0.06, { color: [0.4, 0.4, 0.4] });
        coll(0.25, 0.25, 'concrete', true, 'floodlight');
        break;
      }
      case 'tent': case 'tentsmall': {
        const hh = h;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          box(L.steel, sx * w * 0.48, hh * 0.5, sz * d * 0.48, 0.04, hh * 0.5, 0.04, { color: [0.5, 0.5, 0.5] });
        }
        const roofY = hh, ridgeY = hh + 0.55;
        const dh = ridgeY - roofY, hd = d * 0.5;
        /* outward world-space normals: two roof slopes + three walls (fabric is
           two-sided thin geometry, so each panel also emits its back face) */
        const nR1 = [-sn * dh, hd, -cs * dh];
        const nR2 = [sn * dh, hd, cs * dh];
        const nW = [-cs, 0, sn];
        const nE = [cs, 0, -sn];
        const nB = [-sn, 0, -cs];
        batch.quad(L.fabric, W(-w * 0.5, roofY, -d * 0.5), W(w * 0.5, roofY, -d * 0.5), W(w * 0.5, ridgeY, 0), W(-w * 0.5, ridgeY, 0), { color: [0.62, 0.60, 0.50], grime: 0.3, n: nR1, twoSided: true });
        batch.quad(L.fabric, W(-w * 0.5, ridgeY, 0), W(w * 0.5, ridgeY, 0), W(w * 0.5, roofY, d * 0.5), W(-w * 0.5, roofY, d * 0.5), { color: [0.58, 0.56, 0.46], grime: 0.3, n: nR2, twoSided: true });
        batch.quad(L.fabric, W(-w * 0.5, 0, -d * 0.5), W(-w * 0.5, 0, d * 0.5), W(-w * 0.5, roofY, d * 0.5), W(-w * 0.5, roofY, -d * 0.5), { color: [0.55, 0.53, 0.44], grime: 0.35, n: nW, twoSided: true });
        batch.quad(L.fabric, W(w * 0.5, 0, -d * 0.5), W(w * 0.5, 0, d * 0.5), W(w * 0.5, roofY, d * 0.5), W(w * 0.5, roofY, -d * 0.5), { color: [0.55, 0.53, 0.44], grime: 0.35, n: nE, twoSided: true });
        batch.quad(L.fabric, W(-w * 0.5, 0, -d * 0.5), W(w * 0.5, 0, -d * 0.5), W(w * 0.5, roofY, -d * 0.5), W(-w * 0.5, roofY, -d * 0.5), { color: [0.52, 0.50, 0.42], grime: 0.35, n: nB, twoSided: true });
        if (f.kind === 'tent') {
          for (const sx of [-1, 1]) {
            box(L.metal_paint, sx * 1.2, 0.55, 0, 0.45, 0.10, 1.0, { bevel: 0.02, color: [0.7, 0.7, 0.68], grime: 0.3 });
            box(L.fabric, sx * 1.2, 0.68, 0, 0.42, 0.06, 0.95, { color: [0.75, 0.74, 0.68], grime: 0.3 });
          }
        }
        coll(0.1, 0.1, 'fabric', true, 'tent');
        break;
      }
      case 'hesco': {
        box(L.soil, 0, h * 0.5, 0, w * 0.5 - 0.05, h * 0.5 - 0.05, d * 0.5 - 0.05, { bevel: 0.06, color: [0.62, 0.56, 0.44], grime: 0.4 });
        for (const sy of [0, h]) {
          box(L.steel, 0, sy, d * 0.5, w * 0.5, 0.03, 0.03, { color: [0.45, 0.45, 0.45] });
          box(L.steel, 0, sy, -d * 0.5, w * 0.5, 0.03, 0.03, { color: [0.45, 0.45, 0.45] });
          box(L.steel, w * 0.5, sy, 0, 0.03, 0.03, d * 0.5, { color: [0.45, 0.45, 0.45] });
          box(L.steel, -w * 0.5, sy, 0, 0.03, 0.03, d * 0.5, { color: [0.45, 0.45, 0.45] });
        }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          box(L.steel, sx * w * 0.5, h * 0.5, sz * d * 0.5, 0.03, h * 0.5, 0.03, { color: [0.45, 0.45, 0.45] });
        }
        coll(h * 0.5, h * 0.5, 'concrete', true, 'hesco');
        break;
      }
      case 'fence': {
        const nPost = Math.max(2, Math.round(w / 2.5));
        for (let i = 0; i <= nPost; i++) {
          const lx = -w * 0.5 + i * w / nPost;
          box(L.steel, lx, h * 0.5, 0, 0.05, h * 0.5, 0.05, { color: [0.45, 0.45, 0.46], grime: 0.4 });
        }
        box(L.steel, 0, h * 0.5, 0, w * 0.5, h * 0.5 - 0.1, 0.012, { color: [0.30, 0.30, 0.32], grime: 0.5 });
        for (let i = 0; i < 3; i++) box(L.steel, 0, h + 0.1 + i * 0.12, 0, w * 0.5, 0.015, 0.015, { color: [0.4, 0.4, 0.4] });
        coll(h * 0.5, h * 0.5, 'metal', false, 'fence');
        break;
      }
      case 'scaffold': {
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          box(L.steel, sx * w * 0.45, h * 0.5, sz * d * 0.45, 0.05, h * 0.5, 0.05, { color: [0.5, 0.48, 0.42], grime: 0.4 });
        }
        const levels = Math.max(2, Math.floor(h / 1.8));
        for (let i = 0; i <= levels; i++) {
          const y = i * h / levels;
          for (const s of [-1, 1]) {
            box(L.steel, 0, y, s * d * 0.45, w * 0.45, 0.04, 0.04, { color: [0.5, 0.48, 0.42] });
            box(L.steel, s * w * 0.45, y, 0, 0.04, 0.04, d * 0.45, { color: [0.5, 0.48, 0.42] });
          }
          if (i > 0 && i < levels) box(L.wood, 0, y + 0.05, 0, w * 0.45, 0.05, d * 0.45, { bevel: 0.01, color: [0.55, 0.48, 0.38], grime: 0.4 });
        }
        batch.cyl(L.steel, W(-w * 0.45, 0, d * 0.45), W(w * 0.45, h, d * 0.45), 0.03, 0.03, 4, { caps: false, color: [0.5, 0.48, 0.42] });
        coll(h * 0.5, h * 0.5, 'metal', true, 'scaffold');
        break;
      }
      case 'ladder': {
        for (const s of [-1, 1]) box(L.steel, s * 0.25, h * 0.5, 0, 0.03, h * 0.5, 0.03, { color: [0.5, 0.48, 0.44], grime: 0.4 });
        const n = Math.floor(h / 0.3);
        for (let i = 0; i < n; i++) box(L.steel, 0, 0.2 + i * 0.3, 0, 0.25, 0.02, 0.02, { color: [0.5, 0.48, 0.44] });
        break;
      }
      case 'barricade': {
        box(L.wood, 0, h * 0.5, 0, w * 0.5, h * 0.5, 0.05, { bevel: 0.02, color: [0.7, 0.66, 0.58], grime: 0.3 });
        for (const s of [-1, 1]) {
          batch.cyl(L.wood, W(s * w * 0.4, 0, -0.35), W(s * w * 0.4, h, 0), 0.04, 0.04, 4, { caps: false, color: [0.6, 0.56, 0.48] });
          batch.cyl(L.wood, W(s * w * 0.4, 0, 0.35), W(s * w * 0.4, h, 0), 0.04, 0.04, 4, { caps: false, color: [0.6, 0.56, 0.48] });
        }
        for (let i = 0; i < 4; i++) {
          const lx = -w * 0.5 + i * w / 4 + w / 8;
          box(L.metal_paint, lx, h * 0.5, 0.06, w / 8, h * 0.5, 0.01, { yaw: 0.5, color: [0.75, 0.6, 0.1], grime: 0.3 });
        }
        coll(h * 0.5, h * 0.5, 'wood', true, 'barricade');
        break;
      }
      case 'rubble': {
        const n = 14 + Math.floor(rng.range(0, 10));
        for (let i = 0; i < n; i++) {
          const a = rng.range(0, TAU), d = Math.sqrt(rng.next()) * (f.r || w * 0.5);
          const s = rng.range(0.3, 1.1);
          const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
          const hh = rng.range(0.2, h);
          batch.box(L.rubble, px, hh * 0.5, pz, s * 0.5, hh * 0.5, s * 0.5,
            { yaw: rng.range(0, TAU), bevel: 0.08, color: [0.66, 0.64, 0.60], grime: 0.45 });
        }
        for (let i = 0; i < 6; i++) {
          const a = rng.range(0, TAU), d = rng.range(0, (f.r || w * 0.5) * 0.8);
          const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
          batch.cyl(L.metal_paint, [px, 0, pz], [px + rng.range(-0.4, 0.4), rng.range(0.4, 1.2), pz + rng.range(-0.4, 0.4)],
            0.015, 0.015, 4, { caps: false, color: [0.45, 0.3, 0.2] });
        }
        coll(h * 0.4, h * 0.4, 'concrete', true, 'rubble');
        break;
      }
      case 'jersey': {
        const hd = d * 0.5;
        box(L.concrete, 0, h * 0.15, 0, w * 0.5, h * 0.15, hd, { bevel: 0.03, color: [0.78, 0.76, 0.72], grime: 0.35 });
        box(L.concrete, 0, h * 0.45, 0, w * 0.5, h * 0.15, hd * 0.75, { bevel: 0.03, color: [0.76, 0.74, 0.70], grime: 0.35 });
        box(L.concrete, 0, h * 0.75, 0, w * 0.5, h * 0.15, hd * 0.45, { bevel: 0.03, color: [0.74, 0.72, 0.68], grime: 0.35 });
        box(L.metal_paint, 0, h * 0.55, hd * 0.76, w * 0.45, 0.06, 0.01, { color: [0.85, 0.7, 0.15], grime: 0.2 });
        coll(h * 0.5, h * 0.5, 'concrete', true, 'jersey');
        break;
      }
      case 'collapsed_overpass': {
        const segs = 5;
        for (let i = 0; i < segs; i++) {
          const t = (i + 0.5) / segs;
          const lx = -w * 0.5 + t * w;
          const drop = rng.range(-0.6, 0.6);
          box(L.concrete, lx, h + drop, 0, w / segs * 0.5, 0.5, d * 0.5, { yaw: rng.range(-0.05, 0.05), bevel: 0.08, color: [0.74, 0.72, 0.68], grime: 0.4 });
        }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          box(L.concrete, sx * w * 0.42, h * 0.5, sz * d * 0.4, 0.6, h * 0.5, 0.6, { bevel: 0.05, color: [0.72, 0.70, 0.66], grime: 0.4 });
        }
        coll(h * 0.5, h * 0.5, 'concrete', false, 'overpass');
        break;
      }
      case 'stretcher': {
        box(L.metal_paint, 0, h * 0.7, 0, w * 0.5, 0.05, d * 0.5, { bevel: 0.01, color: [0.6, 0.6, 0.6], grime: 0.3 });
        box(L.fabric, 0, h * 0.78, 0, w * 0.48, 0.06, d * 0.48, { color: [0.72, 0.72, 0.68], grime: 0.3 });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          box(L.steel, sx * w * 0.4, h * 0.35, sz * d * 0.4, 0.03, h * 0.35, 0.03, { color: [0.5, 0.5, 0.5] });
          batch.cyl(L.steel, W(sx * w * 0.4, 0.08, sz * d * 0.4), W(sx * w * 0.4, 0.08, sz * d * 0.4 + 0.06), 0.08, 0.08, 8, { caps: true, color: [0.2, 0.2, 0.2] });
        }
        coll(h * 0.5, h * 0.5, 'metal', true, 'stretcher');
        break;
      }
      case 'antenna': {
        box(L.steel, 0, h * 0.5, 0, 0.08, h * 0.5, 0.08, { color: [0.45, 0.44, 0.42], grime: 0.4 });
        for (let i = 0; i < 5; i++) {
          const y = h * (0.5 + i * 0.1);
          box(L.steel, 0, y, 0, 0.9, 0.02, 0.02, { color: [0.45, 0.44, 0.42] });
        }
        box(L.steel, 0, h, 0, 0.02, 0.6, 0.02, { color: [0.45, 0.44, 0.42] });
        break;
      }
      default: {
        box(L.concrete, 0, h * 0.5, 0, w * 0.5, h * 0.5, d * 0.5, { bevel: 0.04, color: [0.7, 0.68, 0.64], grime: 0.35 });
        coll(h * 0.5, h * 0.5, 'concrete', true, f.kind);
      }
    }
  }

  /* ====================================================================== */
  /* 8. STREET DETAILS                                                     */
  /* ====================================================================== */
  function buildCables () {
    for (const c of LEVEL.cables) {
      const n = 14;
      const path = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        path.push([lerp(c.ax, c.bx, t), lerp(c.ay, c.by, t) - Math.sin(t * PI) * c.sag, lerp(c.az, c.bz, t)]);
      }
      for (let i = 0; i < n; i++) {
        batch.cyl(L.metal_paint, path[i], path[i + 1], 0.035, 0.035, 4, { caps: false, color: [0.16, 0.16, 0.17], grime: 0.3 });
        batch.cyl(L.metal_paint, [path[i][0], path[i][1] - 0.35, path[i][2] + 0.2], [path[i + 1][0], path[i + 1][1] - 0.35, path[i + 1][2] + 0.2],
          0.025, 0.025, 4, { caps: false, color: [0.14, 0.14, 0.15], grime: 0.3 });
      }
    }
  }

  function buildTrafficLight () {
    const x = 0, z = 8.2, y = 5.4;
    const mastX = -8.5;
    batch.cyl(L.steel, [mastX, 0, z], [mastX, y + 0.6, z], 0.10, 0.08, 8, { caps: true, color: [0.35, 0.36, 0.38], grime: 0.4 });
    batch.cyl(L.steel, [mastX, y + 0.6, z], [x + 1.2, y + 0.6, z], 0.07, 0.07, 6, { caps: false, color: [0.35, 0.36, 0.38], grime: 0.4 });
    batch.cyl(L.steel, [x + 1.2, y + 0.6, z], [x + 1.2, y, z], 0.04, 0.04, 5, { caps: false, color: [0.3, 0.3, 0.32] });
    batch.box(L.metal_paint, x + 1.2, y - 0.45, z, 0.22, 0.55, 0.24, { bevel: 0.03, color: [0.18, 0.20, 0.18], grime: 0.3 });
    for (let i = 0; i < 3; i++) batch.box(L.metal_paint, x + 1.2, y - 0.15 - i * 0.32, z + 0.26, 0.20, 0.10, 0.10, { bevel: 0.02, color: [0.15, 0.17, 0.15] });
    const lensGeo = new THREE.CircleGeometry(0.11, 12);
    const cols = [0xff2222, 0xffaa00, 0x22ff44];
    const lenses = [];
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: cols[i], toneMapped: false, transparent: true, opacity: 0.15 });
      const m = new THREE.Mesh(lensGeo, mat);
      m.position.set(x + 1.2, y - 0.15 - i * 0.32, z + 0.245);
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      group.add(m);
      lenses.push(m);
    }
    dynamic.push({ lenses: lenses });
    batch.box(L.metal_paint, 8.5, 2.6, z, 0.18, 0.30, 0.16, { bevel: 0.02, color: [0.2, 0.22, 0.2] });
    batch.cyl(L.steel, [8.5, 0, z], [8.5, 2.4, z], 0.06, 0.06, 6, { caps: false, color: [0.35, 0.36, 0.38] });
  }

  function buildStreetFurniture () {
    for (let i = 0; i < 10; i++) {
      const x = -9 + i * 2.0;
      if (Math.abs(x) < 2.5) continue;
      batch.cyl(L.steel, [x, 0, -18], [x, 0.9, -18], 0.09, 0.09, 8, { caps: true, color: [0.45, 0.44, 0.40], grime: 0.4 });
      batch.cyl(L.metal_paint, [x, 0.9, -18], [x, 0.96, -18], 0.10, 0.10, 8, { caps: true, color: [0.75, 0.6, 0.15] });
    }
    /* bus stop shelter with cracked glass */
    const bx = 8.6, bz = 40;
    batch.box(L.concrete, bx, 0.08, bz, 1.6, 0.08, 3.0, { bevel: 0.03, color: [0.75, 0.73, 0.70], grime: 0.3 });
    for (const sz of [-1, 1]) {
      batch.box(L.steel, bx + 1.4, 1.3, bz + sz * 1.4, 0.05, 1.3, 0.05, { color: [0.4, 0.4, 0.42], grime: 0.4 });
      batch.box(L.steel, bx - 1.4, 1.3, bz + sz * 1.4, 0.05, 1.3, 0.05, { color: [0.4, 0.4, 0.42], grime: 0.4 });
    }
    batch.box(L.metal_paint, bx, 2.65, bz, 1.7, 0.08, 3.1, { bevel: 0.03, color: [0.3, 0.32, 0.34], grime: 0.4 });
    batch.box(L.steel, bx + 1.42, 1.35, bz, 0.02, 1.2, 2.8, { color: [0.35, 0.42, 0.46], grime: 0.2 });
    batch.box(L.steel, bx, 1.35, bz - 1.42, 2.8, 1.2, 0.02, { color: [0.35, 0.42, 0.46], grime: 0.2 });
    batch.box(L.wood, bx + 0.9, 0.45, bz, 0.25, 0.05, 1.2, { bevel: 0.02, color: [0.5, 0.44, 0.34], grime: 0.4 });
    batch.box(L.metal_paint, bx - 1.42, 1.5, bz, 0.04, 1.0, 1.6, { color: [0.5, 0.48, 0.44], grime: 0.3 });
    if (phys) addBox(bx, 1.3, bz, 1.6, 1.3, 3.0, { mat: 'metal', see: false });

    const benches = [[-9, 60], [9, 30], [-9, -6], [9, -40], [-30, -50], [30, -50], [-20, 20], [20, 20]];
    for (const b of benches) {
      const x = b[0], z = b[1];
      const yaw = Math.abs(x) > 5 ? PI * 0.5 : 0;
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const W = (lx, ly, lz) => [x + cs * lx + sn * lz, ly, z - sn * lx + cs * lz];
      for (let i = 0; i < 4; i++) {
        const p = W(0, 0.45, -0.22 + i * 0.15);
        batch.box(L.wood, p[0], p[1], p[2], 0.9, 0.03, 0.06, { yaw: yaw, bevel: 0.01, color: [0.48, 0.42, 0.32], grime: 0.45 });
      }
      for (let i = 0; i < 3; i++) {
        const p = W(0, 0.62 + i * 0.14, -0.30);
        batch.box(L.wood, p[0], p[1], p[2], 0.9, 0.06, 0.03, { yaw: yaw, bevel: 0.01, color: [0.46, 0.40, 0.30], grime: 0.45 });
      }
      for (const sx of [-1, 1]) {
        const p = W(sx * 0.75, 0.22, 0);
        batch.box(L.steel, p[0], p[1], p[2], 0.05, 0.22, 0.25, { yaw: yaw, color: [0.3, 0.3, 0.32], grime: 0.4 });
      }
      if (phys) addBox(x, 0.25, z, Math.abs(cs) > 0.5 ? 0.9 : 0.3, 0.25, Math.abs(cs) > 0.5 ? 0.3 : 0.9, { yaw: yaw, mat: 'wood', climb: true });
    }

    const bins = [[-8, 50], [8, 24], [-8, -2], [8, -30], [-25, 18], [25, 18]];
    for (const b of bins) {
      batch.cyl(L.metal_paint, [b[0], 0, b[1]], [b[0], 0.85, b[1]], 0.30, 0.28, 10, { caps: true, color: [0.32, 0.36, 0.30], grime: 0.5 });
      batch.cyl(L.metal_paint, [b[0], 0.85, b[1]], [b[0], 0.92, b[1]], 0.32, 0.32, 10, { caps: true, color: [0.26, 0.30, 0.24], grime: 0.5 });
      if (phys) addBox(b[0], 0.45, b[1], 0.3, 0.45, 0.3, { mat: 'metal', climb: true });
    }

    const papers = [[-9.5, 66], [9.5, 18], [-9.5, -12]];
    for (const p of papers) {
      batch.box(L.metal_paint, p[0], 0.6, p[1], 0.35, 0.6, 0.25, { bevel: 0.02, color: [0.55, 0.20, 0.18], grime: 0.4 });
      batch.box(L.steel, p[0], 1.22, p[1], 0.36, 0.03, 0.26, { color: [0.4, 0.4, 0.4] });
      batch.box(L.steel, p[0], 0.6, p[1] + 0.26, 0.28, 0.4, 0.01, { color: [0.75, 0.74, 0.70], grime: 0.3 });
    }

    const px = -9.2, pz = 24;
    batch.box(L.concrete, px, 0.06, pz, 0.6, 0.06, 0.6, { bevel: 0.02, color: [0.7, 0.68, 0.64], grime: 0.4 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      batch.box(L.metal_paint, px + sx * 0.5, 1.1, pz + sz * 0.5, 0.04, 1.1, 0.04, { color: [0.20, 0.30, 0.22], grime: 0.4 });
    }
    batch.box(L.metal_paint, px, 2.25, pz, 0.6, 0.10, 0.6, { bevel: 0.03, color: [0.18, 0.28, 0.20], grime: 0.4 });
    batch.box(L.steel, px, 1.2, pz + 0.5, 0.9, 1.9, 0.02, { color: [0.30, 0.38, 0.34], grime: 0.3 });
    batch.box(L.steel, px + 0.5, 1.2, pz, 0.02, 1.9, 0.9, { color: [0.30, 0.38, 0.34], grime: 0.3 });
    batch.box(L.steel, px - 0.5, 1.2, pz, 0.02, 1.9, 0.9, { color: [0.30, 0.38, 0.34], grime: 0.3 });
    if (phys) addBox(px, 1.1, pz, 0.6, 1.1, 0.6, { mat: 'metal', see: false });

    const signs = [
      { x: -7.6, z: 12, name: 'STREET1', yaw: PI * 0.5, w: 2.4 },
      { x: 7.6, z: 16, name: 'STREET2', yaw: -PI * 0.5, w: 2.4 },
      { x: -7.6, z: -20, name: 'QUARANTINE', yaw: PI * 0.5, w: 3.0 },
      { x: 7.6, z: -34, name: 'EVAC', yaw: -PI * 0.5, w: 2.6 }
    ];
    for (const s of signs) {
      batch.cyl(L.steel, [s.x, 0, s.z], [s.x, 2.6, s.z], 0.05, 0.05, 6, { caps: false, color: [0.45, 0.45, 0.46], grime: 0.4 });
      const n = s.yaw > 0 ? [1, 0, 0] : [-1, 0, 0];
      batch.sign(s.name, s.x + n[0] * 0.03, 2.4, s.z, n[0], 0, 0, s.w, {});
      batch.sign(s.name, s.x - n[0] * 0.03, 2.4, s.z, -n[0], 0, 0, s.w, {});
    }
    batch.cyl(L.steel, [7.4, 0, 8.8], [7.4, 2.4, 8.8], 0.04, 0.04, 6, { caps: false, color: [0.45, 0.45, 0.46] });
    batch.cyl(L.metal_paint, [7.4, 2.4, 8.8], [7.4, 2.4, 8.82], 0.4, 0.4, 8, { caps: true, color: [0.65, 0.12, 0.10], grime: 0.3 });
  }

  /* ====================================================================== */
  /* 9. DECALS                                                             */
  /* ====================================================================== */
  function buildDecals () {
    for (const d of LEVEL.decals) {
      const name = SIGN_ALIAS[d.sign] || d.sign;
      const w = d.w || 1;
      const yaw = d.yaw || 0;
      if (d.ny !== undefined && Math.abs(d.ny) > 0.5) {
        batch.sign(name, d.x, d.y, d.z, d.nx, d.ny, d.nz, w, { yaw: yaw, mark: true });
      } else {
        batch.sign(name, d.x, d.y, d.z, d.nx, d.ny, d.nz, w, {});
      }
    }
  }

  /* ====================================================================== */
  /* 10. TREES + PLANTS + TRASH                                            */
  /* ====================================================================== */
  function buildTrees () {
    for (const t of LEVEL.trees) {
      const h = t.h || 8;
      const r = 0.18 + h * 0.02;
      batch.cyl(L.wood, [t.x, 0, t.z], [t.x, h * 0.55, t.z], r, r * 0.7, 7, { caps: true, color: [0.42, 0.36, 0.28], grime: 0.4 });
      const nb = 4;
      for (let i = 0; i < nb; i++) {
        const a = (i / nb) * TAU + t.seed;
        const y = h * (0.4 + i * 0.06);
        batch.cyl(L.wood, [t.x, y, t.z], [t.x + Math.cos(a) * h * 0.18, y + h * 0.22, t.z + Math.sin(a) * h * 0.18],
          r * 0.5, r * 0.2, 5, { caps: false, color: [0.40, 0.34, 0.26], grime: 0.4 });
      }
      const nc = 5;
      for (let i = 0; i < nc; i++) {
        const a = (i / nc) * TAU + t.seed * 0.7;
        const d = i === 0 ? 0 : h * 0.16;
        const cx = t.x + Math.cos(a) * d;
        const cz = t.z + Math.sin(a) * d;
        const cy = h * (0.68 + (i === 0 ? 0.12 : 0)) + rng.range(-0.3, 0.3);
        const s = h * (i === 0 ? 0.26 : 0.20);
        const geo = new THREE.IcosahedronGeometry(1, 0);
        const m = new THREE.Matrix4().makeScale(s, s * 0.8, s);
        m.setPosition(cx, cy, cz);
        batch.geom(L.soil, geo, m, { color: [0.30, 0.38, 0.22], grime: 0.35, uvScale: 0.5 });
        geo.dispose();
      }
      if (phys) addBox(t.x, h * 0.3, t.z, r, h * 0.3, r, { mat: 'wood' });
    }
  }

  function buildPlants () {
    for (const p of LEVEL.plants) {
      const n = p.kind === 'grass' ? 7 : 4;
      for (let i = 0; i < n; i++) {
        const a = rng.range(0, TAU), d = rng.range(0, p.r);
        const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
        const s = rng.range(0.12, 0.35);
        if (p.kind === 'ivy' && p.wall) {
          const y = rng.range(0.3, 3.5);
          const nx = p.wall === 'x' ? 1 : 0, nz = p.wall === 'z' ? 1 : 0;
          batch.quad(L.soil,
            [x - nz * s, y - s, z - nx * s], [x + nz * s, y - s, z + nx * s],
            [x + nz * s, y + s, z + nx * s], [x - nz * s, y + s, z - nx * s],
            { color: [0.26, 0.36, 0.18], grime: 0.3, n: [nx, 0, nz], twoSided: true });
        } else {
          batch.box(L.soil, x, s * 0.5, z, s * 0.4, s * 0.5, s * 0.4, { yaw: rng.range(0, TAU), bevel: 0.02, color: [0.32, 0.42, 0.20], grime: 0.3 });
        }
      }
    }
    for (const t of LEVEL.trash) {
      for (let i = 0; i < t.n; i++) {
        const a = rng.range(0, TAU), d = Math.sqrt(rng.next()) * t.r;
        const x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
        const s = rng.range(0.1, 0.35);
        const layer = rng.chance(0.5) ? L.soil : L.fabric;
        batch.box(layer, x, s * 0.3, z, s * 0.5, s * 0.3, s * 0.5, { yaw: rng.range(0, TAU), bevel: 0.02, color: [0.5, 0.48, 0.42], grime: 0.6 });
      }
    }
  }

  /* ====================================================================== */
  /* BUILD                                                                 */
  /* ====================================================================== */
  buildGround();
  buildSidewalks();
  buildPlaza();
  buildBuildings();
  buildSkyline();
  buildOverpass();
  buildBoundary();
  for (const f of LEVEL.furniture) furniture(f);
  buildCables();
  buildTrafficLight();
  buildStreetFurniture();
  buildDecals();
  buildTrees();
  buildPlants();

  const mats = findMaterials(G);
  const stats = batch.build(group, mats);

  /* ====================================================================== */
  /* UPDATE                                                                */
  /* ====================================================================== */
  let tl = 0;
  function update (dt, time) {
    tl += dt;
    const phase = tl % 9;
    const on = phase < 4 ? 0 : phase < 6 ? 1 : 2;
    for (let i = 0; i < dynamic.length; i++) {
      const d = dynamic[i];
      for (let j = 0; j < d.lenses.length; j++) {
        d.lenses[j].material.opacity = (j === on) ? 1.0 : 0.10;
      }
    }
  }

  return { update: update, stats: stats, batch: batch };
}
