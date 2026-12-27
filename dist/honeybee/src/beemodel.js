import * as THREE from 'three';
import { Geo } from './geo.js';
import { lit, casts } from './shared.js';
import { lerp, clamp, smooth, rng, TAU } from './util.js';

// ---------------------------------------------------------------------------
// The other bees. One worker is about 1.26 cm long, faces -z, stands with her
// feet at y = 0. Every bee of a kind is one instance; the whole skeleton (neck,
// antennae, tongue, six legs in a tripod gait, folding wings, breathing
// abdomen) moves in the vertex shader, from four numbers per joint group.
// ---------------------------------------------------------------------------

const DET = {
  hero: { S: 34, R: 22, leg: 10, hairs: 17000, blades: 9 },
  near: { S: 16, R: 10, leg: 6, hairs: 2600, blades: 7 },
  far: { S: 8, R: 5, leg: 3, hairs: 0, blades: 3 },
};
const THORAX = 0, HEAD = 1, ABD = 2, EYE = 3, OCEL = 4, MAND = 5, PROB = 6, LEG = 7, ANT = 8, WING = 9, BLUR = 10, CLAW = 11, PELLET = 12;

// hip, knee, foot for the fore, middle and hind leg of the +x side
const LEGS = [
  { hip: [0.10, 0.13, -0.29], knee: [0.25, 0.155, -0.43], foot: [0.31, 0.0, -0.55], r: [0.026, 0.021, 0.014] },
  { hip: [0.12, 0.12, -0.17], knee: [0.30, 0.175, -0.16], foot: [0.42, 0.0, -0.09], r: [0.026, 0.021, 0.014] },
  { hip: [0.11, 0.12, -0.05], knee: [0.28, 0.200, 0.10], foot: [0.38, 0.0, 0.36], r: [0.028, 0.026, 0.026] },
];
const NECK = [0, 0.27, -0.375], ANT0 = [0.032, 0.335, -0.548], ANT1 = [0.082, 0.425, -0.612], TONGUE = [0, 0.165, -0.55];
const WINGS = [
  { root: [0.125, 0.425, -0.13], len: 0.93, wid: 0.31 },
  { root: [0.120, 0.418, -0.03], len: 0.66, wid: 0.20 },
];
// abdomen: z, half width, bottom, top
const PROFILE = [
  [0.00, 0.085, 0.175, 0.330], [0.05, 0.150, 0.128, 0.388], [0.12, 0.192, 0.096, 0.420], [0.22, 0.208, 0.078, 0.430],
  [0.34, 0.203, 0.074, 0.420], [0.46, 0.180, 0.082, 0.394], [0.56, 0.142, 0.104, 0.352], [0.64, 0.086, 0.140, 0.298], [0.70, 0.012, 0.196, 0.226],
];
const RINGS = 6, ABDLEN = 0.70;

const gl3 = (a) => `vec3(${a.map((x) => x.toFixed(4)).join(',')})`;

// ------------------------------------------------------------------ shaders
const VERT_HEAD = /* glsl */`
attribute vec4 aPart;   // part, sub id, side, place along the part
attribute vec4 aAnim;   // gait phase, walk, fly, wing phase
attribute vec4 aHead;   // yaw, pitch, tongue, breath phase
attribute vec4 aHead2;  // antenna phases, pollen, seed
varying vec4 vPart; varying vec3 vRest;
vec3 brot(vec3 p, vec3 o, vec3 ax, float a){
  float c = cos(a), s = sin(a); p -= o;
  return o + ax*dot(ax, p)*(1. - c) + p*c + cross(ax, p)*s;
}
const vec3 AX = vec3(1., 0., 0.), AY = vec3(0., 1., 0.), AZ = vec3(0., 0., 1.);
vec3 beeMotion(vec3 p){
  float part = aPart.x, sub = aPart.y, side = aPart.z, along = aPart.w;
  float walk = aAnim.y, fly = aAnim.z, sd = aHead2.w*40.;
  vec3 q = p;
  if (part == 2.) {
    // breathing: the rings slide in and out of each other
    float k = smoothstep(0., .7, p.z), br = sin(aHead.w*3.);
    q.y = .25 + (q.y - .25)*(1. + .03*br*k); q.z *= 1. + .022*br;
    q = brot(q, vec3(0., .26, .0), AX, .05*sin(uTime*.9 + sd) - .10*fly);
    q = brot(q, vec3(0., .26, .0), AY, .06*sin(uTime*.7 + sd*1.7)*k);
  } else if (part == 1. || (part >= 3. && part <= 6.) || part == 8.) {
    if (part == 8.) {
      vec3 b = ${gl3(ANT0)}*vec3(side, 1., 1.), e = ${gl3(ANT1)}*vec3(side, 1., 1.);
      float s1 = sin(aHead2.x + side*1.3) + .5*sin(uTime*3.1 + sd + side*2.), s2 = sin(aHead2.y*1.3 - side) + .5*sin(uTime*4.3 + sd*1.3 - side);
      if (sub > .5) { q = brot(q, e, AX, .28*s2 - .1); q = brot(q, e, AY, -.22*side*s1); }
      q = brot(q, b, AX, .20*s1); q = brot(q, b, AY, -side*(.10 + .16*s2));
    }
    if (part == 6.) {
      q = brot(q, ${gl3(TONGUE)}, AX, -(1. - aHead.z)*2.45);
    }
    if (part == 5.) q.x += side*.006*sin(uTime*5. + sd);
    vec3 nk = ${gl3(NECK)};
    q = brot(q, nk, AX, aHead.y); q = brot(q, nk, AY, aHead.x);
  } else if (part == 7. || part == 11. || part == 12.) {
    vec3 hip = sub < .5 ? ${gl3(LEGS[0].hip)} : sub < 1.5 ? ${gl3(LEGS[1].hip)} : ${gl3(LEGS[2].hip)};
    vec3 knee = sub < .5 ? ${gl3(LEGS[0].knee)} : sub < 1.5 ? ${gl3(LEGS[1].knee)} : ${gl3(LEGS[2].knee)};
    vec3 foot = sub < .5 ? ${gl3(LEGS[0].foot)} : sub < 1.5 ? ${gl3(LEGS[1].foot)} : ${gl3(LEGS[2].foot)};
    hip.x *= side; knee.x *= side; foot.x *= side;
    if (part == 12.) { vec3 c = mix(knee, foot, .42); q = c + (q - c)*smoothstep(.02, .5, aHead2.z); }
    // tripod: fore and hind of one side step with the middle leg of the other
    float ph = aAnim.x + (sub > .5 && sub < 1.5 ? PI_ : 0.) + (side > 0. ? 0. : PI_) + sub*.35;
    float sw = sin(ph)*.36*walk, up = max(cos(ph), 0.)*.30*walk;
    // in the air: forelegs tucked under the chin, hind legs trailing
    sw = mix(sw, sub < .5 ? .25 : sub < 1.5 ? -.45 : -.35, fly);
    up = mix(up, sub > 1.5 ? -.25 : -.10, fly);
    float bend = mix(-up*.7, sub < .5 ? 1.1 : sub < 1.5 ? -1.0 : -.75, fly);
    if (along > .5) q = brot(q, knee, AX, bend);
    q = brot(q, hip, AZ, side*up);
    q = brot(q, hip, AY, side*sw);
  } else if (part == 9. || part == 10.) {
    vec3 r = sub < .5 ? ${gl3(WINGS[0].root)} : ${gl3(WINGS[1].root)};
    r.x *= side;
    float open = smoothstep(.08, .5, fly);
    if (part == 9.) {
      // at rest the wings lie back over the abdomen, a little apart
      float f = (sub < .5 ? 1.40 : 1.30) + .05*sin(uTime*.8 + sd) ;
      q = brot(q, r, AZ, side*.05);
      q = brot(q, r, AY, -side*f);
      q = brot(q, r, AX, -.045 - .02*sin(uTime*1.1 + sd));
      q = mix(q, r, open);
    } else q = mix(r, q, open);
  }
  // the body bobs a little as she steps
  q.y += (1. - fly)*walk*.012*sin(aAnim.x*2.);
  return q;
}
`.replace(/PI_/g, '3.14159265');
const VERT = /* glsl */`
  // the normal goes through the same joints: carry a neighbour point along
  vec3 bp = beeMotion(position), bq = beeMotion(position + normal*.004);
  w = M*vec4(bp, 1.);
  vec3 bn = mat3(M)*(bq - bp);
  n = dot(bn, bn) > 1e-14 ? normalize(bn) : vec3(0., 1., 0.);
  vPart = aPart; vRest = position;
`;
const FRAG_HEAD = /* glsl */`varying vec4 vPart; varying vec3 vRest;`;

// Body: chitin and what grows close to it.
const BODY = /* glsl */`
  vec3 p = vRest;
  float id = vPart.x, age = vS.y;
  vec3 fur = mix(vec3(.46, .27, .085), vec3(.33, .19, .075), age);
  float g1 = tex(p.xz*2.3 + p.y*1.7).r, g2 = tex(vec2(atan(p.x, p.y - .25)*2.2, p.z*5.)).g;
  s.rough = .5; s.spec = .045;
  if (id < .5) {
    // the thorax is all fur: short strands combed back, a bald dark patch on top
    float strand = tex(vec2(atan(p.x, p.y - .25)*9., p.z*2.6 + g1)).r;
    float bald = smoothstep(.085, .03, length((p - vec3(0., .455, -.17))*vec3(1., .6, .8)))*(.4 + .6*age);
    s.alb = mix(fur*(.45 + 1.0*strand), vec3(.022, .014, .008), bald*.9);
    s.rough = .8 - .45*bald; s.sheen = fur*(.9 - .8*bald); s.trans = .25*(1. - bald); s.transCol = vec3(1.2, .85, .45);
    s.n = bump(s.n, vW, strand*.010, .8);
  } else if (id < 1.5) {
    float strand = tex(p.xy*6. + p.z*3.).r;
    float crown = smoothstep(.30, .42, p.y);
    s.alb = mix(vec3(.030, .019, .011), fur*.75, (.25 + .55*crown)*smoothstep(.35, .7, strand));
    s.rough = .45; s.sheen = fur*.35; s.coat = .12;
    s.n = bump(s.n, vW, strand*.006, .6);
  } else if (id < 2.5) {
    // rings: amber in front, a dark shining rear edge that widens to the tail
    float k = vPart.y, t = vPart.w, belly = smoothstep(.20, .12, p.y);
    float edge = mix(.70, .16, smoothstep(0., 4.5, k + (age - .5)*1.6)) + (g2 - .5)*.10;
    float dark = smoothstep(edge - .05, edge + .05, t);
    vec3 amber = mix(vec3(.46, .19, .040), vec3(.30, .105, .022), age);
    s.alb = mix(amber*(.8 + .4*g1), vec3(.020, .012, .008), dark*(1. - .5*belly));
    // a band of pale down along the front of each ring
    float down = smoothstep(.30, .08, t + (tex(vec2(atan(p.x, p.y - .25)*7., k)).r - .5)*.25)*step(.5, k)*(1. - .55*age);
    s.alb = mix(s.alb, vec3(.42, .32, .18), down*.75);
    s.rough = mix(.30, .85, down); s.coat = .30*(1. - down); s.sheen = vec3(.35, .24, .11)*(.12 + .6*down);
    s.trans = .22*(1. - dark); s.transCol = vec3(1.4, .7, .25);
    s.n = bump(s.n, vW, tex(vec2(atan(p.x, p.y - .25)*1.6, p.z*7.)).g*.0022, .5);
  } else if (id < 3.5) {
    // compound eye: thousands of facets under one clear lens
    vec2 f = vec2(p.y, p.z)*95.; f.x += .5*mod(floor(f.y), 2.);
    vec2 c = fract(f) - .5;
    float near = smoothstep(4., 1.2, dist);
    s.alb = mix(vec3(.030, .016, .010), vec3(.075, .036, .018), g1);
    s.n = normalize(s.n + near*.09*vec3(0., c.x, c.y));
    s.rough = .30; s.coat = .55; s.spec = .05;
  } else if (id < 4.5) { s.alb = vec3(.02, .012, .008); s.rough = .08; s.coat = 1.; }
  else if (id < 5.5) { s.alb = vec3(.085, .040, .018); s.rough = .3; s.coat = .4; }
  else if (id < 6.5) { s.alb = mix(vec3(.20, .085, .035), vec3(.34, .15, .06), vPart.w); s.rough = .35; s.coat = .3; s.trans = .4; s.transCol = vec3(1.4, .7, .35); }
  else if (id < 7.5) { s.alb = mix(vec3(.050, .028, .015), vec3(.115, .060, .028), g1); s.rough = .42; s.coat = .22; s.sheen = fur*.25; s.trans = .15; s.transCol = vec3(1.3, .7, .3); }
  else if (id < 8.5) { s.alb = vec3(.034, .021, .013)*(.7 + .6*step(.12, fract(vUv.y*10.))); s.rough = .5; s.sheen = vec3(.10, .07, .04); }
  else if (id < 11.5) { s.alb = vec3(.03, .018, .010); s.rough = .3; s.coat = .4; }
  else {
    float gr = tex(p.xy*9. + p.z*7.).g;
    s.alb = mix(vec3(.62, .27, .025), vec3(.70, .42, .06), vS.w)*(.65 + .6*gr); s.rough = .9;
    s.n = bump(s.n, vW, gr*.012, .9);
  }
`;
// Fur: strands dark at the root and glowing towards the tip.
const HAIR = /* glsl */`
  float age = vS.y, t = vUv.y;
  vec3 fur = mix(vec3(.62, .39, .145), vec3(.44, .27, .115), age);
  if (vPart.x > 1.5 && vPart.x < 2.5) fur = mix(fur, vec3(.52, .41, .25), .6);
  s.alb = fur*vC.r*mix(.25, 1., t);
  s.n = normalize(vN);
  s.rough = .6; s.spec = .03; s.trans = .65; s.transCol = vec3(1.25, .95, .55);
  s.ao = mix(.35, 1., t); s.sheen = fur*.35;
`;
// The wing seen flat on: u along the wing, v from the leading edge back.
const VEINS = [
  [0, .06, .30, .035], [.30, .035, .62, .03], [.62, .03, .90, .16], [0, .12, .34, .10], [.34, .10, .66, .07],
  [0, .20, .22, .30], [.22, .30, .40, .44], [.40, .44, .58, .62], [0, .32, .20, .52], [.20, .52, .42, .80],
  [.22, .30, .30, .26], [.30, .26, .34, .10], [.40, .44, .30, .26], [.40, .44, .50, .30], [.50, .30, .47, .09],
  [.50, .30, .66, .40], [.66, .40, .70, .20], [.70, .20, .64, .07], [.66, .40, .62, .62], [.66, .40, .84, .46], [.70, .20, .88, .26], [.20, .52, .40, .44], [.42, .80, .58, .62],
];
const WING_HEAD = FRAG_HEAD + /* glsl */`
float sg(vec2 q, vec2 a, vec2 b){ vec2 pa = q - a, ba = b - a; return length(pa - ba*clamp(dot(pa, ba)/dot(ba, ba), 0., 1.)); }
float veins(vec2 q){
  float d = 1.;
  ${VEINS.map(([a, b, c, e]) => `d = min(d, sg(q, vec2(${a.toFixed(3)}, ${(b * 0.34).toFixed(4)}), vec2(${c.toFixed(3)}, ${(e * 0.34).toFixed(4)})));`).join('\n  ')}
  return d;
}`;
const WINGF = /* glsl */`
  float nv = abs(dot(normalize(vN), V)), fr = pow(1. - nv, 3.);
  s.n = normalize(vN)*(dot(vN, V) < 0. ? -1. : 1.);
  s.rough = .18; s.trans = .8; s.transCol = vec3(1., .92, .74);
  if (vPart.x < 9.5) {
    float d = 1.;
    #ifndef PLAIN
      d = veins(vec2(vUv.x, vUv.y*.34));
    #endif
    float v = smoothstep(.0085, .0045, d), stig = smoothstep(.03, .015, length((vUv - vec2(.60, .06))*vec2(.6, .34)));
    v = max(v, max(stig, smoothstep(.022, .010, vUv.y*.34)));
    float crinkle = tex(vUv*vec2(3., 1.4) + vPart.y*.3).r;
    vec3 film = .5 + .5*cos(6.2832*(vec3(0., .33, .67) + crinkle*1.6 + nv*1.4));
    s.n = normalize(s.n + (vec3(crinkle, tex(vUv*2.7).g, tex(vUv*3.3).b) - .5)*.30);
    s.alb = mix(vec3(.42, .37, .28), vec3(.10, .055, .025), v);
    s.sheen = film*.35*(1. - v);
    s.coat = .5;
    s.a = mix(.13 + .45*fr, .86, v);
  } else {
    // beating: every position of the stroke at once, thickest where it turns
    s.alb = vec3(.44, .39, .30); s.coat = .25;
    s.a = vPart.w*smoothstep(0., .12, vUv.x)*(.6 + .6*fr)*(.75 + .5*tex(vUv*vec2(1.5, .7)).r)*smoothstep(0., .12, vUv.y)*smoothstep(1., .8, vUv.y);
  }
`;

// ----------------------------------------------------------------- geometry
// A pile that also remembers which part every vertex belongs to.
class BeeGeo extends Geo {
  constructor() { super(); this.part = []; }
  put(p, n, u, v, part, c = [1, 1, 1, 1]) {
    this.part.push(...part);
    return this.vert(p, n, u, v, c, [0, 0, 0]);
  }
  finish() {
    const g = this.build();
    g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(this.part), 4));
    g.deleteAttribute('aWind');
    return g;
  }
}
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** A closed skin of rows x cols points; fn(u, v) gives the place, normals come from the neighbours. */
function skin(g, cols, rows, fn, part) {
  const e = 1e-3, base = g.count;
  const mid = fn(0.25, 0.5).map((x, i) => (x + fn(0.75, 0.5)[i]) / 2);
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const u = i / cols, v = clamp(j / rows, 0.002, 0.998), p = fn(u, v), a = fn(u + e, v), b = fn(u, v + e);
    const d1 = [a[0] - p[0], a[1] - p[1], a[2] - p[2]], d2 = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
    let n = norm([d1[1] * d2[2] - d1[2] * d2[1], d1[2] * d2[0] - d1[0] * d2[2], d1[0] * d2[1] - d1[1] * d2[0]]);
    if (n[0] * (p[0] - mid[0]) + n[1] * (p[1] - mid[1]) + n[2] * (p[2] - mid[2]) < 0) n = n.map((x) => -x);
    g.put(p, n, u, v, typeof part === 'function' ? part(u, v) : part);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = base + j * (cols + 1) + i, c = a + cols + 1;
    g.tri(a, c, a + 1); g.tri(a + 1, c, c + 1);
  }
}
const blob = (c, r) => (u, v) => {
  const a = u * TAU, t = v * Math.PI;
  return [c[0] + r[0] * Math.sin(t) * Math.cos(a), c[1] + r[1] * Math.cos(t), c[2] + r[2] * Math.sin(t) * Math.sin(a)];
};
/** A limb along points with a radius at each; part(t) says who it belongs to. */
function limb(g, pts, rad, sides, part) {
  const v = pts.map((p) => new THREE.Vector3(...p)), rows = [];
  const T = new THREE.Vector3(), X = new THREE.Vector3(1, 0.13, 0.07).normalize(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  v.forEach((p, j) => {
    T.subVectors(v[Math.min(j + 1, v.length - 1)], v[Math.max(j - 1, 0)]).normalize();
    Y.crossVectors(T, X).normalize(); Z.crossVectors(Y, T).normalize();
    const row = [], t = j / (v.length - 1);
    for (let i = 0; i <= sides; i++) {
      const a = i / sides * TAU, n = [0, 1, 2].map((k) => Y.getComponent(k) * Math.cos(a) + Z.getComponent(k) * Math.sin(a));
      row.push(g.put([p.x + n[0] * rad[j], p.y + n[1] * rad[j], p.z + n[2] * rad[j]], n, i / sides, t, part(t, j)));
    }
    rows.push(row);
  });
  for (let j = 1; j < rows.length; j++) for (let i = 1; i <= sides; i++) g.quad(rows[j - 1][i - 1], rows[j - 1][i], rows[j][i], rows[j][i - 1]);
}

function profile(z) {
  let i = 0; while (i < PROFILE.length - 2 && z > PROFILE[i + 1][0]) i++;
  const a = PROFILE[i], b = PROFILE[i + 1], t = smooth(0, 1, 0) + clamp((z - a[0]) / (b[0] - a[0]), 0, 1);
  return [lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t)];
}
const abdomen = (z, a, k = 1) => {
  const [hw, lo, hi] = profile(z);
  return [Math.cos(a) * hw * k, (lo + hi) / 2 + Math.sin(a) * (hi - lo) / 2 * k, z];
};
// the head from the front: a rounded triangle, widest at the eyes
const headAt = (u, v) => {
  const a = u * TAU, t = v * Math.PI, y = Math.cos(t), low = smooth(0.25, -1, y);
  return [Math.sin(t) * Math.cos(a) * (0.172 - 0.085 * low), 0.29 + 0.162 * y, -0.455 - 0.035 * low + Math.sin(t) * Math.sin(a) * (0.098 - 0.020 * low)];
};
const wingChord = (u) => Math.pow(Math.sin(Math.PI * (Math.pow(u, 1.25) * 0.95 + 0.02)), 0.55);

function buildBody(D, detail) {
  const g = new BeeGeo(), { S, R } = D, big = detail !== 'far';
  skin(g, S, R, blob([0, 0.265, -0.185], [0.198, 0.192, 0.215]), [THORAX, 0, 0, 0]);
  if (big) skin(g, S >> 1, R >> 1, blob([0, 0.445, -0.045], [0.085, 0.036, 0.06]), [THORAX, 0, 0, 0]);   // scutellum
  skin(g, S, R, headAt, [HEAD, 0, 0, 0]);
  if (big) {
    skin(g, S >> 1, R >> 1, blob([0, 0.218, -0.545], [0.064, 0.056, 0.030]), [HEAD, 0, 0, 0.8]);         // clypeus
    for (const [x, z] of [[0, -0.425], [-0.036, -0.405], [0.036, -0.405]]) skin(g, 8, 5, blob([x, 0.446, z], [0.015, 0.012, 0.015]), [OCEL, 0, 0, 0]);
  }
  for (const s of [-1, 1]) {
    // eyes: long ovals wrapping the sides of the head
    skin(g, S, R, (u, v) => {
      const a = u * TAU, t = v * Math.PI, y = Math.cos(t);
      return [s * (0.128 - 0.012 * y * y + 0.056 * Math.sin(t) * Math.cos(a)), 0.305 + 0.142 * y, -0.452 - 0.010 * y + 0.080 * Math.sin(t) * Math.sin(a)];
    }, [EYE, 0, s, 0]);
    if (big) limb(g, [[0.045, 0.165, -0.53], [0.050, 0.150, -0.543], [0.0495, 0.136, -0.555], [0.043, 0.122, -0.566], [0.031, 0.111, -0.574], [0.017, 0.103, -0.578], [0.003, 0.098, -0.580]].map(([x, y, z]) => [s * x, y, z]), [0.017, 0.0195, 0.0195, 0.018, 0.0145, 0.009, 0.003], D.leg + 3, (t) => [MAND, 0, s, t]);
    // antennae: a long scape, then ten beads bending forward and down
    const a0 = [s * ANT0[0], ANT0[1], ANT0[2]], a1 = [s * ANT1[0], ANT1[1], ANT1[2]], n = big ? 20 : 4, pts = [], rad = [];
    limb(g, [a0, mix3(a0, a1, 0.12), mix3(a0, a1, 0.9), a1], [0.013, 0.0095, 0.0105, 0.012], D.leg, (t) => [ANT, 0, s, t]);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([a1[0] + s * 0.085 * t, a1[1] + 0.055 * Math.sin(t * 2.6) - 0.055 * t * t, a1[2] - 0.255 * t]);
      rad.push((0.0118 - 0.002 * t) * (big && i % 2 === 0 ? 0.86 : 1) * (i === n ? 0.35 : 1));
    }
    limb(g, pts, rad, D.leg, (t) => [ANT, 1, s, t]);
  }
  // tongue: a sheath and the hairy glossa with its spoon
  limb(g, [TONGUE, [0, 0.145, -0.60], [0, 0.118, -0.665]], [0.021, 0.017, 0.011], D.leg, (t) => [PROB, 0, 0, t * 0.4]);
  limb(g, [[0, 0.120, -0.66], [0, 0.100, -0.73], [0, 0.088, -0.80], [0, 0.082, -0.835], [0, 0.079, -0.855]], [0.0085, 0.0075, 0.0065, 0.0105, 0.003], D.leg, (t) => [PROB, 1, 0, 0.4 + t * 0.6]);
  // waist and the six rings, each sliding under the one in front
  skin(g, S >> 1, Math.max(3, R >> 1), blob([0, 0.250, 0.0], [0.07, 0.065, 0.06]), [ABD, 0, 0, 0.9]);
  const rows = detail === 'hero' ? 6 : big ? 4 : 2;
  for (let k = 0; k < RINGS; k++) {
    const z0 = ABDLEN * Math.pow(k / RINGS, 0.92), z1 = ABDLEN * Math.pow((k + 1) / RINGS, 0.92) + (k < RINGS - 1 ? 0.012 : 0), base = g.count;
    for (let j = 0; j <= rows + 1; j++) {
      const t = Math.min(j / rows, 1), z = lerp(z0, z1, t), tuck = j > rows ? 0.93 : 0.955 + 0.045 * smooth(0, 0.7, t);
      for (let i = 0; i <= S; i++) {
        const a = i / S * TAU, p = abdomen(z, a, tuck), b = abdomen(Math.min(z + 0.004, ABDLEN), a, tuck), [hw, lo, hi] = profile(z);
        const slope = (Math.hypot(b[0], b[1] - 0.25) - Math.hypot(p[0], p[1] - 0.25)) / 0.004;
        g.put(p, norm([Math.cos(a) * (hi - lo) / 2, Math.sin(a) * hw, -slope * 0.17]), i / S, t, [ABD, k, 0, t]);
      }
    }
    for (let j = 0; j <= rows; j++) for (let i = 0; i < S; i++) {
      const a = base + j * (S + 1) + i, c = a + S + 1;
      g.tri(a, c, a + 1); g.tri(a + 1, c, c + 1);
    }
  }
  LEGS.forEach((L, k) => {
    for (const s of [-1, 1]) {
      const m = (p) => [p[0] * s, p[1], p[2]], hip = m(L.hip), knee = m(L.knee), foot = m(L.foot), [r0, r1, r2] = L.r;
      const thigh = mix3(hip, knee, 0.35);
      limb(g, big ? [hip, thigh, mix3(hip, knee, 0.42), mix3(hip, knee, 0.75), knee] : [hip, knee], big ? [r0, r0 * 0.95, r0 * 0.7, r1 * 1.08, r1 * 0.8] : [r0, r1], D.leg, (t) => [LEG, k, s, 0]);
      const ank = mix3(knee, foot, 0.62), bow = [ank[0] + s * 0.012, ank[1], ank[2]];
      if (big) {
        // tibia (broad on the hind leg), basitarsus, small joints, claws
        limb(g, [knee, mix3(knee, ank, 0.12), mix3(knee, ank, 0.7), bow], k === 2 ? [r1 * 0.6, r1, r2 * 1.35, r2] : [r1 * 0.6, r1 * 0.85, r2 * 1.15, r2 * 0.9], D.leg, () => [LEG, k, s, 1]);
        limb(g, [bow, mix3(bow, foot, 0.25), mix3(bow, foot, 0.8), foot], [r2 * 0.5, r2 * 0.95, r2 * 0.8, r2 * 0.4], D.leg, () => [LEG, k, s, 1]);
        const dir = norm([foot[0] - bow[0], 0, foot[2] - bow[2]]);
        for (let j = 0; j < 4; j++) {
          const a = [foot[0] + dir[0] * j * 0.022, 0.006, foot[2] + dir[2] * j * 0.022], b = [a[0] + dir[0] * 0.022, 0.006, a[2] + dir[2] * 0.022];
          limb(g, [a, mix3(a, b, 0.7), b], [0.004, 0.0085 - j * 0.0008, 0.0045], Math.max(4, D.leg >> 1), () => [LEG, k, s, 1]);
        }
        const tip = [foot[0] + dir[0] * 0.088, 0.008, foot[2] + dir[2] * 0.088];
        for (const c of [-1, 1]) limb(g, [tip, [tip[0] + dir[0] * 0.016 + dir[2] * c * 0.010, 0.008, tip[2] + dir[2] * 0.016 - dir[0] * c * 0.010], [tip[0] + dir[0] * 0.024 + dir[2] * c * 0.014, 0, tip[2] + dir[2] * 0.024 - dir[0] * c * 0.014]], [0.0045, 0.003, 0.0006], 3, () => [CLAW, k, s, 1]);
      } else limb(g, [knee, foot, [foot[0] * 1.08, 0, foot[2] + (k ? 0.07 : -0.07)]], [r1, r2, 0.005], D.leg, () => [LEG, k, s, 1]);
      if (k === 2) {
        const c = mix3(knee, foot, 0.42);
        skin(g, Math.max(6, S >> 1), Math.max(4, R >> 1), (u, v) => { const p = blob([c[0] + s * 0.028, c[1] + 0.006, c[2]], [0.040, 0.062, 0.070])(u, v); p[2] -= (p[1] - c[1]) * 0.7; return p; }, [PELLET, k, s, 1]);
      }
    }
  });
  return g.finish();
}

// Fur: flat tapering strands standing on every part, moving with it.
function buildHair(D, detail) {
  const g = new BeeGeo(), r = rng(777), hero = detail === 'hero', V3 = (a) => new THREE.Vector3(...a);
  const side = new THREE.Vector3(), d = new THREE.Vector3(), up = new THREE.Vector3();
  const strand = (p, n, back, len, wid, part, shade) => {
    d.copy(V3(n)).addScaledVector(V3(back), 1).add(new THREE.Vector3(r.range(-0.35, 0.35), r.range(-0.35, 0.35), r.range(-0.35, 0.35))).normalize();
    side.crossVectors(d, up.set(r() - 0.5, r() - 0.5, r() - 0.5)).normalize();
    const droop = r.range(0.1, 0.35) * len, seg = hero ? 3 : 2, rows = [], c = [shade, 1, 1, 1];
    for (let j = 0; j <= seg; j++) {
      const t = j / seg, q = [0, 1, 2].map((k) => p[k] + d.getComponent(k) * len * t + back[k] * droop * t * t), w = wid * (1 - 0.8 * t);
      const nn = norm([n[0] + d.x * 0.5, n[1] + d.y * 0.5, n[2] + d.z * 0.5]);
      if (j === seg) rows.push([g.put(q, nn, 0.5, 1, part, c)]);
      else rows.push([-1, 1].map((e) => g.put([q[0] + side.x * w * e, q[1] + side.y * w * e, q[2] + side.z * w * e], nn, e * 0.5 + 0.5, t, part, c)));
    }
    for (let j = 1; j < rows.length; j++) {
      const [a, b] = rows[j - 1], [c1, d1] = rows[j];
      if (d1 === undefined) g.tri(a, b, c1); else g.quad(a, b, d1, c1);
    }
  };
  const fat = hero ? 1 : 2.0;
  for (let i = 0; i < D.hairs; i++) {
    const pick = r(), th = r() * TAU, y = 2 * r() - 1, q = Math.sqrt(1 - y * y), n = [q * Math.cos(th), y, q * Math.sin(th)], shade = r.range(0.65, 1.15);
    if (pick < 0.50) {
      if (Math.hypot(n[0] * 0.198, (n[2] * 0.215 - 0.015) * 0.8) < 0.05 && y > 0) continue;     // the bald spot
      strand([n[0] * 0.192, 0.265 + n[1] * 0.186, -0.185 + n[2] * 0.209], n, [0, 0, 0.35], r.range(0.035, 0.085), r.range(0.0011, 0.0019) * fat, [THORAX, 0, 0, 0], shade);
    } else if (pick < 0.66) {
      const u = r(), v = r.range(0.04, 0.8), p = headAt(u, v), m = norm([p[0], (p[1] - 0.29) * 0.8, (p[2] + 0.44) * 1.6]);
      if (Math.abs(p[0]) > 0.115 && v < 0.75) continue;                                                // no fur through the eyes
      strand(p, m, [0, 0.3, 0], r.range(0.015, 0.05), r.range(0.0008, 0.0014) * fat, [HEAD, 0, 0, 0], shade * 0.9);
    } else if (pick < 0.90) {
      const k = Math.floor(r() * RINGS), t = r() < 0.7 ? r() * 0.3 : r(), z = ABDLEN * Math.pow((k + t) / RINGS, 0.92), a = r() * TAU, p = abdomen(z, a, 0.97);
      strand(p, [Math.cos(a), Math.sin(a), 0.1], [0, 0, 1.1], r.range(0.02, k ? 0.045 : 0.075), r.range(0.0008, 0.0014) * fat, [ABD, k, 0, t], shade);
    } else {
      const k = Math.floor(r() * 3), s = r() < 0.5 ? -1 : 1, L = LEGS[k], low = r() < 0.65, t = r.range(0.05, 0.95);
      const p = low ? mix3(L.knee, L.foot, t) : mix3(L.hip, L.knee, t), a = r() * TAU;
      strand([p[0] * s, p[1], p[2]], [Math.cos(a), Math.sin(a), 0.2], [0, -0.4, 0.2], r.range(0.018, 0.045), r.range(0.0007, 0.0012) * fat, [LEG, k, s, low ? 1 : 0], shade * 0.75);
    }
  }
  return g.finish();
}

function buildWings(D, detail) {
  const g = new BeeGeo(), cols = detail === 'far' ? 5 : 16, rows = detail === 'far' ? 1 : 4;
  const sheet = (W, k, s, ang, alpha, solid) => {
    const base = g.count, ca = Math.cos(ang), sa = Math.sin(ang);
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const u = i / cols, v = j / rows, c = W.wid * wingChord(u), x = u * W.len, z = (v - 0.22) * c + 0.05 * u * u;
      const y = solid ? 0.020 * Math.sin(u * 3) * (1 - v) : 0.10 * u * Math.cos(ang * 1.4) - 0.09 * v * c / W.wid * Math.sign(ang || 1) * u;
      const X = x * ca - z * sa, Z = x * sa + z * ca;
      g.put([W.root[0] * s + X * s, W.root[1] + y, W.root[2] + Z], norm([0.05 * s, 1, 0.05]), u, v, solid ? [WING, k, s, 1] : [BLUR, k, s, alpha]);
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = base + j * (cols + 1) + i, c = a + cols + 1;
      g.tri(a, c, a + 1); g.tri(a + 1, c, c + 1);
    }
  };
  WINGS.forEach((W, k) => {
    for (const s of [-1, 1]) {
      sheet(W, k, s, 0, 1, true);
      for (let b = 0; b < D.blades; b++) {
        const f = D.blades > 1 ? b / (D.blades - 1) : 0.5, turn = Math.pow(Math.abs(f - 0.5) * 2, 2);
        sheet(W, k, s, lerp(-0.95, 0.95, f), (0.45 + 0.75 * turn) / D.blades, false);
      }
    }
  });
  return g.finish();
}

// ---------------------------------------------------------------- the class
const cache = {};   // geometry and shaders are shared by every flock of a kind
function kit(detail, rides) {
  const key = detail + rides;
  if (cache[key]) return cache[key];
  const D = DET[detail], head = { vertHead: VERT_HEAD, vert: VERT, rides };
  // up close, light thrown back by the glowing wax fills her shaded face
  const bounce = detail === 'hero' ? 's.emit += s.alb*vec3(1., .66, .34)*hiveIrr(vW)*insideAt(vW)*(.14 + .36*max(dot(s.n, V), 0.));' : '';
  return (cache[key] = {
    body: buildBody(D, detail), hair: D.hairs ? buildHair(D, detail) : null, wing: buildWings(D, detail),
    bodyMat: lit({ ...head, fragHead: FRAG_HEAD, frag: BODY + bounce }),
    hairMat: lit({ ...head, fragHead: FRAG_HEAD, frag: HAIR + bounce, side: THREE.DoubleSide }),
    wingMat: lit({ ...head, fragHead: WING_HEAD, frag: WINGF, side: THREE.DoubleSide, blend: true, defines: detail === 'far' ? { PLAIN: 1 } : {} }),
  });
}

export class Bees {
  constructor({ count, detail = 'near', rides = false }) {
    this.capacity = count;
    this.group = new THREE.Group();
    this.over = new THREE.Group();
    this._m = new THREE.Matrix4(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
    const K = kit(detail, rides), attr = () => new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.a = { aAnim: attr(), aHead: attr(), aHead2: attr(), aSeed: attr() };
    this.meshes = [];
    const add = (geo, mat, to, shadow) => {
      const g = geo.clone();
      for (const k in this.a) g.setAttribute(k, this.a[k]);
      const m = new THREE.InstancedMesh(g, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      if (shadow) casts(m);
      to.add(m); this.meshes.push(m);
    };
    add(K.body, K.bodyMat, this.group, true);
    if (K.hair) add(K.hair, K.hairMat, this.group, false);
    add(K.wing, K.wingMat, this.over, false);
    this.setCount(count);
  }
  setCount(n) {
    this.count = Math.min(n, this.capacity);
    for (const m of this.meshes) m.count = this.count;
  }
  /** gait and breathe are running phases, walk, fly and probe go 0..1, ant two phases. */
  put(i, pos, quat, o = {}) {
    if (i >= this.capacity) return;
    const size = o.size ?? 1, seed = o.seed ?? 0.5, head = o.head ?? [0, 0], ant = o.ant ?? [0, 0], fr = (x) => x - Math.floor(x);
    if (pos.isVector3) this._p.copy(pos); else this._p.fromArray(pos);
    this._m.compose(this._p, quat, this._s.set(size, size, size));
    for (const m of this.meshes) m.setMatrixAt(i, this._m);
    this.a.aAnim.setXYZW(i, o.gait ?? 0, o.walk ?? 0, o.fly ?? 0, o.wing ?? 0);
    this.a.aHead.setXYZW(i, head[0], head[1], o.probe ?? 0, o.breathe ?? 0);
    this.a.aHead2.setXYZW(i, ant[0], ant[1], o.pollen ?? 0, seed);
    this.a.aSeed.setXYZW(i, seed, fr(seed * 7.13), o.pollen ?? 0, fr(seed * 13.7));
  }
  commit() {
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
    for (const k in this.a) this.a[k].needsUpdate = true;
  }
}
