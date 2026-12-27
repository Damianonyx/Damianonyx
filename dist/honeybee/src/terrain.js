import * as THREE from 'three';
import { lit, U, casts } from './shared.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { rng, clamp, lerp, smooth, TAU, DEG } from './util.js';
import { groundY, groundN, streamDist, streamS, streamPoint, SUN, SF, WEB, DRIP, HIVE } from './layout.js';
import { pathNear } from './camera.js';

// ---------------------------------------------------------------------------
// terrain.js — the meadow floor, the rolling countryside beyond it, and the
// three misty tree lines. Everything is static; from = 0, fixed: true.
// Budget: ground ≤ 160k tris, far ring + trees ≤ 150k tris.
// ---------------------------------------------------------------------------

const GROUND_X0 = -1500, GROUND_X1 = 1500, GROUND_Z0 = -2600, GROUND_Z1 = 900;

// --- ground height field ----------------------------------------------------
// Adaptive grid: fine (≈4 cm) within 150 cm of the outdoor flight path,
// coarsening outward. Built once at load by sampling pathNear on a coarse
// lattice of path parameters. No cracks: one shared vertex lattice.

import { pose } from './camera.js';

const PATH_PTS = [];

// Build the polyline once.
(function () {
  PATH_PTS.length = 0;
  for (let t = 8; t <= 39.0001; t += 0.04) {
    const p = pose(t).pos;
    PATH_PTS.push(p.x, p.z);
  }
})();

function distToPath(x, z) {
  // Coarse distance to the outdoor polyline (horizontal). Used only at load
  // to choose grid resolution and to place grass; the per-frame culling uses
  // pathNear from camera.js.
  let best = 1e9;
  const n = PATH_PTS.length / 2;
  for (let i = 0; i < n; i++) {
    const dx = x - PATH_PTS[i * 2], dz = z - PATH_PTS[i * 2 + 1];
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// --- ground mesh ------------------------------------------------------------

function buildGroundMesh() {
  // Non-uniform 1D axes: fine near the path corridor, coarse at the edges.
  // We build the axis by walking from the path outward in both x and z.
  const xs = [];
  const zs = [];

  // Collect candidate coordinates: a fine lattice near the path bounding box
  // plus a coarse lattice over the whole domain, merged and sorted.
  const fine = 6.0, coarse = 40.0;

  // Path bounding box (outdoor portion).
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (let i = 0; i < PATH_PTS.length; i += 2) {
    const x = PATH_PTS[i], z = PATH_PTS[i + 1];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  // Pad the fine region a little.
  const pad = 160;
  const fx0 = minX - pad, fx1 = maxX + pad, fz0 = minZ - pad, fz1 = maxZ + pad;

  // Fine axis inside the padded box, coarse outside.
  for (let x = GROUND_X0; x <= GROUND_X1 + 1e-6; x += coarse) xs.push(x);
  for (let x = Math.max(GROUND_X0, fx0); x <= Math.min(GROUND_X1, fx1) + 1e-6; x += fine) xs.push(x);
  for (let z = GROUND_Z0; z <= GROUND_Z1 + 1e-6; z += coarse) zs.push(z);
  for (let z = Math.max(GROUND_Z0, fz0); z <= Math.min(GROUND_Z1, fz1) + 1e-6; z += fine) zs.push(z);

  const uniq = (a) => { a.sort((p, q) => p - q); const o = [a[0]]; for (let i = 1; i < a.length; i++) if (a[i] - o[o.length - 1] > 1e-4) o.push(a[i]); return o; };
  const X = uniq(xs), Z = uniq(zs);

  const nx = X.length, nz = Z.length;
  const g = new Geo();
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 4);
  const uv = new Float32Array(nx * nz * 2);
  const nor = new Float32Array(nx * nz * 3);

  // Bake stream distance and a soil/moss/litter blend into vertex colours.
  const r = rng(90210);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = X[i], z = Z[j];
      const y = groundY(x, z);
      const k = (j * nx + i);
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      const n = groundN(x, z);
      nor[k * 3] = n.x; nor[k * 3 + 1] = n.y; nor[k * 3 + 2] = n.z;
      uv[k * 2] = x * 0.02; uv[k * 2 + 1] = z * 0.02;

      // Colour: damp dark soil base, moss and clover green patches, dead
      // grass litter, pebbles and mud along the stream banks.
      const sd = streamDist(x, z);
      const bank = smooth(70, 8, Math.abs(sd)); // 1 near the water, 0 away
      const wet = smooth(30, 2, Math.abs(sd));
      const n1 = r(); // per-vertex variation (baked, deterministic)
      const n2 = r();
      // soil
      let cr = 0.055, cg = 0.040, cb = 0.026;
      // moss / clover green patches
      const moss = smooth(0.45, 0.75, n1 * 0.6 + n2 * 0.4);
      cr = lerp(cr, 0.045, moss); cg = lerp(cg, 0.105, moss); cb = lerp(cb, 0.022, moss);
      // dead litter
      const lit = smooth(0.55, 0.85, n2 * 0.7 + n1 * 0.3);
      cr = lerp(cr, 0.115, lit); cg = lerp(cg, 0.085, lit); cb = lerp(cb, 0.038, lit);
      // stream bank mud and pebbles
      cr = lerp(cr, 0.075, bank * 0.8); cg = lerp(cg, 0.062, bank * 0.8); cb = lerp(cb, 0.048, bank * 0.8);
      const peb = smooth(0.6, 0.9, n1) * bank;
      cr = lerp(cr, 0.16, peb); cg = lerp(cg, 0.15, peb); cb = lerp(cb, 0.13, peb);
      // wet sheen is handled by roughness in the shader via vC.a
      const a = clamp(1 - wet * 0.7);
      col[k * 4] = cr; col[k * 4 + 1] = cg; col[k * 4 + 2] = cb; col[k * 4 + 3] = a;
    }
  }

  // Tiles share one lattice, so there are no cracks; what is behind us is skipped.
  const tiles = [], NT = 40;
  for (let tj = 0; tj < nz - 1; tj += NT) for (let ti = 0; ti < nx - 1; ti += NT) {
    const idx = [];
    for (let j = tj; j < Math.min(tj + NT, nz - 1); j++) for (let i = ti; i < Math.min(ti + NT, nx - 1); i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const map = new Map(), pick = { position: [pos, 3], normal: [nor, 3], uv: [uv, 2], color: [col, 4] };
    for (const k of idx) if (!map.has(k)) map.set(k, map.size);
    const geo = new THREE.BufferGeometry();
    for (const name in pick) {
      const [src, n] = pick[name], out = new Float32Array(map.size * n);
      for (const [k, to] of map) for (let c = 0; c < n; c++) out[to * n + c] = src[k * n + c];
      geo.setAttribute(name, new THREE.BufferAttribute(out, n));
    }
    geo.setIndex(idx.map((k) => map.get(k)));
    geo.computeBoundingSphere();
    tiles.push(geo);
  }
  return tiles;
}

// --- far countryside --------------------------------------------------------

function buildFarRing() {
  // A ring of rolling hills from ~1600 cm out to 9000 cm, height up to 700.
  // Radial grid: 96 angular x 40 radial ≈ 7.7k quads ≈ 15k tris.
  const A = 110, R = 46;
  const g = new Geo();
  const r = rng(4242);
  const inner = 1500, outer = 9000;
  const verts = [];
  for (let j = 0; j <= R; j++) {
    const rt = j / R;
    const rad = lerp(inner, outer, Math.pow(rt, 1.35));
    for (let i = 0; i <= A; i++) {
      const a = (i / A) * TAU;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad - 600;
      // Rolling hills: gentle near, taller far. Noise from a few sines.
      const h1 = Math.sin(x * 0.0016 + 1.3) * Math.cos(z * 0.0013 - 0.7);
      const h2 = Math.sin(x * 0.004 - 2.1) * Math.sin(z * 0.0035 + 0.4);
      const h3 = Math.sin(x * 0.011 + 0.2) * Math.cos(z * 0.009 + 1.1);
      const amp = lerp(40, 620, smooth(0, 1, rt));
      let y = groundY(x, z) * (1 - smooth(0, 0.25, rt)) + (h1 * 0.6 + h2 * 0.3 + h3 * 0.1) * amp;
      y = Math.max(y, -20);
      verts.push(x, y, z);
    }
  }
  const row = A + 1;
  const pos = [], nor = [], uv = [], col = [];
  const rr = rng(777);
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < A; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      // two triangles
      for (const k of [a, c, b, b, c, d]) {
        const x = verts[k * 3], y = verts[k * 3 + 1], z = verts[k * 3 + 2];
        pos.push(x, y, z);
        // normal from finite differences of the height field
        const e = 6;
        const hx = (Math.sin((x + e) * 0.0016 + 1.3) * Math.cos(z * 0.0013 - 0.7) - Math.sin((x - e) * 0.0016 + 1.3) * Math.cos(z * 0.0013 - 0.7));
        const hz = (Math.sin(x * 0.0016 + 1.3) * Math.cos((z + e) * 0.0013 - 0.7) - Math.sin(x * 0.0016 + 1.3) * Math.cos((z - e) * 0.0013 - 0.7));
        const n = V(-hx * 0.6, 1, -hz * 0.6).normalize();
        nor.push(n.x, n.y, n.z);
        uv.push(x * 0.01, z * 0.01);
        // meadow green and gold fields, hedges: patchwork by noise
        const f = rr();
        const gold = smooth(0.5, 0.8, f);
        let cr = lerp(0.05, 0.14, gold), cg = lerp(0.11, 0.12, gold), cb = lerp(0.02, 0.03, gold);
        // haze tint handled by fog in shader
        col.push(cr, cg, cb, 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  return geo;
}

// --- tree lines -------------------------------------------------------------

function blobGeometry(seed, detail) {
  // A crown: a ball swollen into boughs, narrower towards the ground.
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, nor = g.attributes.normal;
  const r = rng(seed), o = [r() * 10, r() * 10, r() * 10], tall = r.range(0.9, 1.35);
  const at = (x, y, z) => {
    const n = 1 + 0.26 * Math.sin(x * 3.1 + o[0]) * Math.sin(y * 2.7 + o[1]) * Math.sin(z * 3.3 + o[2]) + 0.13 * Math.sin(x * 7 + o[1]) * Math.cos(z * 6 + o[2]) + 0.08 * Math.sin(y * 9 + o[0]);
    const low = y < 0 ? 1 + y * 0.35 : 1;
    return V(x * n * low, y * n * tall, z * n * low);
  };
  for (let i = 0; i < p.count; i++) {
    const d = V(p.getX(i), p.getY(i), p.getZ(i)).normalize(), a = V(0.3, 1, 0.2).cross(d).normalize(), b = d.clone().cross(a), e = 0.02;
    const q = at(d.x, d.y, d.z), move = (w) => { const k = d.clone().addScaledVector(w, e).normalize(); return at(k.x, k.y, k.z).sub(q); };
    const n = move(a).cross(move(b)).normalize();
    if (n.dot(d) < 0) n.negate();
    p.setXYZ(i, q.x, q.y, q.z); nor.setXYZ(i, n.x, n.y, n.z);
  }
  return g;
}

function buildTreeLines() {
  const group = new THREE.Group();
  const r = rng(31337), SECTORS = 14;
  // Three belts, denser towards the sun side.
  const layers = [
    { d0: 2300, d1: 3600, n: 380, size: [130, 270] },
    { d0: 3600, d1: 5800, n: 480, size: [200, 380] },
    { d0: 5800, d1: 8000, n: 560, size: [280, 470] },
  ];
  const blobs = [11, 22, 33].map((s) => new Geo().from(blobGeometry(s, 3), [0.05, 0.09, 0.035, 1]).build());
  const far = [11, 22, 33].map((s) => new Geo().from(blobGeometry(s, 2), [0.05, 0.09, 0.035, 1]).build());
  const bins = new Map(), q = new THREE.Quaternion(), e = new THREE.Euler();
  layers.forEach((L, li) => {
    for (let i = 0; i < L.n; i++) {
      const sunA = Math.atan2(-0.55, -0.78);
      let a = r() * TAU;
      if (r() < 0.45) a = sunA + (r() - 0.5) * 2.2;
      const rad = lerp(L.d0, L.d1, Math.pow(r(), 0.8)), x = Math.cos(a) * rad, z = Math.sin(a) * rad - 600;
      const s = r.range(L.size[0], L.size[1]) * (r() < 0.2 ? 0.55 : 1), sy = s * r.range(0.8, 1.2);
      q.setFromEuler(e.set(r.range(-0.08, 0.08), r() * TAU, r.range(-0.08, 0.08)));
      const m = new THREE.Matrix4().compose(V(x, groundY(x, z) - 10 + sy * 0.62, z), q, V(s, sy, s));
      const key = [li, i % 3, Math.floor(((a % TAU) + TAU) % TAU / TAU * SECTORS)].join();
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push({ m, seed: [r(), r(), r(), r()] });
    }
  });
  const mat = lit({
    // leaves against the sky: the edge of the crown is eaten away by noise
    cut: `
      vec3 tv = normalize(cameraPosition - vW);
      float edge = abs(dot(normalize(vN), tv));
      float leafy = tex(vec2(atan(vW.x, vW.z + 600.)*46., vW.y*.0165) + vS.xy).g*.6 + tex(vec2(atan(vW.x, vW.z + 600.)*150., vW.y*.05)).r*.4;
      if (edge < .52*smoothstep(.36, .68, leafy)) discard;
    `,
    frag: `
      vec2 q = vec2(atan(vW.x, vW.z + 600.)*46., vW.y*.0165) + vS.xy;
      float a = tex(q).g, b = tex(q*3.1).r, c = tex(q*.35).r;
      s.n = normalize(s.n + (vec3(a, tex(q + .31).g, b) - .5)*1.5);
      s.alb = mix(vec3(.038, .070, .014), vec3(.130, .150, .032), vS.z*.6 + c*.5)*(.45 + .9*a*b*2.);
      s.ao = .35 + .65*smoothstep(.25, .6, a);
      s.rough = .8; s.trans = .5; s.transCol = vec3(1.2, 1.2, .4);
    `,
  });
  for (const [key, items] of bins) {
    const [li, bi] = key.split(',').map(Number), mesh = instances((li ? far : blobs)[bi], mat, items);
    mesh.computeBoundingSphere();
    mesh.frustumCulled = true;
    group.add(mesh);
  }
  return group;
}

// --- main builder -----------------------------------------------------------

export async function buildTerrain(ctx) {
  const group = new THREE.Group();
  group.name = 'terrain';

  await ctx.breathe();

  // Ground mesh.
  const groundGeo = buildGroundMesh();
  const groundMat = lit({
    side: THREE.FrontSide,
    vertHead: '',
    vert: '',
    fragHead: '',
    frag: `
      // damp dark soil, moss, litter, clover; pebbles and mud near the stream
      // vC.rgb carries the baked blend; vC.a carries wetness (1 dry, 0 wet).
      vec2 p = vW.xz;
      float n1 = tex(p * 0.35).r;
      float n2 = tex(p * 1.7 + 3.1).g;
      float n3 = tex(p * 6.0 + 7.7).b;
      // micro relief
      float h = n1 * 0.6 + n2 * 0.3 + n3 * 0.1;
      s.n = bump(s.n, vW, h * 0.35, 0.6);
      // colour variation on top of the baked blend
      s.alb *= 0.75 + 0.5 * n2;
      // clover green patches
      float clover = smooth(0.55, 0.8, tex(p * 0.9 + 11.0).g);
      s.alb = mix(s.alb, vec3(0.04, 0.10, 0.02), clover * 0.5);
      // short turf hides the soil, more of it the flatter we look across it
      float turf = smooth(.30, .62, n1*.55 + tex(p*.045).r*.6) * vC.a;
      float broad = tex(p*.0021 + .3).r, fl = tex(p*.021).g;
      vec3 grassy = mix(vec3(.048, .100, .014), vec3(.130, .165, .030), n2*.6 + (broad - .3)*.8) * (.6 + .7*n3);
      // from afar the flowers melt into drifts of colour
      vec3 drift = mix(vec3(.34, .27, .03), vec3(.42, .40, .36), smooth(.42, .56, tex(p*.0037 + .7).g));
      grassy = mix(grassy, drift, smooth(.55, .72, fl*.5 + broad*.55)*smooth(200., 900., dist)*.35);
      // grass stands up: seen across, it is the blades that face the sun, not the ground
      s.n = normalize(s.n + uSun*1.1*turf*smooth(30., 200., dist));
      s.alb = mix(s.alb, grassy, turf*mix(.70, .95, smooth(40., 260., dist)));
      s.trans = .6*turf; s.transCol = vec3(1.2, 1.3, .4);
      // wet sheen near water: lower roughness, add a clear coat
      float wet = 1.0 - vC.a;
      s.rough = mix(0.9, 0.25, wet);
      s.coat = wet * 0.7;
      s.spec = mix(0.03, 0.08, wet);
      // pebbles: small bright bumps
      float peb = smooth(0.72, 0.9, tex(p * 3.3 + 5.0).b);
      s.alb = mix(s.alb, vec3(0.16, 0.15, 0.13), peb * 0.6);
      s.n = bump(s.n, vW, peb * 0.5, 1.2);
    `,
  });
  for (const geo of groundGeo) group.add(new THREE.Mesh(geo, groundMat));

  await ctx.breathe();

  // Far rolling hills.
  const farGeo = buildFarRing();
  const farMat = lit({
    side: THREE.FrontSide,
    vertHead: '',
    vert: '',
    fragHead: '',
    frag: `
      // meadow green and gold fields with hedges; haze comes from fog
      float f = tex(vW.xz * 0.004).r;
      float hedge = smooth(0.48, 0.52, f) * (1.0 - smooth(0.52, 0.56, f));
      s.alb *= 0.8 + 0.4 * tex(vW.xz * 0.02).g;
      s.alb = mix(s.alb, vec3(0.05, 0.085, 0.02), hedge * 0.7);
      s.n = normalize(s.n + uSun*.9);
      s.rough = 0.9;
    `,
  });
  const far = new THREE.Mesh(farGeo, farMat);
  far.frustumCulled = false;
  group.add(far);

  await ctx.breathe();

  // Tree lines.
  const trees = buildTreeLines();
  group.add(trees);

  // A culler for the tree instances is unnecessary (they are static and far),
  // but we keep the group simple. Nothing to update per frame.

  return {
    group,
    from: 0,
    to: 45,
    fixed: true,
    update() {},
    cull() {},
  };
}

