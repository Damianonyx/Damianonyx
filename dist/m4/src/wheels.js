import * as THREE from 'three';
import { M } from './materials.js';
import {
  seg, lathe, cyl, ring, box, plate, circle2,
  at, mergeGeos, mirrorZ, mesh, clamp
} from './geo.js';

const TAU = Math.PI * 2;

function pushPoint(list, z, r) {
  const last = list[list.length - 1];
  if (!last || Math.abs(last[0] - z) > 1e-8 || Math.abs(last[1] - r) > 1e-8) {
    list.push([z, r]);
  }
}

// A closed tyre section: bead, inner casing, bulged sidewalls, rounded shoulders,
// four 6 mm circumferential grooves and a 3 mm tread base under the blocks.
function tyreProfile(R, W, rimR) {
  const h = W / 2;
  const beadZ = h - 0.012;
  const innerBeadZ = h - 0.027;
  const treadHalf = W * 0.39;
  const baseR = R - 0.003;
  const grooveR = R - 0.006;
  const shoulderStart = R - 0.030;
  const shoulderZ = h - 0.008;
  const shoulderAx = shoulderZ - treadHalf;
  const p = [];

  // Outer bead and sidewall, from the bead towards the tread.
  pushPoint(p, innerBeadZ, rimR - 0.009);
  pushPoint(p, beadZ, rimR - 0.005);
  pushPoint(p, h - 0.006, rimR + 0.001);
  pushPoint(p, h - 0.001, rimR + 0.004);
  pushPoint(p, h, rimR + 0.012);
  pushPoint(p, h, rimR + 0.030);
  pushPoint(p, h - 0.001, R - 0.048);
  pushPoint(p, h - 0.004, R - 0.038);
  pushPoint(p, shoulderZ, shoulderStart);

  for (let j = 1; j <= 6; j++) {
    const t = j / 6;
    const a = t * Math.PI / 2;
    pushPoint(p,
      treadHalf + shoulderAx * Math.cos(a),
      shoulderStart + (baseR - shoulderStart) * Math.sin(a));
  }

  // Grooves are part of the revolution profile, so they remain real geometry.
  const grooveWidth = 0.009;
  const grooves = [-0.72, -0.24, 0.24, 0.72].map(f => f * treadHalf);
  for (const g of grooves) {
    const entry = g + grooveWidth / 2;
    const exit = g - grooveWidth / 2;
    pushPoint(p, entry, baseR);
    pushPoint(p, entry - 0.0007, grooveR);
    pushPoint(p, exit + 0.0007, grooveR);
    pushPoint(p, exit, baseR);
  }
  pushPoint(p, -treadHalf, baseR);

  // Inner shoulder and sidewall, back to the inner bead.
  for (let j = 1; j <= 6; j++) {
    const t = j / 6;
    const a = t * Math.PI / 2;
    pushPoint(p,
      -(treadHalf + shoulderAx * Math.sin(a)),
      baseR + (shoulderStart - baseR) * (1 - Math.cos(a)));
  }
  pushPoint(p, -h + 0.004, R - 0.038);
  pushPoint(p, -h + 0.001, R - 0.048);
  pushPoint(p, -h, rimR + 0.030);
  pushPoint(p, -h, rimR + 0.012);
  pushPoint(p, -h + 0.001, rimR + 0.004);
  pushPoint(p, -h + 0.006, rimR + 0.001);
  pushPoint(p, -beadZ, rimR - 0.005);
  pushPoint(p, -innerBeadZ, rimR - 0.009);

  // The inside of the tyre is open around the rim barrel.
  pushPoint(p, -innerBeadZ + 0.008, rimR - 0.014);
  pushPoint(p, 0, rimR - 0.014);
  pushPoint(p, innerBeadZ - 0.008, rimR - 0.014);
  return p;
}

function makeTreadBlocks(R, W) {
  const geos = [];
  const treadHalf = W * 0.39;
  const grooveWidth = 0.009;
  const grooveCenters = [-0.72, -0.24, 0.24, 0.72].map(f => f * treadHalf);
  const rows = [];
  let start = -treadHalf;
  for (const g of grooveCenters) {
    rows.push([start, g - grooveWidth / 2]);
    start = g + grooveWidth / 2;
  }
  rows.push([start, treadHalf]);

  const n = seg(44, 28);
  const pitch = TAU / n;
  const blockAngle = pitch * 0.84;
  const tangent = 2 * R * Math.sin(blockAngle / 2);
  const depth = 0.0032;
  const radial = R - depth / 2;

  for (let row = 0; row < rows.length; row++) {
    const z0 = rows[row][0] + 0.0012;
    const z1 = rows[row][1] - 0.0012;
    const halfZ = (z1 - z0) / 2;
    const centreZ = (z0 + z1) / 2;
    const shear = (row % 2 === 0 ? 1 : -1) * (0.07 + row * 0.008);
    const skew = shear * tangent / 2;

    // A parallelogram in the tangent/axial plane makes diagonal sipes.
    const outline = [
      [-tangent / 2, -halfZ - skew],
      [tangent / 2, -halfZ + skew],
      [tangent / 2, halfZ + skew],
      [-tangent / 2, halfZ - skew]
    ];

    for (let j = 0; j < n; j++) {
      const a = (j + (row % 2) * 0.5) * pitch + row * 0.013;
      const g = plate(outline, depth, { axis: 'y', bevel: 0 });
      at(g, {
        x: -Math.sin(a) * radial,
        y: Math.cos(a) * radial,
        z: centreZ,
        rz: a
      });
      geos.push(g);
    }
  }
  return geos;
}

function makeSidewallBars(R, W, rimR) {
  const geos = [];
  const h = W / 2;
  const r = rimR + (R - rimR) * 0.25;
  const n = seg(52, 32);
  for (let j = 0; j < n; j++) {
    const a = TAU * j / n;
    const length = j % 4 === 0 ? 0.015 : 0.008;
    const g = box(length, 0.0024, 0.0011, 0);
    at(g, {
      x: -Math.sin(a) * r,
      y: Math.cos(a) * r,
      z: h + 0.00055,
      rz: a
    });
    geos.push(g);
  }
  return geos;
}

function makeTyre(R, W, rimR) {
  return [
    lathe(tyreProfile(R, W, rimR), {
      axis: 'z', segs: seg(112, 64), closed: true, crease: 0.42
    }),
    ...makeTreadBlocks(R, W),
    ...makeSidewallBars(R, W, rimR)
  ];
}

// Forged double-spoke section: a strong, deep spoke with a dished profile.
// The radial stations are denser than 12 mm so the dish curve stays smooth.
function makeSpokeBase(rimR) {
  const r0 = 0.050;
  const r1 = rimR - 0.006;
  const knots = [
    [r0, 0.021],
    [0.078, 0.0165],
    [0.145, 0.0130],
    [r1 - 0.018, 0.0125],
    [r1, 0.0175]
  ];
  const radii = [r0];
  for (let i = 0; i < knots.length - 1; i++) {
    const a = knots[i][0];
    const b = knots[i + 1][0];
    const n = Math.max(1, Math.ceil((b - a) / 0.012));
    for (let k = 1; k <= n; k++) radii.push(a + (b - a) * (k / n));
  }
  const widthAt = (r) => {
    for (let i = 1; i < knots.length; i++) {
      if (r <= knots[i][0]) {
        const a = knots[i - 1];
        const b = knots[i];
        const t = (r - a[0]) / (b[0] - a[0]);
        return a[1] + (b[1] - a[1]) * t;
      }
    }
    return knots[knots.length - 1][1];
  };
  const left = radii.map(r => [-widthAt(r), r]);
  const right = radii.slice().reverse().map(r => [widthAt(r), r]);
  const main = plate(left.concat(right), 0.024, { axis: 'z', bevel: 0.0022 });

  // One machined face per spoke: 62 % of the local width, inset in r so a
  // black chamfer stays visible on both sides of the bright surface.
  const fr0 = 0.085;
  const fr1 = r1 - 0.006;
  const fr = [fr0];
  for (let i = 0; i < knots.length - 1; i++) {
    const a = Math.max(fr0, knots[i][0]);
    const b = Math.min(fr1, knots[i + 1][0]);
    if (b <= a) continue;
    const n = Math.max(1, Math.ceil((b - a) / 0.012));
    for (let k = 1; k <= n; k++) fr.push(a + (b - a) * (k / n));
  }
  if (fr[fr.length - 1] < fr1) fr.push(fr1);
  const fl = fr.map(r => [-0.31 * widthAt(r), r]);
  const frr = fr.slice().reverse().map(r => [0.31 * widthAt(r), r]);
  const face = plate(fl.concat(frr), 0.0016, { axis: 'z', bevel: 0.0003 });

  return { main, face, r0, r1 };
}

// Extruded spokes are bent in place: the angular sweep opens each pair into a
// narrow V towards the rim and the radial profile dishes the spokes inward.
// The machined face is bent with the same map, offset so its front sits 0.6 mm
// proud of the black face. Brake clearance: at r > 0.12 nothing comes closer
// to the hub plane than z = faceZ - 0.045.
function bendSpoke(geo, options) {
  const { r0, r1, angle, split, innerFront, outerFront, thickness } = options;
  const offset = options.offset || 0;
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const r = pos.getY(i);
    const z = pos.getZ(i);
    const t = clamp((r - r0) / (r1 - r0), 0, 1);
    const a = angle + split * (0.05 + 0.17 * t);
    let front = innerFront + (outerFront - innerFront) * t;
    if (r > 0.12) front = Math.max(front, outerFront - 0.045);
    const c = Math.cos(a);
    const s = Math.sin(a);
    pos.setXYZ(i,
      x * c - r * s,
      x * s + r * c,
      front - thickness / 2 + offset + z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.attributes.normal.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function makeRim(W, rimR, faceZ) {
  const h = W / 2;
  const zf = faceZ;
  const zb = -h + 0.012;
  const forged = [];
  const cut = [];
  const zinc = [];
  const rubber = [];
  const black = [];
  const blue = [];
  const white = [];

  const barrelProfile = [
    [zb, rimR - 0.004],
    [zb - 0.003, rimR - 0.001],
    [zb - 0.003, rimR],
    [zb + 0.002, rimR],
    [zb + 0.008, rimR - 0.002],
    [zf - 0.008, rimR - 0.002],
    [zf - 0.002, rimR - 0.001],
    [zf, rimR],
    [zf, rimR - 0.005],
    [zf - 0.006, rimR - 0.012],
    [zb + 0.006, rimR - 0.012],
    [zb, rimR - 0.008]
  ];
  forged.push(lathe(barrelProfile, {
    axis: 'z', segs: seg(96, 56), closed: true, crease: 0.35
  }));

  for (const sign of [-1, 1]) {
    const lip = ring(rimR - 0.011, rimR, 0.003, {
      axis: 'z', segs: seg(96, 56), bevel: 0.0005
    });
    at(lip, { z: sign > 0 ? zf - 0.0015 : zb + 0.0015 });
    cut.push(lip);
  }

  const base = makeSpokeBase(rimR);
  for (let pair = 0; pair < 5; pair++) {
    const pairAngle = pair * TAU / 5;
    for (const split of [-1, 1]) {
      const common = {
        r0: base.r0,
        r1: base.r1,
        angle: pairAngle,
        split
      };
      forged.push(bendSpoke(base.main.clone(), {
        ...common, innerFront: 0.060, outerFront: faceZ - 0.001, thickness: 0.024
      }));
      cut.push(bendSpoke(base.face.clone(), {
        ...common, innerFront: 0.060, outerFront: faceZ - 0.001, thickness: 0.0016, offset: 0.024
      }));
    }
  }

  const hub = cyl(0.073, 0.034, { axis: 'z', segs: seg(56, 36), bevel: 0.002 });
  at(hub, { z: 0.043 });
  forged.push(hub);
  const hubRing = ring(0.034, 0.074, 0.004, {
    axis: 'z', segs: seg(56, 36), bevel: 0.0007
  });
  at(hubRing, { z: 0.060 });
  forged.push(hubRing);

  const capBase = cyl(0.034, 0.008, { axis: 'z', segs: seg(48, 32), bevel: 0.001 });
  at(capBase, { z: 0.064 });
  forged.push(capBase);
  const capRing = ring(0.0305, 0.034, 0.003, {
    axis: 'z', segs: seg(48, 32), bevel: 0.0004
  });
  at(capRing, { z: 0.0675 });
  forged.push(capRing);

  // Plain blue/white quartered centre cap, without a badge.
  for (let q = 0; q < 4; q++) {
    const start = q * Math.PI / 2;
    const outline = [[0, 0]];
    for (let j = 0; j <= 10; j++) {
      const a = start + j / 10 * Math.PI / 2;
      outline.push([0.030 * Math.cos(a), 0.030 * Math.sin(a)]);
    }
    const g = plate(outline, 0.0012, { axis: 'z', bevel: 0 });
    at(g, { z: 0.0686 });
    (q % 2 === 0 ? blue : white).push(g);
  }

  // Five conical seats, washers and hexagon wheel bolts.
  for (let j = 0; j < 5; j++) {
    const a = TAU * j / 5 + Math.PI / 2;
    const x = 0.047 * Math.cos(a);
    const y = 0.047 * Math.sin(a);
    const seat = cyl(0.009, 0.005, { axis: 'z', segs: 24, r2: 0.0055 });
    at(seat, { x, y, z: 0.0615 });
    const washer = ring(0.0065, 0.0085, 0.0015, {
      axis: 'z', segs: 24, bevel: 0.0002
    });
    at(washer, { x, y, z: 0.063 });
    const head = cyl(0.006, 0.005, {
      axis: 'z', segs: 6, bevel: 0.00045
    });
    at(head, { x, y, z: 0.066 });
    zinc.push(seat, washer, head);
  }

  const valveAngle = 0.55;
  const valveRadius = 0.218;
  const vx = Math.cos(valveAngle) * valveRadius;
  const vy = Math.sin(valveAngle) * valveRadius;
  const valve = cyl(0.0032, 0.020, { axis: 'z', segs: 12, bevel: 0.0004 });
  at(valve, { x: vx, y: vy, z: 0.105 });
  rubber.push(valve);
  const valveCap = cyl(0.004, 0.006, { axis: 'z', segs: 12, bevel: 0.0005 });
  at(valveCap, { x: vx, y: vy, z: 0.117 });
  black.push(valveCap);

  // Small balance weights on the inner barrel.
  for (const a of [1.05, 2.35, 3.75, 5.15]) {
    const r = rimR - 0.018;
    const g = box(0.020, 0.006, 0.014, 0);
    at(g, {
      x: -Math.sin(a) * r,
      y: Math.cos(a) * r,
      z: -h + 0.025,
      rz: a
    });
    zinc.push(g);
  }

  return [
    { name: 'rim-forged', mat: M.forgedRim, geos: forged },
    { name: 'rim-cut-faces', mat: M.rimCut, geos: cut },
    { name: 'wheel-bolts-and-weights', mat: M.zinc, geos: zinc },
    { name: 'valve-stem', mat: M.rubber, geos: rubber },
    { name: 'valve-cap', mat: M.blackSteel, geos: black },
    { name: 'cap-blue-quarters', mat: M.paint, geos: blue },
    { name: 'cap-white-quarters', mat: M.ceramic, geos: white }
  ];
}

function makeBrake(front) {
  const discZ = front ? -0.032 : -0.030;
  const discGeos = [];
  const darkGeos = [];
  const heatGeos = [];
  const caliperGeos = [];
  const bracketGeos = [];
  const pistonGeos = [];
  const pads = [];

  const outerN = seg(72, 44);
  const innerN = seg(48, 32);
  const holes = [circle2(0, 0, 0.083, innerN)];
  const addHoles = (count, radius, holeRadius, phase) => {
    for (let j = 0; j < count; j++) {
      const a = TAU * j / count + phase;
      const cx = Math.cos(a) * radius;
      const cy = Math.sin(a) * radius;
      const hole = [];
      for (let k = 0; k < 8; k++) {
        const b = TAU * k / 8;
        hole.push([cx + Math.cos(b) * holeRadius, cy + Math.sin(b) * holeRadius]);
      }
      holes.push(hole);
    }
  };
  addHoles(seg(20, 12), 0.154, 0.0030, 0);
  addHoles(seg(14, 8), 0.116, 0.0024, 0.11);

  // Two drilled friction plates with visible ventilating vanes between them.
  for (const offset of [-0.0055, 0.0055]) {
    const g = plate(circle2(0, 0, 0.190, outerN), 0.003, {
      axis: 'z', bevel: 0.00035, holes
    });
    at(g, { z: discZ + offset });
    discGeos.push(g);
  }
  const hat = ring(0.034, 0.087, 0.020, {
    axis: 'z', segs: seg(64, 40), bevel: 0.001
  });
  at(hat, { z: discZ + 0.004 });
  discGeos.push(hat);

  const vaneCount = seg(28, 18);
  for (let j = 0; j < vaneCount; j++) {
    const a = TAU * j / vaneCount;
    const r = 0.137;
    const g = box(0.004, 0.088, 0.009, 0);
    at(g, {
      x: -Math.sin(a) * r,
      y: Math.cos(a) * r,
      z: discZ,
      rz: a
    });
    darkGeos.push(g);
  }
  for (let j = 0; j < 5; j++) {
    const a = TAU * j / 5;
    const g = cyl(0.004, 0.003, { axis: 'z', segs: 6, bevel: 0.0003 });
    at(g, { x: Math.cos(a) * 0.058, y: Math.sin(a) * 0.058, z: discZ + 0.0155 });
    darkGeos.push(g);
  }

  // A narrow emissive rim is an explainer-style cue at extreme disc temperature.
  const heat = ring(0.174, 0.188, 0.0006, {
    axis: 'z', segs: seg(72, 44), bevel: 0
  });
  at(heat, { z: discZ + 0.0074 });
  heatGeos.push(heat);

  const calX = -0.155;
  const calY = 0.005;
  const body = box(0.060, 0.135, 0.072, 0.012, 3);
  at(body, { x: calX, y: calY, z: discZ + 0.002 });
  caliperGeos.push(body);
  for (const dy of [-0.035, 0.035]) {
    const lobe = cyl(0.034, 0.076, {
      axis: 'z', segs: seg(28, 18), bevel: 0.002
    });
    at(lobe, { x: calX, y: calY + dy, z: discZ + 0.002 });
    caliperGeos.push(lobe);
  }

  const bracket = box(0.018, 0.105, 0.016, 0.003, 2);
  at(bracket, { x: -0.112, y: calY, z: discZ - 0.012 });
  bracketGeos.push(bracket);
  for (const dy of [-0.035, 0.035]) {
    const piston = cyl(0.017, 0.006, {
      axis: 'z', segs: 20, bevel: 0.0007
    });
    at(piston, { x: calX, y: calY + dy, z: discZ + 0.041 });
    pistonGeos.push(piston);
  }

  // Each pad has a steel carrier and a separate friction layer facing the disc.
  for (const sign of [-1, 1]) {
    const metal = box(0.052, 0.100, 0.007, 0.003, 2);
    at(metal, { x: calX, y: calY, z: 0 });
    const friction = box(0.048, 0.092, 0.003, 0.001, 1);
    at(friction, { x: calX, y: calY, z: -sign * 0.005 });
    pads.push({ sign, metal, friction });
  }

  return {
    discZ,
    spin: [
      { name: 'brake-disc', mat: M.discIron, geos: discGeos },
      { name: 'disc-vanes', mat: M.darkSteel, geos: darkGeos },
      { name: 'disc-heat', mat: M.ledRed, geos: heatGeos }
    ],
    fixed: [
      { name: 'brake-caliper', mat: M.caliperBlue, geos: caliperGeos },
      { name: 'caliper-bracket', mat: M.darkSteel, geos: bracketGeos },
      { name: 'caliper-pistons', mat: M.machinedAlu, geos: pistonGeos }
    ],
    pads
  };
}

function makeWheelTemplate(axle) {
  const front = axle === 'front';
  const R = front ? 0.3375 : 0.3395;
  const W = front ? 0.262 : 0.275;
  const rimR = front ? 0.253 : 0.264;
  const h = W / 2;
  const faceZ = h - 0.012;
  const centre = new THREE.Vector3(
    front ? 1.4285 : -1.4285,
    front ? 0.3375 : 0.3395,
    front ? 0.8085 : 0.8025
  );
  const brake = makeBrake(front);
  const spin = [
    { name: 'tyre', mat: M.tyre, geos: makeTyre(R, W, rimR) },
    ...makeRim(W, rimR, faceZ),
    ...brake.spin
  ];
  return {
    axle, front, R, W, rimR, h, faceZ, centre,
    discZ: brake.discZ,
    spin,
    fixed: brake.fixed,
    pads: brake.pads
  };
}

function makeEntryMesh(entry, template, side) {
  let geo = mergeGeos(entry.geos);
  if (side < 0) geo = mirrorZ(geo);
  const suffix = side > 0 ? 'right' : 'left';
  return mesh(geo, entry.mat, `${template.axle}-${entry.name}-${suffix}`);
}

function makeWheelPiece(template, side, index) {
  const suffix = side > 0 ? 'right' : 'left';
  const outer = new THREE.Group();
  outer.name = `${template.axle}-wheels-${suffix}`;

  const hub = new THREE.Group();
  hub.name = 'hub';
  hub.matrixAutoUpdate = false;
  hub.matrix.identity();
  outer.add(hub);

  const spin = new THREE.Group();
  spin.name = 'spin';
  const carrier = new THREE.Group();
  carrier.name = 'carrier';
  const c = template.centre;
  const centreZ = c.z * side;
  spin.position.set(c.x, c.y, centreZ);
  carrier.position.set(c.x, c.y, centreZ);
  hub.add(spin, carrier);

  let heat = null;
  for (const entry of template.spin) {
    const m = makeEntryMesh(entry, template, side);
    if (entry.name === 'disc-heat') {
      heat = m;
      m.visible = false;
    }
    spin.add(m);
  }
  for (const entry of template.fixed) {
    carrier.add(makeEntryMesh(entry, template, side));
  }

  const padRecords = [];
  for (let i = 0; i < template.pads.length; i++) {
    const p = template.pads[i];
    const group = new THREE.Group();
    group.name = `${template.axle}-brake-pad-${p.sign > 0 ? 'outer' : 'inner'}-${suffix}`;
    const metalGeo = side > 0 ? p.metal : mirrorZ(p.metal);
    const frictionGeo = side > 0 ? p.friction : mirrorZ(p.friction);
    group.add(
      mesh(metalGeo, M.padMetal, `${template.axle}-pad-carrier-${i}-${suffix}`),
      mesh(frictionGeo, M.friction, `${template.axle}-pad-friction-${i}-${suffix}`)
    );
    group.position.z = side * (template.discZ + p.sign * (0.0135 + 0.0015));
    carrier.add(group);
    padRecords.push({ group, sign: p.sign });
  }

  return {
    outer, hub, spin, index, side,
    pads: padRecords, heat, discZ: template.discZ
  };
}

function fittedAnchor(template) {
  const c = template.centre;
  if (template.front) {
    // Centre of the first top spoke, on its recessed forged front face.
    const r0 = 0.050;
    const r1 = template.rimR - 0.006;
    const r = 0.215;
    const t = clamp((r - r0) / (r1 - r0), 0, 1);
    const a = 0.015 + 0.085 * t + 0.025 * Math.sin(Math.PI * t);
    return new THREE.Vector3(
      c.x - r * Math.sin(a),
      c.y + r * Math.cos(a),
      c.z + template.faceZ - 0.001
    );
  }
  // Top of the outer rear sidewall, on its flat lettering band.
  return new THREE.Vector3(c.x, c.y + template.rimR + 0.024, c.z + template.h);
}

export function buildWheels() {
  const parts = [];
  for (const axle of ['front', 'rear']) {
    const template = makeWheelTemplate(axle);
    const rightIndex = axle === 'front' ? 1 : 3;
    const leftIndex = axle === 'front' ? 0 : 2;
    const right = makeWheelPiece(template, 1, rightIndex);
    const left = makeWheelPiece(template, -1, leftIndex);
    const wheels = [right, left];

    parts.push({
      id: `${axle}-wheels`,
      pieces: [
        { group: right.outer, side: 1 },
        { group: left.outer, side: -1 }
      ],
      anchor: fittedAnchor(template),
      update(S, dt) {
        const gap = Math.max(0.0001, S.padGap - S.brake * 0.0004);
        for (const w of wheels) {
          w.hub.matrix.copy(S.hub[w.index]);
          w.hub.matrixWorldNeedsUpdate = true;
          w.spin.rotation.z = -S.wheelRoll[w.index];
          for (const p of w.pads) {
            p.group.position.z = w.side * (w.discZ + p.sign * (0.0135 + gap));
          }
          w.heat.visible = S.brakeTemp[w.index] > 600;
        }
      }
    });
  }
  return parts;
}
