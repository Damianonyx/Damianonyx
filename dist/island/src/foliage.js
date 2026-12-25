// Everything that grows. Palm fronds carry real leaflets; other plants are cut
// from the painted atlas. One material moves them all in the same wind.
import * as THREE from 'three';
import { Geo, V, at } from './geo.js';
import { CELL, cellUv } from './textures.js';
import { lit } from './shared.js';
import { rng, lerp, clamp, TAU } from './util.js';

export const WIND_VERT = /* glsl */ `
  vec3 root = M[3].xyz; float gs = gust(root.xz), W = uWind*(.5 + 1.0*gs);
  float ph = uTime*(1.0+1.5*uWind) + seed.x*6.283 + root.x*.15;
  vec3 dir = vec3(uWindDir.x, 0., uWindDir.y);
  float tr = aWind.z*aWind.z, sway = tr*(W*W*1.15 + W*.13*sin(ph) + W*W*.25*sin(ph*2.1));
  w.xyz += dir*sway; w.y -= sway*sway*.045;
  float lf = aWind.x*aWind.x, p2 = ph*1.7 + aWind.y*6.283;
  vec3 push = dir*W*W*1.05 + vec3(sin(p2), 0., cos(p2*1.13))*W*.13;
  push.y = sin(p2*1.3)*W*.17 - W*W*.22;
  w.xyz += lf*push + n*aWind.x*sin(uTime*(13.+8.*aWind.y) + aWind.y*40. + position.x*3.)*W*W*.07;`;

export function foliageMaterial(atlas, { flip = true, trans = 0.75, a2c = true } = {}) {
  const cutHead = 'uniform sampler2D uAtlas;';
  return lit({
    uniforms: { uAtlas: { value: atlas } }, side: THREE.DoubleSide, a2c,
    vertHead: 'attribute vec3 aWind;', vert: WIND_VERT + ' vC.rgb *= mix(vec3(.80,.86,.72), vec3(1.18,1.10,.98), seed.y);',
    fragHead: cutHead,
    frag: /* glsl */ `
      ${flip ? '' : 's.n = normalize(vN);'}
      if (vUv.x > 1.5) { // bark: uv in metres
        vec2 b = vUv - 2.; vec4 q = texture2D(uNoise, b*vec2(.55,.9)), q2 = texture2D(uNoise, b*vec2(.9,3.7)+.3);
        float ring = smoothstep(0.,.3,fract(b.x*5.5 + q.r*.5))*.55+.45;
        s.alb = vC.rgb*(.45 + .55*q.r + .5*q2.a)*mix(1., ring, vC.a); s.rough = .92; s.trans = 0.; s.ao = 1.;
        s.n = normalize(s.n + vec3(q2.a-.5, (ring-.7)*.5, q2.r-.5)*.8);
      } else {
        vec4 t = texture2D(uAtlas, vUv);
        vec2 dx = dFdx(vUv*2048.), dy = dFdy(vUv*2048.); float lod = max(0., .5*log2(max(dot(dx,dx),dot(dy,dy))));
        float a = t.a*(1. + min(lod,5.)*.17);
        s.a = clamp((a-.45)/max(fwidth(a),.02)+.5, 0., 1.); if (s.a < .05) discard;
        s.alb = t.rgb*vC.rgb; s.ao = vC.a; s.trans = ${trans.toFixed(2)}; s.rough = .5; s.spec = .028;
      }`,
    cutHead, cut: 'if (vUv.x < 1.5 && texture2D(uAtlas, vUv).a < .45) discard;',
  });
}

const UP = V(0, 1, 0);
const bark = (geo, pts, radius, seg, c, rings, wind) => {
  const from = geo.count;
  geo.tube(pts, radius, seg, [c[0], c[1], c[2], rings], wind);
  for (let k = from; k < geo.count; k++) {
    geo.uv[k * 2] += 2;
    geo.uv[k * 2 + 1] += 2;
  }
};

/* ---------- coconut palm ---------- */
export function palm(seed, { height = 9, lean = 2.4, fronds = 15, leaflets = 34, sides = 8, length = 4 } = {}) {
  const r = rng(seed), g = new Geo(), pts = [], flex = 1.75;
  for (let i = 0; i <= 9; i++) {
    const k = i / 9;
    pts.push(V(lean * k * k * (1.6 - 0.6 * k), -0.6 + (height + 0.6) * k, 0.25 * Math.sin(k * 3 + seed)));
  }
  bark(g, pts, (k) => 0.13 + 0.2 * Math.pow(1 - k, 5) + 0.05 * (1 - k), sides, [0.43, 0.36, 0.28], 1, (k) => [0, 0, flex * k]);
  const top = pts.at(-1), T = V(0, 0, 0), S = V(0, 0, 0), N = V(0, 0, 0), dir = V(0, 0, 0), p = V(0, 0, 0);
  for (let f = 0; f < fronds; f++) {
    const age = f / (fronds - 1), yaw = f * 2.39996 + r.range(-0.2, 0.2), L = length * r.range(0.85, 1.12) * (1 - 0.25 * (1 - age) ** 3);
    let up = lerp(1.25, -0.35, Math.pow(age, 0.9)) + r.range(-0.1, 0.1);
    const bend = r.range(1.1, 1.6) * lerp(0.75, 1, age), rows = [], M = 12, rhythm = r(), twist = r.range(-0.35, 0.35);
    p.copy(top);
    const cx = Math.cos(yaw), cz = Math.sin(yaw);
    S.set(-cz, 0, cx);
    for (let i = 0; i <= M; i++) {
      const k = i / M, a = up - bend * Math.pow(k, 1.35);
      T.set(cx * Math.cos(a), Math.sin(a), cz * Math.cos(a));
      if (i) p.addScaledVector(T, L / M);
      rows.push({ p: p.clone(), t: T.clone(), k });
    }
    const old = smoothAge(age), tint = [lerp(0.92, 1.3, old), lerp(1.1, 0.95, old), lerp(0.8, 0.5, old)];
    // rachis
    const c = [tint[0] * 1.3, tint[1] * 1.25, tint[2]];
    let prev = null;
    for (const q of rows) {
      N.crossVectors(S, q.t).normalize();
      if (N.y < 0) N.negate();
      const w = 0.045 * (1 - q.k * 0.8), wind = [1.55 * q.k, rhythm, flex];
      const a = g.vert(q.p.clone().addScaledVector(S, w), N, ...cellUv(CELL.stripe, 0.5, 0.1), [...c, 0.9], wind);
      const b = g.vert(q.p.clone().addScaledVector(S, -w), N, ...cellUv(CELL.stripe, 0.54, 0.9), [...c, 0.9], wind);
      if (prev) g.quad(prev[0], prev[1], b, a);
      prev = [a, b];
    }
    for (let i = 0; i < leaflets; i++) {
      const k = lerp(0.1, 0.985, (i + 0.5) / leaflets), x = k * M, j = Math.min(M - 1, Math.floor(x)), q = rows[j], q1 = rows[j + 1];
      const base = q.p.clone().lerp(q1.p, x - j), t = q.t.clone().lerp(q1.t, x - j).normalize();
      N.crossVectors(S, t).normalize();
      if (N.y < 0) N.negate();
      const len = 0.98 * (length / 4) * Math.pow(Math.sin(Math.PI * (0.16 + 0.8 * k)), 0.7) * r.range(0.9, 1.08), wide = (34 / leaflets) * 0.047;
      for (const s of [-1, 1]) {
        const beta = lerp(1.25, 0.42, k) + r.range(-0.08, 0.08);
        dir.copy(t).multiplyScalar(Math.cos(beta)).addScaledVector(S, s * Math.sin(beta)).addScaledVector(N, 0.22 + s * twist * 0.5).normalize();
        const mid = base.clone().addScaledVector(dir, len * 0.42);
        const tip = base.clone().addScaledVector(dir, len * 0.92).addScaledVector(UP, -len * lerp(0.34, 0.2, k));
        const n = N.clone().multiplyScalar(0.8).addScaledVector(S, s * -0.35).add(base.clone().sub(top).multiplyScalar(0.1)).normalize();
        const e = V(0, 0, 0).crossVectors(dir, n).normalize().multiplyScalar(wide), wind = [1.55 * k, rhythm, flex], tw = [1.55 * k + 0.32, rhythm + 0.03 * i, flex];
        const ao = lerp(0.55, 1, clamp(k * 1.6)), br = r.range(0.86, 1.12), cc = [tint[0] * br, tint[1] * br, tint[2] * br, ao];
        const a = g.vert(base, n, ...cellUv(CELL.stripe, 0.5, 0), cc, wind), b = g.vert(mid.clone().add(e), n, ...cellUv(CELL.stripe, 0, 0.4), cc, wind);
        const d = g.vert(mid.clone().sub(e), n, ...cellUv(CELL.stripe, 1, 0.4), cc, wind), h = g.vert(tip, n, ...cellUv(CELL.stripe, 0.5, 1), cc, tw);
        g.tri(a, b, d);
        g.tri(b, h, d);
      }
    }
  }
  // coconuts
  if (sides > 6)
    for (let i = 0; i < 6; i++) {
      const a = i * 1.3 + seed, s = new THREE.IcosahedronGeometry(0.15, 1), b = new Geo(), P = s.attributes.position;
      for (let k = 0; k < P.count; k++) {
        const q = V(P.getX(k), P.getY(k) * 1.15, P.getZ(k));
        b.vert(q, q.clone().normalize(), 2 + k * 0.01, 2, i % 3 ? [0.5, 0.55, 0.18, 0] : [0.55, 0.4, 0.22, 0], [0, 0, flex]);
        if (k % 3 === 2) b.tri(k - 2, k - 1, k);
      }
      g.add(b, at(top.x + Math.cos(a) * 0.27, top.y - 0.28 - (i % 2) * 0.12, top.z + Math.sin(a) * 0.27));
    }
  return g;
}
const smoothAge = (a) => clamp((a - 0.86) / 0.14) ** 1.5;

/** A picture card; `cup` bends its middle, so light rolls over it. */
function card(g, cell, m, { c = [1, 1, 1], ao = [1, 1], normal = null, wind = [0, 0, 0], w0 = 0, blend = 0.6 } = {}) {
  const P = [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]], n0 = V(0, 0, 1).transformDirection(m), id = [];
  for (const [x, y] of P) {
    const p = V(x, y, 0).applyMatrix4(m), n = normal ? normal(p).multiplyScalar(blend).addScaledVector(n0, 1 - blend).normalize() : n0;
    id.push(g.vert(p, n, ...cellUv(cell, x + 0.5, y), [...c, lerp(ao[0], ao[1], y)], [lerp(w0, wind[0], y), wind[1], wind[2]]));
  }
  g.quad(...id);
}

/** A long leaf that arches over: a strip of the atlas bent along its length. */
function blade(g, cell, { from, yaw, up, bend, length, width, seg = 6, fold = 0.25, c = [1, 1, 1], ao = [0.5, 1], sway = 0.6, rhythm = 0, trunk = 0 }) {
  const p = from.clone(), S = V(-Math.sin(yaw), 0, Math.cos(yaw)), T = V(0, 0, 0), N = V(0, 0, 0);
  let prev = null;
  for (let i = 0; i <= seg; i++) {
    const k = i / seg, a = up - bend * Math.pow(k, 1.4);
    T.set(Math.cos(yaw) * Math.cos(a), Math.sin(a), Math.sin(yaw) * Math.cos(a));
    if (i) p.addScaledVector(T, length / seg);
    N.crossVectors(S, T);
    const o = lerp(ao[0], ao[1], k), wind = [sway * k, rhythm, trunk], lift = fold * width * 0.5;
    const row = [-1, 0, 1].map((s) => g.vert(p.clone().addScaledVector(S, (s * width) / 2).addScaledVector(N, s ? lift : 0), N.clone().addScaledVector(S, -s * fold).normalize(), ...cellUv(cell, s / 2 + 0.5, k), [...c, o], wind));
    if (prev) for (let s = 0; s < 2; s++) g.quad(prev[s], prev[s + 1], row[s + 1], row[s]);
    prev = row;
  }
}

/* ---------- broadleaf trees: billowing crowns ---------- */
export function tree(seed, { height = 8, crown = 4, cards = 70, size = 2.5, cell = CELL.canopy, tint = [1, 1, 1], branches = 4 } = {}) {
  const r = rng(seed), g = new Geo(), flex = 0.8, trunkTop = height - crown * 0.75;
  const pts = [0, 1, 2, 3, 4].map((i) => V(0.35 * Math.sin(i * 1.3 + seed), -0.6 + ((trunkTop + 0.6) * i) / 4, 0.3 * Math.cos(i * 1.7 + seed)));
  bark(g, pts, (k) => (0.2 + 0.32 * (1 - k) ** 3) * (height / 8), 7, [0.36, 0.3, 0.23], 0.15, (k) => [0, 0, flex * k * 0.7]);
  const lobes = [{ c: V(0, height - crown * 0.35, 0), r: crown * 0.72 }];
  for (let i = 0; i < branches; i++) {
    const a = (i / branches) * TAU + r(), d = crown * r.range(0.45, 0.62);
    lobes.push({ c: V(Math.cos(a) * d, height - crown * r.range(0.5, 0.95), Math.sin(a) * d), r: crown * r.range(0.42, 0.58) });
    bark(g, [pts[3], pts[4].clone().lerp(lobes.at(-1).c, 0.45), lobes.at(-1).c], (k) => (0.13 - 0.09 * k) * (height / 8), 5, [0.34, 0.28, 0.22], 0.1, (k) => [0, 0, flex * lerp(0.55, 0.9, k)]);
  }
  const mid = V(0, height - crown * 0.8, 0);
  for (let i = 0; i < cards; i++) {
    const l = lobes[i % lobes.length], a = r() * TAU, y = r.range(-0.35, 1), q = Math.sqrt(1 - y * y);
    const d = V(Math.cos(a) * q, y * 0.85, Math.sin(a) * q), p = l.c.clone().addScaledVector(d, l.r * r.range(0.72, 1.02)), s = size * r.range(0.75, 1.2);
    const m = new THREE.Matrix4().lookAt(d.clone().add(V(r.range(-0.7, 0.7), r.range(-0.2, 0.9), r.range(-0.7, 0.7))), V(0, 0, 0), V(r.range(-1, 1), 1, r.range(-1, 1)).normalize());
    m.scale(V(s, s, s)).setPosition(p);
    m.multiply(at(0, -0.5, 0));
    const lift = clamp((p.y - (height - crown * 1.5)) / (crown * 1.5)), shade = lerp(0.3, 1, lift ** 1.1);
    const br = r.range(0.85, 1.15) * lerp(0.75, 1.12, lift);
    card(g, cell, m, { c: tint.map((t) => t * br), ao: [shade * 0.9, shade], normal: (x) => x.clone().sub(l.c).normalize().add(x.clone().sub(mid).normalize()).normalize(), blend: 0.88, wind: [0.42, r(), flex], w0: 0.3 });
  }
  return g;
}

/* ---------- the undergrowth ---------- */
export function fern(seed) {
  const r = rng(seed), g = new Geo();
  for (let i = 0; i < 12; i++) blade(g, CELL.fern, { from: V(0, 0, 0), yaw: i * 2.4 + r(), up: r.range(0.75, 1.3), bend: r.range(1.1, 1.7), length: r.range(0.9, 1.35), width: r.range(0.4, 0.55), seg: 5, fold: 0.18, c: [r.range(0.95, 1.2), 1.12, 0.85], ao: [0.3, 1], sway: 0.5, rhythm: r() });
  return g;
}
export function banana(seed) {
  const r = rng(seed), g = new Geo(), H = 1.5;
  bark(g, [V(0, -0.2, 0), V(0.03, H * 0.5, 0), V(0, H, 0)], (k) => 0.13 - 0.05 * k, 7, [0.42, 0.5, 0.24], 0, (k) => [0, 0, 0.5 * k]);
  for (let i = 0; i < 9; i++) blade(g, CELL.banana, { from: V(0, H * r.range(0.8, 1), 0), yaw: i * 2.4 + r.range(-0.3, 0.3), up: lerp(1.35, 0.55, i / 8), bend: r.range(0.9, 1.6), length: r.range(1.7, 2.5), width: r.range(0.55, 0.72), seg: 8, fold: 0.32, c: [1.05, 1.12, 0.9], ao: [0.45, 1], sway: 0.85, rhythm: r(), trunk: 0.5 });
  return g;
}
export function monstera(seed) {
  const r = rng(seed), g = new Geo();
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4 + r.range(-0.3, 0.3), h = r.range(0.35, 1.0), d = r.range(0.25, 0.75), p = V(Math.cos(a) * d, h, Math.sin(a) * d), rh = r(), s = r.range(0.42, 0.68);
    bark(g, [V(0, 0, 0), V(p.x * 0.4, h * 0.7, p.z * 0.4), p], () => 0.014, 4, [0.3, 0.42, 0.16], 0, (k) => [0.35 * k, rh, 0]);
    blade(g, CELL.monstera, { from: p, yaw: a, up: r.range(-0.1, 0.35), bend: r.range(0.7, 1.2), length: s, width: s * 0.98, seg: 4, fold: 0.2, c: [1.1, 1.15, 1], ao: [0.75, 1], sway: 0.5, rhythm: rh });
  }
  return g;
}
export function bush(seed, { cell = CELL.bush, cards = 16, r: R = 0.62, size = 0.95, tint = [1.05, 1.08, 0.95] } = {}) {
  const r = rng(seed), g = new Geo(), c = V(0, R * 0.55, 0);
  for (let i = 0; i < cards; i++) {
    const a = i * 2.4, y = r.range(-0.1, 1), q = Math.sqrt(1 - y * y), d = V(Math.cos(a) * q, y, Math.sin(a) * q), s = size * r.range(0.75, 1.15), p = c.clone().addScaledVector(d, R * r.range(0.6, 1));
    const m = new THREE.Matrix4().lookAt(d.clone().add(V(r.range(-0.6, 0.6), r.range(-0.2, 0.6), r.range(-0.6, 0.6))), V(0, 0, 0), V(r.range(-1, 1), 1, r.range(-1, 1)).normalize()).scale(V(s, s, s)).setPosition(p).multiply(at(0, -0.5, 0));
    const sh = lerp(0.4, 1, clamp(p.y / (R * 1.6)));
    card(g, cell, m, { c: tint, ao: [sh, sh], normal: (x) => x.clone().sub(c).setY(x.y * 0.8).normalize(), blend: 0.8, wind: [0.35, r(), 0.2], w0: 0.2 });
  }
  return g;
}
export function grass(seed) {
  const r = rng(seed), g = new Geo();
  for (let i = 0; i < 4; i++) card(g, CELL.grass, at(r.range(-0.12, 0.12), -0.04, r.range(-0.12, 0.12), (i * Math.PI) / 4 + r.range(-0.2, 0.2), r.range(-0.15, 0.15), 0, r.range(0.6, 0.85), r.range(0.5, 0.8), 1), { c: [1.1, 1.1, 0.8], ao: [0.35, 1], normal: () => V(0, 1, 0), blend: 0.75, wind: [0.42, r(), 0] });
  return g;
}
/** One open blossom facing along +y of its matrix. */
function blossom(g, cell, m, wind, c = [1, 1, 1]) {
  const N = V(0, 1, 0).transformDirection(m), o = g.vert(V(0, -0.1, 0).applyMatrix4(m), N, ...cellUv(cell, 0.5, 0.5), [...c, 0.8], wind), ring = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU, q = 0.5 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    ring.push(g.vert(V(Math.cos(a) * q, i % 2 ? -0.04 : 0.05, Math.sin(a) * q).applyMatrix4(m), V(Math.cos(a) * -0.5, 1, Math.sin(a) * -0.5).transformDirection(m), ...cellUv(cell, 0.5 + Math.cos(a) * q, 0.5 + Math.sin(a) * q), [...c, 1], wind));
  }
  for (let i = 0; i < 8; i++) g.tri(o, ring[(i + 1) % 8], ring[i]);
}
export function flowering(seed, cell, { tint = [1, 1, 1], blooms = 13, size = 0.2, R = 0.6 } = {}) {
  const r = rng(seed), g = bush(seed, { r: R, cards: 15, size: 0.9 });
  for (let i = 0; i < blooms; i++) {
    const a = i * 2.4 + r(), y = r.range(0.1, 0.95), q = Math.sqrt(1 - y * y), d = V(Math.cos(a) * q, y, Math.sin(a) * q), p = d.clone().multiplyScalar(R * r.range(1.15, 1.4)).add(V(0, R * 0.55, 0));
    const m = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.add(V(r.range(-0.3, 0.3), 0.15, r.range(-0.3, 0.3))).normalize())).scale(V(1, 1, 1).multiplyScalar(size * r.range(0.8, 1.2))).setPosition(p);
    blossom(g, cell, m, [0.36, r(), 0.2], tint);
  }
  return g;
}
/** Flower spikes: orchids on arching stems. */
export function orchid(seed) {
  const r = rng(seed), g = new Geo();
  for (let i = 0; i < 6; i++) blade(g, CELL.banana, { from: V(0, 0, 0), yaw: i * 2.4, up: 1.0, bend: 1.2, length: 0.42, width: 0.09, seg: 3, c: [0.9, 1, 0.8], ao: [0.5, 1], sway: 0.2 });
  for (let k = 0; k < 3; k++) {
    const a = k * 2.1 + r(), pts = [0, 1, 2, 3].map((i) => V(Math.cos(a) * 0.1 * i * i * 0.45, 0.24 * i - 0.018 * i * i, Math.sin(a) * 0.1 * i * i * 0.45)), rh = r();
    bark(g, pts, () => 0.007, 4, [0.3, 0.4, 0.15], 0, (q) => [0.4 * q, rh, 0]);
    for (let i = 0; i < 6; i++) {
      const q = 0.45 + i * 0.1, j = Math.min(2, Math.floor(q * 3)), p = pts[j].clone().lerp(pts[j + 1], q * 3 - j), s = i % 2 ? 1 : -1;
      const d = V(Math.cos(a + s * 1.2), 0.35, Math.sin(a + s * 1.2)).normalize();
      blossom(g, CELL.orchid, new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d)).scale(V(0.13, 0.13, 0.13)).setPosition(p.addScaledVector(d, 0.05)), [0.4 * q, rh, 0]);
    }
  }
  return g;
}
export function vine(seed) {
  const r = rng(seed), g = new Geo();
  for (let k = 0; k < 2; k++) {
    let prev = null;
    const yaw = (k * Math.PI) / 2 + r();
    for (let i = 0; i <= 5; i++) {
      const y = -i / 5, x = 0.06 * Math.sin(i * 1.4 + seed), n = V(Math.sin(yaw), 0.3, Math.cos(yaw)).normalize(), row = [-1, 1].map((s) => g.vert(V(x + Math.cos(yaw) * s * 0.35, y * 4, -Math.sin(yaw) * s * 0.35), n, ...cellUv(CELL.vine, s / 2 + 0.5, 1 + y), [0.95, 1, 0.9, lerp(0.7, 1, -y)], [0.5 * -y, 0.3 * k, 0.3]));
      if (prev) g.quad(prev[0], prev[1], row[1], row[0]);
      prev = row;
    }
  }
  return g;
}
