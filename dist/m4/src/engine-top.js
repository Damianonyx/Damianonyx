import * as THREE from 'three';
import { M } from './materials.js';
import { seg, cyl, ring, box, plate, tube, mergeGeos, at, clamp, mesh } from './geo.js';
import { gear, bolt, boltRing, spring } from './elements.js';
import { FIRE } from './engine-core.js';

const DEG = Math.PI / 180;
const TWO_PI = Math.PI * 2;
const FOUR_PI = Math.PI * 4;
const INTAKE_PEAK = 470 * DEG;
const EXHAUST_PEAK = 250 * DEG;
const LIFT_MAX = 0.0095;
const OPEN_HALF = 125 * DEG;
const CAM_Y = 0.700;
const CAM_Z_IN = -0.052;
const CAM_Z_EX = 0.052;
const CAM_X_CENTER = 1.32;
const CHAIN_X = 1.045;
const BELT_X = 1.68;
const CRANK_PULLEY_R = 0.075;

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= TWO_PI;
  while (d < -Math.PI) d += TWO_PI;
  return d;
}

function lift(phi) {
  const a = Math.abs(phi);
  if (a >= OPEN_HALF) return 0;
  const t = 1 - a / OPEN_HALF;
  return LIFT_MAX * t * t * (3 - 2 * t);
}

function valveLift(crank, peak) {
  let d = crank - peak;
  d = ((d + TWO_PI) % FOUR_PI + FOUR_PI) % FOUR_PI - TWO_PI;
  return lift(d);
}

function ovalOutline(cx, cy, rx, ry, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TWO_PI;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}

function camLobeGeo(baseR, liftAmt, width, noseAngle) {
  const n = seg(48, 24);
  const pts = [];
  const half = 60 * DEG;
  for (let i = 0; i < n; i++) {
    const th = (i / n) * TWO_PI;
    let d = th - noseAngle;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    let r = baseR;
    if (Math.abs(d) < half) {
      const t = 1 - Math.abs(d) / half;
      r = baseR + liftAmt * t * t * (3 - 2 * t);
    }
    pts.push([r * Math.sin(th), r * Math.cos(th)]);
  }
  return plate(pts, width, { axis: 'x' });
}

function tangentPath(circles, order) {
  const n = order.length;
  const edges = [];
  for (let e = 0; e < n; e++) {
    const i = order[e], j = order[(e + 1) % n];
    const Ci = circles[i], Cj = circles[j];
    const dz = Cj.z - Ci.z, dy = Cj.y - Ci.y;
    const L = Math.hypot(dz, dy);
    const a = Math.atan2(dy, dz);
    const cosAlpha = clamp((Ci.r - Cj.r) / L, -1, 1);
    const alpha = Math.acos(cosAlpha);
    const rightAngle = a - Math.PI / 2;
    const cand1 = a + alpha, cand2 = a - alpha;
    const nAngle = Math.abs(angleDiff(cand1, rightAngle)) < Math.abs(angleDiff(cand2, rightAngle)) ? cand1 : cand2;
    const nz = Math.cos(nAngle), ny = Math.sin(nAngle);
    const Pi = { z: Ci.z + Ci.r * nz, y: Ci.y + Ci.r * ny };
    const Pj = { z: Cj.z + Cj.r * nz, y: Cj.y + Cj.r * ny };
    edges.push({ Pi, Pj });
  }
  const pts = [];
  for (let e = 0; e < n; e++) {
    const i = order[e];
    const prevEdge = edges[(e - 1 + n) % n];
    const nextEdge = edges[e];
    const Ci = circles[i];
    const Pin = prevEdge.Pj;
    const Pout = nextEdge.Pi;
    const aIn = Math.atan2(Pin.y - Ci.y, Pin.z - Ci.z);
    const aOut = Math.atan2(Pout.y - Ci.y, Pout.z - Ci.z);
    let dA = aOut - aIn;
    while (dA < 0) dA += TWO_PI;
    const arcSegs = Math.max(4, Math.ceil(dA / (5 * DEG)));
    for (let s = 1; s <= arcSegs; s++) {
      const a = aIn + dA * (s / arcSegs);
      pts.push({ z: Ci.z + Ci.r * Math.cos(a), y: Ci.y + Ci.r * Math.sin(a) });
    }
    const nextPin = nextEdge.Pj;
    const lineSegs = Math.max(2, Math.ceil(Math.hypot(nextPin.z - Pout.z, nextPin.y - Pout.y) / 0.004));
    for (let s = 1; s <= lineSegs; s++) {
      const t = s / lineSegs;
      pts.push({ z: Pout.z + (nextPin.z - Pout.z) * t, y: Pout.y + (nextPin.y - Pout.y) * t });
    }
  }
  return pts;
}

function makePathSampler(pts) {
  const n = pts.length;
  const cum = [0];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    cum.push(cum[i] + Math.hypot(b.z - a.z, b.y - a.y));
  }
  const total = cum[n];
  const N = 1024;
  const table = new Array(N);
  let segIdx = 0;
  for (let k = 0; k < N; k++) {
    const s = (k / N) * total;
    while (segIdx < n - 1 && cum[segIdx + 1] < s) segIdx++;
    const a = pts[segIdx], b = pts[(segIdx + 1) % n];
    const segLen = cum[segIdx + 1] - cum[segIdx];
    const t = segLen > 1e-9 ? (s - cum[segIdx]) / segLen : 0;
    const z = a.z + (b.z - a.z) * t;
    const y = a.y + (b.y - a.y) * t;
    let tz = b.z - a.z, ty = b.y - a.y;
    const L = Math.hypot(tz, ty) || 1;
    tz /= L; ty /= L;
    table[k] = { z, y, tz, ty };
  }
  return {
    total,
    sample(s) {
      s = ((s % total) + total) % total;
      const k = Math.floor((s / total) * N) % N;
      return table[k];
    }
  };
}

function convexHullIdx(circles) {
  const pts = circles.map((c, i) => ({ z: c.z, y: c.y, i }));
  pts.sort((a, b) => a.z - b.z || a.y - b.y);
  const cross = (o, a, b) => (a.z - o.z) * (b.y - o.y) - (a.y - o.y) * (b.z - o.z);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper).map(p => p.i);
}

class PartBuilder {
  constructor() { this.buckets = new Map(); }
  add(mat, geo) {
    if (!geo) return;
    let arr = this.buckets.get(mat);
    if (!arr) { arr = []; this.buckets.set(mat, arr); }
    arr.push(geo);
  }
  addAt(mat, geo, t) { this.add(mat, at(geo, t)); }
  build(name) {
    const g = new THREE.Group();
    g.name = name;
    for (const [mat, list] of this.buckets) {
      const merged = mergeGeos(list);
      const m = mesh(merged, mat, name + '-' + (mat.name || 'mat'));
      g.add(m);
    }
    return g;
  }
}

function buildCylinderHead() {
  const B = new PartBuilder();
  const X0 = 1.02, X1 = 1.62;
  const Y0 = 0.556, Y1 = 0.684;
  const Z = 0.115;
  const xc = (k) => 1.56 - 0.091 * k;

  const deckOutline = [[X0, -Z], [X1, -Z], [X1, Z], [X0, Z]];
  const holes = [];
  for (let k = 0; k < 6; k++) {
    const cx = xc(k);
    holes.push([[cx - 0.040, -0.042], [cx + 0.040, -0.042], [cx + 0.040, 0.042], [cx - 0.040, 0.042]]);
  }
  const deckGeo = plate(deckOutline, 0.004, { axis: 'y', holes, bevel: 0.0008 });
  B.addAt(M.castAlu, deckGeo, { y: Y0 + 0.002 });

  const slabGeo = plate(deckOutline, 0.040, { axis: 'y', holes, bevel: 0.001 });
  B.addAt(M.castAlu, slabGeo, { y: 0.580 });

  const sideOutline = [[X0, 0.600], [X1, 0.600], [X1, 0.684], [X0, 0.684]];
  const exHoles = [], inHoles = [];
  for (let k = 0; k < 6; k++) {
    const cx = xc(k);
    exHoles.push(ovalOutline(cx, 0.640, 0.032, 0.018, 20));
    inHoles.push(ovalOutline(cx, 0.640, 0.038, 0.022, 20));
  }
  const sideExGeo = plate(sideOutline, 0.080, { axis: 'z', holes: exHoles, bevel: 0.001 });
  B.addAt(M.castAlu, sideExGeo, { z: 0.075 });
  const sideInGeo = plate(sideOutline, 0.080, { axis: 'z', holes: inHoles, bevel: 0.001 });
  B.addAt(M.castAlu, sideInGeo, { z: -0.075 });

  for (let k = 0; k < 6; k++) {
    const cx = xc(k);
    const exTube = plate(ovalOutline(cx, 0.640, 0.034, 0.020, 20), 0.080, { axis: 'z', holes: [ovalOutline(cx, 0.640, 0.030, 0.016, 20)], bevel: 0.0005 });
    B.addAt(M.castIron, exTube, { z: 0.075 });
    const exFlange = plate(ovalOutline(cx, 0.640, 0.040, 0.026, 20), 0.004, { axis: 'z', holes: [ovalOutline(cx, 0.640, 0.032, 0.018, 20)], bevel: 0.0005 });
    B.addAt(M.machinedAlu, exFlange, { z: 0.117 });
    const inTube = plate(ovalOutline(cx, 0.640, 0.040, 0.024, 20), 0.080, { axis: 'z', holes: [ovalOutline(cx, 0.640, 0.036, 0.020, 20)], bevel: 0.0005 });
    B.addAt(M.castIron, inTube, { z: -0.075 });
    const inFlange = plate(ovalOutline(cx, 0.640, 0.046, 0.030, 20), 0.004, { axis: 'z', holes: [ovalOutline(cx, 0.640, 0.038, 0.022, 20)], bevel: 0.0005 });
    B.addAt(M.machinedAlu, inFlange, { z: -0.117 });
    for (const [dx, dy] of [[0.042, 0], [-0.042, 0], [0, 0.028], [0, -0.028]]) {
      const bx = cx + dx, by = 0.640 + dy;
      B.addAt(M.zinc, at(bolt(0.003, 0.006), { rx: Math.PI / 2 }), { x: bx, y: by, z: 0.121 });
      B.addAt(M.zinc, at(bolt(0.003, 0.006), { rx: -Math.PI / 2 }), { x: bx, y: by, z: -0.121 });
    }
  }

  for (let k = 0; k < 6; k++) {
    const cx = xc(k);
    B.addAt(M.darkSteel, box(0.078, 0.024, 0.082, 0.002, 2), { x: cx, y: 0.578, z: 0 });
    for (const dx of [-0.019, 0.019]) {
      for (const dz of [-0.026, 0.026]) {
        B.addAt(M.machinedAlu, ring(0.006, 0.010, 0.002, { axis: 'y', segs: 16 }), { x: cx + dx, y: 0.565, z: dz });
      }
    }
    B.addAt(M.darkSteel, cyl(0.006, 0.004, { axis: 'y', segs: 12 }), { x: cx, y: 0.564, z: 0 });
  }

  for (const zCam of [CAM_Z_IN, CAM_Z_EX]) {
    for (const dz of [-0.016, 0.016]) {
      B.addAt(M.castAlu, box(0.60, 0.036, 0.010, 0.002, 2), { x: CAM_X_CENTER, y: 0.702, z: zCam + dz });
    }
    for (let i = 0; i < 7; i++) {
      const xCap = 1.06 + i * 0.09;
      B.addAt(M.castAlu, box(0.014, 0.009, 0.032, 0.0015, 2), { x: xCap, y: 0.7155, z: zCam });
      for (const dx of [-0.008, 0.008]) {
        B.addAt(M.zinc, bolt(0.003, 0.006), { x: xCap + dx, y: 0.720, z: zCam });
      }
    }
  }

  B.addAt(M.castAlu, box(0.040, 0.450, 0.180, 0.012, 3), { x: 1.020, y: 0.525, z: 0 });
  B.addAt(M.castAlu, box(0.020, 0.128, 0.230, 0.004, 2), { x: 1.610, y: 0.620, z: 0 });
  B.addAt(M.castAlu, box(0.020, 0.128, 0.230, 0.004, 2), { x: 1.030, y: 0.620, z: 0 });

  for (let i = 0; i < 5; i++) {
    const x = 1.08 + i * 0.11;
    B.addAt(M.castAlu, box(0.008, 0.080, 0.006, 0.001, 1), { x, y: 0.640, z: 0.112 });
    B.addAt(M.castAlu, box(0.008, 0.080, 0.006, 0.001, 1), { x, y: 0.640, z: -0.112 });
  }

  const group = B.build('cylinder-head');
  return {
    id: 'cylinder-head',
    pieces: [{ group, side: 0 }],
    anchor: new THREE.Vector3(1.30, 0.640, 0.121)
  };
}

function buildValveGeo(headR, stemR) {
  const parts = [];
  parts.push(at(cyl(headR, 0.008, { axis: 'y', segs: 24, bevel: 0.0015 }), { y: 0.004 }));
  parts.push(at(cyl(stemR, 0.100, { axis: 'y', segs: 12 }), { y: 0.058 }));
  parts.push(at(cyl(0.006, 0.012, { axis: 'y', segs: 16 }), { y: 0.114 }));
  return mergeGeos(parts);
}

function buildChainLinkGeo() {
  const parts = [];
  parts.push(at(box(0.0025, 0.007, 0.011, 0.0005, 1), { x: 0.0035 }));
  parts.push(at(box(0.0025, 0.007, 0.011, 0.0005, 1), { x: -0.0035 }));
  parts.push(cyl(0.0035, 0.009, { axis: 'x', segs: 12 }));
  parts.push(cyl(0.0015, 0.011, { axis: 'x', segs: 8 }));
  return mergeGeos(parts);
}

function buildCamshaft(isIntake) {
  const zCam = isIntake ? CAM_Z_IN : CAM_Z_EX;
  const group = new THREE.Group();
  group.name = isIntake ? 'camshaft-intake' : 'camshaft-exhaust';
  group.position.set(CAM_X_CENTER, CAM_Y, zCam);

  const geos = [];
  geos.push(cyl(0.011, 0.60, { axis: 'x', segs: 24 }));
  for (let i = 0; i < 7; i++) {
    const x = 1.06 + i * 0.09 - CAM_X_CENTER;
    geos.push(at(cyl(0.013, 0.014, { axis: 'x', segs: 20 }), { x }));
  }
  const peakOffset = isIntake ? INTAKE_PEAK : EXHAUST_PEAK;
  for (let k = 0; k < 6; k++) {
    const xc = 1.56 - 0.091 * k;
    const peak = ((FIRE[k] + peakOffset) % FOUR_PI + FOUR_PI) % FOUR_PI;
    const alpha = Math.PI + peak / 2;
    for (const dx of [-0.019, 0.019]) {
      const lx = xc + dx - CAM_X_CENTER;
      geos.push(at(camLobeGeo(0.0155, 0.0095, 0.013, alpha), { x: lx }));
    }
  }
  const sprocket = gear({ teeth: 20, module: 0.0044, width: 0.012, bore: 0.012 });
  geos.push(at(sprocket, { x: -0.275 }));
  const shaftGeo = mergeGeos(geos);
  const shaftMesh = mesh(shaftGeo, M.polishedSteel, group.name + '-shaft');
  group.add(shaftMesh);

  const coverGeo = at(cyl(0.045, 0.018, { axis: 'x', segs: 32 }), { x: -0.285 });
  const coverMesh = mesh(coverGeo, M.castAlu, group.name + '-phaser');
  group.add(coverMesh);

  const boltGeo = at(boltRing(5, 0.035, bolt(0.004, 0.006), { axis: 'x' }), { x: -0.294 });
  const boltMesh = mesh(boltGeo, M.zinc, group.name + '-phaser-bolts');
  group.add(boltMesh);

  return group;
}

function buildValvetrain() {
  const group = new THREE.Group();
  group.name = 'valvetrain';
  const B = new PartBuilder();

  const chainCircles = [
    { z: 0, y: 0.33, r: 0.022 },
    { z: CAM_Z_IN, y: CAM_Y, r: 0.044 },
    { z: CAM_Z_EX, y: CAM_Y, r: 0.044 }
  ];
  const chainOrder = [0, 2, 1];
  const chainPts = tangentPath(chainCircles, chainOrder);
  const chainSampler = makePathSampler(chainPts);

  for (const dx of [-0.010, 0.010]) {
    const pts3 = chainPts.map(p => new THREE.Vector3(CHAIN_X + dx, p.y, p.z));
    const railGeo = tube(pts3, 0.004, { closed: true, segs: seg(200, 100), radial: 6 });
    B.add(M.satinBlack, railGeo);
  }
  group.add(B.build('valvetrain-static'));

  const camIn = buildCamshaft(true);
  const camEx = buildCamshaft(false);
  group.add(camIn, camEx);

  const valves = [];
  for (let k = 0; k < 6; k++) {
    const xc = 1.56 - 0.091 * k;
    const peakIn = ((FIRE[k] + INTAKE_PEAK) % FOUR_PI + FOUR_PI) % FOUR_PI;
    const peakEx = ((FIRE[k] + EXHAUST_PEAK) % FOUR_PI + FOUR_PI) % FOUR_PI;
    for (const dx of [-0.019, 0.019]) {
      valves.push({ x: xc + dx, z: -0.026, theta: -11 * DEG, intake: true, peak: peakIn });
      valves.push({ x: xc + dx, z: 0.026, theta: 11 * DEG, intake: false, peak: peakEx });
    }
  }
  for (let i = 0; i < valves.length; i++) valves[i].idx = i;

  const intakeValves = valves.filter(v => v.intake);
  const exhaustValves = valves.filter(v => !v.intake);
  const intakeMesh = new THREE.InstancedMesh(buildValveGeo(0.0165, 0.003), M.polishedSteel, intakeValves.length);
  const exhaustMesh = new THREE.InstancedMesh(buildValveGeo(0.014, 0.003), M.polishedSteel, exhaustValves.length);
  const retainerGeo = ring(0.0035, 0.010, 0.004, { axis: 'y', segs: 20 });
  const retainerMesh = new THREE.InstancedMesh(retainerGeo, M.steel, valves.length);
  const springGeo = spring(0.009, 0.0015, 5, { segs: seg(120, 60), radial: 6, flat: 0.75 });
  springGeo.userData.setHeight(0.055);
  const springMesh = new THREE.InstancedMesh(springGeo, M.darkSteel, valves.length);
  for (const m of [intakeMesh, exhaustMesh, retainerMesh, springMesh]) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.name = m === intakeMesh ? 'intake-valves' : m === exhaustMesh ? 'exhaust-valves' : m === retainerMesh ? 'valve-retainers' : 'valve-springs';
    group.add(m);
  }

  const one = new THREE.Vector3(1, 1, 1);
  const L_B = 0.045, L_R = 0.100, H0 = 0.055;
  for (const v of valves) {
    v.Phead = new THREE.Vector3(v.x, 0.566, v.z);
    v.A = new THREE.Vector3(0, Math.cos(v.theta), Math.sin(v.theta));
    v.quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(v.theta, 0, 0));
  }

  const linkGeo = buildChainLinkGeo();
  const chainMesh = new THREE.InstancedMesh(linkGeo, M.darkSteel, 90);
  chainMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  chainMesh.name = 'timing-chain';
  group.add(chainMesh);

  const chainSpacing = chainSampler.total / 90;
  // Running chain phase: S.crank wraps from 4*pi to 0; unwrap it so the chain never jumps.
  let phase = 0;
  let last = null;
  const tmpM = new THREE.Matrix4();
  const tmpP = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const tmpX = new THREE.Vector3(), tmpY = new THREE.Vector3(), tmpZ = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();

  function update(S, dt) {
    camIn.rotation.x = -S.crank / 2;
    camEx.rotation.x = -S.crank / 2;

    // Unwrap the crank angle across the 4*pi wrap so the chain phase stays continuous.
    if (last === null) last = S.crank;
    let d = S.crank - last;
    if (d < -2 * Math.PI) d += 4 * Math.PI;
    last = S.crank;
    phase += d;

    let ii = 0, jj = 0;
    for (const v of valves) {
      const lv = valveLift(S.crank, v.peak);
      tmpP.copy(v.Phead).addScaledVector(v.A, -lv);
      tmpM.compose(tmpP, v.quat, one);
      if (v.intake) intakeMesh.setMatrixAt(ii++, tmpM);
      else exhaustMesh.setMatrixAt(jj++, tmpM);

      tmpP.copy(v.Phead).addScaledVector(v.A, L_R - lv);
      tmpM.compose(tmpP, v.quat, one);
      retainerMesh.setMatrixAt(v.idx, tmpM);

      tmpP.copy(v.Phead).addScaledVector(v.A, L_B);
      tmpScale.set(1, (H0 - lv) / H0, 1);
      tmpM.compose(tmpP, v.quat, tmpScale);
      springMesh.setMatrixAt(v.idx, tmpM);
    }
    intakeMesh.instanceMatrix.needsUpdate = true;
    exhaustMesh.instanceMatrix.needsUpdate = true;
    retainerMesh.instanceMatrix.needsUpdate = true;
    springMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < 90; i++) {
      const s = i * chainSpacing - 0.022 * phase;
      const p = chainSampler.sample(s);
      tmpPos.set(CHAIN_X, p.y, p.z);
      tmpZ.set(0, p.ty, p.tz);
      tmpX.set(1, 0, 0);
      tmpY.crossVectors(tmpZ, tmpX);
      tmpM.makeBasis(tmpX, tmpY, tmpZ);
      tmpM.setPosition(tmpPos);
      chainMesh.setMatrixAt(i, tmpM);
    }
    chainMesh.instanceMatrix.needsUpdate = true;
  }

  return {
    id: 'valvetrain',
    pieces: [{ group, side: 0 }],
    anchor: new THREE.Vector3(1.60, CAM_Y, CAM_Z_IN),
    update
  };
}

function buildCamCover() {
  const B = new PartBuilder();
  const X0 = 1.02, X1 = 1.62;
  const Y0 = 0.684, Y1 = 0.755;
  const Z = 0.115;
  const xc = (k) => 1.56 - 0.091 * k;

  B.addAt(M.satinBlack, box(X1 - X0, Y1 - Y0, 2 * Z, 0.012, 3), { x: (X0 + X1) / 2, y: (Y0 + Y1) / 2, z: 0 });

  for (let i = 0; i < 5; i++) {
    const z = -0.08 + i * 0.04;
    B.addAt(M.satinBlack, box(X1 - X0 - 0.04, 0.008, 0.008, 0.002, 1), { x: (X0 + X1) / 2, y: Y1 + 0.004, z });
  }

  for (let i = 0; i < 6; i++) {
    const x = X0 + 0.05 + i * 0.10;
    for (const z of [-0.10, 0.10]) {
      B.addAt(M.zinc, bolt(0.004, 0.008), { x, y: Y1, z });
    }
  }

  for (let k = 0; k < 6; k++) {
    const x = xc(k);
    B.addAt(M.softBlack, cyl(0.018, 0.035, { axis: 'y', segs: 20, bevel: 0.002 }), { x, y: Y1 + 0.0175, z: 0 });
    B.addAt(M.plasticGrey, box(0.020, 0.012, 0.016, 0.002, 1), { x, y: Y1 + 0.030, z: -0.020 });
    const wirePts = [new THREE.Vector3(x, Y1 + 0.030, -0.028), new THREE.Vector3(x, Y1 + 0.035, -0.060), new THREE.Vector3(x, Y1 + 0.030, -0.080)];
    B.add(M.wire, tube(wirePts, 0.003, { segs: 12, radial: 6 }));
  }
  const loomPts = [];
  for (let k = 0; k < 6; k++) loomPts.push(new THREE.Vector3(xc(k), Y1 + 0.030, -0.080));
  B.add(M.wire, tube(loomPts, 0.006, { segs: 40, radial: 8 }));

  const railY = 0.620, railZ = -0.105;
  B.addAt(M.steel, cyl(0.008, 0.60, { axis: 'x', segs: 16 }), { x: (X0 + X1) / 2, y: railY, z: railZ });
  for (let k = 0; k < 6; k++) {
    const x = xc(k);
    B.addAt(M.steel, cyl(0.006, 0.080, { axis: 'y', segs: 12 }), { x, y: 0.640, z: -0.090 });
    const linePts = [new THREE.Vector3(x, 0.680, -0.090), new THREE.Vector3(x, 0.660, -0.100), new THREE.Vector3(x, railY, railZ)];
    B.add(M.steel, tube(linePts, 0.003, { segs: 12, radial: 6 }));
  }

  B.addAt(M.softBlack, cyl(0.025, 0.020, { axis: 'y', segs: 24, bevel: 0.003 }), { x: 1.10, y: Y1 + 0.010, z: 0.06 });
  B.addAt(M.plasticGrey, ring(0.020, 0.026, 0.006, { axis: 'y', segs: 24 }), { x: 1.10, y: Y1 + 0.020, z: 0.06 });

  const EC_Y0 = 0.755, EC_Y1 = 0.80;
  B.addAt(M.satinBlack, box(0.54, EC_Y1 - EC_Y0, 0.20, 0.020, 4), { x: 1.32, y: (EC_Y0 + EC_Y1) / 2, z: 0 });
  B.addAt(M.carbon, box(0.40, 0.004, 0.12, 0.008, 2), { x: 1.32, y: EC_Y1 + 0.002, z: 0 });
  for (let i = 0; i < 4; i++) {
    B.addAt(M.glossBlack, box(0.06, 0.004, 0.008, 0.001, 1), { x: 1.18 + i * 0.09, y: EC_Y1 + 0.006, z: -0.04 });
  }
  B.addAt(M.caliperBlue, box(0.030, 0.003, 0.006, 0.0005, 1), { x: 1.46, y: EC_Y1 + 0.006, z: 0.04 });
  B.addAt(M.springBlue, box(0.030, 0.003, 0.006, 0.0005, 1), { x: 1.49, y: EC_Y1 + 0.006, z: 0.04 });
  B.addAt(M.red, box(0.030, 0.003, 0.006, 0.0005, 1), { x: 1.52, y: EC_Y1 + 0.006, z: 0.04 });

  const group = B.build('cam-cover');
  return {
    id: 'cam-cover',
    pieces: [{ group, side: 0 }],
    anchor: new THREE.Vector3(1.32, 0.80, 0)
  };
}

function buildAccessories() {
  const group = new THREE.Group();
  group.name = 'accessories';
  const B = new PartBuilder();

  const pulleys = [
    { name: 'crank', y: 0.33, z: 0, r: 0.075, ratio: 1, x: BELT_X },
    { name: 'alternator', y: 0.47, z: -0.155, r: 0.028, ratio: 0.075 / 0.028, x: BELT_X },
    { name: 'compressor', y: 0.32, z: -0.165, r: 0.045, ratio: 0.075 / 0.045, x: BELT_X },
    { name: 'tensioner', y: 0.42, z: -0.075, r: 0.030, ratio: 0.075 / 0.030, x: BELT_X },
    { name: 'pump', y: 0.36, z: 0.15, r: 0.040, ratio: 0.075 / 0.040, x: BELT_X }
  ];
  const beltCircles = pulleys.map(p => ({ z: p.z, y: p.y, r: p.r }));
  const beltOrder = convexHullIdx(beltCircles);
  const beltPts = tangentPath(beltCircles, beltOrder);
  const beltSampler = makePathSampler(beltPts);

  const beltPts3 = beltPts.map(p => new THREE.Vector3(BELT_X, p.y, p.z));
  const beltGeo = tube(beltPts3, 0.005, { closed: true, segs: seg(300, 150), radial: 8 });
  B.add(M.rubber, beltGeo);

  const pulleyGroups = [];
  for (const p of pulleys) {
    const g = new THREE.Group();
    g.name = 'pulley-' + p.name;
    g.position.set(p.x, p.y, p.z);
    const geo = mergeGeos([
      cyl(p.r, 0.020, { axis: 'x', segs: 32, bevel: 0.002 }),
      at(cyl(0.012, 0.030, { axis: 'x', segs: 16 }), {})
    ]);
    const m = mesh(geo, M.darkSteel, g.name + '-mesh');
    g.add(m);
    group.add(g);
    pulleyGroups.push({ group: g, ratio: p.ratio });
  }

  const ribGeo = box(0.008, 0.002, 0.012, 0.0005, 1);
  const ribMesh = new THREE.InstancedMesh(ribGeo, M.rubber, 60);
  ribMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  ribMesh.name = 'belt-ribs';
  group.add(ribMesh);

  const altY = 0.47, altZ = -0.155, altX = 1.615;
  B.addAt(M.copper, cyl(0.050, 0.120, { axis: 'x', segs: 24 }), { x: altX, y: altY, z: altZ });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TWO_PI;
    const fin = at(at(box(0.130, 0.012, 0.004, 0.001, 1), { y: 0.060 }), { rx: a, x: altX, y: altY, z: altZ });
    B.add(M.castAlu, fin);
  }
  B.addAt(M.castAlu, cyl(0.065, 0.010, { axis: 'x', segs: 24 }), { x: altX - 0.065, y: altY, z: altZ });
  B.addAt(M.castAlu, cyl(0.065, 0.010, { axis: 'x', segs: 24 }), { x: altX + 0.065, y: altY, z: altZ });

  const cmpY = 0.32, cmpZ = -0.165, cmpX = 1.630;
  B.addAt(M.castAlu, cyl(0.055, 0.100, { axis: 'x', segs: 24, bevel: 0.004 }), { x: cmpX, y: cmpY, z: cmpZ });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TWO_PI;
    const rib = at(at(box(0.100, 0.010, 0.004, 0.001, 1), { y: 0.056 }), { rx: a, x: cmpX, y: cmpY, z: cmpZ });
    B.add(M.castAlu, rib);
  }

  const pumpY = 0.36, pumpZ = 0.15, pumpX = 1.640;
  B.addAt(M.castAlu, cyl(0.045, 0.080, { axis: 'x', segs: 24, bevel: 0.003 }), { x: pumpX, y: pumpY, z: pumpZ });

  B.addAt(M.blackSteel, box(0.020, 0.060, 0.040, 0.004, 2), { x: 1.660, y: 0.400, z: -0.060 });
  B.addAt(M.blackSteel, box(0.060, 0.020, 0.020, 0.003, 1), { x: 1.640, y: 0.420, z: -0.075 });

  B.addAt(M.castAlu, cyl(0.020, 0.040, { axis: 'y', segs: 16 }), { x: 1.600, y: 0.410, z: 0.100 });
  const hosePts = [new THREE.Vector3(1.600, 0.430, 0.100), new THREE.Vector3(1.640, 0.420, 0.120), new THREE.Vector3(1.680, 0.390, 0.130)];
  B.add(M.rubber, tube(hosePts, 0.012, { segs: 24, radial: 8 }));
  B.addAt(M.steel, ring(0.012, 0.015, 0.006, { axis: 'x', segs: 16 }), { x: 1.660, y: 0.415, z: 0.120 });

  B.addAt(M.blackSteel, box(0.020, 0.080, 0.030, 0.004, 2), { x: 1.600, y: 0.470, z: -0.100 });
  B.addAt(M.blackSteel, box(0.020, 0.060, 0.030, 0.004, 2), { x: 1.600, y: 0.320, z: -0.120 });

  group.add(B.build('accessories-static'));

  const ribSpacing = beltSampler.total / 60;
  const tmpM = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpX = new THREE.Vector3(), tmpY = new THREE.Vector3(), tmpZ = new THREE.Vector3();

  // Same unwrapping as the valvetrain: keep a continuous belt phase across the 4*pi wrap.
  let phase = 0;
  let last = null;

  function update(S, dt) {
    if (last === null) last = S.crank;
    let d = S.crank - last;
    if (d < -2 * Math.PI) d += 4 * Math.PI;
    last = S.crank;
    phase += d;

    for (const p of pulleyGroups) {
      p.group.rotation.x = -p.ratio * phase;
    }
    for (let i = 0; i < 60; i++) {
      const s = i * ribSpacing - CRANK_PULLEY_R * phase;
      const p = beltSampler.sample(s);
      tmpPos.set(BELT_X, p.y, p.z);
      tmpZ.set(0, p.ty, p.tz);
      tmpX.set(1, 0, 0);
      tmpY.crossVectors(tmpZ, tmpX);
      tmpPos.addScaledVector(tmpY, 0.006);
      tmpM.makeBasis(tmpX, tmpY, tmpZ);
      tmpM.setPosition(tmpPos);
      ribMesh.setMatrixAt(i, tmpM);
    }
    ribMesh.instanceMatrix.needsUpdate = true;
  }

  return {
    id: 'accessories',
    pieces: [{ group, side: 0 }],
    anchor: new THREE.Vector3(1.66, 0.47, -0.155),
    update
  };
}

export function buildEngineTop() {
  return [buildCylinderHead(), buildValvetrain(), buildCamCover(), buildAccessories()];
}
