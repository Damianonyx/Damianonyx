import * as THREE from 'three';
import { clamp, lerp, smooth, pulse, rng, noise1, TAU, DEG } from './util.js';
import { DRIP, SUN, groundY, streamDist, streamS } from './layout.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { U, lit, casts } from './shared.js';
import { pose } from './camera.js';

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/* ---------- drop material: lens refraction, fresnel, sun glint, dark rim ---------- */
function dropMaterial() {
  return lit({
    side: THREE.FrontSide,
    vertHead: /* glsl */`
      varying vec3 vLocal;`,
    vert: /* glsl */`
      vLocal = position;`,
    fragHead: /* glsl */`
      varying vec3 vLocal;`,
    frag: /* glsl */`
      vec3 N = normalize(vN);
      float F = 0.02 + 0.98*pow(1.0 - max(dot(N,V),0.0), 5.0);
      vec3 R = reflect(-V, N);
      // two refractions through the sphere: approximate by flipping the view ray
      vec3 refr = refract(-V, N, 0.75);
      vec3 refr2 = refract(refr, -N, 1.33);
      vec3 inside = refract(-V, N, 0.75);
      // picture inside is upside down: sample sky with flipped direction
      vec3 bg;
      if (inside.y > 0.0) bg = sky(-inside, 1.0);
      else bg = mix(vec3(0.04,0.08,0.03), vec3(0.12,0.13,0.06), clamp(-inside.y*1.5,0.0,1.0));
      vec3 col = mix(bg, sky(R,1.0), F);
      float glint = pow(max(dot(R, uSun),0.0), 1200.0);
      col += vec3(1.0,0.96,0.88) * glint * 60.0;
      float rim = pow(1.0 - max(dot(N,V),0.0), 4.0);
      col += vec3(0.6,0.75,0.9) * rim * 0.5;
      // dark rim line
      col *= 1.0 - 0.4*smooth(0.7,1.0,rim);
      s.alb = col; s.emit = col; s.rough = 0.03; s.spec = 1.0; s.coat = 1.0;`,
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
  const limb = buildLimb(r);
  group.add(limb);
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
  while (columns.length < 260 && attempts < 5000) {
    attempts++;
    const x = r.range(-260, -90);
    const z = r.range(-1345, -1310);
    const period = fallT * r.range(1.0, 2.5);
    const phase = r.range(0, period);
    const rad = r.range(0.12, 0.34);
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
      if (d < 2.6) { ok = false; break; }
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
  const dropGeoNear = new THREE.SphereGeometry(1, 16, 10);
  const dropGeoFar = new THREE.SphereGeometry(1, 8, 5);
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
  casts(dropNear);


  /* ----- splashes: crown + ripples at water surface y=-4.9 ----- */
  const splashGroup = new THREE.Group();
  over.add(splashGroup);
  // each column that reaches water creates a splash cycle
  const splashes = [];
  for (const c of columns) {
    if (c.z < -1310 && c.x < -100) { // near stream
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
  const crownGeo = new THREE.SphereGeometry(1, 6, 4);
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
      if (_p.distanceToSquared(eye) < 6400) dropNear.setMatrixAt(nn++, _m);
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

/* ---------- mossy willow limb ---------- */
function buildLimb(r) {
  const g = new THREE.Group();
  // path: (-150,70,-1440) -> (-180,98,-1370) -> (-195,100,-1320) -> (-215,90,-1265)
  const pts = [
    new THREE.Vector3(-150, 70, -1440),
    new THREE.Vector3(-180, 98, -1370),
    new THREE.Vector3(-195, 100, -1320),
    new THREE.Vector3(-215, 90, -1265),
  ];
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new Geo();
  // tube along curve, radius 5 (10 cm thick)
  const segs = 40;
  const rad = 5;
  const frames = curve.computeFrenetFrames(segs, false);
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = curve.getPoint(t);
    const N = frames.normals[Math.min(i, segs - 1)];
    const B = frames.binormals[Math.min(i, segs - 1)];
    const rr = rad * (1 + 0.2 * noise1(t * 5, 1));
    for (let j = 0; j <= 12; j++) {
      const a = j / 12 * TAU;
      const n = N.clone().multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      const pos = p.clone().addScaledVector(n, rr);
      const col = [0.12, 0.08, 0.04, 1]; // wet bark
      geo.vert(pos, n, j / 12, t, col);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < 12; j++) {
      const a = i * 13 + j, b = a + 13;
      geo.quad(a, a + 1, b + 1, b);
    }
  }
  const barkMat = lit({
    vertHead: /* glsl */`
      varying float vT;`,
    vert: /* glsl */`
      vT = vUv.y;`,
    frag: /* glsl */`
      float n = tex(vUv*vec2(8.0,3.0)).r;
      s.alb = mix(vec3(0.10,0.07,0.04), vec3(0.18,0.13,0.07), n);
      s.rough = 0.35; s.spec = 0.5; s.coat = 0.6; // wet
      // moss on top
      float moss = smooth(0.3,0.8, tex(vUv*vec2(4.0,2.0)+5.0).g) * smooth(0.0,0.5,vUv.y);
      s.alb = mix(s.alb, vec3(0.08,0.15,0.04), moss*0.7);`,
  });
  const limbMesh = new THREE.Mesh(geo.build(), barkMat);
  g.add(limbMesh);
  casts(limbMesh);

  // moss curtains hanging from underside
  const mossGeo = new Geo();
  for (let i = 0; i < 60; i++) {
    const t = r.range(0.1, 0.9);
    const p = curve.getPoint(t);
    const len = r.range(3, 12);
    const w = r.range(0.5, 1.5);
    const segs2 = 5;
    for (let k = 0; k <= segs2; k++) {
      const tt = k / segs2;
      const y = p.y - tt * len;
      const sway = Math.sin(tt * 3 + i) * 0.5 * tt;
      const x = p.x + sway, z = p.z + sway * 0.5;
      const col = [0.06, 0.12, 0.03, 1];
      mossGeo.vert(new THREE.Vector3(x - w, y, z), new THREE.Vector3(0, 0, 1), 0, tt, col);
      mossGeo.vert(new THREE.Vector3(x + w, y, z), new THREE.Vector3(0, 0, 1), 1, tt, col);
    }
    for (let k = 0; k < segs2; k++) {
      const a = i * (segs2 + 1) * 2 + k * 2;
      mossGeo.quad(a, a + 1, a + 3, a + 2);
    }
  }
  const mossMat = lit({
    side: THREE.DoubleSide,
    frag: /* glsl */`
      float n = tex(vUv*vec2(6.0,10.0)).g;
      s.alb = mix(vec3(0.05,0.10,0.02), vec3(0.10,0.20,0.05), n);
      s.rough = 0.7; s.trans = 0.3; s.transCol = vec3(0.5,0.8,0.3);
      s.a = 0.9;`,
  });
  const mossMesh = new THREE.Mesh(mossGeo.build(), mossMat);
  g.add(mossMesh);

  // ferns on top
  const fernGeo = new Geo();
  for (let i = 0; i < 20; i++) {
    const t = r.range(0.2, 0.8);
    const p = curve.getPoint(t);
    p.y += rad * 0.8;
    const fr = r.range(0.7, 1.3);
    for (let k = 0; k < 8; k++) {
      const a = k / 8 * TAU;
      const len = r.range(2, 4) * fr;
      const dir = new THREE.Vector3(Math.cos(a), 0.5, Math.sin(a)).normalize();
      const tip = p.clone().addScaledVector(dir, len);
      fernGeo.tube([p.clone(), tip], 0.05, 4, [0.08, 0.18, 0.04, 1]);
    }
  }
  const fernMat = lit({ frag: `s.alb = vec3(0.06,0.14,0.03); s.rough=0.6; s.trans=0.4; s.transCol=vec3(0.4,0.7,0.2);` });
  const fernMesh = new THREE.Mesh(fernGeo.build(), fernMat);
  g.add(fernMesh);

  return g;
}

