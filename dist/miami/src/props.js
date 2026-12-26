import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRACK } from './track.js';
import { box, boxB, cyl, plane, tubePath, roundedBox } from './geo.js';
import { makeRng } from './util.js';

/* =========================================================================
   MIAMI VELOCITY — props.js
   Static street furniture, gantries, arches, signs, lamps, parked cars and
   road-works obstacles.  Everything is generated in code, merged aggressively
   to stay inside the draw-call budget, and guarded so nothing solid ever
   stands inside |d| < 10.6 m of the centreline.
   ========================================================================= */

/* ----------------------------- tiny helpers ---------------------------- */

const _keepAttrs = ['position', 'normal', 'uv', 'color'];

function normalizeGeo(g) {
  for (const name of Object.keys(g.attributes)) {
    if (!_keepAttrs.includes(name)) g.deleteAttribute(name);
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const n = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
  if (!g.attributes.color) {
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3).fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  }
  if (g.index) {
    const ng = g.toNonIndexed();
    g.dispose();
    return ng;
  }
  return g;
}

function setGeoColor(g, color) {
  const c = new THREE.Color(color);
  const col = g.attributes.color;
  for (let i = 0; i < col.count; i++) col.setXYZ(i, c.r, c.g, c.b);
}

/**
 * Sign quad with 0..1 UVs.  Sign textures are clamped (not tiled), so the
 * metre-UV helpers (box/plane) would sample only a tiny corner of the map.
 * Faces +Z like THREE.PlaneGeometry.
 */
function signPlane(w, h) {
  return new THREE.PlaneGeometry(w, h);
}

/** Merge a list of {geo, x,y,z, rx,ry,rz, sx,sy,sz, color} into one geometry. */
function mergeParts(parts) {
  const geos = [];
  for (const p of parts) {
    let g = p.geo.clone();
    const e = new THREE.Euler(p.rx || 0, p.ry || 0, p.rz || 0, 'YXZ');
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x || 0, p.y || 0, p.z || 0),
      new THREE.Quaternion().setFromEuler(e),
      new THREE.Vector3(p.sx ?? p.s ?? 1, p.sy ?? p.s ?? 1, p.sz ?? p.s ?? 1)
    );
    g.applyMatrix4(m);
    g = normalizeGeo(g);
    if (p.color !== undefined) setGeoColor(g, p.color);
    geos.push(g);
  }
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

/* --------------------------- static merger ----------------------------- */

class StaticMerger {
  constructor() {
    this.groups = new Map();
  }
  add(matKey, geo, opts = {}) {
    let g = geo.clone();
    const m = new THREE.Matrix4();
    if (opts.matrix) {
      m.copy(opts.matrix);
    } else {
      const e = new THREE.Euler(opts.rx || 0, opts.ry || 0, opts.rz || 0, 'YXZ');
      m.compose(
        new THREE.Vector3(opts.x || 0, opts.y || 0, opts.z || 0),
        new THREE.Quaternion().setFromEuler(e),
        new THREE.Vector3(opts.sx ?? opts.s ?? 1, opts.sy ?? opts.s ?? 1, opts.sz ?? opts.s ?? 1)
      );
    }
    g.applyMatrix4(m);
    g = normalizeGeo(g);
    if (opts.color !== undefined) setGeoColor(g, opts.color);
    let arr = this.groups.get(matKey);
    if (!arr) { arr = []; this.groups.set(matKey, arr); }
    arr.push(g);
  }
  flush(scene, materials) {
    let count = 0;
    for (const [matKey, geos] of this.groups) {
      const mat = materials[matKey];
      if (!mat) { console.warn('[props] missing material', matKey); continue; }
      const merged = mergeGeometries(geos, false);
      if (!merged) { console.warn('[props] merge failed', matKey); continue; }
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.name = 'props_' + matKey;
      scene.add(mesh);
      count++;
      for (const g of geos) g.dispose();
    }
    this.groups.clear();
    return count;
  }
}

/* --------------------------- sign merger ------------------------------- */

class SignMerger {
  constructor(tex) {
    this.tex = tex;
    this.groups = new Map();
  }
  add(name, geo, opts = {}) {
    let g = geo.clone();
    const m = new THREE.Matrix4();
    if (opts.matrix) {
      m.copy(opts.matrix);
    } else {
      const e = new THREE.Euler(opts.rx || 0, opts.ry || 0, opts.rz || 0, 'YXZ');
      m.compose(
        new THREE.Vector3(opts.x || 0, opts.y || 0, opts.z || 0),
        new THREE.Quaternion().setFromEuler(e),
        new THREE.Vector3(1, 1, 1)
      );
    }
    g.applyMatrix4(m);
    g = normalizeGeo(g);
    let arr = this.groups.get(name);
    if (!arr) { arr = []; this.groups.set(name, arr); }
    arr.push(g);
  }
  flush(scene) {
    let count = 0;
    for (const [name, geos] of this.groups) {
      const map = this.tex.sign(name);
      if (!map) { console.warn('[props] missing sign texture', name); continue; }
      const mat = new THREE.MeshStandardMaterial({
        map,
        roughness: 0.55,
        metalness: 0.0,
        side: THREE.FrontSide,
        alphaTest: 0.5,
      });
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.name = 'sign_' + name;
      scene.add(mesh);
      count++;
      for (const g of geos) g.dispose();
    }
    this.groups.clear();
    return count;
  }
}

/* ------------------------- placement helpers --------------------------- */

const _lm = new THREE.Matrix4();
const _lm2 = new THREE.Matrix4();
const _lq = new THREE.Quaternion();
const _le = new THREE.Euler();
const _lv = new THREE.Vector3();
const _ls = new THREE.Vector3(1, 1, 1);

function trackMatrix(x, z, h, y = 0) {
  _le.set(0, h, 0, 'YXZ');
  _lq.setFromEuler(_le);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _lq, _ls);
}

/** add(geo, opts) with local offsets (local X = left, local Z = forward). */
function addLocal(add, geo, lx, ly, lz, x, z, h, color, opts = {}) {
  const cos = Math.cos(h), sin = Math.sin(h);
  const wx = x + lx * cos + lz * sin;
  const wz = z - lx * sin + lz * cos;
  add(geo, { x: wx, y: ly, z: wz, ry: h, color, ...opts });
}

/** add(geo, opts) with a full local rotation before the heading. */
function addLocalMat(add, geo, lx, ly, lz, x, z, h, rx, ry, rz, color) {
  _le.set(rx, ry, rz, 'YXZ');
  _lq.setFromEuler(_le);
  _lm2.compose(_lv.set(lx, ly, lz), _lq, _ls);
  _lm.makeRotationY(h);
  _lm.setPosition(x, 0, z);
  _lm.multiply(_lm2);
  add(geo, { matrix: _lm, color });
}

/** Guard: push a track-relative point outside |d| < minAbs using TRACK.project. */
function safePoint(s, d, minAbs = 10.6) {
  const p = TRACK.point(s, d);
  const proj = TRACK.project(p.x, p.z);
  if (Math.abs(proj.d) < minAbs) {
    const sign = proj.d >= 0 ? 1 : -1;
    const pp = TRACK.point(proj.s, sign * minAbs);
    return { x: pp.x, z: pp.z, h: pp.h, s: proj.s, d: sign * minAbs };
  }
  return { x: p.x, z: p.z, h: p.h, s, d };
}

/* --------------------------- truss helpers ----------------------------- */

function addTrussTower(add, x, z, h, height, size, color) {
  const half = size / 2;
  const t = 0.08;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    addLocal(add, box(t, height, t), sx * half, height / 2, sz * half, x, z, h, color);
  }
  const step = 1.4;
  for (let y = step; y < height; y += step) {
    for (const sz of [-1, 1]) {
      addLocal(add, box(size, t, t), 0, y, sz * half, x, z, h, color);
    }
    for (const sx of [-1, 1]) {
      addLocal(add, box(t, t, size), sx * half, y, 0, x, z, h, color);
    }
    for (const sz of [-1, 1]) {
      const diagLen = Math.hypot(size, step);
      const ang = Math.atan2(step, size);
      addLocalMat(add, box(diagLen, t * 0.6, t * 0.6), 0, y - step / 2, sz * half, x, z, h, 0, 0, ang, color);
      addLocalMat(add, box(diagLen, t * 0.6, t * 0.6), 0, y - step / 2, sz * half, x, z, h, 0, 0, -ang, color);
    }
  }
}

function addTrussBeam(add, x, z, h, length, y0, y1, color) {
  const half = length / 2;
  const t = 0.1;
  addLocal(add, box(length, t, t), 0, y0, 0, x, z, h, color);
  addLocal(add, box(length, t, t), 0, y1, 0, x, z, h, color);
  const segs = Math.max(2, Math.floor(length / 2));
  const segLen = length / segs;
  for (let i = 0; i <= segs; i++) {
    const lx = -half + i * segLen;
    addLocal(add, box(t, y1 - y0, t), lx, (y0 + y1) / 2, 0, x, z, h, color);
    if (i < segs) {
      const midX = lx + segLen / 2;
      const diagLen = Math.hypot(segLen, y1 - y0);
      const ang = Math.atan2(y1 - y0, segLen);
      addLocalMat(add, box(diagLen, t * 0.7, t * 0.7), midX, (y0 + y1) / 2, 0, x, z, h, 0, 0, ang, color);
      addLocalMat(add, box(diagLen, t * 0.7, t * 0.7), midX, (y0 + y1) / 2, 0, x, z, h, 0, 0, -ang, color);
    }
  }
}

/* ------------------------------ gantry --------------------------------- */

function buildGantry(ctx, addPaint, signs, startLightPositions, flagPositions) {
  const f = TRACK.at(0);
  const h = f.h, x = f.x, z = f.z;
  const rx = f.rx, rz = f.rz;
  const towerH = 8.2;
  const towerSize = 0.9;

  for (const side of [-1, 1]) {
    const d = side * 10.9;
    const tx = x + d * rx;
    const tz = z + d * rz;
    addTrussTower(addPaint, tx, tz, h, towerH, towerSize, 0xe8e8e8);

    // PA speaker on the inner face
    const innerD = d - side * 0.6;
    const sx = x + innerD * rx;
    const sz = z + innerD * rz;
    addLocal(addPaint, box(0.4, 0.6, 0.3), 0, 6.5, 0, sx, sz, h, 0x222222);

    // chequered side panel on the outer face
    const outerD = d + side * 0.5;
    const ox = x + outerD * rx;
    const oz = z + outerD * rz;
    const ry = side === 1 ? h - Math.PI / 2 : h + Math.PI / 2;
    signs.add('chequered', signPlane(1.2, 2.0), { x: ox, y: 4.0, z: oz, ry });

    flagPositions.push({ x: tx, y: towerH, z: tz, h });
  }

  // lattice beam
  addTrussBeam(addPaint, x, z, h, 21.8, 7.0, 7.8, 0xd0d0d0);

  // Finish banner spans the full width between the towers (beam is 21.8 m).
  // Drivers approach along +tangent, so the readable front face has its
  // normal pointing to -tangent (ry = h + PI); the back face is rotated PI
  // so its text is never mirrored.
  const bannerW = 21.8, bannerH = 1.2, bannerY = 6.3;
  // thin dark frame behind the banner, showing as a border from both sides
  addPaint(box(bannerW + 0.5, bannerH + 0.5, 0.1), {
    x: x + 0.14 * f.tx, y: bannerY, z: z + 0.14 * f.tz, ry: h, color: 0x141414,
  });
  signs.add('finish', signPlane(bannerW, bannerH), {
    x: x - 0.06 * f.tx, y: bannerY, z: z - 0.06 * f.tz, ry: h + Math.PI,
  });
  signs.add('finish', signPlane(bannerW, bannerH), {
    x: x + 0.06 * f.tx, y: bannerY, z: z + 0.06 * f.tz, ry: h,
  });

  // five start lights
  const lightD = [-2.4, -1.2, 0, 1.2, 2.4];
  for (let i = 0; i < 5; i++) {
    const d = lightD[i];
    const lx = x + d * rx;
    const lz = z + d * rz;
    addLocal(addPaint, box(0.5, 0.5, 0.3), 0, 7.4, 0, lx, lz, h, 0x111111);
    startLightPositions.push({
      x: lx - 0.18 * f.tx, y: 7.4, z: lz - 0.18 * f.tz, h,
    });
  }
}

/* ------------------------------- arches -------------------------------- */

function buildArch(ctx, addPaint, signs, neonAdd, s) {
  const f = TRACK.at(s);
  const h = f.h, x = f.x, z = f.z;
  const rx = f.rx, rz = f.rz;

  for (const side of [-1, 1]) {
    const d = side * 11;
    const px = x + d * rx;
    const pz = z + d * rz;
    addLocal(addPaint, cyl(0.22, 0.28, 5.0, 8), 0, 0, 0, px, pz, h, 0x22cccc);
    addLocal(addPaint, cyl(0.35, 0.35, 0.2, 8), 0, 0, 0, px, pz, h, 0x111111);
  }

  const pts = [];
  const N = 12;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const lx = 11 - 22 * t;
    const y = 5.0 + 1.2 * Math.sin(Math.PI * t);
    pts.push(new THREE.Vector3(lx, y, 0));
  }
  const m = trackMatrix(x, z, h);
  addPaint(tubePath(pts, 0.2, 12, 6), { matrix: m, color: 0x22cccc });

  const neonPts = pts.map((p) => new THREE.Vector3(p.x, p.y + 0.22, 0));
  neonAdd(tubePath(neonPts, 0.05, 12, 4), { matrix: m, color: 0x00ffff });

  const bannerY = 5.6;
  signs.add('checkpoint', signPlane(7.0, 1.0), {
    x: x - 0.05 * f.tx, y: bannerY, z: z - 0.05 * f.tz, ry: h + Math.PI,
  });
  signs.add('checkpoint', signPlane(7.0, 1.0), {
    x: x + 0.05 * f.tx, y: bannerY, z: z + 0.05 * f.tz, ry: h,
  });
}

/* --------------------------- highway signs ----------------------------- */

function buildHighwaySign(ctx, addPaint, signs, s, name) {
  const f = TRACK.at(s);
  const h = f.h, x = f.x, z = f.z;
  const rx = f.rx, rz = f.rz;

  const d = 11.5;
  const px = x + d * rx;
  const pz = z + d * rz;
  addLocal(addPaint, cyl(0.14, 0.18, 6.5, 8), 0, 0, 0, px, pz, h, 0x888888);

  const armLen = 10.5;
  const armD = 6.25;
  const ax = x + armD * rx;
  const az = z + armD * rz;
  addLocal(addPaint, box(armLen, 0.22, 0.22), 0, 6.0, 0, ax, az, h, 0x888888);

  const sd = 4.0;
  const sx = x + sd * rx;
  const sz = z + sd * rz;
  addLocal(addPaint, box(6.2, 2.7, 0.1), 0, 6.85, 0, sx, sz, h, 0x444444);
  signs.add(name, signPlane(6.0, 2.5), {
    x: sx - 0.06 * f.tx, y: 6.85, z: sz - 0.06 * f.tz, ry: h + Math.PI,
  });
}

/* ---------------------------- traffic signs ---------------------------- */

function findObstacleClusters() {
  const obs = TRACK.obstacles || [];
  if (obs.length === 0) return [];
  const sorted = obs.slice().sort((a, b) => a.s - b.s);
  const clusters = [];
  let cur = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].s - cur[cur.length - 1].s < 80) cur.push(sorted[i]);
    else { clusters.push(cur); cur = [sorted[i]]; }
  }
  clusters.push(cur);
  return clusters;
}

function buildTrafficSigns(ctx, metalAdd, signs) {
  const placements = [
    { s: 60, d: 11.4, type: 'speed50' }, { s: 120, d: -11.4, type: 'noparking' },
    { s: 240, d: 11.4, type: 'oneway' }, { s: 300, d: -11.4, type: 'speed50' },
    { s: 420, d: 11.4, type: 'stop' }, { s: 480, d: -11.4, type: 'noparking' },
    { s: 560, d: 11.4, type: 'speed50' }, { s: 620, d: -11.4, type: 'oneway' },
    { s: 700, d: 11.4, type: 'noparking' }, { s: 820, d: -11.4, type: 'speed50' },
    { s: 880, d: 11.4, type: 'stop' }, { s: 940, d: -11.4, type: 'oneway' },
    { s: 1060, d: 11.4, type: 'speed50' }, { s: 1120, d: -11.4, type: 'noparking' },
    { s: 1240, d: 11.4, type: 'stop' }, { s: 1300, d: -11.4, type: 'speed50' },
    { s: 1360, d: 11.4, type: 'oneway' }, { s: 1420, d: -11.4, type: 'noparking' },
    { s: 1540, d: 11.4, type: 'speed50' }, { s: 1600, d: -11.4, type: 'stop' },
    { s: 1700, d: 11.4, type: 'oneway' }, { s: 1760, d: -11.4, type: 'noparking' },
    { s: 1860, d: 11.4, type: 'speed50' }, { s: 1960, d: -11.4, type: 'stop' },
    { s: 2060, d: 11.4, type: 'oneway' }, { s: 2200, d: -11.4, type: 'speed50' },
  ];

  // roadwork signs 60 m before each obstacle cluster
  const clusters = findObstacleClusters();
  for (let i = 0; i < clusters.length; i++) {
    const s = TRACK.wrap(clusters[0].s - 60);
    placements.push({ s, d: i % 2 === 0 ? 11.4 : -11.4, type: 'roadwork' });
  }

  for (const p of placements) {
    const sp = safePoint(p.s, p.d, 10.6);
    const h = sp.h;
    addLocal(metalAdd, cyl(0.04, 0.04, 2.4, 6), 0, 0, 0, sp.x, sp.z, h, 0x666666);
    signs.add(p.type, signPlane(0.9, 0.9), {
      x: sp.x - 0.05 * Math.sin(h), y: 2.1, z: sp.z - 0.05 * Math.cos(h), ry: h + Math.PI,
    });
  }
}

/* ---------------------------- traffic lights --------------------------- */

function buildTrafficLight(ctx, addPaint, lampglowAdd, s) {
  const f = TRACK.at(s);
  const h = f.h, x = f.x, z = f.z;
  const rx = f.rx, rz = f.rz;

  const d = 11.5;
  const px = x + d * rx;
  const pz = z + d * rz;
  addLocal(addPaint, cyl(0.12, 0.16, 5.5, 8), 0, 0, 0, px, pz, h, 0x333333);

  const armLen = 9.5;
  const armD = 6.75;
  const ax = x + armD * rx;
  const az = z + armD * rz;
  addLocal(addPaint, box(armLen, 0.14, 0.14), 0, 5.2, 0, ax, az, h, 0x333333);

  const hd = 4.0;
  const hx = x + hd * rx;
  const hz = z + hd * rz;
  addLocal(addPaint, box(0.4, 1.2, 0.3), 0, 4.6, 0, hx, hz, h, 0x111111);

  const lampColors = [0xff0000, 0xffcc00, 0x00ff00];
  const lampYs = [5.0, 4.6, 4.2];
  for (let i = 0; i < 3; i++) {
    const lx = hx - 0.16 * f.tx;
    const lz = hz - 0.16 * f.tz;
    lampglowAdd(cyl(0.12, 0.12, 0.06, 8), {
      x: lx, y: lampYs[i], z: lz, rx: Math.PI / 2, ry: h, color: lampColors[i],
    });
    addLocal(addPaint, box(0.3, 0.06, 0.2), 0, lampYs[i] + 0.14, 0, hx, hz, h, 0x111111);
  }
}

/* ----------------------------- street lamps ---------------------------- */

function makeLampPostGeometry() {
  const parts = [];
  parts.push({ geo: cyl(0.18, 0.22, 0.4, 8), y: 0, color: 0x222222 });
  parts.push({ geo: cyl(0.06, 0.1, 7.6, 8), y: 0.4, color: 0x333333 });
  parts.push({ geo: cyl(0.12, 0.12, 0.15, 8), y: 7.8, color: 0x444444 });
  for (const side of [-1, 1]) {
    const pts = [
      new THREE.Vector3(0, 8.0, 0),
      new THREE.Vector3(side * 0.3, 8.25, 0),
      new THREE.Vector3(side * 0.8, 8.4, 0),
      new THREE.Vector3(side * 1.2, 8.35, 0),
    ];
    parts.push({ geo: tubePath(pts, 0.045, 8, 5), y: 0, color: 0x333333 });
  }
  const metal = mergeParts(parts);

  const glowParts = [];
  for (const side of [-1, 1]) {
    glowParts.push({ geo: box(0.3, 0.12, 0.3), x: side * 1.2, y: 8.3, z: 0, color: 0xffffcc });
  }
  const glow = mergeParts(glowParts);
  return { metal, glow };
}

function buildStreetLamps(ctx, metalAdd, lampglowAdd, fabricAdd) {
  const lampGeo = makeLampPostGeometry();
  const checkpoints = [0, ...TRACK.checkpoints];
  const step = 34;
  let idx = 0;
  for (let s = 17; s < TRACK.length; s += step) {
    let skip = false;
    for (const cp of checkpoints) {
      if (Math.abs(TRACK.delta(cp, s)) < 6) { skip = true; break; }
    }
    if (skip) continue;
    const side = idx % 2 === 0 ? 1 : -1;
    const d = side * 11.6;
    const sp = safePoint(s, d, 10.6);
    const h = sp.h;
    const m = trackMatrix(sp.x, sp.z, h);
    metalAdd(lampGeo.metal, { matrix: m });
    lampglowAdd(lampGeo.glow, { matrix: m });

    if (s < 760 && idx % 2 === 0) {
      fabricAdd(plane(0.6, 1.5), {
        x: sp.x, y: 5.0, z: sp.z, ry: h + Math.PI / 2, color: 0xff6688,
      });
    }
    idx++;
  }
}

/* ------------------------------ furniture ------------------------------ */

function addBench(woodAdd, metalAdd, x, z, h, color) {
  addLocal(woodAdd, box(1.8, 0.08, 0.5), 0, 0.45, 0, x, z, h, color);
  addLocal(woodAdd, box(1.8, 0.45, 0.08), 0, 0.7, -0.22, x, z, h, color);
  for (const sx of [-0.7, 0.7]) {
    addLocal(metalAdd, box(0.06, 0.45, 0.4), sx, 0.225, 0, x, z, h, 0x222222);
  }
}

function addBin(metalAdd, x, z, h) {
  addLocal(metalAdd, cyl(0.3, 0.25, 0.8, 8), 0, 0, 0, x, z, h, 0x2a4a2a);
  addLocal(metalAdd, cyl(0.32, 0.32, 0.06, 8), 0, 0.8, 0, x, z, h, 0x111111);
}

function addHydrant(paintAdd, x, z, h) {
  addLocal(paintAdd, cyl(0.12, 0.14, 0.6, 8), 0, 0, 0, x, z, h, 0xcc2222);
  addLocal(paintAdd, cyl(0.16, 0.16, 0.1, 8), 0, 0.6, 0, x, z, h, 0xcc2222);
  addLocal(paintAdd, box(0.3, 0.08, 0.08), 0, 0.45, 0, x, z, h, 0xcc2222);
}

function addNewsBox(paintAdd, x, z, h) {
  addLocal(paintAdd, box(0.5, 0.8, 0.4), 0, 0.4, 0, x, z, h, 0x2244aa);
  addLocal(paintAdd, box(0.4, 0.1, 0.3), 0, 0.85, 0, x, z, h, 0x111111);
}

function addPlanter(concreteAdd, grassAdd, x, z, h) {
  addLocal(concreteAdd, box(1.0, 0.5, 1.0), 0, 0.25, 0, x, z, h, 0x999999);
  addLocal(grassAdd, box(0.9, 0.1, 0.9), 0, 0.5, 0, x, z, h, 0x3a7a3a);
}

function addParkingMeter(metalAdd, x, z, h) {
  addLocal(metalAdd, cyl(0.04, 0.04, 1.1, 6), 0, 0, 0, x, z, h, 0x555555);
  addLocal(metalAdd, box(0.2, 0.25, 0.15), 0, 1.15, 0, x, z, h, 0x333333);
}

function addBusShelter(metalAdd, windowAdd, woodAdd, x, z, h) {
  // roof
  addLocal(metalAdd, box(3.0, 0.1, 1.4), 0, 2.4, 0, x, z, h, 0x222222);
  // posts
  for (const sx of [-1.4, 1.4]) for (const sz of [-0.6, 0.6]) {
    addLocal(metalAdd, box(0.08, 2.4, 0.08), sx, 1.2, sz, x, z, h, 0x222222);
  }
  // glass back and sides
  addLocal(windowAdd, box(2.8, 1.8, 0.04), 0, 1.3, -0.6, x, z, h, 0x88aacc);
  addLocal(windowAdd, box(0.04, 1.8, 1.2), -1.4, 1.3, 0, x, z, h, 0x88aacc);
  addLocal(windowAdd, box(0.04, 1.8, 1.2), 1.4, 1.3, 0, x, z, h, 0x88aacc);
  // bench
  addLocal(woodAdd, box(2.4, 0.08, 0.4), 0, 0.45, -0.3, x, z, h, 0x8a5a2a);
}

function addPhoneBooth(paintAdd, windowAdd, x, z, h) {
  addLocal(paintAdd, box(1.0, 2.2, 1.0), 0, 1.1, 0, x, z, h, 0xcc3333);
  addLocal(windowAdd, box(0.8, 1.4, 0.04), 0, 1.3, 0.5, x, z, h, 0x88aacc);
  addLocal(windowAdd, box(0.04, 1.4, 0.8), 0.5, 1.3, 0, x, z, h, 0x88aacc);
  addLocal(windowAdd, box(0.04, 1.4, 0.8), -0.5, 1.3, 0, x, z, h, 0x88aacc);
  addLocal(paintAdd, box(1.1, 0.1, 1.1), 0, 2.25, 0, x, z, h, 0x992222);
}

function addCafeSet(woodAdd, fabricAdd, metalAdd, x, z, h, color) {
  // table
  addLocal(woodAdd, cyl(0.5, 0.5, 0.05, 10), 0, 0.72, 0, x, z, h, 0x8a5a2a);
  addLocal(metalAdd, cyl(0.04, 0.04, 0.72, 6), 0, 0, 0, x, z, h, 0x333333);
  // umbrella
  addLocal(fabricAdd, cyl(0.02, 0.02, 2.2, 6), 0, 0, 0, x, z, h, 0x333333);
  addLocal(fabricAdd, cyl(0.05, 1.2, 0.5, 10), 0, 2.0, 0, x, z, h, color);
  // chairs
  for (const ang of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const cx = Math.sin(ang) * 0.9;
    const cz = Math.cos(ang) * 0.9;
    addLocal(woodAdd, box(0.4, 0.05, 0.4), cx, 0.45, cz, x, z, h, 0x8a5a2a);
    addLocal(woodAdd, box(0.4, 0.4, 0.05), cx, 0.65, cz - 0.18, x, z, h, 0x8a5a2a);
  }
}

function addBikeRack(metalAdd, x, z, h) {
  for (let i = 0; i < 3; i++) {
    const lx = -0.8 + i * 0.8;
    addLocal(metalAdd, box(0.06, 0.8, 0.06), lx, 0.4, 0, x, z, h, 0x555555);
    addLocal(metalAdd, box(0.06, 0.06, 0.6), lx, 0.8, 0, x, z, h, 0x555555);
  }
}

function addBicycle(metalAdd, x, z, h, color) {
  // wheels
  for (const sz of [-0.5, 0.5]) {
    addLocal(metalAdd, cyl(0.3, 0.3, 0.04, 10), 0, 0.3, sz, x, z, h, 0x111111, { rx: Math.PI / 2 });
  }
  // frame
  addLocal(metalAdd, box(0.04, 0.04, 1.0), 0, 0.55, 0, x, z, h, color);
  addLocal(metalAdd, box(0.04, 0.5, 0.04), 0, 0.55, -0.3, x, z, h, color);
  addLocal(metalAdd, box(0.04, 0.5, 0.04), 0, 0.55, 0.3, x, z, h, color);
  addLocal(metalAdd, box(0.3, 0.04, 0.04), 0, 0.8, 0.3, x, z, h, color);
}

function buildFurniture(ctx, add, mergers, rng) {
  const woodAdd = (geo, opts) => mergers.wood.add('wood', geo, opts);
  const metalAdd = (geo, opts) => mergers.metal.add('metal', geo, opts);
  const fabricAdd = (geo, opts) => mergers.fabric.add('fabric', geo, opts);
  const windowAdd = (geo, opts) => mergers.window.add('window', geo, opts);
  const concreteAdd = (geo, opts) => mergers.concrete.add('concrete', geo, opts);
  const paintAdd = (geo, opts) => mergers.paint.add('paint', geo, opts);
  const grassAdd = (geo, opts) => mergers.paint.add('paint', geo, opts);

  const benchColors = [0x8a5a2a, 0x6a4a2a, 0x9a6a3a];
  const cafeColors = [0xff6688, 0x66ccff, 0xffcc66, 0x99ff99];

  // benches
  for (let i = 0; i < 10; i++) {
    const s = rng.range(40, TRACK.length - 40);
    const side = rng.chance(0.5) ? 1 : -1;
    const sp = safePoint(s, side * rng.range(13.8, 15.0), 10.6);
    addBench(woodAdd, metalAdd, sp.x, sp.z, sp.h, rng.pick(benchColors));
  }
  // litter bins
  for (let i = 0; i < 12; i++) {
    const s = rng.range(40, TRACK.length - 40);
    const side = rng.chance(0.5) ? 1 : -1;
    const sp = safePoint(s, side * rng.range(13.5, 14.5), 10.6);
    addBin(metalAdd, sp.x, sp.z, sp.h);
  }
  // fire hydrants
  for (let i = 0; i < 6; i++) {
    const s = rng.range(40, TRACK.length - 40);
    const side = rng.chance(0.5) ? 1 : -1;
    const sp = safePoint(s, side * 13.6, 10.6);
    addHydrant(paintAdd, sp.x, sp.z, sp.h);
  }
  // newspaper boxes
  for (let i = 0; i < 6; i++) {
    const s = rng.range(40, TRACK.length - 40);
    const side = rng.chance(0.5) ? 1 : -1;
    const sp = safePoint(s, side * 14.2, 10.6);
    addNewsBox(paintAdd, sp.x, sp.z, sp.h);
  }
  // bus shelters (2)
  for (const s of [430, 1230]) {
    const side = s < 1000 ? 1 : -1;
    const sp = safePoint(s, side * 14.5, 10.6);
    addBusShelter(metalAdd, windowAdd, woodAdd, sp.x, sp.z, sp.h);
  }
  // bike rack with 4 bicycles
  {
    const sp = safePoint(880, 14.5, 10.6);
    addBikeRack(metalAdd, sp.x, sp.z, sp.h);
    const bikeColors = [0xff4444, 0x44ff44, 0x4444ff, 0xffff44];
    for (let i = 0; i < 4; i++) {
      const bx = sp.x + Math.cos(sp.h) * (-0.8 + i * 0.55);
      const bz = sp.z - Math.sin(sp.h) * (-0.8 + i * 0.55);
      addBicycle(metalAdd, bx, bz, sp.h, bikeColors[i]);
    }
  }
  // planters
  for (let i = 0; i < 8; i++) {
    const s = rng.range(40, TRACK.length - 40);
    const side = rng.chance(0.5) ? 1 : -1;
    const sp = safePoint(s, side * rng.range(14.0, 15.5), 10.6);
    addPlanter(concreteAdd, grassAdd, sp.x, sp.z, sp.h);
  }
  // phone booth
  {
    const sp = safePoint(1560, -14.5, 10.6);
    addPhoneBooth(paintAdd, windowAdd, sp.x, sp.z, sp.h);
  }
  // parking meters
  for (let i = 0; i < 8; i++) {
    const s = rng.range(40, TRACK.length - 40);
    const side = rng.chance(0.5) ? 1 : -1;
    const sp = safePoint(s, side * 13.5, 10.6);
    addParkingMeter(metalAdd, sp.x, sp.z, sp.h);
  }
  // café tables with umbrellas near shops
  for (let i = 0; i < 4; i++) {
    const s = rng.range(1150, 2100);
    const side = rng.chance(0.5) ? 1 : -1;
    const sp = safePoint(s, side * rng.range(14.0, 15.5), 10.6);
    addCafeSet(woodAdd, fabricAdd, metalAdd, sp.x, sp.z, sp.h, rng.pick(cafeColors));
  }
}

/* ----------------------------- parked cars ----------------------------- */

function makeCarGeometry(variant) {
  const parts = [];
  const body = 0xffffff;
  const glass = 0x0a0a14;
  const tyre = 0x050505;
  const head = 0xff2200;
  const tail = 0xff0000;

  if (variant === 0) {
    // sedan
    parts.push({ geo: roundedBox(1.8, 0.55, 4.2, 0.12, 2), y: 0.55, color: body });
    parts.push({ geo: roundedBox(1.6, 0.5, 2.2, 0.1, 2), y: 1.05, z: -0.2, color: body });
    parts.push({ geo: box(1.62, 0.4, 0.05), y: 1.05, z: 0.9, color: glass });
    parts.push({ geo: box(1.62, 0.4, 0.05), y: 1.05, z: -1.3, color: glass });
    parts.push({ geo: box(0.05, 0.4, 2.0), x: 0.81, y: 1.05, z: -0.2, color: glass });
    parts.push({ geo: box(0.05, 0.4, 2.0), x: -0.81, y: 1.05, z: -0.2, color: glass });
    for (const sx of [-0.8, 0.8]) for (const sz of [-1.4, 1.4]) {
      parts.push({ geo: cyl(0.32, 0.32, 0.22, 10), x: sx, y: 0.32, z: sz, rz: Math.PI / 2, color: tyre });
    }
    parts.push({ geo: box(0.3, 0.12, 0.05), x: -0.6, y: 0.6, z: 2.11, color: head });
    parts.push({ geo: box(0.3, 0.12, 0.05), x: 0.6, y: 0.6, z: 2.11, color: head });
    parts.push({ geo: box(0.3, 0.12, 0.05), x: -0.6, y: 0.6, z: -2.11, color: tail });
    parts.push({ geo: box(0.3, 0.12, 0.05), x: 0.6, y: 0.6, z: -2.11, color: tail });
  } else if (variant === 1) {
    // SUV
    parts.push({ geo: roundedBox(1.9, 0.7, 4.4, 0.12, 2), y: 0.65, color: body });
    parts.push({ geo: roundedBox(1.7, 0.65, 2.6, 0.1, 2), y: 1.3, z: -0.2, color: body });
    parts.push({ geo: box(1.72, 0.5, 0.05), y: 1.3, z: 1.1, color: glass });
    parts.push({ geo: box(1.72, 0.5, 0.05), y: 1.3, z: -1.5, color: glass });
    parts.push({ geo: box(0.05, 0.5, 2.4), x: 0.86, y: 1.3, z: -0.2, color: glass });
    parts.push({ geo: box(0.05, 0.5, 2.4), x: -0.86, y: 1.3, z: -0.2, color: glass });
    for (const sx of [-0.85, 0.85]) for (const sz of [-1.5, 1.5]) {
      parts.push({ geo: cyl(0.38, 0.38, 0.25, 10), x: sx, y: 0.38, z: sz, rz: Math.PI / 2, color: tyre });
    }
    parts.push({ geo: box(0.35, 0.15, 0.05), x: -0.65, y: 0.75, z: 2.21, color: head });
    parts.push({ geo: box(0.35, 0.15, 0.05), x: 0.65, y: 0.75, z: 2.21, color: head });
    parts.push({ geo: box(0.35, 0.15, 0.05), x: -0.65, y: 0.75, z: -2.21, color: tail });
    parts.push({ geo: box(0.35, 0.15, 0.05), x: 0.65, y: 0.75, z: -2.21, color: tail });
  } else {
    // convertible classic
    parts.push({ geo: roundedBox(1.75, 0.45, 4.0, 0.12, 2), y: 0.5, color: body });
    parts.push({ geo: box(1.5, 0.4, 0.05), y: 0.95, z: 0.6, rx: -0.3, color: glass });
    parts.push({ geo: box(0.05, 0.25, 1.6), x: 0.8, y: 0.85, z: -0.3, color: glass });
    parts.push({ geo: box(0.05, 0.25, 1.6), x: -0.8, y: 0.85, z: -0.3, color: glass });
    for (const sx of [-0.8, 0.8]) for (const sz of [-1.3, 1.3]) {
      parts.push({ geo: cyl(0.3, 0.3, 0.2, 10), x: sx, y: 0.3, z: sz, rz: Math.PI / 2, color: tyre });
    }
    parts.push({ geo: box(1.8, 0.1, 0.1), y: 0.45, z: 2.01, color: 0xcccccc });
    parts.push({ geo: box(1.8, 0.1, 0.1), y: 0.45, z: -2.01, color: 0xcccccc });
    parts.push({ geo: box(0.25, 0.1, 0.05), x: -0.55, y: 0.55, z: 2.01, color: head });
    parts.push({ geo: box(0.25, 0.1, 0.05), x: 0.55, y: 0.55, z: 2.01, color: head });
    parts.push({ geo: box(0.25, 0.1, 0.05), x: -0.55, y: 0.55, z: -2.01, color: tail });
    parts.push({ geo: box(0.25, 0.1, 0.05), x: 0.55, y: 0.55, z: -2.01, color: tail });
  }
  return mergeParts(parts);
}

function buildParkedCars(ctx, scene, mats, rng) {
  const pastel = [0xffb3ba, 0xbae1ff, 0xbaffc9, 0xffffba, 0xffdfba, 0xe0bbff, 0xffc6ff, 0xc9f0ff];
  const placements = [];
  const checkpoints = [0, ...TRACK.checkpoints];
  let attempts = 0;
  while (placements.length < 24 && attempts < 200) {
    attempts++;
    const s = rng.range(30, TRACK.length - 30);
    let near = false;
    for (const cp of checkpoints) {
      if (Math.abs(TRACK.delta(cp, s)) < 12) { near = true; break; }
    }
    if (near) continue;
    const side = placements.length % 2 === 0 ? 1 : -1;
    const d = side * rng.range(15.2, 16.4);
    const sp = safePoint(s, d, 10.6);
    placements.push({ x: sp.x, z: sp.z, h: sp.h, variant: placements.length % 3, color: rng.pick(pastel) });
  }

  const geos = [makeCarGeometry(0), makeCarGeometry(1), makeCarGeometry(2)];
  const counts = [0, 0, 0];
  for (const p of placements) counts[p.variant]++;

  const meshes = [];
  for (let v = 0; v < 3; v++) {
    if (counts[v] === 0) { meshes.push(null); continue; }
    const im = new THREE.InstancedMesh(geos[v], mats.paint, counts[v]);
    im.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    scene.add(im);
    meshes.push(im);
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3(1, 1, 1);
  const c = new THREE.Color();
  const idx = [0, 0, 0];
  for (const pl of placements) {
    const im = meshes[pl.variant];
    if (!im) continue;
    e.set(0, pl.h, 0, 'YXZ');
    q.setFromEuler(e);
    p.set(pl.x, 0, pl.z);
    m.compose(p, q, s);
    im.setMatrixAt(idx[pl.variant], m);
    im.setColorAt(idx[pl.variant], c.set(pl.color));
    idx[pl.variant]++;
  }
  for (let v = 0; v < 3; v++) {
    if (meshes[v]) {
      meshes[v].instanceMatrix.needsUpdate = true;
      if (meshes[v].instanceColor) meshes[v].instanceColor.needsUpdate = true;
    }
  }
}

/* ------------------------------ obstacles ------------------------------ */

function makeConeGeometry() {
  const parts = [];
  parts.push({ geo: box(0.5, 0.05, 0.5), y: 0.025, color: 0x111111 });
  parts.push({ geo: cyl(0.03, 0.22, 0.7, 8), y: 0.05, color: 0xff6600 });
  parts.push({ geo: cyl(0.17, 0.17, 0.08, 8), y: 0.25, color: 0xffffff });
  parts.push({ geo: cyl(0.10, 0.10, 0.08, 8), y: 0.5, color: 0xffffff });
  return mergeParts(parts);
}

function makeBarrelGeometry() {
  const parts = [];
  parts.push({ geo: cyl(0.32, 0.32, 0.05, 10), y: 0, color: 0x111111 });
  parts.push({ geo: cyl(0.28, 0.28, 0.9, 10), y: 0.05, color: 0xff6600 });
  parts.push({ geo: cyl(0.285, 0.285, 0.2, 10), y: 0.4, color: 0xffffff });
  parts.push({ geo: cyl(0.28, 0.28, 0.05, 10), y: 0.95, color: 0x111111 });
  return mergeParts(parts);
}

function makeBarricadeGeometry() {
  const parts = [];
  parts.push({ geo: box(2.0, 0.5, 0.06), y: 0.9, color: 0xffffff });
  for (let i = 0; i < 4; i++) {
    const x = -0.75 + i * 0.5;
    parts.push({ geo: box(0.15, 0.55, 0.07), x, y: 0.9, z: 0.035, rz: Math.PI / 4, color: 0xff6600 });
  }
  for (const sx of [-0.9, 0.9]) {
    parts.push({ geo: box(0.06, 0.9, 0.06), x: sx, y: 0.45, z: 0, color: 0x333333 });
    parts.push({ geo: box(0.06, 0.9, 0.06), x: sx, y: 0.45, z: 0.2, rx: 0.2, color: 0x333333 });
    parts.push({ geo: box(0.06, 0.9, 0.06), x: sx, y: 0.45, z: -0.2, rx: -0.2, color: 0x333333 });
  }
  parts.push({ geo: box(1.8, 0.06, 0.06), y: 0.3, color: 0x333333 });
  return mergeParts(parts);
}

function makeAmberLampGeometry() {
  const parts = [];
  for (const sx of [-0.9, 0.9]) {
    parts.push({ geo: box(0.12, 0.12, 0.12), x: sx, y: 1.2, z: 0, color: 0xffaa00 });
  }
  return mergeParts(parts);
}

export function buildObstacles(ctx) {
  const { scene, mats } = ctx;
  const obstacles = TRACK.obstacles || [];
  const byType = { cone: [], barrel: [], barrier: [] };
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    if (byType[o.type]) byType[o.type].push(i);
  }

  const geos = { cone: makeConeGeometry(), barrel: makeBarrelGeometry(), barrier: makeBarricadeGeometry() };
  const mat = mats.paint;
  const meshes = {};
  for (const type of ['cone', 'barrel', 'barrier']) {
    const count = byType[type].length;
    if (count === 0) { meshes[type] = null; continue; }
    const im = new THREE.InstancedMesh(geos[type], mat, count);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    scene.add(im);
    meshes[type] = im;
  }

  const amberCount = byType.barrier.length;
  let amberMesh = null;
  let amberMaterial = null;
  if (amberCount > 0) {
    amberMaterial = new THREE.MeshBasicMaterial({ color: 0xffaa00 });
    amberMesh = new THREE.InstancedMesh(makeAmberLampGeometry(), amberMaterial, amberCount);
    amberMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    amberMesh.frustumCulled = false;
    scene.add(amberMesh);
  }

  const localIndex = { cone: 0, barrel: 0, barrier: 0 };
  const indexMap = obstacles.map((o) => ({ type: o.type, li: localIndex[o.type]++ }));

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);

  function update(state) {
    if (!state) return;
    for (let i = 0; i < obstacles.length; i++) {
      const st = state[i];
      if (!st) continue;
      const { type, li } = indexMap[i];
      const im = meshes[type];
      if (!im) continue;
      _e.set(st.rx || 0, st.ry || 0, st.rz || 0, 'YXZ');
      _q.setFromEuler(_e);
      _p.set(st.x, st.y, st.z);
      _m.compose(_p, _q, _s);
      im.setMatrixAt(li, _m);
      if (type === 'barrier' && amberMesh) amberMesh.setMatrixAt(li, _m);
    }
    for (const type of ['cone', 'barrel', 'barrier']) {
      if (meshes[type]) meshes[type].instanceMatrix.needsUpdate = true;
    }
    if (amberMesh) amberMesh.instanceMatrix.needsUpdate = true;
  }

  return { meshes, update, amberMaterial };
}

/* ------------------------------ flags ---------------------------------- */

function makeFlagGeometry() {
  const g = new THREE.PlaneGeometry(1.5, 1.0, 8, 4);
  g.translate(0.75, 0, 0);
  return g;
}

function makeFlagMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0xff3344) },
    },
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float w = p.x / 1.5;
        p.z += sin(uTime * 4.0 + p.x * 3.0) * 0.12 * w;
        p.y += sin(uTime * 3.0 + p.x * 2.0) * 0.05 * w;
        vec4 mvPosition = vec4(p, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float stripe = step(0.5, fract(vUv.y * 4.0));
        vec3 col = mix(uColor, vec3(1.0), stripe * 0.6);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
}

/* --------------------------- start lights ------------------------------ */

let startLightMesh = null;

export function setStartLights(n, go) {
  if (!startLightMesh) return;
  const count = startLightMesh.count;
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    if (go) c.setRGB(0, 3, 0);
    else if (i < n) c.setRGB(3, 0, 0);
    else c.setRGB(0.05, 0.05, 0.05);
    startLightMesh.setColorAt(i, c);
  }
  if (startLightMesh.instanceColor) startLightMesh.instanceColor.needsUpdate = true;
}

/* =============================== build ================================= */

export function buildProps(ctx) {
  const { scene, tex, mats, batch, rng } = ctx;

  const mergers = {
    paint: new StaticMerger(),
    metal: new StaticMerger(),
    wood: new StaticMerger(),
    fabric: new StaticMerger(),
    window: new StaticMerger(),
    concrete: new StaticMerger(),
    neon: new StaticMerger(),
    lampglow: new StaticMerger(),
  };
  const signs = new SignMerger(tex);

  const addPaint = (geo, opts) => { if (batch) batch.add('paint', geo, opts); };
  const addMetal = (geo, opts) => mergers.metal.add('metal', geo, opts);
  const addNeon = (geo, opts) => mergers.neon.add('neon', geo, opts);
  const addLampglow = (geo, opts) => mergers.lampglow.add('lampglow', geo, opts);
  const addFabric = (geo, opts) => mergers.fabric.add('fabric', geo, opts);

  const startLightPositions = [];
  const flagPositions = [];

  // 1. start / finish gantry
  buildGantry(ctx, addPaint, signs, startLightPositions, flagPositions);

  // 2. checkpoint arches
  for (const s of TRACK.checkpoints) buildArch(ctx, addPaint, signs, addNeon, s);

  // 3. overhead highway signs
  buildHighwaySign(ctx, addPaint, signs, 180, 'exitBeach');
  buildHighwaySign(ctx, addPaint, signs, 1000, 'exitDowntown');
  buildHighwaySign(ctx, addPaint, signs, 1640, 'exitCalle');

  // 4. traffic signs
  buildTrafficSigns(ctx, addMetal, signs);

  // 5. traffic lights
  for (const s of [520, 1180, 1500, 1900]) buildTrafficLight(ctx, addPaint, addLampglow, s);

  // 6. street lamps
  buildStreetLamps(ctx, addMetal, addLampglow, addFabric);

  // 7. street furniture
  buildFurniture(ctx, null, mergers, rng);

  // 8. parked cars
  buildParkedCars(ctx, scene, mats, rng);

  // 9. road-works obstacles
  const obstacles = buildObstacles(ctx);

  // start-light instanced lenses
  const lensGeo = box(0.35, 0.35, 0.06);
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  startLightMesh = new THREE.InstancedMesh(lensGeo, lensMat, 5);
  startLightMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  startLightMesh.frustumCulled = false;
  scene.add(startLightMesh);

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);
  const _c = new THREE.Color();

  for (let i = 0; i < 5; i++) {
    const lp = startLightPositions[i];
    _e.set(0, lp.h, 0, 'YXZ');
    _q.setFromEuler(_e);
    _p.set(lp.x, lp.y, lp.z);
    _m.compose(_p, _q, _s);
    startLightMesh.setMatrixAt(i, _m);
    startLightMesh.setColorAt(i, _c.setRGB(0.05, 0.05, 0.05));
  }
  startLightMesh.instanceMatrix.needsUpdate = true;
  if (startLightMesh.instanceColor) startLightMesh.instanceColor.needsUpdate = true;

  // team flags
  const flagGeo = makeFlagGeometry();
  const flagMat = makeFlagMaterial();
  const flagMesh = new THREE.InstancedMesh(flagGeo, flagMat, 2);
  flagMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  flagMesh.frustumCulled = false;
  scene.add(flagMesh);
  for (let i = 0; i < 2; i++) {
    const fp = flagPositions[i];
    _e.set(0, fp.h + Math.PI, 0, 'YXZ');
    _q.setFromEuler(_e);
    _p.set(fp.x, fp.y, fp.z);
    _m.compose(_p, _q, _s);
    flagMesh.setMatrixAt(i, _m);
  }
  flagMesh.instanceMatrix.needsUpdate = true;

  // flush all merged static geometry
  for (const key of Object.keys(mergers)) mergers[key].flush(scene, mats);
  signs.flush(scene);

  // initial start-light state
  setStartLights(0, false);

  function update(dt, time, focus) {
    flagMat.uniforms.uTime.value = time;
    if (obstacles.amberMaterial) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 6.0);
      obstacles.amberMaterial.color.setRGB(1.0 * pulse + 0.2, 0.6 * pulse + 0.1, 0.0);
    }
  }

  return { update };
}
