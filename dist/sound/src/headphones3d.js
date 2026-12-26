// src/headphones3d.js — hero chrome headphones: grooved lathe cups, solid swept band, fork yokes.
// buildHeadphones(env) -> { group, parts, popOrder }
import * as THREE from 'three';
import { C, TAU, clamp, layer } from './kit.js';
import { chrome, gloss, satin, col } from './stage3d.js';

const V2 = (x, y) => new THREE.Vector2(x, y);
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/* The arch is shared exactly with the ribbon targets in s5-chrome.js. */
function archPoint(s, out) {
  const th = Math.PI * (1 - s);
  const c = Math.cos(th), sn = Math.sin(th), e = 0.769;
  out[0] = 1.95 * (c < 0 ? -1 : 1) * Math.pow(Math.abs(c), e);
  out[1] = 0.55 + 2.00 * Math.pow(Math.max(0, sn), e);
  out[2] = 0;
}
const AF_A = [0, 0, 0], AF_B = [0, 0, 0];
function archFrame(s, out, tan, norm) {
  archPoint(s, out);
  archPoint(Math.max(0, s - 0.002), AF_A);
  archPoint(Math.min(1, s + 0.002), AF_B);
  const tx = AF_B[0] - AF_A[0], ty = AF_B[1] - AF_A[1];
  const L = Math.hypot(tx, ty) || 1;
  tan[0] = tx / L; tan[1] = ty / L; tan[2] = 0;
  norm[0] = -ty / L; norm[1] = tx / L; norm[2] = 0;
}

/* Domed cap profile. Six recessed rectangular steps are part of the lathe itself. */
function domeY(r) {
  const q = Math.max(0, 1 - (r / 1.22) * (r / 1.22));
  return 0.075 + 0.205 * Math.pow(q, 0.65);
}
function capProfile() {
  const p = [[0.001, 0.035], [1.15, 0.035], [1.205, 0.045], [1.22, 0.075]];
  const grooves = [1.08, 0.94, 0.80, 0.66, 0.52, 0.38].map(r => ({ r, gw: 0.018, d: 0.014 }));
  let r = 1.20;
  p.push([r, domeY(r)]);
  for (const g of grooves) {
    const ro = g.r + g.gw, ri = g.r - g.gw;
    for (let q = r - 0.035; q > ro; q -= 0.035) p.push([q, domeY(q)]);
    p.push([ro, domeY(ro)]);
    p.push([ro, domeY(ro) - g.d]);
    p.push([ri, domeY(ri) - g.d]);
    p.push([ri, domeY(ri)]);
    r = ri;
  }
  for (let q = r - 0.035; q > 0.02; q -= 0.035) p.push([q, domeY(q)]);
  p.push([0.001, domeY(0)]);
  return p.map(q => V2(q[0], q[1]));
}

/* Rounded-rectangle section in (z, in-plane-normal) coordinates. */
function roundedSection(w, h, r, steps = 4) {
  const pts = [], hw = w / 2, hh = h / 2;
  const corners = [
    [hw - r, -hh + r, -Math.PI / 2],
    [hw - r, hh - r, 0],
    [-hw + r, hh - r, Math.PI / 2],
    [-hw + r, -hh + r, Math.PI]
  ];
  for (const [cz, cn, a0] of corners) {
    for (let j = 0; j < steps; j++) {
      const a = a0 + (j / (steps - 1)) * Math.PI / 2;
      pts.push([cz + Math.cos(a) * r, cn + Math.sin(a) * r]);
    }
  }
  return pts;
}

/* Indexed sweep whose index order runs from the top centre outwards, for draw-range growth. */
function sweepGeometry(pathFn, opts) {
  const segments = opts.segments || 64;
  const section = roundedSection(opts.width, opts.thick, opts.radius, 4);
  const sn = section.length;
  const positions = new Float32Array((segments + 1) * sn * 3);
  const uvs = new Float32Array((segments + 1) * sn * 2);
  const indices = [];
  const p = [0, 0, 0], p0 = [0, 0, 0], p1 = [0, 0, 0];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    pathFn(u, p);
    pathFn(Math.max(0, u - 0.002), p0);
    pathFn(Math.min(1, u + 0.002), p1);
    let tx = p1[0] - p0[0], ty = p1[1] - p0[1];
    const L = Math.hypot(tx, ty) || 1;
    tx /= L; ty /= L;
    const nx = -ty, ny = tx;
    for (let j = 0; j < sn; j++) {
      const z = section[j][0], n = section[j][1];
      const k = (i * sn + j) * 3, q = (i * sn + j) * 2;
      positions[k] = p[0] + nx * n;
      positions[k + 1] = p[1] + ny * n;
      positions[k + 2] = p[2] + z;
      uvs[q] = u; uvs[q + 1] = j / sn;
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < sn; j++) {
      const jn = (j + 1) % sn;
      const a = i * sn + j, b = i * sn + jn;
      const c = (i + 1) * sn + jn, d = (i + 1) * sn + j;
      indices.push(a, b, d, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return { geometry, segments, sectionCount: sn };
}

export function buildHeadphones(env) {
  const envMap = env.envMap;
  const group = new THREE.Group();
  const parts = { cups: [], shells: [], yokes: [], all: [] };

  /* ------------------------------------------------------------ materials */
  const shellMat = chrome({ tint: C.chrome, rough: 0.05 });
  const bandMat = chrome({ tint: C.chrome, rough: 0.05 });
  bandMat.side = THREE.DoubleSide;
  const labelMat = gloss({ color: C.ivory, rough: 0.30, metal: 0.05 });
  const labelRingMat = gloss({ color: C.violet, rough: 0.28, metal: 0.25 });
  const inkMat = satin({ color: C.ink, rough: 0.55, metal: 0.10 });
  const accentMat = gloss({ color: C.blue, rough: 0.16, metal: 0.35 });
  const yokeMat = chrome({ tint: C.silver, rough: 0.06 });
  const padMat = satin({ color: C.violet, rough: 0.62, metal: 0.0 });
  padMat.side = THREE.DoubleSide;
  const housingMat = satin({ color: C.purple, rough: 0.28, metal: 0.65 });

  const spkCanvas = layer(128, 128, (g, w, h) => {
    g.fillStyle = C.ink; g.fillRect(0, 0, w, h);
    g.fillStyle = C.steel;
    for (let j = 0; j < 16; j++) {
      for (let i = 0; i < 16; i++) {
        const x = (i + 0.5) * 8 + (j % 2 ? 4 : 0), y = (j + 0.5) * 8;
        g.beginPath(); g.arc(x, y, 1.7, 0, TAU); g.fill();
      }
    }
  });
  const spkTex = new THREE.CanvasTexture(spkCanvas);
  spkTex.wrapS = spkTex.wrapT = THREE.RepeatWrapping;
  spkTex.repeat.set(3, 3);
  spkTex.colorSpace = THREE.SRGBColorSpace;
  const spkMat = new THREE.MeshStandardMaterial({
    map: spkTex, color: col(C.silver), roughness: 0.5, metalness: 0.4, envMap, envMapIntensity: 0.6
  });
  parts.shellMat = shellMat;

  /* ------------------------------------------------------------ cup: local +Y = outward */
  function buildYoke(side) {
    const g = new THREE.Group();
    const pts = [
      V3(side * 0.33, 0.00, 1.08),
      V3(side * 0.38, 0.55, 1.00),
      V3(side * 0.30, 1.15, 0.62),
      V3(0, 1.22, 0),
      V3(side * 0.30, 1.15, -0.62),
      V3(side * 0.38, 0.55, -1.00),
      V3(side * 0.33, 0.00, -1.08)
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 72, 0.06, 10, false), yokeMat);
    g.add(tube); parts.all.push(tube);
    const pivGeo = new THREE.SphereGeometry(0.11, 20, 14);
    for (const p of [pts[0], pts[6]]) {
      const m = new THREE.Mesh(pivGeo, yokeMat);
      m.position.copy(p); g.add(m); parts.all.push(m);
    }
    return g;
  }

  function buildSlider() {
    const g = new THREE.Group();
    g.position.set(0, 1.25, 0);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.62, 24), yokeMat);
    g.add(bar); parts.all.push(bar);
    const lineGeo = new THREE.BoxGeometry(0.18, 0.012, 0.012);
    for (let j = 0; j < 5; j++) {
      const line = new THREE.Mesh(lineGeo, inkMat);
      line.position.set(0, -0.22 + j * 0.11, 0.116);
      g.add(line); parts.all.push(line);
    }
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), accentMat);
    cap.position.y = -0.35; cap.scale.y = 0.65;
    g.add(cap); parts.all.push(cap);
    return g;
  }

  function buildCup(side) {
    const cup = new THREE.Group();
    cup.position.set(side * 1.95, -0.85, 0);
    cup.userData.baseX = side * 1.95;
    const axis = new THREE.Group();
    axis.rotation.z = -side * Math.PI / 2 + side * 0.07;   // slight inward tilt
    cup.add(axis);

    // Dark purple lacquer housing, short and bevelled by the chrome rim.
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(1.14, 1.14, 0.20, 96, 1, false), housingMat);
    housing.position.y = -0.025;
    axis.add(housing); parts.all.push(housing);

    // Domed chrome cap with six real lathe grooves.
    const shell = new THREE.Mesh(new THREE.LatheGeometry(capProfile(), 96), shellMat);
    axis.add(shell); parts.shells.push(shell); parts.all.push(shell);

    const rimProf = [
      [1.13, 0.005], [1.20, 0.005], [1.245, 0.035],
      [1.245, 0.075], [1.21, 0.105], [1.15, 0.095]
    ].map(p => V2(p[0], p[1]));
    const rim = new THREE.Mesh(new THREE.LatheGeometry(rimProf, 96), shellMat);
    axis.add(rim); parts.all.push(rim);

    // Blue enamel ring.
    const acc = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.035, 10, 96), accentMat);
    acc.rotation.x = Math.PI / 2; acc.position.y = 0.005;
    axis.add(acc); parts.all.push(acc);

    // Ivory / violet record label, scaled about its own centre when it pops.
    const lab = new THREE.Group();
    lab.position.y = 0.286;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.36, 64), labelMat);
    disc.rotation.x = -Math.PI / 2; lab.add(disc);
    const lr = new THREE.Mesh(new THREE.RingGeometry(0.20, 0.25, 64), labelRingMat);
    lr.rotation.x = -Math.PI / 2; lr.position.y = 0.003; lab.add(lr);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.045, 24), inkMat);
    dot.rotation.x = -Math.PI / 2; dot.position.y = 0.006; lab.add(dot);
    axis.add(lab); parts.all.push(disc, lr, dot);

    // Thick violet satin cushion and the speaker mesh behind it.
    const cus = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.30, 20, 72), padMat);
    cus.rotation.x = Math.PI / 2; cus.position.y = -0.20;
    axis.add(cus); parts.all.push(cus);
    const spk = new THREE.Mesh(new THREE.CircleGeometry(0.72, 64), spkMat);
    spk.rotation.x = Math.PI / 2; spk.position.y = -0.435;
    axis.add(spk); parts.all.push(spk);

    const yoke = buildYoke(side);
    const slider = buildSlider();
    cup.add(yoke); cup.add(slider);
    return { cup, acc, lab, cus, shell, spk, yoke, slider };
  }

  /* ------------------------------------------------------------ solid chrome headband + pad */
  const bandGroup = new THREE.Group(), padGroup = new THREE.Group();
  function bandPath(side, u, out) {
    archPoint(0.5 + side * 0.5 * u, out);
  }
  const PT = [0, 0, 0], PN = [0, 0, 0];
  function padPath(side, u, out) {
    const s = 0.5 + side * 0.275 * u;                  // middle 55 % only
    archFrame(s, out, PT, PN);
    out[0] -= PN[0] * 0.15;                             // tucked under the chrome band
    out[1] -= PN[1] * 0.15;
    out[2] = 0;
  }
  function makeSweep(pathFn, side, mat, opts) {
    const data = sweepGeometry((u, out) => pathFn(side, u, out), opts);
    const mesh = new THREE.Mesh(data.geometry, mat);
    mesh.frustumCulled = false;
    mesh.userData.growth = { segments: data.segments, sectionCount: data.sectionCount };
    return mesh;
  }
  const bandOpts = { segments: 72, width: 0.62, thick: 0.10, radius: 0.04 };
  const padOpts = { segments: 48, width: 0.50, thick: 0.22, radius: 0.07 };
  const bandMeshes = [makeSweep(bandPath, -1, bandMat, bandOpts), makeSweep(bandPath, 1, bandMat, bandOpts)];
  const padMeshes = [makeSweep(padPath, -1, padMat, padOpts), makeSweep(padPath, 1, padMat, padOpts)];
  for (const m of bandMeshes) bandGroup.add(m);
  for (const m of padMeshes) padGroup.add(m);
  parts.all.push(...bandMeshes, ...padMeshes);
  group.add(bandGroup); group.add(padGroup);
  parts.band = bandGroup; parts.pad = padGroup;

  function growth(mesh, k) {
    const g = mesh.userData.growth;
    const n = Math.floor(clamp(k) * g.segments) * g.sectionCount * 6;
    mesh.geometry.setDrawRange(0, n);
    mesh.visible = n > 0;
  }
  parts.setBandGrowth = (k) => {
    for (const m of bandMeshes) growth(m, k);
    let q = clamp((k - 0.10) / 0.78);
    q = q * q * (3 - 2 * q);
    for (const m of padMeshes) growth(m, q);
  };

  /* ------------------------------------------------------------ assemble */
  const L = buildCup(-1), R = buildCup(1);
  group.add(L.cup); group.add(R.cup);
  parts.cups.push(L.cup, R.cup);
  parts.shells.push(L.shell, R.shell);
  parts.yokes.push(L.yoke, R.yoke);

  // The first two entries are the cup roots (yoke + slider grow with them).
  const popOrder = [
    { o: L.cup, t0: 29.50 }, { o: R.cup, t0: 29.75 },
    { o: L.lab, t0: 30.00 }, { o: R.lab, t0: 30.00 },
    { o: L.cus, t0: 30.00 }, { o: R.cus, t0: 30.00 },
    { o: L.spk, t0: 30.00 }, { o: R.spk, t0: 30.00 }
  ].map(p => ({ o: p.o, t0: p.t0, s0: p.o.scale.clone() }));

  parts.setBandGrowth(0);
  return { group, parts, popOrder };
}
