// The treehouse: a thatched hut on a planked deck, held by an old tree and lit
// by lanterns.
import * as THREE from 'three';
import { Geo, V, at, instances } from './geo.js';
import { beam } from './wood.js';
import { tree } from './foliage.js';
import { CELL, cellUv } from './textures.js';
import { U, casts, NOISE_GLSL } from './shared.js';
import { HOUSE } from './layout.js';
import { rng, lerp, TAU, clamp } from './util.js';

const BOARD = [0.46, 0.31, 0.19], DARK = [0.27, 0.185, 0.115], PALE = [0.56, 0.42, 0.27], GLOW = [1, 0.5, 0.16];
/** Turned to face the camera as it arrives. */
const YAW = -0.56, W = 5.4, D = 4.3, WALL = 2.5;

export function buildHouse(wood, leaf, crown, ground) {
  const r = rng(404), group = new THREE.Group(), root = new THREE.Matrix4().makeRotationY(YAW).setPosition(HOUSE.x, HOUSE.deck, HOUSE.z);
  const g = new Geo();
  const box = (w, h, d, x, y, z, c, a = r.range(0.3, 0.7), ry = 0, rx = 0, rz = 0) => g.box(w, h, d, at(x, y, z, ry, rx, rz), [...c, a]);
  const edge = (x) => { // the deck's outline: how far it reaches front and back
    const k = clamp(Math.abs(x) / 5.7);
    return [lerp(5.0, 3.4, k * k), lerp(-4.6, -3.2, k * k)];
  };
  for (let i = 0; i < 50; i++) {
    const x = -5.6 + (i + 0.5) * 0.224, [f, b] = edge(x), a = f + r.range(-0.07, 0.07), z = b + r.range(-0.07, 0.07);
    box(0.205, 0.075, a - z, x, -0.04 + r.range(-0.006, 0.006), (a + z) / 2, PALE.map((c) => c * r.range(0.8, 1.12)));
  }
  for (const z of [-3, -1, 1.2, 3.2]) box(11, 0.24, 0.2, 0, -0.2, z, DARK);
  for (const x of [-4.4, -1.6, 1.6, 4.4]) box(0.2, 0.26, 8, x, -0.44, 0.1, DARK);
  // stilts and braces
  for (const [x, z] of [[-4.4, 3.2], [4.4, 3.2], [-4.4, -2.8], [4.4, -2.8], [0, 3.8]]) {
    const w = V(x, 0, z).applyMatrix4(root), foot = ground(w.x, w.z) - HOUSE.deck - 0.6;
    g.tube([V(x * 1.05, foot, z * 1.05), V(x, foot * 0.5, z), V(x, -0.4, z)], (k) => 0.19 - 0.04 * k, 8, [...DARK, 0.4]);
    if (x) beam(g, V(x, -2.6, z), V(x * 0.45, -0.4, z), 0.13, 0.15, [...DARK, 0.5]);
    beam(g, V(x, -2.8, z), V(x * 0.98, -0.4, z * 0.3), 0.13, 0.15, [...DARK, 0.45]);
  }
  // rail
  const ring = [];
  for (let i = 0; i <= 12; i++) ring.push(V(lerp(-5.5, 5.5, i / 12), 0, edge(lerp(-5.5, 5.5, i / 12))[0] - 0.12));
  for (let i = 1; i <= 5; i++) ring.push(V(5.5, 0, lerp(3.4, -3.1, i / 5)));
  const left = [];
  for (let i = 0; i <= 5; i++) left.push(V(-5.5, 0, lerp(1.7, -3.1, i / 5)));
  for (const line of [ring, left]) {
    line.forEach((p, i) => {
      if (line === ring && i === 0) return;
      box(0.11, 1.08, 0.11, p.x, 0.5, p.z, DARK);
      const n = line[i + 1];
      if (!n) return;
      for (const y of [1.02, 0.58]) beam(g, V(p.x, y + r.range(-0.02, 0.02), p.z), V(n.x, y, n.z), 0.06, y > 1 ? 0.1 : 0.055, [...BOARD, r.range(0.4, 0.7)]);
      const a = V(p.x, 0.06, p.z), b = V(n.x, 0.98, n.z);
      if (i % 2) beam(g, a, b, 0.035, 0.035, [...DARK, 0.6]);
      else beam(g, V(p.x, 0.98, p.z), V(n.x, 0.06, n.z), 0.035, 0.035, [...DARK, 0.6]);
    });
  }

  /* the hut, set back on the deck */
  const cz = -1.15, x0 = -W / 2, z0 = cz - D / 2, z1 = cz + D / 2;
  const holes = { front: [[-1.55, 0.95, 1.05, 1.15], [1.5, 0.95, 1.25, 1.15], [0, 0, 1.05, 2.05]], side: [[0, 0.95, 1.3, 1.1]] };
  const wall = (len, place, cuts) => {
    const n = Math.round(len / 0.2);
    for (let i = 0; i < n; i++) {
      const s = -len / 2 + ((i + 0.5) * len) / n, cut = cuts.find(([c, , w]) => Math.abs(s - c) < w / 2), tone = BOARD.map((c) => c * r.range(0.72, 1.15)), a = r.range(0.25, 0.75);
      const seg = (y0, y1) => y1 - y0 > 0.03 && g.box(len / n - 0.012, y1 - y0, 0.07, place(s, (y0 + y1) / 2, r.range(-0.012, 0.012)), [...tone, a]);
      if (cut) (seg(0, cut[1]), seg(cut[1] + cut[3], WALL));
      else seg(0, WALL);
    }
    for (const [c, y, w, h] of cuts) {
      const door = y === 0;
      if (door) {
        g.box(w, h, 0.03, place(c, h / 2, -0.55), [...GLOW, 0]);
        // the door stands ajar
        for (let k = 0; k < 5; k++) g.box(0.2, h - 0.06, 0.06, place(c, 0, 0).multiply(at(-w / 2, h / 2, 0.02, -1.95)).multiply(at(0.11 + k * 0.205, 0, 0)), [...DARK, r.range(0.4, 0.7)]);
      } else {
        g.box(w, h, 0.03, place(c, y + h / 2, -0.06), [...GLOW, 0]);
        g.box(0.05, h, 0.07, place(c, y + h / 2, 0), [...DARK, 0.4]);
        g.box(w, 0.05, 0.07, place(c, y + h * 0.55, 0), [...DARK, 0.4]);
        g.box(w + 0.3, 0.07, 0.22, place(c, y - 0.03, 0.08), [...PALE, 0.5]);
        for (const s of [-1, 1]) for (let k = 0; k < 3; k++) g.box(0.15, h + 0.06, 0.045, place(c + s * (w / 2 + 0.03), y + h / 2, 0.06).multiply(at(0, 0, 0, s * -0.5)).multiply(at(s * (0.09 + k * 0.16), 0, 0)), [...DARK, r.range(0.4, 0.75)]);
      }
      for (const s of [-1, 1]) g.box(0.09, h + 0.12, 0.13, place(c + s * (w / 2 + 0.03), y + h / 2, 0.02), [...DARK, 0.5]);
      g.box(w + 0.26, 0.1, 0.14, place(c, y + h + 0.05, 0.02), [...DARK, 0.5]);
    }
  };
  wall(W, (s, y, d) => at(s, y, z1 + d), holes.front);
  wall(W, (s, y, d) => at(-s, y, z0 - d, Math.PI), []);
  wall(D, (s, y, d) => at(x0 - d, y, cz + s, -Math.PI / 2), holes.side);
  wall(D, (s, y, d) => at(-x0 + d, y, cz - s, Math.PI / 2), holes.side);
  for (const x of [x0, -x0]) for (const z of [z0, z1]) box(0.17, WALL + 0.1, 0.17, x, WALL / 2, z, DARK);
  // gable
  const RISE = 2.25, eave = 0.85;
  for (const z of [z0, z1]) for (let i = 0; i < 26; i++) {
    const x = lerp(x0, -x0, (i + 0.5) / 26), h = RISE * (1 - Math.abs(x) / (W / 2));
    box(W / 26 - 0.01, h, 0.06, x, WALL + h / 2, z, BOARD.map((c) => c * r.range(0.72, 1.1)));
  }
  g.box(0.62, 0.62, 0.04, at(0, WALL + 0.95, z1 + 0.04, 0, 0, Math.PI / 4), [...GLOW, 0]);
  for (const s of [-1, 1]) beam(g, V(s * (W / 2 + eave), WALL - (RISE * eave) / (W / 2) + 0.02, z1 + 0.92), V(0, WALL + RISE + 0.05, z1 + 0.92), 0.1, 0.2, [...DARK, 0.5]);
  // porch posts
  for (const x of [-W / 2 - 0.1, W / 2 + 0.1]) box(0.14, WALL - 0.1, 0.14, x, WALL / 2 - 0.1, z1 + 1.0, DARK);
  box(W + 0.6, 0.14, 0.14, 0, WALL - 0.12, z1 + 1.0, DARK);
  // stairs down to the ground on the left
  const foot = V(-9.6, 0, 5.8), fw = foot.clone().applyMatrix4(root), fy = ground(fw.x, fw.z) - HOUSE.deck;
  for (let i = 0; i < 24; i++) {
    const k = i / 23, x = lerp(-5.6, foot.x, k), z = lerp(2.6, foot.z, k), y = lerp(-0.05, fy + 0.1, k);
    box(0.3, 0.06, 1.15, x, y, z, PALE.map((c) => c * r.range(0.8, 1.1)), r.range(0.3, 0.7), 0.67);
  }
  for (const s of [-0.56, 0.56]) {
    const a = V(-5.6 + s * 0.62, -0.15, 2.6 + s * 0.78), b = V(foot.x + s * 0.62, fy, foot.z + s * 0.78);
    beam(g, a, b, 0.07, 0.2, [...DARK, 0.5]);
    beam(g, a.clone().add(V(0, 1.05, 0)), b.clone().add(V(0, 1.05, 0)), 0.05, 0.05, [...BOARD, 0.6]);
    for (let i = 0; i <= 6; i++) {
      const p = a.clone().lerp(b, i / 6);
      box(0.07, 1.1, 0.07, p.x, p.y + 0.52, p.z, DARK);
    }
  }
  // things people left on the deck
  box(1.5, 0.07, 0.42, 3.6, 0.45, 2.6, PALE);
  for (const x of [3.0, 4.2]) box(0.07, 0.45, 0.36, x, 0.22, 2.6, DARK);
  g.tube([V(-4.3, 0, 1.0), V(-4.3, 0.4, 1.0), V(-4.3, 0.72, 1.0)], (k) => 0.27 + 0.05 * Math.sin(k * 3.1), 12, [...BOARD, 0.5]);
  const solid = casts(new THREE.Mesh(g.build(), wood));
  solid.applyMatrix4(root);
  group.add(solid);

  /* thatch: overlapping courses with ragged ends */
  const t = new Geo();
  const slope = Math.hypot(W / 2 + eave, (RISE * (W / 2 + eave)) / (W / 2)), zz0 = z0 - 0.75, zz1 = z1 + 1.35;
  for (const s of [-1, 1]) {
    const down = V((s * (W / 2 + eave)) / slope, -((RISE * (W / 2 + eave)) / (W / 2)) / slope, 0), n = V(-down.y * s, Math.abs(down.x), 0).normalize();
    if (n.x * s < 0) n.x *= -1;
    for (let c = 0; c < 9; c++) {
      const top = (c / 9) * slope * 0.96 - 0.12, len = slope * 0.24, cards = 8;
      for (let i = 0; i < cards; i++)
        for (const lay of [0, 1]) {
          const za = lerp(zz0, zz1, (i + lay * 0.5) / cards) - 0.1, zb = za + (zz1 - zz0) / cards + 0.18, h0 = 0.1 + lay * 0.035, h1 = 0.17 + lay * 0.05 + r.range(0, 0.05), e = len + r.range(-0.07, 0.1), u0 = r.range(0, 0.35), u1 = u0 + 0.62;
          const p = (d, h, z) => V(0, WALL + RISE + 0.1, z).addScaledVector(down, d).addScaledVector(n, h), tone = r.range(0.75, 1.15), col = (a) => [1.25 * tone, 1.1 * tone, 0.9 * tone, a];
          const N1 = n.clone().addScaledVector(down, 0.25).normalize();
          t.quad(t.vert(p(top, h0, za), n, ...cellUv(CELL.thatch, u0, 1), col(0.55)), t.vert(p(top, h0, zb), n, ...cellUv(CELL.thatch, u1, 1), col(0.55)), t.vert(p(top + e, h1, zb), N1, ...cellUv(CELL.thatch, u1, 0), col(1)), t.vert(p(top + e, h1, za), N1, ...cellUv(CELL.thatch, u0, 0), col(1)));
        }
    }
    // solid underneath, so no light leaks through
    const q = [[0, zz0], [0, zz1], [slope, zz1], [slope, zz0]].map(([d, z]) => t.vert(V(0, WALL + RISE + 0.08, z).addScaledVector(down, d * 0.97), n, ...cellUv(CELL.thatch, 0.5, 0.85), [0.35, 0.28, 0.2, 0.5]));
    t.quad(...q);
  }
  for (let i = 0; i < 14; i++) for (const s of [-1, 1]) {
    const z = lerp(zz0, zz1, i / 13.5), q = (x, y, zq, v) => t.vert(V(x, WALL + RISE + y, zq), V(s * 0.5, 0.85, 0), ...cellUv(CELL.thatch, clamp(0.2 + (zq - z) * 0.8), v), [1.2, 1.05, 0.85, 1]);
    t.quad(q(0, 0.34, z, 1), q(0, 0.34, z + 0.5, 1), q(s * 0.62, -0.2 + r.range(-0.05, 0.05), z + 0.5, 0), q(s * 0.62, -0.2, z, 0));
  }
  const roof = casts(new THREE.Mesh(t.build(), leaf));
  roof.applyMatrix4(root);
  group.add(roof);

  /* the tree that holds it */
  const T = new Geo(), base = V(0.4, 0, -5.4), bw = base.clone().applyMatrix4(root), gy = ground(bw.x, bw.z) - HOUSE.deck;
  const barkTube = (pts, rad, seg) => {
    const from = T.count;
    T.tube(pts, rad, seg, [0.34, 0.275, 0.2, 0.12], (k, p) => [0, 0, clamp((p.y + 1) / 12) * 0.7]);
    for (let k = from; k < T.count; k++) (T.uv[k * 2] += 2), (T.uv[k * 2 + 1] += 2);
  };
  barkTube([V(base.x, gy - 0.8, base.z), V(base.x - 0.15, gy + 2.5, base.z + 0.1), V(base.x + 0.1, -1.2, base.z), V(base.x, 2.4, base.z - 0.2), V(base.x + 0.3, 4.6, base.z - 0.2)], (k) => 1.0 - 0.42 * k + 0.75 * (1 - k) ** 6, 14);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.2;
    barkTube([V(base.x + Math.cos(a) * 0.7, gy + 1.7, base.z + Math.sin(a) * 0.7), V(base.x + Math.cos(a) * 1.35, gy + 0.6, base.z + Math.sin(a) * 1.35), V(base.x + Math.cos(a) * 2.5, gy - 0.5, base.z + Math.sin(a) * 2.5)], (k) => 0.34 - 0.2 * k, 6);
  }
  const boughs = [];
  for (const [x, y, z, k] of [[5.4, 7.2, -4.2, 1.0], [-1.2, 9.6, -6.4, 0.95], [2.6, 10.0, -7.4, 1.15], [1.2, 8.3, -2.2, 0.85], [-3.6, 7.9, -5.2, 0.62], [8.2, 5.8, -2.2, 0.85], [5.2, 9.0, -7.2, 1.0]]) {
    const end = V(x, y, z), s0 = V(base.x, lerp(1.4, 4.2, r()), base.z);
    barkTube([s0, s0.clone().lerp(end, 0.45).add(V(0, -0.5, 0)), end], (q) => 0.4 - 0.29 * q, 7);
    boughs.push({ end, k });
  }
  const trunk = casts(new THREE.Mesh(T.build(), leaf));
  trunk.applyMatrix4(root);
  group.add(trunk);
  const puff = (sd) => {
    const c = tree(sd, { height: 4.2, crown: 3.1, cards: 150, size: 1.35, branches: 5, tint: [0.95, 1.02, 0.85] });
    return c;
  };
  group.add(casts(instances(puff(61), crown, boughs.map(({ end, k }) => ({ m: root.clone().multiply(at(end.x, end.y - 2.5 * k, end.z, r() * TAU, 0, 0, k)), seed: [r(), r() * 0.5 + 0.2, r(), r()] })))));

  /* lanterns: [x, y, z, size, real light strength] in the hut's own frame */
  const LAN = [
    [-2.75, 2.02, 2.0, 1, 6.5], [2.75, 2.02, 2.0, 1, 6.5], [0, 2.15, 1.2, 0.9, 5], [-5.5, 1.42, 1.75, 0.9, 4.5], [5.42, 1.42, 3.2, 0.9, 4.2], [-9.4, fy + 1.5, 5.0, 0.95, 5],
    [-3.9, 4.6, -3.4, 0.8, 0], [6.5, 4.1, -0.9, 0.8, 0], [1.9, 1.42, 4.6, 0.72, 0], [-1.9, 1.42, 4.6, 0.72, 0], [-7.4, fy * 0.5 + 1.35, 3.5, 0.7, 0], [3.9, 5.2, -1.4, 0.7, 0], [-3.4, 5.3, -1.6, 0.7, 0],
  ];
  const lg = new Geo();
  for (const y of [0, 0.44]) lg.box(0.3, 0.04, 0.3, at(0, y, 0), [...DARK, 0.6]);
  lg.box(0.2, 0.06, 0.2, at(0, 0.5, 0), [...DARK, 0.6]);
  for (const x of [-0.125, 0.125]) for (const z of [-0.125, 0.125]) lg.box(0.025, 0.42, 0.025, at(x, 0.22, z), [...DARK, 0.5]);
  lg.box(0.2, 0.34, 0.2, at(0, 0.21, 0), [1.5, 0.78, 0.26, 0]);
  lg.box(0.015, 0.42, 0.015, at(0, 0.72, 0), [...DARK, 0.5]);
  const spots = LAN.map(([x, y, z, s]) => root.clone().multiply(at(x, y - 0.25, z, 0.3, 0, 0, s)));
  const lamps = instances(lg, wood, spots.map((m) => ({ m })));
  group.add(lamps);
  LAN.slice(0, 6).forEach(([x, y, z, , w], i) => {
    const p = V(x, y, z).applyMatrix4(root);
    U.uLan.value[i].set(p.x, p.y, p.z, w);
  });

  /* a string of small lights from bough to bough */
  const bulbs = [];
  const swag = (a, b, n, dip) => {
    for (let i = 0; i <= n; i++) bulbs.push(a.clone().lerp(b, i / n).add(V(0, -4 * dip * (i / n) * (1 - i / n), 0)).applyMatrix4(root));
  };
  swag(V(-5.5, 1.5, 1.7), V(-3.55, 1.95, 1.75), 5, 0.12);
  swag(V(-3.55, 1.95, 1.75), V(3.55, 1.95, 1.75), 16, 0.22);
  swag(V(3.55, 1.95, 1.75), V(5.5, 1.5, 3.2), 5, 0.12);
  swag(V(-5.4, 1.12, 3.3), V(0, 1.12, 4.85), 11, 0.13);
  swag(V(0, 1.12, 4.85), V(5.4, 1.12, 3.3), 11, 0.13);

  /* the glow around each flame, drawn after the water */
  const over = new THREE.Group(), P = [], K = [];
  for (const [i, m] of spots.entries()) {
    const p = V(0, 0.21, 0).applyMatrix4(m);
    P.push(p.x, p.y, p.z);
    K.push(1.5 * LAN[i][3], 0.85, i * 1.7);
  }
  for (const b of bulbs) (P.push(b.x, b.y, b.z), K.push(0.3, 1.5, b.x * 9));
  const hg = new THREE.InstancedBufferGeometry();
  hg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  hg.setIndex([0, 1, 2, 0, 2, 3]);
  hg.setAttribute('p', new THREE.InstancedBufferAttribute(new Float32Array(P), 3));
  hg.setAttribute('k', new THREE.InstancedBufferAttribute(new Float32Array(K), 3));
  hg.instanceCount = P.length / 3;
  const halo = new THREE.Mesh(hg, new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 p,k; varying vec2 q; varying float a; uniform float uTime,uLanOn; void main(){ q = position.xy; a = k.y*uLanOn*(.88+.12*sin(uTime*6.3+k.z)*sin(uTime*9.7+k.z*2.)); vec4 v = viewMatrix*vec4(p,1.); v.xyz += vec3(q*k.x,.16); gl_Position = projectionMatrix*v; }`,
    fragmentShader: `${NOISE_GLSL} varying vec2 q; varying float a; uniform vec3 uLanCol; void main(){ float r = length(q); if (r > 1.) discard; float g = .05*pow(1.-r,2.) + .5*exp(-r*r*70.) + .10*exp(-r*r*9.); gl_FragColor = vec4(uLanCol*g*a*2.2*(1.-smoothstep(.8,1.,r)), 1.); }`,
  }));
  halo.frustumCulled = false;
  halo.renderOrder = 20;
  over.add(halo);
  return { group, over, update() { halo.visible = U.uLanOn.value > 0.01; } };
}
