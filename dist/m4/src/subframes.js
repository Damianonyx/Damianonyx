import * as THREE from 'three';
import { M } from './materials.js';
import {
  mergeGeos, mirrorZ, at, plate, box, tube, cyl, ring,
  seg, circle2, roundPoly, mesh
} from './geo.js';
import { bolt, boltRing } from './elements.js';

// ---------------------------------------------------------------------------
// Small construction helpers. All geometry is authored in car coordinates.
// ---------------------------------------------------------------------------

function addGeo(buckets, material, geometry) {
  let list = buckets.get(material);
  if (!list) {
    list = [];
    buckets.set(material, list);
  }
  list.push(geometry);
}

function addPair(buckets, material, geometry) {
  addGeo(buckets, material, geometry);
  addGeo(buckets, material, mirrorZ(geometry));
}

function finishGroup(buckets, name) {
  const group = new THREE.Group();
  group.name = name;
  for (const [material, geometries] of buckets) {
    const merged = mergeGeos(geometries);
    group.add(mesh(merged, material, `${name}-${material.name || 'merged'}`));
  }
  return group;
}

function boxAt(sx, sy, sz, r, x, y, z) {
  return at(box(sx, sy, sz, r, seg(3, 2)), { x, y, z });
}

function cylAt(r, len, axis, x, y, z, rIn = 0, bevel = 0) {
  return at(cyl(r, len, { axis, segs: seg(28, 16), rIn, bevel }), { x, y, z });
}

function ringAt(rIn, rOut, len, axis, x, y, z, bevel = 0.0008) {
  return at(ring(rIn, rOut, len, { axis, segs: seg(32, 18), bevel }), { x, y, z });
}

function plateAt(outline, thickness, axis, x, y, z, holes = [], bevel = 0.001) {
  return at(
    plate(outline, thickness, {
      axis, bevel, holes, curveSegments: seg(16, 10)
    }),
    { x, y, z }
  );
}

function boltAt(r, h, axis, x, y, z) {
  let rx = 0;
  let rz = 0;
  if (axis === 'z') rx = Math.PI / 2;
  else if (axis === '-z') rx = -Math.PI / 2;
  else if (axis === 'x') rz = -Math.PI / 2;
  else if (axis === '-x') rz = Math.PI / 2;
  return at(bolt(r, h), { x, y, z, rx, rz });
}

function boltRingAt(n, radius, r, h, axis, x, y, z, phase = 0) {
  return at(boltRing(n, radius, bolt(r, h), { axis, phase }), { x, y, z });
}

// ---------------------------------------------------------------------------
// Front axle carrier
// ---------------------------------------------------------------------------

function buildFrontSubframe() {
  const b = new Map();

  // Perforated shear panel: the openings keep the casting visually light and
  // leave the centre below the sump at y = 0.142 m.
  const panelHoles = [];
  for (const [x, z, r] of [
    [1.28, 0, 0.045], [1.47, 0, 0.042], [1.62, 0, 0.028],
    [1.25, -0.25, 0.030], [1.25, 0.25, 0.030],
    [1.40, -0.27, 0.036], [1.40, 0.27, 0.036],
    [1.58, -0.25, 0.028], [1.58, 0.25, 0.028],
    [1.65, -0.17, 0.020], [1.65, 0.17, 0.020]
  ]) {
    panelHoles.push(circle2(x, z, r, seg(24, 14)));
  }
  for (const z of [-0.32, 0.32]) {
    panelHoles.push(roundPoly([
      [1.50, z - 0.012], [1.56, z - 0.012],
      [1.56, z + 0.012], [1.50, z + 0.012]
    ], 0.005, 3));
  }
  addGeo(
    b, M.ecoatDark,
    plateAt(
      roundPoly([
        [1.19, -0.385], [1.69, -0.385],
        [1.69, 0.385], [1.19, 0.385]
      ], 0.022, 4),
      0.006, 'y', 0, 0.142, 0, panelHoles, 0.0008
    )
  );

  // Rear cross member: low through the centre, rising into the side rails.
  addGeo(b, M.ecoat, tube([
    [1.22, 0.190, -0.385],
    [1.22, 0.172, -0.300],
    [1.22, 0.150, -0.190],
    [1.22, 0.149, 0],
    [1.22, 0.150, 0.190],
    [1.22, 0.172, 0.300],
    [1.22, 0.190, 0.385]
  ], t => 0.009 + 0.006 * Math.pow(Math.abs(t - 0.5) * 2, 2), {
    segs: seg(88), radial: seg(14, 10)
  }));

  const rearFlangeHoles = [];
  for (const z of [-0.16, -0.08, 0.08, 0.16]) {
    rearFlangeHoles.push(circle2(1.22, z, 0.006, seg(14, 10)));
  }
  addGeo(b, M.ecoat, plateAt(
    roundPoly([
      [1.185, -0.22], [1.255, -0.22],
      [1.255, 0.22], [1.185, 0.22]
    ], 0.008, 3),
    0.003, 'y', 0, 0.158, 0, rearFlangeHoles, 0.0006
  ));
  addPair(b, M.ecoat, boxAt(0.060, 0.045, 0.012, 0.003, 1.22, 0.180, 0.385));

  // Front cross member and its drilled top flange.
  addGeo(b, M.ecoat, tube([
    [1.66, 0.185, -0.390],
    [1.66, 0.195, -0.250],
    [1.66, 0.198, 0],
    [1.66, 0.195, 0.250],
    [1.66, 0.185, 0.390]
  ], 0.017, { segs: seg(72), radial: seg(16, 10) }));

  const frontFlangeHoles = [];
  for (const z of [-0.28, -0.18, -0.08, 0.08, 0.18, 0.28]) {
    frontFlangeHoles.push(circle2(1.66, z, 0.006, seg(14, 10)));
  }
  addGeo(b, M.ecoat, plateAt(
    roundPoly([
      [1.625, -0.36], [1.695, -0.36],
      [1.695, 0.36], [1.625, 0.36]
    ], 0.010, 3),
    0.006, 'y', 0, 0.214, 0, frontFlangeHoles, 0.0007
  ));
  for (const z of [-0.30, 0.30]) {
    addGeo(b, M.ecoat, boxAt(0.050, 0.034, 0.012, 0.003, 1.66, 0.194, z));
  }
  addPair(b, M.ecoat, boxAt(0.070, 0.050, 0.012, 0.003, 1.66, 0.190, 0.385));

  // Side rails: closed hydroformed centre, separate top and outer flanges,
  // lower reinforcement and raised swages.
  const railTopHoles = [1.27, 1.37, 1.47, 1.62]
    .map(x => circle2(x, 0.361, 0.006, seg(14, 10)));
  const railOuterHoles = [1.28, 1.38, 1.48, 1.58]
    .map(x => circle2(x, 0.183, 0.012, seg(14, 10)));

  addPair(b, M.ecoat, boxAt(0.440, 0.040, 0.034, 0.005, 1.44, 0.183, 0.360));
  addPair(b, M.ecoat, plateAt(
    roundPoly([
      [1.22, 0.325], [1.66, 0.325],
      [1.66, 0.397], [1.22, 0.397]
    ], 0.007, 3),
    0.006, 'y', 0, 0.205, 0, railTopHoles, 0.0007
  ));
  addPair(b, M.ecoat, plateAt(
    roundPoly([
      [1.23, 0.158], [1.65, 0.158],
      [1.65, 0.205], [1.23, 0.205]
    ], 0.006, 3),
    0.005, 'z', 0, 0, 0.3795, railOuterHoles, 0.0006
  ));
  addPair(b, M.ecoatDark, boxAt(0.380, 0.020, 0.044, 0.003, 1.43, 0.154, 0.360));

  for (const y of [0.174, 0.193]) {
    addPair(b, M.ecoat, boxAt(0.320, 0.005, 0.006, 0.002, 1.44, y, 0.384));
  }
  addPair(b, M.ecoat, boxAt(0.300, 0.005, 0.008, 0.002, 1.44, 0.2105, 0.345));

  // Control-arm bearing housings with rubber and a bright inner sleeve.
  for (const [x, y] of [[1.30, 0.200], [1.60, 0.205]]) {
    addPair(b, M.castAlu, ringAt(0.026, 0.040, 0.050, 'z', x, y, 0.360));
    addPair(b, M.castAlu, ringAt(0.026, 0.047, 0.008, 'z', x, y, 0.389));
    addPair(b, M.rubber, ringAt(0.016, 0.026, 0.052, 'z', x, y, 0.360));
    addPair(b, M.machinedAlu, ringAt(0.013, 0.0165, 0.054, 'z', x, y, 0.360));
    addPair(b, M.zinc, boltRingAt(
      4, 0.036, 0.0032, 0.0055, 'z', x, y, 0.394, Math.PI / 4
    ));
  }

  // Engine-mount pads and their cast support brackets.
  addPair(b, M.castAlu, boxAt(0.105, 0.034, 0.150, 0.006, 1.33, 0.200, 0.285));
  addPair(b, M.castAlu, boxAt(0.100, 0.020, 0.055, 0.004, 1.33, 0.225, 0.220));
  addPair(b, M.machinedAlu, boxAt(0.092, 0.004, 0.048, 0.0015, 1.33, 0.237, 0.220));
  addPair(b, M.zinc, boltRingAt(
    4, 0.020, 0.0032, 0.006, 'y', 1.33, 0.239, 0.220, Math.PI / 4
  ));
  for (const x of [1.295, 1.365]) {
    addPair(b, M.castAlu, plateAt(
      roundPoly([
        [0.215, 0.183], [0.350, 0.183],
        [0.350, 0.215], [0.245, 0.225], [0.215, 0.215]
      ], 0.005, 3),
      0.006, 'x', x, 0, 0, [], 0.0006
    ));
  }

  // Steering-rack cradle. The rack cylinder remains empty above the lower
  // bridge; the side cheeks sit outboard of the rack ends.
  addGeo(b, M.ecoat, tube([
    [1.575, 0.149, -0.390],
    [1.575, 0.149, 0],
    [1.575, 0.149, 0.390]
  ], 0.010, { segs: seg(48), radial: seg(14, 10) }));

  const cheekHoles = [
    circle2(1.575, 0.178, 0.006, seg(18, 12)),
    circle2(1.595, 0.205, 0.006, seg(14, 10))
  ];
  addPair(b, M.ecoat, plateAt(
    roundPoly([
      [1.535, 0.150], [1.615, 0.150],
      [1.615, 0.215], [1.595, 0.225],
      [1.555, 0.225], [1.535, 0.215]
    ], 0.008, 3),
    0.008, 'z', 0, 0, 0.392, cheekHoles, 0.0008
  ));
  addPair(b, M.rubber, boxAt(0.050, 0.012, 0.060, 0.003, 1.575, 0.153, 0.250));
  addPair(b, M.zinc, boltAt(0.0035, 0.005, 'z', 1.575, 0.178, 0.397));
  addPair(b, M.zinc, boltAt(0.0035, 0.005, 'z', 1.595, 0.205, 0.397));

  // Front anti-roll bar, bent back at both ends, with two rubber bushes.
  addGeo(b, M.darkSteel, tube([
    [1.50, 0.235, -0.50],
    [1.60, 0.235, -0.50],
    [1.72, 0.235, -0.52],
    [1.72, 0.235, 0],
    [1.72, 0.235, 0.52],
    [1.60, 0.235, 0.50],
    [1.50, 0.235, 0.50]
  ], 0.0125, { segs: seg(104), radial: seg(14, 10) }));

  addPair(b, M.rubber, ringAt(0.0128, 0.022, 0.052, 'z', 1.72, 0.235, 0.300));
  addPair(b, M.blackSteel, plateAt(
    roundPoly([
      [0.265, 0.185], [0.335, 0.185],
      [0.335, 0.225], [0.320, 0.245],
      [0.280, 0.245], [0.265, 0.225]
    ], 0.006, 3),
    0.010, 'x', 1.680, 0, 0,
    [circle2(0.300, 0.215, 0.006, seg(14, 10))], 0.0006
  ));
  addPair(b, M.blackSteel, boxAt(0.060, 0.018, 0.060, 0.004, 1.700, 0.213, 0.300));
  addPair(b, M.darkSteel, cylAt(0.016, 0.020, 'x', 1.495, 0.235, 0.500, 0, 0.002));
  addPair(b, M.zinc, boltAt(0.005, 0.008, '-x', 1.483, 0.235, 0.500));

  // Flush spot-weld rows around the shear panel perimeter.
  for (let i = 0; i < 11; i++) {
    const x = 1.23 + i * 0.041;
    for (const z of [-0.355, 0.355]) {
      addGeo(b, M.ecoatDark, cylAt(0.0032, 0.0012, 'y', x, 0.1454, z));
    }
  }
  for (let i = 0; i < 7; i++) {
    const z = -0.30 + i * 0.10;
    for (const x of [1.215, 1.675]) {
      addGeo(b, M.ecoatDark, cylAt(0.0032, 0.0012, 'y', x, 0.1454, z));
    }
  }

  return finishGroup(b, 'front-subframe');
}

// ---------------------------------------------------------------------------
// Rear axle carrier
// ---------------------------------------------------------------------------

function buildRearSubframe() {
  const b = new Map();

  // Arched cross members clear the propshaft and exhaust below.
  for (const x of [-1.13, -1.74]) {
    addGeo(b, M.blackSteel, tube([
      [x, 0.318, -0.430],
      [x, 0.335, -0.300],
      [x, 0.360, 0],
      [x, 0.335, 0.300],
      [x, 0.318, 0.430]
    ], 0.024, { segs: seg(72), radial: seg(16, 10) }));

    const topHoles = [0, -0.26, -0.13, 0.13, 0.26]
      .map(z => circle2(x, z, 0.012, seg(16, 10)));
    addGeo(b, M.blackSteel, plateAt(
      roundPoly([
        [x - 0.055, -0.36], [x + 0.055, -0.36],
        [x + 0.055, 0.36], [x - 0.055, 0.36]
      ], 0.012, 3),
      0.005, 'y', 0, 0.384, 0, topHoles, 0.0007
    ));
    addPair(b, M.blackSteel, boxAt(0.070, 0.006, 0.160, 0.002, x, 0.389, 0.200));

    addPair(b, M.blackSteel, plateAt(
      roundPoly([
        [x - 0.070, 0.300], [x + 0.070, 0.300],
        [x + 0.045, 0.355], [x, 0.375], [x - 0.045, 0.355]
      ], 0.008, 3),
      0.008, 'z', 0, 0, 0.300,
      [circle2(x, 0.330, 0.012, seg(14, 10))], 0.0006
    ));

    for (const z of [-0.32, -0.08, 0.08, 0.32]) {
      for (const dx of [-0.035, 0.035]) {
        addGeo(b, M.blackSteel, cylAt(0.003, 0.0012, 'y', x + dx, 0.387, z));
      }
    }
  }

  // Dipped side members stay below the half-shaft centreline, then curve up
  // at the front and rear ends to the four body mounts.
  addPair(b, M.blackSteel, tube([
    [-1.76, 0.435, 0.405],
    [-1.74, 0.355, 0.330],
    [-1.68, 0.315, 0.300],
    [-1.56, 0.292, 0.300],
    [-1.43, 0.282, 0.300],
    [-1.30, 0.292, 0.300],
    [-1.18, 0.320, 0.300],
    [-1.10, 0.385, 0.350],
    [-1.10, 0.435, 0.405]
  ], 0.022, { segs: seg(112), radial: seg(14, 10) }));

  addPair(b, M.blackSteel, boxAt(0.340, 0.012, 0.018, 0.003, -1.43, 0.268, 0.300));
  addPair(b, M.blackSteel, boxAt(0.260, 0.005, 0.006, 0.002, -1.43, 0.292, 0.323));
  for (const x of [-1.56, -1.49, -1.42, -1.35, -1.28]) {
    addPair(b, M.blackSteel, cylAt(0.003, 0.0015, 'z', x, 0.268, 0.310));
  }

  // Four body mounts: paired cheeks, a cast housing, large rubber bush and
  // a machined through sleeve.
  for (const x of [-1.76, -1.10]) {
    for (const dx of [-0.047, 0.047]) {
      addPair(b, M.blackSteel, plateAt(
        roundPoly([
          [0.365, 0.395], [0.455, 0.395],
          [0.465, 0.475], [0.445, 0.505],
          [0.395, 0.505], [0.365, 0.475]
        ], 0.010, 3),
        0.010, 'x', x + dx, 0, 0,
        [circle2(0.420, 0.470, 0.016, seg(24, 14))], 0.0008
      ));
    }
    addPair(b, M.blackSteel, boxAt(0.090, 0.018, 0.075, 0.004, x, 0.423, 0.405));
    addPair(b, M.blackSteel, ringAt(0.032, 0.048, 0.074, 'x', x, 0.470, 0.420));
    addPair(b, M.rubber, ringAt(0.017, 0.032, 0.078, 'x', x, 0.470, 0.420));
    addPair(b, M.machinedAlu, ringAt(0.013, 0.017, 0.082, 'x', x, 0.470, 0.420));
  }

  // Differential mounts, kept outboard of the differential box and below
  // the half-shaft centreline.
  addPair(b, M.castAlu, boxAt(0.100, 0.035, 0.055, 0.005, -1.43, 0.270, 0.285));
  addPair(b, M.rubber, ringAt(0.011, 0.026, 0.048, 'z', -1.43, 0.286, 0.275));
  addPair(b, M.machinedAlu, ringAt(0.008, 0.011, 0.052, 'z', -1.43, 0.286, 0.275));
  addPair(b, M.castAlu, ringAt(0.011, 0.032, 0.010, 'z', -1.43, 0.286, 0.302));

  // Suspension-link brackets with real pin holes and gusseted supports.
  for (const x of [-1.60, -1.26]) {
    addPair(b, M.blackSteel, boxAt(0.070, 0.025, 0.170, 0.005, x, 0.265, 0.375));
    addPair(b, M.blackSteel, plateAt(
      roundPoly([
        [x - 0.060, 0.235], [x + 0.060, 0.235],
        [x + 0.065, 0.300], [x + 0.025, 0.335],
        [x - 0.045, 0.325], [x - 0.065, 0.275]
      ], 0.008, 3),
      0.012, 'z', 0, 0, 0.460,
      [
        circle2(x, 0.285, 0.008, seg(20, 12)),
        circle2(x + 0.035, 0.255, 0.006, seg(14, 10))
      ], 0.0008
    ));
    addPair(b, M.zinc, boltAt(0.005, 0.008, 'z', x, 0.285, 0.468));
  }

  // Rear anti-roll bar and its two clamped rubber bushes.
  addGeo(b, M.darkSteel, tube([
    [-1.80, 0.330, -0.50],
    [-1.80, 0.330, 0],
    [-1.80, 0.330, 0.50]
  ], 0.011, { segs: seg(72), radial: seg(14, 10) }));

  addPair(b, M.rubber, ringAt(0.0113, 0.019, 0.045, 'z', -1.80, 0.330, 0.300));
  addPair(b, M.blackSteel, boxAt(0.075, 0.018, 0.060, 0.004, -1.775, 0.305, 0.300));
  addPair(b, M.blackSteel, plateAt(
    roundPoly([
      [-1.820, 0.292], [-1.730, 0.292],
      [-1.730, 0.352], [-1.820, 0.352]
    ], 0.008, 3),
    0.008, 'z', 0, 0, 0.300,
    [circle2(-1.80, 0.330, 0.012, seg(20, 12))], 0.0006
  ));
  addPair(b, M.darkSteel, cylAt(0.014, 0.025, 'z', -1.80, 0.330, 0.4875));

  // Short drop links and their drilled support brackets.
  addPair(b, M.blackSteel, boxAt(0.080, 0.025, 0.090, 0.004, -1.750, 0.300, 0.425));
  addPair(b, M.blackSteel, plateAt(
    roundPoly([
      [-1.810, 0.245], [-1.730, 0.245],
      [-1.720, 0.335], [-1.760, 0.355], [-1.810, 0.335]
    ], 0.006, 3),
    0.012, 'z', 0, 0, 0.460,
    [
      circle2(-1.770, 0.265, 0.008, seg(16, 10)),
      circle2(-1.750, 0.325, 0.006, seg(14, 10))
    ], 0.0007
  ));
  addPair(b, M.darkSteel, tube([
    [-1.80, 0.322, 0.460],
    [-1.79, 0.295, 0.460],
    [-1.77, 0.265, 0.460]
  ], 0.007, { segs: seg(24), radial: seg(10, 8) }));
  addPair(b, M.darkSteel, cylAt(0.012, 0.016, 'z', -1.80, 0.322, 0.460, 0, 0.0015));
  addPair(b, M.darkSteel, cylAt(0.012, 0.016, 'z', -1.77, 0.265, 0.460, 0, 0.0015));
  addPair(b, M.zinc, boltAt(0.0045, 0.007, 'z', -1.77, 0.265, 0.470));

  return finishGroup(b, 'rear-subframe');
}

export function buildSubframes() {
  return [
    {
      id: 'front-subframe',
      pieces: [{ group: buildFrontSubframe(), side: 0 }],
      anchor: new THREE.Vector3(1.66, 0.217, 0)
    },
    {
      id: 'rear-subframe',
      pieces: [{ group: buildRearSubframe(), side: 0 }],
      anchor: new THREE.Vector3(-1.43, 0.304, 0.30)
    }
  ];
}
