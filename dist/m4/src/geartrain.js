// geartrain.js — 8-speed planetary automatic (ZF 8HP inspired).
// Axis: +X, at y = 0.33, z = 0. x decreases toward the rear.
// All rotating geometry is authored axis-local (about the X axis through the
// origin); each member group is placed at (0, 0.33, 0) so its rotation.x turns
// about the real crankshaft axis. The outer piece group stays at the origin.
import * as THREE from 'three';
import { seg, lathe, cyl, ring, box, mergeGeos, at, mesh, lerp } from './geo.js';
import { gear, bolt, boltRing } from './elements.js';
import { M } from './materials.js';

const AXIS_Y = 0.33;          // crankshaft / gearbox axis height
const GW = 0.026;             // gear face width
const RING_PITCH = 0.088;     // every ring gear pitch radius
const RIM_OUTER = 0.098;      // ring gear outer body radius
const SUN_BORE = 0.0265;      // clearance over the outermost nested shaft
const PIN_R = 0.006;
const PACK_N = 5;             // friction discs per pack (5 + 5 steel)
const DISC_T = 0.0015;
const PITCH_OPEN = 0.0026;    // disc centre distance, open
const PITCH_CLOSED = 0.0019;  // disc centre distance, closed
const _m = new THREE.Matrix4();

// Thin-walled cylinder with axial windows (arc segments), absolute x0..x1.
function windowedDrum(x0, x1, rIn, rOut, nWin = 4) {
  const winFrac = 0.30;
  const period = (Math.PI * 2) / nWin;
  const arc = period * (1 - winFrac);
  const prof = [[x0, rIn], [x1, rIn], [x1, rOut], [x0, rOut]];
  const parts = [];
  for (let k = 0; k < nWin; k++) {
    const a0 = k * period + (period * winFrac) / 2;
    parts.push(lathe(prof, {
      axis: 'x', segs: seg(12), crease: 0.6, closed: true, arc: [a0, a0 + arc],
    }));
  }
  return mergeGeos(parts);
}

// Carrier: two windowed plates (front/rear of the planet plane) joined by pins
// that pass through the planet bores. Axis-local, baked at absolute x.
function carrierGeometry(x, n, d) {
  const half = GW / 2 + 0.008;          // plate centre offset from gear plane
  const plateT = 0.006;
  const xf = x + half, xr = x - half;
  const rHub = 0.030, bossR = 0.012, armW = 0.016;
  const pinLen = (xf - xr) + plateT;
  const geos = [];
  for (const xp of [xf, xr]) {
    const hub = cyl(rHub, plateT, { axis: 'x', segs: seg(32) });
    at(hub, { x: xp });
    geos.push(hub);
    for (let i = 0; i < n; i++) {
      const th = (i * Math.PI * 2) / n;
      const rOut = d + 0.010;
      const L = rOut - rHub;
      const midR = rHub + L / 2;
      const arm = box(plateT, L, armW, 0.002, 2); // long axis Y -> radial
      at(arm, { rx: th, x: xp, y: midR * Math.cos(th), z: midR * Math.sin(th) });
      geos.push(arm);
      const boss = cyl(bossR, plateT, { axis: 'x', segs: seg(20) });
      at(boss, { x: xp, y: d * Math.cos(th), z: d * Math.sin(th) });
      geos.push(boss);
    }
  }
  for (let i = 0; i < n; i++) {
    const th = (i * Math.PI * 2) / n;
    const pin = cyl(PIN_R, pinLen, { axis: 'x', segs: seg(16), bevel: 0.0005 });
    at(pin, { x, y: d * Math.cos(th), z: d * Math.sin(th) });
    geos.push(pin);
  }
  return mergeGeos(geos);
}

// One planetary set. Phasing (angles about +X, from +Y toward +Z): with sun
// phase 0 and planets at theta_i = i*2PI/n, each planet must show a GAP to the
// sun tooth on the line of centres and a TOOTH into the ring gap. Solving the
// external sun/planet condition (sunPhase + planetPhase = 1/2 tooth) for the
// planet tooth-0 angle gives phaseP(i); the ring phase then satisfies the
// internal ring/planet condition (ringPhase - planetPhaseOut = 1/2 tooth).
// (zs+zr)/n integer makes the residual identical for every planet, so one ring
// phase works for all of them.
function addPlanetSet(set, setIndex, members, planetSpinners) {
  const { x, zs, zr, n } = set;
  const m = (RING_PITCH * 2) / zr;       // module: ring pitch radius = 0.088
  const rs = (zs * m) / 2;
  const zp = (zr - zs) / 2;
  const rp = (zp * m) / 2;
  const d = rs + rp;                     // planet centre distance
  const tauS = (Math.PI * 2) / zs;
  const tauR = (Math.PI * 2) / zr;
  const tauP = (Math.PI * 2) / zp;
  const step = (Math.PI * 2) / n;
  const sunBore = Math.min(SUN_BORE, rs - 1.25 * m - 0.0035);

  const phaseP = (i) => {
    const th = i * step;
    return th + Math.PI - 0.5 * tauP + (tauP / tauS) * th;
  };
  const phaseR = tauR * (phaseP(0) / tauP - 0.5);

  // Sun (gold) — member set.sun
  const sunGeo = gear({ teeth: zs, module: m, width: GW, bore: sunBore, phase: 0 });
  at(sunGeo, { x });
  members[set.sun].add(mesh(sunGeo, M.gold, `sun-set${setIndex + 1}`));

  // Ring (darkSteel, internal) — member set.ring
  const ringGeo = gear({ teeth: zr, module: m, width: GW, internal: true, rimOuter: RIM_OUTER, phase: phaseR });
  at(ringGeo, { x });
  members[set.ring].add(mesh(ringGeo, M.darkSteel, `ring-set${setIndex + 1}`));

  // Carrier (steel) — member set.carrier
  const carGeo = carrierGeometry(x, n, d);
  members[set.carrier].add(mesh(carGeo, M.steel, `carrier-set${setIndex + 1}`));

  // Planets (machinedAlu): pivot is a child of the carrier, spin child of pivot.
  for (let i = 0; i < n; i++) {
    const th = i * step;
    const pivot = new THREE.Group();
    pivot.name = `planet-pivot-${setIndex + 1}-${i}`;
    pivot.position.set(x, d * Math.cos(th), d * Math.sin(th));
    members[set.carrier].add(pivot);
    const spin = new THREE.Group();
    spin.name = `planet-spin-${setIndex + 1}-${i}`;
    pivot.add(spin);
    const pGeo = gear({ teeth: zp, module: m, width: GW, bore: PIN_R + 0.0002, phase: phaseP(i) });
    spin.add(mesh(pGeo, M.machinedAlu, `planet-${setIndex + 1}-${i}`));
    planetSpinners.push({ g: spin, set: setIndex });
  }
}

// Multi-plate shift pack: 5 friction + 5 steel discs on instanced meshes, plus
// a private emissive ring indicator. Static housing; only the disc pitch and
// the indicator emissive are driven by S.clutch.
function clutchPack(root, key, x) {
  const fricGeo = ring(0.030, 0.095, DISC_T, { axis: 'x', segs: seg(40), bevel: 0.0004 });
  const steelGeo = ring(0.030, 0.088, DISC_T, { axis: 'x', segs: seg(40), bevel: 0.0004 });
  const fric = new THREE.InstancedMesh(fricGeo, M.friction, PACK_N);
  fric.name = `clutch-${key}-friction`;
  const steel = new THREE.InstancedMesh(steelGeo, M.steel, PACK_N);
  steel.name = `clutch-${key}-steel`;
  for (const im of [fric, steel]) {
    im.castShadow = true; im.receiveShadow = true;
    im.frustumCulled = false;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(im);
  }
  const indMat = new THREE.MeshStandardMaterial({
    color: 0x2a2c2e, roughness: 0.45, metalness: 0.3,
    emissive: 0xff7a1a, emissiveIntensity: 0,
  });
  const tor = new THREE.TorusGeometry(0.102, 0.0022, seg(10), seg(64));
  tor.rotateY(Math.PI / 2);              // torus axis -> X
  tor.translate(x, AXIS_Y, 0);
  const ind = mesh(tor, indMat, `clutch-${key}-indicator`);
  ind.castShadow = false;
  root.add(ind);
  const pack = { key, x, fric, steel, indMat };
  posePack(pack, 0);
  return pack;
}

function posePack(pack, c) {
  const pitch = lerp(PITCH_OPEN, PITCH_CLOSED, c);
  const half = (2 * PACK_N - 1) / 2;     // 4.5 -> discs centred on pack.x
  for (let i = 0; i < PACK_N; i++) {
    _m.makeTranslation(pack.x + (2 * i - half) * pitch, AXIS_Y, 0);
    pack.fric.setMatrixAt(i, _m);
    _m.makeTranslation(pack.x + (2 * i + 1 - half) * pitch, AXIS_Y, 0);
    pack.steel.setMatrixAt(i, _m);
  }
  pack.fric.instanceMatrix.needsUpdate = true;
  pack.steel.instanceMatrix.needsUpdate = true;
  pack.indMat.emissiveIntensity = 2.2 * c;
}

export function buildGearTrain() {
  const root = new THREE.Group();
  root.name = 'gear-train';

  const memberNames = ['s12', 'r1', 'c1r4', 'c2', 'r2s3', 'c3', 'r3s4', 'c4'];
  const members = {};
  const memberRotors = [];
  for (const name of memberNames) {
    const g = new THREE.Group();
    g.name = `member-${name}`;
    g.position.set(0, AXIS_Y, 0);        // rotate about the real axis
    root.add(g);
    members[name] = g;
    memberRotors.push({ g, key: name });
  }
  const planetSpinners = [];

  const sets = [
    { x: 0.795, zs: 48, zr: 96, n: 4, sun: 's12', ring: 'r1', carrier: 'c1r4' },
    { x: 0.715, zs: 54, zr: 96, n: 3, sun: 's12', ring: 'r2s3', carrier: 'c2' },
    { x: 0.560, zs: 69, zr: 111, n: 4, sun: 'r2s3', ring: 'r3s4', carrier: 'c3' },
    { x: 0.450, zs: 24, zr: 96, n: 4, sun: 'r3s4', ring: 'c1r4', carrier: 'c4' },
  ];
  sets.forEach((s, i) => addPlanetSet(s, i, members, planetSpinners));

  // Nested windowed connecting shafts (outer -> inner), all sun bores 0.0265.
  members.s12.add(mesh(windowedDrum(0.688, 0.818, 0.020, 0.026, 4), M.steel, 'shaft-s12'));
  members.c1r4.add(mesh(windowedDrum(0.438, 0.774, 0.013, 0.015, 5), M.steel, 'shaft-c1r4'));
  members.r2s3.add(mesh(windowedDrum(0.548, 0.727, 0.007, 0.012, 4), M.steel, 'shaft-r2s3'));
  members.r3s4.add(mesh(windowedDrum(0.438, 0.572, 0.002, 0.006, 3), M.steel, 'shaft-r3s4'));
  members.r1.add(mesh(windowedDrum(0.735, 0.782, 0.086, 0.094, 4), M.darkSteel, 'drum-r1'));
  members.c3.add(mesh(windowedDrum(0.498, 0.545, 0.026, 0.034, 4), M.steel, 'drum-c3'));

  // Input shaft: torque converter (x ~ 1.03) to carrier c2.
  members.c2.add(mesh(windowedDrum(0.736, 1.030, 0.020, 0.030, 5), M.steel, 'input-shaft'));
  const inFlange = cyl(0.055, 0.012, { axis: 'x', segs: seg(40), bevel: 0.001 });
  at(inFlange, { x: 0.985 });
  members.c2.add(mesh(inFlange, M.steel, 'input-flange'));

  // Output shaft + flange at x = 0.28 on c4 (bronze).
  members.c4.add(mesh(windowedDrum(0.280, 0.429, 0.018, 0.026, 4), M.bronze, 'output-shaft'));
  const outFlange = cyl(0.060, 0.014, { axis: 'x', segs: seg(48), bevel: 0.001 });
  at(outFlange, { x: 0.280 });
  members.c4.add(mesh(outFlange, M.bronze, 'output-flange'));
  const boltGeo = bolt(0.006, 0.008);
  const outBolts = boltRing(6, 0.045, boltGeo, { axis: 'x' });
  at(outBolts, { x: 0.287 });
  members.c4.add(mesh(outBolts, M.zinc, 'output-flange-bolts'));

  // Shift elements (static housing, animated disc pitch + indicator).
  const packs = [
    clutchPack(root, 'A', 0.838),
    clutchPack(root, 'B', 0.757),
    clutchPack(root, 'C', 0.640),
    clutchPack(root, 'D', 0.505),
    clutchPack(root, 'E', 0.610),
  ];

  // Anchor: top of the outer body of the set-1 ring gear (car coordinates).
  const anchor = new THREE.Vector3(0.795, AXIS_Y + RIM_OUTER, 0);

  function update(S /*, dt */) {
    for (const r of memberRotors) r.g.rotation.x = S.gs[r.key];
    for (const p of planetSpinners) p.g.rotation.x = S.gs.planets[p.set];
    for (const pack of packs) posePack(pack, S.clutch[pack.key]);
  }

  return [{ id: 'gear-train', pieces: [{ group: root, side: 0 }], anchor, update }];
}
