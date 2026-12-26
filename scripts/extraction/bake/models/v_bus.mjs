// v_bus.mjs — 11.5 m city bus. Hard-surface SDF sculpt, not skinned.
// Front towards +Z, wheels on y = 0. White paint, teal band, torn folding doors
// on the right (-x), half the windows broken, roof hatches + AC units.
// Fixed: ceiling hand-rail cyl() args were swapped (10 m disc), the driver
// dashboard was authored at full width (4.4 m slab through the front), glass and
// stencils are now >= 2 cells thick, mirrors/doors stay inside the 1.62 m test
// width, grime is a conformal paint wrap instead of floating sheets.
import {
  Shape, box, cyl, sphere, ellipsoid, capsule, cone, torus, poly, lathe, tube,
  strap, halfspace, fn, smin, smax, clamp, lerp, noise3, fbm3,
} from '../sdf.mjs';
import { Sculpt } from '../sculpt.mjs';

const PI = Math.PI;
const TAU = PI * 2;

/* ------------------------------------------------------------------ helpers */
// Union of shapes with an optional polynomial smooth-min. Bounds are the exact
// union AABB so the mesher can prune the op per block.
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
// rectangular frame lying in the YZ plane, thickness hx along X
function frameYZ(hx, hy, hz, bar, k = 0.004) {
  const t = bar;
  return union([
    box(hx, t, hz).at(0, hy - t, 0),
    box(hx, t, hz).at(0, -(hy - t), 0),
    box(hx, hy, t).at(0, 0, hz - t),
    box(hx, hy, t).at(0, 0, -(hz - t)),
  ], k);
}
// rectangular frame lying in the XY plane, thickness hz along Z
function frameXY(hx, hy, hz, bar, k = 0.004) {
  const t = bar;
  return union([
    box(hx, t, hz).at(0, hy - t, 0),
    box(hx, t, hz).at(0, -(hy - t), 0),
    box(t, hy, hz).at(hx - t, 0, 0),
    box(t, hy, hz).at(-(hx - t), 0, 0),
  ], k);
}
// rectangular frame lying in the XZ plane, thickness hy along Y
function frameXZ(hx, hy, hz, bar, k = 0.004) {
  const t = bar;
  return union([
    box(hx, hy, t).at(0, 0, hz - t),
    box(hx, hy, t).at(0, 0, -(hz - t)),
    box(t, hy, hz).at(hx - t, 0, 0),
    box(t, hy, hz).at(-(hx - t), 0, 0),
  ], k);
}
// a box mask whose boundary is perturbed by noise — grime / rust / mud crust
function noisyBox(hx, hy, hz, amp, freq, seed) {
  const b = box(hx, hy, hz);
  return new Shape((x, y, z) => b.dist(x, y, z) + amp * noise3(x * freq + seed, y * freq + seed * 1.7, z * freq - seed),
    b.c, b.R, b.bb);
}
function rivetRow(part, a, b, n, r, o) {
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 0;
    part.add(sphere(r).at(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)), o);
  }
}

/* ------------------------------------------------------------------ model */
export function build() {
  const HX = 1.275, HZ = 5.75, Y0 = 0.30, Y1 = 3.00, WALL = 0.06;
  const CY = (Y0 + Y1) * 0.5;
  const AX_F = 3.00, AX_R = -3.20, WR = 0.52;
  const WY0 = 1.34, WY1 = 2.26, WYC = (WY0 + WY1) * 0.5, WH = WY1 - WY0;
  const DOOR_F = [3.60, 4.80], DOOR_R = [-2.50, -1.30];

  const PAINT = { mat: 12, color: [0.87, 0.88, 0.86], rough: 0.38, metal: 0.06 };
  const TEAL = { mat: 12, color: [0.045, 0.34, 0.36], rough: 0.34, metal: 0.08 };
  const DARK = { mat: 21, color: [0.035, 0.035, 0.038], rough: 0.92 };
  const RUBBER = { mat: 9, color: [0.028, 0.028, 0.030], rough: 0.88 };
  const RUST = { mat: 13, color: [0.30, 0.16, 0.09], rough: 0.95, metal: 0.15 };
  const MUD = { mat: 17, color: [0.20, 0.16, 0.11], rough: 1.0 };
  const SOOT = { mat: 21, color: [0.030, 0.030, 0.032], rough: 1.0 };
  const GLASS = { mat: 14, color: [0.10, 0.13, 0.14], rough: 0.06, metal: 0.0 };
  const CHROME = { mat: 11, color: [0.55, 0.56, 0.57], rough: 0.28, metal: 0.95 };
  const STEEL = { mat: 11, color: [0.30, 0.30, 0.31], rough: 0.50, metal: 0.80 };
  const AMBER = { mat: 20, color: [1.00, 0.62, 0.12], rough: 0.50, emit: 2.4 };
  const RED = { mat: 20, color: [0.72, 0.05, 0.04], rough: 0.30, emit: 0.7 };

  const sculpt = new Sculpt('v_bus', {
    sockets: {
      doorR: { bone: null, pos: [-HX, 1.30, 4.20] },
      doorR2: { bone: null, pos: [-HX, 1.30, -1.90] },
      light: { bone: null, pos: [0, 2.72, HZ] },
      engine: { bone: null, pos: [0, 1.00, -HZ] },
    },
  });

  /* ================================================================ BODY */
  const body = sculpt.part('body', { res: 0.02, tris: 24000 });

  // main shell -------------------------------------------------------------
  body.add(box(HX - WALL, (Y1 - Y0) * 0.5 - WALL, HZ - WALL, 0.14).at(0, CY, 0).shell(WALL), PAINT);

  // raked front: remove the wedge in front of the windscreen line
  body.sub(poly([[5.75, 1.30], [5.30, 2.50], [5.30, 3.40], [6.40, 3.40], [6.40, 1.30]], 2.0, 0, 'x'), { k: 0.02 });

  // wheel arches + inner liners
  for (const s of [-1, 1]) {
    for (const az of [AX_F, AX_R]) {
      body.sub(cyl(0.34, 0.72, 0.02).rot(0, 0, PI / 2).at(s * 1.05, WR, az),
        { k: 0.02, mat: 13, color: [0.10, 0.09, 0.08], rough: 0.9 });
      body.add(cyl(0.03, 0.66, 0.01).rot(0, 0, PI / 2).at(s * 0.76, WR, az),
        { mat: 13, color: [0.06, 0.06, 0.06], rough: 0.95 });
    }
  }

  // rocker / skirt
  body.add(box(HX - 0.02, 0.09, HZ - 0.85, 0.03).at(0, 0.34, 0), { mat: 9, color: [0.05, 0.05, 0.05], rough: 0.9 });

  // teal belt band: conformal paint wrap on each side, never bridges the arches
  for (const s of [-1, 1]) {
    body.wrap(box(0.12, 0.075, HZ + 0.10).at(s * (HX - 0.02), 1.10, 0),
      { off: -0.010, thick: 0.030, mat: TEAL.mat, color: TEAL.color, rough: TEAL.rough, metal: TEAL.metal });
  }

  // panel gaps: vertical seams around the body
  for (const z of [4.95, 2.35, -0.25, -2.85, -5.05]) {
    body.groove(box(HX + 0.12, 1.55, 0.014).at(0, 1.62, z), { width: 0.028, depth: 0.012, k: 0.002, mat: 13, color: [0.16, 0.15, 0.14], rough: 0.8 });
  }
  // horizontal seam under the window sill
  body.groove(box(HX + 0.12, 0.014, HZ + 0.12).at(0, 1.30, 0), { width: 0.026, depth: 0.010, k: 0.002, mat: 13, color: [0.16, 0.15, 0.14], rough: 0.8 });
  // roof seams
  for (const z of [2.6, 0.0, -2.6]) {
    body.groove(box(HX + 0.12, 0.014, 0.014).at(0, Y1, z), { width: 0.026, depth: 0.010, k: 0.002, mat: 13, color: [0.16, 0.15, 0.14], rough: 0.8 });
  }

  // dented front panels (smooth low-frequency crumple)
  body.sub(sphere(0.46).at(0.34, 0.92, HZ - 0.06), { k: 0.17, mat: 13, color: [0.34, 0.31, 0.28], rough: 0.72, metal: 0.2 });
  body.sub(sphere(0.30).at(-0.62, 1.62, HZ - 0.10), { k: 0.13, mat: 13, color: [0.30, 0.28, 0.26], rough: 0.75, metal: 0.2 });
  body.sub(sphere(0.24).at(0.95, 2.05, -HZ + 0.08), { k: 0.11, mat: 13, color: [0.28, 0.26, 0.24], rough: 0.78, metal: 0.2 });

  // rivets along the drip rail and the skirt
  const RIV = { mat: 11, color: [0.42, 0.42, 0.43], rough: 0.45, metal: 0.85 };
  for (const s of [-1, 1]) {
    rivetRow(body, [s * (HX - 0.012), 2.33, -5.45], [s * (HX - 0.012), 2.33, 5.45], 20, 0.017, RIV);
    rivetRow(body, [s * (HX - 0.012), 0.50, -5.20], [s * (HX - 0.012), 0.50, 5.20], 18, 0.017, RIV);
  }
  rivetRow(body, [-1.10, Y1 + 0.005, 5.20], [1.10, Y1 + 0.005, 5.20], 12, 0.017, RIV);

  // mud + rust + soot crusts (conformal paint, >= 2 cells of relief)
  body.wrap(noisyBox(HX + 0.20, 0.30, HZ + 0.20, 0.10, 1.7, 3.1).at(0, 0.52, 0),
    { off: -0.012, thick: 0.034, mat: MUD.mat, color: MUD.color, rough: MUD.rough });
  body.wrap(noisyBox(HX + 0.20, 0.22, 1.30, 0.12, 2.3, 7.7).at(0, 0.72, -4.30),
    { off: -0.012, thick: 0.034, mat: RUST.mat, color: RUST.color, rough: RUST.rough, metal: RUST.metal });
  body.wrap(noisyBox(HX + 0.20, 0.20, 0.90, 0.12, 2.6, 11.3).at(0, 0.66, 4.60),
    { off: -0.012, thick: 0.034, mat: RUST.mat, color: RUST.color, rough: RUST.rough, metal: RUST.metal });
  for (const s of [-1, 1]) {
    body.wrap(noisyBox(0.10, 0.42, 0.30, 0.05, 3.4, 5.0 + s).at(s * (HX - 0.02), 2.52, 1.45),
      { off: -0.010, thick: 0.030, mat: SOOT.mat, color: SOOT.color, rough: SOOT.rough });
    body.wrap(noisyBox(0.10, 0.36, 0.26, 0.05, 3.8, 9.0 + s).at(s * (HX - 0.02), 2.48, -3.35),
      { off: -0.010, thick: 0.030, mat: SOOT.mat, color: SOOT.color, rough: SOOT.rough });
  }
  body.wrap(noisyBox(0.95, 0.45, 0.10, 0.06, 2.9, 2.2).at(0, 1.35, -HZ + 0.02),
    { off: -0.010, thick: 0.030, mat: SOOT.mat, color: SOOT.color, rough: SOOT.rough });

  // subtle panel waviness
  body.displace((x, y, z) => 0.005 * fbm3(x * 2.7, y * 2.7, z * 2.7, 3), 0.005);

  /* ================================================================ GLASS */
  const glass = sculpt.part('glass', { res: 0.01, tris: 4000 });

  // split windscreen
  const WS_A = -0.3587;                       // rotation about X matching the rake
  const WS_Y = 1.90, WS_Z = 5.525;
  for (const s of [-1, 1]) {
    glass.add(box(0.50, 0.58, 0.022).rot(WS_A, 0, 0).at(s * 0.27, WS_Y - 0.012, WS_Z - 0.033), GLASS);
  }
  // centre divider
  glass.add(box(0.05, 0.60, 0.030).rot(WS_A, 0, 0).at(0, WS_Y, WS_Z), { mat: 9, color: [0.03, 0.03, 0.03], rough: 0.8 });
  // rear window
  glass.add(box(1.60, 0.62, 0.022).at(0, 1.95, -HZ + 0.045), GLASS);

  // side windows
  const winL = [[5.05, 1.05], [3.85, 1.05], [2.65, 1.05], [1.45, 1.05], [0.25, 1.05], [-0.95, 1.05], [-2.15, 1.05], [-3.35, 1.05], [-4.55, 1.05]];
  const winR = [[5.25, 0.70], [2.90, 1.05], [1.70, 1.05], [0.50, 1.05], [-0.70, 1.05], [-3.40, 1.05], [-4.60, 1.05]];
  const brokenL = [1, 3, 5, 7], brokenR = [0, 2, 4, 6];

  function sideWindow(part, s, zc, w, broken) {
    const x = s * (HX - WALL * 0.5);
    // opening through the wall
    body.sub(box(0.20, WH + 0.04, w + 0.04).at(x, WYC, zc), { k: 0.02, mat: 14, color: [0.04, 0.05, 0.06] });
    // rubber surround
    body.add(frameYZ(0.035, WH * 0.5 + 0.035, w * 0.5 + 0.035, 0.05).at(s * (HX - 0.012), WYC, zc), RUBBER);
    if (!broken) {
      part.add(box(0.022, WH - 0.05, w - 0.05).at(s * (HX - 0.048), WYC, zc), GLASS);
    } else {
      // jagged shards left along the bottom rail
      const n = 3;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const zz = zc + (t - 0.5) * (w - 0.10);
        const hh = 0.10 + 0.16 * Math.abs(Math.sin(i * 2.3 + zc));
        part.add(box(0.022, hh, (w - 0.10) / n * 0.8).at(s * (HX - 0.048), WY0 + hh * 0.5, zz), GLASS);
      }
      // a couple of teeth hanging from the top rail
      part.add(box(0.022, 0.09, 0.16).at(s * (HX - 0.048), WY1 - 0.045, zc - w * 0.22), GLASS);
      part.add(box(0.022, 0.06, 0.11).at(s * (HX - 0.048), WY1 - 0.030, zc + w * 0.30), GLASS);
    }
  }
  for (let i = 0; i < winL.length; i++) sideWindow(glass, 1, winL[i][0], winL[i][1], brokenL.indexOf(i) >= 0);
  for (let i = 0; i < winR.length; i++) sideWindow(glass, -1, winR[i][0], winR[i][1], brokenR.indexOf(i) >= 0);

  /* ================================================================ TRIM */
  const trim = sculpt.part('trim', { res: 0.01, tris: 9000 });

  // windscreen rubber + wipers
  trim.add(frameXY(1.10, 0.64, 0.035, 0.055).rot(WS_A, 0, 0).at(0, WS_Y, WS_Z), RUBBER);
  const WN = [0, 0.351, 0.936];
  trim.add(strap([[0.18, 1.45, 5.693], [0.66, 2.05, 5.468]], 0.016, 0.012, WN), { mat: 9, color: [0.03, 0.03, 0.03], rough: 0.8 });
  trim.add(strap([[-0.20, 1.45, 5.693], [-0.62, 2.02, 5.482]], 0.016, 0.012, WN), { mat: 9, color: [0.03, 0.03, 0.03], rough: 0.8 });

  // destination board
  trim.add(box(1.08, 0.19, 0.06).at(0, 2.72, 5.30), DARK);
  trim.add(box(1.14, 0.24, 0.030).at(0, 2.72, 5.28), { mat: 9, color: [0.05, 0.05, 0.05], rough: 0.85 });
  for (let i = 0; i < 7; i++) {
    trim.add(box(0.055, 0.11, 0.026).at(-0.42 + i * 0.14, 2.72, 5.335), AMBER);
  }
  // route number on the rear
  trim.add(box(0.42, 0.20, 0.05).at(0, 2.55, -HZ - 0.01), DARK);
  for (let i = 0; i < 3; i++) trim.add(box(0.05, 0.12, 0.026).at(-0.10 + i * 0.10, 2.55, -HZ - 0.04), AMBER);

  // headlights
  for (const s of [-1, 1]) {
    trim.add(cyl(0.05, 0.18, 0.02).rot(PI / 2, 0, 0).at(s * 0.86, 0.95, HZ - 0.01), CHROME);
    trim.add(cyl(0.045, 0.145, 0.02).rot(PI / 2, 0, 0).at(s * 0.86, 0.95, HZ + 0.015), { mat: 14, color: [0.55, 0.55, 0.50], rough: 0.08 });
    trim.add(cyl(0.03, 0.055, 0.01).rot(PI / 2, 0, 0).at(s * 1.10, 0.72, HZ + 0.01), { mat: 20, color: [1.0, 0.72, 0.30], rough: 0.3, emit: 0.5 });
  }
  // bumpers
  trim.add(box(HX + 0.04, 0.17, 0.11, 0.03).at(0, 0.44, HZ + 0.02), { mat: 9, color: [0.06, 0.06, 0.06], rough: 0.85 });
  trim.add(box(HX + 0.04, 0.17, 0.11, 0.03).at(0, 0.44, -HZ - 0.02), { mat: 9, color: [0.06, 0.06, 0.06], rough: 0.85 });
  // number plate
  trim.add(box(0.44, 0.12, 0.026).at(0, 0.62, HZ + 0.06), { mat: 12, color: [0.80, 0.80, 0.78], rough: 0.5 });

  // mirrors (outer edge 1.60 m, inside the 1.62 m test width)
  for (const s of [-1, 1]) {
    trim.add(capsule([s * 1.18, 2.34, 5.28], [s * 1.50, 2.46, 5.56], 0.022), STEEL);
    trim.add(box(0.04, 0.30, 0.19, 0.02).at(s * 1.54, 2.42, 5.58), { mat: 11, color: [0.12, 0.12, 0.13], rough: 0.4, metal: 0.8 });
    trim.add(box(0.026, 0.25, 0.15).at(s * 1.57, 2.42, 5.58), { mat: 14, color: [0.30, 0.32, 0.34], rough: 0.05, metal: 0.9 });
  }

  // rear engine grille
  body.sub(box(1.62, 0.58, 0.12).at(0, 1.02, -HZ + 0.03), { k: 0.02, mat: 13, color: [0.08, 0.08, 0.08], rough: 0.9 });
  for (let i = 0; i < 6; i++) {
    trim.add(box(1.50, 0.032, 0.06).at(0, 0.80 + i * 0.09, -HZ + 0.04), STEEL);
  }
  // tail lights
  for (const s of [-1, 1]) {
    trim.add(box(0.17, 0.36, 0.06, 0.02).at(s * 0.98, 1.08, -HZ - 0.01), RED);
    trim.add(box(0.17, 0.10, 0.06, 0.02).at(s * 0.98, 0.80, -HZ - 0.01), { mat: 20, color: [1.0, 0.78, 0.30], rough: 0.3, emit: 0.4 });
  }

  // roof hatches
  for (const z of [1.60, -1.90]) {
    trim.add(frameXZ(0.44, 0.05, 0.58, 0.055).at(0, Y1 + 0.012, z), RUBBER);
    trim.add(box(0.37, 0.045, 0.51, 0.02).at(0, Y1 + 0.022, z), { mat: 12, color: [0.55, 0.56, 0.55], rough: 0.5, metal: 0.2 });
    trim.add(box(0.10, 0.03, 0.03).at(0, Y1 + 0.05, z + 0.20), STEEL);
  }
  // roof AC units
  for (const z of [3.40, -3.60]) {
    trim.add(box(0.86, 0.17, 1.12, 0.05).at(0, Y1 + 0.10, z), { mat: 12, color: [0.62, 0.63, 0.62], rough: 0.55, metal: 0.15 });
    for (let i = 0; i < 5; i++) {
      trim.add(box(0.70, 0.026, 0.035).at(0, Y1 + 0.19, z - 0.40 + i * 0.20), STEEL);
    }
    trim.add(box(0.30, 0.05, 0.30, 0.02).at(0.20, Y1 + 0.20, z + 0.30), { mat: 9, color: [0.10, 0.10, 0.10], rough: 0.9 });
  }
  // roof vent pipes
  for (const z of [0.2, -0.6]) {
    trim.add(cyl(0.10, 0.055, 0.01).at(0.55, Y1 + 0.10, z), STEEL);
    trim.add(cyl(0.02, 0.075, 0.01).at(0.55, Y1 + 0.21, z), STEEL);
  }

  // folding doors, torn open on the right (-x)
  function doorLeaf(hingeZ, dir, ang, w, h, withGlass) {
    const hx = -HX - 0.005, hy = 1.28;
    const frame = frameYZ(0.032, h * 0.5, w * 0.5, 0.065)
      .at(0, 0, dir * w * 0.5).rot(0, ang, 0).at(hx, hy, hingeZ);
    trim.add(frame, PAINT);
    if (withGlass) {
      trim.add(box(0.022, h * 0.5 - 0.10, w * 0.5 - 0.09)
        .at(0.022, 0.05, dir * w * 0.5).rot(0, ang, 0).at(hx, hy, hingeZ), GLASS);
    }
    // hinge knuckle
    trim.add(cyl(0.05, 0.022, 0.008).at(hx, hy + h * 0.5 - 0.05, hingeZ), STEEL);
    trim.add(cyl(0.05, 0.022, 0.008).at(hx, hy - h * 0.5 + 0.05, hingeZ), STEEL);
  }
  for (const dz of [DOOR_F, DOOR_R]) {
    const zc = (dz[0] + dz[1]) * 0.5, w = dz[1] - dz[0];
    // opening
    body.sub(box(0.22, 1.90, w + 0.04).at(-HX + 0.03, 1.28, zc), { k: 0.02, mat: 9, color: [0.03, 0.03, 0.03] });
    // rubber surround
    body.add(frameYZ(0.045, 0.98, w * 0.5 + 0.05, 0.06).at(-HX - 0.008, 1.28, zc), RUBBER);
    // threshold
    trim.add(box(0.16, 0.05, w).at(-HX + 0.02, 0.36, zc), STEEL);
  }
  // front door: front leaf hanging at 29°, rear leaf torn clean off
  doorLeaf(DOOR_F[0], +1, -0.50, 0.60, 1.86, true);
  // rear door: both leaves folded back against the body
  doorLeaf(DOOR_R[0], +1, -2.94, 0.60, 1.86, true);
  doorLeaf(DOOR_R[1], -1, 2.94, 0.60, 1.86, true);
  // torn hinge plate
  trim.add(box(0.03, 0.22, 0.10).at(-HX - 0.02, 2.10, DOOR_F[1] - 0.05), RUST);

  /* ============================================================== WHEELS */
  const wheels = sculpt.part('wheels', { res: 0.012, tris: 6000 });
  function wheel(x, y, z, r, w) {
    const s = Math.sign(x) || 1;
    wheels.add(cyl(w * 0.5, r, 0.07).rot(0, 0, PI / 2).at(x, y, z), { mat: 9, color: [0.055, 0.055, 0.055], rough: 0.92 });
    wheels.add(cyl(w * 0.5 + 0.012, r * 0.87, 0.05).rot(0, 0, PI / 2).at(x, y, z), { mat: 9, color: [0.070, 0.070, 0.070], rough: 0.85 });
    wheels.add(cyl(w * 0.5 + 0.016, r * 0.53, 0.02).rot(0, 0, PI / 2).at(x, y, z), { mat: 11, color: [0.42, 0.42, 0.43], rough: 0.42, metal: 0.85 });
    wheels.add(cyl(w * 0.5 + 0.030, r * 0.17, 0.02).rot(0, 0, PI / 2).at(x, y, z), { mat: 11, color: [0.30, 0.30, 0.31], rough: 0.50, metal: 0.80 });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU;
      wheels.add(cyl(0.022, 0.024, 0.008).rot(0, 0, PI / 2)
        .at(x + s * (w * 0.5 + 0.022), y + Math.sin(a) * r * 0.34, z + Math.cos(a) * r * 0.34),
        { mat: 11, color: [0.25, 0.25, 0.26], rough: 0.5, metal: 0.8 });
    }
    // circumferential tread grooves
    for (const off of [-0.10, 0.0, 0.10]) {
      wheels.groove(torus(r - 0.004, 0.016).rot(0, 0, PI / 2).at(x + off * w, y, z),
        { width: 0.030, depth: 0.016, k: 0.002 });
    }
    // mud caked on the tyre
    wheels.wrap(noisyBox(w * 0.6, r * 0.5, r * 0.5, 0.05, 6.0, x * 3.0).at(x, y - r * 0.35, z),
      { off: -0.008, thick: 0.030, mat: MUD.mat, color: MUD.color, rough: MUD.rough });
  }
  wheel(1.03, WR, AX_F, WR, 0.32);
  wheel(-1.03, WR, AX_F, WR, 0.32);
  wheel(1.03, WR, AX_R, WR, 0.40);
  wheel(-1.03, WR, AX_R, WR, 0.40);

  /* ============================================================= INTERIOR */
  const interior = sculpt.part('interior', { res: 0.02, tris: 5000 });
  const SEAT = { mat: 21, color: [0.10, 0.14, 0.16], rough: 0.92 };
  const SEAT2 = { mat: 21, color: [0.14, 0.11, 0.10], rough: 0.92 };

  // floor
  interior.add(box(HX - 0.10, 0.035, HZ - 0.10).at(0, 0.40, 0), { mat: 17, color: [0.15, 0.14, 0.13], rough: 0.95 });
  // aisle strip
  interior.add(box(0.62, 0.025, HZ - 0.30).at(0, 0.44, 0), { mat: 21, color: [0.09, 0.09, 0.09], rough: 0.95 });

  // seat rows (2 + 2 around a central aisle)
  const seatShape = union([
    box(0.20, 0.055, 0.22).at(0, 0.46, 0),
    box(0.20, 0.30, 0.055).at(0, 0.62, -0.20),
    box(0.20, 0.06, 0.06).at(0, 0.40, 0.16),
  ], 0.02);
  const rows = [4.30, 3.10, 1.90, 0.70, -0.50, -1.70, -2.90, -4.10];
  for (let r = 0; r < rows.length; r++) {
    const z = rows[r];
    for (const x of [-0.92, -0.52, 0.52, 0.92]) {
      // leave the door apertures clear
      if (x < 0 && ((z > 3.3 && z < 5.0) || (z > -2.7 && z < -1.1))) continue;
      interior.add(seatShape.at(x, 0, z), (r + (x > 0 ? 1 : 0)) % 3 === 0 ? SEAT2 : SEAT);
    }
  }
  // grab poles
  for (const z of [4.60, 2.50, 0.10, -2.30, -4.60]) {
    for (const x of [-0.34, 0.34]) {
      interior.add(cyl(1.24, 0.022, 0.006).at(x, 1.66, z), { mat: 11, color: [0.58, 0.59, 0.58], rough: 0.30, metal: 0.85 });
    }
  }
  // ceiling handrails — cyl(halfHeight, radius): 5.1 m long, 22 mm thick
  for (const x of [-0.34, 0.34]) {
    interior.add(cyl(5.10, 0.022, 0.006).rot(PI / 2, 0, 0).at(x, 2.72, 0), { mat: 11, color: [0.58, 0.59, 0.58], rough: 0.30, metal: 0.85 });
  }
  // driver's area — dashboard spans the cab, not the whole street
  interior.add(box(1.05, 0.34, 0.52, 0.04).at(0, 1.06, 5.05), { mat: 21, color: [0.08, 0.08, 0.09], rough: 0.85 });
  interior.add(box(0.55, 0.10, 0.30, 0.03).at(-0.72, 1.26, 4.95), { mat: 21, color: [0.05, 0.05, 0.06], rough: 0.7 });
  interior.add(torus(0.20, 0.022).rot(PI / 2 - 0.42, 0, 0).at(-0.72, 1.20, 4.72), { mat: 9, color: [0.05, 0.05, 0.05], rough: 0.7 });
  interior.add(cyl(0.02, 0.022, 0.006).rot(0.42, 0, 0).at(-0.72, 1.10, 4.80), STEEL);
  interior.add(seatShape.at(-0.72, 0.05, 4.35), SEAT2);
  // a couple of fallen seats / debris
  interior.add(seatShape.at(0.55, 0.02, 1.30).rot(0, 0.7, 1.35), SEAT);
  interior.add(box(0.30, 0.10, 0.42, 0.03).at(-0.20, 0.47, -0.90).rot(0, 0.4, 0), { mat: 21, color: [0.20, 0.18, 0.14], rough: 0.95 });

  return [sculpt];
}

export const models = build();
export default build;
