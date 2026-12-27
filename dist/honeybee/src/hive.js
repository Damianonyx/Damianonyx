import * as THREE from 'three';
import { Geo, at, V, instances } from './geo.js';
import { lit, casts, U } from './shared.js';
import { HIVE, groundY } from './layout.js';
import { rng, clamp, lerp, smooth, TAU, DEG } from './util.js';

// ---------------------------------------------------------------- hive.js
// The wooden hive: weathered planks, tarred lid, stand, landing board, the
// entrance slot (a real hole) and the inside surfaces.  Everything is a pure
// function of geometry built once at load; per-frame work is only the culler.
//
// Local frame: the hive is built around the origin (x -24..24, z -27..27,
// y 38..92) and then translated so the corridor sits where layout.js says.
// Boards are closed boxes with a small bevel; the slot is left out of the
// front wall by building that wall from four pieces around the opening.

const WOOD = {
  // linear albedos, weathered + once painted
  silvered: [0.30, 0.285, 0.26],
  paint: [0.42, 0.47, 0.50],     // pale blue-grey, flaking
  paintCream: [0.55, 0.52, 0.44],
  inner: [0.34, 0.24, 0.13],     // amber stained inside wood
  innerDark: [0.20, 0.13, 0.065],
  propolis: [0.16, 0.085, 0.035],
  tar: [0.035, 0.032, 0.030],
  zinc: [0.42, 0.43, 0.44],
  moss: [0.055, 0.10, 0.028],
  lichen: [0.34, 0.36, 0.30],
  rust: [0.20, 0.085, 0.035],
  nail: [0.10, 0.095, 0.09],
  wax: [0.62, 0.47, 0.20],
  pollen: [0.55, 0.36, 0.06],
  stone: [0.26, 0.255, 0.245],
};

// Board geometry: a closed box with a tiny bevel, subdivided along its length
// so the vertex shader can add grain relief.  uv is in cm: u along the board,
// v across it.  seed is stored per-vertex in aSeed via the instance path only,
// so plain boards get their seed from a small per-board tint instead.
function boardGeo(len, wid, thk, seg = 8) {
  // Build in local space: length along +x, width along +z, thickness along +y.
  const g = new Geo();
  const hx = len / 2, hz = wid / 2, hy = thk / 2;
  const b = Math.min(0.06, thk * 0.18); // bevel
  const nx = Math.max(2, Math.round(seg)), nz = 2, ny = 1;
  // six faces, each a grid; normals axis aligned; uv in cm.
  const face = (fn, uAxis, vAxis, nAxis, nu, nv, uLen, vLen) => {
    const base = g.p.length / 3;
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const u = (i / nu - 0.5) * uLen;
        const v = (j / nv - 0.5) * vLen;
        const p = [0, 0, 0];
        p[uAxis] = u; p[vAxis] = v; p[nAxis] = fn;
        const n = [0, 0, 0]; n[nAxis] = Math.sign(fn);
        g.vert(p, n, [u, v], [1, 1, 1, 1]);
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i;
        const c = a + 1, d = a + nu + 1, e = d + 1;
        if (fn > 0) g.tri(a, d, c), g.tri(c, d, e);
        else g.tri(a, c, d), g.tri(c, e, d);
      }
    }
  };
  // +y / -y (top, bottom): u along x, v along z
  face(hy, 0, 2, 1, nx, nz, len, wid);
  face(-hy, 0, 2, 1, nx, nz, len, wid);
  // +z / -z (long sides): u along x, v along y
  face(hz, 0, 1, 2, nx, ny, len, thk);
  face(-hz, 0, 1, 2, nx, ny, len, thk);
  // +x / -x (ends): u along z, v along y
  face(hx, 2, 1, 0, nz, ny, wid, thk);
  face(-hx, 2, 1, 0, nz, ny, wid, thk);
  return g.build();
}

// A board placed in the world.  `along` is 'x' or 'z'; the board's length
// follows it, width is horizontal across, thickness vertical.
function placeBoard(list, cx, cy, cz, len, wid, thk, along, tint, ry = 0) {
  const g = boardGeo(len, wid, thk, Math.max(4, Math.round(len / 3)));
  const m = new THREE.Matrix4();
  if (along === 'x') {
    m.makeRotationY(ry);
    m.setPosition(cx, cy, cz);
  } else {
    m.makeRotationY(Math.PI / 2 + ry);
    m.setPosition(cx, cy, cz);
  }
  list.push({ geo: g, m, tint });
}

// ---------------------------------------------------------------- wood material
// Grain: three scales of stretched noise in the board's own cm uv, growth-ring
// curves around a per-board knot, splits, and a fine fibre bump that fades in
// only when close (dist < 6 cm) so the software rasteriser stays happy.
const woodVertHead = /* glsl */`
  // per-vertex board seed packed into vC.a by the builder (0..1)
  varying float vSeed;
  varying vec3 vLocal;
`;
const woodVert = /* glsl */`
  vSeed = vC.a;
  vLocal = position;
  // raised grain: a slow undulation along the board, strongest near the slot
  // and on the landing board where feet have polished it.
  float g = tex(vec2(vUv.x * 0.05 + vSeed * 7.0, vUv.y * 0.35)).r;
  w.xyz += n * (g - 0.5) * 0.035;
`;
const woodFragHead = /* glsl */`
  uniform vec3 c_silvered, c_paint, c_paintCream, c_inner, c_innerDark, c_propolis, c_tar, c_zinc, c_moss, c_lichen, c_stone, c_emit;
  uniform float c_zincMix;
  varying float vSeed;
  varying vec3 vLocal;
`;
const woodFrag = /* glsl */`
  // uv is in cm along/across the board.  Grain runs along u.
  vec2 uv = vUv;
  float seed = vSeed;
  // long fibres: stretch noise hard along the grain
  float fib = tex(vec2(uv.x * 0.06 + seed * 13.0, uv.y * 1.7)).r;
  float fib2 = tex(vec2(uv.x * 0.22 + seed * 5.0, uv.y * 4.0)).g;
  // growth rings: curves around a knot somewhere on the board
  vec2 knot = vec2(hash11(seed * 91.0) * 30.0 - 15.0, (hash11(seed * 57.0) - 0.5) * 6.0);
  vec2 d = uv - knot;
  float ring = sin(length(d * vec2(0.25, 1.4)) * 2.2 + fib * 3.0);
  // splits: thin dark lines along the grain, a few per board
  float split = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float yy = (hash11(seed * 17.0 + fi * 3.1) - 0.5) * 8.0;
    float w = 0.02 + 0.03 * hash11(seed * 23.0 + fi);
    float line = smooth(0.0, w, abs(uv.y - yy + (fib - 0.5) * 0.6));
    float len = smooth(0.0, 6.0, uv.x - hash11(seed * 31.0 + fi) * 20.0 + 10.0);
    split = max(split, (1.0 - line) * len);
  }
  // paint: flaking patches showing silvered wood underneath
  float paintMask = smooth(0.42, 0.58, tex(vec2(uv.x * 0.09 + seed * 3.0, uv.y * 0.5)).r + 0.18 * fib2);
  vec3 woodCol = mix(c_silvered, c_paint, paintMask);
  // grain darkening
  woodCol *= 0.82 + 0.30 * fib + 0.10 * ring;
  woodCol *= 1.0 - 0.55 * split;
  // fine fibres, only when close: three scales, finest ~0.01 cm
  float close = 1.0 - smooth(2.0, 7.0, dist);
  if (close > 0.001) {
    float f1 = tex(vec2(uv.x * 1.3 + seed * 7.0, uv.y * 22.0)).a;
    float f2 = tex(vec2(uv.x * 3.1 + seed * 2.0, uv.y * 55.0)).g;
    woodCol *= 1.0 + close * (0.10 * (f1 - 0.5) + 0.07 * (f2 - 0.5));
  }
  s.alb = woodCol;
  s.rough = 0.72 + 0.15 * fib2 - 0.1 * paintMask;
  // bump from the grain height, strength fades with distance
  float h = fib * 0.6 + fib2 * 0.3 + ring * 0.1 - split * 0.8;
  s.n = bump(s.n, vW, h, 0.9 * (1.0 - smooth(4.0, 14.0, dist)) + 0.25);
  s.ao = 1.0 - 0.35 * split;
`;

// ---------------------------------------------------------------- inside wood
const innerFrag = /* glsl */`
  vec2 uv = vUv;
  float seed = vSeed;
  float fib = tex(vec2(uv.x * 0.08 + seed * 11.0, uv.y * 1.4)).r;
  float fib2 = tex(vec2(uv.x * 0.3 + seed * 4.0, uv.y * 3.5)).g;
  // amber stain, darker near the floor and around the slot
  float stain = smooth(0.35, 0.75, tex(vec2(uv.x * 0.05 + seed * 2.0, uv.y * 0.4)).r);
  vec3 col = mix(c_innerDark, c_inner, 0.35 + 0.65 * stain);
  // propolis smears: glossy dark patches
  float prop = smooth(0.62, 0.78, tex(vec2(uv.x * 0.12 + seed * 9.0, uv.y * 0.9)).g);
  col = mix(col, c_propolis, prop * 0.8);
  col *= 0.85 + 0.25 * fib + 0.08 * fib2;
  s.alb = col;
  s.rough = mix(0.8, 0.35, prop);
  s.coat = prop * 0.5;
  float h = fib * 0.5 + fib2 * 0.3;
  s.n = bump(s.n, vW, h, 0.7 * (1.0 - smooth(3.0, 10.0, dist)) + 0.2);
  s.ao = 0.85 + 0.15 * fib;
`;

// ---------------------------------------------------------------- landing board
// Sun-bleached, fine splits, real displaced relief near the path.
const boardFrag = /* glsl */`
  vec2 uv = vUv;
  float seed = vSeed;
  float fib = tex(vec2(uv.x * 0.07 + seed * 13.0, uv.y * 1.6)).r;
  float fib2 = tex(vec2(uv.x * 0.25 + seed * 6.0, uv.y * 4.5)).g;
  vec3 col = mix(c_silvered, c_paintCream, 0.35 * smooth(0.4, 0.7, fib));
  col *= 0.8 + 0.3 * fib + 0.1 * fib2;
  // fine splits along the grain
  float split = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float yy = (hash11(seed * 41.0 + fi * 7.7) - 0.5) * 10.0;
    float w = 0.015 + 0.025 * hash11(seed * 43.0 + fi);
    float line = smooth(0.0, w, abs(uv.y - yy + (fib - 0.5) * 0.5));
    split = max(split, 1.0 - line);
  }
  col *= 1.0 - 0.5 * split;
  // bleached by sun: lighter on top
  col = mix(col, col * 1.25 + 0.05, smooth(0.0, 1.0, s.n.y));
  s.alb = col;
  s.rough = 0.78;
  float close = 1.0 - smooth(2.0, 8.0, dist);
  float h = fib * 0.5 + fib2 * 0.3 - split * 0.7;
  s.n = bump(s.n, vW, h, 0.8 * (1.0 - smooth(4.0, 14.0, dist)) + 0.25);
  s.ao = 1.0 - 0.4 * split;
`;

// ---------------------------------------------------------------- tar / zinc lid
const lidFrag = /* glsl */`
  vec2 uv = vUv;
  float n1 = tex(uv * 0.15).r;
  float n2 = tex(uv * 0.6).g;
  vec3 col = mix(c_tar, c_zinc, c_zincMix);
  col *= 0.7 + 0.5 * n1 + 0.15 * n2;
  // moss and lichen on the lid
  float moss = smooth(0.55, 0.72, tex(uv * 0.08 + 3.0).r);
  float lich = smooth(0.6, 0.75, tex(uv * 0.2 + 7.0).g);
  col = mix(col, c_moss, moss * 0.85);
  col = mix(col, c_lichen, lich * 0.5 * (1.0 - moss));
  s.alb = col;
  s.rough = mix(0.55, 0.9, moss);
  s.n = bump(s.n, vW, n1 * 0.6 + n2 * 0.3 + moss * 0.8, 1.2);
  s.ao = 0.8 + 0.2 * n2;
`;

// ---------------------------------------------------------------- ground / stand
const standFrag = /* glsl */`
  vec2 uv = vUv;
  float fib = tex(vec2(uv.x * 0.1, uv.y * 1.2)).r;
  vec3 col = c_silvered * (0.7 + 0.4 * fib);
  // grass stain at the foot
  float foot = smooth(6.0, 0.0, vW.y);
  float stain = smooth(0.4, 0.7, tex(uv * 0.3).g);
  col = mix(col, c_moss * 0.7, foot * stain * 0.8);
  s.alb = col;
  s.rough = 0.85;
  s.n = bump(s.n, vW, fib, 0.6);
`;

// ---------------------------------------------------------------- stone
const stoneFrag = /* glsl */`
  vec2 uv = vUv;
  float n1 = tex(uv * 0.4).r;
  float n2 = tex(uv * 1.3).g;
  vec3 col = c_stone * (0.7 + 0.5 * n1 + 0.2 * n2);
  float lich = smooth(0.58, 0.75, tex(uv * 0.25 + 5.0).g);
  col = mix(col, c_lichen, lich * 0.6);
  s.alb = col;
  s.rough = 0.9;
  s.n = bump(s.n, vW, n1 * 0.7 + n2 * 0.4, 1.4);
`;

// ---------------------------------------------------------------- emitters
// The crack in the ceiling and the slivers at the seam: pure emission.
const emitFrag = /* glsl */`
  s.alb = vec3(0.0);
  s.emit = c_emit;
  s.a = 1.0;
`;

// ---------------------------------------------------------------- builder
export async function buildHive(ctx) {
  const { breathe } = ctx;
  const group = new THREE.Group();
  group.name = 'hive';
  const over = new THREE.Group();
  over.name = 'hive-over';

  // Shared uniform blocks for the material constants (linear albedos).
  const C = {
    c_silvered: { value: new THREE.Vector3(...WOOD.silvered) },
    c_paint: { value: new THREE.Vector3(...WOOD.paint) },
    c_paintCream: { value: new THREE.Vector3(...WOOD.paintCream) },
    c_inner: { value: new THREE.Vector3(...WOOD.inner) },
    c_innerDark: { value: new THREE.Vector3(...WOOD.innerDark) },
    c_propolis: { value: new THREE.Vector3(...WOOD.propolis) },
    c_tar: { value: new THREE.Vector3(...WOOD.tar) },
    c_zinc: { value: new THREE.Vector3(...WOOD.zinc) },
    c_zincMix: { value: 0.0 },
    c_moss: { value: new THREE.Vector3(...WOOD.moss) },
    c_lichen: { value: new THREE.Vector3(...WOOD.lichen) },
    c_stone: { value: new THREE.Vector3(...WOOD.stone) },
    c_emit: { value: new THREE.Vector3(6, 4, 1.8) },
  };

  const woodMat = lit({
    uniforms: { ...C },
    vertHead: woodVertHead, vert: woodVert,
    fragHead: woodFragHead, frag: woodFrag,
    side: THREE.FrontSide,
  });
  const innerMat = lit({
    uniforms: { ...C },
    vertHead: woodVertHead, vert: woodVert,
    fragHead: woodFragHead, frag: innerFrag,
    side: THREE.FrontSide,
  });
  const boardMat = lit({
    uniforms: { ...C },
    vertHead: woodVertHead, vert: woodVert,
    fragHead: woodFragHead, frag: boardFrag,
    side: THREE.FrontSide,
  });
  const lidMat = lit({
    uniforms: { ...C },
    vertHead: woodVertHead, vert: woodVert,
    fragHead: woodFragHead, frag: lidFrag,
    side: THREE.FrontSide,
  });
  const standMat = lit({
    uniforms: { ...C },
    vertHead: woodVertHead, vert: woodVert,
    fragHead: woodFragHead, frag: standFrag,
    side: THREE.FrontSide,
  });
  const stoneMat = lit({
    uniforms: { ...C },
    vertHead: woodVertHead, vert: woodVert,
    fragHead: woodFragHead, frag: stoneFrag,
    side: THREE.FrontSide,
  });
  const emitMat = lit({
    uniforms: { ...C },
    fragHead: woodFragHead, frag: emitFrag,
    side: THREE.DoubleSide,
  });

  // ---- collect boards -----------------------------------------------------
  // Each entry: {geo, m, tint} where tint is [r,g,b,a] with a = board seed.
  const outer = [];   // weathered outside wood
  const inner = [];   // inside wood
  const boards = [];  // landing board
  const lids = [];    // tar/zinc
  const stands = [];  // stand legs
  const stones = [];  // lid stones
  const emits = [];   // crack + slivers

  const H = HIVE;
  const x0 = H.x0, x1 = H.x1, y0 = H.y0, y1 = H.y1, z0 = H.z0, z1 = H.z1;
  const wall = 2;
  const floorY = 40, ceilY = 90;
  const seamY = 65;
  const slot = { x0: -10, x1: 10, y0: 40, y1: 43.2 };

  // Helper: push a board with a per-board seed in the alpha channel.
  let seedCounter = 1;
  const push = (list, cx, cy, cz, len, wid, thk, along, col, ry = 0) => {
    const g = boardGeo(len, wid, thk, Math.max(4, Math.round(len / 3)));
    const m = new THREE.Matrix4();
    if (along === 'x') { m.makeRotationY(ry); m.setPosition(cx, cy, cz); }
    else { m.makeRotationY(Math.PI / 2 + ry); m.setPosition(cx, cy, cz); }
    const seed = (seedCounter++ * 0.6180339887) % 1;
    // bake the seed into the colour alpha of every vertex
    const c = g.attributes.color;
    for (let i = 0; i < c.count; i++) c.setW(i, seed);
    c.needsUpdate = true;
    list.push({ geo: g, m, tint: col });
  };

  // ---- outer walls: horizontal boards ------------------------------------
  // Front wall (z = z0, faces -z) is built around the slot.
  // Board course height ~3.2 cm, from y0 to y1.
  const course = 3.2;
  const frontZ = z0 + wall / 2;
  for (let y = y0 + course / 2; y < y1; y += course) {
    const yb = y - course / 2, yt = y + course / 2;
    // does this course intersect the slot?
    const hitsSlot = yt > slot.y0 && yb < slot.y1;
    if (!hitsSlot) {
      push(outer, 0, y, frontZ, x1 - x0, wall, course, 'x', WOOD.silvered);
    } else {
      // left and right of the slot
      const lx0 = x0, lx1 = slot.x0, rx0 = slot.x1, rx1 = x1;
      if (lx1 > lx0) push(outer, (lx0 + lx1) / 2, y, frontZ, lx1 - lx0, wall, course, 'x', WOOD.silvered);
      if (rx1 > rx0) push(outer, (rx0 + rx1) / 2, y, frontZ, rx1 - rx0, wall, course, 'x', WOOD.silvered);
      // above the slot up to the top of the course
      if (yt > slot.y1) {
        const h = yt - slot.y1;
        push(outer, 0, slot.y1 + h / 2, frontZ, slot.x1 - slot.x0, wall, h, 'x', WOOD.silvered);
      }
    }
  }
  // Back wall (z = z1, faces +z)
  for (let y = y0 + course / 2; y < y1; y += course) {
    push(outer, 0, y, z1 - wall / 2, x1 - x0, wall, course, 'x', WOOD.silvered);
  }
  // Side walls (x = x0 and x = x1), boards run along z
  for (let y = y0 + course / 2; y < y1; y += course) {
    push(outer, x0 + wall / 2, y, 0, z1 - z0, wall, course, 'z', WOOD.silvered);
    push(outer, x1 - wall / 2, y, 0, z1 - z0, wall, course, 'z', WOOD.silvered);
  }
  // Rebated corners: a thin vertical trim board at each corner, slightly proud.
  for (const cx of [x0 + 0.4, x1 - 0.4]) {
    for (const cz of [z0 + 0.4, z1 - 0.4]) {
      push(outer, cx, (y0 + y1) / 2, cz, y1 - y0, 1.2, 1.2, 'z', WOOD.silvered);
    }
  }
  // Seam trim at y=65: a slightly proud horizontal band around the box.
  for (const [cx, cz, len, along] of [
    [0, z0 - 0.15, x1 - x0 + 0.6, 'x'],
    [0, z1 + 0.15, x1 - x0 + 0.6, 'x'],
    [x0 - 0.15, 0, z1 - z0 + 0.6, 'z'],
    [x1 + 0.15, 0, z1 - z0 + 0.6, 'z'],
  ]) {
    push(outer, cx, seamY, cz, len, 0.9, 1.1, along, WOOD.silvered);
  }

  // ---- inside surfaces ----------------------------------------------------
  // Floor: a single board slab, uv in cm.
  push(inner, 0, floorY - 0.5, 0, x1 - x0 - 2 * wall, z1 - z0 - 2 * wall, 1.0, 'x', WOOD.inner);
  // Ceiling: two pieces leaving the crack x -.25..0.25, z -12..20.
  const cz0 = -12, cz1 = 20, cx0 = -0.25, cx1 = 0.25;
  // left of crack
  push(inner, (x0 + wall + cx0) / 2, ceilY + 0.5, 0, cx0 - (x0 + wall), z1 - z0 - 2 * wall, 1.0, 'x', WOOD.inner);
  // right of crack
  push(inner, (cx1 + x1 - wall) / 2, ceilY + 0.5, 0, (x1 - wall) - cx1, z1 - z0 - 2 * wall, 1.0, 'x', WOOD.inner);
  // front of crack (z < cz0)
  push(inner, 0, ceilY + 0.5, (z0 + wall + cz0) / 2, cx1 - cx0, cz0 - (z0 + wall), 1.0, 'x', WOOD.inner);
  // back of crack (z > cz1)
  push(inner, 0, ceilY + 0.5, (cz1 + z1 - wall) / 2, cx1 - cx0, (z1 - wall) - cz1, 1.0, 'x', WOOD.inner);
  // Inside faces of the walls: thin boards just inside the outer ones.
  for (let y = y0 + course / 2; y < y1; y += course) {
    // front inside, around the slot
    const yb = y - course / 2, yt = y + course / 2;
    const hitsSlot = yt > slot.y0 && yb < slot.y1;
    const iz = z0 + wall + 0.05;
    if (!hitsSlot) {
      push(inner, 0, y, iz, x1 - x0 - 2 * wall, 0.1, course, 'x', WOOD.inner);
    } else {
      const lx0 = x0 + wall, lx1 = slot.x0, rx0 = slot.x1, rx1 = x1 - wall;
      if (lx1 > lx0) push(inner, (lx0 + lx1) / 2, y, iz, lx1 - lx0, 0.1, course, 'x', WOOD.inner);
      if (rx1 > rx0) push(inner, (rx0 + rx1) / 2, y, iz, rx1 - rx0, 0.1, course, 'x', WOOD.inner);
      if (yt > slot.y1) {
        const h = yt - slot.y1;
        push(inner, 0, slot.y1 + h / 2, iz, slot.x1 - slot.x0, 0.1, h, 'x', WOOD.inner);
      }
    }
    // back inside
    push(inner, 0, y, z1 - wall - 0.05, x1 - x0 - 2 * wall, 0.1, course, 'x', WOOD.inner);
    // sides inside
    push(inner, x0 + wall + 0.05, y, 0, z1 - z0 - 2 * wall, 0.1, course, 'z', WOOD.inner);
    push(inner, x1 - wall - 0.05, y, 0, z1 - z0 - 2 * wall, 0.1, course, 'z', WOOD.inner);
  }

  // ---- landing board ------------------------------------------------------
  // x -13..13, z -40..-27, top at y=40.  A displaced fine grid for the relief.
  {
    const g = new Geo();
    const nx = 60, nz = 40;
    const bx0 = -13, bx1 = 13, bz0 = -40, bz1 = -27;
    const top = 40, thk = 1.6;
    // top surface with relief
    const base = g.p.length / 3;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = lerp(bx0, bx1, i / nx);
        const z = lerp(bz0, bz1, j / nz);
        // relief: raised grain + splits, ±0.03 cm
        const r = Math.sin(x * 2.1 + z * 0.7) * 0.012 + Math.sin(x * 5.3 - z * 1.9) * 0.008;
        const split = Math.max(0, Math.sin(z * 3.1 + x * 0.4)) * 0.015;
        const y = top + r - split;
        g.vert([x, y, z], [0, 1, 0], [x, z], [1, 1, 1, 1]);
      }
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = base + j * (nx + 1) + i;
        const b = a + 1, c = a + nx + 1, d = c + 1;
        g.tri(a, c, b); g.tri(b, c, d);
      }
    }
    // sides and bottom (simple box sides)
    const side = (pts, n) => {
      const b0 = g.p.length / 3;
      for (const p of pts) g.vert(p, n, [p[0], p[2]], [1, 1, 1, 1]);
      g.tri(b0, b0 + 1, b0 + 2); g.tri(b0 + 1, b0 + 3, b0 + 2);
    };
    const yb = top - thk;
    side([[bx0, top, bz0], [bx0, top, bz1], [bx0, yb, bz0], [bx0, yb, bz1]], [-1, 0, 0]);
    side([[bx1, top, bz1], [bx1, top, bz0], [bx1, yb, bz1], [bx1, yb, bz0]], [1, 0, 0]);
    side([[bx1, top, bz0], [bx0, top, bz0], [bx1, yb, bz0], [bx0, yb, bz0]], [0, 0, -1]);
    side([[bx0, top, bz1], [bx1, top, bz1], [bx0, yb, bz1], [bx1, yb, bz1]], [0, 0, 1]);
    side([[bx0, yb, bz1], [bx1, yb, bz1], [bx0, yb, bz0], [bx1, yb, bz0]], [0, -1, 0]);
    const geo = g.build();
    const c = geo.attributes.color;
    for (let i = 0; i < c.count; i++) c.setW(i, 0.37);
    c.needsUpdate = true;
    boards.push({ geo, m: new THREE.Matrix4(), tint: WOOD.silvered });
  }

  // ---- lid ----------------------------------------------------------------
  // Slightly overhanging flat lid with a tarred/zinc sheet edge, y 92..94.
  {
    // main lid slab
    push(lids, 0, 93, 0, x1 - x0 + 3, z1 - z0 + 3, 2.0, 'x', WOOD.tar);
    // zinc sheet edge: a thin band around the top
    push(lids, 0, 94.1, 0, x1 - x0 + 3.2, z1 - z0 + 3.2, 0.25, 'x', WOOD.zinc);
    // pitched cap: two sloped boards
    const slope = 0.12;
    push(lids, 0, 94.6, -(z1 - z0) / 4, x1 - x0 + 3.4, (z1 - z0) / 2 + 1.8, 0.5, 'x', WOOD.tar, 0);
    // (kept flat-ish: a rustic old box, not a steep roof)
  }
  // Two stones on the lid.
  for (const [sx, sz, sr] of [[-8, -6, 2.2], [7, 9, 1.7]]) {
    const g = new Geo();
    g.ellipsoid(0, 0, 0, sr, sr * 0.55, sr * 0.8, 14, 9, WOOD.stone);
    const geo = g.build();
    const m = new THREE.Matrix4().makeTranslation(sx, 94.6 + sr * 0.35, sz);
    stones.push({ geo, m, tint: WOOD.stone });
  }

  // ---- stand --------------------------------------------------------------
  // Four legs with cross rails, down to the ground.
  const legR = 1.1;
  const legTop = y0, legBot = 0;
  for (const [lx, lz] of [[x0 + 3, z0 + 3], [x1 - 3, z0 + 3], [x0 + 3, z1 - 3], [x1 - 3, z1 - 3]]) {
    const gy = groundY(lx, lz);
    const h = legTop - gy;
    push(stands, lx, gy + h / 2, lz, h, legR * 2, legR * 2, 'z', WOOD.silvered);
  }
  // cross rails (two directions, two heights)
  for (const ry of [legBot + 6, legBot + 18]) {
    push(stands, 0, ry, z0 + 3, x1 - x0 - 6, 1.4, 1.4, 'x', WOOD.silvered);
    push(stands, 0, ry, z1 - 3, x1 - x0 - 6, 1.4, 1.4, 'x', WOOD.silvered);
    push(stands, x0 + 3, ry, 0, z1 - z0 - 6, 1.4, 1.4, 'z', WOOD.silvered);
    push(stands, x1 - 3, ry, 0, z1 - z0 - 6, 1.4, 1.4, 'z', WOOD.silvered);
  }

  // ---- emitters -----------------------------------------------------------
  // Ceiling crack: a narrow slit x -.25..0.25, z -12..20 at y=90.
  {
    const g = new Geo();
    const y = ceilY + 0.02;
    const quad = (x0, x1, z0, z1) => {
      const b = g.p.length / 3;
      g.vert([x0, y, z0], [0, -1, 0], [x0, z0], [1, 1, 1, 1]);
      g.vert([x1, y, z0], [0, -1, 0], [x1, z0], [1, 1, 1, 1]);
      g.vert([x0, y, z1], [0, -1, 0], [x0, z1], [1, 1, 1, 1]);
      g.vert([x1, y, z1], [0, -1, 0], [x1, z1], [1, 1, 1, 1]);
      g.tri(b, b + 2, b + 1); g.tri(b + 1, b + 2, b + 3);
    };
    quad(-0.25, 0.25, -12, 20);
    const geo = g.build();
    const c = geo.attributes.color;
    for (let i = 0; i < c.count; i++) c.setXYZ(i, 6, 4, 1.8);
    c.needsUpdate = true;
    emits.push({ geo, m: new THREE.Matrix4() });
  }
  // Slivers of light at the seam y=65 on the front wall.
  {
    const g = new Geo();
    const z = z0 + wall + 0.12;
    const spots = [[-14, 1.6], [-4, 1.1], [6, 1.9], [15, 1.2]];
    for (const [sx, sw] of spots) {
      const b = g.p.length / 3;
      const h = 0.18;
      g.vert([sx - sw, seamY - h, z], [0, 0, -1], [sx - sw, seamY], [3, 2, 0.9, 1]);
      g.vert([sx + sw, seamY - h, z], [0, 0, -1], [sx + sw, seamY], [3, 2, 0.9, 1]);
      g.vert([sx - sw, seamY + h, z], [0, 0, -1], [sx - sw, seamY], [3, 2, 0.9, 1]);
      g.vert([sx + sw, seamY + h, z], [0, 0, -1], [sx + sw, seamY], [3, 2, 0.9, 1]);
      g.tri(b, b + 1, b + 2); g.tri(b + 1, b + 3, b + 2);
    }
    const geo = g.build();
    emits.push({ geo, m: new THREE.Matrix4() });
  }

  // ---- nails and screws ---------------------------------------------------
  // Small dark discs with rust bleeding, on the front and side boards.
  {
    const g = new Geo();
    const r = 0.16;
    const nail = (x, y, z, nx, ny, nz) => {
      const b = g.p.length / 3;
      const tx = ny !== 0 ? 1 : 0, tz = nx !== 0 ? 1 : 0;
      // a small octagon
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        const px = x + Math.cos(a) * r * (nx === 0 ? 1 : 0) + Math.sin(a) * r * (nz === 0 ? 1 : 0);
        const pz = z + Math.cos(a) * r * (nz === 0 ? 1 : 0) + Math.sin(a) * r * (nx === 0 ? 1 : 0);
        g.vert([px, y, pz], [nx, ny, nz], [px, pz], [1, 1, 1, 1]);
      }
      for (let i = 0; i < 8; i++) g.tri(b, b + i, b + ((i + 1) % 8));
    };
    const r2 = rng(77);
    for (let i = 0; i < 90; i++) {
      const y = y0 + 1 + r2() * (y1 - y0 - 2);
      const side = r2();
      if (side < 0.4) nail(lerp(x0 + 2, x1 - 2, r2()), y, z0 - 0.02, 0, 0, -1);
      else if (side < 0.7) nail(x0 - 0.02, y, lerp(z0 + 2, z1 - 2, r2()), -1, 0, 0);
      else nail(x1 + 0.02, y, lerp(z0 + 2, z1 - 2, r2()), 1, 0, 0);
    }
    const geo = g.build();
    const c = geo.attributes.color;
    for (let i = 0; i < c.count; i++) c.setXYZ(i, WOOD.nail[0], WOOD.nail[1], WOOD.nail[2]);
    c.needsUpdate = true;
    outer.push({ geo, m: new THREE.Matrix4(), tint: WOOD.nail });
  }

  // ---- moss tufts and lichen patches --------------------------------------
  // Small bumpy geometry on the lid and the foot of the stand.
  {
    const g = new Geo();
    const r2 = rng(123);
    for (let i = 0; i < 70; i++) {
      const onLid = i < 45;
      const x = onLid ? lerp(x0 - 1, x1 + 1, r2()) : lerp(x0 + 2, x1 - 2, r2());
      const z = onLid ? lerp(z0 - 1, z1 + 1, r2()) : (r2() < 0.5 ? z0 + 2 : z1 - 2);
      const y = onLid ? 94.2 : groundY(x, z) + 0.3;
      const s = 0.3 + r2() * 0.7;
      g.ellipsoid(x, y, z, s, s * 0.4, s, 7, 5, r2() < 0.6 ? WOOD.moss : WOOD.lichen);
    }
    const geo = g.build();
    const c = geo.attributes.color;
    for (let i = 0; i < c.count; i++) {
      const m = c.getX(i) > 0.2 ? WOOD.lichen : WOOD.moss;
      c.setXYZ(i, m[0], m[1], m[2]);
    }
    c.needsUpdate = true;
    outer.push({ geo, m: new THREE.Matrix4(), tint: WOOD.moss });
  }

  // ---- wax flakes, pollen pellets, dead leaf bits on the floor ------------
  // ~250 small instances.
  {
    const g = new Geo();
    // a small irregular flake
    g.ellipsoid(0, 0, 0, 0.16, 0.05, 0.13, 6, 4, WOOD.wax);
    const geo = g.build();
    const items = [];
    const r2 = rng(4242);
    for (let i = 0; i < 250; i++) {
      const x = lerp(x0 + wall + 0.5, x1 - wall - 0.5, r2());
      const z = lerp(z0 + wall + 0.5, z1 - wall - 0.5, r2());
      const s = 0.5 + r2() * 1.3;
      const m = new THREE.Matrix4()
        .makeRotationY(r2() * TAU)
        .scale(new THREE.Vector3(s, s, s))
        .setPosition(x, floorY + 0.05, z);
      const kind = r2();
      const col = kind < 0.6 ? WOOD.wax : kind < 0.85 ? WOOD.pollen : [0.10, 0.07, 0.03];
      items.push({ m, seed: [r2(), r2(), r2(), r2()], tint: col });
    }
    // bake tint into a per-instance colour via aSeed?  aSeed is vec4; we use
    // the material's own albedo and vary with aSeed.x.  Simpler: three meshes.
    const byKind = [[], [], []];
    for (const it of items) byKind[it.tint === WOOD.wax ? 0 : it.tint === WOOD.pollen ? 1 : 2].push(it);
    const cols = [WOOD.wax, WOOD.pollen, [0.10, 0.07, 0.03]];
    for (let k = 0; k < 3; k++) {
      if (!byKind[k].length) continue;
      const mat = lit({
        uniforms: { uCol: { value: new THREE.Vector3(...cols[k]) } },
        fragHead: 'uniform vec3 uCol;',
        frag: `s.alb = uCol; s.rough = 0.7; s.n = bump(s.n, vW, tex(vUv * 8.0).r, 0.4);`,
      });
      const mesh = instances(geo, mat, byKind[k].map(it => ({ m: it.m, seed: it.seed })));
      group.add(mesh);
    }
  }

  // ---- merge and add ------------------------------------------------------
  const addMerged = (list, mat, shadow) => {
    if (!list.length) return;
    const merged = new Geo();
    for (const it of list) {
      const m = it.m;
      const g = it.geo;
      const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, c = g.attributes.color;
      const base = merged.p.length / 3;
      const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m);
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m);
        const nn = new THREE.Vector3().fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
        merged.vert([v.x, v.y, v.z], [nn.x, nn.y, nn.z],
          [uv.getX(i), uv.getY(i)],
          [c.getX(i), c.getY(i), c.getZ(i), c.getW(i)]);
      }
      const idx = g.index;
      for (let i = 0; i < idx.count; i++) merged.i.push(base + idx.getX(i));
    }
    const mesh = new THREE.Mesh(merged.build(), mat);
    mesh.frustumCulled = false;
    if (shadow) casts(mesh);
    group.add(mesh);
  };

  addMerged(outer, woodMat, true);
  addMerged(inner, innerMat, false);
  addMerged(boards, boardMat, true);
  addMerged(lids, lidMat, true);
  addMerged(stands, standMat, true);
  addMerged(stones, stoneMat, true);
  addMerged(emits, emitMat, false);

  // ---- culler -------------------------------------------------------------
  // The hive is one solid object; a simple frustum check per mesh is enough.
  const cull = (camera) => {
    // nothing to do: three meshes, all always relevant when the hive is in view
  };

  await breathe();
  return { group, over, from: -1, to: 9.6, cull, fixed: true };
}

