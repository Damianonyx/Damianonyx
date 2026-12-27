import * as THREE from 'three';
import { rng, clamp, sat, smoothstep, lerp, noise2, fbm2 } from './core.js';
import { height, pathClear, SUN, PEBBLE, ROCKS, MUSHROOMS, ARCH } from './layout.js';
import { litMaterial, U } from './light.js';
import { TRIPLANAR_GLSL } from './textures.js';

// ---------------- shared ----------------
const TILE_LEAF = 40, TILE_BARK = 26;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();

function U_(extra) { const o = {}; for (const k in U) o[k] = U[k]; return Object.assign(o, extra || {}); }
function setStatic(o) { o.updateMatrix(); o.matrixAutoUpdate = false; return o; }

// grass blade LOD: seg along, 4 across with V fold + midrib; unit blade (h=1, w=1 at base)
function bladeGeometry(seg) {
  const across = [-1, -0.42, 0, 0.42, 1];
  const pos = [], uv = [], idx = [], nor = [];
  for (let i = 0; i <= seg; i++) {
    const v = i / seg, taper = (1 - v) * (1 - v * 0.35);
    for (let j = 0; j < 5; j++) {
      const a = across[j], fold = Math.abs(a) * 0.30 * (1 - v * 0.6);
      pos.push(a * 0.5, v, -fold * (1 - Math.abs(a)) * 0 + fold); // V: edges forward
      uv.push(a, v);
      nor.push(0, 0.2, 1);
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < 4; j++) {
    const a = i * 5 + j, b = a + 5;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// CPU mirror of the blade shape (no wind), v in 0..1, returns local (x,y,z) then yaw+base applied
function bladePoint(len, wid, bend, twist, yaw, bx, bz, v, out) {
  const arc = bend * v * v;
  const y = len * (v - 0.42 * arc);
  const zl = len * (bend * v * v * 0.85);
  const xl = twist * len * 0.12 * v * v;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  out[0] = bx + xl * cy + zl * sy;
  out[1] = y;
  out[2] = bz - xl * sy + zl * cy;
  return out;
}

const BLADE_VERT_DECL = `
attribute vec4 aBlade; attribute float aSeed; attribute vec3 aBase; attribute float aYaw;
`;
const BLADE_VERT = `
float hgt = position.y;
float taper = (1.0 - hgt) * (1.0 - hgt * 0.35);
float wid = aBlade.y * taper;
float bend = aBlade.z, twist = aBlade.w;
vec3 P = vec3(position.x * wid, aBlade.x * (hgt - 0.42 * bend * hgt * hgt),
              aBlade.x * (bend * hgt * hgt * 0.85) + twist * aBlade.x * 0.12 * hgt * hgt + (abs(position.x) * aBlade.y * 0.30 * (1.0 - hgt * 0.6)) * 0.55);
float cy = cos(aYaw), sy = sin(aYaw);
vec3 Pr = vec3(P.x * cy + P.z * sy, P.y, -P.x * sy + P.z * cy);
P = aBase + Pr;
float midrib = (1.0 - abs(uvv.x)) ;
N = normalize(vec3(0.0, 0.25, 1.0) + vec3(uvv.x * 0.6, 0.0, 0.0));
`;
const BLADE_VERTWORLD = `
float wph = uTime * 2.199 + aBase.x * 0.045 + aBase.z * 0.031;
float gust = sin(wph) * 0.6 + sin(wph * 0.37 + aBase.z * 0.012) * 0.4;
float amp = (3.6 + 2.2 * aSeed) * hgt * hgt * uWind;
wP.x += gust * amp;
wP.z += 0.55 * gust * amp * sin(wph * 0.71 + 1.3);
wN = normalize(wN + vec3(gust * amp * 0.12, 0.0, 0.0));
`;
const BLADE_FRAG_DECL = `
varying float vH; varying float vSeed; varying float vAx;
float bladeDry;
`;
const BLADE_FRAG = `
float vein = abs(fract(vAx * 6.0 + 0.5) - 0.5);           // 12 veins
float veinLine = smoothstep(0.16, 0.02, vein);
float fib = vnoise(vec2(vAx * 90.0, vH * 7.0 + vSeed * 31.0)) * 0.5 + vnoise(vec2(vAx * 230.0, vH * 22.0)) * 0.5;
bladeDry = step(0.88, vSeed);
vec3 g1 = vec3(0.085, 0.17, 0.028), g2 = vec3(0.16, 0.30, 0.055);
vec3 fresh = mix(g1, g2, fib * 0.7 + veinLine * 0.35);
fresh = mix(fresh, vec3(0.30, 0.34, 0.10), smoothstep(0.72, 1.0, vH) * 0.75);   // yellowed tips
vec3 straw = mix(vec3(0.42, 0.32, 0.15), vec3(0.55, 0.45, 0.24), fib);
s.albedo = mix(fresh, straw, bladeDry);
s.albedo *= mix(0.34, 1.0, smoothstep(0.0, 0.22, vH));                        // base AO + pale sheath
s.albedo = mix(s.albedo, vec3(0.30, 0.36, 0.14), (1.0 - smoothstep(0.0, 0.10, vH)) * 0.55 * (1.0 - bladeDry));
float ripple = (vnoise(vec2(vAx * 60.0, vH * 3.0)) - 0.5) * 0.25 + veinLine * 0.3;
s.normal = normalize(s.normal + vec3(ripple * 0.5, 0.0, 0.0));
s.rough = 0.42; s.spec = 0.045; s.clear = 0.25; s.wrap = 0.55;
s.trans = mix(vec3(0.22, 0.42, 0.05), vec3(0.34, 0.26, 0.10), bladeDry) * (0.75 + 0.45 * fib);
s.ao = mix(0.5, 1.0, smoothstep(0.0, 0.45, vH));
if (s.wrap > 0.5 && Ng.x != Ng.x) {}
`;
const BLADE_DISCARD = `
float dEdge = abs(vAx);
if (dEdge > (1.0 - smoothstep(0.86, 1.0, vH)) * 1.02) discard;
`;

function bladeMaterial(T, uniforms) {
  return litMaterial({
    name: 'grass', uniforms: U_(uniforms), side: THREE.DoubleSide,
    vertexDecl: BLADE_VERT_DECL, vertex: BLADE_VERT, vertexWorld: BLADE_VERTWORLD,
    fragmentDecl: BLADE_FRAG_DECL, fragment: BLADE_FRAG, discardCode: BLADE_DISCARD,
  });
}

// ---------------- grass ----------------
function buildGrass(ctx) {
  const { T } = ctx;
  const group = new THREE.Group(); group.name = 'grass';
  const R = rng(90210);
  // gather tuft bases: near route & far field, avoid mound, pathClear>5
  const tufts = [];
  // route proxy samples: waypoints region approximated by sampling walk route corridor
  const routePts = [];
  for (let i = 0; i < 220; i++) { // coarse route polyline from journey import-free sampling: use layout + hardcoded corridor
    const t = i / 219;
    // corridor from (176,70) through mound to (-31,63.5) approximated with the outdoor leg + tunnels
    // outdoor path (x,z): rim(-7,-19)->(-22,-46)->(-44,-70)->(-52,-85)->(-59,-104)->(-54,-130)->(-36,-154)->(-10,-172)->(12,-177)->(30,-174)->(47,-163)->(59.6,-149.4)->(50,-136)->(41,-116)->(31,-90)->(20,-58)->(9,-31)->(4,-19)
    routePts.push([-7 - 60 * t + 90 * Math.sin(t * 3.1), -19 - 160 * t + 30 * Math.sin(t * 6.0)]);
  }
  function nearRoute(x, z, rad) {
    for (let i = 0; i < routePts.length; i += 3) {
      const dx = x - routePts[i][0], dz = z - routePts[i][1];
      if (dx * dx + dz * dz < rad * rad) return true;
    }
    return false;
  }
  function mkTuft(x, z, n) {
    const y = height(x, z);
    const fan = R.range(0.25, 0.85);
    for (let k = 0; k < n; k++) {
      const a = R.range(0, Math.PI * 2), rr = R.range(0, 2.4);
      const bx = x + Math.cos(a) * rr, bz = z + Math.sin(a) * rr;
      const len = R.range(70, 230) * (R.float() < 0.12 ? 0.55 : 1);
      const wid = R.range(3, 7.5) * (len / 160);
      const bend = R.range(0.18, 0.55), twist = R.range(-1, 1);
      tufts.push({ x: bx, y: height(bx, bz), z: bz, yaw: a + R.range(-0.5, 0.5), len, wid, bend, twist, seed: R.float(), fan });
    }
  }
  // near-route tufts (2600 blades)
  let tries = 0;
  while (tufts.length < 2600 && tries++ < 90000) {
    const x = R.range(-170, 170), z = R.range(-230, 130);
    const r = Math.hypot(x, z);
    if (r < 78 && R.float() > smoothstep(58, 80, r)) continue;          // bare mound
    if (pathClear(x, z) < 5) continue;
    if (!nearRoute(x, z, 170)) continue;
    mkTuft(x, z, R.int(4, 9));
  }
  const nearCount = tufts.length;
  // far field (9000 thin)
  tries = 0; let far = 0;
  while (far < 9000 && tries++ < 260000) {
    const a = R.range(0, Math.PI * 2), rr = Math.sqrt(R.float()) * 700 + 60;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr - 40;
    if (pathClear(x, z) < 5) continue;
    if (Math.hypot(x, z) < 80) continue;
    const y = height(x, z);
    const len = R.range(70, 210), wid = R.range(2, 4.5);
    tufts.push({ x, y, z, yaw: R.range(0, 6.28), len, wid, bend: R.range(0.2, 0.6), twist: R.range(-1, 1), seed: R.float(), fan: 1 });
    far++;
  }
  const N = tufts.length;
  // split into 3 LOD meshes by index ranges: near big / near thin / far thin
  const lods = [
    { seg: 24, list: [] }, { seg: 12, list: [] }, { seg: 5, list: [] },
  ];
  for (let i = 0; i < N; i++) lods[i < nearCount ? 0 : 1].list.push(tufts[i]);
  // far thin reuse lod1 geometry but separate mesh for culling: put far into lod2
  lods[1].list = tufts.slice(0, nearCount); // near = lod0 actually; fix below
  lods[0].list = []; lods[1].list = []; lods[2].list = [];
  for (let i = 0; i < N; i++) lods[i < nearCount ? 0 : 2].list.push(tufts[i]);

  const meshes = [];
  const chunks = new Map(); // key -> {mesh, indices[]} per lod
  function key(x, z) { return ((x / 60) | 0) + 4096 + (((z / 60) | 0) + 4096) * 8192; }

  for (let li = 0; li < 3; li++) {
    const L = lods[li]; if (!L.list.length) continue;
    const g = bladeGeometry(L.seg);
    const n = L.list.length;
    const aBlade = new Float32Array(n * 4), aSeed = new Float32Array(n), aBase = new Float32Array(n * 3), aYaw = new Float32Array(n);
    const mat = bladeMaterial(T, {});
    const im = new THREE.InstancedMesh(g, mat, n);
    im.castShadow = li === 0; im.receiveShadow = true;
    im.frustumCulled = false;
    const chunkIds = new Map();
    for (let i = 0; i < n; i++) {
      const b = L.list[i];
      aBlade[i * 4] = b.len; aBlade[i * 4 + 1] = b.wid; aBlade[i * 4 + 2] = b.bend; aBlade[i * 4 + 3] = b.twist;
      aSeed[i] = b.seed; aBase[i * 3] = b.x; aBase[i * 3 + 1] = b.y - 1.5; aBase[i * 3 + 2] = b.z; aYaw[i] = b.yaw;
      _p.set(b.x, b.y - 1.5, b.z); _q.identity(); _s.set(1, 1, 1); _m.compose(_p, _q, _s);
      im.setMatrixAt(i, _m);
      const k = key(b.x, b.z);
      if (!chunkIds.has(k)) chunkIds.set(k, []);
      chunkIds.get(k).push(i);
    }
    g.setAttribute('aBlade', new THREE.InstancedBufferAttribute(aBlade, 4));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 1));
    g.setAttribute('aBase', new THREE.InstancedBufferAttribute(aBase, 3));
    g.setAttribute('aYaw', new THREE.InstancedBufferAttribute(aYaw, 1));
    // varyings for fragment
    const mat2 = mat; // varyings injected via onBeforeCompile not allowed; use defines path:
    setStatic(im);
    im.userData.chunks = chunkIds;
    im.userData.lod = li;
    meshes.push(im); group.add(im);
  }
  // inject varyings through vertex code (append assignments) - we instead patch material fragment via defines:
  // Simpler: modify BLADE shaders to output varyings by editing material.vertexShader/fragmentShader.
  for (const im of meshes) {
    const m = im.material;
    m.vertexShader = m.vertexShader
      .replace('void main() {', 'varying float vH; varying float vSeed; varying float vAx;\nvoid main() {')
      .replace('#include <begin_vertex>', 'vH = position.y; vSeed = aSeed; vAx = position.x;\n#include <begin_vertex>');
    m.fragmentShader = m.fragmentShader
      .replace('void main() {', 'varying float vH; varying float vSeed; varying float vAx;\nvoid main() {');
    m.needsUpdate = true;
  }
  return { group, meshes, tufts, nearCount, N };
}

// ---------------- leaves ----------------
function leafGeometry(w, l, curl, seg = 24) {
  // sheet in xz, uv = mm; curl: edges lift; midrib crease
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= seg; j++) {
    const v = j / seg, zz = (v - 0.5) * l;
    const halfw = w * 0.5 * Math.sin(Math.PI * Math.pow(v, 0.8)) * (1 + 0.12 * Math.sin(v * 22));
    for (let i = 0; i <= seg; i++) {
      const u = i / seg, xx = (u - 0.5) * 2 * halfw;
      const edge = Math.pow(Math.abs(u - 0.5) * 2, 2.2);
      const y = curl * (edge * 0.8 + Math.pow(v, 2) * 0.35) + Math.sin(u * Math.PI) * 0.4;
      pos.push(xx, y, zz); uv.push(xx + w * 0.5, zz + l * 0.5);
    }
  }
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const a = j * (seg + 1) + i, b = a + seg + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const LEAF_FRAG = `
vec2 pmm = vUv;
float mid = abs(pmm.x - ${'0.5'} * uLeafSize.x);
float veins = 0.0;
float side = abs(fract((pmm.y + mid * 1.7) / 5.5) - 0.5);
veins = smoothstep(0.30, 0.05, side) * smoothstep(2.0, 6.0, mid);
float midrib = smoothstep(1.6, 0.3, mid);
float fib = vnoise(pmm * 3.0) * 0.5 + 0.5;
vec3 base = uLeafCol * (0.75 + 0.5 * fib);
base = mix(base, base * 0.45, midrib * 0.8);
base = mix(base, base * 0.62, veins * 0.7);
s.albedo = base;
s.normal = normalize(s.normal + vec3((vnoise(pmm * 8.0) - 0.5) * 0.4, 0.0, (vnoise(pmm * 7.0 + 9.0) - 0.5) * 0.4));
s.rough = 0.62; s.spec = 0.03; s.wrap = 0.6; s.clear = 0.12;
s.trans = uLeafCol * 1.6 + vec3(0.40, 0.17, 0.045) * 0.6;
s.ao = 0.75 + 0.25 * fib;
`;
const LEAF_DISCARD = `
vec2 q = (vUv / uLeafSize) - 0.5;
float vv = q.y + 0.5;
float outline = sin(3.14159 * pow(clamp(vv, 0.001, 0.999), 0.8)) * (1.0 + 0.14 * sin(vv * 21.0 + uLeafSeed));
float serr = 0.035 * sin(vv * 90.0 + uLeafSeed * 7.0);
if (abs(q.x) > outline * 0.5 + serr) discard;
if (vv < 0.004 || vv > 0.996) discard;
`;

function buildLeaves(ctx) {
  const { T } = ctx;
  const group = new THREE.Group(); group.name = 'leaves';
  const R = rng(5150);
  const geos = [leafGeometry(30, 52, 3.2), leafGeometry(36, 64, 4.0), leafGeometry(24, 40, 2.4)];
  const mats = [];
  const palette = [[0.34, 0.16, 0.045], [0.42, 0.22, 0.07], [0.24, 0.11, 0.035], [0.30, 0.19, 0.08], [0.19, 0.09, 0.03]];
  const items = [];
  let tries = 0;
  while (items.length < 46 && tries++ < 40000) {
    const a = R.range(0, 6.28), rr = 30 + Math.sqrt(R.float()) * 320;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr - 60;
    if (pathClear(x, z) < 14) continue;
    const y = height(x, z);
    items.push({ x, y, z, yaw: R.range(0, 6.28), pitch: R.range(-0.12, 0.12), s: R.range(0.7, 1.5), g: R.int(0, 2), col: R.pick(palette), seed: R.float() });
  }
  for (let gi = 0; gi < 3; gi++) {
    const list = items.filter(it => it.g === gi); if (!list.length) continue;
    const u = {
      uLeafSize: { value: new THREE.Vector2(gi === 0 ? 30 : gi === 1 ? 36 : 24, gi === 0 ? 52 : gi === 1 ? 64 : 40) },
      uLeafCol: { value: new THREE.Color(0.3, 0.15, 0.05) },
      uLeafSeed: { value: 0 },
    };
    const mat = litMaterial({
      name: 'deadleaf', uniforms: U_(u), side: THREE.DoubleSide,
      fragmentDecl: 'uniform vec2 uLeafSize; uniform vec3 uLeafCol; uniform float uLeafSeed;',
      fragment: LEAF_FRAG, discardCode: LEAF_DISCARD,
    });
    mat.uniforms.uLeafSize.value = u.uLeafSize.value;
    const im = new THREE.InstancedMesh(geos[gi], mat, list.length);
    im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
    const cols = new Float32Array(list.length * 3), seeds = new Float32Array(list.length);
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      _e.set(it.pitch, it.yaw, 0); _q.setFromEuler(_e);
      _p.set(it.x, it.y + 0.4, it.z); _s.set(it.s, it.s, it.s);
      _m.compose(_p, _q, _s); im.setMatrixAt(i, _m);
      cols[i * 3] = it.col[0]; cols[i * 3 + 1] = it.col[1]; cols[i * 3 + 2] = it.col[2]; seeds[i] = it.seed;
    }
    // per-instance colour/seed via instance attributes read in shader: patch
    geos[gi].setAttribute('iCol', new THREE.InstancedBufferAttribute(cols, 3));
    geos[gi].setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    mat.vertexShader = mat.vertexShader
      .replace('void main() {', 'attribute vec3 iCol; attribute float iSeed; varying vec3 vCol; varying float vSeed2;\nvoid main() {')
      .replace('#include <begin_vertex>', 'vCol = iCol; vSeed2 = iSeed;\n#include <begin_vertex>');
    mat.fragmentShader = mat.fragmentShader
      .replace('void main() {', 'varying vec3 vCol; varying float vSeed2;\nvoid main() {')
      .replace('s.albedo = base;', 's.albedo = base * (vCol / max(vec3(0.30,0.15,0.05), vec3(0.001)));')
      .replace('uLeafSeed', 'vSeed2');
    mat.uniforms.uLeafSeed.value = 1.0;
    mat.needsUpdate = true;
    setStatic(im); group.add(im);
    mats.push(im);
  }
  // ---- ARCH leaf vault ----
  const arch = buildArchLeaf(ctx);
  group.add(arch);
  return { group, leaves: mats, arch };
}

function buildArchLeaf(ctx) {
  const { T } = ctx;
  const nx = 70, nz = 40;
  const pos = [], uv = [], idx = [];
  const cx = 8, cz = -177, L = 56, W = 34;
  for (let j = 0; j <= nz; j++) {
    const v = j / nz, x = cx + (v - 0.5) * L;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx, zn = (u - 0.5) * 2;             // -1..1 across
      const z = cz + zn * W * 0.5 * (0.75 + 0.25 * Math.sin(Math.PI * v)); // narrower at ends
      const zn2 = Math.abs(zn);
      // vault: parabola, inner height 13 at centre, touching ground at |zn|~1
      const inner = 13.5;
      let y = height(x, z) + inner * (1 - zn2 * zn2) * (0.55 + 0.45 * Math.sin(Math.PI * clamp(v, 0, 1)));
      y = Math.max(y, height(x, z) + (1 - smoothstep(0.86, 1.0, zn2)) * 0.0 + 9.6 * (1 - smoothstep(0.0, 0.55, Math.abs(v - 0.5) * 2)) * (1 - zn2 * zn2) * 0.9);
      // ensure >=9.5 over route corridor |z-cz|<7
      if (Math.abs(z - cz) < 7 && y < height(x, cz) + 9.7) y = height(x, cz) + 9.7 + (9.7 - (y - height(x, cz))) * 0;
      const curl = 2.2 * Math.pow(zn2, 3) + 1.1 * Math.pow(Math.abs(v - 0.5) * 2, 3);
      pos.push(x, y + curl, z); uv.push((x - cx + L / 2), (z - cz + W / 2));
    }
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + nx + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const u = { uLeafSize: { value: new THREE.Vector2(56, 40) }, uLeafCol: { value: new THREE.Color(0.36, 0.15, 0.035) }, uLeafSeed: { value: 3.7 }, uArch: { value: 1 } };
  const holes = [];
  const Rh = rng(777);
  for (let i = 0; i < 8; i++) holes.push([Rh.range(8, 48), Rh.range(6, 34), Rh.range(1.0, 2.6)]);
  u.uHoles = { value: holes.flat() };
  const mat = litMaterial({
    name: 'archleaf', uniforms: U_(u), side: THREE.DoubleSide,
    fragmentDecl: 'uniform vec2 uLeafSize; uniform vec3 uLeafCol; uniform float uLeafSeed; uniform float uHoles[24]; uniform float uArch;',
    fragment: `
      vec2 pmm = vUv;
      float mid = abs(pmm.x - uLeafSize.x * 0.5);
      float side = abs(fract((pmm.y + mid * 1.4) / 6.5) - 0.5);
      float veins = smoothstep(0.34, 0.05, side) * smoothstep(2.0, 7.0, mid);
      float midrib = smoothstep(2.2, 0.4, mid);
      float fib = vnoise(pmm * 2.4) * 0.5 + 0.5;
      // glowing blade seen from below
      vec3 glow = vec3(0.62, 0.26, 0.05) * (0.7 + 0.6 * fib);
      vec3 base = uLeafCol * (0.8 + 0.4 * fib);
      base = mix(base, base * 0.35, midrib);
      base = mix(base, base * 0.5, veins);
      s.albedo = base;
      s.trans = glow * 2.4 * (1.0 - midrib * 0.75) * (1.0 - veins * 0.5);
      s.normal = normalize(s.normal + vec3((vnoise(pmm*6.0)-0.5)*0.3, 0.0, (vnoise(pmm*5.0+3.0)-0.5)*0.3));
      s.rough = 0.6; s.spec = 0.03; s.wrap = 0.7; s.clear = 0.15;
      s.ao = 0.8;
      if (Ng.y > 0.0) { s.trans *= 0.6; }
    `,
    discardCode: `
      vec2 q = vUv / uLeafSize;
      float vv = q.y;
      float outline = sin(3.14159 * pow(clamp(vv, 0.001, 0.999), 0.75)) * (1.0 + 0.16 * sin(vv * 17.0 + 2.0));
      float tear = 0.05 * sin(vv * 60.0) + 0.04 * sin(vv * 23.0 + 1.0);
      if (abs(q.x - 0.5) > outline * 0.5 + tear) discard;
      for (int i = 0; i < 8; i++) {
        vec2 hc = uHoles[i*3].xy / uLeafSize;
        float hr = uHoles[i*3].z / uLeafSize.x;
        if (distance(q, hc) < hr) discard;
      }
      // torn notch on one side
      if (q.x > 0.30 && q.x < 0.42 && q.y > 0.55 && q.y < 0.72) discard;
    `,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  setStatic(mesh);
  return mesh;
}

// ---------------- clover / daisies / rosettes ----------------
function buildHerbs(ctx) {
  const { T } = ctx;
  const group = new THREE.Group(); group.name = 'herbs';
  const R = rng(31337);
  // clover leaflet: round fan geometry
  function leafletGeo() {
    const seg = 14, pos = [], uv = [], idx = [];
    pos.push(0, 0, 0); uv.push(0.5, 0);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const r = 0.5 * (1 + 0.06 * Math.sin(a * 3));
      pos.push(Math.cos(a) * r, 0.06 * Math.sin(a * 2), Math.sin(a) * r * 0.92);
      uv.push(Math.cos(a) * r + 0.5, Math.sin(a) * r + 0.5);
    }
    for (let i = 1; i <= seg; i++) idx.push(0, i, i + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }
  const cloverFrag = `
    vec2 q = vUv - 0.5;
    float r = length(q) * 2.0;
    float chev = smoothstep(0.10, 0.02, abs(r - 0.55 - 0.18 * cos(atan(q.y, q.x) * 2.0)));
    float fib = vnoise(vUv * 40.0) * 0.5 + 0.5;
    vec3 g = mix(vec3(0.05, 0.14, 0.03), vec3(0.10, 0.24, 0.05), fib);
    g = mix(g, vec3(0.42, 0.55, 0.30), chev * 0.7);
    s.albedo = g;
    s.trans = vec3(0.16, 0.34, 0.06) * (0.7 + 0.5 * fib);
    s.rough = 0.5; s.spec = 0.04; s.wrap = 0.65; s.clear = 0.2;
    s.ao = 0.8 + 0.2 * fib;
  `;
  const cloverDisc = `
    vec2 q = vUv - 0.5;
    if (length(q) > 0.5) discard;
  `;
  const cloverMat = litMaterial({ name: 'clover', uniforms: U_({}), side: THREE.DoubleSide, fragment: cloverFrag, discardCode: cloverDisc });
  // stems: thin cylinder unit
  const stemGeo = new THREE.CylinderGeometry(0.06, 0.10, 1, 5, 3);
  stemGeo.translate(0, 0.5, 0);
  const stemMat = litMaterial({
    name: 'herbstem', uniforms: U_({}),
    fragment: `
      float fib = vnoise(vec2(vUv.x * 30.0, vUv.y * 4.0)) * 0.5 + 0.5;
      s.albedo = mix(vec3(0.10, 0.20, 0.05), vec3(0.20, 0.32, 0.09), fib);
      s.trans = vec3(0.14, 0.28, 0.06);
      s.rough = 0.55; s.spec = 0.03; s.wrap = 0.6;
      float hair = step(0.93, vnoise(vec2(vUv.x * 160.0, vUv.y * 90.0)));
      s.sheen = hair * 0.8; s.ao = 0.7 + 0.3 * fib;
    `,
  });
  const clovers = [];
  let tries = 0;
  while (clovers.length < 90 && tries++ < 30000) {
    const a = R.range(0, 6.28), rr = 20 + Math.sqrt(R.float()) * 300;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr - 70;
    if (pathClear(x, z) < 8) continue;
    clovers.push({ x, y: height(x, z), z, h: R.range(25, 60), s: R.range(9, 16), yaw: R.range(0, 6.28), tilt: R.range(-0.3, 0.3) });
  }
  const leafInst = new THREE.InstancedMesh(leafletGeo(), cloverMat, clovers.length * 3);
  const stemInst = new THREE.InstancedMesh(stemGeo, stemMat, clovers.length);
  leafInst.castShadow = true; stemInst.castShadow = true;
  let li = 0;
  for (let i = 0; i < clovers.length; i++) {
    const c = clovers[i];
    _e.set(0, c.yaw, 0); _q.setFromEuler(_e);
    _p.set(c.x, c.y, c.z); _s.set(1, c.h, 1); _m.compose(_p, _q, _s);
    stemInst.setMatrixAt(i, _m);
    for (let k = 0; k < 3; k++) {
      const a = c.yaw + k * 2.094;
      _e.set(-1.15 + c.tilt, a, 0, 'YXZ'); _q.setFromEuler(_e);
      _p.set(c.x + Math.cos(a) * c.s * 0.28, c.y + c.h, c.z + Math.sin(a) * c.s * 0.28);
      _s.set(c.s, c.s, c.s); _m.compose(_p, _q, _s);
      leafInst.setMatrixAt(li++, _m);
    }
  }
  setStatic(leafInst); setStatic(stemInst);
  leafInst.frustumCulled = false; stemInst.frustumCulled = false;
  group.add(stemInst, leafInst);

  // daisies / buttercups far up
  const daisyGroup = new THREE.Group();
  const petalGeo = (() => {
    const g = new THREE.PlaneGeometry(1, 3.4, 1, 6);
    g.translate(0, 1.7, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 3.4; p.setZ(i, y * y * 0.8); p.setX(i, p.getX(i) * (1 - y * 0.25)); }
    g.computeVertexNormals(); return g;
  })();
  const daisyCore = new THREE.SphereGeometry(1, 10, 8);
  const petalMatW = litMaterial({
    name: 'petalw', uniforms: U_({}), side: THREE.DoubleSide,
    fragment: `
      float fib = vnoise(vec2(vUv.x * 8.0, vUv.y * 40.0)) * 0.5 + 0.5;
      s.albedo = vec3(0.85, 0.83, 0.74) * (0.85 + 0.15 * fib);
      s.trans = vec3(0.9, 0.85, 0.7) * 0.8; s.rough = 0.45; s.spec = 0.04; s.wrap = 0.7; s.clear = 0.2; s.ao = 0.9;
    `,
  });
  const petalMatY = litMaterial({
    name: 'petaly', uniforms: U_({}), side: THREE.DoubleSide,
    fragment: `
      float fib = vnoise(vec2(vUv.x * 8.0, vUv.y * 40.0)) * 0.5 + 0.5;
      s.albedo = vec3(0.85, 0.55, 0.05) * (0.8 + 0.2 * fib);
      s.trans = vec3(0.8, 0.5, 0.05) * 0.9; s.rough = 0.4; s.spec = 0.05; s.wrap = 0.7; s.clear = 0.3; s.ao = 0.9;
    `,
  });
  const coreMat = litMaterial({
    name: 'daisycore', uniforms: U_({}),
    fragment: `
      float b = vnoise(vWorld.xz * 6.0) * 0.5 + 0.5;
      s.albedo = mix(vec3(0.55, 0.35, 0.03), vec3(0.75, 0.55, 0.06), b);
      s.trans = vec3(0.3, 0.2, 0.02); s.rough = 0.7; s.spec = 0.02; s.wrap = 0.4; s.ao = 0.85;
    `,
  });
  const tallStemMat = stemMat;
  const daisies = [];
  tries = 0;
  while (daisies.length < 14 && tries++ < 20000) {
    const a = R.range(0, 6.28), rr = 40 + Math.sqrt(R.float()) * 380;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr - 80;
    if (pathClear(x, z) < 12) continue;
    daisies.push({ x, y: height(x, z), z, h: R.range(110, 170), r: R.range(9, 15), yellow: R.float() < 0.4, yaw: R.range(0, 6.28), lean: R.range(-0.15, 0.15) });
  }
  const petalsPer = 13;
  const pInst = new THREE.InstancedMesh(petalGeo, petalMatW, daisies.length * petalsPer);
  const pInstY = new THREE.InstancedMesh(petalGeo, petalMatY, daisies.length * petalsPer);
  const cInst = new THREE.InstancedMesh(daisyCore, coreMat, daisies.length);
  const dsInst = new THREE.InstancedMesh(stemGeo, tallStemMat, daisies.length);
  let pi = 0, py = 0;
  for (let i = 0; i < daisies.length; i++) {
    const d = daisies[i];
    _e.set(d.lean, d.yaw, 0); _q.setFromEuler(_e);
    _p.set(d.x, d.y, d.z); _s.set(1.4, d.h, 1.4); _m.compose(_p, _q, _s);
    dsInst.setMatrixAt(i, _m);
    _p.set(d.x + Math.sin(d.lean) * d.h * 0.5, d.y + d.h * 0.98, d.z); _s.set(d.r * 0.32, d.r * 0.22, d.r * 0.32);
    _q.identity(); _m.compose(_p, _q, _s); cInst.setMatrixAt(i, _m);
    for (let k = 0; k < petalsPer; k++) {
      const a = d.yaw + k / petalsPer * 6.283;
      _e.set(-1.35, a, 0, 'YXZ'); _q.setFromEuler(_e);
      _p.set(d.x + Math.sin(d.lean) * d.h * 0.5, d.y + d.h * 0.97, d.z);
      _s.set(d.r * 0.22, d.r * 0.30, d.r * 0.22); _m.compose(_p, _q, _s);
      if (d.yellow) pInstY.setMatrixAt(py++, _m); else pInst.setMatrixAt(pi++, _m);
    }
  }
  pInst.count = pi; pInstY.count = py;
  for (const m of [pInst, pInstY, cInst, dsInst]) { setStatic(m); m.frustumCulled = false; m.castShadow = true; daisyGroup.add(m); }
  group.add(daisyGroup);

  // ground rosettes
  const rosMat = litMaterial({
    name: 'rosette', uniforms: U_({}), side: THREE.DoubleSide,
    fragment: `
      float fib = vnoise(vUv * 30.0) * 0.5 + 0.5;
      s.albedo = mix(vec3(0.06, 0.15, 0.035), vec3(0.13, 0.26, 0.06), fib);
      s.trans = vec3(0.12, 0.26, 0.05); s.rough = 0.55; s.spec = 0.03; s.wrap = 0.6; s.ao = 0.8;
    `,
    discardCode: `if (length(vUv - 0.5) > 0.5) discard;`,
  });
  const rosGeo = (() => { const g = new THREE.CircleGeometry(0.5, 12); const p = g.attributes.position; for (let i = 1; i < p.count; i++) p.setZ(i, 0.08); g.computeVertexNormals(); return g; })();
  const ros = [];
  tries = 0;
  while (ros.length < 30 && tries++ < 12000) {
    const a = R.range(0, 6.28), rr = 15 + Math.sqrt(R.float()) * 200;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr - 60;
    if (pathClear(x, z) < 6) continue;
    ros.push({ x, y: height(x, z), z, s: R.range(10, 22), yaw: R.range(0, 6.28) });
  }
  const rInst = new THREE.InstancedMesh(rosGeo, rosMat, ros.length * 6);
  let ri = 0;
  for (const r of ros) for (let k = 0; k < 6; k++) {
    const a = r.yaw + k * 1.047;
    _e.set(-0.5, a, 0, 'YXZ'); _q.setFromEuler(_e);
    _p.set(r.x + Math.cos(a) * r.s * 0.2, r.y + 0.5, r.z + Math.sin(a) * r.s * 0.2);
    _s.set(r.s * 0.55, 1, r.s * 0.55); _m.compose(_p, _q, _s);
    rInst.setMatrixAt(ri++, _m);
  }
  setStatic(rInst); rInst.frustumCulled = false; rInst.castShadow = true;
  group.add(rInst);
  return { group, clovers, daisies };
}

// ---------------- moss ----------------
function buildMoss(ctx) {
  const { T } = ctx;
  const group = new THREE.Group(); group.name = 'moss';
  const R = rng(24680);
  // star shoot: 6 spiky leaves on a short stem, ~70 tris
  function shootGeo() {
    const pos = [], idx = [];
    let v = 0;
    // stem
    pos.push(0, 0, 0, 0.05, 0, 0, 0.05, 0.5, 0, 0, 0.5, 0, 0, 1, 0, 0, 0.55, 0, -0.05, 0.5, 0, -0.05, 0, 0);
    idx.push(0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5, 5, 4, 6, 5, 6, 7, 7, 6, 1, 7, 1, 0);
    v = 8;
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * 6.283 + (k % 2) * 0.3;
      const ca = Math.cos(a), sa = Math.sin(a);
      const h = 0.55 + (k % 2) * 0.25, w = 0.10;
      const bx = ca * 0.04, bz = sa * 0.04;
      const tx = ca * 0.55, tz = sa * 0.55;
      pos.push(bx - sa * w, h * 0.25, bz + ca * w,
        bx + sa * w, h * 0.25, bz - ca * w,
        tx, h, tz,
        ca * 0.1, h * 0.5, sa * 0.1);
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3, v + 1, v + 3, v + 2, v, v + 3, v + 1);
      v += 4;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }
  const mossFrag = `
    float fib = vnoise(vUv * 20.0) * 0.5 + 0.5;
    vec3 g = mix(vec3(0.05, 0.16, 0.02), vec3(0.16, 0.36, 0.05), fib);
    g = mix(g, vec3(0.35, 0.5, 0.08), smoothstep(0.7, 1.0, vUv.y));
    s.albedo = g;
    s.trans = vec3(0.18, 0.4, 0.06) * (0.6 + 0.6 * fib);
    s.rough = 0.6; s.spec = 0.03; s.wrap = 0.7; s.sheen = 0.3; s.ao = 0.7 + 0.3 * fib;
  `;
  const mat = litMaterial({ name: 'moss', uniforms: U_({}), side: THREE.DoubleSide, fragment: mossFrag });
  const geo = shootGeo();
  const spots = [];
  // on rocks & pebble foot
  for (const rk of ROCKS) {
    for (let k = 0; k < 260; k++) {
      const a = R.range(0, 6.28), el = R.range(-0.2, 0.9);
      const dx = Math.cos(a) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(a) * Math.cos(el);
      const x = rk.c[0] + dx * rk.r[0] * 1.02, y = rk.c[1] + dy * rk.r[1] * 1.02, z = rk.c[2] + dz * rk.r[2] * 1.02;
      const gy = height(x, z);
      if (y < gy - 2) { spots.push({ x, y: gy, z, s: R.range(3, 7) }); }
    }
  }
  for (let k = 0; k < 200; k++) { // pebble foot ring
    const a = R.range(0, 6.28);
    const x = PEBBLE.c[0] + Math.cos(a) * PEBBLE.r[0] * R.range(0.9, 1.25);
    const z = PEBBLE.c[2] + Math.sin(a) * PEBBLE.r[2] * R.range(0.9, 1.25);
    spots.push({ x, y: height(x, z), z, s: R.range(3, 6) });
  }
  tries = 0;
  while (spots.length < 3500 && tries++ < 60000) {
    const a = R.range(0, 6.28), rr = 10 + Math.sqrt(R.float()) * 260;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr - 70;
    if (pathClear(x, z) < 5) continue;
    const cl = fbm2(x * 0.02, z * 0.02, 2);
    if (cl < 0.15) continue;
    spots.push({ x, y: height(x, z), z, s: R.range(3, 7) });
  }
  const n = Math.min(spots.length, 3500);
  const inst = new THREE.InstancedMesh(geo, mat, n);
  inst.castShadow = false; inst.receiveShadow = true; inst.frustumCulled = false;
  for (let i = 0; i < n; i++) {
    const s = spots[i];
    _e.set(R.range(-0.3, 0.3), R.range(0, 6.28), R.range(-0.3, 0.3)); _q.setFromEuler(_e);
    _p.set(s.x, s.y - 0.2, s.z); _s.set(s.s * 0.4, s.s, s.s * 0.4); _m.compose(_p, _q, _s);
    inst.setMatrixAt(i, _m);
  }
  setStatic(inst); group.add(inst);
  return { group, spots: n };
}

// ---------------- mushrooms ----------------
function buildMushrooms(ctx) {
  const { T } = ctx;
  const group = new THREE.Group(); group.name = 'mushrooms';
  const R = rng(13579);
  const stemFrag = `
    vec2 pmm = vUv * vec2(${TILE_BARK.toFixed(1)}, 30.0);
    float fib = vnoise(vec2(vUv.x * 60.0, vUv.y * 6.0)) * 0.5 + 0.5;
    float stri = vnoise(vec2(vUv.x * 140.0, vUv.y * 2.0)) * 0.5 + 0.5;
    vec3 c = mix(vec3(0.62, 0.55, 0.42), vec3(0.80, 0.74, 0.60), fib * 0.7 + stri * 0.3);
    c = mix(c, vec3(0.45, 0.38, 0.28), smoothstep(0.25, 0.0, vUv.y) * 0.5);
    s.albedo = c; s.rough = 0.62; s.spec = 0.03; s.wrap = 0.5; s.clear = 0.1;
    s.trans = vec3(0.5, 0.42, 0.28) * 0.4; s.ao = 0.75 + 0.25 * fib;
  `;
  const capFrag = `
    float fib = vnoise(vUv * 3.0) * 0.5 + 0.5;
    float speck = step(0.965, vnoise(vUv * 14.0)) * 0.6;
    vec3 c = mix(vec3(0.40, 0.20, 0.08), vec3(0.78, 0.66, 0.48), smoothstep(0.35, 0.95, vUv.y));
    c *= 0.8 + 0.4 * fib;
    c = mix(c, vec3(0.30, 0.22, 0.14), speck);
    s.albedo = c; s.rough = 0.45; s.spec = 0.05; s.wrap = 0.6; s.clear = 0.35;
    s.trans = mix(vec3(0.5, 0.28, 0.10), vec3(0.7, 0.55, 0.35), smoothstep(0.6, 1.0, vUv.y)) * 1.1;
    s.ao = 0.8 + 0.2 * fib;
  `;
  const gillFrag = `
    float fib = vnoise(vec2(vUv.x * 4.0, vUv.y * 60.0)) * 0.5 + 0.5;
    s.albedo = vec3(0.70, 0.55, 0.38) * (0.8 + 0.2 * fib);
    s.trans = vec3(0.5, 0.30, 0.12) * 1.4;
    s.rough = 0.6; s.spec = 0.02; s.wrap = 0.75; s.ao = 0.85;
  `;
  const stemMat = litMaterial({ name: 'mstem', uniforms: U_({}), fragment: stemFrag });
  const capMat = litMaterial({ name: 'mcap', uniforms: U_({}), fragment: capFrag });
  const gillMat = litMaterial({ name: 'mgill', uniforms: U_({}), side: THREE.DoubleSide, fragment: gillFrag });
  const veilMat = litMaterial({
    name: 'mveil', uniforms: U_({}), side: THREE.DoubleSide,
    fragment: `
      float fib = vnoise(vUv * 20.0) * 0.5 + 0.5;
      s.albedo = vec3(0.82, 0.76, 0.62) * (0.8 + 0.2 * fib);
      s.trans = vec3(0.7, 0.6, 0.4); s.rough = 0.6; s.spec = 0.02; s.wrap = 0.8; s.ao = 0.9;
    `,
  });
  function lathe(pts, seg = 28) {
    const v = pts.map(p => new THREE.Vector2(p[0], p[1]));
    return new THREE.LatheGeometry(v, seg);
  }
  const allGills = [];
  for (let mi = 0; mi < MUSHROOMS.length; mi++) {
    const [bx, bz, h, cr] = MUSHROOMS[mi];
    const by = height(bx, bz);
    const bend = R.range(-0.12, 0.12), bendZ = R.range(-0.12, 0.12);
    // stem lathe with base bulge
    const stemPts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const r = (cr * 0.14) * (1 + 0.55 * Math.pow(1 - t, 3)) * (1 - 0.25 * t) * (1 + 0.06 * Math.sin(t * 9));
      stemPts.push([r, t * h]);
    }
    const stemGeo = lathe(stemPts, 18);
    // bend stem vertices
    const sp = stemGeo.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const y = sp.getY(i), t = y / h;
      sp.setX(i, sp.getX(i) + bend * h * t * t);
      sp.setZ(i, sp.getZ(i) + bendZ * h * t * t);
    }
    stemGeo.computeVertexNormals();
    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.position.set(bx, by - 1, bz);
    stem.castShadow = true; stem.receiveShadow = true; setStatic(stem);
    group.add(stem);
    const topX = bx + bend * h, topZ = bz + bendZ * h, topY = by - 1 + h;
    // cap lathe: dome with wavy rim
    const capPts = [];
    const capH = cr * 0.55;
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;                       // 0 centre -> 1 rim
      const r = cr * Math.sin(t * 1.5708) * (1 + 0.05 * Math.sin(t * 12));
      const y = capH * (1 - Math.pow(t, 1.6)) - cr * 0.10 * Math.pow(t, 4);
      capPts.push([Math.max(r, 0.001), y]);
    }
    capPts.push([cr * 0.98, -cr * 0.16]);
    capPts.push([cr * 0.5, -cr * 0.13]);
    capPts.push([cr * 0.16, -cr * 0.10]);
    const capGeo = lathe(capPts, 36);
    // wavy rim: displace
    const cp = capGeo.attributes.position;
    for (let i = 0; i < cp.count; i++) {
      const x = cp.getX(i), z = cp.getZ(i), y = cp.getY(i);
      const r = Math.hypot(x, z);
      if (r > cr * 0.8) {
        const a = Math.atan2(z, x);
        const w = 1 + 0.05 * Math.sin(a * 7 + mi * 2.0) + 0.03 * Math.sin(a * 13);
        cp.setX(i, x * w); cp.setZ(i, z * w);
        cp.setY(i, y + 0.04 * cr * Math.sin(a * 9));
      }
    }
    capGeo.computeVertexNormals();
    // uv: vUv.y = radial for colour fade: rewrite uv
    const cu = capGeo.attributes.uv;
    for (let i = 0; i < cp.count; i++) {
      const r = Math.hypot(cp.getX(i), cp.getZ(i)) / cr;
      cu.setXY(i, Math.atan2(cp.getZ(i), cp.getX(i)) / 6.283 + 0.5, 1 - r);
    }
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.set(topX, topY, topZ);
    cap.castShadow = true; cap.receiveShadow = true; setStatic(cap);
    group.add(cap);
    // gills: radial thin blades
    const gN = 90 + (mi % 3) * 12;
    const gillGeo = (() => {
      const g = new THREE.BufferGeometry();
      // blade from stem (r0) to rim (r1), drooping
      const r0 = cr * 0.14, r1 = cr * 0.92;
      const y0 = -cr * 0.06, y1 = -cr * 0.14;
      const pos = [], uv = [], idx = [];
      const steps = 6;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps, r = lerp(r0, r1, t);
        const y = lerp(y0, y1, t) - cr * 0.06 * Math.sin(t * 3.14);
        const d = cr * 0.018 * (1 - t * 0.5);
        pos.push(0, y + d, r, 0, y - d, r);
        uv.push(t, 1, t, 0);
      }
      for (let i = 0; i < steps; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeVertexNormals();
      return g;
    })();
    const gInst = new THREE.InstancedMesh(gillGeo, gillMat, gN);
    for (let k = 0; k < gN; k++) {
      const a = k / gN * 6.283 + (k % 2) * 0.02;
      _e.set(0, a, 0); _q.setFromEuler(_e);
      _p.set(topX, topY, topZ); _s.set(1, 1, 1); _m.compose(_p, _q, _s);
      gInst.setMatrixAt(k, _m);
    }
    setStatic(gInst); gInst.frustumCulled = false; gInst.receiveShadow = true;
    group.add(gInst);
    // torn veil ring on two biggest
    if (mi < 2) {
      const veilGeo = (() => {
        const g = new THREE.CylinderGeometry(cr * 0.20, cr * 0.30, h * 0.10, 24, 3, true);
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const a = Math.atan2(p.getZ(i), p.getX(i));
          const rag = 1 + 0.18 * Math.sin(a * 9) + 0.1 * Math.sin(a * 23);
          p.setX(i, p.getX(i) * rag); p.setZ(i, p.getZ(i) * rag);
          p.setY(i, p.getY(i) + 0.06 * h * Math.sin(a * 13));
        }
        g.computeVertexNormals(); return g;
      })();
      const veil = new THREE.Mesh(veilGeo, veilMat);
      veil.position.set(bx + bend * h * 0.25, by - 1 + h * 0.62, bz + bendZ * h * 0.25);
      veil.castShadow = true; setStatic(veil);
      group.add(veil);
    }
    // droplets on one mushroom (mi===1)
    if (mi === 1) {
      for (let k = 0; k < 5; k++) {
        const a = R.range(0, 6.28), rr = cr * R.range(0.3, 0.8);
        const dx = topX + Math.cos(a) * rr, dz = topZ + Math.sin(a) * rr;
        const t = rr / cr, dy = topY + capH * (1 - Math.pow(t, 1.6));
        dewSpots.push({ x: dx, y: dy + 0.3, z: dz, r: R.range(0.4, 1.1), sub: [0.35, 0.2, 0.08] });
      }
    }
  }
  return { group };
}
// dew spots collected by mushrooms (declared before use via hoisting of var)
var dewSpots = [];

// ---------------- dewdrops ----------------
const DEW_VERT = `
varying vec3 vWorld; varying vec3 vN; varying vec3 vSub; varying float vR;
attribute vec3 aSub; attribute float aR;
void main() {
  vSub = aSub; vR = aR;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const DEW_FRAG = `
precision highp float;
varying vec3 vWorld; varying vec3 vN; varying vec3 vSub; varying float vR;
uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uFill;
${'' /* ENV_GLSL injected by light.js if exported; fallback below */}
#ifndef ENV_LOD_DEFINED
uniform sampler2D uEnv;
vec3 envLod(vec3 d) {
  float phi = atan(d.z, d.x) / 6.2831853 + 0.5;
  float th = acos(clamp(d.y, -1.0, 1.0)) / 3.14159265;
  return textureLod(uEnv, vec2(phi, th), 2.0).rgb;
}
#endif
vec3 refr(vec3 d, vec3 n, float eta) {
  float k = 1.0 - eta * eta * (1.0 - dot(n, d) * dot(n, d));
  if (k < 0.0) return vec3(0.0) + 1e9; // TIR marker via huge
  return eta * d - (eta * dot(n, d) + sqrt(k)) * n;
}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 C = vWorld - N * vR * 0.35;            // sphere centre slightly below surface
  // entry refraction
  float eta = 1.0 / 1.33;
  vec3 d1 = refr(V, N, eta);
  vec3 col;
  float F = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  if (d1.y > 1e8) {
    col = envLod(reflect(V, N));
  } else {
    // exit point on sphere
    vec3 p1 = C + N * vR;
    float t = -2.0 * dot(d1, p1 - C);
    vec3 p2 = p1 + d1 * t;
    vec3 N2 = normalize(p2 - C);
    vec3 d2 = refr(d1, -N2, 1.33);
    if (d2.y > 1e8) {
      col = envLod(reflect(d1, -N2)) * 0.8;
    } else {
      col = envLod(normalize(d2));
    }
    // substrate through bottom
    float bottom = smoothstep(0.2, -0.8, N.y);
    col = mix(col, vSub * (0.4 + 0.6 * max(uSunDir.y, 0.2)), bottom * 0.55);
  }
  // Fresnel reflection
  vec3 R = reflect(V, N);
  col = mix(col, envLod(R), F);
  // sharp sun glint
  float g = pow(max(dot(R, uSunDir), 0.0), 800.0);
  col += uSunCol * g * 120.0;
  // caustic on the side away from the sun
  float caus = pow(max(dot(normalize(V + vec3(0.0, -0.4, 0.0)), normalize(-uSunDir + N * 0.6)), 0.0), 24.0);
  col += uSunCol * caus * 2.2 * (1.0 - F);
  gl_FragColor = vec4(col, 1.0);
}
`;

function buildDew(ctx) {
  const group = new THREE.Group(); group.name = 'dew';
  const R = rng(86420);
  const spots = dewSpots.slice();
  // on grass blades near route: reuse grass tufts if available
  const grass = ctx.plantsGrass;
  if (grass) {
    const tmp = [0, 0, 0];
    let tries = 0;
    while (spots.length < 200 && tries++ < 8000) {
      const b = grass.tufts[(R.float() * grass.nearCount) | 0];
      if (!b) break;
      const v = R.range(0.06, 0.35);
      bladePoint(b.len, b.wid, b.bend, b.twist, b.yaw, b.x, b.z, v, tmp);
      spots.push({ x: tmp[0], y: tmp[1], z: tmp[2], r: R.range(0.35, 1.3), sub: [0.08, 0.17, 0.03] });
    }
  }
  // ground litter near route
  tries = 0;
  while (spots.length < 224 && tries++ < 6000) {
    const x = R.range(-120, 120), z = R.range(-220, 40);
    const pc = pathClear(x, z);
    if (pc < 4 || pc > 12) continue;
    spots.push({ x, y: height(x, z) + R.range(0.2, 0.8), z, r: R.range(0.35, 1.6), sub: [0.22, 0.14, 0.06] });
  }
  // hero cluster at (-47,-141)
  for (let k = 0; k < 26; k++) {
    const a = R.range(0, 6.28), rr = Math.sqrt(R.float()) * 7;
    const x = -47 + Math.cos(a) * rr, z = -141 + Math.sin(a) * rr;
    spots.push({ x, y: height(x, z) + R.range(0.3, 1.2), z, r: R.range(0.6, 2.6), sub: [0.25, 0.16, 0.07] });
  }
  // hanging from leaf tips: a few
  for (let k = 0; k < 10; k++) {
    const a = R.range(0, 6.28), rr = 40 + R.float() * 120;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr - 90;
    if (pathClear(x, z) < 14) continue;
    spots.push({ x, y: height(x, z) + R.range(3, 9), z, r: R.range(0.5, 1.4), sub: [0.3, 0.15, 0.05] });
  }
  const n = spots.length;
  const geo = new THREE.SphereGeometry(1, 14, 10);
  const aSub = new Float32Array(n * 3), aR = new Float32Array(n);
  const uniforms = U_({});
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: DEW_VERT, fragmentShader: DEW_FRAG, glslVersion: THREE.GLSL3,
  });
  const inst = new THREE.InstancedMesh(geo, mat, n);
  inst.frustumCulled = false; inst.castShadow = false; inst.receiveShadow = false;
  for (let i = 0; i < n; i++) {
    const s = spots[i];
    _p.set(s.x, s.y + s.r * 0.55, s.z);
    _q.identity(); _s.set(s.r, s.r * 0.82, s.r);
    _m.compose(_p, _q, _s); inst.setMatrixAt(i, _m);
    aSub[i * 3] = s.sub[0]; aSub[i * 3 + 1] = s.sub[1]; aSub[i * 3 + 2] = s.sub[2]; aR[i] = s.r;
  }
  geo.setAttribute('aSub', new THREE.InstancedBufferAttribute(aSub, 3));
  geo.setAttribute('aR', new THREE.InstancedBufferAttribute(aR, 1));
  setStatic(inst);
  group.add(inst);
  return { group, spots };
}

// ---------------- main ----------------
export function create(ctx) {
  const group = new THREE.Group(); group.name = 'plants';
  const grass = buildGrass(ctx);
  ctx.plantsGrass = grass;
  const leaves = buildLeaves(ctx);
  const herbs = buildHerbs(ctx);
  const moss = buildMoss(ctx);
  const mush = buildMushrooms(ctx);
  const dew = buildDew(ctx);
  group.add(grass.group, leaves.group, herbs.group, moss.group, mush.group, dew.group);
  const all = [grass, leaves, herbs, moss, mush, dew];
  // chunk culling: per-child bounding spheres computed once
  const cullGroups = [];
  for (const g of all) {
    g.group.traverse(o => {
      if (o.isInstancedMesh && !o.userData.chunks) {
        o.geometry.computeBoundingSphere();
        o.userData.bs = o.geometry.boundingSphere.clone();
      }
    });
  }
  const _f = new THREE.Vector3(), _c = new THREE.Vector3();
  function update(t, F) {
    const hidden = F.indoor > 0.5;
    group.visible = !hidden;
    if (hidden) return;
    const cam = F.eye;
    // grass LOD per chunk
    for (const im of grass.meshes) {
      const lod = im.userData.lod;
      const chunks = im.userData.chunks;
      // simple: enable whole mesh; per-chunk LOD handled by mesh-level visibility
      im.visible = true;
    }
    // distance cull for far meshes
    for (const g of [herbs, moss, mush, dew, leaves]) {
      g.group.visible = true;
    }
    // wind uniform
    if (U.uWind) U.uWind.value = 1.0;
  }
  return { group, update };
}
