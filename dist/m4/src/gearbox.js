import * as THREE from 'three';
import { seg, lathe, cyl, ring, box, tube, plate, mergeGeos, at, roundPoly, mesh } from './geo.js';
import { bolt, boltRing, spring } from './elements.js';
import { M } from './materials.js';
import { buildGearTrain } from './geartrain.js';

const AXIS_Y = 0.33;
const CONV_X0 = 0.865, CONV_X1 = 1.02;
const CONV_XC = (CONV_X0 + CONV_X1) / 2;
const CONV_H = (CONV_X1 - CONV_X0) / 2;

/* ------------------------------------------------------------------ */
/* 1. Torque converter                                                 */
/* ------------------------------------------------------------------ */
function buildConverter() {
  const outer = new THREE.Group();
  outer.name = 'torque-converter';

  const shellPivot = new THREE.Group();
  shellPivot.name = 'converter-shell-pivot';
  shellPivot.position.set(CONV_XC, AXIS_Y, 0);
  outer.add(shellPivot);

  const turbinePivot = new THREE.Group();
  turbinePivot.name = 'converter-turbine-pivot';
  turbinePivot.position.set(CONV_XC, AXIS_Y, 0);
  outer.add(turbinePivot);

  const statorGroup = new THREE.Group();
  statorGroup.name = 'converter-stator';
  statorGroup.position.set(CONV_XC, AXIS_Y, 0);
  outer.add(statorGroup);

  // --- welded shell (270 deg cut-out) + impeller, rotates with crank ---
  const h = CONV_H;
  const Rout = 0.128, Rin = 0.118, t = 0.008;
  const shellProfile = [
    [ h, 0.000], [ h, 0.085], [ h-0.005, 0.110], [ h-0.020, 0.124],
    [ 0.000, Rout], [ -h+0.020, 0.124], [ -h+0.005, 0.110], [ -h, 0.122],
    [ -h, Rin], [ -h+0.010, Rin], [ 0.000, Rin], [ h-0.020, Rin],
    [ h-t, Rin], [ h-t, 0.000]
  ];
  const shellGeo = lathe(shellProfile, { axis:'x', segs: seg(96), crease:0.5, closed:true, arc:[0, Math.PI*1.5] });

  // cap the two cut faces so the shell reads as a solid
  const capGeos = [];
  for (const a of [0, Math.PI*1.5]) {
    const cap = plate(shellProfile, 0.002, { axis:'z', bevel:0 });
    at(cap, { rx:a });
    capGeos.push(cap);
  }

  // weld seam at the front rim
  const seam = ring(0.080, 0.086, 0.003, { axis:'x', segs: seg(64) });
  at(seam, { x: h-0.002 });

  // balance weights on the outer band
  const weightGeos = [];
  for (const a of [0.5, 1.5, 2.5, 3.5, 4.2]) {
    const w = box(0.018, 0.010, 0.014, 0.002);
    at(w, { rx:a, x:-0.01, y:Rout*Math.cos(a), z:Rout*Math.sin(a) });
    weightGeos.push(w);
  }

  // drive lugs on the front face
  const lugGeos = [];
  for (const a of [0.6, 2.1, 3.6]) {
    const lug = box(0.020, 0.016, 0.020, 0.003);
    const r = 0.070;
    at(lug, { rx:a, x:h+0.008, y:r*Math.cos(a), z:r*Math.sin(a) });
    lugGeos.push(lug);
  }

  // pilot on the front centre
  const pilot = cyl(0.030, 0.030, { axis:'x', segs: seg(32) });
  at(pilot, { x: h+0.012 });

  // impeller hub + curved blades (welded to the shell)
  const impHub = cyl(0.045, 0.060, { axis:'x', segs: seg(48) });
  at(impHub, { x: 0.045 });
  const impOutline = roundPoly([[0.060,0.048],[0.020,0.116],[0.005,0.116],[0.045,0.048]], 0.003);
  const Nimp = seg(24);
  const impBlades = [];
  for (let i=0;i<Nimp;i++) {
    const b = plate(impOutline, 0.0025, { axis:'z', bevel:0 });
    at(b, { rx: i*Math.PI*2/Nimp });
    impBlades.push(b);
  }

  const shellMerged = mergeGeos([shellGeo, ...capGeos, seam, pilot, impHub, ...weightGeos, ...lugGeos, ...impBlades]);
  shellPivot.add(mesh(shellMerged, M.darkSteel, 'converter-shell'));

  // --- turbine wheel, rotates with S.turbine ---
  const turbHub = cyl(0.040, 0.060, { axis:'x', segs: seg(48) });
  at(turbHub, { x: -0.045 });
  const turbFront = ring(0.045, 0.115, 0.004, { axis:'x', segs: seg(64) });
  at(turbFront, { x: -0.005 });
  const turbOutline = roundPoly([[-0.070,0.045],[-0.012,0.114],[-0.028,0.114],[-0.0775,0.045]], 0.003);
  const Nturb = seg(20);
  const turbBlades = [];
  for (let i=0;i<Nturb;i++) {
    const b = plate(turbOutline, 0.0025, { axis:'z', bevel:0 });
    at(b, { rx: i*Math.PI*2/Nturb });
    turbBlades.push(b);
  }
  turbinePivot.add(mesh(mergeGeos([turbHub, turbFront, ...turbBlades]), M.machinedAlu, 'converter-turbine'));

  // lock-up clutch disc with damper springs (carried by the turbine)
  const clutchDisc = ring(0.050, 0.105, 0.005, { axis:'x', segs: seg(64) });
  at(clutchDisc, { x: 0.020 });
  const clutchHub = cyl(0.045, 0.020, { axis:'x', segs: seg(48) });
  at(clutchHub, { x: 0.020 });
  const damperBase = spring(0.010, 0.0018, 5, { segs: 64, radial: 6 });
  damperBase.userData.setHeight(0.028);
  const damperGeos = [];
  const Ndam = 6;
  for (let i=0;i<Ndam;i++) {
    const th = i*Math.PI*2/Ndam;
    const d = damperBase.clone();
    const r0 = 0.070;
    at(d, { rx:th, x:0.015, y:r0*Math.cos(th), z:r0*Math.sin(th) });
    damperGeos.push(d);
  }
  turbinePivot.add(mesh(mergeGeos([clutchDisc, clutchHub, ...damperGeos]), M.darkSteel, 'converter-lockup-clutch'));

  // --- stator (one-way, static) ---
  const statorHub = cyl(0.028, 0.050, { axis:'x', segs: seg(40) });
  at(statorHub, { x: 0.000 });
  const statorRing = ring(0.020, 0.032, 0.010, { axis:'x', segs: seg(40) });
  at(statorRing, { x: -0.020 });
  const stOutline = roundPoly([[0.025,0.028],[-0.020,0.060],[-0.032,0.060],[0.012,0.028]], 0.002);
  const Nst = seg(14);
  const stBlades = [];
  for (let i=0;i<Nst;i++) {
    const b = plate(stOutline, 0.0022, { axis:'z', bevel:0 });
    at(b, { rx: i*Math.PI*2/Nst });
    stBlades.push(b);
  }
  statorGroup.add(mesh(mergeGeos([statorHub, statorRing, ...stBlades]), M.castAlu, 'converter-stator'));

  const anchor = new THREE.Vector3(CONV_XC, AXIS_Y, Rout);
  return {
    id: 'torque-converter',
    pieces: [{ group: outer, side: 0 }],
    anchor,
    update(S) {
      // S.crank is a positive time-like angle; the engine turns clockwise
      // seen from the front, i.e. negative about +X. S.turbine is a real
      // rotation angle about +X and is used unchanged.
      shellPivot.rotation.x = -S.crank;
      turbinePivot.rotation.x = S.turbine;
    }
  };
}

/* ------------------------------------------------------------------ */
/* 2. Gearbox casing                                                   */
/* ------------------------------------------------------------------ */
function buildCasing() {
  const outer = new THREE.Group();
  outer.name = 'gearbox-casing';

  const bodyGeos = [], boltGeos = [], rubberGeos = [], plasticGeos = [], steelGeos = [], blackGeos = [];

  // bell housing, open to the front
  const bellProfile = [
    [1.03,0.185],[1.00,0.180],[0.95,0.165],[0.90,0.150],[0.86,0.135],
    [0.86,0.127],[0.90,0.142],[0.95,0.157],[1.00,0.172],[1.03,0.177]
  ];
  const bell = lathe(bellProfile, { axis:'x', segs: seg(96), crease:0.5, closed:true });
  at(bell, { y: AXIS_Y });
  bodyGeos.push(bell);

  // main case
  const mainProfile = [
    [0.86,0.128],[0.70,0.120],[0.55,0.110],[0.40,0.100],[0.33,0.095],
    [0.33,0.089],[0.40,0.094],[0.55,0.104],[0.70,0.114],[0.86,0.122]
  ];
  const main = lathe(mainProfile, { axis:'x', segs: seg(96), crease:0.5, closed:true });
  at(main, { y: AXIS_Y });
  bodyGeos.push(main);

  // tail housing
  const tailProfile = [
    [0.33,0.095],[0.31,0.085],[0.30,0.075],
    [0.30,0.069],[0.31,0.079],[0.33,0.089]
  ];
  const tail = lathe(tailProfile, { axis:'x', segs: seg(72), crease:0.5, closed:true });
  at(tail, { y: AXIS_Y });
  bodyGeos.push(tail);

  // ring ribs
  for (const x of [0.80, 0.72, 0.64, 0.56, 0.48, 0.40]) {
    const tt = (0.86 - x) / (0.86 - 0.33);
    const r = 0.128 - tt*0.033;
    const rib = ring(r, r+0.006, 0.008, { axis:'x', segs: seg(72) });
    at(rib, { x, y: AXIS_Y });
    bodyGeos.push(rib);
  }
  // longitudinal ribs
  for (const a of [0, Math.PI/3, 2*Math.PI/3, Math.PI, 4*Math.PI/3, 5*Math.PI/3]) {
    const pts = [
      [0.85, AXIS_Y + 0.128*Math.cos(a), 0.128*Math.sin(a)],
      [0.34, AXIS_Y + 0.096*Math.cos(a), 0.096*Math.sin(a)]
    ];
    bodyGeos.push(tube(pts, 0.004, { segs: 12, radial: 6 }));
  }

  // bolt flange: 11 bosses + bolts
  const Nb = 11, flangeR = 0.178;
  for (let i=0;i<Nb;i++) {
    const a = i*Math.PI*2/Nb;
    const boss = cyl(0.013, 0.015, { axis:'x', segs: seg(20) });
    at(boss, { x:1.0325, y: AXIS_Y + flangeR*Math.cos(a), z: flangeR*Math.sin(a) });
    bodyGeos.push(boss);
  }
  const bolts = boltRing(Nb, flangeR, bolt(0.008, 0.012, { washer:true }), { axis:'x', phase:0, offset:0 });
  at(bolts, { x:1.03, y: AXIS_Y });
  boltGeos.push(bolts);

  // output seal
  const seal = ring(0.020, 0.045, 0.010, { axis:'x', segs: seg(40) });
  at(seal, { x:0.30, y: AXIS_Y });
  rubberGeos.push(seal);

  // rubber mount + cross-member bracket at x = 0.42 (+Z side)
  const mountRubber = cyl(0.028, 0.050, { axis:'z', segs: seg(24) });
  at(mountRubber, { x:0.42, y:0.28, z:0.115 });
  rubberGeos.push(mountRubber);
  const mountSleeve = cyl(0.012, 0.060, { axis:'z', segs: seg(20) });
  at(mountSleeve, { x:0.42, y:0.28, z:0.115 });
  steelGeos.push(mountSleeve);
  const bracket = box(0.06, 0.05, 0.012, 0.004);
  at(bracket, { x:0.42, y:0.28, z:0.145 });
  blackGeos.push(bracket);
  const mBoss = cyl(0.016, 0.020, { axis:'z', segs: seg(20) });
  at(mBoss, { x:0.42, y:0.28, z:0.095 });
  bodyGeos.push(mBoss);

  // selector electronics connector
  const conn = box(0.05, 0.035, 0.025, 0.005);
  at(conn, { x:0.55, y:0.30, z:-0.105 });
  plasticGeos.push(conn);
  const connPins = box(0.04, 0.02, 0.008, 0.002);
  at(connPins, { x:0.55, y:0.30, z:-0.120 });
  steelGeos.push(connPins);

  // cooler lines
  steelGeos.push(tube([[0.60,0.30,0.10],[0.75,0.26,0.12],[0.95,0.24,0.11],[1.10,0.23,0.09]], 0.006, { segs:24, radial:8 }));
  steelGeos.push(tube([[0.60,0.30,0.085],[0.75,0.25,0.10],[0.95,0.23,0.09],[1.10,0.22,0.07]], 0.006, { segs:24, radial:8 }));

  // breather
  const breather = cyl(0.010, 0.030, { axis:'y', segs: seg(16) });
  at(breather, { x:0.50, y:0.42, z:0 });
  bodyGeos.push(breather);
  const breatherCap = cyl(0.014, 0.010, { axis:'y', segs: seg(16) });
  at(breatherCap, { x:0.50, y:0.44, z:0 });
  plasticGeos.push(breatherCap);

  outer.add(mesh(mergeGeos(bodyGeos), M.castAlu, 'casing-body'));
  outer.add(mesh(mergeGeos(boltGeos), M.zinc, 'casing-bolts'));
  outer.add(mesh(mergeGeos(rubberGeos), M.rubber, 'casing-rubber'));
  outer.add(mesh(mergeGeos(plasticGeos), M.softBlack, 'casing-plastic'));
  outer.add(mesh(mergeGeos(steelGeos), M.steel, 'casing-steel'));
  outer.add(mesh(mergeGeos(blackGeos), M.blackSteel, 'casing-bracket'));

  const anchor = new THREE.Vector3(0.6, AXIS_Y, 0.112);
  return { id: 'gearbox-casing', pieces: [{ group: outer, side: 0 }], anchor };
}

/* ------------------------------------------------------------------ */
/* 3. Mechatronics (oil pan + valve body)                              */
/* ------------------------------------------------------------------ */
function buildMechatronics() {
  const outer = new THREE.Group();
  outer.name = 'mechatronics';

  const panGeos = [], valveGeos = [], solGeos = [], capGeos = [], boltGeos = [];

  // plastic oil pan with ribs (y 0.172..0.205)
  const pan = box(0.42, 0.027, 0.25, 0.008);
  at(pan, { x:0.61, y:0.1915, z:0 });
  panGeos.push(pan);
  for (let i=0;i<5;i++) {
    const rib = box(0.40, 0.006, 0.008, 0.002);
    at(rib, { x:0.61, y:0.175, z:-0.10 + i*0.05 });
    panGeos.push(rib);
  }
  for (let i=0;i<3;i++) {
    const rib = box(0.008, 0.006, 0.24, 0.002);
    at(rib, { x:0.48 + i*0.13, y:0.175, z:0 });
    panGeos.push(rib);
  }
  const drain = bolt(0.008, 0.010, { washer:true });
  at(drain, { rx:Math.PI/2, x:0.45, y:0.185, z:0.126 });
  boltGeos.push(drain);

  // valve body plate (y 0.205..0.228)
  const valve = box(0.40, 0.023, 0.22, 0.004);
  at(valve, { x:0.61, y:0.2165, z:0 });
  valveGeos.push(valve);
  for (let i=0;i<6;i++) {
    const ch = box(0.004, 0.003, 0.10, 0.001);
    at(ch, { x:0.44 + i*0.065, y:0.229, z:-0.06 });
    valveGeos.push(ch);
  }

  // seven solenoids, nothing above y = 0.232
  for (const x of [0.45,0.49,0.53,0.57,0.61,0.65,0.69]) {
    const sol = cyl(0.0075, 0.022, { axis:'y', segs: seg(16) });
    at(sol, { x, y:0.219, z:0.04 });
    solGeos.push(sol);
    const cap = cyl(0.0085, 0.002, { axis:'y', segs: seg(16) });
    at(cap, { x, y:0.2305, z:0.04 });
    capGeos.push(cap);
  }

  outer.add(mesh(mergeGeos(panGeos), M.softBlack, 'oil-pan'));
  outer.add(mesh(mergeGeos(valveGeos), M.machinedAlu, 'valve-body'));
  outer.add(mesh(mergeGeos(solGeos), M.machinedAlu, 'solenoids'));
  outer.add(mesh(mergeGeos(capGeos), M.softBlack, 'solenoid-caps'));
  outer.add(mesh(mergeGeos(boltGeos), M.zinc, 'pan-bolts'));

  const anchor = new THREE.Vector3(0.61, 0.1885, 0.125);
  return { id: 'mechatronics', pieces: [{ group: outer, side: 0 }], anchor };
}

/* ------------------------------------------------------------------ */
export function buildGearbox() {
  const converter = buildConverter();
  const casing = buildCasing();
  const mechatronics = buildMechatronics();
  return [converter, ...buildGearTrain(), casing, mechatronics];
}
