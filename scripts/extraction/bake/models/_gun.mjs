// ---------------------------------------------------------------------------
// _gun.mjs — shared hard-surface helpers for the weapon sculptors.
//
// Conventions (bake contract):
//   * metres, Y up, muzzle towards +Z, top +Y, origin at the pistol grip.
//   * colours are sRGB 0..1 triples; material ids match gfx/surface.js.
//   * paint callbacks run as paint(x, y, z, d, out) where `out` is the mutable
//     attribute record {r,g,b,rough,metal,mat,emit}; the (x,y,z,out) form is
//     tolerated as well so the helper is safe against either call site.
//   * every helper is allocation-free in the mesher hot path (the paint
//     closures only touch module-level scratch).
// ---------------------------------------------------------------------------
import {
  box, cyl, tube, poly, lathe, torus, strap, clamp, lerp,
  noise3, fbm3, cell3, TAU,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';

const PI = Math.PI;

// material ids (aMat) -------------------------------------------------------
export const M = {
  SKIN: 0, ROT: 1, FLESH: 2, RIPSTOP: 3, CAMO: 4, CORDURA: 5, DENIM: 6,
  KNIT: 7, LEATHER: 8, RUBBER: 9, POLYMER: 10, GUNMETAL: 11, PAINT: 12,
  RUST: 13, GLASS: 14, HAIR: 15, BONE: 16, CONCRETE: 17, WOOD: 18,
  MEMBRANE: 19, EMISSIVE: 20, CLOTH: 21,
};

// sRGB palette --------------------------------------------------------------
export const C = {
  anod:    [0.050, 0.053, 0.058],   // black anodised aluminium
  anod2:   [0.072, 0.075, 0.081],   // slightly brighter black
  anod3:   [0.032, 0.033, 0.036],   // deep black / recesses
  wear:    [0.560, 0.570, 0.590],   // bare metal at worn edges
  steel:   [0.400, 0.410, 0.430],   // machined steel
  dark:    [0.022, 0.023, 0.026],   // cut interiors
  tan:     [0.400, 0.330, 0.230],   // FDE polymer furniture
  tan2:    [0.330, 0.270, 0.185],
  tan3:    [0.250, 0.205, 0.140],
  rubber:  [0.042, 0.042, 0.044],
  brass:   [0.600, 0.470, 0.190],
  copper:  [0.520, 0.290, 0.150],
  red:     [0.520, 0.055, 0.045],
  olive:   [0.185, 0.205, 0.120],
  olive2:  [0.140, 0.160, 0.090],
  yellow:  [0.700, 0.600, 0.090],
  glass:   [0.085, 0.120, 0.135],
  lens:    [0.140, 0.280, 0.200],
  dust:    [0.340, 0.300, 0.245],
  grime:   [0.080, 0.072, 0.062],
  white:   [0.720, 0.720, 0.690],
  black:   [0.018, 0.018, 0.020],
};

function sstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// sockets / sculpt ----------------------------------------------------------
export function sock(x, y, z) { return { bone: null, pos: [x, y, z] }; }

export function makeSculpt(name, sockets, extra) {
  return new Sculpt(name, { sockets, extra, aoScale: 1 });
}

// Orient a +Y-axis shape so that +Y maps onto the (unnormalised) vector n.
export function along(shape, n) {
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  const nx = n[0] / l, ny = n[1] / l, nz = n[2] / l;
  return shape.rot(Math.acos(clamp(ny, -1, 1)), Math.atan2(nx, nz), 0);
}

// Cylinders pre-rotated onto the three axes (cyl is Y-up).
export function zcyl(hh, r, round = 0) { return cyl(hh, r, round).rot(PI / 2, 0, 0); }
export function xcyl(hh, r, round = 0) { return cyl(hh, r, round).rot(0, 0, PI / 2); }
export function ycyl(hh, r, round = 0) { return cyl(hh, r, round); }

// A slotted flat-head screw / pin head sitting on a surface. ---------------
export function screw(part, x, y, z, n, r = 0.0026, o = {}) {
  const hh = o.hh === undefined ? 0.0011 : o.hh;
  const mat = o.mat === undefined ? M.GUNMETAL : o.mat;
  const col = o.color || C.steel;
  const rough = o.rough === undefined ? 0.40 : o.rough;
  const metal = o.metal === undefined ? 0.88 : o.metal;
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  const nx = n[0] / l, ny = n[1] / l, nz = n[2] / l;
  part.add(along(cyl(hh, r, 0.0004), n).at(x, y, z),
    { mat, color: col, rough, metal, k: 0.0004 });
  // the slot is cut into the outer face only
  const ox = x + nx * hh * 0.80, oy = y + ny * hh * 0.80, oz = z + nz * hh * 0.80;
  part.sub(along(box(r * 0.92, hh * 0.75, r * 0.17), n).at(ox, oy, oz),
    { k: 0.00025, mat, color: C.dark, rough: 0.62, metal: 0.70 });
}

// Picatinny rail. `y` is the mounting face, `dir` +1 grows up, -1 grows down.
export function rail(part, o) {
  const { z0, z1, y, x = 0, w = 0.021, h = 0.011, dir = 1, pitch = 0.010,
          slotW = 0.0042, slotD = 0.0045, mat = M.GUNMETAL, color = C.anod,
          rough = 0.46, metal = 0.80, k = 0.0007 } = o;
  const len = z1 - z0, cz = (z0 + z1) * 0.5;
  const hh = h * dir;
  // trapezoidal cross-section, extruded along z
  const prof = [[-w * 0.5, 0], [w * 0.5, 0], [w * 0.5 - 0.002, hh], [-w * 0.5 + 0.002, hh]];
  part.add(poly(prof, len * 0.5, 0.0008, 'z').at(x, y, cz),
    { mat, color, rough, metal, k });
  // cross slots every `pitch` metres — real geometry, not a normal map
  const n = Math.max(1, Math.round(len / pitch));
  const step = len / n;
  for (let i = 0; i < n; i++) {
    const sz = z0 + step * (i + 0.5);
    const cy = y + dir * (h - slotD * 0.5 + 0.0005);
    part.sub(box(w * 0.5 + 0.0015, slotD * 0.5, slotW * 0.5).at(x, cy, sz),
      { k: 0.0005, mat, color: C.dark, rough: 0.62, metal: 0.70 });
  }
}

// A row of M-LOK style slots cut into a flat face.
//   axis 'y' : horizontal face at y = at, slots run along z, width along x
//   axis 'x' : vertical  face at x = at, slots run along z, width along y
// `into` is +1 when the material lies above/right of the face, -1 otherwise.
export function mlok(part, o) {
  const { axis, at, into, z0, z1, y = 0, pitch = 0.038, len = 0.030,
          wid = 0.0085, depth = 0.0045, mat = M.GUNMETAL, color = C.dark,
          rough = 0.62, metal = 0.70, k = 0.0005 } = o;
  const span = z1 - z0;
  const n = Math.max(1, Math.floor(span / pitch) + 1);
  const step = n > 1 ? span / (n - 1) : 0;
  const off = into * (depth * 0.5 - 0.0012);
  const half = depth * 0.5 + 0.0012;
  for (let i = 0; i < n; i++) {
    const z = z0 + step * i;
    let cut;
    if (axis === 'y') {
      cut = box(wid * 0.5, half, len * 0.5, 0.0018).at(0, at + off, z);
    } else {
      cut = box(half, wid * 0.5, len * 0.5, 0.0018).at(at + off, y, z);
    }
    part.sub(cut, { k, mat, color, rough, metal });
  }
}

// Angled serrations cut into a vertical face at x = at.
export function serrations(part, o) {
  const { at, into, y0, y1, z0, z1, n = 6, tilt = 0.30, wid = 0.0016,
          depth = 0.0022, mat = M.GUNMETAL, color = C.dark, rough = 0.60,
          metal = 0.70, k = 0.0003 } = o;
  const step = (z1 - z0) / Math.max(1, n - 1);
  const h = (y1 - y0) * 0.5, cy = (y0 + y1) * 0.5;
  const off = into * (depth * 0.5 - 0.001);
  for (let i = 0; i < n; i++) {
    const z = z0 + step * i;
    const cut = box(depth * 0.5 + 0.001, h, wid * 0.5).rot(tilt, 0, 0)
      .at(at + off, cy, z);
    part.sub(cut, { k, mat, color, rough, metal });
  }
}

// A straight panel seam: a channel of `width` x `depth` along a-b.
export function seam(part, ax, ay, az, bx, by, bz, o = {}) {
  const { width = 0.0012, depth = 0.0009, k = 0.0003, mat = M.GUNMETAL,
          color = C.dark, rough = 0.62, metal = 0.70 } = o;
  part.groove(tube([[ax, ay, az], [bx, by, bz]], 0.0005),
    { width, depth, k, mat, color, rough, metal });
}

// Stippling: a field of small domes displaced along the surface normal.
export function stipple(part, o) {
  const { amp = 0.0005, scale = 700, region = null, cutoff = 0.0012 } = o;
  part.displace((x, y, z, d) => {
    if (d > -cutoff) return 0;
    if (region && !region(x, y, z)) return 0;
    const c = cell3(x * scale, y * scale, z * scale);
    const b = 0.42 - c.f1;
    return b > 0 ? b * amp * 1.6 : 0;
  }, amp * 1.6);
}

// Curvature-driven edge wear + dust/grime in the crevices.
// convex curvature is estimated from a 6-tap Laplacian of the part SDF:
//   curv = (mean(d at +-e) - d) / e   > 0 convex, < 0 concave
export function edgeWear(part, o = {}) {
  const { amount = 0.55, e = 0.0032, lo = 0.10, hi = 0.42, dustAmt = 0.30,
          dustLo = 0.02, dustHi = 0.30, wearColor = C.wear, dustColor = C.dust,
          seed = 0 } = o;
  return function paint(x, y, z, d, out) {
    if (out === undefined && d !== null && typeof d === 'object') { out = d; d = undefined; }
    if (!out) return;
    const dd = (typeof d === 'number' && isFinite(d)) ? d : part.distAt(x, y, z);
    let s = 0;
    s += part.distAt(x + e, y, z); s += part.distAt(x - e, y, z);
    s += part.distAt(x, y + e, z); s += part.distAt(x, y - e, z);
    s += part.distAt(x, y, z + e); s += part.distAt(x, y, z - e);
    const curv = (s / 6 - dd) / e;
    let w = sstep(lo, hi, curv) * amount;
    if (w > 0.002) {
      w *= 0.62 + 0.38 * noise3(x * 430 + seed, y * 430, z * 430);
      out.r = lerp(out.r, wearColor[0], w);
      out.g = lerp(out.g, wearColor[1], w);
      out.b = lerp(out.b, wearColor[2], w);
      out.rough = lerp(out.rough, 0.30, w * 0.85);
      out.metal = lerp(out.metal, 0.95, w * 0.85);
    }
    let g = sstep(dustLo, dustHi, -curv) * dustAmt;
    if (g > 0.002) {
      g *= clamp(0.45 + 0.55 * fbm3(x * 95 + seed, y * 95, z * 95, 3), 0, 1);
      out.r = lerp(out.r, dustColor[0], g * 0.55);
      out.g = lerp(out.g, dustColor[1], g * 0.55);
      out.b = lerp(out.b, dustColor[2], g * 0.55);
      out.rough = lerp(out.rough, 0.88, g * 0.50);
      out.metal = lerp(out.metal, 0.05, g * 0.50);
    }
  };
}

// Curved box magazine from a side profile, with side ribs and a base plate.
export function curvedMag(part, o) {
  const { z0, z1, yTop, yBot, curve = 0.030, curveBack = 0.024, width = 0.0115,
          round = 0.0022, mat = M.POLYMER, color = C.tan, rough = 0.62,
          ribs = 4, base = true, k = 0.0012 } = o;
  const n = 7;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([lerp(z1, z1 + curve, t * t), lerp(yTop, yBot, t)]);
  }
  for (let i = n; i >= 0; i--) {
    const t = i / n;
    pts.push([lerp(z0, z0 + curveBack, t * t), lerp(yTop, yBot, t)]);
  }
  part.add(poly(pts, width, round, 'x'), { mat, color, rough, metal: 0, k });
  // pressed ribs on both flanks
  for (let i = 0; i < ribs; i++) {
    const t = (i + 1) / (ribs + 1);
    const y = lerp(yTop, yBot, t);
    const zf = lerp(z1, z1 + curve, t * t);
    const zb = lerp(z0, z0 + curveBack, t * t);
    const zc = (zf + zb) * 0.5, hl = (zf - zb) * 0.5 * 0.82;
    for (let s = -1; s <= 1; s += 2) {
      part.sub(box(0.0016, 0.0009, hl).at(s * (width - 0.0004), y, zc),
        { k: 0.0004, mat, color: C.tan2, rough: 0.72, metal: 0 });
    }
  }
  if (base) {
    const zb0 = z0 + curveBack, zb1 = z1 + curve;
    part.add(box(width + 0.0022, 0.0045, (zb1 - zb0) * 0.5 + 0.004)
      .at(0, yBot - 0.001, (zb0 + zb1) * 0.5),
      { mat, color: C.tan3, rough: 0.68, metal: 0, k: 0.001 });
  }
}

// A sling loop: a wire torus whose plane is perpendicular to n.
export function slingLoop(part, x, y, z, n, r = 0.005, o = {}) {
  const wire = o.wire === undefined ? 0.0016 : o.wire;
  const mat = o.mat === undefined ? M.GUNMETAL : o.mat;
  const col = o.color || C.anod2;
  part.add(along(torus(r, wire), n).at(x, y, z),
    { mat, color: col, rough: 0.45, metal: 0.85, k: 0.0005 });
}
