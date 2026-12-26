import * as THREE from 'three';
import {
  seg, at, mergeGeos, lathe, cyl, ring, box, plate, circle2, mesh
} from './geo.js';
import { gear, bolt, boltRing } from './elements.js';
import { M } from './materials.js';

const TAU = Math.PI * 2;
const DX = -1.4285;             // rear axle / differential centre
const DY = 0.335;
const PROP_Y = 0.33;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

// Centre lines used by the torque-flow effects.
export const POWER_PATH = {
  prop: [
    V3(0.28, PROP_Y, 0),
    V3(-0.42, PROP_Y, 0),
    V3(-1.195, PROP_Y, 0),
    V3(DX + 0.088, 0.31, 0),
    V3(DX, DY, 0)
  ],
  left: [
    V3(DX, DY, -0.125),
    V3(DX, 0.33725, -0.430),
    V3(DX, 0.3395, -0.735)
  ],
  right: [
    V3(DX, DY, 0.125),
    V3(DX, 0.33725, 0.430),
    V3(DX, 0.3395, 0.735)
  ]
};

// Merge static-relative geometry by material, keeping moving assemblies separate.
class Batch {
  constructor() {
    this.entries = new Map();
  }

  add(geo, mat, label = 'detail') {
    let entry = this.entries.get(mat);
    if (!entry) {
      entry = { geos: [], label };
      this.entries.set(mat, entry);
    }
    entry.geos.push(geo);
  }

  flush(parent, name) {
    for (const [mat, entry] of this.entries) {
      const merged = mergeGeos(entry.geos);
      parent.add(mesh(merged, mat, `${name}-${entry.label}`));
    }
    this.entries.clear();
  }
}

// Bolt heads stand on their base plane and point along +Z or -Z.
function boltCircleZ(batch, {
  n, R, z, sign = 1, cx = 0, cy = 0, mat = M.zinc,
  label = 'bolts', r = 0.005, h = 0.008
}) {
  const base = bolt(r, h, { washer: true });
  for (let i = 0; i < n; i++) {
    const a = i * TAU / n;
    const g = base.clone();
    at(g, {
      rx: sign > 0 ? Math.PI / 2 : -Math.PI / 2,
      x: cx + R * Math.cos(a),
      y: cy + R * Math.sin(a),
      z
    });
    batch.add(g, mat, label);
  }
}

// Warp a straight involute-style gear blank into a bevel gear.  The cyclic
// axis remapping preserves winding; the big end is at coneDistance.
function bevelGear({ teeth, module: m, faceWidth, coneDistance, bore, phase = 0 }) {
  const pitch = teeth * m / 2;
  const delta = Math.asin(pitch / coneDistance);
  const g = gear({ teeth, module: m, width: faceWidth, bore, phase });
  const p = g.attributes.position;

  for (let i = 0; i < p.count; i++) {
    const ox = p.getX(i);
    const oy = p.getY(i);
    const oz = p.getZ(i);
    const t = coneDistance + ox - faceWidth / 2;
    const s = t / coneDistance;
    p.setXYZ(i, oz * s, t * Math.cos(delta), oy * s);
  }
  p.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return { geo: g, axial: coneDistance * Math.cos(delta) };
}

// A hollow, five-ridge CV boot.  The inner profile makes the rubber wall.
function cvBoot(z0, z1, r0, r1) {
  const outer = [[z0, r0]];
  const step = (z1 - z0) / 5;
  for (let i = 0; i < 5; i++) {
    const f = i / 5;
    const peak = r0 + (r1 - r0) * f + 0.010 * (1 - 0.25 * f);
    const valley = r0 + (r1 - r0) * f + 0.002;
    outer.push([z0 + step * (i + 0.12), peak]);
    outer.push([z0 + step * (i + 0.45), peak]);
    outer.push([z0 + step * (i + 0.88), valley]);
  }
  outer.push([z1, r1]);
  const inner = outer.slice().reverse().map(([z, r]) => [z, Math.max(0.001, r - 0.002)]);
  return lathe(outer.concat(inner), {
    axis: 'z', segs: seg(32, 20), closed: true, crease: 0.42
  });
}

function addSplines(batch, z0, z1, radius = 0.0165, n = 12) {
  const len = z1 - z0;
  for (let i = 0; i < n; i++) {
    const a = i * TAU / n;
    const g = box(0.003, 0.004, len, 0.0008, 1);
    at(g, {
      rz: a,
      x: (radius + 0.001) * Math.cos(a),
      y: (radius + 0.001) * Math.sin(a),
      z: (z0 + z1) / 2
    });
    batch.add(g, M.darkSteel, 'shaft-splines');
  }
}

function buildPropshaft() {
  const root = new THREE.Group();
  root.name = 'propshaft';

  // All rotating geometry is local to the shaft axis at y = 0.33.
  const rotor = new THREE.Group();
  rotor.name = 'propshaft-rotor';
  rotor.position.set(0, PROP_Y, 0);
  root.add(rotor);

  const b = new Batch();
  let g;

  // Gearbox-side stub and the hexagonal Giubo flex disc.
  g = cyl(0.026, 0.020, { axis: 'x', segs: 24 });
  at(g, { x: 0.263 });
  b.add(g, M.darkSteel, 'gearbox-stub');

  g = cyl(0.047, 0.040, { axis: 'x', segs: 6, bevel: 0.002 });
  at(g, { x: 0.235 });
  b.add(g, M.rubber, 'giubo-rubber');

  for (const x of [0.255, 0.215]) {
    g = cyl(0.030, 0.010, { axis: 'x', segs: 24 });
    at(g, { x });
    b.add(g, M.steel, 'giubo-three-arm-flange');
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3;
      g = box(0.010, 0.042, 0.016, 0.003);
      at(g, {
        rx: a, x,
        y: 0.036 * Math.cos(a),
        z: 0.036 * Math.sin(a)
      });
      b.add(g, M.steel, 'giubo-three-arm-flange');
    }
  }

  g = boltRing(6, 0.039, bolt(0.005, 0.008, { washer: true }), { axis: 'x' });
  at(g, { x: 0.258 });
  b.add(g, M.zinc, 'giubo-six-bolts');

  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6;
    g = cyl(0.0055, 0.042, { axis: 'x', segs: 12, rIn: 0.0028 });
    at(g, {
      x: 0.235,
      y: 0.039 * Math.cos(a),
      z: 0.039 * Math.sin(a)
    });
    b.add(g, M.darkSteel, 'giubo-bolt-sleeves');
  }

  // Front tube, friction-welded seams and the centre-bearing interface.
  g = cyl(0.034, 0.635, { axis: 'x', segs: 32, rIn: 0.027 });
  at(g, { x: -0.1025 });
  b.add(g, M.darkSteel, 'front-steel-tube');

  for (const x of [0.202, -0.408]) {
    g = ring(0.0335, 0.036, 0.006, { axis: 'x', segs: 32 });
    at(g, { x });
    b.add(g, M.machinedAlu, 'friction-weld-seam');
  }

  // Universal joint: two yokes, four eyes and a polished cross.
  g = cyl(0.034, 0.040, { axis: 'x', segs: 24, rIn: 0.020 });
  at(g, { x: -0.455 });
  b.add(g, M.darkSteel, 'front-u-joint-yoke');

  g = cyl(0.034, 0.040, { axis: 'x', segs: 24, rIn: 0.020 });
  at(g, { x: -0.545 });
  b.add(g, M.darkSteel, 'rear-u-joint-yoke');

  for (const s of [-1, 1]) {
    g = box(0.065, 0.020, 0.012, 0.003);
    at(g, { x: -0.485, z: s * 0.032 });
    b.add(g, M.darkSteel, 'front-u-joint-yoke');

    g = box(0.065, 0.020, 0.012, 0.003);
    at(g, { x: -0.515, y: s * 0.032 });
    b.add(g, M.darkSteel, 'rear-u-joint-yoke');

    g = ring(0.008, 0.016, 0.012, { axis: 'z', segs: 20 });
    at(g, { x: -0.50, z: s * 0.032 });
    b.add(g, M.steel, 'u-joint-eyes');

    g = ring(0.008, 0.016, 0.012, { axis: 'y', segs: 20 });
    at(g, { x: -0.50, y: s * 0.032 });
    b.add(g, M.steel, 'u-joint-eyes');
  }

  g = cyl(0.008, 0.078, { axis: 'z', segs: 16 });
  at(g, { x: -0.50 });
  b.add(g, M.polishedSteel, 'u-joint-cross');
  g = cyl(0.008, 0.078, { axis: 'y', segs: 16 });
  at(g, { x: -0.50 });
  b.add(g, M.polishedSteel, 'u-joint-cross');

  // Rear tube, welds, balance plates and the differential-side CV flange.
  g = cyl(0.036, 0.600, { axis: 'x', segs: 32, rIn: 0.029 });
  at(g, { x: -0.86 });
  b.add(g, M.darkSteel, 'rear-steel-tube');

  for (const x of [-0.575, -1.145]) {
    g = ring(0.0355, 0.038, 0.006, { axis: 'x', segs: 32 });
    at(g, { x });
    b.add(g, M.machinedAlu, 'friction-weld-seam');
  }

  for (const [x, a] of [[-0.76, 0.4], [-1.02, 2.2]]) {
    g = box(0.024, 0.006, 0.048, 0.0015);
    at(g, {
      rx: a, x,
      y: 0.037 * Math.cos(a),
      z: 0.037 * Math.sin(a)
    });
    b.add(g, M.darkSteel, 'balance-plate');
  }

  g = cyl(0.052, 0.014, { axis: 'x', segs: 32, rIn: 0.020 });
  at(g, { x: -1.175 });
  b.add(g, M.steel, 'cv-joint-flange');

  g = cyl(0.022, 0.025, { axis: 'x', segs: 24 });
  at(g, { x: -1.1825 });
  b.add(g, M.darkSteel, 'cv-joint-stub');

  g = boltRing(6, 0.039, bolt(0.005, 0.008, { washer: true }), { axis: 'x' });
  at(g, { x: -1.186 });
  b.add(g, M.zinc, 'cv-flange-six-bolts');

  b.flush(rotor, 'propshaft-rotor');

  // The centre bearing and its two mounting ears never rotate.
  const fixed = new Batch();
  for (const x of [-0.443, -0.397]) {
    g = ring(0.036, 0.052, 0.008, { axis: 'x', segs: 32 });
    at(g, { x, y: PROP_Y });
    fixed.add(g, M.blackSteel, 'centre-bearing-collars');
  }
  g = ring(0.0345, 0.049, 0.040, { axis: 'x', segs: 32 });
  at(g, { x: -0.42, y: PROP_Y });
  fixed.add(g, M.rubber, 'centre-bearing-rubber');

  g = box(0.070, 0.018, 0.150, 0.004);
  at(g, { x: -0.42, y: 0.270 });
  fixed.add(g, M.blackSteel, 'centre-bearing-bracket');

  for (const s of [-1, 1]) {
    g = box(0.055, 0.070, 0.018, 0.004);
    at(g, { x: -0.42, y: 0.285, z: s * 0.068 });
    fixed.add(g, M.blackSteel, 'centre-bearing-mounting-ear');
    g = cyl(0.010, 0.040, { axis: 'x', segs: 16 });
    at(g, { x: -0.42, y: 0.245, z: s * 0.068 });
    fixed.add(g, M.steel, 'centre-bearing-mount-bolt');
  }
  fixed.flush(root, 'centre-bearing');

  return {
    id: 'propshaft',
    pieces: [{ group: root, side: 0 }],
    anchor: V3(-0.86, PROP_Y + 0.036, 0),
    update(S) {
      rotor.rotation.x = S.gs.c4;
    }
  };
}

function buildDifferential() {
  const root = new THREE.Group();
  root.name = 'differential';
  const fixed = new Batch();
  let g;

  // Cast shell with the top sector removed for the museum-style cutaway.
  const shellProfile = [
    [-0.118, 0.108], [-0.108, 0.132], [-0.085, 0.143],
    [0.085, 0.143], [0.108, 0.132], [0.118, 0.108],
    [0.118, 0.100], [0.108, 0.124], [0.085, 0.135],
    [-0.085, 0.135], [-0.108, 0.124], [-0.118, 0.100]
  ];
  const shell = lathe(shellProfile, {
    axis: 'z', segs: seg(64, 36), closed: true, crease: 0.5,
    arc: [-Math.PI * 1.11, Math.PI * 0.11]
  });
  at(shell, { x: DX, y: DY });
  fixed.add(shell, M.castAlu, 'cutaway-cast-shell');

  // Rear cover: a large circular window, fins and exactly ten bolts.
  const coverOutline = circle2(0, 0, 0.137, seg(64, 36));
  const windowOutline = circle2(0, 0, 0.096, seg(64, 36));
  g = plate(coverOutline, 0.012, {
    axis: 'z', holes: [windowOutline], bevel: 0.0015
  });
  at(g, { x: DX, y: DY, z: -0.126 });
  fixed.add(g, M.castAlu, 'finned-rear-cover');

  g = ring(0.096, 0.100, 0.004, { axis: 'z', segs: seg(64, 36) });
  at(g, { x: DX, y: DY, z: -0.133 });
  fixed.add(g, M.red, 'red-cut-window-edge');
  g = ring(0.0945, 0.0965, 0.002, { axis: 'z', segs: seg(64, 36) });
  at(g, { x: DX, y: DY, z: -0.135 });
  fixed.add(g, M.machinedAlu, 'machined-window-lip');

  for (let i = 0; i < 12; i++) {
    const a = i * TAU / 12;
    g = box(0.034, 0.008, 0.010, 0.0015);
    at(g, {
      rz: a,
      x: DX + 0.127 * Math.cos(a),
      y: DY + 0.127 * Math.sin(a),
      z: -0.136
    });
    fixed.add(g, M.castAlu, 'rear-cover-cooling-fins');
  }
  boltCircleZ(fixed, {
    n: 10, R: 0.116, z: -0.134, sign: -1, cx: DX, cy: DY,
    label: 'rear-cover-ten-bolts', r: 0.0055, h: 0.009
  });

  // The two red longitudinal edges make the removed top sector explicit.
  for (const a of [-Math.PI * 1.11, Math.PI * 0.11]) {
    g = cyl(0.0028, 0.220, { axis: 'z', segs: 8 });
    at(g, {
      x: DX + 0.139 * Math.cos(a),
      y: DY + 0.139 * Math.sin(a)
    });
    fixed.add(g, M.red, 'red-cut-shell-edges');
  }

  g = ring(0.075, 0.137, 0.012, { axis: 'z', segs: seg(64, 36) });
  at(g, { x: DX, y: DY, z: 0.126 });
  fixed.add(g, M.castAlu, 'front-housing-cover');
  boltCircleZ(fixed, {
    n: 10, R: 0.116, z: 0.134, sign: 1, cx: DX, cy: DY,
    label: 'front-cover-bolts', r: 0.005, h: 0.008
  });

  // Input nose and its flange reach the propshaft CV flange.
  g = cyl(0.060, 0.120, { axis: 'x', segs: 32, rIn: 0.030, r2: 0.048 });
  at(g, { x: -1.265, y: 0.31 });
  fixed.add(g, M.castAlu, 'input-nose');
  g = ring(0.030, 0.058, 0.012, { axis: 'x', segs: 32 });
  at(g, { x: -1.207, y: 0.31 });
  fixed.add(g, M.castAlu, 'input-nose-flange');
  g = boltRing(6, 0.047, bolt(0.0045, 0.007, { washer: true }), { axis: 'x' });
  at(g, { x: -1.199, y: 0.31 });
  fixed.add(g, M.zinc, 'input-nose-bolts');

  // Bearing stubs leave room for the rotating output flanges inside them.
  for (const s of [-1, 1]) {
    g = cyl(0.048, 0.070, { axis: 'z', segs: 32, rIn: 0.041 });
    at(g, { x: DX, y: DY, z: s * 0.115 });
    fixed.add(g, M.castAlu, 'output-bearing-stubs');
    g = ring(0.019, 0.032, 0.010, { axis: 'z', segs: 28 });
    at(g, { x: DX, y: DY, z: s * 0.080 });
    fixed.add(g, M.machinedAlu, 'output-shaft-bearings');
    g = ring(0.020, 0.048, 0.008, { axis: 'z', segs: 32 });
    at(g, { x: DX, y: DY, z: s * 0.151 });
    fixed.add(g, M.castAlu, 'output-stub-lips');
  }

  // Rubber-bushed mounts, kept outside the cutaway window.
  for (const s of [-1, 1]) {
    g = box(0.085, 0.035, 0.028, 0.005);
    at(g, { x: DX, y: DY + 0.125, z: s * 0.105 });
    fixed.add(g, M.castAlu, 'differential-mounts');
    g = cyl(0.018, 0.040, { axis: 'x', segs: 20 });
    at(g, { x: DX, y: DY + 0.145, z: s * 0.105 });
    fixed.add(g, M.rubber, 'differential-mount-bushings');
  }

  // Active M multi-plate lock unit and its electric motor on +Z.
  g = ring(0.061, 0.071, 0.060, { axis: 'z', segs: 40 });
  at(g, { x: DX, y: DY, z: 0.160 });
  fixed.add(g, M.blackSteel, 'lock-unit-housing');
  g = cyl(0.047, 0.090, { axis: 'z', segs: 32 });
  at(g, { x: DX, y: DY, z: 0.235 });
  fixed.add(g, M.darkSteel, 'lock-unit-electric-motor');
  for (let i = 0; i < 5; i++) {
    g = ring(0.047, 0.051, 0.004, { axis: 'z', segs: 32 });
    at(g, { x: DX, y: DY, z: 0.200 + i * 0.014 });
    fixed.add(g, M.darkSteel, 'motor-cooling-fins');
  }
  g = cyl(0.049, 0.008, { axis: 'z', segs: 32 });
  at(g, { x: DX, y: DY, z: 0.282 });
  fixed.add(g, M.machinedAlu, 'motor-end-cap');
  g = box(0.030, 0.024, 0.036, 0.004);
  at(g, { x: DX + 0.055, y: DY + 0.020, z: 0.235 });
  fixed.add(g, M.softBlack, 'motor-connector');
  fixed.flush(root, 'differential-housing');

  // The 13-tooth pinion spins directly with the gearbox/propshaft angle.
  const bevelModule = 2 * 0.088 / 41;
  const pinionPitch = 13 * bevelModule / 2;
  const bevelR = Math.hypot(0.088, pinionPitch);

  const pinionRotor = new THREE.Group();
  pinionRotor.name = 'pinion-rotor';
  pinionRotor.position.set(DX, 0.31, 0);
  root.add(pinionRotor);

  // At zero angle a pinion tooth enters a crown-wheel gap at the mesh point.
  const pinionSpec = bevelGear({
    teeth: 13, module: bevelModule, faceWidth: 0.026,
    coneDistance: bevelR, bore: 0.010, phase: -Math.PI / 2
  });
  at(pinionSpec.geo, { rz: -Math.PI / 2 });
  pinionRotor.add(mesh(pinionSpec.geo, M.polishedSteel, 'pinion-13t'));

  const pb = new Batch();
  g = cyl(0.014, 0.145, { axis: 'x', segs: 24 });
  at(g, { x: 0.155 });
  pb.add(g, M.darkSteel, 'pinion-shaft');
  g = cyl(0.032, 0.012, { axis: 'x', segs: 24, rIn: 0.008 });
  at(g, { x: 0.222 });
  pb.add(g, M.steel, 'pinion-input-flange');
  g = boltRing(6, 0.025, bolt(0.0035, 0.006, { washer: true }), { axis: 'x' });
  at(g, { x: 0.229 });
  pb.add(g, M.zinc, 'pinion-input-bolts');
  pb.flush(pinionRotor, 'pinion');

  // Crown wheel, cage and lock pack share the mean rear-wheel roll angle.
  const crownRotor = new THREE.Group();
  crownRotor.name = 'crown-wheel-and-cage';
  crownRotor.position.set(DX, DY, 0);
  root.add(crownRotor);

  const crownSpec = bevelGear({
    teeth: 41, module: bevelModule, faceWidth: 0.026,
    coneDistance: bevelR, bore: 0.040,
    phase: Math.PI / 2 - Math.PI / 41
  });
  at(crownSpec.geo, { rx: Math.PI / 2 });
  at(crownSpec.geo, { z: -crownSpec.axial });
  crownRotor.add(mesh(crownSpec.geo, M.steel, 'crown-wheel-41t'));

  const cb = new Batch();
  for (const z of [-0.052, 0.052]) {
    g = ring(0.050, 0.066, 0.010, { axis: 'z', segs: 40 });
    at(g, { z });
    cb.add(g, M.castAlu, 'differential-cage-rings');
  }
  for (let i = 0; i < 4; i++) {
    const a = i * TAU / 4;
    g = box(0.055, 0.010, 0.008, 0.0015);
    at(g, {
      rz: a, z: -0.052,
      x: 0.046 * Math.cos(a),
      y: 0.046 * Math.sin(a)
    });
    cb.add(g, M.castAlu, 'differential-cage-spokes');
  }
  g = cyl(0.006, 0.145, { axis: 'x', segs: 16 });
  cb.add(g, M.polishedSteel, 'spider-cross-pin');
  g = ring(0.020, 0.044, 0.012, { axis: 'z', segs: 36 });
  at(g, { z: 0.006 });
  cb.add(g, M.steel, 'crown-wheel-hub');
  boltCircleZ(cb, {
    n: 6, R: 0.058, z: 0.060, sign: 1,
    label: 'cage-bolts', r: 0.0035, h: 0.006
  });

  // Six alternating lock plates, visible on the +Z side of the crown.
  for (let i = 0; i < 6; i++) {
    g = cyl(0.058, 0.003, { axis: 'z', segs: 40, rIn: 0.020 });
    at(g, { z: 0.137 + i * 0.006 });
    cb.add(g, i % 2 ? M.steel : M.friction, 'multi-plate-lock-pack');
  }
  cb.flush(crownRotor, 'crown-cage');

  // Side gears are bevel gears with independent wheel angles.  Their pivots
  // are children of the cage, so their world angles are exactly -wheelRoll.
  const sideModule = 0.0055;
  const sidePitch = 14 * sideModule / 2;
  const spiderPitch = 10 * sideModule / 2;
  const sideR = Math.hypot(sidePitch, spiderPitch);
  const sideSpec = bevelGear({
    teeth: 14, module: sideModule, faceWidth: 0.012,
    coneDistance: sideR, bore: 0.016, phase: Math.PI / 2
  });
  const sidePivots = [];

  for (const s of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.name = s < 0 ? 'side-gear-left-14t' : 'side-gear-right-14t';
    crownRotor.add(pivot);
    sidePivots.push(pivot);

    const geo = sideSpec.geo.clone();
    at(geo, { rx: s * Math.PI / 2 });
    pivot.add(mesh(geo, M.steel, s < 0 ? 'left-side-gear' : 'right-side-gear'));

    const sb = new Batch();
    g = cyl(0.018, 0.095, { axis: 'z', segs: 24, rIn: 0.010 });
    at(g, { z: s * 0.075 });
    sb.add(g, M.darkSteel, 'side-gear-output-shaft');
    g = cyl(0.040, 0.012, { axis: 'z', segs: 32, rIn: 0.014 });
    at(g, { z: s * 0.115 });
    sb.add(g, M.darkSteel, 'side-gear-output-flange');
    boltCircleZ(sb, {
      n: 6, R: 0.029, z: s * 0.123, sign: s,
      label: 'output-flange-bolts', r: 0.0035, h: 0.006
    });
    sb.flush(pivot, s < 0 ? 'left-side-gear' : 'right-side-gear');
  }

  // Two 10-tooth spider pinions on the cross pin.  Their relative spin is
  // driven only by the difference between the two rear wheel rolls.
  const spiderSpec = bevelGear({
    teeth: 10, module: sideModule, faceWidth: 0.010,
    coneDistance: sideR, bore: 0.006, phase: -Math.PI / 10
  });
  const spiderA = new THREE.Group();
  spiderA.name = 'spider-pinion-a';
  const spiderB = new THREE.Group();
  spiderB.name = 'spider-pinion-b';
  crownRotor.add(spiderA, spiderB);
  const spiderGeoA = spiderSpec.geo.clone();
  at(spiderGeoA, { rz: -Math.PI / 2 });
  spiderA.add(mesh(spiderGeoA, M.polishedSteel, 'spider-pinion-a-10t'));
  const spiderGeoB = spiderSpec.geo.clone();
  at(spiderGeoB, { rz: Math.PI / 2 });
  spiderB.add(mesh(spiderGeoB, M.polishedSteel, 'spider-pinion-b-10t'));

  return {
    id: 'differential',
    pieces: [{ group: root, side: 0 }],
    anchor: V3(
      DX + 0.116 * Math.cos(Math.PI * 0.8),
      DY + 0.116 * Math.sin(Math.PI * 0.8),
      -0.143
    ),
    update(S) {
      const left = S.wheelRoll[2];
      const right = S.wheelRoll[3];
      const mean = (left + right) * 0.5;

      pinionRotor.rotation.x = S.gs.c4;
      crownRotor.rotation.z = -mean;
      sidePivots[0].rotation.z = mean - left;
      sidePivots[1].rotation.z = mean - right;

      const spiderAngle = (right - left) * 0.7;
      spiderA.rotation.x = spiderAngle;
      spiderB.rotation.x = -spiderAngle;
    }
  };
}

function buildHalfShaft(side) {
  const root = new THREE.Group();
  root.name = side < 0 ? 'half-shaft-left' : 'half-shaft-right';

  // Local +Z is the actual, slightly inclined shaft axis.  This keeps both
  // joint centres fixed while the shaft spins about its own axis.
  const mount = new THREE.Group();
  mount.name = 'half-shaft-axis';
  mount.position.set(DX, 0.335, side * 0.125);
  const dir = V3(0, 0.0045, side * 0.610).normalize();
  const y = V3(0, 1, 0);
  y.addScaledVector(dir, -y.dot(dir)).normalize();
  const x = new THREE.Vector3().crossVectors(y, dir).normalize();
  mount.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, dir));
  root.add(mount);

  const spin = new THREE.Group();
  spin.name = 'half-shaft-rotor';
  mount.add(spin);

  const b = new Batch();
  const L = Math.hypot(0.610, 0.0045);
  let g;

  // Inner CV joint: flange, six bolts, bell housing and longitudinal ribs.
  g = cyl(0.052, 0.012, { axis: 'z', segs: 32, rIn: 0.020 });
  b.add(g, M.steel, 'inner-cv-flange');
  g = cyl(0.030, 0.035, { axis: 'z', segs: 24, rIn: 0.0165 });
  at(g, { z: 0.018 });
  b.add(g, M.darkSteel, 'inner-cv-hub');
  g = cyl(0.048, 0.060, { axis: 'z', segs: 32, rIn: 0.030 });
  at(g, { z: 0.040 });
  b.add(g, M.steel, 'inner-cv-bell-housing');
  boltCircleZ(b, {
    n: 6, R: 0.039, z: -0.007, sign: -1,
    label: 'inner-flange-six-bolts', r: 0.004, h: 0.007
  });
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6;
    g = box(0.008, 0.006, 0.045, 0.001);
    at(g, {
      rz: a, z: 0.040,
      x: 0.047 * Math.cos(a),
      y: 0.047 * Math.sin(a)
    });
    b.add(g, M.darkSteel, 'inner-cv-bell-ribs');
  }

  g = cvBoot(0.068, 0.178, 0.047, 0.024);
  b.add(g, M.rubber, 'inner-cv-convoluted-boot');
  g = ring(0.044, 0.049, 0.006, { axis: 'z', segs: 32 });
  at(g, { z: 0.071 });
  b.add(g, M.darkSteel, 'inner-boot-clamp');
  g = ring(0.022, 0.027, 0.006, { axis: 'z', segs: 32 });
  at(g, { z: 0.175 });
  b.add(g, M.darkSteel, 'inner-boot-clamp');

  // Solid shaft with end splines and an ABS-tone-ring-like toothed ring.
  g = cyl(0.0165, L - 0.340, { axis: 'z', segs: 24 });
  at(g, { z: L / 2 });
  b.add(g, M.darkSteel, 'half-shaft-tube');
  addSplines(b, 0.175, 0.225);
  addSplines(b, L - 0.225, L - 0.175);

  g = gear({ teeth: 48, module: 0.0011, width: 0.012, bore: 0.0165 });
  at(g, { ry: -Math.PI / 2, z: L - 0.215 });
  b.add(g, M.darkSteel, 'abs-tone-ring');

  // Outer CV joint, second bellows boot, threaded stub and hex hub nut.
  g = cvBoot(L - 0.190, L - 0.085, 0.024, 0.043);
  b.add(g, M.rubber, 'outer-cv-convoluted-boot');
  g = ring(0.022, 0.027, 0.006, { axis: 'z', segs: 32 });
  at(g, { z: L - 0.187 });
  b.add(g, M.darkSteel, 'outer-boot-clamp');
  g = ring(0.040, 0.045, 0.006, { axis: 'z', segs: 32 });
  at(g, { z: L - 0.088 });
  b.add(g, M.darkSteel, 'outer-boot-clamp');

  g = cyl(0.040, 0.055, { axis: 'z', segs: 32, rIn: 0.024 });
  at(g, { z: L - 0.060 });
  b.add(g, M.steel, 'outer-cv-bell-housing');
  g = cyl(0.043, 0.010, { axis: 'z', segs: 32, rIn: 0.018 });
  at(g, { z: L - 0.032 });
  b.add(g, M.steel, 'outer-cv-flange');
  boltCircleZ(b, {
    n: 6, R: 0.032, z: L - 0.025, sign: 1,
    label: 'outer-cv-bolts', r: 0.0035, h: 0.006
  });

  g = cyl(0.020, 0.055, { axis: 'z', segs: 24, rIn: 0.010 });
  at(g, { z: L - 0.010 });
  b.add(g, M.darkSteel, 'outer-threaded-stub');
  for (let i = 0; i < 5; i++) {
    g = ring(0.0195, 0.022, 0.002, { axis: 'z', segs: 24 });
    at(g, { z: L - 0.012 + i * 0.003 });
    b.add(g, M.machinedAlu, 'hub-thread-crests');
  }
  g = ring(0.010, 0.026, 0.003, { axis: 'z', segs: 28 });
  at(g, { z: L - 0.007 });
  b.add(g, M.steel, 'hub-nut-washer');
  g = cyl(0.030, 0.018, { axis: 'z', segs: 6, bevel: 0.001 });
  at(g, { z: L + 0.004 });
  b.add(g, M.darkSteel, 'hub-nut');

  b.flush(spin, side < 0 ? 'left-half-shaft' : 'right-half-shaft');
  return { group: root, spin };
}

export function buildDriveline() {
  const propshaft = buildPropshaft();
  const differential = buildDifferential();
  const left = buildHalfShaft(-1);
  const right = buildHalfShaft(1);

  const halfShafts = {
    id: 'half-shafts',
    pieces: [
      { group: left.group, side: -1 },
      { group: right.group, side: 1 }
    ],
    anchor: V3(DX, 0.335 + 0.048, -0.125),
    update(S) {
      // The left rig's local +Z points outboard along global -Z, hence the
      // opposite local sign; both world rotations equal -wheelRoll.
      left.spin.rotation.z = S.wheelRoll[2];
      right.spin.rotation.z = -S.wheelRoll[3];
    }
  };

  return [propshaft, differential, halfShafts];
}
