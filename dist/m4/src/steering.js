import * as THREE from 'three';
import { seg, cyl, ring, box, tube, plate, mergeGeos, at, clamp, mesh } from './geo.js';
import { gear, boltRing, bolt } from './elements.js';
import { M } from './materials.js';

const X_AXIS = new THREE.Vector3(1, 0, 0);
const IDENTITY = new THREE.Matrix4();
const _v1 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();

// Straight cylinder geometry between two car-space points (built along +X, then oriented).
function geoBetween(a, b, r, segs = 16) {
  const dir = _v1.subVectors(b, a);
  const len = dir.length();
  const g = cyl(r, len, { axis: 'x', segs: seg(segs) });
  _q1.setFromUnitVectors(X_AXIS, dir.normalize());
  g.applyQuaternion(_q1);
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

// Ring geometry centred on p, its axis aligned with dir.
function ringAt(p, dir, rIn, rOut, len, segs = 24) {
  const g = ring(rIn, rOut, len, { axis: 'x', segs: seg(segs) });
  _q1.setFromUnitVectors(X_AXIS, _v1.copy(dir).normalize());
  g.applyQuaternion(_q1);
  g.translate(p.x, p.y, p.z);
  return g;
}

function addMerged(parent, list, mat, name) {
  if (!list.length) return;
  parent.add(mesh(mergeGeos(list), mat, name));
}

export function buildSteering() {
  // ============================================================ steering rack
  const g = new THREE.Group();
  g.name = 'steering-rack';
  const body = new THREE.Group();          // everything bolted to the body moves with S.sprung
  body.name = 'rack-body';
  body.matrixAutoUpdate = false;
  g.add(body);

  const cast = [], steel = [], plastic = [], machined = [], zinc = [], dark = [], wire = [];

  const R = 0.027, CX = 1.575, CY = 0.200;

  // --- housing tube, ribs, mounts
  cast.push(at(cyl(R, 0.060, { axis: 'z', segs: seg(40) }), { x: CX, y: CY, z: -0.270 }));   // z -0.30..-0.24
  cast.push(at(cyl(R, 0.460, { axis: 'z', segs: seg(40) }), { x: CX, y: CY, z: 0.070 }));    // z -0.16.. 0.30
  for (const z of [-0.28, -0.12, -0.06, 0.0, 0.06, 0.12, 0.18, 0.24]) {
    cast.push(at(ring(R - 0.001, R + 0.004, 0.006, { axis: 'z', segs: seg(40) }), { x: CX, y: CY, z }));
  }
  for (const s of [-1, 1]) {
    cast.push(at(box(0.05, 0.05, 0.025, 0.006), { x: CX, y: 0.165, z: s * 0.22 }));
    zinc.push(at(bolt(0.006, 0.010), { x: CX, y: 0.190, z: s * 0.22 }));
  }

  // --- pinion tower with museum window (forward face at x = 1.622)
  const bx0 = 1.548, bx1 = 1.622, by0 = 0.168, by1 = 0.232, bz0 = -0.240, bz1 = -0.160;
  const hz0 = -0.234, hz1 = -0.166, hy0 = 0.186, hy1 = 0.216;
  const bayOuter = [[bz0, by0], [bz1, by0], [bz1, by1], [bz0, by1]];
  const bayHole = [[hz0, hy0], [hz1, hy0], [hz1, hy1], [hz0, hy1]];
  cast.push(at(plate(bayOuter, 0.004, { axis: 'x', holes: [bayHole] }), { x: bx1 }));
  cast.push(at(plate(bayOuter, 0.004, { axis: 'x' }), { x: bx0 }));
  const bayTop = [[bx0, bz0], [bx1, bz0], [bx1, bz1], [bx0, bz1]];
  cast.push(at(plate(bayTop, 0.004, { axis: 'y' }), { y: by1 }));
  cast.push(at(plate(bayTop, 0.004, { axis: 'y' }), { y: by0 }));
  const baySide = [[bx0, by0], [bx1, by0], [bx1, by1], [bx0, by1]];
  cast.push(at(plate(baySide, 0.004, { axis: 'z' }), { z: bz0 }));
  cast.push(at(plate(baySide, 0.004, { axis: 'z' }), { z: bz1 }));
  cast.push(at(ring(R - 0.001, 0.034, 0.008, { axis: 'z', segs: seg(40) }), { x: CX, y: CY, z: bz0 }));
  cast.push(at(ring(R - 0.001, 0.034, 0.008, { axis: 'z', segs: seg(40) }), { x: CX, y: CY, z: bz1 }));
  body.add(mesh(at(plate(bayHole, 0.001, { axis: 'x' }), { x: bx1 }), M.glassClear, 'rack-window'));

  // --- pinion, input shaft, U-joint, intermediate shaft
  const pinionPos = new THREE.Vector3(1.604, 0.200, -0.200);
  const ujPos = new THREE.Vector3(1.300, 0.400, -0.330);
  const bulkPos = new THREE.Vector3(0.900, 0.520, -0.360);
  const pinAxis = new THREE.Vector3().subVectors(ujPos, pinionPos).normalize();
  const qAlign = new THREE.Quaternion().setFromUnitVectors(X_AXIS, pinAxis);
  const pinion = mesh(
    gear({ teeth: 12, module: 0.0027, width: 0.020, bore: 0.006, helix: 0.35, chamfer: 0.0004 }),
    M.machinedAlu, 'pinion');
  pinion.position.copy(pinionPos);
  body.add(pinion);
  steel.push(geoBetween(pinionPos, ujPos, 0.006, 16));
  dark.push(geoBetween(ujPos.clone().addScaledVector(pinAxis, -0.022), ujPos.clone().addScaledVector(pinAxis, 0.022), 0.012, 16));
  dark.push(at(box(0.030, 0.030, 0.030, 0.005), { x: ujPos.x, y: ujPos.y, z: ujPos.z }));
  steel.push(geoBetween(ujPos, bulkPos, 0.005, 16));
  const bulkDir = new THREE.Vector3().subVectors(bulkPos, ujPos).normalize();
  machined.push(ringAt(bulkPos, bulkDir, 0.006, 0.014, 0.030, 20));

  // --- electric assist motor with belt drive and connector
  const motorPos = new THREE.Vector3(1.625, 0.205, 0.120);
  cast.push(at(cyl(0.042, 0.140, { axis: 'z', segs: seg(32) }), { x: motorPos.x, y: motorPos.y, z: motorPos.z }));
  machined.push(at(cyl(0.044, 0.012, { axis: 'z', segs: seg(32) }), { x: motorPos.x, y: motorPos.y, z: motorPos.z - 0.070 }));
  machined.push(at(cyl(0.044, 0.012, { axis: 'z', segs: seg(32) }), { x: motorPos.x, y: motorPos.y, z: motorPos.z + 0.070 }));
  cast.push(at(box(0.050, 0.050, 0.100, 0.008), { x: 1.600, y: 0.205, z: 0.120 }));
  plastic.push(at(box(0.030, 0.060, 0.120, 0.010), { x: 1.645, y: 0.205, z: 0.120 }));
  machined.push(at(cyl(0.020, 0.012, { axis: 'z', segs: seg(24) }), { x: motorPos.x, y: motorPos.y, z: motorPos.z + 0.076 }));
  plastic.push(at(box(0.030, 0.020, 0.040, 0.004), { x: motorPos.x, y: 0.250, z: 0.120 }));
  wire.push(tube([[motorPos.x, 0.250, 0.120], [1.580, 0.300, 0.100], [1.520, 0.340, 0.060]], 0.004, { segs: 16, radial: 6 }));
  wire.push(tube([[motorPos.x, 0.250, 0.140], [1.580, 0.300, 0.120], [1.520, 0.340, 0.080]], 0.004, { segs: 16, radial: 6 }));
  zinc.push(at(boltRing(6, 0.035, bolt(0.004, 0.006), { axis: 'z' }), { x: motorPos.x, y: motorPos.y, z: motorPos.z + 0.076 }));

  // --- convoluted rubber boots (scaled along z to follow the rack ends)
  function bellowsGeo(dir) {
    const L = 0.08;
    const sgn = dir > 0 ? 1 : -1;
    const rfun = (t) => 0.028 - 0.008 * t + 0.004 * Math.cos(2 * Math.PI * 7 * t) * (1 - 0.5 * t);
    // sample many points along z so the radius function resolves the convolutions
    const pts = [];
    for (let i = 0; i <= 90; i++) pts.push([0, 0, sgn * L * (i / 90)]);
    return tube(pts, rfun, { segs: seg(90), radial: seg(16), caps: true, tension: 0.5 });
  }
  const bootP = mesh(bellowsGeo(1), M.rubber, 'rack-boot-R');
  bootP.position.set(CX, CY, 0.30);
  body.add(bootP);
  const bootN = mesh(bellowsGeo(-1), M.rubber, 'rack-boot-L');
  bootN.position.set(CX, CY, -0.30);
  body.add(bootN);
  const clampGeo = ring(0.013, 0.020, 0.010, { axis: 'z', segs: seg(24) });
  const clampP = mesh(clampGeo, M.zinc, 'boot-clamp-R');
  clampP.position.set(CX, CY, 0.38);
  body.add(clampP);
  const clampN = mesh(clampGeo, M.zinc, 'boot-clamp-L');
  clampN.position.set(CX, CY, -0.38);
  body.add(clampN);
  zinc.push(at(ring(0.027, 0.034, 0.008, { axis: 'z', segs: seg(24) }), { x: CX, y: CY, z: 0.30 }));
  zinc.push(at(ring(0.027, 0.034, 0.008, { axis: 'z', segs: seg(24) }), { x: CX, y: CY, z: -0.30 }));

  // --- toothed rack bar (own mesh, slides in z by S.rack)
  const barGeos = [];
  barGeos.push(at(cyl(0.013, 0.760, { axis: 'z', segs: seg(24) }), { x: CX, y: CY }));
  for (let z = -0.23; z <= 0.2301; z += 0.008) {
    const outline = [[1.586, z - 0.003], [1.594, z - 0.0015], [1.594, z + 0.0015], [1.586, z + 0.003]];
    barGeos.push(at(plate(outline, 0.020, { axis: 'y' }), { y: CY }));
  }
  const rackBar = mesh(mergeGeos(barGeos), M.steel, 'rack-bar');
  body.add(rackBar);

  // --- tie rods: unit-length rod scaled between rack end and carrier-side ball joint
  const A0p = new THREE.Vector3(1.575, 0.200, 0.380);
  const B0p = new THREE.Vector3(1.560, 0.250, 0.700);
  const L0 = A0p.distanceTo(B0p);
  const tieGeos = [];
  tieGeos.push(at(cyl(0.008, L0, { axis: 'x', segs: seg(16) }), { x: L0 / 2 }));
  tieGeos.push(at(cyl(0.012, 0.160, { axis: 'x', segs: seg(16) }), { x: L0 / 2 }));
  tieGeos.push(at(cyl(0.016, 0.012, { axis: 'x', segs: 6 }), { x: L0 / 2 }));
  tieGeos.push(at(cyl(0.007, 0.080, { axis: 'x', segs: seg(12) }), { x: 0.060 }));
  tieGeos.push(at(cyl(0.007, 0.080, { axis: 'x', segs: seg(12) }), { x: L0 - 0.060 }));
  tieGeos.push(at(cyl(0.010, 0.020, { axis: 'x', segs: seg(16) }), { x: 0.010 }));
  tieGeos.push(at(cyl(0.010, 0.020, { axis: 'x', segs: seg(16) }), { x: L0 - 0.010 }));
  const tieGeo = mergeGeos(tieGeos);
  const rodP = mesh(tieGeo, M.steel, 'tie-rod-R');
  const rodN = mesh(tieGeo, M.steel, 'tie-rod-L');
  g.add(rodP, rodN);

  const innerGeo = new THREE.SphereGeometry(0.012, seg(16), seg(12));
  const innerP = mesh(innerGeo, M.darkSteel, 'inner-joint-R');
  const innerN = mesh(innerGeo, M.darkSteel, 'inner-joint-L');
  g.add(innerP, innerN);

  function makeOuterJoint() {
    const grp = new THREE.Group();
    grp.add(mesh(new THREE.SphereGeometry(0.013, seg(16), seg(12)), M.darkSteel, 'outer-joint'));
    grp.add(mesh(at(cyl(0.018, 0.040, { axis: 'x', r2: 0.012, segs: seg(20) }), { x: 0.030 }), M.rubber, 'outer-boot'));
    grp.add(mesh(at(ring(0.012, 0.016, 0.006, { axis: 'x', segs: seg(20) }), { x: 0.050 }), M.zinc, 'outer-clamp'));
    return grp;
  }
  const outerP = makeOuterJoint();
  const outerN = makeOuterJoint();
  g.add(outerP, outerN);

  addMerged(body, cast, M.castAlu, 'rack-housing');
  addMerged(body, steel, M.steel, 'rack-shafts');
  addMerged(body, plastic, M.plasticGrey, 'rack-plastic');
  addMerged(body, machined, M.machinedAlu, 'rack-machined');
  addMerged(body, zinc, M.zinc, 'rack-bolts');
  addMerged(body, dark, M.darkSteel, 'rack-dark');
  addMerged(body, wire, M.wire, 'rack-wires');

  // --- rack pose
  const qSpin = new THREE.Quaternion();
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpDir = new THREE.Vector3();
  let curSprung = IDENTITY;

  function tieUpdate(hub, rackEndZ, side, rod, inner, outer) {
    const h = hub || IDENTITY;
    tmpA.set(CX, CY, rackEndZ).applyMatrix4(curSprung);
    tmpB.set(1.560, 0.250, side * 0.700).applyMatrix4(h);
    tmpDir.subVectors(tmpB, tmpA);
    const L = tmpDir.length();
    if (L < 1e-6) return;
    tmpDir.normalize();
    rod.position.copy(tmpA);
    rod.quaternion.setFromUnitVectors(X_AXIS, tmpDir);
    rod.scale.set(L / L0, 1, 1);
    inner.position.copy(tmpA);
    outer.position.copy(tmpB);
    outer.quaternion.setFromUnitVectors(X_AXIS, tmpDir);
  }

  function updateRack(S) {
    const sp = S.sprung || IDENTITY;
    curSprung.copy(sp);
    body.matrix.copy(sp);
    body.matrixWorldNeedsUpdate = true;
    const rack = S.rack || 0;
    rackBar.position.z = rack;
    pinion.quaternion.copy(qAlign).multiply(qSpin.setFromAxisAngle(X_AXIS, S.handwheel || 0));
    bootP.scale.z = (0.08 + rack) / 0.08;
    bootN.scale.z = (0.08 - rack) / 0.08;
    clampP.position.z = 0.38 + rack;
    clampN.position.z = -0.38 + rack;
    tieUpdate(S.hub && S.hub[1], 0.38 + rack, 1, rodP, innerP, outerP);
    tieUpdate(S.hub && S.hub[0], -0.38 + rack, -1, rodN, innerN, outerN);
  }

  // ============================================================ cooling pack
  // The pack is mounted 22 mm behind the bumper-beam clearance line.
  const PACK_DX = -0.022;
  const g2 = new THREE.Group();
  g2.name = 'cooling';
  const cCast = [], cRubber = [], cPlastic = [], cMachined = [], cZinc = [], cRadiator = [], cSatin = [];

  // --- main radiator
  const coreOut = [[-0.33, 0.24], [0.33, 0.24], [0.33, 0.66], [-0.33, 0.66]];
  cRadiator.push(at(plate(coreOut, 0.035, { axis: 'x' }), { x: 2.0175 }));
  cCast.push(at(box(0.035, 0.040, 0.700, 0.006), { x: 2.0175, y: 0.680, z: 0 }));
  cCast.push(at(box(0.035, 0.040, 0.700, 0.006), { x: 2.0175, y: 0.220, z: 0 }));
  for (const s of [-1, 1]) {
    cCast.push(at(box(0.035, 0.420, 0.040, 0.006), { x: 2.0175, y: 0.450, z: s * 0.350 }));
  }
  for (const z of [-0.15, 0.15]) cCast.push(at(box(0.012, 0.420, 0.020, 0.003), { x: 2.037, y: 0.450, z }));
  cCast.push(at(box(0.012, 0.020, 0.660, 0.003), { x: 2.037, y: 0.450, z: 0 }));

  // --- low-temperature radiator (in front, below y = 0.40)
  const ltOut = [[-0.30, 0.24], [0.30, 0.24], [0.30, 0.38], [-0.30, 0.38]];
  cRadiator.push(at(plate(ltOut, 0.015, { axis: 'x' }), { x: 2.0525 }));
  cCast.push(at(box(0.015, 0.020, 0.620, 0.004), { x: 2.0525, y: 0.388, z: 0 }));
  cCast.push(at(box(0.015, 0.020, 0.620, 0.004), { x: 2.0525, y: 0.232, z: 0 }));
  for (const s of [-1, 1]) cCast.push(at(box(0.015, 0.140, 0.020, 0.004), { x: 2.0525, y: 0.310, z: s * 0.310 }));

  // --- electric fan behind the radiator
  const fanCenter = new THREE.Vector3(1.975, 0.450, 0);
  cSatin.push(at(ring(0.190, 0.225, 0.050, { axis: 'x', segs: seg(48) }), { x: fanCenter.x, y: fanCenter.y, z: fanCenter.z }));
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2;
    cSatin.push(at(box(0.050, 0.030, 0.030, 0.005), {
      x: 1.990, y: fanCenter.y + 0.210 * Math.cos(a), z: fanCenter.z + 0.210 * Math.sin(a)
    }));
  }
  const fanRotor = new THREE.Group();
  fanRotor.name = 'fan-rotor';
  fanRotor.position.copy(fanCenter);
  fanRotor.position.x += PACK_DX;
  g2.add(fanRotor);
  fanRotor.add(mesh(at(cyl(0.040, 0.060, { axis: 'x', segs: seg(24) }), {}), M.darkSteel, 'fan-hub'));
  const bladeOut = [[-0.015, 0.050], [0.030, 0.060], [0.045, 0.120], [0.030, 0.175], [0.000, 0.185], [-0.025, 0.160], [-0.030, 0.100], [-0.020, 0.060]];
  const bladeBase = plate(bladeOut, 0.004, { axis: 'x' });
  at(bladeBase, { ry: 0.5 });
  const bladeGeos = [];
  for (let k = 0; k < 8; k++) {
    const b = bladeBase.clone();
    at(b, { rx: k * Math.PI / 4 });
    bladeGeos.push(b);
  }
  fanRotor.add(mesh(mergeGeos(bladeGeos), M.satinBlack, 'fan-blades'));

  // --- engine-oil cooler
  cRadiator.push(at(box(0.120, 0.030, 0.500, 0.004), { x: 1.960, y: 0.190, z: 0 }));
  for (const s of [-1, 1]) cCast.push(at(box(0.120, 0.035, 0.030, 0.004), { x: 1.960, y: 0.190, z: s * 0.265 }));

  // --- slanted side coolers in the front corners
  function addSideCooler(side) {
    const ang = -side * 0.35;
    const pos = new THREE.Vector3(1.885, 0.330, side * 0.628);
    const core = box(0.012, 0.160, 0.160, 0.004);
    at(core, { ry: ang });
    at(core, { x: pos.x, y: pos.y, z: pos.z });
    cRadiator.push(core);
    const bars = [
      [box(0.015, 0.015, 0.160, 0.004), [0, 0.085, 0]],
      [box(0.015, 0.015, 0.160, 0.004), [0, -0.085, 0]],
      [box(0.015, 0.160, 0.015, 0.004), [0, 0, 0.085]],
      [box(0.015, 0.160, 0.015, 0.004), [0, 0, -0.085]],
    ];
    for (const [geo, off] of bars) {
      at(geo, { x: off[0], y: off[1], z: off[2] });
      at(geo, { ry: ang });
      at(geo, { x: pos.x, y: pos.y, z: pos.z });
      cCast.push(geo);
    }
  }
  addSideCooler(1);
  addSideCooler(-1);

  // --- coolant hoses with clamps
  for (const s of [-1, 1]) {
    const p0 = new THREE.Vector3(2.000, 0.600, s * 0.330);
    const p1 = new THREE.Vector3(1.900, 0.620, s * 0.280);
    const p2 = new THREE.Vector3(1.800, 0.580, s * 0.200);
    const p3 = new THREE.Vector3(1.720, 0.520, s * 0.120);
    cRubber.push(tube([p0, p1, p2, p3], 0.018, { segs: seg(40), radial: seg(12), caps: true }));
    const d0 = new THREE.Vector3().subVectors(p1, p0).normalize();
    const d1 = new THREE.Vector3().subVectors(p3, p2).normalize();
    cZinc.push(ringAt(p0, d0, 0.018, 0.023, 0.010, 20));
    cZinc.push(ringAt(p3, d1, 0.018, 0.023, 0.010, 20));
  }

  // --- expansion tank
  cPlastic.push(at(box(0.160, 0.120, 0.120, 0.020), { x: 1.620, y: 0.740, z: -0.420 }));
  cSatin.push(at(cyl(0.025, 0.020, { axis: 'y', segs: seg(20) }), { x: 1.620, y: 0.810, z: -0.420 }));
  cPlastic.push(at(cyl(0.012, 0.060, { axis: 'x', segs: seg(12) }), { x: 1.530, y: 0.740, z: -0.420 }));
  cMachined.push(at(cyl(0.008, 0.030, { axis: 'y', segs: seg(12) }), { x: 1.660, y: 0.810, z: -0.420 }));

  // Shift the whole static pack as a unit; the fan rotor is offset above.
  for (const list of [cCast, cRubber, cPlastic, cMachined, cZinc, cRadiator, cSatin]) {
    for (const geo of list) geo.translate(PACK_DX, 0, 0);
  }
  addMerged(g2, cCast, M.castAlu, 'cooling-cast');
  addMerged(g2, cRubber, M.rubber, 'cooling-hoses');
  addMerged(g2, cPlastic, M.plasticGrey, 'cooling-plastic');
  addMerged(g2, cMachined, M.machinedAlu, 'cooling-machined');
  addMerged(g2, cZinc, M.zinc, 'cooling-bolts');
  addMerged(g2, cRadiator, M.radiator, 'cooling-cores');
  addMerged(g2, cSatin, M.satinBlack, 'cooling-satin');

  let fanAngle = 0;
  function updateCooling(S, dt) {
    const load = clamp(S.load || 0, 0, 1);
    fanAngle += (6 + 19 * load) * dt;   // 6 rad/s idle .. 25 rad/s full load
    fanRotor.rotation.x = fanAngle;
  }

  return [
    {
      id: 'steering-rack',
      pieces: [{ group: g, side: 0 }],
      anchor: new THREE.Vector3(1.602, 0.200, 0),
      update: updateRack,
    },
    {
      id: 'cooling',
      pieces: [{ group: g2, side: 0 }],
      anchor: new THREE.Vector3(2.0175 + PACK_DX, 0.700, 0),
      update: updateCooling,
    },
  ];
}
