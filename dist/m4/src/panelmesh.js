import * as THREE from 'three';

const EPS = 1e-9;
const SMALL = 1e-5;

/**
 * Douglas-Peucker simplification of a closed loop of [a, b] pairs.
 * The 3D position of a point is given by point(a, b, target).
 * Returns the kept [a, b] points without repeating the first one.
 */
export function simplifyLoop(loop, point, tol = 0.00025) {
  const n = loop.length;
  if (n <= 3) return loop.slice();

  const pts = new Array(n);
  const tmp = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    point(loop[i][0], loop[i][1], tmp);
    pts[i] = tmp.clone();
  }

  // Find the point farthest (3D) from index 0 to split the ring.
  let far = 0;
  let farDist = -1;
  for (let i = 1; i < n; i++) {
    const d = pts[i].distanceToSquared(pts[0]);
    if (d > farDist) {
      farDist = d;
      far = i;
    }
  }

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[far] = 1;

  // Two chains: 0..far and far..n-1,0.
  const chain1 = [];
  for (let i = 0; i <= far; i++) chain1.push(i);
  const chain2 = [];
  for (let i = far; i < n; i++) chain2.push(i);
  chain2.push(0);

  const simplifyChain = (chain) => {
    const m = chain.length;
    if (m < 3) return;
    const stack = [[0, m - 1]];
    while (stack.length) {
      const [i0, i1] = stack.pop();
      if (i1 - i0 < 2) continue;
      const p0 = pts[chain[i0]];
      const p1 = pts[chain[i1]];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const dz = p1.z - p0.z;
      const len2 = dx * dx + dy * dy + dz * dz;
      let maxDist = -1;
      let maxIdx = -1;
      for (let k = i0 + 1; k < i1; k++) {
        const p = pts[chain[k]];
        let dist;
        if (len2 < 1e-20) {
          dist = p.distanceToSquared(p0);
        } else {
          const vx = p.x - p0.x;
          const vy = p.y - p0.y;
          const vz = p.z - p0.z;
          const t = (vx * dx + vy * dy + vz * dz) / len2;
          const cx = p0.x + t * dx - p.x;
          const cy = p0.y + t * dy - p.y;
          const cz = p0.z + t * dz - p.z;
          dist = cx * cx + cy * cy + cz * cz;
        }
        if (dist > maxDist) {
          maxDist = dist;
          maxIdx = k;
        }
      }
      if (maxDist > tol * tol) {
        keep[chain[maxIdx]] = 1;
        stack.push([i0, maxIdx]);
        stack.push([maxIdx, i1]);
      }
    }
  };

  simplifyChain(chain1);
  simplifyChain(chain2);

  // Build result, dropping points closer than 1e-5 m to the previous kept one.
  const keptIdx = [];
  for (let i = 0; i < n; i++) if (keep[i]) keptIdx.push(i);

  const result = [];
  let prev = -1;
  for (const i of keptIdx) {
    if (prev >= 0 && pts[i].distanceToSquared(pts[prev]) < 1e-10) continue;
    result.push(loop[i]);
    prev = i;
  }

  // Drop the last point if it is too close to the first one.
  if (result.length > 1) {
    const firstIdx = keptIdx[0];
    if (pts[prev].distanceToSquared(pts[firstIdx]) < 1e-10) result.pop();
  }

  return result;
}

/**
 * Clean, light triangulation of a 2D region with holes on a curved surface.
 * loops[0] is the outer boundary, the others are holes.
 * Returns { a, b, tris, loopIdx }.
 */
export function meshRegion({ loops, point, maxEdge }) {
  const a = [];
  const b = [];
  const tris = [];
  const loopIdx = [];

  // First vertices are exactly the loop points in the given order.
  let offset = 0;
  for (let k = 0; k < loops.length; k++) {
    const loop = loops[k];
    const idxs = new Array(loop.length);
    for (let i = 0; i < loop.length; i++) {
      a.push(loop[i][0]);
      b.push(loop[i][1]);
      idxs[i] = offset++;
    }
    loopIdx.push(idxs);
  }

  // Bounds of the region in (a, b).
  let amin = Infinity;
  let amax = -Infinity;
  let bmin = Infinity;
  let bmax = -Infinity;
  for (const loop of loops) {
    for (const p of loop) {
      if (p[0] < amin) amin = p[0];
      if (p[0] > amax) amax = p[0];
      if (p[1] < bmin) bmin = p[1];
      if (p[1] > bmax) bmax = p[1];
    }
  }
  if (!isFinite(amin)) return { a, b, tris, loopIdx };

  // --- helper functions (closure over point) ---

  function buildLines(min, max, otherMin, otherMax, isA) {
    const lines = [min];
    let cur = min;
    const otherSamples = [];
    for (let i = 0; i < 9; i++) otherSamples.push(otherMin + (otherMax - otherMin) * i / 8);
    const tmp = new THREE.Vector3();
    const tmp2 = new THREE.Vector3();
    while (cur < max - 1e-12) {
      let maxDeriv = 0;
      for (const o of otherSamples) {
        if (isA) {
          point(cur, o, tmp);
          const da = Math.max(1e-6, maxEdge * 0.1);
          point(Math.min(cur + da, max), o, tmp2);
          const d = tmp2.distanceTo(tmp) / da;
          if (d > maxDeriv) maxDeriv = d;
        } else {
          point(o, cur, tmp);
          const db = Math.max(1e-6, maxEdge * 0.1);
          point(o, Math.min(cur + db, max), tmp2);
          const d = tmp2.distanceTo(tmp) / db;
          if (d > maxDeriv) maxDeriv = d;
        }
      }
      let step = maxDeriv > 1e-9 ? maxEdge / maxDeriv : maxEdge;
      step = Math.max(step, maxEdge * 0.05);
      step = Math.min(step, maxEdge * 4);
      let next = cur + step;
      if (next >= max - 1e-12) next = max;
      lines.push(next);
      cur = next;
    }
    if (lines[lines.length - 1] < max - 1e-12) lines.push(max);
    // Stretch evenly so the last line falls exactly on the maximum.
    const first = lines[0];
    const last = lines[lines.length - 1];
    if (last > first + 1e-12) {
      const scale = (max - min) / (last - first);
      for (let i = 0; i < lines.length; i++) lines[i] = min + (lines[i] - min) * scale;
    }
    // Remove duplicates.
    const out = [lines[0]];
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] > out[out.length - 1] + 1e-12) out.push(lines[i]);
    }
    out[out.length - 1] = max;
    return out;
  }

  function makeMapper(lines) {
    const n = lines.length;
    return function (x) {
      if (x <= lines[0]) return 0;
      if (x >= lines[n - 1]) return n - 1;
      let lo = 0;
      let hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (lines[mid] <= x) lo = mid;
        else hi = mid;
      }
      const t = (x - lines[lo]) / (lines[hi] - lines[lo]);
      return lo + t;
    };
  }

  function addEdge(map, from, to, V) {
    const key = from * V + to;
    map.set(key, (map.get(key) || 0) + 1);
  }

  function pointInLoop(idx, loop, uArr, vArr) {
    const x = uArr[idx];
    const y = vArr[idx];
    let inside = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const xi = uArr[loop[i]];
      const yi = vArr[loop[i]];
      const xj = uArr[loop[j]];
      const yj = vArr[loop[j]];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function triArea(tri, uArr, vArr) {
    const i = tri[0];
    const j = tri[1];
    const k = tri[2];
    return (uArr[j] - uArr[i]) * (vArr[k] - vArr[i]) - (vArr[j] - vArr[i]) * (uArr[k] - uArr[i]);
  }

  function angleBetween(x1, y1, x2, y2) {
    const dot = x1 * x2 + y1 * y2;
    const len1 = Math.hypot(x1, y1);
    const len2 = Math.hypot(x2, y2);
    if (len1 < 1e-15 || len2 < 1e-15) return 0;
    const c = Math.max(-1, Math.min(1, dot / (len1 * len2)));
    return Math.acos(c);
  }

  function delaunayFlips(bandTri, uArr, vArr, locked, BASE) {
    const n = bandTri.length;
    if (n < 2) return;
    for (let pass = 0; pass < 40; pass++) {
      const edgeMap = new Map();
      for (let t = 0; t < n; t++) {
        const tri = bandTri[t];
        for (let e = 0; e < 3; e++) {
          const v0 = tri[e];
          const v1 = tri[(e + 1) % 3];
          const key = v0 < v1 ? v0 * BASE + v1 : v1 * BASE + v0;
          let entry = edgeMap.get(key);
          if (!entry) {
            entry = { a: Math.min(v0, v1), b: Math.max(v0, v1), tris: [] };
            edgeMap.set(key, entry);
          }
          entry.tris.push(t);
        }
      }
      let changed = false;
      for (const [key, entry] of edgeMap) {
        if (entry.tris.length !== 2) continue;
        if (locked.has(key)) continue;
        const t1 = entry.tris[0];
        const t2 = entry.tris[1];
        const tri1 = bandTri[t1];
        const tri2 = bandTri[t2];
        const ea = entry.a;
        const eb = entry.b;
        if (!tri1.includes(ea) || !tri1.includes(eb) || !tri2.includes(ea) || !tri2.includes(eb)) continue;
        let u = -1;
        let v = -1;
        for (const x of tri1) if (x !== ea && x !== eb) u = x;
        for (const x of tri2) if (x !== ea && x !== eb) v = x;
        if (u < 0 || v < 0) continue;

        const ux = uArr[u];
        const uy = vArr[u];
        const vx = uArr[v];
        const vy = vArr[v];
        const ax = uArr[ea];
        const ay = vArr[ea];
        const bx = uArr[eb];
        const by = vArr[eb];

        // Determine the convex quad order.
        const crossABU = (bx - ax) * (uy - ay) - (by - ay) * (ux - ax);
        const q = crossABU > 0 ? [ea, v, eb, u] : [ea, u, eb, v];
        let convex = true;
        for (let k = 0; k < 4; k++) {
          const p0 = q[k];
          const p1 = q[(k + 1) % 4];
          const p2 = q[(k + 2) % 4];
          const x0 = uArr[p0];
          const y0 = vArr[p0];
          const x1 = uArr[p1];
          const y1 = vArr[p1];
          const x2 = uArr[p2];
          const y2 = vArr[p2];
          const c = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
          if (c <= 1e-12) {
            convex = false;
            break;
          }
        }
        if (!convex) continue;

        // Delaunay condition: sum of opposite angles > pi.
        const angU = angleBetween(ax - ux, ay - uy, bx - ux, by - uy);
        const angV = angleBetween(ax - vx, ay - vy, bx - vx, by - vy);
        if (angU + angV > Math.PI + 1e-9) {
          let n1 = [u, v, eb];
          let n2 = [v, u, ea];
          if (triArea(n1, uArr, vArr) < 0) n1 = [n1[0], n1[2], n1[1]];
          if (triArea(n2, uArr, vArr) < 0) n2 = [n2[0], n2[2], n2[1]];
          bandTri[t1] = n1;
          bandTri[t2] = n2;
          changed = true;
        }
      }
      if (!changed) break;
    }
  }

  // --- grid lines ---
  const aLines = buildLines(amin, amax, bmin, bmax, true);
  const bLines = buildLines(bmin, bmax, amin, amax, false);
  const Na = aLines.length;
  const Nb = bLines.length;
  const A = makeMapper(aLines);
  const B = makeMapper(bLines);

  // Convert loops to the near-metric plane (cell units).
  const loopUV = loops.map((loop) => loop.map((p) => ({ u: A(p[0]), v: B(p[1]) })));

  const nCellsA = Na - 1;
  const nCellsB = Nb - 1;
  if (nCellsA <= 0 || nCellsB <= 0) return { a, b, tris, loopIdx };

  // --- rasterise loop segments to mark cells near the boundary ---
  const blocked = new Uint8Array(nCellsA * nCellsB);
  for (const uv of loopUV) {
    const m = uv.length;
    for (let s = 0; s < m; s++) {
      const p0 = uv[s];
      const p1 = uv[(s + 1) % m];
      const du = p1.u - p0.u;
      const dv = p1.v - p0.v;
      const len = Math.hypot(du, dv);
      const steps = Math.max(1, Math.ceil(len / 0.25));
      for (let t = 0; t <= steps; t++) {
        const f = t / steps;
        const u = p0.u + du * f;
        const v = p0.v + dv * f;
        const iMin = Math.ceil(u - 1.35 - 1e-9);
        const iMax = Math.floor(u + 0.35 + 1e-9);
        const jMin = Math.ceil(v - 1.35 - 1e-9);
        const jMax = Math.floor(v + 0.35 + 1e-9);
        for (let j = jMin; j <= jMax; j++) {
          if (j < 0 || j >= nCellsB) continue;
          for (let i = iMin; i <= iMax; i++) {
            if (i < 0 || i >= nCellsA) continue;
            blocked[j * nCellsA + i] = 1;
          }
        }
      }
    }
  }

  // --- scanline per row to find cell centres inside the region ---
  const full = new Uint8Array(nCellsA * nCellsB);
  for (let j = 0; j < nCellsB; j++) {
    const y = j + 0.5;
    const crossings = [];
    for (const uv of loopUV) {
      const m = uv.length;
      for (let s = 0; s < m; s++) {
        const p0 = uv[s];
        const p1 = uv[(s + 1) % m];
        const v0 = p0.v;
        const v1 = p1.v;
        if ((v0 <= y && v1 > y) || (v1 <= y && v0 > y)) {
          const u = p0.u + (y - v0) * (p1.u - p0.u) / (v1 - v0);
          crossings.push(u);
        }
      }
    }
    crossings.sort((x, z) => x - z);
    let ci = 0;
    for (let i = 0; i < nCellsA; i++) {
      const x = i + 0.5;
      while (ci < crossings.length && crossings[ci] < x) ci++;
      if (ci % 2 === 1) {
        const idx = j * nCellsA + i;
        if (!blocked[idx]) full[idx] = 1;
      }
    }
  }

  // --- un-fill one of two full cells that touch only diagonally ---
  for (let j = 0; j < nCellsB; j++) {
    for (let i = 0; i < nCellsA; i++) {
      if (i + 1 < nCellsA && j + 1 < nCellsB) {
        const idx = j * nCellsA + i;
        const idx10 = j * nCellsA + (i + 1);
        const idx01 = (j + 1) * nCellsA + i;
        const idx11 = (j + 1) * nCellsA + (i + 1);
        if (full[idx] && full[idx11] && !full[idx10] && !full[idx01]) {
          full[idx11] = 0;
        } else if (full[idx10] && full[idx01] && !full[idx] && !full[idx11]) {
          full[idx01] = 0;
        }
      }
    }
  }

  // --- grid vertices and their 3D positions ---
  const V = Na * Nb;
  const gridVertexMap = new Int32Array(V).fill(-1);
  const grid3D = new Array(V);
  const tmpV = new THREE.Vector3();
  for (let i = 0; i < Na; i++) {
    for (let j = 0; j < Nb; j++) {
      point(aLines[i], bLines[j], tmpV);
      grid3D[i * Nb + j] = tmpV.clone();
    }
  }

  const getGridVertex = (key) => {
    let idx = gridVertexMap[key];
    if (idx === -1) {
      const i = Math.floor(key / Nb);
      const j = key % Nb;
      idx = a.length;
      a.push(aLines[i]);
      b.push(bLines[j]);
      gridVertexMap[key] = idx;
    }
    return idx;
  };

  // --- full cell triangles ---
  for (let j = 0; j < nCellsB; j++) {
    for (let i = 0; i < nCellsA; i++) {
      if (!full[j * nCellsA + i]) continue;
      const k00 = i * Nb + j;
      const k10 = (i + 1) * Nb + j;
      const k11 = (i + 1) * Nb + (j + 1);
      const k01 = i * Nb + (j + 1);
      const c00 = getGridVertex(k00);
      const c10 = getGridVertex(k10);
      const c11 = getGridVertex(k11);
      const c01 = getGridVertex(k01);
      const d1 = grid3D[k00].distanceTo(grid3D[k11]);
      const d2 = grid3D[k10].distanceTo(grid3D[k01]);
      if (d1 <= d2) {
        tris.push(c00, c10, c11);
        tris.push(c00, c11, c01);
      } else {
        tris.push(c00, c10, c01);
        tris.push(c10, c11, c01);
      }
    }
  }

  // --- metric coordinates for all vertices ---
  const nVerts = a.length;
  const uArr = new Float64Array(nVerts);
  const vArr = new Float64Array(nVerts);
  for (let i = 0; i < nVerts; i++) {
    uArr[i] = A(a[i]);
    vArr[i] = B(b[i]);
  }

  // --- orient given loops: outer CCW, holes CW ---
  const givenLoops = [];
  for (let k = 0; k < loops.length; k++) {
    let idxs = loopIdx[k];
    let area = 0;
    for (let i = 0; i < idxs.length; i++) {
      const i0 = idxs[i];
      const i1 = idxs[(i + 1) % idxs.length];
      area += uArr[i0] * vArr[i1] - uArr[i1] * vArr[i0];
    }
    area *= 0.5;
    if ((k === 0 && area < 0) || (k > 0 && area > 0)) {
      idxs = idxs.slice().reverse();
    }
    givenLoops.push(idxs);
  }

  // --- trace cell outlines (band on the left) ---
  const edgeCount = new Map();
  for (let j = 0; j < nCellsB; j++) {
    for (let i = 0; i < nCellsA; i++) {
      if (!full[j * nCellsA + i]) continue;
      const c00 = i * Nb + j;
      const c01 = i * Nb + (j + 1);
      const c11 = (i + 1) * Nb + (j + 1);
      const c10 = (i + 1) * Nb + j;
      addEdge(edgeCount, c00, c01, V);
      addEdge(edgeCount, c01, c11, V);
      addEdge(edgeCount, c11, c10, V);
      addEdge(edgeCount, c10, c00, V);
    }
  }
  // Cancel shared edges.
  const remaining = new Map();
  for (const [key, count] of edgeCount) {
    if (count === 0) continue;
    const from = Math.floor(key / V);
    const to = key % V;
    const revKey = to * V + from;
    if (edgeCount.has(revKey) && edgeCount.get(revKey) > 0) {
      edgeCount.set(key, 0);
      edgeCount.set(revKey, 0);
    } else {
      remaining.set(key, count);
    }
  }
  const outEdge = new Map();
  for (const [key] of remaining) {
    const from = Math.floor(key / V);
    const to = key % V;
    outEdge.set(from, to);
  }
  const cellLoops = [];
  const visited = new Set();
  for (const [key] of remaining) {
    const start = Math.floor(key / V);
    if (visited.has(start)) continue;
    const loopKeys = [];
    let cur = start;
    while (true) {
      if (visited.has(cur)) break;
      visited.add(cur);
      loopKeys.push(cur);
      const next = outEdge.get(cur);
      if (next === undefined) break;
      cur = next;
      if (cur === start) break;
    }
    cellLoops.push(loopKeys.map((k) => gridVertexMap[k]));
  }

  // --- band loops: given loops + cell outlines ---
  const bandLoops = givenLoops.concat(cellLoops);
  const areas = bandLoops.map((loop) => {
    let area = 0;
    for (let i = 0; i < loop.length; i++) {
      const i0 = loop[i];
      const i1 = loop[(i + 1) % loop.length];
      area += uArr[i0] * vArr[i1] - uArr[i1] * vArr[i0];
    }
    return area * 0.5;
  });

  // Classify: positive = outer contour, negative = hole.
  const positive = [];
  const negative = [];
  for (let i = 0; i < bandLoops.length; i++) {
    if (areas[i] > 0) positive.push(i);
    else if (areas[i] < 0) negative.push(i);
  }
  positive.sort((x, y) => areas[x] - areas[y]);
  const holesOf = new Map();
  for (const pos of positive) holesOf.set(pos, []);
  for (const neg of negative) {
    let assigned = -1;
    for (const pos of positive) {
      if (pointInLoop(bandLoops[neg][0], bandLoops[pos], uArr, vArr)) {
        assigned = pos;
        break;
      }
    }
    if (assigned >= 0) {
      holesOf.get(assigned).push(neg);
    } else if (positive.length > 0) {
      holesOf.get(positive[positive.length - 1]).push(neg);
    }
  }

  // --- triangulate each outer contour with its holes ---
  const bandTri = [];
  for (const pos of positive) {
    const contour = bandLoops[pos];
    const holes = holesOf.get(pos).map((neg) => bandLoops[neg]);
    const contourVec = contour.map((idx) => new THREE.Vector2(uArr[idx], vArr[idx]));
    const holesVec = holes.map((h) => h.map((idx) => new THREE.Vector2(uArr[idx], vArr[idx])));
    const tris2d = THREE.ShapeUtils.triangulateShape(contourVec, holesVec);
    if (!tris2d || tris2d.length === 0) continue;
    const combined = contour.concat(...holes);
    for (const t of tris2d) {
      let i0 = combined[t[0]];
      let i1 = combined[t[1]];
      let i2 = combined[t[2]];
      const area = (uArr[i1] - uArr[i0]) * (vArr[i2] - vArr[i0]) - (vArr[i1] - vArr[i0]) * (uArr[i2] - uArr[i0]);
      if (area < 0) {
        const tmp = i1;
        i1 = i2;
        i2 = tmp;
      }
      bandTri.push([i0, i1, i2]);
    }
  }

  // --- locked edges: all band loop edges ---
  const locked = new Set();
  const BASE = 1 << 20;
  for (const loop of bandLoops) {
    for (let i = 0; i < loop.length; i++) {
      const x = loop[i];
      const y = loop[(i + 1) % loop.length];
      const key = x < y ? x * BASE + y : y * BASE + x;
      locked.add(key);
    }
  }

  // --- Delaunay flips on band triangles only ---
  delaunayFlips(bandTri, uArr, vArr, locked, BASE);

  // --- append band triangles, dropping zero-area ones ---
  for (const tri of bandTri) {
    const area = triArea(tri, uArr, vArr);
    if (Math.abs(area) < 1e-14) continue;
    tris.push(tri[0], tri[1], tri[2]);
  }

  return { a, b, tris, loopIdx };
}
