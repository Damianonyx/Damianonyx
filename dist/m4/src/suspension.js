// suspension.js — front spring struts, front links, rear five-link axle, rear springs/dampers.
// Everything lives in the un-sprung (ground) frame. Body-side points are transformed by
// S.sprung; wheel-side points by S.hub[sideIndex] (FL 0, FR 1, RL 2, RR 3).
//
// Import contract used from the supplied modules (geo.js):
//   setQuality(q), seg(n, min), rng(seed), clamp, lerp, smooth, pchip,
//   at(geo, {x,y,z,rx,ry,rz,sx,sy,sz}), mirrorZ(geo), mergeGeos(list),
//   lathe(profile, {axis, segs, crease, closed, arc}), cyl(r, len, {axis, segs, bevel, rIn, r2}),
//   ring(rIn, rOut, len, {axis, segs, bevel}), box(sx, sy, sz, r, segs),
//   tube(points, radius, {segs, radial, closed, caps, tension}),
//   plate(outline, thickness, {axis, bevel, holes, curveSegments}),
//   circle2(cx, cy, r, n), roundPoly(points, r, n), mesh(geo, mat, name)
// from elements.js: gear, bolt, boltRing, spring
// from materials.js: M (materials only, no new materials).
// Vector3/Matrix4/Quaternion/Euler come from THREE.

import * as THREE from 'three';
import {
  seg, rng, clamp, lerp, at, mirrorZ, mergeGeos,
  lathe, cyl, ring, box, tube, plate, circle2, roundPoly, mesh,
} from './geo.js';
import { gear, bolt, boltRing, spring } from './elements.js';
import { M } from './materials.js';

/* -------------------------------------------------------------------------- */
/* local helpers                                                              */
/* -------------------------------------------------------------------------- */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Y_AXIS = V(0, 1, 0);
const _q = new THREE.Quaternion();
const _d = V();
const _u = V();
const _v = V();

// Pose a mesh built along +Y from 0..L between two world-space points.
// Scale stays 1: the small length error is taken up at the ball joints.
function poseLink(m, start, end) {
  m.position.copy(start);
  _d.subVectors(end, start);
  const len = _d.length();
  if (len < 1e-9) { m.quaternion.identity(); return; }
  _d.multiplyScalar(1 / len);
  m.quaternion.setFromUnitVectors(Y_AXIS, _d);
}

// Place a mesh at a point with an optional look rotation (axis + angle).
function atPoint(m, p, axis, angle) {
  m.position.copy(p);
  if (axis) m.quaternion.setFromAxisAngle(axis, angle);
}

// A short cylinder mesh standing along +Y (used for boots, pads, studs).
function bootMesh(rTop, rBot, h, mat, name, segs) {
  const g = cyl(rBot, h, { axis: 'y', segs: segs || seg(20, 10), bevel: Math.min(0.002, h * 0.2) });
  at(g, { y: h * 0.5 });
  const m = mesh(g, mat, name);
  return m;
}

// Mirror a piece's geometry (z -> -z) and mirror its transform too.
// Each mesh's matrix is composed relative to srcGroup first (so nested groups
// are handled), then decomposed; position.z and the quaternion's x/y/w terms
// are flipped so the whole piece reflects across the x/y plane.
const _relMat = new THREE.Matrix4();
const _relPos = V();
const _relQuat = new THREE.Quaternion();
const _relScale = V();
function mirroredPiece(srcGroup, side) {
  if (side === 1) return srcGroup;
  srcGroup.updateMatrixWorld(true);
  const invSrc = new THREE.Matrix4().copy(srcGroup.matrixWorld).invert();
  const g = new THREE.Group();
  srcGroup.traverse((o) => {
    if (o.isMesh) {
      _relMat.multiplyMatrices(invSrc, o.matrixWorld);
      _relMat.decompose(_relPos, _relQuat, _relScale);
      const m = mesh(mirrorZ(o.geometry), o.material, o.name + '-mir');
      m.position.set(_relPos.x, _relPos.y, -_relPos.z);
      m.quaternion.set(-_relQuat.x, -_relQuat.y, _relQuat.z, _relQuat.w);
      m.scale.copy(_relScale);
      g.add(m);
    }
  });
  return g;
}

/* -------------------------------------------------------------------------- */
/* small shared builders                                                      */
/* -------------------------------------------------------------------------- */

// Rubber/alu dome top mount with three studs (body side).
function buildTopMount(name) {
  const parts = [];
  const alu = [];
  const rub = [];

  // alu plate + rubber dome
  alu.push(at(cyl(0.062, 0.014, { axis: 'y', segs: seg(32, 14), bevel: 0.002 }), { y: -0.012 }));
  const dome = lathe([
    [0.0, 0.0], [0.052, 0.0], [0.056, 0.006], [0.050, 0.030],
    [0.030, 0.046], [0.0, 0.050],
  ], { axis: 'y', segs: seg(32, 14) });
  rub.push(at(dome, { y: -0.004 }));
  // three studs
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const x = Math.cos(a) * 0.042, z = Math.sin(a) * 0.042;
    alu.push(at(cyl(0.006, 0.02, { axis: 'y', segs: 12, bevel: 0.001 }), { x, y: 0.004, z }));
  }
  parts.push(mesh(mergeGeos(alu), M.machinedAlu, name + '-topmount-alu'));
  parts.push(mesh(mergeGeos(rub), M.rubber, name + '-topmount-rubber'));
  const g = new THREE.Group();
  g.name = name + '-topmount';
  parts.forEach((p) => g.add(p));
  return g;
}

// Forged wheel-bearing + hub flange (wheel side). side = +1/-1: the flange
// faces outwards (+Z on the right, -Z on the left, via mirrored geometry).
function buildHubUnit(name, hubFaceZ, bearingLen, side) {
  const g = new THREE.Group();
  g.name = name + '-hubunit';
  const bear = [];
  const hub = [];

  // bearing barrel (radius 0.06) sitting between carrier and hub
  bear.push(at(cyl(0.06, bearingLen, { axis: 'z', segs: seg(28, 12), bevel: 0.0015 }), { z: 0 }));
  // hub flange
  hub.push(at(cyl(0.072, 0.02, { axis: 'z', segs: seg(28, 12), bevel: 0.002 }), { z: bearingLen * 0.5 + 0.01 }));
  // five wheel studs (protruding +Z)
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const x = Math.cos(a) * 0.056, y = Math.sin(a) * 0.056;
    hub.push(at(cyl(0.006, 0.028, { axis: 'z', segs: 10, bevel: 0.001 }), { x, y, z: bearingLen * 0.5 + 0.032 }));
  }
  // centre bore
  hub.push(at(cyl(0.012, 0.05, { axis: 'z', segs: 12 }), { z: bearingLen * 0.5 + 0.008 }));

  const sz = side >= 0 ? 1 : -1;
  const bm = mesh(side >= 0 ? mergeGeos(bear) : mirrorZ(mergeGeos(bear)), M.darkSteel, name + '-bearing');
  const hm = mesh(side >= 0 ? mergeGeos(hub) : mirrorZ(mergeGeos(hub)), M.machinedAlu, name + '-hubflange');
  bm.position.z = sz * (hubFaceZ - bearingLen * 0.5);
  hm.position.z = sz * (hubFaceZ - bearingLen * 0.5 - 0.01);
  g.add(bm, hm);
  return g;
}

// A cast/forged carrier blank (rounded box) helper.
function forgedBlank(sx, sy, sz, r, name, mat) {
  return mesh(box(sx, sy, sz, r, seg(4, 2)), mat, name);
}

/* -------------------------------------------------------------------------- */
/* 1. front-struts                                                            */
/* -------------------------------------------------------------------------- */

function buildFrontStruts() {
  const pieces = [];
  const anchors = [];
  const updaters = [];

  for (const side of [1, -1]) {
    const name = side === 1 ? 'fr' : 'fl';
    const idx = side === 1 ? 1 : 0;
    const s = side; // +1 right, -1 left

    const piece = new THREE.Group();
    piece.name = 'front-struts-' + name;

    // ---- body-side: top mount ----
    const topMount = buildTopMount(name + '-strut');
    topMount.position.set(1.405, 0.80, s * 0.58);
    piece.add(topMount);

    // ---- wheel-side group (follows S.hub) ----
    const wheel = new THREE.Group();
    wheel.name = name + '-strut-wheel';
    piece.add(wheel);

    // damper tube (darkSteel with M-blue band) along kingpin axis
    // kingpin axis: from lower ball joint (1.430,0.205,±0.715) to top mount (1.405,0.80,±0.58)
    const kpBottom = V(1.430, 0.205, s * 0.715);
    const kpTop = V(1.405, 0.80, s * 0.58);
    const kpDir = V().subVectors(kpTop, kpBottom).normalize();
    const tubeStart = kpBottom.clone().lerp(kpTop, 0.32); // ~y 0.40
    const tubeEnd = kpBottom.clone().lerp(kpTop, 0.78);   // ~y 0.68

    const damperGrp = new THREE.Group();
    damperGrp.name = name + '-damper';
    const tubeLen = tubeStart.distanceTo(tubeEnd);
    const tubeGeo = cyl(0.026, tubeLen, { axis: 'y', segs: seg(24, 12), bevel: 0.002 });
    at(tubeGeo, { y: tubeLen * 0.5 });
    const tubeMesh = mesh(tubeGeo, M.darkSteel, name + '-damper-tube');
    damperGrp.add(tubeMesh);
    // blue band
    const bandGeo = cyl(0.0265, 0.03, { axis: 'y', segs: seg(24, 12) });
    at(bandGeo, { y: tubeLen * 0.55 });
    damperGrp.add(mesh(bandGeo, M.springBlue, name + '-damper-band'));
    // electric connector
    const connGeo = box(0.02, 0.03, 0.03, 0.004);
    at(connGeo, { x: 0.0, y: tubeLen * 0.3, z: s * 0.03 });
    damperGrp.add(mesh(connGeo, M.satinBlack, name + '-connector'));
    // place damper along kingpin
    damperGrp.position.copy(tubeStart);
    damperGrp.quaternion.setFromUnitVectors(Y_AXIS, kpDir);
    wheel.add(damperGrp);

    // piston rod (chrome) from body side into tube — built along kingpin, slides
    const rodGrp = new THREE.Group();
    rodGrp.name = name + '-rod';
    const rodGeo = cyl(0.011, 0.34, { axis: 'y', segs: seg(16, 10), bevel: 0.001 });
    at(rodGeo, { y: 0.17 });
    const rodMesh = mesh(rodGeo, M.polishedSteel, name + '-piston-rod');
    rodGrp.add(rodMesh);
    // rod base sits at tube top, extends up toward body
    rodGrp.position.copy(tubeEnd);
    rodGrp.quaternion.setFromUnitVectors(Y_AXIS, kpDir);
    wheel.add(rodGrp);

    // lower spring plate on damper (y ~0.53)
    const lowPlateGrp = new THREE.Group();
    const lowPlate = mesh(cyl(0.078, 0.012, { axis: 'y', segs: seg(28, 12), bevel: 0.0015 }), M.machinedAlu, name + '-lowplate');
    lowPlateGrp.add(lowPlate);
    lowPlateGrp.position.copy(kpBottom.clone().lerp(kpTop, 0.55));
    lowPlateGrp.quaternion.setFromUnitVectors(Y_AXIS, kpDir);
    wheel.add(lowPlateGrp);

    // upper spring plate below mount (body side)
    const upPlateGrp = new THREE.Group();
    const upPlate = mesh(cyl(0.078, 0.012, { axis: 'y', segs: seg(28, 12), bevel: 0.0015 }), M.machinedAlu, name + '-upplate');
    upPlateGrp.add(upPlate);
    piece.add(upPlateGrp);

    // coil spring between plates
    const springGeo = spring(0.066, 0.0062, 6.5, { segs: seg(120, 60), radial: seg(10, 6) });
    const springMesh = mesh(springGeo, M.springBlue, name + '-spring');
    wheel.add(springMesh);

    // ---- aluminium wheel carrier (knuckle) ----
    const carrier = new THREE.Group();
    carrier.name = name + '-carrier';
    // main forged body around hub centre
    const hubC = V(1.4285, 0.3375, s * 0.715);
    const bodyBlank = forgedBlank(0.10, 0.22, 0.09, 0.02, name + '-carrier-body', M.castAlu);
    bodyBlank.position.set(hubC.x, hubC.y, hubC.z);
    carrier.add(bodyBlank);
    // arm up to damper clamp
    const upArm = forgedBlank(0.06, 0.20, 0.06, 0.015, name + '-carrier-uparm', M.castAlu);
    upArm.position.set(lerp(hubC.x, kpTop.x, 0.4), lerp(hubC.y, kpTop.y, 0.4), lerp(hubC.z, kpTop.z, 0.4));
    upArm.quaternion.setFromUnitVectors(Y_AXIS, V().subVectors(kpTop, hubC).normalize());
    carrier.add(upArm);
    // arm down to lower ball joint
    const dnArm = forgedBlank(0.06, 0.16, 0.06, 0.015, name + '-carrier-dnarm', M.castAlu);
    dnArm.position.set(lerp(hubC.x, kpBottom.x, 0.5), lerp(hubC.y, kpBottom.y, 0.5), lerp(hubC.z, kpBottom.z, 0.5));
    dnArm.quaternion.setFromUnitVectors(Y_AXIS, V().subVectors(kpBottom, hubC).normalize());
    carrier.add(dnArm);
    // steering arm reaching forward to tie-rod end
    const steerArm = forgedBlank(0.14, 0.05, 0.045, 0.012, name + '-steerarm', M.castAlu);
    steerArm.position.set(1.50, 0.27, s * 0.705);
    carrier.add(steerArm);
    // brake caliper lugs at rear
    for (let i = 0; i < 2; i++) {
      const lug = forgedBlank(0.03, 0.05, 0.03, 0.008, name + '-calug' + i, M.castAlu);
      lug.position.set(hubC.x - 0.06, hubC.y + 0.05 - i * 0.10, hubC.z + s * 0.03);
      carrier.add(lug);
    }
    // pinch bolt at damper clamp
    const pinch = mesh(bolt(0.008, 0.014, { washer: true }), M.zinc, name + '-pinchbolt');
    pinch.position.set(kpTop.x, kpTop.y - 0.02, kpTop.z + s * 0.03);
    carrier.add(pinch);

    // wheel bearing + hub flange (outboard face on the side of the car)
    const hubUnit = buildHubUnit(name + '-strut', 0.752, 0.045, s);
    hubUnit.position.set(hubC.x, hubC.y, 0);
    carrier.add(hubUnit);

    wheel.add(carrier);

    // ---- update ----
    const restLen = tubeStart.distanceTo(tubeEnd);
    let lastH = -1;
    const update = (S) => {
      // body-side points
      const bodyTop = kpTop.clone().applyMatrix4(S.sprung);
      const bodyUpPlate = V(1.405, 0.72, s * 0.58).applyMatrix4(S.sprung);
      // wheel-side points
      const wTubeStart = tubeStart.clone().applyMatrix4(S.hub[idx]);
      const wTubeEnd = tubeEnd.clone().applyMatrix4(S.hub[idx]);
      const wLowPlate = V(1.405, 0.53, s * 0.58).applyMatrix4(S.hub[idx]);

      // top mount + upper plate follow body
      topMount.position.copy(bodyTop);
      upPlateGrp.position.copy(bodyUpPlate);

      // damper tube + carrier + hub follow wheel
      wheel.position.set(0, 0, 0);
      // re-pose damper along kingpin (kingpin is fixed in wheel frame, but carrier moves)
      damperGrp.position.copy(wTubeStart);
      damperGrp.quaternion.setFromUnitVectors(Y_AXIS, kpDir);
      rodGrp.position.copy(wTubeEnd);
      rodGrp.quaternion.setFromUnitVectors(Y_AXIS, kpDir);
      lowPlateGrp.position.copy(wLowPlate);
      lowPlateGrp.quaternion.setFromUnitVectors(Y_AXIS, kpDir);

      // spring between low plate and upper plate
      const h = bodyUpPlate.distanceTo(wLowPlate);
      if (Math.abs(h - lastH) > 0.00005) {
        springGeo.userData.setHeight(h);
        lastH = h;
      }
      // spring sits along the line between plates
      springMesh.position.copy(wLowPlate);
      _d.subVectors(bodyUpPlate, wLowPlate).normalize();
      springMesh.quaternion.setFromUnitVectors(Y_AXIS, _d);

      // carrier + hub follow S.hub
      carrier.position.set(0, 0, 0);
      // carrier is authored in car coords; apply hub matrix to whole carrier group
      // (we bake it by copying matrix)
      carrier.matrix.copy(S.hub[idx]);
      carrier.matrixAutoUpdate = false;
      carrier.matrix.decompose(carrier.position, carrier.quaternion, carrier.scale);
      carrier.matrixAutoUpdate = true;

      // rod length: from tube end to body top
      const rodLen = bodyTop.distanceTo(wTubeEnd);
      rodMesh.scale.y = Math.max(0.05, rodLen / 0.34);
    };
    updaters.push(update);

    // anchor: on spring outer side
    const anchor = V(1.405 + 0.066, 0.63, s * 0.58 + s * 0.03);
    anchors.push(anchor);

    pieces.push({ group: piece, side });
  }

  return {
    id: 'front-struts',
    pieces,
    anchor: anchors[0].clone(),
    update(S) { updaters.forEach((u) => u(S)); },
  };
}

/* -------------------------------------------------------------------------- */
/* 2. front-links                                                             */
/* -------------------------------------------------------------------------- */

function buildFrontLinks() {
  const pieces = [];
  const anchors = [];
  const updaters = [];

  for (const side of [1, -1]) {
    const name = side === 1 ? 'fr' : 'fl';
    const idx = side === 1 ? 1 : 0;
    const s = side;

    const piece = new THREE.Group();
    piece.name = 'front-links-' + name;

    // subframe bush points (body side)
    const lcaBush = V(1.300, 0.200, s * 0.36);
    const lcaBJ = V(1.430, 0.205, s * 0.715);
    const tsBush = V(1.600, 0.205, s * 0.36);
    const tsBJ = lcaBJ.clone();
    const arbDropTop = V(1.50, 0.50, s * 0.515); // damper tube at y 0.50
    const arbDropBot = V(1.50, 0.235, s * 0.515);

    // ---- lower control arm (forged I-section) ----
    const lcaGrp = new THREE.Group();
    lcaGrp.name = name + '-lca';
    {
      const L = lcaBush.distanceTo(lcaBJ);
      // I-section: top/bottom flanges + web, built along +Y
      const fl = [];
      const flTop = box(0.05, L, 0.02, 0.004); at(flTop, { y: L * 0.5, z: 0.02 });
      const flBot = box(0.05, L, 0.02, 0.004); at(flBot, { y: L * 0.5, z: -0.02 });
      const web = box(0.012, L, 0.05, 0.004); at(web, { y: L * 0.5 });
      fl.push(flTop, flBot, web);
      // eyes at both ends
      fl.push(at(cyl(0.03, 0.05, { axis: 'z', segs: seg(20, 10), bevel: 0.002 }), { y: 0.02 }));
      fl.push(at(cyl(0.026, 0.045, { axis: 'z', segs: seg(20, 10), bevel: 0.002 }), { y: L - 0.02 }));
      const m = mesh(mergeGeos(fl), M.castAlu, name + '-lca-forged');
      lcaGrp.add(m);
      // hydro bush at subframe end
      const bush = bootMesh(0.028, 0.028, 0.06, M.rubber, name + '-lca-bush');
      at(bush.geometry, { y: 0.0 });
      lcaGrp.add(bush);
      // ball joint + boot at outer end
      const bj = mesh(cyl(0.02, 0.03, { axis: 'y', segs: seg(16, 10), bevel: 0.001 }), M.darkSteel, name + '-lca-bj');
      at(bj.geometry, { y: L });
      lcaGrp.add(bj);
      const bjBoot = bootMesh(0.03, 0.022, 0.025, M.rubber, name + '-lca-bjboot');
      at(bjBoot.geometry, { y: L + 0.012 });
      lcaGrp.add(bjBoot);
    }
    piece.add(lcaGrp);

    // ---- tension strut ----
    const tsGrp = new THREE.Group();
    tsGrp.name = name + '-tensionstrut';
    {
      const L = tsBush.distanceTo(tsBJ);
      const tube = mesh(cyl(0.022, L, { axis: 'y', segs: seg(20, 10), bevel: 0.0015 }), M.darkSteel, name + '-ts-tube');
      at(tube.geometry, { y: L * 0.5 });
      tsGrp.add(tube);
      const bush = bootMesh(0.026, 0.026, 0.05, M.rubber, name + '-ts-bush');
      tsGrp.add(bush);
      const bj = mesh(cyl(0.018, 0.028, { axis: 'y', segs: seg(16, 10), bevel: 0.001 }), M.darkSteel, name + '-ts-bj');
      at(bj.geometry, { y: L });
      tsGrp.add(bj);
    }
    piece.add(tsGrp);

    // ---- anti-roll bar drop link ----
    const arbGrp = new THREE.Group();
    arbGrp.name = name + '-arblink';
    {
      const L = arbDropBot.distanceTo(arbDropTop);
      const rod = mesh(cyl(0.008, L, { axis: 'y', segs: seg(12, 8), bevel: 0.001 }), M.polishedSteel, name + '-arb-rod');
      at(rod.geometry, { y: L * 0.5 });
      arbGrp.add(rod);
      const bushT = bootMesh(0.014, 0.014, 0.02, M.rubber, name + '-arb-busht');
      at(bushT.geometry, { y: L - 0.01 });
      arbGrp.add(bushT);
      const bushB = bootMesh(0.014, 0.014, 0.02, M.rubber, name + '-arb-bushb');
      arbGrp.add(bushB);
    }
    piece.add(arbGrp);

    const update = (S) => {
      const bLcaBush = lcaBush.clone().applyMatrix4(S.sprung);
      const wLcaBJ = lcaBJ.clone().applyMatrix4(S.hub[idx]);
      const bTsBush = tsBush.clone().applyMatrix4(S.sprung);
      const wTsBJ = tsBJ.clone().applyMatrix4(S.hub[idx]);
      const bArbTop = arbDropTop.clone().applyMatrix4(S.sprung);
      const bArbBot = arbDropBot.clone().applyMatrix4(S.sprung);

      poseLink(lcaGrp, bLcaBush, wLcaBJ);
      poseLink(tsGrp, bTsBush, wTsBJ);
      poseLink(arbGrp, bArbBot, bArbTop);
    };
    updaters.push(update);

    anchors.push(V(1.36, 0.20, s * 0.54));
    pieces.push({ group: piece, side });
  }

  return {
    id: 'front-links',
    pieces,
    anchor: anchors[0].clone(),
    update(S) { updaters.forEach((u) => u(S)); },
  };
}

/* -------------------------------------------------------------------------- */
/* 3. rear-links (five-link axle)                                             */
/* -------------------------------------------------------------------------- */

function buildRearLinks() {
  const pieces = [];
  const anchors = [];
  const updaters = [];

  for (const side of [1, -1]) {
    const name = side === 1 ? 'rr' : 'rl';
    const idx = side === 1 ? 3 : 2;
    const s = side;

    const piece = new THREE.Group();
    piece.name = 'rear-links-' + name;

    // wheel-side carrier (cast aluminium) — follows S.hub
    const carrier = new THREE.Group();
    carrier.name = name + '-carrier';
    {
      const c = V(-1.4285, 0.3395, s * 0.70);
      // central body
      const body = forgedBlank(0.12, 0.18, 0.08, 0.02, name + '-carrier-body', M.castAlu);
      body.position.copy(c);
      carrier.add(body);
      // upper arm
      const up = forgedBlank(0.06, 0.16, 0.05, 0.012, name + '-carrier-up', M.castAlu);
      up.position.set(c.x - 0.01, c.y + 0.12, c.z);
      carrier.add(up);
      // lower arm
      const dn = forgedBlank(0.07, 0.16, 0.05, 0.012, name + '-carrier-dn', M.castAlu);
      dn.position.set(c.x - 0.02, c.y - 0.12, c.z);
      carrier.add(dn);
      // wheel bearing + hub flange at |z| = 0.748 (outboard face on the side of the car)
      const hubUnit = buildHubUnit(name + '-rear', 0.748, 0.05, s);
      hubUnit.position.set(c.x, c.y, 0);
      carrier.add(hubUnit);
    }
    piece.add(carrier);

    // ---- five links (body-side bush -> wheel-side carrier point) ----
    const linkDefs = [
      { n: 'camber', a: V(-1.40, 0.475, s * 0.30), b: V(-1.41, 0.500, s * 0.665), r: 0.016, mat: M.castAlu },
      { n: 'upper', a: V(-1.62, 0.455, s * 0.32), b: V(-1.53, 0.475, s * 0.66), r: 0.015, mat: M.castAlu },
      { n: 'toe', a: V(-1.66, 0.300, s * 0.30), b: V(-1.60, 0.300, s * 0.68), r: 0.014, mat: M.darkSteel },
      { n: 'trail', a: V(-1.20, 0.260, s * 0.34), b: V(-1.36, 0.215, s * 0.69), r: 0.018, mat: M.castAlu },
      { n: 'trans', a: V(-1.50, 0.250, s * 0.28), b: V(-1.47, 0.205, s * 0.685), r: 0.022, mat: M.castAlu, channel: true },
    ];

    const linkObjs = [];
    for (const d of linkDefs) {
      const g = new THREE.Group();
      g.name = name + '-link-' + d.n;
      const L = d.a.distanceTo(d.b);
      const parts = [];
      if (d.channel) {
        // pressed U-channel with spring seat pan at middle (z ±0.47)
        const fl = [];
        const top = box(0.06, L, 0.015, 0.003); at(top, { y: L * 0.5, z: 0.025 });
        const bot = box(0.06, L, 0.015, 0.003); at(bot, { y: L * 0.5, z: -0.025 });
        const web = box(0.012, L, 0.06, 0.003); at(web, { y: L * 0.5 });
        fl.push(top, bot, web);
        // eyes
        fl.push(at(cyl(0.032, 0.05, { axis: 'z', segs: seg(20, 10), bevel: 0.002 }), { y: 0.02 }));
        fl.push(at(cyl(0.032, 0.05, { axis: 'z', segs: seg(20, 10), bevel: 0.002 }), { y: L - 0.02 }));
        // spring seat pan at middle
        const pan = cyl(0.06, 0.01, { axis: 'y', segs: seg(24, 12), bevel: 0.0015 });
        at(pan, { y: L * 0.5 });
        fl.push(pan);
        parts.push(mesh(mergeGeos(fl), d.mat, name + '-' + d.n + '-channel'));
      } else {
        // forged look: thicker eyes, waisted middle
        const eye1 = cyl(d.r * 1.6, d.r * 2.2, { axis: 'z', segs: seg(20, 10), bevel: 0.002 });
        at(eye1, { y: d.r * 1.2 });
        const eye2 = cyl(d.r * 1.6, d.r * 2.2, { axis: 'z', segs: seg(20, 10), bevel: 0.002 });
        at(eye2, { y: L - d.r * 1.2 });
        const mid = cyl(d.r * 0.8, L - d.r * 3.0, { axis: 'y', segs: seg(16, 10), bevel: 0.001 });
        at(mid, { y: L * 0.5 });
        parts.push(mesh(mergeGeos([eye1, eye2, mid]), d.mat, name + '-' + d.n + '-forged'));
      }
      // bushes at both ends
      const bushA = bootMesh(d.r * 1.3, d.r * 1.3, 0.03, M.rubber, name + '-' + d.n + '-busha');
      g.add(bushA);
      const bushB = bootMesh(d.r * 1.3, d.r * 1.3, 0.03, M.rubber, name + '-' + d.n + '-bushb');
      at(bushB.geometry, { y: L - 0.015 });
      g.add(bushB);
      // lock nut
      const nut = mesh(bolt(d.r * 0.8, 0.01, { washer: false }), M.zinc, name + '-' + d.n + '-nut');
      at(nut.geometry, { y: L + 0.01 });
      g.add(nut);
      parts.forEach((p) => g.add(p));
      piece.add(g);
      linkObjs.push({ g, a: d.a, b: d.b });
    }

    const update = (S) => {
      // carrier follows S.hub
      carrier.matrix.copy(S.hub[idx]);
      carrier.matrix.decompose(carrier.position, carrier.quaternion, carrier.scale);

      for (const l of linkObjs) {
        const a = l.a.clone().applyMatrix4(S.sprung);
        const b = l.b.clone().applyMatrix4(S.hub[idx]);
        poseLink(l.g, a, b);
      }
    };
    updaters.push(update);

    anchors.push(V(-1.45, 0.21, s * 0.50));
    pieces.push({ group: piece, side });
  }

  return {
    id: 'rear-links',
    pieces,
    anchor: anchors[0].clone(),
    update(S) { updaters.forEach((u) => u(S)); },
  };
}

/* -------------------------------------------------------------------------- */
/* 4. rear-springs                                                            */
/* -------------------------------------------------------------------------- */

function buildRearSprings() {
  const pieces = [];
  const anchors = [];
  const updaters = [];

  for (const side of [1, -1]) {
    const name = side === 1 ? 'rr' : 'rl';
    const idx = side === 1 ? 3 : 2;
    const s = side;

    const piece = new THREE.Group();
    piece.name = 'rear-springs-' + name;

    // ---- barrel coil spring on lower arm seat ----
    const seatBase = V(-1.485, 0.235, s * 0.47); // wheel side (lower arm)
    const seatTop = V(-1.485, 0.455, s * 0.47);  // body side
    const springGeo = spring(0.055, 0.0068, 5.5, { segs: seg(110, 56), radial: seg(10, 6) });
    const springMesh = mesh(springGeo, M.springBlue, name + '-spring');
    piece.add(springMesh);
    // rubber pads
    const padBot = bootMesh(0.06, 0.06, 0.012, M.rubber, name + '-padbot');
    piece.add(padBot);
    const padTop = bootMesh(0.06, 0.06, 0.012, M.rubber, name + '-padtop');
    piece.add(padTop);

    // ---- separate damper ----
    const damperBot = V(-1.47, 0.265, s * 0.655); // carrier (wheel side)
    const damperTop = V(-1.46, 0.72, s * 0.55);   // tower (body side)
    const damperGrp = new THREE.Group();
    damperGrp.name = name + '-damper';
    {
      const L = damperBot.distanceTo(damperTop);
      const tube = mesh(cyl(0.024, L * 0.6, { axis: 'y', segs: seg(20, 10), bevel: 0.0015 }), M.darkSteel, name + '-damper-tube');
      at(tube.geometry, { y: L * 0.3 });
      damperGrp.add(tube);
      const rod = mesh(cyl(0.010, L * 0.6, { axis: 'y', segs: seg(14, 8), bevel: 0.001 }), M.polishedSteel, name + '-damper-rod');
      at(rod.geometry, { y: L * 0.7 });
      damperGrp.add(rod);
      const boot = bootMesh(0.028, 0.02, 0.05, M.rubber, name + '-damper-boot');
      at(boot.geometry, { y: L * 0.55 });
      damperGrp.add(boot);
      const topMount = buildTopMount(name + '-damper');
      topMount.position.set(0, L, 0);
      damperGrp.add(topMount);
    }
    piece.add(damperGrp);

    let lastH = -1;
    const update = (S) => {
      const wSeat = seatBase.clone().applyMatrix4(S.hub[idx]);
      const bSeat = seatTop.clone().applyMatrix4(S.sprung);
      const wDamper = damperBot.clone().applyMatrix4(S.hub[idx]);
      const bDamper = damperTop.clone().applyMatrix4(S.sprung);

      // spring
      const h = wSeat.distanceTo(bSeat);
      if (Math.abs(h - lastH) > 0.00005) {
        springGeo.userData.setHeight(h);
        lastH = h;
      }
      springMesh.position.copy(wSeat);
      _d.subVectors(bSeat, wSeat).normalize();
      springMesh.quaternion.setFromUnitVectors(Y_AXIS, _d);
      padBot.position.copy(wSeat);
      padBot.quaternion.copy(springMesh.quaternion);
      padTop.position.copy(bSeat);
      padTop.quaternion.copy(springMesh.quaternion);

      // damper
      poseLink(damperGrp, wDamper, bDamper);
    };
    updaters.push(update);

    anchors.push(V(-1.485 + 0.055, 0.35, s * 0.47 + s * 0.02));
    pieces.push({ group: piece, side });
  }

  return {
    id: 'rear-springs',
    pieces,
    anchor: anchors[0].clone(),
    update(S) { updaters.forEach((u) => u(S)); },
  };
}

/* -------------------------------------------------------------------------- */
/* public export                                                              */
/* -------------------------------------------------------------------------- */

export function buildSuspension() {
  return [buildFrontStruts(), buildFrontLinks(), buildRearLinks(), buildRearSprings()];
}
