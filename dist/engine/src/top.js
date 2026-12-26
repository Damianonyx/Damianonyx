import * as THREE from 'three';
import { CYL, G, DEG, camOutline, exhaustLift, intakeLift, theta } from './cycle.js';
import { ink, toon } from './materials.js';

const TILT = G.tilt * DEG;
const JOURNALS = [-5.4, -2.7, 0, 2.7, 5.4];
const SIDES = [-1, 1];

class SpringCurve extends THREE.Curve {
  getPoint(t, target = new THREE.Vector3()) {
    const a = t * Math.PI * 10;
    return target.set(Math.cos(a) * 0.2, t, Math.sin(a) * 0.2);
  }
}

function part(geometry, material, kind = 'solid') {
  const mesh = new THREE.Mesh(geometry, material);
  return ink(mesh, kind);
}

function lathe(profile, segments = 64) {
  const points = new Array(profile.length);
  for (let i = 0; i < profile.length; i++) {
    points[i] = new THREE.Vector2(profile[i][0], profile[i][1]);
  }
  return new THREE.LatheGeometry(points, segments);
}

// Shape coordinates are (z, y); extrusion is centred on X.
function extrudeX(shape, depth) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    bevelEnabled: false,
    curveSegments: 16
  });
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(depth / 2, 0, 0);
  return geometry;
}

function roundedRect(width, height, radius) {
  const x = -width / 2;
  const y = -height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + radius, y);
  shape.lineTo(x + width - radius, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + radius);
  shape.lineTo(x + width, y + height - radius);
  shape.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  shape.lineTo(x + radius, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  return shape;
}

export function buildTop() {
  const group = new THREE.Group();
  group.name = 'cylinder-head';

  const headMat = toon({ color: '#eef0f1' });
  const hatchMat = toon({ color: '#eef0f1', side: THREE.DoubleSide, hatch: true });
  hatchMat.polygonOffset = true;
  hatchMat.polygonOffsetFactor = -1;
  hatchMat.polygonOffsetUnits = -1;

  const valveMat = toon({ color: '#f2f4f5' });
  const bucketMat = toon({ color: '#d3d7db' });
  const intakeSpringMat = toon({ color: '#9aa3ab' });
  const exhaustSpringMat = toon({ color: '#b7a58a' });
  const guideMat = toon({ color: '#eceef0' });
  const seatMat = toon({ color: '#c9ced3' });
  const camMat = toon({ color: '#dde0e3' });
  const lobeMat = toon({ color: '#c9ced3' });
  const journalMat = toon({ color: '#eceef0' });
  const capMat = toon({ color: '#e6e8ea' });
  const plugMetalMat = toon({ color: '#cfd3d7' });
  const ceramicMat = toon({ color: '#ffffff' });
  const coilMat = toon({ color: '#4a4f56' });

  // Rear half of the pent-roof head, open towards +Z.
  const headShape = new THREE.Shape();
  const headOutline = [
    [-1.9, 5.25], [-1.0, 5.25], [-0.02, 5.69], [-0.02, 5.83],
    [-0.95, 5.42], [-1.76, 5.42], [-1.76, 7.05], [-1.9, 7.05]
  ];
  headShape.moveTo(headOutline[0][0], headOutline[0][1]);
  for (let i = 1; i < headOutline.length; i++) {
    headShape.lineTo(headOutline[i][0], headOutline[i][1]);
  }
  headShape.closePath();
  const head = part(extrudeX(headShape, 11.2), headMat);
  group.add(head);

  const cutFace = part(new THREE.PlaneGeometry(11.2, 0.14), hatchMat);
  cutFace.position.set(0, 5.76, -0.02);
  group.add(cutFace);

  // Shared valve geometry: four poppet valves per cylinder, sixteen overall.
  const valveGeo = lathe([
    [0, 0], [0.36, 0], [0.31, 0.05], [0.30, 0.10],
    [0.27, 0.18], [0.22, 0.28], [0.15, 0.40], [0.095, 0.55],
    [0.065, 0.75], [0.055, 0.95], [0.055, 1.9], [0, 1.9]
  ]);
  const retainerGeo = new THREE.CylinderGeometry(0.19, 0.24, 0.08, 64);
  const bucketGeo = lathe([
    [0.29, 1.84], [0.33, 1.84], [0.33, 2.0], [0, 2.0],
    [0, 1.96], [0.29, 1.96], [0.29, 1.84]
  ]);
  const guideGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.45, 64);
  const washerGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.04, 64);
  const seatGeo = lathe([
    [0.37, -0.02], [0.42, -0.02], [0.42, 0.06],
    [0.37, 0.06], [0.37, -0.02]
  ]);
  const springGeo = new THREE.TubeGeometry(new SpringCurve(), 400, 0.032, 10, false);

  const valves = [];
  const valveSpecs = [
    { kind: 0, z: -G.seatZ, rotation: -TILT, springMat: intakeSpringMat },
    { kind: 1, z: G.seatZ, rotation: TILT, springMat: exhaustSpringMat }
  ];

  for (let i = 0; i < CYL.length; i++) {
    for (let k = 0; k < valveSpecs.length; k++) {
      const spec = valveSpecs[k];
      for (let j = 0; j < SIDES.length; j++) {
        const side = SIDES[j];
        const valveGroup = new THREE.Group();
        valveGroup.position.set(CYL[i].x + side * G.seatX, G.seatY, spec.z);
        valveGroup.rotation.x = spec.rotation;

        const mover = new THREE.Group();
        mover.add(part(valveGeo, valveMat));

        const retainer = part(retainerGeo, bucketMat);
        retainer.position.y = 1.70;
        mover.add(retainer);
        mover.add(part(bucketGeo, bucketMat));
        valveGroup.add(mover);

        const spring = part(springGeo, spec.springMat);
        spring.position.y = 0.86;
        valveGroup.add(spring);

        const guide = part(guideGeo, guideMat);
        guide.position.y = 0.675;
        valveGroup.add(guide);

        const washer = part(washerGeo, guideMat);
        washer.position.y = 0.84;
        valveGroup.add(washer);
        valveGroup.add(part(seatGeo, seatMat));

        group.add(valveGroup);
        valves.push({ mover, spring, kind: spec.kind, cyl: i });
      }
    }
  }

  // Cam lobes: two valves (and therefore two lobes) per cylinder on each shaft.
  const outline = camOutline(120);
  const lobeShape = new THREE.Shape();
  lobeShape.moveTo(outline[0][1], outline[0][0]);
  for (let i = 1; i < outline.length; i++) {
    lobeShape.lineTo(outline[i][1], outline[i][0]);
  }
  lobeShape.closePath();
  const lobeGeo = extrudeX(lobeShape, 0.34);

  const shaftGeo = new THREE.CylinderGeometry(0.2, 0.2, 11.5, 64);
  shaftGeo.rotateZ(-Math.PI / 2);
  shaftGeo.translate(-0.25, 0, 0);
  const journalGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.3, 64);
  journalGeo.rotateZ(-Math.PI / 2);

  // Concave round bed supporting the lower half of each journal.
  const capShape = new THREE.Shape();
  capShape.moveTo(-0.4, -0.5);
  capShape.lineTo(0.4, -0.5);
  capShape.lineTo(0.4, 0);
  capShape.lineTo(0.3, 0);
  capShape.absarc(0, 0, 0.3, 0, Math.PI, true);
  capShape.lineTo(-0.4, 0);
  capShape.closePath();
  const capGeo = extrudeX(capShape, 0.34);

  for (let c = 0; c < 2; c++) {
    const z = c === 0 ? -G.camZ : G.camZ;
    for (let j = 0; j < JOURNALS.length; j++) {
      const cap = part(capGeo, capMat);
      cap.position.set(JOURNALS[j], G.camY, z);
      group.add(cap);
    }
  }

  const cams = [];
  const camSpecs = [
    { z: -G.camZ, peakCycle: 108, downAngle: 180 - G.tilt },
    { z: G.camZ, peakCycle: 612, downAngle: 180 + G.tilt }
  ];

  for (let c = 0; c < camSpecs.length; c++) {
    const spec = camSpecs[c];
    const cam = new THREE.Group();
    cam.position.set(0, G.camY, spec.z);
    cam.add(part(shaftGeo, camMat));

    for (let j = 0; j < JOURNALS.length; j++) {
      const journal = part(journalGeo, journalMat);
      journal.position.x = JOURNALS[j];
      cam.add(journal);
    }

    for (let i = 0; i < CYL.length; i++) {
      const peakTime = spec.peakCycle - CYL[i].offset;
      const mount = (spec.downAngle - peakTime / 2) * DEG;
      for (let j = 0; j < SIDES.length; j++) {
        const lobe = part(lobeGeo, lobeMat);
        lobe.position.x = CYL[i].x + SIDES[j] * G.seatX;
        lobe.rotation.x = mount;
        cam.add(lobe);
      }
    }

    group.add(cam);
    cams.push(cam);
  }

  // Spark plugs and their ignition coil caps.
  const threadGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.43, 64);
  const nutGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.25, 6);
  const ceramicGeo = lathe([
    [0, 6.4], [0.09, 6.4],
    [0.09, 6.50], [0.13, 6.50], [0.13, 6.56], [0.09, 6.56],
    [0.09, 6.80], [0.13, 6.80], [0.13, 6.86], [0.09, 6.86],
    [0.09, 7.10], [0.13, 7.10], [0.13, 7.16], [0.09, 7.16],
    [0.09, 7.3], [0, 7.3]
  ]);
  const terminalGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.12, 48);
  const electrodeGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.10, 48);

  const coilShape = roundedRect(0.42, 0.37, 0.07);
  const coilGeo = new THREE.ExtrudeGeometry(coilShape, {
    depth: 0.34,
    steps: 1,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 3,
    curveSegments: 6
  });
  coilGeo.center();

  const groundVerticalGeo = new THREE.BoxGeometry(0.05, 0.17, 0.04);
  const groundHorizontalGeo = new THREE.BoxGeometry(0.05, 0.02, 0.15);

  for (let i = 0; i < CYL.length; i++) {
    const plug = new THREE.Group();
    plug.position.x = CYL[i].x;

    const thread = part(threadGeo, plugMetalMat);
    thread.position.y = 5.935;
    plug.add(thread);

    const nut = part(nutGeo, plugMetalMat);
    nut.position.y = 6.275;
    plug.add(nut);

    plug.add(part(ceramicGeo, ceramicMat));

    const terminal = part(terminalGeo, plugMetalMat);
    terminal.position.y = 7.36;
    plug.add(terminal);

    const electrode = part(electrodeGeo, plugMetalMat);
    electrode.position.y = 5.67;
    plug.add(electrode);

    const groundVertical = part(groundVerticalGeo, plugMetalMat);
    groundVertical.position.set(0, 5.635, 0.13);
    plug.add(groundVertical);

    const groundHorizontal = part(groundHorizontalGeo, plugMetalMat);
    groundHorizontal.position.set(0, 5.56, 0.075);
    plug.add(groundHorizontal);

    const coil = part(coilGeo, coilMat);
    coil.position.y = 7.625;
    plug.add(coil);

    group.add(plug);
  }

  function update(s) {
    const camAngle = s.A * DEG / 2;
    for (let i = 0; i < cams.length; i++) {
      cams[i].rotation.x = camAngle;
    }

    for (let i = 0; i < valves.length; i++) {
      const valve = valves[i];
      const th = theta(s.A, valve.cyl);
      const lift = valve.kind === 0 ? intakeLift(th) : exhaustLift(th);
      valve.mover.position.y = -lift;
      valve.spring.scale.y = 0.8 - lift;
    }
  }

  const anchors = {
    camIntake: new THREE.Vector3(2.0, G.camY + 0.2, -G.camZ),
    camExhaust: new THREE.Vector3(-2.7, G.camY + 0.3, G.camZ),
    valve: new THREE.Vector3(
      CYL[0].x - G.seatX,
      G.seatY + 1.3 * Math.cos(TILT),
      G.seatZ + 1.3 * Math.sin(TILT)
    ),
    plug: new THREE.Vector3(CYL[2].x, 7.65, 0.2)
  };

  return { group, update, anchors };
}
