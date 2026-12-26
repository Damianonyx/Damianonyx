// brakes.js — ventilated cross-drilled discs, fixed / floating calipers, pads and hoses.
import * as THREE from 'three';
import { M, cloneMaterial, setFx } from './materials.js';
import {
  seg, lathe, cyl, plate, tube, at, mirrorZ, mergeGeos, mesh,
  smooth, clamp, lerp, circle2, roundPoly,
} from './geo.js';
import { bolt } from './elements.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const PAD_REST = 0.0024; // exaggerated pad-to-disc gap at rest (m)

// Hard points: wheel centres, disc planes, disc sizes. idxR/idxL index S.hub, S.wheelRoll, S.brakeTemp.
const AXLE = {
  front: {
    x: 1.4285, y: 0.3375, z: 0.8085, discZ: 0.777,
    R: 0.190, t: 0.036, plateT: 0.010, ringW: 0.066,
    idxR: 1, idxL: 0, thetaC: Math.PI, // caliper at 9 o'clock, towards the car's middle
  },
  rear: {
    x: -1.4285, y: 0.3395, z: 0.8025, discZ: 0.777,
    R: 0.185, t: 0.026, plateT: 0.008, ringW: 0.066,
    idxR: 3, idxL: 2, thetaC: 0, // caliper at the front side of the rear disc
  },
};

function polar(r, a) { return [r * Math.cos(a), r * Math.sin(a)]; }

// Closed outline of an annular sector: outer arc out, inner arc back.
function sectorOutline(r0, r1, a0, a1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(polar(r1, a0 + (a1 - a0) * (i / n)));
  for (let i = n; i >= 0; i--) pts.push(polar(r0, a0 + (a1 - a0) * (i / n)));
  return pts;
}

// Annular-sector slab spanning z0..z1, extruded along Z, corners rounded.
function sectorPlate(r0, r1, a0, a1, z0, z1, bevel, holes) {
  const rr = Math.min(0.006, (r1 - r0) * 0.35, (z1 - z0) * 0.35);
  const bv = Math.min(bevel, (r1 - r0) * 0.4, (z1 - z0) * 0.4);
  const pts = roundPoly(sectorOutline(r0, r1, a0, a1, 10), rr, 2);
  const g = plate(pts, z1 - z0, { axis: 'z', bevel: bv, holes: holes || [] });
  at(g, { z: (z0 + z1) / 2 });
  return g;
}

// Per-vertex heat weight for the friction ring: 1 on the face, 0.25 at its inner edge.
function addHeat(geo, cfg) {
  const rIn = cfg.R - cfg.ringW;
  const pos = geo.attributes.position;
  const heat = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    heat[i] = clamp(lerp(0.25, 1, (r - rIn) / cfg.ringW), 0.25, 1);
  }
  geo.setAttribute('aHeat', new THREE.BufferAttribute(heat, 1));
}

// Disc geometry in the disc-centre frame (z = 0 is the disc mid-plane).
function discGeos(cfg) {
  const { R, t, plateT, ringW } = cfg;
  const half = t / 2;
  const rIn = R - ringW;
  const zIn = half - plateT;              // inner face of the friction plates
  const webR0 = rIn - 0.006, webR1 = rIn + 0.006;
  const vaneR0 = webR1 - 0.002, vaneR1 = R - 0.002;
  const vaneHalf = zIn - 0.0005;

  // Two friction plates joined by an inner web, revolved; the air gap stays open at the rim.
  const prof = [
    [half, R], [half, rIn], [zIn, rIn], [zIn, webR0],
    [-zIn, webR0], [-zIn, rIn], [-half, rIn], [-half, R],
    [-zIn, R], [-zIn, webR1], [zIn, webR1], [zIn, R],
  ];
  const list = [lathe(prof, { axis: 'z', segs: seg(96), closed: true, crease: 0.5 })];

  // 48 curved internal vanes, visible through the rim gap.
  const vane = [
    polar(vaneR0, 0), polar(vaneR1, 0.10),
    polar(vaneR1, 0.10 + 0.005 / vaneR1), polar(vaneR0, 0.005 / vaneR0),
  ];
  for (let k = 0; k < 48; k++) {
    const g = plate(vane, vaneHalf * 2, { axis: 'z', bevel: 0 });
    at(g, { rz: (k / 48) * TAU });
    list.push(g);
  }
  const ring = mergeGeos(list);

  // Cross-drilled look: 72 dark discs per face in 24 curved rows of three, slightly proud.
  const dark = [];
  const bands = 6, groups = 4, perRow = 3;
  for (let b = 0; b < bands; b++) {
    const r = rIn + 0.010 + b * ((ringW - 0.018) / (bands - 1));
    for (let g = 0; g < groups; g++) {
      const a0 = g * Math.PI / 2 + b * 0.11;
      for (let j = 0; j < perRow; j++) {
        const a = a0 + (j - 1) * 0.016 / r;
        for (const s of [1, -1]) {
          const h = cyl(0.0042, 0.0012, { axis: 'z', segs: seg(8), bevel: 0.0002 });
          at(h, { x: r * Math.cos(a), y: r * Math.sin(a), z: s * (half + 0.0001) });
          dark.push(h);
        }
      }
    }
  }

  // Aluminium hat: flange + centre tube, floating 2 mm off the inner plate.
  const hatZ0 = -half - 0.002, hatZ1 = hatZ0 - 0.012, tubeZ = hatZ1 - 0.014;
  const hatR = rIn + 0.016;
  const hat = lathe([
    [hatZ0, hatR], [hatZ0, 0.034], [tubeZ, 0.034], [tubeZ, 0.075],
    [hatZ1, 0.075], [hatZ1, hatR],
  ], { axis: 'z', segs: seg(64), closed: true, crease: 0.5 });

  // Five wheel-bolt shadows on the hat face.
  for (let k = 0; k < 5; k++) {
    const a = k * TAU / 5 + 0.3;
    const g = cyl(0.007, 0.0012, { axis: 'z', segs: seg(10), bevel: 0.0002 });
    at(g, { x: 0.060 * Math.cos(a), y: 0.060 * Math.sin(a), z: hatZ0 + 0.0001 });
    dark.push(g);
  }

  // Ten floating bobbins with heads outboard and nuts inboard.
  const bobR = rIn + 0.008, bobZ0 = hatZ1 - 0.002, bobZ1 = half + 0.002;
  const bob = [];
  for (let k = 0; k < 10; k++) {
    const a = k * TAU / 10 + 0.1;
    const x = bobR * Math.cos(a), y = bobR * Math.sin(a);
    const body = cyl(0.0055, bobZ1 - bobZ0, { axis: 'z', segs: seg(10) });
    at(body, { x, y, z: (bobZ0 + bobZ1) / 2 });
    const head = bolt(0.0085, 0.004);
    at(head, { rx: Math.PI / 2, x, y, z: bobZ1 });
    const nut = bolt(0.008, 0.004);
    at(nut, { rx: -Math.PI / 2, x, y, z: bobZ0 });
    bob.push(body, head, nut);
  }

  return { ring, dark: mergeGeos(dark), hat, bobbins: mergeGeos(bob) };
}

// Caliper geometry in the caliper frame: disc centre at origin, caliper centred on +X.
function caliperGeos(cfg, front) {
  const half = cfg.t / 2;
  const A = (front ? 40 : 35) * DEG;
  const rIn = front ? 0.095 : 0.100;
  const rOut = front ? 0.205 : 0.195;
  const zOut0 = half + 0.018;
  const zOut1 = zOut0 + (front ? 0.050 : 0.044);
  const zIn0 = -zOut1, zIn1 = -zOut0;
  const aTop = Math.PI / 2 - cfg.thetaC; // local angle that lands on global +Y
  const body = [], hardware = [], pistons = [];

  // Piston bores: three per side on the fixed caliper, one on the floating caliper.
  const bores = [];
  if (front) {
    for (const a of [-22 * DEG, 0, 22 * DEG]) {
      bores.push(circle2(0.150 * Math.cos(a), 0.150 * Math.sin(a), 0.0195, 16));
    }
  } else {
    bores.push(circle2(0.150, 0, 0.030, 20));
  }
  body.push(sectorPlate(rIn, rOut, -A, A, zOut0, zOut1, 0.003, bores));
  body.push(sectorPlate(rIn, rOut, -A, A, zIn0, zIn1, 0.003, bores));

  // Bridge over the disc rim, split into segments so the openings show the rim.
  const bR0 = rOut - 0.007, bR1 = rOut + 0.013;
  if (front) {
    body.push(sectorPlate(bR0, bR1, -A, -0.30, zIn0, zOut1, 0.002));
    body.push(sectorPlate(bR0, bR1, -0.12, 0.12, zIn0, zOut1, 0.002));
    body.push(sectorPlate(bR0, bR1, 0.30, A, zIn0, zOut1, 0.002));
  } else {
    body.push(sectorPlate(bR0, bR1, -A, -0.10, zIn0, zOut1, 0.002));
    body.push(sectorPlate(bR0, bR1, 0.10, A, zIn0, zOut1, 0.002));
  }
  // Raised plain bar where lettering would sit, plus a thin white stripe.
  body.push(sectorPlate(0.175, 0.188, -34 * DEG, 34 * DEG, zOut1, zOut1 + 0.008, 0.0015));
  const stripe = sectorPlate(0.100, 0.104, -36 * DEG, 36 * DEG, zOut1, zOut1 + 0.0025, 0.0008);

  // Pistons, crowns just proud of the bore floors.
  const zP0 = half + PAD_REST + 0.013, zP1 = zP0 + 0.0186, zPC = (zP0 + zP1) / 2;
  if (front) {
    for (const a of [-22 * DEG, 0, 22 * DEG]) {
      const x = 0.150 * Math.cos(a), y = 0.150 * Math.sin(a);
      const p = cyl(0.0175, zP1 - zP0, { axis: 'z', segs: seg(20), bevel: 0.001 });
      at(p, { x, y, z: zPC });
      pistons.push(p);
      const q = cyl(0.0175, zP1 - zP0, { axis: 'z', segs: seg(20), bevel: 0.001 });
      at(q, { x, y, z: -zPC });
      pistons.push(q);
    }
  } else {
    const p = cyl(0.028, zP1 - zP0, { axis: 'z', segs: seg(24), bevel: 0.001 });
    at(p, { x: 0.150, y: 0, z: -zPC });
    pistons.push(p);
  }

  // Caliper-to-bracket bolts on the outer face.
  for (const [r, a] of [[0.19, -32 * DEG], [0.19, 32 * DEG], [0.108, -32 * DEG], [0.108, 32 * DEG]]) {
    const b = bolt(0.006, 0.008);
    at(b, { rx: Math.PI / 2, x: r * Math.cos(a), y: r * Math.sin(a), z: zOut1 });
    hardware.push(b);
  }
  // Bleed nipple on the outer rim at the top.
  const aBleed = aTop + 0.22;
  const bleed = bolt(0.006, 0.014);
  at(bleed, {
    rz: aBleed - Math.PI / 2,
    x: rOut * Math.cos(aBleed), y: rOut * Math.sin(aBleed), z: 0.04,
  });
  hardware.push(bleed);

  // Fluid crossover pipe arcing over the top of the caliper.
  const cp = [
    [0.200 * Math.cos(aTop), 0.200 * Math.sin(aTop), 0.060],
    [0.222 * Math.cos(aTop), 0.222 * Math.sin(aTop), 0.030],
    [0.228 * Math.cos(aTop), 0.228 * Math.sin(aTop), 0.000],
    [0.222 * Math.cos(aTop), 0.222 * Math.sin(aTop), -0.030],
    [0.200 * Math.cos(aTop), 0.200 * Math.sin(aTop), -0.060],
  ];
  const crossover = tube(cp, 0.0045, { segs: seg(32), radial: 8 });

  const out = {
    body: mergeGeos(body), stripe,
    pistons: mergeGeos(pistons), hardware: mergeGeos(hardware), crossover,
  };
  if (!front) {
    // Electric parking-brake motor and spindle gearbox on the inboard face.
    const motor = cyl(0.040, 0.050, { axis: 'z', segs: seg(24), bevel: 0.002 });
    at(motor, { x: 0.150, y: 0, z: -0.100 });
    const gear = cyl(0.046, 0.018, { axis: 'z', segs: seg(24), bevel: 0.002 });
    at(gear, { x: 0.150, y: 0, z: -0.134 });
    out.motor = motor;
    out.gearbox = gear;
  }
  return out;
}

// One brake pad pair (outboard) in the caliper frame; the inboard pad is its z mirror.
function padGeos(cfg, front) {
  const half = cfg.t / 2;
  const A = (front ? 32 : 30) * DEG;
  const r0 = front ? 0.105 : 0.100;
  const r1 = front ? 0.190 : 0.182;
  const zf = half + PAD_REST;
  const friction = sectorPlate(r0, r1, -A, A, zf, zf + 0.008, 0.001);
  const backing = sectorPlate(r0 - 0.005, r1 + 0.002, -A - 0.02, A + 0.02, zf + 0.008, zf + 0.013, 0.001);
  return { friction, backing };
}

function poseHub(hub, m) {
  if (m) { hub.matrix.copy(m); hub.matrixWorldNeedsUpdate = true; }
}

// One disc side: outer group > hub (S.hub) > spin (wheel roll).
function buildDiscPiece(cfg, side, id) {
  const idx = side > 0 ? cfg.idxR : cfg.idxL;
  const group = new THREE.Group();
  group.name = id + (side > 0 ? '-right' : '-left');
  const hub = new THREE.Group();
  hub.name = 'hub';
  hub.matrixAutoUpdate = false;
  group.add(hub);
  const spin = new THREE.Group();
  spin.name = 'spin';
  spin.position.set(cfg.x, cfg.y, side * cfg.z);
  hub.add(spin);

  const dz = side * (cfg.discZ - cfg.z); // disc plane in the carrier frame
  const g = discGeos(cfg);
  const matRing = cloneMaterial(M.discIron);
  matRing.userData.own = true;
  matRing.name = 'discIron-hot-' + id + (side > 0 ? 'R' : 'L');
  const put = (geo) => {
    const out = side > 0 ? geo : mirrorZ(geo);
    at(out, { z: dz });
    return out;
  };
  const ringGeo = put(g.ring);
  addHeat(ringGeo, cfg);
  spin.add(
    mesh(ringGeo, matRing, 'friction-ring'),
    mesh(put(g.dark), M.softBlack, 'drilled-holes'),
    mesh(put(g.hat), M.machinedAlu, 'hat'),
    mesh(put(g.bobbins), M.machinedAlu, 'bobbins'),
  );
  return { group, hub, spin, matRing, idx };
}

// One caliper side: outer group > hub (S.hub) > carrier > static body + sliding pads.
function buildCaliperPiece(cfg, front, side) {
  const idx = side > 0 ? cfg.idxR : cfg.idxL;
  const group = new THREE.Group();
  group.name = 'caliper-' + (front ? 'front' : 'rear') + (side > 0 ? '-right' : '-left');
  const hub = new THREE.Group();
  hub.name = 'hub';
  hub.matrixAutoUpdate = false;
  group.add(hub);
  const carrier = new THREE.Group();
  carrier.name = 'carrier';
  carrier.position.set(cfg.x, cfg.y, side * cfg.z);
  hub.add(carrier);

  const dzR = cfg.discZ - cfg.z;          // right-side disc offset (negative)
  const dz = side * dzR;                  // this side's disc offset in the carrier frame
  const g = caliperGeos(cfg, front);
  const place = (geo) => {
    const out = side > 0 ? geo : mirrorZ(geo);
    at(out, { rz: cfg.thetaC, z: dz });
    return out;
  };
  const matPad = cloneMaterial(M.friction);
  matPad.userData.own = true;
  matPad.name = 'pad-hot-' + (front ? 'F' : 'R') + (side > 0 ? 'R' : 'L');

  carrier.add(
    mesh(place(g.body), M.caliperBlue, 'caliper-body'),
    mesh(place(g.stripe), M.ceramic, 'caliper-stripe'),
    mesh(place(g.pistons), M.polishedSteel, 'pistons'),
    mesh(place(g.hardware), M.zinc, 'caliper-hardware'),
    mesh(place(g.crossover), M.copper, 'crossover-pipe'),
  );
  if (g.motor) {
    carrier.add(
      mesh(place(g.motor), M.satinBlack, 'epb-motor'),
      mesh(place(g.gearbox), M.castAlu, 'epb-gearbox'),
    );
  }

  // Pads: two independent groups that close by S.padGap towards the disc.
  const pg = padGeos(cfg, front);
  const fOut = pg.friction, bOut = pg.backing;
  const fIn = mirrorZ(pg.friction), bIn = mirrorZ(pg.backing);
  const padOut = new THREE.Group(); padOut.name = 'pad-outboard';
  const padIn = new THREE.Group(); padIn.name = 'pad-inboard';
  padOut.add(
    mesh(place(fOut), matPad, 'pad-friction-out'),
    mesh(place(bOut), M.padMetal, 'pad-backing-out'),
  );
  padIn.add(
    mesh(place(fIn), matPad, 'pad-friction-in'),
    mesh(place(bIn), M.padMetal, 'pad-backing-in'),
  );
  carrier.add(padOut, padIn);

  // Flexible hose from the caliper top to the chassis hard line at (x ± 0.02, 0.52, |z| 0.60).
  const hosePts = [
    [0.00, 0.190, dzR - 0.040],
    [0.010, 0.235, dzR - 0.090],
    [0.020, 0.245, -0.140],
    [0.020, 0.215, -0.190],
    [0.020, 0.52 - cfg.y, 0.60 - cfg.z],
  ];
  const hose = tube(hosePts, 0.005, { segs: seg(40), radial: 8 });
  carrier.add(mesh(side > 0 ? hose : mirrorZ(hose), M.rubber, 'brake-hose'));

  return { group, hub, padOut, padIn, matPad, idx, side };
}

function discAnchor(cfg) {
  const a = -Math.PI / 4; // lower front area of the friction ring
  const r = cfg.R - 0.030;
  return new THREE.Vector3(
    cfg.x + r * Math.cos(a),
    cfg.y + r * Math.sin(a),
    cfg.discZ + cfg.t / 2,
  );
}

function caliperAnchor(cfg, front) {
  const zOut1 = cfg.t / 2 + 0.018 + (front ? 0.050 : 0.044);
  const r = 0.125; // outer face, clear of bores, bar and stripe
  return new THREE.Vector3(
    cfg.x + r * Math.cos(cfg.thetaC),
    cfg.y + r * Math.sin(cfg.thetaC),
    cfg.discZ + zOut1,
  );
}

export function buildBrakes() {
  const parts = [];

  for (const [id, cfg] of [['front-discs', AXLE.front], ['rear-discs', AXLE.rear]]) {
    const R = buildDiscPiece(cfg, +1, id);
    const L = buildDiscPiece(cfg, -1, id);
    parts.push({
      id,
      pieces: [{ group: R.group, side: 1 }, { group: L.group, side: -1 }],
      anchor: discAnchor(cfg),
      update(S) {
        poseHub(R.hub, S.hub[R.idx]);
        poseHub(L.hub, S.hub[L.idx]);
        R.spin.rotation.z = -S.wheelRoll[R.idx];
        L.spin.rotation.z = -S.wheelRoll[L.idx];
        setFx(R.matRing, { glow: smooth(330, 760, S.brakeTemp[R.idx]) });
        setFx(L.matRing, { glow: smooth(330, 760, S.brakeTemp[L.idx]) });
      },
    });
  }

  const spec = [
    { cfg: AXLE.front, front: true, side: 1 },
    { cfg: AXLE.front, front: true, side: -1 },
    { cfg: AXLE.rear, front: false, side: 1 },
    { cfg: AXLE.rear, front: false, side: -1 },
  ];
  const cals = spec.map(s => buildCaliperPiece(s.cfg, s.front, s.side));
  parts.push({
    id: 'calipers',
    pieces: cals.map((c, i) => ({ group: c.group, side: spec[i].side })),
    anchor: caliperAnchor(AXLE.front, true),
    update(S) {
      for (let i = 0; i < cals.length; i++) {
        const c = cals[i];
        poseHub(c.hub, S.hub[c.idx]);
        const d = S.padGap - PAD_REST;
        c.padOut.position.z = c.side * d;
        c.padIn.position.z = -c.side * d;
        setFx(c.matPad, { glow: smooth(180, 720, S.brakeTemp[c.idx]) * 0.55 });
      }
    },
  });

  return parts;
}
