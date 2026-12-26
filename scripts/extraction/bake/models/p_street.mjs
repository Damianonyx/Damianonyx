// Street / avenue props. Offline SDF sculpts (Node 22 ESM, no DOM). Metres, Y up, base y=0, front +Z.
import { Sculpt } from '../sculpt.mjs';
import { sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, poly, fn, fbm3, ridge3, TAU } from '../sdf.mjs';
const PI = Math.PI, HP = PI / 2;
const h1 = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
// noise blob mask: gradient ~1.1, tight bounds -> safe for Lipschitz pruning
function blob(cx, cy, cz, r, seed) {
  const ox = seed * 13.17, oy = seed * 7.31, oz = seed * 3.77;
  return fn((x, y, z) => {
    const dx = x - cx, dy = y - cy, dz = z - cz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - r + 0.005 * fbm3(x * 8 + ox, y * 8 + oy, z * 8 + oz, 2);
  }, [cx, cy, cz], r + 0.03);
}
// vertical drip / rust streak mask
function drip(x, y0, y1, z, r, seed) {
  const ox = seed * 5.1, oy = seed * 9.3, oz = seed * 2.7, cy = (y0 + y1) / 2, hh = Math.abs(y1 - y0) / 2;
  return fn((px, py, pz) => {
    const dy = py < y0 ? y0 - py : (py > y1 ? py - y1 : 0);
    const dx = px - x, dz = pz - z;
    return Math.sqrt(dx * dx + dz * dz + dy * dy) - r + 0.004 * fbm3(px * 16 + ox, py * 16 + oy, pz * 16 + oz, 2);
  }, [x, cy, z], hh + r + 0.03);
}
// gaussian dent for displace()
function dent(cx, cy, cz, depth, rad) {
  const i = 1 / (rad * rad);
  return (x, y, z) => { const dx = x - cx, dy = y - cy, dz = z - cz; return -depth * Math.exp(-(dx * dx + dy * dy + dz * dz) * i); };
}
// rotate an already-positioned shape about hinge H around X (Shape.at/rot compose about R*t)
function hinge(sh, H, rx) {
  const c = Math.cos(rx), s = Math.sin(rx);
  return sh.at(0, c * H[1] + s * H[2], -s * H[1] + c * H[2]).rot(rx, 0, 0);
}

/* ==================================================================== */
function p_barrel() { // 200 l drum .58 x .88, hoops, bungs, faded red, flammable diamond
  const s = new Sculpt('p_barrel');
  const p = s.part('drum', { res: 0.005, tris: 5000 });
  const R = 0.29, H = 0.88;
  const PA = [0.40, 0.075, 0.055], PD = [0.31, 0.055, 0.040], RU = [0.27, 0.12, 0.055], RD = [0.17, 0.075, 0.035];
  const ST = [0.40, 0.41, 0.42], LB = [0.70, 0.64, 0.48], FL = [0.40, 0.05, 0.03];
  p.add(cyl(H / 2, R, 0.006).at(0, H / 2, 0), { mat: 12, color: PA, rough: 0.55, metal: 0.20, k: 0.010 });
  p.add(torus(R, 0.014).at(0, 0.30, 0), { mat: 12, color: PD, rough: 0.58, metal: 0.22, k: 0.006 });
  p.add(torus(R, 0.014).at(0, 0.60, 0), { mat: 12, color: PD, rough: 0.58, metal: 0.22, k: 0.006 });
  p.add(torus(R - 0.006, 0.013).at(0, 0.013, 0), { mat: 11, color: ST, rough: 0.45, metal: 0.70, k: 0.004 });
  p.add(torus(R - 0.006, 0.013).at(0, H - 0.013, 0), { mat: 11, color: ST, rough: 0.45, metal: 0.70, k: 0.004 });
  p.sub(cyl(0.012, R - 0.018).at(0, H + 0.008, 0), { k: 0.003 });
  p.add(cyl(0.005, R - 0.020).at(0, H - 0.007, 0), { mat: 12, color: PD, rough: 0.62, metal: 0.20, k: 0.004 });
  p.add(cyl(0.010, 0.030).at(0.11, H + 0.004, 0.07), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.003 });
  p.add(cyl(0.006, 0.034).at(0.11, H + 0.016, 0.07), { mat: 11, color: [0.30, 0.31, 0.32], rough: 0.40, metal: 0.80, k: 0.002 });
  p.add(cyl(0.008, 0.018).at(-0.12, H + 0.002, -0.05), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.003 });
  p.groove(box(0.0016, 0.44, 0.02).at(0.29, 0.44, 0), { width: 0.0035, depth: 0.0016, k: 0.001 });
  // flammable diamond + flame glyph (wrap paints the base surface inside the region)
  p.wrap(box(0.062, 0.062, 0.20).rot(0, 0, PI / 4).at(0, 0.56, R), { off: 0.0016, thick: 0.0022, mat: 12, color: LB, rough: 0.62, metal: 0.05, k: 0.0012 });
  const fl = [[0, 0.055], [0.016, 0.030], [0.022, 0.005], [0.016, -0.020], [0.008, -0.035], [-0.008, -0.035], [-0.016, -0.020], [-0.022, 0.005], [-0.016, 0.030]];
  p.wrap(poly(fl, 0.20, 0.002, 'z').at(0, 0.56, R), { off: 0.0038, thick: 0.0016, mat: 12, color: FL, rough: 0.60, metal: 0.05, k: 0.001 });
  const rw = (g, c) => p.wrap(g, { off: 0.0012, thick: 0.0024, mat: 13, color: c, rough: 0.95, metal: 0.08, k: 0.002 });
  rw(cyl(0.055, R + 0.012).at(0, 0.055, 0), RD);
  rw(cyl(0.014, R + 0.012).at(0, 0.283, 0), RU);
  rw(cyl(0.014, R + 0.012).at(0, 0.583, 0), RU);
  rw(blob(0.11, H + 0.010, 0.07, 0.045, 4), RD);
  rw(blob(-0.12, H + 0.008, -0.05, 0.030, 5), RU);
  rw(blob(0.20, 0.72, 0.20, 0.075, 6), RU);
  rw(blob(-0.22, 0.18, 0.16, 0.065, 7), RD);
  rw(blob(0.05, 0.86, -0.24, 0.055, 8), RU);
  for (let i = 0; i < 9; i++) {
    const a = h1(i * 3.1 + 1) * TAU, x = Math.sin(a) * (R + 0.004), z = Math.cos(a) * (R + 0.004), y0 = 0.10 + h1(i * 7.7) * 0.55;
    rw(drip(x, y0, y0 + 0.10 + h1(i * 2.3) * 0.22, z, 0.006 + h1(i) * 0.006, i + 11), i % 2 ? RU : RD);
  }
  p.displace((x, y, z) => dent(0.20, 0.42, 0.20, 0.020, 0.085)(x, y, z) + dent(-0.22, 0.70, 0.12, 0.013, 0.070)(x, y, z) + dent(0.05, 0.20, -0.27, 0.011, 0.075)(x, y, z), 0.022);
  p.displace((x, y, z) => 0.0022 * fbm3(x * 45, y * 45, z * 45, 3), 0.004);
  return s;
}
function p_barrier() { // jersey barrier 2.4 x .60 x .85, chipped corner + rebar, worn stripes
  const s = new Sculpt('p_barrier');
  const p = s.part('barrier', { res: 0.008, tris: 5000 });
  const CO = [0.50, 0.48, 0.44], CD = [0.40, 0.38, 0.35], RU = [0.26, 0.115, 0.05];
  const WH = [0.72, 0.70, 0.64], RD = [0.46, 0.075, 0.055], TAR = [0.075, 0.072, 0.068];
  const prof = [[-0.30, 0.00], [0.30, 0.00], [0.30, 0.08], [0.13, 0.34], [0.10, 0.85], [-0.10, 0.85], [-0.13, 0.34], [-0.30, 0.08]];
  p.add(poly(prof, 1.20, 0.022, 'x'), { mat: 17, color: CO, rough: 0.95, metal: 0.0, k: 0.01 });
  p.sub(cyl(0.20, 0.032).rot(HP, 0, 0).at(-0.55, 0.72, 0), { k: 0.006 });
  p.sub(cyl(0.20, 0.032).rot(HP, 0, 0).at(0.55, 0.72, 0), { k: 0.006 });
  p.sub(sphere(0.075).at(1.16, 0.80, 0.10), { k: 0.018 });
  p.sub(sphere(0.045).at(-1.18, 0.10, -0.26), { k: 0.012 });
  p.add(capsule([1.10, 0.76, 0.05], [1.24, 0.86, 0.12], 0.006), { mat: 13, color: RU, rough: 0.90, metal: 0.45, k: 0.002 });
  p.add(capsule([1.08, 0.74, 0.02], [1.20, 0.80, 0.06], 0.005), { mat: 13, color: RU, rough: 0.90, metal: 0.45, k: 0.002 });
  p.add(capsule([1.12, 0.78, 0.10], [1.22, 0.88, 0.16], 0.005), { mat: 13, color: RU, rough: 0.90, metal: 0.45, k: 0.002 });
  const band = (y, c) => p.wrap(box(1.26, 0.085, 0.50).rot(0, 0, 0.42).at(0, y, 0.05), { off: 0.0016, thick: 0.0022, mat: 12, color: c, rough: 0.72, metal: 0.02, k: 0.002 });
  band(0.30, RD); band(0.58, WH);
  for (let i = 0; i < 10; i++) { // chipped paint: concrete blooms over the stripes
    const x = -1.1 + h1(i * 4.7) * 2.2, y = 0.15 + h1(i * 9.1) * 0.6, z = (h1(i * 2.2) > 0.5 ? 1 : -1) * (0.16 + h1(i * 5.5) * 0.12);
    p.wrap(blob(x, y, z, 0.035 + h1(i) * 0.03, i + 30), { off: 0.0038, thick: 0.0022, mat: 17, color: CD, rough: 0.95, metal: 0, k: 0.002 });
  }
  for (let i = 0; i < 5; i++) p.wrap(box(1.24, 0.012, 0.50).rot(0, 0, 0.05 * (i - 2)).at(0, 0.06 + i * 0.045, 0.05),
    { off: 0.0042, thick: 0.0018, mat: 17, color: TAR, rough: 0.88, metal: 0.0, k: 0.002 });
  p.displace((x, y, z) => 0.0045 * fbm3(x * 26, y * 26, z * 26, 3) + 0.002 * ridge3(x * 60, y * 60, z * 60, 2), 0.008);
  return s;
}
function p_dumpster() { // 1.9 x 1.2 x 1.35 ribbed steel, one lid open, wheels, bags + cardboard
  const s = new Sculpt('p_dumpster');
  const p = s.part('body', { res: 0.007, tris: 9000 });
  const q = s.part('contents', { res: 0.008, tris: 5000 });
  const GR = [0.085, 0.195, 0.105], GD = [0.06, 0.14, 0.075], RU = [0.26, 0.115, 0.05];
  const ST = [0.34, 0.35, 0.36], BK = [0.035, 0.035, 0.040], CD = [0.40, 0.28, 0.15];
  p.add(box(0.95, 0.60, 0.60, 0.025).at(0, 0.75, 0), { mat: 12, color: GR, rough: 0.58, metal: 0.25, k: 0.012 });
  p.add(box(0.975, 0.035, 0.625, 0.012).at(0, 1.345, 0), { mat: 12, color: GD, rough: 0.55, metal: 0.28, k: 0.006 });
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.375;
    p.add(box(0.028, 0.56, 0.022).at(x, 0.75, 0.605), { mat: 12, color: GD, rough: 0.58, metal: 0.25, k: 0.006 });
    p.add(box(0.028, 0.56, 0.022).at(x, 0.75, -0.605), { mat: 12, color: GD, rough: 0.58, metal: 0.25, k: 0.006 });
  }
  for (const y of [0.40, 1.10]) for (const z of [0.605, -0.605])
    p.add(box(1.90, 0.030, 0.022).at(0, y, z), { mat: 12, color: GD, rough: 0.58, metal: 0.25, k: 0.006 });
  p.add(tube([[-0.98, 1.05, 0.18], [-1.02, 1.05, 0], [-0.98, 1.05, -0.18]], 0.014, 0.01), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.004 });
  p.add(tube([[0.98, 1.05, 0.18], [1.02, 1.05, 0], [0.98, 1.05, -0.18]], 0.014, 0.01), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.004 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * 0.80, z = sz * 0.45;
    p.add(cyl(0.026, 0.075).rot(0, 0, HP).at(x, 0.075, z), { mat: 9, color: [0.05, 0.05, 0.055], rough: 0.85, metal: 0, k: 0.004 });
    p.add(cyl(0.030, 0.030).rot(0, 0, HP).at(x, 0.075, z), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.003 });
    p.add(box(0.030, 0.075, 0.055).at(x, 0.145, z), { mat: 11, color: ST, rough: 0.5, metal: 0.6, k: 0.004 });
  }
  p.add(box(0.465, 0.028, 0.585, 0.014).at(-0.475, 1.372, 0), { mat: 10, color: [0.055, 0.075, 0.06], rough: 0.62, metal: 0.05, k: 0.006 });
  p.add(hinge(box(0.465, 0.028, 0.585, 0.014).at(0, 0, 0.585), [0.475, 1.372, -0.60], -1.75),
    { mat: 10, color: [0.055, 0.075, 0.06], rough: 0.62, metal: 0.05, k: 0.006 });
  p.add(box(0.44, 0.012, 0.03).at(-0.475, 1.390, 0.20), { mat: 10, color: [0.04, 0.055, 0.045], rough: 0.65, metal: 0.05, k: 0.004 });
  p.add(box(0.44, 0.012, 0.03).at(-0.475, 1.390, -0.20), { mat: 10, color: [0.04, 0.055, 0.045], rough: 0.65, metal: 0.05, k: 0.004 });
  const rw = g => p.wrap(g, { off: 0.0014, thick: 0.0026, mat: 13, color: RU, rough: 0.95, metal: 0.08, k: 0.002 });
  rw(blob(-0.70, 0.30, 0.60, 0.10, 3)); rw(blob(0.55, 1.20, 0.60, 0.085, 4));
  rw(blob(0.0, 0.18, -0.60, 0.12, 5)); rw(blob(0.90, 0.90, 0.30, 0.07, 6));
  for (let i = 0; i < 7; i++) rw(drip(-0.85 + h1(i * 3.3) * 1.7, 0.20 + h1(i) * 0.5, 0.55 + h1(i * 2) * 0.5, 0.607, 0.008, i + 40));
  p.displace((x, y, z) => 0.0035 * fbm3(x * 30, y * 30, z * 30, 3), 0.005);
  const bagAt = (x, y, z, r, seed) => {
    const yaw = (seed * 2.399) % TAU;
    q.add(ellipsoid(r * 1.05, r * 0.82, r * 0.92).rot(0, yaw, 0).at(x, y, z), { mat: 10, color: BK, rough: 0.24, metal: 0, k: 0.012 });
    q.add(cone([x, y + r * 0.62, z], [x + Math.sin(yaw) * 0.03, y + r * 1.05, z + Math.cos(yaw) * 0.03], 0.040, 0.010), { mat: 10, color: BK, rough: 0.26, metal: 0, k: 0.008 });
  };
  bagAt(0.45, 1.30, 0.10, 0.20, 1); bagAt(0.72, 1.24, -0.18, 0.17, 2); bagAt(0.20, 1.26, -0.22, 0.16, 3);
  bagAt(0.60, 1.18, 0.30, 0.15, 4); bagAt(-0.55, 1.30, 0.05, 0.18, 5); bagAt(-0.30, 1.24, -0.25, 0.15, 6);
  bagAt(1.15, 0.16, 0.35, 0.19, 7); bagAt(1.35, 0.13, 0.05, 0.15, 8); bagAt(-1.10, 0.15, -0.30, 0.17, 9);
  q.add(box(0.20, 0.14, 0.16, 0.01).rot(0, 0.4, 0.1).at(1.05, 0.14, -0.35), { mat: 18, color: CD, rough: 0.92, metal: 0, k: 0.006 });
  q.add(box(0.16, 0.11, 0.13, 0.008).rot(0, -0.7, -0.15).at(-1.05, 0.11, 0.30), { mat: 18, color: [0.34, 0.23, 0.12], rough: 0.92, metal: 0, k: 0.006 });
  q.add(box(0.13, 0.09, 0.11, 0.008).rot(0.2, 0.9, 0.3).at(0.95, 0.30, 0.42), { mat: 18, color: CD, rough: 0.92, metal: 0, k: 0.006 });
  q.displace((x, y, z) => 0.010 * ridge3(x * 20, y * 20, z * 20, 3), 0.014);
  return s;
}
function p_sandbags() { // 1.8 x .70 x .95, 24 slumped bags in running bond
  const s = new Sculpt('p_sandbags');
  const p = s.part('wall', { res: 0.008, tris: 14000 });
  const CL = [0.40, 0.36, 0.26], CLD = [0.32, 0.29, 0.20], CLL = [0.46, 0.42, 0.31], DI = [0.20, 0.17, 0.12];
  const rows = 6, cols = 4, bw = 0.46, bh = 0.165, bd = 0.68;
  for (let r = 0; r < rows; r++) {
    const y = bh * 0.5 + r * bh * 0.92, off = (r % 2) * bw * 0.5;
    for (let c = 0; c < cols; c++) {
      const rr = (r * 17 + c * 5 + 1) * 0.618, f = n => { const v = Math.sin(n * 12.9898 + rr * 78.233) * 43758.5453; return v - Math.floor(v); };
      const x = -0.90 + bw * 0.5 + c * bw + off - (r % 2 ? bw * 0.25 : 0), z = (f(1) - 0.5) * 0.05;
      const col = f(4) < 0.33 ? CLD : (f(5) < 0.5 ? CLL : CL);
      p.add(box(bw * 0.5 * (0.94 + f(2) * 0.12), bh * 0.5 * (0.90 + f(3) * 0.16), bd * 0.5 * (0.94 + f(6) * 0.10), 0.055)
        .rot(0, (f(7) - 0.5) * 0.16, (f(8) - 0.5) * 0.05).at(x, y, z), { mat: 21, color: col, rough: 0.96, metal: 0, k: 0.012 });
      p.add(capsule([x - bw * 0.42, y + bh * 0.18, z], [x - bw * 0.30, y + bh * 0.30, z], 0.030), { mat: 21, color: col, rough: 0.96, metal: 0, k: 0.01 });
    }
  }
  p.wrap(cyl(0.06, 1.05).at(0, 0.05, 0), { off: 0.0015, thick: 0.003, mat: 21, color: DI, rough: 0.98, metal: 0, k: 0.003 });
  for (let i = 0; i < 8; i++) p.wrap(blob(-0.85 + h1(i * 6.1) * 1.7, 0.10 + h1(i) * 0.5, 0.34, 0.05 + h1(i * 2) * 0.04, i + 70),
    { off: 0.0035, thick: 0.0025, mat: 21, color: DI, rough: 0.98, metal: 0, k: 0.002 });
  p.displace((x, y, z) => 0.010 * fbm3(x * 9, y * 9, z * 9, 3) + 0.004 * Math.sin(x * 46 + y * 18) * Math.sin(z * 34 + 1.3), 0.016);
  return s;
}
function p_bags() { // heap of 5 black refuse bags + torn box
  const s = new Sculpt('p_bags');
  const p = s.part('bags', { res: 0.006, tris: 9000 });
  const BK = [0.032, 0.032, 0.038], BL = [0.055, 0.055, 0.062], CD = [0.40, 0.28, 0.15], CDD = [0.30, 0.20, 0.10];
  const bag = (x, y, z, r, seed, sq) => {
    const yaw = (seed * 2.399) % TAU;
    p.add(ellipsoid(r * 1.05, r * sq, r * 0.92).rot(0, yaw, 0).at(x, y, z), { mat: 10, color: seed % 2 ? BK : BL, rough: 0.22, metal: 0, k: 0.012 });
    const nx = x + Math.sin(yaw) * r * 0.15, nz = z + Math.cos(yaw) * r * 0.15;
    p.add(cone([nx, y + r * 0.72, nz], [nx + Math.sin(yaw) * 0.03, y + r * 1.18, nz + Math.cos(yaw) * 0.03], 0.045, 0.012), { mat: 10, color: BK, rough: 0.25, metal: 0, k: 0.008 });
    p.add(sphere(0.022).at(nx + Math.sin(yaw) * 0.03, y + r * 1.20, nz + Math.cos(yaw) * 0.03), { mat: 10, color: BL, rough: 0.25, metal: 0, k: 0.006 });
  };
  bag(0.00, 0.20, 0.00, 0.22, 1, 0.85); bag(0.30, 0.17, 0.16, 0.18, 2, 0.90); bag(-0.28, 0.16, 0.14, 0.17, 3, 0.90);
  bag(0.10, 0.15, -0.26, 0.16, 4, 0.90); bag(-0.16, 0.42, -0.02, 0.15, 5, 0.80);
  p.add(box(0.20, 0.15, 0.17, 0.008).rot(0, 0.5, 0.08).at(0.42, 0.075, -0.20), { mat: 18, color: CD, rough: 0.92, metal: 0, k: 0.006 });
  p.sub(box(0.10, 0.06, 0.10).rot(0, 0.9, 0.4).at(0.50, 0.14, -0.16), { k: 0.006 });
  p.add(box(0.06, 0.012, 0.10).rot(0.3, 0.4, 0.9).at(0.52, 0.10, -0.10), { mat: 18, color: CDD, rough: 0.92, metal: 0, k: 0.004 });
  p.displace((x, y, z) => 0.012 * ridge3(x * 22, y * 22, z * 22, 3), 0.016);
  return s;
}
function p_hydrant() { // cast iron, worn yellow, rust at the base
  const s = new Sculpt('p_hydrant');
  const p = s.part('hydrant', { res: 0.005, tris: 4000 });
  const YL = [0.60, 0.46, 0.075], YD = [0.46, 0.35, 0.055], RU = [0.26, 0.115, 0.05], IR = [0.16, 0.16, 0.17];
  p.add(cyl(0.028, 0.165, 0.008).at(0, 0.028, 0), { mat: 13, color: RU, rough: 0.92, metal: 0.35, k: 0.006 });
  p.add(cyl(0.24, 0.105, 0.012).at(0, 0.28, 0), { mat: 12, color: YL, rough: 0.58, metal: 0.25, k: 0.010 });
  p.add(cyl(0.030, 0.125, 0.008).at(0, 0.50, 0), { mat: 12, color: YD, rough: 0.58, metal: 0.25, k: 0.006 });
  p.add(ellipsoid(0.125, 0.105, 0.125).at(0, 0.545, 0), { mat: 12, color: YL, rough: 0.55, metal: 0.25, k: 0.012 });
  p.add(cone([0, 0.60, 0], [0, 0.665, 0], 0.075, 0.030), { mat: 12, color: YD, rough: 0.55, metal: 0.25, k: 0.008 });
  const pent = []; for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; pent.push([Math.sin(a) * 0.036, Math.cos(a) * 0.036]); }
  p.add(poly(pent, 0.022, 0.004, 'y').at(0, 0.685, 0), { mat: 11, color: IR, rough: 0.45, metal: 0.7, k: 0.004 });
  for (const sx of [-1, 1]) {
    p.add(cyl(0.055, 0.052).rot(0, 0, HP).at(sx * 0.135, 0.36, 0), { mat: 12, color: YD, rough: 0.58, metal: 0.25, k: 0.008 });
    p.add(cyl(0.020, 0.058).rot(0, 0, HP).at(sx * 0.175, 0.36, 0), { mat: 11, color: IR, rough: 0.45, metal: 0.7, k: 0.004 });
    p.add(cyl(0.014, 0.030).rot(0, 0, HP).at(sx * 0.192, 0.36, 0), { mat: 11, color: IR, rough: 0.45, metal: 0.7, k: 0.003 });
  }
  p.add(cyl(0.060, 0.062).rot(HP, 0, 0).at(0, 0.30, 0.135), { mat: 12, color: YD, rough: 0.58, metal: 0.25, k: 0.008 });
  p.add(cyl(0.022, 0.068).rot(HP, 0, 0).at(0, 0.30, 0.180), { mat: 11, color: IR, rough: 0.45, metal: 0.7, k: 0.004 });
  p.add(cyl(0.016, 0.036).rot(HP, 0, 0).at(0, 0.30, 0.198), { mat: 11, color: IR, rough: 0.45, metal: 0.7, k: 0.003 });
  p.add(tube([[0.02, 0.30, 0.20], [0.06, 0.22, 0.22], [0.10, 0.16, 0.18], [0.12, 0.14, 0.10]], 0.004, 0.004), { mat: 11, color: IR, rough: 0.5, metal: 0.6, k: 0.003 });
  const rw = g => p.wrap(g, { off: 0.0014, thick: 0.0026, mat: 13, color: RU, rough: 0.95, metal: 0.1, k: 0.002 });
  rw(cyl(0.05, 0.17).at(0, 0.05, 0)); rw(blob(0.08, 0.20, 0.09, 0.05, 2)); rw(blob(-0.09, 0.44, 0.06, 0.045, 3)); rw(blob(0.0, 0.60, -0.10, 0.04, 4));
  for (let i = 0; i < 6; i++) { const a = h1(i * 4.4) * TAU; rw(drip(Math.sin(a) * 0.108, 0.10 + h1(i) * 0.3, 0.30 + h1(i * 2) * 0.25, Math.cos(a) * 0.108, 0.006, i + 60)); }
  p.displace((x, y, z) => 0.0025 * fbm3(x * 50, y * 50, z * 50, 3), 0.004);
  return s;
}
function p_lamp() { // 6.2 m pole, flange, access door, cobra arm, cobra head, emissive lens
  const s = new Sculpt('p_lamp', { sockets: { light: { bone: -1, pos: [0, 5.99, 1.80] } } });
  const p = s.part('pole', { res: 0.006, tris: 3000 });
  const q = s.part('head', { res: 0.005, tris: 2000 });
  const ST = [0.20, 0.21, 0.22], SD = [0.14, 0.15, 0.16], RU = [0.26, 0.115, 0.05], LE = [1.0, 0.82, 0.55];
  p.add(cyl(0.026, 0.170, 0.008).at(0, 0.026, 0), { mat: 11, color: SD, rough: 0.55, metal: 0.65, k: 0.006 });
  for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + PI / 4; p.add(cyl(0.014, 0.016).at(Math.sin(a) * 0.125, 0.052, Math.cos(a) * 0.125), { mat: 11, color: ST, rough: 0.45, metal: 0.75, k: 0.003 }); }
  p.add(cone([0, 0.05, 0], [0, 6.20, 0], 0.092, 0.048), { mat: 11, color: ST, rough: 0.50, metal: 0.70, k: 0.010 });
  p.add(cyl(0.055, 0.100, 0.010).at(0, 0.11, 0), { mat: 11, color: SD, rough: 0.52, metal: 0.68, k: 0.006 });
  p.add(box(0.052, 0.170, 0.014).at(0, 0.56, 0.086), { mat: 11, color: SD, rough: 0.52, metal: 0.68, k: 0.004 });
  p.groove(box(0.058, 0.178, 0.020).at(0, 0.56, 0.086), { width: 0.004, depth: 0.002, k: 0.001 });
  p.add(cyl(0.010, 0.008).rot(HP, 0, 0).at(0.020, 0.56, 0.096), { mat: 11, color: ST, rough: 0.45, metal: 0.75, k: 0.002 });
  p.add(tube([[0, 6.20, 0], [0, 6.32, 0.18], [0, 6.40, 0.45], [0, 6.42, 0.75], [0, 6.38, 1.05], [0, 6.28, 1.32], [0, 6.16, 1.52], [0, 6.10, 1.62]],
    [0.048, 0.047, 0.045, 0.043, 0.041, 0.039, 0.037, 0.036], 0.02), { mat: 11, color: ST, rough: 0.50, metal: 0.70, k: 0.006 });
  p.wrap(blob(0.0, 0.10, 0.09, 0.09, 5), { off: 0.0016, thick: 0.0028, mat: 13, color: RU, rough: 0.95, metal: 0.1, k: 0.002 });
  p.wrap(blob(0.06, 0.30, 0.07, 0.05, 6), { off: 0.0016, thick: 0.0028, mat: 13, color: RU, rough: 0.95, metal: 0.1, k: 0.002 });
  p.displace((x, y, z) => 0.002 * fbm3(x * 40, y * 40, z * 40, 2), 0.003);
  q.add(ellipsoid(0.105, 0.070, 0.250).at(0, 6.05, 1.80), { mat: 11, color: SD, rough: 0.48, metal: 0.70, k: 0.012 });
  q.add(box(0.150, 0.045, 0.360, 0.020).at(0, 6.10, 1.78), { mat: 11, color: ST, rough: 0.48, metal: 0.70, k: 0.008 });
  q.add(box(0.170, 0.014, 0.200, 0.006).rot(0.18, 0, 0).at(0, 6.00, 1.94), { mat: 11, color: SD, rough: 0.5, metal: 0.7, k: 0.004 });
  q.add(ellipsoid(0.088, 0.020, 0.190).at(0, 5.995, 1.80), { mat: 20, color: LE, rough: 0.15, metal: 0.0, emit: 1.0, k: 0.006 });
  q.add(box(0.05, 0.06, 0.10, 0.01).at(0, 6.12, 1.62), { mat: 11, color: ST, rough: 0.5, metal: 0.7, k: 0.004 });
  return s;
}
export function build() { return [p_barrel(), p_barrier(), p_dumpster(), p_sandbags(), p_bags(), p_hydrant(), p_lamp()]; }
export const models = build();
export default build;
