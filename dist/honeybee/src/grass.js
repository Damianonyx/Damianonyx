import * as THREE from 'three';
import { lit, U, casts } from './shared.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { rng, clamp, lerp, smooth, TAU, DEG, noise1 } from './util.js';
import { groundY, groundN, streamDist, streamS, streamPoint, SUN, SF, WEB, DRIP, HIVE } from './layout.js';
import { pathNear, pose } from './camera.js';

// ---------------------------------------------------------------------------
// grass.js — towering meadow grass, seed heads, clover, dandelions, dew.
// from 5 to 39.6. Budget: 650k triangles in view.
// ---------------------------------------------------------------------------

// --- blade geometry ---------------------------------------------------------

// Near blade: 15 segments, V-fold cross-section (3 vertices across), tapering,
// curved over by its own weight, sometimes kinked or with a brown tip.
function bladeGeometry(seed, segs, wide) {
  const r = rng(seed);
  const g = new Geo();
  const W = r.range(0.010, 0.017);   // width against a height of 1
  const bend = r.range(0.12, 0.75);  // how far the tip leans over
  const kink = r() < 0.13 ? r.range(0.3, 0.75) : 0, kinkAt = r.range(0.45, 0.7);
  const twist = r.range(-0.9, 0.9), dry = r() < 0.3 ? r.range(0.4, 1) : r() * 0.25, fold = wide ? 0.45 : 0;
  const own = r();  // each blade meets the wind as one: no sampling along its length
  // walk up the midrib: the lean grows with height, a kink breaks it over
  let y = 0, z = 0, lean = r.range(0, 0.12);
  const rows = [];
  for (let j = 0; j <= segs; j++) {
    const t = j / segs, ds = 1 / segs;
    const a = lean + bend * t * t * 1.6 + kink * smooth(kinkAt - 0.25, kinkAt + 0.25, t);
    if (j) (y += Math.cos(a) * ds), (z += Math.sin(a) * ds);
    // narrow sheath, widest at a third, long taper to a fine point
    const w = W * (0.55 + 0.45 * smooth(0, 0.3, t)) * Math.pow(Math.max(0, 1 - Math.pow(t, 2.6)), 0.8) + 0.0004;
    const q = twist * t, cx = Math.cos(q), sx = Math.sin(q);
    // across the blade, and out of its face
    const X = [cx, -Math.sin(a) * sx, Math.cos(a) * sx], N = [-sx, -Math.sin(a) * cx, Math.cos(a) * cx];
    const row = [];
    for (const u of wide ? [-1, 0, 1] : [-1, 1]) {
      const d = wide && u === 0 ? -W * 0.3 * (1 - t) : 0;
      const p = [X[0] * u * w * 0.5 + N[0] * d, y + X[1] * u * w * 0.5 + N[1] * d, z + X[2] * u * w * 0.5 + N[2] * d];
      const n = [N[0] - X[0] * u * fold, N[1] - X[1] * u * fold, N[2] - X[2] * u * fold];
      row.push(g.vert(p, n, u * 0.5 + 0.5, t, [dry, own, 1, 1]));
    }
    rows.push(row);
  }
  for (let j = 1; j < rows.length; j++)
    for (let i = 1; i < rows[0].length; i++) g.quad(rows[j - 1][i - 1], rows[j - 1][i], rows[j][i], rows[j][i - 1]);
  return g;
}

// A clump: several blades as one instance. Near ~5 blades, far ~5.
function clumpGeometry(seed, blades, segs, wide) {
  const r = rng(seed);
  const g = new Geo();
  for (let b = 0; b < blades; b++) {
    const bg = bladeGeometry(seed * 100 + b, segs, wide);
    const ang = r() * TAU;
    const rad = r.range(0, 0.05);
    const h = r.range(0.6, 1.1);
    const lean = r.range(0, 0.3);
    const m = at(Math.cos(ang) * rad, 0, Math.sin(ang) * rad, ang + r.range(-0.9, 0.9), lean, r.range(-0.12, 0.12), h);
    g.add(bg, m);
  }
  return g;
}

// --- placement --------------------------------------------------------------

function plant() {
  const group = new THREE.Group();
  const over = new THREE.Group();
  const r = rng(20240501);

  // We place clumps on a jittered grid whose spacing depends on distance to
  // the outdoor path. Density highest within 140 cm of the path between
  // t 8.6 and 16, thinning to 600 cm. Also along the return path (t 31..36).
  // We use pathNear(x,z) to get d, y, t.

  // Precompute a coarse distance field by sampling pathNear on a grid.
  // pathNear is cheap enough at load; we call it per candidate cell.

  const nearClumps = []; // {m, seed}
  const _v = new THREE.Vector3();
  // points along the blades of each clump shape, for keeping the path clear
  const ribs = [0, 1, 2, 3, 4].map((i) => {
    const p = clumpGeometry(1000 + i * 37, 5, 9, true).p, pts = [];
    for (let k = 9 * 3; k < p.length; k += 9) pts.push(new THREE.Vector3(p[k], p[k + 1], p[k + 2]));
    return pts;
  });
  const farClumps = [];
  const dewItems = [];
  const seedHeads = [];
  const cloverItems = [];
  const dandelionItems = [];
  const clockItems = [];

  // Domain: the meadow around the outbound and return paths.
  const X0 = -700, X1 = 900, Z0 = -1500, Z1 = 200;

  // Jittered grid with spacing that grows with distance from the path.
  // We walk a grid at 5.5 cm near the path, 12 cm at 3 m, 25 cm at 6 m.
  // To avoid a huge number of cells, we first mark coarse cells and refine
  // near the path.

  // Step 1: coarse pass to find cells near the path.
  const coarse = 25;
  const nearCells = [];
  for (let x = X0; x <= X1; x += coarse) {
    for (let z = Z0; z <= Z1; z += coarse) {
      const pn = pathNear(x, z);
      if (pn.d < 620) nearCells.push([x, z, pn.d, pn.y, pn.t]);
    }
  }

  // Step 2: for each coarse cell, place clumps at a spacing based on d.
  const placeClump = (x, z, d, py, t) => {
    // Skip stream (reeds belong to someone else).
    if (streamDist(x, z) < 70) return;
    // None under the hive.
    if (Math.abs(x) < 30 && Math.abs(z) < 32) return;
    // In front of the landing board keep to 15 cm height for z > -75, |x| < 25.
    const lowOnly = (z > -75 && Math.abs(x) < 25);
    // Sparse in the flower field (x 40..460, z -1330..-880): shorter.
    const inField = (x > 40 && x < 460 && z > -1330 && z < -880);

    // Density: highest within 140 cm of the path between t 8.6 and 16.
    const outbound = (t > 8.6 && t < 16);
    const returnPath = (t > 31 && t < 36);
    let dens = 0;
    if (d < 140 && outbound) dens = 0.42;
    else if (d < 600) dens = lerp(0.42, 0.15, smooth(140, 600, d));
    if (returnPath && d < 200) dens = Math.max(dens, 0.4);
    if (inField) dens *= 0.25;
    if (r() > dens) return;

    // Spacing: 5.5 cm near the path, 12 cm at 3 m, 25 cm at 6 m.
    const spacing = d < 150 ? 5.5 : d < 300 ? 12 : 25;
    // Jitter within the coarse cell.
    const jx = x + (r() - 0.5) * coarse;
    const jz = z + (r() - 0.5) * coarse;
    // One clump per coarse cell at most (keeps count sane).
    const gy = groundY(jx, jz);
    const gn = groundN(jx, jz);

    // Height: 30-70 cm tall near, shorter in the field, low in front of the board.
    let h = r.range(30, 70);
    if (inField) h = r.range(20, 40);
    if (lowOnly) h = Math.min(h, 15);
    // Return path overhead: blades 25-45 cm.
    if (returnPath && d < 200) h = r.range(25, 45);

    // Near the camera path (d < 5.5): no blade that would rise into the
    // path's height -6..+30. At 5.5-20 cm they are welcome, taller than the
    // path height so they tower over us.
    if (d < 5.5) {
      // Keep blades below path height - 6 or above + 30; simplest: skip.
      return;
    }
    if (d < 20) {
      // Tower over the path: ensure height above path height.
      h = Math.max(h, py + 35);
    }

    const s = h; // the clump's blades are one unit tall
    const e = new THREE.Euler(gn.x * 0.3, r() * TAU, gn.z * 0.3);
    const q = new THREE.Quaternion().setFromEuler(e);
    const m = new THREE.Matrix4().compose(V(jx, gy, jz), q, V(s * r.range(0.8, 1.4), s, s * r.range(0.8, 1.4)));
    // Nothing may cross the flight line: turn a clump that does, or drop it.
    if (d < 60) {
      let ok = false;
      for (let k = 0; k < 5 && !ok; k++) {
        ok = ribs[nearClumps.length % 5].every((p) => {
          _v.copy(p).applyMatrix4(m);
          const c = pathNear(_v.x, _v.z);
          return Math.abs(_v.y - c.y) > 5 || c.d > 5.2;
        });
        if (!ok) m.multiply(new THREE.Matrix4().makeRotationY(1.3));
      }
      if (!ok) return;
    }
    const seed = [r(), r(), r(), r()];
    if (d < 110) nearClumps.push({ m, seed });
    else farClumps.push({ m, seed });

    // Dew drops on blade edges and tips, 2500 near the path between t 10 and 16.
    if (d < 120 && t > 9.5 && t < 16.5 && r() < 0.5) {
      const dr = r.range(0.06, 0.22);
      const dx = jx + r.range(-2, 2), dz = jz + r.range(-2, 2);
      const dy = gy + r.range(0.3, 0.95) * h;
      const dm = new THREE.Matrix4().compose(V(dx, dy, dz), new THREE.Quaternion(), V(dr, dr, dr));
      dewItems.push({ m: dm, seed: [r(), r(), r(), r()] });
    }
  };

  for (const [x, z, d, py, t] of nearCells) {
    // Refine: place a few clumps per coarse cell depending on spacing.
    const spacing = d < 150 ? 5.5 : d < 300 ? 12 : 25;
    const per = Math.max(1, Math.round((coarse / spacing) * (coarse / spacing)));
    for (let k = 0; k < per; k++) placeClump(x, z, d, py, t);
  }

  // Far patches: broad patches of coarse far clumps up to 2000 cm, scaled x2.
  for (let x = X0; x <= X1; x += 25) {
    for (let z = Z0; z <= Z1; z += 25) {
      const d = pathNear(x, z).d;
      if (d < 600 || d > 2000) continue;
      if (r() < 0.35) {
        const jx = x + (r() - 0.5) * 25, jz = z + (r() - 0.5) * 25;
        if (streamDist(jx, jz) < 70) continue;
        if (Math.abs(jx) < 30 && Math.abs(jz) < 32) continue;
        const gy = groundY(jx, jz);
        const s = r.range(38, 75);
        const m = new THREE.Matrix4().compose(V(jx, gy, jz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * TAU, 0)), V(s, s, s));
        farClumps.push({ m, seed: [r(), r(), r(), r()] });
      }
    }
  }

  // --- other meadow plants --------------------------------------------------

  // Seed heads of timothy and quaking grass on tall thin stems (60-85 cm).
  // Ribwort plantain, clover (three round leaves with pale chevrons, pink globes),
  // dandelions in flower and a few dandelion clocks near the path at
  // (-60,·,-300), (45,·,-480) and others.

  const plantSpots = [
    [-60, -300], [45, -480], [-30, -380], [80, -560], [-100, -640],
    [120, -720], [-150, -820], [200, -900], [-200, -1000], [60, -260],
  ];
  for (const [px, pz] of plantSpots) {
    for (let k = 0; k < 6; k++) {
      const x = px + r.range(-25, 25), z = pz + r.range(-25, 25);
      if (streamDist(x, z) < 70) continue;
      const gy = groundY(x, z);
      const kind = r();
      if (kind < 0.4) {
        // timothy / quaking grass seed head
        const h = r.range(60, 85);
        const m = new THREE.Matrix4().compose(V(x, gy, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * TAU, 0)), V(1, h / 70, 1));
        seedHeads.push({ m, seed: [r(), r(), r(), r()] });
      } else if (kind < 0.7) {
        // clover: three round leaves + pink globe
        const m = new THREE.Matrix4().compose(V(x, gy, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * TAU, 0)), V(1, 1, 1));
        cloverItems.push({ m, seed: [r(), r(), r(), r()] });
      } else {
        // dandelion in flower
        const m = new THREE.Matrix4().compose(V(x, gy, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * TAU, 0)), V(1, 1, 1));
        dandelionItems.push({ m, seed: [r(), r(), r(), r()] });
      }
    }
  }
  // A few dandelion clocks (sphere of ~120 parachutes).
  for (const [px, pz] of plantSpots) {
    if (r() < 0.5) {
      const x = px + r.range(-15, 15), z = pz + r.range(-15, 15);
      if (streamDist(x, z) < 70) continue;
      const gy = groundY(x, z);
      const m = new THREE.Matrix4().compose(V(x, gy + 40, z), new THREE.Quaternion(), V(1, 1, 1));
      clockItems.push({ m, seed: [r(), r(), r(), r()] });
    }
  }

  // --- geometries -----------------------------------------------------------

  // 5 clump shapes, near (15 segs, 3 across) and far (7 segs, 1 across).
  const nearClumpGeos = [];
  const farClumpGeos = [];
  for (let i = 0; i < 5; i++) {
    nearClumpGeos.push(clumpGeometry(1000 + i * 37, 5, 15, true).build());
    farClumpGeos.push(clumpGeometry(2000 + i * 37, 5, 7, false).build());
  }

  // Split instances into 5 shape buckets.
  const nearBuckets = [[], [], [], [], []];
  const farBuckets = [[], [], [], [], []];
  for (let i = 0; i < nearClumps.length; i++) nearBuckets[i % 5].push(nearClumps[i]);
  for (let i = 0; i < farClumps.length; i++) farBuckets[i % 5].push(farClumps[i]);

  // --- materials ------------------------------------------------------------

  const grassMat = lit({
    side: THREE.DoubleSide,
    vertHead: `
      // wind sway scaled by height squared; blades near the path are pushed
      // aside a little when the bee passes (within 9 cm of the camera).
      uniform vec3 uCam;
    `,
    vert: `
      float hgt = uv.y; // 0..1 along the blade
      float sw = hgt * hgt;
      vec3 off = sway(M[3].xyz + vec3(vC.g - .5, 0., fract(vC.g*7.) - .5)*20., sw * length(M[1].xyz) * .22);
      // bee push: within 9 cm of the camera, push aside
      vec2 dxz = w.xz - uCam.xz;
      float dd = length(dxz);
      float push = (1.0 - smooth(0.0, 9.0, dd)) * sw * 1.6 * (1. - smooth(6., 14., abs(w.y - uCam.y)));
      off.xz += normalize(dxz + 1e-4) * push;
      w.xyz += off;
      // parallel veins and midrib by shader within 60 cm distance
      vUv = uv;
    `,
    fragHead: `
      uniform vec3 uCam;
    `,
    frag: `
      // parallel veins and a pale midrib, only where a pixel can resolve them
      float near = smoothstep(45., 8., dist);
      float rib = exp(-pow((vUv.x - .5)*14., 2.));
      float vein = sin(vUv.x*75.)*near;
      float mot = tex(vec2(vUv.y*3. + vS.x*9., vUv.x*.6 + vS.y*5.)).r;
      s.alb = mix(vec3(.018, .034, .008), mix(vec3(.040, .105, .016), vec3(.085, .150, .026), vUv.y), smoothstep(0., .35, vUv.y));
      s.alb *= .75 + .5*mot + .10*vein;
      s.alb = mix(s.alb, vec3(.055, .125, .05), .4*vS.z);            // some clumps bluer
      float straw = smoothstep(.55, 1., vC.r*.9 + vUv.y*.5*vC.r + (mot - .5)*.5 + .12*vS.w);
      s.alb = mix(s.alb, vec3(.24, .175, .075), straw*.85);
      s.alb = mix(s.alb, s.alb*1.35 + vec3(.012, .018, .004), rib*.6);
      s.n = normalize(s.n + dFdx(vUv.x)*0. + (vec3(tex(vUv*vec2(1., 6.)).g) - .5)*.10);
      s.trans = .85 - .35*straw - .3*rib;
      s.transCol = mix(vec3(1.25, 1.45, .32), vec3(1.2, 1.0, .5), straw);
      s.rough = .42; s.spec = .045;
      s.ao = mix(.35, 1., smoothstep(0., .45, vUv.y));
    `,
  });

  // Dew material: clear, coat 1, bright.
  const dewMat = lit({
    side: THREE.FrontSide,
    vertHead: '',
    vert: '',
    fragHead: '',
    frag: `
      s.alb = vec3(0.9, 0.95, 1.0);
      s.rough = 0.02;
      s.coat = 1.0;
      s.spec = 0.1;
      s.a = 0.55;
    `,
    blend: true,
  });

  // Seed head material: thin stem + head, back-lit.
  const seedMat = lit({
    side: THREE.DoubleSide,
    vertHead: '',
    vert: '',
    fragHead: '',
    frag: `
      s.alb = mix(vec3(0.05, 0.08, 0.02), vec3(0.18, 0.15, 0.06), vUv.y);
      s.trans = 0.6; s.transCol = vec3(1.2, 1.1, 0.5);
      s.rough = 0.7;
    `,
  });

  // Clover material: three round leaves with pale chevrons, pink globes.
  const cloverMat = lit({
    side: THREE.DoubleSide,
    vertHead: '',
    vert: '',
    fragHead: '',
    frag: `
      vec2 p = vUv;
      float chev = smooth(0.4, 0.5, abs(p.x - 0.5) + abs(p.y - 0.5));
      s.alb = mix(vec3(0.03, 0.09, 0.02), vec3(0.35, 0.45, 0.25), chev * 0.6);
      // pink globe at the centre of the instance
      float d = length(vW.xz - floor(vW.xz));
      s.trans = 0.4; s.transCol = vec3(1.0, 0.7, 0.8);
      s.rough = 0.6;
    `,
  });

  // Dandelion flower material: yellow petals, back-lit.
  const dandelionMat = lit({
    side: THREE.DoubleSide,
    vertHead: '',
    vert: '',
    fragHead: '',
    frag: `
      s.alb = vec3(0.55, 0.42, 0.05);
      s.trans = 0.5; s.transCol = vec3(1.3, 1.1, 0.3);
      s.rough = 0.5;
    `,
  });

  // Dandelion clock material: delicate white parachutes, back-lit.
  const clockMat = lit({
    side: THREE.DoubleSide,
    vertHead: '',
    vert: '',
    fragHead: '',
    frag: `
      s.alb = vec3(0.85, 0.85, 0.8);
      s.trans = 0.9; s.transCol = vec3(1.2, 1.2, 1.1);
      s.rough = 0.8;
      s.a = 0.7;
    `,
    blend: true,
  });

  // --- meshes ---------------------------------------------------------------

  const culler = new Culler([]);
  const nearMeshes = [];
  const farMeshes = [];
  for (let i = 0; i < 5; i++) {
    if (nearBuckets[i].length) {
      const m = instances(nearClumpGeos[i], grassMat, nearBuckets[i]);
      m.frustumCulled = false;
      group.add(m);
      nearMeshes.push(m);
      // Only blades within 220 cm of the path cast shadows (near sun map).
      // We mark the whole near mesh as a caster; the shadow camera is tight.
      casts(m);
    }
    if (farBuckets[i].length) {
      const m = instances(farClumpGeos[i], grassMat, farBuckets[i]);
      m.frustumCulled = false;
      group.add(m);
      farMeshes.push(m);
    }
  }

  // Dew drops: small spheres.
  if (dewItems.length) {
    const dg = new THREE.IcosahedronGeometry(1, 1);
    const g = new Geo();
    g.from(dg);
    const dgeo = g.build();
    const dm = instances(dgeo, dewMat, dewItems);
    dm.frustumCulled = false;
    over.add(dm);
  }

  // Seed heads: a thin stem + a spike.
  {
    const g = new Geo();
    // stem
    g.tube([V(0, 0, 0), V(0.02, 0.5, 0), V(0, 1, 0)], 0.012, 6, [0.05, 0.08, 0.02, 1]);
    // spike: a series of small ellipsoids along the top
    for (let i = 0; i < 8; i++) {
      const t = 0.55 + i * 0.055;
      g.ellipsoid(0, t, 0, 0.05, 0.09, 0.05, 5, 4, [0.16, 0.13, 0.05, 1]);
    }
    const sgeo = g.build();
    const sm = instances(sgeo, seedMat, seedHeads);
    sm.frustumCulled = false;
    group.add(sm);
  }

  // Clover: three round leaves + a pink globe.
  {
    const g = new Geo();
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU;
      const x = Math.cos(a) * 0.18, z = Math.sin(a) * 0.18;
      g.ellipsoid(x, 0.05, z, 0.16, 0.03, 0.16, 7, 5, [0.03, 0.09, 0.02, 1]);
    }
    // pink globe
    g.ellipsoid(0, 0.16, 0, 0.09, 0.09, 0.09, 7, 5, [0.55, 0.25, 0.35, 1]);
    const cgeo = g.build();
    const cm = instances(cgeo, cloverMat, cloverItems);
    cm.frustumCulled = false;
    group.add(cm);
  }

  // Dandelion in flower: a yellow disc of petals.
  {
    const g = new Geo();
    // stem
    g.tube([V(0, 0, 0), V(0, 0.6, 0), V(0, 1, 0)], 0.015, 5, [0.05, 0.09, 0.02, 1]);
    // petals: a ring of small ellipsoids
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      const x = Math.cos(a) * 0.16, z = Math.sin(a) * 0.16;
      g.ellipsoid(x, 1.0, z, 0.1, 0.02, 0.05, 5, 3, [0.55, 0.42, 0.05, 1]);
    }
    g.ellipsoid(0, 1.0, 0, 0.1, 0.04, 0.1, 6, 4, [0.5, 0.38, 0.04, 1]);
    const dgeo = g.build();
    const dm = instances(dgeo, dandelionMat, dandelionItems);
    dm.frustumCulled = false;
    group.add(dm);
  }

  // Dandelion clocks: a sphere of ~120 parachutes.
  {
    const g = new Geo();
    // stem
    g.tube([V(0, 0, 0), V(0, 0.7, 0), V(0, 1, 0)], 0.012, 5, [0.06, 0.09, 0.03, 1]);
    // parachutes: thin lines radiating from the centre
    const rr = rng(555);
    for (let i = 0; i < 120; i++) {
      const a = rr() * TAU, b = Math.acos(rr() * 2 - 1);
      const x = Math.sin(b) * Math.cos(a), y = Math.cos(b), z = Math.sin(b) * Math.sin(a);
      const tip = V(x * 0.22, 1.0 + y * 0.22, z * 0.22);
      g.tube([V(0, 1.0, 0), tip], 0.003, 2, [0.85, 0.85, 0.8, 1]);
    }
    const cgeo = g.build();
    const cm = instances(cgeo, clockMat, clockItems);
    cm.frustumCulled = false;
    over.add(cm);
  }

  // --- culling --------------------------------------------------------------

  // Culler with near swap ~110 cm. We build entries pairing near and far
  // meshes of the same shape bucket. The Culler keeps only visible instances
  // front to back and picks a level of detail.
  const entries = [];
  for (let i = 0; i < 5; i++) {
    if (nearMeshes[i] || farMeshes[i]) {
      entries.push({ near: nearMeshes[i] || farMeshes[i], far: farMeshes[i] || null, swap: 110, max: 2200 });
    }
  }
  const grassCuller = new Culler(entries);

  // --- update ---------------------------------------------------------------

  const camPos = new THREE.Vector3();
  const update = (t, camera, view) => {
    camPos.copy(camera.position);
    U.uCam.value.copy(camPos);
    grassCuller.see(camera, 0.5);
  };

  return {
    group,
    over,
    from: 5,
    to: 39.6,
    update,
    cull(camera) {
      grassCuller.see(camera, 0.5);
    },
  };
}

export async function buildGrass(ctx) {
  await ctx.breathe();
  return plant();
}

