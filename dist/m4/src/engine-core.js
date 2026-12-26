/* engine-core.js — bottom end of an S58-type 3.0 L inline six (inspired by, simplified).
 * All geometry is authored in car coordinates. The crankshaft spins inside an inner
 * group whose origin sits on the crank axis (y = 0.33, z = 0); pistons and rods are
 * posed from exact slider-crank geometry every frame. */
import * as THREE from 'three';
import {
  seg, lathe, cyl, ring, box, plate, tube, mergeGeos, at, mesh,
  smooth, circle2, roundPoly,
} from './geo.js';
import { gear, bolt, boltRing } from './elements.js';
import { M } from './materials.js';

/* ------------------------------------------------------------------ */
/* hard points                                                         */
/* ------------------------------------------------------------------ */
const DIR = -1;                       // engines turn clockwise seen from the front: -X
const CRANK_Y = 0.33;                 // crank axis height
const ROD = 0.148;                    // connecting rod length
const THROW_R = 0.045;                // crank throw (stroke 0.090)
const PIN_R = 0.025;                  // crank pin radius
const MAIN_R = 0.0275;                // main journal radius
const CYL = [1.56, 1.469, 1.378, 1.287, 1.196, 1.105];   // cylinder k at x = 1.56 - 0.091(k-1)
const MAIN = [1.606, 1.5145, 1.4235, 1.3325, 1.2415, 1.1505, 1.059]; // 7 mains
const DECK_Y = 0.554;

/* Pin phases of an inline six, firing order 1-5-3-6-2-4 (radians). */
export const THROW = [0, 240, 120, 120, 240, 0].map((d) => (d * Math.PI) / 180);

/* Crank angle (0..4*pi) at which each cylinder fires: 1 at 0, then 5,3,6,2,4
 * every 120 deg.  Consistency check: FIRE[k] + THROW[k] is a multiple of 2*pi
 * for every k, i.e. every cylinder is at TDC when it fires.
 *   k1 0+0=0 | k2 480+240=720 | k3 240+120=360 | k4 600+120=720
 *   k5 120+240=360 | k6 360+0=360  (deg)                              */
export const FIRE = (() => {
  const f = new Array(6).fill(0);
  [1, 5, 3, 6, 2, 4].forEach((cyl, i) => { f[cyl - 1] = (i * 4 * Math.PI) / 6; });
  return f;
})();

/* Exact slider-crank pose of cylinder k (1..6) at crank angle `crank`.
 * Returns the pin height above the crank axis, the rod angle about X, and the
 * crank pin position in car coordinates. */
export function pistonPose(crank, k) {
  const a = crank + THROW[k - 1];
  const s = Math.sin(a), c = Math.cos(a);
  const y = THROW_R * c + Math.sqrt(ROD * ROD - THROW_R * THROW_R * s * s);
  const pinZ = DIR * THROW_R * s;                 // pin sweeps toward -Z as the crank advances
  return {
    y,                                            // pin height above crank axis
    rodAngle: Math.atan2(-pinZ, y - THROW_R * c),
    pinY: CRANK_Y + THROW_R * c,
    pinZ,
  };
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

/* Tube with a wavy lower edge (slipper skirt). yBot(t) gives the bottom height
 * at angle t; four separate surfaces keep the rims hard-shaded. */
function wavyTube(rOut, rIn, yTop, yBot, segs) {
  const n = seg(segs, 24);
  const P = [], N = [], U = [], I = [];
  const v = (x, y, z, nx, ny, nz, u, w) => {
    P.push(x, y, z); N.push(nx, ny, nz); U.push(u, w);
    return P.length / 3 - 1;
  };
  const oT = [], oB = [], iT = [], iB = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), yb = yBot(t);
    oT.push(v(rOut * c, yTop, rOut * s, c, 0, s, i / n, 1));
    oB.push(v(rOut * c, yb, rOut * s, c, 0, s, i / n, 0));
    iT.push(v(rIn * c, yTop, rIn * s, -c, 0, -s, i / n, 1));
    iB.push(v(rIn * c, yb, rIn * s, -c, 0, -s, i / n, 0));
  }
  for (let i = 0; i < n; i++) {
    I.push(oT[i], oT[i + 1], oB[i], oB[i], oT[i + 1], oB[i + 1]);       // outer wall
    I.push(iT[i], iB[i], iT[i + 1], iB[i], iB[i + 1], iT[i + 1]);       // inner wall
    I.push(iT[i], iT[i + 1], oT[i], oT[i], iT[i + 1], oT[i + 1]);       // top rim
    I.push(iB[i], oB[i], iB[i + 1], oB[i], oB[i + 1], iB[i + 1]);       // bottom rim
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I);
  return g;
}

/* Half annulus in the (z,y) plane, extruded along X (connecting rod big end). */
function halfAnnulus(rIn, rOut, thick, upper) {
  const pts = [], N = 16;
  const a0 = upper ? -Math.PI / 2 : Math.PI / 2;
  const a1 = upper ? Math.PI / 2 : (3 * Math.PI) / 2;
  for (let i = 0; i <= N; i++) {
    const a = a0 + ((a1 - a0) * i) / N;
    pts.push([rOut * Math.sin(a), rOut * Math.cos(a)]);
  }
  for (let i = N; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / N;
    pts.push([rIn * Math.sin(a), rIn * Math.cos(a)]);
  }
  return plate(pts, thick, { axis: 'x', bevel: 0.0008, curveSegments: 2 });
}

/* Bolt with its head standing on y = 0 rising along +Y, then oriented. */
function boltAt(list, r, h, x, y, z, rx = 0, ry = 0, rz = 0) {
  const b = bolt(r, h);
  at(b, { rx, ry, rz, x, y, z });
  list.push(b);
}

const circ = (cx, cz, r, n) => circle2(cx, cz, r, n);

/* ------------------------------------------------------------------ */
/* crankshaft                                                          */
/* ------------------------------------------------------------------ */
function buildCrankshaft() {
  const outer = new THREE.Group();
  const spin = new THREE.Group();
  spin.position.set(0, CRANK_Y, 0);
  outer.add(spin);

  const journ = [], body = [], damper = [], rubber = [], zinc = [];

  /* seven main journals: polished, chamfered shoulders ---------------- */
  for (let i = 0; i < 7; i++) {
    const xc = MAIN[i];
    const half = (i === 0 || i === 6) ? 0.019 : 0.0185;
    journ.push(lathe([
      [xc - half, 0], [xc - half, 0.0235], [xc - half + 0.004, MAIN_R],
      [xc + half - 0.004, MAIN_R], [xc + half, 0.0235], [xc + half, 0],
    ], { axis: 'x', segs: seg(40) }));
  }
  /* six crank pins at their throw phases ------------------------------ */
  for (let k = 0; k < 6; k++) {
    const a = DIR * THROW[k];
    journ.push(at(cyl(PIN_R, 0.025, { axis: 'x', segs: seg(32), bevel: 0.0012 }),
      { x: CYL[k], y: THROW_R * Math.cos(a), z: THROW_R * Math.sin(a) }));
  }
  /* nose, threaded stub, rear stub, bolt flange ----------------------- */
  journ.push(at(cyl(0.020, 0.040, { axis: 'x', segs: seg(28), bevel: 0.002 }), { x: 1.645 }));
  journ.push(at(cyl(0.008, 0.046, { axis: 'x', segs: seg(16) }), { x: 1.680 }));
  journ.push(at(cyl(0.020, 0.020, { axis: 'x', segs: seg(24), bevel: 0.0015 }), { x: 1.030 }));
  body.push(at(cyl(0.060, 0.008, { axis: 'x', segs: seg(40), bevel: 0.001 }), { x: 1.020 }));

  /* webs + counterweights: teardrop around the pin, fan opposite ------- */
  const webOutline = (() => {
    const pts = [], R = 0.036, N = 10;
    for (let i = 0; i <= N; i++) {
      const a = ((-62 + (124 * i) / N) * Math.PI) / 180;
      pts.push([R * Math.sin(a), 0.045 + R * Math.cos(a)]);
    }
    const CW = 0.078, CY = 0.016, M = 12, e = (72 * Math.PI) / 180;
    pts.push([CW * Math.sin(e), CY - CW * Math.cos(e)]);
    for (let i = 1; i <= M; i++) {
      const p = e - (2 * e * i) / M;
      pts.push([CW * Math.sin(p), CY - CW * Math.cos(p)]);
    }
    return pts;
  })();
  for (let k = 0; k < 6; k++) {
    for (const s of [-1, 1]) {
      const w = plate(webOutline, 0.015, { axis: 'x', bevel: 0.0012, curveSegments: 4 });
      at(w, { x: CYL[k] + s * 0.0195, rx: DIR * THROW[k] });
      body.push(w);
    }
  }

  /* timing chain sprocket (rear, flywheel side), flex plate + ring gear */
  body.push(at(gear({ teeth: 22, module: 0.004, width: 0.012, bore: 0.0205, chamfer: 0.0005 }), { x: 1.032 }));
  body.push(at(gear({ teeth: 120, module: 0.002377, width: 0.006, bore: 0.134, chamfer: 0.0004 }), { x: 1.011 }));
  body.push(at(ring(0.040, 0.136, 0.006, { axis: 'x', segs: seg(72) }), { x: 1.011 }));

  /* vibration damper: two rings, rubber ring, five poly-V grooves ----- */
  damper.push(lathe([[1.648, 0], [1.648, 0.058], [1.6495, 0.075], [1.6645, 0.075], [1.666, 0.058], [1.666, 0]],
    { axis: 'x', segs: seg(64) }));
  damper.push(at(cyl(0.032, 0.012, { axis: 'x', segs: seg(32) }), { x: 1.642 }));
  damper.push(at(cyl(0.030, 0.008, { axis: 'x', segs: seg(32) }), { x: 1.704 }));
  const fr = [[1.676, 0], [1.676, 0.058], [1.6775, 0.075]];
  for (let i = 0; i < 5; i++) {
    const gx = 1.680 + i * 0.0042;
    fr.push([gx, 0.075], [gx + 0.0011, 0.0722], [gx + 0.0022, 0.075]);
  }
  fr.push([1.700, 0.073], [1.700, 0.030], [1.700, 0]);
  damper.push(lathe(fr, { axis: 'x', segs: seg(64) }));
  rubber.push(at(cyl(0.0725, 0.010, { axis: 'x', segs: seg(48) }), { x: 1.671 }));

  /* bolts: eight flange bolts (heads to the rear) + damper centre bolt */
  zinc.push(at(boltRing(8, 0.048, bolt(0.006, 0.010), { axis: 'x' }), { ry: Math.PI, x: 1.008 }));
  zinc.push(at(bolt(0.012, 0.010), { rz: -Math.PI / 2, x: 1.708 }));

  spin.add(mesh(mergeGeos(journ), M.polishedSteel, 'crank-journals'));
  spin.add(mesh(mergeGeos(body), M.darkSteel, 'crank-webs-sprocket-flexplate'));
  spin.add(mesh(mergeGeos(damper), M.machinedAlu, 'crank-damper'));
  spin.add(mesh(mergeGeos(rubber), M.rubber, 'crank-damper-rubber'));
  spin.add(mesh(mergeGeos(zinc), M.zinc, 'crank-bolts'));

  return {
    id: 'crankshaft',
    pieces: [{ group: outer, side: 0 }],
    anchor: new THREE.Vector3(1.688, 0.405, 0),
    update(S) { spin.rotation.x = DIR * S.crank; },
  };
}

/* ------------------------------------------------------------------ */
/* pistons and rods                                                    */
/* ------------------------------------------------------------------ */
function pistonBodyGeo() {
  const g = [];
  const prof = [[0.004, 0], [0.004, 0.0417]];
  for (const [a, b] of [[0.0130, 0.0150], [0.0180, 0.0200], [0.0230, 0.0250]]) {
    prof.push([a, 0.0417], [a + 0.0005, 0.0400], [b - 0.0005, 0.0400], [b, 0.0417]);
  }
  prof.push([0.0285, 0.0417], [0.0300, 0.0395], [0.0300, 0.0340], [0.0296, 0.0300],
    [0.0280, 0.0240], [0.0260, 0.0160], [0.0245, 0.0080], [0.0240, 0]);
  g.push(lathe(prof, { axis: 'y', segs: seg(64) }));
  /* slipper skirt: full length at +/-Z, cut away at the pin bosses (+/-X) */
  g.push(wavyTube(0.0417, 0.0365, 0.008,
    (t) => -0.022 + 0.014 * Math.pow(Math.abs(Math.cos(t)), 1.5), 48));
  for (const s of [-1, 1]) g.push(at(box(0.014, 0.024, 0.040, 0.002), { x: s * 0.031 }));
  return mergeGeos(g);
}

function pistonRingGeo() {
  const g = [];
  for (const [y, rIn] of [[0.0240, 0.0399], [0.0190, 0.0399], [0.0140, 0.0395]]) {
    g.push(at(ring(rIn, 0.0419, 0.0018, { axis: 'y', segs: seg(56) }), { y }));
  }
  g.push(cyl(0.011, 0.075, { axis: 'x', segs: seg(20) }));       // gudgeon pin
  for (let i = 0; i < 4; i++) {                                   // valve pocket hints
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    g.push(at(ring(0.0045, 0.0055, 0.0006, { axis: 'y', segs: seg(20) }),
      { x: 0.033 * Math.cos(a), y: 0.0303, z: 0.033 * Math.sin(a) }));
  }
  return mergeGeos(g);
}

function pistonPatchGeo() {
  return wavyTube(0.0420, 0.0414, -0.004,
    (t) => -0.021 + 0.014 * Math.pow(Math.abs(Math.cos(t)), 1.5), 48);
}

function rodGeo() {
  const g = [];
  const up = halfAnnulus(0.0255, 0.032, 0.030, true);
  at(up, { y: 0.0004 });
  g.push(up);
  const lo = halfAnnulus(0.0255, 0.032, 0.030, false);
  at(lo, { y: -0.0004 });
  g.push(lo);
  for (const s of [-1, 1]) g.push(at(box(0.024, 0.020, 0.012, 0.002), { y: -0.024, z: s * 0.026 }));
  g.push(at(box(0.005, 0.096, 0.014, 0.0015), { y: 0.072 }));      // I-beam web
  for (const s of [-1, 1]) g.push(at(box(0.022, 0.096, 0.003, 0.0012), { y: 0.072, z: s * 0.0055 }));
  g.push(at(box(0.028, 0.030, 0.030, 0.004), { y: 0.036 }));       // big end boss
  g.push(at(box(0.026, 0.034, 0.026, 0.004), { y: 0.128 }));       // small end boss
  g.push(at(ring(0.0135, 0.017, 0.024, { axis: 'x', segs: seg(32) }), { y: 0.148 }));
  return mergeGeos(g);
}

function rodBushGeo() {
  return mergeGeos([
    at(ring(0.011, 0.0135, 0.0245, { axis: 'x', segs: seg(28) }), { y: 0.148 }),
    at(ring(0.025, 0.0255, 0.030, { axis: 'x', segs: seg(40) }), {}),
  ]);
}

function flameGeo() {
  return lathe([[0, 0], [0, 0.038], [0.001, 0.034], [0.0028, 0.024], [0.0048, 0.012], [0.006, 0]],
    { axis: 'y', segs: seg(32) });
}

function buildPistons() {
  const outer = new THREE.Group();
  const bodyGeo = pistonBodyGeo(), ringGeo = pistonRingGeo(), patchGeo = pistonPatchGeo();
  const rGeo = rodGeo(), bGeo = rodBushGeo(), fGeo = flameGeo();
  const bodies = [], rings = [], patches = [], rods = [], bushes = [], flames = [], tints = [];

  for (let k = 0; k < 6; k++) {
    const n = k + 1;
    const b = mesh(bodyGeo, M.castAlu, 'piston-body-' + n);
    const r = mesh(ringGeo, M.darkSteel, 'piston-rings-' + n);
    const p = mesh(patchGeo, M.softBlack, 'piston-skirt-' + n);
    const rd = mesh(rGeo, M.darkSteel, 'connecting-rod-' + n);
    const bu = mesh(bGeo, M.bronze, 'rod-bushings-' + n);
    const fm = new THREE.Mesh(fGeo, new THREE.MeshBasicMaterial({
      color: 0xffd9a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide,
    }));
    fm.material.userData.ownOpacity = true;
    fm.name = 'combustion-' + n;
    const ti = new THREE.Mesh(fGeo, new THREE.MeshBasicMaterial({
      color: 0x9dc0ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide,
    }));
    ti.material.userData.ownOpacity = true;
    ti.name = 'intake-charge-' + n;
    outer.add(b, r, p, rd, bu, fm, ti);
    bodies.push(b); rings.push(r); patches.push(p); rods.push(rd); bushes.push(bu);
    flames.push(fm); tints.push(ti);
  }

  /* two cap bolts per rod, instanced (12) */
  const capBolts = new THREE.InstancedMesh(bolt(0.0055, 0.010), M.zinc, 12);
  capBolts.name = 'rod-cap-bolts';
  capBolts.castShadow = true;
  capBolts.frustumCulled = false;
  outer.add(capBolts);
  const boltLocal = [
    new THREE.Matrix4().makeTranslation(0, -0.040, -0.026),
    new THREE.Matrix4().makeTranslation(0, -0.040, 0.026),
  ];

  const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
  const _q = new THREE.Quaternion(), _e = new THREE.Euler();
  const _v = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1);
  const TAU = Math.PI * 2, CYCLE = 4 * Math.PI;

  return {
    id: 'pistons',
    pieces: [{ group: outer, side: 0 }],
    anchor: new THREE.Vector3(CYL[0], 0.553, 0),
    update(S) {
      const running = S.engine === 'running';
      const load = S.load === undefined ? 0.5 : S.load;
      const peak = 0.9 * (0.35 + 0.65 * load);
      for (let k = 0; k < 6; k++) {
        const p = pistonPose(S.crank, k + 1);
        const py = CRANK_Y + p.y;
        bodies[k].position.set(CYL[k], py, 0);
        rings[k].position.copy(bodies[k].position);
        patches[k].position.copy(bodies[k].position);
        rods[k].position.set(CYL[k], p.pinY, p.pinZ);
        rods[k].rotation.set(p.rodAngle, 0, 0);
        bushes[k].position.copy(rods[k].position);
        bushes[k].rotation.copy(rods[k].rotation);

        /* combustion: first 60 crank degrees after FIRE, peak at 12 deg */
        const d = ((S.crank - FIRE[k]) % CYCLE + CYCLE) % CYCLE;
        let f = 0;
        if (running && d < Math.PI / 3) {
          f = d < Math.PI / 15
            ? smooth(0, Math.PI / 15, d)
            : 1 - smooth(Math.PI / 15, Math.PI / 3, d);
        }
        flames[k].material.opacity = peak * f;
        flames[k].visible = f > 0.002;
        flames[k].position.set(CYL[k], py + 0.032, 0);

        /* intake stroke tint: 360..540 deg after FIRE */
        let t = 0;
        if (running && d > TAU && d < 3 * Math.PI) t = Math.sin(d - TAU);
        tints[k].material.opacity = 0.25 * t;
        tints[k].visible = t > 0.002;
        tints[k].position.copy(flames[k].position);

        /* cap bolts follow the rod */
        _e.set(p.rodAngle, 0, 0);
        _q.setFromEuler(_e);
        _v.set(CYL[k], p.pinY, p.pinZ);
        _m.compose(_v, _q, _one);
        for (let j = 0; j < 2; j++) {
          _m2.multiplyMatrices(_m, boltLocal[j]);
          capBolts.setMatrixAt(k * 2 + j, _m2);
        }
      }
      capBolts.instanceMatrix.needsUpdate = true;
    },
  };
}

/* ------------------------------------------------------------------ */
/* engine block                                                        */
/* ------------------------------------------------------------------ */
function buildBlock() {
  const outer = new THREE.Group();
  const cast = [], mach = [], zinc = [];

  /* deck plate: six bores, 14 head bolt holes, water jacket holes ------ */
  const holes = [];
  for (let k = 0; k < 6; k++) holes.push(circ(CYL[k], 0, 0.0435, 28));
  for (let k = 0; k < 6; k++) for (const s of [-1, 1]) holes.push(circ(CYL[k], s * 0.078, 0.0055, 10));
  holes.push(circ(1.045, 0, 0.0055, 10), circ(1.610, 0, 0.0055, 10));
  for (let k = 0; k < 6; k++) for (const dx of [-0.048, 0.048]) for (const dz of [-0.058, 0.058]) {
    holes.push(circ(CYL[k] + dx, dz, 0.004, 8));
  }
  const deck = plate(roundPoly([[1.030, -0.105], [1.625, -0.105], [1.625, 0.105], [1.030, 0.105]], 0.016, 4),
    0.014, { axis: 'y', holes, bevel: 0.0008 });
  at(deck, { y: 0.547 });
  mach.push(deck);
  for (let k = 0; k < 6; k++) for (const s of [-1, 1]) boltAt(zinc, 0.005, 0.007, CYL[k], DECK_Y, s * 0.078);
  boltAt(zinc, 0.005, 0.007, 1.045, DECK_Y, 0);
  boltAt(zinc, 0.005, 0.007, 1.610, DECK_Y, 0);

  /* upper block shell ------------------------------------------------- */
  const sideOutline = [[1.030, 0.406], [1.625, 0.406], [1.625, 0.540], [1.030, 0.540]];
  for (const s of [-1, 1]) {
    const w = plate(sideOutline, 0.012, { axis: 'z', bevel: 0.001 });
    at(w, { z: s * 0.099 });
    cast.push(w);
  }
  for (const x of [1.619, 1.036]) {
    const w = plate([[-0.105, 0.406], [0.105, 0.406], [0.105, 0.540], [-0.105, 0.540]],
      0.012, { axis: 'x', bevel: 0.001 });
    at(w, { x });
    cast.push(w);
  }

  /* bore floor: top of the crankcase, open bores down into it --------- */
  const floorHoles = [];
  for (let k = 0; k < 6; k++) floorHoles.push(circ(CYL[k], 0, 0.0435, 28));
  const floor = plate(roundPoly([[1.030, -0.135], [1.625, -0.135], [1.625, 0.135], [1.030, 0.135]], 0.012, 3),
    0.012, { axis: 'y', holes: floorHoles, bevel: 0.0008 });
  at(floor, { y: 0.400 });
  cast.push(floor);

  /* thin steel liners, flush with the deck ---------------------------- */
  for (let k = 0; k < 6; k++) {
    mach.push(at(ring(0.042, 0.0435, 0.154, { axis: 'y', segs: seg(40) }), { x: CYL[k], y: 0.477 }));
  }

  /* crankcase: side walls, front wall, rear wall with crank hole ------ */
  const ccSide = [[1.030, 0.262], [1.625, 0.262], [1.625, 0.406], [1.030, 0.406]];
  for (const s of [-1, 1]) {
    const w = plate(ccSide, 0.035, { axis: 'z', bevel: 0.002 });
    at(w, { z: s * 0.1175 });
    cast.push(w);
  }
  const fw = plate([[-0.135, 0.262], [0.135, 0.262], [0.135, 0.406], [-0.135, 0.406]],
    0.024, { axis: 'x', bevel: 0.002 });
  at(fw, { x: 1.612 });
  cast.push(fw);
  const rw = plate([[-0.135, 0.262], [0.135, 0.262], [0.135, 0.406], [-0.135, 0.406]],
    0.015, { axis: 'x', holes: [circ(0, CRANK_Y, 0.070, 24)], bevel: 0.002 });
  at(rw, { x: 1.0225 });
  cast.push(rw);

  /* oil pan rail flange ---------------------------------------------- */
  const flange = plate(roundPoly([[1.015, -0.140], [1.625, -0.140], [1.625, 0.140], [1.015, 0.140]], 0.02, 4),
    0.008, {
      axis: 'y',
      holes: [roundPoly([[1.030, -0.100], [1.600, -0.100], [1.600, 0.100], [1.030, 0.100]], 0.012, 3)],
      bevel: 0.0008,
    });
  at(flange, { y: 0.266 });
  cast.push(flange);

  /* seven bearing beams, bearing housings and cap bolts --------------- */
  for (let i = 0; i < 7; i++) {
    const xm = MAIN[i];
    cast.push(at(box(0.036, 0.040, 0.270, 0.002), { x: xm, y: 0.282 }));
    cast.push(at(ring(0.028, 0.046, 0.036, { axis: 'x', segs: seg(32) }), { x: xm, y: CRANK_Y }));
    for (const s of [-1, 1]) boltAt(zinc, 0.006, 0.010, xm, 0.262, s * 0.038, Math.PI);
  }

  /* stiffening ribs, diagonal ribs, core plugs ------------------------ */
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      cast.push(at(box(0.008, 0.120, 0.010, 0.002), { x: 1.07 + i * 0.075, y: 0.330, z: s * 0.140 }));
    }
    for (const [x, rz] of [[1.11, 0.5], [1.26, -0.5], [1.41, 0.5], [1.56, -0.5]]) {
      cast.push(at(box(0.11, 0.008, 0.010, 0.002), { x, y: 0.330, z: s * 0.140, rz: rz * s }));
    }
    for (const x of [1.12, 1.33, 1.54]) {
      mach.push(at(cyl(0.016, 0.003, { axis: 'z', segs: seg(24) }), { x, y: 0.34, z: s * 0.1365 }));
    }
  }

  /* engine mount brackets both sides near x = 1.33 -------------------- */
  for (const s of [-1, 1]) {
    const br = plate([[1.295, 0.290], [1.365, 0.290], [1.365, 0.370], [1.295, 0.350]],
      0.010, { axis: 'z', bevel: 0.002 });
    at(br, { z: s * 0.140 });
    cast.push(br);
    cast.push(at(cyl(0.020, 0.030, { axis: 'z', segs: seg(24) }), { x: 1.330, y: 0.330, z: s * 0.155 }));
    boltAt(zinc, 0.008, 0.012, 1.330, 0.330, s * 0.172, s > 0 ? Math.PI / 2 : -Math.PI / 2);
  }

  /* oil filter housing on the -Z side --------------------------------- */
  cast.push(at(cyl(0.045, 0.040, { axis: 'z', segs: seg(32) }), { x: 1.44, y: 0.42, z: -0.125 }));
  mach.push(at(cyl(0.047, 0.008, { axis: 'z', segs: seg(32) }), { x: 1.44, y: 0.42, z: -0.149 }));
  for (const dx of [-0.030, 0.030]) boltAt(zinc, 0.006, 0.010, 1.44 + dx, 0.42, -0.155, -Math.PI / 2);

  /* front cover with crank seal boss and perimeter bolts -------------- */
  const fc = plate(roundPoly([[-0.115, 0.262], [0.115, 0.262], [0.115, 0.560], [-0.115, 0.560]], 0.03, 5),
    0.017, { axis: 'x', holes: [circ(0, CRANK_Y, 0.032, 24)], bevel: 0.0015 });
  at(fc, { x: 1.6335 });
  cast.push(fc);
  mach.push(at(ring(0.032, 0.042, 0.012, { axis: 'x', segs: seg(32) }), { x: 1.648, y: CRANK_Y }));
  for (const [z, y] of [[-0.10, 0.28], [0.10, 0.28], [-0.10, 0.54], [0.10, 0.54], [-0.10, 0.41],
    [0.10, 0.41], [0, 0.28], [0, 0.54], [-0.10, 0.35], [0.10, 0.35]]) {
    boltAt(zinc, 0.005, 0.008, 1.642, y, z, 0, 0, -Math.PI / 2);
  }

  /* chain case housing at the rear (crank sprocket lives inside) ------ */
  cast.push(at(ring(0.065, 0.085, 0.075, { axis: 'x', segs: seg(40) }), { x: 1.0525, y: CRANK_Y }));

  outer.add(mesh(mergeGeos(cast), M.castAlu, 'block-casting'));
  outer.add(mesh(mergeGeos(mach), M.machinedAlu, 'block-deck-liners'));
  outer.add(mesh(mergeGeos(zinc), M.zinc, 'block-bolts'));

  return {
    id: 'engine-block',
    pieces: [{ group: outer, side: 0 }],
    anchor: new THREE.Vector3(1.30, 0.34, -0.135),
  };
}

/* ------------------------------------------------------------------ */
/* sump                                                                */
/* ------------------------------------------------------------------ */
function buildSump() {
  const outer = new THREE.Group();
  const cast = [], mach = [], zinc = [], screen = [];

  /* flange with the open middle --------------------------------------- */
  const fl = plate(roundPoly([[1.010, -0.145], [1.630, -0.145], [1.630, 0.145], [1.010, 0.145]], 0.022, 5),
    0.006, {
      axis: 'y',
      holes: [roundPoly([[1.030, -0.100], [1.610, -0.100], [1.610, 0.100], [1.030, 0.100]], 0.014, 4)],
      bevel: 0.0008,
    });
  at(fl, { y: 0.261 });
  cast.push(fl);

  /* about twenty flange bolts ----------------------------------------- */
  const bp = [];
  for (let i = 0; i < 8; i++) { const x = 1.05 + i * 0.078; bp.push([x, 0.125], [x, -0.125]); }
  bp.push([1.615, 0.05], [1.615, -0.05], [1.025, 0.05], [1.025, -0.05]);
  for (const [x, z] of bp) boltAt(zinc, 0.006, 0.010, x, 0.258, z, Math.PI);

  /* pan walls: deep rear (bottom 0.165), shallow front (0.236) -------- */
  const sideOut = [[1.010, 0.258], [1.630, 0.258], [1.630, 0.240], [1.450, 0.240], [1.450, 0.168], [1.010, 0.168]];
  for (const s of [-1, 1]) {
    const w = plate(sideOut, 0.004, { axis: 'z', bevel: 0.0006 });
    at(w, { z: s * 0.128 });
    cast.push(w);
  }
  const b1 = plate(roundPoly([[1.010, -0.130], [1.450, -0.130], [1.450, 0.130], [1.010, 0.130]], 0.012, 3),
    0.004, { axis: 'y', bevel: 0.0006 });
  at(b1, { y: 0.167 });
  cast.push(b1);
  const b2 = plate(roundPoly([[1.450, -0.130], [1.630, -0.130], [1.630, 0.130], [1.450, 0.130]], 0.012, 3),
    0.004, { axis: 'y', bevel: 0.0006 });
  at(b2, { y: 0.238 });
  cast.push(b2);
  const st = plate([[-0.130, 0.165], [0.130, 0.165], [0.130, 0.240], [-0.130, 0.240]],
    0.004, { axis: 'x', bevel: 0.0006 });
  at(st, { x: 1.452 });
  cast.push(st);
  const fw = plate([[-0.130, 0.236], [0.130, 0.236], [0.130, 0.264], [-0.130, 0.264]],
    0.004, { axis: 'x', bevel: 0.0006 });
  at(fw, { x: 1.628 });
  cast.push(fw);
  const rw = plate([[-0.130, 0.165], [0.130, 0.165], [0.130, 0.264], [-0.130, 0.264]],
    0.004, { axis: 'x', bevel: 0.0006 });
  at(rw, { x: 1.012 });
  cast.push(rw);

  /* cooling fins on the deep part ------------------------------------- */
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
    cast.push(at(box(0.38, 0.0015, 0.010), { x: 1.23, y: 0.178 + i * 0.012, z: s * 0.133 }));
  }

  /* drain plug -------------------------------------------------------- */
  boltAt(zinc, 0.010, 0.012, 1.20, 0.165, 0.07, Math.PI);

  /* oil pickup with screen, visible from above ------------------------ */
  cast.push(tube([[1.20, 0.285, 0.06], [1.20, 0.250, 0.06], [1.20, 0.200, 0.06], [1.18, 0.176, 0.06]],
    0.011, { segs: 24, radial: 10 }));
  screen.push(at(cyl(0.018, 0.030, { axis: 'y', segs: seg(20) }), { x: 1.18, y: 0.186, z: 0.06 }));

  /* sheet-metal windage tray ------------------------------------------ */
  const wt = plate(roundPoly([[1.040, -0.115], [1.600, -0.115], [1.600, 0.115], [1.040, 0.115]], 0.02, 4),
    0.004, {
      axis: 'y',
      holes: [circ(1.20, 0.06, 0.030, 20), circ(1.38, -0.05, 0.050, 20)],
      bevel: 0.0006,
    });
  at(wt, { y: 0.246 });
  mach.push(wt);

  outer.add(mesh(mergeGeos(cast), M.castAlu, 'sump-pan'));
  outer.add(mesh(mergeGeos(mach), M.machinedAlu, 'sump-windage-tray'));
  outer.add(mesh(mergeGeos(zinc), M.zinc, 'sump-bolts'));
  outer.add(mesh(mergeGeos(screen), M.mesh, 'sump-pickup-screen'));

  return {
    id: 'sump',
    pieces: [{ group: outer, side: 0 }],
    anchor: new THREE.Vector3(1.25, 0.20, 0.132),
  };
}

/* ------------------------------------------------------------------ */
export function buildEngineCore() {
  return [buildCrankshaft(), buildPistons(), buildBlock(), buildSump()];
}
