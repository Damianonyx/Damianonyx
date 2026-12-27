import * as THREE from 'three';
import { clamp, lerp, smooth, pulse, rng, noise1, TAU, DEG } from './util.js';
import { DRIP, SUN, groundY, streamDist, streamS } from './layout.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { U, lit, casts } from './shared.js';
import { pose } from './camera.js';
import { DROPLET } from './droplet.js';
import { buildWillow } from './willow.js';

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/* ---------- drop material: a ball lens, trembling as it falls ---------- */
function dropMaterial() {
  return lit({
    fragHead: DROPLET,
    frag: /* glsl */`
      s.alb = vec3(0.0); s.spec = 0.0; s.rough = 0.4;
      s.emit = droplet(normalize(vN), V);`,
  });
}

/* ---------- splash material: blended rings ---------- */
function splashMaterial() {
  return lit({
    blend: true,
    side: THREE.DoubleSide,
    frag: /* glsl */`
      float r = length(vUv - 0.5) * 2.0;
      float ring = smooth(0.05,0.0,abs(r - vC.x)) * vC.y;
      s.alb = vec3(0.7,0.8,0.9);
      s.a = ring * 0.6;
      s.emit = vec3(0.3,0.35,0.4) * ring;`,
  });
}

/* ---------- build drops ---------- */
export async function buildDrops(ctx) {
  const { breathe } = ctx;
  const group = new THREE.Group();
  const over = new THREE.Group();
  group.name = 'drops'; over.name = 'dropsOver';

  const r = rng(777);

  /* ----- mossy willow limb ----- */
  const limb = buildWillow();
  group.add(limb.group);
  await breathe();

  /* ----- falling drops: closed-form periodic fall ----- */
  // columns: each has start xz, start y, period, phase, radius
  // gravity 230 cm/s^2, from y~85 to y=-5 => 90 cm, t=sqrt(2*90/230)=0.885 s
  const G = 230;
  const yTop = 88, yBot = -5;
  const fallT = Math.sqrt(2 * (yTop - yBot) / G); // ~0.9 s
  const columns = [];
  // visible region along path t 29.9-31.1: x -100..-245, z -1328..-1330
  // place columns so no drop comes nearer than 2.6 cm to camera path
  const camPath = [];
  for (let t = 29.5; t <= 31.5; t += 0.05) camPath.push({ t, p: pose(t).pos });

  let attempts = 0;
  while (columns.length < 1500 && attempts < 9000) {
    attempts++;
    const x = r.range(-260, -90);
    const z = camPath[Math.floor(clamp((-90 - x) / 170) * (camPath.length - 1))].p.z + r.gauss() * 10;
    const period = fallT * r.range(1.0, 2.5);
    const phase = r.range(0, period);
    const rad = 0.13 + 0.27 * Math.pow(r(), 2.2);
    // check clearance: for each camera sample, compute drop position at that time
    let ok = true;
    let nearCount = 0;
    for (const cp of camPath) {
      const tt = (cp.t - phase) / period;
      if (tt < 0 || tt > 1) continue;
      const y = yTop - 0.5 * G * Math.pow(tt * period, 2);
      if (y < yBot) continue;
      const dx = x - cp.p.x, dy = y - cp.p.y, dz = z - cp.p.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1.9 + rad) { ok = false; break; }
      if (d < 7) nearCount++;
    }
    if (!ok) continue;
    columns.push({ x, z, period, phase, rad, near: nearCount });
  }
  // ensure at least 8 close passes: nudge some columns
  let close = columns.filter(c => c.near > 0).length;
  for (let i = 0; i < columns.length && close < 8; i++) {
    const c = columns[i];
    // shift x/z towards path slightly
    const cp = camPath[Math.floor(camPath.length * 0.5)];
    c.x = lerp(c.x, cp.p.x + r.range(-5, 5), 0.5);
    c.z = lerp(c.z, cp.p.z + r.range(-3, 3), 0.5);
    c.near = 1; close++;
  }

  // build instanced drop geometry: near 320 tris (sphere 16x10), far 80 (sphere 8x5)
  const dropGeoNear = new THREE.IcosahedronGeometry(1, 4);
  const dropGeoFar = new THREE.IcosahedronGeometry(1, 1);
  const dropMat = dropMaterial();

  // We need per-frame instance matrices (drops move). Use a custom update that writes matrices.
  // But contract says frames are pure function of t: we compute positions from t each frame.
  // Use InstancedMesh with dynamic matrices updated in update(t).
  const dropNear = new THREE.InstancedMesh(dropGeoNear, dropMat, columns.length);
  const dropFar = new THREE.InstancedMesh(dropGeoFar, dropMat, columns.length);
  dropNear.frustumCulled = false; dropFar.frustumCulled = false;
  dropNear.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  dropFar.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // aSeed not needed for drops (no instancing attributes used in shader)
  group.add(dropNear); group.add(dropFar);
  


  /* ----- splashes: crown + ripples at water surface y=-4.9 ----- */
  const splashGroup = new THREE.Group();
  over.add(splashGroup);
  // each column that reaches water creates a splash cycle
  const splashes = [];
  for (const c of columns) {
    if (splashes.length < 260 && r() < 0.35) { // near stream
      splashes.push({ x: c.x, z: c.z, period: c.period, phase: c.phase });
    }
  }
  // ripple rings: blended quads on surface
  const rippleGeo = new THREE.PlaneGeometry(1, 1);
  const rippleMat = splashMaterial();
  const rippleItems = splashes.map(s => {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(s.x, -4.9, s.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
      new THREE.Vector3(1, 1, 1)
    );
    return { m, seed: [s.period, s.phase, 0, 0] };
  });
  // we'll update ripple scale in update; use instanced with dynamic matrices
  const ripples = new THREE.InstancedMesh(rippleGeo, rippleMat, splashes.length * 2);
  ripples.frustumCulled = false;
  ripples.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  over.add(ripples);

  // crown droplets: 7 per splash, ballistic arcs, tiny spheres
  const crownGeo = new THREE.IcosahedronGeometry(1, 1);
  const crownMat = dropMaterial();
  const crownCount = splashes.length * 7;
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, crownCount);
  crowns.frustumCulled = false;
  crowns.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  over.add(crowns);

  /* ----- fine spray mist: 500 tiny specks ----- */
  const mistGeo = new THREE.SphereGeometry(1, 4, 2);
  const mistMat = lit({
    blend: true,
    frag: /* glsl */`
      s.alb = vec3(0.7,0.8,0.9);
      s.a = 0.15;
      s.emit = vec3(0.2,0.25,0.3);`,
  });
  const mistItems = [];
  for (let i = 0; i < 500; i++) {
    const x = r.range(-260, -90), y = r.range(-4, 60), z = r.range(-1345, -1310);
    const s = r.range(0.02, 0.06);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s));
    mistItems.push({ m, seed: [r(), r(), r(), r()] });
  }
  const mist = instances(mistGeo, mistMat, mistItems);
  mist.frustumCulled = false;
  over.add(mist);

  await breathe();

  /* ----- update: pure function of t ----- */
  const _p = new THREE.Vector3(), _sc = new THREE.Vector3(), _qq = new THREE.Quaternion();
  function update(t, camera) {
    // falling drops, the near ones round, the rest coarser
    const eye = camera.position;
    let nn = 0, nf = 0;
    for (let i = 0; i < columns.length; i++) {
      const c = columns[i];
      const tt = ((t - c.phase) / c.period) % 1;
      let y, scale = c.rad;
      if (tt < 0) { y = yTop; scale = 0; }
      else {
        y = yTop - 0.5 * G * Math.pow(tt * c.period, 2);
        if (y < yBot) { y = yBot; scale = 0; }
      }
      // wobble: slightly oblate
      const wob = 1 + 0.1 * Math.sin(t * 20 + i);
      _p.set(c.x, y, c.z);
      _sc.set(scale * wob, scale / wob, scale * wob);
      _qq.identity();
      _m.compose(_p, _qq, _sc);
      if (scale <= 0) continue;
      if (_p.distanceToSquared(eye) < 1600) dropNear.setMatrixAt(nn++, _m);
      else dropFar.setMatrixAt(nf++, _m);
    }
    dropNear.count = nn;
    dropFar.count = nf;
    dropNear.instanceMatrix.needsUpdate = true;
    dropFar.instanceMatrix.needsUpdate = true;

    // ripples: two expanding rings per splash
    for (let i = 0; i < splashes.length; i++) {
      const s = splashes[i];
      const tt = ((t - s.phase) / s.period) % 1;
      for (let k = 0; k < 2; k++) {
        const idx = i * 2 + k;
        const age = tt * s.period - k * 0.15;
        let sc = 0;
        if (age > 0 && age < 0.6) {
          sc = 0.5 + age * 8;
        }
        _p.set(s.x, -4.9, s.z);
        _qq.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
        _sc.set(sc, sc, sc);
        _m.compose(_p, _qq, _sc);
        ripples.setMatrixAt(idx, _m);
      }
    }
    ripples.instanceMatrix.needsUpdate = true;

    // crowns: 7 droplets on ballistic arcs
    for (let i = 0; i < splashes.length; i++) {
      const s = splashes[i];
      const tt = ((t - s.phase) / s.period) % 1;
      const age = tt * s.period;
      for (let k = 0; k < 7; k++) {
        const idx = i * 7 + k;
        const ang = k / 7 * TAU;
        const spd = 30 + k * 3;
        let px = s.x, py = -4.9, pz = s.z, sc = 0;
        if (age > 0 && age < 0.4) {
          const vx = Math.cos(ang) * spd, vz = Math.sin(ang) * spd, vy = 60;
          px += vx * age; pz += vz * age; py += vy * age - 0.5 * G * age * age;
          sc = 0.06 * (1 - age / 0.4);
        }
        _p.set(px, py, pz);
        _sc.set(sc, sc, sc);
        _qq.identity();
        _m.compose(_p, _qq, _sc);
        crowns.setMatrixAt(idx, _m);
      }
    }
    crowns.instanceMatrix.needsUpdate = true;
  }

  return { group, over, from: 28, to: 32.6, update };
}

