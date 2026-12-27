// kit.js: geometry helpers and the earth material shared by the nest and the forest floor.
import * as THREE from 'three';
import { rng, noise3 } from './core.js';
import { litMaterial } from './light.js';
import { TRIPLANAR_GLSL } from './textures.js';

const V3 = THREE.Vector3;
export function geo(position, normal, index, extra = {}) {
  const g = new THREE.BufferGeometry(), n = position.length / 3; g.setAttribute('position', new THREE.BufferAttribute(position instanceof Float32Array ? position : new Float32Array(position), 3)); g.setIndex(index.buffer ? new THREE.BufferAttribute(index, 1) : index);
  for (const k in extra) g.setAttribute(k, new THREE.BufferAttribute(extra[k][0] instanceof Float32Array ? extra[k][0] : new Float32Array(extra[k][0]), extra[k][1])); if (!extra.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (normal) g.setAttribute('normal', new THREE.BufferAttribute(normal instanceof Float32Array ? normal : new Float32Array(normal), 3)); else g.computeVertexNormals(); return g;
}
export function merge(list) { const out = {}, idx = []; let o = 0; for (const g of list) { const n = g.attributes.position.count, I = g.index ? g.index.array : [...Array(n).keys()]; for (const i of I) idx.push(i + o); o += n; } for (const k in list[0].attributes) { const s = list[0].attributes[k].itemSize, a = new Float32Array(o * s); let p = 0; for (const g of list) { a.set(g.attributes[k].array, p); p += g.attributes[k].array.length; } out[k] = [a, s]; } const { position, normal, ...rest } = out; return geo(position[0], normal[0], new Uint32Array(idx), rest); }

// cut one big mesh into cubes so that only the visible part is drawn; keep(x,y,z) may drop triangles
export function chunks(m, size, attrs, keep) {
  const P = m.position, map = new Map(); for (let i = 0; i < m.index.length; i += 3) { const a = m.index[i] * 3, b = m.index[i + 1] * 3, c = m.index[i + 2] * 3, x = (P[a] + P[b] + P[c]) / 3, y = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, z = (P[a + 2] + P[b + 2] + P[c + 2]) / 3; if (keep && !keep(x, y, z)) continue; const k = `${Math.floor(x / size)},${Math.floor(y / size)},${Math.floor(z / size)}`; let l = map.get(k); if (!l) map.set(k, l = []); l.push(a / 3, b / 3, c / 3); }
  const out = []; for (const l of map.values()) { const re = new Map(), idx = new Uint32Array(l.length); l.forEach((v, i) => { let q = re.get(v); if (q === undefined) re.set(v, q = re.size); idx[i] = q; }); const n = re.size, p = new Float32Array(n * 3), q = new Float32Array(n * 3), ex = {}; for (const k in attrs) ex[k] = [new Float32Array(n * attrs[k][1]), attrs[k][1]]; for (const [v, i] of re) { for (let k = 0; k < 3; k++) { p[i * 3 + k] = P[v * 3 + k]; q[i * 3 + k] = m.normal[v * 3 + k]; } for (const k in attrs) { const s = attrs[k][1]; for (let j = 0; j < s; j++) ex[k][0][i * s + j] = attrs[k][0][v * s + j]; } } out.push(geo(p, q, idx, ex)); } return out;
}

// tube along a list of points, r(v) = radius, uv in mm
export function tube(pts, r, radial = 10, sub = 5, rough = 0) {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new V3(...p))), N = Math.max(4, (pts.length - 1) * sub), F = c.computeFrenetFrames(N, false), L = c.getLength(), P = [], uv = [], I = [], q = new V3(), pos = new V3();
  for (let i = 0; i <= N; i++) { const v = i / N; c.getPointAt(v, pos); for (let j = 0; j <= radial; j++) { const a = j / radial * Math.PI * 2; q.copy(F.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(F.binormals[i], Math.sin(a)); let k = r(v); if (rough) k *= 1 + rough * noise3((pos.x + q.x * k) * 1.1, (pos.y + q.y * k) * 1.1, (pos.z + q.z * k) * 1.1); P.push(pos.x + q.x * k, pos.y + q.y * k, pos.z + q.z * k); uv.push(j / radial, v * L); if (i < N && j < radial) { const s = i * (radial + 1) + j; I.push(s, s + 1, s + radial + 1, s + 1, s + radial + 2, s + radial + 1); } } }
  const g = geo(P, null, I, { uv: [uv, 2] }), n = g.attributes.normal.array; for (let i = 0; i <= N; i++) { const a = i * (radial + 1) * 3, b = a + radial * 3; for (let k = 0; k < 3; k++) n[a + k] = n[b + k] = (n[a + k] + n[b + k]) / 2; } return g;
}
// lumpy stone, unit size
export function stone(detail, seed, amp = 0.28, facets = 0) {
  const g0 = new THREE.IcosahedronGeometry(1, detail), map = new Map(), P = [], I = [], a = g0.attributes.position, R = rng(seed), cuts = Array.from({ length: facets }, () => { const v = new V3(R() - 0.5, R() - 0.5, R() - 0.5).normalize(); return [v, R.range(0.55, 0.86)]; }), v = new V3();
  for (let i = 0; i < a.count; i++) { const k = `${a.getX(i).toFixed(4)},${a.getY(i).toFixed(4)},${a.getZ(i).toFixed(4)}`; if (!map.has(k)) { map.set(k, P.length / 3); v.set(a.getX(i), a.getY(i), a.getZ(i)); for (const [n, d] of cuts) { const q = v.dot(n); if (q > d) v.addScaledVector(n, d - q); } v.multiplyScalar(1 + amp * noise3(v.x * 1.3 + seed, v.y * 1.3, v.z * 1.3) + amp * 0.3 * noise3(v.x * 4 + seed, v.y * 4, v.z * 4)); P.push(v.x, v.y, v.z); } I.push(map.get(k)); } return geo(P, null, I);
}

// instanced copies, grouped in cells so that whole groups can be skipped
export function scatter(group, g, mat, mats, { cell = 70, shadow = true, range = 1e9 } = {}) {
  const map = new Map(); for (const m of mats) { const e = m.elements, k = `${Math.floor(e[12] / cell)},${Math.floor(e[14] / cell)}`; let l = map.get(k); if (!l) map.set(k, l = []); l.push(m); }
  const out = []; for (const l of map.values()) { const x = new THREE.InstancedMesh(g, mat, l.length); l.forEach((m, i) => x.setMatrixAt(i, m)); x.castShadow = shadow; x.computeBoundingSphere(); x.userData.range = range; x.matrixAutoUpdate = false; group.add(x); out.push(x); } return out;
}
// hide what is too far away to matter
export function cull(list, eye) { for (const m of list) { const s = m.boundingSphere || m.geometry.boundingSphere || (m.geometry.computeBoundingSphere(), m.geometry.boundingSphere); m.visible = Math.hypot(s.center.x - eye[0], s.center.y - eye[1], s.center.z - eye[2]) - s.radius < (m.userData.range || 1e9); } }
// distance to our own eye along the way
export function eyeDistance(journey, t0, t1, dt = 0.05) { const l = []; for (let t = t0; t < t1; t += dt) l.push([...journey.viewerEye(t, [0, 0, 0])]); const f = (x, y, z) => { let b = 1e9; for (const e of l) { const d = (e[0] - x) ** 2 + (e[1] - y) ** 2 + (e[2] - z) ** 2; if (d < b) b = d; } return Math.sqrt(b); }; f.list = l; return f; }
// matrix: stand on normal n at p, turned by yaw, scaled
const _a = new V3(), _b = new V3(), _c = new V3(), _q = new THREE.Quaternion(), _y = new V3(0, 1, 0);
export function stand(p, n, yaw, sx, sy = sx, sz = sx, lift = 0) { _q.setFromUnitVectors(_y, _a.set(...n).normalize()); _q.multiply(new THREE.Quaternion().setFromAxisAngle(_y, yaw)); return new THREE.Matrix4().compose(_b.set(p[0] + _a.x * lift, p[1] + _a.y * lift, p[2] + _a.z * lift), _q, _c.set(sx, sy, sz)); }

// earth: aInfo.x = openness, aInfo.y = 0 damp nest soil .. 1 dry sand, aInfo.z = humus
export const earthMaterial = (T) => litMaterial({ name: 'earth', uniforms: { tS: { value: T.soil.map }, tSN: { value: T.soil.nrm }, tG: { value: T.grit.map }, tGN: { value: T.grit.nrm } }, vertexDecl: 'in vec3 aInfo; out vec3 vInfo;', vertex: 'vInfo = aInfo;', fragmentDecl: `in vec3 vInfo; uniform sampler2D tS, tSN, tG, tGN;\n${TRIPLANAR_GLSL}`,
  fragment: `vec3 a = vec3(0.0), n = vec3(0.0), a1, n1; float h = 0.0, r = 0.0, c = 0.0, h1, r1, c1, d = length(uCamPos - vWorld), m = vnoise(vWorld.xz*0.09 + vWorld.y*0.05)*0.5 + 0.5, g = sat(vInfo.y + 0.5*(vnoise(vWorld.xz*0.21 + 9.0))*step(0.02, vInfo.y)*step(vInfo.y, 0.98));
    if(g < 0.98){ triplanar(tS, tSN, vWorld, Ng, 34.0, a1, h1, n1, r1, c1); a = a1; h = h1; n = n1; r = r1; c = c1; if(d < 26.0){ float k = 1.0 - smoothstep(8.0, 26.0, d); triplanar(tS, tSN, vWorld + 7.7, Ng, 10.5, a1, h1, n1, r1, c1); a = mix(a, sqrt(a*a1)*1.12, k*0.75); n = mix(n, normalize(n + (n1 - Ng)*0.8), k); r = mix(r, r1, k*0.5); c *= mix(1.0, c1, k*0.6); } }
    if(g > 0.02){ triplanar(tG, tGN, vWorld, Ng, 22.0, a1, h1, n1, r1, c1); float k = smoothstep(0.25, 0.75, g + (h1 - h)*0.35); a = mix(a, a1, k); n = mix(n, n1, k); r = mix(r, r1, k); c = mix(c, c1, k); if(d < 20.0){ float q = (1.0 - smoothstep(7.0, 20.0, d))*k; triplanar(tG, tGN, vWorld + 3.1, Ng, 7.0, a1, h1, n1, r1, c1); a = mix(a, sqrt(a*a1)*1.05, q*0.8); n = mix(n, normalize(n + (n1 - Ng)*0.7), q); c *= mix(1.0, c1, q*0.6); } }
    float damp = smoothstep(0.55, 0.8, m)*(1.0 - g); a *= mix(vec3(1.0), vec3(0.62, 0.56, 0.52), damp); a *= mix(vec3(1.18, 1.0, 0.86), vec3(0.92, 0.98, 1.06), smoothstep(0.25, 0.75, vnoise(vWorld.xy*0.05 + vWorld.z*0.031)*0.5 + 0.5)); a = mix(a, a*vec3(0.50, 0.50, 0.42), vInfo.z);
    a = mix(a, vec3(dot(a, vec3(0.3, 0.55, 0.15))), 0.24*(1.0 - g)); s.albedo = a; s.normal = normalize(n); s.rough = max(mix(r, 0.50, damp*0.6), mix(0.62, 0.40, damp)); s.ao = vInfo.x*c; s.clear = damp*0.10; s.spec = 0.028;` });
export { V3 };
