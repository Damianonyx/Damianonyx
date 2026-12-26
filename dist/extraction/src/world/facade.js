import { LAYER } from '../gfx/textures.js';

/* ============================================================================
   LAST EXTRACTION — building facades
   ----------------------------------------------------------------------------
   buildFacade(batch, building, side, rng) raises one side of a closed shell with
   REAL depth: piers and spandrels form genuine openings, windows sit 0.22 m back
   in the reveal, sills project with a drip edge, cornices overhang on brackets.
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

export function buildFacade (batch, b, side, rng) {
  const T = 0.35;
  const base = b.y0 | 0;
  const floors = b.floors | 0;
  const FH = b.floorH || 3.2;
  const top = base + (floors > 0 ? floors * FH : 0.3);
  if (floors <= 0) { buildRoofOnce(batch, b, rng); return; }

  const isZ = (side === 'E' || side === 'W');
  const u0 = isZ ? b.z0 : b.x0;
  const u1 = isZ ? b.z1 : b.x1;
  const len = u1 - u0;
  if (len < 0.5) return;
  /* outward world-space normal of this facade side: every quad on the side is
     forced to face it so clockwise caller point order cannot invert the wall */
  const sideN = side === 'E' ? [1, 0, 0] : side === 'W' ? [-1, 0, 0] : side === 'N' ? [0, 0, -1] : [0, 0, 1];

  const plain = !b.fronts || b.fronts.indexOf(side) < 0;
  const wallLayer = styleLayer(b.style);
  const trimLayer = (b.style === 'brick_red' || b.style === 'brick_brown') ? L.stone : L.concrete;
  const frameLayer = L.metal_paint;
  const glassKind = (b.style === 'concrete_panel' || b.style === 'stone') ? 'office' : (b.shop ? 'shop' : 'apartment');

  const tv = rng.range(0.80, 1.0);
  const tint = [clamp(tv * rng.range(0.94, 1.06), 0, 1), clamp(tv * rng.range(0.94, 1.06), 0, 1), clamp(tv * rng.range(0.94, 1.06), 0, 1)];
  const grimeBase = rng.range(0.10, 0.30);

  /* world placement ---------------------------------------------------- */
  const wbox = (uA, uB, vA, vB, wA, wB, layer, o) => {
    if (uB - uA < 1e-4 || vB - vA < 1e-4 || wB - wA < 1e-4) return;
    let cx, cz, hx, hz;
    if (side === 'E') { cx = b.x1 - (wA + wB) * 0.5; cz = (uA + uB) * 0.5; hx = (wB - wA) * 0.5; hz = (uB - uA) * 0.5; }
    else if (side === 'W') { cx = b.x0 + (wA + wB) * 0.5; cz = (uA + uB) * 0.5; hx = (wB - wA) * 0.5; hz = (uB - uA) * 0.5; }
    else if (side === 'N') { cz = b.z0 + (wA + wB) * 0.5; cx = (uA + uB) * 0.5; hz = (wB - wA) * 0.5; hx = (uB - uA) * 0.5; }
    else { cz = b.z1 - (wA + wB) * 0.5; cx = (uA + uB) * 0.5; hz = (wB - wA) * 0.5; hx = (uB - uA) * 0.5; }
    const oo = o || {};
    if (oo.color === undefined) oo.color = tint;
    if (oo.grime === undefined) oo.grime = grimeBase;
    batch.box(layer, cx, (vA + vB) * 0.5, cz, hx, (vB - vA) * 0.5, hz, oo);
  };

  const wpt = (u, v, w) => {
    if (side === 'E') return [b.x1 - w, v, u];
    if (side === 'W') return [b.x0 + w, v, u];
    if (side === 'N') return [u, v, b.z0 + w];
    return [u, v, b.z1 - w];
  };

  const flip = (bb, d) => { const t = bb; bb = d; d = t; return [bb, d]; };

  const wquad = (uA, uB, vA, vB, w, kind, seed) => {
    let a = wpt(uA, vA, w), bb = wpt(uB, vA, w), c = wpt(uB, vB, w), d = wpt(uA, vB, w);
    if (side === 'E' || side === 'N') { const t = bb; bb = d; d = t; }
    batch.window(kind, a, bb, c, d, seed);
  };

  const wpanel = (uA, uB, vA, vB, w, layer, o) => {
    let a = wpt(uA, vA, w), bb = wpt(uB, vA, w), c = wpt(uB, vB, w), d = wpt(uA, vB, w);
    if (side === 'E' || side === 'N') { const t = bb; bb = d; d = t; }
    batch.quad(layer, a, bb, c, d, Object.assign({}, o, { n: sideN }));
  };

  /* bay rhythm --------------------------------------------------------- */
  const bayTarget = rng.range(3.0, 3.7);
  const nBays = Math.max(1, Math.round(len / bayTarget));
  const bw = len / nBays;
  const pierW = clamp(bw * 0.26, 0.42, 0.95);
  const winW = bw - pierW;
  const sillH = 0.92;
  const winH = clamp(FH - sillH - 0.85, 1.05, 1.75);
  const recess = 0.22;
  const sillBot = sillH - 0.07;
  const headTop = sillH + winH + 0.14;
  const doorBay = Math.floor(rng.range(0, nBays));
  const balconySide = rng.chance(0.55);
  const acChance = rng.range(0.10, 0.28);
  const boardChance = 0.10 + (b.damage || 0.4) * 0.22;
  const brokenChance = 0.08 + (b.damage || 0.4) * 0.20;

  /* --------------------------------------------------------------------- */
  /* PLAIN SIDES                                                           */
  /* --------------------------------------------------------------------- */
  if (plain) {
    for (let f = 0; f < floors; f++) {
      const fbase = base + f * FH;
      wbox(0, len, fbase, fbase + FH, 0, T, wallLayer, { bevel: 0.012 });
      const nb = Math.max(1, Math.round(len / 4.2));
      for (let i = 0; i < nb; i++) {
        const cu = (i + 0.5) * (len / nb);
        const w = Math.min(1.5, (len / nb) * 0.45);
        const vA = fbase + sillH, vB = fbase + sillH + winH;
        wbox(cu - w * 0.5 - 0.08, cu + w * 0.5 + 0.08, vA - 0.08, vB + 0.08, 0, 0.10, trimLayer, { bevel: 0.01 });
        wquad(cu - w * 0.5, cu + w * 0.5, vA, vB, 0.10, glassKind, rng.next());
        wbox(cu - w * 0.5 - 0.12, cu + w * 0.5 + 0.12, vA - 0.14, vA - 0.02, -0.06, T, trimLayer, { bevel: 0.012 });
      }
    }
    wbox(0, len, top - 0.30, top, -0.16, T, trimLayer, { bevel: 0.02 });
    wbox(0, len, top, top + 0.55, 0, 0.24, wallLayer, { bevel: 0.015 });
    wbox(0, len, top + 0.55, top + 0.66, -0.05, 0.28, trimLayer, { bevel: 0.015 });
    const du = rng.range(0.5, len - 0.5);
    wbox(du - 0.09, du + 0.09, base, top, -0.10, 0.02, L.metal_paint, { bevel: 0.01 });
    for (let v = base + 1.2; v < top; v += 2.4) wbox(du - 0.14, du + 0.14, v, v + 0.06, -0.13, 0.0, L.metal_paint);
    buildRoofOnce(batch, b, rng);
    return;
  }

  /* --------------------------------------------------------------------- */
  /* GROUND FLOOR                                                          */
  /* --------------------------------------------------------------------- */
  const gBase = base;
  const gTop = base + FH;
  const gOpen = b.shop ? 3.05 : 2.62;

  wbox(0, len, gTop - 0.22, gTop + 0.06, -0.07, T, trimLayer, { bevel: 0.018 });

  for (let i = 0; i < nBays; i++) {
    const uA = i * bw + pierW * 0.5;
    const uB = (i + 1) * bw - pierW * 0.5;
    const isDoor = (i === doorBay);
    const r = rng.next();

    if (b.shop) {
      const openTop = gBase + gOpen;
      wbox(uA, uB, openTop, gTop, 0, T, wallLayer, { bevel: 0.012 });
      if (isDoor) {
        wbox(uA, uB, gBase, gBase + 0.12, 0, T, trimLayer, { bevel: 0.01 });
        wquad(uA + 0.10, uB - 0.10, gBase + 0.12, gBase + 2.45, 0.16, 'shop', rng.next());
        wbox(uA + 0.06, uA + 0.14, gBase + 0.12, gBase + 2.5, 0.10, 0.20, frameLayer, { bevel: 0.008 });
        wbox(uB - 0.14, uB - 0.06, gBase + 0.12, gBase + 2.5, 0.10, 0.20, frameLayer, { bevel: 0.008 });
        wbox(uA + 0.06, uB - 0.06, gBase + 2.42, gBase + 2.50, 0.10, 0.20, frameLayer, { bevel: 0.008 });
        wbox(uA - 0.25, uB + 0.25, gBase + 2.62, gBase + 2.74, -0.85, 0.10, L.metal_paint, { bevel: 0.02 });
        wbox(uA - 0.25, uB + 0.25, gBase + 2.50, gBase + 2.62, -0.85, -0.78, L.metal_paint, { bevel: 0.01 });
        wbox(uA - 0.2, uB + 0.2, gBase, gBase + 0.15, -0.55, 0.0, trimLayer, { bevel: 0.02 });
        if (rng.chance(0.5)) wbox(uA, uB, gBase + 3.25, gBase + 3.75, -0.10, 0.02, L.metal_paint, { bevel: 0.01, color: [0.55, 0.5, 0.45] });
      } else if (r < 0.42) {
        wbox(uA, uB, gBase, gBase + 0.10, 0, T, trimLayer, { bevel: 0.01 });
        wbox(uA + 0.05, uB - 0.05, gBase + 0.10, gBase + gOpen - 0.10, 0.14, 0.20, L.corrugated, { bevel: 0.008, color: [0.85, 0.85, 0.88] });
        wbox(uA - 0.06, uB + 0.06, gBase + gOpen - 0.10, gBase + gOpen + 0.22, -0.10, 0.24, L.metal_paint, { bevel: 0.015 });
        wpanel(uA, uB, gBase + 0.1, gBase + gOpen - 0.1, 0.135, L.concrete, { color: [0.35, 0.33, 0.30], grime: 0.55 });
      } else if (r < 0.78) {
        wbox(uA, uB, gBase, gBase + 0.10, 0, T, trimLayer, { bevel: 0.01 });
        wquad(uA + 0.08, uB - 0.08, gBase + 0.10, gBase + gOpen - 0.10, 0.18, 'shop', rng.next());
        const npl = 3 + Math.floor(rng.range(0, 3));
        for (let p = 0; p < npl; p++) {
          const py = gBase + 0.25 + p * (gOpen - 0.5) / Math.max(1, npl - 1);
          const tilt = rng.range(-0.16, 0.16);
          const pw = winW * rng.range(0.85, 1.05);
          const cu = (uA + uB) * 0.5;
          let a = wpt(cu - pw * 0.5, py - 0.11, -0.06);
          let bb = wpt(cu + pw * 0.5, py - 0.11 + tilt, -0.06);
          let c = wpt(cu + pw * 0.5, py + 0.11 + tilt, -0.06);
          let d = wpt(cu - pw * 0.5, py + 0.11, -0.06);
          if (side === 'E' || side === 'N') { const t = bb; bb = d; d = t; }
          batch.quad(L.wood, a, bb, c, d, { color: [0.62, 0.55, 0.45], grime: 0.35, n: sideN });
        }
        wbox(uA - 0.06, uB + 0.06, gBase + gOpen - 0.10, gBase + gOpen + 0.16, -0.08, T, trimLayer, { bevel: 0.015 });
      } else {
        wbox(uA, uB, gBase, gBase + 0.10, 0, T, trimLayer, { bevel: 0.01 });
        wquad(uA + 0.08, uB - 0.08, gBase + 0.10, gBase + gOpen - 0.10, 0.22, 'shop', rng.next());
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
        wquad(uA + 0.10, uB - 0.10, gBase + 0.10, gBase + 2.35, 0.16, 'apartment', rng.next());
        wbox(uA + 0.05, uA + 0.13, gBase + 0.10, gBase + 2.40, 0.10, 0.20, frameLayer, { bevel: 0.008 });
        wbox(uB - 0.13, uB - 0.05, gBase + 0.10, gBase + 2.40, 0.10, 0.20, frameLayer, { bevel: 0.008 });
        wbox(uA + 0.05, uB - 0.05, gBase + 2.32, gBase + 2.40, 0.10, 0.20, frameLayer, { bevel: 0.008 });
        wbox(uA - 0.22, uB + 0.22, gBase + 2.55, gBase + 2.66, -0.70, 0.08, trimLayer, { bevel: 0.02 });
        wbox(uA - 0.22, uB + 0.22, gBase + 2.44, gBase + 2.55, -0.70, -0.64, trimLayer, { bevel: 0.01 });
        wbox(uA - 0.25, uB + 0.25, gBase, gBase + 0.16, -0.60, 0.0, trimLayer, { bevel: 0.02 });
        wbox(uA - 0.15, uB + 0.15, gBase + 0.16, gBase + 0.30, -0.35, 0.0, trimLayer, { bevel: 0.02 });
        wbox(uA + 0.02, uA + 0.16, gBase + 1.55, gBase + 1.72, -0.03, 0.0, L.steel, { color: [0.75, 0.72, 0.6] });
      } else {
        wbox(uA, uB, gBase, gBase + sillBot, 0, T, wallLayer, { bevel: 0.012 });
        wbox(uA, uB, headTop, gTop, 0, T, wallLayer, { bevel: 0.012 });
        addWindow(uA, uB, gBase + sillH, gBase + sillH + winH, recess, true, false, false);
      }
    }
  }

  for (let i = 0; i <= nBays; i++) {
    const c = i * bw;
    const a = Math.max(0, c - pierW * 0.5), b2 = Math.min(len, c + pierW * 0.5);
    if (b2 - a > 0.02) wbox(a, b2, gBase, gTop, 0, T, wallLayer, { bevel: 0.014 });
  }

  /* --------------------------------------------------------------------- */
  /* UPPER FLOORS                                                          */
  /* --------------------------------------------------------------------- */
  for (let f = 1; f < floors; f++) {
    const fbase = base + f * FH;
    if (f > 1 || b.style === 'stone') wbox(0, len, fbase - 0.10, fbase + 0.05, -0.055, T, trimLayer, { bevel: 0.014 });
    for (let i = 0; i < nBays; i++) {
      const uA = i * bw + pierW * 0.5;
      const uB = (i + 1) * bw - pierW * 0.5;
      wbox(uA, uB, fbase, fbase + sillBot, 0, T, wallLayer, { bevel: 0.012 });
      wbox(uA, uB, fbase + headTop, fbase + FH, 0, T, wallLayer, { bevel: 0.012 });
      const rr = rng.next();
      const boarded = rr < boardChance;
      const broken = !boarded && rr < boardChance + brokenChance;
      addWindow(uA, uB, fbase + sillH, fbase + sillH + winH, recess, false, boarded, broken);
      if (balconySide && f >= 1 && f < floors - 1 && rng.chance(0.22) && !boarded) addBalcony(uA, uB, fbase, fbase + 0.14);
      if (rng.chance(acChance)) {
        const cu = (uA + uB) * 0.5;
        const aw = Math.min(0.85, winW * 0.7);
        wbox(cu - aw * 0.5, cu + aw * 0.5, fbase + sillH - 0.52, fbase + sillH - 0.10, -0.34, 0.02, L.metal_paint, { bevel: 0.02, color: [0.78, 0.78, 0.76] });
        wbox(cu - aw * 0.5 + 0.05, cu + aw * 0.5 - 0.05, fbase + sillH - 0.47, fbase + sillH - 0.15, -0.36, -0.34, L.steel, { color: [0.35, 0.35, 0.36] });
        wbox(cu - aw * 0.5, cu - aw * 0.5 + 0.05, fbase + sillH - 0.62, fbase + sillH - 0.10, -0.34, 0.0, L.steel);
        wbox(cu + aw * 0.5 - 0.05, cu + aw * 0.5, fbase + sillH - 0.62, fbase + sillH - 0.10, -0.34, 0.0, L.steel);
      }
      if (broken && rng.chance(0.6)) {
        const cu = (uA + uB) * 0.5;
        const sw = winW * 0.9;
        wpanel(cu - sw * 0.5, cu + sw * 0.5, fbase + headTop, fbase + FH, -0.012, L.concrete, { color: [0.16, 0.15, 0.14], grime: 0.75 });
      }
    }
    for (let i = 0; i <= nBays; i++) {
      const c = i * bw;
      const a = Math.max(0, c - pierW * 0.5), b2 = Math.min(len, c + pierW * 0.5);
      if (b2 - a > 0.02) wbox(a, b2, fbase, fbase + FH, 0, T, wallLayer, { bevel: 0.014 });
    }
  }

  /* --------------------------------------------------------------------- */
  /* PILASTERS / QUOINS                                                    */
  /* --------------------------------------------------------------------- */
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

  /* --------------------------------------------------------------------- */
  /* CORNICE + PARAPET                                                     */
  /* --------------------------------------------------------------------- */
  wbox(0, len, top - 0.42, top - 0.20, -0.10, T, trimLayer, { bevel: 0.02 });
  wbox(0, len, top - 0.20, top - 0.02, -0.26, T, trimLayer, { bevel: 0.025 });
  wbox(0, len, top - 0.02, top + 0.06, -0.32, T, trimLayer, { bevel: 0.02 });
  const nBr = Math.max(2, Math.round(len / 1.6));
  for (let i = 0; i < nBr; i++) {
    const cu = (i + 0.5) * (len / nBr);
    wbox(cu - 0.09, cu + 0.09, top - 0.46, top - 0.20, -0.20, 0.0, trimLayer, { bevel: 0.015 });
  }
  const ph = 0.62;
  wbox(0, len, top, top + ph, 0, 0.24, wallLayer, { bevel: 0.015 });
  wbox(0, len, top + ph, top + ph + 0.10, -0.06, 0.28, trimLayer, { bevel: 0.02 });
  const dmg = b.damage || 0.4;
  const nChunk = Math.floor(rng.range(0, 1 + dmg * 3));
  for (let c = 0; c < nChunk; c++) {
    const cu = rng.range(0.5, len - 0.5);
    const cw = rng.range(0.6, 1.8);
    const a = Math.max(0, cu - cw * 0.5), b2 = Math.min(len, cu + cw * 0.5);
    wpanel(a, b2, top + 0.02, top + ph, -0.012, L.rubble, { color: [0.55, 0.5, 0.45], grime: 0.5 });
    wbox(a, b2, top + ph - 0.10, top + ph, -0.02, 0.10, L.brick_red, { bevel: 0.01, color: [0.8, 0.7, 0.65] });
    const nr = 2 + Math.floor(rng.range(0, 3));
    for (let r = 0; r < nr; r++) {
      const ru = a + (b2 - a) * (r + 0.5) / nr;
      const p0 = wpt(ru, top + ph - 0.05, 0.06);
      const p1 = wpt(ru + rng.range(-0.05, 0.05), top + ph + rng.range(0.15, 0.42), 0.06 + rng.range(-0.05, 0.05));
      batch.cyl(L.metal_paint, p0, p1, 0.012, 0.012, 4, { caps: false, color: [0.45, 0.3, 0.2] });
    }
  }

  /* --------------------------------------------------------------------- */
  /* DRAIN PIPES, VENTS, DISHES, SIGNS                                     */
  /* --------------------------------------------------------------------- */
  const nPipes = Math.max(1, Math.round(len / 14));
  for (let p = 0; p < nPipes; p++) {
    const u = clamp(rng.range(0.5, len - 0.5), 0.3, len - 0.3);
    const p0 = wpt(u, base + 0.1, -0.11);
    const p1 = wpt(u, top - 0.1, -0.11);
    batch.cyl(L.metal_paint, p0, p1, 0.055, 0.055, 6, { caps: false, color: [0.62, 0.60, 0.56] });
    wbox(u - 0.14, u + 0.14, top - 0.42, top - 0.10, -0.20, -0.02, L.metal_paint, { bevel: 0.015, color: [0.6, 0.58, 0.54] });
    for (let v = base + 1.0; v < top - 0.5; v += 2.2) wbox(u - 0.09, u + 0.09, v, v + 0.05, -0.13, 0.0, L.steel, { color: [0.4, 0.4, 0.4] });
    wbox(u - 0.16, u + 0.16, base, base + 0.12, -0.22, 0.0, trimLayer, { bevel: 0.02 });
  }
  const nVent = Math.max(1, Math.round(len / 9));
  for (let v = 0; v < nVent; v++) {
    const u = clamp(rng.range(0.6, len - 0.6), 0.4, len - 0.4);
    const vv = base + rng.range(1.2, Math.max(1.4, top - base - 1.0));
    wbox(u - 0.22, u + 0.22, vv, vv + 0.34, -0.10, 0.0, L.metal_paint, { bevel: 0.015, color: [0.55, 0.55, 0.55] });
    for (let l = 0; l < 3; l++) wbox(u - 0.18, u + 0.18, vv + 0.05 + l * 0.09, vv + 0.08 + l * 0.09, -0.12, -0.10, L.steel);
  }
  if (rng.chance(0.7)) {
    const u = clamp(rng.range(1.0, len - 1.0), 0.6, len - 0.6);
    const vv = base + rng.range(2.0, Math.max(2.2, top - base - 1.2));
    const c = wpt(u, vv, -0.30);
    const dir = vnorm([side === 'E' ? 0.5 : side === 'W' ? -0.5 : 0, 0.85, side === 'N' ? -0.5 : side === 'S' ? 0.5 : 0]);
    batch.cyl(L.metal_paint, c, [c[0] + dir[0] * 0.22, c[1] + dir[1] * 0.22, c[2] + dir[2] * 0.22], 0.26, 0.05, 8, { caps: true, color: [0.8, 0.8, 0.78] });
    wbox(u - 0.03, u + 0.03, vv - 0.03, vv + 0.03, -0.30, 0.0, L.steel);
  }
  if (b.sign && rng.chance(0.5)) {
    const u = clamp(rng.range(1.5, len - 1.5), 1.0, len - 1.0);
    const vv = base + rng.range(3.4, Math.max(3.6, top - base - 1.0));
    const n = side === 'E' ? [1, 0, 0] : side === 'W' ? [-1, 0, 0] : side === 'N' ? [0, 0, -1] : [0, 0, 1];
    const p = wpt(u, vv, -0.16);
    batch.sign(b.sign, p[0], p[1], p[2], n[0], n[1], n[2], Math.min(3.2, winW * 1.6), { glow: rng.chance(0.35) });
    wbox(u - 0.05, u + 0.05, vv - 0.05, vv + 0.05, -0.16, 0.0, L.steel);
  }

  /* --------------------------------------------------------------------- */
  /* FIRE ESCAPE                                                           */
  /* --------------------------------------------------------------------- */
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
        const bb = wpt(fu + fw * 0.5 + 1.20, y, -0.55);
        batch.cyl(L.steel, a, bb, 0.04, 0.04, 4, { caps: false, color: [0.4, 0.38, 0.36] });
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

  /* --------------------------------------------------------------------- */
  /* CRACKS                                                                */
  /* --------------------------------------------------------------------- */
  const nCrack = Math.floor(rng.range(0, 2 + dmg * 4));
  for (let c = 0; c < nCrack; c++) {
    let cu = rng.range(0.4, len - 0.4), cv = rng.range(base + 0.5, top - 0.5);
    const segs = 4 + Math.floor(rng.range(0, 4));
    for (let s = 0; s < segs; s++) {
      const nu = cu + rng.range(-0.25, 0.25);
      const nv = cv - rng.range(0.15, 0.45);
      const w = 0.02 + rng.range(0, 0.03);
      let a = wpt(cu - w, cv, -0.008), bb = wpt(cu + w, cv, -0.008);
      let cc = wpt(nu + w, nv, -0.008), dd = wpt(nu - w, nv, -0.008);
      if (side === 'E' || side === 'N') { const t = bb; bb = dd; dd = t; }
      batch.quad(L.concrete, a, bb, cc, dd, { color: [0.12, 0.11, 0.10], grime: 0.6, n: sideN });
      cu = nu; cv = nv;
    }
  }

  buildRoofOnce(batch, b, rng);

  /* ===================================================================== */
  /* nested helpers                                                        */
  /* ===================================================================== */
  function addWindow (uA, uB, vA, vB, depth, bars, boarded, broken) {
    const w = uB - uA, h = vB - vA;
    const fw = 0.065;
    const seed = rng.next();
    const isBroken = !!broken;
    const isBoarded = !!boarded;

    if (isBroken) {
      wquad(uA + fw, uB - fw, vA + fw, vB - fw, depth + 0.02, glassKind, seed);
      const nsh = 3 + Math.floor(rng.range(0, 4));
      for (let s = 0; s < nsh; s++) {
        const su = uA + fw + rng.range(0, w - fw * 2);
        const sv = rng.chance(0.5) ? vA + fw : vB - fw;
        const sh = rng.range(0.06, 0.28);
        const sw = rng.range(0.05, 0.22);
        let a = wpt(su - sw * 0.5, sv, depth + 0.01);
        let bb = wpt(su + sw * 0.5, sv, depth + 0.01);
        let cc = wpt(su + rng.range(-sw * 0.3, sw * 0.3), sv + (sv < (vA + vB) * 0.5 ? sh : -sh), depth + 0.01);
        if (side === 'E' || side === 'N') { const t = bb; bb = cc; cc = t; }
        batch.quad(L.steel, a, bb, cc, cc, { color: [0.55, 0.62, 0.66], grime: 0.2, n: sideN });
      }
    } else {
      wquad(uA + fw, uB - fw, vA + fw, vB - fw, depth, glassKind, seed);
    }

    wbox(uA, uA + fw, vA, vB, depth, depth + 0.07, frameLayer, { color: [0.72, 0.72, 0.72] });
    wbox(uB - fw, uB, vA, vB, depth, depth + 0.07, frameLayer, { color: [0.72, 0.72, 0.72] });
    wbox(uA, uB, vA, vA + fw, depth, depth + 0.07, frameLayer, { color: [0.72, 0.72, 0.72] });
    wbox(uA, uB, vB - fw, vB, depth, depth + 0.07, frameLayer, { color: [0.72, 0.72, 0.72] });
    if (w > 1.15) {
      const mu = (uA + uB) * 0.5;
      wbox(mu - 0.028, mu + 0.028, vA, vB, depth, depth + 0.055, frameLayer, { color: [0.72, 0.72, 0.72] });
    }
    if (h > 1.25) {
      const mv = vA + h * 0.62;
      wbox(uA, uB, mv - 0.025, mv + 0.025, depth, depth + 0.055, frameLayer, { color: [0.72, 0.72, 0.72] });
    }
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

    if (isBoarded) {
      const npl = 3 + Math.floor(rng.range(0, 3));
      for (let p = 0; p < npl; p++) {
        const py = vA + 0.10 + p * (h - 0.2) / Math.max(1, npl - 1);
        const tilt = rng.range(-0.14, 0.14);
        const pw = w * rng.range(0.9, 1.08);
        const cu = (uA + uB) * 0.5;
        let a = wpt(cu - pw * 0.5, py - 0.10, -0.055);
        let bb = wpt(cu + pw * 0.5, py - 0.10 + tilt, -0.055);
        let cc = wpt(cu + pw * 0.5, py + 0.10 + tilt, -0.055);
        let dd = wpt(cu - pw * 0.5, py + 0.10, -0.055);
        if (side === 'E' || side === 'N') { const t = bb; bb = dd; dd = t; }
        batch.quad(L.wood, a, bb, cc, dd, { color: [0.60, 0.53, 0.43], grime: 0.4, n: sideN });
      }
      for (let p = 0; p < npl; p++) {
        const py = vA + 0.10 + p * (h - 0.2) / Math.max(1, npl - 1);
        wbox(uA + 0.08, uA + 0.12, py - 0.02, py + 0.02, -0.065, -0.055, L.steel, { color: [0.3, 0.3, 0.3] });
        wbox(uB - 0.12, uB - 0.08, py - 0.02, py + 0.02, -0.065, -0.055, L.steel, { color: [0.3, 0.3, 0.3] });
      }
    }
  }

  function addBalcony (uA, uB, y0, y1) {
    const w = uB - uA;
    const proj = 1.15;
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
    wquad(uA + 0.12, uB - 0.12, y1, y1 + 2.15, 0.10, 'apartment', rng.next());
    wbox(uA + 0.06, uA + 0.14, y1, y1 + 2.2, 0.04, 0.14, frameLayer, { color: [0.7, 0.7, 0.7] });
    wbox(uB - 0.14, uB - 0.06, y1, y1 + 2.2, 0.04, 0.14, frameLayer, { color: [0.7, 0.7, 0.7] });
    wbox(uA + 0.06, uB - 0.06, y1 + 2.12, y1 + 2.20, 0.04, 0.14, frameLayer, { color: [0.7, 0.7, 0.7] });
  }
}

/* ============================================================================
   Roof: parapet, tar roof, stair head, water tank, AC boxes, antennas.
   Built once per building (guarded by batch._roofs).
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

  batch.box(L.roof_tar, cx, top - 0.10, cz, hx, 0.10, hz, { bevel: 0.02, color: [0.62, 0.62, 0.64], grime: 0.25 });
  const ph = 0.55, pt = 0.22;
  const py = top + ph * 0.5;
  batch.box(L.concrete, cx, py, z0 + pt * 0.5, hx, ph * 0.5, pt * 0.5, { bevel: 0.02, color: tint, grime: 0.3 });
  batch.box(L.concrete, cx, py, z1 - pt * 0.5, hx, ph * 0.5, pt * 0.5, { bevel: 0.02, color: tint, grime: 0.3 });
  batch.box(L.concrete, x0 + pt * 0.5, py, cz, pt * 0.5, ph * 0.5, hz - pt, { bevel: 0.02, color: tint, grime: 0.3 });
  batch.box(L.concrete, x1 - pt * 0.5, py, cz, pt * 0.5, ph * 0.5, hz - pt, { bevel: 0.02, color: tint, grime: 0.3 });
  batch.box(L.stone, cx, top + ph + 0.05, z0 + pt * 0.5, hx + 0.04, 0.05, pt * 0.5 + 0.04, { bevel: 0.015, color: [0.8, 0.78, 0.74] });
  batch.box(L.stone, cx, top + ph + 0.05, z1 - pt * 0.5, hx + 0.04, 0.05, pt * 0.5 + 0.04, { bevel: 0.015, color: [0.8, 0.78, 0.74] });
  batch.box(L.stone, x0 + pt * 0.5, top + ph + 0.05, cz, pt * 0.5 + 0.04, 0.05, hz - pt, { bevel: 0.015, color: [0.8, 0.78, 0.74] });
  batch.box(L.stone, x1 - pt * 0.5, top + ph + 0.05, cz, pt * 0.5 + 0.04, 0.05, hz - pt, { bevel: 0.015, color: [0.8, 0.78, 0.74] });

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
