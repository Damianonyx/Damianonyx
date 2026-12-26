import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRACK } from './track.js';
import { UNI } from './materials.js';
import { makeRng } from './util.js';

// ---------------------------------------------------------------------------
// module-level temporaries (never allocate in update)
// ---------------------------------------------------------------------------
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _col = new THREE.Color();

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------
function addColorAttr(geo, fn) {
  const pos = geo.attributes.position;
  const n = pos.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = fn(i, pos.getX(i), pos.getY(i), pos.getZ(i));
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// wind: shared vertex patch (used by frond material AND its depth material)
// ---------------------------------------------------------------------------
function patchWindVertex(shader, strength) {
  shader.uniforms.uTime = UNI.uTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute float sway;
      uniform float uTime;
    `)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 iPos = instanceMatrix[3].xyz;
      #else
        vec3 iPos = vec3(0.0);
      #endif
      float ph = iPos.x * 0.31 + iPos.z * 0.23;
      float w1 = sin(uTime * 1.7 + ph + transformed.y * 0.35);
      float w2 = sin(uTime * 2.9 + ph * 1.6 + transformed.x * 0.45);
      float amp = sway * ${strength.toFixed(4)};
      transformed.x += (w1 * 0.7 + w2 * 0.3) * amp;
      transformed.z += cos(uTime * 1.4 + ph) * amp * 0.55;
      transformed.y += sin(uTime * 2.2 + ph * 0.7) * amp * 0.22;
    `);
}

// ---------------------------------------------------------------------------
// alpha-test mip bias: keep distant foliage from vanishing into mipmap alpha
// ---------------------------------------------------------------------------
function patchAlphaMip(shader) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <map_fragment>',
    `#include <map_fragment>
     vec2 px = vMapUv * vec2(textureSize(map, 0));
     float mip = max(0.0, 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px)))));
     diffuseColor.a *= 1.0 + mip * 0.28;
    `
  );
}

// ---------------------------------------------------------------------------
// spherical normals for foliage cards (soft volume shading)
// ---------------------------------------------------------------------------
function setSphericalNormals(geo, center) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).sub(center);
    if (v.lengthSq() < 1e-6) v.set(0, 1, 0);
    v.normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
  }
  nor.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// one foliage card: unit plane oriented to face `normal`, random roll + tilt
// ---------------------------------------------------------------------------
function createCardGeometry(size, pos, normal, roll, tilt, rng) {
  const g = new THREE.PlaneGeometry(size, size, 1, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
  const qRoll = new THREE.Quaternion().setFromAxisAngle(normal, roll);
  q.premultiply(qRoll);
  const axis = new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1));
  axis.cross(normal);
  if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0);
  axis.normalize();
  const qTilt = new THREE.Quaternion().setFromAxisAngle(axis, tilt);
  q.premultiply(qTilt);
  const m = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return g;
}

// ---------------------------------------------------------------------------
// trunk: tube along a cubic bezier, thin grey-tan, ring-scar UVs ~0.12 m
// ---------------------------------------------------------------------------
function buildTrunkGeometry(v, rng) {
  const radial = 10, tubular = 14;
  const p0 = new THREE.Vector3(0, 0, 0);
  const p1 = new THREE.Vector3(v.leanX * 0.15, v.height * 0.35, v.leanZ * 0.15);
  const p2 = new THREE.Vector3(v.leanX * 0.70, v.height * 0.75, v.leanZ * 0.70);
  const p3 = new THREE.Vector3(v.leanX, v.height, v.leanZ);
  const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
  const frames = curve.computeFrenetFrames(tubular, false);

  const positions = [], normals = [], uvs = [], colors = [], indices = [];
  const topPoint = curve.getPointAt(1);
  const topTangent = curve.getTangentAt(1);
  const tBulb = 0.5 / v.height;

  for (let j = 0; j <= tubular; j++) {
    const t = j / tubular;
    const c = curve.getPointAt(t);
    const N = frames.normals[j];
    const B = frames.binormals[j];
    let r;
    if (t < tBulb) {
      const k = t / tBulb;
      r = 0.27 + (0.19 - 0.27) * k;
    } else if (t < 0.5) {
      const k = (t - tBulb) / (0.5 - tBulb);
      r = 0.19 + (0.12 - 0.19) * k;
    } else {
      const k = (t - 0.5) / 0.5;
      r = 0.12 + (0.10 - 0.12) * k;
    }
    if (v.type === 'royal' && t > 0.82) r += 0.035;
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      const s = Math.sin(a), co = Math.cos(a);
      const nx = co * N.x + s * B.x;
      const ny = co * N.y + s * B.y;
      const nz = co * N.z + s * B.z;
      positions.push(c.x + r * nx, c.y + r * ny, c.z + r * nz);
      normals.push(nx, ny, nz);
      uvs.push(i / radial, t * v.height / 2.4);
      let cr, cg, cb;
      if (v.type === 'royal') {
        if (t > 0.82) { cr = 0.30; cg = 0.52; cb = 0.20; }
        else { const w = 0.90 + 0.05 * Math.sin(t * 22.0); cr = w; cg = w * 0.98; cb = w * 0.92; }
      } else {
        const w = 0.90 + 0.05 * Math.sin(t * 22.0); cr = w; cg = w * 0.97; cb = w * 0.90;
      }
      colors.push(cr, cg, cb);
    }
  }
  for (let j = 0; j < tubular; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * (radial + 1) + i;
      const b = a + 1;
      const c = a + (radial + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);

  if (v.type === 'coconut') {
    const parts = [geo];
    const nCoco = 4;
    for (let k = 0; k < nCoco; k++) {
      const g = new THREE.SphereGeometry(0.085, 5, 4);
      const ang = (k / nCoco) * Math.PI * 2 + rng.range(0, 1);
      const rad = 0.16;
      g.translate(
        topPoint.x + Math.cos(ang) * rad,
        topPoint.y - 0.12 - rng.range(0, 0.10),
        topPoint.z + Math.sin(ang) * rad
      );
      addColorAttr(g, () => _col.setRGB(0.34, 0.21, 0.11));
      parts.push(g);
    }
    const merged = mergeGeometries(parts, false);
    merged.computeBoundingSphere();
    return { geometry: merged, topPoint, topTangent };
  }
  geo.computeBoundingSphere();
  return { geometry: geo, topPoint, topTangent };
}

// ---------------------------------------------------------------------------
// one frond: quadratic-bezier rachis, V-folded strip, 7 segments, random roll
// ---------------------------------------------------------------------------
function buildFrond(len, hw, pitchDeg, bendDeg, yaw, rollDeg, rng) {
  const segs = 7, rows = segs + 1, cols = 3;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices = [];
  const pitch = THREE.MathUtils.degToRad(pitchDeg);
  const bend = THREE.MathUtils.degToRad(bendDeg);
  const endPitch = pitch - bend;
  const a = len * 0.5;
  const b = len * 0.5;
  const p0 = new THREE.Vector3(0, 0, 0);
  const p1 = new THREE.Vector3(0, a * Math.sin(pitch), a * Math.cos(pitch));
  const p2 = new THREE.Vector3(0, p1.y + b * Math.sin(endPitch), p1.z + b * Math.cos(endPitch));

  const pts = [];
  const tans = [];
  for (let i = 0; i < rows; i++) {
    const t = i / segs;
    const mt = 1 - t;
    const pt = new THREE.Vector3(
      mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
      mt * mt * p0.z + 2 * mt * t * p1.z + t * t * p2.z
    );
    const tan = new THREE.Vector3(
      2 * mt * (p1.x - p0.x) + 2 * t * (p2.x - p1.x),
      2 * mt * (p1.y - p0.y) + 2 * t * (p2.y - p1.y),
      2 * mt * (p1.z - p0.z) + 2 * t * (p2.z - p1.z)
    ).normalize();
    pts.push(pt);
    tans.push(tan);
  }

  const worldUp = new THREE.Vector3(0, 1, 0);
  const S = new THREE.Vector3(), U = new THREE.Vector3(), T = new THREE.Vector3();
  const roll = THREE.MathUtils.degToRad(rollDeg);
  const fold = hw * Math.tan(THREE.MathUtils.degToRad(17.5));
  const cr = Math.cos(roll), sr = Math.sin(roll);

  for (let i = 0; i < rows; i++) {
    const t = i / segs;
    const p = pts[i];
    T.copy(tans[i]);
    S.crossVectors(T, worldUp);
    if (S.lengthSq() < 1e-4) S.set(1, 0, 0);
    S.normalize();
    U.crossVectors(S, T).normalize();
    const sx = S.x * cr + U.x * sr, sy = S.y * cr + U.y * sr, sz = S.z * cr + U.z * sr;
    const ux = -S.x * sr + U.x * cr, uy = -S.y * sr + U.y * cr, uz = -S.z * sr + U.z * cr;
    positions[(i * cols + 0) * 3] = p.x - sx * hw - ux * fold;
    positions[(i * cols + 0) * 3 + 1] = p.y - sy * hw - uy * fold;
    positions[(i * cols + 0) * 3 + 2] = p.z - sz * hw - uz * fold;
    positions[(i * cols + 1) * 3] = p.x;
    positions[(i * cols + 1) * 3 + 1] = p.y;
    positions[(i * cols + 1) * 3 + 2] = p.z;
    positions[(i * cols + 2) * 3] = p.x + sx * hw - ux * fold;
    positions[(i * cols + 2) * 3 + 1] = p.y + sy * hw - uy * fold;
    positions[(i * cols + 2) * 3 + 2] = p.z + sz * hw - uz * fold;
    uvs[(i * cols + 0) * 2] = 0.0; uvs[(i * cols + 0) * 2 + 1] = t;
    uvs[(i * cols + 1) * 2] = 0.5; uvs[(i * cols + 1) * 2 + 1] = t;
    uvs[(i * cols + 2) * 2] = 1.0; uvs[(i * cols + 2) * 2 + 1] = t;
  }
  for (let i = 0; i < segs; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c, b = a + 1, cc = a + cols, d = cc + 1;
      indices.push(a, cc, b, b, cc, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.rotateY(yaw);
  const sway = new Float32Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    const t = i / segs;
    for (let c = 0; c < cols; c++) sway[i * cols + c] = t * t;
  }
  geo.setAttribute('sway', new THREE.BufferAttribute(sway, 1));
  return geo;
}

// ---------------------------------------------------------------------------
// crown: 26-30 fronds, full feathery mop, 2-3 dead hanging close
// ---------------------------------------------------------------------------
function buildCrownGeometry(v, rng, topPoint, topTangent) {
  const fronds = [];
  const count = v.frondCount;
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(up, topTangent.clone().normalize());

  const nDead = Math.min(3, Math.max(2, Math.round(count * 0.10)));
  const nYoung = Math.round(count * 0.20);
  const nOld = Math.round(count * 0.20);
  const nMature = count - nDead - nYoung - nOld;
  const ages = [];
  for (let i = 0; i < nYoung; i++) ages.push(0);
  for (let i = 0; i < nMature; i++) ages.push(1);
  for (let i = 0; i < nOld; i++) ages.push(2);
  for (let i = 0; i < nDead; i++) ages.push(3);
  for (let i = ages.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = ages[i]; ages[i] = ages[j]; ages[j] = tmp;
  }

  for (let f = 0; f < count; f++) {
    const age = ages[f];
    const yaw = (f / count) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const roll = rng.range(-25, 25);
    let len, hw, pitch, bend, base;
    if (age === 0) {
      pitch = rng.range(65, 75); bend = rng.range(40, 60);
      len = rng.range(3.6, 4.2); hw = rng.range(0.55, 0.65);
      base = new THREE.Color(0.55, 0.75, 0.25);
    } else if (age === 1) {
      pitch = rng.range(10, 35); bend = rng.range(55, 75);
      len = rng.range(3.8, 4.8); hw = rng.range(0.60, 0.70);
      base = new THREE.Color(0.25, 0.50, 0.15);
    } else if (age === 2) {
      pitch = rng.range(-20, -60); bend = rng.range(40, 60);
      len = rng.range(3.6, 4.4); hw = rng.range(0.55, 0.65);
      base = new THREE.Color(0.35, 0.45, 0.15);
    } else {
      pitch = rng.range(-60, -80); bend = rng.range(10, 30);
      len = rng.range(2.5, 3.2); hw = rng.range(0.45, 0.55);
      base = new THREE.Color(0.45, 0.32, 0.15);
    }
    const g = buildFrond(len, hw, pitch, bend, yaw, roll, rng);
    const c = base.clone().offsetHSL(rng.range(-0.02, 0.02), rng.range(-0.05, 0.05), rng.range(-0.05, 0.05));
    addColorAttr(g, () => c);
    g.applyQuaternion(q);
    g.translate(topPoint.x, topPoint.y, topPoint.z);
    fronds.push(g);
  }
  const merged = mergeGeometries(fronds, false);
  merged.computeBoundingSphere();
  return merged;
}

// ---------------------------------------------------------------------------
// undergrowth: hedge core + cards, bush cards, agave blades
// ---------------------------------------------------------------------------
function buildHedgeCoreGeometry(rng) {
  const g = new THREE.BoxGeometry(1.7, 0.75, 0.7, 4, 3, 3);
  addColorAttr(g, (i, x, y, z) => {
    const v = 0.10 + 0.04 * Math.sin(x * 8 + z * 6);
    return _col.setRGB(v * 0.5, v * 1.2, v * 0.4);
  });
  g.translate(0, 0.375, 0);
  return g;
}

function buildHedgeCardGeometry(rng) {
  const cards = [];
  const n = 26;
  const hx = 0.85, hy = 0.375, hz = 0.35;
  const center = new THREE.Vector3(0, hy, 0);
  for (let i = 0; i < n; i++) {
    const face = rng.int(0, 5);
    const pos = new THREE.Vector3();
    const normal = new THREE.Vector3();
    if (face === 0) { pos.set(hx, rng.range(-hy, hy), rng.range(-hz, hz)); normal.set(1, 0, 0); }
    else if (face === 1) { pos.set(-hx, rng.range(-hy, hy), rng.range(-hz, hz)); normal.set(-1, 0, 0); }
    else if (face === 2) { pos.set(rng.range(-hx, hx), hy, rng.range(-hz, hz)); normal.set(0, 1, 0); }
    else if (face === 3) { pos.set(rng.range(-hx, hx), -hy, rng.range(-hz, hz)); normal.set(0, -1, 0); }
    else if (face === 4) { pos.set(rng.range(-hx, hx), rng.range(-hy, hy), hz); normal.set(0, 0, 1); }
    else { pos.set(rng.range(-hx, hx), rng.range(-hy, hy), -hz); normal.set(0, 0, -1); }
    pos.add(center);
    pos.addScaledVector(normal, 0.03);
    const size = rng.range(0.55, 0.8);
    const roll = rng.range(0, Math.PI * 2);
    const tilt = rng.range(-0.5, 0.5);
    cards.push(createCardGeometry(size, pos, normal, roll, tilt, rng));
  }
  const merged = mergeGeometries(cards, false);
  setSphericalNormals(merged, center);
  addColorAttr(merged, (i, x, y, z) => {
    const v = 0.20 + 0.08 * Math.sin(x * 10 + z * 8);
    return _col.setRGB(v * 0.5, v * 1.4, v * 0.5);
  });
  return merged;
}

function buildBushCardGeometry(rng, flower) {
  const cards = [];
  const n = rng.int(16, 20);
  const center = new THREE.Vector3(0, 0.45, 0);
  const radius = 0.55;
  for (let i = 0; i < n; i++) {
    const theta = rng.range(0, Math.PI * 2);
    const y = rng.range(-0.2, 1.0);
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const dir = new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r).normalize();
    const pos = center.clone().addScaledVector(dir, radius * rng.range(0.7, 1.0));
    const size = rng.range(0.7, 1.1);
    const roll = rng.range(0, Math.PI * 2);
    const tilt = rng.range(-0.6, 0.6);
    cards.push(createCardGeometry(size, pos, dir, roll, tilt, rng));
  }
  const merged = mergeGeometries(cards, false);
  setSphericalNormals(merged, center);
  if (flower) {
    addColorAttr(merged, (i, x, y, z) => {
      const v = 0.85 + 0.10 * Math.sin(x * 12 + z * 10);
      return _col.setRGB(v, v * 0.95, v * 0.90);
    });
  } else {
    addColorAttr(merged, (i, x, y, z) => {
      const v = 0.20 + 0.08 * Math.sin(x * 12 + z * 10);
      return _col.setRGB(v * 0.5, v * 1.3, v * 0.45);
    });
  }
  return merged;
}

function buildAgaveBlade(len, width, pitch, yaw, rng) {
  const segs = 7, rows = segs + 1, cols = 3;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices = [];
  const droop = rng.range(0.4, 0.9);
  for (let i = 0; i < rows; i++) {
    const t = i / segs;
    const z = len * t;
    const y = len * (Math.sin(pitch) * t - droop * t * t * 0.5);
    const hw = width * 0.5 * (1.0 - t * 0.85);
    const fold = 0.02;
    positions[(i * cols + 0) * 3] = -hw; positions[(i * cols + 0) * 3 + 1] = y; positions[(i * cols + 0) * 3 + 2] = z;
    positions[(i * cols + 1) * 3] = 0;   positions[(i * cols + 1) * 3 + 1] = y + fold; positions[(i * cols + 1) * 3 + 2] = z;
    positions[(i * cols + 2) * 3] = hw;  positions[(i * cols + 2) * 3 + 1] = y; positions[(i * cols + 2) * 3 + 2] = z;
    uvs[(i * cols + 0) * 2] = 0; uvs[(i * cols + 0) * 2 + 1] = t;
    uvs[(i * cols + 1) * 2] = 0.5; uvs[(i * cols + 1) * 2 + 1] = t;
    uvs[(i * cols + 2) * 2] = 1; uvs[(i * cols + 2) * 2 + 1] = t;
  }
  for (let i = 0; i < segs; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c, b = a + 1, cc = a + cols, d = cc + 1;
      indices.push(a, cc, b, b, cc, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.rotateY(yaw);
  return geo;
}

function buildAgaveGeometry(rng) {
  const blades = [];
  const n = rng.int(14, 18);
  for (let b = 0; b < n; b++) {
    const yaw = (b / n) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const pitch = rng.range(0.4, 1.0);
    const len = rng.range(0.7, 1.3);
    const width = rng.range(0.12, 0.22);
    blades.push(buildAgaveBlade(len, width, pitch, yaw, rng));
  }
  const merged = mergeGeometries(blades, false);
  addColorAttr(merged, (i, x, y, z) => {
    const v = 0.25 + 0.10 * Math.sin(x * 9 + z * 7);
    return _col.setRGB(v * 0.5, v * 1.5, v * 0.6);
  });
  return merged;
}

// ---------------------------------------------------------------------------
// foliage material helpers
// ---------------------------------------------------------------------------
function makeCardMaterial(map, cacheKey) {
  const m = new THREE.MeshStandardMaterial({
    map, alphaTest: 0.35, side: THREE.DoubleSide,
    roughness: 0.6, metalness: 0.0, vertexColors: true, transparent: false,
  });
  m.onBeforeCompile = (shader) => { patchAlphaMip(shader); };
  m.customProgramCacheKey = () => cacheKey;
  return m;
}

function makeCardDepthMaterial(map, cacheKey) {
  const m = new THREE.MeshDepthMaterial({
    depthPacking: THREE.BasicDepthPacking,
    map, alphaTest: 0.35, side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (shader) => { patchAlphaMip(shader); };
  m.customProgramCacheKey = () => cacheKey;
  return m;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
export function buildPalms(ctx) {
  const { scene, track, tex, sun } = ctx;
  const rng = makeRng(20240601);

  // ---- 5 variants: 3 coconut, 2 royal -------------------------------------
  const defs = [
    { type: 'coconut', height: 12.5, lean: 1.2, frondCount: 28 },
    { type: 'coconut', height: 10.0, lean: 0.8, frondCount: 26 },
    { type: 'coconut', height: 13.0, lean: 1.6, frondCount: 30 },
    { type: 'royal',   height: 13.5, lean: 0.3, frondCount: 24 },
    { type: 'royal',   height: 11.5, lean: 0.5, frondCount: 22 },
  ];
  const variants = [];
  for (let v = 0; v < 5; v++) {
    const d = defs[v];
    const leanX = (rng.chance(0.5) ? 1 : -1) * d.lean * rng.range(0.6, 1.0);
    const leanZ = (rng.chance(0.5) ? 1 : -1) * d.lean * rng.range(0.6, 1.0);
    const variant = { ...d, leanX, leanZ };
    const trunk = buildTrunkGeometry(variant, rng);
    const crown = buildCrownGeometry(variant, rng, trunk.topPoint, trunk.topTangent);
    variants.push({ trunkGeo: trunk.geometry, crownGeo: crown });
  }

  // ---- materials ----------------------------------------------------------
  const trunkMat = new THREE.MeshStandardMaterial({
    map: tex.bark.map, normalMap: tex.bark.normal,
    roughness: 0.85, metalness: 0.0, vertexColors: true,
  });

  const frondMat = new THREE.MeshStandardMaterial({
    map: tex.frond, alphaTest: 0.35, alphaToCoverage: false,
    side: THREE.DoubleSide, roughness: 0.55, metalness: 0.0,
    vertexColors: true, transparent: false,
  });
  frondMat.onBeforeCompile = (shader) => {
    patchWindVertex(shader, 0.18);
    patchAlphaMip(shader);
    shader.uniforms.uSunDir = { value: sun.clone().normalize() };
    shader.uniforms.uSunColor = { value: new THREE.Color(1.0, 0.92, 0.75) };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
      `)
      .replace('#include <opaque_fragment>', `
        vec3 sunDirView = normalize( (viewMatrix * vec4(uSunDir, 0.0)).xyz );
        vec3 viewDir = normalize( vViewPosition );
        float back = pow( clamp( dot(viewDir, -sunDirView), 0.0, 1.0 ), 2.0 );
        vec3 glow = vec3(0.55, 0.85, 0.25) * uSunColor * back * 1.2;
        outgoingLight += glow * diffuseColor.rgb;
        #include <opaque_fragment>
      `);
  };
  frondMat.customProgramCacheKey = () => 'palm-frond-wind-mip';

  const frondDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.BasicDepthPacking,
    map: tex.frond, alphaTest: 0.35, side: THREE.DoubleSide,
  });
  frondDepthMat.onBeforeCompile = (shader) => {
    patchWindVertex(shader, 0.18);
    patchAlphaMip(shader);
  };
  frondDepthMat.customProgramCacheKey = () => 'palm-frond-depth-wind-mip';

  const hedgeCoreMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0 });
  const hedgeCardMat = makeCardMaterial(tex.leaves, 'hedge-card-mip');
  const hedgeCardDepthMat = makeCardDepthMaterial(tex.leaves, 'hedge-card-depth-mip');
  const bushLeavesMat = makeCardMaterial(tex.leaves, 'bush-leaves-mip');
  const bushLeavesDepthMat = makeCardDepthMaterial(tex.leaves, 'bush-leaves-depth-mip');
  const bushFlowersMat = makeCardMaterial(tex.flowers, 'bush-flowers-mip');
  const bushFlowersDepthMat = makeCardDepthMaterial(tex.flowers, 'bush-flowers-depth-mip');
  const agaveMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.0, side: THREE.DoubleSide });

  // ---- placement helpers --------------------------------------------------
  const crossings = [250, 520, 1180, 1500, 1900];
  const nearCrossing = (s) => {
    for (let i = 0; i < crossings.length; i++) {
      if (Math.abs(track.delta(crossings[i], s)) < 4) return true;
    }
    return false;
  };
  const roadTooClose = (x, z) => {
    const pr = track.project(x, z);
    return Math.abs(pr.d) < 11.5;
  };

  const numChunks = Math.max(1, Math.ceil(track.length / 200));
  const chunkLen = track.length / numChunks;
  const chunkData = [];
  for (let c = 0; c < numChunks; c++) {
    chunkData.push({
      trunk: Array.from({ length: 5 }, () => []),
      crown: Array.from({ length: 5 }, () => []),
    });
  }

  let palmCount = 0;
  const MAX_PALMS = 320;

  function addPalmAt(x, y, z, variantIdx) {
    if (palmCount >= MAX_PALMS) return;
    palmCount++;
    const yaw = rng.range(0, Math.PI * 2);
    const sc = rng.range(0.85, 1.2);
    _pos.set(x, y, z);
    _euler.set(rng.range(-0.06, 0.06), yaw, rng.range(-0.06, 0.06), 'YXZ');
    _quat.setFromEuler(_euler);
    _scale.set(sc, sc * rng.range(0.95, 1.05), sc);
    _mat.compose(_pos, _quat, _scale);
    const pr = track.project(x, z);
    const ci = Math.min(numChunks - 1, Math.floor(track.wrap(pr.s) / chunkLen));
    chunkData[ci].trunk[variantIdx].push(_mat.clone());
    chunkData[ci].crown[variantIdx].push(_mat.clone());
  }
  function addPalm(s, d, variantIdx) {
    const p = track.point(s, d);
    if (roadTooClose(p.x, p.z)) return;
    addPalmAt(p.x, track.groundY(p.x, p.z), p.z, variantIdx);
  }

  // ---- roadside rows ------------------------------------------------------
  let s = rng.range(0, 15);
  while (s < track.length) {
    if (!nearCrossing(s) && rng.chance(0.78)) {
      for (let side = -1; side <= 1; side += 2) {
        const d = side * rng.range(12.6, 13.2);
        addPalm(s + rng.range(-1.5, 1.5), d, rng.int(0, 4));
      }
    }
    s += rng.range(14, 18);
  }

  // ---- extra promenade rows ----------------------------------------------
  for (let ss = 20; ss < 760; ss += rng.range(20, 28)) {
    if (nearCrossing(ss)) continue;
    for (const d of [19.2, 21.0]) {
      if (rng.chance(0.6)) addPalm(ss + rng.range(-3, 3), d + rng.range(-0.4, 0.4), rng.int(0, 4));
    }
  }

  // ---- natural beach clusters --------------------------------------------
  for (let i = 0; i < 10; i++) {
    const ss = rng.range(0, 760);
    const d = rng.range(22, 48);
    const p = track.point(ss, d);
    const coast = track.coast(p.x, p.z);
    if (coast < 10 || coast > 32) continue;
    const n = rng.int(2, 5);
    for (let k = 0; k < n; k++) {
      const x = p.x + rng.range(-6, 6), z = p.z + rng.range(-6, 6);
      if (roadTooClose(x, z)) continue;
      addPalmAt(x, track.groundY(x, z), z, rng.int(0, 4));
    }
  }

  // ---- infield park cluster ----------------------------------------------
  for (let i = 0; i < 18; i++) {
    const a = rng.range(0, Math.PI * 2), r = Math.sqrt(rng.range(0, 1)) * 58;
    const x = 110 + Math.cos(a) * r, z = 60 + Math.sin(a) * r;
    if (roadTooClose(x, z)) continue;
    addPalmAt(x, track.groundY(x, z), z, rng.int(0, 4));
  }

  // ---- beach park near s 780..1100 ---------------------------------------
  for (let i = 0; i < 18; i++) {
    const ss = rng.range(780, 1100);
    const d = rng.range(20, 45);
    const p = track.point(ss, d);
    if (roadTooClose(p.x, p.z)) continue;
    addPalmAt(p.x, track.groundY(p.x, p.z), p.z, rng.int(0, 4));
  }

  // ---- build chunked InstancedMeshes --------------------------------------
  const cullables = [];
  for (let c = 0; c < numChunks; c++) {
    const cd = chunkData[c];
    const cp = track.point((c + 0.5) * chunkLen, 0);
    for (let v = 0; v < 5; v++) {
      const tr = cd.trunk[v];
      if (tr.length) {
        const mesh = new THREE.InstancedMesh(variants[v].trunkGeo, trunkMat, tr.length);
        for (let i = 0; i < tr.length; i++) mesh.setMatrixAt(i, tr[i]);
        mesh.instanceMatrix.needsUpdate = true;
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        scene.add(mesh);
        cullables.push({ mesh, x: cp.x, z: cp.z });
      }
      const cr = cd.crown[v];
      if (cr.length) {
        const mesh = new THREE.InstancedMesh(variants[v].crownGeo, frondMat, cr.length);
        for (let i = 0; i < cr.length; i++) mesh.setMatrixAt(i, cr[i]);
        mesh.instanceMatrix.needsUpdate = true;
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.customDepthMaterial = frondDepthMat;
        mesh.computeBoundingSphere();
        scene.add(mesh);
        cullables.push({ mesh, x: cp.x, z: cp.z });
      }
    }
  }

  // ---- undergrowth --------------------------------------------------------
  const hedgeCoreGeo = buildHedgeCoreGeometry(rng);
  const hedgeCardGeo = buildHedgeCardGeometry(rng);
  const bushLeavesGeo = buildBushCardGeometry(rng, false);
  const bushFlowersGeo = buildBushCardGeometry(rng, true);
  const agaveGeo = buildAgaveGeometry(rng);

  const hedgeMats = [];
  const bushLeavesMats = [];
  const bushFlowersMats = [];
  const agaveMats = [];
  let underCount = 0;
  let us = rng.range(0, 16);
  while (us < track.length && underCount < 280) {
    if (!nearCrossing(us) && rng.chance(0.85)) {
      for (let side = -1; side <= 1; side += 2) {
        const d = side * rng.range(13.4, 15.5);
        const p = track.point(us, d);
        if (roadTooClose(p.x, p.z)) continue;
        const y = track.groundY(p.x, p.z);
        _pos.set(p.x, y, p.z);
        _euler.set(0, rng.range(0, Math.PI * 2), 0);
        _quat.setFromEuler(_euler);
        const sc = rng.range(0.7, 1.3);
        _scale.set(sc, sc, sc);
        _mat.compose(_pos, _quat, _scale);
        const m = _mat.clone();
        const roll = rng();
        if (roll < 0.30) hedgeMats.push(m);
        else if (roll < 0.55) bushLeavesMats.push(m);
        else if (roll < 0.75) bushFlowersMats.push(m);
        else agaveMats.push(m);
        underCount++;
      }
    }
    us += rng.range(14, 18);
  }

  function addUnderInstances(geo, mat, mats, castShadow, depthMat) {
    if (!mats.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, mats.length);
    for (let i = 0; i < mats.length; i++) mesh.setMatrixAt(i, mats[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    if (depthMat) mesh.customDepthMaterial = depthMat;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
  addUnderInstances(hedgeCoreGeo, hedgeCoreMat, hedgeMats, true, null);
  addUnderInstances(hedgeCardGeo, hedgeCardMat, hedgeMats, true, hedgeCardDepthMat);
  addUnderInstances(bushLeavesGeo, bushLeavesMat, bushLeavesMats, true, bushLeavesDepthMat);
  addUnderInstances(bushFlowersGeo, bushFlowersMat, bushFlowersMats, true, bushFlowersDepthMat);
  addUnderInstances(agaveGeo, agaveMat, agaveMats, true, null);

  // ---- update -------------------------------------------------------------
  const CULL_R2 = 620 * 620;
  return {
    update(dt, time, focus) {
      UNI.uTime.value = time;
      if (focus) {
        for (let i = 0; i < cullables.length; i++) {
          const c = cullables[i];
          const dx = focus.x - c.x, dz = focus.z - c.z;
          c.mesh.visible = (dx * dx + dz * dz) < CULL_R2;
        }
      }
    },
  };
}
