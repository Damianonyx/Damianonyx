import { LAYER } from '../gfx/textures.js';

/* ============================================================================
   LAST EXTRACTION — building facades (complete rewrite)
   ----------------------------------------------------------------------------
   buildFacade(batch, building, side, rng) raises ONE side of a closed shell.
   Every side is now a COMPLETE wall from b.y0 to the roof:
     · fronts  — real reveals, sills, lintels, frames, glass, shopfronts,
                 balconies, AC units, fire escapes, damage holes.
     · plain   — cheaper but complete flat wall quads per floor/bay with inset
                 window quads, drain pipes, AC units.
   Damage holes never remove more than 12 % of a side and always show a dark
   interior box + floor slab edges + jagged wall + rebar behind.
   Roof-edge overhang is clamped to MAX_OVH (0.22 m).
   Deterministic: only rng is consumed, in a fixed order.
   ========================================================================== */

const L = {
  plaster: LAYER.plaster, brick_red: LAYER.brick_red, brick_brown: LAYER.brick_brown,
  concrete_panel: LAYER.concrete_panel, concrete: LAYER.concrete, stone: LAYER.stone,
  metal_paint: LAYER.metal_paint, steel: LAYER.steel, roof_tar: LAYER.roof_tar,
  wood: LAYER.wood_planks, plywood: LAYER.plywood, corrugated: LAYER.corrugated,
  rubble: LAYER.rubble, drywall: LAYER.drywall, wall_tile: LAYER.wall_tile,
  fabric: LAYER.fabric, soil: LAYER.soil
};

function styleLayer (s) { return (s && L[s] !== undefined) ? L[s] : L.concrete; }
function clamp (x, a, b) { return x < a ? a : x > b ? b : x; }
function vnorm (v) {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/* The roof edge (cornice / parapet cap) may project at most this far. */
const MAX_OVH = 0.22;

/* The boss arena is Meridian Square: the plaza-facing sides of the two flanking
   blocks must be real fronts, not cheap plain walls. */
const PLAZA_FRONTS = { plaza_west: ['E', 'S'], plaza_east: ['W', 'S'] };

export function buildFacade (batch, b, side, rng) {
  const T = 0.35;                       // wall thickness (m)
  const base = b.y0 | 0;
  const floors = b.floors | 0;
  const FH = b.floorH || 3.2;
  const top = base + (floors > 0 ? floors * FH : 0.3);

  /* Accessible shells (supermarket / parking garage) have their walls built by
     the interior system from LEVEL.walls. Here we only close the roof edge so
     the roof slab never hovers, then build the roof furniture once. */
  if (floors <= 0) {
    buildShellFascia(batch, b, side, rng);
    buildRoofOnce(batch, b, rng);
    return;
  }

  const isZ = (side === 'E' || side === 'W');
  const u0 = isZ ? b.z0 : b.x0;
  const u1 = isZ ? b.z1 : b.x1;
  const len = u1 - u0;
  if (len < 0.5) return;

  /* outward world-space normal of this facade side */
  const sideN = side === 'E' ? [1, 0, 0] : side === 'W' ? [-1, 0, 0] : side === 'N' ? [0, 0, -1] : [0, 0, 1];

  let fronts = b.fronts;
  if (PLAZA_FRONTS[b.id]) fronts = (fronts ? fronts.slice() : []).concat(PLAZA_FRONTS[b.id]);
  const plain = !fronts || fronts.indexOf(side) < 0;

  const wallLayer = styleLayer(b.style);
  const trimLayer = (b.style === 'brick_red' || b.style === 'brick_brown') ? L.stone : L.concrete;
  const frameLayer = L.metal_paint;
  const glassKind = (b.style === 'concrete_panel' || b.style === 'stone') ? 'office' : (b.shop ? 'shop' : 'apartment');

  const tv = rng.range(0.80, 1.0);
  const tint = [clamp(tv * rng.range(0.94, 1.06), 0, 1), clamp(tv * rng.range(0.94, 1.06), 0, 1), clamp(tv * rng.range(0.94, 1.06), 0, 1)];
  const grimeBase = rng.range(0.10, 0.30);
  const dmg = b.damage || 0.4;

  /* ---------------- facade-space helpers ---------------- */
  /* CONVENTION (whole file): u is LOCAL along the facade, 0..len.
     wbox / wpt add u0 themselves; every caller passes local u. */
  const wbox = (uA, uB, vA, vB, wA, wB, layer, o) => {
    if (uB - uA < 1e-4 || vB - vA < 1e-4 || wB - wA < 1e-4) return;
    const ua = u0 + uA, ub = u0 + uB;
    let cx, cz, hx, hz;
    if (side === 'E') { cx = b.x1 - (wA + wB) * 0.5; cz = (ua + ub) * 0.5; hx = (wB - wA) * 0.5; hz = (ub - ua) * 0.5; }
    else if (side === 'W') { cx = b.x0 + (wA + wB) * 0.5; cz = (ua + ub) * 0.5; hx = (wB - wA) * 0.5; hz = (ub - ua) * 0.5; }
    else if (side === 'N') { cz = b.z0 + (wA + wB) * 0.5; cx = (ua + ub) * 0.5; hz = (wB - wA) * 0.5; hx = (ub - ua) * 0.5; }
    else { cz = b.z1 - (wA + wB) * 0.5; cx = (ua + ub) * 0.5; hz = (wB - wA) * 0.5; hx = (ub - ua) * 0.5; }
    const oo = o || {};
    if (oo.color === undefined) oo.color = tint;
    if (oo.grime === undefined) oo.grime = grimeBase;
    batch.box(layer, cx, (vA + vB) * 0.5, cz, hx, (vB - vA) * 0.5, hz, oo);
  };
  const wpt = (u, v, w) => {
    const uu = u0 + u;
    if (side === 'E') return [b.x1 - w, v, uu];
    if (side === 'W') return [b.x0 + w, v, uu];
    if (side === 'N') return [uu, v, b.z0 + w];
    return [uu, v, b.z1 - w];
  };
  const wquad = (uA, uB, vA, vB, w, layer, o) => {
    if (uB - uA < 1e-4 || vB - vA < 1e-4) return;
    const a = wpt(uA, vA, w), b2 = wpt(uB, vA, w), c = wpt(uB, vB, w), d = wpt(uA, vB, w);
    const oo = o || {};
    oo.n = sideN;
    batch.quad(layer, a, b2, c, d, oo);
  };
  const wglass = (uA, uB, vA, vB, w, kind, seed) => {
    if (uB - uA < 1e-4 || vB - vA < 1e-4) return;
    let a = wpt(uA, vA, w), b2 = wpt(uB, vA, w), c = wpt(uB, vB, w), d = wpt(uA, vB, w);
    if (side === 'E' || side === 'N') { const t = b2; b2 = d; d = t; }
    batch.window(kind, a, b2, c, d, seed);
  };
  const wcyl = (uA, vA, wA, uB, vB, wB, r, layer, o) => {
    batch.cyl(layer, wpt(uA, vA, wA), wpt(uB, vB, wB), r, r, 5, o);
  };

  /* ---------------- bay rhythm ---------------- */
  const bayTarget = rng.range(3.0, 3.7);
  const nBays = Math.max(1, Math.round(len / bayTarget));
  const bw = len / nBays;
  const pierW = clamp(bw * 0.26, 0.42, 0.95);
  const winW = bw - pierW;
  const sillH = 0.92;
  const winH = clamp(FH - sillH - 0.85, 1.05, 1.75);
  const recess = 0.22;
  const winTop = sillH + winH;
  const nbPlain = Math.max(1, Math.round(len / 4.2));

  /* ---------------- damage holes: at most 12 % of the side ---------------- */
  const holeSet = new Set();
  {
    const nb = plain ? nbPlain : nBays;
    const cells = nb * Math.max(1, floors - 1);
    const maxHoles = Math.min(4, Math.floor(0.12 * cells));
    const nHoles = maxHoles > 0 ? Math.floor(rng.range(0, maxHoles + 1)) : 0;
    for (let h = 0; h < nHoles; h++) {
      const f = 1 + Math.floor(rng.range(0, Math.max(1, floors - 1)));
      const i = Math.floor(rng.range(0, nb));
      holeSet.add(f + ':' + i);
    }
  }
  const isHole = (f, i) => holeSet.has(f + ':' + i);

  /* ---------------- build ---------------- */
  if (plain) buildPlainSide(); else buildFrontSide();
  buildCommon();
  buildRoofOnce(batch, b, rng);

  /* ================================================================ */
  /* PLAIN SIDE — complete flat wall, inset window quads              */
  /* ================================================================ */
  function buildPlainSide () {
    const bwid = len / nbPlain;
    const sH = 0.95;
    const wH = clamp(FH - sH - 0.9, 1.0, 1.6);
    const wW = bwid * 0.55;
    const depth = 0.16;
    const fw = 0.06;
    const frameCol = [0.52, 0.52, 0.53];
    for (let f = 0; f < floors; f++) {
      const fbase = base + f * FH;
      if (f > 0) wbox(0, len, fbase - 0.07, fbase + 0.05, -0.05, T, trimLayer, { bevel: 0.012 });
      for (let i = 0; i < nbPlain; i++) {
        const uA = i * bwid, uB = (i + 1) * bwid;
        const cu = (uA + uB) * 0.5;
        const wA = cu - wW * 0.5, wB = cu + wW * 0.5;
        const vA = fbase + sH, vB = vA + wH;
        if (f > 0 && isHole(f, i)) { addHole(uA, uB, fbase, fbase + FH); continue; }
        /* wall quads tiling the bay around the window opening */
        wquad(uA, wA, fbase, fbase + FH, 0, wallLayer, {});
        wquad(wB, uB, fbase, fbase + FH, 0, wallLayer, {});
        wquad(wA, wB, fbase, vA, 0, wallLayer, {});
        wquad(wA, wB, vB, fbase + FH, 0, wallLayer, {});
        /* recessed dark back panel + glass */
        wquad(wA, wB, vA, vB, depth, L.concrete, { color: [0.06, 0.06, 0.07], grime: 0.92 });
        const rr = rng.next();
        const broken = rr < 0.05 + dmg * 0.09;
        const boarded = !broken && rr < 0.15 + dmg * 0.20;
        if (broken) wquad(wA + 0.04, wB - 0.04, vA + 0.04, vB - 0.04, depth + 0.02, L.steel, { color: [0.10, 0.11, 0.12], grime: 0.6 });
        else wglass(wA + 0.04, wB - 0.04, vA + 0.04, vB - 0.04, depth + 0.02, glassKind, rng.next());
        /* frame */
        wquad(wA, wA + fw, vA, vB, 0.02, frameLayer, { color: frameCol });
        wquad(wB - fw, wB, vA, vB, 0.02, frameLayer, { color: frameCol });
        wquad(wA, wB, vA, vA + fw, 0.02, frameLayer, { color: frameCol });
        wquad(wA, wB, vB - fw, vB, 0.02, frameLayer, { color: frameCol });
        if (wW > 1.1) wquad(cu - 0.025, cu + 0.025, vA, vB, 0.02, frameLayer, { color: frameCol });
        /* sill ledge + lintel */
        wbox(wA - 0.08, wB + 0.08, vA - 0.07, vA, -0.06, T, trimLayer, { bevel: 0.012 });
        wquad(wA - 0.05, wB + 0.05, vB, vB + 0.07, 0.015, trimLayer, { color: [0.8, 0.78, 0.74] });
        if (boarded) addBoards(uA + 0.05, uB - 0.05, vA, vB, -0.05);
      }
    }
    /* plinth */
    wbox(0, len, base, base + 0.28, -0.05, T, trimLayer, { bevel: 0.015 });
  }

  /* ================================================================ */
  /* FRONT SIDE — full reveals, shopfronts, balconies                 */
  /* ================================================================ */
  function buildFrontSide () {
    const gBase = base, gTop = base + FH;
    const gOpen = b.shop ? Math.min(3.05, FH - 0.35) : 2.45;
    const doorBay = Math.floor(rng.range(0, nBays));
    const balconySide = rng.chance(0.55);
    const acChance = rng.range(0.10, 0.28);
    const boardChance = 0.10 + dmg * 0.22;
    const brokenChance = 0.08 + dmg * 0.20;

    /* header band above the ground openings */
    wbox(0, len, gTop - 0.22, gTop + 0.06, -0.07, T, trimLayer, { bevel: 0.018 });

    /* ---------- ground floor ---------- */
    for (let i = 0; i < nBays; i++) {
      const uA = i * bw + pierW * 0.5;
      const uB = (i + 1) * bw - pierW * 0.5;
      const isDoor = (i === doorBay);
      const r = rng.next();
      if (b.shop) {
        const openTop = gBase + gOpen;
        wbox(uA, uB, openTop, gTop, 0, T, wallLayer, { bevel: 0.012 });
        wbox(uA, uB, gBase, gBase + 0.10, 0, T, trimLayer, { bevel: 0.01 });
        if (isDoor) {
          wglass(uA + 0.10, uB - 0.10, gBase + 0.12, gBase + 2.45, 0.16, 'shop', rng.next());
          wbox(uA + 0.06, uA + 0.14, gBase + 0.12, gBase + 2.50, 0.10, 0.20, frameLayer, { bevel: 0.008 });
          wbox(uB - 0.14, uB - 0.06, gBase + 0.12, gBase + 2.50, 0.10, 0.20, frameLayer, { bevel: 0.008 });
          wbox(uA + 0.06, uB - 0.06, gBase + 2.42, gBase + 2.50, 0.10, 0.20, frameLayer, { bevel: 0.008 });
          wbox(uA - 0.25, uB + 0.25, gBase + 2.62, gBase + 2.74, -0.85, 0.10, L.metal_paint, { bevel: 0.02 });
          wbox(uA - 0.25, uB + 0.25, gBase + 2.50, gBase + 2.62, -0.85, -0.78, L.metal_paint, { bevel: 0.01 });
          wbox(uA - 0.2, uB + 0.2, gBase, gBase + 0.15, -0.55, 0.0, trimLayer, { bevel: 0.02 });
          if (rng.chance(0.5)) wbox(uA, uB, gBase + 3.25, gBase + 3.75, -0.10, 0.02, L.metal_paint, { bevel: 0.01, color: [0.55, 0.5, 0.45] });
        } else if (r < 0.42) {
          wbox(uA + 0.05, uB - 0.05, gBase + 0.10, gBase + gOpen - 0.10, 0.14, 0.20, L.corrugated, { bevel: 0.008, color: [0.85, 0.85, 0.88] });
          wbox(uA - 0.06, uB + 0.06, gBase + gOpen - 0.10, gBase + gOpen + 0.22, -0.10, 0.24, L.metal_paint, { bevel: 0.015 });
          wquad(uA, uB, gBase + 0.1, gBase + gOpen - 0.1, 0.135, L.concrete, { color: [0.35, 0.33, 0.30], grime: 0.55 });
        } else if (r < 0.78) {
          wglass(uA + 0.08, uB - 0.08, gBase + 0.10, gBase + gOpen - 0.10, 0.18, 'shop', rng.next());
          const npl = 3 + Math.floor(rng.range(0, 3));
          for (let p = 0; p < npl; p++) {
            const py = gBase + 0.25 + p * (gOpen - 0.5) / Math.max(1, npl - 1);
            const tilt = rng.range(-0.16, 0.16);
            const pw = winW * rng.range(0.85, 1.05);
            const cu = (uA + uB) * 0.5;
            const a = wpt(cu - pw * 0.5, py - 0.11, -0.06);
            const b2 = wpt(cu + pw * 0.5, py - 0.11 + tilt, -0.06);
            const c = wpt(cu + pw * 0.5, py + 0.11 + tilt, -0.06);
            const d = wpt(cu - pw * 0.5, py + 0.11, -0.06);
            batch.quad(L.wood, a, b2, c, d, { color: [0.62, 0.55, 0.45], grime: 0.35, n: sideN });
          }
          wbox(uA - 0.06, uB + 0.06, gBase + gOpen - 0.10, gBase + gOpen + 0.16, -0.08, T, trimLayer, { bevel: 0.015 });
        } else {
          wglass(uA + 0.08, uB - 0.08, gBase + 0.10, gBase + gOpen - 0.10, 0.22, 'shop', rng.next());
          for (let g = 0; g < 5; g++) {
            const gu = uA + 0.12 + g * (winW - 0.24) / 4;
            wbox(gu - 0.02, gu + 0.02, gBase + 0.12, gBase + gOpen - 0.12, -0.05, 0.0, L.steel, { bevel: 0.004 });
          }
          wbox(uA + 0.06, uB - 0.06, gBase + gOpen * 0.5 - 0.02, gBase + gOpen * 0.5 + 0.02, -0.05, 0.0, L.steel);
        }
      } else {
        if (isDoor) {
          wbox(uA, uB, gBase + 2.45, gTop, 0, T, wallLayer, { bevel: 0.012 });
          wbox(uA, uB, gBase, gBase + 0.10, 0, T, trimLayer, { bevel: 0.01 });
          wglass(uA + 0.10, uB - 0.10, gBase + 0.10, gBase + 2.35, 0.16, 'apartment', rng.next());
          wbox(uA + 0.05, uA + 0.13, gBase + 0.10, gBase + 2.40, 0.10, 0.20, frameLayer, { bevel: 0.008 });
          wbox(uB - 0.13, uB - 0.05, gBase + 0.10, gBase + 2.40, 0.10, 0.20, frameLayer, { bevel: 0.008 });
          wbox(uA + 0.05, uB - 0.05, gBase + 2.32, gBase + 2.40, 0.10, 0.20, frameLayer, { bevel: 0.008 });
          wbox(uA - 0.22, uB + 0.22, gBase + 2.55, gBase + 2.66, -0.20, 0.08, trimLayer, { bevel: 0.02 });
          wbox(uA - 0.22, uB + 0.22, gBase + 2.44, gBase + 2.55, -0.20, -0.14, trimLayer, { bevel: 0.01 });
          wbox(uA - 0.25, uB + 0.25, gBase, gBase + 0.16, -0.22, 0.0, trimLayer, { bevel: 0.02 });
          wbox(uA - 0.15, uB + 0.15, gBase + 0.16, gBase + 0.30, -0.12, 0.0, trimLayer, { bevel: 0.02 });
          wbox(uA + 0.02, uA + 0.16, gBase + 1.55, gBase + 1.72, -0.03, 0.0, L.steel, { color: [0.75, 0.72, 0.6] });
        } else {
          wbox(uA, uB, gBase, gBase + sillH - 0.07, 0, T, wallLayer, { bevel: 0.012 });
          wbox(uA, uB, gBase + winTop, gTop, 0, T, wallLayer, { bevel: 0.012 });
          addWindow(uA, uB, gBase + sillH, gBase + winTop, recess, true, false, false);
        }
      }
    }
    /* ground-floor piers */
    for (let i = 0; i <= nBays; i++) {
      const c = i * bw;
      const a = Math.max(0, c - pierW * 0.5), b2 = Math.min(len, c + pierW * 0.5);
      if (b2 - a > 0.02) wbox(a, b2, gBase, gTop, 0, T, wallLayer, { bevel: 0.014 });
    }

    /* ---------- upper floors ---------- */
    for (let f = 1; f < floors; f++) {
      const fbase = base + f * FH;
      if (f > 1 || b.style === 'stone') wbox(0, len, fbase - 0.10, fbase + 0.05, -0.055, T, trimLayer, { bevel: 0.014 });
      for (let i = 0; i < nBays; i++) {
        const uA = i * bw + pierW * 0.5;
        const uB = (i + 1) * bw - pierW * 0.5;
        if (isHole(f, i)) { addHole(uA, uB, fbase, fbase + FH); continue; }
        wbox(uA, uB, fbase, fbase + sillH, 0, T, wallLayer, { bevel: 0.012 });
        wbox(uA, uB, fbase + winTop, fbase + FH, 0, T, wallLayer, { bevel: 0.012 });
        const rr = rng.next();
        const boarded = rr < boardChance;
        const broken = !boarded && rr < boardChance + brokenChance;
        const wantBalcony = balconySide && f < floors - 1 && rng.chance(0.22) && !boarded && !broken;
        if (wantBalcony) addBalcony(uA, uB, fbase);
        else addWindow(uA, uB, fbase + sillH, fbase + winTop, recess, false, boarded, broken);
        if (rng.chance(acChance)) addAC(uA, uB, fbase);
        if (broken && rng.chance(0.6)) {
          const cu = (uA + uB) * 0.5;
          const sw = winW * 0.9;
          wquad(cu - sw * 0.5, cu + sw * 0.5, fbase + winTop, fbase + FH, -0.012, L.concrete, { color: [0.16, 0.15, 0.14], grime: 0.75 });
        }
      }
      for (let i = 0; i <= nBays; i++) {
        const c = i * bw;
        const a = Math.max(0, c - pierW * 0.5), b2 = Math.min(len, c + pierW * 0.5);
        if (b2 - a > 0.02) wbox(a, b2, fbase, fbase + FH, 0, T, wallLayer, { bevel: 0.014 });
      }
    }

    /* ---------- pilasters / quoins ---------- */
    if (b.style === 'stone' || b.style === 'concrete_panel') {
      const step = Math.max(1, Math.round(nBays / 3));
      for (let i = 0; i <= nBays; i += step) {
        const c = i * bw;
        const a = Math.max(0, c - 0.16), b2 = Math.min(len, c + 0.16);
        if (b2 - a > 0.02) wbox(a, b2, base, top - 0.3, -0.09, 0.0, trimLayer, { bevel: 0.02 });
      }
    } else if (b.style === 'brick_red' || b.style === 'brick_brown') {
      for (let v = base; v < top - 0.4; v += 0.62) {
        wbox(0, 0.42, v, v + 0.30, -0.05, 0.0, trimLayer, { bevel: 0.012 });
        wbox(len - 0.42, len, v, v + 0.30, -0.05, 0.0, trimLayer, { bevel: 0.012 });
      }
    }
  }

  /* ================================================================ */
  /* COMMON — cornice, parapet, pipes, vents, sign, fire escape       */
  /* ================================================================ */
  function buildCommon () {
    /* cornice — overhang clamped to MAX_OVH */
    wbox(0, len, top - 0.42, top - 0.20, -0.10, T, trimLayer, { bevel: 0.02 });
    wbox(0, len, top - 0.20, top - 0.02, -0.20, T, trimLayer, { bevel: 0.025 });
    wbox(0, len, top - 0.02, top + 0.06, -MAX_OVH, T, trimLayer, { bevel: 0.02 });
    const nBr = Math.max(2, Math.round(len / 1.6));
    for (let i = 0; i < nBr; i++) {
      const cu = (i + 0.5) * (len / nBr);
      wbox(cu - 0.09, cu + 0.09, top - 0.46, top - 0.20, -0.18, 0.0, trimLayer, { bevel: 0.015 });
    }
    /* parapet */
    const ph = 0.62;
    wbox(0, len, top, top + ph, 0, 0.24, wallLayer, { bevel: 0.015 });
    wbox(0, len, top + ph, top + ph + 0.10, -0.06, 0.28, trimLayer, { bevel: 0.02 });
    /* parapet damage chunks */
    const nChunk = Math.floor(rng.range(0, 1 + dmg * 3));
    for (let c = 0; c < nChunk; c++) {
      const cu = rng.range(0.5, len - 0.5);
      const cw = rng.range(0.6, 1.8);
      const a = Math.max(0, cu - cw * 0.5), b2 = Math.min(len, cu + cw * 0.5);
      wquad(a, b2, top + 0.02, top + ph, -0.012, L.rubble, { color: [0.55, 0.5, 0.45], grime: 0.5 });
      wbox(a, b2, top + ph - 0.10, top + ph, -0.02, 0.10, L.brick_red, { bevel: 0.01, color: [0.8, 0.7, 0.65] });
      const nr = 2 + Math.floor(rng.range(0, 3));
      for (let r = 0; r < nr; r++) {
        const ru = a + (b2 - a) * (r + 0.5) / nr;
        wcyl(ru, top + ph - 0.05, 0.06, ru + rng.range(-0.05, 0.05), top + ph + rng.range(0.15, 0.42), 0.06 + rng.range(-0.05, 0.05), 0.012, L.metal_paint, { caps: false, color: [0.45, 0.3, 0.2] });
      }
    }
    /* drain pipes */
    const nPipes = Math.max(1, Math.round(len / 14));
    for (let p = 0; p < nPipes; p++) {
      const u = clamp(rng.range(0.5, len - 0.5), 0.3, len - 0.3);
      wcyl(u, base + 0.1, -0.11, u, top - 0.1, -0.11, 0.055, L.metal_paint, { caps: false, color: [0.62, 0.60, 0.56] });
      wbox(u - 0.14, u + 0.14, top - 0.42, top - 0.10, -0.20, -0.02, L.metal_paint, { bevel: 0.015, color: [0.6, 0.58, 0.54] });
      for (let v = base + 1.0; v < top - 0.5; v += 2.2) wbox(u - 0.09, u + 0.09, v, v + 0.05, -0.13, 0.0, L.steel, { color: [0.4, 0.4, 0.4] });
      wbox(u - 0.16, u + 0.16, base, base + 0.12, -0.22, 0.0, trimLayer, { bevel: 0.02 });
    }
    /* vents */
    const nVent = Math.max(1, Math.round(len / 9));
    for (let v = 0; v < nVent; v++) {
      const u = clamp(rng.range(0.6, len - 0.6), 0.4, len - 0.4);
      const vv = base + rng.range(1.2, Math.max(1.4, top - base - 1.0));
      wbox(u - 0.22, u + 0.22, vv, vv + 0.34, -0.10, 0.0, L.metal_paint, { bevel: 0.015, color: [0.55, 0.55, 0.55] });
      for (let l = 0; l < 3; l++) wbox(u - 0.18, u + 0.18, vv + 0.05 + l * 0.09, vv + 0.08 + l * 0.09, -0.12, -0.10, L.steel);
    }
    /* satellite dish */
    if (rng.chance(0.7)) {
      const u = clamp(rng.range(1.0, len - 1.0), 0.6, len - 0.6);
      const vv = base + rng.range(2.0, Math.max(2.2, top - base - 1.2));
      const c = wpt(u, vv, -0.30);
      const dir = vnorm([side === 'E' ? 0.5 : side === 'W' ? -0.5 : 0, 0.85, side === 'N' ? -0.5 : side === 'S' ? 0.5 : 0]);
      batch.cyl(L.metal_paint, c, [c[0] + dir[0] * 0.22, c[1] + dir[1] * 0.22, c[2] + dir[2] * 0.22], 0.26, 0.05, 8, { caps: true, color: [0.8, 0.8, 0.78] });
      wbox(u - 0.03, u + 0.03, vv - 0.03, vv + 0.03, -0.30, 0.0, L.steel);
    }
    /* a couple of AC units on plain sides */
    if (plain) {
      const nAC = 1 + Math.floor(rng.range(0, 3));
      for (let i = 0; i < nAC; i++) {
        const u = clamp(rng.range(1.0, len - 1.0), 0.8, len - 0.8);
        const vv = base + rng.range(1.6, Math.max(1.8, top - base - 1.4));
        wbox(u - 0.4, u + 0.4, vv, vv + 0.5, -0.28, 0.02, L.metal_paint, { bevel: 0.02, color: [0.76, 0.76, 0.74] });
        wbox(u - 0.34, u + 0.34, vv + 0.06, vv + 0.44, -0.30, -0.28, L.steel, { color: [0.34, 0.34, 0.35] });
      }
    }
    /* sign */
    if (b.sign && rng.chance(0.5)) {
      const u = clamp(rng.range(1.5, len - 1.5), 1.0, len - 1.0);
      const vv = base + rng.range(3.4, Math.max(3.6, top - base - 1.0));
      const p = wpt(u, vv, -0.16);
      batch.sign(b.sign, p[0], p[1], p[2], sideN[0], sideN[1], sideN[2], Math.min(3.2, winW * 1.6), { glow: rng.chance(0.35) });
      wbox(u - 0.05, u + 0.05, vv - 0.05, vv + 0.05, -0.16, 0.0, L.steel);
    }
    /* fire escape */
    if (b.fireEscape === side && floors >= 3) {
      const fu = clamp(len * 0.5, 1.6, len - 1.6);
      const fw = Math.min(2.4, winW * 1.1);
      const railCol = [0.42, 0.40, 0.38];
      for (let f = 1; f < floors; f++) {
        const fbase = base + f * FH;
        const y = fbase + 0.10;
        wbox(fu - fw * 0.5, fu + fw * 0.5, y, y + 0.08, -1.05, 0.0, L.steel, { bevel: 0.01, color: railCol });
        for (let g = 0; g < 6; g++) {
          const gu = fu - fw * 0.5 + g * fw / 5;
          wbox(gu - 0.02, gu + 0.02, y + 0.08, y + 0.10, -1.05, 0.0, L.steel, { color: [0.3, 0.3, 0.3] });
        }
        const ry = y + 1.02;
        wbox(fu - fw * 0.5, fu + fw * 0.5, ry, ry + 0.05, -1.05, -1.00, L.steel, { color: railCol });
        wbox(fu - fw * 0.5, fu + fw * 0.5, y + 0.45, y + 0.50, -1.05, -1.00, L.steel, { color: railCol });
        for (let p = 0; p <= 6; p++) {
          const pu = fu - fw * 0.5 + p * fw / 6;
          wbox(pu - 0.025, pu + 0.025, y + 0.08, ry, -1.05, -1.00, L.steel, { color: railCol });
        }
        wbox(fu - fw * 0.5, fu - fw * 0.5 + 0.05, ry, ry + 0.05, -1.05, 0.0, L.steel, { color: railCol });
        wbox(fu + fw * 0.5 - 0.05, fu + fw * 0.5, ry, ry + 0.05, -1.05, 0.0, L.steel, { color: railCol });
        if (f > 1) {
          const yPrev = base + (f - 1) * FH + 0.10;
          const steps = 9;
          for (let s = 0; s < steps; s++) {
            const t = s / (steps - 1);
            const sy = yPrev + (y - yPrev) * t;
            const su = fu + fw * 0.5 + 0.10 + t * 1.1;
            wbox(su - 0.05, su + 0.05, sy, sy + 0.05, -0.95, -0.10, L.steel, { color: [0.4, 0.38, 0.36] });
          }
          const a = wpt(fu + fw * 0.5 + 0.10, yPrev, -0.55);
          const b2 = wpt(fu + fw * 0.5 + 1.20, y, -0.55);
          batch.cyl(L.steel, a, b2, 0.04, 0.04, 4, { caps: false, color: [0.4, 0.38, 0.36] });
        }
        if (f === floors - 1) {
          for (let r = 0; r < 2; r++) {
            const ru = fu - 0.25 + r * 0.5;
            batch.cyl(L.steel, wpt(ru, y, -0.95), wpt(ru, top + 0.9, -0.95), 0.025, 0.025, 4, { caps: false, color: railCol });
          }
          for (let r = 0; r < 8; r++) {
            const ry2 = y + 0.3 + r * 0.32;
            batch.cyl(L.steel, wpt(fu - 0.25, ry2, -0.95), wpt(fu + 0.25, ry2, -0.95), 0.018, 0.018, 4, { caps: false, color: railCol });
          }
        }
      }
    }
    /* cracks */
    const nCrack = Math.floor(rng.range(0, 2 + dmg * 4));
    for (let c = 0; c < nCrack; c++) {
      let cu = rng.range(0.4, len - 0.4), cv = rng.range(base + 0.5, top - 0.5);
      const segs = 4 + Math.floor(rng.range(0, 4));
      for (let s = 0; s < segs; s++) {
        const nu = cu + rng.range(-0.25, 0.25);
        const nv = cv - rng.range(0.15, 0.45);
        const w = 0.02 + rng.range(0, 0.03);
        const a = wpt(cu - w, cv, -0.008), b2 = wpt(cu + w, cv, -0.008);
        const cc = wpt(nu + w, nv, -0.008), dd = wpt(nu - w, nv, -0.008);
        batch.quad(L.concrete, a, b2, cc, dd, { color: [0.12, 0.11, 0.10], grime: 0.6, n: sideN });
        cu = nu; cv = nv;
      }
    }
  }

  /* ================================================================ */
  /* nested detail helpers                                            */
  /* ================================================================ */
  function addWindow (uA, uB, vA, vB, depth, bars, boarded, broken) {
    const w = uB - uA, h = vB - vA;
    const fw = 0.065;
    const seed = rng.next();
    if (broken) {
      wglass(uA + fw, uB - fw, vA + fw, vB - fw, depth + 0.02, glassKind, seed);
      const nsh = 3 + Math.floor(rng.range(0, 4));
      for (let s = 0; s < nsh; s++) {
        const su = uA + fw + rng.range(0, Math.max(0.01, w - fw * 2));
        const sv = rng.chance(0.5) ? vA + fw : vB - fw;
        const sh = rng.range(0.06, 0.28);
        const sw = rng.range(0.05, 0.22);
        const a = wpt(su - sw * 0.5, sv, depth + 0.01);
        const b2 = wpt(su + sw * 0.5, sv, depth + 0.01);
        const c = wpt(su + rng.range(-sw * 0.3, sw * 0.3), sv + (sv < (vA + vB) * 0.5 ? sh : -sh), depth + 0.01);
        batch.quad(L.steel, a, b2, c, c, { color: [0.55, 0.62, 0.66], grime: 0.2, n: sideN });
      }
    } else {
      wglass(uA + fw, uB - fw, vA + fw, vB - fw, depth, glassKind, seed);
    }
    const fc = [0.72, 0.72, 0.72];
    wbox(uA, uA + fw, vA, vB, depth, depth + 0.07, frameLayer, { color: fc });
    wbox(uB - fw, uB, vA, vB, depth, depth + 0.07, frameLayer, { color: fc });
    wbox(uA, uB, vA, vA + fw, depth, depth + 0.07, frameLayer, { color: fc });
    wbox(uA, uB, vB - fw, vB, depth, depth + 0.07, frameLayer, { color: fc });
    if (w > 1.15) {
      const mu = (uA + uB) * 0.5;
      wbox(mu - 0.028, mu + 0.028, vA, vB, depth, depth + 0.055, frameLayer, { color: fc });
    }
    if (h > 1.25) {
      const mv = vA + h * 0.62;
      wbox(uA, uB, mv - 0.025, mv + 0.025, depth, depth + 0.055, frameLayer, { color: fc });
    }
    /* sill + lintel */
    wbox(uA - 0.09, uB + 0.09, vA - 0.075, vA, -0.075, T, trimLayer, { bevel: 0.018 });
    wbox(uA - 0.09, uB + 0.09, vA - 0.10, vA - 0.075, -0.075, -0.045, trimLayer, { bevel: 0.008 });
    wbox(uA - 0.06, uB + 0.06, vB, vB + 0.14, -0.035, T, trimLayer, { bevel: 0.018 });
    if (bars) {
      const nb = Math.max(3, Math.round(w / 0.22));
      for (let i = 0; i <= nb; i++) {
        const bu = uA + 0.05 + i * (w - 0.10) / nb;
        wbox(bu - 0.014, bu + 0.014, vA + 0.02, vB - 0.02, -0.075, -0.045, L.steel, { color: [0.35, 0.34, 0.33] });
      }
      wbox(uA + 0.03, uB - 0.03, vA + h * 0.33, vA + h * 0.33 + 0.03, -0.075, -0.045, L.steel, { color: [0.35, 0.34, 0.33] });
      wbox(uA + 0.03, uB - 0.03, vA + h * 0.66, vA + h * 0.66 + 0.03, -0.075, -0.045, L.steel, { color: [0.35, 0.34, 0.33] });
    }
    if (boarded) addBoards(uA + 0.04, uB - 0.04, vA, vB, -0.055);
  }

  function addBoards (uA, uB, vA, vB, w) {
    const h = vB - vA, wd = uB - uA;
    const npl = 3 + Math.floor(rng.range(0, 3));
    for (let p = 0; p < npl; p++) {
      const py = vA + 0.10 + p * (h - 0.2) / Math.max(1, npl - 1);
      const tilt = rng.range(-0.14, 0.14);
      const pw = wd * rng.range(0.9, 1.08);
      const cu = (uA + uB) * 0.5;
      const a = wpt(cu - pw * 0.5, py - 0.10, w);
      const b2 = wpt(cu + pw * 0.5, py - 0.10 + tilt, w);
      const c = wpt(cu + pw * 0.5, py + 0.10 + tilt, w);
      const d = wpt(cu - pw * 0.5, py + 0.10, w);
      batch.quad(L.wood, a, b2, c, d, { color: [0.60, 0.53, 0.43], grime: 0.4, n: sideN });
    }
    for (let p = 0; p < npl; p++) {
      const py = vA + 0.10 + p * (h - 0.2) / Math.max(1, npl - 1);
      wbox(uA + 0.06, uA + 0.10, py - 0.02, py + 0.02, w - 0.01, w + 0.01, L.steel, { color: [0.3, 0.3, 0.3] });
      wbox(uB - 0.10, uB - 0.06, py - 0.02, py + 0.02, w - 0.01, w + 0.01, L.steel, { color: [0.3, 0.3, 0.3] });
    }
  }

  function addBalcony (uA, uB, fbase) {
    const w = uB - uA;
    const proj = 1.05;
    const y0 = fbase, y1 = fbase + 0.14;
    wbox(uA - 0.10, uB + 0.10, y0, y1, -proj, 0.0, trimLayer, { bevel: 0.02 });
    wbox(uA + 0.10, uA + 0.22, y0 - 0.30, y0, -proj + 0.10, 0.0, trimLayer, { bevel: 0.015 });
    wbox(uB - 0.22, uB - 0.10, y0 - 0.30, y0, -proj + 0.10, 0.0, trimLayer, { bevel: 0.015 });
    const ry = y1 + 1.00;
    const railCol = [0.30, 0.29, 0.28];
    wbox(uA - 0.08, uB + 0.08, ry, ry + 0.05, -proj, -proj + 0.05, L.steel, { color: railCol });
    wbox(uA - 0.08, uB + 0.08, y1 + 0.42, y1 + 0.47, -proj, -proj + 0.05, L.steel, { color: railCol });
    const np = Math.max(4, Math.round(w / 0.18));
    for (let i = 0; i <= np; i++) {
      const pu = uA - 0.06 + i * (w + 0.12) / np;
      wbox(pu - 0.018, pu + 0.018, y1, ry, -proj, -proj + 0.04, L.steel, { color: railCol });
    }
    wbox(uA - 0.08, uA - 0.03, ry, ry + 0.05, -proj, 0.0, L.steel, { color: railCol });
    wbox(uB + 0.03, uB + 0.08, ry, ry + 0.05, -proj, 0.0, L.steel, { color: railCol });
    for (let i = 0; i <= 4; i++) {
      const pv = -proj + (i / 4) * proj;
      wbox(uA - 0.08, uA - 0.03, y1, ry, pv, pv + 0.04, L.steel, { color: railCol });
      wbox(uB + 0.03, uB + 0.08, y1, ry, pv, pv + 0.04, L.steel, { color: railCol });
    }
    /* door in the window opening */
    wglass(uA + 0.10, uB - 0.10, fbase + sillH, fbase + winTop, 0.10, 'apartment', rng.next());
    wbox(uA + 0.06, uA + 0.14, fbase + sillH, fbase + winTop, 0.04, 0.14, frameLayer, { color: [0.7, 0.7, 0.7] });
    wbox(uB - 0.14, uB - 0.06, fbase + sillH, fbase + winTop, 0.04, 0.14, frameLayer, { color: [0.7, 0.7, 0.7] });
    wbox(uA + 0.06, uB - 0.06, fbase + winTop - 0.08, fbase + winTop, 0.04, 0.14, frameLayer, { color: [0.7, 0.7, 0.7] });
  }

  function addAC (uA, uB, fbase) {
    const cu = (uA + uB) * 0.5;
    const aw = Math.min(0.85, winW * 0.7);
    const y0 = fbase + sillH - 0.55, y1 = fbase + sillH - 0.12;
    wbox(cu - aw * 0.5, cu + aw * 0.5, y0, y1, -0.30, 0.02, L.metal_paint, { bevel: 0.02, color: [0.78, 0.78, 0.76] });
    wbox(cu - aw * 0.5 + 0.05, cu + aw * 0.5 - 0.05, y0 + 0.05, y1 - 0.05, -0.32, -0.30, L.steel, { color: [0.35, 0.35, 0.36] });
    wbox(cu - aw * 0.5, cu - aw * 0.5 + 0.05, y0 - 0.12, y1, -0.30, 0.0, L.steel);
    wbox(cu + aw * 0.5 - 0.05, cu + aw * 0.5, y0 - 0.12, y1, -0.30, 0.0, L.steel);
  }

  /* collapsed bay: dark interior box + floor slab edges + jagged wall + rebar */
  function addHole (uA, uB, vA, vB) {
    const w = uB - uA;
    /* dark interior volume behind the opening */
    wbox(uA, uB, vA, vB, T + 0.35, T + 1.15, L.concrete, { color: [0.03, 0.03, 0.035], grime: 0.95 });
    /* floor slab edges */
    wbox(uA, uB, vA, vA + 0.20, T * 0.5, T + 0.95, L.concrete, { color: [0.30, 0.28, 0.26], grime: 0.7 });
    wbox(uA, uB, vB - 0.20, vB, T * 0.5, T + 0.95, L.concrete, { color: [0.30, 0.28, 0.26], grime: 0.7 });
    /* jagged broken wall edge */
    const n = 5 + Math.floor(rng.range(0, 4));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const uu = uA + w * t;
      const hh = rng.range(0.15, 0.5);
      const ww = rng.range(0.15, 0.4);
      if (rng.chance(0.5)) wbox(uu - ww * 0.5, uu + ww * 0.5, vA, vA + hh, 0, T, wallLayer, { bevel: 0.02 });
      else wbox(uu - ww * 0.5, uu + ww * 0.5, vB - hh, vB, 0, T, wallLayer, { bevel: 0.02 });
    }
    /* rebar */
    const nr = 3 + Math.floor(rng.range(0, 3));
    for (let k = 0; k < nr; k++) {
      const uu = uA + w * rng.next();
      const vv = rng.chance(0.5) ? vA + rng.range(0, 0.3) : vB - rng.range(0, 0.3);
      wcyl(uu, vv, 0.05, uu + rng.range(-0.2, 0.2), vv + rng.range(-0.3, 0.3), -rng.range(0.1, 0.4), 0.012, L.metal_paint, { caps: false, color: [0.45, 0.3, 0.2] });
    }
  }
}

/* ============================================================================
   Accessible shell (supermarket / garage): walls come from the interior
   builder. Here we only close the roof edge with a cornice + parapet band so
   the roof slab never hovers above a gap.
   ========================================================================== */
function buildShellFascia (batch, b, side, rng) {
  const base = b.y0 | 0;
  const top = base + 0.3;
  const isZ = (side === 'E' || side === 'W');
  const u0 = isZ ? b.z0 : b.x0;
  const u1 = isZ ? b.z1 : b.x1;
  const len = u1 - u0;
  if (len < 0.5) return;
  const T = 0.35;
  const sideN = side === 'E' ? [1, 0, 0] : side === 'W' ? [-1, 0, 0] : side === 'N' ? [0, 0, -1] : [0, 0, 1];
  const wallLayer = styleLayer(b.style);
  const trimLayer = L.concrete;
  /* u is LOCAL (0..len); wbox adds u0 itself. */
  const wbox = (uA, uB, vA, vB, wA, wB, layer, o) => {
    if (uB - uA < 1e-4 || vB - vA < 1e-4 || wB - wA < 1e-4) return;
    const ua = u0 + uA, ub = u0 + uB;
    let cx, cz, hx, hz;
    if (side === 'E') { cx = b.x1 - (wA + wB) * 0.5; cz = (ua + ub) * 0.5; hx = (wB - wA) * 0.5; hz = (ub - ua) * 0.5; }
    else if (side === 'W') { cx = b.x0 + (wA + wB) * 0.5; cz = (ua + ub) * 0.5; hx = (wB - wA) * 0.5; hz = (ub - ua) * 0.5; }
    else if (side === 'N') { cz = b.z0 + (wA + wB) * 0.5; cx = (ua + ub) * 0.5; hz = (wB - wA) * 0.5; hx = (ub - ua) * 0.5; }
    else { cz = b.z1 - (wA + wB) * 0.5; cx = (ua + ub) * 0.5; hz = (wB - wA) * 0.5; hx = (ub - ua) * 0.5; }
    batch.box(layer, cx, (vA + vB) * 0.5, cz, hx, (vB - vA) * 0.5, hz, o || {});
  };
  const wpt = (uu, v, w) => {
    const u = u0 + uu;
    if (side === 'E') return [b.x1 - w, v, u];
    if (side === 'W') return [b.x0 + w, v, u];
    if (side === 'N') return [u, v, b.z0 + w];
    return [u, v, b.z1 - w];
  };
  /* cornice band: entirely outside the interior wall plane, covers the seam */
  wbox(0, len, top - 0.55, top - 0.30, -0.20, 0.0, trimLayer, { bevel: 0.02, color: [0.78, 0.76, 0.72], grime: 0.3 });
  wbox(0, len, top - 0.30, top - 0.02, -MAX_OVH, 0.0, trimLayer, { bevel: 0.025, color: [0.80, 0.78, 0.74], grime: 0.25 });
  wbox(0, len, top - 0.02, top + 0.06, -MAX_OVH, 0.0, trimLayer, { bevel: 0.02, color: [0.82, 0.80, 0.76], grime: 0.2 });
  /* parapet */
  const ph = 0.62;
  wbox(0, len, top, top + ph, -0.02, 0.24, wallLayer, { bevel: 0.015, color: [0.72, 0.70, 0.66], grime: 0.3 });
  wbox(0, len, top + ph, top + ph + 0.10, -0.06, 0.28, trimLayer, { bevel: 0.02, color: [0.80, 0.78, 0.74], grime: 0.25 });
  /* a drain pipe per side */
  if (rng.chance(0.7)) {
    const u = clamp(rng.range(0.5, len - 0.5), 0.3, len - 0.3);
    batch.cyl(L.metal_paint, wpt(u, base - 0.4, -0.11), wpt(u, top - 0.1, -0.11), 0.055, 0.055, 6, { caps: false, color: [0.62, 0.60, 0.56] });
  }
}

/* ============================================================================
   Roof: tar slab (flush with the wall, no overhang), stair head, water tank,
   AC boxes, antennas, rubble. Built once per building (guarded by _roofs).
   The parapet is built per side by buildFacade / buildShellFascia.
   ========================================================================== */
function buildRoofOnce (batch, b, rng) {
  if (batch._roofs.has(b.id)) return;
  batch._roofs.add(b.id);
  const base = b.y0 | 0;
  const floors = b.floors | 0;
  const FH = b.floorH || 3.2;
  const top = base + (floors > 0 ? floors * FH : 0.3);
  const x0 = b.x0, x1 = b.x1, z0 = b.z0, z1 = b.z1;
  const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
  const hx = (x1 - x0) * 0.5, hz = (z1 - z0) * 0.5;
  if (hx < 0.5 || hz < 0.5) return;
  const tint = [rng.range(0.7, 0.95), rng.range(0.7, 0.95), rng.range(0.7, 0.95)];

  /* roof slab — exactly flush with the wall, zero overhang */
  batch.box(L.roof_tar, cx, top - 0.10, cz, hx, 0.10, hz, { bevel: 0.02, color: [0.62, 0.62, 0.64], grime: 0.25 });

  const shx = Math.min(3.2, hx * 0.5), shz = Math.min(2.6, hz * 0.5);
  const scx = cx + rng.range(-hx * 0.3, hx * 0.3), scz = cz + rng.range(-hz * 0.3, hz * 0.3);
  batch.box(L.concrete, scx, top + 1.15, scz, shx * 0.5, 1.15, shz * 0.5, { bevel: 0.03, color: tint, grime: 0.35 });
  batch.box(L.metal_paint, scx, top + 2.36, scz, shx * 0.5 + 0.12, 0.08, shz * 0.5 + 0.12, { bevel: 0.02, color: [0.5, 0.5, 0.5] });
  batch.box(L.metal_paint, scx, top + 1.0, scz + shz * 0.5 + 0.02, 0.45, 1.0, 0.04, { bevel: 0.01, color: [0.35, 0.36, 0.38] });

  if (rng.chance(0.55) && hx > 4 && hz > 4) {
    const tx = cx + rng.range(-hx * 0.45, hx * 0.45);
    const tz = cz + rng.range(-hz * 0.45, hz * 0.45);
    const legH = 1.5, tankR = 1.15, tankH = 2.0;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const lx = tx + Math.cos(a) * tankR * 0.8, lz = tz + Math.sin(a) * tankR * 0.8;
      batch.cyl(L.steel, [lx, top, lz], [lx, top + legH, lz], 0.07, 0.07, 5, { caps: false, color: [0.4, 0.38, 0.36] });
    }
    batch.cyl(L.metal_paint, [tx, top + legH, tz], [tx, top + legH + tankH, tz], tankR, tankR, 12, { caps: true, color: [0.62, 0.58, 0.52], grime: 0.3 });
    batch.cyl(L.metal_paint, [tx, top + legH + tankH, tz], [tx, top + legH + tankH + 0.35, tz], tankR * 1.02, tankR * 0.35, 12, { caps: true, color: [0.5, 0.46, 0.42] });
    for (let i = 1; i < 4; i++) {
      const y = top + legH + tankH * i / 4;
      batch.cyl(L.steel, [tx, y, tz], [tx, y + 0.05, tz], tankR + 0.02, tankR + 0.02, 12, { caps: false, color: [0.35, 0.34, 0.33] });
    }
  }

  const nAC = 1 + Math.floor(rng.range(0, 3));
  for (let i = 0; i < nAC; i++) {
    const ax = cx + rng.range(-hx * 0.7, hx * 0.7);
    const az = cz + rng.range(-hz * 0.7, hz * 0.7);
    const aw = rng.range(0.8, 1.6), ad = rng.range(0.6, 1.2), ah = rng.range(0.5, 1.0);
    batch.box(L.metal_paint, ax, top + ah * 0.5, az, aw * 0.5, ah * 0.5, ad * 0.5, { bevel: 0.03, color: [0.7, 0.7, 0.68], grime: 0.3 });
    batch.cyl(L.steel, [ax, top + ah, az], [ax, top + ah + 0.06, az], Math.min(aw, ad) * 0.32, Math.min(aw, ad) * 0.32, 8, { caps: true, color: [0.3, 0.3, 0.3] });
  }

  const nAnt = 1 + Math.floor(rng.range(0, 2));
  for (let i = 0; i < nAnt; i++) {
    const ax = cx + rng.range(-hx * 0.7, hx * 0.7);
    const az = cz + rng.range(-hz * 0.7, hz * 0.7);
    const h = rng.range(2.5, 6.0);
    batch.cyl(L.steel, [ax, top, az], [ax, top + h, az], 0.035, 0.02, 5, { caps: false, color: [0.45, 0.44, 0.42] });
    const nBar = 3 + Math.floor(rng.range(0, 3));
    for (let k = 0; k < nBar; k++) {
      const y = top + h * (0.55 + k * 0.12);
      const bl = rng.range(0.5, 1.3);
      batch.cyl(L.steel, [ax - bl * 0.5, y, az], [ax + bl * 0.5, y, az], 0.015, 0.015, 4, { caps: false, color: [0.45, 0.44, 0.42] });
    }
  }

  batch.box(L.metal_paint, cx - hx * 0.4, top + 0.06, cz + hz * 0.4, 0.45, 0.06, 0.45, { bevel: 0.02, color: [0.4, 0.4, 0.4] });
  const nRub = 2 + Math.floor(rng.range(0, 4));
  for (let i = 0; i < nRub; i++) {
    const rx = cx + rng.range(-hx * 0.8, hx * 0.8);
    const rz = cz + rng.range(-hz * 0.8, hz * 0.8);
    const s = rng.range(0.15, 0.5);
    batch.box(L.rubble, rx, top + s * 0.3, rz, s * 0.5, s * 0.3, s * 0.5, { yaw: rng.range(0, 6.28), bevel: 0.03, color: [0.7, 0.68, 0.64], grime: 0.4 });
  }
}

export { buildRoofOnce };
