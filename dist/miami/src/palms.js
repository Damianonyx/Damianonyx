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
// trunk: tube along a cubic bezier, flared base, ring-scar UVs, vertex colour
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

  for (let j = 0; j <= tubular; j++) {
    const t = j / tubular;
    const c = curve.getPointAt(t);
    const N = frames.normals[j];
    const B = frames.binormals[j];
    let r = v.baseR + (v.topR - v.baseR) * t + v.flare * Math.exp(-t * 18);
    if (v.type === 'royal' && t > 0.82) r += 0.035; // crownshaft swell
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      const s = Math.sin(a), co = Math.cos(a);
      const nx = co * N.x + s * B.x;
      const ny = co * N.y + s * B.y;
      const nz = co * N.z + s * B.z;
      positions.push(c.x + r * nx, c.y + r * ny, c.z + r * nz);
      normals.push(nx, ny, nz);
      uvs.push(i / radial, t * 4.0);
      let cr, cg, cb;
      if (v.type === 'royal') {
        if (t > 0.82) { cr = 0.30; cg = 0.52; cb = 0.20; }
        else { const w = 0.72 + 0.07 * Math.sin(t * 22.0); cr = w; cg = w * 0.97; cb = w * 0.90; }
      } else {
        const w = 0.40 + 0.11 * t; cr = w * 1.06; cg = w * 0.88; cb = w * 0.70;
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

  // coconut cluster baked into the trunk geometry (bark material, brown)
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
// one frond: curved gravity-bent arc, V cross-section (3 columns), 7 segments
// ---------------------------------------------------------------------------
function buildFrond(len, width, pitch, droop, yaw, rng) {
  const segs = 7, rows = segs + 1, cols = 3;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices = [];
  const twist = rng.range(-0.4, 0.4);

  const pts = [];
  for (let i = 0; i < rows; i++) {
    const t = i / segs;
    const z = len * t;
    const y = len * (Math.sin(pitch) * t - droop * t * t * 0.5);
    pts.push(new THREE.Vector3(0, y, z));
  }
  const T = new THREE.Vector3(), S = new THREE.Vector3(), U = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < rows; i++) {
    const t = i / segs;
    const p = pts[i];
    if (i < rows - 1) T.subVectors(pts[i + 1], p);
    else T.subVectors(p, pts[i - 1]);
    T.normalize();
    S.crossVectors(T, worldUp);
    if (S.lengthSq() < 1e-4) S.set(1, 0, 0);
    S.normalize();
    U.crossVectors(S, T).normalize();
    const tw = twist * t;
    const ct = Math.cos(tw), st = Math.sin(tw);
    const sx = S.x * ct + U.x * st, sy = S.y * ct + U.y * st, sz = S.z * ct + U.z * st;
    const ux = -S.x * st + U.x * ct, uy = -S.y * st + U.y * ct, uz = -S.z * st + U.z * ct;
    const fold = 0.05 * (width / 0.65);
    const hw = width * 0.5;
    positions[(i * cols + 0) * 3] = p.x - sx * hw;
    positions[(i * cols + 0) * 3 + 1] = p.y - sy * hw;
    positions[(i * cols + 0) * 3 + 2] = p.z - sz * hw;
    positions[(i * cols + 1) * 3] = p.x + ux * fold;
    positions[(i * cols + 1) * 3 + 1] = p.y + uy * fold;
    positions[(i * cols + 1) * 3 + 2] = p.z + uz * fold;
    positions[(i * cols + 2) * 3] = p.x + sx * hw;
    positions[(i * cols + 2) * 3 + 1] = p.y + sy * hw;
    positions[(i * cols + 2) * 3 + 2] = p.z + sz * hw;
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
  // baked sway weight: 0 at base, 1 at tip (quadratic => stronger toward tips)
  const sway = new Float32Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    const t = i / segs;
    for (let c = 0; c < cols; c++) sway[i * cols + c] = t * t;
  }
  geo.setAttribute('sway', new THREE.BufferAttribute(sway, 1));
  return geo;
}

// ---------------------------------------------------------------------------
// crown: 20-26 fronds of varied age + hue, aligned to trunk-top tangent
// ---------------------------------------------------------------------------
function buildCrownGeometry(v, rng, topPoint, topTangent) {
  const fronds = [];
  const count = v.frondCount;
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(up, topTangent.clone().normalize());
  for (let f = 0; f < count; f++) {
    const t = f / count;
    let age;
    if (f < count * 0.20) age = 0;       // young, upright
    else if (f < count * 0.70) age = 1;  // mature, horizontal
    else if (f < count * 0.90) age = 2;  // old, drooping
    else age = 3;                        // dead, brown hanging
    const yaw = t * Math.PI * 2 + rng.range(-0.2, 0.2);
    const L = rng.range(3.2, 4.4);
    let pitch, droop, len, width, base;
    if (age === 0) { pitch = rng.range(0.9, 1.3); droop = rng.range(0.2, 0.6); len = L * 0.8; width = 0.50; base = new THREE.Color(0.45, 0.65, 0.25); }
    else if (age === 1) { pitch = rng.range(0.15, 0.5); droop = rng.range(0.8, 1.4); len = L; width = 0.65; base = new THREE.Color(0.30, 0.55, 0.18); }
    else if (age === 2) { pitch = rng.range(-0.2, 0.1); droop = rng.range(1.6, 2.4); len = L * 0.95; width = 0.60; base = new THREE.Color(0.28, 0.45, 0.15); }
    else { pitch = rng.range(-0.5, -0.2); droop = rng.range(2.2, 3.0); len = L * 0.85; width = 0.50; base = new THREE.Color(0.45, 0.32, 0.15); }
    const g = buildFrond(len, width, pitch, droop, yaw, rng);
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
// undergrowth geometries
// ---------------------------------------------------------------------------
function buildHedgeGeometry(rng) {
  const g = new THREE.BoxGeometry(1.3, 0.75, 0.9, 4, 3, 3);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = Math.sin(x * 7.1 + y * 5.3) * Math.cos(z * 6.7 + y * 4.1) * 0.06;
    pos.setXYZ(i, x + n * 0.5, y + n, z + n * 0.5);
  }
  g.computeVertexNormals();
  addColorAttr(g, (i, x, y, z) => {
    const v = 0.24 + 0.10 * Math.sin(x * 10 + z * 8);
    return _col.setRGB(v * 0.6, v * 1.4, v * 0.5);
  });
  return g;
}

function buildSimpleBlade(len, width, pitch, yaw, rng) {
  const segs = 5, rows = segs + 1, cols = 3;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices = [];
  const droop = rng.range(0.3, 0.8);
  for (let i = 0; i < rows; i++) {
    const t = i / segs;
    const z = len * t;
    const y = len * (Math.sin(pitch) * t - droop * t * t * 0.5);
    const hw = width * 0.5 * (1.0 - t * 0.6);
    const fold = 0.03;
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

function buildBladeClump(rng) {
  const blades = [];
  const n = 8;
  for (let b = 0; b < n; b++) {
    const yaw = (b / n) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const pitch = rng.range(0.5, 1.1);
    const len = rng.range(0.6, 1.2);
    const width = rng.range(0.10, 0.20);
    blades.push(buildSimpleBlade(len, width, pitch, yaw, rng));
  }
  const merged = mergeGeometries(blades, false);
  addColorAttr(merged, (i, x, y, z) => {
    const v = 0.25 + 0.10 * Math.sin(x * 9 + z * 7);
    return _col.setRGB(v * 0.5, v * 1.5, v * 0.6);
  });
  return merged;
}

function buildBushGeometry(rng, flower) {
  const g = new THREE.SphereGeometry(0.55, 8, 6);
  g.scale(1.0, 0.75, 1.0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = Math.sin(x * 9 + y * 7) * Math.cos(z * 8 + y * 5) * 0.08;
    pos.setXYZ(i, x * (1 + n), y * (1 + n), z * (1 + n));
  }
  g.computeVertexNormals();
  addColorAttr(g, (i, x, y, z) => {
    if (y > 0.12 && rng.chance(0.35)) return flower;
    const v = 0.20 + 0.08 * Math.sin(x * 12 + z * 10);
    return _col.setRGB(v * 0.5, v * 1.3, v * 0.45);
  });
  return g;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
export function buildPalms(ctx) {
  const { scene, track, tex, sun } = ctx;
  const rng = makeRng(20240601);

  // ---- 5 variants: 3 coconut, 2 royal -------------------------------------
  const defs = [
    { type: 'coconut', height: 12.5, lean: 1.2, frondCount: 24 },
    { type: 'coconut', height: 10.0, lean: 0.8, frondCount: 22 },
    { type: 'coconut', height: 13.0, lean: 1.6, frondCount: 26 },
    { type: 'royal',   height: 13.5, lean: 0.3, frondCount: 22 },
    { type: 'royal',   height: 11.5, lean: 0.5, frondCount: 20 },
  ];
  const variants = [];
  for (let v = 0; v < 5; v++) {
    const d = defs[v];
    const leanX = (rng.chance(0.5) ? 1 : -1) * d.lean * rng.range(0.6, 1.0);
    const leanZ = (rng.chance(0.5) ? 1 : -1) * d.lean * rng.range(0.6, 1.0);
    const variant = {
      ...d, leanX, leanZ,
      baseR: d.type === 'coconut' ? 0.24 : 0.22,
      topR:  d.type === 'coconut' ? 0.13 : 0.14,
      flare: d.type === 'coconut' ? 0.06 : 0.02,
    };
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
    map: tex.frond, alphaTest: 0.45, alphaToCoverage: false,
    side: THREE.DoubleSide, roughness: 0.55, metalness: 0.0,
    vertexColors: true, transparent: false,
  });
  frondMat.onBeforeCompile = (shader) => {
    patchWindVertex(shader, 0.18);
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
        vec3 glow = diffuseColor.rgb * uSunColor * back * 0.6;
        outgoingLight += glow;
        #include <opaque_fragment>
      `);
  };
  frondMat.customProgramCacheKey = () => 'palm-frond-wind';

  const frondDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.BasicDepthPacking,
    map: tex.frond, alphaTest: 0.45, side: THREE.DoubleSide,
  });
  frondDepthMat.onBeforeCompile = (shader) => { patchWindVertex(shader, 0.18); };
  frondDepthMat.customProgramCacheKey = () => 'palm-frond-depth-wind';

  const underMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.65, metalness: 0.0, side: THREE.DoubleSide,
  });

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
    // find chunk by nearest track s (cheap: use project once)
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

  // ---- roadside rows: both sides |d| 12.6..13.2, every 14..18 m -----------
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

  // ---- extra promenade rows on the beach straight (right, d 19..21) -------
  for (let ss = 20; ss < 760; ss += rng.range(20, 28)) {
    if (nearCrossing(ss)) continue;
    for (const d of [19.2, 21.0]) {
      if (rng.chance(0.6)) addPalm(ss + rng.range(-3, 3), d + rng.range(-0.4, 0.4), rng.int(0, 4));
    }
  }

  // ---- natural beach clusters (coast 10..32, west / right side) -----------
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

  // ---- infield park cluster (110, 60, r 60) -------------------------------
  for (let i = 0; i < 18; i++) {
    const a = rng.range(0, Math.PI * 2), r = Math.sqrt(rng.range(0, 1)) * 58;
    const x = 110 + Math.cos(a) * r, z = 60 + Math.sin(a) * r;
    if (roadTooClose(x, z)) continue;
    addPalmAt(x, track.groundY(x, z), z, rng.int(0, 4));
  }

  // ---- beach park near s 780..1100 (right, d 20..45) ----------------------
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

  // ---- undergrowth: ~260 clumps at |d| 13.4..15.5 -------------------------
  const underGeos = [
    buildHedgeGeometry(rng),
    buildBladeClump(rng),
    buildBushGeometry(rng, new THREE.Color(0.85, 0.15, 0.60)),
  ];
  const underInstances = [[], [], []];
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
        underInstances[rng.int(0, 2)].push(_mat.clone());
        underCount++;
      }
    }
    us += rng.range(14, 18);
  }
  for (let t = 0; t < 3; t++) {
    const arr = underInstances[t];
    if (!arr.length) continue;
    const mesh = new THREE.InstancedMesh(underGeos[t], underMat, arr.length);
    for (let i = 0; i < arr.length; i++) mesh.setMatrixAt(i, arr[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }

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
