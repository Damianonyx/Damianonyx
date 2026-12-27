import * as THREE from 'three';
import { clamp, lerp, smooth, pulse, rng, noise1, TAU, DEG } from './util.js';
import { SUN, insideHive } from './layout.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { U, lit, casts } from './shared.js';
import { pose } from './camera.js';

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();

/* ---------- soft round speck material (blended, camera-facing) ---------- */
function speckMaterial(opts = {}) {
  return lit({
    blend: true,
    side: THREE.DoubleSide,
    uniforms: { uPix: { value: 0.02 } },
    vertHead: /* glsl */`
      attribute float aSize;
      uniform float uPix;
      varying float vGlow;`,
    vert: /* glsl */`
      // camera-facing quad: expand in view space
      vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      float dist = length(cameraPosition - w.xyz);
      float px = uPix * dist * aSize;
      w.xyz += camRight * (position.x * px) + camUp * (position.y * px);
      vGlow = 0.0;`,
    fragHead: /* glsl */`
      varying float vGlow;`,
    frag: /* glsl */`
      vec2 q = vUv - 0.5;
      float d = length(q) * 2.0;
      float a = smooth(1.0, 0.2, d);
      s.alb = vec3(1.0, 0.95, 0.8);
      s.a = a * ${opts.alpha !== undefined ? opts.alpha : 0.5};
      s.emit = vec3(1.0, 0.9, 0.7) * a * ${opts.glow !== undefined ? opts.glow : 0.3};`,
  });
}

/* ---------- build motes ---------- */
export async function buildMotes(ctx) {
  const { breathe } = ctx;
  const group = new THREE.Group();
  const over = new THREE.Group();
  group.name = 'motes'; over.name = 'motesOver';

  const r = rng(4242);

  /* ----- indoor dust & wax motes: ~350 in corridor ----- */
  const indoorCount = 350;
  const indoorGeo = new THREE.PlaneGeometry(1, 1);
  const indoorMat = speckMaterial({ alpha: 0.35, glow: 0.5 });
  const indoorItems = [];
  for (let i = 0; i < indoorCount; i++) {
    // corridor between combs: x -2.6..2.6, y 40..90, z -21..21
    const x = r.range(-2.4, 2.4);
    const y = r.range(41, 89);
    const z = r.range(-20, 20);
    const size = r.range(0.002, 0.007);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    indoorItems.push({ m, seed: [r(), r(), r(), r()], size });
  }
  // bake aSize attribute
  const indoorMesh = makeSpeckMesh(indoorGeo, indoorMat, indoorItems);
  over.add(indoorMesh);

  /* ----- outdoor specks: ~700 in 160 cm box wrapped around camera ----- */
  const outCount = 700;
  const outGeo = new THREE.PlaneGeometry(1, 1);
  const outMat = speckMaterial({ alpha: 0.4, glow: 0.6 });
  const outItems = [];
  for (let i = 0; i < outCount; i++) {
    const x = r.range(-80, 80), y = r.range(-80, 80), z = r.range(-80, 80);
    const size = r.range(0.003, 0.01);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    outItems.push({ m, seed: [r(), r(), r(), r()], size });
  }
  const outMesh = makeSpeckMesh(outGeo, outMat, outItems);
  outMesh.frustumCulled = false;
  over.add(outMesh);

  /* ----- dandelion seeds: ~14 with parachutes, fine geometry ----- */
  const seedGroup = new THREE.Group();
  over.add(seedGroup);
  const seeds = [];
  const seedGeo = new Geo();
  // parachute: fine radial threads + stalk + seed body
  for (let i = 0; i < 14; i++) {
    const g = new Geo();
    // seed body: tiny ellipsoid
    g.ellipsoid(0, 0, 0, 0.03, 0.06, 0.03, 6, 4, [0.3, 0.25, 0.15, 1]);
    // stalk
    g.tube([new THREE.Vector3(0, 0.06, 0), new THREE.Vector3(0, 0.5, 0)], 0.008, 3, [0.5, 0.45, 0.3, 1]);
    // parachute: ~20 fine hairs from top
    for (let k = 0; k < 20; k++) {
      const a = k / 20 * TAU;
      const dir = new THREE.Vector3(Math.cos(a) * 0.3, 0.4, Math.sin(a) * 0.3);
      g.tube([new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(0, 0.5, 0).add(dir)], 0.003, 2, [0.8, 0.78, 0.7, 1]);
    }
    const mesh = new THREE.Mesh(g.build(), lit({
      side: THREE.DoubleSide,
      frag: `s.alb = vC.rgb; s.rough=0.7; s.trans=0.5; s.transCol=vec3(0.9,0.85,0.7); s.emit=vec3(0.1);`,
    }));
    mesh.frustumCulled = false;
    seedGroup.add(mesh);
    seeds.push({
      mesh,
      base: new THREE.Vector3(r.range(20, 120), r.range(20, 60), r.range(-400, -700)),
      phase: r.range(0, TAU),
      drift: new THREE.Vector3(r.range(-1, 1), r.range(-0.3, 0.3), r.range(-1, 1)).normalize(),
    });
  }

  /* ----- midge swarm over stream: ~40 tiny dancing specks ----- */
  const midgeCount = 40;
  const midgeGeo = new THREE.PlaneGeometry(1, 1);
  const midgeMat = speckMaterial({ alpha: 0.6, glow: 0.4 });
  const midgeItems = [];
  for (let i = 0; i < midgeCount; i++) {
    const x = r.range(-200, -60), y = r.range(0, 30), z = r.range(-1340, -1300);
    const size = r.range(0.004, 0.008);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    midgeItems.push({ m, seed: [r(), r(), r(), r()], size });
  }
  const midgeMesh = makeSpeckMesh(midgeGeo, midgeMat, midgeItems);
  over.add(midgeMesh);

  await breathe();

  /* ----- update: pure function of t ----- */
  const _p = new THREE.Vector3(), _sc = new THREE.Vector3(1, 1, 1), _qq = new THREE.Quaternion();
  const camPos = new THREE.Vector3();

  function update(t, camera, view) {
    // indoor motes: drift slowly, only visible inside hive
    const indoorVisible = (t < 8 || t > 38);
    indoorMesh.visible = indoorVisible;
    if (indoorVisible) {
      // drift: positions = base + sin drift
      for (let i = 0; i < indoorItems.length; i++) {
        const it = indoorItems[i];
        const s = it.seed;
        const dx = Math.sin(t * 0.3 + s[0] * TAU) * 0.5;
        const dy = Math.sin(t * 0.2 + s[1] * TAU) * 0.3;
        const dz = Math.cos(t * 0.25 + s[2] * TAU) * 0.5;
        _p.set(it.m.elements[12] + dx, it.m.elements[13] + dy, it.m.elements[14] + dz);
        _m.compose(_p, _qq, _sc);
        indoorMesh.setMatrixAt(i, _m);
      }
      indoorMesh.instanceMatrix.needsUpdate = true;
    }

    // outdoor specks: wrapped around camera in 160 cm box
    camPos.copy(view.pos);
    for (let i = 0; i < outItems.length; i++) {
      const it = outItems[i];
      const s = it.seed;
      // base world position (fixed)
      const bx = it.m.elements[12], by = it.m.elements[13], bz = it.m.elements[14];
      // drift
      const dx = Math.sin(t * 0.5 + s[0] * TAU) * 2;
      const dy = Math.sin(t * 0.4 + s[1] * TAU) * 1.5;
      const dz = Math.cos(t * 0.45 + s[2] * TAU) * 2;
      // wrap around camera
      let x = bx + dx, y = by + dy, z = bz + dz;
      x = camPos.x + ((((x - camPos.x) % 160) + 160 + 80) % 160) - 80;
      y = camPos.y + ((((y - camPos.y) % 160) + 160 + 80) % 160) - 80;
      z = camPos.z + ((((z - camPos.z) % 160) + 160 + 80) % 160) - 80;
      _p.set(x, y, z);
      _m.compose(_p, _qq, _sc);
      outMesh.setMatrixAt(i, _m);
    }
    outMesh.instanceMatrix.needsUpdate = true;

    // dandelion seeds: drift near outbound path t 9.5-13 and over flowers
    const seedVisible = (t > 9 && t < 14) || (t > 16 && t < 20);
    seedGroup.visible = seedVisible;
    if (seedVisible) {
      for (const s of seeds) {
        const tt = t * 0.5 + s.phase;
        _p.copy(s.base).addScaledVector(s.drift, tt * 3);
        _p.x += Math.sin(tt) * 2;
        _p.y += Math.sin(tt * 0.7) * 1.5;
        _p.z += Math.cos(tt * 0.8) * 2;
        s.mesh.position.copy(_p);
        s.mesh.rotation.set(tt * 0.3, tt * 0.5, tt * 0.2);
      }
    }

    // midges: dance over stream
    const midgeVisible = (t > 27 && t < 33);
    midgeMesh.visible = midgeVisible;
    if (midgeVisible) {
      for (let i = 0; i < midgeItems.length; i++) {
        const it = midgeItems[i];
        const s = it.seed;
        const bx = it.m.elements[12], by = it.m.elements[13], bz = it.m.elements[14];
        const dx = Math.sin(t * 3 + s[0] * TAU) * 1.5;
        const dy = Math.sin(t * 2.5 + s[1] * TAU) * 1.0;
        const dz = Math.cos(t * 2.8 + s[2] * TAU) * 1.5;
        _p.set(bx + dx, by + dy, bz + dz);
        _m.compose(_p, _qq, _sc);
        midgeMesh.setMatrixAt(i, _m);
      }
      midgeMesh.instanceMatrix.needsUpdate = true;
    }

    // update pixel size uniform for all speck materials
    const fov = view.fov * DEG;
    const pix = 2 * Math.tan(fov / 2) / 1080;
    indoorMat.uniforms.uPix.value = pix;
    outMat.uniforms.uPix.value = pix;
    midgeMat.uniforms.uPix.value = pix;
  }

  return { group, over, update };
}

/* ---------- helper: build instanced speck mesh with aSize attribute ---------- */
function makeSpeckMesh(geo, mat, items) {
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const sizes = new Float32Array(items.length);
  for (let i = 0; i < items.length; i++) {
    mesh.setMatrixAt(i, items[i].m);
    sizes[i] = items[i].size;
  }
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 1));
  return mesh;
}

