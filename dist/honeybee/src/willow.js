import * as THREE from 'three';
import { clamp, lerp, smooth, rng, TAU } from './util.js';
import { groundY } from './layout.js';
import { pathNear } from './camera.js';
import { Geo, instances } from './geo.js';
import { lit, casts } from './shared.js';
import { soften, tubeGeo, barkMaterial } from './tree.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** The old willow leaning over the stream. Returns the group and the places it drips from. */
export function buildWillow() {
  const group = new THREE.Group(), r = rng(2024), g = new Geo(), lips = [];
  const y0 = groundY(-138, -1492) - 6;
  const main = [[-138, y0, -1492], [-146, 24, -1474], [-160, 62, -1441], [-177, 88, -1394], [-192, 99, -1342], [-207, 98, -1292], [-222, 88, -1246], [-233, 73, -1210], [-240, 60, -1186]];
  const [P, R] = soften(main, [15, 11, 8, 6.2, 5, 3.9, 2.7, 1.5, 0.5]);
  // knots and swellings
  R.forEach((x, i) => { R[i] = x * (1 + 0.10 * Math.sin(i * 1.9) + 0.07 * Math.sin(i * 4.3 + 1)); });
  const I = new THREE.Matrix4();
  g.add(tubeGeo(P, R, 40, 0.055, [0.05, 0.036, 0.024], [0.15, 0.115, 0.078], 5), I);
  const ends = [];
  for (let k = 0; k < 11; k++) {
    const i = Math.round(lerp(P.length * 0.3, P.length - 3, (k + r() * 0.5) / 11)), p = P[i], s = k % 2 ? 1 : -1, L = r.range(24, 52) * (1 - 0.4 * k / 11), up = r.range(-0.1, 0.5);
    const Q = [p, [p[0] + s * L * 0.35, p[1] + L * up * 0.5, p[2] + r.range(-0.1, 0.4) * L], [p[0] + s * L * 0.72, p[1] + L * up * 0.55, p[2] + r.range(0, 0.6) * L], [p[0] + s * L, p[1] + L * (up * 0.4 - 0.18), p[2] + r.range(0, 0.8) * L]];
    const [q, rr] = soften(Q, [Math.min(R[i] * 0.75, 2.6), 1.5, 0.9, 0.3]);
    g.add(tubeGeo(q, rr, 14, 0.05, [0.06, 0.045, 0.028], [0.15, 0.12, 0.07], k * 3), I);
    for (let j = 5; j < q.length; j += 2) ends.push(q[j]);
  }
  for (let i = Math.floor(P.length * 0.35); i < P.length; i += 1) { ends.push(P[i]); lips.push([P[i][0], P[i][1] - R[i] * 1.02, P[i][2]]); }

  // hanging withes, each with its narrow leaves
  const leaves = [], tw = new Geo(), up = V(0, 1, 0);
  for (const e of ends) for (let n = 0; n < 3; n++) {
    const L = r.range(12, 40), a = r() * TAU, out = r.range(2, 9), q = [];
    const x0 = e[0] + r.range(-1.5, 1.5), z0 = e[2] + r.range(-1.5, 1.5);
    let ok = true;
    for (let k = 0; k <= 9; k++) {
      const t = k / 9, p = V(x0 + Math.cos(a) * out * Math.sqrt(t) + 0.6 * Math.sin(k * 1.3 + a), e[1] + 1.5 * Math.sin(t * 3) - L * Math.pow(t, 1.25), z0 + Math.sin(a) * out * Math.sqrt(t) + 0.6 * Math.cos(k * 1.1 + a));
      const pn = pathNear(p.x, p.z);
      if (pn.d < 11 && p.y < pn.y + 13) ok = false;
      q.push(p);
    }
    if (!ok) continue;
    const c = new THREE.CatmullRomCurve3(q), T = V(), H = V(), X = V(), Y = V();
    tw.tube(q, (t) => 0.11 * (1 - 0.75 * t), 5, [0.17, 0.15, 0.045, 1]);
    lips.push(q[9].toArray());
    for (let s = 0.12, k = 0; s < 1; s += r.range(1.0, 1.7) / L, k++) {
      const p = c.getPoint(s); c.getTangent(s, T);
      const b = k * 2.4 + a; H.set(Math.cos(b), 0, Math.sin(b)).addScaledVector(T, r.range(0.5, 1.3)); H.y -= 0.5; H.normalize();
      Y.copy(up).addScaledVector(H, -H.y).normalize(); X.crossVectors(H, Y).normalize();
      const k2 = r.range(0.75, 1.25) * (1 - 0.35 * s);
      leaves.push({ m: new THREE.Matrix4().makeBasis(H.clone().multiplyScalar(k2), Y.clone().multiplyScalar(k2), X.clone().multiplyScalar(k2)).setPosition(p), seed: [r(), r(), r(), r()] });
    }
  }
  const bark = new THREE.Mesh(g.build(), barkMaterial()), twigs = new THREE.Mesh(tw.build(), lit({ frag: 's.alb = vC.rgb; s.rough = 0.6; s.trans = 0.3; s.transCol = vec3(1.2, 1.0, 0.3);' }));
  const lg = new Geo();
  lg.sheet(7, 2, (u, v) => { const s = v * 2 - 1, w = 0.42 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.7))), 0.8); return [u * 5.2, 0.12 * Math.abs(s) * w - 0.9 * u * u, s * w]; }, [1, 1, 1, 1], [0, 1, 0]);
  const leaf = instances(lg.build(), lit({
    side: THREE.DoubleSide,
    vert: 'w.xyz += sway(M[3].xyz, 0.35) + n * (sin(uTime * (3.0 + 3.0 * vS.x) + vS.y * 40.0) * 0.10 * uv.x);',
    frag: /* glsl */`
      float mid = 1.0 - smooth(0.0, 0.10, abs(vUv.y - 0.5));
      s.alb = mix(vec3(0.075, 0.13, 0.028), vec3(0.15, 0.20, 0.06), gl_FrontFacing ? 0.1 + 0.3 * vS.z : 0.8) * (1.0 + 0.5 * mid);
      s.alb = mix(s.alb, vec3(0.30, 0.24, 0.04), step(0.90, vS.w) * 0.8);
      s.rough = 0.45; s.trans = 0.85; s.transCol = vec3(1.35, 1.35, 0.30); s.spec = 0.04;`,
  }), leaves);
  leaf.frustumCulled = false;

  // moss along the top, and little ferns in it
  const moss = [], mg = new Geo(), mm = new THREE.Matrix4(), q = new THREE.Quaternion();
  mg.sheet(1, 3, (u, v) => [(u - 0.5) * 0.16 * (1 - v * 0.9), v * 1.0, 0.25 * v * v], [1, 1, 1, 1], [0, 0, 1]);
  for (let i = 0; i < 5200; i++) {
    const t = Math.pow(r(), 0.8) * (P.length - 9) + 4, k = Math.floor(t), f = t - k, a = r.gauss() * 0.75, p = P[k], n = P[k + 1], rad = lerp(R[k], R[k + 1], f) * 1.01;
    const tx = n[0] - p[0], tz = n[2] - p[2], l = Math.hypot(tx, tz) || 1, side = V(-tz / l, 0, tx / l), nrm = side.multiplyScalar(Math.sin(a)).add(V(0, Math.cos(a), 0));
    const o = V(lerp(p[0], n[0], f), lerp(p[1], n[1], f), lerp(p[2], n[2], f)).addScaledVector(nrm, rad);
    q.setFromUnitVectors(up, nrm.add(V(r.gauss(), r.gauss(), r.gauss()).multiplyScalar(0.35)).normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(up, r() * TAU));
    const sz = r.range(0.7, 1.7); mm.compose(o, q, V(sz * 1.6, sz, sz)); moss.push({ m: mm.clone(), seed: [r(), r(), r(), r()] });
  }
  const mossy = instances(mg.build(), lit({ side: THREE.DoubleSide, frag: 's.alb = mix(vec3(0.05, 0.085, 0.012), vec3(0.17, 0.21, 0.035), vUv.y * (0.5 + 0.5 * vS.x)); s.rough = 0.8; s.trans = 0.6; s.transCol = vec3(1.2, 1.3, 0.25); s.ao = 0.35 + 0.65 * vUv.y;' }), moss);
  mossy.frustumCulled = false;
  for (const m of [bark, twigs, leaf, mossy]) group.add(m);
  casts(bark); casts(leaf);
  return { group, lips };
}
