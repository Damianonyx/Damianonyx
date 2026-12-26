import * as THREE from 'three';
import { box, cyl } from './geo.js';
import { makePart, signQuad, lotToWorld } from './lots.js';

/* ================================================================== */
/*  MIAMI VELOCITY — Art Deco beachfront hotels                       */
/*  Left side of Ocean Drive (s 20..745) + Final Corner (s 2170..2320) */
/* ================================================================== */

/* ------------------------------------------------------------------ */
/*  build-time geometry cache (everything is merged by Batch later)    */
/* ------------------------------------------------------------------ */
const _cache = new Map();
function G(key, make) {
  let g = _cache.get(key);
  if (g === undefined) { g = make(); _cache.set(key, g); }
  return g;
}
const n2 = (v) => String(Math.round(v * 100) / 100);
const B = (w, h, d) => G('b' + n2(w) + ',' + n2(h) + ',' + n2(d), () => box(w, h, d));
const CY = (rt, rb, h, s) => G('c' + n2(rt) + ',' + n2(rb) + ',' + n2(h) + ',' + s, () => cyl(rt, rb, h, s));
const ARC = (r, h, s, t0, tl) => G('a' + n2(r) + ',' + n2(h) + ',' + s + ',' + n2(t0) + ',' + n2(tl),
  () => new THREE.CylinderGeometry(r, r, h, s, 1, true, t0, tl));
const CONE = (r, h, s) => G('k' + n2(r) + ',' + n2(h) + ',' + s, () => new THREE.ConeGeometry(r, h, s, 1, false));

const _ca = new THREE.Color(), _cb = new THREE.Color();
function mix(a, b, t) { _ca.setHex(a); _cb.setHex(b); _ca.lerp(_cb, t); return _ca.getHex(); }

/* ------------------------------------------------------------------ */
/*  pastel palettes — base wall / strong accent / neon tube colour      */
/* ------------------------------------------------------------------ */
const PALETTES = [
  { base: 0xf6b3b8, accent: 0xff4d3d, neon: 0xff2d6f },   // flamingo / coral
  { base: 0xb5e2d0, accent: 0x0fb5a6, neon: 0x00ffd0 },   // mint / turquoise
  { base: 0xfbe6a6, accent: 0x1b3fa0, neon: 0xffc21a },   // butter / navy
  { base: 0xb3dcee, accent: 0x0a6f8f, neon: 0x2ad2ff },   // sky / teal
  { base: 0xfbcfa8, accent: 0xe8452f, neon: 0xff7a1a },   // peach / coral
  { base: 0xd6c6ec, accent: 0x4b2fa8, neon: 0xb06bff },   // lavender / navy
  { base: 0xfbf7ef, accent: 0x0aa6b8, neon: 0x00e0ff },   // white / turquoise
];

const TRIM = 0xfbf7ef;
const GLASS = 0x9fb6c6;
const DARK = 0x2b3038;

/* ================================================================== */
/*  one hotel                                                          */
/* ================================================================== */
function hotel(ctx, lot, idx, depth) {
  const { rng, batch } = ctx;
  const { x, z, h, w } = lot;
  const part = makePart(batch, x, z, h);
  const P = (lx, ly, lz, g, m, o) => part(lx, ly, lz, g, m, o || {});

  /* ---------------- parametric shell ---------------- */
  const floors = rng.int(3, 5);
  const groundH = 3.7;
  const fh = 3.3;
  const upper = floors - 1;
  const H = groundH + upper * fh;
  const pal = PALETTES[(idx * 3 + 1) % PALETTES.length];
  const BASE = pal.base, ACC = pal.accent, NEON = pal.neon;
  const SOFT = mix(BASE, ACC, 0.30);

  const rounded = rng.chance(0.62);
  const r = rounded ? Math.round(rng.range(1.15, 1.85) * 20) / 20 : 0.5;
  const recess = 1.9;                 // ground-floor arcade setback
  const fw = w - 2 * r;               // flat frontage width
  const pier = 0.55;
  const sillH = 0.85, headH = 0.62;
  const winH = fh - sillH - headH;
  const glassW = fw - 2 * pier;
  const nMul = Math.max(3, Math.round(glassW / 2.1));
  const portholes = rng.chance(0.45);
  const pw = 3.2, pd = 0.95;          // central pylon

  /* ================================================================ */
  /*  GROUND FLOOR — recessed arcade, storefronts, columns, canopy     */
  /* ================================================================ */
  const tz0 = -recess - 0.2, tz1 = 0.45;
  P(0, 0.11, (tz0 + tz1) * 0.5, B(w + 0.5, 0.22, tz1 - tz0), 'concrete', { color: 0xd6cdbd });
  P(0, groundH * 0.5, -(depth + recess) * 0.5, B(w, groundH, depth - recess), 'plaster', { color: mix(BASE, 0x000000, 0.06) });

  const nBays = Math.max(3, Math.round(w / 4.6));
  const bayW = w / nBays;
  for (let k = 0; k < nBays; k++) {
    const lx = -w * 0.5 + bayW * (k + 0.5);
    const gz = -recess + 0.07;
    P(lx, 1.62, gz, B(bayW - 0.5, 2.65, 0.1), 'shopglass', { color: 0xffe6bd });
    P(lx, 0.15, gz + 0.02, B(bayW - 0.3, 0.3, 0.16), 'paint', { color: ACC });
    P(lx, 3.05, gz + 0.02, B(bayW - 0.3, 0.22, 0.16), 'paint', { color: TRIM });
    P(lx, 1.62, gz + 0.03, B(0.09, 2.65, 0.14), 'paint', { color: TRIM });
    P(lx, 3.42, -recess + 0.1, B(bayW, 0.5, 0.2), 'paint', { color: ACC });
  }
  // colonnade
  for (let k = 0; k <= nBays; k++) {
    const lx = -w * 0.5 + bayW * k;
    if (Math.abs(lx) < 1.95) continue;
    P(lx, 0.22 + (groundH - 0.44) * 0.5, -0.35, B(0.44, groundH - 0.44, 0.44), 'paint', { color: TRIM });
    P(lx, 0.11, -0.35, B(0.66, 0.22, 0.66), 'paint', { color: TRIM });
    P(lx, groundH - 0.11, -0.35, B(0.64, 0.22, 0.64), 'paint', { color: ACC });
  }

  /* ---------------- central pylon (full height) ---------------- */
  const pH = H + 4.0;
  P(0, pH * 0.5, -0.12, B(pw, pH, pd), 'plaster', { color: BASE });
  P(0, pH * 0.5, 0.36, B(pw - 0.62, pH - 1.1, 0.06), 'paint', { color: SOFT });
  for (const s of [-1, 1]) P(s * (pw * 0.5 - 0.16), pH * 0.5, 0.38, B(0.16, pH - 0.5, 0.09), 'paint', { color: ACC });
  // stepped crown
  P(0, pH + 0.16, -0.12, B(pw + 0.34, 0.32, pd + 0.24), 'paint', { color: TRIM });
  P(0, pH + 0.46, -0.12, B(pw - 0.5, 0.3, pd - 0.1), 'paint', { color: ACC });
  P(0, pH + 0.72, -0.12, B(pw - 1.3, 0.24, pd - 0.3), 'paint', { color: TRIM });
  P(0, pH - 0.12, 0.40, B(pw + 0.1, 0.09, 0.09), 'neon', { color: NEON, cast: false });

  // entrance at the foot of the tower
  P(0, 1.5, 0.40, B(2.0, 2.9, 0.12), 'shopglass', { color: 0xffe9c4 });
  P(0, 1.5, 0.46, B(0.08, 2.9, 0.06), 'paint', { color: TRIM });
  P(0, 3.02, 0.42, B(2.34, 0.22, 0.16), 'paint', { color: TRIM });
  P(0, 0.12, 0.42, B(2.34, 0.24, 0.22), 'paint', { color: ACC });
  for (const s of [-1, 1]) P(s * 1.12, 1.5, 0.42, B(0.22, 3.0, 0.16), 'paint', { color: TRIM });
  P(0, 3.22, 0.46, B(2.5, 0.08, 0.08), 'neon', { color: NEON, cast: false });

  /* ---------------- vertical hotel sign + neon outline ---------------- */
  const signY = H + 0.95, signH = 5.0, signW = 2.3;
  const nz = 0.46;
  for (const s of [-1, 1]) {
    P(s * (signW * 0.5 + 0.14), signY, nz, B(0.08, signH + 0.3, 0.08), 'neon', { color: NEON, cast: false });
    const ny0 = groundH + 0.6, ny1 = pH - 0.7;
    P(s * (pw * 0.5 - 0.14), (ny0 + ny1) * 0.5, 0.40, B(0.07, ny1 - ny0, 0.07), 'neon', { color: NEON, cast: false });
  }
  P(0, signY + signH * 0.5 + 0.15, nz, B(signW + 0.36, 0.08, 0.08), 'neon', { color: NEON, cast: false });
  P(0, signY - signH * 0.5 - 0.15, nz, B(signW + 0.36, 0.08, 0.08), 'neon', { color: NEON, cast: false });
  {
    const sp = lotToWorld(x, z, h, 0, 0.40);
    signQuad(ctx, 'hotel' + ((idx * 3 + 1) % 8), signW, signH, sp.x, signY, sp.z, h,
      { emissive: 2.0, transparent: true });
  }

  /* ---------------- projecting marquee canopy (two wings) ---------------- */
  const canY = groundH - 0.35;
  for (const s of [-1, 1]) {
    const cw = 3.9, cx = s * (1.3 + cw * 0.5);
    P(cx, canY, 0.5, B(cw, 0.24, 2.2), 'paint', { color: ACC });
    P(cx, canY + 0.02, 1.62, B(cw, 0.34, 0.08), 'paint', { color: TRIM });
    P(cx, canY - 0.16, 1.55, B(cw, 0.1, 0.1), 'neon', { color: NEON, cast: false });
  }

  /* ---------------- blade sign perpendicular to the facade ---------------- */
  if (rng.chance(0.5)) {
    const by = groundH + fh * 1.35, bx = pw * 0.5 + 0.14, bz = 1.0;
    const bp = lotToWorld(x, z, h, bx, bz);
    signQuad(ctx, 'hotel' + ((idx * 5 + 3) % 8), 1.9, 3.6, bp.x, by, bp.z, h + Math.PI * 0.5,
      { emissive: 2.0, transparent: true });
    for (const s of [-1, 1]) P(pw * 0.5 - 0.1, by + s * 1.9, bz, B(0.9, 0.12, 2.0), 'metal', { color: DARK });
    P(bx, by + 1.86, bz, B(0.1, 0.1, 2.0), 'neon', { color: NEON, cast: false });
    P(bx, by - 1.86, bz, B(0.1, 0.1, 2.0), 'neon', { color: NEON, cast: false });
  }

  /* ---------------- café terrace under the arcade ---------------- */
  if (rng.chance(0.75)) {
    for (let t = 0; t < 2; t++) {
      const lx = (t === 0 ? -1 : 1) * w * 0.24;
      const lz = -0.7;
      P(lx, 0.94, lz, CY(0.55, 0.55, 0.07, 10), 'paint', { color: 0xf3ede2 });
      P(lx, 0.22, lz, CY(0.06, 0.06, 0.72, 6), 'metal', { color: DARK });
      for (const cs of [-1, 1]) {
        const cz = lz + cs * 0.85;
        P(lx, 0.44, cz, B(0.36, 0.44, 0.36), 'paint', { color: 0xe8e2d6 });
        P(lx, 0.695, cz, B(0.44, 0.07, 0.44), 'paint', { color: 0xe8e2d6 });
        P(lx, 0.99, cz + cs * 0.2, B(0.44, 0.52, 0.07), 'paint', { color: 0xe8e2d6 });
      }
      P(lx, 0.22, lz, CY(0.05, 0.05, 2.3, 5), 'metal', { color: 0xdddddd });
      P(lx, 2.82, lz, CONE(1.15, 0.6, 8), 'awning', { color: 0xffffff });
    }
  }

  /* ================================================================ */
  /*  UPPER FLOORS — ribbon windows, eyebrows, corners, balconies      */
  /* ================================================================ */
  const corner = (sgn) => {
    const cx = sgn * (w * 0.5 - r);
    const t0 = sgn > 0 ? 0 : -Math.PI * 0.5;
    if (!rounded) {
      P(cx, (H + groundH) * 0.5, -r, ARC(r, H - groundH, 6, t0, Math.PI * 0.5), 'plaster', { color: BASE });
      return;
    }
    for (let i = 0; i < upper; i++) {
      const y0 = groundH + i * fh;
      const yWin = y0 + sillH + winH * 0.5;
      P(cx, y0 + sillH * 0.5, -r, ARC(r, sillH, 6, t0, Math.PI * 0.5), 'plaster', { color: BASE });
      P(cx, y0 + fh - headH * 0.5, -r, ARC(r, headH, 6, t0, Math.PI * 0.5), 'plaster', { color: BASE });
      P(cx, yWin, -r, ARC(r - 0.17, winH, 6, t0, Math.PI * 0.5), 'window', { color: GLASS });
      P(cx, y0 + sillH, -r, ARC(r + 0.07, 0.13, 6, t0, Math.PI * 0.5), 'paint', { color: TRIM });
      P(cx, y0 + fh - headH + 0.03, -r, ARC(r + 0.13, 0.17, 6, t0, Math.PI * 0.5), 'paint', { color: ACC });
      for (let m = 1; m <= 2; m++) {
        const th = t0 + Math.PI * 0.5 * m / 3;
        const rr = r - 0.09;
        P(cx + rr * Math.sin(th), yWin, -r + rr * Math.cos(th), B(0.08, winH, 0.1), 'paint', { color: TRIM, ry: th });
      }
    }
  };
  corner(-1); corner(1);

  const balcony = (lx, y, wid) => {
    P(lx, y, 0.5, B(wid, 0.16, 1.15), 'concrete', { color: 0xe8e2d6 });
    const ry = y + 1.05;
    P(lx, ry, 1.05, B(wid, 0.07, 0.07), 'metal', { color: DARK });
    P(lx - wid * 0.5 + 0.04, ry, 0.5, B(0.07, 0.07, 1.1), 'metal', { color: DARK });
    P(lx + wid * 0.5 - 0.04, ry, 0.5, B(0.07, 0.07, 1.1), 'metal', { color: DARK });
    const nb = Math.max(3, Math.round(wid / 0.5));
    for (let k = 0; k <= nb; k++) P(lx - wid * 0.5 + wid * k / nb, y + 0.55, 1.05, B(0.05, 1.0, 0.05), 'metal', { color: DARK });
    P(lx - wid * 0.5 + 0.04, y + 0.55, 0.5, B(0.05, 1.0, 0.05), 'metal', { color: DARK });
    P(lx + wid * 0.5 - 0.04, y + 0.55, 0.5, B(0.05, 1.0, 0.05), 'metal', { color: DARK });
  };

  for (let i = 0; i < upper; i++) {
    const y0 = groundH + i * fh;
    const yWin = y0 + sillH + winH * 0.5;
    const isTop = i === upper - 1;
    const roundTop = portholes && isTop;

    // spandrels + end piers
    P(0, y0 + sillH * 0.5, -0.17, B(fw, sillH, 0.34), 'plaster', { color: BASE });
    P(0, y0 + fh - headH * 0.5, -0.17, B(fw, headH, 0.34), 'plaster', { color: BASE });
    P(-(fw * 0.5 - pier * 0.5), yWin, -0.17, B(pier, winH, 0.34), 'paint', { color: TRIM });
    P((fw * 0.5 - pier * 0.5), yWin, -0.17, B(pier, winH, 0.34), 'paint', { color: TRIM });

    if (roundTop) {
      const n = Math.max(3, Math.min(6, Math.floor(glassW / 3.0)));
      for (let k = 0; k < n; k++) {
        const lx = -glassW * 0.5 + glassW * (k + 0.5) / n;
        P(lx, yWin, -0.29, CY(0.76, 0.76, 0.1, 10), 'paint', { color: TRIM, rx: Math.PI * 0.5 });
        P(lx, yWin, -0.25, CY(0.62, 0.62, 0.1, 10), 'window', { color: GLASS, rx: Math.PI * 0.5 });
      }
    } else {
      P(0, yWin, -0.20, B(glassW, winH, 0.08), 'window', { color: GLASS });
      for (let k = 0; k <= nMul; k++) {
        const lx = -glassW * 0.5 + glassW * k / nMul;
        P(lx, yWin, -0.19, B(0.08, winH, 0.1), 'paint', { color: TRIM });
      }
    }

    // sill ledge + continuous eyebrow sun shade
    P(0, y0 + sillH, -0.16, B(glassW + 0.26, 0.13, 0.52), 'paint', { color: TRIM });
    P(0, y0 + fh - headH + 0.03, -0.02, B(glassW + 0.5, 0.17, 0.95), 'paint', { color: TRIM });
    P(0, y0 + fh - headH + 0.03, 0.44, B(glassW + 0.5, 0.17, 0.07), 'paint', { color: ACC });

    // racing-stripe speed lines on the top frieze
    if (isTop) {
      for (let k = 0; k < 3; k++) {
        P(0, y0 + fh - 0.18 - k * 0.17, 0.03, B(fw + 0.1, 0.09, 0.1), 'paint', { color: ACC });
      }
    }
  }

  // balconies
  const nBalc = rng.int(0, 3);
  for (let b = 0; b < nBalc; b++) {
    const i = Math.min(upper - 1, 1 + Math.floor(rng() * Math.max(1, upper - 1)));
    const sgn = rng.chance(0.5) ? -1 : 1;
    balcony(sgn * w * rng.range(0.18, 0.26), groundH + i * fh + sillH + 0.05, 3.2);
  }

  /* ================================================================ */
  /*  SIDE ELEVATIONS — window strips, sills, mullions                 */
  /* ================================================================ */
  {
    const z0 = -depth + 1.2, z1 = -r - 0.8;
    const slen = Math.max(2, z1 - z0), scz = (z0 + z1) * 0.5;
    for (const s of [-1, 1]) {
      for (let i = 0; i < upper; i++) {
        const y0 = groundH + i * fh;
        const yWin = y0 + sillH + winH * 0.5;
        P(s * (w * 0.5 + 0.02), yWin, scz, B(0.08, winH, slen), 'window', { color: 0x8fa6b6 });
        P(s * (w * 0.5 + 0.06), y0 + sillH, scz, B(0.22, 0.13, slen + 0.2), 'paint', { color: TRIM });
        for (let k = 1; k <= 2; k++) {
          P(s * (w * 0.5 + 0.05), yWin, z0 + slen * k / 3, B(0.1, winH, 0.08), 'paint', { color: TRIM });
        }
      }
      // rear pilaster
      P(s * (w * 0.5 + 0.05), (H + groundH) * 0.5, -depth + 0.55, B(0.14, H - groundH, 0.5), 'paint', { color: SOFT });
    }
  }

  /* ================================================================ */
  /*  UPPER MASS — core, front strip, roof, stepped parapet            */
  /* ================================================================ */
  const upH = H - groundH, upY = (H + groundH) * 0.5;
  P(0, upY, -(depth + r) * 0.5, B(w, upH, depth - r), 'plaster', { color: BASE });
  P(0, upY, -(r + 0.34) * 0.5, B(fw, upH, r - 0.34), 'plaster', { color: BASE });
  P(0, H + 0.06, -depth * 0.5, B(w, 0.14, depth), 'concrete', { color: 0x9c968b });

  const steps = [
    [-w * 0.5, -w * 0.30, 0.80],
    [-w * 0.30, -w * 0.13, 1.28],
    [-w * 0.13, w * 0.13, 1.75],
    [w * 0.13, w * 0.30, 1.28],
    [w * 0.30, w * 0.5, 0.80],
  ];
  for (let k = 0; k < steps.length; k++) {
    const a = steps[k][0], b = steps[k][1], hh = steps[k][2];
    const sw = b - a, cx = (a + b) * 0.5;
    P(cx, H + hh * 0.5, -0.22, B(sw, hh, 0.46), 'plaster', { color: BASE });
    P(cx, H + hh + 0.07, -0.22, B(sw + 0.12, 0.14, 0.62), 'paint', { color: TRIM });
  }
  for (const s of [-1, 1]) {
    P(s * (w * 0.5 - 0.22), H + 0.4, -depth * 0.5, B(0.44, 0.8, depth), 'plaster', { color: BASE });
    P(s * (w * 0.5 - 0.22), H + 0.87, -depth * 0.5, B(0.6, 0.14, depth + 0.1), 'paint', { color: TRIM });
  }
  P(0, H + 0.4, -depth + 0.22, B(w, 0.8, 0.44), 'plaster', { color: BASE });

  /* ================================================================ */
  /*  ROOFTOP — stair house, AC, water tank, pool bar                  */
  /* ================================================================ */
  {
    const shx = -w * 0.26, shz = -depth * 0.35;
    P(shx, H + 1.35, shz, B(3.6, 2.7, 3.2), 'plaster', { color: mix(BASE, 0xffffff, 0.25) });
    P(shx, H + 2.78, shz, B(3.9, 0.18, 3.5), 'paint', { color: TRIM });
    P(shx, H + 1.1, shz + 1.62, B(1.0, 2.1, 0.1), 'paint', { color: 0x3a4a5a });
    P(shx, H + 2.2, shz + 1.64, B(0.7, 0.5, 0.08), 'window', { color: 0x8fa6b6 });

    for (let k = 0; k < 3; k++) {
      const ax = w * 0.2 + (k % 2) * 1.8 - 0.9;
      const az = -depth * 0.28 - k * 1.5;
      P(ax, H + 0.6, az, B(1.5, 1.1, 1.2), 'metal', { color: 0xc2c7cc });
      P(ax, H + 1.16, az, CY(0.45, 0.45, 0.08, 8), 'metal', { color: 0x6a7078 });
    }

    if (rng.chance(0.6)) {
      const tx = w * 0.28, tz = -depth * 0.72;
      for (const dx of [-0.9, 0.9]) for (const dz of [-0.9, 0.9]) {
        P(tx + dx, H + 0.9, tz + dz, B(0.16, 1.8, 0.16), 'metal', { color: 0x5a5f66 });
      }
      P(tx, H + 1.8, tz, CY(1.25, 1.25, 2.2, 10), 'wood', { color: 0x9a6b45 });
      P(tx, H + 2.9, tz, CY(1.3, 1.3, 0.1, 10), 'metal', { color: 0x7a8088 });
      P(tx, H + 4.0, tz, CY(0.12, 1.4, 0.7, 10), 'metal', { color: 0x7a8088 });
    }

    if (idx % 4 === 1) {
      const px = -w * 0.02, pz = -depth * 0.72;
      P(px, H + 0.2, pz, B(5.2, 0.18, 2.8), 'window', { color: 0x3fc8e0 });
      P(px, H + 0.3, pz, B(4.8, 0.06, 2.4), 'paint', { color: 0x9fe8f2 });
      P(w * 0.2, H + 0.6, -depth * 0.78, B(2.4, 1.1, 0.8), 'paint', { color: ACC });
      for (const s of [-1, 1]) {
        P(s * 2.6 + px, H + 1.4, pz, CY(0.05, 0.05, 2.6, 5), 'metal', { color: 0xdddddd });
        P(s * 2.6 + px, H + 2.8, pz, CONE(1.4, 0.6, 8), 'awning', { color: 0xffffff });
      }
    }
  }
}

/* ================================================================== */
/*  entry point                                                        */
/* ================================================================== */
export function buildHotels(ctx, lots) {
  const { rng } = ctx;
  let idx = 0;

  // deterministic frontage so the walk is reproducible
  const widthFn = (s) => {
    const t = Math.sin(s * 12.9898 + 4.17) * 43758.5453;
    const f = t - Math.floor(t);
    return 18 + Math.floor(f * 8) * 2;          // 18 .. 32 m
  };

  const onLot = (lot) => {
    const depth = Math.round(rng.range(14, 18) * 2) / 2;
    // reserve the footprint centre (robust to either reserve() convention)
    const cx = lot.x - Math.sin(lot.h) * depth * 0.5;
    const cz = lot.z - Math.cos(lot.h) * depth * 0.5;
    if (!lots.reserve(cx, cz, lot.h, lot.w, depth, { minD: 16.8, margin: 0.6 })) return;
    hotel(ctx, lot, idx++, depth);
  };

  lots.walk(20, 745, -1, 17.5, widthFn, 2.5, onLot);      // Ocean Drive
  lots.walk(2170, 2320, -1, 17.5, widthFn, 2.5, onLot);   // Final Corner
  return {};
}
