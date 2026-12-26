import * as THREE from 'three';
import { SURF, OUT, frontView, rearView } from './outlines.js';
import { skinPanel, sweepStrip } from './skin.js';
import { seg, clamp, lerp, at, mirrorZ, mergeGeos, tube, plate, box, cyl, ring, mesh, roundPoly } from './geo.js';
import { M, cloneMaterial } from './materials.js';

/* ------------------------------------------------------------------ */
/*  Small geometry helpers                                             */
/* ------------------------------------------------------------------ */

// Inward-pointing bisector normals of a closed 2D loop (param space).
function loopBisectorNormals(loop) {
  const n = loop.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = loop[i], [x2, y2] = loop[(i + 1) % n];
    area += x1 * y2 - x2 * y1;
  }
  const ccw = area > 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = loop[i], a = loop[(i - 1 + n) % n], b = loop[(i + 1) % n];
    let e1x = p[0] - a[0], e1y = p[1] - a[1];
    let e2x = b[0] - p[0], e2y = b[1] - p[1];
    const l1 = Math.hypot(e1x, e1y) || 1, l2 = Math.hypot(e2x, e2y) || 1;
    e1x /= l1; e1y /= l1; e2x /= l2; e2y /= l2;
    let nx = -e1y - e2y, ny = e1x + e2x;
    const L = Math.hypot(nx, ny) || 1;
    nx /= L; ny /= L;
    if (!ccw) { nx = -nx; ny = -ny; }
    out.push([nx, ny]);
  }
  return out;
}

// Build an indexed geometry and make sure the winding matches the stored normals.
function finishGeometry(pos, nor, uv, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const p0 = new THREE.Vector3().fromArray(pos, idx[0] * 3);
  const p1 = new THREE.Vector3().fromArray(pos, idx[1] * 3);
  const p2 = new THREE.Vector3().fromArray(pos, idx[2] * 3);
  const fn = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0));
  const vn = new THREE.Vector3().fromArray(nor, idx[0] * 3)
    .add(new THREE.Vector3().fromArray(nor, idx[1] * 3))
    .add(new THREE.Vector3().fromArray(nor, idx[2] * 3));
  if (fn.dot(vn) < 0) {
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    g.setIndex(idx);
  }
  return g;
}

// A band of width (d1-d0) lying on a surface, following a param-space loop.
function ribbonOnSurface(surf, loop, d0, d1, offset, subdiv = 0.02) {
  const n = loop.length;
  const nrm = loopBisectorNormals(loop);
  const pos = [], nor = [], uv = [], idx = [];
  const P = new THREE.Vector3(), N = new THREE.Vector3();
  let col = 0;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    const na = nrm[i], nb = nrm[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.round(len / subdiv));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const pa = a[0] + (b[0] - a[0]) * t, pb = a[1] + (b[1] - a[1]) * t;
      let nx = na[0] + (nb[0] - na[0]) * t, ny = na[1] + (nb[1] - na[1]) * t;
      const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
      for (let r = 0; r < 2; r++) {
        const d = r === 0 ? d0 : d1;
        surf.point(pa + nx * d, pb + ny * d, P);
        surf.normal(pa + nx * d, pb + ny * d, N);
        P.addScaledVector(N, offset);
        pos.push(P.x, P.y, P.z);
        nor.push(N.x, N.y, N.z);
        uv.push(col * 0.05, r);
      }
      col++;
    }
  }
  const C = col;
  for (let c = 0; c < C; c++) {
    const c2 = (c + 1) % C;
    const o0 = 2 * c, i0 = 2 * c + 1, o1 = 2 * c2, i1 = 2 * c2 + 1;
    idx.push(o0, o1, i1, o0, i1, i0);
  }
  return finishGeometry(pos, nor, uv, idx);
}

// Vertical walls of a recessed bowl between two offsets of the same outline.
function bowlWall(surf, loop, dOut, dIn, subdiv = 0.02) {
  const n = loop.length;
  const nrm = loopBisectorNormals(loop);
  const pos = [], nor = [], uv = [], idx = [];
  const P = new THREE.Vector3(), N = new THREE.Vector3();
  const da = new THREE.Vector3(), db = new THREE.Vector3(), inw = new THREE.Vector3();
  const e = 0.001;
  let col = 0;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    const na = nrm[i], nb = nrm[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.round(len / subdiv));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const pa = a[0] + (b[0] - a[0]) * t, pb = a[1] + (b[1] - a[1]) * t;
      let nx = na[0] + (nb[0] - na[0]) * t, ny = na[1] + (nb[1] - na[1]) * t;
      const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
      surf.point(pa, pb, P);
      surf.normal(pa, pb, N);
      surf.point(pa + e, pb, da); da.sub(P);
      surf.point(pa, pb + e, db); db.sub(P);
      inw.copy(da).multiplyScalar(nx).addScaledVector(db, ny).normalize();
      const pOut = P.clone().addScaledVector(N, dOut);
      const pIn = P.clone().addScaledVector(N, dIn);
      pos.push(pOut.x, pOut.y, pOut.z, pIn.x, pIn.y, pIn.z);
      nor.push(inw.x, inw.y, inw.z, inw.x, inw.y, inw.z);
      uv.push(col, 0, col, 1);
      col++;
    }
  }
  const C = col;
  for (let c = 0; c < C; c++) {
    const c2 = (c + 1) % C;
    const o0 = 2 * c, i0 = 2 * c + 1, o1 = 2 * c2, i1 = 2 * c2 + 1;
    idx.push(o0, o1, i1, o0, i1, i0);
  }
  return finishGeometry(pos, nor, uv, idx);
}

function paramBounds(loop) {
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const [a, b] of loop) {
    a0 = Math.min(a0, a); a1 = Math.max(a1, a);
    b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  return { a0, a1, b0, b1 };
}

function loopCentroid3D(surf, loop, offset = 0) {
  let a = 0, b = 0;
  for (const [x, y] of loop) { a += x; b += y; }
  a /= loop.length; b /= loop.length;
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  surf.point(a, b, p); surf.normal(a, b, n);
  return p.addScaledVector(n, offset);
}

// Right-handed frame: local x -> N, local y -> up (projected), local z -> N x up.
function surfaceFrame(pos, N, up) {
  const n = N.clone().normalize();
  const u = up.clone();
  u.addScaledVector(n, -u.dot(n));
  if (u.lengthSq() < 1e-9) {
    u.set(0, 1, 0).addScaledVector(n, -n.y);
    if (u.lengthSq() < 1e-9) u.set(1, 0, 0).addScaledVector(n, -n.x);
  }
  u.normalize();
  const z = new THREE.Vector3().crossVectors(n, u).normalize();
  return new THREE.Matrix4().makeBasis(n, u, z).setPosition(pos);
}

function orient(geo, pos, N, up) {
  geo.applyMatrix4(surfaceFrame(pos, N, up));
  return geo;
}

// Parameter b for which surf.point(a, b).z == 0 (centreline of a top surface).
function centreParam(surf, x) {
  const p = new THREE.Vector3();
  const f = (s) => { surf.point(x, s, p); return p.z; };
  let lo = -1, hi = 1, flo = f(lo), fhi = f(hi);
  if (flo * fhi > 0) {
    let best = 0, bestZ = Infinity;
    for (let i = 0; i <= 200; i++) {
      const s = lo + (hi - lo) * i / 200;
      const z = Math.abs(f(s));
      if (z < bestZ) { bestZ = z; best = s; }
    }
    return best;
  }
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2, fm = f(m);
    if (flo * fm <= 0) { hi = m; } else { lo = m; flo = fm; }
  }
  return (lo + hi) / 2;
}

// Parameter b for which surf.point(a, b).z == zTarget.
function findBForZ(surf, a, zTarget) {
  const p = new THREE.Vector3();
  const f = (b) => { surf.point(a, b, p); return p.z - zTarget; };
  let prevB = -1, prevF = f(-1);
  for (let i = 1; i <= 200; i++) {
    const b = -1 + 2 * i / 200;
    const fb = f(b);
    if (prevF * fb <= 0) {
      let a0 = prevB, a1 = b, f0 = prevF;
      for (let k = 0; k < 40; k++) {
        const m = (a0 + a1) / 2, fm = f(m);
        if (f0 * fm <= 0) a1 = m; else { a0 = m; f0 = fm; }
      }
      return (a0 + a1) / 2;
    }
    prevB = b; prevF = fb;
  }
  return 0;
}

// frontView/rearView take [[z,y],...] and return (u,v); accept both shapes.
function viewUV(fn, z, y) {
  const r = fn([[z, y]]);
  if (r && typeof r.x === 'number' && typeof r.y === 'number') return [r.x, r.y];
  const first = Array.isArray(r[0]) ? r[0] : r;
  return first;
}

// z-range (or b-range) of a param loop at a given a.
function loopSpanAtA(loop, a) {
  const bs = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = loop[i], [x2, y2] = loop[(i + 1) % n];
    if ((x1 - a) * (x2 - a) < 0) {
      const t = (a - x1) / (x2 - x1);
      bs.push(y1 + (y2 - y1) * t);
    }
  }
  if (bs.length < 2) return null;
  return [Math.min(...bs), Math.max(...bs)];
}

// The rear (min-x) edge of a deck loop, resampled and limited to |z| < zLim.
function rearEdgeCurve(loop, zLim = 0.62) {
  const pts = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.round(len / 0.01));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  let xMin = Infinity;
  for (const [x] of pts) xMin = Math.min(xMin, x);
  const sel = pts.filter(([x, z]) => x < xMin + 0.03 && Math.abs(z) < zLim);
  sel.sort((p, q) => p[1] - q[1]);
  return sel;
}

// Longest contiguous arc of a loop that lies on the bottom / outer end (L guide).
function guidePath(surf, loop, inset, offset, sideSign) {
  const n = loop.length;
  const nrm = loopBisectorNormals(loop);
  const P = new THREE.Vector3(), N = new THREE.Vector3();
  const p3 = [];
  for (let i = 0; i < n; i++) {
    const [a, b] = loop[i];
    const [nx, ny] = nrm[i];
    surf.point(a + nx * inset, b + ny * inset, P);
    surf.normal(a + nx * inset, b + ny * inset, N);
    p3.push(P.clone().addScaledVector(N, offset));
  }
  let yMin = Infinity, yMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  for (const p of p3) {
    yMin = Math.min(yMin, p.y); yMax = Math.max(yMax, p.y);
    zMin = Math.min(zMin, p.z); zMax = Math.max(zMax, p.z);
  }
  const yBand = yMin + 0.45 * (yMax - yMin);
  const zBand = sideSign > 0 ? zMax - 0.35 * (zMax - zMin) : zMin + 0.35 * (zMax - zMin);
  const flags = p3.map(p => p.y < yBand || (sideSign > 0 ? p.z > zBand : p.z < zBand));
  let bestStart = -1, bestLen = 0, start = -1, len = 0;
  for (let k = 0; k < 2 * n; k++) {
    const idx = k % n;
    if (flags[idx]) {
      if (start < 0) start = k;
      len++;
      if (len > bestLen && len <= n) { bestLen = len; bestStart = start; }
    } else { start = -1; len = 0; }
  }
  if (bestStart < 0) return [];
  const res = [];
  for (let k = 0; k < bestLen; k++) res.push(p3[(bestStart + k) % n]);
  return res;
}

/* ------------------------------------------------------------------ */
/*  Parts                                                              */
/* ------------------------------------------------------------------ */

function buildRoof() {
  const g = new THREE.Group(); g.name = 'roof';
  const carbon = skinPanel({ ...SURF.top, outer: OUT.roof, flange: 0.012, back: false });
  const liningSurf = SURF.offset(SURF.top, -0.03);
  const lining = skinPanel({ ...liningSurf, outer: OUT.roof, flange: 0.012, back: true });

  // shark-fin antenna on the centreline
  const xAnt = -0.93;
  const sAnt = centreParam(SURF.top, xAnt);
  const pAnt = new THREE.Vector3();
  SURF.top.point(xAnt, sAnt, pAnt);
  const finOutline = [[-0.87, 0], [-0.99, 0], [-0.988, 0.030], [-0.945, 0.075], [-0.878, 0.012]];
  const fin = plate(finOutline, 0.022, { axis: 'z', bevel: 0.004 });
  at(fin, { y: pAnt.y - 0.006 });

  g.add(mesh(carbon.front, M.carbon, 'roof-carbon'));
  g.add(mesh(lining.back, M.alcantara, 'roof-lining'));
  g.add(mesh(fin, M.glossBlack, 'roof-antenna'));

  const sA = centreParam(SURF.top, -0.3);
  const pA = new THREE.Vector3(), nA = new THREE.Vector3();
  SURF.top.point(-0.3, sA, pA); SURF.top.normal(-0.3, sA, nA);
  const anchor = pA.addScaledVector(nA, 0.02);
  return { id: 'roof', pieces: [{ group: g, side: 0 }], anchor };
}

function buildWindscreen() {
  const g = new THREE.Group(); g.name = 'windscreen';
  const surf = SURF.offset(SURF.top, -0.004);
  const glass = skinPanel({ ...surf, outer: OUT.windscreen, flange: 0.004, back: false });
  g.add(mesh(glass.front, M.glass, 'windscreen-glass'));
  const border = ribbonOnSurface(surf, OUT.windscreen, 0.0015, 0.0315, 0.0005);
  g.add(mesh(border, M.glossBlack, 'windscreen-border'));

  // cowl panel with fine ribs
  const cowlSurf = SURF.offset(SURF.bonnet, -0.012);
  const cowl = skinPanel({ ...cowlSurf, outer: OUT.cowl, back: false });
  const cowlGeos = [cowl.front];
  const bbC = paramBounds(OUT.cowl);
  for (let i = 0; i < 12; i++) {
    const x = bbC.a0 + 0.01 + (bbC.a1 - bbC.a0 - 0.02) * i / 11;
    const span = loopSpanAtA(OUT.cowl, x);
    if (!span) continue;
    const [z0, z1] = span;
    const pts = [];
    const P = new THREE.Vector3(), N = new THREE.Vector3();
    for (let k = 0; k <= 8; k++) {
      const z = z0 + 0.005 + (z1 - z0 - 0.01) * k / 8;
      SURF.bonnet.point(x, z, P); SURF.bonnet.normal(x, z, N);
      pts.push(P.clone().addScaledVector(N, -0.010));
    }
    cowlGeos.push(tube(pts, 0.0018, { segs: seg(12), radial: seg(6, 5) }));
  }
  g.add(mesh(mergeGeos(cowlGeos), M.softBlack, 'cowl'));

  // interior mirror + stem
  const bbW = paramBounds(OUT.windscreen);
  const xTop = bbW.a0 + 0.04;
  const sC = centreParam(SURF.top, xTop);
  const pTop = new THREE.Vector3(), nTop = new THREE.Vector3();
  SURF.top.point(xTop, sC, pTop); SURF.top.normal(xTop, sC, nTop);
  const mount = pTop.clone().addScaledVector(nTop, -0.01);
  const mirY = mount.y - 0.09;
  const mirGeo = box(0.02, 0.075, 0.20, 0.008);
  at(mirGeo, { x: mount.x, y: mirY, z: 0 });
  const mirGlass = box(0.002, 0.062, 0.185, 0.0005);
  at(mirGlass, { x: mount.x - 0.011, y: mirY, z: 0 });
  const stem = tube([mount, new THREE.Vector3(mount.x, mirY + 0.04, 0)], 0.006, { segs: seg(6), radial: seg(8, 6) });
  g.add(mesh(mirGeo, M.glossBlack, 'mirror-housing'));
  g.add(mesh(mirGlass, M.polishedSteel, 'mirror-glass'));
  g.add(mesh(stem, M.softBlack, 'mirror-stem'));

  // camera housing at the top centre
  const xCam = bbW.a0 + 0.02;
  const sCam = centreParam(SURF.top, xCam);
  const pCam = new THREE.Vector3(), nCam = new THREE.Vector3();
  SURF.top.point(xCam, sCam, pCam); SURF.top.normal(xCam, sCam, nCam);
  const camPos = pCam.clone().addScaledVector(nCam, -0.045);
  const camGeo = box(0.05, 0.035, 0.07, 0.008);
  at(camGeo, { x: camPos.x, y: camPos.y, z: 0 });
  const camLens = cyl(0.012, 0.012, { axis: 'x', segs: seg(16) });
  at(camLens, { x: camPos.x + 0.028, y: camPos.y, z: 0 });
  g.add(mesh(camGeo, M.softBlack, 'camera-housing'));
  g.add(mesh(camLens, M.lens, 'camera-lens'));

  // two wipers resting along the lower edge
  const xGlass = bbW.a1 - 0.025;
  const wiperGeos = [];
  for (const zs of [1, -1]) {
    const zBlade = zs * 0.33;
    const sB = findBForZ(SURF.top, xGlass, zBlade);
    const pB = new THREE.Vector3(), nB = new THREE.Vector3();
    SURF.top.point(xGlass, sB, pB); SURF.top.normal(xGlass, sB, nB);
    const bladePos = pB.clone().addScaledVector(nB, 0.001);
    const up = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), nB);
    const blade = box(0.010, 0.007, 0.42, 0.002);
    orient(blade, bladePos, nB, up);
    const xPivot = bbW.a1 + 0.06;
    const zPivot = zs * 0.55;
    const pP = new THREE.Vector3(), nP = new THREE.Vector3();
    SURF.bonnet.point(xPivot, zPivot, pP); SURF.bonnet.normal(xPivot, zPivot, nP);
    const pivotPos = pP.clone().addScaledVector(nP, -0.008);
    const armEnd = bladePos.clone().add(new THREE.Vector3(0, 0.01, 0));
    const arm = tube([pivotPos, armEnd], 0.005, { segs: seg(8), radial: seg(8, 6) });
    const pivotBase = cyl(0.012, 0.016, { axis: 'x', segs: seg(12) });
    orient(pivotBase, pivotPos, nP, new THREE.Vector3(0, 1, 0));
    wiperGeos.push(blade, arm, pivotBase);
  }
  g.add(mesh(mergeGeos(wiperGeos), M.satinBlack, 'wipers'));

  const anchor = loopCentroid3D(surf, OUT.windscreen, 0.008);
  return { id: 'windscreen', pieces: [{ group: g, side: 0 }], anchor };
}

function buildRearWindow() {
  const g = new THREE.Group(); g.name = 'rear-window';
  const surf = SURF.offset(SURF.top, -0.004);
  const glass = skinPanel({ ...surf, outer: OUT.rearWindow, flange: 0.004, back: false });
  g.add(mesh(glass.front, M.glass, 'rear-window-glass'));
  const border = ribbonOnSurface(surf, OUT.rearWindow, 0.0015, 0.0315, 0.0005);
  g.add(mesh(border, M.glossBlack, 'rear-window-border'));

  // twelve defroster lines
  const bb = paramBounds(OUT.rearWindow);
  const lineGeos = [];
  for (let i = 0; i < 12; i++) {
    const x = bb.a0 + 0.03 + (bb.a1 - bb.a0 - 0.06) * i / 11;
    const span = loopSpanAtA(OUT.rearWindow, x);
    if (!span) continue;
    const [s0, s1] = span;
    const pts = [];
    const P = new THREE.Vector3(), N = new THREE.Vector3();
    for (let k = 0; k <= 10; k++) {
      const s = s0 + 0.05 * (s1 - s0) + 0.9 * (s1 - s0) * k / 10;
      SURF.top.point(x, s, P); SURF.top.normal(x, s, N);
      pts.push(P.clone().addScaledVector(N, -0.0034));
    }
    lineGeos.push(tube(pts, 0.0009, { segs: seg(12), radial: seg(5, 4) }));
  }
  if (lineGeos.length) g.add(mesh(mergeGeos(lineGeos), M.glossBlack, 'rear-window-heaters'));

  const anchor = loopCentroid3D(SURF.top, OUT.rearWindow, 0.01);
  return { id: 'rear-window', pieces: [{ group: g, side: 0 }], anchor };
}

function buildBootlid() {
  const g = new THREE.Group(); g.name = 'bootlid';
  const deck = skinPanel({ ...SURF.deck, outer: OUT.deck, back: true });
  const face = skinPanel({ ...SURF.rear, outer: OUT.bootFace, holes: OUT.bootHoles, back: true });
  const paintGeos = [deck.front, face.front];
  const innerGeos = [deck.back, face.back];
  const deckFrame = ribbonOnSurface(SURF.offset(SURF.deck, -0.02), OUT.deck, 0.0, 0.035, 0.0);
  const faceFrame = ribbonOnSurface(SURF.offset(SURF.rear, -0.02), OUT.bootFace, 0.0, 0.035, 0.0);

  // blue-white quartered roundel
  const [ru, rv] = viewUV(rearView, 0, 0.93);
  const rP = new THREE.Vector3(), rN = new THREE.Vector3();
  SURF.rear.point(ru, rv, rP); SURF.rear.normal(ru, rv, rN);
  const rFrame = surfaceFrame(rP, rN, new THREE.Vector3(0, 1, 0));
  const blueParts = [], whiteParts = [];
  for (let q = 0; q < 4; q++) {
    const a0 = q * Math.PI / 2, a1 = a0 + Math.PI / 2;
    const outline = [[0, 0]];
    for (let i = 0; i <= 10; i++) {
      const a = a0 + (a1 - a0) * i / 10;
      outline.push([0.038 * Math.cos(a), 0.038 * Math.sin(a)]);
    }
    const qg = plate(outline, 0.0015, { axis: 'x', bevel: 0.0004 });
    (q % 2 === 0 ? blueParts : whiteParts).push(qg);
  }
  const blueGeo = mergeGeos(blueParts); blueGeo.applyMatrix4(rFrame);
  const whiteGeo = mergeGeos(whiteParts); whiteGeo.applyMatrix4(rFrame);
  const ringGeo = ring(0.038, 0.041, 0.0018, { axis: 'x', segs: seg(48) }); ringGeo.applyMatrix4(rFrame);
  paintGeos.push(blueGeo);

  // badge bars instead of letters
  const [bu, bv] = viewUV(rearView, 0.42, 0.88);
  const bP = new THREE.Vector3(), bN = new THREE.Vector3();
  SURF.rear.point(bu, bv, bP); SURF.rear.normal(bu, bv, bN);
  const bFrame = surfaceFrame(bP, bN, new THREE.Vector3(0, 1, 0));
  const barGeos = [];
  const barLens = [0.05, 0.035, 0.045];
  for (let i = 0; i < 3; i++) {
    const bar = box(0.002, 0.010, barLens[i], 0.0005);
    at(bar, { x: 0.002, y: 0.018 - i * 0.016, z: 0 });
    bar.applyMatrix4(bFrame);
    barGeos.push(bar);
  }

  // carbon lip spoiler along the tail edge
  let spo = null;
  const edgePts = rearEdgeCurve(OUT.deck, 0.62);
  if (edgePts.length > 1) {
    const pts3 = [], nrs3 = [];
    let edgeX = 0, edgeY = 0;
    for (const [x, z] of edgePts) {
      const p = new THREE.Vector3(), n = new THREE.Vector3();
      SURF.deck.point(x, z, p); SURF.deck.normal(x, z, n);
      pts3.push(p); nrs3.push(n);
      edgeX += p.x; edgeY += p.y;
    }
    edgeX /= pts3.length; edgeY /= pts3.length;
    const prof = [[0, 0], [0.05, 0.006], [0.048, 0.030], [0, 0.024]];
    spo = sweepStrip(pts3, nrs3, prof);
    const bbS = new THREE.Box3().setFromBufferAttribute(spo.attributes.position);
    if (!(bbS.min.x < edgeX - 0.015 && bbS.max.y > edgeY + 0.012)) {
      spo = sweepStrip(pts3, nrs3, prof.map(([o, u]) => [o, -u]));
    }
  }

  // high-mounted brake light strip at the front edge of the deck
  const bbD = paramBounds(OUT.deck);
  const xCh = bbD.a1 - 0.02;
  const pCh = new THREE.Vector3(), nCh = new THREE.Vector3();
  SURF.deck.point(xCh, 0, pCh); SURF.deck.normal(xCh, 0, nCh);
  const chGeo = box(0.012, 0.008, 0.30, 0.003);
  orient(chGeo, pCh.clone().addScaledVector(nCh, 0.003), nCh, new THREE.Vector3(1, 0, 0));

  g.add(mesh(mergeGeos(paintGeos), M.paint, 'bootlid-paint'));
  g.add(mesh(mergeGeos(innerGeos), M.paintInner, 'bootlid-inner'));
  g.add(mesh(mergeGeos([deckFrame, faceFrame]), M.ecoatDark, 'bootlid-frame'));
  g.add(mesh(whiteGeo, M.ceramic, 'bootlid-roundel-white'));
  g.add(mesh(ringGeo, M.glossBlack, 'bootlid-roundel-ring'));
  g.add(mesh(mergeGeos(barGeos), M.polishedSteel, 'bootlid-badge'));
  if (spo) g.add(mesh(spo, M.carbon, 'bootlid-spoiler'));
  g.add(mesh(chGeo, M.ledRed, 'bootlid-chmsl'));

  const anchor = rP.clone().addScaledVector(rN, 0.01);
  return { id: 'bootlid', pieces: [{ group: g, side: 0 }], anchor };
}

function buildRearBumper() {
  const g = new THREE.Group(); g.name = 'rear-bumper';
  const bumper = skinPanel({ ...SURF.rear, outer: OUT.rearBumper, holes: OUT.rearSlots, back: true });
  const paintGeos = [bumper.front];
  const innerGeos = [bumper.back];

  // black slot inserts
  const slotGeos = [];
  for (const slot of OUT.rearSlots) {
    const s = skinPanel({ ...SURF.offset(SURF.rear, -0.012), outer: slot, back: false });
    slotGeos.push(s.front);
  }

  // number plate with mono-like bars
  const [pu, pv] = viewUV(rearView, 0, 0.665);
  const pP = new THREE.Vector3(), pN = new THREE.Vector3();
  SURF.rear.point(pu, pv, pP); SURF.rear.normal(pu, pv, pN);
  const pFrame = surfaceFrame(pP, pN, new THREE.Vector3(0, 1, 0));
  const plateOutline = roundPoly([[-0.26, -0.055], [0.26, -0.055], [0.26, 0.055], [-0.26, 0.055]], 0.012, 5);
  const plateGeo = plate(plateOutline, 0.004, { axis: 'x', bevel: 0.001 });
  plateGeo.applyMatrix4(pFrame);
  const rimOutline = roundPoly([[-0.265, -0.06], [0.265, -0.06], [0.265, 0.06], [-0.265, 0.06]], 0.014, 5);
  const rimGeo = plate(rimOutline, 0.003, { axis: 'x', bevel: 0.001 });
  at(rimGeo, { x: -0.002 });
  rimGeo.applyMatrix4(pFrame);
  const barGeos = [];
  const barWidths = [0.045, 0.03, 0.05, 0.035, 0.045, 0.03];
  for (let i = 0; i < barWidths.length; i++) {
    const bar = box(0.002, 0.028, barWidths[i], 0.0005);
    at(bar, { x: 0.003, y: 0, z: -0.20 + i * 0.08 });
    bar.applyMatrix4(pFrame);
    barGeos.push(bar);
  }

  // parking sensors
  const sensorPos = [[0.60, 0.60], [-0.60, 0.60], [0.32, 0.52], [-0.32, 0.52]];
  for (const [z, y] of sensorPos) {
    const [su, sv] = viewUV(rearView, z, y);
    const sP = new THREE.Vector3(), sN = new THREE.Vector3();
    SURF.rear.point(su, sv, sP); SURF.rear.normal(su, sv, sN);
    const sGeo = cyl(0.012, 0.004, { axis: 'x', segs: seg(16) });
    orient(sGeo, sP.clone().addScaledVector(sN, 0.002), sN, new THREE.Vector3(0, 1, 0));
    paintGeos.push(sGeo);
  }

  // diffuser, carbon frame and six fins
  const diffSurf = SURF.offset(SURF.rear, -0.012);
  const diff = skinPanel({ ...diffSurf, outer: OUT.diffuser, holes: OUT.tipHoles, back: false });
  const diffFrame = ribbonOnSurface(diffSurf, OUT.diffuser, 0.0, 0.02, 0.0);
  let xRear = Infinity;
  for (const [u, v] of OUT.diffuser) {
    const p = new THREE.Vector3(); SURF.rear.point(u, v, p);
    xRear = Math.min(xRear, p.x);
  }
  const finGeos = [];
  for (const zs of [1, -1]) {
    for (const z of [0.06, 0.18, 0.30]) {
      const outline = [
        [xRear + 0.02, 0.10],
        [xRear + 0.24, 0.16],
        [xRear + 0.24, 0.24],
        [xRear + 0.02, 0.28],
      ];
      const fin = plate(outline, 0.006, { axis: 'z', bevel: 0.001 });
      at(fin, { z: zs * z });
      finGeos.push(fin);
    }
  }

  // inner tube shrouds behind the four tip holes
  const shroudGeos = [];
  for (const zs of [1, -1]) {
    for (const z of [0.42, 0.54]) {
      const sh = cyl(0.045, 0.18, { axis: 'x', rIn: 0.038, segs: seg(24) });
      at(sh, { x: -2.38, y: 0.30, z: zs * z });
      shroudGeos.push(sh);
    }
  }

  // red reflectors low at the sides
  const reflGeos = [];
  for (const zs of [1, -1]) {
    const [ru, rv] = viewUV(rearView, zs * 0.70, 0.45);
    const rP = new THREE.Vector3(), rN = new THREE.Vector3();
    SURF.rear.point(ru, rv, rP); SURF.rear.normal(ru, rv, rN);
    const refl = plate(roundPoly([[-0.05, -0.015], [0.05, -0.015], [0.05, 0.015], [-0.05, 0.015]], 0.006, 4), 0.003, { axis: 'x', bevel: 0.001 });
    orient(refl, rP.clone().addScaledVector(rN, 0.002), rN, new THREE.Vector3(0, 1, 0));
    reflGeos.push(refl);
  }

  g.add(mesh(mergeGeos(paintGeos), M.paint, 'rear-bumper-paint'));
  g.add(mesh(mergeGeos(innerGeos), M.paintInner, 'rear-bumper-inner'));
  g.add(mesh(mergeGeos([...slotGeos, rimGeo, ...barGeos, diff.front]), M.glossBlack, 'rear-bumper-gloss'));
  g.add(mesh(plateGeo, M.ceramic, 'number-plate'));
  g.add(mesh(mergeGeos([diffFrame, ...finGeos]), M.carbon, 'diffuser-carbon'));
  g.add(mesh(mergeGeos(shroudGeos), M.exhaustSteel, 'exhaust-shrouds'));
  g.add(mesh(mergeGeos(reflGeos), M.lensRed, 'reflectors'));

  const [au, av] = viewUV(rearView, 0, 0.55);
  const aP = new THREE.Vector3(), aN = new THREE.Vector3();
  SURF.rear.point(au, av, aP); SURF.rear.normal(au, av, aN);
  const anchor = aP.addScaledVector(aN, 0.01);
  return { id: 'rear-bumper', pieces: [{ group: g, side: 0 }], anchor };
}

function buildHeadlights() {
  const lensGeos = [], glossGeos = [], chromeGeos = [], ledGeos = [], paintGeos = [], steelGeos = [];
  const lensSurf = SURF.offset(SURF.front, 0.001);
  const lens = skinPanel({ ...lensSurf, outer: OUT.headlight, back: false });
  lensGeos.push(lens.front);
  const bowlSurf = SURF.offset(SURF.front, -0.055);
  const bowl = skinPanel({ ...bowlSurf, outer: OUT.headlight, back: false });
  glossGeos.push(bowl.front);
  glossGeos.push(bowlWall(SURF.front, OUT.headlight, 0.001, -0.055));

  // two LED/laser projector modules per lamp
  const moduleDefs = [[0.47, 0.690], [0.64, 0.715]];
  for (const [z, y] of moduleDefs) {
    const [mu, mv] = viewUV(frontView, z, y);
    const mP = new THREE.Vector3(), mN = new THREE.Vector3();
    SURF.front.point(mu, mv, mP); SURF.front.normal(mu, mv, mN);
    const centre = mP.clone().addScaledVector(mN, -0.035);
    const body = cyl(0.026, 0.05, { axis: 'x', segs: 6, bevel: 0.002 });
    orient(body, centre, mN, new THREE.Vector3(0, 1, 0));
    chromeGeos.push(body);
    const lensG = cyl(0.022, 0.008, { axis: 'x', segs: seg(20), bevel: 0.003 });
    orient(lensG, centre.clone().addScaledVector(mN, 0.026), mN, new THREE.Vector3(0, 1, 0));
    lensGeos.push(lensG);
    // hexagonal daytime light guide around the module
    const u1 = new THREE.Vector3(0, 1, 0).addScaledVector(mN, -mN.y).normalize();
    const u2 = new THREE.Vector3().crossVectors(mN, u1).normalize();
    const hexCentre = centre.clone().addScaledVector(mN, 0.02);
    const hexPts = [];
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      hexPts.push(hexCentre.clone().addScaledVector(u1, 0.036 * Math.cos(a)).addScaledVector(u2, 0.036 * Math.sin(a)));
    }
    ledGeos.push(tube(hexPts, 0.0035, { closed: true, segs: seg(24), radial: seg(6, 5) }));
  }

  // blue accent bar
  const [au, av] = viewUV(frontView, 0.555, 0.665);
  const aP = new THREE.Vector3(), aN = new THREE.Vector3();
  SURF.front.point(au, av, aP); SURF.front.normal(au, av, aN);
  const accent = box(0.004, 0.008, 0.16, 0.0015);
  orient(accent, aP.clone().addScaledVector(aN, 0.004), aN, new THREE.Vector3(0, 1, 0));
  paintGeos.push(accent);

  // cooling fins at the back of the housing
  for (let i = 0; i < 5; i++) {
    const z = 0.44 + i * 0.055;
    const [fu, fv] = viewUV(frontView, z, 0.70);
    const fP = new THREE.Vector3(), fN = new THREE.Vector3();
    SURF.front.point(fu, fv, fP); SURF.front.normal(fu, fv, fN);
    const fin = box(0.002, 0.04, 0.05, 0.0005);
    orient(fin, fP.clone().addScaledVector(fN, -0.05), fN, new THREE.Vector3(0, 1, 0));
    steelGeos.push(fin);
  }

  const right = {
    lens: mergeGeos(lensGeos),
    gloss: mergeGeos(glossGeos),
    chrome: mergeGeos(chromeGeos),
    led: mergeGeos(ledGeos),
    paint: mergeGeos(paintGeos),
    steel: mergeGeos(steelGeos),
  };
  const gR = new THREE.Group(); gR.name = 'headlight-r';
  gR.add(mesh(right.lens, M.lens, 'headlight-lens'));
  gR.add(mesh(right.gloss, M.glossBlack, 'headlight-bowl'));
  gR.add(mesh(right.chrome, M.polishedSteel, 'headlight-projector'));
  gR.add(mesh(right.led, M.ledWhite, 'headlight-drl'));
  gR.add(mesh(right.paint, M.paint, 'headlight-accent'));
  gR.add(mesh(right.steel, M.darkSteel, 'headlight-fins'));
  const gL = new THREE.Group(); gL.name = 'headlight-l';
  gL.add(mesh(mirrorZ(right.lens), M.lens, 'headlight-lens'));
  gL.add(mesh(mirrorZ(right.gloss), M.glossBlack, 'headlight-bowl'));
  gL.add(mesh(mirrorZ(right.chrome), M.polishedSteel, 'headlight-projector'));
  gL.add(mesh(mirrorZ(right.led), M.ledWhite, 'headlight-drl'));
  gL.add(mesh(mirrorZ(right.paint), M.paint, 'headlight-accent'));
  gL.add(mesh(mirrorZ(right.steel), M.darkSteel, 'headlight-fins'));

  const anchor = loopCentroid3D(SURF.front, OUT.headlight, 0.01);
  return { id: 'headlights', pieces: [{ group: gR, side: +1 }, { group: gL, side: -1 }], anchor };
}

function buildTailLights() {
  const brakeMat = cloneMaterial(M.ledRed);
  brakeMat.emissiveIntensity = 0.35;
  const lensGeos = [], glossGeos = [], ledGeos = [], brakeGeos = [];
  const outlines = [OUT.lampOuter, OUT.lampInner];
  for (const outline of outlines) {
    const lensSurf = SURF.offset(SURF.rear, 0.001);
    const lens = skinPanel({ ...lensSurf, outer: outline, back: false });
    lensGeos.push(lens.front);
    const bowlSurf = SURF.offset(SURF.rear, -0.04);
    const bowl = skinPanel({ ...bowlSurf, outer: outline, back: false });
    glossGeos.push(bowl.front);
    glossGeos.push(bowlWall(SURF.rear, outline, 0.001, -0.04));
    const path = guidePath(SURF.rear, outline, 0.014, 0.003, +1);
    if (path.length > 1) ledGeos.push(tube(path, 0.004, { segs: seg(24), radial: seg(6, 5) }));
  }

  // brake light bar (private emissive clone)
  let yMin = Infinity, yMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  for (const [u, v] of OUT.lampOuter) {
    const p = new THREE.Vector3(); SURF.rear.point(u, v, p);
    yMin = Math.min(yMin, p.y); yMax = Math.max(yMax, p.y);
    zMin = Math.min(zMin, p.z); zMax = Math.max(zMax, p.z);
  }
  const yBar = yMin + 0.7 * (yMax - yMin);
  const barPts = [];
  for (let i = 0; i <= 10; i++) {
    const z = zMin + 0.03 + (zMax - zMin - 0.06) * i / 10;
    const [bu, bv] = viewUV(rearView, z, yBar);
    const p = new THREE.Vector3(), n = new THREE.Vector3();
    SURF.rear.point(bu, bv, p); SURF.rear.normal(bu, bv, n);
    barPts.push(p.addScaledVector(n, 0.003));
  }
  brakeGeos.push(tube(barPts, 0.005, { segs: seg(16), radial: seg(6, 5) }));

  const right = {
    lens: mergeGeos(lensGeos),
    gloss: mergeGeos(glossGeos),
    led: mergeGeos(ledGeos),
    brake: mergeGeos(brakeGeos),
  };
  const gR = new THREE.Group(); gR.name = 'tail-light-r';
  gR.add(mesh(right.lens, M.lensRed, 'tail-lens'));
  gR.add(mesh(right.gloss, M.glossBlack, 'tail-bowl'));
  gR.add(mesh(right.led, M.ledRed, 'tail-guide'));
  gR.add(mesh(right.brake, brakeMat, 'tail-brake'));
  const gL = new THREE.Group(); gL.name = 'tail-light-l';
  gL.add(mesh(mirrorZ(right.lens), M.lensRed, 'tail-lens'));
  gL.add(mesh(mirrorZ(right.gloss), M.glossBlack, 'tail-bowl'));
  gL.add(mesh(mirrorZ(right.led), M.ledRed, 'tail-guide'));
  gL.add(mesh(mirrorZ(right.brake), brakeMat, 'tail-brake'));

  const anchor = loopCentroid3D(SURF.rear, OUT.lampOuter, 0.01);
  return {
    id: 'tail-lights',
    pieces: [{ group: gR, side: +1 }, { group: gL, side: -1 }],
    anchor,
    update(S) {
      const b = clamp(S.brake ?? 0, 0, 1);
      brakeMat.emissiveIntensity = lerp(0.35, 3, b);
    },
  };
}

/* ------------------------------------------------------------------ */
/*  Public build                                                       */
/* ------------------------------------------------------------------ */

export function buildBodyRear() {
  return [
    buildRoof(),
    buildWindscreen(),
    buildRearWindow(),
    buildBootlid(),
    buildRearBumper(),
    buildHeadlights(),
    buildTailLights(),
  ];
}
