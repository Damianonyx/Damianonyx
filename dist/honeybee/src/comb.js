import * as THREE from 'three';
import { clamp, lerp, smooth, noise1, rng, TAU } from './util.js';
import { Geo, at, V, instances } from './geo.js';
import { lit, casts, U } from './shared.js';
import { pose } from './camera.js';
import { HIVE } from './layout.js';

// ---------------------------------------------------------------- lattice
const P = 0.54, A = P / 2;
const R = P / Math.sqrt(3);
const ROW = 1.5 * R;
const Y0 = 40.9, Y1 = 87.6, ZM = 20.9;
const FACE = 2.6;
const DEPTH = 1.1;
const SHEAR = 0.16;
const K60 = [0, 1, 2, 3, 4, 5].map(k => k * Math.PI / 3);
const COS60 = K60.map(k => Math.cos(k)), SIN60 = K60.map(k => Math.sin(k));

// ---------------------------------------------------------------- shared GLSL
// One smooth warp field in world space: shared corners of neighbouring cells
// get identical offsets, so the sheet never tears.
const WARP_GLSL = `
vec3 warpAt(vec3 p){
  return vec3( .012*sin(p.y*9.1+p.z*6.3) + .010*sin(p.z*12.7-p.y*7.9+2.1),
               .016*sin(p.z*8.3+p.y*3.1+1.3) + .008*sin(p.y*17.3+p.z*4.),
               .016*sin(p.y*8.9-p.z*2.7+4.2) + .008*sin(p.z*15.1+p.y*6.) );
}
vec3 combWarp(vec3 w, mat4 M){
  vec3 rest = vec3(M[3].x, w.y, w.z);
  return warpAt(rest) * vec3(sign(-M[3].x), 1., 1.);
}`;

// ---------------------------------------------------------------- shapes
// A cell opens towards +x and slopes down into the comb. Angles are chosen so
// that the flats of the hexagon face its six neighbours.
const flat = (phi) => { const q = ((phi % (TAU / 6)) + TAU / 6) % (TAU / 6); return Math.cos(Math.min(q, TAU / 6 - q)); };
/** Distance to the wall at an angle: `soft` 0 is a true hexagon, 1 a circle. */
const wall = (phi, ap, soft) => lerp(ap / flat(phi), ap * 1.035, soft);
const put = (x, r, phi) => [x, r * Math.sin(phi) + Math.min(x, 0) * SHEAR, r * Math.cos(phi)];

// [inset from the shared edge, depth, softness of the corners]
const RIM = [[0, .010, 0], [.006, .014, .06], [.014, .010, .16], [.021, -.004, .24], [.024, -.022, .28], [.021, -.045, .26], [.014, -.085, .20], [.008, -.17, .16], [.006, -.42, .16], [.006, -.75, .2], [.008, -1.0, .3]];
function waxCell(seg, rows, rim = RIM) {
  const g = new Geo(), n = rim.length - 1;
  g.sheet(seg, rows, (u, v) => {
    const k = v * n, i = Math.min(Math.floor(k), n - 1), t = k - i, a = rim[i], b = rim[i + 1], phi = u * TAU + TAU / 12;
    return put(lerp(a[1], b[1], t), wall(phi, A - lerp(a[0], b[0], t), lerp(a[2], b[2], t)), phi);
  }, (u, v) => { const k = v * n; return [clamp(1 - k / 4), clamp(1 - Math.abs(k - 3) / 3), 0, clamp((k - 4) / (n - 4))]; }, (p) => [0.35, -p[1] + Math.min(p[0], 0) * SHEAR, -p[2]]);
  // the floor: three shallow facets meeting in the middle
  g.sheet(seg, 2, (u, v) => {
    const phi = u * TAU + TAU / 12;
    return put(-1.0 - (1 - v) * .13 - .03 * Math.cos(phi * 3) * v, wall(phi, A - .008, .3) * Math.max(v, 1e-3), phi);
  }, () => [0, 0, 0, 1], [1, 0, 0]);
  return g;
}
/** What fills a cell: height(rr, phi) over the hexagon, rr 0 at the middle. */
function filling(seg, rows, height, soft, ap = A - .004) {
  return new Geo().sheet(seg, rows, (u, v) => {
    const phi = u * TAU + TAU / 12, rr = Math.max(v, 1e-3);
    return put(height(rr, phi), wall(phi, ap, soft * (1 - rr * .4)) * rr, phi);
  }, (u, v) => {
    const phi = u * TAU + TAU / 12, r = wall(phi, 1, soft * (1 - v * .4)) * v;
    let sum = 0;
    for (let k = 0; k < 6; k++) sum += Math.pow(Math.max(0, r * Math.cos(phi - k * TAU / 6)), 7);
    return [1, 1, 1, Math.min(1, Math.pow(sum, 1 / 7) / 1.02)];
  }, [1, 0, 0]);
}
const lumps = (seed, n, amp) => {
  const r = rng(seed), L = [];
  for (let i = 0; i < n; i++) { const a = r() * TAU, q = Math.sqrt(r()) * .24; L.push([Math.cos(a) * q, Math.sin(a) * q, amp * r.range(.4, 1), r.range(.045, .085)]); }
  return (rr, phi) => {
    const y = Math.sin(phi) * rr * A, z = Math.cos(phi) * rr * A;
    let h = 0;
    for (const [a, b, k, w] of L) h = Math.max(h, k * Math.sqrt(Math.max(0, 1 - ((y - a) ** 2 + (z - b) ** 2) / (w * w * 1.9))));
    return h;
  };
};
/** A grub curled round in its cell, fat in the middle, ringed with folds. */
function larva(steps, around) {
  const g = new Geo(), CR = .122, a0 = -2.35, SW = 5.0, N = 13;
  g.sheet(steps, around, (u, v) => {
    const a = a0 + SW * u, q = v * TAU, fold = Math.pow(Math.abs(Math.sin(u * Math.PI * N)), .55);
    const fat = .30 + .70 * Math.pow(Math.sin(Math.PI * clamp(u * .90 + .07, 0, 1)), .55), r = .092 * fat * (.90 + .10 * fold);
    const c = CR + Math.cos(q) * r * .92;
    return put(-.40 + Math.sin(q) * r + .035 * Math.cos(a * .5), 0, 0).map((x, k) => (k === 0 ? x : k === 1 ? Math.sin(a) * c - .40 * SHEAR : Math.cos(a) * c));
  }, (u, v) => [1, 1, 1, Math.pow(Math.abs(Math.sin(u * Math.PI * N)), .5)], (p) => {
    const y = p[1] + .40 * SHEAR, a = Math.atan2(y, p[2]);
    return [p[0] + .40 - .035 * Math.cos(a * .5), y - Math.sin(a) * CR, p[2] - Math.cos(a) * CR];
  });
  return g;
}

// ---------------------------------------------------------------- materials
// `dent` leans a normal by the slope of the noise at one size: smooth at any
// distance, where screen-space bumps break up into squares.
const COMB_HEAD = `
vec3 dent(vec3 n, vec2 q, float f, float k){
  float h = tex(q*f).g, e = 2.2/(f*256.);
  vec2 g = vec2(tex((q + vec2(e, 0.))*f).g - h, tex((q + vec2(0., e))*f).g - h)/e;
  return normalize(n - vec3(0., g)*k*smoothstep(60., 8., length(cameraPosition - vW)*f));
}
// the two bright things in the dark, the entrance and the crack in the lid,
// mirrored in whatever is wet
vec3 lamps(vec3 w, vec3 R, float nv){
  vec3 slot = normalize(vec3(clamp(w.x + R.x*20., -9., 9.), 41.6, -25.5) - w);
  vec2 lid = normalize(vec2(-w.x, 90. - w.y)), r = R.xy/max(length(R.xy), .02);
  float a = smoothstep(.93, .992, dot(R, slot)), b = smoothstep(.955, .997, dot(r, lid))*smoothstep(.15, .45, length(R.xy));
  return (vec3(1., .86, .62)*a*5. + vec3(1., .72, .38)*b*3.5)*(.05 + .95*pow(1. - nv, 4.));
}
float glow(float nv){ return pow(1. - nv, 2.); }
vec3 waxTone(vec3 w){
  float zone = tex(w.yz*.045).r, spot = tex(w.yz*.37 + .2).g;
  float brood = w.x < 0. ? smoothstep(63., 58., w.y)*smoothstep(1., 7., w.z) : smoothstep(66., 60., w.y)*smoothstep(15., 10., abs(w.z));
  vec3 c = mix(vec3(.80, .46, .095), vec3(.88, .62, .22), smoothstep(-2., -9., w.z)*.7);
  return mix(c, vec3(.52, .25, .060), clamp(brood*.65 + smoothstep(.45, .8, zone)*.35 + (spot - .5)*.4, 0., 1.));
}`;
const WARP_VERT = 'w.xyz += combWarp(w.xyz, M);';
const EYE = 'vec3 E = normalize(cameraPosition - vW); float nv = clamp(abs(dot(s.n, E)), 0., 1.); vec3 I = hiveIrr(vW);';

function waxMaterial() {
  return lit({
    vertHead: WARP_GLSL, vert: WARP_VERT, fragHead: COMB_HEAD,
    frag: `
{
  float deep = clamp(vC.a, 0., 1.), lip = clamp(vC.r, 0., 1.);
  vec3 c = waxTone(vW)*(.86 + .28*vS.y);
  vec2 along = vec2(vUv.x*1.62, vW.x);
  s.n = dent(s.n, along, 1.3, 0.0108);
  s.n = dent(s.n, vW.yz + vW.xx*.7, 1.9, 0.0058);
  float streak = tex(vec2(vUv.x*5., vW.x*.6 + vS.x)).r, stain = smoothstep(.55, .8, tex(vW.yz*.9).g);
  c *= .78 + .44*streak;
  c = mix(c, c*vec3(.62, .42, .30), stain*(.25 + .5*lip));
  s.alb = c*mix(1., .55, deep);
  s.rough = mix(.46, .30, lip); s.spec = .045; s.coat = .22*lip;
  s.trans = .75*(1. - deep*.7); s.transCol = vec3(1.2, .72, .20);
  s.ao = mix(1., .16, pow(deep, .7));
  ${EYE}
  s.emit = c*vec3(1.15, .60, .16)*I*(.26*(1. - deep)*(.35 + glow(nv)) + .05*lip);
}`,
  });
}

const FRAGS = {
  honey: `
  vec2 hp = vW.yz*6.; s.n = normalize(s.n + .035*vec3(0., sin(hp.x*1.3 + hp.y*.7 + vS.x*9.) + .5*sin(hp.y*3.1 + vS.y*7.), sin(hp.y*1.1 - hp.x*.9 + vS.z*8.) + .5*sin(hp.x*2.7 + vS.w*9.)));
  float edge = clamp(vC.a, 0., 1.); ${EYE}
  // the deeper one looks into it the darker the amber; thin at the rim it glows
  float thick = mix(1., .25, pow(edge, 5.))*mix(.75, 1.15, vS.w);
  vec3 through = exp(-vec3(.35, 1.25, 4.6)*thick*(.55 + .75*nv));
  vec2 par = vW.yz - E.yz/max(abs(E.x), .25)*.10;
  float cloud = tex(par*.8 + vS.xy).r, bub = tex(par*5.3 + vS.zw*3.).b;
  s.alb = through*vec3(.62, .52, .45);
  s.rough = .045; s.coat = 1.; s.spec = .05;
  s.trans = .9; s.transCol = vec3(1.3, .75, .16);
  s.emit = through*vec3(1.05, .84, .60)*I*(.16 + .30*cloud + .35*pow(edge, 4.));
  s.emit += vec3(1., .72, .30)*I*.35*smoothstep(.80, .86, bub)*(1. - edge);
  s.emit += lamps(vW, reflect(-E, s.n), nv);`,
  cappedHoney: `
  vec3 c = mix(waxTone(vW)*1.12, vec3(.93, .78, .47), .55 + .3*(vS.y - .5));
  float edge = clamp(vC.a, 0., 1.), wet = smoothstep(.50, .78, tex(vW.yz*.55 + vS.xy*.15).r);
  s.n = dent(s.n, vW.yz + vS.xy, .75, 0.018);
  s.n = dent(s.n, vW.yz*vec2(1., 1.6) + vS.zw, 2.6, 0.005);
  float fleck = tex(vW.yz*3.1 + vS.xy).r;
  c *= .80 + .36*fleck;
  c = mix(c, vec3(.70, .36, .060), wet*.62);                      // where the honey touches the cap
  c = mix(c, c*vec3(.72, .52, .34), smoothstep(.80, 1., edge)*.55);
  s.alb = c; s.rough = mix(.44, .26, wet); s.coat = .18 + .3*wet; s.spec = .045;
  s.trans = .55; s.transCol = vec3(1.2, .76, .26);
  ${EYE}
  s.emit = c*vec3(1.1, .62, .20)*I*(.05 + .10*glow(nv)) + lamps(vW, reflect(-E, s.n), nv)*wet*.5;`,
  cappedBrood: `
  float edge = clamp(vC.a, 0., 1.), felt = tex(vW.yz*4.3 + vS.xy).r, pore = tex(vW.yz*7.7 + vS.zw).g;
  vec3 c = mix(vec3(.74, .45, .16), vec3(.84, .58, .26), vS.y);
  s.n = dent(s.n, vW.yz + vS.xy, 1.4, 0.0108);
  s.n = dent(s.n, vW.yz + vS.zw, 4.1, 0.0043);
  c *= (.66 + .60*felt)*(1. - .45*smoothstep(.62, .80, pore));
  c = mix(c, c*.58, smoothstep(.78, 1., edge));
  s.alb = c; s.rough = .80; s.spec = .03; s.sheen = vec3(.20, .13, .05)*.5;
  s.trans = .3; s.transCol = vec3(1.1, .7, .3);
  s.emit = c*vec3(1.1, .62, .22)*hiveIrr(vW)*.07;`,
  larva: `
  float fold = clamp(vC.a, 0., 1.); ${EYE}
  float pore = tex(vUv*vec2(9., 2.) + vS.xy).g, gut = smoothstep(.55, .0, abs(vUv.y - .25)*2.6)*smoothstep(.1, .35, vUv.x)*smoothstep(.95, .7, vUv.x);
  vec3 c = mix(vec3(.60, .54, .40), vec3(.88, .85, .73), smoothstep(.15, .75, fold));
  c = mix(c, vec3(.80, .66, .36), gut*.38);
  s.n = dent(s.n, vUv*vec2(1.6, .5) + vS.xy, 1.7, 0.0022);
  s.alb = c*(.90 + .2*pore); s.rough = .17; s.coat = .85; s.spec = .045;
  s.ao = mix(.45, .92, fold); s.trans = .7; s.transCol = vec3(1.2, .92, .60);
  s.emit = c*vec3(1.1, .80, .45)*I*(.10 + .22*glow(nv));`,
  jelly: `
  ${EYE}
  s.n = dent(s.n, vW.yz + vS.xy, .8, 0.0072);
  s.alb = vec3(.74, .69, .53); s.rough = .08; s.coat = 1.; s.spec = .05; s.ao = .55;
  s.trans = .6; s.transCol = vec3(1.1, .9, .6); s.emit = s.alb*vec3(1., .7, .35)*I*.06;`,
  egg: 's.alb = vec3(.86, .84, .76); s.rough = .25; s.coat = .6; s.trans = .5; s.transCol = vec3(1.1, 1., .85); s.ao = .6;',
  pollen: `
  float grain = tex(vW.yz*6.1 + vS.xy).r, big = tex(vW.yz*1.3 + vS.zw).g, k = fract(vS.y*1.7 + step(.58, big)*.16);
  vec3 c = mix(vec3(.90, .47, .035), vec3(.93, .66, .11), smoothstep(0., .4, k));
  c = mix(c, vec3(.78, .30, .035), smoothstep(.45, .7, k)); c = mix(c, vec3(.60, .47, .16), smoothstep(.75, .95, k));
  s.n = dent(s.n, vW.yz + vS.xy, 2.2, 0.0079);
  s.n = dent(s.n, vW.yz + vS.zw, 6.3, 0.0036);
  s.alb = c*(.55 + .75*grain)*mix(1., .65, smoothstep(.8, 1., vC.a)); s.rough = .82; s.spec = .03;
  s.ao = .85; s.sheen = vec3(.25, .15, .03)*.6; s.trans = .3; s.transCol = vec3(1.2, .8, .25);
  s.emit = c*vec3(1.1, .62, .22)*hiveIrr(vW)*.08*grain;`,
};
const MOVE = {
  honey: 'w.x -= sign(-M[3].x)*vS.x*.13;',
  cappedHoney: 'w.x += sign(-M[3].x)*(vS.x - .55)*.055*(1. - uv.y*uv.y)*(1. + .4*sin(uv.x*12.566 + vS.z*6.28)*uv.y);',
  cappedBrood: 'w.x += sign(-M[3].x)*(vS.x - .5)*.022*(1. - uv.y*uv.y);',
  jelly: 'w.x += sign(-M[3].x)*(.27*sqrt(vS.x) - .02);',
  larva: 'w.xyz += (w.xyz - M[3].xyz)*vec3(0., 1., 1.)*(vS.x*.16 - .10); w.x += sign(-M[3].x)*.27*sqrt(vS.x); w.xyz += n*.0035*sin(uTime*2.4 + vS.z*6.28 - uv.x*9.);',
  pollen: 'w.x -= sign(-M[3].x)*vS.x*.10;',
};
const contentMaterial = (kind) => lit({ vertHead: WARP_GLSL, vert: WARP_VERT + (MOVE[kind] ?? ''), fragHead: COMB_HEAD, frag: `{${FRAGS[kind]}\n}` });

// ---------------------------------------------------------------- cells
function kind(side, y, z, r) {
  // side -1 = comb L, +1 = comb R
  if (side < 0) {
    if (z < -5 && y < 56) return r() < 0.30 ? 'cappedHoney' : 'honey';
    const t0 = r();
    if (z > 1 && y > 57 && y < 66 + Math.sin(z * .6) && y > 60.4 - (z - 2) * .55) {   // the nursery she crosses
      if (t0 < 0.60) return 'larva';
      if (t0 < 0.66) return 'egg';
      if (t0 < 0.80) return 'cappedBrood';
      return t0 < 0.90 ? 'pollen' : 'honey';
    }
    if (y < 62.3 && z > 5) return t0 < 0.45 ? 'cappedBrood' : t0 < 0.8 ? 'larva' : 'empty';
    if (y > 65 && y < 68 && z > 0) return t0 < 0.6 ? 'pollen' : 'honey';
    if (y > 70) return r() < 0.75 ? 'cappedHoney' : 'honey';
    const t = r();
    if (t < 0.82) return 'honey';
    if (t < 0.92) return 'pollen';
    return 'empty';
  }
  // comb R
  if (y > 47 && y < 66 && Math.abs(z) < 12) {
    const t = r();
    if (t < 0.45) return 'larva';
    if (t < 0.6) return 'cappedBrood';
    if (t < 0.7) return 'egg';
    return 'empty';
  }
  if (y > 44 && y < 69 && Math.abs(z) < 15) return r() < 0.7 ? 'pollen' : 'empty';
  if (y > 72) return 'cappedHoney';
  return r() < 0.85 ? 'honey' : 'cappedHoney';
}

// the free lower edge of the comb; at one place it hangs down to the floor and
// makes the bridge she climbs
const edgeY = (z) => 42.1 + .5 * Math.sin(z * .7) + .55 * noise1(z * .9, 17) - 2.3 * Math.exp(-(((z + 18.0) / 1.9) ** 2)) + 2.6 * Math.max(0, Math.abs(z) - 20.1);
function margin(col, row, y, z) {
  if (y > Y1 - 0.6 + noise1(y * 0.4 + 3, 9) * 0.8) return false;
  if (Math.abs(z) > ZM - 0.5 + noise1(y * 0.5, 13) * 0.7) return false;
  return y > edgeY(z);
}

// ---------------------------------------------------------------- builder
export async function buildComb(ctx) {
  const group = new THREE.Group();
  group.name = 'comb';
  const breathe = ctx.breathe || (async () => {});

  // ---- geometries, near and far
  const lumpA = lumps(77, 26, .055);
  const cap = (rr, phi) => .012 - .030 * (1 - rr ** 3) + .004 * Math.sin(phi * 2 + rr * 5) * (1 - rr);
  const SHAPES = {
    honey: [filling(36, 9, (rr) => -.085 + .060 * rr ** 9, .16), filling(12, 3, (rr) => -.085 + .05 * rr ** 9, .16)],
    cappedHoney: [filling(36, 8, cap, .02, A), filling(12, 3, cap, .02, A)],
    cappedBrood: [filling(36, 8, (rr) => .012 + .062 * Math.pow(1 - rr * rr, .8), .05, A - .002), filling(12, 4, (rr) => .012 + .062 * (1 - rr * rr), .05, A - .002)],
    larva: [larva(104, 16), larva(40, 8)],
    jelly: [filling(24, 3, (rr) => -.50 + .03 * rr ** 6, .2), filling(12, 1, () => -.5, .2)],
    egg: [new Geo().ellipsoid(-.72, -.02 - .72 * SHEAR, 0, .072, .018, .018, 12, 8), new Geo().ellipsoid(-.72, -.02 - .72 * SHEAR, 0, .072, .018, .018, 6, 4)],
    pollen: [filling(42, 16, (rr, phi) => -.13 + lumpA(rr, phi) * (1 - rr ** 6), .12), filling(12, 4, (rr, phi) => -.13 + lumpA(rr, phi) * (1 - rr ** 6), .12)],
  };
  const waxNear = waxCell(36, 20), waxMid = waxCell(12, 10);
  const waxFar = waxCell(6, 3, [[0, .010, 0], [.022, -.004, 0], [.012, -.10, 0], [.008, -1.0, 0]]);

  // ---- materials
  const waxMat = waxMaterial();
  const mats = Object.fromEntries(Object.keys(SHAPES).map((k) => [k, contentMaterial(k)]));

  // ---- enumerate cells
  const cells = [];
  const r0 = rng(1234);
  for (let side of [-1, 1]) {
    const maxRow = Math.ceil((Y1 - Y0) / ROW) + 1;
    const maxCol = Math.ceil((ZM * 2) / P) + 1;
    for (let row = 0; row <= maxRow; row++) {
      const y = Y0 + row * ROW;
      if (y > Y1) break;
      for (let col = -maxCol; col <= maxCol; col++) {
        const z = (col + (row & 1 ? 0.5 : 0)) * P;
        if (Math.abs(z) > ZM) continue;
        if (!margin(col, row, y, z)) continue;
        const seed = [r0(), r0(), r0(), r0()];
        const k = kind(side, y, z, r0);
        cells.push({ side, y, z, seed, kind: k });
      }
    }
  }
  await breathe();

  const N = cells.length;
  const room = N + 8;

  // ---- allocate instanced meshes at full capacity
  function makeMesh(geo, mat, capacity) {
    const items = new Array(capacity);
    const m = new THREE.Matrix4();
    for (let i = 0; i < capacity; i++) items[i] = { m, seed: [0, 0, 0, 0] };
    const mesh = instances(geo, mat, items);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (mesh.geometry.attributes.aSeed) mesh.geometry.attributes.aSeed.setUsage(THREE.DynamicDrawUsage);
    return mesh;
  }

  const waxNearM = makeMesh(waxNear.build(), waxMat, room);
  const waxMidM = makeMesh(waxMid.build(), waxMat, room);
  const waxFarM = makeMesh(waxFar.build(), waxMat, room);
  casts(waxNearM); casts(waxMidM);
  group.add(waxNearM, waxMidM, waxFarM);

  const content = {};
  for (const k in SHAPES) {
    const near = makeMesh(SHAPES[k][0].build(), mats[k], room), far = makeMesh(SHAPES[k][1].build(), mats[k], room);
    if (k === 'larva' || k === 'cappedHoney' || k === 'cappedBrood') casts(near);
    group.add(near, far);
    content[k] = { near, far };
  }
  await breathe();

  // ---- flat arrays for culling
  const cx = new Float32Array(N), cy = new Float32Array(N), cz = new Float32Array(N);
  const cside = new Int8Array(N), ckind = new Uint8Array(N);
  const cseed = new Float32Array(N * 4);
  const KINDS = ['empty', 'honey', 'cappedHoney', 'cappedBrood', 'larva', 'egg', 'pollen'];
  for (let i = 0; i < N; i++) {
    const c = cells[i];
    cx[i] = c.side * FACE; cy[i] = c.y; cz[i] = c.z;
    cside[i] = c.side;
    ckind[i] = KINDS.indexOf(c.kind);
    cseed[i * 4] = c.seed[0]; cseed[i * 4 + 1] = c.seed[1]; cseed[i * 4 + 2] = c.seed[2]; cseed[i * 4 + 3] = c.seed[3];
  }

  // ---- furniture: neighbouring combs, edges, frame, burr comb
  const furn = new Geo();
  const woodM = lit({
    frag: `
{
  float g = tex(vec2(vW.y*0.05, vW.z*0.9)).r;
  float g2 = tex(vec2(vW.y*0.4, vW.z*2.0)).g;
  vec3 alb = mix(vec3(.40,.27,.14), vec3(.25,.15,.07), g*0.7+g2*0.3);
  float stain = smooth(0.6,0.8,tex(vW.yz*0.3).b);
  alb = mix(alb, vec3(.18,.10,.04), stain*0.5);
  s.alb = alb; s.rough = 0.7; s.spec = 0.03;
}`
  });
  const waxPlain = lit({
    frag: `
{
  float zone = tex(vW.yz*0.045).r;
  vec3 alb = mix(vec3(.55,.30,.075), vec3(.20,.095,.035), smooth(0.4,0.8,zone));
  float hd = hexEdge(vW.zy);
  float mouth = smooth(0.40, 0.46, hd);
  alb *= mix(0.35, 1.0, mouth);
  alb = mix(alb, alb*1.2, smooth(0.46,0.48,hd)*smooth(0.52,0.5,hd));
  s.alb = alb; s.rough = 0.45; s.spec = 0.04;
  s.trans = 0.4; s.transCol = vec3(1.,.68,.3);
  s.emit = alb*vec3(1.,.55,.18)*hiveIrr(vW)*0.08;
}`,
    fragHead: `
float hexEdge(vec2 q){
  vec2 s = vec2(0.54, 0.9353);
  vec2 a = mod(q, s) - s*0.5;
  vec2 b = mod(q + s*0.5, s) - s*0.5;
  vec2 g = (dot(a,a) < dot(b,b)) ? a : b;
  return abs(g.x)*0.8660254 + abs(g.y)*0.5;
}`
  });

  // neighbouring slabs
  for (const x of [-18.2, -14.6, -11.0, -7.4, 7.4, 11.0, 14.6, 18.2]) {
    furn.box(2.4, 47.1, 42, at(x, 64.45, 0), [1, 1, 1, 1]);
  }
  // L and R: the body behind the cells, and wax rims round the edge of the sheet
  const woodG = new Geo();
  for (const sx of [-1, 1]) {
    furn.box(1.2, 44.6, 42, at(sx * 4.42, 65.7, 0), [1, 1, 1, 1]);
    for (const z of [-21.2, 21.2]) furn.box(2.4, 47.1, 0.5, at(sx * 3.8, 64.45, z), [1, 1, 1, 1]);
    furn.box(2.4, 0.6, 42, at(sx * 3.8, 88.3, 0), [1, 1, 1, 1]);
  }
  // the rounded, unfinished edge the bees are still building on
  const hem = new Geo();
  for (const sx of [-1, 1]) {
    const base = hem.count;
    hem.sheet(230, 10, (u, v) => {
      const z = (u - .5) * 41.2, a = v * Math.PI, foot = 2.3 * Math.exp(-(((z + 18.0) / 1.9) ** 2)), y0 = edgeY(z) + foot * smooth(.05, .34, v), lump = .10 * noise1(z * 1.7 + v * 2, 41) + .06 * noise1(z * 4.1 - v * 5, 43);
      return [sx * (2.63 + 1.25 * (1 - Math.cos(a)) + lump * Math.sin(a)), Math.max(39.98, y0 + .14 + (v > .5 ? (v - .5) * 2.4 : 0) - Math.sin(a) * (.62 + .22 * noise1(z * .8, 47) + lump)), z];
    }, [0, 0, 0, 0], (p) => [-sx * (3.9 - Math.abs(p[0])), p[1] - 44, 0]);
    for (let k = base; k < hem.count; k++) { hem.uv[k * 2] *= 26; }
  }
  const hemMesh = new THREE.Mesh(hem.build(), waxMat);
  hemMesh.frustumCulled = false; casts(hemMesh); group.add(hemMesh);
  // wooden frames
  for (const x of [-18.2, -14.6, -11.0, -7.4, -3.8, 3.8, 7.4, 11.0, 14.6, 18.2]) {
    woodG.box(2.6, 1.6, 43, at(x, 88.9, 0), [1, 1, 1, 1]);
    woodG.box(2.4, 47, 0.8, at(x, 64.4, -21.9), [1, 1, 1, 1]);
    woodG.box(2.4, 47, 0.8, at(x, 64.4, 21.9), [1, 1, 1, 1]);
  }
  // burr comb bridges and drips at the lower edge
  const rb = rng(555);
  for (let i = 0; i < 14; i++) {
    const x = rb.range(-20, 20), z = rb.range(-20, 20);
    const y = 41.2 + rb.range(0, 1.5);
    if (Math.abs(x) < 6) continue;
    furn.ellipsoid(x, y, z, rb.range(0.3, 0.9), rb.range(0.2, 0.5), rb.range(0.3, 0.8), 8, 6, [1, 1, 1, 1]);
  }
  const furnMesh = new THREE.Mesh(furn.build(), waxPlain);
  casts(furnMesh);
  group.add(furnMesh);
  const woodMesh = new THREE.Mesh(woodG.build(), woodM);
  casts(woodMesh);
  group.add(woodMesh);
  await breathe();

  // ---- culling
  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const sph = new THREE.Sphere();
  const tmpM = new THREE.Matrix4();
  const tmpS = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  const tmpP = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const entrance = new THREE.Vector3(0, 41, -27);

  function cull(camera, opts) {
    const from = (opts && opts.from) ? opts.from : camera.position;
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    camPos.copy(from);

    let nN = 0, nM = 0, nF = 0;
    const cnt = { honey: [0, 0], cappedHoney: [0, 0], cappedBrood: [0, 0], larva: [0, 0], jelly: [0, 0], egg: [0, 0], pollen: [0, 0] };
    const waxN = waxNearM, waxM = waxMidM, waxF = waxFarM;
    const mN = waxN.instanceMatrix.array, mM = waxM.instanceMatrix.array, mF = waxF.instanceMatrix.array;
    const sN = waxN.geometry.attributes.aSeed.array, sM = waxM.geometry.attributes.aSeed.array, sF = waxF.geometry.attributes.aSeed.array;
    const cM = {};
    for (const k in content) {
      cM[k] = [content[k].near.instanceMatrix.array, content[k].far.instanceMatrix.array,
      content[k].near.geometry.attributes.aSeed.array, content[k].far.geometry.attributes.aSeed.array];
    }
    for (let i = 0; i < N; i++) {
      const x = cx[i], y = cy[i], z = cz[i];
      const dx = x - camPos.x, dy = y - camPos.y, dz = z - camPos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 45 * 45) continue;
      // face-away skip: opening faces +x for L, -x for R
      if ((cside[i] < 0 ? dx : -dx) > 1.2) continue;   // we are behind this sheet
      sph.center.set(x, y, z); sph.radius = 0.8;
      if (!frustum.intersectsSphere(sph)) continue;
      const side = cside[i];
      tmpE.set(0, side < 0 ? 0 : Math.PI, 0);
      tmpQ.setFromEuler(tmpE);
      tmpP.set(x, y, z);
      tmpS.set(1, 1, 1);
      tmpM.compose(tmpP, tmpQ, tmpS);
      const sd = cseed;
      let target;
      if (d2 < 3.2 * 3.2) target = 0;
      else if (d2 < 11 * 11) target = 1;
      else target = 2;
      if (target === 0) {
        tmpM.toArray(mN, nN * 16);
        sN[nN * 4] = sd[i * 4]; sN[nN * 4 + 1] = sd[i * 4 + 1]; sN[nN * 4 + 2] = sd[i * 4 + 2]; sN[nN * 4 + 3] = sd[i * 4 + 3];
        nN++;
      } else if (target === 1) {
        tmpM.toArray(mM, nM * 16);
        sM[nM * 4] = sd[i * 4]; sM[nM * 4 + 1] = sd[i * 4 + 1]; sM[nM * 4 + 2] = sd[i * 4 + 2]; sM[nM * 4 + 3] = sd[i * 4 + 3];
        nM++;
      } else {
        tmpM.toArray(mF, nF * 16);
        sF[nF * 4] = sd[i * 4]; sF[nF * 4 + 1] = sd[i * 4 + 1]; sF[nF * 4 + 2] = sd[i * 4 + 2]; sF[nF * 4 + 3] = sd[i * 4 + 3];
        nF++;
      }
      const kind = KINDS[ckind[i]];
      if (kind === 'empty') continue;
      const lod = d2 < 16 ? 0 : 1;
      for (const k of kind === 'larva' ? ['larva', 'jelly'] : [kind]) {
        const at = cnt[k][lod]++, sa = cM[k][2 + lod];
        tmpM.toArray(cM[k][lod], at * 16);
        for (let c = 0; c < 4; c++) sa[at * 4 + c] = sd[i * 4 + c];
      }
    }
    waxN.count = nN; waxM.count = nM; waxF.count = nF;
    waxN.instanceMatrix.needsUpdate = true; waxM.instanceMatrix.needsUpdate = true; waxF.instanceMatrix.needsUpdate = true;
    if (waxN.geometry.attributes.aSeed) waxN.geometry.attributes.aSeed.needsUpdate = true;
    if (waxM.geometry.attributes.aSeed) waxM.geometry.attributes.aSeed.needsUpdate = true;
    if (waxF.geometry.attributes.aSeed) waxF.geometry.attributes.aSeed.needsUpdate = true;
    for (const k in content) {
      content[k].near.count = cnt[k][0];
      content[k].far.count = cnt[k][1];
      content[k].near.instanceMatrix.needsUpdate = true;
      content[k].far.instanceMatrix.needsUpdate = true;
      if (content[k].near.geometry.attributes.aSeed) content[k].near.geometry.attributes.aSeed.needsUpdate = true;
      if (content[k].far.geometry.attributes.aSeed) content[k].far.geometry.attributes.aSeed.needsUpdate = true;
    }
  }

  // ---- update
  function update(t, camera, view) {
    const p = camera.position;
    const inside = p.x > HIVE.x0 - 2 && p.x < HIVE.x1 + 2 && p.y > HIVE.y0 - 2 && p.y < HIVE.y1 + 2 && p.z > HIVE.z0 - 2 && p.z < HIVE.z1 + 2;
    const dEnt = p.distanceTo(entrance);
    group.visible = inside || dEnt < 45;
  }

  await breathe();
  return { group, update, cull, from: -1, to: 46 };
}
