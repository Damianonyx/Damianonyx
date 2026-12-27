// viewer.js: our own body as we see it (antennae, mandibles, forelegs, whatever we carry) and the shadow it throws.
import * as THREE from 'three';
import { rng, clamp, smoothstep, smoother } from './core.js';
import { EV, project } from './layout.js';
import { Gait } from './gait.js';
import { buildAntGeometry, antMaterial, hairMaterial, lathe } from './antmodel.js';
import { litMaterial } from './light.js';
import { antMatrices, newMatrices, segment, mirror, legMatrices, legHairs, pelletGeometry, pelletMaterial } from './ants.js';
import { buildFragment, fragmentMaterial } from './food.js';

const V3 = THREE.Vector3, M4 = THREE.Matrix4, BEADS = 11;
const prof = (n, r, m) => Array.from({ length: n + 1 }, (_, i) => ({ y: i / n, r: r(i / n), ox: 0, oz: 0, m: m(i / n) }));
// one flagellum bead: narrow neck, full belly, velvet of short sensilla
const beadProfile = () => prof(10, (t) => 0.062 * (0.62 + 0.38 * Math.pow(Math.sin(Math.PI * clamp(0.07 + 0.88 * t, 0, 1)), 0.42)) * (t < 0.03 || t > 0.985 ? 0.55 : 1), (t) => [0.5 + 0.12 * t, 0.5, 0.25 + 0.65 * (1 - smoothstep(0, 0.14, t)), 0.55 + 0.45 * smoothstep(0, 0.18, t)]);
const scapeProfile = () => prof(40, (t) => (t < 0.045 ? 0.09 * Math.sqrt(Math.max(0.04, 1 - (1 - t / 0.045) ** 2)) : 0.058 + 0.030 * smoothstep(0.05, 0.92, t) + 0.014 * smoothstep(0.9, 0.97, t)) * (t > 0.985 ? 0.75 : 1), (t) => [0.35 + 0.3 * t, 0.3, 0.12 + 0.3 * smoothstep(0.93, 1, t), 0.7 + 0.3 * smoothstep(0, 0.1, t)]);
// fine hairs standing on a stretched segment (radius r at the base, unit length along Y)
function velvet(n, rAt, len, w, tilt, seed, stretch) {
  const R = rng(seed), pos = new Float32Array(n * 18), nor = new Float32Array(n * 18), uv = new Float32Array(n * 12);
  for (let i = 0; i < n; i++) { const a = R() * 6.283, y = R.range(0.04, 0.97), r = rAt(y) * 0.93, l = len * R.range(0.55, 1.25), c = Math.cos(a), s = Math.sin(a), b = R() * 0.5 - 0.25, tip = [c * (r + l) - s * b * l, y + tilt * l / stretch, s * (r + l) + c * b * l];
    const A = [c * r - s * w, y, s * r + c * w], B = [c * r + s * w, y, s * r - c * w], C = [c * r, y + 1.6 * w / stretch, s * r], D = [c * r, y - 1.6 * w / stretch, s * r]; pos.set([...A, ...B, ...tip, ...C, ...D, ...tip], i * 18); for (let k = 0; k < 6; k++) nor.set([c * 0.5 + (k > 2 ? -s * 0.6 : 0), 0.7, s * 0.5 + (k > 2 ? c * 0.6 : 0)], i * 18 + k * 3); uv.set([0, 0, 1, 0, 0.5, 1, 0, 0, 1, 0, 0.5, 1], i * 12); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(n * 6).map((_, i) => i), 1)); return g;
}

export const viewerGive = {};
export function create(ctx) {
  const { T, journey } = ctx, group = new THREE.Group(), head = new THREE.Group(); group.add(head); head.matrixAutoUpdate = false; journey.initJourney(); group.userData.dynamic = true;
  const hi = buildAntGeometry(0.62), chitin = antMaterial(T, { firstPerson: true }), hairs = litMaterial({ name: 'sensilla', side: THREE.DoubleSide, fragment: `s.albedo = vec3(0.105, 0.062, 0.031); s.rough = 0.45; s.trans = vec3(0.20, 0.12, 0.055)*(0.3 + 0.7*vUv.y); s.wrap = 0.5; s.ao = 0.55 + 0.45*vUv.y;` });
  const mk = (g, m, parent = group) => { const x = new THREE.Mesh(g, m); x.matrixAutoUpdate = false; x.frustumCulled = false; parent.add(x); return x; }, many = (g, m, n, parent = head) => { const x = new THREE.InstancedMesh(g, m, n); x.frustumCulled = false; parent.add(x); return x; };
  // antennae
  const scapeG = lathe(scapeProfile(), 26), beadG = lathe(beadProfile(), 16), scapes = [0, 1].map(() => mk(scapeG, chitin, head)), sHair = [0, 1].map(() => mk(velvet(420, (y) => 0.058 + 0.030 * y, 0.085, 0.0032, 0.55, 11, 3.6), hairs, head)), beads = many(beadG, chitin, BEADS * 2), bHair = many(velvet(120, (y) => 0.062 * (0.7 + 0.3 * Math.sin(Math.PI * y)), 0.045, 0.0026, 0.6, 12, 0.42), hairs, BEADS * 2), hinge = many(new THREE.SphereGeometry(0.078, 20, 14), litMaterial({ name: 'hinge', fragment: 's.albedo = vec3(0.13, 0.045, 0.018); s.trans = vec3(0.35, 0.12, 0.03)*0.5; s.rough = 0.35; s.clear = 0.3;' }), 2);
  // mandibles with long bristles along the outer edge
  const mandR = mk(hi.mandible, chitin, head), mandL = mk(mirror(hi.mandible), chitin, head), bristleG = (g) => { const R = rng(21), n = 46, pos = [], nor = [], uv = []; for (let i = 0; i < n; i++) { const t = R.range(0.1, 0.85), z = -1.9 * t, o = 0.06 + 0.24 * Math.sin(Math.min(1, t * 1.02) * 2.4) - 0.62 * t * t * t, y = R.range(-0.09, 0.1), l = R.range(0.16, 0.36), w = 0.0045, d = [g * R.range(0.35, 0.8), R.range(-0.3, 0.55), -R.range(0.6, 1)], k = Math.hypot(...d), x = g * (o - 0.03); pos.push(x, y - w, z, x, y + w, z, x + d[0] / k * l, y + d[1] / k * l, z + d[2] / k * l); for (let q = 0; q < 3; q++) nor.push(g * 0.7, 0.6, 0.2); uv.push(0, 0, 1, 0, 0.5, 1); } const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); b.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); b.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); return b; }, brR = mk(bristleG(1), hairs, head), brL = mk(bristleG(-1), hairs, head);
  // forelegs reach further forward than the camera so that every second step comes into view
  const legs = {}; for (const k of ['femur', 'tibia', 'tarsus']) for (let i = 0; i < 2; i++) { legs[k + i] = mk(hi[k], chitin); if (k !== 'tarsus') legs['h' + k + i] = mk(legHairs(k, 170), hairs); else legs['h' + k + i] = mk(velvet(190, () => 0.066, 0.10, 0.0036, 0.8, 14 + i, 1.5), hairs); }
  const reach = new Gait(journey.track, { stride: 5.6, lift: 1.25, scale: 1, project }); reach.off[0] = [-3.25, 0, 7.4]; reach.off[1] = [3.25, 0, 7.4]; reach.plantCache.clear(); const rf = new Float32Array(18), rs = new Float32Array(6);
  // what we carry: the clump waits in the wall, the bread fragment is torn from the loaf
  const clump = mk(pelletGeometry(0.06, 9), pelletMaterial(T, 1.35)), crumb = mk(buildFragment(), fragmentMaterial(T)); clump.castShadow = crumb.castShadow = true;
  const quat = (F) => new THREE.Quaternion().setFromRotationMatrix(new M4().makeBasis(new V3(...F.right), new V3(...F.up), new V3(...F.fwd).negate())), snap = (t) => { const F = journey.at(t); return { q: quat(F), p: new V3(...F.loadPos) }; }, sFree = snap(EV.CLUMP_FREE), sDrop = snap(EV.CLUMP_DROP - 0.001), bFree = snap(EV.BREAD_FREE), dropP = new V3(...journey.dropPos), noTurn = new THREE.Quaternion();
  // the bread changes hands: from the handover on the same piece belongs to the ant in front of us and slides into its jaws
  const { colony } = ctx, ti = colony.ants.findIndex((x) => x.receives), to = newMatrices(), tp = { feet: new Float32Array(18), swing: new Float32Array(6), p: [0, 0, 0], f: [0, 0, 1], u: [0, 1, 0], r: [1, 0, 0] }, tq = new THREE.Quaternion(), tv = new V3(), ts = new V3();
  const taker = (t) => { colony.pose(ti, t, tp); if (tp.visible) { antMatrices(tp, tp.scale, to); to.load.decompose(tv, tq, ts); } };
  let give = null; if (ti >= 0) { const s = snap(EV.FOOD_HANDOVER - 0.001); taker(EV.FOOD_HANDOVER); if (tp.visible) { const inv2 = tq.clone().invert(); give = { q: inv2.clone().multiply(s.q).multiply(bFree.q.clone().invert()), p: s.p.clone().sub(tv).applyQuaternion(inv2), to: new V3(0, -0.1, -0.5) }; viewerGive.gap = give.p.toArray(); } }
  // the complete body only for the shadow pass
  const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }); ghost.userData.depthMaterial = chitin.userData.depthMaterial; const lo = buildAntGeometry(2.2), loL = mirror(lo.mandible), body = newMatrices(), parts = [];
  for (const k in body) { if (k === 'base' || k === 'load') continue; const g = k === 'mandR' ? lo.mandible : k === 'mandL' ? loL : k.startsWith('fun') ? lo.funiculus : lo[k.replace(/\d$/, '')], m = mk(g, ghost); m.userData.shadowOnly = true; parts.push([k, m]); }
  const o = newMatrices(), a = new V3(), b = new V3(), c = new V3(), e = new V3(), up = new V3(), out = new V3(), prev = new V3(), cur = new V3(), m = new M4(), inv = new M4(), q = new THREE.Quaternion(), one = new V3(1, 1, 1), eu = new THREE.Euler(0, 0, 0, 'YXZ');
  const pose = { headYaw: 0, headPitch: 0, gasterPitch: 0, mandible: 0, antL: [0, 0], antR: [0, 0], feet: null };

  function update(t, F) {
    head.matrix.makeBasis(a.set(...F.right), b.set(...F.up), c.set(...F.fwd).negate()).setPosition(...F.eye); head.matrixWorldNeedsUpdate = true; up.set(0, 1, 0);
    for (let i = 0; i < 2; i++) {
      const A = i ? F.antR : F.antL, g = i ? 1 : -1; a.set(g * 1.05, -1.55, -0.85); b.set(A.elbow[0] * 1.02, A.elbow[1] - 0.22, A.elbow[2] - 0.45); segment(scapes[i].matrix, a, b, 1, up); sHair[i].matrix.copy(scapes[i].matrix); scapes[i].matrixWorldNeedsUpdate = sHair[i].matrixWorldNeedsUpdate = true; m.makeTranslation(b.x, b.y, b.z); hinge.setMatrixAt(i, m);
      // the flagellum bends like a whip: a curve that leaves the elbow forwards and droops into the tip
      e.set(...A.tip); const L = e.distanceTo(b); c.copy(b).lerp(e, 0.45); c.y += 0.16 * L + 0.10 * Math.sin(t * 5.1 + i * 2); c.x += g * 0.05 * L; prev.copy(b);
      for (let k = 0; k < BEADS; k++) { const v = (k + 1) / BEADS, w = 1 - v; cur.set(w * w * b.x + 2 * v * w * c.x + v * v * e.x, w * w * b.y + 2 * v * w * c.y + v * v * e.y, w * w * b.z + 2 * v * w * c.z + v * v * e.z); segment(m, prev, cur, 0.92 + 0.5 * smoothstep(0, 0.85, v) - (k === BEADS - 1 ? 0.12 : 0), up); beads.setMatrixAt(i * BEADS + k, m); bHair.setMatrixAt(i * BEADS + k, m); prev.copy(cur); }
    }
    beads.instanceMatrix.needsUpdate = bHair.instanceMatrix.needsUpdate = hinge.instanceMatrix.needsUpdate = true;
    for (const [x, h, g] of [[mandR, brR, 1], [mandL, brL, -1]]) { m.makeRotationFromEuler(eu.set(0.20, g * (0.10 - F.mandible * 0.72), g * -0.62)).setPosition(g * 1.10, -1.92, -2.0).multiply(inv.makeScale(0.98, 1.1, 1.22)); x.matrix.copy(m); h.matrix.copy(m); x.matrixWorldNeedsUpdate = h.matrixWorldNeedsUpdate = true; }
    // legs
    const B = F.body; up.set(...B.u); reach.feet(t, rf, rs);
    for (let i = 0; i < 2; i++) { const g = i ? 1 : -1; out.set(...B.r).multiplyScalar(g); a.set(...B.p).addScaledVector(up, 1.35).addScaledVector(b.set(...B.f), 3.5).addScaledVector(out, 1.05); e.set(rf[i * 3], rf[i * 3 + 1], rf[i * 3 + 2]); legMatrices(o, i, a.clone(), e.clone(), up, out, 1.12); for (const k of ['femur', 'tibia', 'tarsus']) { legs[k + i].matrix.copy(o[k + i]); legs['h' + k + i].matrix.copy(o[k + i]); legs[k + i].matrixWorldNeedsUpdate = legs['h' + k + i].matrixWorldNeedsUpdate = true; } }
    // loads
    const Q = q.setFromRotationMatrix(head.matrix), P = cur.set(...F.loadPos), k = Math.min(1, F.speed / 15), wob = 0.02 * k * Math.sin(t * 17); if (t < EV.CLUMP_GRAB) P.set(...journey.digPoint);
    if (t < EV.CLUMP_FREE) Q.copy(sFree.q); else if (t < EV.CLUMP_FREE + 0.4) Q.slerp(sFree.q, 1 - smoother(0, 0.4, t - EV.CLUMP_FREE)); else if (t >= EV.CLUMP_DROP) { Q.copy(sDrop.q); P.copy(sDrop.p).lerp(dropP, Math.min(1, ((t - EV.CLUMP_DROP) / 0.13) ** 2)); }
    Q.multiply(noTurn.setFromEuler(eu.set(wob, 0, wob * 1.4))); clump.matrix.compose(P, Q, one.set(1.32, 1.25, 1.32)); clump.visible = t < 34; clump.matrixWorldNeedsUpdate = true;
    q.setFromRotationMatrix(head.matrix); P.set(...F.loadPos); if (t < EV.BREAD_FREE) q.identity(); else { noTurn.copy(bFree.q).invert(); q.multiply(noTurn); q.slerp(noTurn.identity(), 1 - smoother(0, 0.3, t - EV.BREAD_FREE)); } crumb.matrix.compose(P, q, one.set(1, 1, 1)); crumb.visible = t >= EV.BREAD_GRAB;
    if (t >= EV.FOOD_HANDOVER && give) { const w = 1 - smoother(0, 0.5, t - EV.FOOD_HANDOVER); taker(t); crumb.visible = tp.visible; Q.copy(tq).multiply(give.q); P.copy(give.p).multiplyScalar(w).addScaledVector(give.to, 1 - w).applyQuaternion(tq).add(tv); crumb.matrix.compose(P, Q, one.set(1, 1, 1)); }
    crumb.matrixWorldNeedsUpdate = true;
    // shadow body
    Object.assign(pose, { p: B.p, f: B.f, u: B.u, r: B.r, feet: F.feet, mandible: F.mandible, headYaw: -F.head.yaw, headPitch: F.head.pitch }); antMatrices(pose, 1, body); const sun = F.indoor < 0.98; for (const [k2, x] of parts) { x.visible = sun; x.matrix.copy(body[k2]); x.matrixWorldNeedsUpdate = true; }
  }
  return { group, update };
}
