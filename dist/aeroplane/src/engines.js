import * as THREE from 'three';
import { toon } from './materials.js';
import { ink } from './materials.js';
import { lathe, loft, merge, cyl, tube } from './geom.js';

function smoothstep(a, b, v) {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function flattenY(geo, gate) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    if (y < 0) {
      let f = 1 - 0.05 * smoothstep(0.2, 1.1, -y) * smoothstep(2.5, 4.5, x);
      if (gate) f = 1 + (f - 1) * gate(x);
      pos.setY(i, y * f);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function makeAnnulus(inner, outer, x, material) {
  const geo = new THREE.RingGeometry(inner, outer, 32);
  geo.rotateY(Math.PI / 2);
  geo.translate(x, 0, 0);
  return ink(new THREE.Mesh(geo, material));
}

function makeBlurDisc(radius, x, material) {
  const geo = new THREE.CircleGeometry(radius, 32);
  geo.rotateY(Math.PI / 2);
  geo.translate(x, 0, 0);
  const mesh = new THREE.Mesh(geo, material);
  mesh.visible = false;
  return mesh;
}

function makeFanBlade() {
  const stations = [0.30, 0.45, 0.60, 0.75, 0.865];
  const rings = [];
  const deg = Math.PI / 180;
  for (let i = 0; i < stations.length; i++) {
    const r = stations[i];
    const t = (r - 0.30) / (0.865 - 0.30);
    const beta = (28 + (62 - 28) * t) * deg;
    const chord = 0.22 + 0.13 * t;
    const thick = 0.025 * (1 - t) + 0.010 * t;
    const sweep = 0.08 * t;
    const xCenter = 4.9;
    const cosB = Math.cos(beta);
    const sinB = Math.sin(beta);
    const cx = xCenter;
    const cy = r;
    const cz = sweep;
    const halfC = chord * 0.5;
    const halfT = thick * 0.5;
    const lex = cx - halfC * cosB;
    const lez = cz - halfC * sinB;
    const tex = cx + halfC * cosB;
    const tez = cz + halfC * sinB;
    const nx = sinB;
    const nz = -cosB;
    const p0 = [lex + halfT * nx, cy, lez + halfT * nz];
    const p1 = [tex + halfT * nx, cy, tez + halfT * nz];
    const p2 = [tex - halfT * nx, cy, tez - halfT * nz];
    const p3 = [lex - halfT * nx, cy, lez - halfT * nz];
    rings.push([p0, p1, p2, p3]);
  }
  return loft(rings, { closed: true, capStart: true, capEnd: true, smooth: true });
}

function makeFan() {
  const bladeGeo = makeFanBlade();
  const geos = [];
  const m = new THREE.Matrix4();
  for (let i = 0; i < 24; i++) {
    const g = bladeGeo.clone();
    m.makeRotationX((i * Math.PI * 2) / 24);
    g.applyMatrix4(m);
    geos.push(g);
  }
  const fanGeo = merge(geos);
  const mat = toon({ color: '#aab1b8', shade: '#8b939b' });
  return ink(new THREE.Mesh(fanGeo, mat));
}

function makeSpinner() {
  const profile = [
    [5.50, 0.001],
    [5.45, 0.08],
    [5.30, 0.18],
    [5.10, 0.26],
    [4.98, 0.30],
  ];
  const geo = lathe(profile, 24);
  const mat = toon({ color: '#5b636b' });
  return ink(new THREE.Mesh(geo, mat));
}

function makeSpiral() {
  function rCone(x) {
    if (x >= 5.30) return 0.08 + (0.10 * (5.45 - x)) / 0.15;
    if (x >= 5.10) return 0.18 + (0.08 * (5.30 - x)) / 0.20;
    return 0.26 + (0.04 * (5.10 - x)) / 0.12;
  }
  const points = [];
  const N = 40;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const x = 5.45 - t * 0.40;
    const r = rCone(x) + 0.008;
    const angle = t * Math.PI * 2 * 1.2;
    points.push(new THREE.Vector3(x, r * Math.cos(angle), r * Math.sin(angle)));
  }
  const geo = tube(points, 0.012, 6);
  const mat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  return ink(new THREE.Mesh(geo, mat));
}

function makeDarkDisc(x, radius) {
  const geo = cyl(
    new THREE.Vector3(x, 0, 0),
    new THREE.Vector3(x - 0.01, 0, 0),
    radius,
    radius,
    24
  );
  const mat = toon({ color: '#3b4148' });
  return ink(new THREE.Mesh(geo, mat));
}

function makeCoreCowl() {
  const profile = [
    [2.6, 0.80],
    [1.55, 0.72],
    [0.9, 0.58],
    [0.45, 0.47],
  ];
  const geo = lathe(profile, 24);
  const mat = toon({ color: '#e6e8ea' });
  return ink(new THREE.Mesh(geo, mat));
}

function makeExhaustPlug() {
  const profile = [
    [0.75, 0.30],
    [0.0, 0.20],
    [-0.35, 0.02],
  ];
  const geo = lathe(profile, 20);
  const mat = toon({ color: '#5b636b' });
  return ink(new THREE.Mesh(geo, mat));
}

function makePylon() {
  const xs = [4.3, 3.5, 2.8, 2.0, 1.2, 0.7, 0.0, -0.8, -1.6];
  const rings = [];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    let yLower;
    let yUpper;
    if (x >= 0.7) {
      yLower = 0.95;
    } else {
      yLower = 0.95 + (0.30 * (0.7 - x)) / 2.3;
    }
    if (x <= 2.0) {
      yUpper = 1.25;
    } else {
      yUpper = 0.95 + (0.30 * (x - 4.3)) / (2.0 - 4.3);
    }
    const yc = (yLower + yUpper) * 0.5;
    let h = (yUpper - yLower) * 0.5;
    if (h < 0.002) h = 0.002;
    const w = 0.34 * (h / 0.15);
    const ring = [];
    const seg = 8;
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const y = yc + h * Math.cos(a);
      const z = (w * 0.5) * Math.sin(a);
      ring.push([x, y, z]);
    }
    rings.push(ring);
  }
  const geo = loft(rings, { closed: true, capStart: true, capEnd: true, smooth: true });
  const mat = toon({ color: '#e6e8ea' });
  return ink(new THREE.Mesh(geo, mat));
}

function makeStrake(inboardSign) {
  const zc = inboardSign * 0.7;
  const t = 0.04;
  const z0 = zc - t / 2;
  const z1 = zc + t / 2;
  const verts = [
    4.3, 1.0, z0,
    3.5, 1.0, z0,
    3.9, 1.28, z0,
    4.3, 1.0, z1,
    3.5, 1.0, z1,
    3.9, 1.28, z1,
  ];
  const indices = [
    0, 1, 2,
    3, 5, 4,
    0, 3, 4, 0, 4, 1,
    0, 2, 5, 0, 5, 3,
    1, 4, 5, 1, 5, 2,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = toon({ color: '#e6e8ea' });
  return ink(new THREE.Mesh(geo, mat));
}

function makeMaintenancePanel(side) {
  const geo = new THREE.CircleGeometry(0.15, 16);
  geo.scale(1.6, 1.0, 1.0);
  if (side < 0) geo.rotateY(Math.PI);
  geo.translate(3.0, 0.0, side * 1.22);
  const mat = toon({ color: '#c9ced3', side: THREE.DoubleSide });
  return ink(new THREE.Mesh(geo, mat));
}

function buildEngine(side) {
  const group = new THREE.Group();
  group.position.set(0, -2.15, side * 5.75);
  group.rotation.z = (1.5 * Math.PI) / 180;

  const cowlMat = toon({ color: '#e6e8ea' });
  const lipMat = toon({ color: '#f4f5f6' });
  const ductMat = toon({ color: '#c9ced3', side: THREE.DoubleSide });
  const darkMat = toon({ color: '#3b4148' });

  const inletProfile = [
    [5.95, 0.93],
    [5.75, 1.06],
    [5.2, 1.17],
    [4.4, 1.22],
    [4.35, 1.2195],
  ];
  const inletGeo = flattenY(lathe(inletProfile, 32));
  group.add(ink(new THREE.Mesh(inletGeo, cowlMat)));

  const fanCowlProfile = [
    [4.35, 1.2195],
    [3.4, 1.21],
    [2.95, 1.17318],
  ];
  const fanCowlGeo = flattenY(lathe(fanCowlProfile, 32));
  group.add(ink(new THREE.Mesh(fanCowlGeo, cowlMat)));

  const revProfile = [
    [2.95, 1.17318],
    [2.3, 1.12],
    [1.55, 0.98],
  ];
  const revGeo = flattenY(lathe(revProfile, 32));
  group.add(ink(new THREE.Mesh(revGeo, cowlMat)));

  const lipProfile = [
    [5.95, 0.942],
    [5.75, 1.072],
    [5.62, 1.098],
    [5.62, 1.074],
    [5.75, 1.048],
    [5.95, 0.918],
    [5.95, 0.942],
  ];
  const lipGeo = flattenY(lathe(lipProfile, 32));
  group.add(ink(new THREE.Mesh(lipGeo, lipMat)));

  const ductProfile = [
    [5.95, 0.93],
    [5.6, 0.915],
    [5.3, 0.90],
    [5.05, 0.89],
    [4.95, 0.88],
  ];
  const ductGeo = flattenY(lathe(ductProfile, 32), (x) => smoothstep(5.05, 5.3, x));
  group.add(ink(new THREE.Mesh(ductGeo, ductMat)));

  const fanGroup = new THREE.Group();
  fanGroup.add(makeFan());
  fanGroup.add(makeSpinner());
  fanGroup.add(makeSpiral());
  group.add(fanGroup);

  group.add(makeDarkDisc(4.72, 0.88));
  group.add(makeCoreCowl());
  group.add(makeExhaustPlug());
  group.add(makeAnnulus(0.72, 0.98, 1.55, darkMat));
  group.add(makeAnnulus(0.2236, 0.47, 0.45, darkMat));
  group.add(makePylon());

  const inboardSign = -side;
  group.add(makeStrake(inboardSign));
  group.add(makeMaintenancePanel(side));

  const blurMat = new THREE.MeshBasicMaterial({
    color: '#8f979f',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const blurMesh = makeBlurDisc(0.86, 5.0, blurMat);
  group.add(blurMesh);

  return { group, fanGroup, blurMesh };
}

export function buildEngines() {
  const group = new THREE.Group();
  const port = buildEngine(-1);
  const starboard = buildEngine(1);
  group.add(port.group);
  group.add(starboard.group);

  const fanGroups = [port.fanGroup, starboard.fanGroup];
  const blurMeshes = [port.blurMesh, starboard.blurMesh];
  let fanAngle = 0;

  const anchors = {
    engine: new THREE.Vector3(3.9, -1.75, -6.85),
    fan: new THREE.Vector3(5.2, -2.15, -5.75),
    pylon: new THREE.Vector3(2.4, -1.0, -5.92),
    nozzle: new THREE.Vector3(1.2, -2.15, -5.75),
  };

  function update(S) {
    fanAngle += S.dt * (2 + 26 * S.n1);
    fanGroups[0].rotation.x = fanAngle;
    fanGroups[1].rotation.x = fanAngle + 0.4;
    const op = S.n1 > 0.75 ? Math.min(0.35, ((S.n1 - 0.75) / 0.25) * 0.35) : 0;
    for (let i = 0; i < 2; i++) {
      blurMeshes[i].material.opacity = op;
      blurMeshes[i].visible = op > 0.001;
    }
  }

  return { group, update, anchors };
}
