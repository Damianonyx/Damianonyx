import * as THREE from 'three';
import { clamp, lerp, smooth, pulse, rng, noise1, TAU, DEG } from './util.js';
import { SF, discHeight, sfPoint, groundY } from './layout.js';
import { Geo, at, V, instances, Culler } from './geo.js';
import { U, lit, casts } from './shared.js';

// ---------------------------------------------------------------------------
// Sunflower hero. Everything is built once at load in the disc frame (u along
// SF.right, v along SF.up, h along SF.n) and baked into world space, so the
// head never moves: the crawl from 21.6 to 25.9 stays glued. Only leaves and
// petal tips move, and only in the vertex shader.
// ---------------------------------------------------------------------------

const GA = Math.PI * (3 - Math.sqrt(5));        // golden angle
const N_FLORET = 1150;
const N_PETAL = 42;
const N_DEW = 150;
const N_POLLEN = 9000;
const N_LOOSE = 700;
const N_BRACT = 30;
const N_ROW = 10;                              // bracts per row
const RIM = 7.5;
const CRAWLPATH = [[-1, -3.7], [-0.62, -2.9], [-0.2, -2.1], [0.2, -1.25]];
const DRINK = [0.2, -0.62];                    // the floret the bee drinks from
const HERO_R = 4.5, NEAR_R = 14;

// --- small helpers ---------------------------------------------------------

function frameAt(u, v) {
  // dome normal at disc coordinate (u,v): gradient of discHeight
  const r = Math.hypot(u, v);
  const e = 0.02;
  const h = discHeight(r);
  const du = r > 1e-4 ? (discHeight(Math.hypot(u + e, v)) - discHeight(Math.hypot(u - e, v))) / (2 * e) : 0;
  const dv = r > 1e-4 ? (discHeight(Math.hypot(u, v + e)) - discHeight(Math.hypot(u, v - e))) / (2 * e) : 0;
  const n = V(-du, -dv, 1).normalize();
  return { h, n };
}

function toWorld(u, v, h, out) {
  // disc frame -> world; h is measured above the dome surface at (u,v)
  const p = sfPoint(u, v, 0);
  const { h: dh, n } = frameAt(u, v);
  out.copy(p).addScaledVector(n, dh + h);
  return out;
}

function dirWorld(u, v, du, dv, dh) {
  // local disc direction (du,dv,dh) -> world direction
  const p0 = sfPoint(0, 0, 0);
  const pu = sfPoint(1, 0, 0).sub(p0);
  const pv = sfPoint(0, 1, 0).sub(p0);
  const pn = sfPoint(0, 0, 1).sub(p0);
  return V(0, 0, 0).addScaledVector(pu, du).addScaledVector(pv, dv).addScaledVector(pn, dh).normalize();
}

function crawlDist(u, v) {
  let best = 1e9;
  for (let i = 0; i < CRAWLPATH.length - 1; i++) {
    const a = CRAWLPATH[i], b = CRAWLPATH[i + 1];
    const abx = b[0] - a[0], aby = b[1] - a[1];
    const t = clamp(((u - a[0]) * abx + (v - a[1]) * aby) / (abx * abx + aby * aby));
    const dx = u - (a[0] + abx * t), dy = v - (a[1] + aby * t);
    best = Math.min(best, Math.hypot(dx, dy));
  }
  return best;
}

// --- floret geometry -------------------------------------------------------

// One floret in local space: +y is the dome normal, base at y=0.
// stage 0 = bud, 1 = open, 2 = older. lod 0 hero, 1 near, 2 far.
function floretGeometry(stage, lod, r) {
  const g = new Geo();
  const seg = lod === 0 ? 10 : lod === 1 ? 6 : 4;
  const rings = lod === 0 ? 7 : lod === 1 ? 4 : 2;
  const size = lerp(0.28, 0.40, clamp((r - 0.9) / 6.6));   // across, cm
  const rad = size * 0.5;
  const open = stage >= 1;
  const old = stage >= 2;

  // corolla tube: from depth -1.0 up to the dome, widening into a bell
  const tubeTop = open ? 0.02 : -0.05;
  const tubeBot = open ? -1.0 : -0.55;
  const bellR = open ? rad * (old ? 1.25 : 1.0) : rad * 0.8;
  const baseR = rad * 0.45;
  const corolla = old ? [0.62, 0.24, 0.03] : [0.86, 0.46, 0.05];
  const corollaTip = old ? [0.55, 0.20, 0.04] : [0.95, 0.62, 0.08];
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    const y = lerp(tubeBot, tubeTop, t);
    const rr = lerp(baseR, bellR, Math.pow(t, 0.7));
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU;
      const px = Math.cos(a) * rr, pz = Math.sin(a) * rr;
      const n = V(px, 0.3, pz).normalize();
      const c = corolla.map((v, k) => lerp(v, corollaTip[k], t * t));
      g.vert([px, y, pz], n.toArray(), i / seg, t, c);
    }
  }
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < seg; i++) {
      const a = j * seg + i, b = j * seg + (i + 1) % seg;
      const c = a + seg, d = b + seg;
      g.tri(a, c, d); g.tri(a, d, b);
    }

  if (!open) {
    // closed five-sided pointed bud
    const budSeg = lod === 2 ? 5 : 5;
    const bh = 0.34 * (size / 0.34);
    for (let j = 0; j <= 2; j++) {
      const t = j / 2;
      const rr = rad * 0.95 * (1 - t * t);
      const y = -0.05 + t * bh;
      for (let i = 0; i < budSeg; i++) {
        const a = (i / budSeg) * TAU;
        const px = Math.cos(a) * rr, pz = Math.sin(a) * rr;
        g.vert([px, y, pz], [px * 0.5, 1, pz * 0.5], i / budSeg, t,
          lerp(0.30, 0.55, t), lerp(0.42, 0.55, t), lerp(0.06, 0.10, t));
      }
    }
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < budSeg; i++) {
        const a = j * budSeg + i, b = j * budSeg + (i + 1) % budSeg;
        g.tri(a, a + budSeg, b + budSeg); g.tri(a, b + budSeg, b);
      }
    return g;
  }

  // five pointed, recurved lobes with thickness (hero only)
  const lobeLen = open ? rad * (old ? 1.5 : 1.35) : 0;
  const lobeW = rad * 0.42;
  const lobeTh = lod === 0 ? 0.012 : 0.02;
  const lobeSeg = lod === 0 ? 4 : 2;
  for (let L = 0; L < 5; L++) {
    const a = (L / 5) * TAU + 0.3;
    const ca = Math.cos(a), sa = Math.sin(a);
    // lobe as a thin tapered strip curving outward and back
    const base = g.p.length / 3;
    for (let j = 0; j <= lobeSeg; j++) {
      const t = j / lobeSeg;
      const along = lobeLen * t;
      const up = 0.06 + Math.sin(t * 2.2) * 0.10 - t * t * 0.16;  // recurve
      const w = lobeW * (1 - t * 0.85);
      for (let s = -1; s <= 1; s += 2) {
        const px = ca * along - sa * w * s;
        const pz = sa * along + ca * w * s;
        const py = up + (s > 0 ? lobeTh : -lobeTh);
        const n = V(ca * 0.4, 1, sa * 0.4).normalize();
        const c = old ? [0.58, 0.22, 0.04] : [0.92, 0.58, 0.06];
        g.vert([px, py, pz], n.toArray(), t, (s + 1) / 2, c);
      }
    }
    for (let j = 0; j < lobeSeg; j++) {
      const a0 = base + j * 2, b0 = a0 + 1, c0 = a0 + 2, d0 = a0 + 3;
      g.tri(a0, c0, d0); g.tri(a0, d0, b0);
      g.tri(b0, d0, c0); g.tri(b0, c0, a0);
    }
  }

  // dark purple-brown anther tube standing up out of the bell
  const antherH = 0.22 + 0.13 * ((r * 7.3) % 1);
  const antherR = rad * 0.16;
  const aSeg = lod === 0 ? 8 : 5;
  const aRings = lod === 0 ? 3 : 2;
  const aBase = g.p.length / 3;
  for (let j = 0; j <= aRings; j++) {
    const t = j / aRings;
    const y = 0.0 + t * antherH;
    const rr = antherR * (1 - t * 0.25);
    for (let i = 0; i < aSeg; i++) {
      const a = (i / aSeg) * TAU;
      const px = Math.cos(a) * rr, pz = Math.sin(a) * rr;
      // ridges: five lobes around the tube
      const ridge = 1 + 0.25 * Math.cos(a * 5);
      g.vert([px * ridge, y, pz * ridge], [px, 0.4, pz], i / aSeg, t,
        lerp(0.10, 0.16, t), lerp(0.05, 0.09, t), lerp(0.03, 0.05, t));
    }
  }
  for (let j = 0; j < aRings; j++)
    for (let i = 0; i < aSeg; i++) {
      const a = aBase + j * aSeg + i, b = aBase + j * aSeg + (i + 1) % aSeg;
      g.tri(a, a + aSeg, b + aSeg); g.tri(a, b + aSeg, b);
    }
  // pollen crowning the anther tip
  const tipY = antherH;
  const pSeg = lod === 0 ? 8 : 5;
  const pBase = g.p.length / 3;
  for (let i = 0; i < pSeg; i++) {
    const a = (i / pSeg) * TAU;
    const rr = antherR * 1.15;
    g.vert([Math.cos(a) * rr, tipY + 0.02, Math.sin(a) * rr], [0, 1, 0], i / pSeg, 1, 0.80, 0.47, 0.06);
  }
  g.vert([0, tipY + 0.05, 0], [0, 1, 0], 0.5, 1, 0.88, 0.55, 0.10);
  const apex = g.p.length / 3 - 1;
  for (let i = 0; i < pSeg; i++)
    g.tri(pBase + i, pBase + (i + 1) % pSeg, apex);

  // older florets: style with two curled-back stigma branches
  if (old) {
    const stigH = 0.30 + 0.10 * ((r * 3.1) % 1);
    const sSeg = lod === 0 ? 6 : 4;
    const sRings = lod === 0 ? 4 : 2;
    const sBase = g.p.length / 3;
    for (let j = 0; j <= sRings; j++) {
      const t = j / sRings;
      const y = 0.02 + t * stigH;
      const bend = t * t * 0.10;
      const rr = rad * 0.07 * (1 - t * 0.3);
      for (let i = 0; i < sSeg; i++) {
        const a = (i / sSeg) * TAU;
        g.vert([Math.cos(a) * rr + bend, y, Math.sin(a) * rr], [0, 1, 0], i / sSeg, t, 0.78, 0.50, 0.10);
      }
    }
    for (let j = 0; j < sRings; j++)
      for (let i = 0; i < sSeg; i++) {
        const a = sBase + j * sSeg + i, b = sBase + j * sSeg + (i + 1) % sSeg;
        g.tri(a, a + sSeg, b + sSeg); g.tri(a, b + sSeg, b);
      }
    // two curled stigma branches
    for (let B = 0; B < 2; B++) {
      const a = (B / 2) * TAU + 0.7;
      const ca = Math.cos(a), sa = Math.sin(a);
      const bSeg = lod === 0 ? 4 : 2;
      const bBase = g.p.length / 3;
      for (let j = 0; j <= bSeg; j++) {
        const t = j / bSeg;
        const along = 0.12 * t;
        const curl = Math.sin(t * 2.6) * 0.06;
        const y = 0.02 + stigH + curl - t * t * 0.05;
        const w = 0.018 * (1 - t * 0.6);
        for (let s = -1; s <= 1; s += 2) {
          const px = ca * (0.10 + along) - sa * w * s;
          const pz = sa * (0.10 + along) + ca * w * s;
          g.vert([px, y, pz], [ca, 0.6, sa], t, (s + 1) / 2, 0.85, 0.58, 0.12);
        }
      }
      for (let j = 0; j < bSeg; j++) {
        const a0 = bBase + j * 2, b0 = a0 + 1, c0 = a0 + 2, d0 = a0 + 3;
        g.tri(a0, c0, d0); g.tri(a0, d0, b0);
      }
    }
  }
  return g;
}

// --- ray petal -------------------------------------------------------------

function petalGeometry(seed, layer) {
  const r = rng(seed);
  const g = new Geo();
  const len = r.range(7.0, 9.5);
  const wid = r.range(2.0, 2.6);
  const segL = 24, segW = 7;
  const pleats = 6 + Math.floor(r.range(0, 3));
  const twist = r.range(-0.35, 0.35);
  const bend = r.range(0.15, 0.55);          // forward curl towards SF.n
  const curlEdge = r.range(0.1, 0.35);
  const notch = r.range(0.0, 0.12);
  const nibbled = r() < 0.18 ? Math.floor(r.range(2, 5)) : -1;
  const nibU = r.range(0.3, 0.8);
  const base = [0.70, 0.26, 0.01], tip = [0.80, 0.42, 0.015];
  for (let j = 0; j <= segL; j++) {
    const t = j / segL;
    // width profile: narrow at base, widest at 40%, pointed notched tip
    let w = wid * Math.sin(Math.pow(t, 0.65) * Math.PI) * (1 - t * 0.15);
    w = Math.max(w, 0.02);
    const along = len * t;
    const up = Math.sin(t * 1.4) * bend * 0.6 - t * t * bend * 0.25;
    for (let i = 0; i <= segW; i++) {
      const s = (i / segW) * 2 - 1;
      const px = s * w * 0.5;
      // pleats: lengthwise grooves
      const pleat = Math.cos(s * pleats * Math.PI) * 0.035 * (0.3 + t);
      const py = up + pleat + Math.abs(s) * curlEdge * t * 0.3;
      // twist around the length axis
      const tw = twist * t;
      const rx = px * Math.cos(tw) - py * Math.sin(tw);
      const ry = px * Math.sin(tw) + py * Math.cos(tw);
      // notched tip
      let tt = t;
      if (t > 0.9 && Math.abs(s) < 0.25) tt = t - notch * (1 - Math.abs(s) / 0.25);
      const c = base.map((v, k) => lerp(v, tip[k], Math.pow(tt, 0.7)));
      // cell-like sparkle variation
      const sp = 0.92 + 0.16 * noise1(i * 3.7 + j * 1.3, seed);
      let alpha = 1;
      if (nibbled >= 0 && Math.abs(t - nibU) < 0.05 && s > 0.55) alpha = 0;
      g.vert([rx, ry, along], [0, 1, 0.2], i / segW, tt, [c[0] * sp, c[1] * sp, c[2] * sp, alpha]);
    }
  }
  for (let j = 0; j < segL; j++)
    for (let i = 0; i < segW; i++) {
      const a = j * (segW + 1) + i, b = a + 1, c = a + segW + 1, d = c + 1;
      g.tri(a, c, d); g.tri(a, d, b);
    }
  return g;
}

// --- bract / leaf / stem ---------------------------------------------------

function bractGeometry(seed) {
  const r = rng(seed);
  const g = new Geo();
  const len = r.range(2.2, 3.4);
  const wid = r.range(0.5, 0.8);
  const segL = 8, segW = 3;
  for (let j = 0; j <= segL; j++) {
    const t = j / segL;
    const w = wid * Math.sin(Math.pow(t, 0.6) * Math.PI);
    const along = len * t;
    const up = -t * t * 0.5;
    for (let i = 0; i <= segW; i++) {
      const s = (i / segW) * 2 - 1;
      const px = s * w * 0.5;
      const py = up + Math.abs(s) * 0.06;
      const dark = t > 0.8 ? 0.5 : 1;
      g.vert([px, py, along], [0, 1, 0.3], i / segW, t,
        0.16 * dark, 0.30 * dark, 0.05 * dark);
    }
  }
  for (let j = 0; j < segL; j++)
    for (let i = 0; i < segW; i++) {
      const a = j * (segW + 1) + i, b = a + 1, c = a + segW + 1, d = c + 1;
      g.tri(a, c, d); g.tri(a, d, b);
    }
  return g;
}

function leafGeometry(seed) {
  const r = rng(seed);
  const g = new Geo();
  const len = r.range(20, 28);
  const wid = r.range(14, 20);
  const segL = 18, segW = 8;
  const teeth = 9;
  for (let j = 0; j <= segL; j++) {
    const t = j / segL;
    // heart-shaped: wide near base, pointed tip
    let w = wid * Math.sin(Math.pow(t, 0.5) * Math.PI) * (1 - t * 0.2);
    // toothed edge
    const tooth = 1 + 0.06 * Math.cos(t * teeth * TAU);
    w *= tooth;
    const along = len * t;
    const up = Math.sin(t * 1.2) * 2.5 - t * t * 3.0;
    for (let i = 0; i <= segW; i++) {
      const s = (i / segW) * 2 - 1;
      const px = s * w * 0.5;
      // midrib and veins
      const vein = Math.exp(-Math.abs(s) * 8) * 0.25 + Math.cos(s * 6 * Math.PI) * 0.03;
      const py = up + vein;
      const c = [0.05, 0.13, 0.02];
      const v = 0.85 + 0.3 * noise1(i * 2.1 + j * 0.7, seed);
      g.vert([px, py, along], [0, 1, 0.1], i / segW, t,
        c[0] * v, c[1] * v, c[2] * v);
    }
  }
  for (let j = 0; j < segL; j++)
    for (let i = 0; i < segW; i++) {
      const a = j * (segW + 1) + i, b = a + 1, c = a + segW + 1, d = c + 1;
      g.tri(a, c, d); g.tri(a, d, b);
    }
  return g;
}

// --- shaders ---------------------------------------------------------------

const PETAL_VERT = `
float petalT = uv.y;
vec3 petalRoot = w.xyz;
float flut = sin(uTime * 2.1 + petalRoot.x * 0.7 + petalRoot.z * 0.5) * 0.10 * petalT * petalT;
w.xyz += n * flut;
w.xyz += vec3(0.0, flut * 0.4, 0.0);
`;
const PETAL_FRAG = `
float petalSpark = tex(vUv * 34.0).a;
float petalVein = tex(vec2(vUv.x * 7.0, vUv.y * 2.0)).g;
s.alb *= 0.90 + 0.20 * petalSpark;
s.alb *= 0.92 + 0.16 * petalVein;
s.n = bump(s.n, vW, petalSpark * 0.012 + petalVein * 0.02, 0.6);
s.trans = 0.85;
s.transCol = vec3(1.0, 0.72, 0.28);
s.rough = 0.42;
s.sheen = vec3(0.9, 0.6, 0.2) * 0.25;
if (vC.a < 0.5) discard;
`;
const PETAL_CUT = `
if (vC.a < 0.5) discard;
`;

const LEAF_VERT = `
float leafT = uv.y;
vec3 leafRoot = w.xyz;
w.xyz += sway(leafRoot, 0.6) * leafT;
`;
const LEAF_FRAG = `
float leafCell = tex(vUv * 26.0).g;
float leafVein = tex(vec2(vUv.x * 9.0, vUv.y * 1.5)).r;
s.alb *= 0.85 + 0.3 * leafCell;
s.n = bump(s.n, vW, leafCell * 0.02 + leafVein * 0.03, 0.5);
s.trans = 0.55;
s.transCol = vec3(0.55, 0.85, 0.30);
s.rough = 0.5;
`;

const FLORET_FRAG = `
float flGrain = tex(vUv * 40.0).a;
s.alb *= 0.92 + 0.16 * flGrain;
s.rough = 0.55;
s.sheen = vec3(0.9, 0.6, 0.2) * 0.15;
`;

const DEW_FRAG = `
s.alb = vec3(0.95, 0.98, 1.0);
s.coat = 1.0;
s.rough = 0.05;
s.spec = 1.0;
s.a = 0.92;
`;

const NECTAR_FRAG = `
s.alb = vec3(0.95, 0.80, 0.45);
s.coat = 1.0;
s.rough = 0.03;
s.spec = 1.0;
s.emit = vec3(0.05, 0.035, 0.01);
`;

const POLLEN_FRAG = `
s.alb = vec3(0.80, 0.47, 0.06) * (0.85 + 0.3 * vS.x);
s.rough = 0.6;
s.sheen = vec3(1.0, 0.7, 0.2) * 0.4;
`;

const LOOSE_FRAG = `
s.alb = vec3(0.85, 0.52, 0.08);
s.rough = 0.4;
s.sheen = vec3(1.0, 0.8, 0.3) * 0.8;
s.emit = vec3(0.02, 0.012, 0.002);
`;

const BUD_FRAG = `
s.alb *= 0.9 + 0.2 * tex(vUv * 30.0).g;
s.rough = 0.5;
`;

// --- builder ---------------------------------------------------------------

export async function buildSunflower(ctx) {
  let nectarMesh = null, nectarBase = null;
  let pollenMesh = null;
  let looseMesh = null, looseGeo = null;
  const group = new THREE.Group();
  const over = new THREE.Group();
  const breathe = ctx.breathe || (async () => {});
  const t0 = performance.now();

  // --- floret instances ----------------------------------------------------
  // Vogel spiral: r = c * sqrt(i), golden angle. c so that r=7.5 at i=N-1.
  const cSpiral = RIM / Math.sqrt(N_FLORET - 1);
  const floretLevels = [
    { items: [], geos: {} },   // hero
    { items: [], geos: {} },   // near
    { items: [], geos: {} },   // far
  ];
  const floretPos = [];        // world positions for pollen placement
  const floretInfo = [];       // {u,v,r,stage,antherTop,stigmaTop}
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = V(0, 1, 0);
  const scl = V(1, 1, 1);
  const pos = V(0, 0, 0);

  for (let i = 0; i < N_FLORET; i++) {
    const r = cSpiral * Math.sqrt(i + 0.5);
    const a = i * GA;
    const u = Math.cos(a) * r;
    const v = Math.sin(a) * r;
    let stage;
    if (r < 0.9) stage = 0;
    else if (r < 4.6) stage = 1;
    else stage = 2;
    // the drinking floret is older and wide open
    const isDrink = Math.hypot(u - DRINK[0], v - DRINK[1]) < 0.22;
    if (isDrink) stage = 2;
    const { h, n } = frameAt(u, v);
    toWorld(u, v, 0, pos);
    // orient local +y along the dome normal
    q.setFromUnitVectors(up, n);
    const sizeScale = lerp(0.28, 0.40, clamp((r - 0.9) / 6.6)) / 0.34;
    scl.set(sizeScale, sizeScale, sizeScale);
    m4.compose(pos, q, scl);
    const seed = [rng(i * 7 + 1)(), rng(i * 7 + 2)(), rng(i * 7 + 3)(), rng(i * 7 + 4)()];
    // level by distance from the crawl path
    const cd = crawlDist(u, v);
    let lvl = 2;
    if (cd < HERO_R) lvl = 0;
    else if (cd < NEAR_R) lvl = 1;
    // buds are cheap, always far geometry but small
    if (stage === 0 && lvl > 1) lvl = 2;
    const key = stage + '_' + lvl;
    if (!floretLevels[lvl].geos[key]) floretLevels[lvl].geos[key] = [];
    floretLevels[lvl].geos[key].push({ m: m4.clone(), seed });
    floretPos.push(pos.clone());
    const antherH = stage >= 1 ? 0.22 + 0.13 * ((r * 7.3) % 1) : 0;
    const stigmaH = stage >= 2 ? 0.30 + 0.10 * ((r * 3.1) % 1) : 0;
    floretInfo.push({ u, v, r, stage, antherH, stigmaH, n: n.clone(), pos: pos.clone(), isDrink });
    if (i % 200 === 0) await breathe();
  }

  // build one merged geometry per (stage,level) and instance it
  const floretMeshes = [];
  for (let lvl = 0; lvl < 3; lvl++) {
    const byKey = floretLevels[lvl].geos;
    for (const key of Object.keys(byKey)) {
      const [stageStr] = key.split('_');
      const stage = parseInt(stageStr);
      const geo = floretGeometry(stage, lvl, stage === 0 ? 0.3 : stage === 1 ? 1.5 : 5.5);
      const built = geo.build();
      const items = byKey[key];
      const mat = lit({
        side: THREE.DoubleSide,
        frag: FLORET_FRAG,
      });
      const mesh = instances(built, mat, items);
      if (lvl === 0) casts(mesh);
      group.add(mesh);
      floretMeshes.push(mesh);
    }
  }
  await breathe();

  // --- receptacle dome -----------------------------------------------------
  {
    const g = new Geo();
    const seg = 48, rings = 16;
    const R = 7.9;
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      const rr = R * t;
      const y = -1.05 * (1 - t * t) - 0.15;
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * TAU;
        const u = Math.cos(a) * rr, v = Math.sin(a) * rr;
        const p = sfPoint(u, v, 0);
        const n = V(0, 0, 1);
        const c = [0.10 + 0.04 * t, 0.14 + 0.05 * t, 0.04];
        g.vert(p.toArray(), n.toArray(), i / seg, t, c);
      }
    }
    for (let j = 0; j < rings; j++)
      for (let i = 0; i < seg; i++) {
        const a = j * seg + i, b = j * seg + (i + 1) % seg;
        g.tri(a, a + seg, b + seg); g.tri(a, b + seg, b);
      }
    const mesh = new THREE.Mesh(g.build(), lit({ side: THREE.DoubleSide }));
    casts(mesh);
    group.add(mesh);
  }

  // --- ray petals ----------------------------------------------------------
  const petalGeos = [petalGeometry(11, 0), petalGeometry(23, 1), petalGeometry(37, 2)];
  const petalItems = [[], [], []];
  const petalInfo = [];
  for (let i = 0; i < N_PETAL; i++) {
    const layer = i % 3;
    const a = (i / N_PETAL) * TAU + layer * 0.12 + rng(i * 3 + 5)() * 0.08;
    const r0 = 7.3 + rng(i * 3 + 6)() * 0.3;
    const u = Math.cos(a) * r0, v = Math.sin(a) * r0;
    const { h, n } = frameAt(u, v);
    toWorld(u, v, -0.15, pos);
    // petal local +z is outward along the disc, +y is up out of the disc
    const outward = dirWorld(u, v, Math.cos(a), Math.sin(a), 0);
    const upDir = n.clone();
    // spread outward and somewhat forward (towards SF.n) 10-35 deg
    const fwd = lerp(0.18, 0.6, rng(i * 3 + 7)());
    const dir = outward.clone().multiplyScalar(1).addScaledVector(SF.n, fwd).normalize();
    const zAxis = dir;
    const xAxis = V(0, 0, 0).crossVectors(upDir, zAxis).normalize();
    const yAxis = V(0, 0, 0).crossVectors(zAxis, xAxis).normalize();
    m4.makeBasis(xAxis, yAxis, zAxis);
    m4.setPosition(pos);
    const s = lerp(0.9, 1.1, rng(i * 3 + 8)());
    m4.scale(V(s, s, s));
    petalItems[layer].push({ m: m4.clone(), seed: [rng(i * 5)(), rng(i * 5 + 1)(), rng(i * 5 + 2)(), rng(i * 5 + 3)()] });
    petalInfo.push({ u, v, a, layer, pos: pos.clone(), dir: dir.clone(), up: upDir.clone() });
  }
  for (let l = 0; l < 3; l++) {
    const built = petalGeos[l].build();
    const mat = lit({
      side: THREE.DoubleSide,
      vert: PETAL_VERT,
      frag: PETAL_FRAG,
      cut: 'if (vC.a < 0.5) discard;',
    });
    const mesh = instances(built, mat, petalItems[l]);
    casts(mesh);
    group.add(mesh);
  }
  await breathe();

  // --- green bracts behind the head ---------------------------------------
  const bractGeo = bractGeometry(5);
  const bractItems = [];
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < N_ROW; i++) {
      const a = (i / N_ROW) * TAU + row * 0.25;
      const r0 = 7.0 - row * 0.5;
      const u = Math.cos(a) * r0, v = Math.sin(a) * r0;
      toWorld(u, v, -0.6 - row * 0.35, pos);
      const outward = dirWorld(u, v, Math.cos(a), Math.sin(a), 0);
      const back = SF.n.clone().multiplyScalar(-1);
      const dir = outward.clone().multiplyScalar(0.7).addScaledVector(back, 0.7).normalize();
      const xAxis = V(0, 0, 0).crossVectors(SF.up, dir).normalize();
      const yAxis = V(0, 0, 0).crossVectors(dir, xAxis).normalize();
      m4.makeBasis(xAxis, yAxis, dir);
      m4.setPosition(pos);
      const s = lerp(0.8, 1.2, rng(row * 10 + i)());
      m4.scale(V(s, s, s));
      bractItems.push({ m: m4.clone(), seed: [rng(row * 10 + i + 1)(), 0, 0, 0] });
    }
  }
  {
    const built = bractGeo.build();
    const mat = lit({ side: THREE.DoubleSide, frag: LEAF_FRAG });
    const mesh = instances(built, mat, bractItems);
    casts(mesh);
    group.add(mesh);
  }

  // --- neck, stem, leaves --------------------------------------------------
  {
    // thick curved neck from the back of the head down to the stem
    const g = new Geo();
    const headBack = sfPoint(0, 0, -1.2);
    const stemTop = V(290, 0, -1080);
    stemTop.y = groundY(stemTop.x, stemTop.z) + 95;
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const p = headBack.clone().lerp(stemTop, t);
      p.y -= Math.sin(t * Math.PI) * 6;
      p.x += Math.sin(t * Math.PI) * 3;
      pts.push(p);
    }
    g.tube(pts, (t) => lerp(1.3, 1.1, t), 24, (t) => [0.14, 0.22, 0.06], true);
    // stem down to the ground
    const groundP = V(290, groundY(290, -1080), -1080);
    const stemPts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const p = stemTop.clone().lerp(groundP, t);
      p.x += Math.sin(t * 3) * 2;
      p.z += Math.cos(t * 2) * 2;
      stemPts.push(p);
    }
    g.tube(stemPts, (t) => lerp(1.3, 1.0, t), 20, (t) => [0.13, 0.20, 0.05], true);
    // bristles near the top
    for (let i = 0; i < 60; i++) {
      const t = rng(i + 90)();
      const idx = Math.floor(t * 4);
      const p = stemPts[idx].clone();
      const a = rng(i + 91)() * TAU;
      const len = rng(i + 92)() * 0.5 + 0.2;
      const dir = V(Math.cos(a), 0.3, Math.sin(a)).normalize();
      const p2 = p.clone().addScaledVector(dir, len);
      g.tube([p, p2], 0.02, 2, [0.2, 0.28, 0.08]);
    }
    const mesh = new THREE.Mesh(g.build(), lit({ side: THREE.DoubleSide, vert: LEAF_VERT, frag: LEAF_FRAG }));
    casts(mesh);
    group.add(mesh);
  }
  // six big leaves
  const leafGeos = [leafGeometry(101), leafGeometry(202), leafGeometry(303)];
  const leafItems = [[], [], []];
  for (let i = 0; i < 6; i++) {
    const t = 0.25 + (i / 6) * 0.6;
    const p = V(290, 0, -1080);
    p.y = groundY(p.x, p.z) + 95 * (1 - t) + 10;
    p.x += Math.sin(t * 3) * 2;
    p.z += Math.cos(t * 2) * 2;
    const a = (i / 6) * TAU + 0.4;
    const dir = V(Math.cos(a), -0.3, Math.sin(a)).normalize();
    const xAxis = V(0, 1, 0).cross(dir).normalize();
    const yAxis = V(0, 0, 0).crossVectors(dir, xAxis).normalize();
    m4.makeBasis(xAxis, yAxis, dir);
    m4.setPosition(p);
    const s = lerp(0.8, 1.2, rng(i + 300)());
    m4.scale(V(s, s, s));
    leafItems[i % 3].push({ m: m4.clone(), seed: [rng(i + 301)(), 0, 0, 0] });
  }
  for (let l = 0; l < 3; l++) {
    const built = leafGeos[l].build();
    const mat = lit({ side: THREE.DoubleSide, vert: LEAF_VERT, frag: LEAF_FRAG });
    const mesh = instances(built, mat, leafItems[l]);
    casts(mesh);
    group.add(mesh);
  }
  await breathe();

  // --- two smaller sunflowers ---------------------------------------------
  const smallPositions = [[380, 92, -1180], [345, 80, -990]];
  for (let s = 0; s < 2; s++) {
    const [sx, sy, sz] = smallPositions[s];
    const g = new Geo();
    // stem
    const gp = V(sx, groundY(sx, sz), sz);
    g.tube([V(sx, sy - 6, sz), gp], 0.9, 8, [0.12, 0.19, 0.05], true);
    // disc
    const seg = 24, rings = 8;
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      const rr = 4.5 * t;
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * TAU;
        g.vert([sx + Math.cos(a) * rr, sy + Math.sin(a) * rr * 0.3, sz - 0.5 * (1 - t * t)], [0, 0, 1], i / seg, t, 0.35, 0.28, 0.06);
      }
    }
    for (let j = 0; j < rings; j++)
      for (let i = 0; i < seg; i++) {
        const a = j * seg + i, b = j * seg + (i + 1) % seg;
        g.tri(a, a + seg, b + seg); g.tri(a, b + seg, b);
      }
    // a few petals
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      const r0 = 4.3;
      const px = sx + Math.cos(a) * r0, py = sy + Math.sin(a) * r0 * 0.3;
      const dir = V(Math.cos(a), Math.sin(a) * 0.3, 0.4).normalize();
      const xA = V(0, 0, 1).cross(dir).normalize();
      const yA = V(0, 0, 0).crossVectors(dir, xA).normalize();
      const pg = petalGeometry(400 + s * 20 + i, 2);
      const pm = new THREE.Matrix4().makeBasis(xA, yA, dir);
      pm.setPosition(px, py, sz);
      pm.scale(V(0.6, 0.6, 0.6));
      g.add(pg, pm, [0.8, 0.42, 0.02]);
    }
    const mesh = new THREE.Mesh(g.build(), lit({ side: THREE.DoubleSide, frag: PETAL_FRAG }));
    casts(mesh);
    group.add(mesh);
  }

  // --- nectar in the drinking floret --------------------------------------
  {
    const g = new Geo();
    const info = floretInfo.find(f => f.isDrink) || floretInfo[0];
    const { u, v } = info;
    const seg = 16, rings = 6;
    const R = 0.16;
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      const rr = R * t;
      // concave surface: centre lower
      const y = -0.12 + t * t * 0.10;
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * TAU;
        const lu = u + Math.cos(a) * rr, lv = v + Math.sin(a) * rr;
        toWorld(lu, lv, y, pos);
        const n = frameAt(lu, lv).n;
        g.vert(pos.toArray(), n.toArray(), i / seg, t, [0.95, 0.80, 0.45]);
      }
    }
    for (let j = 0; j < rings; j++)
      for (let i = 0; i < seg; i++) {
        const a = j * seg + i, b = j * seg + (i + 1) % seg;
        g.tri(a, a + seg, b + seg); g.tri(a, b + seg, b);
      }
    const mat = lit({ side: THREE.DoubleSide, frag: NECTAR_FRAG, blend: false });
    const mesh = new THREE.Mesh(g.build(), mat);
    group.add(mesh);
    // store for the level-fall animation
    nectarMesh = mesh;
    nectarBase = mesh.geometry.attributes.position.array.slice();
  }

  // --- dew drops -----------------------------------------------------------
  {
    const g = new Geo();
    g.ellipsoid(0, 0, 0, 1, 0.7, 1, 8, 5, [0.95, 0.98, 1.0]);
    const built = g.build();
    const mat = lit({ side: THREE.FrontSide, frag: DEW_FRAG, blend: true });
    const items = [];
    const r = rng(777);
    for (let i = 0; i < N_DEW; i++) {
      const pi = Math.floor(r() * petalInfo.length);
      const p = petalInfo[pi];
      const t = r.range(0.2, 0.85);
      const s = r.range(-0.4, 0.4);
      const along = t * 8;
      const off = V(0, 0, 0).addScaledVector(p.dir, along).addScaledVector(p.up, 0.15 + r() * 0.1);
      const wp = p.pos.clone().add(off);
      const sc = r.range(0.04, 0.10);
      m4.compose(wp, q.identity(), V(sc, sc, sc));
      items.push({ m: m4.clone(), seed: [r(), r(), r(), r()] });
    }
    const mesh = instances(built, mat, items);
    over.add(mesh);
  }

  // --- pollen grains on the florets ---------------------------------------
  {
    const g = new Geo();
    // tiny spiny sphere: icosahedron-ish
    g.ellipsoid(0, 0, 0, 1, 1, 1, 5, 3, [0.80, 0.47, 0.06]);
    const built = g.build();
    const mat = lit({ side: THREE.FrontSide, frag: POLLEN_FRAG });
    const items = [];
    const r = rng(4242);
    let placed = 0;
    for (let i = 0; i < N_POLLEN; i++) {
      // pick a floret near the crawl path
      const fi = Math.floor(r() * floretInfo.length);
      const f = floretInfo[fi];
      if (crawlDist(f.u, f.v) > 5) { i--; if (placed++ > 20000) break; continue; }
      const a = r() * TAU;
      const rr = r() * 0.18;
      const h = f.stage >= 1 ? f.antherH + 0.03 : 0.05;
      const lu = f.u + Math.cos(a) * rr, lv = f.v + Math.sin(a) * rr;
      toWorld(lu, lv, h + r() * 0.04, pos);
      const sc = r.range(0.0018, 0.0035);
      q.setFromEuler(new THREE.Euler(r() * TAU, r() * TAU, r() * TAU));
      m4.compose(pos, q, V(sc, sc, sc));
      items.push({ m: m4.clone(), seed: [r(), r(), r(), r()] });
    }
    const mesh = instances(built, mat, items);
    group.add(mesh);
    pollenMesh = mesh;
  }

  // --- loose pollen grains in the air -------------------------------------
  {
    const g = new Geo();
    g.ellipsoid(0, 0, 0, 1, 1, 1, 4, 2, [0.85, 0.52, 0.08]);
    const built = g.build();
    const mat = lit({ side: THREE.FrontSide, frag: LOOSE_FRAG, blend: true });
    const items = [];
    const r = rng(9999);
    for (let i = 0; i < N_LOOSE; i++) {
      // launch near the camera crawl path between 22 and 25.8
      const tLaunch = r.range(22, 25.8);
      const ci = Math.floor(r() * CRAWLPATH.length);
      const cu = CRAWLPATH[ci][0] + r.range(-0.5, 0.5);
      const cv = CRAWLPATH[ci][1] + r.range(-0.5, 0.5);
      toWorld(cu, cv, r.range(0.05, 0.4), pos);
      const vel = V(r.range(-0.3, 0.3), r.range(0.1, 0.5), r.range(-0.3, 0.3));
      const sc = r.range(0.0018, 0.0035);
      // store launch data in the seed
      items.push({
        m: m4.compose(pos, q.identity(), V(sc, sc, sc)).clone(),
        seed: [tLaunch, vel.x, vel.y, vel.z],
      });
    }
    const mesh = instances(built, mat, items);
    over.add(mesh);
    looseMesh = mesh;
    looseGeo = built;
  }

  // --- culler --------------------------------------------------------------
  const culler = new Culler([
    { near: floretMeshes[0] || null, far: floretMeshes[floretMeshes.length - 1] || null, swap: 14, max: 60 },
  ]);

  // --- update --------------------------------------------------------------

  function update(t, camera, view) {
    // nectar level falls slightly 23.8..25.0
    if (nectarMesh) {
      const fall = smooth(23.8, 25.0, t) * 0.06;
      const arr = nectarMesh.geometry.attributes.position.array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] = nectarBase[i];
        arr[i + 1] = nectarBase[i + 1];
        arr[i + 2] = nectarBase[i + 2] - fall;
      }
      nectarMesh.geometry.attributes.position.needsUpdate = true;
    }
    // loose pollen: ballistic + drift, closed form in t
    if (looseMesh) {
      const seeds = looseMesh.geometry.attributes.aSeed;
      const posAttr = looseMesh.geometry.attributes.position;
      // instances are static; we move the whole mesh? No: per-instance via aSeed is read in shader.
      // Instead we update instance matrices here (700 is cheap).
      const inst = looseMesh;
      const arr = inst.instanceMatrix.array;
      const r = rng(9999);
      for (let i = 0; i < N_LOOSE; i++) {
        const tL = r.range(22, 25.8);
        const ci = Math.floor(r() * CRAWLPATH.length);
        const cu = CRAWLPATH[ci][0] + r.range(-0.5, 0.5);
        const cv = CRAWLPATH[ci][1] + r.range(-0.5, 0.5);
        toWorld(cu, cv, r.range(0.05, 0.4), pos);
        const vx = r.range(-0.3, 0.3), vy = r.range(0.1, 0.5), vz = r.range(-0.3, 0.3);
        const sc = r.range(0.0018, 0.0035);
        const dt = t - tL;
        let px = pos.x, py = pos.y, pz = pos.z;
        if (dt > 0) {
          px += vx * dt + Math.sin(dt * 2 + i) * 0.02;
          py += vy * dt - 0.5 * 0.3 * dt * dt;
          pz += vz * dt + Math.cos(dt * 1.7 + i) * 0.02;
        }
        const o = i * 16;
        arr[o] = sc; arr[o + 1] = 0; arr[o + 2] = 0; arr[o + 3] = 0;
        arr[o + 4] = 0; arr[o + 5] = sc; arr[o + 6] = 0; arr[o + 7] = 0;
        arr[o + 8] = 0; arr[o + 9] = 0; arr[o + 10] = sc; arr[o + 11] = 0;
        arr[o + 12] = px; arr[o + 13] = py; arr[o + 14] = pz; arr[o + 15] = 1;
      }
      inst.instanceMatrix.needsUpdate = true;
    }
  }

  function cull(camera) {
    culler.see(camera, 0.01);
  }

  return { group, over, from: 14, to: 31, update, cull };
}

