import * as THREE from 'three';
import { clamp, lerp, smooth, rng, TAU } from './util.js';
import { SF, TASTE, discHeight, groundY } from './layout.js';
import { Geo, V, instances } from './geo.js';
import { lit, casts } from './shared.js';
import { CUES } from './camera.js';

// ---------------------------------------------------------------------------
// The sunflower she lands on. Everything is laid out in the frame of the head:
// u along SF.right, v along SF.up, h along SF.n above a shallow dome. The
// florets open from the rim inwards on a golden-angle spiral: old ones outside
// with curled stigmas, a ring shedding pollen, tight buds in the middle.
// ---------------------------------------------------------------------------

const GA = Math.PI * (3 - Math.sqrt(5)), N = 1800, RIM = 7.5;
const CRAWL = [[-1, -3.9], [-0.6, -2.7], [0.1, -1.7], [0.2, -1.25], [-0.3, -0.8]];
const DRINK = [0.2, -0.60];

const crawlDist = (u, v) => {
  let best = 1e9;
  for (let i = 1; i < CRAWL.length; i++) {
    const [ax, ay] = CRAWL[i - 1], [bx, by] = CRAWL[i], dx = bx - ax, dy = by - ay;
    const k = clamp(((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy));
    best = Math.min(best, Math.hypot(u - ax - dx * k, v - ay - dy * k));
  }
  return best;
};
const domeN = (u, v) => {
  const r = Math.hypot(u, v), s = r > 1e-4 ? (discHeight(r + 0.02) - discHeight(Math.max(0, r - 0.02))) / 0.04 : 0;
  return V(r > 1e-4 ? -s * u / r : 0, r > 1e-4 ? -s * v / r : 0, 1).normalize();
};

/** An open sheet: fn(u, v) places it, normals come from its own slope. col(u, v) gives rgba. */
function sheet(g, cols, rows, fn, col) {
  const base = g.count, e = 1e-3;
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const u = i / cols, v = j / rows, uu = Math.min(u, 1 - e), vv = clamp(v, 0, 1 - e);
    const p = fn(uu, vv), a = fn(uu + e, vv), b = fn(uu, vv + e);
    const n = V(b[0] - p[0], b[1] - p[1], b[2] - p[2]).cross(V(a[0] - p[0], a[1] - p[1], a[2] - p[2]));
    if (n.lengthSq() < 1e-16) {                                                          // a pole: ask a little way in
      const w = v > 0.5 ? 0.985 : 0.015, P = fn(uu, w), A = fn(uu + e, w), B = fn(uu, w + e);
      n.set(B[0] - P[0], B[1] - P[1], B[2] - P[2]).cross(V(A[0] - P[0], A[1] - P[1], A[2] - P[2]));
      if (n.lengthSq() < 1e-20) n.set(0, 1, 0);
    }
    g.vert(u > uu || v > vv ? fn(u, v) : p, n.normalize(), u, v, col(u, v));             // closed shapes meet exactly
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = base + j * (cols + 1) + i, c = a + cols + 1;
    g.tri(a, c, a + 1); g.tri(a + 1, c, c + 1);
  }
}
/** A stalk along points: rad and col may change along it. */
function stalk(g, pts, rad, sides, col) {
  const T = V(), X = V(0.93, 0.21, 0.3).normalize(), Y = V(), Z = V(), rows = [];
  pts.forEach((p, j) => {
    const a = pts[Math.max(0, j - 1)], b = pts[Math.min(pts.length - 1, j + 1)], t = j / (pts.length - 1);
    T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    Y.crossVectors(T, X).normalize(); Z.crossVectors(Y, T);
    const r = typeof rad === 'function' ? rad(t) : rad, c = typeof col === 'function' ? col(t) : col, row = [];
    for (let i = 0; i <= sides; i++) {
      const q = i / sides * TAU, n = V().addScaledVector(Y, Math.cos(q)).addScaledVector(Z, Math.sin(q));
      row.push(g.vert([p[0] + n.x * r, p[1] + n.y * r, p[2] + n.z * r], n, i / sides, t, c));
    }
    rows.push(row);
  });
  for (let j = 1; j < rows.length; j++) for (let i = 1; i <= sides; i++) g.quad(rows[j - 1][i - 1], rows[j - 1][i], rows[j][i], rows[j][i - 1]);
}

// --- one floret, standing on y = 0, about .2 across --------------------------
// colour alpha: how high the point stands, for shade and for the give when brushed
const GOLD = [0.84, 0.43, 0.018], DEEP = [0.62, 0.27, 0.012], PALE = [0.90, 0.60, 0.07];
const mixc = (a, b, t, h) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), h];

function floret(stage, fine, r) {
  const g = new Geo(), S = fine ? 20 : 10, five = (a, k) => Math.pow(0.5 + 0.5 * Math.cos(a * 5), k);
  const spin = r() * TAU;
  // the dark scale that stands behind every floret
  const back = r.range(0.15, 0.21);
  sheet(g, 2, fine ? 5 : 3, (u, v) => {
    const s = (u - 0.5) * 2, w = 0.085 * Math.pow(Math.sin(Math.PI * Math.min(v * 0.62 + 0.36, 1)), 0.8);
    return [s * w, v * back, -0.115 - 0.02 * v + Math.abs(s) * 0.035];
  }, (u, v) => mixc([0.075, 0.095, 0.022], [0.050, 0.018, 0.014], smooth(0.5, 0.95, v), v * 0.6));
  if (stage === 0) {
    // a closed bud: five petals pressed into a point
    const h = r.range(0.16, 0.21);
    sheet(g, S, fine ? 9 : 5, (u, v) => {
      const a = u * TAU, rr = 0.082 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.32 + v * 0.68)), 0.75) * (1 - 0.13 * five(a + 0.63, 0.6)) * (v > 0.98 ? 0.02 : 1);
      return [Math.cos(a) * rr, v * h, Math.sin(a) * rr];
    }, (u, v) => mixc([0.26, 0.30, 0.05], [0.50, 0.30, 0.035], smooth(0.2, 0.9, v), 0.2 + 0.7 * v));
    return g;
  }
  // corolla: a slim tube swelling into a bell, then five pointed lobes bent out
  const H = 0.155, open = stage === 1 ? 0.75 : 1;
  sheet(g, S, fine ? 11 : 6, (u, v) => {
    const a = u * TAU, q = a + spin, lobe = Math.pow(Math.abs(Math.cos(q * 2.5)), 0.75);
    if (v < 0.6) {
      const t = v / 0.6, rr = lerp(0.045, 0.082, smooth(0.15, 1, t)) * (1 - 0.05 * five(q, 1));
      return [Math.cos(a) * rr, H * t, Math.sin(a) * rr];
    }
    const t = (v - 0.6) / 0.4, L = 0.088 * lobe * t * open, rr = 0.082 + L * 0.92;
    return [Math.cos(a) * rr, H + 0.052 * Math.sin(Math.min(t, 1) * 2.1) * lobe - 0.075 * L * L / 0.0081, Math.sin(a) * rr];
  }, (u, v) => mixc(v < 0.6 ? DEEP : GOLD, v < 0.6 ? GOLD : PALE, v < 0.6 ? v / 0.6 : (v - 0.6) / 0.4, 0.15 + 0.7 * v));
  // anthers: a dark column with pollen pressed out at the top
  const ah = stage === 1 ? r.range(0.26, 0.31) : r.range(0.20, 0.235);
  sheet(g, fine ? 12 : 6, fine ? 8 : 4, (u, v) => {
    const a = u * TAU, rr = 0.031 * (1 - 0.10 * five(a, 0.7)) * (v > 0.8 ? lerp(1.12, 0.35, Math.pow((v - 0.8) / 0.2, 2)) : lerp(0.8, 1.08, v / 0.8));
    return [Math.cos(a) * rr, lerp(0.06, ah, v), Math.sin(a) * rr];
  }, (u, v) => mixc([0.050, 0.020, 0.014], stage === 1 ? [0.86, 0.46, 0.03] : [0.11, 0.045, 0.02], smooth(0.74, 0.9, v), 0.3 + 0.6 * v));
  if (stage === 2) {
    // the stigma has grown through and split: two arms curling back
    const top = ah + r.range(0.02, 0.055), n = fine ? 10 : 5;
    stalk(g, [[0, ah - 0.02, 0], [0, top, 0]], 0.0095, fine ? 7 : 4, [0.72, 0.40, 0.05, 0.9]);
    for (const s of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const q = i / n * 3.9, R = 0.040 * (1 - 0.35 * i / n), x = s * (0.040 - Math.cos(q) * R), y = top + Math.sin(q) * R;
        pts.push([Math.cos(spin) * x, y, Math.sin(spin) * x]);
      }
      stalk(g, pts, (t) => 0.0105 * (1 - 0.45 * t), fine ? 7 : 4, (t) => mixc([0.74, 0.40, 0.045], [0.80, 0.33, 0.02], t, 1));
    }
  }
  return g;
}

// --- a ray petal, running out along +z, face up --------------------------------
function petalShape(r) {
  const len = r.range(7.4, 9.6), wid = r.range(1.9, 2.6), bow = r.range(-0.10, 0.75), tw = r.range(-0.55, 0.55), cup = r.range(0.10, 0.42), side = r.range(-0.7, 0.7), k = r.range(2.4, 3.6), tipBend = r.range(-0.5, 0.9);
  return (u, v) => {
    const s = (u - 0.5) * 2, w = wid * 0.5 * Math.pow(Math.sin(Math.PI * clamp(Math.pow(v, 0.72) * 0.93 + 0.055, 0, 1)), 0.72);
    const x = s * w, fold = 0.055 * Math.cos(s * Math.PI * k) * smooth(0, 0.25, v) * (1 - 0.6 * v), y = cup * s * s * w * 0.6 + fold;
    const a = tw * v * v, c = Math.cos(a), n = Math.sin(a);
    return [x * c - y * n + side * v * v, x * n + y * c + bow * len * 0.16 * Math.sin(v * 2.2) - tipBend * v * v * v, v * len];
  };
}

const HEAD_VERT = `
  // she brushes past: what stands near her leans away and springs back
  vec3 d = w.xyz - uCam; float far = length(d);
  float give = smoothstep(.75, .15, far)*color.a*color.a;
  w.xyz += d/max(far, .05)*give*.045;
  w.xyz += .003*color.a*vec3(sin(uTime*9. + seed.x*40.), sin(uTime*7. + seed.y*40.), cos(uTime*8. + seed.z*40.))*uWind;
`;
const FLORET_FRAG = `
  float near = smoothstep(5., 1.2, dist);
  float cell = tex(vUv*vec2(2.2, 1.1) + vS.xy*7.).g, fine = tex(vUv*vec2(7., 3.) + vS.yz*3.).r;
  s.alb *= .72 + .42*cell + .22*(fine - .5)*near;
  s.alb = mix(s.alb, s.alb*vec3(.92, .72, .6), vS.w*.5);
  float yellow = smoothstep(.12, .4, vC.r);
  s.n = normalize(s.n + (vec3(fine, cell, tex(vUv*5. + 3.7).b) - .5)*.28*near);
  s.ao = mix(.18, 1., smoothstep(.05, .85, vC.a));
  s.rough = .48; s.spec = .045;
  s.trans = .62*yellow; s.transCol = vec3(1.25, .92, .25);
  s.sheen = vec3(.30, .18, .04)*yellow*.5;
`;
const PETAL_VERT = `
  float bend = uv.y*uv.y;
  w.xyz += n*bend*(.16*sin(uTime*2.3 + seed.x*20.) + .10*sin(uTime*5.1 + seed.y*30.))*(.4 + uWind) + sway(M[3].xyz, .5)*bend;
`;
const PETAL_FRAG = `
  float ridge = tex(vec2(vUv.x*2.3 + vS.x, vUv.y*.10 + vS.y)).r, fibre = tex(vec2(vUv.x*9. + vS.x*3., vUv.y*.5)).g, spot = tex(vUv*vec2(1.1, 3.) + vS.zw).r;
  s.alb = mix(vec3(.80, .335, .008), vec3(.92, .52, .018), smoothstep(.05, .75, vUv.y + (spot - .5)*.35));
  s.alb *= .70 + .34*ridge + .26*fibre;
  s.alb = mix(s.alb, vec3(.50, .16, .008), .55*smoothstep(.22, .0, vUv.y));
  s.alb = mix(s.alb, vec3(.36, .17, .03), .6*smoothstep(.955, 1., vUv.y + (spot - .5)*.04));
  s.n = normalize(s.n + (vec3(ridge, fibre, spot) - .5)*.30);
  s.rough = .40; s.spec = .04; s.trans = .85; s.transCol = vec3(1.25, .98, .22);
  s.sheen = vec3(.4, .25, .05)*.25;
`;
const GREEN_FRAG = `
  float net = tex(vUv*vec2(3., 5.) + vS.xy).g, vein = exp(-pow((vUv.x - .5)*26., 2.));
  float side = smoothstep(.10, .0, abs(fract(vUv.y*7. - abs(vUv.x - .5)*3.4) - .5)*.5)*step(.5, vC.a);
  s.alb *= .65 + .7*net;
  s.alb = mix(s.alb, s.alb*1.6 + vec3(.02, .03, .006), clamp(vein + side*.6, 0., 1.)*.7);
  s.n = normalize(s.n + (vec3(net, tex(vUv*9.).r, tex(vUv*vec2(4., 7.) + .3).b) - .5)*.35);
  s.rough = .62; s.trans = .5; s.transCol = vec3(1.1, 1.35, .35); s.sheen = vec3(.10, .12, .05);
`;

export async function buildSunflower({ breathe = async () => {} } = {}) {
  const group = new THREE.Group(), over = new THREE.Group();
  const B = new THREE.Matrix4().makeBasis(SF.right, SF.up, SF.n).setPosition(SF.c);
  const q = new THREE.Quaternion(), UP = V(0, 1, 0), M = () => new THREE.Matrix4();
  const add = (mesh, shadow = true) => { mesh.frustumCulled = false; if (shadow) casts(mesh); group.add(mesh); return mesh; };

  // --- florets ---------------------------------------------------------------
  const r = rng(2718), KINDS = 4, bins = new Map(), all = [];
  let drink = null;
  for (let i = 0; i < N; i++) {
    const rr = RIM * Math.sqrt((i + 0.5) / N), a = i * GA, u = Math.cos(a) * rr + r.range(-0.015, 0.015), v = Math.sin(a) * rr + r.range(-0.015, 0.015);
    const dd = Math.hypot(u - DRINK[0], v - DRINK[1]);
    if (!drink || dd < drink.dd) drink = { dd, i };
    all.push({ u, v, rr, seed: [r(), r(), r(), r()], i });
  }
  for (const f of all) {
    const n = domeN(f.u, f.v), path = crawlDist(f.u, f.v), isDrink = f.i === drink.i;
    let stage = f.rr < 0.95 + f.seed[0] * 0.25 ? 0 : f.rr < 3.1 + f.seed[1] * 0.7 ? 1 : 2;
    if (isDrink) stage = 3;
    const k = (stage === 0 ? lerp(0.62, 0.95, f.rr / 1.2) : 1.05) * lerp(0.94, 1.08, f.seed[2]);
    const tall = (path < 0.42 ? 0.82 : 1.0 + 0.12 * f.seed[3]);
    q.setFromUnitVectors(UP, n.clone().add(V(f.seed[0] - 0.5, f.seed[1] - 0.5, 0).multiplyScalar(0.22)).normalize());
    const m = M().compose(V(f.u, f.v, discHeight(f.rr) - 0.02), q, V(k, k * tall, k)).multiply(M().makeRotationY(f.seed[3] * TAU)).premultiply(B);
    Object.assign(f, { m, stage, path });
    const fine = path < 2.6, key = `${stage}|${fine ? 1 : 0}|${isDrink ? 0 : f.i % KINDS}`;
    if (!bins.has(key)) bins.set(key, []);
    bins.get(key).push(f);
  }
  const floretMat = lit({ side: THREE.DoubleSide, vert: HEAD_VERT, frag: FLORET_FRAG });
  for (const [key, items] of bins) {
    const [stage, fine, kind] = key.split('|').map(Number);
    let g;
    if (stage === 3) {
      // the floret she drinks from: wide open, its anthers bent aside
      g = new Geo();
      const five = (a) => Math.pow(Math.abs(Math.cos(a * 2.5)), 0.7);
      sheet(g, 40, 16, (u, v) => {
        const a = u * TAU, lobe = five(a);
        if (v < 0.6) { const t = v / 0.6, R = lerp(0.05, 0.098, smooth(0.1, 1, t)); return [Math.cos(a) * R, 0.17 * t, Math.sin(a) * R]; }
        const t = (v - 0.6) / 0.4, L = 0.115 * lobe * t, R = 0.098 + L;
        return [Math.cos(a) * R, 0.17 + 0.05 * Math.sin(t * 2.2) * lobe - 5 * L * L, Math.sin(a) * R];
      }, (u, v) => mixc(v < 0.6 ? DEEP : GOLD, v < 0.6 ? GOLD : PALE, v < 0.6 ? v / 0.6 : (v - 0.6) / 0.4, 0.3 + 0.6 * v));
    } else g = floret(stage, !!fine, rng(100 + stage * 10 + kind));
    add(instances(g, floretMat, items), !!fine);
  }
  await breathe();

  // nectar in it: a bright lens that sinks as she drinks
  const well = all[drink.i], nect = new Geo();
  sheet(nect, 24, 6, (u, v) => { const a = u * TAU, R = 0.088 * v; return [Math.cos(a) * R, 0.012 * v * v, Math.sin(a) * R]; }, () => [0.8, 0.5, 0.12, 1]);
  const uLevel = { value: 0.15 };
  TASTE.nectar.set(0, 0.125, 0).applyMatrix4(well.m);
  add(instances(nect, lit({
    side: THREE.DoubleSide, uniforms: { uLevel }, vertHead: 'uniform float uLevel;',
    vert: 'w = M*vec4(position*vec3(1., 1., 1.)*mix(.52, .98, clamp((uLevel - .075)/.075, 0., 1.)) + vec3(0., uLevel + .0016*sin(length(position.xz)*160. - uTime*38.), 0.), 1.); n = normalize(mat3(M)*vec3(0., 1., 0.));',
    frag: `float edge = length(vUv.y*vec2(1., 0.));
      s.n = normalize(s.n + .34*edge*edge*vec3(sin(vUv.x*6.283), .2, cos(vUv.x*6.283)) + (vec3(tex(vUv*2. + uTime*.2).r, 0., tex(vUv*2.3 - uTime*.17).g) - .5)*.12);
      // amber, seen into rather than off: the sky's mirror is left out, only the sun's glint kept
      s.alb = mix(vec3(.34, .13, .006), vec3(.62, .30, .020), edge); s.rough = 1.; s.spec = 0.; s.trans = .4; s.transCol = vec3(1.3, .8, .1);
      vec3 rf = reflect(-V, s.n);
      s.emit = vec3(.20, .080, .003)*(.4 + 1.2*edge*edge) + vec3(1., .72, .34)*(.55*pow(max(dot(rf, normalize(vec3(-.5, .75, -.3))), 0.), 30.)) + uSunCol*.5*pow(max(dot(rf, uSun), 0.), 90.);`,
  }), [{ m: well.m, seed: well.seed }]), false);

  // --- the cushion under the florets, and the green back of the head --------------
  const under = new Geo();
  sheet(under, 48, 14, (u, v) => { const a = u * TAU, R = 7.62 * v; return [Math.cos(a) * R, Math.sin(a) * R, discHeight(R) - 0.03]; }, (u, v) => [0.045, 0.048, 0.014, 0.1]);
  const BACK = [[7.62, -0.05], [7.7, -0.5], [7.2, -1.35], [5.6, -2.3], [3.2, -3.0], [1.5, -3.7], [1.15, -4.6]];
  sheet(under, 40, 18, (u, v) => {
    const a = u * TAU, x = v * (BACK.length - 1), i = Math.min(Math.floor(x), BACK.length - 2), t = x - i, R = lerp(BACK[i][0], BACK[i + 1][0], t);
    return [Math.cos(a) * R, Math.sin(a) * R, lerp(BACK[i][1], BACK[i + 1][1], t)];
  }, () => [0.085, 0.140, 0.035, 0.2]);
  const greenMat = lit({ side: THREE.DoubleSide, frag: GREEN_FRAG });
  add(instances(under, greenMat, [{ m: B }]));

  // --- ray petals: two rows, each its own bow, twist and fold ----------------------
  const KP = 7, shapes = [], petals = [], rp = rng(31);
  for (let k = 0; k < KP; k++) shapes.push(petalShape(rng(900 + k * 13)));
  const petalAt = (a, R, h, lift, roll, scale) => {
    const out = V(Math.cos(a) * Math.cos(lift), Math.sin(a) * Math.cos(lift), Math.sin(lift)), x = V(-Math.sin(a), Math.cos(a), 0), y = V().crossVectors(out, x);
    return M().makeBasis(x, y, out).multiply(M().makeRotationZ(roll)).scale(V(scale, scale, scale)).setPosition(Math.cos(a) * R, Math.sin(a) * R, h);
  };
  for (const [n, h, lo, hi, s] of [[31, -0.22, 0.02, 0.34, 1.0], [25, -0.06, 0.20, 0.62, 0.88]])
    for (let i = 0; i < n; i++) petals.push({ m: petalAt((i + rp.range(-0.35, 0.35)) / n * TAU + h, 7.42, h, rp.range(lo, hi), rp.range(-0.35, 0.35), s * rp.range(0.86, 1.08)).premultiply(B), seed: [rp(), rp(), rp(), rp()], k: Math.floor(rp() * KP) });
  const petalMat = lit({ side: THREE.DoubleSide, vert: PETAL_VERT, frag: PETAL_FRAG });
  const petalGeo = shapes.map((f) => { const g = new Geo(); sheet(g, 10, 26, f, () => [0.85, 0.45, 0.02, 1]); return g.build(); });
  petalGeo.forEach((g, k) => { const it = petals.filter((p) => p.k === k); if (it.length) add(instances(g, petalMat, it)); });

  // pointed green bracts between and behind them
  const bract = new Geo();
  sheet(bract, 4, 9, (u, v) => { const s = (u - 0.5) * 2, w = 0.55 * Math.pow(Math.sin(Math.PI * clamp(v * 0.72 + 0.27, 0, 1)), 0.9); return [s * w, -0.10 * s * s + 0.35 * v * v, v * 3.4]; }, (u, v) => [0.075, 0.135, 0.030, 0.2]);
  const bracts = [];
  for (let i = 0; i < 44; i++) bracts.push({ m: petalAt(i * GA, 7.35 - (i % 3) * 0.28, -0.55 - (i % 3) * 0.35, rp.range(-0.35, 0.25), rp.range(-0.3, 0.3), rp.range(0.8, 1.2)).premultiply(B), seed: [rp(), rp(), rp(), rp()] });
  add(instances(bract, greenMat, bracts));
  await breathe();

  // --- stem and leaves ------------------------------------------------------------
  const leaf = new Geo();
  sheet(leaf, 12, 18, (u, v) => {
    const s = (u - 0.5) * 2, w = 9.5 * Math.pow(Math.sin(Math.PI * clamp(Math.pow(v, 0.55) * 0.97 + 0.02, 0, 1)), 0.85) * (1 + 0.04 * Math.sin(v * 60));
    return [s * w, 5 * Math.sin(v * 2.4) - 6 * v * v + 1.6 * Math.abs(s) * (1 - v) + 0.5 * Math.sin(v * 16 + s * 3) * Math.abs(s), v * 23 - Math.abs(s) * 3.5 * (1 - v) * 1.2];
  }, () => [0.042, 0.095, 0.016, 1]);
  const leafMat = lit({ side: THREE.DoubleSide, vert: 'w.xyz += sway(M[3].xyz, 3.2)*uv.y*uv.y + vec3(0., .5, 0.)*uv.y*sin(uTime*1.9 + seed.x*20. + uv.x*2.);', frag: GREEN_FRAG });
  const heads = [{ c: SF.c, B, s: 1 }], leaves = [], stems = new Geo(), rl = rng(77);
  // four more of them round about, seen only out of focus
  for (const [x, y, z, ax, az, s] of [[362, 128, -1128, -0.75, 0.5, 1.0], [336, 96, -986, -0.9, 0.1, 0.85], [420, 120, -1036, -0.7, 0.3, 1.1], [330, 108, -1210, -0.5, 0.8, 0.9]]) {
    const n = V(ax, 0.35, az).normalize(), up = V(0, 1, 0).addScaledVector(n, -n.y).normalize(), right = V().crossVectors(up, n);
    heads.push({ c: V(x, y, z), B: M().makeBasis(right, up, n).scale(V(s, s, s)).setPosition(x, y, z), s, n });
  }
  for (const H of heads) {
    const n = H.n ?? SF.n, c = H.c, foot = V(c.x - n.x * 9, 0, c.z - n.z * 9), pts = [];
    foot.y = groundY(foot.x, foot.z) - 2;
    const P0 = c.clone().addScaledVector(n, -4.2 * H.s), P1 = c.clone().addScaledVector(n, -11 * H.s), P2 = foot.clone().setY(c.y - 10);
    for (let i = 0; i <= 12; i++) { const t = i / 12, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), d = t * t; pts.push([P0.x * a + P1.x * b + P2.x * d, P0.y * a + P1.y * b + P2.y * d - 2.5 * b, P0.z * a + P1.z * b + P2.z * d]); }
    for (let i = 1; i <= 14; i++) { const t = i / 14; pts.push([lerp(P2.x, foot.x, t) + Math.sin(t * 5 + c.x) * 1.4, lerp(P2.y, foot.y, t), lerp(P2.z, foot.z, t) + Math.cos(t * 4 + c.z) * 1.4 - 1.4]); }
    stalk(stems, pts, (t) => lerp(1.05, 1.5, t) * H.s, 14, [0.080, 0.130, 0.032, 0.2]);
    for (let i = 0; i < 9; i++) {
      const p = pts[Math.min(pts.length - 1, 13 + Math.floor(i * 1.15))], a = i * 2.4 + c.x, tilt = rl.range(-0.35, 0.15), out = V(Math.cos(a) * Math.cos(tilt), Math.sin(tilt) + 0.25, Math.sin(a) * Math.cos(tilt)).normalize();
      if (H.s === 1 && H === heads[0] && i < 2) continue;                // keep the way to the head clear
      const x = V().crossVectors(UP, out).normalize(), y = V().crossVectors(out, x), s = rl.range(0.75, 1.15) * H.s, root = V(...p).addScaledVector(out, 5 * s);
      stalk(stems, [p, [lerp(p[0], root.x, 0.5), lerp(p[1], root.y, 0.5) + 0.6, lerp(p[2], root.z, 0.5)], root.toArray()], 0.32 * s, 7, [0.085, 0.135, 0.035, 0.2]);
      leaves.push({ m: M().makeBasis(x, y, out).scale(V(s, s, s)).setPosition(root), seed: [rl(), rl(), rl(), rl()] });
    }
  }
  const stem = new THREE.Mesh(stems.build(), greenMat);
  add(stem); add(instances(leaf, leafMat, leaves));
  // the other heads: the same petals round a disc whose florets are only drawn
  const disc = new Geo(), rest = heads.slice(1);
  sheet(disc, 40, 12, (u, v) => { const a = u * TAU, R = 7.6 * v; return [Math.cos(a) * R, Math.sin(a) * R, discHeight(R) + 0.12]; }, () => [0.3, 0.15, 0.03, 1]);
  add(instances(disc, lit({
    vertHead: 'varying vec2 vQ;', vert: 'vQ = position.xy;', fragHead: 'varying vec2 vQ;',
    frag: `float R = length(vQ), dots = tex(vQ*.33).r*tex(vQ*.71 + .4).g*2.;
      s.alb = mix(vec3(.16, .17, .035), mix(vec3(.075, .026, .012), vec3(.55, .26, .02), smoothstep(.25, .7, dots)), smoothstep(1., 2.4, R)); s.rough = .8;`,
  }), rest.map((H) => ({ m: H.B }))), false);
  const more = [];
  for (const H of rest) for (let i = 0; i < 40; i++) more.push({ m: petalAt((i + rp.range(-0.35, 0.35)) / 40 * TAU, 7.4, -0.15, rp.range(0.0, 0.55), rp.range(-0.35, 0.35), rp.range(0.8, 1.05)).premultiply(H.B), seed: [rp(), rp(), rp(), rp()], k: Math.floor(rp() * KP) });
  const cheap = shapes.map((f) => { const g = new Geo(); sheet(g, 4, 9, f, () => [0.85, 0.45, 0.02, 1]); return g.build(); });
  cheap.forEach((g, k) => { const it = more.filter((p) => p.k === k); if (it.length) add(instances(g, petalMat, it)); });
  add(instances(under, greenMat, rest.map((H) => ({ m: H.B }))));
  await breathe();

  // --- dew on the petals, pollen on everything -------------------------------------
  const bead = new Geo(); bead.ellipsoid(0, 0, 0, 1, 0.72, 1, 14, 9, [1, 1, 1, 1]);
  const dew = [], p3 = V();
  for (let i = 0; i < 170; i++) {
    const P = petals[Math.floor(rp() * petals.length)], u = rp.range(0.2, 0.8), v = rp.range(0.25, 0.92), a = shapes[P.k](u, v), s = 0.022 + 0.055 * Math.pow(rp(), 3);
    p3.set(a[0], a[1] + s * 0.5, a[2]).applyMatrix4(P.m);
    q.setFromRotationMatrix(P.m);
    dew.push({ m: M().compose(p3, q, V(s, s, s)), seed: [rp(), rp(), rp(), rp()] });
  }
  add(instances(bead, lit({ frag: 's.alb = vec3(.50, .30, .03); s.rough = .04; s.coat = 1.; s.spec = .05; s.trans = 1.; s.transCol = vec3(1.4, 1.2, .8);' }), dew), false);

  const grain = new Geo().from(new THREE.IcosahedronGeometry(1, 1), [0.85, 0.47, 0.03, 1]);
  for (let i = 0; i < grain.count; i++) for (let c = 0; c < 3; c++) grain.n[i * 3 + c] = grain.p[i * 3 + c];
  const close = all.filter((f) => f.path < 2.0 && f.stage !== 0), dust = [];
  for (let i = 0; i < 6500; i++) {
    const f = close[Math.floor(rp() * close.length)], a = rp() * TAU, where = rp(), s = rp.range(0.0026, 0.0046);
    if (where < 0.6 && f.stage < 3) { const R = 0.034 * Math.sqrt(rp()) + 0.004; p3.set(Math.cos(a) * R, (f.stage === 1 ? 0.275 : 0.215) + rp.range(-0.03, 0.028), Math.sin(a) * R); }
    else { const R = rp.range(0.085, 0.165); p3.set(Math.cos(a) * R, 0.185 - Math.pow((R - 0.09) / 0.08, 2) * 0.03, Math.sin(a) * R); }
    p3.applyMatrix4(f.m);
    dust.push({ m: M().makeScale(s, s, s).setPosition(p3), seed: [rp(), rp(), rp(), rp()] });
  }
  const dustFrag = 'float sp = tex(vUv*3. + vS.xy).g; s.alb = mix(vec3(.80, .38, .015), vec3(.92, .60, .07), vS.z)*(.6 + .7*sp); s.rough = .85; s.trans = .4; s.transCol = vec3(1.2, .9, .3); s.sheen = vec3(.3, .2, .04);';
  add(instances(grain, lit({ vert: 'w.xyz += 0.;', frag: dustFrag }), dust), false);
  // grains her feet and wings knock loose, drifting off down the wind
  const loose = [], rq = rng(515);
  for (let i = 0; i < 520; i++) {
    const t = rq.range(21.5, 26.1), k = clamp((t - 21.6) / 2.0) * 3, j = Math.min(2, Math.floor(k)), u = lerp(CRAWL[j][0], CRAWL[j + 1][0], k - j) + rq.range(-0.7, 0.7), v = lerp(CRAWL[j][1], CRAWL[j + 1][1], k - j) + rq.range(-0.2, 1.1), s = rq.range(0.0026, 0.0045);
    p3.set(u, v, discHeight(Math.hypot(u, v)) + rq.range(0.12, 0.35)).applyMatrix4(B);
    loose.push({ m: M().makeScale(s, s, s).setPosition(p3), seed: [t, rq.range(-1, 1), rq.range(-1, 1), rq.range(-1, 1)] });
  }
  add(instances(grain, lit({
    vert: `float age = uTime - seed.x, on = step(0., age)*step(age, 3.);
      vec3 o = M[3].xyz, puff = seed.yzw*vec3(.9, .7, .9) + vec3(0., .55, 0.);
      w.xyz = o + (w.xyz - o)*on + (puff*(1. - exp(-age*2.2))*.55 + vec3(uWindDir.x, .1, uWindDir.y)*age*age*.22 + .05*sin(vec3(3., 4., 5.)*age + seed.yzw*9.))*on;`,
    frag: dustFrag,
  }), loose), false);

  return {
    group, over, from: 14, to: 31,
    update(t) { uLevel.value = lerp(0.150, 0.075, smooth(CUES.SIP0, CUES.SIP1, t)); },
  };
}
