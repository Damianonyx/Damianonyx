import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRACK } from './track.js';
import { box, boxB, cyl } from './geo.js';

const _m = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();

function setGeoColor(geo, color) {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function coloredBox(w, h, d, color) {
  return setGeoColor(box(w, h, d), color);
}

function mergeParts(parts) {
  const list = [];
  for (const g of parts) list.push(g.index ? g.toNonIndexed() : g);
  const merged = mergeGeometries(list);
  for (let i = 0; i < list.length; i++) if (list[i] !== parts[i]) list[i].dispose();
  return merged;
}

function makeCanopy(radius, height, gores) {
  const pos = [], col = [], uv = [];
  const cA = [1, 1, 1], cB = [0.22, 0.22, 0.22];
  for (let i = 0; i < gores; i++) {
    const a0 = (i / gores) * Math.PI * 2;
    const a1 = ((i + 1) / gores) * Math.PI * 2;
    const x0 = Math.cos(a0) * radius, z0 = Math.sin(a0) * radius;
    const x1 = Math.cos(a1) * radius, z1 = Math.sin(a1) * radius;
    const c = (i % 2 === 0) ? cA : cB;
    pos.push(0, height, 0, x0, 0, z0, x1, 0, z1);
    col.push(c[0], c[1], c[2], c[0], c[1], c[2], c[0], c[1], c[2]);
    uv.push(0.5, 1, 0, 0, 1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function makeTowel() {
  const g = new THREE.PlaneGeometry(1.8, 0.8, 8, 1);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const stripe = Math.floor((x + 0.9) / 0.225) % 2;
    const v = stripe ? 0.2 : 1;
    col[i * 3] = v; col[i * 3 + 1] = v; col[i * 3 + 2] = v;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function makeBall() {
  const g = new THREE.SphereGeometry(0.25, 12, 8);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const panel = Math.floor((a + Math.PI) / (Math.PI * 2 / 6)) % 2;
    const v = panel ? 0.2 : 1;
    col[i * 3] = v; col[i * 3 + 1] = v; col[i * 3 + 2] = v;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function makeSurfboard() {
  const parts = [];
  const board = new THREE.SphereGeometry(1, 12, 8);
  board.scale(0.25, 1.0, 0.06);
  setGeoColor(board, 0xffffff);
  parts.push(board);
  const fin = coloredBox(0.04, 0.25, 0.15, 0x222222);
  fin.translate(0, -0.9, -0.05);
  parts.push(fin);
  return mergeParts(parts);
}

function makeLounger() {
  const parts = [];
  const frame = coloredBox(0.7, 0.06, 1.9, 0x222222); frame.translate(0, 0.25, 0); parts.push(frame);
  const cush = coloredBox(0.6, 0.08, 1.8, 0xffffff); cush.rotateX(-0.35); cush.translate(0, 0.32, -0.1); parts.push(cush);
  const l1 = coloredBox(0.06, 0.25, 0.06, 0x222222); l1.translate(-0.3, 0.125, 0.7); parts.push(l1);
  const l2 = coloredBox(0.06, 0.25, 0.06, 0x222222); l2.translate(0.3, 0.125, 0.7); parts.push(l2);
  const l3 = coloredBox(0.06, 0.25, 0.06, 0x222222); l3.translate(-0.3, 0.125, -0.7); parts.push(l3);
  const l4 = coloredBox(0.06, 0.25, 0.06, 0x222222); l4.translate(0.3, 0.125, -0.7); parts.push(l4);
  return mergeParts(parts);
}

function makeSpectator() {
  const parts = [];
  const skin = 0xd9a066, shirt = 0xffffff, pants = 0x2a2a3a, hair = 0x2a1a10;
  const l1 = coloredBox(0.12, 0.5, 0.12, pants); l1.translate(-0.1, 0.25, 0); parts.push(l1);
  const l2 = coloredBox(0.12, 0.5, 0.12, pants); l2.translate(0.1, 0.25, 0); parts.push(l2);
  const torso = coloredBox(0.36, 0.5, 0.22, shirt); torso.translate(0, 0.75, 0); parts.push(torso);
  const head = new THREE.SphereGeometry(0.11, 8, 6); head.translate(0, 1.12, 0); setGeoColor(head, skin); parts.push(head);
  const hairG = new THREE.SphereGeometry(0.115, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.5); hairG.translate(0, 1.14, 0); setGeoColor(hairG, hair); parts.push(hairG);
  const a1 = coloredBox(0.09, 0.42, 0.09, shirt); a1.rotateZ(0.6); a1.translate(-0.26, 0.95, 0); parts.push(a1);
  const a2 = coloredBox(0.09, 0.42, 0.09, shirt); a2.rotateZ(-0.6); a2.translate(0.26, 0.95, 0); parts.push(a2);
  const h1 = new THREE.SphereGeometry(0.05, 6, 4); h1.translate(-0.38, 1.12, 0); setGeoColor(h1, skin); parts.push(h1);
  const h2 = new THREE.SphereGeometry(0.05, 6, 4); h2.translate(0.38, 1.12, 0); setGeoColor(h2, skin); parts.push(h2);
  return mergeParts(parts);
}

function makeBoat() {
  const parts = [];
  const hull = new THREE.SphereGeometry(1, 12, 8); hull.scale(0.9, 0.5, 2.4); hull.translate(0, 0.3, 0); setGeoColor(hull, 0xffffff); parts.push(hull);
  const cab = coloredBox(1.2, 0.8, 1.6, 0xffffff); cab.translate(0, 0.8, -0.2); parts.push(cab);
  const mast = cyl(0.04, 0.04, 3.0, 6); mast.translate(0, 1.5, 1.2); setGeoColor(mast, 0x888888); parts.push(mast);
  return mergeParts(parts);
}

function makeBlimpBody() {
  const parts = [];
  const gond = coloredBox(2.0, 1.2, 4.0, 0x333344); gond.translate(0, -5.6, 0); parts.push(gond);
  const f1 = coloredBox(0.15, 2.5, 2.0, 0xff3b6b); f1.translate(0, 0, -15); parts.push(f1);
  const f2 = coloredBox(3.0, 0.15, 2.0, 0xff3b6b); f2.translate(0, 0, -15); parts.push(f2);
  const tail = new THREE.SphereGeometry(1, 12, 8); tail.scale(2.5, 2.5, 4); tail.translate(0, 0, -14); setGeoColor(tail, 0xe8e8ee); parts.push(tail);
  return mergeParts(parts);
}

function makeBlimpPanel(side) {
  const segU = 32, segV = 8;
  const positions = [], uvs = [], indices = [];
  const panelLength = 25.0;
  const panelAngle = 1.12;
  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const z = -side * (u - 0.5) * panelLength;
    const radial = Math.sqrt(Math.max(0.08, 1.0 - (z / 16.0) * (z / 16.0)));
    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      const a = (v - 0.5) * panelAngle;
      const r = 5.08 * radial;
      positions.push(side * r * Math.cos(a), r * Math.sin(a), z);
      uvs.push(u, v);
    }
  }
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * (segV + 1) + j;
      const b = (i + 1) * (segV + 1) + j;
      const c = a + 1;
      const d = b + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function makeBlimpTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#e8e8ee'; g.fillRect(0, 0, 1024, 256);
  g.fillStyle = '#ff3b6b'; g.fillRect(0, 0, 1024, 40); g.fillRect(0, 216, 1024, 40);
  g.fillStyle = '#22d3ee'; g.fillRect(0, 40, 1024, 12); g.fillRect(0, 204, 1024, 12);
  g.fillStyle = '#111827'; g.font = 'bold 110px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('MIAMI VELOCITY', 512, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

function setInstance(mesh, i, x, y, z, ry, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) {
  _euler.set(rx, ry, rz, 'YXZ');
  _quat.setFromEuler(_euler);
  _pos.set(x, y, z);
  _scale.set(sx, sy, sz);
  _m.compose(_pos, _quat, _scale);
  mesh.setMatrixAt(i, _m);
}

export function buildBeach(ctx) {
  const { scene, mats, batch, rng, tex } = ctx;

  function guard(x, z, minD = 10.6) {
    const p = TRACK.project(x, z);
    return Math.abs(p.d) >= minD;
  }

  function findBeachSpot(s, d) {
    for (let k = 0; k < 6; k++) {
      const dd = d + (k - 2.5) * 1.5;
      const p = TRACK.point(s, dd);
      const c = TRACK.coast(p.x, p.z);
      if (c >= 8 && c <= 32) return { x: p.x, z: p.z, y: TRACK.groundY(p.x, p.z) };
    }
    const p = TRACK.point(s, d);
    return { x: p.x, z: p.z, y: TRACK.groundY(p.x, p.z) };
  }

  function makeBase(x, z, ry) {
    return new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0, z);
  }

  function addPart(base, geo, x, y, z, rx, ry, rz, color) {
    const e = new THREE.Euler(rx || 0, ry || 0, rz || 0, 'YXZ');
    const q = new THREE.Quaternion().setFromEuler(e);
    const local = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    const world = new THREE.Matrix4().multiplyMatrices(base, local);
    batch.add('paint', geo, { matrix: world, color });
  }

  function addBeam(base, ax, ay, az, bx, by, bz, width, color) {
    const start = new THREE.Vector3(ax, ay, az);
    const end = new THREE.Vector3(bx, by, bz);
    const direction = end.clone().sub(start);
    const length = direction.length();
    if (length < 0.0001) return;
    const midpoint = start.clone().add(end).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    const local = new THREE.Matrix4().compose(midpoint, q, new THREE.Vector3(1, length, 1));
    const world = new THREE.Matrix4().multiplyMatrices(base, local);
    batch.add('paint', box(width, 1, width), { matrix: world, color });
  }

  function addPanel(base, geometry, material, x, y, z, ry = 0) {
    const local = new THREE.Matrix4().makeRotationY(ry);
    local.setPosition(x, y, z);
    const world = new THREE.Matrix4().multiplyMatrices(base, local);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.applyMatrix4(world);
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }

  // ---- Lifeguard towers ----
  const towerPalettes = [
    { wall: 0xff6b9d, roof: 0x22d3ee, accent: 0xffe066, stilt: 0x8a5a2b },
    { wall: 0xffd166, roof: 0xff6b6b, accent: 0x06d6a0, stilt: 0x8a5a2b },
    { wall: 0x4cc9f0, roof: 0xffffff, accent: 0xff3b6b, stilt: 0x8a5a2b },
    { wall: 0x06d6a0, roof: 0xffe066, accent: 0x4cc9f0, stilt: 0x8a5a2b },
    { wall: 0xb388ff, roof: 0xff6b9d, accent: 0xffe066, stilt: 0x8a5a2b },
  ];
  const rescueBoardGeo = makeSurfboard();
  const towerS = [120, 260, 400, 540, 680];
  for (let ti = 0; ti < 5; ti++) {
    const s = towerS[ti];
    const spot = findBeachSpot(s, 27);
    const t = TRACK.at(s);
    const ry = Math.atan2(t.tx, t.tz);
    const base = makeBase(spot.x, spot.z, ry);
    const pal = towerPalettes[ti];
    for (const sx of [-1.4, 1.4]) for (const sz of [-1.4, 1.4]) {
      addPart(base, cyl(0.12, 0.12, 2.5, 6), sx, 0, sz, 0, 0, 0, pal.stilt);
    }
    addPart(base, boxB(3.4, 0.2, 3.4), 0, 2.5, 0, 0, 0, 0, pal.accent);
    addPart(base, boxB(3.0, 2.2, 3.0), 0, 2.6, 0, 0, 0, 0, pal.wall);
    addPart(base, box(2.4, 1.0, 0.06), 0, 3.8, 1.51, 0, 0, 0, 0x1a2a3a);
    addPart(base, box(2.4, 1.0, 0.06), 0, 3.8, -1.51, 0, 0, 0, 0x1a2a3a);
    addPart(base, box(0.06, 1.0, 2.4), 1.51, 3.8, 0, 0, 0, 0, 0x1a2a3a);
    addPart(base, box(0.06, 1.0, 2.4), -1.51, 3.8, 0, 0, 0, 0, 0x1a2a3a);
    addPart(base, boxB(3.6, 0.15, 3.6), 0, 4.9, 0, 0, 0, 0, pal.roof);
    addPart(base, box(1.0, 0.1, 4.2), 0, 1.25, 2.8, 0.56, 0, 0, pal.accent);
    addPart(base, box(3.4, 0.06, 0.06), 0, 3.0, 1.7, 0, 0, 0, pal.accent);
    addPart(base, box(3.4, 0.06, 0.06), 0, 3.0, -1.7, 0, 0, 0, pal.accent);
    addPart(base, box(0.06, 0.06, 3.4), 1.7, 3.0, 0, 0, 0, 0, pal.accent);
    addPart(base, box(0.06, 0.06, 3.4), -1.7, 3.0, 0, 0, 0, 0, pal.accent);

    // White railings around the deck.
    for (const x of [-1.58, 1.58]) {
      for (const z of [-1.58, 0, 1.58]) {
        addPart(base, boxB(0.07, 0.86, 0.07), x, 2.69, z, 0, 0, 0, 0xffffff);
      }
    }
    for (const z of [-1.58, 1.58]) {
      addPart(base, boxB(0.07, 0.86, 0.07), 0, 2.69, z, 0, 0, 0, 0xffffff);
    }
    for (const z of [-1.58, 1.58]) {
      addPart(base, box(3.24, 0.07, 0.07), 0, 3.55, z, 0, 0, 0, 0xffffff);
      addPart(base, box(3.24, 0.055, 0.055), 0, 3.15, z, 0, 0, 0, 0xffffff);
    }
    for (const x of [-1.58, 1.58]) {
      addPart(base, box(0.07, 0.07, 3.24), x, 3.55, 0, 0, 0, 0, 0xffffff);
      addPart(base, box(0.055, 0.055, 3.24), x, 3.15, 0, 0, 0, 0, 0xffffff);
    }

    // Window frames and mullions on all four sides of the cabin.
    for (const z of [-1.55, 1.55]) {
      addPart(base, box(2.58, 0.08, 0.08), 0, 4.34, z, 0, 0, 0, 0xffffff);
      addPart(base, box(2.58, 0.08, 0.08), 0, 3.26, z, 0, 0, 0, 0xffffff);
      for (const x of [-1.25, 0, 1.25]) {
        addPart(base, box(0.07, 1.16, 0.08), x, 3.8, z, 0, 0, 0, 0xffffff);
      }
    }
    for (const x of [-1.55, 1.55]) {
      addPart(base, box(0.08, 0.08, 2.58), x, 4.34, 0, 0, 0, 0, 0xffffff);
      addPart(base, box(0.08, 0.08, 2.58), x, 3.26, 0, 0, 0, 0, 0xffffff);
      for (const zz of [-1.25, 0, 1.25]) {
        addPart(base, box(0.08, 1.16, 0.07), x, 3.8, zz, 0, 0, 0, 0xffffff);
      }
    }

    // Colourful horizontal cabin stripes.
    addPart(base, boxB(3.08, 0.12, 3.08), 0, 2.82, 0, 0, 0, 0, pal.roof);
    addPart(base, boxB(3.08, 0.08, 3.08), 0, 3.08, 0, 0, 0, 0, 0xffffff);
    addPart(base, boxB(3.08, 0.12, 3.08), 0, 4.52, 0, 0, 0, 0, pal.accent);

    // Diagonal braces between the stilts.
    for (const z of [-1.4, 1.4]) {
      addBeam(base, -1.4, 0.12, z, 1.4, 2.38, z, 0.10, pal.stilt);
      addBeam(base, 1.4, 0.12, z, -1.4, 2.38, z, 0.10, pal.stilt);
    }
    for (const x of [-1.4, 1.4]) {
      addBeam(base, x, 0.12, -1.4, x, 2.38, 1.4, 0.10, pal.stilt);
      addBeam(base, x, 0.12, 1.4, x, 2.38, -1.4, 0.10, pal.stilt);
    }

    // Roof flag and a surf rescue board leaning against the cabin.
    addPart(base, cyl(0.035, 0.035, 1.25, 6), 1.05, 4.95, 0, 0, 0, 0, 0xffffff);
    addPart(base, box(0.72, 0.42, 0.025), 1.42, 5.82, 0, 0, 0, 0, pal.accent);
    addPart(base, rescueBoardGeo, 1.82, 1.08, 0.72, 0.05, 0.12, 0.20, 0xff4d5e);
  }

  // ---- Kiosks ----
  const kioskS = [200, 500];
  for (let ki = 0; ki < 2; ki++) {
    const s = kioskS[ki];
    const spot = findBeachSpot(s, 38);
    const t = TRACK.at(s);
    const ry = Math.atan2(t.tx, t.tz);
    const base = makeBase(spot.x, spot.z, ry);
    const wall = ki === 0 ? 0x22d3ee : 0xff6b9d;
    const roof = ki === 0 ? 0xffe066 : 0x06d6a0;
    addPart(base, boxB(3.0, 2.5, 2.5), 0, 0, 0, 0, 0, 0, wall);
    addPart(base, boxB(3.2, 0.1, 0.6), 0, 1.1, 1.3, 0, 0, 0, 0xffffff);
    addPart(base, boxB(3.6, 0.15, 3.0), 0, 2.6, 0, 0, 0, 0, roof);
    for (let a = 0; a < 6; a++) {
      addPart(base, box(0.5, 0.8, 0.05), -1.25 + a * 0.5, 2.0, 1.3, 0, 0, 0, a % 2 ? 0xffffff : 0xff3b6b);
    }
    addPart(base, boxB(1.5, 0.5, 0.1), 0, 3.0, 1.3, 0, 0, 0, 0xffe066);
  }

  // ---- Volleyball nets ----
  const netS = [300, 600];
  for (let ni = 0; ni < 2; ni++) {
    const s = netS[ni];
    const spot = findBeachSpot(s, 35);
    const t = TRACK.at(s);
    const ry = Math.atan2(t.tx, t.tz);
    const base = makeBase(spot.x, spot.z, ry);
    addPart(base, cyl(0.06, 0.06, 2.5, 6), 0, 0, -4, 0, 0, 0, 0xffffff);
    addPart(base, cyl(0.06, 0.06, 2.5, 6), 0, 0, 4, 0, 0, 0, 0xffffff);
    for (let j = 0; j <= 10; j++) {
      const z = -4 + j * 0.8;
      addPart(base, box(0.02, 1.0, 0.02), 0, 1.5, z, 0, 0, 0, 0xffffff);
    }
    for (let k = 0; k <= 4; k++) {
      const y = 1.0 + k * 0.25;
      addPart(base, box(0.02, 0.02, 8.0), 0, y, 0, 0, 0, 0, 0xffffff);
    }
  }

  // ---- Grandstand ----
  const standS = 2270;
  const W = 60, depth = 10, rows = 8, rowDepth = 1.2, rowHeight = 0.45, roofY = 6.5;
  const tStand = TRACK.at(standS);
  const standRy = Math.atan2(-tStand.tz, tStand.tx);
  let standD = 19;
  let standP = TRACK.point(standS, standD);
  function standCornersOK(p, ry) {
    const corners = [[-W / 2, 0], [W / 2, 0], [-W / 2, depth], [W / 2, depth]];
    for (const [lx, lz] of corners) {
      const wx = p.x + lx * Math.cos(ry) + lz * Math.sin(ry);
      const wz = p.z - lx * Math.sin(ry) + lz * Math.cos(ry);
      if (!guard(wx, wz)) return false;
    }
    return true;
  }
  while (!standCornersOK(standP, standRy) && standD < 30) { standD += 2; standP = TRACK.point(standS, standD); }
  const standBase = makeBase(standP.x, standP.z, standRy);
  addPart(standBase, boxB(W, 0.5, depth), 0, 0, depth / 2, 0, 0, 0, 0x888888);
  for (let i = 0; i < rows; i++) {
    addPart(standBase, boxB(W, (i + 1) * rowHeight, rowDepth), 0, 0, i * rowDepth + rowDepth / 2, 0, 0, 0, i % 2 ? 0x999999 : 0xaaaaaa);
  }
  addPart(standBase, boxB(W + 2, 0.15, depth + 2), 0, roofY, depth / 2, 0.05, 0, 0, 0xffffff);
  for (const px of [-W / 2, -W / 4, 0, W / 4, W / 2]) {
    addPart(standBase, cyl(0.15, 0.15, roofY, 6), px, 0, depth, 0, 0, 0, 0x666666);
  }
  addPart(standBase, box(W, 0.08, 0.08), 0, 1.0, 0, 0, 0, 0, 0xcccccc);
  addPart(standBase, box(0.08, 0.08, depth), -W / 2, 1.0, depth / 2, 0, 0, 0, 0xcccccc);
  addPart(standBase, box(0.08, 0.08, depth), W / 2, 1.0, depth / 2, 0, 0, 0, 0xcccccc);
  for (let j = 0; j <= 12; j++) {
    const x = -W / 2 + j * (W / 12);
    addPart(standBase, box(0.06, 1.0, 0.06), x, 0.5, 0, 0, 0, 0, 0xcccccc);
  }
  const bannerCols = [0xff3b6b, 0x22d3ee, 0xffe066, 0x06d6a0];
  const adGeo = new THREE.PlaneGeometry(6.4, 0.8);
  const adMaterials = [];
  for (let a = 0; a < 4; a++) {
    const map = tex.sign('ad' + (a + 1));
    adMaterials.push(new THREE.MeshStandardMaterial({
      map,
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.0,
      side: THREE.FrontSide,
    }));
  }
  for (let b = 0; b < 8; b++) {
    const bx = -W / 2 + 4.8 + b * 7.2;
    const col = bannerCols[b % 4];
    addPart(standBase, box(6.5, 0.9, 0.08), bx, 1.5, 0.02, 0, 0, 0, col);
    addPart(standBase, box(6.55, 0.06, 0.10), bx, 1.96, 0.02, 0, 0, 0, 0xffffff);
    addPart(standBase, box(6.55, 0.06, 0.10), bx, 1.04, 0.02, 0, 0, 0, 0xffffff);
    addPanel(standBase, adGeo, adMaterials[b % 4], bx, 1.5, -0.04, Math.PI);
  }

  // ---- Spectators ----
  const SPECTATOR_COUNT = 260;
  const spectatorGeo = makeSpectator();
  const phases = new Float32Array(SPECTATOR_COUNT);
  for (let i = 0; i < SPECTATOR_COUNT; i++) phases[i] = rng() * Math.PI * 2;
  spectatorGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  const spectatorMat = mats.paint.clone();
  spectatorMat.customProgramCacheKey = () => 'beach-spectator-v1';
  spectatorMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = { value: 0 };
    shader.vertexShader = 'attribute float aPhase;\nuniform float uTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float ph = aPhase;
      float bob = sin(uTime * 3.0 + ph) * 0.06;
      float cheer = max(0.0, sin(uTime * 2.2 + ph * 1.7)) * 0.10;
      transformed.y += bob + cheer;
      transformed.x += sin(uTime * 1.3 + ph) * 0.02;
    `);
    spectatorMat.userData.shader = shader;
  };
  const spectatorMesh = new THREE.InstancedMesh(spectatorGeo, spectatorMat, SPECTATOR_COUNT);
  spectatorMesh.frustumCulled = false;
  let sIdx = 0;
  const cols = 32;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      if (sIdx >= SPECTATOR_COUNT) break;
      const lx = -W / 2 + (j + 0.5) * (W / cols);
      const lz = i * rowDepth + rowDepth / 2;
      const ly = (i + 1) * rowHeight;
      const wx = standP.x + lx * Math.cos(standRy) + lz * Math.sin(standRy);
      const wz = standP.z - lx * Math.sin(standRy) + lz * Math.cos(standRy);
      const wry = standRy + Math.PI + (rng() - 0.5) * 0.4;
      const sc = 0.9 + rng() * 0.2;
      setInstance(spectatorMesh, sIdx, wx, ly, wz, wry, sc, sc, sc);
      spectatorMesh.setColorAt(sIdx, _color.setHSL(rng(), 0.7, 0.55));
      sIdx++;
    }
  }
  while (sIdx < SPECTATOR_COUNT) {
    const lx = -W / 2 + (sIdx % cols + 0.5) * (W / cols);
    const lz = depth - 0.5;
    const ly = rows * rowHeight;
    const wx = standP.x + lx * Math.cos(standRy) + lz * Math.sin(standRy);
    const wz = standP.z - lx * Math.sin(standRy) + lz * Math.cos(standRy);
    const wry = standRy + Math.PI + (rng() - 0.5) * 0.4;
    setInstance(spectatorMesh, sIdx, wx, ly, wz, wry, 1, 1, 1);
    spectatorMesh.setColorAt(sIdx, _color.setHSL(rng(), 0.7, 0.55));
    sIdx++;
  }
  spectatorMesh.instanceMatrix.needsUpdate = true;
  if (spectatorMesh.instanceColor) spectatorMesh.instanceColor.needsUpdate = true;
  scene.add(spectatorMesh);

  // ---- Umbrellas, loungers, towels, balls ----
  const UMB_COUNT = 70;
  const canopyGeo = makeCanopy(1.6, 0.5, 8);
  const poleGeo = setGeoColor(cyl(0.04, 0.04, 2.2, 6), 0xffffff);
  const loungerGeo = makeLounger();
  const towelGeo = makeTowel();
  const ballGeo = makeBall();
  const canopyMesh = new THREE.InstancedMesh(canopyGeo, mats.fabric, UMB_COUNT);
  const poleMesh = new THREE.InstancedMesh(poleGeo, mats.paint, UMB_COUNT);
  const loungerMesh = new THREE.InstancedMesh(loungerGeo, mats.paint, UMB_COUNT * 2);
  const towelMesh = new THREE.InstancedMesh(towelGeo, mats.fabric, UMB_COUNT);
  const ballMesh = new THREE.InstancedMesh(ballGeo, mats.paint, 20);
  for (const m of [canopyMesh, poleMesh, loungerMesh, towelMesh, ballMesh]) m.frustumCulled = false;
  let ballIdx = 0;
  for (let i = 0; i < UMB_COUNT; i++) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    const s = 70 + col * 70 + (rng() - 0.5) * 20;
    const d = 30 + row * 2.5 + (rng() - 0.5) * 1.2;
    const spot = findBeachSpot(s, d);
    const x = spot.x, z = spot.z, gy = spot.y;
    const ry = rng() * Math.PI * 2;
    setInstance(canopyMesh, i, x, gy + 2.2, z, ry, 1, 1, 1);
    canopyMesh.setColorAt(i, _color.setHSL(rng(), 0.75, 0.55));
    setInstance(poleMesh, i, x, gy, z, 0, 1, 1, 1);
    poleMesh.setColorAt(i, _color.setRGB(0.6, 0.6, 0.6));
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -1 : 1;
      const lx = x - 1.0;
      const lz = z + side * 0.8;
      const lry = -Math.PI / 2 + (rng() - 0.5) * 0.3;
      setInstance(loungerMesh, i * 2 + k, lx, gy, lz, lry, 1, 1, 1);
      loungerMesh.setColorAt(i * 2 + k, _color.setHSL(rng(), 0.7, 0.55));
    }
    const tx = x - 1.4, tz = z + (rng() - 0.5) * 1.5;
    setInstance(towelMesh, i, tx, gy + 0.02, tz, rng() * Math.PI * 2, 1, 1, 1);
    towelMesh.setColorAt(i, _color.setHSL(rng(), 0.7, 0.6));
    if (ballIdx < 20 && rng() < 0.3) {
      const bx = x + (rng() - 0.5) * 3, bz = z + (rng() - 0.5) * 3;
      setInstance(ballMesh, ballIdx, bx, gy + 0.25, bz, rng() * Math.PI * 2, 1, 1, 1);
      ballMesh.setColorAt(ballIdx, _color.setHSL(rng(), 0.8, 0.55));
      ballIdx++;
    }
  }
  while (ballIdx < 20) {
    const s = 100 + rng() * 600, d = 30 + rng() * 14;
    const spot = findBeachSpot(s, d);
    setInstance(ballMesh, ballIdx, spot.x, spot.y + 0.25, spot.z, rng() * Math.PI * 2, 1, 1, 1);
    ballMesh.setColorAt(ballIdx, _color.setHSL(rng(), 0.8, 0.55));
    ballIdx++;
  }
  for (const m of [canopyMesh, poleMesh, loungerMesh, towelMesh, ballMesh]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    scene.add(m);
  }

  // ---- Surfboards ----
  const surfGeo = makeSurfboard();
  const surfMesh = new THREE.InstancedMesh(surfGeo, mats.paint, 12);
  surfMesh.frustumCulled = false;
  for (let i = 0; i < 12; i++) {
    const s = 100 + i * 55 + (rng() - 0.5) * 20;
    const d = 42 + (rng() - 0.5) * 2;
    const spot = findBeachSpot(s, d);
    setInstance(surfMesh, i, spot.x, spot.y + 1.0, spot.z, rng() * Math.PI * 2, 1, 1, 1, 0, (rng() - 0.5) * 0.3);
    surfMesh.setColorAt(i, _color.setHSL(rng(), 0.8, 0.6));
  }
  surfMesh.instanceMatrix.needsUpdate = true;
  if (surfMesh.instanceColor) surfMesh.instanceColor.needsUpdate = true;
  scene.add(surfMesh);

  // ---- Marina piers ----
  const pierXs = [110, 210];
  for (const px of pierXs) {
    batch.add('paint', boxB(4, 0.2, 40), { x: px, y: 0.8, z: 610, color: 0x8a5a2b });
    for (let z = 590; z <= 630; z += 5) {
      for (const ox of [-1.8, 1.8]) {
        batch.add('paint', cyl(0.15, 0.15, 2.3, 6), { x: px + ox, y: -1.5, z, color: 0x5a3a1b });
      }
    }
  }

  // ---- Moored boats ----
  const boatGeo = makeBoat();
  const boatMesh = new THREE.InstancedMesh(boatGeo, mats.paint, 8);
  boatMesh.frustumCulled = false;
  const boatPos = [
    [106, 598], [114, 608], [106, 618], [114, 628],
    [206, 598], [214, 608], [206, 618], [214, 628],
  ];
  for (let i = 0; i < 8; i++) {
    const [bx, bz] = boatPos[i];
    setInstance(boatMesh, i, bx, -0.4, bz, 0, 1, 1, 1);
    boatMesh.setColorAt(i, _color.setHSL(rng(), 0.7, 0.6));
  }
  boatMesh.instanceMatrix.needsUpdate = true;
  if (boatMesh.instanceColor) boatMesh.instanceColor.needsUpdate = true;
  scene.add(boatMesh);

  // ---- Blimp ----
  const blimpTex = makeBlimpTexture();
  const blimp = new THREE.Group();
  const envGeo = new THREE.SphereGeometry(1, 24, 16);
  envGeo.scale(5, 5, 16);
  const envMat = new THREE.MeshStandardMaterial({ color: 0xe8e8ee, roughness: 0.55, metalness: 0.15 });
  const env = new THREE.Mesh(envGeo, envMat);
  blimp.add(env);
  const blimpPanelMat = new THREE.MeshStandardMaterial({
    map: blimpTex,
    roughness: 0.55,
    metalness: 0.15,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(makeBlimpPanel(side), blimpPanelMat);
    panel.receiveShadow = true;
    blimp.add(panel);
  }
  const bodyGeo = makeBlimpBody();
  const body = new THREE.Mesh(bodyGeo, mats.paint);
  blimp.add(body);
  scene.add(blimp);
  let blimpAngle = rng() * Math.PI * 2;

  return {
    update(dt, time, focus) {
      blimpAngle += dt * 0.05;
      const cx = 150, cz = 600, R = 160;
      const bx = cx + Math.cos(blimpAngle) * R;
      const bz = cz + Math.sin(blimpAngle) * R;
      const by = 90 + Math.sin(time * 0.3) * 2;
      blimp.position.set(bx, by, bz);
      blimp.rotation.y = -blimpAngle;
      blimp.rotation.z = Math.sin(time * 0.5) * 0.04;
      if (spectatorMat.userData.shader) spectatorMat.userData.shader.uniforms.uTime.value = time;
    },
  };
}
