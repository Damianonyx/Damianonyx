// One shot of the film: decodes its motion, places every part, lamp, puff and the camera at a given frame.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { material } from './materials.js';
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), bundles = new Map();
export const LAMPS = { spot: 3, point: 6 };

// ---------------------------------------------------------------- meshes
function flatten(mesh) {                                   // compressed attributes -> plain Z-up geometry in Blender units
  mesh.updateWorldMatrix(true, false); const g = mesh.geometry, p = g.attributes.position, n = g.attributes.normal, N = p.count, P = new Float32Array(N * 3), Q = new Int8Array(N * 4), v = new THREE.Vector3(), o = new THREE.BufferGeometry();
  for (let i = 0; i < N; i++) { v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld); P[i * 3] = v.x; P[i * 3 + 1] = -v.z; P[i * 3 + 2] = v.y; Q[i * 4] = n.getX(i) * 127; Q[i * 4 + 1] = -n.getZ(i) * 127; Q[i * 4 + 2] = n.getY(i) * 127; }
  const c = g.attributes.color, C = new Uint8Array(N * 4); for (let i = 0; i < N; i++) { C[i * 4] = c.getX(i) * 255; C[i * 4 + 1] = c.getY(i) * 255; C[i * 4 + 2] = c.getZ(i) * 255; C[i * 4 + 3] = c.itemSize > 3 ? c.getW(i) * 255 : 255; }
  o.setAttribute('position', new THREE.BufferAttribute(P, 3)); o.setAttribute('normal', new THREE.BufferAttribute(Q, 4, true)); o.setAttribute('aCol', new THREE.BufferAttribute(C, 4, true)); if (g.attributes.uv) o.setAttribute('uv0', g.attributes.uv); else if (/^(wing|grass|leafdry|leafgreen)/.test(mesh.material.name)) o.setAttribute('uv0', new THREE.BufferAttribute(new Float32Array(N * 2), 2));
  o.setIndex(g.index); o.computeBoundingSphere(); g.dispose(); return { geo: o, mat: mesh.material.name };
}
export function bundle(base, name) {                       // asset id -> [{geo, mat}]
  if (!bundles.has(name)) bundles.set(name, loader.loadAsync(`${base}/models/${name}.glb`).then(g => { const out = {}; g.scene.updateMatrixWorld(true); g.scene.traverse(o => { if (!o.isMesh) return; let k = o; while (k && !/-[0-9a-f]{8}$/.test(k.name)) k = k.parent; (out[k.name] ||= []).push(flatten(o)); }); return out; }));
  return bundles.get(name);
}
export function release(keep) { for (const [k, p] of bundles) if (!keep.has(k)) { bundles.delete(k); p.then(b => Object.values(b).flat().forEach(m => m.geo.dispose())); } }

// ---------------------------------------------------------------- motion
async function unzip(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); }
function track(B, at, frames, width, signed) {             // byte planes + deltas -> 16-bit samples
  const n = frames * width, b = new Uint8Array(B, at, n * 2), o = signed ? new Int16Array(n) : new Uint16Array(n); for (let i = 0; i < n; i++) o[i] = b[i] | b[n + i] << 8; for (let i = width; i < n; i++) o[i] = o[i] + o[i - width]; return o;
}
const CLIP = { run: 20, fight: 20, fly: 6 };
class Group {
  constructor(d, B, base, assets, root) {
    this.d = d; const F = d.f.length, N = this.n = d.n; this.F = F; this.pos = track(B, base + d.pos[0], d.pos[1], N * 3, false); this.rot = track(B, base + d.rot[0], d.rot[1], N * 4, true); this.scl = track(B, base + d.scl[0], d.scl[1], N * 3, false); this.idx = new Uint8Array(B, base + d.idx[0], d.idx[1] * N); const tint = new Uint8Array(B, base + d.tint, N * 4); this.tint = tint;
    this.dyn = d.idx[1] > 1; const cap = new Uint32Array(d.mesh.length), c = new Uint32Array(d.mesh.length); for (let f = 0; f < d.idx[1]; f++) { c.fill(0); for (let i = 0; i < N; i++) { const k = this.idx[f * N + i]; if (k < 255) c[k]++; } for (let k = 0; k < c.length; k++) cap[k] = Math.max(cap[k], c[k]); }
    this.clip = this.dyn && d.mesh.length > 20 ? d.mesh.map(m => { const q = m.match(/_(run|fight|die|fly)_(\d+)-/); return q && CLIP[q[1]] ? [CLIP[q[1]], +q[2]] : null; }) : null; if (this.clip) cap.forEach((v, k) => { cap[k] = Math.min(N, Math.ceil(Math.max(v, 4) * 2.5)); });
    this.slots = d.mesh.map((m, k) => { if (!cap[k]) return null; const L = assets[m]; if (!L) { console.warn('missing', m); return null; } const mat = new THREE.InstancedBufferAttribute(new Float32Array(cap[k] * 16), 16).setUsage(THREE.DynamicDrawUsage), ti = new THREE.InstancedBufferAttribute(new Uint8Array(cap[k] * 4), 4, true).setUsage(THREE.DynamicDrawUsage);
      const ms = L.map(({ geo, mat: mn }) => { const g = new THREE.BufferGeometry(); for (const a in geo.attributes) g.setAttribute(a, geo.attributes[a]); g.setIndex(geo.index); g.setAttribute('iTint', ti); const im = new THREE.InstancedMesh(g, material(mn), 1); im.instanceMatrix = mat; im.count = 0; im.frustumCulled = false; im.castShadow = mn !== 'wing' && mn !== 'glow' && mn !== 'lamp'; im.receiveShadow = true; im.matrixAutoUpdate = false; root.add(im); return im; }); return { ms, mat, ti, n: 0, cap: cap[k], last: -1 }; });
  }
  update(f) {
    const { d, n: N, F } = this, fr = d.f; let a = this.a || 0; if (fr[a] > f) a = 0; while (a < F - 2 && fr[a + 1] <= f) a++; this.a = a; const b = Math.min(a + 1, F - 1), u = b > a ? Math.min(1, Math.max(0, (f - fr[a]) / (fr[b] - fr[a]))) : 0, near = u < .5 ? a : b;
    const [px, py, pz] = d.lo, sx = d.sp[0] / 65535, sy = d.sp[1] / 65535, sz = d.sp[2] / 65535, pa = d.pos[1] > 1 ? a * N * 3 : 0, pb = d.pos[1] > 1 ? b * N * 3 : 0, ra = d.rot[1] > 1 ? a * N * 4 : 0, rb = d.rot[1] > 1 ? b * N * 4 : 0, ca = d.scl[1] > 1 ? a * N * 3 : 0, cb = d.scl[1] > 1 ? b * N * 3 : 0, sk = d.sk / 65535, P = this.pos, R = this.rot, S = this.scl, ia = this.dyn ? near * N : 0, i0 = a * N, i1 = b * N;
    for (const s of this.slots) if (s) s.n = 0;
    for (let i = 0; i < N; i++) {
      let k = this.idx[ia + i]; if (k === 255) continue;
      if (this.clip) { const ka = this.idx[i0 + i], kb = this.idx[i1 + i]; if (ka < 255 && kb < 255) { const A = this.clip[ka], B = this.clip[kb]; if (A && B && A[0] === B[0] && ka - A[1] === kb - B[1] && A[0] === 20) { let e = B[1] - A[1]; if (e < -5) e += 20; if (e > 12) e -= 20; k = ka - A[1] + (((A[1] + Math.round(e * u)) % 20) + 20) % 20; } } }
      const s = this.slots[k]; if (!s || s.n >= s.cap) continue; const j = i * 3, q = i * 4, o = s.n * 16, M = s.mat.array;
      const x = px + (P[pa + j] + (P[pb + j] - P[pa + j]) * u) * sx, y = py + (P[pa + j + 1] + (P[pb + j + 1] - P[pa + j + 1]) * u) * sy, z = pz + (P[pa + j + 2] + (P[pb + j + 2] - P[pa + j + 2]) * u) * sz;
      let w0 = R[ra + q], x0 = R[ra + q + 1], y0 = R[ra + q + 2], z0 = R[ra + q + 3], w1 = R[rb + q], x1 = R[rb + q + 1], y1 = R[rb + q + 2], z1 = R[rb + q + 3]; if (w0 * w1 + x0 * x1 + y0 * y1 + z0 * z1 < 0) { w1 = -w1; x1 = -x1; y1 = -y1; z1 = -z1; }
      w0 += (w1 - w0) * u; x0 += (x1 - x0) * u; y0 += (y1 - y0) * u; z0 += (z1 - z0) * u; const l = 1 / (Math.hypot(w0, x0, y0, z0) || 1); w0 *= l; x0 *= l; y0 *= l; z0 *= l;
      const a1 = (S[ca + j] + (S[cb + j] - S[ca + j]) * u) * sk, a2 = (S[ca + j + 1] + (S[cb + j + 1] - S[ca + j + 1]) * u) * sk, a3 = (S[ca + j + 2] + (S[cb + j + 2] - S[ca + j + 2]) * u) * sk;
      M[o] = (1 - 2 * (y0 * y0 + z0 * z0)) * a1; M[o + 1] = 2 * (x0 * y0 + z0 * w0) * a1; M[o + 2] = 2 * (x0 * z0 - y0 * w0) * a1; M[o + 3] = 0; M[o + 4] = 2 * (x0 * y0 - z0 * w0) * a2; M[o + 5] = (1 - 2 * (x0 * x0 + z0 * z0)) * a2; M[o + 6] = 2 * (y0 * z0 + x0 * w0) * a2; M[o + 7] = 0; M[o + 8] = 2 * (x0 * z0 + y0 * w0) * a3; M[o + 9] = 2 * (y0 * z0 - x0 * w0) * a3; M[o + 10] = (1 - 2 * (x0 * x0 + y0 * y0)) * a3; M[o + 11] = 0; M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1;
      const T = s.ti.array, r = s.n * 4; T[r] = this.tint[q]; T[r + 1] = this.tint[q + 1]; T[r + 2] = this.tint[q + 2]; T[r + 3] = this.tint[q + 3]; s.n++;
    }
    for (const s of this.slots) if (s) { for (const m of s.ms) m.count = s.n; if (s.n) { s.mat.clearUpdateRanges(); s.mat.addUpdateRange(0, s.n * 16); s.mat.needsUpdate = true; if (this.dyn || s.last !== s.n) { s.ti.needsUpdate = true; s.last = s.n; } } }
  }
  dispose() { for (const s of this.slots) if (s) for (const m of s.ms) { m.geometry.dispose(); m.dispose(); } }
}
const half = x => { const s = x >> 15, e = x >> 10 & 31, m = x & 1023, v = e ? e === 31 ? 65504 : 2 ** (e - 15) * (1 + m / 1024) : m * 2 ** -24; return s ? -v : v; };

// ---------------------------------------------------------------- the shot
export async function loadShot(base, info) {
  const B0 = await unzip(`${base}/motion/${info.id}.bin`), hl = new DataView(B0).getUint32(0, true), H = JSON.parse(new TextDecoder().decode(new Uint8Array(B0, 4, hl))), at = 4 + hl;
  const assets = Object.assign({}, ...await Promise.all(H.models.map(m => bundle(base, m)))); return new Shot(H, B0, at, assets);
}
export class Shot {
  constructor(H, B, at, assets) {
    this.H = H; this.root = new THREE.Group(); this.root.matrixAutoUpdate = false; this.cam = new Float32Array(B, at + H.cam, H.T * 10); this.sets = [];
    for (const s of H.sets) for (const { geo, mat } of assets[s.a] || []) { const m = new THREE.Mesh(geo, material(mat)); m.castShadow = !/^(ground|lawn|farTrunks|farBush)/.test(s.a) && mat !== 'lamp'; m.receiveShadow = true; m.matrixAutoUpdate = false; if (s.m) m.matrix.set(...s.m.flat()); m.renderOrder = -1; this.root.add(m); this.sets.push([m, s.vis]); }
    this.groups = H.ins.map(d => new Group(d, B, at, assets, this.root)); this.lights = H.lights.map(l => ({ ...l, tr: new Float32Array(B, at + l.at, l.n * 8) }));
    this.puffs = H.dust.map(d => { const h = new Uint16Array(B, at + d.at, d.n * 16), a = new Float32Array(h.length); for (let i = 0; i < h.length; i++) a[i] = half(h[i]); return puffs(a, d); });
  }
  camera(f, cam) {                                         // f may be fractional
    const T = this.H.T, a = Math.max(0, Math.min(T - 1, Math.floor(f))), b = Math.min(T - 1, a + 1), u = Math.min(1, Math.max(0, f - a)), c = this.cam, i = a * 10, j = b * 10, g = k => c[i + k] + (c[j + k] - c[i + k]) * u;
    cam.position.set(g(0), g(1), g(2)); let s = c[i + 3] * c[j + 3] + c[i + 4] * c[j + 4] + c[i + 5] * c[j + 5] + c[i + 6] * c[j + 6] < 0 ? -1 : 1; const q = k => c[i + k] + (s * c[j + k] - c[i + k]) * u; cam.quaternion.set(q(4), q(5), q(6), q(3)).normalize(); this.lens = g(7); this.focus = g(8); this.time = g(9);
    cam.fov = 2 * Math.atan(18 / this.lens * 9 / 16) * 180 / Math.PI; cam.updateProjectionMatrix();
  }
  update(f, rig) {
    for (const g of this.groups) g.update(f); const k = Math.min(Math.floor(f / 2), 1e4); for (const [m, v] of this.sets) if (v) m.visible = v[Math.min(k, v.length - 1)] === '1'; for (const p of this.puffs) p.material.uniforms.t.value = this.time;
    rig.apply(this, f);
  }
  lamp(l, f) { const u = Math.min(l.n - 1, f / 6), a = Math.floor(u), b = Math.min(l.n - 1, a + 1), w = u - a, t = l.tr; return Array.from({ length: 8 }, (_, k) => t[a * 8 + k] + (t[b * 8 + k] - t[a * 8 + k]) * w); }
  world(f) { const w = this.H.world, u = Math.min(w.length - 1, f / 6), a = Math.floor(u), b = Math.min(w.length - 1, a + 1); return w[a] + (w[b] - w[a]) * (u - a); }
  dispose() { this.groups.forEach(g => g.dispose()); this.puffs.forEach(p => { p.geometry.dispose(); p.material.dispose(); }); }
}

// ---------------------------------------------------------------- dust, simulated on the graphics card
let quad; export const smoke = { value: null }, depthU = { depth: { value: null }, inv: { value: new THREE.Vector4() } };
function puffs(a, d) {
  quad ||= new THREE.PlaneGeometry(2, 2); const g = new THREE.InstancedBufferGeometry(), b = new THREE.InstancedInterleavedBuffer(a, 16); g.setIndex(quad.index); g.setAttribute('position', quad.attributes.position); g.instanceCount = d.n; ['a', 'b', 'c', 'd'].forEach((k, i) => g.setAttribute('p' + k, new THREE.InterleavedBufferAttribute(b, 4, i * 4)));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { t: { value: 0 }, light: { value: new THREE.Vector3(...d.light) }, wind: { value: new THREE.Vector3(...d.wind) }, smoke, ...depthU },
    vertexShader: `attribute vec4 pa,pb,pc,pd; uniform float t; uniform vec3 wind; varying vec2 vU; varying vec4 vC; varying float vZ, vR; varying vec4 vP;
void main(){ float a = t-pa.x, u = a/pc.x; if(u <= 0. || u >= 1.){ gl_Position = vec4(2.,2.,2.,1.); return; } float dr = (1.-exp(-2.2*a))/2.2; vec3 p = pa.yzw+pb.xyz*dr+wind*a; float R = pb.w*(.45+1.5*pow(u,.55)), al = pd.x*min(u*9.,1.)*pow(1.-u,1.4);
vec4 mv = modelViewMatrix*vec4(p,1.); float an = pd.z+pd.w*a, cs = cos(an), sn = sin(an); mv.xy += mat2(cs,sn,-sn,cs)*position.xy*R; gl_Position = projectionMatrix*mv; vP = gl_Position; vZ = -mv.z; vR = R; float k = floor(pd.y+.5); vU = (position.xy*.49+.5+vec2(mod(k,4.),floor(k/4.)))/vec2(4.,2.); vC = vec4(pc.yzw, al*clamp((vZ-.3)/1.2,0.,1.)); }`,
    fragmentShader: `uniform sampler2D smoke, depth; uniform vec4 inv; uniform vec3 light; varying vec2 vU; varying vec4 vC, vP; varying float vZ, vR; void main(){ float z = texture2D(depth, vP.xy/vP.w*.5+.5).r; float d = inv.x/(inv.y-z*inv.z); float s = clamp((d-vZ)/vR+.35, 0., 1.), a = texture2D(smoke, vU).r*vC.a*s; if(a < .002) discard; gl_FragColor = vec4(vC.rgb*light*a, a); }` }));
  m.frustumCulled = false; return m;
}
