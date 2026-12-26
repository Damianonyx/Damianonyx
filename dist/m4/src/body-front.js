// body-front.js
// Front body panels of the M4-type coupé: bonnet, front wings, front bumper and
// the twin kidney grille. All geometry is authored directly in car coordinates;
// the outer piece groups stay at the origin and are never transformed here.

import * as THREE from 'three';
import { M } from './materials.js';
import {
  seg, cyl, ring, box, plate, mergeGeos, mirrorZ, roundPoly, mesh,
} from './geo.js';
import { SURF, OUT, mirrorFront } from './outlines.js';
import { U_NOSE } from './bodyshape.js';
import { skinPanel, sweepStrip } from './skin.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------
// surface / geometry helpers
// ---------------------------------------------------------------------------

// The surface API writes into an optional target and returns it; accept both
// calling conventions so these helpers work with either implementation.
function surfPoint(surf, a, b) {
  const t = new THREE.Vector3();
  const r = surf.point(a, b, t);
  return r || t;
}
function surfNormal(surf, a, b) {
  const t = new THREE.Vector3();
  const r = surf.normal(a, b, t);
  return r || t;
}

function bbox2(loop) {
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const [a, b] of loop) {
    if (a < a0) a0 = a;
    if (a > a1) a1 = a;
    if (b < b0) b0 = b;
    if (b > b1) b1 = b;
  }
  return { a0, a1, b0, b1, w: a1 - a0, h: b1 - b0, ca: (a0 + a1) / 2, cb: (b0 + b1) / 2 };
}

function centroid2(loop) {
  let a = 0, b = 0;
  for (const p of loop) { a += p[0]; b += p[1]; }
  return { a: a / loop.length, b: b / loop.length };
}

function cleanLoop(loop) {
  const l = loop.slice();
  if (l.length > 2) {
    const f = l[0], e = l[l.length - 1];
    if (Math.abs(f[0] - e[0]) < 1e-9 && Math.abs(f[1] - e[1]) < 1e-9) l.pop();
  }
  return l;
}

// Closed Catmull-Rom through a 2D loop; returns n+1 points, last === first.
function sampleLoop(loop, n) {
  const l = cleanLoop(loop);
  const pts = l.map(([a, b]) => new THREE.Vector3(a, b, 0));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
  return curve.getPoints(n);
}

// Orthonormal frame on a surface: X along +a, Y = n x X, Z = n.
function surfaceFrame(surf, a, b) {
  const p = surfPoint(surf, a, b);
  const n = surfNormal(surf, a, b);
  const e = 0.0015;
  const pa = surfPoint(surf, a + e, b);
  const tU = pa.sub(p).normalize();
  const X = tU.addScaledVector(n, -tU.dot(n));
  if (X.lengthSq() < 1e-10) X.set(1, 0, 0);
  X.normalize();
  const Y = new THREE.Vector3().crossVectors(n, X).normalize();
  return { p, n, X, Y };
}

function frameMatrix(fr, offset = 0) {
  const m = new THREE.Matrix4().makeBasis(fr.X, fr.Y, fr.n);
  m.setPosition(
    fr.p.x + fr.n.x * offset,
    fr.p.y + fr.n.y * offset,
    fr.p.z + fr.n.z * offset,
  );
  return m;
}

// Planar UVs in metres (x+z, y) so metre-scaled textures stay correct.
function planarUV(geo) {
  const p = geo.attributes.position;
  let uv = geo.attributes.uv;
  if (!uv) {
    uv = new THREE.Float32BufferAttribute(new Float32Array(p.count * 2), 2);
    geo.setAttribute('uv', uv);
  }
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + p.getZ(i), p.getY(i));
  uv.needsUpdate = true;
}

// Triangulated patch of a surface, offset along its normal. Used for recessed
// screens, back plates and slots.
function patchGeo(surf, loop, offset, scale = 1, uvScale = 1) {
  const l = cleanLoop(loop);
  if (l.length < 3) return null;
  const c = centroid2(l);
  const pts2 = l.map(([a, b]) => [c.a + (a - c.a) * scale, c.b + (b - c.b) * scale]);
  const contour = pts2.map(([a, b]) => new THREE.Vector2(a, b));
  let tris;
  try {
    tris = THREE.ShapeUtils.triangulateShape(contour, []);
  } catch (e) {
    return null;
  }
  if (!tris || tris.length === 0) return null;
  const P = [], N = [], uv = [];
  for (const [a, b] of pts2) {
    const p = surfPoint(surf, a, b);
    const n = surfNormal(surf, a, b);
    p.addScaledVector(n, offset);
    P.push(p); N.push(n); uv.push(a * uvScale, b * uvScale);
  }
  const t0 = tris[0];
  const e1 = P[t0[1]].clone().sub(P[t0[0]]);
  const e2 = P[t0[2]].clone().sub(P[t0[0]]);
  const gn = e1.cross(e2);
  const avg = N[t0[0]].clone().add(N[t0[1]]).add(N[t0[2]]);
  const flip = gn.dot(avg) < 0;
  const idx = [];
  for (const tri of tris) {
    if (flip) idx.push(tri[0], tri[2], tri[1]);
    else idx.push(tri[0], tri[1], tri[2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P.flatMap((p) => [p.x, p.y, p.z]), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N.flatMap((n) => [n.x, n.y, n.z]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// Flat-shaded quads with per-quad outward hints. Winding is corrected so the
// geometric normal agrees with the hint.
function quadGeo(quads, hints) {
  const pos = [], nor = [], uv = [];
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < quads.length; i++) {
    const q = quads[i];
    let p0 = q[0], p1 = q[1], p2 = q[2], p3 = q[3];
    e1.subVectors(p1, p0); e2.subVectors(p2, p0); n.crossVectors(e1, e2);
    if (n.lengthSq() < 1e-16) continue;
    n.normalize();
    if (hints && hints[i] && n.dot(hints[i]) < 0) {
      const t = p1; p1 = p3; p3 = t;
      n.negate();
    }
    pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
    pos.push(p0.x, p0.y, p0.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
    for (let k = 0; k < 6; k++) nor.push(n.x, n.y, n.z);
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// Dark wall between an opening edge and its recessed screen.
function skirtGeo(surf, loop, offset0, offset1, scale1) {
  const l = cleanLoop(loop);
  const c = centroid2(l);
  const c3 = surfPoint(surf, c.a, c.b).addScaledVector(surfNormal(surf, c.a, c.b), offset0);
  const outer = [], inner = [];
  for (const [a, b] of l) {
    const p = surfPoint(surf, a, b), n = surfNormal(surf, a, b);
    outer.push(p.clone().addScaledVector(n, offset0));
    const a2 = c.a + (a - c.a) * scale1, b2 = c.b + (b - c.b) * scale1;
    const p2 = surfPoint(surf, a2, b2), n2 = surfNormal(surf, a2, b2);
    inner.push(p2.clone().addScaledVector(n2, offset1));
  }
  const quads = [], hints = [];
  for (let i = 0; i < l.length; i++) {
    const j = (i + 1) % l.length;
    quads.push([outer[i], outer[j], inner[j], inner[i]]);
    hints.push(c3.clone().sub(outer[i].clone().add(outer[j]).multiplyScalar(0.5)).normalize());
  }
  return quadGeo(quads, hints);
}

// Wheel-arch flange: a ribbon from the arch edge straight into the car.
function archFlange(sel, wheel, depth) {
  const quads = [], hints = [];
  for (let i = 0; i < sel.length - 1; i++) {
    const A = sel[i], B = sel[i + 1];
    const q0 = A.p.clone().addScaledVector(A.n, -depth);
    const q1 = B.p.clone().addScaledVector(B.n, -depth);
    quads.push([A.p, B.p, q1, q0]);
    const mid = A.p.clone().add(B.p).multiplyScalar(0.5);
    hints.push(new THREE.Vector3(wheel.x - mid.x, wheel.y - mid.y, 0).normalize());
  }
  return quadGeo(quads, hints);
}

function archEdgePoints(loop, wheel, zMin) {
  const out = [];
  for (const [a, b] of loop) {
    const p = surfPoint(SURF.side, a, b);
    if (p.z < zMin) continue;
    const dx = p.x - wheel.x, dy = p.y - wheel.y;
    const r = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    if (r > 0.30 && r < 0.47 && ang > -0.5 && ang < Math.PI + 0.5) {
      out.push({ p, n: surfNormal(SURF.side, a, b), ang });
    }
  }
  out.sort((u, v) => u.ang - v.ang);
  return out;
}

function loopSpanAtV(loop, v) {
  const l = cleanLoop(loop);
  let a0 = Infinity, a1 = -Infinity;
  for (let i = 0; i < l.length; i++) {
    const [x0, y0] = l[i], [x1, y1] = l[(i + 1) % l.length];
    if ((y0 - v) * (y1 - v) <= 0 && y0 !== y1) {
      const t = (v - y0) / (y1 - y0);
      const a = x0 + t * (x1 - x0);
      if (a < a0) a0 = a;
      if (a > a1) a1 = a;
    }
  }
  return a0 < Infinity ? [a0, a1] : null;
}

function roundedRect(a0, b0, a1, b1, r) {
  return roundPoly([[a0, b0], [a1, b0], [a1, b1], [a0, b1]], r);
}

function insideAnyHole(a, b, boxes, margin) {
  for (const { b: hb } of boxes) {
    if (a > hb.a0 - margin && a < hb.a1 + margin && b > hb.b0 - margin && b < hb.b1 + margin) return true;
  }
  return false;
}

// Carbon splitter blade: a rectangular prism swept along the lower bumper edge,
// 55 mm proud at the nose tapering to 20 mm at the arches, 8 mm thick.
function splitterGeo(surf, bb, N) {
  const v = bb.b0;
  const uMid = bb.ca, uHalf = bb.w / 2;
  const stations = [];
  for (let i = 0; i <= N; i++) {
    const u = bb.a0 + (bb.a1 - bb.a0) * i / N;
    const p = surfPoint(surf, u, v);
    const n = surfNormal(surf, u, v);
    const t = (u - uMid) / uHalf;
    const d = 0.02 + 0.035 * (1 - t * t);
    const up = V(0, 1, 0).addScaledVector(n, -n.y);
    if (up.lengthSq() < 1e-8) up.set(0, 1, 0);
    up.normalize();
    const a = p.clone().addScaledVector(n, 0.001);
    const b = p.clone().addScaledVector(n, 0.001 + d);
    const c = b.clone().addScaledVector(up, -0.008);
    const e = a.clone().addScaledVector(up, -0.008);
    stations.push({ a, b, c, e, n, up });
  }
  const quads = [], hints = [];
  for (let i = 0; i < N; i++) {
    const s0 = stations[i], s1 = stations[i + 1];
    quads.push([s0.a, s0.b, s1.b, s1.a]); hints.push(s0.up.clone().add(s1.up).normalize());
    quads.push([s0.b, s0.c, s1.c, s1.b]); hints.push(s0.n.clone().add(s1.n).normalize());
    quads.push([s0.c, s0.e, s1.e, s1.c]); hints.push(s0.up.clone().add(s1.up).normalize().negate());
    quads.push([s0.e, s0.a, s1.a, s1.e]); hints.push(s0.n.clone().add(s1.n).normalize().negate());
  }
  const s0 = stations[0], sN = stations[N];
  const t0 = stations[1].a.clone().sub(stations[0].a).normalize();
  const tN = stations[N].a.clone().sub(stations[N - 1].a).normalize();
  quads.push([s0.a, s0.e, s0.c, s0.b]); hints.push(t0.clone().negate());
  quads.push([sN.a, sN.b, sN.c, sN.e]); hints.push(tN);
  return quadGeo(quads, hints);
}

// ---------------------------------------------------------------------------
// shared sweep profiles  [outward, up]
// ---------------------------------------------------------------------------
const FRAME_PROFILE = [
  [-0.0015, -0.0045], [0.0045, -0.0045], [0.0060, -0.0030],
  [0.0060, 0.0030], [0.0045, 0.0045], [-0.0015, 0.0045],
];
const SLAT_PROFILE = [
  [-0.0015, -0.0020], [0.0040, -0.0020], [0.0060, -0.0008],
  [0.0060, 0.0008], [0.0040, 0.0020], [-0.0015, 0.0020],
];
const TRIM_PROFILE = [[0, -0.012], [0.006, -0.012], [0.006, 0.012], [0, 0.012]];
const VANE_PROFILE = [[0, -0.004], [0.005, -0.004], [0.005, 0.004], [0, 0.004]];
const RIB_PROFILE = [[-0.03, -0.015], [0, -0.015], [0, 0.015], [-0.03, 0.015]];
const CURTAIN_PROFILE = [[0, -0.006], [0.006, -0.006], [0.006, 0.006], [0, 0.006]];

// ---------------------------------------------------------------------------
// 1. bonnet
// ---------------------------------------------------------------------------
function buildBonnet() {
  const group = new THREE.Group();
  group.name = 'bonnet';

  const panel = skinPanel({ ...SURF.bonnet, outer: OUT.bonnet, flange: 0.02, maxEdge: 0.022 });
  group.add(mesh(panel.front, M.paint, 'bonnet-outer'));
  group.add(mesh(panel.back, M.paintInner, 'bonnet-inner-face'));

  const bb = bbox2(OUT.bonnet);
  const w = bb.b1 - bb.b0;
  const zMid = (bb.b0 + bb.b1) / 2;

  // Inner reinforcement frame, 18 mm below the outer skin, with two big cut-outs.
  const innerSurf = SURF.offset(SURF.bonnet, -0.018);
  const am = 0.16 * bb.w, bm = 0.16 * w;
  const a0 = bb.a0 + am, a1 = bb.a1 - am;
  const h0 = bb.b0 + bm, h3 = bb.b1 - bm;
  const spine = 0.05;
  const holes = [
    roundPoly([[a0, h0], [a1, h0], [a1, zMid - spine], [a0, zMid - spine]], 0.05),
    roundPoly([[a0, zMid + spine], [a1, zMid + spine], [a1, h3], [a0, h3]], 0.05),
  ];
  const inner = skinPanel({ ...innerSurf, outer: OUT.bonnet, holes, flange: 0.012, maxEdge: 0.05 });
  group.add(mesh(mergeGeos([inner.front, inner.back]), M.ecoatDark, 'bonnet-reinforcement'));

  // Hinges at the rear edge.
  const hingeGeos = [];
  for (const b of [bb.b0 + 0.25 * w, bb.b0 + 0.75 * w]) {
    const fr = surfaceFrame(SURF.bonnet, bb.a0 + 0.05 * bb.w, b);
    const base = box(0.055, 0.014, 0.032, 0.003);
    base.applyMatrix4(frameMatrix(fr, -0.034));
    hingeGeos.push(base);
    const pin = cyl(0.005, 0.036, { axis: 'y', segs: seg(16) });
    pin.applyMatrix4(frameMatrix(fr, -0.030));
    hingeGeos.push(pin);
  }
  group.add(mesh(mergeGeos(hingeGeos), M.darkSteel, 'bonnet-hinges'));

  // Latch at the front edge.
  const latchFr = surfaceFrame(SURF.bonnet, bb.a1 - 0.05 * bb.w, zMid);
  const latch = box(0.03, 0.008, 0.022, 0.002);
  latch.applyMatrix4(frameMatrix(latchFr, -0.020));
  const latchPin = cyl(0.004, 0.026, { axis: 'y', segs: seg(12) });
  latchPin.applyMatrix4(frameMatrix(latchFr, -0.017));
  group.add(mesh(mergeGeos([latch, latchPin]), M.darkSteel, 'bonnet-latch'));

  // Two washer nozzles near the cowl.
  const nozGeos = [];
  for (const b of [bb.b0 + 0.38 * w, bb.b0 + 0.62 * w]) {
    const fr = surfaceFrame(SURF.bonnet, bb.a0 + 0.18 * bb.w, b);
    const base = cyl(0.007, 0.006, { axis: 'z', segs: seg(16) });
    base.applyMatrix4(frameMatrix(fr, -0.003));
    nozGeos.push(base);
    const spout = cyl(0.0025, 0.018, { axis: 'y', segs: seg(8) });
    const m = frameMatrix(fr, 0.004);
    m.multiply(new THREE.Matrix4().makeRotationX(0.6));
    spout.applyMatrix4(m);
    nozGeos.push(spout);
  }
  group.add(mesh(mergeGeos(nozGeos), M.softBlack, 'bonnet-washer-nozzles'));

  // Plain blue/white quartered roundel, radius 40 mm, on the front centre.
  const rfr = surfaceFrame(SURF.bonnet, 2.09, 0);
  const rm = frameMatrix(rfr, 0.0015);
  const rim = cyl(0.040, 0.0026, { axis: 'z', segs: seg(48), bevel: 0.0006 });
  const blue = mergeGeos([
    new THREE.CircleGeometry(0.0365, seg(12), 0, Math.PI / 2),
    new THREE.CircleGeometry(0.0365, seg(12), Math.PI, Math.PI / 2),
  ]);
  const white = mergeGeos([
    new THREE.CircleGeometry(0.0365, seg(12), Math.PI / 2, Math.PI / 2),
    new THREE.CircleGeometry(0.0365, seg(12), Math.PI * 1.5, Math.PI / 2),
  ]);
  blue.translate(0, 0, 0.0014);
  white.translate(0, 0, 0.0014);
  planarUV(rim); planarUV(blue); planarUV(white);
  rim.applyMatrix4(rm); blue.applyMatrix4(rm); white.applyMatrix4(rm);
  group.add(mesh(rim, M.machinedAlu, 'bonnet-roundel-rim'));
  group.add(mesh(blue, M.paint, 'bonnet-roundel-blue'));
  group.add(mesh(white, M.ceramic, 'bonnet-roundel-white'));

  return {
    id: 'bonnet',
    pieces: [{ group, side: 0 }],
    anchor: surfPoint(SURF.bonnet, 1.5, 0.35),
  };
}

// ---------------------------------------------------------------------------
// 2. front wings (right piece then left piece)
// ---------------------------------------------------------------------------
function buildWings() {
  const base = [];
  const panel = skinPanel({ ...SURF.side, outer: OUT.wing, holes: [OUT.wingVent], flange: 0.014, maxEdge: 0.019 });
  base.push({ geo: panel.front, mat: M.paint, name: 'wing-outer' });
  base.push({ geo: panel.back, mat: M.paintInner, name: 'wing-inner-face' });

  // Recessed gloss-black vent insert.
  const vent = patchGeo(SURF.side, OUT.wingVent, -0.012, 0.97);
  if (vent) base.push({ geo: vent, mat: M.glossBlack, name: 'wing-vent-insert' });

  // One angled bar across the vent.
  const vb = bbox2(OUT.wingVent);
  const vfr = surfaceFrame(SURF.side, vb.ca, vb.cb);
  const bar = box(Math.max(0.03, vb.w * 0.8), 0.012, 0.008, 0.002);
  const bm = frameMatrix(vfr, -0.006);
  bm.multiply(new THREE.Matrix4().makeRotationZ(0.5));
  bar.applyMatrix4(bm);
  base.push({ geo: bar, mat: M.glossBlack, name: 'wing-vent-bar' });

  // Inner flange / wheel-arch edge.
  const wheel = { x: 1.4285, y: 0.3375 };
  const sel = archEdgePoints(OUT.wing, wheel, 0.4);
  if (sel.length > 2) {
    base.push({ geo: archFlange(sel, wheel, 0.028), mat: M.paintInner, name: 'wing-arch-flange' });
  }

  // Mounting tabs along the top edge.
  const wb = bbox2(OUT.wing);
  const tabGeos = [];
  for (const f of [0.2, 0.4, 0.6, 0.8]) {
    const fr = surfaceFrame(SURF.side, wb.a0 + wb.w * f, wb.b1 - 0.015);
    const t = box(0.035, 0.012, 0.025, 0.002);
    t.applyMatrix4(frameMatrix(fr, -0.020));
    tabGeos.push(t);
  }
  base.push({ geo: mergeGeos(tabGeos), mat: M.ecoatDark, name: 'wing-tabs' });

  const right = new THREE.Group(); right.name = 'front-wing-right';
  const left = new THREE.Group(); left.name = 'front-wing-left';
  for (const b of base) {
    right.add(mesh(b.geo, b.mat, b.name));
    left.add(mesh(mirrorZ(b.geo), b.mat, b.name));
  }
  const anchor = surfPoint(SURF.side, wb.ca, wb.b0 + 0.75 * wb.h);
  return [{
    id: 'front-wings',
    pieces: [{ group: right, side: 1 }, { group: left, side: -1 }],
    anchor,
  }];
}

// ---------------------------------------------------------------------------
// 3. front bumper
// ---------------------------------------------------------------------------
function buildBumper() {
  const group = new THREE.Group();
  group.name = 'front-bumper';

  const panel = skinPanel({ ...SURF.front, outer: OUT.frontBumper, holes: OUT.frontHoles, flange: 0.02, maxEdge: 0.03 });
  group.add(mesh(panel.front, M.paint, 'bumper-outer'));
  group.add(mesh(panel.back, M.paintInner, 'bumper-inner-face'));

  const bb = bbox2(OUT.frontBumper);
  const uMid = bb.ca, uHalf = bb.w / 2;
  const holeBoxes = OUT.frontHoles.map((h) => ({ b: bbox2(h), c: centroid2(h) }));

  // Recessed openings: honeycomb screen, dark back plate, funnel wall, vanes.
  const screenGeos = [], darkGeos = [], vaneGeos = [];
  for (const hole of OUT.frontHoles) {
    const sc = patchGeo(SURF.front, hole, -0.035, 0.985);
    if (sc) screenGeos.push(sc);
    const bk = patchGeo(SURF.front, hole, -0.085, 1.0);
    if (bk) darkGeos.push(bk);
    const sk = skirtGeo(SURF.front, hole, 0.0, -0.035, 0.985);
    if (sk) darkGeos.push(sk);

    const hb = bbox2(hole);
    for (const f of [-0.22, 0, 0.22]) {
      const v = hb.cb + f * hb.h;
      const a0 = hb.a0 + 0.1 * hb.w, a1 = hb.a1 - 0.1 * hb.w;
      const pts = [], nrm = [];
      const slant = 0.05 * hb.h;
      for (let j = 0; j <= 8; j++) {
        const a = a0 + (a1 - a0) * j / 8;
        const vv = v + slant * (j / 8 - 0.5);
        const n = surfNormal(SURF.front, a, vv);
        pts.push(surfPoint(SURF.front, a, vv).addScaledVector(n, -0.020));
        nrm.push(n);
      }
      vaneGeos.push(sweepStrip(pts, nrm, VANE_PROFILE));
    }
  }

  // Air-curtain slots at the outer edges.
  for (const s of [-1, 1]) {
    const u = uMid + s * (uHalf - 0.05);
    const v0 = bb.b0 + 0.10 * bb.h, v1 = bb.b0 + 0.32 * bb.h;
    const pts = [], nrm = [];
    for (let j = 0; j <= 6; j++) {
      const v = v0 + (v1 - v0) * j / 6;
      const n = surfNormal(SURF.front, u, v);
      pts.push(surfPoint(SURF.front, u, v).addScaledVector(n, -0.020));
      nrm.push(n);
    }
    vaneGeos.push(sweepStrip(pts, nrm, CURTAIN_PROFILE));
    const slot = patchGeo(SURF.front, roundedRect(u - 0.02, v0, u + 0.02, v1, 0.008), -0.030, 1.0);
    if (slot) darkGeos.push(slot);
  }

  if (screenGeos.length) group.add(mesh(mergeGeos(screenGeos), M.mesh, 'bumper-mesh-screens'));
  if (darkGeos.length) group.add(mesh(mergeGeos(darkGeos), M.softBlack, 'bumper-recess-walls'));
  if (vaneGeos.length) group.add(mesh(mergeGeos(vaneGeos), M.glossBlack, 'bumper-vanes'));

  // Parking sensors (six), skipping any that would land in an opening.
  const discGeos = [], ringGeos = [];
  const cands = [];
  for (const v of [0.04, 0.10, 0.16, 0.22, 0.30]) {
    for (const f of [-0.62, -0.22, 0.22, 0.62]) cands.push([uMid + f * uHalf, bb.b0 + v * bb.h]);
  }
  let placed = 0;
  for (const [a, b] of cands) {
    if (placed >= 6) break;
    if (insideAnyHole(a, b, holeBoxes, 0.03)) continue;
    const fr = surfaceFrame(SURF.front, a, b);
    const d = cyl(0.011, 0.0025, { axis: 'z', segs: seg(20), bevel: 0.0004 });
    d.applyMatrix4(frameMatrix(fr, 0.0008));
    planarUV(d);
    discGeos.push(d);
    const r = ring(0.011, 0.0135, 0.0015, { axis: 'z', segs: seg(20) });
    r.applyMatrix4(frameMatrix(fr, 0.0002));
    ringGeos.push(r);
    placed++;
  }
  if (discGeos.length) group.add(mesh(mergeGeos(discGeos), M.paint, 'bumper-parking-sensors'));
  if (ringGeos.length) group.add(mesh(mergeGeos(ringGeos), M.glossBlack, 'bumper-sensor-rings'));

  // Tow-eye cover.
  const teFr = surfaceFrame(SURF.front, uMid + 0.45 * uHalf, bb.b0 + 0.05 * bb.h);
  const cover = plate(roundedRect(-0.045, -0.025, 0.045, 0.025, 0.008), 0.003, { axis: 'z', bevel: 0.0008 });
  cover.applyMatrix4(frameMatrix(teFr, 0.001));
  group.add(mesh(cover, M.satinBlack, 'bumper-tow-eye-cover'));
  const recess = cyl(0.008, 0.0015, { axis: 'z', segs: seg(16) });
  recess.applyMatrix4(frameMatrix(teFr, 0.0025));
  group.add(mesh(recess, M.glossBlack, 'bumper-tow-eye-recess'));

  // Lower black trim.
  const trimPts = [], trimN = [];
  const vTrim = bb.b0 + 0.012;
  for (let j = 0; j <= 40; j++) {
    const u = bb.a0 + 0.01 + (bb.w - 0.02) * j / 40;
    const n = surfNormal(SURF.front, u, vTrim);
    trimPts.push(surfPoint(SURF.front, u, vTrim).addScaledVector(n, 0.004));
    trimN.push(n);
  }
  group.add(mesh(sweepStrip(trimPts, trimN, TRIM_PROFILE), M.satinBlack, 'bumper-lower-trim'));

  // Carbon front splitter.
  const split = splitterGeo(SURF.front, bb, 48);
  planarUV(split);
  group.add(mesh(split, M.carbon, 'bumper-front-splitter'));

  // Upturned corner winglets.
  const wingGeos = [];
  for (const s of [-1, 1]) {
    const u = uMid + s * (uHalf - 0.04);
    const fr = surfaceFrame(SURF.front, u, bb.b0 + 0.01);
    const t = (u - uMid) / uHalf;
    const d = 0.02 + 0.035 * (1 - t * t);
    const base = fr.p.clone().addScaledVector(fr.n, 0.001 + d);
    const up = V(0, 1, 0).addScaledVector(fr.n, -fr.n.y).normalize();
    const X = fr.n.clone(), Y = up.clone(), Z = new THREE.Vector3().crossVectors(X, Y).normalize();
    const m = new THREE.Matrix4().makeBasis(X, Y, Z);
    m.setPosition(base);
    const wing = plate([[0, 0], [0.05, 0], [0.05, 0.028], [0.015, 0.022]], 0.004, { axis: 'z', bevel: 0.0008 });
    wing.applyMatrix4(m);
    planarUV(wing);
    wingGeos.push(wing);
  }
  group.add(mesh(mergeGeos(wingGeos), M.carbon, 'bumper-splitter-winglets'));

  // Anchor beside the outermost opening.
  let best = null;
  for (const { c } of holeBoxes) if (!best || Math.abs(c.a) > Math.abs(best.a)) best = c;
  const anchor = best
    ? surfPoint(SURF.front, best.a + Math.sign(best.a) * 0.05, best.b)
    : surfPoint(SURF.front, uMid + 0.5 * uHalf, bb.cb);
  return { id: 'front-bumper', pieces: [{ group, side: 0 }], anchor };
}

// ---------------------------------------------------------------------------
// 4. twin kidney grille
// ---------------------------------------------------------------------------
function buildGrille() {
  const group = new THREE.Group();
  group.name = 'grille';
  const kidneys = [OUT.kidney, mirrorFront(OUT.kidney)];
  const frameGeos = [], slatGeos = [], backGeos = [], ribGeos = [];
  let vMin = Infinity, vMax = -Infinity;

  for (const loop of kidneys) {
    const bb = bbox2(loop);
    vMin = Math.min(vMin, bb.b0);
    vMax = Math.max(vMax, bb.b1);

    // Gloss-black tube-like surround, 9 mm wide, 6 mm proud.
    const pts = sampleLoop(loop, seg(72));
    const p3 = [], n3 = [];
    for (const [a, b] of pts) {
      p3.push(surfPoint(SURF.front, a, b));
      n3.push(surfNormal(SURF.front, a, b));
    }
    frameGeos.push(sweepStrip(p3, n3, FRAME_PROFILE));

    // Dark back plate far behind so one cannot see through at an angle.
    const bk = patchGeo(SURF.front, loop, -0.09, 1.08);
    if (bk) backGeos.push(bk);

    // 8 horizontal double slats, recessed 14 mm, clipped to the outline.
    const v0 = bb.b0 + 0.012, v1 = bb.b1 - 0.012;
    for (let i = 0; i < 8; i++) {
      const v = v0 + (v1 - v0) * i / 7;
      for (const dv of [-0.004, 0.004]) {
        const span = loopSpanAtV(loop, v + dv);
        if (!span || span[1] - span[0] < 0.02) continue;
        const sp = [], sn = [];
        for (let j = 0; j <= 10; j++) {
          const a = span[0] + (span[1] - span[0]) * j / 10;
          const n = surfNormal(SURF.front, a, v + dv);
          sp.push(surfPoint(SURF.front, a, v + dv).addScaledVector(n, -0.014));
          sn.push(n);
        }
        slatGeos.push(sweepStrip(sp, sn, SLAT_PROFILE));
      }
    }
  }

  // Vertical centre rib behind the slats.
  {
    const u = U_NOSE;
    const pts = [], n3 = [];
    for (let j = 0; j <= 8; j++) {
      const v = vMin + (vMax - vMin) * j / 8;
      const n = surfNormal(SURF.front, u, v);
      pts.push(surfPoint(SURF.front, u, v).addScaledVector(n, -0.02));
      n3.push(n);
    }
    ribGeos.push(sweepStrip(pts, n3, RIB_PROFILE));
  }

  if (backGeos.length) group.add(mesh(mergeGeos(backGeos), M.softBlack, 'grille-back-plates'));
  if (ribGeos.length) group.add(mesh(mergeGeos(ribGeos), M.glossBlack, 'grille-centre-rib'));
  if (frameGeos.length) group.add(mesh(mergeGeos(frameGeos), M.glossBlack, 'grille-frames'));
  if (slatGeos.length) group.add(mesh(mergeGeos(slatGeos), M.glossBlack, 'grille-slats'));

  // Radar / sensor cover between the kidneys, at mid height.
  const rfr = surfaceFrame(SURF.front, U_NOSE, (vMin + vMax) / 2);
  const radar = plate(roundedRect(-0.035, -0.016, 0.035, 0.016, 0.008), 0.006, { axis: 'z', bevel: 0.001 });
  radar.applyMatrix4(frameMatrix(rfr, -0.012));
  group.add(mesh(radar, M.satinBlack, 'grille-radar-cover'));

  // Three-colour accent on the top slat of the right kidney.
  const rb = bbox2(OUT.kidney);
  const topV = rb.b1 - 0.016;
  const span = loopSpanAtV(OUT.kidney, topV);
  if (span) {
    const afr = surfaceFrame(SURF.front, span[1] - 0.035, topV);
    const mats = [M.caliperBlue, M.leatherBlue, M.red];
    for (let i = 0; i < 3; i++) {
      const b = box(0.011, 0.0035, 0.0015, 0.0005);
      const m = frameMatrix(afr, -0.0075);
      m.multiply(new THREE.Matrix4().makeTranslation(-0.012 * i, 0, 0));
      b.applyMatrix4(m);
      group.add(mesh(b, mats[i], 'grille-accent-' + i));
    }
  }

  // Anchor on the right kidney frame, at its top point.
  let top = null;
  for (const [a, b] of OUT.kidney) if (!top || b > top[1]) top = [a, b];
  const anchor = surfPoint(SURF.front, top[0], top[1])
    .addScaledVector(surfNormal(SURF.front, top[0], top[1]), 0.006);
  return { id: 'grille', pieces: [{ group, side: 0 }], anchor };
}

// ---------------------------------------------------------------------------
// entry point
// ---------------------------------------------------------------------------
export function buildBodyFront() {
  return [
    buildBonnet(),
    ...buildWings(),
    buildBumper(),
    buildGrille(),
  ];
}
