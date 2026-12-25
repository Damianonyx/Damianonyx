// Geometry builders: gears, bridges, numerals, ropes, stones.
import * as THREE from '../vendor/three.module.min.js';
import { toCreasedNormals, mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { TAU, rng } from './util.js';

const polar = (r, a) => new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);

/** Extrudes a shape, centres it in z and gives it machined edges. */
export function extrude(shape, depth, bevel = 0.015, { crease = 0.62, segs = 2, curve = 12 } = {}) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: segs,
    curveSegments: curve,
  });
  g.translate(0, 0, -depth / 2 + bevel);
  return toCreasedNormals(g, crease);
}

/** Outline of an external gear. Tooth 0 is centred on angle 0. */
function toothOutline(N, m, target = new THREE.Shape()) {
  const rp = (N * m) / 2, ro = rp + 0.92 * m, rr = rp - 1.18 * m;
  const st = TAU / N;
  const prof = [
    [rr, -0.33], [rr + 0.35 * m, -0.268], [rp - 0.2 * m, -0.245], [rp + 0.35 * m, -0.195], [ro - 0.08 * m, -0.115],
    [ro, -0.08], [ro, 0.08],
    [ro - 0.08 * m, 0.115], [rp + 0.35 * m, 0.195], [rp - 0.2 * m, 0.245], [rr + 0.35 * m, 0.268], [rr, 0.33],
  ];
  const pts = [];
  for (let i = 0; i < N; i++) for (const [r, f] of prof) pts.push(polar(r, (i + f) * st));
  target.setFromPoints(pts);
  return target;
}

function circlePath(x, y, r) {
  const p = new THREE.Path();
  p.absarc(x, y, r, 0, TAU, true);
  return p;
}

/** Window between two spokes, with filleted corners and optional sweep. */
function spokeWindow(r0, r1, a0, a1, half0, half1, twist) {
  const n = 9;
  const pts = [];
  const f0 = half0 / r0, f1 = half1 / r1;
  const edge = (k, side) => {
    const r = r0 + (r1 - r0) * k;
    const a = side < 0 ? a0 + (f0 + (f1 - f0) * k) : a1 - (f0 + (f1 - f0) * k);
    return polar(r, a + twist * Math.sin(k * Math.PI * 0.5));
  };
  const inset = 0.12;
  for (let i = 0; i <= n; i++) pts.push(edge(inset + (1 - 2 * inset) * (i / n), -1));
  for (let i = 1; i < n; i++) {
    const k = i / n;
    const a = a0 + f1 * 1.6 + (a1 - a0 - 3.2 * f1) * k + twist;
    pts.push(polar(r1, a));
  }
  for (let i = n; i >= 0; i--) pts.push(edge(inset + (1 - 2 * inset) * (i / n), 1));
  for (let i = n - 1; i > 0; i--) {
    const k = i / n;
    const a = a0 + f0 * 1.5 + (a1 - a0 - 3 * f0) * k;
    pts.push(polar(r0, a));
  }
  return new THREE.Path().setFromPoints(pts);
}

/**
 * A wheel with real teeth. `m` is the module, so two wheels of equal module
 * mesh when their centres are (N1+N2)*m/2 apart.
 */
export function gear({ N, m, depth = 0.1, spokes = 5, twist = 0, hub = 0.2, rim = 0.16, holes = 0, bevel, arm = 0.055, bore = 0.05 }) {
  const rp = (N * m) / 2;
  const s = toothOutline(N, m);
  const rIn = rp - 1.18 * m - rim * rp;
  const rHub = hub * rp;
  if (spokes > 0 && rIn > rHub * 1.3) {
    for (let i = 0; i < spokes; i++) {
      const a0 = (i / spokes) * TAU, a1 = ((i + 1) / spokes) * TAU;
      s.holes.push(spokeWindow(rHub, rIn, a0, a1, arm * rp * 1.25, arm * rp * 0.85, twist));
    }
  }
  if (holes > 0) {
    const r = (rHub + rIn) / 2;
    const hr = Math.min((rIn - rHub) * 0.42, (Math.PI * r) / holes * 0.72);
    for (let i = 0; i < holes; i++) {
      const a = ((i + 0.5) / holes) * TAU;
      s.holes.push(circlePath(Math.cos(a) * r, Math.sin(a) * r, hr));
    }
  }
  if (bore > 0) s.holes.push(circlePath(0, 0, bore * rp));
  return extrude(s, depth, bevel ?? Math.min(0.016, m * 0.22), { curve: 10 });
}

/** Ring gear: external teeth, wide bore, optional internal lobes. */
export function ringGear({ N, m, depth, inner, lobes = 0, lobe = 0.1, ports = 0, bevel }) {
  const s = toothOutline(N, m);
  const p = new THREE.Path();
  const pts = [];
  const n = Math.max(96, lobes * 14);
  for (let i = 0; i < n; i++) {
    const a = -(i / n) * TAU;
    const k = lobes ? Math.pow(Math.abs(Math.cos((a * lobes) / 2)), 0.7) : 0;
    pts.push(polar(inner + k * lobe * inner, a));
  }
  p.setFromPoints(pts);
  s.holes.push(p);
  const rp = (N * m) / 2 - 1.18 * m;
  if (ports) {
    const r = (inner * (1 + lobe) + rp) / 2;
    const hr = Math.min((rp - inner * (1 + lobe)) * 0.3, ((Math.PI * r) / ports) * 0.62);
    for (let i = 0; i < ports; i++) {
      const a = ((i + 0.5) / ports) * TAU;
      s.holes.push(circlePath(Math.cos(a) * r, Math.sin(a) * r, hr));
    }
  }
  return extrude(s, depth, bevel ?? m * 0.18, { curve: 10 });
}

/** Re-wraps a wheel's uv so engraving runs around it instead of across it. */
export function polarUV(g, around, across) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i += 3) {
    const a = [0, 1, 2].map((k) => Math.atan2(p.getY(i + k), p.getX(i + k)) / TAU);
    for (let k = 0; k < 3; k++) {
      let u = a[k];
      if (u - a[0] > 0.5) u -= 1;
      if (u - a[0] < -0.5) u += 1;
      uv[(i + k) * 2] = u * around;
      uv[(i + k) * 2 + 1] = Math.hypot(p.getX(i + k), p.getY(i + k)) * across + p.getZ(i + k) * across;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Lever escapement wheel: fifteen raked club teeth. */
export function escapeWheel(r, depth) {
  const N = 15, st = TAU / N, pts = [];
  for (let i = 0; i < N; i++) {
    const a = i * st;
    pts.push(polar(r * 0.74, a), polar(r * 0.8, a + st * 0.16), polar(r * 0.97, a + st * 0.42), polar(r * 1.0, a + st * 0.52));
    pts.push(polar(r * 0.95, a + st * 0.62), polar(r * 0.8, a + st * 0.5), polar(r * 0.74, a + st * 0.62));
  }
  const s = new THREE.Shape(pts);
  for (let i = 0; i < 4; i++) s.holes.push(spokeWindow(r * 0.2, r * 0.6, (i / 4) * TAU, ((i + 1) / 4) * TAU, r * 0.05, r * 0.04, 0));
  return extrude(s, depth, 0.008);
}

/** Finger bridge: a waisted bar from an anchor to a pivot. */
export function bridgeGeometry(ax, ay, ar, px, py, pr, depth, bow = 0.22) {
  const dx = px - ax, dy = py - ay, L = Math.hypot(dx, dy);
  const a = Math.atan2(dy, dx);
  const s = new THREE.Shape();
  const waist = Math.min(ar, pr) * 0.52;
  s.absarc(0, 0, ar, 0.9, TAU - 0.9, false);
  s.quadraticCurveTo(L * 0.45, -waist + bow * L * 0.3, L - pr * 0.62, -pr * 0.78);
  s.absarc(L, 0, pr, -2.25, 2.25, false);
  s.quadraticCurveTo(L * 0.45, waist + bow * L * 0.3, Math.cos(0.9) * ar, Math.sin(0.9) * ar);
  const g = extrude(s, depth, 0.022, { curve: 28 });
  g.rotateZ(a);
  g.translate(ax, ay, 0);
  return g;
}

/** Annular sector plate, chamfered, with its uv running around and across. */
export function sectorPlate(r0, r1, a0, a1, depth, gap = 0.012, bevel = 0.014) {
  const s = new THREE.Shape();
  const g0 = gap / r0, g1 = gap / r1;
  const n = 14;
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(polar(r1, a0 + g1 + (a1 - a0 - 2 * g1) * (i / n)));
  for (let i = n; i >= 0; i--) pts.push(polar(r0, a0 + g0 + (a1 - a0 - 2 * g0) * (i / n)));
  s.setFromPoints(pts);
  return extrude(s, depth, bevel);
}

/** Flat annular sector subdivided finely, polar uv: for enamel panels. */
export function enamelPanel(r0, r1, a0, a1, z, inset = 0.05, repU = 2, repV = 3) {
  const nu = 20, nv = 6;
  const pos = [], uv = [], nor = [], idx = [];
  for (let j = 0; j <= nv; j++) {
    const r = r0 + inset + (r1 - r0 - 2 * inset) * (j / nv);
    const ia = inset / r;
    for (let i = 0; i <= nu; i++) {
      const a = a0 + ia + (a1 - a0 - 2 * ia) * (i / nu);
      const ex = Math.min(i / nu, 1 - i / nu, j / nv, 1 - j / nv) * 2;
      pos.push(Math.cos(a) * r, Math.sin(a) * r, z + 0.012 * (1 - Math.pow(1 - Math.min(1, ex * 4), 2)));
      nor.push(0, 0, 1);
      uv.push((i / nu) * repU, (j / nv) * repV);
      if (i < nu && j < nv) {
        const k = j * (nu + 1) + i;
        idx.push(k, k + nu + 1, k + 1, k + 1, k + nu + 1, k + nu + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  // panel is built counter-clockwise from above when a1 > a0
  return g;
}

/** Surface of revolution about z from [radius, z] pairs; uv.x repeats around. */
export function lathe(profile, segs = 256, repU = 1) {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), segs);
  g.rotateX(Math.PI / 2);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * repU);
  return g;
}

/** Smooth closed-ish profile through points, for lathes. */
export function smoothProfile(pts, n = 60) {
  const c = new THREE.CatmullRomCurve3(pts.map(([r, z]) => new THREE.Vector3(r, z, 0)), false, 'catmullrom', 0.35);
  return c.getPoints(n).map((p) => [p.x, p.y]);
}

/** Twisted rope or fluted band: a torus whose tube radius ripples. */
export function ropeRing(R, r, { strands = 3, turns = 90, amp = 0.22, segs = 1080, tube = 14, squash = 1 } = {}) {
  const g = new THREE.TorusGeometry(R, r, tube, segs);
  const p = g.attributes.position;
  const v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const a = Math.atan2(v.y, v.x);
    c.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    const rad = Math.hypot(v.x, v.y) - R;
    const b = Math.atan2(v.z, rad);
    const k = 1 + amp * (Math.abs(Math.sin((strands * b + turns * a) / 2)) * 2 - 1.25);
    v.sub(c).multiplyScalar(k);
    v.z *= squash;
    v.add(c);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  // close the seams computeVertexNormals leaves on a torus
  const nr = g.attributes.normal, w = segs + 1;
  for (let j = 0; j <= tube; j++) {
    const a = j * w, b = a + segs;
    nr.setXYZ(b, nr.getX(a), nr.getY(a), nr.getZ(a));
  }
  for (let i = 0; i < w; i++) {
    const a = i, b = tube * w + i;
    nr.setXYZ(b, nr.getX(a), nr.getY(a), nr.getZ(a));
  }
  return g;
}

/** Coin edge: straight flutes across the band. */
export function coinEdge(R, w, flutes, depth = 0.05) {
  const segs = flutes * 6;
  const rows = [
    [-w / 2, -0.09, 0], [-w / 2 + 0.03, -0.01, 0.2], [-w / 2 + 0.07, 0, 1], [w / 2 - 0.07, 0, 1], [w / 2 - 0.03, -0.01, 0.2], [w / 2, -0.09, 0],
  ];
  const pos = [], uv = [], idx = [];
  rows.forEach(([z, dr, k], j) => {
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU;
      const f = -depth * k * Math.pow(Math.abs(Math.sin((a * flutes) / 2)), 2.2);
      pos.push(Math.cos(a) * (R + dr + f), Math.sin(a) * (R + dr + f), z);
      uv.push((i / segs) * 40, j / 5);
      if (i < segs && j < rows.length - 1) {
        const q = j * (segs + 1) + i;
        idx.push(q, q + 1, q + segs + 1, q + 1, q + segs + 2, q + segs + 1);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Round brilliant cut, table facing +z, unit girdle radius. */
export function brilliant() {
  const n = 8;
  const ring = (r, z, off, k = n) => Array.from({ length: k }, (_, i) => {
    const a = ((i + off) / k) * TAU;
    return [Math.cos(a) * r, Math.sin(a) * r, z];
  });
  const table = ring(0.56, 0.36, 0), star = ring(0.8, 0.22, 0.5), gird = ring(1, 0.02, 0, 16), low = ring(1, -0.04, 0, 16);
  const pav = ring(0.52, -0.42, 0.5), cul = [0, 0, -0.78], top = [0, 0, 0.36];
  const tri = [];
  const add = (...v) => tri.push(...v.flat());
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = i * 2, b = (a + 1) % 16, c = (a + 2) % 16;
    add(top, table[i], table[j]);
    add(table[i], star[i], table[j]);
    const prev = star[(i + n - 1) % n];
    add(table[i], prev, gird[a]);
    add(table[i], gird[a], star[i]);
    add(star[i], gird[a], gird[b]);
    add(star[i], gird[b], gird[c]);
    for (const q of [[a, b], [b, c]]) {
      add(gird[q[0]], low[q[0]], gird[q[1]]);
      add(gird[q[1]], low[q[0]], low[q[1]]);
    }
    add(low[a], pav[i], low[b]);
    add(low[b], pav[i], low[c]);
    add(low[a], pav[(i + n - 1) % n], pav[i]);
    add(pav[i], cul, pav[j]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3));
  g.computeVertexNormals();
  const uv = new Float32Array((tri.length / 3) * 2);
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/* ---------- Roman numerals, cut from serifed strokes ---------- */

const quad = (pts) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
const H = 1; // cap height
const T = 0.17; // thick stroke
const t = 0.065; // thin stroke
const S = 0.055; // serif height

function glyph(ch) {
  if (ch === 'I') {
    const w = T + 0.2;
    return {
      w,
      shapes: [quad([[0, 0], [w, 0], [w, S], [w / 2 + T / 2, S + 0.05], [w / 2 + T / 2, H - S - 0.05], [w, H - S], [w, H], [0, H], [0, H - S], [w / 2 - T / 2, H - S - 0.05], [w / 2 - T / 2, S + 0.05], [0, S]])],
    };
  }
  if (ch === 'V') {
    const w = 0.78, c = 0.42;
    return {
      w,
      shapes: [
        quad([[0.03, H - S], [0.03, H], [0.36, H], [0.36, H - S], [0.29, H - S - 0.01], [c + 0.055, 0.2], [c + 0.21, H - S - 0.01], [0.53, H - S], [0.53, H], [0.78, H], [0.78, H - S], [c + 0.21 + t + 0.02, H - S - 0.01], [c + 0.03, 0], [c - 0.05, 0], [0.1, H - S - 0.01]]),
      ],
    };
  }
  // X: a thick and a thin stroke crossing, each with its own serifs
  const w = 0.84, k = S + 0.005;
  return {
    w,
    shapes: [
      quad([[0.0, H], [0.0, H - S], [0.07, H - k], [0.565, k], [0.48, S], [0.48, 0], [w, 0], [w, S], [0.77, k], [0.275, H - k], [0.36, H - S], [0.36, H]]),
      quad([[0.02, 0], [0.32, 0], [0.32, S], [0.215, k], [0.735, H - k], [0.82, H - S], [0.82, H], [0.52, H], [0.52, H - S], [0.635, H - k], [0.115, k], [0.02, S]]),
    ],
  };
}

export const ROMAN = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];

/** Numeral extruded and centred on the origin, `size` tall, at most `maxW` wide. */
export function numeral(str, size, maxW, depth) {
  const parts = [];
  let x = 0;
  for (const ch of str) {
    const { w, shapes } = glyph(ch);
    for (const s of shapes) {
      const g = extrude(s, depth / size, 0.02, { crease: 0.4, segs: 3 });
      g.translate(x, -0.5, 0);
      parts.push(g);
    }
    x += w + 0.045;
  }
  x -= 0.045;
  const g = mergeGeometries(parts);
  const sx = Math.min(size, maxW / x);
  g.translate(-x / 2, 0, 0);
  g.scale(sx, size, size);
  g.computeVertexNormals();
  return toCreasedNormals(g, 0.5);
}

/** Lumpy little ice boulder. */
export function boulder(seed, detail = 1) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const r = rng(seed);
  const k = Array.from({ length: 5 }, () => [r.range(-1, 1), r.range(-1, 1), r.range(-1, 1), r.range(0.12, 0.3)]);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let d = 1;
    for (const [x, y, z, a] of k) d += a * Math.sin((v.x * x + v.y * y + v.z * z) * 4.2 + x * 9);
    v.multiplyScalar(d);
    p.setXYZ(i, v.x * 1.15, v.y * 0.9, v.z * 0.8);
  }
  g.computeVertexNormals();
  return g;
}
