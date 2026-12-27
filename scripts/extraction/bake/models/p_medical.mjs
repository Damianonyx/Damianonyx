// Medical / hospital props. Offline SDF sculpts (Node 22 ESM). Metres, Y up, base y=0, front +Z.
import { Sculpt } from '../sculpt.mjs';
import { sphere, ellipsoid, capsule, cone, box, cyl, torus, tube, fn, fbm3, TAU } from '../sdf.mjs';
const PI = Math.PI, HP = PI / 2;
function blob(cx, cy, cz, r, seed) {
  const ox = seed * 13.17, oy = seed * 7.31, oz = seed * 3.77;
  return fn((x, y, z) => {
    const dx = x - cx, dy = y - cy, dz = z - cz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - r + 0.005 * fbm3(x * 8 + ox, y * 8 + oy, z * 8 + oz, 2);
  }, [cx, cy, cz], r + 0.03);
}
// rotate a shape already positioned relative to hinge H (at origin) about H around X
function hinge(sh, H, rx) {
  const c = Math.cos(rx), s = Math.sin(rx);
  return sh.at(0, c * H[1] + s * H[2], -s * H[1] + c * H[2]).rot(rx, 0, 0);
}
function p_bed() { // 2.1 x .95, raised back rest, rails, rumpled bloodstained sheet, castors, IV
  const s = new Sculpt('p_bed');
  const p = s.part('frame', { res: 0.006, tris: 6000 });
  const q = s.part('mattress', { res: 0.006, tris: 6000 });
  const r = s.part('linen', { res: 0.006, tris: 4000 });
  const ST = [0.55, 0.56, 0.58], SD = [0.38, 0.39, 0.41], PL = [0.72, 0.72, 0.70];
  const MA = [0.62, 0.64, 0.62], SH = [0.80, 0.80, 0.78], BL = [0.26, 0.035, 0.035];
  const RB = [0.05, 0.05, 0.055], IV = [0.80, 0.86, 0.90];
  const fy = 0.56;
  for (const sx of [-1, 1]) {
    p.add(box(0.035, 0.055, 1.02, 0.012).at(sx * 0.42, fy, 0), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.006 });
    p.add(box(0.035, 0.30, 0.035, 0.010).at(sx * 0.42, fy + 0.15, -1.00), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.006 });
    p.add(box(0.035, 0.22, 0.035, 0.010).at(sx * 0.42, fy + 0.11, 1.00), { mat: 11, color: ST, rough: 0.42, metal: 0.75, k: 0.006 });
  }
  p.add(box(0.86, 0.045, 0.045, 0.010).at(0, fy, -0.98), { mat: 11, color: SD, rough: 0.45, metal: 0.7, k: 0.006 });
  p.add(box(0.86, 0.045, 0.045, 0.010).at(0, fy, 0.98), { mat: 11, color: SD, rough: 0.45, metal: 0.7, k: 0.006 });
  p.add(box(0.86, 0.040, 0.040, 0.010).at(0, fy - 0.10, 0), { mat: 11, color: SD, rough: 0.45, metal: 0.7, k: 0.006 });
  p.add(box(0.86, 0.26, 0.030, 0.012).at(0, fy + 0.20, -1.03), { mat: 10, color: PL, rough: 0.55, metal: 0.05, k: 0.008 });
  p.add(box(0.86, 0.20, 0.030, 0.012).at(0, fy + 0.14, 1.03), { mat: 10, color: PL, rough: 0.55, metal: 0.05, k: 0.008 });
  p.add(box(0.10, 0.02, 0.05, 0.006).at(0.30, fy - 0.16, 0.55), { mat: 10, color: SD, rough: 0.5, metal: 0.2, k: 0.004 });
  p.add(box(0.10, 0.02, 0.05, 0.006).at(-0.30, fy - 0.16, 0.55), { mat: 10, color: SD, rough: 0.5, metal: 0.2, k: 0.004 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * 0.40, z = sz * 0.92;
    p.add(cyl(0.020, 0.062).rot(0, 0, HP).at(x, 0.062, z), { mat: 9, color: RB, rough: 0.85, metal: 0, k: 0.004 });
    p.add(cyl(0.024, 0.024).rot(0, 0, HP).at(x, 0.062, z), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.003 });
    p.add(box(0.030, 0.075, 0.050, 0.008).at(x, 0.135, z), { mat: 11, color: SD, rough: 0.5, metal: 0.6, k: 0.004 });
    p.add(box(0.030, 0.030, 0.030, 0.006).at(x, 0.185, z), { mat: 11, color: SD, rough: 0.5, metal: 0.6, k: 0.004 });
  }
  for (const sx of [-1, 1]) { // side rails
    const x = sx * 0.47;
    p.add(capsule([x, 0.86, -0.55], [x, 0.86, 0.45], 0.016), { mat: 11, color: ST, rough: 0.40, metal: 0.75, k: 0.004 });
    p.add(capsule([x, 0.70, -0.55], [x, 0.70, 0.45], 0.014), { mat: 11, color: ST, rough: 0.40, metal: 0.75, k: 0.004 });
    for (let i = 0; i < 4; i++) { const z = -0.55 + i * 0.333; p.add(capsule([x, 0.70, z], [x, 0.86, z], 0.012), { mat: 11, color: ST, rough: 0.40, metal: 0.75, k: 0.004 }); }
    p.add(box(0.03, 0.10, 0.03, 0.008).at(x, 0.62, -0.55), { mat: 11, color: SD, rough: 0.5, metal: 0.6, k: 0.004 });
    p.add(box(0.03, 0.10, 0.03, 0.008).at(x, 0.62, 0.45), { mat: 11, color: SD, rough: 0.5, metal: 0.6, k: 0.004 });
  }
  q.add(box(0.42, 0.085, 0.78, 0.035).at(0, 0.635, 0.30), { mat: 21, color: MA, rough: 0.88, metal: 0, k: 0.012 });
  q.add(hinge(box(0.42, 0.085, 0.50, 0.035).at(0, 0, -0.25), [0, 0.635, -0.10], 0.56), { mat: 21, color: MA, rough: 0.88, metal: 0, k: 0.012 });
  q.add(hinge(box(0.30, 0.075, 0.20, 0.035).at(0, 0.085, -0.32), [0, 0.635, -0.10], 0.56), { mat: 21, color: [0.84, 0.84, 0.82], rough: 0.92, metal: 0, k: 0.012 });
  r.add(box(0.46, 0.030, 1.02, 0.020).at(0, 0.690, 0.02), { mat: 21, color: SH, rough: 0.94, metal: 0, k: 0.012 });
  r.add(box(0.030, 0.22, 1.02, 0.014).at(0.235, 0.585, 0.02), { mat: 21, color: SH, rough: 0.94, metal: 0, k: 0.010 });
  r.add(box(0.030, 0.22, 1.02, 0.014).at(-0.235, 0.585, 0.02), { mat: 21, color: SH, rough: 0.94, metal: 0, k: 0.010 });
  r.add(hinge(box(0.46, 0.030, 0.50, 0.018).at(0, 0.055, -0.25), [0, 0.635, -0.10], 0.56), { mat: 21, color: SH, rough: 0.94, metal: 0, k: 0.010 });
  const bw = g => r.wrap(g, { off: 0.0016, thick: 0.0022, mat: 21, color: BL, rough: 0.55, metal: 0, k: 0.002 });
  bw(blob(0.06, 0.700, 0.30, 0.085, 3)); bw(blob(-0.10, 0.700, 0.05, 0.060, 4));
  bw(blob(0.14, 0.700, -0.30, 0.050, 5)); bw(blob(0.0, 0.690, 0.55, 0.045, 6));
  r.displace((x, y, z) => 0.010 * fbm3(x * 14, y * 14, z * 14, 3) + 0.004 * Math.sin(x * 40 + z * 22), 0.016);
  q.displace((x, y, z) => 0.004 * fbm3(x * 30, y * 30, z * 30, 2), 0.006);
  const ivx = 0.56, ivz = -0.86; // IV stand
  p.add(cyl(0.012, 0.012).at(ivx, 0.90, ivz), { mat: 11, color: ST, rough: 0.35, metal: 0.8, k: 0.003 });
  p.add(cyl(0.010, 0.14).at(ivx, 0.010, ivz), { mat: 11, color: SD, rough: 0.4, metal: 0.7, k: 0.003 });
  for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; p.add(capsule([ivx, 0.03, ivz], [ivx + Math.sin(a) * 0.16, 0.012, ivz + Math.cos(a) * 0.16], 0.008), { mat: 11, color: SD, rough: 0.4, metal: 0.7, k: 0.003 }); }
  p.add(tube([[ivx, 1.78, ivz], [ivx + 0.05, 1.84, ivz], [ivx + 0.10, 1.80, ivz], [ivx + 0.10, 1.72, ivz]], 0.006, 0.006), { mat: 11, color: ST, rough: 0.35, metal: 0.8, k: 0.003 });
  p.add(box(0.075, 0.13, 0.035, 0.012).at(ivx + 0.10, 1.62, ivz), { mat: 14, color: IV, rough: 0.12, metal: 0.0, k: 0.006 });
  p.add(cyl(0.004, 0.004).at(ivx + 0.10, 1.54, ivz), { mat: 14, color: IV, rough: 0.12, metal: 0, k: 0.002 });
  return s;
}
function p_medkit() { // .36 x .26 x .12 red nylon trauma bag, white cross, handles, zips
  const s = new Sculpt('p_medkit');
  const p = s.part('bag', { res: 0.004, tris: 5000 });
  const RD = [0.52, 0.055, 0.05], RDD = [0.38, 0.04, 0.035], WH = [0.88, 0.88, 0.86], BK = [0.05, 0.05, 0.055], ZP = [0.16, 0.16, 0.17];
  p.add(box(0.18, 0.13, 0.060, 0.030).at(0, 0.13, 0), { mat: 5, color: RD, rough: 0.82, metal: 0.0, k: 0.012 });
  p.add(box(0.17, 0.030, 0.055, 0.012).at(0, 0.015, 0), { mat: 5, color: RDD, rough: 0.85, metal: 0, k: 0.008 });
  p.wrap(box(0.030, 0.085, 0.02).at(0, 0.135, 0.060), { off: 0.0016, thick: 0.0022, mat: 21, color: WH, rough: 0.8, metal: 0, k: 0.002 });
  p.wrap(box(0.085, 0.030, 0.02).at(0, 0.135, 0.060), { off: 0.0016, thick: 0.0022, mat: 21, color: WH, rough: 0.8, metal: 0, k: 0.002 });
  p.groove(box(0.175, 0.006, 0.058).at(0, 0.245, 0), { width: 0.004, depth: 0.003, k: 0.001 });
  p.add(box(0.020, 0.010, 0.012, 0.003).at(0.075, 0.245, 0.050), { mat: 11, color: ZP, rough: 0.4, metal: 0.7, k: 0.002 });
  for (const sx of [-1, 1]) p.add(tube([[sx * 0.075, 0.255, -0.030], [sx * 0.075, 0.290, 0], [sx * 0.075, 0.255, 0.030]], 0.010, 0.008), { mat: 5, color: RDD, rough: 0.85, metal: 0, k: 0.004 });
  p.add(box(0.16, 0.012, 0.012, 0.004).at(0, 0.292, 0), { mat: 5, color: RDD, rough: 0.85, metal: 0, k: 0.004 });
  p.add(box(0.030, 0.070, 0.045, 0.010).at(0.185, 0.12, 0), { mat: 5, color: RDD, rough: 0.85, metal: 0, k: 0.006 });
  p.add(box(0.030, 0.070, 0.045, 0.010).at(-0.185, 0.12, 0), { mat: 5, color: RDD, rough: 0.85, metal: 0, k: 0.006 });
  p.add(box(0.012, 0.030, 0.020, 0.003).at(0.200, 0.12, 0.020), { mat: 10, color: BK, rough: 0.6, metal: 0, k: 0.002 });
  p.add(box(0.012, 0.030, 0.020, 0.003).at(-0.200, 0.12, 0.020), { mat: 10, color: BK, rough: 0.6, metal: 0, k: 0.002 });
  p.displace((x, y, z) => 0.0025 * fbm3(x * 60, y * 60, z * 60, 2), 0.004);
  return s;
}
function p_generator() { // 1.3 x .7 x .95 diesel generator on a frame, sockets.panel
  const s = new Sculpt('p_generator', { sockets: { panel: { bone: -1, pos: [0.30, 0.66, 0.18] } } });
  const p = s.part('frame', { res: 0.006, tris: 5000 });
  const q = s.part('body', { res: 0.006, tris: 7000 });
  const r = s.part('panel', { res: 0.004, tris: 4000 });
  const ST = [0.30, 0.31, 0.32], SD = [0.18, 0.19, 0.20], OL = [0.20, 0.22, 0.14], OD = [0.14, 0.16, 0.10];
  const BK = [0.045, 0.045, 0.05], RD = [0.50, 0.06, 0.05], YE = [0.72, 0.58, 0.08], RU = [0.26, 0.115, 0.05], GL = [0.10, 0.12, 0.13];
  const fy = 0.075;
  for (const sz of [-1, 1]) p.add(capsule([-0.62, fy, sz * 0.30], [0.62, fy, sz * 0.30], 0.022), { mat: 11, color: SD, rough: 0.5, metal: 0.65, k: 0.006 });
  for (const sx of [-1, 1]) {
    p.add(capsule([sx * 0.62, fy, -0.30], [sx * 0.62, fy, 0.30], 0.022), { mat: 11, color: SD, rough: 0.5, metal: 0.65, k: 0.006 });
    p.add(capsule([sx * 0.62, fy, -0.30], [sx * 0.62, 0.20, -0.30], 0.020), { mat: 11, color: SD, rough: 0.5, metal: 0.65, k: 0.006 });
    p.add(capsule([sx * 0.62, fy, 0.30], [sx * 0.62, 0.20, 0.30], 0.020), { mat: 11, color: SD, rough: 0.5, metal: 0.65, k: 0.006 });
  }
  p.add(capsule([-0.62, fy, 0], [0.62, fy, 0], 0.018), { mat: 11, color: SD, rough: 0.5, metal: 0.65, k: 0.006 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.add(cyl(0.012, 0.045).at(sx * 0.62, 0.012, sz * 0.30), { mat: 9, color: BK, rough: 0.85, metal: 0, k: 0.004 });
  p.add(torus(0.030, 0.008).rot(HP, 0, 0).at(-0.55, 0.22, 0), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.004 });
  p.add(torus(0.030, 0.008).rot(HP, 0, 0).at(0.55, 0.22, 0), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.004 });
  q.add(box(0.60, 0.34, 0.32, 0.030).at(0, 0.40, 0), { mat: 12, color: OL, rough: 0.60, metal: 0.20, k: 0.012 });
  q.add(cyl(0.10, 0.14, 0.02).rot(0, 0, HP).at(0, 0.62, -0.02), { mat: 12, color: OD, rough: 0.58, metal: 0.22, k: 0.010 });
  q.add(cyl(0.020, 0.035).at(0.10, 0.72, -0.02), { mat: 11, color: ST, rough: 0.45, metal: 0.7, k: 0.004 });
  q.add(box(0.20, 0.24, 0.26, 0.015).at(-0.42, 0.40, 0), { mat: 11, color: SD, rough: 0.55, metal: 0.55, k: 0.010 });
  for (let i = 0; i < 7; i++) q.add(box(0.22, 0.010, 0.28, 0.004).at(-0.42, 0.30 + i * 0.033, 0), { mat: 11, color: ST, rough: 0.5, metal: 0.6, k: 0.004 });
  q.add(cyl(0.09, 0.045).rot(0, 0, HP).at(-0.42, 0.56, 0.16), { mat: 13, color: RU, rough: 0.9, metal: 0.3, k: 0.008 });
  q.add(tube([[-0.42, 0.56, 0.20], [-0.42, 0.66, 0.24], [-0.42, 0.74, 0.20]], 0.016, 0.01), { mat: 13, color: RU, rough: 0.9, metal: 0.3, k: 0.006 });
  q.add(cyl(0.030, 0.075).rot(0, 0, HP).at(-0.53, 0.40, 0), { mat: 10, color: BK, rough: 0.6, metal: 0.05, k: 0.006 });
  q.add(torus(0.075, 0.012).rot(HP, 0, 0).at(0.42, 0.40, 0.16), { mat: 9, color: BK, rough: 0.8, metal: 0, k: 0.006 });
  q.add(torus(0.060, 0.012).rot(HP, 0, 0).at(0.42, 0.40, 0.18), { mat: 9, color: BK, rough: 0.8, metal: 0, k: 0.006 });
  q.wrap(blob(-0.50, 0.20, 0.16, 0.07, 4), { off: 0.0016, thick: 0.0028, mat: 13, color: RU, rough: 0.95, metal: 0.1, k: 0.002 });
  q.wrap(blob(0.30, 0.22, -0.16, 0.06, 5), { off: 0.0016, thick: 0.0028, mat: 13, color: RU, rough: 0.95, metal: 0.1, k: 0.002 });
  q.displace((x, y, z) => 0.003 * fbm3(x * 35, y * 35, z * 35, 3), 0.005);
  r.add(box(0.30, 0.20, 0.020, 0.010).at(0.30, 0.66, 0.165), { mat: 10, color: BK, rough: 0.55, metal: 0.1, k: 0.006 });
  r.add(cyl(0.010, 0.038).rot(HP, 0, 0).at(0.22, 0.70, 0.178), { mat: 14, color: GL, rough: 0.10, metal: 0.0, k: 0.003 });
  r.add(torus(0.038, 0.005).at(0.22, 0.70, 0.180), { mat: 11, color: ST, rough: 0.4, metal: 0.7, k: 0.002 });
  r.add(cyl(0.012, 0.026).rot(HP, 0, 0).at(0.32, 0.70, 0.178), { mat: 10, color: RD, rough: 0.5, metal: 0.1, k: 0.003 });
  r.add(capsule([0.40, 0.66, 0.178], [0.40, 0.72, 0.20], 0.006), { mat: 11, color: ST, rough: 0.4, metal: 0.7, k: 0.002 });
  r.add(sphere(0.014).at(0.40, 0.725, 0.202), { mat: 10, color: RD, rough: 0.5, metal: 0.1, k: 0.003 });
  for (let i = 0; i < 3; i++) r.add(cyl(0.008, 0.012).rot(HP, 0, 0).at(0.20 + i * 0.05, 0.62, 0.178), { mat: 11, color: ST, rough: 0.4, metal: 0.7, k: 0.002 });
  r.add(sphere(0.010).at(0.40, 0.62, 0.178), { mat: 20, color: [0.9, 0.15, 0.1], rough: 0.3, metal: 0, emit: 0.6, k: 0.002 });
  r.add(sphere(0.010).at(0.44, 0.62, 0.178), { mat: 20, color: [0.9, 0.7, 0.1], rough: 0.3, metal: 0, emit: 0.4, k: 0.002 });
  r.wrap(box(0.10, 0.012, 0.01).at(0.30, 0.585, 0.176), { off: 0.0012, thick: 0.0018, mat: 12, color: YE, rough: 0.7, metal: 0, k: 0.001 });
  r.wrap(box(0.06, 0.012, 0.01).at(0.30, 0.565, 0.176), { off: 0.0012, thick: 0.0018, mat: 12, color: YE, rough: 0.7, metal: 0, k: 0.001 });
  for (let i = 0; i < 2; i++) r.add(cyl(0.020, 0.030).rot(0, 0, HP).at(0.605, 0.42 + i * 0.10, 0.05), { mat: 10, color: BK, rough: 0.6, metal: 0.05, k: 0.004 });
  return s;
}
export function build() { return [p_bed(), p_medkit(), p_generator()]; }
export const models = build();
export default build;
