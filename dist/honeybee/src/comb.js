import * as THREE from 'three';
import { clamp, lerp, smooth, noise1, rng, TAU } from './util.js';
import { Geo, at, V, instances } from './geo.js';
import { lit, casts, U } from './shared.js';
import { pose } from './camera.js';
import { HIVE } from './layout.js';

// ---------------------------------------------------------------- lattice
const P = 0.54, A = P / 2;
const R = P / Math.sqrt(3);
const ROW = 1.5 * R;
const Y0 = 40.9, Y1 = 87.6, ZM = 20.9;
const FACE = 2.6;
const DEPTH = 1.1;
const SHEAR = 0.16;
const K60 = [0, 1, 2, 3, 4, 5].map(k => k * Math.PI / 3);
const COS60 = K60.map(k => Math.cos(k)), SIN60 = K60.map(k => Math.sin(k));

// ---------------------------------------------------------------- shared GLSL
// One smooth warp field in world space: shared corners of neighbouring cells
// get identical offsets, so the sheet never tears.
const WARP_GLSL = `
vec3 warpAt(vec3 p){
  return vec3( .012*sin(p.y*9.1+p.z*6.3) + .010*sin(p.z*12.7-p.y*7.9+2.1),
               .016*sin(p.z*8.3+p.y*3.1+1.3) + .008*sin(p.y*17.3+p.z*4.),
               .016*sin(p.y*8.9-p.z*2.7+4.2) + .008*sin(p.z*15.1+p.y*6.) );
}
vec3 combWarp(vec3 w, mat4 M){
  vec3 rest = vec3(M[3].x, w.y, w.z);
  return warpAt(rest) * vec3(sign(-M[3].x), 1., 1.);
}`;

// ---------------------------------------------------------------- geometry helpers
function ringR(phi, ap, p) {
  if (p === 0) {
    let m = -1;
    for (let k = 0; k < 6; k++) { const c = Math.cos(phi - K60[k]); if (c > m) m = c; }
    return ap / Math.max(m, 1e-4);
  }
  let s = 0;
  for (let k = 0; k < 6; k++) { const c = Math.cos(phi - K60[k]); if (c > 0) s += Math.pow(c, p); }
  return ap / Math.pow(Math.max(s, 1e-6), 1 / p);
}

// Smooth normal of a ring profile: radial part from the wall inset slope,
// x part from the depth slope between neighbouring rings.
function profN(dPrev, xPrev, d, x, dNext, xNext, phi, out) {
  const dd = d - dPrev, dx = x - xPrev;
  const dd2 = dNext - d, dx2 = xNext - x;
  let dr = 0, nx = 0;
  if (dd * dd + dx * dx > 1e-12) { dr += dd / (dd * dd + dx * dx); nx += -dx / (dd * dd + dx * dx); }
  if (dd2 * dd2 + dx2 * dx2 > 1e-12) { dr += -dd2 / (dd2 * dd2 + dx2 * dx2); nx += dx2 / (dd2 * dd2 + dx2 * dx2); }
  const sl = Math.hypot(dr, nx) || 1; dr /= sl; nx /= sl;
  const sy = Math.sin(phi), cz = Math.cos(phi);
  let y = dr * sy, z = dr * cz, xn = nx;
  const il = 1 / Math.hypot(xn, y, z);
  out[0] = xn * il; out[1] = y * il; out[2] = z * il;
}

// The wax cell: stitched rings, then three rhombi closing the bottom.
function waxGeo(seg, rings, bottom) {
  const g = new Geo();
  const nrm = [0, 0, 0];
  const grid = [];
  for (let j = 0; j < rings.length; j++) {
    const [d, x, p] = rings[j];
    const ap = A - d;
    const row = [];
    for (let i = 0; i < seg; i++) {
      const phi = TAU * i / seg;
      const r = ringR(phi, ap, p);
      const sy = Math.sin(phi), cz = Math.cos(phi);
      const jp = (j > 0) ? rings[j - 1] : rings[j];
      const jn = (j < rings.length - 1) ? rings[j + 1] : rings[j];
      profN(jp[0], jp[1], d, x, jn[0], jn[1], phi, nrm);
      const lip = (d < 0.03 && x > -0.06) ? 0 : 1;
      const c = [lip, 0, 0, j / (rings.length - 1)];
      row.push(g.vert([x, r * sy + x * SHEAR, r * cz], nrm, i / seg, j / (rings.length - 1), c));
    }
    grid.push(row);
  }
  for (let j = 0; j < grid.length - 1; j++)
    for (let i = 0; i < seg; i++) {
      const i2 = (i + 1) % seg;
      g.quad(grid[j][i], grid[j][i2], grid[j + 1][i2], grid[j + 1][i]);
    }
  if (bottom) {
    const last = rings[rings.length - 1];
    const ap = A - last[0];
    const cb = g.vert([-1.10, -1.10 * SHEAR, 0], [-1, 0, 0], .5, 1, [1, 0, 0, 1]);
    const ring = [];
    for (let i = 0; i < seg; i++) {
      const phi = TAU * i / seg;
      const r = ringR(phi, ap, last[2]);
      const xb = (i % 2 === 0) ? -1.0 : -1.06;
      const sy = Math.sin(phi), cz = Math.cos(phi);
      let ny = sy * 0.55, nz = cz * 0.55, nx = -0.85;
      const il = 1 / Math.hypot(nx, ny, nz);
      ring.push(g.vert([xb, r * sy + xb * SHEAR, r * cz], [nx * il, ny * il, nz * il], i / seg, 1, [1, 0, 0, 1]));
    }
    for (let i = 0; i < seg; i += 2) {
      const i1 = (i + 1) % seg, i2 = (i + 2) % seg;
      g.tri(cb, ring[i1], ring[i]);
      g.tri(cb, ring[i2], ring[i1]);
    }
  }
  return g;
}

// Rounded hexagonal disc with a radial profile fn(rr 0..1, phi) -> x.
function discGeo(seg, rings, fn, alpha, wrinkle) {
  const g = new Geo();
  const ap = A - 0.02;
  const grid = [];
  for (let j = 0; j < rings.length; j++) {
    const rr = rings[j];
    const row = [];
    for (let i = 0; i < seg; i++) {
      const phi = TAU * i / seg;
      const r = ringR(phi, ap, 20) * rr;
      const sy = Math.sin(phi), cz = Math.cos(phi);
      let x = fn(rr, phi);
      if (wrinkle) x += wrinkle(rr, phi);
      // numeric slope for the normal
      const e = 0.02;
      const x2 = fn(Math.min(1, rr + e), phi) + (wrinkle ? wrinkle(Math.min(1, rr + e), phi) : 0);
      const dxdr = (x2 - x) / e;
      let nx = 1, nr = -dxdr;
      const il = 1 / Math.hypot(nx, nr);
      nx *= il; nr *= il;
      row.push(g.vert([x, r * sy + x * SHEAR, r * cz], [nx, nr * sy, nr * cz], i / seg, rr, [1, 0, 0, alpha]));
    }
    grid.push(row);
  }
  for (let j = 0; j < grid.length - 1; j++)
    for (let i = 0; i < seg; i++) {
      const i2 = (i + 1) % seg;
      g.quad(grid[j][i], grid[j][i2], grid[j + 1][i2], grid[j + 1][i]);
    }
  return g;
}

// C-shaped grub: ~300 deg of a circle in the plane x=-.50, facing the opening.
function larvaGeo(steps, around) {
  const g = new Geo();
  const cx = -0.50, cy = 0.0, cz = 0.0;
  const CR = 0.105;
  const a0 = -Math.PI * 0.72, SW = Math.PI * 1.67;
  const grid = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const a = a0 + SW * t;
    const taper = 0.55 + 0.45 * Math.pow(Math.sin(Math.PI * clamp(t * 0.94 + 0.03, 0, 1)), 0.6);
    const bulge = 1 + 0.07 * Math.abs(Math.sin(t * Math.PI * 12));
    const br = 0.085 * taper * bulge;
    // circle centre line in (y,z); body cross-section spans x and radial dir
    const ry = Math.cos(a), rz = Math.sin(a);
    const py = cy + CR * ry, pz = cz + CR * rz;
    const row = [];
    for (let i = 0; i < around; i++) {
      const phi = TAU * i / around;
      const cph = Math.cos(phi), sph = Math.sin(phi);
      const x = cx + br * cph;
      const y = py + br * sph * ry;
      const z = pz + br * sph * rz;
      let nx = cph, ny = sph * ry, nz = sph * rz;
      const il = 1 / (Math.hypot(nx, ny, nz) || 1);
      row.push(g.vert([x, y + x * SHEAR, z], [nx * il, ny * il, nz * il], i / around, t, [1, 0, 0, 0.3]));
    }
    grid.push(row);
  }
  for (let s = 0; s < steps; s++)
    for (let i = 0; i < around; i++) {
      const i2 = (i + 1) % around;
      g.quad(grid[s][i], grid[s][i2], grid[s + 1][i2], grid[s + 1][i]);
    }
  // milky disc it lies on
  const dg = discGeo(around, [0, 0.5, 1], () => -0.60, 0.3);
  g.add(dg, new THREE.Matrix4());
  return g;
}

function eggGeo() {
  const g = new Geo();
  g.ellipsoid(-0.94, -0.02, 0, 0.018, 0.075, 0.018, 10, 8, [1, 0, 0, 0.5]);
  return g;
}

function pollenGeo() {
  const g = new Geo();
  const r = rng(77);
  const bumps = [];
  for (let i = 0; i < 9; i++) {
    const a = r() * TAU, rr = r() * 0.16;
    bumps.push([Math.cos(a) * rr, Math.sin(a) * rr, 0.05 + r() * 0.07, 0.05 + r() * 0.05]);
  }
  const seg = 24, rings = [0, 0.35, 0.7, 1];
  const grid = [];
  for (let j = 0; j < rings.length; j++) {
    const rr = rings[j];
    const row = [];
    for (let i = 0; i < seg; i++) {
      const phi = TAU * i / seg;
      const rad = ringR(phi, A - 0.03, 20) * rr;
      const sy = Math.sin(phi), cz = Math.cos(phi);
      let x = -0.18 - 0.17 * (1 - rr);
      for (const b of bumps) {
        const d2 = (rad * sy - b[0]) ** 2 + (rad * cz - b[1]) ** 2;
        x += b[2] * Math.exp(-d2 / (b[3] * b[3]));
      }
      const e = 0.03;
      let x2 = -0.18 - 0.17 * (1 - Math.min(1, rr + e));
      for (const b of bumps) {
        const d2 = (rad * sy - b[0]) ** 2 + (rad * cz - b[1]) ** 2;
        x2 += b[2] * Math.exp(-d2 / (b[3] * b[3]));
      }
      const dxdr = (x2 - x) / e;
      let nx = 1, nr = -dxdr;
      const il = 1 / Math.hypot(nx, nr);
      row.push(g.vert([x, rad * sy + x * SHEAR, rad * cz], [nx * il, nr * sy * il, nr * cz * il], i / seg, rr, [1, 0, 0, 0.6]));
    }
    grid.push(row);
  }
  for (let j = 0; j < grid.length - 1; j++)
    for (let i = 0; i < seg; i++) {
      const i2 = (i + 1) % seg;
      g.quad(grid[j][i], grid[j][i2], grid[j + 1][i2], grid[j + 1][i]);
    }
  return g;
}

// ---------------------------------------------------------------- materials
function waxMaterial() {
  return lit({
    vertHead: WARP_GLSL,
    vert: `w.xyz += combWarp(w.xyz, M);`,
    fragHead: `
float hexEdge(vec2 q){
  vec2 s = vec2(0.54, 0.9353);
  vec2 a = mod(q, s) - s*0.5;
  vec2 b = mod(q + s*0.5, s) - s*0.5;
  vec2 g = (dot(a,a) < dot(b,b)) ? a : b;
  return abs(g.x)*0.8660254 + abs(g.y)*0.5;
}`,
    frag: `
{
  float dep = vC.a;
  float zone = tex(vW.yz*0.045).r;
  float brood = (vW.x < 0.0)
      ? smooth(62.5, 58.0, vW.y)*smooth(2.0, 7.0, vW.z)
      : smooth(66.0, 60.0, vW.y)*smooth(58.0, 64.0, vW.y)*smooth(15.0, 10.0, abs(vW.z));
  float fresh = smooth(-2.0, -8.0, vW.z);
  vec3 cFresh = vec3(.74,.52,.20);
  vec3 cGold  = vec3(.55,.30,.075);
  vec3 cOld   = vec3(.20,.095,.035);
  vec3 tone = mix(cGold, cFresh, fresh*0.7);
  tone = mix(tone, cOld, clamp(brood*0.85 + smooth(0.45,0.8,zone)*0.5 + vS.y*0.25, 0., 1.));
  tone *= 0.9 + 0.2*vS.y;
  float lip = 1.0 - vC.r;
  vec3 alb = tone * mix(1.0, 0.45, dep);
  alb = mix(alb, alb*1.18 + vec3(.03,.02,.0), lip*0.6);
  float prop = smooth(0.62, 0.78, tex(vW.yz*0.9).g) * lip;
  alb = mix(alb, alb*0.45, prop*0.7);
  s.alb = alb;
  s.rough = mix(0.42, 0.30, lip);
  s.spec = 0.045;
  s.trans = 0.55; s.transCol = vec3(1.,.68,.30);
  s.ao = mix(1.0, 0.22, smooth(0.0, 1.0, dep));
  s.coat = 0.0;
  float h = (tex(vW.yz*1.7).g-.5)*.010 + (tex(vW.zy*6.3+.3).r-.5)*.0025;
  s.n = bump(s.n, vW, h, 1.0);
  s.emit = alb * vec3(1.,.55,.18) * hiveIrr(vW) * 0.10 * (1.0-dep);
}`
  });
}

const POLLEN_COL = `
vec3 pollenCol(float t){
  vec3 a = vec3(.62,.27,.03), b = vec3(.70,.45,.05), c = vec3(.42,.25,.07), d = vec3(.24,.24,.12), e = vec3(.33,.10,.03);
  float s = t*4.0;
  vec3 col = mix(a,b,smooth(0.,1.,s));
  col = mix(col,c,smooth(1.,2.,s));
  col = mix(col,d,smooth(2.,3.,s));
  col = mix(col,e,smooth(3.,4.,s));
  return col;
}`;
function contentMaterial(kind) {
  const head = WARP_GLSL;
  let vert = `w.xyz += combWarp(w.xyz, M);`;
  let frag = ``;
  if (kind === 'honey') {
    vert += `w.x -= sign(-M[3].x) * vS.x * 0.10;`;
    frag = `
{
  s.alb = vec3(.55,.22,.025);
  s.rough = 0.08; s.coat = 1.0; s.spec = 0.06;
  s.trans = 0.8; s.transCol = vec3(1.,.55,.15);
  float rip = (tex(vW.yz*0.8).r-.5)*0.02;
  s.n = bump(s.n, vW, rip, 0.6);
  float bub = tex(vW.yz*7.0 + vW.x*3.0).b;
  float ring = smooth(0.62,0.66,bub)*smooth(0.72,0.68,bub);
  s.alb += vec3(.9,.7,.4)*ring*0.35;
  s.emit = vec3(.85,.36,.05)*hiveIrr(vW)*(0.10+0.12*vS.w);
  s.a = 1.0;
}`;
  } else if (kind === 'cappedHoney') {
    frag = `
{
  vec3 alb = vec3(.72,.56,.30);
  float wr = (tex(vW.yz*9.0).g-.5)*0.006 + (tex(vW.yz*2.2).r-.5)*0.010;
  s.n = bump(s.n, vW, wr, 1.0);
  float wet = smooth(0.55,0.75,tex(vW.yz*0.6).r);
  alb = mix(alb, alb*0.7, wet*0.6);
  s.alb = alb;
  s.rough = mix(0.5, 0.25, wet);
  s.coat = 0.15 + wet*0.3;
  s.trans = 0.25; s.transCol = vec3(1.,.7,.35);
  s.emit = alb*vec3(1.,.6,.25)*hiveIrr(vW)*0.06;
}`;
  } else if (kind === 'cappedBrood') {
    frag = `
{
  vec3 alb = vec3(.34,.20,.085);
  float fib = (tex(vW.yz*14.0).g-.5)*0.004 + (tex(vW.yz*3.0).r-.5)*0.006;
  s.n = bump(s.n, vW, fib, 1.0);
  alb *= 0.85 + 0.3*tex(vW.yz*5.0).r;
  s.alb = alb;
  s.rough = 0.85; s.spec = 0.03;
  s.trans = 0.1; s.transCol = vec3(1.,.8,.5);
}`;
  } else if (kind === 'larva') {
    vert += `w.xyz += n * 0.004 * sin(uTime*2.2 + vS.z*6.28);`;
    frag = `
{
  vec3 alb = vec3(.80,.77,.66);
  float crease = 0.5+0.5*sin(vUv.y*3.14159*24.0);
  alb *= mix(0.82, 1.0, smooth(0.2,0.8,crease));
  float gut = smooth(0.42,0.5,abs(vUv.x-0.5));
  alb = mix(alb*vec3(1.0,.92,.6), alb, gut);
  s.alb = alb;
  s.rough = 0.28; s.coat = 0.6; s.spec = 0.05;
  s.trans = 0.5; s.transCol = vec3(1.,.85,.6);
  s.emit = alb*vec3(1.,.7,.4)*hiveIrr(vW)*0.05;
}`;
  } else if (kind === 'egg') {
    frag = `
{
  s.alb = vec3(.85,.84,.78);
  s.rough = 0.35; s.coat = 0.4;
  s.trans = 0.3; s.transCol = vec3(1.,.95,.85);
}`;
  } else if (kind === 'pollen') {
    frag = `
{
  vec3 alb = pollenCol(vS.y);
  float gr = (tex(vW.yz*22.0).g-.5)*0.004;
  s.n = bump(s.n, vW, gr, 1.0);
  alb *= 0.85 + 0.3*tex(vW.yz*11.0).r;
  s.alb = alb;
  s.rough = 0.9; s.spec = 0.02;
  s.trans = 0.08; s.transCol = vec3(1.,.8,.4);
}`;
  }
  return lit({ vertHead: head, vert, fragHead: POLLEN_COL, frag, side: THREE.FrontSide });
}

// ---------------------------------------------------------------- cells
function kind(side, y, z, r) {
  // side -1 = comb L, +1 = comb R
  if (side < 0) {
    if (z < -5 && y < 56) return r() < 0.34 ? 'cappedHoney' : 'honey';
    if (y < 62.3 && z > 5) {
      const t = r();
      if (t < 0.5) return 'larva';
      if (t < 0.62) return 'egg';
      if (t < 0.86) return 'cappedBrood';
      return 'empty';
    }
    if (y >= 62.3 && y < 63.4 && z > 5) return 'pollen';
    if (y > 70) return r() < 0.75 ? 'cappedHoney' : 'honey';
    const t = r();
    if (t < 0.82) return 'honey';
    if (t < 0.92) return 'pollen';
    return 'empty';
  }
  // comb R
  if (y > 47 && y < 66 && Math.abs(z) < 12) {
    const t = r();
    if (t < 0.45) return 'larva';
    if (t < 0.6) return 'cappedBrood';
    if (t < 0.7) return 'egg';
    return 'empty';
  }
  if (y > 44 && y < 69 && Math.abs(z) < 15) return r() < 0.7 ? 'pollen' : 'empty';
  if (y > 72) return 'cappedHoney';
  return r() < 0.85 ? 'honey' : 'cappedHoney';
}

function margin(col, row, y, z) {
  const e = 0.9;
  const n1 = noise1(z * 0.35 + 11, 5) * 0.8;
  const n2 = noise1(y * 0.4 + 3, 9) * 0.8;
  if (y < Y0 + 0.6 + n1) return false;
  if (y > Y1 - 0.6 + n2) return false;
  if (Math.abs(z) > ZM - 0.5 + noise1(y * 0.5, 13) * 0.7) return false;
  // scalloped lower edge
  if (y < Y0 + 1.6 + Math.sin(z * 0.7) * 0.5 + noise1(z * 0.9, 17) * 0.6) return false;
  return true;
}

// ---------------------------------------------------------------- builder
export async function buildComb(ctx) {
  const group = new THREE.Group();
  group.name = 'comb';
  const breathe = ctx.breathe || (async () => {});

  // ---- geometries
  const waxNear = waxGeo(24, [
    [0, 0, 0], [.010, .004, 60], [.020, -.002, 34], [.027, -.014, 24], [.028, -.030, 20],
    [.022, -.052, 20], [.013, -.09, 20], [.008, -.20, 22], [.006, -.55, 26], [.006, -.98, 30]
  ], true);
  const waxMid = waxGeo(12, [
    [0, 0, 0], [.022, -.004, 24], [.024, -.04, 20], [.008, -.15, 20], [.006, -1.0, 24]
  ], true);
  const waxFar = waxGeo(6, [[0, 0, 0], [.026, 0, 0], [.02, -.5, 0]], true);

  const honeyNear = discGeo(24, [0, 0.3, 0.6, 0.85, 1], rr => -0.10 + 0.055 * rr * rr, 0.1);
  const honeyFar = discGeo(10, [0, 0.6, 1], rr => -0.10 + 0.055 * rr * rr, 0.1);
  const capNear = discGeo(24, [0, 0.25, 0.5, 0.75, 1, 1], rr => -0.02 + 0.024 * rr * rr, 0.2,
    (rr, phi) => (noise1(phi * 3 + rr * 9, 21) * 0.006 + Math.sin(rr * 40 + phi * 5) * 0.003));
  const capFar = discGeo(10, [0, 0.5, 1], rr => -0.02 + 0.024 * rr * rr, 0.2);
  const broodNear = discGeo(24, [0, 0.3, 0.6, 0.85, 1], rr => 0.05 * (1 - rr * rr), 0.4);
  const broodFar = discGeo(10, [0, 0.6, 1], rr => 0.05 * (1 - rr * rr), 0.4);
  const larvaNear = larvaGeo(60, 14);
  const larvaFar = larvaGeo(24, 8);
  const eggNear = eggGeo();
  const eggFar = eggGeo();
  const pollenNear = pollenGeo();
  const pollenFar = pollenGeo();

  // ---- materials
  const waxMat = waxMaterial();
  const mats = {
    honey: contentMaterial('honey'),
    cappedHoney: contentMaterial('cappedHoney'),
    cappedBrood: contentMaterial('cappedBrood'),
    larva: contentMaterial('larva'),
    egg: contentMaterial('egg'),
    pollen: contentMaterial('pollen')
  };

  // ---- enumerate cells
  const cells = [];
  const r0 = rng(1234);
  for (let side of [-1, 1]) {
    const maxRow = Math.ceil((Y1 - Y0) / ROW) + 1;
    const maxCol = Math.ceil((ZM * 2) / P) + 1;
    for (let row = 0; row <= maxRow; row++) {
      const y = Y0 + row * ROW;
      if (y > Y1) break;
      for (let col = -maxCol; col <= maxCol; col++) {
        const z = (col + (row & 1 ? 0.5 : 0)) * P;
        if (Math.abs(z) > ZM) continue;
        if (!margin(col, row, y, z)) continue;
        const seed = [r0(), r0(), r0(), r0()];
        const k = kind(side, y, z, r0);
        cells.push({ side, y, z, seed, kind: k });
      }
    }
  }
  await breathe();

  const N = cells.length;
  const cap = N + 8;

  // ---- allocate instanced meshes at full capacity
  function makeMesh(geo, mat, capacity) {
    const items = new Array(capacity);
    const m = new THREE.Matrix4();
    for (let i = 0; i < capacity; i++) items[i] = { m, seed: [0, 0, 0, 0] };
    const mesh = instances(geo, mat, items);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (mesh.geometry.attributes.aSeed) mesh.geometry.attributes.aSeed.setUsage(THREE.DynamicDrawUsage);
    return mesh;
  }

  const waxNearM = makeMesh(waxNear.build(), waxMat, cap);
  const waxMidM = makeMesh(waxMid.build(), waxMat, cap);
  const waxFarM = makeMesh(waxFar.build(), waxMat, cap);
  casts(waxNearM); casts(waxMidM);
  group.add(waxNearM, waxMidM, waxFarM);

  const content = {};
  for (const k of ['honey', 'cappedHoney', 'cappedBrood', 'larva', 'egg', 'pollen']) {
    const nearGeo = k === 'honey' ? honeyNear : k === 'cappedHoney' ? capNear : k === 'cappedBrood' ? broodNear :
      k === 'larva' ? larvaNear : k === 'egg' ? eggNear : pollenNear;
    const farGeo = k === 'honey' ? honeyFar : k === 'cappedHoney' ? capFar : k === 'cappedBrood' ? broodFar :
      k === 'larva' ? larvaFar : k === 'egg' ? eggFar : pollenFar;
    const nm = makeMesh(nearGeo.build(), mats[k], cap);
    const fm = makeMesh(farGeo.build(), mats[k], cap);
    if (k === 'larva' || k === 'cappedHoney' || k === 'cappedBrood') { casts(nm); }
    group.add(nm, fm);
    content[k] = { near: nm, far: fm };
  }
  await breathe();

  // ---- flat arrays for culling
  const cx = new Float32Array(N), cy = new Float32Array(N), cz = new Float32Array(N);
  const cside = new Int8Array(N), ckind = new Uint8Array(N);
  const cseed = new Float32Array(N * 4);
  const KINDS = ['empty', 'honey', 'cappedHoney', 'cappedBrood', 'larva', 'egg', 'pollen'];
  for (let i = 0; i < N; i++) {
    const c = cells[i];
    cx[i] = c.side * FACE; cy[i] = c.y; cz[i] = c.z;
    cside[i] = c.side;
    ckind[i] = KINDS.indexOf(c.kind);
    cseed[i * 4] = c.seed[0]; cseed[i * 4 + 1] = c.seed[1]; cseed[i * 4 + 2] = c.seed[2]; cseed[i * 4 + 3] = c.seed[3];
  }

  // ---- furniture: neighbouring combs, edges, frame, burr comb
  const furn = new Geo();
  const woodM = lit({
    frag: `
{
  float g = tex(vec2(vW.y*0.05, vW.z*0.9)).r;
  float g2 = tex(vec2(vW.y*0.4, vW.z*2.0)).g;
  vec3 alb = mix(vec3(.40,.27,.14), vec3(.25,.15,.07), g*0.7+g2*0.3);
  float stain = smooth(0.6,0.8,tex(vW.yz*0.3).b);
  alb = mix(alb, vec3(.18,.10,.04), stain*0.5);
  s.alb = alb; s.rough = 0.7; s.spec = 0.03;
}`
  });
  const waxPlain = lit({
    frag: `
{
  float zone = tex(vW.yz*0.045).r;
  vec3 alb = mix(vec3(.55,.30,.075), vec3(.20,.095,.035), smooth(0.4,0.8,zone));
  float hd = hexEdge(vW.zy);
  float mouth = smooth(0.40, 0.46, hd);
  alb *= mix(0.35, 1.0, mouth);
  alb = mix(alb, alb*1.2, smooth(0.46,0.48,hd)*smooth(0.52,0.5,hd));
  s.alb = alb; s.rough = 0.45; s.spec = 0.04;
  s.trans = 0.4; s.transCol = vec3(1.,.68,.3);
  s.emit = alb*vec3(1.,.55,.18)*hiveIrr(vW)*0.08;
}`,
    fragHead: `
float hexEdge(vec2 q){
  vec2 s = vec2(0.54, 0.9353);
  vec2 a = mod(q, s) - s*0.5;
  vec2 b = mod(q + s*0.5, s) - s*0.5;
  vec2 g = (dot(a,a) < dot(b,b)) ? a : b;
  return abs(g.x)*0.8660254 + abs(g.y)*0.5;
}`
  });

  // neighbouring slabs
  for (const x of [-18.2, -14.6, -11.0, -7.4, 7.4, 11.0, 14.6, 18.2]) {
    furn.box(2.4, 47.1, 42, at(x, 64.45, 0), [1, 1, 1, 1]);
  }
  // L and R: the body behind the cells, and wax rims round the edge of the sheet
  const woodG = new Geo();
  for (const sx of [-1, 1]) {
    furn.box(1.2, 47.1, 42, at(sx * 4.42, 64.45, 0), [1, 1, 1, 1]);
    for (const z of [-21.2, 21.2]) furn.box(2.4, 47.1, 0.5, at(sx * 3.8, 64.45, z), [1, 1, 1, 1]);
    furn.box(2.4, 0.6, 42, at(sx * 3.8, 40.6, 0), [1, 1, 1, 1]);
    furn.box(2.4, 0.6, 42, at(sx * 3.8, 88.3, 0), [1, 1, 1, 1]);
  }
  // wooden frames
  for (const x of [-18.2, -14.6, -11.0, -7.4, -3.8, 3.8, 7.4, 11.0, 14.6, 18.2]) {
    woodG.box(2.6, 1.6, 43, at(x, 88.9, 0), [1, 1, 1, 1]);
    woodG.box(2.4, 47, 0.8, at(x, 64.4, -21.9), [1, 1, 1, 1]);
    woodG.box(2.4, 47, 0.8, at(x, 64.4, 21.9), [1, 1, 1, 1]);
  }
  // burr comb bridges and drips at the lower edge
  const rb = rng(555);
  for (let i = 0; i < 14; i++) {
    const x = rb.range(-20, 20), z = rb.range(-20, 20);
    const y = 41.2 + rb.range(0, 1.5);
    furn.ellipsoid(x, y, z, rb.range(0.3, 0.9), rb.range(0.2, 0.5), rb.range(0.3, 0.8), 8, 6, [1, 1, 1, 1]);
    if (rb() < 0.5) furn.ellipsoid(x + rb.range(-0.5, 0.5), y - rb.range(0.4, 1.2), z, 0.15, rb.range(0.3, 0.8), 0.15, 6, 5, [1, 1, 1, 1]);
  }
  const furnMesh = new THREE.Mesh(furn.build(), waxPlain);
  casts(furnMesh);
  group.add(furnMesh);
  const woodMesh = new THREE.Mesh(woodG.build(), woodM);
  casts(woodMesh);
  group.add(woodMesh);
  await breathe();

  // ---- culling
  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const sph = new THREE.Sphere();
  const tmpM = new THREE.Matrix4();
  const tmpS = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  const tmpP = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const entrance = new THREE.Vector3(0, 41, -27);

  function cull(camera, opts) {
    const from = (opts && opts.from) ? opts.from : camera.position;
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    camPos.copy(from);

    let nN = 0, nM = 0, nF = 0;
    const cnt = { honey: [0, 0], cappedHoney: [0, 0], cappedBrood: [0, 0], larva: [0, 0], egg: [0, 0], pollen: [0, 0] };
    const waxN = waxNearM, waxM = waxMidM, waxF = waxFarM;
    const mN = waxN.instanceMatrix.array, mM = waxM.instanceMatrix.array, mF = waxF.instanceMatrix.array;
    const sN = waxN.geometry.attributes.aSeed.array, sM = waxM.geometry.attributes.aSeed.array, sF = waxF.geometry.attributes.aSeed.array;
    const cM = {};
    for (const k in content) {
      cM[k] = [content[k].near.instanceMatrix.array, content[k].far.instanceMatrix.array,
      content[k].near.geometry.attributes.aSeed.array, content[k].far.geometry.attributes.aSeed.array];
    }
    for (let i = 0; i < N; i++) {
      const x = cx[i], y = cy[i], z = cz[i];
      const dx = x - camPos.x, dy = y - camPos.y, dz = z - camPos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 45 * 45) continue;
      // face-away skip: opening faces +x for L, -x for R
      if ((cside[i] < 0 ? dx : -dx) > 1.2) continue;   // we are behind this sheet
      sph.center.set(x, y, z); sph.radius = 0.8;
      if (!frustum.intersectsSphere(sph)) continue;
      const side = cside[i];
      tmpE.set(0, side < 0 ? 0 : Math.PI, 0);
      tmpQ.setFromEuler(tmpE);
      tmpP.set(x, y, z);
      tmpS.set(1, 1, 1);
      tmpM.compose(tmpP, tmpQ, tmpS);
      const sd = cseed;
      let target;
      if (d2 < 3.2 * 3.2) target = 0;
      else if (d2 < 11 * 11) target = 1;
      else target = 2;
      if (target === 0) {
        tmpM.toArray(mN, nN * 16);
        sN[nN * 4] = sd[i * 4]; sN[nN * 4 + 1] = sd[i * 4 + 1]; sN[nN * 4 + 2] = sd[i * 4 + 2]; sN[nN * 4 + 3] = sd[i * 4 + 3];
        nN++;
      } else if (target === 1) {
        tmpM.toArray(mM, nM * 16);
        sM[nM * 4] = sd[i * 4]; sM[nM * 4 + 1] = sd[i * 4 + 1]; sM[nM * 4 + 2] = sd[i * 4 + 2]; sM[nM * 4 + 3] = sd[i * 4 + 3];
        nM++;
      } else {
        tmpM.toArray(mF, nF * 16);
        sF[nF * 4] = sd[i * 4]; sF[nF * 4 + 1] = sd[i * 4 + 1]; sF[nF * 4 + 2] = sd[i * 4 + 2]; sF[nF * 4 + 3] = sd[i * 4 + 3];
        nF++;
      }
      const k = KINDS[ckind[i]];
      if (k === 'empty') continue;
      const near = d2 < 16, far = d2 < 1600;
      if (!near && !far) continue;
      const ci = cnt[k];
      if (near) {
        const arr = cM[k][0], sa = cM[k][2];
        tmpM.toArray(arr, ci[0] * 16);
        sa[ci[0] * 4] = sd[i * 4]; sa[ci[0] * 4 + 1] = sd[i * 4 + 1]; sa[ci[0] * 4 + 2] = sd[i * 4 + 2]; sa[ci[0] * 4 + 3] = sd[i * 4 + 3];
        ci[0]++;
      } else {
        const arr = cM[k][1], sa = cM[k][3];
        tmpM.toArray(arr, ci[1] * 16);
        sa[ci[1] * 4] = sd[i * 4]; sa[ci[1] * 4 + 1] = sd[i * 4 + 1]; sa[ci[1] * 4 + 2] = sd[i * 4 + 2]; sa[ci[1] * 4 + 3] = sd[i * 4 + 3];
        ci[1]++;
      }
    }
    waxN.count = nN; waxM.count = nM; waxF.count = nF;
    waxN.instanceMatrix.needsUpdate = true; waxM.instanceMatrix.needsUpdate = true; waxF.instanceMatrix.needsUpdate = true;
    if (waxN.geometry.attributes.aSeed) waxN.geometry.attributes.aSeed.needsUpdate = true;
    if (waxM.geometry.attributes.aSeed) waxM.geometry.attributes.aSeed.needsUpdate = true;
    if (waxF.geometry.attributes.aSeed) waxF.geometry.attributes.aSeed.needsUpdate = true;
    for (const k in content) {
      content[k].near.count = cnt[k][0];
      content[k].far.count = cnt[k][1];
      content[k].near.instanceMatrix.needsUpdate = true;
      content[k].far.instanceMatrix.needsUpdate = true;
      if (content[k].near.geometry.attributes.aSeed) content[k].near.geometry.attributes.aSeed.needsUpdate = true;
      if (content[k].far.geometry.attributes.aSeed) content[k].far.geometry.attributes.aSeed.needsUpdate = true;
    }
  }

  // ---- update
  function update(t, camera, view) {
    const p = camera.position;
    const inside = p.x > HIVE.x0 - 2 && p.x < HIVE.x1 + 2 && p.y > HIVE.y0 - 2 && p.y < HIVE.y1 + 2 && p.z > HIVE.z0 - 2 && p.z < HIVE.z1 + 2;
    const dEnt = p.distanceTo(entrance);
    group.visible = inside || dEnt < 45;
  }

  await breathe();
  return { group, update, cull, from: -1, to: 46 };
}
