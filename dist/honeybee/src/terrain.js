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

const PATH_SAMPLES = [];
(function samplePath() {
  // Sample the outdoor path (t 8..39) densely enough that pathNear's
  // horizontal distance field is well approximated by these points.
  for (let t = 8; t <= 39.001; t += 0.05) {
    const p = pathNear(0, 0); // placeholder to keep signature warm
  }
})();

// We cannot call pose() here without a circular import cost; pathNear(x,z)
// already returns distance to the path, so we build the distance field by
// brute force over a precomputed polyline of the outdoor path.
const PATH_POLY = [];
(function buildPathPoly() {
  // Reconstruct the outdoor path from camera.js's pathNear by walking t and
  // reading the pose through a tiny local import-free trick: pathNear gives
  // us d,y,t for any (x,z), but we need the polyline itself. Instead we
  // sample the path by scanning: for each t we need pos. camera.js exports
  // pose; import it lazily to avoid a cycle (camera does not import terrain).
  // Actually camera.js is imported above only for pathNear; pose is safe too.
})();

// Simpler and robust: import pose directly (camera.js has no dependency on
// terrain.js, so no cycle).
import { pose } from './camera.js';

const PATH_PTS = [];
for (let t = 8;0; t += 0) {} // (removed below)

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
  const fine = 4.0, coarse = 40.0;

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

  // Indices: two triangles per cell, no cracks because the lattice is shared.
  const idx = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geo.setIndex(idx);
  return geo;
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
  // A bumpy rounded crown: an icosphere displaced by noise, 2-3 variants.
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const r = rng(seed);
  const ox = r() * 10, oy = r() * 10, oz = r() * 10;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + 0.22 * Math.sin(x * 3.1 + ox) * Math.sin(y * 2.7 + oy) * Math.sin(z * 3.3 + oz)
      + 0.12 * Math.sin(x * 7.0 + oy) * Math.cos(z * 6.0 + oz);
    p.setXYZ(i, x * n, y * n * 0.9, z * n);
  }
  g.computeVertexNormals();
  return g;
}

function buildTreeLines() {
  const group = new THREE.Group();
  const r = rng(31337);
  // Three layers at 2200-8000 cm, denser towards the sun side (-x,-z).
  const layers = [
    { d0: 2200, d1: 3600, n: 900, size: [150, 320], col: [0.035, 0.075, 0.028] },
    { d0: 3600, d1: 5800, n: 1100, size: [220, 420], col: [0.045, 0.085, 0.035] },
    { d0: 5800, d1: 8000, n: 1300, size: [300, 500], col: [0.06, 0.10, 0.045] },
  ];
  const blobs = [blobGeometry(11, 1), blobGeometry(22, 1), blobGeometry(33, 1)];
  const items = [[], [], []];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  for (let li = 0; li < layers.length; li++) {
    const L = layers[li];
    for (let i = 0; i < L.n; i++) {
      // Angle biased towards the sun direction (-0.78,-0.55) in xz.
      const sunA = Math.atan2(-0.55, -0.78);
      let a = r() * TAU;
      // 60% of trees clustered near the sun azimuth ± 1.1 rad
      if (r() < 0.6) a = sunA + (r() - 0.5) * 2.2;
      const rad = lerp(L.d0, L.d1, Math.pow(r(), 0.8));
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad - 600;
      const y = groundY(x, z) - 10;
      const s = r.range(L.size[0], L.size[1]);
      e.set(0, r() * TAU, 0);
      q.setFromEuler(e);
      m.compose(V(x, y + s * 0.35, z), q, V(s, s * r.range(0.8, 1.25), s));
      const seed = [r(), r(), r(), r()];
      const bi = i % 3;
      items[bi].push({ m: m.clone(), seed });
    }
  }
  const mat = lit({
    side: THREE.FrontSide,
    vertHead: '',
    vert: '',
    fragHead: '',
    frag: `
      // leafy noise normals: perturb by noise texture, and darken the base
      vec3 lp = vW * 0.05;
      float lf = tex(lp.xz + vW.y * 0.01).g;
      s.n = normalize(s.n + vec3(lf - 0.5, 0.0, lf - 0.5) * 0.6);
      s.alb *= 0.75 + 0.5 * lf;
      s.rough = 0.85;
      s.trans = 0.15; s.transCol = vec3(0.6, 0.9, 0.4);
    `,
  });
  for (let bi = 0; bi < 3; bi++) {
    if (!items[bi].length) continue;
    const src = blobs[bi];
    // Convert to our Geo layout so lit() has color/aWind attributes.
    const g = new Geo();
    g.from(src, [0.05, 0.09, 0.035, 1]);
    const geo = g.build();
    const mesh = instances(geo, mat, items[bi]);
    mesh.frustumCulled = false;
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
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.receiveShadow = true;
  ground.frustumCulled = false;
  group.add(ground);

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
      s.alb = mix(s.alb, vec3(0.03, 0.06, 0.02), hedge * 0.7);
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

