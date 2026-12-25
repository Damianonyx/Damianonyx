// The island itself: a height field shaped by hand and roughened by noise.
import * as THREE from 'three';
import { clamp, lerp, smooth } from './util.js';
import { perlin, fbm, ridged } from './noise.js';
import { LAGOON, FALL, HOUSE, PATH, curve } from './layout.js';
import { U, SPAN, FAR_SPAN, lit, casts } from './shared.js';

const n1 = perlin(11), n2 = perlin(23);
export const trail = curve(PATH, 0.25);

/** How far the coast lies from the middle, by compass direction. */
function coast(x, z) {
  const d = Math.hypot(x, z) + 1e-6, cx = x / d, cz = z / d;
  const cove = Math.exp(-(((Math.atan2(cx, cz) + 0.12) / 0.42) ** 2)); // the bay in the south
  return 108 + 11 * n1(cx * 1.6 + 5, cz * 1.6 + 5) + 5 * n1(cx * 4.1 + 9, cz * 4.1) + 2 * n1(cx * 11 + 3, cz * 11) - 19 * cove;
}
/** 1 where the coast is cliff, 0 where it is beach. */
export function cliffs(x, z) {
  const a = Math.atan2(z, x); // 0 is east, pi/2 is south
  return Math.max(smooth(0.74, 0.52, a) * smooth(-2.3, -1.9, a), 0.75 * smooth(0.3, 0.0, Math.abs(a + 2.75)));
}
const near = (x, z, cx, cz, r0, r1) => 1 - smooth(r0, r1, Math.hypot(x - cx, z - cz));

const TRAIL_H = (k) => lerp(1.75, LAGOON.y + 0.75, smooth(0, 0.8, k));
/** Nearest point of the path: distance and progress 0..1. */
function toTrail(x, z) {
  let best = 1e9, k = 0;
  for (let i = 0; i < trail.length; i += 2) {
    const d = (trail[i].x - x) ** 2 + (trail[i].z - z) ** 2;
    if (d < best) (best = d), (k = i);
  }
  return [Math.sqrt(best), k / (trail.length - 1)];
}

export function height(x, z) {
  const d = Math.hypot(x, z), s = coast(x, z) - d, cl = s > -40 && s < 60 ? cliffs(x, z) : 0;
  // sea floor: a wide, bright shelf, then the drop
  const o = Math.max(-s, 0);
  const floor = -(2.6 * (1 - Math.exp(-o / 20)) + o * 0.019 + 26 * smooth(170, 420, o)) + (o > 6 ? 0.5 * n1(x * 0.045, z * 0.045) * smooth(6, 30, o) : 0);
  if (s < -14) return floor - cl * 2.2 * smooth(-60, -14, s);
  const rough = ridged(n2, x * 0.055, z * 0.055, 4);
  // land: beach, or a wall of rock
  const i = Math.max(s, 0);
  const beach = 2.5 * (1 - Math.exp(-i / 17)) + 0.035 * i;
  const lip = s - 5 * (rough - 0.55) - 1.5 * n2(x * 0.21, z * 0.21);
  const wall = -3.5 * smooth(2, -12, s) + (9 + 3.2 * n1(x * 0.06 + 4, z * 0.06)) * smooth(-1.5, 3.4, lip) + 4.5 * smooth(2.5, 11, lip + 7 * n1(x * 0.045, z * 0.045 + 8)) + 0.02 * i;
  let h = s > 0 ? lerp(beach, wall, cl) : lerp(floor, Math.max(wall, floor - 3), cl);
  if (s > 8) {
    const inland = smooth(12, 46, s);
    h += inland * (3.2 + 3.4 * fbm(n1, x * 0.022, z * 0.022, 3));
    // the mountain
    const mx = (x + 17) / 62, mz = (z + 31) / 45, q = Math.hypot(mx, mz) + 0.16 * n1(x * 0.03 + 7, z * 0.03);
    const peak = Math.pow(clamp(1 - q), 1.25);
    h += peak * 44 * (0.72 + 0.5 * ridged(n1, x * 0.026, z * 0.026, 5)) + peak * 3 * n2(x * 0.16, z * 0.16);
    // the wall behind the lagoon, where the waterfall comes down
    const wx = smooth(-40, -27, x) * (1 - smooth(9, 21, x));
    const edge = 9.4 + 1.8 * n2(x * 0.17 + 3, 0.5) - 1.6 * near(x, z, FALL.x, FALL.z, 1, 5);
    const back = smooth(edge + 2.4, edge - 1.4, z) * smooth(-46, -14, z);
    const shelf = FALL.top + 1.6 + 3.2 * n1(x * 0.09, z * 0.09) - 2.4 * near(x, z, FALL.x, FALL.z - 3, 2, 5.5);
    if (wx > 0 && back > 0) h = lerp(h, Math.max(h, shelf), wx * back);
    // the lagoon
    const l = Math.hypot((x - LAGOON.x) / LAGOON.rx, (z - LAGOON.z) / LAGOON.ry1) + 0.08 * n2(x * 0.12, z * 0.12);
    if (l < 2 && z > 8.4) {
      const rim = LAGOON.y + 0.55 + 0.5 * n1(x * 0.2, z * 0.2);
      h = lerp(h, rim, (1 - smooth(1.1, 1.9, l)) * smooth(8.4, 11.5, z));
      h = lerp(h, LAGOON.y - 2.9 + 0.5 * n1(x * 0.3, z * 0.3), 1 - smooth(0.62, 1.03, l));
    }
    // the shoulder under the treehouse
    h = lerp(h, HOUSE.ground + 0.6 * n1(x * 0.12, z * 0.12), near(x, z, HOUSE.x, HOUSE.z, 9, 24) * smooth(6, 14, s));
  }
  // the path cuts its own bed
  if (x > -22 && x < 30 && z > 24 && z < 90) {
    const [dt, k] = toTrail(x, z), bed = TRAIL_H(k) - 0.28;
    if (z > LAGOON.z + 7.5) h = lerp(h, Math.min(h, bed) * 0.15 + bed * 0.85, 1 - smooth(1.4, 5.5, dt));
  }
  return h;
}
LAGOON.ry1 = LAGOON.rz;

/** Distance offshore (negative inland) from a height grid, by a chamfer sweep. */
function shoreDistance(h, N, cell) {
  const d = new Float32Array(N * N).fill(1e6), a = cell, b = cell * 1.41421;
  for (let y = 1; y < N - 1; y++)
    for (let x = 1; x < N - 1; x++) {
      const k = y * N + x, s = h[k];
      for (const o of [1, -1, N, -N]) {
        const q = h[k + o];
        if (s * q <= 0) d[k] = Math.min(d[k], (cell * Math.abs(s)) / (Math.abs(s - q) + 1e-6));
      }
    }
  const pass = (from, to, step, off) => {
    for (let y = from; y !== to; y += step)
      for (let x = from; x !== to; x += step) {
        const k = y * N + x;
        for (const [o, w] of off) if (d[k + o] + w < d[k]) d[k] = d[k + o] + w;
      }
  };
  pass(1, N - 1, 1, [[-1, a], [-N, a], [-N - 1, b], [-N + 1, b]]);
  pass(N - 2, 0, -1, [[1, a], [N, a], [N + 1, b], [N - 1, b]]);
  for (let k = 0; k < d.length; k++) if (h[k] > 0) d[k] = -d[k];
  return d;
}

const half = THREE.DataUtils.toHalfFloat;
const texture = (data, N, mips) => {
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, data instanceof Uint16Array ? THREE.HalfFloatType : THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = !!mips;
  t.anisotropy = mips ? 8 : 1;
  t.needsUpdate = true;
  return t;
};

export async function buildTerrain(breathe) {
  /* ---- the island map: height, distance to shore, canopy, path ---- */
  const N = 800, cell = SPAN / N, H = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) H[j * N + i] = height((i + 0.5) * cell - SPAN / 2, (j + 0.5) * cell - SPAN / 2);
    if (j % 100 === 99) await breathe();
  }
  const S = shoreDistance(H, N, cell);
  const grid = (A, x, z) => {
    const u = clamp((x + SPAN / 2) / cell - 0.5, 0, N - 1.001), v = clamp((z + SPAN / 2) / cell - 0.5, 0, N - 1.001);
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * N + i;
    return (A[k] * (1 - a) + A[k + 1] * a) * (1 - b) + (A[k + N] * (1 - a) + A[k + N + 1] * a) * b;
  };
  const ground = (x, z) => (Math.max(Math.abs(x), Math.abs(z)) < SPAN / 2 - 1 ? grid(H, x, z) : height(x, z));
  const offshore = (x, z) => grid(S, x, z);
  const steep = (x, z) => {
    const e = 0.8, gx = ground(x + e, z) - ground(x - e, z), gz = ground(x, z + e) - ground(x, z - e);
    return Math.hypot(gx, gz) / (2 * e);
  };

  const normals = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const k = j * N + i, x0 = i ? k - 1 : k, x1 = i < N - 1 ? k + 1 : k, z0 = j ? k - N : k, z1 = j < N - 1 ? k + N : k;
      const nx = -(H[x1] - H[x0]) / (2 * cell), nz = -(H[z1] - H[z0]) / (2 * cell), l = 1 / Math.hypot(nx, 1, nz);
      normals.set([(nx * l * 0.5 + 0.5) * 255, (l * 0.5 + 0.5) * 255, (nz * l * 0.5 + 0.5) * 255, 255], k * 4);
    }
  U.uMapN.value = texture(normals, N, true);
  await breathe();

  /* ---- the sea floor beyond ---- */
  const M = 256, fc = FAR_SPAN / M, F = new Float32Array(M * M), far = new Uint16Array(M * M * 4);
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) F[j * M + i] = height((i + 0.5) * fc - FAR_SPAN / 2, (j + 0.5) * fc - FAR_SPAN / 2);
  const FS = shoreDistance(F, M, fc);
  for (let k = 0; k < M * M; k++) far.set([half(F[k]), half(clamp(FS[k], -600, 600)), 0, half(1)], k * 4);
  U.uFar.value = texture(far, M);

  /** Called once the trees stand: `canopy(x, z)` painted as discs {x, z, r}. */
  const finish = (discs) => {
    const Q = 400, qc = SPAN / Q, can = new Float32Array(Q * Q);
    for (const o of discs) {
      const r = o.r * 1.15, i0 = Math.max(0, Math.floor((o.x - r + SPAN / 2) / qc)), i1 = Math.min(Q - 1, Math.ceil((o.x + r + SPAN / 2) / qc));
      const j0 = Math.max(0, Math.floor((o.z - r + SPAN / 2) / qc)), j1 = Math.min(Q - 1, Math.ceil((o.z + r + SPAN / 2) / qc));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const q = Math.hypot((i + 0.5) * qc - SPAN / 2 - o.x, (j + 0.5) * qc - SPAN / 2 - o.z) / r;
          if (q < 1) can[j * Q + i] = 1 - (1 - can[j * Q + i]) * (1 - (o.a ?? 0.85) * (1 - q * q));
        }
    }
    const data = new Uint16Array(N * N * 4), scale = Q / N;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        const a = Math.floor(i * scale), b = Math.floor(j * scale);
        data[k * 4] = half(H[k]);
        data[k * 4 + 1] = half(clamp(S[k], -600, 600));
        data[k * 4 + 2] = half(can[b * Q + a]);
        data[k * 4 + 3] = 0;
      }
    for (const p of trail) {
      const R = 1.5;
      for (let j = Math.floor((p.z - R + SPAN / 2) / cell); j <= (p.z + R + SPAN / 2) / cell; j++)
        for (let i = Math.floor((p.x - R + SPAN / 2) / cell); i <= (p.x + R + SPAN / 2) / cell; i++) {
          const q = Math.hypot((i + 0.5) * cell - SPAN / 2 - p.x, (j + 0.5) * cell - SPAN / 2 - p.z) / R;
          const k = (j * N + i) * 4 + 3;
          if (q < 1) data[k] = Math.max(data[k], half(1 - q * q));
        }
    }
    U.uMap.value = texture(data, N);
  };
  await breathe();
  return { ground, offshore, steep, finish, group: mesh(ground) };
}

/* ---------- the ground you see ---------- */
const FRAG_HEAD = /* glsl */ `
uniform sampler2D uMapN,uFar,uCaustic;
float caustics(vec3 p){
  float a = texture2D(uCaustic, p.xz*.19 + p.y*.05).r, b = texture2D(uCaustic, p.zx*.137 + .4).r;
  return min(a, b)*2.6 + .5*(a+b);
}`;
/** Rock, shared by the ground and by loose boulders. */
export const ROCK_GLSL = /* glsl */ `
vec3 tri(sampler2D t, vec3 p, vec3 b){ return texture2D(t,p.zy).rgb*b.x + texture2D(t,p.xz).rgb*b.y + texture2D(t,p.xy).rgb*b.z; }
const mat3 TURN = mat3(.36,.48,-.8,-.8,.6,0.,.48,.64,.6); // so the pattern never lines up with the axes
vec3 rock(vec3 w, inout vec3 n, out float rough){
  vec3 p = TURN*w, m = TURN*n, b = pow(abs(m), vec3(4.)); b /= b.x+b.y+b.z;
  vec3 lo = tri(uNoise, p*.031, b), hi = tri(uNoise, p*.13+.3, b), fine = tri(uNoise, p*.62, b);
  float bed = texture2D(uNoise, vec2(w.y*.055 + lo.r*.30, .37)).r;
  float crack = smoothstep(.60,.92, hi.g);
  vec3 c = mix(vec3(.17,.15,.13), vec3(.43,.385,.325), smoothstep(.25,.75, lo.r*.6 + bed*.4));
  c = mix(c, vec3(.27,.27,.28), smoothstep(.45,.7, hi.r)*.5);
  c *= .70 + .60*fine.r; c *= 1. - .55*crack;
  // bend the normal with the pattern itself
  vec3 g = vec3(tri(uNoise,(p+vec3(.09,0,0))*.13+.3,b).r, tri(uNoise,(p+vec3(0,.09,0))*.13+.3,b).r, tri(uNoise,(p+vec3(0,0,.09))*.13+.3,b).r) - hi.r;
  vec3 g2 = vec3(tri(uNoise,(p+vec3(.03,0,0))*.62,b).r, tri(uNoise,(p+vec3(0,.03,0))*.62,b).r, tri(uNoise,(p+vec3(0,0,.03))*.62,b).r) - fine.r;
  g = g*22. + g2*7.;
  n = normalize(n - transpose(TURN)*(g - m*dot(g,m)));
  rough = .8;
  return c;
}`;

const FRAG = /* glsl */ `
  vec2 q = vW.xz; vec2 uvm = q/${SPAN.toFixed(1)} + .5;
  bool inside = max(abs(q.x),abs(q.y)) < ${(SPAN / 2 - 2).toFixed(1)};
  vec4 m = inside ? texture2D(uMap, uvm) : vec4(vW.y, 60., 0., 0.);
  if (inside) s.n = normalize(texture2D(uMapN, uvm).xyz*2.-1.);
  vec4 a = texture2D(uNoise, q*.011), b = texture2D(uNoise, q*.083+.31), d = texture2D(uNoise, q*.61+.7);
  float dist = length(cameraPosition - vW);
  float slope = s.n.y;
  // sand
  vec3 sand = mix(vec3(.66,.56,.40), vec3(.86,.78,.62), clamp(b.r*.8+a.r*.5-.1,0.,1.));
  sand *= .84 + .32*d.r; sand *= 1. - .10*smoothstep(.6,.95,d.g)*exp(-dist*.05);
  float rp = sin(q.x*1.1 + q.y*4.4 + 9.*b.r + 5.*a.r);
  float below = smoothstep(.35,-.4,vW.y);
  // the jungle floor and the grass at its edge
  vec3 soil = mix(vec3(.085,.062,.038), vec3(.20,.155,.09), d.r*.6+b.r*.4);
  vec3 grass = mix(vec3(.045,.085,.018), vec3(.155,.20,.05), clamp(b.r*.6+d.a*.7-.15,0.,1.))*(.7+.6*d.r);
  vec3 land = mix(grass, soil, smoothstep(.45,.95, m.b*.9 + .35*(b.g-.5)));
  land = mix(land, sand*.78, smoothstep(.35,.9,m.a)*.7);
  float beach = smoothstep(3.0,2.1, vW.y + 1.5*(b.r-.5) + .5*(d.r-.5))*(1.-smoothstep(24.,34.,-m.g));
  s.alb = mix(land, sand, beach); s.rough = .92;
  // dark reefs and sea grass under the shallows
  if (vW.y < .2) {
    float reef = smoothstep(.56,.70, a.r*.62 + b.r*.40)*smoothstep(-1.1,-2.1,vW.y);
    vec3 coral = mix(vec3(.10,.13,.07), vec3(.30,.20,.17), smoothstep(.4,.8,d.r));
    coral = mix(coral, vec3(.34,.30,.16), smoothstep(.6,.8,texture2D(uNoise,q*.29).g)*.6);
    s.alb = mix(s.alb, coral*(.6+.8*d.r), reef*.88);
    s.n = normalize(s.n + vec3(.05,0.,.17)*rp*below*(1.-reef)*exp(-dist*.02) + reef*vec3(d.r-.5,0.,d.a-.5)*1.2);
  } else s.n = normalize(s.n + vec3(d.r-.5,0.,d.a-.5)*.38*exp(-dist*.03));
  float rk = smoothstep(.80,.66, slope + .10*(b.r-.5))*smoothstep(-6.,-1.,vW.y + 3.);
  if (rk > .001) {
    vec3 rn = s.n; float rr; vec3 rc = rock(vW, rn, rr);
    float moss = smoothstep(.35,.75, rn.y + .5*(a.r-.4))*smoothstep(3.,9.,vW.y);
    rc = mix(rc, mix(vec3(.05,.085,.02), vec3(.16,.21,.06), d.r), moss*.75);
    s.alb = mix(s.alb, rc, rk); s.n = normalize(mix(s.n, rn, rk)); s.rough = mix(s.rough, rr, rk);
  }
  // where the last wave reached, the ground is dark and shines
  float tide = smoothstep(.62 + 1.1*uWetline, .16 + .5*uWetline, vW.y + .25*(b.r-.5))*step(-60., m.g)*(1. - smoothstep(30.,40.,-m.g));
  s.alb *= mix(1., .58, tide*(1.-below*.7)); s.rough = mix(s.rough, .24, tide*(1.-below)); s.spec = mix(.03,.045,tide);
  float inLagoon = step(length((q-vec2(${LAGOON.x.toFixed(1)},${LAGOON.z.toFixed(1)}))/vec2(${(LAGOON.rx * 1.25).toFixed(1)},${(LAGOON.rz * 1.25).toFixed(1)})), 1.);
  float level = mix(0., ${LAGOON.y.toFixed(1)}, inLagoon);
  float bank = inLagoon*smoothstep(level+1.1, level+.1, vW.y + .7*(d.r-.5) + .5*(b.r-.5));
  s.alb = mix(s.alb, soil*.8, bank*.85); s.rough = mix(s.rough, .4, bank*.6);
  if (vW.y < level) {
    float deep = level - vW.y;
    s.alb *= 1. + (caustics(vW) - .75)*.85*smoothstep(0.,.5,deep)*exp(-deep*.13);
    if (inLagoon > .5) s.alb = mix(s.alb, vec3(.50,.46,.34), .55);
  }`;

const wetline = { value: 0 };
export const setWetline = (k) => (wetline.value = k);

function mesh(ground) {
  const group = new THREE.Group();
  const material = lit({ uniforms: { uWetline: wetline }, fragHead: FRAG_HEAD + 'uniform float uWetline;' + ROCK_GLSL, frag: FRAG });
  // fine in the middle, coarse out to sea
  const G = 432, T = 9, step = G / T;
  const axis = (k) => {
    const u = (k / G) * 2 - 1, a = Math.abs(u);
    return Math.sign(u) * (a < 0.8 ? a * 160 : 128 + ((a - 0.8) / 0.2) ** 2 * 440 + (a - 0.8) * 160);
  };
  for (let cj = 0; cj < T; cj++)
    for (let ci = 0; ci < T; ci++) {
      const n = step + 1, p = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3), col = new Float32Array(n * n * 4).fill(1), uv = new Float32Array(n * n * 2), id = [];
      let top = -1e9;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const x = axis(ci * step + i), z = axis(cj * step + j), y = ground(x, z), k = j * n + i;
          p.set([x, y, z], k * 3);
          nor[k * 3 + 1] = 1;
          top = Math.max(top, y);
          if (i < step && j < step) id.push(k, k + n, k + 1, k + 1, k + n, k + n + 1);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 4));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(id);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, material);
      if (top > 0) casts(m);
      m.userData.static = true;
      group.add(m);
    }
  return group;
}
