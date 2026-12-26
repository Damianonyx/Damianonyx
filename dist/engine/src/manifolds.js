import * as THREE from 'three';
import { G, CYL, theta, DEG } from './cycle.js';
import { toon, ghost, ink } from './materials.js';

export const PIPE = { runner: 0.27, header: 0.25, collector: 0.36, plenum: 0.75 };

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function exhaustPulse(th) {
  const u = (th - 487) / (640 - 487);
  if (u <= 0 || u >= 1) return 0;
  const s = Math.sin(Math.PI * u);
  return s * s;
}
function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export function buildManifolds() {
  const group = new THREE.Group();
  const paths = { intake: [], exhaust: [] };
  const headerMats = [];

  const flangeMat = toon({ color: '#d5d9dd' });
  const solidMat = toon({ color: '#e6e8ea', side: THREE.DoubleSide });
  const boltMat = toon({ color: '#c4c8cd' });
  const ghostMat = ghost({ color: '#dfe3e6', opacity: 0.28 });
  const heatBase = ghost({ color: '#dfe3e6', opacity: 0.28, heat: true });

  const boltGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.08, 6);
  boltGeo.rotateX(Math.PI / 2);

  function addBolt(x, y, z) {
    const m = new THREE.Mesh(boltGeo, boltMat);
    m.position.set(x, y, z);
    ink(m);
    group.add(m);
  }

  // ---- intake plenum (see-through capsule along X) ----
  const plenumGeo = new THREE.CapsuleGeometry(PIPE.plenum, 8.1, 8, 48);
  plenumGeo.rotateZ(Math.PI / 2);
  const plenum = new THREE.Mesh(plenumGeo, ghostMat);
  plenum.position.set(0.2, 9.3, -3.6);
  ink(plenum, 'ghost');
  group.add(plenum);

  // ---- intake runners + flanges ----
  for (let i = 0; i < 4; i++) {
    const x = CYL[i].x;
    const pts = [
      new THREE.Vector3(x, 8.85, -3.45),
      new THREE.Vector3(x, 8.0, -3.35),
      new THREE.Vector3(x, 7.0, -2.75),
      new THREE.Vector3(x, 6.35, -2.0),
      new THREE.Vector3(x, 5.95, -1.05),
      new THREE.Vector3(x, 5.62, -0.62),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const geo = new THREE.TubeGeometry(curve, 80, PIPE.runner, 20, false);
    const mesh = new THREE.Mesh(geo, ghostMat);
    ink(mesh, 'ghost');
    group.add(mesh);

    const shape = roundedRectShape(1.1, 0.8, 0.08);
    const fg = new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false, curveSegments: 8 });
    const fm = new THREE.Mesh(fg, flangeMat);
    fm.position.set(x, 6.35, -2.0);
    ink(fm);
    group.add(fm);
    addBolt(x - 0.35, 6.35, -1.86);
    addBolt(x + 0.35, 6.35, -1.86);
  }

  // ---- throttle body (solid tube, axis X, open both ends) ----
  const tbProfile = [
    new THREE.Vector2(0.5, -0.425),
    new THREE.Vector2(0.62, -0.425),
    new THREE.Vector2(0.62, 0.425),
    new THREE.Vector2(0.5, 0.425),
    new THREE.Vector2(0.5, -0.425),
  ];
  const tbGeo = new THREE.LatheGeometry(tbProfile, 48);
  tbGeo.rotateZ(-Math.PI / 2);
  const tb = new THREE.Mesh(tbGeo, solidMat);
  tb.position.set(5.575, 9.3, -3.6);
  ink(tb);
  group.add(tb);

  // ---- bell mouth ----
  const bmProfile = [
    new THREE.Vector2(0.55, 0),
    new THREE.Vector2(0.56, 0.05),
    new THREE.Vector2(0.62, 0.2),
    new THREE.Vector2(0.72, 0.4),
    new THREE.Vector2(0.82, 0.6),
    new THREE.Vector2(0.85, 0.7),
  ];
  const bmGeo = new THREE.LatheGeometry(bmProfile, 48);
  bmGeo.rotateZ(-Math.PI / 2);
  const bm = new THREE.Mesh(bmGeo, solidMat);
  bm.position.set(6.0, 9.3, -3.6);
  ink(bm);
  group.add(bm);

  // ---- butterfly, spindle, pulley, lever (turn together about Y) ----
  const butterfly = new THREE.Group();
  butterfly.position.set(5.6, 9.3, -3.6);

  const discGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.05, 48);
  discGeo.rotateZ(Math.PI / 2);
  const disc = new THREE.Mesh(discGeo, solidMat);
  ink(disc);
  butterfly.add(disc);

  const spindleGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.5, 16);
  const spindle = new THREE.Mesh(spindleGeo, solidMat);
  spindle.position.set(0, 0.05, 0);
  ink(spindle);
  butterfly.add(spindle);

  const pulleyGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.12, 24);
  const pulley = new THREE.Mesh(pulleyGeo, solidMat);
  pulley.position.set(0, 0.8, 0);
  ink(pulley);
  butterfly.add(pulley);

  const leverGeo = new THREE.BoxGeometry(0.5, 0.06, 0.08);
  const lever = new THREE.Mesh(leverGeo, solidMat);
  lever.position.set(0.25, 0.74, 0);
  ink(lever);
  butterfly.add(lever);

  group.add(butterfly);

  // ---- exhaust headers (see-through, per-header heat material) ----
  for (let i = 0; i < 4; i++) {
    const x = CYL[i].x;
    const pts = [
      new THREE.Vector3(x, 5.62, 0.62),
      new THREE.Vector3(x, 5.95, 1.1),
      new THREE.Vector3(x - 0.02, 6.0, 1.75),
      new THREE.Vector3(x - 0.12, 5.75, 2.35),
      new THREE.Vector3(x - 0.24, 5.0, 2.62),
      new THREE.Vector3(x - 0.25, 3.0, 2.62),
      new THREE.Vector3(x - 0.25, 0.5, 2.62),
      new THREE.Vector3(x - 0.25, -1.4, 2.62),
      new THREE.Vector3(x - 0.1, -2.15, 2.62),
      new THREE.Vector3(x + 0.35, -2.5, 2.62),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const geo = new THREE.TubeGeometry(curve, 100, PIPE.header, 20, false);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const heat = new Float32Array(pos.count);
    for (let v = 0; v < pos.count; v++) {
      heat[v] = 1.0 - 0.28 * smoothstep(0, 0.8, uv.getX(v));
    }
    geo.setAttribute('aHeat', new THREE.BufferAttribute(heat, 1));

    const mat = heatBase.clone();
    const mesh = new THREE.Mesh(geo, mat);
    ink(mesh, 'ghost');
    group.add(mesh);
    headerMats.push(mat);

    const shape = roundedRectShape(1.1, 0.8, 0.08);
    const fg = new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false, curveSegments: 8 });
    const fm = new THREE.Mesh(fg, flangeMat);
    fm.position.set(x, 6.0, 1.9);
    ink(fm);
    group.add(fm);
    addBolt(x - 0.35, 6.0, 2.04);
    addBolt(x + 0.35, 6.0, 2.04);
  }

  // ---- collector (closed rounded end at -4.6, open at 7.6) ----
  const collProfile = [
    new THREE.Vector2(0.0, -4.6),
    new THREE.Vector2(0.1, -4.59),
    new THREE.Vector2(0.2, -4.55),
    new THREE.Vector2(0.28, -4.48),
    new THREE.Vector2(0.34, -4.36),
    new THREE.Vector2(0.36, -4.2),
    new THREE.Vector2(0.36, 7.6),
  ];
  const collGeo = new THREE.LatheGeometry(collProfile, 48);
  collGeo.rotateZ(-Math.PI / 2);
  {
    const pos = collGeo.attributes.position;
    const heat = new Float32Array(pos.count);
    for (let v = 0; v < pos.count; v++) {
      const u = clamp((pos.getX(v) + 4.6) / (7.6 + 4.6), 0, 1);
      heat[v] = 0.6 + (0.15 - 0.6) * u;
    }
    collGeo.setAttribute('aHeat', new THREE.BufferAttribute(heat, 1));
  }
  const collectorMat = heatBase.clone();
  const collector = new THREE.Mesh(collGeo, collectorMat);
  collector.position.set(0, -2.5, 2.62);
  ink(collector, 'ghost');
  group.add(collector);

  // ---- tail pipe (open end) ----
  const tailProfile = [
    new THREE.Vector2(0.45, 7.6),
    new THREE.Vector2(0.45, 8.9),
  ];
  const tailGeo = new THREE.LatheGeometry(tailProfile, 48);
  tailGeo.rotateZ(-Math.PI / 2);
  {
    const pos = tailGeo.attributes.position;
    const heat = new Float32Array(pos.count).fill(0.12);
    tailGeo.setAttribute('aHeat', new THREE.BufferAttribute(heat, 1));
  }
  const tailMat = heatBase.clone();
  const tail = new THREE.Mesh(tailGeo, tailMat);
  tail.position.set(0, -2.5, 2.62);
  ink(tail, 'ghost');
  group.add(tail);

  // ---- collector flange ring ----
  const ringGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.12, 48, 1, true);
  ringGeo.rotateZ(Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, flangeMat);
  ring.position.set(6.6, -2.5, 2.62);
  ink(ring);
  group.add(ring);

  // ---- gas paths ----
  for (let i = 0; i < 4; i++) {
    const x = CYL[i].x;
    const intakePts = [
      new THREE.Vector3(6.9, 9.3, -3.6),
      new THREE.Vector3(5.6, 9.3, -3.6),
      new THREE.Vector3(5.0, 9.3, -3.6),
      new THREE.Vector3(x + 0.8, 9.3, -3.6),
      new THREE.Vector3(x, 9.3, -3.6),
      new THREE.Vector3(x, 8.85, -3.45),
      new THREE.Vector3(x, 8.0, -3.35),
      new THREE.Vector3(x, 7.0, -2.75),
      new THREE.Vector3(x, 6.35, -2.0),
      new THREE.Vector3(x, 5.95, -1.05),
      new THREE.Vector3(x, 5.62, -0.62),
      new THREE.Vector3(x - G.seatX, 5.55, -0.5),
      new THREE.Vector3(x - G.seatX, G.seatY, -G.seatZ),
    ];
    paths.intake.push(new THREE.CatmullRomCurve3(intakePts, false, 'centripetal'));

    const exPts = [
      new THREE.Vector3(x + G.seatX, G.seatY, G.seatZ),
      new THREE.Vector3(x, 5.62, 0.62),
      new THREE.Vector3(x, 5.95, 1.1),
      new THREE.Vector3(x - 0.02, 6.0, 1.75),
      new THREE.Vector3(x - 0.12, 5.75, 2.35),
      new THREE.Vector3(x - 0.24, 5.0, 2.62),
      new THREE.Vector3(x - 0.25, 3.0, 2.62),
      new THREE.Vector3(x - 0.25, 0.5, 2.62),
      new THREE.Vector3(x - 0.25, -1.4, 2.62),
      new THREE.Vector3(x - 0.1, -2.15, 2.62),
      new THREE.Vector3(x + 0.35, -2.5, 2.62),
    ];
    const entryX = x + 0.35;
    const xs = [0, 2, 4, 6, 7.6, 8.9, 9.4].filter(v => v > entryX + 0.05);
    for (const v of xs) exPts.push(new THREE.Vector3(v, -2.5, 2.62));
    paths.exhaust.push(new THREE.CatmullRomCurve3(exPts, false, 'centripetal'));
  }

  const anchors = {
    intake: new THREE.Vector3(-1.2, 9.95, -3.2),
    throttle: new THREE.Vector3(5.6, 9.95, -3.6),
    exhaust: new THREE.Vector3(4.0, 1.6, 2.75),
  };

  function update(s) {
    butterfly.rotation.y = lerp(6, 86, s.throttle) * DEG;
    for (let i = 0; i < 4; i++) {
      const th = theta(s.A, i);
      const p = exhaustPulse(th);
      headerMats[i].uniforms.uHeat.value = s.heat * (0.86 + 0.14 * p);
    }
    collectorMat.uniforms.uHeat.value = s.heat;
    tailMat.uniforms.uHeat.value = s.heat;
  }

  return { group, update, anchors, paths };
}
