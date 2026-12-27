// ants.js: draws every other ant. One instanced mesh per body part, legs solved by inverse kinematics from the
// planted feet, two levels of detail. antMatrices() also poses our own body (viewer.js).
import * as THREE from 'three';
import { clamp, rng } from './core.js';
import { buildAntGeometry, antMaterial, buildHairs, hairMaterial, lathe } from './antmodel.js';
import { litMaterial } from './light.js';
import { TRIPLANAR_GLSL } from './textures.js';
import { crumbVariants, fragmentMaterial } from './food.js';
import { meshSDF } from './mesher.js';
import { larvaGeometry, cocoonGeometry } from './loads.js';

const CAP = 64, D2R = Math.PI / 180, V3 = THREE.Vector3, M4 = THREE.Matrix4;
const HIP = [[-0.42, 1.8, -0.75], [0.42, 1.8, -0.75], [-0.48, 1.75, -0.05], [0.48, 1.75, -0.05], [-0.42, 1.75, 0.65], [0.42, 1.75, 0.65]];
const SEG = [[2.3, 1.9, 1.45], [2.3, 1.9, 1.45], [2.45, 2.15, 1.55], [2.45, 2.15, 1.55], [2.95, 2.85, 2.0], [2.95, 2.85, 2.0]];
const X = new V3(), Y = new V3(), Z = new V3(), A = new V3(), B = new V3(), C = new V3(), D = new V3(), E = new V3(), H = new V3(), PO = new V3(), UPV = new V3(), OUT = new V3(), T0 = new M4(), T1 = new M4(), EU = new THREE.Euler(0, 0, 0, 'YXZ');

// unit segment along +Y stretched from a to b; `hint` keeps its roll steady
export function segment(m, a, b, thick, hint) { Y.subVectors(b, a); const l = Y.length() || 1e-6; Y.divideScalar(l); X.crossVectors(Y, hint); if (X.lengthSq() < 1e-6) X.set(1, 0, 0); X.normalize(); Z.crossVectors(X, Y); const e = m.elements; e[0] = X.x * thick; e[1] = X.y * thick; e[2] = X.z * thick; e[3] = 0; e[4] = Y.x * l; e[5] = Y.y * l; e[6] = Y.z * l; e[7] = 0; e[8] = Z.x * thick; e[9] = Z.y * thick; e[10] = Z.z * thick; e[11] = 0; e[12] = a.x; e[13] = a.y; e[14] = a.z; e[15] = 1; return m; }
export const newMatrices = () => { const o = {}; for (const k of ['base', 'thorax', 'head', 'petiole', 'gaster', 'mandR', 'mandL', 'scape0', 'scape1', 'fun0', 'fun1', 'load']) o[k] = new M4(); for (let i = 0; i < 6; i++) for (const k of ['coxa', 'femur', 'tibia', 'tarsus']) o[k + i] = new M4(); return o; };
const joint = (out, base, x, y, z, rx, ry, rz = 0) => out.multiplyMatrices(base, T0.makeRotationFromEuler(EU.set(rx, ry, rz)).setPosition(x, y, z));

// hip -> knee -> ankle -> foot; the knee points up and outwards
export function legMatrices(o, i, hip, foot, up, out, s) {
  const [F, T, S] = SEG[i], f = F * s, t = T * s, ts = S * s; D.subVectors(hip, foot); D.addScaledVector(up, -D.dot(up)); const flat = D.length() || 1; D.divideScalar(flat);
  const ank = A.copy(foot).addScaledVector(D, ts * 0.72).addScaledVector(up, ts * 0.42 + Math.max(0, (flat - 3.4 * s) * -0.05)); B.subVectors(ank, hip); let d = B.length(); const max = (f + t) * 0.985; if (d > max) { ank.copy(hip).addScaledVector(B, max / d); B.subVectors(ank, hip); d = max; } B.divideScalar(d);
  PO.copy(up).addScaledVector(out, 0.4); PO.addScaledVector(B, -PO.dot(B)).normalize(); const c = clamp((f * f + d * d - t * t) / (2 * f * d), -1, 1), k = C.copy(hip).addScaledVector(B, f * c).addScaledVector(PO, f * Math.sqrt(1 - c * c));
  segment(o['femur' + i], hip, k, s, up); segment(o['tibia' + i], k, ank, s, up); segment(o['tarsus' + i], ank, foot, s, up); return k;
}

export function antMatrices(p, s, o) {
  const r = p.r, u = p.u, f = p.f, b = o.base, lift = (p.bob || 0) * 0.07 * s; b.set(r[0] * s, u[0] * s, -f[0] * s, p.p[0] + u[0] * lift, r[1] * s, u[1] * s, -f[1] * s, p.p[1] + u[1] * lift, r[2] * s, u[2] * s, -f[2] * s, p.p[2] + u[2] * lift, 0, 0, 0, 1);
  joint(o.thorax, b, 0, 2.35, 0, 0, 0); joint(o.head, b, 0, 2.62, -1.5, (p.headPitch || 0) - 0.12, p.headYaw || 0); joint(o.petiole, b, 0, 1.98, 1.62, 0, 0); joint(o.gaster, b, 0, 2.05, 1.95, (p.gasterPitch || 0) + 0.06, 0);
  const open = clamp(p.mandible || 0, 0, 1) * 46 * D2R; joint(o.mandR, o.head, 0.40, -0.26, -1.86, -0.10, -open - 0.04); joint(o.mandL, o.head, -0.40, -0.26, -1.86, -0.10, open + 0.04);
  for (let i = 0; i < 2; i++) { const g = i ? 1 : -1, a = i ? p.antR : p.antL, w = a ? a[0] : 0, h = a ? a[1] : 0, y1 = 0.95 - w * 0.35, e1 = 0.42 + h * 0.22;
    A.set(g * 0.40, 0.16, -1.62); B.set(g * Math.sin(y1) * Math.cos(e1), Math.sin(e1), -Math.cos(y1) * Math.cos(e1)).multiplyScalar(1.75).add(A); const y2 = 0.12 - w * 0.42, e2 = -0.42 + h * 0.42 - (p.drum || 0) * 0.15; C.set(g * Math.sin(y2) * Math.cos(e2), Math.sin(e2), -Math.cos(y2) * Math.cos(e2)).multiplyScalar(2.35).add(B); UPV.set(0, 1, 0);
    segment(T1, A, B, 1, UPV); o['scape' + i].multiplyMatrices(o.head, T1); segment(T1, B, C, 1, UPV); o['fun' + i].multiplyMatrices(o.head, T1); }
  UPV.set(u[0], u[1], u[2]);
  for (let i = 0; i < 6; i++) { const g = i & 1 ? 1 : -1; H.set(...HIP[i]).applyMatrix4(b); E.set(p.feet[i * 3], p.feet[i * 3 + 1], p.feet[i * 3 + 2]); OUT.set(r[0] * g, r[1] * g, r[2] * g); C.copy(H); PO.set(HIP[i][0] * 1.75, HIP[i][1] - 0.42, HIP[i][2] - 0.05).applyMatrix4(b); const h = H.clone(), q = PO.clone(); segment(o['coxa' + i], h, q, s, UPV); legMatrices(o, i, q, E, UPV, OUT, s); }
  if (p.load) joint(o.load, o.head, 0, -0.42, -3.35, 0, 0); return o;
}

export function mirror(g) { const m = g.clone(); for (const k of ['position', 'normal']) { const a = m.attributes[k].array; for (let i = 0; i < a.length; i += 3) a[i] = -a[i]; } const I = m.index.array; for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; } return m; }

// an irregular pellet of moist soil, unit radius
export function pelletGeometry(cell, seed = 5) {
  const R = rng(seed), b = []; for (let i = 0; i < 26; i++) { const a = R() * 6.283, z = R() * 2 - 1, q = Math.sqrt(1 - z * z), k = R.range(0.35, 0.78); b.push([Math.cos(a) * q * k, z * k, Math.sin(a) * q * k, R.range(0.2, 0.42)]); }
  const f = (x, y, z) => { let d = Math.hypot(x, y, z) - 0.5; for (const c of b) { const e = Math.hypot(x - c[0], y - c[1], z - c[2]) - c[3], h = Math.max(0.09 - Math.abs(d - e), 0) / 0.09; d = Math.min(d, e) - h * h * 0.0225; } return d; };
  const m = meshSDF(f, [-1.25, -1.25, -1.25], [1.25, 1.25, 1.25], cell, { lipschitz: 1.2 }), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(m.position, 3)); g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(m.position.length / 3 * 2), 2)); g.setIndex(new THREE.BufferAttribute(m.index, 1)); return g;
}
export const pelletMaterial = (T, size = 1) => litMaterial({ name: 'pellet', uniforms: { tS: { value: T.soil.map }, tSN: { value: T.soil.nrm } }, vertexDecl: 'out vec3 vObj, vON;', vertex: 'vObj = position; vON = normal;', fragmentDecl: `in vec3 vObj, vON; uniform sampler2D tS, tSN;\n${TRIPLANAR_GLSL}`, fragment: `vec3 a, n; float h, r, c; triplanar(tS, tSN, vObj*${size.toFixed(2)}, normalize(vON), 9.0, a, h, n, r, c); s.albedo = a*0.85; s.normal = normalize(Ng + (n - normalize(vON))*0.9); s.rough = mix(0.5, 0.85, h); s.ao = c; s.clear = 0.25*sat(0.55 - h)*2.0;` });

export function create(ctx) {
  const { T, colony } = ctx, group = new THREE.Group(); group.userData.dynamic = true; const tintArr = [new Float32Array(CAP * 6), new Float32Array(CAP * 6)];
  const chitin = antMaterial(T), eyeMat = antMaterial(T, { eye: true }), bristle = hairMaterial(true), sets = [];
  for (const lod of [1.15, 2.1, 4, 3.4]) { const ghost = lod === 3.4;
    const g = buildAntGeometry(lod), S = { n: 0, parts: [] }, add = (geo, mat, keys, shadow = true) => { if (ghost) { if (!shadow) return; const d = mat.userData.depthMaterial; mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }); mat.userData.depthMaterial = d; } const q = geo.clone(), m = new THREE.InstancedMesh(q, mat, CAP * keys.length); q.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(CAP * keys.length), 1)); m.frustumCulled = false; m.castShadow = false; m.userData.shadowOnly = ghost; m.count = 0; group.add(m); S.parts.push({ m, keys }); };
    const six = (k) => [0, 1, 2, 3, 4, 5].map((i) => k + i); add(g.head, chitin, ['head']); add(g.eye, eyeMat, ['head'], false); add(g.thorax, chitin, ['thorax']); add(g.petiole, chitin, ['petiole']); add(g.gaster, chitin, ['gaster']); add(g.mandible, chitin, ['mandR']); add(mirror(g.mandible), chitin, ['mandL']); add(g.scape, chitin, ['scape0', 'scape1']); add(g.funiculus, chitin, ['fun0', 'fun1']); for (const k of ['coxa', 'femur', 'tibia', 'tarsus']) add(g[k], chitin, six(k));
    if (lod < 1.3) { add(buildHairs(g.head, 160, 3, 0.10, 0.26), bristle, ['head'], false); add(buildHairs(g.thorax, 200, 4, 0.12, 0.28), bristle, ['thorax'], false); add(buildHairs(g.gaster, 420, 5, 0.12, 0.30), bristle, ['gaster'], false); for (const [k, n] of [['femur', 40], ['tibia', 70]]) add(legHairs(k, n), bristle, six(k), false); add(legHairs('funiculus', 150), bristle, ['fun0', 'fun1'], false); }
    sets.push(S);
  }
  const inst = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, CAP); m.frustumCulled = false; m.castShadow = true; m.count = 0; group.add(m); return m; };
  const crumbs = crumbVariants(), brood = litMaterial({ name: 'carriedBrood', fragment: `float r = 0.5 + 0.5*sin(vUv.y*82.0); s.albedo = vec3(0.70, 0.60, 0.42)*(0.85 + 0.15*r); s.wrap = 0.55; s.trans = vec3(0.42, 0.30, 0.15); s.rough = 0.38; s.clear = 0.25; s.normal = normalize(Ng + dFdx(vWorld)*0.0);` }), silk = litMaterial({ name: 'cocoon', fragment: `float f = fbm3(vWorld*0.0 + vec3(vUv*vec2(60.0, 9.0), 1.0)); s.albedo = vec3(0.62, 0.50, 0.32)*(0.9 + 0.25*f); s.wrap = 0.4; s.trans = vec3(0.26, 0.18, 0.09); s.rough = 0.62; s.sheen = 0.6;` }), seedM = litMaterial({ name: 'seed', fragment: `float a = vUv.x*6.2832, r = 0.5 + 0.5*sin(a*11.0 + 0.6*vnoise(vec2(vUv.y*9.0, a))); s.albedo = mix(vec3(0.16, 0.075, 0.03), vec3(0.42, 0.25, 0.11), r)*(0.8 + 0.4*smoothstep(0.75, 1.0, vUv.y)); s.rough = 0.38; s.clear = 0.35; s.ao = 0.7 + 0.3*r;` });
  const seedG = new THREE.SphereGeometry(1, 22, 16); { const p = seedG.attributes.position; for (let i = 0; i < p.count; i++) { const z = p.getY(i), k = Math.sqrt(Math.max(0, 1 - z * z)) * (1 - 0.18 * z), a = Math.atan2(p.getZ(i), p.getX(i)); p.setXYZ(i, Math.cos(a) * k * 0.88 * (1 + 0.03 * Math.sin(a * 11)), z * 1.55, Math.sin(a) * k * 0.78); } seedG.computeVertexNormals(); }
  const loads = { seed: inst(seedG, seedM), crumb: inst(crumbs[2], fragmentMaterial(T)), soil: inst(pelletGeometry(0.11), pelletMaterial(T, 1.1)), larva: inst(larvaGeometry(54, 13), brood), pupa: inst(cocoonGeometry(), silk) }, SIZE = { seed: 0.98, crumb: 0.95, soil: 1.05, larva: 1, pupa: 1 };
  // soft dark patch between body and ground where the sun does not reach
  const blobMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: 'out vec2 q; void main(){ q = uv*2.0 - 1.0; gl_Position = projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position, 1.0); }', fragmentShader: 'precision highp float; in vec2 q; out vec4 o; void main(){ float r = dot(q, q); if(r > 1.0) discard; float a = 0.62*pow(1.0 - r, 1.6); o = vec4(vec3(1.0 - a), 1.0); }', transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -30 });
  const blobG = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), blobs = new THREE.InstancedMesh(blobG, blobMat, CAP * 7); blobs.frustumCulled = false; blobs.renderOrder = 4; group.add(blobs);
  const o = newMatrices(), pose = { feet: new Float32Array(18), swing: new Float32Array(6), p: [0, 0, 0], f: [0, 0, 1], u: [0, 1, 0], r: [1, 0, 0] }, m = new M4(), S1 = new V3(), P1 = new V3(), Q1 = new THREE.Quaternion();
  function update(t, F) {
    const L = []; for (const i of colony.near(t)) { const a = colony.ants[i], j = Math.min(a.track.n - 1, Math.round(t * a.track.rate)) * 3, x = a.track.pos[j] - F.eye[0], y = a.track.pos[j + 1] - F.eye[1], z = a.track.pos[j + 2] - F.eye[2], d = Math.hypot(x, y, z), front = x * F.fwd[0] + y * F.fwd[1] + z * F.fwd[2]; if (front > d * 0.35 - 14 || d < 26) L.push([d, i]); } L.sort((a, b) => a[0] - b[0]);
    let nb = 0; for (const S of sets) S.n = 0; for (const k in loads) loads[k].count = 0; const blob = (x, y, z, w, l, k = 0.12) => { if (nb >= CAP * 7) return; m.makeBasis(X.set(...pose.r).multiplyScalar(w), Y.set(...pose.u), Z.set(...pose.f).multiplyScalar(-l)).setPosition(x + pose.u[0] * k, y + pose.u[1] * k, z + pose.u[2] * k); blobs.setMatrixAt(nb++, m); };
    let used = 0; for (const [d, i] of L) { if (used >= CAP) break; const p = colony.pose(i, t, pose); if (!p.visible) continue; used++; antMatrices(p, p.scale, o); for (const S of [sets[d < 24 ? 0 : d < 62 ? 1 : 2], d < 75 && F.indoor < 0.98 ? sets[3] : null]) { if (!S) continue; const n = S.n++;
      for (const q of S.parts) for (let k = 0; k < q.keys.length; k++) { q.m.setMatrixAt(n * q.keys.length + k, o[q.keys[k]]); q.m.geometry.attributes.aTint.array[n * q.keys.length + k] = p.tint; } }
      if (p.load && loads[p.load] && !colony.ants[i].receives) { const q = loads[p.load], k = SIZE[p.load] * p.loadScale; o.load.decompose(P1, Q1, S1); m.copy(o.load); m.multiply(T0.makeRotationFromEuler(EU.set(1.35 + 0.3 * Math.sin(i), 0.2 * Math.cos(i * 3), p.load === 'soil' || p.load === 'crumb' ? i : 1.5))).multiply(T1.makeScale(k, k, k)); q.setMatrixAt(q.count++, m); }
      if (d < 70) { blob(p.p[0], p.p[1], p.p[2], 6 * p.scale, 11 * p.scale); if (d < 28) for (let k = 0; k < 6; k++) if (p.swing[k] === 0) blob(p.feet[k * 3], p.feet[k * 3 + 1], p.feet[k * 3 + 2], 1.1, 1.1, 0.07); } }
    for (const S of sets) for (const q of S.parts) { q.m.count = S.n * q.keys.length; q.m.visible = S.n > 0; q.m.instanceMatrix.needsUpdate = true; q.m.geometry.attributes.aTint.needsUpdate = true; } for (const k in loads) { loads[k].visible = loads[k].count > 0; loads[k].instanceMatrix.needsUpdate = true; } blobs.count = nb; blobs.instanceMatrix.needsUpdate = true;
  }
  return { group, update, sets };
}

// bristles on a stretched unit segment: built in the segment's own unit length
export function legHairs(kind, n) {
  const R = rng(kind.length * 31 + n), rad = { femur: 0.19, tibia: 0.11, funiculus: 0.10 }[kind], pos = new Float32Array(n * 9), nor = new Float32Array(n * 9), uv = new Float32Array(n * 6), L = kind === 'funiculus' ? 0.10 : 0.17;
  for (let i = 0; i < n; i++) { const a = R() * 6.283, y = R.range(0.06, 0.98), c = Math.cos(a), s = Math.sin(a), l = L * R.range(0.6, 1.2), w = 0.0055, dy = 0.05; pos.set([c * rad * 0.9 - s * w, y, s * rad * 0.9 + c * w, c * rad * 0.9 + s * w, y, s * rad * 0.9 - c * w, c * (rad + l), y + dy, s * (rad + l)], i * 9); for (let k = 0; k < 3; k++) nor.set([c * 0.4, 0.9, s * 0.4], i * 9 + k * 3); uv.set([0, 0, 1, 0, 0.5, 1], i * 6); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(n * 3).map((_, i) => i), 1)); return g;
}
