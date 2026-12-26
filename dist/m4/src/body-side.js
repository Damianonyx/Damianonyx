// Doors, body sides and sills. All geometry is authored on the +Z side;
// the Batch class mirrors complete geometries for the left-hand side.
import * as THREE from 'three';
import { M } from './materials.js';
import {
  seg, mergeGeos, mirrorZ, mesh, at, box, cyl, ring, tube, plate,
  roundPoly
} from './geo.js';
import { SURF, OUT } from './outlines.js';
import { sideUV } from './bodyshape.js';
import { skinPanel, sweepStrip } from './skin.js';

const MATERIAL_NAME = new Map(Object.entries(M).map(([name, mat]) => [mat, name]));
const lerp = (a, b, t) => a + (b - a) * t;

// Exact inverse of the side surface: (x, y) -> surface parameters plus normal.
function sidePoint(x, y, offset = 0) {
  const [u, v] = sideUV(x, y);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  SURF.side.point(u, v, p);
  SURF.side.normal(u, v, n);
  n.normalize();
  p.addScaledVector(n, offset);
  return { p, n, v };
}

function surfFrame(surf, a, b, offset = 0) {
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  surf.point(a, b, p);
  surf.normal(a, b, n);
  n.normalize();
  p.addScaledVector(n, offset);
  return { p, n };
}

function loopFrames(loop, surf, offset = 0, close = true) {
  const points = [];
  const normals = [];
  const last = loop.length - 1;
  const repeated = last > 0 &&
    loop[0][0] === loop[last][0] && loop[0][1] === loop[last][1];
  const count = close && repeated ? last : loop.length;
  for (let i = 0; i < count; i++) {
    const f = surfFrame(surf, loop[i][0], loop[i][1], offset);
    points.push(f.p);
    normals.push(f.n);
  }
  if (close && points.length) {
    points.push(points[0].clone());
    normals.push(normals[0].clone());
  }
  return { points, normals };
}

// A closed rectangular sweep section. The first coordinate is outward along
// the supplied surface normal; the second runs along the swept strip.
function rectProfile(outward, up, width, height) {
  return [
    [outward, up],
    [outward + width, up],
    [outward + width, up + height],
    [outward, up + height]
  ];
}

function roundedPlate(w, h, r, thickness, bevel) {
  const hw = w / 2;
  const hh = h / 2;
  const outline = roundPoly(
    [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]],
    Math.min(r, hw * 0.9, hh * 0.9),
    seg(4, 2)
  );
  return plate(outline, thickness, { axis: 'z', bevel });
}

function frameMatrix(p, n, hint = new THREE.Vector3(1, 0, 0)) {
  const z = n.clone().normalize();
  const x = hint.clone().addScaledVector(z, -hint.dot(z));
  if (x.lengthSq() < 1e-8) {
    x.set(0, 1, 0).addScaledVector(z, -z.y);
  }
  x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x).normalize();
  const matrix = new THREE.Matrix4().makeBasis(x, y, z);
  matrix.setPosition(p);
  return matrix;
}

function local(geo, p, n, hint) {
  geo.applyMatrix4(frameMatrix(p, n, hint));
  return geo;
}

function localBox(sx, sy, sz, r, p, n, hint) {
  return local(box(sx, sy, sz, r, seg(4, 2)), p, n, hint);
}

function localRounded(w, h, r, thickness, bevel, p, n, hint) {
  return local(roundedPlate(w, h, r, thickness, bevel), p, n, hint);
}

function scaleLoop(loop, factor) {
  let a0 = Infinity;
  let a1 = -Infinity;
  let b0 = Infinity;
  let b1 = -Infinity;
  for (const [a, b] of loop) {
    a0 = Math.min(a0, a);
    a1 = Math.max(a1, a);
    b0 = Math.min(b0, b);
    b1 = Math.max(b1, b);
  }
  const ac = (a0 + a1) / 2;
  const bc = (b0 + b1) / 2;
  return loop.map(([a, b]) => [ac + (a - ac) * factor, bc + (b - bc) * factor]);
}

class Batch {
  constructor(id, side) {
    this.id = id;
    this.side = side;
    this.buckets = new Map();
  }

  add(geo, mat) {
    if (!geo) return;
    if (this.side < 0) geo = mirrorZ(geo);
    let bucket = this.buckets.get(mat);
    if (!bucket) {
      bucket = { mat, geos: [] };
      this.buckets.set(mat, bucket);
    }
    bucket.geos.push(geo);
  }

  finish(group) {
    for (const bucket of this.buckets.values()) {
      const geo = bucket.geos.length === 1
        ? bucket.geos[0]
        : mergeGeos(bucket.geos);
      const label = MATERIAL_NAME.get(bucket.mat) || 'detail';
      const m = mesh(geo, bucket.mat, `${this.id}-${label}`);
      if (bucket.mat.transparent) {
        m.castShadow = false;
        m.receiveShadow = false;
      }
      group.add(m);
    }
  }
}

function addBeltStrip(batch) {
  const loop = OUT.doorGlass;
  let qBelt = Infinity;
  for (const p of loop) qBelt = Math.min(qBelt, p[1]);

  let x0 = Infinity;
  let x1 = -Infinity;
  for (const [x, q] of loop) {
    if (Math.abs(q - qBelt) < 1e-5) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
    }
  }
  if (!(x1 > x0)) {
    x0 = Infinity;
    x1 = -Infinity;
    for (const [x] of loop) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
    }
  }

  const points = [];
  const normals = [];
  const count = seg(28, 14);
  for (let i = 0; i <= count; i++) {
    const f = surfFrame(SURF.cabin, lerp(x0, x1, i / count), qBelt, -0.001);
    points.push(f.p);
    normals.push(f.n);
  }
  batch.add(
    sweepStrip(points, normals, rectProfile(-0.001, -0.006, 0.004, 0.012)),
    M.glossBlack
  );
}

function addDoorOuter(batch) {
  const skin = skinPanel({ ...SURF.side, outer: OUT.door });
  batch.add(skin.front, M.paint);
  batch.add(skin.back, M.paintInner);

  const glassSurf = SURF.offset(SURF.cabin, -0.006);
  const glass = skinPanel({
    ...glassSurf,
    outer: OUT.doorGlass,
    back: false,
    flange: 0.004
  });
  batch.add(glass.front, M.glass);
  addBeltStrip(batch);

  const seal = loopFrames(OUT.doorGlass, SURF.cabin, -0.003, true);
  batch.add(
    sweepStrip(seal.points, seal.normals, rectProfile(-0.002, -0.003, 0.004, 0.006)),
    M.rubber
  );

  // Flush pull handle and its dark recess.
  const hf = sidePoint(-0.27, 0.80, 0.001);
  const recessP = hf.p.clone().addScaledVector(hf.n, 0.001);
  const handleP = hf.p.clone().addScaledVector(hf.n, 0.012);
  batch.add(
    localRounded(0.228, 0.042, 0.010, 0.006, 0.0008, recessP, hf.n),
    M.glossBlack
  );
  batch.add(
    localRounded(0.210, 0.026, 0.009, 0.020, 0.002, handleP, hf.n),
    M.paint
  );
}

function addDoorInner(batch) {
  const innerLoop = scaleLoop(OUT.door, 0.94);
  const innerSurf = SURF.offset(SURF.side, -0.055);
  const inner = skinPanel({
    ...innerSurf,
    outer: innerLoop,
    back: true,
    gap: 0.003,
    flange: 0.005,
    maxEdge: 0.03
  });
  // The back face points into the passenger cell.
  batch.add(inner.back, M.leather);

  // Deep closing rim connecting the exterior shut edge to the inner panel.
  const rim = loopFrames(OUT.door, SURF.side, 0, true);
  batch.add(
    sweepStrip(rim.points, rim.normals, rectProfile(-0.055, -0.003, 0.056, 0.006)),
    M.softBlack
  );

  // Padded arm rest.
  const ar = sidePoint(-0.10, 0.655, -0.088);
  batch.add(localBox(0.55, 0.055, 0.075, 0.018, ar.p, ar.n), M.leather);

  // Map pocket, its rolled lip and a small stitched edge.
  const mp = sidePoint(-0.25, 0.43, -0.061);
  batch.add(
    localRounded(0.30, 0.15, 0.015, 0.012, 0.002, mp.p, mp.n),
    M.leather
  );
  const lip = box(0.28, 0.016, 0.020, 0.005, seg(3, 2));
  lip.translate(0, 0.067, 0);
  batch.add(local(lip, mp.p, mp.n), M.leather);
  const stitch = box(0.26, 0.003, 0.004, 0, 1);
  stitch.translate(0, 0.073, -0.011);
  batch.add(local(stitch, mp.p, mp.n), M.stitch);

  // Speaker grille and surround, facing into the cabin.
  const sp = sidePoint(0.50, 0.43, -0.060);
  const speakerRing = ring(0.074, 0.090, 0.010, {
    axis: 'z', segs: seg(48, 24)
  });
  batch.add(local(speakerRing, sp.p, sp.n), M.blackSteel);
  const speaker = cyl(0.074, 0.004, { axis: 'z', segs: seg(48, 24) });
  const speakerP = sp.p.clone().addScaledVector(sp.n, -0.006);
  batch.add(local(speaker, speakerP, sp.n), M.mesh);

  // Brushed aluminium interior pull.
  const dp = sidePoint(0.16, 0.72, -0.056);
  const pull = tube(
    [[-0.085, 0, 0], [-0.065, -0.006, -0.025],
      [0.065, -0.006, -0.025], [0.085, 0, 0]],
    0.007,
    { segs: seg(24, 12), radial: 8 }
  );
  batch.add(local(pull, dp.p, dp.n), M.brushedAlu);

  // Two front hinges.
  let frontX = -Infinity;
  let rearX = Infinity;
  for (const [x] of OUT.door) {
    frontX = Math.max(frontX, x);
    rearX = Math.min(rearX, x);
  }
  frontX -= 0.018;
  rearX += 0.018;
  for (const y of [0.34, 0.70]) {
    const h = sidePoint(frontX, y, -0.018);
    batch.add(localBox(0.052, 0.034, 0.016, 0.004, h.p, h.n), M.darkSteel);
    const pin = cyl(0.007, 0.010, { axis: 'z', segs: 12 });
    const pinP = h.p.clone().addScaledVector(h.n, -0.010);
    batch.add(local(pin, pinP, h.n), M.steel);
  }

  // Front check strap.
  const cs = sidePoint(frontX - 0.010, 0.55, -0.058);
  batch.add(localBox(0.050, 0.040, 0.015, 0.004, cs.p, cs.n), M.darkSteel);
  const p0 = cs.p.clone();
  const p1 = p0.clone().addScaledVector(cs.n, -0.055).add(new THREE.Vector3(-0.025, 0, 0));
  const p2 = p1.clone().add(new THREE.Vector3(-0.055, 0, 0));
  batch.add(tube([p0, p1, p2], 0.0055, {
    segs: seg(16, 8), radial: 8
  }), M.darkSteel);

  // Rear edge lock and key slot.
  const lock = sidePoint(rearX, 0.70, -0.060);
  const lockBody = cyl(0.012, 0.014, { axis: 'z', segs: 20 });
  batch.add(local(lockBody, lock.p, lock.n), M.steel);
  const keyP = lock.p.clone().addScaledVector(lock.n, -0.009);
  batch.add(localBox(0.002, 0.010, 0.002, 0, keyP, lock.n), M.glossBlack);
}

function mirrorHousingGeometry() {
  const geo = box(0.130, 0.135, 0.200, 0.045, seg(5, 3));
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const xn = x / 0.065;
    const yn = y / 0.0675;
    const taper = 1 - 0.10 * Math.max(0, -yn) - 0.06 * Math.max(0, -xn);
    z *= taper;
    pos.setXYZ(
      i,
      x + 0.008 * yn,
      y + 0.005 * (1 - xn * xn),
      z
    );
  }
  geo.computeVertexNormals();
  return geo;
}

function addExteriorMirror(batch) {
  // Head shifted inboard 0.060 and down 0.010: now spans |z| ~0.83..1.02.
  const housing = mirrorHousingGeometry();
  at(housing, { x: 0.565, y: 1.000, z: 0.925 });
  batch.add(housing, M.glossBlack);

  // Thin carbon shell following the housing's top, sunk 6 mm into it.
  const cap = box(0.132, 0.022, 0.196, 0.010, seg(4, 2));
  at(cap, { x: 0.565, y: 1.053, z: 0.925 });
  batch.add(cap, M.carbon);

  // Rear-facing bezel and flat mirror glass, both plates normal to X.
  const bezelOutline = roundPoly(
    [[-0.089, -0.054], [0.089, -0.054], [0.089, 0.054], [-0.089, 0.054]],
    0.022,
    seg(5, 3)
  );
  const glassOutline = roundPoly(
    [[-0.079, -0.044], [0.079, -0.044], [0.079, 0.044], [-0.079, 0.044]],
    0.015,
    seg(5, 3)
  );
  const bezel = plate(bezelOutline, 0.004, {
    axis: 'x', bevel: 0.0008, holes: [glassOutline]
  });
  at(bezel, { x: 0.498, y: 1.002, z: 0.925 });
  batch.add(bezel, M.glossBlack);
  const mirrorGlass = plate(glassOutline, 0.002, {
    axis: 'x', bevel: 0.0004
  });
  at(mirrorGlass, { x: 0.495, y: 1.002, z: 0.925 });
  batch.add(mirrorGlass, M.polishedSteel);

  // M-style double arm: two flat blades 0.022 apart from the base plate to
  // the head's underside. Each blade is one swept rounded-rectangle profile,
  // sunk into the housing so it visibly touches both ends.
  const baseF = sidePoint(0.600, 0.955, 0.004);
  batch.add(localBox(0.075, 0.045, 0.018, 0.006, baseF.p, baseF.n), M.glossBlack);
  const baseTop = baseF.p.clone().add(new THREE.Vector3(0, 0.010, 0));
  const bladeProfile = roundPoly(
    [[-0.005, -0.015], [0.005, -0.015], [0.005, 0.015], [-0.005, 0.015]],
    0.004,
    seg(3, 2)
  );
  for (const yOff of [0, 0.022]) {
    const p0 = baseTop.clone().add(new THREE.Vector3(0, yOff, 0));
    const p1 = new THREE.Vector3(0.560, 0.970 + yOff, 0.880);
    const p2 = new THREE.Vector3(0.560, 0.953 + yOff, 0.845);
    const points = [p0, p1, p2];
    const normals = [baseF.n.clone(), baseF.n.clone(), baseF.n.clone()];
    batch.add(sweepStrip(points, normals, bladeProfile), M.glossBlack);
  }

  // Thin orange indicator on the forward face of the housing.
  const indicator = box(0.008, 0.014, 0.150, 0.003, seg(3, 2));
  at(indicator, { x: 0.632, y: 0.995, z: 0.925 });
  batch.add(indicator, M.orange);
}

function buildDoors(side) {
  const group = new THREE.Group();
  const batch = new Batch('doors', side);
  addDoorOuter(batch);
  addDoorInner(batch);
  addExteriorMirror(batch);
  batch.finish(group);
  return group;
}

function addWheelArchFlange(batch, cx, cy, radius) {
  const points = [];
  const normals = [];
  const count = seg(56, 28);
  const start = -0.16;
  const end = Math.PI + 0.38;
  for (let i = 0; i <= count; i++) {
    const a = lerp(start, end, i / count);
    const x = cx + radius * Math.cos(a);
    const y = cy + radius * Math.sin(a);
    const f = sidePoint(x, y, 0.0005);
    points.push(f.p);
    normals.push(f.n);
  }
  batch.add(
    sweepStrip(points, normals, rectProfile(-0.012, -0.004, 0.013, 0.008)),
    M.paint
  );

  // Closing band from the painted arch edge to the wheel-house liner
  // (which ends at |z| = 0.89): same x/y, pulled inboard to |z| = 0.855.
  const countBand = seg(56, 28);
  const bandStart = -0.35;
  const bandEnd = Math.PI + 0.45;
  const positions = [];
  const bandNormals = [];
  const indices = [];
  for (let i = 0; i <= countBand; i++) {
    const a = lerp(bandStart, bandEnd, i / countBand);
    const x = cx + radius * Math.cos(a);
    const y = cy + radius * Math.sin(a);
    const f = sidePoint(x, y, 0);
    positions.push(f.p.x, f.p.y, f.p.z);
    // Inward, toward the wheel centre in the X/Y plane.
    bandNormals.push(-Math.cos(a), -Math.sin(a), 0);
    positions.push(x, y, -0.855);
    bandNormals.push(-Math.cos(a), -Math.sin(a), 0);
  }
  for (let i = 0; i < countBand; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  const bandGeo = new THREE.BufferGeometry();
  bandGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  bandGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bandNormals, 3));
  const bandUV = new Float32Array((countBand + 1) * 2 * 2);
  for (let i = 0; i <= countBand; i++) {
    bandUV[i * 4] = i / countBand;
    bandUV[i * 4 + 1] = 0;
    bandUV[i * 4 + 2] = i / countBand;
    bandUV[i * 4 + 3] = 1;
  }
  bandGeo.setAttribute('uv', new THREE.BufferAttribute(bandUV, 2));
  bandGeo.setIndex(indices);
  batch.add(bandGeo, M.softBlack);
  if (!M.softBlack.side) {
    const back = bandGeo.clone();
    back.setIndex(indices.slice().reverse());
    batch.add(back, M.softBlack);
  }
}

function addFuelFlap(batch) {
  const outline = roundPoly(
    [[-0.110, -0.080], [0.110, -0.080],
      [0.110, 0.080], [-0.110, 0.080]],
    0.024,
    seg(5, 3)
  );
  const points = [];
  const normals = [];
  for (const [dx, dy] of outline) {
    const f = sidePoint(-1.55 + dx, 0.86 + dy, 0.0006);
    points.push(f.p);
    normals.push(f.n);
  }
  points.push(points[0].clone());
  normals.push(normals[0].clone());
  batch.add(
    sweepStrip(points, normals, rectProfile(0, -0.00125, 0.0015, 0.0025)),
    M.softBlack
  );
}

function addSideMarker(batch) {
  const f = sidePoint(1.00, 0.66, 0.001);
  const recessP = f.p.clone().addScaledVector(f.n, 0.001);
  const lensP = f.p.clone().addScaledVector(f.n, 0.006);
  batch.add(
    localRounded(0.105, 0.036, 0.010, 0.008, 0.0012, recessP, f.n),
    M.glossBlack
  );
  batch.add(
    localRounded(0.080, 0.018, 0.006, 0.006, 0.0008, lensP, f.n),
    M.orange
  );
}

function buildBodySides(side) {
  const group = new THREE.Group();
  const batch = new Batch('body-sides', side);

  const lower = skinPanel({ ...SURF.side, outer: OUT.sideRear });
  const upper = skinPanel({
    ...SURF.cabin,
    outer: OUT.cabinSide,
    holes: [OUT.dlo]
  });
  // Both pressed paint faces share one draw call; their inner faces share another.
  batch.add(lower.front, M.paint);
  batch.add(upper.front, M.paint);
  batch.add(lower.back, M.paintInner);
  batch.add(upper.back, M.paintInner);

  const quarterSurf = SURF.offset(SURF.cabin, -0.006);
  const quarter = skinPanel({
    ...quarterSurf,
    outer: OUT.quarterGlass,
    back: false,
    flange: 0.004
  });
  batch.add(quarter.front, M.glass);

  // Seven-millimetre gloss-black surround around the complete window aperture.
  const surround = loopFrames(OUT.dlo, SURF.cabin, 0.0005, true);
  batch.add(
    sweepStrip(surround.points, surround.normals, rectProfile(-0.001, -0.0035, 0.003, 0.007)),
    M.glossBlack
  );

  // B-pillar cover, fitted just inside the outer skin between the two windows.
  let q0 = Infinity;
  let q1 = -Infinity;
  for (const [, q] of OUT.dlo) {
    q0 = Math.min(q0, q);
    q1 = Math.max(q1, q);
  }
  q0 = Math.max(0, q0 - 0.006);
  q1 = Math.min(1, q1 + 0.006);
  const pillarLoop = [
    [-0.494, q0], [-0.470, q0],
    [-0.470, q1], [-0.494, q1]
  ];
  const pillar = skinPanel({
    ...SURF.offset(SURF.cabin, -0.004),
    outer: pillarLoop,
    back: false,
    flange: 0.001,
    maxEdge: 0.025
  });
  batch.add(pillar.front, M.glossBlack);

  addWheelArchFlange(batch, -1.4285, 0.3395, 0.378);
  if (side > 0) addFuelFlap(batch); // Fuel filler is on the right side only.
  addSideMarker(batch);

  batch.finish(group);
  return group;
}

function buildSills(side) {
  const group = new THREE.Group();
  const batch = new Batch('sills', side);
  const sill = skinPanel({ ...SURF.side, outer: OUT.sill });
  batch.add(sill.front, M.paint);
  batch.add(sill.back, M.paintInner);

  // Carbon blade: 35 mm outward projection and a 10 mm vertical section.
  const points = [];
  const normals = [];
  const count = seg(48, 24);
  for (let i = 0; i <= count; i++) {
    const x = lerp(1.04, -1.03, i / count);
    const f = surfFrame(SURF.side, x, 0, 0.0005);
    points.push(f.p);
    normals.push(f.n);
  }
  batch.add(
    sweepStrip(points, normals, rectProfile(0, -0.005, 0.035, 0.010)),
    M.carbon
  );

  // Small rear upturned fin, extruded across the blade's thickness.
  const finOutline = [
    [0, 0], [-0.075, 0], [-0.075, 0.045],
    [-0.045, 0.030], [0, 0.010]
  ];
  const fin = plate(finOutline, 0.008, { axis: 'z', bevel: 0.0008 });
  const f = surfFrame(SURF.side, -1.03, 0, 0.018);
  at(fin, { x: f.p.x, y: f.p.y - 0.004, z: f.p.z });
  batch.add(fin, M.carbon);

  batch.finish(group);
  return group;
}

function makePart(id, build, anchor) {
  const pieces = [];
  for (const side of [1, -1]) {
    const group = build(side);
    group.name = `${id}-${side > 0 ? 'right' : 'left'}`;
    pieces.push({ group, side });
  }
  return { id, pieces, anchor: anchor.clone() };
}

export function buildBodySide() {
  const doorAnchor = sidePoint(0.15, 0.62, 0.005).p;
  const bodyAnchor = sidePoint(-1.30, 0.78, 0.005).p;
  const sillAnchor = sidePoint(0.20, 0.25, 0.005).p;
  return [
    makePart('doors', buildDoors, doorAnchor),
    makePart('body-sides', buildBodySides, bodyAnchor),
    makePart('sills', buildSills, sillAnchor)
  ];
}
