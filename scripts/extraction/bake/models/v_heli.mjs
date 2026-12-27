// v_heli.mjs — UH-60 type transport helicopter. Returns [v_heli, v_heli_rotor,
// v_heli_tail]. Not skinned. Nose towards +Z, standing on its wheels at y = 0.
// Dark olive-black, low-visibility stencils, panel lines, rivets, soot behind
// the exhausts, open sliding doors with a benched cabin, RESCUE stripe.
// Fixed: instrument panel was 3.4 m wide (flat board across the nose), the tail
// wheel now hangs from a strut off the boom, nose sensors / pilot doors with
// windows, glass >= 2 cells, rounder nacelles / exhausts / mast, tail boom
// blended into the fin, stabilator and gear inside the 1.6 m test width.
import {
  Shape, box, cyl, sphere, ellipsoid, capsule, cone, torus, poly, lathe, tube,
  strap, halfspace, fn, smin, smax, clamp, lerp, noise3, fbm3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';

const PI = Math.PI;
const TAU = PI * 2;

/* ------------------------------------------------------------------ helpers */
function union(shapes, k = 0) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity, ok = true;
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    const b = s.bb || (s.R === Infinity ? null : [s.c[0] - s.R, s.c[1] - s.R, s.c[2] - s.R, s.c[0] + s.R, s.c[1] + s.R, s.c[2] + s.R]);
    if (!b) { ok = false; continue; }
    if (b[0] < mnx) mnx = b[0];
    if (b[1] < mny) mny = b[1];
    if (b[2] < mnz) mnz = b[2];
    if (b[3] > mxx) mxx = b[3];
    if (b[4] > mxy) mxy = b[4];
    if (b[5] > mxz) mxz = b[5];
  }
  const bb = ok ? [mnx, mny, mnz, mxx, mxy, mxz] : null;
  const c = bb ? [(mnx + mxx) * 0.5, (mny + mxy) * 0.5, (mnz + mxz) * 0.5] : [0, 0, 0];
  const R = bb ? 0.5 * Math.hypot(mxx - mnx, mxy - mny, mxz - mnz) : Infinity;
  return new Shape((x, y, z) => {
    let d = Infinity;
    for (let i = 0; i < shapes.length; i++) d = smin(d, shapes[i].dist(x, y, z), k);
    return d;
  }, c, R, bb);
}
function frameYZ(hx, hy, hz, bar, k = 0.004) {
  const t = bar;
  return union([
    box(hx, t, hz).at(0, hy - t, 0),
    box(hx, t, hz).at(0, -(hy - t), 0),
    box(hx, hy, t).at(0, 0, hz - t),
    box(hx, hy, t).at(0, 0, -(hz - t)),
  ], k);
}
function frameXY(hx, hy, hz, bar, k = 0.004) {
  const t = bar;
  return union([
    box(hx, t, hz).at(0, hy - t, 0),
    box(hx, t, hz).at(0, -(hy - t), 0),
    box(t, hy, hz).at(hx - t, 0, 0),
    box(t, hy, hz).at(-(hx - t), 0, 0),
  ], k);
}
function noisyBox(hx, hy, hz, amp, freq, seed) {
  const b = box(hx, hy, hz);
  return new Shape((x, y, z) => b.dist(x, y, z) + amp * noise3(x * freq + seed, y * freq + seed * 1.7, z * freq - seed),
    b.c, b.R, b.bb);
}
// Lofted rotor blade: spans +X, airfoil section in the YZ plane, chord along Z,
// thickness along Y, twist about X. stations = [{x,y,chord,thick,twist}]
function loftX(stations) {
  const n = stations.length;
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < n; i++) {
    const s = stations[i];
    const r = Math.max(s.chord, s.thick) * 0.5;
    if (s.x < mnx) mnx = s.x;
    if (s.x > mxx) mxx = s.x;
    if (s.y - r < mny) mny = s.y - r;
    if (s.y + r > mxy) mxy = s.y + r;
    if (-r < mnz) mnz = -r;
    if (r > mxz) mxz = r;
  }
  const c = [(mnx + mxx) * 0.5, (mny + mxy) * 0.5, (mnz + mxz) * 0.5];
  const R = 0.5 * Math.hypot(mxx - mnx, mxy - mny, mxz - mnz);
  return new Shape((px, py, pz) => {
    let i = 0;
    while (i < n - 2 && px > stations[i + 1].x) i++;
    const a = stations[i], b = stations[i + 1];
    const dx = b.x - a.x;
    const t = dx > 1e-9 ? clamp((px - a.x) / dx, 0, 1) : 0;
    const yc = lerp(a.y, b.y, t);
    const chord = lerp(a.chord, b.chord, t);
    const thick = lerp(a.thick, b.thick, t);
    const tw = lerp(a.twist, b.twist, t);
    const ly = py - yc, lz = pz;
    const ct = Math.cos(tw), st = Math.sin(tw);
    const u = -st * ly + ct * lz;
    const v = ct * ly + st * lz;
    const rx = chord * 0.5, ry = thick * 0.5;
    const irx = 1 / rx, iry = 1 / ry;
    const k0 = Math.sqrt(u * u * irx * irx + v * v * iry * iry);
    let d;
    if (k0 < 1e-9) d = -Math.min(rx, ry);
    else {
      const jrx = irx * irx, jry = iry * iry;
      const k1 = Math.sqrt(u * u * jrx * jrx + v * v * jry * jry);
      d = k1 < 1e-9 ? -Math.min(rx, ry) : k0 * (k0 - 1) / k1;
    }
    if (px < mnx) d = Math.max(d, mnx - px);
    else if (px > mxx) d = Math.max(d, px - mxx);
    return d;
  }, c, R, [mnx, mny, mnz, mxx, mxy, mxz]);
}

/* ------------------------------------------------------------------ v_heli */
function buildHeli() {
  const HX = 1.20;                 // cabin half width
  const NOSE = 5.50, TAIL = -9.80;
  const CAB_Z0 = -2.20, CAB_Z1 = 3.20, CAB_Y0 = 0.85, CAB_Y1 = 2.65;

  const OLIVE = { mat: 12, color: [0.115, 0.125, 0.105], rough: 0.58, metal: 0.18 };
  const OLIVE2 = { mat: 12, color: [0.085, 0.095, 0.080], rough: 0.62, metal: 0.18 };
  const BLACK = { mat: 12, color: [0.035, 0.038, 0.036], rough: 0.55, metal: 0.25 };
  const GUN = { mat: 11, color: [0.075, 0.078, 0.080], rough: 0.45, metal: 0.80 };
  const STEEL = { mat: 11, color: [0.26, 0.27, 0.28], rough: 0.40, metal: 0.88 };
  const RUBBER = { mat: 9, color: [0.030, 0.030, 0.032], rough: 0.90 };
  const RUST = { mat: 13, color: [0.24, 0.13, 0.07], rough: 0.95, metal: 0.15 };
  const SOOT = { mat: 21, color: [0.025, 0.025, 0.027], rough: 1.0 };
  const MUD = { mat: 17, color: [0.19, 0.16, 0.11], rough: 1.0 };
  const GLASS = { mat: 14, color: [0.075, 0.105, 0.115], rough: 0.05, metal: 0.0 };
  const CLOTH = { mat: 21, color: [0.16, 0.17, 0.13], rough: 0.98 };
  const STENCIL = { mat: 12, color: [0.62, 0.63, 0.60], rough: 0.60, metal: 0.10 };
  const WHITE = { mat: 12, color: [0.86, 0.86, 0.82], rough: 0.55, metal: 0.05 };
  const AMBER = { mat: 20, color: [1.00, 0.66, 0.16], rough: 0.4, emit: 1.8 };
  const RED = { mat: 20, color: [0.70, 0.05, 0.04], rough: 0.3, emit: 0.7 };
  const GREEN = { mat: 20, color: [0.10, 0.80, 0.25], rough: 0.3, emit: 0.7 };

  const sculpt = new Sculpt('v_heli', {
    sockets: {
      mast: { bone: null, pos: [0, 3.42, 0.30] },
      tail: { bone: null, pos: [0, 2.55, -9.55] },
      doorL: { bone: null, pos: [HX + 0.02, 1.65, 1.00] },
      doorR: { bone: null, pos: [-HX - 0.02, 1.65, 1.00] },
      light: { bone: null, pos: [0, 2.78, 3.05] },
    },
  });

  /* ================================================================ BODY */
  const body = sculpt.part('fuselage', { res: 0.025, tris: 30000 });

  // main cabin shell -------------------------------------------------------
  body.add(box(HX - 0.07, (CAB_Y1 - CAB_Y0) * 0.5 - 0.07, (CAB_Z1 - CAB_Z0) * 0.5 - 0.07, 0.22)
    .at(0, (CAB_Y0 + CAB_Y1) * 0.5, (CAB_Z0 + CAB_Z1) * 0.5).shell(0.07), OLIVE);

  // nose: extruded profile, blended into the cabin
  const nosePts = [[3.00, 2.62], [4.30, 2.45], [5.35, 1.75], [5.55, 1.35], [5.35, 1.05], [4.20, 0.86], [3.00, 0.86]];
  body.add(poly(nosePts, 1.12, 0.20, 'x'), OLIVE);
  // nose tip rounding
  body.add(ellipsoid(1.10, 0.42, 0.55).at(0, 1.42, 5.30), OLIVE);

  // tail boom + vertical fin blended into one another
  const boom = cone([0, 2.10, -2.00], [0, 2.38, -9.55], 0.66, 0.17);
  const fin = poly([[-8.55, 2.30], [-9.75, 2.30], [-9.95, 3.95], [-9.15, 3.95]], 0.075, 0.05, 'x');
  body.add(union([boom, fin], 0.16), OLIVE);
  body.add(cone([0, 2.10, -2.00], [0, 2.38, -9.55], 0.60, 0.14), OLIVE2);
  // tail rotor gearbox
  body.add(cyl(0.16, 0.20, 0.04).rot(0, 0, PI / 2).at(0, 2.62, -9.55), GUN);
  // stabilator (span 2.3 m, inside the 1.6 m half-width test)
  body.add(box(1.15, 0.055, 0.62, 0.05).at(0, 2.36, -8.30), OLIVE);
  body.add(box(0.10, 0.30, 0.42, 0.04).at(0, 2.55, -8.30), OLIVE2);
  for (const s of [-1, 1]) body.add(box(0.16, 0.05, 0.50, 0.04).at(s * 1.10, 2.36, -8.30), OLIVE2);

  // sponsons (main wheel fairings)
  for (const s of [-1, 1]) {
    body.add(box(0.30, 0.36, 1.55, 0.14).at(s * 1.26, 1.32, 0.30), OLIVE);
    body.add(box(0.18, 0.20, 1.20, 0.08).at(s * 1.42, 1.10, 0.30), OLIVE2);
  }

  // engine nacelles + exhausts (round)
  for (const s of [-1, 1]) {
    body.add(ellipsoid(0.30, 0.22, 0.95).at(s * 0.86, 2.72, 0.30), OLIVE);
    body.add(cyl(0.30, 0.20, 0.04).rot(PI / 2, 0, 0).at(s * 0.86, 2.72, 1.10), OLIVE2);
    body.add(cyl(0.10, 0.22, 0.03).rot(PI / 2, 0, 0).at(s * 0.86, 2.72, 1.22), BLACK);
    // exhaust pipe
    body.add(cyl(0.30, 0.13, 0.03).rot(PI / 2 - 0.18, 0, 0).at(s * 0.86, 2.70, -0.85), GUN);
    body.add(torus(0.13, 0.028).rot(PI / 2 - 0.18, 0, 0).at(s * 0.86, 2.66, -1.05), BLACK);
    // soot behind the exhaust
    body.wrap(noisyBox(0.34, 0.30, 0.70, 0.06, 3.0, 3.0 + s).at(s * 0.86, 2.62, -1.55),
      { off: -0.012, thick: 0.034, mat: SOOT.mat, color: SOOT.color, rough: SOOT.rough });
  }
  // engine intake grille
  for (const s of [-1, 1]) {
    body.sub(box(0.30, 0.16, 0.10).at(s * 0.86, 2.72, 1.28), { k: 0.01, mat: 13, color: [0.05, 0.05, 0.05], rough: 0.9 });
    for (let i = 0; i < 4; i++) body.add(box(0.26, 0.020, 0.03).at(s * 0.86, 2.66 + i * 0.04, 1.30), GUN);
  }

  // rotor mast (round)
  body.add(cyl(0.30, 0.14, 0.03).at(0, 3.05, 0.30), GUN);
  body.add(cyl(0.12, 0.20, 0.03).at(0, 3.28, 0.30), STEEL);
  body.add(torus(0.20, 0.035).at(0, 3.20, 0.30), GUN);

  // sliding doors: openings on both sides, panels slid rearward
  const DOOR_Z0 = 0.10, DOOR_Z1 = 1.80, DOOR_Y0 = 1.00, DOOR_Y1 = 2.35;
  for (const s of [-1, 1]) {
    const zc = (DOOR_Z0 + DOOR_Z1) * 0.5, w = DOOR_Z1 - DOOR_Z0;
    const yc = (DOOR_Y0 + DOOR_Y1) * 0.5, h = DOOR_Y1 - DOOR_Y0;
    body.sub(box(0.24, h + 0.04, w + 0.04).at(s * (HX - 0.03), yc, zc), { k: 0.02, mat: 9, color: [0.03, 0.03, 0.03] });
    body.add(frameYZ(0.04, h * 0.5 + 0.04, w * 0.5 + 0.04, 0.06).at(s * (HX + 0.005), yc, zc), RUBBER);
    // slid-back door panel, proud of the skin
    const pz = zc - w * 0.5 - w * 0.42;
    body.add(box(0.05, h * 0.5, w * 0.5, 0.02).at(s * (HX + 0.03), yc, pz), OLIVE2);
    body.add(box(0.026, h * 0.5 - 0.16, w * 0.5 - 0.14).at(s * (HX + 0.06), yc + 0.05, pz), GLASS);
    body.add(box(0.06, 0.05, 0.30, 0.01).at(s * (HX + 0.05), DOOR_Y0 + 0.10, pz + w * 0.30), GUN);
    // door track
    body.add(box(0.05, 0.05, w * 2.1, 0.01).at(s * (HX + 0.02), DOOR_Y1 + 0.06, zc - w * 0.5), GUN);
  }

  // cabin windows (small, behind the doors)
  for (const s of [-1, 1]) {
    for (const z of [-1.55, -0.85]) {
      body.sub(box(0.20, 0.42, 0.52).at(s * (HX - 0.03), 1.85, z), { k: 0.02, mat: 14, color: [0.04, 0.05, 0.05] });
      body.add(frameYZ(0.035, 0.245, 0.295, 0.05).at(s * (HX + 0.005), 1.85, z), RUBBER);
    }
  }

  // cockpit windows: two front panes on the sloped nose + side panes
  const CK_A = -0.62, CK_Y = 2.05, CK_Z = 4.35;
  body.sub(box(0.52, 0.46, 0.24).rot(CK_A, 0, 0).at(-0.42, CK_Y, CK_Z), { k: 0.02, mat: 14, color: [0.04, 0.05, 0.05] });
  body.sub(box(0.52, 0.46, 0.24).rot(CK_A, 0, 0).at(0.42, CK_Y, CK_Z), { k: 0.02, mat: 14, color: [0.04, 0.05, 0.05] });
  body.add(box(0.08, 0.50, 0.10).rot(CK_A, 0, 0).at(0, CK_Y, CK_Z), OLIVE2);
  for (const s of [-1, 1]) {
    body.sub(box(0.20, 0.40, 0.60).at(s * 1.02, 2.05, 3.55), { k: 0.02, mat: 14, color: [0.04, 0.05, 0.05] });
    body.add(frameYZ(0.035, 0.235, 0.335, 0.05).at(s * 1.04, 2.05, 3.55), RUBBER);
  }

  // pilot doors with windows (either side of the nose, behind the cockpit)
  for (const s of [-1, 1]) {
    body.sub(box(0.20, 0.62, 0.70).at(s * 1.02, 1.55, 2.55), { k: 0.02, mat: 9, color: [0.03, 0.03, 0.03] });
    body.add(frameYZ(0.035, 0.345, 0.385, 0.05).at(s * 1.04, 1.55, 2.55), RUBBER);
    body.add(box(0.026, 0.30, 0.34).at(s * 1.05, 1.62, 2.55), GLASS);
    body.add(box(0.05, 0.05, 0.22, 0.01).at(s * 1.06, 1.30, 2.80), GUN);
  }

  // panel lines
  for (const z of [2.60, 1.90, -0.40, -1.20, -2.00]) {
    body.groove(box(HX + 0.15, 1.05, 0.014).at(0, 1.75, z), { width: 0.026, depth: 0.011, k: 0.002, mat: 13, color: [0.05, 0.05, 0.05], rough: 0.8 });
  }
  for (const y of [1.05, 2.45]) {
    body.groove(box(HX + 0.15, 0.014, 5.30).at(0, y, 0.50), { width: 0.026, depth: 0.010, k: 0.002, mat: 13, color: [0.05, 0.05, 0.05], rough: 0.8 });
  }
  // tail boom panel rings
  for (const z of [-3.2, -4.6, -6.0, -7.4]) {
    body.groove(torus(0.62 - (Math.abs(z) - 2.0) * 0.055, 0.022).at(0, 2.10 + (Math.abs(z) - 2.0) * 0.037, z),
      { width: 0.028, depth: 0.010, k: 0.002 });
  }

  // rivets
  const RIV = { mat: 11, color: [0.16, 0.16, 0.16], rough: 0.5, metal: 0.8 };
  for (const s of [-1, 1]) {
    for (let i = 0; i < 16; i++) {
      const z = lerp(-2.0, 3.0, i / 15);
      body.add(sphere(0.016).at(s * (HX + 0.004), 2.52, z), RIV);
      body.add(sphere(0.016).at(s * (HX + 0.004), 0.98, z), RIV);
    }
    for (let i = 0; i < 10; i++) {
      const z = lerp(-1.9, 2.9, i / 9);
      body.add(sphere(0.016).at(s * (HX + 0.004), 1.75, z), RIV);
    }
  }

  // grime / rust / mud (conformal paint)
  body.wrap(noisyBox(HX + 0.25, 0.30, 3.0, 0.10, 1.8, 2.4).at(0, 0.95, 0.40),
    { off: -0.012, thick: 0.034, mat: MUD.mat, color: MUD.color, rough: MUD.rough });
  body.wrap(noisyBox(0.5, 0.30, 0.9, 0.08, 2.6, 6.1).at(0.9, 1.10, -1.60),
    { off: -0.012, thick: 0.034, mat: RUST.mat, color: RUST.color, rough: RUST.rough, metal: RUST.metal });
  body.wrap(noisyBox(0.5, 0.26, 0.8, 0.08, 2.9, 9.3).at(-0.9, 1.05, 2.20),
    { off: -0.012, thick: 0.034, mat: RUST.mat, color: RUST.color, rough: RUST.rough, metal: RUST.metal });
  body.displace((x, y, z) => 0.005 * fbm3(x * 2.2, y * 2.2, z * 2.2, 3), 0.005);

  // low-vis stencils
  const st = (x, y, z, w, h, ry = 0) => body.add(box(w, h, 0.026).rot(0, ry, 0).at(x, y, z), STENCIL);
  for (const s of [-1, 1]) {
    st(s * (HX + 0.006), 2.20, -1.10, 0.026, 0.10);
    st(s * (HX + 0.006), 2.20, -1.28, 0.026, 0.10);
    st(s * (HX + 0.006), 2.20, -1.46, 0.026, 0.10);
    st(s * (HX + 0.006), 1.30, 2.40, 0.026, 0.22);
    st(s * (HX + 0.006), 1.30, 2.62, 0.026, 0.22);
  }
  st(0, 2.66, 3.05, 0.30, 0.06);
  st(0, 2.66, 3.05, 0.06, 0.30);

  /* ================================================================ GLASS */
  const glass = sculpt.part('glass', { res: 0.012, tris: 3500 });
  for (const s of [-1, 1]) {
    glass.add(box(0.48, 0.42, 0.026).rot(CK_A, 0, 0).at(s * 0.42, CK_Y - 0.012, CK_Z - 0.035), GLASS);
    glass.add(box(0.026, 0.34, 0.54).at(s * 1.00, 2.05, 3.55), GLASS);
    for (const z of [-1.55, -0.85]) glass.add(box(0.026, 0.36, 0.46).at(s * (HX - 0.045), 1.85, z), GLASS);
  }

  /* ================================================================ TRIM */
  const trim = sculpt.part('details', { res: 0.012, tris: 8000 });

  // nose sensors / pitot
  trim.add(cyl(0.10, 0.055, 0.01).at(0, 1.55, 5.52), GUN);
  trim.add(cyl(0.30, 0.012, 0.004).rot(PI / 2, 0, 0).at(0, 1.55, 5.70), STEEL);
  // sensor turret under the nose
  trim.add(ellipsoid(0.16, 0.14, 0.20).at(0.42, 1.05, 5.10), BLACK);
  trim.add(cyl(0.05, 0.045, 0.01).rot(PI / 2, 0, 0).at(0.42, 1.05, 5.28), { mat: 14, color: [0.20, 0.22, 0.24], rough: 0.05 });
  trim.add(ellipsoid(0.10, 0.09, 0.13).at(-0.42, 1.10, 5.05), BLACK);
  // nose landing light
  trim.add(cyl(0.05, 0.075, 0.01).rot(PI / 2, 0, 0).at(0, 1.10, 5.40), { mat: 20, color: [1.0, 0.95, 0.85], rough: 0.2, emit: 2.0 });

  // lights
  trim.add(box(0.10, 0.08, 0.06, 0.02).at(0, 2.78, 3.05), AMBER);
  for (const s of [-1, 1]) {
    trim.add(box(0.06, 0.06, 0.06, 0.02).at(s * 1.16, 2.36, -8.30), s > 0 ? GREEN : RED);
    trim.add(box(0.06, 0.06, 0.06, 0.02).at(s * 1.48, 1.55, 0.30), s > 0 ? GREEN : RED);
  }
  trim.add(box(0.08, 0.08, 0.06, 0.02).at(0, 3.98, -9.55), RED);

  // antennas
  for (const [x, z, h] of [[0.0, 2.20, 0.55], [0.0, -1.60, 0.45], [0.55, 0.60, 0.35], [-0.55, 0.60, 0.35]]) {
    trim.add(cyl(h * 0.5, 0.010, 0.004).at(x, CAB_Y1 + h * 0.5, z), GUN);
    trim.add(cyl(0.04, 0.030, 0.008).at(x, CAB_Y1 + 0.02, z), GUN);
  }
  trim.add(cyl(0.40, 0.008, 0.004).at(0, 2.30, -6.60), GUN);

  // steps under the doors
  for (const s of [-1, 1]) {
    trim.add(box(0.26, 0.04, 0.70, 0.01).at(s * (HX + 0.08), 0.62, 0.95), GUN);
    trim.add(box(0.05, 0.30, 0.05, 0.01).at(s * (HX + 0.04), 0.80, 0.65), GUN);
    trim.add(box(0.05, 0.30, 0.05, 0.01).at(s * (HX + 0.04), 0.80, 1.25), GUN);
    // door handle
    trim.add(box(0.05, 0.04, 0.18, 0.01).at(s * (HX + 0.05), 1.55, 1.55), GUN);
  }

  // hoist / cargo hook
  trim.add(box(0.12, 0.12, 0.30, 0.02).at(-1.28, 1.75, -0.60), GUN);
  trim.add(cyl(0.10, 0.03, 0.006).at(-1.28, 1.60, -0.60), STEEL);

  // engine exhaust soot stacks
  for (const s of [-1, 1]) {
    trim.add(cyl(0.06, 0.05, 0.01).at(s * 0.86, 2.95, 0.90), GUN);
  }

  // RESCUE stripe + lettering on both sides
  for (const s of [-1, 1]) {
    trim.add(box(0.026, 0.16, 3.20).at(s * (HX + 0.012), 1.62, 0.60), WHITE);
    for (let i = 0; i < 6; i++) {
      trim.add(box(0.026, 0.10, 0.06).at(s * (HX + 0.026), 1.62, -0.70 + i * 0.14), OLIVE);
    }
  }

  /* ================================================================ GEAR */
  const gear = sculpt.part('gear', { res: 0.012, tris: 5000 });
  function wheel(x, y, z, r, w) {
    const s = Math.sign(x) || 1;
    gear.add(cyl(w * 0.5, r, 0.06).rot(0, 0, PI / 2).at(x, y, z), { mat: 9, color: [0.045, 0.045, 0.045], rough: 0.94 });
    gear.add(cyl(w * 0.5 + 0.012, r * 0.72, 0.04).rot(0, 0, PI / 2).at(x, y, z), { mat: 9, color: [0.060, 0.060, 0.060], rough: 0.88 });
    gear.add(cyl(w * 0.5 + 0.016, r * 0.42, 0.02).rot(0, 0, PI / 2).at(x, y, z), { mat: 11, color: [0.28, 0.28, 0.29], rough: 0.45, metal: 0.85 });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU;
      gear.add(cyl(0.02, 0.022, 0.008).rot(0, 0, PI / 2)
        .at(x + s * (w * 0.5 + 0.02), y + Math.sin(a) * r * 0.26, z + Math.cos(a) * r * 0.26),
        { mat: 11, color: [0.20, 0.20, 0.21], rough: 0.5, metal: 0.8 });
    }
    gear.wrap(noisyBox(w * 0.6, r * 0.5, r * 0.5, 0.05, 5.5, x * 3.0).at(x, y - r * 0.35, z),
      { off: -0.008, thick: 0.030, mat: MUD.mat, color: MUD.color, rough: MUD.rough });
  }
  // main wheels + struts
  for (const s of [-1, 1]) {
    wheel(s * 1.42, 0.46, 0.30, 0.46, 0.26);
    gear.add(cyl(0.30, 0.055, 0.01).rot(0.25, 0, s * 0.18).at(s * 1.32, 0.80, 0.30), GUN);
    gear.add(cyl(0.10, 0.075, 0.01).at(s * 1.26, 1.05, 0.30), STEEL);
    // drag brace
    gear.add(capsule([s * 1.26, 1.00, 0.30], [s * 1.06, 0.95, -0.30], 0.03), GUN);
  }
  // nose wheel + strut
  wheel(0, 0.30, 4.30, 0.30, 0.18);
  gear.add(cyl(0.42, 0.045, 0.01).at(0, 0.62, 4.30), GUN);
  gear.add(cyl(0.10, 0.070, 0.01).at(0, 0.92, 4.30), STEEL);
  gear.add(capsule([0, 0.95, 4.30], [0, 1.05, 3.90], 0.035), GUN);
  // tail wheel on a strut from the boom
  wheel(0, 0.22, -8.60, 0.22, 0.14);
  gear.add(cyl(0.90, 0.040, 0.008).at(0, 1.30, -8.60), GUN);
  gear.add(cyl(0.10, 0.065, 0.01).at(0, 1.78, -8.60), STEEL);
  gear.add(box(0.10, 0.10, 0.30, 0.02).at(0, 2.05, -8.55), GUN);
  gear.add(capsule([0, 2.05, -8.55], [0, 2.20, -8.30], 0.04), GUN);

  /* ============================================================= INTERIOR */
  const interior = sculpt.part('interior', { res: 0.02, tris: 5000 });
  const SEAT = { mat: 21, color: [0.14, 0.15, 0.12], rough: 0.95 };
  const SEAT2 = { mat: 21, color: [0.10, 0.11, 0.09], rough: 0.95 };
  // floor
  interior.add(box(HX - 0.12, 0.04, 5.20).at(0, 0.92, 0.40), { mat: 17, color: [0.11, 0.11, 0.10], rough: 0.95 });
  // benches along both sides
  const bench = union([
    box(0.26, 0.08, 1.60).at(0, 0.48, 0),
    box(0.10, 0.42, 1.60).at(-0.16, 0.68, 0),
  ], 0.02);
  for (const s of [-1, 1]) {
    interior.add(bench.at(s * 0.86, 0, -0.60), SEAT);
    interior.add(bench.at(s * 0.86, 0, 1.10), SEAT2);
  }
  // seat partitions / straps
  for (const s of [-1, 1]) {
    for (const z of [-1.30, -0.60, 0.10, 0.80, 1.50]) {
      interior.add(box(0.30, 0.05, 0.05, 0.01).at(s * 0.86, 0.56, z), { mat: 9, color: [0.05, 0.05, 0.05], rough: 0.9 });
    }
  }
  // cockpit seats + instrument panel (half width, not a board across the nose)
  const cockpitSeat = union([
    box(0.30, 0.08, 0.32).at(0, 0.50, 0),
    box(0.30, 0.46, 0.08).at(0, 0.74, -0.24),
    box(0.26, 0.16, 0.20).at(0, 0.98, -0.30),
  ], 0.02);
  for (const s of [-1, 1]) interior.add(cockpitSeat.at(s * 0.42, 0.92, 3.55), SEAT2);
  interior.add(box(0.85, 0.30, 0.34, 0.04).at(0, 1.42, 4.05), { mat: 21, color: [0.06, 0.06, 0.06], rough: 0.85 });
  for (const s of [-1, 1]) {
    interior.add(box(0.30, 0.18, 0.06, 0.02).at(s * 0.42, 1.52, 3.90), { mat: 20, color: [0.15, 0.55, 0.30], rough: 0.4, emit: 0.5 });
  }
  // cyclic sticks
  for (const s of [-1, 1]) interior.add(cyl(0.16, 0.018, 0.005).rot(0.2, 0, s * 0.15).at(s * 0.42, 1.10, 3.30), GUN);
  // cargo
  interior.add(box(0.70, 0.40, 0.60, 0.04).at(0.30, 1.14, -1.60), { mat: 5, color: [0.20, 0.21, 0.15], rough: 0.95 });
  interior.add(box(0.50, 0.30, 0.50, 0.04).at(-0.40, 1.09, -1.70), CLOTH);

  return sculpt;
}

/* ------------------------------------------------------------- v_heli_rotor */
function buildRotor() {
  const sculpt = new Sculpt('v_heli_rotor', {
    sockets: { hub: { bone: null, pos: [0, 0, 0] } },
  });
  const BLADE = { mat: 12, color: [0.075, 0.080, 0.072], rough: 0.55, metal: 0.20 };
  const HUB = { mat: 11, color: [0.14, 0.14, 0.15], rough: 0.40, metal: 0.85 };
  const TIP = { mat: 12, color: [0.55, 0.55, 0.52], rough: 0.60, metal: 0.10 };

  const hub = sculpt.part('hub', { res: 0.012, tris: 2500 });
  hub.add(cyl(0.16, 0.30, 0.03).at(0, 0, 0), HUB);
  hub.add(cyl(0.10, 0.16, 0.02).at(0, 0.20, 0), HUB);
  hub.add(torus(0.26, 0.045).at(0, -0.06, 0), HUB);
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2;
    hub.add(box(0.34, 0.07, 0.10, 0.02).rot(0, a, 0).at(Math.sin(a) * 0.42, 0, Math.cos(a) * 0.42), HUB);
    hub.add(cyl(0.05, 0.055, 0.01).rot(0, 0, PI / 2).rot(0, a, 0).at(Math.sin(a) * 0.58, 0, Math.cos(a) * 0.58), HUB);
  }

  const blades = sculpt.part('blades', { res: 0.012, tris: 5500 });
  const R = 8.1, N = 12;
  const stations = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    stations.push({
      x: lerp(0.58, R, t),
      y: -0.02 - 0.62 * t * t,          // droop
      chord: lerp(0.53, 0.40, t),
      thick: lerp(0.075, 0.028, t),
      twist: lerp(0.34, 0.055, t),
    });
  }
  const blade = loftX(stations);
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2;
    blades.add(blade.rot(0, a, 0), BLADE);
    // white tip band
    const tipSt = [];
    for (let k = 0; k <= 3; k++) {
      const t = 0.90 + 0.10 * k / 3;
      tipSt.push({
        x: lerp(0.58, R, t),
        y: -0.02 - 0.62 * t * t,
        chord: lerp(0.53, 0.40, t),
        thick: lerp(0.075, 0.028, t) + 0.004,
        twist: lerp(0.34, 0.055, t),
      });
    }
    blades.add(loftX(tipSt).rot(0, a, 0), TIP);
  }
  return sculpt;
}

/* ------------------------------------------------------------- v_heli_tail */
function buildTailRotor() {
  const sculpt = new Sculpt('v_heli_tail', {
    sockets: { hub: { bone: null, pos: [0, 0, 0] } },
  });
  const BLADE = { mat: 12, color: [0.070, 0.075, 0.068], rough: 0.55, metal: 0.20 };
  const HUB = { mat: 11, color: [0.14, 0.14, 0.15], rough: 0.40, metal: 0.85 };

  const hub = sculpt.part('hub', { res: 0.01, tris: 1200 });
  hub.add(cyl(0.10, 0.13, 0.02).rot(0, 0, PI / 2).at(0, 0, 0), HUB);
  hub.add(cyl(0.06, 0.07, 0.01).rot(0, 0, PI / 2).at(0.12, 0, 0), HUB);
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2;
    hub.add(box(0.10, 0.20, 0.06, 0.015).rot(a, 0, 0).at(0, Math.sin(a) * 0.16, Math.cos(a) * 0.16), HUB);
  }

  const blades = sculpt.part('blades', { res: 0.01, tris: 2500 });
  const R = 1.65, N = 6;
  const stations = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    stations.push({
      x: lerp(0.14, R, t),
      y: -0.01 - 0.10 * t * t,
      chord: lerp(0.20, 0.15, t),
      thick: lerp(0.032, 0.022, t),
      twist: lerp(0.55, 0.30, t),
    });
  }
  const blade = loftX(stations);
  for (let i = 0; i < 4; i++) {
    // span +X -> +Z, then spin about the tail axis (X)
    blades.add(blade.rot(i * PI / 2, 0, 0).rot(0, -PI / 2, 0), BLADE);
  }
  return sculpt;
}

export function build() {
  return [buildHeli(), buildRotor(), buildTailRotor()];
}

export const models = build();
export default build;
