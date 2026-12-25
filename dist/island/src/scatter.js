// Decides what grows where, keeping the path, the views and the camera clear.
import * as THREE from 'three';
import { rng, TAU, smooth, lerp } from './util.js';
import { perlin } from './noise.js';
import { at, instances, Culler, Geo, V } from './geo.js';
import { CELL } from './textures.js';
import { LAGOON, FALL, HOUSE } from './layout.js';
import { trail, cliffs, ROCK_GLSL } from './terrain.js';
import { lit, casts } from './shared.js';
import { eye } from './camera.js';
import * as F from './foliage.js';

export async function buildPlants(land, atlas, breathe) {
  const { ground, offshore, steep } = land, r = rng(2024), wild = perlin(77);
  const leaf = F.foliageMaterial(atlas), crown = F.foliageMaterial(atlas, { flip: false, trans: 0.6 });
  const inland = (x, z) => -offshore(x, z);
  const cam = [];
  for (let t = 8; t < 45; t += 0.08) cam.push(eye(t));
  const inWay = (x, z, top, rad) => cam.some(([a, b, c]) => (a - x) ** 2 + (c - z) ** 2 < rad * rad && b < top + 0.8);
  const toTrail = (x, z) => {
    let d = 1e9;
    for (const p of trail) d = Math.min(d, (p.x - x) ** 2 + (p.z - z) ** 2);
    return Math.sqrt(d);
  };
  const lagoon = (x, z) => Math.hypot((x - LAGOON.x) / LAGOON.rx, (z - LAGOON.z) / LAGOON.rz);
  const toHouse = (x, z) => Math.hypot(x - HOUSE.x, z - HOUSE.z);
  // nothing tall between the camera's last approach and the treehouse, or in front of the falls
  const view = (x, z) => {
    const a = [57, 46], b = [HOUSE.x + 3, HOUSE.z - 6], dx = b[0] - a[0], dz = b[1] - a[1], k = Math.min(1.2, Math.max(-1.6, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - a[0] - k * dx, z - a[1] - k * dz);
  };
  const seed = () => [r(), r(), r(), r()];
  const discs = [], taken = [];
  const free = (x, z, d) => {
    if (taken.some((q) => (q[0] - x) ** 2 + (q[1] - z) ** 2 < d * d)) return false;
    taken.push([x, z]);
    return true;
  };

  /* ---- palms: along the beach, leaning out to sea, and on the cliff tops ---- */
  const palms = { near: [], far: [] };
  const addPalm = (x, z, s, dir) => {
    const y = ground(x, z), it = { m: at(x, y - 0.1, z, dir, r.range(-0.05, 0.05), r.range(-0.06, 0.06), s, s * r.range(0.9, 1.12), s), seed: seed() };
    const close = Math.hypot(x - 12, z - 76) < 42 || (toHouse(x, z) < 48 && x > 55) || toTrail(x, z) < 16;
    palms[close ? 'near' : 'far'].push(it);
    discs.push({ x: x + Math.cos(-dir) * 2, z: z + Math.sin(-dir) * 2, r: 2.6 * s, a: 0.45 });
  };
  for (let i = 0; i < 5200; i++) {
    const x = r.range(-125, 125), z = r.range(-125, 125), s = inland(x, z);
    if (s < 6 || steep(x, z) > 0.55 || ground(x, z) < 1.5) continue;
    const cl = cliffs(x, z), band = cl > 0.4 ? smooth(4, 7, s) * (1 - smooth(10, 26, s)) * 0.5 : smooth(9, 14, s) * (1 - smooth(20, 34, s));
    if (r() > band * (0.35 + 0.9 * smooth(-0.3, 0.4, wild(x * 0.05, z * 0.05))) + 0.012 * smooth(20, 30, s)) continue;
    if (toTrail(x, z) < 2.4 || lagoon(x, z) < 1.25 || toHouse(x, z) < 11 || inWay(x, z, ground(x, z) + 12, 5.2) || !free(x, z, 3.6)) continue;
    if (toHouse(x, z) < 26 && view(x, z) < 9) continue;
    const e = 2, gx = offshore(x + e, z) - offshore(x - e, z), gz = offshore(x, z + e) - offshore(x, z - e);
    addPalm(x, z, r.range(0.78, 1.22), Math.atan2(-gz, gx) + r.range(-0.7, 0.7));
  }
  // a few placed by hand: they frame the beach, the storm and the last shot of the house
  for (const [x, z, s, a] of [[20.5, 73.5, 1.12, -0.5], [4.6, 74, 1.05, 3.6], [22.5, 69, 0.95, 0.2], [2.2, 70.5, 1.2, 2.7], [90, 37, 1.1, -0.3], [87, 45, 1.0, -0.6], [85.5, 51, 1.15, -0.9], [91.5, 30, 0.95, 0], [80.5, 40, 1.2, -0.5]]) if (inland(x, z) > 2) addPalm(x, z, s, a);

  /* ---- the canopy ---- */
  const trees = { near: [], far: [], low: [] };
  const step = 5.4;
  for (let gz = -110; gz < 110; gz += step)
    for (let gx = -115; gx < 115; gx += step) {
      const x = gx + r.range(-2.2, 2.2), z = gz + r.range(-2.2, 2.2), s = inland(x, z), cl = cliffs(x, z), h = ground(x, z);
      if (s < lerp(25, 8, cl) + 5 * wild(x * 0.07, z * 0.07) || steep(x, z) > 1.35 || lagoon(x, z) < 1.42) continue;
      const alt = 1 - smooth(26, 42, h), dt = toTrail(x, z), k = r.range(0.72, 1.2) * lerp(0.6, 1, alt), home = toHouse(x, z);
      if (dt < 3.4 || home < 5.5 || (Math.abs(x - FALL.x) < 5 && z < FALL.z + 4 && z > FALL.z - 9)) continue;
      // keep the sea in sight past the treehouse, where the moon stands over it
      const bearing = Math.atan2(x - 57, 43 - z), low = home < 34 || (z < 43 && bearing > -0.05 && bearing < 0.95) || (Math.abs(x - FALL.x) < 14 && z > LAGOON.z - 6 && z < 48 && lagoon(x, z) < 1.7);
      if (low) {
        if (inWay(x, z, h + 5.5, 6)) continue;
        trees.low.push({ m: at(x, h - 0.2, z, r() * TAU, 0, 0, k * 0.95), seed: seed() });
        discs.push({ x, z, r: 2.6 * k });
        continue;
      }
      if (inWay(x, z, h + 11, 6.4)) continue;
      const it = { m: at(x, h - 0.3, z, r() * TAU, r.range(-0.07, 0.07), r.range(-0.07, 0.07), k * r.range(0.95, 1.1), k * r.range(0.9, 1.2), k), seed: seed() };
      trees[dt < 20 ? 'near' : 'far'].push(it);
      discs.push({ x, z, r: 4.2 * k });
    }
  await breathe();

  /* ---- beside the path ---- */
  const beds = Object.fromEntries(['fern', 'banana', 'monstera', 'bush', 'grass', 'hibiscus', 'plumeria', 'bougain', 'orchid', 'vine'].map((k) => [k, []]));
  const plant = (kind, x, z, s, sink = 0) => beds[kind].push({ m: at(x, ground(x, z) - 0.06 - sink, z, r() * TAU, r.range(-0.08, 0.08), r.range(-0.08, 0.08), s, s * r.range(0.9, 1.15), s), seed: seed() });
  for (const p of trail) {
    if (p.z > 71) continue;
    const lush = smooth(71, 64, p.z);
    for (const side of [-1, 1]) {
      const nx = -p.dz * side, nz = p.dx * side;
      const put = (chance, lo, hi, kind, a, b) => {
        if (r() > chance * lush) return;
        const d = r.range(lo, hi), x = p.x + nx * d + r.range(-0.2, 0.2), z = p.z + nz * d + r.range(-0.2, 0.2);
        if (lagoon(x, z) < 1.06 || toTrail(x, z) < lo - 0.08) return;
        if (kind === 'banana' && inWay(x, z, 99, 1.8)) return;
        plant(kind, x, z, r.range(a, b));
      };
      put(0.75, 0.95, 1.6, 'grass', 0.6, 1.0);
      put(0.5, 1.5, 4.5, 'grass', 0.8, 1.5);
      put(0.6, 4, 9.5, 'grass', 1.0, 1.9);
      put(0.2, 5, 10, 'fern', 1.0, 1.9);
      put(0.34, 1.35, 2.0, 'fern', 0.5, 0.85);
      put(0.26, 2.3, 5, 'fern', 0.8, 1.5);
      put(0.17, 1.9, 3.0, 'monstera', 0.7, 1.1);
      put(0.12, 2.9, 5, 'monstera', 1.0, 1.7);
      if (p.z > 45) put(0.1, 3.1, 5.8, 'banana', 0.8, 1.25);
      put(0.1, 1.65, 2.8, 'hibiscus', 0.6, 1.0);
      put(0.06, 1.7, 3, 'plumeria', 0.6, 1.0);
      put(0.055, 2.1, 3.8, 'bougain', 0.8, 1.4);
      put(0.14, 1.1, 1.7, 'orchid', 0.8, 1.2);
      put(0.16, 2.6, 7, 'bush', 1.0, 2.2);
    }
  }
  // the banks of the lagoon
  for (let i = 0; i < 620; i++) {
    const a = r() * TAU, k = r.range(1.1, 1.62), x = LAGOON.x + Math.cos(a) * LAGOON.rx * k, z = LAGOON.z + Math.sin(a) * LAGOON.rz * k;
    if (toTrail(x, z) < 1.5 || ground(x, z) < LAGOON.y + 0.15 || ground(x, z) > LAGOON.y + 6 || inWay(x, z, ground(x, z) + 2.5, 1.6)) continue;
    const kind = r.pick(['grass', 'grass', 'grass', 'fern', 'fern', 'monstera', 'bush', 'hibiscus', 'bougain', 'orchid', k > 1.35 && z < 30 ? 'banana' : 'fern']);
    plant(kind, x, z, r.range(0.75, 1.35));
  }
  // under and around the treehouse
  for (let i = 0; i < 900; i++) {
    const a = r() * TAU, d = 2.5 + 30 * Math.sqrt(r()), x = HOUSE.x + Math.cos(a) * d - 3, z = HOUSE.z + Math.sin(a) * d + 4;
    if (inland(x, z) < 4 || steep(x, z) > 1 || inWay(x, z, ground(x, z) + 3, 1.6)) continue;
    plant(r.pick(['fern', 'bush', 'bush', 'grass', 'monstera', 'banana', 'hibiscus', 'bougain']), x, z, r.range(0.9, 1.9));
  }
  // scrub at the back of the beach
  for (let i = 0; i < 1500; i++) {
    const x = r.range(-60, 62), z = r.range(38, 88), s = inland(x, z);
    if (s < 15 || s > 34 || toTrail(x, z) < 2 || cliffs(x, z) > 0.4 || inWay(x, z, ground(x, z) + 2.4, 2)) continue;
    plant(r.pick(['bush', 'grass', 'grass', 'bush', 'fern', 'bougain']), x, z, r.range(0.9, 1.9));
  }
  // tufts wherever the sun still reaches the ground
  for (let i = 0; i < 900; i++) {
    const x = r.range(-50, 60), z = r.range(34, 80), s = inland(x, z);
    if (s < 18 || toTrail(x, z) < 9 || lagoon(x, z) < 1.2 || steep(x, z) > 0.9) continue;
    plant(r() < 0.75 ? 'grass' : 'fern', x, z, r.range(1.2, 2.3));
  }
  // creepers hanging over the path
  for (const q of trees.near) {
    if (r() > 0.75) continue;
    const e = q.m.elements, a = r() * TAU, d = r.range(1.2, 2.6), x = e[12] + Math.cos(a) * d, z = e[14] + Math.sin(a) * d, y = e[13] + r.range(5.6, 7);
    if (inWay(x, z, 99, 1.5)) continue;
    beds.vine.push({ m: at(x, y, z, r() * TAU, 0, 0, 1, r.range(0.7, 1.15), 1), seed: seed() });
  }

  const walk = new THREE.Group(), rest = new THREE.Group(), home = new THREE.Group();
  const copies = [];
  const put = (group, geometry, material, list, shadow = true) => {
    if (!list.length) return;
    const m = instances(geometry, material, list);
    if (shadow) casts(m);
    copies.push(m);
    group.add(m);
  };
  const third = (list, k) => list.filter((_, i) => i % 3 === k);
  const palmShapes = [{ height: 9.5, lean: 3.4 }, { height: 8, lean: 1.7 }, { height: 11, lean: 2.6 }];
  palmShapes.forEach((s, k) => {
    put(rest, F.palm(10 + k, { ...s, leaflets: 38, fronds: 16 }), leaf, third(palms.near, k));
    put(rest, F.palm(20 + k, { ...s, leaflets: 13, fronds: 13, sides: 5 }), leaf, third(palms.far, k));
  });
  await breathe();
  const tints = [[1, 1, 1], [1.16, 1.08, 0.8], [0.82, 0.95, 0.9]];
  tints.forEach((tint, k) => {
    put(rest, F.tree(30 + k, { height: 8.5 + k * 0.7, crown: 3.9, cards: 110, size: 1.9, tint, branches: 5 }), crown, third(trees.near, k));
    put(rest, F.tree(40 + k, { height: 8.2 + k, crown: 4.2, cards: 62, size: 2.9, tint }), crown, third(trees.far, k));
  });
  put(rest, F.tree(50, { height: 4.2, crown: 2.5, cards: 52, size: 1.6, tint: [1.05, 1.05, 0.9], cell: CELL.bush }), crown, trees.low);
  await breathe();
  const close = (list, x, z, d) => list.filter((q) => Math.hypot(q.m.elements[12] - x, q.m.elements[14] - z) < d);
  const kinds = {
    fern: F.fern(1), banana: F.banana(2), monstera: F.monstera(3), bush: F.bush(4), grass: F.grass(5), orchid: F.orchid(6), vine: F.vine(7),
    hibiscus: F.flowering(8, CELL.hibiscus, { blooms: 13, size: 0.23 }), plumeria: F.flowering(9, CELL.plumeria, { blooms: 22, size: 0.14 }), bougain: F.bush(10, { cell: CELL.bougain, cards: 18, tint: [1, 1, 1] }),
  };
  for (const [k, g] of Object.entries(kinds)) {
    const list = beds[k], h = close(list, HOUSE.x, HOUSE.z, 44);
    put(home, g, leaf, h, false);
    put(walk, g, leaf, list.filter((q) => !h.includes(q)), k !== 'grass' && k !== 'orchid');
  }
  await breathe();

  /* ---- stone ---- */
  const rockMat = lit({ vert: 'vC.rgb *= .75 + .5*seed.y;', fragHead: ROCK_GLSL, frag: /* glsl */ `
    float rr; vec3 rn = s.n; vec3 c = rock(vW, rn, rr); s.n = rn; s.rough = rr;
    float moss = smoothstep(.45,.85, rn.y + .5*(texture2D(uNoise, vW.xz*.05).r-.4))*smoothstep(2.5,6.,vW.y);
    c = mix(c, mix(vec3(.05,.085,.02), vec3(.16,.21,.06), texture2D(uNoise, vW.xz*.6).r), moss*.7);
    float level = length((vW.xz-vec2(${LAGOON.x.toFixed(1)},${LAGOON.z.toFixed(1)}))/${(LAGOON.rx * 1.3).toFixed(1)}) < 1. ? ${LAGOON.y.toFixed(1)} : .4;
    float damp = smoothstep(level+.9, level+.1, vW.y);
    s.alb = c*vC.rgb*mix(1.,.5,damp); s.rough = mix(rr,.25,damp); s.ao = vC.a;` });
  const stone = (sd, detail) => {
    const n = perlin(sd), g = new Geo(), ico = new THREE.IcosahedronGeometry(1, detail), P = ico.attributes.position, seen = new Map(), idx = [];
    for (let k = 0; k < P.count; k++) {
      const key = [P.getX(k), P.getY(k), P.getZ(k)].map((q) => q.toFixed(4)).join();
      if (!seen.has(key)) {
        const v = V(P.getX(k), P.getY(k), P.getZ(k));
        // flat facets of different sizes, then a rough skin
        let d = 1;
        for (let f = 0; f < 11; f++) {
          const a = f * 2.4 + sd, y = 1 - (2 * f + 1) / 11, q = Math.sqrt(1 - y * y), dot = v.x * Math.cos(a) * q + v.y * y + v.z * Math.sin(a) * q;
          d = Math.min(d, (0.68 + 0.17 * Math.sin(f * 5.1 + sd)) / Math.max(dot, 0.05));
        }
        d += 0.09 * n(v.x * 2 + v.z, v.y * 2 + 5) + 0.05 * n(v.x * 5 + 2, v.z * 5 + v.y * 3);
        v.multiplyScalar(d);
        seen.set(key, g.vert(v, v, 0, 0, [1, 1, 1, lerp(0.5, 1, smooth(-0.7, 0.3, v.y))]));
      }
      idx.push(seen.get(key));
    }
    g.i = idx;
    const b = g.build();
    b.computeVertexNormals();
    return b;
  };
  const big = [], small = [];
  for (let i = 0; i < 6000 && big.length < 130; i++) {
    const x = r.range(-128, 128), z = r.range(-128, 128), s = inland(x, z), cl = cliffs(x, z);
    if (cl < 0.5 || s < -9 || s > 3.5 || r() > 0.5) continue;
    if (inWay(x, z, 9, 7)) continue;
    const k = r.range(1.1, 3.6) * (s > -4 ? 1.2 : 0.8);
    big.push({ m: at(x, Math.max(ground(x, z), -2.5) + k * 0.12, z, r() * TAU, r.range(-0.4, 0.4), r.range(-0.4, 0.4), k * r.range(0.9, 1.4), k * r.range(0.7, 1.15), k), seed: seed() });
  }
  // buttresses that break up the wall behind the lagoon
  for (let i = 0; i < 44; i++) {
    const x = lerp(-38, 17, i / 43) + r.range(-1, 1), k = r.range(1.8, 3.8), z = 10 + r.range(-1.4, 1.2) + 0.02 * (x + 9) ** 2 * 0.2;
    if (Math.abs(x - FALL.x) < 3.4) continue;
    big.push({ m: at(x, lerp(5, 19, r()), z, r() * TAU, r.range(-0.3, 0.3), r.range(-0.3, 0.3), k, k * r.range(1, 1.7), k * 0.8), seed: seed() });
  }
  for (const [x, z, k] of [[FALL.x - 4.6, FALL.z + 0.7, 2.5], [FALL.x + 4.4, FALL.z + 0.5, 2.7], [FALL.x - 6, FALL.z + 3.4, 1.7], [FALL.x + 6.4, FALL.z + 3.2, 1.9]]) big.push({ m: at(x, LAGOON.y + k * 0.25, z, r() * TAU, 0, 0, k, k * 1.2, k), seed: seed() });
  for (let i = 0; i < 130; i++) {
    const a = r() * TAU, q = r.range(0.96, 1.18), x = LAGOON.x + Math.cos(a) * LAGOON.rx * q, z = LAGOON.z + Math.sin(a) * LAGOON.rz * q, k = r.range(0.22, 0.95);
    if (toTrail(x, z) < 1.3 + k || inWay(x, z, 99, 1.2 + k)) continue;
    small.push({ m: at(x, Math.max(ground(x, z), LAGOON.y - 0.4) + k * 0.1, z, r() * TAU, r.range(-0.4, 0.4), r.range(-0.4, 0.4), k * 1.2, k * r.range(0.6, 1), k), seed: seed() });
  }
  for (let i = 0; i < 900 && small.length < 300; i++) {
    const x = r.range(-90, 80), z = r.range(20, 100), s = inland(x, z), k = Math.pow(r(), 3) * 1.5 + 0.18;
    if (s < -5 || s > 32 || toTrail(x, z) < 1.4 + k || inWay(x, z, 99, 2.4) || wild(x * 0.06 + 3, z * 0.06) < 0.12) continue;
    small.push({ m: at(x, ground(x, z) + k * 0.1, z, r() * TAU, r.range(-0.4, 0.4), r.range(-0.4, 0.4), k * 1.2, k * r.range(0.6, 1), k), seed: seed() });
  }
  const half = (l, k) => l.filter((_, i) => i % 2 === k);
  put(rest, stone(3, 6), rockMat, half(big, 0));
  put(rest, stone(8, 6), rockMat, half(big, 1));
  put(rest, stone(5, 3), rockMat, half(small, 0));
  put(rest, stone(6, 3), rockMat, half(small, 1));

  land.finish(discs);
  return { leaf, crown, rockMat, culler: new Culler(copies), parts: [rest, walk, home].map((group) => ({ group, fixed: true })) };
}
