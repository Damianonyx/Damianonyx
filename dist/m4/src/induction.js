import * as THREE from 'three';
import { M } from './materials.js';
import {
  seg, at, mergeGeos, mesh, cyl, ring, box, tube, plate, lathe, clamp, lerp
} from './geo.js';
import { bolt, boltRing } from './elements.js';

const DEG = Math.PI / 180;
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const tr = (x, y, z, extra = {}) => ({ x, y, z, ...extra });

// Front turbo serves cylinders 1-3, rear turbo cylinders 4-6.
const TURBO_DEFS = [
  {
    cx: 1.480,
    cylinders: [1, 2, 3],
    downZ: 0.115,
    downpipe: [
      [1.380, 0.485, 0.215], [1.300, 0.400, 0.250],
      [1.220, 0.290, 0.260], [1.170, 0.270, 0.250],
      [1.030, 0.215, 0.200], [0.980, 0.200, 0.115]
    ],
    cat: [[1.170, 0.270, 0.250], [1.030, 0.215, 0.200]]
  },
  {
    cx: 1.205,
    cylinders: [4, 5, 6],
    downZ: 0.055,
    downpipe: [
      [1.105, 0.485, 0.215], [1.060, 0.400, 0.120],
      [1.070, 0.260, 0.070], [0.940, 0.205, 0.040],
      [0.980, 0.200, 0.055]
    ],
    cat: [[1.070, 0.260, 0.070], [0.940, 0.205, 0.040]]
  }
];

const CHARGE = TURBO_DEFS.map((d) => ({
  inlet: [d.cx + 0.145, 0.505, 0.215],
  outlet: [d.cx + 0.100, 0.575, 0.285]
}));

const THROTTLE_POS = [1.640, 0.640, -0.055];

const EXHAUST_PIPES = [
  [
    [0.970, 0.200, 0.055], [0.900, 0.200, 0.020],
    [0.750, 0.200, -0.055], [0.300, 0.200, -0.055],
    [-0.200, 0.200, -0.055]
  ],
  [
    [0.970, 0.200, 0.115], [0.900, 0.200, 0.090],
    [0.750, 0.200, 0.055], [0.300, 0.200, 0.055],
    [-0.200, 0.200, 0.055]
  ]
];

const REAR_EXHAUST_PATHS = [
  [
    [-0.500, 0.190, -0.055], [-0.850, 0.190, -0.070],
    [-1.050, 0.185, -0.120], [-1.250, 0.180, -0.180],
    [-1.430, 0.175, -0.220], [-1.800, 0.240, -0.270],
    [-2.000, 0.300, -0.280]
  ],
  [
    [-0.500, 0.190, 0.055], [-0.850, 0.190, 0.070],
    [-1.050, 0.185, 0.120], [-1.250, 0.180, 0.180],
    [-1.430, 0.175, 0.220], [-1.800, 0.240, 0.270],
    [-2.000, 0.300, 0.280]
  ]
];

// Centreline used by the exhaust-flow effects, from the first manifold port to +Z tip.
export const EXHAUST_PATH = (() => {
  const p = [
    new THREE.Vector3(1.560, 0.620, 0.118),
    new THREE.Vector3(1.530, 0.610, 0.150),
    new THREE.Vector3(1.480, 0.575, 0.190)
  ];
  for (let i = 0; i <= 6; i++) {
    const a = 330 * DEG * i / 6;
    p.push(new THREE.Vector3(
      1.455,
      0.505 + 0.055 * Math.cos(a),
      0.215 + 0.055 * Math.sin(a)
    ));
  }
  p.push(new THREE.Vector3(1.397, 0.505, 0.215));
  for (const q of TURBO_DEFS[0].downpipe) p.push(new THREE.Vector3(...q));
  for (const q of EXHAUST_PIPES[1]) p.push(new THREE.Vector3(...q));
  p.push(new THREE.Vector3(-0.350, 0.190, 0.055));
  for (const q of REAR_EXHAUST_PATHS[1]) p.push(new THREE.Vector3(...q));
  p.push(
    new THREE.Vector3(-2.080, 0.330, 0.300),
    new THREE.Vector3(-2.240, 0.320, 0.300),
    new THREE.Vector3(-2.290, 0.315, 0.420),
    new THREE.Vector3(-2.470, 0.300, 0.420)
  );
  return p;
})();

class Batch {
  constructor() {
    this.byMaterial = new Map();
  }

  add(geo, material, transform) {
    if (transform) at(geo, transform);
    let list = this.byMaterial.get(material);
    if (!list) {
      list = [];
      this.byMaterial.set(material, list);
    }
    list.push(geo);
  }

  build(group, name) {
    let i = 0;
    for (const [material, geos] of this.byMaterial) {
      const merged = mergeGeos(geos);
      const m = mesh(merged, material, `${name}-${material.name || 'surface'}-${i++}`);
      group.add(m);
    }
  }
}

function mix3(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function rod(batch, mat, a, b, r, { rIn = 0, segs = 16 } = {}) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  if (len < 1e-7) return;
  const geo = cyl(r, len, { axis: 'y', segs, rIn });
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.normalize()));
  const mid = va.clone().add(vb).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  batch.add(geo, mat);
}

function ringBetween(batch, mat, a, b, rIn, rOut, segs = 20) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  if (len < 1e-7) return;
  const geo = ring(rIn, rOut, len, { axis: 'y', segs });
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.normalize()));
  const mid = va.clone().add(vb).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  batch.add(geo, mat);
}

function addRing(batch, mat, center, rIn, rOut, len, axis = 'x', bevel = 0) {
  batch.add(
    ring(rIn, rOut, len, { axis, segs: seg(28, 18), bevel }),
    mat,
    tr(center[0], center[1], center[2])
  );
}

function weld(batch, center, axis, r, mat = M.exhaustSteel) {
  addRing(batch, mat, center, r + 0.0002, r + 0.0022, 0.004, axis);
}

function addFlange(batch, mat, center, axis, rIn, rOut, n = 6, boltR = 0.003) {
  const transform = tr(center[0], center[1], center[2]);
  batch.add(ring(rIn, rOut, 0.008, { axis, segs: seg(28, 18) }), mat, transform);
  const bolts = boltRing(
    n,
    (rIn + rOut) * 0.52,
    bolt(boltR, 0.004, { washer: false }),
    { axis, phase: Math.PI / n }
  );
  batch.add(bolts, mat, transform);
}

function addClamp(batch, center, direction, r, mat = M.blackSteel) {
  const dir = new THREE.Vector3(...direction).normalize();
  const geo = ring(r, r + 0.003, 0.006, { axis: 'y', segs: seg(20, 14) });
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir));
  geo.translate(center[0], center[1], center[2]);
  batch.add(geo, mat);
}

function coupler(batch, a, b, rPipe) {
  rod(batch, M.rubber, a, b, rPipe + 0.004, {
    rIn: rPipe + 0.0005,
    segs: seg(20, 14)
  });
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va).normalize();
  addClamp(batch, va.clone().lerp(vb, 0.5).toArray(), dir.toArray(), rPipe + 0.004);
}

function voluteGeometry(majorR, r0, r1) {
  const points = [];
  const n = seg(36, 24);
  for (let i = 0; i <= n; i++) {
    const a = 330 * DEG * i / n;
    points.push([0, majorR * Math.cos(a), majorR * Math.sin(a)]);
  }
  return tube(points, (t) => lerp(r0, r1, t), {
    segs: seg(88, 56),
    radial: seg(16, 12),
    tension: 0.5
  });
}

function arcShieldGeometry(rIn, rOut, a0, a1, thickness) {
  const outline = [];
  const n = seg(28, 18);
  for (let i = 0; i <= n; i++) {
    const a = lerp(a0, a1, i / n);
    outline.push([rOut * Math.sin(a), rOut * Math.cos(a)]);
  }
  for (let i = n; i >= 0; i--) {
    const a = lerp(a0, a1, i / n);
    outline.push([rIn * Math.sin(a), rIn * Math.cos(a)]);
  }
  return plate(outline, thickness, { axis: 'x', bevel: 0.001 });
}

function ellipseOutline(rx, ry) {
  const n = seg(48, 32);
  const points = [];
  for (let i = 0; i < n; i++) {
    const a = Math.PI * 2 * i / n;
    points.push([rx * Math.cos(a), ry * Math.sin(a)]);
  }
  return points;
}

// A swept, solid-bladed wheel on the X axis; the nose points towards +X.
function makeWheelGeometry(radius, bladeCount, turbine = false) {
  const bladeGeos = [];
  const root = radius * 0.30;
  const n = seg(8, 6);
  const m = 3;
  const stride = (n + 1) * (m + 1);
  const thick = turbine ? 0.0008 : 0.00065;

  for (let blade = 0; blade < bladeCount; blade++) {
    const base = blade * Math.PI * 2 / bladeCount;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? 1 : -1;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const r = lerp(root, radius, t);
        const sweep = (turbine ? 0.95 : 0.72) * t + 0.10 * Math.sin(Math.PI * t);
        const chord = (turbine ? 0.014 : 0.012) * (1 - 0.35 * t);
        const lean = (turbine ? -0.003 : -0.007) + (turbine ? -0.007 : 0.015) * t;
        for (let j = 0; j <= m; j++) {
          const v = j / m;
          const c = (v - 0.5) * chord;
          const theta = base + sweep + c * 1.9 + sign * thick / (2 * r);
          const x = lean + c * 0.72;
          positions.push(x, r * Math.cos(theta), r * Math.sin(theta));
          uvs.push(v, t);
        }
      }
    }

    const idxAt = (side, i, j) => side * stride + i * (m + 1) + j;
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < m; j++) {
          const a = idxAt(side, i, j);
          const b0 = idxAt(side, i + 1, j);
          const c0 = idxAt(side, i + 1, j + 1);
          const d0 = idxAt(side, i, j + 1);
          if (side === 0) indices.push(a, d0, b0, b0, d0, c0);
          else indices.push(a, b0, d0, b0, c0, d0);
        }
      }
    }

    const quad = (a, b0, c0, d0) => indices.push(a, b0, c0, a, c0, d0);
    for (let j = 0; j < m; j++) {
      quad(idxAt(0, 0, j), idxAt(1, 0, j), idxAt(1, 0, j + 1), idxAt(0, 0, j + 1));
      quad(idxAt(0, n, j), idxAt(0, n, j + 1), idxAt(1, n, j + 1), idxAt(1, n, j));
    }
    for (let i = 0; i < n; i++) {
      quad(idxAt(0, i, 0), idxAt(0, i + 1, 0), idxAt(1, i + 1, 0), idxAt(1, i, 0));
      quad(idxAt(0, i, m), idxAt(1, i, m), idxAt(1, i + 1, m), idxAt(0, i + 1, m));
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    bladeGeos.push(geo);
  }

  const hubProfile = turbine ? [
    [-0.012, 0], [-0.012, 0.008], [-0.008, 0.011],
    [0.000, 0.010], [0.009, 0.006], [0.016, 0]
  ] : [
    [-0.016, 0], [-0.016, 0.010], [-0.012, 0.014],
    [-0.004, 0.014], [0.006, 0.010], [0.016, 0.004], [0.020, 0]
  ];
  const hub = lathe(hubProfile, { axis: 'x', segs: seg(32, 20) });
  const result = mergeGeos([hub, ...bladeGeos]);
  if (turbine) at(result, { ry: Math.PI });
  return result;
}

// Double-wall rolled tip with a plane slant cut at its -X end.
function makeTipShell(rOut, rIn, len, slant = 0.35) {
  const geo = cyl(rOut, len, { axis: 'x', segs: seg(48, 32), rIn });
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getX(i) < -len * 0.5 + 1e-6) {
      pos.setX(i, pos.getX(i) + slant * pos.getY(i));
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildTurbochargers() {
  const group = new THREE.Group();
  group.name = 'turbochargers';
  const b = new Batch();
  const spinners = [];

  for (let ti = 0; ti < TURBO_DEFS.length; ti++) {
    const d = TURBO_DEFS[ti];
    const cx = d.cx;
    const ty = 0.505;
    const tz = 0.215;
    const tx = cx - 0.025;
    const kx = cx + 0.045;
    const collector = [cx, 0.578, 0.190];

    // Three equal-length-looking, individually flanged manifold runners.
    for (const k of d.cylinders) {
      const x = 1.56 - 0.091 * (k - 1);
      const end = [lerp(x, cx, 0.82), 0.588, 0.185];
      const runner = [
        [x, 0.620, 0.118],
        [x, 0.638, 0.145],
        [lerp(x, cx, 0.42), 0.615, 0.168],
        end
      ];
      b.add(tube(runner, 0.0185, {
        segs: seg(30, 20), radial: seg(14, 10)
      }), M.exhaustSteel);
      b.add(tube([end, collector], 0.0205, {
        segs: seg(12, 8), radial: seg(12, 8)
      }), M.exhaustSteel);
      addFlange(b, M.exhaustSteel, [x, 0.620, 0.116], 'z', 0.019, 0.026, 3, 0.0028);
    }
    b.add(tube([
      collector, [cx, 0.575, 0.200], [tx, 0.560, 0.215]
    ], 0.028, { segs: seg(20, 14), radial: seg(14, 10) }), M.exhaustSteel);

    // Turbine snail: 330 degrees, tapering from 30 mm to 10 mm tube radius.
    b.add(voluteGeometry(0.055, 0.030, 0.010), M.castIron, tr(tx, ty, tz));
    const endA = 330 * DEG;
    const turbineVoluteEnd = [
      tx,
      ty + 0.055 * Math.cos(endA),
      tz + 0.055 * Math.sin(endA)
    ];
    b.add(tube([
      turbineVoluteEnd,
      [cx - 0.055, ty + 0.030, tz - 0.010],
      [cx - 0.083, ty, tz]
    ], 0.017, { segs: seg(22, 14), radial: seg(12, 8) }), M.castIron);

    addRing(b, M.castIron, [cx - 0.083, ty, tz], 0.027, 0.037, 0.025);
    addRing(b, M.castIron, [cx - 0.052, ty, tz], 0.018, 0.043, 0.008);

    // Finned bearing housing and its oil/coolant services.
    b.add(cyl(0.030, 0.090, { axis: 'x', segs: seg(32, 20) }), M.castAlu, tr(cx, ty, tz));
    for (let f = -2; f <= 2; f++) {
      addRing(b, M.castAlu, [cx + f * 0.012, ty, tz], 0.030, 0.034, 0.003);
    }
    b.add(tube([
      [cx, ty + 0.020, tz - 0.028],
      [cx, ty + 0.050, tz - 0.050],
      [cx - 0.025, ty + 0.060, tz - 0.060]
    ], 0.0055, { segs: seg(20, 14), radial: 10 }), M.rubber);
    b.add(tube([
      [cx + 0.015, ty + 0.015, tz - 0.030],
      [cx + 0.030, ty + 0.045, tz - 0.055],
      [cx + 0.010, ty + 0.070, tz - 0.070]
    ], 0.0045, { segs: seg(20, 14), radial: 10 }), M.copper);

    // Compressor volute is rotated so its outlet faces the +Z charge pipe.
    b.add(voluteGeometry(0.058, 0.012, 0.026), M.castAlu, tr(kx, ty, tz, { rx: Math.PI / 2 }));
    b.add(cyl(0.034, 0.075, {
      axis: 'x', segs: seg(36, 24), rIn: 0.032, r2: 0.040, bevel: 0.0015
    }), M.castAlu, tr(cx + 0.105, ty, tz));
    addRing(b, M.machinedAlu, [cx + 0.1425, ty, tz], 0.032, 0.038, 0.004);
    addRing(b, M.castAlu, [cx + 0.058, ty, tz], 0.018, 0.043, 0.008);

    const outletA = 420 * DEG;
    const compressorVoluteEnd = [
      kx,
      ty + 0.058 * Math.cos(outletA),
      tz + 0.058 * Math.sin(outletA)
    ];
    b.add(tube([
      compressorVoluteEnd,
      [cx + 0.075, 0.555, 0.275],
      CHARGE[ti].outlet
    ], 0.021, { segs: seg(22, 14), radial: seg(14, 10) }), M.castAlu);
    addRing(b, M.machinedAlu, CHARGE[ti].outlet, 0.022, 0.027, 0.012);

    // V-band clamps and their locking blocks.
    addRing(b, M.darkSteel, [cx - 0.047, ty, tz], 0.033, 0.037, 0.006);
    addRing(b, M.darkSteel, [cx + 0.050, ty, tz], 0.033, 0.037, 0.006);
    b.add(box(0.012, 0.010, 0.014, 0.002), M.darkSteel, tr(cx - 0.047, ty + 0.038, tz));
    b.add(box(0.012, 0.010, 0.014, 0.002), M.darkSteel, tr(cx + 0.050, ty + 0.038, tz));

    // Electric wastegate motor, end cap and actuation rod.
    const wg = [cx - 0.020, ty + 0.092, tz + 0.005];
    b.add(cyl(0.017, 0.045, {
      axis: 'x', segs: seg(24, 16), bevel: 0.0015
    }), M.blackSteel, tr(...wg));
    addRing(b, M.machinedAlu, [wg[0] + 0.024, wg[1], wg[2]], 0.010, 0.017, 0.006);
    b.add(box(0.018, 0.012, 0.014, 0.002), M.blackSteel, tr(wg[0], wg[1] + 0.012, wg[2]));
    rod(b, M.polishedSteel,
      [wg[0], wg[1] - 0.015, wg[2] + 0.005],
      [cx - 0.020, ty + 0.060, tz + 0.035], 0.003);

    // Partial formed-foil turbine heat shield with three fasteners.
    b.add(arcShieldGeometry(0.086, 0.089, 15 * DEG, 145 * DEG, 0.055),
      M.heatShield, tr(tx + 0.005, ty, tz));
    for (const a of [30, 90, 150]) {
      const ar = a * DEG;
      b.add(cyl(0.003, 0.006, { axis: 'x', segs: 12 }), M.zinc,
        tr(tx + 0.005, ty + 0.091 * Math.cos(ar), tz + 0.091 * Math.sin(ar)));
    }

    // Close-coupled downpipe and ribbed catalytic-can.
    b.add(tube(d.downpipe, 0.030, {
      segs: seg(56, 36), radial: seg(16, 12)
    }), M.exhaustSteel);
    const ca = new THREE.Vector3(...d.cat[0]);
    const cb = new THREE.Vector3(...d.cat[1]);
    const catDir = cb.clone().sub(ca).normalize();
    rod(b, M.exhaustSteel, d.cat[0], d.cat[1], 0.062, { segs: seg(32, 20) });
    for (let i = 0; i < 5; i++) {
      const t = (i + 0.5) / 5;
      ringBetween(b, M.exhaustSteel,
        mix3(d.cat[0], d.cat[1], t - 0.015),
        mix3(d.cat[0], d.cat[1], t + 0.015),
        0.062, 0.065, seg(28, 18));
    }
    for (const p of [ca, cb]) {
      ringBetween(b, M.darkSteel,
        p.clone().addScaledVector(catDir, -0.003).toArray(),
        p.clone().addScaledVector(catDir, 0.003).toArray(),
        0.060, 0.064, seg(28, 18));
    }
    weld(b, [cx - 0.100, 0.485, 0.215], 'x', 0.030);
    weld(b, [0.980, 0.200, d.downZ], 'x', 0.030);

    const compressorWheel = mesh(
      makeWheelGeometry(0.036, 12, false),
      M.machinedAlu,
      `compressor-wheel-${ti + 1}`
    );
    compressorWheel.position.set(cx + 0.092, ty, tz);
    group.add(compressorWheel);
    spinners.push({ mesh: compressorWheel, dir: 1 });

    const turbineWheel = mesh(
      makeWheelGeometry(0.030, 11, true),
      M.titanium,
      `turbine-wheel-${ti + 1}`
    );
    turbineWheel.position.set(cx - 0.064, ty, tz);
    group.add(turbineWheel);
    spinners.push({ mesh: turbineWheel, dir: -1 });
  }

  b.build(group, 'turbochargers');

  return {
    id: 'turbochargers',
    pieces: [{ group, side: 1 }],
    anchor: new THREE.Vector3(1.624, 0.545, 0.215),
    update(S) {
      const a = S.turboAngle || 0;
      for (const s of spinners) s.mesh.rotation.x = a * s.dir;
    }
  };
}

function buildIntake() {
  const group = new THREE.Group();
  group.name = 'intake';
  const b = new Batch();

  // Integrated charge-air cooler casting, with an open framed core on -Z.
  b.add(box(0.52, 0.18, 0.095, 0.018, seg(3, 2)), M.castAlu, tr(1.32, 0.65, -0.2375));
  b.add(box(0.42, 0.12, 0.008), M.radiator, tr(1.32, 0.65, -0.288));
  b.add(box(0.50, 0.018, 0.014, 0.004), M.castAlu, tr(1.32, 0.725, -0.293));
  b.add(box(0.50, 0.018, 0.014, 0.004), M.castAlu, tr(1.32, 0.575, -0.293));
  b.add(box(0.018, 0.15, 0.014, 0.004), M.castAlu, tr(1.075, 0.65, -0.293));
  b.add(box(0.018, 0.15, 0.014, 0.004), M.castAlu, tr(1.565, 0.65, -0.293));
  for (let i = 0; i < 11; i++) {
    b.add(box(0.002, 0.112, 0.002), M.darkSteel, tr(1.12 + i * 0.040, 0.65, -0.294));
  }
  for (let i = 0; i < 7; i++) {
    b.add(box(0.008, 0.006, 0.082), M.castAlu, tr(1.10 + i * 0.073, 0.743, -0.2375));
  }

  // Coolant ports and short formed hoses.
  b.add(cyl(0.012, 0.035, { axis: 'x', segs: 20 }), M.castAlu, tr(1.055, 0.700, -0.240));
  b.add(tube([
    [1.035, 0.700, -0.240], [1.000, 0.720, -0.260], [1.020, 0.750, -0.280]
  ], 0.009, { segs: seg(20, 14), radial: 10 }), M.rubber);
  addClamp(b, [1.035, 0.700, -0.240], [1, 0, 0], 0.012, M.blackSteel);
  b.add(cyl(0.012, 0.035, { axis: 'x', segs: 20 }), M.castAlu, tr(1.585, 0.600, -0.240));
  b.add(tube([
    [1.605, 0.600, -0.240], [1.635, 0.580, -0.260], [1.620, 0.550, -0.280]
  ], 0.009, { segs: seg(20, 14), radial: 10 }), M.rubber);
  addClamp(b, [1.605, 0.600, -0.240], [1, 0, 0], 0.012, M.blackSteel);

  // Six intake runners and their head flanges.
  for (let k = 1; k <= 6; k++) {
    const x = 1.56 - 0.091 * (k - 1);
    b.add(tube([
      [x, 0.655, -0.195],
      [x + 0.018, 0.665, -0.160],
      [x, 0.620, -0.118]
    ], 0.0175, { segs: seg(26, 18), radial: seg(14, 10) }), M.castAlu);
    addFlange(b, M.castAlu, [x, 0.620, -0.116], 'z', 0.018, 0.024, 3, 0.0026);
  }

  // Electronic throttle body, shaft, motor and a separately posed butterfly.
  b.add(cyl(0.047, 0.100, {
    axis: 'x', segs: seg(36, 24), rIn: 0.037, bevel: 0.002
  }), M.castAlu, tr(...THROTTLE_POS));
  addRing(b, M.machinedAlu, [1.694, 0.640, -0.055], 0.037, 0.049, 0.014);
  addRing(b, M.castAlu, [1.586, 0.640, -0.055], 0.037, 0.047, 0.014);
  b.add(cyl(0.003, 0.110, { axis: 'z', segs: 16 }), M.polishedSteel, tr(...THROTTLE_POS));
  b.add(cyl(0.014, 0.055, { axis: 'z', segs: seg(24, 16), bevel: 0.001 }),
    M.blackSteel, tr(1.640, 0.695, -0.055));
  b.add(cyl(0.010, 0.008, { axis: 'z', segs: 16 }),
    M.machinedAlu, tr(1.640, 0.695, -0.024));
  b.add(box(0.030, 0.018, 0.026, 0.003), M.blackSteel, tr(1.640, 0.716, -0.055));

  const butterflyGeo = mergeGeos([
    cyl(0.034, 0.0025, { axis: 'x', segs: seg(36, 24) }),
    cyl(0.006, 0.014, { axis: 'z', segs: 16 })
  ]);
  const butterfly = mesh(butterflyGeo, M.brushedAlu, 'throttle-butterfly');
  butterfly.position.set(...THROTTLE_POS);
  group.add(butterfly);

  b.add(tube([
    [1.590, 0.640, -0.055], [1.560, 0.650, -0.120], [1.540, 0.650, -0.190]
  ], 0.034, { segs: seg(24, 16), radial: seg(16, 12) }), M.castAlu);
  weld(b, [1.545, 0.650, -0.190], 'x', 0.034);

  // Two compressor outlets merge around the front of the engine into the throttle.
  const chargePaths = [
    [
      CHARGE[0].outlet, [1.700, 0.600, 0.320],
      [1.770, 0.625, 0.200], [1.760, 0.640, 0.040]
    ],
    [
      CHARGE[1].outlet, [1.550, 0.600, 0.340],
      [1.730, 0.620, 0.260], [1.780, 0.645, 0.120],
      [1.760, 0.640, 0.040]
    ]
  ];
  for (const path of chargePaths) {
    b.add(tube(path, 0.024, {
      segs: seg(52, 34), radial: seg(16, 12)
    }), M.machinedAlu);
    coupler(b, path[0], mix3(path[0], path[1], 0.20), 0.024);
    const last = path.length - 1;
    coupler(b, path[last], mix3(path[last - 1], path[last], 0.82), 0.024);
  }
  b.add(tube([
    [1.760, 0.640, 0.040], [1.730, 0.640, -0.020], [1.700, 0.640, -0.055]
  ], 0.026, { segs: seg(24, 16), radial: seg(16, 12) }), M.machinedAlu);
  coupler(b, [1.700, 0.640, -0.055], [1.712, 0.640, -0.034], 0.026);

  // Air filters feed the two compressor inlets; the +Z pipe stays short,
  // while the -Z pipe passes around the front of the engine.
  const airPaths = [
    [
      CHARGE[0].inlet, [1.720, 0.540, 0.270],
      [1.800, 0.600, 0.320], [1.860, 0.660, 0.360]
    ],
    [
      CHARGE[1].inlet, [1.500, 0.540, 0.200],
      [1.720, 0.560, 0.050], [1.800, 0.600, -0.200],
      [1.860, 0.660, -0.360]
    ]
  ];
  for (const path of airPaths) {
    b.add(tube(path, 0.027, {
      segs: seg(52, 34), radial: seg(16, 12)
    }), M.satinBlack);
    coupler(b, path[0], mix3(path[0], path[1], 0.18), 0.027);
    const last = path.length - 1;
    coupler(b, path[last], mix3(path[last - 1], path[last], 0.84), 0.027);
  }

  for (const sign of [-1, 1]) {
    const z = sign * 0.46;
    b.add(box(0.23, 0.15, 0.20, 0.020, seg(3, 2)), M.softBlack, tr(1.835, 0.675, z));
    b.add(box(0.235, 0.012, 0.205, 0.004), M.softBlack, tr(1.835, 0.754, z));
    for (let i = 0; i < 5; i++) {
      b.add(box(0.008, 0.004, 0.170), M.softBlack, tr(1.755 + i * 0.040, 0.758, z));
    }
    b.add(box(0.050, 0.040, 0.008), M.blackSteel, tr(1.835, 0.680, sign * 0.563));
    b.add(box(0.018, 0.026, 0.012, 0.002), M.blackSteel, tr(1.925, 0.680, sign * 0.565));
  }

  b.build(group, 'intake');

  return {
    id: 'intake',
    pieces: [{ group, side: -1 }],
    anchor: new THREE.Vector3(1.32, 0.725, -0.300),
    update(S) {
      butterfly.rotation.z = clamp(S.throttle || 0, 0, 1) * 1.15;
    }
  };
}

function buildExhaust() {
  const group = new THREE.Group();
  group.name = 'exhaust';
  const b = new Batch();

  // Front flexible section and the two long underfloor pipes.
  for (let i = 0; i < EXHAUST_PIPES.length; i++) {
    const path = EXHAUST_PIPES[i];
    b.add(tube(path, 0.034, {
      segs: seg(64, 40), radial: seg(18, 12)
    }), M.exhaustSteel);
    const bz = path[1][2];
    rod(b, M.darkSteel, [0.875, 0.200, bz], [0.925, 0.200, bz], 0.040, {
      rIn: 0.0345, segs: seg(24, 16)
    });
    for (let j = 0; j < 9; j++) {
      addRing(b, M.exhaustSteel, [0.878 + j * 0.0055, 0.200, bz], 0.040, 0.042, 0.0025);
    }
    weld(b, [0.965, 0.200, path[0][2]], 'x', 0.034);
    weld(b, [0.760, 0.190, path[2][2]], 'x', 0.034);
  }

  // Flat oval resonator, end seams and embossed top beads.
  b.add(plate(ellipseOutline(0.20, 0.115), 0.090, {
    axis: 'y', bevel: 0.003
  }), M.exhaustSteel, tr(-0.35, 0.19, 0));
  for (const x of [-0.160, -0.540]) {
    const loop = [];
    const n = seg(48, 32);
    for (let i = 0; i < n; i++) {
      const a = Math.PI * 2 * i / n;
      loop.push([x, 0.19 + 0.045 * Math.cos(a), 0.115 * Math.sin(a)]);
    }
    b.add(tube(loop, 0.0025, {
      closed: true, caps: false, segs: seg(64, 40), radial: 6
    }), M.darkSteel);
  }
  for (const z of [-0.055, 0.055]) {
    const y = 0.19 + 0.045 * Math.sqrt(1 - (z / 0.115) ** 2) + 0.001;
    b.add(tube([[-0.50, y, z], [-0.35, y, z], [-0.20, y, z]], 0.0025, {
      segs: seg(24, 16), radial: 6
    }), M.exhaustSteel);
  }

  // Rear pipes cross under the differential at the required low point.
  for (let i = 0; i < REAR_EXHAUST_PATHS.length; i++) {
    const path = REAR_EXHAUST_PATHS[i];
    b.add(tube(path, 0.034, {
      segs: seg(72, 46), radial: seg(18, 12)
    }), M.exhaustSteel);
    weld(b, path[0], 'x', 0.034);
    weld(b, [-1.810, 0.245, path[5][2]], 'x', 0.034);
  }

  // Wide transverse silencer with rolled end seams and three embossed beads.
  b.add(plate(ellipseOutline(0.16, 0.095), 1.04, {
    axis: 'z', bevel: 0.006
  }), M.exhaustSteel, tr(-2.08, 0.33, 0));
  for (const z of [-0.500, 0.500]) {
    const loop = [];
    const n = seg(48, 32);
    for (let i = 0; i < n; i++) {
      const a = Math.PI * 2 * i / n;
      loop.push([-2.08 + 0.16 * Math.cos(a), 0.33 + 0.095 * Math.sin(a), z]);
    }
    b.add(tube(loop, 0.003, {
      closed: true, caps: false, segs: seg(72, 46), radial: 6
    }), M.darkSteel);
  }
  for (const dx of [-0.070, 0, 0.070]) {
    const y = 0.33 + 0.095 * Math.sqrt(1 - (dx / 0.16) ** 2) + 0.001;
    b.add(tube([
      [-2.08 + dx, y, -0.44], [-2.08 + dx, y, 0], [-2.08 + dx, y, 0.44]
    ], 0.0025, { segs: seg(36, 24), radial: 6 }), M.exhaustSteel);
  }

  // Pipe clamps, resonator shield and rubber-bushed hangers.
  for (const sign of [-1, 1]) {
    addRing(b, M.blackSteel, [0.550, 0.190, sign * 0.055], 0.034, 0.038, 0.012);
    addRing(b, M.blackSteel, [-0.750, 0.190, sign * 0.065], 0.034, 0.038, 0.012);
    b.add(box(0.014, 0.008, 0.012, 0.002), M.blackSteel, tr(0.550, 0.230, sign * 0.055));
    b.add(box(0.014, 0.008, 0.012, 0.002), M.blackSteel, tr(-0.750, 0.230, sign * 0.065));

    rod(b, M.darkSteel, [-0.35, 0.235, sign * 0.080], [-0.35, 0.290, sign * 0.080], 0.004);
    b.add(cyl(0.010, 0.025, { axis: 'z', segs: 16 }), M.rubber, tr(-0.35, 0.285, sign * 0.080));

    rod(b, M.darkSteel, [-2.08, 0.420, sign * 0.340], [-2.08, 0.500, sign * 0.340], 0.005);
    b.add(cyl(0.012, 0.035, { axis: 'z', segs: 16 }), M.rubber, tr(-2.08, 0.485, sign * 0.340));
    b.add(box(0.050, 0.010, 0.045, 0.003), M.darkSteel, tr(-2.08, 0.505, sign * 0.340));

    const strap = [];
    const n = seg(48, 32);
    for (let i = 0; i < n; i++) {
      const a = Math.PI * 2 * i / n;
      strap.push([-2.08 + 0.163 * Math.cos(a), 0.33 + 0.098 * Math.sin(a), sign * 0.340]);
    }
    b.add(tube(strap, 0.003, {
      closed: true, caps: false, segs: seg(64, 40), radial: 6
    }), M.blackSteel);
  }

  b.add(box(0.46, 0.008, 0.26, 0.003), M.heatShield, tr(-0.35, 0.255, 0));
  for (const x of [-0.52, -0.18]) {
    for (const z of [-0.09, 0.09]) {
      rod(b, M.darkSteel, [x, 0.232, z], [x, 0.252, z], 0.003);
      b.add(cyl(0.003, 0.006, { axis: 'y', segs: 12 }), M.zinc, tr(x, 0.262, z));
    }
  }

  // Two electronic flap valves and their small actuators.
  for (const sign of [-1, 1]) {
    const z = sign * 0.30;
    addRing(b, M.blackSteel, [-2.260, 0.320, z], 0.030, 0.038, 0.050);
    b.add(cyl(0.029, 0.002, { axis: 'x', segs: seg(28, 18) }),
      M.darkSteel, tr(-2.260, 0.320, z, { rz: sign * 0.45 }));
    b.add(box(0.040, 0.026, 0.032, 0.004), M.blackSteel, tr(-2.260, 0.385, z));
    b.add(cyl(0.010, 0.036, { axis: 'z', segs: 16 }),
      M.blackSteel, tr(-2.260, 0.385, z + sign * 0.026));
    rod(b, M.polishedSteel,
      [-2.260, 0.375, z], [-2.260, 0.340, z + sign * 0.015], 0.0025);
  }

  // Four outlet pipes and double-wall, slant-cut rolled tips.
  for (const sign of [-1, 1]) {
    for (const [tipAbs, startAbs] of [[0.42, 0.26], [0.54, 0.40]]) {
      const z = sign * tipAbs;
      const z0 = sign * startAbs;
      const path = [
        [-2.200, 0.330, z0], [-2.290, 0.315, z], [-2.380, 0.300, z]
      ];
      b.add(tube(path, 0.026, {
        segs: seg(28, 18), radial: seg(16, 12)
      }), M.exhaustSteel);
      weld(b, path[0], 'x', 0.026);
      addRing(b, M.blackSteel, [-2.355, 0.300, z], 0.027, 0.048, 0.008);
      b.add(makeTipShell(0.050, 0.044, 0.110), M.titanium, tr(-2.415, 0.300, z));
      b.add(makeTipShell(0.0435, 0.041, 0.108), M.blackSteel, tr(-2.415, 0.300, z));
    }
  }

  b.build(group, 'exhaust');

  return {
    id: 'exhaust',
    pieces: [{ group, side: 0 }],
    anchor: new THREE.Vector3(-2.08, 0.425, 0.20)
  };
}

export function buildInduction() {
  return [buildTurbochargers(), buildIntake(), buildExhaust()];
}
