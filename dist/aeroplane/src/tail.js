import * as THREE from 'three';
import { loft, merge, xform } from './geom.js';
import { toon } from './materials.js';
import { ink } from './materials.js';

const TAIL_ROOT_Z = 0.55;
const TAIL_TIP_Z = 6.22;
const TAIL_ROOT_LE = -14.30;
const TAIL_TIP_LE = -18.10;
const TAIL_ROOT_CHORD = 4.10;
const TAIL_TIP_CHORD = 1.35;
const TAIL_ROOT_Y = 0.95;
const TAIL_TIP_Y = 1.50;

const FIN_ROOT_Y = 1.75;
const FIN_TIP_Y = 7.75;
const FIN_ROOT_LE = -11.55;
const FIN_TIP_LE = -16.55;
const FIN_ROOT_CHORD = 6.05;
const FIN_TIP_CHORD = 2.05;

const SECTION_POINTS = 20;
const TRIM_PIVOT = new THREE.Vector3(-16.2, 0.98, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);
const MAX_TRIM = 4 * Math.PI / 180;
const ELEV_MIN = -0.26;
const ELEV_MAX = 0.44;
const RUD_MAX = 0.45;

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function nacaHalfThickness(xc) {
  const x = clamp(xc, 0, 1);
  const x2 = x * x;
  const x3 = x2 * x;
  const x4 = x3 * x;
  const yt = 5 * 0.10 * (
    0.2969 * Math.sqrt(x)
    - 0.1260 * x
    - 0.3516 * x2
    + 0.2843 * x3
    - 0.1036 * x4
  );
  return Math.max(0, yt);
}

function movingThickness(xc) {
  const u = (xc - 0.70) / 0.30;
  const nose = u <= 0 ? 0 : Math.sqrt(Math.min(1, u / 0.16));
  return nacaHalfThickness(xc) * nose;
}

function tailStation(z) {
  const u = (z - TAIL_ROOT_Z) / (TAIL_TIP_Z - TAIL_ROOT_Z);
  return {
    le: TAIL_ROOT_LE + (TAIL_TIP_LE - TAIL_ROOT_LE) * u,
    chord: TAIL_ROOT_CHORD + (TAIL_TIP_CHORD - TAIL_ROOT_CHORD) * u,
    y: TAIL_ROOT_Y + (TAIL_TIP_Y - TAIL_ROOT_Y) * u,
  };
}

function finStation(y) {
  const u = (y - FIN_ROOT_Y) / (FIN_TIP_Y - FIN_ROOT_Y);
  return {
    le: FIN_ROOT_LE + (FIN_TIP_LE - FIN_ROOT_LE) * u,
    chord: FIN_ROOT_CHORD + (FIN_TIP_CHORD - FIN_ROOT_CHORD) * u,
  };
}

function sectionRing(le, chord, center, span, start, end, plane, thickness) {
  const ring = [];
  const n = SECTION_POINTS;

  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const xc = start + (end - start) * 0.5 * (1 - Math.cos(Math.PI * u));
    const yt = thickness(xc) * chord;
    const x = le - xc * chord;
    if (plane === 'tail') {
      ring.push([x, center + yt, span]);
    } else {
      ring.push([x, span, center + yt]);
    }
  }

  if (end < 0.999999) {
    const yt = thickness(end) * chord;
    const x = le - end * chord;
    if (plane === 'tail') {
      ring.push([x, center - yt, span]);
    } else {
      ring.push([x, span, center - yt]);
    }
  }

  for (let i = n - 2; i >= 1; i--) {
    const u = i / (n - 1);
    const xc = start + (end - start) * 0.5 * (1 - Math.cos(Math.PI * u));
    const yt = thickness(xc) * chord;
    const x = le - xc * chord;
    if (plane === 'tail') {
      ring.push([x, center - yt, span]);
    } else {
      ring.push([x, span, center - yt]);
    }
  }

  return ring;
}

function makeMesh(rings, material, name) {
  const geometry = loft(rings, {
    closed: true,
    capStart: true,
    capEnd: true,
    smooth: true,
  });
  const mesh = ink(new THREE.Mesh(geometry, material));
  mesh.name = name;
  return mesh;
}

function makeMergedMesh(geometries, material, name) {
  const mesh = ink(new THREE.Mesh(merge(geometries), material));
  mesh.name = name;
  return mesh;
}

function capsuleAt(center, axis, length, radius) {
  const geometry = new THREE.CapsuleGeometry(radius, length, 3, 8);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, axis);
  const matrix = new THREE.Matrix4().compose(center, quaternion, UNIT_SCALE);
  return xform(geometry, matrix);
}

function tailHingePoint(z, side) {
  const st = tailStation(z);
  return new THREE.Vector3(
    st.le - 0.705 * st.chord,
    st.y,
    side * z,
  );
}

function finHingePoint(y) {
  const st = finStation(y);
  return new THREE.Vector3(st.le - 0.705 * st.chord, y, 0);
}

function movingTailRing(z, side) {
  const st = tailStation(z);
  return sectionRing(
    st.le,
    st.chord,
    st.y,
    side * z,
    0.70,
    1,
    'tail',
    movingThickness,
  );
}

function movingFinRing(y) {
  const st = finStation(y);
  return sectionRing(
    st.le,
    st.chord,
    0,
    y,
    0.70,
    1,
    'fin',
    movingThickness,
  );
}

function roundedTipRing(st, side, plane, k, start, end) {
  const u = k / 5;
  const a = u * Math.PI * 0.5;
  const offset = 0.22 * Math.sin(a);
  const scale = 1 - 0.30 * (1 - Math.cos(a));
  const chord = st.chord * scale;
  const le = st.le - st.chord + chord;
  const factor = Math.max(0.02, Math.cos(a));
  const thick = (xc) => nacaHalfThickness(xc) * factor;
  if (plane === 'tail') {
    return sectionRing(le, chord, st.y, side * (TAIL_TIP_Z + offset), start, end, 'tail', thick);
  }
  return sectionRing(le, chord, 0, FIN_TIP_Y + offset, start, end, 'fin', thick);
}

function buildElevator(side, material) {
  const rings = [movingTailRing(1.35, side), movingTailRing(5.95, side)];
  const geometries = [loft(rings, {
    closed: true,
    capStart: true,
    capEnd: true,
    smooth: true,
  })];

  const inner = tailHingePoint(1.35, side);
  const outer = tailHingePoint(5.95, side);
  const axis = new THREE.Vector3().subVectors(outer, inner).normalize();
  if (side > 0) axis.negate();

  for (const z of [2.30, 4.70]) {
    geometries.push(capsuleAt(tailHingePoint(z, side), axis, 0.34, 0.055));
  }

  const mesh = makeMergedMesh(
    geometries,
    material,
    side > 0 ? 'starboard elevator' : 'port elevator',
  );

  const pivot = new THREE.Group();
  pivot.name = side > 0 ? 'starboard elevator hinge' : 'port elevator hinge';
  pivot.position.copy(inner);

  const offset = new THREE.Group();
  offset.position.set(-inner.x, -inner.y, -inner.z);
  pivot.add(offset);
  offset.add(mesh);

  return { pivot, axis, mesh };
}

function buildRudder(material) {
  const rings = [movingFinRing(2.15), movingFinRing(7.45)];
  const geometries = [loft(rings, {
    closed: true,
    capStart: true,
    capEnd: true,
    smooth: true,
  })];

  const inner = finHingePoint(2.15);
  const outer = finHingePoint(7.45);
  const axis = new THREE.Vector3().subVectors(outer, inner).normalize();

  for (const y of [3.00, 4.70, 6.35]) {
    geometries.push(capsuleAt(finHingePoint(y), axis, 0.30, 0.050));
  }

  const mesh = makeMergedMesh(geometries, material, 'rudder');

  const pivot = new THREE.Group();
  pivot.name = 'rudder hinge';
  pivot.position.copy(inner);

  const offset = new THREE.Group();
  offset.position.set(-inner.x, -inner.y, -inner.z);
  pivot.add(offset);
  offset.add(mesh);

  return { pivot, axis, mesh };
}

export function buildTail() {
  const fixedMaterial = toon({ color: '#e6e8ea' });
  const movingMaterial = toon({ color: '#dfe2e5' });

  const group = new THREE.Group();
  group.name = 'tail';

  const trimPivot = new THREE.Group();
  trimPivot.name = 'stabiliser trim';
  trimPivot.position.copy(TRIM_PIVOT);
  group.add(trimPivot);

  const stabilizer = new THREE.Group();
  stabilizer.name = 'stabiliser';
  stabilizer.position.set(-TRIM_PIVOT.x, -TRIM_PIVOT.y, -TRIM_PIVOT.z);
  trimPivot.add(stabilizer);

  for (const side of [1, -1]) {
    const sideName = side > 0 ? 'starboard' : 'port';

    const front = [];
    for (const z of [0.55, 1.35, 5.95, 6.22]) {
      const st = tailStation(z);
      front.push(sectionRing(
        st.le, st.chord, st.y, side * z,
        0, 0.695, 'tail', nacaHalfThickness,
      ));
    }
    {
      const tip = tailStation(TAIL_TIP_Z);
      for (let k = 1; k <= 5; k++) {
        front.push(roundedTipRing(tip, side, 'tail', k, 0, 0.695));
      }
    }

    const rearInboard = [];
    for (const z of [0.55, 1.35]) {
      const st = tailStation(z);
      rearInboard.push(sectionRing(
        st.le, st.chord, st.y, side * z,
        0.70, 1, 'tail', nacaHalfThickness,
      ));
    }

    const rearOutboard = [];
    for (const z of [5.95, 6.22]) {
      const st = tailStation(z);
      rearOutboard.push(sectionRing(
        st.le, st.chord, st.y, side * z,
        0.70, 1, 'tail', nacaHalfThickness,
      ));
    }
    {
      const tip = tailStation(TAIL_TIP_Z);
      for (let k = 1; k <= 5; k++) {
        rearOutboard.push(roundedTipRing(tip, side, 'tail', k, 0.70, 1));
      }
    }

    const tailGeometry = merge([
      loft(front, { closed: true, capStart: true, capEnd: false, smooth: true }),
      loft(rearInboard, { closed: true, capStart: true, capEnd: false, smooth: true }),
      loft(rearOutboard, { closed: true, capStart: false, capEnd: true, smooth: true }),
    ]);
    const tailMesh = ink(new THREE.Mesh(tailGeometry, fixedMaterial));
    tailMesh.name = sideName + ' tailplane';
    stabilizer.add(tailMesh);
  }

  const elevatorStarboard = buildElevator(1, movingMaterial);
  const elevatorPort = buildElevator(-1, movingMaterial);
  stabilizer.add(elevatorStarboard.pivot, elevatorPort.pivot);

  const finFront = [];
  for (const y of [1.75, 2.15, 7.45, 7.75]) {
    const st = finStation(y);
    finFront.push(sectionRing(
      st.le, st.chord, 0, y,
      0, 0.695, 'fin', nacaHalfThickness,
    ));
  }
  {
    const tip = finStation(FIN_TIP_Y);
    for (let k = 1; k <= 5; k++) {
      finFront.push(roundedTipRing(tip, 1, 'fin', k, 0, 0.695));
    }
  }

  const finRearLower = [];
  for (const y of [1.75, 2.15]) {
    const st = finStation(y);
    finRearLower.push(sectionRing(
      st.le, st.chord, 0, y,
      0.70, 1, 'fin', nacaHalfThickness,
    ));
  }

  const finRearUpper = [];
  for (const y of [7.45, 7.75]) {
    const st = finStation(y);
    finRearUpper.push(sectionRing(
      st.le, st.chord, 0, y,
      0.70, 1, 'fin', nacaHalfThickness,
    ));
  }
  {
    const tip = finStation(FIN_TIP_Y);
    for (let k = 1; k <= 5; k++) {
      finRearUpper.push(roundedTipRing(tip, 1, 'fin', k, 0.70, 1));
    }
  }

  const finGeometry = merge([
    loft(finFront, { closed: true, capStart: true, capEnd: false, smooth: true }),
    loft(finRearLower, { closed: true, capStart: true, capEnd: false, smooth: true }),
    loft(finRearUpper, { closed: true, capStart: false, capEnd: true, smooth: true }),
  ]);
  const finMesh = ink(new THREE.Mesh(finGeometry, fixedMaterial));
  finMesh.name = 'fin';
  group.add(finMesh);

  const filletRings = [];
  {
    const xFront = -8.9;
    const xRear = -12.65;
    const yLowFront = 2.0;
    const yLowRear = 1.93;
    const yHighFront = 2.02;
    const yHighRear = 2.95;
    const wFront = 0.02;
    const wRear = 0.10;
    const stations = 4;
    for (let i = 0; i < stations; i++) {
      const u = i / (stations - 1);
      const x = xFront + (xRear - xFront) * u;
      const yLow = yLowFront + (yLowRear - yLowFront) * u;
      const yHigh = yHighFront + (yHighRear - yHighFront) * u;
      const w = wFront + (wRear - wFront) * u;
      filletRings.push([
        [x, yLow, -w],
        [x, yHigh, -w],
        [x, yHigh, w],
        [x, yLow, w],
      ]);
    }
  }
  group.add(makeMesh(filletRings, fixedMaterial, 'dorsal fillet'));

  const rudder = buildRudder(movingMaterial);
  group.add(rudder.pivot);

  const tailLight = ink(new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 12, 8),
    new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  ));
  tailLight.name = 'tail light';
  tailLight.position.set(-20.62, 1.12, 0);
  group.add(tailLight);

  const tailAnchorStation = tailStation(2.6);
  const tailplaneAnchor = new THREE.Vector3(
    tailAnchorStation.le - 0.35 * tailAnchorStation.chord,
    tailAnchorStation.y + nacaHalfThickness(0.35) * tailAnchorStation.chord,
    -2.6,
  );

  const elevatorAnchorStation = tailStation(4.0);
  const elevatorAnchor = new THREE.Vector3(
    elevatorAnchorStation.le - 0.85 * elevatorAnchorStation.chord,
    elevatorAnchorStation.y,
    -4.0,
  );

  const finAnchorStation = finStation(5.4);
  const finAnchor = new THREE.Vector3(
    finAnchorStation.le - 0.35 * finAnchorStation.chord,
    5.4,
    0,
  );

  const rudderAnchorStation = finStation(4.6);
  const rudderAnchor = new THREE.Vector3(
    rudderAnchorStation.le - 0.85 * rudderAnchorStation.chord,
    4.6,
    0,
  );

  const trimQ = new THREE.Quaternion();
  const portElevatorQ = new THREE.Quaternion();
  const rudderQ = new THREE.Quaternion();

  function trimAngle(S) {
    return clamp(-0.35 * (S.trim - 0.05), -MAX_TRIM, MAX_TRIM);
  }

  function applyTrim(out, S) {
    trimQ.setFromAxisAngle(Z_AXIS, trimAngle(S));
    return out.sub(TRIM_PIVOT).applyQuaternion(trimQ).add(TRIM_PIVOT);
  }

  const anchors = {
    elevator(S, out) {
      portElevatorQ.setFromAxisAngle(
        elevatorPort.axis,
        clamp(S.elev, ELEV_MIN, ELEV_MAX),
      );
      out.copy(elevatorAnchor)
        .sub(elevatorPort.pivot.position)
        .applyQuaternion(portElevatorQ)
        .add(elevatorPort.pivot.position);
      return applyTrim(out, S);
    },
    tailplane(S, out) {
      out.copy(tailplaneAnchor);
      return applyTrim(out, S);
    },
    fin(S, out) {
      return out.copy(finAnchor);
    },
    rudder(S, out) {
      rudderQ.setFromAxisAngle(
        rudder.axis,
        clamp(S.rud, -RUD_MAX, RUD_MAX),
      );
      out.copy(rudderAnchor)
        .sub(rudder.pivot.position)
        .applyQuaternion(rudderQ)
        .add(rudder.pivot.position);
      return out;
    },
  };

  function update(S) {
    trimPivot.rotation.z = trimAngle(S);

    const elev = clamp(S.elev, ELEV_MIN, ELEV_MAX);
    elevatorStarboard.pivot.quaternion.setFromAxisAngle(elevatorStarboard.axis, elev);
    elevatorPort.pivot.quaternion.setFromAxisAngle(elevatorPort.axis, elev);

    rudder.pivot.quaternion.setFromAxisAngle(
      rudder.axis,
      clamp(S.rud, -RUD_MAX, RUD_MAX),
    );
  }

  return { group, update, anchors };
}
