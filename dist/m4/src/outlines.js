import * as THREE from 'three';
import {
  U_NOSE, U_TAIL, ARCH, skinPoint, skinNormal, edge, edgeAtX,
  sideUV, frontUV, rearUV, bonnetPoint, bonnetNormal,
  deckPoint, deckNormal, glassPoint, glassNormal, glassQ, glassQz, railQ
} from './bodyshape.js';
import { mapLoop, clipHalf } from './skin.js';
import { clamp, lerp } from './geo.js';

// ---------------------------------------------------------------------------
// Surfaces and 2D outlines for the body panels.  Pure data / functions:
// no meshes, no materials, no clock, no rng.
// ---------------------------------------------------------------------------

const UN = U_NOSE, UT = U_TAIL;
const D2R = Math.PI / 180;

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _e = { y: 0, z: 0, u: 0 };
const _e2 = { y: 0, z: 0, u: 0 };

// --- surfaces -------------------------------------------------------------
export function offset(surf, d) {
  const nn = new THREE.Vector3();
  return {
    point(a, b, target) {
      const p = surf.point(a, b, target || new THREE.Vector3());
      const n = surf.normal(a, b, nn);
      p.x += d * n.x; p.y += d * n.y; p.z += d * n.z;
      return p;
    },
    normal(a, b, target) { return surf.normal(a, b, target); }
  };
}

export const SURF = {
  side: {
    point(u, v, t) { return skinPoint(u, v, t); },
    normal(u, v, t) { return skinNormal(u, v, t); }
  },
  front: {
    point(a, b, t) {
      if (a <= UN) return skinPoint(a, b, t);
      const p = skinPoint(2 * UN - a, b, t);
      p.z = -p.z; return p;
    },
    normal(a, b, t) {
      if (a <= UN) return skinNormal(a, b, t);
      const n = skinNormal(2 * UN - a, b, t);
      n.z = -n.z; return n;
    }
  },
  rear: {
    point(a, b, t) {
      if (a >= UT) return skinPoint(a, b, t);
      const p = skinPoint(2 * UT - a, b, t);
      p.z = -p.z; return p;
    },
    normal(a, b, t) {
      if (a >= UT) return skinNormal(a, b, t);
      const n = skinNormal(2 * UT - a, b, t);
      n.z = -n.z; return n;
    }
  },
  bonnet: {
    point(x, z, t) { return bonnetPoint(x, z, t); },
    normal(x, z, t) { return bonnetNormal(x, z, t); }
  },
  deck: {
    point(x, z, t) { return deckPoint(x, z, t); },
    normal(x, z, t) { return deckNormal(x, z, t); }
  },
  cabin: {
    point(x, q, t) { return glassPoint(x, q, t); },
    normal(x, q, t) { return glassNormal(x, q, t); }
  },
  top: {
    point(x, s, t) {
      if (s <= 1) return glassPoint(x, s, t);
      const p = glassPoint(x, 2 - s, t);
      p.z = -p.z; return p;
    },
    normal(x, s, t) {
      if (s <= 1) return glassNormal(x, s, t);
      const n = glassNormal(x, 2 - s, t);
      n.z = -n.z; return n;
    }
  }
};
SURF.offset = offset;

// --- small helpers --------------------------------------------------------
export function vAt(u, y) {
  skinPoint(u, 0, _v); const y0 = _v.y;
  skinPoint(u, 7, _v); const y1 = _v.y;
  y = clamp(y, y0, y1);
  if (y <= y0) return 0;
  if (y >= y1) return 7;
  let lo = 0, hi = 7;
  for (let k = 0; k < 40; k++) {
    const m = 0.5 * (lo + hi);
    skinPoint(u, m, _v);
    if (_v.y < y) lo = m; else hi = m;
  }
  return 0.5 * (lo + hi);
}

export function constY(u0, u1, y, n) {
  const out = [];
  if (n <= 1) { out.push([u0, vAt(u0, y)]); return out; }
  for (let i = 0; i < n; i++) {
    const u = lerp(u0, u1, i / (n - 1));
    out.push([u, vAt(u, y)]);
  }
  return out;
}

export function topEdge(u0, u1, n) {
  const out = [];
  if (n <= 1) { out.push([u0, 7]); return out; }
  for (let i = 0; i < n; i++) out.push([lerp(u0, u1, i / (n - 1)), 7]);
  return out;
}

function lineUV(a, b, n) {
  const out = [];
  if (n <= 1) { out.push([a[0], a[1]]); return out; }
  for (let i = 0; i < n; i++) out.push([lerp(a[0], b[0], i / (n - 1)), lerp(a[1], b[1], i / (n - 1))]);
  return out;
}

function pushSeg(out, seg) {
  for (let i = 0; i < seg.length; i++) {
    if (i === 0 && out.length > 0) {
      const a = out[out.length - 1], b = seg[0];
      if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) continue;
    }
    out.push(seg[i]);
  }
}

function joinSegs(segs) {
  const out = [];
  for (const s of segs) pushSeg(out, s);
  return out;
}

function mapOpenDense(points, fn, steps) {
  steps = steps || 8;
  const out = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p0 = points[i];
    if (i === n - 1) { const q = fn(p0[0], p0[1]); out.push([q[0], q[1]]); break; }
    const p1 = points[i + 1];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const q = fn(lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t));
      out.push([q[0], q[1]]);
    }
  }
  return out;
}

function archXY(arch, a) {
  return [arch.x + arch.r * Math.cos(a), arch.y + arch.r * Math.sin(a)];
}
function archUV(arch, a0, a1, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = lerp(a0, a1, i / (n - 1));
    const p = archXY(arch, a);
    const uv = sideUV(p[0], p[1]);
    out.push([uv[0], uv[1]]);
  }
  return out;
}

function uAtZTop(z) {
  let lo = UT, hi = -1.55;
  for (let k = 0; k < 40; k++) {
    const m = 0.5 * (lo + hi);
    const p = skinPoint(m, 7, _v);
    if (p.z < z) lo = m; else hi = m;
  }
  return 0.5 * (lo + hi);
}
function uAtZV0(z) {
  let lo = UT, hi = -1.55;
  for (let k = 0; k < 40; k++) {
    const m = 0.5 * (lo + hi);
    const p = skinPoint(m, 0, _v);
    if (p.z < z) lo = m; else hi = m;
  }
  return 0.5 * (lo + hi);
}

// --- open/closed view mapping --------------------------------------------
export function side(points) { return mapLoop(points, (x, y) => sideUV(x, y)); }
export function frontView(points) { return mapLoop(points, (z, y) => frontUV(z, y)); }
export function rearView(points) { return mapLoop(points, (z, y) => rearUV(z, y)); }

export function unfoldFront(rightOpen) {
  const out = rightOpen.slice();
  for (let i = rightOpen.length - 2; i >= 1; i--) out.push([2 * UN - rightOpen[i][0], rightOpen[i][1]]);
  return out;
}
export function unfoldRear(rightOpen) {
  const out = rightOpen.slice();
  for (let i = rightOpen.length - 2; i >= 1; i--) out.push([2 * UT - rightOpen[i][0], rightOpen[i][1]]);
  return out;
}
export function unfoldTop(rightOpen) {
  const out = rightOpen.slice();
  for (let i = rightOpen.length - 2; i >= 1; i--) out.push([rightOpen[i][0], 2 - rightOpen[i][1]]);
  return out;
}
export function mirrorFront(loop) { return loop.map(p => [2 * UN - p[0], p[1]]); }
export function mirrorRear(loop) { return loop.map(p => [2 * UT - p[0], p[1]]); }

// --- gentle corner rounding ----------------------------------------------
function filletCorner(p0, p1, p2, r) {
  let v1x = p0[0] - p1[0], v1y = p0[1] - p1[1];
  let v2x = p2[0] - p1[0], v2y = p2[1] - p1[1];
  const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
  if (l1 < 1e-9 || l2 < 1e-9) return [p1];
  v1x /= l1; v1y /= l1; v2x /= l2; v2y /= l2;
  const dot = clamp(v1x * v2x + v1y * v2y, -1, 1);
  const theta = Math.acos(dot);
  if (theta < 1e-4) return [p1];
  let d = r / Math.tan(theta * 0.5);
  d = Math.min(d, l1 * 0.45, l2 * 0.45);
  const ax = p1[0] + d * v1x, ay = p1[1] + d * v1y;
  const bx = p1[0] + d * v2x, by = p1[1] + d * v2y;
  const out = [];
  const steps = 3;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps, it = 1 - t;
    out.push([
      it * it * ax + 2 * it * t * p1[0] + t * t * bx,
      it * it * ay + 2 * it * t * p1[1] + t * t * by
    ]);
  }
  return out;
}
function filletClosed(pts, r) {
  const n = pts.length;
  if (n < 3 || r <= 0) return pts.slice();
  const out = [];
  for (let i = 0; i < n; i++) {
    const seg = filletCorner(pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n], r);
    for (const p of seg) out.push(p);
  }
  return out;
}
function filletOpen(pts, r) {
  const n = pts.length;
  if (n < 3 || r <= 0) return pts.slice();
  const out = [pts[0]];
  for (let i = 1; i < n - 1; i++) {
    const seg = filletCorner(pts[i - 1], pts[i], pts[i + 1], r);
    for (const p of seg) out.push(p);
  }
  out.push(pts[n - 1]);
  return out;
}

// --- raw view polygons ----------------------------------------------------
const HL = [[.330, .712], [.550, .738], [.740, .776], [.800, .778], [.788, .716], [.620, .655], [.420, .640], [.338, .660]];
const KID = [[.038, .728], [.215, .742], [.268, .700], [.264, .500], [.218, .388], [.125, .356], [.058, .384], [.036, .480]];
const IS = [[.470, .455], [.690, .505], [.785, .535], [.805, .420], [.755, .280], [.455, .280], [.432, .360]];
const TAIL = [[.385, .905], [.600, .925], [.790, .930], [.866, .915], [.872, .868], [.845, .815], [.720, .800], [.600, .815], [.500, .850], [.390, .868]];

export const VIEW = {
  headlight: filletClosed(HL, .016),
  kidney: filletClosed(KID, .028),
  intakeSide: filletClosed(IS, .022),
  tail: filletClosed(TAIL, .014)
};

// --- arch angles ----------------------------------------------------------
const A_WB = 31 * D2R;
const A_285F = 189 * D2R;
const A_0F_front = -26.2 * D2R;
const A_0F_rear = 206.2 * D2R;
const A_SB = 158 * D2R;
const A_285R = -9.2 * D2R;
const A_0R_front = -23.9 * D2R;
const A_0R_rear = 203.9 * D2R;

const ZS = edgeAtX(.800, _e).z;

// --- OUT ------------------------------------------------------------------
export const OUT = {};

// front view holes
OUT.headlight = frontView(VIEW.headlight);
OUT.kidney = frontView(VIEW.kidney);
OUT.intakeSide = frontView(VIEW.intakeSide);

// lower intake notch (full, unfolded front)
{
  const lowRaw = [[0, .325], [.330, .325], [.392, .285], [.372, .208], [0, .203]];
  const lowRounded = filletOpen(lowRaw, .015);
  const lowRight = mapOpenDense(lowRounded, (z, y) => frontUV(z, y), 8);
  OUT.intakeLow = unfoldFront(lowRight);
}

// front bumper (full, unfolded)
{
  const eWB = edgeAtX(1.860, _e);
  const uWB = eWB.u;
  const archEnd = archXY(ARCH.front, A_WB);
  const WBxy = [[1.860, eWB.y], [1.835, .720], [1.800, .620], archEnd];
  const WBuv = mapOpenDense(WBxy, (x, y) => sideUV(x, y), 8);
  const archFB = archUV(ARCH.front, A_WB, A_0F_front, 30);
  const uArchFB0 = archFB[archFB.length - 1][0];
  archFB[archFB.length - 1] = [uArchFB0, 0];
  const segTop = lineUV([UN, 7], [uWB, 7], 40);
  const segBot = lineUV([uArchFB0, 0], [UN, 0], 24);
  OUT.frontBumper = unfoldFront(joinSegs([segTop, WBuv, archFB, segBot]));
}
OUT.frontHoles = [
  OUT.headlight, OUT.kidney, OUT.intakeSide,
  mirrorFront(OUT.headlight), mirrorFront(OUT.kidney), mirrorFront(OUT.intakeSide),
  OUT.intakeLow
];

// shared side polylines
const eWD = edgeAtX(.800, _e2);
const WDxy = filletOpen([[.875, .285], [.826, .500], [.802, .740], [.800, eWD.y]], .02);
const WDuv = mapOpenDense(WDxy, (x, y) => sideUV(x, y), 8);

const eDS = edgeAtX(-.440, _e2);
const DSxy = filletOpen([[-.462, .285], [-.515, .600], [-.478, .800], [-.440, eDS.y]], .02);
const DSuv = mapOpenDense(DSxy, (x, y) => sideUV(x, y), 8);

const archSB = archXY(ARCH.rear, A_SB);
const SBxy = filletOpen([archSB, [-1.900, .640], [-1.985, .745]], .02);
const SBuv = mapOpenDense(SBxy, (x, y) => sideUV(x, y), 8);

// wing
{
  const uWB = edgeAtX(1.860, _e).u;
  const segs = [];
  pushSeg(segs, topEdge(.800, uWB, 40));
  const eWB = edgeAtX(1.860, _e2);
  const archEnd = archXY(ARCH.front, A_WB);
  const WBxy2 = [[1.860, eWB.y], [1.835, .720], [1.800, .620], archEnd];
  pushSeg(segs, mapOpenDense(WBxy2, (x, y) => sideUV(x, y), 8));
  pushSeg(segs, archUV(ARCH.front, A_WB, A_285F, 34));
  const p189 = sideUV(...archXY(ARCH.front, A_285F));
  const segBot = constY(p189[0], .875, .285, 20);
  segBot[0] = [p189[0], p189[1]];
  pushSeg(segs, segBot);
  pushSeg(segs, WDuv);
  OUT.wing = segs;
}

// wing vent
{
  const WV = [[.905, .560], [1.020, .500], [1.036, .620], [.985, .668], [.908, .650]];
  OUT.wingVent = side(filletClosed(WV, .010));
}

// door
{
  const segs = [];
  pushSeg(segs, WDuv);
  pushSeg(segs, topEdge(.800, -.440, 40));
  pushSeg(segs, DSuv.slice().reverse());
  const dsBot = DSuv[0];
  const segBot = constY(-.462, .875, .285, 28);
  segBot[0] = [dsBot[0], dsBot[1]];
  pushSeg(segs, segBot);
  OUT.door = segs;
}

// sill
{
  const pF0 = sideUV(...archXY(ARCH.front, A_0F_rear));
  const pF285 = sideUV(...archXY(ARCH.front, A_285F));
  const pR285 = sideUV(...archXY(ARCH.rear, A_285R));
  const pR0 = sideUV(...archXY(ARCH.rear, A_0R_front));
  const segs = [];
  const segF = archUV(ARCH.front, A_0F_rear, A_285F, 14);
  segF[0] = [pF0[0], 0];
  pushSeg(segs, segF);
  const segTop = constY(pF285[0], pR285[0], .285, 28);
  segTop[0] = [pF285[0], pF285[1]];
  pushSeg(segs, segTop);
  const segR = archUV(ARCH.rear, A_285R, A_0R_front, 14);
  segR[segR.length - 1] = [pR0[0], 0];
  pushSeg(segs, segR);
  pushSeg(segs, lineUV([pR0[0], 0], [pF0[0], 0], 28));
  OUT.sill = segs;
}

// sideRear (rear quarter, lower sheet)
{
  const pDSbot = DSuv[0];
  const pR285b = sideUV(-1.046, .285);
  const pSB = SBuv[SBuv.length - 1];
  const pCorner = rearUV(.603, .745);
  const uTop603 = uAtZTop(.603);
  const yTop603 = skinPoint(uTop603, 7, _v).y;
  const segs = [];
  pushSeg(segs, DSuv.slice().reverse());
  const segBot = constY(pDSbot[0], pR285b[0], .285, 24);
  segBot[0] = [pDSbot[0], pDSbot[1]];
  pushSeg(segs, segBot);
  pushSeg(segs, archUV(ARCH.rear, A_285R, A_SB, 34));
  pushSeg(segs, SBuv);
  const segCorner = constY(pSB[0], pCorner[0], .745, 18);
  segCorner[0] = [pSB[0], pSB[1]];
  pushSeg(segs, segCorner);
  pushSeg(segs, mapOpenDense([[.603, .745], [.603, yTop603]], (z, y) => rearUV(z, y), 8));
  pushSeg(segs, topEdge(uTop603, -.440, 40));
  OUT.sideRear = segs;
}

// rear view
{
  const lampOuterView = clipHalf(VIEW.tail, 0, .606, true);
  const lampInnerView = clipHalf(VIEW.tail, 0, .600, false);
  OUT.lampOuter = rearView(lampOuterView);
  OUT.lampInner = rearView(lampInnerView);
}

// boot face (full, unfolded rear)
{
  const uB600 = rearUV(.600, .748)[0];
  const uTop600 = uAtZTop(.600);
  const yTop600 = skinPoint(uTop600, 7, _v).y;
  const segs = [];
  pushSeg(segs, constY(UT, uB600, .748, 24));
  pushSeg(segs, mapOpenDense([[.600, .748], [.600, yTop600]], (z, y) => rearUV(z, y), 8));
  pushSeg(segs, topEdge(uTop600, UT, 24));
  OUT.bootFace = unfoldRear(segs);
}
OUT.bootHoles = [OUT.lampInner, mirrorRear(OUT.lampInner)];

// diffuser line (helper, open)
const diffLineView = [[0, .405], [.340, .412], [.625, .372], [.690, .300], [.700, skinPoint(uAtZV0(.700), 0, _v).y]];
const diffLineUV = mapOpenDense(diffLineView, (z, y) => rearUV(z, y), 8);
const uV0700 = uAtZV0(.700);

// rear bumper (full, unfolded)
{
  const uSBend = sideUV(-1.985, .742)[0];
  const segs = [];
  pushSeg(segs, constY(UT, uSBend, .742, 24));
  const SBr = SBuv.slice().reverse();
  const pSB742 = sideUV(-1.985, .742);
  SBr[0] = [pSB742[0], pSB742[1]];
  pushSeg(segs, SBr);
  const archRB = archUV(ARCH.rear, A_SB, A_0R_rear, 30);
  const uArchRB0 = archRB[archRB.length - 1][0];
  archRB[archRB.length - 1] = [uArchRB0, 0];
  pushSeg(segs, archRB);
  pushSeg(segs, lineUV([uArchRB0, 0], [uV0700, 0], 24));
  pushSeg(segs, diffLineUV.slice().reverse());
  OUT.rearBumper = unfoldRear(segs);
}

// rear slot
{
  const RS = [[.790, .430], [.816, .430], [.822, .590], [.798, .590]];
  OUT.rearSlot = rearView(filletClosed(RS, .006));
  OUT.rearSlotMirror = mirrorRear(OUT.rearSlot);
  OUT.rearSlots = [OUT.rearSlot, OUT.rearSlotMirror];
}

// diffuser (full, unfolded)
{
  const segs = [];
  pushSeg(segs, diffLineUV);
  pushSeg(segs, lineUV([uV0700, 0], [UT, 0], 24));
  OUT.diffuser = unfoldRear(segs);
}

// tip holes
{
  function circleView(cx, cy, r, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return out;
  }
  const t1 = rearView(circleView(.420, .300, .057, 28));
  const t2 = rearView(circleView(.540, .300, .057, 28));
  OUT.tipHoles = [t1, t2, mirrorRear(t1), mirrorRear(t2)];
}

// top view: bonnet
{
  const zsB = ZS;
  const segs = [];
  const rightE = [], leftE = [], rearE = [];
  const nE = 60, nR = 28;
  for (let i = 0; i < nE; i++) { const u = lerp(.800, UN, i / (nE - 1)); const e = edge(u, _v); rightE.push([e.x, e.z]); }
  for (let i = 0; i < nE; i++) { const u = lerp(UN, .800, i / (nE - 1)); const e = edge(u, _v); leftE.push([e.x, -e.z]); }
  for (let i = 0; i < nR; i++) { const z = lerp(-zsB, zsB, i / (nR - 1)); rearE.push([.885 - .085 * (z / zsB) * (z / zsB), z]); }
  pushSeg(segs, rightE);
  pushSeg(segs, leftE);
  pushSeg(segs, rearE);
  OUT.bonnet = segs;
}

// top view: deck
{
  let uDF;
  { let lo = UT, hi = UN; for (let k = 0; k < 40; k++) { const m = 0.5 * (lo + hi); const e = edge(m, _v); if (e.x < -1.872) lo = m; else hi = m; } uDF = 0.5 * (lo + hi); }
  const zsD = edge(uDF, _v).z;
  const segs = [];
  const rightE = [], leftE = [], frontE = [];
  const nE = 60, nR = 28;
  for (let i = 0; i < nE; i++) { const u = lerp(uDF, UT, i / (nE - 1)); const e = edge(u, _v); rightE.push([e.x, e.z]); }
  for (let i = 0; i < nE; i++) { const u = lerp(UT, uDF, i / (nE - 1)); const e = edge(u, _v); leftE.push([e.x, -e.z]); }
  for (let i = 0; i < nR; i++) { const z = lerp(-zsD, zsD, i / (nR - 1)); frontE.push([-1.872, z]); }
  pushSeg(segs, rightE);
  pushSeg(segs, leftE);
  pushSeg(segs, frontE);
  OUT.deck = segs;
}

// top view: cowl
{
  const zsC = ZS;
  const segs = [];
  const cFront = [], cRear = [];
  const nR = 28;
  for (let i = 0; i < nR; i++) { const z = lerp(-zsC, zsC, i / (nR - 1)); cFront.push([.885 - .085 * (z / zsC) * (z / zsC), z]); }
  for (let i = 0; i < nR; i++) { const z = lerp(.97 * zsC, -.97 * zsC, i / (nR - 1)); cRear.push([.835 - .035 * (z / zsC) * (z / zsC), z]); }
  pushSeg(segs, cFront);
  pushSeg(segs, [[.835 - .035 * .97 * .97, .97 * zsC]]);
  pushSeg(segs, cRear);
  OUT.cowl = segs;
}

// cabin side and its window opening
{
  const x0 = -1.870, x1 = .840;
  const segs = [];
  const cabBot = [], cabFront = [], cabTop = [], cabRear = [];
  const rq1 = railQ(x1), rq0 = railQ(x0);
  for (let i = 0; i < 28; i++) cabBot.push([lerp(x0, x1, i / 27), 0]);
  for (let i = 0; i < 14; i++) cabFront.push([x1, lerp(0, rq1, i / 13)]);
  for (let i = 0; i < 60; i++) { const x = lerp(x1, x0, i / 59); cabTop.push([x, railQ(x)]); }
  for (let i = 0; i < 14; i++) cabRear.push([x0, lerp(rq0, 0, i / 13)]);
  pushSeg(segs, cabBot);
  pushSeg(segs, cabFront);
  pushSeg(segs, cabTop);
  pushSeg(segs, cabRear);
  OUT.cabinSide = segs;
}
{
  const DLO = [[.630, .972], [.420, 1.078], [.220, 1.180], [.050, 1.248], [-.150, 1.288], [-.400, 1.303], [-.650, 1.292], [-.880, 1.250], [-1.060, 1.185], [-1.205, 1.100], [-1.150, 1.045], [-1.060, 1.012], [-.500, .994], [.000, .984], [.400, .973]];
  OUT.dlo = mapLoop(filletClosed(DLO, .020), (x, y) => [x, glassQ(x, y)]);
  OUT.doorGlass = clipHalf(OUT.dlo, 0, -.472, true);
  OUT.quarterGlass = clipHalf(OUT.dlo, 0, -.492, false);
}

// greenhouse panels (full, unfolded top)
function greenhouseRight(xFront, xRear, zMax) {
  const n = 30;
  function sAt(x, z) { return glassQz(x, z); }
  function solveT(fn) {
    let lo = 0, hi = 1;
    const f = (t) => { const z = t * zMax; const x = fn(z); return sAt(x, z) - railQ(x); };
    for (let k = 0; k < 40; k++) { const m = 0.5 * (lo + hi); if (f(m) > 0) lo = m; else hi = m; }
    return 0.5 * (lo + hi);
  }
  const tF = solveT(xFront), tR = solveT(xRear);
  const zF = tF * zMax, xF = xFront(zF);
  const zR = tR * zMax, xR = xRear(zR);
  const out = [];
  for (let i = 0; i < n; i++) { const t = tF * i / (n - 1); const z = t * zMax; const x = xFront(z); out.push([x, sAt(x, z)]); }
  for (let i = 1; i < n; i++) { const x = lerp(xF, xR, i / (n - 1)); out.push([x, railQ(x)]); }
  for (let i = 0; i < n; i++) { const t = tR * (1 - i / (n - 1)); const z = t * zMax; const x = xRear(z); out.push([x, sAt(x, z)]); }
  return out;
}

OUT.windscreen = unfoldTop(greenhouseRight(
  (z) => .835 - .035 * (z / ZS) * (z / ZS),
  (z) => .045 - .035 * (z / .5) * (z / .5),
  ZS
));
OUT.roof = unfoldTop(greenhouseRight(
  (z) => .041 - .035 * (z / .5) * (z / .5),
  (z) => -1.045 + .035 * (z / .5) * (z / .5),
  ZS
));
OUT.rearWindow = unfoldTop(greenhouseRight(
  (z) => -1.049 + .035 * (z / .5) * (z / .5),
  (z) => -1.850 + .015 * (z / .5) * (z / .5),
  ZS
));
