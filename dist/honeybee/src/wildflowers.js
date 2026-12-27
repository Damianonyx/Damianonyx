import * as THREE from 'three';
import { TAU, DEG, clamp, lerp, smooth, rng, noise1 } from './util.js';
import { SUN, SF, groundY, sfPoint } from './layout.js';
import { pathNear, _tables } from './camera.js';
import { Geo, at, instances, Culler } from './geo.js';
import { U, lit, casts } from './shared.js';

// Wildflower field around the sunflower, plus singles along the outbound and
// return paths. Everything is generated once at load; per frame only the
// Culler picks levels of detail and the wind uniform moves.

// ---------------------------------------------------------------- utilities
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();

// Frame with +Y along dir, +Z roughly along hint.
function frame(dir, hint, out) {
  out = out || { y: new THREE.Vector3(), z: new THREE.Vector3(), x: new THREE.Vector3() };
  out.y.copy(dir).normalize();
  out.z.copy(hint).addScaledVector(out.y, -hint.dot(out.y));
  if (out.z.lengthSq() < 1e-8) out.z.set(0, 0, 1).addScaledVector(out.y, -out.y.z);
  out.z.normalize();
  out.x.crossVectors(out.y, out.z).normalize();
  return out;
}

// Deterministic 2D value noise, 0..1, for drifts and placement.
function n2(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const h = (a, b) => {
    let n = (a * 374761393 + b * 668265263) | 0;
    n = (n ^ (n >> 13)) * 1274126177;
    n = n ^ (n >> 16);
    return (n >>> 0) / 4294967295;
  };
  const a = h(xi, zi), b = h(xi + 1, zi), c = h(xi, zi + 1), d = h(xi + 1, zi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
function fbm2(x, z) {
  return n2(x, z) * 0.6 + n2(x * 2.13 + 7.7, z * 2.13 + 3.1) * 0.28 + n2(x * 4.7 + 1.3, z * 4.7 + 9.2) * 0.12;
}

// Petal outline: t 0..1 base->edge, s -1..1 across. Returns [width, cup, ruffle].
// cup lifts the edges (+z), ruffle is a fine edge crinkle.
function petalShape(kind, t, s) {
  let w, cup = 0, ruf = 0;
  switch (kind) {
    case 'poppy': { // broad, crumpled silk, overlapping bowl
      w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.06)), 0.55) * (1 - 0.15 * t);
      cup = 0.30 * s * s * t + 0.10 * t * t;
      ruf = 0.05 * Math.sin(s * 9.0 + t * 5.0) * t * t + 0.03 * Math.sin(t * 17.0 + s * 3.0) * t;
      break;
    }
    case 'daisy': { // narrow ray with a notched tip
      w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08)), 0.7) * (1 - 0.25 * t);
      cup = 0.10 * s * s * t;
      ruf = 0.0;
      break;
    }
    case 'buttercup': { // glossy rounded cup
      w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.1)), 0.6);
      cup = 0.42 * s * s * t + 0.18 * t * t;
      ruf = 0.0;
      break;
    }
    case 'cosmos': { // broad pleated, pleats run base->edge
      w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.88 + 0.08)), 0.5) * (1 - 0.1 * t);
      cup = 0.16 * s * s * t;
      ruf = 0.05 * Math.sin(s * 14.0) * t;
      break;
    }
    case 'lupin': { // small pea-flower banner
      w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.05)), 0.8);
      cup = 0.35 * s * s * t + 0.1 * t;
      ruf = 0.0;
      break;
    }
    case 'marigold': { // ruffled orange, layered
      w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.05)), 0.6);
      cup = 0.2 * s * s * t;
      ruf = 0.07 * Math.sin(s * 11.0 + t * 8.0) * t;
      break;
    }
    default: { // 'trumpet' cornflower outer floret: thin strap with teeth
      w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.1)), 0.8) * (1 - 0.3 * t);
      cup = 0.12 * s * s * t;
      ruf = 0.0;
    }
  }
  return [w, cup, ruf];
}

// Build one petal into g. base: world position of petal base. F: frame with
// +Y along the petal's outward direction, +Z its "up" (cup direction).
// len, wid in cm. colBase/colEdge: linear rgb. opts: notch, veins, spots.
function addPetal(g, base, F, len, wid, kind, colBase, colEdge, opts) {
  opts = opts || {};
  const nu = opts.nu || 5, nv = opts.nv || 3;
  const notch = opts.notch || 0;
  const veins = opts.veins === undefined ? 1 : opts.veins;
  const spots = opts.spots || 0;
  const r0 = g.p.length / 3;
  const c = [0, 0, 0];
  for (let i = 0; i <= nu; i++) {
    const t = i / nu;
    const sh = petalShape(kind, t, 0);
    const w = sh[0] * wid;
    for (let j = 0; j <= nv; j++) {
      const s = j / nv * 2 - 1;
      const ss = petalShape(kind, t, s);
      // length along outward dir, with tip notch pulling the middle back
      let L = len * t;
      if (notch > 0) L -= notch * len * Math.exp(-s * s * 9.0) * smooth(0.75, 1.0, t);
      const cup = ss[1] * wid;
      const ruf = ss[2] * wid;
      const px = base.x + F.y.x * L + F.x.x * (s * w) + F.z.x * (cup + ruf);
      const py = base.y + F.y.y * L + F.x.y * (s * w) + F.z.y * (cup + ruf);
      const pz = base.z + F.y.z * L + F.x.z * (s * w) + F.z.z * (cup + ruf);
      // colour: base->edge gradient, veins darken, optional spots
      const k = t;
      c[0] = lerp(colBase[0], colEdge[0], k);
      c[1] = lerp(colBase[1], colEdge[1], k);
      c[2] = lerp(colBase[2], colEdge[2], k);
      if (veins > 0) {
        const v = Math.abs(Math.sin(s * 11.0 + 0.7));
        const vd = 1 - 0.22 * veins * Math.pow(v, 6) * smooth(0.1, 0.9, t);
        c[0] *= vd; c[1] *= vd; c[2] *= vd;
      }
      if (spots > 0) {
        const sp = n2(s * 5.0 + base.x, t * 7.0 + base.z);
        if (sp > 1 - spots * 0.12) { c[0] *= 0.55; c[1] *= 0.55; c[2] *= 0.55; }
      }
      g.vert([px, py, pz], [F.z.x, F.z.y, F.z.z], t, j / nv, c);
    }
  }
  // normals follow the cupped, ruffled sheet
  const P = (i, j, k) => g.p[(r0 + i * (nv + 1) + j) * 3 + k];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, nu), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, nv), q = [0, 1, 2];
    const [ax, ay, az] = q.map((k) => P(i1, j, k) - P(i0, j, k)), [bx, by, bz] = q.map((k) => P(Math.max(i, 1), j1, k) - P(Math.max(i, 1), j0, k));
    let nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax;
    const l = (nx * F.z.x + ny * F.z.y + nz * F.z.z < 0 ? -1 : 1) * Math.hypot(nx, ny, nz), o = (r0 + i * (nv + 1) + j) * 3;
    if (Math.abs(l) > 1e-9) { g.n[o] = nx / l; g.n[o + 1] = ny / l; g.n[o + 2] = nz / l; }
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = r0 + i * (nv + 1) + j, b = a + 1, d = a + nv + 1, e = d + 1;
    g.tri(a, b, d); g.tri(b, e, d);
  }
}

// A leaf: base, direction, length, width, kind ('blade'|'feather'|'basal').
function addLeaf(g, base, dir, len, wid, colA, colB, kind) {
  const F = frame(dir, V3(0, 1, 0));
  const nu = kind === 'feather' ? 6 : 4, nv = 2;
  const r0 = g.p.length / 3;
  const c = [0, 0, 0];
  for (let i = 0; i <= nu; i++) {
    const t = i / nu;
    let w = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.06)), 0.7) * wid;
    if (kind === 'feather') w *= 0.55 + 0.45 * Math.sin(t * 22.0); // lobed
    for (let j = 0; j <= nv; j++) {
      const s = j / nv * 2 - 1;
      const cup = 0.18 * s * s * wid * t;
      const px = base.x + F.y.x * len * t + F.x.x * s * w + F.z.x * cup;
      const py = base.y + F.y.y * len * t + F.x.y * s * w + F.z.y * cup;
      const pz = base.z + F.y.z * len * t + F.x.z * s * w + F.z.z * cup;
      const k = 0.35 + 0.65 * t;
      c[0] = lerp(colA[0], colB[0], k); c[1] = lerp(colA[1], colB[1], k); c[2] = lerp(colA[2], colB[2], k);
      g.vert([px, py, pz], [F.z.x, F.z.y, F.z.z], t, j / nv, c);
    }
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = r0 + i * (nv + 1) + j, b = a + 1, d = a + nv + 1, e = d + 1;
    g.tri(a, b, d); g.tri(b, e, d);
  }
}

// Curved stem as a tube. pts: array of Vector3. r0,r1 radii. col: rgb.
function addStem(g, pts, r0, r1, col, sides) {
  const n = pts.length;
  const r0i = g.p.length / 3;
  const c = [col[0], col[1], col[2]];
  const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3();
  const up = V3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const p = pts[i];
    const pa = pts[Math.max(0, i - 1)], pb = pts[Math.min(n - 1, i + 1)];
    T.subVectors(pb, pa).normalize();
    N.crossVectors(T, up);
    if (N.lengthSq() < 1e-6) N.set(1, 0, 0); else N.normalize();
    B.crossVectors(T, N).normalize();
    const r = lerp(r0, r1, t) * 1.45;
    for (let j = 0; j < sides; j++) {
      const a = j / sides * TAU;
      const nx = N.x * Math.cos(a) + B.x * Math.sin(a);
      const ny = N.y * Math.cos(a) + B.y * Math.sin(a);
      const nz = N.z * Math.cos(a) + B.z * Math.sin(a);
      g.vert([p.x + nx * r, p.y + ny * r, p.z + nz * r], [nx, ny, nz], t, j / sides, c);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) {
    const a = r0i + i * sides + j, b = r0i + i * sides + (j + 1) % sides;
    const d = a + sides, e = b + sides;
    g.tri(a, b, d); g.tri(b, e, d);
  }
}

// Stem curve: from ground p0, leaning towards lean, height h, with a gentle
// S. Returns array of points.
function stemPts(p0, h, lean, bend, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const sw = Math.sin(t * Math.PI) * bend;
    pts.push(V3(
      p0.x + lean.x * h * t * t + sw,
      p0.y + h * t,
      p0.z + lean.z * h * t * t + sw * 0.4
    ));
  }
  return pts;
}

// ---------------------------------------------------------------- species
// Each builder writes near geometry into gN and far into gF, at the origin,
// +Y up, flower head near the top. Returns height (cm) for placement.

const COL = {
  poppyPetal: [0.62, 0.035, 0.015], poppyEdge: [0.78, 0.09, 0.03],
  poppyBase: [0.05, 0.01, 0.008],
  cornflower: [0.06, 0.12, 0.62], cornflowerC: [0.20, 0.10, 0.55],
  daisy: [0.78, 0.78, 0.72], daisyBase: [0.55, 0.55, 0.45],
  disc: [0.72, 0.50, 0.06],
  butter: [0.85, 0.62, 0.05], butterEdge: [0.95, 0.78, 0.10],
  lupin: [0.45, 0.20, 0.62], lupinB: [0.30, 0.35, 0.80],
  cosmos: [0.80, 0.30, 0.45], cosmosB: [0.65, 0.10, 0.35],
  marigold: [0.85, 0.35, 0.04], marigoldB: [0.95, 0.55, 0.08],
  clover: [0.72, 0.25, 0.45], yarrow: [0.85, 0.85, 0.78],
  stem: [0.10, 0.20, 0.05], stemD: [0.06, 0.13, 0.03],
  leaf: [0.05, 0.13, 0.02], leafD: [0.03, 0.08, 0.015],
  capsule: [0.55, 0.62, 0.35],
};

// Corn poppy: 4 crumpled petals in a bowl, black basal blotch, stamen ring,
// pale capsule. Near ~700 tris.
function buildPoppy(gN, gF, r) {
  const h = r.range(38, 62);
  const lean = V3(r.gauss() * 0.25, 0, r.gauss() * 0.25);
  const bend = r.gauss() * 1.5;
  const pts = stemPts(V3(0, 0, 0), h, lean, bend, 5);
  addStem(gN, pts, 0.09, 0.05, COL.stem, 5);
  addStem(gF, pts, 0.10, 0.06, COL.stem, 3);
  const top = pts[pts.length - 1];
  // nodding: head tilts away from sun a little
  const nod = V3(lean.x * 0.6 + r.gauss() * 0.2, 1, lean.z * 0.6 + r.gauss() * 0.2).normalize();
  const F = frame(nod, V3(0, 0, 1));
  // basal leaves
  for (let i = 0; i < 3; i++) {
    const a = r.range(0, TAU);
    addLeaf(gN, V3(0, r.range(1, 5), 0), V3(Math.cos(a), r.range(0.1, 0.4), Math.sin(a)), r.range(4, 8), r.range(1.2, 2.2), COL.leaf, COL.leafD, 'basal');
  }
  // 4 petals, overlapping, bowl
  const petalLen = r.range(3.2, 4.2), petalWid = r.range(3.0, 3.8);
  for (let i = 0; i < 4; i++) {
    const a = i / 4 * TAU + r.gauss() * 0.15;
    const out = V3(Math.cos(a) * 0.55, 0.85, Math.sin(a) * 0.55).normalize();
    const FF = frame(out, F.z);
    const base = V3(top.x + Math.cos(a) * 0.25, top.y, top.z + Math.sin(a) * 0.25);
    addPetal(gN, base, FF, petalLen, petalWid, 'poppy', COL.poppyBase, COL.poppyPetal, { notch: 0.04, veins: 1, spots: 0.3, nu: 11, nv: 8 });
    // edge highlight
    addPetal(gN, base, FF, petalLen * 0.98, petalWid * 0.96, 'poppy', COL.poppyPetal, COL.poppyEdge, { notch: 0.04, veins: 0, nu: 9, nv: 6 });
    if (gF) {
      addPetal(gF, base, FF, petalLen, petalWid, 'poppy', COL.poppyBase, COL.poppyPetal, { notch: 0.04, veins: 0, nu: 4, nv: 3 });
    }
  }
  // stamen ring: dark violet torus of tiny anthers
  const ringR = 0.55;
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * TAU;
    const p = V3(top.x + Math.cos(a) * ringR, top.y + 0.35, top.z + Math.sin(a) * ringR);
    gN.ellipsoid(p.x, p.y, p.z, 0.10, 0.16, 0.10, 4, 3, [0.05, 0.02, 0.10]);
  }
  // capsule
  gN.ellipsoid(top.x, top.y + 0.5, top.z, 0.42, 0.55, 0.42, 7, 5, COL.capsule);
  // star lid
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU;
    addLeaf(gN, V3(top.x, top.y + 1.0, top.z), V3(Math.cos(a) * 0.7, 0.7, Math.sin(a) * 0.7), 0.5, 0.18, COL.capsule, COL.capsule, 'basal');
  }
  if (gF) {
    gF.ellipsoid(top.x, top.y + 0.4, top.z, 0.5, 0.6, 0.5, 4, 3, COL.capsule);
  }
  // a drooping bud on a side branch
  if (r() < 0.5) {
    const bp = pts[2];
    const bd = V3(r.gauss(), -0.3, r.gauss()).normalize();
    const bpts = [bp, bp.clone().add(V3(bd.x * 2, bd.y * 2 + 1, bd.z * 2))];
    addStem(gN, bpts, 0.05, 0.03, COL.stem, 4);
    gN.ellipsoid(bpts[1].x, bpts[1].y, bpts[1].z, 0.35, 0.6, 0.35, 5, 4, [0.35, 0.05, 0.03]);
  }
  return h;
}

// Cornflower: blue trumpet outer florets with 5 teeth, violet centre, scaly bud.
function buildCornflower(gN, gF, r) {
  const h = r.range(30, 55);
  const lean = V3(r.gauss() * 0.2, 0, r.gauss() * 0.2);
  const pts = stemPts(V3(0, 0, 0), h, lean, r.gauss() * 1.2, 5);
  addStem(gN, pts, 0.07, 0.04, COL.stem, 5);
  addStem(gF, pts, 0.08, 0.05, COL.stem, 3);
  const top = pts[pts.length - 1];
  for (let i = 0; i < 3; i++) {
    const a = r.range(0, TAU);
    addLeaf(gN, V3(0, r.range(2, 8), 0), V3(Math.cos(a), 0.3, Math.sin(a)), r.range(3, 6), r.range(0.6, 1.1), COL.leaf, COL.leafD, 'basal');
  }
  // centre disc
  gN.ellipsoid(top.x, top.y + 0.3, top.z, 0.7, 0.5, 0.7, 7, 5, COL.cornflowerC);
  if (gF) gF.ellipsoid(top.x, top.y + 0.3, top.z, 0.7, 0.5, 0.7, 4, 3, COL.cornflowerC);
  // outer trumpets: 12 florets, each a strap with 5 teeth
  const nf = 12;
  for (let i = 0; i < nf; i++) {
    const a = i / nf * TAU + r.gauss() * 0.1;
    const out = V3(Math.cos(a), 0.25, Math.sin(a)).normalize();
    const F = frame(out, V3(0, 1, 0));
    const base = V3(top.x + Math.cos(a) * 0.5, top.y + 0.2, top.z + Math.sin(a) * 0.5);
    // strap
    addPetal(gN, base, F, r.range(1.6, 2.2), 0.55, 'trumpet', COL.cornflower, COL.cornflower, { veins: 0, nu: 4, nv: 2 });
    // 5 teeth at the tip
    for (let k = 0; k < 5; k++) {
      const ta = a + (k - 2) * 0.22;
      const td = V3(Math.cos(ta), 0.5, Math.sin(ta)).normalize();
      const TF = frame(td, F.z);
      const tb = base.clone().addScaledVector(F.y, 1.7);
      addPetal(gN, tb, TF, 0.5, 0.16, 'trumpet', COL.cornflower, [0.15, 0.25, 0.85], { veins: 0, nu: 2, nv: 1 });
    }
    if (gF) addPetal(gF, base, F, 2.0, 0.6, 'trumpet', COL.cornflower, COL.cornflower, { veins: 0, nu: 1, nv: 1 });
  }
  // scaly bud below
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * TAU;
    addLeaf(gN, V3(top.x, top.y - 0.8, top.z), V3(Math.cos(a) * 0.5, -0.6, Math.sin(a) * 0.5), 0.9, 0.3, COL.stemD, COL.stem, 'basal');
  }
  return h;
}

// Oxeye daisy: ~24 white notched rays, domed yellow disc.
function buildDaisy(gN, gF, r) {
  const h = r.range(20, 45);
  const lean = V3(r.gauss() * 0.15, 0, r.gauss() * 0.15);
  const pts = stemPts(V3(0, 0, 0), h, lean, r.gauss() * 0.8, 4);
  addStem(gN, pts, 0.06, 0.035, COL.stem, 5);
  addStem(gF, pts, 0.07, 0.04, COL.stem, 3);
  const top = pts[pts.length - 1];
  for (let i = 0; i < 2; i++) {
    const a = r.range(0, TAU);
    addLeaf(gN, V3(0, r.range(1, 6), 0), V3(Math.cos(a), 0.2, Math.sin(a)), r.range(3, 6), r.range(0.8, 1.4), COL.leaf, COL.leafD, 'basal');
  }
  // domed disc
  gN.ellipsoid(top.x, top.y + 0.25, top.z, 0.85, 0.45, 0.85, 8, 5, COL.disc);
  // granular pattern: tiny bumps
  for (let i = 0; i < 18; i++) {
    const a = r.range(0, TAU), rr = r.range(0, 0.7);
    gN.ellipsoid(top.x + Math.cos(a) * rr, top.y + 0.55 + 0.1 * (1 - rr), top.z + Math.sin(a) * rr, 0.07, 0.07, 0.07, 3, 2, [0.85, 0.62, 0.10]);
  }
  if (gF) gF.ellipsoid(top.x, top.y + 0.3, top.z, 0.85, 0.45, 0.85, 4, 3, COL.disc);
  // 24 rays
  const nr = 24;
  for (let i = 0; i < nr; i++) {
    const a = i / nr * TAU + r.gauss() * 0.05;
    const out = V3(Math.cos(a), 0.12, Math.sin(a)).normalize();
    const F = frame(out, V3(0, 1, 0));
    const base = V3(top.x + Math.cos(a) * 0.7, top.y + 0.15, top.z + Math.sin(a) * 0.7);
    addPetal(gN, base, F, r.range(1.8, 2.4), 0.42, 'daisy', COL.daisyBase, COL.daisy, { notch: 0.22, veins: 1, nu: 4, nv: 2 });
    if (gF) addPetal(gF, base, F, 2.1, 0.45, 'daisy', COL.daisyBase, COL.daisy, { notch: 0.2, veins: 0, nu: 1, nv: 1 });
  }
  return h;
}

// Meadow buttercup: 5 glossy yellow cups.
function buildButtercup(gN, gF, r) {
  const h = r.range(15, 35);
  const lean = V3(r.gauss() * 0.2, 0, r.gauss() * 0.2);
  const pts = stemPts(V3(0, 0, 0), h, lean, r.gauss() * 0.6, 4);
  addStem(gN, pts, 0.05, 0.03, COL.stem, 5);
  addStem(gF, pts, 0.06, 0.035, COL.stem, 3);
  const top = pts[pts.length - 1];
  for (let i = 0; i < 3; i++) {
    const a = r.range(0, TAU);
    addLeaf(gN, V3(0, r.range(1, 5), 0), V3(Math.cos(a), 0.3, Math.sin(a)), r.range(2, 4), r.range(0.8, 1.5), COL.leaf, COL.leafD, 'basal');
  }
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * TAU + r.gauss() * 0.1;
    const out = V3(Math.cos(a) * 0.7, 0.7, Math.sin(a) * 0.7).normalize();
    const F = frame(out, V3(0, 1, 0));
    const base = V3(top.x + Math.cos(a) * 0.2, top.y, top.z + Math.sin(a) * 0.2);
    addPetal(gN, base, F, r.range(1.3, 1.7), r.range(1.2, 1.5), 'buttercup', [0.6, 0.4, 0.02], COL.butter, { veins: 0, nu: 4, nv: 3 });
    if (gF) addPetal(gF, base, F, 1.5, 1.3, 'buttercup', [0.6, 0.4, 0.02], COL.butter, { veins: 0, nu: 1, nv: 1 });
  }
  gN.ellipsoid(top.x, top.y + 0.2, top.z, 0.25, 0.2, 0.25, 5, 3, [0.7, 0.5, 0.05]);
  return h;
}

// Lupin / bugloss spike: whorls of small violet-pink-blue flowers, 60-90 cm.
function buildLupin(gN, gF, r) {
  const h = r.range(60, 90);
  const lean = V3(r.gauss() * 0.12, 0, r.gauss() * 0.12);
  const pts = stemPts(V3(0, 0, 0), h, lean, r.gauss() * 0.8, 5);
  addStem(gN, pts, 0.08, 0.04, COL.stem, 5);
  addStem(gF, pts, 0.09, 0.05, COL.stem, 3);
  // palmate basal leaves
  for (let i = 0; i < 4; i++) {
    const a = r.range(0, TAU);
    const base = V3(0, r.range(1, 6), 0);
    for (let k = 0; k < 5; k++) {
      const ka = a + k / 5 * TAU;
      addLeaf(gN, base, V3(Math.cos(ka), 0.5, Math.sin(ka)), r.range(3, 5), 0.7, COL.leaf, COL.leafD, 'basal');
    }
  }
  // whorls along the top 40% of the stem
  const nw = 7;
  for (let w = 0; w < nw; w++) {
    const t = 0.6 + 0.4 * w / (nw - 1);
    const p = pts[Math.floor(t * (pts.length - 1))];
    const nf = 5;
    for (let i = 0; i < nf; i++) {
      const a = i / nf * TAU + w * 0.7;
      const out = V3(Math.cos(a), 0.5, Math.sin(a)).normalize();
      const F = frame(out, V3(0, 1, 0));
      const base = p.clone().add(V3(Math.cos(a) * 0.25, 0, Math.sin(a) * 0.25));
      const col = w % 2 === 0 ? COL.lupin : COL.lupinB;
      addPetal(gN, base, F, r.range(0.9, 1.3), 0.5, 'lupin', [col[0] * 0.5, col[1] * 0.5, col[2] * 0.5], col, { veins: 0, nu: 3, nv: 2 });
      if (gF) addPetal(gF, base, F, 1.1, 0.5, 'lupin', col, col, { veins: 0, nu: 1, nv: 1 });
    }
  }
  return h;
}

// Cosmos: 8 broad pleated pink/magenta petals, 70-95 cm, feathery leaves.
function buildCosmos(gN, gF, r) {
  const h = r.range(70, 95);
  const lean = V3(r.gauss() * 0.15, 0, r.gauss() * 0.15);
  const pts = stemPts(V3(0, 0, 0), h, lean, r.gauss() * 1.5, 5);
  addStem(gN, pts, 0.07, 0.04, COL.stem, 5);
  addStem(gF, pts, 0.08, 0.05, COL.stem, 3);
  // feathery leaves
  for (let i = 0; i < 3; i++) {
    const a = r.range(0, TAU);
    const base = V3(0, r.range(5, 20), 0);
    addLeaf(gN, base, V3(Math.cos(a), 0.4, Math.sin(a)), r.range(4, 7), 1.0, COL.leaf, COL.leafD, 'feather');
  }
  const top = pts[pts.length - 1];
  gN.ellipsoid(top.x, top.y + 0.3, top.z, 0.6, 0.4, 0.6, 6, 4, [0.7, 0.55, 0.1]);
  if (gF) gF.ellipsoid(top.x, top.y + 0.3, top.z, 0.6, 0.4, 0.6, 4, 3, [0.7, 0.55, 0.1]);
  const pink = r() < 0.5 ? COL.cosmos : COL.cosmosB;
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU + r.gauss() * 0.08;
    const out = V3(Math.cos(a), 0.2, Math.sin(a)).normalize();
    const F = frame(out, V3(0, 1, 0));
    const base = V3(top.x + Math.cos(a) * 0.4, top.y + 0.2, top.z + Math.sin(a) * 0.4);
    addPetal(gN, base, F, r.range(2.8, 3.6), r.range(1.8, 2.4), 'cosmos', [pink[0] * 0.6, pink[1] * 0.6, pink[2] * 0.6], pink, { veins: 1, nu: 6, nv: 6 });
    if (gF) addPetal(gF, base, F, 3.2, 2.0, 'cosmos', pink, pink, { veins: 0, nu: 1, nv: 1 });
  }
  return h;
}

// Marigold: orange ruffled layered bloom.
function buildMarigold(gN, gF, r) {
  const h = r.range(30, 55);
  const lean = V3(r.gauss() * 0.2, 0, r.gauss() * 0.2);
  const pts = stemPts(V3(0, 0, 0), h, lean, r.gauss() * 1.0, 4);
  addStem(gN, pts, 0.08, 0.05, COL.stem, 5);
  addStem(gF, pts, 0.09, 0.06, COL.stem, 3);
  for (let i = 0; i < 3; i++) {
    const a = r.range(0, TAU);
    addLeaf(gN, V3(0, r.range(2, 10), 0), V3(Math.cos(a), 0.3, Math.sin(a)), r.range(3, 6), r.range(1.0, 1.8), COL.leaf, COL.leafD, 'feather');
  }
  const top = pts[pts.length - 1];
  // layered ruffled petals: 3 rings
  for (let ring = 0; ring < 3; ring++) {
    const n = 8 - ring * 2;
    const rr = 0.3 + ring * 0.35;
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + ring * 0.4 + r.gauss() * 0.1;
      const out = V3(Math.cos(a), 0.5 + ring * 0.3, Math.sin(a)).normalize();
      const F = frame(out, V3(0, 1, 0));
      const base = V3(top.x + Math.cos(a) * rr, top.y + 0.2 + ring * 0.2, top.z + Math.sin(a) * rr);
      addPetal(gN, base, F, r.range(1.6, 2.2) - ring * 0.3, r.range(1.2, 1.6), 'marigold', [0.6, 0.2, 0.02], COL.marigold, { veins: 0, nu: 4, nv: 2 });
      if (gF && ring === 0) addPetal(gF, base, F, 2.0, 1.4, 'marigold', COL.marigold, COL.marigoldB, { veins: 0, nu: 1, nv: 1 });
    }
  }
  if (gF) gF.ellipsoid(top.x, top.y + 0.5, top.z, 0.8, 0.6, 0.8, 4, 3, COL.marigold);
  return h;
}

// Red clover head: a pink ball of tiny florets.
function buildClover(gN, gF, r) {
  const h = r.range(20, 40);
  const lean = V3(r.gauss() * 0.2, 0, r.gauss() * 0.2);
  const pts = stemPts(V3(0, 0, 0), h, lean, r.gauss() * 0.8, 4);
  addStem(gN, pts, 0.06, 0.04, COL.stem, 5);
  addStem(gF, pts, 0.07, 0.05, COL.stem, 3);
  for (let i = 0; i < 3; i++) {
    const a = r.range(0, TAU);
    addLeaf(gN, V3(0, r.range(1, 6), 0), V3(Math.cos(a), 0.2, Math.sin(a)), r.range(2, 4), r.range(0.8, 1.4), COL.leaf, COL.leafD, 'basal');
  }
  const top = pts[pts.length - 1];
  // ball of florets
  const R = r.range(1.0, 1.5);
  const n = 26;
  for (let i = 0; i < n; i++) {
    const a = r.range(0, TAU), b = Math.acos(r.range(-1, 1));
    const p = V3(top.x + Math.sin(b) * Math.cos(a) * R, top.y + Math.cos(b) * R * 0.8 + 0.5, top.z + Math.sin(b) * Math.sin(a) * R);
    const out = V3(p.x - top.x, p.y - top.y - 0.5, p.z - top.z).normalize();
    const F = frame(out, V3(0, 1, 0));
    addPetal(gN, p, F, 0.5, 0.2, 'lupin', COL.clover, [0.85, 0.4, 0.6], { veins: 0, nu: 2, nv: 1 });
  }
  if (gF) gF.ellipsoid(top.x, top.y + 0.5, top.z, R, R * 0.8, R, 5, 4, COL.clover);
  return h;
}

// White yarrow umbel: flat cluster of tiny white flowers.
function buildYarrow(gN, gF, r) {
  const h = r.range(40, 70);
  const lean = V3(r.gauss() * 0.15, 0, r.gauss() * 0.15);
  const pts = stemPts(V3(0, 0, 0), h, lean, r.gauss() * 1.0, 4);
  addStem(gN, pts, 0.07, 0.04, COL.stem, 5);
  addStem(gF, pts, 0.08, 0.05, COL.stem, 3);
  for (let i = 0; i < 3; i++) {
    const a = r.range(0, TAU);
    addLeaf(gN, V3(0, r.range(2, 12), 0), V3(Math.cos(a), 0.3, Math.sin(a)), r.range(3, 6), 1.0, COL.leaf, COL.leafD, 'feather');
  }
  const top = pts[pts.length - 1];
  // umbel: flat-topped cluster
  const n = 22;
  for (let i = 0; i < n; i++) {
    const a = r.range(0, TAU), rr = Math.sqrt(r()) * 2.2;
    const p = V3(top.x + Math.cos(a) * rr, top.y + 0.3 + r.range(0, 0.4), top.z + Math.sin(a) * rr);
    // tiny stem
    addStem(gN, [top, p], 0.02, 0.015, COL.stem, 3);
    // tiny white floret: 5 small petals
    for (let k = 0; k < 5; k++) {
      const ka = k / 5 * TAU;
      const out = V3(Math.cos(ka), 0.3, Math.sin(ka)).normalize();
      const F = frame(out, V3(0, 1, 0));
      addPetal(gN, p, F, 0.35, 0.16, 'daisy', COL.yarrow, COL.yarrow, { veins: 0, nu: 2, nv: 1 });
    }
  }
  if (gF) {
    gF.ellipsoid(top.x, top.y + 0.4, top.z, 2.2, 0.5, 2.2, 5, 3, COL.yarrow);
  }
  return h;
}

const SPECIES = [
  { name: 'poppy', build: buildPoppy, weight: 1.0, hMin: 38, hMax: 62 },
  { name: 'cornflower', build: buildCornflower, weight: 0.8, hMin: 30, hMax: 55 },
  { name: 'daisy', build: buildDaisy, weight: 1.4, hMin: 20, hMax: 45 },
  { name: 'buttercup', build: buildButtercup, weight: 1.0, hMin: 15, hMax: 35 },
  { name: 'lupin', build: buildLupin, weight: 0.5, hMin: 60, hMax: 90 },
  { name: 'cosmos', build: buildCosmos, weight: 0.6, hMin: 70, hMax: 95 },
  { name: 'marigold', build: buildMarigold, weight: 0.6, hMin: 30, hMax: 55 },
  { name: 'clover', build: buildClover, weight: 0.7, hMin: 20, hMax: 40 },
  { name: 'yarrow', build: buildYarrow, weight: 0.5, hMin: 40, hMax: 70 },
];

// ---------------------------------------------------------------- material
// One lit material for all flowers; per-vertex colour carries species and
// gradients. Petals get translucency and a soft sheen; stems/leaves are
// rougher. We encode "petal-ness" in the alpha channel of vertex colour:
// a = 1 for petals (translucent), 0 for stems/leaves. The shader reads vC.a.
function flowerMaterial() {
  return lit({
    side: THREE.DoubleSide,
    vert: `
      // wind sway by height, heads nod more
      vec3 wp = w.xyz;
      float hgt = clamp(wp.y / 90.0, 0.0, 1.0);
      vec3 sw = sway(M[3].xyz, hgt * hgt * 2.2);
      w.xyz += sw;
      // petals (vC.a>0.5) nod with the wind
      float petal = step(0.5, vC.a);
      w.xyz += vec3(sin(uTime*1.7 + M[3].x*0.3 + M[3].z*0.2), 0.0, cos(uTime*1.3 + M[3].z*0.25)) * petal * hgt * 0.35;
    `,
    vertHead: `
      float groundYApprox(vec2 xz){
        // cheap undulation matching layout.groundY's broad shape
        return sin(xz.x*0.012)*1.6 + cos(xz.y*0.010)*1.4 + sin((xz.x+xz.y)*0.006)*1.2;
      }
    `,
    fragHead: `
      // petal mask from vertex alpha
    `,
    frag: `
      float petal = step(0.5, vC.a);
      // petals: thin, translucent, glowing when back-lit
      s.trans = petal * 0.9;
      s.transCol = vec3(1.0, 0.85, 0.7);
      s.rough = mix(0.75, 0.45, petal);
      s.sheen = petal * 0.35 * s.alb;
      s.spec = mix(0.03, 0.08, petal);
      // buttercup gloss
      float glossy = step(0.6, s.alb.r) * step(s.alb.g, 0.7) * step(0.02, s.alb.g) * step(s.alb.g, 0.7) * petal;
      s.coat = glossy * 0.5;
      // fine veins on petals via noise
      float vein = tex(vUv * vec2(6.0, 2.0) + vW.xz * 0.05).g;
      s.alb *= 1.0 - petal * 0.15 * smooth(0.4, 0.6, vein);
      // subtle AO at the base of petals
      s.ao *= mix(1.0, 0.7 + 0.3 * vUv.x, petal);
    `,
    cutHead: '',
    cut: '',
  });
}

// ---------------------------------------------------------------- placement
// Choose a species for a spot based on drifts (noise) and location.
function pickSpecies(x, z, r) {
  // drifts: low-frequency noise biases species
  const d = fbm2(x * 0.010 + 3.7, z * 0.010 + 1.2);
  const d2 = fbm2(x * 0.021 + 9.1, z * 0.021 + 4.4);
  // weights per species
  const w = SPECIES.map((sp, i) => {
    let wt = sp.weight;
    // poppies dominate in some drifts
    if (sp.name === 'poppy') wt *= 0.4 + 2.2 * smooth(0.35, 0.65, d);
    if (sp.name === 'cornflower') wt *= 0.4 + 2.0 * smooth(0.4, 0.7, d2);
    if (sp.name === 'daisy') wt *= 0.6 + 1.4 * smooth(0.3, 0.6, 1 - d);
    if (sp.name === 'buttercup') wt *= 0.5 + 1.5 * smooth(0.45, 0.7, d2);
    if (sp.name === 'lupin') wt *= 0.3 + 1.8 * smooth(0.5, 0.75, d);
    if (sp.name === 'cosmos') wt *= 0.3 + 1.8 * smooth(0.45, 0.7, 1 - d2);
    if (sp.name === 'marigold') wt *= 0.4 + 1.6 * smooth(0.4, 0.65, d);
    if (sp.name === 'clover') wt *= 0.5 + 1.4 * smooth(0.35, 0.6, d2);
    if (sp.name === 'yarrow') wt *= 0.4 + 1.5 * smooth(0.5, 0.75, 1 - d);
    return wt;
  });
  let sum = 0; for (const wt of w) sum += wt;
  let u = r() * sum;
  for (let i = 0; i < w.length; i++) { u -= w[i]; if (u <= 0) return i; }
  return w.length - 1;
}

// Check a spot is legal: not too close to the camera path, not inside the
// sunflower hover corridor, height limits near the path and the sunflower.
function spotOK(x, z, h) {
  const pn = pathNear(x, z);
  if (pn.d < 6) return false; // nothing within 6 cm of the path
  // when the path is above 90 cm, keep flowers below 90 within 45 cm
  if (pn.y > 90 && pn.d < 45 && h > 90) return false;
  // nothing taller than 80 within 60 cm of the sunflower
  const dSF = Math.hypot(x - SF.c.x, z - SF.c.z);
  if (dSF < 60 && h > 80) return false;
  // nothing between hover point and the disc
  const hover = _v.copy(SF.c).addScaledVector(SF.n, 26);
  // segment from hover to SF.c in xz
  const ax = hover.x, az = hover.z, bx = SF.c.x, bz = SF.c.z;
  const abx = bx - ax, abz = bz - az;
  const t = clamp(((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz));
  const cx = ax + abx * t, cz = az + abz * t;
  if (Math.hypot(x - cx, z - cz) < 8) return false;
  return true;
}

// No petal, leaf or bud may pass through her head: measure the real plant, as
// it stands, against every point of the flight.
function clears(m, geo) {
  const e = m.elements;
  if (pathNear(e[12], e[14]).d > 24) return true;
  const { pos, DT, T0 } = _tables, p = geo.attributes.position, near = [];
  for (let i = Math.round((7.7 - T0) / DT); i < (37.4 - T0) / DT; i++)
    if (Math.hypot(pos[i * 3] - e[12], pos[i * 3 + 2] - e[14]) < 28) near.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  for (let k = 0; k < p.count; k += 2) {
    _v.fromBufferAttribute(p, k).applyMatrix4(m);
    for (let i = 0; i < near.length; i += 3) {
      const x = near[i] - _v.x, y = near[i + 1] - _v.y, z = near[i + 2] - _v.z;
      if (x * x + y * y + z * z < 2.6 * 2.6) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------- builder
export async function buildWildflowers(ctx) {
  const group = new THREE.Group();
  group.name = 'wildflowers';
  const over = new THREE.Group();
  over.name = 'wildflowers-over';

  // Build near and far geometry per species.
  const speciesGeo = [];
  for (let si = 0; si < SPECIES.length; si++) {
    const sp = SPECIES[si];
    const gN = new Geo();
    const gF = new Geo();
    // build 3 variants per species for variety, merged into one geometry each
    const r = rng(1000 + si * 77);
    for (let v = 0; v < 3; v++) {
      sp.build(gN, gF, r);
    }
    const geoN = gN.build();
    const geoF = gF.build();
    speciesGeo.push({ sp, geoN, geoF });
    await ctx.breathe();
  }

  const mat = flowerMaterial();

  // Place instances. We collect items per species, then build InstancedMeshes.
  // Near and far meshes share the same instance list; Culler swaps by distance.
  const itemsBySpecies = SPECIES.map(() => []);

  // --- main field: x 40..480, z -1340..-870
  // Density higher within 220 cm of the path and around the sunflower.
  const rField = rng(4242);
  const FIELD = { x0: 40, x1: 480, z0: -1340, z1: -870 };
  // We place on a jittered grid for even coverage, then thin by density.
  const step = 7; // cm grid
  let count = 0;
  for (let x = FIELD.x0; x < FIELD.x1; x += step) {
    for (let z = FIELD.z0; z < FIELD.z1; z += step) {
      const jx = x + rField.range(-step * 0.5, step * 0.5);
      const jz = z + rField.range(-step * 0.5, step * 0.5);
      // density: base + boost near path + boost near sunflower
      const pn = pathNear(jx, jz);
      const dSF = Math.hypot(jx - SF.c.x, jz - SF.c.z);
      let dens = 0.35;
      dens += 0.65 * smooth(260, 60, pn.d);
      dens += 0.5 * smooth(260, 40, dSF);
      // drifts: species patches
      const drift = fbm2(jx * 0.008 + 5.5, jz * 0.008 + 2.2);
      dens *= 0.5 + 0.9 * drift;
      if (rField() > dens) continue;
      const si = pickSpecies(jx, jz, rField);
      const sp = SPECIES[si];
      const h = sp.hMin + rField() * (sp.hMax - sp.hMin);
      if (!spotOK(jx, jz, h)) continue;
      const gy = groundY(jx, jz);
      // tilt towards the sun with scatter
      const tiltX = SUN.x * 0.12 + rField.gauss() * 0.10;
      const tiltZ = SUN.z * 0.12 + rField.gauss() * 0.10;
      const ry = rField.range(0, TAU);
      const s = 0.75 + rField() * 0.5; // size ±25%
      const m = at(jx, gy, jz, ry, tiltZ, tiltX, s, s, s);
      const seed = [rField(), rField(), rField(), rField()];
      itemsBySpecies[si].push({ m, seed });
      count++;
    }
    await ctx.breathe();
  }

  // --- singles along the outbound path from z=-90 on
  // pathNear gives us the path; we sample along it by scanning z.
  const rPath = rng(777);
  for (let z = -90; z > -900; z -= 3) {
    // find path x at this z by scanning (pathNear returns d,y,t; we want the
    // path centre). We approximate by scanning x for minimal d.
    // Cheaper: sample a few x and pick the best.
    let bestX = 0, bestD = 1e9, bestY = 0;
    for (let x = -40; x < 120; x += 4) {
      const pn = pathNear(x, z);
      if (pn.d < bestD) { bestD = pn.d; bestX = x; bestY = pn.y; }
    }
    if (bestD > 200) continue;
    // place a few flowers beside the path
    const side = rPath() < 0.5 ? -1 : 1;
    const off = rPath.range(8, 40);
    const px = bestX + side * off + rPath.gauss() * 6;
    const pz = z + rPath.gauss() * 4;
    const si = pickSpecies(px, pz, rPath);
    const sp = SPECIES[si];
    // mostly low daisies and buttercups, some poppies/cornflowers 25-60
    let h;
    const roll = rPath();
    if (roll < 0.4) h = rPath.range(15, 35);
    else if (roll < 0.7) h = rPath.range(25, 60);
    else h = sp.hMin + rPath() * (sp.hMax - sp.hMin);
    if (!spotOK(px, pz, h)) continue;
    const gy = groundY(px, pz);
    const ry = rPath.range(0, TAU);
    const s = 0.75 + rPath() * 0.5;
    const m = at(px, gy, pz, ry, rPath.gauss() * 0.1, rPath.gauss() * 0.1, s, s, s);
    itemsBySpecies[si].push({ m, seed: [rPath(), rPath(), rPath(), rPath()] });
  }

  // --- both sides of the return path (t 31-36): the return path is roughly
  // the same corridor flown back; pathNear covers it. We already densify near
  // the path in the field pass, so add a few extra singles along the whole
  // path for the return leg.
  for (let z = -900; z > -1340; z -= 4) {
    let bestX = 0, bestD = 1e9;
    for (let x = -60; x < 200; x += 5) {
      const pn = pathNear(x, z);
      if (pn.d < bestD) { bestD = pn.d; bestX = x; }
    }
    if (bestD > 260) continue;
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -1 : 1;
      const off = rPath.range(10, 50);
      const px = bestX + side * off + rPath.gauss() * 8;
      const pz = z + rPath.gauss() * 5;
      if (px < FIELD.x0 || px > FIELD.x1 || pz < FIELD.z0 || pz > FIELD.z1) continue;
      const si = pickSpecies(px, pz, rPath);
      const sp = SPECIES[si];
      const h = sp.hMin + rPath() * (sp.hMax - sp.hMin);
      if (!spotOK(px, pz, h)) continue;
      const gy = groundY(px, pz);
      const s = 0.75 + rPath() * 0.5;
      const m = at(px, gy, pz, rPath.range(0, TAU), rPath.gauss() * 0.1, rPath.gauss() * 0.1, s, s, s);
      itemsBySpecies[si].push({ m, seed: [rPath(), rPath(), rPath(), rPath()] });
    }
  }

  // Build InstancedMeshes and Culler entries.
  const cullerEntries = [];
  const meshes = [];
  for (let si = 0; si < SPECIES.length; si++) {
    const { geoN, geoF } = speciesGeo[si];
    const all = itemsBySpecies[si], items = all.filter(({ m }) => clears(m, geoN));
    if (items.length === 0) continue;
    const near = instances(geoN, mat, items);
    const far = instances(geoF, mat, items);
    near.name = 'flowers-' + SPECIES[si].name + '-near';
    far.name = 'flowers-' + SPECIES[si].name + '-far';
    casts(near); // near-level flowers cast shadows
    group.add(near);
    group.add(far);
    meshes.push(near, far);
    cullerEntries.push({ near, far, swap: 100, max: 900 });
  }

  const culler = new Culler(cullerEntries);

  // Update: nothing per-frame except culling (wind is in the shader).
  function cull(camera) {
    culler.see(camera, 0.02);
  }

  return {
    group,
    over,
    from: 7.5,
    to: 39.6,
    cull,
  };
}
