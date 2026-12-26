import * as THREE from 'three';
import { toon, ink } from './materials.js';
import { DEG, G, CYL } from './cycle.js';

function cylX(r, len, seg = 48) {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateZ(Math.PI / 2);
  return g;
}

function discShape(r, holes) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  for (const h of holes) {
    const p = new THREE.Path();
    p.absarc(h.x, h.y, h.r, 0, Math.PI * 2, true);
    s.holes.push(p);
  }
  return s;
}

function ringShape(rOuter, rInner) {
  const s = new THREE.Shape();
  s.absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  const p = new THREE.Path();
  p.absarc(0, 0, rInner, 0, Math.PI * 2, true);
  s.holes.push(p);
  return s;
}

function extrudeCenteredX(shape, depth, bevel = 0.02) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    steps: 1,
    curveSegments: 64,
  });
  geo.rotateY(-Math.PI / 2);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(-(bb.min.x + bb.max.x) / 2, 0, 0);
  return geo;
}

function makeWebGeometry() {
  const pts = [];
  const n1 = 28, n2 = 24;
  for (let i = 0; i <= n1; i++) {
    const a = (-20 + 220 * i / n1) * DEG;
    pts.push([0.62 * Math.cos(a), 1 + 0.62 * Math.sin(a)]);
  }
  for (let i = 0; i <= n2; i++) {
    const a = (205 + 130 * i / n2) * DEG;
    pts.push([1.42 * Math.cos(a), 1.42 * Math.sin(a)]);
  }
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return extrudeCenteredX(s, 0.32, 0.03);
}

function makeCapGeometry() {
  const pts = [[-0.75, -0.85], [0.75, -0.85], [0.75, 0], [0.45, 0]];
  const N = 24;
  for (let i = 1; i <= N; i++) {
    const a = -Math.PI * i / N;
    pts.push([0.45 * Math.cos(a), 0.45 * Math.sin(a)]);
  }
  pts.push([-0.75, 0]);
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return extrudeCenteredX(s, 0.5, 0.02);
}

export function buildCrank() {
  const root = new THREE.Group();
  const crank = new THREE.Group();
  const caps = new THREE.Group();
  root.add(crank);
  root.add(caps);

  const matWeb = toon({ color: '#d9dce0' });
  const matJournal = toon({ color: '#eceef0' });
  const matFly = toon({ color: '#d6d9dd' });
  const matCap = toon({ color: '#cfd3d7' });
  const matRed = toon({ color: '#c8321f' });

  const journalGeo = cylX(0.42, 1.3, 48);
  for (const x of [-5.4, -2.7, 0, 2.7, 5.4]) {
    const m = new THREE.Mesh(journalGeo, matJournal);
    m.position.x = x;
    ink(m);
    crank.add(m);
  }

  const nose = new THREE.Mesh(cylX(0.3, 0.9, 48), matJournal);
  nose.position.x = -6.45;
  ink(nose);
  crank.add(nose);

  const flange = new THREE.Mesh(cylX(0.75, 0.2, 48), matJournal);
  flange.position.x = 6.15;
  ink(flange);
  crank.add(flange);

  const pinGeo = cylX(0.38, 0.72, 48);
  for (const c of CYL) {
    const a = c.offset * DEG;
    const m = new THREE.Mesh(pinGeo, matJournal);
    m.position.set(c.x, G.r * Math.cos(a), G.r * Math.sin(a));
    ink(m);
    crank.add(m);
  }

  const webGeo = makeWebGeometry();
  for (const c of CYL) {
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(webGeo, matWeb);
      m.position.x = c.x + side * 0.52;
      m.rotation.x = c.offset * DEG;
      ink(m);
      crank.add(m);
    }
  }

  const flyHoles = [];
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    flyHoles.push({ x: 1.45 * Math.cos(a), y: 1.45 * Math.sin(a), r: 0.2 });
  }
  const coreGeo = extrudeCenteredX(discShape(2.3, flyHoles), 0.35, 0.015);
  const core = new THREE.Mesh(coreGeo, matFly);
  core.position.x = 6.425;
  ink(core);
  crank.add(core);

  const ringGeo = extrudeCenteredX(ringShape(2.18, 1.85), 0.06, 0.008);
  const ring = new THREE.Mesh(ringGeo, matFly);
  ring.position.x = 6.63;
  ink(ring);
  crank.add(ring);

  const hub = new THREE.Mesh(cylX(0.72, 0.06, 48), matFly);
  hub.position.x = 6.63;
  ink(hub);
  crank.add(hub);

  const boltGeo = cylX(0.085, 0.04, 6);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const m = new THREE.Mesh(boltGeo, matCap);
    m.position.set(6.68, 0.5 * Math.cos(a), 0.5 * Math.sin(a));
    ink(m);
    crank.add(m);
  }

  const toothGeo = new THREE.BoxGeometry(0.18, 0.13, 0.11);
  const teeth = new THREE.InstancedMesh(toothGeo, matFly, 96);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 96; i++) {
    const a = i * Math.PI * 2 / 96;
    dummy.position.set(6.51, 2.365 * Math.cos(a), 2.365 * Math.sin(a));
    dummy.rotation.set(a, 0, 0);
    dummy.updateMatrix();
    teeth.setMatrixAt(i, dummy.matrix);
  }
  teeth.instanceMatrix.needsUpdate = true;
  ink(teeth);
  crank.add(teeth);

  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.07), matRed);
  mark.position.set(6.67, 1.95, 0);
  crank.add(mark);

  const capGeo = makeCapGeometry();
  const capBoltGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.12, 6);
  for (const x of [-5.4, -2.7, 0, 2.7, 5.4]) {
    const m = new THREE.Mesh(capGeo, matCap);
    m.position.x = x;
    ink(m);
    caps.add(m);
    for (const z of [-0.55, 0.55]) {
      const b = new THREE.Mesh(capBoltGeo, matCap);
      b.position.set(x, -0.91, z);
      ink(b);
      caps.add(b);
    }
  }

  function update(s) {
    crank.rotation.x = s.A * DEG;
  }

  const anchors = {
    crankshaft: new THREE.Vector3(0.2, 0.1, 0.45),
    flywheel: new THREE.Vector3(6.7, 1.4, 1.5),
  };

  return { group: root, update, anchors };
}
