// Loot / scavenge props. Offline SDF sculpts (Node 22 ESM). Metres, Y up, base y=0, front +Z.
import { Sculpt } from '../sculpt.mjs';
import { sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, poly, fn, fbm3, TAU } from '../sdf.mjs';
const PI = Math.PI, HP = PI / 2;
function blob(cx, cy, cz, r, seed) {
  const ox = seed * 13.17, oy = seed * 7.31, oz = seed * 3.77;
  return fn((x, y, z) => {
    const dx = x - cx, dy = y - cy, dz = z - cz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - r + 0.005 * fbm3(x * 8 + ox, y * 8 + oy, z * 8 + oz, 2);
  }, [cx, cy, cz], r + 0.03);
}
function hinge(sh, H, rx) {
  const c = Math.cos(rx), s = Math.sin(rx);
  return sh.at(0, c * H[1] + s * H[2], -s * H[1] + c * H[2]).rot(rx, 0, 0);
}
function p_cart() { // shopping cart: wire basket r .0038 @ 4.5 cm, castors, one wheel missing
  const s = new Sculpt('p_cart');
  const p = s.part('basket', { res: 0.0025, tris: 9000 });
  const q = s.part('chassis', { res: 0.005, tris: 7000 });
  const ST = [0.62, 0.63, 0.64], SD = [0.40, 0.41, 0.42], BK = [0.05, 0.05, 0.055], RU = [0.26, 0.115, 0.05], PL = [0.10, 0.12, 0.16];
  const wire = (ax, ay, az, bx, by, bz, r = 0.0038) => p.add(capsule([ax, ay, az], [bx, by, bz], r), { mat: 11, color: ST, rough: 0.32, metal: 0.85, k: 0.0015 });
  const y0 = 0.42, y1 = 0.86, bw = 0.20, bd0 = -0.30, bd1 = 0.45, tw = 0.28, td0 = -0.38, td1 = 0.55, step = 0.045;
  const nX = Math.round(tw * 2 / step), nZ = Math.round((td1 - td0) / step);
  for (let i = 0; i <= nX; i++) {
    const u = i / nX;
    wire(-bw + 2 * bw * u, y0, bd1, -tw + 2 * tw * u, y1, td1);
    wire(-bw + 2 * bw * u, y0, bd0, -tw + 2 * tw * u, y1, td0);
  }
  for (let i = 0; i <= nZ; i++) {
    const u = i / nZ;
    wire(bw, y0, bd0 + (bd1 - bd0) * u, tw, y1, td0 + (td1 - td0) * u);
    wire(-bw, y0, bd0 + (bd1 - bd0) * u, -tw, y1, td0 + (td1 - td0) * u);
  }
  const rings = Math.round((y1 - y0) / 0.06);
  for (let j = 0; j <= rings; j++) {
    const t = j / rings, y = y0 + (y1 - y0) * t, hx = bw + (tw - bw) * t, z0 = bd0 + (td0 - bd0) * t, z1 = bd1 + (td1 - bd1) * t;
    wire(-hx, y, z1, hx, y, z1); wire(-hx, y, z0, hx, y, z0); wire(hx, y, z0, hx, y, z1); wire(-hx, y, z0, -hx, y, z1);
  }
  for (let x = -bw; x <= bw + 1e-6; x += 0.075) wire(x, y0, bd0, x, y0, bd1);
  for (let z = bd0; z <= bd1 + 1e-6; z += 0.075) wire(-bw, y0, z, bw, y0, z);
  wire(-tw, y1, td1, tw, y1, td1, 0.006); wire(-tw, y1, td0, tw, y1, td0, 0.006);
  wire(tw, y1, td0, tw, y1, td1, 0.006); wire(-tw, y1, td0, -tw, y1, td1, 0.006);
  wire(-0.20, 0.70, td1 + 0.01, 0.20, 0.70, td1 + 0.01, 0.004);
  wire(-0.20, 0.78, td1 + 0.01, 0.20, 0.78, td1 + 0.01, 0.004);
  for (let i = 0; i <= 4; i++) { const x = -0.20 + 0.40 * i / 4; wire(x, 0.70, td1 + 0.01, x, 0.78, td1 + 0.01, 0.003); }
  for (const sx of [-1, 1]) q.add(tube([[sx * 0.26, 0.98, -0.42], [sx * 0.26, 0.90, -0.30], [sx * 0.24, 0.60, -0.10], [sx * 0.22, 0.30, 0.20], [sx * 0.20, 0.20, 0.42]], 0.014, 0.01), { mat: 11, color: SD, rough: 0.38, metal: 0.8, k: 0.006 });
  q.add(capsule([-0.26, 0.98, -0.42], [0.26, 0.98, -0.42], 0.016), { mat: 11, color: SD, rough: 0.38, metal: 0.8, k: 0.004 });
  q.add(cyl(0.020, 0.24).rot(0, 0, HP).at(0, 0.98, -0.42), { mat: 10, color: PL, rough: 0.6, metal: 0.05, k: 0.004 });
  for (const sx of [-1, 1]) q.add(capsule([sx * 0.20, 0.20, -0.20], [sx * 0.20, 0.20, 0.40], 0.010), { mat: 11, color: SD, rough: 0.4, metal: 0.8, k: 0.004 });
  for (let i = 0; i < 5; i++) { const z = -0.20 + i * 0.15; q.add(capsule([-0.20, 0.20, z], [0.20, 0.20, z], 0.008), { mat: 11, color: SD, rough: 0.4, metal: 0.8, k: 0.004 }); }
  const castor = (x, z, missing) => {
    q.add(box(0.030, 0.070, 0.050, 0.008).at(x, 0.16, z), { mat: 11, color: SD, rough: 0.45, metal: 0.7, k: 0.004 });
    q.add(cyl(0.012, 0.012).at(x, 0.20, z), { mat: 11, color: ST, rough: 0.4, metal: 0.75, k: 0.003 });
    if (!missing) {
      q.add(cyl(0.018, 0.050).rot(0, 0, HP).at(x, 0.050, z), { mat: 9, color: BK, rough: 0.85, metal: 0, k: 0.004 });
      q.add(cyl(0.020, 0.020).rot(0, 0, HP).at(x, 0.050, z), { mat: 11, color: ST, rough: 0.4, metal: 0.75, k: 0.003 });
    } else q.add(box(0.026, 0.030, 0.040, 0.006).at(x, 0.10, z), { mat: 11, color: RU, rough: 0.9, metal: 0.3, k: 0.003 });
  };
  castor(-0.20, -0.20, false); castor(0.20, -0.20, false); castor(-0.20, 0.40, false); castor(0.20, 0.40, true);
  q.wrap(blob(0.20, 0.30, 0.30, 0.05, 7), { off: 0.0016, thick: 0.0026, mat: 13, color: RU, rough: 0.95, metal: 0.1, k: 0.002 });
  q.displace((x, y, z) => 0.0015 * fbm3(x * 60, y * 60, z * 60, 2), 0.003);
  return s;
}
function p_crate() { // .8 cube: planks, cross brace, nails, stencil, splintered edge
  const s = new Sculpt('p_crate');
  const p = s.part('crate', { res: 0.006, tris: 6000 });
  const WO = [0.42, 0.30, 0.17], WD = [0.30, 0.21, 0.12], WL = [0.50, 0.37, 0.22], NA = [0.22, 0.22, 0.23], ST = [0.80, 0.78, 0.70];
  p.add(box(0.40, 0.40, 0.40, 0.010).at(0, 0.40, 0), { mat: 18, color: WO, rough: 0.88, metal: 0, k: 0.010 });
  for (let i = 1; i <= 3; i++) {
    const y = i * 0.10;
    p.sub(box(0.41, 0.005, 0.02).at(0, y, 0.40), { k: 0.002 }); p.sub(box(0.41, 0.005, 0.02).at(0, y, -0.40), { k: 0.002 });
    p.sub(box(0.02, 0.005, 0.41).at(0.40, y, 0), { k: 0.002 }); p.sub(box(0.02, 0.005, 0.41).at(-0.40, y, 0), { k: 0.002 });
  }
  for (let i = 1; i <= 2; i++) {
    const x = -0.40 + i * 0.2667;
    p.sub(box(0.005, 0.41, 0.02).at(x, 0.40, 0.40), { k: 0.002 }); p.sub(box(0.005, 0.41, 0.02).at(x, 0.40, -0.40), { k: 0.002 });
  }
  for (const sz of [-1, 1]) for (const a of [0.72, -0.72])
    p.add(box(0.075, 0.60, 0.022, 0.006).rot(0, 0, a).at(0, 0.40, sz * 0.412), { mat: 18, color: WD, rough: 0.88, metal: 0, k: 0.006 });
  for (const z of [-0.24, 0.0, 0.24]) p.add(box(0.80, 0.020, 0.16, 0.004).at(0, 0.805, z), { mat: 18, color: WL, rough: 0.88, metal: 0, k: 0.004 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let i = 0; i < 3; i++)
    p.add(cyl(0.004, 0.006).rot(HP, 0, 0).at(sx * 0.34, 0.12 + i * 0.26, sz * 0.405), { mat: 11, color: NA, rough: 0.5, metal: 0.7, k: 0.001 });
  p.wrap(box(0.16, 0.11, 0.02).at(-0.16, 0.30, 0.405), { off: 0.0016, thick: 0.0022, mat: 18, color: ST, rough: 0.85, metal: 0, k: 0.002 });
  p.wrap(box(0.13, 0.08, 0.02).at(-0.16, 0.30, 0.405), { off: 0.0038, thick: 0.0018, mat: 18, color: WO, rough: 0.88, metal: 0, k: 0.002 });
  const ar = [[-0.020, 0], [0.020, 0], [0.020, 0.045], [0.045, 0.045], [0, 0.095], [-0.045, 0.045], [-0.020, 0.045]];
  p.wrap(poly(ar, 0.02, 0.002, 'z').at(0.18, 0.26, 0.405), { off: 0.0016, thick: 0.0022, mat: 18, color: ST, rough: 0.85, metal: 0, k: 0.002 });
  p.sub(box(0.10, 0.10, 0.10).rot(0.4, 0.3, 0.5).at(0.38, 0.78, 0.38), { k: 0.008 });
  p.add(cone([0.36, 0.76, 0.36], [0.46, 0.86, 0.44], 0.012, 0.001), { mat: 18, color: WL, rough: 0.9, metal: 0, k: 0.002 });
  p.add(cone([0.34, 0.74, 0.38], [0.42, 0.80, 0.48], 0.009, 0.001), { mat: 18, color: WL, rough: 0.9, metal: 0, k: 0.002 });
  p.add(cone([0.38, 0.72, 0.34], [0.48, 0.78, 0.38], 0.008, 0.001), { mat: 18, color: WD, rough: 0.9, metal: 0, k: 0.002 });
  p.displace((x, y, z) => 0.0035 * fbm3(x * 18, y * 60, z * 18, 3) + 0.002 * Math.sin(y * 90), 0.007);
  return s;
}
function p_ammo() { // olive ammo can .30 x .15 x .19 + loose cartridges
  const s = new Sculpt('p_ammo');
  const p = s.part('can', { res: 0.004, tris: 4000 });
  const q = s.part('rounds', { res: 0.003, tris: 1000 });
  const OL = [0.22, 0.24, 0.15], OD = [0.15, 0.17, 0.10], ST = [0.36, 0.37, 0.38];
  const BR = [0.72, 0.56, 0.20], CU = [0.55, 0.20, 0.12], YE = [0.78, 0.64, 0.10], RU = [0.26, 0.115, 0.05];
  p.add(box(0.15, 0.065, 0.095, 0.008).at(0, 0.065, 0), { mat: 12, color: OL, rough: 0.62, metal: 0.25, k: 0.008 });
  p.add(box(0.155, 0.022, 0.100, 0.006).at(0, 0.140, 0), { mat: 12, color: OD, rough: 0.60, metal: 0.25, k: 0.006 });
  p.add(box(0.150, 0.008, 0.095, 0.004).at(0, 0.128, 0), { mat: 12, color: OD, rough: 0.60, metal: 0.25, k: 0.004 });
  p.add(box(0.030, 0.040, 0.012, 0.004).at(0, 0.115, 0.100), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.003 });
  p.add(box(0.014, 0.030, 0.010, 0.003).at(0, 0.145, 0.104), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.002 });
  p.add(tube([[-0.055, 0.152, 0], [-0.055, 0.185, 0], [0.055, 0.185, 0], [0.055, 0.152, 0]], 0.007, 0.005), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.004 });
  p.add(cyl(0.008, 0.060).rot(0, 0, HP).at(0, 0.132, -0.098), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.003 });
  p.wrap(box(0.09, 0.010, 0.01).at(0, 0.085, 0.096), { off: 0.0012, thick: 0.0018, mat: 12, color: YE, rough: 0.7, metal: 0, k: 0.001 });
  p.wrap(box(0.06, 0.010, 0.01).at(0, 0.065, 0.096), { off: 0.0012, thick: 0.0018, mat: 12, color: YE, rough: 0.7, metal: 0, k: 0.001 });
  p.wrap(box(0.010, 0.05, 0.01).at(0.10, 0.075, 0.096), { off: 0.0012, thick: 0.0018, mat: 12, color: YE, rough: 0.7, metal: 0, k: 0.001 });
  p.wrap(blob(-0.10, 0.03, 0.06, 0.03, 3), { off: 0.0014, thick: 0.0024, mat: 13, color: RU, rough: 0.95, metal: 0.1, k: 0.002 });
  p.displace((x, y, z) => 0.0018 * fbm3(x * 70, y * 70, z * 70, 2), 0.003);
  const round = (x, z, yaw, seed) => {
    const dx = Math.sin(yaw), dz = Math.cos(yaw), len = 0.050 + (seed * 0.37 % 1) * 0.008, y = 0.006;
    q.add(capsule([x - dx * len * 0.5, y, z - dz * len * 0.5], [x + dx * len * 0.5, y, z + dz * len * 0.5], 0.0048), { mat: 11, color: BR, rough: 0.30, metal: 0.85, k: 0.002 });
    q.add(cone([x + dx * len * 0.5, y, z + dz * len * 0.5], [x + dx * (len * 0.5 + 0.014), y, z + dz * (len * 0.5 + 0.014)], 0.0048, 0.0008), { mat: 11, color: CU, rough: 0.35, metal: 0.7, k: 0.002 });
  };
  round(0.22, 0.05, 0.4, 1); round(0.26, -0.02, 1.1, 2); round(0.19, -0.08, -0.6, 3); round(-0.20, 0.10, 2.2, 4);
  return s;
}
function p_guncase() { // .95 x .35 x .16 black hard case, ribs, latches, half open with foam
  const s = new Sculpt('p_guncase');
  const p = s.part('case', { res: 0.005, tris: 4000 });
  const q = s.part('lid', { res: 0.005, tris: 2000 });
  const BK = [0.045, 0.045, 0.050], BL = [0.075, 0.075, 0.082], FO = [0.085, 0.085, 0.090], ST = [0.36, 0.37, 0.38], RU = [0.26, 0.115, 0.05];
  p.add(box(0.475, 0.050, 0.175, 0.015).at(0, 0.050, 0), { mat: 10, color: BK, rough: 0.55, metal: 0.05, k: 0.010 });
  p.sub(box(0.455, 0.045, 0.155, 0.010).at(0, 0.055, 0), { k: 0.004 });
  p.add(box(0.440, 0.035, 0.140, 0.008).at(0, 0.045, 0), { mat: 21, color: FO, rough: 0.95, metal: 0, k: 0.006 });
  p.sub(box(0.30, 0.030, 0.030, 0.006).at(-0.02, 0.055, 0.02), { k: 0.004 });
  p.sub(box(0.06, 0.030, 0.055, 0.006).at(0.10, 0.055, 0.02), { k: 0.004 });
  p.sub(box(0.05, 0.030, 0.040, 0.006).at(-0.16, 0.055, 0.02), { k: 0.004 });
  p.sub(cyl(0.020, 0.012).rot(0, 0, HP).at(0.20, 0.055, 0.02), { k: 0.003 });
  for (let i = -3; i <= 3; i++) p.add(box(0.020, 0.012, 0.34, 0.004).at(i * 0.12, 0.006, 0), { mat: 10, color: BL, rough: 0.55, metal: 0.05, k: 0.004 });
  for (const sx of [-1, 1]) {
    p.add(box(0.040, 0.030, 0.014, 0.004).at(sx * 0.30, 0.085, 0.178), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.003 });
    p.add(box(0.020, 0.018, 0.010, 0.003).at(sx * 0.30, 0.105, 0.184), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.002 });
  }
  p.add(tube([[-0.08, 0.075, 0.180], [-0.08, 0.045, 0.205], [0.08, 0.045, 0.205], [0.08, 0.075, 0.180]], 0.010, 0.008), { mat: 10, color: BL, rough: 0.6, metal: 0.05, k: 0.004 });
  p.add(cyl(0.008, 0.40).rot(0, 0, HP).at(0, 0.100, -0.178), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.003 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.add(box(0.05, 0.05, 0.05, 0.012).at(sx * 0.455, 0.05, sz * 0.155), { mat: 10, color: BL, rough: 0.55, metal: 0.05, k: 0.006 });
  p.wrap(blob(0.40, 0.02, 0.10, 0.04, 5), { off: 0.0014, thick: 0.0024, mat: 13, color: RU, rough: 0.95, metal: 0.1, k: 0.002 });
  p.displace((x, y, z) => 0.0018 * fbm3(x * 60, y * 60, z * 60, 2), 0.003);
  const H = [0, 0.100, -0.175];
  q.add(hinge(box(0.475, 0.016, 0.175, 0.012).at(0, 0, 0.175), H, -0.62), { mat: 10, color: BK, rough: 0.55, metal: 0.05, k: 0.008 });
  for (let i = -3; i <= 3; i++) q.add(hinge(box(0.020, 0.010, 0.34, 0.004).at(i * 0.12, 0.008, 0.175), H, -0.62), { mat: 10, color: BL, rough: 0.55, metal: 0.05, k: 0.004 });
  q.add(hinge(box(0.44, 0.012, 0.15, 0.006).at(0, -0.008, 0.175), H, -0.62), { mat: 21, color: FO, rough: 0.95, metal: 0, k: 0.004 });
  return s;
}
export function build() { return [p_cart(), p_crate(), p_ammo(), p_guncase()]; }
export const models = build();
export default build;
