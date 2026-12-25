import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TWO_PI = Math.PI * 2;

function prep(geo, hex) {
  if (geo.index) geo = geo.toNonIndexed();
  const n = geo.attributes.position.count;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (hex !== null && hex !== undefined) {
    const c = new THREE.Color(hex);
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  } else if (!geo.attributes.color) {
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  }
  return geo;
}

function mergeAll(parts) {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return g;
}

function buildTyre(R, rRim, W) {
  const half = W / 2, treadHalf = W * 0.30, crown = 0.006, gw = 0.006, gd = 0.009;
  const pts = [];
  const P = (r, y) => pts.push(new THREE.Vector2(r, y));
  P(rRim - 0.004, -half + 0.006);
  P(rRim + 0.004, -half + 0.002);
  P(rRim + 0.020, -half + 0.016);
  P(R - 0.030, -treadHalf - 0.028);
  P(R - 0.006, -treadHalf - 0.006);
  const gys = [-0.55 * treadHalf, 0, 0.55 * treadHalf];
  const ys = [-treadHalf];
  for (const gy of gys) ys.push(gy - gw, gy - gw * 0.4, gy + gw * 0.4, gy + gw);
  ys.push(treadHalf);
  ys.sort((a, b) => a - b);
  const dip = (y) => {
    let d = 0;
    for (const gy of gys) {
      const dd = Math.abs(y - gy);
      if (dd < gw * 0.4) d = Math.max(d, gd);
      else if (dd < gw) d = Math.max(d, gd * (1 - (dd - gw * 0.4) / (gw * 0.6)));
    }
    return d;
  };
  for (const y of ys) P(R - crown * (y / treadHalf) * (y / treadHalf) - dip(y), y);
  P(R - 0.006, treadHalf + 0.006);
  P(R - 0.030, treadHalf + 0.028);
  P(rRim + 0.020, half - 0.016);
  P(rRim + 0.004, half - 0.002);
  P(rRim - 0.004, half - 0.006);
  const geo = new THREE.LatheGeometry(pts, 72);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color('#141416'), cSide = new THREE.Color('#1c1c20'), cRing = new THREE.Color('#26262b');
  const tmp = new THREE.Color();
  const ringY = half - 0.030;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r0 = Math.hypot(x, z);
    let r = r0;
    const phi = Math.atan2(x, z);
    if (r > R - 0.030 && Math.abs(y) < treadHalf + 0.02) {
      const phase = phi / TWO_PI * 72 + y * 30;
      const block = ((Math.floor(phase) % 2) + 2) % 2;
      r += block * 0.0035 * (0.4 + 0.6 * Math.min(1, Math.abs(y) / treadHalf));
    }
    const ring = Math.exp(-Math.pow((Math.abs(y) - ringY) / 0.005, 2));
    if (r > rRim + 0.01) r += ring * 0.0025;
    const s = r / Math.max(1e-6, r0);
    pos.setXYZ(i, x * s, y, z * s);
    const ay = Math.abs(y);
    if (ay > treadHalf + 0.02) tmp.copy(cSide); else tmp.copy(cBase);
    if (ring > 0.5) tmp.copy(cRing);
    col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return prep(geo, null);
}

function buildRim(rRim, W, dish) {
  const half = W / 2;
  const yBack = -half + 0.02, yFront = half - 0.02;
  const rIn = rRim - 0.010, rOut = rRim + 0.004;
  const parts = [];
  const barrelPts = [
    new THREE.Vector2(rIn, yBack), new THREE.Vector2(rOut, yBack),
    new THREE.Vector2(rOut, yFront), new THREE.Vector2(rIn, yFront),
    new THREE.Vector2(rIn, yBack)
  ];
  parts.push(prep(new THREE.LatheGeometry(barrelPts, 32), '#453c33'));
  const lipPts = [
    new THREE.Vector2(rRim + 0.002, yFront - 0.008),
    new THREE.Vector2(rRim + 0.012, yFront - 0.002),
    new THREE.Vector2(rRim + 0.010, yFront + 0.008),
    new THREE.Vector2(rRim + 0.000, yFront + 0.004),
    new THREE.Vector2(rRim + 0.002, yFront - 0.008)
  ];
  parts.push(prep(new THREE.LatheGeometry(lipPts, 32), '#453c33'));
  const r0 = 0.045, rSplit = 0.13, rLip = rRim - 0.012;
  const w0 = 0.016, w1 = 0.014, w2 = 0.010, sep = 0.030, cr = 0.006;
  const shape = new THREE.Shape();
  shape.moveTo(r0, -w0);
  shape.lineTo(rSplit, -w1);
  shape.lineTo(rLip, -sep - w2);
  shape.lineTo(rLip, -sep + w2);
  shape.lineTo(rSplit, -cr);
  shape.lineTo(rSplit, cr);
  shape.lineTo(rLip, sep - w2);
  shape.lineTo(rLip, sep + w2);
  shape.lineTo(rSplit, w1);
  shape.lineTo(r0, w0);
  shape.closePath();
  const th = 0.030;
  const spokeBase = new THREE.ExtrudeGeometry(shape, { depth: th, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1, steps: 1, curveSegments: 1 });
  spokeBase.translate(0, 0, -th / 2);
  spokeBase.rotateX(-Math.PI / 2);
  const sp = spokeBase.attributes.position;
  const baseY = yFront - 0.015 - dish;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const t = Math.min(1, Math.max(0, (x - r0) / (rLip - r0)));
    sp.setY(i, sp.getY(i) + dish * t + baseY);
  }
  spokeBase.computeVertexNormals();
  for (let i = 0; i < 10; i++) {
    const g = spokeBase.clone();
    g.rotateY(i / 10 * TWO_PI);
    parts.push(prep(g, '#453c33'));
  }
  spokeBase.dispose();
  const hub = new THREE.CylinderGeometry(0.05, 0.03, 0.05, 16, 1, false);
  hub.translate(0, baseY + 0.02, 0);
  parts.push(prep(hub, '#453c33'));
  return mergeAll(parts);
}

function buildMetal(rRim, W) {
  const half = W / 2, yFront = half - 0.02;
  const parts = [];
  const lip = new THREE.TorusGeometry(rRim + 0.011, 0.0025, 3, 32);
  lip.rotateX(Math.PI / 2);
  lip.translate(0, yFront, 0);
  parts.push(prep(lip, '#d8dde3'));
  const disc = new THREE.CylinderGeometry(0.19, 0.19, 0.03, 36, 2, false);
  const dp = disc.attributes.position;
  const dc = new Float32Array(dp.count * 3);
  const cMetal = new THREE.Color('#8a8f96'), cDark = new THREE.Color('#232327');
  for (let i = 0; i < dp.count; i++) {
    const c = Math.abs(dp.getY(i)) < 0.001 ? cDark : cMetal;
    dc[i * 3] = c.r; dc[i * 3 + 1] = c.g; dc[i * 3 + 2] = c.b;
  }
  disc.setAttribute('color', new THREE.BufferAttribute(dc, 3));
  parts.push(prep(disc, null));
  const hub = new THREE.CylinderGeometry(0.055, 0.055, 0.03, 16, 1, false);
  hub.translate(0, 0.025, 0);
  parts.push(prep(hub, '#5a5f66'));
  for (let i = 0; i < 36; i++) {
    const a = i / 36 * TWO_PI;
    const rr = 0.135 + (i % 2) * 0.02;
    const dot = new THREE.CircleGeometry(0.006, 6);
    dot.rotateX(-Math.PI / 2);
    dot.translate(Math.sin(a) * rr, 0.0155, Math.cos(a) * rr);
    parts.push(prep(dot, '#1a1a1e'));
  }
  return mergeAll(parts);
}

function buildAccent(hubTopY) {
  const parts = [];
  const nut = new THREE.CylinderGeometry(0.032, 0.032, 0.022, 6, 1, false);
  nut.translate(0, hubTopY + 0.010, 0);
  parts.push(prep(nut, '#ffffff'));
  const cap = new THREE.CylinderGeometry(0.018, 0.022, 0.012, 12, 1, false);
  cap.translate(0, hubTopY + 0.026, 0);
  parts.push(prep(cap, '#ffffff'));
  return mergeAll(parts);
}

function capFan(prof, a, outward) {
  const n = prof.length - 1;
  const sa = Math.sin(a), ca = Math.cos(a);
  const V = (i) => [prof[i].x * sa, prof[i].y, prof[i].x * ca];
  const v0 = V(0);
  const pos = [], uv = [];
  const v1 = V(1), v2 = V(2);
  const e1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
  const e2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
  const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
  const flip = (nx * outward[0] + ny * outward[1] + nz * outward[2]) < 0;
  for (let i = 1; i < n - 1; i++) {
    const a1 = V(i), a2 = V(i + 1);
    if (flip) pos.push(...v0, ...a2, ...a1); else pos.push(...v0, ...a1, ...a2);
    uv.push(0, 0, 1, 0, 1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function buildCaliper() {
  const parts = [];
  const rIn = 0.185, rOut = 0.255, yH = 0.045, b = 0.012;
  const prof = [
    new THREE.Vector2(rIn + b, -yH), new THREE.Vector2(rOut - b, -yH),
    new THREE.Vector2(rOut, -yH + b), new THREE.Vector2(rOut, yH - b),
    new THREE.Vector2(rOut - b, yH), new THREE.Vector2(rIn + b, yH),
    new THREE.Vector2(rIn, yH - b), new THREE.Vector2(rIn, -yH + b),
    new THREE.Vector2(rIn + b, -yH)
  ];
  const aCenter = Math.PI * 1.25;
  const aLen = 70 * Math.PI / 180;
  const a0 = aCenter - aLen / 2;
  parts.push(prep(new THREE.LatheGeometry(prof, 8, a0, aLen), '#ffd21e'));
  parts.push(prep(capFan(prof, a0, [-Math.cos(a0), 0, Math.sin(a0)]), '#ffd21e'));
  const a1 = a0 + aLen;
  parts.push(prep(capFan(prof, a1, [Math.cos(a1), 0, -Math.sin(a1)]), '#ffd21e'));
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 6; i++) {
    const a = a0 + (i + 0.5) / 6 * aLen;
    const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const bolt = new THREE.CylinderGeometry(0.008, 0.008, 0.010, 6, 1, false);
    bolt.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
    bolt.translate(dir.x * (rOut + 0.004), 0, dir.z * (rOut + 0.004));
    parts.push(prep(bolt, '#3a3a3e'));
  }
  return mergeAll(parts);
}

export function buildWheel({ rear }) {
  const R = rear ? 0.36 : 0.345;
  const W = rear ? 0.335 : 0.265;
  const rRim = rear ? 0.272 : 0.262;
  const dish = 0.05;
  const tyre = buildTyre(R, rRim, W);
  const rim = buildRim(rRim, W, dish);
  const metal = buildMetal(rRim, W);
  const half = W / 2, yFront = half - 0.02;
  const baseY = yFront - 0.015 - dish;
  const hubTopY = baseY + 0.02 + 0.025;
  const accent = buildAccent(hubTopY);
  const caliper = buildCaliper();
  const M = new THREE.Matrix4().makeRotationZ(-Math.PI / 2);
  for (const g of [tyre, rim, metal, accent, caliper]) g.applyMatrix4(M);
  return { tyre, rim, metal, accent, caliper, radius: R, width: W };
}
