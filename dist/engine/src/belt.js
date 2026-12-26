import * as THREE from 'three';
import { G, DEG, wrap } from './cycle.js';
import { toon, ink } from './materials.js';

const X0 = G.beltX - 0.25;          // -6.55, camera-side face
const X1 = G.beltX + 0.25;          // -6.05
const BELT_THICK = 0.09;

const WHEELS = [
  { key: 'crank',   z: 0,      y: 0,    r: 0.6,  type: 'sprocket', teeth: 19 },
  { key: 'idler',   z: -1.4,   y: 3.2,  r: 0.42, type: 'pulley' },
  { key: 'intake',  z: -1.495, y: 7.75, r: 1.2,  type: 'sprocket', teeth: 38 },
  { key: 'exhaust', z: 1.495,  y: 7.75, r: 1.2,  type: 'sprocket', teeth: 38 },
  { key: 'pump',    z: 1.4,    y: 2.6,  r: 0.45, type: 'pulley' },
];

// Outer tangent for clockwise travel: normal is left of the centre line.
function outerTangent(w1, w2) {
  const vz = w2.z - w1.z;
  const vy = w2.y - w1.y;
  const D = Math.hypot(vz, vy);
  const c = w1.r - w2.r;
  const t = Math.sqrt(Math.max(0, 1 - (c / D) * (c / D)));
  const vhz = vz / D, vhy = vy / D;
  const nz = (c / D) * vhz - t * vhy;
  const ny = (c / D) * vhy + t * vhz;
  return {
    p1: { z: w1.z + w1.r * nz, y: w1.y + w1.r * ny },
    p2: { z: w2.z + w2.r * nz, y: w2.y + w2.r * ny },
    n: { z: nz, y: ny },
    len: D * t,
  };
}

function buildPath() {
  const n = WHEELS.length;
  const segs = [];
  for (let i = 0; i < n; i++) segs.push(outerTangent(WHEELS[i], WHEELS[(i + 1) % n]));

  const raw = [];
  const straightStartIdx = new Array(n);
  const push = (z, y, nz, ny) => raw.push({ z, y, nz, ny });

  for (let i = 0; i < n; i++) {
    const seg = segs[i];
    straightStartIdx[i] = raw.length;
    const steps = Math.max(2, Math.ceil(seg.len / 0.08));
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      push(
        seg.p1.z + (seg.p2.z - seg.p1.z) * t,
        seg.p1.y + (seg.p2.y - seg.p1.y) * t,
        seg.n.z, seg.n.y
      );
    }

    // Arc on wheel i+1, clockwise from incoming to outgoing normal.
    const w = WHEELS[(i + 1) % n];
    const nIn = segs[i].n;
    const nOut = segs[(i + 1) % n].n;
    const aIn = Math.atan2(nIn.y, nIn.z);
    const aOut = Math.atan2(nOut.y, nOut.z);
    let delta = aIn - aOut;
    delta = ((delta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    if (delta > 1e-6) {
      const arcSteps = Math.max(2, Math.ceil(delta / (2 * Math.PI / 180)));
      for (let j = 0; j < arcSteps; j++) {
        const u = j / arcSteps;
        const a = aIn - u * delta;
        const nz = Math.cos(a), ny = Math.sin(a);
        push(w.z + w.r * nz, w.y + w.r * ny, nz, ny);
      }
    }
  }

  const M = raw.length;
  const cum = new Float32Array(M + 1);
  for (let k = 0; k < M; k++) {
    const a = raw[k], b = raw[(k + 1) % M];
    cum[k + 1] = cum[k] + Math.hypot(b.z - a.z, b.y - a.y);
  }
  const L = cum[M];

  // Uniform resampling for allocation-free at(s).
  const N = 2048;
  const posZ = new Float32Array(N), posY = new Float32Array(N);
  const nZ = new Float32Array(N), nY = new Float32Array(N);
  let j = 0;
  for (let i = 0; i < N; i++) {
    const s = (i / N) * L;
    while (j < M - 1 && cum[j + 1] < s) j++;
    const a = raw[j], b = raw[(j + 1) % M];
    const segLen = cum[j + 1] - cum[j];
    const f = segLen > 1e-9 ? (s - cum[j]) / segLen : 0;
    posZ[i] = a.z + (b.z - a.z) * f;
    posY[i] = a.y + (b.y - a.y) * f;
    nZ[i] = a.nz + (b.nz - a.nz) * f;
    nY[i] = a.ny + (b.ny - a.ny) * f;
  }

  const anchorS = cum[straightStartIdx[3]] + segs[3].len / 2;
  return { length: L, N, posZ, posY, nZ, nY, anchorS };
}

function buildBeltGeometry(path) {
  const N = path.N;
  const positions = [];
  const normals = [];
  const pushTri = (
    ax, ay, az, bx, by, bz, cx, cy, cz,
    nax, nay, naz, nbx, nby, nbz, ncx, ncy, ncz
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nax, nay, naz, nbx, nby, nbz, ncx, ncy, ncz);
  };

  for (let k = 0; k < N; k++) {
    const k1 = (k + 1) % N;
    const z = path.posZ[k], y = path.posY[k], nz = path.nZ[k], ny = path.nY[k];
    const z1 = path.posZ[k1], y1 = path.posY[k1], nz1 = path.nZ[k1], ny1 = path.nY[k1];

    const Ax = X0, Ay = y, Az = z;
    const Bx = X1, By = y, Bz = z;
    const A1x = X0, A1y = y1, A1z = z1;
    const B1x = X1, B1y = y1, B1z = z1;

    const Dx = X0, Dy = y + ny * BELT_THICK, Dz = z + nz * BELT_THICK;
    const Cx = X1, Cy = y + ny * BELT_THICK, Cz = z + nz * BELT_THICK;
    const D1x = X0, D1y = y1 + ny1 * BELT_THICK, D1z = z1 + nz1 * BELT_THICK;
    const C1x = X1, C1y = y1 + ny1 * BELT_THICK, C1z = z1 + nz1 * BELT_THICK;

    const inx = 0, iny = -ny, inz = -nz;
    const in1x = 0, in1y = -ny1, in1z = -nz1;
    const outx = 0, outy = ny, outz = nz;
    const out1x = 0, out1y = ny1, out1z = nz1;

    // inner face, normal -N
    pushTri(Ax, Ay, Az, Bx, By, Bz, B1x, B1y, B1z, inx, iny, inz, inx, iny, inz, in1x, in1y, in1z);
    pushTri(Ax, Ay, Az, B1x, B1y, B1z, A1x, A1y, A1z, inx, iny, inz, in1x, in1y, in1z, in1x, in1y, in1z);
    // outer face, normal +N
    pushTri(Dx, Dy, Dz, D1x, D1y, D1z, C1x, C1y, C1z, outx, outy, outz, out1x, out1y, out1z, out1x, out1y, out1z);
    pushTri(Dx, Dy, Dz, C1x, C1y, C1z, Cx, Cy, Cz, outx, outy, outz, out1x, out1y, out1z, outx, outy, outz);
    // side x0, normal -X
    pushTri(Ax, Ay, Az, A1x, A1y, A1z, D1x, D1y, D1z, -1, 0, 0, -1, 0, 0, -1, 0, 0);
    pushTri(Ax, Ay, Az, D1x, D1y, D1z, Dx, Dy, Dz, -1, 0, 0, -1, 0, 0, -1, 0, 0);
    // side x1, normal +X
    pushTri(Bx, By, Bz, Cx, Cy, Cz, C1x, C1y, C1z, 1, 0, 0, 1, 0, 0, 1, 0, 0);
    pushTri(Bx, By, Bz, C1x, C1y, C1z, B1x, B1y, B1z, 1, 0, 0, 1, 0, 0, 1, 0, 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.computeBoundingSphere();
  return geo;
}

function makeSprocketGeometry(teeth, r, withHoles) {
  const shape = new THREE.Shape();
  const n = teeth * 2;
  for (let i = 0; i < n; i++) {
    const a = (i * Math.PI) / teeth;
    const rad = i % 2 === 0 ? r - 0.01 : r - 0.07;
    const x = rad * Math.cos(a);
    const y = rad * Math.sin(a);
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();

  if (withHoles) {
    const holeR = r * 0.14;
    const centerR = r * 0.55;
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 + Math.PI / 2;
      const cx = centerR * Math.cos(a);
      const cy = centerR * Math.sin(a);
      const p = new THREE.Path();
      p.absarc(cx, cy, holeR, 0, Math.PI * 2, true);
      shape.holes.push(p);
    }
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.46,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(0, 0, -(bb.min.z + bb.max.z) / 2);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

function makePulleyGeometry(r) {
  const pts = [
    new THREE.Vector2(0, -0.23),
    new THREE.Vector2(r * 0.90, -0.23),
    new THREE.Vector2(r, -0.12),
    new THREE.Vector2(r, 0.12),
    new THREE.Vector2(r * 0.90, 0.23),
    new THREE.Vector2(0, 0.23),
  ];
  const geo = new THREE.LatheGeometry(pts, 48);
  geo.rotateZ(-Math.PI / 2);
  return geo;
}

function makeCylinderX(radius, depth, segments) {
  const geo = new THREE.CylinderGeometry(radius, radius, depth, segments);
  geo.rotateZ(-Math.PI / 2);
  return geo;
}

export function buildBelt() {
  const path = buildPath();
  const group = new THREE.Group();

  const matBelt = toon({ color: '#4a4e55' });
  const matMark = toon({ color: '#fdfdfb' });
  const matSprocket = toon({ color: '#dcdfe3' });
  const matPulley = toon({ color: '#e6e8ea' });
  const matHub = toon({ color: '#c7ccd1' });
  const matDot = toon({ color: '#c8321f' });

  const beltGeo = buildBeltGeometry(path);
  const beltMesh = new THREE.Mesh(beltGeo, matBelt);
  ink(beltMesh);
  group.add(beltMesh);

  const toothCount = Math.round(path.length / 0.2);
  const toothSpacing = path.length / toothCount;
  const toothGeo = new THREE.BoxGeometry(0.46, 0.10, 0.07);
  const teeth = new THREE.InstancedMesh(toothGeo, matBelt, toothCount);
  teeth.frustumCulled = false;
  teeth.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(teeth);

  const markGeo = new THREE.BoxGeometry(0.5, 0.12, 0.01);
  const marks = new THREE.InstancedMesh(markGeo, matMark, 6);
  marks.frustumCulled = false;
  marks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(marks);

  const wheelGroups = [];
  for (const w of WHEELS) {
    const wg = new THREE.Group();
    wg.position.set(G.beltX, w.y, w.z);

    if (w.type === 'sprocket') {
      const isCam = w.key === 'intake' || w.key === 'exhaust';
      const geo = makeSprocketGeometry(w.teeth, w.r, isCam);
      const mesh = new THREE.Mesh(geo, matSprocket);
      ink(mesh);
      wg.add(mesh);

      if (w.key === 'crank') {
        const flange = new THREE.Mesh(makeCylinderX(0.72, 0.08, 48), matSprocket);
        flange.position.x = -0.27;
        ink(flange);
        wg.add(flange);
        const bolt = new THREE.Mesh(makeCylinderX(0.09, 0.06, 6), matHub);
        bolt.position.x = -0.34;
        ink(bolt);
        wg.add(bolt);
      } else {
        const hub = new THREE.Mesh(makeCylinderX(0.30, 0.10, 32), matHub);
        hub.position.x = -0.28;
        ink(hub);
        wg.add(hub);
        const bolt = new THREE.Mesh(makeCylinderX(0.09, 0.06, 6), matHub);
        bolt.position.x = -0.36;
        ink(bolt);
        wg.add(bolt);
      }

      const dotX = w.key === 'crank' ? -0.32 : -0.24;
      const dot = new THREE.Mesh(makeCylinderX(0.06, 0.02, 16), matDot);
      dot.position.set(dotX, w.r * 0.82, 0);
      wg.add(dot);
    } else {
      const geo = makePulleyGeometry(w.r);
      const mesh = new THREE.Mesh(geo, matPulley);
      ink(mesh);
      wg.add(mesh);

      const hub = new THREE.Mesh(makeCylinderX(0.18, 0.08, 32), matHub);
      hub.position.x = -0.27;
      ink(hub);
      wg.add(hub);
      const bolt = new THREE.Mesh(makeCylinderX(0.09, 0.06, 6), matHub);
      bolt.position.x = -0.34;
      ink(bolt);
      wg.add(bolt);
    }

    group.add(wg);
    wheelGroups.push(wg);
  }

  function at(s, outPos, outNormal) {
    s = wrap(s, path.length);
    const u = (s / path.length) * path.N;
    const i0 = Math.floor(u) % path.N;
    const i1 = (i0 + 1) % path.N;
    const f = u - Math.floor(u);
    const z = path.posZ[i0] + (path.posZ[i1] - path.posZ[i0]) * f;
    const y = path.posY[i0] + (path.posY[i1] - path.posY[i0]) * f;
    let nz = path.nZ[i0] + (path.nZ[i1] - path.nZ[i0]) * f;
    let ny = path.nY[i0] + (path.nY[i1] - path.nY[i0]) * f;
    const inv = 1 / Math.hypot(nz, ny);
    nz *= inv; ny *= inv;
    outPos.set(G.beltX, y, z);
    outNormal.set(0, ny, nz);
  }

  const _pos = new THREE.Vector3();
  const _nrm = new THREE.Vector3();
  const _mat = new THREE.Matrix4();
  const _xAxis = new THREE.Vector3(1, 0, 0);
  const _yAxis = new THREE.Vector3();
  const _zAxis = new THREE.Vector3();

  const anchor = new THREE.Vector3();
  at(path.anchorS, anchor, _nrm);
  anchor.x = X0;
  anchor.y += _nrm.y * 0.045;
  anchor.z += _nrm.z * 0.045;

  function update(s) {
    const A = s.A;
    const travel = A * DEG * G.crankPulley;

    for (let i = 0; i < toothCount; i++) {
      const ss = wrap(i * toothSpacing + travel, path.length);
      at(ss, _pos, _nrm);
      _yAxis.set(0, -_nrm.z, _nrm.y);
      _zAxis.set(0, -_nrm.y, -_nrm.z);
      _mat.makeBasis(_xAxis, _yAxis, _zAxis);
      _pos.addScaledVector(_zAxis, 0.035);
      _mat.setPosition(_pos);
      teeth.setMatrixAt(i, _mat);
    }
    teeth.instanceMatrix.needsUpdate = true;

    const markSpacing = path.length / 6;
    for (let i = 0; i < 6; i++) {
      const ss = wrap(i * markSpacing + travel, path.length);
      at(ss, _pos, _nrm);
      _yAxis.set(0, -_nrm.z, _nrm.y);
      _zAxis.set(0, -_nrm.y, -_nrm.z);
      _mat.makeBasis(_xAxis, _yAxis, _zAxis);
      _pos.addScaledVector(_nrm, 0.095);
      _mat.setPosition(_pos);
      marks.setMatrixAt(i, _mat);
    }
    marks.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < wheelGroups.length; i++) {
      const w = WHEELS[i];
      let ang;
      if (w.key === 'crank') ang = A * DEG;
      else if (w.key === 'intake' || w.key === 'exhaust') ang = A * DEG / 2;
      else ang = A * DEG * 0.6 / w.r;
      wheelGroups[i].rotation.x = ang;
    }
  }

  return { group, update, anchors: { belt: anchor } };
}
