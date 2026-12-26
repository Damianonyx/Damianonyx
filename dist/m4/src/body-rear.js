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

// frontView/rearView take [[z,y],...] and return (u,v); accept both shapes.
function viewUV(fn, z, y) {
  const r = fn([[z, y]]);
  if (r && typeof r.x === 'number' && typeof r.y === 'number') return [r.x, r.y];
  const first = Array.isArray(r[0]) ? r[0] : r;
  return first;
}

// Point-in-polygon test for a closed loop in a 2D parameter space.
function pointInPoly(loop, x, y) {
  let inside = false;
  const n = loop.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = loop[i][0], yi = loop[i][1];
    const xj = loop[j][0], yj = loop[j][1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// Parameter b for which surf.point(a, b).z == zTarget, on a SURF.top surface.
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

// Surface parameters (a, b) on a SURF.rear panel whose world point (z, y)
// is closest to (zTarget, yTarget). Coarse 48x48 search over the parameter
// box of the outline, then three 9x9 refinement passes (each over 1/8 of the
// current range).
function findParamsForZY(surf, outline, zTarget, yTarget) {
  const bb = paramBounds(outline);
  let bestA = bb.a0, bestB = bb.b0, bestD = Infinity;
  const P = new THREE.Vector3();
  const N = 48;
  for (let i = 0; i < N; i++) {
    const a = lerp(bb.a0, bb.a1, i / (N - 1));
    for (let j = 0; j < N; j++) {
      const b = lerp(bb.b0, bb.b1, j / (N - 1));
      surf.point(a, b, P);
      const d = (P.z - zTarget) * (P.z - zTarget) + (P.y - yTarget) * (P.y - yTarget);
      if (d < bestD) { bestD = d; bestA = a; bestB = b; }
    }
  }
  let spanA = (bb.a1 - bb.a0) / N, spanB = (bb.b1 - bb.b0) / N;
  for (let pass = 0; pass < 3; pass++) {
    spanA *= 0.25; spanB *= 0.25;
    const a0 = bestA - spanA, a1 = bestA + spanA;
    const b0 = bestB - spanB, b1 = bestB + spanB;
    for (let i = 0; i < 9; i++) {
      const a = lerp(a0, a1, i / 8);
      for (let j = 0; j < 9; j++) {
        const b = lerp(b0, b1, j / 8);
        surf.point(a, b, P);
        const d = (P.z - zTarget) * (P.z - zTarget) + (P.y - yTarget) * (P.y - yTarget);
        if (d < bestD) { bestD = d; bestA = a; bestB = b; }
      }
    }
  }
  return [bestA, bestB];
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

// Minimum x of a deck loop on 49 z stations, lightly smoothed with a 1-2-1
// kernel so the spoiler follows the painted edge without inheriting facets.
function rearEdgeCurveSmooth(loop, count = 49, halfWidth = 0.60) {
  const n = loop.length;
  const xs = new Array(count);
  for (let i = 0; i < count; i++) {
    const z = -halfWidth + 2 * halfWidth * i / (count - 1);
    let xMin = Infinity;
    for (let k = 0; k < n; k++) {
      const a = loop[k], b = loop[(k + 1) % n];
      const dz = b[1] - a[1];
      if ((a[1] - z) * (b[1] - z) > 0 || Math.abs(dz) < 1e-9) continue;
      const t = (z - a[1]) / dz;
      if (t < 0 || t > 1) continue;
      xMin = Math.min(xMin, a[0] + (b[0] - a[0]) * t);
    }
    xs[i] = Number.isFinite(xMin) ? xMin : -1.872;
  }
  let src = xs, dst = new Array(count);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < count; i++) {
      if (i === 0 || i === count - 1) dst[i] = src[i];
      else dst[i] = 0.25 * src[i - 1] + 0.5 * src[i] + 0.25 * src[i + 1];
    }
    const tmp = src; src = dst; dst = tmp;
  }
  return src;
}

// Sweep a closed 2D profile ([back, up]) along a path of surface points.
// back = metres towards the tail, perpendicular to the path tangent and the
// surface normal; up = along the surface normal. Each profile face gets its
// own vertices so edges stay flat-shaded; normals are smoothed along the
// path only. Both ends are capped. Winding is fixed by signed volume.
function sweepRings(pts3, nrs3, prof, scales) {
  const n = pts3.length;
  const m = prof.length;
  const P = new THREE.Vector3(), N = new THREE.Vector3(), T = new THREE.Vector3(), B = new THREE.Vector3();
  const p = new THREE.Vector3(), pPrev = new THREE.Vector3(), pNext = new THREE.Vector3();

  // Per station: ring vertices, face normals and u coordinates.
  const rings = [];
  for (let i = 0; i < n; i++) {
    P.copy(pts3[i]); N.copy(nrs3[i]).normalize();
    if (i === 0) pNext.copy(pts3[1]); else pNext.copy(pts3[i + 1] ?? pts3[i]);
    if (i === n - 1) pPrev.copy(pts3[n - 2]); else pPrev.copy(pts3[i - 1] ?? pts3[i]);
    T.copy(pNext).sub(pPrev);
    if (T.lengthSq() < 1e-12) T.set(1, 0, 0); else T.normalize();
    // back direction: perpendicular to tangent and normal, pointing towards -X
    B.crossVectors(T, N);
    if (B.lengthSq() < 1e-12) B.set(-1, 0, 0); else B.normalize();
    if (B.x > 0) B.negate();
    const s = scales[i];
    const ring = [];
    for (let f = 0; f < m; f++) {
      const a = prof[f], b = prof[(f + 1) % m];
      const ax = a[0] * s, ay = a[1] * s - 0.001;
      const bx = b[0] * s, by = b[1] * s - 0.001;
      const vA = P.clone().addScaledVector(B, ax).addScaledVector(N, ay);
      const vB = P.clone().addScaledVector(B, bx).addScaledVector(N, by);
      ring.push({ vA, vB });
    }
    rings.push(ring);
  }

  // Build the closed surface: for each face, quads between consecutive rings.
  const pos = [], nor = [], uv = [], idx = [];
  const fn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const faceCount = m;
  for (let f = 0; f < faceCount; f++) {
    const start = pos.length / 3;
    // two normals per face for the two ring ends (used for smoothing only
    // along the path; the face itself is flat in profile space).
    for (let i = 0; i < n; i++) {
      const r0 = rings[i][f], r1 = rings[i][(f + 1) % m];
      pos.push(r0.vA.x, r0.vA.y, r0.vA.z, r1.vA.x, r1.vA.y, r1.vA.z);
      uv.push(i / (n - 1), f / faceCount, i / (n - 1), (f + 1) / faceCount);
      // face normal from the profile segment, constant along the path
      e1.subVectors(r1.vA, r0.vA);
      e2.subVectors(rings[Math.min(i + 1, n - 1)][f].vA, rings[i][f].vA);
      fn.crossVectors(e1, e2);
      if (fn.lengthSq() < 1e-12) {
        // degenerate along path: use profile normal directly
        const a = prof[f], b = prof[(f + 1) % m];
        fn.set(b[0] - a[0], 0, b[1] - a[1]).normalize();
      } else fn.normalize();
      nor.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = start + 2 * i, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, d, a, d, b);
    }
  }

  // End caps: triangle fans around the ring centroid.
  for (const end of [0, n - 1]) {
    const ring = rings[end];
    const c = new THREE.Vector3();
    for (let f = 0; f < m; f++) c.add(ring[f].vA);
    c.multiplyScalar(1 / m);
    const centre = pos.length / 3;
    pos.push(c.x, c.y, c.z);
    // cap normal: along the path direction (outward at the two ends)
    const capN = end === 0
      ? new THREE.Vector3().subVectors(pts3[0], pts3[1]).normalize()
      : new THREE.Vector3().subVectors(pts3[n - 1], pts3[n - 2]).normalize();
    nor.push(capN.x, capN.y, capN.z);
    uv.push(0.5, 0.5);
    const base = pos.length / 3;
    for (let f = 0; f < m; f++) {
      const a = ring[f].vA, b = ring[(f + 1) % m].vA;
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      nor.push(capN.x, capN.y, capN.z, capN.x, capN.y, capN.z);
      uv.push(0, 0, 1, 0);
    }
    for (let f = 0; f < m; f++) {
      const a = base + 2 * f, b = a + 1;
      idx.push(centre, a, b);
    }
  }

  // Compute signed volume; flip winding and normals if negative.
  const g = finishGeometry(pos, nor, uv, idx);
  let vol = 0;
  const ip = g.getIndex().array, pa = g.getAttribute('position');
  for (let i = 0; i < ip.length; i += 3) {
    const a = ip[i] * 3, b = ip[i + 1] * 3, c = ip[i + 2] * 3;
    vol += pa.array[a] * (pa.array[b + 1] * pa.array[c + 2] - pa.array[b + 2] * pa.array[c + 1])
         - pa.array[a + 1] * (pa.array[b] * pa.array[c + 2] - pa.array[b + 2] * pa.array[c])
         + pa.array[a + 2] * (pa.array[b] * pa.array[c + 1] - pa.array[b + 1] * pa.array[c]);
  }
  if (vol < 0) {
    for (let i = 0; i < ip.length; i += 3) { const t = ip[i + 1]; ip[i + 1] = ip[i + 2]; ip[i + 2] = t; }
    g.setIndex(new THREE.Uint32BufferAttribute(ip, 1));
    const na = g.getAttribute('normal');
    for (let i = 0; i < na.array.length; i++) na.array[i] = -na.array[i];
    na.needsUpdate = true;
  }
  return g;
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

  // two parallel wipers: each blade follows the curved lower glass edge at
  // 30 mm inboard of it, so the whole blade stays on the glass. The lower
  // glass edge is the largest parameter x whose (x, s) point is still inside
  // OUT.windscreen. Nothing is placed outside |z| = 0.56.
  const wiperGeos = [];
  const _wp = new THREE.Vector3();
  function xEdgeAt(z) {
    for (let x = bbW.a1; x > bbW.a0; x -= 0.004) {
      const s = findBForZ(SURF.top, x, z);
      SURF.top.point(x, s, _wp);
      if (pointInPoly(OUT.windscreen, x, s) && _wp.z * z >= -1e-6) return x;
    }
    return bbW.a0;
  }
  for (const zs of [1, -1]) {
    const zc = zs * 0.28;
    const bladePts = [];
    for (let i = 0; i < 11; i++) {
      const z = zc - 0.24 + 0.48 * i / 10;
      const x = xEdgeAt(z) - 0.030;
      const s = findBForZ(SURF.top, x, z);
      const p = new THREE.Vector3(), n = new THREE.Vector3();
      SURF.top.point(x, s, p); SURF.top.normal(x, s, n);
      bladePts.push(p.addScaledVector(n, 0.004));
    }
    wiperGeos.push(tube(bladePts, 0.004, { segs: seg(18), radial: seg(6, 5) }));
    // arm from the blade middle to a pivot on the lower edge, 8 mm proud
    const xMid = xEdgeAt(zc) - 0.030;
    const sMid = findBForZ(SURF.top, xMid, zc);
    const pMid = new THREE.Vector3(), nMid = new THREE.Vector3();
    SURF.top.point(xMid, sMid, pMid); SURF.top.normal(xMid, sMid, nMid);
    const zPivot = zc + 0.20;
    const xPivot = xEdgeAt(zPivot) + 0.010;
    const sPivot = findBForZ(SURF.top, xPivot, zPivot);
    const pPivot = new THREE.Vector3(), nPivot = new THREE.Vector3();
    SURF.top.point(xPivot, sPivot, pPivot); SURF.top.normal(xPivot, sPivot, nPivot);
    const armEnd = pMid.clone().addScaledVector(nMid, 0.004);
    const armStart = pPivot.clone().addScaledVector(nPivot, 0.008);
    wiperGeos.push(tube([armStart, armEnd], 0.0035, { segs: seg(8), radial: seg(6, 5) }));
    const pivotBase = cyl(0.010, 0.012, { axis: 'x', segs: seg(14) });
    orient(pivotBase, armStart, nPivot, new THREE.Vector3(0, 1, 0));
    wiperGeos.push(pivotBase);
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

  // high-mounted brake light inside the glass at its upper edge
  {
    const bbW = paramBounds(OUT.rearWindow);
    const xCh = bbW.a0 + 0.035;
    const sC = centreParam(SURF.top, xCh);
    const pCh = new THREE.Vector3(), nCh = new THREE.Vector3();
    SURF.top.point(xCh, sC, pCh); SURF.top.normal(xCh, sC, nCh);
    const chGeo = box(0.012, 0.008, 0.30, 0.003);
    orient(chGeo, pCh.clone().addScaledVector(nCh, -0.012), nCh, new THREE.Vector3(1, 0, 0));
    g.add(mesh(chGeo, M.ledRed, 'rear-window-chmsl'));
  }

  // eight defroster lines: each a flat strip lying on the glass, just under
  // its inner surface, so the strip has a stable projected width at any
  // distance. A translucent dark clone of the glass material lets the lines
  // fade evenly into the glass instead of flickering.
  const heaterMat = (typeof M.glass === 'object' && M.glass)
    ? cloneMaterial(M.glass)
    : new THREE.MeshStandardMaterial({ color: 0x2a2420, transparent: true, opacity: 0.35, depthWrite: false });
  heaterMat.color.set(0x2a2420);
  heaterMat.transparent = true;
  heaterMat.opacity = 0.35;
  heaterMat.depthWrite = false;
  heaterMat.userData = { ...(heaterMat.userData || {}), noShade: true };

  const bb = paramBounds(OUT.rearWindow);
  const heaterPts = [];
  const lineCount = 8;
  const halfW = 0.0035; // 7 mm strip width
  const P0 = new THREE.Vector3(), P1 = new THREE.Vector3(), N0 = new THREE.Vector3(), N1 = new THREE.Vector3();
  const D0 = new THREE.Vector3(), D1 = new THREE.Vector3(), V0 = new THREE.Vector3(), V1 = new THREE.Vector3();
  const pos = [], nor = [], uv = [], idx = [];
  let vBase = 0;
  const e = 0.0008;
  for (let i = 0; i < lineCount; i++) {
    const x = bb.a0 + 0.03 + (bb.a1 - bb.a0 - 0.06) * i / (lineCount - 1);
    const span = loopSpanAtA(OUT.rearWindow, x);
    if (!span) continue;
    const [s0, s1] = span;
    heaterPts.length = 0;
    for (let k = 0; k <= 10; k++) {
      const s = s0 + 0.05 * (s1 - s0) + 0.9 * (s1 - s0) * k / 10;
      SURF.top.point(x, s, P0);
      SURF.top.normal(x, s, N0);
      SURF.top.point(x, s + e, P1); SURF.top.normal(x, s + e, N1);
      D0.subVectors(P1, P0);
      D1.subVectors(N1, N0);
      V0.crossVectors(D0, D1).normalize(); // strip long direction
      V1.crossVectors(N0, V0).normalize(); // strip width direction, on the surface
      const q = P0.clone().addScaledVector(N0, -0.0035); // just under the glass inner face
      heaterPts.push({ q, w: V1.clone(), n: N0.clone() });
    }
    for (let k = 0; k < heaterPts.length; k++) {
      const { q, w, n } = heaterPts[k];
      const a = q.clone().addScaledVector(w, -halfW);
      const b = q.clone().addScaledVector(w, halfW);
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      nor.push(n.x, n.y, n.z, n.x, n.y, n.z);
      uv.push(k / (heaterPts.length - 1), 0, k / (heaterPts.length - 1), 1);
    }
    for (let k = 0; k < heaterPts.length - 1; k++) {
      const o0 = vBase + 2 * k, o1 = o0 + 1, o2 = o0 + 2, o3 = o0 + 3;
      idx.push(o0, o2, o3, o0, o3, o1);
    }
    vBase += 2 * heaterPts.length;
  }
  if (vBase > 0) {
    const heaters = finishGeometry(pos, nor, uv, idx);
    const hm = mesh(heaters, heaterMat, 'rear-window-heaters');
    hm.userData.noShade = true;
    g.add(hm);
  }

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

  // carbon lip spoiler along the tail edge: a slim lip, 20 mm high in the
  // middle tapering to 6 mm over the last 0.12 m at both ends, sitting on the
  // painted deck with its lower face 1 mm under the surface, leaning back.
  let spo = null;
  {
    const xs = rearEdgeCurveSmooth(OUT.deck, 49, 0.60);
    const nPts = xs.length;
    const pts3 = [], nrs3 = [], scales = [];
    const prof = [[0.000, 0.000], [0.016, 0.002], [0.024, 0.010], [0.018, 0.020], [0.000, 0.020]];
    for (let i = 0; i < nPts; i++) {
      const z = -0.60 + 1.20 * i / (nPts - 1);
      const x = xs[i] + 0.012;
      const p = new THREE.Vector3(), n = new THREE.Vector3();
      SURF.deck.point(x, z, p); SURF.deck.normal(x, z, n);
      pts3.push(p); nrs3.push(n);
      const dz = Math.min(i, nPts - 1 - i) / (nPts - 1) * 1.20;
      scales.push(dz < 0.12 ? lerp(0.3, 1.0, dz / 0.12) : 1.0);
    }
    spo = sweepRings(pts3, nrs3, prof, scales);
  }

  g.add(mesh(mergeGeos(paintGeos), M.paint, 'bootlid-paint'));
  g.add(mesh(mergeGeos(innerGeos), M.paintInner, 'bootlid-inner'));
  g.add(mesh(mergeGeos([deckFrame, faceFrame]), M.ecoatDark, 'bootlid-frame'));
  g.add(mesh(whiteGeo, M.ceramic, 'bootlid-roundel-white'));
  g.add(mesh(ringGeo, M.glossBlack, 'bootlid-roundel-ring'));
  g.add(mesh(mergeGeos(barGeos), M.polishedSteel, 'bootlid-badge'));
  if (spo) g.add(mesh(spo, M.carbon, 'bootlid-spoiler'));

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

  // parking sensors (parameters found by a surface search, not viewUV)
  const sensorPos = [[0.60, 0.60], [-0.60, 0.60], [0.32, 0.52], [-0.32, 0.52]];
  for (const [z, y] of sensorPos) {
    const [su, sv] = findParamsForZY(SURF.rear, OUT.rearBumper, z, y);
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
    for (const z of [0.10, 0.24]) {
      const outline = roundPoly([
        [xRear + 0.015, 0.205],
        [xRear + 0.20, 0.150],
        [xRear + 0.24, 0.165],
        [xRear + 0.24, 0.235],
        [xRear + 0.03, 0.285],
      ], 0.008, 5);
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
    const [ru, rv] = findParamsForZY(SURF.rear, OUT.rearBumper, zs * 0.70, 0.40);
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
