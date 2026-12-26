import * as THREE from 'three';
import { M } from './materials.js';
import { seg, lathe, plate, box, cyl, ring, tube, mergeGeos, at, mirrorZ, circle2, roundPoly, lerp } from './geo.js';
import { bolt, boltRing } from './elements.js';
import { glassPoint, railQ, edgeAtX } from './bodyshape.js';

/* ---------- small geometry helpers (all return indexed pos/normal/uv) ---------- */

// Closed upper-half annulus outline in the X-Y plane, used for wheel-house shells.
function semiAnnulusOutline(rIn, rOut, n, a0 = 0, a1 = Math.PI) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const th = a0 + (i / n) * (a1 - a0);
    pts.push([rOut * Math.cos(th), rOut * Math.sin(th)]);
  }
  for (let i = n; i >= 0; i--) {
    const th = a0 + (i / n) * (a1 - a0);
    pts.push([rIn * Math.cos(th), rIn * Math.sin(th)]);
  }
  return pts;
}

// Rounded-rectangle profile, CCW in (u,v).
function roundedRectProfile(w, h, r, n) {
  const a = w / 2, b = h / 2;
  r = Math.min(r, a * 0.95, b * 0.95);
  const pts = [];
  const push = (u, v) => pts.push([u, v]);
  const arc = (cx, cy, a0, a1, skip) => {
    for (let i = skip; i <= n; i++) {
      const th = a0 + (a1 - a0) * (i / n);
      push(cx + r * Math.cos(th), cy + r * Math.sin(th));
    }
  };
  push(-a + r, -b); push(a - r, -b);
  arc(a - r, -b + r, -Math.PI / 2, 0, 1);
  push(a, b - r);
  arc(a - r, b - r, 0, Math.PI / 2, 1);
  push(-a + r, b);
  arc(-a + r, b - r, Math.PI / 2, Math.PI, 1);
  push(-a, -b + r);
  arc(-a + r, -b + r, Math.PI, 3 * Math.PI / 2, 1);
  if (pts.length > 1) {
    const p = pts[pts.length - 1], q = pts[0];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-7) pts.pop();
  }
  return pts;
}

// Sweep a rounded-rectangle closed profile along a 3D path. Frame uses a fixed
// side vector (world Z) so the section stays upright on the side rails.
function sweepRoundedRect(path, w, h, r, { sideSign = 1, closedEnds = true } = {}) {
  const N = path.length;
  const profile = roundedRectProfile(w, h, r, seg(3, 2));
  const M = profile.length;
  const positions = new Float32Array(N * M * 3);
  const uvs = new Float32Array(N * M * 2);
  const indices = [];
  const S = new THREE.Vector3(0, 0, sideSign);
  const T = new THREE.Vector3(), U = new THREE.Vector3(), tmp = new THREE.Vector3();
  const frames = [];
  for (let i = 0; i < N; i++) {
    if (i === 0) T.subVectors(path[1], path[0]);
    else if (i === N - 1) T.subVectors(path[N - 1], path[N - 2]);
    else T.subVectors(path[i + 1], path[i - 1]);
    T.normalize();
    U.crossVectors(S, T).normalize();
    frames.push({ S: S.clone(), U: U.clone() });
  }
  for (let i = 0; i < N; i++) {
    const f = frames[i];
    for (let j = 0; j < M; j++) {
      tmp.copy(path[i])
        .addScaledVector(f.S, profile[j][0])
        .addScaledVector(f.U, profile[j][1]);
      const k = (i * M + j) * 3;
      positions[k] = tmp.x; positions[k + 1] = tmp.y; positions[k + 2] = tmp.z;
      const kk = (i * M + j) * 2;
      uvs[kk] = j / (M - 1); uvs[kk + 1] = i / (N - 1);
    }
  }
  for (let i = 0; i < N - 1; i++) {
    for (let j = 0; j < M; j++) {
      const j1 = (j + 1) % M;
      const A = i * M + j, B = i * M + j1, C = (i + 1) * M + j1, D = (i + 1) * M + j;
      indices.push(A, D, C, A, C, B);
    }
  }
  if (closedEnds) {
    for (let j = 1; j < M - 1; j++) indices.push(0, j, j + 1);
    const base = (N - 1) * M;
    for (let j = 1; j < M - 1; j++) indices.push(base, base + j + 1, base + j);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* ---------------------------------- floor ---------------------------------- */

function buildFloor() {
  const buckets = new Map();
  const put = (mat, geo) => {
    let a = buckets.get(mat);
    if (!a) { a = []; buckets.set(mat, a); }
    a.push(geo);
  };
  const putSide = (mat, geo) => { put(mat, geo); put(mat, mirrorZ(geo)); };

  /* floor panels, beads and seat cross members */
  const floorY = 0.20, floorT = 0.018;
  for (const side of [1, -1]) {
    const g = box(1.63, floorT, 0.515, 0.004);
    at(g, { x: 0.065, y: floorY - floorT / 2, z: side * 0.4225 });
    put('ecoat', g);
    for (const z of [0.28, 0.45, 0.62]) {
      const b = box(1.5, 0.012, 0.025, 0.004);
      at(b, { x: 0.065, y: floorY + 0.006, z: side * z });
      put('ecoat', b);
    }
    for (const x of [0.18, -0.28]) {
      const c = box(0.06, 0.07, 0.48, 0.006);
      at(c, { x, y: 0.165, z: side * 0.44 });
      put('ecoatDark', c);
    }
  }

  /* centre tunnel: side walls + roof with gear-selector opening */
  for (const side of [1, -1]) {
    const w = box(2.08, 0.277, 0.02, 0.004);
    at(w, { x: -0.11, y: 0.3385, z: side * 0.19 });
    put('ecoat', w);
  }
  const tunnelOutline = [[-1.15, -0.19], [0.93, -0.19], [0.93, 0.19], [-1.15, 0.19]];
  const gearHole = [[0.05, -0.06], [0.20, -0.06], [0.20, 0.06], [0.05, 0.06]];
  const roof = plate(tunnelOutline, 0.01, { axis: 'y', holes: [gearHole] });
  at(roof, { y: 0.477 });
  put('ecoat', roof);

  /* sills: closed box sections with drainage holes and jacking points */
  for (const side of [1, -1]) {
    const top = box(1.98, 0.02, 0.15, 0.004);
    at(top, { x: -0.04, y: 0.32, z: side * 0.755 });
    put('ecoat', top);
    const bot = box(1.98, 0.02, 0.15, 0.004);
    at(bot, { x: -0.04, y: 0.19, z: side * 0.755 });
    put('ecoat', bot);
    const inner = box(1.98, 0.15, 0.02, 0.004);
    at(inner, { x: -0.04, y: 0.255, z: side * 0.69 });
    put('ecoat', inner);
    const sillOutline = [[-1.03, 0.18], [0.95, 0.18], [0.95, 0.33], [-1.03, 0.33]];
    const holes = [
      circle2(0.6, 0.22, 0.015, 12),
      circle2(0.0, 0.22, 0.015, 12),
      circle2(-0.6, 0.22, 0.015, 12),
    ];
    const outer = plate(sillOutline, 0.02, { axis: 'z', holes });
    at(outer, { z: side * 0.82 });
    put('ecoat', outer);
    const jp = box(0.12, 0.08, 0.03, 0.006);
    at(jp, { x: 0.3, y: 0.25, z: side * 0.790 });
    put('ecoatDark', jp);
    const b = bolt(0.012, 0.016, { washer: true });
    at(b, { x: 0.3, y: 0.25, z: side * 0.790, rx: side * Math.PI / 2 });
    put('zinc', b);
  }

  /* bulkhead with tunnel cut-out, steering-column and hose holes */
  const bulkOutline = [[-0.70, 0.22], [0.70, 0.22], [0.70, 0.90], [-0.70, 0.90]];
  const tunnelCut = [[-0.19, 0.22], [0.19, 0.22], [0.19, 0.48], [-0.19, 0.48]];
  const steerHole = circle2(-0.36, 0.52, 0.04, 16);
  const hoseHole1 = circle2(0.30, 0.60, 0.02, 12);
  const hoseHole2 = circle2(0.45, 0.65, 0.015, 12);
  const bulk = plate(bulkOutline, 0.03, { axis: 'x', holes: [tunnelCut, steerHole, hoseHole1, hoseHole2] });
  at(bulk, { x: 0.90 });
  put('ecoat', bulk);
  for (const z of [-0.45, 0.45]) {
    const s = box(0.02, 0.55, 0.04, 0.006);
    at(s, { x: 0.915, y: 0.575, z });
    put('ecoat', s);
  }
  const cowl = box(0.10, 0.05, 1.40, 0.01);
  at(cowl, { x: 0.85, y: 0.905, z: 0 });
  put('ecoat', cowl);

  /* kick-up under rear seat, split either side of the tunnel */
  for (const side of [1, -1]) {
    const g = box(0.424, 0.02, 0.46, 0.004);
    at(g, { x: -0.925, y: 0.32, z: side * 0.42, rz: -0.601 });
    put('ecoat', g);
  }

  /* rear longitudinal rails over the axle */
  for (const side of [1, -1]) {
    const riser = box(0.06, 0.32, 0.08, 0.006);
    at(riser, { x: -1.08, y: 0.36, z: side * 0.44 });
    put('ecoat', riser);
    const rail = box(1.25, 0.04, 0.08, 0.006);
    at(rail, { x: -1.705, y: 0.54, z: side * 0.44 });
    put('ecoat', rail);
    const sw = box(1.1, 0.012, 0.02, 0.004);
    at(sw, { x: -1.705, y: 0.565, z: side * 0.44 });
    put('ecoatDark', sw);
  }

  /* boot floor with spare-wheel recess swages */
  const bootOutline = [[-2.30, -0.60], [-1.75, -0.60], [-1.75, 0.60], [-2.30, 0.60]];
  const boot = plate(bootOutline, 0.015, { axis: 'y' });
  at(boot, { y: 0.47 });
  put('ecoat', boot);
  const rx0 = -2.20, rx1 = -1.85, rz0 = -0.35, rz1 = 0.35, swy = 0.485;
  const sw1 = box(rx1 - rx0, 0.012, 0.02, 0.004);
  at(sw1, { x: (rx0 + rx1) / 2, y: swy, z: rz0 });
  put('ecoat', sw1);
  const sw2 = box(rx1 - rx0, 0.012, 0.02, 0.004);
  at(sw2, { x: (rx0 + rx1) / 2, y: swy, z: rz1 });
  put('ecoat', sw2);
  const sw3 = box(0.02, 0.012, rz1 - rz0, 0.004);
  at(sw3, { x: rx0, y: swy, z: 0 });
  put('ecoat', sw3);
  const sw4 = box(0.02, 0.012, rz1 - rz0, 0.004);
  at(sw4, { x: rx1, y: swy, z: 0 });
  put('ecoat', sw4);

  /* rear panel and rear seat-back frame */
  const rearPanelOutline = [[-0.60, 0.46], [0.60, 0.46], [0.60, 0.72], [-0.60, 0.72]];
  const rearPanel = plate(rearPanelOutline, 0.03, { axis: 'x' });
  at(rearPanel, { x: -2.28 });
  put('ecoat', rearPanel);
  for (const side of [1, -1]) {
    const frame = box(0.06, 0.37, 0.06, 0.008);
    at(frame, { x: -1.12, y: 0.715, z: side * 0.55 });
    put('ecoatDark', frame);
  }
  for (const y of [0.62, 0.82]) {
    const pts = [new THREE.Vector3(-1.12, y, -0.55), new THREE.Vector3(-1.12, y, 0.55)];
    put('ecoatDark', tube(pts, 0.02, { segs: seg(8, 4), radial: seg(8, 6) }));
  }

  /* rear wheel-house shells */
  const rearShellOutline = semiAnnulusOutline(0.381, 0.389, seg(24, 12));
  const rearShell = plate(rearShellOutline, 0.31, { axis: 'z' });
  at(rearShell, { x: -1.4285, y: 0.3395, z: 0.705 });
  putSide('ecoat', rearShell);
  const rearLinerOutline = semiAnnulusOutline(0.374, 0.379, seg(36, 18), -0.62, Math.PI + 0.62);
  const rearLiner = plate(rearLinerOutline, 0.35, { axis: 'z' });
  at(rearLiner, { x: -1.4285, y: 0.3395, z: 0.715 });
  putSide('softBlack', rearLiner);

  /* rear damper towers (kept inboard of |z| = 0.60) */
  for (const side of [1, -1]) {
    const prof = [[0.56, 0.048], [0.72, 0.042], [0.72, 0.030], [0.60, 0.030], [0.60, 0.036]];
    const tower = lathe(prof, { axis: 'y', segs: seg(24, 12), crease: 0.5, closed: true });
    at(tower, { x: -1.46, z: side * 0.55 });
    put('castAlu', tower);
    const boltGeo = bolt(0.009, 0.013, { washer: true });
    const ringGeo = boltRing(2, 0.036, boltGeo, { axis: 'y', offset: 0.72 });
    at(ringGeo, { x: -1.46, z: side * 0.55 });
    put('zinc', ringGeo);
  }

  /* front longitudinal rails with crush beads and tow eyes */
  for (const side of [1, -1]) {
    const rail = box(1.12, 0.12, 0.08, 0.008);
    at(rail, { x: 1.46, y: 0.48, z: side * 0.47 });
    put('ecoat', rail);
    for (const y of [0.45, 0.51]) {
      const b = box(1.0, 0.015, 0.01, 0.004);
      at(b, { x: 1.46, y, z: side * 0.515 });
      put('ecoatDark', b);
    }
    const te = box(0.08, 0.06, 0.04, 0.008);
    at(te, { x: 2.04, y: 0.48, z: side * 0.47 });
    put('machinedAlu', te);
    const pin = cyl(0.012, 0.05, { axis: 'z', segs: seg(12, 8) });
    at(pin, { x: 2.04, y: 0.48, z: side * 0.49 });
    put('zinc', pin);
  }

  /* cast-aluminium front strut towers */
  for (const side of [1, -1]) {
    const prof = [[0.54, 0.08], [0.80, 0.065], [0.80, 0.040], [0.62, 0.040], [0.62, 0.060], [0.54, 0.060]];
    const tower = lathe(prof, { axis: 'y', segs: seg(28, 14), crease: 0.5, closed: true });
    at(tower, { x: 1.405, z: side * 0.58 });
    put('castAlu', tower);
    const topRing = ring(0.040, 0.075, 0.012, { axis: 'y', segs: seg(24, 12) });
    at(topRing, { x: 1.405, y: 0.806, z: side * 0.58 });
    put('machinedAlu', topRing);
    const boltGeo = bolt(0.012, 0.018, { washer: true });
    const ringGeo = boltRing(3, 0.058, boltGeo, { axis: 'y', offset: 0.812, phase: Math.PI / 6 });
    at(ringGeo, { x: 1.405, z: side * 0.58 });
    put('zinc', ringGeo);
    for (const dz of [-0.03, 0.03]) {
      const pts = [
        new THREE.Vector3(1.405, 0.56, side * 0.58 + dz),
        new THREE.Vector3(1.405, 0.50, side * 0.52 + dz),
        new THREE.Vector3(1.405, 0.48, side * 0.47 + dz),
      ];
      put('castAlu', tube(pts, 0.012, { segs: seg(10, 6), radial: seg(8, 6) }));
    }
  }

  /* front wheel-house liners */
  const frontLinerOutline = semiAnnulusOutline(0.382, 0.388, seg(24, 12), -0.35, Math.PI + 0.45);
  const frontLiner = plate(frontLinerOutline, 0.33, { axis: 'z' });
  at(frontLiner, { x: 1.4285, y: 0.3375, z: 0.715 });
  putSide('softBlack', frontLiner);

  /* upper side rails */
  for (const side of [1, -1]) {
    const rail = box(0.505, 0.08, 0.06, 0.008);
    at(rail, { x: 1.1525, y: 0.82, z: side * 0.65 });
    put('ecoat', rail);
  }

  /* front bumper beam, crash boxes, rear bumper beam */
  {
    const pts = [];
    const n = seg(16, 8);
    for (let i = 0; i <= n; i++) {
      const z = -0.62 + 1.24 * i / n;
      const x = 2.08 + 0.03 * (1 - (z / 0.62) ** 2);
      pts.push(new THREE.Vector3(x, 0.47, z));
    }
    put('machinedAlu', tube(pts, 0.045, { segs: seg(24, 12), radial: seg(10, 6) }));
    for (const side of [1, -1]) {
      const cb = box(0.08, 0.10, 0.08, 0.006);
      at(cb, { x: 2.04, y: 0.47, z: side * 0.47 });
      put('castAlu', cb);
    }
  }
  {
    const pts = [];
    const n = seg(16, 8);
    for (let i = 0; i <= n; i++) {
      const z = -0.56 + 1.12 * i / n;
      const x = -2.33 - 0.03 * (1 - (z / 0.56) ** 2);
      pts.push(new THREE.Vector3(x, 0.52, z));
    }
    put('machinedAlu', tube(pts, 0.035, { segs: seg(24, 12), radial: seg(10, 6) }));
  }

  /* M strut braces and bulkhead-top transverse brace */
  for (const side of [1, -1]) {
    const pts = [new THREE.Vector3(1.405, 0.82, side * 0.58), new THREE.Vector3(0.90, 0.86, side * 0.65)];
    put('machinedAlu', tube(pts, 0.018, { segs: seg(8, 4), radial: seg(8, 6) }));
  }
  {
    const pts = [new THREE.Vector3(0.90, 0.86, -0.65), new THREE.Vector3(0.90, 0.86, 0.65)];
    put('machinedAlu', tube(pts, 0.018, { segs: seg(8, 4), radial: seg(8, 6) }));
  }

  const group = new THREE.Group();
  group.name = 'floor-assembly';
  for (const [matName, geos] of buckets) {
    const merged = mergeGeos(geos);
    const mesh = new THREE.Mesh(merged, M[matName]);
    mesh.name = 'floor-' + matName;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  const anchor = new THREE.Vector3(0.0, 0.255, 0.83);
  return { id: 'floor', pieces: [{ group, side: 0 }], anchor };
}

/* ------------------------------- safety cell ------------------------------- */

function buildSafetyCell() {
  const buckets = new Map();
  const put = (mat, geo) => {
    let a = buckets.get(mat);
    if (!a) { a = []; buckets.set(mat, a); }
    a.push(geo);
  };
  const putSide = (mat, geo) => { put(mat, geo); put(mat, mirrorZ(geo)); };
  const tmp = new THREE.Vector3();
  const innerPoint = (x, q) => {
    glassPoint(x, q, tmp);
    return new THREE.Vector3(tmp.x, tmp.y - 0.03, tmp.z * 0.95);
  };

  /* A-pillar + roof rail as one swept rounded-rect section */
  const N = seg(64, 32);
  const path = [];
  for (let i = 0; i < N; i++) {
    const x = lerp(0.80, -1.75, i / (N - 1));
    path.push(innerPoint(x, railQ(x)));
  }
  putSide('ecoatDark', sweepRoundedRect(path, 0.055, 0.035, 0.008, { sideSign: 1 }));

  /* header rail, roof bow, rear header */
  for (const x of [0.02, -0.45, -1.03]) {
    const q = railQ(x);
    const pts = [];
    const n = seg(16, 8);
    for (let i = 0; i <= n; i++) {
      const qq = q * i / n;
      glassPoint(x, qq, tmp);
      pts.push(new THREE.Vector3(tmp.x, tmp.y - 0.03, tmp.z * 0.95));
    }
    for (let i = n - 1; i >= 0; i--) {
      const p = pts[i];
      pts.push(new THREE.Vector3(p.x, p.y, -p.z));
    }
    put('ecoat', tube(pts, 0.022, { segs: seg(20, 10), radial: seg(8, 6) }));
  }

  /* B-pillars, widened at the sill */
  {
    const top = innerPoint(-0.50, railQ(-0.50));
    const roofY = top.y, roofZ = top.z;
    const sillY = 0.34, sillZ = 0.76;
    const outline = [
      [roofZ, roofY],
      [sillZ + 0.02, sillY],
      [sillZ - 0.06, sillY],
      [roofZ - 0.06, roofY],
    ];
    const rounded = roundPoly(outline, 0.01, 3);
    const g = plate(rounded, 0.06, { axis: 'x' });
    at(g, { x: -0.50 });
    put('ecoatDark', g);
    put('ecoatDark', mirrorZ(g));
  }

  /* C-pillar panels */
  for (const side of [1, -1]) {
    const pts = [];
    const n = seg(12, 6);
    for (let i = 0; i <= n; i++) {
      const x = lerp(-1.03, -1.75, i / n);
      glassPoint(x, railQ(x), tmp);
      pts.push(new THREE.Vector3(tmp.x, tmp.y - 0.03, side * tmp.z * 0.95));
    }
    put('ecoat', tube(pts, 0.04, { segs: seg(16, 8), radial: seg(8, 6) }));
  }

  /* rear parcel shelf with speaker openings and seat-back brace */
  const shelfOutline = [[-1.72, -0.60], [-1.15, -0.60], [-1.15, 0.60], [-1.72, 0.60]];
  const speakerHoles = [circle2(-1.45, 0.35, 0.12, 16), circle2(-1.45, -0.35, 0.12, 16)];
  const shelf = plate(shelfOutline, 0.03, { axis: 'y', holes: speakerHoles });
  at(shelf, { y: 0.93 });
  put('ecoat', shelf);
  {
    const pts = [new THREE.Vector3(-1.12, 0.90, -0.55), new THREE.Vector3(-1.12, 0.90, 0.55)];
    put('ecoatDark', tube(pts, 0.02, { segs: seg(8, 4), radial: seg(8, 6) }));
  }

  /* belt-line rails from B- to C-pillar */
  for (const side of [1, -1]) {
    const pts = [];
    const n = seg(16, 8);
    for (let i = 0; i <= n; i++) {
      const x = lerp(-0.50, -1.75, i / n);
      const e = edgeAtX(x);
      pts.push(new THREE.Vector3(x, e.y - 0.03, side * e.z * 0.95));
    }
    put('ecoat', tube(pts, 0.025, { segs: seg(16, 8), radial: seg(8, 6) }));
  }

  const group = new THREE.Group();
  group.name = 'safety-cell-assembly';
  for (const [matName, geos] of buckets) {
    const merged = mergeGeos(geos);
    const mesh = new THREE.Mesh(merged, M[matName]);
    mesh.name = 'safety-' + matName;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  const anchor = glassPoint(-0.3, railQ(-0.3), new THREE.Vector3());
  return { id: 'safety-cell', pieces: [{ group, side: 0 }], anchor };
}

export function buildChassis() {
  return [buildFloor(), buildSafetyCell()];
}
