// Four seraph wings: some 700 individually placed feathers on a folding arm.
import * as THREE from '../vendor/three.module.min.js';
import { featherTextures } from './textures.js';
import { U } from './shared.js';
import { rng, lerp, clamp, smoother, smooth, DEG } from './util.js';
import { CUE } from './timeline.js';

/** Unit feather: quill at the origin, tip at +y, cambered and gently bowed. */
function featherGeometry() {
  const nu = 6, nv = 18;
  const p = [], uv = [], ix = [];
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * 2 - 1;
      p.push(u * 0.5 + 0.16 * v * v, v, -0.13 * u * u * Math.sin(Math.PI * Math.min(1, v * 1.1)) + 0.10 * Math.sin(v * Math.PI) - 0.10 * v * v);
      uv.push(i / nu, v);
      if (i < nu && j < nv) {
        const a = j * (nu + 1) + i;
        ix.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

// Feather tracts, back to front. s runs from shoulder (0) to wing tip (1).
const TRACTS = [
  { n: 30, len: (s) => 2.5 + 1.2 * Math.sin(s * 2.2) + 3.5 * Math.pow(s, 1.9) - 1.3 * smooth(0.9, 1, s), wid: 0.86, z: 0.0, in: 0, gold: 0.36, seed: 1 },
  { n: 32, len: (s) => 1.75 + 0.5 * Math.sin(s * 2.4) + 1.5 * s * s - 0.5 * smooth(0.9, 1, s), wid: 0.72, z: 0.12, in: 0.02, gold: 0.26, seed: 2 },
  { n: 34, len: (s) => 1.1 + 0.25 * Math.sin(s * 2.6) + 0.65 * s * s, wid: 0.58, z: 0.21, in: 0.05, gold: 0.22, seed: 3 },
  { n: 36, len: () => 0.74, wid: 0.44, z: 0.29, in: 0.1, gold: 0.5, seed: 4 },
  { n: 40, len: () => 0.46, wid: 0.32, z: 0.35, in: 0.17, gold: 1.1, seed: 5 },
];

export function buildWings() {
  const group = new THREE.Group();
  const { map, normal } = featherTextures();
  const total = TRACTS.reduce((a, t) => a + t.n, 0);
  const COUNT = total * 4;

  const mat = new THREE.MeshPhysicalMaterial({
    map, normalMap: normal, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.62, metalness: 0, side: THREE.DoubleSide,
    alphaTest: 0.5, alphaToCoverage: true, sheen: 0.2, sheenRoughness: 0.4, sheenColor: new THREE.Color(0.9, 0.92, 1), envMapIntensity: 0.58,
  });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTime = U.uTime;
    s.uniforms.uNoise = U.uNoise;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aF; varying vec4 vF; uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vF = aF;
        { // each vane flexes on its own phase
          float fl = sin(uTime*2.1 + aF.y*6.28 + aF.z*4.)*.035 + sin(uTime*3.7 + aF.y*17.)*.012;
          transformed.z += fl*position.y*position.y; }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vF; uniform sampler2D uNoise; float gGold;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        { float v = vMapUv.y, au = abs(vMapUv.x-.5)*2.;
          float shaftMask = 1.-smoothstep(.035,.055, au*(1.+v*3.));
          // gilding: the tip, the rim of the vane and the shaft
          float n = texture2D(uNoise, vMapUv*vec2(.35,1.2)+vF.y).r;
          float tip = smoothstep(1.-vF.x*.62, 1.-vF.x*.62+.22, v + (n-.5)*.24 + au*.06);
          float rimg = smoothstep(.80,.93, au/(.98*pow(max(.02,1.-pow(max(0.,(v-.55)/.45),2.6)),.55)) )*smoothstep(.35,.7,v);
          gGold = clamp(max(tip, max(shaftMask*.95, rimg*.0)), 0., 1.);
          vec3 white = mix(vec3(.80,.79,.77), vec3(.93,.92,.90), v);
          white *= mix(.30, 1., smoothstep(.0,.5,v)) * mix(1., .80, smoothstep(.45,.95,au)*step(.5,vMapUv.x));     // shade where feathers overlap
          diffuseColor.rgb *= mix(white, vec3(1.,.67,.28)*1.06, gGold); }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .42, gGold);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = gGold*.82;')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        // light through the vane
        totalEmissiveRadiance += (1.-gGold)*diffuseColor.rgb*vec3(.080,.070,.058)*smoothstep(.15,1.,vMapUv.y) + gGold*vec3(.20,.095,.022);`);
  };

  const mesh = new THREE.InstancedMesh(featherGeometry(), mat, COUNT);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5, side: THREE.DoubleSide });
  const aF = new Float32Array(COUNT * 4);
  group.add(mesh);

  const wings = [
    { side: 1, x: 2.6, y: 0.9, z: -2.7, scale: 1.16, turn: 24, sweep: -0.22, delay: 0.0 },
    { side: -1, x: -2.6, y: 0.9, z: -2.7, scale: 1.16, turn: 24, sweep: -0.22, delay: 0.09 },
    { side: 1, x: 2.4, y: -1.0, z: -3.5, scale: 0.98, turn: -36, sweep: -0.05, delay: 0.42 },
    { side: -1, x: -2.4, y: -1.0, z: -3.5, scale: 0.98, turn: -36, sweep: -0.05, delay: 0.51 },
  ];

  const feathers = [];
  wings.forEach((w, wi) => {
    TRACTS.forEach((t, ti) => {
      const r = rng(t.seed * 977 + (wi >> 1) * 31);
      for (let i = 0; i < t.n; i++) {
        const s = i / (t.n - 1);
        const k = feathers.length;
        const gold = t.gold * (ti === 0 ? lerp(0.6, 1.25, s) : 1) * r.range(0.75, 1.3);
        aF.set([clamp(gold, 0, 1.3), r(), s, ti], k * 4);
        feathers.push({ w, ti, t, s, len: t.len(s) * r.range(0.965, 1.035), wid: t.wid * r.range(0.93, 1.07), ja: r.range(-1, 1) * (ti === 0 ? 1.4 : 3.2) * DEG, jz: r.range(-0.012, 0.012) });
      }
    });
  });
  mesh.geometry.setAttribute('aF', new THREE.InstancedBufferAttribute(aF, 4));

  /* ---- arm ---- */
  const arm = (f, flap) => {
    // joint angles in degrees, folded -> spread
    const a0 = lerp(118, 44, f) + flap * 9;
    const a1 = lerp(-72, 11, f) + flap * 5;
    const a2 = lerp(-86, -9, f) - flap * 7;
    const L = [2.7, 3.5, 2.7];
    const pts = [[0, 0]];
    [a0, a1, a2].forEach((a, i) => pts.push([pts[i][0] + Math.cos(a * DEG) * L[i], pts[i][1] + Math.sin(a * DEG) * L[i]]));
    return pts;
  };
  const onArm = (pts, s) => {
    // rounded walk along the three bones
    const x = clamp(s) * 3 * 0.9999, i = Math.floor(x), u = x - i;
    const g = (j) => pts[clamp(j, 0, 3)];
    const p0 = i > 0 ? g(i - 1) : [2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]];
    const p3 = i < 2 ? g(i + 2) : [2 * pts[3][0] - pts[2][0], 2 * pts[3][1] - pts[2][1]];
    const p1 = g(i), p2 = g(i + 1);
    const c = (a, b, d, e) => 0.5 * (2 * b + (d - a) * u + (2 * a - 5 * b + 4 * d - e) * u * u + (3 * b - a - 3 * d + e) * u ** 3);
    return [c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])];
  };

  const M = new THREE.Matrix4(), W = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler();
  const xf = wings.map(() => new THREE.Matrix4());

  function update(t) {
    group.visible = t > CUE.wings - 0.05 && t < 17.3; // gone once the eye fills the frame
    if (!group.visible) return;
    const state = wings.map((w, i) => {
      const a = CUE.wings + w.delay;
      const f = smoother(a + 0.25, a + CUE.wingsDur, t);
      const over = 0.055 * Math.sin(clamp((t - a - 2.2) / 1.6) * Math.PI) ;
      const beat = Math.sin((t - a - 2.6) * 1.75 - (i > 1 ? 0.7 : 0)) * smooth(a + 2.4, a + 3.8, t);
      const grow = smoother(a, a + 1.5, t);
      const flap = beat * 0.55 - 1.5 * Math.sin(Math.PI * clamp(f));
      P.set(w.x * lerp(0.4, 1, grow), w.y, w.z);
      E.set(0, w.side * (w.sweep - 0.10 * beat - 0.75 * (1 - f)), w.side * (w.turn * f + beat * 2.2) * DEG);
      Q.setFromEuler(E);
      const s = w.scale * lerp(0.12, 1, grow);
      S.set(s * w.side, s, s);
      xf[i].compose(P, Q, S);
      return { f: clamp(f + over, 0, 1.06), pts: arm(clamp(f + over, 0, 1.06), flap), flap };
    });
    feathers.forEach((q, k) => {
      const wi = wings.indexOf(q.w), st = state[wi];
      // outer feathers lag the arm, so the fan opens from the shoulder outwards
      const f = smoother(0.0, 1.0, clamp(st.f * 1.5 - q.s * 0.5));
      const [x, y] = onArm(st.pts, q.s);
      const open = lerp(-104, -84, smooth(0, 0.45, q.s)) + 66 * Math.pow(smooth(0.35, 1.0, q.s), 1.15) + 34 * Math.pow(smooth(0.72, 1, q.s), 1.6);
      const folded = -96 + 10 * q.s;
      const cover = q.ti * 2.2 * (1 - q.s);
      const a = lerp(folded, open + cover, f) * DEG + q.ja + st.flap * 1.6 * DEG * q.s;
      const inward = q.t.in;
      P.set(x + Math.cos(a) * inward, y + Math.sin(a) * inward, q.t.z + q.jz + q.s * 0.10 * (1 - q.ti * 0.1) + 0.0016 * k % 0.02);
      // tilt each vane so it overlaps its neighbour like a slate
      E.set(0.05 + 0.05 * q.ti, 0.20, a - Math.PI / 2, 'ZXY');
      Q.setFromEuler(E);
      S.set(q.wid * lerp(0.7, 1, f), q.len, q.wid * 1.25 + q.len * 0.18);
      M.compose(P, Q, S);
      mesh.setMatrixAt(k, W.multiplyMatrices(xf[wi], M));
    });
    mesh.instanceMatrix.needsUpdate = true;
  }

  return { group, update };
}
