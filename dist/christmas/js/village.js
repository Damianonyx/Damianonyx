// The set: terrain, cottages, chapel, street lamps, festoons and forest.
import * as THREE from 'three';
import { TAU, PI, clamp, lerp, sstep, lin, mixc, fbm, noise3, rng, V } from './util.js';
import { Geo, T, X, grid, ellipsoid, lathe, tube, torus, rbox, box, poly, lumpy, lumpyD } from './geo.js';
import { uber } from './materials.js';

const WARM = [1.0, .60, .26], SNOWC = 0xeef3ff;
export const lamps = [];      // light field sources {p,c,i,r}
export const glows = [];      // volumetric halos {p,c,i}
export const bulbs = [];      // fairy lights {p,c,s}
export const BULB = [0xff3322, 0xffc04a, 0x35d45a, 0x3f8cff, 0xffc04a, 0xff5fa8].map(lin);
const WARMB = lin(0xffb95a);

const segDist = (x, z) => Math.hypot(x, z - clamp(z, 0, 72));
export function ground(x, z) {
  const d = segDist(x, z), out = sstep(26, 95, d);
  let y = out * 17 * (.62 + .75 * fbm(x * .018 + 3, z * .018, 1.7, 4)) + sstep(80, 150, d) * 16;
  const st = z > 13 ? sstep(3.7, 5.0, Math.abs(x)) : sstep(13.2, 15, Math.hypot(x, z));
  y += st * (.16 + .16 * fbm(x * .35, z * .35, 0, 3)) * (1 - out);
  y += z > 14 && z < 72 ? .20 * Math.exp(-(((Math.abs(x) - 4.75) / .55) ** 2)) * (.6 + .7 * noise3(x > 0 ? 1 : 9, z * .5, 0)) : 0;
  return y + .03 * noise3(x * .8, 0, z * .8);
}
const pathMask = (x, z) => { const r = Math.hypot(x, z); return Math.max(z > 0 && z < 78 ? 1 - sstep(3.2, 4.8, Math.abs(x)) : 0, (1 - sstep(12.4, 14.4, r))); };

function terrain(mat) {
  const G = new Geo(), N = 190, S = 165, f = u => { const a = (u - .5) * 2; return Math.sign(a) * (Math.abs(a) * .32 + .68 * Math.abs(a) ** 2.6) * S; };
  G.add(grid(N, N, (u, v) => { const x = f(u), z = f(v) + 18; return [x, ground(x, z), z]; }, false), { c: SNOWC, r: .82, t: T.GROUND });
  for (let k = 0; k < G.p.length / 3; k++) G.m[k * 4 + 1] = pathMask(G.p[k * 3], G.p[k * 3 + 2]);
  const m = new THREE.Mesh(G.build(), mat); m.receiveShadow = true; return m;
}

/* ------------------------------------------------------------- cottages */
function wreath(G, at, s = 1, bow = 0xc8202c) {
  const Z = at.clone().multiply(X(0, 0, 0, PI / 2, 0, 0, s));
  G.add(torus(.24, .085, 26, 9, lumpy(9, .55)), { at: Z, c: p => mixc(lin(0x17552a), lin(0x2f8a45), noise3(p[0] * 30, p[1] * 30, 1) * .5 + .5), t: T.NEEDLE, r: .9 });
  for (let i = 0; i < 9; i++) { const q = i / 9 * TAU + .4; G.add(ellipsoid(.026 * s, .026 * s, .026 * s, 7, 5), { at: at.clone().multiply(X(Math.cos(q) * .245 * s, Math.sin(q) * .245 * s, .075 * s)), c: i % 3 ? 0xe0202a : 0xffc64a, r: .25, e: i % 3 ? .1 : .5 }); }
  bowTie(G, at.clone().multiply(X(0, -.23 * s, .09 * s)), .16 * s, bow);
}
export function bowTie(G, at, s, c, bone = 0) {
  for (const k of [1, -1]) {
    G.add(grid(12, 8, (u, v) => { const a = u * TAU, b = v * PI; return [k * Math.sin(b) ** .8 * s * 1.05 * (.5 + .5 * v) + k * .02 * s, Math.cos(a) * Math.sin(b) * s * .42, Math.sin(a) * Math.sin(b) * s * .20]; }), { at, c, r: .45, bone });
    G.add(poly([[0, 0], [k * s * .75, -s * 1.15], [k * s * .52, -s * 1.02], [k * s * .36, -s * 1.22]], s * .06), { at, c: mixc(lin(c), [0, 0, 0], .15), r: .5, bone });
  }
  G.add(ellipsoid(s * .19, s * .19, s * .16, 10, 8), { at, c, r: .45, bone });
}
export function snowSlab(w, rise, d, th, ridge, seed, ov = 0) { // rounded snow blanket over a pitched roof
  return grid(44, 16, (u, v) => {
    const outer = u < .5, s = outer ? u * 4 - 1 : 3 - u * 4, a = Math.sqrt(s * s + .006), x = s * w, y = ridge - a * rise, n = [s * rise, w], l = Math.hypot(...n);
    const ends = Math.sqrt(Math.max(0, 1 - Math.max(0, (Math.abs(v * 2 - 1) - .93) / .07) ** 2)), eave = Math.sqrt(Math.max(0, 1 - Math.max(0, (Math.abs(s) - .90) / .10) ** 2));
    const z = (v - .5) * d, k = outer ? th * ends * eave * (1 + .32 * noise3(x * 1.4 + seed, z * 1.4, 2) + .30 * sstep(.45, .95, Math.abs(s))) : -.02;
    return [x + n[0] / l * k, y + n[1] / l * k - (outer ? .10 * sstep(.8, 1, Math.abs(s)) * (.6 + .5 * noise3(z * 2.2, seed, s > 0 ? 1 : 5)) : 0), z];
  });
}
function windowUnit(G, at, w, h, o, seed) {
  const L = (x, y, z, ...r) => at.clone().multiply(X(x, y, z, ...r));
  G.add(grid(1, 1, (u, v) => [(u - .5) * w, (.5 - v) * h, .02], false), { at, c: o.glass ?? 0xffb45a, t: T.WINDOW, r: .3, loc: (p, uv) => [uv[0], 1 - uv[1], seed] });
  const f = .055; for (const [x, y, a, b] of [[0, h / 2, w + f * 2, f], [0, -h / 2, w + f * 2, f], [w / 2, 0, f, h], [-w / 2, 0, f, h], [0, 0, .03, h], [0, h * .12, w, .03]]) G.add(box(a, b, .08), { at: L(x, y, .03), c: o.frame ?? 0xf7efe0, r: .7 });
  G.add(rbox(w + .24, .06, .17, .015, 1), { at: L(0, -h / 2 - .06, .07), c: o.frame ?? 0xf7efe0, r: .7 }); G.add(ellipsoid(w * .58, .06, .10, 14, 7, lumpyD(4, .2, seed)), { at: L(0, -h / 2 - .005, .09), c: SNOWC, t: T.SNOW });
  if (o.shutter !== undefined) for (const s of [1, -1]) { G.add(rbox(w * .42, h * 1.02, .045, .012, 1), { at: L(s * (w * .5 + w * .25), 0, .03), c: o.shutter, r: .75 }); for (const y of [-.24, .24]) G.add(rbox(w * .28, h * .36, .03, .01, 1), { at: L(s * (w * .5 + w * .25), y * h, .05), c: mixc(lin(o.shutter), [0, 0, 0], .28), r: .8 }); }
}
function cottage(o) {
  const G = new Geo(), B = [], { w, d, h, rise } = o, W = w / 2, D = d / 2, r = rng(o.seed), wall = o.wall, y0 = .35;
  G.add(rbox(w + .16, .7, d + .16, .05, 1), { at: X(0, .20, 0), c: 0x8d8790, t: T.STONE, loc: p => [(p[0] + p[2]) * 2.2, p[1] * 2.6, 0], r: .95 });
  G.add(poly([[-W, y0], [W, y0], [W, h], [0, h + rise], [-W, h]], d), { c: wall, r: .9, t: o.brick ? T.STONE : T.PLAIN, loc: o.brick ? p => [(p[0] + p[2]) * 3, p[1] * 3.4, 0] : undefined });
  const z = D + .015, bm = (x1, y1, x2, y2, t = .11) => { const L = Math.hypot(x2 - x1, y2 - y1); G.add(box(L, t, .07), { at: X((x1 + x2) / 2, (y1 + y2) / 2, z, 0, 0, Math.atan2(y2 - y1, x2 - x1)), c: o.beam ?? 0x4b2d1c, t: T.WOOD, r: .9, loc: p => [p[0], p[1] * .3, p[2]] }); };
  if (o.timber) { bm(-W + .05, y0, -W + .05, h, .13); bm(W - .05, y0, W - .05, h, .13); bm(-W, h, W, h, .15); bm(-W, h * .52, W, h * .52); bm(-W * .55, h, -W * .02, h + rise * .92); bm(W * .55, h, W * .02, h + rise * .92); bm(0, h, 0, h + rise * .95); bm(-W, h * .52, -W * .62, y0); bm(W, h * .52, W * .62, y0); }
  else { bm(-W, h, W, h, .10); for (const s of [1, -1]) bm(s * (W - .06), y0, s * (W - .06), h, .12); }
  // roof boards, snow, bargeboards and icicles
  const ow = W + .42, sl = rise / W, or = sl * ow, rd = d + .9; const ridge = h + rise + .10;
  for (const s of [1, -1]) { const L = Math.hypot(ow, or); G.add(box(L, .10, rd), { at: X(s * ow / 2, ridge - or / 2, 0, 0, 0, -s * Math.atan2(or, ow)), c: o.roof ?? 0x5b3a34, t: T.WOOD, r: .9 }); G.add(box(L, .20, .07), { at: X(s * ow / 2, ridge - or / 2 - .04, rd / 2, 0, 0, -s * Math.atan2(or, ow)), c: o.trim ?? 0xf7efe0, r: .7 }); }
  G.add(snowSlab(ow + .05, or + .02, rd + .16, .27, ridge + .05, o.seed), { c: SNOWC, t: T.SNOW, r: .82 });
  for (const s of [1, -1]) for (let i = 0; i < 9; i++) if (r() < .85) { const zz = lerp(-rd / 2, rd / 2, (i + r()) / 9), L = .10 + .28 * r() * r(); G.add(lathe([[.0, .02], [.026, 0], [.014, -L * .55], [.0, -L]], 5, 3), { at: X(s * ow * .985, ridge - or - .04, zz), c: 0xcfe4ff, r: .08, e: .06 }); }
  for (const s of [1, -1]) for (let i = 0; i < 5; i++) if (r() < .8) { const k = (i + .3 + r() * .5) / 5, L = .10 + .24 * r() * r(); G.add(lathe([[.0, .02], [.024, 0], [.012, -L * .55], [.0, -L]], 5, 3), { at: X(s * ow * k, ridge - or * k - .10, rd / 2 + .02), c: 0xcfe4ff, r: .08, e: .06 }); }
  // door, wreath, lamp
  const dx = o.door * W * .5, dc = o.doorC ?? 0xa3202a, dh = 1.62;
  G.add(rbox(1.16, dh + .22, .12, .02, 1), { at: X(dx, y0 + dh / 2 + .04, z), c: o.trim ?? 0xf7efe0, r: .7 }); G.add(rbox(.92, dh, .12, .03, 1), { at: X(dx, y0 + dh / 2, z + .04), c: dc, r: .5, t: T.WOOD, loc: p => [p[1], p[0] * .35, 0] });
  for (const [x, y] of [[-.2, .42], [.2, .42]]) G.add(rbox(.30, .56, .03, .012, 1), { at: X(dx + x, y0 + y, z + .11), c: mixc(lin(dc), [0, 0, 0], .25), r: .5 });
  wreath(G, X(dx, y0 + 1.12, z + .14), 1.0, o.bow); G.add(ellipsoid(.032), { at: X(dx + .34, y0 + .78, z + .13), c: 0xf2c14e, m: .9, r: .25 });
  G.add(rbox(1.5, .22, .7, .06, 2), { at: X(dx, .12, D + .38), c: 0x9a94a0, t: T.STONE, loc: p => [p[0] * 2, p[2] * 2, 0], r: .9 }); G.add(ellipsoid(.72, .07, .32, 16, 6, lumpyD(3, .2)), { at: X(dx, .22, D + .42), c: SNOWC, t: T.SNOW });
  // little snow-capped porch roof
  for (const s of [1, -1]) G.add(box(.85, .07, .72), { at: X(dx + s * .36, y0 + dh + .42, D + .34, 0, 0, -s * .55), c: o.roof ?? 0x5b3a34, r: .9, t: T.WOOD }); G.add(snowSlab(.76, .47, .84, .13, y0 + dh + .68, o.seed + 3), { at: X(dx, 0, D + .34), c: SNOWC, t: T.SNOW });
  for (const s of [1, -1]) G.add(tube([[dx + s * .62, y0 + dh + .18, D + .62], [dx + s * .62, y0 + dh - .02, D + .06]], .035, 6, 3), { c: o.beam ?? 0x4b2d1c, r: .9 });
  const lx = dx + (o.door > 0 ? -.86 : .86); G.add(box(.15, .24, .15), { at: X(lx, y0 + 1.42, z + .13), c: 0xffb14a, e: 5.5 }); G.add(lathe([[.0, .13], [.14, .02], [.12, 0]], 4, 3), { at: X(lx, y0 + 1.55, z + .13, 0, PI / 4, 0), c: 0x222026, r: .5, m: .6 }); G.add(box(.18, .03, .18), { at: X(lx, y0 + 1.30, z + .13), c: 0x222026 });
  // candy canes
  for (const s of [1, -1]) { const cx = dx + s * .95, cz = D + .85, pts = []; for (let i = 0; i <= 8; i++) pts.push([cx, .15 + i / 8 * .85, cz]); for (let i = 1; i <= 7; i++) { const q = i / 7 * PI; pts.push([cx - s * .15 * (1 - Math.cos(q)), 1.0 + .16 * Math.sin(q), cz]); } G.add(tube(pts, .045, 9, 44), { c: (p, uv) => Math.floor(uv[1] * 11 + uv[0]) % 2 ? 0xfaf4ea : 0xd21f2b, r: .25 }); }
  // windows
  const wn = { glass: o.glass, frame: o.trim, shutter: o.shutter }; let k = o.seed * 7;
  windowUnit(G, X(-o.door * W * .48, y0 + 1.02, z), Math.min(1.15, W * .62), .95, wn, k++); if (o.box !== false) { const bx = -o.door * W * .48; G.add(rbox(1.25, .17, .22, .03, 1), { at: X(bx, y0 + .36, z + .14), c: o.beam ?? 0x6b4026, t: T.WOOD, r: .9 }); G.add(ellipsoid(.62, .13, .15, 18, 8, lumpyD(9, .5, k)), { at: X(bx, y0 + .48, z + .16), c: 0x226b38, t: T.NEEDLE, r: .9 }); for (let i = 0; i < 7; i++) B.push([bx + (i / 6 - .5) * 1.05, y0 + .53 + .05 * r(), z + .30, WARMB, .85]); }
  if (h > 2.6) for (const s of [1, -1]) windowUnit(G, X(s * W * .46, h * .52 + (h - h * .52) * .52, z), .62, .72, wn, k++);
  windowUnit(G, X(0, h + rise * .36, z), .60, .62, { ...wn, shutter: undefined }, k++);
  for (const s of [1, -1]) for (const zz of d > 4 ? [-D * .45, D * .45] : [0]) windowUnit(G, X(s * (W + .015), y0 + 1.02, zz, 0, s * PI / 2, 0), .75, .85, wn, k++);
  // chimney
  const cx = -o.door * W * .45, cz = -D * .3, cy = ridge - Math.abs(cx) * sl; G.add(rbox(.58, 1.5, .58, .03, 1), { at: X(cx, cy + .35, cz), c: 0x9c5a4a, t: T.STONE, loc: p => [(p[0] + p[2]) * 4, p[1] * 4.5, 0], r: .95 }); G.add(rbox(.72, .14, .72, .03, 1), { at: X(cx, cy + 1.06, cz), c: 0x8d8790, r: .9 }); G.add(ellipsoid(.40, .15, .40, 16, 8, lumpyD(4, .15)), { at: X(cx, cy + 1.16, cz), c: SNOWC, t: T.SNOW });
  // fairy lights along eaves and gable
  const cl = i => o.lights === 'warm' ? WARMB : BULB[i % 6]; let n = 0;
  for (const s of [1, -1]) { for (let i = 0; i <= 11; i++) { const q = i / 11; B.push([s * ow * q, ridge - or * q - .20 - .05 * Math.sin(q * 40), rd / 2 + .07, cl(n++), 1]); } for (let i = 0; i <= 9; i++) B.push([s * (ow + .03), ridge - or - .16 - .04 * (i % 2), lerp(-rd / 2, rd / 2, i / 9), cl(n++), 1]); }
  return { geo: G.build(), bulbs: B, chimney: [cx, cy + 1.2, cz], front: D, door: dx };
}
function chapel() {
  const G = new Geo(), w = 5, h = 4.2, rise = 3.2, d = 9, wall = 0xe9e2d6;
  G.add(poly([[-2.5, 0], [2.5, 0], [2.5, h], [0, h + rise], [-2.5, h]], d), { c: wall, r: .9 }); G.add(snowSlab(2.95, 3.78, d + .7, .3, h + rise + .2, 4), { c: SNOWC, t: T.SNOW });
  G.add(rbox(2.7, 9.6, 2.7, .05, 1), { at: X(0, 4.8, d / 2 + .6), c: wall, r: .9 }); for (const y of [4.4, 8.0, 9.55]) G.add(rbox(3.0, .22, 3.0, .04, 1), { at: X(0, y, d / 2 + .6), c: 0xb9ab98, r: .9 });
  G.add(lathe([[.02, 6.2], [.12, 6.0], [.75, 3.0], [1.95, 0], [2.05, -.12]], 4, 12), { at: X(0, 9.75, d / 2 + .6, 0, PI / 4, 0), c: SNOWC, t: T.SNOW }); G.add(ellipsoid(.16), { at: X(0, 16.0, d / 2 + .6), c: 0xffd070, m: .9, r: .2, e: 1.6 });
  const arch = (x, y, z, ry, s) => {
    G.add(poly([[-.34, -1.1], [.34, -1.1], [.34, .0], [.24, .32], [0, .52], [-.24, .32], [-.34, 0]].map(q => [q[0] * s, q[1] * s]), .04), { at: X(x, y, z, 0, ry, 0), c: 0xffb45a, t: T.WINDOW, loc: (p, uv, r) => [r[0] / s + .5, r[1] / s * .6 + .62, x + z] });
    G.add(tube([[-.38, -1.1], [-.38, 0], [-.27, .36], [0, .58], [.27, .36], [.38, 0], [.38, -1.1]].map(q => [q[0] * s, q[1] * s, 0]), .05 * s, 6, 20), { at: X(x, y, z, 0, ry, 0), c: 0xb9ab98, r: .9 }); };
  arch(0, 7.0, d / 2 + 1.97, 0, 1.1); for (const s of [1, -1]) { for (const z of [-3, -1, 1, 3]) arch(s * 2.53, 2.6, z, s * PI / 2, 1.1); arch(s * 1.37, 7.0, d / 2 + .6, s * PI / 2, 1.0); }
  G.add(rbox(1.3, 2.2, .1, .04, 1), { at: X(0, 1.1, d / 2 + 1.98), c: 0x6b3a22, t: T.WOOD, r: .8 }); wreath(G, X(0, 1.55, d / 2 + 2.05), 1.5);
  G.add(ellipsoid(.55, .55, .05, 24, 8), { at: X(0, 5.3, d / 2 + 1.98), c: 0xfff0cc, e: 1.1 }); for (const [a, l] of [[.0, .42], [-2.0, .28]]) G.add(box(.05, l, .03), { at: X(-Math.sin(a) * l / 2, 5.3 + Math.cos(a) * l / 2, d / 2 + 2.05, 0, 0, a), c: 0x1a1a1a });
  return G.build();
}
function lampPost() {
  const G = new Geo(), ir = 0x1c1e26;
  G.add(lathe([[.03, 2.62], [.035, 2.5], [.045, 1.4], [.06, .6], [.10, .35], [.07, .28], [.16, .10], [.18, 0]], 12, 20), { c: ir, r: .45, m: .5 });
  G.add(lathe([[.11, .40], [.17, .0], [.14, -.02]], 4, 4), { at: X(0, 2.64, 0, 0, PI / 4, 0), c: 0xffb650, e: 6 }); for (let i = 0; i < 4; i++) { const q = i * PI / 2 + PI / 4; G.add(tube([[Math.cos(q) * .12, 2.62, Math.sin(q) * .12], [Math.cos(q) * .175, 3.04, Math.sin(q) * .175]], .012, 5, 2), { c: ir }); }
  G.add(lathe([[.02, .30], [.05, .22], [.25, .02], [.25, -.02], [.05, -.03]], 4, 8), { at: X(0, 3.05, 0, 0, PI / 4, 0), c: ir, r: .5 }); G.add(ellipsoid(.20, .10, .20, 14, 8, lumpyD(4, .15)), { at: X(0, 3.17, 0), c: SNOWC, t: T.SNOW });
  G.add(tube(Array.from({ length: 30 }, (_, i) => { const q = i / 29; return [Math.cos(q * 22) * .10, .35 + q * 2.0, Math.sin(q * 22) * .10]; }), .045, 6, 90, 1, lumpy(9, .5)), { c: 0x1f6b36, t: T.NEEDLE, r: .95 });
  bowTie(G, X(0, 2.36, .10), .17, 0xc8202c); G.add(ellipsoid(.36, .11, .36, 16, 7, lumpyD(3, .2)), { at: X(0, .02, 0), c: SNOWC, t: T.SNOW }); return G.build();
}
function pine(seed) {
  const G = new Geo(), r = rng(seed); G.add(tube([[0, 0, 0], [0, 1, 0]], .13, 6, 2), { c: 0x4a2e1e });
  for (let i = 0; i < 5; i++) { const y = .55 + i * .72, R = (1.35 - i * .24), H = 1.25 - i * .05, k = seed * 3 + i * 2.1;
    G.add(lathe([[.02, H], [R * .35, H * .62], [R * .74, H * .25], [R, 0], [R * .5, .06]], 18, 8, 1, 1, (a, yy) => 1 + (.10 * Math.sin(a * 9 + k) + .09 * Math.sin(a * 5 + k * 2)) * (1 - yy / H * .6)), { at: X(0, y, 0), t: T.NEEDLE, r: .95, c: (p, uv) => { const q = Math.atan2(p[0], p[2]), s = sstep(-.05, .35, noise3(Math.sin(q) * 2.2 + k, Math.cos(q) * 2.2, p[1] * 1.6) + (uv[1] < .8 ? .18 : -.6)); return mixc(lin(0x1c4a36), lin(0xe6eeff), s * .92); } }); }
  return G.build();
}
function stall(c) {
  const G = new Geo(), B = []; G.add(rbox(2.4, .9, .9, .03, 1), { at: X(0, .5, .2), c: 0x8a5a34, t: T.WOOD, r: .85 }); G.add(rbox(2.6, .07, 1.1, .02, 1), { at: X(0, .98, .22), c: 0xa87448, t: T.WOOD, r: .8 });
  for (const s of [1, -1]) for (const z of [-.7, .7]) G.add(tube([[s * 1.2, 0, z], [s * 1.2, 2.25, z]], .045, 7, 2), { c: 0x6b4026, t: T.WOOD }); G.add(rbox(2.4, 2.1, .06, .02, 1), { at: X(0, 1.05, -.72), c: 0x7a4c2c, t: T.WOOD, r: .9 });
  const roof = (y0, c2, k, t) => G.add(grid(32, 14, (u, v) => { const top = u < .5, s = top ? u * 4 - 1 : 3 - u * 4, e = Math.sqrt(Math.max(0, 1 - (Math.max(0, Math.abs(s) - .92) / .08) ** 2)) * Math.sqrt(Math.max(0, 1 - (Math.max(0, Math.abs(v * 2 - 1) - .9) / .1) ** 2)); const z = lerp(-.95, 1.25, v), dr = .12 * sstep(.75, 1, v) * (c2 ? 1 : .2); return [s * 1.5 * k, y0 - .52 * v - dr + (top ? t * e * (1 + .25 * noise3(s * 4, z * 3, 7)) : 0), z * k]; }), c2 ? { c: (p, uv, raw) => Math.floor((raw[0] / 1.5 + 1) * 4.499) % 2 ? 0xf7efe0 : c2, r: .85, e: .16 } : { c: SNOWC, t: T.SNOW });
  roof(2.62, c, 1, .06); roof(2.67, 0, .93, .17);
  const r = rng(c); for (let i = 0; i < 12; i++) { const x = lerp(-1.05, 1.05, (i + .5) / 12), k = i % 4; k === 0 ? G.add(ellipsoid(.085), { at: X(x, 1.09, .3 + .2 * r()), c: BULB[i % 6], r: .15, m: .6 }) : k === 1 ? G.add(rbox(.14, .16, .14, .02, 1), { at: X(x, 1.09, .3 + .2 * r(), 0, r(), 0), c: 0xc8202c, r: .4 }) : G.add(lathe([[.0, .26], [.03, .24], [.08, .04], [.08, 0]], 10, 6), { at: X(x, 1.02, .25 + .3 * r()), c: k === 2 ? 0x1f7a3a : 0xc98a4a, r: .6 }); }
  G.add(ellipsoid(.07), { at: X(0, 2.0, .3), c: 0xffb650, e: 7 }); for (let i = 0; i <= 12; i++) B.push([lerp(-1.42, 1.42, i / 12), 1.93 - .05 * (i % 2), 1.24, BULB[i % 6], 1]); return { geo: G.build(), bulbs: B };
}

export function buildVillage(scene) {
  const mat = uber({ env: .35 }), r = rng(42), root = new THREE.Group(); scene.add(root);
  root.add(terrain(mat));
  const defs = [
    { seed: 1, w: 5.2, d: 5.4, h: 3.9, rise: 2.5, wall: 0xc8413a, door: 1, timber: false, shutter: 0xf7efe0, doorC: 0x1f5a3c, roof: 0x4a2c2a },
    { seed: 2, w: 4.8, d: 5.0, h: 2.5, rise: 2.7, wall: 0xf0dfb8, door: -1, timber: true, shutter: 0x2f7a5a, doorC: 0xa3202a, lights: 'warm' },
    { seed: 3, w: 5.4, d: 5.2, h: 4.0, rise: 2.3, wall: 0x3f7f96, door: -1, timber: false, shutter: 0xf2c667, doorC: 0xd8622a, roof: 0x33405a },
    { seed: 4, w: 5.0, d: 5.6, h: 3.8, rise: 2.8, wall: 0xf4c25a, door: 1, timber: true, shutter: 0x8a2f35, doorC: 0x2a5a8a },
    { seed: 5, w: 4.7, d: 5.0, h: 2.45, rise: 2.5, wall: 0x6a9a62, door: 1, timber: false, shutter: 0xf7efe0, doorC: 0xb8242e, roof: 0x5a3a2a, lights: 'warm' },
    { seed: 6, w: 5.3, d: 5.2, h: 3.95, rise: 2.6, wall: 0xd98a9a, door: -1, timber: true, shutter: 0x4a6a9a, doorC: 0x5a2a5a, beam: 0x5a3426 },
    { seed: 7, w: 5.0, d: 5.4, h: 3.9, rise: 2.7, wall: 0xa85a44, brick: true, door: 1, shutter: 0x1f5a3c, doorC: 0x1f5a3c, roof: 0x3a3440 },
    { seed: 8, w: 5.0, d: 5.0, h: 2.6, rise: 2.6, wall: 0x8a78b8, door: -1, timber: false, shutter: 0xf7efe0, doorC: 0xe0a030 },
  ].map(cottage), place = defs.map(() => []);
  const chim = [], put = (k, x, z, yaw, s = 1, hero = true) => {
    const y = ground(x, z) - (hero ? .02 : .25), m = X(x, y, z, 0, yaw, 0, s); place[k].push(m); const f = defs[k], v = V();
    for (const b of f.bulbs) { v.set(b[0], b[1], b[2]).applyMatrix4(m); if (hero || (b[1] > 2 && r() < .45)) bulbs.push({ p: [v.x, v.y, v.z], c: b[3], s: b[4] * (hero ? 1 : 1.7) }); }
    v.set(...f.chimney).applyMatrix4(m); chim.push([v.x, v.y, v.z]);
    v.set(-f.door * .9, 1.2, f.front + 1.3).applyMatrix4(m); lamps.push({ p: [v.x, v.y, v.z], c: WARM, i: hero ? .52 : .7, r: 2.3 }); if (hero) { v.set(f.door, 1.7, f.front + .5).applyMatrix4(m); glows.push({ p: [v.x, v.y, v.z], c: WARM, i: .34 }); lamps.push({ p: [v.x, v.y, v.z + 0], c: WARM, i: .34, r: 1.8 }); }
    for (const s2 of [1, -1]) { v.set(s2 * 3.6, 1.2, 0).applyMatrix4(m); lamps.push({ p: [v.x, v.y, v.z], c: WARM, i: .30, r: 1.7 }); }
  };
  const st = [[1, 0, 21], [3, 1, 21.5], [0, 0, 31.6], [4, 1, 31.8], [2, 0, 42.4], [5, 1, 42], [7, 0, 52.8], [6, 1, 52.6], [3, 0, 63.5], [1, 1, 63]];
  for (const [k, side, z] of st) put(k, (side ? 1 : -1) * 9.9, z, side ? -PI / 2 : PI / 2);
  const ring = [[6, 48], [5, 74], [4, 126], [0, 236], [7, 262], [3, 288], [1, 314]]; for (const [k, a] of ring) { const q = a * PI / 180, R = 19.6; put(k, Math.sin(q) * R, Math.cos(q) * R, q + PI); }
  // homes on the slopes
  const spots = []; let guard = 0; while (spots.length < 34 && guard++ < 4000) { const q = r() * TAU, R = 31 + r() * 46, x = Math.sin(q) * R, z = Math.cos(q) * R + 14; if (segDist(x, z) < 26 || (Math.abs(x + 13) < 9 && Math.abs(z + 36) < 12) || (x > 20 && Math.abs(z + 6) < 9) || spots.some(s => Math.hypot(s[0] - x, s[1] - z) < 9.5)) continue; spots.push([x, z]); put(Math.floor(r() * 8), x, z, Math.atan2(-x, 8 - z) + (r() - .5) * .5, .98, false); }
  defs.forEach((d, i) => { const m = new THREE.InstancedMesh(d.geo, mat, place[i].length); place[i].forEach((q, k) => m.setMatrixAt(k, q)); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; root.add(m); });
  // chapel on the rise behind the square
  const cx = -13, cz = -37, ch = new THREE.Mesh(chapel(), mat); ch.position.set(cx, ground(cx, cz) + .1, cz); ch.rotation.y = .32; ch.castShadow = true; root.add(ch); lamps.push({ p: [cx + 2, 2, cz + 8], c: WARM, i: .9, r: 4 }); glows.push({ p: [cx + 2.1, ground(cx, cz) + 7, cz + 7], c: WARM, i: .5 });
  // lamps
  const lp = []; for (let i = 0; i < 7; i++) for (const s of [1, -1]) lp.push([s * 4.55, 17.5 + i * 8.6 + (s > 0 ? 0 : 4.3), s]); for (const a of [118, 148, 180, 212, 242, 264]) { const q = a * PI / 180; lp.push([Math.sin(q) * 13.6, Math.cos(q) * 13.6, 0]); }
  const lm = new THREE.InstancedMesh(lampPost(), mat, lp.length); lp.forEach(([x, z], i) => { const y = ground(x, z); lm.setMatrixAt(i, X(x, y, z, 0, Math.atan2(-x, -(z > 14 ? 0 : z)), 0)); lamps.push({ p: [x, y + 2.8, z], c: WARM, i: 1.5, r: 2.5 }); glows.push({ p: [x, y + 2.85, z], c: WARM, i: 1 }); }); lm.castShadow = lm.receiveShadow = true; lm.frustumCulled = false; root.add(lm);
  // stalls on the square
  for (const [c, a, R] of [[0xc8202c, 61, 15.3], [0x1f7a3a, 277, 14.9]]) { const s = stall(c), q = a * PI / 180, m = new THREE.Mesh(s.geo, mat), M = X(Math.sin(q) * R, ground(Math.sin(q) * R, Math.cos(q) * R), Math.cos(q) * R, 0, q + PI, 0), v = V(); m.applyMatrix4(M); m.castShadow = m.receiveShadow = true; root.add(m); for (const b of s.bulbs) { v.set(b[0], b[1], b[2]).applyMatrix4(M); bulbs.push({ p: [v.x, v.y, v.z], c: b[3], s: 1 }); } v.set(0, 1.9, .9).applyMatrix4(M); lamps.push({ p: [v.x, v.y, v.z], c: WARM, i: .9, r: 2.2 }); glows.push({ p: [v.x, v.y, v.z], c: WARM, i: .5 }); }
  // festoons over the street (none at z = 18, where the last shot rises through)
  const W = new Geo(); for (let i = 1; i < 8; i++) { const z = 18 + i * 6.4, y = 5.3, pts = []; for (let k = 0; k <= 16; k++) { const u = k / 16, x = lerp(-7.2, 7.2, u), yy = y - 1.25 * (1 - (2 * u - 1) ** 2) + .1 * Math.sin(k); pts.push([x, yy, z + .5 * Math.sin(u * 3 + i)]); if (k && k < 16) bulbs.push({ p: [x, yy - .10, pts[k][2]], c: i % 2 ? BULB[k % 6] : WARMB, s: 1.35 }); } W.add(tube(pts, .007, 4, 24), { c: 0x15181a }); lamps.push({ p: [0, 4, z], c: i % 2 ? [1, .55, .4] : WARM, i: .16, r: 4.5 }); }
  // glowing snow lanterns by the path, fences and drifts
  for (let i = 0; i < 26; i++) { const s = i % 2 ? 1 : -1, z = 15.5 + i * 2.15, x = s * (3.95 + .2 * r()); W.add(ellipsoid(.105, .13, .105, 14, 10), { at: X(x, ground(x, z) + .10, z), c: (p, uv) => mixc(lin(0xff6a1c), lin(0xffc878), sstep(.25, .8, uv[1])), e: 1.5 }); W.add(torus(.12, .035, 14, 6), { at: X(x, ground(x, z) + .03, z), c: SNOWC, t: T.SNOW }); lamps.push({ p: [x, .2, z], c: WARM, i: .34, r: .8 }); }
  for (const s of [1, -1]) for (let i = 0; i < 100; i++) { const z = 15 + i * .52, x = s * 5.75; if (st.some(([k, sd, hz]) => (sd ? 1 : -1) === s && Math.abs(z - hz - (sd ? 1 : -1) * defs[k].door * 1) < 1.1)) continue; const y = ground(x, z); W.add(rbox(.045, .62, .10, .012, 1), { at: X(x, y + .32, z), c: 0xf2ece0, r: .8 }); W.add(ellipsoid(.05, .045, .075, 7, 5), { at: X(x, y + .65, z), c: SNOWC, t: T.SNOW }); if (i % 1 === 0) W.add(box(.03, .05, .52), { at: X(x, y + .44, z), c: 0xe6dfd2 }); }
  const mw = new THREE.Mesh(W.build(), mat); mw.castShadow = mw.receiveShadow = true; root.add(mw);
  // forest
  const pines = [pine(1), pine(2)].map(g => new THREE.InstancedMesh(g, mat, 300)), tmp = []; guard = 0;
  while (tmp.length < 600 && guard++ < 30000) { const q = r() * TAU, R = 20 + r() ** .7 * 118, x = Math.sin(q) * R, z = Math.cos(q) * R + 16; if (segDist(x, z) < (tmp.length < 26 ? 15.2 : 25) || spots.some(s => Math.hypot(s[0] - x, s[1] - z) < 5) || [...st.map(s => [(s[1] ? 1 : -1) * 9.9, s[2]]), ...ring.map(([, a]) => [Math.sin(a * PI / 180) * 19.6, Math.cos(a * PI / 180) * 19.6])].some(s => Math.hypot(s[0] - x, s[1] - z) < 4.6) || (Math.abs(x + 13) < 7 && z > -44 && z < 0) || (Math.abs(x) < 9 && z > 60) || (x > 10 && Math.abs(z + 5) < 7 && x < 60)) continue; tmp.push([x, z, .8 + r() * 1.1 + sstep(30, 90, R) * .5]); }
  tmp.forEach(([x, z, s], i) => pines[i % 2].setMatrixAt(i >> 1, X(x, ground(x, z) - .1, z, 0, r() * TAU, 0, s, s * (.9 + .35 * r()), s))); for (const p of pines) { p.castShadow = false; p.receiveShadow = false; p.frustumCulled = false; root.add(p); }
  // distant peaks
  const M = new Geo(); for (const [R, hh, sd, c] of [[205, 46, 1, 0x3b5288], [255, 78, 7, 0x2c4176]]) M.add(grid(150, 10, (u, v) => { const a = u * TAU, n = Math.abs(noise3(Math.sin(a) * 3.2 + sd, Math.cos(a) * 3.2, 1)) * .6 + Math.abs(noise3(Math.sin(a) * 9 + sd, Math.cos(a) * 9, 4)) * .28 + Math.abs(noise3(Math.sin(a) * 25, Math.cos(a) * 25, sd)) * .12, H = hh * (.45 + 1.0 * n); return [Math.sin(a) * (R - v * 45), H * (1 - v) ** 1.25 - 6, Math.cos(a) * (R - v * 45) + 14]; }), { c: p => mixc(lin(c), lin(0xc3d4f8), sstep(12, 40, p[1] + 9 * noise3(p[0] * .1, p[1] * .15, p[2] * .1))), r: 1 }); root.add(new THREE.Mesh(M.build(), mat));
  return { mat, chimneys: chim };
}
