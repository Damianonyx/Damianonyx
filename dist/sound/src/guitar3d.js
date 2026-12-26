// src/guitar3d.js — "AOS 74": the 2D illustration rebuilt as a real instrument.
// The illustrated front (lacquer, racing stripes, sparkles, halftone, ivory binding,
// pickguard, fretboard and headstock graphics) is painted ONCE into a 3x canvas and
// planar-projected onto the front caps of body / pickguard / fretboard / headstock.
// Every piece of hardware is real geometry, sized from GUITAR.dims. No per-frame work.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GUITAR } from './instruments.js';
import {
  C, layer, samplePath, clamp, lerp, hash, alpha, mix,
  halftone, star4, circle
} from './kit.js';
import { chrome, gloss, satin } from './stage3d.js';

/* ------------------------------------------------------------------ mapping */
const SCALE = 0.01;                    // 940 art units -> 9.4 world units
const G = GUITAR;
const D = G.dims;
const OX = D.neckCX;                   // art centre x = the neck line
const OY = G.h / 2;                    // art centre y
const px = (x) => (x - OX) * SCALE;    // art x -> world x
const py = (y) => (OY - y) * SCALE;    // art y (down) -> world y (up)
const u = (a) => a * SCALE;            // art length -> world length

/* vertical stack (world z, front = +z) */
const BODY_DEPTH = 0.42, BODY_BEVEL = 0.07;
const FRONT = BODY_DEPTH / 2 + BODY_BEVEL;        // 0.28 — body top surface
const FB_BACK = 0.22, FB_FRONT = 0.34;            // fretboard playing surface
const GUARD_DEPTH = 0.05, GUARD_BEVEL = 0.012;
const GUARD_FRONT = FRONT + 0.042;                // 0.322
const HEAD_DEPTH = 0.24, HEAD_BEVEL = 0.03;
const HEAD_FRONT = 0.24;
const STRING_Z = 0.46;
const SKIN = 0.0016;                              // painted skin just off the cap

const INLAY_FRETS = [3, 5, 7, 9, 12, 15, 17, 19, 21];
/** headstock shield: [fraction of head length above the nut, half width / (neckW0/2)] */
const HEAD_PROFILE = [
  [0.000, 1.00], [0.124, 1.21], [0.230, 1.53], [0.366, 1.74], [0.503, 1.95],
  [0.627, 1.95], [0.739, 1.68], [0.845, 1.42], [0.932, 1.05], [0.975, 0.47],
  [1.000, 0.02]
];
const PEG_ROWS = [0.30, 0.535, 0.77];             // three tuners per side

/* ------------------------------------------------------------------ shapes */
function shapeFromWorld(points, rounded = false) {
  const shape = new THREE.Shape();
  if (!rounded || points.length < 3) {
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
    shape.closePath();
    return shape;
  }
  const n = points.length;
  const first = points[0], last = points[n - 1];
  shape.moveTo((last[0] + first[0]) * 0.5, (last[1] + first[1]) * 0.5);
  for (let i = 0; i < n; i++) {
    const p = points[i], q = points[(i + 1) % n];
    shape.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5);
  }
  shape.closePath();
  return shape;
}

const shapeFromArt = (points, rounded = false) =>
  shapeFromWorld(points.map((p) => [px(p[0]), py(p[1])]), rounded);

/** the exact same midpoint-quadratic smoothing, as a Path2D (paint side) */
function pathFromPoints(points, rounded = false) {
  const p = new Path2D();
  if (!rounded || points.length < 3) {
    p.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) p.lineTo(points[i][0], points[i][1]);
    p.closePath();
    return p;
  }
  const n = points.length;
  const first = points[0], last = points[n - 1];
  p.moveTo((last[0] + first[0]) * 0.5, (last[1] + first[1]) * 0.5);
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n];
    p.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5);
  }
  p.closePath();
  return p;
}

function extrude(shape, depth, bevel = 0, bevelSegments = 2) {
  return new THREE.ExtrudeGeometry(shape, {
    depth, steps: 1,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel, bevelSize: bevel, bevelOffset: 0, bevelSegments,
    curveSegments: 6
  });
}

function roundedRectShape(w, h, r) {
  const x = -w / 2, y = -h / 2;
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const s = new THREE.Shape();
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y); s.quadraticCurveTo(x + w, y, x + w, y + rr);
  s.lineTo(x + w, y + h - rr); s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  s.lineTo(x + rr, y + h); s.quadraticCurveTo(x, y + h, x, y + h - rr);
  s.lineTo(x, y + rr); s.quadraticCurveTo(x, y, x + rr, y);
  s.closePath();
  return s;
}

/** centred rounded plate in XY, extruded along Z, symmetric about z = 0 */
function plate(w, h, d, r, bevel = 0.008) {
  const g = extrude(roundedRectShape(w, h, r), d, bevel, 2);
  g.translate(0, 0, -d / 2);
  return g;
}

function cylinderZ(radius, length, segments = 12) {
  const g = new THREE.CylinderGeometry(radius, radius, length, segments);
  g.rotateX(Math.PI / 2);
  return g;
}

function cylinderX(radius, length, segments = 12) {
  const g = new THREE.CylinderGeometry(radius, radius, length, segments);
  g.rotateZ(Math.PI / 2);
  return g;
}

function prepGeometry(g) {
  const q = g.index ? g.toNonIndexed() : g;
  if (!q.attributes.normal) q.computeVertexNormals();
  for (const name of Object.keys(q.attributes)) {
    if (name !== 'position' && name !== 'normal') q.deleteAttribute(name);
  }
  q.clearGroups();
  return q;
}

/** batch static art by material: the whole guitar stays under 10 draw calls */
function makeBucket() {
  const batches = new Map();
  return {
    add(geometry, material) {
      let list = batches.get(material);
      if (!list) { list = []; batches.set(material, list); }
      list.push(geometry);
    },
    build(group) {
      for (const [material, geometries] of batches) {
        const prepared = geometries.map(prepGeometry);
        const merged = mergeGeometries(prepared, false);
        if (merged) {
          merged.computeBoundingSphere();
          const mesh = new THREE.Mesh(merged, material);
          mesh.name = 'guitar-' + (material.name || 'part');
          group.add(mesh);
        }
        for (let i = 0; i < geometries.length; i++) {
          if (prepared[i] !== geometries[i]) geometries[i].dispose();
          prepared[i].dispose();
        }
      }
    }
  };
}

/** flat cap carrying the illustrated front: uv = (artX / w, 1 - artY / h) */
function skinGeo(shape, z) {
  const g = new THREE.ShapeGeometry(shape, 12);
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = pos.getX(i) / SCALE + OX;
    const ay = OY - pos.getY(i) / SCALE;
    uv[i * 2] = ax / G.w;
    uv[i * 2 + 1] = 1 - ay / G.h;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.translate(0, 0, z);
  return g;
}

/* ------------------------------------------------------------------ outline */
/** headstock outline in art coordinates, derived only from dims */
function headOutline() {
  const L = D.nutY - D.headTop;
  const hw = D.neckW0 * 0.5;
  const left = HEAD_PROFILE.map(([f, k]) => [OX - hw * k, D.nutY - f * L]);
  const right = HEAD_PROFILE.slice().reverse().map(([f, k]) => [OX + hw * k, D.nutY - f * L]);
  return left.concat(right);
}

/** fretboard half width at an art y */
function fbHalfAt(y) {
  const top = D.nutY, bot = D.fretboardBottom;
  const k = clamp((y - top) / (bot - top));
  return lerp(D.neckW0 - 8, D.neckW1 - 6, k) * 0.5;
}

/* ------------------------------------------------------------------ paint */
/**
 * The illustrated front ONLY: body, pickguard, fretboard, headstock.
 * No strings, pickups, bridge, arm, knobs, jack, tuners or screws — those are 3D.
 * Drawn in art units (340 x 940, y down) into an already-scaled context.
 */
function paintFront(ctx) {
  const cx = OX, top = D.bodyTop, bot = D.bodyBottom;
  const BODY = new Path2D(G.bodyPath);
  const GUARD = new Path2D(G.guardPath);
  const shift = (p, dx, dy) => {
    const q = new Path2D();
    q.addPath(p, new DOMMatrix([1, 0, 0, 1, dx, dy]));
    return q;
  };
  const join = (a, b) => { const q = new Path2D(); q.addPath(a); q.addPath(b); return q; };
  const clip = (p, fn) => { ctx.save(); ctx.clip(p); fn(); ctx.restore(); };
  const scaled = (p, s, x, y) => {
    const q = new Path2D();
    q.addPath(p, new DOMMatrix([s, 0, 0, s, x * (1 - s), y * (1 - s)]));
    return q;
  };
  /** long soft specular: wide faint bed + core + hot line (no shadowBlur) */
  const spec = (d, w0, w1, w2) => {
    const p = new Path2D(d);
    ctx.lineWidth = w0; ctx.strokeStyle = alpha(C.ice, 0.13); ctx.stroke(p);
    ctx.lineWidth = w1; ctx.strokeStyle = alpha(C.ice, 0.34); ctx.stroke(p);
    ctx.lineWidth = w2; ctx.strokeStyle = alpha(C.cream, 0.55); ctx.stroke(p);
  };

  /* ============================================================ BODY ==== */
  const gBody = ctx.createLinearGradient(cx - 136, top - 10, cx - 20, bot);
  gBody.addColorStop(0.00, C.violet);
  gBody.addColorStop(0.42, mix(C.violet, C.purple, 0.55));
  gBody.addColorStop(1.00, C.purple);
  ctx.fillStyle = gBody;
  ctx.fill(BODY);

  clip(BODY, () => {
    // cel light crescent on the upper-left, cel shades on the lower-right
    ctx.fillStyle = alpha(C.lilac, 0.26);
    ctx.fill(join(BODY, shift(BODY, 18, 20)), 'evenodd');
    ctx.fillStyle = alpha(C.purple, 0.40);
    ctx.fill(join(BODY, shift(BODY, -46, -52)), 'evenodd');
    ctx.fillStyle = alpha(mix(C.purple, C.ink, 0.50), 0.55);
    ctx.fill(join(BODY, shift(BODY, -17, -19)), 'evenodd');
    // halftone screen inside the shade
    halftone(ctx, cx - 2, bot - 214, 176, 214, 13,
      (uu, vv) => 0.5 + 3.0 * (0.15 + 0.85 * vv), alpha(C.ink, 0.30), 0.5);
    // electric-blue racing stripe pair sweeping across the lower bout
    ctx.save();
    ctx.translate(cx - 2, bot - 60);
    ctx.rotate(-0.42);
    ctx.fillStyle = C.blue; ctx.fillRect(-330, -36, 660, 26);
    ctx.fillStyle = C.sky; ctx.fillRect(-330, 4, 660, 10);
    ctx.restore();
    // engraved arcs + long speculars, authored on the reference outline and
    // re-anchored to dims (neck line 170, body top 530)
    ctx.save();
    ctx.translate(cx - 170, top - 530);
    for (let k = 0; k < 3; k++) {
      ctx.beginPath(); ctx.arc(0, 940, 70 + k * 18, -1.35, -0.35);
      ctx.lineWidth = 2.2; ctx.strokeStyle = alpha(C.ivory, 0.24); ctx.stroke();
    }
    spec('M 80 552 C 64 560 56 584 55 612 C 54 636 58 656 62 672', 11, 4.2, 1.6);
    spec('M 66 664 C 60 724 52 782 48 832', 13, 4.6, 1.6);
    spec('M 30 838 C 26 872 44 902 84 916 C 110 924 140 926 168 926', 12, 4.4, 1.6);
    ctx.beginPath(); ctx.moveTo(262, 578);
    ctx.bezierCurveTo(276, 570, 288, 574, 292, 590);
    ctx.lineWidth = 2.6; ctx.strokeStyle = alpha(C.lilac, 0.40); ctx.stroke();
    ctx.restore();
  });

  // two sparkles on the lacquer
  star4(ctx, cx - 112, top + 276, 16, C.ink, 0.22, 0.15);
  star4(ctx, cx - 112, top + 276, 13, C.ivory, 0.22, 0.15);
  star4(ctx, cx - 112, top + 276, 5.5, C.blue, 0.22, 0.15);
  star4(ctx, cx + 35, top + 256, 11, alpha(C.cream, 0.95), 0.16, 0.3);
  star4(ctx, cx + 35, top + 256, 4, C.chrome, 0.16, 0.3);

  // ivory binding = inner half of a 12 px stroke -> a 6 px line inside the edge
  clip(BODY, () => { ctx.lineWidth = 12; ctx.strokeStyle = C.ivory; ctx.stroke(BODY); });
  // ink contour, centred on the silhouette
  ctx.lineWidth = 4.5; ctx.strokeStyle = C.ink; ctx.stroke(BODY);

  /* ========================================================= PICKGUARD ==== */
  const gp = samplePath(G.guardPath, 60);
  let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
  for (const p of gp) {
    gx0 = Math.min(gx0, p[0]); gx1 = Math.max(gx1, p[0]);
    gy0 = Math.min(gy0, p[1]); gy1 = Math.max(gy1, p[1]);
  }
  const gPG = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
  gPG.addColorStop(0.00, C.cream);
  gPG.addColorStop(0.55, C.ivory);
  gPG.addColorStop(1.00, C.sand);
  ctx.fillStyle = gPG;
  ctx.fill(GUARD);
  clip(GUARD, () => {
    ctx.fillStyle = alpha(C.sand, 0.70);
    ctx.fill(join(GUARD, shift(GUARD, -20, -22)), 'evenodd');
    ctx.fillStyle = alpha(C.cream, 0.90);
    ctx.fill(join(GUARD, shift(GUARD, 11, 12)), 'evenodd');
    // three-ply edge: ink / cream / ink
    ctx.lineWidth = 10; ctx.strokeStyle = C.ink; ctx.stroke(GUARD);
    ctx.lineWidth = 6; ctx.strokeStyle = C.cream; ctx.stroke(GUARD);
    ctx.lineWidth = 2.6; ctx.strokeStyle = C.ink; ctx.stroke(GUARD);
  });
  ctx.lineWidth = 2.4; ctx.strokeStyle = C.ink; ctx.stroke(GUARD);

  /* ======================================================= FRETBOARD ==== */
  const fbBot = D.fretboardBottom;
  const fbPts = [
    [cx - (D.neckW0 - 8) / 2, D.nutY], [cx + (D.neckW0 - 8) / 2, D.nutY],
    [cx + (D.neckW1 - 6) / 2, fbBot], [cx - (D.neckW1 - 6) / 2, fbBot]
  ];
  const FB = pathFromPoints(fbPts);
  const gFB = ctx.createLinearGradient(0, D.nutY, 0, fbBot);
  gFB.addColorStop(0, C.ink);
  gFB.addColorStop(1, mix(C.ink, C.purple, 0.55));
  ctx.fillStyle = gFB;
  ctx.fill(FB);
  clip(FB, () => {
    // subtle vertical grain
    for (let i = 0; i < 30; i++) {
      const k = hash(i * 3.71);
      const x = cx - (D.neckW1 - 6) / 2 + k * (D.neckW1 - 6);
      ctx.beginPath();
      ctx.moveTo(x, D.nutY);
      ctx.lineTo(x + (k - 0.5) * 7, fbBot);
      ctx.lineWidth = 0.7 + k * 1.3;
      ctx.strokeStyle = alpha(i % 2 ? C.purple : C.ink, 0.16);
      ctx.stroke();
    }
    // ivory dot inlays, doubled at the twelfth fret
    for (const n of INLAY_FRETS) {
      const y = (D.fretY(n - 1) + D.fretY(n)) * 0.5;
      const xs = n === 12 ? [cx - 11, cx + 11] : [cx];
      for (const x of xs) {
        circle(ctx, x, y, 5.5, alpha(C.ink, 0.95));
        circle(ctx, x, y, 4.4, C.ivory);
        circle(ctx, x - 1.2, y - 1.4, 1.5, C.cream);
      }
    }
  });
  ctx.lineWidth = 2.4; ctx.strokeStyle = C.ink; ctx.stroke(FB);

  /* ====================================================== HEADSTOCK ==== */
  const hPts = headOutline();
  const HEAD = pathFromPoints(hPts, true);
  const hMidY = (D.nutY + D.headTop) * 0.5;
  const hLen = D.nutY - D.headTop;
  const gHead = ctx.createLinearGradient(cx - 40, 0, cx + 40, 0);
  gHead.addColorStop(0.00, C.violet);
  gHead.addColorStop(0.55, mix(C.violet, C.purple, 0.55));
  gHead.addColorStop(1.00, C.purple);
  ctx.fillStyle = gHead;
  ctx.fill(HEAD);
  ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke(HEAD);
  // blue pinstripe inset
  ctx.lineWidth = 2.6; ctx.strokeStyle = alpha(C.blue, 0.95);
  ctx.stroke(scaled(HEAD, 0.90, cx, hMidY));
  // star + wordmark
  const sy = D.headTop + 0.105 * hLen;
  star4(ctx, cx, sy, 12, C.ink, 0.20, 0);
  star4(ctx, cx, sy, 9.6, C.chrome, 0.20, 0);
  star4(ctx, cx, sy, 4, C.blue, 0.20, 0);
  ctx.fillStyle = C.ivory;
  ctx.font = '700 8px Grotesk, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AOS', cx, D.headTop + 0.236 * hLen);
}

/** the illustrated front, painted once at 3x and uploaded as an sRGB texture */
function makeFrontTexture() {
  const SS = 3;
  const canvas = layer(G.w * SS, G.h * SS, (ctx) => {
    ctx.scale(SS, SS);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    paintFront(ctx);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------------------ build */
/**
 * Build the guitar. Strings are deliberately omitted: the scene animates them
 * as Ribbon objects using the six bridge/nut pairs returned in group space.
 */
export function buildGuitar(env) {
  const group = new THREE.Group();
  group.name = 'guitar3d';
  const bucket = makeBucket();
  const skins = [];

  /* ---------------------------------------------------------- materials */
  const bodyMat = gloss({ env, color: C.violet, rough: 0.18, metal: 0.30, envMapIntensity: 1.2 });
  bodyMat.name = 'violet-lacquer';
  const guardMat = satin({ env, color: C.ivory, rough: 0.34, metal: 0.02 });
  guardMat.name = 'ivory-binding';
  const chromeMat = chrome({ env, tint: C.chrome, rough: 0.07 });
  chromeMat.name = 'chrome';
  const steelMat = chrome({ env, tint: C.steel, rough: 0.16 });
  steelMat.name = 'steel';
  const neckMat = satin({ env, color: C.sand, rough: 0.38, metal: 0.04 });
  neckMat.name = 'neck';
  const boardMat = gloss({ env, color: C.ink, rough: 0.26, metal: 0.18 });
  boardMat.name = 'fretboard';
  const darkMat = gloss({ env, color: C.purple, rough: 0.24, metal: 0.25 });
  darkMat.name = 'dark-hardware';

  const tex = makeFrontTexture();
  const paintMat = new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: new THREE.Color(C.chrome),
    emissiveIntensity: 0.22,
    metalness: 0.05,
    roughness: 0.22,
    envMapIntensity: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  paintMat.name = 'illustrated-front';

  /* ------------------------------------------------------------- body */
  const raw = samplePath(G.bodyPath, 160);
  const artBody = [];
  for (const p of raw) {
    const last = artBody[artBody.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-5) artBody.push([p[0], p[1]]);
  }
  if (artBody.length > 2) {
    const a = artBody[0], b = artBody[artBody.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-5) artBody.pop();
  }
  const bodyShape = shapeFromArt(artBody);
  const bodyGeo = extrude(bodyShape, BODY_DEPTH, BODY_BEVEL, 4);
  bodyGeo.translate(0, 0, FRONT - (BODY_DEPTH + BODY_BEVEL));
  bucket.add(bodyGeo, bodyMat);
  skins.push(skinGeo(bodyShape, FRONT + SKIN));

  // one thin ivory binding line around the front edge of the body
  const bindPts = artBody.map((p) => new THREE.Vector3(px(p[0]), py(p[1]), FRONT + 0.002));
  const bindCurve = new THREE.CatmullRomCurve3(bindPts, true, 'centripetal');
  bucket.add(new THREE.TubeGeometry(bindCurve, 300, 0.022, 6, true), guardMat);

  /* -------------------------------------------------------- pickguard */
  const guardArt = samplePath(G.guardPath, 120);
  const guardShape = shapeFromArt(guardArt);
  const guardGeo = extrude(guardShape, GUARD_DEPTH, GUARD_BEVEL, 2);
  guardGeo.translate(0, 0, GUARD_FRONT - (GUARD_DEPTH + GUARD_BEVEL));
  bucket.add(guardGeo, guardMat);
  skins.push(skinGeo(guardShape, GUARD_FRONT + SKIN));

  /* ------------------------------------------------------------- neck */
  const neckTop = py(D.nutY), neckBot = py(D.neckBottom);
  const neckGeo = new THREE.CylinderGeometry(
    u(D.neckW0) * 0.5, u(D.neckW1) * 0.5, neckTop - neckBot, 18, 1, false);
  neckGeo.scale(1, 1, 0.55);                       // rounded back
  neckGeo.translate(0, (neckTop + neckBot) * 0.5, 0.13);
  bucket.add(neckGeo, neckMat);
  const heel = plate(u(D.neckW1) + 0.10, 0.48, 0.38, 0.10, 0.025);
  heel.translate(0, neckBot, 0.02);
  bucket.add(heel, neckMat);

  /* -------------------------------------------------------- fretboard */
  const fbBot = D.fretboardBottom;
  const fbArt = [
    [OX - (D.neckW0 - 8) / 2, D.nutY], [OX + (D.neckW0 - 8) / 2, D.nutY],
    [OX + (D.neckW1 - 6) / 2, fbBot], [OX - (D.neckW1 - 6) / 2, fbBot]
  ];
  const fbShape = shapeFromArt(fbArt);
  const fbDepth = FB_FRONT - FB_BACK;
  const fbGeo = extrude(fbShape, fbDepth, 0.012, 2);   // slightly rounded edges
  fbGeo.translate(0, 0, FB_FRONT - fbDepth - 0.012);
  bucket.add(fbGeo, boardMat);
  skins.push(skinGeo(fbShape, FB_FRONT + SKIN));

  // 21 rounded frets: a chrome cylinder half sunk into the board, so the dome
  // above the surface carries a real highlight and the ends are closed.
  for (let n = 1; n <= D.frets; n++) {
    const yArt = D.fretY(n);
    const hw = fbHalfAt(yArt) + 1.1;
    const g = cylinderX(0.016, u(hw * 2), 10);
    g.translate(0, py(yArt), FB_FRONT + 0.002);
    bucket.add(g, chromeMat);
  }
  // ivory dots, flush with the board
  for (const n of INLAY_FRETS) {
    const yArt = (D.fretY(n - 1) + D.fretY(n)) * 0.5;
    const xs = n === 12 ? [-0.11, 0.11] : [0];
    for (const x of xs) {
      const g = cylinderZ(0.044, 0.012, 14);
      g.translate(x, py(yArt), FB_FRONT + 0.004);
      bucket.add(g, guardMat);
    }
  }
  // ivory nut with six real grooves: an ink base plus seven ivory blocks
  const nutHalf = (D.neckW0 + 6) / 2;
  const groove = 0.8;
  const edges = [-nutHalf];
  for (const sx of D.stringXNut) edges.push(sx - OX - groove, sx - OX + groove);
  edges.push(nutHalf);
  const nutBase = plate(u(nutHalf * 2), u(10), 0.05, 0.02, 0.004);
  nutBase.translate(0, py(D.nutY), FB_FRONT + 0.005);
  bucket.add(nutBase, boardMat);
  for (let i = 0; i + 1 < edges.length; i += 2) {
    const a = edges[i], b = edges[i + 1];
    if (b - a < 0.4) continue;
    const g = plate(u(b - a), u(10), 0.05, 0.012, 0.004);
    g.translate(u((a + b) / 2), py(D.nutY), FB_FRONT + 0.045);
    bucket.add(g, guardMat);
  }

  /* -------------------------------------------------------- headstock */
  const headArt = headOutline();
  const headShape = shapeFromArt(headArt, true);
  const headGeo = extrude(headShape, HEAD_DEPTH, HEAD_BEVEL, 3);
  headGeo.translate(0, 0, HEAD_FRONT - (HEAD_DEPTH + HEAD_BEVEL));
  bucket.add(headGeo, bodyMat);
  skins.push(skinGeo(headShape, HEAD_FRONT + SKIN));

  // six tuners: front post, gear housing, short shaft, oval key
  const hLen = D.nutY - D.headTop;
  const pegX = D.neckW0 * 0.5 - 3;
  const btnX = D.neckW0 * 0.5 + 33;
  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1;
    for (let r = 0; r < 3; r++) {
      const yArt = D.headTop + PEG_ROWS[r] * hLen;
      const postX = px(OX + side * pegX);
      const keyX = px(OX + side * btnX);
      const y = py(yArt);
      const post = cylinderZ(0.055, 0.16, 12);
      post.translate(postX, y, HEAD_FRONT + 0.08);
      bucket.add(post, chromeMat);
      const gear = cylinderZ(0.085, 0.06, 12);
      gear.translate(postX, y, HEAD_FRONT - 0.05);
      bucket.add(gear, steelMat);
      const shaft = cylinderX(0.036, Math.abs(keyX - postX), 10);
      shaft.translate((postX + keyX) * 0.5, y, 0.06);
      bucket.add(shaft, chromeMat);
      const key = new THREE.SphereGeometry(0.095, 12, 8);
      key.scale(0.55, 1.0, 0.42);
      key.translate(keyX, y, 0.06);
      bucket.add(key, steelMat);
    }
  }

  /* ---------------------------------------------------------- pickups */
  const pw = u(D.pickupW), ph = u(26);
  for (const yArt of D.pickupsY) {
    const y = py(yArt);
    const surround = plate(pw + u(6), ph + u(6), 0.04, 0.070, 0.006);
    surround.translate(0, y, FRONT + 0.035);
    bucket.add(surround, darkMat);
    const housing = plate(pw, ph, 0.075, 0.060, 0.010);
    housing.translate(0, y, GUARD_FRONT + 0.033);
    bucket.add(housing, chromeMat);
    for (let i = 0; i < 6; i++) {
      const pole = cylinderZ(0.037, 0.045, 10);
      pole.translate(px(D.stringX(i, yArt)), y, GUARD_FRONT + 0.083);
      bucket.add(pole, chromeMat);
    }
    for (const sx of [OX - D.pickupW / 2 + 8, OX + D.pickupW / 2 - 8]) {
      const screw = cylinderZ(0.030, 0.030, 8);
      screw.translate(px(sx), y, GUARD_FRONT + 0.078);
      bucket.add(screw, steelMat);
    }
  }

  /* ----------------------------------------------------------- bridge */
  const by = D.bridgeY;
  const bridge = plate(u(84), u(28), 0.09, 0.050, 0.012);
  bridge.translate(0, py(by), FRONT + 0.055);
  bucket.add(bridge, chromeMat);
  for (let i = 0; i < 6; i++) {
    const x = px(D.stringXBridge[i]);
    const saddle = plate(u(11), u(15), 0.06, 0.020, 0.006);
    saddle.translate(x, py(by) + 0.025, FRONT + 0.115);
    bucket.add(saddle, steelMat);
    const screw = cylinderZ(0.017, 0.020, 8);
    screw.translate(x, py(by) + 0.025, FRONT + 0.145);
    bucket.add(screw, chromeMat);
  }
  for (const sx of [-37, 37]) {
    for (const sy of [-10, 10]) {
      const screw = cylinderZ(0.029, 0.026, 8);
      screw.translate(px(OX + sx), py(by + sy), FRONT + 0.105);
      bucket.add(screw, steelMat);
    }
  }
  // bent tremolo arm, down-left over the body, with a ball tip
  const armCurve = new THREE.CatmullRomCurve3([
    [OX - 30, by + 8, FRONT + 0.12],
    [OX - 50, by + 26, FRONT + 0.26],
    [OX - 70, by + 50, FRONT + 0.38],
    [OX - 80, by + 78, FRONT + 0.42]
  ].map((p) => new THREE.Vector3(px(p[0]), py(p[1]), p[2])));
  bucket.add(new THREE.TubeGeometry(armCurve, 26, u(7) * 0.5, 8, false), chromeMat);
  const armTip = new THREE.SphereGeometry(u(8.4), 14, 10);
  armTip.translate(px(OX - 80), py(by + 78), FRONT + 0.42);
  bucket.add(armTip, chromeMat);

  /* ------------------------------------------------------------ knobs */
  const kr = u(D.knobR), kh = kr * 0.85;
  const knobProfile = [
    new THREE.Vector2(0, 0), new THREE.Vector2(kr * 0.92, 0),
    new THREE.Vector2(kr, kh * 0.12), new THREE.Vector2(kr, kh * 0.62),
    new THREE.Vector2(kr * 0.86, kh * 0.86), new THREE.Vector2(kr * 0.55, kh),
    new THREE.Vector2(0, kh)
  ];
  for (const [kx, ky] of D.knobs) {
    const x = px(kx), y = py(ky);
    const knob = new THREE.LatheGeometry(knobProfile, 22);
    knob.rotateX(Math.PI / 2);
    knob.translate(x, y, FRONT + 0.02);
    bucket.add(knob, chromeMat);
    const ridge = new THREE.TorusGeometry(kr * 0.97, 0.008, 6, 22);
    ridge.translate(x, y, FRONT + 0.02 + kh * 0.40);
    bucket.add(ridge, steelMat);
    const mark = plate(0.022, kr * 0.70, 0.014, 0.004, 0.002);
    mark.translate(x, y + kr * 0.35, FRONT + 0.02 + kh + 0.004);
    bucket.add(mark, boardMat);
  }

  /* ------------------------------------------------------------- jack */
  const [jx, jy] = D.jack;
  const jackRing = cylinderZ(u(12.5), 0.05, 18);
  jackRing.translate(px(jx), py(jy), FRONT + 0.020);
  bucket.add(jackRing, chromeMat);
  const jackInner = cylinderZ(u(7.4), 0.05, 16);
  jackInner.translate(px(jx), py(jy), FRONT + 0.045);
  bucket.add(jackInner, steelMat);
  const jackHole = cylinderZ(u(3.7), 0.04, 14);
  jackHole.translate(px(jx), py(jy), FRONT + 0.060);
  bucket.add(jackHole, boardMat);

  /* ---------------------------------------------------- guard screws */
  for (const [sx, sy] of D.guardScrews) {
    const g = cylinderZ(0.038, 0.022, 10);
    g.translate(px(sx), py(sy), GUARD_FRONT + 0.012);
    bucket.add(g, chromeMat);
  }

  /* --------------------------------------------------------- assemble */
  bucket.build(group);

  const skinMerged = mergeGeometries(skins, false);
  for (const s of skins) s.dispose();
  if (skinMerged) {
    skinMerged.computeBoundingSphere();
    const skin = new THREE.Mesh(skinMerged, paintMat);
    skin.name = 'guitar-illustrated-front';
    group.add(skin);
  }

  /* ---------------------------------------------------------- strings */
  const strings = [];
  for (let i = 0; i < 6; i++) {
    strings.push({
      x0: px(D.stringXBridge[i]), y0: py(D.bridgeY), z: STRING_Z,
      x1: px(D.stringXNut[i]), y1: py(D.nutY)
    });
  }

  const dims = {
    ...D,
    art: D,
    scale: SCALE,
    bodyDepth: BODY_DEPTH,
    frontZ: FRONT,
    guardFront: GUARD_FRONT,
    fretboardFront: FB_FRONT,
    headFront: HEAD_FRONT,
    stringZ: STRING_Z,
    fretCount: D.frets,
    bridgeYWorld: py(D.bridgeY),
    nutYWorld: py(D.nutY),
    stringXBridgeWorld: D.stringXBridge.map(px),
    stringXNutWorld: D.stringXNut.map(px),
    bridgeWorld: [0, py(D.bridgeY), STRING_Z],
    nutWorld: [0, py(D.nutY), STRING_Z],
    bridge: new THREE.Vector3(0, py(D.bridgeY), STRING_Z),
    nut: new THREE.Vector3(0, py(D.nutY), STRING_Z)
  };
  group.userData.strings = strings;
  group.userData.dims = dims;
  return { group, strings, dims };
}
