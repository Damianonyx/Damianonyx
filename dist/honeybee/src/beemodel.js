// beemodel.js — the worker honeybee: parametric anatomy, three levels of detail,
// all motion in the vertex shader from per-instance attributes. Faces -z, up +y,
// feet on y=0, length 1.30 cm. 1 unit = 1 cm.
import * as THREE from 'three';
import { Geo, at, V } from './geo.js';
import { lit, casts, U } from './shared.js';
import { clamp, lerp, smooth, rng } from './util.js';

// ---------------------------------------------------------------- constants
const DET = {
  hero: { body: 1.0, hair: 1.0, seg: 1.0, hairs: 14000, wingBlades: 7, name: 'hero' },
  near: { body: 0.42, hair: 0.16, seg: 0.55, hairs: 2200, wingBlades: 5, name: 'near' },
  far:  { body: 0.16, hair: 0.0,  seg: 0.3,  hairs: 0,     wingBlades: 0, name: 'far' },
};
const PART = { // per-vertex part ids (aPart.x) and sub-ids (aPart.y)
  THORAX: 0, HEAD: 1, ABD: 2, EYE: 3, OCEL: 4, MAND: 5, PROB: 6,
  LEG: 7, ANT: 8, WING: 9, HAIR: 10, CLAW: 11,
};
const ABD_SEGS = 6;
// abdomen profile: [z, halfWidth, yBottom, yTop] — six overlapping tergites
const ABD_PROF = [
  [0.00, 0.150, 0.150, 0.400], [0.10, 0.196, 0.108, 0.436],
  [0.20, 0.214, 0.082, 0.448], [0.30, 0.208, 0.072, 0.442],
  [0.40, 0.186, 0.072, 0.424], [0.50, 0.152, 0.082, 0.396],
  [0.58, 0.112, 0.104, 0.360], [0.64, 0.070, 0.132, 0.322],
  [0.68, 0.026, 0.168, 0.272], [0.70, 0.004, 0.200, 0.240],
];
const LEG_DEF = [
  // hip, coxa->knee, knee->foot, side, index, hind?
  { hip: [0.15, 0.20, -0.30], knee: [0.30, 0.10, -0.44], foot: [0.34, 0.00, -0.60], s: 1, i: 0, hind: false },
  { hip: [0.16, 0.18, -0.16], knee: [0.34, 0.12, -0.14], foot: [0.40, 0.00, -0.10], s: 1, i: 1, hind: false },
  { hip: [0.15, 0.18, -0.02], knee: [0.32, 0.16, 0.16],  foot: [0.36, 0.00, 0.34],  s: 1, i: 2, hind: true },
];
const WING_DEF = [
  { s: 1, hind: false, root: [0.14, 0.40, -0.10], len: 1.02, wid: 0.30, sweep: 0.30, tilt: 0.10, y: 0.415 },
  { s: 1, hind: true,  root: [0.13, 0.38, -0.02], len: 0.74, wid: 0.20, sweep: 0.34, tilt: 0.12, y: 0.400 },
];
// wing vein network in wing-plane coordinates (x out along the wing, y back), cm
const VEINS = [
  [[0.02, 0.02], [0.30, 0.10], [0.62, 0.13], [0.92, 0.10], [1.00, 0.06]],   // costa
  [[0.02, 0.00], [0.28, 0.02], [0.55, 0.02], [0.80, -0.02], [0.97, -0.04]], // subcosta
  [[0.03, -0.02], [0.30, -0.06], [0.60, -0.10], [0.88, -0.12], [0.99, -0.10]], // radius
  [[0.04, -0.05], [0.25, -0.14], [0.50, -0.20], [0.72, -0.22], [0.90, -0.20]], // media
  [[0.05, -0.07], [0.20, -0.20], [0.40, -0.26], [0.60, -0.27]],             // cubitus
  [[0.30, 0.10], [0.32, -0.06]], [[0.62, 0.13], [0.60, -0.10]],             // cross veins
  [[0.55, 0.02], [0.50, -0.20]], [[0.80, -0.02], [0.72, -0.22]],
  [[0.28, 0.02], [0.25, -0.14]], [[0.30, -0.06], [0.40, -0.26]],
];
const PTEROSTIGMA = [[0.86, 0.075], [0.97, 0.055], [0.97, -0.005], [0.86, 0.015]];

// ---------------------------------------------------------------- materials
// One shader source for every bee part. The vertex stage reads aPart
// (part id, sub id, side, tipness) plus pivots and performs the whole skeleton:
// head, antennae, proboscis, abdomen pump, six legs with a tripod gait, wings.
const BEE_VERT_HEAD = /* glsl */`
attribute vec4 aPart;   // x part id, y sub id, z side (+1/-1), w tipness 0 root..1 tip
attribute vec4 aP0;     // primary pivot (joint)
attribute vec4 aP1;     // secondary pivot
attribute vec4 aP2;     // rest direction / extra
attribute vec4 aAnim;   // gait phase, walk, fly, wing phase
attribute vec4 aHead;   // yaw, pitch, probe, breathe
attribute vec4 aHead2;  // ant yaw, ant pitch, pollen, seed
varying vec4 vPart;
varying float vTip;
uniform float uTime;
float bhash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 brot(vec3 p, vec3 o, vec3 ax, float a){
  float c = cos(a), s = sin(a); ax = normalize(ax);
  return o + ax * dot(ax, p - o) * (1.0 - c) + (p - o) * c + cross(ax, p - o) * s;
}
float bseg(float id, float sub){ return step(abs(aPart.x - id) * 100.0 + abs(aPart.y - sub) * 0.1, 0.5); }
// leg joint angles for one leg: returns (coxa swing, femur lift, tibia bend)
vec3 legAngles(float idx, float side, float phase, float walk, float fly){
  float trip = (idx < 0.5 || (idx > 1.5 && idx < 2.5)) ? 0.0 : 3.14159265;
  float ph = phase + trip;
  float sw = sin(ph) * 0.42 * walk;
  float lift = max(0.0, sin(ph + 1.5707963)) * 0.55 * walk;
  float bend = 0.35 + lift * 1.4 + walk * 0.25;
  // flight: legs drawn up and trailing
  sw = mix(sw, -0.55, fly);
  lift = mix(lift, 0.9, fly);
  bend = mix(bend, 1.5, fly);
  return vec3(sw, lift, bend);
}
vec3 beeMotion(vec3 p, out float tipGlow){
  tipGlow = 0.0;
  float part = aPart.x, sub = aPart.y, side = aPart.z, tip = aPart.w;
  float phase = aAnim.x, walk = aAnim.y, fly = aAnim.z, wph = aAnim.w;
  float yaw = aHead.x, pitch = aHead.y, probe = aHead.z, breathe = aHead.w;
  float seed = aHead2.w;
  vec3 q = p;
  // ---- abdomen: breathing pump + slight curve, pivoting at the petiole
  float ab = bseg(2.0, 0.0);
  if (ab > 0.5) {
    float z = p.z;
    float k = smoothstep(0.0, 0.7, z);
    float pump = 1.0 + 0.045 * breathe * (0.4 + 0.6 * k);
    q.y = 0.26 + (q.y - 0.26) * pump;
    q.x *= 1.0 + 0.02 * breathe * k;
    q.z += 0.012 * breathe * k;
    q = brot(q, vec3(0.0, 0.26, 0.02), vec3(0.0, 1.0, 0.0), 0.05 * sin(uTime * 0.7 + seed * 6.28) * k);
  }
  // ---- head group: neck pivot, yaw/pitch
  float hg = bseg(1.0, 0.0) + bseg(3.0, 0.0) + bseg(4.0, 0.0) + bseg(5.0, 0.0) + bseg(6.0, 0.0);
  if (hg > 0.5) {
    vec3 neck = vec3(0.0, 0.30, -0.36);
    q = brot(q, neck, vec3(0.0, 1.0, 0.0), yaw);
    q = brot(q, neck, vec3(1.0, 0.0, 0.0), pitch);
  }
  // ---- antennae: base yaw/pitch + searching + elbow bend
  float an = bseg(8.0, 0.0);
  if (an > 0.5) {
    vec3 base = vec3(0.055 * side, 0.40, -0.50);
    float search = 0.22 * sin(uTime * 1.7 + seed * 40.0 + side) + aHead2.x;
    float elb = 0.5 + 0.3 * sin(uTime * 2.3 + seed * 31.0) + aHead2.y;
    q = brot(q, base, vec3(0.0, 1.0, 0.0), search * 0.6 + yaw * 0.5);
    q = brot(q, base, vec3(1.0, 0.0, 0.0), -0.35 + 0.25 * sin(uTime * 1.3 + seed * 20.0) + aHead2.y * 0.5);
    // elbow: flagellum (sub 1) bends relative to scape (sub 0)
    if (sub > 0.5) {
      vec3 elbow = base + vec3(0.02 * side, 0.10, -0.09);
      q = brot(q, elbow, vec3(1.0, 0.0, 0.0), elb * 0.5 - 0.25);
    }
  }
  // ---- proboscis: folded under the head -> extended forward-down
  float pr = bseg(6.0, 0.0);
  if (pr > 0.5) {
    vec3 base = vec3(0.0, 0.24, -0.50);
    // folded: rotated back under the head; extended: pointing forward and down
    float fold = (1.0 - probe) * 2.4;
    q = brot(q, base, vec3(1.0, 0.0, 0.0), fold);
    q = brot(q, base, vec3(0.0, 1.0, 0.0), 0.15 * sin(uTime * 3.0 + seed * 9.0) * probe);
  }
  // ---- legs
  float lg = bseg(7.0, 0.0) + bseg(11.0, 0.0);
  if (lg > 0.5) {
    float idx = sub;
    vec3 hip = aP0.xyz;
    vec3 knee = aP1.xyz;
    vec3 foot = aP2.xyz;
    vec3 ang = legAngles(idx, side, phase, walk, fly);
    // coxa swing about the body's long axis at the hip
    q = brot(q, hip, vec3(0.0, 1.0, 0.0), ang.x * side);
    // femur lift about the lateral axis through the hip
    q = brot(q, hip, vec3(1.0, 0.0, 0.0), -ang.y * 0.8);
    // tibia bend about the knee
    q = brot(q, knee, vec3(1.0, 0.0, 0.0), ang.z * 0.7);
    // keep feet near the ground in stance: small vertical correction
    float stance = (1.0 - fly) * walk;
    q.y += stance * 0.02 * sin(phase + (idx < 0.5 || (idx > 1.5 && idx < 2.5) ? 0.0 : 3.14159265));
  }
  // ---- wings: folded flat over the abdomen when fly=0; collapse when flying
  float wg = bseg(9.0, 0.0);
  if (wg > 0.5) {
    vec3 root = aP0.xyz;
    float foldA = (1.0 - fly);
    // folded: rotate back and down to lie over the abdomen, slightly apart
    q = brot(q, root, vec3(0.0, 1.0, 0.0), side * (0.10 + 0.06 * sin(uTime * 0.9 + seed * 5.0)) * foldA);
    q = brot(q, root, vec3(1.0, 0.0, 0.0), -1.35 * foldA);
    // flying: solid wings collapse to nothing (scaled to zero at the root)
    q = mix(q, root, fly);
  }
  return q;
}
`;
const BEE_VERT = /* glsl */`
  // the normal follows the same motion: move a neighbour point along with it
  float tipGlow, tg;
  vec3 bp = beeMotion(position, tipGlow), bq = beeMotion(position + normal*.004, tg);
  w = M*vec4(bp, 1.);
  vec3 bn = mat3(M)*(bq - bp);
  n = dot(bn, bn) > 1e-14 ? normalize(bn) : vec3(0., 1., 0.);
  vPart = aPart; vTip = tipGlow;
`;
const BEE_FRAG_HEAD = /* glsl */`
varying vec4 vPart;
varying float vTip;
uniform float uTime;
uniform sampler2D uNoise;
vec3 beeAlb(vec3 base, vec4 part, vec4 seed, vec3 w, out float rough, out float trans, out float sheen, out float coat, out float spec){
  float id = part.x, sub = part.y, side = part.z, tip = part.w;
  float sd = seed.x;
  rough = 0.55; trans = 0.0; sheen = 0.0; coat = 0.0; spec = 0.04;
  vec3 alb = base;
  // age: young pale and fuzzy, old darker and shiny
  float age = seed.y;
  float dark = mix(1.15, 0.55, age);
  if (id < 0.5) { // thorax: golden-tan fur
    alb = vec3(0.52, 0.33, 0.13) * dark;
    alb *= 0.85 + 0.3 * tex(w.xy * 3.0 + w.z).r;
    sheen = 0.7 * (1.0 - age * 0.6);
    rough = 0.75;
  } else if (id < 1.5) { // head
    alb = vec3(0.10, 0.065, 0.035) * dark;
    sheen = 0.35 * (1.0 - age * 0.5);
    rough = 0.6;
  } else if (id < 2.5) { // abdomen: amber bands with dark rear margins
    float z = w.z;
    float band = fract(z * 4.2 + 0.15);
    float margin = smoothstep(0.72, 0.80, band);
    vec3 amber = vec3(0.42, 0.17, 0.035) * dark;
    vec3 darkb = vec3(0.035, 0.022, 0.012);
    alb = mix(amber, darkb, margin);
    // pale hair bands at the front of each tergite
    float hairBand = smoothstep(0.10, 0.0, band) * 0.5;
    alb = mix(alb, vec3(0.55, 0.40, 0.20) * dark, hairBand);
    alb *= 0.9 + 0.2 * tex(w.xz * 5.0).r;
    coat = 0.55; rough = 0.28; spec = 0.5;
    sheen = 0.25 * (1.0 - age * 0.7) * (1.0 - margin);
  } else if (id < 3.5) { // compound eye: dark brown-black, hexagonal facets, coat 1
    vec2 f = vec2(atan(w.y - 0.30, w.x * side) * 6.0, w.z * 9.0);
    vec3 cell = tex(f * 0.35).bgr;
    float facet = cell.b;
    alb = vec3(0.020, 0.012, 0.006) * (0.7 + 0.6 * facet);
    coat = 1.0; rough = 0.12; spec = 0.9;
  } else if (id < 4.5) { // ocelli
    alb = vec3(0.03, 0.02, 0.01); coat = 1.0; rough = 0.08; spec = 1.0;
  } else if (id < 5.5) { // mandibles
    alb = vec3(0.06, 0.04, 0.02) * dark; rough = 0.35; coat = 0.4;
  } else if (id < 6.5) { // proboscis: reddish brown, hairy, spoon tip
    alb = vec3(0.20, 0.08, 0.04) * dark;
    if (sub > 0.5) alb = vec3(0.28, 0.12, 0.06) * dark; // glossa
    rough = 0.5; sheen = 0.4;
  } else if (id < 7.5) { // legs
    alb = vec3(0.09, 0.055, 0.028) * dark;
    // pollen basket on the hind tibia (sub 2), loaded with a pellet
    if (sub > 1.5 && part.w > 0.3 && part.w < 0.8) {
      float pel = seed.z;
      alb = mix(alb, vec3(0.75, 0.38, 0.06), pel);
      sheen = 0.3 * pel;
    }
    rough = 0.45; coat = 0.25;
  } else if (id < 8.5) { // antennae
    alb = vec3(0.07, 0.045, 0.025) * dark; rough = 0.4; coat = 0.3;
  } else if (id < 9.5) { // wing membrane: transparent amber-grey, thin-film iridescence
    float ir = 0.5 + 0.5 * sin(18.0 * (w.x + w.y) + 6.0 * w.z);
    alb = mix(vec3(0.55, 0.50, 0.42), vec3(0.45, 0.52, 0.60), ir * 0.4);
    alb *= 0.8 + 0.4 * tex(w.xy * 8.0).r;
    rough = 0.15; trans = 0.85; coat = 0.6; spec = 0.7;
    // veins: dark lines from the segment network
    float v = 0.0;
    v += abs(w.y - 0.02 - 0.10 * w.x);
    v += abs(w.y + 0.06 + 0.10 * w.x);
    v += abs(w.y - 0.10 - 0.03 * sin(w.x * 4.0));
    float vein = 1.0 - smoothstep(0.0, 0.012, v);
    alb = mix(alb, vec3(0.10, 0.07, 0.04), vein * 0.8);
    trans *= 1.0 - vein * 0.7;
  } else if (id < 10.5) { // hair strands
    float t = tip;
    alb = mix(vec3(0.30, 0.18, 0.07), vec3(0.52, 0.33, 0.13), t) * dark;
    rough = 0.55; trans = 0.5; sheen = 0.6;
  } else { // claws
    alb = vec3(0.05, 0.035, 0.02); rough = 0.3; coat = 0.5;
  }
  return alb;
}
`;
const BEE_FRAG = /* glsl */`
  float rough, trans, sheen, coat, spec;
  vec3 alb = beeAlb(vC.rgb, vPart, vS, vW, rough, trans, sheen, coat, spec);
  s.alb = alb; s.a = 1.0; s.n = normalize(vN);
  s.rough = rough; s.trans = trans; s.transCol = vec3(1.0, 0.85, 0.6);
  s.ao = 1.0; s.emit = vec3(0.0); s.spec = spec; s.sheen = vec3(1.0, 0.72, 0.36)*sheen; s.coat = coat;
  // micro bump on the thorax fur and abdomen
  if (vPart.x < 0.5 || (vPart.x > 1.5 && vPart.x < 2.5)) {
    float h = tex(vW.xz * 14.0 + vW.y).r;
    s.n = bump(s.n, vW, h * 0.01, 0.6);
  }
`;
// hair material: same motion, but strands are thin and glow from behind
const HAIR_FRAG = /* glsl */`
  float rough, trans, sheen, coat, spec;
  vec3 alb = beeAlb(vC.rgb, vPart, vS, vW, rough, trans, sheen, coat, spec);
  s.alb = alb; s.a = 1.0; s.n = normalize(vN);
  s.rough = 0.55; s.trans = 0.5; s.transCol = vec3(1.0, 0.8, 0.5);
  s.ao = 1.0; s.emit = vec3(0.0); s.spec = 0.02; s.sheen = vec3(0.6, 0.43, 0.2); s.coat = 0.0;
`;
// wing membrane: blended, no depth write, iridescent
const WING_FRAG = /* glsl */`
  float rough, trans, sheen, coat, spec;
  vec3 alb = beeAlb(vC.rgb, vPart, vS, vW, rough, trans, sheen, coat, spec);
  float a = 0.16 * (1.0 - vPart.w * 0.3);
  // shimmer with the wing phase
  a *= 0.7 + 0.3 * sin(vPart.w * 20.0 + uTime * 40.0);
  s.alb = alb; s.a = a; s.n = normalize(vN);
  s.rough = 0.15; s.trans = 0.9; s.transCol = vec3(1.0, 0.9, 0.7);
  s.ao = 1.0; s.emit = vec3(0.0); s.spec = 0.8; s.sheen = vec3(0.0); s.coat = 0.7;
`;

// ---------------------------------------------------------------- geometry builders
function profileAt(prof, z) {
  // linear interpolation of [z, halfWidth, yBottom, yTop]
  if (z <= prof[0][0]) return prof[0].slice(1);
  for (let i = 0; i < prof.length - 1; i++) {
    if (z <= prof[i + 1][0]) {
      const a = prof[i], b = prof[i + 1];
      const t = (z - a[0]) / (b[0] - a[0]);
      return [lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t)];
    }
  }
  return prof[prof.length - 1].slice(1);
}
// ellipsoid patch: centre, radii, angular ranges, colour fn(u,v,n)->[r,g,b]
function ellipsoidPatch(g, cx, cy, cz, rx, ry, rz, seg, rings, part, sub, side,
  phi0 = 0, phi1 = Math.PI * 2, theta0 = 0, theta1 = Math.PI, colFn = null, tipFn = null) {
  const base = g.p.length / 3;
  for (let j = 0; j <= rings; j++) {
    const th = lerp(theta0, theta1, j / rings);
    for (let i = 0; i <= seg; i++) {
      const ph = lerp(phi0, phi1, i / seg);
      const nx = Math.sin(th) * Math.cos(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(ph);
      const p = [cx + rx * nx, cy + ry * ny, cz + rz * nz];
      const n = [nx / rx, ny / ry, nz / rz];
      const nl = Math.hypot(n[0], n[1], n[2]) || 1;
      const c = colFn ? colFn(i / seg, j / rings, [nx, ny, nz]) : [1, 1, 1];
      const tip = tipFn ? tipFn(i / seg, j / rings) : 0;
      g.vert(p, [n[0] / nl, n[1] / nl, n[2] / nl], i / seg, j / rings, c, [part, sub, side, tip]);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < seg; i++) {
      const a = base + j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
      g.tri(a, c, b); g.tri(b, c, d);
    }
  }
}
// tapered tube along a polyline with per-point radius; part/sub/side/tip per vertex
function tube(g, pts, radii, seg, part, sub, side, colFn = null, tipFn = null, capEnd = true) {
  const base = g.p.length / 3;
  const n = pts.length;
  for (let j = 0; j < n; j++) {
    const p = pts[j];
    const t = j / (n - 1);
    const tan = j < n - 1 ? V(pts[j + 1][0] - p[0], pts[j + 1][1] - p[1], pts[j + 1][2] - p[2])
      : V(p[0] - pts[j - 1][0], p[1] - pts[j - 1][1], p[2] - pts[j - 1][2]);
    tan.normalize();
    let up = Math.abs(tan.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0);
    const bi = V().crossVectors(tan, up).normalize();
    up = V().crossVectors(bi, tan).normalize();
    const r = radii[j];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const nx = Math.cos(a), ny = Math.sin(a);
      const dir = V().addScaledVector(bi, nx).addScaledVector(up, ny);
      const pos = [p[0] + dir.x * r, p[1] + dir.y * r, p[2] + dir.z * r];
      const c = colFn ? colFn(t, i / seg) : [1, 1, 1];
      const tip = tipFn ? tipFn(t) : t;
      g.vert(pos, [dir.x, dir.y, dir.z], i / seg, t, c, [part, sub, side, tip]);
    }
  }
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < seg; i++) {
      const a = base + j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
      g.tri(a, c, b); g.tri(b, c, d);
    }
  }
  if (capEnd) {
    const p = pts[n - 1], r = radii[n - 1];
    const ci = g.vert(p, [0, 0, 1], 0.5, 1, colFn ? colFn(1, 0.5) : [1, 1, 1], [part, sub, side, 1]);
    const ring = base + (n - 1) * (seg + 1);
    for (let i = 0; i < seg; i++) g.tri(ring + i, ring + i + 1, ci);
  }
}
// a single hair strand: 2-4 triangles, tapered, curved
function hairStrand(g, root, dir, len, wid, bend, part, sub, side, colFn) {
  const seg = 2;
  const base = g.p.length / 3;
  const d = V(...dir).normalize();
  let up = Math.abs(d.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0);
  const bi = V().crossVectors(d, up).normalize();
  up = V().crossVectors(bi, d).normalize();
  for (let j = 0; j <= seg; j++) {
    const t = j / seg;
    const p = V(...root).addScaledVector(d, len * t).addScaledVector(V(...bend), len * t * t);
    const r = wid * (1 - t * 0.85);
    for (let i = 0; i <= 2; i++) {
      const a = (i / 2) * Math.PI * 2;
      const off = V().addScaledVector(bi, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r);
      const c = colFn ? colFn(t, i / 2) : [1, 1, 1];
      g.vert([p.x + off.x, p.y + off.y, p.z + off.z], [off.x, off.y, off.z], i / 2, t, c, [part, sub, side, t]);
    }
  }
  for (let j = 0; j < seg; j++) {
    for (let i = 0; i < 2; i++) {
      const a = base + j * 3 + i, b = a + 1, c = a + 3, d2 = c + 1;
      g.tri(a, c, b); g.tri(b, c, d2);
    }
  }
}

// ---------------------------------------------------------------- the bee body
function buildBody(detail) {
  const g = new Geo();
  const D = DET[detail];
  const seg = Math.max(4, Math.round(14 * D.body));
  const rings = Math.max(3, Math.round(10 * D.body));
  const r = rng(12345);

  // ---- thorax: densely furred golden-tan ellipsoid
  ellipsoidPatch(g, 0, 0.26, -0.18, 0.20, 0.19, 0.22, seg, rings, PART.THORAX, 0, 0,
    0, Math.PI * 2, 0, Math.PI,
    (u, v, n) => {
      const t = 0.85 + 0.3 * r();
      return [0.52 * t, 0.33 * t, 0.13 * t];
    });
  // ---- neck / petiole
  ellipsoidPatch(g, 0, 0.26, -0.36, 0.09, 0.08, 0.06, seg / 2, rings / 2, PART.THORAX, 0, 0);
  ellipsoidPatch(g, 0, 0.24, 0.02, 0.07, 0.06, 0.05, seg / 2, rings / 2, PART.ABD, 0, 0);

  // ---- head: triangular/heart shaped, hanging down in front of the thorax
  // built from a deformed ellipsoid: wide at the eyes, narrow at the mouth
  const hseg = Math.max(6, Math.round(16 * D.body)), hrings = Math.max(4, Math.round(12 * D.body));
  const headBase = g.p.length / 3;
  for (let j = 0; j <= hrings; j++) {
    const th = (j / hrings) * Math.PI;
    for (let i = 0; i <= hseg; i++) {
      const ph = (i / hseg) * Math.PI * 2;
      let nx = Math.sin(th) * Math.cos(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(ph);
      // triangle: narrow the lower part (ny<0) and pull the front forward
      const lower = clamp(-ny, 0, 1);
      const width = 0.19 * (1 - 0.55 * lower * lower);
      const depth = 0.10 * (1 - 0.3 * lower);
      const px = nx * width;
      const py = 0.30 + ny * 0.18;
      const pz = -0.46 + nz * depth - 0.04 * lower;
      const n = [nx / width, ny / 0.18, nz / depth];
      const nl = Math.hypot(n[0], n[1], n[2]) || 1;
      const c = 0.8 + 0.4 * r();
      g.vert([px, py, pz], [n[0] / nl, n[1] / nl, n[2] / nl], i / hseg, j / hrings,
        [0.10 * c, 0.065 * c, 0.035 * c], [PART.HEAD, 0, 0, 0]);
    }
  }
  for (let j = 0; j < hrings; j++) for (let i = 0; i < hseg; i++) {
    const a = headBase + j * (hseg + 1) + i, b = a + 1, c = a + hseg + 1, d = c + 1;
    g.tri(a, c, b); g.tri(b, c, d);
  }
  // clypeus shield below the antennae
  ellipsoidPatch(g, 0, 0.20, -0.545, 0.075, 0.055, 0.03, seg / 2, rings / 2, PART.HEAD, 0, 0,
    0, Math.PI * 2, 0, Math.PI,
    () => [0.13, 0.085, 0.045]);
  // labrum
  ellipsoidPatch(g, 0, 0.155, -0.55, 0.045, 0.025, 0.02, seg / 3, rings / 3, PART.HEAD, 0, 0,
    0, Math.PI * 2, 0, Math.PI, () => [0.08, 0.05, 0.028]);

  // ---- compound eyes: tall kidney shapes on the sides
  const eseg = Math.max(6, Math.round(18 * D.body)), erings = Math.max(4, Math.round(12 * D.body));
  for (const s of [-1, 1]) {
    // kidney: an ellipsoid patch with a concave inner edge
    const eb = g.p.length / 3;
    for (let j = 0; j <= erings; j++) {
      const th = (j / erings) * Math.PI;
      for (let i = 0; i <= eseg; i++) {
        const ph = (i / eseg) * Math.PI * 2;
        let nx = Math.sin(th) * Math.cos(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(ph);
        // kidney: pinch the front-inner side
        const pinch = 1 - 0.45 * clamp(nx * -s, 0, 1) * clamp(nz * -1, 0, 1);
        const px = s * (0.155 + nx * 0.055 * pinch);
        const py = 0.30 + ny * 0.155;
        const pz = -0.44 + nz * 0.085 * pinch;
        const n = [nx * s, ny, nz];
        const nl = Math.hypot(n[0], n[1], n[2]) || 1;
        g.vert([px, py, pz], [n[0] / nl, n[1] / nl, n[2] / nl], i / eseg, j / erings,
          [0.02, 0.012, 0.006], [PART.EYE, 0, s, 0]);
      }
    }
    for (let j = 0; j < erings; j++) for (let i = 0; i < eseg; i++) {
      const a = eb + j * (eseg + 1) + i, b = a + 1, c = a + eseg + 1, d = c + 1;
      g.tri(a, c, b); g.tri(b, c, d);
    }
  }
  // ---- three ocelli on the crown
  for (const [ox, oz] of [[0, -0.40], [-0.045, -0.375], [0.045, -0.375]]) {
    ellipsoidPatch(g, ox, 0.455, oz, 0.016, 0.012, 0.016, 6, 4, PART.OCEL, 0, 0);
  }
  // ---- mandibles crossing at the bottom
  for (const s of [-1, 1]) {
    const mb = g.p.length / 3;
    const pts = [[s * 0.03, 0.13, -0.55], [s * 0.05, 0.10, -0.57], [s * 0.02, 0.075, -0.585], [-s * 0.01, 0.065, -0.59]];
    tube(g, pts, [0.022, 0.020, 0.014, 0.004], Math.max(4, seg / 2), PART.MAND, 0, s,
      (t) => [0.06 * (1 - t * 0.4), 0.04 * (1 - t * 0.4), 0.02 * (1 - t * 0.4)]);
  }
  // ---- antennae: scape .13, pedicel, 10 flagellum segments .27 together
  for (const s of [-1, 1]) {
    const base = [s * 0.055, 0.40, -0.50];
    const scape = [base[0] + s * 0.02, base[1] + 0.10, base[2] - 0.09];
    const elbow = [scape[0] + s * 0.03, scape[1] + 0.06, scape[2] - 0.10];
    // scape
    tube(g, [base, scape], [0.014, 0.011], 5, PART.ANT, 0, s);
    // pedicel
    tube(g, [scape, elbow], [0.011, 0.009], 4, PART.ANT, 0, s);
    // flagellum: 10 segments
    const fseg = Math.max(3, Math.round(10 * D.seg));
    let prev = elbow;
    for (let k = 0; k < 10; k++) {
      const t = (k + 1) / 10;
      const p = [elbow[0] + s * 0.06 * t + 0.02 * Math.sin(t * 3), elbow[1] + 0.16 * t - 0.06 * t * t,
        elbow[2] - 0.27 * t];
      const r0 = 0.008 * (1 - t * 0.5);
      tube(g, [prev, p], [r0, r0 * 0.9], 4, PART.ANT, 1, s, null, (tt) => tt);
      prev = p;
    }
  }
  // ---- proboscis: galea sheath + glossa with spoon tip, folded under the head
  {
    const base = [0, 0.24, -0.50];
    // galea sheath (sub 0)
    tube(g, [base, [0, 0.20, -0.56], [0, 0.17, -0.60]], [0.016, 0.013, 0.010], 5, PART.PROB, 0, 0);
    // glossa (sub 1): reddish brown, hairy, spoon tip
    const gseg = Math.max(4, Math.round(8 * D.seg));
    tube(g, [[0, 0.17, -0.60], [0, 0.14, -0.66], [0, 0.12, -0.72], [0, 0.11, -0.78]],
      [0.010, 0.009, 0.008, 0.006], gseg, PART.PROB, 1, 0,
      (t) => [0.20 + 0.08 * t, 0.08 + 0.04 * t, 0.04 + 0.02 * t]);
    // spoon tip
    ellipsoidPatch(g, 0, 0.105, -0.80, 0.022, 0.008, 0.03, 6, 4, PART.PROB, 1, 0,
      0, Math.PI * 2, 0, Math.PI, () => [0.28, 0.12, 0.06]);
  }
  // ---- abdomen: six overlapping tergites
  const aseg = Math.max(6, Math.round(18 * D.body)), arings = Math.max(4, Math.round(12 * D.body));
  for (let s = 0; s < ABD_SEGS; s++) {
    const z0 = ABD_PROF[s][0], z1 = ABD_PROF[s + 1][0];
    const zb = g.p.length / 3;
    const rows = Math.max(2, Math.round(arings / 2));
    for (let j = 0; j <= rows; j++) {
      const z = lerp(z0, z1, j / rows);
      const [hw, yb, yt] = profileAt(ABD_PROF, z);
      const cy = (yb + yt) / 2, ry = (yt - yb) / 2;
      for (let i = 0; i <= aseg; i++) {
        const a = (i / aseg) * Math.PI * 2;
        const nx = Math.cos(a), ny = Math.sin(a);
        const px = nx * hw, py = cy + ny * ry, pz = z;
        const n = [nx / hw, ny / ry, 0.3];
        const nl = Math.hypot(n[0], n[1], n[2]) || 1;
        // colour: amber with dark rear margin, pale hair band at the front
        const t = j / rows;
        const margin = smooth(0.7, 0.85, t);
        const hairBand = 1 - smooth(0.0, 0.18, t);
        let c = [0.42, 0.17, 0.035];
        c = [lerp(c[0], 0.035, margin), lerp(c[1], 0.022, margin), lerp(c[2], 0.012, margin)];
        c = [lerp(c[0], 0.55, hairBand * 0.5), lerp(c[1], 0.40, hairBand * 0.5), lerp(c[2], 0.20, hairBand * 0.5)];
        g.vert([px, py, pz], [n[0] / nl, n[1] / nl, n[2] / nl], i / aseg, t, c, [PART.ABD, 0, 0, t]);
      }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < aseg; i++) {
      const a = zb + j * (aseg + 1) + i, b = a + 1, c = a + aseg + 1, d = c + 1;
      g.tri(a, c, b); g.tri(b, c, d);
    }
  }
  // ---- legs: coxa, trochanter, femur, tibia, basitarsus, tarsal segments, claws
  for (const def of LEG_DEF) {
    for (const s of [-1, 1]) {
      const hip = [def.hip[0] * s, def.hip[1], def.hip[2]];
      const knee = [def.knee[0] * s, def.knee[1], def.knee[2]];
      const foot = [def.foot[0] * s, def.foot[1], def.foot[2]];
      const idx = def.i;
      const lseg = Math.max(3, Math.round(6 * D.seg));
      // coxa + trochanter
      tube(g, [hip, [lerp(hip[0], knee[0], 0.3), lerp(hip[1], knee[1], 0.3), lerp(hip[2], knee[2], 0.3)]],
        [0.028, 0.024], lseg, PART.LEG, idx, s);
      // femur
      tube(g, [[lerp(hip[0], knee[0], 0.3), lerp(hip[1], knee[1], 0.3), lerp(hip[2], knee[2], 0.3)], knee],
        [0.024, def.hind ? 0.030 : 0.020], lseg, PART.LEG, idx, s);
      // tibia: hind tibia flattened with pollen basket
      const tibR = def.hind ? 0.026 : 0.016;
      tube(g, [knee, foot], [tibR, tibR * 0.7], lseg, PART.LEG, idx, s,
        (t) => {
          if (def.hind && t > 0.3 && t < 0.8) return [0.75, 0.38, 0.06]; // pollen basket
          return [0.09, 0.055, 0.028];
        },
        (t) => (def.hind ? t : 0));
      // basitarsus + tarsal segments
      const tarsus = [foot[0] + s * 0.02, foot[1] + 0.005, foot[2] + 0.06];
      tube(g, [foot, tarsus], [0.012, 0.009], lseg, PART.LEG, idx, s);
      for (let k = 0; k < 3; k++) {
        const a = [tarsus[0] + s * 0.008 * k, tarsus[1] - 0.002 * k, tarsus[2] + 0.02 * k];
        const b = [a[0] + s * 0.008, a[1] - 0.002, a[2] + 0.02];
        tube(g, [a, b], [0.007 - k * 0.001, 0.006 - k * 0.001], 3, PART.LEG, idx, s);
      }
      // claws
      const clawBase = [tarsus[0] + s * 0.024, tarsus[1] - 0.006, tarsus[2] + 0.06];
      for (const cs of [-1, 1]) {
        tube(g, [clawBase, [clawBase[0] + s * 0.01, clawBase[1] - 0.01, clawBase[2] + 0.015],
          [clawBase[0] + s * 0.012 + cs * 0.006, clawBase[1] - 0.02, clawBase[2] + 0.025]],
          [0.004, 0.003, 0.001], 3, PART.CLAW, idx, s);
      }
    }
  }
  // ---- wings: four, with the real vein pattern drawn in the shader
  for (const def of WING_DEF) {
    for (const s of [-1, 1]) {
      const root = [def.root[0] * s, def.root[1], def.root[2]];
      const wseg = Math.max(6, Math.round(20 * D.body)), wrings = Math.max(4, Math.round(10 * D.body));
      const wb = g.p.length / 3;
      for (let j = 0; j <= wrings; j++) {
        const v = j / wrings;
        for (let i = 0; i <= wseg; i++) {
          const u = i / wseg;
          // wing plane: x out along the wing, y back; shape: narrow at root, broad mid, rounded tip
          const shape = Math.sin(Math.PI * clamp(u * 1.1, 0, 1)) * (1 - 0.3 * u);
          const wx = u * def.len;
          const wy = (v - 0.5) * def.wid * 2 * shape + def.sweep * u * u;
          // fold into world: rotate about the root so the wing lies over the abdomen
          const px = root[0] + wx * s * Math.cos(0.1) - wy * Math.sin(0.1) * s;
          const py = root[1] + def.tilt * u + wy * 0.1;
          const pz = root[2] + wy;
          const n = [0, 1, 0];
          const c = 0.8 + 0.4 * r();
          g.vert([px, py, pz], n, u, v, [0.55 * c, 0.50 * c, 0.42 * c], [PART.WING, def.hind ? 1 : 0, s, u]);
        }
      }
      for (let j = 0; j < wrings; j++) for (let i = 0; i < wseg; i++) {
        const a = wb + j * (wseg + 1) + i, b = a + 1, c = a + wseg + 1, d = c + 1;
        g.tri(a, c, b); g.tri(b, c, d);
      }
    }
  }
  return g;
}

// ---------------------------------------------------------------- hairs
function buildHairs(detail) {
  const g = new Geo();
  const D = DET[detail];
  if (D.hairs === 0) return g;
  const r = rng(777);
  const count = D.hairs;
  const seg = detail === 'hero' ? 2 : 1;
  for (let k = 0; k < count; k++) {
    // choose a region: thorax 45%, head crown 20%, abdomen 25%, legs 10%
    const pick = r();
    let root, dir, len, wid, part, sub, side;
    if (pick < 0.45) {
      // thorax: dense fur, branched look through width variation
      const th = r() * Math.PI * 2, ph = Math.acos(2 * r() - 1);
      const nx = Math.sin(ph) * Math.cos(th), ny = Math.cos(ph), nz = Math.sin(ph) * Math.sin(th);
      root = [nx * 0.20, 0.26 + ny * 0.19, -0.18 + nz * 0.22];
      dir = [nx, ny, nz];
      len = r.range(0.025, 0.07);
      wid = r.range(0.0015, 0.004) * (r() < 0.3 ? 1.6 : 1); // branched look
      part = PART.HAIR; sub = 0; side = 0;
    } else if (pick < 0.65) {
      // head crown
      const th = r() * Math.PI * 2, ph = Math.acos(2 * r() - 1);
      const nx = Math.sin(ph) * Math.cos(th), ny = Math.cos(ph), nz = Math.sin(ph) * Math.sin(th);
      root = [nx * 0.14, 0.30 + ny * 0.16, -0.46 + nz * 0.08];
      dir = [nx * 0.5, Math.abs(ny) + 0.3, nz * 0.5];
      len = r.range(0.02, 0.05);
      wid = r.range(0.0012, 0.003);
      part = PART.HAIR; sub = 1; side = 0;
    } else if (pick < 0.90) {
      // abdomen: first segment dense, then bands
      const z = r.range(0.02, 0.66);
      const [hw, yb, yt] = profileAt(ABD_PROF, z);
      const a = r() * Math.PI * 2;
      const cy = (yb + yt) / 2, ry = (yt - yb) / 2;
      root = [Math.cos(a) * hw, cy + Math.sin(a) * ry, z];
      dir = [Math.cos(a), Math.sin(a), 0.2];
      const band = fract(z * 4.2 + 0.15);
      len = r.range(0.015, 0.045) * (band < 0.2 ? 1.4 : 1);
      wid = r.range(0.001, 0.0028);
      part = PART.HAIR; sub = 2; side = 0;
    } else {
      // legs: sparse combs
      const def = LEG_DEF[Math.floor(r() * 3)];
      const s = r() < 0.5 ? -1 : 1;
      const t = r();
      const hip = [def.hip[0] * s, def.hip[1], def.hip[2]];
      const knee = [def.knee[0] * s, def.knee[1], def.knee[2]];
      const foot = [def.foot[0] * s, def.foot[1], def.foot[2]];
      const p = t < 0.5 ? [lerp(hip[0], knee[0], t * 2), lerp(hip[1], knee[1], t * 2), lerp(hip[2], knee[2], t * 2)]
        : [lerp(knee[0], foot[0], (t - 0.5) * 2), lerp(knee[1], foot[1], (t - 0.5) * 2), lerp(knee[2], foot[2], (t - 0.5) * 2)];
      root = p;
      dir = [s * 0.3, 0.8, 0.2];
      len = r.range(0.015, 0.04);
      wid = r.range(0.001, 0.002);
      part = PART.HAIR; sub = 3; side = s;
    }
    const bend = [r.range(-0.3, 0.3), r.range(-0.1, 0.2), r.range(-0.3, 0.3)];
    hairStrand(g, root, dir, len, wid, bend, part, sub, side,
      (t) => [lerp(0.30, 0.52, t), lerp(0.18, 0.33, t), lerp(0.07, 0.13, t)]);
  }
  return g;
}
function fract(x) { return x - Math.floor(x); }

// ---------------------------------------------------------------- wings (blended, over)
function buildWingMembranes(detail) {
  const g = new Geo();
  const D = DET[detail];
  if (D.wingBlades === 0) return g;
  // each wing pair as a fan of blades spread over the stroke arc
  for (const def of WING_DEF) {
    for (const s of [-1, 1]) {
      const root = [def.root[0] * s, def.root[1], def.root[2]];
      const blades = D.wingBlades;
      for (let b = 0; b < blades; b++) {
        const f = (b + 0.5) / blades;
        const ang = lerp(-1.13, 1.13, f); // ±65°
        const wseg = 6, wrings = 3;
        const wb = g.p.length / 3;
        for (let j = 0; j <= wrings; j++) {
          const v = j / wrings;
          for (let i = 0; i <= wseg; i++) {
            const u = i / wseg;
            const shape = Math.sin(Math.PI * clamp(u * 1.1, 0, 1));
            const wx = u * def.len;
            const wy = (v - 0.5) * def.wid * 2 * shape + def.sweep * u * u;
            // rotate the blade about the root in the stroke plane (tilted)
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const rx = wx * ca - wy * sa;
            const ry = wx * sa + wy * ca;
            const px = root[0] + rx * s;
            const py = root[1] + def.tilt * u + ry * 0.35 + 0.05 * Math.sin(ang * 2);
            const pz = root[2] + ry;
            const c = 0.8 + 0.4 * f;
            g.vert([px, py, pz], [0, 1, 0], u, v, [0.55 * c, 0.50 * c, 0.42 * c],
              [PART.WING, def.hind ? 1 : 0, s, f]);
          }
        }
        for (let j = 0; j < wrings; j++) for (let i = 0; i < wseg; i++) {
          const a = wb + j * (wseg + 1) + i, b2 = a + 1, c = a + wseg + 1, d = c + 1;
          g.tri(a, c, b2); g.tri(b2, c, d);
        }
      }
    }
  }
  return g;
}

// ---------------------------------------------------------------- the Bees class
export class Bees {
  constructor({ count, detail = 'near', rides = false }) {
    this.detail = detail;
    this.rides = rides;
    this.count = count;
    this.capacity = count;
    this.group = new THREE.Group();
    this.over = new THREE.Group();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._anim = new Float32Array(count * 4);
    this._head = new Float32Array(count * 4);
    this._head2 = new Float32Array(count * 4);
    this._seed = new Float32Array(count * 4);
    this._built = false;
    this._build();
  }
  _build() {
    const rides = this.rides;
    const bodyGeo = buildBody(this.detail).build();
    const hairGeo = buildHairs(this.detail).build();
    const wingGeo = buildWingMembranes(this.detail).build();
    // materials
    const bodyMat = lit({
      rides,
      vertHead: BEE_VERT_HEAD, vert: BEE_VERT, fragHead: BEE_FRAG_HEAD, frag: BEE_FRAG,
      side: THREE.FrontSide,
    });
    const hairMat = lit({
      rides,
      vertHead: BEE_VERT_HEAD, vert: BEE_VERT, fragHead: BEE_FRAG_HEAD, frag: HAIR_FRAG,
      side: THREE.DoubleSide,
    });
    const wingMat = lit({
      rides,
      vertHead: BEE_VERT_HEAD, vert: BEE_VERT, fragHead: BEE_FRAG_HEAD, frag: WING_FRAG,
      side: THREE.DoubleSide, blend: true,
    });
    // instanced meshes
    this.body = new THREE.InstancedMesh(bodyGeo, bodyMat, this.capacity);
    this.hair = new THREE.InstancedMesh(hairGeo, hairMat, this.capacity);
    this.wing = new THREE.InstancedMesh(wingGeo, wingMat, this.capacity);
    this.body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.hair.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wing.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // per-instance attributes
    this._attrAnim = new THREE.InstancedBufferAttribute(this._anim, 4).setUsage(THREE.DynamicDrawUsage);
    this._attrHead = new THREE.InstancedBufferAttribute(this._head, 4).setUsage(THREE.DynamicDrawUsage);
    this._attrHead2 = new THREE.InstancedBufferAttribute(this._head2, 4).setUsage(THREE.DynamicDrawUsage);
    this._attrSeed = new THREE.InstancedBufferAttribute(this._seed, 4).setUsage(THREE.DynamicDrawUsage);
    for (const m of [this.body, this.hair, this.wing]) {
      m.geometry.setAttribute('aAnim', this._attrAnim);
      m.geometry.setAttribute('aHead', this._attrHead);
      m.geometry.setAttribute('aHead2', this._attrHead2);
      m.geometry.setAttribute('aSeed', this._attrSeed);
      m.frustumCulled = false;
      casts(m);
    }
    this.group.add(this.body);
    if (this.detail !== 'far') this.group.add(this.hair);
    this.over.add(this.wing);
    this._built = true;
    this.setCount(this.count);
  }
  setCount(n) {
    this.count = Math.min(n, this.capacity);
    this.body.count = this.count;
    this.hair.count = this.count;
    this.wing.count = this.count;
  }
  put(i, pos, quat, o = {}) {
    if (i >= this.capacity) return;
    const size = o.size ?? 1;
    if (pos.isVector3) this._p.copy(pos);
    else this._p.fromArray(pos);
    this._q.copy(quat);
    this._s.set(size, size, size);
    this._m.compose(this._p, this._q, this._s);
    this.body.setMatrixAt(i, this._m);
    this.hair.setMatrixAt(i, this._m);
    this.wing.setMatrixAt(i, this._m);
    const gait = o.gait ?? 0, walk = o.walk ?? 0, fly = o.fly ?? 0, wing = o.wing ?? 0;
    this._anim[i * 4] = gait; this._anim[i * 4 + 1] = walk; this._anim[i * 4 + 2] = fly; this._anim[i * 4 + 3] = wing;
    const head = o.head ?? [0, 0];
    this._head[i * 4] = head[0]; this._head[i * 4 + 1] = head[1];
    this._head[i * 4 + 2] = o.probe ?? 0; this._head[i * 4 + 3] = o.breathe ?? 0;
    const ant = o.ant ?? [0, 0];
    this._head2[i * 4] = ant[0]; this._head2[i * 4 + 1] = ant[1];
    this._head2[i * 4 + 2] = o.pollen ?? 0; this._head2[i * 4 + 3] = o.seed ?? 0.5;
    const sd = o.seed ?? 0.5;
    this._seed[i * 4] = sd; this._seed[i * 4 + 1] = sd; this._seed[i * 4 + 2] = o.pollen ?? 0; this._seed[i * 4 + 3] = sd;
  }
  commit() {
    this.body.instanceMatrix.needsUpdate = true;
    this.hair.instanceMatrix.needsUpdate = true;
    this.wing.instanceMatrix.needsUpdate = true;
    this._attrAnim.needsUpdate = true;
    this._attrHead.needsUpdate = true;
    this._attrHead2.needsUpdate = true;
    this._attrSeed.needsUpdate = true;
  }
}
