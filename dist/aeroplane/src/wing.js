import * as THREE from 'three';
import { loft } from './geom.js';
import { toon, ink } from './materials.js';
import { station, surf, PARTS, TIP_Z } from './plan.js';

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function cList(c0, c1, n, extras) {
  const arr = [c0];
  const inner = [];
  for (const e of extras) {
    if (e > c0 + 1e-9 && e < c1 - 1e-9) inner.push(e);
  }
  const m = n - 2 - inner.length;
  for (let i = 1; i <= m; i++) {
    arr.push(c0 + (c1 - c0) * (i / (m + 1)));
  }
  for (const e of inner) arr.push(e);
  arr.push(c1);
  arr.sort((a, b) => a - b);
  return arr;
}

const EXTRA_C = [0.10, 0.135, 0.16];

function fairRadiusFactor(c) {
  const c0 = 0.55, c1 = 1.12;
  const riseEnd = c0 + 0.35 * (c1 - c0);
  const fallStart = 0.80;
  if (c <= c0) return 0.12;
  if (c < riseEnd) {
    const u = (c - c0) / (riseEnd - c0);
    return 0.12 + 0.88 * Math.sqrt(u);
  }
  if (c <= fallStart) return 1.0;
  const u = (c - fallStart) / (c1 - fallStart);
  const s = u * u * (3 - 2 * u);
  return 1.0 - 0.90 * s;
}

const _tmp = [0, 0, 0];
const _v = new THREE.Vector3();

export function wingSkin() {
  const lut = new THREE.DataTexture(new Float32Array(48 * 2), 48, 2, THREE.RedFormat, THREE.FloatType);
  lut.minFilter = THREE.NearestFilter;
  lut.magFilter = THREE.NearestFilter;
  lut.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uPressure: { value: 0 },
      uCp: { value: lut },
      uLow: { value: new THREE.Color('#7a4fc0') },
      uHigh: { value: new THREE.Color('#5c6672') },
      uBase: { value: new THREE.Color('#e6e8ea') },
    },
    vertexShader: `
      attribute float aChord;
      attribute float aSide;
      varying float vChord;
      varying float vSide;
      varying vec3 vW;
      varying vec3 vN;
      void main() {
        vChord = aChord;
        vSide = aSide;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: `
      uniform float uPressure;
      uniform sampler2D uCp;
      uniform vec3 uLow;
      uniform vec3 uHigh;
      uniform vec3 uBase;
      varying float vChord;
      varying float vSide;
      varying vec3 vW;
      varying vec3 vN;
      void main() {
        float x = acos(1.0 - 2.0 * vChord) / 3.141592653589793;
        float y = vSide > 0.0 ? 0.25 : 0.75;
        float cp = texture2D(uCp, vec2(x, y)).r;
        vec3 base = uBase;
        if (uPressure > 0.0 && abs(vSide) >= 0.5) {
          float low = clamp(-cp / 1.6, 0.0, 1.0);
          float high = clamp(cp * 0.9, 0.0, 1.0);
          base = mix(base, uLow, low * uPressure);
          base = mix(base, uHigh, high * uPressure);
        }
        vec3 shade = base * 0.84;
        shade.b = min(1.0, shade.b * 1.015);
        vec3 N = normalize(vN);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vW);
        vec3 L = normalize(vec3(0.35, 0.85, -0.50));
        float d = dot(N, L);
        float w = fwidth(d) + 0.004;
        vec3 mid = mix(shade, base, 0.6);
        vec3 col = shade;
        col = mix(col, mid, smoothstep(-0.05 - w, -0.05 + w, d));
        col = mix(col, base, smoothstep(0.45 - w, 0.45 + w, d));
        vec3 H = normalize(L + V);
        float nh = dot(N, H);
        float hw = fwidth(nh) + 0.002;
        col = mix(col, vec3(1.0), 0.6 * smoothstep(0.965 - hw, 0.965 + hw, nh));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
  return mat;
}

function loftWithMeta(rings, meta, opts = {}) {
  const closed = opts.closed !== false;
  const capStart = !!opts.capStart;
  const capEnd = !!opts.capEnd;
  const R = rings.length;
  const N = rings[0].length;
  const pos = [];
  const chord = [];
  const side = [];
  const indices = [];
  for (let i = 0; i < R; i++) {
    for (let j = 0; j < N; j++) {
      const p = rings[i][j];
      pos.push(p[0], p[1], p[2]);
      chord.push(meta[i][j].c);
      side.push(meta[i][j].side);
    }
  }
  const jMax = closed ? N : N - 1;
  for (let i = 0; i < R - 1; i++) {
    for (let j = 0; j < jMax; j++) {
      const j2 = (j + 1) % N;
      const a = i * N + j;
      const b = i * N + j2;
      const c = (i + 1) * N + j2;
      const d = (i + 1) * N + j;
      indices.push(a, b, c, a, c, d);
    }
  }
  function addCap(ringIndex, neighbourIndex) {
    const ring = rings[ringIndex];
    const neighbour = rings[neighbourIndex];
    let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < N; j++) { cx += ring[j][0]; cy += ring[j][1]; cz += ring[j][2]; }
    cx /= N; cy /= N; cz /= N;
    let nx = 0, ny = 0, nz = 0;
    for (let j = 0; j < N; j++) { nx += neighbour[j][0]; ny += neighbour[j][1]; nz += neighbour[j][2]; }
    nx /= N; ny /= N; nz /= N;
    let dx = cx - nx, dy = cy - ny, dz = cz - nz;
    let len = Math.hypot(dx, dy, dz);
    if (len < 1e-12) { dx = 0; dy = 1; dz = 0; len = 1; }
    dx /= len; dy /= len; dz /= len;
    const centerIdx = pos.length / 3;
    pos.push(cx, cy, cz); chord.push(0.5); side.push(1);
    const ringIdx = [];
    for (let j = 0; j < N; j++) {
      ringIdx.push(pos.length / 3);
      pos.push(ring[j][0], ring[j][1], ring[j][2]);
      chord.push(meta[ringIndex][j].c);
      side.push(meta[ringIndex][j].side);
    }
    const v0x = ring[0][0] - cx, v0y = ring[0][1] - cy, v0z = ring[0][2] - cz;
    const v1x = ring[1][0] - cx, v1y = ring[1][1] - cy, v1z = ring[1][2] - cz;
    const fx = v0y * v1z - v0z * v1y;
    const fy = v0z * v1x - v0x * v1z;
    const fz = v0x * v1y - v0y * v1x;
    const dot = fx * dx + fy * dy + fz * dz;
    const reverse = dot < 0;
    for (let j = 0; j < N; j++) {
      const j2 = (j + 1) % N;
      if (reverse) indices.push(centerIdx, ringIdx[j2], ringIdx[j]);
      else indices.push(centerIdx, ringIdx[j], ringIdx[j2]);
    }
  }
  if (capStart) addCap(0, 1);
  if (capEnd) addCap(R - 1, R - 2);
  let volume = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3;
    const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
    const bx = pos[i1], by = pos[i1 + 1], bz = pos[i1 + 2];
    const cx = pos[i2], cy = pos[i2 + 1], cz = pos[i2 + 2];
    volume += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  volume /= 6;
  if (volume < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      const tmp = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = tmp;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aChord', new THREE.Float32BufferAttribute(chord, 1));
  geo.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const NU = 24, NL = 24;
function makeRing(z, c0, c1u, c1l, side) {
  const ring = [];
  const meta = [];
  const isSlat = c0 > 0.05;
  const upperC = cList(c0, c1u, NU, EXTRA_C);
  const lowerC = cList(c0, c1l, NL, EXTRA_C);
  for (let i = 0; i < NU; i++) {
    const c = upperC[i];
    surf(z, c, +1, _tmp);
    let y = _tmp[1];
    if (isSlat) {
      y -= 0.022 * (1 - smoothstep(0.135, 0.16, c));
    }
    ring.push([_tmp[0], y, _tmp[2]]);
    meta.push({ c, side: +1 });
  }
  for (let i = 0; i < NL; i++) {
    const c = lowerC[NL - 1 - i];
    surf(z, c, -1, _tmp);
    ring.push([_tmp[0], _tmp[1], _tmp[2]]);
    meta.push({ c, side: -1 });
  }
  if (side > 0) { ring.reverse(); meta.reverse(); }
  return { ring, meta };
}

function fixedWingIntervals() {
  const zSet = new Set();
  zSet.add(0);
  zSet.add(TIP_Z);
  zSet.add(1.95); zSet.add(6.40); zSet.add(16.30);
  for (const p of PARTS.slats) { zSet.add(p.z0); zSet.add(p.z1); }
  for (const p of PARTS.flaps) { zSet.add(p.z0); zSet.add(p.z1); }
  zSet.add(PARTS.aileron.z0); zSet.add(PARTS.aileron.z1);
  for (const p of PARTS.spoilers) { zSet.add(p.z0); zSet.add(p.z1); }
  const zs = Array.from(zSet).sort((a, b) => a - b);
  const intervals = [];
  for (let i = 0; i < zs.length - 1; i++) {
    const z0 = zs[i], z1 = zs[i + 1];
    const mid = (z0 + z1) * 0.5;
    let hasSlat = false, hasFlap = false, hasAil = false;
    for (const p of PARTS.slats) if (mid >= p.z0 && mid <= p.z1) hasSlat = true;
    for (const p of PARTS.flaps) if (mid >= p.z0 && mid <= p.z1) hasFlap = true;
    if (mid >= PARTS.aileron.z0 && mid <= PARTS.aileron.z1) hasAil = true;
    let c0 = hasSlat ? 0.10 : 0.0;
    let c1 = 1.0;
    if (hasAil) c1 = 0.745;
    else if (hasFlap) c1 = 0.72;
    let c1u = c1;
    if (hasFlap) c1u = 0.80;
    intervals.push({ z0, z1, c0, c1u, c1l: c1 });
  }
  return intervals;
}

function buildFixedWing(side) {
  const intervals = fixedWingIntervals();
  const rings = [];
  const meta = [];
  const eps = 1e-4;
  for (let i = 0; i < intervals.length; i++) {
    const { z0, z1, c0, c1u, c1l } = intervals[i];
    const za = (i === 0) ? z0 : z0 + eps;
    const zb = (i === intervals.length - 1) ? z1 : z1 - eps;
    const r1 = makeRing(side * za, c0, c1u, c1l, side);
    rings.push(r1.ring); meta.push(r1.meta);
    if (zb > za) {
      const r2 = makeRing(side * zb, c0, c1u, c1l, side);
      rings.push(r2.ring); meta.push(r2.meta);
    }
  }
  const winglet = buildWinglet(side);
  meta[meta.length - 1] = winglet.meta[0];
  for (let i = 1; i < winglet.rings.length; i++) {
    rings.push(winglet.rings[i]);
    meta.push(winglet.meta[i]);
  }
  return loftWithMeta(rings, meta, { closed: true, capStart: true, capEnd: true });
}

function buildSlat(side, slat) {
  const { z0, z1, c0, c1 } = slat;
  const rings = [];
  const meta = [];
  const N = 12;
  const zs = [z0, (z0 + z1) * 0.5, z1];
  const eps = (c1 - c0) / (N - 1);
  for (const z of zs) {
    const upper = [];
    const upperMeta = [];
    for (let i = 0; i < N; i++) {
      const c = c0 + (c1 - c0) * (i / (N - 1));
      surf(side * z, c, +1, _tmp);
      upper.push([_tmp[0], _tmp[1], _tmp[2]]);
      upperMeta.push({ c, side: +1 });
    }
    const ring = upper.slice();
    const m = upperMeta.slice();
    for (let i = 0; i < N; i++) {
      const c = c1 - (c1 - (c0 + eps)) * (i / (N - 1));
      surf(side * z, c, +1, _tmp);
      const ux = _tmp[0], uy = _tmp[1], uz = _tmp[2];
      surf(side * z, c, -1, _tmp);
      const lx = _tmp[0], ly = _tmp[1], lz = _tmp[2];
      ring.push([ux + 0.15 * (lx - ux), uy + 0.15 * (ly - uy), uz + 0.15 * (lz - uz)]);
      m.push({ c, side: -1 });
    }
    if (side > 0) { ring.reverse(); m.reverse(); }
    rings.push(ring); meta.push(m);
  }
  const geo = loftWithMeta(rings, meta, { closed: true, capStart: true, capEnd: true });
  const midZ = (z0 + z1) * 0.5;
  const hinge = new THREE.Vector3();
  surf(side * midZ, 0.05, +1, _tmp);
  hinge.set(_tmp[0], _tmp[1], _tmp[2]);
  const p0 = new THREE.Vector3();
  surf(side * z0, 0.05, +1, _tmp);
  p0.set(_tmp[0], _tmp[1], _tmp[2]);
  const p1 = new THREE.Vector3();
  surf(side * z1, 0.05, +1, _tmp);
  p1.set(_tmp[0], _tmp[1], _tmp[2]);
  const axis = new THREE.Vector3().subVectors(p1, p0).normalize();
  const forward = new THREE.Vector3(axis.z, 0, -axis.x);
  if (forward.x < 0) forward.negate();
  forward.normalize();
  const st = station(side * midZ);
  return { geo, hinge, axis, forward, maxAngle: 24 * Math.PI / 180, chord: st.chord };
}

function buildFlap(side, flap) {
  const { z0, z1, c0, c1 } = flap;
  const rings = [];
  const meta = [];
  const FLAP_C = [0.70, 0.73, 0.76, 0.79, 0.805, 0.82, 0.84, 0.86, 0.88, 0.90, 0.92, 0.94, 0.96, 0.98, 1.0];
  const N = FLAP_C.length;
  const zs = [z0, (z0 + z1) * 0.5, z1];
  for (const z of zs) {
    const ring = [];
    const m = [];
    for (let i = 0; i < N; i++) {
      const c = FLAP_C[i];
      surf(side * z, c, +1, _tmp);
      const ux = _tmp[0], uy = _tmp[1], uz = _tmp[2];
      surf(side * z, c, -1, _tmp);
      const ly = _tmp[1];
      const th = uy - ly;
      const sink = 0.45 * th * (1 - smoothstep(0.79, 0.84, c));
      ring.push([ux, uy - sink, uz]);
      m.push({ c, side: +1 });
    }
    for (let i = N - 1; i >= 0; i--) {
      const c = FLAP_C[i];
      surf(side * z, c, +1, _tmp);
      const uy = _tmp[1];
      surf(side * z, c, -1, _tmp);
      const lx = _tmp[0], ly = _tmp[1], lz = _tmp[2];
      const th = uy - ly;
      const sink = 0.30 * th * (1 - smoothstep(0.70, 0.735, c));
      ring.push([lx, ly + sink, lz]);
      m.push({ c, side: -1 });
    }
    if (side > 0) { ring.reverse(); m.reverse(); }
    rings.push(ring); meta.push(m);
  }
  const geo = loftWithMeta(rings, meta, { closed: true, capStart: true, capEnd: true });
  const midZ = (z0 + z1) * 0.5;
  const hinge = new THREE.Vector3();
  surf(side * midZ, c0, +1, _tmp);
  const ux = _tmp[0], uy = _tmp[1], uz = _tmp[2];
  surf(side * midZ, c0, -1, _tmp);
  const lx = _tmp[0], ly = _tmp[1], lz = _tmp[2];
  hinge.set((ux + lx) / 2, (uy + ly) / 2, (uz + lz) / 2);
  const p0 = new THREE.Vector3();
  surf(side * z0, c0, +1, _tmp); const u0x = _tmp[0], u0y = _tmp[1], u0z = _tmp[2];
  surf(side * z0, c0, -1, _tmp); const l0x = _tmp[0], l0y = _tmp[1], l0z = _tmp[2];
  p0.set((u0x + l0x) / 2, (u0y + l0y) / 2, (u0z + l0z) / 2);
  const p1 = new THREE.Vector3();
  surf(side * z1, c0, +1, _tmp); const u1x = _tmp[0], u1y = _tmp[1], u1z = _tmp[2];
  surf(side * z1, c0, -1, _tmp); const l1x = _tmp[0], l1y = _tmp[1], l1z = _tmp[2];
  p1.set((u1x + l1x) / 2, (u1y + l1y) / 2, (u1z + l1z) / 2);
  const axis = new THREE.Vector3().subVectors(p1, p0).normalize();
  const backward = new THREE.Vector3(-axis.z, 0, axis.x);
  if (backward.x > 0) backward.negate();
  backward.normalize();
  const st = station(side * midZ);
  return { geo, hinge, axis, backward, maxAngle: 38 * Math.PI / 180, chord: st.chord };
}

function buildAileron(side) {
  const { z0, z1, c0, c1, hinge: hingeC } = PARTS.aileron;
  const rings = [];
  const meta = [];
  const N = 16;
  const zs = [z0, (z0 + z1) * 0.5, z1];
  for (const z of zs) {
    const ring = [];
    const m = [];
    for (let i = 0; i < N; i++) {
      const c = c0 + (c1 - c0) * (i / (N - 1));
      surf(side * z, c, +1, _tmp);
      ring.push([_tmp[0], _tmp[1], _tmp[2]]);
      m.push({ c, side: +1 });
    }
    for (let i = 0; i < N; i++) {
      const c = c1 - (c1 - c0) * (i / (N - 1));
      surf(side * z, c, -1, _tmp);
      ring.push([_tmp[0], _tmp[1], _tmp[2]]);
      m.push({ c, side: -1 });
    }
    if (side > 0) { ring.reverse(); m.reverse(); }
    rings.push(ring); meta.push(m);
  }
  const geo = loftWithMeta(rings, meta, { closed: true, capStart: true, capEnd: true });
  const midZ = (z0 + z1) * 0.5;
  const hinge = new THREE.Vector3();
  surf(side * midZ, hingeC, +1, _tmp);
  const ux = _tmp[0], uy = _tmp[1], uz = _tmp[2];
  surf(side * midZ, hingeC, -1, _tmp);
  const lx = _tmp[0], ly = _tmp[1], lz = _tmp[2];
  hinge.set((ux + lx) / 2, (uy + ly) / 2, (uz + lz) / 2);
  const p0 = new THREE.Vector3();
  surf(side * z0, hingeC, +1, _tmp); const u0x = _tmp[0], u0y = _tmp[1], u0z = _tmp[2];
  surf(side * z0, hingeC, -1, _tmp); const l0x = _tmp[0], l0y = _tmp[1], l0z = _tmp[2];
  p0.set((u0x + l0x) / 2, (u0y + l0y) / 2, (u0z + l0z) / 2);
  const p1 = new THREE.Vector3();
  surf(side * z1, hingeC, +1, _tmp); const u1x = _tmp[0], u1y = _tmp[1], u1z = _tmp[2];
  surf(side * z1, hingeC, -1, _tmp); const l1x = _tmp[0], l1y = _tmp[1], l1z = _tmp[2];
  p1.set((u1x + l1x) / 2, (u1y + l1y) / 2, (u1z + l1z) / 2);
  const axis = new THREE.Vector3().subVectors(p1, p0).normalize();
  return { geo, hinge, axis };
}

function buildSpoiler(side, panel) {
  const { z0, z1, c0, c1 } = panel;
  const rings = [];
  const meta = [];
  const N = 8;
  const zs = [z0, (z0 + z1) * 0.5, z1];
  const top = 0.024;
  const bottom = 0.004;
  for (const z of zs) {
    const upper = [];
    const upperMeta = [];
    for (let i = 0; i < N; i++) {
      const c = c0 + (c1 - c0) * (i / (N - 1));
      surf(side * z, c, +1, _tmp);
      upper.push([_tmp[0], _tmp[1] + top, _tmp[2]]);
      upperMeta.push({ c, side: +1 });
    }
    const ring = upper.slice();
    const m = upperMeta.slice();
    for (let i = N - 1; i >= 0; i--) {
      const p = upper[i];
      ring.push([p[0], p[1] - (top - bottom), p[2]]);
      m.push({ c: upperMeta[i].c, side: -1 });
    }
    if (side > 0) { ring.reverse(); m.reverse(); }
    rings.push(ring); meta.push(m);
  }
  const geo = loftWithMeta(rings, meta, { closed: true, capStart: true, capEnd: true });
  const midZ = (z0 + z1) * 0.5;
  const hinge = new THREE.Vector3();
  surf(side * midZ, c0, +1, _tmp);
  hinge.set(_tmp[0], _tmp[1] + 0.004, _tmp[2]);
  const axis = new THREE.Vector3(0, 0, side);
  return { geo, hinge, axis };
}

function buildFairing(side, zPos) {
  let flapDef = PARTS.flaps[0];
  for (const f of PARTS.flaps) {
    if (zPos >= f.z0 && zPos <= f.z1) { flapDef = f; break; }
  }
  const midZ = (flapDef.z0 + flapDef.z1) * 0.5;
  const cHinge = flapDef.c0;
  const hinge = new THREE.Vector3();
  surf(side * midZ, cHinge, +1, _tmp);
  const ux = _tmp[0], uy = _tmp[1], uz = _tmp[2];
  surf(side * midZ, cHinge, -1, _tmp);
  const lx = _tmp[0], ly = _tmp[1], lz = _tmp[2];
  hinge.set((ux + lx) / 2, (uy + ly) / 2, (uz + lz) / 2);
  const p0 = new THREE.Vector3();
  surf(side * flapDef.z0, cHinge, +1, _tmp); const u0x = _tmp[0], u0y = _tmp[1], u0z = _tmp[2];
  surf(side * flapDef.z0, cHinge, -1, _tmp); const l0x = _tmp[0], l0y = _tmp[1], l0z = _tmp[2];
  p0.set((u0x + l0x) / 2, (u0y + l0y) / 2, (u0z + l0z) / 2);
  const p1 = new THREE.Vector3();
  surf(side * flapDef.z1, cHinge, +1, _tmp); const u1x = _tmp[0], u1y = _tmp[1], u1z = _tmp[2];
  surf(side * flapDef.z1, cHinge, -1, _tmp); const l1x = _tmp[0], l1y = _tmp[1], l1z = _tmp[2];
  p1.set((u1x + l1x) / 2, (u1y + l1y) / 2, (u1z + l1z) / 2);
  const axis = new THREE.Vector3().subVectors(p1, p0).normalize();
  const stFlap = station(side * midZ);
  const flapChord = stFlap.chord;
  const maxAngle = 38 * Math.PI / 180;

  const stPos = station(side * zPos);
  const le = stPos.le, chordPos = stPos.chord;
  const N = 12;
  const steps = 6;
  const a0 = 0.075;
  const b0 = 0.16;
  const cFrontStart = 0.55;
  const cFrontEnd = 0.80;
  const cRearStart = 0.75;
  const cRearEnd = 1.12;

  function ringAt(c, rear) {
    const x = le - c * chordPos;
    surf(side * zPos, c, -1, _tmp);
    const yLower = _tmp[1];
    let R = fairRadiusFactor(c);
    if (rear) {
      R *= 0.9 + 0.1 * smoothstep(0.66, 0.80, c);
    }
    const a = a0 * R;
    const b = b0 * R;
    let gap = 0.02;
    if (rear) {
      gap = 0.03 - 0.01 * smoothstep(0.85, 0.95, c);
    }
    const yCenter = yLower - gap - b;
    const ring = [];
    for (let j = 0; j < N; j++) {
      const ang = (j / N) * Math.PI * 2;
      ring.push([x, yCenter + b * Math.sin(ang), side * zPos + a * Math.cos(ang)]);
    }
    return ring;
  }

  const frontRings = [];
  for (let i = 0; i <= steps; i++) {
    const c = cFrontStart + (cFrontEnd - cFrontStart) * (i / steps);
    frontRings.push(ringAt(c, false));
  }
  const frontGeo = loft(frontRings, { closed: true, capStart: true, capEnd: false, smooth: true });

  const rearRings = [];
  for (let i = 0; i <= steps; i++) {
    const c = cRearStart + (cRearEnd - cRearStart) * (i / steps);
    rearRings.push(ringAt(c, true));
  }
  const rearGeo = loft(rearRings, { closed: true, capStart: false, capEnd: true, smooth: true });

  const backward = new THREE.Vector3(-axis.z, 0, axis.x);
  if (backward.x > 0) backward.negate();
  backward.normalize();
  return { frontGeo, rearGeo, flapHinge: hinge, flapAxis: axis, flapBackward: backward, flapChord, flapSide: side, flapMaxAngle: maxAngle };
}

function buildWinglet(side) {
  const base = makeRing(side * TIP_Z, 0, 1, 1, side);
  const st = station(side * TIP_Z);
  const baseChord = st.chord;
  const tipChord = 0.50;
  const radius = 1.0;
  const cant = 78 * Math.PI / 180;
  const height = 2.1;
  const arcLength = radius * cant;
  const arcRise = radius * (1 - Math.cos(cant));
  const straightLength = (height - arcRise) / Math.sin(cant);
  const totalLength = arcLength + straightLength;
  const xq = st.le - 0.25 * baseChord;
  const yq = st.y;
  const zq = side * TIP_Z;
  const sweep = 1.09;
  const ringCount = 12;
  const wingMeta = base.meta.map((m) => ({ c: m.c, side: 0 }));
  const rings = [base.ring];
  const meta = [wingMeta];
  for (let i = 1; i < ringCount; i++) {
    const u = i / (ringCount - 1);
    const s = u * totalLength;
    let theta, y, z;
    if (s <= arcLength) {
      theta = s / radius;
      y = yq + radius * (1 - Math.cos(theta));
      z = zq + side * radius * Math.sin(theta);
    } else {
      theta = cant;
      const l = s - arcLength;
      y = yq + arcRise + l * Math.sin(cant);
      z = zq + side * (radius * Math.sin(cant) + l * Math.cos(cant));
    }
    const e = u * u * (3 - 2 * u);
    const cx = xq - sweep * e;
    const chordScale = 1 + (tipChord / baseChord - 1) * e;
    const thicknessScale = chordScale * (0.09 / st.tc);
    const cv = Math.cos(theta);
    const sv = Math.sin(theta);
    const ring = [];
    for (let j = 0; j < base.ring.length; j++) {
      const b = base.ring[j];
      const bx = (b[0] - xq) * chordScale;
      const by = (b[1] - yq) * thicknessScale;
      ring.push([cx + bx, y + cv * by, z - side * sv * by]);
    }
    rings.push(ring);
    meta.push(wingMeta);
  }
  return { rings, meta };
}

function buildNavLight(side) {
  const st = station(side * TIP_Z);
  const geo = new THREE.SphereGeometry(0.08, 8, 6);
  const mat = toon({ color: side > 0 ? '#2e8b4a' : '#c8321f' });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(st.le + 0.05, st.y + 0.05, side * TIP_Z);
  ink(mesh);
  return mesh;
}

function finalizePart(geo, hinge, axis, material) {
  const m = new THREE.Matrix4().makeTranslation(-hinge.x, -hinge.y, -hinge.z);
  geo.applyMatrix4(m);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(hinge);
  ink(mesh);
  return mesh;
}

export function buildWing() {
  const group = new THREE.Group();
  const material = wingSkin();
  const skins = { material };
  const nonSkinMat = toon({ color: '#e6e8ea' });
  const slats = [], flaps = [], ailerons = [], spoilers = [], fairingRears = [];
  let portOutboardFlap = null;

  for (const side of [1, -1]) {
    const fwGeo = buildFixedWing(side);
    const fwMesh = new THREE.Mesh(fwGeo, material);
    ink(fwMesh);
    group.add(fwMesh);

    for (const slat of PARTS.slats) {
      const part = buildSlat(side, slat);
      const mesh = finalizePart(part.geo, part.hinge, part.axis, material);
      group.add(mesh);
      slats.push({ mesh, hinge: part.hinge, axis: part.axis, forward: part.forward, maxAngle: part.maxAngle, side, chord: part.chord });
    }

    for (const flap of PARTS.flaps) {
      const part = buildFlap(side, flap);
      const mesh = finalizePart(part.geo, part.hinge, part.axis, material);
      group.add(mesh);
      flaps.push({ mesh, hinge: part.hinge, axis: part.axis, backward: part.backward, maxAngle: part.maxAngle, side, chord: part.chord });
      if (side === -1 && flap.kind === 'outboard') {
        portOutboardFlap = { hinge: part.hinge, axis: part.axis, backward: part.backward, maxAngle: part.maxAngle, side, chord: part.chord };
      }
    }

    const ailPart = buildAileron(side);
    const ailMesh = finalizePart(ailPart.geo, ailPart.hinge, ailPart.axis, material);
    group.add(ailMesh);
    ailerons.push({ mesh: ailMesh, hinge: ailPart.hinge, axis: ailPart.axis, side });

    for (const panel of PARTS.spoilers) {
      const spPart = buildSpoiler(side, panel);
      const spMesh = finalizePart(spPart.geo, spPart.hinge, spPart.axis, material);
      group.add(spMesh);
      spoilers.push({ mesh: spMesh, hinge: spPart.hinge, axis: spPart.axis, side, panel: panel.panel });
    }

    for (const zPos of [3.9, 6.9, 9.3, 11.7]) {
      const fair = buildFairing(side, zPos);
      const frontMesh = new THREE.Mesh(fair.frontGeo, nonSkinMat);
      ink(frontMesh);
      group.add(frontMesh);
      const rearMesh = finalizePart(fair.rearGeo, fair.flapHinge, fair.flapAxis, nonSkinMat);
      group.add(rearMesh);
      fairingRears.push({ mesh: rearMesh, hinge: fair.flapHinge, axis: fair.flapAxis, backward: fair.flapBackward, chord: fair.flapChord, side: fair.flapSide, maxAngle: fair.flapMaxAngle });
    }

    const nav = buildNavLight(side);
    group.add(nav);
  }

  const anchors = {};
  anchors.wing = new THREE.Vector3();
  surf(-9.5, 0.35, +1, _tmp);
  anchors.wing.set(_tmp[0], _tmp[1], _tmp[2]);
  anchors.slat = new THREE.Vector3();
  surf(-10.2, 0.0, +1, _tmp);
  anchors.slat.set(_tmp[0], _tmp[1], _tmp[2]);
  anchors.flap = (S, out) => {
    const p = S.flap;
    const ff = 1 - Math.pow(1 - p, 2.5);
    const back = 0.13 * portOutboardFlap.chord * ff;
    const down = 0.035 * portOutboardFlap.chord * ff;
    const ang = portOutboardFlap.side * portOutboardFlap.maxAngle * p;
    surf(-8.6, 0.85, +1, _tmp);
    const px = _tmp[0], py = _tmp[1], pz = _tmp[2];
    const dx = px - portOutboardFlap.hinge.x;
    const dy = py - portOutboardFlap.hinge.y;
    const dz = pz - portOutboardFlap.hinge.z;
    _v.set(dx, dy, dz).applyAxisAngle(portOutboardFlap.axis, ang);
    out.set(portOutboardFlap.hinge.x + _v.x + portOutboardFlap.backward.x * back, portOutboardFlap.hinge.y + _v.y - down, portOutboardFlap.hinge.z + _v.z + portOutboardFlap.backward.z * back);
    return out;
  };
  anchors.aileron = new THREE.Vector3();
  surf(-14.4, 0.87, +1, _tmp);
  anchors.aileron.set(_tmp[0], _tmp[1], _tmp[2]);
  anchors.spoiler = (S, out) => {
    const panel = PARTS.spoilers[2];
    const z = -(panel.z0 + panel.z1) * 0.5;
    const c = (panel.c0 + panel.c1) * 0.5;
    const extra = Math.max(0, -S.ail) * 0.5;
    const totalRise = S.spoiler * (50 * Math.PI / 180) + extra;
    const ang = -totalRise;
    surf(z, panel.c0, +1, _tmp);
    const hx = _tmp[0], hy = _tmp[1] + 0.004, hz = _tmp[2];
    surf(z, c, +1, _tmp);
    const px = _tmp[0], py = _tmp[1] + 0.024, pz = _tmp[2];
    const dx = px - hx, dy = py - hy, dz = pz - hz;
    const ct = Math.cos(ang), st = Math.sin(ang);
    out.set(hx + dx * ct - dy * st, hy + dx * st + dy * ct, hz + dz);
    return out;
  };
  anchors.winglet = new THREE.Vector3();
  const stTip = station(-TIP_Z);
  anchors.winglet.set(stTip.le - 0.5 * stTip.chord, stTip.y + 1.05, -TIP_Z - 0.2);

  function update(S) {
    for (const s of slats) {
      const p = S.flap;
      const prog = Math.min(1, p / 0.6);
      const transX = 0.055 * s.chord * prog;
      const transY = -0.045 * s.chord * prog;
      s.mesh.position.set(s.hinge.x + s.forward.x * transX, s.hinge.y + transY, s.hinge.z + s.forward.z * transX);
      s.mesh.quaternion.setFromAxisAngle(s.axis, -s.side * s.maxAngle * prog);
    }
    for (const f of flaps) {
      const p = S.flap;
      const ff = 1 - Math.pow(1 - p, 2.5);
      const back = 0.13 * f.chord * ff;
      const down = 0.035 * f.chord * ff;
      f.mesh.position.set(f.hinge.x + f.backward.x * back, f.hinge.y - down, f.hinge.z + f.backward.z * back);
      f.mesh.quaternion.setFromAxisAngle(f.axis, f.side * f.maxAngle * p);
    }
    for (const a of ailerons) {
      const angle = -S.ail + a.side * (5 * Math.PI / 180) * S.flap;
      a.mesh.position.copy(a.hinge);
      a.mesh.quaternion.setFromAxisAngle(a.axis, angle);
    }
    for (const sp of spoilers) {
      const extra = sp.panel >= 2 ? Math.max(0, sp.side * S.ail) * 0.5 : 0;
      const totalRise = S.spoiler * (50 * Math.PI / 180) + extra;
      const angle = -sp.side * totalRise;
      sp.mesh.position.copy(sp.hinge);
      sp.mesh.quaternion.setFromAxisAngle(sp.axis, angle);
    }
    for (const fr of fairingRears) {
      const p = S.flap;
      const ff = 1 - Math.pow(1 - p, 2.5);
      const back = 0.13 * fr.chord * ff;
      const down = 0.035 * fr.chord * ff;
      fr.mesh.position.set(fr.hinge.x + fr.backward.x * back, fr.hinge.y - down, fr.hinge.z + fr.backward.z * back);
      fr.mesh.quaternion.setFromAxisAngle(fr.axis, fr.side * fr.maxAngle * p);
    }
  }

  return { group, update, anchors, skins };
}
