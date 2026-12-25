// The pocket watch, and how it comes apart and back together.
import * as THREE from '../vendor/three.module.min.js';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { TAU, DEG, lerp, clamp, smooth, smoother, easeOutBack, easeOutCubic, easeInCubic, rng } from './util.js';
import {
  extrude, gear, escapeWheel, bridgeGeometry, sectorPlate, enamelPanel, lathe, smoothProfile, ropeRing, coinEdge,
  brilliant, numeral, ROMAN,
} from './geometry.js';
import { CUE, beats, gearAngle, secondAngle, minuteAngle, hourAngle, sectorOpen, swing, loopTau } from './timeline.js';
import { U } from './shared.js';

const PIVOT_Y = 21; // where the chain hangs from
const SWING_ANGLE = 4.6 * DEG;

const mesh = (geo, mat, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
};

export function buildWatch(M) {
  const root = new THREE.Group(); // stays at the origin
  const hang = new THREE.Group(); // swings about the pivot
  const body = new THREE.Group();
  hang.position.y = PIVOT_Y;
  body.position.y = -PIVOT_Y;
  root.add(hang);
  hang.add(body);
  const rand = rng(1234);

  /* ---------- case: concentric rings that turn into an armillary ---------- */
  const rings = [];
  const addRing = (group, openScale, axis, tilt, spin, delay) => {
    body.add(group);
    rings.push({ group, openScale, axis: new THREE.Vector3(...axis).normalize(), tilt, spin, delay });
  };

  const outer = new THREE.Group();
  outer.add(
    mesh(lathe(smoothProfile([[4.78, 0.42], [4.92, 0.4], [5.02, 0.26], [5.05, 0.06]], 14), 256, 24), M.goldPolished),
    mesh(lathe([[5.05, 0.06], [5.0, 0.03], [5.0, 0.0]], 256, 24), M.goldPolished),
    mesh(lathe([[5.0, 0.0], [5.09, -0.06], [5.13, -0.3], [5.13, -0.6], [5.09, -0.84], [5.0, -0.9]], 256, 12), M.goldEngraved),
    mesh(lathe(smoothProfile([[5.0, -0.9], [5.06, -0.95], [4.95, -1.15], [4.6, -1.34], [4.2, -1.4]], 24), 256, 24), M.goldPolished),
  );
  const bead = new THREE.SphereGeometry(0.043, 10, 8);
  outer.add(beadRing(bead, M.goldPolished, 5.02, 0.015, 220), beadRing(bead, M.goldPolished, 5.02, -0.915, 220));
  addRing(outer, 1.72, [1, 0.35, 0], 0.42, 0.10, 0);

  const mid = new THREE.Group();
  mid.add(
    mesh(ropeRing(4.71, 0.115, { strands: 4, turns: 132, amp: 0.2, segs: 1320, tube: 14 }), M.goldPolished, 0, 0, 0.42),
    mesh(lathe(smoothProfile([[4.83, 0.33], [4.8, 0.43], [4.78, 0.42]], 5), 256, 24), M.goldPolished),
  );
  addRing(mid, 1.62, [0.25, 1, 0], -0.5, -0.16, 0.25);

  const inner = new THREE.Group();
  inner.add(
    mesh(lathe(smoothProfile([[4.62, 0.46], [4.57, 0.47], [4.47, 0.33], [4.41, 0.12], [4.39, 0.02], [4.39, -0.12]], 24), 256, 24), M.goldPolished),
    mesh(lathe([[4.62, 0.46], [4.62, 0.2]], 256, 24), M.goldSatin),
  );
  addRing(inner, 1.34, [1, -0.6, 0], 0.3, 0.2, 0.5);

  const collar = new THREE.Group(); // rim around the open heart
  collar.add(
    mesh(ropeRing(2.71, 0.075, { strands: 3, turns: 84, amp: 0.2, segs: 840, tube: 12 }), M.goldPolished, 0, 0, 0.06),
    mesh(lathe(smoothProfile([[2.8, 0.03], [2.76, 0.08], [2.66, 0.05], [2.6, -0.06], [2.6, -0.3], [2.68, -0.34]], 18), 200, 18), M.goldPolished),
    beadRing(new THREE.SphereGeometry(0.026, 8, 6), M.goldPolished, 2.605, 0.0, 150),
  );
  addRing(collar, 1.98, [1, 0.9, 0], -0.12, 0.35, 0.1);

  /* ---------- dial: twelve hinged sectors ---------- */
  const sectors = [];
  const gem = brilliant();
  const R0 = 2.8, R1 = 4.37, half = TAU / 24;
  const plateGeo = sectorPlate(R0, R1, Math.PI / 2 - half, Math.PI / 2 + half, 0.09, 0.008, 0.012);
  const enamelGeo = enamelPanel(R0, R1, Math.PI / 2 - half, Math.PI / 2 + half, 0.048, 0.055, 3, 4);
  // raised gold fillet around each enamel panel
  const filletGeo = panelFillet(R0, R1, Math.PI / 2 - half, Math.PI / 2 + half, 0.055, 0.017, 0.05);
  const pipGeo = new THREE.SphereGeometry(0.032, 12, 8);
  const pipBig = new THREE.SphereGeometry(0.05, 14, 10);
  const collet = lathe(smoothProfile([[0.075, 0.0], [0.14, 0.02], [0.152, 0.07], [0.135, 0.11], [0.115, 0.1]], 12), 40, 1);
  const prong = new THREE.SphereGeometry(0.024, 8, 6);
  // plate, fillet, collet, prongs and minute pips are one casting, one draw
  const cast = [plateGeo, filletGeo, moved(collet, 0, 4.035, 0.05)];
  for (let k = 0; k < 4; k++) {
    const a = (k + 0.5) * (TAU / 4);
    cast.push(moved(prong, Math.cos(a) * 0.118, 4.035 + Math.sin(a) * 0.118, 0.165));
  }
  for (let k = -2; k <= 2; k++) {
    const a = Math.PI / 2 + (k / 60) * TAU;
    cast.push(moved(k ? pipGeo : pipBig, Math.cos(a) * 4.255, Math.sin(a) * 4.255, 0.055));
  }
  const sectorGold = mergeGeometries(cast.map((c) => (c.index ? c.toNonIndexed() : c)));
  for (let i = 0; i < 12; i++) {
    const g = new THREE.Group(); // turned to its hour
    g.rotation.z = -(i / 12) * TAU;
    const slide = new THREE.Group(); // moves out along local +y
    const tilt = new THREE.Group(); // hinges about the outer edge
    tilt.position.y = R1;
    const leaf = new THREE.Group();
    leaf.position.y = -R1;
    g.add(slide);
    slide.add(tilt);
    tilt.add(leaf);
    leaf.add(mesh(sectorGold, M.gold), mesh(enamelGeo, M.enamel), mesh(numeral(ROMAN[i], 0.86, 1.12, 0.1), M.goldNumeral, 0, 3.37, 0.1));
    // sapphire hour marker
    const stone = mesh(gem, M.sapphire, 0, 4.035, 0.145);
    stone.scale.setScalar(0.13);
    stone.rotation.z = rand() * TAU;
    leaf.add(stone);
    body.add(g);
    sectors.push({ g, slide, tilt, leaf });
  }

  /* ---------- base plate: a camera shutter in eight blades ---------- */
  const blades = [];
  const bladeGeo = sectorPlate(0.02, 3.0, 0, TAU / 8 + 0.34, 0.03, 0.004, 0.006);
  const PV = 3.0; // blades pivot out here
  for (let i = 0; i < 8; i++) {
    const g = new THREE.Group();
    g.rotation.z = (i / 8) * TAU;
    const p = new THREE.Group();
    p.position.set(PV, 0, 0);
    const b = mesh(bladeGeo, M.plate, -PV, 0, -0.98 + i * 0.012);
    p.add(b);
    g.add(p);
    body.add(g);
    blades.push(p);
  }

  /* ---------- the going train ---------- */
  const gears = [];
  const mod = 0.055;
  const addGear = (geo, mat, x, y, z, ratio, phase, jewel = true, hubR = 0.16) => {
    const g = new THREE.Group();
    const wheel = mesh(geo, mat);
    g.add(wheel);
    if (jewel) {
      g.add(mesh(jewelSetting(hubR), M.wheelPale, 0, 0, 0.05));
      const s = mesh(cabochonGeo, M.sapphire, 0, 0, 0.085);
      s.scale.setScalar(hubR * 0.62);
      g.add(s);
    }
    body.add(g);
    const i = gears.length;
    const oa = Math.atan2(y, x) + rand.range(-0.35, 0.35);
    gears.push({
      group: g, wheel, ratio, phase, home: new THREE.Vector3(x, y, z),
      out: { a: oa, r: rand.range(6.6, 9.2), z: rand.range(-1.6, 0.6), tilt: rand.range(-0.5, 0.5), tiltY: rand.range(-0.5, 0.5), orbit: rand.range(0.02, 0.06) * rand.sign() },
      delay: i * 0.06,
    });
    return gears[gears.length - 1];
  };
  // Places wheel b so it meshes with a, `ang` radians round from a's centre.
  const meshed = (a, Na, Nb, ang) => {
    const d = ((Na + Nb) * mod) / 2 + 0.004;
    const x = a.home.x + Math.cos(ang) * d, y = a.home.y + Math.sin(ang) * d;
    const sa = TAU / Na, sb = TAU / Nb;
    const ratio = (-a.ratio * Na) / Nb;
    const phase = ang + Math.PI - sb * (0.5 - (ang - a.phase) / sa);
    return { x, y, ratio, phase };
  };
  const G = (N, o) => gear({ N, m: mod, ...o });

  const zA = -0.52, zB = -0.3, zC = -0.72;
  const A1 = addGear(G(46, { spokes: 6, twist: 0.35, rim: 0.13, hub: 0.24 }), M.wheel, -1.02, 0.98, zA, 1, 0.1);
  let p = meshed(A1, 46, 30, -0.1);
  const A2 = addGear(G(30, { spokes: 5, hub: 0.26 }), M.wheelRose, p.x, p.y, zA, p.ratio, p.phase);
  p = meshed(A2, 30, 24, -1.27);
  const A3 = addGear(G(24, { spokes: 0, holes: 6, hub: 0.24 }), M.wheel, p.x, p.y, zA, p.ratio, p.phase);
  p = meshed(A3, 24, 34, 3.6);
  const A4 = addGear(G(34, { spokes: 5, twist: -0.3, hub: 0.22 }), M.wheelPale, p.x, p.y, zA, p.ratio, p.phase);
  p = meshed(A1, 46, 16, 3.72);
  addGear(G(16, { spokes: 0, holes: 4, hub: 0.2 }), M.wheelRose, p.x, p.y, zA, p.ratio, p.phase, true, 0.12);
  // lower tier, seen through the spokes
  const C1 = addGear(G(40, { spokes: 7, hub: 0.2, rim: 0.12 }), M.wheelRose, 0.35, 1.45, zC, -1.15, 0.0, false);
  p = meshed(C1, 40, 34, -2.25);
  const C2 = addGear(G(34, { spokes: 6, hub: 0.2, rim: 0.12 }), M.wheel, p.x, p.y, zC, p.ratio, p.phase, false);
  p = meshed(C2, 34, 30, -0.62);
  addGear(G(30, { spokes: 5, twist: 0.3, hub: 0.2, rim: 0.12 }), M.wheelRose, p.x, p.y, zC, p.ratio, p.phase, false);
  p = meshed(C2, 34, 26, -2.4);
  addGear(G(26, { spokes: 5, hub: 0.2, rim: 0.14 }), M.wheelPale, p.x, p.y, zC, p.ratio, p.phase, false);
  // centre wheel under the hands
  addGear(gear({ N: 64, m: 0.027, depth: 0.07, spokes: 5, twist: 0.5, rim: 0.12, hub: 0.3 }), M.wheel, 0, 0, zB, -0.62, 0, false);

  // escape wheel, kicked round by each beat
  const escape = new THREE.Group();
  escape.add(mesh(escapeWheel(0.46, 0.06), M.steel), mesh(jewelSetting(0.09), M.wheelPale, 0, 0, 0.03));
  escape.position.set(0.28, -1.98, zB);
  body.add(escape);
  gears.push({ group: escape, wheel: escape, escape: true, home: escape.position.clone(), out: { a: -1.3, r: 7.4, z: 0.4, tilt: 0.3, tiltY: -0.3, orbit: 0.05 }, delay: 0.3 });

  // balance: rim, timing screws, hairspring
  const balance = new THREE.Group();
  const swingArm = new THREE.Group();
  const rimShape = new THREE.Shape();
  rimShape.absarc(0, 0, 0.86, 0, TAU, false);
  rimShape.holes.push(new THREE.Path().absarc(0, 0, 0.75, 0, TAU, true));
  swingArm.add(mesh(extrude(rimShape, 0.11, 0.02, { curve: 80 }), M.wheelPale));
  const armS = new THREE.Shape([[-0.78, -0.035], [-0.16, -0.055], [0.16, -0.055], [0.78, -0.035], [0.78, 0.035], [0.16, 0.055], [-0.16, 0.055], [-0.78, 0.035]].map(([x, y]) => new THREE.Vector2(x, y)));
  const armG = extrude(armS, 0.06, 0.012);
  for (let k = 0; k < 2; k++) {
    const a = mesh(armG, M.wheelPale);
    a.rotation.z = (k * Math.PI) / 2;
    swingArm.add(a);
  }
  const screwHead = new THREE.CylinderGeometry(0.042, 0.042, 0.09, 14);
  for (let k = 0; k < 14; k++) {
    const a = ((k + 0.5) / 14) * TAU;
    const s = mesh(screwHead, k % 2 ? M.blued : M.gold, Math.cos(a) * 0.9, Math.sin(a) * 0.9, 0);
    s.rotation.z = a - Math.PI / 2;
    swingArm.add(s);
  }
  const hair = mesh(hairspring(0.13, 0.6, 8.5, 0.011), M.blued, 0, 0, 0.09);
  balance.add(swingArm, hair);
  const bjs = mesh(jewelSetting(0.15), M.wheelPale, 0, 0, 0.1);
  const bj = mesh(cabochonGeo, M.sapphire, 0, 0, 0.135);
  bj.scale.setScalar(0.095);
  balance.add(bjs, bj);
  balance.position.set(-1.42, -1.12, -0.2);
  body.add(balance);
  gears.push({ group: balance, wheel: swingArm, balance: true, home: balance.position.clone(), out: { a: -2.5, r: 7.6, z: 0.6, tilt: -0.3, tiltY: 0.4, orbit: -0.05 }, delay: 0.2 });

  // bridges with blued screws
  const bridges = [];
  const addBridge = (ax, ay, px, py, bow) => {
    const g = new THREE.Group();
    g.add(mesh(bridgeGeometry(ax, ay, 0.24, px, py, 0.2, 0.09, bow), M.bridge));
    const head = mesh(screwGeo, M.blued, ax, ay, 0.045);
    head.rotation.z = rand() * 3;
    g.add(head);
    g.add(mesh(jewelSetting(0.13), M.wheelPale, px, py, 0.05));
    const s = mesh(cabochonGeo, M.sapphire, px, py, 0.085);
    s.scale.setScalar(0.085);
    g.add(s);
    g.position.z = -0.13;
    body.add(g);
    bridges.push({ g, a: Math.atan2(ay, ax) });
  };
  const at = (r, a) => [Math.cos(a) * r, Math.sin(a) * r];
  addBridge(...at(2.42, 0.72), A2.home.x, A2.home.y, 0.3);
  addBridge(...at(2.42, -0.72), A3.home.x, A3.home.y, -0.35);
  addBridge(...at(2.4, -1.12), 0.28, -1.98, 0.2);
  addBridge(...at(2.42, 2.95), -1.42, -1.12, 0.5);

  /* ---------- hands and the little Saturn at the hub ---------- */
  const hands = new THREE.Group();
  hands.position.z = 0.24;
  body.add(hands);
  const hour = mesh(breguet(2.35, 0.16, 0.05), M.gold, 0, 0, 0);
  const minute = mesh(breguet(3.62, 0.125, 0.045), M.gold, 0, 0, 0.08);
  const second = new THREE.Group();
  second.position.z = 0.15;
  second.add(mesh(needle(3.98), M.steel));
  hands.add(hour, minute, second, mesh(lathe(smoothProfile([[0.0, 0.2], [0.13, 0.2], [0.19, 0.16], [0.2, -0.1]], 12), 48), M.gold));
  // where the shrinking Saturn comes to rest
  const hubAnchor = new THREE.Object3D();
  hubAnchor.position.set(0, 0, 0.78);
  body.add(hubAnchor);

  /* ---------- crystal ---------- */
  const crystal = new THREE.Mesh(
    lathe(smoothProfile([[4.5, 0.5], [4.1, 0.78], [3.0, 1.05], [1.6, 1.2], [0.0, 1.26]], 40), 160),
    new THREE.MeshPhysicalMaterial({
      color: 0x000000, roughness: 0.02, metalness: 0, ior: 1.6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      envMapIntensity: 0.5,
    }),
  );
  crystal.renderOrder = 20;
  crystal.userData.opacity = crystal.material.opacity;
  body.add(crystal);

  /* ---------- crown, bow and chain ---------- */
  const top = new THREE.Group();
  body.add(top);
  const pend = mesh(lathe(smoothProfile([[0.62, 0], [0.5, 0.1], [0.4, 0.28], [0.42, 0.42], [0.5, 0.48], [0.5, 0.56], [0.4, 0.6]], 26), 64, 4), M.gold, 0, 4.98, -0.42);
  pend.rotation.x = -Math.PI / 2;
  top.add(pend);
  const crownGrip = mesh(coinEdge(0.52, 0.5, 30, 0.06), M.gold, 0, 5.88, -0.42);
  crownGrip.rotation.x = -Math.PI / 2;
  const crownCap = mesh(lathe(smoothProfile([[0.44, 0.22], [0.42, 0.3], [0.3, 0.38], [0.24, 0.39]], 14), 64, 4), M.gold, 0, 5.88, -0.42);
  crownCap.rotation.x = -Math.PI / 2;
  const crownStone = mesh(cabochonGeo, M.sapphire, 0, 6.25, -0.42);
  crownStone.scale.set(0.24, 0.24, 0.24);
  crownStone.rotation.x = -Math.PI / 2;
  top.add(crownGrip, crownCap, crownStone);
  const bowRing = mesh(ropeRing(0.98, 0.115, { strands: 1, turns: 0, amp: 0.0, segs: 120, tube: 18 }), M.gold, 0, 6.12, -0.42);
  bowRing.scale.set(1, 1.08, 1);
  top.add(bowRing);
  for (const s of [-1, 1]) {
    top.add(mesh(new THREE.SphereGeometry(0.17, 24, 16), M.gold, s * 0.62, 5.38, -0.42));
  }
  const links = 46;
  const linkGeo = chainLink();
  const chain = new THREE.InstancedMesh(linkGeo, M.gold, links);
  chain.castShadow = chain.receiveShadow = true;
  chain.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < links; i++) {
    dummy.position.set(0, 7.33 + i * 0.44, -0.42);
    dummy.rotation.set(0, i % 2 ? 0.5 : Math.PI / 2 + 0.5, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    chain.setMatrixAt(i, dummy.matrix);
  }
  top.add(chain);

  /* ---------- animation ---------- */
  const q = new THREE.Quaternion(), ident = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);

  function update(t) {
    const opening = t < 24;
    const sw = swing(t);
    hang.rotation.z = sw * SWING_ANGLE;
    body.rotation.y = 0.16 * swing(t - 0.55 < 0 ? t - 0.55 + 45 : t - 0.55) + 0.0;
    body.rotation.z = -sw * SWING_ANGLE * 0.18;

    U.uReveal.value = opening ? 10 : t >= CUE.sweepEnd ? 10 : ((t - CUE.sweepStart) / (CUE.sweepEnd - CUE.sweepStart)) * TAU * 1.02;
    U.uRecess.value = opening ? 1 - smooth(CUE.shutter - 0.4, CUE.shutter + 1.0, t) : smooth(CUE.gearsInEnd - 1.4, CUE.gearsInEnd, t);

    // rings: an armillary sphere when open
    const ringT = opening ? smoother(CUE.ringsOut, CUE.ringsOut + 2.6, t) : 0;
    for (const r of rings) {
      const k = opening ? smoother(CUE.ringsOut + r.delay, CUE.ringsOut + 2.4 + r.delay, t) : 0;
      const ang = k * (r.tilt + 0.16 * Math.sin((t - 10) * 0.55 + r.delay * 9)) + Math.sin(k * Math.PI) * 1.1 * Math.sign(r.tilt);
      r.group.quaternion.setFromAxisAngle(r.axis, ang);
      q.setFromAxisAngle(zAxis, ringT * (t - CUE.ringsOut) * r.spin);
      r.group.quaternion.multiply(q);
      // a mechanical settle as they lock on the way back
      const settle = opening ? 0 : 0.035 * Math.exp(-(t - CUE.sweepEnd) * 6) * (t > CUE.sweepEnd ? Math.sin((t - CUE.sweepEnd) * 38) : 0);
      r.group.scale.setScalar(lerp(1, r.openScale, k) * (1 + settle * 0.2));
      r.group.position.z = Math.sin(k * Math.PI) * 0.9 - k * 0.6;
    }

    // dial sectors: petals
    sectors.forEach((s, i) => {
      const raw = sectorOpen(i, t);
      let u, lift;
      if (opening) {
        u = smoother(0, 1, raw);
        lift = Math.sin(raw * Math.PI);
      } else {
        u = 1 - easeInCubic(1 - raw);
        lift = Math.sin(raw * Math.PI) * 0.7;
      }
      const breathe = u * 0.05 * Math.sin(t * 1.1 + i * 1.7);
      s.slide.position.y = u * 2.75 + (opening ? 0 : u * 7);
      s.slide.position.z = lift * 1.5 + u * (0.35 + (opening ? 0 : 3.5)) + breathe * 2;
      s.tilt.rotation.x = -(lift * 0.95 + u * (opening ? 0.34 : 1.2) + breathe);
      s.slide.rotation.y = opening ? 0 : u * 2.2;
      s.g.visible = opening || raw < 1;
    });

    // shutter
    const sh = opening ? smoother(CUE.shutter, CUE.shutter + CUE.shutterDur, t) : 1 - smoother(CUE.gearsIn - 0.2, CUE.gearsIn + 1.1, t);
    blades.forEach((b, i) => {
      b.rotation.z = -sh * 1.5;
      b.position.x = PV + sh * 1.6;
      b.visible = opening ? sh < 1 : t > CUE.gearsIn - 0.2;
      b.scale.setScalar(Math.max(1e-4, 1 - sh * (opening ? 0.35 : 1)));
      b.position.z = -sh * (opening ? 0.8 : 2.2);
    });

    // wheels
    const master = gearAngle(t);
    const bt = beats(t);
    const tau = loopTau(t);
    for (const g of gears) {
      let k;
      if (opening) k = smoother(CUE.gearsOut + g.delay, CUE.gearsOut + g.delay + 2.0, t);
      else k = 1 - easeOutCubic((t - CUE.gearsIn - g.delay * 1.4) / 1.6);
      const o = g.out;
      const a0 = Math.atan2(g.home.y, g.home.x), r0 = Math.hypot(g.home.x, g.home.y);
      const drift = opening ? (t - CUE.gearsOut) * o.orbit : 0;
      const sweepIn = opening ? 0 : k * 2.4;
      const a = lerp(a0, o.a, k) + Math.sin(k * Math.PI) * 0.5 + drift * k + sweepIn;
      const r = lerp(r0, o.r + (opening ? 0 : 3), k);
      g.group.position.set(Math.cos(a) * r, Math.sin(a) * r, lerp(g.home.z, opening ? o.z : -6, k) + Math.sin(k * Math.PI) * (opening ? 1.1 : 0.4));
      g.group.rotation.set(o.tilt * k, o.tiltY * k, 0);
      const vis = opening ? 1 : smooth(CUE.gearsIn + g.delay * 1.4, CUE.gearsIn + g.delay * 1.4 + 0.5, t);
      g.group.scale.setScalar(Math.max(0.0001, vis * lerp(1, 1.15, k)));
      if (g.escape) g.wheel.rotation.z = -bt * (TAU / 15) + (opening ? smooth(8, 20, t) * 12 : 0);
      else if (g.balance) {
        const run = tau >= 0 ? 1 - smooth(CUE.tickStop, CUE.tickStop + 1.6, tau) : smooth(-2.4, -1.3, tau);
        const b = Math.cos((tau * TAU) / 1) * 2.1 * run;
        g.wheel.rotation.z = b;
        hair.rotation.z = b * 0.32;
        const breathe = 1 + b * 0.025;
        hair.scale.set(breathe, breathe, 1);
      } else g.wheel.rotation.z = master * g.ratio + g.phase;
    }
    bridges.forEach((b, i) => {
      const k = opening ? smoother(CUE.gearsOut - 0.25 + i * 0.05, CUE.gearsOut + 1.4 + i * 0.05, t) : 1 - easeOutCubic((t - CUE.gearsIn - 1.1 - i * 0.12) / 0.9);
      const d = k * 5.5;
      b.g.position.set(Math.cos(b.a) * d, Math.sin(b.a) * d, -0.13 + Math.sin(k * Math.PI) * 1.2 - k * 1.5);
      b.g.rotation.z = k * 0.6;
      b.g.visible = k < 0.999;
      b.g.scale.setScalar(Math.max(0.0001, 1 - k * 0.7));
    });

    // hands: whirl to twelve and retract, later spring back out
    const gone = opening ? smooth(CUE.release + 0.45, CUE.handsGone, t) : 0;
    const back = opening ? 1 : easeOutBack((t - CUE.handsIn) / 0.6, 1.7);
    const len = Math.max(0.0001, opening ? 1 - gone : back * smooth(CUE.handsIn, CUE.handsIn + 0.05, t));
    const whirl = opening ? smoother(CUE.release, CUE.handsGone, t) : 1 - smoother(CUE.handsIn, CUE.handsIn + 0.95, t);
    const spin = (a, turns) => {
      const target = Math.round(a / TAU + 0.5) * TAU + turns * TAU;
      return -lerp(a, opening ? target : -turns * TAU, whirl);
    };
    hour.rotation.z = spin(hourAngle(t), 1);
    minute.rotation.z = spin(minuteAngle(t), 3);
    second.rotation.z = spin(secondAngle(t), 4);
    for (const h of [hour, minute, second]) h.scale.set(Math.min(1, len * 1.4 + 0.001), len, 1);
    hands.visible = len > 0.001;
    hands.position.z = 0.24 - gone * 0.8;
    const hs = opening ? 1 - smooth(CUE.handsGone - 0.1, CUE.handsGone + 0.5, t) : 1;
    hands.scale.setScalar(Math.max(0.0001, hs));

    // crystal
    const lift = opening ? smoother(CUE.crystalLift, CUE.crystalLift + 1.0, t) : 1 - smoother(CUE.crystalClose - 0.7, CUE.crystalClose, t);
    crystal.position.z = lift * 3.2;
    // the glare thins out as the glass lifts off, so it never leaves in one frame
    crystal.material.envMapIntensity = 0.42 * (1 - lift);
    crystal.material.specularIntensity = 1 - smooth(0.1, 0.9, lift);
    crystal.material.opacity = crystal.userData.opacity * (1 - smooth(0.1, 0.9, lift));
    crystal.visible = lift < 0.999;

    // crown and chain leave upwards, and drop back with a clank
    let y;
    if (opening) y = easeInCubic((t - CUE.chainUp) / 1.7) * 26;
    else {
      const d = clamp((t - CUE.crownIn) / (CUE.crownLock - CUE.crownIn));
      const after = t - CUE.crownLock;
      y = 20 * (1 - d * d * (3 - 2 * d) * (0.35 + 0.65 * d)) + (after > 0 ? 0.14 * Math.exp(-after * 9) * Math.abs(Math.sin(after * 22)) : 0);
    }
    top.position.y = y;
    top.visible = opening ? t < CUE.chainUp + 1.7 : t > CUE.crownIn;
  }

  return { root, body, update, hubAnchor, hang };
}

/* ---------- small parts ---------- */

const moved = (geo, x, y, z) => geo.clone().translate(x, y, z);

function beadRing(geo, mat, r, z, n) {
  const m = new THREE.InstancedMesh(geo, mat, n);
  const o = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    o.position.set(Math.cos(a) * r, Math.sin(a) * r, z);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  }
  m.castShadow = false;
  m.receiveShadow = true;
  return m;
}

const cabochonGeo = (() => {
  const g = new THREE.SphereGeometry(1, 28, 14, 0, TAU, 0, Math.PI / 2);
  g.rotateX(Math.PI / 2);
  g.scale(1, 1, 0.62);
  return g;
})();

function jewelSetting(r) {
  return lathe(smoothProfile([[r * 0.6, 0.02], [r * 0.7, 0.045], [r * 0.95, 0.04], [r * 1.05, 0.0], [r * 1.05, -0.05]], 14), 36);
}

const screwGeo = (() => {
  const s = new THREE.Shape();
  const r = 0.115, w = 0.016;
  const a = Math.asin(w / r);
  s.absarc(0, 0, r, a, Math.PI - a, false);
  s.lineTo(-r * 0.98, w);
  s.lineTo(r * 0.98, w);
  const lower = new THREE.Shape();
  lower.absarc(0, 0, r, Math.PI + a, TAU - a, false);
  lower.lineTo(r * 0.98, -w);
  lower.lineTo(-r * 0.98, -w);
  return mergeGeometries([extrude(s, 0.07, 0.014), extrude(lower, 0.07, 0.014)]);
})();

function hairspring(r0, r1, turns, w) {
  const n = 420, pts = [];
  for (let i = 0; i <= n; i++) {
    const k = i / n, a = k * turns * TAU, r = lerp(r0, r1, k);
    pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
  }
  const c = new THREE.CatmullRomCurve3(pts);
  const g = new THREE.TubeGeometry(c, 900, w, 5, false);
  g.scale(1, 1, 2.2);
  return g;
}

/** Breguet hand: tapered blade with a hollow eccentric moon. */
function breguet(L, w, depth) {
  const s = new THREE.Shape();
  const my = L * 0.76, mr = w * 1.45;
  s.moveTo(-w * 0.62, -L * 0.13);
  s.lineTo(-w * 0.3, 0);
  s.lineTo(-w * 0.5, L * 0.1);
  s.lineTo(-w * 0.2, my - mr * 0.96);
  s.absarc(0, my, mr, -Math.PI / 2 - 0.2, Math.PI / 2 + 0.16, true);
  s.lineTo(-w * 0.1, L * 0.88);
  s.lineTo(0, L);
  s.lineTo(w * 0.1, L * 0.88);
  s.absarc(0, my, mr, Math.PI / 2 - 0.16, -Math.PI / 2 + 0.2, true);
  s.lineTo(w * 0.5, L * 0.1);
  s.lineTo(w * 0.3, 0);
  s.lineTo(w * 0.62, -L * 0.13);
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, my + mr * 0.12, mr * 0.62, 0, TAU, true);
  s.holes.push(hole);
  return extrude(s, depth, 0.016, { curve: 24, segs: 3 });
}

function needle(L) {
  const s = new THREE.Shape();
  s.moveTo(-0.03, -0.95);
  s.absarc(0, -1.02, 0.12, 2.2, 0.9 - TAU * 0 + Math.PI * 2 - 0.0, false);
  s.lineTo(0.03, -0.9);
  s.lineTo(0.03, 0);
  s.lineTo(0.008, L);
  s.lineTo(-0.008, L);
  s.lineTo(-0.03, 0);
  s.closePath();
  return extrude(s, 0.025, 0.005, { curve: 20 });
}

function chainLink() {
  // stadium-shaped link of round wire
  const pts = [], w = 0.14, h = 0.155;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU;
    pts.push(new THREE.Vector3(Math.cos(a) * w, Math.sin(a) * w + Math.sign(Math.sin(a) + 1e-9) * h, 0));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 48, 0.052, 10, true);
}

/** Thin raised frame around one sector. */
function panelFillet(r0, r1, a0, a1, z, w, inset) {
  const s = new THREE.Shape(), hole = new THREE.Path();
  const ring = (d) => {
    const pts = [], n = 16;
    const ri = r0 + d, ro = r1 - d;
    for (let i = 0; i <= n; i++) {
      const a = a0 + d / ro + (a1 - a0 - (2 * d) / ro) * (i / n);
      pts.push(new THREE.Vector2(Math.cos(a) * ro, Math.sin(a) * ro));
    }
    for (let i = n; i >= 0; i--) {
      const a = a0 + d / ri + (a1 - a0 - (2 * d) / ri) * (i / n);
      pts.push(new THREE.Vector2(Math.cos(a) * ri, Math.sin(a) * ri));
    }
    return pts;
  };
  s.setFromPoints(ring(inset - w));
  hole.setFromPoints(ring(inset + w).reverse());
  s.holes.push(hole);
  const g = extrude(s, 0.034, 0.01, { segs: 3 });
  g.translate(0, 0, z);
  return g;
}
