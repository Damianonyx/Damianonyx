import * as THREE from 'three';
import { cyl, box, lathe, merge, loft } from './geom.js';
import { toon, ink, INK } from './materials.js';

export function buildGear() {
  const group = new THREE.Group();
  const contact = {
    main: { x: -1.60, y: -3.85 },
    nose: { x: 11.40, y: -3.85 },
  };

  const matBody = toon({ color: '#e6e8ea' });
  const matChrome = toon({ color: '#f4f5f6' });
  const matTyre = toon({ color: '#4a5057', shade: '#33383e' });
  const matRim = toon({ color: '#d9dde0' });
  const matHole = toon({ color: '#16181c' });
  const matWell = toon({ color: '#3b4148' });
  const matOutline = toon({ color: INK });

  const UP = new THREE.Vector3(0, 1, 0);
  const tmpDir = new THREE.Vector3();
  const tmpMid = new THREE.Vector3();
  const tmpF = new THREE.Vector3();
  const tmpK = new THREE.Vector3();
  const tmpA = new THREE.Vector3();

  function addMesh(geo, mat, parent) {
    const m = new THREE.Mesh(geo, mat);
    ink(m);
    parent.add(m);
    return m;
  }

  function curvedDoorGeo(dir, hingeZ, width, length, thickness, yOuterWorld, yHinge) {
    const N = 8;
    const ring = [];
    for (let j = 0; j <= N; j++) {
      const u = j / N;
      const zl = dir * width * u;
      const zw = hingeZ + zl;
      const yl = yOuterWorld(zw) - yHinge;
      ring.push([0, yl, zl]);
    }
    for (let j = N; j >= 0; j--) {
      const u = j / N;
      const zl = dir * width * u;
      const zw = hingeZ + zl;
      const yl = yOuterWorld(zw) - yHinge + thickness;
      ring.push([0, yl, zl]);
    }
    const rings = [];
    for (let i = 0; i < 2; i++) {
      const x = i === 0 ? -length / 2 : length / 2;
      const r = new Array(ring.length);
      for (let k = 0; k < ring.length; k++) {
        r[k] = [x, ring[k][1], ring[k][2]];
      }
      rings.push(r);
    }
    return loft(rings, { closed: true, capStart: true, capEnd: true, smooth: true });
  }

  function fairingY(z) {
    const z2 = z * z;
    return -2.42 + 0.09 * z2 + 0.02 * z2 * z2;
  }

  function makeTyreGeo(R, W, rRim) {
    const hw = W / 2;
    const shoulder = Math.min(0.12, W * 0.3);
    const sidewall = Math.min(0.10, R * 0.2);
    const pts = [
      [-hw, rRim + 0.02],
      [-hw, R - sidewall],
      [-hw + shoulder * 0.4, R - sidewall * 0.3],
      [-hw + shoulder, R],
      [hw - shoulder, R],
      [hw - shoulder * 0.4, R - sidewall * 0.3],
      [hw, R - sidewall],
      [hw, rRim + 0.02],
      [hw - 0.04, rRim],
      [-hw + 0.04, rRim],
      [-hw, rRim + 0.02],
    ];
    const geo = lathe(pts, 24);
    geo.rotateY(Math.PI / 2);
    return geo;
  }

  function makeRimGeo(W, rRim) {
    const z0 = -W / 2 + 0.02;
    const z1 = W / 2 - 0.02;
    return cyl(
      new THREE.Vector3(0, 0, z0),
      new THREE.Vector3(0, 0, z1),
      rRim, rRim, 20
    );
  }

  function makeHoleGeo(rRim, W) {
    const geos = [];
    const rHole = rRim * 0.55;
    const holeR = 0.045;
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3;
      const x = rHole * Math.cos(ang);
      const y = rHole * Math.sin(ang);
      for (let k = 0; k < 2; k++) {
        const side = k === 0 ? -1 : 1;
        const z0 = side * (W / 2 - 0.02);
        const z1 = side * (W / 2 + 0.005);
        geos.push(
          cyl(
            new THREE.Vector3(x, y, z0),
            new THREE.Vector3(x, y, z1),
            holeR, holeR, 8
          )
        );
      }
    }
    geos.push(
      cyl(
        new THREE.Vector3(0, 0, -0.05),
        new THREE.Vector3(0, 0, 0.05),
        rRim * 0.75, rRim * 0.75, 16
      )
    );
    return merge(geos);
  }

  function makeWheel(R, W, rRim) {
    const g = new THREE.Group();
    const tyreGeo = makeTyreGeo(R, W, rRim);
    const tyre = new THREE.Mesh(tyreGeo, matTyre);
    ink(tyre);
    g.add(tyre);

    const rimGeo = makeRimGeo(W, rRim);
    const rim = new THREE.Mesh(rimGeo, matRim);
    ink(rim);
    g.add(rim);

    const holeGeo = makeHoleGeo(rRim, W);
    const hole = new THREE.Mesh(holeGeo, matHole);
    ink(hole);
    g.add(hole);
    return g;
  }

  function triPrism(w, h, t) {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(w, 0);
    shape.lineTo(0, h);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
    geo.translate(0, 0, -t / 2);
    return geo;
  }

  function makeTorqueGeo() {
    const t = 0.03;
    const g1 = triPrism(0.3, 0.4, t);
    g1.translate(0.15, -0.9, 0);
    const g2 = triPrism(0.3, 0.4, t);
    g2.rotateZ(Math.PI);
    g2.translate(0.45, -0.5, 0);
    return merge([g1, g2]);
  }

  function placeLink(mesh, p0, p1) {
    tmpDir.subVectors(p1, p0);
    const len = tmpDir.length();
    if (len < 1e-6) return;
    tmpMid.addVectors(p0, p1).multiplyScalar(0.5);
    mesh.position.copy(tmpMid);
    mesh.scale.set(1, len, 1);
    tmpDir.normalize();
    mesh.quaternion.setFromUnitVectors(UP, tmpDir);
  }

  const legDoorShape = new THREE.Shape();
  legDoorShape.moveTo(-0.4, 0);
  legDoorShape.lineTo(0.4, 0);
  legDoorShape.lineTo(0.4, -1.30);
  legDoorShape.quadraticCurveTo(0.4, -1.45, 0.25, -1.45);
  legDoorShape.lineTo(-0.25, -1.45);
  legDoorShape.quadraticCurveTo(-0.4, -1.45, -0.4, -1.30);
  legDoorShape.lineTo(-0.4, 0);
  legDoorShape.closePath();
  const legDoorGeo = new THREE.ExtrudeGeometry(legDoorShape, { depth: 0.03, bevelEnabled: false });
  legDoorGeo.translate(0, 0, -0.015);

  const mainSides = [];
  for (const s of [-1, 1]) {
    const gearGroup = new THREE.Group();
    group.add(gearGroup);

    const pivot = new THREE.Group();
    pivot.position.set(-1.6, -1.18, s * 3.8);
    gearGroup.add(pivot);

    const outerGeo = cyl(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -1.25, 0),
      0.15, 0.15, 16
    );
    addMesh(outerGeo, matBody, pivot);

    const pistonGeo = cyl(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -1, 0),
      0.095, 0.095, 12
    );
    const piston = addMesh(pistonGeo, matChrome, pivot);
    piston.position.y = -1.25;

    const axleGeo = cyl(
      new THREE.Vector3(0, 0, -0.46),
      new THREE.Vector3(0, 0, 0.46),
      0.06, 0.06, 10
    );
    const axle = addMesh(axleGeo, matChrome, pivot);

    const torqueGeo = makeTorqueGeo();
    addMesh(torqueGeo, matChrome, pivot);

    const legDoor = addMesh(legDoorGeo, matBody, pivot);
    legDoor.position.set(0, -0.17, s * 0.30);

    const wheelGroups = [];
    for (const zl of [-0.46, 0.46]) {
      const wg = makeWheel(0.58, 0.42, 0.30);
      wg.position.set(0, -2.09, zl);
      pivot.add(wg);
      wheelGroups.push(wg);
    }

    const linkGeo = cyl(
      new THREE.Vector3(0, -0.5, 0),
      new THREE.Vector3(0, 0.5, 0),
      0.05, 0.05, 10
    );
    const upper = addMesh(linkGeo, matBody, gearGroup);
    const lower = addMesh(linkGeo, matBody, gearGroup);

    mainSides.push({ s, pivot, piston, axle, wheelGroups, upper, lower });
  }

  const noseGroup = new THREE.Group();
  group.add(noseGroup);

  const nosePivot = new THREE.Group();
  nosePivot.position.set(11.4, -1.62, 0);
  noseGroup.add(nosePivot);

  const noseOuterGeo = cyl(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -1.0, 0),
    0.10, 0.10, 14
  );
  addMesh(noseOuterGeo, matBody, nosePivot);

  const nosePistonGeo = cyl(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -1, 0),
    0.065, 0.065, 10
  );
  const nosePiston = addMesh(nosePistonGeo, matChrome, nosePivot);
  nosePiston.position.y = -1.0;

  const noseAxleGeo = cyl(
    new THREE.Vector3(0, 0, -0.25),
    new THREE.Vector3(0, 0, 0.25),
    0.04, 0.04, 8
  );
  const noseAxle = addMesh(noseAxleGeo, matChrome, nosePivot);

  const noseTorqueGeo = makeTorqueGeo();
  const noseTorque = addMesh(noseTorqueGeo, matChrome, nosePivot);
  noseTorque.scale.set(0.7, 0.7, 0.7);
  noseTorque.position.set(0.08, -0.4, 0);

  const noseDragGeo = cyl(
    new THREE.Vector3(0, -0.5, 0),
    new THREE.Vector3(0, 0.5, 0),
    0.04, 0.04, 8
  );
  const noseDrag = addMesh(noseDragGeo, matBody, noseGroup);

  const taxiGeo = box(0.12, 0.12, 0.12);
  const taxi = addMesh(taxiGeo, matChrome, nosePivot);
  taxi.position.set(0.12, -0.5, 0);

  const noseWheelGroups = [];
  for (const zl of [-0.25, 0.25]) {
    const wg = makeWheel(0.38, 0.22, 0.18);
    wg.position.set(0, -1.85, zl);
    nosePivot.add(wg);
    noseWheelGroups.push(wg);
  }

  const noseDoors = [];
  for (const s of [-1, 1]) {
    const hinge = new THREE.Group();
    hinge.position.set(11.4, -1.98, s * 0.42);
    group.add(hinge);
    const doorGeo = curvedDoorGeo(-s, s * 0.42, 0.40, 2.4, 0.04, z => -2.07 + 0.55 * z * z, -1.98);
    const door = addMesh(doorGeo, matBody, hinge);
    noseDoors.push({ s, hinge });
  }

  const mainBellyDoors = [];
  const mainDoorY = fairingY(0.12) - 0.005;
  for (const s of [-1, 1]) {
    const hinge = new THREE.Group();
    hinge.position.set(-1.65, mainDoorY, s * 0.12);
    group.add(hinge);
    const doorGeo = curvedDoorGeo(s, s * 0.12, 1.45, 2.3, 0.035, z => fairingY(z) - 0.005, mainDoorY);
    const door = addMesh(doorGeo, matBody, hinge);
    mainBellyDoors.push({ s, hinge });
  }

  const wellRings = [];
  for (let i = 0; i < 2; i++) {
    const x = i === 0 ? 10.2 : 12.6;
    const ring = [];
    for (let j = 0; j <= 8; j++) {
      const z = -0.40 + (j / 8) * 0.80;
      const y = -2.07 + 0.55 * z * z;
      ring.push([x, y, z]);
    }
    wellRings.push(ring);
  }
  const wellGeo = loft(wellRings, { closed: false, capStart: false, capEnd: false, smooth: true, flip: true });
  const noseWell = addMesh(wellGeo, matWell, group);
  noseWell.visible = false;

  const outGeos = [];
  const o1 = box(2.4, 0.01, 0.02);
  o1.translate(11.4, -1.98, 0.42);
  outGeos.push(o1);
  const o2 = box(2.4, 0.01, 0.02);
  o2.translate(11.4, -1.98, -0.42);
  outGeos.push(o2);
  const outGeo = merge(outGeos);
  const noseOutlines = addMesh(outGeo, matOutline, group);
  noseOutlines.visible = false;

  let comp = 0;
  let legT = 1;
  let mainAngle = 0;
  let mainOmega = 0;
  let noseAngle = 0;
  let noseOmega = 0;

  function update(S) {
    const dt = S.dt;
    const rdt = S.rdt;

    let target = 0;
    if (S.onGround) {
      target = 1 - 0.75 * (S.L / S.W);
      if (target < 0.15) target = 0.15;
      if (target > 1) target = 1;
    }
    const alpha = 1 - Math.exp(-rdt / 0.12);
    comp += (target - comp) * alpha;
    if (comp < 0) comp = 0;
    if (comp > 1) comp = 1;

    let lt = (S.gear - 0.15) / 0.75;
    if (lt < 0) lt = 0;
    else if (lt > 1) lt = 1;
    legT = lt * lt * (3 - 2 * lt);

    let nd = (S.gear - 0.02) / 0.2;
    if (nd < 0) nd = 0;
    else if (nd > 1) nd = 1;
    const noseDoorOpen = nd * nd * (3 - 2 * nd);

    let mb1 = (S.gear - 0.02) / 0.2;
    if (mb1 < 0) mb1 = 0;
    else if (mb1 > 1) mb1 = 1;
    const mbOpen1 = mb1 * mb1 * (3 - 2 * mb1);
    let mb2 = (S.gear - 0.78) / 0.2;
    if (mb2 < 0) mb2 = 0;
    else if (mb2 > 1) mb2 = 1;
    const mbOpen2 = mb2 * mb2 * (3 - 2 * mb2);
    const mainBellyOpen = mbOpen1 * (1 - mbOpen2);

    if (S.onGround) {
      mainOmega = -S.V / 0.58;
      noseOmega = -S.V / 0.38;
    } else {
      const decay = Math.exp(-dt / 1.5);
      mainOmega *= decay;
      noseOmega *= decay;
    }
    mainAngle += mainOmega * dt;
    noseAngle += noseOmega * dt;

    const axleDistMain = 2.09 + (1 - comp) * 0.22;
    const pistonLenMain = axleDistMain - 1.25;
    const aMainBase = (1 - legT) * ((86 * Math.PI) / 180);

    for (let i = 0; i < mainSides.length; i++) {
      const side = mainSides[i];
      const s = side.s;
      const a = s * aMainBase;
      side.pivot.rotation.x = a;
      side.piston.scale.y = pistonLenMain;
      side.piston.position.y = -1.25;
      side.axle.position.y = -axleDistMain;

      for (let j = 0; j < side.wheelGroups.length; j++) {
        const wg = side.wheelGroups[j];
        wg.position.y = -axleDistMain;
        wg.rotation.z = mainAngle;
      }

      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const Ay = -1.18 - 0.9 * ca;
      const Az = s * 3.8 - 0.9 * sa;
      const Fy = -1.35;
      const Fz = s * 2.3;

      let dy = Ay - Fy;
      let dz = Az - Fz;
      let d = Math.hypot(dy, dz);
      const L1 = 0.95;
      const L2 = 0.95;
      if (d > L1 + L2) {
        const sc = (L1 + L2) / d;
        dy *= sc;
        dz *= sc;
        d = L1 + L2;
      }
      if (d < 1e-6) {
        dy = 0;
        dz = 0;
        d = 1e-6;
      }
      const uy = dy / d;
      const uz = dz / d;
      const aa = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
      let h2 = L1 * L1 - aa * aa;
      if (h2 < 0) h2 = 0;
      const h = Math.sqrt(h2);
      const vy = s * uz;
      const vz = -s * uy;
      const Ky = Fy + aa * uy + h * vy;
      const Kz = Fz + aa * uz + h * vz;

      tmpF.set(-1.6, Fy, Fz);
      tmpK.set(-1.6, Ky, Kz);
      placeLink(side.upper, tmpF, tmpK);
      tmpA.set(-1.6, Ay, Az);
      placeLink(side.lower, tmpK, tmpA);
    }

    const axleDistNose = 1.85 + (1 - comp) * 0.22;
    const pistonLenNose = axleDistNose - 1.0;
    const aNose = (1 - legT) * ((100 * Math.PI) / 180);
    nosePivot.rotation.z = aNose;
    nosePiston.scale.y = pistonLenNose;
    nosePiston.position.y = -1.0;
    noseAxle.position.y = -axleDistNose;

    for (let j = 0; j < noseWheelGroups.length; j++) {
      const wg = noseWheelGroups[j];
      wg.position.y = -axleDistNose;
      wg.rotation.z = noseAngle;
    }

    const cN = Math.cos(aNose);
    const sN = Math.sin(aNose);
    const AxN = 11.4 + 0.8 * sN;
    const AyN = -1.62 - 0.8 * cN;
    tmpF.set(12.8, -1.3, 0);
    tmpA.set(AxN, AyN, 0);
    placeLink(noseDrag, tmpF, tmpA);

    for (let i = 0; i < noseDoors.length; i++) {
      const d = noseDoors[i];
      d.hinge.rotation.x = -d.s * noseDoorOpen * ((92 * Math.PI) / 180);
    }
    for (let i = 0; i < mainBellyDoors.length; i++) {
      const d = mainBellyDoors[i];
      d.hinge.rotation.x = d.s * mainBellyOpen * ((78 * Math.PI) / 180);
      d.hinge.visible = S.gear >= 0.01;
    }

    noseWell.visible = noseDoorOpen > 0.01;
    noseOutlines.visible = S.gear < 0.01;

    const gearVisible = S.gear >= 0.01;
    for (let i = 0; i < mainSides.length; i++) {
      const side = mainSides[i];
      side.pivot.visible = gearVisible;
      side.upper.visible = gearVisible;
      side.lower.visible = gearVisible;
    }
    nosePivot.visible = gearVisible;
    noseDrag.visible = gearVisible;
  }

  function gearAnchor(S, out) {
    const s = -1;
    const a = s * (1 - legT) * ((86 * Math.PI) / 180);
    const axleDist = 2.09 + (1 - comp) * 0.22;
    const y = -axleDist;
    const z = -0.46;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const yp = y * ca - z * sa;
    const zp = y * sa + z * ca;
    out.set(-1.6, -1.18 + yp, -3.8 + zp);
    return out;
  }

  function noseGearAnchor(S, out) {
    const a = (1 - legT) * ((100 * Math.PI) / 180);
    const axleDist = 1.85 + (1 - comp) * 0.22;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const xp = axleDist * sa;
    const yp = -axleDist * ca;
    out.set(11.4 + xp, -1.62 + yp, -0.25);
    return out;
  }

  return {
    group,
    update,
    anchors: { gear: gearAnchor, noseGear: noseGearAnchor },
    contact,
  };
}
