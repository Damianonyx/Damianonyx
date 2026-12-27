// food.js: the loaf fragment, the knob we tear off, crumbs all around, the big crumb the crew is hauling.
import * as THREE from 'three';
import { rng, smoothstep, noise3, noise2, clamp } from './core.js';
import { BREAD, EV, height, project, pathClear, trailDist } from './layout.js';
import { meshSDF } from './mesher.js';
import { litMaterial } from './light.js';
import { TRIPLANAR_GLSL } from './textures.js';

const C = Math.cos(BREAD.rotY), S = Math.sin(BREAD.rotY), TI = BREAD.tilt, NR = 1.55;
// bubbles: a hash grid of spheres that are cut out of a solid
function bubbles(n, box, rMin, rMax, seed) {
  const R = rng(seed), g = new Map(), key = (a, b, c) => (a + 64) * 16384 + (b + 64) * 128 + c + 64, cs = 7;
  for (let i = 0; i < n; i++) { const r = rMin + (rMax - rMin) * Math.pow(R(), 3), p = box.map((h) => R.range(-h, h)), s = [r, p[0], p[1], p[2], R.range(0.75, 1.25), R.range(0.75, 1.3)]; const lo = [1, 2, 3].map((k) => Math.floor((s[k] - r * 1.4 - 0.6) / cs)), hi = [1, 2, 3].map((k) => Math.floor((s[k] + r * 1.4 + 0.6) / cs)); for (let a = lo[0]; a <= hi[0]; a++) for (let b = lo[1]; b <= hi[1]; b++) for (let c = lo[2]; c <= hi[2]; c++) { const k = key(a, b, c); g.has(k) || g.set(k, []); g.get(k).push(s); } }
  return (x, y, z, d, k) => { const l = g.get(key(Math.floor(x / cs), Math.floor(y / cs), Math.floor(z / cs))); if (l) for (const s of l) { const e = s[0] - Math.hypot((x - s[1]) * s[4], (y - s[2]) * s[5], z - s[3]); const h = Math.max(k - Math.abs(d - e), 0) / k; d = Math.max(d, e) + h * h * k * 0.25; } return d; };
}
const holes = bubbles(1700, [31, 18, 23], 0.50, 3.7, 777);
const toLocal = (x, y, z, o) => { x -= BREAD.c[0]; y -= BREAD.c[1]; z -= BREAD.c[2]; o[0] = C * x - S * z; o[2] = S * x + C * z; o[1] = y - o[0] * TI; return o; }, L = [0, 0, 0];
export function breadField(x, y, z) {
  toLocal(x, y, z, L); const [a, b, c] = L, [hx, hy, hz] = BREAD.half, t = 2.6 * noise3(a * 0.075, b * 0.075, c * 0.075) + 1.1 * noise3(a * 0.21 + 9, b * 0.21, c * 0.21), r = 7, qx = Math.abs(a) - hx + r, qy = Math.abs(b) - hy + r, qz = Math.abs(c) - hz + r; let d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r + t; if (d < -7 || d > 5) return d;
  const crust = crustAt(L); if (crust < 0.6) d = holes(a, b, c, d, 0.35 + crust); return d + 0.16 * noise3(a * 1.3, b * 1.3, c * 1.3);
}
const crustAt = (l) => { const w = 0.05 * noise2(l[0] * 0.2 + l[2] * 0.13, l[1] * 0.2), top = smoothstep(0.76, 0.88, l[1] / BREAD.half[1] + w), side = smoothstep(0.86, 0.94, Math.abs(l[0]) / BREAD.half[0] + 0.5 * w), back = smoothstep(0.80, 0.92, l[2] / BREAD.half[2]); return Math.max(top, side, back); };
const nubHoles = bubbles(120, [1.6, 1.6, 1.6], 0.09, 0.36, 57);
const nubField = (x, y, z) => { const d = Math.hypot(x * 0.96, y * 1.08, z) - NR + 0.30 * noise3(x * 0.9 + 3, y * 0.9, z * 0.9) + 0.10 * noise3(x * 3, y * 3, z * 3); return d > 1 ? d : nubHoles(x, y, z, d, 0.10); };

function geo(f, min, max, cell, attr) {
  const m = meshSDF(f, min, max, cell, { lipschitz: 1.6 }), g = new THREE.BufferGeometry(), n = m.position.length / 3, a = new Float32Array(n * 2), P = m.position, Q = m.normal; for (let i = 0; i < n * 3; i += 3) if (!(Math.hypot(Q[i], Q[i + 1], Q[i + 2]) > 0.5)) { Q[i] = 0; Q[i + 1] = 1; Q[i + 2] = 0; } g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(Q, 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2)); g.setIndex(new THREE.BufferAttribute(m.index, 1));
  // cavity: how much solid lies in front of the surface; crust mask
  for (let i = 0; i < n; i++) { const j = i * 3, r = cell * 2.6; let o = 0; for (const k of [1, 2.2]) o += clamp(f(P[j] + Q[j] * r * k, P[j + 1] + Q[j + 1] * r * k, P[j + 2] + Q[j + 2] * r * k) / (r * k), 0, 1); a[i * 2] = 0.25 + 0.375 * o; a[i * 2 + 1] = attr ? attr(P[j], P[j + 1], P[j + 2]) : 0; }
  g.setAttribute('aInfo', new THREE.BufferAttribute(a, 2)); return g;
}
export function fragmentMaterial(T, big = false) {
  return litMaterial({ name: 'bread', uniforms: { tB: { value: T.crumb.map }, tBN: { value: T.crumb.nrm } }, vertexDecl: 'in vec2 aInfo; out vec2 vInfo; out vec3 vObj, vON;', vertex: 'vInfo = aInfo; vObj = position; vON = normal;', fragmentDecl: `in vec2 vInfo; in vec3 vObj, vON; uniform sampler2D tB, tBN;\n${TRIPLANAR_GLSL}`,
    fragment: `vec3 a, n, on = normalize(vON + 1e-4); float h, r, c; triplanar(tB, tBN, vObj, on, ${big ? '19.0' : '6.5'}, a, h, n, r, c); float k = sat(vInfo.y), w = fbm3(vObj.xz*0.55)*0.5 + 0.5; ${big ? 'float cd = length(uCamPos - vWorld); if(cd < 34.0){ vec3 a2, n2; float h2, r2, c2, q = 1.0 - smoothstep(16.0, 34.0, cd); triplanar(tB, tBN, vObj + 5.3, on, 6.0, a2, h2, n2, r2, c2); a = mix(a, sqrt(a*a2), q*0.8); n = mix(n, normalize(n + (n2 - on)*0.9), q); c *= mix(1.0, c2, q*0.8); }' : ''} float gl = dot(a, vec3(0.35, 0.5, 0.15)); s.albedo = mix(a, vec3(gl)*vec3(1.10, 1.0, 0.80), 0.30)*vec3(1.02, 0.94, 0.80); s.ao = vInfo.x*mix(0.55, 1.0, c); s.normal = normalize(Ng + (n - on)*mix(0.95, 0.35, k)); s.rough = mix(r, 0.42, k); s.spec = 0.04;
    if(k > 0.01){ vec3 q = mix(vec3(0.42, 0.185, 0.052), vec3(0.20, 0.072, 0.020), w)*(0.75 + 0.5*a.g); q = mix(q, vec3(0.85, 0.78, 0.66), 0.55*smoothstep(0.62, 0.85, vnoise(vObj.xz*0.35)*0.5 + 0.5)*(1.0 - h*0.6)); s.albedo = mix(s.albedo, q, k); s.clear = 0.12*k; }
    s.trans = vec3(0.30, 0.225, 0.135)*(1.0 - k)*vInfo.x*0.42; s.wrap = 0.22*(1.0 - k); s.spec = mix(0.022, 0.04, k); s.rough = max(s.rough, 0.62*(1.0 - k));` });
}
export const crumbMaterial = fragmentMaterial, breadMaterial = (T) => fragmentMaterial(T, true);
export const buildFragment = () => geo(nubField, [-2.3, -2.3, -2.3], [2.3, 2.3, 2.3], 0.075);
export function crumbVariants(cell = 0.16) { // five shapes, unit radius
  return [0, 1, 2, 3, 4].map((v) => { const h = bubbles(18 + v * 5, [0.9, 0.9, 0.9], 0.12, 0.42, 60 + v), R = rng(200 + v), sx = R.range(0.8, 1.3), sy = R.range(0.9, 1.5), f = (x, y, z) => { const d = Math.hypot(x * sx, y * sy, z) - 0.92 + 0.34 * noise3(x * 1.5 + v * 7, y * 1.5, z * 1.5) + 0.10 * noise3(x * 5, y * 5 + v, z * 5); return d > 0.8 ? d : h(x, y, z, d, 0.07); }; return geo(f, [-1.6, -1.6, -1.6], [1.6, 1.6, 1.6], cell); });
}

export function create(ctx) {
  const { T, journey, colony } = ctx, group = new THREE.Group(), small = fragmentMaterial(T), R = rng(4242); journey.initJourney(); const N = journey.nubPos;
  const add = (g, m) => { const x = new THREE.Mesh(g, m); x.castShadow = true; x.matrixAutoUpdate = false; group.add(x); return x; }, b = BREAD.half.map((h) => h + 8), r = Math.hypot(b[0], b[2]);
  add(geo(breadField, [BREAD.c[0] - r, -7, BREAD.c[2] - r], [BREAD.c[0] + r, BREAD.c[1] + b[1], BREAD.c[2] + r], 0.52, (x, y, z) => crustAt(toLocal(x, y, z, L))), fragmentMaterial(T, true));
  const nub = add(buildFragment(), small); nub.userData.dynamic = true; nub.matrix.makeTranslation(...N);
  // gluten strands that hold the knob; they stretch and snap as we pull
  const g = [0, 0, 0], e = 0.4; for (let k = 0; k < 3; k++) { const a = [...N], c = [...N]; a[k] += e; c[k] -= e; g[k] = breadField(...c) - breadField(...a); } const gl = Math.hypot(...g) || 1, d = Math.max(0.6, breadField(...N)), dir = new THREE.Vector3(...g).divideScalar(gl), strands = [], side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(side, dir); ctx.nubGap = d;
  const sg = new THREE.CylinderGeometry(1, 1.5, 1, 9, 8, true); sg.translate(0, 0.5, 0); { const p = sg.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = 0.42 + 2.3 * (y - 0.5) ** 2; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } sg.computeVertexNormals(); sg.setAttribute('aInfo', new THREE.BufferAttribute(new Float32Array(p.count * 2).map((_, i) => i % 2 ? 0 : 0.9), 2)); }
  for (let i = 0; i < 9; i++) { const a = i * 2.4, q = 0.9 * Math.sqrt(i / 9), m = add(sg, small); m.userData.o = side.clone().multiplyScalar(Math.cos(a) * q).addScaledVector(up, Math.sin(a) * q); m.userData.w = R.range(0.14, 0.34); m.userData.snap = R.range(0.35, 1); m.userData.dynamic = true; strands.push(m); }
  // crumbs: many small ones near the loaf, a few along the trail
  const V = [...crumbVariants(0.12), ...crumbVariants(0.27)], lists = V.map(() => []), p = [0, 0, 0], n = [0, 1, 0], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler();
  for (let i = 0, k = 0; k < 520 && i < 6000; i++) { const a = R() * 6.283, far = R(), q = 24 + 46 * far * far, x = BREAD.c[0] + Math.cos(a) * q * 1.1, z = BREAD.c[2] + Math.sin(a) * q, s = 0.22 + 2.6 * Math.pow(R(), 4.5) * (1 - 0.4 * far); if (pathClear(x, z) < s + 3.4 || trailDist(x, z) < s + 2.6) continue; p[0] = x; p[1] = height(x, z) + 0.4; p[2] = z; if (breadField(p[0], p[1] + s, p[2]) < s * 0.6) continue; project(p, p, n, 4); Q.setFromEuler(E.set(R() * 6, R() * 6, R() * 6)); M.compose(new THREE.Vector3(p[0] + n[0] * s * 0.55, p[1] + n[1] * s * 0.55, p[2] + n[2] * s * 0.55), Q, new THREE.Vector3(s, s, s)); lists[i % 5 + (s < 0.95 ? 5 : 0)].push(M.clone()); k++; }
  lists.forEach((l, i) => { if (!l.length) return; const m = new THREE.InstancedMesh(V[i], small, l.length); l.forEach((x, k) => m.setMatrixAt(k, x)); m.castShadow = true; m.frustumCulled = false; group.add(m); });
  // the big crumb
  const bh = bubbles(70, [4, 4, 4], 0.4, 1.7, 91), big = add(geo((x, y, z) => { const q = Math.hypot(x * 0.92, y * 1.12, z) - 3.9 + 1.0 * noise3(x * 0.33 + 2, y * 0.33, z * 0.33) + 0.3 * noise3(x, y, z); return q > 1.5 ? q : bh(x, y, z, q, 0.22); }, [-6, -6, -6], [6, 6, 6], 0.17), fragmentMaterial(T, false)), pose = { p: [0, 0, 0], f: [0, 0, 1], u: [0, 1, 0], r: [1, 0, 0] }, A = new THREE.Vector3(), B = new THREE.Vector3(), D = new THREE.Vector3(), up1 = new THREE.Vector3(0, 1, 0);
  big.userData.dynamic = true;
  function update(t, F) {
    nub.visible = t < EV.BREAD_GRAB; const at = t < EV.BREAD_GRAB ? A.set(...N) : A.set(...F.loadPos), pull = smoothstep(EV.BREAD_GRAB + 0.1, EV.BREAD_FREE, t);
    for (const m of strands) { const dead = t > EV.BREAD_GRAB + 0.15 + m.userData.snap * (EV.BREAD_FREE - EV.BREAD_GRAB - 0.15); B.set(...N).addScaledVector(dir, d + 0.7).add(m.userData.o); D.copy(at).addScaledVector(dir, 0.9).addScaledVector(m.userData.o, 0.8).sub(B); let l = D.length(); D.divideScalar(l); if (dead) l = 0.55 * Math.exp(-(t - EV.BREAD_GRAB) * 0.4) * m.userData.snap; Q.setFromUnitVectors(up1, D); const w = m.userData.w * (dead ? 0.8 : 1 - 0.55 * pull); m.matrix.compose(B, Q, D.set(w, l, w)); m.matrixWorldNeedsUpdate = true; m.visible = t < 60 && t > 25; }
    colony.crewPose(t, pose); big.visible = !!pose.visible; if (big.visible) { big.matrix.makeBasis(A.set(...pose.r), B.set(...pose.u), D.set(...pose.f).negate()).setPosition(pose.p[0] + pose.u[0] * 4.4, pose.p[1] + pose.u[1] * 4.4, pose.p[2] + pose.u[2] * 4.4); big.matrixWorldNeedsUpdate = true; }
  }
  return { group, update };
}
