// v_humvee.mjs — military utility vehicle. Hard-surface SDF sculpt, not skinned.
// 4.60 x 2.16 x 1.85 m, front towards +Z, wheels on y = 0. Sand/olive paint,
// slatted grille, round lamps, vertical split windscreen, X-stamped doors,
// fenders over 0.94 m tyres with deep lugs, roof hatch with a machine-gun ring
// and shield, jerrycans, antenna, stretched canvas/duffel bags.
// Fixed: bumpers / grille bars / rear rack / floor / dashboard were authored at
// full width (2x too wide), mirrors and roof bags now sit inside the 1.30 m test
// width, stencils and straps are >= 2 cells thick.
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
// annular sector plate in the XZ plane, extruded along Y (turret gun shield)
function arcPlate(r0, r1, a0, a1, halfY, steps = 10) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = lerp(a0, a1, i / steps);
    pts.push([Math.sin(a) * r1, Math.cos(a) * r1]);
  }
  for (let i = steps; i >= 0; i--) {
    const a = lerp(a0, a1, i / steps);
    pts.push([Math.sin(a) * r0, Math.cos(a) * r0]);
  }
  return poly(pts, halfY, 0.012, 'y');
}
// fender flare: a tube swept along an arc in the YZ plane at x = cx
function fenderArc(cx, cy, cz, R, r, a0, a1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = lerp(a0, a1, i / n);
    pts.push([cx, cy + Math.sin(a) * R, cz + Math.cos(a) * R]);
  }
  return tube(pts, r, 0.012);
}

/* ------------------------------------------------------------------ model */
export function build() {
  const HX = 1.08, HZ = 2.30, Y1 = 1.85;
  const AX_F = 1.60, AX_R = -1.60, WR = 0.47;
  const TRACK = 0.92, TYRE_W = 0.34;

  const OLIVE = { mat: 12, color: [0.30, 0.31, 0.22], rough: 0.62, metal: 0.10 };
  const OLIVE2 = { mat: 12, color: [0.24, 0.26, 0.18], rough: 0.66, metal: 0.10 };
  const SAND = { mat: 12, color: [0.52, 0.46, 0.33], rough: 0.70, metal: 0.06 };
  const DARK = { mat: 21, color: [0.045, 0.045, 0.045], rough: 0.92 };
  const RUBBER = { mat: 9, color: [0.035, 0.035, 0.035], rough: 0.90 };
  const GUN = { mat: 11, color: [0.10, 0.10, 0.11], rough: 0.48, metal: 0.75 };
  const STEEL = { mat: 11, color: [0.32, 0.32, 0.33], rough: 0.45, metal: 0.85 };
  const RUST = { mat: 13, color: [0.28, 0.15, 0.08], rough: 0.95, metal: 0.15 };
  const MUD = { mat: 17, color: [0.22, 0.18, 0.12], rough: 1.0 };
  const GLASS = { mat: 14, color: [0.09, 0.12, 0.12], rough: 0.07, metal: 0.0 };
  const CLOTH = { mat: 21, color: [0.26, 0.27, 0.19], rough: 0.98 };
  const WHITE = { mat: 12, color: [0.86, 0.86, 0.82], rough: 0.55, metal: 0.05 };
  const AMBER = { mat: 20, color: [1.00, 0.66, 0.16], rough: 0.4, emit: 1.6 };
  const RED = { mat: 20, color: [0.70, 0.05, 0.04], rough: 0.3, emit: 0.6 };

  const sculpt = new Sculpt('v_humvee', {
    sockets: {
      turret: { bone: null, pos: [0, Y1 + 0.02, -0.35] },
      pintle: { bone: null, pos: [0, Y1 + 0.30, -0.35] },
      hood: { bone: null, pos: [0, 1.30, 1.60] },
      rear: { bone: null, pos: [0, 1.20, -HZ] },
    },
  });

  /* ================================================================ BODY */
  const body = sculpt.part('body', { res: 0.018, tris: 22000 });

  // lower tub --------------------------------------------------------------
  body.add(box(1.00, 0.32, 2.18, 0.10).at(0, 0.72, 0), OLIVE);
  // chassis rails
  body.add(box(0.80, 0.10, 2.00, 0.03).at(0, 0.46, 0), { mat: 11, color: [0.12, 0.12, 0.12], rough: 0.7, metal: 0.6 });

  // wheel arches, liners and fender flares
  for (const s of [-1, 1]) {
    for (const az of [AX_F, AX_R]) {
      body.sub(cyl(0.32, 0.58, 0.02).rot(0, 0, PI / 2).at(s * TRACK, WR, az),
        { k: 0.02, mat: 13, color: [0.10, 0.09, 0.08], rough: 0.9 });
      body.add(cyl(0.03, 0.55, 0.01).rot(0, 0, PI / 2).at(s * 0.74, WR, az),
        { mat: 13, color: [0.06, 0.06, 0.06], rough: 0.95 });
      body.add(fenderArc(s * 1.00, WR, az, 0.60, 0.050, -0.12, PI + 0.12, 10), OLIVE2);
    }
  }

  // bonnet: flat wide sloping plate with a centre bulge and vents
  body.add(poly([[0.95, 1.02], [2.25, 1.02], [2.25, 1.20], [0.95, 1.32]], 0.92, 0.06, 'x'), OLIVE);
  body.add(box(0.26, 0.045, 0.60, 0.02).at(0, 1.30, 1.60), OLIVE2);
  // bonnet vents (two rows of slits)
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      body.sub(box(0.16, 0.016, 0.030).at(s * 0.52, 1.285 - i * 0.004, 1.30 + i * 0.10), { k: 0.004, mat: 13, color: [0.08, 0.08, 0.07], rough: 0.9 });
    }
  }
  // bonnet panel gaps
  body.groove(box(0.014, 0.20, 0.70).at(0, 1.20, 1.60), { width: 0.024, depth: 0.010, k: 0.002, mat: 13, color: [0.14, 0.13, 0.11], rough: 0.8 });
  for (const s of [-1, 1]) {
    body.groove(box(0.014, 0.20, 0.70).at(s * 0.62, 1.20, 1.60), { width: 0.024, depth: 0.010, k: 0.002, mat: 13, color: [0.14, 0.13, 0.11], rough: 0.8 });
  }

  // cabin shell (hollow so the windows are real openings)
  const CAB_Z0 = -1.45, CAB_Z1 = 0.95, CAB_Y0 = 1.00, CAB_Y1 = 1.80, CW = 0.05;
  body.add(box(1.00 - CW, (CAB_Y1 - CAB_Y0) * 0.5 - CW, (CAB_Z1 - CAB_Z0) * 0.5 - CW, 0.08)
    .at(0, (CAB_Y0 + CAB_Y1) * 0.5, (CAB_Z0 + CAB_Z1) * 0.5).shell(CW), OLIVE);

  // raked windscreen cut
  const WS_A = -0.6747, WS_Y = 1.55, WS_Z = 0.75;
  body.sub(box(0.86, 0.30, 0.18).rot(WS_A, 0, 0).at(0, WS_Y, WS_Z), { k: 0.02, mat: 14, color: [0.04, 0.05, 0.05] });
  // centre bar (vertical split windscreen)
  body.add(box(0.05, 0.32, 0.05).rot(WS_A, 0, 0).at(0, WS_Y, WS_Z), OLIVE2);

  // side windows (small, thick)
  const sideWin = [[0.35, 0.40], [-0.55, 0.40]];
  for (const s of [-1, 1]) {
    for (const w of sideWin) {
      body.sub(box(0.18, 0.36, w[1] + 0.04).at(s * 0.96, 1.50, w[0]), { k: 0.02, mat: 14, color: [0.04, 0.05, 0.05] });
      body.add(frameYZ(0.030, 0.215, w[1] * 0.5 + 0.035, 0.045).at(s * 0.975, 1.50, w[0]), RUBBER);
    }
  }
  // rear window
  body.sub(box(0.70, 0.30, 0.18).at(0, 1.50, CAB_Z0 + 0.02), { k: 0.02, mat: 14, color: [0.04, 0.05, 0.05] });

  // X-braced doors: two diagonal straps per door, both sides
  for (const s of [-1, 1]) {
    for (const dz of [0.35, -0.55]) {
      const x = s * 1.005;
      body.add(strap([[x, 1.16, dz - 0.34], [x, 1.82, dz + 0.34]], 0.030, 0.014, [1, 0, 0]), OLIVE2);
      body.add(strap([[x, 1.82, dz - 0.34], [x, 1.16, dz + 0.34]], 0.030, 0.014, [1, 0, 0]), OLIVE2);
      // door handle
      body.add(box(0.030, 0.035, 0.14, 0.01).at(s * 1.02, 1.28, dz + 0.22), GUN);
      // hinge
      body.add(box(0.030, 0.10, 0.05, 0.01).at(s * 1.02, 1.58, dz - 0.36), GUN);
    }
  }

  // panel gaps around the tub
  for (const z of [1.02, -0.10, -1.52]) {
    body.groove(box(1.10, 0.40, 0.014).at(0, 0.78, z), { width: 0.026, depth: 0.011, k: 0.002, mat: 13, color: [0.13, 0.12, 0.10], rough: 0.8 });
  }
  body.groove(box(1.10, 0.014, 2.20).at(0, 1.04, 0), { width: 0.026, depth: 0.010, k: 0.002, mat: 13, color: [0.13, 0.12, 0.10], rough: 0.8 });

  // rivets along the tub and the roof line
  const RIV = { mat: 11, color: [0.30, 0.30, 0.30], rough: 0.5, metal: 0.8 };
  for (const s of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const z = lerp(-2.00, 2.00, i / 11);
      body.add(sphere(0.016).at(s * 1.005, 0.96, z), RIV);
      body.add(sphere(0.016).at(s * 0.985, 1.76, z), RIV);
    }
  }

  // mud, rust, soot (conformal paint)
  body.wrap(noisyBox(1.18, 0.34, 2.40, 0.10, 2.1, 4.2).at(0, 0.60, 0),
    { off: -0.012, thick: 0.034, mat: MUD.mat, color: MUD.color, rough: MUD.rough });
  body.wrap(noisyBox(1.18, 0.20, 0.80, 0.10, 2.8, 8.4).at(0, 0.84, -1.90),
    { off: -0.012, thick: 0.034, mat: RUST.mat, color: RUST.color, rough: RUST.rough, metal: RUST.metal });
  body.wrap(noisyBox(0.30, 0.22, 0.70, 0.06, 3.2, 1.9).at(0.70, 1.28, 1.60),
    { off: -0.010, thick: 0.030, mat: RUST.mat, color: RUST.color, rough: RUST.rough, metal: RUST.metal });
  body.displace((x, y, z) => 0.004 * fbm3(x * 3.4, y * 3.4, z * 3.4, 3), 0.004);

  /* ================================================================ GLASS */
  const glass = sculpt.part('glass', { res: 0.01, tris: 2500 });
  // split windscreen
  for (const s of [-1, 1]) {
    glass.add(box(0.39, 0.27, 0.026).rot(WS_A, 0, 0).at(s * 0.215, WS_Y - 0.010, WS_Z - 0.030), GLASS);
  }
  for (const s of [-1, 1]) {
    for (const w of sideWin) {
      glass.add(box(0.026, 0.32, w[1] - 0.04).at(s * 0.945, 1.50, w[0]), GLASS);
    }
  }
  glass.add(box(0.64, 0.26, 0.026).at(0, 1.50, CAB_Z0 + 0.045), GLASS);

  /* ================================================================ TRIM */
  const trim = sculpt.part('trim', { res: 0.01, tris: 9000 });

  // slatted grille
  body.sub(box(1.00, 0.22, 0.14).at(0, 1.00, 2.24), { k: 0.02, mat: 13, color: [0.07, 0.07, 0.07], rough: 0.9 });
  for (let i = 0; i < 7; i++) {
    trim.add(box(0.055, 0.26, 0.05, 0.01).at(-0.54 + i * 0.18, 1.00, 2.27), GUN);
  }
  trim.add(box(1.04, 0.045, 0.06, 0.01).at(0, 1.16, 2.27), GUN);
  trim.add(box(1.04, 0.045, 0.06, 0.01).at(0, 0.84, 2.27), GUN);

  // round lamps
  for (const s of [-1, 1]) {
    trim.add(cyl(0.05, 0.13, 0.02).rot(PI / 2, 0, 0).at(s * 0.78, 1.05, 2.27), GUN);
    trim.add(cyl(0.045, 0.10, 0.02).rot(PI / 2, 0, 0).at(s * 0.78, 1.05, 2.30), { mat: 14, color: [0.60, 0.60, 0.55], rough: 0.08 });
    trim.add(cyl(0.03, 0.045, 0.01).rot(PI / 2, 0, 0).at(s * 0.94, 0.86, 2.28), AMBER);
  }
  // front bumper + tow hooks
  trim.add(box(1.02, 0.14, 0.12, 0.03).at(0, 0.50, 2.32), { mat: 9, color: [0.07, 0.07, 0.07], rough: 0.85 });
  for (const s of [-1, 1]) {
    trim.add(torus(0.055, 0.018).rot(PI / 2, 0, 0).at(s * 0.60, 0.48, 2.40), GUN);
    trim.add(box(0.06, 0.10, 0.06, 0.01).at(s * 0.60, 0.56, 2.36), GUN);
  }
  // rear bumper
  trim.add(box(1.00, 0.13, 0.11, 0.03).at(0, 0.52, -2.32), { mat: 9, color: [0.07, 0.07, 0.07], rough: 0.85 });
  // tail lights
  for (const s of [-1, 1]) {
    trim.add(box(0.13, 0.20, 0.05, 0.02).at(s * 0.88, 0.95, -2.30), RED);
  }
  // mirrors (outer edge 1.25 m, inside the 1.30 m test width)
  for (const s of [-1, 1]) {
    trim.add(capsule([s * 0.95, 1.60, 0.90], [s * 1.18, 1.70, 1.05], 0.018), GUN);
    trim.add(box(0.035, 0.22, 0.14, 0.02).at(s * 1.21, 1.68, 1.07), GUN);
    trim.add(box(0.026, 0.18, 0.11).at(s * 1.235, 1.68, 1.07), { mat: 14, color: [0.30, 0.32, 0.33], rough: 0.05, metal: 0.9 });
  }

  // snorkel on the left (+x)
  trim.add(cyl(0.42, 0.055, 0.01).at(1.00, 1.28, 0.62), GUN);
  trim.add(cyl(0.05, 0.055, 0.01).rot(PI / 2, 0, 0).at(1.00, 1.70, 0.80), GUN);
  trim.add(cyl(0.06, 0.075, 0.01).rot(PI / 2, 0, 0).at(1.00, 1.70, 0.90), { mat: 9, color: [0.05, 0.05, 0.05], rough: 0.9 });
  trim.add(box(0.10, 0.10, 0.10, 0.02).at(1.00, 1.08, 0.62), GUN);

  // jerry cans on the rear
  for (const s of [-1, 1]) {
    const cx = s * 0.50, cz = -2.20;
    trim.add(box(0.34, 0.44, 0.16, 0.02).at(cx, 1.22, cz), OLIVE2);
    trim.add(strap([[cx - 0.15, 1.02, cz - 0.09], [cx + 0.15, 1.42, cz - 0.09]], 0.022, 0.012, [0, 0, 1]), OLIVE);
    trim.add(strap([[cx + 0.15, 1.02, cz - 0.09], [cx - 0.15, 1.42, cz - 0.09]], 0.022, 0.012, [0, 0, 1]), OLIVE);
    trim.add(cyl(0.03, 0.045, 0.01).at(cx + 0.10, 1.48, cz), GUN);
  }
  // rear rack
  trim.add(box(0.95, 0.05, 0.10, 0.01).at(0, 1.50, -2.28), GUN);
  for (const s of [-1, 1]) trim.add(box(0.05, 0.30, 0.05, 0.01).at(s * 0.88, 1.36, -2.28), GUN);

  // roof hatch + turret ring
  const TZ = -0.35;
  trim.add(cyl(0.04, 0.42, 0.01).at(0, Y1 + 0.01, TZ), OLIVE2);
  trim.add(cyl(0.05, 0.36, 0.01).at(0, Y1 + 0.03, TZ), GUN);
  trim.add(torus(0.34, 0.028).at(0, Y1 + 0.06, TZ), STEEL);
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    trim.add(cyl(0.03, 0.022, 0.008).at(Math.sin(a) * 0.30, Y1 + 0.07, TZ + Math.cos(a) * 0.30), STEEL);
  }
  // gun shield (curved plate, open at the back)
  trim.add(arcPlate(0.36, 0.42, -1.15, 1.15, 0.24, 12).at(0, Y1 + 0.30, TZ), OLIVE2);
  trim.add(arcPlate(0.36, 0.42, -1.15, 1.15, 0.03, 12).at(0, Y1 + 0.55, TZ), OLIVE2);
  // pintle + heavy machine gun
  trim.add(cyl(0.16, 0.035, 0.008).at(0, Y1 + 0.20, TZ), GUN);
  trim.add(box(0.11, 0.11, 0.46, 0.02).at(0, Y1 + 0.40, TZ + 0.16), GUN);
  trim.add(box(0.13, 0.13, 0.16, 0.02).at(0, Y1 + 0.40, TZ - 0.10), GUN);
  trim.add(cyl(0.34, 0.026, 0.006).rot(PI / 2, 0, 0).at(0, Y1 + 0.40, TZ + 0.56), GUN);
  trim.add(cyl(0.07, 0.040, 0.006).rot(PI / 2, 0, 0).at(0, Y1 + 0.40, TZ + 0.92), GUN);
  trim.add(box(0.16, 0.10, 0.20, 0.02).at(0.14, Y1 + 0.34, TZ + 0.02), { mat: 9, color: [0.06, 0.06, 0.06], rough: 0.9 });
  trim.add(cyl(0.05, 0.030, 0.006).rot(0, 0, PI / 2).at(-0.10, Y1 + 0.46, TZ + 0.10), GUN);
  // spare barrel
  trim.add(cyl(0.26, 0.024, 0.006).rot(0.3, 0, 0.2).at(-0.55, Y1 + 0.10, TZ - 0.30), GUN);

  // antennae
  for (const s of [-1, 1]) {
    trim.add(cyl(0.55, 0.010, 0.004).at(s * 0.90, Y1 + 0.30, -1.30), GUN);
    trim.add(cyl(0.05, 0.030, 0.008).at(s * 0.90, Y1 + 0.03, -1.30), GUN);
  }
  trim.add(cyl(0.30, 0.008, 0.004).at(0.30, Y1 + 0.18, 0.55), GUN);

  // roof baggage: stretched canvas + duffel bags (inside the body width)
  trim.add(box(0.42, 0.20, 0.70, 0.05).at(-0.45, Y1 + 0.12, -1.05), CLOTH);
  trim.add(box(0.35, 0.16, 0.55, 0.05).at(0.45, Y1 + 0.10, -1.10), CLOTH);
  for (const z of [-1.30, -0.85]) {
    trim.add(strap([[-0.86, Y1 + 0.02, z], [0.86, Y1 + 0.02, z]], 0.020, 0.012, [0, 1, 0]), { mat: 9, color: [0.05, 0.05, 0.05], rough: 0.9 });
  }
  trim.add(box(0.50, 0.14, 0.40, 0.04).at(0.0, Y1 + 0.09, 0.30), { mat: 5, color: [0.22, 0.23, 0.16], rough: 0.95 });

  // white stencil unit markings (>= 2 cells thick)
  const stencil = (x, y, z, w, h, ry = 0) => trim.add(box(w, h, 0.026).rot(0, ry, 0).at(x, y, z), WHITE);
  // hood star
  stencil(0, 1.325, 1.60, 0.10, 0.10);
  stencil(0, 1.325, 1.60, 0.26, 0.035);
  stencil(0, 1.325, 1.60, 0.035, 0.26);
  // door number bars
  for (const s of [-1, 1]) {
    stencil(s * 1.012, 1.40, 0.35, 0.026, 0.16, 0);
    stencil(s * 1.012, 1.40, 0.19, 0.026, 0.16, 0);
    stencil(s * 1.012, 1.40, 0.51, 0.026, 0.16, 0);
  }
  // rear rank stripes
  for (let i = 0; i < 3; i++) stencil(-0.30 + i * 0.30, 1.28, -2.315, 0.16, 0.05);

  /* ============================================================== WHEELS */
  const wheels = sculpt.part('wheels', { res: 0.012, tris: 6000 });
  function wheel(x, y, z, r, w) {
    const s = Math.sign(x) || 1;
    wheels.add(cyl(w * 0.5, r, 0.08).rot(0, 0, PI / 2).at(x, y, z), { mat: 9, color: [0.050, 0.050, 0.050], rough: 0.94 });
    wheels.add(cyl(w * 0.5 + 0.012, r * 0.80, 0.05).rot(0, 0, PI / 2).at(x, y, z), { mat: 9, color: [0.065, 0.065, 0.065], rough: 0.88 });
    wheels.add(cyl(w * 0.5 + 0.016, r * 0.50, 0.02).rot(0, 0, PI / 2).at(x, y, z), { mat: 11, color: [0.34, 0.34, 0.35], rough: 0.45, metal: 0.85 });
    wheels.add(cyl(w * 0.5 + 0.030, r * 0.16, 0.02).rot(0, 0, PI / 2).at(x, y, z), { mat: 11, color: [0.24, 0.24, 0.25], rough: 0.55, metal: 0.8 });
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU;
      wheels.add(cyl(0.022, 0.026, 0.008).rot(0, 0, PI / 2)
        .at(x + s * (w * 0.5 + 0.024), y + Math.sin(a) * r * 0.32, z + Math.cos(a) * r * 0.32),
        { mat: 11, color: [0.22, 0.22, 0.23], rough: 0.5, metal: 0.8 });
    }
    // deep off-road lugs
    const n = 16;
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      wheels.add(box(w * 0.40, 0.040, 0.060).rot(a, 0, 0)
        .at(x, y + ca * (r - 0.014), z + sa * (r - 0.014)), { mat: 9, color: [0.045, 0.045, 0.045], rough: 0.95 });
    }
    wheels.wrap(noisyBox(w * 0.6, r * 0.55, r * 0.55, 0.05, 5.0, x * 4.0).at(x, y - r * 0.30, z),
      { off: -0.008, thick: 0.030, mat: MUD.mat, color: MUD.color, rough: MUD.rough });
  }
  wheel(TRACK, WR, AX_F, WR, TYRE_W);
  wheel(-TRACK, WR, AX_F, WR, TYRE_W);
  wheel(TRACK, WR, AX_R, WR, TYRE_W);
  wheel(-TRACK, WR, AX_R, WR, TYRE_W);

  /* ============================================================= INTERIOR */
  const interior = sculpt.part('interior', { res: 0.02, tris: 3000 });
  const SEAT = { mat: 21, color: [0.13, 0.14, 0.11], rough: 0.95 };
  // floor (half width, not full)
  interior.add(box(0.90, 0.04, 2.10).at(0, 1.04, -0.20), { mat: 17, color: [0.12, 0.12, 0.11], rough: 0.95 });
  const seatShape = union([
    box(0.22, 0.06, 0.24).at(0, 0.50, 0),
    box(0.22, 0.34, 0.06).at(0, 0.68, -0.22),
  ], 0.02);
  interior.add(seatShape.at(-0.50, 1.04, 0.30), SEAT);
  interior.add(seatShape.at(0.50, 1.04, 0.30), SEAT);
  interior.add(seatShape.at(-0.50, 1.04, -0.55), SEAT);
  interior.add(seatShape.at(0.50, 1.04, -0.55), SEAT);
  // dashboard + wheel (half width)
  interior.add(box(0.90, 0.22, 0.30, 0.03).at(0, 1.28, 0.78), { mat: 21, color: [0.07, 0.07, 0.07], rough: 0.85 });
  interior.add(torus(0.17, 0.020).rot(PI / 2 - 0.5, 0, 0).at(-0.48, 1.32, 0.60), { mat: 9, color: [0.05, 0.05, 0.05], rough: 0.7 });
  interior.add(cyl(0.02, 0.020, 0.006).rot(0.5, 0, 0).at(-0.48, 1.24, 0.68), STEEL);
  // cargo
  interior.add(box(0.30, 0.30, 0.50, 0.04).at(0.35, 1.22, -1.10), { mat: 5, color: [0.24, 0.25, 0.17], rough: 0.95 });
  interior.add(box(0.40, 0.22, 0.40, 0.04).at(-0.40, 1.18, -1.15), { mat: 21, color: [0.18, 0.17, 0.14], rough: 0.95 });

  return [sculpt];
}

export const models = build();
export default build;
