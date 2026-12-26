// src/s5-chrome.js — 22.0-34.0 s: electric guitar -> liquid chrome ribbons -> hero headphone sculpture.
// Pure function of t. GSAP bakes the score; every transform is read back from baked tracks.
import * as THREE from 'three';
import {
  W, H, CX, CY, TAU, BEAT, C, clamp, lerp, smooth, alpha, hash,
  seg, beat, spectrum, layer, circle, ring, star4, arcText, halftone, at, hasTrack
} from './kit.js';
import { drawIvory, drawViolet } from './shared.js';
import { chrome, gloss, col } from './stage3d.js';
import { Ribbon, lerpCurve } from './ribbons.js';
import { buildGuitar } from './guitar3d.js';
import { buildHeadphones } from './headphones3d.js';

const DEG = Math.PI / 180;
const RY0 = -Math.PI / 2;          // edge-on at the hand-over
const RY1 = TAU + 0.35;            // one full spin + overshoot
const RY2 = RY1 - 0.60;            // settle before the second spin-flip
const RY3 = RY2 + TAU + 2.60;      // fall-away spin, after the flip
const GSCALE = 1.28;
const T0 = 22.0, T1 = 34.0;
const HEADW = [0.15, 0.15, 0.15, 0.10, 0.10, 0.035];
const HEADT = [0.045, 0.045, 0.045, 0.045, 0.045, 0.035];
const STRING_COLS = [C.blue, C.lilac, C.silver];
const DISC_COLS = [C.ivory, C.sky, C.lilac];

/* ------------------------------------------------------------------ exports */
export let scene = null;
export let camera = null;
export let cube = null;

/* ------------------------------------------------------------------ state */
let envMap = null;
let gtr = null, gtrGroup = null, STR = [];
let hp = null, hpGroup = null, hpParts = null, hpPop = [];
let ribbons = [], ribbonMats = [];
let coreMesh = null;
let orbMeshes = [], orbGeo = null, orbMats = [];
let orbRings = [], trailMeshes = [];
let orbitRings = [], ORBITS = [];
let cubeCam = null, cubeRT = null, cubeTargets = [];
let keyLight = null;
let lastCube = null;
let ivoryPrint = null, violetPrint = null;

const ORB_PHASE = [], ORB_RAD = [], ORB_SPEED = [0.34, 0.26, 0.20];
const ORBIT_DEF = [
  { r: 3.3, n: [0.18, 0.72, 0.67] },
  { r: 4.1, n: [0.80, -0.32, 0.50] },
  { r: 5.0, n: [-0.42, 0.52, -0.74] }
];
const POP_TIMES = [29.5, 29.75, 30.0, 30.0, 30.0, 30.0];

/* ------------------------------------------------------------------ defaults (used before bake) */
const CAM0 = { px: 0, py: 0.2, pz: 18.2, tx: 0, ty: 0, tz: 0, roll: 0, fov: 32 };
const G0 = { ry: RY0, rx: 0, rz: 0, s: 1.22, x: 0, y: 0, z: 0 };
const RB0 = { flow: 0, helix: 0, hp: 0, wind: 0, ripple: 0 };
const HP0 = { ry: -0.75, rx: 0.12, rz: 0.03, scale: 1, band: 0 };
const OB0 = { burst: 0, suck: 0 };
const CO0 = { r: 0, sq: 0 };
const FX0 = { zoom: 0, chroma: 0, bloom: 0.15, print: 0.7, shake: 0, blur: 0.3, flash: 0, zx: CX, zy: CY };

function read(name, t, dflt) { return hasTrack(name) ? at(name, t) : dflt; }

/* ------------------------------------------------------------------ plucks (strings) */
const PLUCKS = [
  { t: 23.0, list: [0, 1, 2, 3, 4, 5], stagger: 0.025, A: 0.05, n: 1, f: 16 },
  { t: 23.5, list: [0, 1, 2, 3, 4, 5], stagger: 0.025, A: 0.05, n: 2, f: 17 }
];
for (let k = 0; k < 6; k++) PLUCKS.push({ t: 24.0 + k * 0.25, list: [k], stagger: 0, A: 0.20, n: 1 + (k % 3), f: 14 + k * 1.6 });
PLUCKS.push({ t: 25.5, list: [0, 1, 2, 3, 4, 5], stagger: 0.01, A: 0.12, n: 2, f: 19 });

/* ------------------------------------------------------------------ scratch (no per-frame allocation) */
const MA = [0, 0, 0], MB = [0, 0, 0], MC = [0, 0, 0], MD = [0, 0, 0];
const HA = [0, 0, 0], HB = [0, 0, 0], HC = [0, 0, 0];
const OUT = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
const K = {};
const _orbPos = new THREE.Vector3(), _orbPast = new THREE.Vector3();
const _camFwd = new THREE.Vector3(), _tmpV = new THREE.Vector3();
const _cupW = [new THREE.Vector3(), new THREE.Vector3()];
const _proj = new THREE.Vector3(), _cupProj = new THREE.Vector3();

/* ------------------------------------------------------------------ init */
export async function init(env) {
  envMap = env.envMap;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, W / H, 0.08, 260);
  camera.position.set(0, 0.2, 18.2);

  // cheap IBL + a few directional lights (no shadows, no shadow maps)
  scene.add(new THREE.HemisphereLight(col(C.ice), col(C.purple), 1.05));
  keyLight = new THREE.DirectionalLight(col(C.ivory), 2.0); keyLight.position.set(4, 7, 6); scene.add(keyLight);
  const rim = new THREE.DirectionalLight(col(C.blue), 1.35); rim.position.set(-6, 2, -5); scene.add(rim);
  const fill = new THREE.DirectionalLight(col(C.violet), 0.85); fill.position.set(0, -4, 3); scene.add(fill);

  // guitar
  gtr = buildGuitar(env);
  gtrGroup = gtr.group;
  STR = gtr.strings.map(s => ({ x0: s.x0, y0: s.y0, z: s.z, x1: s.x1, y1: s.y1 }));
  scene.add(gtrGroup);

  // headphone sculpture
  hp = buildHeadphones(env);
  hpGroup = hp.group; hpParts = hp.parts; hpPop = hp.popOrder;
  scene.add(hpGroup);

  // six liquid-chrome ribbons (they are the guitar strings first)
  const tints = [C.chrome, C.chrome, C.ice, C.lilac, C.chrome, C.sky];
  for (let i = 0; i < 6; i++) {
    const m = chrome({ tint: tints[i], rough: (i === 2 || i === 5) ? 0.10 : 0.06 });
    const r = new Ribbon(m, { segs: 160, sides: 10 });
    r.mesh.frustumCulled = false;
    r.mesh.visible = false;
    scene.add(r.mesh);
    ribbons.push(r); ribbonMats.push(m);
  }

  // collapse core sphere
  coreMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), chrome({ tint: C.chrome, rough: 0.05 }));
  coreMesh.visible = false; coreMesh.frustumCulled = false;
  scene.add(coreMesh);

  // orbiting spheres, four ringed moons, and six-sphere arc trails
  orbGeo = new THREE.SphereGeometry(1, 24, 16);
  orbMats = [
    chrome({ tint: C.chrome, rough: 0.06 }),
    gloss({ color: C.blue, rough: 0.18, metal: 0.25 }),
    gloss({ color: C.ivory, rough: 0.22, metal: 0.05 }),
    gloss({ color: C.violet, rough: 0.20, metal: 0.70 })
  ];
  const moonRingGeo = new THREE.TorusGeometry(1.35, 0.018, 4, 48);
  const moonRingMat = new THREE.MeshBasicMaterial({ color: col(C.silver), transparent: true, opacity: 0.78, depthWrite: false });
  const trailGeo = new THREE.SphereGeometry(1, 12, 8);
  const trailMats = [0.20, 0.16, 0.12, 0.08, 0.05, 0.025].map(o =>
    new THREE.MeshBasicMaterial({ color: col(C.ice), transparent: true, opacity: o, depthWrite: false })
  );
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(orbGeo, orbMats[i % 4]);
    m.visible = false; m.frustumCulled = false;
    scene.add(m); orbMeshes.push(m);
    ORB_PHASE.push(hash(i * 3.71) * TAU);
    ORB_RAD.push(i < 4 ? 0.10 + 0.035 * hash(i * 7.33) : 0.10 + 0.32 * hash(i * 7.33));

    if (i < 4) {
      const rm = new THREE.Mesh(moonRingGeo, moonRingMat);
      rm.visible = false; rm.frustumCulled = false;
      scene.add(rm); orbRings.push(rm);
    } else orbRings.push(null);

    const arr = [];
    for (let k = 0; k < 6; k++) {
      const tr = new THREE.Mesh(trailGeo, trailMats[k]);
      tr.visible = false; tr.frustumCulled = false;
      scene.add(tr); arr.push(tr);
    }
    trailMeshes.push(arr);
  }

  // orbit planes + hairline rings
  const Z = new THREE.Vector3(0, 0, 1);
  for (let o = 0; o < 3; o++) {
    const n = new THREE.Vector3(ORBIT_DEF[o].n[0], ORBIT_DEF[o].n[1], ORBIT_DEF[o].n[2]).normalize();
    const up = Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const u = new THREE.Vector3().crossVectors(n, up).normalize();
    const v = new THREE.Vector3().crossVectors(n, u).normalize();
    ORBITS.push({ r: ORBIT_DEF[o].r, n, u: [u.x, u.y, u.z], v: [v.x, v.y, v.z] });
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(ORBIT_DEF[o].r, 0.006, 4, 160),
      new THREE.MeshBasicMaterial({ color: col(C.silver), transparent: true, opacity: 0, depthWrite: false })
    );
    ring.quaternion.setFromUnitVectors(Z, n);
    ring.visible = false;
    scene.add(ring); orbitRings.push(ring);
  }

  // real reflections for the chrome cups
  cubeRT = new THREE.WebGLCubeRenderTarget(128, {
    type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter
  });
  cubeCam = new THREE.CubeCamera(0.4, 140, cubeRT);
  scene.add(cubeCam);
  cubeTargets = hpParts.shells.slice();
  cube = { camera: cubeCam, targets: cubeTargets };

  // Pre-rendered sleeve print: halftone only; drawIvory already owns the small print.
  ivoryPrint = layer(W, H, (g) => {
    halftone(g, 0, 760, 520, 320, 20, (u, v) => 7 * (1 - u) * (1 - v * 0.3), alpha(C.sand, 0.9), 0.4);
    halftone(g, 1400, 0, 520, 300, 20, (u, v) => 7 * u * (1 - v), alpha(C.sand, 0.9), -0.4);
  });
  violetPrint = layer(W, H, (g) => {
    halftone(g, 1120, 520, 800, 560, 24,
      (u, v) => 12 * (1 - u) * (0.25 + 0.75 * (1 - v)), alpha(C.lilac, 0.28), 0.35);
  });
}

/* ------------------------------------------------------------------ score */
function macroMatrix() {
  // The macro camera is solved in the same scaled, rotated space as the guitar strings.
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.25, RY2 % TAU, -0.50, 'XYZ'));
  m.scale(new THREE.Vector3(GSCALE, GSCALE, GSCALE));
  return m;
}
function lw(m, p) {
  const v = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(m);
  return [v.x, v.y, v.z];
}

export function score(tl, track) {
  /* ---- camera: wide -> hover -> macro along the strings -> hero silhouette -> cup push -> pull back */
  const cam = track('s5.cam', { px: 0, py: 0.2, pz: 18.2, tx: 0, ty: 0, tz: 0, roll: 0, fov: 32 });
  tl.set(cam, { px: 0, py: 0.2, pz: 18.2, tx: 0, ty: 0, tz: 0, roll: 0, fov: 32 }, T0);
  tl.to(cam, { px: 0.9, py: 0.6, pz: 17.4, duration: 1.1, ease: 'sine.inOut' }, 22.0);
  tl.to(cam, { px: -0.7, py: 0.3, pz: 17.8, duration: 0.75, ease: 'sine.inOut' }, 23.1);
  const M = macroMatrix();
  const aP = lw(M, [-1.55, -3.05, 2.30]), aT = lw(M, [0.55, 1.45, 0.35]);
  tl.to(cam, { px: aP[0], py: aP[1], pz: aP[2], tx: aT[0], ty: aT[1], tz: aT[2], roll: 0.34, fov: 34, duration: 0.40, ease: 'expo.inOut' }, 23.85);
  const bP = lw(M, [-1.05, -1.15, 2.45]), bT = lw(M, [0.45, 3.05, 0.30]);
  tl.to(cam, { px: bP[0], py: bP[1], pz: bP[2], tx: bT[0], ty: bT[1], tz: bT[2], roll: 0.30, duration: 1.10, ease: 'sine.inOut' }, 24.25);
  tl.to(cam, { px: 1.2, py: 0.6, pz: 13.9, tx: 0, ty: 0, tz: 0, roll: 0, fov: 32, duration: 1.25, ease: 'expo.inOut' }, 25.35);
  tl.to(cam, { px: 3.2, py: 1.4, pz: 13.4, tx: 0, ty: 0.2, tz: 0, duration: 1.4, ease: 'sine.inOut' }, 26.6);
  tl.to(cam, { px: 0.2, py: 0.8, pz: 11.5, tx: 0, ty: 0.22, tz: 0, duration: 2.0, ease: 'sine.inOut' }, 28.0);
  tl.to(cam, { px: 0.8, py: 0.65, pz: 11.0, tx: 0, ty: 0.22, tz: 0, duration: 1.4, ease: 'sine.inOut' }, 30.0);
  // Hold the 80 %-height silhouette through 31.4, then push toward the left cup.
  tl.to(cam, { px: -2.6, py: 0.1, pz: 6.9, tx: -1.2, ty: -0.55, tz: 0, duration: 0.50, ease: 'expo.inOut' }, 32.0);
  tl.to(cam, { px: 0.3, py: 0.6, pz: 11.0, tx: 0, ty: 0.18, tz: 0, duration: 0.60, ease: 'expo.inOut' }, 32.6);
  tl.to(cam, { px: 0.3, py: 0.4, pz: 10.2, tx: 0, ty: 0, tz: 0, duration: 0.8, ease: 'power2.in' }, 33.2);

  /* ---- guitar: larger breakout, two fast spins, punch on beats, whip, fall away */
  const g = track('s5.gtr', { ry: RY0, rx: 0, rz: 0, s: 1.22, x: 0, y: 0, z: 0 });
  tl.set(g, { ry: RY0, rx: 0, rz: 0, s: 1.22, x: 0, y: 0, z: 0 }, T0);
  tl.to(g, { ry: RY1, rz: -0.62, rx: 0.25, duration: 1.1, ease: 'expo.out' }, 22.0);
  tl.to(g, { s: GSCALE, duration: 0.35, ease: 'expo.out' }, 22.0);
  tl.to(g, { s: 1.10 * GSCALE, duration: 0.10, ease: 'power2.out' }, 22.5);
  tl.to(g, { s: GSCALE, duration: 0.28, ease: 'expo.out' }, 22.60);
  tl.to(g, { s: 1.12 * GSCALE, duration: 0.10, ease: 'power2.out' }, 23.0);
  tl.to(g, { s: GSCALE, duration: 0.35, ease: 'expo.out' }, 23.10);
  tl.to(g, { ry: RY2, rz: -0.50, duration: 0.40, ease: 'sine.inOut' }, 23.1);
  tl.to(g, { ry: RY2 + TAU, duration: 0.35, ease: 'power3.inOut' }, 23.5);
  tl.to(g, { z: -14, y: -13, ry: RY3, rz: -1.4, s: 0.15 * GSCALE, duration: 1.10, ease: 'power3.in' }, 25.5);

  /* ---- ribbon global blends (read with per-ribbon time offsets for stagger) */
  const rb = track('s5.rib', { flow: 0, helix: 0, hp: 0, wind: 0, ripple: 0 });
  tl.set(rb, { flow: 0, helix: 0, hp: 0, wind: 0, ripple: 0 }, T0);
  tl.to(rb, { flow: 1, duration: 1.10, ease: 'expo.out' }, 25.5);
  tl.to(rb, { ripple: 1, duration: 2.0, ease: 'sine.inOut' }, 26.0);
  tl.to(rb, { helix: 1, duration: 1.00, ease: 'expo.inOut' }, 28.0);
  // With the 0.04 s per-ribbon echo, every head target has arrived by 30.1.
  tl.to(rb, { hp: 1, duration: 1.00, ease: 'expo.inOut' }, 28.9);
  tl.to(rb, { wind: 1, duration: 0.70, ease: 'power2.in' }, 33.2);

  /* ---- headphone sculpture: band sweep, beat pops, three-quarter hero turns, collapse */
  const popTimes = hpPop.length ? hpPop.map(p => p.t0) : POP_TIMES;
  const hpP = { ry: -0.75, rx: 0.12, rz: 0.03, scale: 1, band: 0 };
  for (let i = 0; i < popTimes.length; i++) hpP['p' + i] = 0;
  const hpt = track('s5.hp', hpP);
  tl.set(hpt, { ry: -0.75, rx: 0.12, rz: 0.03, scale: 1, band: 0 }, 28.0);
  for (let i = 0; i < popTimes.length; i++) {
    const key = 'p' + i;
    tl.to(hpt, { [key]: 1, duration: i < 2 ? 0.24 : 0.26, ease: 'back.out(1.7)' }, popTimes[i]);
  }
  tl.to(hpt, { band: 1, duration: 1.10, ease: 'expo.out' }, 28.9);
  tl.to(hpt, { ry: -0.55, duration: 2.0, ease: 'sine.inOut' }, 28.0);
  tl.to(hpt, { ry: -0.35, duration: 0.50, ease: 'power3.out' }, 30.0);
  tl.to(hpt, { ry: 0.55, duration: 0.50, ease: 'power3.out' }, 30.5);
  // One—and only one—fast full turn in the hero passage.
  tl.to(hpt, { ry: 0.55 + TAU, duration: 0.55, ease: 'power3.inOut' }, 31.45);
  tl.to(hpt, { ry: 0.98 + TAU, duration: 0.50, ease: 'power3.out' }, 32.0);
  tl.to(hpt, { ry: -0.30 + TAU, duration: 0.55, ease: 'power3.inOut' }, 32.55);
  tl.to(hpt, { ry: -0.20 + TAU + TAU * 2, rx: 0.6, rz: -0.4, duration: 0.72, ease: 'power2.in' }, 33.2);
  tl.to(hpt, { scale: 0, duration: 0.62, ease: 'back.in(1.4)' }, 33.25);

  /* ---- orbiting spheres */
  const ob = track('s5.orb', { burst: 0, suck: 0 });
  tl.set(ob, { burst: 0, suck: 0 }, T0);
  tl.to(ob, { burst: 1, duration: 0.70, ease: 'expo.out' }, 29.5);
  tl.to(ob, { suck: 1, duration: 0.65, ease: 'power3.in' }, 33.2);

  /* ---- collapse core (radius in screen pixels) */
  const co = track('s5.core', { r: 0, sq: 0 });
  tl.set(co, { r: 0, sq: 0 }, T0);
  tl.to(co, { r: 60, duration: 0.30, ease: 'expo.out' }, 33.70);

  /* ---- fx */
  const fxp = track('s5.fx', { zoom: 0, chroma: 0, bloom: 0.15, print: 0.7, shake: 0, blur: 0.3, flash: 0, zx: CX, zy: CY });
  tl.set(fxp, { zoom: 0.5, chroma: 0, bloom: 0.15, print: 0.7, shake: 0, blur: 0.3, flash: 0, zx: CX, zy: CY }, T0);
  tl.to(fxp, { zoom: 0, duration: 0.60, ease: 'expo.out' }, 22.0);
  tl.to(fxp, { bloom: 0.35, duration: 2.05, ease: 'sine.inOut' }, 22.0);
  tl.to(fxp, { blur: 0.5, duration: 1.85, ease: 'sine.inOut' }, 22.0);
  tl.to(fxp, { zoom: 0.55, duration: 0.20, ease: 'expo.in' }, 23.85);
  tl.to(fxp, { blur: 1.0, duration: 0.20, ease: 'power2.out' }, 23.85);
  tl.to(fxp, { zx: 900, zy: 620, duration: 0.40, ease: 'expo.inOut' }, 23.85);
  tl.to(fxp, { chroma: 0.8, duration: 0.15, ease: 'power2.out' }, 23.90);
  tl.to(fxp, { shake: 0.3, duration: 0.12, ease: 'power2.out' }, 23.95);
  tl.to(fxp, { flash: 0.25, duration: 0.08, ease: 'power2.out' }, 24.00);
  tl.to(fxp, { zoom: 0, duration: 0.70, ease: 'expo.out' }, 24.05);
  tl.to(fxp, { chroma: 0, duration: 0.60, ease: 'expo.out' }, 24.05);
  tl.to(fxp, { blur: 0.35, duration: 0.65, ease: 'expo.out' }, 24.05);
  tl.to(fxp, { bloom: 0.7, duration: 2.55, ease: 'sine.inOut' }, 24.05);
  tl.to(fxp, { print: 0.3, duration: 0.40, ease: 'sine.inOut' }, 24.05);
  tl.to(fxp, { shake: 0, duration: 0.50, ease: 'expo.out' }, 24.07);
  tl.to(fxp, { flash: 0, duration: 0.35, ease: 'expo.out' }, 24.08);
  tl.to(fxp, { zx: CX, zy: CY, duration: 1.25, ease: 'sine.inOut' }, 24.25);
  tl.to(fxp, { blur: 0.6, duration: 0.90, ease: 'sine.inOut' }, 24.70);
  tl.to(fxp, { print: 0.18, duration: 9.15, ease: 'sine.inOut' }, 24.45);
  tl.to(fxp, { blur: 0.4, duration: 1.40, ease: 'sine.inOut' }, 25.60);
  tl.to(fxp, { bloom: 0.55, duration: 3.40, ease: 'sine.inOut' }, 26.60);
  tl.to(fxp, { blur: 0.3, duration: 3.00, ease: 'sine.inOut' }, 27.00);
  tl.to(fxp, { bloom: 0.75, duration: 3.50, ease: 'sine.inOut' }, 30.00);
  tl.to(fxp, { blur: 0.85, duration: 0.60, ease: 'sine.inOut' }, 33.00);
  tl.to(fxp, { zoom: 0.7, duration: 0.50, ease: 'power2.in' }, 33.50);
  tl.to(fxp, { bloom: 0.4, duration: 0.50, ease: 'sine.inOut' }, 33.50);
  tl.to(fxp, { print: 0.12, duration: 0.40, ease: 'sine.inOut' }, 33.60);
  tl.to(fxp, { blur: 0.5, duration: 0.40, ease: 'sine.inOut' }, 33.60);
  tl.to(fxp, { flash: 0.30, duration: 0.08, ease: 'power2.out' }, 33.90);
  tl.to(fxp, { flash: 0, duration: 0.10, ease: 'expo.out' }, 33.98);
}

/* ------------------------------------------------------------------ geometry of the targets */
function archPt(s, out) {
  const th = Math.PI * (1 - s);
  const c = Math.cos(th), sn = Math.sin(th), e = 0.769;
  out[0] = 1.95 * (c < 0 ? -1 : 1) * Math.pow(Math.abs(c), e);
  out[1] = 0.55 + 2.00 * Math.pow(Math.max(0, sn), e);
  out[2] = 0;
}
function loopPt(s, pre) {
  const ph = TAU * s - 0.4, tilt = 0.4, r = 3.45;
  const x0 = r * Math.cos(ph), y0 = r * Math.sin(ph) * Math.cos(tilt), z0 = r * Math.sin(ph) * Math.sin(tilt);
  const ca = Math.cos(pre), sa = Math.sin(pre);
  return [x0 * ca + z0 * sa, y0, -x0 * sa + z0 * ca];
}

/* ---- centre-line builders (write into out, no allocation) ---- */
function pString(i, s, t, out) {
  const S = STR[i];
  const dx = S.x1 - S.x0, dy = S.y1 - S.y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  let A = 0, n = 1, f = 18, dt = 0;
  for (let k = PLUCKS.length - 1; k >= 0; k--) {
    const P = PLUCKS[k];
    if (P.t > t || P.list.indexOf(i) < 0) continue;
    const t0 = P.t + (P.stagger ? i * P.stagger : 0);
    if (t0 > t) continue;
    A = P.A; n = P.n; f = P.f; dt = t - t0; break;
  }
  let lx = S.x0 + dx * s, ly = S.y0 + dy * s, lz = S.z;
  if (A > 0 && dt > 0) {
    const d = A * Math.exp(-3 * dt) * Math.sin(Math.PI * s * n) * Math.sin(TAU * f * dt);
    lx += nx * d * 0.8; ly += ny * d * 0.8; lz += d * 0.8;
  }
  const lift = K.swell;
  if (lift > 0) { const b = Math.sin(Math.PI * s); lz += lift * 1.6 * b; ly += lift * 0.7 * b; }
  const e = K.gm;
  out[0] = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
  out[1] = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
  out[2] = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
}
function pFlow(i, s, t, out) {
  const ph = i * 1.0472, ang = 0.62 + (i - 2.5) * 0.045;
  const dx = Math.cos(ang), dy = Math.sin(ang), px = -dy, py = dx;
  const off = (i - 2.5) * 0.62, sp = 0.55 + 0.10 * i, u = (s - 0.5) * 16;
  const w1 = Math.sin(u * 0.55 + t * sp + ph);
  const w2 = Math.sin(u * 0.95 - t * sp * 0.7 + ph * 1.7);
  const w3 = Math.sin(u * 0.31 + t * 0.4 + ph * 0.6);
  const q = off + 1.15 * w1 + 0.45 * w3;
  out[0] = dx * u + px * q;
  out[1] = dy * u + py * q + 0.55 * w2;
  out[2] = 1.1 + 0.95 * w2 + 0.45 * Math.sin(t * 0.5 + ph) + 0.10 * u * Math.sin(i * 2.1);
}
function pHelix(i, s, t, out) {
  const ph = i * TAU / 6;
  const ax = -3.4 + 6.8 * s + 0.35 * Math.sin(s * 4 + t * 0.5);
  const ay = -3.8 + 7.6 * s;
  const az = 0.7 * Math.sin(s * 3 - t * 0.4);
  const a = ph + s * TAU * 1.7 + t * 0.7;
  const r = 0.55 + 0.10 * Math.sin(s * 6 + t);
  const c = Math.cos(a) * r, sn = Math.sin(a) * r;
  out[0] = ax - 0.745 * c;
  out[1] = ay + 0.667 * c;
  out[2] = az + sn;
}
function pHead(i, s, t, out) {
  const e = K.hm;
  let lx, ly, lz;
  if (i < 3) {
    // Three-strand chrome cable braid, 0.16 above the band centre along its top edge.
    archPt(s, HA);
    archPt(Math.min(1, s + 0.004), HB); archPt(Math.max(0, s - 0.004), HC);
    let tx = HB[0] - HC[0], ty = HB[1] - HC[1];
    const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
    const nx = -ty, ny = tx;
    const a = TAU * 3.5 * s + TAU * i / 3 + t * 0.25 + K.wind * TAU * 4 * s;
    const r = 0.13 * (1 + 0.5 * K.wind);
    const c = Math.cos(a) * r, sn = Math.sin(a) * r;
    const off = 0.16;
    lx = HA[0] + nx * (off + c); ly = HA[1] + ny * (off + c); lz = sn;
  } else if (i === 3 || i === 4) {
    // Two neat 2.5-turn coils around the cup housing, just behind the chrome rim.
    const side = i === 3 ? -1 : 1;
    const tilt = 0.07, ca = Math.cos(tilt), sa = Math.sin(tilt);
    const ax = side * ca, ay = sa;
    const bx = -sa, by = side * ca;
    const pulse = K.pulse || 0;
    const cx = side * 1.95 + side * pulse, cy = -0.85;
    const axial = (s - 0.5) * 0.22 * (1 + 0.8 * K.wind);
    const rr = 1.27 * (1 + 0.10 * K.wind * Math.sin(s * 9 + i));
    const a = TAU * 2.5 * s + (i === 3 ? 0 : Math.PI) + K.wind * TAU * 1.5 * s;
    const c = Math.cos(a) * rr, sn = Math.sin(a) * rr;
    lx = cx + ax * (0.02 + axial) + bx * c;
    ly = cy + ay * (0.02 + axial) + by * c;
    lz = sn;
  } else {
    const p = K.loop(s); lx = p[0]; ly = p[1]; lz = p[2];
  }
  out[0] = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
  out[1] = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
  out[2] = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
}
function ribPoint(i, s, t, out) {
  let x, y, z;
  const fk = K.fk;
  if (fk <= 0) { pString(i, s, t, MA); x = MA[0]; y = MA[1]; z = MA[2]; }
  else if (fk >= 1) { pFlow(i, s, t, MB); x = MB[0]; y = MB[1]; z = MB[2]; }
  else {
    pString(i, s, t, MA); pFlow(i, s, t, MB);
    x = lerp(MA[0], MB[0], fk); y = lerp(MA[1], MB[1], fk); z = lerp(MA[2], MB[2], fk);
  }
  if (K.hk > 0) { pHelix(i, s, t, MC); x = lerp(x, MC[0], K.hk); y = lerp(y, MC[1], K.hk); z = lerp(z, MC[2], K.hk); }
  if (K.pk > 0) { pHead(i, s, t, MD); x = lerp(x, MD[0], K.pk); y = lerp(y, MD[1], K.pk); z = lerp(z, MD[2], K.pk); }
  out[0] = x; out[1] = y; out[2] = z;
}

/* ------------------------------------------------------------------ helpers */
function beatBurst(t, A, lam) {
  const m = Math.floor(t / BEAT), bp = t - m * BEAT, q = Math.exp(-lam * BEAT);
  return (A / lam) * ((m + 1) - Math.exp(-lam * bp) * (1 - Math.pow(q, m + 1)) / (1 - q));
}
export function usesCube(t) { return t >= 29.5 && t <= 33.8; }

/* Orbital pose is also evaluated in the past for the shrinking arc trails. */
function orbPose(i, t, pos) {
  const o = i % 3, O = ORBITS[o];
  const ap = seg(t, 29.5 + i * 0.045, 29.95 + i * 0.045, 'back.out(2.2)');
  const su = seg(t, 33.2 + (15 - i) * 0.018, 33.85 + (15 - i) * 0.018, 'power3.in');
  const sc = ORB_RAD[i] * ap * (1 - su);
  if (sc <= 0.00001) return 0;
  const th = ORB_PHASE[i] + ORB_SPEED[o] * t + beatBurst(t, 2.0, 6) * 0.5 + su * 5;
  const rad = lerp(3.5, O.r, ap) * (1 - su);
  const ct = Math.cos(th), st = Math.sin(th);
  pos.set(
    rad * (ct * O.u[0] + st * O.v[0]),
    rad * (ct * O.u[1] + st * O.v[1]),
    rad * (ct * O.u[2] + st * O.v[2])
  );
  return sc;
}

/* A large orb may pass behind a cup, never in front of it. */
function avoidCupFront(pos, scale) {
  const tan = Math.tan(camera.fov * DEG * 0.5);
  _tmpV.copy(pos).sub(camera.position);
  const depth = _tmpV.dot(_camFwd);
  if (depth <= 0.15) return;
  const pr = scale * (H * 0.5) / (tan * depth);
  if (pr * 2 <= 40) return;
  _proj.copy(pos).project(camera);
  const sx = (_proj.x * 0.5 + 0.5) * W, sy = (-_proj.y * 0.5 + 0.5) * H;
  for (let j = 0; j < 2; j++) {
    const cp = _cupW[j];
    _tmpV.copy(cp).sub(camera.position);
    const cd = _tmpV.dot(_camFwd);
    if (cd <= 0.15) continue;
    _cupProj.copy(cp).project(camera);
    const cx = (_cupProj.x * 0.5 + 0.5) * W, cy = (-_cupProj.y * 0.5 + 0.5) * H;
    const cr = 1.22 * (H * 0.5) / (tan * cd);
    const dx = sx - cx, dy = sy - cy, rr = cr + pr * 0.65;
    if (dx * dx + dy * dy < rr * rr && depth < cd - 0.03) {
      pos.addScaledVector(_camFwd, cd + scale + 0.30 - depth);
      return;
    }
  }
}

/* ------------------------------------------------------------------ update */
export function update(t) {
  const cam = read('s5.cam', t, CAM0);
  const g = read('s5.gtr', t, G0);
  const rb = read('s5.rib', t, RB0);
  const hpt = read('s5.hp', t, HP0);
  const co = read('s5.core', t, CO0);

  // camera
  camera.position.set(cam.px, cam.py, cam.pz);
  camera.up.set(0, 1, 0);
  camera.lookAt(cam.tx, cam.ty, cam.tz);
  if (cam.roll) camera.rotateZ(cam.roll);
  camera.fov = cam.fov;
  camera.aspect = W / H;
  camera.updateProjectionMatrix();

  // moving key light = light sweeps across the lacquer and chrome
  keyLight.position.set(4 + Math.sin(t * 0.7) * 3.2, 7, 6 + Math.cos(t * 0.5) * 2.4);

  // guitar
  gtrGroup.position.set(g.x, g.y, g.z);
  gtrGroup.rotation.set(g.rx, g.ry, g.rz);
  gtrGroup.scale.setScalar(Math.max(0.0001, g.s));
  gtrGroup.updateMatrix();
  gtrGroup.visible = t >= 21.9 && t < 26.9;

  // headphone sculpture
  const bob = Math.sin(t * 1.1) * 0.10 * smooth(28, 29, t) * (1 - smooth(33.2, 33.6, t));
  hpGroup.position.set(0, bob, 0);
  hpGroup.rotation.set(hpt.rx, hpt.ry, hpt.rz);
  hpGroup.scale.setScalar(Math.max(0.0001, hpt.scale));
  hpGroup.updateMatrix();
  hpGroup.visible = t >= 27.9 && t < 34.0;
  if (hpParts.setBandGrowth) hpParts.setBandGrowth(hpt.band || 0);
  for (let i = 0; i < hpPop.length; i++) {
    const p = hpPop[i], k = hpt['p' + i] || 0, s0 = p.s0;
    p.o.scale.set(s0.x * k, s0.y * k, s0.z * k);
  }
  const pulse = 0.07 * beat(t, 5) * smooth(29.8, 30.2, t) * (1 - smooth(33.2, 33.5, t));
  hpParts.cups[0].position.x = -1.95 - pulse;
  hpParts.cups[1].position.x = 1.95 + pulse;
  hpParts.cups[0].position.y = -0.85;
  hpParts.cups[1].position.y = -0.85;

  // ribbons
  const rVis = t >= 21.9 && t < 33.96;
  const gm = gtrGroup.matrix.elements, hm = hpGroup.matrix.elements;
  K.gm = gm; K.hm = hm; K.wind = rb.wind; K.pulse = pulse;
  for (let i = 0; i < 6; i++) {
    const r = ribbons[i];
    r.mesh.visible = rVis;
    if (!rVis) continue;
    // staggered reads of the same baked track = automatic echoes / stagger
    K.fk = clamp(read('s5.rib', t - i * 0.08, RB0).flow);
    K.hk = clamp(read('s5.rib', t - i * 0.05, RB0).helix);
    K.pk = clamp(read('s5.rib', t - i * 0.04, RB0).hp);
    const swell = seg(t, 25.5 + i * 0.08, 26.25 + i * 0.08, 'expo.out');
    K.swell = swell;
    if (i === 5) {
      const pre = t * 0.12;
      K.loop = lerpCurve((s) => loopPt(s, pre), (s) => loopPt(s, pre + 0.35), 0.5 + 0.5 * Math.sin(t * 0.3));
    }
    const flowW = lerp(0.02, 0.50, swell), flowT = lerp(0.008, 0.05, swell);
    const w = lerp(flowW, HEADW[i], K.pk), th = lerp(flowT, HEADT[i], K.pk);
    const turns = 1 + (i % 3);
    const fnCenter = (s) => { ribPoint(i, s, t, OUT[i]); return OUT[i]; };
    const fnW = (s) => w * (0.82 + 0.22 * Math.sin(Math.PI * s));
    const fnT = () => th;
    const fnTw = (s) => {
      const flowTw = swell * (turns * TAU * s + t * 0.35) + 0.2 * Math.sin(t * 0.4 + i);
      return lerp(flowTw, 0, K.pk) + K.wind * flowTw * 0.65;
    };
    r.set(fnCenter, fnW, fnT, fnTw, [0, 0, 1]);
  }

  // orbiting spheres: ringed moons, arc trails, and cup-front exclusion.
  camera.updateMatrixWorld();
  camera.getWorldDirection(_camFwd);
  for (let j = 0; j < 2; j++) hpParts.cups[j].getWorldPosition(_cupW[j]);
  for (let i = 0; i < 16; i++) {
    const m = orbMeshes[i];
    const sc = orbPose(i, t, _orbPos);
    const vis = sc > 0.0001;
    m.visible = vis;
    const rm = orbRings[i], trails = trailMeshes[i];
    if (rm) rm.visible = vis;
    if (!vis) {
      for (let k = 0; k < 6; k++) trails[k].visible = false;
      continue;
    }
    avoidCupFront(_orbPos, sc);
    m.position.copy(_orbPos);
    m.scale.setScalar(Math.max(0.0001, sc));
    m.rotation.set(t * 0.5 + i, t * 0.7, 0);
    if (rm) {
      rm.position.copy(_orbPos);
      rm.scale.setScalar(Math.max(0.0001, sc));
      rm.rotation.set(0.9 + i * 0.37, t * 0.22 + i * 0.4, 0.35 + i * 0.2);
    }
    for (let k = 0; k < 6; k++) {
      const tr = trails[k];
      const ts = orbPose(i, t - (k + 1) * 0.032, _orbPast);
      if (ts <= 0.0001) { tr.visible = false; continue; }
      tr.visible = true;
      tr.position.copy(_orbPast);
      tr.scale.setScalar(Math.max(0.0001, ts * (1 - (k + 1) / 7) * 0.55));
      tr.rotation.copy(m.rotation);
    }
  }
  for (let o = 0; o < 3; o++) {
    const m = orbitRings[o];
    const ap = smooth(29.5, 30.2, t) * (1 - smooth(33.2, 33.8, t));
    m.visible = ap > 0.01;
    m.material.opacity = 0.22 * ap;
  }

  // collapse core sphere (radius tracked in screen pixels -> always 60 px at 34.0)
  const cVis = t >= 33.55 && t <= 34.0;
  coreMesh.visible = cVis;
  if (cVis) {
    const dist = camera.position.length();
    const halfH = Math.tan(camera.fov * 0.5 * DEG) * dist;
    const rW = (co.r / 540) * halfH;
    const j = Math.exp(-3 * Math.max(0, t - 33.7));
    const sq = 1 + 0.25 * j * Math.sin(t * 42) + 0.06 * beat(t, 6);
    coreMesh.position.set(0, 0, 0);
    coreMesh.scale.set(rW * sq, rW / sq, rW);
    coreMesh.rotation.set(t * 0.7, t * 1.1, 0);
  }

  // cube camera at the sculpture centre + envMap swap on the cup shells only
  const uc = usesCube(t);
  cubeCam.position.set(0, hpGroup.position.y, 0);
  cubeCam.updateMatrixWorld();
  if (uc !== lastCube) {
    const sm = hpParts.shellMat;
    sm.envMap = uc ? cubeRT.texture : envMap;
    sm.needsUpdate = true;
    lastCube = uc;
  }
}

/* ------------------------------------------------------------------ 2D backdrop */
export function draw(ctx, t) {
  ctx.save();
  if (t < 24.05) { drawIvory(ctx, t); ivoryGraphics(ctx, t); }
  else { drawViolet(ctx, t); violetGraphics(ctx, t); }
  if (t >= 24.05 && t < 24.45) handoverIris(ctx, t);
  ctx.restore();
}

function ivoryGraphics(ctx, t) {
  const k1 = seg(t, 22.0, 22.55, 'expo.out');
  const k2 = seg(t, 22.5, 23.05, 'expo.out');
  const k3 = seg(t, 23.0, 23.55, 'expo.out');
  if (k1 <= 0 && k2 <= 0 && k3 <= 0) return;
  ctx.save();
  // bold sliding stripes
  if (k3 > 0) {
    ctx.save();
    ctx.translate(CX, CY); ctx.rotate(-0.18);
    const x = -1400 + k3 * 1500;
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 ? alpha(C.violet, 0.85) : alpha(C.ink, 0.85);
      ctx.fillRect(x, 330 + i * 86, 2600, 44);
    }
    ctx.restore();
  }
  // blue disc + groove rings + arc lettering
  if (k1 > 0) {
    const r = 430 * k1;
    circle(ctx, CX, CY, r, alpha(C.blue, 0.92));
    for (let j = 1; j <= 4; j++) ring(ctx, CX, CY, r * (0.25 + j * 0.16), 1.5, alpha(C.ice, 0.18));
    ctx.save();
    ctx.globalAlpha = k1;
    arcText(ctx, 'THE ART OF SOUND · SIDE A · 33 1/3 RPM · STEREO · ', CX, CY, r + 52, -Math.PI / 2 + t * 0.05,
      { font: '700 26px Grotesk', fill: C.ink, spacing: 5 });
    ctx.restore();
  }
  // violet ring slides in from the right
  if (k2 > 0) {
    const x = CX + (1 - k2) * 760;
    ring(ctx, x, CY, 520, 30, alpha(C.violet, 0.9));
    ring(ctx, x, CY, 560, 3, alpha(C.ink, 0.5));
  }
  if (ivoryPrint && k3 > 0) {
    ctx.save(); ctx.globalAlpha = k3; ctx.drawImage(ivoryPrint, 0, 0); ctx.restore();
  }
  // The cut to violet is prepared by a real shape: the blue disc fills the frame.
  const hk = seg(t, 23.80, 24.05, 'expo.in');
  if (hk > 0) circle(ctx, CX, CY, lerp(430 * k1, 1250, hk), C.blue);
  ctx.restore();
}

/* Blue full frame -> violet iris opening from the centre. No cross-fade. */
function handoverIris(ctx, t) {
  const k = seg(t, 24.05, 24.45, 'expo.out');
  const r = 1250 * k;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  if (r > 0.5) { ctx.moveTo(CX + r, CY); ctx.arc(CX, CY, r, 0, TAU, true); }
  ctx.fillStyle = C.blue;
  ctx.fill('evenodd');
  ctx.restore();
}

function violetGraphics(ctx, t) {
  // Everything contracts to the centre for the collapse; there is no global alpha fade.
  const suck = seg(t, 33.2, 33.9, 'power3.in');
  const contract = 1 - suck;
  if (contract <= 0.0001) return;
  const bp = beat(t, 4);
  ctx.save();
  ctx.translate(CX, CY); ctx.scale(contract, contract); ctx.translate(-CX, -CY);

  // soft glow blobs
  const blobs = [
    [CX + Math.sin(t * 0.21) * 300, CY + Math.cos(t * 0.17) * 180, 620, C.blue, 0.30],
    [CX - 420 + Math.sin(t * 0.13) * 120, CY + 260, 520, C.violet, 0.35],
    [CX + 520, CY - 300 + Math.cos(t * 0.19) * 100, 460, C.lilac, 0.18]
  ];
  for (const b of blobs) {
    const g = ctx.createRadialGradient(b[0], b[1], 0, b[0], b[1], b[2]);
    g.addColorStop(0, alpha(b[3], b[4])); g.addColorStop(1, alpha(b[3], 0));
    ctx.fillStyle = g; ctx.fillRect(b[0] - b[2], b[1] - b[2], b[2] * 2, b[2] * 2);
  }

  // Very large pre-rendered halftone gradient in a corner.
  if (violetPrint) {
    ctx.save(); ctx.globalAlpha = 0.62; ctx.drawImage(violetPrint, 0, 0); ctx.restore();
  }

  // Seven plucked standing-wave strings across the whole frame, 24.05-28.5.
  const lineK = smooth(24.05, 24.35, t) * (1 - smooth(28.1, 28.5, t));
  if (lineK > 0) {
    for (let i = 0; i < 7; i++) {
      const base = 150 + i * 125;
      const amp = (10 + 50 * hash(i * 5.17)) * lineK;
      const n = 1 + (i % 3);
      let env = 0.10 * Math.sin(t * 2.1 + i);
      for (const P of PLUCKS) {
        if (t <= P.t) continue;
        const dt = t - P.t;
        env += P.A * 4.5 * Math.exp(-2.4 * dt) * Math.sin(TAU * (9 + i * 1.7) * dt);
      }
      env = clamp(env, -1, 1);
      ctx.beginPath();
      for (let j = 0; j <= 96; j++) {
        const u = j / 96, x = -40 + u * (W + 80);
        const y = base + amp * env * Math.sin(Math.PI * u * n) + 3 * lineK * Math.sin(u * TAU * 2 + t * 1.3 + i);
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.lineWidth = 2 + (i % 3);
      ctx.lineCap = 'round';
      ctx.strokeStyle = alpha(STRING_COLS[i % 3], 0.42 * lineK);
      ctx.stroke();
    }
  }

  // Giant loudspeaker / sunburst disc behind the hero. Scale, never opacity, collapses it.
  const grow = seg(t, 29.5, 30.1, 'expo.out');
  if (grow > 0.0001) {
    const ps = 1 + 0.035 * beat(t, 5);
    ctx.save();
    ctx.translate(CX, CY);
    ctx.scale(grow * ps, grow * ps);
    ctx.rotate(t * 0.045);
    circle(ctx, 0, 0, 400, alpha(C.blue, 0.90));
    for (let i = 0; i < 48; i++) {
      const a = i / 48 * TAU;
      const len = 30 + 120 * spectrum(i, 48, t);
      const r0 = 420, r1 = r0 + len;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineWidth = 7 + (i % 4) * 1.5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = alpha(DISC_COLS[i % 3], 0.86);
      ctx.stroke();
    }
    ring(ctx, 0, 0, 360, 1.4, alpha(C.ice, 0.28));
    ring(ctx, 0, 0, 400, 2.0, alpha(C.ice, 0.38));
    ring(ctx, 0, 0, 575, 1.2, alpha(C.lilac, 0.24));
    ctx.restore();
  }

  // rotating thin ring segments
  for (let i = 0; i < 6; i++) {
    const r = 280 + i * 95, a0 = t * (0.12 + 0.03 * i) + i * 1.7, span = 0.5 + 0.5 * hash(i * 3.1);
    ctx.beginPath(); ctx.arc(CX, CY, r, a0, a0 + span);
    ctx.lineWidth = 1.2 + (i % 3) * 0.8; ctx.strokeStyle = alpha(i % 2 ? C.ice : C.silver, 0.22); ctx.stroke();
  }
  // big outlined concentric arcs breathing on the beat
  for (let i = 0; i < 4; i++) {
    ctx.beginPath(); ctx.arc(CX, CY, 180 + i * 150 + bp * 40, 0, TAU);
    ctx.lineWidth = 2; ctx.strokeStyle = alpha(C.lilac, 0.14); ctx.stroke();
  }
  // sparkles
  for (let i = 0; i < 16; i++) {
    const x = hash(i * 1.37) * W, y = hash(i * 2.71) * H;
    const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.4 + i * 1.9));
    star4(ctx, x, y, (5 + 16 * hash(i * 4.3)) * (0.7 + 0.5 * bp), alpha(C.ice, 0.5 * tw), 0.18, t * 0.3 + i);
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ fx */
export function fx(t) {
  const f = read('s5.fx', t, FX0);
  const b = beat(t, 9);
  const chromeK = smooth(25.6, 26.6, t) * (1 - smooth(33.4, 34, t));
  const pulseK = smooth(23.6, 24.1, t) * (1 - smooth(33.4, 34, t));
  return {
    zoom: clamp(f.zoom + 0.05 * b * chromeK),
    zx: f.zx, zy: f.zy,
    chroma: clamp(f.chroma + 0.25 * b * pulseK),
    shake: f.shake,
    flash: f.flash,
    bloom: f.bloom,
    print: f.print,
    blur: f.blur
  };
}
