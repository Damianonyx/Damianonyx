// Assembles the set, lights and effects, and draws one frame.
import * as THREE from 'three';
import { lin } from './util.js';
import { U, bakeLightField } from './materials.js';
import { buildVillage, lamps, glows, bulbs, ground } from './village.js';
import { buildTree, TREE_H } from './props.js';
import { buildSky, buildSnow, buildBulbs, buildFireworks, Puffs, MOON } from './fx.js';
import { Post, NL } from './post.js';

export function buildWorld(renderer, w, h, fireworks) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 16 / 9, .08, 480);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false; renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const village = buildVillage(scene), tree = buildTree(scene);
  const lights = lamps.slice(); lights.push({ p: [0, 3, 0], c: [1, .55, .25], i: .5, r: 7 }); bakeLightField(lights);
  const sky = buildSky(scene), snow = buildSnow(scene), bulbMesh = buildBulbs(scene, bulbs), fw = buildFireworks(scene, fireworks);
  const smoke = new Puffs(scene, 900), spark = new Puffs(scene, 700, true);
  scene.add(new THREE.HemisphereLight(0x4a74e0, 0x2c3660, .46));
  const moon = new THREE.DirectionalLight(0x8fb2ff, 1.05); moon.castShadow = true; moon.shadow.mapSize.set(2048, 2048); moon.shadow.normalBias = .035; moon.shadow.bias = -.0004; moon.shadow.radius = 2.2; scene.add(moon, moon.target);
  // Small environment for reflections: night sky with a ring of warm lights.
  const env = new THREE.Scene(), eg = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: `varying vec3 d; void main(){ vec3 n=normalize(d); float y=n.y,a=atan(n.x,n.z); vec3 c=mix(vec3(.10,.14,.30),vec3(.02,.035,.12),smoothstep(0.,.8,y)); c=mix(c,vec3(.26,.24,.30),smoothstep(.02,-.25,y)); float g=pow(.5+.5*sin(a*9.),14.)*smoothstep(.16,.02,abs(y-.10)); c+=vec3(6.,3.2,1.2)*g; c+=vec3(3.,1.7,.8)*smoothstep(.93,.98,dot(n,normalize(vec3(.5,.6,.6)))); gl_FragColor=vec4(c,1.); }` })); env.add(eg);
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(env, .02).texture;
  const post = new Post(renderer, w, h), tmp = new THREE.Vector3();
  const moonDir = new THREE.Vector3(MOON.x, .62, MOON.z).normalize();

  // Per-instance culling: keep what the camera sees plus whatever can cast into the shadow map.
  const api = {}, herds = []; scene.updateMatrixWorld(true); scene.traverse(m => {
    if (!m.isInstancedMesh || m.count < 4) return; m.geometry.computeBoundingSphere(); const s = m.geometry.boundingSphere, all = m.instanceMatrix.array.slice(), n = m.count, b = new Float32Array(n * 4), M = new THREE.Matrix4(), c = new THREE.Vector3();
    for (let i = 0; i < n; i++) { M.fromArray(all, i * 16).premultiply(m.matrixWorld); c.copy(s.center).applyMatrix4(M); b.set([c.x, c.y, c.z, s.radius * M.getMaxScaleOnAxis()], i * 4); } m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); herds.push({ m, all, b, n });
  });
  const fr = new THREE.Frustum(), vp = new THREE.Matrix4(), lx = new THREE.Vector3(0, 1, 0).cross(moonDir).normalize(), ly = moonDir.clone().cross(lx);
  function cull([sx, sy, sz, ss]) {
    const P = fr.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)).planes;
    for (const { m, all, b, n } of herds) {
      const o = m.instanceMatrix.array; let k = 0;
      for (let i = 0; i < n; i++) {
        const x = b[i * 4], y = b[i * 4 + 1], z = b[i * 4 + 2], r = b[i * 4 + 3]; let on = true; if (!api.nocull) for (let q = 0; q < 6 && on; q++) { const p = P[q]; on = p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant > -r; }
        if (!on && m.castShadow) { const X = x - sx, Y = y - sy, Z = z - sz, e = ss + r; on = Math.abs(X * lx.x + Y * lx.y + Z * lx.z) < e && Math.abs(X * ly.x + Y * ly.y + Z * ly.z) < e; }
        if (on) { for (let j = 0; j < 16; j++) o[k * 16 + j] = all[i * 16 + j]; k++; }
      }
      m.count = k; m.visible = k > 0; m.instanceMatrix.needsUpdate = true;
    }
  }
  function draw(S) { // S: { cam, look, fov, focus, aperture, shadow:[x,z,size], key, keyPos, glows, fade, exposure, tree }
    camera.position.set(...S.cam); camera.up.set(Math.sin(S.roll || 0), Math.cos(S.roll || 0), 0); camera.lookAt(...S.look); camera.fov = S.fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    const [sx, sy, sz, ss] = S.shadow; moon.target.position.set(sx, sy, sz); moon.position.set(sx, sy, sz).addScaledVector(moonDir, 60); const c = moon.shadow.camera; if (c.right !== ss) { c.left = c.bottom = -ss; c.right = c.top = ss; c.near = 5; c.far = 130; c.updateProjectionMatrix(); }
    cull(S.shadow); U.uTree.value = S.tree ?? 1; U.uKey.value.setRGB(...(S.key || [0, 0, 0])); if (S.keyPos) U.uKeyPos.value.set(...S.keyPos);
    // Strongest halos for this view; the last few fade so nothing pops.
    const list = []; for (const g of glows) { const d = tmp.set(...g.p).distanceTo(camera.position); list.push([d < 3 ? d * .7 : d, g]); } list.sort((a, b) => a[0] - b[0]);
    const extra = S.glows || [], room = NL - extra.length, cut = list[Math.min(room, list.length - 1)][0]; let n = 0;
    for (const g of extra) { post.L.uLP.value[n].set(...g.p); post.L.uLC.value[n++].set(...g.c).multiplyScalar(g.i); }
    for (let i = 0; i < room; i++) { const [d, g] = list[i] || [1e9, list[0][1]]; const k = Math.min(1, Math.max(0, (cut - d) / (cut * .22))) * Math.min(1, d / 1.2); post.L.uLP.value[n].set(...g.p); post.L.uLC.value[n++].set(...g.c).multiplyScalar(g.i * k); }
    for (const s of snow) { s.material.uniforms.uH.value = post.h; s.material.uniforms.uFocus.value = S.aperture ? S.focus : 9; } post.mVol.uniforms.uHaze.value = S.haze ?? 1;
    sky.material.uniforms.uStars.value = S.stars ?? 1; post.render(scene, camera, S);
  }
  return Object.assign(api, { scene, camera, draw, village, tree, fw, smoke, spark, post, ground, bulbs, renderer });
}
export { TREE_H, lin, ground };
